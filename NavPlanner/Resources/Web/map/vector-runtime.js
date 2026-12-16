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
export function loadOnlineStyle(url) {
  if (!onlineStyle) {
    // A stalled request must not poison every subsequent selection.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 16000);
    onlineStyle = fetch(url, { signal: controller.signal }).then(response => {
      if (!response.ok) throw new Error(`Map style: ${response.status}`);
      return response.json();
    }).catch(error => {
      onlineStyle = null;
      throw error;
    }).finally(() => clearTimeout(timeout));
  }
  return onlineStyle.then(style => structuredClone(style));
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
  let drawn;
  let requested;
  let destroyed = false;

  // Leaflet normally uses a CSS-only transition for +/- and double-click:
  // it emits no intermediate move events, so the GL pixels would lag the
  // overlays for 250ms. Use its continuous camera for these local zooms.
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
      this.flyTo(center, zoom, { duration: 0.25, noMoveStart: options?.noMoveStart });
      return true;
    };
    map._tryAnimatedZoom = wrappedTryAnimatedZoom;
  }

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
    destroyed = true;
    try {
      vector.off('render', onRender);
    } catch (_) {
      // Vector instance may already be removed.
    }
    if (wrappedTryAnimatedZoom && map._tryAnimatedZoom === wrappedTryAnimatedZoom) {
      map._tryAnimatedZoom = baseTryAnimatedZoom;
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
    glyphs,
    includeLabels,
  } = options || {};

  const layerSet = normalizeVectorLayerSet(vectorLayers);
  const schema = detectOfflineVectorSchema(vectorSchema, layerSet);
  const resolvedGlyphs = resolveOfflineGlyphs(glyphs, includeLabels);

  const palette = darkMode
    ? {
      water: '#0f1a2a',
      waterway: '#18304a',
      land: '#162231',
      green: '#1a2c2d',
      greenOpacity: 0.42,
      landuse: '#1c2a3c',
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
      labelHalo: 'rgba(15, 26, 42, 0.90)',
    }
    : {
      water: '#9fc2d0',
      waterway: '#85b3c5',
      land: '#e7eee8',
      green: '#cfe0bd',
      greenOpacity: 0.36,
      landuse: '#d6e2c6',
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
    ? buildProtomapsV4Layers(sourceName, palette, Boolean(resolvedGlyphs))
    : buildOpenMapTilesLayers(sourceName, palette, Boolean(resolvedGlyphs));

  const layers = rawLayers.filter((layer) => !layer.source || !layerSet || layerSet.has(layer['source-layer']));
  const hasSymbolLabels = layers.some((layer) => layer.type === 'symbol' && layer.layout?.['text-field']);

  const style = {
    version: 8,
    metadata: {
      simnavSchema: schema,
      simnavDarkMode: Boolean(darkMode),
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

const DARK_AERO_HIDDEN_LAYERS = new Set([
  'building',
  'building-3d',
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
  'road_area_pattern',
  'road_path_pedestrian',
  'bridge_path_pedestrian',
  'tunnel_path_pedestrian',
]);

export function buildOnlineVectorStyle(baseStyle, mode = 'vector', { darkMode = false } = {}) {
  if (!baseStyle || typeof baseStyle !== 'object') {
    return baseStyle;
  }
  const style = typeof structuredClone === 'function'
    ? structuredClone(baseStyle)
    : JSON.parse(JSON.stringify(baseStyle));

  const normalizedMode = mode === 'aero' ? 'aero' : 'vector';
  style.metadata = {
    ...(style.metadata || {}),
    simnavMode: normalizedMode,
    simnavDarkMode: Boolean(darkMode),
  };

  if (!darkMode || !Array.isArray(style.layers)) {
    return style;
  }

  const isAero = normalizedMode === 'aero';

  style.layers.forEach((layer) => {
    if (!layer || !layer.id) return;
    const id = String(layer.id).toLowerCase();
    const sourceLayer = String(layer['source-layer'] || '').toLowerCase();
    layer.paint = layer.paint || {};
    layer.layout = layer.layout || {};

    if (layer.type === 'background') {
      layer.paint['background-color'] = '#162231';
      return;
    }

    if (layer.type === 'raster') {
      if (id.includes('natural_earth') || id.includes('ne2_shaded')) {
        layer.paint['raster-opacity'] = isAero ? 0.16 : 0.24;
        layer.paint['raster-brightness-max'] = 0.34;
        layer.paint['raster-brightness-min'] = 0.04;
        layer.paint['raster-saturation'] = -0.68;
        layer.paint['raster-contrast'] = 0.12;
      }
      return;
    }

    if (isAero && DARK_AERO_HIDDEN_LAYERS.has(layer.id)) {
      layer.layout.visibility = 'none';
      return;
    }

    if (layer.type === 'fill' || layer.type === 'fill-extrusion') {
      if (sourceLayer === 'water' || id.includes('water') || id.includes('ocean')) {
        layer.paint['fill-color'] = '#0f1a2a';
        layer.paint['fill-opacity'] = 0.96;
      } else if (id.includes('aerodrome') || id.includes('airport') || sourceLayer === 'aeroway') {
        layer.paint['fill-color'] = id.includes('runway') ? '#3d5675' : '#203247';
        layer.paint['fill-opacity'] = id.includes('runway') ? 0.92 : 0.62;
      } else if (id.includes('wood') || id.includes('forest') || id.includes('park') || id.includes('grass')) {
        layer.paint['fill-color'] = isAero ? '#18282b' : '#1a2d2e';
        layer.paint['fill-opacity'] = isAero ? 0.34 : 0.44;
      } else if (id.includes('wetland')) {
        layer.paint['fill-color'] = '#172933';
        layer.paint['fill-opacity'] = 0.38;
      } else if (id.includes('ice') || id.includes('glacier') || id.includes('sand')) {
        layer.paint['fill-color'] = '#223346';
        layer.paint['fill-opacity'] = 0.42;
      } else if (id.includes('building')) {
        if (layer.type === 'fill-extrusion') {
          layer.paint['fill-extrusion-color'] = '#203146';
          layer.paint['fill-extrusion-opacity'] = 0.45;
        } else {
          layer.paint['fill-color'] = '#1e2f44';
          layer.paint['fill-opacity'] = 0.42;
        }
      } else if (sourceLayer === 'landuse' || sourceLayer === 'landcover' || id.includes('residential') || id.includes('land')) {
        layer.paint['fill-color'] = '#1b293b';
        layer.paint['fill-opacity'] = 0.42;
      }
      return;
    }

    if (layer.type === 'line') {
      if (sourceLayer === 'waterway' || id.includes('waterway') || id.includes('river')) {
        layer.paint['line-color'] = '#18324d';
      } else if (sourceLayer === 'aeroway' || id.includes('aeroway')) {
        layer.paint['line-color'] = id.includes('runway') ? '#425d7e' : 'rgba(66, 93, 126, 0.56)';
      } else if (sourceLayer === 'boundary' || id.includes('boundary')) {
        const isCountry = id.includes('boundary_2') || id.includes('country');
        layer.paint['line-color'] = isCountry ? 'rgba(148, 178, 210, 0.44)' : 'rgba(116, 144, 176, 0.25)';
      } else if (id.includes('casing')) {
        layer.paint['line-color'] = 'rgba(13, 21, 33, 0.72)';
      } else if (sourceLayer === 'transportation' || id.includes('road') || id.includes('bridge') || id.includes('tunnel') || id.includes('highway')) {
        const isMajor = id.includes('motorway') || id.includes('trunk') || id.includes('primary');
        layer.paint['line-color'] = isMajor
          ? (isAero ? 'rgba(112, 138, 168, 0.28)' : 'rgba(122, 148, 178, 0.40)')
          : (isAero ? 'rgba(84, 106, 132, 0.18)' : 'rgba(92, 114, 140, 0.28)');
      } else if (id.includes('rail')) {
        layer.paint['line-color'] = 'rgba(104, 124, 148, 0.28)';
      }
      return;
    }

    if (layer.type === 'symbol' && layer.layout['text-field']) {
      if (id.includes('water') || id.includes('ocean') || id.includes('sea')) {
        layer.paint['text-color'] = '#7ea3c4';
        layer.paint['text-halo-color'] = 'rgba(15, 26, 42, 0.90)';
        layer.paint['text-halo-width'] = 1.1;
      } else if (id.includes('country') || id.includes('state') || id.includes('city') || id.includes('capital') || id.includes('place') || id.includes('airport')) {
        layer.paint['text-color'] = '#cbd5e1';
        layer.paint['text-halo-color'] = 'rgba(15, 26, 42, 0.92)';
        layer.paint['text-halo-width'] = 1.25;
      } else {
        layer.paint['text-color'] = 'rgba(168, 188, 210, 0.78)';
        layer.paint['text-halo-color'] = 'rgba(15, 26, 42, 0.86)';
        layer.paint['text-halo-width'] = 1.0;
      }
    }
  });

  return style;
}
