import { importedGapLimit, startsSegment } from "./log-profile.js";

const STAR_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2 14.8 8.9l6.3.9-4.5 4.4 1.1 6.3L12 17.5 6.3 20.5l1.1-6.3-4.5-4.4 6.3-.9Z"/></svg>`;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function button(text, action, style = "ghost-button") {
  const node = element("button", "log-lib-btn " + style, text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function row(...children) {
  const node = element("div", "log-lib-row");
  node.append(...children);
  return node;
}

function field(parent, label, name, value, limit) {
  const wrapper = element("label", "log-field");
  wrapper.append(element("span", "", label));
  const input = element(name === "notes" || name === "mark" ? "textarea" : "input");
  input.name = name;
  input.maxLength = limit;
  input.value = value ?? "";
  input.autocomplete = "off";
  input.spellcheck = false;
  wrapper.append(input);
  parent.append(wrapper);
  return { wrapper, input };
}

function toggle(parent, label, name, checked = false) {
  const wrapper = element("label", "log-lib-switch");
  const title = element("span", "", label);
  const control = element("span", "settings-switch");
  const input = element("input");
  input.type = "checkbox";
  input.name = name;
  input.checked = checked;
  input.setAttribute("role", "switch");
  const track = element("span", "settings-switch-track");
  track.setAttribute("aria-hidden", "true");
  track.append(element("i"));
  control.append(input, track);
  wrapper.append(title, control);
  parent.append(wrapper);
  return { wrapper, title, input };
}

function choices(parent, label, name, options) {
  const group = element("div", "level-options");
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", label);
  for (const [value, title] of options) {
    const item = element("label");
    const radio = element("input");
    radio.type = "radio";
    radio.name = name;
    radio.value = value;
    radio.checked = !group.childElementCount;
    item.append(radio, element("span", "", title));
    group.append(item);
  }
  parent.append(group);
  return group;
}

function timestamp(time) {
  return new Date(time * 1000).toISOString().replace("T", " ").replace(".000Z", "Z");
}

// Local PMDG DB airport autocomplete reusing SimNav Studio's .search-results styling.
export function attachAirportAutocomplete(input, searchAirports) {
  if (!input || !searchAirports) return () => {};
  const parent = input.parentElement;
  if (!parent) return () => {};
  const wrap = element("div", "search-wrap");
  const menu = element("div", "search-results hidden");
  parent.insertBefore(wrap, input);
  wrap.append(input, menu);

  let timer = 0;
  let seq = 0;
  function hide() {
    seq++;
    clearTimeout(timer);
    menu.classList.add("hidden");
  }

  async function queryNow() {
    const q = input.value.trim();
    if (q.length < 2) {
      hide();
      return;
    }
    const id = ++seq;
    try {
      const items = (await searchAirports(q)) || [];
      if (id !== seq || input.value.trim() !== q || document.activeElement !== input) return;
      const airports = items.filter(item => item.kind === "airport").slice(0, 6);
      if (!airports.length) {
        hide();
        return;
      }
      menu.replaceChildren();
      for (const ap of airports) {
        const btn = element("button", "search-result-item");
        btn.type = "button";
        const code = element("strong", "", ap.ident || "");
        const detail = element("span", "", [ap.iata, ap.name].filter(Boolean).join(" · "));
        btn.append(code, detail);
        btn.addEventListener("pointerdown", e => {
          e.preventDefault();
          input.value = ap.ident || "";
          input.dispatchEvent(new Event("input", { bubbles: true }));
          hide();
        });
        menu.append(btn);
      }
      menu.classList.remove("hidden");
    } catch {
      if (id === seq) hide();
    }
  }

  const onInput = () => {
    hide();
    if (input.value.trim().length >= 2) timer = window.setTimeout(queryNow, 150);
  };
  const onBlur = hide;
  const onKeyDown = (e) => {
    if (e.key === "Escape") hide();
  };
  input.addEventListener("input", onInput);
  input.addEventListener("blur", onBlur);
  input.addEventListener("keydown", onKeyDown);
  return () => {
    hide();
    input.removeEventListener("input", onInput);
    input.removeEventListener("blur", onBlur);
    input.removeEventListener("keydown", onKeyDown);
  };
}

// Use the same sample eligibility and chronological order as FlightLogExchange.
// Retain the original index so a rejected fix never joins two separate runs.
function exportIndices(points) {
  const indices = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const accuracy = p.horizontalM ?? 0;
    if (p.segment > 0 && p.time >= -62135596800 && p.time < 253402300800
        && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180
        && p.source !== "simulated" && p.fix !== "none" && accuracy >= 0 && accuracy <= 100
        && ["good", "weak", "untimed"].includes(p.quality ?? "good")) {
      indices.push(i);
    }
  }
  return indices.sort((a, b) => points[a].time - points[b].time);
}

