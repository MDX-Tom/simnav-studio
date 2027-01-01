// Invoked by workbench.mjs with its headless browser. Serve the real Web tree
// in a fresh context; no Local Web data or upstream connections are needed.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const web = new URL('../../NavPlanner/Resources/Web/', import.meta.url);
const fixture = new URL('../../LocalWeb/Tests/SimNavCoreTests/Fixtures/valid-terrarium.png', import.meta.url);
const origin = 'http://127.0.0.1';

async function setup(context) {
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: {} });
    const path = new URL(url.pathname.slice(1), web);
    if (!path.href.startsWith(web.href) || !/\.(js|css|html|png|svg|webp|woff2)$/.test(path.pathname)) {
      return route.abort();
    }
    return route.fulfill({ path: fileURLToPath(path) });
  });
  await context.addInitScript(png => {
    if (location.pathname !== '/map.html') return;
    localStorage.setItem('navplannerOnlineMapProvider', 'arcgis');
    localStorage.setItem('navplannerLanguageMode', 'en');
    const tile = Uint8Array.from(atob(png), byte => byte.charCodeAt(0));
    const probe = window.calcProbe = { weather: [], tiles: [] };
    const original = window.fetch;
    window.fetch = async (resource, init) => {
      const url = new URL(resource.url || resource, location.href);
      if (url.pathname === '/api/weather/open-meteo') {
        probe.weather.push(url.searchParams.get('models'));
        if (!navigator.onLine || probe.failWeather) return new Response('', { status: 503 });
        if (probe.pauseWeather) {
          probe.pauseWeather = false;
          probe.weatherSignal = init.signal;
          // Deliberately deliver late, even after the caller cancels.
          await new Promise(resolve => { probe.releaseWeather = resolve; });
        }
        return Response.json(url.searchParams.get('latitude').split(',').map(() => ({
          hourly: {
            time: [probe.hour || new Date().toISOString().slice(0, 13) + ':00'],
            wind_speed_300hPa: [0], wind_direction_300hPa: [0],
            temperature_300hPa: [null], precipitation: [null], pressure_msl: [null],
          },
        })), { headers: { 'X-Weather-Cache': probe.cache || 'MISS' } });
      }
      if (/^\/api\/(terrain\/terrarium|offline-maps\/elevation)\//.test(url.pathname)) {
        probe.tiles.push(url.pathname);
        if (probe.pauseTiles) {
          probe.tileSignals.push(init.signal);
          await new Promise(resolve => probe.releaseTiles.push(resolve));
        }
        if (probe.noTile) return new Response('', { status: 404 });
        return new Response(tile, { headers: { 'Content-Type': 'image/png', 'X-Map-Cache': 'HIT' } });
      }
      return original(resource, init);
    };
  }, (await readFile(fixture)).toString('base64'));
}

async function openCalc(page) {
  await page.goto(origin + '/map.html');
  if (!await page.locator('link[href="/styles/calculate.css"]').count()) {
    await page.addStyleTag({ url: '/styles/calculate.css' });
  }
  await page.evaluate(async () => {
    const app = window.calcApp = await import('/app.js');
    window.calcModule = await import('/pages/calculate.js');
    const { state } = app;
    window.plot = lat => {
      state.currentRouteAirports = { departure: 'AAAA', arrival: 'BBBB' };
      state.currentRoutePayload = {
        points: [
          { ident: 'AAAA', lat: 30, lon: 110, elevation_ft: 0 },
          { ident: 'FIX', lat, lon: 116 },
          { ident: 'BBBB', lat: 30, lon: 122, elevation_ft: 120 },
        ],
      };
      app.scheduleCalculateRender();
    };
    app.setDetailTab('calculate');
    window.plot(30);
  });
  await page.waitForFunction(() => calcApp.state.calculateProfileData?.weatherOnline
    && calcApp.state.calculateProfileData.samples.every(sample => sample.terrainSource === 'dem'));
}

