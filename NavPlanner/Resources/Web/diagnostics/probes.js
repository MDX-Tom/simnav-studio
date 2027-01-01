import {
  writeLocalStorageValue, currentLanguage, t, state, MAP_ZOOM, currentMapSourceMode,
  applyOverlayDensity, buildRouteExchangeMeta, buildWorkspaceSnapshot, markRouteViewportIntent,
  setMapSourceMode, navigation, LABEL_COLLISION_HIDE_OVERLAP_RATIO, AIRPORT_SLOTS,
  elements, map, baseLayers, vectorMap, fr24TrackLayerGroup, mapViewportMetrics,
  updateMapTypeOptionState, applyMapOverlayVisibility, clampNumber, clampZoom,
  applyMobilePanelMapRatio, postNativeEvent, applyLanguageMode, applyWeightUnit, applyPressureUnit,
  applyDarkMapEnabled, applyThemeMode, detailScrollHost, setDetailTab, setMobileBottomTab,
  searchEntities, withDisplayLongitudes, latLngForPoint, greatCircleDistanceNm, routeAutoFitPadding,
  routeWaypointLabelKey, selectRouteLabel, labelRectOverlapRatio, scheduleRouteLabelRender,
  refreshNavOverlay, updateRunwayChoice, setActiveAirportSlot, loadAirportIntoPanel,
  collapseProcedureOverviewGroups, drawProcedureOverview, activateProcedureOverview,
  previewProcedure, buildRoute, cloneJSON, setFR24QueryStatus, setFR24ErrorStatus,
  syncPlanAirportsFromFR24Flight, flightPrimaryLabel, setFR24CurrentDrawnCard, renderFR24Flights,
  openFR24VerificationBrowser, searchFR24Cache, searchFR24Flights, scheduleFR24ProfileChartResize,
  drawFR24TrackPoints, downloadAndDrawFR24Track, matchFR24FlightTrack, matchCurrentFR24Track,
  syncCalculateControls, scheduleCalculateRender, normalizeCalculateManufacturer,
  normalizeCalculateAircraft, isCalculateWeatherSource, forEachCalculateLayer,
} from "../app.js";

function simulatorDebugLaunchConfig() {
  const raw = window.__NAVPLANNER_SIM_DEBUG_JSON;
  if (!raw) {
    return null;
  }
  if (typeof raw === "object") {
    return raw;
  }
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (error) {
    console.warn("NavPlanner simulator debug JSON 解析失败", error);
    return null;
  }
}

function simulatorDebugPercentile(values, percentile) {
  if (!values.length) {
    return 0;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * percentile) - 1));
  return sorted[index];
}

function simulatorDebugFrameSummary(frameDeltas) {
  const measured = frameDeltas.filter((value) => Number.isFinite(value) && value > 0);
  const total = measured.reduce((sum, value) => sum + value, 0);
  return {
    samples: measured.length,
    meanMs: measured.length ? Number((total / measured.length).toFixed(2)) : 0,
    p50Ms: Number(simulatorDebugPercentile(measured, 0.50).toFixed(2)),
    p95Ms: Number(simulatorDebugPercentile(measured, 0.95).toFixed(2)),
    p99Ms: Number(simulatorDebugPercentile(measured, 0.99).toFixed(2)),
    maxMs: Number(Math.max(0, ...measured).toFixed(2)),
    over33ms: measured.filter((value) => value > 33.4).length,
    over50ms: measured.filter((value) => value > 50).length,
    effectiveFps: total > 0 ? Number(((measured.length * 1000) / total).toFixed(1)) : 0,
  };
}

function simulatorDebugWaitForMapAction(action, timeoutMs = 2400) {
  return new Promise((resolve) => {
    let finished = false;
    let timer = 0;
    const finish = () => {
      if (finished) {
        return;
      }
      finished = true;
      map.off("moveend", finish);
      if (timer) {
        window.clearTimeout(timer);
      }
      resolve();
    };
    map.once("moveend", finish);
    timer = window.setTimeout(finish, timeoutMs);
    action();
  });
}

async function simulatorDebugNextPaint(count = 2) {
  for (let index = 0; index < count; index += 1) {
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  }
}

async function simulatorDebugWaitFor(predicate, timeoutMs = 30000, intervalMs = 80) {
  const startedAt = performance.now();
  while (performance.now() - startedAt < timeoutMs) {
    if (predicate()) {
      return true;
    }
    await new Promise((resolve) => window.setTimeout(resolve, intervalMs));
  }
  return Boolean(predicate());
}

function simulatorDebugScrollTarget(tab, selector, offset = 20) {
  const fallbackHost = detailScrollHost(tab);
  const target = typeof selector === "string" ? document.querySelector(selector) : null;
  if (!fallbackHost || !target) {
    return false;
  }
  // iPad 机场页由 .airport-panels 承担实际滚动，外层 detail section 本身不滚动。
  // 从目标向上查找最近的可滚动祖先，手机竖屏没有嵌套 scroller 时仍回退到 detailPanel。
  let host = target.parentElement;
  while (host && host !== fallbackHost) {
    const style = window.getComputedStyle(host);
    if (/(auto|scroll)/.test(style.overflowY) && host.scrollHeight > host.clientHeight + 1) {
      break;
    }
    host = host.parentElement;
  }
  if (!host || (host === fallbackHost && host.scrollHeight <= host.clientHeight + 1)) {
    host = fallbackHost;
  }
  const hostRect = host.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  host.scrollTop = Math.max(0, host.scrollTop + targetRect.top - hostRect.top - Number(offset || 0));
  host.dispatchEvent(new Event("scroll"));
  return true;
}

function simulatorDebugRouteViewportSnapshot() {
  const routePoints = withDisplayLongitudes(state.currentRoutePayload?.points || [])
    .filter((point) => Number.isFinite(Number(point?.lat)) && Number.isFinite(Number(point?.lon)));
  const size = map.getSize();
  const mapRect = map.getContainer().getBoundingClientRect();
  const projected = routePoints.map((point) => map.latLngToContainerPoint(latLngForPoint(point)));
  const clippedPoints = projected.filter((point) => (
    point.x < 0 || point.y < 0 || point.x > size.x || point.y > size.y
  )).length;
  const visibleLabelRects = Array.from(document.querySelectorAll(".route-smart-label span"))
    .flatMap((element) => {
      const markerElement = element.closest(".route-smart-label") || element;
      const style = window.getComputedStyle(markerElement);
      const rect = element.getBoundingClientRect();
      if (
        rect.width <= 0
        || rect.height <= 0
        || style.display === "none"
        || style.visibility === "hidden"
        || Number(style.opacity || 1) <= 0
      ) {
        return [];
      }
      return [{ text: element.textContent?.trim() || "", rect }];
    });
  const clippedLabelItems = visibleLabelRects.filter(({ rect }) => (
    rect.left < mapRect.left
    || rect.top < mapRect.top
    || rect.right > mapRect.right
    || rect.bottom > mapRect.bottom
  ));
  const labelEdgeMarginPx = visibleLabelRects.length
    ? Math.min(...visibleLabelRects.flatMap(({ rect }) => [
      rect.left - mapRect.left,
      rect.top - mapRect.top,
      mapRect.right - rect.right,
      mapRect.bottom - rect.bottom,
    ]))
    : 0;
  const edgeMarginPx = projected.length
    ? Math.min(...projected.flatMap((point) => [
      point.x,
      point.y,
      size.x - point.x,
      size.y - point.y,
    ]))
    : 0;
  return {
    pointCount: routePoints.length,
    viewportWidth: size.x,
    viewportHeight: size.y,
    clippedPoints,
    visibleLabels: visibleLabelRects.length,
    clippedLabels: clippedLabelItems.length,
    clippedLabelTexts: clippedLabelItems.map((item) => item.text),
    labelEdgeMarginPx: Number(labelEdgeMarginPx.toFixed(1)),
    edgeMarginPx: Number(edgeMarginPx.toFixed(1)),
    zoom: Number(map.getZoom().toFixed(2)),
    routeViewportIntent: state.routeViewportIntent,
    routeAutoFitPoints: state.routeAutoFitLatLngs.length,
    telemetryMode: state.telemetryMode,
    telemetryFollow: Boolean(state.telemetryFollow),
    popupOpen: Boolean(map._popup?.isOpen?.()),
    mapAnimating: Boolean(map._animatingZoom || map._panAnim?._inProgress),
    mobileLayout: document.documentElement.dataset.mobileLayout === "true",
    mapSize: [map.getSize().x, map.getSize().y],
    routeAutoFitPasses: state.routeAutoFitPasses,
    routeAutoFitLastSize: state.routeAutoFitLastSize,
    resizeEventSize: state.routeAutoFitResizeEventSize || null,
    routeAutoFitTime: Number(state.routeAutoFitTimer) || 0,
    routeFitTargetZoom: state.routeAutoFitLatLngs.length >= 2
      ? map.getBoundsZoom(L.latLngBounds(state.routeAutoFitLatLngs), false, routeAutoFitPadding())
      : null,
  };
}

function simulatorDebugProcedureOverviewViewportSnapshot() {
  const overview = state.procedureOverview;
  const size = map.getSize();
  if (!overview?.payload) {
    return {
      active: false,
      pointCount: 0,
      viewportWidth: size.x,
      viewportHeight: size.y,
      clippedPoints: 0,
      edgeMarginPx: 0,
      zoom: Number(map.getZoom().toFixed(2)),
    };
  }
  const procedures = (overview.payload.procedures || []).filter((item) => (
    !overview.groupIdentifier
    || String(item.group_identifier || "").toUpperCase() === overview.groupIdentifier
  ));
  const points = procedures.flatMap((item) => [
    ...(item.path || []),
    ...(item.primary_path || []),
    ...(item.missed_path || []),
    ...(item.waypoints || []),
  ]).flatMap((point) => {
    const lat = Number(point?.lat);
    const lon = Number(point?.lon);
    return Number.isFinite(lat) && Number.isFinite(lon) ? [{ lat, lon }] : [];
  });
  const projected = points.map((point) => map.latLngToContainerPoint(latLngForPoint(point)));
  const clippedPoints = projected.filter((point) => (
    point.x < 0 || point.y < 0 || point.x > size.x || point.y > size.y
  )).length;
  const edgeMarginPx = projected.length
    ? Math.min(...projected.flatMap((point) => [
      point.x,
      point.y,
      size.x - point.x,
      size.y - point.y,
    ]))
    : 0;
  return {
    active: true,
    slot: overview.slot,
    type: overview.type,
    airport: overview.airport,
    runway: overview.runway,
    pointCount: points.length,
    viewportWidth: size.x,
    viewportHeight: size.y,
    clippedPoints,
    edgeMarginPx: Number(edgeMarginPx.toFixed(1)),
    zoom: Number(map.getZoom().toFixed(2)),
  };
}

function simulatorDebugRouteLabelSnapshot(label = "") {
  const markers = Array.from(document.querySelectorAll(".route-smart-label span"))
    .map((element) => {
      const markerElement = element.closest(".route-smart-label");
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(markerElement || element);
      return {
        element,
        text: element.textContent?.trim() || "",
        airway: markerElement?.classList.contains("airway-label") || false,
        rect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
        visible: rect.width > 0
          && rect.height > 0
          && style.display !== "none"
          && style.visibility !== "hidden"
          && Number(style.opacity || 1) > 0,
      };
    })
    .filter((item) => item.visible);
  const overlaps = [];
  const partialOverlaps = [];
  for (let leftIndex = 0; leftIndex < markers.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < markers.length; rightIndex += 1) {
      const overlapRatio = labelRectOverlapRatio(markers[leftIndex].rect, markers[rightIndex].rect);
      if (overlapRatio > 0) {
        const overlap = {
          labels: [markers[leftIndex].text, markers[rightIndex].text],
          ratio: Number(overlapRatio.toFixed(3)),
        };
        partialOverlaps.push(overlap);
        if (overlapRatio > LABEL_COLLISION_HIDE_OVERLAP_RATIO) {
          overlaps.push(overlap);
        }
      }
    }
  }
  const airwayTexts = markers.filter((item) => item.airway).map((item) => item.text);
  return {
    label,
    center: map.getCenter(),
    zoom: map.getZoom(),
    stats: cloneJSON(state.routeLabelStats),
    visibleCount: markers.length,
    waypointCount: markers.filter((item) => !item.airway).length,
    airwayCount: airwayTexts.length,
    uniqueAirwayCount: new Set(airwayTexts).size,
    duplicateAirwayLabels: airwayTexts.length - new Set(airwayTexts).size,
    overlapCount: overlaps.length,
    overlaps,
    partialOverlapCount: partialOverlaps.length,
    partialOverlaps,
    labels: markers.map((item) => item.text),
  };
}

async function runSimulatorRouteLabelStress(sequence) {
  const views = [];
  const routePoints = withDisplayLongitudes(state.currentRoutePayload?.points || []);
  for (const [index, rawView] of sequence.entries()) {
    const view = rawView && typeof rawView === "object" ? rawView : {};
    if (view.fitRoute && routePoints.length >= 2) {
      const bounds = L.latLngBounds(routePoints.map(latLngForPoint));
      await simulatorDebugWaitForMapAction(() => {
        map.fitBounds(bounds, { padding: [36, 36], animate: true, duration: 0.34 });
      });
    } else {
      const ratio = clampNumber(Number(view.pointRatio) || 0, 0, 1);
      const pointIndex = Math.round(Math.max(0, routePoints.length - 1) * ratio);
      const routePoint = routePoints[pointIndex];
      const center = Array.isArray(view.center)
        ? view.center
        : routePoint
          ? [routePoint.lat, routePoint.lon]
          : [map.getCenter().lat, map.getCenter().lng];
      const zoom = Number.isFinite(Number(view.zoom)) ? Number(view.zoom) : map.getZoom();
      await simulatorDebugWaitForMapAction(() => {
        map.flyTo(center, zoom, { duration: clampNumber(Number(view.duration) || 0.34, 0.1, 1) });
      });
    }
    if (Array.isArray(view.panBy)) {
      await simulatorDebugWaitForMapAction(() => {
        map.panBy(view.panBy, { animate: true, duration: 0.22 });
      });
    }
    if (Number.isFinite(Number(view.selectPointRatio)) && routePoints.length) {
      const selectedRatio = clampNumber(Number(view.selectPointRatio), 0, 1);
      const selectedPoint = routePoints[Math.round((routePoints.length - 1) * selectedRatio)];
      selectRouteLabel(routeWaypointLabelKey(selectedPoint));
    }
    scheduleRouteLabelRender();
    await simulatorDebugNextPaint(3);
    // zoomend 的平滑缩放类会在 140ms debounce 后移除；等其结束再量 DOM 可见矩形。
    await new Promise((resolve) => window.setTimeout(resolve, MAP_ZOOM.wheelIdleDelay + 40));
    views.push(simulatorDebugRouteLabelSnapshot(view.label || `view-${index + 1}`));
  }
  return {
    routePointCount: routePoints.length,
    candidateCount: state.routeLabelCandidates.length,
    views,
  };
}

