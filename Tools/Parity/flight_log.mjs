// Against a disposable Local Web server. Only synthetic records created by this
// run are removed. No network positioning, online maps or real GPS needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = new URL(process.env.SIMNAV_ORIGIN || 'http://127.0.0.1:8010').origin;
assert.equal(new URL(origin).hostname, '127.0.0.1');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
const errors = [];

async function createPage(width, height, options = {}) {
  const page = await browser.newPage({ viewport: { width, height }, ...options });
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || url.pathname.includes('/access/probe')) return route.abort();
    return route.continue();
  });
  return page;
}

async function checkLibrary() {
  const page = await createPage(1500, 970);
  const created = [];
  const action = name => page.locator('#logMain [data-log="' + name + '"]:visible');
  await page.addInitScript(() => localStorage.setItem('navplannerMapSourceMode', 'offline'));
  await page.goto(origin);
  await page.locator('#detailLogTab').click();
  async function upload(segments) {
    const track = segments.map(segment => {
      const points = segment.map(([seconds, lon]) => {
        const time = new Date(1767225600000 + seconds * 1000).toISOString();
        return '<trkpt lat="35" lon="' + lon + '"><ele>3000</ele><time>' + time + '</time></trkpt>';
      });
      return '<trkseg>' + points.join('') + '</trkseg>';
    });
    const file = '<gpx version="1.1" creator="test"><trk>' + track.join('') + '</trk></gpx>';
    const upload = page.waitForResponse(response => response.url().endsWith('/api/log/import'));
    const dialog = page.waitForEvent('filechooser');
    await action('import').click();
    await (await dialog).setFiles({ name: 'test.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(file) });
    const summary = await (await upload).json();
    assert.ok(summary.id);
    created.push(summary.id);
    await page.locator('#fl-review-actions').waitFor();
    return summary;
  }
  async function seek(value) {
    await page.locator('.flight-log-profile input').evaluate((control, time) => {
      control.value = String(time);
      control.dispatchEvent(new Event('input'));
    }, value);
    return page.locator('#fl-alt').textContent();
  }
  try {
    const sparse = await upload([[[0, 179.8], [60, -179.9], [120, -179.8]]]);
    assert.equal(sparse.segments, 1);
    assert.equal(await seek(30), '—');
    assert.notEqual(await seek(60), '—');
    assert.equal(await page.locator('#fl-gaps').textContent(), '2 / 00:01:00');
    await action('edit').click();
    const notes = page.locator('#logLibrary textarea');
    await notes.fill('Keep my draft');
    await page.evaluate(async () => {
      const app = await import('/app.js');
      app.setDetailTab('settings');
      app.applyLanguageMode('zh-Hans');
      app.setDetailTab('log');
    });
    assert.equal(await notes.inputValue(), 'Keep my draft');
    await page.locator('#logLibrary .primary-button').click();
    await page.waitForFunction(() => document.querySelector('#fl-notesView').textContent === 'Keep my draft');
    await action('new').click();
    const overlap = await upload([[[0, 179.8], [2, -179.9]], [[1, -179.75], [3, -179.7]]]);
    assert.equal(overlap.segments, 2);
    assert.equal(overlap.discontinuousTime, true);
    assert.notEqual(await seek(1), '—');
    assert.equal(await page.locator('#fl-cursor').textContent(), '00:00:02Z');
    const paths = await page.locator('.flight-log-track').evaluateAll(nodes => nodes.map(path => path.getAttribute('d')).join(''));
    assert.equal(paths.match(/M/g)?.length, 2);
    await action('export').click();
    await page.locator('#logLibrary input[value="custom"]').evaluate(control => control.click());
    assert.ok(await page.locator('#logLibrary [name=trim]').isDisabled());
    const preview = await page.locator('.log-lib-preview').innerText();
    assert.ok(preview.includes('4 个点') && preview.includes('2 段'), preview);
    // Verify Souvenir PNG canvas rendered non-empty pixels
    const souvenirW = await page.locator('.log-souvenir-canvas').evaluate(c => c.width);
    assert.equal(souvenirW, 1200);
    // Return to Debrief and back to Logbook
    await page.locator('#logLibrary .log-nav-bar button').first().click();
    await action('new').click();

    // Test realistic ZSPD -> RJTT multi-phase flight: Airport Detect, OOOI phases,
    // Track color modes, Real-to-Sim route match, CSV import, and Footprints map.
    const zspdRjttPts = [];
    for (let i = 0; i <= 60; i++) {
      const frac = i / 60;
      const lat = 31.1434 + (35.5533 - 31.1434) * frac;
      const lon = 121.8052 + (139.7811 - 121.8052) * frac;
      const alt = i < 5 ? 20 : i < 15 ? 20 + (i - 5) * 1050 : i <= 45 ? 10520 : i < 55 ? 10520 - (i - 45) * 1050 : 20;
      const time = new Date(1767312000000 + i * 120 * 1000).toISOString();
      zspdRjttPts.push(`<trkpt lat="${lat.toFixed(5)}" lon="${lon.toFixed(5)}"><ele>${alt}</ele><time>${time}</time></trkpt>`);
    }
    const flightGpx = `<gpx version="1.1" creator="test"><trk><name>PVG-HND</name><trkseg>${zspdRjttPts.join('')}</trkseg></trk></gpx>`;
    const flightUp = page.waitForResponse(r => r.url().endsWith('/api/log/import'));
    const flightDlg = page.waitForEvent('filechooser');
    await action('import').click();
    await (await flightDlg).setFiles({ name: 'zspd-rjtt.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(flightGpx) });
    const flightSummary = await (await flightUp).json();
    created.push(flightSummary.id);
    await page.locator('#fl-review-actions').waitFor();
    // Auto-detected ZSPD -> RJTT from local PMDG nav DB
    await page.waitForFunction(() => (document.querySelector('#fl-detect-airports')?.textContent || '').includes('ZSPD'));
    assert.ok((await page.locator('#fl-detect-airports').textContent()).includes('RJTT'));
    // Estimated OOOI phases card populated
    assert.equal(await page.locator('#fl-phases-card').isVisible(), true);
    assert.notEqual(await page.locator('#fl-ph-cruise').textContent(), '—');
    // Sparse playback selects real observations, without interpolating gaps.
    await action('play').click();
    await page.waitForTimeout(250);
    const playingAltitude = await page.locator('#fl-alt').textContent();
    await action('play').click();
    assert.notEqual(playingAltitude, '—');
    const plot = page.locator('.flight-log-plot');
    await plot.scrollIntoViewIfNeeded();
    const rect = await plot.boundingBox();
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    const fraction = await page.locator('.flight-log-profile input').evaluate(el => el.valueAsNumber / Number(el.max));
    assert.ok(Math.abs(fraction - 0.5) < 0.04, 'scaled plot midpoint: ' + fraction);
    assert.notEqual(await seek(1250), '—', 'manual scrub lost the sample shown during sparse playback');
    assert.equal(await page.locator('#fl-cursor').textContent(), '00:20:00Z', 'show the actual nearest fix time');
    // Switch track color mode to altitude and verify bucket paths paint
    await page.locator('#logMain input[data-log-color="altitude"]').evaluate(el => el.click());
    const bucketInk = await page.locator('.flight-log-bucket').evaluateAll(nodes => nodes.map(n => n.getAttribute('d') || '').join(''));
    assert.ok(bucketInk.includes('M'), 'altitude bucket paths must draw');
    // The explicit open-book command leaves edit mode but retains the draft.
    await action('edit').click();
    await page.locator('#logLibrary [name=notes]').fill('Draft while checking settings');
    await page.locator('#detailSettingsTab').click();
    await page.locator('#logSettings [data-log=show]').click();
    await page.locator('#fl-logbook').waitFor();
    await page.locator('.log-flight-open').filter({ hasText: 'PVG-HND' }).click();
    await action('edit').click();
    assert.equal(await page.locator('#logLibrary [name=notes]').inputValue(), 'Draft while checking settings');
    await page.locator('#logLibrary .log-nav-bar button').click();
    await page.waitForFunction(() => document.querySelector('#fl-detect-airports').textContent.includes('ZSPD'));
    // A fresh detection must not silently override manual airport choices.
    await action('applyDetected').click();
    await page.waitForFunction(() => document.querySelector('[data-log=applyDetected]').hidden);
    await page.route('**/api/airport/detect', route => route.fulfill({
      json: { departure: { icao: 'EDDF' }, arrival: { icao: 'EDDF' } },
    }));
    await page.evaluate(() => window.navplannerNativeDatabaseSelected({ local_status: 'ready' }));
    await page.waitForFunction(() => document.querySelector('#fl-detect-airports').textContent.includes('EDDF'));
    assert.match(await action('matchPlan').innerText(), /ZSPD.*RJTT/);
    const endpoint = '**/api/route/track-match';
    let releaseMatch;
    const blocked = new Promise(resolve => { releaseMatch = resolve; });
    await page.route(endpoint, async route => {
      await blocked;
      await route.fulfill({ json: { points: [], legs: [] } });
    });
    const matchRequest = page.waitForRequest(endpoint);
    await action('matchPlan').click();
    const sent = (await matchRequest).postDataJSON();
    assert.deepEqual([sent.departure, sent.arrival], ['ZSPD', 'RJTT']);
    await page.evaluate(async () => { (await import('/app.js')).elements.routeInput.value = 'MY DRAFT'; });
    releaseMatch();
    await page.waitForFunction(() => !document.querySelector('[data-log=matchPlan]').disabled);
    assert.equal(await page.evaluate(async () => (await import('/app.js')).elements.routeInput.value), 'MY DRAFT');
    await page.unroute(endpoint);
    const matchResponse = page.waitForResponse(endpoint, { timeout: 30000 });
    await action('matchPlan').click();
    const matched = await matchResponse;
    assert.ok(matched.ok() && (await matched.json()).points.length >= 2);
    await page.waitForFunction(() => !document.querySelector('[data-log=matchPlan]').disabled);
    assert.deepEqual(await page.evaluate(async () => (await import('/app.js')).state.currentRouteAirports),
      { departure: 'ZSPD', arrival: 'RJTT' });
    // Switch back to Logbook and toggle Global Footprints map
    await action('new').click();
    await page.locator('#fl-logbook').waitFor();
    await action('footprints').click();
    await page.waitForFunction(() => (document.querySelector('.flight-log-footprint')?.getAttribute('d') || '').includes('M'));
    await action('footprints').click();
    // A completed favorite request must not destroy another row's draft.
    const cards = page.locator('.log-flight-card');
    await cards.nth(1).locator('.log-flight-actions button').nth(2).click();
    await cards.nth(1).locator('input').fill('Temporary name');
    const ownFlight = cards.filter({ hasText: 'PVG-HND' });
    await ownFlight.locator('.log-star-btn').click();
    await ownFlight.locator('.log-star-btn[aria-pressed=true]').waitFor();
    assert.equal(await cards.nth(1).locator('input').inputValue(), 'Temporary name');
    await cards.nth(1).locator('input').press('Escape');
  } finally {
    await page.evaluate(async ids => {
      for (const id of ids) {
        const response = await fetch('/api/log', window.SimNavRuntime.authorizeFetchOptions({
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', id }),
        }));
        if (!response.ok) throw new Error('Could not remove this test record');
      }
    }, created);
    await page.close();
  }
}


async function checkReviewBoundaries() {
  const page = await createPage(1500, 970);
  await page.addInitScript(() => localStorage.setItem('navplannerMapSourceMode', 'offline'));
  await page.goto(origin);
  await page.locator('#detailLogTab').click();
  const issues = await page.evaluate(async () => {
    const app = await import('/app.js');
    const { isaCabinAltitudeMeters } = await import('/pages/log-profile.js');
    const errors = [];
    const verify = (ok, name) => { if (!ok) errors.push(name); };
    const command = async params => (await fetch('/api/log', window.SimNavRuntime.authorizeFetchOptions({
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params),
    }))).json();
    const action = name => document.querySelector('#logMain [data-log="' + name + '"]');
    async function until(predicate) {
      for (let i = 0; i < 150; i++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 30));
      }
      throw new Error('Timed out: ' + predicate);
    }
    const csv = 'type,lat,lon,time,msl_m,event_kind,event_text\npoint,0,0,100,10000,,\n'
      + 'event,11,22,100,,mark,A\nevent,33,44,100,,mark,"B\nsecond line"\n'
      + 'point,0,0.01,101,10100,,\npoint,0,0.02,102,10200,,';
    const res = await fetch('/api/log/import', window.SimNavRuntime.authorizeFetchOptions({
      method: 'POST', headers: { 'X-SimNav-Filename': 'sample.csv' }, body: csv,
    }));
    const { id } = await res.json();
    if (!id) throw new Error('CSV import failed');
    try {
      const name = id + '分段测试'.repeat(20);
      await command({ action: 'edit', id, name });
      const openReference = async track_points => {
        app.state.fr24TrackPayload = { track_points };
        app.setDetailTab('settings');
        app.setDetailTab('log');
        const card = () => [...document.querySelectorAll('.log-flight-open')].find(el => el.innerText.includes(id));
        await until(card);
        card().click();
        await until(() => action('export').offsetWidth > 0);
        action('fr24').click();
        await until(() => action('fr24').ariaPressed === 'true');
        const seek = document.querySelector('.flight-log-profile input');
        seek.value = 1;
        seek.dispatchEvent(new Event('input'));
      };
      await openReference([{ lat: 0, lon: 179 }, { lat: 0, lon: -179 }]);
      const altitude = document.querySelector('.flight-log-series-btn[data-series=alt]');
      altitude.click();
      verify(altitude.ariaPressed === 'true', 'hidden cabin and missing speed must not allow a blank profile');
      const xte = document.querySelector('#fl-cmp-xte');
      verify(parseFloat(xte.textContent.replace(/[LR,\s]/g, '')) > 10000, 'false shortcut across the dateline: ' + xte.textContent);
      action('summaryReset').click();
      await new Promise(resolve => requestAnimationFrame(resolve));
      app.setDetailTab('query');
      app.state.fr24TrackPayload = { track_points: [{lat:1, lon:-1}, {lat:1, lon:1}] };
      app.setDetailTab('log');
      verify(xte.textContent.includes('60.0'), 'same size reference not updated: ' + xte.textContent);
      app.setDetailTab('query');
      app.state.fr24TrackPayload = { track_points: [
        {lat:0, lon:-0.21, timestamp:1000}, {lat:0, lon:-0.2, timestamp:1001},
        {lat:0, lon:0.2, timestamp:3000}, {lat:0, lon:0.21, timestamp:3001},
      ] };
      app.setDetailTab('log');
      verify(xte.textContent.includes('11.') && !document.querySelector('#fl-cmp-dist').textContent.includes('-25.'), 'reference gap bridged: ' + xte.textContent);
      await new Promise(resolve => requestAnimationFrame(resolve));
      action('new').click();
      await until(() => document.querySelector('.log-flight-open')?.offsetWidth && !document.querySelector('#logMain[aria-busy]'));
      await openReference([
        { lat: -1, lon: -1, altitude_ft: 1234 }, { lat: -1, lon: 0, altitude_ft: 1234 },
        { lat: 0, lon: 0 }, { lat: 0, lon: 0.02 },
      ]);
      verify(document.querySelector('#fl-cmp-alt').textContent === '—', 'missing altitude inherited from another leg');
      verify(isaCabinAltitudeMeters(80) == null, 'cabin pressure limits disagree');
      const { planAltitudeAt } = await import('/pages/log-profile.js');
      const profile = [{ timeMinutes: 0, altitudeFt: 0 }, { timeMinutes: 2, altitudeFt: 10000 },
        { timeMinutes: 10, altitudeFt: 20000 }];
      verify(Math.abs(planAltitudeAt(profile, 0.6) - 4572) < 1, 'plan time axis');
      const { attachAirportAutocomplete } = await import('/pages/log-library.js');
      const input = document.createElement('input');
      const wrap = document.createElement('div');
      document.body.append(wrap);
      wrap.append(input);
      let finish;
      const cleanup = attachAirportAutocomplete(input, () => new Promise(resolve => { finish = resolve; }));
      input.focus();
      input.value = 'AB';
      input.dispatchEvent(new Event('input'));
      await until(() => finish);
      input.value = '';
      input.dispatchEvent(new Event('input'));
      finish([{kind:'airport', ident:'ABCD'}]);
      await new Promise(resolve => requestAnimationFrame(resolve));
      verify(wrap.querySelector('.search-results').classList.contains('hidden'), 'stale autocomplete');
      cleanup();
      wrap.remove();
      app.applyThemeMode('night', { preserveOffline: true });
      app.applyDarkMapEnabled(false);
      verify(app.map.getPane('flightLogPane').dataset.dark === 'false', 'offline blank map ink');
      action('edit').click();
      const marks = document.querySelectorAll('#logLibrary [name=mark]');
      verify(marks[1]?.value === 'B\nsecond line', 'multiline mark truncated in editor');
      marks[0].closest('.log-lib-card').querySelector('button').click();
      document.querySelector('#logLibrary .primary-button').click();
      await until(() => action('export').offsetWidth > 0);
      const reopened = await command({action:'open',id});
      const saved = reopened.record.events;
      verify(saved.length === 1 && saved[0].text === 'B\nsecond line' && saved[0].lat === 33,
        'same-time mark changed when another mark was deleted');
      const canvasTexts = [];
      const fill = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function(text, x, y, width) {
        if (this.canvas.width === 1200) canvasTexts.push([text, this.measureText(text).width, x, y, width]);
        return fill.apply(this, arguments);
      };
      action('export').click();
      const card = document.querySelector('.log-souvenir-canvas');
      verify(card.height === 720 && card.getContext('2d').getImageData(2, 2, 1, 1).data[3] > 0, 'blank card');
      verify(canvasTexts.every(([, w, x, y, max]) => y !== 128 || Math.min(w, max ?? Infinity) + x <= 1150), 'title overflows');
      document.querySelector('#logLibrary [name=trim]').click();
      verify(!card.offsetWidth && document.querySelector('#logLibrary .log-lib-preview').innerText.length, 'full card visible when trimmed');
      document.querySelector('#logLibrary [name=trim]').click();
      document.querySelector('#logLibrary [value=custom]').click();
      const from = document.querySelector('#logLibrary [name=from]');
      from.value = '1';
      from.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(resolve => requestAnimationFrame(resolve));
      verify(document.querySelector('.flight-log-trimmed')?.getAttribute('d')?.includes('M'), 'trim edge retained');
      document.querySelector('#logLibrary .log-nav-bar button').click();
      await new Promise(resolve => requestAnimationFrame(resolve));
      action('new').click();
      await until(() => document.querySelector('.log-flight-open')?.offsetWidth && !document.querySelector('#logMain[aria-busy]'));
      verify(!document.querySelector('.log-flight-meta').innerText.includes('FL3'), 'MSL incorrectly labelled FL');
      await until(() => !action('footprints').disabled);
      await new Promise(resolve => requestAnimationFrame(resolve));
      action('footprints').click();
      const drawn = () => document.querySelector('.flight-log-footprint')?.getAttribute('d');
      await until(drawn);
      const remove = () => [...document.querySelectorAll('.log-flight-card')]
        .find(el => el.innerText.includes(id))?.querySelector('.danger-button');
      remove().click();
      remove().click();
      await until(() => !remove());
      verify(!drawn(), 'deleted flight still drawn');
    } finally {
      if ((await command({ action: 'list' })).records.some(item => item.id === id)) await command({ action: 'delete', id });
    }
    return errors;
  });
  await page.close();
  assert.deepEqual(issues, []);
}

async function checkStartHandoff() {
  const page = await createPage(1400, 930);
  await page.addInitScript(() => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    const info = { id: 'sample', state: 'recording', started: 100, count: 2, duration: 10, segments: 1, plan: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }] };
    const points = [0, 1].map(lon => ({ lat: 0, lon, time: 100 + lon, segment: 1, speedMps: 150, altitudeM: 10000 }));
    window.authorizing = false;
    window.started = false;
    window.webkit = {messageHandlers: {flightLog: { async postMessage(payload) {
      const {action} = JSON.parse(payload);
      if (action === 'start') window.authorizing = true;
      if (action === 'takeLink') return '{}';
      if (action === 'list') return '{"records":[],"bytes":0}';
      if (action === 'open') return JSON.stringify({revision:'fixed', record:{summary:info,points,pressure:[],events:[]},offset:0,pressureOffset:0});
      return JSON.stringify({
        authorizing: window.authorizing && !window.started, active: window.started ? info : null, latest: points[1],
        device: { capable: true, receiver: 'internal', authorization: window.started ? "precise" : 'notDetermined' },
        settings: { power: 'auto', offline: false, metric: false },
      });
    }}}};
  });
  await page.goto(origin);
  await page.locator('#detailLogTab').click();
  await page.locator('#fl-ready').waitFor();
  await page.evaluate(() => {
    document.querySelector('#fl-flight').value = 'QA123';
    document.querySelector('#fl-offlineOnly').checked = true;
  });
  await page.locator('[data-log=start]').click();
  await page.waitForFunction(() => window.authorizing && document.querySelector('[data-log=start]').disabled);
  const retained = await page.locator('#fl-offlineOnly').isChecked();
  await page.evaluate(() => { window.started = true; });
  await page.locator('#fl-live-actions').waitFor();
  const delta = await page.evaluate(async () => {
    const app = await import('/app.js');
    app.state.currentRoutePayload = { points: [{ lat: 0, lon: 10 }, { lat: 0, lon: 11 }] };
    app.state.calculateProfileData = { route: { payload: app.state.currentRoutePayload },
      samples: [{ timeMinutes: 0, altitudeFt: 5000 }, { timeMinutes: 10, altitudeFt: 5000 }] };
    document.querySelector('[data-log=plan]').click();
    return document.querySelector('#fl-cmp-alt').textContent;
  });
  assert.equal(delta, '—');
  const after = await page.evaluate(() => [
    document.querySelector('#fl-flight').value, document.querySelector('#fl-offlineOnly').checked,
    document.querySelectorAll('#logIndicator .log-hud-metrics').length,
  ]);
  await page.locator('#detailSettingsTab').click();
  await page.locator('#logSettings [data-log=show]').click();
  await page.waitForTimeout(1250);
  const book = await page.locator('#fl-logbook').isVisible();
  await page.close();
  assert.deepEqual([retained, ...after, book], [true, '', false, 0, true]);
}

