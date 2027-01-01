import { NavigationSprites, VectorInk, badgePath } from './sprites.js';

const svgNS = 'http://www.w3.org/2000/svg';

function effectiveUIZoomScale() {
  const raw = Number.parseFloat(
    document.documentElement.style.getPropertyValue('--ui-zoom-scale'),
  );
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

function measureContainerScreenScale(map, size, fallback) {
  const container = map?.getContainer?.();
  if (!container || !size?.x || !size?.y) {
    return { scaleX: fallback, scaleY: fallback, measured: false };
  }
  const rect = container.getBoundingClientRect();
  if (!(rect.width > 0) || !(rect.height > 0)) {
    return { scaleX: fallback, scaleY: fallback, measured: false };
  }
  const scaleX = rect.width / size.x;
  const scaleY = rect.height / size.y;
  return {
    scaleX: Number.isFinite(scaleX) && scaleX > 0 ? scaleX : fallback,
    scaleY: Number.isFinite(scaleY) && scaleY > 0 ? scaleY : fallback,
    measured: true,
  };
}

function frameCovers(prev, frame, factor, pad) {
  return Boolean(
    prev
    && prev.left * factor <= frame.left + pad
    && prev.top * factor <= frame.top + pad
    && (prev.left + prev.width) * factor >= frame.left + frame.width - pad
    && (prev.top + prev.height) * factor >= frame.top + frame.height - pad
  );
}

// Linework, symbols and lettering share one projected origin. A phone never
// has to enlarge a glyph bitmap or reserve two more screen-sized canvases.
class Surface {
  constructor(pane, name, vector = false) {
    this.vector = vector;
    this.element = vector ? document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      : document.createElement('canvas');
    const node = this.element;
    node.setAttribute('class', `nav-surface nav-${name}-surface leaflet-zoom-animated`);
    node.setAttribute('aria-hidden', 'true');
    node.style.display = 'none';
    pane.append(node);
    if (!vector) this.ctx = node.getContext('2d');
  }

  clear() {
    if (!this.frame) return;
    if (this.ctx) {
      this.element.width = this.element.height = 1;
    } else {
      this.element.replaceChildren();
    }
    this.ink = null;
    this.element.style.display = 'none';
    this.frame = null;
  }

  transform(scale, origin) {
    if (!this.frame) return;
    const ratio = scale / this.frame.scale;
    const offset = L.point(this.frame.left * ratio - origin.x, this.frame.top * ratio - origin.y);
    L.DomUtil.setTransform(this.element, offset, ratio);
  }

  begin(frame) {
    const { element, ctx } = this;
    const { width, height, ratio } = frame;
    if (this.frame?.width !== width || this.frame?.height !== height) {
      element.style.width = `${width}px`;
      element.style.height = `${height}px`;
    }
    this.frame = frame;
    element.style.display = '';
    L.DomUtil.setTransform(element, frame.position);
    if (!ctx) return;
    const w = Math.ceil(width * ratio);
    const h = Math.ceil(height * ratio);
    if (element.width !== w) element.width = w;
    if (element.height !== h) element.height = h;
    ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
    ctx.clearRect(0, 0, width, height);
    return ctx;
  }
}

function paintPaths(ctx, paths, frame, color, dashed, halo) {
  if (!paths.length) return;
  ctx.beginPath();
  for (const path of paths) {
    for (let i = 0; i < path.length; i++) {
      const x = path[i].x * frame.scale - frame.left;
      const y = path[i].y * frame.scale - frame.top;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
  }
  ctx.setLineDash(dashed ? [5, 5] : []);
  ctx.lineWidth = dashed ? 2.5 : 4.6;
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = halo;
  ctx.stroke();
  ctx.lineWidth = dashed ? 1.3 : 3;
  ctx.globalAlpha = dashed ? 0.9 : 1;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function visible(item, visibility) {
  return !item.group || visibility[item.group] !== false;
}

export class NavigationLayer {
  constructor(map, colors, activate) {
    this.map = map;
    this.colors = colors;
    this.lines = new Surface(map.getPane('navPane'), 'geometry');
    this.symbols = new Surface(map.getPane('navPane'), 'symbol', true);
    this.labels = new Surface(map.getPane('navLabelPane'), 'label', true);
    this.installHoverSurface(map.getPane('navLabelPane'));
    this.visibility = {};
    this.selected = null;
    this.mode = '';
    this.zoomSettleFrame = 0;
    this.screenScaleCache = null;
    this.invalidateScreenScale = () => {
      this.screenScaleCache = null;
    };
    map.on('resize viewreset', this.invalidateScreenScale);
    window.addEventListener('resize', this.invalidateScreenScale, { passive: true });
    if (typeof ResizeObserver === 'function') {
      this.screenScaleObserver = new ResizeObserver(this.invalidateScreenScale);
      const container = map.getContainer?.();
      if (container) this.screenScaleObserver.observe(container);
    }
    map.on('unload', () => {
      window.removeEventListener('resize', this.invalidateScreenScale);
      this.screenScaleObserver?.disconnect?.();
      this.screenScaleObserver = null;
      this.screenScaleCache = null;
    });
    this.installKeyboard(activate);
    map.on('zoom', () => this.render());
    map.on('move', () => {
      if (!this.frame || map._animatingZoom) return;
      const { position, pad, scale } = this.frame;
      const pane = L.DomUtil.getPosition(map.getPane('mapPane'));
      if (Math.abs(pane.x + position.x + pad) > pad * 0.78 ||
          Math.abs(pane.y + position.y + pad) > pad * 0.78) {
        this.render(true);
        return;
      }
      if (!this.zoomSettleFrame) return;
      // A drag can arrive between two wheel paints. The target frame is
      // padded, but the scaled source may already end at the screen edge.
      const origin = map.getPixelOrigin().subtract(pane);
      const size = map.getSize();
      const view = { left: origin.x, top: origin.y, width: size.x, height: size.y };
      for (const { frame } of [this.lines, this.symbols, this.labels]) {
        if (frame && frame !== this.frame && !frameCovers(frame, view, scale / frame.scale, 0)) {
          this.render(true);
          break;
        }
      }
    });
    map.on('moveend viewreset resize', () => this.render());
    map.on('zoomanim', ({ center, zoom }) => {
      this.cancelZoomSettle();
      this.hideHoverSurface();
      const origin = map._getNewPixelOrigin(center, zoom);
      for (const surface of [this.lines, this.symbols, this.labels]) surface.transform(2 ** zoom, origin);
      this.animated = true;
    });
    map.on('mousemove', event => {
      if (this.mode || !this.scene || event.originalEvent?.buttons) return;
      this.pointer = event.containerPoint;
      if (this.hoverFrame) return;
      this.hoverFrame = requestAnimationFrame(() => {
        this.hoverFrame = 0;
        if (!this.pointer || this.mode || !this.scene) return;
        const hit = this.pick(this.pointer);
        map.getContainer().classList.toggle('has-nav-hit', Boolean(hit));
        this.setHover(hit?.airway ? hit.label : null);
      });
    });
    map.on('mouseout movestart', () => {
      this.pointer = null;
      map.getContainer().classList.remove('has-nav-hit');
      this.setHover(null);
    });
  }

  // One tab stop replaces thousands of marker elements. Arrows move the
  // focus ring, Enter/Space opens the same details as a pointer click.
  installKeyboard(activate) {
    const target = document.createElement('button');
    target.type = 'button';
    target.className = 'nav-focus-target';
    target.setAttribute('aria-keyshortcuts', 'ArrowRight ArrowLeft ArrowUp ArrowDown');
    target.hidden = true;
    this.map.getPane('navLabelPane').append(target);
    this.focusTarget = target;
    target.addEventListener('focus', () => this.focusItem(0));
    target.addEventListener('keydown', event => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      this.focusItem(event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
    });
    target.addEventListener('click', event => {
      event.stopPropagation();
      if (!this.mode && this.focused) activate(this.focused);
    });
    this.map.on('moveend', () => this.focusItem(0));
  }

  focusItem(step) {
    const target = this.focusTarget;
    if (!this.scene || !this.frame) return;
    const size = this.map.getSize();
    const pane = L.DomUtil.getPosition(this.map.getPane('mapPane'));
    const offset = this.frame.position.add(pane);
    const { symbols, labels } = this.scene;
    const total = symbols.length + labels.length;
    const start = (this.focusIndex || 0) + step;
    const direction = step || 1;
    for (let n = 0; n < total; n++) {
      const index = (start + n * direction + total) % total;
      const item = index < symbols.length ? symbols[index] : labels[index - symbols.length];
      if (!item.drawn || (!item.radius && !item.airway)) continue;
      const x = item.anchorX + offset.x;
      const y = item.anchorY + offset.y;
      if (x < 0 || y < 0 || x >= size.x || y >= size.y) continue;
      this.focusIndex = index;
      this.focused = item;
      target.setAttribute('aria-label', item.point?.ident || item.text);
      target.hidden = false;
      L.DomUtil.setPosition(target, this.frame.position.add([item.anchorX, item.anchorY]));
      return;
    }
    this.focused = null;
    target.hidden = true;
  }

  installHoverSurface(pane) {
    const svgNode = document.createElementNS(svgNS, 'svg');
    svgNode.setAttribute('class', 'nav-surface nav-hover-surface leaflet-zoom-animated');
    svgNode.setAttribute('aria-hidden', 'true');
    svgNode.style.display = 'none';
    const pathNode = document.createElementNS(svgNS, 'path');
    pathNode.setAttribute('class', 'nav-airway-badge');
    const textNode = document.createElementNS(svgNS, 'text');
    textNode.setAttribute('stroke', 'none');
    svgNode.append(pathNode, textNode);
    pane.append(svgNode);
    this.hoverSurface = { element: svgNode, path: pathNode, text: textNode };
  }

  hideHoverSurface() {
    if (this.hoverSurface) this.hoverSurface.element.style.display = 'none';
  }

  paintHover() {
    const hover = this.hoverSurface;
    if (!hover) return;
    const item = this.hovered;
    if (!item || !item.drawn || !this.scene || !this.frame || this.mode || item.text === this.selected) {
      hover.element.style.display = 'none';
      return;
    }
    const { sprites } = this.scene;
    const style = sprites?.styles?.get('active');
    if (!style || !item.sprite) {
      hover.element.style.display = 'none';
      return;
    }
    const { frame } = this;
    const { element, path, text } = hover;
    element.style.width = `${frame.width}px`;
    element.style.height = `${frame.height}px`;
    element.style.display = '';
    L.DomUtil.setTransform(element, frame.position);
    path.setAttribute('fill', style.background);
    path.setAttribute('stroke', sprites.halo);
    path.setAttribute('d', badgePath(item, item.x, item.y));
    const s = item.sprite;
    const ratio = frame.snap || 1;
    const baseX = item.x + s.inset;
    const y = Math.round((item.y + s.baseline) * ratio) / ratio;
    const xs = s.advances.map(advance => Math.round((baseX + advance) * ratio) / ratio);
    text.setAttribute('fill', style.foreground);
    text.style.font = style.font;
    text.setAttribute('x', xs.join(' '));
    text.setAttribute('y', String(y));
    if (text.textContent !== s.text) text.textContent = s.text;
  }

  cancelZoomSettle() {
    if (!this.zoomSettleFrame) return;
    cancelAnimationFrame(this.zoomSettleFrame);
    this.zoomSettleFrame = 0;
  }

  scheduleZoomSettle() {
    this.cancelZoomSettle();
    // Wait two idle animation frames (gesture pause while fingers remain down)
    // before crisply repainting CSS-transformed geometry, symbols and labels.
    this.zoomSettleFrame = requestAnimationFrame(() => {
      this.zoomSettleFrame = requestAnimationFrame(() => {
        this.zoomSettleFrame = 0;
        if (!this.scene || !this.frame) return;
        if (this.lines.frame && this.lines.frame !== this.frame) {
          this.paintGeometry(this.frame);
        }
        if (this.symbols.frame && this.symbols.frame !== this.frame) {
          this.paintItems(this.symbols, this.scene.symbols, this.frame);
        }
        if (this.labels.frame && this.labels.frame !== this.frame) {
          this.paintItems(this.labels, this.scene.labels, this.frame);
        }
      });
    });
  }

  getContainerScreenScale(size = this.map.getSize()) {
    const uiScale = effectiveUIZoomScale();
    if (!size?.x || !size?.y) {
      return { scaleX: uiScale, scaleY: uiScale };
    }
    const dpr = window.devicePixelRatio || 1;
    const cached = this.screenScaleCache;
    if (
      cached
      && cached.sizeX === size.x
      && cached.sizeY === size.y
      && cached.uiScale === uiScale
      && cached.dpr === dpr
    ) {
      return cached;
    }
    const next = measureContainerScreenScale(this.map, size, uiScale);
    if (next.measured) {
      this.screenScaleCache = {
        sizeX: size.x,
        sizeY: size.y,
        uiScale,
        dpr,
        scaleX: next.scaleX,
        scaleY: next.scaleY,
      };
    }
    return next;
  }

  setHover(label = null) {
    if (this.hovered === label) return;
    this.hovered = label;
    this.paintHover();
  }

  prepareSprites(compact, badgeHeight, dark) {
    const { device } = document.documentElement.dataset;
    const size = this.map.getSize();
    const { scaleX, scaleY } = this.getContainerScreenScale(size);
    const screenArea = (size.x * scaleX) * (size.y * scaleY);
    const nativeText = device === 'phone' || screenArea <= 500000;
    const uiScale = effectiveUIZoomScale();
    const key = [compact, badgeHeight, nativeText, dark, window.devicePixelRatio, uiScale.toFixed(3)].join(':');
    if (this.styleKey !== key) {
      this.sprites?.dispose?.();
      this.styleKey = key;
      this.sprites = new NavigationSprites(this.map, compact, badgeHeight, nativeText, dark);
    }
    return this.sprites;
  }

  commit(scene) {
    this.cancelZoomSettle();
    if (this.scene && this.scene !== scene) {
      this.scene.airways?.releaseWorld?.();
    }
    this.hovered = null;
    this.hideHoverSurface();
    // A pending fetch can finish between ArrowRight and Enter. Retain the
    // geographic feature, not its old array slot in a differently sorted batch.
    const focused = this.focused;
    if (focused && document.activeElement === this.focusTarget) {
      const items = focused.airway ? scene.labels : scene.symbols;
      const anchor = focused.nominal || focused.latlng;
      const index = items.findIndex(item => item.type === focused.type
        && (item.point?.ident || item.text) === (focused.point?.ident || focused.text)
        && anchor.equals(item.nominal || item.latlng));
      if (index >= 0) this.focusIndex = index + (focused.airway ? scene.symbols.length : 0);
    }
    if (scene.sprites && scene.sprites.nativeText !== this.labels.vector) {
      this.labels.clear();
      this.labels.element.remove();
      const labelPane = this.map.getPane('navLabelPane');
      this.labels = new Surface(labelPane, 'label', scene.sprites.nativeText);
      if (this.hoverSurface) labelPane.append(this.hoverSurface.element);
    }
    this.scene = scene;
    this.render(true);
    this.focusItem(0);
  }

  clear() {
    this.cancelZoomSettle();
    this.scene?.airways?.releaseWorld?.();
    this.scene = null;
    this.frame = null;
    this.hitGrid = null;
    this.hovered = null;
    this.selected = null;
    this.focusTarget.hidden = true;
    this.focused = null;
    this.hideHoverSurface();
    this.lines.clear();
    this.symbols.clear();
    this.labels.clear();
  }

  setVisibility(flags) {
    const { route, otherWaypoints, terminalWaypoints } = flags;
    const old = this.visibility;
    if (route === old.route && otherWaypoints === old.otherWaypoints && terminalWaypoints === old.terminalWaypoints) return false;
    this.visibility = { route, otherWaypoints, terminalWaypoints };
    if (this.scene && this.frame) {
      this.paintGeometry(this.frame);
      this.paintItems(this.symbols, this.scene.symbols, this.frame);
      this.paintItems(this.labels, this.scene.labels, this.frame);
      this.paintHover();
      this.focusItem(0);
    }
    return true;
  }

  select(name) {
    if (this.selected === name) return;
    this.selected = name;
    if (this.scene && this.frame) {
      this.paintGeometry(this.frame);
      this.paintItems(this.labels, this.scene.labels, this.frame);
      this.paintHover();
    }
  }

  render(force = false) {
    if (!this.scene) return;
    const { map, scene } = this;
    const size = map.getSize();
    if (!size.x || !size.y) return;
    const scale = 2 ** map.getZoom();
    const origin = map.getPixelOrigin();
    const pane = L.DomUtil.getPosition(map.getPane('mapPane'));
    const old = this.frame;
    const isIOS = document.documentElement.dataset.platform === 'ios';
    const maxPad = isIOS || document.documentElement.dataset.platform === 'mac' ? 128 : 192;
    const pad = Math.max(64, Math.min(maxPad, Math.ceil(Math.max(size.x, size.y) * 0.14)));
    if (!force && !this.animated && old && old.scale === scale && old.width === size.x + 2 * pad
        && old.height === size.y + 2 * pad && old.left === origin.x + old.position.x && old.top === origin.y + old.position.y
        && Math.abs(old.position.x + pad + pane.x) < pad && Math.abs(old.position.y + pad + pane.y) < pad) return;
    const position = L.point(-pane.x - pad, -pane.y - pad).round();
    const width = size.x + 2 * pad;
    const height = size.y + 2 * pad;
    const { scaleX, scaleY } = this.getContainerScreenScale(size);
    const dpr = window.devicePixelRatio || 1;
    const uiScale = effectiveUIZoomScale();
    const snap = Math.max(1, dpr * uiScale);
    const density = Math.max(1, Math.min(3, dpr * Math.max(scaleX, scaleY)));
    const pixelBudget = isIOS ? 7_500_000 : 12_000_000;
    const ratio = Math.min(3, density, Math.sqrt(pixelBudget / (width * height)));
    const frame = {
      left: origin.x + position.x, top: origin.y + position.y, width, height,
      scale, position, pad, ratio, snap, dark: Boolean(scene.dark), colors: this.colors,
    };
    this.animated = false;
    this.frame = frame;
    const zoomMotion = !force && this.mode === 'zoom';
    const prevLines = this.lines.frame;
    const linesFactor = prevLines && scale / prevLines.scale;
    let deferred = false;
    if (zoomMotion && prevLines && linesFactor > 0.58 && linesFactor < 1.72
        && frameCovers(prevLines, frame, linesFactor, pad)) {
      // Reuse the painted geometry only while the camera is in motion.
      this.lines.transform(scale, origin);
      deferred = true;
    } else {
      this.paintGeometry(frame);
    }
    const prevSymbols = this.symbols.frame;
    const symbolsFactor = prevSymbols && scale / prevSymbols.scale;
    if (zoomMotion && prevSymbols && symbolsFactor > 0.58 && symbolsFactor < 1.72
        && frameCovers(prevSymbols, frame, symbolsFactor, pad)) {
      this.symbols.transform(scale, origin);
      deferred = true;
    } else {
      this.paintItems(this.symbols, scene.symbols, frame);
    }
    const prevLabels = this.labels.frame;
    const labelsFactor = prevLabels && scale / prevLabels.scale;
    if (zoomMotion && prevLabels && labelsFactor > 0.58 && labelsFactor < 1.72
        && frameCovers(prevLabels, frame, labelsFactor, pad)) {
      this.labels.transform(scale, origin);
      deferred = true;
    } else {
      this.paintItems(this.labels, scene.labels, frame);
    }
    if (deferred) this.scheduleZoomSettle();
    else this.cancelZoomSettle();
    this.paintHover();
  }

  finish() {
    this.cancelZoomSettle();
    this.mode = '';
    if (!this.scene || !this.frame) return;
    if (this.lines.frame && this.lines.frame !== this.frame) this.paintGeometry(this.frame);
    if (this.symbols.frame && this.symbols.frame !== this.frame) {
      this.paintItems(this.symbols, this.scene.symbols, this.frame);
    }
    if (this.labels.frame && this.labels.frame !== this.frame) {
      this.paintItems(this.labels, this.scene.labels, this.frame);
    }
    this.paintHover();
  }

  paintGeometry(frame) {
    const { airways, runways, ils, vector, dark, sprites, density = 0 } = this.scene;
    const zoom = this.map.getZoom();
    const showAirways = this.visibility.route !== false && airways.indices.length;
    if (!showAirways && !runways.length && !ils.length) {
      this.lines.clear();
      return;
    }
    const ctx = this.lines.begin(frame);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (showAirways) {
      ctx.setLineDash([]);
      const detail = Math.max(0, Math.min(1, (zoom - 5) / 3));
      ctx.lineWidth = 0.95 + 0.55 * detail;
      // At world scale the packed network has no point labels. Vary its
      // visual weight without breaking any airway or removing a hit target.
      const overview = Math.max(0, Math.min(1, 6 - zoom));
      ctx.globalAlpha = ((vector ? 0.35 : 0.25) + 0.34 * detail) * (1 + 0.24 * density * overview);
      ctx.strokeStyle = dark ? '#8bcfff' : vector ? '#176d9f' : this.colors.airway;
      const airwayFrame = {
        ...frame,
        zoom,
        overlayDensity: density,
        vector: Boolean(vector),
        halo: sprites?.halo || (dark ? '#101d2d' : '#ffffff'),
      };
      airways.paint(ctx, airwayFrame, this.selected);
    }
    paintPaths(ctx, ils, frame, dark ? '#ff88aa' : this.colors.ils, true, sprites?.halo);
    paintPaths(ctx, runways, frame, dark ? '#eef8ff' : this.colors.runway, false, sprites?.halo);
  }

  paintItems(surface, items, frame) {
    this.hitGrid = null;
    if (!items.length) {
      surface.clear();
      return;
    }
    const symbols = surface === this.symbols;
    const { sprites } = this.scene;
    const ctx = surface.begin(frame);
    if (surface.ink?.sprites !== sprites) {
      surface.ink = ctx ? sprites.canvasInk : new VectorInk(surface.element, sprites, symbols);
    }
    for (const item of items) {
      item.drawn = false;
      if (!visible(item, this.visibility)) continue;
      const x = Math.round(item.world.x * frame.scale) - frame.left;
      const y = Math.round(item.world.y * frame.scale) - frame.top;
      if (x < -84 || x > frame.width + 84 || y < -24 || y > frame.height + 24) continue;
      if (symbols) item.sprite = sprites.symbol(item.type);
      item.active = item.type === 'airway' && item.text === this.selected;
      item.anchorX = x;
      item.anchorY = y;
      item.x = x + (item.offsetX ?? item.sprite.offsetX);
      item.y = y + (item.offsetY ?? item.sprite.offsetY);
      item.drawn = true;
    }
    surface.ink.draw(items, frame, ctx);
  }

  // Index only on demand. The frame is in layer space, so the same grid
  // remains correct when the parent moves and costs nothing on pinch frames.
  buildHitGrid() {
    const grid = new Map();
    const labeledPoints = new Set();
    const insert = (item, left, top, right, bottom) => {
      for (let y = Math.floor(top / 64); y <= Math.floor(bottom / 64); y++) {
        for (let x = Math.floor(left / 64); x <= Math.floor(right / 64); x++) {
          const key = `${x}:${y}`;
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(item);
        }
      }
    };
    for (const item of this.scene.symbols) {
      if (!item.drawn) continue;
      const x = item.x - item.sprite.offsetX;
      const y = item.y - item.sprite.offsetY;
      insert(item, x - item.radius, y - item.radius, x + item.radius, y + item.radius);
    }
    for (const item of this.scene.labels) {
      if (!item.drawn || (!item.point && !item.airway)) continue;
      if (item.point) labeledPoints.add(item.point);
      insert(item, item.x, item.y, item.x + item.sprite.width, item.y + item.sprite.height);
    }
    this.hitGrid = { grid, labeledPoints };
  }

  pick(containerPoint) {
    const { scene, frame, map } = this;
    if (!scene || !frame) return null;
    const location = map.containerPointToLayerPoint(containerPoint).subtract(frame.position);
    const { x, y } = location;
    // Match the pane order. A label takes precedence over a nearby point,
    // then a widened point target takes precedence over an airway.
    if (!this.hitGrid) this.buildHitGrid();
    const { grid, labeledPoints } = this.hitGrid;
    const hits = grid.get(`${Math.floor(x / 64)}:${Math.floor(y / 64)}`) || [];
    let best = Infinity;
    let closest = null;
    let label = null;
    let labelDistance = Infinity;
    for (let i = hits.length - 1; i >= 0; i--) {
      const symbol = hits[i];
      if (!symbol.radius) {
        // Partial overlaps are allowed. A tap on the center of a label
        // should never activate the edge of the one drawn after it.
        const { width, height } = symbol.sprite;
        const dx = x - symbol.x - width / 2;
        const dy = y - symbol.y - height / 2;
        if (Math.abs(dx) <= width / 2 && Math.abs(dy) <= height / 2 && dx * dx + dy * dy < labelDistance) {
          labelDistance = dx * dx + dy * dy;
          label = symbol;
        }
        continue;
      }
      const dx = symbol.x - symbol.sprite.offsetX - x;
      const dy = symbol.y - symbol.sprite.offsetY - y;
      const distance = dx * dx + dy * dy;
      if (distance > symbol.radius ** 2 || distance > best) continue;
      if (distance === best) {
        // Two terminal fixes can round to the same pixel (AA129 / AA461).
        // Keep station priority, then prefer the fix whose ID is visible.
        if (symbol.sprite.order < closest.sprite.order) continue;
        if (symbol.sprite.order === closest.sprite.order
            && (labeledPoints.has(closest.point) || !labeledPoints.has(symbol.point))) continue;
      }
      best = distance;
      closest = symbol;
    }
    if (label) return { label, airway: label.airway, point: label.point };
    if (closest) return { point: closest.point };
    if (this.visibility.route === false) return null;
    const world = L.point((x + frame.left) / frame.scale, (y + frame.top) / frame.scale);
    const airway = scene.airways.nearest(world, frame.scale, map.getZoom() < 6 ? 7 : 6);
    return airway ? { airway } : null;
  }
}