async function runSimulatorAirportMapStress(sequence) {
  const frameDeltas = [];
  const markerSamples = [];
  const regions = [];
  let previousFrame = 0;
  let samplingFrame = 0;
  let active = true;
  const sampleFrame = (timestamp) => {
    if (previousFrame) {
      frameDeltas.push(timestamp - previousFrame);
    }
    previousFrame = timestamp;
    AIRPORT_SLOTS.forEach((slot) => {
      const key = state.airportSlotMarkerKeys[slot];
      const marker = key ? state.airportMarkers.get(key) : null;
      const element = marker?.getElement?.();
      if (!element) {
        return;
      }
      const rect = element.getBoundingClientRect();
      const expected = Number(marker._plannerStableRadius || 0) * 2;
      if (rect.width > 0 && rect.height > 0) {
        markerSamples.push({
          slot,
          width: rect.width,
          height: rect.height,
          expected,
          zoom: map.getZoom(),
        });
      }
    });
    if (active) {
      samplingFrame = window.requestAnimationFrame(sampleFrame);
    }
  };
  samplingFrame = window.requestAnimationFrame(sampleFrame);

  for (const [index, rawItem] of sequence.entries()) {
    const item = typeof rawItem === "string" ? { ident: rawItem } : (rawItem || {});
    const ident = String(item.ident || "").trim().toUpperCase();
    const slot = AIRPORT_SLOTS.includes(item.slot) ? item.slot : "departure";
    if (!ident) {
      continue;
    }
    const startedAt = performance.now();
    const payload = await loadAirportIntoPanel(ident, slot, {
      activate: false,
      focusMap: true,
      focusZoom: Number(item.zoom) || 8,
      awaitFocus: true,
    });
    if (Array.isArray(item.panBy)) {
      await simulatorDebugWaitForMapAction(() => {
        map.panBy(item.panBy, { animate: true, duration: clampNumber(Number(item.panDuration) || 0.22, 0.1, 0.8) });
      });
    }
    if (Number.isFinite(Number(item.afterZoom))) {
      await simulatorDebugWaitForMapAction(() => {
        map.flyTo(map.getCenter(), Number(item.afterZoom), { duration: 0.32 });
      });
    }
    await simulatorDebugNextPaint(2);
    const key = state.airportSlotMarkerKeys[slot];
    const marker = key ? state.airportMarkers.get(key) : null;
    const rect = marker?.getElement?.()?.getBoundingClientRect();
    regions.push({
      index,
      ident: payload?.airport?.airport_identifier || ident,
      slot,
      zoom: map.getZoom(),
      elapsedMs: Math.round(performance.now() - startedAt),
      markerWidth: rect ? Number(rect.width.toFixed(2)) : 0,
      markerHeight: rect ? Number(rect.height.toFixed(2)) : 0,
      expectedDiameter: Number(((marker?._plannerStableRadius || 0) * 2).toFixed(2)),
    });
  }

  active = false;
  if (samplingFrame) {
    window.cancelAnimationFrame(samplingFrame);
  }
  const oversizeSamples = markerSamples.filter((sample) => (
    sample.width > sample.expected + 2 || sample.height > sample.expected + 2
  ));
  return {
    transitions: regions.length,
    regions,
    frames: simulatorDebugFrameSummary(frameDeltas),
    markerSampleCount: markerSamples.length,
    markerMaxWidth: Number(Math.max(0, ...markerSamples.map((sample) => sample.width)).toFixed(2)),
    markerMaxHeight: Number(Math.max(0, ...markerSamples.map((sample) => sample.height)).toFixed(2)),
    markerOversizeSamples: oversizeSamples.length,
  };
}

// Keep the actual observations local. A count (or a maximum) alone can't
// detect a swapped identifier, a missing world copy or a changed marker.
class MapObservations {
  items = new Map();
  duplicates = new Map();

  add(id, x, y, shape, geometry) {
    const key = JSON.stringify(id);
    const occurrence = this.duplicates.get(key) || 0;
    this.duplicates.set(key, occurrence + 1);
    this.items.set(key + ":" + occurrence, { x, y, shape, geometry });
  }

  compare(other) {
    let compared = 0;
    let maxAnchorErrorPx = 0;
    let geometryMismatches = 0;
    let shapeMismatches = 0;
    for (const [key, a] of this.items) {
      const b = other.items.get(key);
      if (!b) continue;
      compared++;
      maxAnchorErrorPx = Math.max(maxAnchorErrorPx, Math.hypot(a.x - b.x, a.y - b.y));
      if (a.shape !== b.shape) shapeMismatches++;
      if (a.geometry !== b.geometry) geometryMismatches++;
    }
    // A wrapped network uses the same physical segments and projection for
    // every copy. Compare each double / direction, not just the buffer size.
    const a = this.lines;
    const b = other.lines;
    const common = Math.min(a.indices.length, b.indices.length);
    for (let i = 0; i < common; i++) {
      const from = a.indices[i];
      const to = b.indices[i];
      if (a.names[i] !== b.names[i] || a.dir[from] !== b.dir[to]) shapeMismatches++;
      for (let j = 0; j < 4; j++) {
        if (a.xy[4 * from + j] === b.xy[4 * to + j]) continue;
        geometryMismatches++;
        break;
      }
    }
    return {
      missing: this.items.size - compared + a.indices.length - common,
      added: other.items.size - compared + b.indices.length - common,
      compared: compared + common, segments: common,
      geometryMismatches, shapeMismatches, maxAnchorErrorPx,
    };
  }
}

// Include the sparse plan / procedure paths as well as the dense nav layers.
// The live renderer can still have a scaled preview after the camera stops.
function observePaths(records, metrics) {
  const { mapRect, scaleX, scaleY } = metrics;
  const errors = [];
  const scene = navigation.scene;
  const { airways } = scene;
  records.lines = {
    indices: airways.indices.slice(), names: airways.indices.map(i => airways.name(i)),
    xy: airways.xy.slice(), dir: airways.dir.slice(),
  };
  const lineFrame = navigation.lines.frame;
  if (lineFrame) {
    const rect = navigation.lines.element.getBoundingClientRect();
    const origin = map.getPixelOrigin().subtract(map._getMapPanePos());
    const x = rect.left - mapRect.left;
    const y = rect.top - mapRect.top;
    errors.push(Math.hypot(x - (lineFrame.left - origin.x) * scaleX, y - (lineFrame.top - origin.y) * scaleY));
    records.add("nav-lines", x, y, JSON.stringify([navigation.selected, scene.dark, scene.vector, scene.density]),
      JSON.stringify([lineFrame.left, lineFrame.top, lineFrame.scale, rect.width, rect.height, scene.runways, scene.ils]));
  }
  map.eachLayer(renderer => {
    if (!(renderer instanceof L.Renderer) || !["routePane", "pointPane"].includes(renderer.options.pane)) return;
    const bounds = renderer._bounds;
    const size = bounds.getSize();
    const rect = renderer._container.getBoundingClientRect();
    const sx = rect.width / size.x;
    const sy = rect.height / size.y;
    for (const layer of Object.values(renderer._layers)) {
      const { weight, color, radius, dashArray, className } = layer.options;
      const shape = JSON.stringify([renderer._container.localName, weight, color, radius, dashArray, className, renderer._zoom]);
      if (layer._point) {
        const x = rect.left - mapRect.left + (layer._point.x - bounds.min.x) * sx;
        const y = rect.top - mapRect.top + (layer._point.y - bounds.min.y) * sy;
        const expected = map.latLngToContainerPoint(layer.getLatLng());
        errors.push(Math.hypot(x - expected.x * scaleX, y - expected.y * scaleY));
        records.add(["circle", L.stamp(layer)], x, y, shape, layer.getElement?.()?.getAttribute("d"));
      } else if (layer._parts) {
        records.add(["path", L.stamp(layer)], rect.left - bounds.min.x * sx, rect.top - bounds.min.y * sy,
          shape, JSON.stringify(layer._parts));
      }
    }
  });
  for (const marker of [...state.labelMarkers.values(), ...(state.procedureOverview?.cards || [])]) {
    const node = marker.getElement()?.firstElementChild;
    if (!node) continue;
    const rect = node.getBoundingClientRect();
    if (rect.right <= mapRect.left || rect.left >= mapRect.right || rect.bottom <= mapRect.top || rect.top >= mapRect.bottom) continue;
    const point = map.latLngToContainerPoint(marker.getLatLng());
    const anchor = marker.getElement().getBoundingClientRect();
    errors.push(Math.hypot(anchor.left - mapRect.left - point.x * scaleX, anchor.top - mapRect.top - point.y * scaleY));
    records.add(["card", node.textContent, marker.getLatLng()], rect.left, rect.top, node.className,
      JSON.stringify([node.style.transform, node.offsetWidth, node.offsetHeight]));
  }
  return errors;
}

function simulatorDebugAlignmentSummary(errors) {
  const values = errors
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value));
  return {
    samples: values.length,
    meanPx: values.length
      ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2))
      : 0,
    p95Px: Number(simulatorDebugPercentile(values, 0.95).toFixed(2)),
    maxPx: values.reduce((max, value) => Math.max(max, value), 0),
    invalid: errors.length - values.length,
  };
}

/**
 * 功能：量测交互进行中瓦片、live DOM 与导航快照相对同一 Leaflet 投影的像素误差。
 * 输入：label 为量测阶段名称。
 * 输出：各渲染层的误差摘要；仅由 DEBUG 启动配置调用。
 */
