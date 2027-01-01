const NM_PER_DEG_LAT = 60;
const EARTH_RADIUS_NM = 3440.065;
const MERCATOR_MAX_LAT = 85.0511;
const METERS_PER_FOOT = 0.3048;
const FEET_PER_METER = 3.280839895;

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === "") {
    return NaN;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : NaN;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeLon(lon) {
  const value = toFiniteNumber(lon);
  if (!Number.isFinite(value)) return NaN;
  return ((((value + 180) % 360) + 360) % 360) - 180;
}

function normalizeIdent(value) {
  return String(value ?? "").trim().toUpperCase();
}

function xmlEscape(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function xmlUnescape(value) {
  return String(value ?? "")
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

function extractXmlTagText(xml, tagName) {
  const pattern = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const match = pattern.exec(xml);
  return match ? xmlUnescape(match[1].trim()) : "";
}

function extractXmlBlocks(xml, tagName) {
  const results = [];
  const pattern = new RegExp(`<${tagName}(\\s[^>]*?)?(?:\\/>|>([\\s\\S]*?)<\\/${tagName}>)`, "gi");
  let match;
  while ((match = pattern.exec(xml)) !== null) {
    results.push({
      attrs: match[1] || "",
      inner: match[2] || "",
    });
  }
  return results;
}

function extractXmlAttr(attrText, name) {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = pattern.exec(attrText || "");
  return match ? xmlUnescape(match[1] ?? match[2] ?? "") : "";
}

function formatCoordinateWaypoint(lat, lon) {
  const latVal = clamp(toFiniteNumber(lat) || 0, -90, 90);
  const lonVal = clamp(normalizeLon(lon) || 0, -180, 180);
  const latHemi = latVal >= 0 ? "N" : "S";
  const lonHemi = lonVal >= 0 ? "E" : "W";
  const latAbs = Math.abs(latVal);
  const lonAbs = Math.abs(lonVal);
  let latDeg = Math.floor(latAbs);
  let latMin = Math.round((latAbs - latDeg) * 60);
  if (latMin === 60) {
    latDeg += 1;
    latMin = 0;
  }
  let lonDeg = Math.floor(lonAbs);
  let lonMin = Math.round((lonAbs - lonDeg) * 60);
  if (lonMin === 60) {
    lonDeg += 1;
    lonMin = 0;
  }
  return `${String(latDeg).padStart(2, "0")}${String(latMin).padStart(2, "0")}${latHemi}/${String(lonDeg).padStart(3, "0")}${String(lonMin).padStart(2, "0")}${lonHemi}`;
}

function parseCoordinateWaypoint(token) {
  const raw = normalizeIdent(token);
  if (!raw) return null;

  // 5030N/02000W or 5030N02000W
  let match = /^(\d{2})(\d{2})([NS])\/?(\d{3})(\d{2})([EW])$/.exec(raw);
  if (match) {
    const lat = (Number(match[1]) + Number(match[2]) / 60) * (match[3] === "S" ? -1 : 1);
    const lon = (Number(match[4]) + Number(match[5]) / 60) * (match[6] === "W" ? -1 : 1);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon };
    }
  }

  // N5030W02000 or N5030/W02000
  match = /^([NS])(\d{2})(\d{2})\/?([EW])(\d{3})(\d{2})$/.exec(raw);
  if (match) {
    const lat = (Number(match[2]) + Number(match[3]) / 60) * (match[1] === "S" ? -1 : 1);
    const lon = (Number(match[5]) + Number(match[6]) / 60) * (match[4] === "W" ? -1 : 1);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon };
    }
  }

  // 50N020W or 50N/020W
  match = /^(\d{2})([NS])\/?(\d{3})([EW])$/.exec(raw);
  if (match) {
    const lat = Number(match[1]) * (match[2] === "S" ? -1 : 1);
    const lon = Number(match[3]) * (match[4] === "W" ? -1 : 1);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon };
    }
  }

  // Decimal pair: 50.5,-20.0
  match = /^(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/.exec(raw);
  if (match) {
    const lat = Number(match[1]);
    const lon = Number(match[2]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return { lat, lon };
    }
  }

  return null;
}

function formatMsfsWorldPosition(lat, lon, altitudeFt = 0) {
  const latVal = clamp(toFiniteNumber(lat) || 0, -90, 90);
  const lonVal = clamp(normalizeLon(lon) || 0, -180, 180);
  const altVal = toFiniteNumber(altitudeFt);
  const alt = Number.isFinite(altVal) ? altVal : 0;

  const toDms = (value, posHemi, negHemi) => {
    const hemi = value >= 0 ? posHemi : negHemi;
    const abs = Math.abs(value);
    let deg = Math.floor(abs);
    const remMin = (abs - deg) * 60;
    let min = Math.floor(remMin);
    let sec = (remMin - min) * 60;
    if (sec >= 59.995) {
      sec = 0;
      min += 1;
      if (min >= 60) {
        min = 0;
        deg += 1;
      }
    }
    return `${hemi}${deg}° ${min}' ${sec.toFixed(2)}"`;
  };

  const sign = alt < 0 ? "-" : "+";
  const absAlt = Math.abs(alt);
  const altInt = Math.floor(absAlt);
  const altFrac = (absAlt - altInt).toFixed(2).slice(1); // ".00"
  const altStr = `${sign}${String(altInt).padStart(6, "0")}${altFrac}`;
  return `${toDms(latVal, "N", "S")},${toDms(lonVal, "E", "W")},${altStr}`;
}

function parseMsfsWorldPosition(text) {
  const parts = String(text ?? "").split(",");
  if (parts.length < 2) return null;

  const parseDms = (part) => {
    const match = /^\s*([NSEW])\s*(\d+(?:\.\d+)?)\s*°\s*(\d+(?:\.\d+)?)\s*'\s*(\d+(?:\.\d+)?)\s*"?\s*$/i.exec(part || "");
    if (!match) return NaN;
    const hemi = match[1].toUpperCase();
    const value = Number(match[2]) + Number(match[3]) / 60 + Number(match[4]) / 3600;
    return hemi === "S" || hemi === "W" ? -value : value;
  };

  const lat = parseDms(parts[0]);
  const lon = parseDms(parts[1]);
  const altitudeFt = parts[2] ? toFiniteNumber(parts[2].trim()) : NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return null;
  }
  return {
    lat,
    lon: normalizeLon(lon),
    altitudeFt: Number.isFinite(altitudeFt) ? altitudeFt : 0,
  };
}