// A tab owns its content and scroll position, not the map/panel split.
async function checkTabPanelSize() {
  const layouts = [
    [390, 844, 'phone'], [1032, 1344, 'pad'], [1024, 736, 'pad'],
    [1280, 800, 'desktop'], [1100, 720, 'mac'],
  ];
  for (const [width, height, device] of layouts) {
    const touch = device === 'phone' || device === 'pad';
    const drawer = touch && height > width;
    const page = await createPage(width, height, { hasTouch: touch, isMobile: touch });
    await page.addInitScript(() => localStorage.setItem('navplannerMapSourceMode', 'offline'));
    if (device === 'pad' || device === 'mac') {
      // The drawer installs its drag handler only once, at startup.
      const platform = device === 'mac' ? 'mac' : 'ios';
      await page.route(origin + '/', async route => {
        const response = await route.fetch();
        const body = (await response.text()).replace('<html ', `<html data-device="pad" data-platform="${platform}" `);
        await route.fulfill({ response, body });
      });
    }
    await page.goto(origin);
    await page.waitForFunction(async () => (await import('/app.js')).state.appInitialized);
    if (device === 'mac') {
      // Catalyst's minimum window at +2 UI zoom, with both panels open.
      const scale = 0.9 * 1.16;
      await page.addStyleTag({ content: 'html { --ui-zoom-scale: ' + scale
        + ' !important; --ui-viewport-height: ' + 100 / scale + 'vh !important; }' });
      await page.locator('#sidebarExpandButton').click();
    }
    const geometry = async () => ({
      map: await page.locator('.map-wrap').boundingBox(),
      panel: await page.locator(drawer ? '.panel:visible' : '.detail-panel').boundingBox(),
      divider: drawer ? await page.locator('#mobilePanelDragHandle').boundingBox() : null,
    });
    const attr = drawer ? 'data-mobile-tab' : 'data-detail-tab';
    const changeTab = async (tab, expected) => {
      const button = page.locator('button[' + attr + '=' + tab + ']');
      await button.click();
      assert.ok(await button.evaluate(el => el.classList.contains('active')), device + ': inactive ' + tab);
      assert.deepEqual(await geometry(), expected, device + ': panel resized switching to ' + tab);
    };
    const initial = await geometry();
    assert.ok(initial.panel.x + initial.panel.width <= width, device + ': panel outside viewport');
    assert.ok(initial.map.width > 2, device + ': panels collapsed the map');
    for (const tab of ['query', 'calculate', 'log', 'settings', 'airport']) await changeTab(tab, initial);
    if (drawer) {
      await changeTab('log', initial);
      const handle = initial.divider;
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - 90, { steps: 5 });
      await page.mouse.up();
      const adjusted = await geometry();
      assert.ok(adjusted.panel.height > initial.panel.height, 'drawer drag had no effect');
      for (const tab of ['plan', 'settings', 'log', 'calculate', 'plan']) await changeTab(tab, adjusted);
      await page.locator('#mobilePanelDragHandle').click();
      await page.waitForFunction(() => document.body.dataset.mobilePanel === 'expanded');
      const expanded = await geometry();
      assert.ok(expanded.panel.height > adjusted.panel.height, 'drawer did not expand');
      for (const tab of ['log', 'airport', 'plan']) await changeTab(tab, expanded);
    }
    await page.close();
  }
}