function simulatorDebugMapAlignmentSnapshot(label = "", records = null) {
  const metrics = mapViewportMetrics();
  const { mapRect, scaleX, scaleY } = metrics;
  const mapPanePosition = map._getMapPanePos?.() || L.point(0, 0);
  const tileErrors = [];
  const vectorVisible = vectorMap && document.querySelector(".vector-maplibre-base.is-visible");
  if (vectorVisible) {
    // Sample the actual GL camera against Leaflet, including fractional zoom
    // and the nearest wrapped world. Visible raster tiles are not required.
    const size = map.getSize();
    const center = vectorMap.getCenter();
    const canvas = vectorMap.getCanvas();
    const rect = canvas.getBoundingClientRect();
    for (const [x, y] of [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]]) {
      const point = L.point(size.x * x, size.y * y);
      const latlng = map.containerPointToLatLng(point);
      const lng = latlng.lng + 360 * Math.round((center.lng - latlng.lng) / 360);
      const projected = vectorMap.project([lng, latlng.lat]);
      // The GL canvas extends past the visible map on all four sides.
      const screenX = rect.left + projected.x * rect.width / canvas.clientWidth;
      const screenY = rect.top + projected.y * rect.height / canvas.clientHeight;
      records?.add(["vector", x, y], screenX, screenY, canvas.localName, vectorMap.getZoom());
      tileErrors.push(Math.hypot(screenX - mapRect.left - point.x * scaleX, screenY - mapRect.top - point.y * scaleY));
    }
  }
  Object.values(baseLayers.terrain?._tiles || {}).forEach((entry) => {
    const tile = entry?.el;
    const coords = entry?.coords;
    if (!tile || !coords || tile._plannerCancelled) {
      return;
    }
    const rect = tile.getBoundingClientRect();
    if (!rect.width || !rect.height
      || rect.left >= mapRect.right || rect.top >= mapRect.bottom
      || rect.right <= mapRect.left || rect.bottom <= mapRect.top) {
      return;
    }
    const tileSize = baseLayers.terrain.getTileSize();
    const tileTopLeft = L.point(coords.x * tileSize.x, coords.y * tileSize.y);
    const expected = tileTopLeft.multiplyBy(map.getZoomScale(map.getZoom(), coords.z))
      .subtract(map.getPixelOrigin()).add(mapPanePosition);
    if (!vectorVisible && coords.z === baseLayers.terrain._tileZoom) {
      records?.add(["tile", coords.z, coords.x, coords.y], rect.left, rect.top, tile.localName,
        JSON.stringify([rect.width, rect.height]));
    }
    // The continuous world projection and Leaflet's rounded marker anchor
    // are both contracts. Check the worse error, not just one or the other.
    const marker = map.latLngToContainerPoint(map.unproject(tileTopLeft, coords.z));
    const error = point => Math.hypot(
      rect.left - mapRect.left - point.x * scaleX,
      rect.top - mapRect.top - point.y * scaleY,
    );
    tileErrors.push(Math.max(error(expected), error(marker)));
  });

  // Read the rendered SVG paths, not just the expected sprite metadata.
  const airwayAnchorErrors = [];
  const glyphErrors = [];
  let shapeMismatches = 0;
  function spriteErrors(surface, items) {
    const errors = [];
    const { element, frame } = surface;
    if (!frame || element.style.display === "none") return errors;
    const rect = element.getBoundingClientRect();
    const sx = rect.width / frame.width;
    const sy = rect.height / frame.height;
    const symbols = surface === navigation.symbols;
    const templates = new Map();
    const outlines = new Map();
    const positions = new Map();
    const cursors = new Map();
    if (symbols) {
      for (const [type, { node }] of surface.ink.batches) {
        const template = element.querySelector("#nav-pin-" + type);
        templates.set(type, [node.getAttribute("marker-mid"), template?.outerHTML]);
        outlines.set(type, template?.querySelector("path")?.getAttribute("d"));
        // VectorInk uses M0 0L ... 0 0, with one marker per interior vertex.
        const path = node.getAttribute("d");
        positions.set(type, path ? path.slice(5).split(" ").map(Number) : []);
      }
    }
    for (const item of items) {
      if (!item.drawn) continue;
      const { sprite, latlng, type } = item;
      const dx = item.offsetX ?? sprite.offsetX;
      const dy = item.offsetY ?? sprite.offsetY;
      const batch = item.active ? "active" : sprite.type || type;
      const cursor = cursors.get(batch) || 0;
      const coords = positions.get(batch);
      cursors.set(batch, cursor + (symbols ? 2 : sprite.text.length));
      const actualX = rect.left - mapRect.left + (symbols ? coords[cursor] + dx : item.x) * sx;
      const actualY = rect.top - mapRect.top + (symbols ? coords[cursor + 1] + dy : item.y) * sy;
      if (actualX + sprite.width * sx <= 0 || actualY + sprite.height * sy <= 0
          || actualX >= mapRect.width || actualY >= mapRect.height) continue;
      const expected = map.latLngToContainerPoint(latlng);
      errors.push(Math.hypot(
        actualX - (expected.x + dx) * scaleX,
        actualY - (expected.y + dy) * scaleY,
      ));
      let text = sprite.text;
      if (!symbols && surface.vector) {
        const node = surface.ink.batches.get(batch).node;
        text = node.textContent.slice(cursor, cursor + sprite.text.length);
        const start = node.getStartPositionOfChar(cursor).matrixTransform(node.getScreenCTM());
        glyphErrors.push(Math.hypot(
          start.x - mapRect.left - (expected.x + dx + sprite.inset) * scaleX,
          start.y - mapRect.top - (expected.y + dy + sprite.baseline) * scaleY,
        ));
      } else if (!symbols) {
        const snap = value => Math.round(value * frame.ratio) / frame.ratio;
        glyphErrors.push(Math.hypot(
          rect.left - mapRect.left + snap(item.x) * sx - (expected.x + dx) * scaleX,
          rect.top - mapRect.top + snap(item.y) * sy - (expected.y + dy) * scaleY,
        ));
      }
      if (type === "airway") {
        airwayAnchorErrors.push(Math.hypot(
          actualX + sprite.width * sx / 2 - expected.x * scaleX,
          actualY + sprite.height * sy / 2 - expected.y * scaleY,
        ));
      }
      if (symbols && (type === "waypoint" || type === "small-waypoint")) {
        const shape = type === "waypoint" ? "box" : "triangle";
        if (sprite.shape !== shape || sprite.width !== sprite.height
            || outlines.get(type) !== "M9 9" + sprite.outline) shapeMismatches++;
      }
      const anchor = item.nominal || latlng;
      records?.add([symbols ? "symbol" : "label", type, item.group, item.point?.ident || item.text,
        item.airway?.from, item.airway?.to, anchor.lat, anchor.lng], actualX, actualY,
        JSON.stringify([batch, text, sprite.shape, sprite.outline, sprite.width, sprite.height, templates.get(type)]),
        JSON.stringify([item.world.x, item.world.y, latlng.lat, latlng.lng, dx, dy, item.placement, item.radius]));
    }
    return errors;
  }
  const snapshotLabelErrors = spriteErrors(navigation.labels, navigation.scene?.labels || []);
  const snapshotSymbolErrors = spriteErrors(navigation.symbols, navigation.scene?.symbols || []);
  const pathErrors = records ? observePaths(records, metrics) : [];
  const snapshotMode = [navigation.lines, navigation.symbols, navigation.labels].map(surface => {
    if (!surface.frame) return "empty";
    return surface.element.localName + (surface.frame === navigation.frame ? ":live" : ":preview");
  }).join("/");
  const origin = map.getPixelOrigin().subtract(mapPanePosition);
  records?.add("camera", origin.x, origin.y, snapshotMode,
    JSON.stringify([map.getZoom(), map.options.crs.code, map.getSize(), scaleX, scaleY]));
  return {
    label,
    zoom: Number(map.getZoom().toFixed(4)),
    center: map.getCenter(),
    dimensions: [metrics.mapSize.x, metrics.mapSize.y, mapRect.width, mapRect.height],
    screenScale: {
      x: Number(scaleX.toFixed(4)),
      y: Number(scaleY.toFixed(4)),
    },
    mapPanePosition: { x: mapPanePosition.x, y: mapPanePosition.y },
    moving: map.getContainer().classList.contains("is-map-moving"),
    smoothZooming: map.getContainer().classList.contains("is-smooth-zooming"),
    snapshotMode,
    interactionMode: navigation.mode,
    pathAnchors: simulatorDebugAlignmentSummary(pathErrors),
    base: vectorVisible ? state.baseMap : "raster",
    tiles: simulatorDebugAlignmentSummary(tileErrors),
    liveLabels: simulatorDebugAlignmentSummary(glyphErrors),
    snapshotLabels: simulatorDebugAlignmentSummary(snapshotLabelErrors),
    snapshotSymbols: simulatorDebugAlignmentSummary(snapshotSymbolErrors),
    airwayAnchors: simulatorDebugAlignmentSummary(airwayAnchorErrors),
    waypointSnapshotShapeMismatches: shapeMismatches,
  };
}

function mapFrameReady() {
  return navigation.scene && !state.navOverlayAbortController && !state.navOverlayRetryTimer
    && !state.routeLabelRenderFrame && !navigation.zoomSettleFrame
    && state.navOverlayDrawZoom === Math.round(map.getZoom());
}

// Keep heavy geometry local to the page until the real input is released.
// The same capture works with WebKit's DOM input and the browser's own CDP
// mouse / touch stream. No manual redraw or camera restoration in between.
export async function captureHeldMapInteraction(type, timeout = 12_000) {
  if (!await simulatorDebugWaitFor(mapFrameReady, timeout)) throw new Error("Held map did not settle");
  await simulatorDebugNextPaint(3);
  const pressed = new MapObservations();
  const held = simulatorDebugMapAlignmentSnapshot("held", pressed);
  return async () => {
    const lifted = new MapObservations();
    const root = map.getContainer();
    // Include the real debounced collision pass and any queued swap. A sample
    // taken synchronously from dragend would miss release-only regressions.
    await new Promise(resolve => setTimeout(resolve, MAP_ZOOM.wheelIdleDelay + 80));
    const idle = await simulatorDebugWaitFor(() => mapFrameReady() && !navigation.mode
      && !root.matches(".is-map-moving, .is-smooth-zooming"), timeout);
    await simulatorDebugNextPaint(3);
    const released = simulatorDebugMapAlignmentSnapshot("released", lifted);
    const pair = pressed.compare(lifted);
    const aligned = sample => sample.tiles.samples > 0
      && (sample.zoom < 5.5 ? pair.segments > 0 : sample.snapshotLabels.samples > 0 && sample.snapshotSymbols.samples > 0)
      && [sample.tiles, sample.snapshotLabels, sample.snapshotSymbols, sample.liveLabels,
        sample.airwayAnchors, sample.pathAnchors].every(metric => metric.maxPx < 1 && !metric.invalid)
      && sample.waypointSnapshotShapeMismatches === 0;
    const passed = idle && held.moving && held.interactionMode === type && !released.moving
      && held.snapshotMode === released.snapshotMode && !held.snapshotMode.includes("preview")
      && held.base === released.base && aligned(held) && aligned(released)
      && pair.compared > 0 && pair.maxAnchorErrorPx < 1 && !pair.missing && !pair.added
      && !pair.shapeMismatches && !pair.geometryMismatches;
    return { type, passed, held, released, pair };
  };
}

/**
 * 功能：保留 pan / zoom 的中间态，覆盖 flyTo / panBy 无法触发的按住交互阶段。
 * 输入：options.type 为 pan 或 zoom，可指定移动量、缩放倍率和保持时间。
 * 输出：按下前、保持中和释放后的坐标误差摘要。
 */
export async function runSimulatorHeldMapInteractionProbe(options = {}) {
  if (["aero", "vector"].includes(state.baseMap)) {
    await simulatorDebugWaitFor(() => document.querySelector(".vector-maplibre-base.is-visible")
      || state.baseMap === "terrain", 19_000, 120);
  }
  const prepareZoom = Number(options.prepareZoom);
  if (Number.isFinite(prepareZoom)) {
    await new Promise((resolve) => window.setTimeout(resolve, 600));
    map.setZoom(clampZoom(map, prepareZoom), { animate: false });
    await refreshNavOverlay();
  }
  const timeout = Math.max(1000, Number(options.waitForLabelsMs) || 12_000);
  if (!await simulatorDebugWaitFor(mapFrameReady, timeout)) throw new Error("Initial map did not settle");
  await simulatorDebugNextPaint(4);
  const before = simulatorDebugMapAlignmentSnapshot("before");
  const type = options.type === "zoom" ? "zoom" : "pan";
  const root = map.getContainer();
  const { mapRect, scaleX, scaleY } = mapViewportMetrics();
  const clientX = Math.round(mapRect.left + mapRect.width / 2);
  const clientY = Math.round(mapRect.top + mapRect.height / 2);
  const mouse = (name, t) => {
    const event = new MouseEvent(name, {
      bubbles: true, cancelable: true, button: 0, buttons: name === "mouseup" ? 0 : 1,
      clientX: clientX + Math.round((Number(options.deltaX) || 180) * t * scaleX),
      clientY: clientY + Math.round((Number(options.deltaY) || 96) * t * scaleY),
    });
    if (name === "mousedown" && !event.which) Object.defineProperty(event, "which", { value: 1 });
    root.dispatchEvent(event);
  };
  const gesture = (name, scale) => {
    const event = new Event(name, { bubbles: true, cancelable: true });
    Object.assign(event, { clientX, clientY, scale: scale ** (1 / MAP_ZOOM.trackpadGestureSpeed) });
    root.dispatchEvent(event);
  };
  let finish;
  try {
    // Use the normal camera adapter and Leaflet drag handler, including their
    // real finish paths. Neither directly repositions the pane for the test.
    if (type === "zoom") {
      gesture("gesturestart", 1);
      const scale = Math.max(0.05, Number(options.scale) || 1.34);
      for (let step = 1; step <= 4; step++) {
        gesture("gesturechange", scale ** (step / 4));
        await simulatorDebugNextPaint(1);
      }
    } else {
      mouse("mousedown", 0);
      for (let step = 1; step <= 5; step++) {
        mouse("mousemove", step / 5);
        await simulatorDebugNextPaint(1);
      }
    }
    await simulatorDebugNextPaint(3);
    postNativeEvent("runtimeDiagnostic", {
      level: "warning",
      message: `NavPlanner held map interaction ready ${JSON.stringify({ type, zoom: map.getZoom() })}`,
    });
    await new Promise(resolve => setTimeout(resolve, Math.max(300, Number(options.holdMs) || 2400)));
    finish = await captureHeldMapInteraction(type, timeout);
  } finally {
    if (type === "zoom") gesture("gestureend", 1);
    else mouse("mouseup", 1);
  }
  return { before, ...await finish() };
}

/**
 * 功能：为模拟器回归与文档截图生成一条确定性的 FR24 航迹。
 * 输入：options 可指定点数、起始时间、是否缩放地图及是否把图表量测写入调试日志。
 * 输出：航迹点数与 SVG 布局量测；不发起网络请求，也不会进入正式运行路径。
 */
