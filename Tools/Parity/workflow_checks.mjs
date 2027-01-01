import assert from 'node:assert/strict';
import { waypointEntries, removeFixes, moveFix } from '../../NavPlanner/Resources/Web/pages/plan.js';
import { rankedRunways, windSummary, pressureSummary, temperatureSummary } from '../../NavPlanner/Resources/Web/pages/airport.js';
import { logMatchPoints, matchBody, trackSummary, normalizedFR24TrackPoints } from '../../NavPlanner/Resources/Web/shared/track-data.js';
import * as exchange from '../../NavPlanner/Resources/Web/shared/route-exchange.js';

export function checkRouteExchange() {
  function edit(text, remove, payload) {
    const tokens = text.split(' ');
    return removeFixes(tokens, waypointEntries(tokens, payload), remove).join(' ');
  }
  assert.equal(edit('AB12 EAST WEST', (_, i) => i === 2), 'AB12 EAST');
  assert.equal(edit('EAST *** WEST', (_, i) => !i), 'WEST');
  assert.equal(edit('EAST LAKES WEST', (_, i) => i === 1), 'EAST DCT WEST');
  assert.equal(edit('EAST LAKES LAKES WEST', e => e.ident === 'LAKES'), 'EAST DCT WEST');
  assert.equal(edit('EAST A1 LAKES WEST', (_, i) => i === 2, {
    legs: [{type:'fix',name:'A1'}],
  }), 'EAST A1 DCT WEST');
  const chain = 'EAST X1 WEST DCT LAKES *** STONE DCT OCEAN'.split(' ');
  const entries = waypointEntries(chain);
  assert.equal(moveFix(chain, entries, 3, 4).join(' '), 'EAST X1 WEST DCT LAKES *** OCEAN DCT STONE');
  assert.equal(moveFix(chain, entries, 1, 2).join(' '), 'EAST DCT LAKES DCT WEST *** STONE DCT OCEAN');
  assert.equal(moveFix(chain, entries, 0, 1).join(' '), 'WEST DCT EAST DCT LAKES *** STONE DCT OCEAN');
  const demo = exchange.prepareRouteProgress([{lat:60,lon:-60},{lat:60,lon:60}]);
  const sample = exchange.resolveAlongRouteProgress(demo, null, {demoProgressNm:demo.totalNm / 2});
  assert.ok(Math.abs(sample.position.lat - 73.8979) < 0.001 && Math.abs(sample.position.lon) < 1e-8);
  const legs = exchange.prepareRouteProgress([{lat:20,lon:179},{lat:20,lon:179},{lat:20,lon:-179}]);
  const middle = exchange.resolveAlongRouteProgress(legs, null, {demoProgressNm:legs.totalNm / 2});
  assert.equal(middle.legIndex, 1);
  assert.ok(Math.abs(middle.position.lon) > 179.999 && middle.position.lat > 20);
  const track = normalizedFR24TrackPoints([{lat:8,lon:-179},{lat:7,lon:178},{lat:7,lon:179,segment:1}]);
  assert.equal(trackSummary(track).segments, 2);
  assert.ok(trackSummary(track).dateLine);
  const long = Array.from({ length: 190000 }, (_, i) => ({ lat: i / 10000, lon: 1, segment: 1 }));
  const selected = logMatchPoints(long);
  assert.equal(selected.length, 180000);
  assert.deepEqual(selected.slice(0, 3600), long.slice(0, 3600));
  assert.deepEqual(selected.slice(-3600), long.slice(-3600));
  assert.ok(selected.every((point, i) => !i || point.lat > selected[i - 1].lat));
  for (const count of [43200, 86400, 100000, 180000]) {
    const source = Array.from({ length: count }, (_, i) => ({ lat:i / count, lon: -179.998253175861234, speed:440 }));
    const body = matchBody({ departure:'RJTT',arrival:'KSFO' }, source);
    const fixes = source.map(point => ({ ...point, segment: 1 }));
    assert.equal(logMatchPoints(fixes), fixes, 'A log within the transport budget must not be thinned');
    assert.ok(Buffer.byteLength(body) < 4 * 1024 * 1024);
    const { track_count, track_f64le } = JSON.parse(body);
    const data = Buffer.from(track_f64le, 'base64');
    assert.equal(track_count, count);
    assert.equal(data.length, 16 * count);
    for (let i = 0; i < count; i++) {
      assert.equal(data.readDoubleLE(16 * i), source[i].lat);
      assert.equal(data.readDoubleLE(16 * i + 8), source[i].lon);
    }
  }
  const runways = [
    { runway_identifier: 'RW27', runway_magnetic_bearing: 270, runway_true_bearing: 315 },
    { runway_identifier: 'RW32', runway_magnetic_bearing: 320, runway_true_bearing: 0 },
    { runway_identifier: 'RW36', runway_magnetic_bearing: 360, runway_true_bearing: null },
  ];
  const metar = { available:true, wind_dir_deg:0, wind_speed_kt:14, wind_gust_kt:19 };
  assert.equal(rankedRunways(runways, metar, true).best, 'RW32');
  assert.equal(rankedRunways(runways, { ...metar, wind_variable:true }).best, '');
  assert.equal(rankedRunways(runways, { ...metar, wind_speed_kt:0 }).best, '');
  assert.equal(windSummary(metar), '000° 14G19kt');
  assert.equal(windSummary({ wind_speed_kt:0, wind_dir_deg:null }), 'CALM');
  assert.equal(windSummary({ wind_speed_kt:null, wind_dir_deg:null }), '—');
  assert.equal(pressureSummary({ altimeter_hpa:null }, 'hpa'), 'QNH —');
  assert.equal(temperatureSummary(null), '—');
  assert.equal(temperatureSummary(0), '0°C');
  const points = ['TEST', 'EAST', 'WAY', 'WEST', 'NEXT'].map((ident, i) => ({
    ident, lat: 0, lon: [178, 179, 180, -179, -178][i], kind: i === 0 || i === 4 ? 'airport' : 'fix',
  }));
  const payload = { points, legs: [{ type: 'airway', name: 'X1', entry: 'EAST', exit: 'WEST' }] };
  const meta = {
    departure: 'TEST', arrival: 'NEXT', routeString: 'EAST X1 WEST', current_airac: '2608',
    selectedRunways: { departure: 'RW12', arrival: 'RW36L' },
    selectedProcedures: {
      sid: { airport: 'TEST', procedure: 'TEST1A', transition: 'EAST' },
      star: { airport: 'NEXT', procedure: 'NEXT2B', transition: 'WEST' },
      approach: { airport: 'NEXT', procedure: 'I36L', transition: 'FINAL' },
    },
  };
  assert.equal(exchange.formatStandardRouteString(null, { ...meta, selectedProcedures: {} }), 'TEST EAST X1 WEST NEXT');
  const fms = exchange.exportXPlaneFms(payload, meta);
  assert.ok(fms.startsWith('I\n1100 Version\nCYCLE 2608\n'));
  assert.ok(fms.includes('DEPRWY RW12\nSID TEST1A\nSIDTRANS EAST'));
  assert.ok(fms.includes('DESRWY RW36L\nSTAR NEXT2B\nSTARTRANS WEST\nAPP I36L\nAPPTRANS FINAL'));
  assert.ok(!exchange.exportXPlaneFms(payload, { ...meta, selectedRunways: { departure: 'ALL' } }).includes('RWALL'));
  const direct = { points: [points[0], points.at(-1)] };
  const formats = {
    pln: exchange.exportMSFSPln, fms: exchange.exportXPlaneFms, gpx: exchange.exportRouteGpx,
    geojson: exchange.exportRouteGeoJson, rte: exchange.exportPMDGRte,
    simnav: (_, item) => exchange.exportSimNavWorkspace({ ...item, route: item.routeString }),
  };
  for (const [ext, write] of Object.entries(formats)) {
    const parse = (p, info) => exchange.parseImportedFlightPlan('route.' + ext, write(p, info));
    const back = parse(payload, meta);
    assert.ok(back.ok, ext);
    assert.deepEqual([back.departure, back.arrival, back.route], ['TEST', 'NEXT', 'EAST X1 WEST'], ext);
    if (['fms','simnav','gpx','geojson'].includes(ext)) {
      assert.equal(back.runways.departure, 'RW12', ext);
      assert.equal(back.runways.arrival, 'RW36L', ext);
      assert.equal(back.selectedProcedures.star.transition, 'WEST', ext);
    }
    if (ext === 'pln') assert.equal(back.runways.departure, 'RW12');
    if (ext === 'fms') assert.equal(back.airacCycle, '2608');
    const plain = { ...meta, selectedProcedures: {}, selectedRunways: {}, routeString: 'DCT' };
    assert.equal(parse(direct, plain).route, 'DCT', ext + ' lost explicit direct');
    const custom = { ident: '5030N/02000W', kind: 'custom_fix', lat: 50.5, lon: -20 };
    const user = parse({ points: [points[0], custom, points.at(-1)] }, { ...plain, routeString: custom.ident });
    assert.equal(user.route, custom.ident, ext + ' coordinate');
  }
  const ref = exchange.prepareTrackReference([{lat:0,lon:0},{lat:0,lon:1}], () => false);
  const beyond = ref.nearest({lat:0,lon:2});
  assert.ok(beyond.outside && beyond.endpointM > 111000 && Math.abs(beyond.signedM) < 1e-6);
  assert.ok(ref.nearest({lat:1,lon:0.5}).signedM < -111000);
  assert.ok(ref.nearest({lat:-1,lon:0.5}).signedM > 111000);
}

