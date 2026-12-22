// Standard ISA barometric altitude from cabin pressure in hPa.
// Kept strictly isolated from GNSS MSL/HAE altitude.
export function isaCabinAltitudeMeters(hPa) {
  if (!Number.isFinite(hPa) || hPa <= 100 || hPa >= 1200) return null;
  return 44330.77 * (1 - Math.pow(hPa / 1013.25, 0.1902632));
}

// Columns cover at most one pixel. Keep the first, last and both extrema in
// time order, flushing *before* a break, even inside the same column. When
// samples arrive only the final, still-open column needs to be revisited.
function reduceCurve(samples, secondsPerColumn, timeFor, valueFor, startsRun, prior) {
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

  for (let i = curve.next; i < samples.length; i++) {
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

function niceScale(curve, other, zeroBased = false) {
  let rawLow = Math.min(curve?.low ?? Infinity, other?.low ?? Infinity);
  let rawHigh = Math.max(curve?.high ?? -Infinity, other?.high ?? -Infinity);
  if (!Number.isFinite(rawLow) || !Number.isFinite(rawHigh)) return null;
  if (zeroBased) rawLow = 0;
  let range = rawHigh - rawLow;
  if (range <= 0) {
    const pad = Math.max(1, Math.abs(rawHigh) * 0.1 || 100);
    rawLow = zeroBased ? 0 : rawLow - pad;
    rawHigh += pad;
    range = rawHigh - rawLow;
  }
  const roughStep = range / 2;
  const pow = 10 ** Math.floor(Math.log10(roughStep));
  const norm = roughStep / pow;
  const step = (norm <= 1.2 ? 1 : norm <= 2.5 ? 2 : norm <= 5 ? 5 : 10) * pow;
  const low = zeroBased ? 0 : Math.floor(rawLow / step) * step;
  const high = Math.ceil(rawHigh / step) * step;
  return { low, high: high <= low ? low + step : high };
}

function formatAxisTick(value, isAltitude = false) {
  const rounded = Math.round(value);
  if (isAltitude && Math.abs(rounded) >= 10000) {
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

// FR24 has no recorder segment IDs. Respect the feed's own cadence instead
// of applying the recorder's sampling interval to a sparse comparison.
// Use the same breaks on both surfaces; never sort across a discontinuity.
export function comparisonTimeline(samples) {
  const hasTime = point => Number.isFinite(point?.time);
  const first = samples.find(hasTime)?.time;
  const last = samples.findLast(hasTime)?.time;
  const points = last < first ? samples.slice().reverse() : samples;
  const intervals = [];
  const stride = Math.max(1, Math.floor(points.length / 256));
  for (let i = 1; i < points.length; i += stride) {
    if (!hasTime(points[i]) || !hasTime(points[i - 1])) continue;
    const interval = points[i].time - points[i - 1].time;
    if (interval > 0) intervals.push(interval);
  }
  intervals.sort((a, b) => a - b);
  const typical = intervals[Math.floor((intervals.length - 1) / 2)] ?? Infinity;
  const limit = Math.max(15, typical * 4);
  const timed = first !== last || intervals.length > 0;
  function startsRun(a, b) {
    return startsSegment(a, b) || (timed && (!hasTime(a) || !hasTime(b) || b.time - a.time > limit));
  }
  return { points, timed, first: Math.min(first, last), startsRun };
}

function cabinAltitudeCurve(samples, events, secondsPerColumn, timeFor, altitudeUnit, prior) {
  const boundaries = events.filter(e => e.kind === "pause" || e.kind === "resume")
    .map(e => e.time).sort((a, b) => a - b);
  let next = 0;
  // Cabin pressure has its own clock. A lost position doesn't invalidate it.
  return reduceCurve(samples, secondsPerColumn, timeFor, sample => {
    const meters = isaCabinAltitudeMeters(sample?.hPa);
    return meters == null ? null : meters * altitudeUnit;
  }, (a, b) => {
    while (boundaries[next] <= a.time) next++;
    return boundaries[next] <= b.time || b.time < a.time || b.time - a.time > 15;
  }, prior);
}

function comparisonCurve(samples, span, secondsPerColumn, altitude, untimed) {
  if (!samples?.length || !span) return null;
  const timeline = comparisonTimeline(samples);
  const { points, first, startsRun } = timeline;
  const timed = timeline.timed && !untimed;
  function timeFor(point, i) {
    if (!timed) return span * i / Math.max(1, samples.length - 1);
    if (!Number.isFinite(point?.time)) return null;
    const elapsed = point.time - first;
    return elapsed >= 0 && elapsed <= span ? elapsed : null;
  }
  const curve = reduceCurve(points, secondsPerColumn, timeFor, altitude, startsRun);
  return curve.dots.length ? { ...curve, timed } : null;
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

function planProfileCurve(planSamples, span, secondsPerColumn, altitudeUnit) {
  if (!planSamples?.length || !span) return null;
  const axis = profileAxis(planSamples);
  const timeFor = (sample, i) => span * axis(sample, i);
  const valueFor = sample => Number.isFinite(sample?.altitudeFt)
    ? sample.altitudeFt * 0.3048 * altitudeUnit : null;
  const curve = reduceCurve(planSamples, secondsPerColumn, timeFor, valueFor, () => false);
  return curve.dots.length ? { ...curve, timed: true, isPlan: true } : null;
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

export function createLogProfile({ host, t, onTime }) {
  const root = document.createElement("div");
  root.className = "flight-log-profile";
  root.innerHTML = `
    <div class="flight-log-profile-head">
      <div>
        <strong class="flight-log-profile-title"></strong>
        <span class="flight-log-profile-readout">—</span>
      </div>
      <div class="flight-log-series-toggles">
        <button type="button" class="flight-log-series-btn active" data-series="alt"></button>
        <button type="button" class="flight-log-series-btn active" data-series="spd"></button>
        <button type="button" class="flight-log-series-btn active" data-series="cabin" hidden></button>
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
        </defs>
        <path class="flight-log-gaps"/>
        <path class="flight-log-trim-shade"/>
        <path class="flight-log-grid"/>
        <g class="flight-log-axes"></g>
        <path class="is-altitude-fill"/>
        <path class="is-comparison"/>
        <path class="is-speed"/>
        <path class="is-altitude"/>
        <path class="is-pressure"/>
        <path class="flight-log-phases"/>
        <path class="flight-log-marks"/>
        <line class="flight-log-cursor" y1="0" y2="100%"/>
      </svg>
      <div class="flight-log-empty"></div>
    </div>
    <input type="range" dir="ltr" min="0" step="any">
  `;
  const titleEl = root.querySelector(".flight-log-profile-title");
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
  let start = 0, span = 0, selected = null, untimed = false, bySample = false;
  let plotGeom = { left: 42, innerWidth: 100, top: 10, bottom: 100 };

  function syncLabels() {
    titleEl.textContent = t("log.profile");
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
      visibleSeries[key] = !visibleSeries[key];
      if (!visibleSeries.alt && !visibleSeries.spd && !visibleSeries.cabin) {
        visibleSeries[key] = true;
        return;
      }
      syncLabels();
      if (record) {
        root.classList.toggle("has-pressure", Boolean(visibleSeries.cabin && options?.showPressure && record.pressure?.length));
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
    label(x, y + 7, anchor, formatAxisTick(scale.high, isAlt), name);
    if (height >= 64) label(x, y + height / 2 + 3, anchor, formatAxisTick(mid, isAlt), name);
    label(x, y + height, anchor, formatAxisTick(scale.low, isAlt), name);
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

  function setReadout(text) {
    readoutEl.textContent = text || "—";
  }

  function draw() {
    if (!record) return;
    const width = plot.clientWidth;
    const height = plot.clientHeight;
    if (!width || !height) return;
    syncLabels();

    const { points = [], events = [], pressure = [], phases = null } = record;
    const { metric, showPressure, compareFR24, fr24, comparePlan, planProfile, trimWindow } = options;
    const hasCabinStrip = Boolean(visibleSeries.cabin && showPressure && pressure.length);
    seriesBtns.cabin.hidden = !pressure.length;

    const padLeft = 42;
    const padRight = visibleSeries.spd ? 38 : 10;
    const innerWidth = Math.max(40, width - padLeft - padRight);
    const top = 10;
    const bottomAxis = 18;
    const cabinStrip = hasCabinStrip ? 46 : 0;
    const main = Math.max(48, height - top - bottomAxis - cabinStrip);
    plotGeom = { left: padLeft, innerWidth, top, bottom: height - bottomAxis };

    const altitudeUnit = metric ? 1 : 1 / 0.3048;
    const speedUnit = metric ? 3.6 : 3600 / 1852;
    const pixels = innerWidth / (span || 1);
    const seconds = 2 ** Math.floor(Math.log2(1 / pixels));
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
    // Live recordings strictly break on >15s gaps; imported tracks honor their own
    // typical sampling cadence (up to 300s within an explicit <trkseg>) so regular
    // 60-120s flight tracks render smoothly while genuine dropouts still break & shade.
    const gapLimit = bySample ? 15 : importedGapLimit(points);
    const missing = (a, b) => startsSegment(a, b) || b.time - a.time > gapLimit;

    cache.msl = reduceCurve(points, seconds, fixTime, altitude, missing, cache.msl);
    cache.speed = reduceCurve(points, seconds, fixTime, groundSpeed, missing, cache.speed);
    cache.cabin = hasCabinStrip
      ? cabinAltitudeCurve(pressure, events, seconds, timeFor, altitudeUnit, cache.cabin)
      : null;

    const msl = visibleSeries.alt ? cache.msl : null;
    const speed = visibleSeries.spd ? cache.speed : null;
    const cabin = hasCabinStrip ? cache.cabin : null;

    let other = null;
    let comparisonLabel = "";
    if (compareFR24 && fr24?.length) {
      other = comparisonCurve(fr24, span, seconds, altitude, bySample);
      if (other) comparisonLabel = t(other.timed ? "log.profileElapsed" : "log.profileSamples");
    } else if (comparePlan && planProfile?.length) {
      other = planProfileCurve(planProfile, span, seconds, altitudeUnit);
      if (other) comparisonLabel = t("log.profilePlan");
    }

    const altitudeScale = niceScale(msl?.dots.length ? msl : null, other, false);
    const speedScale = speed?.dots.length ? niceScale(speed, null, true) : null;
    const cabinScale = cabin?.dots.length ? niceScale(cabin, null, false) : null;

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
    if (cabinScale) {
      axis(cabinScale, "is-pressure", padLeft - 5, "end", top + main + 14, 30, true);
    }

    let grid = `M${padLeft} ${top}h${innerWidth}M${padLeft} ${top + main / 2}h${innerWidth}M${padLeft} ${top + main}h${innerWidth}`;
    if (cabinScale) {
      grid += `M${padLeft} ${top + main + 14}h${innerWidth}M${padLeft} ${top + main + 44}h${innerWidth}`;
    }
    const intervals = Math.max(1, Math.min(5, Math.floor(innerWidth / 68), bySample ? span : Infinity));
    for (let i = 0; i <= intervals; i++) {
      const ratio = i / intervals;
      const x = padLeft + innerWidth * ratio;
      grid += `M${x.toFixed(1)} ${top}V${height - bottomAxis}`;
      const tick = bySample ? `#${1 + Math.round(span * ratio)}` : elapsedLabel(span * ratio, span > 0 && span < intervals);
      const anchor = i === 0 ? "start" : i === intervals ? "end" : "middle";
      if (span || !i) label(x, height - 4, anchor, tick);
    }
    setPath("flight-log-grid", grid);
    setPath("is-altitude-fill", msl && altitudeScale ? areaFillPath(msl, altitudeScale, pixels, padLeft, top, main) : "");
    setPath("is-altitude", msl && altitudeScale ? curvePath(msl, altitudeScale, pixels, padLeft, top, main) : "");
    setPath("is-speed", speed && speedScale ? curvePath(speed, speedScale, pixels, padLeft, top, main) : "");
    setPath("is-comparison", other && altitudeScale ? curvePath(other, altitudeScale, pixels, padLeft, top, main) : "");
    setPath("is-pressure", cabin && cabinScale ? curvePath(cabin, cabinScale, pixels, padLeft, top + main + 14, 30) : "");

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

    let gaps = "";
    for (const [a, b] of cache.gaps) {
      const x1 = padLeft + a * pixels;
      const x2 = padLeft + b * pixels;
      gaps += `M${x1.toFixed(1)} ${top}H${x2.toFixed(1)}v${main}H${x1.toFixed(1)}Z`;
    }
    setPath("flight-log-gaps", gaps);

    // Live export trim shading
    let shade = "";
    if (!bySample && trimWindow && span > 0) {
      const sOff = Math.max(0, Math.min(span, trimWindow.start - start));
      const eOff = Math.max(0, Math.min(span, trimWindow.end - start));
      if (sOff > 0) {
        shade += `M${padLeft} ${top}H${(padLeft + sOff * pixels).toFixed(1)}v${main}H${padLeft}Z`;
      }
      if (eOff < span) {
        const xEnd = padLeft + eOff * pixels;
        shade += `M${xEnd.toFixed(1)} ${top}H${padLeft + innerWidth}v${main}H${xEnd.toFixed(1)}Z`;
      }
    }
    setPath("flight-log-trim-shade", shade);

    // Phase markers (TOC / TOD diamonds)
    let phaseDiamonds = "";
    if (!bySample && phases && altitudeScale) {
      const denom = altitudeScale.high - altitudeScale.low || 1;
      const pointNear = targetTime => {
        if (!Number.isFinite(targetTime) || !points.length) return null;
        let lo = 0, hi = points.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (points[mid].time < targetTime) lo = mid + 1;
          else hi = mid;
        }
        return points[lo] || points[lo - 1] || null;
      };
      for (const targetTime of [phases.tocTime ?? phases.toc?.time, phases.todTime ?? phases.tod?.time]) {
        const node = pointNear(targetTime);
        if (!node || !Number.isFinite(node.time) || !Number.isFinite(node.altitudeM)) continue;
        const offset = node.time - start;
        if (offset < 0 || offset > span) continue;
        const px = padLeft + offset * pixels;
        const py = top + main * (altitudeScale.high - node.altitudeM * altitudeUnit) / denom;
        phaseDiamonds += `M${px.toFixed(1)} ${(py - 4).toFixed(1)}l4 4l-4 4l-4-4Z`;
      }
    }
    setPath("flight-log-phases", phaseDiamonds);

    let marks = "";
    for (const event of events) {
      if (event.kind === "mark" && Number.isFinite(timeFor(event))) {
        const mx = padLeft + timeFor(event) * pixels;
        marks += `M${mx.toFixed(1)} ${top + 6}l-3.5 -6h7Z`;
      }
    }
    setPath("flight-log-marks", marks);
  }

  // The cursor has no sample interpolation. In a gap it is still possible to
  // inspect a time (and a time-only mark) without drawing a fictional value.
  function cursor(time) {
    if (untimed || !Number.isFinite(time)) {
      line.style.display = "none";
      slider.removeAttribute("aria-valuetext");
      selected = null;
      return;
    }
    selected = Math.max(start, Math.min(start + span, bySample ? Math.round(time) : time));
    const offset = selected - start;
    const x = plotGeom.left + plotGeom.innerWidth * (offset / (span || 1));
    line.style.display = "";
    line.setAttribute("x1", x.toFixed(2));
    line.setAttribute("x2", x.toFixed(2));
    line.setAttribute("y1", String(plotGeom.top));
    line.setAttribute("y2", String(plotGeom.bottom));
    slider.value = String(offset);
    const date = new Date((bySample ? record.points[selected]?.time : selected) * 1000);
    slider.setAttribute("aria-valuetext", Number.isFinite(date.getTime()) ? date.toISOString() : elapsedLabel(offset));
  }

  function seek(time) {
    if (!record || !span || untimed) return;
    cursor(time);
    onTime(selected);
  }

  function scrub(event) {
    if (event.pointerId !== pointer) return;
    const rect = plot.getBoundingClientRect();
    if (!rect.width) return;
    const scale = plot.clientWidth / rect.width;
    const relX = (event.clientX - rect.left) * scale - plotGeom.left;
    const ratio = Math.max(0, Math.min(1, relX / Math.max(1, plotGeom.innerWidth)));
    const time = start + ratio * span;
    if (!bySample && event.type === "pointerdown" && (event.clientY - rect.top) * scale < 20) {
      let nearest = null;
      let radius = span * 8 / Math.max(1, plotGeom.innerWidth);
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

  plot.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary || !span || untimed) return;
    pointer = event.pointerId;
    plot.setPointerCapture(pointer);
    scrub(event);
  });
  plot.addEventListener("pointermove", scrub);
  plot.addEventListener("lostpointercapture", () => { pointer = null; });
  slider.addEventListener("input", () => seek(start + slider.valueAsNumber));
  slider.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const direction = event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 1;
    const step = event.shiftKey ? 60 : bySample ? 1 : Math.min(span / 10, 1);
    seek((selected ?? start) + direction * step);
  });

  const observer = new ResizeObserver(() => {
    draw();
    if (selected != null) cursor(selected);
  });

  function clear() {
    observer.disconnect();
    root.remove();
    record = options = signature = selected = pointer = cache = null;
    for (const node of svg.querySelectorAll("path")) node.removeAttribute("d");
    axes.replaceChildren();
    setReadout("—");
  }

  function render(next, config = {}) {
    if (!next) return clear();
    const { summary, points = [], pressure = [], events = [] } = next;
    const replacement = !record || summary.id !== record.summary.id || options.revision !== config.revision;
    record = next;
    options = { ...config };
    if (replacement) cache = null;
    const wasBySample = bySample;
    untimed = points[0]?.quality === "untimed";
    bySample = Boolean(untimed || summary.discontinuousTime);
    if (bySample !== wasBySample) cache = null;
    start = bySample ? 0 : summary.started;
    span = bySample ? Math.max(0, points.length - 1) : wallTimeEnd(record) - start;
    root.classList.toggle("is-untimed", untimed);
    slider.hidden = untimed;
    slider.max = String(span);
    slider.disabled = !span || untimed;
    slider.setAttribute("aria-label", t("query.profileSlider"));
    if (!root.parentNode) {
      host.append(root);
      observer.observe(plot);
    }
    const hasCabin = Boolean(visibleSeries.cabin && config.showPressure && pressure.length);
    root.classList.toggle("has-pressure", hasCabin);
    const trimKey = config.trimWindow ? `${config.trimWindow.start}:${config.trimWindow.end}` : "";
    const nextSignature = [
      bySample, start, span, points.length, pressure.length, events.length,
      config.metric, hasCabin,
      config.compareFR24 && config.fr24, config.fr24?.length,
      config.comparePlan && config.planProfile, config.planProfile?.length,
      trimKey, document.documentElement.dataset.language, document.documentElement.dataset.theme,
    ];
    if (replacement || !signature || nextSignature.some((value, index) => value !== signature[index])) draw();
    signature = nextSignature;
    if (config.live && pointer == null) cursor(start + span);
    else if (replacement) cursor(null);
    else cursor(selected);
  }

  return { render, cursor, setReadout, clear };
}