// Render high-DPI bilingual Flight Souvenir Card onto a 1200x720 canvas.
function drawSouvenirCard(canvas, record, { metric, t, formatDistance, formatDuration }) {
  const W = 1200;
  const H = 720;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const isDay = document.documentElement.dataset.theme === "day";
  const summary = record.summary || {};
  const points = (record.points || []).filter(p => p.segment > 0 && Number.isFinite(p.lat) && Number.isFinite(p.lon));
  const phases = record.phases || null;
  function titleText(value, y) {
    const maxWidth = W - 104;
    let text = value;
    if (ctx.measureText(text).width > maxWidth) {
      const characters = Array.from(text);
      while (characters.length && ctx.measureText(characters.join("") + "…").width > maxWidth) characters.pop();
      text = characters.join("") + "…";
    }
    ctx.fillText(text, 52, y);
  }

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  if (isDay) {
    bg.addColorStop(0, "#f5fafe");
    bg.addColorStop(1, "#e1eff8");
  } else {
    bg.addColorStop(0, "#0b1626");
    bg.addColorStop(1, "#07101c");
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle ambient glow
  const glow = ctx.createRadialGradient(W * 0.72, H * 0.34, 20, W * 0.72, H * 0.34, 420);
  glow.addColorStop(0, isDay ? "rgba(0, 125, 114, 0.12)" : "rgba(56, 235, 199, 0.14)");
  glow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Subtle card border
  ctx.strokeStyle = isDay ? "rgba(47, 80, 103, 0.2)" : "rgba(130, 178, 224, 0.22)";
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, W - 36, H - 36);

  const ink = isDay ? "#142230" : "#dce6f2";
  const muted = isDay ? "#5a6c7e" : "#8a9db5";
  const teal = isDay ? "#0b7c70" : "#2ab5a2";
  const gold = isDay ? "#9a5204" : "#d8a956";
  const panelFill = isDay ? "rgba(255, 255, 255, 0.84)" : "rgba(18, 28, 44, 0.78)";
  const panelStroke = isDay ? "rgba(15, 23, 42, 0.12)" : "rgba(122, 158, 196, 0.2)";

  // Header brand + date
  ctx.fillStyle = teal;
  ctx.font = "800 22px -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
  ctx.fillText("SIMNAV STUDIO · " + t("log.title").toUpperCase(), 52, 66);

  const dateText = summary.untimed
    ? t("log.library.noTime")
    : new Date((summary.started || 0) * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  ctx.fillStyle = muted;
  ctx.textAlign = "right";
  ctx.font = "700 21px -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif";
  ctx.fillText(dateText, W - 52, 66);
  ctx.textAlign = "left";

  // Route & Flight title
  const dep = summary.departure || "----";
  const arr = summary.arrival || "----";
  const hasAirports = Boolean(summary.departure || summary.arrival);
  const headline = hasAirports ? `${dep}  →  ${arr}` : (summary.name || t("log.untitled"));
  ctx.fillStyle = ink;
  ctx.font = "800 50px -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
  titleText(headline, 128);

  const subParts = [summary.flight, hasAirports && summary.name !== summary.flight ? summary.name : "", phases?.cruiseAltitudeM
    ? (metric ? Math.round(phases.cruiseAltitudeM) + " m MSL" : Math.round(phases.cruiseAltitudeM / 0.3048).toLocaleString("en-US") + " ft MSL")
    : ""].filter(Boolean);
  if (subParts.length) {
    ctx.fillStyle = gold;
    ctx.font = "700 24px -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif";
    titleText(subParts.join("  ·  "), 164);
  }

  // Left box: Track Silhouette (52..620, 184..528)
  const mapBox = { x: 52, y: 184, w: 560, h: 336 };
  ctx.fillStyle = panelFill;
  ctx.strokeStyle = panelStroke;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(mapBox.x, mapBox.y, mapBox.w, mapBox.h, 16);
  ctx.fill();
  ctx.stroke();

  // Subtle grid inside map box
  ctx.strokeStyle = isDay ? "rgba(47,80,103,0.08)" : "rgba(130,178,224,0.08)";
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const gx = mapBox.x + (mapBox.w * i) / 4;
    const gy = mapBox.y + (mapBox.h * i) / 4;
    ctx.beginPath();
    ctx.moveTo(gx, mapBox.y + 8);
    ctx.lineTo(gx, mapBox.y + mapBox.h - 8);
    ctx.moveTo(mapBox.x + 8, gy);
    ctx.lineTo(mapBox.x + mapBox.w - 8, gy);
    ctx.stroke();
  }

  if (points.length >= 2) {
    // Unwrap longitude safely around antimeridian
    const unwrapped = [];
    let prevLon = points[0].lon;
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    const stride = Math.max(1, Math.floor(points.length / 800));
    for (let i = 0; i < points.length; i += stride) {
      const p = points[i];
      const lon = p.lon + 360 * Math.round((prevLon - p.lon) / 360);
      prevLon = lon;
      const lat = p.lat;
      minLon = Math.min(minLon, lon);
      maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
      unwrapped.push({ lat, lon, seg: p.segment });
    }
    const lastP = points.at(-1);
    const lastLon = lastP.lon + 360 * Math.round((prevLon - lastP.lon) / 360);
    unwrapped.push({ lat: lastP.lat, lon: lastLon, seg: lastP.segment });
    minLon = Math.min(minLon, lastLon);
    maxLon = Math.max(maxLon, lastLon);
    minLat = Math.min(minLat, lastP.lat);
    maxLat = Math.max(maxLat, lastP.lat);

    const midLatRad = ((minLat + maxLat) / 2) * Math.PI / 180;
    const cosLat = Math.max(0.25, Math.cos(midLatRad));
    const spanX = Math.max(0.02, (maxLon - minLon) * cosLat);
    const spanY = Math.max(0.02, maxLat - minLat);
    const pad = 34;
    const scale = Math.min((mapBox.w - pad * 2) / spanX, (mapBox.h - pad * 2) / spanY);
    const offsetX = mapBox.x + (mapBox.w - spanX * scale) / 2;
    const offsetY = mapBox.y + (mapBox.h - spanY * scale) / 2;
    const toXY = (lat, lon) => [
      offsetX + (lon - minLon) * cosLat * scale,
      offsetY + (maxLat - lat) * scale,
    ];

    // Halo stroke
    ctx.strokeStyle = isDay ? "rgba(0, 125, 114, 0.22)" : "rgba(56, 235, 199, 0.24)";
    ctx.lineWidth = 9;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    let prevSeg = null;
    for (const pt of unwrapped) {
      const [x, y] = toXY(pt.lat, pt.lon);
      if (pt.seg !== prevSeg) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      prevSeg = pt.seg;
    }
    ctx.stroke();

    // Main teal stroke
    ctx.strokeStyle = teal;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // Start & End dots
    const [sx, sy] = toXY(unwrapped[0].lat, unwrapped[0].lon);
    const [ex, ey] = toXY(unwrapped.at(-1).lat, unwrapped.at(-1).lon);
    for (const [cx, cy, color] of [[sx, sy, teal], [ex, ey, "#ed546c"]]) {
      ctx.beginPath();
      ctx.arc(cx, cy, 7, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = isDay ? "#ffffff" : "#0b1626";
      ctx.stroke();
    }
  }

  // Right box: Altitude Profile (636..1148, 184..520)
  const profBox = { x: 636, y: 184, w: 512, h: 336 };
  ctx.fillStyle = panelFill;
  ctx.strokeStyle = panelStroke;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(profBox.x, profBox.y, profBox.w, profBox.h, 16);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = muted;
  ctx.font = "700 19px -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif";
  const unitLabel = metric ? "m" : "ft";
  ctx.fillText(`${t("log.profile")} (MSL · ${unitLabel})`, profBox.x + 22, profBox.y + 34);

  if (points.some(p => Number.isFinite(p.altitudeM))) {
    const unitScale = metric ? 1 : 1 / 0.3048;
    const minT = points[0].time;
    const spanT = points.at(-1).time - minT;
    const bySample = summary.untimed || summary.discontinuousTime || !(spanT > 0);
    const cadence = importedGapLimit(points);
    let maxAlt = 0, minAlt = 0;
    for (const p of points) {
      if (!Number.isFinite(p.altitudeM)) continue;
      maxAlt = Math.max(maxAlt, p.altitudeM * unitScale);
      minAlt = Math.min(minAlt, p.altitudeM * unitScale);
    }
    const ceilAlt = Math.max(1000, Math.ceil(maxAlt / 2000) * 2000);
    const floorAlt = Math.floor(minAlt / 100) * 100;

    const chart = { x: profBox.x + 22, y: profBox.y + 52, w: profBox.w - 44, h: profBox.h - 86 };
    // Horizontal grid lines
    ctx.strokeStyle = isDay ? "rgba(47,80,103,0.1)" : "rgba(130,178,224,0.12)";
    ctx.lineWidth = 1;
    ctx.fillStyle = muted;
    ctx.font = "600 13px -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif";
    for (let i = 0; i <= 2; i++) {
      const gy = chart.y + (chart.h * i) / 2;
      ctx.beginPath();
      ctx.moveTo(chart.x, gy);
      ctx.lineTo(chart.x + chart.w, gy);
      ctx.stroke();
      const val = Math.round(ceilAlt - (ceilAlt - floorAlt) * i / 2);
      ctx.fillText(val.toLocaleString("en-US"), chart.x + 4, gy - 4);
    }

    // Use the same sample-order fallback and segment gaps as the debrief.
    ctx.save();
    ctx.beginPath();
    ctx.rect(chart.x, chart.y, chart.w, chart.h);
    ctx.clip();
    ctx.strokeStyle = teal;
    ctx.lineWidth = 3;
    ctx.beginPath();
    let moving = false;
    let previousX = -Infinity;
    for (const [i, p] of points.entries()) {
      const prev = points[i - 1];
      if (!Number.isFinite(p.altitudeM)) { moving = false; continue; }
      const ratio = bySample ? i / Math.max(1, points.length - 1) : (p.time - minT) / spanT;
      const x = chart.x + ratio * chart.w;
      const y = chart.y + chart.h * (ceilAlt - p.altitudeM * unitScale) / (ceilAlt - floorAlt);
      if (!prev || startsSegment(prev, p) || p.time - prev.time > cadence) moving = false;
      if (!moving) ctx.moveTo(x, y);
      else if (x - previousX < 0.5 && i + 1 < points.length) continue;
      else ctx.lineTo(x, y);
      previousX = x;
      moving = true;
    }
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.fillText("—", profBox.x + profBox.w / 2, profBox.y + profBox.h / 2);
  }

  // Bottom KPI tiles (4 or 5 tiles)
  const altText = Number.isFinite(summary.maxAltitudeM)
    ? (metric ? `${Math.round(summary.maxAltitudeM).toLocaleString("en-US")} m` : `${Math.round(summary.maxAltitudeM / 0.3048).toLocaleString("en-US")} ft`)
    : "—";
  const spdText = Number.isFinite(summary.maxSpeedMps)
    ? (metric ? `${Math.round(summary.maxSpeedMps * 3.6)} km/h` : `${Math.round(summary.maxSpeedMps * 3600 / 1852)} kt`)
    : "—";
  const kpis = [
    { label: t("log.actual"), value: formatDistance(summary.distanceM) },
    { label: phases?.airborneSeconds ? t("log.phase.airborne") : t("log.duration"), value: formatDuration(phases?.airborneSeconds || summary.duration) },
    { label: t("log.maxAlt"), value: altText },
    { label: t("log.maxSpeed"), value: spdText },
  ];
  const gap = 14;
  const tileW = (W - 104 - gap * (kpis.length - 1)) / kpis.length;
  const tileY = 548;
  const tileH = 112;
  kpis.forEach((kpi, idx) => {
    const tx = 52 + idx * (tileW + gap);
    ctx.fillStyle = panelFill;
    ctx.strokeStyle = panelStroke;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(tx, tileY, tileW, tileH, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = muted;
    ctx.font = "700 19px -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif";
    ctx.fillText(kpi.label, tx + 18, tileY + 38, tileW - 36);

    ctx.fillStyle = ink;
    ctx.font = "800 34px -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif";
    ctx.fillText(kpi.value, tx + 18, tileY + 86, tileW - 36);
  });
}

export function createLogLibrary({
  host, t, request, open, back, refresh, notify, exportFile, shareSouvenir,
  searchAirports, onTrimPreview,
  formatTime, formatDuration, formatDistance, isMetric,
}) {
  const tr = (key, vars) => t("log.library." + key, vars);
  let query = "";
  let favoritesOnly = false;
  const batchSize = 50;
  let visibleLimit = batchSize;
  let redraw = null;
  let cleanups = [];
  const renameDrafts = new Map();
  const suspendedEdits = new Map();
  let editing = null;

  function suspendEdit() {
    if (!editing) return;
    const fields = [...host.querySelectorAll("input,textarea")];
    suspendedEdits.set(editing.id, {
      revision: editing.revision,
      fields: fields.map(el => ({ name: el.name, value: el.value, checked: el.checked, disabled: el.disabled })),
    });
  }

  function restoreFields(fields, fresh) {
    fields.forEach((before, index) => {
      const after = fresh[index];
      if (!after || after.name !== before.name) return;
      if (before.disabled && after.name === "mark") {
        after.closest(".log-lib-card")?.querySelector("button")?.click();
      }
      after.value = before.value;
      after.checked = before.checked;
    });
  }

  function invalidateDetection() {
    if (!editing) return;
    editing.detected = null;
    host.querySelector(".log-detect-banner")?.remove();
  }

  function runCleanups() {
    for (const fn of cleanups) fn();
    cleanups = [];
  }

  function localize() {
    if (!redraw || host.querySelector('[aria-busy="true"]')) return;
    // Rebuild translated labels, retaining unsaved notes, removed marks and
    // the exact export range. Inputs have a stable order within each page.
    const controls = () => Array.from(host.querySelectorAll("input,textarea"));
    const fields = controls();
    const scroll = host.parentElement?.scrollTop || 0;
    redraw();
    restoreFields(fields, controls());
    host.querySelector('[name="format"]:checked')?.dispatchEvent(new Event("input", { bubbles: true }));
    if (host.parentElement) host.parentElement.scrollTop = scroll;
  }

  function destroy() {
    runCleanups();
    redraw = null;
    editing = null;
    onTrimPreview?.(null);
    host.replaceChildren();
  }

  function page(titleKey) {
    runCleanups();
    const root = element("div", "log-library");
    const header = element("div", "log-nav-bar");
    const backBtn = button("← " + tr("back"), () => run(back), "ghost-button");
    const heading = element("strong", "log-card-title", tr(titleKey));
    header.append(backBtn, heading);
    const body = element("fieldset", "log-lib-body");
    root.append(header, body);
    host.replaceChildren(root);
    const current = () => root.parentNode === host;
    async function run(action) {
      if (!current() || body.disabled) return;
      body.disabled = true;
      root.setAttribute("aria-busy", "true");
      try {
        await action();
      } catch (error) {
        if (current()) notify(error.message || String(error));
      } finally {
        body.disabled = false;
        root.removeAttribute("aria-busy");
      }
    }
    return { header, body, run, current };
  }

  // Embedded Logbook list rendered directly inside #logMain.
  function renderLogbook(container, { records = [], activeId = null, currentId = null, onChanged }) {
    if (!container) return;
    container.replaceChildren();
    const toolbar = element("div", "log-lib-toolbar");
    const searchRow = element("div", "log-lib-search-row");
    const search = element("input");
    search.type = "search";
    search.placeholder = tr("search");
    search.setAttribute("aria-label", tr("search"));
    search.value = query;
    searchRow.append(search);

    const filterRow = element("div", "log-lib-filter-row");
    const filterPills = element("div", "log-lib-filter-pills");
    const allBtn = element("button", "log-lib-filter-btn" + (!favoritesOnly ? " active" : ""), tr("all"));
    allBtn.type = "button";
    const favBtn = element("button", "log-lib-filter-btn" + (favoritesOnly ? " active" : ""), tr("favorites"));
    favBtn.type = "button";
    filterPills.append(allBtn, favBtn);

    const count = element("span", "log-lib-meta");
    count.setAttribute("role", "status");
    filterRow.append(filterPills, count);
    toolbar.hidden = !records.length;
    toolbar.append(searchRow, filterRow);

    const list = element("div", "log-lib-list log-flight-list");
    const more = button(t("log.more"), () => {
      visibleLimit += batchSize;
      drawCards(true);
    });
    more.classList.add("log-lib-more");
    container.append(toolbar, list, more);

    const refreshCards = onChanged ?? drawCards;
    const searchText = new Map();

    function matches(item, terms) {
      if (favoritesOnly && !item.favorite) return false;
      if (!terms.length) return true;
      if (!searchText.has(item)) {
        const dates = item.untimed ? tr("noTime") : formatTime(item.started) + " " + timestamp(item.started);
        const route = [item.departure, item.arrival].filter(Boolean).join(" → ");
        searchText.set(item, [dates, item.name, item.flight, route, item.notes].join(" ").toLowerCase());
      }
      const text = searchText.get(item);
      return terms.every(word => text.includes(word));
    }

    function drawCards(append = false) {
      query = search.value;
      allBtn.classList.toggle("active", !favoritesOnly);
      favBtn.classList.toggle("active", favoritesOnly);
      allBtn.ariaPressed = String(!favoritesOnly);
      favBtn.ariaPressed = String(favoritesOnly);
      const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
      const matchesFilter = records.filter(item => matches(item, terms));
      if (!append) list.replaceChildren();

      for (const item of matchesFilter.slice(list.childElementCount, visibleLimit)) {
        const date = item.untimed ? tr("noTime") : formatTime(item.started);
        const route = [item.departure, item.arrival].filter(Boolean).join(" → ");
        const flightMeta = [item.flight, route].filter(Boolean).join(" · ");
        const card = element("article", "log-flight-card" + (item.id === currentId ? " is-current-drawn" : ""));
        const openBtn = element("button", "log-flight-open");
        openBtn.type = "button";
        openBtn.addEventListener("click", () => open(item.id));

        const head = element("div", "log-flight-head");
        const titleEl = element("strong", "log-flight-title", item.name || flightMeta || tr("untitled"));
        const badges = element("div", "log-flight-badges");
        if (item.state !== "finished" || item.id === activeId) {
          badges.append(element("span", "log-pill is-warn", tr("unfinished")));
        }
        head.append(titleEl, badges);
        openBtn.append(head);

        if (item.name && flightMeta && item.name !== flightMeta) {
          openBtn.append(element("div", "log-flight-route", [route, item.flight].filter(Boolean).join(" · ")));
        }
        const peakAlt = Number.isFinite(item.maxAltitudeM)
          ? Math.round(item.maxAltitudeM / (isMetric() ? 1 : 0.3048)).toLocaleString("en-US") + (isMetric() ? " m MSL" : " ft MSL")
          : "";
        const metaLine = [date, formatDuration(item.duration), formatDistance(item.distanceM), peakAlt]
          .filter(Boolean).join(" · ");
        openBtn.append(element("div", "log-flight-meta", metaLine));
        card.append(openBtn);

        if (item.state === "finished" && item.id !== activeId) {
          const actions = element("div", "log-flight-actions");
          const renderActions = () => {
            actions.classList.remove("is-confirm");
            const star = element("button", "log-lib-btn ghost-button log-star-btn");
            star.type = "button";
            star.innerHTML = STAR_SVG;
            star.setAttribute("aria-label", tr("favorite"));
            star.setAttribute("aria-pressed", String(Boolean(item.favorite)));
            star.addEventListener("click", async () => {
              star.disabled = true;
              try {
                const updated = await request("edit", { id: item.id, revision: item.revision ?? item.id, favorite: !item.favorite });
                Object.assign(item, updated);
                refreshCards();
              } catch (e) { notify(e.message || String(e)); }
              finally { star.disabled = false; }
            });

            const openAction = button(tr("open"), () => open(item.id), "ghost-button");
            function rename(focus) {
              actions.classList.add("is-confirm");
              actions.replaceChildren();
              const input = element("input");
              input.value = renameDrafts.get(item.id) ?? item.name ?? "";
              renameDrafts.set(item.id, input.value);
              input.addEventListener("input", () => renameDrafts.set(item.id, input.value));
              input.maxLength = 120;
              input.setAttribute("aria-label", tr("name"));
              const cancel = button(tr("cancel"), () => {
                renameDrafts.delete(item.id);
                renderActions();
              }, "ghost-button");
              const save = button(tr("save"), async () => {
                save.disabled = true;
                try {
                  const updated = await request("edit", { id: item.id, revision: item.revision ?? item.id, name: input.value.trim() });
                  Object.assign(item, updated);
                  renameDrafts.delete(item.id);
                  refreshCards();
                } catch (e) { notify(e.message || String(e)); }
                finally { save.disabled = false; }
              }, "primary-button");
              input.addEventListener("keydown", e => {
                if (e.isComposing) return;
                if (e.key === "Enter") save.click();
                if (e.key === "Escape") cancel.click();
              });
              actions.append(input, cancel, save);
              if (focus) { input.focus(); input.select(); }
            }
            const renameBtn = button(tr("rename"), () => rename(true), "ghost-button");

            const removeBtn = button(tr("delete"), () => {
              actions.classList.add("is-confirm");
              const cancel = button(tr("cancel"), renderActions, "ghost-button");
              const confirm = button(tr("delete"), async () => {
                confirm.disabled = true;
                try {
                  await request("delete", { id: item.id, revision: item.revision ?? item.id });
                  renameDrafts.delete(item.id);
                  suspendedEdits.delete(item.id);
                  notify(tr("deleted"), "success");
                  const idx = records.indexOf(item);
                  if (idx >= 0) records.splice(idx, 1);
                  refreshCards();
                } catch (e) { notify(e.message || String(e)); }
                finally { confirm.disabled = false; }
              }, "ghost-button danger-button");
              actions.replaceChildren(element("span", "log-lib-meta", tr("confirmShort")), cancel, confirm);
              cancel.focus();
            }, "ghost-button danger-button");

            actions.replaceChildren(star, openAction, renameBtn, removeBtn);
            if (renameDrafts.has(item.id)) rename(false);
          };
          renderActions();
          card.append(actions);
        }
        list.append(card);
      }
      const matched = matchesFilter.length;
      count.textContent = `${matched} / ${records.length}`;
      more.hidden = matched <= visibleLimit;
      if (!more.hidden) more.textContent = t("log.more") + " · " + (matched - visibleLimit);
      if (!list.childElementCount) {
        list.append(element("div", "log-lib-empty", tr(records.length ? "noMatch" : "empty")));
      }
    }

    function filter(favorites) {
      favoritesOnly = favorites;
      visibleLimit = batchSize;
      drawCards();
    }
    search.addEventListener("input", () => filter(favoritesOnly));
    allBtn.addEventListener("click", () => filter(false));
    favBtn.addEventListener("click", () => filter(true));
    drawCards();
  }

  function edit(record, { detected = null } = {}) {
    const { summary, events = [] } = record;
    editing = { id: summary.id, revision: summary.revision ?? summary.id, detected };
    redraw = () => edit(record, { detected: editing?.detected });
    const { body, run, current } = page("edit");
    if (summary.state !== "finished") {
      body.textContent = tr("unfinished");
      return;
    }

    const metaCard = element("div", "log-lib-card");
    const fields = [];
    const addField = (parent, key, limit) => {
      const f = field(parent, tr(key), key, summary[key], limit);
      fields.push(f.input);
      return f.input;
    };
    addField(metaCard, "name", 120);
    addField(metaCard, "flight", 24);

    const airportsGrid = element("div", "log-fields-2");
    const depInput = addField(airportsGrid, "departure", 8);
    const arrInput = addField(airportsGrid, "arrival", 8);
    metaCard.append(airportsGrid);
    if (searchAirports) {
      cleanups.push(attachAirportAutocomplete(depInput, searchAirports));
      cleanups.push(attachAirportAutocomplete(arrInput, searchAirports));
    }

    if ((detected?.departure?.ident && detected.departure.ident !== summary.departure)
        || (detected?.arrival?.ident && detected.arrival.ident !== summary.arrival)) {
      const banner = element("div", "log-detect-banner");
      const info = element("div");
      const pair = [detected.departure?.ident || "----", detected.arrival?.ident || "----"].join(" → ");
      info.append(element("strong", "", pair), element("span", "", t("log.detect.hint")));
      const applyBtn = button(t("log.detect.fill"), () => {
        if (detected.departure?.ident) depInput.value = detected.departure.ident;
        if (detected.arrival?.ident) arrInput.value = detected.arrival.ident;
      }, "ghost-button");
      banner.append(info, applyBtn);
      metaCard.append(banner);
    }

    addField(metaCard, "notes", 2000);
    const favorite = toggle(metaCard, tr("favorite"), "favorite", Boolean(summary.favorite)).input;
    body.append(metaCard);

    const marksCard = element("div", "log-lib-card");
    marksCard.append(element("div", "subheading", tr("marks")));
    const marks = new Map();
    events.forEach((event, index) => {
      if (event.kind !== "mark") return;
      const item = element("div", "log-lib-card");
      const title = timestamp(event.time);
      const { input } = field(item, title, "mark", event.text, 256);
      const remove = button(tr("remove"), () => {
        input.disabled = !input.disabled;
        remove.textContent = tr(input.disabled ? "undo" : "remove");
      });
      marks.set(index, input);
      item.append(remove);
      marksCard.append(item);
    });
    if (!marks.size) marksCard.append(element("span", "log-lib-meta", tr("noMarks")));
    body.append(marksCard);

    const saveBtn = button(tr("save"), () => run(async () => {
      const changes = { id: summary.id };
      for (const input of fields) {
        const val = input.name === "departure" || input.name === "arrival"
          ? input.value.trim().toUpperCase()
          : input.value;
        if (val !== (summary[input.name] ?? "")) changes[input.name] = val;
      }
      if (favorite.checked !== Boolean(summary.favorite)) changes.favorite = favorite.checked;
      const markChanges = [];
      for (const [index, input] of marks) {
        if (input.disabled || input.value !== events[index].text.replace(/\r\n?/g, "\n")) {
          markChanges.push({ index, time: events[index].time, text: input.disabled ? null : input.value });
        }
      }
      if (markChanges.length) changes.markChanges = markChanges;
      if (Object.keys(changes).length === 1) return back();
      await request("edit", { ...changes, revision: summary.revision ?? summary.id });
      if (!current()) return;
      notify(tr("saved"), "success");
      await refresh();
    }), "primary-button");
    body.append(saveBtn);
    const draft = suspendedEdits.get(summary.id);
    if (draft) {
      suspendedEdits.delete(summary.id);
      if (draft.revision === editing.revision) restoreFields(draft.fields, [...body.querySelectorAll("input,textarea")]);
      else notify(t("log.error.stale"));
    }
  }

  function exportRecord(record) {
    const { summary, points = [] } = record;
    redraw = () => exportRecord(record);
    const { body, run } = page("export");
    if (summary.state !== "finished") {
      body.textContent = tr("unfinished");
      return;
    }

    const indices = exportIndices(points);
    const geometry = summary.discontinuousTime ? [...indices].sort((a, b) => a - b) : indices;
    const point = index => points[indices[index]];
    const last = indices.length - 1;
    const timed = indices.length > 0 && point(0).quality !== "untimed";

    const dataCard = element("div", "log-lib-card");
    dataCard.append(element("div", "subheading", tr("format")));
    choices(dataCard, tr("format"), "format", [
      ["gpx", "GPX"],
      ["kml", "KML 3D"],
      ["csv", "CSV"],
      ["geojson", "GeoJSON"],
    ]);

    const range = element("div", "log-lib-list");
    range.hidden = !timed;
    dataCard.append(range);
    choices(range, tr("range"), "range", [["full", tr("full")], ["custom", tr("custom")]]);

    const sliders = element("div", "log-lib-list");
    range.append(sliders);
    function slider(key, index) {
      const input = element("input");
      input.type = "range";
      input.name = key;
      input.min = 0;
      input.max = Math.max(0, last);
      input.value = index;
      input.setAttribute("aria-label", tr(key));
      const label = element("span", "log-lib-meta");
      sliders.append(label, input);
      return input;
    }
    const from = slider("from", 0);
    const to = slider("to", last);
    const trim = toggle(range, tr("trim"), "trim").input;
    if (summary.discontinuousTime) {
      trim.disabled = true;
      range.append(element("span", "log-lib-meta", tr("ambiguousTime")));
    }

    const preview = element("div", "log-lib-card log-lib-preview");
    preview.setAttribute("role", "status");
    dataCard.append(preview);

    const switches = element("div", "log-lib-card");
    dataCard.append(switches);
    const eventsT = toggle(switches, tr("events"), "events");
    const detailsT = toggle(switches, tr("details"), "details");
    const pressureT = toggle(switches, tr("pressure"), "pressure");
    const rawT = toggle(switches, tr("raw"), "raw");
    const threeDT = toggle(switches, tr("threeD"), "threeD");
    const extrudeT = toggle(switches, tr("kmlExtrude"), "kmlExtrude", true);

    let options;
    const submit = button(tr("export"), () => run(() => exportFile(summary.id, options)), "primary-button");
    dataCard.append(element("span", "log-lib-meta", tr("privacy")), submit);
    body.append(dataCard);

    // Souvenir Card PNG section
    const souvenirCard = element("div", "log-lib-card");
    souvenirCard.append(element("div", "subheading", tr("souvenirTitle")));
    souvenirCard.append(element("span", "log-lib-meta", tr("souvenirHint")));
    const canvas = element("canvas", "log-souvenir-canvas");
    souvenirCard.append(canvas);
    drawSouvenirCard(canvas, record, { metric: isMetric(), t, formatDistance, formatDuration });
    const routeSlug = [summary.departure, summary.arrival].filter(Boolean).join("-") || summary.id.slice(0, 8);
    const souvenirBtn = button(tr("souvenirExport"), () => run(async () => {
      if (souvenirCard.hidden || !indices.length) return;
      drawSouvenirCard(canvas, record, { metric: isMetric(), t, formatDistance, formatDuration });
      await shareSouvenir(canvas, `SimNav-Flight-${routeSlug}.png`);
    }), "ghost-button");
    souvenirCard.append(souvenirBtn);
    body.append(souvenirCard);

    function update(event) {
      const format = body.querySelector('[name="format"]:checked')?.value || "gpx";
      const custom = timed && body.querySelector('[name="range"]:checked')?.value === "custom";
      sliders.hidden = !custom;
      if (from.valueAsNumber > to.valueAsNumber) {
        if (event?.target === from) to.value = from.value;
        else from.value = to.value;
      }
      const seconds = trim.checked ? 120 : 0;
      const clipped = custom || seconds > 0;
      const csv = format === "csv";
      const kml = format === "kml";
      pressureT.wrapper.hidden = rawT.wrapper.hidden = !csv;
      threeDT.wrapper.hidden = format !== "geojson";
      extrudeT.wrapper.hidden = !kml;
      detailsT.wrapper.hidden = format === "geojson" || (csv && clipped);
      detailsT.title.textContent = tr(csv ? "id" : clipped ? "fixes" : "details");

      options = {
        format,
        trim: seconds,
        events: eventsT.input.checked,
        details: !detailsT.wrapper.hidden && detailsT.input.checked,
        pressure: csv && pressureT.input.checked,
        raw: csv && rawT.input.checked,
        threeD: format === "geojson" && threeDT.input.checked,
        kmlExtrude: kml && extrudeT.input.checked,
      };
      if (custom) {
        for (const input of [from, to]) {
          const time = point(input.valueAsNumber).time;
          options[input.name] = time;
          input.previousElementSibling.textContent = tr(input.name) + " · " + timestamp(time);
          input.setAttribute("aria-valuetext", timestamp(time));
        }
      }
      const start = (options.from ?? point(0)?.time) + seconds;
      const end = (options.to ?? point(last)?.time) - seconds;
      onTrimPreview?.(clipped && Number.isFinite(start) && Number.isFinite(end) ? { start, end } : null);

      let first, final, previous;
      let count = 0;
      let segments = 0;
      for (const index of geometry) {
        const p = points[index];
        if (clipped && (p.time < start || p.time > end || p.quality === "untimed")) continue;
        if (!count || previous + 1 !== index || points[previous].segment !== p.segment
            || points[previous].source !== p.source) segments++;
        previous = index;
        first = Math.min(first ?? Infinity, p.time);
        final = Math.max(final ?? -Infinity, p.time);
        count++;
      }
      submit.disabled = !count;
      souvenirCard.hidden = clipped || !count;
      souvenirBtn.disabled = souvenirCard.hidden;
      preview.replaceChildren(
        element("strong", "", tr("preview")),
        element("span", "", tr("counts", { points: count, segments })),
      );
      if (!count || !timed) {
        preview.append(element("span", "log-lib-meta", tr(count ? "noTime" : "noPoints")));
      } else {
        preview.append(
          element("span", "log-lib-meta", timestamp(first) + "  →  " + timestamp(final)),
        );
      }
    }
    body.addEventListener("input", update);
    update();
  }

  return { renderLogbook, edit, exportRecord, destroy, localize, suspendEdit, invalidateDetection };
}
