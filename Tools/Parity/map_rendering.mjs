// Disposable loopback instance, AIRAC 2608/1. Keep navigation, planning and
// procedure calls real. A local texture makes timing independent of providers.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SIMNAV_ORIGIN || 'http://127.0.0.1:8010';
assert.equal(new URL(origin).hostname, '127.0.0.1');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
const errors = [];

async function mapPage(options) {
  const page = await browser.newPage(options);
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('navplannerOnlineMapProvider', 'arcgis');
    const original = window.fetch;
    let texture;
    window.fetch = async (resource, init) => {
      const url = new URL(resource.url || resource, location.href);
      if (url.origin !== location.origin || /^\/api\/(weather|terrain|fr24\/access)/.test(url.pathname)) {
        return new Response('{}', { status: 503 });
      }
      if (!/^\/api\/map-cache\/[^/]+\//.test(url.pathname)) return original(resource, init);
      if (!texture) {
        const tile = document.createElement('canvas');
        tile.width = tile.height = 256;
        const ctx = tile.getContext('2d');
        ctx.fillStyle = '#dfe8d3';
        ctx.fillRect(0, 0, 256, 256);
        ctx.fillStyle = '#9ebfcc';
        ctx.fillRect(0, 0, 120, 120);
        texture = new Promise(resolve => tile.toBlob(resolve, 'image/jpeg', 0.9));
      }
      await new Promise(resolve => setTimeout(resolve, 4));
      init?.signal?.throwIfAborted();
      return new Response(await texture, { headers: { 'X-Map-Cache': 'HIT' } });
    };
  });
  await page.goto(origin);
  await page.evaluate(async () => { window.app = await import('/app.js'); });
  return page;
}

// Read browser glyph positions, not just the renderer's own draw records.
// A correct geographic anchor can still produce a scaled or displaced label.
function measureLettering() {
  const { map, navigation, mapViewportMetrics } = window.app;
  const { mapRect, scaleX, scaleY } = mapViewportMetrics();
  const { labels, symbols } = navigation.scene;
  const root = navigation.labels.element;
  const size = map.getSize();
  const onScreen = ({ x, y }) => x >= 0 && y >= 0 && x < size.x && y < size.y;
  const text = [...root.querySelectorAll('text')].filter(node => node.textContent);
  let maxError = 0;
  const fonts = {};
  let glyphs = 0;
  let missed = 0;
  const targets = {};
  const visible = [];
  for (const [type, { node }] of navigation.labels.ink.batches) {
    if (!node.textContent) continue;
    fonts[type] = parseFloat(getComputedStyle(node).fontSize);
    const matrix = node.getScreenCTM();
    let index = 0;
    for (const item of labels) {
      if (!item.drawn) continue;
      const { sprite, latlng, offsetX, offsetY } = item;
      if (navigation.labels.ink.batches.get(item.active ? 'active' : sprite.type).node !== node) continue;
      const anchor = map.latLngToContainerPoint(latlng);
      const actual = node.getStartPositionOfChar(index).matrixTransform(matrix);
      const x = anchor.x + offsetX;
      const y = anchor.y + offsetY;
      maxError = Math.max(maxError, Math.hypot(
        actual.x - mapRect.left - (x + sprite.inset) * scaleX,
        actual.y - mapRect.top - (y + sprite.baseline) * scaleY,
      ));
      index += sprite.text.length;
      if (!onScreen(anchor)) continue;
      visible.push({ x, y, right: x + sprite.width, bottom: y + sprite.height });
      if (!item.point && !item.airway) continue;
      const target = L.point(x + sprite.width / 2, y + sprite.height / 2);
      if (!onScreen(target)) continue;
      if (navigation.pick(target)?.label !== item) missed++;
      else targets[item.airway ? 'badge' : 'point'] = item.text;
    }
    if (index !== node.getNumberOfChars()) throw new Error('Missing or merged SVG characters');
    glyphs += index;
  }
  let overlaps = 0;
  for (const [i, a] of visible.entries()) {
    for (const b of visible.slice(i + 1)) {
      if (a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y) overlaps++;
    }
  }
  return {
    symbols: symbols.filter(item => item.drawn && onScreen(map.latLngToContainerPoint(item.latlng))).length,
    visible: visible.length, overlaps, glyphs, fonts, maxError, targets, missed, batches: text.length,
    expected: labels.reduce((sum, item) => sum + (item.drawn ? item.sprite.text.length : 0), 0),
  };
}

