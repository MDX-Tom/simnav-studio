// Shared Local Web / WebKit probe. Include the swap and subsequent compositor
// frames in each observation; timing only wheel handlers hides the worst hitch.
import * as app from '../app.js';

const { map, state } = app;
const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
const round = value => Math.round(10 * value) / 10;

function frameStats(deltas) {
  if (!deltas.length) return null;
  deltas.sort((a, b) => a - b);
  const elapsed = deltas.reduce((sum, dt) => sum + dt, 0);
  return {
    frames: deltas.length, fps: round(1000 * deltas.length / elapsed),
    p95Ms: round(deltas[Math.ceil(deltas.length * 0.95) - 1]),
    maxMs: round(deltas.at(-1)), over50Ms: deltas.filter(n => n > 50).length,
  };
}

function covered() {
  const current = map.getBounds();
  const covers = b => b && b.south <= current.getSouth() && b.north >= current.getNorth()
    && (b.repeatWorld || (b.west <= current.getWest() && b.east >= current.getEast()));
  return covers(state.navOverlayDrawBounds) && covers(state.navOverlayFetchBounds);
}

function currentViewPainted() {
  return state.navOverlayDrawZoom === Math.round(map.getZoom())
    && state.navOverlayDrawPayload && !state.navOverlayAbortController
    && covered();
}

async function waitForIdle() {
  const start = performance.now();
  while (map.getContainer().classList.contains('is-map-moving')) {
    if (performance.now() - start > 8000) throw new Error('Camera did not finish the gesture');
    await frame();
  }
}

