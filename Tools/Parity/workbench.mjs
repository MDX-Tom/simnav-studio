// UI regression against a disposable 2608/1 Local Web instance. All online
// dependencies are replaced; database search, overlays and planning stay real.
import assert from 'node:assert/strict';
import { checkPlanFlow, checkRouteExchange, checkOfflineLifecycle, checkPlanRebuild, checkMobileWorkflows, checkQueryWorkflow, checkWorkspaceRecovery } from './workflow_checks.mjs';
import { checkCalculate } from './calculate_checks.mjs';
import { createRequire } from 'node:module';

checkRouteExchange();

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SIMNAV_ORIGIN || 'http://127.0.0.1:8010';
assert.equal(new URL(origin).hostname, '127.0.0.1');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });

async function checkDatabasePicker(page) {
  const result = await page.evaluate(async () => {
    const { state, elements } = await import('/app.js');
    // Opening Settings loads the compact database list. Its status must not
    // erase the header identity needed for native workspace persistence.
    const header = await (await fetch('/api/header')).json();
    const sameHeader = Boolean(header.database_revision)
      && state.databaseStatus?.database_revision === header.database_revision
      && state.databaseStatus?.current_airac === header.current_airac;
    const original = state.databaseStatus;
    const generation = state.databaseGeneration;
    const button = elements.selectDatabaseButton;
    let requests = 0;
    // Match the no-reply WebKit bridge: presenting Files is not an import result.
    window.webkit = { messageHandlers: { navplanner: { postMessage({ type }) {
      if (type === 'selectDatabase') requests++;
    } } } };
    try {
      button.click();
      button.click();
      await Promise.resolve();
      const whileOpen = { requests, disabled: button.disabled };
      const complete = window.navplannerNativeDatabaseSelected;
      await complete({ local_status: 'cancelled' });
      const cancelled = !button.disabled && state.databaseStatus === original;
      button.click();
      await complete({ local_status: 'picker_unavailable', error: true });
      const unavailable = !button.disabled && state.databaseStatus === original;
      button.click();
      await complete({ local_status: 'import_failed', error: true });
      const failed = !button.disabled && state.databaseStatus === original && generation === state.databaseGeneration;
      button.click();
      await complete({ local_status: 'ready', database_name: 'selected.sqlite' });
      const imported = !button.disabled && state.databaseStatus?.local_status === 'ready'
        && state.databaseGeneration === generation + 1;
      return { sameHeader, whileOpen, cancelled, unavailable, failed, imported, requests };
    } finally {
      delete window.webkit;
    }
  });
  assert.deepEqual(result, {
    sameHeader: true, whileOpen: { requests: 1, disabled: true }, cancelled: true, unavailable: true,
    failed: true, imported: true, requests: 4,
  });
}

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
      if (url.hostname === 'tiles.openfreemap.org' && path.startsWith('/styles/')) {
        probe.styleAttempts = (probe.styleAttempts || 0) + 1;
        if (probe.styleAttempts === 1) await new Promise(resolve => { probe.releaseStyle = resolve; });
        return new Response('{}', { status: 503 });
      }
      if (path === '/api/map-cache/clear' || path === '/api/fr24/cache/clear') {
        return Response.json({}, { status: probe.resetFails ? 503 : 200 });
      }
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
  const checkAeroStart = async () => {
    await page.waitForFunction(() => Boolean(probe.releaseStyle));
    assert.deepEqual(await page.evaluate(async () => {
      const { state, baseLayers, map } = await import('/app.js');
      return [state.baseMap, document.querySelector('button[data-online-map-provider][aria-checked="true"]').dataset.onlineMapProvider,
        map.hasLayer(baseLayers.terrain)];
    }), ['aero', 'aero', false]);
  };
  await checkAeroStart();
  await page.evaluate(() => probe.releaseStyle());
  await page.waitForFunction(() => document.documentElement.dataset.onlineMapProvider === 'arcgis');
  assert.equal(await page.evaluate(() => probe.styleAttempts), 2);
  assert.equal(await page.evaluate(() => localStorage.getItem('navplannerOnlineMapProvider')), null);
  await page.evaluate(() => document.querySelector('button[data-online-map-provider="arcgis"]').click());
  assert.equal(await page.evaluate(() => localStorage.getItem('navplannerOnlineMapProvider')), 'arcgis');
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.onlineMapProvider === 'arcgis');
  assert.equal(await page.evaluate(() => localStorage.getItem('navplannerOnlineMapProvider')), 'arcgis');
  assert.equal(await page.evaluate(() => probe.styleAttempts || 0), 0);
  await page.evaluate(() => localStorage.setItem('navplannerOnlineMapProvider', 'obsolete'));
  await page.reload();
  await checkAeroStart();
  await page.evaluate(() => {
    document.querySelector('button[data-online-map-provider="openstreetmap"]').click();
    probe.releaseStyle();
  });
  await page.waitForFunction(() => document.documentElement.dataset.onlineMapProvider === 'openstreetmap');
  assert.equal(await page.evaluate(() => probe.styleAttempts), 1);
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.onlineMapProvider === 'openstreetmap');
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
  const previews = await page.evaluate(async () => {
    const app = await import('/app.js');
    const { state, elements } = app;
    elements.departureInput.value = 'LGAV';
    elements.arrivalInput.value = 'EDDM';
    await app.buildRoute({ forceAuto: true });
    app.updateRunwayChoice('arrival', 'RW08R');
    const snapshot = () => JSON.stringify([elements.departureInput.value, elements.arrivalInput.value,
      elements.routeInput.value, state.currentRoutePayload, state.selectedRunways, state.selectedProcedures,
      state.departureAirport?.airport_identifier, state.arrivalAirport?.airport_identifier]);
    const before = snapshot();
    const original = window.fetch;
    const routeRequests = [];
    window.fetch = async (input, init) => {
      const url = new URL(input.url || input, location.href);
      if (url.pathname === '/api/airport/NGQ') return Response.json({}, { status: 404 });
      if (url.pathname === '/api/fr24/download') {
        return Response.json({ track_points: [{ lat: 39, lon: 120 }, { lat: 38, lon: 118 }] });
      }
      if (url.pathname.startsWith('/api/route/')) routeRequests.push(url.pathname + url.search);
      return original(input, init);
    };
    const flightKey = (dest, status = 'Scheduled') => {
      app.renderFR24Flights([{ status, flight: 'SIM131', fr24_id: 'fixture',
        origin_iata: dest === 'MUC' ? 'FRA' : 'LXA', dest_iata: dest }]);
      return state.fr24Flights.keys().next().value;
    };
    app.drawFR24TrackPoints([{ lat: 20, lon: 10 }, { lat: 21, lon: 12 }], { fitBounds: false });
    const track = state.fr24TrackPayload;
    await app.downloadAndDrawFR24Track(flightKey('NGQ'));
    const missing = elements.fr24QueryStatus.textContent.includes('NGQ') && snapshot() === before;
    await app.matchFR24FlightTrack(flightKey('NGQ', 'Landed'));
    const protectedPlan = state.fr24TrackPayload === track && snapshot() === before && !routeRequests.length;
    await app.downloadAndDrawFR24Track(flightKey('NGQ', 'Landed'));
    const playback = state.fr24TrackPayload?.planned === false && state.fr24TrackPayload !== track
      && state.fr24TrackPayload.track_points.length === 2 && elements.fr24QueryStatus.textContent.includes('NGQ')
      && snapshot() === before && !routeRequests.length;
    await app.downloadAndDrawFR24Track(flightKey('MUC'));
    const valid = state.fr24TrackPayload?.planned && snapshot() === before &&
      /EDDF.*EDDM/.test(elements.fr24QueryStatus.textContent) && routeRequests.length === 1 &&
      routeRequests[0].includes('departure=EDDF&arrival=EDDM') && routeRequests[0].includes('arrival_runway=ALL');
    let release;
    const blocked = new Promise(started => {
      probe.delay = path => {
        if (path.startsWith('/api/route/resolve?')) return new Promise(resolve => {
          release = resolve;
          started();
        });
      };
    });
    const pending = app.downloadAndDrawFR24Track(flightKey('MUC'));
    await Promise.race([blocked, pending.then(() => { throw new Error('Preview did not reach route lookup'); })]);
    elements.fr24ClearTrackButton.click();
    release();
    await pending;
    window.fetch = original;
    probe.delay = async () => {};
    return { missing, protectedPlan, playback, valid, cancelled: !state.fr24TrackPayload && snapshot() === before };
  });
  assert.deepEqual(previews, { missing: true, protectedPlan: true, playback: true, valid: true, cancelled: true });
  const recovery = await page.evaluate(async () => {
    const { state, map, baseLayers } = await import('/app.js');
    const fetchBefore = window.fetch;
    const pending = [];
    window.fetch = (resource, options) => {
      if (String(resource).endsWith('/telemetry/state')) return new Promise(resolve => pending.push(resolve));
      return fetchBefore(resource, options);
    };
    const mode = name => document.querySelector(`[data-telemetry-mode="${name}"]`).click();
    const position = lat => Response.json({ connected: true, active: true, lat, lon: 104 });
    mode('live');
    mode('off');
    mode('live');
    pending[1](position(28));
    await new Promise(requestAnimationFrame);
    pending[0](position(19));
    await new Promise(requestAnimationFrame);
    const latitude = state.liveTelemetry?.lat;
    mode('off');
    window.fetch = fetchBefore;
    // Even when the empty catalogue is known before the click, switching
    // offline must detach the previously visible online tile layer.
    state.offlineMapStatus = { resources: [] };
    document.querySelector('[data-map-source-choice="offline"]').click();
    return { latitude, base: state.baseMap, online: map.hasLayer(baseLayers.terrain), maxZoom: map.getMaxZoom() };
  });
  assert.deepEqual(recovery, { latitude: 28, base: 'offline', online: false, maxZoom: 20 });
  await checkOfflineLifecycle(page);
  const inks = await page.evaluate(async () => {
    const app = await import('/app.js');
    app.applyThemeMode('day', { persist: false });
    app.applyDarkMapEnabled(false, { persist: false });
    app.drawFR24TrackPoints([{ lat: 0, lon: 0 }, { lat: 1, lon: 1 }], { fitBounds: false, recordHistory: false });
    const mainColor = () => app.fr24TrackLayerGroup.getLayers().at(-1).options.color;
    const bright = mainColor();
    app.applyThemeMode('night', { persist: false });
    const blank = mainColor();
    const emptyCanvas = getComputedStyle(app.map.getContainer()).backgroundColor;
    app.applyDarkMapEnabled(true, { persist: false });
    const dark = mainColor();
    if (getComputedStyle(app.map.getContainer()).backgroundColor !== emptyCanvas || emptyCanvas !== 'rgb(11, 20, 32)') {
      throw Error('No offline tiles: the canvas itself must stay dark in Night mode');
    }
    if (dark !== blank) throw new Error('Night blank basemap ink must not depend on the tile preference');
    document.documentElement.dataset.platform = 'ios';
    const filters = ['.offline-map-dialog', '.offline-map-backdrop'].map(
      selector => getComputedStyle(document.querySelector(selector)).backdropFilter);
    const icon = getComputedStyle(document.querySelector('.overlay-icon-fr24')).stroke;
    return { bright, dark, filters, icon };
  });
  assert.notEqual(inks.bright, inks.dark);
  assert.notEqual(inks.icon, 'rgb(5, 5, 5)');
  assert.deepEqual(inks.filters, ['none', 'none']);
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.mapSource === 'offline');
  assert.equal(await page.evaluate(() => Boolean(probe.releaseStyle)), false);
  await page.evaluate(async () => {
    const { setDetailTab, elements } = await import('/app.js');
    setDetailTab('settings');
    window.confirm = () => true;
    probe.resetFails = true;
    elements.resetAllSettingsButton.click();
    const dialog = document.getElementById('resetReview');
    const submit = dialog.querySelector('.primary-button');
    if (!submit.disabled || dialog.querySelector(':checked')) throw Error('Reset requires explicit choices');
    for (const choice of dialog.querySelectorAll('input:enabled')) choice.click();
    submit.click();
  });
  await page.waitForFunction(() => !document.querySelector('#resetAllSettingsButton').disabled);
  assert.equal(await page.evaluate(() => localStorage.getItem('navplannerOnlineMapProvider')), 'openstreetmap');
  await page.evaluate(() => {
    localStorage.setItem('simnavLogKeepOnMap', 'true');
    localStorage.setItem('simnavLogColorMode', 'speed');
    probe.resetFails = false;
    const dialog = document.querySelector('#resetReview');
    if (!dialog.open || !dialog.querySelector('input[value="map"]').checked) throw Error("Failed domain not restartable");
    if (dialog.querySelector('input[value="log"]').checked) throw Error("Completed log was reselected");
    dialog.querySelector('input[value="log"]').checked = true;
    dialog.querySelector('.primary-button').click();
  });
  await checkAeroStart();
  await page.waitForFunction(() => !document.querySelector('#resetAllSettingsButton').disabled);
  await page.locator('#resetReview .ghost-button').click();
  assert.equal(await page.evaluate(() => localStorage.getItem('navplannerOnlineMapProvider')), null);
  assert.deepEqual(await page.evaluate(() => [
    localStorage.getItem('simnavLogKeepOnMap'), localStorage.getItem('simnavLogColorMode'),
  ]), [null, null]);
  await checkDatabasePicker(page);
  await checkPlanFlow(page);
  await checkWorkspaceRecovery(browser, origin);
  await checkPlanRebuild(page);
  await checkCalculate(browser);
  await checkQueryWorkflow(browser, origin);
  await checkMobileWorkflows(browser, origin);
  assert.deepEqual(errors, []);
  console.log({ races, results, previews, recovery });
} finally {
  await browser.close();
}