async function afterRender(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function importPack(page, manufacturers) {
  const packs = page.locator('.calc-packs');
  if (!await packs.evaluate(node => node.open)) await packs.locator('summary').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#calcImportPerfPackBtn').click();
  const entries = manufacturers.map((manufacturer, index) => ({
    manufacturer, type: 'QA01', emptyWeightKg: 26000, maxZeroFuelWeightKg: 38000,
    maxTakeoffWeightKg: 56000, maxLandingWeightKg: 49000, maxFuelKg: 16000, cruiseBurnKgHr: 2000 + index,
  }));
  await (await chooser).setFiles({
    name: 'test.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(entries)),
  });
  await page.getByText(manufacturers[0] === 'Overflow' ? /Could not save the pack/ : /Imported .*QA01/).waitFor();
  await afterRender(page);
}

async function manufacturerLabels(page) {
  return page.locator('#calcManufacturerSelect option').allTextContents();
}

async function checkPacks(page) {
  const vendors = ['Fleet East', 'Fleet West', '东部机队', '西部机队', { en: 'Pacific', 'zh-Hans': '太平洋' }];
  const labels = [...vendors.slice(0, -1), 'Pacific'];
  await importPack(page, vendors);
  assert.deepEqual((await manufacturerLabels(page)).slice(-labels.length), labels);
  const oldSelection = await page.inputValue('#calcManufacturerSelect');
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('quota', 'QuotaExceededError'); };
  });
  await importPack(page, ['Overflow']);
  assert.equal(await page.inputValue('#calcManufacturerSelect'), oldSelection);
  await openCalc(page);
  assert.deepEqual((await manufacturerLabels(page)).slice(-labels.length), labels);
  for (const [index, label] of labels.entries()) {
    await page.locator('#calcManufacturerSelect').selectOption({ label });
    await afterRender(page);
    assert.equal(await page.evaluate(() => calcApp.state.calculateProfileData.aircraft.baseFuelKgH), 2000 + index);
  }
  await page.evaluate(() => calcApp.applyLanguageMode('zh-Hans', { persist: false }));
  await afterRender(page);
  assert.equal((await manufacturerLabels(page)).at(-1), '太平洋');
  await page.locator('.calc-packs summary').click();
  const download = page.waitForEvent('download');
  await page.locator('#calcExportPerfPackBtn').click();
  const file = await download;
  const exported = JSON.parse(await readFile(await file.path(), 'utf8'));
  assert.deepEqual(exported.map(item => item.manufacturer), vendors);
  assert.deepEqual(exported.map(item => item.cruiseBurnKgHr), [2000, 2001, 2002, 2003, 2004]);
  // v1 stored a bare array of internal entries, not the exported JSON.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(name => localStorage.getItem(name).includes('Fleet East'));
    const { version, aircraft } = JSON.parse(localStorage.getItem(key));
    if (version !== 2) throw new Error('Missing storage schema version');
    aircraft[2].manufacturerLabel = 'Fleet 东';
    aircraft[2].manufacturerKey = 'fleet_';
    aircraft[3].manufacturerKey = '_';
    aircraft.push({ ...aircraft[2], manufacturerLabel: 'Fleet 西' });
    localStorage.setItem(key, JSON.stringify(aircraft));
  });
  await openCalc(page);
  assert.deepEqual((await manufacturerLabels(page)).slice(-6),
    ['Fleet East', 'Fleet West', 'Fleet 东', '西部机队', 'Pacific', 'Fleet 西']);
}

async function checkTerrainRevision(page) {
  const before = await page.evaluate(() => {
    const { state } = calcApp;
    calcProbe.tileSignals = [];
    calcProbe.releaseTiles = [];
    calcProbe.pauseTiles = true;
    state.offlineMapStatus = {
      active_id: 'atlas',
      resources: [{ id: 'atlas', revision: 1, storage_layout: 'atlas_v2', dem_zoom: 9 }],
    };
    calcApp.scheduleCalculateRender();
    return state.calculateTerrainGeneration;
  });
  await page.waitForFunction(() => calcProbe.releaseTiles.length === 4);
  const pending = await page.evaluate(() => {
    const { state } = calcApp;
    const generation = state.calculateTerrainGeneration;
    state.offlineMapStatus.resources[0].revision++;
    calcProbe.pauseTiles = false;
    calcProbe.noTile = true;
    calcApp.scheduleCalculateRender();
    return generation;
  });
  assert.ok(pending > before);
  await afterRender(page);
  const cancelled = await page.evaluate(() => {
    calcProbe.releaseTiles.forEach(resolve => resolve());
    return calcProbe.tileSignals.every(signal => signal.aborted);
  });
  assert.ok(cancelled);
  await page.waitForFunction(() => !calcApp.state.calculateTerrainPendingTiles.size);
  assert.ok(await page.evaluate(() => calcApp.state.calculateTerrainTileCache.size === 0
    && calcApp.state.calculateProfileData.samples.every(sample => sample.terrainSource !== 'dem')));
  await page.evaluate(() => {
    calcApp.state.offlineMapStatus.resources[0].revision++;
    calcProbe.noTile = false;
    calcApp.scheduleCalculateRender();
  });
  await page.waitForFunction(() => calcApp.state.calculateProfileData.samples.every(sample => sample.terrainSource === 'dem'));
  assert.match(await page.innerText('#calcTerrainOrigin'), /Offline DEM/);
  assert.ok(await page.evaluate(() => calcProbe.tiles.at(-1).includes('/elevation/atlas/9/')
    && calcApp.state.calculateTerrainPeakActiveCount <= 4));
}