function normalizePoint(raw, fallbackIndex = 0) {
  if (!raw) return null;
  if (Array.isArray(raw) && raw.length >= 2) {
    const lat = toFiniteNumber(raw[0]);
    const lon = normalizeLon(raw[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) {
      return null;
    }
    return {
      ident: formatCoordinateWaypoint(lat, lon),
      kind: "custom_fix",
      lat,
      lon,
      elevationFt: 0,
      name: "",
      region: "",
      airway: "",
    };
  }

  const lat = toFiniteNumber(raw.lat ?? raw.latitude ?? raw.airport_ref_latitude);
  const lon = normalizeLon(raw.originalLon ?? raw.lon ?? raw.longitude ?? raw.airport_ref_longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) {
    return null;
  }
  const elevationFt = toFiniteNumber(
    raw.elevationFt ?? raw.elevation_ft ?? raw.elevation ?? raw.airport_elevation ?? raw.altitude_ft ?? raw.altitudeFt,
  );
  const ident = normalizeIdent(
    raw.ident ?? raw.identifier ?? raw.airport_identifier ?? raw.waypoint_identifier ?? raw.id,
  ) || `WPT${fallbackIndex + 1}`;
  const kind = String(raw.kind ?? raw.type ?? "").toLowerCase() || "fix";
  return {
    ident,
    kind,
    lat,
    lon,
    elevationFt: Number.isFinite(elevationFt) ? elevationFt : 0,
    name: String(raw.name ?? raw.airport_name ?? "").trim(),
    region: normalizeIdent(raw.region ?? raw.icao_region ?? raw.area_code ?? ""),
    airway: normalizeIdent(raw.airway ?? raw.via ?? ""),
  };
}

function airportCodeFrom(value) {
  if (!value) return "";
  if (typeof value === "string") return normalizeIdent(value);
  return normalizeIdent(value.airport_identifier ?? value.icao ?? value.ident ?? value.id ?? "");
}

function airportNameFrom(value) {
  if (!value || typeof value === "string") return "";
  return String(value.airport_name ?? value.name ?? "").trim();
}

function buildAirwayLookup(points, legs) {
  const byIndex = new Map();
  if (!Array.isArray(points) || !points.length || !Array.isArray(legs) || !legs.length) {
    return byIndex;
  }
  let cursor = 0;
  for (const leg of legs) {
    if (!leg || leg.type !== "airway") continue;
    const airway = normalizeIdent(leg.name ?? leg.airway);
    const entry = normalizeIdent(leg.entry);
    const exit = normalizeIdent(leg.exit);
    if (!airway || !entry || !exit) continue;
    let startIdx = -1;
    for (let i = cursor; i < points.length; i += 1) {
      if (points[i].ident === entry) {
        startIdx = i;
        break;
      }
    }
    if (startIdx < 0) {
      startIdx = points.findIndex((pt) => pt.ident === entry);
    }
    if (startIdx < 0) continue;
    let endIdx = -1;
    for (let i = startIdx + 1; i < points.length; i += 1) {
      if (points[i].ident === exit) {
        endIdx = i;
        break;
      }
    }
    if (endIdx <= startIdx) continue;
    for (let i = startIdx + 1; i <= endIdx; i += 1) {
      byIndex.set(i, airway);
    }
    cursor = endIdx;
  }
  return byIndex;
}

function runwayIdent(value) {
  const match = /^(?:RW)?(0?[1-9]|[12]\d|3[0-6])([LRCWAB]?)$/.exec(normalizeIdent(value));
  return match ? "RW" + match[1].padStart(2, "0") + match[2] : "";
}

// Keep the display string separate from enroute tokens and terminal procedures.
function exchangeDetails(data, departure, arrival) {
  const runways = {};
  const selectedProcedures = {};
  for (const slot of ["departure", "arrival"]) {
    const runway = runwayIdent(data?.runways?.[slot]);
    if (runway) runways[slot] = runway;
  }
  for (const type of ["sid", "star", "approach"]) {
    const item = data?.selectedProcedures?.[type];
    const procedure = normalizeIdent(item?.procedure);
    if (!procedure) continue;
    const airport = type === "sid" ? departure : arrival;
    if (item.airport && normalizeIdent(item.airport) !== airport) continue;
    const via = normalizeIdent(item.transition);
    selectedProcedures[type] = { airport, procedure, transition: ["-", "ALL"].includes(via) ? "" : via };
  }
  const cycle = normalizeIdent(data?.airacCycle);
  return { runways, selectedProcedures, airacCycle: /^\d{4}$/.test(cycle) ? cycle : "" };
}

function extractRouteContext(payload, meta = {}) {
  const rawPoints = Array.isArray(payload?.points)
    ? payload.points
    : Array.isArray(meta?.points)
      ? meta.points
      : [];
  const points = rawPoints.map((pt, idx) => normalizePoint(pt, idx)).filter(Boolean);

  const depAirport = meta.departureAirport || (typeof payload?.departure === "object" ? payload.departure : null);
  const arrAirport = meta.arrivalAirport || (typeof payload?.arrival === "object" ? payload.arrival : null);
  const altAirport = meta.alternateAirport || (typeof payload?.alternate === "object" ? payload.alternate : null);

  let departure = normalizeIdent(
    meta.departure
      || airportCodeFrom(payload?.departure)
      || airportCodeFrom(depAirport)
      || (points[0]?.kind === "airport" || /^[A-Z0-9]{4}$/.test(points[0]?.ident || "") ? points[0]?.ident : ""),
  );
  let arrival = normalizeIdent(
    meta.arrival
      || airportCodeFrom(payload?.arrival)
      || airportCodeFrom(arrAirport)
      || (points.length > 1 && (points.at(-1)?.kind === "airport" || /^[A-Z0-9]{4}$/.test(points.at(-1)?.ident || ""))
        ? points.at(-1)?.ident
        : ""),
  );
  const alternate = normalizeIdent(
    meta.alternate || airportCodeFrom(payload?.alternate) || airportCodeFrom(altAirport),
  );

  // If departure / arrival coordinates are provided via meta and missing at endpoints, prepend/append cleanly
  if (departure && depAirport && (!points.length || points[0].ident !== departure)) {
    const depPt = normalizePoint({ ...depAirport, ident: departure, kind: "airport" }, 0);
    if (depPt) points.unshift(depPt);
  }
  if (arrival && arrAirport && (!points.length || points.at(-1).ident !== arrival)) {
    const arrPt = normalizePoint({ ...arrAirport, ident: arrival, kind: "airport" }, points.length);
    if (arrPt) points.push(arrPt);
  }

  if (!departure && points.length) departure = points[0].ident;
  if (!arrival && points.length > 1) arrival = points.at(-1).ident;

  const legs = Array.isArray(payload?.legs) ? payload.legs : Array.isArray(meta?.legs) ? meta.legs : [];
  const airwayByIndex = buildAirwayLookup(points, legs);
  const enrichedPoints = points.map((pt, idx) => ({
    ...pt,
    kind: (idx === 0 && pt.ident === departure && (!depAirport?.kind || depAirport.kind === "airport"))
      || (idx === points.length - 1 && pt.ident === arrival && (!arrAirport?.kind || arrAirport.kind === "airport"))
      ? "airport" : pt.kind,
    airway: pt.airway || airwayByIndex.get(idx) || "",
  }));

  const cruiseRaw = toFiniteNumber(
    meta.cruiseAltitudeFt
      ?? meta.cruise_altitude_ft
      ?? payload?.cruiseAltitudeFt
      ?? payload?.cruise_altitude_ft,
  );
  const cruiseAltitudeFt = Number.isFinite(cruiseRaw) && cruiseRaw > 0
    ? Math.round(clamp(cruiseRaw, 1000, 60000))
    : 34000;

  const procedures = meta.selectedProcedures || payload?.selectedProcedures || {};
  const details = exchangeDetails({
    runways: {
      departure: meta.departureRunway ?? meta.selectedRunways?.departure ?? meta.runways?.departure ?? payload?.selected_runways?.departure ?? payload?.runways?.departure,
      arrival: meta.arrivalRunway ?? meta.selectedRunways?.arrival ?? meta.runways?.arrival ?? payload?.selected_runways?.arrival ?? payload?.runways?.arrival,
    },
    selectedProcedures: {
      ...procedures,
      sid: meta.sid ? { procedure: meta.sid } : procedures.sid,
      star: meta.star ? { procedure: meta.star } : procedures.star,
    },
    airacCycle: meta.airacCycle || meta.current_airac || meta.cycle || payload?.current_airac,
  }, departure, arrival);
  return {
    departure,
    arrival,
    alternate,
    departureName: String(meta.departureName || airportNameFrom(depAirport) || enrichedPoints[0]?.name || departure),
    arrivalName: String(meta.arrivalName || airportNameFrom(arrAirport) || enrichedPoints.at(-1)?.name || arrival),
    ...details,
    departureRunway: details.runways.departure,
    arrivalRunway: details.runways.arrival,
    sid: details.selectedProcedures.sid?.procedure,
    star: details.selectedProcedures.star?.procedure,
    cruiseAltitudeFt,
    points: enrichedPoints,
    enroute: String(payload?.route_display || meta.routeString || "").trim(),
    legs,
  };
}

function classifyWaypointType(point) {
  if (point.kind === "airport") {
    return { msfs: "Airport", xplane: 1, pmdg: 1 };
  }
  if (point.kind === "vor" || point.kind === "vordme" || point.kind === "dme" || point.kind === "tacan") {
    return { msfs: "VOR", xplane: 3, pmdg: 5 };
  }
  if (point.kind === "ndb") {
    return { msfs: "NDB", xplane: 2, pmdg: 5 };
  }
  if (point.kind === "custom_fix" || point.kind === "user" || parseCoordinateWaypoint(point.ident)) {
    return { msfs: "User", xplane: 28, pmdg: 5 };
  }
  return { msfs: "Intersection", xplane: 11, pmdg: 5 };
}

export function formatStandardRouteString(payload, meta = {}) {
  const ctx = extractRouteContext(payload, meta);
  const includeAirports = meta.includeAirports !== false;

  const rawBody = String(
    meta.route
      ?? meta.routeString
      ?? payload?.route_display
      ?? payload?.route_string
      ?? payload?.route
      ?? "",
  ).trim();

  let middleTokens = [];
  if (rawBody) {
    middleTokens = rawBody
      .toUpperCase()
      .split(/\s+/)
      .map((tok) => tok.trim())
      .filter(Boolean);
  } else if (meta.route !== undefined || meta.routeString !== undefined) {
    middleTokens = [];
  } else if (ctx.legs.length) {
    for (const leg of ctx.legs) {
      if (!leg) continue;
      if (leg.type === "fix") {
        const name = normalizeIdent(leg.name);
        if (name && middleTokens.at(-1) !== name) middleTokens.push(name);
      } else if (leg.type === "airway") {
        const entry = normalizeIdent(leg.entry);
        const airway = normalizeIdent(leg.name ?? leg.airway);
        const exit = normalizeIdent(leg.exit);
        if (entry && middleTokens.at(-1) !== entry) middleTokens.push(entry);
        if (airway) middleTokens.push(airway);
        if (exit) middleTokens.push(exit);
      } else if (leg.type === "direct") {
        const entry = normalizeIdent(leg.entry);
        const exit = normalizeIdent(leg.exit);
        if (entry && middleTokens.at(-1) !== entry) middleTokens.push(entry);
        if (exit && middleTokens.at(-1) !== exit) {
          if (middleTokens.length && middleTokens.at(-1) !== "DCT") {
            middleTokens.push("DCT");
          }
          middleTokens.push(exit);
        }
      }
    }
  } else if (ctx.points.length) {
    middleTokens = ctx.points
      .filter((pt, idx) => !(idx === 0 && pt.ident === ctx.departure) && !(idx === ctx.points.length - 1 && pt.ident === ctx.arrival))
      .map((pt) => pt.ident)
      .filter(Boolean);
  }

  // Remove accidental duplicate endpoint airports inside body tokens
  if (ctx.departure && middleTokens[0] === ctx.departure) {
    middleTokens.shift();
  }
  if (ctx.arrival && middleTokens.at(-1) === ctx.arrival) {
    middleTokens.pop();
  }

  const tokens = [];
  const pushUnique = (tok) => {
    const clean = normalizeIdent(tok);
    if (!clean) return;
    if (tokens.at(-1) === clean) return;
    tokens.push(clean);
  };

  if (includeAirports && ctx.departure) pushUnique(ctx.departure);
  if (ctx.sid && middleTokens[0] !== ctx.sid) pushUnique(ctx.sid);
  for (const tok of middleTokens) pushUnique(tok);
  if (ctx.star && tokens.at(-1) !== ctx.star) pushUnique(ctx.star);
  if (includeAirports && ctx.arrival) pushUnique(ctx.arrival);

  return tokens.join(" ");
}

function planFields({ departure, arrival, selectedProcedures, runways, alternate, airacCycle, cruiseAltitudeFt, enroute, points }) {
  return {
    departure, arrival, selectedProcedures, runways, alternate, airacCycle, cruiseAltitudeFt,
    enroute, pointIds: points.map(point => point.ident),
  };
}

// If a third party has edited the waypoints, its edits take precedence
// over optional SimNav round-trip hints in GPX, GeoJSON and PLN.
function matchesPlanHints(fields, points, departure, arrival) {
  return fields?.departure === departure && fields?.arrival === arrival
    && fields.pointIds?.length === points.length && points.every((p, i) => fields.pointIds[i] === p.ident);
}

function routeWithHints(fields, waypoints, departure, arrival) {
  if (matchesPlanHints(fields, waypoints, departure, arrival) && typeof fields.enroute === "string" && fields.enroute) {
    return fields.enroute;
  }
  return buildRouteStringFromImportedWaypoints(waypoints, departure, arrival);
}

function fmsEnroutePoints(ctx) {
  // With a named branch, retain its boundary, but not its internal fixes
  // in NUMENR. With no destination runway, preserve the explicit arrival
  // geometry instead of fabricating a DESRWY/APP.
  const { points, selectedProcedures, enroute } = ctx;
  const tokens = enroute.toUpperCase().split(/\s+/);
  let first = 1;
  let last = points.length - 2;
  if (selectedProcedures.sid) {
    while (first < last && points[first].kind === "sid" && points[first].ident !== tokens[0]) first++;
  }
  if (ctx.arrivalRunway && selectedProcedures.star) {
    while (last > first && points[last].kind === "star" && points[last].ident !== tokens.at(-1)) last--;
  }
  return points.filter((_, i) => i === 0 || i === points.length - 1 || (i >= first && i <= last));
}

// Keep optional round-trip hints in an XML comment. Older PLN readers ignore
// it, and the standard fields/waypoints still work if another app strips it.
function plnFields(text) {
  const comment = /<!--simnav-plan:(.*?)-->/.exec(text);
  if (!comment) return {};
  try { return JSON.parse(decodeURIComponent(comment[1])); }
  catch { return {}; }
}

export function exportMSFSPln(payload, meta = {}) {
  const ctx = extractRouteContext(payload, meta);
  const points = ctx.points;
  const depPt = points[0] || { ident: ctx.departure || "DEP", lat: 0, lon: 0, elevationFt: 0 };
  const arrPt = points.at(-1) || depPt;
  const dep = ctx.departure || depPt.ident;
  const arr = ctx.arrival || arrPt.ident;
  const routeType = points.length === 2 ? "Direct" : ctx.cruiseAltitudeFt >= 18000 ? "HighAlt" : "LowAlt";
  const title = `${dep} to ${arr}`;
  const descr = formatStandardRouteString(payload, meta) || title;

  const waypointsXml = points.map((pt, idx) => {
    const types = classifyWaypointType(pt);
    const isEndpoint = idx === 0 || idx === points.length - 1;
    const altFt = isEndpoint ? pt.elevationFt : ctx.cruiseAltitudeFt;
    const worldPos = formatMsfsWorldPosition(pt.lat, pt.lon, altFt);
    const airwayLine = !isEndpoint && pt.airway
      ? `\n      <ATCAirway>${xmlEscape(pt.airway)}</ATCAirway>`
      : "";
    const regionLine = pt.region
      ? `\n        <ICAORegion>${xmlEscape(pt.region)}</ICAORegion>`
      : "";
    const icaoBlock = types.msfs !== "User"
      ? `\n      <ICAO>${regionLine}\n        <ICAOIdent>${xmlEscape(pt.ident)}</ICAOIdent>\n      </ICAO>`
      : "";
    return [
      `    <ATCWaypoint id="${xmlEscape(pt.ident)}">`,
      `      <ATCWaypointType>${types.msfs}</ATCWaypointType>`,
      `      <WorldPosition>${xmlEscape(worldPos)}</WorldPosition>${airwayLine}${icaoBlock}`,
      `    </ATCWaypoint>`,
    ].join("\n");
  }).join("\n");

  const depPosXml = ctx.departureRunway
    ? `\n    <DeparturePosition>${xmlEscape(ctx.departureRunway.replace(/^RW/i, ""))}</DeparturePosition>`
    : "";

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<SimBase.Document Type="AceXML" version="1,0">`,
    `  <Descr>AceXML Document</Descr>`,
    `  <FlightPlan.FlightPlan>`,
    `    <Title>${xmlEscape(title)}</Title>`,
    `    <FPType>IFR</FPType>`,
    `    <RouteType>${routeType}</RouteType>`,
    `    <CruisingAlt>${ctx.cruiseAltitudeFt}.000</CruisingAlt>`,
    `    <DepartureID>${xmlEscape(dep)}</DepartureID>`,
    `    <DepartureLLA>${xmlEscape(formatMsfsWorldPosition(depPt.lat, depPt.lon, depPt.elevationFt))}</DepartureLLA>`,
    `    <DestinationID>${xmlEscape(arr)}</DestinationID>`,
    `    <DestinationLLA>${xmlEscape(formatMsfsWorldPosition(arrPt.lat, arrPt.lon, arrPt.elevationFt))}</DestinationLLA>`,
    `    <Descr>${xmlEscape(descr)}</Descr>${depPosXml}`,
    `    <DepartureName>${xmlEscape(ctx.departureName || dep)}</DepartureName>`,
    `    <DestinationName>${xmlEscape(ctx.arrivalName || arr)}</DestinationName>`,
    `    <AppVersion>`,
    `      <AppVersionMajor>11</AppVersionMajor>`,
    `      <AppVersionBuild>282174</AppVersionBuild>`,
    `    </AppVersion>`,
    "    <!--simnav-plan:" + encodeURIComponent(JSON.stringify(planFields(ctx))).replace(/-/g, "%2D") + "-->",
    waypointsXml,
    `  </FlightPlan.FlightPlan>`,
    `</SimBase.Document>`,
    "",
  ].join("\n");
}

export function exportXPlaneFms(payload, meta = {}) {
  const ctx = extractRouteContext(payload, meta);
  const points = fmsEnroutePoints(ctx);
  if (!ctx.airacCycle) throw new Error("FMS requires the active four-digit AIRAC cycle.");
  const lines = [
    "I",
    "1100 Version",
    `CYCLE ${ctx.airacCycle}`,
  ];
  function addProcedure(key, item) {
    if (!item) return;
    lines.push(key + " " + item.procedure);
    if (item.transition) lines.push(key + "TRANS " + item.transition);
  }
  const fromAirport = points[0]?.kind === "airport";
  const toAirport = points.at(-1)?.kind === "airport";
  if (ctx.departure) lines.push((fromAirport ? "ADEP " : "DEP ") + ctx.departure);
  if (fromAirport && ctx.departureRunway) lines.push("DEPRWY " + ctx.departureRunway);
  if (fromAirport) addProcedure("SID", ctx.selectedProcedures.sid);
  if (ctx.arrival) lines.push((toAirport ? "ADES " : "DES ") + ctx.arrival);
  if (toAirport && ctx.arrivalRunway) {
    lines.push("DESRWY " + ctx.arrivalRunway);
    addProcedure("STAR", ctx.selectedProcedures.star);
    addProcedure("APP", ctx.selectedProcedures.approach);
  }
  lines.push(`NUMENR ${points.length}`);

  points.forEach((pt, idx) => {
    const types = classifyWaypointType(pt);
    const isDep = fromAirport && idx === 0 && pt.ident === ctx.departure;
    const isArr = toAirport && idx === points.length - 1 && pt.ident === ctx.arrival;
    const via = isDep ? "ADEP" : isArr ? "ADES" : (pt.airway || "DRCT");
    const altFt = isDep || isArr ? Math.round(pt.elevationFt) : ctx.cruiseAltitudeFt;
    lines.push(`${types.xplane} ${pt.ident} ${via} ${altFt.toFixed(6)} ${pt.lat.toFixed(6)} ${pt.lon.toFixed(6)}`);
  });

  return `${lines.join("\n")}\n`;
}

export function exportPMDGRte(payload, meta = {}) {
  const ctx = extractRouteContext(payload, meta);
  const points = ctx.points;
  const lines = [
    `Generated by SimNav Studio (${formatStandardRouteString(payload, meta) || `${ctx.departure} ${ctx.arrival}`})`,
    "",
    String(points.length),
    "",
  ];

  points.forEach((pt, idx) => {
    const isDep = idx === 0;
    const isArr = idx === points.length - 1;
    const latHemi = pt.lat >= 0 ? "N" : "S";
    const lonHemi = pt.lon >= 0 ? "E" : "W";
    const latStr = Math.abs(pt.lat).toFixed(4);
    const lonStr = Math.abs(pt.lon).toFixed(4);
    const elev = Math.round(pt.elevationFt || 0);

    if (isDep || isArr) {
      lines.push(
        pt.ident,
        "1",
        isDep ? "DIRECT" : "-",
        `1 ${latHemi} ${latStr} ${lonHemi} ${lonStr} ${elev}`,
        "-----",
        isDep ? "1" : "0",
        "0",
        "",
        "1",
        String(elev),
        "-",
        "-1000000",
        "-1000000",
        "",
      );
    } else {
      lines.push(
        pt.ident,
        "5",
        pt.airway || "DIRECT",
        `1 ${latHemi} ${latStr} ${lonHemi} ${lonStr} 0`,
        "0",
        "0",
        "0",
        "",
      );
    }
  });

  return lines.join("\n");
}

export function exportRouteGpx(payload, meta = {}) {
  const ctx = extractRouteContext(payload, meta);
  const routeText = formatStandardRouteString(payload, meta);
  const name = ctx.departure && ctx.arrival ? `${ctx.departure}-${ctx.arrival}` : "SimNav Route";
  const now = new Date().toISOString();

  const rtepts = ctx.points.map((pt, idx) => {
    const isEndpoint = idx === 0 || idx === ctx.points.length - 1;
    const altFt = isEndpoint ? pt.elevationFt : ctx.cruiseAltitudeFt;
    const eleMeters = (altFt * METERS_PER_FOOT).toFixed(1);
    const cmt = pt.airway ? `      <cmt>${xmlEscape(pt.airway)}</cmt>` : "";
    return [
      `    <rtept lat="${pt.lat.toFixed(6)}" lon="${pt.lon.toFixed(6)}">`,
      `      <ele>${eleMeters}</ele>`,
      `      <name>${xmlEscape(pt.ident)}</name>`,
      cmt,
      `      <type>${xmlEscape(pt.kind)}</type>`,
      `    </rtept>`,
    ].filter(Boolean).join("\n");
  }).join("\n");

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<gpx version="1.1" creator="SimNav Studio" xmlns="http://www.topografix.com/GPX/1/1" xmlns:simnav="urn:simnav:route:1">`,
    `  <metadata>`,
    `    <name>${xmlEscape(name)}</name>`,
    `    <desc>${xmlEscape(routeText)}</desc>`,
    `    <time>${xmlEscape(now)}</time>`,
    `  </metadata>`,
    `  <rte>`,
    `    <name>${xmlEscape(name)}</name>`,
    `    <desc>${xmlEscape(routeText)}</desc>`,
    `    <extensions><simnav:plan>${xmlEscape(JSON.stringify(planFields(ctx)))}</simnav:plan></extensions>`,
    rtepts,
    `  </rte>`,
    `</gpx>`,
    "",
  ].join("\n");
}

