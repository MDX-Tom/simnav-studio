// All boxes use the frozen build's CSS-pixel projection, not the current
// (possibly moving) map. The spacing grids and actual ink use separate
// thresholds, so geographic detail can change without moving a fix.
export class LabelIndex {
  constructor(width, height, threshold) {
    this.width = width;
    this.height = height;
    this.threshold = threshold;
    this.cells = new Map();
    this.visit = 0;
  }

  reserve(rect, kind = 'label') {
    const entry = { ...rect, kind, area: (rect.right - rect.left) * (rect.bottom - rect.top), visit: 0 };
    for (let row = Math.floor(rect.top / 24); row <= rect.bottom / 24; row++) {
      for (let col = Math.floor(rect.left / 48); col <= rect.right / 48; col++) {
        const key = row * 65536 + col;
        const cell = this.cells.get(key);
        if (cell) cell.push(entry);
        else this.cells.set(key, [entry]);
      }
    }
    return entry;
  }

  cost(left, top, width, height, inView, priority = 'normal') {
    const background = priority === 'background';
    const right = left + width;
    const bottom = top + height;
    const area = width * height;
    const visit = ++this.visit;
    let score = inView && (left < 0 || top < 0 || right > this.width || bottom > this.height) ? 2 : 0;
    for (let row = Math.floor(top / 24); row <= bottom / 24; row++) {
      for (let col = Math.floor(left / 48); col <= right / 48; col++) {
        const cell = this.cells.get(row * 65536 + col);
        if (!cell) continue;
        for (const other of cell) {
          if (other.visit === visit || other.retired) continue;
          other.visit = visit;
          const dx = Math.min(right, other.right) - Math.max(left, other.left);
          if (dx <= 0) continue;
          const dy = Math.min(bottom, other.bottom) - Math.max(top, other.top);
          if (dy <= 0) continue;
          const overlap = dx * dy / (other.kind === 'route' ? area : Math.min(area, other.area));
          if (other.kind === 'obstacle' && priority === 'callout') return Infinity;
          if (other.kind === 'label' || other.kind === 'route') {
            if (background) return Infinity;
            if (overlap > this.threshold && priority !== 'required') return Infinity;
            score += overlap * 4;
          } else if (other.kind === 'symbol') {
            // Prefer brushing a halo over covering the center of a mark.
            if (background && overlap > 0.4) return Infinity;
            score += overlap > 0.45 ? 3 + overlap : overlap;
          } else if (other.kind === 'runway') {
            score += overlap * 0.4;
          } else {
            score += overlap;
          }
        }
      }
    }
    return score;
  }
}

// Projected CSS pixels per detail level, not a quota per viewport. An
// isolated fix survives at the same zoom as a busy terminal. At z12+ retain
// gentle deduplication so crossing z11 -> z12 stays visually smooth.
const chartLevels = {
  6: { labelWidth: 72, labelHeight: 44, pointGap: 26, repeat: 180 },
  7: { labelWidth: 54, labelHeight: 32, pointGap: 22, repeat: 155 },
  8: { labelWidth: 42, labelHeight: 24, pointGap: 18, repeat: 130 },
  9: { labelWidth: 34, labelHeight: 20, pointGap: 16, repeat: 120 },
  10: { labelWidth: 24, labelHeight: 14, pointGap: 10, repeat: 90 },
  11: { labelWidth: 18, labelHeight: 11, pointGap: 7, repeat: 60 },
};
const highZoomChartLevel = { labelWidth: 12, labelHeight: 8, pointGap: 3, repeat: 44 };

export function chartDetail(zoom, size, density = 0) {
  // Keep the integer presets but don't change every spacing threshold
  // simultaneously when the data request crosses a half-zoom boundary.
  const z = Math.max(6, Math.min(12, zoom));
  const lower = chartLevels[Math.floor(z)] || highZoomChartLevel;
  const upper = chartLevels[Math.ceil(z)] || highZoomChartLevel;
  const mix = key => lower[key] + (upper[key] - lower[key]) * (z - Math.floor(z));
  const pointGap = mix('pointGap');
  // Scale spacing, not the projection, glyphs or actual ink collision limits.
  // Keep the close-up chart's minimum separation even at +2.
  const overviewSpacing = zoom < 6 ? 2 ** ((6 - zoom) * 0.45) : 1;
  const spacing = 0.75 ** density * overviewSpacing;
  const level = {
    labelWidth: Math.max(highZoomChartLevel.labelWidth, mix('labelWidth') * spacing),
    labelHeight: Math.max(highZoomChartLevel.labelHeight, mix('labelHeight') * spacing),
    pointGap: Math.max(highZoomChartLevel.pointGap, pointGap * spacing),
    stationGap: Math.max(highZoomChartLevel.pointGap, Math.min(12, pointGap) * spacing),
    repeat: Math.max(highZoomChartLevel.repeat, mix('repeat') * spacing),
  };
  return {
    level,
    index: new LabelIndex(size.x, size.y, 0.15),
    points: level && new LabelIndex(size.x, size.y, 0),
    anchors: new LabelIndex(size.x, size.y, 0),
    airwayPositions: new Map(),
  };
}