async function checkWeatherRace(page) {
  await page.evaluate(() => { calcProbe.pauseWeather = true; });
  const ecmwf = page.locator('[data-calc-weather-source=ecmwf]');
  const gfs = page.locator('[data-calc-weather-source=gfs]');
  await ecmwf.press('ArrowRight');
  await page.waitForFunction(() => calcProbe.releaseWeather);
  assert.ok(await gfs.evaluate(button => button === document.activeElement && button.tabIndex === 0));
  await gfs.press('ArrowLeft');
  await page.waitForFunction(() => calcApp.state.calculateProfileData?.weatherMeta?.source === 'ecmwf');
  assert.ok(await page.evaluate(() => {
    calcProbe.releaseWeather();
    return calcProbe.weatherSignal.aborted;
  }));
  await afterRender(page);
  assert.equal(await page.evaluate(() => calcApp.state.calculateOnlineWeather.source), 'ecmwf');
  await page.evaluate(() => { calcProbe.hour = '2001-01-01T00:00'; });
  await gfs.click();
  await page.waitForFunction(() => calcApp.state.calculateOnlineWeatherError
    && !calcApp.state.calculateProfileData.weatherMeta && !calcApp.elements.calcStatusText.textContent.includes('Refreshing'));
  assert.match(await page.innerText('#calcStatusText'), /local estimate/i);
  await page.evaluate(() => { calcProbe.hour = ''; calcProbe.cache = 'STALE'; });
  await gfs.click();
  await page.waitForFunction(() => calcApp.state.calculateProfileData.weatherMeta?.source === 'gfs');
  assert.match(await page.innerText('#calcStatusText'), /GFS.*Stale cache/);
}

async function checkWeatherValidity(page, context) {
  const checks = await page.evaluate(() => {
    const saved = calcModule.saveCalculateWeatherSnapshot();
    const key = Object.keys(localStorage).find(name => localStorage.getItem(name).includes('ecmwf_ifs025'));
    const raw = localStorage.getItem(key);
    const valid = () => calcModule.getCalculateWeatherSnapshotStatus().currentRouteHasSnapshot;
    const results = [valid()];
    for (const patch of [
      { samplingVersion: 1 }, { weatherTime: '2000-01-01T00:00' }, { model: 'gfs_seamless' },
      { points: [] }, { points: calcApp.state.calculateOnlineWeather.points.slice(0, 1) },
    ]) {
      const store = JSON.parse(raw);
      Object.assign(store.entries[saved.key], patch);
      localStorage.setItem(key, JSON.stringify(store));
      results.push(valid());
    }
    localStorage.setItem(key, raw);
    return results;
  });
  assert.deepEqual(checks, [true, false, false, false, false, false]);
  // A failed reconnect may retain a matching snapshot. A duplicate online
  // notification is not a second connectivity transition or a user retry.
  await context.setOffline(true);
  await page.waitForFunction(() => calcApp.state.calculateProfileData.weatherMeta?.isOfflineSnapshot);
  const before = await page.evaluate(() => {
    calcProbe.failWeather = true;
    return calcProbe.weather.length;
  });
  await context.setOffline(false);
  await page.waitForFunction(() => calcApp.state.calculateOnlineWeatherError.includes('503'));
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await afterRender(page);
  assert.equal(await page.evaluate(() => calcProbe.weather.length), before + 1);
  await page.evaluate(() => { calcProbe.failWeather = false; });
  await page.clock.setFixedTime(new Date('2026-12-29T09:15:00Z'));
  await context.setOffline(true);
  await page.evaluate(() => calcApp.scheduleCalculateRender());
  await afterRender(page);
  assert.ok(await page.evaluate(() => !calcApp.state.calculateProfileData.weatherMeta
    && !calcModule.getCalculateWeatherSnapshotStatus().currentRouteHasSnapshot));
  await context.setOffline(false);
  await page.waitForFunction(() => calcApp.state.calculateProfileData.weatherOnline);
  assert.match(await page.innerText('#calcStatusText'), /09:00Z/);
  await page.evaluate(() => {
    calcApp.setDetailTab('airport');
    calcApp.state.calculateWeatherSource = 'gfs';
    calcApp.scheduleCalculateRender();
  });
  await afterRender(page);
  assert.ok(await page.evaluate(() => !calcApp.state.calculateProfileData && !calcApp.state.calculateOnlineWeather));
  await page.evaluate(() => {
    calcApp.state.calculateWeatherSource = 'ecmwf';
    calcApp.setDetailTab('calculate');
  });
  await page.waitForFunction(() => calcApp.state.calculateProfileData?.weatherOnline);
}

