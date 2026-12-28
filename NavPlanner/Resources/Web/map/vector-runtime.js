const scripts = new Map();
const archives = new Map();
let protocol;
let onlineStyle;

function loadScript(path) {
  if (!scripts.has(path)) {
    scripts.set(path, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL(path, document.baseURI).href;
      script.onload = resolve;
      script.onerror = () => {
        scripts.delete(path);
        script.remove();
        reject(new Error(`Cannot load ${path}`));
      };
      document.head.appendChild(script);
    }));
  }
  return scripts.get(path);
}

async function readArchive(url) {
  await loadScript('vendor/pmtiles/pmtiles.js');
  const archive = new window.pmtiles.PMTiles(url);
  const info = await archive.getMetadata();
  // Legacy archives may omit a catalogue. Filter only known layer sets.
  const names = Array.isArray(info.vector_layers)
    ? new Set(info.vector_layers.map(layer => layer.id)) : null;
  return { archive, names };
}

// Both online variants use the same source. Fetch the style in parallel
// with GL initialization and keep an unmodified copy for subsequent switches.
async function fetchOnlineStyle(url, shouldRetry) {
  // Retry a transient failure once within the existing 16 s cold-start budget.
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response;
    try {
      response = await fetch(url, { signal: controller.signal });
      if (response.ok) return await response.json();
      throw new Error(`Map style: ${response.status}`);
    } catch (error) {
      if (attempt || (response && response.status < 500) || navigator.onLine === false || !shouldRetry()) throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
}

export function loadOnlineStyle(url, shouldRetry = () => true) {
  if (!onlineStyle) {
    // A stalled request must not poison every subsequent selection.
    onlineStyle = fetchOnlineStyle(url, shouldRetry).catch(error => {
      onlineStyle = null;
      throw error;
    });
  }
  return onlineStyle;
}

export async function loadVectorRuntime(resource, url) {
  const renderer = loadScript('vendor/maplibre-gl/maplibre-gl.js');
  if (!url) {
    // SQLite vector tiles need neither the PMTiles reader nor online contours.
    // Allow maplibre-contour to retry on future switches if a prior attempt failed.
    let contours = null;
    if (!resource && !window.mlcontour) {
      contours = loadScript('vendor/maplibre-contour/index.min.js')
        .then(() => {
          if (!window.mlcontour) scripts.delete('vendor/maplibre-contour/index.min.js');
        })
        .catch(() => {
          scripts.delete('vendor/maplibre-contour/index.min.js');
        });
    }
    await Promise.all([renderer, contours]);
    return null;
  }
  if (!archives.has(url)) {
    const pending = readArchive(url);
    archives.set(url, pending);
    pending.catch(() => { if (archives.get(url) === pending) archives.delete(url); });
    if (archives.size > 4) archives.delete(archives.keys().next().value);
  }
  const [, result] = await Promise.all([renderer, archives.get(url)]);
  if (!protocol) {
    protocol = new window.pmtiles.Protocol();
    window.maplibregl.addProtocol('pmtiles', protocol.tile);
  }
  // Metadata and tile ranges must use the same header/directory cache.
  for (const key of protocol.tiles.keys()) {
    if (!archives.has(key)) protocol.tiles.delete(key);
  }
  protocol.add(result.archive);
  return result.names;
}

// Leaflet uses a 256px world at z0, MapLibre a 512px world. Take the actual
// pixel origin (including rounding, inertia and wrap), not a saved drag start.
export function vectorView(map) {
  const zoom = map.getZoom();
  const pane = L.DomUtil.getPosition(map.getPane('mapPane'));
  const pixel = map.getPixelOrigin().subtract(pane).add(map.getSize().divideBy(2));
  const center = map.unproject(pixel, zoom);
  return { pixel, width: map.options.crs.scale(zoom), center: [center.lng, center.lat], zoom: zoom - 1 };
}

export function connectVectorCamera(map, vector, container) {
  const BUTTON_ZOOM_GLIDE_DURATION_MS = 160;
  let drawn;
  let requested;
  let destroyed = false;
  let pendingButtonZoomTarget = null;
  let glide = null;

  function cancelGlide({ fireEnd = false, moveEnd = true } = {}) {
    const active = glide;
    if (!active) {
      pendingButtonZoomTarget = null;
      return;
    }
    if (active.frame) {
      cancelAnimationFrame(active.frame);
      active.frame = 0;
    }
    glide = null;
    pendingButtonZoomTarget = null;
    if (active.finished || !active.zoomStarted) {
      active.finished = true;
      return;
    }
    active.finished = true;
    if (!fireEnd || !map._loaded) {
      return;
    }
    const draggingOrPanning = Boolean(map.dragging?.moving?.() || map._panAnim?._inProgress);
    if (active.stepped) {
      map._move(map.getCenter(), map.getZoom());
    }
    if (moveEnd && active.moveStarted && !draggingOrPanning) {
      map._moveEnd(true);
    } else {
      map.fire('zoomend');
    }
  }

  function stepGlide() {
    if (destroyed || !glide) return;
    const active = glide;
    active.frame = 0;
    const elapsed = Math.max(0, performance.now() - active.startTime);
    const noDelta = Math.abs(active.targetZoom - active.startZoom) < 1e-6
      && active.startCenter.equals(active.targetCenter);
    const t = noDelta ? 1 : Math.min(1, elapsed / active.durationMs);
    if (t >= 1) {
      const finalCenter = active.targetCenter;
      const finalZoom = active.targetZoom;
      active.finished = true;
      glide = null;
      pendingButtonZoomTarget = null;
      map._move(finalCenter, finalZoom);
      if (active.moveStarted && !map.dragging?.moving?.() && !map._panAnim?._inProgress) {
        map._moveEnd(true);
      } else {
        map.fire('zoomend');
      }
      return;
    }
    const eased = 1 - ((1 - t) ** 3);
    const zoom = active.startZoom + (active.targetZoom - active.startZoom) * eased;
    let center = active.targetCenter;
    if (!active.startCenter.equals(active.targetCenter)) {
      const startInv = 2 ** (-active.startZoom);
      const targetInv = 2 ** (-active.targetZoom);
      const invSpan = targetInv - startInv;
      const alpha = Math.abs(invSpan) > 1e-9
        ? (2 ** (-zoom) - startInv) / invSpan
        : eased;
      const startWorld = map.project(active.startCenter, 0);
      const targetWorld = map.project(active.targetCenter, 0);
      center = map.unproject(
        L.point(
          startWorld.x + (targetWorld.x - startWorld.x) * alpha,
          startWorld.y + (targetWorld.y - startWorld.y) * alpha,
        ),
        0,
      );
    }
    active.stepped = true;
    active.frame = requestAnimationFrame(stepGlide);
    map._move(center, zoom, { flyTo: true });
    if ((destroyed || glide !== active) && active.frame) {
      cancelAnimationFrame(active.frame);
      active.frame = 0;
    }
  }

  const baseStop = map._plannerBaseStop || map._stop;
  let wrappedStop = null;
  if (typeof baseStop === 'function') {
    map._plannerBaseStop = baseStop;
    wrappedStop = function () {
      const result = baseStop.call(this);
      cancelGlide({ fireEnd: true, moveEnd: true });
      return result;
    };
    map._stop = wrappedStop;
  }

  function startZoomGlide(targetCenter, targetZoom, options = {}) {
    if (destroyed || !map._loaded) return false;
    const limitedZoom = map._limitZoom(targetZoom);
    const limitedCenter = map._limitCenter(L.latLng(targetCenter), limitedZoom, map.options.maxBounds);
    if (glide) {
      pendingButtonZoomTarget = limitedZoom;
      glide.startZoom = map.getZoom();
      glide.targetZoom = limitedZoom;
      glide.startCenter = map.getCenter();
      glide.targetCenter = limitedCenter;
      glide.startTime = performance.now();
      glide.durationMs = BUTTON_ZOOM_GLIDE_DURATION_MS;
      if (!glide.frame) {
        glide.frame = requestAnimationFrame(stepGlide);
      }
      return true;
    }
    if (typeof baseStop === 'function') {
      baseStop.call(map);
    }
    const startZoom = map.getZoom();
    const startCenter = map.getCenter();
    if (Math.abs(limitedZoom - startZoom) < 1e-6 && startCenter.equals(limitedCenter)) {
      return true;
    }
    const noMoveStart = Boolean(options?.noMoveStart);
    pendingButtonZoomTarget = limitedZoom;
    glide = {
      frame: 0,
      startZoom,
      targetZoom: limitedZoom,
      startCenter,
      targetCenter: limitedCenter,
      startTime: performance.now(),
      durationMs: BUTTON_ZOOM_GLIDE_DURATION_MS,
      zoomStarted: true,
      moveStarted: !noMoveStart,
      stepped: false,
      finished: false,
    };
    map._moveStart(true, noMoveStart);
    if (!destroyed && glide) {
      glide.frame = requestAnimationFrame(stepGlide);
    }
    return true;
  }

  function applyButtonZoom(sign, delta, options) {
    if (!container.classList.contains('is-visible') || options?.animate === false
        || map._animatingZoom || !map._loaded || !map._zoomAnimated) {
      return false;
    }
    const step = delta || (L.Browser.any3d ? map.options.zoomDelta : 1);
    const base = pendingButtonZoomTarget !== null ? pendingButtonZoomTarget : map._zoom;
    const nextZoom = map._limitZoom(base + sign * step);
    if (glide) {
      if (Math.abs(nextZoom - glide.targetZoom) < 1e-6) {
        return true;
      }
      return startZoomGlide(glide.targetCenter, nextZoom, options);
    }
    if (Math.abs(nextZoom - map._zoom) < 1e-6) {
      return true;
    }
    return startZoomGlide(map.getCenter(), nextZoom, options);
  }

  // Leaflet normally uses a CSS-only transition for +/- and double-click:
  // it emits no intermediate move events, so the GL pixels would lag the
  // overlays for 250ms. Use a continuous target-accumulating 160ms glide so
  // rapid +/- taps accumulate cleanly without mid-flight _stop()/zoomend storms.
  const baseTryAnimatedZoom = map._plannerBaseTryAnimatedZoom || map._tryAnimatedZoom;
  let wrappedTryAnimatedZoom = null;
  if (baseTryAnimatedZoom && map._zoomAnimated) {
    map._plannerBaseTryAnimatedZoom = baseTryAnimatedZoom;
    wrappedTryAnimatedZoom = function (center, zoom, options) {
      if (!container.classList.contains('is-visible') || options?.animate === false
          || this._animatingZoom || !this.getBounds().contains(center)
          || Math.abs(zoom - this.getZoom()) > this.options.zoomAnimationThreshold) {
        return baseTryAnimatedZoom.call(this, center, zoom, options);
      }
      return startZoomGlide(center, zoom, options);
    };
    map._tryAnimatedZoom = wrappedTryAnimatedZoom;
  }

  const baseZoomIn = map._plannerBaseZoomIn || map.zoomIn;
  let wrappedZoomIn = null;
  if (typeof baseZoomIn === 'function' && map._zoomAnimated) {
    map._plannerBaseZoomIn = baseZoomIn;
    wrappedZoomIn = function (delta, options) {
      if (applyButtonZoom(1, delta, options)) return this;
      return baseZoomIn.call(this, delta, options);
    };
    map.zoomIn = wrappedZoomIn;
  }

  const baseZoomOut = map._plannerBaseZoomOut || map.zoomOut;
  let wrappedZoomOut = null;
  if (typeof baseZoomOut === 'function' && map._zoomAnimated) {
    map._plannerBaseZoomOut = baseZoomOut;
    wrappedZoomOut = function (delta, options) {
      if (applyButtonZoom(-1, delta, options)) return this;
      return baseZoomOut.call(this, delta, options);
    };
    map.zoomOut = wrappedZoomOut;
  }

  const onMapResetOrUnload = (event) => {
    cancelGlide({ fireEnd: event?.type === 'viewprereset', moveEnd: false });
  };
  map.on('viewprereset unload', onMapResetOrUnload);

  // A jump changes the GL camera immediately, but its pixels arrive on the
  // next render. Carry just the residual between that last *drawn* view and
  // Leaflet. Never apply stale offsets to a hidden container.
  function align(view) {
    if (!container.classList.contains('is-visible') || !drawn) {
      if (container.style.transform) container.style.transform = '';
      return;
    }
    const scale = view.width / drawn.width;
    let dx = drawn.x * view.width - view.pixel.x;
    dx -= Math.round(dx / view.width) * view.width;
    const dy = drawn.y * view.width - view.pixel.y;
    container.style.transform = Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001 && Math.abs(scale - 1) < 1e-8
      ? '' : `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
  }

  const onRender = () => {
    if (destroyed) return;
    const center = window.maplibregl.MercatorCoordinate.fromLngLat(vector.getCenter());
    drawn = { x: center.x, y: center.y, width: 512 * 2 ** vector.getZoom() };
    align(vectorView(map));
  };
  vector.on('render', onRender);

  function sync() {
    if (destroyed) return;
    const view = vectorView(map);
    if (!container.classList.contains('is-visible')) {
      if (container.style.transform) container.style.transform = '';
    } else {
      align(view);
    }
    if (requested && requested.zoom === view.zoom && requested.pixel.equals(view.pixel)) return;
    requested = view;
    vector.jumpTo({ center: view.center, zoom: view.zoom });
  }

  function destroy() {
    if (destroyed) return;
    const finishActiveGlide = Boolean(glide);
    destroyed = true;
    cancelGlide({ fireEnd: finishActiveGlide });
    map.off('viewprereset unload', onMapResetOrUnload);
    try {
      vector.off('render', onRender);
    } catch (_) {
      // Vector instance may already be removed.
    }
    if (wrappedTryAnimatedZoom && map._tryAnimatedZoom === wrappedTryAnimatedZoom) {
      map._tryAnimatedZoom = baseTryAnimatedZoom;
    }
    if (wrappedZoomIn && map.zoomIn === wrappedZoomIn) {
      map.zoomIn = baseZoomIn;
    }
    if (wrappedZoomOut && map.zoomOut === wrappedZoomOut) {
      map.zoomOut = baseZoomOut;
    }
    if (wrappedStop && map._stop === wrappedStop) {
      map._stop = baseStop;
    }
    drawn = null;
    requested = null;
    if (container?.style?.transform) {
      container.style.transform = '';
    }
  }

  // Callable directly (`sync()`) and as `{ sync, destroy }` for full compatibility.
  sync.sync = sync;
  sync.destroy = destroy;
  return sync;
}

// Runs only in the bundled contour worker. Its stock fetch treats every 200,
// including a transparent QUEUED placeholder, as a real elevation tile.
// Hillshade and contours share this same request and decoded-tile cache.
function installTerrainFetch() {
  const fetchTile = self.fetch.bind(self);
  const waitWithAbort = (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Cancelled', 'AbortError'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  self.fetch = async (url, options) => {
    for (let attempt = 0; ; attempt++) {
      if (options?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const response = await fetchTile(url, options);
      const state = response.headers.get('X-Map-Cache');
      if (response.ok && state === 'HIT') return response;
      if (!['QUEUED', 'PENDING', 'MISS'].includes(state) || attempt >= 12) {
        throw new Error(`Elevation tile unavailable: ${state || response.status}`);
      }
      if (state === 'MISS' && attempt >= 3) {
        throw new Error(`Elevation tile unavailable: ${state}`);
      }
      await response.arrayBuffer().catch(() => {});
      const baseWait = state === 'MISS' ? 600 : 350;
      const wait = Math.max(120, Number(response.headers.get('X-Map-Retry-After-Ms')) || baseWait);
      await waitWithAbort(wait, options?.signal);
    }
  };
}

export function createTerrainSource(url, timeoutMs) {
  const contour = window.mlcontour;
  if (!contour || !window.maplibregl) return null;
  const worker = contour.workerUrl;
  const bootstrap = `(${installTerrainFetch.toString()})();\nimportScripts(${JSON.stringify(worker)});`;
  const wrapped = URL.createObjectURL(new Blob([bootstrap], { type: 'text/javascript' }));
  const effectiveTimeoutMs = Math.max(15000, Number(timeoutMs) || 0);
  contour.workerUrl = wrapped;
  try {
    const source = new contour.DemSource({
      url, encoding: 'terrarium', maxzoom: 13, worker: true, cacheSize: 96, timeoutMs: effectiveTimeoutMs,
    });
    source.setupMaplibre(window.maplibregl);
    return source;
  } finally {
    // Keep the singleton worker Blob URL alive because WebKit loads Worker scripts asynchronously.
    contour.workerUrl = worker;
  }
}

const DEFAULT_VECTOR_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

function normalizeVectorLayerSet(vectorLayers) {
  if (!vectorLayers) return null;
  const set = new Set();
  const entries = vectorLayers instanceof Set ? Array.from(vectorLayers) : Array.isArray(vectorLayers) ? vectorLayers : [];
  for (const item of entries) {
    if (typeof item === 'string' && item.trim()) {
      set.add(item.trim());
    } else if (item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim()) {
      set.add(item.id.trim());
    }
  }
  return set.size ? set : null;
}

function detectOfflineVectorSchema(vectorSchema, layerSet) {
  const explicit = String(vectorSchema || '').trim().toLowerCase();
  if (explicit === 'protomaps' || explicit.startsWith('protomaps')) return 'protomaps';
  if (explicit === 'openmaptiles' || explicit === 'omt') return 'openmaptiles';

  if (layerSet && layerSet.size > 0) {
    const protomapsMarkers = ['earth', 'roads', 'boundaries', 'places', 'physical_line', 'physical_point', 'natural'];
    const omtMarkers = ['landcover', 'transportation', 'boundary', 'place', 'aeroway', 'waterway', 'park'];
    let pmScore = 0;
    let omtScore = 0;
    for (const name of protomapsMarkers) {
      if (layerSet.has(name)) pmScore += 1;
    }
    for (const name of omtMarkers) {
      if (layerSet.has(name)) omtScore += 1;
    }
    if (pmScore > omtScore) return 'protomaps';
    if (omtScore > 0) return 'openmaptiles';
  }
  return 'openmaptiles';
}

function resolveOfflineGlyphs(glyphs, includeLabels) {
  if (includeLabels === false || glyphs === false) return null;
  if (typeof glyphs === 'string' && glyphs.includes('{fontstack}') && glyphs.includes('{range}')) {
    return glyphs;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }
  return DEFAULT_VECTOR_GLYPHS;
}

function buildProtomapsV4Layers(source, palette, includeLabels) {
  const layers = [
    {
      id: 'offline-pm-background',
      type: 'background',
      paint: { 'background-color': palette.water },
    },
    {
      id: 'offline-pm-earth',
      type: 'fill',
      source,
      'source-layer': 'earth',
      paint: { 'fill-color': palette.land },
    },
    {
      id: 'offline-pm-natural',
      type: 'fill',
      source,
      'source-layer': 'natural',
      paint: { 'fill-color': palette.green, 'fill-opacity': palette.greenOpacity },
    },
    {
      id: 'offline-pm-landuse',
      type: 'fill',
      source,
      'source-layer': 'landuse',
      filter: ['!', ['in', ['get', 'kind'], ['literal', ['aerodrome', 'runway', 'taxiway', 'apron']]]],
      paint: { 'fill-color': palette.landuse, 'fill-opacity': palette.landuseOpacity },
    },
    {
      id: 'offline-pm-landuse-park',
      type: 'fill',
      source,
      'source-layer': 'landuse',
      filter: ['in', ['get', 'kind'], ['literal', ['park', 'forest', 'nature_reserve', 'national_park', 'wood', 'grass', 'meadow']]],
      paint: { 'fill-color': palette.park, 'fill-opacity': palette.parkOpacity },
    },
    {
      id: 'offline-pm-aerodrome',
      type: 'fill',
      source,
      'source-layer': 'landuse',
      minzoom: 7,
      filter: ['in', ['get', 'kind'], ['literal', ['aerodrome', 'apron']]],
      paint: { 'fill-color': palette.apron, 'fill-opacity': palette.apronOpacity },
    },
    {
      id: 'offline-pm-water',
      type: 'fill',
      source,
      'source-layer': 'water',
      paint: { 'fill-color': palette.water, 'fill-opacity': 0.96 },
    },
    {
      id: 'offline-pm-waterway',
      type: 'line',
      source,
      'source-layer': 'water',
      minzoom: 5,
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: {
        'line-color': palette.waterway,
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.4, 10, 0.9, 14, 1.5],
      },
    },
    {
      id: 'offline-pm-runway-fill',
      type: 'fill',
      source,
      'source-layer': 'landuse',
      minzoom: 8,
      filter: ['in', ['get', 'kind'], ['literal', ['runway', 'taxiway']]],
      paint: { 'fill-color': palette.runway, 'fill-opacity': 0.88 },
    },
    {
      id: 'offline-pm-roads-minor',
      type: 'line',
      source,
      'source-layer': 'roads',
      minzoom: 8,
      filter: ['in', ['get', 'kind'], ['literal', ['medium_road', 'minor_road']]],
      paint: {
        'line-color': palette.roadMinor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.35, 12, 0.85, 15, 1.6],
      },
    },
    {
      id: 'offline-pm-roads-major',
      type: 'line',
      source,
      'source-layer': 'roads',
      minzoom: 5,
      filter: ['in', ['get', 'kind'], ['literal', ['highway', 'major_road']]],
      paint: {
        'line-color': palette.roadMajor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.3, 10, 0.95, 14, 2.0],
      },
    },
    {
      id: 'offline-pm-aeroway-roads',
      type: 'line',
      source,
      'source-layer': 'roads',
      minzoom: 7,
      filter: ['any', ['==', ['get', 'kind'], 'aeroway'], ['in', ['get', 'kind_detail'], ['literal', ['runway', 'taxiway']]]],
      paint: {
        'line-color': palette.runway,
        'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1.3, 12, 3.4, 14, 5.2],
      },
    },
    {
      id: 'offline-pm-boundaries-region',
      type: 'line',
      source,
      'source-layer': 'boundaries',
      minzoom: 4,
      filter: ['!=', ['get', 'kind'], 'country'],
      paint: {
        'line-color': palette.boundaryRegion,
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.45, 9, 0.9],
        'line-dasharray': [3, 2],
      },
    },
    {
      id: 'offline-pm-boundaries-country',
      type: 'line',
      source,
      'source-layer': 'boundaries',
      minzoom: 2,
      filter: ['==', ['get', 'kind'], 'country'],
      paint: {
        'line-color': palette.boundaryCountry,
        'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.65, 8, 1.25, 12, 1.8],
      },
    },
  ];

  if (includeLabels) {
    layers.push(
      {
        id: 'offline-pm-places-city',
        type: 'symbol',
        source,
        'source-layer': 'places',
        minzoom: 4,
        filter: ['in', ['get', 'kind'], ['literal', ['locality', 'macrohood', 'neighbourhood']]],
        layout: {
          'text-field': ['coalesce', ['get', 'name'], ['get', 'name:en']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 4, 9.5, 8, 11.5, 12, 13],
          'text-max-width': 8,
        },
        paint: {
          'text-color': palette.labelCity,
          'text-halo-color': palette.labelHalo,
          'text-halo-width': 1.25,
        },
      },
      {
        id: 'offline-pm-places-country',
        type: 'symbol',
        source,
        'source-layer': 'places',
        minzoom: 2,
        maxzoom: 8,
        filter: ['in', ['get', 'kind'], ['literal', ['country', 'region']]],
        layout: {
          'text-field': ['coalesce', ['get', 'name'], ['get', 'name:en']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 2, 10, 6, 12.5],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.08,
        },
        paint: {
          'text-color': palette.labelCountry,
          'text-halo-color': palette.labelHalo,
          'text-halo-width': 1.35,
        },
      },
    );
  }

  return layers;
}

function buildOpenMapTilesLayers(source, palette, includeLabels) {
  const layers = [
    {
      id: 'offline-background',
      type: 'background',
      paint: { 'background-color': palette.land },
    },
    {
      id: 'offline-landcover',
      type: 'fill',
      source,
      'source-layer': 'landcover',
      paint: { 'fill-color': palette.green, 'fill-opacity': palette.greenOpacity },
    },
    {
      id: 'offline-landuse',
      type: 'fill',
      source,
      'source-layer': 'landuse',
      paint: { 'fill-color': palette.landuse, 'fill-opacity': palette.landuseOpacity },
    },
    {
      id: 'offline-park',
      type: 'fill',
      source,
      'source-layer': 'park',
      paint: { 'fill-color': palette.park, 'fill-opacity': palette.parkOpacity },
    },
    {
      id: 'offline-water',
      type: 'fill',
      source,
      'source-layer': 'water',
      paint: { 'fill-color': palette.water, 'fill-opacity': 0.94 },
    },
    {
      id: 'offline-waterway',
      type: 'line',
      source,
      'source-layer': 'waterway',
      minzoom: 4,
      paint: {
        'line-color': palette.waterway,
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.35, 10, 0.85, 14, 1.4],
      },
    },
    {
      id: 'offline-aeroway-area',
      type: 'fill',
      source,
      'source-layer': 'aeroway',
      minzoom: 8,
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': palette.apron, 'fill-opacity': palette.apronOpacity },
    },
    {
      id: 'offline-roads-minor',
      type: 'line',
      source,
      'source-layer': 'transportation',
      minzoom: 9,
      filter: ['match', ['get', 'class'], ['minor', 'service', 'track'], true, false],
      paint: {
        'line-color': palette.roadMinor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.35, 13, 0.9],
      },
    },
    {
      id: 'offline-roads',
      type: 'line',
      source,
      'source-layer': 'transportation',
      minzoom: 5,
      filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false],
      paint: {
        'line-color': palette.roadMajor,
        'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.28, 10, 0.9, 14, 1.9],
      },
    },
    {
      id: 'offline-boundary-region',
      type: 'line',
      source,
      'source-layer': 'boundary',
      minzoom: 4,
      filter: ['>', ['coalesce', ['get', 'admin_level'], 4], 2],
      paint: {
        'line-color': palette.boundaryRegion,
        'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.45, 9, 0.95],
        'line-dasharray': [3, 2],
      },
    },
    {
      id: 'offline-boundary',
      type: 'line',
      source,
      'source-layer': 'boundary',
      minzoom: 2,
      filter: ['<=', ['coalesce', ['get', 'admin_level'], 2], 2],
      paint: {
        'line-color': palette.boundaryCountry,
        'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.6, 8, 1.2, 12, 1.7],
      },
    },
    {
      id: 'offline-aeroway',
      type: 'line',
      source,
      'source-layer': 'aeroway',
      minzoom: 7,
      paint: {
        'line-color': palette.runway,
        'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1.25, 12, 3.3, 14, 5.2],
      },
    },
  ];

  if (includeLabels) {
    layers.push(
      {
        id: 'offline-place-city',
        type: 'symbol',
        source,
        'source-layer': 'place',
        minzoom: 4,
        filter: ['match', ['get', 'class'], ['city', 'town', 'capital'], true, false],
        layout: {
          'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name'], ['get', 'name:en']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 4, 9.5, 8, 11.5, 12, 13],
          'text-max-width': 8,
        },
        paint: {
          'text-color': palette.labelCity,
          'text-halo-color': palette.labelHalo,
          'text-halo-width': 1.25,
        },
      },
      {
        id: 'offline-place-country',
        type: 'symbol',
        source,
        'source-layer': 'place',
        minzoom: 2,
        maxzoom: 8,
        filter: ['match', ['get', 'class'], ['country', 'state'], true, false],
        layout: {
          'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name'], ['get', 'name:en']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 2, 10, 6, 12.5],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.08,
        },
        paint: {
          'text-color': palette.labelCountry,
          'text-halo-color': palette.labelHalo,
          'text-halo-width': 1.35,
        },
      },
    );
  }

  return layers;
}

export function buildOfflineVectorStyle(options = {}) {
  const {
    sourceName = 'offline-vector',
    tileSource = {},
    vectorLayers = null,
    vectorSchema = 'unknown',
    darkMode = false,
    mode = 'aero',
    glyphs,
    includeLabels,
    localFontStack = false,
  } = options || {};

  const layerSet = normalizeVectorLayerSet(vectorLayers);
  const schema = detectOfflineVectorSchema(vectorSchema, layerSet);
  const terrainMode = mode === 'terrain';
  const resolvedGlyphs = resolveOfflineGlyphs(glyphs, includeLabels);
  const renderLabels = Boolean(resolvedGlyphs) || (includeLabels !== false && localFontStack);

  const palette = darkMode
    ? {
      water: '#0f1a2a',
      waterway: '#18304a',
      land: terrainMode ? '#202b2d' : '#162231',
      green: terrainMode ? '#24372f' : '#1a2c2d',
      greenOpacity: 0.42,
      landuse: terrainMode ? '#273635' : '#1c2a3c',
      landuseOpacity: 0.36,
      park: '#1b312f',
      parkOpacity: 0.44,
      apron: '#24364d',
      apronOpacity: 0.56,
      runway: '#334862',
      roadMajor: 'rgba(118, 142, 172, 0.30)',
      roadMinor: 'rgba(86, 106, 132, 0.20)',
      boundaryCountry: 'rgba(148, 176, 208, 0.38)',
      boundaryRegion: 'rgba(116, 142, 172, 0.22)',
      labelCity: '#cbd5e1',
      labelCountry: 'rgba(203, 213, 225, 0.84)',
      labelHalo: terrainMode ? 'rgba(20, 28, 30, 0.94)' : 'rgba(15, 26, 42, 0.90)',
    }
    : {
      water: terrainMode ? '#a7bdc7' : '#9fc2d0',
      waterway: terrainMode ? '#89aebc' : '#85b3c5',
      land: terrainMode ? '#e7e2d4' : '#e7eee8',
      green: terrainMode ? '#c4cfb0' : '#cfe0bd',
      greenOpacity: 0.36,
      landuse: terrainMode ? '#d1d9bf' : '#d6e2c6',
      landuseOpacity: 0.26,
      park: '#b8d7a3',
      parkOpacity: 0.34,
      apron: '#cfd8df',
      apronOpacity: 0.62,
      runway: '#24384a',
      roadMajor: 'rgba(158, 122, 76, 0.34)',
      roadMinor: 'rgba(148, 128, 102, 0.22)',
      boundaryCountry: 'rgba(54, 68, 78, 0.46)',
      boundaryRegion: 'rgba(82, 97, 109, 0.28)',
      labelCity: '#1c2f42',
      labelCountry: 'rgba(30, 48, 66, 0.80)',
      labelHalo: 'rgba(244, 248, 244, 0.90)',
    };

  const rawLayers = schema === 'protomaps'
    ? buildProtomapsV4Layers(sourceName, palette, renderLabels)
    : buildOpenMapTilesLayers(sourceName, palette, renderLabels);

  const layers = rawLayers.filter((layer) => !layer.source || !layerSet || layerSet.has(layer['source-layer']));
  if (!resolvedGlyphs && renderLabels) {
    // MapLibre GL JS 5.11+ shapes labels locally when a style omits `glyphs`.
    // Use a platform stack rather than Open Sans/Noto font identifiers that
    // are meaningful only to remote glyph servers.
    for (const layer of layers) {
      if (layer.type !== 'symbol' || !layer.layout?.['text-field']) continue;
      layer.layout = { ...layer.layout, 'text-font': ['sans-serif'] };
    }
  }
  const hasSymbolLabels = layers.some((layer) => layer.type === 'symbol' && layer.layout?.['text-field']);

  const style = {
    version: 8,
    metadata: {
      simnavSchema: schema,
      simnavDarkMode: Boolean(darkMode),
      simnavOfflineMode: terrainMode ? 'terrain' : 'aero',
    },
    sources: {
      [sourceName]: {
        type: 'vector',
        ...tileSource,
      },
    },
    layers,
  };

  if (hasSymbolLabels && resolvedGlyphs) {
    style.glyphs = resolvedGlyphs;
  }

  return style;
}

const AERO_SUPPRESSED_SOURCE_LAYERS = new Set([
  'transportation',
  'transportation_name',
  'building',
  'poi',
  'park',
  'landuse',
  'aerodrome_label',
  'housenumber',
]);

const AERO_SUPPRESSED_LAYER_IDS = new Set([
  'landcover_wood',
  'landcover_grass',
  'landcover_wetland',
  'landcover_sand',
  'waterway_tunnel',
  'waterway_other',
  'waterway_line_label',
  'airport',
  'label_other',
  'label_village',
  'label_town',
  'building',
  'building-3d',
  'park',
  'park_outline',
  'poi_r20',
  'poi_r7',
  'poi_r1',
  'poi_transit',
  'road_one_way_arrow',
  'road_one_way_arrow_opposite',
  'road_shield_us',
  'highway-shield-non-us',
  'highway-shield-us-interstate',
  'highway-name-path',
  'highway-name-minor',
  'highway-name-major',
  'road_area_pattern',
]);

const TOPO_HIDDEN_LABEL_TOKENS = [
  'poi',
  'transit',
  'road',
  'highway',
  'shield',
  'building',
  'housenumber',
  'path',
  'airport',
];

const CONCISE_SINGLE_LINE_NAME = [
  'coalesce',
  ['get', 'name:latin'],
  ['get', 'name_en'],
  ['get', 'name'],
];

function shouldHideTopoVectorLabel(layerId) {
  const id = String(layerId || '').toLowerCase();
  return TOPO_HIDDEN_LABEL_TOKENS.some((token) => id.includes(token));
}

function isMajorTopoVectorLabel(layerId) {
  const id = String(layerId || '').toLowerCase();
  return id.includes('country')
    || id.includes('state')
    || id.includes('city')
    || id.includes('capital')
    || id.includes('place');
}

function isLegacyFilterOperator(op, key) {
  if (typeof key !== 'string') return false;
  return op === '==' || op === '!=' || op === '<' || op === '<=' || op === '>' || op === '>='
    || op === 'in' || op === '!in';
}

function legacyKeyExpression(key) {
  if (key === '$type') return ['geometry-type'];
  if (key === '$id') return ['id'];
  return ['get', key];
}

// Convert legacy MapLibre filter nodes to modern expression syntax before
// combining with expression filters (MapLibre rejects mixed filter trees).
function toExpressionFilter(filter) {
  if (!Array.isArray(filter) || !filter.length) return null;
  const [op, ...rest] = filter;
  if (op === 'all' || op === 'any') {
    const kids = rest.map(toExpressionFilter).filter(Boolean);
    return kids.length ? [op, ...kids] : null;
  }
  if (op === 'none') {
    const kids = rest.map(toExpressionFilter).filter(Boolean);
    return kids.length ? ['!', ['any', ...kids]] : null;
  }
  if (op === '!has' && typeof rest[0] === 'string') {
    return ['!', ['has', rest[0]]];
  }
  if (op === 'has' && typeof rest[0] === 'string') {
    return ['has', rest[0]];
  }
  if (isLegacyFilterOperator(op, rest[0])) {
    const keyExpr = legacyKeyExpression(rest[0]);
    if (op === 'in') {
      return ['in', keyExpr, ['literal', rest.slice(1)]];
    }
    if (op === '!in') {
      return ['!', ['in', keyExpr, ['literal', rest.slice(1)]]];
    }
    if (op === '<' || op === '<=' || op === '>' || op === '>=') {
      return ['all', ['has', rest[0]], [op, keyExpr, rest[1]]];
    }
    return [op, keyExpr, rest[1]];
  }
  return filter;
}

function combineExpressionFilter(existingFilter, extraClause) {
  const normalized = toExpressionFilter(existingFilter);
  if (!normalized) return extraClause;
  if (Array.isArray(normalized) && normalized[0] === 'all') {
    return ['all', ...normalized.slice(1), extraClause];
  }
  return ['all', normalized, extraClause];
}

export function getVectorTerrainPaintSpec(mode = 'vector', darkMode = false) {
  const isAero = mode === 'aero';
  const dark = Boolean(darkMode);

  if (isAero) {
    return {
      hillshade: {
        paint: dark
          ? {
            'hillshade-illumination-direction': 315,
            'hillshade-exaggeration': 0.22,
            'hillshade-accent-color': '#1B3044',
            'hillshade-highlight-color': 'rgba(148, 190, 224, 0.14)',
            'hillshade-shadow-color': 'rgba(3, 8, 16, 0.56)',
          }
          : {
            'hillshade-illumination-direction': 315,
            'hillshade-exaggeration': 0.18,
            'hillshade-accent-color': '#B9B0A2',
            'hillshade-highlight-color': 'rgba(255, 253, 247, 0.42)',
            'hillshade-shadow-color': 'rgba(104, 96, 86, 0.22)',
          },
      },
      contourLines: {
        minzoom: 5,
        paint: {
          'line-color': [
            'match',
            ['get', 'level'],
            1,
            dark ? '#3A5570' : '#B09A7E',
            dark ? '#273D52' : '#C9B9A3',
          ],
          'line-width': [
            'interpolate', ['linear'], ['zoom'],
            6, ['match', ['get', 'level'], 1, 0.55, 0.3],
            10, ['match', ['get', 'level'], 1, 0.85, 0.45],
            14, ['match', ['get', 'level'], 1, 1.05, 0.55],
          ],
          'line-opacity': dark
            ? ['interpolate', ['linear'], ['zoom'], 5, 0, 6, 0.20, 8, 0.32, 12, 0.46]
            : ['interpolate', ['linear'], ['zoom'], 5, 0, 6, 0.22, 8, 0.36, 11, 0.48, 14, 0.56],
        },
      },
      contourLabels: {
        minzoom: 9,
        filter: ['>', ['get', 'level'], 0],
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 420,
          'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ' m'],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 9, 8.5, 13, 9.5],
          'text-padding': 6,
        },
        paint: dark
          ? {
            'text-color': 'rgba(148, 178, 204, 0.65)',
            'text-halo-color': 'rgba(18, 29, 43, 0.90)',
            'text-halo-width': 1.4,
            'text-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0, 9.5, 0.48, 12, 0.62],
          }
          : {
            'text-color': 'rgba(130, 108, 82, 0.76)',
            'text-halo-color': 'rgba(243, 241, 234, 0.92)',
            'text-halo-width': 1.4,
            'text-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0, 9.5, 0.48, 12, 0.62],
          },
      },
    };
  }

  return {
    hillshade: {
      paint: dark
        ? {
          'hillshade-illumination-direction': 315,
          'hillshade-exaggeration': 0.26,
          'hillshade-accent-color': '#1e3448',
          'hillshade-highlight-color': 'rgba(148, 190, 224, 0.16)',
          'hillshade-shadow-color': 'rgba(3, 8, 16, 0.58)',
        }
        : {
          'hillshade-illumination-direction': 315,
          'hillshade-exaggeration': 0.34,
          'hillshade-accent-color': '#8fa680',
          'hillshade-highlight-color': 'rgba(255, 255, 238, 0.78)',
          'hillshade-shadow-color': 'rgba(64, 54, 45, 0.44)',
        },
    },
    contourLines: {
      minzoom: 5,
      paint: {
        'line-color': [
          'match',
          ['get', 'level'],
          1,
          dark ? 'rgba(130, 174, 206, 0.38)' : 'rgba(116, 86, 52, 0.52)',
          dark ? 'rgba(110, 152, 186, 0.20)' : 'rgba(116, 86, 52, 0.28)',
        ],
        'line-width': ['match', ['get', 'level'], 1, 0.9, 0.42],
        'line-opacity': dark
          ? ['interpolate', ['linear'], ['zoom'], 5, 0.24, 8, 0.38, 12, 0.60]
          : ['interpolate', ['linear'], ['zoom'], 5, 0.28, 8, 0.42, 12, 0.68],
      },
    },
    contourLabels: {
      minzoom: 7,
      filter: ['>', ['get', 'level'], 0],
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 360,
        'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ' m'],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 9, 9, 13, 10],
        'text-padding': 3,
      },
      paint: dark
        ? {
          'text-color': 'rgba(182, 206, 228, 0.72)',
          'text-halo-color': 'rgba(11, 20, 32, 0.88)',
          'text-halo-width': 1.2,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.18, 10, 0.28, 13, 0.34],
        }
        : {
          'text-color': 'rgba(90, 67, 44, 0.78)',
          'text-halo-color': 'rgba(250, 248, 235, 0.88)',
          'text-halo-width': 1.2,
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.18, 10, 0.28, 13, 0.34],
        },
    },
  };
}

function styleAeroOnlineLayer(layer, dark) {
  const id = String(layer.id || '');
  const idLower = id.toLowerCase();
  const sourceLayer = String(layer['source-layer'] || '').toLowerCase();
  layer.paint = layer.paint || {};
  layer.layout = layer.layout || {};

  if (AERO_SUPPRESSED_SOURCE_LAYERS.has(sourceLayer) || AERO_SUPPRESSED_LAYER_IDS.has(id)) {
    layer.layout.visibility = 'none';
    return;
  }

  if (layer.type === 'background') {
    layer.paint['background-color'] = dark ? '#121D2B' : '#F3F1EA';
    return;
  }

  if (layer.type === 'raster') {
    if (idLower.includes('natural_earth') || idLower.includes('ne2_shaded')) {
      layer.maxzoom = 7;
      if (dark) {
        layer.paint['raster-opacity'] = ['interpolate', ['linear'], ['zoom'], 0, 0.14, 5, 0.12, 7, 0];
        layer.paint['raster-saturation'] = -0.75;
        layer.paint['raster-contrast'] = 0;
        layer.paint['raster-brightness-min'] = 0.04;
        layer.paint['raster-brightness-max'] = 0.30;
      } else {
        layer.paint['raster-opacity'] = ['interpolate', ['linear'], ['zoom'], 0, 0.22, 5, 0.15, 7, 0];
        layer.paint['raster-saturation'] = -0.78;
        layer.paint['raster-contrast'] = -0.06;
        layer.paint['raster-brightness-min'] = 0.42;
        layer.paint['raster-brightness-max'] = 0.99;
      }
    }
    return;
  }

  if (id === 'landcover_ice' || (layer.type === 'fill' && sourceLayer === 'landcover' && (idLower.includes('ice') || idLower.includes('glacier')))) {
    delete layer.paint['fill-pattern'];
    delete layer.paint['fill-outline-color'];
    layer.paint['fill-color'] = dark ? '#1B2B3C' : '#E9F0F3';
    layer.paint['fill-opacity'] = dark ? 0.40 : 0.55;
    return;
  }

  if (id === 'waterway_river' || (layer.type === 'line' && (sourceLayer === 'waterway' || idLower.includes('waterway') || idLower.includes('river')))) {
    layer.minzoom = 7;
    layer.paint['line-color'] = dark ? '#16304B' : '#BDD3E2';
    layer.paint['line-opacity'] = dark
      ? ['interpolate', ['linear'], ['zoom'], 7, 0.52, 11, 0.72]
      : ['interpolate', ['linear'], ['zoom'], 7, 0.45, 11, 0.72];
    layer.paint['line-width'] = ['interpolate', ['linear'], ['zoom'], 7, 0.5, 11, 1.1, 15, 2.2];
    return;
  }

  if (id === 'water' || (layer.type === 'fill' && (sourceLayer === 'water' || idLower.includes('ocean') || (idLower.includes('water') && !idLower.includes('waterway') && sourceLayer !== 'waterway')))) {
    // Full opacity with no outline color prevents OpenMapTiles ocean-grid seams
    // and cleanly masks terrain relief layers inserted below water.
    delete layer.paint['fill-outline-color'];
    layer.paint['fill-color'] = dark ? '#0B1522' : '#D3E2EC';
    layer.paint['fill-opacity'] = 1.0;
    layer.paint['fill-antialias'] = true;
    return;
  }

  if (id === 'aeroway_fill' || (layer.type === 'fill' && (sourceLayer === 'aeroway' || idLower.includes('aeroway') || idLower.includes('aerodrome') || idLower.includes('apron') || idLower.includes('runway')))) {
    layer.minzoom = 9;
    delete layer.paint['fill-outline-color'];
    layer.paint['fill-color'] = dark ? '#1B2A3C' : '#E2E6EA';
    layer.paint['fill-opacity'] = dark ? 0.72 : 0.85;
    return;
  }

  if (id === 'aeroway_taxiway' || (layer.type === 'line' && sourceLayer === 'aeroway' && idLower.includes('taxiway'))) {
    layer.minzoom = 11;
    layer.paint['line-color'] = dark ? '#2C4057' : '#BCC6D0';
    layer.paint['line-opacity'] = 0.92;
    layer.paint['line-width'] = ['interpolate', ['exponential', 1.2], ['zoom'], 11, 0.6, 15, 2.2, 18, 5.0];
    return;
  }

  if (id === 'aeroway_runway' || (layer.type === 'line' && (sourceLayer === 'aeroway' || idLower.includes('aeroway') || idLower.includes('runway')))) {
    layer.minzoom = 9;
    layer.paint['line-color'] = dark ? '#3D5674' : '#8C9AA8';
    layer.paint['line-opacity'] = 0.96;
    layer.paint['line-width'] = ['interpolate', ['exponential', 1.2], ['zoom'], 9, 1.4, 12, 3.8, 16, 10];
    return;
  }

  if (id === 'boundary_3') {
    layer.minzoom = 5;
    layer.paint['line-color'] = dark ? 'rgba(116, 144, 176, 0.20)' : 'rgba(157, 170, 182, 0.42)';
    layer.paint['line-dasharray'] = [2, 2.5];
    layer.paint['line-width'] = ['interpolate', ['linear'], ['zoom'], 5, 0.45, 9, 0.75];
    layer.paint['line-opacity'] = 1;
    return;
  }

  if (id === 'boundary_2') {
    layer.paint['line-color'] = dark ? 'rgba(140, 168, 198, 0.40)' : '#9DAAB6';
    layer.paint['line-width'] = ['interpolate', ['linear'], ['zoom'], 2, 0.65, 6, 0.95, 11, 1.35];
    layer.paint['line-opacity'] = ['interpolate', ['linear'], ['zoom'], 2, 0.55, 6, 0.72, 12, 0.50];
    return;
  }

  if (id === 'boundary_disputed' || (layer.type === 'line' && sourceLayer === 'boundary')) {
    layer.paint['line-color'] = dark ? 'rgba(140, 168, 198, 0.30)' : '#A5B1BC';
    layer.paint['line-dasharray'] = [3, 2.5];
    layer.paint['line-opacity'] = 0.65;
    layer.paint['line-width'] = ['interpolate', ['linear'], ['zoom'], 2, 0.6, 6, 0.9, 11, 1.2];
    return;
  }

  if (id === 'water_name_point_label' || id === 'water_name_line_label') {
    layer.maxzoom = 8.5;
    layer.layout['text-field'] = CONCISE_SINGLE_LINE_NAME;
    layer.layout['text-font'] = ['Noto Sans Italic'];
    layer.layout['text-size'] = ['interpolate', ['linear'], ['zoom'], 2, 9.5, 6, 11, 8, 12];
    layer.paint['text-color'] = dark ? '#5D82A4' : '#7B9CB3';
    layer.paint['text-halo-color'] = dark ? 'rgba(11, 21, 34, 0.85)' : 'rgba(211, 226, 236, 0.82)';
    layer.paint['text-halo-width'] = 1.2;
    layer.paint['text-opacity'] = ['interpolate', ['linear'], ['zoom'], 2, 0.68, 6, 0.46, 8.5, 0];
    return;
  }

  if (id === 'label_city' || id === 'label_city_capital') {
    const isCapital = id === 'label_city_capital';
    layer.minzoom = isCapital ? 3 : 4;
    if (isCapital) {
      layer.maxzoom = 11;
    } else {
      if (typeof layer.maxzoom === 'number' && layer.maxzoom <= 4) {
        delete layer.maxzoom;
      }
      layer.filter = combineExpressionFilter(
        layer.filter,
        ['<=', ['coalesce', ['get', 'rank'], 10], 6],
      );
    }
    // Strip dot icons so place symbols never mimic aviation waypoints.
    layer.layout['icon-image'] = '';
    delete layer.layout['icon-size'];
    delete layer.layout['text-variable-anchor'];
    delete layer.layout['text-radial-offset'];
    layer.layout['text-anchor'] = 'center';
    layer.layout['text-offset'] = [0, 0];
    layer.layout['text-field'] = CONCISE_SINGLE_LINE_NAME;
    layer.layout['text-font'] = ['Noto Sans Regular'];
    layer.layout['text-padding'] = isCapital ? 16 : 14;
    layer.layout['text-size'] = isCapital
      ? ['interpolate', ['linear'], ['zoom'], 3, 9.5, 7, 11, 11, 11.5]
      : ['interpolate', ['linear'], ['zoom'], 4, 9, 8, 10.5, 12, 11.5];
    layer.paint['text-color'] = dark
      ? (isCapital ? '#9BB2C8' : '#839AB0')
      : (isCapital ? '#667584' : '#778694');
    layer.paint['text-halo-color'] = dark ? 'rgba(18, 29, 43, 0.90)' : 'rgba(243, 241, 234, 0.92)';
    layer.paint['text-halo-width'] = 1.3;
    layer.paint['text-opacity'] = ['interpolate', ['linear'], ['zoom'], 3, 0.72, 7, 0.50, 10, 0.28, 12, 0.14];
    return;
  }

  if (id === 'label_state') {
    layer.minzoom = 5;
    layer.maxzoom = 8.5;
    layer.layout['text-field'] = CONCISE_SINGLE_LINE_NAME;
    layer.layout['text-font'] = ['Noto Sans Regular'];
    layer.layout['text-transform'] = 'uppercase';
    layer.layout['text-letter-spacing'] = 0.12;
    layer.layout['text-size'] = ['interpolate', ['linear'], ['zoom'], 5, 8.5, 8, 10.5];
    layer.paint['text-color'] = dark ? '#7890A8' : '#929FA9';
    layer.paint['text-halo-color'] = dark ? 'rgba(18, 29, 43, 0.90)' : 'rgba(243, 241, 234, 0.92)';
    layer.paint['text-halo-width'] = 1.4;
    layer.paint['text-opacity'] = ['interpolate', ['linear'], ['zoom'], 5, 0.52, 7, 0.30, 8, 0];
    return;
  }

  if (id === 'label_country_1' || id === 'label_country_2' || id === 'label_country_3' || idLower.startsWith('label_country')) {
    layer.maxzoom = 8.5;
    if (typeof layer.minzoom === 'number' && layer.minzoom >= 8) {
      layer.minzoom = 2;
    }
    layer.layout['text-field'] = CONCISE_SINGLE_LINE_NAME;
    layer.layout['text-font'] = ['Noto Sans Regular'];
    layer.layout['text-transform'] = 'uppercase';
    layer.layout['text-letter-spacing'] = 0.12;
    layer.layout['text-size'] = id === 'label_country_1'
      ? ['interpolate', ['linear'], ['zoom'], 2, 10, 6, 13]
      : id === 'label_country_2'
        ? ['interpolate', ['linear'], ['zoom'], 2, 9.5, 6, 11.5]
        : ['interpolate', ['linear'], ['zoom'], 3, 9, 6, 10.5];
    layer.paint['text-color'] = dark ? '#94ACC4' : '#7C8A96';
    layer.paint['text-halo-color'] = dark ? 'rgba(18, 29, 43, 0.90)' : 'rgba(243, 241, 234, 0.92)';
    layer.paint['text-halo-width'] = 1.4;
    layer.paint['text-opacity'] = ['interpolate', ['linear'], ['zoom'], 2, 0.72, 6, 0.50, 8, 0];
    return;
  }

  // Defensive fallback for any other Liberty/OMT layer not in the retained Aero set.
  if (layer.type === 'symbol') {
    layer.layout.visibility = 'none';
  } else if (layer.type === 'fill' || layer.type === 'fill-extrusion') {
    layer.layout.visibility = 'none';
  }
}

function styleTopoOnlineLayer(layer, dark) {
  const id = String(layer.id || '');
  const idLower = id.toLowerCase();
  const sourceLayer = String(layer['source-layer'] || '').toLowerCase();
  layer.paint = layer.paint || {};
  layer.layout = layer.layout || {};

  // Ensure crisp seam-free water coastlines in both Light and Dark Topo Vector.
  if (layer.type === 'fill' && (sourceLayer === 'water' || idLower === 'water' || idLower.includes('ocean') || (idLower.includes('water') && !idLower.includes('waterway') && sourceLayer !== 'waterway'))) {
    delete layer.paint['fill-outline-color'];
    layer.paint['fill-opacity'] = 1.0;
    layer.paint['fill-antialias'] = true;
    if (dark) {
      layer.paint['fill-color'] = '#0f1a2a';
    }
    return;
  }

  if (dark) {
    if (layer.type === 'background') {
      layer.paint['background-color'] = '#162231';
      return;
    }

    if (layer.type === 'raster') {
      if (idLower.includes('natural_earth') || idLower.includes('ne2_shaded')) {
        layer.paint['raster-opacity'] = 0.24;
        layer.paint['raster-brightness-max'] = 0.34;
        layer.paint['raster-brightness-min'] = 0.04;
        layer.paint['raster-saturation'] = -0.68;
        layer.paint['raster-contrast'] = 0.12;
      }
      return;
    }

    if (layer.type === 'fill' || layer.type === 'fill-extrusion') {
      if (idLower.includes('water') || idLower.includes('ocean')) {
        delete layer.paint['fill-outline-color'];
        layer.paint['fill-color'] = '#0f1a2a';
        layer.paint['fill-opacity'] = 1.0;
      } else if (idLower.includes('aerodrome') || idLower.includes('airport') || sourceLayer === 'aeroway') {
        layer.paint['fill-color'] = idLower.includes('runway') ? '#3d5675' : '#203247';
        layer.paint['fill-opacity'] = idLower.includes('runway') ? 0.92 : 0.62;
      } else if (idLower.includes('wood') || idLower.includes('forest') || idLower.includes('park') || idLower.includes('grass')) {
        layer.paint['fill-color'] = '#1a2d2e';
        layer.paint['fill-opacity'] = 0.44;
      } else if (idLower.includes('wetland')) {
        layer.paint['fill-color'] = '#172933';
        layer.paint['fill-opacity'] = 0.38;
      } else if (idLower.includes('ice') || idLower.includes('glacier') || idLower.includes('sand')) {
        layer.paint['fill-color'] = '#223346';
        layer.paint['fill-opacity'] = 0.42;
      } else if (idLower.includes('building')) {
        if (layer.type === 'fill-extrusion') {
          layer.paint['fill-extrusion-color'] = '#203146';
          layer.paint['fill-extrusion-opacity'] = 0.45;
        } else {
          layer.paint['fill-color'] = '#1e2f44';
          layer.paint['fill-opacity'] = 0.42;
        }
      } else if (sourceLayer === 'landuse' || sourceLayer === 'landcover' || idLower.includes('residential') || idLower.includes('land')) {
        layer.paint['fill-color'] = '#1b293b';
        layer.paint['fill-opacity'] = 0.42;
      }
      return;
    }

    if (layer.type === 'line') {
      if (sourceLayer === 'waterway' || idLower.includes('waterway') || idLower.includes('river')) {
        layer.paint['line-color'] = '#18324d';
      } else if (sourceLayer === 'aeroway' || idLower.includes('aeroway')) {
        layer.paint['line-color'] = idLower.includes('runway') ? '#425d7e' : 'rgba(66, 93, 126, 0.56)';
      } else if (sourceLayer === 'boundary' || idLower.includes('boundary')) {
        const isCountry = idLower.includes('boundary_2') || idLower.includes('country');
        layer.paint['line-color'] = isCountry ? 'rgba(148, 178, 210, 0.44)' : 'rgba(116, 144, 176, 0.25)';
      } else if (idLower.includes('casing')) {
        layer.paint['line-color'] = 'rgba(13, 21, 33, 0.72)';
      } else if (sourceLayer === 'transportation' || idLower.includes('road') || idLower.includes('bridge') || idLower.includes('tunnel') || idLower.includes('highway')) {
        const isMajor = idLower.includes('motorway') || idLower.includes('trunk') || idLower.includes('primary');
        layer.paint['line-color'] = isMajor ? 'rgba(122, 148, 178, 0.40)' : 'rgba(92, 114, 140, 0.28)';
      } else if (idLower.includes('rail')) {
        layer.paint['line-color'] = 'rgba(104, 124, 148, 0.28)';
      }
      return;
    }
  }

  // Unified Topo Vector label decluttering in both Light and Dark modes so
  // aviation overlays stay primary without competing road/POI labels.
  if (layer.type === 'symbol' && layer.layout['text-field'] && id !== 'terrain-contour-labels') {
    if (shouldHideTopoVectorLabel(id)) {
      layer.layout.visibility = 'none';
      return;
    }
    const major = isMajorTopoVectorLabel(id);
    layer.paint['text-opacity'] = major
      ? ['interpolate', ['linear'], ['zoom'], 4, 0.56, 7, 0.36, 10, 0.18, 12, 0.08]
      : ['interpolate', ['linear'], ['zoom'], 4, 0.34, 7, 0.16, 9, 0.04, 10, 0];
    layer.paint['text-color'] = dark
      ? (major ? 'rgba(216, 230, 244, 0.78)' : 'rgba(176, 198, 220, 0.52)')
      : (major ? 'rgba(24, 31, 40, 0.72)' : 'rgba(48, 58, 68, 0.42)');
    layer.paint['text-halo-color'] = dark ? 'rgba(10, 18, 30, 0.85)' : 'rgba(246, 242, 234, 0.68)';
    layer.paint['text-halo-width'] = major ? 0.9 : 0.45;
    layer.layout['text-size'] = major
      ? ['interpolate', ['linear'], ['zoom'], 4, 10, 8, 12, 12, 12]
      : ['interpolate', ['linear'], ['zoom'], 4, 8, 8, 9, 10, 9];
  }
}

function isLayerVisible(layer) {
  return Boolean(layer && layer.id) && layer.layout?.visibility !== 'none';
}

function isTerrainOwnLayerId(id) {
  return id === 'terrain-hillshade'
    || id === 'terrain-contour-lines'
    || id === 'terrain-contour-labels';
}

function isSemanticWaterOrAerowayLayer(layer) {
  if (!layer || !layer.id || isTerrainOwnLayerId(layer.id)) return false;
  if (layer.type === 'symbol' || layer.type === 'background') return false;
  const idLower = String(layer.id).toLowerCase();
  const sourceLayer = String(layer['source-layer'] || '').toLowerCase();
  if (sourceLayer === 'water' || sourceLayer === 'waterway' || sourceLayer === 'aeroway') {
    return true;
  }
  return idLower === 'water'
    || idLower.includes('waterway')
    || idLower.includes('river')
    || idLower.includes('ocean')
    || (layer.type === 'fill' && idLower.includes('water') && !idLower.includes('label'))
    || idLower.includes('aeroway')
    || idLower.includes('runway')
    || idLower.includes('taxiway')
    || idLower.includes('apron')
    || (layer.type === 'fill' && idLower.includes('aerodrome'));
}

function isSemanticLabelLayer(layer) {
  if (!layer || !layer.id || isTerrainOwnLayerId(layer.id)) return false;
  if (layer.type !== 'symbol') return false;
  const idLower = String(layer.id).toLowerCase();
  const sourceLayer = String(layer['source-layer'] || '').toLowerCase();
  return sourceLayer === 'water_name'
    || sourceLayer === 'place'
    || sourceLayer === 'transportation_name'
    || idLower === 'water_name_point_label'
    || idLower === 'water_name_line_label'
    || idLower.startsWith('highway-name-')
    || idLower.startsWith('label_')
    || idLower.includes('label')
    || Boolean(layer.layout?.['text-field']);
}

// Locate semantic insertion slots so terrain hillshade/contours always render
// beneath the earliest retained visible water, waterway, or aeroway layer
// regardless of style-specific IDs, while contour labels remain above terrain
// and beneath major map labels.
export function resolveVectorTerrainInsertionIds(layers) {
  const list = Array.isArray(layers) ? layers : [];
  let terrainIdx = list.findIndex((layer) => isLayerVisible(layer) && isSemanticWaterOrAerowayLayer(layer));
  if (terrainIdx < 0) {
    terrainIdx = list.findIndex((layer) => isSemanticWaterOrAerowayLayer(layer));
  }
  const beforeTerrainLayerId = terrainIdx >= 0 ? list[terrainIdx].id : undefined;

  const labelSearchStart = terrainIdx >= 0 ? terrainIdx : 0;
  let contourLabelIdx = -1;
  for (let i = labelSearchStart; i < list.length; i++) {
    if (isLayerVisible(list[i]) && isSemanticLabelLayer(list[i])) {
      contourLabelIdx = i;
      break;
    }
  }
  if (contourLabelIdx < 0) {
    for (let i = labelSearchStart; i < list.length; i++) {
      if (isSemanticLabelLayer(list[i])) {
        contourLabelIdx = i;
        break;
      }
    }
  }
  const beforeContourLabelLayerId = contourLabelIdx >= 0 ? list[contourLabelIdx].id : undefined;
  return { beforeTerrainLayerId, beforeContourLabelLayerId };
}

export function buildOnlineVectorStyle(baseStyle, mode = 'vector', { darkMode = false } = {}) {
  if (!baseStyle || typeof baseStyle !== 'object') {
    return baseStyle;
  }
  const style = typeof structuredClone === 'function'
    ? structuredClone(baseStyle)
    : JSON.parse(JSON.stringify(baseStyle));

  const normalizedMode = mode === 'aero' ? 'aero' : 'vector';
  const dark = Boolean(darkMode);
  const isAero = normalizedMode === 'aero';

  if (Array.isArray(style.layers)) {
    style.layers.forEach((layer) => {
      if (!layer || !layer.id) return;
      if (isAero) {
        styleAeroOnlineLayer(layer, dark);
      } else {
        styleTopoOnlineLayer(layer, dark);
      }
    });
  }

  // Liberty's sprites serve ground icons and patterns. Aero normally hides
  // all of them; avoid downloading the atlas and interrupting its JSON decode
  // when the user switches to night styling during startup.
  if (isAero && Array.isArray(style.layers) && !style.layers.some(layer => isLayerVisible(layer)
      && (layer.layout?.['icon-image'] || Object.keys(layer.paint || {}).some(key => key.endsWith('-pattern'))))) {
    delete style.sprite;
  }
  const terrainInsertion = resolveVectorTerrainInsertionIds(style.layers);
  style.metadata = {
    ...(style.metadata || {}),
    simnavMode: normalizedMode,
    simnavDarkMode: dark,
    simnavTopoStyled: !isAero,
    simnavTerrainBeforeLayerId: terrainInsertion.beforeTerrainLayerId || null,
    simnavContourLabelBeforeLayerId: terrainInsertion.beforeContourLabelLayerId || null,
  };

  return style;
}