export async function checkPlanFlow(page) {
  const result = await page.evaluate(async () => {
    const app = await import('/app.js');
    const { state, elements: el } = app;
    const results = {};
    const original = window.fetch;
    let hold = false, unblock, reached;
    let matchRequest;
    const wind = { available:true, wind_speed_kt:14, wind_dir_deg:null, wind_variable:true,
      altimeter_hpa:null, altimeter_inhg:null, flight_category:null, temp_c:null, dewpoint_c:null,
      observed_at:'2026-12-29T02:00:00Z' };
    window.fetch = async (resource, init) => {
      const path = new URL(resource.url || resource, location.href).pathname;
      if (path.endsWith('/weather/metar')) return Response.json(wind);
      if (path.endsWith('/route/track-match')) {
        matchRequest = JSON.parse(init.body);
        if (!hold) return Response.json({ error: 'offline test' }, { status: 400 });
      }
      if (hold && path.endsWith('/STALE1/ALL')) {
        const sid = state.selectedProcedurePayloads.sid;
        reached();
        return new Promise(resolve => { unblock = () => resolve(Response.json(sid)); });
      }
      if (hold && path.startsWith('/api/route/')) {
        reached();
        return new Promise(resolve => { unblock = () => resolve(Response.json({
          points: [{ident:'OLD',lat:30,lon:110},{ident:'PLAN',lat:40,lon:120}], legs:[], route_display:'OLD',
        })); });
      }
      return original(resource, init);
    };
    function edit(node, value) {
      node.value = value;
      node.dispatchEvent(new Event('input', { bubbles:true }));
    }
    const setAirports = (departure, arrival) => {
      edit(el.departureInput,departure);
      edit(el.arrivalInput,arrival);
      edit(el.routeInput,'');
    };
    try {
      state.airportMetarCache.clear();
      setAirports('ZSPD','ZBAA');
      const valid = await app.buildRoute({forceAuto:true});
      const old = state.currentRoutePayload;
      if (!old?.points?.length) throw Error('expected live navigation fixture');
      results.committed = valid?.status === 'committed';
      await Promise.all(state.airportMetarRequests.values());
      const metar = el.departureMetarCard.textContent;
      results.unknown = metar.includes('VRB 14kt') && !/000°|0°C|VFR|QNH 0/.test(metar)
        && !document.querySelector('#departureRunwayList .is-favorable-runway');
      const failed = await window.__simnavHandleShortcutRoute('ZSPD','BADICAO');
      results.rollback = failed === false && state.currentRoutePayload === old
        && el.arrivalInput.value === 'ZBAA' && !document.querySelector('#globalToastHost .is-success[data-channel=plan]');
      const wait = async (work, change) => {
        const blocked = new Promise(resolve => { reached = resolve; });
        hold = true;
        const pending = work();
        await Promise.race([blocked, pending.then(()=>{throw new Error('missing request')})]);
        change();
        unblock();
        hold = false;
        return pending;
      };
      const stale = await wait(()=>app.buildRoute({forceAuto:true}),()=>edit(el.routeInput, 'DRAFT'));
      results.stale = stale?.status === 'superseded' && el.routeInput.value === 'DRAFT' && state.currentRoutePayload === old;
      results.dirty = document.querySelector('#planExportFmsBtn').disabled;
      await wait(
        () => app.previewProcedure('sid', 'ZSPD', 'STALE1', 'ALL', {skipFitBounds:true}),
        () => { edit(el.departureInput,'ZSSS'); edit(el.departureInput,'ZSPD'); },
      );
      results.procedureOwner = state.selectedProcedures.sid?.procedure === old.selected_procedures.sid.procedure;
      edit(el.routeInput,'EAST X1 WEST DCT LAKES *** STONE DCT OCEAN');
      await new Promise(resolve=>setTimeout(resolve,220));
      edit(el.arrivalInput,'');
      const move = document.querySelector('[data-wp-action=up][data-wp-index="4"]');
      move?.click();
      results.editor = el.routeInput.value === 'EAST X1 WEST DCT LAKES *** OCEAN DCT STONE';
      // A direct operation on a blank or explicitly direct plan appends a
      // first fix, not the illegal "DCT FIX" form.
      const direct = document.createElement('button');
      direct.className = 'nav-popup-action';
      direct.dataset.routePointAction = 'dct';
      direct.dataset.routePointIdent = 'AB12';
      document.body.appendChild(direct);
      for (const text of ['', 'DCT']) {
        edit(el.routeInput, text);
        direct.click();
        results['directFirst' + text] = el.routeInput.value === 'AB12';
      }
      direct.remove();
      setAirports('RJTT','KSFO');
      app.drawFR24TrackPoints([{lat:36,lon:179.5},{lat:36.1,lon:-179.5},{lat:37,lon:-178.5}],{fitBounds:false});
      await app.matchCurrentFR24Track();
      results.wrapped = JSON.stringify(matchRequest?.track_points?.map(p=>p.lon))==='[179.5,-179.5,-178.5]';
      await wait(()=>app.matchCurrentFR24Track(),()=>el.fr24ClearTrackButton.click());
      results.cleared = !state.fr24TrackPayload && state.currentRoutePayload === old;
      const segments=window.SimNavRuntime.parseGPX('<gpx><trk><trkseg><trkpt lat="31" lon="120"/></trkseg><trkseg><trkpt lat="31.1" lon="120.1"/></trkseg></trk></gpx>');
      const kml=window.SimNavRuntime.parseKML('<kml><Placemark><MultiGeometry><LineString><coordinates>120,31 121,32</coordinates></LineString><LineString><coordinates>122,32 123,34</coordinates></LineString></MultiGeometry></Placemark></kml>');
      results.segments = segments.track_points[1].segment!==segments.track_points[0].segment &&
        kml.track_points.length===4 && kml.track_points[1].segment!==kml.track_points[2].segment;
      setAirports('LGAV','EDDM');
      await app.buildRoute({forceAuto:true});
      document.querySelector('.track-history-undo').click();
      results.undo = state.currentRouteAirports?.departure==='ZSPD' && el.departureInput.value==='ZSPD'
        && el.arrivalInput.value==='ZBAA' && state.currentRoutePayload?.points.length===old.points.length;
      return results;
    } finally {
      window.fetch = original;
    }
  });
  assert.deepEqual(Object.entries(result).filter(([,ok])=>!ok).map(([key])=>key), []);
}