async function checkPlanEstimate(page) {
  const result = await page.evaluate(async () => {
    const { state, elements, withDisplayLongitudes, greatCircleDistanceNm, clampNumber } = calcApp;
    // The app keeps its controller private. Exercise the same public factory,
    // without registering more event handlers or touching its active instance.
    const module = await import('/pages/calculate.js?estimate');
    const controller = module.createCalculatePage({
      state, elements, withDisplayLongitudes, greatCircleDistanceNm, clampNumber,
      normalizeLongitude: lon => (lon + 540) % 360 - 180, initialBearingDeg: () => 0,
      apiResourceUrl: () => { throw new Error('Estimate attempted I/O'); },
      onProfileChange: () => { throw new Error('Estimate published a profile'); },
    });
    if (!controller.estimatePlan) return null;
    const { estimatePlan } = controller;
    const payload = Object.freeze({ points: Object.freeze([
      Object.freeze({ ident: 'A', lat: 10, lon: 174 }),
      Object.freeze({ ident: 'B', lat: 10, lon: -174 }),
    ]) });
    const alternateAirport = Object.freeze({
      airport_identifier: 'TEST', airport_ref_latitude: 25, airport_ref_longitude: -173,
    });
    const active = state.calculateProfileData;
    const before = () => JSON.stringify([
      calcApp.buildWorkspaceSnapshot(), state.calculateTerrainGeneration, state.calculateTerrainCache.size,
      state.calculateTerrainPendingTiles.size, state.calculateOnlineWeatherSignature, calcProbe.weather, calcProbe.tiles,
      elements.calculateSection.innerHTML,
    ]);
    const original = before();
    const { calc, aircraft } = calcApp.buildWorkspaceSnapshot();
    const baseline = estimatePlan(payload);
    const other = patch => estimatePlan(payload, { calc: { ...calc, ...patch } });
    const step = other({ altitudeOverrides: [['leg:0', 37000]] });
    const comparisons = {
      baseline, explicit: estimatePlan(payload, { calc, aircraft, alternateAirport: null }),
      alternate: estimatePlan(payload, { alternateAirport }),
      otherModel: other({ weatherSource: 'gfs' }),
      reverse: estimatePlan({ points: [...payload.points].reverse() }),
      step, stepObject: other({ altitudeOverrides: null, stepOverrides: { 'leg:0': 37000 } }),
      changed: [other({ costIndex: 90 }), other({ cruiseMach: 0.72 }), other({ zfwKg: 60000 }),
        other({ fuelKg: 12500 }), other({ cruiseAltitudeFt: 36000 }), other({ descentRateFpm: 2900 }),
        estimatePlan(payload, { aircraft: { manufacturer: 'airbus', code: 'A320' } })],
      invalid: [estimatePlan(null), estimatePlan({ points: [] }),
        estimatePlan({ points: [{ lat: null, lon: 0 }, payload.points[1]] }),
        estimatePlan({ points: [payload.points[0], payload.points[0]] }),
        estimatePlan(payload, { aircraft: { manufacturer: 'unknown', code: 'UNKN' } })],
      unchanged: state.calculateProfileData === active && before() === original,
    };
    return comparisons;
  });
  assert.ok(result, 'estimatePlan is not exported');
  const { baseline, explicit, alternate, otherModel, reverse, step, stepObject, changed, invalid, unchanged } = result;
  assert.ok(unchanged && baseline.minutes > 60 && baseline.minutes < 150 && baseline.fuelKg > 2000);
  assert.deepEqual(baseline, explicit);
  assert.deepEqual(baseline, otherModel);
  assert.ok(Math.abs(reverse.minutes - baseline.minutes) < 0.001);
  assert.equal(alternate.minutes, baseline.minutes);
  assert.ok(alternate.fuelKg > baseline.fuelKg);
  assert.deepEqual(step, stepObject);
  for (const estimate of [...changed, step]) {
    assert.ok(estimate && estimate.fuelKg !== baseline.fuelKg);
  }
  assert.ok(invalid.every(value => value === null));
}

