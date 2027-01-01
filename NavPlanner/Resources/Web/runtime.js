(() => {
  "use strict";

  const webKitHandler = () => window.webkit?.messageHandlers?.navplanner
    ?? window.webkit?.messageHandlers?.simnavBridge
    ?? null;
  const isWebKit = () => Boolean(webKitHandler());
  const isHTTP = () => window.location.protocol === "http:" || window.location.protocol === "https:";
  const unsafeMethods = new Set(["POST", "PUT", "PATCH", "DELETE"]);

  function writeToken() {
    const token = document.querySelector('meta[name="simnav-write-token"]')?.content || "";
    return token === "__SIMNAV_WRITE_TOKEN__" ? "" : token;
  }

  function authorizeFetchOptions(options = {}) {
    const authorized = { ...options };
    const method = String(authorized.method || "GET").toUpperCase();
    const token = writeToken();
    if (token && unsafeMethods.has(method)) {
      const headers = new Headers(authorized.headers || {});
      headers.set("X-SimNav-Token", token);
      authorized.headers = headers;
    }
    return authorized;
  }

  function postEvent(type, payload = {}) {
    const handler = webKitHandler();
    if (handler) {
      handler.postMessage({ type, payload });
      return true;
    }
    window.dispatchEvent(new CustomEvent("simnav-runtime-event", {
      detail: { type, payload },
    }));
    if (type === "runtimeDiagnostic") {
      const level = payload.level === "error" ? "error" : "warn";
      console[level](payload.message || "SimNav runtime diagnostic", payload);
    }
    return false;
  }

  for (const payload of window.__simnavEarlyDiagnostics || []) postEvent("runtimeDiagnostic", payload);
  delete window.__simnavEarlyDiagnostics;

  function filePickerTypes(kind) {
    if (kind === "flight-log") {
      return { accept: ".simnavlog,.gpx,.kml,.csv,application/gpx+xml,application/vnd.google-earth.kml+xml,text/csv" };
    }
    if (kind === "database") {
      return {
        accept: ".s3db,.sqlite,.sqlite3,.db,application/vnd.sqlite3,application/octet-stream",
        types: [{
          description: "SQLite navigation database",
          accept: {
            "application/octet-stream": [".s3db", ".sqlite", ".sqlite3", ".db"],
          },
        }],
      };
    }
    if (kind === "offline-map") {
      return {
        accept: ".pmtiles,.mbtiles,.sqlite,.sqlite3,application/vnd.sqlite3,application/octet-stream",
        types: [{
          description: "Offline map package",
          accept: {
            "application/octet-stream": [".pmtiles", ".mbtiles", ".sqlite", ".sqlite3"],
          },
        }],
      };
    }
    if (kind === "flight-plan") {
      return {
        accept: ".pln,.fms,.rte,.gpx,.geojson,.simnav,.json,application/geo+json,application/json,application/xml,text/xml,text/plain",
        types: [{
          description: "Flight plan or SimNav workspace",
          accept: {
            "application/octet-stream": [".pln", ".fms", ".rte", ".gpx", ".geojson", ".simnav", ".json"],
          },
        }],
      };
    }
    return {
      accept: ".gpx,.csv,.kml,application/gpx+xml,application/vnd.google-earth.kml+xml,application/xml,text/xml,text/csv",
      types: [{
        description: "Flight track (GPX, FR24 CSV, or KML)",
        accept: {
          "application/octet-stream": [".gpx", ".csv", ".kml"],
        },
      }],
    };
  }

  async function chooseFile(kind) {
    const picker = filePickerTypes(kind);
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = picker.accept;
      input.hidden = true;
      document.body.appendChild(input);
      let settled = false;
      let cancelFallbackTimer = 0;
      const supportsCancelEvent = "oncancel" in input;
      const finish = (file) => {
        if (settled) {
          return;
        }
        settled = true;
        if (cancelFallbackTimer) {
          window.clearTimeout(cancelFallbackTimer);
          cancelFallbackTimer = 0;
        }
        window.removeEventListener("focus", detectCancellation, true);
        input.remove();
        resolve(file || null);
      };
      const detectCancellation = () => {
        if (cancelFallbackTimer) {
          window.clearTimeout(cancelFallbackTimer);
        }
        // Older engines lack the cancel event. Never race a supported native picker.
        cancelFallbackTimer = window.setTimeout(() => {
          cancelFallbackTimer = 0;
          finish(input.files?.[0] || null);
        }, 600);
      };
      input.addEventListener("change", () => finish(input.files?.[0] || null), { once: true });
      input.addEventListener("cancel", () => finish(null), { once: true });
      if (!supportsCancelEvent) window.addEventListener("focus", detectCancellation, { once: true, capture: true });
      input.click();
    });
  }

  async function responseJSON(response) {
    let payload = {};
    try {
      payload = await response.json();
    } catch (_) {
      payload = {};
    }
    if (!response.ok) {
      throw new Error(payload.error || `HTTP ${response.status}`);
    }
    return payload;
  }

  async function selectDatabase(onProgress) {
    if (isWebKit()) {
      postEvent("selectDatabase");
      return { pending_native: true };
    }
    if (!isHTTP()) {
      throw new Error("Database import requires the SimNav App or Local Web server.");
    }
    const file = await chooseFile("database");
    if (!file) {
      return { local_status: "cancelled", message: "Database selection cancelled." };
    }
    onProgress?.({ phase: "uploading" });
    const response = await fetch("/api/databases/import", authorizeFetchOptions({
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-SimNav-Filename": encodeURIComponent(file.name),
      },
      body: file,
    }));
    return responseJSON(response);
  }

  async function importOfflineMap() {
    if (isWebKit()) {
      postEvent("importOfflineMap");
      return { pending_native: true };
    }
    if (!isHTTP()) {
      throw new Error("Offline map import requires the SimNav App or Local Web server.");
    }
    const file = await chooseFile("offline-map");
    if (!file) {
      return { local_status: "cancelled", message: "Offline map selection cancelled." };
    }
    const response = await fetch("/api/offline-maps/import", authorizeFetchOptions({
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-SimNav-Filename": encodeURIComponent(file.name),
      },
      body: file,
    }));
    return responseJSON(response);
  }

  function optionalNumber(raw) {
    if (raw == null || String(raw).trim() === "") return NaN;
    const value = Number(raw);
    return Number.isFinite(value) ? value : NaN;
  }

  function numericText(element) {
    const value = optionalNumber(element?.textContent);
    return Number.isFinite(value) ? value : null;
  }

  function childElements(element) {
    return Array.from(element?.getElementsByTagName("*") || []);
  }

  function collectTracks(documentNode, filename, kind, name, parseSegments) {
    const candidates = Array.from(documentNode.getElementsByTagNameNS("*", name));
    const tracks = (candidates.length ? candidates : [documentNode]).flatMap(node => {
      const label = Array.from(node.children).find(child => child.localName === "name")?.textContent?.trim() || "";
      const segments = parseSegments(node).filter(points => points.length);
      if (segments.length > 1) {
        segments.forEach((points, i) => {
          for (const point of points) point.segment = i;
        });
      }
      const track_points = segments.flat();
      return track_points.length > 1 ? [{ name: label, track_points }] : [];
    });
    if (!tracks.length) throw new Error(`The ${kind} file does not contain enough valid track points.`);
    return {
      filename,
      track_points: tracks[0].track_points,
      track_point_count: tracks[0].track_points.length,
      ...(tracks.length > 1 ? { tracks } : {}),
      source_format: kind.toLowerCase(),
      message: kind + " track imported.",
    };
  }

  function parseGPX(data, filename = "track.gpx") {
    const documentNode = new DOMParser().parseFromString(data, "application/xml");
    if (documentNode.querySelector("parsererror")) throw new Error("GPX XML could not be parsed.");
    function parsePoint(node) {
      const lat = optionalNumber(node.getAttribute("lat"));
      const lon = optionalNumber(node.getAttribute("lon"));
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        return null;
      }
      const point = { lat, lon };
      childElements(node).forEach((element) => {
        const name = String(element.localName || element.nodeName || "").toLowerCase();
        if (name === "ele") {
          const meters = numericText(element);
          if (meters !== null) {
            const feet = meters * 3.280839895;
            point.altitude_m = meters;
            point.altitude_ft = feet;
            point.altitude = feet;
          }
        } else if (name === "time") {
          const timestamp = Date.parse(String(element.textContent || "").trim());
          if (Number.isFinite(timestamp)) {
            point.timestamp = Math.floor(timestamp / 1000);
          }
        } else if (name.includes("altitude_ft")) {
          const feet = numericText(element);
          if (feet !== null) {
            point.altitude_ft = feet;
            point.altitude = feet;
          }
        } else if (name.includes("speed_kt") || name.includes("speed_knot")) {
          const knots = numericText(element);
          if (knots !== null) {
            point.speed_kt = knots;
            point.speed = knots;
          }
        } else if (name.includes("speed_mps") || name === "speed") {
          const metersPerSecond = numericText(element);
          if (metersPerSecond !== null) {
            const knots = metersPerSecond / 0.514444;
            point.speed_kt = knots;
            point.speed = knots;
          }
        }
      });
      return point;
    }
    return collectTracks(documentNode, filename, "GPX", "trk", track => {
      const segments = Array.from(track.getElementsByTagNameNS("*", "trkseg"));
      return (segments.length ? segments : [track]).map(segment =>
        Array.from(segment.getElementsByTagNameNS("*", "trkpt"), parsePoint).filter(Boolean));
    });
  }

  function parseCSVRows(data) {
    const rows = [];
    let row = [];
    let field = "";
    let quoted = false;
    for (let index = 0; index < data.length; index += 1) {
      const character = data[index];
      if (quoted) {
        if (character === '"' && data[index + 1] === '"') {
          field += '"';
          index += 1;
        } else if (character === '"') {
          quoted = false;
        } else {
          field += character;
        }
      } else if (character === '"') {
        quoted = true;
      } else if (character === ",") {
        row.push(field.trim());
        field = "";
      } else if (character === "\n" || character === "\r") {
        if (character === "\r" && data[index + 1] === "\n") {
          index += 1;
        }
        row.push(field.trim());
        if (row.some(Boolean)) {
          rows.push(row);
        }
        row = [];
        field = "";
      } else {
        field += character;
      }
    }
    row.push(field.trim());
    if (row.some(Boolean)) {
      rows.push(row);
    }
    return rows;
  }

  function parseFR24CSV(data, filename = "fr24-track.csv") {
    const rows = parseCSVRows(String(data || "").replace(/^\uFEFF/, ""));
    if (rows.length < 2) {
      throw new Error("The FR24 CSV file does not contain enough rows.");
    }
    const normalizedHeader = rows[0].map((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, ""));
    const headerIndex = (...names) => normalizedHeader.findIndex((value) => names.includes(value));
    const timestampIndex = headerIndex("timestamp", "time", "datetime");
    const positionIndex = headerIndex("position", "latlon", "coordinates", "coordinate");
    const latitudeIndex = headerIndex("latitude", "lat");
    const longitudeIndex = headerIndex("longitude", "lon", "lng", "long");
    const altitudeIndex = headerIndex("altitude", "altitudefeet", "altitudeft", "alt");
    const speedIndex = headerIndex("speed", "groundspeed", "speedknots", "speedkt", "speedkts");
    const hasNamedHeader = timestampIndex >= 0
      || positionIndex >= 0
      || (latitudeIndex >= 0 && longitudeIndex >= 0);
    const dataRows = hasNamedHeader ? rows.slice(1) : rows;
    const points = dataRows.flatMap((columns) => {
      const column = (named, fallback) => columns[hasNamedHeader ? named : fallback];
      let lat;
      let lon;
      if (latitudeIndex >= 0 && longitudeIndex >= 0) {
        lat = optionalNumber(columns[latitudeIndex]);
        lon = optionalNumber(columns[longitudeIndex]);
      } else {
        const position = column(positionIndex, 2) || "";
        const coordinates = position.match(/-?\d+(?:\.\d+)?/g) || [];
        lat = Number(coordinates[0]);
        lon = Number(coordinates[1]);
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        return [];
      }
      const point = { lat, lon };
      const rawTimestamp = column(timestampIndex, 0);
      const numericTimestamp = optionalNumber(rawTimestamp);
      const parsedTimestamp = Number.isFinite(numericTimestamp)
        ? numericTimestamp
        : Date.parse(rawTimestamp || "") / 1000;
      if (Number.isFinite(parsedTimestamp)) {
        point.timestamp = Math.floor(parsedTimestamp > 1e12 ? parsedTimestamp / 1000 : parsedTimestamp);
      }
      const altitude = optionalNumber(column(altitudeIndex, 3));
      if (Number.isFinite(altitude)) {
        point.altitude = altitude;
        point.altitude_ft = altitude;
      }
      const speed = optionalNumber(column(speedIndex, 4));
      if (Number.isFinite(speed)) {
        point.speed = speed;
        point.speed_kt = speed;
      }
      return [point];
    });
    if (points.length < 2) {
      throw new Error("The FR24 CSV file does not contain enough valid track points.");
    }
    return {
      filename,
      track_points: points,
      track_point_count: points.length,
      source_format: "fr24_csv",
      message: "FR24 CSV track imported.",
    };
  }

  function parseKML(data, filename = "fr24-track.kml") {
    const documentNode = new DOMParser().parseFromString(data, "application/xml");
    if (documentNode.querySelector("parsererror")) {
      throw new Error("KML XML could not be parsed.");
    }
    function parsePoint(values, timestamp) {
      const [lon, lat, altitudeMeters] = values.map(optionalNumber);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
      const point = { lat, lon };
      if (Number.isFinite(altitudeMeters)) {
        point.altitude_m = altitudeMeters;
        point.altitude_ft = altitudeMeters * 3.280839895;
        point.altitude = point.altitude_ft;
      }
      if (Number.isFinite(timestamp)) point.timestamp = Math.floor(timestamp / 1000);
      return point;
    }
    return collectTracks(documentNode, filename, "KML", "Placemark", placemark => {
      const segments = [];
      // Preserve document order, even when gx:Track and LineString coexist.
      for (const node of childElements(placemark)) {
        if (node.localName === "Track") {
          const times = Array.from(node.getElementsByTagNameNS("*", "when"), el => Date.parse(el.textContent.trim()));
          const coords = Array.from(node.getElementsByTagNameNS("*", "coord"));
          segments.push(coords.map((el, i) => parsePoint(el.textContent.trim().split(/\s+/), times[i])).filter(Boolean));
        } else if (node.localName === "coordinates" && !["LinearRing", "Polygon"].includes(node.parentNode?.localName)) {
          const coords = node.textContent.trim().split(/\s+/);
          segments.push(coords.map(token => parsePoint(token.split(","))).filter(Boolean));
        }
      }
      return segments;
    });
  }

  function parseFlightTrack(data, filename = "track.gpx") {
    const extension = String(filename).split(".").pop()?.toLowerCase();
    if (extension === "csv") {
      return parseFR24CSV(data, filename);
    }
    if (extension === "kml") {
      return parseKML(data, filename);
    }
    return parseGPX(data, filename);
  }

  async function importFR24GPX() {
    if (isWebKit()) {
      postEvent("importFR24GPX");
      return { pending_native: true };
    }
    const file = await chooseFile("gpx");
    if (!file) {
      return { cancelled: true, filename: "" };
    }
    return parseFlightTrack(await file.text(), file.name);
  }

  function setBrowserIcon(iconChoice) {
    const normalized = String(iconChoice || "style1-day-medium");
    let link = document.querySelector('link[data-simnav-runtime-icon="true"]');
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      link.dataset.simnavRuntimeIcon = "true";
      document.head.appendChild(link);
    }
    link.href = `/app-icons/${encodeURIComponent(normalized)}.png`;
    return normalized;
  }

  async function setAppIcon(iconChoice) {
    if (isWebKit()) {
      postEvent("setAppIcon", { iconChoice });
      return { pending_native: true };
    }
    const normalized = setBrowserIcon(iconChoice);
    return {
      icon_choice: normalized,
      browser_icon: true,
      message: "Browser tab icon updated; operating-system app icons are managed by the browser.",
    };
  }

  async function openFR24Verification() {
    if (isWebKit()) {
      postEvent("openFR24Verification");
      return { pending_native: true };
    }
    return responseJSON(await fetch("/api/fr24/browser/open", authorizeFetchOptions({
      method: "POST",
    })));
  }

  async function syncFR24Session() {
    if (isWebKit()) {
      postEvent("syncFR24Session");
      return { pending_native: true };
    }
    return responseJSON(await fetch("/api/fr24/browser/sync", authorizeFetchOptions({
      method: "POST",
    })));
  }

  function openFR24CacheDirectory() {
    if (isWebKit()) {
      postEvent("openFR24CacheDirectory");
      return { pending_native: true };
    }
    document.querySelector("#fr24CacheList")?.scrollIntoView({ behavior: "smooth", block: "start" });
    return {
      browser_cache_list: true,
      message: "Local Web cache files are available from the cached-flight list using Download.",
    };
  }

  async function download(url, filename = "download") {
    const response = await fetch(url, authorizeFetchOptions());
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        message = (await response.json()).error || message;
      } catch (_) {
        // Keep the HTTP status when the endpoint is not JSON.
      }
      throw new Error(message);
    }
    const blob = await response.blob();
    const objectURL = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectURL;
    link.download = filename;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectURL), 1_000);
    return { downloaded: true, filename };
  }

  async function shareFile({ path = "", title = "", downloadURL = "" } = {}) {
    if (isWebKit()) {
      postEvent("shareFile", { path, title });
      return { pending_native: true };
    }
    if (!downloadURL) {
      throw new Error("This Local Web file does not expose a safe download URL.");
    }
    return download(downloadURL, title || "simnav-download");
  }

  function exceedsUTF8Limit(text, maxBytes) {
    // One UTF-16 code unit accounts for at most three UTF-8 bytes. Avoid
    // encoding ordinary drafts again on every autosave.
    if (text.length <= maxBytes / 3) return false;
    return text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes;
  }

  // Interim notifications cannot settle the WebKit promise. Only the
  // corresponding reply can confirm that the selected activity completed.
  const exportProgress = new Map();
  let exportSequence = 0;
  window.__simnavExportProgress = (receipt) => {
    if (["generated", "share_requested", "presented"].includes(receipt?.status)) {
      exportProgress.get(receipt.requestID)?.(receipt);
    }
  };

  async function exportTextFile({
    filename = "simnav-export.txt", content = "", mimeType = "text/plain;charset=utf-8", onProgress,
  } = {}) {
    const safeName = String(filename || "simnav-export.txt").trim().replace(/[\\/:"*?<>|]+/g, "_") || "simnav-export.txt";
    const text = String(content ?? "");
    const resolvedMime = String(mimeType || "text/plain;charset=utf-8");
    const payload = { filename: safeName, content: text, mimeType: resolvedMime };
    const exchange = window.webkit?.messageHandlers?.fileExchange;
    const handler = webKitHandler();
    if (exchange || handler) {
      if (exceedsUTF8Limit(text, 32 * 1024 * 1024)) {
        return { status: "failed", code: "file_too_large", filename: safeName };
      }
      if (exchange && typeof onProgress === "function") {
        payload.requestID = window.crypto?.randomUUID?.() ?? [Date.now(), ++exportSequence].join("-");
        exportProgress.set(payload.requestID, onProgress);
      }
      try {
        if (!exchange) {
          handler.postMessage({ type: "exportTextFile", payload, ...payload });
          return { status: "pending_native", pending_native: true, filename: safeName };
        }
        const result = await exchange.postMessage({ type: "exportTextFile", payload });
        if (["completed", "cancelled", "failed"].includes(result?.status)) {
          return { filename: safeName, ...result };
        }
        return { status: "failed", code: "invalid_reply", filename: safeName };
      } catch (_) {
        return { status: "failed", code: "bridge_failed", filename: safeName };
      } finally {
        exportProgress.delete(payload.requestID);
      }
    }
    let objectURL;
    let link;
    try {
      objectURL = URL.createObjectURL(new Blob([text], { type: resolvedMime }));
      link = document.createElement("a");
      link.href = objectURL;
      link.download = safeName;
      link.rel = "noopener";
      document.body.appendChild(link);
      link.click();
      return { status: "download_requested", generated: true, filename: safeName };
    } catch (_) {
      return { status: "failed", code: "download_failed", filename: safeName };
    } finally {
      link?.remove();
      if (objectURL) window.setTimeout(() => URL.revokeObjectURL(objectURL), 1_000);
    }
  }

  async function pickFlightPlanFile() {
    const exchange = window.webkit?.messageHandlers?.fileExchange;
    if (exchange) {
      const result = await exchange.postMessage({ type: "pickFlightPlanFile" });
      if (result?.cancelled || result?.error || (typeof result?.filename === "string" && typeof result.text === "string")) {
        return result;
      }
      throw new Error("The flight plan picker is unavailable.");
    }
    const handler = webKitHandler();
    if (handler) {
      if (typeof window.__simnavImportedFlightPlanFile === "function") {
        handler.postMessage({ type: "pickFlightPlanFile", payload: {} });
        return { pending_native: true };
      }
      return new Promise((resolve, reject) => {
        let settled = false;
        const cancel = () => onNativePicked(null, null);
        const cleanup = () => {
          window.removeEventListener("pagehide", cancel);
          if (window.__simnavImportedFlightPlanFile === onNativePicked) {
            delete window.__simnavImportedFlightPlanFile;
          }
        };
        const onNativePicked = (filename, text) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (filename && typeof filename === "object") {
            resolve(filename);
            return;
          }
          if (filename == null && text == null) {
            resolve({ cancelled: true, filename: "", text: "" });
            return;
          }
          resolve({
            filename: String(filename || ""),
            text: String(text ?? ""),
          });
        };
        window.__simnavImportedFlightPlanFile = onNativePicked;
        window.addEventListener("pagehide", cancel, { once: true });
        try {
          handler.postMessage({ type: "pickFlightPlanFile", payload: {} });
        } catch (error) {
          cleanup();
          reject(error);
        }
      });
    }
    const file = await chooseFile("flight-plan");
    if (!file) {
      return { cancelled: true, filename: "", text: "" };
    }
    const text = await file.text();
    return { filename: file.name, text };
  }

  async function copyTextToClipboard(text) {
    const value = String(text ?? "");
    if (!value) {
      return false;
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(value);
        return true;
      } catch (_) {
        // Fall through to execCommand fallback for restricted webviews or non-HTTPS origins.
      }
    }
    try {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.top = "-9999px";
      textarea.style.left = "-9999px";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, value.length);
      const copied = typeof document.execCommand === "function" && document.execCommand("copy");
      textarea.remove();
      return Boolean(copied);
    } catch (_) {
      return false;
    }
  }

  async function workspace(value = null) {
    const handler = window.webkit?.messageHandlers?.workspace;
    if (!handler) return;
    // Older shells clear their previous draft if they receive an oversized
    // write. Check before posting, while preserving "" as an explicit clear.
    if (typeof value === "string" && exceedsUTF8Limit(value, 2_000_000)) {
      throw new Error("workspace_too_large");
    }
    return handler.postMessage(value);
  }

  const capabilities = Object.freeze({
    mode: isWebKit() ? "webkit" : "http",
    databaseImport: isWebKit() || isHTTP(),
    offlineMapImport: isWebKit() || isHTTP(),
    gpxImport: true,
    flightPlanExchange: true,
    browserFileDownload: !isWebKit(),
    nativeShare: isWebKit(),
    nativeAlternateIcon: isWebKit(),
    browserTabIcon: !isWebKit(),
    fr24EmbeddedVerification: isWebKit(),
    fr24BrowserCookieSync: true,
    fr24ManagedBrowserSession: !isWebKit(),
  });

  window.SimNavRuntime = Object.freeze({
    flightLog: window.webkit?.messageHandlers?.flightLog
      ? body => window.webkit.messageHandlers.flightLog.postMessage(body)
      : null,
    pickLogFile: () => chooseFile("flight-log"),
    workspace,
    optionalNumber,
    version: 1,
    capabilities,
    authorizeFetchOptions,
    postEvent,
    selectDatabase,
    importOfflineMap,
    importFR24GPX,
    parseGPX,
    parseFR24CSV,
    parseKML,
    parseFlightTrack,
    setAppIcon,
    openFR24Verification,
    syncFR24Session,
    openFR24CacheDirectory,
    shareFile,
    exportTextFile,
    pickFlightPlanFile,
    copyTextToClipboard,
    download,
  });
})();
