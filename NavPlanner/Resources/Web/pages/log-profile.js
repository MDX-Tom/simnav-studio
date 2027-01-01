// Standard ISA barometric altitude from cabin pressure in hPa.
// Kept strictly isolated from GNSS MSL/HAE altitude.
export function isaCabinAltitudeMeters(hPa) {
  if (!Number.isFinite(hPa) || hPa <= 100 || hPa >= 1200) return null;
  return 44330.77 * (1 - Math.pow(hPa / 1013.25, 0.1902632));
}

// Timeline data is ordered, except for clock resets and undated tracks,
// which are plotted by sample number instead.
export function timeBound(samples, time, afterEqual = true) {
  let lo = 0, hi = samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const value = samples[mid].time;
    if (value < time || (afterEqual && value === time)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function windowBounds(samples, from, to, bySample = false) {
  // Keep one neighbor on either side so continuous runs meet the clip edge.
  // The regular run-break predicate still applies to those two intervals.
  const first = bySample ? Math.ceil(from) : timeBound(samples, from, false);
  const end = bySample ? Math.floor(to) + 1 : timeBound(samples, to);
  return { first: Math.max(0, first - 1), end: Math.min(samples.length, end + 1) };
}

// Columns cover at most one pixel. Keep the first, last and both extrema in
// time order, flushing *before* a break, even inside the same column. When
// samples arrive only the final, still-open column needs to be revisited.
function reduceCurve(samples, secondsPerColumn, timeFor, valueFor, startsRun, prior, bounds) {
  const curve = prior || { dots: [], low: Infinity, high: -Infinity, next: 0, kept: 0, move: true };
  if (curve.count === samples.length) return curve;
  const { dots } = curve;
  dots.length = curve.kept;
  let first = -1, last, bottom, top, column;
  let move = curve.move;

  function emit(i) {
    const value = valueFor(samples[i]);
    curve.low = Math.min(curve.low, value);
    curve.high = Math.max(curve.high, value);
    dots.push({ time: timeFor(samples[i], i), value, move });
    move = false;
  }

  function flush() {
    if (first < 0) return;
    emit(first);
    const a = Math.min(bottom, top);
    const b = Math.max(bottom, top);
    if (a !== first && a !== last) emit(a);
    if (b !== first && b !== last && b !== a) emit(b);
    if (last !== first) emit(last);
    first = -1;
  }

  const end = bounds?.end ?? samples.length;
  for (let i = bounds?.first ?? curve.next; i < end; i++) {
    const sample = samples[i];
    const time = timeFor(sample, i);
    const value = valueFor(sample);
    if (!Number.isFinite(time) || !Number.isFinite(value)) {
      flush();
      move = true;
      continue;
    }
    const cut = first >= 0 && startsRun(samples[i - 1], sample);
    const next = Math.floor(time / secondsPerColumn);
    if (cut || next !== column) flush();
    if (cut) move = true;
    if (first < 0) {
      column = next;
      first = bottom = top = i;
    } else {
      if (value < valueFor(samples[bottom])) bottom = i;
      if (value > valueFor(samples[top])) top = i;
    }
    last = i;
  }
  curve.count = samples.length;
  curve.next = first < 0 ? samples.length : first;
  curve.kept = dots.length;
  curve.move = move;
  flush();
  return curve;
}

export function importedGapLimit(points) {
  let gapLimit = 15;
  if (points.length >= 4 && points[0]?.source === "import") {
    const dts = [];
    const stride = Math.max(1, Math.floor(points.length / 200));
    for (let i = stride; i < points.length; i += stride) {
      const prev = points[i - stride];
      const cur = points[i];
      if (prev.segment === cur.segment && cur.time > prev.time) {
        dts.push((cur.time - prev.time) / stride);
      }
    }
    if (dts.length >= 2) {
      dts.sort((a, b) => a - b);
      const median = dts[Math.floor((dts.length - 1) / 2)];
      if (Number.isFinite(median) && median > 15) {
        gapLimit = Math.min(300, Math.max(15, median * 2.5));
      }
    }
  }
  return gapLimit;
}

export function niceScale(curve, other, zeroBased = false) {
  let rawLow = Math.min(curve?.low ?? Infinity, other?.low ?? Infinity);
  let rawHigh = Math.max(curve?.high ?? -Infinity, other?.high ?? -Infinity);
  if (!Number.isFinite(rawLow) || !Number.isFinite(rawHigh)) return null;
  if (zeroBased) rawLow = 0;
  // The axis has three whole-unit ticks. A near-level trace must not show
  // three identical labels or turn sub-unit sensor noise into a steep climb.
  if (rawHigh - rawLow < 2) {
    const middle = (rawHigh + rawLow) / 2;
    rawLow = zeroBased ? 0 : middle - 1;
    rawHigh = zeroBased ? 2 : middle + 1;
  }
  const roughStep = (rawHigh - rawLow) / 2;
  const pow = 10 ** Math.floor(Math.log10(roughStep));
  const norm = roughStep / pow;
  const step = (norm <= 1.2 ? 1 : norm <= 2.5 ? 2 : norm <= 5 ? 5 : 10) * pow;
  const low = zeroBased ? 0 : Math.floor(rawLow / step) * step;
  const high = Math.ceil(rawHigh / step) * step;
  return { low, high: high <= low ? low + step : high };
}

function formatAxisTick(value, compact) {
  const rounded = Math.round(value) || 0;
  if (compact && Math.abs(rounded) >= 10000) {
    return `${(rounded / 1000).toFixed(rounded % 1000 === 0 ? 0 : 1)}k`;
  }
  return rounded.toLocaleString("en-US");
}

function curvePath(curve, scale, pixelsPerSecond, left, top, height) {
  if (!scale || !curve) return "";
  let path = "";
  const denom = scale.high - scale.low || 1;
  for (let i = 0; i < curve.dots.length; i++) {
    const dot = curve.dots[i];
    const x = left + dot.time * pixelsPerSecond;
    const y = top + height * (scale.high - dot.value) / denom;
    path += `${dot.move ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`;
    // Round caps make an isolated measurement visible without a connecting leg.
    if (dot.move && (curve.dots[i + 1]?.move ?? true)) path += "h0";
  }
  return path;
}

function areaFillPath(curve, scale, pixelsPerSecond, left, top, height) {
  if (!scale || !curve?.dots?.length) return "";
  const baseY = (top + height).toFixed(2);
  const denom = scale.high - scale.low || 1;
  let path = "";
  let runStartX = null;
  let lastX = null;
  let count = 0;

  const closeRun = () => {
    if (count >= 2 && runStartX != null && lastX != null) {
      path += `L${lastX.toFixed(2)} ${baseY}L${runStartX.toFixed(2)} ${baseY}Z`;
    }
    runStartX = lastX = null;
    count = 0;
  };

  for (let i = 0; i < curve.dots.length; i++) {
    const dot = curve.dots[i];
    const x = left + dot.time * pixelsPerSecond;
    const y = top + height * (scale.high - dot.value) / denom;
    if (dot.move) {
      closeRun();
      runStartX = x;
      path += `M${x.toFixed(2)} ${y.toFixed(2)}`;
      count = 1;
    } else {
      path += `L${x.toFixed(2)} ${y.toFixed(2)}`;
      count++;
    }
    lastX = x;
  }
  closeRun();
  return path;
}

export function startsSegment(a, b) {
  return a.segment !== b.segment || a.source !== b.source || a.time > b.time;
}

// Use explicit query breaks when present. Otherwise respect the feed's own
// cadence instead of applying the recorder interval to sparse comparisons.
// Use the same breaks on both surfaces; never sort across a discontinuity.
export function comparisonTimeline(samples) {
  const hasTime = point => Number.isFinite(point?.time);
  const first = samples.find(hasTime)?.time;
  const last = samples.findLast(hasTime)?.time;
  const reversed = last < first;
  const points = reversed ? samples.slice().reverse() : samples;
  const intervals = [];
  const stride = Math.max(1, Math.floor(points.length / 256));
  for (let i = 1; i < points.length; i += stride) {
    if (!hasTime(points[i]) || !hasTime(points[i - 1]) || explicitBreak(points[i - 1], points[i])) continue;
    const interval = points[i].time - points[i - 1].time;
    if (interval > 0) intervals.push(interval);
  }
  intervals.sort((a, b) => a - b);
  const typical = intervals[Math.floor((intervals.length - 1) / 2)] ?? Infinity;
  const limit = Math.max(15, typical * 4);
  const timed = first !== last || intervals.length > 0;
  function explicitBreak(a, b) {
    // A break belongs to the edge before a point in the original feed,
    // even if playback is newest-first and we reverse the view.
    const laterInFeed = reversed ? a : b;
    return startsSegment(a, b) || a.segment_id !== b.segment_id
      || laterInFeed.breakBefore === true || laterInFeed.break_before === true;
  }
  function startsRun(a, b) {
    return explicitBreak(a, b) || (timed && (!hasTime(a) || !hasTime(b) || b.time - a.time > limit));
  }
  return { points, timed, first: Math.min(first, last), startsRun };
}

function cabinAltitudeCurve(samples, boundaries, secondsPerColumn, timeFor, altitudeUnit, prior, bounds) {
  let next = bounds?.first ? timeBound(boundaries, samples[bounds.first]?.time) : 0;
  // Cabin pressure has its own clock. A lost position doesn't invalidate it.
  return reduceCurve(samples, secondsPerColumn, timeFor, sample => {
    const meters = isaCabinAltitudeMeters(sample?.hPa);
    return meters == null ? null : meters * altitudeUnit;
  }, (a, b) => {
    while (boundaries[next]?.time <= a.time) next++;
    return boundaries[next]?.time <= b.time || b.time < a.time || b.time - a.time > 15;
  }, prior, bounds);
}

// Build the full-flight scale once, then reduce only the visible window on
// zoom. Each monotone range is searched separately after a reference clock
// rollback. Invalid times remain hard breaks, never joined across a window.
function referenceCurve(samples, span, seconds, altitudeUnit, bySample, isPlan) {
  const timeline = isPlan ? null : comparisonTimeline(samples);
  const points = timeline?.points ?? samples;
  const timed = isPlan || (timeline.timed && !bySample);
  const axis = isPlan ? profileAxis(samples) : null;
  const startsRun = timeline?.startsRun ?? (() => false);
  const valueFor = point => {
    if (isPlan) return Number.isFinite(point?.altitudeFt) ? point.altitudeFt * 0.3048 * altitudeUnit : null;
    if (!Number.isFinite(point?.altitudeM) || (point.verticalM != null && point.verticalM <= 0)) return null;
    return point.altitudeM * altitudeUnit;
  };
  function timeFor(point, i) {
    if (axis) return span * axis(point, i);
    if (!timed) return span * i / Math.max(1, samples.length - 1);
    if (!Number.isFinite(point?.time)) return null;
    const elapsed = point.time - timeline.first;
    return elapsed >= 0 && elapsed <= span ? elapsed : null;
  }

  const ranges = [];
  let run = null;
  for (let i = 0; i < points.length; i++) {
    const time = timeFor(points[i], i);
    if (!Number.isFinite(time)) { run = null; continue; }
    if (!run || time < run.to) {
      run = { first: i, from: time };
      ranges.push(run);
    }
    run.end = i + 1;
    run.to = time;
  }
  function bound(run, time, inclusive) {
    let lo = run.first, hi = run.end;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const value = timeFor(points[mid], mid);
      if (value < time || (inclusive && value === time)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  const overview = reduceCurve(points, seconds, timeFor, valueFor, startsRun);
  function windowed(from, to, detailSeconds) {
    const dots = [];
    for (const run of ranges) {
      if (run.from > to || run.to < from) continue;
      const first = Math.max(run.first, bound(run, from, false) - 1);
      const end = Math.min(run.end, bound(run, to, true) + 1);
      const part = reduceCurve(points, detailSeconds, timeFor, valueFor, startsRun, null, { first, end });
      for (const dot of part.dots) dots.push(dot);
    }
    return { dots };
  }
  return { samples, span, isPlan, timed, overview, windowed };
}

function profileAxis(planSamples) {
  const totalTime = planSamples.at(-1)?.timeMinutes;
  const totalDist = planSamples.at(-1)?.distanceNm;
  const useTime = Number.isFinite(totalTime) && totalTime > 0;
  const useDist = !useTime && Number.isFinite(totalDist) && totalDist > 0;
  return (sample, i) => {
    if (useTime) return Math.max(0, Math.min(1, sample.timeMinutes / totalTime));
    if (useDist) return Math.max(0, Math.min(1, sample.distanceNm / totalDist));
    return i / Math.max(1, planSamples.length - 1);
  };
}

export function planAltitudeAt(samples, fraction) {
  if (!samples?.length || !Number.isFinite(fraction)) return null;
  const axis = profileAxis(samples);
  let lo = 0, hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (axis(samples[mid], mid) < fraction) lo = mid + 1;
    else hi = mid;
  }
  const left = Math.max(0, lo - 1);
  const a = samples[left], b = samples[lo];
  const x = axis(a, left), y = axis(b, lo);
  if (!Number.isFinite(b.altitudeFt) || !Number.isFinite(a.altitudeFt)) return null;
  const t = y > x ? Math.max(0, Math.min(1, (fraction - x) / (y - x))) : 1;
  return (a.altitudeFt + (b.altitudeFt - a.altitudeFt) * t) * 0.3048;
}

export function wallTimeEnd({ summary, events = [], points = [], pressure = [] }) {
  // An active summary's duration stops during pauses, unlike the time axis.
  const start = summary.started;
  let end = summary.ended ?? start + (summary.duration || 0);
  let pausedAt = null;
  let lastEvent = start;
  for (const event of events) {
    lastEvent = Math.max(lastEvent, event.time);
    if (summary.ended != null) continue;
    if (event.kind === "pause") pausedAt = event.time;
    if (event.kind === "resume" && pausedAt != null) {
      end += Math.max(0, event.time - pausedAt);
      pausedAt = null;
    }
  }
  return Math.max(lastEvent, end, points.at(-1)?.time ?? start, pressure.at(-1)?.time ?? start);
}

export function elapsedLabel(seconds, fractional = false) {
  if (fractional) return `${seconds.toFixed(2)} s`;
  const whole = Math.round(seconds);
  return [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60]
    .map(value => String(value).padStart(2, "0")).join(":");
}

export function createLogProfile({ host, t, onTime, onPreview, onMark }) {
  const root = document.createElement("div");
  root.className = "flight-log-profile";
  root.innerHTML = `
    <div class="flight-log-profile-head">
      <strong class="flight-log-profile-title"></strong>
      <div class="flight-log-series-toggles">
        <button type="button" class="flight-log-series-btn active" data-series="alt"></button>
        <button type="button" class="flight-log-series-btn active" data-series="spd"></button>
        <button type="button" class="flight-log-series-btn active" data-series="cabin" hidden></button>
      </div>
      <div class="flight-log-reading">
        <span class="flight-log-profile-readout">—</span>
        <button class="flight-log-reset" type="button" hidden></button>
        <button class="flight-log-add" type="button" hidden></button>
      </div>
    </div>
    <div class="flight-log-key">
      <span class="is-altitude"></span><span class="is-speed"></span>
      <span class="is-comparison"></span><span class="is-pressure"></span>
    </div>
    <div class="flight-log-plot">
      <svg preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="flightLogAltGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--log-msl)" stop-opacity="0.26"/>
            <stop offset="100%" stop-color="var(--log-msl)" stop-opacity="0.02"/>
          </linearGradient>
          <clipPath id="flightLogWindow"><rect/></clipPath>
        </defs>
        <path class="flight-log-grid"/>
        <g clip-path="url(#flightLogWindow)">
        <path class="flight-log-gaps"/>
        <path class="flight-log-cabin-range"/>
        <path class="is-altitude-fill"/>
        <path class="is-comparison"/>
        <path class="is-speed"/>
        <path class="is-altitude"/>
        <path class="is-pressure"/>
        <path class="flight-log-phases"/>
        <path class="flight-log-marks"/>
        <line class="flight-log-cursor" y1="0" y2="100%"/>
        <line class="flight-log-preview"/>
        </g>
        <g class="flight-log-axes"></g>
      </svg>
      <div class="flight-log-empty"></div>
    </div>
    <input type="range" dir="ltr" min="0" step="any">
  `;
  const titleEl = root.querySelector(".flight-log-profile-title");
  const addMark = root.querySelector(".flight-log-add");
  const resetButton = root.querySelector(".flight-log-reset");
  const previewLine = root.querySelector(".flight-log-preview");
  const windowRect = root.querySelector("clipPath rect");
  addMark.addEventListener("click", () => onMark?.());
  const readoutEl = root.querySelector(".flight-log-profile-readout");
  const seriesBtns = {
    alt: root.querySelector('[data-series="alt"]'),
    spd: root.querySelector('[data-series="spd"]'),
    cabin: root.querySelector('[data-series="cabin"]'),
  };
  const plot = root.querySelector(".flight-log-plot");
  const svg = plot.querySelector("svg");
  const axes = svg.querySelector(".flight-log-axes");
  const line = svg.querySelector("line.flight-log-cursor");
  const empty = plot.querySelector(".flight-log-empty");
  const slider = root.querySelector("input");

  const visibleSeries = { alt: true, spd: true, cabin: true };
  let record, options, signature, pointer, cache;
  let start = 0, span = 0, selected = null, bySample = false;
  let range = null;
  let preview = false;
  let zoomFrame = 0;
  let pinch = null;
  let reading = "—";
  const windowStart = () => range?.from ?? 0;
  const windowSpan = () => range?.length ?? span;
  const padLeft = 42;
  const padRight = 38;
  // The range thumb travels between the same endpoints as the SVG cursor.
  root.style.setProperty("--profile-left", padLeft + "px");
  root.style.setProperty("--profile-right", padRight + "px");
  let plotGeom = { innerWidth: 100, top: 10, bottom: 100 };

  function syncLabels() {
    titleEl.textContent = t("log.profile");
    resetButton.textContent = t("log.profileReset");
    addMark.textContent = t("log.addMark");
    seriesBtns.alt.textContent = t("log.series.alt");
    seriesBtns.spd.textContent = t("log.series.spd");
    seriesBtns.cabin.textContent = t("log.series.cabin");
    for (const [key, btn] of Object.entries(seriesBtns)) {
      btn.classList.toggle("active", visibleSeries[key]);
      btn.setAttribute("aria-pressed", String(visibleSeries[key]));
    }
  }

  for (const [key, btn] of Object.entries(seriesBtns)) {
    btn.addEventListener("click", () => {
      if (btn.hidden) return;
      visibleSeries[key] = !visibleSeries[key];
      if (!Object.keys(seriesBtns).some(k => !seriesBtns[k].hidden && visibleSeries[k])) {
        visibleSeries[key] = true;
        return;
      }
      if (record) {
        draw();
        cursor(selected);
      }
    });
  }

  function label(x, y, anchor, value, className = "") {
    const text = document.createElementNS(svg.namespaceURI, "text");
    text.setAttribute("x", x);
    text.setAttribute("y", y);
    text.setAttribute("text-anchor", anchor);
    text.setAttribute("class", className);
    text.textContent = value;
    axes.append(text);
  }

  function axis(scale, name, x, anchor, y, height, isAlt = false) {
    if (!scale) return;
    const mid = (scale.high + scale.low) / 2;
    const compact = isAlt && scale.high - scale.low >= 200;
    label(x, y + 7, anchor, formatAxisTick(scale.high, compact), name);
    if (height >= 64) label(x, y + height / 2 + 3, anchor, formatAxisTick(mid, compact), name);
    label(x, y + height, anchor, formatAxisTick(scale.low, compact), name);
  }

  function setPath(name, d) {
    const node = svg.querySelector("path." + name);
    if (node) node.setAttribute("d", d);
  }

  function legend(name, text) {
    const item = root.querySelector("span." + name);
    item.hidden = !text;
    item.textContent = text || "";
  }

  function setReadout(text, markable = false) {
    reading = text || "—";
    if (!preview && readoutEl.textContent !== reading) readoutEl.textContent = reading;
    addMark.hidden = !markable;
  }

  function endPreview() {
    if (!preview) return;
    preview = false;
    previewLine.style.display = "none";
    readoutEl.textContent = reading;
  }

  function ratioAt(clientX) {
    const rect = svg.getBoundingClientRect();
    const relativeX = (clientX - rect.left) * plot.clientWidth / Math.max(1, rect.width) - padLeft;
    return Math.max(0, Math.min(1, relativeX / plotGeom.innerWidth));
  }

  function zoom(ratio, factor) {
    if (!span || !Number.isFinite(factor)) return;
    const anchor = windowStart() + ratio * windowSpan();
    const minimum = bySample ? 2 : Math.min(5, span / 5);
    const length = Math.min(span, Math.max(minimum, windowSpan() * factor));
    if (length === windowSpan()) return;
    const from = Math.min(span - length, Math.max(0, anchor - ratio * length));
    range = length < span ? { from, length } : null;
    endPreview();
    if (!zoomFrame) zoomFrame = requestAnimationFrame(() => {
      zoomFrame = 0;
      draw();
      cursor(selected);
    });
  }

  function resetZoom() {
    endPreview();
    if (!range) return;
    range = null;
    draw();
    cursor(selected);
  }
  resetButton.addEventListener("click", resetZoom);
  plot.addEventListener("wheel", event => {
    if (!span || !event.deltaY) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
    zoom(ratioAt(event.clientX), Math.exp(Math.max(-1, Math.min(1, delta * 0.003))));
  }, { passive: false });

  function touchDistance(touches) {
    return Math.hypot(touches[1].clientX - touches[0].clientX, touches[1].clientY - touches[0].clientY);
  }
  plot.addEventListener("touchstart", event => {
    if (event.touches.length !== 2 || !span) return;
    event.preventDefault();
    cancelGesture();
    pinch = touchDistance(event.touches);
  }, { passive: false });
  plot.addEventListener("touchmove", event => {
    if (pinch == null || event.touches.length !== 2) return;
    event.preventDefault();
    const next = touchDistance(event.touches);
    const mid = (event.touches[0].clientX + event.touches[1].clientX) / 2;
    if (pinch > 1 && next > 1) zoom(ratioAt(mid), pinch / next);
    pinch = next;
  }, { passive: false });
  for (const type of ["touchend", "touchcancel"]) {
    plot.addEventListener(type, () => { pinch = null; });
  }

  function draw() {
    if (!record) return;
    const width = plot.clientWidth;
    const height = plot.clientHeight;
    if (!width || !height) return;
    const { points = [], events = [], pressure = [], phases = null } = record;
    const { metric, showPressure, compareFR24, fr24, comparePlan, planProfile, boundaries, gapLimit } = options;
    const innerWidth = Math.max(40, width - padLeft - padRight);
    const top = 10;
    const bottomAxis = 18;
    plotGeom = { innerWidth, top, bottom: height - bottomAxis };

    const altitudeUnit = metric ? 1 : 1 / 0.3048;
    const speedUnit = metric ? 3.6 : 3600 / 1852;
    const offset = windowStart();
    const length = windowSpan();
    const pixels = innerWidth / (length || 1);
    const originX = padLeft - offset * pixels;
    windowRect.setAttribute("x", padLeft - 1);
    windowRect.setAttribute("width", innerWidth + 2);
    windowRect.setAttribute("height", height);
    resetButton.hidden = !range;
    slider.min = String(offset);
    slider.max = String(offset + length);
    // Keep the full-flight scale and break index independent of zoom. Reducing
    // the whole flight at detail resolution can create millions of SVG bytes.
    const seconds = 2 ** Math.floor(Math.log2((span || 1) / innerWidth));
    const detailSeconds = 2 ** Math.floor(Math.log2(1 / pixels));
    if (cache?.seconds !== seconds || cache.metric !== metric || cache.start !== start
        || points.length < cache.count || pressure.length < (cache.cabin?.count || 0)) {
      cache = { seconds, metric, start, count: 0, gaps: [] };
    }
    const timeFor = point => !bySample && Number.isFinite(point?.time) && point.time >= start
      ? point.time - start : null;
    function fixTime(point, index) {
      if (!(point?.segment > 0)) return null;
      return bySample ? index : timeFor(point);
    }
    const altitude = point => Number.isFinite(point?.altitudeM) && (point.verticalM == null || point.verticalM > 0)
      ? point.altitudeM * altitudeUnit : null;
    const groundSpeed = point => Number.isFinite(point?.speedMps) && point.speedMps >= 0 ? point.speedMps * speedUnit : null;
    const missing = (a, b) => startsSegment(a, b) || b.time - a.time > gapLimit;

    cache.msl = reduceCurve(points, seconds, fixTime, altitude, missing, cache.msl);
    cache.speed = reduceCurve(points, seconds, fixTime, groundSpeed, missing, cache.speed);
    cache.cabin = showPressure && pressure.length
      ? cabinAltitudeCurve(pressure, boundaries, seconds, timeFor, altitudeUnit, cache.cabin)
      : null;

    seriesBtns.alt.hidden = !cache.msl.dots.length;
    seriesBtns.spd.hidden = !cache.speed.dots.length;
    seriesBtns.cabin.hidden = !cache.cabin?.dots.length;
    const available = Object.keys(seriesBtns).filter(k => !seriesBtns[k].hidden);
    if (available.length && !available.some(k => visibleSeries[k])) {
      visibleSeries[available[0]] = true;
    }
    syncLabels();
    seriesBtns.alt.parentElement.hidden = available.length < 2;
    let msl = visibleSeries.alt ? cache.msl : null;
    let speed = visibleSeries.spd ? cache.speed : null;
    let cabin = visibleSeries.cabin ? cache.cabin : null;

    let other = null;
    let comparisonLabel = "";
    const reference = compareFR24 && fr24?.length ? fr24 : comparePlan && planProfile;
    if (span && reference?.length) {
      const isPlan = reference === planProfile;
      if (cache.reference?.samples !== reference || cache.reference.span !== span || cache.reference.isPlan !== isPlan) {
        cache.reference = referenceCurve(reference, span, seconds, altitudeUnit, bySample, isPlan);
      }
      if (cache.reference.overview.dots.length) {
        other = cache.reference.overview;
        comparisonLabel = isPlan ? t("log.profilePlan")
          : t(cache.reference.timed ? "log.profileElapsed" : "log.profileSamples");
      }
    } else {
      cache.reference = null;
    }

    const altitudeScale = niceScale(msl?.dots.length ? msl : null, other, false);
    const speedScale = speed?.dots.length ? niceScale(speed, null, true) : null;
    const cabinScale = cabin?.dots.length ? niceScale(cabin, null, false) : null;
    const hasCabinStrip = Boolean(cabinScale && (altitudeScale || speedScale));
    const main = Math.max(42, height - top - bottomAxis - (hasCabinStrip ? 50 : 0));
    const cabinTop = hasCabinStrip ? top + main + 18 : top;
    const cabinHeight = hasCabinStrip ? 32 : main;
    root.classList.toggle("has-pressure", hasCabinStrip);
    root.classList.toggle("is-empty", !altitudeScale && !speedScale && !cabinScale);

    const unit = metric ? "m" : "ft";
    legend("is-altitude", msl?.dots.length && `MSL · ${unit}`);
    legend("is-speed", speedScale && `${t("map.telemetry.gs")} · ${metric ? "km/h" : "kt"}`);
    legend("is-comparison", other && (!msl?.dots.length ? `${comparisonLabel} · ${unit}` : comparisonLabel));
    legend("is-pressure", cabinScale && `${t("log.cabinAltShort")} · ${unit}`);

    empty.hidden = Boolean(altitudeScale || speedScale || cabinScale);
    empty.textContent = t("query.profileNoData");
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    axes.replaceChildren();

    axis(altitudeScale, msl?.dots.length ? "is-altitude" : "is-comparison", padLeft - 5, "end", top, main, true);
    axis(speedScale, "is-speed", padLeft + innerWidth + 5, "start", top, main, false);
    axis(cabinScale, "is-pressure", padLeft - 5, "end", cabinTop, cabinHeight, true);
    let cabinBand = "";
    if (cabinScale) {
      if (hasCabinStrip) label(padLeft, cabinTop - 5, "start", "CABIN", "is-cabin-label");
      const cabinY = feet => {
        const value = feet * (metric ? 0.3048 : 1);
        const ratio = (cabinScale.high - value) / (cabinScale.high - cabinScale.low);
        return cabinTop + cabinHeight * Math.min(1, Math.max(0, ratio));
      };
      const upper = cabinY(8000), lower = cabinY(6000);
      if (lower > upper) cabinBand = `M${padLeft} ${upper}h${innerWidth}V${lower}H${padLeft}Z`;
    }
    setPath("flight-log-cabin-range", cabinBand);

    let grid = `M${padLeft} ${top}h${innerWidth}M${padLeft} ${top + main / 2}h${innerWidth}M${padLeft} ${top + main}h${innerWidth}`;
    if (hasCabinStrip) {
      grid += `M${padLeft} ${cabinTop}h${innerWidth}M${padLeft} ${cabinTop + cabinHeight}h${innerWidth}`;
    }
    const intervals = Math.max(1, Math.min(5, Math.floor(innerWidth / 68), bySample ? Math.floor(length) : Infinity));
    for (let i = 0; i <= intervals; i++) {
      const ratio = i / intervals;
      const x = padLeft + innerWidth * ratio;
      grid += `M${x.toFixed(1)} ${top}V${height - bottomAxis}`;
      const elapsed = offset + length * ratio;
      const tick = bySample ? `#${1 + Math.round(elapsed)}` : elapsedLabel(elapsed, length > 0 && length < 10);
      if (span || !i) label(x, height - 4, "middle", tick);
    }
    setPath("flight-log-grid", grid);
    if (range) {
      const from = start + offset, to = from + length;
      const bounds = windowBounds(points, from, to, bySample);
      if (other) other = cache.reference.windowed(offset, offset + length, detailSeconds);
      if (msl) msl = reduceCurve(points, detailSeconds, fixTime, altitude, missing, null, bounds);
      if (speed) speed = reduceCurve(points, detailSeconds, fixTime, groundSpeed, missing, null, bounds);
      if (cabinScale) {
        const pressureBounds = windowBounds(pressure, from, to);
        cabin = cabinAltitudeCurve(pressure, boundaries, detailSeconds, timeFor, altitudeUnit, null, pressureBounds);
      }
    }
    setPath("is-altitude-fill", msl && altitudeScale ? areaFillPath(msl, altitudeScale, pixels, originX, top, main) : "");
    setPath("is-altitude", msl && altitudeScale ? curvePath(msl, altitudeScale, pixels, originX, top, main) : "");
    setPath("is-speed", speed && speedScale ? curvePath(speed, speedScale, pixels, originX, top, main) : "");
    setPath("is-comparison", other && altitudeScale ? curvePath(other, altitudeScale, pixels, originX, top, main) : "");
    setPath("is-pressure", cabin && cabinScale ? curvePath(cabin, cabinScale, pixels, originX, cabinTop, cabinHeight) : "");

    for (let i = cache.count; !bySample && i < points.length; i++) {
      const point = points[i];
      if (!Number.isFinite(fixTime(point))) continue;
      const previous = cache.last;
      if (previous && (cache.index !== i - 1 || missing(previous, point)) && point.time > previous.time) {
        cache.gaps.push([timeFor(previous), timeFor(point)]);
      }
      cache.last = point;
      cache.index = i;
    }
    cache.count = points.length;

    // Position breaks do not imply missing cabin pressure. Label wide breaks
    // without drawing a connecting line or confusing a pause with signal loss.
    let gaps = "";
    const positionGaps = msl?.dots.length || speedScale ? cache.gaps : [];
    let boundary = 0;
    for (const [a, b] of positionGaps) {
      if (b < offset || a > offset + length) continue;
      const x1 = originX + a * pixels;
      const x2 = originX + b * pixels;
      // Keep the gap readable without painting a solid rectangle over the
      // profile. Two slim guides preserve the exact interval while leaving
      // the curves, grid and cabin strip visually open.
      gaps += `M${x1.toFixed(1)} ${top}V${(top + main).toFixed(1)}M${x2.toFixed(1)} ${top}V${(top + main).toFixed(1)}`;
      if (x2 - x1 >= 32 && !other) {
        while (boundaries[boundary]?.time < start + a) boundary++;
        const event = boundaries[boundary];
        const paused = event?.kind === "pause" && event.time < start + b;
        const text = t(paused ? "log.event.pause" : "log.profileBreak");
        const left = Math.max(padLeft, x1), right = Math.min(padLeft + innerWidth, x2);
        if (right - left >= (text.length <= 2 ? 32 : 56)) {
          label((left + right) / 2, top + 15, "middle", text, "is-gap-label");
        }
      }
    }
    setPath("flight-log-gaps", gaps);

    // Phase markers (TOC / TOD diamonds)
    let phaseDiamonds = "";
    if (!bySample && phases && msl?.dots.length && altitudeScale) {
      const denom = altitudeScale.high - altitudeScale.low || 1;
      const pointNear = targetTime => {
        if (!Number.isFinite(targetTime) || !points.length) return null;
        const index = timeBound(points, targetTime, false);
        return points[index] ?? points[index - 1] ?? null;
      };
      for (const targetTime of [phases.tocTime ?? phases.toc?.time, phases.todTime ?? phases.tod?.time]) {
        const node = pointNear(targetTime);
        if (!node || !Number.isFinite(node.time) || !Number.isFinite(node.altitudeM)) continue;
        const phaseTime = node.time - start;
        if (phaseTime < offset || phaseTime > offset + length) continue;
        const px = originX + phaseTime * pixels;
        const py = top + main * (altitudeScale.high - node.altitudeM * altitudeUnit) / denom;
        phaseDiamonds += `M${px.toFixed(1)} ${(py - 4).toFixed(1)}l4 4l-4 4l-4-4Z`;
      }
    }
    setPath("flight-log-phases", phaseDiamonds);

    let marks = "";
    for (const event of events) {
      const time = bySample ? event.sampleIndex : timeFor(event);
      if (event.kind === "mark" && Number.isFinite(time) && time >= offset && time <= offset + length) {
        const mx = originX + time * pixels;
        marks += `M${mx.toFixed(1)} ${top + 6}l-3.5 -6h7Z`;
      }
    }
    setPath("flight-log-marks", marks);
  }

  // The cursor has no sample interpolation. In a gap it is still possible to
  // inspect a time (and a time-only mark) without drawing a fictional value.
  function cursor(time) {
    if (!Number.isFinite(time)) {
      line.style.display = "none";
      slider.value = "0";
      slider.removeAttribute("aria-valuetext");
      selected = null;
      return;
    }
    selected = Math.max(start, Math.min(start + span, bySample ? Math.round(time) : time));
    const offset = selected - start;
    const x = padLeft + plotGeom.innerWidth * ((offset - windowStart()) / (windowSpan() || 1));
    line.style.display = offset < windowStart() || offset > windowStart() + windowSpan() ? "none" : "";
    line.setAttribute("x1", x.toFixed(2));
    line.setAttribute("x2", x.toFixed(2));
    line.setAttribute("y1", String(plotGeom.top));
    line.setAttribute("y2", String(plotGeom.bottom));
    slider.value = String(offset);
    const date = new Date((bySample ? record.points[selected]?.time : selected) * 1000);
    slider.setAttribute("aria-valuetext", bySample ? "#" + (selected + 1)
      : Number.isFinite(date.getTime()) ? date.toISOString() : elapsedLabel(offset));
  }

  function seek(time) {
    if (!record || !record.points.length) return;
    endPreview();
    cursor(time);
    onTime(selected);
  }

  function scrub(event) {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const scale = plot.clientWidth / rect.width;
    const time = start + windowStart() + ratioAt(event.clientX) * windowSpan();
    if (!bySample && event.type !== "pointermove" && (event.clientY - rect.top) * scale < 20) {
      let nearest = null;
      let radius = windowSpan() * 8 / Math.max(1, plotGeom.innerWidth);
      for (const mark of record.events || []) {
        const distance = Math.abs(time - mark.time);
        if (mark.kind === "mark" && distance < radius) {
          nearest = mark;
          radius = distance;
        }
      }
      if (nearest) return seek(nearest.time);
    }
    seek(time);
  }

  function cancelGesture() {
    clearTimeout(pointer?.timer);
    window.removeEventListener("pointerup", releasePointer);
    window.removeEventListener("pointercancel", releasePointer);
    pointer = null;
  }
  plot.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary || !record?.points.length || pinch != null) return;
    cancelGesture();
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, seeking: event.pointerType !== "touch" };
    plot.setPointerCapture(pointer.id);
    if (pointer.seeking) return scrub(event);
    // Allow the drawer to scroll before treating a stationary press as a seek.
    pointer.timer = setTimeout(() => {
      pointer.seeking = true;
      scrub(event);
    }, 320);
  });
  plot.addEventListener("pointermove", event => {
    if (!pointer && event.pointerType === "mouse" && !event.buttons && onPreview && record && span) {
      const ratio = ratioAt(event.clientX);
      const value = onPreview(start + windowStart() + ratio * windowSpan());
      if (!value) { endPreview(); return; }
      const x = padLeft + ratio * plotGeom.innerWidth;
      preview = true;
      previewLine.style.display = "block";
      previewLine.setAttribute("x1", x);
      previewLine.setAttribute("x2", x);
      previewLine.setAttribute("y1", plotGeom.top);
      previewLine.setAttribute("y2", plotGeom.bottom);
      readoutEl.textContent = value;
      return;
    }
    if (pointer?.id !== event.pointerId || pointer.slider) return;
    if (!pointer.seeking) {
      const dx = Math.abs(event.clientX - pointer.x);
      const dy = Math.abs(event.clientY - pointer.y);
      if (Math.max(dx, dy) < 5) return;
      if (dy >= dx) return cancelGesture();
      clearTimeout(pointer.timer);
      pointer.seeking = true;
    }
    scrub(event);
  });
  plot.addEventListener("pointerleave", endPreview);
  plot.addEventListener("pointerup", event => {
    if (pointer?.id === event.pointerId && !pointer.seeking && Math.abs(event.clientY - pointer.y) < 5) scrub(event);
  });
  function releasePointer(event) {
    if (pointer?.id === event.pointerId) cancelGesture();
  }
  slider.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary) return;
    cancelGesture();
    pointer = { id: event.pointerId, slider: true, seeking: true };
    window.addEventListener("pointerup", releasePointer);
    window.addEventListener("pointercancel", releasePointer);
  });
  for (const type of ["lostpointercapture", "pointerup", "pointercancel"]) {
    root.addEventListener(type, releasePointer);
  }
  slider.addEventListener("input", () => seek(start + slider.valueAsNumber));
  slider.addEventListener("change", () => {
    if (pointer?.slider) cancelGesture();
  });
  slider.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
    const step = event.shiftKey ? Math.max(60, windowSpan() / 20) : Math.max(1, windowSpan() / 100);
    const target = (selected ?? start + windowStart()) + direction * step;
    seek(start + windowStart() + Math.min(windowSpan(), Math.max(0, target - start - windowStart())));
  });

  const observer = new ResizeObserver(() => {
    draw();
    if (selected != null) cursor(selected);
  });

  function clear() {
    cancelGesture();
    cancelAnimationFrame(zoomFrame);
    zoomFrame = 0;
    range = pinch = null;
    endPreview();
    observer.disconnect();
    root.remove();
    record = options = signature = selected = cache = null;
    for (const node of svg.querySelectorAll("path")) node.removeAttribute("d");
    axes.replaceChildren();
    setReadout("—");
  }

  function render(next, config = {}) {
    if (!next) return clear();
    const { summary, points = [], pressure = [], events = [] } = next;
    const untimed = points[0]?.quality === "untimed";
    const nextBySample = Boolean(untimed || summary.discontinuousTime);
    const newTimeline = !record || summary.id !== record.summary.id || bySample !== nextBySample;
    const replacement = newTimeline || options.revision !== config.revision;
    if (newTimeline) { cancelGesture(); range = null; endPreview(); }
    if (replacement) cache = null;
    record = next;
    options = { ...config };
    bySample = nextBySample;
    start = bySample ? 0 : summary.started;
    span = bySample ? Math.max(0, points.length - 1) : wallTimeEnd(record) - start;
    if (range && range.from + range.length > span) range = null;
    slider.hidden = !span;
    slider.disabled = !span;
    slider.setAttribute("aria-label", t("query.profileSlider"));
    if (!root.parentNode) {
      host.append(root);
      observer.observe(plot);
    }
    const nextSignature = [
      bySample, start, span, points.length, pressure.length, events.length,
      config.metric, config.showPressure,
      config.compareFR24 && config.fr24, config.fr24?.length,
      config.comparePlan && config.planProfile, config.planProfile?.length,
      document.documentElement.dataset.language, document.documentElement.dataset.theme,
    ];
    if (replacement || !signature || nextSignature.some((value, index) => value !== signature[index])) draw();
    signature = nextSignature;
    // A late fix can rebuild this flight's journal without changing its time
    // axis. Invalidate the paths, not the time being inspected by the user.
    const held = pointer?.seeking;
    if (held) cursor(selected);
    else if (config.live) cursor(start + span);
    else cursor(replacement ? null : selected);
    return held ? selected : null;
  }

  return { render, cursor, setReadout, cancelGesture, clear, resetZoom };
}
