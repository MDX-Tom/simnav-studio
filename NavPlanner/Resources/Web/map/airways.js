// SNM1 is used only below z6. Keep the strings and doubles in the response
// buffer until a click or a readable overview badge needs the metadata.
export function decodeAirways(buffer) {
  if (!buffer || buffer.byteLength < 16) {
    throw new Error('Invalid navigation geometry');
  }
  const data = new DataView(buffer);
  const count = data.getUint32(4, true);
  const strings = data.getUint32(12, true);
  if (data.getUint32(0, true) !== 0x314d4e53 || strings !== 16 + count * 52 || strings >= buffer.byteLength) {
    throw new Error('Invalid navigation geometry');
  }
  const words = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, strings)));
  return { packed: { data, count, words }, generation: data.getUint32(8, true) };
}

// Use Leaflet's zoom-zero projection once, then scale world pixels for every
// camera frame. The two endpoints are already unwrapped in the shared core.
export class AirwayLines {
  constructor(payload, zoom, bounds, density = 0) {
    this.packed = payload.packed;
    this.rows = payload.airways || payload.airway_rows || [];
    this.length = this.packed?.count ?? this.rows.length;
    this.xy = new Float64Array(this.length * 4);
    this.dir = new Uint8Array(this.length);
    this.directed = [];
    if (this.packed) {
      const words = this.packed.words || [];
      this.fwdWord = words.indexOf('F');
      this.bwdWord = words.indexOf('B');
    } else {
      this.fwdWord = -1;
      this.bwdWord = -1;
    }
    this.bounds = bounds;
    this.cells = new Map();
    this.scale = 2 ** zoom;
    this.cellScale = this.scale / 64;
    if (!this.packed || density > 0) {
      this.labelBounds = L.bounds(
        L.CRS.EPSG3857.latLngToPoint({ lat: bounds.north, lng: bounds.west }, 0),
        L.CRS.EPSG3857.latLngToPoint({ lat: bounds.south, lng: bounds.east }, 0),
      );
      this.minLabelLength = Math.max(44, 76 * 0.76 ** density);
      this.maxLabelGap = Math.min(360, 305 * 0.9 ** density);
    }
    this.indices = [];
    this.minX = Infinity;
    this.maxX = -Infinity;
    this.selected = [];
    this.selectedDirected = [];
    this.selectedName = null;
    this.explicitBadges = null;
  }

  setBadges(badges) {
    this.explicitBadges = Array.isArray(badges) ? badges : null;
    this.releaseWorld();
  }

