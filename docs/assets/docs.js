/**
 * SimNav Studio Documentation Runtime (Zero-dependency, file:// friendly)
 * Performance-engineered runtime:
 *  1. Instant Theme & Bilingual toggles (one-frame .is-switching transition suppression)
 *  2. Zero-reflow IntersectionObserver Scroll-Spy + mobile .compact auto-collapse
 *  3. Delegated one-click Copy button on <pre> code blocks (static build-time fast path + fallback)
 *  4. Delegated PaperBanana SVG viewer (lazy adjacency map + reusable inspector DOM + rAF Lightbox)
 *  5. Lazy pre-indexed real-time search (#docSearch / #search) with rAF-batched DOM updates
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
     1 & 2. Theme & Language State Synchronization (Zero Transition Churn)
     -------------------------------------------------------------------------- */

  let switchingRaf1 = 0;
  let switchingRaf2 = 0;
  let cachedLocalized = null;
  let searchRefreshLang = null;

  function withInstantSwitch(fn) {
    if (switchingRaf1) window.cancelAnimationFrame(switchingRaf1);
    if (switchingRaf2) window.cancelAnimationFrame(switchingRaf2);
    root.classList.add('is-switching');
    fn();
    switchingRaf1 = window.requestAnimationFrame(() => {
      switchingRaf1 = 0;
      switchingRaf2 = window.requestAnimationFrame(() => {
        switchingRaf2 = 0;
        root.classList.remove('is-switching');
      });
    });
  }

  function getLocalizedCache() {
    if (cachedLocalized) return cachedLocalized;
    const titleEl = document.querySelector('title');
    cachedLocalized = {
      titleZh: root.dataset.titleZh || titleEl?.dataset.zh || '',
      titleEn: root.dataset.titleEn || titleEl?.dataset.en || '',
      themeBtns: [...document.querySelectorAll('[data-toggle-theme], [data-theme-toggle], #themeToggle')],
      langBtns: [...document.querySelectorAll('[data-toggle-lang], [data-lang-toggle], #langToggle')],
      setLangBtns: [...document.querySelectorAll('[data-set-lang]')],
      placeholders: [...document.querySelectorAll('[data-placeholder-zh], [data-placeholder-en]')],
      titles: [...document.querySelectorAll('[data-title-zh], [data-title-en]')],
      arias: [...document.querySelectorAll('[data-aria-zh], [data-aria-en]')],
      themeImgs: [...document.querySelectorAll('img[data-light-src], img[data-zh-light-src]')],
    };
    return cachedLocalized;
  }

  function syncThemeAwareImages() {
    const imgs = getLocalizedCache().themeImgs;
    if (!imgs.length) return;
    const theme = getTheme();
    const lang = getLang();
    const langKey = `${lang}${theme === 'dark' ? 'Dark' : 'Light'}Src`;
    const themeKey = theme === 'dark' ? 'darkSrc' : 'lightSrc';
    for (let i = 0; i < imgs.length; i += 1) {
      const img = imgs[i];
      const next = img.dataset[langKey] || img.dataset[themeKey];
      if (next && img.getAttribute('src') !== next) {
        img.setAttribute('src', next);
      }
    }
  }

  function syncToggleButtons() {
    const cache = getLocalizedCache();
    const theme = getTheme();
    const lang = getLang();
    const isDark = theme === 'dark';
    const isEn = lang === 'en';

    for (let i = 0; i < cache.themeBtns.length; i += 1) {
      const btn = cache.themeBtns[i];
      // Preserve build-time bilingual/theme spans; only set textContent for legacy plain buttons.
      if (!btn.firstElementChild) {
        btn.textContent = isDark ? t('☀ 亮色', '☀ Light') : t('☾ 暗色', '☾ Dark');
      }
      const pressed = String(isDark);
      if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
      const tip = isDark ? t('切换为亮色主题', 'Switch to Light theme') : t('切换为暗色主题', 'Switch to Dark theme');
      if (btn.getAttribute('title') !== tip) btn.setAttribute('title', tip);
    }

    for (let i = 0; i < cache.langBtns.length; i += 1) {
      const btn = cache.langBtns[i];
      if (!btn.firstElementChild) {
        btn.textContent = isEn ? '中文' : 'EN';
      }
      const pressed = String(isEn);
      if (btn.getAttribute('aria-pressed') !== pressed) btn.setAttribute('aria-pressed', pressed);
      const tip = isEn ? '切换为中文' : 'Switch to English';
      if (btn.getAttribute('title') !== tip) btn.setAttribute('title', tip);
    }

    for (let i = 0; i < cache.setLangBtns.length; i += 1) {
      const btn = cache.setLangBtns[i];
      btn.setAttribute('aria-pressed', String(btn.dataset.setLang === lang));
    }
  }

  function syncLocalizedAttributes() {
    const cache = getLocalizedCache();
    const lang = getLang();
    const htmlLang = lang === 'en' ? 'en' : 'zh-CN';
    if (root.lang !== htmlLang) root.lang = htmlLang;

    const nextTitle = lang === 'en' ? cache.titleEn : cache.titleZh;
    if (nextTitle && document.title !== nextTitle) {
      document.title = nextTitle;
    }

    for (let i = 0; i < cache.placeholders.length; i += 1) {
      const el = cache.placeholders[i];
      const ph = lang === 'en' ? el.dataset.placeholderEn : el.dataset.placeholderZh;
      if (ph && el.getAttribute('placeholder') !== ph) el.setAttribute('placeholder', ph);
    }

    for (let i = 0; i < cache.titles.length; i += 1) {
      const el = cache.titles[i];
      const tip = lang === 'en' ? el.dataset.titleEn : el.dataset.titleZh;
      if (tip && el.getAttribute('title') !== tip) el.setAttribute('title', tip);
    }

    for (let i = 0; i < cache.arias.length; i += 1) {
      const el = cache.arias[i];
      const label = lang === 'en' ? el.dataset.ariaEn : el.dataset.ariaZh;
      if (label && el.getAttribute('aria-label') !== label) el.setAttribute('aria-label', label);
    }

    refreshActiveInspectors();
    if (searchRefreshLang) searchRefreshLang();
  }

  function applyTheme(theme, persist = false, instant = false) {
    const normalized = theme === 'dark' ? 'dark' : 'light';
    const commit = () => {
      if (root.dataset.theme !== normalized) root.dataset.theme = normalized;
      if (persist) safeStorageSet(STORAGE_THEME, normalized);
      syncThemeAwareImages();
      syncToggleButtons();
    };
    if (instant) withInstantSwitch(commit);
    else commit();
  }

  function applyLang(lang, persist = false, instant = false) {
    const normalized = lang === 'en' ? 'en' : 'zh';
    const commit = () => {
      if (root.dataset.lang !== normalized) root.dataset.lang = normalized;
      if (persist) safeStorageSet(STORAGE_LANG, normalized);
      syncLocalizedAttributes();
      syncThemeAwareImages();
      syncToggleButtons();
    };
    if (instant) withInstantSwitch(commit);
    else commit();
  }

  function initThemeAndLang() {
    const urlParams = window.location.search ? new URLSearchParams(window.location.search) : null;
    const paramTheme = urlParams ? urlParams.get('theme') : null;
    const paramLang = urlParams ? urlParams.get('lang') : null;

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

    if (root.dataset.theme !== initialTheme) {
      applyTheme(initialTheme, false, false);
    } else {
      syncThemeAwareImages();
      syncToggleButtons();
    }

    if (root.dataset.lang !== initialLang) {
      applyLang(initialLang, false, false);
    } else if (initialLang === 'en') {
      syncLocalizedAttributes();
    }

    document.addEventListener('click', (event) => {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;

      const themeBtn = target.closest('[data-toggle-theme], [data-theme-toggle], #themeToggle');
      if (themeBtn) {
        applyTheme(getTheme() === 'dark' ? 'light' : 'dark', true, true);
        return;
      }

      const langBtn = target.closest('[data-toggle-lang], [data-lang-toggle], #langToggle');
      if (langBtn) {
        applyLang(getLang() === 'en' ? 'zh' : 'en', true, true);
        return;
      }

      const setLangBtn = target.closest('[data-set-lang]');
      if (setLangBtn) {
        applyLang(setLangBtn.dataset.setLang, true, true);
      }
    });
  }

  /* --------------------------------------------------------------------------
     3. Zero-Reflow IntersectionObserver Scroll-Spy & Mobile .compact Drawer
     -------------------------------------------------------------------------- */

  let scrollSpyRefresh = null;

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

    const pairs = [];
    const indexByTarget = new Map();
    for (let i = 0; i < entries.length; i += 1) {
      const link = entries[i];
      const id = decodeURIComponent(link.getAttribute('href').slice(1));
      const target = document.getElementById(id);
      if (target) {
        indexByTarget.set(target, pairs.length);
        pairs.push({ link, target });
      }
    }
    if (!pairs.length) return;

    let selected = rail.querySelector('nav a[aria-current]') || null;
    const intersecting = new Set();
    let lastPassedIdx = 0;
    const desktopMql = window.matchMedia ? window.matchMedia('(min-width: 921px)') : null;
    let railScrollRaf = 0;

    function isRailActive() {
      return !desktopMql || desktopMql.matches;
    }

    function setSelected(nextLink) {
      if (!nextLink || nextLink === selected) return;
      if (selected) selected.removeAttribute('aria-current');
      selected = nextLink;
      selected.setAttribute('aria-current', 'location');

      if (!isRailActive() || railScrollRaf) return;
      railScrollRaf = window.requestAnimationFrame(() => {
        railScrollRaf = 0;
        if (!selected || !isRailActive()) return;
        const railH = rail.clientHeight;
        if (rail.scrollHeight <= railH) return;
        const top = selected.offsetTop;
        const bottom = top + selected.offsetHeight;
        if (top < rail.scrollTop + 12 || bottom > rail.scrollTop + railH - 12) {
          rail.scrollTop = Math.max(0, top - railH / 3);
        }
      });
    }

    function pickActive() {
      if (!isRailActive()) return;
      if (intersecting.size > 0) {
        let best = -1;
        for (const idx of intersecting) {
          if (!pairs[idx].target.hidden && idx > best) best = idx;
        }
        if (best >= 0) {
          lastPassedIdx = best;
          setSelected(pairs[best].link);
          return;
        }
      }
      // Fallback when viewport is between observed bands (e.g. near top or bottom)
      if (window.scrollY <= 40) {
        for (let i = 0; i < pairs.length; i += 1) {
          if (!pairs[i].target.hidden) {
            lastPassedIdx = i;
            setSelected(pairs[i].link);
            return;
          }
        }
      } else if (pairs[lastPassedIdx] && !pairs[lastPassedIdx].target.hidden) {
        setSelected(pairs[lastPassedIdx].link);
      }
    }

    if ('IntersectionObserver' in window) {
      const topMargin = document.querySelector('.reader-layout') ? -170 : -76;
      const observer = new IntersectionObserver(
        (ioEntries) => {
          for (let i = 0; i < ioEntries.length; i += 1) {
            const entry = ioEntries[i];
            const idx = indexByTarget.get(entry.target);
            if (idx === undefined) continue;
            if (entry.isIntersecting) {
              intersecting.add(idx);
            } else {
              intersecting.delete(idx);
              // Track sections scrolled above the reading line without forcing layout
              if (!entry.target.hidden && entry.boundingClientRect.top < (Math.abs(topMargin) + 40) && idx >= lastPassedIdx) {
                lastPassedIdx = idx;
              }
            }
          }
          pickActive();
        },
        {
          root: null,
          rootMargin: `${topMargin}px 0px -65% 0px`,
          threshold: 0,
        }
      );

      for (let i = 0; i < pairs.length; i += 1) {
        observer.observe(pairs[i].target);
      }

      // Clicking a rail link immediately reflects selection
      rail.addEventListener('click', (event) => {
        const a = event.target.closest('nav a[href^="#"]');
        if (a) {
          const idx = entries.indexOf(a);
          if (idx >= 0) lastPassedIdx = idx;
          setSelected(a);
        }
      });

      scrollSpyRefresh = (targetId) => {
        intersecting.clear();
        if (targetId) {
          for (let i = 0; i < pairs.length; i += 1) {
            if (pairs[i].target.id === targetId && !pairs[i].target.hidden) {
              lastPassedIdx = i;
              setSelected(pairs[i].link);
              return;
            }
          }
        }
        for (let i = 0; i < pairs.length; i += 1) {
          if (!pairs[i].target.hidden) {
            lastPassedIdx = i;
            setSelected(pairs[i].link);
            break;
          }
        }
      };
    } else {
      // Lightweight fallback for environments without IntersectionObserver
      let rafPending = false;
      const updateFallback = () => {
        rafPending = false;
        if (!isRailActive()) return;
        let active = null;
        for (let i = 0; i < pairs.length; i += 1) {
          const p = pairs[i];
          if (p.target.hidden) continue;
          if (!active) active = p.link;
          if (p.target.getBoundingClientRect().top <= 140) active = p.link;
          else break;
        }
        if (active) setSelected(active);
      };
      const schedule = () => {
        if (rafPending) return;
        rafPending = true;
        window.requestAnimationFrame(updateFallback);
      };
      window.addEventListener('scroll', schedule, { passive: true });
      scrollSpyRefresh = schedule;
      updateFallback();
    }
  }

  /* --------------------------------------------------------------------------
     3b. Precision Anchor Navigation (Zero Drift under content-visibility: auto)
     -------------------------------------------------------------------------- */

  let clearActiveSearch = null;

  function jumpToHash(hash, updateHistory = false) {
    if (!hash || hash === '#') return false;
    const rawId = hash.charAt(0) === '#' ? hash.slice(1) : hash;
    let id = rawId;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      // Keep raw id if malformed percent encoding
    }
    if (!id) return false;

    if (id === 'top') {
      if (updateHistory && window.location.hash !== '#top') {
        try { window.history.pushState(null, '', '#top'); } catch {}
      }
      window.scrollTo({ top: 0, behavior: 'instant' });
      if (scrollSpyRefresh) scrollSpyRefresh();
      return true;
    }

    const target = document.getElementById(id);
    if (!target) return false;

    if (clearActiveSearch) clearActiveSearch();
    if (updateHistory && window.location.hash !== `#${rawId}`) {
      try { window.history.pushState(null, '', `#${rawId}`); } catch {}
    }

    // Two-pass instant jump eliminates coordinate drift when skipping content-visibility: auto blocks
    target.scrollIntoView({ behavior: 'instant', block: 'start' });
    window.requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: 'instant', block: 'start' });
      if (scrollSpyRefresh) scrollSpyRefresh(id);
    });
    if (scrollSpyRefresh) scrollSpyRefresh(id);
    return true;
  }

  function initAnchorNavigation() {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const anchor = event.target?.closest?.('a[href^="#"]');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || href === '#') return;
      if (jumpToHash(href, true)) {
        event.preventDefault();
      }
    });

    window.addEventListener('hashchange', () => {
      if (window.location.hash) jumpToHash(window.location.hash, false);
    });

    if (window.location.hash) {
      jumpToHash(window.location.hash, false);
    }
  }

  /* --------------------------------------------------------------------------
     4. One-Click Code Block Copy Button (Build-time Static + Delegated Click)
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

  function setCopyButtonState(btn, copied) {
    btn.classList.toggle('is-copied', copied);
    const zh = btn.querySelector('.zh');
    const en = btn.querySelector('.en');
    if (zh && en) {
      zh.textContent = copied ? '已复制 ✓' : '复制';
      en.textContent = copied ? 'Copied ✓' : 'Copy';
    } else {
      btn.textContent = copied ? t('已复制 ✓', 'Copied ✓') : t('复制', 'Copy');
    }
  }

  function initCodeCopy() {
    // Fallback only for raw <pre> blocks not already wrapped at build time
    const rawPres = document.querySelectorAll('pre:not(.code-block pre)');
    for (let i = 0; i < rawPres.length; i += 1) {
      const pre = rawPres[i];
      if (pre.dataset.noCopy === 'true') continue;
      const wrapper = document.createElement('div');
      wrapper.className = 'code-block';
      pre.parentNode.insertBefore(wrapper, pre);
      wrapper.appendChild(pre);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'code-copy-btn';
      btn.dataset.codeCopy = '';
      btn.setAttribute('aria-label', 'Copy code');
      btn.innerHTML = '<span class="zh">复制</span><span class="en">Copy</span>';
      wrapper.appendChild(btn);
    }

    // Single delegated click handler for all Copy buttons
    document.addEventListener('click', async (event) => {
      const btn = event.target?.closest?.('.code-copy-btn');
      if (!btn) return;
      const pre = btn.closest('.code-block')?.querySelector('pre');
      if (!pre) return;
      const codeEl = pre.querySelector('code') || pre;
      const text = (codeEl.textContent || '').replace(/\n$/, '');
      const ok = await copyText(text);
      if (ok) {
        if (btn._copyTimer) window.clearTimeout(btn._copyTimer);
        setCopyButtonState(btn, true);
        btn._copyTimer = window.setTimeout(() => {
          btn._copyTimer = 0;
          setCopyButtonState(btn, false);
        }, 1800);
      }
    });
  }

  /* --------------------------------------------------------------------------
     5. Delegated PaperBanana Interactive SVG Viewer & rAF Fullscreen Lightbox
     -------------------------------------------------------------------------- */

  const svgStates = new WeakMap();
  const activeSvgStates = new Set();

  function parseNodeIds(raw) {
    if (!raw) return [];
    return raw.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  }

  function extractNodeMeta(nodeEl) {
    const lang = getLang();
    const id = nodeEl.getAttribute('data-node') || '';
    let label = (lang === 'en' ? nodeEl.getAttribute('data-label-en') : nodeEl.getAttribute('data-label-zh'))
      || nodeEl.getAttribute('data-label');
    if (!label) {
      const textEl = nodeEl.querySelector(lang === 'en' ? '.en' : '.zh') || nodeEl.querySelector('text');
      label = textEl ? textEl.textContent.trim().replace(/\s+/g, ' ') : id;
    }
    const source = nodeEl.getAttribute('data-source') || '';
    const desc = (lang === 'en' ? nodeEl.getAttribute('data-desc-en') : nodeEl.getAttribute('data-desc-zh'))
      || nodeEl.getAttribute('data-desc')
      || '';
    return { id, label, source, desc };
  }

  function getInspectorForSvg(svg) {
    const fig = svg.closest('figure.diagram, figure.architecture');
    if (fig) return fig.querySelector('.diagram-inspector');
    const lb = svg.closest('.pb-lightbox');
    if (lb) return lb.querySelector('.pb-lb-footer');
    return null;
  }

  function ensureInspectorParts(barEl) {
    if (barEl._pbParts) return barEl._pbParts;
    let hintEl = barEl.querySelector('.diagram-inspector-hint');
    if (!hintEl) {
      hintEl = document.createElement('span');
      hintEl.className = 'diagram-inspector-hint';
      hintEl.innerHTML =
        '<span class="zh">提示：悬停或点击图中模块卡片可高亮上下游连线并查看源码路径；点击右上角或双击图面进入全屏缩放。</span>'
        + '<span class="en">Tip: Hover or click a module card to highlight connected flows and inspect source paths; click Zoom or double-click for fullscreen.</span>';
      barEl.replaceChildren(hintEl);
    }

    const main = document.createElement('div');
    main.className = 'diagram-inspector-main';
    main.hidden = true;

    const nameSpan = document.createElement('span');
    nameSpan.className = 'diagram-inspector-name';
    main.appendChild(nameSpan);

    const srcCode = document.createElement('code');
    srcCode.className = 'diagram-inspector-source';
    srcCode.hidden = true;
    main.appendChild(srcCode);

    const descSpan = document.createElement('span');
    descSpan.className = 'diagram-inspector-desc';
    descSpan.hidden = true;
    main.appendChild(descSpan);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'diagram-btn';
    clearBtn.dataset.clearPin = 'true';
    clearBtn.innerHTML = '<span class="zh">取消锁定</span><span class="en">Clear</span>';
    clearBtn.hidden = true;

    barEl.appendChild(main);
    barEl.appendChild(clearBtn);

    barEl._pbParts = { hintEl, main, nameSpan, srcCode, descSpan, clearBtn };
    return barEl._pbParts;
  }

  function renderInspectorBar(barEl, nodeEl, pinned) {
    if (!barEl) return;
    const parts = ensureInspectorParts(barEl);
    if (!nodeEl) {
      parts.hintEl.hidden = false;
      parts.main.hidden = true;
      parts.clearBtn.hidden = true;
      return;
    }

    const meta = extractNodeMeta(nodeEl);
    parts.hintEl.hidden = true;
    parts.main.hidden = false;
    parts.nameSpan.textContent = meta.label;

    if (meta.source) {
      parts.srcCode.textContent = meta.source;
      parts.srcCode.hidden = false;
    } else {
      parts.srcCode.hidden = true;
    }

    if (meta.desc) {
      parts.descSpan.textContent = meta.desc;
      parts.descSpan.hidden = false;
    } else {
      parts.descSpan.hidden = true;
    }

    parts.clearBtn.hidden = !pinned;
  }

  function getSvgState(svg) {
    let state = svgStates.get(svg);
    if (state) return state;

    const nodes = [...svg.querySelectorAll('[data-node]')];
    if (!nodes.length) return null;

    svg.classList.add('pb-svg');
    const nodeMap = new Map();
    for (let i = 0; i < nodes.length; i += 1) {
      const n = nodes[i];
      nodeMap.set(n.getAttribute('data-node'), n);
      if (!n.hasAttribute('tabindex')) n.setAttribute('tabindex', '0');
      if (!n.hasAttribute('role')) n.setAttribute('role', 'button');
    }

    // Pre-build adjacency index once on first interaction
    const adjEdges = new Map();
    const adjNeighbors = new Map();
    const edges = svg.querySelectorAll('[data-from], [data-to]');
    for (let i = 0; i < edges.length; i += 1) {
      const edge = edges[i];
      const froms = parseNodeIds(edge.getAttribute('data-from'));
      const tos = parseNodeIds(edge.getAttribute('data-to'));
      const allIds = froms.concat(tos);
      for (let j = 0; j < allIds.length; j += 1) {
        const id = allIds[j];
        let eList = adjEdges.get(id);
        if (!eList) {
          eList = [];
          adjEdges.set(id, eList);
        }
        eList.push(edge);

        let nSet = adjNeighbors.get(id);
        if (!nSet) {
          nSet = new Set();
          adjNeighbors.set(id, nSet);
        }
        for (let k = 0; k < allIds.length; k += 1) {
          const relId = allIds[k];
          if (relId !== id && nodeMap.has(relId)) {
            nSet.add(nodeMap.get(relId));
          }
        }
      }
    }

    state = {
      svg,
      inspectorBar: getInspectorForSvg(svg),
      adjEdges,
      adjNeighbors,
      pinnedNode: null,
      hoveredNode: null,
      currentNode: null,
      highlightedNodes: [],
      highlightedEdges: [],
    };
    svgStates.set(svg, state);
    return state;
  }

  function applySvgHighlight(state, targetNode) {
    const svg = state.svg;
    const isPinned = Boolean(state.pinnedNode && state.pinnedNode === targetNode);

    // Clear only previously highlighted elements (O(degree) instead of O(V + E))
    for (let i = 0; i < state.highlightedNodes.length; i += 1) {
      state.highlightedNodes[i].classList.remove('is-active', 'is-neighbor');
    }
    for (let i = 0; i < state.highlightedEdges.length; i += 1) {
      state.highlightedEdges[i].classList.remove('is-linked');
    }
    state.highlightedNodes.length = 0;
    state.highlightedEdges.length = 0;

    if (!targetNode) {
      svg.classList.remove('pb-has-active');
      state.currentNode = null;
      activeSvgStates.delete(state);
      renderInspectorBar(state.inspectorBar, null, false);
      return;
    }

    svg.classList.add('pb-has-active');
    state.currentNode = targetNode;
    activeSvgStates.add(state);

    targetNode.classList.add('is-active');
    state.highlightedNodes.push(targetNode);

    const id = targetNode.getAttribute('data-node');
    const linkedEdges = state.adjEdges.get(id);
    if (linkedEdges) {
      for (let i = 0; i < linkedEdges.length; i += 1) {
        const edge = linkedEdges[i];
        edge.classList.add('is-linked');
        state.highlightedEdges.push(edge);
      }
    }
    const neighbors = state.adjNeighbors.get(id);
    if (neighbors) {
      for (const n of neighbors) {
        n.classList.add('is-neighbor');
        state.highlightedNodes.push(n);
      }
    }

    renderInspectorBar(state.inspectorBar, targetNode, isPinned);
  }

  function refreshActiveInspectors() {
    for (const state of activeSvgStates) {
      if (state.currentNode && state.svg.isConnected) {
        renderInspectorBar(state.inspectorBar, state.currentNode, Boolean(state.pinnedNode === state.currentNode));
      } else if (!state.svg.isConnected) {
        activeSvgStates.delete(state);
      }
    }
  }

  function getFigureTitle(fig) {
    const lang = getLang();
    const attrTitle = lang === 'en' ? fig.dataset.titleEn : fig.dataset.titleZh;
    if (attrTitle) return attrTitle;
    const cap = fig.querySelector('figcaption');
    if (cap) {
      const localized = cap.querySelector(lang === 'en' ? '.en' : '.zh');
      return (localized || cap).textContent.trim();
    }
    return t('系统原理图', 'Architecture Diagram');
  }

  /* Fullscreen Lightbox Singleton (GPU translate3d + rAF coalescing) */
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
    let lastZoomPct = 100;
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let originX = 0;
    let originY = 0;
    let transformRaf = 0;

    function flushTransform() {
      transformRaf = 0;
      canvas.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${scale})`;
      const pct = Math.round(scale * 100);
      if (pct !== lastZoomPct) {
        lastZoomPct = pct;
        zoomEl.textContent = `${pct}%`;
      }
    }

    function scheduleTransform() {
      if (transformRaf) return;
      transformRaf = window.requestAnimationFrame(flushTransform);
    }

    function setZoom(nextScale) {
      scale = Math.min(2.6, Math.max(0.5, nextScale));
      scheduleTransform();
    }

    function resetView() {
      scale = 1;
      panX = 0;
      panY = 0;
      if (transformRaf) {
        window.cancelAnimationFrame(transformRaf);
        transformRaf = 0;
      }
      flushTransform();
    }

    function close() {
      if (transformRaf) {
        window.cancelAnimationFrame(transformRaf);
        transformRaf = 0;
      }
      dragging = false;
      viewport.classList.remove('is-dragging');
      overlay.hidden = true;
      canvas.replaceChildren();
      delete footer._pbParts;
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
      try {
        viewport.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic PointerEvents in automated tests may not have an active pointerId.
      }
    });

    viewport.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      panX = originX + (event.clientX - dragStartX);
      panY = originY + (event.clientY - dragStartY);
      scheduleTransform();
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      viewport.classList.remove('is-dragging');
      if (transformRaf) {
        window.cancelAnimationFrame(transformRaf);
        flushTransform();
      }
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
        delete footer._pbParts;
        footer.replaceChildren();
        resetView();

        if (svg) {
          const clone = svg.cloneNode(true);
          clone.classList.remove('pb-has-active');
          const stale = clone.querySelectorAll('.is-active, .is-neighbor, .is-linked');
          for (let i = 0; i < stale.length; i += 1) {
            stale[i].classList.remove('is-active', 'is-neighbor', 'is-linked');
          }
          canvas.appendChild(clone);
          if (clone.querySelector('[data-node]')) {
            ensureInspectorParts(footer);
          } else {
            footer.innerHTML =
              '<span class="zh">滚轮缩放（50%–260%）· 鼠标拖拽平移 · Esc 关闭</span>'
              + '<span class="en">Scroll to zoom (50%–260%) · Drag to pan · Esc to close</span>';
          }
        } else if (img) {
          const clone = document.createElement('img');
          clone.src = img.currentSrc || img.src;
          clone.alt = img.alt || '';
          if (img.width && img.height) {
            clone.width = img.width;
            clone.height = img.height;
          }
          canvas.appendChild(clone);
          footer.innerHTML =
            '<span class="zh">滚轮缩放（50%–260%）· 鼠标拖拽平移 · Esc 关闭</span>'
            + '<span class="en">Scroll to zoom (50%–260%) · Drag to pan · Esc to close</span>';
        }

        overlay.hidden = false;
        document.body.style.overflow = 'hidden';
      },
    };

    return lightboxState;
  }

  function initDiagrams() {
    // Backwards-compatible fallback only for legacy figures missing build-time wrappers
    const figs = document.querySelectorAll('figure.diagram, figure.architecture');
    for (let i = 0; i < figs.length; i += 1) {
      const fig = figs[i];
      if (fig.querySelector('.diagram-toolbar') && fig.querySelector('.diagram-stage')) continue;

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

      if (!fig.querySelector('.diagram-toolbar')) {
        const toolbar = document.createElement('div');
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
        zoomBtn.className = 'diagram-btn diagram-zoom';
        zoomBtn.dataset.diagramZoom = 'true';
        zoomBtn.innerHTML = '<span class="zh">放大查看 ⤢</span><span class="en">Zoom ⤢</span>';
        actions.appendChild(zoomBtn);

        toolbar.appendChild(titleSlot);
        toolbar.appendChild(actions);
        fig.insertBefore(toolbar, fig.firstChild);
      }

      if (svg && !fig.querySelector('.diagram-inspector') && svg.querySelector('[data-node]')) {
        const inspector = document.createElement('div');
        inspector.className = 'diagram-inspector';
        stage.insertAdjacentElement('afterend', inspector);
        ensureInspectorParts(inspector);
      }
    }

    // Delegated pointer hover/leave across all interactive PaperBanana SVGs
    document.addEventListener('pointerover', (event) => {
      const node = event.target?.closest?.('svg.pb-svg [data-node]');
      if (!node) return;
      const svg = node.closest('svg.pb-svg');
      if (!svg) return;
      const state = getSvgState(svg);
      if (!state || state.hoveredNode === node) return;
      state.hoveredNode = node;
      if (!state.pinnedNode) applySvgHighlight(state, node);
    });

    document.addEventListener('pointerout', (event) => {
      const node = event.target?.closest?.('svg.pb-svg [data-node]');
      if (!node) return;
      if (event.relatedTarget?.closest?.('[data-node]') === node) return;
      const svg = node.closest('svg.pb-svg');
      if (!svg) return;
      const state = svgStates.get(svg);
      if (!state) return;
      if (state.hoveredNode === node) state.hoveredNode = null;
      if (!state.pinnedNode && state.currentNode === node) {
        applySvgHighlight(state, null);
      }
    });

    document.addEventListener('focusin', (event) => {
      const node = event.target?.closest?.('svg.pb-svg [data-node]');
      if (!node) return;
      const svg = node.closest('svg.pb-svg');
      const state = svg ? getSvgState(svg) : null;
      if (state && !state.pinnedNode) applySvgHighlight(state, node);
    });

    document.addEventListener('focusout', (event) => {
      const node = event.target?.closest?.('svg.pb-svg [data-node]');
      if (!node) return;
      const svg = node.closest('svg.pb-svg');
      const state = svg ? svgStates.get(svg) : null;
      if (state && !state.pinnedNode && state.hoveredNode !== node) {
        applySvgHighlight(state, null);
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const node = event.target?.closest?.('svg.pb-svg [data-node]');
      if (!node) return;
      const svg = node.closest('svg.pb-svg');
      const state = svg ? getSvgState(svg) : null;
      if (!state) return;
      event.preventDefault();
      state.pinnedNode = state.pinnedNode === node ? null : node;
      applySvgHighlight(state, state.pinnedNode);
    });

    // Delegated click: zoom buttons, node pin/unpin, clear-pin, stage click, screenshot zoom
    document.addEventListener('click', (event) => {
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;

      const clearBtn = target.closest('[data-clear-pin]');
      if (clearBtn) {
        const container = clearBtn.closest('figure.diagram, figure.architecture, .pb-lightbox');
        const svg = container?.querySelector('svg.pb-svg');
        const state = svg ? svgStates.get(svg) : null;
        if (state) {
          state.pinnedNode = null;
          applySvgHighlight(state, null);
        }
        return;
      }

      const zoomBtn = target.closest('[data-diagram-zoom], .diagram-zoom');
      if (zoomBtn) {
        const fig = zoomBtn.closest('figure.diagram, figure.architecture');
        if (fig) {
          const svg = fig.querySelector('svg');
          const img = !svg ? fig.querySelector('img') : null;
          if (svg || img) ensureLightbox().open({ title: getFigureTitle(fig), svg, img });
        }
        return;
      }

      const node = target.closest('svg.pb-svg [data-node]');
      if (node) {
        const svg = node.closest('svg.pb-svg');
        const state = svg ? getSvgState(svg) : null;
        if (state) {
          state.pinnedNode = state.pinnedNode === node ? null : node;
          applySvgHighlight(state, state.pinnedNode || state.hoveredNode);
        }
        return;
      }

      const svgHit = target.closest('svg.pb-svg');
      if (svgHit) {
        const state = svgStates.get(svgHit);
        if (state && state.pinnedNode) {
          state.pinnedNode = null;
          applySvgHighlight(state, null);
          return;
        }
      }

      const stage = target.closest('.diagram-stage');
      if (stage) {
        const fig = stage.closest('figure.diagram, figure.architecture');
        if (fig) {
          const svg = stage.querySelector('svg');
          const img = !svg ? stage.querySelector('img') : null;
          if (svg && !svg.classList.contains('pb-has-active')) {
            ensureLightbox().open({ title: getFigureTitle(fig), svg, img: null });
          } else if (img) {
            ensureLightbox().open({ title: getFigureTitle(fig), svg: null, img });
          }
        }
        return;
      }

      const shotImg = target.closest('.shot-card img');
      if (shotImg) {
        const cap = shotImg.closest('.shot-card')?.querySelector('figcaption');
        const lang = getLang();
        const localized = cap?.querySelector(lang === 'en' ? '.en' : '.zh');
        const title = (localized || cap)?.textContent.trim() || shotImg.alt;
        ensureLightbox().open({ title, img: shotImg });
      }
    });

    document.addEventListener('dblclick', (event) => {
      const stage = event.target?.closest?.('.diagram-stage');
      if (!stage) return;
      const fig = stage.closest('figure.diagram, figure.architecture');
      if (!fig) return;
      const svg = stage.querySelector('svg');
      const img = !svg ? stage.querySelector('img') : null;
      if (svg || img) ensureLightbox().open({ title: getFigureTitle(fig), svg, img });
    });
  }

  /* --------------------------------------------------------------------------
     6. Lazy Pre-Indexed Real-Time Search Filter (#docSearch / #search)
     -------------------------------------------------------------------------- */

  function initSearch() {
    const input = document.querySelector('#docSearch, #search');
    if (!input) return;

    const emptyEl = document.querySelector('#docSearchEmpty, #empty');
    const countEl = document.querySelector('#docSearchCount');
    const isResourcesPage = Boolean(document.querySelector('main.resources'));

    let index = null;
    let filterRaf = 0;
    let lastTotalMatches = 0;
    let lastHadTokens = false;

    function buildIndex() {
      if (index) return index;

      if (isResourcesPage) {
        const sections = [...document.querySelectorAll('main.resources section')];
        index = {
          mode: 'resources',
          sections: sections.map((section) => {
            const articles = [...section.querySelectorAll('article')];
            if (articles.length) {
              return {
                el: section,
                articles: articles.map((article) => {
                  const headingText = `${article.querySelector('h3')?.textContent || ''} ${article.dataset.keywords || ''}`.toLowerCase();
                  const rows = [...article.querySelectorAll('.ref-row, .ref-item, [data-search], :scope > div, tbody tr')];
                  return {
                    el: article,
                    headingText,
                    fullText: rows.length
                      ? ''
                      : `${article.textContent || ''} ${article.dataset.keywords || ''} ${article.dataset.search || ''}`.toLowerCase(),
                    rows: rows.map((row) => ({
                      el: row,
                      text: `${row.textContent || ''} ${row.dataset.keywords || ''} ${row.dataset.search || ''}`.toLowerCase(),
                    })),
                  };
                }),
                rows: null,
              };
            }
            const rows = [...section.querySelectorAll('tbody tr, .ref-row, .ref-item, [data-search]')];
            return {
              el: section,
              articles: null,
              rows: rows.map((row) => ({
                el: row,
                text: `${row.textContent || ''} ${row.dataset.keywords || ''} ${row.dataset.search || ''}`.toLowerCase(),
              })),
            };
          }),
        };
      } else {
        const railLinks = new Map();
        const links = document.querySelectorAll('.rail nav a[href^="#"]');
        for (let i = 0; i < links.length; i += 1) {
          railLinks.set(links[i].getAttribute('href').slice(1), links[i]);
        }
        const articles = [...document.querySelectorAll('.reading article, [data-search]')];
        // Deduplicate in case an <article> also carries [data-search]
        const unique = [...new Set(articles)];
        index = {
          mode: 'reader',
          items: unique.map((el) => ({
            el,
            link: el.id ? (railLinks.get(el.id) || null) : null,
            text: `${el.textContent || ''} ${el.dataset.keywords || ''} ${el.dataset.search || ''}`.toLowerCase(),
          })),
        };
      }
      return index;
    }

    function matchesTokens(hay, tokens) {
      for (let i = 0; i < tokens.length; i += 1) {
        if (!hay.includes(tokens[i])) return false;
      }
      return true;
    }

    function setHiddenIfChanged(el, shouldHide) {
      if (el.hidden !== shouldHide) el.hidden = shouldHide;
    }

    function updateCountText() {
      if (!countEl) return;
      countEl.textContent = lastHadTokens
        ? t(`匹配 ${lastTotalMatches} 项`, `${lastTotalMatches} matches`)
        : '';
    }

    searchRefreshLang = updateCountText;

    function applyFilterNow() {
      filterRaf = 0;
      const raw = input.value.trim().toLowerCase();
      const tokens = raw ? raw.split(/\s+/).filter(Boolean) : [];
      const hasTokens = tokens.length > 0;

      // Fast exit when cleared before index was ever built
      if (!hasTokens && !index) {
        lastHadTokens = false;
        lastTotalMatches = 0;
        if (emptyEl) setHiddenIfChanged(emptyEl, true);
        updateCountText();
        return;
      }

      const idx = buildIndex();
      let totalMatches = 0;

      if (idx.mode === 'resources') {
        for (let s = 0; s < idx.sections.length; s += 1) {
          const sec = idx.sections[s];
          let sectionMatches = 0;
          if (sec.articles) {
            for (let a = 0; a < sec.articles.length; a += 1) {
              const art = sec.articles[a];
              if (art.rows.length) {
                const wholeMatch = hasTokens && matchesTokens(art.headingText, tokens);
                let visibleRows = 0;
                for (let r = 0; r < art.rows.length; r += 1) {
                  const row = art.rows[r];
                  const show = !hasTokens || wholeMatch || matchesTokens(row.text, tokens);
                  setHiddenIfChanged(row.el, !show);
                  if (show) visibleRows += 1;
                }
                setHiddenIfChanged(art.el, visibleRows === 0);
                if (visibleRows > 0) sectionMatches += visibleRows;
              } else {
                const show = !hasTokens || matchesTokens(art.fullText, tokens);
                setHiddenIfChanged(art.el, !show);
                if (show) sectionMatches += 1;
              }
            }
          } else {
            for (let r = 0; r < sec.rows.length; r += 1) {
              const row = sec.rows[r];
              const show = !hasTokens || matchesTokens(row.text, tokens);
              setHiddenIfChanged(row.el, !show);
              if (show) sectionMatches += 1;
            }
          }
          setHiddenIfChanged(sec.el, sectionMatches === 0);
          totalMatches += sectionMatches;
        }
      } else {
        for (let i = 0; i < idx.items.length; i += 1) {
          const item = idx.items[i];
          const show = !hasTokens || matchesTokens(item.text, tokens);
          setHiddenIfChanged(item.el, !show);
          if (item.link) setHiddenIfChanged(item.link, !show);
          if (show) totalMatches += 1;
        }
        if (scrollSpyRefresh) scrollSpyRefresh();
      }

      lastTotalMatches = totalMatches;
      lastHadTokens = hasTokens;
      if (emptyEl) setHiddenIfChanged(emptyEl, totalMatches > 0 || !hasTokens);
      updateCountText();
    }

    function scheduleFilter() {
      if (filterRaf) return;
      filterRaf = window.requestAnimationFrame(applyFilterNow);
    }

    input.addEventListener('focus', () => {
      if (!index) buildIndex();
    }, { once: true });

    input.addEventListener('input', scheduleFilter);

    clearActiveSearch = () => {
      if (!input.value.trim()) return;
      input.value = '';
      if (filterRaf) {
        window.cancelAnimationFrame(filterRaf);
        filterRaf = 0;
      }
      applyFilterNow();
    };

    // Clicking a cross-page anchor link clears active filter synchronously
    document.addEventListener('click', (event) => {
      const anchor = event.target?.closest?.('a[href^="reference.html#"], a[href^="reader.html#"]');
      if (anchor && input.value.trim()) {
        clearActiveSearch();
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

    // Only run initial filter if browser restored a pre-filled value (e.g. bfcache/reload)
    if (input.value.trim()) {
      applyFilterNow();
    }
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
    initAnchorNavigation();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  } else {
    bootstrap();
  }
})();