async function runSimulatorSyntheticFR24Track(options = {}) {
  const routePoints = withDisplayLongitudes(state.currentRoutePayload?.points || [])
    .filter((point) => Number.isFinite(Number(point?.lat)) && Number.isFinite(Number(point?.lon)));
  if (routePoints.length < 2) {
    return { passed: false, reason: "route missing", pointCount: 0 };
  }

  const cumulativeDistances = [0];
  for (let index = 1; index < routePoints.length; index += 1) {
    cumulativeDistances.push(
      cumulativeDistances[index - 1] + Math.max(0.001, greatCircleDistanceNm(routePoints[index - 1], routePoints[index])),
    );
  }
  const totalDistanceNm = cumulativeDistances[cumulativeDistances.length - 1];
  const pointCount = Math.round(clampNumber(Number(options.pointCount) || 480, 120, 5000));
  const startTimestamp = Math.floor(Number(options.startTimestamp) || 1_775_347_200);
  const durationSeconds = Math.round(clampNumber(Number(options.durationSeconds) || totalDistanceNm * 7.7, 3600, 14400));
  let segmentIndex = 0;
  const trackPoints = Array.from({ length: pointCount }, (_, index) => {
    const ratio = index / Math.max(1, pointCount - 1);
    const targetDistance = ratio * totalDistanceNm;
    while (
      segmentIndex < routePoints.length - 2
      && cumulativeDistances[segmentIndex + 1] < targetDistance
    ) {
      segmentIndex += 1;
    }
    const segmentStart = routePoints[segmentIndex];
    const segmentEnd = routePoints[segmentIndex + 1];
    const segmentDistance = Math.max(0.001, cumulativeDistances[segmentIndex + 1] - cumulativeDistances[segmentIndex]);
    const segmentRatio = clampNumber(
      (targetDistance - cumulativeDistances[segmentIndex]) / segmentDistance,
      0,
      1,
    );
    const climbRatio = clampNumber(ratio / 0.19, 0, 1);
    const descentRatio = clampNumber((1 - ratio) / 0.23, 0, 1);
    const altitudeRatio = Math.min(
      climbRatio * climbRatio * (3 - 2 * climbRatio),
      descentRatio * descentRatio * (3 - 2 * descentRatio),
    );
    const speedRatio = Math.min(
      clampNumber(ratio / 0.13, 0, 1),
      clampNumber((1 - ratio) / 0.17, 0, 1),
    );
    return {
      lat: Number(segmentStart.lat) + (Number(segmentEnd.lat) - Number(segmentStart.lat)) * segmentRatio,
      lon: Number(segmentStart.lon) + (Number(segmentEnd.lon) - Number(segmentStart.lon)) * segmentRatio,
      timestamp: startTimestamp + Math.round(durationSeconds * ratio),
      altitude_ft: Math.round(650 + altitudeRatio * 36_350),
      speed_kt: Math.round(170 + speedRatio * 295),
    };
  });

  const departure = state.currentRouteAirports?.departure || elements.departureInput?.value || "LGAV";
  const arrival = state.currentRouteAirports?.arrival || elements.arrivalInput?.value || "EDDM";
  const syntheticFlight = {
    fr24_id: "SIM-LGAV-EDDM-A3802",
    flight: "A3 802",
    callsign: "AEE802",
    origin_icao: departure,
    dest_icao: arrival,
    airline: "Aegean Airlines",
    aircraft: "A320-232",
    aircraft_registration: "SX-DVV",
    status: currentLanguage() === "zh-Hans" ? "已落地" : "Landed",
    scheduled_departure: startTimestamp - 240,
    actual_departure: startTimestamp,
    scheduled_arrival: startTimestamp + durationSeconds + 180,
    actual_arrival: startTimestamp + durationSeconds,
    duration_seconds: durationSeconds,
  };
  if (options.verifyPlanSync === true) {
    elements.departureInput.value = "";
    elements.arrivalInput.value = "";
  }
  renderFR24Flights([syntheticFlight], { prefix: "simulator-screenshot" });
  const flightKey = state.fr24Flights.keys().next().value;
  const drawnCount = drawFR24TrackPoints(trackPoints, {
    fitBounds: options.fitBounds !== false,
    recordHistory: false,
  });
  if (drawnCount >= 2 && flightKey) {
    setFR24CurrentDrawnCard(flightKey);
  }
  let planSync = null;
  if (options.verifyPlanSync === true) {
    await syncPlanAirportsFromFR24Flight(syntheticFlight);
    const synchronizedDeparture = elements.departureInput.value.trim().toUpperCase();
    const synchronizedArrival = elements.arrivalInput.value.trim().toUpperCase();
    const trackReady = state.fr24TrackPayload?.planned !== true
      && (state.fr24TrackPayload?.track_points?.length || 0) >= 2;
    let matchAccepted = true;
    if (options.verifyCurrentMatch === true) {
      await matchCurrentFR24Track();
      matchAccepted = elements.fr24QueryStatus?.textContent !== t("query.noFR24Track")
        && Boolean(state.currentRoutePayload?.points?.length);
    }
    planSync = {
      departure: synchronizedDeparture,
      arrival: synchronizedArrival,
      trackReady,
      matchAccepted,
      passed: synchronizedDeparture === departure
        && synchronizedArrival === arrival
        && trackReady
        && matchAccepted,
    };
  }
  setFR24QueryStatus(t("query.drawn", { count: drawnCount }));
  await simulatorDebugNextPaint(3);
  scheduleFR24ProfileChartResize();
  await simulatorDebugNextPaint(3);

  const svg = elements.fr24ProfileSvg;
  const rect = svg?.getBoundingClientRect();
  const viewBox = svg?.viewBox?.baseVal;
  const scaleX = rect && viewBox?.width ? rect.width / viewBox.width : 0;
  const scaleY = rect && viewBox?.height ? rect.height / viewBox.height : 0;
  const chartMetrics = {
    viewBoxWidth: Number((viewBox?.width || 0).toFixed(2)),
    viewBoxHeight: Number((viewBox?.height || 0).toFixed(2)),
    clientWidth: svg?.clientWidth || 0,
    clientHeight: svg?.clientHeight || 0,
    renderedWidth: Number((rect?.width || 0).toFixed(2)),
    renderedHeight: Number((rect?.height || 0).toFixed(2)),
    scaleX: Number(scaleX.toFixed(4)),
    scaleY: Number(scaleY.toFixed(4)),
    axisScaleRatio: scaleX > 0 ? Number((scaleY / scaleX).toFixed(4)) : 0,
  };
  const result = {
    passed: drawnCount === pointCount
      && chartMetrics.viewBoxWidth === chartMetrics.clientWidth
      && chartMetrics.viewBoxHeight === chartMetrics.clientHeight
      && Math.abs(chartMetrics.axisScaleRatio - 1) <= 0.02
      && (planSync?.passed ?? true),
    pointCount: drawnCount,
    totalDistanceNm: Number(totalDistanceNm.toFixed(1)),
    chartMetrics,
    planSync,
  };
  writeLocalStorageValue("navplannerDebugSyntheticFR24Result", JSON.stringify(result));
  if (options.reportMetrics === true) {
    postNativeEvent("runtimeDiagnostic", {
      level: result.passed ? "warning" : "error",
      message: `NavPlanner FR24 profile regression ${JSON.stringify(result)}`,
    });
  }
  return result;
}

async function runSimulatorSyntheticFR24PlannedFlight(options = {}) {
  const departure = String(options.departure || "FRA").trim().toUpperCase();
  const arrival = String(options.arrival || "MUC").trim().toUpperCase();
  const originalPlan = state.currentRoutePayload;
  const planInputs = () => [elements.departureInput.value, elements.arrivalInput.value, elements.routeInput.value,
    state.selectedRunways.departure, state.selectedRunways.arrival];
  const originalInputs = planInputs();
  const scheduledDeparture = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
  const flight = {
    flight: String(options.flight || "SIM131"),
    callsign: String(options.callsign || "SIM131"),
    origin_iata: departure,
    dest_iata: arrival,
    airline: "SimNav",
    aircraft: "",
    status: "Scheduled",
    scheduled_departure: scheduledDeparture,
    scheduled_arrival: scheduledDeparture + 2 * 3600,
    duration_seconds: 2 * 3600,
  };
  setMobileBottomTab("query");
  setDetailTab("query");
  renderFR24Flights([flight], { history: true, prefix: "simulator-planned" });
  const key = state.fr24Flights.keys().next().value;
  const cardBefore = key
    ? document.querySelector(`[data-fr24-card-key="${CSS.escape(key)}"]`)
    : null;
  const plannedClassBefore = cardBefore?.classList.contains("is-planned") || false;
  const plannedBadgeBefore = cardBefore?.querySelector(".query-flight-badge-planned")?.textContent?.trim() || "";
  const matchDisabledBefore = Boolean(cardBefore?.querySelector('[data-fr24-action="match"]')?.disabled);
  if (key && options.draw !== false) {
    await downloadAndDrawFR24Track(key);
  }
  await simulatorDebugNextPaint(3);
  let dashedLayerCount = 0;
  let solidLayerCount = 0;
  fr24TrackLayerGroup.eachLayer((layer) => {
    if (!(layer instanceof L.Polyline)) {
      return;
    }
    if (String(layer.options?.dashArray || "").trim()) {
      dashedLayerCount += 1;
    } else {
      solidLayerCount += 1;
    }
  });
  const track = state.fr24TrackPayload?.track_points || [];
  const planUnchanged = originalPlan === state.currentRoutePayload
    && planInputs().every((input, index) => input === originalInputs[index]);
  const previewEndpoints = departure === "FRA" && arrival === "MUC"
    ? track.length >= 2
      && greatCircleDistanceNm(track[0], { lat: 50.033306, lon: 8.570456 }) < 0.5
      && greatCircleDistanceNm(track[track.length - 1], { lat: 48.353783, lon: 11.786086 }) < 0.5
    : track.length >= 2;
  const result = {
    passed: plannedClassBefore
      && Boolean(plannedBadgeBefore)
      && matchDisabledBefore
      && planUnchanged
      && previewEndpoints
      && state.fr24TrackPayload?.planned === true
      && dashedLayerCount > 0
      && solidLayerCount === 0
      && Boolean(elements.fr24ProfileCard?.classList.contains("hidden")),
    flight: flight.flight,
    planUnchanged,
    previewEndpoints,
    departure: elements.departureInput?.value || "",
    arrival: elements.arrivalInput?.value || "",
    plannedClass: plannedClassBefore,
    plannedBadge: plannedBadgeBefore,
    matchDisabled: matchDisabledBefore,
    trackPointCount: state.fr24TrackPayload?.track_points?.length || 0,
    plannedPayload: state.fr24TrackPayload?.planned === true,
    dashedLayerCount,
    solidLayerCount,
    profileHidden: elements.fr24ProfileCard?.classList.contains("hidden") || false,
    queryStatus: elements.fr24QueryStatus?.textContent || "",
  };
  writeLocalStorageValue("navplannerDebugSyntheticFR24PlannedResult", JSON.stringify(result));
  if (options.reportMetrics === true) {
    postNativeEvent("runtimeDiagnostic", {
      level: result.passed ? "warning" : "error",
      message: `NavPlanner FR24 planned regression ${JSON.stringify(result)}`,
    });
  }
  return result;
}

function simulatorDebugSvgMetrics(svg) {
  const rect = svg?.getBoundingClientRect();
  const viewBox = svg?.viewBox?.baseVal;
  const scaleX = rect && viewBox?.width ? rect.width / viewBox.width : 0;
  const scaleY = rect && viewBox?.height ? rect.height / viewBox.height : 0;
  return {
    viewBoxWidth: Number((viewBox?.width || 0).toFixed(2)),
    viewBoxHeight: Number((viewBox?.height || 0).toFixed(2)),
    clientWidth: svg?.clientWidth || 0,
    clientHeight: svg?.clientHeight || 0,
    renderedWidth: Number((rect?.width || 0).toFixed(2)),
    renderedHeight: Number((rect?.height || 0).toFixed(2)),
    axisScaleRatio: scaleX > 0 ? Number((scaleY / scaleX).toFixed(4)) : 0,
  };
}

async function simulatorDebugSelectAirportFromInput(slot, ident) {
  const target = elements[`${slot}Input`];
  const results = elements[`${slot}Results`];
  if (!target || !results) {
    return { passed: false, slot, ident, reason: "input missing", elapsedMs: 0 };
  }
  const startedAt = performance.now();
  const suppressedWait = Math.max(0, state.searchSuppressedUntil - performance.now() + 24);
  if (suppressedWait > 0) {
    await new Promise((resolve) => window.setTimeout(resolve, suppressedWait));
  }
  target.focus({ preventScroll: true });
  target.value = ident;
  target.dispatchEvent(new InputEvent("input", { bubbles: true, data: ident, inputType: "insertText" }));
  const rendered = await simulatorDebugWaitFor(() => (
    !results.classList.contains("hidden")
    && Array.from(results.querySelectorAll(".search-item")).some((row) => (
      row.querySelector(".search-item-title")?.textContent?.trim().toUpperCase() === ident
    ))
  ), 5000, 40);
  const row = Array.from(results.querySelectorAll(".search-item")).find((item) => (
    item.querySelector(".search-item-title")?.textContent?.trim().toUpperCase() === ident
  ));
  row?.click();
  const loaded = rendered && Boolean(row) && await simulatorDebugWaitFor(() => (
    state[`${slot}Airport`]?.airport_identifier === ident
  ), 8000, 60);
  return {
    passed: loaded,
    slot,
    ident,
    rendered,
    selected: Boolean(row),
    loadedIdent: state[`${slot}Airport`]?.airport_identifier || "",
    elapsedMs: Math.round(performance.now() - startedAt),
  };
}

