import { createLogMap } from "./log-map.js";
import { prepareTrackReference } from "../shared/route-exchange.js";
import { createLogProfile, comparisonTimeline, importedGapLimit, isaCabinAltitudeMeters, planAltitudeAt, startsSegment, wallTimeEnd } from "./log-profile.js";
import { attachAirportAutocomplete, createLogLibrary } from "./log-library.js";

const defaults = {
  metric: false, pressure: false, keepAwake: false, offline: false,
  liveActivity: true, lockDetails: false, power: "auto",
};
const markKinds = ["taxi", "takeoff", "cruise", "descent", "turbulence", "landing", "gate", "custom"];
const playSpeeds = [1, 5, 20, 60];
const finite = Number.isFinite;
const whole = value => finite(value) ? (Math.round(value) || 0).toLocaleString("en-US") : "—";

function formatDuration(seconds) {
  if (!finite(seconds)) return "—";
  const n = Math.max(0, Math.floor(seconds));
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map(part => String(part).padStart(2, "0")).join(":");
}

function utc(time) {
  return finite(time) ? new Date(time * 1000).toISOString().slice(11, 19) + "Z" : "—";
}

// Downsample recorded track for /api/route/track-match while preserving high density
// near departure & arrival terminals (SID / STAR / Approach).
function downsampleForTrackMatch(points, maxCount = 550) {
  const valid = (points || []).filter(p => p.segment > 0 && finite(p.lat) && finite(p.lon));
  if (valid.length < 2) return [];
  const toPayload = p => ({
    lat: p.lat,
    lon: p.lon,
    altitude_ft: finite(p.altitudeM) ? Math.round(p.altitudeM / 0.3048) : undefined,
    speed_kt: finite(p.speedMps) ? Math.round(p.speedMps * 3600 / 1852) : undefined,
    timestamp: finite(p.time) ? Math.round(p.time) : undefined,
  });
  if (valid.length <= maxCount) return valid.map(toPayload);
  const edgeBudget = Math.floor(maxCount * 0.25);
  const edgeRange = Math.min(Math.floor(valid.length * 0.12), Math.max(edgeBudget, 1));
  const picked = [];
  const pushSlice = (startIdx, endIdx, budget) => {
    const count = endIdx - startIdx;
    if (count <= 0 || budget <= 0) return;
    const step = Math.max(1, count / budget);
    for (let pos = startIdx; pos < endIdx; pos += step) {
      picked.push(valid[Math.floor(pos)]);
    }
  };
  pushSlice(0, edgeRange, edgeBudget);
  pushSlice(edgeRange, valid.length - edgeRange, maxCount - edgeBudget * 2 - 1);
  pushSlice(valid.length - edgeRange, valid.length - 1, edgeBudget);
  picked.push(valid[valid.length - 1]);
  return picked.map(toPayload);
}

function firstAfter(points, time) {
  let left = 0;
  let right = points.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (points[mid].time <= time) left = mid + 1;
    else right = mid;
  }
  return left;
}

// Seek to a measurement, never an interpolated position across a pause.
function sampleIndex(points, time, gapLimit = 15, boundaries) {
  const left = firstAfter(points, time);
  if (!left) return -1;
  const previous = points[left - 1];
  const next = points[left];
  if (!next && time - previous.time > 15) return -1;
  if (next && previous.time !== time && (startsSegment(previous, next) || next.time - previous.time > gapLimit)) return -1;
  const index = !next || time - previous.time < next.time - time ? left - 1 : left;
  // A pause is already a hard boundary before the next fix arrives. Pressure
  // and position have independent samples, but share these recording windows.
  if (boundaries?.length) {
    const windowIndex = firstAfter(boundaries, time);
    if (boundaries[windowIndex - 1]?.kind === "pause" || firstAfter(boundaries, points[index].time) !== windowIndex) return -1;
  }
  return index;
}

function verticalRate(points, index) {
  const last = points[index];
  if (!finite(last?.altitudeM)) return null;
  const slopes = [];
  for (let i = index - 1; i >= 0; i--) {
    const point = points[i];
    const dt = last.time - point.time;
    if (point.segment !== last.segment || dt > 15 || !finite(point.altitudeM)) break;
    if (dt >= 4) slopes.push((last.altitudeM - point.altitudeM) / dt);
  }
  if (slopes.length < 3) return null;
  slopes.sort((a, b) => a - b);
  return slopes[Math.floor(slopes.length / 2)];
}