async function checkCockpit(width, height, language) {
  const mobile = width < 540;
  const page = await createPage(width, height, { hasTouch: true, isMobile: mobile });
  await page.addInitScript(language => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    localStorage.setItem('navplannerLanguageMode', language);
    localStorage.setItem('navplannerThemeMode', 'day');
    const started = Date.now() / 1000 - 30;
    const active = { id: 'live', state: 'recording', started, count: 0, duration: 30, segments: 0, plan: [] };
    const points = [];
    const device = { capable: true, supportsLiveActivities: true, authorization: 'precise', receiver: 'builtIn' };
    const settings = { power: 'auto', liveActivity: true, metric: false };
    window.firstFix = () => {
      points.push({ time: Date.now() / 1000, lat: 40, lon: 116,
        altitudeM: 1000, speedMps: 60, source: 'system', segment: 1 });
      active.count = active.segments = 1;
    };
    window.pauses = 0;
    window.openOffsets = [];
    window.webkit = { messageHandlers: { flightLog: { async postMessage(body) {
      const { action, offset = 0 } = JSON.parse(body);
      if (action === 'takeLink') return '{}';
      if (action === 'list') return JSON.stringify({ records: [active], activeId: active.id });
      if (action === 'pause') { active.state = 'paused'; window.pauses++; }
      if (action === 'resume') active.state = 'recording';
      if (action === 'open') {
        window.openOffsets.push(offset);
        return JSON.stringify({
          revision: 'fixed', offset, pressureOffset: 0,
          record: { summary: active, points: points.slice(offset), pressure: [], events: [] },
        });
      }
      return JSON.stringify({ active, latest: points.at(-1), device, settings, markTime: started + 5 });
    } } } };
  }, language);
  const tab = name => page.locator(mobile ? '.mobile-bottom-tab[data-mobile-tab=' + name + ']'
    : '.detail-mode-tab[data-detail-tab=' + name + ']');
  const action = name => page.locator('#logMain [data-log=' + name + ']:visible');
  async function aligned(selector, count) {
    const items = await page.locator(selector).evaluate(row => {
      const bounds = row.getBoundingClientRect();
      return [...row.querySelectorAll('button')].filter(b => b.offsetWidth).map(b => {
        const rect = b.getBoundingClientRect();
        return { y: rect.y, width: rect.width, height: rect.height, end: bounds.right - rect.right };
      });
    });
    assert.equal(items.length, count);
    for (const key of ['y', 'width', 'height']) {
      assert.ok(items.every(item => Math.abs(item[key] - items[0][key]) < 1), JSON.stringify(items));
    }
    assert.ok(Math.abs(items.at(-1).end) < 1, JSON.stringify(items));
  }
  await page.goto(origin);
  await tab('log').click();
  await page.locator('#fl-live-actions').waitFor();
  await aligned('#fl-live-actions', 3);
  await action('finish').click();
  await aligned('#fl-confirm .log-btn-row', 3);
  // A fix received while confirmation is open must remove the discard option.
  await page.evaluate(() => window.firstFix());
  await page.locator('#fl-confirm [data-log=discard]').waitFor({ state: 'hidden', timeout: 3500 });
  await aligned('#fl-confirm .log-btn-row', 2);
  await action('cancel').click();
  await action('pause').evaluate(button => { button.click(); button.click(); });
  await action('resume').waitFor();
  assert.equal(await page.evaluate(() => window.pauses), 1);
  await aligned('#fl-live-actions', 2);
  await action('resume').click();
  await action('pause').waitFor();
  await page.waitForFunction(() => document.querySelector('#fl-alt').textContent !== '—', null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => window.openOffsets.at(-1)), 1, 'resume should only load deltas');
  await action('finish').click();
  await aligned('#fl-confirm .log-btn-row', 2);
  await action('cancel').click();
  await action('mark').click();
  await page.locator('[data-log-quickmark=cruise]').click();
  await page.locator('#fl-markNote').fill('In progress');
  await tab('settings').click();
  await page.locator('#logIndicator').click();
  await page.locator('#fl-markNote').waitFor();
  assert.equal(await page.locator('#fl-markNote').inputValue(), 'In progress');
  await action('cancel').click();
  await page.locator('[data-log-color=quality]').tap();
  const selected = await page.locator('.log-color-bar :checked + span').evaluate(n => getComputedStyle(n).backgroundImage);
  assert.match(selected, /linear-gradient/);
  assert.equal(selected, await tab('log').evaluate(n => getComputedStyle(n).backgroundImage));
  assert.ok(await page.locator('.log-color-bar input:not(:checked) + span').evaluateAll(nodes =>
    nodes.every(n => getComputedStyle(n).backgroundColor === 'rgba(0, 0, 0, 0)')));
  await tab('settings').click();
  assert.ok(await page.locator('.map-source-choice.active span, .app-icon-choice.active span, .online-map-provider-choice.active small')
    .evaluateAll(nodes => nodes.length >= 3 && nodes.every(n => getComputedStyle(n).color === 'rgb(247, 252, 255)')));
  await page.close();
}

