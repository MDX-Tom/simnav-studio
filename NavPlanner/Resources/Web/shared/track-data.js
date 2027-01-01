import { chooseInDialog } from "./choice-dialog.js";
export function finiteFR24Number(...values) {
  for (const value of values) {
    if (value == null || typeof value === "boolean" || String(value).trim() === "") continue;
    const number = Number(value);
    if (Number.isFinite(number)) {
      return number;
    }
  }
  return null;
}

export function normalizedFR24TrackPoints(trackPoints) {
  return (trackPoints || []).map((point) => {
    const source = point || {};
    const lat = finiteFR24Number(source.lat, source.latitude, source.position?.lat);
    const lon = finiteFR24Number(source.originalLon, source.lon, source.lng, source.longitude, source.position?.lng, source.position?.lon);
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return null;
    }
    const output = { lat, lon };
    if (Number.isSafeInteger(source.segment)) output.segment = source.segment;
    if (source.breakBefore) output.breakBefore = true;
    const timestamp = finiteFR24Number(source.timestamp, source.ts, source.time);
    if (Number.isFinite(timestamp)) {
      output.timestamp = timestamp > 1_000_000_000_000 ? Math.floor(timestamp / 1000) : Math.floor(timestamp);
    }
    const altitude = finiteFR24Number(
      source.altitude_ft,
      source.altitude,
      source.alt,
      source.alt_ft,
      source.altitudeFt,
      source.altitude_feet,
      source.altitude?.feet,
      source.altitude?.ft,
    );
    const altitudeMeters = finiteFR24Number(
      source.altitude_m,
      source.alt_m,
      source.altitudeMeters,
      source.altitude_meter,
      source.altitude?.meters,
      source.altitude?.m,
    );
    if (Number.isFinite(altitude)) {
      output.altitude = altitude;
      output.altitude_ft = altitude;
    } else if (Number.isFinite(altitudeMeters)) {
      output.altitude_m = altitudeMeters;
      output.altitude_ft = altitudeMeters * 3.280839895;
      output.altitude = output.altitude_ft;
    }
    const speed = finiteFR24Number(
      source.speed_kt,
      source.speed_kts,
      source.speed,
      source.spd,
      source.speedKt,
      source.speedKts,
      source.ground_speed,
      source.groundspeed,
      source.groundSpeed,
      source.ground_speed_kt,
      source.gs,
      source.speed?.kts,
      source.speed?.knots,
      source.groundSpeed?.knots,
    );
    if (Number.isFinite(speed)) {
      output.speed = speed;
      output.speed_kt = speed;
    }
    return output;
  }).filter(Boolean);
}

// Exact little-endian binary64 pairs, base64-encoded in the existing JSON
// request. 180,000 pairs take 3.84 MB, leaving room under the 4 MiB ceiling.
export const MATCH_POINT_LIMIT = 180000;

// Flight Log can contain up to a million fixes. Preserve all fixes that fit
// in a normal request. For longer flights, retain both terminal windows at
// full density and spread the remaining budget over the enroute portion.
export function logMatchPoints(points) {
  const valid = point => point.segment > 0 && Number.isFinite(point.lat) && Number.isFinite(point.lon);
  const fixes = points.every(valid) ? points : points.filter(valid);
  if (fixes.length <= MATCH_POINT_LIMIT) return fixes;
  const edge = 3600;
  const middle = MATCH_POINT_LIMIT - 2 * edge;
  const stride = (fixes.length - 2 * edge) / middle;
  const selected = fixes.slice(0, edge);
  for (let index = 0; index < middle; index++) {
    selected.push(fixes[edge + Math.floor(index * stride)]);
  }
  return selected.concat(fixes.slice(-edge));
}

export function matchBody({ departure, arrival }, points) {
  const request = { departure, arrival };
  if (!points || points.length < 2 || points.length > MATCH_POINT_LIMIT) throw new RangeError("track_count");
  const packed = points.length >= 40000;
  const bytes = packed ? new Uint8Array(points.length * 16) : null;
  const data = packed ? new DataView(bytes.buffer) : null;
  if (!packed) request.track_points = [];
  points.forEach((point, i) => {
    const lat = finiteFR24Number(point.lat, point.latitude);
    const lon = finiteFR24Number(point.originalLon, point.lon, point.lng, point.longitude);
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new RangeError("track_coordinate");
    if (packed) {
      data.setFloat64(i * 16, lat, true);
      data.setFloat64(i * 16 + 8, lon, true);
    } else {
      request.track_points.push({ lat, lon });
    }
  });
  if (packed) {
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += 24576) {
      chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + 24576))));
    }
    request.track_f64le = chunks.join("");
    request.track_count = points.length;
  }
  return JSON.stringify(request);
}

export function trackSummary(points) {
  let segments = 0;
  let dateLine = false;
  let start = Infinity;
  let end = -Infinity;
  let previous;
  for (const point of points) {
    if (!previous || point.breakBefore || previous.segment !== point.segment) segments++;
    else if (Math.abs(point.lon - previous.lon) > 180) dateLine = true;
    if (Number.isFinite(point.timestamp)) {
      start = Math.min(start, point.timestamp);
      end = Math.max(end, point.timestamp);
    }
    previous = point;
  }
  return { count: points.length, segments, dateLine, seconds: end > start ? end - start : null };
}

export function importedTrackLabel({ number, name }, t) {
  return [t("query.trackNumber", { number }), name].filter(Boolean).join(" · ");
}

export async function chooseImportedTrack(tracks, t) {
  if (!tracks || tracks.length < 2) return tracks?.[0];
  const picker = document.getElementById("queryPickTrack");
  const select = picker.querySelector("select");
  select.replaceChildren();
  const choices = tracks.map((track, i) => ({ number: i + 1, name: (track.name || "").trim() }));
  for (const [i, track] of tracks.entries()) {
    const label = importedTrackLabel(choices[i], t);
    const count = track.track_points.length;
    select.add(new Option(label + " · " + t("query.pointCount", { count }), String(i)));
  }
  if (await chooseInDialog(picker) !== "select" || select.selectedIndex < 0) return null;
  const index = select.selectedIndex;
  return { ...tracks[index], choice: choices[index] };
}
