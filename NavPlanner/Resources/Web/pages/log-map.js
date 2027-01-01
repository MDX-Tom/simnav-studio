import { comparisonTimeline, elapsedLabel, startsSegment, wallTimeEnd } from "./log-profile.js";
import { popupInsets } from "../map/camera.js";

// The recorder owns segmentation. Unwrapping chooses a display world, never
// whether to connect two fixes. Keep the original samples (and raw data) intact.
const chunkSize = 512;
const padding = 80;
const bucketCount = 6;

const PALETTES = {
  night: {
    altitude: ["#2ca69a", "#3888c4", "#5674cc", "#7d6bc9", "#a368a8", "#bf6978"],
    speed: ["#64748b", "#2ca69a", "#3a8fc4", "#c49645", "#c87b4b", "#c46272"],
    quality: ["#2ca69a", "#c99642", "#c46272", "#64748b", "#64748b", "#64748b"],
  },
  day: {
    altitude: ["#0d8578", "#0284c7", "#2563eb", "#6346c9", "#9b349c", "#be2448"],
    speed: ["#64748b", "#0d8578", "#0284c7", "#c47d10", "#d45a16", "#be2448"],
    quality: ["#0d8578", "#c47d10", "#be2448", "#64748b", "#64748b", "#64748b"],
  },
};

const limits = {
  altitude: [5000, 15000, 25000, 33000, 39000],
  speed: [40, 140, 260, 380, 470],
};

export function trackLegend(mode, metric, dark, t) {
  const colors = PALETTES[dark ? "night" : "day"][mode];
  if (!colors) return null;
  if (mode === "quality") {
    return { colors: colors.slice(0, 3), labels: ["legendGood", "legendWeak", "legendMissing"].map(key => t("log." + key)) };
  }
  const altitude = mode === "altitude";
  const factor = metric ? (altitude ? 0.3048 : 1.852) : 1;
  const unit = altitude ? (metric ? "m" : "ft") : (metric ? "km/h" : "kt");
  const values = limits[mode].map(value => Math.round(value * factor).toLocaleString("en-US"));
  return { colors, labels: ["< " + values[0], unit, "≥ " + values.at(-1)], thresholds: values };
}

function near(lon, reference) {
  return lon + 360 * Math.round((reference - lon) / 360);
}

function hasPosition(point) {
  return Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90 && Number.isFinite(point.lon);
}

function hasRecordedPosition(point) {
  return hasPosition(point) && Math.abs(point.lon) <= 180;
}

function isFix(point) {
  return hasRecordedPosition(point) && point.segment > 0 && Number.isFinite(point.time);
}