export async function checkOfflineLifecycle(page) {
  const outcome = await page.evaluate(async () => {
    const app = await import('/app.js');
    const { elements, map, state, baseLayers } = app;
    const previous = window.fetch;
    const original = state.offlineMapStatus;
    const item = { id:'fixture-1', tile_id:'fixture-1~version', revision:'version',
      name:'fixture', kind:'raster', source_max_zoom:16, min_zoom:11, max_zoom:16 };
    const status = { resources:[item], active_id:item.id, active:item.name,
      download_job:{ id:'fixture-job', transfer_id:'fixture-attempt', running:true } };
    const requests = [];
    window.fetch = async (resource, init) => {
      const path = new URL(resource.url || resource, location.href).pathname;
      if (path === '/api/offline-maps/estimate') {
        requests.push(JSON.parse(init.body));
        return Response.json({ download_job: { ...status.download_job, running:false } });
      }
      if (path === '/api/offline-maps') return Response.json({ ...status, download_job:{ ...status.download_job, running:false } });
      return previous(resource, init);
    };
    try {
      app.applyThemeMode('day',{persist:false});
      map.setView([35,120],4,{animate:false});
      state.offlineMapStatus = status;
      app.applyDarkMapEnabled(true,{persist:false});
      app.applyThemeMode('night',{persist:false});
      document.querySelector('[data-map-source-choice=offline]').click();
      const offline = state.baseMap === 'offline' && localStorage.getItem('navplannerMapSourceMode') === 'offline'
        && !map.hasLayer(baseLayers.terrain) && document.documentElement.dataset.darkMapActive === 'false';
      document.dispatchEvent(new Event('visibilitychange'));
      for (let i=0;i<30 && state.offlineMapStatus.download_job?.running;i++) {
        await new Promise(resolve => setTimeout(resolve,30));
      }
      const bound = baseLayers.offline._url.includes('/resource/fixture-1~version/_vversion/')
        && baseLayers.offline.options.minZoom===11 && !baseLayers.offline.options.minNativeZoom;
      return {offline, bound, requests, finished: !state.offlineMapStatus.download_job?.running};
    } finally {
      window.fetch = previous;
      state.offlineMapStatus = original;
      app.applyDarkMapEnabled(false,{persist:false});
      document.querySelector('[data-map-source-choice=offline]').click();
    }
  });
  assert.deepEqual(outcome, {offline:true, bound:true, requests:[{progress_id:'fixture-attempt'}], finished:true});
}