export function createFlightLog(context) {
  const { t, currentLanguage, runtime, map, notify, scrollTop } = context;
  const tr = (key, params) => t("log." + key, params);
  const main = document.getElementById("logMain");
  const libraryHost = document.getElementById("logLibrary");
  const settingsHost = document.getElementById("logSettings");
  const indicator = document.getElementById("logIndicator");
  const bridge = runtime.flightLog;
  const get = id => document.getElementById("fl-" + id);
  const show = (id, visible) => { const el = get(id); if (el) el.hidden = !visible; };
  const put = (id, value) => {
    const node = get(id);
    if (node && node.textContent !== value) node.textContent = value;
  };

  let settings = { ...defaults };
  let colorMode = "teal";
  let keepOnMap = false;
  try {
    if (!bridge) settings.metric = localStorage.getItem("simnavLogMetric") === "true";
    const savedColor = localStorage.getItem("simnavLogColorMode");
    if (["teal", "altitude", "speed", "quality"].includes(savedColor)) colorMode = savedColor;
    keepOnMap = localStorage.getItem("simnavLogKeepOnMap") === "true";
  } catch {}

  let status = {};
  let tab = "";
  let initialized = false;
  let preview = false;
  let record = null;
  let revision = "";
  let version = 0;
  let follow = true;
  let compare = [];
  let libraryVisible = false;
  let busy = false;
  let generation = 0;
  let timer;
  let pollSequence = 0;
  let cursorTime = null;
  let debriefMode = "summary"; // "summary" | "cursor"
  let viewMode = "logbook"; // "record" | "logbook"
  let viewModeChosen = false;
  let allRecords = [];
  let storageBytes = 0;
  let footprintsActive = false;
  let footprintsData = null;
  let detectedAirports = null;
  let trimWindow = null;
  let trimFrame = 0;
  let activeDialog = "";
  let mapLayer;
  let lastTimeline = "";
  let markTime = null;
  let markPrefix = "";
  let savedPlan = false;
  let eventCount = 0;
  let intervals = {};
  let settingsPending = false;
  let loading = false;
  let linkPending = true;
  let playing = false;
  let playSpeed = 20;
  let playRaf = 0;
  let lastPlayStamp = 0;
  let summaryXteCache = null;
  let referenceCache = null;
  let detectionVersion = 0;
  let librarySequence = 0;
  let pendingStart = false;
  let showBookExplicitly = false;
  let footprintsVersion = 0;

  const dateFormatters = new Map();
  function formatTime(value) {
    if (!finite(value)) return "—";
    const language = currentLanguage();
    if (!dateFormatters.has(language)) {
      dateFormatters.set(language, new Intl.DateTimeFormat(language, {
        year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
      }));
    }
    return dateFormatters.get(language).format(value * 1000);
  }
  const formatDistance = m => {
    if (!finite(m)) return "—";
    const value = settings.metric ? m / 1000 : m / 1852;
    return value.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })
      + (settings.metric ? " km" : " NM");
  };
  const altitude = m => finite(m) ? whole(settings.metric ? m : m / 0.3048) : "—";
  const speed = mps => finite(mps) ? whole(mps * (settings.metric ? 3.6 : 3600 / 1852)) : "—";
  const altitudeUnit = () => settings.metric ? "m" : "ft";
  const speedUnit = () => settings.metric ? "km/h" : "kt";
  const formatAltLabel = m => {
    if (!finite(m)) return "—";
    if (settings.metric) return whole(m) + " m MSL";
    const ft = m / 0.3048;
    return whole(ft) + " ft MSL";
  };
  const untimed = () => record?.points[0]?.quality === "untimed";
  const orderedBySample = () => Boolean(record?.summary.discontinuousTime);
  const isLive = () => Boolean(record && status.active?.id === record.summary.id);
  const capable = () => Boolean(status.device?.capable);
  const supportsActivities = () => capable() && status.device?.supportsLiveActivities !== false;
  const active = () => tab === "log" && !document.hidden;
  const shouldKeepMapVisible = () => Boolean(
    (active() && (record || footprintsActive))
    || (keepOnMap && (record || footprintsActive)),
  );
  const canPlot = () => Boolean(record && (active() || keepOnMap));

  const profileHost = document.createElement("div");
  const profile = createLogProfile({
    host: profileHost,
    t,
    onTime: time => {
      stopPlayback();
      debriefMode = "cursor";
      seek(time, false, true);
    },
  });

  const library = createLogLibrary({
    host: libraryHost,
    t,
    request,
    open,
    back,
    refresh,
    notify,
    exportFile,
    shareSouvenir,
    searchAirports: context.searchAirports,
    onTrimPreview: nextTrim => {
      if (trimWindow?.start === nextTrim?.start && trimWindow?.end === nextTrim?.end) return;
      trimWindow = nextTrim;
      if (!nextTrim) {
        cancelAnimationFrame(trimFrame);
        trimFrame = 0;
        if (record && mapLayer) render();
      } else if (!trimFrame) {
        // Keep range values and export options synchronous, but draw at most once per frame.
        trimFrame = requestAnimationFrame(() => {
          trimFrame = 0;
          if (record && libraryVisible && trimWindow) render();
        });
      }
    },
    formatTime,
    formatDuration,
    formatDistance,
    isMetric: () => Boolean(settings.metric),
  });

  function explain(error) {
    const key = "log.error." + String(error?.message || error).split(": ").at(-1);
    return t(key) !== key ? t(key) : tr("error.file");
  }

  async function transport(action, params = {}, file = null) {
    const body = JSON.stringify({ ...params, action });
    if (bridge) return JSON.parse(await bridge(body));
    const headers = file ? { "X-SimNav-Filename": encodeURIComponent(file.name) } : { "Content-Type": "application/json" };
    const response = await fetch(file ? "/api/log/import" : "/api/log",
      runtime.authorizeFetchOptions({ method: "POST", headers, body: file || body }));
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "network");
    if (action !== "export") return response.json();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await response.blob());
    link.download = "Flight-Log-" + params.id.slice(0, 8) + "." + params.options.format;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    return {};
  }

  function clearFootprints() {
    footprintsVersion++;
    footprintsData = null;
    if (!footprintsActive) return;
    footprintsActive = false;
    mapLayer?.clear();
    syncMapOverlayContext();
  }

  async function request(action, params, file) {
    try {
      const result = await transport(action, params, file);
      if (["delete", "edit", "import", "finish"].includes(action)) {
        librarySequence++;
        clearFootprints();
      }
      if (action === "delete") {
        if (params.id === record?.summary.id) resetRecord();
      }
      if (action === "edit") {
        if (params.id === record?.summary.id) {
          const plan = record.summary.plan;
          Object.assign(record.summary, result, { plan });
        }
      }
      return result;
    } catch (error) {
      throw new Error(explain(error));
    }
  }

  async function importFile() {
    try {
      const file = bridge ? null : await runtime.pickLogFile();
      if (!bridge && !file) return;
      const summary = await request("import", {}, file);
      if (summary.id) await open(summary.id);
    } catch (error) { notify(error.message); }
  }

  async function exportFile(id, options) {
    return request("export", { id, options });
  }

  async function shareSouvenir(canvas, filename) {
    const dataUrl = canvas.toDataURL("image/png");
    if (bridge) {
      const base64 = dataUrl.split(",")[1] || "";
      await request("shareImage", { imageBase64: base64, filename });
      return;
    }
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    notify(tr("library.souvenirSaved"), "success");
  }

  function button(actionName, labelKey, kind = "ghost", extra = "") {
    return `<button type="button" class="${kind}-button${extra ? " " + extra : ""}" data-log="${actionName}" data-i18n="log.${labelKey}">${tr(labelKey)}</button>`;
  }

  function switchRow(key, subKey = "") {
    return `<label class="log-switch-row">
      <div>
        <strong data-i18n="log.${key}">${tr(key)}</strong>
        ${subKey ? `<span data-i18n="log.${subKey}">${tr(subKey)}</span>` : ""}
      </div>
      <span class="settings-switch">
        <input type="checkbox" data-log-setting="${key}"/>
        <span class="settings-switch-track" aria-hidden="true"><i></i></span>
      </span>
    </label>`;
  }

  function kvRow(key, id = key) {
    return `<div class="log-kv-row"><span data-i18n="log.${key}">${tr(key)}</span><b id="fl-${id}">—</b></div>`;
  }

  function pfdTile(id, labelKey) {
    return `<div class="log-pfd-tile">
      <div class="log-pfd-label"><span id="fl-${id}Label" data-i18n="log.${labelKey}">${tr(labelKey)}</span><small id="fl-${id}Unit"></small></div>
      <strong class="log-pfd-value" id="fl-${id}">—</strong>
    </div>`;
  }

  function fieldHTML(key, length, placeholderKey = "") {
    const ph = placeholderKey ? ` placeholder="${tr(placeholderKey)}" data-i18n-placeholder="log.${placeholderKey}"` : "";
    return `<label class="log-field">
      <span data-i18n="log.${key}">${tr(key)}</span>
      <input id="fl-${key}" maxlength="${length}" autocomplete="off" spellcheck="false"${ph}/>
    </label>`;
  }

  function build() {
    // Unified Flight Log card in Settings tab (zero duplication in Log tab)
    settingsHost.innerHTML = `
      <div class="subheading" data-i18n="log.title">${tr("title")}</div>
      <div class="log-kv-row">
        <span data-i18n="log.unitMode">${tr("unitMode")}</span>
        <div class="level-options" role="radiogroup" aria-label="${tr("unitMode")}" data-i18n-aria-label="log.unitMode">
          <label><input type="radio" name="logMetricUnit" value="aviation" data-log-unit="aviation"/><span data-i18n="log.unitAviation">${tr("unitAviation")}</span></label>
          <label><input type="radio" name="logMetricUnit" value="metric" data-log-unit="metric"/><span data-i18n="log.unitMetric">${tr("unitMetric")}</span></label>
        </div>
      </div>
      <div class="fl-device-options" style="display:grid;gap:8px;">
        <div class="log-kv-row"><span data-i18n="log.power">${tr("power")}</span></div>
        <div class="log-power-group" role="group" aria-label="${tr("power")}" data-i18n-aria-label="log.power">
          <button type="button" class="log-power-choice" data-log-power="auto" data-i18n="log.auto">${tr("auto")}</button>
          <button type="button" class="log-power-choice" data-log-power="max" data-i18n="log.maxPower">${tr("maxPower")}</button>
          <button type="button" class="log-power-choice" data-log-power="best" data-i18n="log.best">${tr("best")}</button>
        </div>
        <div class="helper-text" data-i18n="log.powerHint">${tr("powerHint")}</div>
        <div>
          ${switchRow("pressure", "pressureHint")}
          ${switchRow("liveActivity")}
          ${switchRow("lockDetails")}
          ${switchRow("keepAwake")}
          ${switchRow("offline")}
        </div>
        <div class="helper-text" data-i18n="log.privacy">${tr("privacy")}</div>
      </div>
      ${kvRow("storage")}
      <div class="log-btn-row">${button("show", "openBook")}</div>
    `;

    // Redesigned Flight Log tab inside #logMain
    main.innerHTML = `
      <div class="section-label" data-i18n="nav.log">${t("nav.log")}</div>
      <div id="fl-busy" class="helper-text" hidden role="status"></div>

      <div id="fl-mode-tabs" class="log-mode-tabs" role="tablist" hidden>
        <button type="button" class="log-mode-tab" role="tab" data-log-mode="record">
          <span id="fl-live-dot" class="log-mode-dot" hidden></span>
          <span data-i18n="log.tabRecord">${tr("tabRecord")}</span>
        </button>
        <button type="button" class="log-mode-tab" role="tab" data-log-mode="logbook">
          <span data-i18n="log.tabBook">${tr("tabBook")}</span>
        </button>
      </div>

      <!-- View 1: iOS Ready / Preflight -->
      <div id="fl-ready" hidden>
        <div id="fl-device" class="log-card">
          <div class="log-card-head">
            <strong class="log-card-title" data-i18n="log.readyTitle">${tr("readyTitle")}</strong>
            <span id="fl-auth" class="log-pill" aria-live="polite"></span>
          </div>
          <div id="fl-accuracy" class="helper-text" hidden></div>
          <div class="log-btn-row is-primary-bar">${button("start", "start", "primary")}</div>
          <div class="log-btn-row">
            ${button("preview", "preflight")}
            ${button("maps", "layer")}
          </div>
          <div id="fl-permissions" class="log-btn-row" hidden>
            ${button("precision", "precision")}
            ${button("permissions", "permissions")}
          </div>
          <div class="log-kv-list">
            ${kvRow("sensor")}
            ${kvRow("power", "currentPower")}
            ${kvRow("bgSession")}
            ${kvRow("battery")}
            ${kvRow("layer")}
          </div>
          <label class="log-switch-row" id="fl-sessionMap">
            <div><strong data-i18n="log.offlineOnce">${tr("offlineOnce")}</strong></div>
            <span class="settings-switch">
              <input id="fl-offlineOnly" type="checkbox"/>
              <span class="settings-switch-track" aria-hidden="true"><i></i></span>
            </span>
          </label>
          <div class="helper-text" data-i18n="log.privacy">${tr("privacy")}</div>
        </div>

        <details class="log-details" id="fl-always-banner" hidden>
          <summary data-i18n="log.alwaysTitle">${tr("alwaysTitle")}</summary>
          <div class="log-details-body">
            <span class="helper-text" data-i18n="log.alwaysHint">${tr("alwaysHint")}</span>
            ${button("always", "alwaysUpgrade")}
          </div>
        </details>

        <details class="log-details" id="fl-meta">
          <summary data-i18n="log.metadata">${tr("metadata")}</summary>
          <div class="log-details-body">
            <label class="log-switch-row" id="fl-link">
              <div><strong data-i18n="log.attach">${tr("attach")}</strong></div>
              <span class="settings-switch">
                <input id="fl-attach" type="checkbox"/>
                <span class="settings-switch-track" aria-hidden="true"><i></i></span>
              </span>
            </label>
            <div class="log-fields-3">
              ${fieldHTML("departure", 8)}
              ${fieldHTML("arrival", 8)}
              ${fieldHTML("flight", 24)}
            </div>
            ${fieldHTML("notes", 2000)}
          </div>
        </details>
      </div>

      <!-- View 2: Logbook & Global Footprints -->
      <div id="fl-logbook" hidden>
        <div class="log-card" id="fl-career-card">
          <div class="log-card-head">
            <div class="subheading" data-i18n="log.careerTitle">${tr("careerTitle")}</div>
            <span id="fl-career-storage" class="log-lib-meta"></span>
          </div>
          <div class="log-stats-grid">
            <div class="log-stat-tile"><span data-i18n="log.careerDistance">${tr("careerDistance")}</span><strong id="fl-stat-dist">—</strong></div>
            <div class="log-stat-tile"><span data-i18n="log.careerTime">${tr("careerTime")}</span><strong id="fl-stat-time">—</strong></div>
            <div class="log-stat-tile"><span data-i18n="log.careerFlights">${tr("careerFlights")}</span><strong id="fl-stat-count">0</strong></div>
            <div class="log-stat-tile"><span data-i18n="log.careerAirports">${tr("careerAirports")}</span><strong id="fl-stat-airports">0</strong></div>
          </div>
          <div id="fl-career-records" class="log-records-foot"></div>
          <div class="log-btn-row">
            ${button("footprints", "footprints")}
            ${button("import", "importTrack", "primary")}
          </div>
        </div>
        <div id="fl-logbook-list"></div>
      </div>

      <!-- View 3: Live Cockpit & Debrief Workbench -->
      <div id="fl-track" hidden>
        <div id="fl-review-actions" class="log-nav-bar" hidden>
          ${button("new", "backToBook")}
          <div class="log-nav-actions">
            ${button("edit", "edit")}
            ${button("export", "export", "primary")}
          </div>
        </div>

        <div id="fl-hero-card" class="log-card">
          <div class="log-card-head">
            <div style="min-width:0;">
              <div class="log-card-title" id="fl-name"></div>
              <div class="log-route-subtitle" id="fl-routeSub" hidden></div>
            </div>
            <div class="log-clock" id="fl-clock">00:00:00</div>
          </div>
          <div class="log-card-head log-status-row">
            <div class="log-status-copy">
              <span id="fl-health" class="log-pill" aria-live="polite"></span>
              <span id="fl-errors" class="log-lib-meta"></span>
            </div>
            <div id="fl-extra" hidden>${button("activity", "restart")}</div>
          </div>
          <div class="log-pfd-grid">
            ${pfdTile("alt", "alt")}
            ${pfdTile("ground", "ground")}
            ${pfdTile("trackAngle", "trackAngle")}
          </div>
          <div class="log-pfd-sub">
            <span id="fl-rate"></span>
            <b id="fl-distance"></b>
          </div>
          <div class="log-pfd-sub">
            <span id="fl-source"></span>
            <span id="fl-cursor"></span>
          </div>
          <div id="fl-warning" role="status" class="log-warn-box" hidden></div>
          <div id="fl-access" class="log-btn-row" hidden>${button("recheck", "recheck")}</div>

          <!-- Live recording primary action bar -->
          <div class="log-btn-row is-primary-bar" id="fl-live-actions" hidden>
            ${button("mark", "event.mark")}
            ${button("pause", "event.pause")}
            ${button("resume", "event.resume", "primary")}
            ${button("finish", "end", "ghost", "danger-button")}
          </div>

          <!-- Confirm end / discard -->
          <div id="fl-confirm" class="log-card" hidden>
            <strong id="fl-question"></strong>
            <div class="log-btn-row">
              ${button("cancel", "cancel")}
              ${button("discard", "discard", "ghost", "danger-button")}
              ${button("save", "save", "primary")}
            </div>
          </div>

          <!-- 1-tap Quick-Mark pill tray (Live) -->
          <div id="fl-mark-box" class="log-quick-marks" hidden>
            <div class="log-card-head">
              <strong class="log-card-title" id="fl-mark-heading" data-i18n="log.quickMarkTitle">${tr("quickMarkTitle")}</strong>
              <button type="button" class="ghost-button compact-button" id="fl-mark-close" data-log="cancel">${tr("cancel")}</button>
            </div>
            <div class="log-pill-grid" id="fl-mark-kinds">
              ${markKinds.map(kind => `<button type="button" class="log-mark-pill" data-log-quickmark="${kind}" data-i18n="log.${kind}">${tr(kind)}</button>`).join("")}
            </div>
            <div id="fl-mark-note-wrap" class="log-mark-note-row" hidden>
              <input id="fl-markNote" maxlength="220" autocomplete="off" spellcheck="false" placeholder="${tr("markNote")}" data-i18n-placeholder="log.markNote"/>
              ${button("add", "addNote", "primary")}
            </div>
          </div>

          <!-- Playback & map controls -->
          <div id="fl-playback-bar" class="log-playback-bar" hidden>
            ${button("play", "play")}
            <div class="log-speed-group" role="group" aria-label="${tr("playSpeed")}" data-i18n-aria-label="log.playSpeed">
              ${playSpeeds.map(s => `<button type="button" class="log-speed-btn${s === playSpeed ? " active" : ""}" aria-pressed="${s === playSpeed}" data-log-speed="${s}">${s}×</button>`).join("")}
            </div>
            ${button("summaryReset", "toSummary")}
          </div>

          <div class="log-btn-row" id="fl-map-controls">
            ${button("follow", "follow")}
            ${button("fit", "fit")}
            ${button("keepMap", "keepMap")}
          </div>

          <div class="log-color-bar" id="fl-color-bar">
            <span data-i18n="log.trackColor">${tr("trackColor")}</span>
            <div class="level-options" role="radiogroup" aria-label="${tr("trackColor")}" data-i18n-aria-label="log.trackColor">
              <label><input type="radio" name="logColorMode" value="teal" data-log-color="teal"/><span data-i18n="log.color.teal">${tr("color.teal")}</span></label>
              <label><input type="radio" name="logColorMode" value="altitude" data-log-color="altitude"/><span data-i18n="log.color.altitude">${tr("color.altitude")}</span></label>
              <label><input type="radio" name="logColorMode" value="speed" data-log-color="speed"/><span data-i18n="log.color.speed">${tr("color.speed")}</span></label>
              <label><input type="radio" name="logColorMode" value="quality" data-log-color="quality"/><span data-i18n="log.color.quality">${tr("color.quality")}</span></label>
            </div>
          </div>
        </div>

        <div id="fl-profile"></div>

        <!-- Auto-detected Airports + Real-to-Sim Route Match (Debrief) -->
        <div id="fl-detect-card" class="log-card" hidden>
          <div class="log-card-head">
            <div class="subheading" data-i18n="log.detect.title">${tr("detect.title")}</div>
            <span class="log-lib-meta" id="fl-detect-badge"></span>
          </div>
          <div id="fl-detect-body" class="log-detect-banner">
            <div>
              <strong id="fl-detect-airports"></strong>
              <span id="fl-detect-runways"></span>
            </div>
            ${button("applyDetected", "detect.apply")}
          </div>
          <div class="log-btn-row" id="fl-match-row">
            ${button("matchPlan", "matchPlan", "primary")}
          </div>
        </div>

        <!-- OOOI & Flight Phase Analysis Card (Estimated) -->
        <div id="fl-phases-card" class="log-card" hidden>
          <div class="log-card-head">
            <div class="subheading" data-i18n="log.phase.title">${tr("phase.title")}</div>
            <span class="log-pill" data-i18n="log.phase.estimatedTag">${tr("phase.estimatedTag")}</span>
          </div>
          <div class="log-phase-grid">
            <div class="log-phase-item"><span data-i18n="log.phase.off">${tr("phase.off")}</span><strong id="fl-ph-off">—</strong></div>
            <div class="log-phase-item"><span data-i18n="log.phase.on">${tr("phase.on")}</span><strong id="fl-ph-on">—</strong></div>
            <div class="log-phase-item"><span data-i18n="log.phase.toc">${tr("phase.toc")}</span><strong id="fl-ph-toc">—</strong></div>
            <div class="log-phase-item"><span data-i18n="log.phase.tod">${tr("phase.tod")}</span><strong id="fl-ph-tod">—</strong></div>
            <div class="log-phase-item"><span data-i18n="log.phase.cruise">${tr("phase.cruise")}</span><strong id="fl-ph-cruise">—</strong></div>
            <div class="log-phase-item"><span data-i18n="log.phase.airborne">${tr("phase.airborne")}</span><strong id="fl-ph-airborne">—</strong></div>
            <div class="log-phase-item"><span data-i18n="log.phase.detour">${tr("phase.detour")}</span><strong id="fl-ph-detour">—</strong></div>
            <div class="log-phase-item"><span data-i18n="log.phase.rates">${tr("phase.rates")}</span><strong id="fl-ph-rates">—</strong></div>
          </div>
          <div id="fl-cabin-box" class="log-phase-grid" hidden>
            <div class="log-phase-item"><span data-i18n="log.cabinPeak">${tr("cabinPeak")}</span><strong id="fl-ph-cabinPeak">—</strong></div>
            <div class="log-phase-item"><span data-i18n="log.cabinRate">${tr("cabinRate")}</span><strong id="fl-ph-cabinRate">—</strong></div>
          </div>
        </div>

        <!-- Quantified Comparison Card -->
        <div class="log-card" id="fl-compare">
          <div class="log-card-head">
            <div class="subheading" data-i18n="log.compare">${tr("compare")}</div>
          </div>
          <div class="log-btn-row">
            ${button("plan", "comparePlan")}
            ${button("fr24", "compareFR24")}
          </div>
          <div id="fl-compare-metrics" class="log-compare-metrics" hidden>
            <div class="log-phase-item"><span data-i18n="log.compareXte">${tr("compareXte")}</span><strong id="fl-cmp-xte">—</strong></div>
            <div class="log-phase-item"><span data-i18n="log.compareAlt">${tr("compareAlt")}</span><strong id="fl-cmp-alt">—</strong></div>
            <div class="log-phase-item"><span data-i18n="log.compareDist">${tr("compareDist")}</span><strong id="fl-cmp-dist">—</strong></div>
          </div>
          <div class="helper-text" id="fl-noReference" data-i18n="log.noReference">${tr("noReference")}</div>
        </div>

        <!-- Collapsible Summary / Details / Events -->
        <details class="log-details" id="fl-summary">
          <summary data-i18n="log.summary">${tr("summary")}</summary>
          <div class="log-details-body">
            <div class="log-kv-list">
              ${["elapsed", "duration", "actual", "avgSpeed", "maxSpeed", "maxAlt", "coverage", "segments", "gaps"].map(key => kvRow(key)).join("")}
            </div>
            <p id="fl-notesView" class="helper-text"></p>
          </div>
        </details>

        <details class="log-details" id="fl-details-box">
          <summary data-i18n="log.accuracy">${tr("accuracy")}</summary>
          <div class="log-details-body">
            <div class="log-kv-list">
              ${["time", "coordinates", "hae", "interval", "delay", "speedAccuracy", "courseAccuracy", "cabin", "cabinAlt"].map(key => kvRow(key)).join("")}
            </div>
          </div>
        </details>

        <details class="log-details" id="fl-markers">
          <summary data-i18n="log.events">${tr("events")}</summary>
          <div class="log-details-body" id="fl-eventList"></div>
        </details>
      </div>
    `;

    get("profile").append(profileHost);
    if (context.searchAirports) {
      attachAirportAutocomplete(get("departure"), context.searchAirports);
      attachAirportAutocomplete(get("arrival"), context.searchAirports);
    }
    syncOptions();
  }

  function syncOptions() {
    for (const node of document.querySelectorAll("[data-log-setting]")) {
      const key = node.dataset.logSetting;
      node.checked = Boolean(settings[key]);
      node.disabled = settingsPending || (key === "lockDetails" && !settings.liveActivity);
      if (key === "liveActivity" || key === "lockDetails") {
        node.closest("label").hidden = !supportsActivities();
      }
    }
    for (const node of settingsHost.querySelectorAll("[data-log-unit]")) {
      node.checked = (node.dataset.logUnit === "metric") === Boolean(settings.metric);
      node.disabled = settingsPending;
    }
    for (const node of settingsHost.querySelectorAll("[data-log-power]")) {
      const selected = node.dataset.logPower === (settings.power || "auto");
      node.classList.toggle("active", selected);
      node.ariaPressed = String(selected);
      node.disabled = settingsPending;
    }
    for (const node of main.querySelectorAll("[data-log-color]")) {
      node.checked = node.dataset.logColor === colorMode;
    }
    for (const node of document.querySelectorAll(".fl-device-options")) {
      node.hidden = !capable();
    }
    show("sessionMap", !settings.offline);
    const keepBtn = action("keepMap");
    if (keepBtn) keepBtn.ariaPressed = String(keepOnMap);
  }

  function action(name) {
    return main.querySelector(`[data-log="${name}"]`);
  }

  function quality(point) {
    const error = value => finite(value) && value > 0 ? whole(value) + " m" : "—";
    return tr("quality", { h: error(point?.horizontalM), v: error(point?.verticalM) });
  }

  function age(point) {
    const delta = point && Date.now() / 1000 - point.time;
    return finite(delta) && delta >= -1 ? Math.max(0, delta) : Infinity;
  }

  function hint(key, fallback = "waiting") {
    const value = tr(key);
    return value === "log." + key ? tr(fallback) : value;
  }

  function setPill(id, text, tone = "") {
    const el = get(id);
    if (!el) return;
    if (el.textContent !== text) el.textContent = text;
    el.className = "log-pill" + (tone ? " " + tone : "");
  }

  function updateDevice() {
    const device = status.device;
    if (!device?.capable) return;
    const point = status.preview;
    const good = device.authorization === "precise";
    const canAutoStart = good || device.authorization === "notDetermined";
    const checking = preview && device.receiving;

    if (status.authorizing) {
      setPill("auth", tr("authorizing"), "is-warn");
    } else if (checking) {
      const stale = age(point) > 15;
      const stateKey = stale ? "waiting" : point.quality === "weak" ? "weak" : "healthy";
      setPill("auth", tr(stateKey), stale ? "is-warn" : point.quality === "weak" ? "is-warn" : "is-good");
    } else {
      const tone = good ? "is-good" : device.authorization === "notDetermined" ? "is-warn" : "is-danger";
      setPill("auth", tr("auth." + device.authorization), tone);
    }

    const accText = checking && finite(age(point))
      ? `${quality(point)} · ${tr("age", { seconds: Math.floor(age(point)) })} · ${altitude(point.altitudeM)} ${altitudeUnit()}`
      : "";
    put("accuracy", accText);
    show("accuracy", Boolean(accText));

    put("sensor", tr("receiver." + device.receiver));
    const powerKey = device.power === "max" ? "maxPower" : device.power === "navigation" ? "navigation" : (device.power || "auto");
    put("currentPower", hint(powerKey, "auto"));
    put("bgSession", device.backgroundSessionActive ? tr("bgActive") : tr("bgStandby"));
    const battery = finite(device.battery) ? whole(device.battery * 100) + "%" : "";
    put("battery", [battery, device.charging && tr("charge"), device.lowPower && tr("saver"),
      ["serious", "critical"].includes(device.thermal) && tr("hot")].filter(Boolean).join(" · ") || "—");
    put("layer", context.offlineName() || tr("noLayer"));

    const startBtn = action("start");
    if (startBtn) {
      startBtn.disabled = !canAutoStart || device.receiver === "wifiOnly" || Boolean(status.authorizing);
      startBtn.textContent = status.authorizing ? tr("authorizing") : tr("start");
    }
    const previewBtn = action("preview");
    if (previewBtn) previewBtn.textContent = preview || status.authorizing ? tr("stopCheck") : tr("preflight");
    show("permissions", !good && device.authorization !== "notDetermined");
    const precBtn = action("precision");
    if (precBtn) precBtn.hidden = device.authorization !== "approximate";
    show("always-banner", good && device.authorizationScope === "whenInUse");
  }

  function title(summary) {
    const airports = [summary.departure, summary.arrival].filter(Boolean).join(" → ");
    return summary.name || [summary.flight, airports].filter(Boolean).join(" · ") || tr("untitled");
  }

  function formatBytes(bytes) {
    const units = ["B", "KB", "MB", "GB"];
    let size = Math.max(0, Number(bytes) || 0);
    let unit = 0;
    while (size >= 1024 && unit < units.length - 1) {
      size /= 1024;
      unit++;
    }
    return size.toFixed(unit ? 1 : 0) + " " + units[unit];
  }

  function renderCareerAndLogbook() {
    if (get("logbook").hidden || libraryVisible) return;
    const finished = allRecords.filter(r => r.state === "finished");
    let totalDistM = 0;
    let totalDurS = 0;
    let maxAltM = null;
    let maxSpdMps = null;
    const airports = new Set();
    for (const item of finished) {
      if (finite(item.distanceM)) totalDistM += item.distanceM;
      if (finite(item.duration)) totalDurS += item.duration;
      if (finite(item.maxAltitudeM)) maxAltM = Math.max(maxAltM ?? -Infinity, item.maxAltitudeM);
      if (finite(item.maxSpeedMps)) maxSpdMps = Math.max(maxSpdMps ?? -Infinity, item.maxSpeedMps);
      if (item.departure) airports.add(item.departure.toUpperCase());
      if (item.arrival) airports.add(item.arrival.toUpperCase());
    }
    put("stat-dist", formatDistance(totalDistM));
    put("stat-time", formatDuration(totalDurS));
    put("stat-count", String(finished.length));
    put("stat-airports", String(airports.size));
    put("career-storage", formatBytes(storageBytes));

    const recordParts = [];
    if (finite(maxAltM)) recordParts.push(`${tr("maxAlt")} ${formatAltLabel(maxAltM)}`);
    if (finite(maxSpdMps)) recordParts.push(`${tr("maxSpeed")} ${speed(maxSpdMps)} ${speedUnit()}`);
    put("career-records", recordParts.join(" · "));

    show("career-records", recordParts.length > 0);
    const fpBtn = action("footprints");
    if (fpBtn) {
      fpBtn.disabled = finished.length === 0;
      fpBtn.ariaPressed = String(footprintsActive);
      fpBtn.textContent = footprintsActive ? tr("footprintsOff") : tr("footprints");
    }

    library.renderLogbook(get("logbook-list"), {
      records: allRecords,
      activeId: status.active?.id || null,
      currentId: record?.summary.id || null,
      onChanged: () => {
        footprintsData = null;
        renderCareerAndLogbook();
      },
    });
  }

  async function loadLibraryList() {
    const token = ++librarySequence;
    const data = await request("list");
    if (token !== librarySequence) return;
    if (footprintsActive) {
      const revisions = new Map((data.records || []).map(item => [item.id, item.revision]));
      if (revisions.size !== allRecords.length || allRecords.some(
        item => !revisions.has(item.id) || revisions.get(item.id) !== item.revision)) clearFootprints();
    }
    allRecords = data.records || [];
    storageBytes = data.bytes || 0;
    put("storage", formatBytes(storageBytes));
    renderCareerAndLogbook();
  }

  function planProfile() {
    // A saved plan contains geometry only. The current calculator may be
    // showing an entirely different route, even if its endpoints match.
    return savedPlan ? null : context.planProfile?.();
  }

  function updateComparisonMetrics(point) {
    const comparePlan = action("plan")?.ariaPressed === "true";
    const compareFR24 = action("fr24")?.ariaPressed === "true";
    const activeRef = compareFR24 && compare.length
      ? { kind: "fr24", pts: compare, profile: null }
      : comparePlan && record?.summary.plan?.length
        ? { kind: "plan", pts: record.summary.plan, profile: planProfile() }
        : null;
    show("compare-metrics", Boolean(activeRef));
    if (!activeRef) return;

    if (referenceCache?.source !== activeRef.pts) {
      const timeline = activeRef.kind === "fr24" ? comparisonTimeline(activeRef.pts) : null;
      const geometry = prepareTrackReference(timeline?.points ?? activeRef.pts, timeline?.startsRun ?? startsSegment);
      referenceCache = { source: activeRef.pts, ...geometry };
      summaryXteCache = null;
    }
    const refDistM = referenceCache.distanceM;
    if (refDistM > 100 && finite(record.summary.distanceM)) {
      const deltaM = record.summary.distanceM - refDistM;
      const pct = (deltaM / refDistM) * 100;
      const sign = deltaM >= 0 ? "+" : "";
      const distVal = settings.metric ? `${(deltaM / 1000).toFixed(1)} km` : `${(deltaM / 1852).toFixed(1)} NM`;
      put("cmp-dist", `${sign}${distVal} (${sign}${pct.toFixed(1)}%)`);
    } else {
      put("cmp-dist", "—");
    }

    const isSummaryMode = !isLive() && debriefMode === "summary";
    if (isSummaryMode) {
      const cacheKey = `${record.summary.id}:${version}:${activeRef.kind}:${activeRef.pts.length}`;
      if (summaryXteCache?.key !== cacheKey) {
        const pts = record.points || [];
        const step = Math.max(1, Math.floor(pts.length / 180));
        let sumAbs = 0, maxAbs = 0, count = 0;
        for (let i = 0; i < pts.length; i += step) {
          const p = pts[i];
          if (!(p.segment > 0) || !finite(p.lat)) continue;
          const xte = referenceCache.nearest(p);
          if (!xte) continue;
          sumAbs += xte.absM;
          maxAbs = Math.max(maxAbs, xte.absM);
          count++;
        }
        summaryXteCache = { key: cacheKey, avgM: count ? sumAbs / count : null, maxM: count ? maxAbs : null };
      }
      if (finite(summaryXteCache.avgM)) {
        const avgStr = formatDistance(summaryXteCache.avgM);
        const maxStr = formatDistance(summaryXteCache.maxM);
        put("cmp-xte", `${avgStr} / ${maxStr}`);
      } else {
        put("cmp-xte", "—");
      }
      put("cmp-alt", "—");
      return;
    }

    if (point) {
      const xte = referenceCache.nearest(point);
      if (xte) {
        const side = Math.abs(xte.signedM) < 20 ? "" : xte.signedM < 0 ? "L " : "R ";
        put("cmp-xte", side + formatDistance(xte.absM));
      } else {
        put("cmp-xte", "—");
      }

      let refAltM = xte?.altM ?? null;
      if (activeRef.profile?.length && !orderedBySample() && !untimed()) {
        const start = record.summary.started;
        const span = wallTimeEnd(record) - start;
        if (span > 0) refAltM = planAltitudeAt(activeRef.profile, (point.time - start) / span);
      }
      if (finite(refAltM) && finite(point.altitudeM)) {
        const diffM = point.altitudeM - refAltM;
        const val = settings.metric ? Math.round(diffM) : Math.round(diffM / 0.3048);
        put("cmp-alt", `${val >= 0 ? "+" : ""}${val.toLocaleString("en-US")} ${altitudeUnit()}`);
      } else {
        put("cmp-alt", "—");
      }
    } else {
      put("cmp-xte", "—");
      put("cmp-alt", "—");
    }
  }

  function renderPhases(phases) {
    if (!phases || isLive()) {
      show("phases-card", false);
      return;
    }

    put("ph-off", finite(phases.takeoffTime) ? utc(phases.takeoffTime) : "—");
    put("ph-on", finite(phases.landingTime) ? utc(phases.landingTime) : "—");
    const tocIdx = finite(phases.tocTime) ? sampleIndex(record.points, phases.tocTime) : -1;
    const todIdx = finite(phases.todTime) ? sampleIndex(record.points, phases.todTime) : -1;
    const tocAlt = tocIdx >= 0 ? record.points[tocIdx]?.altitudeM : phases.cruiseAltitudeM;
    const todAlt = todIdx >= 0 ? record.points[todIdx]?.altitudeM : phases.cruiseAltitudeM;
    put("ph-toc", finite(phases.tocTime) ? `${utc(phases.tocTime)}${finite(tocAlt) ? ` · ${formatAltLabel(tocAlt)}` : ""}` : "—");
    put("ph-tod", finite(phases.todTime) ? `${utc(phases.todTime)}${finite(todAlt) ? ` · ${formatAltLabel(todAlt)}` : ""}` : "—");
    put("ph-cruise", finite(phases.cruiseAltitudeM) ? formatAltLabel(phases.cruiseAltitudeM) : "—");
    put("ph-airborne", phases.airborneSeconds
      ? `${formatDuration(phases.airborneSeconds)} / ${formatDuration(record.summary.duration)}`
      : "—");

    if (finite(phases.greatCircleM) && phases.greatCircleM > 0) {
      const gc = formatDistance(phases.greatCircleM);
      const pct = finite(phases.detourRatio) ? ` · +${(phases.detourRatio * 100).toFixed(1)}%` : "";
      put("ph-detour", gc + pct);
    } else {
      put("ph-detour", "—");
    }

    const fmtRate = mps => {
      if (!finite(mps)) return "—";
      return settings.metric ? `${mps.toFixed(1)} m/s` : `${whole(mps * 60 / 0.3048)} fpm`;
    };
    const climbStr = fmtRate(phases.avgClimbMps);
    const descStr = fmtRate(phases.avgDescentMps);
    put("ph-rates", (climbStr === "—" && descStr === "—") ? "—" : `${climbStr} / ${descStr}`);

    const estimates = get("phases-card").querySelectorAll(".log-phase-grid:not(#fl-cabin-box) strong");
    let hasEstimate = false;
    for (const value of estimates) {
      value.parentElement.hidden = value.textContent === "—";
      if (!value.parentElement.hidden) hasEstimate = true;
    }
    const hasCabin = finite(phases.maxCabinAltitudeM) || finite(phases.minCabinPressureHPa);
    show("cabin-box", hasCabin);
    show("phases-card", hasCabin || hasEstimate);
    if (hasCabin) {
      const peakAlt = finite(phases.maxCabinAltitudeM) ? `${altitude(phases.maxCabinAltitudeM)} ${altitudeUnit()}` : "—";
      const minHpa = finite(phases.minCabinPressureHPa) ? ` (${phases.minCabinPressureHPa.toFixed(0)} hPa)` : "";
      put("ph-cabinPeak", peakAlt + minHpa);
      put("ph-cabinRate", finite(phases.maxCabinRateMps) ? fmtRate(phases.maxCabinRateMps) : "—");
    }
  }

  function matchAirports() {
    const { departure, arrival } = record.summary;
    return {
      dep: (departure?.trim() || detectedAirports?.departure?.ident || "").toUpperCase(),
      arr: (arrival?.trim() || detectedAirports?.arrival?.ident || "").toUpperCase(),
    };
  }

  function renderDetectedAirports() {
    const canShow = Boolean(record && !isLive() && record.points?.length >= 2);
    if (!canShow) {
      show("detect-card", false);
      return;
    }
    const { dep: depIdent, arr: arrIdent } = matchAirports();
    const hasDetection = Boolean(detectedAirports?.departure || detectedAirports?.arrival);
    const hasRoutePair = Boolean(depIdent && arrIdent && depIdent !== arrIdent);
    show("detect-card", hasDetection || hasRoutePair);
    if (!hasDetection && !hasRoutePair) return;

    show("detect-body", hasDetection);
    if (hasDetection) {
      const d = detectedAirports.departure;
      const a = detectedAirports.arrival;
      put("detect-airports", `${d?.ident || "----"}  →  ${a?.ident || "----"}`);
      const cleanRwy = r => String(r || "").replace(/^RWY?/i, "");
      const rwys = [
        d?.runway ? `${d.ident} RWY ${cleanRwy(d.runway)}` : d?.name,
        a?.runway ? `${a.ident} RWY ${cleanRwy(a.runway)}` : a?.name,
      ].filter(Boolean).join(" · ");
      put("detect-runways", rwys);
      const needsApply = (d?.ident && d.ident !== record.summary.departure)
        || (a?.ident && a.ident !== record.summary.arrival);
      const applyBtn = action("applyDetected");
      if (applyBtn) applyBtn.hidden = !needsApply;
    }
    put("detect-badge", hasDetection ? tr("detect.localDb") : "");
    show("match-row", hasRoutePair);
    if (hasRoutePair) action("matchPlan").textContent = tr("matchPlan") + " · " + depIdent + " → " + arrIdent;
  }

  async function detectTrackAirports(currentRecord, token) {
    if (!context.detectAirports || !currentRecord?.points?.length) return;
    const detection = ++detectionVersion;
    const valid = currentRecord.points.filter(p => p.segment > 0 && finite(p.lat) && finite(p.lon));
    if (valid.length < 2) return;
    // Use moving takeoff/landing course if available so runway heading scoring works accurately.
    const startRef = (finite(currentRecord.phases?.takeoffTime)
      ? valid.find(p => p.time >= currentRecord.phases.takeoffTime && finite(p.course))
      : null) || valid.find(p => finite(p.course)) || valid[0];
    const endRef = (finite(currentRecord.phases?.landingTime)
      ? valid.findLast(p => p.time <= currentRecord.phases.landingTime && finite(p.course))
      : null) || valid.findLast(p => finite(p.course)) || valid[valid.length - 1];
    try {
      const res = await context.detectAirports({
        start: { lat: valid[0].lat, lon: valid[0].lon, course: startRef?.course },
        end: { lat: valid[valid.length - 1].lat, lon: valid[valid.length - 1].lon, course: endRef?.course },
      });
      if (detection !== detectionVersion || token !== generation || record !== currentRecord) return;
      detectedAirports = res;
      renderDetectedAirports();
    } catch {
      // Non-fatal: nav database may not be loaded or airports outside range.
    }
  }

  function details(point, i, time) {
    const prior = record.points[i - 1];
    const secs = n => finite(n) ? n.toFixed(2) + " s" : "—";
    put("time", point && !untimed() ? new Date(point.time * 1000).toISOString().replace("T", " ") : "—");
    put("coordinates", point ? point.lat.toFixed(6) + ", " + point.lon.toFixed(6) : "—");
    put("hae", finite(point?.ellipsoidM) ? altitude(point.ellipsoidM) + " " + altitudeUnit() : "—");
    put("interval", secs(point && prior?.segment === point.segment ? point.time - prior.time : null));
    put("delay", secs(finite(point?.received) ? Math.max(0, point.received - point.time) : null));
    put("speedAccuracy", finite(point?.speedAccuracy) ? point.speedAccuracy.toFixed(1) + " m/s" : "—");
    put("courseAccuracy", finite(point?.courseAccuracy) ? whole(point.courseAccuracy) + "°" : "—");
    const validP = pressureAt(time);
    put("cabin", validP ? validP.hPa.toFixed(1) + " hPa" : "—");
    const cabM = validP ? isaCabinAltitudeMeters(validP.hPa) : null;
    put("cabinAlt", cabM != null ? `${altitude(cabM)} ${altitudeUnit()}` : "—");
    return { validP, cabM };
  }

  function pressureAt(time) {
    if (orderedBySample() || !finite(time)) return null;
    return record.pressure[sampleIndex(record.pressure, time, 15, intervals.boundaries)] ?? null;
  }

  function renderSummaryHero() {
    if (!record) return;
    const s = record.summary;
    setPill("health", untimed() ? tr("library.noTime") : tr("modeSummary"), "is-good");
    put("errors", `${whole(s.count)} ${tr("pointsWord")}`);
    put("altLabel", tr("maxAlt"));
    put("altUnit", altitudeUnit());
    put("alt", altitude(s.maxAltitudeM));
    put("groundLabel", tr("maxSpeed"));
    put("groundUnit", speedUnit());
    put("ground", speed(s.maxSpeedMps));
    put("trackAngleLabel", tr("actual"));
    put("trackAngleUnit", settings.metric ? "km" : "NM");
    put("trackAngle", finite(s.distanceM) ? (settings.metric ? (s.distanceM / 1000).toFixed(1) : (s.distanceM / 1852).toFixed(1)) : "—");

    put("rate", finite(record.phases?.cruiseAltitudeM)
      ? `${tr("phase.cruise")} ${formatAltLabel(record.phases.cruiseAltitudeM)}`
      : "");
    put("distance", s.untimed ? tr("library.noTime") : formatTime(s.started));
    const latest = record.points.at(-1);
    put("source", latest ? hint("source." + latest.source, "source.import") : "—");
    put("cursor", !untimed() && record.points.length > 1 ? tr("scrubHint") : "");
    const resetBtn = action("summaryReset");
    if (resetBtn) resetBtn.hidden = true;
    const peaks = [];
    if (finite(s.maxAltitudeM)) peaks.push(`${tr("maxAlt")} ${altitude(s.maxAltitudeM)} ${altitudeUnit()}`);
    if (finite(s.maxSpeedMps)) peaks.push(`${tr("maxSpeed")} ${speed(s.maxSpeedMps)} ${speedUnit()}`);
    profile.setReadout(peaks.join(" · "));
    details(null, -1, null);
    updateComparisonMetrics(null);
    if (canPlot()) mapLayer?.cursor(null, { follow: false });
  }

  function seek(time, live = false, sample = false) {
    if (!record) return;
    if (!live && debriefMode === "summary") {
      renderSummaryHero();
      return;
    }
    const points = record.points;
    if (!live && orderedBySample() && !sample) {
      const match = points.findIndex(point => point.time === time);
      time = match >= 0 ? match : null;
    }
    cursorTime = time;
    const latest = points.at(-1);
    const stale = live && (!status.latest || age(latest) > 15 || status.active.state !== "recording" || status.warning);
    const index = live ? (stale ? -1 : points.length - 1)
      : orderedBySample() ? (finite(time) ? Math.round(time) : -1)
      : untimed() ? -1 : sampleIndex(points, time, intervals.gapLimit, intervals.boundaries);
    const point = points[index];
    let health = "noSample";
    let tone = "is-warn";
    if (live && status.active.state !== "recording") {
      health = "status." + status.active.state;
      tone = status.active.state === "interrupted" ? "is-danger" : "is-warn";
    } else if (!point) {
      health = live ? (status.latest || status.warning ? "lost" : "waiting") : "noSample";
      tone = health === "lost" ? "is-danger" : "is-warn";
    } else if (live && age(point) > 5) {
      health = "delayed";
      tone = "is-warn";
    } else if (!finite(point.altitudeM)) {
      health = "missingAlt";
      tone = "is-warn";
    } else if (live) {
      health = point.quality === "weak" ? "weak" : "healthy";
      tone = health === "healthy" ? "is-good" : "is-warn";
    } else if (isLive()) {
      health = "inspecting";
      tone = "";
    } else {
      health = "status.finished";
      tone = "is-good";
    }
    setPill("health", untimed() ? tr("library.noTime") : tr(health), tone);
    put("errors", quality(point));
    put("altLabel", tr("alt"));
    put("altUnit", "MSL · " + altitudeUnit());
    put("alt", altitude(point?.altitudeM));
    put("groundLabel", tr("ground"));
    put("groundUnit", speedUnit());
    put("ground", speed(point?.speedMps));
    put("trackAngleLabel", tr("trackAngle"));
    put("trackAngleUnit", "°T");
    put("trackAngle", finite(point?.course) ? String(Math.round(point.course) % 360).padStart(3, "0") : "—");
    const rate = verticalRate(points, index);
    const vs = !finite(rate) ? "—" : settings.metric ? rate.toFixed(1) + " m/s" : whole(rate * 60 / 0.3048) + " fpm";
    const { validP, cabM } = details(point, index, orderedBySample() ? point?.time : time);
    const cabinBit = cabM != null ? ` · ${tr("cabinAltShort")} ${altitude(cabM)} ${altitudeUnit()}` : "";
    put("rate", tr("speedV") + " " + vs + cabinBit);
    put("distance", tr("actual") + " " + formatDistance(record.summary.distanceM));
    const source = point || (live ? status.latest : latest);
    put("source", source ? hint("source." + source.source, "source.import") : "—");
    const measured = live ? status.latest : point;
    const stamp = orderedBySample() ? measured?.time : measured?.time ?? time;
    const delay = live && finite(age(measured)) ? tr("age", { seconds: Math.floor(age(measured)) }) + " · " : "";
    put("cursor", untimed() ? "" : delay + utc(stamp));

    const resetBtn = action("summaryReset");
    if (resetBtn) resetBtn.hidden = live;

    const readoutParts = [
      finite(point?.altitudeM) ? `${altitude(point.altitudeM)} ${altitudeUnit()}` : "",
      finite(point?.speedMps) ? `${speed(point.speedMps)} ${speedUnit()}` : "",
      validP && cabM != null ? `${tr("cabinAltShort")} ${altitude(cabM)} ${altitudeUnit()} (${validP.hPa.toFixed(0)} hPa)` : "",
      !untimed() && finite(stamp) ? utc(stamp) : "",
    ].filter(Boolean);
    profile.setReadout(readoutParts.join(" · "));

    updateComparisonMetrics(point);
    if (!live) profile.cursor(time);
    if (canPlot()) mapLayer?.cursor(point || null, { follow: follow && !isLive() });
  }

  function renderTimeline() {
    const { events, summary } = record;
    const key = [version, events.length, summary.segments, summary.state, currentLanguage()].join(":");
    if (lastTimeline === key) return;
    lastTimeline = key;
    const entries = events.map(event => ({
      time: event.time,
      name: hint("event." + event.kind, "event.mark"),
      text: event.kind === "interruption" ? hint("error." + event.text, "lost") : event.text,
    }));
    const gaps = record.timing?.gaps || [];
    const boundaries = events.filter(e => e.kind === "pause" || e.kind === "resume")
      .sort((a, b) => a.time - b.time);
    // Use one cadence for the plot, playback and manual scrubbing. A sparse
    // import may still have a continuous leg; show its nearest real sample.
    const gapLimit = orderedBySample() || untimed() ? 15 : importedGapLimit(record.points);
    intervals = { gaps: gaps.length, longest: 0, sparse: record.timing?.sparse || 0, boundaries, gapLimit };
    for (const { start, end, reason } of gaps) {
      intervals.longest = Math.max(intervals.longest, end - start);
      const label = reason === "waiting" ? tr(reason) : reason && hint("error." + reason, "lost");
      entries.push({
        time: start,
        name: tr("event.gap"),
        text: [label, "→ " + utc(end), formatDuration(end - start)].filter(Boolean).join(" · "),
      });
    }
    const list = get("eventList");
    list.replaceChildren();
    show("markers", entries.length > 0);
    entries.sort((a, b) => a.time - b.time);
    let cursor = 0;
    const makeRow = (label, detail, onClick) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "log-event-item";
      const strong = document.createElement("strong");
      strong.textContent = label;
      const span = document.createElement("span");
      span.textContent = detail;
      btn.append(strong, span);
      btn.addEventListener("click", onClick);
      return btn;
    };
    function more() {
      const limit = Math.min(entries.length, cursor + 50);
      while (cursor < limit) {
        const e = entries[cursor++];
        list.append(makeRow(e.name + " · " + utc(e.time), e.text || "", () => {
          stopPlayback();
          debriefMode = "cursor";
          seek(e.time);
        }));
      }
      if (cursor < entries.length) {
        const next = makeRow(tr("more"), String(entries.length - cursor), () => { next.remove(); more(); });
        list.append(next);
      }
    }
    more();
  }

  function statistics(summary) {
    const fraction = value => summary.duration > 0 ? Math.min(100, Math.round(value / summary.duration * 100)) + "%" : "—";
    put("elapsed", untimed() || orderedBySample() ? "—" : formatDuration((summary.ended ?? Date.now() / 1000) - summary.started));
    put("duration", untimed() ? "—" : formatDuration(summary.duration));
    put("actual", formatDistance(summary.distanceM));
    // Prefer moving/bounded average speed from FlightLogPhaseSummary (fixes avgSpeed > maxSpeed anomaly).
    const boundedAvg = record.phases?.avgGroundSpeedMps;
    const travelTime = summary.covered + intervals.sparse;
    const rawAvg = travelTime > 0 ? summary.distanceM / travelTime : null;
    const effectiveAvg = finite(boundedAvg)
      ? boundedAvg
      : (finite(rawAvg) && finite(summary.maxSpeedMps) ? Math.min(rawAvg, summary.maxSpeedMps) : rawAvg);
    put("avgSpeed", finite(effectiveAvg) ? speed(effectiveAvg) + " " + speedUnit() : "—");
    put("maxSpeed", finite(summary.maxSpeedMps) ? speed(summary.maxSpeedMps) + " " + speedUnit() : "—");
    put("maxAlt", finite(summary.maxAltitudeM) ? altitude(summary.maxAltitudeM) + " " + altitudeUnit() : "—");
    put("coverage", orderedBySample() ? "—" : fraction(summary.covered) + " / " + fraction(summary.altitudeCovered));
    put("segments", whole(summary.count) + " / " + whole(summary.segments));
    put("gaps", untimed() || orderedBySample() ? "—" : intervals.gaps + " / " + formatDuration(intervals.longest));
    put("notesView", summary.notes || "");
    show("notesView", Boolean(summary.notes));
  }

  function stopPlayback() {
    if (!playing) return;
    playing = false;
    if (playRaf) {
      cancelAnimationFrame(playRaf);
      playRaf = 0;
    }
    const playBtn = action("play");
    if (playBtn) {
      playBtn.textContent = tr("play");
      playBtn.ariaPressed = "false";
    }
  }

  function togglePlayback() {
    if (!record || isLive() || untimed() || !record.points.length) return;
    if (playing) {
      stopPlayback();
      return;
    }
    playing = true;
    debriefMode = "cursor";
    const bySample = orderedBySample();
    const minT = bySample ? 0 : record.summary.started;
    const maxT = bySample ? Math.max(0, record.points.length - 1) : (record.summary.ended ?? record.points.at(-1)?.time ?? minT);
    if (!finite(cursorTime) || cursorTime >= maxT) cursorTime = minT;
    const playBtn = action("play");
    if (playBtn) {
      playBtn.textContent = tr("pausePlay");
      playBtn.ariaPressed = "true";
    }
    lastPlayStamp = performance.now();
    const tick = (now) => {
      if (!playing || !record) return;
      const dt = Math.min(0.25, Math.max(0, (now - lastPlayStamp) / 1000));
      lastPlayStamp = now;
      const advance = bySample ? dt * Math.max(1, playSpeed / 2) : dt * playSpeed;
      const nextTime = (cursorTime ?? minT) + advance;
      if (nextTime >= maxT) {
        seek(maxT, false, true);
        stopPlayback();
        return;
      }
      seek(nextTime, false, true);
      playRaf = requestAnimationFrame(tick);
    };
    playRaf = requestAnimationFrame(tick);
  }

  function syncMapOverlayContext() {
    const showOverlays = active() && (Boolean(record) || footprintsActive);
    context.review(showOverlays);
    if (mapLayer) {
      mapLayer.setVisible(shouldKeepMapVisible());
    }
  }

  function render(fitBounds = false) {
    if (!record) return;
    const live = isLive();
    const summary = record.summary;
    const running = live && status.active.state === "recording";
    if (!mapLayer) mapLayer = createLogMap(context);
    const waiting = live && (age(status.latest) > 15 || !!status.warning || !running);
    const comparePlan = action("plan")?.ariaPressed === "true";
    const compareFR24 = action("fr24")?.ariaPressed === "true";
    renderTimeline();
    const options = {
      revision: version,
      boundaries: intervals.boundaries,
      gapLimit: intervals.gapLimit,
      live,
      waiting,
      follow: active() && live && follow && running && !waiting,
      comparePlan,
      compareFR24,
      planProfile: comparePlan ? planProfile() : null,
      metric: settings.metric,
      showPressure: record.pressure.length > 0,
      fr24: compare,
      colorMode,
      trimWindow: libraryVisible ? trimWindow : null,
      fitBounds,
    };

    syncMapOverlayContext();
    if (shouldKeepMapVisible()) {
      mapLayer.render(record, options);
    }
    const heldTime = active() && !libraryVisible ? profile.render(record, options) : null;

    const heroCard = get("hero-card");
    if (heroCard) heroCard.classList.toggle("is-live-card", live);
    put("name", title(summary));
    const routeStr = [summary.departure, summary.arrival].filter(Boolean).join(" → ");
    const flightExtra = summary.flight && summary.flight !== summary.name ? summary.flight : "";
    const subStr = [routeStr, flightExtra].filter(Boolean).join(" · ");
    put("routeSub", subStr);
    show("routeSub", Boolean(subStr && summary.name));
    put("clock", untimed() ? "—" : formatDuration(summary.duration));

    action("follow").disabled = untimed() || !record.points.length;
    action("follow").ariaPressed = String(follow);
    action("keepMap").ariaPressed = String(keepOnMap);
    action("plan").disabled = !summary.plan?.length;
    action("plan").textContent = tr(savedPlan ? "planSnapshot" : "planCurrent");
    action("fr24").disabled = !compare.length;
    action("export").disabled = !record.points.length;
    action("new").textContent = "← " + tr(status.active && !live ? "active" : "backToBook");
    const hasReference = Boolean(compare.length || summary.plan?.length);
    get("compare").querySelector(".log-btn-row").hidden = !hasReference;
    show("noReference", !hasReference);
    show("map-controls", record.points.length > 0);
    show("color-bar", record.points.length > 0);
    show("live-actions", live && !activeDialog);
    show("review-actions", !live);
    show("playback-bar", !live && !untimed() && record.points.length > 1);
    show("extra", live && supportsActivities() && settings.liveActivity && status.active.state !== "interrupted");
    action("pause").hidden = !running;
    action("resume").hidden = running;
    action("mark").hidden = !running;
    if (activeDialog === "finish") {
      const empty = !summary.count && !record.points.length;
      put("question", tr(empty ? "confirmEmpty" : "confirmEnd"));
      action("discard").hidden = !empty;
    }

    const device = status.device || {};
    show("access", live && device.capable && device.authorization !== "precise");
    const warning = [];
    if (orderedBySample()) warning.push(tr("bySample"));
    if (live) {
      if (summary.state === "interrupted" && status.warning !== "storage") warning.push(tr("recovery"));
      if (status.warning || device.error) warning.push(hint("error." + (status.warning || device.error), "lost"));
      if (settings.pressure && ["unavailable", "denied"].includes(device.pressure)) {
        warning.push(tr(device.pressure === "denied" ? "pressureDenied" : "pressureOff"));
      }
      if (["serious", "critical"].includes(device.thermal)) warning.push(tr("hot"));
    }
    put("warning", warning.join(" · "));
    show("warning", warning.length > 0);

    statistics(summary);
    renderPhases(record.phases);
    renderDetectedAirports();

    const origin = orderedBySample() ? 0 : record.points[0]?.time ?? summary.started;
    if (live && finite(heldTime)) {
      seek(heldTime, false, true);
    } else if (live) {
      seek(Date.now() / 1000, true, true);
    } else if (debriefMode === "cursor") {
      seek(cursorTime ?? origin, false, true);
    } else {
      renderSummaryHero();
    }
  }

  function resetRecord() {
    stopPlayback();
    cancelAnimationFrame(trimFrame);
    trimFrame = 0;
    generation++;
    record = null;
    revision = "";
    cursorTime = null;
    debriefMode = "summary";
    detectedAirports = null;
    trimWindow = null;
    markTime = null;
    eventCount = 0;
    savedPlan = false;
    summaryXteCache = null;
    referenceCache = null;
    if (!footprintsActive) mapLayer?.clear();
    profile.clear();
    syncMapOverlayContext();
    activeDialog = "";
    show("confirm", false);
    show("mark-box", false);
  }

  function views() {
    main.hidden = libraryVisible;
    libraryHost.hidden = !libraryVisible;
    if (!viewModeChosen) {
      viewMode = capable() ? "record" : "logbook";
    }
    const showTabs = capable() && !record && !loading;
    show("mode-tabs", showTabs);
    if (showTabs) {
      for (const btn of main.querySelectorAll("[data-log-mode]")) {
        const isCurrent = btn.dataset.logMode === viewMode;
        btn.classList.toggle("active", isCurrent);
        btn.setAttribute("aria-selected", String(isCurrent));
      }
      show("live-dot", Boolean(status.active));
    }

    const showReady = !record && !loading && capable() && viewMode === "record";
    const showBook = !record && !loading && (!capable() || viewMode === "logbook");
    show("ready", showReady);
    show("logbook", showBook);
    show("track", Boolean(record));

    if (!record && !footprintsActive) {
      mapLayer?.clear();
    }
    syncMapOverlayContext();
    if (showReady) {
      show("link", context.flightPlan().plan.length > 1);
      updateDevice();
    }
  }

  function updateStatus(next) {
    if (next.startError && next.startError !== status.startError) notify(explain(next.startError));
    if (pendingStart && !next.authorizing) {
      pendingStart = false;
      if (next.active?.state === "recording") {
        for (const field of ["flight", "departure", "arrival", "notes"]) get(field).value = "";
        get("attach").checked = false;
        get("offlineOnly").checked = false;
        showBookExplicitly = false;
      }
    }
    status = next;
    if (next.checking === false) preview = false;
    if (next.settings && !settingsPending) settings = next.settings;
    syncOptions();
    updateDevice();
    if (!loading) show("busy", false);
    const info = next.active;
    indicator.hidden = !info;
    if (info) {
      let state = "status." + info.state;
      if (info.state === "recording" && !next.latest) state = "waiting";
      if (info.state === "recording" && (next.warning || (next.latest && age(next.latest) > 15))) state = "lost";
      const badge = state === "status.recording" ? "REC" : tr(state);
      const metrics = [];
      if (state === "status.recording" && finite(next.latest.altitudeM)) metrics.push(formatAltLabel(next.latest.altitudeM));
      if (state === "status.recording" && finite(next.latest.speedMps)) metrics.push(`${speed(next.latest.speedMps)} ${speedUnit()}`);
      indicator.innerHTML = `<span class="log-hud-dot" aria-hidden="true"></span>`
        + `<span class="log-hud-badge">${badge}</span>`
        + `<span>${formatDuration(info.duration)}</span>`
        + (metrics.length ? `<span class="log-hud-sep">·</span><span class="log-hud-metrics">${metrics.join(" · ")}</span>` : "");
      indicator.dataset.state = state;
    }
    context.setLogOffline(Boolean(info && (settings.offline || info.offlineOnly)));
    if (finite(next.bytes) && next.bytes > 0) {
      storageBytes = next.bytes;
      put("storage", formatBytes(next.bytes));
    }
  }

  async function loadPages(id, token, sequence = pollSequence) {
    let page;
    do {
      page = await request("open", {
        id, revision, eventCount,
        segmentCount: record?.summary.segments,
        offset: record?.points.length || 0,
        pressureOffset: record?.pressure.length || 0,
      });
      if (token !== generation || sequence !== pollSequence) return false;
      if (revision !== page.revision || !record || record.summary.id !== id) {
        version++;
        revision = page.revision;
        record = page.record;
        savedPlan = Boolean(record.summary.plan?.length);
        if (!savedPlan) record.summary.plan = context.flightPlan().plan;
      } else {
        if (page.offset !== record.points.length || page.pressureOffset !== record.pressure.length) return false;
        const plan = record.summary.plan;
        record.summary = page.record.summary;
        record.summary.plan = plan;
        record.points.push(...page.record.points);
        record.pressure.push(...page.record.pressure);
        if (page.record.events.length) record.events = page.record.events;
      }
      if (page.timing) record.timing = page.timing;
      if (page.phases) record.phases = page.phases;
      eventCount = record.events.length;
    } while (page.hasMore);
    if (isLive()) record.summary = { ...status.active, plan: record.summary.plan };
    return true;
  }

  async function open(id) {
    if (!id) return;
    if (context.telemetryRunning()) {
      if (!window.confirm(tr("switch"))) return;
      context.stopTelemetry();
    }
    if (preview || status.authorizing) await stopCheck();
    showBookExplicitly = false;
    clearFootprints();
    libraryVisible = false;
    library.destroy();
    resetRecord();
    const token = generation;
    loading = true;
    views();
    show("busy", true);
    put("busy", tr("loading"));
    scrollTop();
    try {
      if (!await loadPages(id, token)) return;
      follow = isLive();
      debriefMode = isLive() ? "cursor" : "summary";
      compare = context.comparison();
      action("plan").ariaPressed = "false";
      action("fr24").ariaPressed = "false";
      get("summary").open = false;
      views();
      render(!isLive());
      if (!isLive()) detectTrackAirports(record, token);
    } catch (error) {
      if (token === generation) { resetRecord(); views(); notify(error.message); }
    } finally {
      if (token === generation || !record) { loading = false; show("busy", false); views(); }
    }
  }

  async function refresh() {
    if (record) await open(record.summary.id);
    else await back();
  }

  async function back() {
    library.destroy();
    libraryVisible = false;
    trimWindow = null;
    if (!record && status.active && !showBookExplicitly) {
      await open(status.active.id);
    } else {
      views();
      if (record) render();
      else await loadLibraryList();
    }
    scrollTop();
  }

  function libraryPage(kind) {
    stopPlayback();
    profile.cancelGesture();
    libraryVisible = true;
    views();
    scrollTop();
    // Do NOT clear mapLayer on Edit / Export — map stays live with real-time trim preview!
    if (kind === "edit") return library.edit(record, { detected: detectedAirports });
    return library.exportRecord(record);
  }

  async function toggleFootprints() {
    if (footprintsActive) {
      footprintsActive = false;
      mapLayer?.clear();
      syncMapOverlayContext();
      renderCareerAndLogbook();
      return;
    }
    if (!footprintsData) {
      const token = ++footprintsVersion;
      const data = await request("footprints");
      if (token !== footprintsVersion || !active() || record || libraryVisible) return;
      footprintsData = data;
    }
    const tracks = footprintsData?.tracks || [];
    if (!tracks.length) {
      notify(tr("footprintsEmpty"));
      return;
    }
    footprintsActive = true;
    if (!mapLayer) mapLayer = createLogMap(context);
    syncMapOverlayContext();
    mapLayer.renderFootprints(tracks, {
      fitBounds: true,
      onOpen: id => run(() => open(id)),
      formatMeta: item => [
        item.untimed ? tr("library.noTime") : formatTime(item.started),
        `${formatDuration(item.duration)} · ${formatDistance(item.distanceM)}`,
      ].filter(Boolean).join("\n"),
    });
    renderCareerAndLogbook();
    notify(tr("footprintsLoaded", { count: tracks.length }), "success");
  }

  async function stopCheck() {
    preview = false;
    updateDevice();
    if (bridge) await request("stopPreview");
    pendingStart = false;
    status.authorizing = false;
    updateDevice();
  }

  function schedule() {
    clearTimeout(timer);
    if (bridge && !document.hidden && (linkPending || status.active || status.authorizing || preview || active())) {
      timer = window.setTimeout(poll, 1000);
    }
  }

  async function poll() {
    if (!bridge || document.hidden || busy || loading) { schedule(); return; }
    if (linkPending) {
      linkPending = false;
      await run(async () => {
        const { openLog } = await request("takeLink");
        if (!openLog) return;
        updateStatus(await request("status"));
        context.showLogTab();
        await open(openLog);
      });
    }
    const seq = ++pollSequence;
    const token = generation;
    try {
      const next = await request(tab === "settings" ? "storage" : "status");
      if (seq !== pollSequence || busy || loading || token !== generation) return;
      const previous = status.active;
      updateStatus(next);
      if (record && token === generation && next.active?.id === record.summary.id) {
        if (await loadPages(record.summary.id, token, seq)) render();
      } else if (active() && !showBookExplicitly && !libraryVisible && next.active && !record) {
        await open(next.active.id);
      } else if (previous && !next.active && previous.id === record?.summary.id) {
        await open(previous.id);
      }
    } catch (error) {
      if (seq !== pollSequence || token !== generation) return;
      if (active()) put("busy", error.message);
      show("busy", active());
    } finally { schedule(); }
  }

  async function run(task) {
    if (busy || loading) return;
    busy = true;
    main.setAttribute("aria-busy", "true");
    pollSequence++;
    try { await task(); }
    catch (error) { notify(error.message); }
    finally {
      busy = false;
      main.removeAttribute("aria-busy");
      schedule();
    }
  }

  async function control(name, params = {}) {
    const id = status.active?.id;
    const result = await request(name, { id, ...params });
    if (name === "mark") markTime = result.markTime;
    if (name === "annotate") {
      eventCount = -1;
      lastTimeline = "";
    }
    updateStatus(result);
    if (name === "discard") {
      resetRecord();
      await back();
    } else if (name === "finish") {
      await open(result.openLog || id);
    } else if (name === "start") {
      preview = false;
      if (result.active?.id) await open(result.active.id);
    } else if (record && isLive()) {
      // Resume preserves the viewport and the existing trace. A revised journal
      // still returns a replacement page rather than an incremental append.
      if (name === "resume") preview = false;
      if (await loadPages(id, generation)) render();
    }
  }

  function dialog(name) {
    activeDialog = name;
    show("confirm", name === "finish");
    show("mark-box", name === "mark");
    if (name === "mark") {
      markTime = null;
      put("mark-close", tr("cancel"));
      show("mark-kinds", true);
      show("mark-note-wrap", false);
      put("mark-heading", tr("quickMarkTitle"));
    }
    render();
    if (name) get(name === "mark" ? "mark-box" : "confirm").scrollIntoView({ block: "nearest" });
  }

  async function quickMark(kind) {
    const label = kind !== "custom" ? tr(kind) : "";
    await control("mark", { name: label });
    markPrefix = label;
    show("mark-kinds", false);
    get("markNote").value = "";
    put("mark-close", tr("skipNote"));
    action("add").disabled = true;
    show("mark-note-wrap", true);
    put("mark-heading", `${tr("markSaved")} (${label || tr("event.mark")})`);
    if (kind === "custom") get("markNote").focus();
  }

  async function checking() {
    preview = true;
    try {
      await control("preview");
    } catch (error) {
      preview = false;
      updateDevice();
      throw error;
    }
  }

  async function launch() {
    if (context.telemetryRunning()) {
      if (!window.confirm(tr("switch"))) return;
      context.stopTelemetry();
    }
    const info = {
      flight: get("flight").value.trim(),
      notes: get("notes").value.trim(),
      departure: get("departure").value.trim().toUpperCase(),
      arrival: get("arrival").value.trim().toUpperCase(),
    };
    info.offlineOnly = !settings.offline && get("offlineOnly").checked;
    if (get("attach").checked) info.plan = context.flightPlan().plan;
    pendingStart = true;
    try {
      await control("start", info);
      if (status.authorizing && !active()) await stopCheck();
    } catch (error) {
      pendingStart = false;
      throw error;
    }
  }

  async function applyDetectedAirports() {
    if (!record || !detectedAirports) return;
    const changes = { id: record.summary.id, revision: record.summary.revision ?? record.summary.id };
    if (detectedAirports.departure?.ident) changes.departure = detectedAirports.departure.ident;
    if (detectedAirports.arrival?.ident) changes.arrival = detectedAirports.arrival.ident;
    await request("edit", changes);
    notify(tr("detect.applied"), "success");
    render();
  }

  async function matchTrackToPlan() {
    if (!record || !context.matchTrackToPlan) return;
    const { dep, arr } = matchAirports();
    const token = generation;
    if (!dep || !arr || dep === arr) {
      notify(tr("detect.needAirports"));
      return;
    }
    const sampled = downsampleForTrackMatch(record.points, 550);
    if (sampled.length < 2) {
      notify(tr("error.empty"));
      return;
    }
    const btn = action("matchPlan");
    if (btn) btn.disabled = true;
    try {
      const current = () => generation === token && active();
      const result = await context.matchTrackToPlan({ departure: dep, arrival: arr, points: sampled, current });
      if (!current() || !result) return;
      // Refresh current plan reference so user can immediately compare real vs matched plan!
      if (!savedPlan) record.summary.plan = context.flightPlan().plan;
      notify(tr("matchPlanDone", { dep, arr }), "success");
      render();
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function activate(name) {
    switch (name) {
      case "preview": return preview || status.authorizing ? stopCheck() : checking();
      case "recheck": return control(status.device.authorization === "approximate" ? "precision" : "permissions");
      case "always":
        await control("always");
        if (status.device?.authorizationScope !== "always") notify(tr("alwaysCheck"));
        return;
      case "start": return launch();
      case "finish": return dialog(name);
      case "mark": return dialog("mark");
      case "cancel": return dialog("");
      case "save": return control("finish");
      case "resume":
        if (status.device.authorization === "approximate") return control("precision");
        if (status.device.authorization === "notDetermined") return checking();
        if (status.device.authorization !== "precise") return control("permissions");
        if (status.device.receiver === "wifiOnly") return checking();
        return control("resume");
      case "pause": case "discard": case "precision": case "permissions": case "activity":
        return control(name);
      case "add": {
        const text = get("markNote").value.trim();
        const combined = [markPrefix, text].filter(Boolean).join(" · ");
        if (combined && markTime != null) {
          await control("annotate", { name: combined, markTime });
        }
        markPrefix = "";
        get("markNote").value = "";
        dialog("");
        notify(tr("added"), "success");
        return;
      }
      case "show":
        if (libraryVisible) {
          library.suspendEdit();
          library.destroy();
          libraryVisible = false;
        }
        showBookExplicitly = true;
        viewMode = "logbook";
        viewModeChosen = true;
        resetRecord();
        context.showLogTab();
        views();
        return loadLibraryList();
      case "edit":
      case "export":
        if (preview || status.authorizing) await stopCheck();
        return libraryPage(name);
      case "import":
        if (preview || status.authorizing) await stopCheck();
        return importFile();
      case "footprints":
        return toggleFootprints();
      case "new":
        viewMode = status.active && !isLive() ? "record" : "logbook";
        showBookExplicitly = viewMode === "logbook";
        viewModeChosen = true;
        resetRecord();
        return back();
      case "play":
        return togglePlayback();
      case "summaryReset":
        stopPlayback();
        debriefMode = "summary";
        profile.cursor(null);
        return renderSummaryHero();
      case "follow":
        follow = !follow;
        return render();
      case "fit":
        follow = false;
        return render(true);
      case "keepMap":
        keepOnMap = !keepOnMap;
        try { localStorage.setItem("simnavLogKeepOnMap", String(keepOnMap)); } catch {}
        syncOptions();
        syncMapOverlayContext();
        return;
      case "plan":
      case "fr24":
        action(name).ariaPressed = String(action(name).ariaPressed !== "true");
        summaryXteCache = null;
        return render();
      case "applyDetected":
        return applyDetectedAirports();
      case "matchPlan":
        return matchTrackToPlan();
      case "maps":
        return context.openMaps();
    }
  }

  async function saveSettings(next) {
    if (settingsPending) return;
    settingsPending = true;
    syncOptions();
    try {
      if (bridge) {
        const response = await request("settings", { settings: next });
        settings = response.settings;
        updateStatus(response);
      } else {
        try { localStorage.setItem("simnavLogMetric", String(next.metric)); } catch {}
        settings = next;
      }
      renderCareerAndLogbook();
      if (record) render();
    } finally {
      settingsPending = false;
      syncOptions();
    }
  }

  async function prepare() {
    try {
      updateStatus(await request("storage"));
    } catch (error) {
      notify(error.message);
    }
  }

  function start() {
    initialized = true;
    if (active()) {
      views();
      loadLibraryList().catch(error => notify(error.message));
    }
    if (bridge) poll();
  }

  function setTab(next) {
    if (next === tab) return;
    tab = next;
    if (!initialized) return;
    if (next !== "log") {
      footprintsVersion++;
      stopPlayback();
      profile.cancelGesture();
      if (preview || status.authorizing) stopCheck().catch(error => notify(error.message));
      syncMapOverlayContext();
      if (next === "settings") {
        if (bridge) poll();
        else loadLibraryList().catch(error => notify(error.message));
      }
      return;
    }
    if (record) {
      if (context.telemetryRunning() && !libraryVisible) {
        if (window.confirm(tr("switch"))) context.stopTelemetry();
        else resetRecord();
      }
    }
    if (record) {
      compare = context.comparison();
      if (!savedPlan) record.summary.plan = context.flightPlan().plan;
    }
    views();
    if (!record && !libraryVisible) loadLibraryList().catch(error => notify(error.message));
    if (bridge) poll();
    if (record) render();
  }

  function localize() {
    syncOptions();
    updateDevice();
    if (!record && !libraryVisible) renderCareerAndLogbook();
    if (libraryVisible) library.localize();
    if (activeDialog === "mark") {
      const editing = !get("mark-note-wrap").hidden;
      put("mark-close", tr(editing && !get("markNote").value.trim() ? "skipNote" : "cancel"));
      if (editing) put("mark-heading", `${tr("markSaved")} (${markPrefix || tr("event.mark")})`);
    }
    if (record) render();
  }

  build();

  for (const host of [main, settingsHost]) {
    host.addEventListener("click", event => {
      const modeBtn = event.target.closest("[data-log-mode]");
      if (modeBtn) {
        viewMode = modeBtn.dataset.logMode;
        showBookExplicitly = viewMode === "logbook";
        if (!showBookExplicitly) {
          clearFootprints();
          if (status.active) return run(() => open(status.active.id));
        } else if (preview || status.authorizing) {
          stopCheck().catch(error => notify(error.message));
        }
        viewModeChosen = true;
        views();
        if (viewMode === "logbook") run(() => loadLibraryList());
        return;
      }
      const speedBtn = event.target.closest("[data-log-speed]");
      if (speedBtn) {
        playSpeed = Number(speedBtn.dataset.logSpeed) || 20;
        for (const b of main.querySelectorAll("[data-log-speed]")) {
          b.classList.toggle("active", b === speedBtn);
          b.ariaPressed = String(b === speedBtn);
        }
        return;
      }
      const quickBtn = event.target.closest("[data-log-quickmark]");
      if (quickBtn) {
        run(() => quickMark(quickBtn.dataset.logQuickmark));
        return;
      }
      const powerBtn = event.target.closest("[data-log-power]");
      if (powerBtn) {
        run(() => saveSettings({ ...settings, power: powerBtn.dataset.logPower }));
        return;
      }
      const buttonEl = event.target.closest("[data-log]");
      if (buttonEl) run(() => activate(buttonEl.dataset.log));
    });

    host.addEventListener("change", event => {
      const node = event.target;
      if (node === get("attach") && node.checked) {
        const plan = context.flightPlan();
        get("departure").value = plan.departure;
        get("arrival").value = plan.arrival;
      }
      if (node.dataset.logUnit) {
        run(() => saveSettings({ ...settings, metric: node.dataset.logUnit === "metric" }));
        return;
      }
      if (node.dataset.logColor) {
        colorMode = node.dataset.logColor;
        try { localStorage.setItem("simnavLogColorMode", colorMode); } catch {}
        if (record) render();
        return;
      }
      const key = node.dataset.logSetting;
      if (key) run(() => saveSettings({ ...settings, [key]: node.checked }));
    });
  }

  get("markNote").addEventListener("input", event => {
    const hasText = Boolean(event.target.value.trim());
    action("add").disabled = !hasText;
    put("mark-close", tr(hasText ? "cancel" : "skipNote"));
  });
  get("markNote").addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) action("add").click();
  });

  indicator.addEventListener("click", () => {
    context.showLogTab();
    if (isLive()) {
      if (activeDialog) get(activeDialog === "mark" ? "mark-box" : "confirm").scrollIntoView({ block: "nearest" });
      else scrollTop();
    } else if (status.active) {
      run(() => open(status.active.id));
    }
  });

  map.on("dragstart", () => {
    follow = false;
    const btn = action("follow");
    if (btn) btn.ariaPressed = "false";
  });

  window.addEventListener("flight-log-open", () => {
    linkPending = true;
    if (initialized) poll();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopPlayback();
      profile.cancelGesture();
      clearTimeout(timer);
      if (preview || status.authorizing) stopCheck().catch(() => {});
      return;
    }
    if (bridge) poll();
    if (record && active()) render();
  });

  return {
    prepare,
    start,
    setTab,
    localize,
    refreshTheme() {
      mapLayer?.refreshTheme?.();
    },
    databaseChanged() {
      detectionVersion++;
      detectedAirports = null;
      library.invalidateDetection();
      if (!record || isLive()) return;
      if (!savedPlan) record.summary.plan = [];
      renderDetectedAirports();
      detectTrackAirports(record, generation);
    },
    async resetSettings() {
      if (!status.active && !settingsPending) await saveSettings({ ...defaults });
      keepOnMap = false;
      colorMode = "teal";
      syncOptions();
      syncMapOverlayContext();
      if (record) render();
    },
    blockTelemetry() {
      if (!pendingStart && !status.authorizing && !status.active && !(active() && record)) return false;
      notify(tr("simConflict"));
      return true;
    },
  };
}
