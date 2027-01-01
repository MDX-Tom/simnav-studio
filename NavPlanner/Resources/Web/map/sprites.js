// Each mark is defined once in CSS pixels around its geographic anchor.
const svgNS = 'http://www.w3.org/2000/svg';
const circle = radius => `m-${radius} 0a${radius} ${radius} 0 1 0 ${2 * radius} 0a${radius} ${radius} 0 1 0 -${2 * radius} 0z`;
const hexagon = 'm-6 0 3-5.2h6l3 5.2-3 5.2h-6z';
const station = 'm-6.5-6.5h13v13h-13z';
const lobes = 'm-7-2 2.5-4.3 2.6 1.5h3.8l2.6-1.5 2.5 4.3-2.6 1.5-1.9 3.4v3h-5v-3l-1.9-3.4z';
const shapes = {
  'small-waypoint': { width: 7, shape: 'triangle', outline: 'm0-3.5 3.5 6.5h-7z' },
  waypoint: { width: 7, shape: 'box', outline: 'm-3-3h6v6h-6z' },
  airport: { width: 8, outline: circle(3.5), center: circle(1.25) },
  vor: { width: 13, outline: hexagon, center: circle(1.25) },
  dme: { width: 14, outline: station },
  vordme: { width: 14, outline: station, inner: hexagon, center: circle(1.25) },
  tacan: { width: 15, outline: lobes, center: circle(1.25) },
  vortac: {
    width: 15, outline: lobes, inner: hexagon,
    center: 'm-7-2 2.5-4.3 2.6 1.5-2.5 4.3zm11.5-4.3 2.5 4.3-2.6 1.5-2.5-4.3zm-7 9.2h5v3h-5z',
  },
  ndb: { width: 14, outline: circle(6), inner: circle(3.6), center: circle(1.4) },
};

// A terminal fix may coincide with a station. Keep the more informative
// station outline and center visible, and use this order to break hit ties.
const symbolOrder = ['small-waypoint', 'waypoint', 'ndb', 'vor', 'dme', 'vordme', 'tacan', 'vortac', 'airport'];
const textOrder = ['terminal', 'waypoint', 'ndb', 'vor', 'ils', 'runway', 'airport', 'airway', 'active'];
const light = { fix: '#234357', terminal: '#486074', waypoint: '#253f53', airport: '#0a243f', vor: '#075485', ndb: '#853569', ils: '#ad2444', runway: '#142f45' };
const night = { fix: '#e5f3ff', terminal: '#bdd2e4', waypoint: '#daebfa', airport: '#ffffff', vor: '#87deff', ndb: '#ffb2de', ils: '#ff92a7', runway: '#ffffff' };

function svg(tag, attributes) {
  const node = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

// Hundreds of wrapped fixes can overlap at world zoom. A CSS drop-shadow
// creates a blur pass for every one of them. Share a soft radial halo per
// radius instead, behind the original Leaflet circle, stroke and pulse.
export function attachWaypointHalo({ target }) {
  const path = target.getElement();
  const root = path?.ownerSVGElement;
  if (!root) return;
  const radius = Math.max(1, Math.round(target.getRadius()));
  const id = `route-glow-${L.stamp(root)}-${radius}`;
  if (!root.querySelector(`#${id}`)) {
    const defs = svg('defs', {});
    const gradient = svg('radialGradient', { id: `${id}-color` });
    // Approximate the existing 4px Gaussian falloff, including the
    // half-stroke around the disk. Only the glow is shared, not the pin.
    const variance = 16 + (radius + 0.75) ** 2 / 4;
    const alpha = 0.62 * (1 - Math.exp(-((radius + 0.75) ** 2) / 32));
    const extent = Math.ceil(3 * Math.sqrt(variance));
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      gradient.append(svg('stop', {
        offset: t, 'stop-color': '#fff4b5', 'stop-opacity': i === 8 ? 0 : alpha * Math.exp(-4.5 * t * t),
      }));
    }
    // Leaflet's two arcs meet at the rightmost point. Clipped circles
    // have only a move command and must not emit a glow at (0, 0).
    const marker = svg('marker', {
      id, markerUnits: 'userSpaceOnUse', refX: extent + radius, refY: extent,
      markerWidth: 2 * extent, markerHeight: 2 * extent,
    });
    marker.append(svg('circle', { cx: extent, cy: extent, r: extent, fill: `url(#${id}-color)` }));
    defs.append(gradient, marker);
    root.prepend(defs);
  }
  path.style.filter = 'none';
  path.setAttribute('paint-order', 'markers fill stroke');
  path.setAttribute('marker-mid', `url(#${id})`);
}

