import { createLogMap, trackLegend } from "./log-map.js";
import { prepareTrackReference } from "../shared/route-exchange.js";
import { logMatchPoints, MATCH_POINT_LIMIT } from "../shared/track-data.js";
import {
  createLogProfile, comparisonTimeline, importedGapLimit, isaCabinAltitudeMeters,
  planAltitudeAt, startsSegment, timeBound, wallTimeEnd,
} from "./log-profile.js";
import { attachAirportAutocomplete, createLogLibrary } from "./log-library.js";

const defaults = {
  metric: false, pressure: false, keepAwake: false, offline: false,
  liveActivity: true, lockDetails: false, power: "auto",
  mapCoordinates: false, mapAltitude: false, lockCoordinates: false, lockAltitude: false,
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

// Seek to a measurement, never an interpolated position across a pause.
function sampleIndex(points, time, gapLimit = 15, boundaries) {
  const left = timeBound(points, time);
  if (!left) return -1;
  const previous = points[left - 1];
  const next = points[left];
  if (!next && time - previous.time > 15) return -1;
  if (next && previous.time !== time && (startsSegment(previous, next) || next.time - previous.time > gapLimit)) return -1;
  const index = !next || time - previous.time < next.time - time ? left - 1 : left;
  // A pause is already a hard boundary before the next fix arrives. Pressure
  // and position have independent samples, but share these recording windows.
  if (boundaries?.length) {
    const windowIndex = timeBound(boundaries, time);
    if (boundaries[windowIndex - 1]?.kind === "pause" || timeBound(boundaries, points[index].time) !== windowIndex) return -1;
  }
  return index;
}

function verticalRate(points, index) {
  const last = points[index];
  if (!finite(last?.altitudeM) || last.quality === "untimed") return null;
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
  const pinned = document.getElementById("logPinned");
  const fixDisplay = document.getElementById("logFix");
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
    if (!bridge) {
      settings.metric = localStorage.getItem("simnavLogMetric") === "true";
      settings.mapCoordinates = localStorage.getItem("simnavLogCoordinates") === "true";
      settings.mapAltitude = localStorage.getItem("simnavLogAltitude") === "true";
    }
    const savedColor = localStorage.getItem("simnavLogColorMode");
    if (["teal", "altitude", "speed", "quality"].includes(savedColor)) colorMode = savedColor;
    keepOnMap = localStorage.getItem("simnavLogKeepOnMap") === "true";
  } catch {}

  let status = {};
  let tab = "";
  let initialized = false;
  let preview = false;
  let monitorRequested = false;
  let monitorStopped = false;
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
  let returnCard = null;
  let storageBytes = 0;
  let lastStorageRead = -Infinity;
  let inspecting = false;
  let selectedIndex = -1;
  let selectedMark = null;
  let matching = false;
  let matchedRoute = false;
  let legendKey = "";
  let alwaysRequested = false;
  let footprintsActive = false;
  let footprintsData = null;
  let detectedAirports = null;
  let trimWindow = null;
  let trimFrame = 0;
  let activeDialog = "";
  let interruptedMark = null;
  let mapLayer;
  let lastTimeline = "";
  let marksOnly = false;
  let qualityRuns = [];
  let qualityCount = 0;
  let markTime = null;
  let markId = null;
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
  let attachedPlan = null;
  const filledAirports = new Set();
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
  const orderedBySample = () => untimed() || Boolean(record?.summary.discontinuousTime);
  const isLive = () => Boolean(record && status.active?.id === record.summary.id);
  const capable = () => Boolean(status.device?.capable);
  const supportsActivities = () => capable() && status.device?.supportsLiveActivities !== false;
  const active = () => tab === "log" && !document.hidden;
  const shouldKeepMapVisible = () => Boolean(
    (active() && (record || footprintsActive))
    || (keepOnMap && record),
  );
  const canPlot = () => Boolean(record && (active() || keepOnMap));

  const profileHost = document.createElement("div");
  const profile = createLogProfile({
    host: profileHost,
    t,
    onTime: inspectTime,
    onPreview: time => {
      if (!record || playing || isLive()) return "";
      const index = orderedBySample() ? Math.round(time) : sampleIndex(record.points, time, intervals.gapLimit, intervals.boundaries);
      const point = record.points[index];
      if (!point) return tr("noSample");
      return [tr("peek"), untimed() ? "#" + (index + 1) : utc(point.time),
        finite(point.altitudeM) && altitude(point.altitudeM) + " " + altitudeUnit(),
        finite(point.speedMps) && speed(point.speedMps) + " " + speedUnit()].filter(Boolean).join(" · ");
    },
    onMark: () => {
      if (isLive() || !record || !finite(cursorTime)) return;
      stopPlayback();
      selectedMark = { index: selectedIndex, time: cursorTime };
      describeMark();
      get("reviewNote").value = "";
      show("review-mark", true);
      get("reviewNote").focus();
    },
  });

  const library = createLogLibrary({
    host: libraryHost,
    t,
    request,
    open: (id, button) => run(() => open(id, button)),
    importArchive: () => run(importFile),
    manage: (action, selection) => run(async () => {
      await request(action, { selection });
      if (action === "deleteMany") await loadLibraryList();
    }),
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
    if (error instanceof TypeError) return tr("error.network");
    const key = "log.error." + String(error?.message || error).split(": ").at(-1);
    return t(key) !== key ? t(key) : tr("error.file");
  }

  async function transport(action, params = {}, file = null) {
    const body = JSON.stringify({ ...params, action });
    if (bridge) return JSON.parse(await bridge(body));
    const headers = file ? { "X-SimNav-Filename": encodeURIComponent(file.name) } : { "Content-Type": "application/json" };
    const response = await fetch(file ? "/api/log/import" : "/api/log",
      runtime.authorizeFetchOptions({ method: "POST", headers, body: file || body }));
    if (!response.ok) {
      const code = (await response.json().catch(() => ({}))).error;
      if (response.status === 413) throw new Error("size");
      if (response.status === 400) throw new Error(code && /^\w+$/.test(code) ? code : "invalid");
      if (response.status >= 500 && ["storage", "unavailable"].includes(code)) throw new Error(code);
      throw new Error(response.status >= 500 || response.status === 403 ? "network" : code || "file");
    }
    if (action !== "export" && action !== "archive") return response.json();
    const name = action === "archive" ? "Flight-Log.simnavlog"
      : `Flight-Log-${record?.summary.flight || params.id.slice(0, 8)}.${params.options.format}`;
    const url = URL.createObjectURL(await response.blob());
    try { download(url, name); }
    finally { setTimeout(() => URL.revokeObjectURL(url), 30000); }
    return {};
  }

  function download(href, filename) {
    const link = document.createElement("a");
    link.href = href;
    link.download = filename.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^\.+/, "");
    document.body.appendChild(link);
    try { link.click(); }
    finally { link.remove(); }
    notify(tr("downloaded"), "success");
  }

  function clearFootprints() {
    footprintsVersion++;
    footprintsData = null;
    if (!footprintsActive) return;
    footprintsActive = false;
    show("footprintHint", false);
    put("footprintHint", "");
    mapLayer?.clear();
    syncMapOverlayContext();
  }

  async function request(action, params, file) {
    try {
      const result = await transport(action, params, file);
      if (["delete", "deleteMany", "edit", "addMark", "import", "finish"].includes(action)) {
        librarySequence++;
        clearFootprints();
      }
      if (action === "delete" || action === "deleteMany") {
        lastStorageRead = -Infinity;
        for (const { id } of params.selection ?? [params]) {
          library.clearDraft(id);
          if (id === record?.summary.id) resetRecord();
        }
        if (action === "delete") {
          // A refresh failure after a committed deletion is not a failed
          // deletion. Keep the row removed and retry on the next list read.
          const info = await transport("list").catch(() => null);
          if (info) updateStorage(info.bytes);
        }
      }
      if (action === "edit") {
        if (params.id === record?.summary.id) {
          const plan = record.summary.plan;
          Object.assign(record.summary, result, { plan });
        }
      }
      return result;
    } catch (error) {
      const message = new Error(explain(error));
      message.code = String(error?.message || error).split(": ").at(-1);
      throw message;
    }
  }

  async function importFile() {
    try {
      const file = bridge ? null : await runtime.pickLogFile();
      if (!bridge && !file) return;
      const summary = await request("import", {}, file);
      if (finite(summary.imported)) {
        await loadLibraryList();
        const similar = summary.similar ? " " + tr("library.similar", { count: summary.similar }) : "";
        notify(tr("library.importReport", summary) + similar, "success");
      } else if (summary.id && active()) await open(summary.id);
      else if (summary.id) await loadLibraryList();
    } catch (error) { notify(error.message); }
  }

  async function exportFile(id, options, previewRevision) {
    const token = generation;
    try {
      await request("export", { id, options, revision: previewRevision });
    } catch (error) {
      if (error.code !== "stale" || token !== generation || !libraryVisible) throw error;
      if (!await loadPages(id, token) || !libraryVisible) throw error;
      // Don't retry a download or silently include newly added data. Rebuild
      // the preview against the new page with optional private fields off.
      library.exportRecord(record, true);
      scrollTop();
      notify(tr("library.previewChanged"));
    }
  }

  async function shareSouvenir(canvas, filename) {
    const dataUrl = canvas.toDataURL("image/png");
    if (bridge) {
      const base64 = dataUrl.split(",")[1] || "";
      await request("shareImage", { imageBase64: base64, filename });
      return;
    }
    download(dataUrl, filename);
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

  function fixOptions(destination) {
    return `<div class="log-fix-options" data-fix-target="${destination}">
      <span data-i18n="log.${destination}Values">${tr(destination + "Values")}</span>
      <div class="level-options">
        ${["Coordinates", "Altitude"].map(key =>
          `<label><input type="checkbox" data-log-setting="${destination + key}"/>
            <span data-i18n="log.raw${key}">${tr("raw" + key)}</span></label>`).join("")}
      </div>
    </div>`;
  }

  function kvRow(key, id = key) {
    return `<div class="log-kv-row"><span data-i18n="log.${key}">${tr(key)}</span><b id="fl-${id}">—</b></div>`;
  }

  function pfdTile(id, labelKey) {
    return `<div class="log-pfd-tile">
      <div class="log-pfd-label">
        <span id="fl-${id}Label" data-i18n="log.${labelKey}">${tr(labelKey)}</span>
        <small id="fl-${id}Unit"></small>
      </div>
      <strong class="log-pfd-value" id="fl-${id}">—</strong>
    </div>`;
  }

  function pfdLabel(id, full, short) {
    put(id + "Label", tr(full));
    const node = get(id + "Label");
    const compact = tr(short);
    if (node.dataset.compact !== compact) node.dataset.compact = compact;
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
      <div class="subheading log-settings-heading" data-i18n="log.title">${tr("title")}</div>
      <div class="log-kv-row">
        <span data-i18n="log.unitMode">${tr("unitMode")}</span>
        <div class="level-options" role="radiogroup" aria-label="${tr("unitMode")}" data-i18n-aria-label="log.unitMode">
          <label><input type="radio" name="logMetricUnit" value="aviation" data-log-unit="aviation"/><span data-i18n="log.unitAviation">${tr("unitAviation")}</span></label>
          <label><input type="radio" name="logMetricUnit" value="metric" data-log-unit="metric"/><span data-i18n="log.unitMetric">${tr("unitMetric")}</span></label>
        </div>
      </div>
      ${fixOptions("map")}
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
          ${fixOptions("lock")}
          <div id="fl-lockHint" class="helper-text" data-i18n="log.lockPrivacy">${tr("lockPrivacy")}</div>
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
          <div id="fl-receiver-warning" class="helper-text" hidden></div>
          <div id="fl-permissions" class="log-btn-row" hidden>
            ${button("precision", "precision")}
            ${button("permissions", "permissions")}
          </div>
        </div>
        <section class="log-details" id="fl-preflight" aria-labelledby="fl-preflight-title">
          <strong id="fl-preflight-title" data-i18n="log.prepareOptions">${tr("prepareOptions")}</strong>
          <div class="log-details-body">
            <div class="log-btn-row">
              ${button("preview", "preflight")}
              ${button("maps", "layer")}
            </div>
            <div id="fl-signal-details" class="log-kv-list">
              ${kvRow("sensor")}
              ${kvRow("power", "currentPower")}
              ${kvRow("bgSession")}
              ${kvRow("battery")}
              ${kvRow("layer")}
            </div>
            ${fixOptions("map")}
            <div class="helper-text" data-i18n="log.monitorHint">${tr("monitorHint")}</div>
            <label class="log-switch-row" id="fl-sessionMap">
              <div><strong data-i18n="log.offlineOnce">${tr("offlineOnce")}</strong></div>
              <span class="settings-switch">
                <input id="fl-offlineOnly" type="checkbox"/>
                <span class="settings-switch-track" aria-hidden="true"><i></i></span>
              </span>
            </label>
            <div class="helper-text" data-i18n="log.privacy">${tr("privacy")}</div>
          </div>
        </section>
        <details class="log-details" id="fl-always-banner" hidden>
          <summary data-i18n="log.alwaysTitle">${tr("alwaysTitle")}</summary>
          <div class="log-details-body">
            <span id="fl-always-hint" class="helper-text" data-i18n="log.alwaysHint">${tr("alwaysHint")}</span>
            ${button("always", "alwaysUpgrade")}
          </div>
        </details>

        <details class="log-details" id="fl-meta">
          <summary data-i18n="log.metadata">${tr("metadata")}</summary>
          <div class="log-details-body">
            <label class="log-switch-row" id="fl-link">
              <div>
                <strong data-i18n="log.attach">${tr("attach")}</strong>
                <span id="fl-attachment" hidden></span>
              </div>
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
            <button type="button" data-log="airports" class="log-stat-tile"><span data-i18n="log.careerAirports">${tr("careerAirports")}</span><strong id="fl-stat-airports">0</strong></button>
          </div>
          <div id="fl-career-records" class="log-records-foot"></div>
          <div id="fl-footprintHint" class="log-lib-meta" role="status" hidden></div>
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
              <button type="button" id="fl-health" class="log-pill" aria-live="polite" data-log="returnLive" disabled></button>
              <span id="fl-errors" class="log-lib-meta"></span>
            </div>
            <button type="button" class="log-text-action" id="fl-more" data-log="moreLive" aria-controls="fl-flight-options" aria-expanded="false" hidden>•••</button>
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
            <div class="log-speed-group" id="fl-play-speed" role="group" aria-label="${tr("playSpeed")}" data-i18n-aria-label="log.playSpeed">
              ${playSpeeds.map(s => `<button type="button" class="log-speed-btn${s === playSpeed ? " active" : ""}" aria-pressed="${s === playSpeed}" data-log-speed="${s}">${s}×</button>`).join("")}
            </div>
            ${button("summaryReset", "toSummary")}
          </div>

          <div class="log-btn-row" id="fl-map-controls">
            ${button("follow", "follow")}
            ${button("fit", "fit")}
            ${button("keepMap", "keepMap")}
          </div>

          <div class="log-flight-options" id="fl-flight-options">
            <div class="log-color-bar" id="fl-color-bar">
              <span data-i18n="log.trackColor">${tr("trackColor")}</span>
              <div class="level-options" role="radiogroup" aria-label="${tr("trackColor")}" data-i18n-aria-label="log.trackColor">
                <label><input type="radio" name="logColorMode" value="teal" data-log-color="teal"/><span data-i18n="log.color.teal">${tr("color.teal")}</span></label>
                <label><input type="radio" name="logColorMode" value="altitude" data-log-color="altitude"/><span data-i18n="log.color.altitude">${tr("color.altitude")}</span></label>
                <label><input type="radio" name="logColorMode" value="speed" data-log-color="speed"/><span data-i18n="log.color.speed">${tr("color.speed")}</span></label>
                <label><input type="radio" name="logColorMode" value="quality" data-log-color="quality"/><span data-i18n="log.color.quality">${tr("color.quality")}</span></label>
              </div>
            </div>
            <div id="fl-legend" class="log-color-legend" hidden></div>
            <div id="fl-extra" hidden>${button("activity", "restart")}</div>
          </div>
        </div>

        <div id="fl-profile">
          <div id="fl-review-mark" class="log-mark-note-row" hidden>
            <strong id="fl-markAt" class="log-lib-meta"></strong>
            <input id="fl-reviewNote" maxlength="256" autocomplete="off" data-i18n-placeholder="log.markNote" placeholder="${tr("markNote")}"/>
            ${button("saveMark", "library.save")}
            ${button("cancelMark", "cancel")}
          </div>
        </div>

        <section id="fl-quality" class="log-card" aria-labelledby="fl-qualityTitle">
          <div class="log-card-head">
            <strong id="fl-qualityTitle" data-i18n="log.qualityTitle">${tr("qualityTitle")}</strong>
            <span class="log-lib-meta" id="fl-qualitySummary"></span>
          </div>
          <input type="range" id="fl-qualitySeek" min="0" step="any" dir="ltr"
            aria-label="${tr("timeline")}" data-i18n-aria-label="log.timeline"/>
          <div id="fl-qualityKey"></div>
        </section>
        <details class="log-details" id="fl-markers">
          <summary><span data-i18n="log.timeline">${tr("timeline")}</span><span class="log-lib-meta" id="fl-eventCount"></span></summary>
          <div class="log-details-body">
            <div class="log-btn-row" id="fl-eventFilters">
              ${button("allEvents", "library.all")}
              ${button("onlyMarks", "library.marks")}
            </div>
            <div id="fl-eventList"></div>
          </div>
        </details>

        <!-- Auto-detected Airports + Real-to-Sim Route Match (Debrief) -->
        <div id="fl-detect-card" class="log-card" hidden>
          <div class="log-card-head">
            <div class="subheading" data-i18n="log.detect.title">${tr("detect.title")}</div>
            <span class="log-lib-meta" id="fl-detect-badge"></span>
          </div>
          <div id="fl-detect-body" class="log-detect-banner">
            <div>
              <strong id="fl-detect-airports" class="log-airport-links"></strong>
              <span id="fl-detect-runways"></span>
            </div>
            ${button("applyDetected", "detect.apply")}
          </div>
          <div class="log-btn-row" id="fl-match-row">
            ${button("matchPlan", "matchPlan")}
          </div>
          <div id="fl-match-note" class="log-lib-meta" hidden></div>
          <div class="log-btn-row" id="fl-match-next" hidden>
            ${button("enablePlan", "enablePlan")}
            ${button("toPlan", "toPlan")}
            ${button("toCalc", "toCalc")}
          </div>
        </div>

        <!-- OOOI & Flight Phase Analysis Card (Estimated) -->
        <details id="fl-phases-card" class="log-details" hidden>
          <summary>
            <span data-i18n="log.phase.title">${tr("phase.title")}</span>
            <span class="log-pill" data-i18n="log.phase.estimatedTag">${tr("phase.estimatedTag")}</span>
          </summary>
          <div class="log-details-body">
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
              <button type="button" class="log-phase-item" data-log="peakRate"><span data-i18n="log.cabinRate">${tr("cabinRate")}</span><strong id="fl-ph-cabinRate">—</strong></button>
            </div>
          </div>
        </details>

        <!-- Quantified Comparison Card -->
        <details class="log-details" id="fl-compare">
          <summary>
            <span data-i18n="log.compare">${tr("compare")}</span>
            <span class="log-lib-meta" id="fl-compare-source" hidden></span>
          </summary>
          <div class="log-details-body">
            <div class="log-btn-row">
              ${button("plan", "comparePlan")}
              ${button("fr24", "compareFR24")}
            </div>
            <div id="fl-compare-metrics" class="log-compare-metrics" hidden>
              <div class="log-phase-item"><span id="fl-xteLabel">${tr("compareXte")}</span><strong id="fl-cmp-xte">—</strong></div>
              <div class="log-phase-item"><span data-i18n="log.compareAlt">${tr("compareAlt")}</span><strong id="fl-cmp-alt">—</strong></div>
              <div class="log-phase-item"><span data-i18n="log.compareDist">${tr("compareDist")}</span><strong id="fl-cmp-dist">—</strong></div>
            </div>
            <strong class="log-lib-meta" id="fl-cmp-endpoint" hidden></strong>
            <div id="fl-xte-summary" class="log-compare-metrics" hidden>
              <button type="button" class="log-phase-item" data-log="leftPeak"><span data-i18n="log.maxLeft">${tr("maxLeft")}</span><strong id="fl-leftPeak">—</strong></button>
              <button type="button" class="log-phase-item" data-log="rightPeak"><span data-i18n="log.maxRight">${tr("maxRight")}</span><strong id="fl-rightPeak">—</strong></button>
              <div class="log-phase-item"><span data-i18n="log.rms">${tr("rms")}</span><strong id="fl-rms">—</strong></div>
            </div>
            <div class="log-lib-meta" id="fl-outside-scope" hidden></div>
            <div class="log-lib-meta" id="fl-altAlignment" hidden></div>
            <div class="helper-text" id="fl-noReference" data-i18n="log.noReference">${tr("noReference")}</div>
          </div>
        </details>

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

      </div>
    `;

    get("profile").prepend(profileHost);
    get("qualitySeek").addEventListener("input", event => {
      if (!record) return;
      const time = event.target.valueAsNumber + (orderedBySample() ? 0 : record.summary.started);
      profile.resetZoom();
      inspectTime(time);
    });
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
      node.disabled = settingsPending || (key.startsWith("lock") && !settings.liveActivity);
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
    settingsHost.querySelector('[data-fix-target="lock"]').hidden = !supportsActivities() || !settings.liveActivity;
    show("lockHint", supportsActivities() && settings.liveActivity);
    show("sessionMap", !settings.offline);
    const keepBtn = action("keepMap");
    if (keepBtn) keepBtn.ariaPressed = String(keepOnMap);
  }

  function action(name) {
    return main.querySelector(`[data-log="${name}"]`);
  }

  function quality(point) {
    const meters = value => finite(value) ? value.toFixed(1) + " m" : "—";
    return tr("quality", {
      h: meters(point?.horizontalM >= 0 ? point.horizontalM : null),
      v: meters(point?.verticalM > 0 ? point.verticalM : null),
    });
  }

  function age(point) {
    const delta = point && Date.now() / 1000 - point.time;
    return finite(delta) && delta >= -5 ? Math.max(0, delta) : Infinity;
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

  function currentObservation() {
    if (status.device?.authorization !== "precise" || status.device.receiving === false) return null;
    const sample = status.observation;
    return age(sample) <= 15 ? sample : null;
  }

  function updateDevice() {
    const device = status.device;
    if (!device?.capable) return;
    const point = status.preview;
    const good = device.authorization === "precise";
    const canAutoStart = good || device.authorization === "notDetermined";
    const checking = good && (preview || monitorRequested) && device.receiving !== false;
    const observation = checking && currentObservation();
    const readyFix = checking && age(point) <= 15 ? point : null;

    if (status.authorizing) {
      setPill("auth", tr("authorizing"), "is-warn");
    } else if (checking) {
      const stateKey = !readyFix ? "waiting" : readyFix.quality === "weak" ? "weak" : "healthy";
      setPill("auth", tr(stateKey), stateKey === "healthy" ? "is-good" : "is-warn");
    } else {
      const tone = good ? "is-good" : device.authorization === "notDetermined" ? "is-warn" : "is-danger";
      setPill("auth", tr("auth." + device.authorization), tone);
    }

    const sample = observation || readyFix;
    const accText = sample ? [
      tr(observation ? "observation" : "previewFix"), quality(sample),
      tr("age", { seconds: Math.floor(age(sample)) }),
    ].join(" · ") : "";
    put("accuracy", accText);
    show("accuracy", Boolean(accText));

    put("sensor", hint("receiver." + device.receiver, "receiver.unknown"));
    const powerKey = device.power === "max" ? "maxPower" : device.power === "navigation" ? "navigation" : (device.power || "auto");
    put("currentPower", hint(powerKey, "auto"));
    const session = device.backgroundSessionActive;
    const recording = status.active?.state === "recording";
    const sessionKey = session == null ? "bgRequested" : session ? "bgActive" : "bgInactive";
    put("bgSession", tr(recording ? sessionKey : "bgStandby"));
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
    if (previewBtn) previewBtn.textContent = preview || monitorRequested || status.authorizing ? tr("stopCheck") : tr("preflight");
    const external = device.receiver === "wifiOnly";
    show("receiver-warning", external);
    put("receiver-warning", tr("checkHint"));
    show("permissions", !good && device.authorization !== "notDetermined");
    const precBtn = action("precision");
    if (precBtn) precBtn.hidden = device.authorization !== "approximate";
    show("always-banner", good && device.authorizationScope === "whenInUse" && !status.authorizing);
    if (alwaysRequested && device.authorizationScope === "always") alwaysRequested = false;
    put("always-hint", tr(alwaysRequested ? "alwaysCheck" : "alwaysHint"));
    action("always").hidden = alwaysRequested;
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

  function renderCareerAndLogbook(updateList = true) {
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

    const records = get("career-records");
    records.replaceChildren();
    for (const [key, peak, label] of [["maxAltitudeM", maxAltM, "maxAlt"], ["maxSpeedMps", maxSpdMps, "maxSpeed"]]) {
      if (!finite(peak)) continue;
      const flight = finished.find(item => item[key] === peak);
      const link = document.createElement("button");
      link.type = "button";
      link.className = "log-text-action";
      link.textContent = tr(label) + " " + (key === "maxAltitudeM" ? formatAltLabel(peak) : speed(peak) + " " + speedUnit());
      link.addEventListener("click", () => run(() => open(flight.id)));
      records.append(link);
    }
    action("airports").disabled = !airports.size;

    show("career-records", records.childElementCount > 0);
    show("footprintHint", footprintsActive);
    if (footprintsActive) {
      const count = footprintsData.tracks.length;
      put("footprintHint", tr("footprintsLoaded", { count }) + " " + tr("footprintHint"));
    }
    const fpBtn = action("footprints");
    if (fpBtn) {
      fpBtn.disabled = finished.length === 0;
      fpBtn.ariaPressed = String(footprintsActive);
      fpBtn.textContent = footprintsActive ? tr("footprintsOff") : tr("footprints");
    }

    if (!updateList) return;
    library.renderLogbook(get("logbook-list"), {
      records: allRecords,
      activeId: status.active?.id || null,
      currentId: record?.summary.id || null,
      onChanged: () => {
        footprintsData = null;
        renderCareerAndLogbook(false);
      },
    });
  }

  async function loadLibraryList() {
    const token = ++librarySequence;
    const data = await request("list");
    if (token !== librarySequence) return;
    if (footprintsData) {
      const revisions = new Map((data.records || []).map(item => [item.id, item.revision]));
      if (revisions.size !== allRecords.length || allRecords.some(
        item => !revisions.has(item.id) || revisions.get(item.id) !== item.revision)) clearFootprints();
    }
    allRecords = data.records || [];
    storageBytes = data.bytes || 0;
    lastStorageRead = Date.now();
    put("storage", formatBytes(storageBytes));
    renderCareerAndLogbook();
  }

  function planProfile() {
    // A saved plan contains geometry only. The current calculator may be
    // showing an entirely different route, even if its endpoints match.
    return savedPlan ? null : context.planProfile?.();
  }

  // Scan every fix, yielding between batches so a large imported track
  // cannot block input. Invalidate queued work on record/reference changes.
  function updateDeviationSummary() {
    const reference = referenceCache;
    const points = record.points;
    if (!summaryXteCache) {
      summaryXteCache = { next: 0, count: 0, outside: 0, sum: 0, squares: 0, pending: false };
    }
    const stats = summaryXteCache;
    if (stats.next < points.length) {
      show("xte-summary", false);
      show("outside-scope", false);
    }
    function display() {
      const ready = stats.count > 0 && stats.next >= points.length;
      show("xte-summary", ready);
      show("outside-scope", stats.outside > 0);
      if (stats.outside) put("outside-scope", tr("outsideScope", { count: stats.outside }));
      if (!ready) return;
      for (const side of ["leftPeak", "rightPeak"]) {
        const peak = stats[side];
        action(side).disabled = !peak;
        put(side, peak ? formatDistance(peak.distance) : "—");
      }
      put("rms", formatDistance(Math.sqrt(stats.squares / stats.count)));
      if (!isLive() && debriefMode === "summary") put("cmp-xte", formatDistance(stats.sum / stats.count));
    }
    function step() {
      stats.pending = false;
      if (!active() || stats !== summaryXteCache || reference !== referenceCache || record?.points !== points) return;
      const until = performance.now() + 5;
      while (stats.next < points.length) {
        const index = stats.next++;
        const point = points[index];
        const error = point.segment > 0 ? reference.nearest(point) : null;
        if (error?.outside) {
          stats.outside++;
        } else if (error && finite(error.absM)) {
          const side = error.signedM < 0 ? "leftPeak" : "rightPeak";
          if (error.absM > (stats[side]?.distance ?? 0)) stats[side] = { index, distance: error.absM };
          stats.sum += error.absM;
          stats.squares += error.absM * error.absM;
          stats.count++;
        }
        if (stats.next % 128 === 0 && performance.now() >= until) break;
      }
      if (stats.next < points.length) {
        stats.pending = true;
        requestAnimationFrame(step);
      } else display();
    }
    if (stats.next >= points.length) display();
    else if (!stats.pending) step();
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
    show("compare-source", Boolean(activeRef));
    show("cmp-endpoint", false);
    show("altAlignment", false);
    if (!activeRef) {
      show("xte-summary", false);
      show("outside-scope", false);
      summaryXteCache = null;
      return;
    }
    put("compare-source", tr("compareSource", { name: activeRef.kind === "fr24" ? "FR24" : action("plan").textContent }));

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
    put("xteLabel", tr(isSummaryMode ? "xteMean" : "compareXte"));
    if (isSummaryMode && (!summaryXteCache?.count || summaryXteCache.next < record.points.length)) put("cmp-xte", "—");
    updateDeviationSummary();
    if (isSummaryMode) {
      put("cmp-alt", "—");
      return;
    }

    if (point) {
      const xte = referenceCache.nearest(point);
      if (xte?.outside && finite(xte.endpointM)) {
        put("cmp-endpoint", tr("outside", { distance: formatDistance(xte.endpointM) }));
        show("cmp-endpoint", true);
      }
      if (xte && !xte.outside && finite(xte.absM)) {
        const side = Math.abs(xte.signedM) < 20 ? "" : xte.signedM < 0 ? "L " : "R ";
        put("cmp-xte", side + formatDistance(xte.absM));
      } else {
        put("cmp-xte", "—");
      }

      let refAltM = xte?.outside ? null : xte?.altM;
      let alignment = "altAlong";
      if (activeRef.profile?.length && !orderedBySample()) {
        const last = activeRef.profile.at(-1);
        alignment = last.timeMinutes > 0 ? "altTime" : last.distanceNm > 0 ? "altRatio" : "altSample";
        const start = record.summary.started;
        const span = wallTimeEnd(record) - start;
        if (span > 0) refAltM = planAltitudeAt(activeRef.profile, (point.time - start) / span);
      }
      if (finite(refAltM) && finite(point.altitudeM)) {
        put("altAlignment", tr(alignment));
        show("altAlignment", true);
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
      action("peakRate").disabled = !finite(phases.maxCabinRateTime);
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
      const airportLinks = get("detect-airports");
      airportLinks.replaceChildren();
      for (const [entry, slot] of [[d, "departure"], [a, "arrival"]]) {
        if (slot === "arrival") airportLinks.append(" → ");
        if (!entry?.ident) { airportLinks.append("----"); continue; }
        const link = document.createElement("button");
        link.className = "log-text-action";
        link.type = "button";
        link.textContent = entry.ident;
        link.addEventListener("click", () => run(() => context.openAirport(entry.ident, slot)));
        airportLinks.append(link);
      }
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
    show("match-row", hasRoutePair && !matchedRoute);
    const large = record.points.length > MATCH_POINT_LIMIT;
    show("match-note", hasRoutePair && !matchedRoute && large);
    if (large) put("match-note", tr("samplePlan", { count: whole(MATCH_POINT_LIMIT) }));
    show("match-next", matchedRoute);
    if (hasRoutePair) action("matchPlan").textContent = matching ? tr("matchBusy")
      : tr("matchPlan") + " · " + depIdent + " → " + arrIdent;
  }

  async function detectTrackAirports(currentRecord, token) {
    if (!context.detectAirports || !currentRecord?.points?.length) return;
    const detection = ++detectionVersion;
    const valid = currentRecord.points.filter(p => p.segment > 0 && finite(p.lat) && finite(p.lon));
    if (valid.length < 2) return;
    // Bound the detection request to the takeoff/landing windows. A sparse
    // cruise-only leg is not evidence for a runway; retain the airport fallback.
    function endpoint(arrival) {
      const edge = arrival ? valid.length - 1 : 0;
      const fallback = valid[edge];
      const time = arrival ? currentRecord.phases?.landingTime : currentRecord.phases?.takeoffTime;
      let index = finite(time) ? timeBound(valid, time) - 1 : edge;
      const candidate = valid[index];
      if (!candidate || Math.abs(candidate.lat - fallback.lat) > 0.09 ||
          Math.abs(((candidate.lon - fallback.lon + 540) % 360) - 180) * Math.cos(fallback.lat * Math.PI / 180) > 0.09) {
        index = edge;
      }
      const fix = valid[index];
      const from = Math.max(0, index - (arrival ? 200 : 100));
      const to = Math.min(valid.length, index + (arrival ? 101 : 201));
      const track = valid.slice(from, to).filter(p => p.segment === fix.segment)
        .map(({ lat, lon, course, time, segment }) => ({ lat, lon, course, time, segment }));
      const course = fix.course >= 0 && fix.course < 360 && (!finite(fix.speedMps) || fix.speedMps >= 20)
        ? fix.course : null;
      return { lat: fix.lat, lon: fix.lon, course, track };
    }
    try {
      const res = await context.detectAirports({ start: endpoint(false), end: endpoint(true) });
      if (detection !== detectionVersion || token !== generation || record !== currentRecord) return;
      detectedAirports = res;
      renderDetectedAirports();
    } catch {
      // Non-fatal: nav database may not be loaded or airports outside range.
    }
  }

  function details(point, i, time) {
    const prior = record.points[i - 1];
    const secs = n => finite(n) && n >= 0 ? n.toFixed(2) + " s" : "—";
    put("time", point && !untimed() ? new Date(point.time * 1000).toISOString().replace("T", " ") : "—");
    put("coordinates", point ? point.lat.toFixed(6) + ", " + point.lon.toFixed(6) : "—");
    put("hae", finite(point?.ellipsoidM) ? altitude(point.ellipsoidM) + " " + altitudeUnit() : "—");
    put("interval", secs(point && prior?.segment === point.segment ? point.time - prior.time : null));
    put("delay", secs(finite(point?.received) ? Math.max(0, point.received - point.time) : null));
    put("speedAccuracy", finite(point?.speedAccuracy) && point.speedAccuracy >= 0
      ? (point.speedAccuracy * (settings.metric ? 3.6 : 3600 / 1852)).toFixed(1) + " " + speedUnit() : "—");
    put("courseAccuracy", finite(point?.courseAccuracy) && point.courseAccuracy >= 0 ? whole(point.courseAccuracy) + "°" : "—");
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
    get("health").disabled = true;
    selectedIndex = -1;
    renderMapFix();
    setPill("health", untimed() ? tr("library.noTime") : tr("modeSummary"), "is-good");
    put("errors", `${whole(s.count)} ${tr("pointsWord")}`);
    pfdLabel("alt", "maxAlt", "shortMaxAlt");
    put("altUnit", altitudeUnit());
    put("alt", altitude(s.maxAltitudeM));
    pfdLabel("ground", "maxSpeed", "shortMaxSpeed");
    put("groundUnit", speedUnit());
    put("ground", speed(s.maxSpeedMps));
    pfdLabel("trackAngle", "actual", "shortDistance");
    put("trackAngleUnit", settings.metric ? "km" : "NM");
    put("trackAngle", finite(s.distanceM) ? (settings.metric ? (s.distanceM / 1000).toFixed(1) : (s.distanceM / 1852).toFixed(1)) : "—");

    put("rate", finite(record.phases?.cruiseAltitudeM)
      ? `${tr("phase.cruise")} ${formatAltLabel(record.phases.cruiseAltitudeM)}`
      : "");
    put("distance", s.untimed ? tr("library.noTime") : formatTime(s.started));
    const latest = record.points.at(-1);
    put("source", latest ? hint("source." + latest.source, "source.import") : "—");
    put("cursor", !untimed() && record.points.length > 1 ? tr("scrubHint") : "");
    syncPlaybackControls();
    const peaks = [];
    if (finite(s.maxAltitudeM)) peaks.push(`${tr("maxAlt")} ${altitude(s.maxAltitudeM)} ${altitudeUnit()}`);
    if (finite(s.maxSpeedMps)) peaks.push(`${tr("maxSpeed")} ${speed(s.maxSpeedMps)} ${speedUnit()}`);
    profile.setReadout(peaks.join(" · "));
    setQualityCursor(orderedBySample() ? 0 : s.started);
    details(null, -1, null);
    updateComparisonMetrics(null);
    if (canPlot()) mapLayer?.cursor(null, { follow: false });
  }

  function inspectTime(time) {
    if (!record || !finite(time)) return;
    stopPlayback();
    debriefMode = "cursor";
    inspecting = isLive();
    seek(time, false, true);
  }

  function jumpTo(index) {
    const point = record?.points[index];
    if (!point) return;
    profile.resetZoom();
    inspectTime(orderedBySample() ? index : point.time);
    if (active()) {
      map.panTo([point.lat, point.lon + 360 * Math.round((map.getCenter().lng - point.lon) / 360)], { animate: false });
      get("profile").scrollIntoView({ block: "nearest" });
    }
  }

  function describeMark() {
    const point = record?.points[selectedMark.index];
    const stamp = orderedBySample() ? "#" + (selectedMark.index + 1) : utc(point?.time ?? selectedMark.time);
    put("markAt", [tr("markAt", { stamp }), !point && tr("timeOnly")].filter(Boolean).join(" · "));
  }

  async function saveReviewMark() {
    const text = get("reviewNote").value.trim();
    if (!text || !record || isLive() || !selectedMark) return;
    const { summary, points } = record;
    const { index, time } = selectedMark;
    const token = generation;
    const point = points[index];
    await request("addMark", {
      id: summary.id, revision: summary.revision ?? summary.id, name: text,
      sampleIndex: point ? index : null, markTime: point?.time ?? time,
    });
    if (token !== generation) return;
    show("review-mark", false);
    selectedMark = null;
    if (await loadPages(summary.id, token)) {
      render();
      inspectTime(time);
      notify(tr("added"), "success");
    }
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
      : sampleIndex(points, time, intervals.gapLimit, intervals.boundaries);
    selectedIndex = index;
    renderMapFix();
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
    get("health").disabled = !inspecting;
    setPill("health", inspecting ? tr("returnLive") : untimed() ? tr("library.noTime") : tr(health), inspecting ? "is-inspecting" : tone);
    const observation = live && status.active.state === "recording" && currentObservation();
    const accuracy = finite(point?.horizontalM) || finite(point?.verticalM) ? quality(point) : "";
    put("errors", observation ? tr("observation") + " · " + quality(observation) : accuracy);
    pfdLabel("alt", "alt", "series.alt");
    put("altUnit", "MSL · " + altitudeUnit());
    put("alt", altitude(point?.altitudeM));
    pfdLabel("ground", "ground", "series.spd");
    put("groundUnit", speedUnit());
    put("ground", speed(point?.speedMps));
    pfdLabel("trackAngle", "trackAngle", "series.track");
    put("trackAngleUnit", "°T");
    put("trackAngle", finite(point?.course) && point.course >= 0 ? String(Math.round(point.course) % 360).padStart(3, "0") : "—");
    const rate = verticalRate(points, index);
    const vs = !finite(rate) ? "—" : settings.metric ? rate.toFixed(1) + " m/s" : whole(rate * 60 / 0.3048) + " fpm";
    const { validP, cabM } = details(point, index, orderedBySample() ? point?.time : time);
    const cabinBit = cabM != null ? ` · ${tr("cabinAltShort")} ${altitude(cabM)} ${altitudeUnit()}` : "";
    put("rate", tr("speedV") + " " + vs + cabinBit);
    put("distance", tr("actual") + " " + formatDistance(record.summary.distanceM));
    const source = point || (live ? status.latest : null);
    put("source", source ? hint("source." + source.source, "source.import") : "—");
    const measured = live ? status.latest : point;
    const stamp = orderedBySample() ? measured?.time : measured?.time ?? time;
    const delay = live && finite(age(measured)) ? tr("age", { seconds: Math.floor(age(measured)) }) + " · " : "";
    put("cursor", untimed() ? "" : delay + utc(stamp));

    syncPlaybackControls();

    const readoutParts = [
      finite(point?.altitudeM) ? `${altitude(point.altitudeM)} ${altitudeUnit()}` : "",
      finite(point?.speedMps) ? `${speed(point.speedMps)} ${speedUnit()}` : "",
      validP && cabM != null ? `${tr("cabinAltShort")} ${altitude(cabM)} ${altitudeUnit()} (${validP.hPa.toFixed(0)} hPa)` : "",
      !untimed() && finite(stamp) ? utc(stamp) : "",
    ].filter(Boolean);
    if (untimed() && index >= 0) readoutParts.unshift("#" + (index + 1));
    profile.setReadout(readoutParts.join(" · "), !isLive() && !playing && finite(time) && (!orderedBySample() || Boolean(point)));

    updateComparisonMetrics(point);
    if (!live) profile.cursor(time);
    setQualityCursor(live && orderedBySample() ? points.length - 1 : time);
    if (canPlot()) mapLayer?.cursor(point || null, { follow: follow && !isLive() });
  }

  function setQualityCursor(time) {
    if (!finite(time)) return;
    const slider = get("qualitySeek");
    const bySample = orderedBySample();
    slider.value = String(bySample ? Math.round(time) : time - record.summary.started);
    slider.setAttribute("aria-valuetext", bySample ? "#" + (slider.valueAsNumber + 1)
      : utc(record.summary.started + slider.valueAsNumber));
  }

  // Only inspect new fixes on a live poll. A late replay replaces the page
  // revision and clears the run index. Do not infer pauses from missing fixes.
  function indexQuality(points) {
    for (let i = qualityCount; i < points.length; i++) {
      const point = points[i], prior = points[i - 1];
      let kind = point.quality === "weak" ? "weak" : "good";
      if (prior) {
        if (startsSegment(prior, point)) {
          kind = prior.source !== point.source || prior.fix !== point.fix ? "source" : "break";
        } else if (point.time - prior.time > 15) {
          kind = "sparse";
        }
      }
      const last = qualityRuns.at(-1);
      if (last?.kind === kind && (kind === "weak" || kind === "good")) last.end = i;
      else qualityRuns.push({ kind, start: Math.max(0, i - 1), end: i });
    }
    qualityCount = points.length;
  }

  function gapKind(points, gap) {
    if (gap.reason === "waiting") return "wait";
    const next = timeBound(points, gap.start);
    const previous = points[next - 1];
    if (!previous || !points[next] || gap.reason) return "reception";
    if (previous.segment === points[next].segment) return "sparse";
    return previous.source === "import" ? "break" : "reception";
  }

  function drawQuality(points, boundaries, gaps) {
    const bySample = orderedBySample();
    const slider = get("qualitySeek");
    const start = bySample ? 0 : record.summary.started;
    const span = bySample ? points.length - 1 : wallTimeEnd(record) - start;
    slider.max = String(Math.max(0, span));
    slider.step = bySample ? "1" : "any";
    slider.hidden = !(span > 0 && points.length);
    const key = get("qualityKey");
    key.replaceChildren();
    if (slider.hidden) return;

    // Keep the overview bounded even for highly fragmented imports. Actual
    // cursor times and event jumps always use the full-resolution samples.
    const bins = new Array(512).fill("wait");
    const bin = time => Math.max(0, Math.min(bins.length - 1, Math.floor((time - start) * bins.length / span)));
    const at = index => bySample ? index : points[index].time;
    for (const run of qualityRuns) {
      const from = bin(at(run.start)), to = bin(at(run.end));
      if (run.kind === "good") {
        if (to > from) bins.fill("good", from + 1, to + 1);
        if (bins[from] === "wait") bins[from] = "good";
      } else bins.fill(run.kind, from, to + 1);
    }
    if (!bySample) {
      const last = points.at(-1);
      if (last.time < start + span) {
        const stale = start + span - last.time > 15 || (isLive() && status.warning);
        bins.fill(stale ? "reception" : "pending", bin(last.time) + 1);
      }
      for (const gap of gaps) {
        bins.fill(gapKind(points, gap), bin(gap.start), bin(gap.end) + 1);
      }
      let paused;
      for (const event of boundaries) {
        if (event.kind === "pause") paused ??= event.time;
        else if (paused != null) {
          bins.fill("pause", bin(paused), bin(event.time) + 1);
          paused = null;
        }
      }
      if (paused != null) bins.fill("pause", bin(paused));
    }
    const colors = [];
    for (let i = 0; i < bins.length;) {
      let end = i + 1;
      while (end < bins.length && bins[end] === bins[i]) end++;
      colors.push(`var(--quality-${bins[i]}) ${i / bins.length * 100}% ${end / bins.length * 100}%`);
      i = end;
    }
    slider.style.setProperty("--quality-band", `linear-gradient(to right, ${colors.join(",")})`);
    for (const kind of new Set(bins)) {
      const label = document.createElement("span");
      label.textContent = tr(kind === "good" ? "legendGood" : "event." + kind);
      label.style.setProperty("--tone", "var(--quality-" + kind + ")");
      key.append(label);
    }
  }

  function locateEvent(event) {
    if (!orderedBySample()) {
      profile.resetZoom();
      inspectTime(event.target ?? event.time);
      const point = record.points[selectedIndex];
      if (point && active()) {
        const lon = point.lon + 360 * Math.round((map.getCenter().lng - point.lon) / 360);
        map.panTo([point.lat, lon], { animate: false });
      }
      get("profile").scrollIntoView({ block: "nearest" });
      return;
    }
    if (finite(event.sampleIndex) && record.points[event.sampleIndex]) return jumpTo(event.sampleIndex);
    // A rollback may repeat both UTC and position. A legacy mark may pan
    // to its saved coordinates but must not select an arbitrary sample.
    if (!finite(event.lat) || !finite(event.lon)) return;
    let match = -1;
    for (let i = 0; i < record.points.length; i++) {
      const point = record.points[i];
      if (point.lat !== event.lat || point.lon !== event.lon || point.time !== (event.positionTime ?? event.time)) continue;
      if (match >= 0) { match = -1; break; }
      match = i;
    }
    if (match >= 0) jumpTo(match);
    else map.panTo([event.lat, event.lon]);
  }

  function renderTimeline() {
    const { events, summary, points } = record;
    const gaps = record.timing?.gaps || [];
    const bySample = orderedBySample();
    const countChanged = qualityCount !== points.length;
    indexQuality(points);
    const key = [version, events.length, qualityRuns.length, gaps.length, summary.state, bySample, marksOnly, currentLanguage()].join(":");
    if (lastTimeline === key) {
      if (countChanged || isLive()) drawQuality(points, intervals.boundaries, gaps);
      return;
    }
    lastTimeline = key;
    const boundaries = events.filter(e => e.kind === "pause" || e.kind === "resume")
      .sort((a, b) => a.time - b.time);
    const gapLimit = bySample ? 15 : importedGapLimit(points);
    intervals = { gaps: gaps.length, longest: 0, sparse: record.timing?.sparse || 0, boundaries, gapLimit };
    drawQuality(points, boundaries, gaps);

    const entries = events.slice();
    const sourceTimes = new Set(events.filter(e => e.kind === "source").map(e => e.time));
    const gapStarts = new Set(gaps.map(gap => gap.start));
    for (const { kind, start, end } of qualityRuns) {
      if (kind === "good" || kind === "sparse" && !bySample) continue;
      const index = kind === "weak" ? (points[start].quality === "weak" ? start : start + 1) : end;
      const point = points[index];
      if (kind === "source" && sourceTimes.has(point.time)) continue;
      if (kind === "break" && !bySample) {
        const boundary = boundaries[timeBound(boundaries, points[start].time, false)];
        if (boundary?.time <= point.time || gapStarts.has(points[start].time)) continue;
      }
      entries.push({ kind, time: point.time, sampleIndex: index, text: kind === "source" ? point.source : "" });
    }
    for (const gap of gaps) {
      const { start, end, reason } = gap;
      intervals.longest = Math.max(intervals.longest, end - start);
      const kind = gapKind(points, gap);
      const cause = reason && kind !== "wait" ? hint("error." + reason, "lost") : "";
      entries.push({ kind, time: start, target: (start + end) / 2,
        text: [cause, "→ " + utc(end), formatDuration(end - start)].filter(Boolean).join(" · ") });
    }
    const marks = events.filter(event => event.kind === "mark");
    if (!marks.length) marksOnly = false;
    const rows = marksOnly ? marks : entries;
    if (!bySample) rows.sort((a, b) => a.time - b.time);
    else if (rows.every(e => finite(e.sampleIndex))) rows.sort((a, b) => a.sampleIndex - b.sampleIndex);
    put("eventCount", String(rows.length));
    show("markers", entries.length > 0);
    show("eventFilters", marks.length > 0 && marks.length !== entries.length);
    action("allEvents").ariaPressed = String(!marksOnly);
    action("onlyMarks").ariaPressed = String(marksOnly);
    const list = get("eventList");
    list.replaceChildren();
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
      const limit = Math.min(rows.length, cursor + 50);
      while (cursor < limit) {
        const e = rows[cursor++];
        const stamp = bySample && finite(e.sampleIndex) ? "#" + (e.sampleIndex + 1) : untimed() ? "" : utc(e.time);
        const label = hint("event." + e.kind, "event.other");
        let detail = e.text || "";
        if (e.kind === "source" && detail) detail = hint("source." + detail, "receiver.unknown");
        if (e.kind === "interruption") detail = hint("error." + detail, "lost");
        const row = makeRow([label, stamp].filter(Boolean).join(" · "), detail, () => locateEvent(e));
        row.dataset.kind = e.kind;
        if (e.markId) row.dataset.markId = e.markId;
        row.disabled = bySample && !finite(e.sampleIndex) && !finite(e.lat);
        list.append(row);
      }
      if (cursor < rows.length) {
        const next = makeRow(tr("more"), String(rows.length - cursor), () => { next.remove(); more(); });
        list.append(next);
      }
    }
    more();
  }

  function statistics(summary) {
    const fraction = value => summary.duration > 0 && finite(value)
      ? Math.min(100, Math.round(value / summary.duration * 100)) + "%" : "—";
    const coverage = orderedBySample() ? tr("qualityBySample", { segments: summary.segments })
      : tr("qualitySummary", { position: fraction(summary.covered), altitude: fraction(summary.altitudeCovered) });
    put("qualitySummary", record.points.length ? coverage : tr("qualityNone"));
    put("elapsed", untimed() || orderedBySample() ? "—" : formatDuration((summary.ended ?? Date.now() / 1000) - summary.started));
    put("duration", untimed() ? "—" : formatDuration(summary.duration));
    put("actual", formatDistance(summary.distanceM));
    // The moving mean includes timed inferred legs as well as measured ones.
    const boundedAvg = record.phases?.avgGroundSpeedMps;
    const travelTime = summary.covered + intervals.sparse;
    const rawAvg = travelTime > 0 ? summary.distanceM / travelTime : null;
    const effectiveAvg = finite(boundedAvg) ? boundedAvg : rawAvg;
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

  function syncPlaybackControls() {
    const review = !isLive();
    const canPlay = review && !untimed() && record.points.length > 1;
    const canReset = review && debriefMode === "cursor";
    action("play").hidden = !canPlay;
    action("summaryReset").hidden = !canReset;
    show("play-speed", canPlay);
    show("playback-bar", canPlay || canReset);
  }

  function togglePlayback() {
    if (!record || isLive() || untimed() || record.points.length < 2) return;
    if (playing) {
      stopPlayback();
      seek(cursorTime, false, true);
      return;
    }
    show("review-mark", false);
    selectedMark = null;
    playing = true;
    debriefMode = "cursor";
    const bySample = orderedBySample();
    const minT = bySample ? 0 : record.summary.started;
    const maxT = bySample ? Math.max(0, record.points.length - 1) : wallTimeEnd(record);
    if (!finite(cursorTime) || cursorTime >= maxT) cursorTime = minT;
    seek(cursorTime, false, true);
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
        stopPlayback();
        seek(maxT, false, true);
        return;
      }
      seek(nextTime, false, true);
      playRaf = requestAnimationFrame(tick);
    };
    playRaf = requestAnimationFrame(tick);
  }

  function syncMapOverlayContext() {
    renderMapFix();
    const showOverlays = active() && (Boolean(record) || footprintsActive);
    pinned.hidden = active() || !keepOnMap || !record?.points.length;
    pinned.lastElementChild.setAttribute("aria-label", tr("unpin"));
    context.review(showOverlays, active() && footprintsActive);
    if (mapLayer) {
      mapLayer.setVisible(shouldKeepMapVisible());
    }
  }

  function renderLegend() {
    const dark = context.isDark();
    const key = [colorMode, settings.metric, currentLanguage(), dark].join(":");
    if (legendKey === key) return;
    legendKey = key;
    const legend = get("legend");
    const scale = trackLegend(colorMode, settings.metric, dark, t);
    legend.hidden = !scale;
    legend.replaceChildren();
    if (!scale) return;
    legend.style.setProperty("--bands", scale.colors.map((c, i) =>
      `${c} ${100 * i / scale.colors.length}% ${100 * (i + 1) / scale.colors.length}%`).join(","));
    legend.title = (scale.thresholds || scale.labels).join(" · ");
    for (const text of scale.labels) {
      const label = document.createElement("span");
      label.textContent = text;
      legend.append(label);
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
      inspecting,
      follow: active() && live && !inspecting && follow && running && !waiting,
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
    if (active() && !libraryVisible) profile.render(record, options);
    renderLegend();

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
    if (!running && activeDialog === "mark") {
      rememberMark();
      activeDialog = "";
      show("mark-box", false);
    }
    show("live-actions", live && activeDialog !== "finish");
    show("more", live);
    get("more").setAttribute("aria-label", tr("moreLive"));
    show("flight-options", !live || get("more").ariaExpanded === "true");
    show("review-actions", !live);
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
    if (live && inspecting) {
      seek(cursorTime, false, true);
    } else if (live) {
      seek(Date.now() / 1000, true, true);
    } else if (debriefMode === "cursor") {
      seek(cursorTime ?? origin, false, true);
    } else {
      renderSummaryHero();
    }
  }

  function resetRecord(nextId = status.active?.id) {
    // Opening the logbook doesn't end a recording. Drop its unfinished
    // note only when a different flight takes over or recording has ended.
    if (activeDialog === "mark") rememberMark();
    if (!interruptedMark || interruptedMark.id !== nextId) clearMarkDraft();
    stopPlayback();
    cancelAnimationFrame(trimFrame);
    trimFrame = 0;
    generation++;
    loading = false;
    show("busy", false);
    record = null;
    revision = "";
    cursorTime = null;
    selectedIndex = -1;
    inspecting = false;
    matching = matchedRoute = false;
    selectedMark = null;
    qualityRuns = [];
    qualityCount = 0;
    marksOnly = false;
    get("more").ariaExpanded = "false";
    show("review-mark", false);
    debriefMode = "summary";
    detectedAirports = null;
    trimWindow = null;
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

    // The same sensor facts belong in preflight before start and in the
    // collapsed fix details while recording, never on someone else's debrief.
    const signals = get("signal-details");
    const target = isLive() ? get("details-box") : get("preflight");
    if (!target.contains(signals)) {
      if (isLive()) target.querySelector(".log-details-body").prepend(signals);
      else get("preflight").querySelector(".log-fix-options").before(signals);
    }

    if (!record && !footprintsActive) {
      mapLayer?.clear();
    }
    syncMapOverlayContext();
    if (showReady) {
      renderAttachment();
      updateDevice();
    }
  }

  function updateStatus(next, settingsAtRead = settings) {
    if (next.startError && next.startError !== status.startError) notify(explain(next.startError));
    if (interruptedMark && interruptedMark.id !== next.active?.id) clearMarkDraft();
    if (pendingStart && !next.authorizing) {
      pendingStart = false;
      if (next.active?.state === "recording") {
        for (const field of ["flight", "departure", "arrival", "notes"]) get(field).value = "";
        attachedPlan = null;
        filledAirports.clear();
        get("attach").checked = false;
        get("offlineOnly").checked = false;
        showBookExplicitly = false;
      }
    }
    status = next;
    if (next.checking !== undefined) preview = Boolean(next.checking && !next.authorizing);
    if (next.active) monitorRequested = false;
    // A slow poll may predate a completed write on the independent settings lane.
    if (next.settings && !settingsPending && settingsAtRead === settings) settings = next.settings;
    syncOptions();
    updateDevice();
    if (!loading) show("busy", false);
    renderIndicator();
    syncOfflinePolicy();
  }

  function syncOfflinePolicy() {
    context.setLogOffline(Boolean(status.active && (settings.offline || status.active.offlineOnly)));
  }

  function renderMapFix() {
    const inHistory = Boolean(record && (inspecting || (!isLive() && debriefMode === "cursor")));
    const ready = !record && capable() && viewMode === "record" && !loading && !status.active;
    const live = status.active?.state === "recording";
    const visible = active() && !libraryVisible && !footprintsActive &&
      (inHistory || ready || (live && isLive()));
    fixDisplay.hidden = !visible;
    let point = null;
    if (visible && inHistory) {
      point = record.points[selectedIndex];
    } else if (visible && status.device?.authorization === "precise" && (live || preview || monitorRequested)) {
      const sample = currentObservation() ?? (live ? !status.warning && status.latest : status.preview);
      if (sample && age(sample) <= 15) point = sample;
    }
    const h = point?.horizontalM;
    const v = point?.verticalM;
    const meters = value => finite(value) ? value.toFixed(1) + " m" : "—";
    const horizontal = meters(h >= 0 ? h : null);
    const vertical = meters(v > 0 ? v : null);
    fixDisplay.dataset.source = inHistory ? "history" : live ? "live" : "preview";
    fixDisplay.setAttribute("aria-label", tr("quality", { h: horizontal, v: vertical }));
    put("fixH", (inHistory ? tr("samplePrefix") + " " : "") + "H " + horizontal);
    put("fixV", "V " + vertical);
    const position = settings.mapCoordinates && finite(point?.lat) && finite(point?.lon)
      ? point.lat.toFixed(5) + "° " + point.lon.toFixed(5) + "°" : "";
    const heights = settings.mapAltitude && (finite(point?.altitudeM) || finite(point?.ellipsoidM))
      ? ["MSL " + meters(point.altitudeM), "HAE " + meters(point.ellipsoidM)] : [];
    put("fixPosition", position);
    const height = get("fixHeight");
    if (height.childElementCount !== heights.length) {
      if (heights.length) height.replaceChildren(document.createElement("span"), " ", document.createElement("span"));
      else height.replaceChildren();
    }
    heights.forEach((text, i) => {
      if (height.children[i].textContent !== text) height.children[i].textContent = text;
    });
    show("fixPosition", Boolean(position));
    show("fixHeight", heights.length > 0);
  }

  function renderIndicator() {
    renderMapFix();
    const info = status.active;
    indicator.hidden = !info;
    if (info) {
      let state = "status." + info.state;
      const next = status;
      if (info.state === "recording" && !next.latest) state = "waiting";
      if (info.state === "recording" && (next.warning || (next.latest && age(next.latest) > 15))) state = "lost";
      const full = state === "status.recording" ? "REC" : tr(state);
      const compact = state === "status.recording" ? "REC" : tr("hud." + state.replace("status.", ""));
      const metrics = [];
      if (state === "status.recording" && finite(next.latest.altitudeM)) metrics.push(formatAltLabel(next.latest.altitudeM));
      if (state === "status.recording" && finite(next.latest.speedMps)) metrics.push(`${speed(next.latest.speedMps)} ${speedUnit()}`);
      indicator.innerHTML = `<span class="log-hud-dot" aria-hidden="true"></span>`
        + `<span class="log-hud-badge"><span>${full}</span><span>${compact}</span></span>`
        + `<span>${formatDuration(info.duration)}</span>`
        + (metrics.length ? `<span class="log-hud-sep">·</span><span class="log-hud-metrics">${metrics.join(" · ")}</span>` : "");
      indicator.dataset.state = state;
      indicator.setAttribute("aria-label", [tr(state), formatDuration(info.duration), ...metrics].join(" · "));
    }
  }

  function updateStorage(bytes) {
    if (!finite(bytes)) return;
    storageBytes = bytes;
    lastStorageRead = Date.now();
    put("storage", formatBytes(bytes));
    put("career-storage", formatBytes(bytes));
  }

  async function loadPages(id, token, sequence = pollSequence) {
    // A late batch can replace the entire journal. Keep the current selection
    // and plan usable while the replacement is still arriving in pages.
    let next = record;
    let nextRevision = revision;
    let knownEvents = eventCount;
    const wasSampleAxis = orderedBySample();
    let page;
    do {
      page = await request("open", {
        id, revision: nextRevision, eventCount: knownEvents,
        segmentCount: next?.summary.segments,
        offset: next?.points.length || 0,
        pressureOffset: next?.pressure.length || 0,
      });
      if (token !== generation || sequence !== pollSequence) return false;
      if (nextRevision !== page.revision || !next || next.summary.id !== id) {
        nextRevision = page.revision;
        next = page.record;
      } else {
        if (page.offset !== next.points.length || page.pressureOffset !== next.pressure.length) return false;
        next.summary = { ...page.record.summary, plan: next.summary.plan };
        next.points.push(...page.record.points);
        next.pressure.push(...page.record.pressure);
        if (page.record.events.length) next.events = page.record.events;
      }
      if (page.timing) next.timing = page.timing;
      if (page.phases) next.phases = page.phases;
      knownEvents = next.events.length;
    } while (page.hasMore);

    if (inspecting && next.summary.discontinuousTime && (!wasSampleAxis || next !== record)) {
      // UTC is no longer unique. Keep the actual fix selected, never an epoch
      // interpreted as an array index or an adjacent fix inserted by replay.
      const held = record.points[selectedIndex];
      const sameFix = point => point?.time === held.time && point.lat === held.lat && point.lon === held.lon;
      if (held && !sameFix(next.points[selectedIndex])) selectedIndex = next.points.findIndex(sameFix);
      cursorTime = selectedIndex >= 0 ? selectedIndex : null;
    }
    if (next !== record) {
      version++;
      qualityRuns = [];
      qualityCount = 0;
      summaryXteCache = null;
      revision = nextRevision;
      record = next;
      savedPlan = Boolean(record.summary.plan?.length);
      if (!savedPlan) record.summary.plan = context.flightPlan().plan;
    }
    eventCount = knownEvents;
    if (isLive() && record.summary.state === "recording" && status.active.state === "recording") {
      record.summary.duration = Math.max(record.summary.duration, status.active.duration);
      record.summary.ended = null;
    }
    return true;
  }

  async function open(id, fromCard = null) {
    if (!id) return;
    if (context.telemetryRunning()) {
      if (!window.confirm(tr(status.active?.id === id ? "switch" : "switchReview"))) {
        showBookExplicitly = true;
        return;
      }
      context.stopTelemetry();
    }
    if (fromCard) {
      const host = logScrollHost();
      returnCard = { id, offset: fromCard.getBoundingClientRect().top - host.getBoundingClientRect().top };
    } else if (returnCard?.id !== id) {
      returnCard = null;
    }
    showBookExplicitly = false;
    clearFootprints();
    libraryVisible = false;
    library.destroy();
    resetRecord(id);
    const token = generation;
    loading = true;
    views();
    show("busy", true);
    put("busy", tr("loading"));
    scrollTop();
    try {
      if (preview || monitorRequested || status.authorizing) await stopCheck();
      if (token !== generation || !await loadPages(id, token)) return;
      follow = isLive();
      debriefMode = isLive() ? "cursor" : "summary";
      compare = context.comparison();
      action("plan").ariaPressed = "false";
      action("fr24").ariaPressed = "false";
      for (const panel of ["summary", "phases-card", "compare", "markers"]) get(panel).open = false;
      views();
      render(!isLive() && active());
      if (!isLive()) detectTrackAirports(record, token);
    } catch (error) {
      if (token === generation) { resetRecord(); views(); notify(error.message); }
    } finally {
      if (token === generation) { loading = false; show("busy", false); views(); }
    }
    if (token === generation && active() && interruptedMark && isLive() && status.active.state === "recording") {
      dialog("mark");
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
    if (!record && returnCard && active()) {
      const anchor = returnCard;
      returnCard = null;
      // List refresh replaces every card. Find the saved flight by identity,
      // not by its old index, and account for the workbench's CSS zoom.
      const card = [...get("logbook-list").querySelectorAll("[data-flight-id]")]
        .find(node => node.dataset.flightId === anchor.id);
      const button = card?.querySelector(".log-flight-open");
      if (button) {
        const host = logScrollHost();
        const rect = host.getBoundingClientRect();
        const target = button.getBoundingClientRect();
        const offset = Math.max(0, Math.min(anchor.offset, rect.height - target.height));
        const scale = rect.height / host.offsetHeight || 1;
        host.scrollTop += (target.top - rect.top - offset) / scale;
        button.focus({ preventScroll: true });
        return;
      }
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
      clearFootprints();
      renderCareerAndLogbook(false);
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
    // Keep feedback in the active view. A success toast can outlive it.
    renderCareerAndLogbook(false);
  }

  async function stopCheck() {
    pollSequence++;
    preview = false;
    monitorRequested = false;
    status.preview = null;
    if (!status.active) status.observation = null;
    renderMapFix();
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
        library.suspendEdit();
        context.showLogTab();
        await open(openLog);
      });
    }
    const seq = ++pollSequence;
    const token = generation;
    try {
      const settingsAtRead = settings;
      const includeStorage = tab === "settings" && Date.now() - lastStorageRead >= 15000;
      const listAtRead = librarySequence;
      const monitor = active() && viewMode === "record" && capable() && !record && !libraryVisible
        && !footprintsActive && !loading && !pendingStart && !status.authorizing && !status.active
        && !monitorStopped && status.device.authorization === "precise";
      if (monitor) monitorRequested = true;
      const next = await request(includeStorage ? "storage" : "status", { monitor });
      if (seq !== pollSequence || busy || loading || token !== generation) return;
      if (includeStorage && listAtRead === librarySequence) updateStorage(next.bytes);
      const previous = status.active;
      updateStatus(next, settingsAtRead);
      if (monitorRequested && !next.active && next.device?.authorization !== "precise") await stopCheck();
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
    if (name === "mark") {
      markTime = result.markTime;
      markId = result.markId;
    }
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
      monitorRequested = false;
      preview = false;
      if (result.active?.id) await open(result.active.id);
    } else if (record && isLive()) {
      // Resume preserves the viewport and the existing trace. A revised journal
      // still returns a replacement page rather than an incremental append.
      if (name === "resume") preview = false;
      if (await loadPages(id, generation)) render();
    }
  }

  // Portrait drawers scroll the outer panel; wide layouts scroll the tab.
  function logScrollHost() {
    const section = main.closest(".detail-tab-panel");
    return getComputedStyle(section).overflowY === "visible" ? main.closest(".detail-panel") : section;
  }

  function clearMarkDraft() {
    interruptedMark = null;
    markTime = null;
    markId = null;
    markPrefix = "";
    get("markNote").value = "";
  }

  function rememberMark() {
    if (!record || get("mark-note-wrap").hidden) return;
    // Leave the original input and preset ID intact while confirming End.
    const input = get("markNote");
    interruptedMark = {
      id: record.summary.id, top: logScrollHost().scrollTop, left: input.scrollLeft,
      start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection,
    };
  }

  function dialog(name) {
    const closingFinish = activeDialog === "finish" && !name;
    if (activeDialog === "mark" && name === "finish") rememberMark();
    if (activeDialog === "mark" && !name) clearMarkDraft();
    if (activeDialog === "mark" && name === "mark") {
      if (!get("mark-note-wrap").hidden) get("markNote").focus();
      return;
    }
    if ((closingFinish || name === "mark") && interruptedMark && interruptedMark.id === record?.summary.id
        && isLive() && status.active.state === "recording") {
      const draft = interruptedMark;
      interruptedMark = null;
      activeDialog = "mark";
      show("confirm", false);
      show("mark-box", true);
      render();
      const input = get("markNote");
      input.focus({ preventScroll: true });
      input.setSelectionRange(draft.start, draft.end, draft.direction);
      input.scrollLeft = draft.left;
      logScrollHost().scrollTop = draft.top;
      input.scrollIntoView({ block: "nearest" });
      return;
    }
    activeDialog = name;
    show("confirm", name === "finish");
    show("mark-box", name === "mark");
    if (name === "mark") {
      markTime = null;
      markId = null;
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
    if (label) await control("mark", { name: label });
    else markTime = null;
    markPrefix = label;
    show("mark-kinds", false);
    get("markNote").value = "";
    put("mark-close", tr(label ? "skipNote" : "cancel"));
    action("add").disabled = true;
    show("mark-note-wrap", true);
    put("mark-heading", label ? tr("added") + " · " + label : tr("custom"));
    action("add").textContent = tr(label ? "addNote" : "library.save");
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

  function renderAttachment(current = context.flightPlan()) {
    show("link", Boolean(attachedPlan) || current.plan.length > 1);
    get("attach").checked = Boolean(attachedPlan);
    show("attachment", Boolean(attachedPlan));
    if (!attachedPlan) return;
    const { departure, arrival, plan } = attachedPlan;
    const changed = current.departure !== departure || current.arrival !== arrival
      || current.plan.length !== plan.length || plan.some((point, i) =>
        point.lat !== current.plan[i].lat || point.lon !== current.plan[i].lon);
    const route = (departure || "—") + " → " + (arrival || "—");
    put("attachment", changed ? tr("attachmentChanged", { route }) : route);
  }

  function toggleAttachment(checked) {
    // flightPlan() creates a detached coordinate array. Keep the endpoints
    // and that geometry together until the user detaches or starts a flight.
    const current = context.flightPlan();
    for (const field of filledAirports) {
      if (get(field).value === attachedPlan[field]) get(field).value = "";
    }
    filledAirports.clear();
    attachedPlan = checked && current.plan.length > 1 ? current : null;
    if (attachedPlan) {
      for (const field of ["departure", "arrival"]) {
        if (get(field).value.trim()) continue;
        get(field).value = attachedPlan[field];
        filledAirports.add(field);
      }
    }
    renderAttachment(current);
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
    if (attachedPlan) info.plan = attachedPlan.plan;
    pendingStart = true;
    try {
      await control("start", info);
      if (status.authorizing && (!active() || viewMode !== "record")) await stopCheck();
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
    const sampled = logMatchPoints(record.points);
    if (sampled.length < 2) {
      notify(tr("error.empty"));
      return;
    }
    const btn = action("matchPlan");
    matching = true;
    if (btn) { btn.disabled = true; btn.textContent = tr("matchBusy"); }
    try {
      const current = () => generation === token && active();
      const result = await context.matchTrackToPlan({ departure: dep, arrival: arr, points: sampled, current });
      if (!current() || !result) return;
      // Refresh current plan reference so user can immediately compare real vs matched plan!
      if (!savedPlan) record.summary.plan = context.flightPlan().plan;
      matchedRoute = true;
      notify(tr("matchPlanDone", { dep, arr }), "success", "log-match");
      render();
    } catch (error) {
      if (error?.name !== "AbortError") throw error;
    } finally {
      matching = false;
      if (btn) btn.disabled = false;
      if (token === generation) renderDetectedAirports();
    }
  }

  async function activate(name) {
    switch (name) {
      case "preview":
        monitorStopped = preview || monitorRequested || Boolean(status.authorizing);
        return monitorStopped ? stopCheck() : checking();
      case "recheck": return control(status.device.authorization === "approximate" ? "precision" : "permissions");
      case "always":
        await control("always");
        alwaysRequested = status.device?.authorizationScope !== "always";
        updateDevice();
        return;
      case "returnLive":
        inspecting = false;
        follow = true;
        profile.resetZoom();
        return render();
      case "moreLive":
        get("more").ariaExpanded = String(get("more").ariaExpanded !== "true");
        show("flight-options", get("more").ariaExpanded === "true");
        if (!get("flight-options").hidden) get("flight-options").scrollIntoView({ block: "nearest" });
        return;
      case "airports": return library.showAirports();
      case "allEvents": case "onlyMarks":
        marksOnly = name === "onlyMarks";
        lastTimeline = "";
        return renderTimeline();
      case "saveMark": return saveReviewMark();
      case "cancelMark": selectedMark = null; return show("review-mark", false);
      case "peakRate":
        if (finite(record.phases?.maxCabinRateTime)) {
          profile.resetZoom();
          inspectTime(record.phases.maxCabinRateTime);
          get("profile").scrollIntoView({ block: "nearest" });
        }
        return;
      case "leftPeak": case "rightPeak": return jumpTo(summaryXteCache?.[name]?.index);
      case "toPlan": return context.showWorkbenchTab("plan");
      case "toCalc": return context.showWorkbenchTab("calculate");
      case "enablePlan":
        if (!record) return;
        record.summary.plan = context.flightPlan().plan;
        savedPlan = false;
        action("plan").ariaPressed = "true";
        action("fr24").ariaPressed = "false";
        render();
        get("compare").open = true;
        get("compare").scrollIntoView({ block: "nearest" });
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
        if (status.device.receiver === "wifiOnly" && !status.device.canResumeAccessory) return checking();
        return control("resume");
      case "pause": case "discard": case "precision": case "permissions": case "activity":
        return control(name);
      case "add": {
        const text = get("markNote").value.trim();
        const combined = [markPrefix, text].filter(Boolean).join(" · ");
        if (!markPrefix && text) await control("mark", { name: text });
        else if (combined && (markId || markTime != null)) {
          await control("annotate", { name: combined, markTime, markId });
        } else {
          notify(tr("error.stale"));
          return;
        }
        dialog("");
        notify(tr("added"), "success");
        return;
      }
      case "show":
        if (preview || monitorRequested || status.authorizing) await stopCheck();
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
        if (preview || monitorRequested || status.authorizing) await stopCheck();
        return libraryPage(name);
      case "import":
        if (preview || monitorRequested || status.authorizing) await stopCheck();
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

  async function saveSettings(next, { resetting = false } = {}) {
    if (settingsPending) {
      syncOptions();
      if (resetting) throw new Error(tr("error.busy"));
      return;
    }
    settingsPending = true;
    syncOptions();
    try {
      if (bridge) {
        const response = await request("settings", { settings: next });
        settings = response.settings;
        // Apply the saved options, not a possibly older recorder snapshot.
        syncOfflinePolicy();
      } else {
        try {
          localStorage.setItem("simnavLogMetric", String(next.metric));
          localStorage.setItem("simnavLogCoordinates", String(next.mapCoordinates));
          localStorage.setItem("simnavLogAltitude", String(next.mapAltitude));
        } catch {}
        settings = next;
      }
      renderMapFix();
      renderCareerAndLogbook();
      if (record) render();
      library.refreshPreview?.();
    } catch (error) {
      if (resetting) throw error;
      notify(error.message);
    } finally {
      settingsPending = false;
      syncOptions();
    }
  }

  async function prepare() {
    try {
      const settingsAtRead = settings;
      const initial = await request("storage");
      updateStorage(initial.bytes);
      updateStatus(initial, settingsAtRead);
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
    monitorStopped = false;
    if (next !== "log") {
      footprintsVersion++;
      stopPlayback();
      profile.cancelGesture();
      if (preview || monitorRequested || status.authorizing) stopCheck().catch(error => notify(error.message));
      syncMapOverlayContext();
      if (next === "settings") {
        if (bridge) poll();
        else loadLibraryList().catch(error => notify(error.message));
      }
      return;
    }
    if (record) {
      if (context.telemetryRunning() && !libraryVisible) {
        if (window.confirm(tr(isLive() ? "switch" : "switchReview"))) context.stopTelemetry();
        else { showBookExplicitly = true; resetRecord(); }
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
    renderIndicator();
    syncOptions();
    action("play").textContent = tr(playing ? "pausePlay" : "play");
    updateDevice();
    if (!record && !libraryVisible) renderCareerAndLogbook();
    if (libraryVisible) library.localize();
    if (!record && capable()) renderAttachment();
    if (record && selectedMark) describeMark();
    if (activeDialog === "mark" || interruptedMark) {
      const editing = !get("mark-note-wrap").hidden;
      put("mark-close", tr(editing && markPrefix && !get("markNote").value.trim() ? "skipNote" : "cancel"));
      if (editing) {
        put("mark-heading", markPrefix ? tr("added") + " · " + markPrefix : tr("custom"));
        action("add").textContent = tr(markPrefix ? "addNote" : "library.save");
      }
    }
    if (record) render();
  }

  build();

  for (const host of [main, settingsHost]) {
    host.addEventListener("click", event => {
      const modeBtn = event.target.closest("[data-log-mode]");
      if (modeBtn) {
        viewMode = modeBtn.dataset.logMode;
        monitorStopped = false;
        showBookExplicitly = viewMode === "logbook";
        if (!showBookExplicitly) {
          clearFootprints();
          if (status.active) return run(() => open(status.active.id));
        } else if (preview || monitorRequested || status.authorizing || pendingStart) {
          stopCheck().catch(error => notify(error.message));
        }
        viewModeChosen = true;
        views();
        if (viewMode === "logbook") run(() => loadLibraryList());
        else if (bridge) poll();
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
        saveSettings({ ...settings, power: powerBtn.dataset.logPower });
        return;
      }
      const buttonEl = event.target.closest("[data-log]");
      if (buttonEl) run(() => activate(buttonEl.dataset.log));
    });

    host.addEventListener("change", event => {
      const node = event.target;
      if (node === get("attach")) toggleAttachment(node.checked);
      if (node.dataset.logUnit) {
        saveSettings({ ...settings, metric: node.dataset.logUnit === "metric" });
        return;
      }
      if (node.dataset.logColor) {
        colorMode = node.dataset.logColor;
        try { localStorage.setItem("simnavLogColorMode", colorMode); } catch {}
        if (record) render();
        return;
      }
      const key = node.dataset.logSetting;
      if (key) saveSettings({ ...settings, [key]: node.checked });
    });
  }

  for (const field of ["departure", "arrival"]) {
    get(field).addEventListener("input", () => filledAirports.delete(field));
  }

  get("markNote").addEventListener("input", event => {
    const hasText = Boolean(event.target.value.trim());
    action("add").disabled = !hasText;
    put("mark-close", tr(hasText || !markPrefix ? "cancel" : "skipNote"));
  });
  get("markNote").addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) action("add").click();
  });

  pinned.firstElementChild.addEventListener("click", () => context.showLogTab());
  pinned.lastElementChild.addEventListener("click", () => {
    keepOnMap = false;
    try { localStorage.setItem("simnavLogKeepOnMap", "false"); } catch {}
    syncOptions();
    syncMapOverlayContext();
  });
  get("reviewNote").addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) action("saveMark").click();
    if (event.key === "Escape") action("cancelMark").click();
  });
  indicator.addEventListener("click", () => {
    library.suspendEdit();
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
      renderMapFix();
      stopPlayback();
      profile.cancelGesture();
      clearTimeout(timer);
      if (preview || monitorRequested || status.authorizing) stopCheck().catch(() => {});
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
    planChanged(profileOnly = false) {
      if (!record) {
        if (!profileOnly && active()) renderAttachment();
        return;
      }
      if (!profileOnly) {
        matchedRoute = false;
        if (savedPlan) renderDetectedAirports();
      }
      if (savedPlan || (profileOnly && action("plan").ariaPressed !== "true")) return;
      if (!profileOnly) {
        record.summary.plan = context.flightPlan().plan;
        if (!record.summary.plan.length) action("plan").ariaPressed = "false";
      }
      if (canPlot()) render();
    },
    comparisonChanged() {
      if (!record) return;
      compare = context.comparison();
      if (!compare.length) action("fr24").ariaPressed = "false";
      if (canPlot()) render();
    },
    refreshTheme() {
      mapLayer?.refreshTheme?.();
      if (record) renderLegend();
      library.refreshPreview?.();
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
    recording: () => Boolean(status.active || pendingStart || status.authorizing),
    async resetSettings() {
      if (status.active || pendingStart || status.authorizing) return false;
      await saveSettings({ ...defaults }, { resetting: true });
      keepOnMap = false;
      colorMode = "teal";
      syncOptions();
      syncMapOverlayContext();
      if (record) render();
      return true;
    },
    blockTelemetry() {
      if (!pendingStart && !status.authorizing && !status.active && !canPlot()) return false;
      notify(tr(status.active || pendingStart || status.authorizing ? "simConflict" : "simConflictReview"));
      return true;
    },
  };
}
