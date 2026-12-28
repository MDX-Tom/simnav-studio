// The manager never downloads preview tiles. The small local land outline is
// Natural Earth 1:110m; authoritative tile counts and coverage come from Swift.
const limit = 85.0511287798066;
const wrap = x => ((x + 180) % 360 + 360) % 360 - 180;
const clamp = x => Math.max(-limit, Math.min(limit, x));
let land;

function viewBounds(bounds) {
  const global = bounds.getEast() - bounds.getWest() >= 360;
  return {
    west: global ? -180 : wrap(bounds.getWest()),
    east: global ? 180 : wrap(bounds.getEast()),
    south: clamp(bounds.getSouth()), north: clamp(bounds.getNorth()),
  };
}

function extent(bounds) {
  return [[bounds.south, bounds.west], [bounds.north, bounds.east + (bounds.west > bounds.east ? 360 : 0)]];
}

function midpoint(bounds) {
  return (bounds.west + bounds.east + (bounds.west > bounds.east ? 360 : 0)) / 2;
}

function routePath(route, center) {
  let previous = center;
  return route.map(({ lat, lon }) => {
    previous = lon + 360 * Math.round((previous - lon) / 360);
    return [lat, previous];
  });
}

export function selectionBounds(first, second) {
  const secondLongitude = second.lng + 360 * Math.round((first.lng - second.lng) / 360);
  const west = Math.min(first.lng, secondLongitude);
  const east = Math.max(first.lng, secondLongitude);
  return {
    west: wrap(west),
    east: wrap(east),
    south: clamp(Math.min(first.lat, second.lat)),
    north: clamp(Math.max(first.lat, second.lat)),
  };
}

function tileRings(cells, zoom, center, map) {
  // Group adjacent cells horizontally before constructing a single path.
  const rows = new Map();
  const scale = 2 ** zoom;
  for (const [x, y] of cells) {
    let columns = rows.get(y);
    if (!columns) rows.set(y, columns = []);
    columns.push(x + scale * Math.round(((center + 180) / 360 * scale - x - .5) / scale));
  }
  const rings = [];
  for (const [y, columns] of rows) {
    columns.sort((a, b) => a - b);
    for (let i = 0; i < columns.length;) {
      const start = columns[i++];
      while (i < columns.length && columns[i] === columns[i - 1] + 1) i++;
      const end = columns[i - 1] + 1;
      const corner = (cx, cy) => map.unproject([cx * 256, cy * 256], zoom);
      rings.push([[corner(start, y), corner(end, y), corner(end, y + 1), corner(start, y + 1)]]);
    }
  }
  return rings;
}