export function exportRouteGeoJson(payload, meta = {}) {
  const ctx = extractRouteContext(payload, meta);
  const routeText = formatStandardRouteString(payload, meta);
  const features = [];

  if (ctx.points.length >= 2) {
    features.push({
      type: "Feature",
      properties: {
        kind: "route",
        departure: ctx.departure || null,
        arrival: ctx.arrival || null,
        alternate: ctx.alternate || null,
        route: routeText,
        ...planFields(ctx),
        cruise_altitude_ft: ctx.cruiseAltitudeFt,
      },
      geometry: {
        type: "LineString",
        coordinates: ctx.points.map((pt) => [
          Number(pt.lon.toFixed(6)),
          Number(pt.lat.toFixed(6)),
        ]),
      },
    });
  }

  ctx.points.forEach((pt, idx) => {
    features.push({
      type: "Feature",
      properties: {
        index: idx,
        ident: pt.ident,
        kind: pt.kind,
        name: pt.name || null,
        airway: pt.airway || null,
        elevation_ft: Math.round(pt.elevationFt || 0),
      },
      geometry: {
        type: "Point",
        coordinates: [
          Number(pt.lon.toFixed(6)),
          Number(pt.lat.toFixed(6)),
        ],
      },
    });
  });

  return `${JSON.stringify({ type: "FeatureCollection", features }, null, 2)}\n`;
}