  add(index, addLabel) {
    let lat1, lon1, lat2, lon2;
    const row = this.rows[index];
    if (this.packed) {
      const { data } = this.packed;
      const start = 16 + index * 52;
      lat1 = data.getFloat64(start, true);
      lon1 = data.getFloat64(start + 8, true);
      lat2 = data.getFloat64(start + 16, true);
      lon2 = data.getFloat64(start + 24, true);
    } else {
      const path = row.path || row[3];
      if (!path || path.length < 2) return;
      [[lat1, lon1], [lat2, lon2]] = path;
    }
    const { south, north, west, east } = this.bounds;
    if (Math.max(lat1, lat2) < south || Math.min(lat1, lat2) > north) return;
    const first = Math.ceil((west - Math.max(lon1, lon2)) / 360);
    const last = Math.floor((east - Math.min(lon1, lon2)) / 360);
    if (first > last) return;
    const a = L.CRS.EPSG3857.latLngToPoint({ lat: lat1, lng: lon1 }, 0);
    const b = L.CRS.EPSG3857.latLngToPoint({ lat: lat2, lng: lon2 }, 0);
    const base = index * 4;
    this.xy[base] = a.x;
    this.xy[base + 1] = a.y;
    this.xy[base + 2] = b.x;
    this.xy[base + 3] = b.y;
    this.minX = Math.min(this.minX, a.x, b.x);
    this.maxX = Math.max(this.maxX, a.x, b.x);
    const scale = this.cellScale;
    // Store each physical segment only once, even in a multi-world view.
    const left = Math.floor(Math.min(a.x, b.x) * scale);
    const right = Math.floor(Math.max(a.x, b.x) * scale);
    const top = Math.floor(Math.min(a.y, b.y) * scale);
    const bottom = Math.floor(Math.max(a.y, b.y) * scale);
    if ((right - left + 1) * (bottom - top + 1) > 128) {
      // Long segments at airport zoom can span millions of offscreen cells.
      this.register('long', index);
    } else {
      for (let y = top; y <= bottom; y++) {
        for (let x = left; x <= right; x++) this.register(`${x}:${y}`, index);
      }
    }
    this.indices.push(index);
    let dirCode = 0;
    if (this.packed) {
      const id = this.packed.data.getUint32(60 + index * 52, true);
      if (id === this.fwdWord) dirCode = 1;
      else if (id === this.bwdWord) dirCode = 2;
    } else {
      const raw = Array.isArray(row) ? row[4] : row?.direction;
      if (raw === 'F') dirCode = 1;
      else if (raw === 'B') dirCode = 2;
    }
    if (dirCode) {
      this.dir[index] = dirCode;
      this.directed.push(index);
    }
    if (!addLabel || !this.labelBounds) return;
    const length = a.distanceTo(b) * this.scale;
    // The server samples rows by route order, not projected visibility.
    // Keep its short-leg hints; give readable unsampled legs a chance too.
    if (!length || (!row?.label && length < this.minLabelLength)) return;
    const airway = this.detail(index);
    if (!airway.name) return;
    const divisions = Math.max(2, 2 ** Math.ceil(Math.log2(length / this.maxLabelGap)));
    for (let copy = first; copy <= last; copy++) {
      const start = copy ? a.add([copy * 256, 0]) : a;
      const end = copy ? b.add([copy * 256, 0]) : b;
      // Dyadic subdivisions keep the same anchors on pan and add in-between
      // ones on zoom. Clip before enumerating, even at airport zoom levels.
      let low = 1;
      let high = divisions - 1;
      if (divisions > 2) {
        const clipped = L.LineUtil.clipSegment(start, end, this.labelBounds);
        if (!clipped) continue;
        const step = start.distanceTo(end) / divisions;
        low = Math.max(low, Math.ceil(start.distanceTo(clipped[0]) / step));
        high = Math.min(high, Math.floor(start.distanceTo(clipped[1]) / step));
      }
      const delta = end.subtract(start);
      for (let i = low; i <= high; i++) {
        const world = start.add(delta.multiplyBy(i / divisions));
        if (!this.labelBounds.contains(world)) continue;
        addLabel(airway, world, delta, length, Math.min(i, divisions - i) / divisions);
      }
    }
  }

  register(key, index) {
    const cell = this.cells.get(key);
    if (cell) cell.push(index);
    else this.cells.set(key, [index]);
  }

  name(index) {
    if (!this.packed) return this.rows[index].name ?? this.rows[index][0];
    return this.packed.words[this.packed.data.getUint32(48 + index * 52, true)];
  }

  detail(index) {
    if (this.packed) {
      const { data, words } = this.packed;
      const field = offset => words[data.getUint32(48 + index * 52 + offset, true)];
      return { name: field(0), from: field(4), to: field(8), direction: field(12), area_code: field(16) };
    }
    const row = this.rows[index];
    if (!Array.isArray(row)) return row;
    return { name: row[0], from: row[1], to: row[2], direction: row[4], area_code: row[5] };
  }

