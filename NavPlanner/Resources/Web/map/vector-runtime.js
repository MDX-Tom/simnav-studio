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
    const contours = resource ? null : loadScript('vendor/maplibre-contour/index.min.js').catch(() => {});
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

  // Leaflet normally uses a CSS-only transition for +/- and double-click:
  // it emits no intermediate move events, so the GL pixels would lag the
  // overlays for 250ms. Use its continuous camera for these local zooms.
  const tryAnimatedZoom = map._tryAnimatedZoom;
  if (tryAnimatedZoom && map._zoomAnimated) {
    map._tryAnimatedZoom = function (center, zoom, options) {
      if (!container.classList.contains('is-visible') || options?.animate === false
          || this._animatingZoom || !this.getBounds().contains(center)
          || Math.abs(zoom - this.getZoom()) > this.options.zoomAnimationThreshold) {
        return tryAnimatedZoom.call(this, center, zoom, options);
      }
      this.flyTo(center, zoom, { duration: 0.25, noMoveStart: options?.noMoveStart });
      return true;
    };
  }

  // A jump changes the GL camera immediately, but its pixels arrive on the
  // next render. Carry just the residual between that last *drawn* view and
  // Leaflet. No fixed snapshot, drag threshold or second animation frame.
  function align(view) {
    if (!drawn) return;
    const scale = view.width / drawn.width;
    let dx = drawn.x * view.width - view.pixel.x;
    dx -= Math.round(dx / view.width) * view.width;
    const dy = drawn.y * view.width - view.pixel.y;
    container.style.transform = Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001 && Math.abs(scale - 1) < 1e-8
      ? '' : `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
  }

  vector.on('render', () => {
    const center = window.maplibregl.MercatorCoordinate.fromLngLat(vector.getCenter());
    drawn = { x: center.x, y: center.y, width: 512 * 2 ** vector.getZoom() };
    if (container.classList.contains('is-visible')) align(vectorView(map));
  });

  return function sync() {
    const view = vectorView(map);
    align(view);
    if (requested && requested.zoom === view.zoom && requested.pixel.equals(view.pixel)) return;
    requested = view;
    vector.jumpTo({ center: view.center, zoom: view.zoom });
  };
}

// Runs only in the bundled contour worker. Its stock fetch treats every 200,
// including a transparent QUEUED placeholder, as a real elevation tile.
// Hillshade and contours share this same request and decoded-tile cache.
function installTerrainFetch() {
  const fetchTile = self.fetch.bind(self);
  self.fetch = async (url, options) => {
    for (let attempt = 0; ; attempt++) {
      const response = await fetchTile(url, options);
      const state = response.headers.get('X-Map-Cache');
      if (response.ok && state === 'HIT') return response;
      if (!['QUEUED', 'PENDING'].includes(state) || attempt >= 12) {
        throw new Error(`Elevation tile unavailable: ${state || response.status}`);
      }
      await response.arrayBuffer();
      const wait = Math.max(120, Number(response.headers.get('X-Map-Retry-After-Ms')) || 350);
      await new Promise(resolve => setTimeout(resolve, wait));
      if (options?.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    }
  };
}

export function createTerrainSource(url, timeoutMs) {
  const contour = window.mlcontour;
  const worker = contour.workerUrl;
  const bootstrap = `(${installTerrainFetch.toString()})();\nimportScripts(${JSON.stringify(worker)});`;
  const wrapped = URL.createObjectURL(new Blob([bootstrap], { type: 'text/javascript' }));
  contour.workerUrl = wrapped;
  try {
    const source = new contour.DemSource({
      url, encoding: 'terrarium', maxzoom: 13, worker: true, cacheSize: 96, timeoutMs,
    });
    source.setupMaplibre(window.maplibregl);
    return source;
  } finally {
    contour.workerUrl = worker;
    URL.revokeObjectURL(wrapped);
  }
}