export function reserveChartPoint(layout, type, point, world, retained = false) {
  if (!layout.level) return true;
  const major = (type === 'airport' && point.iata) || layout.routeIdentifiers.has(point.ident);
  const station = point.kind === 'vor' || point.kind === 'ndb';
  const gap = station ? layout.level.stationGap : layout.level.pointGap;
  const left = Math.round(world.x * layout.scale) - layout.origin.x - gap / 2;
  const top = Math.round(world.y * layout.scale) - layout.origin.y - gap / 2;
  if (!retained && !major && layout.points.cost(left, top, gap, gap, false) === Infinity) return false;
  layout.points.reserve({ left, top, right: left + gap, bottom: top + gap });
  return true;
}

// Keep the runway visible beneath its designators. Clip before sampling:
// a runway can be several screens long at the highest map zooms.
export function reserveRunway(layout, [start, end]) {
  const clipped = L.LineUtil.clipSegment(
    start.multiplyBy(layout.scale).subtract(layout.origin),
    end.multiplyBy(layout.scale).subtract(layout.origin),
    L.bounds([-64, -64], [layout.width + 64, layout.height + 64]),
  );
  if (!clipped) return;
  const [a, b] = clipped;
  const steps = Math.max(1, Math.ceil(a.distanceTo(b) / 6));
  for (let i = 0; i <= steps; i++) {
    const x = a.x + (b.x - a.x) * i / steps;
    const y = a.y + (b.y - a.y) * i / steps;
    const box = { left: x - 3, top: y - 3, right: x + 3, bottom: y + 3 };
    layout.index.reserve(box, 'runway');
    layout.points?.reserve(box);
  }
}

// Stable within a rank, so a pan keeps the previous choices where possible.
export function chartLabelRank(item) {
  if (item.type === 'airport') return item.point?.iata ? 0 : 1;
  if (item.type === 'runway') return 1;
  if (item.type === 'ils' || item.type === 'vor' || item.type === 'ndb') return 2;
  if (item.point?.connections?.length > 1) return 3;
  if (item.airway) return Math.hypot(item.segmentX, item.segmentY) >= 44 ? 4 : 6;
  return item.group === 'terminalWaypoints' ? 7 : 5;
}

// A callout stays attached to its marker. Keep route fixes above the
// track and leg names below it unless a different side is easier to read.
// Procedure cards are never discarded, even on a crowded small screen.
export function placeCallout(index, point, width, height, gap, below, required = false) {
  const inView = point.x >= 0 && point.y >= 0 && point.x < index.width && point.y < index.height;
  const above = -height - gap;
  const first = below ? gap : above;
  const second = below ? above : gap;
  const middle = -width / 2;
  const positions = [
    [middle, first], [middle, second], [gap, -height / 2], [-width - gap, -height / 2],
    [-width + gap, first], [-gap, first], [-width + gap, second], [-gap, second],
    [-width - gap, first], [gap, first], [-width - gap, second], [gap, second],
  ];
  let best = Infinity;
  let chosen;
  for (const [dx, dy] of positions) {
    let left = point.x + dx;
    let top = point.y + dy;
    if (inView && dy !== -height / 2) {
      left = Math.max(2, Math.min(left, index.width - width - 2));
    }
    if (inView && required && dy === -height / 2) {
      top = Math.max(2, Math.min(top, index.height - height - 2));
    }
    // An optional callout must fit, not just win against a more expensive
    // collision. Keep offscreen look-ahead and required procedure cards intact.
    if (inView && !required && (left < 1 || top < 1
        || left + width > index.width - 1 || top + height > index.height - 1)) continue;
    // Reserve a small gap for the rounded DOM anchor and its border. Try
    // another quadrant before dropping any optional route information.
    const score = required
      ? index.cost(left, top, width, height, inView, 'required')
      : index.cost(left - 2, top - 2, width + 4, height + 4, inView, 'callout');
    if (score >= best) continue;
    best = score;
    chosen = { left, top, right: left + width, bottom: top + height };
    if (!score) break;
  }
  if (!chosen) return null;
  index.reserve(chosen);
  return `translate(${chosen.left - point.x}px, ${chosen.top - point.y}px)`;
}