function normalizeRunwaySelection(primary, secondary) {
  const normalized = {};
  for (const source of [secondary, primary]) {
    if (!source || typeof source !== "object" || Array.isArray(source)) continue;
    for (const [key, value] of Object.entries(source)) {
      if (value === null || value === undefined) continue;
      if (typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed) {
          normalized[key] = trimmed;
        }
      } else if (typeof value === "object") {
        normalized[key] = value;
      }
    }
  }
  return normalized;
}

function normalizeAltitudeOverridesEntries(rawOverrides) {
  if (!rawOverrides) return null;
  const rawList = rawOverrides instanceof Map
    ? Array.from(rawOverrides.entries())
    : Array.isArray(rawOverrides)
      ? rawOverrides
      : (typeof rawOverrides === "object" ? Object.entries(rawOverrides) : null);
  if (!rawList) return null;
  const entries = [];
  for (const item of rawList) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const key = String(item[0] ?? "").trim();
    const altFt = toFiniteNumber(item[1]);
    if (key && Number.isFinite(altFt)) {
      entries.push([key, altFt]);
    }
  }
  return entries;
}

function normalizeWorkspaceCalc(rawCalc) {
  if (!rawCalc || typeof rawCalc !== "object") {
    return null;
  }
  const normalized = { ...rawCalc };
  const nonNegativeNumericKeys = [
    "fuelKg",
    "zfwKg",
    "cruiseAltitudeFt",
    "cruiseMach",
    "descentRateFpm",
    "costIndex",
  ];
  for (const key of nonNegativeNumericKeys) {
    if (Object.prototype.hasOwnProperty.call(rawCalc, key)) {
      const value = toFiniteNumber(rawCalc[key]);
      if (Number.isFinite(value) && value >= 0) {
        normalized[key] = value;
      } else if (rawCalc[key] === null || rawCalc[key] === undefined || rawCalc[key] === "") {
        normalized[key] = null;
      }
    }
  }
  const rawOverrides = rawCalc.altitudeOverrides ?? rawCalc.stepOverrides;
  if (rawOverrides !== undefined) {
    const entries = normalizeAltitudeOverridesEntries(rawOverrides);
    if (entries) {
      normalized.altitudeOverrides = entries;
    }
  }
  return normalized;
}

export function exportSimNavWorkspace(snapshot = {}) {
  const data = snapshot && typeof snapshot === "object" ? snapshot : {};
  const runways = normalizeRunwaySelection(data.selectedRunways, data.runways);
  const calc = normalizeWorkspaceCalc(data.calc);
  const etops = toFiniteNumber(data.etopsMinutes);
  const workspace = {
    schema: "simnav-workspace-v1",
    airacCycle: normalizeIdent(data.airacCycle || data.current_airac),
    exported_at: data.exported_at || new Date().toISOString(),
    departure: normalizeIdent(data.departure || ""),
    arrival: normalizeIdent(data.arrival || ""),
    alternate: normalizeIdent(data.alternate || ""),
    route: String(data.route ?? "").trim(),
    avoidFixes: Array.isArray(data.avoidFixes)
      ? Array.from(new Set(data.avoidFixes.map(normalizeIdent).filter(Boolean)))
      : [],
    runways,
    selectedRunways: { ...runways },
    selectedProcedures: data.selectedProcedures && typeof data.selectedProcedures === "object"
      ? data.selectedProcedures
      : {},
    aircraft: data.aircraft ?? null,
    calc,
    etopsMinutes: Number.isFinite(etops) && etops >= 0 ? etops : 0,
    map: data.map ?? null,
  };
  return `${JSON.stringify(workspace, null, 2)}\n`;
}

function emptyImportResult(format = "unknown", error = null) {
  return {
    ok: false,
    format,
    departure: "",
    arrival: "",
    alternate: "",
    route: "",
    avoidFixes: [],
    runways: null,
    selectedRunways: null,
    selectedProcedures: null,
    aircraft: null,
    calc: null,
    workspace: null,
    points: [],
    error,
  };
}

function buildRouteStringFromImportedWaypoints(waypoints, departure, arrival) {
  const tokens = [];
  // An expanded airway has one VIA per point. Retain the entry and final
  // exit, not intermediate direct legs. Preserve repeats on different legs.
  const fixes = waypoints.slice(waypoints[0]?.ident === departure ? 1 : 0,
    waypoints.at(-1)?.ident === arrival ? -1 : undefined);
  function via(point) {
    const value = normalizeIdent(point?.airway);
    return ["DIRECT", "DCT", "DRCT", "ADEP", "ADES", "SID", "STAR", "-"].includes(value) ? "" : value;
  }
  for (let i = 0; i < fixes.length; i++) {
    const airway = via(fixes[i]);
    if (airway && tokens.length) {
      tokens.push(airway);
      while (via(fixes[i + 1]) === airway) i++;
    }
    const point = fixes[i];
    const coordinate = ["custom_fix", "user"].includes(point.kind) && !parseCoordinateWaypoint(point.ident)
      && Number.isFinite(point.lat) && Number.isFinite(point.lon);
    const ident = coordinate ? formatCoordinateWaypoint(point.lat, point.lon) : normalizeIdent(point.ident);
    if (ident && ident !== tokens.at(-1)) tokens.push(ident);
  }
  if (!tokens.length && departure && arrival && waypoints.length === 2) return "DCT";
  return tokens.join(" ");
}

