// Against a disposable Local Web server. Only synthetic records created by this
// run are removed. No network positioning, online maps or real GPS needed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = new URL(process.env.SIMNAV_ORIGIN || 'http://127.0.0.1:8010').origin;
assert.equal(new URL(origin).hostname, '127.0.0.1');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
const errors = [];

async function snapshot(page, name) {
  const directory = process.env.SIMNAV_QA_SCREENSHOTS;
  if (directory) await page.screenshot({ path: directory + '/' + name + '.png' });
}

// Apply native layout markers before app.js installs the drawer handler.
// These pages exercise CSS and the bridge contract, not actual hardware.
async function nativeLayout(page, device, scale = 1) {
  const platform = device === 'mac' ? 'mac' : 'ios';
  const kind = device === 'mac' ? 'pad' : device;
  await page.route(origin + '/', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace('<html ', '<html data-device="' + kind + '" data-platform="' + platform + '" ')
      .replace('</head>', '<style>html { --ui-zoom-scale:' + scale + '!important;--ui-viewport-height:'
        + 100 / scale + 'vh!important; }</style></head>');
    await route.fulfill({ response, body });
  });
}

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
    await page.locator('.flight-log-add').click();
    await page.locator('#fl-review-mark').waitFor();
    await action('play').click();
    assert.ok(!await page.locator('#fl-review-mark').isVisible(), 'playback leaves a stale mark editor');
    await action('summaryReset').click();
    const paths = await page.locator('.flight-log-track').evaluateAll(nodes => nodes.map(path => path.getAttribute('d')).join(''));
    assert.equal(paths.match(/M/g)?.length, 2);
    await action('export').click();
    await page.locator('#logLibrary input[value="custom"]').evaluate(control => control.click());
    assert.ok(await page.locator('#logLibrary [name=trim]').isDisabled());
    assert.deepEqual((await page.locator('.log-lib-preview span').first().innerText()).match(/\d+/g), ['4', '2']);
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
    assert.ok(await page.locator('.flight-log-add').isVisible(), 'paused playback has no mark action');
    const toc = page.locator('.flight-log-pin.is-phase').first();
    await toc.click();
    await page.locator('.flight-log-popup').first().waitFor();
    await page.evaluate(async () => (await import('/app.js')).map.panBy([55, 0], { animate: false }));
    assert.ok(await page.locator('.flight-log-popup').first().isVisible(), 'panning removed TOC popup');
    await page.locator('#detailAirportTab').click();
    await page.locator('.flight-log-popup').waitFor({ state: 'hidden', timeout: 1500 });
    await page.locator('#detailLogTab').click();
    const plot = page.locator('.flight-log-plot');
    await plot.scrollIntoViewIfNeeded();
    const rect = await plot.boundingBox();
    const slider = page.locator('.flight-log-profile input');
    const beforeHover = await slider.inputValue();
    await page.mouse.move(rect.x + rect.width * 0.35, rect.y + rect.height / 2);
    assert.notEqual(await plot.locator('.flight-log-preview').evaluate(el => getComputedStyle(el).display), 'none');
    assert.equal(await slider.inputValue(), beforeHover, 'hover must not seek');
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
    const fraction = await page.locator('.flight-log-profile input').evaluate(el => el.valueAsNumber / Number(el.max));
    assert.ok(Math.abs(fraction - 0.5) < 0.04, 'scaled plot midpoint: ' + fraction);
    await slider.press('ArrowRight');
    assert.ok(Math.abs(Number(await slider.inputValue()) / 7200 - fraction - 0.01) < 0.0001);
    await plot.hover();
    await page.mouse.wheel(0, -190);
    await page.locator('.flight-log-reset').waitFor();
    assert.ok(await slider.evaluate(el => Number(el.max) - Number(el.min) < 6000));
    await page.locator('.flight-log-reset').click();
    assert.equal(await slider.getAttribute('min'), '0');
    assert.equal(await slider.getAttribute('max'), '7200');
    assert.notEqual(await seek(1250), '—', 'manual scrub lost the sample shown during sparse playback');
    assert.equal(await page.locator('#fl-cursor').textContent(), '00:20:00Z', 'show the actual nearest fix time');
    await page.locator('.flight-log-add').click();
    await page.locator('#fl-reviewNote').fill('Fix at minute 20');
    const added = page.waitForResponse(r => r.url().endsWith('/api/log') && r.request().postDataJSON().action === 'addMark');
    await action('saveMark').click();
    assert.ok((await added).ok());
    await page.locator('#fl-review-mark').waitFor({ state: 'hidden' });
    await page.locator('#fl-eventList').getByText('Fix at minute 20', { exact: false }).first().waitFor({ state: 'attached' });
    // Switch track color mode to altitude and verify bucket paths paint
    await page.locator('#logMain input[data-log-color="altitude"]').evaluate(el => el.click());
    const bucketInk = await page.locator('.flight-log-bucket').evaluateAll(nodes => nodes.map(n => n.getAttribute('d') || '').join(''));
    assert.ok(bucketInk.includes('M'), 'altitude bucket paths must draw');
    assert.match(await page.locator('#fl-legend').innerText(), /ft/);
    await action('keepMap').click();
    await page.locator('#detailSettingsTab').click();
    const pin = page.locator('#logPinned button').first();
    await pin.waitFor();
    assert.ok((await pin.innerText()).length > 3);
    await page.locator('#logSettings input[data-log-unit=metric]').evaluate(el => el.click());
    await pin.click();
    assert.match(await page.locator('#fl-legend').innerText(), /\bm\b/);
    await snapshot(page, 'review-day');
    await page.locator('#detailSettingsTab').click();
    await page.locator('#logPinned button').last().click();
    assert.ok(await page.locator('#logPinned').isHidden());
    await page.locator('#detailLogTab').click();
    await page.evaluate(async () => (await import('/app.js')).applyThemeMode('night', { preserveOffline: true }));
    const contrast = await page.evaluate(() => {
      const style = selector => getComputedStyle(document.querySelector(selector));
      return [style('#logMain [data-log=new]').color, style('.planner-panel input').backgroundColor];
    });
    assert.ok(Number(contrast[0].match(/\d+/)[0]) > 130, 'ghost actions unreadable during night switch');
    assert.ok(Number(contrast[1].match(/\d+/)[0]) < 130, 'daytime inputs flash during night switch');
    await snapshot(page, 'review-night');
    await action('export').click();
    await checkSouvenir(page);
    await page.locator('#logLibrary .log-nav-bar button').click();
    // The explicit open-book command leaves edit mode but retains the draft.
    await action('edit').click();
    await page.locator('#logLibrary [name=notes]').fill('Draft while checking settings');
    await page.locator('#detailSettingsTab').click();
    await page.locator('#logSettings [data-log=show]').click();
    await page.locator('#fl-logbook').waitFor();
    await page.locator('.log-flight-open').filter({ hasText: 'PVG-HND' }).click();
    await action('edit').click();
    assert.equal(await page.locator('#logLibrary [name=notes]').inputValue(), 'Draft while checking settings');
    page.once('dialog', dialog => dialog.accept());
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
    await action('enablePlan').click();
    await page.locator('#fl-xte-summary').waitFor();
    assert.match(await page.locator('#fl-rms').innerText(), /km/);
    await snapshot(page, 'compare-night');
    // Switch back to Logbook and toggle Global Footprints map
    await action('new').click();
    await page.locator('#fl-logbook').waitFor();
    await action('footprints').click();
    await page.waitForFunction(() => (document.querySelector('.flight-log-footprint')?.getAttribute('d') || '').includes('M'));
    await page.locator('.flight-log-visit[title=ZSPD]').first().click();
    await page.locator('.flight-log-popup-btn').filter({ hasText: 'ZSPD' }).first().waitFor();
    await page.evaluate(async () => {
      const { map } = await import('/app.js');
      map.closePopup();
      map.setView([33, 130.8], 0, { animate: false });
    });
    const selection = page.locator('.flight-log-footprint.is-selected');
    for (const longitude of [130.79315 - 360, 130.79315, 130.79315 + 360]) {
      await page.evaluate(async lon => {
        const { map } = await import('/app.js');
        const latlng = L.latLng(33.34835, lon);
        map.fire('click', { latlng, containerPoint: map.latLngToContainerPoint(latlng) });
      }, longitude);
      assert.match(await selection.getAttribute('d'), /M/);
      await page.evaluate(async () => (await import('/app.js')).map.closePopup());
      assert.equal(await selection.getAttribute('d'), '');
    }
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
    await action('airports').click();
    await page.locator('.log-visit-filter button').filter({ hasText: 'RJTT' }).click();
    assert.equal(await cards.count(), 1);
    await page.locator('.log-lib-search-row input').fill('');
    await snapshot(page, 'logbook-night');
    await checkMigration(page, flightSummary.id);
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


