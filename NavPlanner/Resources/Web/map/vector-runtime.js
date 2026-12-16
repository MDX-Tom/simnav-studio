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