// Exercise the real planning and terminal-procedure APIs, not just the
// writer/parser pair. The fixture includes both terminal legs and airways.
export async function checkPlanRebuild(page) {
  const actual = await page.evaluate(async () => {
    const app = await import('/app.js');
    const { elements, state } = app;
    const session = await import('/pages/plan.js');
    const io = await import('/shared/route-exchange.js');
    elements.departureInput.value = 'ZSPD';
    elements.arrivalInput.value = 'ZBAA';
    elements.routeInput.value = '';
    const first = await app.buildRoute({forceAuto:true});
    if (!first.payload) throw Error('No base plan');
    app.updateRunwayChoice('departure', 'RW16L');
    app.updateRunwayChoice('arrival', 'RW01');
    const { payload } = await app.buildRoute({forceAuto:true});
    const meta = app.buildRouteExchangeMeta();
    const names = points => points.map(point => point.ident).join(' ');
    const encoders = {
      pln: io.exportMSFSPln, fms: io.exportXPlaneFms, gpx: io.exportRouteGpx,
      geojson: io.exportRouteGeoJson, rte: io.exportPMDGRte,
      simnav: () => io.exportSimNavWorkspace(app.buildWorkspaceSnapshot()),
    };
    const failures = [];
    for (const [ext, encode] of Object.entries(encoders)) {
      const saved = encode(payload, meta);
      const parsed = io.parseImportedFlightPlan('test.' + ext, saved);
      const draft = session.importedPlan(parsed);
      const response = await fetch(session.planRequest(draft, false));
      const restored = await response.json();
      if (!parsed.ok || !response.ok || names(payload.points) !== names(restored.points || [])
          || Math.abs(restored.distance_nm - payload.distance_nm) > 0.1) {
        failures.push([ext, parsed.route, restored.error || names(restored.points || [])]);
      }
      if (ext !== 'rte' && (draft.runways.departure !== 'RW16L' || draft.runways.arrival !== 'RW01'
          || draft.selectedProcedures.sid?.procedure !== meta.selectedProcedures.sid.procedure
          || draft.selectedProcedures.star?.procedure !== meta.selectedProcedures.star.procedure)) {
        failures.push([ext, 'selection']);
      }
      if (ext === 'fms' && (!saved.includes('CYCLE 2608') || saved.includes('UDOXI DRCT'))) failures.push(['fms','SID duplicated']);
    }

    const before = state.currentRoutePayload;
    const originalInput = elements.routeInput.value;
    function draft(value) {
      elements.routeInput.value = value;
      elements.routeInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
    draft('DCT');
    const dialog = document.querySelector('#planComparison');
    const pending = app.buildRoute({ review: true });
    for (let i = 0; i < 150 && !dialog.open; i++) await new Promise(resolve => setTimeout(resolve, 25));
    if (!dialog.open || !dialog.querySelector('dd') || state.currentRoutePayload !== before) throw Error('Comparison did not stage');
    if (dialog.scrollTop || dialog.querySelector('h2').getBoundingClientRect().top < dialog.getBoundingClientRect().top) {
      throw Error('The first change is scrolled behind the comparison header');
    }
    dialog.querySelector('[value=cancel]').click();
    if ((await pending).status !== 'cancelled' || state.currentRoutePayload !== before) throw Error('Review cancellation changed plan');
    const apply = app.buildRoute({ review: true });
    for (let i = 0; i < 150 && !dialog.open; i++) await new Promise(resolve => setTimeout(resolve, 25));
    dialog.querySelector('[value=apply]').click();
    if ((await apply).status !== 'committed' || state.currentRoutePayload.points.length !== 2) throw Error('Direct flight not applied');
    document.querySelector('.track-history-undo').click();
    if (elements.routeInput.value !== originalInput || state.planDirty || state.selectedRunways.departure !== 'RW16L') {
      throw Error('Undo did not restore runway and input');
    }
    // A hand choice must constrain the generated geometry as well as the chip.
    await app.previewProcedure('sid', 'ZSPD', 'ADBAS1', 'RW16L', { skipFitBounds: true });
    const constrained = await app.buildRoute({forceAuto:true});
    if (constrained.payload?.selected_procedures?.sid?.procedure !== 'ADBAS1'
        || !constrained.payload.points.some(p => p.ident === 'ADBAS')
        || state.selectedProcedures.sid?.transition !== 'RW16L') failures.push(['manual SID','geometry']);
    app.updateRunwayChoice('departure', 'RW34R');
    const mismatch = await app.buildRoute({forceAuto:true});
    if (mismatch.status !== 'failed' || state.currentRoutePayload !== constrained.payload
        || state.selectedProcedures.sid?.procedure !== 'ADBAS1') failures.push(['manual SID','wrong runway']);
    const partial = await app.buildRoute({
      imported: true, draft: session.importedPlan({
        departure:'ZSPD', arrival:'ZBAA', route:'DCT',
        selectedProcedures:{sid:{airport:'ZSPD', procedure:'ADBAS1', transition:'GONE'}},
      }),
    });
    if (partial.status !== 'committed' || !partial.warnings.some(w => w.includes('GONE')) || state.selectedProcedures.sid) {
      failures.push(['imported SID','missing transition']);
    }
    return failures;
  });
  assert.deepEqual(actual, []);
}

export async function checkQueryWorkflow(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const flight = { flight: 'CA1519', callsign: 'CCA1519', origin_icao: 'ZSPD', dest_icao: 'ZBAA', status: 'Landed' };
  const flights = [
    flight, { ...flight, flight: 'MU555', status: 'Diverted', actual_route_mismatch: true, dest_actual_code: 'ZBTJ' },
    { ...flight, flight: 'MU123', status: 'Scheduled' }, { ...flight, flight: 'CA876', status: 'Cancelled' },
    { flight: 'CA123', status: 'Landed', fr24_id: 'no-airports' },
  ];
  let releaseSearch;
  const held = new Promise(resolve => { releaseSearch = resolve; });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || /^\/api\/(weather|terrain|simbrief|map-cache)\//.test(url.pathname)) return route.abort();
    if (url.pathname === '/api/route/track-match') {
      return route.fulfill({ status: 422, json: { error: 'Fixture stops before committing a plan' } });
    }
    if (!url.pathname.startsWith('/api/fr24/')) return route.continue();
    switch (url.pathname) {
      case '/api/fr24/search':
        await held;
        return route.fulfill({ json: { flights } });
      case '/api/fr24/history':
        return route.fulfill({ json: { flights } });
      case '/api/fr24/download':
        return route.fulfill({ json: { track_points: [{ lat: 30, lon: 120 }, { lat: 38, lon: 117 }] } });
      case '/api/fr24/manual-history':
        return route.fulfill({ status: 503, json: { error: 'Offline' } });
      case '/api/fr24/cache/list':
        return route.fulfill({ json: { items: [{ ...flight, cache_hit: true, favorite: true, cache_key: 'one' }] } });
      default:
        return route.fulfill({ json: {} });
    }
  });
  await page.addInitScript(() => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    localStorage.setItem('navplannerLanguageMode', 'en');
    localStorage.setItem('navplannerThemeMode', 'day');
  });
  try {
    await page.goto(origin);
    await page.evaluate(async () => { window.app = await import('/app.js'); });
    await page.waitForFunction(() => app.state.appInitialized);
    await page.evaluate(() => {
      app.elements.departureInput.value = 'ZSPD';
      app.elements.arrivalInput.value = 'ZBAA';
      app.setMobileBottomTab('query');
    });
    const search = page.waitForRequest('**/api/fr24/search?*');
    await page.click('#fr24SearchButton');
    assert.equal(new URL((await search).url()).searchParams.get('arrival'), 'ZBAA');
    await page.evaluate(() => {
      const input = app.elements.arrivalInput;
      input.value = 'RJTT';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    releaseSearch();
    await page.waitForSelector('#fr24FlightList .query-flight-card');
    await page.evaluate(() => app.applyLanguageMode('zh-Hans'));
    assert.match(await page.innerText('#fr24QueryStatus'), /ZSPD.*ZBAA/);
    await page.click('.query-history summary');
    const history = page.waitForRequest('**/api/fr24/history?*');
    await page.click('.query-history-load');
    const params = new URL((await history).url()).searchParams;
    assert.deepEqual([params.get('departure'), params.get('arrival')], ['ZSPD', 'ZBAA']);
    await page.waitForSelector('.query-history-list .is-planned');
    await page.fill('#fr24ManualHistoryInput', 'UNAVAILABLE');
    await page.click('#fr24ManualHistoryButton');
    await page.waitForFunction(() => !app.state.fr24QueryBusy);
    assert.match(await page.innerText('#fr24FlightList .query-results-title'), /ZSPD.*ZBAA/);
    assert.equal(await page.locator('#fr24FlightList .query-history-list .query-flight-card').count(), flights.length);
    assert.ok(await page.evaluate(() => Boolean(app.elements.fr24FlightList.compareDocumentPosition(
      document.querySelector('.query-access-card')) & Node.DOCUMENT_POSITION_FOLLOWING)));
    await page.click('#fr24CacheSearchButton');
    await page.waitForSelector('#fr24CacheList .is-cache');
    const matching = page.waitForRequest('**/api/route/track-match');
    await page.click('#fr24FlightList > [data-fr24-flight-id="no-airports"] [data-fr24-action="match"]');
    const match = (await matching).postDataJSON();
    assert.deepEqual([match.departure, match.arrival], ['ZSPD', 'ZBAA']);
    await page.waitForFunction(() => !app.state.fr24QueryBusy);
    const diversion = page.locator('#fr24FlightList > .query-flight-card').nth(1);
    assert.match(await diversion.locator('.query-flight-route').innerText(), /ZSPD.*ZBAA/);
    assert.match(await diversion.locator('.query-flight-actual-route').innerText(), /ZSPD.*ZBTJ/);
    await checkQueryCards(page);
    await checkQueryTrackImport(page);
    assert.deepEqual(errors, []);
  } finally {
    releaseSearch();
    await page.close();
  }
}

async function checkQueryCards(page) {
  for (const [language, theme] of [['zh-Hans', 'day'], ['en', 'night']]) {
    await page.evaluate(([lang, mode]) => {
      app.applyLanguageMode(lang);
      app.applyThemeMode(mode);
    }, [language, theme]);
    const failures = await page.evaluate(() => {
      const rgb = color => color.match(/[\d.]+/g).map(Number);
      const luminance = ([r, g, b]) => [r, g, b].reduce((sum, value, i) => {
        const c = value / 255;
        return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
      const zoom = Number(getComputedStyle(document.body).zoom);
      const issues = [];
      const parts = [
        '.query-flight-route', '.query-flight-actual-route', '.query-flight-meta', '.query-flight-number',
        '.query-flight-planned-hint', '.query-flight-badge', 'button', 'summary',
      ];
      for (const el of document.querySelectorAll('#querySection .query-flight-card :is(' + parts.join(',') + ')')) {
        const rect = el.getBoundingClientRect();
        if (!rect.width) continue;
        const style = getComputedStyle(el);
        const minimum = el.matches('.query-flight-badge') ? 10.9 : 11.9;
        if (el.scrollWidth > el.clientWidth + 1 || parseFloat(style.fontSize) * zoom < minimum) issues.push(el.className);
        if (el.matches('button,summary')) {
          if (rect.height < 43.9 || rect.width < 43.9) issues.push('small ' + el.textContent);
          continue;
        }
        const bg = rgb(getComputedStyle(el.closest('.query-flight-card')).backgroundColor);
        const fg = rgb(style.color);
        const alpha = fg[3] ?? 1;
        const a = luminance(fg.map((v, i) => v * alpha + bg[i] * (1 - alpha)));
        const b = luminance(bg);
        if ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5) issues.push('contrast ' + el.className);
      }
      return issues;
    });
    assert.deepEqual(failures, [], language + ' ' + theme + ': ' + failures.join(', '));
  }
}

async function checkQueryTrackImport(page) {
  const gpx = lat => '<trk><name>Same</name><trkseg><trkpt lat="' + lat + '" lon="1"/><trkpt lat="8" lon="2"/></trkseg></trk>';
  const kml = lat => '<Placemark><name>Same</name><LineString><coordinates>1,' + lat + ' 2,8</coordinates></LineString></Placemark>';
  for (const [name, text] of [
    ['same.gpx', '<gpx>' + gpx(1) + gpx(2) + '</gpx>'],
    ['same.kml', '<kml>' + kml(3) + kml(4) + '</kml>'],
  ]) {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.click('#fr24ImportGPXButton')]);
    assert.match(await page.innerText('#fr24QueryStatus'), /GPX.*CSV.*KML/);
    await picker.setFiles({ name, mimeType: 'application/xml', buffer: Buffer.from(text) });
    await page.waitForSelector('#queryPickTrack[open]');
    const labels = await page.locator('#queryPickTrack option').allTextContents();
    assert.match(labels[0], /Track 1.*Same/);
    assert.match(labels[1], /Track 2.*Same/);
    await page.selectOption('#queryPickTrack select', '1');
    await page.click('#queryPickTrack [value=select]');
    await page.waitForFunction(file => app.state.fr24TrackPayload?.filename === file, name);
    assert.match(await page.innerText('#queryTrackSummary'), /Track 2.*Same/);
    assert.equal(await page.evaluate(() => app.state.fr24TrackPayload.track_points[0].lat), name.endsWith('gpx') ? 2 : 4);
  }
  await page.evaluate(() => app.applyLanguageMode('zh-Hans'));
  assert.match(await page.innerText('#queryTrackSummary'), /same\.kml.*航迹 2.*Same/);
  // Native GPX sends an object to the same receiver, not a browser File.
  const kept = await page.evaluate(async () => {
    const previous = app.state.fr24TrackPayload;
    const tracks = [1, 2].map(lat => ({ name: '', track_points: [{ lat, lon: 3 }, { lat: 4, lon: 5 }] }));
    const pending = window.navplannerNativeFR24GPXImported({ filename: 'native.gpx', tracks, track_points: tracks[0].track_points });
    const dialog = document.querySelector('#queryPickTrack');
    const labels = [...dialog.querySelectorAll('option')].map(option => option.textContent);
    dialog.querySelector('[value=cancel]').click();
    await pending;
    return app.state.fr24TrackPayload === previous && labels[0].includes('航迹 1') && labels[1].includes('航迹 2');
  });
  assert.equal(kept, true);

  const [csv] = await Promise.all([page.waitForEvent('filechooser'), page.click('#fr24ImportGPXButton')]);
  await csv.setFiles({ name: 'track.csv', mimeType: 'text/csv', buffer: Buffer.from('lat,lon\n3,4\n5,6') });
  await page.waitForFunction(() => app.state.fr24TrackPayload?.filename === 'track.csv');
  assert.doesNotMatch(await page.innerText('#queryTrackSummary'), /Same|航迹 2/);
}

