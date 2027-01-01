import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = new URL(process.env.SIMNAV_ORIGIN || 'http://127.0.0.1:8010').origin;
assert.equal(new URL(origin).hostname, '127.0.0.1');
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
const errors = [];

function boundsPayload() {
  return {
    west: 121.76,
    south: 31.13,
    east: 121.81,
    north: 31.15,
  };
}

async function exerciseProgress(page) {
  const result = await page.evaluate(async () => {
    const { createOfflineManager } = await import('/pages/offline.js');
    const running = { id: 'pack', transfer_id: 'attempt-1', running: true };
    const state = { offlineMapStatus: { download_job: running, resources: [{ id: 'kept' }] } };
    let reply;
    let reconciled = 0;
    const calls = [];
    const manager = createOfflineManager({
      state,
      fetchJson: async (path, options) => {
        calls.push([path, JSON.parse(options.body)]);
        return { download_job: await reply };
      },
      apply: (payload, activate, options) => {
        if (activate || !options.poll) throw new Error('Progress must not reselect a map');
        state.offlineMapStatus = payload;
      },
      refresh: async () => { reconciled++; },
      poll: () => {},
    });
    const hidden = value => Object.defineProperty(document, 'hidden', { configurable: true, value });
    try {
      hidden(true);
      await manager.pollProgress();
      if (calls.length) throw new Error('Hidden page polled');
      hidden(false);
      reply = { ...running, downloaded: 8 };
      await manager.pollProgress();
      const snapshot = state.offlineMapStatus;
      const readsDuringProgress = reconciled;
      reply = { ...running, running: false };
      await manager.pollProgress();
      reply = { ...running, transfer_id: 'attempt-2' };
      await manager.pollProgress();
      let release;
      reply = new Promise(resolve => { release = resolve; });
      const prior = manager.pollProgress();
      state.offlineMapStatus = { download_job: { ...running, transfer_id: 'attempt-3' } };
      release({ ...running, downloaded: 99 });
      await prior;
      return { snapshot, readsDuringProgress, reconciled, calls, latest: state.offlineMapStatus.download_job };
    } finally { delete document.hidden; }
  });
  assert.equal(result.readsDuringProgress, 0);
  assert.equal(result.snapshot.resources[0].id, 'kept');
  assert.equal(result.snapshot.download_job.downloaded, 8);
  assert.equal(result.reconciled, 2);
  assert.equal(result.latest.transfer_id, 'attempt-3');
  assert.equal(result.calls.length, 4);
  for (const call of result.calls) assert.deepEqual(call, ['/api/offline-maps/estimate', { progress_id: 'attempt-1' }]);
}

async function exerciseWideDrag(page, estimates) {
  for (const direction of [1, -1]) {
    const advanced = page.locator('.atlas-advanced');
    if (!await advanced.evaluate(node => node.open)) await advanced.locator('summary').click();
    await page.locator('[data-offline-bounds-action="global"]').click();
    await page.waitForFunction(() => document.querySelector('#offlineDownloadEstimate .atlas-pair'));
    await page.locator('[data-offline-bounds-action="select"]').click();
    const map = page.locator('#offlineBoundsMap');
    await map.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await map.boundingBox();
    const cssScale = width / await map.evaluate(node => node.clientWidth);
    const half = direction * cssScale * 256 / 3;
    const quote = page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/offline-maps/estimate')
      && request.postDataJSON()?.source_max_zoom === 2 && request.postDataJSON().west !== -180);
    await page.mouse.move(x + width / 2 - half, y + height / 2 - 12);
    await page.mouse.down();
    await page.mouse.move(x + width / 2 + half, y + height / 2 + 12, { steps: 3 });
    await page.mouse.up();
    await quote;
    await page.waitForFunction(() => document.querySelector('#offlineDownloadEstimate .atlas-pair'));
    const { east, west } = estimates.at(-1);
    assert.ok(Math.abs(east - west - 240) < 3, `Pointer drag preserves the displayed world copy: ${west} → ${east}`);
    const note = await page.locator('#atlasAreaNote').innerText();
    assert.match(note, direction > 0 ? /eastward|向东/ : /westward|向西/);
  }
  await page.locator('#offlineCorridorBoundsBtn').click();
  await page.locator('[data-preset="8"]').click();
}