function pinReadout(point) {
  if (point.quality === "untimed") return `${point.lat.toFixed(5)}°, ${point.lon.toFixed(5)}°`;
  const { time } = point;
  const date = new Date(time * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString().replace("T", " ").replace(".000Z", "Z") : "";
}

function bucketForSample(sample, mode) {
  if (!sample) return 0;
  if (mode === "altitude" || mode === "speed") {
    const value = mode === "altitude" ? sample.altitudeM : sample.speedMps;
    if (!Number.isFinite(value) || (mode === "speed" && value < 0)) return -3;
    const scaled = mode === "altitude" ? value / 0.3048 : value * 3600 / 1852;
    const bucket = limits[mode].findIndex(limit => scaled < limit);
    return bucket < 0 ? limits[mode].length : bucket;
  }
  if (mode === "quality") {
    if (sample.quality === "weak" || (Number.isFinite(sample.horizontalM) && sample.horizontalM > 35)) return 1;
    if (!Number.isFinite(sample.altitudeM)) return 2;
    return 0;
  }
  return 0;
}

function distToSegmentSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

export function createLogMap({ map, L, fit, isDark, t, planeMarkup }) {
  const linePane = map.getPane("flightLogPane") || map.createPane("flightLogPane");
  const pinPane = map.getPane("flightLogPinPane") || map.createPane("flightLogPinPane");
  linePane.classList.add("flight-log-pane");
  pinPane.classList.add("flight-log-pane");
  linePane.style.zIndex = 650;
  pinPane.style.zIndex = 670;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "flight-log-lines leaflet-zoom-animated");
  svg.setAttribute("aria-hidden", "true");
  linePane.append(svg);

  function createPath(className) {
    const node = document.createElementNS(svg.namespaceURI, "path");
    node.setAttribute("class", className);
    svg.append(node);
    return node;
  }

  const footprintHalo = createPath("flight-log-footprint-halo");
  const footprintPath = createPath("flight-log-footprint");
  const footprintSelectedPath = createPath("flight-log-footprint is-selected");
  const isolatedPath = createPath("flight-log-isolated");
  const isolatedSelected = createPath("flight-log-isolated is-selected");
  const planPath = createPath("flight-log-plan");
  const fr24Path = createPath("flight-log-fr24");
  const trimmedPath = createPath("flight-log-trimmed");
  const missingPath = createPath("flight-log-missing");
  const baseHalo = createPath("flight-log-halo");
  const tailHalo = createPath("flight-log-halo");
  const basePath = createPath("flight-log-track");
  const tailPath = createPath("flight-log-track");
  const bucketPaths = Array.from({ length: bucketCount }, () => createPath("flight-log-bucket"));

  const world = map.getPixelWorldBounds(0).getSize().x;
  const pins = new Map();
  const planes = new Map();

  let revision, record, frame, track, plan, comparison, selected, dark, language, endStyle;
  let eventCount = 0;
  let eventSnapshot = null;
  let metric = false;
  let colorMode = "teal";
  let trimWindow = null;
  let visible = true;
  let footprints = null; // { items: [{ meta, parts, bounds }], selectedId, onOpen, formatMeta }
  let footprintPopup = null;

  function newTrack() {
    return { count: 0, parts: [], gaps: [], bounds: L.latLngBounds([]) };
  }

  // Project each point once. A chunk boundary overlaps by one point, unlike
  // an actual segment boundary. Only the open chunk loses its simplification.
  function append(line, points, measured, startsRun = startsSegment) {
    for (let i = line.count; i < points.length; i++) {
      const point = points[i];
      if (measured ? !isFix(point) : !hasPosition(point)) continue;
      const lon = near(point.lon, line.lon ?? 0);
      const latlng = L.latLng(point.lat, lon);
      const projected = map.project(latlng, 0);
      const previous = line.last;
      const split = !previous || line.index !== i - 1 || startsRun(previous, point);
      let part = line.parts.at(-1);
      if (split || part.points.length >= chunkSize) {
        const overlap = split ? [] : [part.points.at(-1)];
        const sampleOverlap = split ? [] : [part.samples.at(-1)];
        part = { points: overlap, samples: sampleOverlap, bounds: L.bounds(overlap),
          firstTime: sampleOverlap[0]?.time ?? point.time };
        line.parts.push(part);
        if (measured && split && previous) line.gaps.push([previous, point]);
      }
      part.points.push(projected);
      part.samples.push(point);
      part.lastTime = point.time;
      part.bounds.extend(projected);
      part.level = null;
      part.styledKey = null;
      line.bounds.extend(latlng);
      line.first ??= point;
      line.last = point;
      line.lon = lon;
      line.index = i;
    }
    line.count = points.length;
  }

  function referenceLine(current, source, playback = false) {
    if (!source?.length) return null;
    if (current?.source === source && current.count === source.length) return current;
    const line = newTrack();
    const timeline = playback ? comparisonTimeline(source) : null;
    append(line, timeline?.points ?? source, false, timeline?.startsRun);
    line.source = source;
    return line;
  }

  // Clip in zoom-zero coordinates before serializing small, viewport-local
  // SVG coordinates. A clipped exit and re-entry must not acquire a chord.
  function geometry(parts, start, end, onlyCopy = null) {
    const { scale, level, min, max } = frame;
    const tolerance = 0.35 / map.getZoomScale(level, 0);
    let d = "";
    for (let i = start; i < end; i++) {
      const part = parts[i];
      const bounds = part.bounds;
      if (part.points.length < 2 || bounds.min.y > max.y || bounds.max.y < min.y) continue;
      const first = onlyCopy ?? Math.ceil((min.x - bounds.max.x) / world);
      const last = onlyCopy ?? Math.floor((max.x - bounds.min.x) / world);
      if (first > last) continue;
      if (part.level !== level) {
        part.simple = L.LineUtil.simplify(part.points, tolerance);
        part.level = level;
      }
      for (let copy = first; copy <= last; copy++) {
        const left = min.x - copy * world;
        const clip = L.bounds([left, min.y], [max.x - copy * world, max.y]);
        const xy = p => `${((p.x - left) * scale).toFixed(2)} ${((p.y - min.y) * scale).toFixed(2)}`;
        let pen = null;
        for (let j = 1; j < part.simple.length; j++) {
          const edge = L.LineUtil.clipSegment(part.simple[j - 1], part.simple[j], clip);
          if (!edge) continue;
          if (pen !== edge[0]) d += "M" + xy(edge[0]);
          d += "L" + xy(edge[1]);
          pen = edge[1];
        }
      }
    }
    return d;
  }

  function styledRuns(part, mode, trim, tolerance) {
    // A chunk never spans a segment boundary. Moving a trim handle
    // invalidates only the two boundary chunks, not the whole flight.
    const outside = trim && (part.lastTime < trim.start || part.firstTime > trim.end);
    if (trim && part.firstTime >= trim.start && part.lastTime <= trim.end) trim = null;
    const rangeKey = outside ? "outside" : trim ? `${trim.start}:${trim.end}` : "";
    const key = `${mode}:${rangeKey}:${frame.level}`;
    if (part.styledKey === key) return part.styledRuns;
    const runs = [];
    const pts = part.points;
    const samples = part.samples;
    let currentKind = null;
    let currentPts = [];
    const kindOf = (sample) => {
      if (trim && Number.isFinite(sample?.time)) {
        if (sample.time < trim.start || sample.time > trim.end || sample.quality === "untimed") {
          return -1; // trimmed out
        }
      }
      return mode === "teal" ? -2 : bucketForSample(sample, mode);
    };
    for (let i = 1; i < pts.length; i++) {
      const previous = kindOf(samples[i - 1]);
      const current = kindOf(samples[i]);
      const k = previous === -1 || current === -1 ? -1 : previous === -3 ? -3 : current;
      if (k !== currentKind) {
        if (currentPts.length >= 2) {
          runs.push({ kind: currentKind, simple: L.LineUtil.simplify(currentPts, tolerance) });
        }
        currentKind = k;
        currentPts = [pts[i - 1], pts[i]];
      } else {
        currentPts.push(pts[i]);
      }
    }
    if (currentPts.length >= 2) {
      runs.push({ kind: currentKind, simple: L.LineUtil.simplify(currentPts, tolerance) });
    }
    part.styledKey = key;
    part.styledRuns = runs;
    return runs;
  }

  function paintStyledTrack() {
    const { scale, level, min, max } = frame;
    const tolerance = 0.35 / map.getZoomScale(level, 0);
    const palette = (dark ? PALETTES.night : PALETTES.day)[colorMode] || PALETTES.night.altitude;
    const buckets = Array.from({ length: bucketCount }, () => "");
    let retainedHalo = "";
    let retainedTeal = "";
    let trimmed = "";
    let missing = "";

    for (let i = 0; i < track.parts.length; i++) {
      const part = track.parts[i];
      const bounds = part.bounds;
      if (part.points.length < 2 || bounds.min.y > max.y || bounds.max.y < min.y) continue;
      const first = Math.ceil((min.x - bounds.max.x) / world);
      const last = Math.floor((max.x - bounds.min.x) / world);
      if (first > last) continue;
      const runs = styledRuns(part, colorMode, trimWindow, tolerance);
      for (let copy = first; copy <= last; copy++) {
        const left = min.x - copy * world;
        const clip = L.bounds([left, min.y], [max.x - copy * world, max.y]);
        const xy = p => `${((p.x - left) * scale).toFixed(2)} ${((p.y - min.y) * scale).toFixed(2)}`;
        for (const run of runs) {
          let seg = "";
          let pen = null;
          for (let j = 1; j < run.simple.length; j++) {
            const edge = L.LineUtil.clipSegment(run.simple[j - 1], run.simple[j], clip);
            if (!edge) continue;
            if (pen !== edge[0]) seg += "M" + xy(edge[0]);
            seg += "L" + xy(edge[1]);
            pen = edge[1];
          }
          if (!seg) continue;
          if (run.kind === -3) {
            missing += seg;
          } else if (run.kind === -1) {
            trimmed += seg;
          } else if (run.kind === -2) {
            retainedHalo += seg;
            retainedTeal += seg;
          } else {
            retainedHalo += seg;
            buckets[run.kind] += seg;
          }
        }
      }
    }
    trimmedPath.setAttribute("d", trimmed);
    missingPath.setAttribute("d", missing);
    baseHalo.setAttribute("d", retainedHalo);
    tailHalo.setAttribute("d", "");
    basePath.setAttribute("d", retainedTeal);
    tailPath.setAttribute("d", "");
    for (let i = 0; i < bucketCount; i++) {
      bucketPaths[i].setAttribute("d", buckets[i]);
      bucketPaths[i].style.stroke = palette[i] || palette[0];
    }
  }

  // At world scale pick one copy per trip, preserving date-line geometry.
  // The hit test must use the same world as the visible paths.
  function nearestCopy(x) {
    return Math.round(((frame.min.x + frame.max.x) / 2 - x) / world);
  }

  function footprintCopy(x) {
    return frame.width < world * frame.scale ? null : nearestCopy(x);
  }

  function paintFootprintLines() {
    let dots = "", selectedDots = "";
    let allD = "", selectedD = "";
    for (const item of footprints.items) {
      const selected = item.meta.id === footprints.selectedId;
      item.copy = footprintCopy(item.centerX);
      const d = geometry(item.parts, 0, item.parts.length, item.copy);
      if (selected) selectedD += d;
      else allD += d;
      for (const point of item.isolated) {
        if (point.y < frame.min.y || point.y > frame.max.y) continue;
        const x = point.x + (item.copy ?? nearestCopy(point.x)) * world;
        if (x < frame.min.x || x > frame.max.x) continue;
        const dot = `M${((x - frame.min.x) * frame.scale).toFixed(1)} ${((point.y - frame.min.y) * frame.scale).toFixed(1)}h0`;
        if (selected) selectedDots += dot;
        else dots += dot;
      }
    }
    isolatedPath.setAttribute("d", dots);
    isolatedSelected.setAttribute("d", selectedDots);
    footprintHalo.setAttribute("d", allD + selectedD);
    footprintPath.setAttribute("d", allD);
    footprintSelectedPath.setAttribute("d", selectedD);
  }

  function paintLines() {
    missingPath.setAttribute("d", "");
    if (footprints) {
      planPath.setAttribute("d", "");
      fr24Path.setAttribute("d", "");
      trimmedPath.setAttribute("d", "");
      baseHalo.setAttribute("d", "");
      tailHalo.setAttribute("d", "");
      basePath.setAttribute("d", "");
      tailPath.setAttribute("d", "");
      for (const node of bucketPaths) node.setAttribute("d", "");
      paintFootprintLines();
      return;
    }
    footprintHalo.setAttribute("d", "");
    footprintPath.setAttribute("d", "");
    footprintSelectedPath.setAttribute("d", "");
    if (!track) return;

    if (frame.plan !== plan) {
      planPath.setAttribute("d", plan ? geometry(plan.parts, 0, plan.parts.length) : "");
      frame.plan = plan;
    }
    if (frame.comparison !== comparison) {
      fr24Path.setAttribute("d", comparison ? geometry(comparison.parts, 0, comparison.parts.length) : "");
      frame.comparison = comparison;
    }

    const useStyled = colorMode !== "teal" || Boolean(trimWindow);
    if (useStyled) {
      paintStyledTrack();
      frame.tail = -1;
      frame.count = -1;
      return;
    }

    trimmedPath.setAttribute("d", "");
    for (const node of bucketPaths) node.setAttribute("d", "");
    const tail = Math.max(0, track.parts.length - 1);
    if (frame.tail !== tail) {
      const d = geometry(track.parts, 0, tail);
      baseHalo.setAttribute("d", d);
      basePath.setAttribute("d", d);
      frame.tail = tail;
    }
    if (frame.count !== track.count) {
      const d = geometry(track.parts, tail, track.parts.length);
      tailHalo.setAttribute("d", d);
      tailPath.setAttribute("d", d);
      frame.count = track.count;
    }
  }

  function eachCopy(point, visit) {
    const projected = map.project([point.lat, point.lon], 0);
    if (projected.y < frame.min.y || projected.y > frame.max.y) return;
    const onlyCopy = footprints ? footprintCopy(projected.x) : null;
    const first = onlyCopy ?? Math.ceil((frame.min.x - projected.x) / world);
    const last = onlyCopy ?? Math.floor((frame.max.x - projected.x) / world);
    for (let copy = first; copy <= last; copy++) visit(copy, [point.lat, point.lon + 360 * copy]);
  }

  function eventLabel(kind) {
    if (kind === "stop" || kind === "finish") kind = "end";
    const key = `log.event.${kind}`;
    const label = t(key);
    return label && label !== key ? label : kind;
  }

  function eventText(event) {
    if (!event.text || (event.kind !== "source" && event.kind !== "interruption")) return event.text;
    const prefix = event.kind === "source" ? "source" : "error";
    const key = `log.${prefix}.${event.text}`;
    const label = t(key);
    return label && label !== key ? label : event.text;
  }

  function pinContent(kind, point, gap) {
    const content = document.createElement("div");
    content.className = "flight-log-popup";
    const title = document.createElement("strong");
    title.textContent = eventLabel(kind);
    content.append(title);
    const details = [];
    if (gap) {
      const [before, after] = gap;
      const seconds = after.time - before.time;
      if (seconds > 0) title.append(" · " + elapsedLabel(seconds, seconds < 1));
      details.push(pinReadout(before), pinReadout(after));
      for (const event of record.events || []) {
        if (event.time < before.time || event.time > after.time || event.kind === "mark") continue;
        details.push([eventLabel(event.kind), eventText(event)].filter(Boolean).join(" · "));
      }
    } else {
      details.push(pinReadout(point));
      if (kind === "toc" || kind === "tod") {
        const alt = point.altitudeM;
        details.push(t("log.phase.estimatedTag"));
        if (Number.isFinite(alt)) {
          const value = Math.round(metric ? alt : alt / 0.3048);
          details.push(value.toLocaleString("en-US") + (metric ? " m MSL" : " ft MSL"));
        }
      } else if (point.text) details.push(eventText(point));
    }
    if (point.quality === "weak") details.push(t("log.weak"));
    content.append(document.createTextNode(details.join("\n")));
    return content;
  }

  function airportPopup(visit) {
    const content = document.createElement("div");
    content.className = "flight-log-popup";
    const title = document.createElement("strong");
    title.textContent = visit.code + " · " + t("log.visits", { count: visit.count });
    content.append(title);
    const flights = [...visit.flights.values()];
    function appendPage(start) {
      for (const meta of flights.slice(start, start + 20)) {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "flight-log-popup-btn";
        link.textContent = [meta.flight || meta.name, meta.departure, meta.arrival, footprints.formatMeta?.(meta)]
          .filter(Boolean).join(" · ");
        link.onclick = () => { map.closePopup(); footprints?.onOpen?.(meta.id); };
        content.append(link);
      }
      if (flights.length > start + 20) {
        const more = document.createElement("button");
        more.className = "flight-log-popup-btn";
        more.textContent = t("log.more");
        more.onclick = () => { more.remove(); appendPage(start + 20); };
        content.append(more);
      }
    }
    appendPage(0);
    return content;
  }

  function paintPins() {
    const unused = new Set(pins.keys());
    if (footprints) {
      for (const visit of footprints.airports.values()) {
        eachCopy(visit.point, (copy, location) => {
          const id = "airport:" + visit.code + ":" + copy;
          unused.delete(id);
          if (pins.has(id)) return;
          const marker = L.marker(location, {
            pane: "flightLogPinPane", title: visit.code, bubblingMouseEvents: false,
            icon: L.divIcon({ className: "flight-log-visit", iconSize: [24, 24] }),
          }).bindPopup(source => {
            // The drawer may change height between painting and tapping.
            Object.assign(source.getPopup().options, popupInsets(map));
            return airportPopup(visit);
          }, { minWidth: 160, maxWidth: 250 }).addTo(map);
          marker.getElement().style.setProperty("--visit-size", Math.min(16, 6 + 2 * Math.log2(visit.count)) + "px");
          pins.set(id, { marker });
        });
      }
    }
    if (!footprints && record && track) {
      const occupied = new Set();
      const dense = track.gaps.length * 2 + (record.events?.length || 0) > 300;
      function pin(key, style, point, kind, gap) {
        eachCopy(point, (copy, latlng) => {
          if (dense && (gap || style === "event")) {
            const position = map.project(latlng, frame.zoom);
            const cell = Math.floor(position.x / 22) + ":" + Math.floor(position.y / 22);
            if (occupied.has(cell) || occupied.size >= 600) return;
            occupied.add(cell);
          }
          const id = `${key}:${copy}`;
          const old = pins.get(id);
          unused.delete(id);
          if (old?.point === point && old.language === language) return;
          old?.marker.remove();
          const label = `${eventLabel(kind)} · ${pinReadout(point)}`;
          const marker = L.marker(latlng, {
            pane: "flightLogPinPane",
            title: label,
            bubblingMouseEvents: false,
            icon: L.divIcon({
              className: `flight-log-pin is-${style}`,
              iconSize: [26, 26],
              iconAnchor: style === "event" ? [13, 30] : [13, 13],
            }),
          });
          marker.bindPopup(source => {
            Object.assign(source.getPopup().options, popupInsets(map));
            return pinContent(kind, point, gap);
          }, {
            offset: [0, style === "event" ? -26 : -8], minWidth: 184, maxWidth: 240,
          }).addTo(map);
          marker.getElement().setAttribute("aria-label", label);
          pins.set(id, { point, marker, language });
        });
      }
      if (track.first) pin("start", "start", track.first, "start");
      if (track.last && endStyle === "gap") pin("stale", "before", track.last, "gap");
      if (track.last && endStyle === "end" && track.first !== track.last) pin("end", "end", track.last, "end");
      track.gaps.forEach((gap, i) => {
        pin(`before${i}`, "before", gap[0], "gap", gap);
        pin(`after${i}`, "after", gap[1], "gap", gap);
      });
      record.events?.forEach((event, i) => {
        if (hasRecordedPosition(event)) pin(`event${event.markId ?? i}`, "event", event, event.kind);
      });
      // Estimated TOC / TOD phase markers (resolved from tocTime/todTime on points)
      const phases = record.phases;
      const pointAtTime = targetTime => {
        if (!Number.isFinite(targetTime) || !record.points?.length) return null;
        let lo = 0, hi = record.points.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (record.points[mid].time < targetTime) lo = mid + 1;
          else hi = mid;
        }
        const cand = record.points[lo] || record.points[lo - 1];
        return cand && Math.abs(cand.time - targetTime) <= 60 ? cand : null;
      };
      const tocPt = phases?.toc || pointAtTime(phases?.tocTime);
      const todPt = phases?.tod || pointAtTime(phases?.todTime);
      if (tocPt && hasRecordedPosition(tocPt)) {
        pin("phase-toc", "phase", tocPt, "toc");
      }
      if (todPt && hasRecordedPosition(todPt)) {
        pin("phase-tod", "phase", todPt, "tod");
      }
    }
    for (const id of unused) {
      pins.get(id).marker.remove();
      pins.delete(id);
    }
  }

  function paintPlane() {
    const unused = new Set(planes.keys());
    if (!footprints && selected) {
      const course = Number.isFinite(selected.course) && selected.course >= 0 && selected.course < 360
        ? selected.course : null;
      const weak = selected.quality === "weak";
      eachCopy(selected, (copy, latlng) => {
        unused.delete(copy);
        const old = planes.get(copy);
        if (old?.course === course && old.dark === dark && old.weak === weak) {
          old.marker.setLatLng(latlng);
          return;
        }
        const icon = L.divIcon({
          className: weak ? "flight-log-plane is-weak" : "flight-log-plane",
          html: planeMarkup(course, dark),
          iconSize: [28, 28], iconAnchor: [14, 14],
        });
        const marker = old ? old.marker.setLatLng(latlng).setIcon(icon)
          : L.marker(latlng, { pane: "flightLogPinPane", icon, interactive: false,
            keyboard: false, zIndexOffset: 1000 }).addTo(map);
        planes.set(copy, { marker, course, dark, weak });
      });
    }
    for (const copy of unused) {
      planes.get(copy).marker.remove();
      planes.delete(copy);
    }
  }

  // Use Leaflet's actual pixel origin, including the independent map-pane
  // translation during drag. Held/idle use exactly the same projection and LOD.
  function paint(changed = false) {
    if (!visible || (!record && !footprints)) return;
    const size = map.getSize();
    if (!size.x || !size.y) return;
    const zoom = map.getZoom();
    const origin = map.getPixelOrigin();
    const view = origin.add(map.containerPointToLayerPoint([0, 0]));
    if (!frame || frame.zoom !== zoom || frame.width !== size.x || frame.height !== size.y
        || Math.abs(frame.left + padding - view.x) > padding / 2
        || Math.abs(frame.top + padding - view.y) > padding / 2) {
      const scale = map.getZoomScale(zoom, 0);
      const position = view.subtract([padding, padding]);
      const extent = size.add([padding * 2, padding * 2]);
      frame = {
        zoom, scale, level: Math.ceil(zoom), left: position.x, top: position.y,
        width: size.x, height: size.y,
        min: position.divideBy(scale), max: position.add(extent).divideBy(scale),
      };
      svg.setAttribute("width", extent.x);
      svg.setAttribute("height", extent.y);
      changed = true;
    }
    L.DomUtil.setPosition(svg, L.point(frame.left - origin.x, frame.top - origin.y));
    if (changed) {
      paintLines();
      paintPins();
      paintPlane();
    }
  }

  function onMove() {
    paint();
  }

  function onZoomAnimation({ center, zoom }) {
    if (!frame || !visible) return;
    const ratio = map.getZoomScale(zoom, frame.zoom);
    const origin = map.project(center, zoom).subtract(map.getSize().divideBy(2))
      .subtract(map.containerPointToLayerPoint([0, 0])).round();
    L.DomUtil.setTransform(svg, L.point(frame.left * ratio - origin.x, frame.top * ratio - origin.y), ratio);
  }

  function onMapClick(event) {
    if (!visible || !footprints?.items?.length || !frame) return;
    const clickZ0 = map.project(event.latlng, 0);
    const thresholdZ0 = 14 / frame.scale;
    const thresholdSq = thresholdZ0 * thresholdZ0;
    let bestItem = null;
    let bestDistSq = thresholdSq;

    for (const item of footprints.items) {
      for (const point of item.isolated) {
        const dx = clickZ0.x - point.x - (item.copy ?? nearestCopy(point.x)) * world;
        const dy = clickZ0.y - point.y;
        const distance = dx * dx + dy * dy;
        if (distance < bestDistSq) {
          bestDistSq = distance;
          bestItem = item;
        }
      }
      for (const part of item.parts) {
        const pts = part.simple || part.points;
        if (pts.length < 2) continue;
        const b = part.bounds;
        if (clickZ0.y < b.min.y - thresholdZ0 || clickZ0.y > b.max.y + thresholdZ0) continue;
        const first = item.copy ?? Math.ceil((clickZ0.x - thresholdZ0 - b.max.x) / world);
        const last = item.copy ?? Math.floor((clickZ0.x + thresholdZ0 - b.min.x) / world);
        for (let copy = first; copy <= last; copy++) {
          const x = clickZ0.x - copy * world;
          for (let i = 1; i < pts.length; i++) {
            const dSq = distToSegmentSq(x, clickZ0.y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestItem = item;
            }
          }
        }
      }
    }
    if (footprintPopup) map.closePopup(footprintPopup);
    if (!bestItem) { clearSelection(); return; }
    footprints.selectedId = bestItem.meta.id;
    paintFootprintLines();
    const content = document.createElement("div");
    content.className = "flight-log-popup";
    const heading = document.createElement("strong");
    const route = [bestItem.meta.departure, bestItem.meta.arrival].filter(Boolean).join(" → ");
    heading.textContent = bestItem.meta.name || [bestItem.meta.flight, route].filter(Boolean).join(" · ") || t("log.untitled");
    content.append(heading);
    const subtitle = footprints.formatMeta ? footprints.formatMeta(bestItem.meta) : route;
    if (subtitle) content.append(document.createTextNode(subtitle));
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "flight-log-popup-btn";
    openBtn.textContent = t("log.footprints.openDebrief");
    openBtn.addEventListener("click", () => {
      map.closePopup(footprintPopup);
      footprints?.onOpen?.(bestItem.meta.id);
    });
    content.append(openBtn);
    footprintPopup = L.popup({ minWidth: 190, maxWidth: 250, ...popupInsets(map) })
      .setLatLng(event.latlng)
      .setContent(content)
      .openOn(map);
  }

  function clearSelection() {
    footprintPopup = null;
    if (!footprints?.selectedId) return;
    footprints.selectedId = null;
    paintFootprintLines();
  }

  function onPopupClose(event) {
    if (event.popup === footprintPopup) clearSelection();
  }

  function fitVisible() {
    const bounds = L.latLngBounds([]);
    if (footprints?.items?.length) {
      for (const item of footprints.items) {
        if (!item.bounds.isValid()) continue;
        const center = item.bounds.getCenter().lng;
        const offset = near(center, bounds.isValid() ? bounds.getCenter().lng : map.getCenter().lng) - center;
        bounds.extend([item.bounds.getSouth(), item.bounds.getWest() + offset]);
        bounds.extend([item.bounds.getNorth(), item.bounds.getEast() + offset]);
      }
    } else {
      for (const line of [track, plan, comparison]) {
        if (!line?.bounds.isValid()) continue;
        const center = line.bounds.getCenter().lng;
        const offset = near(center, bounds.isValid() ? bounds.getCenter().lng : map.getCenter().lng) - center;
        bounds.extend([line.bounds.getSouth(), line.bounds.getWest() + offset]);
        bounds.extend([line.bounds.getNorth(), line.bounds.getEast() + offset]);
      }
      for (const event of record?.events || []) {
        if (hasRecordedPosition(event)) {
          bounds.extend([event.lat, near(event.lon, bounds.isValid() ? bounds.getCenter().lng : map.getCenter().lng)]);
        }
      }
    }
    if (!bounds.isValid()) return;
    const corners = [[bounds.getSouth(), bounds.getWest()]];
    if (!bounds.getSouthWest().equals(bounds.getNorthEast())) corners.push([bounds.getNorth(), bounds.getEast()]);
    fit(corners);
  }

  function followPoint() {
    if (!selected || map.dragging.moving() || map.getContainer().classList.contains("is-smooth-zooming")) return;
    const target = L.latLng(selected.lat, near(selected.lon, map.getCenter().lng));
    if (map.latLngToContainerPoint(target).distanceTo(map.getSize().divideBy(2)) > 1) {
      map.panTo(target, { animate: false });
    }
  }

  function cursor(point, { follow = false } = {}) {
    selected = record && isFix(point) ? point : null;
    if (follow) followPoint();
    if (frame && visible) paintPlane();
  }

  function setVisible(nextVisible) {
    const flag = Boolean(nextVisible);
    if (visible === flag) return;
    visible = flag;
    linePane.style.display = visible ? "" : "none";
    pinPane.style.display = visible ? "" : "none";
    if (!visible) {
      if (footprintPopup) map.closePopup(footprintPopup);
      // Leaflet owns the popup pane separately from the marker pane.
      for (const { marker } of pins.values()) {
        if (marker.isPopupOpen()) marker.closePopup();
      }
    }
    if (visible && (record || footprints)) paint(true);
  }

  function clear() {
    if (footprintPopup) {
      map.closePopup(footprintPopup);
      footprintPopup = null;
    }
    for (const { marker } of pins.values()) marker.remove();
    for (const { marker } of planes.values()) marker.remove();
    pins.clear();
    planes.clear();
    for (const node of svg.children) node.removeAttribute("d");
    svg.style.display = "none";
    record = frame = track = plan = comparison = selected = footprints = trimWindow = null;
    eventCount = 0;
    eventSnapshot = null;
  }

  function renderFootprints(footprintTracks, options = {}) {
    clear();
    if (!footprintTracks?.length) return;
    const nextDark = Boolean(isDark());
    dark = nextDark;
    language = document.documentElement.dataset.language;
    linePane.dataset.dark = pinPane.dataset.dark = String(dark);
    linePane.style.display = visible ? "" : "none";
    pinPane.style.display = visible ? "" : "none";
    svg.style.display = "";

    const items = [];
    for (const item of footprintTracks) {
      const parts = [];
      const isolated = [];
      const bounds = L.latLngBounds([]);
      let prevLon = null;
      for (const seg of item.segments || []) {
        if (!seg?.length) continue;
        const projected = [];
        for (const pair of seg) {
          const lat = Array.isArray(pair) ? pair[0] : pair?.lat;
          const lonRaw = Array.isArray(pair) ? pair[1] : pair?.lon;
          if (!Number.isFinite(lat) || !Number.isFinite(lonRaw)) continue;
          const lon = prevLon == null ? lonRaw : near(lonRaw, prevLon);
          prevLon = lon;
          const latlng = L.latLng(lat, lon);
          const p = map.project(latlng, 0);
          projected.push(p);
          bounds.extend(latlng);
        }
        if (projected.length === 1) isolated.push(projected[0]);
        else if (projected.length > 1) parts.push({ points: projected, bounds: L.bounds(projected), level: null });
      }
      if (bounds.isValid()) {
        const centerX = map.project(bounds.getCenter(), 0).x;
        items.push({ meta: item, parts, isolated, bounds, centerX });
      }
    }
    const airports = new Map();
    for (const { meta } of items) {
      for (const [ident, point] of [[meta.departure, meta.segments[0]?.[0]], [meta.arrival, meta.segments.at(-1)?.at(-1)]]) {
        const code = ident?.trim().toUpperCase();
        if (!code || !hasRecordedPosition(point)) continue;
        const visit = airports.get(code) || { code, point, count: 0, flights: new Map() };
        visit.count++;
        visit.flights.set(meta.id, meta);
        airports.set(code, visit);
      }
    }
    footprints = {
      items, airports,
      selectedId: options.selectedId || null,
      onOpen: options.onOpen || null,
      formatMeta: options.formatMeta || null,
    };
    if (options.fitBounds !== false) fitVisible();
    paint(true);
  }

  function render(next, options = {}) {
    if (!next) return clear();
    if (footprints) clear();
    const points = next.points || [];
    const replace = !record || revision !== options.revision || next.summary.id !== record.summary.id
      || points.length < track.count || (next.events?.length || 0) < eventCount;
    if (replace) {
      clear();
      track = newTrack();
      revision = options.revision;
    }
    record = next;
    const nextDark = Boolean(isDark());
    const nextLanguage = document.documentElement.dataset.language;
    const nextColorMode = options.colorMode || "teal";
    const nextTrim = options.trimWindow || null;
    const trimChanged = (trimWindow?.start !== nextTrim?.start) || (trimWindow?.end !== nextTrim?.end);
    const themeChanged = dark !== nextDark || language !== nextLanguage || metric !== options.metric;
    metric = options.metric;
    const styleChanged = colorMode !== nextColorMode || trimChanged;
    dark = nextDark;
    language = nextLanguage;
    colorMode = nextColorMode;
    trimWindow = nextTrim;
    if (themeChanged) linePane.dataset.dark = pinPane.dataset.dark = String(dark);
    linePane.style.display = visible ? "" : "none";
    pinPane.style.display = visible ? "" : "none";
    svg.style.display = "";
    const update = replace || points.length !== track.count;
    if (update) append(track, points, true);
    const newPlan = referenceLine(plan, options.comparePlan && record.summary.plan);
    const newComparison = referenceLine(comparison, options.compareFR24 && options.fr24, true);
    const events = record.events?.length || 0;
    // Never label a running flight's latest fix as the end of the recording.
    // When paused or interrupted, leave a stationary open endpoint instead.
    const previousSelection = selected;
    let nextEndStyle = "end";
    if (options.live) {
      const { state } = record.summary;
      const stopped = state === "paused" || state === "interrupted";
      const stale = stopped || options.waiting || wallTimeEnd(record) - track.last?.time > 15;
      nextEndStyle = stale ? "gap" : null;
      if (!options.inspecting) selected = stale ? null : track.last;
    }
    const changed = update || themeChanged || styleChanged || events !== eventCount || eventSnapshot !== record.events || newPlan !== plan
      || newComparison !== comparison || nextEndStyle !== endStyle || previousSelection !== selected;
    endStyle = nextEndStyle;
    plan = newPlan;
    comparison = newComparison;
    eventCount = events;
    eventSnapshot = record.events;
    if (options.fitBounds) fitVisible();
    else if (options.follow) followPoint();
    paint(changed);
  }

  const moves = "move zoom viewreset resize moveend";
  function destroy() {
    map.off(moves, onMove);
    map.off("zoomanim", onZoomAnimation);
    map.off("click", onMapClick);
    map.off("popupclose", onPopupClose);
    map.off("unload", destroy);
    clear();
    svg.remove();
  }
  map.on(moves, onMove);
  map.on("zoomanim", onZoomAnimation);
  map.on("click", onMapClick);
  map.on("popupclose", onPopupClose);
  map.on("unload", destroy);
  function refreshTheme() {
    const nextDark = Boolean(isDark());
    if (dark === nextDark) return;
    dark = nextDark;
    linePane.dataset.dark = pinPane.dataset.dark = String(dark);
    if (visible && (record || footprints)) paint(true);
  }

  return {
    render,
    renderFootprints,
    cursor,
    setVisible,
    refreshTheme,
    hasContent: () => Boolean(record || footprints),
    isFootprints: () => Boolean(footprints),
    clear,
    destroy,
  };
}
