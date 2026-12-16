import { NavigationSprites, VectorInk } from './sprites.js';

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
    this.visibility = {};
    this.selected = null;
    this.mode = '';
    this.installKeyboard(activate);
    map.on('zoom', () => this.render());
    map.on('move', () => {
      if (!this.frame || map._animatingZoom) return;
      const { position, pad } = this.frame;
      const pane = L.DomUtil.getPosition(map.getPane('mapPane'));
      if (Math.abs(pane.x + position.x + pad) > pad * 0.78 ||
          Math.abs(pane.y + position.y + pad) > pad * 0.78) this.render(true);
    });
    map.on('moveend viewreset resize', () => this.render());
    map.on('zoomanim', ({ center, zoom }) => {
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

  setHover(label = null) {
    if (this.hovered === label) return;
    this.hovered = label;
    if (this.scene && this.frame) this.paintItems(this.labels, this.scene.labels, this.frame);
  }

  prepareSprites(compact, badgeHeight, dark) {
    const { device } = document.documentElement.dataset;
    const size = this.map.getSize();
    const nativeText = device === 'phone' || size.x * size.y <= 500000;
    const key = [compact, badgeHeight, nativeText, dark, window.devicePixelRatio].join(':');
    if (this.styleKey !== key) {
      this.styleKey = key;
      this.sprites = new NavigationSprites(this.map, compact, badgeHeight, nativeText, dark);
    }
    return this.sprites;
  }

  commit(scene) {
    this.hovered = null;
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
      this.labels.element.remove();
      this.labels = new Surface(this.map.getPane('navLabelPane'), 'label', scene.sprites.nativeText);
    }
    this.scene = scene;
    this.render(true);
    this.focusItem(0);
  }

  clear() {
    this.scene = null;
    this.frame = null;
    this.hitGrid = null;
    this.hovered = null;
    this.selected = null;
    this.focusTarget.hidden = true;
    this.focused = null;
    this.lines.clear();
    this.symbols.clear();
    this.labels.clear();
  }

  setVisibility(flags) {
    const { route, otherWaypoints, terminalWaypoints } = flags;
    const old = this.visibility;
    if (route === old.route && otherWaypoints === old.otherWaypoints && terminalWaypoints === old.terminalWaypoints) return;
    this.visibility = { route, otherWaypoints, terminalWaypoints };
    if (this.scene && this.frame) {
      this.paintGeometry(this.frame);
      this.paintItems(this.symbols, this.scene.symbols, this.frame);
      this.paintItems(this.labels, this.scene.labels, this.frame);
      this.focusItem(0);
    }
  }

  select(name) {
    if (this.selected === name) return;
    this.selected = name;
    if (this.scene && this.frame) {
      this.paintGeometry(this.frame);
      this.paintItems(this.labels, this.scene.labels, this.frame);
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
    const pad = Math.max(64, Math.min(192, Math.ceil(Math.max(size.x, size.y) * 0.14)));
    if (!force && !this.animated && old && old.scale === scale && old.width === size.x + 2 * pad
        && old.height === size.y + 2 * pad && old.left === origin.x + old.position.x && old.top === origin.y + old.position.y
        && Math.abs(old.position.x + pad + pane.x) < pad && Math.abs(old.position.y + pad + pane.y) < pad) return;
    const position = L.point(-pane.x - pad, -pane.y - pad).round();
    const width = size.x + 2 * pad;
    const height = size.y + 2 * pad;
    const snap = window.devicePixelRatio || 1;
    const density = scene.sprites && this.labels.ctx ? Math.max(2, snap) : snap;
    const ratio = Math.min(3, density, Math.sqrt(12_000_000 / (width * height)));
    const frame = {
      left: origin.x + position.x, top: origin.y + position.y, width, height,
      scale, position, pad, ratio, snap, colors: this.colors,
    };
    this.animated = false;
    this.frame = frame;
    const prev = this.lines.frame;
    const factor = prev && scale / prev.scale;
    if (!force && this.mode === 'zoom' && prev && factor > 0.67 && factor < 1.5
        && prev.left * factor <= frame.left + pad && prev.top * factor <= frame.top + pad
        && (prev.left + prev.width) * factor >= frame.left + frame.width - pad
        && (prev.top + prev.height) * factor >= frame.top + frame.height - pad) {
      // Reuse the painted geometry only while the camera is in motion.
      this.lines.transform(scale, origin);
    } else {
      this.paintGeometry(frame);
    }
    this.paintItems(this.symbols, scene.symbols, frame);
    this.paintItems(this.labels, scene.labels, frame);
  }

  finish() {
    this.mode = '';
    if (this.frame && this.lines.frame && this.lines.frame !== this.frame) this.paintGeometry(this.frame);
  }

  paintGeometry(frame) {
    const { airways, runways, ils, vector, dark, sprites } = this.scene;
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
      ctx.globalAlpha = (vector ? 0.35 : 0.25) + 0.34 * detail;
      ctx.strokeStyle = dark ? '#8bcfff' : vector ? '#176d9f' : this.colors.airway;
      airways.paint(ctx, frame, this.selected);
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
      item.active = item.type === 'airway' && (item.text === this.selected || item === this.hovered);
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