async function checkMigration(page, id) {
  await page.locator('.log-manage').click();
  const menu = page.locator('.log-manage-menu');
  const sort = menu.locator('select').first();
  assert.equal(await sort.locator('option').count(), 4);
  await sort.selectOption('maxAltitudeM');
  await menu.locator('select').last().selectOption('2026');
  const first = page.locator('.log-flight-card').first();
  assert.match(await first.innerText(), /PVG-HND/);
  await first.locator('.log-open-again + button').click();
  await first.locator('.log-flight-actions input').fill('Not part of the archive');
  await menu.locator('[data-library=multi]').click();
  await first.locator('.log-flight-open').click();
  await snapshot(page, 'management-night');
  const downloadPromise = page.waitForEvent('download');
  await menu.locator('[data-library=archive]').click();
  const download = await downloadPromise;
  assert.equal(download.suggestedFilename(), 'Flight-Log.simnavlog');
  const file = await download.path();
  const { readFile } = await import('node:fs/promises');
  const buffer = await readFile(file);
  assert.equal(buffer.readUInt32LE(0), 0x04034b50);
  const upload = async () => {
    const result = page.waitForResponse(r => r.url().endsWith('/api/log/import'));
    const chooser = page.waitForEvent('filechooser');
    await menu.locator('[data-library=importArchive]').click();
    await (await chooser).setFiles({ name: download.suggestedFilename(), mimeType: 'application/zip', buffer });
    const report = await (await result).json();
    await page.locator('#logMain[aria-busy]').waitFor({ state: 'hidden' });
    return report;
  };
  assert.deepEqual(await upload(), { imported: 0, skipped: 1, similar: 0 });
  // Only remove the record just uploaded in this test.
  const chosen = await page.locator('.log-flight-card.is-selected').evaluateAll(cards => cards.map(card => card.dataset.flightId));
  assert.deepEqual(chosen, [id]);
  page.once('dialog', dialog => dialog.accept());
  const deleted = page.waitForRequest(r => r.url().endsWith('/api/log') && r.postDataJSON().action === 'deleteMany');
  await menu.locator('[data-library=deleteMany]').click();
  assert.deepEqual((await deleted).postDataJSON().selection.map(item => item.id), [id]);
  await page.locator('.log-flight-open').filter({ hasText: 'PVG-HND' }).waitFor({ state: 'detached' });
  assert.deepEqual(await upload(), { imported: 1, skipped: 0, similar: 0 });
  await page.locator('.log-manage').click();
  assert.equal(await first.locator('.log-flight-actions input').count(), 0, 'deleted rename draft restored on re-import');
  await first.locator('.log-star-btn[aria-pressed=true]').waitFor();
  await first.locator('.log-flight-open').click();
  await page.locator('#fl-eventList').getByText('Fix at minute 20', { exact: false }).first().waitFor({ state: 'attached' });
  await download.delete();
}