export async function runSimulatorWorkflowStress(options = {}) {
  const repeatCount = Math.round(clampNumber(Number(options.repeatCount) || 5, 1, 10));
  const departure = String(options.departure || "LGAV").trim().toUpperCase();
  const arrival = String(options.arrival || "EDDM").trim().toUpperCase();
  const cycles = [];
  const frameDeltas = [];
  const longTasks = [];
  let previousFrame = 0;
  let frameHandle = 0;
  let sampling = true;
  const sampleFrame = (timestamp) => {
    if (previousFrame) {
      frameDeltas.push(timestamp - previousFrame);
    }
    previousFrame = timestamp;
    if (sampling) {
      frameHandle = window.requestAnimationFrame(sampleFrame);
    }
  };
  frameHandle = window.requestAnimationFrame(sampleFrame);
  let longTaskObserver = null;
  if (typeof PerformanceObserver === "function") {
    try {
      longTaskObserver = new PerformanceObserver((list) => {
        list.getEntries().forEach((entry) => longTasks.push(Number(entry.duration.toFixed(2))));
      });
      longTaskObserver.observe({ type: "longtask", buffered: true });
    } catch (_error) {
      longTaskObserver = null;
    }
  }

  for (let iteration = 0; iteration < repeatCount; iteration += 1) {
    const cycleStartedAt = performance.now();
    setMobileBottomTab("plan");
    const departureSelection = await simulatorDebugSelectAirportFromInput("departure", departure);
    const arrivalSelection = await simulatorDebugSelectAirportFromInput("arrival", arrival);

    // A programmatic row.click() omits pointerdown, which normally dismisses
    // the keyboard. Its fixed-height layout has no draggable sheet.
    elements.arrivalInput.blur();
    await simulatorDebugWaitFor(() => !document.body.dataset.mobileKeyboard, 1500, 32);
    await simulatorDebugNextPaint(2);
    const planStartedAt = performance.now();
    await buildRoute({ forceAuto: true });
    const planElapsedMs = Math.round(performance.now() - planStartedAt);
    const routeAfterPlan = simulatorDebugRouteViewportSnapshot();

    const bannerSamples = [];
    const viewportAfterPanelSettles = async () => {
      const startedAt = performance.now();
      let snapshot = simulatorDebugRouteViewportSnapshot();
      let lastView = null;
      let stableSince = 0;
      while (performance.now() - startedAt < 2600) {
        const center = map.getCenter();
        const view = [map.getSize().x, map.getSize().y, map.getZoom(), center.lat, center.lng];
        if (lastView && view.every((value, index) => Math.abs(value - lastView[index]) < 0.005)) {
          if (!stableSince) stableSince = performance.now();
        } else {
          stableSince = 0;
        }
        const idle = !map._animatingZoom && !map._panAnim?._inProgress;
        if (idle && !state.routeAutoFitTimer && !state.mobilePanelResizeFrame
            && stableSince && performance.now() - stableSince >= 120) return snapshot;
        lastView = view;
        await new Promise(resolve => window.setTimeout(resolve, 24));
        snapshot = simulatorDebugRouteViewportSnapshot();
      }
      return { ...snapshot, settleTimeout: true };
    };
    const ratios = [24, 72, 32, 64, 46];
    for (const ratio of ratios) {
      applyMobilePanelMapRatio(ratio);
      await simulatorDebugNextPaint(2);
      await new Promise((resolve) => window.setTimeout(resolve, 80));
      bannerSamples.push({ ratio, routeViewport: await viewportAfterPanelSettles() });
    }
    const panelHeights = new Set(bannerSamples.map(sample => sample.routeViewport.viewportHeight));
    const panelResized = !routeAfterPlan.mobileLayout || panelHeights.size >= 3;

    const tabStartedAt = performance.now();
    for (const tab of ["airport", "query", "calculate", "settings", "plan", "calculate"]) {
      setMobileBottomTab(tab);
      await simulatorDebugNextPaint(2);
    }
    const tabElapsedMs = Math.round(performance.now() - tabStartedAt);

    state.calculateZfwKg = 60_500 + iteration * 650;
    state.calculateFuelKg = 8_100 + iteration * 420;
    state.calculateCruiseAltitudeFt = 35_000 + iteration * 500;
    state.calculateCruiseMach = 0.76 + iteration * 0.005;
    state.calculateDescentRateFpm = 1_500 + iteration * 100;
    state.calculateProfileZoom = 1 + iteration * 0.18;
    state.calculateProfilePanRatio = iteration / Math.max(1, repeatCount - 1);
    syncCalculateControls();
    const calculateStartedAt = performance.now();
    scheduleCalculateRender();
    await new Promise((resolve) => window.setTimeout(resolve, 320));
    await simulatorDebugNextPaint(4);
    const calculateElapsedMs = Math.round(performance.now() - calculateStartedAt);

    applyThemeMode(iteration % 2 ? "night" : "day", { persist: false });
    applyWeightUnit(iteration % 2 ? "lb" : "kg", { persist: false, announce: false });
    applyPressureUnit(iteration % 2 ? "in" : "hpa", { persist: false, announce: false });
    setMapSourceMode(iteration % 2 ? "offline" : "online", { persist: false });
    updateMapTypeOptionState();

    const routePoints = withDisplayLongitudes(state.currentRoutePayload?.points || []);
    if (routePoints.length >= 2) {
      const focus = routePoints[Math.round((routePoints.length - 1) * ((iteration + 1) / (repeatCount + 1)))];
      await simulatorDebugWaitForMapAction(() => {
        map.flyTo([focus.lat, focus.lon], 5.8 + (iteration % 3) * 0.7, { duration: 0.24 });
      });
      await simulatorDebugWaitForMapAction(() => {
        map.panBy([iteration % 2 ? 120 : -120, iteration % 2 ? -80 : 80], { animate: true, duration: 0.2 });
      });
      await simulatorDebugWaitForMapAction(() => {
        map.fitBounds(L.latLngBounds(routePoints.map(latLngForPoint)), {
          padding: [32, 32],
          maxZoom: 6.5,
          animate: false,
        });
      }, 900);
    }
    scheduleRouteLabelRender();
    await simulatorDebugNextPaint(4);

    const root = document.documentElement;
    const cycleResult = {
      iteration: iteration + 1,
      elapsedMs: Math.round(performance.now() - cycleStartedAt),
      airportSelections: [departureSelection, arrivalSelection],
      planElapsedMs,
      routePointCount: state.currentRoutePayload?.points?.length || 0,
      planStatus: elements.statusText?.textContent || "",
      routeAfterPlan,
      bannerSamples,
      panelResized,
      tabElapsedMs,
      calculateElapsedMs,
      calculateStatus: elements.calcStatusText?.textContent || "",
      calculateProfileSampleCount: state.calculateProfileData?.samples?.length || 0,
      selectedProcedures: cloneJSON(state.selectedProcedures),
      mapSourceMode: currentMapSourceMode(),
      weatherChart: simulatorDebugSvgMetrics(elements.calcWeatherProfileSvg),
      speedChart: simulatorDebugSvgMetrics(elements.calcSpeedProfileSvg),
      routeLabels: simulatorDebugRouteLabelSnapshot(`workflow-${iteration + 1}`),
      horizontalOverflowPx: Math.max(0, root.scrollWidth - root.clientWidth),
      finalRouteViewport: simulatorDebugRouteViewportSnapshot(),
    };
    cycles.push(cycleResult);
    postNativeEvent("runtimeDiagnostic", {
      level: cycleResult.airportSelections.every((item) => item.passed) ? "warning" : "error",
      message: `NavPlanner workflow stress cycle ${JSON.stringify({
        iteration: cycleResult.iteration,
        elapsedMs: cycleResult.elapsedMs,
        airportSelections: cycleResult.airportSelections,
        planElapsedMs: cycleResult.planElapsedMs,
        routePointCount: cycleResult.routePointCount,
        routeAfterPlan: cycleResult.routeAfterPlan,
        panelResized,
        bannerSamples: cycleResult.bannerSamples.map(({ ratio, routeViewport }) => ({
          ratio,
          size: routeViewport.mapSize,
          zoom: routeViewport.zoom,
          clippedPoints: routeViewport.clippedPoints,
          clippedLabels: routeViewport.clippedLabels,
          autoFitPasses: routeViewport.routeAutoFitPasses,
          autoFitSize: routeViewport.routeAutoFitLastSize,
          animating: routeViewport.mapAnimating,
        })),
        tabElapsedMs: cycleResult.tabElapsedMs,
        calculateElapsedMs: cycleResult.calculateElapsedMs,
        weatherAxisScaleRatio: cycleResult.weatherChart.axisScaleRatio,
        speedAxisScaleRatio: cycleResult.speedChart.axisScaleRatio,
        routeLabelOverlapCount: cycleResult.routeLabels.overlapCount,
        horizontalOverflowPx: cycleResult.horizontalOverflowPx,
        finalRouteViewport: cycleResult.finalRouteViewport,
      })}`,
    });
  }

  sampling = false;
  if (frameHandle) {
    window.cancelAnimationFrame(frameHandle);
  }
  longTaskObserver?.disconnect();
  const airportFailures = cycles.flatMap((cycle) => cycle.airportSelections).filter((item) => !item.passed);
  const chartTolerance = 0.02;
  const result = {
    repeatCount,
    passed: airportFailures.length === 0
      && cycles.every((cycle) => cycle.routePointCount >= 2)
      && cycles.every((cycle) => cycle.calculateProfileSampleCount >= 2)
      && cycles.every((cycle) => Boolean(cycle.selectedProcedures?.star))
      && cycles.every((cycle) => cycle.horizontalOverflowPx === 0)
      && cycles.every((cycle) => cycle.panelResized)
      && cycles.every((cycle) => (
        cycle.routeAfterPlan.clippedPoints === 0 && cycle.routeAfterPlan.clippedLabels === 0
      ))
      && cycles.every((cycle) => cycle.bannerSamples.every((sample) => (
        !sample.routeViewport.settleTimeout && sample.routeViewport.clippedPoints === 0 && sample.routeViewport.clippedLabels === 0
      )))
      && cycles.every((cycle) => (
        Math.abs(cycle.weatherChart.axisScaleRatio - 1) <= chartTolerance
        && Math.abs(cycle.speedChart.axisScaleRatio - 1) <= chartTolerance
      )),
    airportFailureCount: airportFailures.length,
    frames: simulatorDebugFrameSummary(frameDeltas),
    longTasks: {
      count: longTasks.length,
      maxMs: Number(Math.max(0, ...longTasks).toFixed(2)),
      over100ms: longTasks.filter((value) => value > 100).length,
    },
    cycles,
  };
  writeLocalStorageValue("navplannerDebugWorkflowStressResult", JSON.stringify(result));
  postNativeEvent("runtimeDiagnostic", {
    level: result.passed ? "warning" : "error",
    message: `NavPlanner workflow stress summary ${JSON.stringify({
      repeatCount: result.repeatCount,
      passed: result.passed,
      airportFailureCount: result.airportFailureCount,
      frames: result.frames,
      longTasks: result.longTasks,
      cycleElapsedMs: result.cycles.map((item) => item.elapsedMs),
      planElapsedMs: result.cycles.map((item) => item.planElapsedMs),
      calculateElapsedMs: result.cycles.map((item) => item.calculateElapsedMs),
      calculateProfileSampleCounts: result.cycles.map((item) => item.calculateProfileSampleCount),
      selectedProcedureTypes: result.cycles.map((item) => (
        Object.entries(item.selectedProcedures || {})
          .filter(([, value]) => Boolean(value))
          .map(([type]) => type)
      )),
      calculateStatuses: result.cycles.map((item) => item.calculateStatus),
      mapSourceModes: result.cycles.map((item) => item.mapSourceMode),
      maxBannerClippedPoints: Math.max(0, ...result.cycles.flatMap((item) => (
        item.bannerSamples.map((sample) => sample.routeViewport.clippedPoints)
      ))),
      maxBannerClippedLabels: Math.max(0, ...result.cycles.flatMap((item) => (
        item.bannerSamples.map((sample) => sample.routeViewport.clippedLabels)
      ))),
      weatherAxisScaleRatios: result.cycles.map((item) => item.weatherChart.axisScaleRatio),
      speedAxisScaleRatios: result.cycles.map((item) => item.speedChart.axisScaleRatio),
    })}`,
  });
  return result;
}

/**
 * 功能：在 DEBUG 回归中阻断在线天气与 FR24 请求，验证本地规划和剖面降级仍可继续使用。
 * 输入：options 可指定等待超时。
 * 输出：被阻断请求、剖面状态、FR24 错误状态和核心本地数据保留情况。
 */
async function runSimulatorOnlineFailureFallbackProbe(options = {}) {
  if (!state.currentRoutePayload?.points?.length) {
    await buildRoute({ forceAuto: true });
  }
  // 自动规划会触发一次真实天气请求；先等它收敛，避免旧请求晚到后覆盖本轮故障注入。
  setMobileBottomTab("calculate");
  scheduleCalculateRender();
  await simulatorDebugWaitFor(() => (
    Boolean(state.calculateOnlineWeatherSignature) && !state.calculateOnlineWeatherPending
  ), Math.max(1500, Number(options.timeoutMs) || 8000), 60);
  const originalFetch = window.fetch;
  const blockedUrls = [];
  window.fetch = (input, init) => {
    const url = String(input?.url || input || "");
    if (url.includes("/api/weather/open-meteo") || url.includes("/api/fr24/")) {
      blockedUrls.push(url);
      return Promise.reject(new TypeError("simulated offline"));
    }
    return originalFetch.call(window, input, init);
  };

  try {
    state.calculateOnlineWeatherController?.abort();
    state.calculateOnlineWeatherController = null;
    state.calculateOnlineWeather = null;
    state.calculateOnlineWeatherSignature = "";
    state.calculateOnlineWeatherPending = false;
    state.calculateOnlineWeatherError = "";
    scheduleCalculateRender();
    await simulatorDebugWaitFor(() => (
      blockedUrls.some((url) => url.includes("/api/weather/open-meteo"))
      && !state.calculateOnlineWeatherPending
      && Boolean(state.calculateOnlineWeatherError)
    ), Math.max(1500, Number(options.timeoutMs) || 8000), 60);
    await simulatorDebugNextPaint(3);

    setMobileBottomTab("query");
    await searchFR24Flights();
    await new Promise((resolve) => window.setTimeout(resolve, 180));

    const routePointCount = state.currentRoutePayload?.points?.length || 0;
    const profileSampleCount = state.calculateProfileData?.samples?.length || 0;
    const selectedProcedureTypes = Object.entries(state.selectedProcedures || {})
      .filter(([, value]) => Boolean(value))
      .map(([type]) => type);
    const result = {
      passed: blockedUrls.some((url) => url.includes("/api/weather/open-meteo"))
        && blockedUrls.some((url) => url.includes("/api/fr24/"))
        && routePointCount >= 2
        && profileSampleCount >= 2
        && !state.calculateProfileData?.weatherOnline
        && Boolean(state.calculateOnlineWeatherError),
      blockedRequestCount: blockedUrls.length,
      blockedKinds: {
        weather: blockedUrls.filter((url) => url.includes("/api/weather/open-meteo")).length,
        fr24: blockedUrls.filter((url) => url.includes("/api/fr24/")).length,
      },
      routePointCount,
      profileSampleCount,
      selectedProcedureTypes,
      weatherOnline: Boolean(state.calculateProfileData?.weatherOnline),
      weatherError: state.calculateOnlineWeatherError,
      calculateStatus: elements.calcStatusText?.textContent || "",
      fr24Status: elements.fr24QueryStatus?.textContent || "",
    };
    writeLocalStorageValue("navplannerDebugOnlineFailureFallbackResult", JSON.stringify(result));
    postNativeEvent("runtimeDiagnostic", {
      level: result.passed ? "warning" : "error",
      message: `NavPlanner online failure fallback result ${JSON.stringify(result)}`,
    });
    return result;
  } finally {
    window.fetch = originalFetch;
  }
}

export async function runSimulatorFR24Stress(options = {}) {
  const repeatCount = Math.round(clampNumber(Number(options.repeatCount) || 5, 1, 10));
  const action = options.action === "match" ? "match" : "draw";
  const searchEach = options.searchEach === true;
  const queries = [];
  const actions = [];
  setMobileBottomTab("query");
  for (let iteration = 0; iteration < repeatCount; iteration += 1) {
    if (searchEach || iteration === 0 || !state.fr24Flights.size) {
      const queryStartedAt = performance.now();
      await searchFR24Flights();
      const queryResult = {
        iteration: iteration + 1,
        elapsedMs: Math.round(performance.now() - queryStartedAt),
        flightCount: state.fr24Flights.size,
        status: elements.fr24QueryStatus?.textContent || "",
        error: elements.fr24QueryStatus?.classList.contains("settings-status-error") || false,
      };
      queries.push(queryResult);
      postNativeEvent("runtimeDiagnostic", {
        level: queryResult.error ? "error" : "warning",
        message: `NavPlanner FR24 stress query ${JSON.stringify(queryResult)}`,
      });
    }
    const keys = Array.from(state.fr24Flights.keys());
    const key = keys.length ? keys[iteration % keys.length] : "";
    const flight = key ? state.fr24Flights.get(key) : null;
    const actionStartedAt = performance.now();
    if (key && action === "match") {
      await matchFR24FlightTrack(key);
    } else if (key) {
      await downloadAndDrawFR24Track(key);
    }
    scheduleFR24ProfileChartResize();
    await simulatorDebugNextPaint(4);
    const actionResult = {
      iteration: iteration + 1,
      action,
      key,
      flight: flightPrimaryLabel(flight || {}),
      elapsedMs: Math.round(performance.now() - actionStartedAt),
      status: elements.fr24QueryStatus?.textContent || "",
      error: elements.fr24QueryStatus?.classList.contains("settings-status-error") || false,
      trackPointCount: state.fr24TrackPayload?.track_points?.length || 0,
      currentDrawnKey: state.fr24CurrentDrawnKey || "",
      routePointCount: state.currentRoutePayload?.points?.length || 0,
      profileHidden: elements.fr24ProfileCard?.classList.contains("hidden") || false,
      profileChart: simulatorDebugSvgMetrics(elements.fr24ProfileSvg),
      routeViewport: simulatorDebugRouteViewportSnapshot(),
    };
    actions.push(actionResult);
    postNativeEvent("runtimeDiagnostic", {
      level: actionResult.error ? "error" : "warning",
      message: `NavPlanner FR24 stress action ${JSON.stringify(actionResult)}`,
    });
  }
  const result = {
    repeatCount,
    action,
    searchEach,
    passed: actions.length === repeatCount
      && actions.every((item) => !item.error && item.trackPointCount >= 2),
    queries,
    actions,
  };
  writeLocalStorageValue("navplannerDebugFR24StressResult", JSON.stringify(result));
  postNativeEvent("runtimeDiagnostic", {
    level: result.passed ? "warning" : "error",
    message: `NavPlanner FR24 stress summary ${JSON.stringify({
      repeatCount: result.repeatCount,
      action: result.action,
      searchEach: result.searchEach,
      passed: result.passed,
      queryElapsedMs: result.queries.map((item) => item.elapsedMs),
      queryFlightCounts: result.queries.map((item) => item.flightCount),
      actionElapsedMs: result.actions.map((item) => item.elapsedMs),
      actionTrackPointCounts: result.actions.map((item) => item.trackPointCount),
      actionErrors: result.actions.map((item) => item.error),
    })}`,
  });
  return result;
}