async function checkCallouts(page) {
  const result = await page.evaluate(async () => {
    const { elements, state, map, buildRoute, updateRunwayChoice, activateProcedureOverview, labelRectOverlapRatio } = window.app;
    const settle = async () => {
      await new Promise(resolve => setTimeout(resolve, 750));
      await new Promise(requestAnimationFrame);
    };
    function measure(selector) {
      const view = map.getContainer().getBoundingClientRect();
      const nodes = [...map.getContainer().querySelectorAll(selector)];
      const boxes = nodes.map(node => node.getBoundingClientRect());
      const inside = boxes.filter(b => b.left >= view.left - 1 && b.right <= view.right + 1
        && b.top >= view.top - 1 && b.bottom <= view.bottom + 1);
      return {
        count: boxes.length, inside: inside.length,
        placed: nodes.filter(node => node.style.transform).length,
        overlap: Math.max(0, ...inside.flatMap((a, i) => inside.slice(i + 1).map(b => labelRectOverlapRatio(a, b)))),
      };
    }
    elements.departureInput.value = 'LGAV';
    elements.arrivalInput.value = 'EDDM';
    await buildRoute({ forceAuto: true });
    await settle();
    const route = measure('.route-smart-label span');
    const toggle = document.querySelector('[data-map-overlay="route"]');
    toggle.click();
    const hidden = measure('.route-smart-label span').count;
    toggle.click();
    await new Promise(requestAnimationFrame);
    const restored = measure('.route-smart-label span');
    updateRunwayChoice('arrival', 'RW08R');
    await activateProcedureOverview('arrival', 'star');
    await settle();
    const cards = measure('.procedure-overview-map-label');
    return { route, hidden, restored, stars: state.procedureOverview?.payload.procedures.length, cards };
  });
  console.log(JSON.stringify({ phoneCallouts: result }));
  assert.ok(result.route.count > 10 && result.route.inside === result.route.count
    && result.route.placed === result.route.count && result.route.overlap < 0.01);
  assert.equal(result.hidden, 0);
  assert.deepEqual(result.restored, result.route);
  assert.ok(result.stars === 10 && result.cards.inside === 10 && result.cards.overlap < 0.01);
}

async function verifyFrankfurt(page) {
  // A sparse and a busy part of one view should not share a fixed quota.
  // Use the airport reference point so the outer runway thresholds fit at z12.
  const levels = {};
  for (const zoom of [7, 8, 9, 10, 11, 12, 9]) {
    await page.evaluate(z => window.app.map.setView([50.03330556, 8.57045556], z, { animate: false }), zoom);
    await page.waitForFunction(z => window.app.state.navOverlayDrawZoom === z
      && window.app.state.navOverlayDrawBounds?.east < 20 && !window.app.state.navOverlayAbortController, zoom);
    const detail = await page.evaluate(() => {
      const { map, navigation } = window.app;
      const { labels, symbols, ils } = navigation.scene;
      const size = map.getSize();
      const inView = item => {
        const { x, y } = map.latLngToContainerPoint(item.latlng);
        return item.drawn && x >= 0 && y >= 0 && x < size.x && y < size.y;
      };
      const text = labels.filter(inView);
      const marks = symbols.filter(inView);
      const terminal = item => item.group === 'terminalWaypoints';
      const covered = marks.filter(mark => text.some(label => mark.anchorX >= label.x
        && mark.anchorX < label.x + label.sprite.width && mark.anchorY >= label.y
        && mark.anchorY < label.y + label.sprite.height));
      return {
        airport: text.some(item => item.text === 'EDDF'),
        terminals: marks.filter(terminal).length, numbered: text.filter(terminal).length,
        fixes: text.filter(item => item.sprite.type === 'waypoint').length,
        runways: text.filter(item => item.type === 'runway').map(item => item.text).sort(),
        ilsLines: ils.length, ilsNames: text.filter(item => item.type === 'ils').length,
        covered: covered.length, visible: text.length,
      };
    });
    const ink = await page.evaluate(measureLettering);
    console.log(JSON.stringify({ frankfurt: zoom, detail, ink }));
    assert.ok(detail.airport && detail.visible >= 30 && detail.visible < 150);
    assert.ok(ink.missed === 0 && ink.maxError < 1 && ink.glyphs === ink.expected);
    assert.ok(ink.overlaps <= 3 && detail.covered <= 3);
    if (zoom < 9) assert.equal(detail.terminals, 0);
    if (zoom < 10) assert.equal(detail.ilsLines, 0);
    if (zoom < 11) assert.deepEqual(detail.runways, []);
    if (zoom < 12) assert.equal(detail.ilsNames, 0);
    if (levels[zoom]) assert.deepEqual(detail, levels[zoom]);
    levels[zoom] = detail;
  }
  assert.ok(!levels[7].fixes && levels[8].fixes > 10);
  assert.ok(levels[9].terminals > 50 && levels[9].terminals < 150 && levels[9].numbered > 10);
  assert.ok(levels[10].numbered > levels[9].numbered && levels[10].ilsLines > 0);
  for (const designator of ['07C', '07L', '07R', '18', '25C', '25L', '25R']) {
    assert.ok(levels[11].runways.includes(designator) && levels[12].runways.includes(designator));
  }
  assert.ok(levels[12].ilsNames >= 6);
}