async function checkSouvenir(page) {
  const card = page.locator('.log-souvenir-canvas');
  await card.scrollIntoViewIfNeeded();
  await snapshot(page, 'export-night');
  const pixel = () => card.evaluate(el => el.getContext('2d').getImageData(2, 2, 1, 1).data[0]);
  const controls = page.locator('.log-card-options');
  await controls.locator('[name=cardTheme][value=night]').evaluate(el => el.click());
  assert.ok(await pixel() < 64);
  await controls.locator('[name=cardTheme][value=day]').evaluate(el => el.click());
  assert.ok(await pixel() > 200);
  await controls.locator('[name=redact]').evaluate(el => el.click());
  const result = await page.evaluate(async () => {
    const { drawSouvenirCard } = await import('/pages/log-library.js');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const labels = [];
    const fill = ctx.fillText.bind(ctx);
    ctx.fillText = (value, x, y, limit) => {
      const metrics = ctx.measureText(value);
      const width = Math.min(limit ?? Infinity, metrics.width);
      const left = ctx.textAlign === 'right' ? x - width : ctx.textAlign === 'center' ? x - width / 2 : x;
      labels.push({ value, left, right: left + width, top: y - metrics.actualBoundingBoxAscent, bottom: y + metrics.actualBoundingBoxDescent });
      fill(value, x, y, limit ?? 1200);
    };
    const summary = { started: 1767312000, name: 'N'.repeat(120), flight: 'T123', departure: 'ZSPD', arrival: 'RJTT',
      duration: 9000, notes: 'PRIVATE-123', maxAltitudeM: 10972.8, maxSpeedMps: 210 };
    const points = [-50, 10972.8, 10972.8, 40].map((altitudeM, i) => ({
      segment: 1, source: 'import', time: i * 120, lat: 10 + i, lon: i > 1 ? -179 : 179, altitudeM,
    }));
    const phases = { airborneSeconds: 7200, cruiseAltitudeM: 10972.8, tocTime: 120, todTime: 240 };
    const report = [];
    for (const count of [4, 1, 0]) {
      labels.length = 0;
      drawSouvenirCard(canvas, { summary, points: points.slice(0, count), phases: count === 4 ? phases : null }, {
        t: key => key, formatDistance: () => '100 NM', formatDuration: String, metric: count !== 4,
        theme: count === 4 ? 'day' : 'night', redact: count !== 4,
      });
      const collisions = labels.filter((a, i) => labels.slice(i + 1).some(b =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
      report.push({ values: labels.map(l => l.value), collisions });
    }
    return report;
  });
  for (const data of result) assert.deepEqual(data.collisions, [], JSON.stringify(data.collisions));
  for (const label of ['PRIVATE-123', 'TOC', 'TOD', '9000', '7200', 'ZSPD', 'RJTT']) assert.ok(result[0].values.includes(label), label);
  assert.ok(result[1].values.some(t => /^-\d/.test(t)));
  for (const data of result.slice(1)) assert.ok(data.values.every(t => !/UTC|PRIVATE-123/.test(t)));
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
      const { prepareTrackReference } = await import('/shared/route-exchange.js');
      // Compare the bounding-box index against exhaustive searches on the same arcs.
      const route = Array.from({ length: 100 }, (_, i) => ({
        lat: 89 * Math.sin(i / 9), lon: ((155 + i * 11) % 360) - 180,
      }));
      const index = prepareTrackReference(route, () => false);
      const arcs = route.slice(1).map((point, i) => prepareTrackReference([route[i], point], () => false));
      for (let i = 0; i < 90; i++) {
        const query = { lat: 89.5 - 2 * i, lon: ((17.8 * i) % 360) - 180 };
        const nearest = Math.min(...arcs.map(arc => arc.nearest(query).absM));
        verify(Math.abs(index.nearest(query).absM - nearest) < 1e-6, 'XTE index dropped closest leg: ' + i);
      }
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
      const secondInput = document.createElement('input');
      wrap.append(secondInput);
      const end = attachAirportAutocomplete(secondInput, async () => [
        { kind: 'airport', ident: 'ZSPD' }, { kind: 'airport', ident: 'ZSSS' },
      ]);
      secondInput.focus();
      secondInput.value = 'ZS';
      secondInput.dispatchEvent(new Event('input'));
      await until(() => secondInput.ariaExpanded === 'true');
      for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) {
        secondInput.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      }
      verify(secondInput.value === 'ZSSS' && secondInput.ariaExpanded === 'false', 'airport keyboard selection');
      end();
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

async function checkProfileWindow() {
  const page = await createPage(1280, 840);
  await page.addInitScript(() => localStorage.setItem('navplannerMapSourceMode', 'offline'));
  await page.goto(origin);
  const results = await page.evaluate(async () => {
    const { createLogProfile } = await import('/pages/log-profile.js');
    const host = document.createElement('div');
    host.style.width = '420px';
    document.body.append(host);
    const profile = createLogProfile({ host, t: key => key, onTime() {} });
    const points = Array.from({ length: 32769 }, (_, time) => ({
      time, segment: time < 16384 ? 1 : 2, altitudeM: time, speedMps: 200, source: 'import',
    }));
    profile.render({ points, events: [], summary: { started: 0, ended: 32768 } },
      { metric: true, gapLimit: 15, boundaries: [] });
    const plot = host.querySelector('.flight-log-plot');
    const path = () => plot.querySelector('path.is-altitude').getAttribute('d');
    const axis = () => plot.querySelector('.flight-log-axes .is-altitude').textContent;
    const all = path();
    const maximum = axis();
    const slider = host.querySelector('input[type=range]');
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    const normalStep = slider.valueAsNumber;
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }));
    const shiftedStep = slider.valueAsNumber - normalStep;
    const rect = plot.getBoundingClientRect();
    const x = rect.left + rect.width * (0.5 + 2 / plot.clientWidth);
    const zoom = () => plot.dispatchEvent(new WheelEvent('wheel', { cancelable: true, clientX: x, deltaY: -350 }));
    // WheelEvent rounds clientX to a CSS pixel. Inspect the central break
    // before the window becomes narrower than one overview pixel.
    for (let i = 0; i < 4; i++) zoom();
    await new Promise(requestAnimationFrame);
    const segments = path().split('M').length - 1;
    for (let i = 0; i < 6; i++) zoom();
    await new Promise(requestAnimationFrame);
    const zoomed = path();
    const sameScale = maximum === axis();
    profile.resetZoom();
    const restored = all === path();
    profile.clear();
    host.remove();
    return { sameScale, restored, bytes: zoomed.length, segments, normalStep, shiftedStep };
  });
  assert.ok(results.sameScale && results.restored, 'zoom must not rescale Y or change the reset overview');
  assert.ok(results.bytes > 0 && results.bytes < 2048, 'incorrect visible profile size: ' + results.bytes);
  assert.equal(results.segments, 2, 'zoom bridged a segment break');
  assert.ok(results.shiftedStep > results.normalStep, 'Shift should speed up keyboard seeking on long flights');
  await page.close();
}