function effectiveUIZoomScale() {
  const raw = Number.parseFloat(
    document.documentElement.style.getPropertyValue('--ui-zoom-scale'),
  );
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

// The same metrics feed placement, hit testing and rendering. Measure each
// character once per font, not one hidden HTML prototype per label type.
export class NavigationSprites {
  constructor(map, compact, badgeHeight, nativeText, dark) {
    this.nativeText = nativeText;
    const colors = dark ? night : light;
    if (!nativeText) this.canvasInk = new CanvasInk(this, document.documentElement.dataset.platform !== 'ios');
    this.halo = dark ? '#101d2d' : '#fff';
    this.styles = new Map();
    this.symbols = new Map();
    this.labels = new Map();
    this.measure = document.createElement('canvas').getContext('2d');
    this.measure.textRendering = 'geometricPrecision';
    const family = getComputedStyle(map.getContainer()).fontFamily;
    const uiScale = effectiveUIZoomScale();
    // Keep large Canvas views legible at the Local Web baseline UI scale,
    // and protect compact phone labels from shrinking below ~7px at UI Zoom -1.
    const terminalSize = compact && nativeText
      ? (uiScale < 0.96 ? Math.min(7.85, Number((7.25 / Math.max(0.85, uiScale)).toFixed(2))) : 7.25)
      : 8.5;
    const sizes = {
      terminal: terminalSize, waypoint: terminalSize + 1, airport: compact ? 11 : 12,
      vor: compact ? 10 : 11, ndb: compact ? 10 : 11,
      runway: compact ? 10 : 11, ils: compact ? 10 : 11,
      airway: compact ? 9 : 10, active: compact ? 9 : 10,
    };
    for (const type of textOrder) {
      const size = sizes[type];
      const badge = type === 'airway' || type === 'active';
      const fix = type === 'terminal' || type === 'waypoint';
      const font = `${fix ? 600 : 700} ${size}px ${family}`;
      this.measure.font = font;
      const cap = this.measure.measureText('H8').actualBoundingBoxAscent || size * 0.73;
      const height = badge ? badgeHeight : Math.ceil(size + 1);
      this.styles.set(type, {
        font, size, height, cap, badge, advances: new Map(),
        haloWidth: fix ? 1.6 : 2.4,
        foreground: badge ? '#fff' : colors[type],
        background: type === 'active' ? '#993d08' : '#115a90',
      });
    }
    for (const [order, type] of symbolOrder.entries()) {
      const mark = shapes[type];
      const { width } = mark;
      const color = mark.shape ? colors.fix : colors[type] || colors.vor;
      this.symbols.set(type, { ...mark, order, color, height: width, offsetX: -width / 2, offsetY: -width / 2 });
    }
  }

  symbol(type) {
    return this.symbols.get(type);
  }

  dispose() {
    this.canvasInk?.dispose?.();
    this.labels.clear();
  }

  label(type, value) {
    const key = `${type}:${value}`;
    const cached = this.labels.get(key);
    if (cached) return cached;
    const style = this.styles.get(type);
    const text = value.toUpperCase();
    const advances = [];
    let length = 0;
    for (const glyph of text) {
      let advance = style.advances.get(glyph);
      if (advance === undefined) {
        this.measure.font = style.font;
        advance = this.measure.measureText(glyph).width + style.size * 0.025;
        style.advances.set(glyph, advance);
      }
      advances.push(length);
      length += advance;
    }
    const width = Math.ceil(length + (style.badge ? 6 : 1));
    const { height } = style;
    const sprite = { width, height, text, key, type, advances, inset: (width - length) / 2,
      baseline: (height + style.cap) / 2, offsetX: -width / 2, offsetY: -height / 2 };
    if (this.labels.size >= 8192) this.labels.delete(this.labels.keys().next().value);
    this.labels.set(key, sprite);
    return sprite;
  }
}

// Put an unrotated SVG marker at each interior vertex of an unpainted
// path. Only the coordinates change on zoom. This also avoids stroking
// one very large compound path through every terminal fix in WebKit.
function symbolTemplate(type, mark, halo) {
  const template = svg('marker', {
    id: `nav-pin-${type}`, markerUnits: 'userSpaceOnUse',
    markerWidth: 18, markerHeight: 18, refX: 9, refY: 9,
  });
  function add(path, fill, stroke, weight, dash) {
    const node = svg('path', {
      d: `M9 9${path}`, fill, stroke, 'stroke-width': weight, 'stroke-linejoin': 'round',
    });
    if (dash) node.setAttribute('stroke-dasharray', dash);
    template.append(node);
  }
  const triangle = type === 'small-waypoint';
  const dotted = type === 'ndb';
  if (triangle) {
    // An inward stroke eats the tip and makes the fill shorter than the ID.
    template.setAttribute('paint-order', 'stroke fill');
    add(mark.outline, mark.color, halo, 1.6);
  } else {
    add(mark.outline, halo, mark.color, dotted ? 1.6 : 1.1, dotted ? '1.25 0.85' : null);
  }
  if (mark.inner) add(mark.inner, 'none', mark.color, 0.95, dotted ? '1.3 0.95' : null);
  if (mark.center) add(mark.center, mark.color, 'none', 0);
  return template;
}

// One persistent SVG surface per pane, not a Leaflet marker per record.
export class VectorInk {
  constructor(root, sprites, symbols) {
    this.batches = new Map();
    const nodes = document.createDocumentFragment();
    if (symbols) {
      const defs = svg('defs', {});
      nodes.append(defs);
      for (const type of symbolOrder) {
        const template = symbolTemplate(type, sprites.symbol(type), sprites.halo);
        defs.append(template);
        const node = svg('path', { fill: 'none', stroke: 'none', 'marker-mid': `url(#${template.id})` });
        nodes.append(node);
        this.batches.set(type, { node, points: [] });
      }
    } else {
      for (const type of textOrder) {
        const style = sprites.styles.get(type);
        const batch = { text: [], x: [], y: [], badges: [] };
        if (style.badge) {
          batch.background = svg('path', { class: 'nav-airway-badge', fill: style.background, stroke: sprites.halo });
          nodes.append(batch.background);
        }
        batch.node = svg('text', { fill: style.foreground, stroke: style.badge ? 'none' : sprites.halo,
          'stroke-width': style.haloWidth, 'stroke-linejoin': 'round', 'paint-order': 'stroke fill' });
        batch.node.style.font = style.font;
        nodes.append(batch.node);
        this.batches.set(type, batch);
      }
    }
    root.replaceChildren(nodes);
    this.sprites = sprites;
  }

  draw(items, frame) {
    const ratio = frame.snap;
    for (const item of items) {
      if (!item.drawn) continue;
      const s = item.sprite;
      const batch = this.batches.get(item.active ? 'active' : s.type || item.type);
      if (batch.points) {
        batch.points.push(item.anchorX, item.anchorY);
        continue;
      }
      const x = item.x + s.inset;
      const y = Math.round((item.y + s.baseline) * ratio) / ratio;
      batch.text.push(s.text);
      for (const advance of s.advances) {
        batch.x.push(Math.round((x + advance) * ratio) / ratio);
        batch.y.push(y);
      }
      if (batch.background) batch.badges.push(badgePath(item, item.x, item.y));
    }
    for (const batch of this.batches.values()) {
      if (batch.points) {
        // The two end vertices are never marked, including for a single fix.
        const { points } = batch;
        batch.node.setAttribute('d', points.length ? `M0 0L${points.join(' ')} 0 0` : '');
        points.length = 0;
        continue;
      }
      if (batch.background) batch.background.setAttribute('d', batch.badges.join(''));
      batch.node.setAttribute('x', batch.x.join(' '));
      batch.node.setAttribute('y', batch.y.join(' '));
      const content = batch.text.join('');
      if (batch.content !== content) batch.node.textContent = batch.content = content;
      batch.text.length = batch.x.length = batch.y.length = batch.badges.length = 0;
    }
  }
}

export function badgePath({ sprite: { width, height } }, x, y) {
  const w = width - 4;
  const h = height - 4;
  return `M${x + 2} ${y}h${w}q2 0 2 2v${h}q0 2-2 2h-${w}q-2 0-2-2v-${h}q0-2 2-2z`;
}

// Thousands of individually positioned glyphs can exceed a frame on a
// wide display. Cache whole labels on desktop, but avoid per-label image
// copies in iPad WebKit. Both use the same fonts, outlines and hit boxes.
const pageWidth = 512;
const pageHeight = 128;
const padding = 4;
class CanvasInk {
  constructor(sprites, cacheLabels) {
    this.sprites = sprites;
    if (!cacheLabels) return;
    this.ratio = Math.min(3, Math.max(2, Math.ceil(window.devicePixelRatio || 1)));
    this.limit = Math.max(1, Math.floor(32 * 1024 * 1024 / (pageWidth * pageHeight * 4 * this.ratio ** 2)));
    this.pages = [];
    this.activePage = null;
    this.cache = new Map();
    this.useTick = 0;
  }

  dispose() {
    if (!this.pages) return;
    for (const page of this.pages) {
      page.canvas.width = 1;
      page.canvas.height = 1;
      page.keys.length = 0;
    }
    this.pages.length = 0;
    this.activePage = null;
    this.cache?.clear();
  }

  acquirePage(frameTick) {
    if (this.pages.length < this.limit) {
      const canvas = document.createElement('canvas');
      canvas.width = pageWidth * this.ratio;
      canvas.height = pageHeight * this.ratio;
      const ctx = canvas.getContext('2d');
      ctx.scale(this.ratio, this.ratio);
      ctx.lineJoin = 'round';
      ctx.textRendering = 'geometricPrecision';
      const page = { canvas, ctx, keys: [], x: 0, y: 0, row: 0, lastUsed: frameTick };
      this.pages.push(page);
      this.activePage = page;
      return page;
    }
    let lru = null;
    for (const candidate of this.pages) {
      if (!lru || candidate.lastUsed < lru.lastUsed) lru = candidate;
    }
    // Every page in the pool is already referenced by this frame; fall back to
    // direct paint for overflow items instead of thrashing the atlas 100%.
    if (!lru || lru.lastUsed >= frameTick) return null;
    for (const key of lru.keys) this.cache.delete(key);
    lru.keys.length = 0;
    lru.x = 0;
    lru.y = 0;
    lru.row = 0;
    lru.lastUsed = frameTick;
    lru.ctx.clearRect(0, 0, pageWidth, pageHeight);
    this.activePage = lru;
    return lru;
  }

  paint(ctx, item, x, y) {
    const s = item.sprite;
    const style = this.sprites.styles.get(item.active ? 'active' : s.type);
    ctx.font = style.font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${style.size * 0.025}px`;
    ctx.strokeStyle = this.sprites.halo;
    if (style.badge) {
      const badge = new Path2D(badgePath(item, x, y));
      ctx.fillStyle = style.background;
      ctx.fill(badge);
      ctx.lineWidth = 1.1;
      ctx.stroke(badge);
    } else {
      ctx.lineWidth = style.haloWidth;
      ctx.strokeText(s.text, x + s.inset, y + s.baseline);
    }
    ctx.fillStyle = style.foreground;
    ctx.fillText(s.text, x + s.inset, y + s.baseline);
  }

  cacheKey(item) {
    const s = item.sprite;
    return item.airway ? `${s.key}:${item.active}` : s.key;
  }

  // Prewarming runs between draws. Keep the current frame's pages pinned
  // instead of replacing their LRU timestamps with undefined.
  prepare(item, frameTick = this.useTick) {
    const { sprite: s } = item;
    const w = s.width + padding * 2;
    const h = s.height + padding * 2;
    if (w > pageWidth || h > pageHeight) return null;
    const key = this.cacheKey(item);
    const cached = this.cache.get(key);
    if (cached) {
      cached.page.lastUsed = frameTick;
      return cached;
    }
    let page = this.activePage || this.acquirePage(frameTick);
    if (!page) return null;
    if (page.x + w > pageWidth) {
      page.x = 0;
      page.y += page.row;
      page.row = 0;
    }
    if (page.y + h > pageHeight) {
      page = this.acquirePage(frameTick);
      if (!page) return null;
    }
    const { ctx, x, y } = page;
    this.paint(ctx, item, x + padding, y + padding);
    page.lastUsed = frameTick;
    const tile = { page, canvas: page.canvas, sx: x * this.ratio, sy: y * this.ratio,
      sw: w * this.ratio, sh: h * this.ratio, w, h };
    page.x += w;
    page.row = Math.max(page.row, h);
    page.keys.push(key);
    this.cache.set(key, tile);
    return tile;
  }

  draw(items, frame, ctx) {
    // Finish writing before sampling. Alternating reads and writes on a
    // shared GPU surface is particularly expensive in WebKit.
    let hasDirectPaint = !this.cache;
    if (this.cache) {
      const frameTick = ++this.useTick;
      const missingOnScreen = [];
      const missingOffScreen = [];
      const minX = frame.pad;
      const maxX = frame.width - frame.pad;
      const minY = frame.pad;
      const maxY = frame.height - frame.pad;
      // Pass 1: preserve pages already hit by labels in this frame.
      for (const item of items) {
        if (!item.drawn) continue;
        const cached = this.cache.get(this.cacheKey(item));
        if (cached) {
          cached.page.lastUsed = frameTick;
          item.tile = cached;
        } else {
          item.tile = null;
          const s = item.sprite;
          const onScreen = item.x + s.width >= minX && item.x <= maxX
            && item.y + s.height >= minY && item.y <= maxY;
          if (onScreen) missingOnScreen.push(item);
          else missingOffScreen.push(item);
        }
      }
      // Pass 2: cache on-screen labels first, then off-screen buffer labels
      // until the pool is full for this frame.
      let poolExhausted = false;
      for (const list of [missingOnScreen, missingOffScreen]) {
        for (const item of list) {
          if (poolExhausted) {
            hasDirectPaint = true;
            continue;
          }
          const tile = this.prepare(item, frameTick);
          if (tile) {
            item.tile = tile;
          } else {
            hasDirectPaint = true;
            const s = item.sprite;
            if (s.width + padding * 2 <= pageWidth && s.height + padding * 2 <= pageHeight) {
              poolExhausted = true;
            }
          }
        }
      }
    }
    if (hasDirectPaint) {
      ctx.lineJoin = 'round';
      ctx.textRendering = 'geometricPrecision';
    }
    const snap = frame.ratio || frame.snap || 1;
    for (const item of items) {
      if (!item.drawn) continue;
      const t = item.tile;
      const x = Math.round(item.x * snap) / snap;
      const y = Math.round(item.y * snap) / snap;
      if (t) {
        ctx.drawImage(t.canvas, t.sx, t.sy, t.sw, t.sh, x - padding, y - padding, t.w, t.h);
        item.tile = null;
      } else {
        this.paint(ctx, item, x, y);
      }
    }
  }
}