async function checkDirtyPlan(page) {
  await page.evaluate(() => {
    const { state, elements } = calcApp;
    state.planDirty = false;
    state.alternateAirportDetail = { ident: 'ALTX', lat: 43, lon: 112 };
    elements.alternateInput.value = 'ALTX';
    calcApp.scheduleCalculateRender();
  });
  await afterRender(page);
  assert.match(await page.innerText('#calcFuelBrief'), /ALTX/);
  const fuel = await page.innerText('#calcRequired');
  const fill = page.locator('#calcFillMinFuelBtn');
  await fill.click();
  await afterRender(page);
  assert.ok(await page.getByText(/Filled minimum takeoff/).isVisible());
  assert.equal(await page.inputValue('#calcTrialFuel'),
    String(await page.evaluate(() => Math.round(calcApp.state.calculateFuelKg * 2.2046226218))));
  await fill.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => calcApp.state.calculateFuelKg);
  await page.evaluate(() => {
    const { state, elements } = calcApp;
    state.planDirty = true;
    state.departureAirport = { airport_identifier: 'NEWX' };
    state.arrivalAirport = { airport_identifier: 'NEWY', airport_ref_latitude: 31, airport_ref_longitude: 120 };
    state.currentRouteAirports = { departure: 'NEWX', arrival: 'NEWY' };
    state.selectedProcedures.sid = { airport: 'NEWX', procedure: 'DRAFT' };
    state.selectedProcedurePayloads.sid = { items: [{
      waypoint_identifier: 'DRAFT', waypoint_latitude: 30, waypoint_longitude: 110, altitude1: 22000,
    }] };
    elements.alternateInput.value = 'INVALID';
    // Plan changes debounce the profile; activation in that gap must also be safe.
    calcApp.scheduleCalculateRender(100);
    elements.calcFillMinFuelBtn.click();
  });
  await page.waitForFunction(() => calcApp.state.calculateProfileData?.planDirty);
  const blocked = await page.evaluate(() => {
    const { elements, state } = calcApp;
    const button = elements.calcFillMinFuelBtn;
    // Exercise the handler even if native button activation was suppressed.
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const note = document.getElementById(button.getAttribute('aria-describedby'));
    const readOnly = [...elements.calculateSection.querySelectorAll('.calculate-params-card input, .calculate-params-card select')]
      .every(node => node.disabled);
    return {
      fuel: state.calculateFuelKg, disabled: button.disabled, readOnly,
      explained: Boolean(note?.offsetWidth && note.parentElement === button.parentElement
        && /recalculate/i.test(note.innerText)),
      success: [...document.querySelectorAll('.is-success')].some(node => node.textContent.includes('Filled minimum')),
    };
  });
  assert.deepEqual(blocked, { fuel: before, disabled: true, readOnly: true, explained: true, success: false });
  assert.match(await page.innerText('#calcOverview'), /Last calculated plan.*not included/);
  assert.notEqual(await page.innerText('#calcRequired'), fuel);
  assert.doesNotMatch(await page.innerText('#calculateSection'), /ALTX|NEWX|NEWY|DRAFT/);
  assert.match(await page.innerText('#calcFuelBrief'), /ALTN\s+EST/);
  assert.equal(await page.evaluate(() => calcApp.state.calculateProfileData.constraints.length), 0);
  await page.evaluate(() => {
    calcApp.elements.alternateInput.value = 'ALTX';
    calcApp.applyLanguageMode('zh-Hans', { persist: false });
  });
  await afterRender(page);
  assert.match(await page.innerText('#calcOverview'), /上次已计算计划 · 当前修改未计入/);
  assert.match(await page.innerText('.calc-weight-actions'), /重新计算/);
  assert.doesNotMatch(await page.innerText('#calcFuelBrief'), /ALTX/);
  await page.evaluate(() => { calcProbe.pauseWeather = true; });
  await page.locator('[data-calc-weather-source=gfs]').click();
  await page.waitForFunction(() => calcProbe.releaseWeather);
  await page.evaluate(() => {
    calcApp.elements.calcFillMinFuelBtn.dispatchEvent(new MouseEvent('click'));
    calcProbe.releaseWeather();
  });
  await page.waitForFunction(() => calcApp.state.calculateProfileData?.weatherMeta?.source === 'gfs');
  assert.equal(await page.evaluate(() => calcApp.state.calculateFuelKg), before);
  assert.doesNotMatch(await page.innerText('#calcWeatherPressure'), /NEWX|NEWY/);
  await page.evaluate(() => {
    calcApp.state.planDirty = false;
    calcApp.applyLanguageMode('en', { persist: false });
  });
  await afterRender(page);
  assert.doesNotMatch(await page.innerText('#calcOverview'), /Last calculated plan/);
  assert.match(await page.innerText('#calcFuelBrief'), /ALTX/);
  assert.equal(await page.evaluate(() => calcApp.state.calculateProfileData.constraints.length), 1);
  assert.ok(await fill.isEnabled());
  assert.ok(await page.locator('#calcFuelInput').isEnabled());
  assert.doesNotMatch(await page.innerText('.calc-weight-actions'), /recalculate/i);
  await fill.click();
  await afterRender(page);
  assert.notEqual(await page.evaluate(() => calcApp.state.calculateFuelKg), before);
  assert.equal(await page.innerText('#calcGap'), '0 lb');
}