// A normal iPad portrait drawer with the same short pause and three channels
// as a live recording. A scrollable card can be "visible" to Playwright even
// when its axes and scrubber are entirely below the tab bar.
async function checkLiveProfileLayout() {
  const page = await createPage(1032, 1344, { hasTouch: true, isMobile: true });
  await page.addInitScript(() => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    localStorage.setItem('navplannerLanguageMode', 'zh-Hans');
    localStorage.setItem('navplannerThemeMode', 'day');
    const started = Date.now() / 1000 - 3;
    const active = { id: 'short', state: 'recording', started, count: 6, segments: 2, duration: 2.5, plan: [] };
    const points = [0.4, 1, 1.6, 2.4, 2.7, 3].map((time, i) => ({
      time: started + time, lat: 31, lon: 121 + i / 10000, segment: i < 3 ? 1 : 2,
      altitudeM: 10670 + i / 1000, speedMps: 45, source: 'system',
    }));
    const pressure = points.map(({ time }, i) => ({ time, hPa: 902.5 - i * 0.1 }));
    const events = [{ time: started + 1.7, kind: 'pause' }, { time: started + 2.2, kind: 'resume' }];
    let revision = 'short';
    window.replayLateFix = () => {
      // A late fix forces a new journal revision, but it's the same flight.
      revision = 'replayed';
      points.splice(5, 0, { ...points[4], time: started + 2.85 });
      points.push({ ...points.at(-1), time: started + 4, altitudeM: 10671 });
      active.count = points.length;
      active.duration = 3.5;
    };
    window.resumeWithoutFix = () => {
      events.push({ time: started + 4.5, kind: 'pause' }, { time: started + 5, kind: 'resume' });
      active.duration = 4.5;
    };
    window.profilePolls = 0;
    window.webkit = { messageHandlers: { flightLog: { async postMessage(body) {
      const request = JSON.parse(body);
      const { action } = request;
      if (action === 'status') window.profilePolls++;
      if (action === 'open') {
        const offset = request.revision === revision ? request.offset : 0;
        const pressureOffset = request.revision === revision ? request.pressureOffset : 0;
        return JSON.stringify({
          revision, offset, pressureOffset,
          record: { summary: active, events, points: points.slice(offset), pressure: pressure.slice(pressureOffset) },
        });
      }
      if (action === 'list') return JSON.stringify({ records: [active] });
      if (action === 'takeLink') return '{}';
      return JSON.stringify({ active, latest: points.at(-1), device: { capable: true, authorization: 'precise' } });
    } } } };
  });
  await page.goto(origin);
  await page.evaluate(() => {
    Object.assign(document.documentElement.dataset, { device: 'pad', platform: 'ios' });
    window.dispatchEvent(new Event('resize'));
  });
  // Exercise the native iPad base zoom rather than Local Web's 0.828.
  await page.addStyleTag({ content: `
    html { --ui-zoom-scale: 1 !important; --ui-viewport-height: 100vh !important; }
    @media (orientation: landscape) {
      html[data-device=pad] { --ui-zoom-scale: 0.8 !important; --ui-viewport-height: 125vh !important; }
    }
  ` });
  await page.locator('.mobile-bottom-tab[data-mobile-tab=log]').click();
  await page.locator('#fl-live-actions [data-log=finish]').click();
  await page.locator('#fl-confirm').waitFor();
  const profile = page.locator('.flight-log-profile');
  const bounds = await profile.boundingBox();
  const tabs = await page.locator('.mobile-bottom-tabs').boundingBox();
  assert.ok(bounds.y + bounds.height <= tabs.y, 'profile extends under tabs: ' + JSON.stringify({ bounds, tabs }));
  assert.match(await profile.locator('.flight-log-axes').textContent(), /暂停/);
  const gapPath = await profile.locator('path.flight-log-gaps').getAttribute('d') || '';
  assert.ok((gapPath.match(/M/g) || []).length >= 2, 'pause marker guides missing');
  assert.ok(!/[Zz]/.test(gapPath), 'pause marker must not be a filled rectangle');
  const ticks = await profile.locator('text.is-altitude').allTextContents();
  assert.ok(ticks.length >= 2);
  assert.equal(new Set(ticks).size, ticks.length, 'near-level flight needs distinct axis labels');
  for (const series of ['altitude', 'speed', 'pressure']) {
    const path = await profile.locator('path.is-' + series).getAttribute('d');
    assert.equal(path.match(/M/g)?.length, 2, 'pause bridged in ' + series);
  }
  const atPause = await profile.locator('input[type=range]').evaluate(input => {
    input.value = '2';
    input.dispatchEvent(new Event('input'));
    return ['alt', 'cabin', 'cabinAlt'].map(id => document.querySelector('#fl-' + id).textContent);
  });
  assert.deepEqual(atPause, ['—', '—', '—'], 'readout borrowed a sample across a pause');
  await page.setViewportSize({ width: 1024, height: 736 });
  await page.locator('#detailLogTab').waitFor();
  await profile.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const fits = await profile.evaluate(el => {
    const panel = el.closest('#logSection').getBoundingClientRect();
    const card = el.getBoundingClientRect();
    return { top: card.top - panel.top, bottom: panel.bottom - card.bottom };
  });
  assert.ok(fits.top >= -1 && fits.bottom >= -1, 'landscape iPad mini clipped: ' + JSON.stringify(fits));
  await profile.locator('input[type=range]').evaluate(input => {
    input.value = '2.7';
    input.dispatchEvent(new Event('input'));
  });
  assert.match(await page.locator('#fl-cabin').textContent(), /hPa/);
  await profile.locator('[data-series=alt]').click();
  await profile.locator('[data-series=spd]').click();
  const cabin = await profile.locator('path.is-pressure').boundingBox();
  const plot = await profile.locator('.flight-log-plot').boundingBox();
  assert.ok(cabin.height > plot.height / 4, 'sole pressure channel left in a narrow strip');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => { document.documentElement.dataset.device = 'phone'; });
  await profile.evaluate(el => el.scrollIntoView({ block: 'center' }));
  assert.ok(await profile.locator('.flight-log-profile-readout').evaluate(n => n.scrollWidth <= n.clientWidth + 1));
  assert.equal(await profile.locator('.flight-log-plot').evaluate(n => getComputedStyle(n).touchAction), 'pan-y');
  // Check a horizontal touch drag before panning vertically over the same
  // graph. The live poll may return to the latest point after release.
  const box = await profile.locator('.flight-log-plot').boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  async function touch(type, points) {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  }
  const cursorX = () => profile.locator('.flight-log-cursor').evaluate(el => el.getBoundingClientRect().x);
  await touch('touchStart', [{ x: x + 40, y }]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [{ x: x + 40 - i * 10, y }]);
  await page.waitForFunction(target => {
    const cursor = document.querySelector('.flight-log-cursor');
    return Math.abs(cursor.getBoundingClientRect().x - target) < 1;
  }, x - 40, { timeout: 2000 });
  const position = await cursorX();
  const thumb = await profile.locator('input').evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.left + 7.5 + (rect.width - 15) * (el.valueAsNumber / Number(el.max));
  });
  assert.ok(Math.abs(position - thumb) < 1, 'range thumb not aligned with cursor');
  const held = await profile.locator('.flight-log-profile-readout').textContent();
  assert.equal(await page.locator('#fl-health').textContent(), '查看历史点');
  const polls = await page.evaluate(() => window.profilePolls);
  await page.waitForFunction(n => window.profilePolls > n, polls);
  assert.equal(await profile.locator('.flight-log-profile-readout').textContent(), held, 'live poll replaced the held reading');
  await page.evaluate(() => window.replayLateFix());
  await page.waitForFunction(() => Number(document.querySelector('.flight-log-profile input').max) === 4);
  assert.equal(await profile.locator('.flight-log-profile-readout').textContent(), held, 'journal replay replaced the held reading');
  assert.notEqual(await profile.locator('.flight-log-cursor').evaluate(el => el.style.display), 'none');
  await touch('touchEnd', []);
  await page.waitForFunction(() => {
    const slider = document.querySelector('.flight-log-profile input');
    return slider.valueAsNumber === Number(slider.max);
  });
  // A stationary long press should reveal a sample while the finger is
  // still down. A short tap and a scrolling gesture must stay distinct.
  await touch('touchStart', [{ x: x - 40, y }]);
  await page.waitForFunction(target => {
    const cursor = document.querySelector('.flight-log-cursor');
    return Math.abs(cursor.getBoundingClientRect().x - target) < 1;
  }, x - 40, { timeout: 1500 });
  assert.equal(await page.locator('#fl-health').textContent(), '查看历史点');
  await touch('touchCancel', []);
  await page.waitForFunction(() => {
    const slider = document.querySelector('.flight-log-profile input');
    return slider.valueAsNumber === Number(slider.max);
  });
  const before = await page.locator('.detail-panel').evaluate(el => el.scrollTop);
  // A vertical drag must not move the selected time to the touch's x.
  await touch('touchStart', [{ x, y }]);
  assert.ok(Math.abs((await cursorX()) - x) > 10, 'vertical pan began with an unintended seek');
  for (let i = 1; i <= 6; i++) await touch('touchMove', [{ x, y: y - i * 12 }]);
  await touch('touchEnd', []);
  await page.waitForFunction(top => document.querySelector('.detail-panel').scrollTop > top + 10, before);
  await page.evaluate(() => window.resumeWithoutFix());
  await page.waitForFunction(() => Number(document.querySelector('.flight-log-profile input').max) > 5);
  const pendingFix = await profile.locator('input').evaluate(input => [4.75, 5.25].map(time => {
    input.value = String(time);
    input.dispatchEvent(new Event('input'));
    return document.querySelector('#fl-alt').textContent;
  }));
  assert.deepEqual(pendingFix, ['—', '—'], 'last fix leaked into a pause or the next recording window');
  await cdp.detach();
  await page.close();
}