async function checkMobilePlan(page, visibleTarget) {
  const byId = id => page.locator('#' + id);
  const tab = name => page.locator('.mobile-bottom-tab[data-mobile-tab=' + name + ']');
  const focus = () => page.evaluate(() => document.activeElement.id);
  const waitForIdle = () => page.waitForFunction(async () => !(await import('/app.js')).state.routeControlsBusy);
  await tab('airport').click();
  await byId('airportEmpty').click();
  assert.equal(await focus(), 'departureInput');
  await byId('departureInput').fill('SHA');
  await page.locator('#departureResults .search-item').first().waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await byId('departureAirportDetails').waitFor();
  assert.equal(await byId('departureInput').inputValue(), 'ZSSS');
  const runway = page.locator('#departureRunwayList .runway-pick').first();
  const select = await runway.getAttribute('aria-label');
  await runway.click();
  assert.notEqual(await runway.getAttribute('aria-label'), select);
  await byId('manualAirportTab').click();
  await byId('airportEmpty').click();
  assert.equal(await focus(), 'manualInput');
  await byId('manualInput').fill('LHR');
  const first = page.locator('#manualResults .search-item').first();
  await first.waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  assert.equal(await focus(), 'manualInput');
  assert.ok(await first.isHidden());
  await byId('manualInput').fill('SEA');
  await first.click();
  await byId('manualAirportDetails').waitFor();
  assert.equal(await byId('manualInput').inputValue(), 'KSEA');
  await tab('plan').click();
  await byId('departureInput').fill('KSEA');
  await byId('arrivalInput').fill('KSFO');
  await byId('routeInput').fill('DCT');
  const primary = await byId('planButton').boundingBox();
  // Simulate a transport that completes despite cancellation.
  await page.evaluate(() => {
    const send = window.fetch;
    window.fetch = async (resource, init) => {
      if (!String(resource.url || resource).includes('/api/route/resolve')) return send(resource, init);
      const response = await send(resource, { ...init, signal: undefined });
      window.fetch = send;
      await new Promise(resolve => { window.releaseRoute = resolve; });
      return response;
    };
  });
  await byId('planButton').click();
  await page.waitForFunction(() => window.releaseRoute);
  await visibleTarget('#stopRequestButton');
  assert.deepEqual(await byId('stopRequestButton').boundingBox(), primary);
  await byId('stopRequestButton').tap();
  await page.evaluate(() => window.releaseRoute());
  await waitForIdle();
  assert.equal(await page.evaluate(async () => (await import('/app.js')).state.currentRoutePayload), null);
  assert.equal(await page.evaluate(() => document.body.dataset.mobileTab), 'plan');

  const receive = extra => page.evaluate(extra => {
    window.__simnavImportedFlightPlanFile('check.simnav', JSON.stringify({
      schema: 'simnav-workspace-v1', departure: 'ZSPD', arrival: 'ZBAA', route: 'DCT', ...extra,
    }));
  }, extra);
  const read = () => page.evaluate(async () => {
    const { state, elements } = await import('/app.js');
    return [elements.departureInput.value, elements.arrivalInput.value, elements.routeInput.value,
      state.currentRouteAirports?.arrival, state.planDirty, document.getElementById('planExportFmsBtn').disabled];
  });
  await byId('routeInput').fill('SEA J5 OED DCT RBL');
  const original = await read();
  await receive();
  await page.locator('#draftConfirmation [value=cancel]').click();
  await waitForIdle();
  assert.deepEqual(await read(), original);
  await receive();
  await page.locator('#draftConfirmation [value=apply]').click();
  await waitForIdle();
  const applied = await read();
  assert.deepEqual(applied, ['ZSPD', 'ZBAA', 'DCT', 'ZBAA', false, false]);
  await page.locator('.track-history-undo').click();
  assert.deepEqual(await read(), original, 'An uncalculated draft must survive replacement');
  await page.locator('.track-history-redo').click();
  assert.deepEqual(await read(), applied);
  await byId('arrivalInput').fill('ZSSS');
  await byId('routeInput').fill('NEW DCT DRAFT');
  const pending = await read();
  await page.locator('.track-history-undo').click();
  await page.locator('.track-history-redo').click();
  assert.deepEqual(await read(), pending, 'Redo must restore edits separately from the drawn route');
  assert.equal(await byId('statusText').innerText(), await byId('planDraftState').innerText());

  const modal = byId('planComparison');
  for (let i = 0; i < 2; i++) {
    await receive({ arrival: 'RJTT', alternate: 'ZSSS', etopsMinutes: 120, calc: { cruiseAltitudeFt: 37800 },
      avoidFixes: Array.from({length: 80}, (_, j) => 'FIX' + j) });
    await modal.waitFor();
    assert.equal(await modal.locator('dl').evaluate(n => n.scrollTop), 0);
    assert.match(await modal.locator('.comparison-endpoints strong').innerText(), /ZSPD.*RJTT/);
    assert.match(await modal.locator('dl').innerText(), /120 min/);
    assert.match(await modal.locator('dl').innerText(), /lb/);
    for (const shortcut of ['Control+z','Meta+Shift+z','Control+y','Control+Enter']) {
      await page.keyboard.press(shortcut);
      assert.ok(await modal.isVisible());
      assert.deepEqual(await read(), pending);
    }
    assert.ok(await modal.locator('dl').evaluate(n => (n.scrollTop = n.scrollHeight, n.scrollTop > 0)));
    await page.keyboard.press('Escape');
    await waitForIdle();
    assert.deepEqual(await read(), pending);
  }
  await byId('routeInput').fill('DCT');
  await byId('planButton').focus();
  await page.keyboard.press('Enter');
  await modal.locator('[value=cancel]').click();
  await waitForIdle();
  assert.equal(await focus(), 'planButton', 'Return focus after re-enabling the invoking control');
  assert.equal(await byId('statusText').innerText(), await page.evaluate(async () => (await import('/app.js')).t('plan.reviewCancelled')));
}