function parseSimNavOrGeoJson(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return emptyImportResult("simnav", `Invalid JSON: ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object") {
    return emptyImportResult("simnav", "Empty JSON document.");
  }

  if (parsed.type === "FeatureCollection" && Array.isArray(parsed.features)) {
    const lineFeature = parsed.features.find((f) => f?.geometry?.type === "LineString");
    const pointFeatures = parsed.features.filter((f) => f?.geometry?.type === "Point");
    const points = pointFeatures.map((f, idx) => {
      const coords = f.geometry.coordinates || [];
      return normalizePoint({
        ident: f.properties?.ident || formatCoordinateWaypoint(coords[1], coords[0]),
        kind: f.properties?.kind || "fix",
        lat: coords[1],
        lon: coords[0],
        airway: f.properties?.airway || "",
        elevationFt: f.properties?.elevation_ft ?? 0,
      }, idx);
    }).filter(Boolean);
    const props = lineFeature?.properties || {};
    const departure = normalizeIdent(props.departure || (points[0]?.kind === "airport" ? points[0].ident : ""));
    const arrival = normalizeIdent(props.arrival || (points.at(-1)?.kind === "airport" ? points.at(-1).ident : ""));
    const alternate = normalizeIdent(props.alternate || "");
    if (!points.length && Array.isArray(lineFeature?.geometry?.coordinates)) {
      for (const pair of lineFeature.geometry.coordinates) {
        if (!Array.isArray(pair)) continue;
        const point = normalizePoint([pair[1], pair[0]]);
        if (point) points.push(point);
      }
      if (departure && points.length) points[0].ident = departure;
      if (arrival && points.length >= 2) points.at(-1).ident = arrival;
    }
    const hints = props.pointIds && !matchesPlanHints(props, points, departure, arrival) ? {} : props;
    const route = points.length
      ? routeWithHints(hints, points, departure, arrival)
      : formatStandardRouteString(null, { ...props, includeAirports: false });
    const cruiseAltitudeFt = toFiniteNumber(props.cruise_altitude_ft);
    return {
      ok: Boolean(departure || arrival || route || points.length),
      format: "geojson",
      departure,
      arrival,
      alternate,
      route,
      avoidFixes: [],
      ...exchangeDetails(hints, departure, arrival),
      aircraft: null,
      calc: Number.isFinite(cruiseAltitudeFt) ? { cruiseAltitudeFt } : null,
      workspace: null,
      points,
      error: (departure || arrival || route || points.length) ? null : "GeoJSON contains no route features.",
    };
  }

  const departure = normalizeIdent(parsed.departure || parsed.airports?.departure || "");
  const arrival = normalizeIdent(parsed.arrival || parsed.airports?.arrival || "");
  const alternate = normalizeIdent(parsed.alternate || parsed.airports?.alternate || "");
  const route = String(parsed.route ?? parsed.routeString ?? "").trim();
  const avoidFixes = Array.isArray(parsed.avoidFixes ?? parsed.avoid_fixes)
    ? Array.from(new Set((parsed.avoidFixes ?? parsed.avoid_fixes).map(normalizeIdent).filter(Boolean)))
    : [];
  const runways = normalizeRunwaySelection(parsed.selectedRunways, parsed.runways);
  const hasRunways = Object.keys(runways).length > 0;
  const calc = normalizeWorkspaceCalc(parsed.calc);
  const workspace = {
    ...parsed,
    runways,
    selectedRunways: { ...runways },
    calc,
  };
  const ok = Boolean(parsed.schema === "simnav-workspace-v1" || departure || arrival || route || calc || parsed.aircraft);
  return {
    ok,
    format: "simnav",
    airacCycle: normalizeIdent(parsed.airacCycle),
    departure,
    arrival,
    alternate,
    route,
    avoidFixes,
    runways: hasRunways ? { ...runways } : null,
    selectedRunways: hasRunways ? { ...runways } : null,
    selectedProcedures: parsed.selectedProcedures && typeof parsed.selectedProcedures === "object"
      ? parsed.selectedProcedures
      : null,
    aircraft: parsed.aircraft ?? null,
    calc,
    workspace,
    points: Array.isArray(parsed.points) ? parsed.points.map((pt, idx) => normalizePoint(pt, idx)).filter(Boolean) : [],
    error: ok ? null : "Unrecognized JSON workspace format.",
  };
}

function parsePln(text) {
  const departure = normalizeIdent(extractXmlTagText(text, "DepartureID"));
  const arrival = normalizeIdent(extractXmlTagText(text, "DestinationID"));
  const cruiseAlt = toFiniteNumber(extractXmlTagText(text, "CruisingAlt"));
  const depPos = normalizeIdent(extractXmlTagText(text, "DeparturePosition"));

  const blocks = extractXmlBlocks(text, "ATCWaypoint");
  const waypoints = [];
  for (const block of blocks) {
    const wpId = normalizeIdent(extractXmlAttr(block.attrs, "id"));
    const wpType = extractXmlTagText(block.inner, "ATCWaypointType").toLowerCase();
    const icaoIdent = normalizeIdent(extractXmlTagText(block.inner, "ICAOIdent"));
    const airway = normalizeIdent(extractXmlTagText(block.inner, "ATCAirway"));
    const worldPos = parseMsfsWorldPosition(extractXmlTagText(block.inner, "WorldPosition"));
    let ident = icaoIdent || wpId;
    if (wpType === "user" && worldPos && (!ident || /^WP\d+$|^USR|^TIMECLIMB|^TIMEVERT|^TIMEDSCNT|^TOC|^TOD/i.test(ident))) {
      ident = formatCoordinateWaypoint(worldPos.lat, worldPos.lon);
    }
    if (!ident) continue;
    waypoints.push({
      ident,
      kind: wpType === "airport" ? "airport" : wpType === "vor" ? "vor" : wpType === "ndb" ? "ndb" : wpType === "user" ? "custom_fix" : "fix",
      lat: worldPos?.lat ?? NaN,
      lon: worldPos?.lon ?? NaN,
      elevationFt: worldPos?.altitudeFt ?? 0,
      airway,
    });
  }

  const finalDep = departure || (waypoints[0]?.kind === "airport" ? waypoints[0].ident : "");
  const finalArr = arrival || (waypoints.length > 1 && waypoints.at(-1)?.kind === "airport" ? waypoints.at(-1).ident : "");
  const hints = plnFields(text);
  const fields = !hints?.pointIds || matchesPlanHints(hints, waypoints, finalDep, finalArr) ? hints : {};
  const route = routeWithHints(fields, waypoints, finalDep, finalArr);
  const details = exchangeDetails(fields, finalDep, finalArr);
  if (runwayIdent(depPos)) details.runways.departure = runwayIdent(depPos);
  const ok = Boolean(finalDep || finalArr || waypoints.length);
  return {
    ok,
    format: "pln",
    departure: finalDep,
    arrival: finalArr,
    alternate: normalizeIdent(fields?.alternate),
    route,
    avoidFixes: [],
    ...details,
    aircraft: null,
    calc: Number.isFinite(cruiseAlt) && cruiseAlt > 0 ? { cruiseAltitudeFt: Math.round(cruiseAlt) } : null,
    workspace: null,
    points: waypoints.filter((wp) => Number.isFinite(wp.lat) && Number.isFinite(wp.lon)),
    error: ok ? null : "Could not extract flight plan data from .pln file.",
  };
}

function parseFms(text) {
  const lines = String(text ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let departure = "";
  let arrival = "";
  let depRwy = "";
  let arrRwy = "";
  const fields = {};
  let maxCruiseAlt = 0;
  const waypoints = [];

  for (const line of lines) {
    const parts = line.split(/\s+/);
    const head = parts[0].toUpperCase();
    if ((head === "ADEP" || head === "DEP") && parts[1]) {
      departure = normalizeIdent(parts[1]);
    } else if ((head === "ADES" || head === "DES") && parts[1]) {
      arrival = normalizeIdent(parts[1]);
    } else if (head === "DEPRWY" && parts[1]) {
      depRwy = normalizeIdent(parts[1]);
    } else if (head === "DESRWY" && parts[1]) {
      arrRwy = normalizeIdent(parts[1]);
    } else if (["CYCLE", "SID", "STAR", "APP", "SIDTRANS", "STARTRANS", "APPTRANS"].includes(head)) {
      fields[head] = normalizeIdent(parts[1]);
    } else if (/^(1|2|3|11|28)$/.test(head) && parts.length >= 5) {
      const code = Number(head);
      let ident = normalizeIdent(parts[1]);
      let via = "";
      let altFt = 0;
      let lat = NaN;
      let lon = NaN;
      if (parts.length >= 6 && Number.isFinite(toFiniteNumber(parts[3])) && Number.isFinite(toFiniteNumber(parts[4])) && Number.isFinite(toFiniteNumber(parts[5]))) {
        // v1100 format: TYPE IDENT VIA ALT LAT LON
        via = normalizeIdent(parts[2]);
        altFt = toFiniteNumber(parts[3]);
        lat = toFiniteNumber(parts[4]);
        lon = normalizeLon(parts[5]);
      } else {
        // v3 format: TYPE IDENT ALT LAT LON
        altFt = toFiniteNumber(parts[2]);
        lat = toFiniteNumber(parts[3]);
        lon = normalizeLon(parts[4]);
      }
      if (code === 28 && Number.isFinite(lat) && Number.isFinite(lon) && !parseCoordinateWaypoint(ident)) {
        ident = formatCoordinateWaypoint(lat, lon);
      }
      if (code === 1 && !departure && waypoints.length === 0) departure = ident;
      if (code !== 1 && Number.isFinite(altFt) && altFt > maxCruiseAlt) {
        maxCruiseAlt = altFt;
      }
      waypoints.push({
        ident,
        kind: code === 1 ? "airport" : code === 3 ? "vor" : code === 2 ? "ndb" : code === 28 ? "custom_fix" : "fix",
        lat,
        lon,
        elevationFt: Number.isFinite(altFt) ? altFt : 0,
        airway: via,
      });
    }
  }

  if (!arrival && waypoints.length > 1 && waypoints.at(-1).kind === "airport") {
    arrival = waypoints.at(-1).ident;
  }
  const route = buildRouteStringFromImportedWaypoints(waypoints, departure, arrival);
  const ok = Boolean(departure || arrival || waypoints.length);

  return {
    ok,
    format: "fms",
    departure,
    arrival,
    alternate: "",
    route,
    avoidFixes: [],
    ...exchangeDetails({
      runways: { departure: depRwy, arrival: arrRwy },
      airacCycle: fields.CYCLE,
      selectedProcedures: {
        sid: { procedure: fields.SID, transition: fields.SIDTRANS },
        star: { procedure: fields.STAR, transition: fields.STARTRANS },
        approach: { procedure: fields.APP, transition: fields.APPTRANS },
      },
    }, departure, arrival),
    aircraft: null,
    calc: maxCruiseAlt >= 1000 ? { cruiseAltitudeFt: Math.round(maxCruiseAlt) } : null,
    workspace: null,
    points: waypoints.filter((wp) => Number.isFinite(wp.lat) && Number.isFinite(wp.lon)),
    error: ok ? null : "Could not parse X-Plane .fms waypoints.",
  };
}

function parsePmdgRte(text) {
  const lines = String(text ?? "").split(/\r?\n/).map((line) => line.trim());
  const coordRegex = /^\d+\s+([NS])\s+(\d+(?:\.\d+)?)\s+([EW])\s+(\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/i;
  const waypoints = [];

  for (let i = 0; i < lines.length; i += 1) {
    const match = coordRegex.exec(lines[i]);
    if (!match) continue;
    const lat = Number(match[2]) * (match[1].toUpperCase() === "S" ? -1 : 1);
    const lon = normalizeLon(Number(match[4]) * (match[3].toUpperCase() === "W" ? -1 : 1));
    const elev = toFiniteNumber(match[5]) || 0;
    const via = normalizeIdent(lines[i - 1] || "");
    const typeNum = Number(lines[i - 2]);
    const ident = normalizeIdent(lines[i - 3] || "");
    if (!ident || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    waypoints.push({
      ident,
      kind: typeNum === 1 ? "airport" : "fix",
      lat,
      lon,
      elevationFt: elev,
      airway: via === "DIRECT" || via === "-" ? "" : via,
    });
  }

  const departure = waypoints[0]?.kind === "airport" ? waypoints[0].ident : (waypoints[0]?.ident || "");
  const arrival = waypoints.length > 1 && waypoints.at(-1)?.kind === "airport"
    ? waypoints.at(-1).ident
    : (waypoints.length > 1 ? waypoints.at(-1).ident : "");
  const route = buildRouteStringFromImportedWaypoints(waypoints, departure, arrival);
  const ok = Boolean(waypoints.length);

  return {
    ok,
    format: "rte",
    departure,
    arrival,
    alternate: "",
    route,
    avoidFixes: [],
    selectedProcedures: null,
    aircraft: null,
    calc: null,
    workspace: null,
    points: waypoints,
    error: ok ? null : "Could not parse PMDG .rte waypoints.",
  };
}

function parseGpxRoute(text) {
  let blocks = extractXmlBlocks(text, "rtept");
  if (!blocks.length) blocks = extractXmlBlocks(text, "wpt");
  if (!blocks.length) blocks = extractXmlBlocks(text, "trkpt");

  const waypoints = [];
  for (const block of blocks) {
    const lat = toFiniteNumber(extractXmlAttr(block.attrs, "lat"));
    const lon = normalizeLon(extractXmlAttr(block.attrs, "lon"));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) continue;
    const name = normalizeIdent(extractXmlTagText(block.inner, "name"));
    const type = extractXmlTagText(block.inner, "type").toLowerCase();
    const airway = normalizeIdent(extractXmlTagText(block.inner, "cmt"));
    const eleMeters = toFiniteNumber(extractXmlTagText(block.inner, "ele"));
    const ident = name || formatCoordinateWaypoint(lat, lon);
    waypoints.push({
      ident,
      kind: type || (/^[A-Z]{4}$/.test(ident) ? "airport" : "fix"),
      lat,
      lon,
      elevationFt: Number.isFinite(eleMeters) ? Math.round(eleMeters * FEET_PER_METER) : 0,
      airway,
    });
  }

  const rteBlocks = extractXmlBlocks(text, "rte");
  const rteDesc = rteBlocks[0] ? extractXmlTagText(rteBlocks[0].inner, "desc") : "";
  const rteName = rteBlocks[0] ? extractXmlTagText(rteBlocks[0].inner, "name") : extractXmlTagText(text, "name");
  let departure = "";
  let arrival = "";
  const pairMatch = /^([A-Z0-9]{4})\s*[-–to/]+\s*([A-Z0-9]{4})$/i.exec(rteName.trim());
  if (pairMatch) {
    departure = normalizeIdent(pairMatch[1]);
    arrival = normalizeIdent(pairMatch[2]);
  }
  if (!departure && waypoints.length && (waypoints[0].kind === "airport" || /^[A-Z]{4}$/.test(waypoints[0].ident))) {
    departure = waypoints[0].ident;
  }
  if (!arrival && waypoints.length > 1 && (waypoints.at(-1).kind === "airport" || /^[A-Z]{4}$/.test(waypoints.at(-1).ident))) {
    arrival = waypoints.at(-1).ident;
  }

  let fields = null;
  const encoded = extractXmlTagText(rteBlocks[0]?.inner, "simnav:plan");
  if (encoded) {
    try { fields = JSON.parse(encoded); } catch { /* Ordinary GPX points remain usable. */ }
  }
  if (fields?.pointIds && !matchesPlanHints(fields, waypoints, departure, arrival)) fields = null;
  const route = waypoints.length ? routeWithHints(fields, waypoints, departure, arrival)
    : formatStandardRouteString(null, { departure, arrival, route: rteDesc, includeAirports: false });
  const ok = Boolean(waypoints.length || (departure && arrival));
  return {
    ok,
    format: "gpx",
    departure,
    arrival,
    alternate: normalizeIdent(fields?.alternate),
    route,
    avoidFixes: [],
    ...exchangeDetails(fields, departure, arrival),
    aircraft: null,
    calc: Number.isFinite(fields?.cruiseAltitudeFt) ? { cruiseAltitudeFt: fields.cruiseAltitudeFt } : null,
    workspace: null,
    points: waypoints,
    error: ok ? null : "GPX file contains no route waypoints.",
  };
}

export function parseImportedFlightPlan(filename = "", text = "") {
  const rawText = String(text ?? "").replace(/^\uFEFF/, "").trim();
  if (!rawText) {
    return emptyImportResult("unknown", "Imported flight plan file is empty.");
  }

  const ext = String(filename ?? "").trim().toLowerCase().split(".").pop() || "";

  // Format detection by extension first, then content sniffing
  if (ext === "simnav" || ext === "json" || ext === "geojson" || rawText.startsWith("{")) {
    return parseSimNavOrGeoJson(rawText);
  }
  if (ext === "pln" || /<FlightPlan\.FlightPlan\b|<ATCWaypoint\b/i.test(rawText)) {
    return parsePln(rawText);
  }
  if (ext === "gpx" || /<gpx\b/i.test(rawText)) {
    return parseGpxRoute(rawText);
  }
  if (ext === "fms" || (/^[IA]\s*[\r\n]+\s*(?:1100|3)\s+Version/i.test(rawText) || /\bNUMENR\b/i.test(rawText))) {
    return parseFms(rawText);
  }
  if (ext === "rte" || /^\d+\s+[NS]\s+\d+\.\d+\s+[EW]\s+\d+\.\d+/m.test(rawText)) {
    return parsePmdgRte(rawText);
  }

  return emptyImportResult("unknown", `Unsupported flight plan format${ext ? ` (.${ext})` : ""}.`);
}

export function computeRunwayWind(runwayBearingDeg, windDirDeg, windSpeedKt, windGustKt = null) {
  const rwy = toFiniteNumber(runwayBearingDeg);
  const speed = toFiniteNumber(windSpeedKt);
  const dir = toFiniteNumber(windDirDeg);
  const gust = toFiniteNumber(windGustKt);

  if (!Number.isFinite(rwy) || !Number.isFinite(speed) || speed < 0) {
    return {
      valid: false,
      headwindKt: 0,
      crosswindKt: 0,
      crosswindSide: "",
      isTailwind: false,
      favorable: false,
      label: "",
    };
  }

  if (speed < 0.5) {
    return {
      valid: true,
      headwindKt: 0,
      crosswindKt: 0,
      crosswindSide: "",
      isTailwind: false,
      favorable: true,
      label: "CALM",
    };
  }

  if (!Number.isFinite(dir)) {
    const roundedSpeed = Math.round(speed);
    const gustTag = Number.isFinite(gust) && gust > speed + 0.5 ? ` G${Math.round(gust)}` : "";
    return {
      valid: true,
      headwindKt: 0,
      crosswindKt: roundedSpeed,
      crosswindSide: "",
      isTailwind: false,
      favorable: roundedSpeed <= 10,
      label: `VRB ${roundedSpeed}kt${gustTag}`,
    };
  }

  const normalizedRwy = ((rwy % 360) + 360) % 360;
  const normalizedDir = ((dir % 360) + 360) % 360;
  // Signed relative wind angle in [-180, 180]: + = from right, - = from left
  const diffDeg = ((((normalizedDir - normalizedRwy) % 360) + 540) % 360) - 180;
  const diffRad = (diffDeg * Math.PI) / 180;

  const rawHeadwind = speed * Math.cos(diffRad);
  const rawCrosswind = speed * Math.sin(diffRad);
  const headwindKt = Math.round(rawHeadwind * 10) / 10;
  const crosswindKt = Math.round(Math.abs(rawCrosswind) * 10) / 10;
  const crosswindSide = crosswindKt >= 0.5 ? (rawCrosswind > 0 ? "R" : "L") : "";
  const isTailwind = headwindKt < -0.5;
  const favorable = !isTailwind && crosswindKt <= 15;

  const hwRounded = Math.round(Math.abs(headwindKt));
  const xwRounded = Math.round(crosswindKt);
  const axialLabel = isTailwind ? `TW ${hwRounded}kt` : `HW ${hwRounded}kt`;
  const xwLabel = xwRounded > 0
    ? ` · XW ${xwRounded}kt${crosswindSide ? ` ${crosswindSide}` : ""}`
    : "";
  const gustLabel = Number.isFinite(gust) && gust > speed + 0.5
    ? ` G${Math.round(gust)}`
    : "";

  return {
    valid: true,
    headwindKt,
    crosswindKt,
    crosswindSide,
    isTailwind,
    favorable,
    label: `${axialLabel}${xwLabel}${gustLabel}`,
  };
}

function greatCircleDistanceNm(pointA, pointB) {
  const lat1 = toFiniteNumber(pointA?.lat);
  const lat2 = toFiniteNumber(pointB?.lat);
  const lon1 = normalizeLon(pointA?.originalLon ?? pointA?.lon);
  const lon2 = normalizeLon(pointB?.originalLon ?? pointB?.lon);
  if (![lat1, lat2, lon1, lon2].every(Number.isFinite)) {
    return 0;
  }
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(normalizeLon(lon2 - lon1));
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const a = sinDLat * sinDLat + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinDLon * sinDLon;
  return EARTH_RADIUS_NM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function initialBearingDeg(pointA, pointB) {
  const lat1 = toFiniteNumber(pointA?.lat);
  const lat2 = toFiniteNumber(pointB?.lat);
  const lon1 = normalizeLon(pointA?.originalLon ?? pointA?.lon);
  const lon2 = normalizeLon(pointB?.originalLon ?? pointB?.lon);
  if (![lat1, lat2, lon1, lon2].every(Number.isFinite)) {
    return null;
  }
  const toRad = (deg) => (deg * Math.PI) / 180;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const lambda = toRad(normalizeLon(lon2 - lon1));
  const y = Math.sin(lambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(lambda);
  if (Math.hypot(x, y) < 1e-12) {
    return null;
  }
  return (((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}

function latLonToUnitVector(latDeg, lonDeg) {
  const latRad = (latDeg * Math.PI) / 180;
  const lonRad = (lonDeg * Math.PI) / 180;
  const cosLat = Math.cos(latRad);
  return [
    cosLat * Math.cos(lonRad),
    cosLat * Math.sin(lonRad),
    Math.sin(latRad),
  ];
}

function unitVectorToLatLon(vec) {
  const [x, y, z] = vec;
  const lat = (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI;
  const lon = normalizeLon((Math.atan2(y, x) * 180) / Math.PI);
  return { lat, lon };
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm3(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function angularDistanceRad(u, v) {
  const c = cross3(u, v);
  return Math.atan2(norm3(c), clamp(dot3(u, v), -1, 1));
}

function normalizeRouteProgressPoint(raw) {
  if (!raw) return null;
  if (Array.isArray(raw) && raw.length >= 2) {
    const lat = toFiniteNumber(raw[0]);
    const lon = normalizeLon(raw[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) {
      return null;
    }
    return { lat, lon, distanceNm: NaN };
  }
  if (typeof raw === "object") {
    const lat = toFiniteNumber(raw.lat ?? raw.latitude ?? raw.airport_ref_latitude);
    const lon = normalizeLon(raw.originalLon ?? raw.lon ?? raw.longitude ?? raw.airport_ref_longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) {
      return null;
    }
    const distanceNm = toFiniteNumber(raw.distanceNm);
    return { lat, lon, distanceNm };
  }
  return null;
}

function bearingOnGreatCircleSegment(aPt, bPt, projectedPt, ratio) {
  if (ratio < 0.9999 && projectedPt) {
    const forward = initialBearingDeg(projectedPt, bPt);
    if (Number.isFinite(forward)) return forward;
  }
  if (ratio > 0.0001) {
    const reverse = initialBearingDeg(bPt, aPt);
    if (Number.isFinite(reverse)) return (reverse + 180) % 360;
  }
  return initialBearingDeg(aPt, bPt);
}

function projectOntoGreatCircleSegment(pVec, aVec, bVec, aPt, bPt) {
  const nRaw = cross3(aVec, bVec);
  const nLen = norm3(nRaw);
  const delta = Math.atan2(nLen, clamp(dot3(aVec, bVec), -1, 1));
  if (delta < 1e-9 || nLen < 1e-12) {
    return {
      t: 0,
      crossTrackNm: angularDistanceRad(pVec, aVec) * EARTH_RADIUS_NM,
      segmentBearingDeg: initialBearingDeg(aPt, bPt),
    };
  }
  const n = [nRaw[0] / nLen, nRaw[1] / nLen, nRaw[2] / nLen];
  const pDotN = dot3(pVec, n);
  const projRaw = [
    pVec[0] - pDotN * n[0],
    pVec[1] - pDotN * n[1],
    pVec[2] - pDotN * n[2],
  ];
  const projLen = norm3(projRaw);

  let t = 0;
  let nearestVec = aVec;
  let projectedPt = aPt;
  if (projLen >= 1e-12) {
    const uProj = [projRaw[0] / projLen, projRaw[1] / projLen, projRaw[2] / projLen];
    const e2Raw = cross3(n, aVec);
    const e2Len = norm3(e2Raw) || 1;
    const e2 = [e2Raw[0] / e2Len, e2Raw[1] / e2Len, e2Raw[2] / e2Len];
    const theta = Math.atan2(dot3(uProj, e2), dot3(uProj, aVec));
    if (theta >= 0 && theta <= delta) {
      t = clamp(theta / delta, 0, 1);
      nearestVec = uProj;
      projectedPt = unitVectorToLatLon(uProj);
    } else {
      const dotA = dot3(pVec, aVec);
      const dotB = dot3(pVec, bVec);
      if (dotB > dotA) {
        t = 1;
        nearestVec = bVec;
        projectedPt = bPt;
      } else {
        t = 0;
        nearestVec = aVec;
        projectedPt = aPt;
      }
    }
  } else {
    const dotA = dot3(pVec, aVec);
    const dotB = dot3(pVec, bVec);
    if (dotB > dotA) {
      t = 1;
      nearestVec = bVec;
      projectedPt = bPt;
    }
  }

  return {
    t,
    crossTrackNm: angularDistanceRad(pVec, nearestVec) * EARTH_RADIUS_NM,
    segmentBearingDeg: bearingOnGreatCircleSegment(aPt, bPt, projectedPt, t),
  };
}

// Cache finite great-circle arcs for Flight Log. No heading/continuity
// penalties: the reported error is to the actual closest reference leg.
export function prepareTrackReference(points, startsRun) {
  const vectors = points.map(p => latLonToUnitVector(p.lat, p.lon));
  const legs = [];
  let distanceM = 0;
  const radius = EARTH_RADIUS_NM * 1852;
  for (let i = 1; i < points.length; i++) {
    const a = vectors[i - 1], b = vectors[i];
    if (startsRun(points[i - 1], points[i])) continue;
    const normal = cross3(a, b);
    const length = norm3(normal);
    if (!(length > 1e-12)) continue;
    const angle = Math.atan2(length, dot3(a, b));
    const n = normal.map(x => x / length);
    legs.push({ i, a, b, n, forward: cross3(n, a), back: cross3(b, n), angle });
    distanceM += angle * radius;
  }
  // A spherical arc never leaves the chord's bounding box expanded by
  // its sagitta. Index consecutive arcs in 3D so the same pruning works
  // over the poles and at ±180°, without sampling away a short excursion.
  function build(start, end) {
    const node = { start, end, low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] };
    if (end - start > 12) {
      const mid = (start + end) >>> 1;
      node.left = build(start, mid);
      node.right = build(mid, end);
      for (let axis = 0; axis < 3; axis++) {
        node.low[axis] = Math.min(node.left.low[axis], node.right.low[axis]);
        node.high[axis] = Math.max(node.left.high[axis], node.right.high[axis]);
      }
    } else {
      for (let index = start; index < end; index++) {
        const { a, b, angle } = legs[index];
        const margin = 1 - Math.cos(angle / 2);
        for (let axis = 0; axis < 3; axis++) {
          node.low[axis] = Math.min(node.low[axis], Math.min(a[axis], b[axis]) - margin);
          node.high[axis] = Math.max(node.high[axis], Math.max(a[axis], b[axis]) + margin);
        }
      }
    }
    return node;
  }
  const root = build(0, legs.length);
  function bound(p, node) {
    let square = 0;
    for (let axis = 0; axis < 3; axis++) {
      const outside = Math.max(0, node.low[axis] - p[axis], p[axis] - node.high[axis]);
      square += outside * outside;
    }
    return 1 - square / 2 + 1e-14;
  }
  function nearest(point) {
    const p = latLonToUnitVector(point.lat, point.lon);
    let best = null;
    let maxDot = -Infinity;
    let bestIndex = Infinity;
    function consider(leg) {
      const { i, a, b, n, forward, back, angle } = leg;
      const height = dot3(p, n);
      const along = dot3(p, forward);
      const inside = along >= 0 && dot3(p, back) >= 0;
      const da = dot3(p, a), db = dot3(p, b);
      const score = inside ? Math.sqrt(Math.max(0, 1 - height * height)) : Math.max(da, db);
      if (score < maxDot || (score === maxDot && i >= bestIndex)) return;
      maxDot = score;
      bestIndex = i;
      const t = inside ? clamp(Math.atan2(along, da) / angle, 0, 1) : (da >= db ? 0 : 1);
      const error = inside ? Math.asin(clamp(Math.abs(height), 0, 1)) : angularDistanceRad(p, t === 0 ? a : b);
      // Rank by distance to the finite leg. An overshoot along its great
      // circle is not a deviation to the right.
      const distanceM = error * radius;
      const absM = Math.asin(clamp(Math.abs(height), 0, 1)) * radius;
      const from = points[i - 1].altitudeM, to = points[i].altitudeM;
      let altM = null;
      if (Number.isFinite(from) && Number.isFinite(to)) altM = from + t * (to - from);
      else if (t === 0 && Number.isFinite(from)) altM = from;
      else if (t === 1 && Number.isFinite(to)) altM = to;
      best = {
        distanceM, absM, signedM: height > 0 ? -absM : absM, altM,
        outside: !inside, endpointM: inside ? null : distanceM,
      };
    }
    function visit(node, upper) {
      if (upper < maxDot) return;
      if (!node.left) {
        for (let i = node.start; i < node.end; i++) consider(legs[i]);
        return;
      }
      const left = bound(p, node.left), right = bound(p, node.right);
      if (left >= right) {
        visit(node.left, left);
        visit(node.right, right);
      } else {
        visit(node.right, right);
        visit(node.left, left);
      }
    }
    visit(root, 1);
    return best;
  }
  return { distanceM, nearest };
}

function slerpLatLon(aVec, bVec, ratio) {
  const dot = clamp(dot3(aVec, bVec), -1, 1);
  const omega = Math.acos(dot);
  if (!Number.isFinite(omega) || omega < 1e-7) {
    return unitVectorToLatLon(aVec);
  }
  const sinOmega = Math.sin(omega);
  const wA = Math.sin((1 - ratio) * omega) / sinOmega;
  const wB = Math.sin(ratio * omega) / sinOmega;
  return unitVectorToLatLon([
    wA * aVec[0] + wB * bVec[0],
    wA * aVec[1] + wB * bVec[1],
    wA * aVec[2] + wB * bVec[2],
  ]);
}

function invalidRouteProgress() {
  return {
    valid: false,
    alongNm: 0,
    totalNm: 0,
    remainingNm: 0,
    legIndex: -1,
    crossTrackNm: Infinity,
    segmentBearingDeg: null,
  };
}

export function prepareRouteProgress(routePoints) {
  if (!Array.isArray(routePoints) || routePoints.length < 2) {
    return null;
  }
  const pts = routePoints.map(normalizeRouteProgressPoint).filter(Boolean);
  if (pts.length < 2) {
    return null;
  }

  let useExplicitDistances = Number.isFinite(pts[0].distanceNm) && pts[0].distanceNm >= 0;
  if (useExplicitDistances) {
    for (let i = 1; i < pts.length; i += 1) {
      if (!Number.isFinite(pts[i].distanceNm) || pts[i].distanceNm < pts[i - 1].distanceNm - 1e-6) {
        useExplicitDistances = false;
        break;
      }
    }
    if (useExplicitDistances && pts[pts.length - 1].distanceNm <= 0) {
      useExplicitDistances = false;
    }
  }

  const cumulativeNm = new Array(pts.length);
  if (useExplicitDistances) {
    for (let i = 0; i < pts.length; i += 1) {
      cumulativeNm[i] = Math.max(0, pts[i].distanceNm);
    }
  } else {
    cumulativeNm[0] = 0;
    for (let i = 1; i < pts.length; i += 1) {
      cumulativeNm[i] = cumulativeNm[i - 1] + greatCircleDistanceNm(pts[i - 1], pts[i]);
    }
  }

  const totalNm = cumulativeNm[pts.length - 1];
  if (!Number.isFinite(totalNm) || totalNm <= 0) {
    return null;
  }

  const unitVecs = pts.map(point => latLonToUnitVector(point.lat, point.lon));
  return { points: pts, cumulativeNm, totalNm, unitVecs };
}

export function resolveAlongRouteProgress(
  routePoints,
  aircraftPos,
  { demoProgressNm = null, headingDeg = null, prevDistanceNm = null } = {},
) {
  const track = Array.isArray(routePoints) ? prepareRouteProgress(routePoints) : routePoints;
  if (!track?.points || !track.cumulativeNm || !track.unitVecs) return invalidRouteProgress();
  const { points: pts, cumulativeNm, totalNm, unitVecs } = track;
  const pos = normalizeRouteProgressPoint(aircraftPos);
  const demoNm = toFiniteNumber(demoProgressNm);
  if (Number.isFinite(demoNm)) {
    const alongNm = clamp(demoNm, 0, totalNm);
    const remainingNm = Math.max(0, totalNm - alongNm);
    let low = 1;
    let high = cumulativeNm.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (cumulativeNm[middle] < alongNm) low = middle + 1;
      else high = middle;
    }
    let legIndex = low - 1;
    while (legIndex < pts.length - 2 && cumulativeNm[legIndex + 1] === cumulativeNm[legIndex]) legIndex++;
    const segStart = cumulativeNm[legIndex];
    const segSpan = cumulativeNm[legIndex + 1] - segStart;
    const ratio = segSpan > 1e-9 ? clamp((alongNm - segStart) / segSpan, 0, 1) : 0;
    const aVec = unitVecs[legIndex];
    const bVec = unitVecs[legIndex + 1];
    const interpPt = slerpLatLon(aVec, bVec, ratio);
    const segmentBearingDeg = bearingOnGreatCircleSegment(pts[legIndex], pts[legIndex + 1], interpPt, ratio);
    let crossTrackNm = 0;
    if (pos) {
      const pVec = latLonToUnitVector(pos.lat, pos.lon);
      crossTrackNm = projectOntoGreatCircleSegment(pVec, aVec, bVec, pts[legIndex], pts[legIndex + 1]).crossTrackNm;
    }
    return {
      valid: true,
      alongNm,
      totalNm,
      remainingNm,
      legIndex,
      crossTrackNm,
      segmentBearingDeg,
      position: interpPt,
    };
  }

  if (!pos) {
    return invalidRouteProgress();
  }

  const pVec = latLonToUnitVector(pos.lat, pos.lon);
  const hdg = toFiniteNumber(headingDeg);
  const prevDist = toFiniteNumber(prevDistanceNm);

  let best = null;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const segStart = cumulativeNm[i];
    const segEnd = cumulativeNm[i + 1];
    const segSpan = segEnd - segStart;
    if (segSpan <= 1e-9 && pts.length > 2) {
      continue;
    }
    const proj = projectOntoGreatCircleSegment(pVec, unitVecs[i], unitVecs[i + 1], pts[i], pts[i + 1]);
    const alongNm = segStart + segSpan * proj.t;

    let headingPenaltyNm = 0;
    if (Number.isFinite(hdg) && Number.isFinite(proj.segmentBearingDeg)) {
      const diffDeg = Math.abs((((hdg - proj.segmentBearingDeg) % 360) + 540) % 360 - 180);
      const diffRad = (diffDeg * Math.PI) / 180;
      headingPenaltyNm = ((1 - Math.cos(diffRad)) / 2) * 24;
    }

    let continuityPenaltyNm = 0;
    if (Number.isFinite(prevDist)) {
      const deltaNm = alongNm - prevDist;
      if (deltaNm >= 0) {
        continuityPenaltyNm = Math.min(18, deltaNm * 0.015);
      } else {
        const backNm = -deltaNm;
        continuityPenaltyNm = backNm <= 1.5
          ? backNm * 0.05
          : Math.min(24, 1.5 + backNm * 0.045);
      }
    }

    const score = proj.crossTrackNm + headingPenaltyNm + continuityPenaltyNm;
    if (!best || score < best.score - 1e-9) {
      best = {
        score,
        alongNm,
        legIndex: i,
        crossTrackNm: proj.crossTrackNm,
        segmentBearingDeg: proj.segmentBearingDeg,
      };
    }
  }

  if (!best) {
    return invalidRouteProgress();
  }

  const clampedAlongNm = clamp(best.alongNm, 0, totalNm);
  return {
    valid: true,
    alongNm: clampedAlongNm,
    totalNm,
    remainingNm: Math.max(0, totalNm - clampedAlongNm),
    legIndex: best.legIndex,
    crossTrackNm: best.crossTrackNm,
    segmentBearingDeg: best.segmentBearingDeg,
  };
}

export function computeRouteCorridorBounds(points, radiusNm = 50) {
  if (!Array.isArray(points) || !points.length) {
    return null;
  }
  const normalized = points
    .map((pt, idx) => normalizePoint(pt, idx))
    .filter((pt) => pt && Number.isFinite(pt.lat) && Number.isFinite(pt.lon));
  if (!normalized.length) {
    return null;
  }

  const safeRadiusNm = Math.max(0, toFiniteNumber(radiusNm) || 0);
  const latPadDeg = safeRadiusNm / NM_PER_DEG_LAT;

  // Unwrap longitudes sequentially along legs to follow shortest wrapped span across the antimeridian
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let prevLon = normalized[0].lon;

  for (const pt of normalized) {
    let unwrappedLon = pt.lon;
    while (unwrappedLon - prevLon > 180) unwrappedLon -= 360;
    while (unwrappedLon - prevLon < -180) unwrappedLon += 360;
    prevLon = unwrappedLon;

    const paddedAbsLat = Math.abs(pt.lat) + latPadDeg;
    const lonPadDeg = paddedAbsLat >= 89.5
      ? 180
      : Math.min(
          180,
          safeRadiusNm / (NM_PER_DEG_LAT * Math.max(0.0087266, Math.cos((paddedAbsLat * Math.PI) / 180))),
        );

    minLat = Math.min(minLat, pt.lat - latPadDeg);
    maxLat = Math.max(maxLat, pt.lat + latPadDeg);
    minLon = Math.min(minLon, unwrappedLon - lonPadDeg);
    maxLon = Math.max(maxLon, unwrappedLon + lonPadDeg);
  }

  const rawMinLat = clamp(minLat, -90, 90);
  const rawMaxLat = clamp(maxLat, -90, 90);
  const polarUnsupported = rawMinLat >= MERCATOR_MAX_LAT || rawMaxLat <= -MERCATOR_MAX_LAT;
  const polarClipped = !polarUnsupported && (rawMaxLat > MERCATOR_MAX_LAT || rawMinLat < -MERCATOR_MAX_LAT);

  const south = polarUnsupported
    ? Number(rawMinLat.toFixed(4))
    : Number(clamp(rawMinLat, -MERCATOR_MAX_LAT, MERCATOR_MAX_LAT).toFixed(4));
  const north = polarUnsupported
    ? Number(rawMaxLat.toFixed(4))
    : Number(clamp(rawMaxLat, -MERCATOR_MAX_LAT, MERCATOR_MAX_LAT).toFixed(4));

  let west;
  let east;
  let crossesAntimeridian = false;
  let candidateBoxes = [];

  if (maxLon - minLon >= 359.5) {
    west = -180;
    east = 180;
    candidateBoxes = [{ south, west: -180, north, east: 180 }];
  } else if (minLon < -180 || maxLon > 180) {
    const normWest = Number(clamp(normalizeLon(minLon), -180, 180).toFixed(4));
    const normEast = Number(clamp(normalizeLon(maxLon), -180, 180).toFixed(4));
    if (normWest > normEast) {
      if (normWest < 180) {
        candidateBoxes.push({ south, west: normWest, north, east: 180 });
      }
      if (normEast > -180) {
        candidateBoxes.push({ south, west: -180, north, east: normEast });
      }
      if (candidateBoxes.length === 2) {
        west = normWest;
        east = normEast;
        crossesAntimeridian = true;
      } else if (candidateBoxes.length === 1) {
        west = candidateBoxes[0].west;
        east = candidateBoxes[0].east;
      } else {
        west = -180;
        east = -180;
        candidateBoxes = [{ south, west: -180, north, east: -180 }];
      }
    } else {
      west = normWest;
      east = normEast;
      candidateBoxes = [{ south, west, north, east }];
    }
  } else {
    west = Number(clamp(minLon, -180, 180).toFixed(4));
    east = Number(clamp(maxLon, -180, 180).toFixed(4));
    candidateBoxes = [{ south, west, north, east }];
  }

  const boxes = polarUnsupported ? [] : candidateBoxes;

  return {
    south,
    west,
    north,
    east,
    boxes,
    crossesAntimeridian,
    polarUnsupported,
    polarClipped,
  };
}