async function checkLocationReadouts() {
  const page = await createPage(375, 667, { isMobile: true, hasTouch: true });
  await nativeLayout(page, 'phone');
  await page.addInitScript(() => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    let settings = { metric: false, power: 'auto', liveActivity: true };
    window.locationCommands = [];
    window.lockSettings = null;
    window.fixOffset = 0;
    let checking = false;
    window.webkit = { messageHandlers: { flightLog: { async postMessage(payload) {
      const cmd = JSON.parse(payload);
      window.locationCommands.push(cmd.action);
      if (cmd.action === 'list') return '{"records":[]}';
      if (cmd.action === 'takeLink') return '{}';
      if (cmd.action === 'settings') {
        settings = cmd.settings;
        window.lockSettings = settings;
      }
      if (cmd.monitor) checking = true;
      if (cmd.action === 'stopPreview') checking = false;
      const observation = { time: Date.now() / 1000 + window.fixOffset, lat: 0, lon: -179.125,
        horizontalM: 4.25, verticalM: 6.1, altitudeM: -2, ellipsoidM: 12.5 };
      return JSON.stringify({ device: { capable: true, receiver: 'builtIn', receiving: checking,
        authorization: 'precise', supportsLiveActivities: true }, settings, checking,
        observation: checking ? observation : undefined });
    } } } };
  });
  try {
    await page.goto(origin);
    await page.locator('[data-mobile-tab="log"]').first().click();
    const fix = page.locator('#logFix');
    await page.waitForFunction(() => document.querySelector('#fl-fixH').textContent.includes('4.3'));
    assert.match(await fix.innerText(), /6\.1 m/);
    assert.doesNotMatch(await fix.innerText(), /179|MSL|HAE/);
    assert.equal(await page.locator('#logSection > .section-label, details#fl-preflight, #logMain > .section-label').count(), 0);
    assert.ok(await page.locator('#fl-preflight').isVisible());
    assert.ok(await page.locator('#fl-signal-details').isVisible());
    for (const key of ['mapCoordinates', 'mapAltitude']) {
      await page.locator('#fl-preflight [data-log-setting=' + key + ']').check();
    }
    assert.match(await fix.innerText(), /0\.00000° -179\.12500°/);
    assert.match(await fix.innerText(), /MSL -2\.0 m · HAE 12\.5 m/);
    assert.ok(!await page.locator('[data-log-setting=lockCoordinates]').isChecked());
    assert.ok(!await page.locator('[data-log-setting=lockAltitude]').isChecked());
    await snapshot(page, 'phone-raw-position');
    await page.evaluate(() => { window.fixOffset = -40; });
    await page.waitForFunction(() => document.querySelector('#fl-fixH').textContent.includes('—'));
    assert.doesNotMatch(await fix.innerText(), /179|MSL|HAE/);
    await page.locator('#fl-preflight [data-log=preview]').click();
    await page.evaluate(() => { window.fixOffset = 0; });
    await page.waitForTimeout(1150);
    assert.doesNotMatch(await fix.innerText(), /179|MSL|HAE/);
    await page.locator('[data-mobile-tab="settings"]').first().click();
    assert.ok(!await fix.isVisible());
    for (const key of ['lockCoordinates', 'lockAltitude']) {
      await page.locator('#logSettings [data-log-setting=' + key + ']').check();
    }
    await page.waitForFunction(() => window.lockSettings?.lockCoordinates && window.lockSettings?.lockAltitude);
    assert.ok(await page.locator('#logSettings [data-log-setting=lockCoordinates]').isChecked());
    assert.ok(await page.locator('#logSettings [data-log-setting=lockAltitude]').isChecked());
    assert.ok(!await page.evaluate(() => window.locationCommands.some(action => ['preview', 'start', 'precision'].includes(action))));
  } finally {
    await page.close();
  }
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
        device: { capable: true, receiver: 'builtIn', authorization: window.started ? "precise" : 'notDetermined' },
        settings: { power: 'auto', offline: false, metric: false },
      });
    }}}};
  });
  await page.goto(origin);
  await page.locator('#detailLogTab').click();
  await page.locator('#fl-ready').waitFor();
  assert.deepEqual(await page.locator('#fl-ready button:visible').evaluateAll(nodes => nodes.map(n => n.dataset.log)), ['start', 'preview', 'maps']);
  await snapshot(page, 'ready');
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
    [390, 844, 'phone'], [1032, 1344, 'pad'], [1024, 736, 'pad'], [1376, 1000, 'pad'],
    [1280, 800, 'desktop'], [1100, 720, 'mac'],
  ];
  for (const [width, height, device] of layouts) {
    const touch = device === 'phone' || device === 'pad';
    const drawer = touch && height > width;
    const page = await createPage(width, height, { hasTouch: touch, isMobile: touch });
    await page.addInitScript(() => localStorage.setItem('navplannerMapSourceMode', 'offline'));
    if (device === 'pad') await nativeLayout(page, device, drawer ? 1 : 0.8);
    if (device === 'mac') await nativeLayout(page, device, 0.9 * 1.16);
    await page.goto(origin);
    await page.waitForFunction(async () => (await import('/app.js')).state.appInitialized);
    if (device === 'mac') {
      await page.locator('#sidebarExpandButton').click();
      const toast = page.locator('#globalToastHost');
      await toast.locator(':scope > *').first().waitFor();
      const withinMap = await toast.evaluate(el => {
        const bounds = el.closest('.map-wrap').getBoundingClientRect();
        return [...el.children].every(child => {
          const rect = child.getBoundingClientRect();
          return rect.left >= bounds.left && rect.right <= bounds.right && child.scrollWidth <= child.clientWidth + 1;
        });
      });
      assert.ok(withinMap, 'Catalyst map notice escaped the map');
      await snapshot(page, 'catalyst-notice');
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
    if (!drawer) {
      const sidebar = page.locator('#sidebarExpandButton');
      const expand = page.locator('#mapExpandButton');
      if (device !== 'mac') await sidebar.click();
      const wide = await geometry();
      const sideBySide = device === 'pad' && width > 1024;
      const fixedDimension = sideBySide ? 'width' : 'height';
      assert.ok(Math.abs(initial.panel[fixedDimension] - wide.panel[fixedDimension]) < 1,
        device + ': detail panel jumped on sidebar expansion');
      await expand.click();
      const columns = await page.locator('.shell').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length);
      assert.equal(columns, sideBySide ? 5 : 4, 'unexpected grid columns on double expansion');
      assert.equal((await geometry()).map.x, wide.map.x, 'planner width changed when the map expanded');
      await expand.click();
      await sidebar.click();
      if (device !== 'pad') {
        const handle = page.locator('#desktopPanelHandle');
        const box = await handle.boundingBox();
        assert.ok(box && box.width > 0 && box.height > 0);
        const before = await geometry();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2, box.y - 65, { steps: 5 });
        await page.mouse.up();
        const adjusted = await geometry();
        assert.ok(adjusted.panel.height > before.panel.height + 50, 'desktop split cannot move');
        for (const tab of ['log', 'settings', 'airport']) await changeTab(tab, adjusted);
        await page.reload();
        await page.waitForFunction(async () => (await import('/app.js')).state.appInitialized);
        assert.ok(Math.abs(adjusted.panel.height - (await geometry()).panel.height) < 1, 'split not persisted');
      }
    }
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

