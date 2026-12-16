/**
 * SimNav Studio Documentation Runtime (Zero-dependency, file:// friendly)
 * Features:
 *  1. Theme toggle (Light / Dark, localStorage + prefers-color-scheme)
 *  2. Bilingual toggle (ZH / EN, localStorage, syncs html[lang] & title & placeholders)
 *  3. Left .rail passive scroll-spy + mobile .compact auto-collapse
 *  4. Automatic one-click Copy button on <pre> code blocks (with file:// fallback)
 *  5. PaperBanana interactive SVG viewer (node/edge highlight + source inspector + Lightbox zoom/pan)
 *  6. Real-time search filter (#docSearch / #search) for reference.html & reader.html
 */
(() => {
  'use strict';

  const STORAGE_THEME = 'simnav-docs-theme';
  const STORAGE_LANG = 'simnav-docs-lang';
  const root = document.documentElement;

  function safeStorageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore storage errors under strict file:// security policies.
    }
  }

  function getLang() {
    return root.dataset.lang === 'en' ? 'en' : 'zh';
  }

  function getTheme() {
    return root.dataset.theme === 'dark' ? 'dark' : 'light';
  }

  function t(zh, en) {
    return getLang() === 'en' ? en : zh;
  }

  /* --------------------------------------------------------------------------
     1 & 2. Theme & Language State Synchronization
     -------------------------------------------------------------------------- */

  function syncThemeAwareImages() {
    const theme = getTheme();
    const lang = getLang();
    for (const img of document.querySelectorAll('img[data-light-src], img[data-zh-light-src]')) {
      const langKey = `${lang}${theme === 'dark' ? 'Dark' : 'Light'}Src`;
      const themeKey = theme === 'dark' ? 'darkSrc' : 'lightSrc';
      const next = img.dataset[langKey] || img.dataset[themeKey];
      if (next && img.getAttribute('src') !== next) {
        img.setAttribute('src', next);
      }
    }
  }

  function syncToggleButtons() {
    const theme = getTheme();
    const lang = getLang();

    for (const btn of document.querySelectorAll('[data-toggle-theme], [data-theme-toggle], #themeToggle')) {
      const nextLabel = theme === 'dark' ? t('☀ 亮色', '☀ Light') : t('☾ 暗色', '☾ Dark');
      btn.textContent = nextLabel;
      btn.setAttribute('aria-pressed', String(theme === 'dark'));
      btn.setAttribute('title', theme === 'dark' ? t('切换为亮色主题', 'Switch to Light theme') : t('切换为暗色主题', 'Switch to Dark theme'));
    }

    for (const btn of document.querySelectorAll('[data-toggle-lang], [data-lang-toggle], #langToggle')) {
      btn.textContent = lang === 'en' ? '中文' : 'EN';
      btn.setAttribute('aria-pressed', String(lang === 'en'));
      btn.setAttribute('title', lang === 'en' ? '切换为中文' : 'Switch to English');
    }

    for (const btn of document.querySelectorAll('[data-set-lang]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.setLang === lang));
    }
  }

  function syncLocalizedAttributes() {
    const lang = getLang();
    root.lang = lang === 'en' ? 'en' : 'zh-CN';

    const titleZh = root.dataset.titleZh || document.querySelector('title')?.dataset.zh;
    const titleEn = root.dataset.titleEn || document.querySelector('title')?.dataset.en;
    if (lang === 'en' && titleEn) {
      document.title = titleEn;
    } else if (lang === 'zh' && titleZh) {
      document.title = titleZh;
    }

    for (const el of document.querySelectorAll('[data-placeholder-zh], [data-placeholder-en]')) {
      const ph = lang === 'en' ? el.dataset.placeholderEn : el.dataset.placeholderZh;
      if (ph) el.setAttribute('placeholder', ph);
    }

    for (const el of document.querySelectorAll('[data-title-zh], [data-title-en]')) {
      const tip = lang === 'en' ? el.dataset.titleEn : el.dataset.titleZh;
      if (tip) el.setAttribute('title', tip);
    }

    for (const el of document.querySelectorAll('[data-aria-zh], [data-aria-en]')) {
      const label = lang === 'en' ? el.dataset.ariaEn : el.dataset.ariaZh;
      if (label) el.setAttribute('aria-label', label);
    }

    for (const btn of document.querySelectorAll('.code-copy-btn:not(.is-copied)')) {
      btn.textContent = t('复制', 'Copy');
    }

    for (const btn of document.querySelectorAll('[data-diagram-zoom], .diagram-zoom')) {
      btn.textContent = t('放大查看 ⤢', 'Zoom ⤢');
    }

    refreshAllInspectors();
  }

  function applyTheme(theme, persist = false) {
    const normalized = theme === 'dark' ? 'dark' : 'light';
    root.dataset.theme = normalized;
    if (persist) safeStorageSet(STORAGE_THEME, normalized);
    syncThemeAwareImages();
    syncToggleButtons();
  }

  function applyLang(lang, persist = false) {
    const normalized = lang === 'en' ? 'en' : 'zh';
    root.dataset.lang = normalized;
    if (persist) safeStorageSet(STORAGE_LANG, normalized);
    syncLocalizedAttributes();
    syncThemeAwareImages();
    syncToggleButtons();
  }

  function initThemeAndLang() {
    const urlParams = new URLSearchParams(window.location.search);
    const paramTheme = urlParams.get('theme');
    const paramLang = urlParams.get('lang');

    const savedTheme = safeStorageGet(STORAGE_THEME);
    const systemDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const initialTheme = (paramTheme === 'dark' || paramTheme === 'light')
      ? paramTheme
      : (savedTheme === 'dark' || savedTheme === 'light')
        ? savedTheme
        : (root.dataset.theme || (systemDark ? 'dark' : 'light'));

    const savedLang = safeStorageGet(STORAGE_LANG);
    const initialLang = (paramLang === 'en' || paramLang === 'zh')
      ? paramLang
      : (savedLang === 'en' || savedLang === 'zh')
        ? savedLang
        : (root.dataset.lang || root.dataset.defaultLang || 'zh');

    applyTheme(initialTheme, false);
    applyLang(initialLang, false);

    document.addEventListener('click', (event) => {
      const themeBtn = event.target.closest('[data-toggle-theme], [data-theme-toggle], #themeToggle');
      if (themeBtn) {
        applyTheme(getTheme() === 'dark' ? 'light' : 'dark', true);
        return;
      }

      const langBtn = event.target.closest('[data-toggle-lang], [data-lang-toggle], #langToggle');
      if (langBtn) {
        applyLang(getLang() === 'en' ? 'zh' : 'en', true);
        return;
      }

      const setLangBtn = event.target.closest('[data-set-lang]');
      if (setLangBtn) {
        applyLang(setLangBtn.dataset.setLang, true);
      }
    });
  }

  /* --------------------------------------------------------------------------
     3. Left .rail Passive Scroll-Spy & Mobile .compact Drawer
     -------------------------------------------------------------------------- */

  function initScrollSpy() {
    const compact = document.querySelector('.compact');
    if (compact) {
      compact.addEventListener('click', (event) => {
        if (event.target.closest('a')) compact.open = false;
      });
    }

    const rail = document.querySelector('.rail');
    if (!rail) return;

    const entries = [...rail.querySelectorAll('nav a[href^="#"]')];
    if (!entries.length) return;

    const pairs = entries
      .map((link) => {
        const id = decodeURIComponent(link.getAttribute('href').slice(1));
        const target = document.getElementById(id);
        return target ? { link, target } : null;
      })
      .filter(Boolean);

    if (!pairs.length) return;

    let selected = null;
    let rafPending = false;

    function updateActive() {
      rafPending = false;
      const visiblePairs = pairs.filter((p) => !p.target.hidden && p.target.offsetParent !== null);
      if (!visiblePairs.length) return;

      let active = visiblePairs[0].link;
      for (const pair of visiblePairs) {
        if (pair.target.getBoundingClientRect().top <= 140) {
          active = pair.link;
        } else {
          break;
        }
      }

      if (active === selected) return;
      if (selected) selected.removeAttribute('aria-current');
      selected = active;
      selected.setAttribute('aria-current', 'location');

      const top = selected.offsetTop;
      const bottom = top + selected.offsetHeight;
      if (top < rail.scrollTop + 12 || bottom > rail.scrollTop + rail.clientHeight - 12) {
        rail.scrollTop = Math.max(0, top - rail.clientHeight / 3);
      }
    }

    function scheduleUpdate() {
      if (rafPending) return;
      rafPending = true;
      window.requestAnimationFrame(updateActive);
    }

    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });
    window.addEventListener('load', updateActive);
    updateActive();
  }

  /* --------------------------------------------------------------------------
     4. One-Click Code Block Copy Button
     -------------------------------------------------------------------------- */

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fallback below
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  function initCodeCopy() {
    for (const pre of document.querySelectorAll('pre')) {
      if (pre.closest('.code-block') || pre.dataset.noCopy === 'true') continue;
      const wrapper = document.createElement('div');
      wrapper.className = 'code-block';
      pre.parentNode.insertBefore(wrapper, pre);
      wrapper.appendChild(pre);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'code-copy-btn';
      btn.textContent = t('复制', 'Copy');
      btn.addEventListener('click', async () => {
        const codeEl = pre.querySelector('code') || pre;
        const text = codeEl.innerText.replace(/\n$/, '');
        const ok = await copyText(text);
        if (ok) {
          btn.classList.add('is-copied');
          btn.textContent = t('已复制 ✓', 'Copied ✓');
          window.setTimeout(() => {
            btn.classList.remove('is-copied');
            btn.textContent = t('复制', 'Copy');
          }, 1800);
        }
      });
      wrapper.appendChild(btn);
    }
  }

  /* --------------------------------------------------------------------------
     5. PaperBanana Interactive SVG Viewer & Fullscreen Lightbox
     -------------------------------------------------------------------------- */

  const inspectorRegistry = [];

  function parseNodeIds(raw) {
    if (!raw) return [];
    return raw.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  }

  function extractNodeMeta(nodeEl) {
    const lang = getLang();
    const id = nodeEl.getAttribute('data-node') || '';
    const label = (lang === 'en' ? nodeEl.getAttribute('data-label-en') : nodeEl.getAttribute('data-label-zh'))
      || nodeEl.getAttribute('data-label')
      || (() => {
        const textEl = nodeEl.querySelector(lang === 'en' ? '.en' : '.zh') || nodeEl.querySelector('text');
        return textEl ? textEl.textContent.trim().replace(/\s+/g, ' ') : id;
      })();
    const source = nodeEl.getAttribute('data-source') || '';
    const desc = (lang === 'en' ? nodeEl.getAttribute('data-desc-en') : nodeEl.getAttribute('data-desc-zh'))
      || nodeEl.getAttribute('data-desc')
      || '';
    return { id, label, source, desc };
  }

  function renderInspectorBar(barEl, nodeEl, pinned) {
    if (!barEl) return;
    barEl.replaceChildren();
    if (!nodeEl) {
      const hint = document.createElement('span');
      hint.className = 'diagram-inspector-hint';
      hint.textContent = t(
        '提示：悬停或点击图中模块卡片可高亮上下游连线并查看源码路径；点击右上角或双击图面进入全屏缩放。',
        'Tip: Hover or click a module card to highlight connected flows and inspect source paths; click Zoom or double-click for fullscreen.'
      );
      barEl.appendChild(hint);
      return;
    }

    const meta = extractNodeMeta(nodeEl);
    const main = document.createElement('div');
    main.className = 'diagram-inspector-main';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'diagram-inspector-name';
    nameSpan.textContent = meta.label;
    main.appendChild(nameSpan);

    if (meta.source) {
      const srcCode = document.createElement('code');
      srcCode.className = 'diagram-inspector-source';
      srcCode.textContent = meta.source;
      main.appendChild(srcCode);
    }

    if (meta.desc) {
      const descSpan = document.createElement('span');
      descSpan.className = 'diagram-inspector-desc';
      descSpan.textContent = meta.desc;
      main.appendChild(descSpan);
    }

    barEl.appendChild(main);

    if (pinned) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'diagram-btn';
      clearBtn.textContent = t('取消锁定', 'Clear');
      clearBtn.dataset.clearPin = 'true';
      barEl.appendChild(clearBtn);
    }
  }

  function bindInteractiveSvg(svg, inspectorBar) {
    if (!svg) return null;
    const nodes = [...svg.querySelectorAll('[data-node]')];
    if (!nodes.length) return null;

    svg.classList.add('pb-svg');
    const edges = [...svg.querySelectorAll('[data-from], [data-to]')];
    const nodeMap = new Map(nodes.map((n) => [n.getAttribute('data-node'), n]));

    let pinnedNode = null;
    let hoveredNode = null;

    function applyHighlight(targetNode) {
      svg.classList.toggle('pb-has-active', Boolean(targetNode));
      for (const n of nodes) {
        n.classList.remove('is-active', 'is-neighbor');
      }
      for (const e of edges) {
        e.classList.remove('is-linked');
      }

      if (!targetNode) {
        renderInspectorBar(inspectorBar, null, false);
        return;
      }

      const id = targetNode.getAttribute('data-node');
      targetNode.classList.add('is-active');

      for (const e of edges) {
        const froms = parseNodeIds(e.getAttribute('data-from'));
        const tos = parseNodeIds(e.getAttribute('data-to'));
        if (froms.includes(id) || tos.includes(id)) {
          e.classList.add('is-linked');
          for (const relatedId of [...froms, ...tos]) {
            if (relatedId !== id && nodeMap.has(relatedId)) {
              nodeMap.get(relatedId).classList.add('is-neighbor');
            }
          }
        }
      }

      renderInspectorBar(inspectorBar, targetNode, Boolean(pinnedNode && pinnedNode === targetNode));
    }

    for (const node of nodes) {
      if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '0');
      node.setAttribute('role', 'button');

      node.addEventListener('pointerenter', () => {
        hoveredNode = node;
        if (!pinnedNode) applyHighlight(node);
      });

      node.addEventListener('pointerleave', () => {
        if (hoveredNode === node) hoveredNode = null;
        if (!pinnedNode) applyHighlight(null);
      });

      node.addEventListener('focus', () => {
        if (!pinnedNode) applyHighlight(node);
      });

      node.addEventListener('blur', () => {
        if (!pinnedNode && hoveredNode !== node) applyHighlight(null);
      });

      node.addEventListener('click', (event) => {
        event.stopPropagation();
        pinnedNode = pinnedNode === node ? null : node;
        applyHighlight(pinnedNode || hoveredNode);
      });

      node.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          pinnedNode = pinnedNode === node ? null : node;
          applyHighlight(pinnedNode);
        }
      });
    }

    svg.addEventListener('click', (event) => {
      if (!event.target.closest('[data-node]') && pinnedNode) {
        pinnedNode = null;
        applyHighlight(null);
      }
    });

    if (inspectorBar) {
      inspectorBar.addEventListener('click', (event) => {
        if (event.target.closest('[data-clear-pin]')) {
          pinnedNode = null;
          applyHighlight(null);
        }
      });
      renderInspectorBar(inspectorBar, null, false);
    }

    const controller = {
      refresh() {
        renderInspectorBar(inspectorBar, pinnedNode || hoveredNode, Boolean(pinnedNode));
      }
    };
    inspectorRegistry.push(controller);
    return controller;
  }

  function refreshAllInspectors() {
    for (const item of inspectorRegistry) {
      item.refresh();
    }
  }

  /* Fullscreen Lightbox Singleton */
  let lightboxState = null;

  function ensureLightbox() {
    if (lightboxState) return lightboxState;

    const overlay = document.createElement('div');
    overlay.className = 'pb-lightbox';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    overlay.innerHTML = `
      <div class="pb-lb-bar">
        <div class="pb-lb-title"></div>
        <div class="pb-lb-controls">
          <button type="button" class="pb-lb-btn" data-lb-action="out" aria-label="Zoom out">−</button>
          <span class="pb-lb-zoom">100%</span>
          <button type="button" class="pb-lb-btn" data-lb-action="in" aria-label="Zoom in">+</button>
          <button type="button" class="pb-lb-btn" data-lb-action="reset">100%</button>
          <button type="button" class="pb-lb-btn" data-lb-action="close" aria-label="Close">✕ Esc</button>
        </div>
      </div>
      <div class="pb-lb-viewport">
        <div class="pb-lb-canvas"></div>
      </div>
      <div class="pb-lb-footer"></div>
    `;

    document.body.appendChild(overlay);

    const titleEl = overlay.querySelector('.pb-lb-title');
    const zoomEl = overlay.querySelector('.pb-lb-zoom');
    const viewport = overlay.querySelector('.pb-lb-viewport');
    const canvas = overlay.querySelector('.pb-lb-canvas');
    const footer = overlay.querySelector('.pb-lb-footer');

    let scale = 1;
    let panX = 0;
    let panY = 0;
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let originX = 0;
    let originY = 0;

    function applyTransform() {
      canvas.style.transform = `translate(${panX}px, ${panY}px) scale(${scale})`;
      zoomEl.textContent = `${Math.round(scale * 100)}%`;
    }

    function setZoom(nextScale) {
      scale = Math.min(2.6, Math.max(0.5, nextScale));
      applyTransform();
    }

    function resetView() {
      scale = 1;
      panX = 0;
      panY = 0;
      applyTransform();
    }

    function close() {
      overlay.hidden = true;
      canvas.replaceChildren();
      footer.replaceChildren();
      document.body.style.overflow = '';
    }

    overlay.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-lb-action]');
      if (btn) {
        const action = btn.dataset.lbAction;
        if (action === 'in') setZoom(scale + 0.25);
        else if (action === 'out') setZoom(scale - 0.25);
        else if (action === 'reset') resetView();
        else if (action === 'close') close();
        return;
      }
      if (event.target === viewport) close();
    });

    viewport.addEventListener('wheel', (event) => {
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.14 : -0.14;
      setZoom(scale + delta);
    }, { passive: false });

    viewport.addEventListener('pointerdown', (event) => {
      if (event.target.closest('[data-node]')) return;
      dragging = true;
      dragStartX = event.clientX;
      dragStartY = event.clientY;
      originX = panX;
      originY = panY;
      viewport.classList.add('is-dragging');
      viewport.setPointerCapture(event.pointerId);
    });

    viewport.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      panX = originX + (event.clientX - dragStartX);
      panY = originY + (event.clientY - dragStartY);
      applyTransform();
    });

    const endDrag = () => {
      dragging = false;
      viewport.classList.remove('is-dragging');
    };
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);

    document.addEventListener('keydown', (event) => {
      if (overlay.hidden) return;
      if (event.key === 'Escape') close();
      else if (event.key === '+' || event.key === '=') setZoom(scale + 0.2);
      else if (event.key === '-') setZoom(scale - 0.2);
      else if (event.key === '0') resetView();
    });

    lightboxState = {
      open({ title, svg, img }) {
        titleEl.textContent = title || t('原理图查看器', 'Diagram Viewer');
        canvas.replaceChildren();
        footer.replaceChildren();
        resetView();

        if (svg) {
          const clone = svg.cloneNode(true);
          clone.classList.remove('pb-has-active');
          for (const el of clone.querySelectorAll('.is-active, .is-neighbor, .is-linked')) {
            el.classList.remove('is-active', 'is-neighbor', 'is-linked');
          }
          canvas.appendChild(clone);
          if (clone.querySelector('[data-node]')) {
            bindInteractiveSvg(clone, footer);
          } else {
            footer.textContent = t('滚轮缩放（50%–260%）· 鼠标拖拽平移 · Esc 关闭', 'Scroll to zoom (50%–260%) · Drag to pan · Esc to close');
          }
        } else if (img) {
          const clone = document.createElement('img');
          clone.src = img.currentSrc || img.src;
          clone.alt = img.alt || '';
          canvas.appendChild(clone);
          footer.textContent = t('滚轮缩放（50%–260%）· 鼠标拖拽平移 · Esc 关闭', 'Scroll to zoom (50%–260%) · Drag to pan · Esc to close');
        }

        overlay.hidden = false;
        document.body.style.overflow = 'hidden';
      }
    };

    return lightboxState;
  }

  function initDiagrams() {
    for (const fig of document.querySelectorAll('figure.diagram, figure.architecture')) {
      const svg = fig.querySelector('svg');
      const img = !svg ? fig.querySelector('img') : null;
      if (!svg && !img) continue;

      let stage = fig.querySelector('.diagram-stage');
      if (!stage) {
        stage = document.createElement('div');
        stage.className = 'diagram-stage';
        const media = svg || img;
        media.parentNode.insertBefore(stage, media);
        stage.appendChild(media);
      }

      const figureTitle = () => {
        const lang = getLang();
        const attrTitle = lang === 'en' ? fig.dataset.titleEn : fig.dataset.titleZh;
        if (attrTitle) return attrTitle;
        const cap = fig.querySelector('figcaption');
        if (cap) {
          const localized = cap.querySelector(lang === 'en' ? '.en' : '.zh');
          return (localized || cap).textContent.trim();
        }
        return t('系统原理图', 'Architecture Diagram');
      };

      const openViewer = () => {
        ensureLightbox().open({ title: figureTitle(), svg, img });
      };

      let toolbar = fig.querySelector('.diagram-toolbar');
      if (!toolbar) {
        toolbar = document.createElement('div');
        toolbar.className = 'diagram-toolbar';

        const titleSlot = document.createElement('div');
        titleSlot.className = 'diagram-toolbar-title';
        if (fig.dataset.figureId) {
          const badge = document.createElement('span');
          badge.className = 'role core';
          badge.textContent = fig.dataset.figureId;
          titleSlot.appendChild(badge);
        }
        const labelSpan = document.createElement('span');
        labelSpan.innerHTML = `<span class="zh">${fig.dataset.titleZh || '交互矢量原理图'}</span><span class="en">${fig.dataset.titleEn || 'Interactive Vector Diagram'}</span>`;
        titleSlot.appendChild(labelSpan);

        const actions = document.createElement('div');
        actions.className = 'diagram-toolbar-actions';

        if (fig.dataset.svgSrc) {
          const rawLink = document.createElement('a');
          rawLink.className = 'diagram-btn';
          rawLink.href = fig.dataset.svgSrc;
          rawLink.target = '_blank';
          rawLink.rel = 'noopener';
          rawLink.textContent = 'SVG ↗';
          actions.appendChild(rawLink);
        }

        const zoomBtn = document.createElement('button');
        zoomBtn.type = 'button';
        zoomBtn.className = 'diagram-btn';
        zoomBtn.dataset.diagramZoom = 'true';
        zoomBtn.textContent = t('放大查看 ⤢', 'Zoom ⤢');
        zoomBtn.addEventListener('click', openViewer);
        actions.appendChild(zoomBtn);

        toolbar.appendChild(titleSlot);
        toolbar.appendChild(actions);
        fig.insertBefore(toolbar, fig.firstChild);
      } else {
        for (const btn of toolbar.querySelectorAll('[data-diagram-zoom], .diagram-zoom')) {
          btn.addEventListener('click', openViewer);
        }
      }

      if (svg) {
        let inspector = fig.querySelector('.diagram-inspector');
        if (!inspector && svg.querySelector('[data-node]')) {
          inspector = document.createElement('div');
          inspector.className = 'diagram-inspector';
          stage.insertAdjacentElement('afterend', inspector);
        }
        bindInteractiveSvg(svg, inspector);

        stage.addEventListener('dblclick', openViewer);
        stage.addEventListener('click', (event) => {
          if (!event.target.closest('[data-node]') && !svg.classList.contains('pb-has-active')) {
            openViewer();
          }
        });
      } else if (img) {
        stage.addEventListener('click', openViewer);
      }
    }

    // Also allow clicking workflow screenshots inside .shot-card to zoom
    for (const shotImg of document.querySelectorAll('.shot-card img')) {
      shotImg.addEventListener('click', () => {
        const cap = shotImg.closest('.shot-card')?.querySelector('figcaption');
        const lang = getLang();
        const localized = cap?.querySelector(lang === 'en' ? '.en' : '.zh');
        const title = (localized || cap)?.textContent.trim() || shotImg.alt;
        ensureLightbox().open({ title, img: shotImg });
      });
    }
  }

  /* --------------------------------------------------------------------------
     6. Real-Time Search Filter (#docSearch / #search)
     -------------------------------------------------------------------------- */

  function initSearch() {
    const input = document.querySelector('#docSearch, #search');
    if (!input) return;

    const emptyEl = document.querySelector('#docSearchEmpty, #empty');
    const countEl = document.querySelector('#docSearchCount');
    const isResourcesPage = Boolean(document.querySelector('main.resources'));

    function matchesTokens(text, tokens) {
      if (!tokens.length) return true;
      const hay = text.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    }

    function runFilter() {
      const raw = input.value.trim().toLowerCase();
      const tokens = raw ? raw.split(/\s+/).filter(Boolean) : [];
      let totalMatches = 0;

      if (isResourcesPage) {
        const sections = [...document.querySelectorAll('main.resources section')];
        for (const section of sections) {
          let sectionMatches = 0;
          const articles = [...section.querySelectorAll('article')];
          if (articles.length) {
            for (const article of articles) {
              const headingText = `${article.querySelector('h3')?.textContent || ''} ${article.dataset.keywords || ''}`;
              const wholeMatch = tokens.length > 0 && matchesTokens(headingText, tokens);
              const rows = [...article.querySelectorAll('.ref-row, .ref-item, [data-search], :scope > div, tbody tr')];
              let visibleRows = 0;

              if (rows.length) {
                for (const row of rows) {
                  const rowHay = `${row.textContent} ${row.dataset.keywords || ''} ${row.dataset.search || ''}`;
                  const show = !tokens.length || wholeMatch || matchesTokens(rowHay, tokens);
                  row.hidden = !show;
                  if (show) visibleRows += 1;
                }
                article.hidden = visibleRows === 0;
                if (visibleRows > 0) sectionMatches += visibleRows;
              } else {
                const show = matchesTokens(`${article.textContent} ${article.dataset.keywords || ''} ${article.dataset.search || ''}`, tokens);
                article.hidden = !show;
                if (show) sectionMatches += 1;
              }
            }
          } else {
            const rows = [...section.querySelectorAll('tbody tr, .ref-row, .ref-item, [data-search]')];
            for (const row of rows) {
              const show = matchesTokens(`${row.textContent} ${row.dataset.keywords || ''} ${row.dataset.search || ''}`, tokens);
              row.hidden = !show;
              if (show) sectionMatches += 1;
            }
          }
          section.hidden = sectionMatches === 0;
          totalMatches += sectionMatches;
        }
      } else {
        // reader.html or volume search across <article>
        const articles = [...document.querySelectorAll('.reading article, [data-search]')];
        const railLinks = new Map(
          [...document.querySelectorAll('.rail nav a[href^="#"]')].map((a) => [a.getAttribute('href').slice(1), a])
        );
        for (const article of articles) {
          const hay = `${article.textContent} ${article.dataset.keywords || ''} ${article.dataset.search || ''}`;
          const show = matchesTokens(hay, tokens);
          article.hidden = !show;
          const link = railLinks.get(article.id);
          if (link) link.hidden = !show;
          if (show) totalMatches += 1;
        }
      }

      if (emptyEl) emptyEl.hidden = totalMatches > 0;
      if (countEl) {
        countEl.textContent = tokens.length
          ? t(`匹配 ${totalMatches} 项`, `${totalMatches} matches`)
          : '';
      }
    }

    input.addEventListener('input', runFilter);

    // Clicking an anchor link clears active filter so target is never hidden
    document.addEventListener('click', (event) => {
      const anchor = event.target.closest('a[href^="#"], a[href^="reference.html#"], a[href^="reader.html#"]');
      if (anchor && input.value.trim()) {
        input.value = '';
        runFilter();
      }
    });

    // '/' shortcut focuses search box cleanly
    document.addEventListener('keydown', (event) => {
      if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const tag = document.activeElement?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !document.activeElement?.isContentEditable) {
          event.preventDefault();
          input.focus();
          input.select();
        }
      }
    });

    runFilter();
  }

  /* --------------------------------------------------------------------------
     Bootstrap
     -------------------------------------------------------------------------- */

  function bootstrap() {
    initThemeAndLang();
    initCodeCopy();
    initDiagrams();
    initScrollSpy();
    initSearch();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
})();