// The first two candidates are beside the fix. Diagonals and centered
// alternatives stay immediately adjacent, even when the map is pinched.
const anchors = [[1, 0], [-1, 0], [1, -1], [1, 1], [-1, -1], [-1, 1], [0, -1], [0, 1]];
const alongSegment = [0, -0.12, 0.12, -0.24, 0.24, -0.36, 0.36, -0.46, 0.46];

function choosePosition(layout, item, preferred = 0) {
  const { sprite, screen, airway, clearance } = item;
  const { width, height } = sprite;
  const inView = screen.x >= 0 && screen.y >= 0 && screen.x < layout.width && screen.y < layout.height;
  let best = Infinity;
  let rect;
  const count = airway ? alongSegment.length : anchors.length;
  const priority = item.type === 'waypoint' || item.type === 'airway' ? 'background' : 'normal';
  for (let step = 0; step < count; step++) {
    // Prefer the previous anchor on a pan. Recompute the position rather
    // than retaining a stale screen coordinate or the prior scene itself.
    const i = step === 0 ? preferred : step <= preferred ? step - 1 : step;
    let { x, y } = screen;
    let dx = -width / 2;
    let dy = -height / 2;
    if (airway && i) {
      const fraction = alongSegment[i] / layout.scale;
      x = Math.round((item.world.x + item.segmentX * fraction) * layout.scale) - layout.origin.x;
      y = Math.round((item.world.y + item.segmentY * fraction) * layout.scale) - layout.origin.y;
      if (inView && (x < 0 || y < 0 || x >= layout.width || y >= layout.height)) continue;
    } else if (!airway) {
      const [side, vertical] = anchors[i];
      const gap = side && vertical ? clearance * 0.8 : clearance;
      dx += side * (gap + width / 2);
      dy += vertical * (gap + height / 2);
    }
    const left = x + dx - 1;
    const top = y + dy - 1;
    const score = layout.index.cost(left, top, width + 2, height + 2, inView, priority);
    if (score >= best) continue;
    best = score;
    rect = { left, top, right: left + width + 2, bottom: top + height + 2 };
    item.placement = i;
    item.offsetX = dx;
    item.offsetY = dy;
    if (!score) break;
  }
  return rect;
}

export function placeNavLabel(layout, item) {
  // Distinct runway and ILS IDs share a threshold. Let their actual boxes
  // choose opposite sides instead of suppressing one by geographic proximity.
  // Non-IATA airports keep elevated sort priority (rank 1) over airways and
  // fixes, but still obey zoom density spacing so dense GA clusters do not
  // flood low-zoom views.
  const primary = item.rank <= 2 && !(item.type === 'airport' && !item.point?.iata);
  const { x, y } = item.screen;
  const width = primary ? 12 : layout.level?.labelWidth ?? 8;
  const height = primary ? 8 : layout.level?.labelHeight ?? 6;
  const left = x - width / 2;
  const top = y - height / 2;
  if (!primary && layout.anchors.cost(left, top, width, height, false) === Infinity) return false;
  const repeat = item.airway && layout.level?.repeat;
  const previous = repeat ? layout.airwayPositions.get(item.text) : null;
  if (previous?.some(p => Math.hypot(p.x - item.screen.x, p.y - item.screen.y) < repeat)) return false;
  const rect = choosePosition(layout, item, item.preferred);
  if (!rect) return false;
  if (previous) previous.push(item.screen);
  else if (repeat) layout.airwayPositions.set(item.text, [item.screen]);
  layout.anchors.reserve({ left, top, right: left + width, bottom: top + height });
  return layout.index.reserve(rect);
}

export function finishNavLabel(layout, item, entry) {
  // One bounded relaxation pass on small views. The original position is
  // always a candidate. Only move if the final neighborhood is better.
  if (entry) {
    entry.retired = true;
    const previous = item.placement;
    const rect = choosePosition(layout, item, previous);
    if (item.placement === previous) entry.retired = false;
    else layout.index.reserve(rect);
  }
  if (item.airway && item.placement) {
    // Reproject the chosen on-segment location so badge, popup and hit
    // target continue to agree when the view changes. Never offset a fix.
    const fraction = alongSegment[item.placement] / layout.scale;
    item.world = item.world.add([item.segmentX * fraction, item.segmentY * fraction]);
    item.latlng = L.CRS.EPSG3857.pointToLatLng(item.world, 0);
  }
}
