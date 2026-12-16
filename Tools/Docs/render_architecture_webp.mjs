#!/usr/bin/env node
/**
 * Render docs/figures/fig-01-architecture.svg (1600x980 @ 2x = 3200x1960)
 * into 4 bilingual/dual-theme WebP diagrams (< 150 KB each) under Media/architecture/.
 *
 * Optional:
 *   --check-all <dir>   Also render all docs/figures/fig-*.svg to <dir> as PNGs
 *                       and run DOM bounding-box overflow/overlap diagnostics.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const figuresDir = path.join(repoRoot, 'docs', 'figures');
const archSvgPath = path.join(figuresDir, 'fig-01-architecture.svg');
const mediaArchDir = path.join(repoRoot, 'Media', 'architecture');
const MAX_WEBP_BYTES = 150_000;

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    process.env.PLAYWRIGHT_PATH,
    'playwright',
    'playwright-core',
  ].filter(Boolean);

  // Discover Homebrew Python Playwright bundled Node driver if present.
  const searchRoots = ['/opt/homebrew/lib', '/usr/local/lib'];
  const brewOpt = '/opt/homebrew/opt';
  if (fs.existsSync(brewOpt)) {
    for (const entry of fs.readdirSync(brewOpt)) {
      if (entry.startsWith('python@')) {
        searchRoots.push(path.join(brewOpt, entry, 'lib'));
      }
    }
  }
  for (const libDir of searchRoots) {
    if (!fs.existsSync(libDir)) continue;
    for (const pyVer of fs.readdirSync(libDir)) {
      if (!pyVer.startsWith('python')) continue;
      const driverPkg = path.join(libDir, pyVer, 'site-packages', 'playwright', 'driver', 'package');
      if (fs.existsSync(path.join(driverPkg, 'index.js'))) {
        candidates.push(driverPkg);
      }
    }
  }

  for (const candidate of candidates) {
    try {
      const mod = require(candidate);
      if (mod?.chromium) return mod;
    } catch {
      // Try next candidate
    }
  }
  throw new Error(
    'Unable to locate Playwright (tried PLAYWRIGHT_PATH, playwright, playwright-core, and Homebrew playwright driver).'
  );
}

function findBrowserExecutable() {
  const candidates = [
    process.env.BROWSER_PATH,
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function parseSvgDimensions(svgText) {
  const vbMatch = svgText.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
  if (vbMatch) {
    return { width: Math.round(Number(vbMatch[1])), height: Math.round(Number(vbMatch[2])) };
  }
  return { width: 1280, height: 780 };
}

function wrapSvgHtml(svgText, lang, theme) {
  const bg = theme === 'dark' ? '#0f172a' : '#ffffff';
  return `<!doctype html>
<html lang="${lang === 'en' ? 'en' : 'zh-CN'}" data-lang="${lang}" data-theme="${theme}">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: ${bg};
    overflow: hidden;
  }
  svg {
    display: block;
    width: 100vw;
    height: 100vh;
  }
</style>
</head>
<body>${svgText}</body>
</html>`;
}

function encodeWebpUnderBudget(pngPath, webpPath, maxBytes = MAX_WEBP_BYTES) {
  // Prefer crisp lossless / near-lossless WebP for vector diagrams; if Gaussian shadows
  // push lossless above budget, fall back to sharp-YUV text preset with exact target size.
  const fastStrategies = [
    { label: 'lossless-z6', args: ['-quiet', '-lossless', '-z', '6'] },
    { label: 'near-lossless-60', args: ['-quiet', '-near_lossless', '60', '-z', '6'] },
    { label: 'near-lossless-35', args: ['-quiet', '-near_lossless', '35', '-z', '6'] },
    {
      label: 'text-target-138k',
      args: ['-quiet', '-preset', 'text', '-sharp_yuv', '-m', '6', '-pass', '6', '-size', String(Math.min(138_000, maxBytes - 8_000))],
    },
  ];
  let best = { size: Infinity, label: 'none' };
  for (const s of fastStrategies) {
    execFileSync('cwebp', [...s.args, pngPath, '-o', webpPath]);
    const size = fs.statSync(webpPath).size;
    if (size < best.size) best = { size, label: s.label };
    if (size < maxBytes) {
      return { size, quality: s.label };
    }
  }
  throw new Error(
    `Encoded WebP ${webpPath} best size is ${best.size} bytes via ${best.label} (exceeds limit ${maxBytes} bytes).`
  );
}

async function inspectSvgLayout(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('svg');
    if (!svg) return { overflows: [], overlaps: [] };
    const svgBox = svg.getBoundingClientRect();
    const overflows = [];

    for (const card of svg.querySelectorAll('.pb-card')) {
      const rect = card.querySelector('rect');
      if (!rect) continue;
      const box = rect.getBoundingClientRect();
      for (const text of card.querySelectorAll('text')) {
        const style = getComputedStyle(text);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const tb = text.getBoundingClientRect();
        if (tb.width === 0 && tb.height === 0) continue;
        if (tb.right > box.right - 3 || tb.left < box.left + 2 || tb.bottom > box.bottom - 2 || tb.top < box.top + 1) {
          overflows.push({
            node: card.getAttribute('data-node') || 'card',
            text: text.textContent.trim(),
            deltaRight: Math.round(tb.right - box.right),
            deltaBottom: Math.round(tb.bottom - box.bottom),
          });
        }
      }
    }

    // Check visible texts against canvas bounds and pairwise overlaps
    const visibleTexts = [];
    for (const text of svg.querySelectorAll('text')) {
      const style = getComputedStyle(text);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const tb = text.getBoundingClientRect();
      if (tb.width === 0 || tb.height === 0) continue;
      if (tb.right > svgBox.right - 2 || tb.bottom > svgBox.bottom - 2) {
        overflows.push({
          node: 'canvas',
          text: text.textContent.trim(),
          deltaRight: Math.round(tb.right - svgBox.right),
          deltaBottom: Math.round(tb.bottom - svgBox.bottom),
        });
      }
      visibleTexts.push({ text: text.textContent.trim(), rect: tb });
    }

    const overlaps = [];
    for (let i = 0; i < visibleTexts.length; i += 1) {
      const a = visibleTexts[i].rect;
      for (let j = i + 1; j < visibleTexts.length; j += 1) {
        const b = visibleTexts[j].rect;
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 2 && oy > 2) {
          overlaps.push({
            a: visibleTexts[i].text,
            b: visibleTexts[j].text,
            ox: Math.round(ox),
            oy: Math.round(oy),
          });
        }
      }
    }
    return { overflows, overlaps };
  });
}

async function main() {
  const args = process.argv.slice(2);
  let checkAllDir = null;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--check-all' && args[i + 1]) {
      checkAllDir = path.resolve(args[i + 1]);
      i += 1;
    }
  }

  fs.mkdirSync(mediaArchDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simnav-arch-webp-'));
  const { chromium } = loadPlaywright();
  const executablePath = findBrowserExecutable();
  const browser = await chromium.launch({ executablePath, headless: true });

  let totalIssues = 0;

  try {
    // 1. Render 4 high-DPI WebPs from fig-01-architecture.svg (1600x980 @ 2x = 3200x1960)
    const archSvg = fs.readFileSync(archSvgPath, 'utf8');
    const archDim = parseSvgDimensions(archSvg);
    const variants = [
      { lang: 'en', theme: 'light', file: 'project-architecture-en-light.webp' },
      { lang: 'en', theme: 'dark', file: 'project-architecture-en-dark.webp' },
      { lang: 'zh', theme: 'light', file: 'project-architecture-zh-light.webp' },
      { lang: 'zh', theme: 'dark', file: 'project-architecture-zh-dark.webp' },
    ];

    const archContext = await browser.newContext({
      viewport: { width: archDim.width, height: archDim.height },
      deviceScaleFactor: 2,
    });
    const archPage = await archContext.newPage();

    for (const v of variants) {
      await archPage.setContent(wrapSvgHtml(archSvg, v.lang, v.theme), { waitUntil: 'load' });
      await archPage.evaluate(() => document.fonts?.ready);
      const diag = await inspectSvgLayout(archPage);
      const pngPath = path.join(tmpDir, `${v.lang}-${v.theme}.png`);
      const webpPath = path.join(mediaArchDir, v.file);
      await archPage.screenshot({ path: pngPath, type: 'png' });
      const { size, quality } = encodeWebpUnderBudget(pngPath, webpPath);
      console.log(
        `[webp] ${v.file}: ${size} bytes (${(size / 1024).toFixed(1)} KB, q=${quality}) | overflows=${diag.overflows.length} overlaps=${diag.overlaps.length}`
      );
      if (diag.overflows.length || diag.overlaps.length) {
        totalIssues += diag.overflows.length + diag.overlaps.length;
        console.warn('  layout diagnostics:', JSON.stringify(diag));
      }
      if (checkAllDir) {
        fs.mkdirSync(checkAllDir, { recursive: true });
        fs.copyFileSync(pngPath, path.join(checkAllDir, `fig-01-${v.lang}-${v.theme}.png`));
      }
    }
    await archContext.close();

    // 2. Optionally render all 8 SVGs for visual inspection + layout verification
    if (checkAllDir) {
      fs.mkdirSync(checkAllDir, { recursive: true });
      const svgFiles = fs.readdirSync(figuresDir)
        .filter((f) => /^fig-\d{2}-.*\.svg$/.test(f))
        .sort();

      for (const file of svgFiles) {
        const fullPath = path.join(figuresDir, file);
        const svgText = fs.readFileSync(fullPath, 'utf8');
        const dim = parseSvgDimensions(svgText);
        const slug = file.replace(/\.svg$/, '');
        const ctx = await browser.newContext({
          viewport: { width: dim.width, height: dim.height },
          deviceScaleFactor: 1.5,
        });
        const page = await ctx.newPage();
        for (const [lang, theme] of [['zh', 'light'], ['en', 'dark']]) {
          await page.setContent(wrapSvgHtml(svgText, lang, theme), { waitUntil: 'load' });
          await page.evaluate(() => document.fonts?.ready);
          const diag = await inspectSvgLayout(page);
          const outPng = path.join(checkAllDir, `${slug}-${lang}-${theme}.png`);
          await page.screenshot({ path: outPng, type: 'png' });
          console.log(
            `[check] ${slug} (${lang}/${theme}): overflows=${diag.overflows.length} overlaps=${diag.overlaps.length}`
          );
          if (diag.overflows.length || diag.overlaps.length) {
            totalIssues += diag.overflows.length + diag.overlaps.length;
            console.warn('  layout diagnostics:', JSON.stringify(diag));
          }
        }
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log(`Done. Total layout diagnostics: ${totalIssues}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