async function runSimulatorResetReplanProbe(options = {}) {
  const routePoints = state.currentRoutePayload?.points || [];
  if (routePoints.length < 2) {
    return { passed: false, reason: "initial route missing" };
  }
  const oldRouteSignature = JSON.stringify(routePoints.map((point) => [point.ident, point.lat, point.lon]));
  const oldRouteAirports = cloneJSON(state.currentRouteAirports);
  const syntheticTrack = routePoints.map((point, index) => ({
    lat: point.lat,
    lon: point.lon,
    altitude_ft: Math.round(Math.sin((index / Math.max(1, routePoints.length - 1)) * Math.PI) * 32000),
    timestamp: 1_760_000_000 + index * 90,
  }));
  drawFR24TrackPoints(syntheticTrack, { fitBounds: false });
  renderFR24Flights([{
    fr24_id: "SIM-RESET-PROBE",
    flight: "NP001",
    callsign: "NP001",
    origin_icao: oldRouteAirports?.departure,
    dest_icao: oldRouteAirports?.arrival,
    airline: "Simulator Probe",
    aircraft: "A320",
    status: "landed",
  }]);
  scheduleCalculateRender();
  await simulatorDebugNextPaint(3);
  const oldProfileSignature = state.calculateRouteSignature;
  const oldProfileSampleCount = state.calculateProfileData?.samples?.length || 0;
  const changeSlot = AIRPORT_SLOTS.includes(options.slot) ? options.slot : "departure";
  const changedIdent = String(options.ident || "ZSSS").trim().toUpperCase();
  const input = elements[`${changeSlot}Input`];
  input.value = changedIdent;
  await loadAirportIntoPanel(changedIdent, changeSlot, { activate: false, focusMap: false });
  await simulatorDebugNextPaint(2);

  const routeSignatureAfterAirportChange = JSON.stringify(
    (state.currentRoutePayload?.points || []).map((point) => [point.ident, point.lat, point.lon]),
  );
  const buttonStyle = window.getComputedStyle(elements.resetAndReplanButton);
  const beforeReset = {
    changedAirport: state[`${changeSlot}Airport`]?.airport_identifier || "",
    inputValue: input.value,
    oldRouteAirports,
    currentRouteAirports: cloneJSON(state.currentRouteAirports),
    oldRouteRetained: routeSignatureAfterAirportChange === oldRouteSignature,
    oldProfileRetained: state.calculateRouteSignature === oldProfileSignature
      && (state.calculateProfileData?.samples?.length || 0) === oldProfileSampleCount,
    oldFR24TrackRetained: Boolean(state.fr24TrackPayload),
    oldFR24ResultRetained: state.fr24Flights.size === 1,
    resetButton: {
      text: elements.resetAndReplanButton?.textContent?.trim() || "",
      visible: Boolean(elements.resetAndReplanButton?.offsetParent),
      className: elements.resetAndReplanButton?.className || "",
      color: buttonStyle.color,
      backgroundColor: buttonStyle.backgroundColor,
      borderColor: buttonStyle.borderColor,
    },
  };
  writeLocalStorageValue("navplannerDebugResetReplanBefore", JSON.stringify(beforeReset));
  const pauseBeforeClickMs = Math.max(0, Number(options.pauseBeforeClickMs) || 0);
  if (pauseBeforeClickMs) {
    await new Promise((resolve) => window.setTimeout(resolve, pauseBeforeClickMs));
  }

  // The probe owns this synthetic plan. Answer only its synchronous prompt
  // and restore the native dialog before any other task can run.
  const confirm = window.confirm;
  try {
    window.confirm = () => true;
    elements.resetAndReplanButton.click();
  } finally {
    window.confirm = confirm;
  }
  const replanned = await simulatorDebugWaitFor(() => (
    !state.activeRouteAbortController
    && state.currentRouteAirports?.[changeSlot] === changedIdent
    && Boolean(state.currentRoutePayload)
  ));
  // Phones defer profile work while the calculation page is hidden.
  setMobileBottomTab("calculate");
  scheduleCalculateRender();
  await simulatorDebugNextPaint(4);
  const newRouteSignature = JSON.stringify(
    (state.currentRoutePayload?.points || []).map((point) => [point.ident, point.lat, point.lon]),
  );
  const afterReset = {
    replanned,
    currentRouteAirports: cloneJSON(state.currentRouteAirports),
    routeChanged: newRouteSignature !== oldRouteSignature,
    routePointCount: state.currentRoutePayload?.points?.length || 0,
    fr24TrackCleared: !state.fr24TrackPayload,
    fr24ResultsCleared: state.fr24Flights.size === 0,
    profileRecomputed: Boolean(state.calculateProfileData)
      && state.calculateRouteSignature !== oldProfileSignature,
    planStatus: elements.statusText?.textContent || "",
    queryStatus: elements.fr24QueryStatus?.textContent || "",
    resetButtonEnabled: !elements.resetAndReplanButton.disabled,
  };
  setMobileBottomTab("plan");
  return {
    beforeReset,
    afterReset,
    passed: beforeReset.oldRouteRetained
      && beforeReset.oldProfileRetained
      && beforeReset.oldFR24TrackRetained
      && beforeReset.oldFR24ResultRetained
      && afterReset.replanned
      && afterReset.routeChanged
      && afterReset.fr24TrackCleared
      && afterReset.fr24ResultsCleared
      && afterReset.profileRecomputed,
  };
}

// Exercise the actual WKWebView projection, glyphs and hit grid, rather than
// inferring coverage from the server's per-route label hints.
async function checkAirwayBadges() {
  markRouteViewportIntent("focused");
  await simulatorDebugWaitFor(() => !map._animatingZoom && !map._panAnim?._inProgress, 2500);
  const start = map.project([36, 93.25833333], 0);
  const delta = map.project([35.45083333, 94.20305556], 0).subtract(start);
  const results = [];
  applyOverlayDensity(2, { persist: false });
  const views = [[5.49, 0.5], [5.51, 0.5], [6, 0.5], [7, 0.5], [8.49, 0.5], [8.51, 0.5],
    [12, 0.23], [12, 0.83], [8.25, 0.42]];
  for (const [zoom, fraction] of views) {
    const center = map.unproject(start.add(delta.multiplyBy(fraction)), 0);
    map.setView(center, zoom, { animate: false });
    await refreshNavOverlay();
    await simulatorDebugWaitFor(() => !state.navOverlayAbortController
      && state.navOverlayBuildMetrics?.density === 2
      && Math.abs(state.navOverlayLabelStats?.zoom - zoom) < 0.01, 5000);
    await simulatorDebugNextPaint(2);
    const size = map.getSize();
    const hits = navigation.scene.labels.filter(item => {
      if (!item.drawn || item.text !== "L888") return false;
      const point = map.latLngToContainerPoint(item.latlng);
      return point.x >= item.sprite.width / 2 && point.x <= size.x - item.sprite.width / 2
        && point.y >= item.sprite.height / 2 && point.y <= size.y - item.sprite.height / 2
        && navigation.pick(point)?.label === item;
    });
    results.push({ zoom, fraction, hits: hits.length, zoomError: Math.abs(map.getZoom() - zoom) });
  }
  return { passed: results.every(view => view.hits > 0 && view.zoomError < 0.01), results };
}

async function checkRouteExchange() {
  const api = await import("../shared/route-exchange.js");
  const meta = buildRouteExchangeMeta();
  const formats = {
    pln: api.exportMSFSPln, fms: api.exportXPlaneFms, rte: api.exportPMDGRte,
    gpx: api.exportRouteGpx, geojson: api.exportRouteGeoJson,
    simnav: () => api.exportSimNavWorkspace(buildWorkspaceSnapshot()),
  };
  const results = {};
  for (const [extension, encode] of Object.entries(formats)) {
    const text = encode(state.currentRoutePayload, meta);
    const decoded = api.parseImportedFlightPlan("test." + extension, text);
    results[extension] = decoded.ok && decoded.departure === meta.departure && decoded.arrival === meta.arrival;
  }
  return { passed: Object.values(results).every(Boolean), results };
}