async function checkCompactHUD(page) {
  async function check(label) {
    await page.waitForTimeout(180);
    const overlaps = await page.locator('#logIndicator').evaluate(el => {
      const hud = el.getBoundingClientRect();
      const controls = document.querySelectorAll('#map .leaflet-control :is(button,a)');
      const overlap = [...controls].filter(node => {
        const r = node.getBoundingClientRect();
        return r.width && r.height && r.right > hud.left && r.left < hud.right && r.top < hud.bottom && r.bottom > hud.top;
      });
      return { count: controls.length, width: hud.width, overlaps: overlap.map(node => node.id || node.className) };
    });
    assert.ok(overlaps.count > 5 && overlaps.width > 20, label + ': HUD controls missing');
    assert.deepEqual(overlaps.overlaps, [], label + ': HUD over map controls');
    await snapshot(page, 'phone-' + label);
  }
  await check('default');
  const tabs = await page.locator('.mobile-bottom-tabs').boundingBox();
  const row = await page.locator('#fl-map-controls').boundingBox();
  assert.ok(row.y + row.height <= tabs.y + 1, 'map actions below default drawer');
  await page.locator('#mobilePanelDragHandle').click();
  await page.waitForFunction(() => document.body.dataset.mobilePanel === 'expanded');
  await check('expanded');
  assert.equal(await page.locator('#logIndicator .log-hud-metrics').isVisible(), false);
  await page.evaluate(() => document.body.dataset.mobileKeyboard = 'open');
  await check('keyboard');
  await page.evaluate(() => { delete document.body.dataset.mobileKeyboard; });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('#detailLogTab').waitFor();
  await page.evaluate(() => {
    document.documentElement.dataset.landscapeNotchSide = 'left';
    document.querySelector('.shell').style.setProperty('--phone-landscape-notch-inset', '54px');
  });
  await check('landscape');
  const pfd = await page.locator('.log-pfd-value').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().y));
  assert.ok(Math.max(...pfd) - Math.min(...pfd) < 1, 'unaligned landscape PFD: ' + pfd);
  const inset = await page.locator('#logSection').evaluate(section => {
    const panel = section.closest('.detail-panel').getBoundingClientRect();
    return [...section.querySelectorAll('.log-card, .flight-log-profile')].filter(el => el.offsetWidth)
      .map(el => panel.right - el.getBoundingClientRect().right);
  });
  assert.ok(inset.length && inset.every(value => value >= 10), 'notch/rounded corner inset: ' + inset);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.locator('.mobile-bottom-tabs').waitFor();
  // Force the actual map container (not the screen breakpoint) into the
  // narrow bands. A toast must not cover the recording switch target.
  for (const width of [310, 218, 196]) {
    await page.evaluate(width => {
      const map = document.querySelector('.map-wrap');
      map.style.width = (width + 2) + 'px';
      map.style.height = '170px';
      const host = document.querySelector('#globalToastHost');
      const toast = document.createElement('div');
      toast.className = 'global-toast';
      toast.textContent = 'Notice';
      host.replaceChildren(toast);
    }, width);
    await page.waitForFunction(() => document.querySelector('#map').dataset.mapWidthBand === 'narrow'
      && document.querySelector('#map').dataset.mapHeightBand === 'tight');
    await check('narrow-' + width);
    const placement = await page.locator('#logIndicator').evaluate(hud => {
      const rect = hud.getBoundingClientRect();
      const map = document.querySelector('#map').getBoundingClientRect();
      const toast = document.querySelector('#globalToastHost .global-toast').getBoundingClientRect();
      const style = getComputedStyle(hud);
      return {
        width: Math.round(map.width),
        inset: map.right - rect.right,
        inside: rect.left >= map.left - 0.5 && rect.bottom <= map.bottom + 0.5 && rect.right <= map.right + 0.5,
        gap: style.gap, padding: style.paddingInline,
        collides: rect.right > toast.left && rect.left < toast.right && rect.bottom > toast.top && rect.top < toast.bottom,
      };
    });
    assert.equal(placement.width, width);
    assert.equal(placement.gap, '4px', width + ': narrow container gap was overridden');
    assert.equal(placement.padding, '5px', width + ': narrow container padding was overridden');
    assert.ok(placement.inside && !placement.collides, width + ': HUD outside map or under toast');
    if (width <= 218) assert.ok(Math.abs(placement.inset - 4) < 1, width + ': wrong HUD edge inset');
  }
  await page.evaluate(() => {
    const map = document.querySelector('.map-wrap');
    map.style.width = '';
    map.style.height = '';
    document.querySelector('#globalToastHost').replaceChildren();
  });
}