// The last Frankfurt view is a dense z9 chart. Changing the spacing must
// rebuild from the same payload, not preserve the old pan's retained points.
async function verifyOverlayDensity(page) {
  const baseline = await page.evaluate(measureLettering);
  const camera = () => page.evaluate(() => {
    const { map, state } = window.app;
    return [map.getCenter().lat, map.getCenter().lng, map.getZoom(), state.navOverlayPayload.generation];
  });
  const before = await camera();
  assert.ok(await page.isChecked('#settingsOverlayDensity input[value="0"]'));
  await page.tap('#overlayDensityToggle');
  const counts = [];
  for (const level of [-2, -1, 0, 1, 2]) {
    await page.tap(`#mapOverlayDensity input[value="${level}"]`);
    await page.waitForFunction(value => window.app.state.navOverlayBuildMetrics?.density === value, level);
    assert.ok(await page.isChecked(`#settingsOverlayDensity input[value="${level}"]`));
    const ink = await page.evaluate(measureLettering);
    assert.ok(!ink.missed && ink.maxError < 1 && ink.glyphs === ink.expected);
    if (level === 0) assert.equal(ink.visible, baseline.visible);
    if (counts.length) assert.ok(ink.visible > counts.at(-1));
    counts.push(ink.visible);
  }
  await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#overlayDensityPopover'));
  await page.evaluate(() => document.querySelector('#settingsOverlayDensity input[value="0"]').click());
  await page.waitForFunction(() => window.app.state.navOverlayBuildMetrics?.density === 0);
  assert.ok(await page.isChecked('#mapOverlayDensity input[value="0"]'));
  assert.deepEqual(await camera(), before);
  console.log(JSON.stringify({ densityLabels: counts }));
}

