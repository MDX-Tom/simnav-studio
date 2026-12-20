// Run against a disposable Local Web instance. No live map or weather services.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
const origin = process.env.SIMNAV_ORIGIN || 'http://127.0.0.1:8010';
assert.equal(new URL(origin).hostname, '127.0.0.1');

async function run(width, height, offset, uiZoom = 0) {
  const touch = width === 1366;
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1 });
  const errors = [];
  page.on('pageerror', error => { errors.push(error); console.error(error); });
  page.on('response', r => { if (r.status() >= 400) console.warn(r.status(), r.url()); });
  await page.addInitScript(({ offset, uiZoom }) => {
    localStorage.setItem('navplannerOnlineMapProvider', 'arcgis');
    localStorage.setItem('navplannerUIZoomLevel', String(uiZoom));
    localStorage.setItem('navplannerMapTileZoomOffset', String(offset));
    const orig = window.fetch;
    window.tiles = [];
    window.blockTiles = false;
    let image;
    window.fetch = async (url, init) => {
      const u = new URL(url.url || url, location.href);
      if (u.origin !== location.origin || /^\/api\/(weather|terrain|fr24\/access\/probe)/.test(u.pathname)) {
        return new Response('{}', { status: 503 });
      }
      if (!/^\/api\/map-cache\/[^/]+\//.test(u.pathname)) return orig(url, init);
      if (!image) {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#39c389';
        ctx.fillRect(0, 0, 256, 256);
        ctx.fillStyle = '#216c9f';
        ctx.fillRect(0, 0, 128, 128);
        image = new Promise(resolve => canvas.toBlob(resolve));
      }
      window.tiles.push(u.pathname.split('/demand/')[0]);
      await new Promise(resolve => setTimeout(resolve, 3));
      init?.signal?.throwIfAborted();
      return new Response(await image, { headers: { 'X-Map-Cache': window.blockTiles ? 'PENDING' : 'HIT' } });
    };
  }, { offset, uiZoom });
  await page.goto(origin);
  await page.evaluate(async () => {
    window.testMap = (await import('/app.js')).map;
    testMap.on('viewprereset', () => window.resets++);
  });
  await page.waitForFunction(() => window.testMap && window.navplannerPerformanceProbe?.snapshot().navOverlay?.counts);
  await page.waitForTimeout(500);
  const result = await page.evaluate(async offset => {
    const map = window.testMap;
    const root = map.getContainer();
    const rect = root.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const wheel = deltaY => root.dispatchEvent(new WheelEvent('wheel', { clientX: x, clientY: y, bubbles: true, cancelable: true, deltaY }));
    let frames = 0;
    const blank = [];
    const tested = new WeakSet();
    function covered(edge) {
      const far = 1 - edge;
      const samples = [[0.5, 0.5], [edge, edge], [far, edge], [edge, far], [far, far]];
      const remaining = new Set(samples);
      for (const tile of root.querySelectorAll('.terrain-pane canvas[data-planner-cache-state]')) {
        const box = tile.getBoundingClientRect();
        if (box.right < rect.left || box.left > rect.right || box.bottom < rect.top || box.top > rect.bottom) continue;
        if (!tile.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        if (!tested.has(tile)) {
          if (!tile.getContext('2d').getImageData(1, 1, 1, 1).data[3]) continue;
          tested.add(tile);
        }
        for (const point of remaining) {
          const px = rect.left + rect.width * point[0];
          const py = rect.top + rect.height * point[1];
          if (px >= box.left && px <= box.right && py >= box.top && py <= box.bottom) remaining.delete(point);
        }
        if (!remaining.size) break;
      }
      return !remaining.size;
    }
    window.checkEdges = () => covered(0.06);
    function check() {
      frames++;
      if (!covered(0.25)) blank.push([frames, map.getZoom()]);
    }
    const startZoom = map.getZoom();
    const start = map.getCenter();
    window.resets = 0;
    window.tiles.length = 0;
    const durations = [];
    const first = await frame();
    let last = first;
    for (let i = 0; i < 20; i++) {
      wheel(-24);
      const now = await frame();
      durations.push(now - last);
      last = now;
      check();
    }
    const elapsed = last - first;
    const inputRequests = window.tiles.length;
    const uniqueRequests = new Set(window.tiles).size;
    for (let i = 0; i < 16; i++) { await frame(); check(); }
    const peak = map.getZoom();
    const requests = window.tiles.length;
    const resets = window.resets;
    // Do not allow the down-zoom test to pass only because the high-resolution
    // grid never arrived. Wait until the last committed grid has actually loaded.
    const { baseLayers } = await import('/app.js');
    for (let i = 0; i < 150 && baseLayers.terrain.isLoading(); i++) await frame();
    if (baseLayers.terrain.isLoading()) throw new Error('Final sharp grid did not converge');
    window.blockTiles = true;
    for (const delta of [24, -24, 24]) {
      for (let i = 0; i < 20; i++) { wheel(delta); await frame(); check(); }
    }
    for (let i = 0; i < 16; i++) { await frame(); check(); }
    for (let i = 0; i < 3; i++) wheel(-120);
    await frame();
    const combined = map.getZoom();
    for (let i = 0; i < 3; i++) { wheel(120); await frame(); check(); }
    window.blockTiles = false;
    for (let i = 0; i < 20; i++) { await frame(); check(); }
    const anchorError = map.latLngToContainerPoint(start).distanceTo(map.getSize().divideBy(2));
    const endZoom = map.getZoom();
    if (offset === -1) {
      map.setZoom(0, { animate: false });
      await frame();
      if (baseLayers.terrain._tileZoom !== 1) throw new Error('Invalid native zoom floor');
    }
    return { startZoom, peak, combined, endZoom, anchorError, frames, blank, resets,
      elapsed, p95: durations.sort((a, b) => a - b)[18], inputRequests, uniqueRequests, requests,
      negative: window.tiles.some(url => url.includes('/-1/')) };
  }, offset);
  console.log(JSON.stringify({ width, height, offset, uiZoom, ...result }));
  assert.deepEqual(result.blank, []);
  assert.ok(Math.abs(result.peak - result.startZoom - 3.12) < 0.001);
  assert.ok(Math.abs(result.combined - result.startZoom - 2.34) < 0.001);
  assert.ok(Math.abs(result.endZoom - result.startZoom) < 0.001 && result.anchorError < 1);
  assert.ok(!result.negative);
  assert.ok(result.resets <= 1);
  if (width === 1800 && !offset) assert.ok(result.requests <= 316);
  if (!offset) {
    for (const type of ['zoom', 'pan']) {
      const probe = await page.evaluate(type => window.navplannerPerformanceProbe.runHeldMapInteraction({
        type, prepareZoom: 8, holdMs: 330, deltaX: 90, deltaY: 55,
      }), type);
      console.log(type, JSON.stringify(probe.held));
      assert.ok(probe.passed);
    }
  }
  if (touch) await checkDeepZoom(page);
  assert.deepEqual(errors, []);
  await page.close();
}

async function checkDeepZoom(page) {
  const result = await page.evaluate(async () => {
    const map = window.testMap;
    const root = map.getContainer();
    const rect = root.getBoundingClientRect();
    const x = Math.floor(rect.left + rect.width / 2);
    const y = Math.floor(rect.top + rect.height / 2);
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const prepare = async zoom => {
      window.blockTiles = false;
      map.setView([30, 110], zoom, { animate: false });
      await new Promise(resolve => setTimeout(resolve, 650));
      if (!window.checkEdges()) throw new Error('Incomplete starting grid');
      window.blockTiles = true;
    };
    const blank = [];
    let frames = 0;
    for (const zoom of [16, 13, 11, 8, 6]) {
      await prepare(zoom);
      for (let i = 0; i < 42; i++) {
        if (i < 20) root.dispatchEvent(new WheelEvent('wheel', {
          clientX: x, clientY: y, deltaY: 24, bubbles: true, cancelable: true,
        }));
        await frame();
        frames++;
        if (!window.checkEdges()) blank.push([zoom, i, map.getZoom()]);
      }
      if (Math.abs(map.getZoom() - zoom + 3.12) > 0.001) throw new Error('Wrong zoom-out distance');
    }
    await prepare(14);
    return { x, y, frames, blank };
  });
  console.log('edges', JSON.stringify(result));
  assert.deepEqual(result.blank, []);

  const session = await page.context().newCDPSession(page);
  const touch = (type, distance) => session.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: distance ? [-1, 1].map(sign => ({
      x: result.x + sign * distance, y: result.y, id: 2 + sign,
    })) : [],
  });
  const steps = [44, 56, 72, 88, 110, 132, 165];
  const zooms = [];
  for (const [start, ...moves] of [steps, [...steps].reverse()]) {
    await touch('touchStart', start);
    for (const distance of moves) {
      await touch('touchMove', distance);
      assert.ok(await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(window.checkEdges())))));
    }
    await touch('touchEnd');
    await page.waitForTimeout(500);
    zooms.push(await page.evaluate(() => window.testMap.getZoom()));
  }
  assert.ok(zooms[0] > 15 && Math.abs(zooms[1] - 14) < 0.05);
  // CDP touchEnd releases every contact together. Exercise a partial lift
  // separately: start a drag, add a finger, pinch, keep dragging with the
  // original finger, and release without a second touchstart.
  const handoff = await page.evaluate(async ({ x, y }) => {
    const map = window.testMap;
    const root = map.getContainer();
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const finger = (identifier, dx) => new Touch({ identifier, target: root, clientX: x + dx, clientY: y });
    const send = (type, touches, changedTouches = touches) => root.dispatchEvent(new TouchEvent(type, {
      bubbles: true, cancelable: true, touches, changedTouches, targetTouches: touches,
    }));
    window.blockTiles = false;
    send('touchstart', [finger(1, -100)]);
    send('touchmove', [finger(1, -60)]);
    await frame();
    const firstDrag = map.dragging.moving();
    send('touchstart', [finger(1, -60), finger(2, 60)], [finger(2, 60)]);
    for (let i = 1; i <= 12; i++) {
      send('touchmove', [finger(1, -60 - i * 5), finger(2, 60 + i * 5)]);
      await frame();
      if (!window.checkEdges()) throw new Error('Pinch lost the basemap');
    }
    await new Promise(resolve => setTimeout(resolve, 400));
    const { baseLayers } = await import('/app.js');
    const gridWhileHeld = baseLayers.terrain._tileZoom;
    const before = map.getCenter().lng;
    send('touchend', [finger(1, -120)], [finger(2, 120)]);
    send('touchmove', [finger(1, -55)]);
    await frame();
    const resumed = map.dragging.moving() && map.getCenter().lng < before;
    send('touchend', [], [finger(1, -55)]);
    await frame();
    return { firstDrag, gridWhileHeld, zoom: map.getZoom(), resumed, covered: window.checkEdges(),
      released: !map.dragging.moving() && !root.classList.contains('is-map-moving') };
  }, result);
  console.log('touch-handoff', JSON.stringify(handoff));
  assert.ok(handoff.firstDrag && handoff.resumed && handoff.covered && handoff.released);
  assert.equal(handoff.gridWhileHeld, 15);
  assert.ok(Math.abs(handoff.zoom - 15) < 0.01);
  await page.evaluate(() => { window.testMap.setView([30, 110], 14, { animate: false }); });
  await page.waitForTimeout(400);
  await page.mouse.move(result.x, result.y);
  await page.mouse.wheel(0, -88);
  await page.mouse.down();
  await page.mouse.move(result.x + 75, result.y + 55, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  const drag = await page.evaluate(() => ({
    zoom: window.testMap.getZoom(),
    lng: window.testMap.getCenter().lng,
    covered: window.checkEdges(),
    moving: window.testMap.getContainer().matches('.is-map-moving, .is-smooth-zooming'),
  }));
  console.log('pinch', JSON.stringify({ zooms, drag }));
  assert.ok(drag.zoom > 14 && drag.lng < 110 && drag.covered && !drag.moving);
}

try {
  await run(1800, 1100, 0);
  await run(1100, 1400, 0);
  await run(393, 852, 0);
  await run(852, 393, 0, -1);
  await run(1366, 1024, 0, 1);
  await run(1024, 1366, 0, 2);
  for (const offset of [-1, 1, 2]) await run(1800, 1100, offset);
} finally {
  await browser.close();
}