export function createOfflineManager(context) {
  const { L, map, state, t, escapeHtml: html, fetchJson, runtime, formatBytes, formatCount } = context;
  const tr = (key, args) => t("atlas." + key, args);
  const text = (key, args) => html(tr(key, args));
  const post = (action, data, signal) => fetchJson("/api/offline-maps/" + action, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), signal,
  });
  const status = () => state.offlineMapStatus || {};
  const running = () => Boolean(status().download_job?.running);
  const modal = document.createElement("div");
  modal.id = "offlineMapModal";
  modal.className = "offline-map-modal hidden";
  let trigger;
  let initializedLanguage;
  let mini;
  let outline;
  let coverage;
  let drawing;
  let drag;
  let starting = false;
  let request;
  let estimateTimer;
  let estimate;
  let requestedRegion;
  let view = "manage";
  let mode = "view";
  let selected;
  let route = [];
  let lastFitKey = "";
  let notice = "";
  const $ = selector => modal.querySelector(selector);
  const form = () => $("#offlineDownloadForm");
  const isOpen = () => modal.isConnected && !modal.classList.contains("hidden");

  function shell() {
    initializedLanguage = context.language();
    modal.innerHTML = `
      <div class="offline-map-backdrop" data-offline-close></div>
      <section class="offline-map-dialog" role="dialog" aria-modal="true" aria-labelledby="atlasTitle">
        <header class="offline-map-head">
          <h2 id="atlasTitle">${html(t("offline.modalTitle"))}</h2>
          <button type="button" class="offline-map-close" data-offline-close aria-label="${html(t("offline.modalClose"))}">×</button>
        </header>
        <div class="offline-map-tabs" role="tablist">
          <button type="button" id="atlasManage" role="tab" aria-controls="offlineMapManagePanel" data-offline-tab="manage">${text("library")}</button>
          <button type="button" id="atlasDownload" role="tab" aria-controls="offlineMapDownloadPanel" data-offline-tab="download">${html(t("offline.tabDownload"))}</button>
        </div>
        <div id="atlasNotice" role="status" hidden></div>
        <div id="offlineDownloadJobArea" hidden></div>
        <div class="offline-map-panels">
          <div id="offlineMapManagePanel" class="offline-map-panel" role="tabpanel" aria-labelledby="atlasManage"></div>
          <div id="offlineMapDownloadPanel" class="offline-map-panel" role="tabpanel" aria-labelledby="atlasDownload"></div>
        </div>
      </section>`;
  }

  function message(value = "", failed = false) {
    notice = value;
    const node = $("#atlasNotice");
    if (!node) return;
    node.hidden = !value;
    node.textContent = value;
    node.classList.toggle("is-error", failed);
  }

  function reason(code) {
    const key = "atlas.error." + code;
    return t(key) === key ? tr("error.network") : t(key);
  }

  function progress(job) {
    const host = $("#offlineDownloadJobArea");
    host.hidden = !job?.running;
    if (!job?.running) { host.replaceChildren(); return; }
    if (!host.childElementCount) {
      host.innerHTML = `<div class="atlas-progress-body">
        <div class="atlas-pair"><strong></strong><span></span></div>
        <progress></progress><small></small></div>
        <button class="atlas-action" type="button" data-offline-action="cancel-download"></button>`;
    }
    const bar = host.querySelector("progress");
    bar.max = Math.max(1, job.total);
    bar.value = job.downloaded;
    host.querySelector("strong").textContent = job.name;
    host.querySelector("span").textContent = formatCount(job.downloaded) + " / " + formatCount(job.total);
    host.querySelector("small").textContent = [
      tr("phase." + job.phase), formatBytes(job.bytes_downloaded), formatBytes(job.bytes_per_second) + "/s",
      job.skipped && tr("reused", { count: job.skipped }),
    ].filter(Boolean).join(" · ");
    const stop = host.querySelector("button");
    stop.disabled = Boolean(job.cancelling);
    stop.textContent = job.cancelling ? tr("pausing") : tr("pause");
    stop.dataset.resourceId = job.id;
  }

  function entry(item, pending) {
    const titled = html(item.label || item.name);
    const zoom = item.source_max_zoom ?? item.max_zoom;
    const parts = [
      pending ? formatCount(item.saved) + " / " + formatCount(item.total) : item.kind === "vector"
        ? tr("vector") : t("offline.kind." + item.kind),
      item.corridor_nm && "±" + item.corridor_nm + " NM",
      Number.isFinite(zoom) && "z" + zoom, item.dem_zoom && "DEM z" + item.dem_zoom,
      formatBytes(item.size_bytes),
    ];
    const id = html(item.id || item.name);
    const button = (action, label, css = "") => `<button type="button" class="atlas-action ${css}"
        data-offline-action="${action}" data-resource-id="${id}">${html(label)}</button>`;
    const selectable = !pending && ["raster", "vector"].includes(item.kind);
    const detail = [
      item.storage_layout === "atlas_v2" ? "OpenFreeMap" : item.format?.toUpperCase(),
      (item.tile_count || item.total) && tr("tiles", { count: formatCount(item.tile_count || item.total) }),
      item.created && new Date(item.created * 1000).toISOString().slice(0, 10),
      item.bounds && context.boundsText(item.bounds),
    ].filter(Boolean).join(" · ");
    return `<article class="atlas-entry${item.active ? " is-selected" : ""}" data-pack-id="${id}">
      <div class="atlas-entry-top">
        <div><strong>${titled}</strong>
          <span>${html(parts.filter(Boolean).join(" · "))}</span></div>
        ${pending ? button("resume", tr("resume")) : item.active && state.baseMap === "offline"
          ? `<b class="atlas-active">${html(t("offline.current"))}</b>`
          : selectable ? button("select", tr("use")) : ""}
      </div>
      <details><summary>${text("details")}</summary>
        <p>${html(detail)}</p>
        <div class="atlas-actions">
          ${selectable && item.bounds ? button("locate", tr("locate")) : ""}
          ${button("delete", t("offline.action.delete"), "danger")}
        </div>
        <div class="atlas-confirm" hidden>
          <span>${text("confirmDelete")}</span>
          ${button("keep", tr("keep"))}${button("remove", t("offline.action.delete"), "danger")}
        </div>
      </details>
    </article>`;
  }

  function library() {
    const data = status();
    const panel = $("#offlineMapManagePanel");
    const items = [...(data.resources || [])].sort((a, b) => Number(b.active) - Number(a.active));
    const pending = (data.partial_packs || []).filter(p => !running() || p.id !== data.download_job.id);
    const bytes = (data.atlas_bytes || 0) + (data.imported_bytes || 0);
    panel.innerHTML = `
      <div class="atlas-toolbar">
        <div><strong>${text("onDevice", { count: items.length })}</strong>
          <small>${text("disk", { size: formatBytes(bytes) })}</small></div>
        <button type="button" class="atlas-action" data-offline-action="import">${html(t("offline.action.import"))}</button>
        <button type="button" class="atlas-action atlas-refresh" data-offline-action="refresh" aria-label="${html(t("offline.action.refresh"))}">↻</button>
      </div>
      ${data.atlas_error ? `<p class="is-error">${text("error.storage")}</p>` : ""}
      ${pending.length ? `<h3>${text("incomplete")}</h3>${pending.map(row => entry(row, true)).join("")}` : ""}
      ${items.length ? items.map(row => entry(row, false)).join("") : pending.length || running() ? "" :
        `<div class="atlas-empty"><p>${text("empty")}</p>
          <button type="button" class="atlas-action primary" data-offline-tab="download">${html(t("offline.tabDownload"))}</button></div>`}
      <small class="atlas-hint">${text("retention")}</small>`;
    for (const button of panel.querySelectorAll('[data-offline-action="resume"]')) button.disabled = running() || starting;
  }

  function boundsFields() {
    return ["west", "south", "east", "north"].map(key => {
      const max = ["west", "east"].includes(key) ? 180 : 85.05113;
      return `<label>${html(t("offline.form." + key))}
        <input type="number" inputmode="decimal" min="-${max}" max="${max}" name="${key}" step="any" />
      </label>`;
    }).join("");
  }

  function download() {
    const panel = $("#offlineMapDownloadPanel");
    const hasRoute = (state.currentRoutePayload?.points?.length || 0) > 1;
    const weather = Boolean(state.calculateOnlineWeather?.points?.length && hasRoute);
    panel.innerHTML = `<form id="offlineDownloadForm" novalidate>
      <div class="atlas-planner">
        <div class="atlas-region">
          <div class="atlas-switch" aria-label="${text("area")}" role="group">
            <button type="button" data-offline-bounds-action="view">${text("view")}</button>
            <button type="button" data-offline-bounds-action="select">${text("draw")}</button>
            <button type="button" data-offline-bounds-action="corridor" id="offlineCorridorBoundsBtn" ${hasRoute ? "" : "disabled"}>${text("corridor")}</button>
          </div>
          <div id="offlineBoundsMap" class="offline-bounds-map" aria-label="${html(t("offline.boundsMap"))}"></div>
          <div id="atlasAreaNote" class="atlas-hint"></div>
          <div id="atlasWidth" hidden>
            <label>${text("width")}
              <select name="corridor_nm">${[10,25,50,100].map(value =>
                `<option value="${value}" ${value === 50 ? "selected" : ""}>±${value} NM</option>`).join("")}</select>
            </label>
          </div>
        </div>
        <div class="atlas-options">
          <label class="atlas-name"><span>${text("name")}</span><input name="name" maxlength="80" autocomplete="off"/></label>
          <div role="group" aria-label="${text("quality")}" class="atlas-switch atlas-presets">
            ${[6,8,10].map((z,i) => `<button type="button" data-preset="${z}">${text(["small","standard","detail"][i])}</button>`).join("")}
          </div>
          <div class="atlas-pair"><span>${text("shared")}</span><b id="atlasVectorZoom"></b></div>
          <label class="atlas-toggle">
            <input type="checkbox" name="cache_dem" id="offlineCorridorCacheDem" />
            <span>${text("terrain")}</span>
          </label>
          <details class="atlas-advanced"><summary>${text("adjust")}</summary>
            <label>${text("vectorLevel")}<select name="source_max_zoom">${zoomOptions(14,8)}</select></label>
            <label id="atlasDEMZoom">${text("demLevel")}<select name="dem_zoom">${zoomOptions(13,8)}</select></label>
            <label class="atlas-toggle"><input type="checkbox" name="tiered" />${text("overview")}</label>
            <div class="atlas-fields">${boundsFields()}</div>
            <button type="button" class="atlas-action" data-offline-bounds-action="global">${text("world")}</button>
            ${weather ? `<label class="atlas-toggle"><input id="offlineCorridorSaveWeather" type="checkbox" name="weather"/>${text("weather")}</label>` : ""}
          </details>
          <div id="offlineDownloadEstimate" role="status"></div>
          <button type="submit" class="atlas-action primary" disabled>${html(t("offline.tabDownload"))}</button>
        </div>
      </div>
      <small class="atlas-hint atlas-credit">${text("limits")}<br />OpenFreeMap · © OpenMapTiles · © OpenStreetMap · Mapzen Terrain · Natural Earth</small>
    </form>`;
    selected = viewBounds(map.getBounds());
    ensureMap();
    chooseRegion(hasRoute ? "corridor" : "view");
  }

  function zoomOptions(max, selectedZoom) {
    return Array.from({ length: max }, (_, i) =>
      `<option value="${i + 1}" ${i + 1 === selectedZoom ? "selected" : ""}>z${i + 1}</option>`).join("");
  }

  function ensureMap() {
    const box = $("#offlineBoundsMap");
    const current = L.map(box, {
      attributionControl: false, zoomControl: true, scrollWheelZoom: false,
      boxZoom: false, minZoom: 0, maxZoom: 14, zoomSnap: 0.25, preferCanvas: true,
    }).setView(map.getCenter(), Math.max(0, map.getZoom() - 2));
    mini = current;
    outline = L.layerGroup().addTo(current);
    coverage = L.layerGroup().addTo(current);
    const labels = L.layerGroup().addTo(current);
    const drawGraticule = () => {
      labels.clearLayers();
      const bounds = current.getBounds();
      const delta = Math.max(0.001, 45 / (2 ** Math.floor(current.getZoom())));
      const center = current.getCenter();
      const color = "#6c93a9";
      const line = { color, opacity: 0.25, weight: 1, interactive: false };
      for (let x = Math.floor(bounds.getWest() / delta) * delta; x <= bounds.getEast(); x += delta) {
        L.polyline([[-limit, x], [limit, x]], line).addTo(labels);
      }
      for (let y = Math.floor(bounds.getSouth() / delta) * delta; y <= Math.min(limit, bounds.getNorth()); y += delta) {
        L.polyline([[y, center.lng - 360], [y, center.lng + 360]], line).addTo(labels);
      }
    };
    current.on("moveend", drawGraticule);
    land ??= fetch(new URL("../vendor/natural-earth/land.json", import.meta.url))
      .then(response => response.json()).catch(() => { land = null; return null; });
    land.then(data => {
      if (!data || mini !== current) return;
      for (const offset of [-360, 0, 360]) {
        L.geoJSON(data, {
          coordsToLatLng: ([x,y]) => L.latLng(clamp(y), x + offset),
          style: { color: "#629084", fillColor: "#80ad99", weight: 0.8, fillOpacity: .36, interactive: false },
        }).addTo(outline);
      }
    });
    box.addEventListener("pointerdown", startDraw, true);
    box.addEventListener("pointermove", continueDraw);
    box.addEventListener("pointerup", finishDraw);
    box.addEventListener("pointercancel", cancelDraw);
    box.addEventListener("lostpointercapture", cancelDraw);
    requestAnimationFrame(() => {
      if (current === mini) { current.invalidateSize(); updateMap(); }
    });
  }

  function chooseRegion(next) {
    mode = next;
    cancelDraw();
    if (mode === "view") selected = viewBounds(map.getBounds());
    if (mode === "global") {
      selected = { west:-180, east:180, south:-limit, north:limit };
      form().elements.source_max_zoom.value = "2";
      form().elements.cache_dem.checked = false;
    }
    route = mode === "corridor" ? (state.currentRoutePayload?.points || []).map(point =>
      ({ lat: Number(point.lat), lon: wrap(Number(point.lon)) })) : [];
    for (const button of modal.querySelectorAll(".atlas-region [data-offline-bounds-action]")) {
      button.setAttribute("aria-pressed", String(button.dataset.offlineBoundsAction === mode));
    }
    $("#atlasWidth").hidden = mode !== "corridor";
    $(".atlas-fields").hidden = mode === "corridor";
    drawing = mode === "select";
    mini.dragging[drawing ? "disable" : "enable"]();
    mini.touchZoom[drawing ? "disable" : "enable"]();
    $("#offlineBoundsMap").classList.toggle("is-selecting", drawing);
    if (drawing) selected = null;
    updateFields();
    updateEstimate();
  }

  function mapPoint(event) {
    const node = $("#offlineBoundsMap");
    const rect = node.getBoundingClientRect();
    return mini.containerPointToLatLng(L.point(
      Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * node.clientWidth,
      Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) * node.clientHeight,
    ));
  }

  function startDraw(event) {
    if (!drawing || !event.isPrimary || event.button !== 0 || event.target.closest(".leaflet-control")) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, origin: mapPoint(event) };
    coverage.clearLayers();
  }

  function continueDraw(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const selectedBounds = selectionBounds(drag.origin, mapPoint(event));
    const bounds = extent(selectedBounds);
    if (!drag.box) drag.box = L.rectangle(bounds, { interactive: false, weight: 2 }).addTo(coverage);
    else drag.box.setBounds(bounds);
  }

  function finishDraw(event) {
    if (!drag || drag.id !== event.pointerId) return;
    const selectedBounds = selectionBounds(drag.origin, mapPoint(event));
    drag = null;
    if (selectedBounds.west === selectedBounds.east || selectedBounds.north === selectedBounds.south) return;
    selected = selectedBounds;
    drawing = false;
    mini.dragging.enable();
    mini.touchZoom.enable();
    $("#offlineBoundsMap").classList.remove("is-selecting");
    updateFields();
    updateEstimate();
  }

  function cancelDraw() {
    if (drag?.box) coverage.removeLayer(drag.box);
    drag = null;
  }

  function updateFields() {
    for (const key of ["west", "south", "east", "north"]) {
      form().elements[key].value = selected ? String(+selected[key].toFixed(6)) : "";
    }
  }

  function updateMap() {
    if (!mini || !form()) return;
    coverage.clearLayers();
    const bounds = estimate?.bounds || (mode !== "corridor" && selected);
    if (bounds) {
      const key = JSON.stringify(bounds);
      const center = midpoint(bounds);
      if (lastFitKey !== key && mini.getSize().x > 0) {
        mini.fitBounds(extent(bounds), { padding: [16,16], animate: false, maxZoom: 12 });
        lastFitKey = key;
      }
      if (estimate?.preview?.length) {
        const rings = tileRings(estimate.preview, estimate.source_max_zoom, center, mini);
        L.polygon(rings, { color: "#2a91c4", fillOpacity: .2, weight: 1, interactive: false }).addTo(coverage);
      }
      if (mode !== "corridor") {
        L.rectangle(extent(bounds), { color: "#2185ac", weight: 2, fill: false, interactive: false }).addTo(coverage);
      }
    }
    if (mode === "corridor" && route.length) {
      const line = routePath(route, bounds ? midpoint(bounds) : route[0].lon);
      const style = { interactive: false, color: "#148a82" };
      L.polyline(line, { ...style, weight: 2.5 }).addTo(coverage);
      for (const pos of [line[0], line.at(-1)]) {
        L.circleMarker(pos, { ...style, radius: 4, fillOpacity: 1, weight: 2 }).addTo(coverage);
      }
      if (!bounds) mini.fitBounds(line, { padding: [16,16], animate: false, maxZoom: 12 });
    }
    const note = $("#atlasAreaNote");
    note.textContent = drawing ? tr("drawHelp") : bounds ? context.boundsText(bounds) : "";
  }

  function payload() {
    const fields = form().elements;
    const vectorZoom = Number(fields.source_max_zoom.value);
    const result = {
      provider: "openfreemap_vector", min_zoom: 0, source_max_zoom: vectorZoom,
      dem_zoom: fields.cache_dem.checked ? Number(fields.dem_zoom.value) : 0,
      base_max_zoom: Math.min(vectorZoom, 2), tiered: fields.tiered.checked,
    };
    if (mode === "corridor") {
      if (route.length < 2) return null;
      result.route = route;
      result.corridor_nm = Number(fields.corridor_nm.value);
    } else {
      if (!selected) return null;
      Object.assign(result, selected);
    }
    return result;
  }

  function invalidateEstimate() {
    clearTimeout(estimateTimer);
    request?.abort();
    request = null;
    estimate = null;
    requestedRegion = null;
  }

  function updateEstimate() {
    invalidateEstimate();
    const fields = form().elements;
    const button = $("button[type=submit]");
    const result = $("#offlineDownloadEstimate");
    const zoom = fields.source_max_zoom.value;
    $("#atlasVectorZoom").textContent = "z" + zoom;
    $("#atlasDEMZoom").hidden = !fields.cache_dem.checked;
    for (const preset of modal.querySelectorAll("[data-preset]")) {
      preset.setAttribute("aria-pressed", String(preset.dataset.preset === zoom));
    }
    fields.name.placeholder = mode === "corridor" ? tr("corridor") + " · z" + zoom : tr("area") + " · z" + zoom;
    button.disabled = true;
    button.textContent = t("offline.tabDownload");
    result.classList.remove("is-error");
    const body = payload();
    result.textContent = body ? tr("estimating") : tr("drawHelp");
    updateMap();
    if (!body) return;
    request = new AbortController();
    const { signal } = request;
    estimateTimer = setTimeout(async () => {
      try {
        const value = await post("estimate", body, signal);
        if (signal.aborted) return;
        estimate = value;
        requestedRegion = body;
        updateMap();
        const metric = (label, count) => `<div class="atlas-pair"><span>${html(label)}</span><b>${html(count)}</b></div>`;
        const breakdown = value.dem_tiles ? metric(tr("terrainShort", { zoom: value.dem_zoom }), formatBytes(value.dem_bytes)) : "";
        result.innerHTML = metric(tr("vectorShort", { zoom }), formatBytes(value.vector_bytes)) + breakdown
          + metric(tr("added"), formatBytes(value.storage_bytes))
          + `<small>${text("reuse", { saved: formatCount(value.reused), total: formatCount(value.total) })}</small>`;
        if (value.allowed) {
          button.disabled = running() || starting;
          button.textContent = value.missing ? tr("download", { size: formatBytes(value.estimated_bytes) }) : tr("reuseOnly");
        } else {
          result.insertAdjacentHTML("beforeend", `<div class="is-error">${html(reason(value.reason))}</div>`);
        }
      } catch (error) {
        if (signal.aborted) return;
        result.textContent = reason(error.message);
        result.classList.add("is-error");
      }
    }, 160);
  }

  function destroyPreview() {
    invalidateEstimate();
    cancelDraw();
    mini?.remove();
    mini = null;
    lastFitKey = "";
    const panel = $("#offlineMapDownloadPanel");
    if (panel) panel.replaceChildren();
  }

  function switchTab(next) {
    view = next;
    $("#offlineMapManagePanel").hidden = next !== "manage";
    $("#offlineMapDownloadPanel").hidden = next !== "download";
    for (const node of modal.querySelectorAll('[role="tab"]')) {
      const chosen = node.dataset.offlineTab === next;
      node.setAttribute("aria-selected", String(chosen));
      node.tabIndex = chosen ? 0 : -1;
    }
    if (view === "download") {
      if (!form()) download();
      else {
        mini.invalidateSize();
        updateEstimate();
      }
    } else {
      invalidateEstimate();
      cancelDraw();
      library();
    }
    $(".offline-map-panels").scrollTop = 0;
  }

  function render({ partial = false } = {}) {
    if (!isOpen()) return;
    if (initializedLanguage !== context.language()) {
      destroyPreview();
      shell();
      switchTab(view);
    }
    progress(status().download_job);
    if (partial) return;
    if (view === "manage") library();
    else if (form()) updateEstimate();
  }

  function open(tab = "manage") {
    if (!modal.isConnected) document.body.appendChild(modal);
    if (!isOpen()) trigger = document.activeElement;
    if (initializedLanguage !== context.language()) shell();
    modal.classList.remove("hidden");
    message();
    switchTab(tab);
    progress(status().download_job);
    $(".offline-map-tabs [aria-selected=true]")?.focus({ preventScroll: true });
    context.refresh().catch(error => message(reason(error.message), true));
  }

  function close() {
    if (!isOpen()) return;
    destroyPreview();
    modal.classList.add("hidden");
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    trigger = null;
    context.poll();
  }

  async function begin(body, weather = false) {
    if (starting || running()) return;
    starting = true;
    message();
    if (form()) $("button[type=submit]").disabled = true;
    try {
      const response = await post("download", body);
      context.setJob(response.download_job);
      if (weather && !context.saveWeather()?.ok) message(tr("weatherUnavailable"), true);
      if (isOpen()) switchTab("manage");
    } finally {
      starting = false;
      if (isOpen() && view === "download") updateEstimate();
    }
  }

  async function action(button) {
    const verb = button.dataset.offlineAction;
    const id = button.dataset.resourceId;
    const row = button.closest(".atlas-entry");
    const data = status();
    if (verb === "delete" || verb === "keep") {
      row.querySelector(".atlas-actions").hidden = verb === "delete";
      row.querySelector(".atlas-confirm").hidden = verb !== "delete";
      row.querySelector(verb === "delete" ? '[data-offline-action="keep"]' : '[data-offline-action="delete"]').focus();
      return;
    }
    message();
    button.disabled = true;
    try {
      if (verb === "import") {
        const result = await runtime.importOfflineMap();
        if (!result?.pending_native) await context.imported(result || {});
      } else if (verb === "refresh") {
        await context.refresh();
      } else if (verb === "cancel-download") {
        const result = await post("cancel", { id });
        if (result.download_job?.running) context.setJob(result.download_job);
        else await context.refresh();
      } else if (verb === "resume") {
        const check = await post("estimate", { resume_id: id });
        if (!check.allowed) throw new Error(check.reason);
        if (isOpen()) await begin({ resume_id: id });
      } else if (verb === "remove") {
        context.apply(await post("delete", { id }));
      } else if (verb === "select" || verb === "locate") {
        const resource = data.resources.find(item => item.id === id);
        if (!resource) return;
        const result = await post("select", { id });
        context.apply(result, true);
        if (verb === "locate") {
          close();
          map.fitBounds(extent(resource.bounds), { padding: [30,30], maxZoom: 14, animate: false });
        } else message(t("offline.selectedResource", { name: resource.name }));
      }
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }

  modal.addEventListener("input", event => {
    if (event.target.closest(".atlas-fields")) {
      const fields = form().elements;
      mode = "select";
      selected = Object.fromEntries(["west", "south", "east", "north"].map(key => [key, fields[key].valueAsNumber]));
      if (!Object.values(selected).every(Number.isFinite)) selected = null;
      updateEstimate();
    }
  });
  modal.addEventListener("change", event => {
    if (event.target.closest("#offlineDownloadForm") && !event.target.closest(".atlas-fields")
        && !["name", "weather"].includes(event.target.name)) updateEstimate();
  });
  modal.addEventListener("click", event => {
    const button = event.target.closest("button,[data-offline-close]");
    if (!button) return;
    if (button.hasAttribute("data-offline-close")) return close();
    if (button.dataset.offlineTab) return switchTab(button.dataset.offlineTab);
    if (button.dataset.offlineBoundsAction) return chooseRegion(button.dataset.offlineBoundsAction);
    if (button.dataset.preset) {
      form().elements.source_max_zoom.value = button.dataset.preset;
      form().elements.dem_zoom.value = String(Math.min(Number(button.dataset.preset), 10));
      return updateEstimate();
    }
    if (button.dataset.offlineAction) action(button).catch(error => message(reason(error.message), true));
  });
  modal.addEventListener("submit", event => {
    event.preventDefault();
    if (!estimate?.allowed || !requestedRegion || view !== "download") return;
    const fields = form().elements;
    const name = fields.name.value.trim() || fields.name.placeholder;
    begin({ ...requestedRegion, name }, fields.weather?.checked).catch(error => message(reason(error.message), true));
  });
  modal.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.target.getAttribute("role") === "tab" && ["ArrowRight","ArrowLeft"].includes(event.key)) {
      event.preventDefault();
      switchTab(view === "manage" ? "download" : "manage");
      $(".offline-map-tabs [aria-selected=true]").focus();
    } else if (event.key === "Tab") {
      const nodes = [...modal.querySelectorAll("button,input,select,summary,[tabindex]")].filter(node =>
        node.tabIndex >= 0 && !node.disabled && node.getClientRects().length);
      const first = nodes[0], last = nodes.at(-1);
      if (event.shiftKey && event.target === first || !event.shiftKey && event.target === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
  });
  return { open, close, render, isOpen,
    finished(job) {
      if (!isOpen()) return;
      if (!notice || job.reason) message(job.reason ? reason(job.reason) : t("offline.downloadEnded"), Boolean(job.reason && job.reason !== "cancelled"));
    },
  };
}