export async function applySimulatorDebugLaunch() {
  if (window.__NAVPLANNER_SIM_DEBUG_APPLIED) {
    return;
  }
  const config = simulatorDebugLaunchConfig();
  if (!config) {
    return;
  }
  const diagnosticAssertions = {
    passed: true,
    checks: {},
    errors: [],
  };
  const recordDiagnosticCheck = (name, check, failureMessage = name) => {
    diagnosticAssertions.checks[name] = check;
    if (!check.passed) {
      diagnosticAssertions.passed = false;
      diagnosticAssertions.errors.push(failureMessage);
    }
  };
  window.__NAVPLANNER_SIM_DEBUG_APPLIED = true;

  if (["system", "zh-Hans", "en"].includes(config.languageMode)) {
    applyLanguageMode(config.languageMode, { persist: false });
  }
  if (["system", "day", "night"].includes(config.themeMode)) {
    applyThemeMode(config.themeMode, { persist: false });
  }
  if (typeof config.darkMapEnabled === "boolean") {
    applyDarkMapEnabled(config.darkMapEnabled, { persist: false, announce: false });
  }
  if (["lb", "kg"].includes(config.weightUnit)) {
    applyWeightUnit(config.weightUnit, { persist: false, announce: false });
  }
  if (["in", "hpa"].includes(config.pressureUnit)) {
    applyPressureUnit(config.pressureUnit, { persist: false, announce: false });
  }
  if (typeof config.departure === "string") {
    elements.departureInput.value = config.departure.trim().toUpperCase();
  }
  if (typeof config.arrival === "string") {
    elements.arrivalInput.value = config.arrival.trim().toUpperCase();
  }
  if (typeof config.searchAirportQuery === "string") {
    const slot = AIRPORT_SLOTS.includes(config.searchAirportSlot) ? config.searchAirportSlot : "departure";
    const target = elements[`${slot}Input`];
    const results = elements[`${slot}Results`];
    setMobileBottomTab("plan");
    target.value = config.searchAirportQuery.trim();
    target.focus({ preventScroll: true });
    const debugSearchResults = await searchEntities(target, results);
    if (Number.isFinite(Number(config.searchProbeDelayMs))) {
      await new Promise((resolve) => window.setTimeout(resolve, Math.max(0, Number(config.searchProbeDelayMs))));
    }
    const resultsRect = results.getBoundingClientRect();
    const resultsStyle = window.getComputedStyle(results);
    writeLocalStorageValue("navplannerDebugSearchResult", JSON.stringify({
      query: config.searchAirportQuery,
      ids: debugSearchResults.map((item) => item.ident),
      renderedIds: Array.from(results.querySelectorAll(".search-item-title")).map((item) => item.textContent),
      emptyMessage: results.querySelector(".search-empty")?.textContent || "",
      hidden: results.classList.contains("hidden"),
      display: resultsStyle.display,
      visibility: resultsStyle.visibility,
      opacity: resultsStyle.opacity,
      rect: {
        top: Math.round(resultsRect.top),
        bottom: Math.round(resultsRect.bottom),
        left: Math.round(resultsRect.left),
        right: Math.round(resultsRect.right),
        width: Math.round(resultsRect.width),
        height: Math.round(resultsRect.height),
      },
      activeElement: document.activeElement?.id || document.activeElement?.tagName || "",
    }));
  }
  if (typeof config.route === "string") {
    elements.routeInput.value = config.route.trim().toUpperCase();
  }
  if (typeof config.departureRunway === "string") {
    state.selectedRunways.departure = config.departureRunway.trim().toUpperCase() || "ALL";
  }
  if (typeof config.arrivalRunway === "string") {
    state.selectedRunways.arrival = config.arrivalRunway.trim().toUpperCase() || "ALL";
  }

  let shouldSyncCalculateControls = false;
  if (typeof config.calculateManufacturer === "string") {
    state.calculateManufacturer = normalizeCalculateManufacturer(config.calculateManufacturer);
    shouldSyncCalculateControls = true;
  }
  if (typeof config.calculateAircraft === "string") {
    state.calculateAircraft = normalizeCalculateAircraft(config.calculateAircraft, state.calculateManufacturer);
    shouldSyncCalculateControls = true;
  }
  if (Number.isFinite(Number(config.zfwKg))) {
    state.calculateZfwKg = Number(config.zfwKg);
    shouldSyncCalculateControls = true;
  }
  if (Number.isFinite(Number(config.fuelKg))) {
    state.calculateFuelKg = Number(config.fuelKg);
    shouldSyncCalculateControls = true;
  }
  if (Number.isFinite(Number(config.cruiseAltitudeFt))) {
    state.calculateCruiseAltitudeFt = clampNumber(Number(config.cruiseAltitudeFt), 10000, 60000);
    shouldSyncCalculateControls = true;
  }
  if (Number.isFinite(Number(config.cruiseMach))) {
    state.calculateCruiseMach = Number(config.cruiseMach);
    shouldSyncCalculateControls = true;
  }
  if (Number.isFinite(Number(config.descentRateFpm))) {
    state.calculateDescentRateFpm = clampNumber(Number(config.descentRateFpm), 0, 4000);
    shouldSyncCalculateControls = true;
  }
  if (Number.isFinite(Number(config.profileZoom))) {
    state.calculateProfileZoom = clampNumber(Number(config.profileZoom), 1, 4);
    shouldSyncCalculateControls = true;
  }
  if (Number.isFinite(Number(config.profilePan))) {
    state.calculateProfilePanRatio = clampNumber(Number(config.profilePan), 0, 1);
    shouldSyncCalculateControls = true;
  }
  if (isCalculateWeatherSource(config.weatherSource)) {
    state.calculateWeatherSource = config.weatherSource;
    shouldSyncCalculateControls = true;
  }
  if (config.calculateLayerVisibility && typeof config.calculateLayerVisibility === "object") {
    forEachCalculateLayer((key) => {
      if (typeof config.calculateLayerVisibility[key] === "boolean") {
        state.calculateLayerVisibility[key] = config.calculateLayerVisibility[key];
      }
    });
    shouldSyncCalculateControls = true;
  }
  if (shouldSyncCalculateControls) {
    syncCalculateControls();
  }

  if (config.buildRoute) {
    await buildRoute({ forceAuto: config.forceAuto !== false });
  }
  if (config.mapOverlayVisibility && typeof config.mapOverlayVisibility === "object") {
    Object.keys(state.mapOverlayVisibility).forEach((key) => {
      if (typeof config.mapOverlayVisibility[key] === "boolean") {
        state.mapOverlayVisibility[key] = config.mapOverlayVisibility[key];
      }
    });
    applyMapOverlayVisibility();
  }
  if (config.hideNavOverlay === true) {
    state.simulatorDebugHideNavOverlay = true;
    state.navOverlayVersion += 1;
    state.navOverlayDrawVersion += 1;
    await refreshNavOverlay();
  }
  if (typeof config.fr24DepartureOverride === "string") {
    elements.departureInput.value = config.fr24DepartureOverride.trim().toUpperCase();
  }
  if (typeof config.fr24ArrivalOverride === "string") {
    elements.arrivalInput.value = config.fr24ArrivalOverride.trim().toUpperCase();
  }

  const mobileTab = typeof config.mobileTab === "string" ? config.mobileTab : config.tab;
  if (typeof mobileTab === "string") {
    setMobileBottomTab(mobileTab);
  }
  if (Array.isArray(config.tabStressSequence)) {
    const stressStartedAt = performance.now();
    state.detailRefreshRecords.clear();
    state.detailResourceExecutionCounts.clear();
    state.detailLayoutExecutionCount = 0;
    config.tabStressSequence.forEach((tab) => setMobileBottomTab(tab));
    await Promise.allSettled(
      Array.from(state.detailRefreshRecords.values())
        .map((record) => record.promise)
        .filter(Boolean),
    );
    await new Promise((resolve) => window.setTimeout(resolve, 180));
    writeLocalStorageValue("navplannerDebugTabStressResult", JSON.stringify({
      activeMobileTab: state.activeMobileTab,
      activeDetailTab: state.activeDetailTab,
      requestedTransitions: config.tabStressSequence.length,
      elapsedMs: Math.round(performance.now() - stressStartedAt),
      layoutExecutions: state.detailLayoutExecutionCount,
      resourceExecutions: Object.fromEntries(state.detailResourceExecutionCounts),
    }));
  }
  if (Number.isFinite(Number(config.mobilePanelMapRatio))) {
    applyMobilePanelMapRatio(Number(config.mobilePanelMapRatio));
  }
  const detailTab = typeof config.detailTab === "string"
    ? config.detailTab
    : (mobileTab === "calculate" ? "calculate" : "");
  if (detailTab) {
    setDetailTab(detailTab);
  }
  if (AIRPORT_SLOTS.includes(config.airportSlot)) {
    setActiveAirportSlot(config.airportSlot);
  }
  if (["sid", "star", "approach"].includes(config.procedurePreviewType)) {
    const selected = state.selectedProcedures[config.procedurePreviewType];
    if (selected) {
      await previewProcedure(
        config.procedurePreviewType,
        selected.airport,
        selected.procedure,
        selected.transition,
        {
          source: "manual",
          skipFitBounds: config.procedureFitBounds === false,
          recordHistory: false,
        },
      );
    }
  }
  if (["sid", "star", "approach"].includes(config.procedureOverviewType)) {
    const slot = AIRPORT_SLOTS.includes(config.procedureOverviewSlot)
      ? config.procedureOverviewSlot
      : "arrival";
    if (typeof config.procedureOverviewRunway === "string") {
      // 文档截图重放真实操作顺序：机场资料加载完成后，先选跑道，再点击程序总览标题。
      updateRunwayChoice(slot, config.procedureOverviewRunway.trim().toUpperCase());
    }
    await activateProcedureOverview(slot, config.procedureOverviewType, { force: true });
  }
  if (["online", "offline"].includes(config.settingsMapSource)) {
    // 截图只切换设置页的选择态与子菜单，不修改真实底图或持久化用户偏好。
    setMapSourceMode(config.settingsMapSource, { persist: false });
    updateMapTypeOptionState();
  }
  if (config.syntheticFR24Track === true || (config.syntheticFR24Track && typeof config.syntheticFR24Track === "object")) {
    const result = await runSimulatorSyntheticFR24Track(
      config.syntheticFR24Track === true ? {} : config.syntheticFR24Track,
    );
    recordDiagnosticCheck("syntheticFR24Track", { passed: result.passed });
  }
  if (config.syntheticFR24PlannedFlight === true || (config.syntheticFR24PlannedFlight && typeof config.syntheticFR24PlannedFlight === "object")) {
    const result = await runSimulatorSyntheticFR24PlannedFlight(
      config.syntheticFR24PlannedFlight === true ? {} : config.syntheticFR24PlannedFlight,
    );
    recordDiagnosticCheck("syntheticFR24PlannedFlight", { passed: result.passed });
  }
  if (config.resetReplanProbe && typeof config.resetReplanProbe === "object") {
    const result = await runSimulatorResetReplanProbe(config.resetReplanProbe);
    postNativeEvent("runtimeDiagnostic", { level: result.passed ? "warning" : "error",
      message: `NavPlanner reset replan ${JSON.stringify(result)}` });
    recordDiagnosticCheck("resetReplan", { passed: result.passed });
    writeLocalStorageValue("navplannerDebugResetReplanResult", JSON.stringify(result));
  }
  if (Array.isArray(config.routeLabelStressSequence)) {
    const result = await runSimulatorRouteLabelStress(config.routeLabelStressSequence);
    writeLocalStorageValue("navplannerDebugRouteLabelStressResult", JSON.stringify(result));
  }
  if (Array.isArray(config.airportMapStressSequence)) {
    const result = await runSimulatorAirportMapStress(config.airportMapStressSequence);
    writeLocalStorageValue("navplannerDebugAirportMapStressResult", JSON.stringify(result));
  }
  if (config.hdProbe) {
    const { tileCoverage } = await import("../map/raster.js");
    map.setView([39.992, 116.423], 9.7, { animate: false });
    await simulatorDebugWaitFor(() => state.navOverlayDrawZoom === 10
      && navigation.scene?.labels.length && tileCoverage(baseLayers.terrain).sharpRatio > 0.99, 12000);
    const tile = Object.values(baseLayers.terrain._tiles).find(entry =>
      entry.coords.z === baseLayers.terrain._tileZoom && entry.el._plannerDone)?.el;
    postNativeEvent("runtimeDiagnostic", {
      level: "warning",
      message: `NavPlanner HD probe ${JSON.stringify({
        dpr: devicePixelRatio, canvasRatio: navigation.frame?.ratio, labels: navigation.scene?.labels.length,
        labelSurface: navigation.labels.element.localName, symbolSurface: navigation.symbols.element.localName,
        symbols: navigation.scene?.symbols.length, tileRatio: tile ? tile.width / tile.clientWidth : null,
        ...tileCoverage(baseLayers.terrain),
      })}`,
    });
    await new Promise(resolve => setTimeout(resolve, 1100));
    if (state.offlineMapStatus?.resources?.some(item => item.active && item.kind === "vector")) {
      document.querySelector('[data-map-source-choice="offline"]').click();
      const visible = await simulatorDebugWaitFor(() =>
        document.querySelector(".vector-maplibre-base.is-visible") && vectorMap?.isStyleLoaded(), 10000);
      const zooms = new Set();
      const sample = () => zooms.add(vectorMap.getZoom());
      vectorMap?.on("render", sample);
      const root = map.getContainer();
      const rect = root.getBoundingClientRect();
      for (let i = 0; i < 18; i++) {
        root.dispatchEvent(new WheelEvent("wheel", {
          clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
          deltaY: i < 9 ? -12 : 12, bubbles: true, cancelable: true,
        }));
        await simulatorDebugNextPaint(1);
      }
      await new Promise(resolve => setTimeout(resolve, 500));
      vectorMap?.off("render", sample);
      postNativeEvent("runtimeDiagnostic", {
        level: "warning",
        message: `NavPlanner GL probe ${JSON.stringify({
          visible, zooms: zooms.size, zoom: map.getZoom(), glZoom: vectorMap?.getZoom(),
          features: vectorMap?.queryRenderedFeatures().length, labels: navigation.scene?.labels.length,
        })}`,
      });
      document.querySelector('[data-map-source-choice="online"]').click();
    }
  }
  if (config.navigationRendering) {
    const { runNavigationRendering } = await import("./rendering.js");
    const result = await runNavigationRendering();
    postNativeEvent("runtimeDiagnostic", {
      level: "warning",
      message: `NavPlanner navigation rendering ${JSON.stringify(result)}`,
    });
  }
  if (config.heldMapInteraction && typeof config.heldMapInteraction === "object") {
    const result = await runSimulatorHeldMapInteractionProbe(config.heldMapInteraction);
    result.after = { ...result.released, label: "after" };
    recordDiagnosticCheck("heldMapInteraction", { passed: result.passed });
    writeLocalStorageValue("navplannerDebugHeldMapInteractionResult", JSON.stringify(result));
    postNativeEvent("runtimeDiagnostic", {
      level: "warning",
      message: `NavPlanner held map interaction result ${JSON.stringify(result)}`,
    });
  }
  if (config.workflowStress && typeof config.workflowStress === "object") {
    const result = await runSimulatorWorkflowStress(config.workflowStress);
    recordDiagnosticCheck("workflowStress", { passed: result.passed });
  }
  if (config.onlineFailureFallbackProbe && typeof config.onlineFailureFallbackProbe === "object") {
    const result = await runSimulatorOnlineFailureFallbackProbe(config.onlineFailureFallbackProbe);
    recordDiagnosticCheck("onlineFailureFallbackProbe", { passed: result.passed });
  }
  if (config.fr24Stress && typeof config.fr24Stress === "object") {
    const result = await runSimulatorFR24Stress(config.fr24Stress);
    recordDiagnosticCheck("fr24Stress", { passed: result.passed });
  }
  if (config.runFR24Search === true) {
    setMobileBottomTab("query");
    await searchFR24Flights();
    const firstFlightKey = state.fr24Flights.keys().next().value;
    if (firstFlightKey && config.downloadFirstFR24Flight === true) {
      downloadAndDrawFR24Track(firstFlightKey).catch(setFR24ErrorStatus);
    } else if (firstFlightKey && config.matchFirstFR24Flight === true) {
      matchFR24FlightTrack(firstFlightKey).catch(setFR24ErrorStatus);
    }
    if (typeof config.postFR24Tab === "string") {
      setMobileBottomTab(config.postFR24Tab);
    }
    writeLocalStorageValue("navplannerDebugFR24Result", JSON.stringify({
      flightCount: state.fr24Flights.size,
      queryStatus: elements.fr24QueryStatus?.textContent || "",
      planStatus: elements.statusText?.textContent || "",
      accessSummary: elements.fr24AccessSummary?.textContent || "",
      activeMobileTab: state.activeMobileTab,
    }));
  }
  if (config.loadFR24Cache === true || config.matchFirstFR24CachedFlight === true) {
    setMobileBottomTab("query");
    if (elements.fr24CacheSearchInput && typeof config.cachedFlightQuery === "string") {
      elements.fr24CacheSearchInput.value = config.cachedFlightQuery;
    }
    await searchFR24Cache();
    const firstCachedFlightKey = state.fr24CacheFlights.keys().next().value;
    if (firstCachedFlightKey && config.matchFirstFR24CachedFlight === true) {
      matchFR24FlightTrack(firstCachedFlightKey).catch(setFR24ErrorStatus);
      window.setTimeout(() => {
        document.querySelector(`[data-fr24-card-key="${CSS.escape(firstCachedFlightKey)}"]`)
          ?.scrollIntoView({ block: "center" });
      }, 120);
    }
  }
  if (Array.isArray(config.detailScrollStressSequence)) {
    const tab = ["airport", "query", "calculate", "settings"].includes(config.detailScrollStressTab)
      ? config.detailScrollStressTab
      : state.activeDetailTab;
    setMobileBottomTab(tab);
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
    const host = detailScrollHost(tab);
    const panel = Array.from(elements.detailTabPanels)
      .find((item) => item.dataset.detailPanel === tab);
    const samples = [];
    let minVisibleCards = Number.POSITIVE_INFINITY;
    if (host && panel) {
      for (const rawRatio of config.detailScrollStressSequence) {
        const ratio = clampNumber(Number(rawRatio), 0, 1);
        host.scrollTop = (host.scrollHeight - host.clientHeight) * ratio;
        host.dispatchEvent(new Event("scroll"));
        await new Promise((resolve) => window.requestAnimationFrame(resolve));
        const hostRect = host.getBoundingClientRect();
        const visibleCards = Array.from(panel.querySelectorAll(".query-card, .query-flight-card, .calculate-card, .settings-card"))
          .filter((item) => {
            const rect = item.getBoundingClientRect();
            return rect.bottom > hostRect.top && rect.top < hostRect.bottom;
          }).length;
        minVisibleCards = Math.min(minVisibleCards, visibleCards);
        samples.push({ ratio, scrollTop: host.scrollTop, visibleCards });
      }
    }
    const nestedScrollableOwners = panel
      ? Array.from(panel.querySelectorAll("*"))
        .filter((item) => {
          const overflowY = window.getComputedStyle(item).overflowY;
          return /(auto|scroll)/.test(overflowY) && item.scrollHeight > item.clientHeight + 1;
        })
        .map((item) => item.id || item.className || item.tagName)
      : [];
    writeLocalStorageValue("navplannerDebugScrollStressResult", JSON.stringify({
      tab,
      hostIsDetailPanel: host === elements.detailPanel,
      hostOverflowY: host ? window.getComputedStyle(host).overflowY : "",
      minVisibleCards: Number.isFinite(minVisibleCards) ? minVisibleCards : 0,
      nestedScrollableOwners,
      samples,
    }));
  }
  if (config.inputBlurProbe === true) {
    setMobileBottomTab("plan");
    elements.departureInput.focus({ preventScroll: true });
    const activeBefore = document.activeElement?.id || document.activeElement?.tagName || "";
    elements.planButton.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    document.body.dataset.mobileKeyboard = "open";
    const actionRow = elements.planButton.closest(".button-row");
    const actionStyle = actionRow ? window.getComputedStyle(actionRow) : null;
    writeLocalStorageValue("navplannerDebugInputBlurResult", JSON.stringify({
      activeBefore,
      activeAfter: document.activeElement?.id || document.activeElement?.tagName || "",
      blurred: document.activeElement !== elements.departureInput,
      actionPosition: actionStyle?.position || "",
      actionBottom: actionStyle?.bottom || "",
    }));
  }
  if (mobileTab === "calculate" || detailTab === "calculate") {
    scheduleCalculateRender();
    scheduleCalculateRender(220);
  }
  if (Number.isFinite(Number(config.calculateScrollTop)) && elements.calculateSection) {
    window.setTimeout(() => {
      const scrollHost = detailScrollHost("calculate") || elements.calculateSection;
      scrollHost.scrollTop = Math.max(0, Number(config.calculateScrollTop));
      scheduleCalculateRender();
    }, 320);
  }
  if (typeof config.detailScrollTarget === "string") {
    await new Promise((resolve) => window.setTimeout(resolve, 360));
    simulatorDebugScrollTarget(
      detailTab || state.activeDetailTab,
      config.detailScrollTarget,
      Number(config.detailScrollOffset) || 20,
    );
    await simulatorDebugNextPaint(3);
  } else if (Number.isFinite(Number(config.detailScrollRatio))) {
    await new Promise((resolve) => window.setTimeout(resolve, 320));
    const tab = detailTab || state.activeDetailTab;
    const host = detailScrollHost(tab);
    if (host) {
      host.scrollTop = Math.max(0, host.scrollHeight - host.clientHeight)
        * clampNumber(Number(config.detailScrollRatio), 0, 1);
      host.dispatchEvent(new Event("scroll"));
      await simulatorDebugNextPaint(3);
    }
  }
  if (Array.isArray(config.openFR24VerificationDelaysMs)) {
    config.openFR24VerificationDelaysMs.forEach((rawDelay) => {
      const delay = Math.max(0, Number(rawDelay) || 0);
      window.setTimeout(openFR24VerificationBrowser, delay);
    });
  } else if (config.openFR24Verification === true) {
    window.setTimeout(openFR24VerificationBrowser, 120);
  }
  if (config.fitRouteAfterLayout === true) {
    // 放到全部标签切换、banner 调整、图表渲染和详情滚动之后，避免延迟布局再次改变地图视口。
    await new Promise((resolve) => window.setTimeout(resolve, 180));
    map.invalidateSize({ animate: false, pan: false });
    const routePoints = withDisplayLongitudes(state.currentRoutePayload?.points || [])
      .filter((point) => Number.isFinite(Number(point?.lat)) && Number.isFinite(Number(point?.lon)));
    if (routePoints.length >= 2) {
      const padding = Math.round(clampNumber(Number(config.fitRoutePadding) || 32, 16, 72));
      const maxZoom = clampNumber(Number(config.fitRouteMaxZoom) || 6.5, 4, 10);
      await simulatorDebugWaitForMapAction(() => {
        map.fitBounds(L.latLngBounds(routePoints.map(latLngForPoint)), {
          padding: [padding, padding],
          maxZoom,
          animate: false,
        });
      }, 900);
      await simulatorDebugNextPaint(4);
    }
  }
  if (config.fitProcedureOverviewAfterLayout === true && state.procedureOverview?.payload) {
    // banner、标签页和详情滚动都会改变地图高度；最后再拟合一次总览，确保程序无截断。
    await new Promise((resolve) => window.setTimeout(resolve, 180));
    map.invalidateSize({ animate: false, pan: false });
    // 自动规划选中的 details 分组可能在延迟 toggle 后进入局部聚焦；截图要求保留 STAR 全类总览。
    state.procedureOverview.groupIdentifier = null;
    collapseProcedureOverviewGroups(
      state.procedureOverview.slot,
      state.procedureOverview.type,
      state.procedureOverview.airport,
    );
    await simulatorDebugWaitForMapAction(() => {
      drawProcedureOverview();
    }, 1400);
    await simulatorDebugNextPaint(4);
    // 折叠自动选中分组会改变机场详情的总高度；在最终 DOM 稳定后再次滚到 STAR 标题，
    // 保证 iPad 横屏也能与地图总览同时展示跑道筛选后的 STAR 列表。
    if (typeof config.detailScrollTarget === "string") {
      simulatorDebugScrollTarget(
        detailTab || state.activeDetailTab,
        config.detailScrollTarget,
        Number(config.detailScrollOffset) || 20,
      );
      await simulatorDebugNextPaint(3);
    }
  }
  const requestedProvider = config.expectedInitialProvider || config.onlineMapProvider;
  if (typeof requestedProvider === "string" && requestedProvider.trim()) {
    const provider = requestedProvider.trim().toLowerCase();
    const providerButton = document.querySelector(`button[data-online-map-provider="${CSS.escape(provider)}"]`);
    if (providerButton && !config.expectedInitialProvider) {
      providerButton.click();
    }
    let providerReady = false;
    if (providerButton) {
      if (provider === "aero" || provider === "vector") {
        providerReady = await simulatorDebugWaitFor(
          () => Boolean(
            document.documentElement.dataset.onlineMapProvider === provider
            && document.documentElement.dataset.onlineMapEffectiveProvider === provider
            && state.baseMap === provider
            && document.querySelector(".vector-maplibre-base.is-visible")
            && vectorMap?.getStyle()?.layers?.length > 0,
          ),
          19_000,
          120,
        );
      } else {
        providerReady = await simulatorDebugWaitFor(
          () => Boolean(
            document.documentElement.dataset.onlineMapProvider === provider
            && state.onlineMapProvider === provider,
          ),
          4_000,
          80,
        );
      }
    }
    recordDiagnosticCheck(
      "onlineMapProvider",
      {
        requested: provider,
        buttonFound: Boolean(providerButton),
        actualProvider: state.onlineMapProvider || "",
        effectiveProvider: document.documentElement.dataset.onlineMapEffectiveProvider || "",
        baseMap: state.baseMap || "",
        vectorVisible: Boolean(document.querySelector(".vector-maplibre-base.is-visible")),
        vectorLayerCount: vectorMap?.getStyle()?.layers?.length || 0,
        passed: Boolean(providerButton && providerReady),
      },
      `onlineMapProvider "${provider}" failed to activate (buttonFound=${Boolean(providerButton)}, actual=${state.onlineMapProvider || ""}, effective=${document.documentElement.dataset.onlineMapEffectiveProvider || ""})`,
    );
  }
  if (Array.isArray(config.mapCenter) && config.mapCenter.length === 2) {
    const lat = Number(config.mapCenter[0]);
    const lon = Number(config.mapCenter[1]);
    const zoom = Number.isFinite(Number(config.mapZoom)) ? Number(config.mapZoom) : map.getZoom();
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      map.setView([lat, lon], zoom, { animate: false });
      await simulatorDebugNextPaint(3);
    }
  }
  if (config.telemetryDemo === true) {
    const toggleBtn = document.querySelector("#telemetryToggleBtn");
    const panel = document.querySelector("#telemetryPanel");
    if (panel?.hidden && toggleBtn) {
      toggleBtn.click();
      await simulatorDebugNextPaint(2);
    }
    const demoButton = document.querySelector('#telemetryPanel button[data-telemetry-mode="demo"]');
    if (demoButton) {
      demoButton.click();
    }
    const waitMs = Math.max(400, Number(config.telemetryDemoWaitMs) || 1400);
    const demoReady = demoButton
      ? await simulatorDebugWaitFor(
        () => Boolean(
          state.telemetryMode === "demo"
          && !state.telemetryDemoPaused
          && state.telemetryDemoTimer
          && (
            (Number(state.telemetryDemoProgressNm) || 0) > 0
            || (Array.isArray(state.telemetryDemoTrail) && state.telemetryDemoTrail.length > 0)
          ),
        ),
        Math.max(2000, waitMs),
        80,
      )
      : false;
    if (demoReady && waitMs > 400) {
      await new Promise((resolve) => window.setTimeout(resolve, Math.min(waitMs, 800)));
    }
    const demoActive = Boolean(
      demoButton
      && demoReady
      && state.telemetryMode === "demo"
      && !state.telemetryDemoPaused
      && state.telemetryDemoTimer,
    );
    recordDiagnosticCheck(
      "telemetryDemo",
      {
        buttonFound: Boolean(demoButton),
        mode: state.telemetryMode || "",
        paused: Boolean(state.telemetryDemoPaused),
        timerActive: Boolean(state.telemetryDemoTimer),
        progressNm: Number(state.telemetryDemoProgressNm) || 0,
        trailPoints: Array.isArray(state.telemetryDemoTrail) ? state.telemetryDemoTrail.length : 0,
        passed: demoActive,
      },
      `telemetryDemo failed to start active playback (buttonFound=${Boolean(demoButton)}, mode=${state.telemetryMode || ""}, paused=${Boolean(state.telemetryDemoPaused)}, timerActive=${Boolean(state.telemetryDemoTimer)})`,
    );
    if (config.telemetryPanelOpen === false) {
      document.querySelector("#telemetryCloseBtn")?.click();
      await simulatorDebugNextPaint(2);
    }
  }
  if (config.checkAirwayBadges) {
    recordDiagnosticCheck("airwayBadges", await checkAirwayBadges(), "Missing L888 airway badge or hit target");
  }
  if (config.checkRouteExchange) {
    recordDiagnosticCheck("routeExchange", await checkRouteExchange(), "Route exchange lost an endpoint");
  }
  if (config.waitForNavOverlay === true) {
    const navOverlayReady = await simulatorDebugWaitFor(
      () => Boolean(state.navOverlayLabelStats),
      Math.max(1000, Number(config.waitForNavOverlayTimeoutMs) || 30_000),
      100,
    );
    recordDiagnosticCheck(
      "navOverlay",
      {
        ready: navOverlayReady,
        passed: navOverlayReady,
      },
      "waitForNavOverlay timed out before navOverlayLabelStats became available",
    );
    await simulatorDebugNextPaint(3);
  }
  if (config.reportReady === true) {
    await new Promise((resolve) => window.setTimeout(resolve, 520));
    await simulatorDebugNextPaint(4);
    const calculateWeatherChart = simulatorDebugSvgMetrics(elements.calcWeatherProfileSvg);
    const calculateSpeedChart = simulatorDebugSvgMetrics(elements.calcSpeedProfileSvg);
    const fr24ProfileChart = simulatorDebugSvgMetrics(elements.fr24ProfileSvg);
    const chartAxisPassed = (metrics) => (
      metrics.clientWidth > 0
      && metrics.clientHeight > 0
      && metrics.viewBoxWidth === metrics.clientWidth
      && metrics.viewBoxHeight === metrics.clientHeight
      && Math.abs(metrics.axisScaleRatio - 1) <= 0.02
    );
    const reportPayload = {
      name: config.name || "",
      diagnosticsPassed: diagnosticAssertions.passed,
      diagnosticChecks: diagnosticAssertions.checks,
      diagnosticErrors: diagnosticAssertions.errors,
      onlineMapProvider: state.onlineMapProvider || "",
      onlineMapEffectiveProvider: document.documentElement.dataset.onlineMapEffectiveProvider || "",
      telemetryMode: state.telemetryMode || "",
      telemetryDemoActive: Boolean(state.telemetryMode === "demo" && !state.telemetryDemoPaused && state.telemetryDemoTimer),
      mobileTab: state.activeMobileTab,
      detailTab: state.activeDetailTab,
      language: currentLanguage(),
      theme: document.documentElement.dataset.theme || "",
      orientation: window.innerWidth > window.innerHeight ? "landscape" : "portrait",
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      routePoints: state.currentRoutePayload?.points?.length || 0,
      routeViewport: simulatorDebugRouteViewportSnapshot(),
      procedureOverviewViewport: simulatorDebugProcedureOverviewViewportSnapshot(),
      navOverlayLabelStats: cloneJSON(state.navOverlayLabelStats),
      onlineTileTransitionStats: cloneJSON(state.onlineTileTransitionStats),
      profileCharts: {
        calculateWeather: { ...calculateWeatherChart, passed: chartAxisPassed(calculateWeatherChart) },
        calculateSpeed: { ...calculateSpeedChart, passed: chartAxisPassed(calculateSpeedChart) },
        fr24: { ...fr24ProfileChart, passed: chartAxisPassed(fr24ProfileChart) },
      },
    };
    postNativeEvent("runtimeDiagnostic", {
      level: diagnosticAssertions.passed ? "warning" : "error",
      message: `${diagnosticAssertions.passed ? "NavPlanner screenshot ready" : "NavPlanner screenshot failed"} ${JSON.stringify(reportPayload)}`,
    });
  }
  if (!diagnosticAssertions.passed) {
    throw new Error(`NavPlanner simulator diagnostic failed: ${diagnosticAssertions.errors.join("; ")}`);
  }
  console.info("NavPlanner simulator debug launch applied", config.name || "");
}