// At z0 much of a tall viewport lies outside the Mercator tile grid.
// Probe the visible strip, including repeated copies on both sides.
function worldRasterProbe(root) {
  const { mapRect, scaleX, scaleY } = app.mapViewportMetrics();
  const tested = new WeakSet();
  function painted(tile) {
    if (tested.has(tile)) return true;
    if (!tile.getContext('2d').getImageData(1, 1, 1, 1).data[3]) return false;
    tested.add(tile);
    return true;
  }
  return (origin, world, size) => {
    const top = Math.max(0, -origin.y);
    const bottom = Math.min(size.y, world - origin.y);
    if (bottom <= top) return true;
    const boxes = [];
    for (const tile of root.querySelectorAll('.terrain-pane canvas[data-planner-cache-state]')) {
      if (!tile.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const rect = tile.getBoundingClientRect();
      if (rect.left >= mapRect.right || rect.right <= mapRect.left) continue;
      boxes.push({ tile, rect });
    }
    for (const u of [0.06, 0.5, 0.94]) {
      const x = mapRect.left + size.x * u * scaleX;
      for (const v of [0.06, 0.5, 0.94]) {
        const y = mapRect.top + (top + (bottom - top) * v) * scaleY;
        // Avoid synchronous GPU readback for dozens of unrelated tiles.
        if (!boxes.some(({ tile, rect }) => x >= rect.left && x <= rect.right
            && y >= rect.top && y <= rect.bottom && painted(tile))) return false;
      }
    }
    return true;
  };
}

async function measure(name, action) {
  const deltas = [];
  const start = await frame();
  let last = start;
  function tick(time) {
    deltas.push(time - last);
    last = time;
    timer = requestAnimationFrame(tick);
  }
  let timer = requestAnimationFrame(tick);
  try {
    const gesture = await action();
    while (!currentViewPainted() && performance.now() - start < 15000) await frame();
    const ready = await frame();
    // Include deferred paint, old-layer retirement, and idle work.
    while (last < ready + 350) await frame();
    const metrics = state.navOverlayBuildMetrics;
    return {
      name, covered: Boolean(currentViewPainted()), readyMs: round(ready - start),
      ...frameStats(deltas),
      buildMs: round(metrics?.totalMs), swapMs: round(metrics?.phases.swap),
      labels: state.navOverlayLabelStats?.accepted, nodes: map.getContainer().querySelectorAll('*').length,
      ...(gesture?.dragEvents ? { gesture } : {}),
    };
  } finally {
    cancelAnimationFrame(timer);
  }
}

// For WebKit use DOM input through Leaflet's actual drag handler. The Web
// harness can supply a real browser mouse instead, with the same observer.
export async function measureDrag(name, drive = driveMouse) {
  return measure(name, async () => {
    let pointer;
    let anchor;
    let maxError = 0;
    let maxGap = 0;
    let samples = 0;
    let dataMissFrames = 0;
    let blankFrames = 0;
    let dragEvents = 0;
    let prematureEnds = 0;
    let minLabels = Infinity;
    let lastHeldFrame;
    const heldDeltas = [];
    const start = event => {
      pointer = map.mouseEventToContainerPoint(event);
      anchor = map.containerPointToLatLng(pointer);
    };
    const drag = event => {
      pointer = map.mouseEventToContainerPoint(event.originalEvent);
      dragEvents++;
    };
    const end = () => {
      if (map.dragging.moving()) prematureEnds++;
    };
    const root = map.getContainer();
    const rasterCovered = map.getZoom() <= 2 && map.hasLayer(app.baseLayers.terrain) ? worldRasterProbe(root) : null;
    root.addEventListener('mousedown', start, true);
    map.on('drag', drag);
    map.on('moveend', end);
    let timer;
    function sample(time) {
      timer = requestAnimationFrame(sample);
      if (!anchor || !map.dragging.moving()) return;
      if (lastHeldFrame != null) heldDeltas.push(time - lastHeldFrame);
      lastHeldFrame = time;
      samples++;
      const pane = L.DomUtil.getPosition(map.getPane('mapPane'));
      const actual = map.project(anchor, map.getZoom()).subtract(map.getPixelOrigin()).add(pane);
      // Compare the same geographic anchor in the nearest wrapped world.
      const world = map.getPixelWorldBounds().getSize().x;
      actual.x -= Math.round((actual.x - pointer.x) / world) * world;
      maxError = Math.max(maxError, actual.distanceTo(pointer));
      if (!covered()) dataMissFrames++;
      const nav = app.navigation;
      if (!nav?.frame || !nav.lines.frame || nav.lines.element.style.display === 'none') {
        blankFrames++;
        return;
      }
      minLabels = Math.min(minLabels, nav.scene.labels.length);
      // A freshly allocated target frame says nothing about what was
      // actually painted. Check all live surfaces, including scaled buffers.
      const size = map.getSize();
      const origin = map.getPixelOrigin().subtract(pane);
      if (rasterCovered && !rasterCovered(origin, world, size)) blankFrames++;
      for (const { frame: buffer } of [nav.lines, nav.symbols, nav.labels]) {
        if (!buffer) continue;
        const scale = nav.frame.scale / buffer.scale;
        const left = buffer.left * scale - origin.x;
        const top = buffer.top * scale - origin.y;
        maxGap = Math.max(maxGap, left, top,
          size.x - buffer.width * scale - left, size.y - buffer.height * scale - top);
      }
    }
    try {
      sample();
      await drive(root);
      await frame();
      await waitForIdle();
      return {
        samples, dragEvents, prematureEnds, dataMissFrames, blankFrames, minLabels, held: frameStats(heldDeltas),
        maxAnchorErrorPx: maxError, maxCanvasGapPx: maxGap,
      };
    } finally {
      root.removeEventListener('mousedown', start, true);
      map.off('drag', drag);
      map.off('moveend', end);
      cancelAnimationFrame(timer);
    }
  });
}

async function driveMouse(root) {
  const rect = root.getBoundingClientRect();
  const mouse = (type, x, y) => {
    const event = new MouseEvent(type, {
      bubbles: true, cancelable: true, button: 0, buttons: type === 'mouseup' ? 0 : 1,
      clientX: Math.round(rect.left + rect.width * x), clientY: Math.round(rect.top + rect.height * y),
    });
    if (type === 'mousedown' && !event.which) Object.defineProperty(event, 'which', { value: 1 });
    root.dispatchEvent(event);
    return event;
  };
  mouse('mousedown', 0.18, 0.44);
  try {
    for (let i = 1; i <= 120; i++) {
      const x = i <= 42 ? 0.18 + 0.62 * i / 42
        : i <= 95 ? 0.8 - 0.65 * (i - 42) / 53 : 0.15 + 0.43 * (i - 95) / 25;
      const { clientX, clientY } = mouse('mousemove', x, 0.44 + 0.21 * Math.sin(i * 0.08));
      if (i >= 50 && i < 76) {
        root.dispatchEvent(new WheelEvent('wheel', {
          clientX, clientY, deltaY: i < 63 ? -12 : 12, bubbles: true, cancelable: true,
        }));
      }
      await frame();
    }
  } finally {
    mouse('mouseup', 0.58, 0.44);
  }
}

export async function runNavigationRendering() {
  const mapElement = map.getContainer();
  const result = [];
  result.push(await measure('initial', async () => {}));
  for (const [name, lat, lon, zoom] of [['central', 50, 9, 8], ['terminal', 50, 8.55, 9]]) {
    result.push(await measure(name, () => map.setView([lat, lon], zoom, { animate: false })));
    result.push(await measure(`${name}-zoom`, async () => {
      const rect = mapElement.getBoundingClientRect();
      for (let step = 0; step < 26; step++) {
        mapElement.dispatchEvent(new WheelEvent('wheel', {
          clientX: rect.x + rect.width * 0.52, clientY: rect.y + rect.height * 0.48,
          deltaY: step < 13 ? -12 : 12, cancelable: true, bubbles: true,
        }));
        await frame();
        if (step === 12 && map.getZoom() < zoom + 0.95) throw new Error('Zoom input not applied');
      }
      await waitForIdle();
    }));
    result.push(await measure(`${name}-pan`, async () => {
      map.panBy([Math.round(map.getSize().x * 0.27), 80], { animate: true, duration: 0.36 });
      await waitForIdle();
    }));
  }
  result.push(await measureDrag('terminal-drag'));
  return result;
}