export async function checkMobileWorkflows(browser, origin) {
  const page = await browser.newPage({ viewport:{ width:375, height:667 }, isMobile:true, hasTouch:true });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || /\/api\/(terrain|fr24|weather|map-cache)\//.test(url.pathname)) return route.abort();
    if (url.pathname !== '/') return route.continue();
    const response = await route.fetch();
    const body = (await response.text()).replace('<html ', '<html data-device="phone" data-platform="ios" ')
      .replace('</head>', '<style>html{--ui-zoom-scale:1!important;--ui-viewport-height:100vh!important}</style></head>');
    await route.fulfill({ response, body });
  });
  await page.addInitScript(() => {
    localStorage.setItem('navplannerLanguageMode', 'zh-Hans');
    localStorage.setItem('navplannerThemeMode', 'day');
    localStorage.setItem('navplannerMapSourceMode', 'offline');
  });
  try {
    await page.goto(origin);
    await page.waitForFunction(async () => (await import('/app.js')).state.appInitialized);
    const geometry = () => page.locator('.map-wrap').boundingBox();
    const visibleTarget = async selector => {
      const box = await page.locator(selector).boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44, selector + ' small target');
      assert.ok(await page.locator(selector).evaluate(el => {
        const r = el.getBoundingClientRect();
        return [r.top+1,r.bottom-1].every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
      }), selector + ' not entirely reachable');
    };
    for (const selector of ['#departureInput','#arrivalInput','#swapAirportsBtn','#planButton']) await visibleTarget(selector);
    await checkMobilePlan(page, visibleTarget);
    await page.reload();
    await page.waitForFunction(async () => (await import('/app.js')).state.appInitialized);
    const sizes = await page.evaluate(async () => {
      const app = await import('/app.js');
      const receive = code => window.__simnavImportedFlightPlanFile('partial.simnav', JSON.stringify({
        schema:'simnav-workspace-v1', departure:code, route:'DCT',
      }));
      app.elements.routeInput.value = 'OLD';
      const dialog = document.querySelector('#draftConfirmation');
      receive('RJTT');
      dialog.querySelector('[value=cancel]').click();
      receive('ZSPD');
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const buttons = [...dialog.querySelectorAll('button')].map(n => n.getBoundingClientRect());
      dialog.querySelector('[value=apply]').click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const accepted = app.elements.departureInput.value;
      app.elements.routeInput.value = app.elements.departureInput.value = '';
      return { accepted, aligned: buttons[0].top === buttons[1].top, min: Math.min(...buttons.map(b => b.height)) };
    });
    assert.equal(sizes.accepted, 'ZSPD');
    assert.ok(sizes.aligned && sizes.min >= 44, 'misaligned mobile dialog actions');
    for (const level of [0.92, 1]) {
      await page.evaluate(level => document.documentElement.style.setProperty('--ui-zoom-scale', level, 'important'), level);
      const tooSmall = await page.evaluate(() => {
        const controls = [...document.querySelectorAll(
          '#mapLayersToggle,#overlayDensityToggle,#telemetryToggleBtn,.leaflet-control-zoom a,#planButton,#swapAirportsBtn',
        )];
        return controls.filter(node => {
          const box = node.getBoundingClientRect();
          const x = box.left + box.width / 2, y = box.top + box.height / 2;
          return [[-21, 0], [21, 0], [0, -21], [0, 21]].some(([dx,dy]) =>
            !node.contains(document.elementFromPoint(x + dx,y + dy)));
        }).map(node => node.id || node.className);
      });
      assert.deepEqual(tooSmall, [], 'Hit area clipped at scale ' + level);
    }
    await page.locator('#mapLayersToggle').click();
    await page.locator('#mapLayerDialog').waitFor();
    assert.equal(await page.locator('#mapLayerList button:visible').count(),7);
    await page.locator('#mapLayerList [data-map-overlay=route]').click();
    await page.keyboard.press('Escape');
    await page.locator('#mapLayerDialog').waitFor({ state:'hidden' });
    await page.waitForFunction(() => document.activeElement.id === 'mapLayersToggle');
    assert.equal(await page.locator('[data-map-overlay=route]').getAttribute('aria-pressed'), 'false');
    // Native focus restoration precedes the queued dialog close event. It
    // must not steal focus back if the user already moved to the divider.
    assert.equal(await page.evaluate(async () => {
      const toggle = document.getElementById('mapLayersToggle');
      const dialog = document.getElementById('mapLayerDialog');
      toggle.click();
      const closed = new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
      dialog.close();
      document.getElementById('mobilePanelDragHandle').focus();
      await closed;
      return document.activeElement.id;
    }), 'mobilePanelDragHandle');
    await page.locator('#mobilePanelDragHandle').focus();
    const h = (await geometry()).height;
    await page.keyboard.press('ArrowUp');
    await page.waitForFunction(h => document.querySelector('.map-wrap').getBoundingClientRect().height < h - 10,h);
    assert.equal(await page.locator('#mobilePanelDragHandle').getAttribute('aria-valuenow'),'38');
    await page.keyboard.press('Home');
    await page.waitForFunction(h => Math.abs(document.querySelector('.map-wrap').getBoundingClientRect().height - h) < 1,h);
    const tab = name => page.locator('.mobile-bottom-tab[data-mobile-tab=' + name + ']');
    await tab('settings').click();
    await visibleTarget('#currentDatabase');
    await page.locator('#currentDatabase').click();
    await page.locator('#selectDatabaseButton').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'selectDatabaseButton');
    await page.locator('#currentMap').click();
    await page.locator('.offline-map-dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement.id === 'currentMap');
    await page.setViewportSize({ width: 568, height: 320 });
    await tab('settings').waitFor();
    assert.equal(await page.locator('#phoneLandscape').inputValue(), 'single');
    for (const item of await page.locator('.mobile-bottom-tab').all()) {
      const bounds = await item.boundingBox();
      assert.ok(bounds.width >= 40 && bounds.height >= 40, 'Short landscape tab must be reachable');
    }
    await page.locator('#phoneLandscape').selectOption('three');
    await page.locator('#phoneLandscape').selectOption('single');
    await page.setViewportSize({ width:852,height:393 });
    await tab('settings').waitFor();
    const side = await geometry();
    for (const name of ['plan','airport','query','calculate','log','settings']) {
      await tab(name).click();
      const target = name === 'plan' ? '.planner-panel' : '.detail-panel';
      const other = name === 'plan' ? '.detail-panel' : '.planner-panel';
      assert.ok(await page.locator(target).isVisible(), 'single panel missing: ' + name);
      assert.ok(!await page.locator(other).isVisible(), 'both panels visible: ' + name);
      assert.deepEqual(await geometry(), side);
    }
    await page.reload();
    await tab('airport').waitFor();
    await tab('settings').click();
    assert.equal(await page.locator('#phoneLandscape').inputValue(), 'single');
    await page.locator('#phoneLandscape').selectOption('three');
    assert.ok(await page.locator('.planner-panel').isVisible());
    await page.locator('#detailAirportTab').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'detailQueryTab');
    await page.keyboard.press('End');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'detailSettingsTab');
    await page.keyboard.press('Home');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'detailAirportTab');
    await page.evaluate(async () => {
      const app = await import('/app.js');
      app.applyLanguageMode('en',{persist:false});
      for (const [slot, code] of [['departure','ZSPD'],['arrival','ZBAA'],['alternate','RJTT'],['manual','EDDM']]) {
        app.elements[slot + 'Input'].value = code;
        await app.loadAirportIntoPanel(code, slot, { activate:false });
      }
    });
    await page.locator('#departureAirportDetails').waitFor();
    for (const width of [852,667]) {
      await page.setViewportSize({width, height:375});
      await page.waitForTimeout(180);
      const clipped = await page.evaluate(() => [...document.querySelectorAll(
        '.airport-slot-tab :is(span,strong), .detail-mode-tab',
      )].filter(el => el.offsetWidth && el.scrollWidth > el.clientWidth + 1).map(el => el.innerText));
      assert.deepEqual(clipped, [], 'English airport or tab overflow at ' + width);
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

// Exercise the actual WebContent recovery path using per-page bridge memory.
// This does not boot a device or open Files.
export async function checkWorkspaceRecovery(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 } });
  page.setDefaultTimeout(16000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || /^\/api\/(weather|map-cache|terrain|fr24|simbrief)\//.test(url.pathname)) {
      return route.abort();
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    window.webkit = { messageHandlers: {
      navplanner: { postMessage() {} },
      workspace: { postMessage(value) {
        if (value == null) return Promise.resolve(sessionStorage.getItem('qaSnapshot'));
        if (new TextEncoder().encode(value).length > 2_000_000) throw Error('Oversized bridge post');
        sessionStorage.setItem('qaSnapshot', value);
        return Promise.resolve(true);
      } },
    } };
  });
  async function ready() {
    await page.evaluate(async () => { window.app = await import('/app.js'); });
    await page.waitForFunction(() => Boolean(app.state.scheduleWorkspaceSave));
  }
  try {
    await page.goto(origin);
    await ready();
    await page.evaluate(async () => {
      const { state, elements } = app;
      elements.departureInput.value = 'ZSPD';
      elements.arrivalInput.value = 'ZBAA';
      const result = await app.buildRoute({forceAuto: true});
      if (result.status !== 'committed') throw Error('No base route');
      await app.previewProcedure('sid', 'ZSPD', 'ADBAS1', 'RW16L', {skipFitBounds: true});
      if (!state.planDirty) throw Error('Procedure edit was not registered');
      // A raw track and airport detail must never bloat the native snapshot.
      state.currentRoutePayload.source = { track_points: ['轨'.repeat(710000)] };
      state.scheduleWorkspaceSave();
    });
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('qaSnapshot'))?.drawing.route?.draft);
    const initial = await page.evaluate(() => JSON.parse(sessionStorage.getItem('qaSnapshot')));
    assert.equal(initial.drawing.route.payload.source?.track_points, undefined);
    assert.equal(initial.drawing.route.panels, undefined);
    await page.reload();
    await ready();
    assert.deepEqual(await page.evaluate(() => [
      app.state.planDirty, app.state.selectedProcedures.sid?.procedure,
      app.state.currentRoutePayload.selected_procedures.sid.procedure, document.querySelector('#planExportFmsBtn').disabled,
    ]), [true, 'ADBAS1', initial.drawing.route.draft.selectedProcedures.sid.procedure, true]);
    await page.evaluate(() => {
      const field = app.elements.routeInput;
      field.value = 'AFTER';
      field.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('qaSnapshot')).plan.route === 'AFTER');
    await page.evaluate(async () => {
      const previous = sessionStorage.getItem('qaSnapshot');
      await window.SimNavRuntime.workspace('东'.repeat(700000)).then(
        () => { throw Error('Oversized snapshot accepted'); },
        error => { if (error.message !== 'workspace_too_large') throw error; },
      );
      if (previous !== sessionStorage.getItem('qaSnapshot')) throw Error('Previous snapshot lost');
    });
    await page.reload();
    await ready();
    assert.equal(await page.inputValue('#routeInput'), 'AFTER');
    assert.equal(await page.evaluate(() => app.state.planDirty), true);
  } finally {
    await page.close();
  }
}
