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

async function exerciseViewport(width, height, device = 'desktop') {
  let downloadFinished = null;
  const page = await browser.newPage({ viewport: { width, height }, isMobile: device === 'phone', hasTouch: device === 'phone' });
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin && !url.pathname.includes('/access/probe')) return route.abort();
    if (url.pathname.startsWith('/api/offline-maps')) {
      if (url.pathname.endsWith('/estimate')) {
        const input = route.request().postDataJSON();
        const hasDEM = Number(input.dem_zoom) > 0;
        return route.fulfill({ json: {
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
          bounds: boundsPayload(),
          preview: [[48, 36], [49, 36], [48, 37]],
        } });
      }
      if (url.pathname.endsWith('/download') && route.request().method() === 'POST') {
        downloadFinished = {
          id: 'atlas-browser-test', name: 'Browser QA', running: true, downloaded: 0,
          total: 18, bytes_downloaded: 0, phase: 'vector', download_workers: 4,
        };
        return route.fulfill({ json: { download_job: downloadFinished } });
      }
      if (url.pathname.endsWith('/cancel') || url.pathname.endsWith('/delete')) {
        return route.fulfill({ json: { resources: [], partial_packs: [], download_job: null,
          atlas_bytes: 0, imported_bytes: 0 } });
      }
      if (route.request().method() === 'GET') {
        return route.fulfill({ json: {
          resources: [{
            id: 'atlas-existing', name: 'Existing vector', kind: 'vector', storage_layout: 'atlas_v2',
            active: true, source_max_zoom: 8, vector_tiles: 14, dem_tiles: 0, tile_count: 14,
            size_bytes: 1_200_000, bounds: boundsPayload(),
          }],
          active_id: 'atlas-existing',
          active: 'Existing vector',
          partial_packs: [],
          download_job: downloadFinished,
          atlas_bytes: 1_200_000,
          imported_bytes: 0,
        } });
      }
    }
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

  await page.addInitScript(() => localStorage.setItem('navplannerMapSourceMode', 'offline'));
  await page.goto(origin);
  if (device === 'phone') await page.locator('[data-mobile-tab="settings"]').first().click();
  else await page.locator('#detailSettingsTab').click();
  const settings = page.locator('#offlineMapSettingsPanel');
  await settings.waitFor({ state: 'visible' });
  await page.locator('#manageOfflineMapsButton').click();
  const modal = page.locator('#offlineMapModal');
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

  const relief = page.locator('#offlineRelief');
  assert.ok(await relief.isDisabled(), 'Packages without DEM must not offer a nonfunctional relief switch');
  const removal = page.locator('#offlineMapManagePanel .atlas-confirm').first();
  assert.equal(await removal.evaluate(node => getComputedStyle(node).display), 'none');
  await page.locator('#offlineMapManagePanel .atlas-entry details summary').first().click();
  await page.locator('#offlineMapManagePanel [data-offline-action="delete"]').first().click();
  assert.equal(await removal.evaluate(node => getComputedStyle(node).display), 'flex');
  await removal.locator('[data-offline-action="keep"]').click();
  assert.equal(await removal.evaluate(node => getComputedStyle(node).display), 'none');

  await page.locator('#atlasDownload').click();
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
  await page.locator('#offlineCorridorCacheDem').check();
  await page.waitForFunction(() => /DEM|地形/.test(document.querySelector('#offlineDownloadEstimate')?.textContent || ''));
  assert.match(await estimate.innerText(), /DEM|地形/);
  const modalRect = await modal.boundingBox();
  assert.ok(modalRect && modalRect.x >= 0 && modalRect.y >= 0
    && modalRect.x + modalRect.width <= width && modalRect.y + modalRect.height <= height);

  if (device === 'phone') {
    const body = await page.evaluate(() => ({
      ok: document.querySelector('#offlineMapModal .offline-map-dialog').scrollWidth
          <= document.querySelector('#offlineMapModal .offline-map-dialog').clientWidth
        && document.querySelector('#offlineMapModal .offline-map-dialog').getBoundingClientRect().right <= innerWidth + 1,
      viewport: [innerWidth, document.body.scrollWidth],
      dialog: (() => {
        const node = document.querySelector('#offlineMapModal .offline-map-dialog');
        return [node.scrollWidth, node.clientWidth];
      })(),
      widest: [...document.querySelectorAll('*')].map(node => {
        const rect = node.getBoundingClientRect();
        return { tag: node.tagName, id: node.id, cls: node.className, width: rect.width, right: rect.right };
      }).filter(item => item.right > innerWidth + 1).sort((a, b) => b.right - a.right).slice(0, 5),
    }));
    console.log(JSON.stringify({ phoneLayout: body }));
    assert.ok(body.ok, 'Phone map manager must not widen the viewport');
  }

  const directory = process.env.SIMNAV_QA_SCREENSHOTS;
  if (directory) await page.screenshot({ path: directory + `/offline-atlas-${device}.png` });
  await submit.click();
  await page.waitForFunction(() => document.querySelector('#offlineDownloadJobArea')?.hidden === false);
  assert.equal(await page.locator('#offlineDownloadJobArea progress').getAttribute('max'), '18');
  await page.close();
}

try {
  await exerciseViewport(1360, 900);
  await exerciseViewport(390, 844, 'phone');
  assert.deepEqual(errors, []);
  console.log('PASS: Offline Atlas date-line drawing, local-only estimates, budget copy, modal visibility, DEM gating and phone/desktop layout');
} finally {
  await browser.close();
}