  nearest(point, scale, radius) {
    const range = radius / scale;
    const xy = this.xy;
    let best = range * range;
    let picked = -1;
    const check = (indices, x) => {
      if (!indices) return;
      for (const index of indices) {
        const i = index * 4;
        const ax = x - xy[i];
        const ay = point.y - xy[i + 1];
        const dx = xy[i + 2] - xy[i];
        const dy = xy[i + 3] - xy[i + 1];
        const t = Math.max(0, Math.min(1, (ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        const distance = (ax - dx * t) ** 2 + (ay - dy * t) ** 2;
        if (distance < best || (distance === best && (picked < 0 || index < picked))) {
          best = distance;
          picked = index;
        }
      }
    };
    const first = Math.ceil((point.x - range - this.maxX) / 256);
    const last = Math.floor((point.x + range - this.minX) / 256);
    for (let c = first; c <= last; c++) {
      const x = point.x - c * 256;
      check(this.cells.get('long'), x);
      // Bound work when a very detailed view is being zoomed far out.
      if (range * this.cellScale > 2) {
        check(this.indices, x);
        continue;
      }
      for (let col = Math.floor((x - range) * this.cellScale); col <= (x + range) * this.cellScale; col++) {
        for (let row = Math.floor((point.y - range) * this.cellScale); row <= (point.y + range) * this.cellScale; row++) {
          check(this.cells.get(`${col}:${row}`), x);
        }
      }
    }
    return picked < 0 ? null : this.detail(picked);
  }

  releaseWorld() {
    if (this.world?.canvas) {
      this.world.canvas.width = 1;
      this.world.canvas.height = 1;
    }
    this.world = null;
  }

  paint(ctx, frame, name) {
    if (name !== this.selectedName) {
      this.selectedName = name;
      this.selected = name ? this.indices.filter(i => this.name(i) === name) : [];
      this.selectedDirected = this.selected.length
        ? this.selected.filter(i => this.dir[i] !== 0)
        : [];
      this.releaseWorld();
    }
    const size = 256 * frame.scale;
    if (size > frame.width || size > 1024 || this.bounds.east - this.bounds.west < 360) {
      this.releaseWorld();
      this.strokeLines(ctx, frame);
      return;
    }
    // A zoomed-out display may contain ten copies of the same 90k lines.
    // Rasterize a single exact world, including both sides of the seam.
    // Keep the original double-precision segment grid for hit testing.
    const dark = Boolean(frame.dark);
    if (this.world?.size !== size || this.world.ratio !== frame.ratio || this.world.dark !== dark) {
      this.releaseWorld();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = Math.ceil(size * frame.ratio);
      const world = canvas.getContext('2d');
      const ratio = canvas.width / size;
      world.scale(ratio, ratio);
      world.lineCap = ctx.lineCap;
      world.lineWidth = ctx.lineWidth;
      world.strokeStyle = ctx.strokeStyle;
      world.globalAlpha = ctx.globalAlpha;
      this.strokeLines(world, { ...frame, left: 0, top: 0, width: size, height: size });
      this.world = { size, ratio: frame.ratio, dark, canvas };
    }
    ctx.globalAlpha = 1;
    for (let x = Math.floor(frame.left / size) * size - frame.left; x < frame.width; x += size) {
      ctx.drawImage(this.world.canvas, x, -frame.top, size, size);
    }
  }

  strokeLines(ctx, frame) {
    const { scale, left, top, width, height } = frame;
    const xy = this.xy;
    const first = Math.ceil(((left - 3) / scale - this.maxX) / 256);
    const last = Math.floor(((left + width + 3) / scale - this.minX) / 256);
    const stroke = indices => {
      if (!indices.length) return;
      ctx.beginPath();
      for (let c = first; c <= last; c++) {
        const x = left - c * 256 * scale;
        for (const index of indices) {
          const i = index * 4;
          const x1 = xy[i] * scale - x;
          const x2 = xy[i + 2] * scale - x;
          if (Math.max(x1, x2) < -3 || Math.min(x1, x2) > width + 3) continue;
          const y1 = xy[i + 1] * scale - top;
          const y2 = xy[i + 3] * scale - top;
          if (Math.max(y1, y2) < -3 || Math.min(y1, y2) > height + 3) continue;
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
        }
      }
      ctx.stroke();
    };
    stroke(this.indices);
    if (this.directed.length) {
      this.strokeArrows(ctx, frame, this.directed, false);
    }
    if (this.selected.length) {
      ctx.strokeStyle = frame.dark
        ? (frame.colors?.airwayActiveDark || '#38bdf8')
        : (frame.colors?.airwayActive || '#1f6f8d');
      ctx.globalAlpha = frame.dark ? 0.98 : 0.92;
      ctx.lineWidth = 3.3;
      stroke(this.selected);
      if (this.selectedDirected.length) {
        this.strokeArrows(ctx, frame, this.selectedDirected, true);
      }
    }
  }

  buildBadgeGrid(frame, indices, clipMinX, clipMaxX, clipMinY, clipMaxY, padPx = 5) {
    const { scale, left, top } = frame;
    const worldPx = 256 * scale;
    const cells = new Map();
    let count = 0;

    const insertRect = (l, t, r, b) => {
      if (!(r > l && b > t)) return;
      const rect = { left: l - padPx, top: t - padPx, right: r + padPx, bottom: b + padPx };
      if (rect.right < clipMinX || rect.left > clipMaxX || rect.bottom < clipMinY || rect.top > clipMaxY) {
        return;
      }
      count++;
      const r0 = Math.floor(rect.top / 64);
      const r1 = Math.floor(rect.bottom / 64);
      const c0 = Math.floor(rect.left / 64);
      const c1 = Math.floor(rect.right / 64);
      for (let row = r0; row <= r1; row++) {
        for (let col = c0; col <= c1; col++) {
          const key = row * 65536 + col;
          const bucket = cells.get(key);
          if (bucket) bucket.push(rect);
          else cells.set(key, [rect]);
        }
      }
    };

    const insertWorldBadge = (badge) => {
      if (!badge) return;
      const w = Number(badge.width ?? badge.sprite?.width);
      const h = Number(badge.height ?? badge.sprite?.height);
      if (!(w > 0 && h > 0)) return;
      const worldX = Number(badge.worldX ?? badge.world?.x);
      const worldY = Number(badge.worldY ?? badge.world?.y);
      if (Number.isFinite(worldX) && Number.isFinite(worldY)) {
        const offX = Number.isFinite(badge.offsetX) ? badge.offsetX : (badge.sprite?.offsetX ?? -w / 2);
        const offY = Number.isFinite(badge.offsetY) ? badge.offsetY : (badge.sprite?.offsetY ?? -h / 2);
        const baseLeft = Math.round(worldX * scale) - left + offX;
        const rectTop = Math.round(worldY * scale) - top + offY;
        if (rectTop + h + padPx < clipMinY || rectTop - padPx > clipMaxY) return;
        const firstCopy = Math.ceil((clipMinX - padPx - (baseLeft + w)) / worldPx);
        const lastCopy = Math.floor((clipMaxX + padPx - baseLeft) / worldPx);
        for (let copy = firstCopy; copy <= lastCopy; copy++) {
          const rectLeft = baseLeft + copy * worldPx;
          insertRect(rectLeft, rectTop, rectLeft + w, rectTop + h);
        }
        return;
      }
      const x = Number(badge.left ?? badge.x);
      const y = Number(badge.top ?? badge.y);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        insertRect(x, y, x + w, y + h);
      }
    };

    const hasExplicitRects = Array.isArray(frame.badgeRects);
    const hasExplicitBadges = Array.isArray(frame.badges) || Array.isArray(this.explicitBadges);

    if (hasExplicitRects) {
      for (const rect of frame.badgeRects) {
        if (!rect) continue;
        if (Number.isFinite(rect.left) && Number.isFinite(rect.right)
            && Number.isFinite(rect.top) && Number.isFinite(rect.bottom)) {
          insertRect(rect.left, rect.top, rect.right, rect.bottom);
        } else {
          insertWorldBadge(rect);
        }
      }
    }
    if (Array.isArray(frame.badges)) {
      for (const badge of frame.badges) insertWorldBadge(badge);
    }
    if (Array.isArray(this.explicitBadges)) {
      for (const badge of this.explicitBadges) insertWorldBadge(badge);
    }

    // Fallback for isolated standalone callers that invoke strokeArrows() on
    // labeled rows without running label-layout or passing frame.badgeRects.
    if (!hasExplicitRects && !hasExplicitBadges && !this.packed) {
      const xy = this.xy;
      const first = Math.ceil(((left - clipMaxX) / scale - this.maxX) / 256);
      const last = Math.floor(((left + clipMaxX) / scale - this.minX) / 256);
      for (let c = first; c <= last; c++) {
        const xOff = left - c * worldPx;
        for (const index of indices) {
          const row = this.rows[index];
          if (!row?.label) continue;
          const i = index * 4;
          const mx = ((xy[i] + xy[i + 2]) * 0.5) * scale - xOff;
          const my = ((xy[i + 1] + xy[i + 3]) * 0.5) * scale - top;
          const labelText = String(row.name || row[0] || '');
          const estW = Math.max(26, labelText.length * 6.5 + 10);
          const estH = 14;
          insertRect(mx - estW * 0.5, my - estH * 0.5, mx + estW * 0.5, my + estH * 0.5);
        }
      }
    }

    return count > 0 ? cells : null;
  }

  strokeArrows(ctx, frame, indices, selected) {
    if (!indices?.length) return;
    const zoom = Number.isFinite(frame.zoom) ? frame.zoom : Math.log2(frame.scale || 1);
    const density = selected ? 0 : frame.overlayDensity ?? 0;
    const minZoom = density > 0 ? 4 : 6.5;
    if (selected ? zoom < 4.5 : zoom < minZoom) return;

    const { scale, left, top, width, height } = frame;
    // At overview zooms only long segments have room for a readable dart.
    const spacing = 0.8 ** density;
    const baseMinLen = zoom < 6.5 ? 80 : zoom < 8 ? 38 : zoom < 10 ? 30 : 24;
    const minLenPx = selected ? 18 : Math.max(22, baseMinLen * spacing);
    const endPadPx = selected ? 12 : 16;
    const cadencePx = (zoom < 9 ? 145 : zoom < 12 ? 125 : 110) * spacing;
    const badgeClearPadPx = Number.isFinite(frame.badgeClearancePx) ? frame.badgeClearancePx : 5;

    let tipFwd;
    let tailBack;
    let notchBack;
    let halfW;
    if (selected) {
      tipFwd = 4.6;
      tailBack = 4.1;
      notchBack = 2.2;
      halfW = 4.0;
    } else if (zoom < 8) {
      tipFwd = 3.0;
      tailBack = 2.6;
      notchBack = 1.4;
      halfW = 2.5;
    } else if (zoom < 11) {
      tipFwd = 3.6;
      tailBack = 3.2;
      notchBack = 1.7;
      halfW = 3.0;
    } else {
      tipFwd = 4.0;
      tailBack = 3.6;
      notchBack = 1.9;
      halfW = 3.4;
    }

    const clipPad = 16;
    const clipMinX = -clipPad;
    const clipMaxX = width + clipPad;
    const clipMinY = -clipPad;
    const clipMaxY = height + clipPad;

    const badgeGrid = this.buildBadgeGrid(frame, indices, clipMinX, clipMaxX, clipMinY, clipMaxY, badgeClearPadPx);

    const xy = this.xy;
    const dirs = this.dir;
    const first = Math.ceil(((left - clipPad) / scale - this.maxX) / 256);
    const last = Math.floor(((left + width + clipPad) / scale - this.minX) / 256);

    let hasArrows = false;
    ctx.save();
    ctx.beginPath();

    const emitDart = (cx, cy, ux, uy, nx, ny) => {
      if (cx < clipMinX || cx > clipMaxX || cy < clipMinY || cy > clipMaxY) return false;
      ctx.moveTo(cx + ux * tipFwd, cy + uy * tipFwd);
      ctx.lineTo(cx - ux * tailBack + nx * halfW, cy - uy * tailBack + ny * halfW);
      ctx.lineTo(cx - ux * notchBack, cy - uy * notchBack);
      ctx.lineTo(cx - ux * tailBack - nx * halfW, cy - uy * tailBack - ny * halfW);
      ctx.closePath();
      hasArrows = true;
      return true;
    };

    const findBadgeCollision = (cx, cy, minOffX, maxOffX, minOffY, maxOffY) => {
      if (!badgeGrid) return null;
      const dL = cx + minOffX;
      const dR = cx + maxOffX;
      const dT = cy + minOffY;
      const dB = cy + maxOffY;
      const r0 = Math.floor(dT / 64);
      const r1 = Math.floor(dB / 64);
      const c0 = Math.floor(dL / 64);
      const c1 = Math.floor(dR / 64);
      for (let row = r0; row <= r1; row++) {
        for (let col = c0; col <= c1; col++) {
          const bucket = badgeGrid.get(row * 65536 + col);
          if (!bucket) continue;
          for (const rect of bucket) {
            if (dR > rect.left && dL < rect.right && dB > rect.top && dT < rect.bottom) {
              return rect;
            }
          }
        }
      }
      return null;
    };

    const badgeBlockSpan = (rect, x1, y1, sx, sy, minOffX, maxOffX, minOffY, maxOffY) => {
      let lo = -Infinity;
      let hi = Infinity;
      const minX = rect.left - maxOffX;
      const maxX = rect.right - minOffX;
      const minY = rect.top - maxOffY;
      const maxY = rect.bottom - minOffY;
      if (Math.abs(sx) > 1e-9) {
        const a = (minX - x1) / sx;
        const b = (maxX - x1) / sx;
        lo = Math.max(lo, Math.min(a, b));
        hi = Math.min(hi, Math.max(a, b));
      }
      if (Math.abs(sy) > 1e-9) {
        const a = (minY - y1) / sy;
        const b = (maxY - y1) / sy;
        lo = Math.max(lo, Math.min(a, b));
        hi = Math.min(hi, Math.max(a, b));
      }
      return [lo, hi];
    };

    for (let c = first; c <= last; c++) {
      const xOff = left - c * 256 * scale;
      for (const index of indices) {
        const dir = dirs[index];
        if (!dir) continue;
        const i = index * 4;
        const x1 = xy[i] * scale - xOff;
        const x2 = xy[i + 2] * scale - xOff;
        if (Math.max(x1, x2) < clipMinX || Math.min(x1, x2) > clipMaxX) continue;
        const y1 = xy[i + 1] * scale - top;
        const y2 = xy[i + 3] * scale - top;
        if (Math.max(y1, y2) < clipMinY || Math.min(y1, y2) > clipMaxY) continue;

        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy);
        if (len < minLenPx) continue;

        // Liang-Barsky clip to padded viewport while preserving world-anchored t.
        let t0 = 0;
        let t1 = 1;
        const clipEdge = (p, q) => {
          if (p === 0) return q >= 0;
          const r = q / p;
          if (p < 0) {
            if (r > t1) return false;
            if (r > t0) t0 = r;
          } else {
            if (r < t0) return false;
            if (r < t1) t1 = r;
          }
          return true;
        };
        if (
          !clipEdge(-dx, x1 - clipMinX)
          || !clipEdge(dx, clipMaxX - x1)
          || !clipEdge(-dy, y1 - clipMinY)
          || !clipEdge(dy, clipMaxY - y1)
        ) {
          continue;
        }

        const invLen = 1 / len;
        const sx = dx * invLen;
        const sy = dy * invLen;
        const sign = dir === 1 ? 1 : -1;
        const ux = sx * sign;
        const uy = sy * sign;
        const nx = -uy;
        const ny = ux;

        const v0x = ux * tipFwd;
        const v1x = -ux * tailBack + nx * halfW;
        const v2x = -ux * tailBack - nx * halfW;
        const minOffX = Math.min(v0x, v1x, v2x) - 1.0;
        const maxOffX = Math.max(v0x, v1x, v2x) + 1.0;
        const v0y = uy * tipFwd;
        const v1y = -uy * tailBack + ny * halfW;
        const v2y = -uy * tailBack - ny * halfW;
        const minOffY = Math.min(v0y, v1y, v2y) - 1.0;
        const maxOffY = Math.max(v0y, v1y, v2y) + 1.0;

        const segEndPad = len < 76 ? Math.min(endPadPx, Math.max(10, len * 0.24)) : endPadPx;
        const sMin = Math.max(segEndPad, t0 * len);
        const sMax = Math.min(len - segEndPad, t1 * len);
        if (sMin > sMax) continue;

        const emittedPositions = [];
        const clearsEmitted = (s) => emittedPositions.every((prev) => Math.abs(s - prev) >= 22);

        const tryEmitAt = (sCandidate) => {
          if (sCandidate < sMin || sCandidate > sMax) return false;
          let chosenS = sCandidate;
          if (badgeGrid) {
            const initialHit = findBadgeCollision(
              x1 + sx * sCandidate,
              y1 + sy * sCandidate,
              minOffX,
              maxOffX,
              minOffY,
              maxOffY,
            );
            if (initialHit) {
              let bestS = null;
              let bestDist = Infinity;
              for (const stepDir of [1, -1]) {
                let probeS = sCandidate;
                let blocker = initialHit;
                for (let hop = 0; hop < 4 && blocker; hop++) {
                  const [lo, hi] = badgeBlockSpan(blocker, x1, y1, sx, sy, minOffX, maxOffX, minOffY, maxOffY);
                  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
                    probeS = NaN;
                    break;
                  }
                  const nextS = stepDir > 0 ? hi + 0.5 : lo - 0.5;
                  if (stepDir > 0 ? nextS <= probeS + 0.1 : nextS >= probeS - 0.1) {
                    probeS = NaN;
                    break;
                  }
                  probeS = nextS;
                  if (probeS < sMin || probeS > sMax) {
                    probeS = NaN;
                    break;
                  }
                  blocker = findBadgeCollision(
                    x1 + sx * probeS,
                    y1 + sy * probeS,
                    minOffX,
                    maxOffX,
                    minOffY,
                    maxOffY,
                  );
                }
                if (Number.isFinite(probeS) && !blocker && clearsEmitted(probeS)) {
                  const dist = Math.abs(probeS - sCandidate);
                  if (dist < bestDist) {
                    bestDist = dist;
                    bestS = probeS;
                  }
                }
              }
              if (bestS === null) return false;
              chosenS = bestS;
            }
          }
          if (!clearsEmitted(chosenS)) return false;
          if (emitDart(x1 + sx * chosenS, y1 + sy * chosenS, ux, uy, nx, ny)) {
            emittedPositions.push(chosenS);
            return true;
          }
          return false;
        };

        if (len < 76) {
          const t = dir === 1 ? 0.56 : 0.44;
          tryEmitAt(len * t);
        } else if (len < 200) {
          tryEmitAt(len * 0.27);
          tryEmitAt(len * 0.73);
        } else {
          const mid = len * 0.5;
          const nFirst = Math.ceil((sMin - mid) / cadencePx - 0.5);
          const nLast = Math.floor((sMax - mid) / cadencePx - 0.5);
          const total = nLast - nFirst + 1;
          if (total > 0) {
            const stride = total > 8 ? Math.ceil(total / 8) : 1;
            let emitted = 0;
            for (let n = nFirst; n <= nLast && emitted < 8; n += stride) {
              const s = mid + (n + 0.5) * cadencePx;
              if (s < sMin || s > sMax) continue;
              if (!badgeGrid && Math.abs(s - mid) < 22) continue;
              if (tryEmitAt(s)) emitted++;
            }
          }
        }
      }
    }

    if (hasArrows) {
      ctx.setLineDash([]);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.0;
      ctx.strokeStyle = frame.halo || (frame.dark ? '#101d2d' : '#ffffff');
      ctx.globalAlpha = frame.dark ? 0.92 : 0.88;
      ctx.stroke();

      if (selected) {
        ctx.fillStyle = frame.dark
          ? (frame.colors?.airwayActiveDark || '#38bdf8')
          : '#135D7A';
        ctx.globalAlpha = 1.0;
      } else {
        ctx.fillStyle = frame.dark
          ? '#7CC8FF'
          : (frame.vector ? '#156391' : '#246BA6');
        ctx.globalAlpha = frame.dark ? 0.94 : 0.88;
      }
      ctx.fill();
    }
    ctx.restore();
  }
}