async function exerciseViewport(width, height, device = 'desktop') {
  let downloadFinished = null;
  const estimates = [];
  const downloads = [];
  let catalogueReads = 0;
  const page = await browser.newPage({ viewport: { width, height }, isMobile: device === 'phone', hasTouch: device === 'phone' });
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.endsWith('/access/probe')) return route.fulfill({ json: { available: false } });
    if (url.pathname.startsWith('/api/offline-maps')) {
      if (url.pathname.endsWith('/estimate')) {
        const input = route.request().postDataJSON();
        if (input.progress_id) return route.fulfill({ json: { download_job: downloadFinished } });
        estimates.push(input);
        const hasDEM = Number(input.dem_zoom) > 0;
        const missing = { new_vector_tiles: 2, new_dem_tiles: hasDEM ? 1 : 0 };
        return route.fulfill({ json: {
          checkpoints: input.preflight ? {
            departure: missing, arrival: missing, alternate: missing, corridor: missing,
          } : undefined,
          matching_pack: input.preflight ? {
            id: 'atlas-existing', name: 'Existing vector', matched: 8, vector_edition: '20261221_010000_pt',
          } : undefined,
          previous_quote: input.resume_id ? {
            vector_edition: '20261221_010000_pt', estimated_bytes: 500000, reused: 10,
          } : undefined,
          vector_edition: '20261228_120000_pt',
          free_bytes: 10_000_000_000,
          reserve_bytes: 33_554_432,
          reused_bytes: 0,
          total: hasDEM ? 18 : 16,
          missing: hasDEM ? 18 : 16,
          reused: 0,
          vector_tiles: 16,
          dem_tiles: hasDEM ? 2 : 0,
          new_vector_tiles: 16,
          new_dem_tiles: hasDEM ? 2 : 0,
          vector_bytes: 1_800_000,
          dem_bytes: hasDEM ? 160_000 : 0,
          estimated_bytes: hasDEM ? 1_960_000 : 1_800_000,
          storage_bytes: hasDEM ? 2_022_000 : 1_860_000,
          allowed: true,
          source_max_zoom: 8,
          dem_zoom: hasDEM ? 6 : null,
          bounds: input.west == null ? boundsPayload() : {
            west: input.west, east: input.east, south: input.south, north: input.north,
          },
          preview: [[48, 36], [49, 36], [48, 37]],
        } });
      }
      if (url.pathname.endsWith('/download') && route.request().method() === 'POST') {
        downloads.push(route.request().postDataJSON());
        downloadFinished = {
          id: 'atlas-browser-test', transfer_id: 'attempt-browser', name: 'Browser QA', running: true, downloaded: 0,
          network_bytes: 0, cache_bytes: 4096, bytes_saved: 2048, reserved_bytes: 1024,
          total: 18, bytes_downloaded: 0, phase: 'vector', download_workers: 4,
        };
        return route.fulfill({ json: { download_job: downloadFinished } });
      }
      if (url.pathname.endsWith('/cancel')) {
        assert.equal(route.request().postDataJSON().id, 'attempt-browser');
        downloadFinished = { ...downloadFinished, running: false, aborted: true, reason: 'cancelled' };
        return route.fulfill({ json: { download_job: downloadFinished } });
      }
      if (url.pathname.endsWith('/delete')) {
        return route.fulfill({ json: { resources: [], partial_packs: [], download_job: null,
          atlas_bytes: 0, imported_bytes: 0 } });
      }
      if (url.pathname.includes('/resource/') || url.pathname.includes('/tile/')) {
        return route.fulfill({ status: 204 });
      }
      if (route.request().method() === 'GET') {
        catalogueReads += 1;
        return route.fulfill({ json: {
          resources: [{
            id: 'atlas-existing', name: 'Existing vector', kind: 'vector', storage_layout: 'atlas_v2',
            active: true, source_max_zoom: 8, vector_tiles: 14, dem_tiles: 0, tile_count: 14,
            size_bytes: 1_200_000, bounds: boundsPayload(),
          }, ...Array.from({ length: 12 }, (_, index) => ({
            id: 'atlas-' + index, name: 'Package ' + index, size_bytes: 1024, kind: 'vector', revision: 'r1',
          }))],
          active_id: 'atlas-existing',
          active: 'Existing vector',
          partial_packs: [{
            id: 'atlas-incomplete', name: 'Incomplete', saved: 0, total: 16,
            size_bytes: 0, vector_edition: '20261228_120000_pt',
          }],
          download_job: downloadFinished,
          atlas_bytes: 1_200_000 + catalogueReads * 500_000,
          imported_bytes: 0,
        } });
      }
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ json: {} });
    return route.continue();
  });

  if (device === 'phone') {
    await page.route(origin + '/', async route => {
      const response = await route.fetch();
      const marker = '<html ';
      const body = (await response.text()).replace(marker,
        '<html data-device="phone" data-platform="ios" data-map-source-mode="offline" ');
      await route.fulfill({ response, body });
    });
  }

  await page.addInitScript(language => {
    localStorage.setItem('navplannerMapSourceMode', 'offline');
    localStorage.setItem('navplannerLanguageMode', language);
  }, device === 'phone' ? 'zh-Hans' : 'en');
  await page.goto(origin);
  if (device === 'phone') await page.locator('[data-mobile-tab="settings"]').first().click();
  else await page.locator('#detailSettingsTab').click();
  const settings = page.locator('#offlineMapSettingsPanel');
  await settings.waitFor({ state: 'visible' });
  const modal = page.locator('#offlineMapModal');
  if (device === 'desktop') {
    await page.locator('#manageOfflineMapsButton').click();
    await modal.waitFor({ state: 'visible' });
    assert.equal(await page.locator('#atlasPreflight').count(), 0);
    await page.locator('#atlasDownload').click();
    await page.waitForFunction(() => document.querySelector('#offlineDownloadEstimate .atlas-pair'));
    assert.ok(await page.locator('#offlineCorridorBoundsBtn').isDisabled());
    assert.ok(!estimates.at(-1).route);
    await modal.locator('.offline-map-close').click();
    assert.equal(downloads.length, 0);
  }
  await page.evaluate(async () => {
    const { state, applyThemeMode } = await import('/app.js');
    applyThemeMode(innerWidth < 700 ? 'night' : 'day', { persist: false, preserveOffline: true });
    const departure = { ident: 'KSEA', lat: 47.45, lon: -122.3 };
    const arrival = { ident: 'KSFO', lat: 37.62, lon: -122.38 };
    state.currentRoutePayload = { departure, arrival, points: [departure, { lat: 41, lon: -122 }, arrival] };
    state.currentRouteAirports = { departure: departure.ident, arrival: arrival.ident };
    state.alternateAirport = {
      airport_identifier: 'KOAK', airport_ref_latitude: 37.72, airport_ref_longitude: -122.22,
    };
  });
  await page.evaluate(async () => { (await import('/app.js')).state.planDirty = true; });
  await page.locator('#manageOfflineMapsButton').click();
  const dirtyHint = await page.evaluate(async () => (await import('/app.js')).t('atlas.planDirty'));
  assert.equal(await modal.locator('.atlas-preflight small').innerText(), dirtyHint);
  assert.equal(await modal.locator('#atlasPreflight').count(), 0);
  const before = estimates.length;
  await page.locator('#atlasDownload').click();
  assert.equal(await page.locator('#atlasCorridorNote').innerText(), dirtyHint);
  assert.ok(await page.locator('#offlineCorridorBoundsBtn').isDisabled());
  assert.ok(await page.locator('#offlineDownloadForm button[type=submit]').isDisabled());
  assert.equal(await page.locator('[data-offline-bounds-action=view]').getAttribute('aria-pressed'), 'false');
  await modal.locator('.offline-map-close').click();
  assert.equal(estimates.length, before, 'Do not silently quote a different area');
  await page.evaluate(async () => { (await import('/app.js')).state.planDirty = false; });
  await page.locator('#manageOfflineMapsButton').click();
  await modal.waitFor({ state: 'visible' });

  const selectedBounds = await page.evaluate(async () => {
    const module = await import('/pages/offline.js');
    return [
      module.selectionBounds({ lat: -10, lng: 179 }, { lat: 8, lng: -179 }),
      module.selectionBounds({ lat: 8, lng: -179 }, { lat: -10, lng: 179 }),
    ];
  });
  for (const bounds of selectedBounds) {
    assert.ok(bounds.west > bounds.east, 'A short hand-drawn region across the date line must stay narrow');
    assert.equal(bounds.south, -10);
    assert.equal(bounds.north, 8);
  }

  const spans = await page.evaluate(async () => {
    const { selectionBounds } = await import('/pages/offline.js');
    return [[179,181],[-89,90],[-90,91],[-120,120],[-200,200]].flatMap(([west,east]) =>
      [[west,east],[east,west]].map(([first,second]) => {
        const region = selectionBounds({ lat: 8, lng: first }, { lat: -10, lng: second }, { unwrapped: true });
        return region.east - region.west + (region.west > region.east ? 360 : 0);
      }));
  });
  assert.deepEqual(spans, [2,2,179,179,181,181,240,240,360,360]);

  const relief = page.locator('#offlineRelief');
  assert.ok(await relief.isDisabled(), 'Packages without DEM must not offer a nonfunctional relief switch');
  const removal = page.locator('#offlineMapManagePanel .atlas-confirm').first();
  assert.equal(await removal.evaluate(node => getComputedStyle(node).display), 'none');
  await page.locator('#offlineMapManagePanel .atlas-entry details summary').first().click();
  await page.locator('#offlineMapManagePanel [data-offline-action="delete"]').first().click();
  assert.equal(await removal.evaluate(node => getComputedStyle(node).display), 'flex');
  await removal.locator('[data-offline-action="keep"]').click();
  assert.equal(await removal.evaluate(node => getComputedStyle(node).display), 'none');

  const partial = modal.locator('[data-pack-id="atlas-incomplete"]');
  await partial.locator('[data-offline-action="resume"]').click();
  await partial.locator('[data-offline-action="confirm-resume"]').waitFor();
  assert.equal(downloads.length, 0, 'Asking for a revised quote must not start a transfer');
  const review = partial.locator('.atlas-resume-review');
  assert.match(await review.innerText(), /20261221_010000_pt/);
  assert.match(await review.innerText(), /20261228_120000_pt/);
  assert.match(await review.innerText(), /\+/);
  const secondQuote = page.waitForResponse(response => new URL(response.url()).pathname === '/api/offline-maps');
  await modal.locator('.atlas-refresh').evaluate(node => node.click());
  await secondQuote;
  assert.ok(await review.isVisible());
  await review.locator('[data-offline-action="dismiss-resume"]').click();

  const target = modal.locator('[data-pack-id="atlas-8"]');
  await target.locator('summary').click();
  await target.locator('[data-offline-action="delete"]').click();
  const savedScroll = await modal.locator('.offline-map-panels').evaluate(node => node.scrollTop);
  assert.ok(savedScroll > 0);
  const readsBefore = catalogueReads;
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/offline-maps');
  await modal.locator('.atlas-refresh').evaluate(node => node.click());
  await refreshed;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.ok(catalogueReads > readsBefore);
  assert.ok(await target.locator('.atlas-confirm').isVisible());
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.offlineAction), 'keep');
  assert.ok(Math.abs(savedScroll - await modal.locator('.offline-map-panels').evaluate(node => node.scrollTop)) < 2);
  await target.locator('[data-offline-action="keep"]').click();

  await exerciseProgress(page);
  await page.locator('#atlasPreflight').click();
  if (device === 'desktop') await exerciseWideDrag(page, estimates);
  const check = modal.locator('#atlasFlightCheck');
  await check.getByText(/KOAK/).first().waitFor();
  assert.match(await check.innerText(), /KSEA/);
  assert.match(await check.innerText(), /KSFO/);
  assert.match(await check.innerText(), /Existing vector/);
  assert.equal(estimates.at(-1).route.length, 3);
  assert.deepEqual(estimates.at(-1).alternate, { lat: 37.72, lon: -122.22 });
  assert.equal(downloads.length, 0, 'The preflight check is local only');
  const estimate = page.locator('#offlineDownloadEstimate');
  await page.waitForFunction(() => /Vector|矢量/.test(document.querySelector('#offlineDownloadEstimate')?.textContent || ''));
  assert.match(await estimate.innerText(), /Vector|矢量/);
  assert.equal(await page.locator('#offlineDownloadEstimate .atlas-pair').first().evaluate(node =>
    getComputedStyle(node).display), 'flex');
  assert.equal(await page.locator('#offlineMapModal .atlas-pair').first().evaluate(node =>
    getComputedStyle(node).display), 'flex');
  const submit = page.locator('#offlineDownloadForm button[type="submit"]');
  assert.ok(await submit.isEnabled());
  assert.equal(await page.locator('#offlineCorridorCacheDem').isChecked(), false);
  assert.match(await estimate.innerText(), /Vector|矢量/);
  const demToggle = page.locator('#offlineCorridorCacheDem');
  assert.ok((await demToggle.boundingBox()).width < 30, 'The DEM checkbox must not stretch and squeeze its label');
  await demToggle.check();
  await page.waitForFunction(() => document.querySelector('#offlineDownloadEstimate [data-layer="dem"]'));
  assert.match(await estimate.innerText(), /DEM|地形/);
  const modalRect = await modal.boundingBox();
  assert.ok(modalRect && modalRect.x >= 0 && modalRect.y >= 0
    && modalRect.x + modalRect.width <= width && modalRect.y + modalRect.height <= height);

  if (device === 'phone') {
    const body = await page.evaluate(() => ({
      ok: document.querySelector('#offlineMapModal .offline-map-dialog').scrollWidth
          <= document.querySelector('#offlineMapModal .offline-map-dialog').clientWidth
        && document.querySelector('#offlineMapModal .offline-map-dialog').getBoundingClientRect().right <= innerWidth + 1,
      viewport: [innerWidth, innerHeight],
      dialog: (() => {
        const node = document.querySelector('#offlineMapModal .offline-map-dialog');
        return [node.scrollWidth, node.clientWidth];
      })(),
      widest: [...document.querySelectorAll('#offlineMapModal :is(input,select,button,summary,.atlas-pair)')].map(node => {
        const rect = node.getBoundingClientRect();
        return { tag: node.tagName, id: node.id, cls: node.className, width: rect.width, right: rect.right };
      }).filter(item => item.right > innerWidth + 1).sort((a, b) => b.right - a.right).slice(0, 5),
    }));
    console.log(JSON.stringify({ phoneLayout: body }));
    assert.ok(body.ok, 'Phone map manager must not widen the viewport');
    assert.deepEqual(body.widest, [], 'Controls must fit inside the viewport');
  }

  if (device === 'desktop') {
    // The submit handler must not silently use a selection priced for a
    // previous route when another page restores a new active plan.
    await page.evaluate(async () => {
      const { state } = await import('/app.js');
      state.currentRoutePayload.points[1].lat = 42;
    });
    await submit.click();
    await modal.locator('#atlasNotice').waitFor();
    await page.waitForFunction(() => document.querySelector('#offlineDownloadEstimate [data-layer="dem"]'));
    assert.equal(estimates.at(-1).route[1].lat, 42);
    assert.equal(downloads.length, 0);
  }
  const directory = process.env.SIMNAV_QA_SCREENSHOTS;
  if (directory) await page.screenshot({ path: directory + `/offline-atlas-${device}.png` });
  await submit.click();
  await page.waitForFunction(() => document.querySelector('#offlineDownloadJobArea')?.hidden === false);
  assert.equal(await page.locator('#offlineDownloadJobArea progress').getAttribute('max'), '18');
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].confirmed_quote.estimated_bytes, 1_960_000);
  assert.ok(downloads[0].alternate);
  const job = page.locator('#offlineDownloadJobArea');
  assert.match(await job.innerText(), /Network 0 B|网络 0 B/);
  assert.match(await job.innerText(), /4\.0 KB/);
  assert.match(await job.innerText(), /2\.0 KB/);
  assert.match(await job.innerText(), /1\.0 KB/);
  await job.locator('[data-offline-action="cancel-download"]').click();
  await job.waitFor({ state: 'hidden' });
  await partial.locator('[data-offline-action="resume"]').click();
  const confirm = partial.locator('[data-offline-action="confirm-resume"]');
  await confirm.waitFor();
  assert.equal(downloads.length, 1);
  await confirm.click();
  await job.waitFor({ state: 'visible' });
  assert.equal(downloads.length, 2);
  assert.equal(downloads[1].resume_id, 'atlas-incomplete');
  assert.equal(downloads[1].confirmed_quote.vector_edition, '20261228_120000_pt');
  assert.equal(downloads[1].confirmed_quote.estimated_bytes, 1_800_000);
  await page.close();
}

try {
  await exerciseViewport(1360, 900);
  await exerciseViewport(390, 844, 'phone');
  assert.deepEqual(errors, []);
  console.log('PASS: Offline Atlas world-copy drag, preflight, edition review, list state, progress, DEM and phone/desktop layout');
} finally {
  await browser.close();
}