async function checkLargeLibrary() {
  const page = await createPage(1400, 900);
  await page.addInitScript(() => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    const records = Array.from({ length: 5000 }, (_, i) => ({
      id: String(i), state: 'finished', started: 1700000000 + i, flight: 'FLT' + i, favorite: i === 4999,
    }));
    window.webkit = { messageHandlers: { flightLog: { async postMessage(body) {
      return JSON.parse(body).action === 'list' ? JSON.stringify({ records }) : '{}';
    } } } };
  });
  await page.goto(origin);
  await page.locator('#detailLogTab').click();
  const cards = page.locator('.log-flight-card');
  await cards.first().waitFor();
  const initial = await cards.count();
  assert.ok(initial <= 100);
  await page.locator('.log-lib-more').click();
  assert.equal(await cards.count(), initial * 2);
  await page.locator('.log-lib-search-row input').fill('FLT4999');
  assert.equal(await cards.count(), 1);
  assert.match(await cards.first().innerText(), /FLT4999/);
  await page.locator('.log-lib-search-row input').fill('');
  await page.locator('.log-lib-filter-btn').last().click();
  assert.equal(await cards.count(), 1);
  assert.match(await cards.first().innerText(), /FLT4999/);
  await page.close();
}

async function checkDeviceBridge() {
  const page = await createPage(440, 930);
  const requests = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (/^\/api\/(map-cache\/[^/]+\/|terrain\/)/.test(url.pathname)
        || url.hostname === 'tiles.openfreemap.org') requests.push(url.href);
  });
  await page.addInitScript(() => {
    localStorage.setItem('navplannerMapSourceMode', 'online');
    localStorage.setItem('navplannerOnlineMapProvider', 'arcgis');
    const active = { id: 'test', state: 'paused', started: 1000, duration: 30, count: 0, segments: 0, plan: [] };
    const settings = { power: 'best', offline: true, metric: false, liveActivity: false };
    window.logCommands = [];
    window.webkit = { messageHandlers: { flightLog: { async postMessage(body) {
      const command = JSON.parse(body);
      window.logCommands.push(command.action);
      if (command.action === 'takeLink') return '{}';
      if (command.action === 'list') return '{"records":[],"bytes":0}';
      if (command.action === 'open') return JSON.stringify({
        revision: 'fixture', record: { summary: active, events: [], points: [], pressure: [] }, offset: 0, pressureOffset: 0,
      });
      return JSON.stringify({ active, settings, device: { capable: true, receiver: 'wifiOnly', authorization: 'denied' } });
    } } } };
  });
  await page.goto(origin);
  await page.locator('#logIndicator').click();
  await page.locator('#logMain [data-log="resume"]').click();
  await page.waitForFunction(() => window.logCommands.includes('permissions'));
  assert.equal(await page.evaluate(() => window.logCommands.includes('preview')), false);
  assert.deepEqual(requests, []);
  await page.close();
}

try {
  await checkTabPanelSize();
  await checkLiveProfileLayout();
  await checkCockpit(375, 812, 'zh-Hans');
  await checkCockpit(1366, 1024, 'en');
  await checkLargeLibrary();
  await checkLibrary();
  await checkReviewBoundaries();
  await checkStartHandoff();
  await checkDeviceBridge();
  assert.deepEqual(errors, []);
  console.log('PASS: stable tab dimensions, GPX/CSV, offline restoration, authorization, sparse replay, profile layout, zoom, touch and pause gaps, marks, footprints, XTE, PNG, trim, detection, draft and route match');
} finally {
  await browser.close();
}
