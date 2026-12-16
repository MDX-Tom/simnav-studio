// UI regression against a disposable 2608/1 Local Web instance. All online
// dependencies are replaced; database search, overlays and planning stay real.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SIMNAV_ORIGIN || 'http://127.0.0.1:8010';
assert.equal(new URL(origin).hostname, '127.0.0.1');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1800, height: 1100 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const original = window.fetch;
    window.probe = { weatherFailed: false, overlays: [], delay: async () => {} };
    window.fetch = async (resource, init) => {
      const url = new URL(resource.url || resource, location.href);
      const path = url.pathname;
      if (url.origin !== location.origin || path.startsWith('/api/terrain/') || path.includes('/access/probe')) {
        return new Response('{}', { status: 503 });
      }
      if (/^\/api\/map-cache\/[^/]+\//.test(path)) {
        return new Response('', { headers: { 'X-Map-Cache': 'PENDING' } });
      }
      if (path.includes('/weather/')) {
        if (probe.weatherFailed) return new Response('{}', { status: 503 });
        return Response.json(url.searchParams.get('latitude').split(',').map((lat, i) => ({
          latitude: Number(lat), longitude: 0,
          hourly: {
            time: [new Date().toISOString()], wind_speed_300hPa: [0], wind_direction_300hPa: [0],
            cloud_cover_300hPa: [null], wind_speed_400hPa: [null], pressure_msl: [i === 0 ? null : 1013],
          },
        })));
      }
      if (path.endsWith('/manual-history')) {
        return Response.json({ flights: ['未起飞', 'not departed', 'Scheduled', 'Cancelled', 'Landed'].map((status, i) => ({
          flight: 'CA1519', callsign: 'CCA1519', fr24_id: `history-${i}`, status,
        })) });
      }
      if (path.endsWith('/nav-overlay')) probe.overlays.push(url.search);
      const response = await original(resource, init);
      await probe.delay(path + url.search);
      return response;
    };
  });
  await page.goto(origin);
  await page.waitForFunction(() => window.navplannerPerformanceProbe?.snapshot().navOverlay?.counts);
  const parsed = await page.evaluate(() => {
    const api = window.SimNavRuntime;
    return [
      api.parseFR24CSV('lat,lon\n,8\n0,0\n4,5'),
      api.parseGPX('<gpx><trkpt lon="12"/><trkpt lat="0" lon="0"/><trkpt lat="4" lon="5"/></gpx>'),
      api.parseKML('<kml><coordinates>1,,1 0,0 5,4</coordinates></kml>'),
    ].map(track => track.track_points);
  });
  for (const track of parsed) assert.deepEqual(track, [{ lat: 0, lon: 0 }, { lat: 4, lon: 5 }]);
  const races = await page.evaluate(async () => {
    const { map, state, elements, searchEntities, loadAirportIntoPanel } = await import('/app.js');
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    probe.delay = path => /q=ZB$|airport\/ZBAA$/.test(path) && pause(350);
    const input = elements.departureInput;
    input.focus();
    input.value = 'ZB';
    const slow = searchEntities(input, elements.departureResults);
    await pause(40);
    input.value = 'ZSSS';
    await searchEntities(input, elements.departureResults);
    await slow;
    const suggestions = !elements.departureResults.classList.contains('hidden');
    const first = loadAirportIntoPanel('ZBAA', 'departure').catch(error => error.name);
    await pause(40);
    await loadAirportIntoPanel('ZSSS', 'departure');
    await first;
    const airport = state.departureAirport?.airport_identifier;
    let release;
    let blocked = false;
    probe.overlays = [];
    probe.delay = async path => {
      if (!blocked && path.includes('nav-overlay') && path.includes('zoom=8')) {
        blocked = true;
        await new Promise(resolve => { release = resolve; });
      }
    };
    map.setView([39.9, 116.4], 8, { animate: false });
    for (let i = 0; i < 100 && !blocked; i++) await pause(50);
    if (!blocked) throw new Error('Did not intercept the first z8 response');
    map.panBy([1500, 0], { animate: false });
    release();
    for (let i = 0; i < 60; i++) {
      await pause(50);
      if (state.navOverlayDrawZoom === 8 && state.navOverlayDrawBounds?.east >= map.getBounds().getEast()) break;
    }
    return { airport, suggestions, requests: probe.overlays.length,
      covered: state.navOverlayDrawZoom === 8 && state.navOverlayFetchBounds?.east >= map.getBounds().getEast() };
  });
  assert.equal(races.airport, 'ZSSS');
  assert.ok(races.suggestions && races.requests >= 2 && races.covered);
  const results = await page.evaluate(async () => {
    const app = await import('/app.js');
    const { state, elements } = app;
    const wait = async predicate => {
      for (let i = 0; i < 100; i++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      throw new Error(`Condition not reached: ${predicate}`);
    };
    app.setDetailTab('query');
    elements.departureInput.value = '';
    elements.arrivalInput.value = '';
    elements.fr24ManualHistoryInput.value = 'CA1519';
    elements.fr24ManualHistoryButton.click();
    await wait(() => state.fr24Flights.size === 5 && !elements.fr24ManualHistoryButton.disabled);
    const matchDisabled = Array.from(elements.fr24FlightList.querySelectorAll('[data-fr24-action="match"]'), el => el.disabled);
    elements.departureInput.value = 'ELKUR';
    elements.arrivalInput.value = 'ZSSS';
    elements.routeInput.value = 'YQG';
    await app.buildRoute();
    const pointCount = state.currentRoutePayload?.points.length;
    const ident = elements.departureAirportIdent.textContent;
    elements.departureInput.value = 'LGAV';
    elements.arrivalInput.value = 'EDDM';
    await app.buildRoute({ forceAuto: true });
    app.updateRunwayChoice('arrival', 'RW08R');
    await app.activateProcedureOverview('arrival', 'star');
    const stars = state.procedureOverview?.payload?.procedures?.length;
    const hiddenPaths = elements.calcWeatherProfileSvg.querySelectorAll('path').length;
    app.setDetailTab('calculate');
    await wait(() => state.calculateProfileData?.weatherOnline && state.calculateOnlineWeather?.source === 'ecmwf');
    const first = state.calculateOnlineWeather.points[0];
    const missingPressure = !Number.isFinite(first.qnhHpa);
    probe.weatherFailed = true;
    document.querySelector('[data-calc-weather-source="gfs"]').click();
    await wait(() => state.calculateOnlineWeatherError && !state.calculateProfileData?.weatherOnline);
    const staleWeather = state.calculateProfileData?.weatherMeta;
    probe.weatherFailed = false;
    app.setDetailTab('airport');
    app.setDetailTab('calculate');
    await wait(() => state.calculateOnlineWeather?.source === 'gfs' && state.calculateProfileData?.weatherOnline);
    const routePoints = state.currentRoutePayload.points.length;
    const terrainBefore = state.calculateTerrainPendingTiles.size;
    document.querySelector('.track-history-clear').click();
    await wait(() => !state.currentRoutePayload && !state.calculateTerrainPendingTiles.size && !state.calculateTerrainActiveCount);
    document.querySelector('.track-history-undo').click();
    const restored = state.currentRoutePayload?.points.length;
    document.querySelector('.track-history-redo').click();
    await wait(() => !state.currentRoutePayload && !state.calculateTerrainPendingTiles.size);
    return { pointCount, ident, matchDisabled, stars, hiddenPaths, missingPressure,
      wind: first.levels[300].speedKt, staleWeather, routePoints, terrainBefore, restored };
  });
  assert.deepEqual(results.matchDisabled, [true, true, true, true, false]);
  assert.equal(results.pointCount, 3);
  assert.equal(results.ident, 'ELKUR');
  assert.equal(results.stars, 10);
  assert.equal(results.hiddenPaths, 0);
  assert.ok(results.missingPressure && !results.staleWeather && results.wind === 0);
  assert.ok(results.terrainBefore > 0 && results.routePoints === 30 && results.restored === 30);
  assert.deepEqual(errors, []);
  console.log({ races, results });
} finally {
  await browser.close();
}