async function checkLatePack(page) {
  const before = await page.evaluate(() => {
    File.prototype.text = () => new Promise(resolve => {
      calcProbe.finishRead = () => resolve(JSON.stringify({
        manufacturer: 'Delayed', type: 'LATE', emptyWeightKg: 26000, maxZeroFuelWeightKg: 38000,
        maxTakeoffWeightKg: 56000, maxLandingWeightKg: 49000, maxFuelKg: 16000, cruiseBurnKgHr: 2000,
      }));
    });
    return calcApp.buildWorkspaceSnapshot().calc;
  });
  await page.locator('.calc-packs summary').click();
  const picker = page.waitForEvent('filechooser');
  await page.locator('#calcImportPerfPackBtn').click();
  await (await picker).setFiles({ name: 'late.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
  await page.waitForFunction(() => calcProbe.finishRead);
  await page.evaluate(() => {
    calcApp.state.planDirty = true;
    calcApp.scheduleCalculateRender(100);
    calcApp.state.planDirty = false;
    calcApp.scheduleCalculateRender();
    calcProbe.finishRead();
  });
  await afterRender(page);
  assert.deepEqual(await page.evaluate(() => calcApp.buildWorkspaceSnapshot().calc), before);
  assert.ok(!(await manufacturerLabels(page)).includes('Delayed'));
}

async function checkAccessibleSliders(page) {
  // Some Chromium builds expose the native range value instead of the
  // author's aria-valuetext. Inspect the actual tree, not just attributes.
  const cdp = await page.context().newCDPSession(page);
  try {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    for (const key of ['Zfw', 'Fuel', 'CruiseAltitude']) {
      const input = page.locator('#calc' + key + 'Input');
      const label = await input.getAttribute('aria-label');
      const output = await page.innerText('#calc' + key + 'Value');
      const value = Number(output.replace(/\D/g, ''));
      const slider = nodes.find(n => n.role.value === 'slider' && n.name.value === label);
      assert.equal(slider?.value?.value, value, key + ' uses a different unit in the accessibility tree');
      const exposed = slider.properties.find(field => field.name === 'valuetext')?.value.value;
      if (exposed) assert.ok([output, String(value)].includes(exposed), 'Unexpected spoken value: ' + exposed);
      const unit = key === 'CruiseAltitude' ? 'FL' : output.split(' ').at(-1);
      assert.ok(label.includes(unit), label + ' missing ' + unit);
    }
  } finally {
    await cdp.detach();
  }
}

async function checkFuelUnits(page) {
  const read = () => page.evaluate(() => {
    const { state, elements } = calcApp;
    const factor = state.weightUnit === 'lb' ? 2.2046226218 : 1;
    const weight = kg => Math.round(kg * factor).toLocaleString('en-US') + ' ' + state.weightUnit;
    const values = ['Zfw', 'Fuel', 'CruiseAltitude'].map(name => {
      const input = elements['calc' + name + 'Input'];
      const text = elements['calc' + name + 'Value'].textContent;
      return [text, input.getAttribute('aria-valuetext')];
    });
    const text = id => document.getElementById(id).textContent;
    return {
      values, expected: [weight(state.calculateZfwKg), weight(state.calculateFuelKg), 'FL' + state.calculateCruiseAltitudeFt / 100],
      unit: state.weightUnit, current: text('calcCurrentFuel'), level: text('calcCurrentLevel'),
      required: text('calcRequired'), currentRequired: text('calcCurrentRequired'),
      gap: text('calcGap'), currentGap: text('calcCurrentGap'),
    };
  });
  await page.evaluate(() => calcApp.applyWeightUnit('lb', { persist: false, announce: false }));
  await page.locator('#calcFuelInput').press('End');
  await afterRender(page);
  await checkAccessibleSliders(page);
  await page.evaluate(() => {
    const { elements } = calcApp;
    for (const [slider, value] of [[elements.calcZfwInput, Math.round(56001 * 2.2046226218)],
      [elements.calcFuelInput, 12741], [elements.calcCruiseAltitudeInput, 341]]) {
      slider.value = String(value);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await afterRender(page);
  const check = async () => {
    const result = await read();
    assert.deepEqual(result.values, result.expected.map(value => [value, value]));
    await checkAccessibleSliders(page);
    assert.equal(result.current, result.expected[1]);
    assert.equal(result.level, result.expected[2]);
    assert.equal(result.required, result.currentRequired);
    assert.equal(result.gap, result.currentGap);
    for (const value of [result.required, result.gap]) {
      assert.ok(value.endsWith(' ' + result.unit) && !value.includes('.'));
    }
  };
  await check();
  assert.equal(await page.innerText('#calcFuelValue'), '12,741 lb');
  const weights = () => page.evaluate(() =>
    [calcApp.state.calculateZfwKg, calcApp.state.calculateFuelKg, calcApp.state.calculateCruiseAltitudeFt]);
  const lbs = await weights();
  assert.ok(Math.abs(lbs[1] * 2.2046226218 - 12741) < 1e-6);
  assert.equal(lbs[2], 34100);
  for (const unit of ['kg', 'lb']) {
    await page.evaluate(u => calcApp.applyWeightUnit(u, { persist: false, announce: false }), unit);
    await afterRender(page);
    await check();
    assert.deepEqual(await weights(), lbs, 'Changing units must not round the saved kg values');
  }
  await page.locator('#calcFuelInput').press('ArrowRight');
  await afterRender(page);
  assert.equal(await page.innerText('#calcFuelValue'), '12,742 lb');
  await check();
  assert.equal(await page.inputValue('#calcTrialFuel'), '2205');
  await page.locator('#calcFillMinFuelBtn').click();
  await afterRender(page);
  await check();
  assert.equal(await page.inputValue('#calcTrialFuel'), '2205');
  await page.evaluate(() => calcApp.applyWeightUnit('kg', { persist: false, announce: false }));
  await afterRender(page);
  await check();
  assert.equal(await page.inputValue('#calcTrialFuel'), '1000');
}

async function checkSummary(page) {
  await page.evaluate(() => {
    calcApp.applyWeightUnit('kg', { persist: false, announce: false });
    calcApp.state.calculateFuelKg = 0;
    calcApp.scheduleCalculateRender();
  });
  await afterRender(page);
  const header = page.locator('#calcOverview');
  assert.equal(await header.count(), 1);
  assert.equal(await page.locator('#calcImportPerfPackBtn').isVisible(), false);
  assert.ok(await header.evaluate(node => node.nextElementSibling.classList.contains('calculate-params-card')));
  assert.match(await header.innerText(), /ECMWF.*Z/);
  assert.match(await header.innerText(), /DEM/);
  assert.match(await page.innerText('#calcWeatherReadout'), /cloud —.*rain —/);
  assert.equal(await page.innerText('#calcGap'), await page.innerText('#calcRequired'));
  await page.evaluate(() => {
    const { state } = calcApp;
    calcProbe.current = state.calculateProfileData;
    calcProbe.overrides = state.calculateAltitudeOverrides;
    calcProbe.requests = calcProbe.weather.length;
  });
  await page.locator('#calcCompare summary').click();
  await page.waitForFunction(() => document.getElementById('calcTrialRequired').textContent);
  const fl = page.locator('#calcTrialLevel');
  const fuel = page.locator('#calcTrialFuel');
  await fl.fill('340');
  await fuel.fill('9000');
  await afterRender(page);
  assert.notEqual(await page.innerText('#calcTrialRequired'), await page.innerText('#calcRequired'));
  assert.equal(await page.innerText('#calcTrialGap'), '0 kg');
  assert.ok(await page.evaluate(() => {
    const { state } = calcApp;
    return state.calculateProfileData === calcProbe.current && state.calculateFuelKg === 0
      && state.calculateCruiseAltitudeFt === 30000 && state.calculateAltitudeOverrides === calcProbe.overrides
      && calcProbe.weather.length === calcProbe.requests;
  }));
  await fuel.fill('');
  assert.equal(await page.innerText('#calcTrialRequired'), '—');
  await fuel.fill('999999');
  assert.equal(await page.innerText('#calcTrialGap'), '—');
  await fuel.fill('0');
  await fl.fill('300');
  assert.equal(await page.innerText('#calcTrialRequired'), await page.innerText('#calcRequired'));
  await fuel.fill('1000');
  await page.evaluate(() => calcApp.applyWeightUnit('lb', { persist: false, announce: false }));
  await afterRender(page);
  assert.equal(await fuel.inputValue(), '2205');
  await page.evaluate(() => calcApp.applyWeightUnit('kg', { persist: false, announce: false }));
  await afterRender(page);
  assert.equal(await fuel.inputValue(), '1000');
  await page.locator('#calcCompare summary').click();
}

export async function checkCalculate(browser) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, serviceWorkers: 'block' });
  const errors = [];
  try {
    await setup(context);
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2026-12-29T08:15:00Z'));
    page.on('pageerror', error => errors.push(error.message));
    await openCalc(page);
    await checkSummary(page);
    const firstConsumer = await page.evaluate(() => calcProbe.tiles[0].split('/').at(-1));
    const peer = await context.newPage();
    await openCalc(peer);
    const secondConsumer = await peer.evaluate(() => calcProbe.tiles[0].split('/').at(-1));
    await checkDirtyPlan(peer);
    await checkLatePack(peer);
    await checkPlanEstimate(page);
    await peer.close();
    await checkFuelUnits(page);
    assert.ok(await page.evaluate(() => calcModule.saveCalculateWeatherSnapshot().ok));
    await context.setOffline(true);
    await page.evaluate(() => {
      calcApp.setMapSourceMode('offline', { persist: false });
      calcApp.scheduleCalculateRender();
    });
    await afterRender(page);
    const oldDEM = await page.evaluate(() => calcApp.state.calculateProfileData.samples
      .filter(sample => sample.terrainSource === 'dem').length);
    assert.equal(oldDEM, 0);
    assert.match(await page.innerText('#calcTerrainOrigin'), /No DEM.*Navdata.*Estimated/);
    assert.match(await page.innerText('#calcStatusText'), /ECMWF snapshot.*08:00Z/);
    assert.equal(await page.evaluate(() => calcApp.state.calculateProfileData.weatherOnline), false);
    await page.evaluate(() => {
      calcApp.elements.alternateInput.value = 'XXXX';
      calcApp.state.alternateAirportDetail = { ident: 'OLDX', lat: 34, lon: 122 };
      plot(31);
    });
    await afterRender(page);
    const otherRoute = await page.evaluate(() => calcApp.state.calculateOnlineWeather?.source || null);
    assert.equal(otherRoute, null);
    assert.doesNotMatch(await page.innerText('#calcFuelBrief'), /OLDX/);
    assert.match(await page.innerText('#calcAlternateOrigin'), /unresolved/);
    await page.evaluate(() => {
      calcApp.elements.alternateInput.value = 'oldx';
      plot(30);
    });
    await afterRender(page);
    assert.match(await page.innerText('#calcFuelBrief'), /OLDX/);
    await page.evaluate(() => {
      Object.assign(calcApp.state.alternateAirportDetail, { airport_ref_latitude: null, lat: 0 });
      calcApp.scheduleCalculateRender();
    });
    await afterRender(page);
    assert.doesNotMatch(await page.innerText('#calcFuelBrief'), /OLDX/);
    assert.match(await page.innerText('#calcFuelBrief'), /ALTN\s+EST/);
    await page.locator('[data-calc-weather-source=gfs]').click();
    await afterRender(page);
    const otherModel = await page.evaluate(() => calcApp.state.calculateOnlineWeather?.source || null);
    assert.equal(otherModel, null);
    assert.ok(!await page.evaluate(() => calcModule.getCalculateWeatherSnapshotStatus().currentRouteHasSnapshot));
    assert.equal(await page.locator('[data-calc-weather-source].active[aria-checked=true]:not([aria-pressed])').count(), 1);
    assert.equal(await page.locator('[data-calc-weather-source][aria-checked=true]').count(), 1);
    assert.equal(await page.locator('[data-calc-weather-source][aria-pressed]').count(), 0);
    await page.evaluate(() => {
      document.querySelector('[data-calc-weather-source=ecmwf]').click();
      plot(30);
    });
    await afterRender(page);
    assert.ok(await page.evaluate(() => calcApp.state.calculateOnlineWeather?.isOfflineSnapshot));
    const previousRequests = await page.evaluate(() => calcProbe.weather.length);
    assert.equal(previousRequests, 1);
    await context.setOffline(false);
    await page.evaluate(() => {
      dispatchEvent(new Event('online'));
      dispatchEvent(new Event('online'));
    });
    await page.waitForFunction(() => calcApp.state.calculateProfileData.weatherOnline);
    const refreshes = await page.evaluate(() => calcProbe.weather.length) - previousRequests;
    assert.equal(refreshes, 1);
    await checkWeatherValidity(page, context);
    await checkWeatherRace(page);
    await checkTerrainRevision(page);
    await checkPacks(page);
    const newConsumer = await page.evaluate(() => calcProbe.tiles[0].split('/').at(-1));
    assert.equal(new Set([firstConsumer, secondConsumer, newConsumer]).size, 3);
    await page.evaluate(() => {
      const { state } = calcApp;
      state.calculateCruiseAltitudeFt = null;
      state.calculateDescentRateFpm = '';
      state.currentRoutePayload = { points: [{ lat: null, lon: 1 }, { lat: 2, lon: 2 }] };
      calcApp.scheduleCalculateRender();
    });
    await afterRender(page);
    assert.ok(await page.evaluate(() => !calcApp.state.calculateProfileData
      && calcApp.state.calculateCruiseAltitudeFt === 30000 && calcApp.state.calculateDescentRateFpm === 1500));
    assert.equal(await page.innerText('#calcRequired'), '—');
    assert.equal(await page.locator('#calcCompare').isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