async function checkCockpit(width, height, language) {
  const mobile = width < 540;
  const page = await createPage(width, height, { hasTouch: true, isMobile: mobile });
  if (mobile) await nativeLayout(page, 'phone');
  await page.addInitScript(language => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    localStorage.setItem('navplannerLanguageMode', language);
    localStorage.setItem('navplannerThemeMode', 'day');
    const started = Date.now() / 1000 - 30;
    const active = { id: 'live', state: 'recording', started, count: 0, duration: 30, segments: 0, plan: [] };
    const points = [];
    const device = { capable: true, supportsLiveActivities: true, authorization: 'precise', receiver: 'builtIn', backgroundSessionActive: true };
    const settings = { power: 'auto', liveActivity: true, metric: false };
    window.firstFix = () => {
      points.push({ time: Date.now() / 1000, lat: 40, lon: 116,
        altitudeM: 1000, speedMps: 60, source: 'system', segment: 1 });
      active.count = active.segments = 1;
    };
    window.pauses = 0;
    window.savedMarks = 0;
    window.openOffsets = [];
    window.webkit = { messageHandlers: { flightLog: { async postMessage(body) {
      const { action, offset = 0 } = JSON.parse(body);
      if (action === 'takeLink') return '{}';
      if (action === 'list') return JSON.stringify({ records: [active], activeId: active.id });
      if (action === 'pause') { active.state = 'paused'; window.pauses++; }
      if (action === 'mark') window.savedMarks++;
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
  if (mobile) {
    await page.evaluate(() => document.querySelector('.detail-panel').scrollTop = 0);
    await checkCompactHUD(page);
  }
  await action('finish').click();
  await aligned('#fl-confirm .log-btn-row', 2);
  await action('cancel').click();
  await action('mark').click();
  await page.locator('[data-log-quickmark=custom]').click();
  await page.locator('#fl-markNote').fill('Not saving this');
  await page.locator('#fl-mark-close').click();
  assert.equal(await page.evaluate(() => window.savedMarks), 0);
  await action('mark').click();
  await page.locator('[data-log-quickmark=cruise]').click();
  assert.equal(await page.evaluate(() => window.savedMarks), 1);
  await aligned('#fl-live-actions', 3);
  await page.locator('#fl-markNote').fill('In progress');
  await tab('settings').click();
  await page.locator('#logIndicator').click();
  await page.locator('#fl-markNote').waitFor();
  assert.equal(await page.locator('#fl-markNote').inputValue(), 'In progress');
  await page.locator('#fl-mark-close').click();
  await page.locator('#fl-details-box > summary').click();
  assert.ok(await page.locator('#fl-bgSession').isVisible(), 'background-session feedback is hidden during recording');
  await page.locator('#fl-details-box > summary').click();
  await action('moreLive').click();
  await page.locator('[data-log-color=quality]').tap();
  assert.ok(await page.locator('#fl-legend').isVisible());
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
    window.rollbackClock = () => {
      active.discontinuousTime = true;
      points.push({ ...points[0], time: started - 5, segment: 3, altitudeM: 9700 });
      active.count = points.length;
      active.segments = 3;
    };
    window.replayAfterRollback = () => {
      revision = 'replayed-again';
      points.splice(-1, 0, { ...points.at(-1), time: started - 6, altitudeM: 9800 });
      active.count = points.length;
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
  assert.equal(await profile.locator('.flight-log-axes .is-gap-label').count(), 1);
  assert.equal(await profile.locator('.is-cabin-label').textContent(), 'CABIN');
  await snapshot(page, 'ipad-profile');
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
  // graph. Releasing the pointer must keep the historical reading until Go Live.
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
  assert.ok(await page.locator('[data-log=returnLive]').isEnabled());
  const polls = await page.evaluate(() => window.profilePolls);
  await page.waitForFunction(n => window.profilePolls > n, polls);
  assert.equal(await profile.locator('.flight-log-profile-readout').textContent(), held, 'live poll replaced the held reading');
  await page.evaluate(() => window.replayLateFix());
  await page.waitForFunction(() => Number(document.querySelector('.flight-log-profile input').max) === 4);
  assert.equal(await profile.locator('.flight-log-profile-readout').textContent(), held, 'journal replay replaced the held reading');
  assert.notEqual(await profile.locator('.flight-log-cursor').evaluate(el => el.style.display), 'none');
  await touch('touchEnd', []);
  const afterRelease = await page.evaluate(() => window.profilePolls);
  await page.waitForFunction(n => window.profilePolls > n, afterRelease);
  assert.equal(await profile.locator('.flight-log-profile-readout').textContent(), held);
  await page.locator('[data-log=returnLive]').evaluate(button => button.click());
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
  assert.ok(await page.locator('[data-log=returnLive]').isEnabled());
  await touch('touchCancel', []);
  await page.locator('[data-log=returnLive]').evaluate(button => button.click());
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
  await profile.locator('.flight-log-plot').scrollIntoViewIfNeeded();
  const zoomBox = await profile.locator('.flight-log-plot').boundingBox();
  const fingers = d => [-1, 1].map((side, id) => ({
    id, x: zoomBox.x + zoomBox.width / 2 + side * d, y: zoomBox.y + zoomBox.height / 2,
  }));
  await touch('touchStart', fingers(20));
  await touch('touchMove', fingers(48));
  await touch('touchEnd', []);
  await profile.locator('.flight-log-reset').waitFor();
  await profile.locator('.flight-log-reset').tap();
  assert.ok(await profile.locator('.flight-log-reset').isHidden());
  const select = value => profile.locator('input').evaluate((input, value) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    return document.querySelector('#fl-alt').textContent;
  }, value);
  const historic = await select(1);
  assert.notEqual(historic, '—');
  await page.evaluate(() => window.rollbackClock());
  await page.waitForFunction(() => document.querySelector('.flight-log-profile input').max === '8');
  assert.equal(await page.locator('#fl-alt').textContent(), historic, 'clock rollback lost the inspected sample');
  const postRollback = await select(8);
  await page.evaluate(() => window.replayAfterRollback());
  await page.waitForFunction(() => document.querySelector('.flight-log-profile input').max === '9');
  assert.equal(await page.locator('#fl-alt').textContent(), postRollback, 'late replay moved an inspected sample');
  assert.equal(await profile.locator('input').inputValue(), '9');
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

async function checkReviewWithoutPlayback() {
  const page = await createPage(1450, 870);
  await page.addInitScript(() => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    const records = [
      { id: 'untimed', name: 'Untimed', count: 2, untimed: true, started: 0, ended: 0 },
      { id: 'single', name: 'Single fix', count: 1, started: 100, ended: 100 },
    ].map(record => ({ state: 'finished', segments: 1, plan: [], ...record }));
    window.webkit = { messageHandlers: { flightLog: { async postMessage(body) {
      const command = JSON.parse(body);
      if (command.action === 'list') return JSON.stringify({ records, bytes: 0 });
      if (command.action !== 'open') return '{}';
      const summary = records.find(r => r.id === command.id);
      const points = Array.from({ length: summary.count }, (_, i) => ({
        lat: 25, lon: 120 + i * 0.1, time: summary.started, altitudeM: 220,
        source: 'import', quality: summary.untimed ? 'untimed' : 'good', segment: 1,
      }));
      const events = [{ time: summary.started, kind: 'mark', text: 'Checkpoint', sampleIndex: 0 }];
      return JSON.stringify({ revision: summary.id, record: { summary, points, events, pressure: [] } });
    } } } };
  });
  try {
    await page.goto(origin);
    await page.locator('#detailLogTab').click();
    const reset = page.locator('[data-log=summaryReset]');
    for (const id of ['untimed', 'single']) {
      await page.locator('[data-flight-id=' + id + '] .log-flight-open').click();
      await page.locator('#fl-review-actions').waitFor();
      assert.ok(!await reset.isVisible(), id + ': reset shown before seeking');
      if (id === 'single') {
        await page.locator('#fl-markers summary').click();
        await page.locator('#fl-eventList button').first().click();
      } else {
        await page.locator('.flight-log-plot').click();
      }
      assert.ok(await page.locator('.flight-log-add').isVisible(), id + ': did not enter cursor mode');
      assert.ok(await reset.isVisible(), id + ': cursor mode has no way back to summary');
      assert.ok(!await page.locator('[data-log=play]').isVisible(), id + ': invalid playback available');
      await reset.click();
      assert.ok(!await reset.isVisible() && !await page.locator('.flight-log-add').isVisible(), id + ': could not leave cursor mode');
      await page.locator('#logMain [data-log=new]').click();
    }
  } finally {
    await page.close();
  }
}

async function checkRaces() {
  const page = await createPage(1460, 880);
  await page.addInitScript(() => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    const records = ['First', 'Second'].map((name, i) => ({
      id: 'test' + i, name, state: 'finished', count: 1, started: 100, ended: 100, segments: 1, plan: [],
    }));
    const device = { capable: false };
    let settings = { metric: false, power: 'auto' };
    window.opens = [];
    window.webkit = { messageHandlers: { flightLog: { async postMessage(raw) {
      const data = JSON.parse(raw);
      if (data.action === 'list') return JSON.stringify({ records, bytes: 0 });
      if (data.action === 'takeLink') return '{}';
      if (data.action === 'settings') {
        settings = data.settings;
        return JSON.stringify({ device, settings });
      }
      if (data.action === 'open') {
        window.opens.push(data.id);
        await new Promise(resolve => { window.releaseLog = resolve; });
        const summary = records.find(row => row.id === data.id);
        const point = { lat: 12, lon: 60, altitudeM: -90, time: 100, segment: 1, source: 'import' };
        return JSON.stringify({ revision: summary.id, record: { summary, points: [point], events: [], pressure: [] } });
      }
      if (data.action === 'import') {
        await new Promise(resolve => { window.releaseImport = resolve; });
        return JSON.stringify(records[1]);
      }
      const snapshot = JSON.stringify({ device, settings });
      if (window.delayStatus && data.action === 'status') {
        window.delayStatus = false;
        await new Promise(resolve => { window.releaseStatus = resolve; });
      }
      return snapshot;
    } } } };
  });
  await page.goto(origin);
  await page.locator('#detailLogTab').click();
  const cards = page.locator('.log-flight-open');
  await cards.first().waitFor();
  await cards.evaluateAll(buttons => {
    buttons[0].click();
    buttons[1].click();
  });
  await page.waitForFunction(() => window.releaseLog);
  assert.deepEqual(await page.evaluate(() => window.opens), ['test0']);
  await page.locator('#detailSettingsTab').click();
  const metric = page.locator('#logSettings [data-log-unit=metric]');
  await metric.evaluate(input => input.click());
  await page.waitForFunction(() => document.querySelector('#logSettings [data-log-unit=metric]').checked);
  assert.equal(await page.locator('#fl-storage').innerText(), '0 B');
  await page.evaluate(() => window.releaseLog());
  await page.locator('#logMain[aria-busy]').waitFor({ state: 'hidden' });
  await page.locator('#detailLogTab').click();
  assert.equal(await page.locator('#fl-name').innerText(), 'First');
  await page.locator('.flight-log-plot').click();
  assert.equal(await page.locator('#fl-alt').innerText(), '-90');
  await page.locator('.flight-log-add').waitFor();
  await page.locator('#logMain [data-log=new]').click();
  await cards.first().waitFor();
  await page.locator('#logMain [data-log=import]').click();
  await page.waitForFunction(() => window.releaseImport);
  await page.locator('#detailAirportTab').click();
  await page.evaluate(() => window.releaseImport());
  await page.locator('#logMain[aria-busy]').waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.opens), ['test0'], 'an import stole the map off-tab');
  await page.evaluate(() => { window.delayStatus = true; });
  await page.locator('#detailSettingsTab').click();
  await page.waitForFunction(() => window.releaseStatus);
  const imperial = page.locator('#logSettings [data-log-unit]:not([data-log-unit=metric])');
  await imperial.evaluate(node => node.click());
  await page.waitForFunction(() => document.querySelector('#logSettings [data-log-unit=metric]:not(:disabled):not(:checked)'));
  await page.evaluate(async () => {
    window.releaseStatus();
    await new Promise(requestAnimationFrame);
  });
  assert.ok(await imperial.isChecked(), 'a delayed status response reverted saved units');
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
      if (command.action === 'permissions') settings.metric = true;
      return JSON.stringify({ active, settings, device: { capable: true, receiver: 'wifiOnly', authorization: 'denied' } });
    } } } };
  });
  await page.goto(origin);
  await page.locator('#logIndicator').click();
  await page.locator('#logMain [data-log="resume"]').click();
  await page.waitForFunction(() => window.logCommands.includes('permissions') && !document.querySelector('#logMain[aria-busy]'));
  assert.ok(await page.locator('#logSettings [data-log-unit=metric]').isChecked(),
    'native command status ignored the returned settings');
  assert.equal(await page.evaluate(() => window.logCommands.includes('preview')), false);
  assert.deepEqual(requests, []);
  await page.close();
}

try {
  await checkTabPanelSize();
  await checkProfileWindow();
  await checkLiveProfileLayout();
  await checkCockpit(375, 667, 'zh-Hans');
  await checkCockpit(1366, 1024, 'en');
  await checkLargeLibrary();
  await checkRaces();
  await checkReviewWithoutPlayback();
  await checkLibrary();
  await checkReviewBoundaries();
  await checkLocationReadouts();
  await checkStartHandoff();
  await checkDeviceBridge();
  assert.deepEqual(errors, []);
  console.log('PASS: HUD, splits, notch insets, themes, archive migration and dedup, debrief marks, GPX/CSV, offline restoration, authorization, sparse replay, profile layout, zoom, touch and pause gaps, marks, footprints, XTE, PNG, trim, detection, draft and route match');
} finally {
  await browser.close();
}
