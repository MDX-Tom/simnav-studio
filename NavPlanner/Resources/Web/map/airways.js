// SNM1 is used only below z6. Keep the strings and doubles in the response
// buffer until a click needs the original metadata. No per-segment JSON parse.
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
  constructor(payload, zoom, bounds) {
    this.packed = payload.packed;
    this.rows = payload.airways || payload.airway_rows || [];
    this.length = this.packed?.count ?? this.rows.length;
    this.xy = new Float64Array(this.length * 4);
    this.bounds = bounds;
    this.cells = new Map();
    this.cellScale = 2 ** zoom / 64;
    this.indices = [];
    this.minX = Infinity;
    this.maxX = -Infinity;
    this.selected = [];
    this.selectedName = null;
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
    if (!row?.label) return;
    const [lat, lon] = row.label_at || [(lat1 + lat2) / 2, (lon1 + lon2) / 2];
    if (lat < south || lat > north) return;
    for (let copy = first; copy <= last; copy++) {
      const lng = lon + copy * 360;
      if (lng >= west && lng <= east) addLabel(row, lat, lng);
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
    if (this.selected.length) {
      ctx.strokeStyle = frame.dark
        ? (frame.colors?.airwayActiveDark || '#38bdf8')
        : (frame.colors?.airwayActive || '#1f6f8d');
      ctx.globalAlpha = frame.dark ? 0.98 : 0.92;
      ctx.lineWidth = 3.3;
      stroke(this.selected);
    }
  }
}