async function verifyPhone() {
  const page = await mapPage({ viewport: { width: 440, height: 956 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  // Same map area as the two Beijing reports, retaining Local Web's UI zoom.
  await page.addStyleTag({ content: '.map-wrap { width: 432px !important; height: 548px !important; align-self: start !important; }' });
  await page.waitForFunction(() => window.app.map.getSize().equals(L.point(430, 546)));
  for (const [lat, lon, zoom] of [[39.71447, 115.77747, 6.64868], [40.04626, 116.37614, 9.08774]]) {
    await page.evaluate(([lat, lon, zoom]) => {
      window.app.map.setView([lat, lon], zoom, { animate: false });
    }, [lat, lon, zoom]);
    await page.waitForFunction(zoom => window.app.state.navOverlayDrawZoom === Math.round(zoom)
      && !window.app.state.navOverlayAbortController
      && document.querySelector('svg.nav-symbol-surface > path[marker-mid][d]:not([d=""])'), zoom);
    const ink = await page.evaluate(measureLettering);
    console.log(JSON.stringify({ zoom, ink }));
    assert.ok(ink.batches > 1 && ink.batches < 12 && ink.glyphs === ink.expected);
    assert.ok(ink.fonts.airport >= 11 && ink.fonts.airway >= 9);
    assert.ok(ink.maxError < 1 && ink.targets.badge && ink.targets.point && ink.missed === 0);
    assert.ok(ink.symbols >= (zoom > 9 ? 80 : 20));
    assert.ok(ink.visible >= (zoom > 9 ? 70 : 35) && ink.overlaps <= 3);
  }
  await page.evaluate(() => {
    window.app.applyThemeMode('night');
    window.app.applyDarkMapEnabled(true);
  });
  await page.waitForFunction(() => window.app.navigation.scene?.dark && !window.app.state.navOverlayAbortController);
  // AA129 and AA461 project to the same pixel at this level. The visible
  // identifier and the triangle should both open AA129, including in dark mode.
  const fix = await page.evaluate(() => {
    const { navigation, map } = window.app;
    const item = navigation.scene.labels.find(i => i.drawn && i.text === 'AA129');
    const anchor = map.latLngToContainerPoint(item.latlng);
    const center = anchor.add([item.offsetX + item.sprite.width / 2, item.offsetY + item.sprite.height / 2]);
    const node = navigation.labels.ink.batches.get('terminal').node;
    const ctx = document.createElement('canvas').getContext('2d');
    const style = getComputedStyle(node);
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.textRendering = 'geometricPrecision';
    const metrics = ctx.measureText(item.text);
    return {
      marker: navigation.pick(anchor)?.point?.ident, label: navigation.pick(center)?.point?.ident,
      triangle: document.querySelector('#nav-pin-small-waypoint path').getBBox().height,
      cap: metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent,
      font: parseFloat(style.fontSize),
    };
  });
  console.log(JSON.stringify({ aa129: fix }));
  assert.ok(fix.marker === 'AA129' && fix.label === 'AA129' && fix.font >= 7 && fix.font < 8);
  assert.ok(fix.cap > 0 && fix.cap < fix.triangle);
  const station = await page.evaluate(() => {
    const { map, mapViewportMetrics, navigation } = window.app;
    const { mapRect, scaleX, scaleY } = mapViewportMetrics();
    const item = navigation.scene.labels.find(item => item.drawn && item.text === 'SZY');
    const point = map.latLngToContainerPoint(item.latlng);
    return {
      x: mapRect.left + (point.x + item.offsetX + item.sprite.width / 2) * scaleX,
      y: mapRect.top + (point.y + item.offsetY + item.sprite.height / 2) * scaleY,
    };
  });
  await page.touchscreen.tap(station.x, station.y);
  await page.waitForFunction(() => window.app.state.activeNavPopup?.point?.ident === 'SZY');
  await page.evaluate(() => {
    window.app.map.closePopup();
    window.app.applyThemeMode('day');
    window.app.applyDarkMapEnabled(false);
  });
  await page.waitForFunction(() => window.app.navigation.scene?.dark === false && !window.app.state.navOverlayAbortController);
  const held = await page.evaluate(() => window.navplannerPerformanceProbe.runHeldMapInteraction({ type: 'zoom', holdMs: 330 }));
  console.log(JSON.stringify({ phoneHeld: held.held }));
  assert.ok(held.passed && held.held.airwayAnchors.samples > 0);
  await verifyFrankfurt(page);
  await verifyOverlayDensity(page);
  const overview = await page.evaluate(async () => {
    const { map, navigation, state, refreshNavOverlay, applyOverlayDensity } = window.app;
    const counts = [];
    applyOverlayDensity(2, { persist: false });
    for (const zoom of [4, 5.49, 5.51, 6, 8.49, 8.51, 12]) {
      map.setView([35.75, 93.75], zoom, { animate: false });
      await refreshNavOverlay();
      for (let i = 0; i < 180 && (state.navOverlayLabelStats?.zoom !== zoom ||
          state.navOverlayBuildMetrics?.density !== 2); i++) await new Promise(requestAnimationFrame);
      if (state.navOverlayLabelStats?.zoom !== zoom) throw new Error(`Unsettled z${zoom}`);
      const hits = navigation.scene.labels.filter(item => item.drawn && item.airway
        && map.getBounds().contains(item.latlng) && navigation.pick(map.latLngToContainerPoint(item.latlng))?.label === item);
      counts.push({ zoom, hits: hits.length, l888: hits.some(item => item.text === 'L888') });
    }
    applyOverlayDensity(0, { persist: false });
    return counts;
  });
  console.log(JSON.stringify({ overview }));
  assert.ok(overview.every(view => view.hits > 0 && (view.zoom < 5 || view.l888)));
  await checkCallouts(page);
  await page.close();
}

try {
  const page = await mapPage({ viewport: { width: 1800, height: 1100 } });
  const timings = await page.evaluate(async () => {
    const { runNavigationRendering } = await import('/diagnostics/rendering.js');
    return runNavigationRendering();
  });
  console.log(JSON.stringify(timings));
  assert.ok(timings.every(entry => entry.covered));
  if (!process.env.SIMNAV_TIMINGS_ONLY) {
    const terminal = timings.find(view => view.name === 'terminal');
    assert.ok(terminal.labels > 500 && terminal.labels < 1100);
    const verifyDrag = (result, withLabels = true) => {
      const g = result.gesture;
      assert.ok(result.covered && g?.dragEvents >= 100 && g.samples >= 90);
      assert.equal(g.prematureEnds, 0);
      assert.ok(g.maxAnchorErrorPx < 1, `Pointer drifted ${g.maxAnchorErrorPx}px`);
      assert.equal(g.maxCanvasGapPx, 0);
      if (withLabels) assert.ok(g.minLabels > 0);
    };
    verifyDrag(timings.at(-1));
    const pick = async type => {
      const target = await page.evaluate(type => {
        const { map, navigation, mapViewportMetrics } = window.app;
        const { mapRect, scaleX, scaleY } = mapViewportMetrics();
        const size = map.getSize();
        for (let y = 90; y < size.y - 90; y += 5) {
          for (let x = 110; x < size.x - 110; x += 5) {
            // Browser clicks are integer client pixels. Resolve that exact
            // pixel, not a nearby subpixel on the edge of a dense hit area.
            const clientX = Math.round(mapRect.x + x * scaleX);
            const clientY = Math.round(mapRect.y + y * scaleY);
            const hit = navigation.pick(map.mouseEventToContainerPoint({ clientX, clientY }));
            if (!hit?.[type] || Boolean(hit.label) !== (type === 'label')) continue;
            if (type === 'label' && !hit.airway) continue;
            return { x: clientX, y: clientY, ident: hit.airway?.name || hit.point.ident };
          }
        }
      }, type);
      assert.ok(target, `No ${type} hit`);
      await page.mouse.click(target.x, target.y);
      await page.waitForFunction(ident => window.app.state.activeNavPopup?.point?.ident === ident, target.ident, { timeout: 3000 });
      const selected = await page.evaluate(() => {
        const { map, state } = window.app;
        map.closePopup();
        return state.selectedNavAirway;
      });
      if (type !== 'point') assert.equal(selected, target.ident);
      await page.waitForTimeout(350);
      return target.ident;
    };
    const badge = await pick('label');
    const point = await pick('point');
    const focus = page.locator('.nav-focus-target');
    await focus.focus();
    await focus.press('ArrowRight');
    const keyboard = await focus.getAttribute('aria-label');
    assert.ok(keyboard);
    await focus.press('Enter');
    await page.waitForFunction(ident => window.app.state.activeNavPopup?.point?.ident === ident, keyboard, { timeout: 3000 });
    await page.evaluate(() => { window.app.map.closePopup(); });
    await page.waitForTimeout(400);
    const toggles = await page.evaluate(() => {
      const { state, navigation } = window.app;
      const previous = state.navOverlayVersion;
      const result = [];
      for (const key of ['route', 'terminalWaypoints', 'otherWaypoints']) {
        const button = document.querySelector(`[data-map-overlay="${key}"]`);
        const items = [...navigation.scene.labels, ...navigation.scene.symbols].filter(item => item.group === key);
        const count = () => items.filter(item => item.drawn).length;
        const before = count();
        button.click();
        const hidden = count();
        button.click();
        result.push({ key, before, hidden, restored: count() });
      }
      return { result, fetched: state.navOverlayVersion !== previous };
    });
    assert.ok(!toggles.fetched && toggles.result.every(t => t.before > 0 && !t.hidden && t.restored === t.before));
    await page.evaluate(() => window.app.map.setView([28.6, 104], 4, { animate: false }));
    await page.waitForFunction(() => window.app.state.navOverlayDrawZoom === 4 && !window.app.state.navOverlayAbortController);
    const line = await pick('airway');
    const mixed = await page.evaluate(async () => {
      const { elements, state, map, buildRoute, updateRunwayChoice, activateProcedureOverview, drawFR24TrackPoints, fr24TrackLayerGroup } = window.app;
      elements.departureInput.value = 'LGAV';
      elements.arrivalInput.value = 'EDDM';
      await buildRoute({ forceAuto: true });
      updateRunwayChoice('arrival', 'RW08R');
      await activateProcedureOverview('arrival', 'star');
      const points = Array.from({ length: 5000 }, (_, i) => ({
        lat: 47.7 + i / 5000, lon: 11.2 + i / 5000 + 0.25 * Math.sin(i / 500), altitude_ft: 18000 - i,
      }));
      const start = performance.now();
      drawFR24TrackPoints(points, { fitBounds: false, recordHistory: false });
      const trackMs = performance.now() - start;
      await new Promise(resolve => setTimeout(resolve, 600));
      const sample = await window.navplannerPerformanceProbe.runHeldMapInteraction({ type: 'zoom', prepareZoom: 8, holdMs: 330 });
      return { trackMs, track: state.fr24TrackPayload?.track_points.length, layers: fr24TrackLayerGroup.getLayers().length,
        route: state.currentRoutePayload?.points.length, stars: state.procedureOverview?.payload?.procedures.length,
        held: sample.passed, zoom: map.getZoom() };
    });
    console.log(JSON.stringify({ badge, point, keyboard, line, toggles, mixed }));
    assert.ok(mixed.track === 5000 && mixed.layers > 0 && mixed.layers <= 2 && mixed.route === 30 && mixed.stars === 10 && mixed.held);
    await page.evaluate(() => window.app.map.setView([48.32, 11.78], 9, { animate: false }));
    await page.waitForFunction(() => window.app.state.navOverlayDrawZoom === 9 && !window.app.state.navOverlayAbortController);
    if (process.env.SIMNAV_VECTOR === '1') {
      // Use the active offline package, not the public CDN. A CSS-transformed
      // still image must not pass as a live GL camera during the gesture.
      await page.evaluate(() => document.querySelector('button[data-map-source-choice="offline"]').click());
      await page.waitForFunction(() => document.querySelector('.vector-maplibre-base.is-visible')
        && window.app.vectorMap?.loaded() && window.app.vectorMap.queryRenderedFeatures().length);
      await page.evaluate(() => {
        const { vectorMap, map } = window.app;
        const zooms = new Set();
        const positions = new Set();
        function sample() {
          if (!map.dragging.moving()) return;
          zooms.add(vectorMap.getZoom());
          positions.add(vectorMap.getCenter().lng);
        }
        vectorMap.on('render', sample);
        window.finishVectorProbe = () => {
          vectorMap.off('render', sample);
          return { zooms: zooms.size, positions: positions.size,
            zoomError: Math.abs(vectorMap.getZoom() + 1 - map.getZoom()) };
        };
      });
    }
    const rect = await page.locator('#map').boundingBox();
    const move = (x, y) => page.mouse.move(Math.round(rect.x + x * rect.width), Math.round(rect.y + y * rect.height));
    await move(0.18, 0.44);
    await page.evaluate(async () => {
      const { measureDrag } = await import('/diagnostics/rendering.js');
      window.dragResult = measureDrag('mixed-real-mouse', () => new Promise(resolve => { window.finishDragProbe = resolve; }));
    });
    await page.waitForFunction(() => window.finishDragProbe);
    await page.mouse.down();
    for (let i = 1; i <= 120; i++) {
      const x = i <= 42 ? 0.18 + 0.62 * i / 42
        : i <= 95 ? 0.8 - 0.65 * (i - 42) / 53 : 0.15 + 0.43 * (i - 95) / 25;
      await move(x, 0.44 + 0.21 * Math.sin(i * 0.08));
      if (i >= 50 && i < 76) await page.mouse.wheel(0, i < 63 ? -12 : 12);
    }
    await page.mouse.up();
    const drag = await page.evaluate(() => {
      window.finishDragProbe();
      return window.dragResult;
    });
    console.log(JSON.stringify(drag));
    verifyDrag(drag);
    if (process.env.SIMNAV_VECTOR === '1') {
      const vector = await page.evaluate(() => window.finishVectorProbe());
      console.log(JSON.stringify({ vector }));
      assert.ok(vector.zooms > 2 && vector.positions > 10 && vector.zoomError < 1e-6);
    }
    const mixedPoint = await pick('point');
    assert.ok(mixedPoint);
    console.log(JSON.stringify({ mixedPoint }));
    if (process.env.SIMNAV_VECTOR === '1') {
      await page.evaluate(() => document.querySelector('button[data-map-source-choice="online"]').click());
    }
    for (const [name, center, zoom] of [['wrapped-world', [0, -160], 2], ['world-origin', [20, 104], 0]]) {
      await page.evaluate(({ center, zoom }) => {
        window.app.map.setView(center, zoom, { animate: false });
      }, { center, zoom });
      await page.waitForFunction(zoom => window.app.state.navOverlayDrawZoom === zoom && !window.app.state.navOverlayAbortController, zoom);
      const wrap = await page.evaluate(async name => {
        const { measureDrag } = await import('/diagnostics/rendering.js');
        return measureDrag(name);
      }, name);
      console.log(JSON.stringify(wrap));
      verifyDrag(wrap, false);
    }
    await page.close();
    await verifyPhone();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
