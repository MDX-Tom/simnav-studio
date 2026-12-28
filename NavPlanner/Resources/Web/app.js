import { TRANSLATIONS } from "./shared/translations.js";
import { installPathBuffer, installZoomInput } from "./map/camera.js";
import * as vectorRuntime from "./map/vector-runtime.js";
import { NavigationLayer } from "./map/navigation.js";
import {
  LabelIndex, chartDetail, chartLabelRank, finishNavLabel, placeCallout, placeNavLabel, reserveChartPoint, reserveRunway,
} from "./map/label-layout.js";
import { AirwayLines, decodeAirways } from "./map/airways.js";
import { createAsyncCachedTileLayer, tileCoverage, ASYNC_CACHED_TILE_REQUEST_TIMEOUT_MS } from "./map/raster.js";
import { registerAirportPage } from "./pages/airport.js";
import * as calculateModule from "./pages/calculate.js";
import { registerPlanPage } from "./pages/plan.js";
import { registerQueryPage } from "./pages/query.js";
import { createFlightLog } from "./pages/log.js";
import { registerSettingsPage } from "./pages/settings.js";
import * as routeExchange from "./shared/route-exchange.js";
import { resolveAlongRouteProgress } from "./shared/route-exchange.js";

const {
  loadVectorRuntime,
  loadOnlineStyle,
  vectorView,
  connectVectorCamera,
  createTerrainSource,
  buildOnlineVectorStyle,
  getVectorTerrainPaintSpec,
  resolveVectorTerrainInsertionIds,
} = vectorRuntime;
const { createCalculatePage } = calculateModule;

const runtime = window.SimNavRuntime;
const DETAIL_TABS = ["airport", "query", "calculate", "log", "settings"];
let flightLog;
let logOfflinePrevious = null;
let logOverlayOverrides = null;
if (!runtime) {
  throw new Error("SimNav runtime.js must load before app.js.");
}
const uiZoomRuntime = window.SimNavUIZoom;
if (!uiZoomRuntime) {
  throw new Error("SimNav ui-zoom.js must load before app.js.");
}
const savedThemeMode = readLocalStorageValue("navplannerThemeMode");
const savedDarkMapEnabled = readLocalStorageValue("navplannerDarkMapEnabled");
const savedAppIconChoice = readLocalStorageValue("navplannerAppIconChoice");
const savedLanguageMode = readLocalStorageValue("navplannerLanguageMode");
const savedMapSourceMode = readLocalStorageValue("navplannerMapSourceMode");
const savedOnlineMapProvider = readLocalStorageValue("navplannerOnlineMapProvider");
const savedMapTileZoomOffset = readLocalStorageValue("navplannerMapTileZoomOffset");
const savedMapOverlayDensity = Number(readLocalStorageValue("navplannerMapOverlayDensity"));
const savedWeightUnit = readLocalStorageValue("navplannerWeightUnit");
const savedPressureUnit = readLocalStorageValue("navplannerPressureUnit");
const savedSimBriefUsername = readLocalStorageValue("navplannerSimBriefUsername") || "";
const savedUIZoomLevel = uiZoomRuntime.current().level;
const NAVPLANNER_API_ORIGIN = (window.location.protocol === "navplanner:"
  || window.location.protocol === "about:"
  || window.location.protocol === "file:"
  || window.location.origin === "null")
  ? "navplanner://app"
  : window.location.origin;
const apiResourceUrl = (path) => `${NAVPLANNER_API_ORIGIN}${path}`;
const THEME_MODES = new Set(["system", "day", "night"]);
const LANGUAGE_MODES = new Set(["system", "zh-Hans", "en"]);
const APP_ICON_STYLES = new Set(["style1", "style2", "style3"]);
const APP_ICON_VARIANTS = new Set(["day-high", "day-medium", "day-soft", "night-high", "night-medium", "night-soft"]);
const APP_ICON_CHOICES = new Set(
  Array.from(APP_ICON_STYLES).flatMap((style) => Array.from(APP_ICON_VARIANTS).map((variant) => `${style}-${variant}`)),
);
const LEGACY_APP_ICON_CHOICES = Object.freeze({
  "day-high": "style3-day-high",
  primary: "style3-day-medium",
  "day-soft": "style3-day-soft",
  "night-high": "style3-night-high",
  "night-medium": "style3-night-medium",
  "night-soft": "style3-night-soft",
});
const MAP_SOURCE_MODES = new Set(["online", "offline"]);
const VECTOR_BASE_MAP_TYPES = new Set(["vector", "aero"]);
const DEFAULT_ONLINE_MAP_PROVIDER = "aero";
const MAP_TILE_ZOOM_OFFSETS = new Set([-1, 0, 1, 2]);
const MAP_OVERLAY_DENSITIES = [-2, -1, 0, 1, 2];
const WEIGHT_UNITS = new Set(["lb", "kg"]);
const PRESSURE_UNITS = new Set(["in", "hpa"]);
const ONLINE_TILE_BASE_SIZE = 256;
const LOCAL_SETTING_KEYS = Object.freeze([
  "navplannerThemeMode",
  "navplannerDarkMapEnabled",
  "navplannerAppIconChoice",
  "navplannerLanguageMode",
  "navplannerMapSourceMode",
  "navplannerOnlineMapProvider",
  "navplannerMapTileZoomOffset",
  "navplannerMapOverlayDensity",
  "navplannerUIZoomLevel",
  "simnavStackedPanelHeight",
  "navplannerWeightUnit",
  "navplannerPressureUnit",
  "navplannerSimBriefUsername",
  "simnavLogColorMode",
  "simnavLogKeepOnMap",
  "simnavLogMetric",
]);
const ONLINE_MAP_PROVIDERS = Object.freeze({
  arcgis: {
    labelKey: "map.provider.arcgis",
    titleKey: "map.provider.arcgisHint",
    format: "jpg",
    maxZoom: 20,
    nativeDark: {
      providerKey: "arcgis-dark",
      format: "jpg",
      maxZoom: 16,
    },
  },
  openstreetmap: {
    labelKey: "map.provider.openstreetmap",
    titleKey: "map.provider.openstreetmapHint",
    format: "png",
    maxZoom: 19,
  },
  opentopomap: {
    labelKey: "map.provider.opentopomap",
    titleKey: "map.provider.opentopomapHint",
    format: "png",
    maxZoom: 17,
  },
  google: {
    labelKey: "map.provider.google",
    titleKey: "map.provider.googleHint",
    format: "jpg",
    maxZoom: 20,
  },
});
const ONLINE_MAP_PROVIDER_KEYS = new Set([...Object.keys(ONLINE_MAP_PROVIDERS), ...VECTOR_BASE_MAP_TYPES]);
const themeMediaQuery = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: light)") : null;


function readLocalStorageValue(key) {
  try {
    return window.localStorage.getItem(key);
  } catch (_) {
    return null;
  }
}

function writeLocalStorageValue(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch (_) {
    // localStorage 在受限 WebView 中可能不可写；语言/主题仍可在当前会话生效。
  }
}

function removeLocalStorageValue(key) {
  try {
    window.localStorage.removeItem(key);
  } catch (_) {
    // localStorage 在受限 WebView 中可能不可写；重置仍会应用到当前会话。
  }
}

function systemLanguageCode() {
  const languages = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : [navigator.language || "en"];
  return String(languages[0] || "").toLowerCase().startsWith("zh")
    ? "zh-Hans"
    : "en";
}

function normalizeLanguageMode(mode) {
  return LANGUAGE_MODES.has(mode) ? mode : "system";
}

function resolveLanguageMode(mode) {
  const normalized = normalizeLanguageMode(mode);
  return normalized === "system" ? systemLanguageCode() : normalized;
}

function currentLanguage() {
  return document.documentElement.dataset.language === "zh-Hans" ? "zh-Hans" : "en";
}

function t(key, params = {}) {
  const entry = TRANSLATIONS[key];
  const value = (entry && (entry[currentLanguage()] ?? entry["zh-Hans"])) || key;
  return String(value).replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, name) => (
    params[name] === null || params[name] === undefined ? "" : String(params[name])
  ));
}

function tFallback(key, params, fallbackZh, fallbackEn) {
  let resolvedParams = params;
  let zh = fallbackZh;
  let en = fallbackEn;
  if (typeof params === "string") {
    resolvedParams = {};
    zh = params;
    en = fallbackZh;
  }
  const translated = t(key, resolvedParams || {});
  if (translated && translated !== key) {
    return translated;
  }
  const template = currentLanguage() === "zh-Hans" ? zh : en;
  return String(template ?? "").replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, name) => (
    resolvedParams && resolvedParams[name] !== null && resolvedParams[name] !== undefined ? String(resolvedParams[name]) : ""
  ));
}

function formatCount(value) {
  return Number(value || 0).toLocaleString(currentLanguage());
}

const state = {
  airportMarkers: new Map(),
  airportSlotMarkerKeys: {
    departure: null,
    arrival: null,
    alternate: null,
    manual: null,
  },
  airportFocusVersions: {
    departure: 0,
    arrival: 0,
    alternate: 0,
    manual: 0,
    point: 0,
  },
  airportFocusTimers: {
    departure: 0,
    arrival: 0,
    alternate: 0,
    manual: 0,
    point: 0,
  },
  labelMarkers: new Map(),
  routeLabelCandidates: [],
  routeLabelRenderFrame: 0,
  routeLabelRenderVersion: 0,
  selectedRouteLabelKey: "",
  routeLabelStats: null,
  departureAirport: null,
  arrivalAirport: null,
  alternateAirport: null,
  alternateAirportDetail: null,
  manualAirport: null,
  airports: {
    departure: null,
    arrival: null,
    alternate: null,
    manual: null,
  },
  activeAirportSlot: "departure",
  selectedProcedures: {
    sid: null,
    star: null,
    approach: null,
  },
  selectedRunways: {
    departure: "ALL",
    arrival: "ALL",
    alternate: "ALL",
    manual: "ALL",
  },
  airportProcedureData: {
    departure: null,
    arrival: null,
    alternate: null,
    manual: null,
  },
  runwayButtonOptions: {
    departure: ["ALL"],
    arrival: ["ALL"],
    alternate: ["ALL"],
    manual: ["ALL"],
  },
  procedureRequestVersion: {
    sid: 0,
    star: 0,
    approach: 0,
  },
  procedureVisualLayers: {
    sid: null,
    star: null,
    approach: null,
  },
  procedureOverview: null,
  procedureOverviewRequestVersion: 0,
  procedureOverviewAbortController: null,
  procedureOverviewCache: new Map(),
  manualProcedurePreview: null,
  manualProcedurePreviewVersion: 0,
  selectionProcedureDetailVersion: 0,
  procedureChips: new Map(),
  airwaySegmentLayers: new Map(),
  airwayLegChips: new Map(),
  hoveredAirwayKey: null,
  selectedNavAirway: null,
  lastRouteWasGenerated: false,
  lastGeneratedRouteDisplay: "",
  databaseGeneration: 0,
  airportRequests: new Map(),
  searchRequests: new Map(),
  selectedProcedurePayloads: {},
  navOverlayVersion: 0,
  navOverlayDrawVersion: 0,
  navOverlayAbortController: null,
  navOverlayPayload: null,
  navOverlayDrawPayload: null,
  navOverlayFetchBounds: null,
  navOverlayDrawBounds: null,
  navOverlayZoom: null,
  navOverlayDrawZoom: null,
  navOverlayRetryTimer: 0,
  navOverlayLabelStats: null,
  navOverlayBuildMetrics: null,
  onlineTileTransitionStats: null,
  simulatorDebugHideNavOverlay: false,
  activeRouteAbortController: null,
  activeRouteOperation: "",
  procedureCache: new Map(),
  airportPopupCache: new Map(),
  activeNavPopup: null,
  pendingMapPopupTimer: 0,
  mapPopupSuppressUntil: 0,
  refreshingNavPopup: false,
  activeSelectionProcedure: null,
  offlineMapStatus: null,
  offlineMapManagerTab: "manage",
  offlineMapPollTimer: 0,
  offlineMapTileVersion: Date.now(),
  mapCacheStatus: null,
  mapCacheTileVersion: Date.now(),
  fr24Flights: new Map(),
  fr24CacheFlights: new Map(),
  fr24CacheItems: [],
  fr24CurrentDrawnKey: null,
  fr24CurrentDrawnFlightId: null,
  fr24SearchFlights: [],
  fr24SearchRenderOptions: {},
  fr24HistoryByKey: new Map(),
  fr24CacheStatus: null,
  fr24AccessStatus: null,
  fr24AccessProbeController: null,
  fr24AccessProbePromise: null,
  fr24AccessProbeVersion: 0,
  fr24LastProbeStartedAt: 0,
  fr24VerificationAutoSyncVersion: 0,
  fr24VerificationAutoSyncAbortController: null,
  fr24QueryRequestVersion: 0,
  fr24QueryBusy: false,
  fr24ClearingCache: false,
  routeControlsBusy: false,
  fr24BusyByKey: new Map(),
  fr24TrackPayload: null,
  fr24ProfilePoints: [],
  fr24ProfileCursorIndex: 0,
  fr24ProfileDragging: false,
  fr24ProfilePointerFrame: 0,
  fr24ProfilePendingClientX: null,
  fr24ProfileLayout: null,
  fr24ProfileResizeFrame: null,
  fr24ProfileResizeObserver: null,
  calculateManufacturer: "boeing",
  calculateAircraft: "B738",
  calculateZfwKg: null,
  calculateFuelKg: null,
  calculateCruiseAltitudeFt: 30000,
  calculateCruiseMach: null,
  calculateDescentRateFpm: 1500,
  calculateCostIndex: 35,
  calculateStepAltMode: false,
  calculateWeatherSource: "ecmwf",
  calculateLayerVisibility: {
    wind: true,
    cloud: true,
    rain: true,
  },
  calculateAltitudeOverrides: new Map(),
  calculateRouteSignature: "",
  calculateProfileZoom: 1,
  calculateProfilePanRatio: 0.5,
  calculateProfileFocusNm: null,
  calculateProfileData: null,
  calculateTerrainCache: new Map(),
  calculateTerrainTileCache: new Map(),
  calculateTerrainPendingTiles: new Set(),
  calculateTerrainGeneration: 0,
  calculateTerrainActiveCount: 0,
  calculateTerrainQueuedCount: 0,
  calculateTerrainPeakActiveCount: 0,
  calculateTerrainPeakQueuedCount: 0,
  calculateTerrainCancelledCount: 0,
  calculateOnlineWeather: null,
  calculateOnlineWeatherSignature: "",
  calculateOnlineWeatherController: null,
  calculateOnlineWeatherPending: false,
  calculateOnlineWeatherError: "",
  calculateWeatherLayout: null,
  calculateSpeedLayout: null,
  calculateResizeFrame: null,
  calculateResizeObserver: null,
  drawingUndoStack: [],
  drawingRedoStack: [],
  restoringDrawingSnapshot: false,
  currentRoutePayload: null,
  currentRouteAirports: null,
  preTrackMatchRoutePayload: null,
  preTrackMatchAirports: null,
  preTrackMatchRouteLayerKind: null,
  offlineDownloadError: "",
  offlineSelectionRequested: false,
  offlineDownloadBounds: null,
  offlineBoundsSelecting: false,
  searchSuppressedUntil: 0,
  mapSourceMode: normalizeMapSourceMode(savedMapSourceMode),
  baseMap: normalizeMapSourceMode(savedMapSourceMode) === "offline" ? "offline" : "terrain",
  onlineMapProvider: normalizeOnlineMapProvider(savedOnlineMapProvider),
  mapTileZoomOffset: normalizeMapTileZoomOffset(savedMapTileZoomOffset),
  mapOverlayDensity: MAP_OVERLAY_DENSITIES.includes(savedMapOverlayDensity) ? savedMapOverlayDensity : 0,
  weightUnit: normalizeWeightUnit(savedWeightUnit),
  pressureUnit: normalizePressureUnit(savedPressureUnit),
  mapOverlayVisibility: {
    baseMap: true,
    route: true,
    manualRoute: true,
    procedures: true,
    fr24: true,
    terminalWaypoints: true,
    otherWaypoints: true,
  },
  currentRouteLayerKind: "route",
  routeViewportIntent: "none",
  routeAutoFitLatLngs: [],
  routeAutoFitPasses: 0,
  routeAutoFitLastSize: [0, 0],
  routeAutoFitResizeEventSize: null,
  routeAutoFitTimer: 0,
  routeAutoFitVersion: 0,
  recentMapGestureUntil: 0,
  programmaticMapViewUntil: 0,
  activeDetailTab: "airport",
  activeMobileTab: "plan",
  detailTabInitialized: false,
  mobileTabInitialized: false,
  detailRefreshRecords: new Map(),
  detailResourceExecutionCounts: new Map(),
  detailScrollPositions: new Map(),
  detailLayoutTimer: 0,
  detailLayoutFrame: 0,
  detailLayoutExecutionCount: 0,
  detailScrollIdleTimer: 0,
  themeMode: THEME_MODES.has(savedThemeMode) ? savedThemeMode : "system",
  darkMapEnabled: savedDarkMapEnabled === "true",
  uiZoomLevel: uiZoomRuntime.normalizeLevel(savedUIZoomLevel),
  uiZoomLayoutFrame: 0,
  languageMode: normalizeLanguageMode(savedLanguageMode),
  appIconChoice: normalizeAppIconChoice(savedAppIconChoice),
  databaseStatus: null,
  scheduleWorkspaceSave: null,
  databaseListStatus: null,
  databaseItems: [],
  airportPayloads: {
    departure: null,
    arrival: null,
    alternate: null,
    manual: null,
  },
  avoidFixes: [],
  airportMetarCache: new Map(),
  airportMetarRequests: new Map(),
  etopsMinutes: 0,
  etopsPopoverOpen: false,
  liveTelemetry: null,
  telemetryMode: "off",
  telemetryPanelOpen: false,
  telemetryHudVisible: false,
  telemetryFollow: true,
  telemetryLookAhead: true,
  telemetryShowTrail: true,
  telemetryShowVector: true,
  telemetryDemoPaused: false,
  telemetryDemoSpeed: 8,
  telemetryDemoProgressNm: 0,
  telemetryDemoTotalNm: 0,
  telemetryDemoLastTickMs: 0,
  telemetryDemoTrail: [],
  telemetryPollTimer: 0,
  telemetryPollInFlight: 0,
  telemetryDemoTimer: 0,
  telemetryLastFollowPanAt: 0,
  telemetryLastCalcSyncAt: 0,
  telemetryDraftUdpPort: null,
  telemetryStateSeq: 0,
  telemetryAppliedStateSeq: 0,
  telemetryConfigGen: 0,
  telemetryConfigChain: Promise.resolve(),
  telemetryLastFreshPollMs: 0,
  telemetryConsecutivePollFailures: 0,
  telemetryExpiryTimer: 0,
  telemetryRouteProgressNm: null,
  telemetryServerState: {
    enabled: false,
    listening: false,
    udp_port: 49003,
    source: "none",
    connected: false,
    stale: false,
  },
  suppressPopupAutoPanDepth: 0,
  suppressPopupAutoPanUntil: 0,
  awaitingRuntimeFlightPlanPick: false,
  mobileFocusedControl: null,
  mobileKeyboardLift: 0,
  mobileVisualHeight: 0,
  mobileKeyboardFrame: 0,
  mobileKeyboardResetTimer: 0,
  mobilePanelMapRatio: 66,
  mobilePanelDrag: null,
  mobilePanelDragFrame: 0,
  mobilePanelDragPendingRatio: null,
  mobilePanelMapFlexValue: "",
  mobilePanelPanelFlexValue: "",
  mobilePanelTapGuard: null,
  mobilePanelDeferredVectorResize: false,
  mobilePanelDisabledMapDragging: false,
  suppressRouteAutoFitOnResize: false,
  mobilePanelMapRowValue: "",
  mobilePanelPanelRowValue: "",
  mobilePanelResizeFrame: 0,
  suppressNativeAppIconCallbackUntil: 0,
  appInitialized: false,
};

const MAP_ZOOM = {
  controlStep: 0.5,
  doubleClickStep: 0.75,
  doubleClickPopupDelay: 280,
  doubleClickPopupGuard: 420,
  wheelSpeed: 0.0065,
  trackpadGestureSpeed: 1.15,
  wheelIdleDelay: 140,
};
const DOUBLE_TAP_ZOOM_GUARD_MS = 320;
const MOBILE_KEYBOARD_MIN_OVERLAP_PX = 80;
const MOBILE_KEYBOARD_MARGIN_PX = 14;
const MOBILE_PANEL_DEFAULT_MAP_RATIO = 66;
const MOBILE_PANEL_MIN_MAP_RATIO = 30;
const MOBILE_PANEL_RATIO_STEP = 0.2;
const NAV_OVERLAY_REFRESH_DELAY_MS = 40;
const NAV_OVERLAY_FRAME_BUDGET_MS = 7;
const NAV_TERMINAL_DETAIL_MIN_ZOOM = 9;
const NAV_ILS_MIN_ZOOM = 10;
const NAV_RUNWAY_LABEL_MIN_ZOOM = 11;
const NAV_ILS_LABEL_MIN_ZOOM = 12;
const ROUTE_LABEL_VIEWPORT_PADDING_PX = 34;
const ROUTE_LABEL_MAX_WAYPOINTS_BY_ZOOM = Object.freeze([
  { maxZoom: 4.99, count: 4 },
  { maxZoom: 6.99, count: 8 },
  { maxZoom: 8.99, count: 16 },
  { maxZoom: 10.99, count: 28 },
]);
const PROCEDURE_CACHE_LIMIT = 180;
const PROCEDURE_OVERVIEW_CACHE_LIMIT = 24;
const PROCEDURE_OVERVIEW_COLORS = Object.freeze([
  "#ff5d67",
  "#22a7c7",
  "#43c97f",
  "#d8b51e",
  "#6e82ff",
  "#d36ee8",
  "#ff8d42",
  "#2fc2b4",
  "#9f7aea",
  "#7caf35",
  "#e667a1",
  "#4f9ce5",
]);
const DRAWING_HISTORY_LIMIT = 30;
const DETAIL_REFRESH_TTL_MS = 15_000;
const EMPTY_LIST = Object.freeze([]);
const versionPathSegment = (value) => `_v${encodeURIComponent(String(value || 0))}`;

function normalizeMapSourceMode(mode) {
  return MAP_SOURCE_MODES.has(mode) ? mode : "online";
}

function normalizeOnlineMapProvider(provider) {
  return ONLINE_MAP_PROVIDER_KEYS.has(provider) ? provider : DEFAULT_ONLINE_MAP_PROVIDER;
}

function onlineBaseType() {
  return VECTOR_BASE_MAP_TYPES.has(state.onlineMapProvider) ? state.onlineMapProvider : "terrain";
}

function normalizeMapTileZoomOffset(value) {
  const parsed = Number.parseInt(String(value), 10);
  return MAP_TILE_ZOOM_OFFSETS.has(parsed) ? parsed : 0;
}

function normalizeWeightUnit(value) {
  return WEIGHT_UNITS.has(value) ? value : "lb";
}

function normalizePressureUnit(value) {
  return PRESSURE_UNITS.has(value) ? value : "in";
}

function currentMapSourceMode() {
  return normalizeMapSourceMode(state.mapSourceMode);
}

function mapSourceModeForBaseMap(type) {
  return type === "offline" ? "offline" : "online";
}

function nativeDarkMapRequested() {
  return state.darkMapEnabled && document.documentElement.dataset.theme === "night";
}

function effectiveOnlineMapDescriptor(provider = state.onlineMapProvider) {
  // The bounds picker and raster fallback always need a real raster provider.
  const normalized = normalizeOnlineMapProvider(provider);
  const providerKey = VECTOR_BASE_MAP_TYPES.has(normalized) ? "arcgis" : normalized;
  const config = ONLINE_MAP_PROVIDERS[providerKey];
  if (nativeDarkMapRequested() && config.nativeDark) {
    return Object.freeze({
      providerKey: config.nativeDark.providerKey,
      format: config.nativeDark.format,
      maxZoom: config.nativeDark.maxZoom,
      nativeDark: true,
    });
  }
  return Object.freeze({
    providerKey,
    format: config.format,
    maxZoom: config.maxZoom,
    nativeDark: false,
  });
}

function supportsNativeDarkBaseMap(type = state.baseMap, provider = state.onlineMapProvider) {
  if (type === "offline") {
    return activeOfflineResource()?.kind === "vector";
  }
  if (VECTOR_BASE_MAP_TYPES.has(type)) {
    return true;
  }
  if (type === "terrain") {
    return Boolean(ONLINE_MAP_PROVIDERS[normalizeOnlineMapProvider(provider)]?.nativeDark);
  }
  return false;
}

function syncMapThemeAttributes() {
  const descriptor = effectiveOnlineMapDescriptor();
  const isOfflineVector = currentMapSourceMode() === "offline"
    && state.baseMap === "offline"
    && activeOfflineResource()?.kind === "vector";
  const isOnlineVector = currentMapSourceMode() === "online" && VECTOR_BASE_MAP_TYPES.has(state.baseMap);
  document.documentElement.dataset.mapSource = currentMapSourceMode();
  document.documentElement.dataset.onlineMapProvider = normalizeOnlineMapProvider(state.onlineMapProvider);
  document.documentElement.dataset.onlineMapEffectiveProvider = VECTOR_BASE_MAP_TYPES.has(state.baseMap)
    ? state.baseMap : descriptor.providerKey;
  document.documentElement.dataset.darkMapEnabled = String(state.darkMapEnabled);
  document.documentElement.dataset.darkMapActive = String(
    nativeDarkMapRequested() && (
      isOfflineVector
      || isOnlineVector
      || (descriptor.nativeDark && currentMapSourceMode() === "online" && state.baseMap === "terrain")
    ),
  );
}

function setMapSourceMode(mode, { persist = true } = {}) {
  state.mapSourceMode = normalizeMapSourceMode(mode);
  syncMapThemeAttributes();
  if (persist) {
    writeLocalStorageValue("navplannerMapSourceMode", state.mapSourceMode);
  }
}

function currentOnlineMapProviderConfig(provider = state.onlineMapProvider) {
  const normalized = normalizeOnlineMapProvider(provider);
  return VECTOR_BASE_MAP_TYPES.has(normalized) ? BASE_MAPS[normalized] : ONLINE_MAP_PROVIDERS[normalized];
}

function onlineMapTileUrl(provider = state.onlineMapProvider) {
  const descriptor = effectiveOnlineMapDescriptor(provider);
  return apiResourceUrl(`/api/map-cache/${descriptor.providerKey}/${versionPathSegment(state.mapCacheTileVersion)}/{z}/{x}/{y}.${descriptor.format}`);
}


function onlineMapTileLayerOptions() {
  const descriptor = effectiveOnlineMapDescriptor();
  const maxProviderZoom = descriptor.maxZoom || 20;
  // Level zero is adaptive. Keep explicit offsets independent of the device
  // and use the ordinary grid on a metered connection with Data Saver on.
  const autoHiDPI = state.mapTileZoomOffset === 0
    && (window.devicePixelRatio || 1) >= 1.5
    && !navigator.connection?.saveData;
  const zoomOffset = autoHiDPI ? 1 : state.mapTileZoomOffset;
  const progressive = zoomOffset > 0;
  return {
    maxZoom: 20,
    minNativeZoom: Math.max(0, -zoomOffset),
    maxNativeZoom: Math.max(0, maxProviderZoom - zoomOffset),
    tileSize: Math.round(ONLINE_TILE_BASE_SIZE / Math.pow(2, zoomOffset)),
    zoomOffset,
    progressive,
    readinessURL: apiResourceUrl(`/api/map-cache/ready?provider=${descriptor.providerKey}`),
  };
}

function onlineMapTileLayerSignature() {
  const dprBucket = Math.round((window.devicePixelRatio || 1) * 100);
  return `${effectiveOnlineMapDescriptor().providerKey}|${state.mapTileZoomOffset}|${onlineMapTileLayerOptions().zoomOffset}|${dprBucket}`;
}


function detectWebDeviceClass() {
  const coarsePointer = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  const anyFinePointer = Boolean(window.matchMedia?.("(any-pointer: fine)")?.matches);
  const shortSide = Math.min(window.innerWidth || 0, window.innerHeight || 0);
  const compactViewport = shortSide > 0
    ? shortSide <= 540
    : Boolean(window.matchMedia?.("(max-width: 540px), (max-height: 540px)")?.matches);
  return coarsePointer && !anyFinePointer && compactViewport ? "phone" : "desktop";
}

function ensureWorkbenchDeviceDataset() {
  const root = document.documentElement;
  const isHTTP = window.location.protocol === "http:" || window.location.protocol === "https:";
  if (isHTTP && !root.dataset.platform) {
    root.dataset.platform = "web";
  }
  if (!root.dataset.device) {
    root.dataset.device = isHTTP ? detectWebDeviceClass() : "phone";
  }
}

ensureWorkbenchDeviceDataset();

/**
 * 功能：判断当前是否运行在 iPhone / 紧凑手机工作台。
 * 输入：无。
 * 输出：仅在真实手机设备返回 true；iPad 与桌面浏览器返回 false。
 */
function isPhoneWorkbench() {
  return document.documentElement.dataset.device === "phone";
}

/**
 * 功能：判断当前设备是否支持竖屏移动工作台。
 * 输入：根节点的设备与平台标记。
 * 输出：手机与 iOS iPad 返回 true；Mac 兼容模式与桌面 Web 返回 false。
 */
function supportsMobileWorkbenchLayout() {
  const root = document.documentElement;
  return root.dataset.device === "phone"
    || (root.dataset.device === "pad" && root.dataset.platform === "ios");
}

/**
 * 功能：判断当前是否正在使用与 iPhone 竖屏一致的工作台布局。
 * 输入：根节点的 data-mobile-layout 标记。
 * 输出：移动工作台启用时返回 true。
 */
function isMobileWorkbenchLayout() {
  const root = document.documentElement;
  if (root.dataset.mobileLayout !== "true" || root.dataset.device === "desktop") {
    return false;
  }
  return supportsMobileWorkbenchLayout();
}

/**
 * 功能：按当前朝向同步移动工作台标记，不枚举机型或屏幕尺寸。
 * 输入：设备、平台与 orientation 媒体查询。
 * 输出：布局分支发生变化时返回 true。
 */
function syncMobileWorkbenchLayout() {
  ensureWorkbenchDeviceDataset();
  const root = document.documentElement;
  const portrait = !window.matchMedia || window.matchMedia("(orientation: portrait)").matches;
  const mobile = root.dataset.device === "phone"
    || (root.dataset.platform === "ios" && root.dataset.device === "pad" && portrait);
  const next = mobile ? "true" : "false";
  const changed = root.dataset.mobileLayout !== next;
  root.dataset.mobileLayout = next;
  return changed;
}

syncMobileWorkbenchLayout();

function isMacCompatibilityWorkbench() {
  return document.documentElement.dataset.platform === "mac";
}

function isTouchInputWorkbench() {
  if (isMacCompatibilityWorkbench()) {
    return false;
  }
  const coarsePointer = Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  const anyFinePointer = Boolean(window.matchMedia?.("(any-pointer: fine)")?.matches);
  if (document.documentElement.dataset.device === "desktop") {
    return coarsePointer && !anyFinePointer;
  }
  return Boolean(
    isPhoneWorkbench()
    || document.documentElement.dataset.platform === "ios"
    || (coarsePointer && !anyFinePointer)
    || (navigator.maxTouchPoints > 0 && coarsePointer),
  );
}

function isCompactPhoneMap() {
  if (!isPhoneWorkbench()) {
    return false;
  }
  const shortSide = Math.min(window.innerWidth || 0, window.innerHeight || 0);
  return shortSide > 0
    ? shortSide <= 540
    : (!window.matchMedia || window.matchMedia("(max-width: 1024px)").matches);
}

function compactPhoneValue(value, scale = 0.72, minimum = 0) {
  return isCompactPhoneMap() ? Math.max(minimum, value * scale) : value;
}

function routeStrokeWeight(value) {
  return isPhoneWorkbench() ? value * 0.8 : value;
}

function compactPhoneSize(size) {
  if (!isCompactPhoneMap()) {
    return size;
  }
  return size.map((value) => Math.max(5, Math.round(value * 0.72)));
}

const MAP_COLORS = {
  route: "#2b7de9",
  routeHover: "#5ba0f2",
  manualRoute: "#d9a441",
  manualRouteHover: "#ebc16e",
  sid: "#2ea67a",
  star: "#d95b70",
  approach: "#8a6ad6",
  airway: "#347fbd",
  airwayActive: "#1f6f8d",
  runway: "#263c51",
  ils: "#d4536a",
  departure: "#2ea67a",
  arrival: "#d95b70",
};

function normalizeRouteLayerKind(kind) {
  return kind === "manualRoute" ? "manualRoute" : "route";
}

function routeLayerGroupForKind(kind) {
  return normalizeRouteLayerKind(kind) === "manualRoute" ? manualRouteLayerGroup : autoRouteLayerGroup;
}

function routeStyleForKind(kind) {
  const normalized = normalizeRouteLayerKind(kind);
  return normalized === "manualRoute"
    ? { color: MAP_COLORS.manualRoute, hoverColor: MAP_COLORS.manualRouteHover }
    : { color: MAP_COLORS.route, hoverColor: MAP_COLORS.routeHover };
}

function inferRouteLayerKind(payload) {
  return payload?.generated || payload?.source_provider === "track-match" ? "route" : "manualRoute";
}

const BASE_MAPS = {
  terrain: {
    labelKey: "map.terrain.label",
    titleKey: "map.terrain.title",
  },
  vector: {
    labelKey: "map.vector.label",
    titleKey: "map.vector.title",
    nativeDark: true,
  },
  aero: {
    labelKey: "map.aero.label",
    titleKey: "map.aero.title",
    nativeDark: true,
  },
  offline: {
    labelKey: "map.offline.label",
    titleKey: "map.offline.title",
  },
};

const MAP_OVERLAY_CONTROLS = Object.freeze([
  { key: "baseMap", labelKey: "map.overlay.base", icon: "base" },
  { key: "route", labelKey: "map.overlay.route", icon: "route" },
  { key: "manualRoute", labelKey: "map.overlay.manualRoute", icon: "manualRoute" },
  { key: "procedures", labelKey: "map.overlay.procedure", icon: "procedure" },
  { key: "fr24", labelKey: "map.overlay.fr24", icon: "fr24" },
  { key: "terminalWaypoints", labelKey: "map.overlay.terminal", icon: "terminal" },
  { key: "otherWaypoints", labelKey: "map.overlay.points", icon: "points" },
]);

const VECTOR_MAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const VECTOR_ATTRIBUTION = 'Map data: &copy; <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a>';
function vectorAttributionText() {
  return tFallback("map.vectorAttribution", {}, VECTOR_ATTRIBUTION, VECTOR_ATTRIBUTION);
}
function offlineVectorAttributionText() {
  return tFallback("map.offlineVectorAttribution", {}, "离线矢量地形来自 map_offline", "Offline vector terrain from map_offline");
}
const VECTOR_IDLE_DISPOSE_MS = 45_000;
const VECTOR_TERRAIN_DEM_TILE_URL = apiResourceUrl("/api/terrain/terrarium/{z}/{x}/{y}.png");
const LABEL_COLLISION_HIDE_OVERLAP_RATIO = 0.6;

const FR24_TRACK_GAP_NM = 10;
const FR24_TRACK_CURVE_MIN_NM = 4;
const FR24_TRACK_CURVE_TURN_DEG = 38;
const AIRPORT_SLOTS = ["departure", "arrival", "alternate", "manual"];
const AIRPORT_SLOT_LABELS = {
  departure: "airport.slot.departure",
  arrival: "airport.slot.arrival",
  alternate: "airport.slot.alternate",
  manual: "airport.slot.manual",
};
const ETOPS_DISTANCES_NM = Object.freeze({
  0: 0,
  60: 420,
  120: 840,
  180: 1260,
});
const METAR_CACHE_TTL_MS = 5 * 60 * 1000;
const OFFLINE_MAP_DEFAULT_DOWNLOAD = Object.freeze({
  west: -180,
  south: -85,
  east: 180,
  north: 85,
  minZoom: 0,
  maxZoom: 14,
  sourceMaxZoom: 10,
  baseMaxZoom: 5,
});
const OFFLINE_MAP_GLOBAL_BOUNDS = Object.freeze({ west: -180, south: -85.0511, east: 180, north: 85.0511 });

const elements = {
  departureInput: document.querySelector("#departureInput"),
  arrivalInput: document.querySelector("#arrivalInput"),
  alternateInput: document.querySelector("#alternateInput"),
  manualInput: document.querySelector("#manualInput"),
  swapAirportsBtn: document.querySelector("#swapAirportsBtn"),
  routeInput: document.querySelector("#routeInput"),
  departureResults: document.querySelector("#departureResults"),
  arrivalResults: document.querySelector("#arrivalResults"),
  alternateResults: document.querySelector("#alternateResults"),
  manualResults: document.querySelector("#manualResults"),
  planDepartureRunway: document.querySelector("#planDepartureRunway"),
  planArrivalRunway: document.querySelector("#planArrivalRunway"),
  planButton: document.querySelector("#planButton"),
  recalculateButton: document.querySelector("#recalculateButton"),
  resetAndReplanButton: document.querySelector("#resetAndReplanButton"),
  planClearTrackButton: document.querySelector("#planClearTrackButton"),
  stopRequestButton: document.querySelector("#stopRequestButton"),
  planStatus: document.querySelector("#planStatus"),
  statusText: document.querySelector("#statusText"),
  planWaypointEditorDetails: document.querySelector("#planWaypointEditorDetails"),
  waypointEditorChips: document.querySelector("#waypointEditorChips"),
  customCoordInput: document.querySelector("#customCoordInput"),
  addCustomCoordBtn: document.querySelector("#addCustomCoordBtn"),
  waypointAvoidList: document.querySelector("#waypointAvoidList"),
  planExchangeDetails: document.querySelector("#planExchangeDetails"),
  simbriefUsernameInput: document.querySelector("#simbriefUsernameInput"),
  simbriefImportBtn: document.querySelector("#simbriefImportBtn"),
  planCopyRouteBtn: document.querySelector("#planCopyRouteBtn"),
  planImportFlightPlanBtn: document.querySelector("#planImportFlightPlanBtn"),
  planExportPlnBtn: document.querySelector("#planExportPlnBtn"),
  planExportFmsBtn: document.querySelector("#planExportFmsBtn"),
  planExportRteBtn: document.querySelector("#planExportRteBtn"),
  planExportGpxBtn: document.querySelector("#planExportGpxBtn"),
  planExportGeoJsonBtn: document.querySelector("#planExportGeoJsonBtn"),
  planExportSimNavBtn: document.querySelector("#planExportSimNavBtn"),
  routeLegs: document.querySelector("#routeLegs"),
  selectedProcedures: document.querySelector("#selectedProcedures"),
  airportEmpty: document.querySelector("#airportEmpty"),
  airportPanels: document.querySelector("#airportPanels"),
  airportSlotTabs: document.querySelector(".airport-slot-tabs"),
  departureAirportTab: document.querySelector("#departureAirportTab"),
  arrivalAirportTab: document.querySelector("#arrivalAirportTab"),
  alternateAirportTab: document.querySelector("#alternateAirportTab"),
  manualAirportTab: document.querySelector("#manualAirportTab"),
  departureAirportIdent: document.querySelector("#departureAirportIdent"),
  departureAirportName: document.querySelector("#departureAirportName"),
  departureAirportMeta: document.querySelector("#departureAirportMeta"),
  departureMetarCard: document.querySelector("#departureMetarCard"),
  departureRunwayList: document.querySelector("#departureRunwayList"),
  departureCommList: document.querySelector("#departureCommList"),
  departureSidList: document.querySelector("#departureSidList"),
  departureStarList: document.querySelector("#departureStarList"),
  departureApproachList: document.querySelector("#departureApproachList"),
  departureRunwaySelect: document.querySelector("#departureRunwaySelect"),
  arrivalAirportIdent: document.querySelector("#arrivalAirportIdent"),
  arrivalAirportName: document.querySelector("#arrivalAirportName"),
  arrivalAirportMeta: document.querySelector("#arrivalAirportMeta"),
  arrivalMetarCard: document.querySelector("#arrivalMetarCard"),
  arrivalRunwayList: document.querySelector("#arrivalRunwayList"),
  arrivalCommList: document.querySelector("#arrivalCommList"),
  arrivalSidList: document.querySelector("#arrivalSidList"),
  arrivalStarList: document.querySelector("#arrivalStarList"),
  arrivalApproachList: document.querySelector("#arrivalApproachList"),
  arrivalRunwaySelect: document.querySelector("#arrivalRunwaySelect"),
  alternateAirportIdent: document.querySelector("#alternateAirportIdent"),
  alternateAirportName: document.querySelector("#alternateAirportName"),
  alternateAirportMeta: document.querySelector("#alternateAirportMeta"),
  alternateMetarCard: document.querySelector("#alternateMetarCard"),
  alternateRunwayList: document.querySelector("#alternateRunwayList"),
  alternateCommList: document.querySelector("#alternateCommList"),
  alternateSidList: document.querySelector("#alternateSidList"),
  alternateStarList: document.querySelector("#alternateStarList"),
  alternateApproachList: document.querySelector("#alternateApproachList"),
  alternateRunwaySelect: document.querySelector("#alternateRunwaySelect"),
  manualAirportIdent: document.querySelector("#manualAirportIdent"),
  manualAirportName: document.querySelector("#manualAirportName"),
  manualAirportMeta: document.querySelector("#manualAirportMeta"),
  manualMetarCard: document.querySelector("#manualMetarCard"),
  manualRunwayList: document.querySelector("#manualRunwayList"),
  manualCommList: document.querySelector("#manualCommList"),
  manualSidList: document.querySelector("#manualSidList"),
  manualStarList: document.querySelector("#manualStarList"),
  manualApproachList: document.querySelector("#manualApproachList"),
  manualRunwaySelect: document.querySelector("#manualRunwaySelect"),
  procedureOverviewButtons: document.querySelectorAll("[data-procedure-overview-type]"),
  selectionInfo: document.querySelector("#selectionInfo"),
  focusDepartureButton: document.querySelector("#focusDepartureButton"),
  focusArrivalButton: document.querySelector("#focusArrivalButton"),
  focusAlternateButton: document.querySelector("#focusAlternateButton"),
  focusManualButton: document.querySelector("#focusManualButton"),
  mapExpandButton: document.querySelector("#mapExpandButton"),
  sidebarExpandButton: document.querySelector("#sidebarExpandButton"),
  detailModeTabButtons: document.querySelectorAll("button[data-detail-tab]"),
  detailTabPanels: document.querySelectorAll("[data-detail-panel]"),
  detailPanel: document.querySelector(".detail-panel"),
  mobileBottomTabButtons: document.querySelectorAll("button[data-mobile-tab]"),
  mobilePanelDragHandle: document.querySelector("#mobilePanelDragHandle"),
  desktopPanelHandle: document.querySelector("#desktopPanelHandle"),
  databaseNameText: document.querySelector("#databaseNameText"),
  databaseStatusText: document.querySelector("#databaseStatusText"),
  selectDatabaseButton: document.querySelector("#selectDatabaseButton"),
  databaseStorageSummary: document.querySelector("#databaseStorageSummary"),
  databaseSearchInput: document.querySelector("#databaseSearchInput"),
  refreshDatabaseListButton: document.querySelector("#refreshDatabaseListButton"),
  restoreBundledDatabaseButton: document.querySelector("#restoreBundledDatabaseButton"),
  databaseList: document.querySelector("#databaseList"),
  themeChoiceButtons: document.querySelectorAll("[data-theme-choice]"),
  darkMapToggle: document.querySelector("#darkMapToggle"),
  darkMapToggleState: document.querySelector("#darkMapToggleState"),
  uiZoomInput: document.querySelector("#uiZoomInput"),
  uiZoomValue: document.querySelector("#uiZoomValue"),
  languageChoiceButtons: document.querySelectorAll("[data-language-choice]"),
  weightUnitButtons: document.querySelectorAll("[data-weight-unit-choice]"),
  pressureUnitButtons: document.querySelectorAll("[data-pressure-unit-choice]"),
  appIconStyleButtons: document.querySelectorAll("[data-app-icon-style]"),
  appIconVariantButtons: document.querySelectorAll("[data-app-icon-variant]"),
  appIconPreviewImages: document.querySelectorAll("[data-app-icon-preview]"),
  mapSourceChoiceButtons: document.querySelectorAll("button[data-map-source-choice]"),
  onlineMapProviderButtons: document.querySelectorAll("button[data-online-map-provider]"),
  mapTileZoomOffsetInput: document.querySelector("#mapTileZoomOffsetInput"),
  mapTileZoomOffsetValue: document.querySelector("#mapTileZoomOffsetValue"),
  settingsOverlayDensity: document.querySelector("#settingsOverlayDensity"),
  onlineMapSettingsPanel: document.querySelector("#onlineMapSettingsPanel"),
  offlineMapSettingsPanel: document.querySelector("#offlineMapSettingsPanel"),
  offlineMapSummaryTitle: document.querySelector("#offlineMapSummaryTitle"),
  offlineMapSummaryText: document.querySelector("#offlineMapSummaryText"),
  manageOfflineMapsButton: document.querySelector("#manageOfflineMapsButton"),
  refreshOfflineMapsButton: document.querySelector("#refreshOfflineMapsButton"),
  mapCacheSummaryTitle: document.querySelector("#mapCacheSummaryTitle"),
  mapCacheSummaryText: document.querySelector("#mapCacheSummaryText"),
  refreshMapCacheButton: document.querySelector("#refreshMapCacheButton"),
  clearMapCacheButton: document.querySelector("#clearMapCacheButton"),
  resetAllSettingsButton: document.querySelector("#resetAllSettingsButton"),
  fr24SearchButton: document.querySelector("#fr24SearchButton"),
  fr24ImportGPXButton: document.querySelector("#fr24ImportGPXButton"),
  fr24MatchImportedButton: document.querySelector("#fr24MatchImportedButton"),
  fr24ManualHistoryInput: document.querySelector("#fr24ManualHistoryInput"),
  fr24ManualHistoryButton: document.querySelector("#fr24ManualHistoryButton"),
  fr24QueryStatus: document.querySelector("#fr24QueryStatus"),
  fr24ProfileCard: document.querySelector("#fr24ProfileCard"),
  fr24ProfileSvg: document.querySelector("#fr24ProfileSvg"),
  fr24ProfileSlider: document.querySelector("#fr24ProfileSlider"),
  fr24ProfileReadout: document.querySelector("#fr24ProfileReadout"),
  calculateSection: document.querySelector("#calculateSection"),
  calcManufacturerSelect: document.querySelector("#calcManufacturerSelect"),
  calcAircraftSelect: document.querySelector("#calcAircraftSelect"),
  calcAircraftLimits: document.querySelector("#calcAircraftLimits"),
  calcImportPerfPackBtn: document.querySelector("#calcImportPerfPackBtn"),
  calcExportPerfPackBtn: document.querySelector("#calcExportPerfPackBtn"),
  calcWeightSummary: document.querySelector("#calcWeightSummary"),
  calcZfwInput: document.querySelector("#calcZfwInput"),
  calcZfwValue: document.querySelector("#calcZfwValue"),
  calcZfwTicks: document.querySelector("#calcZfwTicks"),
  calcFuelInput: document.querySelector("#calcFuelInput"),
  calcFuelValue: document.querySelector("#calcFuelValue"),
  calcFuelTicks: document.querySelector("#calcFuelTicks"),
  calcFillMinFuelBtn: document.querySelector("#calcFillMinFuelBtn"),
  calcCruiseAltitudeInput: document.querySelector("#calcCruiseAltitudeInput"),
  calcCruiseAltitudeValue: document.querySelector("#calcCruiseAltitudeValue"),
  calcCruiseAltitudeTicks: document.querySelector("#calcCruiseAltitudeTicks"),
  calcCruiseMachInput: document.querySelector("#calcCruiseMachInput"),
  calcCruiseMachValue: document.querySelector("#calcCruiseMachValue"),
  calcCruiseMachTicks: document.querySelector("#calcCruiseMachTicks"),
  calcCostIndexInput: document.querySelector("#calcCostIndexInput"),
  calcStepClimbHint: document.querySelector("#calcStepClimbHint"),
  calcDescentRateInput: document.querySelector("#calcDescentRateInput"),
  calcDescentRateValue: document.querySelector("#calcDescentRateValue"),
  calcDescentRateTicks: document.querySelector("#calcDescentRateTicks"),
  calcWeatherSourceButtons: document.querySelectorAll("[data-calc-weather-source]"),
  calcStatusText: document.querySelector("#calcStatusText"),
  calcLayerButtons: document.querySelectorAll("[data-calc-layer]"),
  calcWeatherPressure: document.querySelector("#calcWeatherPressure"),
  calcWeatherReadout: document.querySelector("#calcWeatherReadout"),
  calcWeatherProfileSvg: document.querySelector("#calcWeatherProfileSvg"),
  calcProfileZoomInput: document.querySelector("#calcProfileZoomInput"),
  calcProfilePanInput: document.querySelector("#calcProfilePanInput"),
  calcResetProfileButton: document.querySelector("#calcResetProfileButton"),
  calcStepAltModeBtn: document.querySelector("#calcStepAltModeBtn"),
  calcResetStepAltBtn: document.querySelector("#calcResetStepAltBtn"),
  calcSpeedReadout: document.querySelector("#calcSpeedReadout"),
  calcSpeedProfileSvg: document.querySelector("#calcSpeedProfileSvg"),
  calcFuelSummary: document.querySelector("#calcFuelSummary"),
  calcFuelBrief: document.querySelector("#calcFuelBrief"),
  settingsExportWorkspaceBtn: document.querySelector("#settingsExportWorkspaceBtn"),
  settingsImportWorkspaceBtn: document.querySelector("#settingsImportWorkspaceBtn"),
  telemetrySettingsStatus: document.querySelector("#telemetrySettingsStatus"),
  telemetryUdpPortInput: document.querySelector("#telemetryUdpPortInput"),
  telemetryUdpToggleBtn: document.querySelector("#telemetryUdpToggleBtn"),
  telemetrySettingsClearTrailBtn: document.querySelector("#telemetrySettingsClearTrailBtn"),
  telemetryRefreshStateBtn: document.querySelector("#telemetryRefreshStateBtn"),
  fr24FlightList: document.querySelector("#fr24FlightList"),
  fr24CacheSearchInput: document.querySelector("#fr24CacheSearchInput"),
  fr24CacheSearchButton: document.querySelector("#fr24CacheSearchButton"),
  fr24CacheList: document.querySelector("#fr24CacheList"),
  fr24CacheTitle: document.querySelector("#fr24CacheTitle"),
  fr24CacheSummary: document.querySelector("#fr24CacheSummary"),
  fr24AccessSummary: document.querySelector("#fr24AccessSummary"),
  fr24OpenBrowserButton: document.querySelector("#fr24OpenBrowserButton"),
  fr24SyncBrowserButton: document.querySelector("#fr24SyncBrowserButton"),
  fr24AccessHint: document.querySelector("#fr24AccessHint"),
  fr24CookieInput: document.querySelector("#fr24CookieInput"),
  fr24FrPlInput: document.querySelector("#fr24FrPlInput"),
  fr24SaveAccessButton: document.querySelector("#fr24SaveAccessButton"),
  fr24ClearAccessButton: document.querySelector("#fr24ClearAccessButton"),
  fr24RefreshAccessButton: document.querySelector("#fr24RefreshAccessButton"),
  fr24ClearTrackButton: document.querySelector("#fr24ClearTrackButton"),
  fr24RestoreMatchButton: document.querySelector("#fr24RestoreMatchButton"),
  fr24ClearCacheButton: document.querySelector("#fr24ClearCacheButton"),
  fr24RefreshCacheButton: document.querySelector("#fr24RefreshCacheButton"),
  fr24OpenCacheDirectoryButton: document.querySelector("#fr24OpenCacheDirectoryButton"),
  globalToastHost: document.querySelector("#globalToastHost"),
};

function applyStaticTranslations() {
  document.title = t("app.title");
  document.querySelectorAll("[data-i18n]").forEach((element) => {
    element.textContent = (element.dataset.i18nZh || element.dataset.i18nEn)
      ? tFallback(element.dataset.i18n, {}, element.dataset.i18nZh || "", element.dataset.i18nEn || "")
      : t(element.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((element) => {
    const value = (element.dataset.i18nPlaceholderZh || element.dataset.i18nPlaceholderEn)
      ? tFallback(element.dataset.i18nPlaceholder, {}, element.dataset.i18nPlaceholderZh || "", element.dataset.i18nPlaceholderEn || "")
      : t(element.dataset.i18nPlaceholder);
    element.setAttribute("placeholder", value);
  });
  document.querySelectorAll("[data-i18n-aria-label]").forEach((element) => {
    const value = (element.dataset.i18nAriaLabelZh || element.dataset.i18nAriaLabelEn)
      ? tFallback(element.dataset.i18nAriaLabel, {}, element.dataset.i18nAriaLabelZh || "", element.dataset.i18nAriaLabelEn || "")
      : t(element.dataset.i18nAriaLabel);
    element.setAttribute("aria-label", value);
  });
  document.querySelectorAll("[data-i18n-title]").forEach((element) => {
    const value = (element.dataset.i18nTitleZh || element.dataset.i18nTitleEn)
      ? tFallback(element.dataset.i18nTitle, {}, element.dataset.i18nTitleZh || "", element.dataset.i18nTitleEn || "")
      : t(element.dataset.i18nTitle);
    element.setAttribute("title", value);
  });
  updateMapOverlayControlLabels();
  syncCalculateControls();
}

const map = L.map("map", {
  attributionControl: false,
  zoomControl: false,
  zoomSnap: 0,
  zoomDelta: MAP_ZOOM.controlStep,
  scrollWheelZoom: false,
  doubleClickZoom: false,
  zoomAnimation: true,
  markerZoomAnimation: true,
  // Use vector paths for the sparse planning layers. Full-size retina
  // backbuffers here compete with the dense chart and map tile surfaces.
  preferCanvas: false,
  worldCopyJump: true,
}).setView([28.6, 104.0], 4);

map.getContainer().dataset.baseMap = state.baseMap;
map.getPane("popupPane").classList.add("planner-popup-pane");
map.createPane("terrainPane");
map.getPane("terrainPane").classList.add("terrain-pane");
map.createPane("navPane");
map.getPane("navPane").style.zIndex = 360;
map.getPane("navPane").classList.add("nav-pane");
map.createPane("pointPane");
map.getPane("pointPane").style.zIndex = 365;
map.getPane("pointPane").classList.add("point-pane");
map.createPane("navLabelPane");
map.getPane("navLabelPane").style.zIndex = 370;
map.getPane("navLabelPane").classList.add("nav-label-pane");
map.createPane("routeHitPane");
map.getPane("routeHitPane").style.zIndex = 355;
map.getPane("routeHitPane").classList.add("route-hit-pane");
map.createPane("routePane");
map.getPane("routePane").style.zIndex = 640;
map.getPane("routePane").classList.add("route-pane");
map.createPane("labelPane");
map.getPane("labelPane").style.zIndex = 660;
map.getPane("labelPane").classList.add("label-pane");

const baseLayers = {
  terrain: null,
  offline: L.tileLayer(apiResourceUrl(`/api/offline-maps/tile/${versionPathSegment(state.offlineMapTileVersion)}/{z}/{x}/{y}.png`), {
    maxZoom: 19,
    updateWhenZooming: false,
    updateWhenIdle: false,
    updateInterval: 80,
    keepBuffer: isPhoneWorkbench() ? 2 : 5,
    pane: "terrainPane",
    attribution: "Offline terrain from map_offline",
  }),
};

let onlineBaseLayerSwap = null;
let vectorMap = null;
let vectorMapContainer = null;
let vectorMapResizeFrame = 0;
let vectorCameraSync = null;
let vectorMapResizeObserver = null;
let vectorMapStyleReady = false;
let vectorMapStyleMode = "";
let pendingVectorLoad = null;
let pendingVectorRasterRemovalFrame = 0;
let vectorIdleDisposeTimer = 0;
let vectorWebGLContextLostTimer = 0;
let activeMapAttributionText = "";
let vectorHasTiles = false;
let vectorMapLastSizeKey = "";
let cachedRouteLabelMetrics = null;
let terrainDemSource = null;
let mapOverlayControlContainer = null;
let trackHistoryControlContainer = null;
let telemetryControlContainer = null;
let telemetryControlRefs = null;
let telemetryHudStripElement = null;
let telemetryHudRefs = null;
let telemetryUiCache = null;
let telemetrySettingsRefreshFrame = 0;
let telemetrySettingsRefreshTimer = 0;
let offlineMapModalElement = null;
let offlineMapModalTriggerElement = null;
let offlineBoundsMiniMap = null;
let offlineBoundsMiniMapContainer = null;
let offlineBoundsRectangle = null;
let offlineBoundsDraftRectangle = null;

function createOnlineBaseLayer() {
  const layer = createAsyncCachedTileLayer(onlineMapTileUrl(), {
    ...onlineMapTileLayerOptions(),
    worldPreview: true,
    updateWhenZooming: false,
    updateWhenIdle: false,
    updateInterval: 80,
    keepBuffer: 2,
    pane: "terrainPane",
    attribution: "Map data: cached terrain",
  });
  layer._plannerLayerSignature = onlineMapTileLayerSignature();
  return layer;
}

function clearOnlineBaseLayerSwap({ removePrevious = false } = {}) {
  if (!onlineBaseLayerSwap) {
    return;
  }
  const swap = onlineBaseLayerSwap;
  onlineBaseLayerSwap = null;
  swap.timers.forEach((timer) => window.clearTimeout(timer));
  swap.layer.off("tileload tilepreview", swap.onTileLoad);
  swap.layer.off("tileerror", swap.onTileError);
  swap.layer.off("load", swap.onLoad);
  if (removePrevious && swap.previousLayer && map.hasLayer(swap.previousLayer)) {
    map.removeLayer(swap.previousLayer);
  }
}

function warmSwapOnlineBaseLayer(nextLayer, previousLayer) {
  clearOnlineBaseLayerSwap({ removePrevious: true });
  if (!previousLayer || previousLayer === nextLayer || !map.hasLayer(previousLayer)) {
    return;
  }

  const timers = new Set();
  let pendingCheck = false;
  let committed = false;
  const schedule = (delay, callback) => {
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      callback();
    }, delay);
    timers.add(timer);
  };
  const commit = () => {
    if (committed) {
      return;
    }
    committed = true;
    clearOnlineBaseLayerSwap();
    if (map.hasLayer(previousLayer)) {
      map.removeLayer(previousLayer);
    }
  };
  const check = () => {
    pendingCheck = false;
    const coverage = tileCoverage(nextLayer);
    state.onlineTileTransitionStats = coverage;
    if (coverage.readyRatio >= 0.98) commit();
  };
  const onTileLoad = () => {
    if (pendingCheck || committed) return;
    pendingCheck = true;
    schedule(100, check);
  };
  const onTileError = onTileLoad;
  const onLoad = onTileLoad;
  schedule(8500, () => {
    check();
    if (!committed) {
      setStatus(t("map.tileLoadDelayed"), true);
      commit();
    }
  });

  onlineBaseLayerSwap = {
    layer: nextLayer,
    previousLayer,
    timers,
    onTileLoad,
    onTileError,
    onLoad,
  };
  nextLayer.on("tileload tilepreview", onTileLoad);
  nextLayer.on("tileerror", onTileError);
  nextLayer.on("load", onLoad);
}


baseLayers.terrain = createOnlineBaseLayer();

if (!runtime.flightLog && state.baseMap === "terrain" && onlineBaseType() === "terrain") baseLayers.terrain.addTo(map);

installZoomInput(map, MAP_ZOOM, mapContainerPointFromEvent, suppressMapPopupActions);
installPathBuffer(map);
installMapDoubleClickZoom(map);
installPageDoubleTapZoomGuard();
installMobileViewportLock();
installMobilePanelDragHandle();
installDesktopPanelHandle();
installMobileInputTouchFocus();
installPhoneLandscapeSafeAreaTuning();
installDetailPanelScrollPerformance();

const autoRouteLayerGroup = L.layerGroup().addTo(map);
const manualRouteLayerGroup = L.layerGroup().addTo(map);
let routeLayerGroup = autoRouteLayerGroup;
const fr24TrackLayerGroup = L.layerGroup().addTo(map);
const fr24CursorLayerGroup = L.layerGroup().addTo(map);
let fr24TrackCursorMarkers = [];
let visibleProfileTrack = null;
const navigation = new NavigationLayer(map, MAP_COLORS, item => {
  if (item.point) showNavPointPopup(normalizeOverlayPointDirections(item.point), item.latlng);
  else showAirwayPopupFromEvent(item.airway, { latlng: item.latlng });
});
// Keep high-volume navigation marks on the shared Canvas on desktop, and
// use bounded SVG paths for sparse planned routes to avoid giant hit-layer
// retina canvases on Mac Catalyst.
const useMacPaths = isMacCompatibilityWorkbench();
const pathPadding = useMacPaths ? 0.18 : 0.45;
const pointRenderer = useMacPaths || isPhoneWorkbench()
  ? L.svg({ pane: "pointPane", padding: useMacPaths ? 0.18 : 0.42 })
  : L.canvas({ pane: "pointPane", padding: 0.35 });
const routeRenderer = useMacPaths
  ? L.svg({ pane: "routePane", padding: pathPadding })
  : L.canvas({ pane: "routePane", padding: pathPadding });
const routeHitRenderer = useMacPaths
  ? L.svg({ pane: "routeHitPane", padding: 0.18 })
  : L.canvas({ pane: "routeHitPane", padding: 0.25 });
const originalRouteHitUpdate = routeHitRenderer._update;
if (typeof originalRouteHitUpdate === "function") {
  routeHitRenderer._update = function updateRouteHitWhenIdle() {
    if (
      this._bounds
      && this._center
      && this._zoom !== undefined
      && (this._postponeUpdatePaths || navigation.mode === "pan" || navigation.mode === "zoom" || map._animatingZoom)
    ) {
      return;
    }
    return originalRouteHitUpdate.call(this);
  };
}
const waypointHighlightRenderer = L.svg({ pane: "routePane", padding: pathPadding });
const procedureOverviewRenderer = routeRenderer;
const markerLayerGroup = L.layerGroup().addTo(map);
const selectionHighlightLayerGroup = L.layerGroup().addTo(map);
const labelLayerGroup = L.layerGroup().addTo(map);
const procedureLayerGroups = {
  sid: L.layerGroup().addTo(map),
  star: L.layerGroup().addTo(map),
  approach: L.layerGroup().addTo(map),
};
const manualProcedurePreviewLayerGroup = L.layerGroup().addTo(map);
const procedureOverviewLayerGroup = L.layerGroup().addTo(map);
const etopsLayerGroup = L.layerGroup().addTo(map);
const alternateLegLayerGroup = L.layerGroup().addTo(map);
const telemetryLayerGroup = L.layerGroup().addTo(map);
createMapOverlayControl().addTo(map);
createTrackHistoryControl().addTo(map);
createTelemetryControl().addTo(map);
const zoomControl = L.control.zoom({ position: "bottomright" });
const baseZoomRefocusOnMap = zoomControl._refocusOnMap;
zoomControl._refocusOnMap = function suppressTouchZoomRefocus(event) {
  if (
    document.documentElement.dataset.platform === "ios"
    || event?.pointerType === "touch"
    || event?.pointerType === "pen"
    || event?.sourceCapabilities?.firesTouchEvents
    || window.matchMedia?.("(pointer: coarse)")?.matches
    || (L.Browser.touch && !window.matchMedia?.("(pointer: fine)")?.matches)
  ) {
    return;
  }
  return baseZoomRefocusOnMap?.call(this, event);
};
zoomControl.addTo(map);
zoomControl.getContainer().addEventListener("click", () => markRouteViewportIntent("manual"), true);
applyMapOverlayVisibility();

/**
 * 功能：确保 `ensureVectorMapContainer` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function ensureVectorMapContainer() {
  if (vectorMapContainer) {
    return vectorMapContainer;
  }
  vectorMapContainer = document.createElement("div");
  vectorMapContainer.className = "vector-maplibre-base";
  vectorMapContainer.setAttribute("aria-hidden", "true");
  map.getContainer().insertBefore(vectorMapContainer, map.getContainer().firstChild);
  return vectorMapContainer;
}

// A late safe-area/layout change can make Leaflet's cached height differ from
// the DOM for a frame. It is not an anisotropic map zoom. Measure the actual
// CSS scale independently, including fractional WebKit and Local Web zoom.
const mapScaleReference = document.createElement("span");
mapScaleReference.className = "map-scale-reference";
mapScaleReference.setAttribute("aria-hidden", "true");
map.getContainer().appendChild(mapScaleReference);
function updateMapHeightBand(node = map.getContainer()) {
  if (!node) {
    return;
  }
  const height = node.clientHeight || 0;
  if (height > 0) {
    const toolbarHeight = document.documentElement.dataset.mobileLayout === "true" ? 310 : 404;
    const heightBand = height < 220 ? "tight" : (height < toolbarHeight ? "compact" : "normal");
    if (node.dataset.mapHeightBand !== heightBand) {
      node.dataset.mapHeightBand = heightBand;
    }
  }
  const width = node.clientWidth || 0;
  if (width > 0) {
    const widthBand = width < 340 ? "narrow" : (width < 480 ? "compact" : "normal");
    if (node.dataset.mapWidthBand !== widthBand) {
      node.dataset.mapWidthBand = widthBand;
    }
  }
}

function invalidateMapSizeWithoutDrift(options = {}) {
  const opts = { animate: false, pan: false, ...options };
  const openPopup = map?._popup || null;
  const prevKeepInView = openPopup?.options?.keepInView;
  const prevAdjustPan = openPopup?._adjustPan;
  state.suppressPopupAutoPanDepth = (state.suppressPopupAutoPanDepth || 0) + 1;
  if (opts.debounceMoveend) {
    state.suppressPopupAutoPanUntil = Math.max(state.suppressPopupAutoPanUntil || 0, performance.now() + 320);
  }
  if (openPopup) {
    if (openPopup.options) {
      openPopup.options.keepInView = false;
    }
    openPopup._adjustPan = () => {};
  }
  try {
    return map.invalidateSize(opts);
  } finally {
    state.suppressPopupAutoPanDepth = Math.max(0, (state.suppressPopupAutoPanDepth || 1) - 1);
    if (openPopup) {
      const restorePopup = () => {
        if (openPopup._adjustPan !== prevAdjustPan) {
          openPopup._adjustPan = prevAdjustPan;
        }
        if (openPopup.options && prevKeepInView !== undefined) {
          openPopup.options.keepInView = prevKeepInView;
        }
      };
      if (opts.debounceMoveend) {
        window.setTimeout(restorePopup, 260);
      } else {
        restorePopup();
      }
    }
  }
}

const mapResizeObserver = new ResizeObserver(() => {
  const node = map.getContainer();
  updateMapHeightBand(node);
  if (shouldDeferVectorMapResizeSync()) {
    state.mobilePanelDeferredVectorResize = true;
    return;
  }
  const size = map.getSize();
  if (node.clientWidth && node.clientHeight && (size.x !== node.clientWidth || size.y !== node.clientHeight)) {
    invalidateMapSizeWithoutDrift({ animate: false, pan: false, debounceMoveend: true });
  }
});
mapResizeObserver.observe(map.getContainer());
updateMapHeightBand(map.getContainer());

function mapViewportMetrics() {
  const mapRect = map.getContainer().getBoundingClientRect();
  const mapSize = map.getSize();
  const reference = mapScaleReference.getBoundingClientRect();
  const scaleX = reference.width / 256;
  const scaleY = reference.height / 256;
  return {
    mapRect,
    mapSize,
    scaleX: Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1,
    scaleY: Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1,
  };
}

/**
 * 功能：获取当前活动的离线地图资源元数据。
 * 输入：status 为离线地图状态；默认使用全局状态。
 * 输出：活动资源对象；不存在时返回 null。
 */
function activeOfflineResource(status = state.offlineMapStatus) {
  if (!status?.active) {
    return null;
  }
  return (status.resources || []).find(resource => status.active_id
    ? resource.id === status.active_id : resource.name === status.active) || null;
}

function hasOfflineResources(status = state.offlineMapStatus) {
  return Array.isArray(status?.resources) && status.resources.length > 0;
}

/**
 * 功能：读取离线资源实际拥有的源瓦片最大级别。
 * 输入：resource 为离线地图资源元数据。
 * 输出：源瓦片最大级别；缺省时回退到显示最大级别。
 */
function offlineResourceSourceMaxZoom(resource) {
  return Number(resource?.source_max_zoom ?? resource?.max_zoom ?? 19);
}

/**
 * 功能：读取离线资源允许显示的最大级别。
 * 输入：resource 为离线地图资源元数据。
 * 输出：显示最大级别；缺省时回退到源瓦片最大级别。
 */
function offlineResourceDisplayMaxZoom(resource) {
  return Number(resource?.max_zoom ?? resource?.source_max_zoom ?? 19);
}

/**
 * 功能：将离线地图资源类型转为中文显示文本。
 * 输入：kind 为 API 返回的资源或供应商类型。
 * 输出：中文类型名称。
 */
function offlineKindLabel(kind) {
  const normalized = String(kind || "").toLowerCase();
  if (normalized === "vector") {
    return t("offline.kind.vector");
  }
  if (normalized === "raster") {
    return t("offline.kind.raster");
  }
  if (normalized === "resource") {
    return t("offline.kind.resource");
  }
  return kind ? String(kind) : t("offline.kind.resource");
}

/**
 * 功能：将离线地图格式转为中文显示文本。
 * 输入：format 为 API 返回的格式。
 * 输出：中文格式名称。
 */
function offlineFormatLabel(format) {
  const normalized = String(format || "").toLowerCase();
  const zh = currentLanguage() === "zh-Hans";
  const labels = {
    png: zh ? "PNG 瓦片" : "PNG tiles",
    jpg: zh ? "JPEG 瓦片" : "JPEG tiles",
    jpeg: zh ? "JPEG 瓦片" : "JPEG tiles",
    webp: zh ? "WebP 瓦片" : "WebP tiles",
    pbf: zh ? "PBF 矢量瓦片" : "PBF vector tiles",
    mvt: zh ? "MVT 矢量瓦片" : "MVT vector tiles",
    pmtiles: "PMTiles",
    mbtiles: "MBTiles",
    sqlite: zh ? "SQLite 瓦片库" : "SQLite tile database",
  };
  return labels[normalized] || (format ? String(format).toUpperCase() : t("offline.unknownFormat"));
}

/**
 * 功能：判断当前状态是否有可作为离线地形显示的离线资源。
 * 输入：status 为离线地图状态。
 * 输出：存在栅格或矢量活动资源时返回 true。
 */
function hasActiveOfflineDisplayResource(status) {
  const resource = activeOfflineResource(status);
  return resource?.kind === "raster" || resource?.kind === "vector";
}

/**
 * 功能：判断指定底图类型是否应由 MapLibre 矢量引擎绘制。
 * 输入：type 为底图类型。
 * 输出：Topo/Aero 或活动离线矢量资源返回 true。
 */
function isVectorBaseMap(type = state.baseMap) {
  if (VECTOR_BASE_MAP_TYPES.has(type)) {
    return true;
  }
  return type === "offline" && activeOfflineResource()?.kind === "vector";
}

/**
 * 功能：按离线栅格资源元数据设置 Leaflet 过缩放参数。
 * 输入：resource 为当前活动离线栅格资源；缺省时读取全局活动资源。
 * 输出：无返回值；更新离线栅格图层选项。
 */
function configureOfflineRasterLayer(resource = activeOfflineResource()) {
  const displayMaxZoom = offlineResourceDisplayMaxZoom(resource);
  const sourceMaxZoom = offlineResourceSourceMaxZoom(resource);
  const minZoom = Number(resource?.min_zoom);
  baseLayers.offline.options.maxZoom = Number.isFinite(displayMaxZoom) ? Math.max(20, displayMaxZoom) : 20;
  if (Number.isFinite(sourceMaxZoom)) {
    baseLayers.offline.options.maxNativeZoom = sourceMaxZoom;
  } else {
    delete baseLayers.offline.options.maxNativeZoom;
  }
  if (Number.isFinite(minZoom) && minZoom >= 0) {
    baseLayers.offline.options.minNativeZoom = minZoom;
  } else {
    delete baseLayers.offline.options.minNativeZoom;
  }
  if (map.hasLayer(baseLayers.offline)) {
    map._updateZoomLevels?.();
  }
}

/**
 * 功能：生成离线矢量瓦片的本地 URL 模板。
 * 输入：resource 为活动离线矢量资源。
 * 输出：MapLibre 可使用的瓦片 URL 模板。
 */
function offlineVectorTileUrl(resource) {
  const name = encodeURIComponent(resource.id || resource.name || "");
  const format = resource.format || "pbf";
  return apiResourceUrl(`/api/offline-maps/resource/${name}/${versionPathSegment(state.offlineMapTileVersion)}/{z}/{x}/{y}.${format}`);
}

/**
 * 功能：生成离线 PMTiles 单文件 URL。
 * 输入：resource 为活动离线资源。
 * 输出：可供 pmtiles:// protocol 读取的 HTTP URL。
 */
function offlinePmtilesUrl(resource) {
  const name = encodeURIComponent(resource.id || resource.name || "");
  return apiResourceUrl(`/api/offline-maps/pmtiles/${versionPathSegment(state.offlineMapTileVersion)}/${name}.pmtiles`);
}

/**
 * 功能：为离线矢量瓦片构造轻量地形底图样式。
 * 输入：resource 为活动离线矢量资源；layerNames 为可选的 PMTiles 图层目录。
 * 输出：MapLibre style object。
 */
function buildOfflineVectorStyle(resource, layerNames) {
  const source = "offline-vector";
  const darkMode = nativeDarkMapRequested();
  const tileSource = {
    type: "vector",
    ...(resource.storage_layout === "pmtiles_v1"
      ? { url: `pmtiles://${offlinePmtilesUrl(resource)}` }
      : { tiles: [offlineVectorTileUrl(resource)] }),
    minzoom: Number(resource.min_zoom ?? 0),
    maxzoom: offlineResourceSourceMaxZoom(resource),
  };
  const mergedLayers = new Set();
  if (layerNames && typeof layerNames[Symbol.iterator] === "function") {
    for (const name of layerNames) {
      if (name) mergedLayers.add(String(name));
    }
  }
  if (Array.isArray(resource.vector_layers)) {
    for (const name of resource.vector_layers) {
      if (name) mergedLayers.add(String(name));
    }
  }
  const hasKnownLayers = mergedLayers.size > 0;
  const vectorLayers = hasKnownLayers ? Array.from(mergedLayers) : null;
  const vectorSchema = String(resource.vector_schema || "").toLowerCase();

  if (typeof vectorRuntime.buildOfflineVectorStyle === "function") {
    // Strictly enforce offline glyph policy: never pull remote font glyphs
    // merely because navigator.onLine happens to be true.
    const rawLocalGlyphs = typeof resource.local_glyphs === "string" ? resource.local_glyphs.trim() : "";
    const isLocalGlyphUrl = rawLocalGlyphs
      && (rawLocalGlyphs.startsWith("/") || rawLocalGlyphs.startsWith("navplanner://"))
      && rawLocalGlyphs.includes("{fontstack}")
      && rawLocalGlyphs.includes("{range}");
    const built = vectorRuntime.buildOfflineVectorStyle({
      sourceName: source,
      tileSource,
      vectorLayers,
      vectorSchema,
      darkMode,
      glyphs: isLocalGlyphUrl ? rawLocalGlyphs : false,
      includeLabels: Boolean(isLocalGlyphUrl),
    });
    if (built && Array.isArray(built.layers)) {
      if (!isLocalGlyphUrl && built.glyphs) {
        delete built.glyphs;
      }
      return built;
    }
  }

  const isProtomaps = vectorSchema === "protomaps"
    || (hasKnownLayers && (mergedLayers.has("earth") || mergedLayers.has("roads") || mergedLayers.has("boundaries")));
  const palette = darkMode
    ? {
        bg: "#0f1a2a",
        earth: "#162231",
        landcover: "#1a2a38",
        landuse: "#1d2d3d",
        park: "#183033",
        water: "#0c1828",
        waterway: "#1b344d",
        boundary: "rgba(148, 180, 212, 0.36)",
        road: "rgba(126, 152, 182, 0.34)",
        aeroway: "#3c5875",
        label: "#cbd5e1",
        labelHalo: "rgba(10, 18, 30, 0.88)",
      }
    : {
        bg: "#e7eee8",
        earth: "#e8eee8",
        landcover: "#cfe0bd",
        landuse: "#d6e2c6",
        park: "#b8d7a3",
        water: "#9fc2d0",
        waterway: "#85b3c5",
        boundary: "rgba(54, 68, 78, 0.45)",
        road: "rgba(158, 122, 76, 0.34)",
        aeroway: "#24384a",
        label: "#1e2f40",
        labelHalo: "rgba(244, 248, 244, 0.88)",
      };

  const layers = isProtomaps
    ? [
        { id: "offline-background", type: "background", paint: { "background-color": palette.water } },
        { id: "offline-earth", type: "fill", source, "source-layer": "earth", paint: { "fill-color": palette.earth } },
        { id: "offline-landcover", type: "fill", source, "source-layer": "landcover", paint: { "fill-color": palette.landcover, "fill-opacity": 0.4 } },
        { id: "offline-landuse", type: "fill", source, "source-layer": "landuse", paint: { "fill-color": palette.landuse, "fill-opacity": 0.32 } },
        { id: "offline-water", type: "fill", source, "source-layer": "water", paint: { "fill-color": palette.water, "fill-opacity": 0.94 } },
        { id: "offline-boundaries", type: "line", source, "source-layer": "boundaries", minzoom: 2, paint: { "line-color": palette.boundary, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.5, 8, 1.1, 12, 1.6] } },
        { id: "offline-roads", type: "line", source, "source-layer": "roads", minzoom: 5, paint: { "line-color": palette.road, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.3, 10, 0.9, 14, 1.8] } },
        { id: "offline-transit", type: "line", source, "source-layer": "transit", minzoom: 7, paint: { "line-color": palette.aeroway, "line-width": ["interpolate", ["linear"], ["zoom"], 7, 0.9, 12, 2.2] } },
      ]
    : [
        { id: "offline-background", type: "background", paint: { "background-color": palette.bg } },
        { id: "offline-landcover", type: "fill", source, "source-layer": "landcover", paint: { "fill-color": palette.landcover, "fill-opacity": 0.34 } },
        { id: "offline-landuse", type: "fill", source, "source-layer": "landuse", paint: { "fill-color": palette.landuse, "fill-opacity": 0.24 } },
        { id: "offline-park", type: "fill", source, "source-layer": "park", paint: { "fill-color": palette.park, "fill-opacity": 0.34 } },
        { id: "offline-water", type: "fill", source, "source-layer": "water", paint: { "fill-color": palette.water, "fill-opacity": 0.92 } },
        { id: "offline-waterway", type: "line", source, "source-layer": "waterway", minzoom: 4, paint: { "line-color": palette.waterway, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.35, 10, 0.85, 14, 1.4] } },
        { id: "offline-boundary", type: "line", source, "source-layer": "boundary", minzoom: 3, paint: { "line-color": palette.boundary, "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.5, 8, 1.1, 12, 1.6] } },
        {
          id: "offline-roads",
          type: "line",
          source,
          "source-layer": "transportation",
          minzoom: 5,
          filter: ["match", ["get", "class"], ["motorway", "trunk", "primary", "secondary", "tertiary"], true, false],
          paint: { "line-color": palette.road, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.25, 10, 0.85, 14, 1.8] },
        },
        { id: "offline-aeroway", type: "line", source, "source-layer": "aeroway", minzoom: 7, paint: { "line-color": palette.aeroway, "line-width": ["interpolate", ["linear"], ["zoom"], 7, 1.2, 12, 3.2, 14, 5] } },
      ];

  return {
    version: 8,
    sources: { [source]: tileSource },
    layers: layers.filter((layer) => !layer.source || !hasKnownLayers || mergedLayers.has(layer["source-layer"])),
  };
}

/**
 * 功能：生成当前矢量样式标识，用于判断是否需要重新 setStyle。
 * 输入：无。
 * 输出：稳定样式标识字符串。
 */
function currentVectorStyleKey() {
  const darkSuffix = nativeDarkMapRequested() ? ":dark" : ":light";
  const resource = activeOfflineResource();
  if (state.baseMap === "offline" && resource?.kind === "vector") {
    return `offline:${resource.id || resource.name}:${resource.format}:${resource.vector_schema || ""}:${offlineResourceSourceMaxZoom(resource)}:${state.offlineMapTileVersion}${darkSuffix}`;
  }
  return `${state.baseMap}${darkSuffix}`;
}

/**
 * 功能：确保 `ensureTerrainDemSource` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function ensureTerrainDemSource() {
  if (terrainDemSource || !window.mlcontour || !window.maplibregl) {
    return terrainDemSource;
  }
  terrainDemSource = createTerrainSource(VECTOR_TERRAIN_DEM_TILE_URL, ASYNC_CACHED_TILE_REQUEST_TIMEOUT_MS);
  return terrainDemSource;
}

function resolveVectorTerrainSpec(mode, darkMode) {
  if (typeof getVectorTerrainPaintSpec === "function") {
    return getVectorTerrainPaintSpec(mode, darkMode);
  }
  const isAero = mode === "aero";
  if (isAero) {
    return darkMode
      ? {
          hillshade: {
            paint: {
              "hillshade-illumination-direction": 315,
              "hillshade-exaggeration": 0.22,
              "hillshade-accent-color": "#1B3044",
              "hillshade-highlight-color": "rgba(148, 190, 224, 0.14)",
              "hillshade-shadow-color": "rgba(3, 8, 16, 0.56)",
            },
          },
          contourLines: {
            minzoom: 5,
            paint: {
              "line-color": ["match", ["get", "level"], 1, "#3A5570", "#273D52"],
              "line-width": [
                "match",
                ["get", "level"],
                1,
                ["interpolate", ["linear"], ["zoom"], 6, 0.55, 10, 0.85, 14, 1.05],
                ["interpolate", ["linear"], ["zoom"], 6, 0.3, 10, 0.45, 14, 0.55],
              ],
              "line-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0, 6, 0.2, 8, 0.32, 12, 0.46],
            },
          },
          contourLabels: {
            minzoom: 9,
            filter: [">", ["get", "level"], 0],
            layout: {
              "symbol-spacing": 420,
              "text-size": ["interpolate", ["linear"], ["zoom"], 9, 8.5, 13, 9.5],
              "text-padding": 6,
            },
            paint: {
              "text-color": "rgba(148, 178, 204, 0.65)",
              "text-halo-color": "rgba(18, 29, 43, 0.90)",
              "text-halo-width": 1.4,
              "text-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0, 9.5, 0.48, 12, 0.62],
            },
          },
        }
      : {
          hillshade: {
            paint: {
              "hillshade-illumination-direction": 315,
              "hillshade-exaggeration": 0.18,
              "hillshade-accent-color": "#B9B0A2",
              "hillshade-highlight-color": "rgba(255, 253, 247, 0.42)",
              "hillshade-shadow-color": "rgba(104, 96, 86, 0.22)",
            },
          },
          contourLines: {
            minzoom: 5,
            paint: {
              "line-color": ["match", ["get", "level"], 1, "#B09A7E", "#C9B9A3"],
              "line-width": [
                "match",
                ["get", "level"],
                1,
                ["interpolate", ["linear"], ["zoom"], 6, 0.55, 10, 0.85, 14, 1.05],
                ["interpolate", ["linear"], ["zoom"], 6, 0.3, 10, 0.45, 14, 0.55],
              ],
              "line-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0, 6, 0.22, 8, 0.36, 11, 0.48, 14, 0.56],
            },
          },
          contourLabels: {
            minzoom: 9,
            filter: [">", ["get", "level"], 0],
            layout: {
              "symbol-spacing": 420,
              "text-size": ["interpolate", ["linear"], ["zoom"], 9, 8.5, 13, 9.5],
              "text-padding": 6,
            },
            paint: {
              "text-color": "rgba(130, 108, 82, 0.76)",
              "text-halo-color": "rgba(243, 241, 234, 0.92)",
              "text-halo-width": 1.4,
              "text-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0, 9.5, 0.48, 12, 0.62],
            },
          },
        };
  }
  return darkMode
    ? {
        hillshade: {
          paint: {
            "hillshade-illumination-direction": 315,
            "hillshade-accent-color": "#1e3448",
            "hillshade-exaggeration": 0.26,
            "hillshade-highlight-color": "rgba(148, 190, 224, 0.16)",
            "hillshade-shadow-color": "rgba(3, 8, 16, 0.58)",
          },
        },
        contourLines: {
          minzoom: 5,
          paint: {
            "line-color": ["match", ["get", "level"], 1, "rgba(130, 174, 206, 0.38)", "rgba(110, 152, 186, 0.2)"],
            "line-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.28, 8, 0.42, 12, 0.68],
            "line-width": ["match", ["get", "level"], 1, 0.9, 0.42],
          },
        },
        contourLabels: {
          minzoom: 7,
          filter: [">", ["get", "level"], 0],
          layout: {
            "symbol-spacing": 350,
            "text-size": ["interpolate", ["linear"], ["zoom"], 9, 9, 13, 10],
            "text-padding": 3,
          },
          paint: {
            "text-color": "rgba(182, 206, 228, 0.72)",
            "text-halo-color": "rgba(11, 20, 32, 0.88)",
            "text-halo-width": 1.2,
            "text-opacity": ["interpolate", ["linear"], ["zoom"], 7, 0.18, 10, 0.28, 13, 0.34],
          },
        },
      }
    : {
        hillshade: {
          paint: {
            "hillshade-illumination-direction": 315,
            "hillshade-accent-color": "#8fa680",
            "hillshade-exaggeration": 0.34,
            "hillshade-highlight-color": "rgba(255, 255, 238, 0.78)",
            "hillshade-shadow-color": "rgba(64, 54, 45, 0.44)",
          },
        },
        contourLines: {
          minzoom: 5,
          paint: {
            "line-color": ["match", ["get", "level"], 1, "rgba(116, 86, 52, 0.52)", "rgba(116, 86, 52, 0.28)"],
            "line-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.28, 8, 0.42, 12, 0.68],
            "line-width": ["match", ["get", "level"], 1, 0.9, 0.42],
          },
        },
        contourLabels: {
          minzoom: 7,
          filter: [">", ["get", "level"], 0],
          layout: {
            "symbol-spacing": 350,
            "text-size": ["interpolate", ["linear"], ["zoom"], 9, 9, 13, 10],
            "text-padding": 3,
          },
          paint: {
            "text-color": "rgba(90, 67, 44, 0.78)",
            "text-halo-color": "rgba(250, 248, 235, 0.88)",
            "text-halo-width": 1.2,
            "text-opacity": ["interpolate", ["linear"], ["zoom"], 7, 0.18, 10, 0.28, 13, 0.34],
          },
        },
      };
}

/**
 * 功能：安装 `installVectorTerrainLayers` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function installVectorTerrainLayers() {
  if (!vectorMap || !terrainDemSource || state.baseMap === "offline" || vectorMap.getSource("terrain-dem")) {
    return;
  }
  const styleLayers = vectorMap.getStyle()?.layers || [];
  let beforeWaterLayer;
  let beforeContourLabelLayer;
  if (typeof resolveVectorTerrainInsertionIds === "function") {
    const slots = resolveVectorTerrainInsertionIds(styleLayers);
    beforeWaterLayer = slots?.beforeTerrainLayerId;
    beforeContourLabelLayer = slots?.beforeContourLabelLayerId;
  } else {
    beforeWaterLayer = styleLayers.find((layer) => {
      if (!layer?.id || layer.layout?.visibility === "none" || layer.type === "symbol" || layer.type === "background") {
        return false;
      }
      const id = String(layer.id).toLowerCase();
      const srcLayer = String(layer["source-layer"] || "").toLowerCase();
      return srcLayer === "water" || srcLayer === "waterway" || srcLayer === "aeroway"
        || id === "water" || id.includes("waterway") || id.includes("ocean") || id.includes("river")
        || id.includes("aeroway") || id.includes("runway") || id.includes("taxiway") || id.includes("apron");
    })?.id;
    beforeContourLabelLayer = styleLayers.find((layer) => (
      layer?.id && layer.layout?.visibility !== "none" && layer.type === "symbol"
    ))?.id;
  }
  const darkMode = nativeDarkMapRequested();
  const spec = resolveVectorTerrainSpec(state.baseMap, darkMode);

  vectorMap.addSource("terrain-dem", {
    type: "raster-dem",
    encoding: "terrarium",
    tiles: [terrainDemSource.sharedDemProtocolUrl],
    maxzoom: 13,
    tileSize: 256,
  });
  if (!vectorMap.getLayer("terrain-hillshade")) {
    vectorMap.addLayer({
      id: "terrain-hillshade",
      type: "hillshade",
      source: "terrain-dem",
      paint: { ...(spec.hillshade?.paint || {}) },
    }, beforeWaterLayer);
  }

  if (!vectorMap.getSource("terrain-contours")) {
    vectorMap.addSource("terrain-contours", {
      type: "vector",
      tiles: [
        terrainDemSource.contourProtocolUrl({
          thresholds: {
            6: [500, 2000],
            8: [250, 1000],
            10: [100, 500],
            12: [50, 250],
            14: [20, 100],
          },
          contourLayer: "contours",
          elevationKey: "ele",
          levelKey: "level",
          extent: 4096,
          buffer: 1,
        }),
      ],
      maxzoom: 15,
    });
  }
  if (!vectorMap.getLayer("terrain-contour-lines")) {
    vectorMap.addLayer({
      id: "terrain-contour-lines",
      type: "line",
      source: "terrain-contours",
      "source-layer": "contours",
      minzoom: spec.contourLines?.minzoom ?? 5,
      paint: { ...(spec.contourLines?.paint || {}) },
    }, beforeWaterLayer);
  }
  if (!vectorMap.getLayer("terrain-contour-labels")) {
    vectorMap.addLayer({
      id: "terrain-contour-labels",
      type: "symbol",
      source: "terrain-contours",
      "source-layer": "contours",
      minzoom: spec.contourLabels?.minzoom ?? (state.baseMap === "aero" ? 9 : 7),
      filter: spec.contourLabels?.filter || [">", ["get", "level"], 0],
      layout: {
        "symbol-placement": "line",
        "text-field": ["concat", ["number-format", ["get", "ele"], {}], " m"],
        "text-font": ["Noto Sans Regular"],
        ...(spec.contourLabels?.layout || {}),
      },
      paint: { ...(spec.contourLabels?.paint || {}) },
    }, beforeContourLabelLayer);
  }
  applyVectorTerrainStyle();
}

function applyVectorTerrainStyle() {
  if (!vectorMap || state.baseMap === "offline") return;
  const darkMode = nativeDarkMapRequested();
  const spec = resolveVectorTerrainSpec(state.baseMap, darkMode);
  const applyPaintMap = (layerId, paintMap) => {
    if (!paintMap || !vectorMap.getLayer(layerId)) return;
    Object.entries(paintMap).forEach(([property, value]) => {
      vectorMap.setPaintProperty(layerId, property, value);
    });
  };
  const applyLayoutMap = (layerId, layoutMap) => {
    if (!layoutMap || !vectorMap.getLayer(layerId)) return;
    Object.entries(layoutMap).forEach(([property, value]) => {
      vectorMap.setLayoutProperty(layerId, property, value);
    });
  };
  applyPaintMap("terrain-hillshade", spec.hillshade?.paint);
  if (vectorMap.getLayer("terrain-contour-lines")) {
    if (typeof vectorMap.setLayerZoomRange === "function" && Number.isFinite(spec.contourLines?.minzoom)) {
      vectorMap.setLayerZoomRange("terrain-contour-lines", spec.contourLines.minzoom, 24);
    }
    applyPaintMap("terrain-contour-lines", spec.contourLines?.paint);
  }
  if (vectorMap.getLayer("terrain-contour-labels")) {
    if (typeof vectorMap.setLayerZoomRange === "function" && Number.isFinite(spec.contourLabels?.minzoom)) {
      vectorMap.setLayerZoomRange("terrain-contour-labels", spec.contourLabels.minzoom, 24);
    }
    if (Array.isArray(spec.contourLabels?.filter)) {
      vectorMap.setFilter("terrain-contour-labels", spec.contourLabels.filter);
    }
    applyLayoutMap("terrain-contour-labels", spec.contourLabels?.layout);
    applyPaintMap("terrain-contour-labels", spec.contourLabels?.paint);
  }
}

/**
 * 功能：设置 `setVectorPaint` 对应的业务逻辑。
 * 输入：layerId、property、value。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function setVectorPaint(layerId, property, value) {
  if (vectorMap?.getLayer(layerId)) {
    vectorMap.setPaintProperty(layerId, property, value);
  }
}

/**
 * 功能：设置 MapLibre 图层布局属性。
 * 输入：layerId 为图层 ID，property 为布局属性名，value 为属性值。
 * 输出：无返回值；图层不存在时不做处理。
 */
function setVectorLayout(layerId, property, value) {
  if (vectorMap?.getLayer(layerId)) {
    vectorMap.setLayoutProperty(layerId, property, value);
  }
}

/**
 * 功能：设置 `setVectorVisibility` 对应的业务逻辑。
 * 输入：layerId、visible。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function setVectorVisibility(layerId, visible) {
  setVectorLayout(layerId, "visibility", visible ? "visible" : "none");
}

/**
 * 功能：判断 MapLibre 样式图层是否包含文字标注。
 * 输入：layer 为 MapLibre 样式图层对象。
 * 输出：包含 text-field 的 symbol 图层返回 true。
 */
function isVectorTextLayer(layer) {
  return layer?.type === "symbol" && Boolean(layer.layout?.["text-field"]);
}

/**
 * 功能：判断 Topo Vector 中是否应完全隐藏某类底图文字。
 * 输入：layerId 为 MapLibre 图层 ID。
 * 输出：道路名、POI、交通和盾牌等干扰航空叠加层的标签返回 true。
 */
function shouldHideTopoVectorLabel(layerId) {
  const id = String(layerId || "").toLowerCase();
  return [
    "poi",
    "transit",
    "road",
    "highway",
    "shield",
    "building",
    "housenumber",
    "path",
    "airport",
  ].some((token) => id.includes(token));
}

/**
 * 功能：判断 Topo Vector 中是否属于主要地名标签。
 * 输入：layerId 为 MapLibre 图层 ID。
 * 输出：国家、省州、城市等主要地名返回 true。
 */
function isMajorTopoVectorLabel(layerId) {
  const id = String(layerId || "").toLowerCase();
  return id.includes("country")
    || id.includes("state")
    || id.includes("city")
    || id.includes("capital")
    || id.includes("place");
}

/**
 * 功能：降低 Topo Vector 底图文字密度，避免高缩放时遮挡航路和航点。
 * 输入：无。
 * 输出：无返回值；直接修改当前 MapLibre 样式。
 */
function applyTopoVectorStyle() {
  if (!vectorMap || state.baseMap !== "vector") {
    return;
  }
  const style = vectorMap.getStyle();
  if (style?.metadata?.simnavTopoStyled || style?.metadata?.simnavMode === "vector") {
    return;
  }
  const darkMode = nativeDarkMapRequested();
  const layers = style?.layers || [];
  if (darkMode && typeof buildOnlineVectorStyle !== "function") {
    setVectorPaint("background", "background-color", "#14202e");
    setVectorPaint("water", "fill-color", "#0c1828");
  }
  layers.forEach((layer) => {
    if (!isVectorTextLayer(layer) || layer.id === "terrain-contour-labels") return;
    if (shouldHideTopoVectorLabel(layer.id)) {
      setVectorVisibility(layer.id, false);
      return;
    }
    const major = isMajorTopoVectorLabel(layer.id);
    setVectorPaint(
      layer.id,
      "text-opacity",
      major
        ? ["interpolate", ["linear"], ["zoom"], 4, 0.56, 7, 0.36, 10, 0.18, 12, 0.08]
        : ["interpolate", ["linear"], ["zoom"], 4, 0.34, 7, 0.16, 9, 0.04, 10, 0],
    );
    setVectorPaint(
      layer.id,
      "text-color",
      darkMode
        ? (major ? "rgba(216, 230, 244, 0.78)" : "rgba(176, 198, 220, 0.52)")
        : (major ? "rgba(24, 31, 40, 0.72)" : "rgba(48, 58, 68, 0.42)"),
    );
    setVectorPaint(
      layer.id,
      "text-halo-color",
      darkMode ? "rgba(10, 18, 30, 0.85)" : "rgba(246, 242, 234, 0.68)",
    );
    setVectorPaint(layer.id, "text-halo-width", major ? 0.9 : 0.45);
    setVectorLayout(
      layer.id,
      "text-size",
      major
        ? ["interpolate", ["linear"], ["zoom"], 4, 10, 8, 12, 12, 12]
        : ["interpolate", ["linear"], ["zoom"], 4, 8, 8, 9, 10, 9],
    );
  });
}

/**
 * 功能：执行 `markVectorStyleReady` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function markVectorStyleReady() {
  if (vectorMapStyleReady || !isVectorBaseMap() || currentVectorStyleKey() !== vectorMapStyleMode) return;
  vectorMapStyleReady = true;
  applyTopoVectorStyle();
  if (state.baseMap !== "offline") {
    if (vectorMap.getSource("terrain-dem")) {
      applyVectorTerrainStyle();
    } else if (vectorMapContainer?.classList.contains("is-visible")) {
      try {
        if (ensureTerrainDemSource()) {
          installVectorTerrainLayers();
        }
      } catch {
        setStatus(t("map.contourRuntimeError"), true);
      }
    }
  }
  resizeAndSyncVectorMap();
}

function cancelPendingVectorRasterRemoval() {
  if (pendingVectorRasterRemovalFrame) {
    window.cancelAnimationFrame(pendingVectorRasterRemovalFrame);
    pendingVectorRasterRemovalFrame = 0;
  }
}

function cancelVectorIdleDestroy() {
  if (vectorIdleDisposeTimer) {
    window.clearTimeout(vectorIdleDisposeTimer);
    vectorIdleDisposeTimer = 0;
  }
}

function clearVectorWebGLContextLostTimer() {
  if (vectorWebGLContextLostTimer) {
    window.clearTimeout(vectorWebGLContextLostTimer);
    vectorWebGLContextLostTimer = 0;
  }
}

function destroyVectorMap() {
  cancelVectorIdleDestroy();
  cancelPendingVectorRasterRemoval();
  clearVectorWebGLContextLostTimer();
  clearTimeout(pendingVectorLoad?.timer);
  pendingVectorLoad = null;
  if (vectorMapResizeFrame) {
    window.cancelAnimationFrame(vectorMapResizeFrame);
    vectorMapResizeFrame = 0;
  }
  vectorMapResizeObserver?.disconnect();
  vectorMapResizeObserver = null;
  vectorCameraSync?.destroy?.();
  vectorCameraSync = null;
  if (vectorMap) {
    try {
      vectorMap.remove();
    } catch (error) {
      console.warn("Vector map dispose warning", error);
    }
    vectorMap = null;
  }
  vectorMapStyleMode = "";
  vectorMapStyleReady = false;
  vectorHasTiles = false;
  vectorMapLastSizeKey = "";
  if (vectorMapContainer) {
    vectorMapContainer.classList.remove("is-visible");
    vectorMapContainer.style.transform = "";
    vectorMapContainer.innerHTML = "";
  }
}

function scheduleVectorIdleDestroy() {
  cancelVectorIdleDestroy();
  if (!vectorMap || isVectorBaseMap()) {
    return;
  }
  vectorIdleDisposeTimer = window.setTimeout(() => {
    vectorIdleDisposeTimer = 0;
    if (!isVectorBaseMap() && vectorMap) {
      destroyVectorMap();
    }
  }, VECTOR_IDLE_DISPOSE_MS);
}

function hasRenderedBaseVectorFeatures(mapInstance = vectorMap) {
  if (!mapInstance || typeof mapInstance.queryRenderedFeatures !== "function") {
    return false;
  }
  try {
    const features = mapInstance.queryRenderedFeatures();
    if (!Array.isArray(features) || !features.length) {
      return false;
    }
    return features.some((feature) => (
      feature?.source
      && feature.source !== "terrain-contours"
      && feature.source !== "terrain-dem"
    ));
  } catch (_) {
    return false;
  }
}

function hasLoadedBaseVectorTiles(mapInstance = vectorMap) {
  if (!mapInstance) {
    return false;
  }
  const sourceCaches = mapInstance.style?.sourceCaches;
  if (sourceCaches && typeof sourceCaches === "object") {
    let inspectedBaseSource = false;
    for (const [sourceId, cache] of Object.entries(sourceCaches)) {
      if (sourceId === "terrain-contours" || sourceId === "terrain-dem") {
        continue;
      }
      const sourceType = cache?._source?.type || mapInstance.getSource?.(sourceId)?.type;
      if (sourceType && sourceType !== "vector") {
        continue;
      }
      inspectedBaseSource = true;
      const tiles = cache?._tiles;
      if (tiles && typeof tiles === "object") {
        for (const tile of Object.values(tiles)) {
          if (tile && tile.state === "loaded") {
            return true;
          }
        }
      }
    }
    if (inspectedBaseSource) {
      return hasRenderedBaseVectorFeatures(mapInstance);
    }
  }
  return hasRenderedBaseVectorFeatures(mapInstance);
}

function vectorStylesShareBaseSource(currentStyle, nextStyle) {
  if (!currentStyle?.sources || !nextStyle?.sources) {
    return false;
  }
  const baseSources = (styleObj) => Object.entries(styleObj.sources || {})
    .filter(([id, src]) => id !== "terrain-dem" && id !== "terrain-contours" && src?.type === "vector");
  const currentEntries = baseSources(currentStyle);
  const nextEntries = baseSources(nextStyle);
  if (!currentEntries.length || currentEntries.length !== nextEntries.length) {
    return false;
  }
  return currentEntries.every(([id, src]) => {
    const other = nextStyle.sources[id];
    if (!other || other.type !== "vector") {
      return false;
    }
    return String(src.url || "") === String(other.url || "")
      && JSON.stringify(src.tiles || null) === JSON.stringify(other.tiles || null);
  });
}

function handleVectorWebGLContextLost(event) {
  event?.originalEvent?.preventDefault?.();
  clearVectorWebGLContextLostTimer();
  vectorWebGLContextLostTimer = window.setTimeout(() => {
    vectorWebGLContextLostTimer = 0;
    if (!isVectorBaseMap()) {
      destroyVectorMap();
      return;
    }
    const wasOffline = state.baseMap === "offline" || currentMapSourceMode() === "offline";
    destroyVectorMap();
    if (wasOffline) {
      state.baseMap = "offline";
      map.getContainer().dataset.baseMap = "offline";
      setMapSourceMode("offline", { persist: false });
      clearActiveMapAttribution();
      const offlineRasterActive = activeOfflineResource()?.kind === "raster";
      setRasterBaseLayer(offlineRasterActive ? "offline" : "");
      syncMapThemeAttributes();
      updateMapTypeOptionState();
      invalidateMapSizeWithoutDrift({ animate: false, pan: false });
      invalidateNavLayout();
      const offlineMsg = tFallback(
        "map.offlineWebglLostFallback",
        {},
        "离线矢量底图 WebGL 上下文丢失，已保持离线模式（未发起在线请求）。请在离线地图管理中选择离线栅格或重新加载。",
        "Offline vector WebGL context was lost. Staying strictly offline—open Offline Maps to pick an offline raster or reload.",
      );
      setStatus(offlineMsg, true, "error", { toast: true });
      return;
    }
    state.onlineMapProvider = "arcgis";
    syncMapThemeAttributes();
    refreshOnlineBaseLayer();
    setBaseMap("terrain", { persist: false });
    const message = tFallback(
      "map.webglLostFallback",
      {},
      "矢量底图渲染上下文丢失，已自动降级为栅格底图。",
      "Vector map WebGL context was lost; fell back to the raster base map.",
    );
    setStatus(message, true, "error", { toast: true });
  }, 2400);
}

function handleVectorWebGLContextRestored() {
  clearVectorWebGLContextLostTimer();
  if (!vectorMap || !isVectorBaseMap()) {
    return;
  }
  resizeAndSyncVectorMap();
  vectorMap.triggerRepaint();
}

// Keep the already visible map until GL has painted real loaded source tiles,
// not just an empty or error-only tile cache. Optional relief must not delay this.
function revealVectorMap() {
  if (!pendingVectorLoad || !vectorHasTiles || !vectorMapStyleReady
      || !isVectorBaseMap() || vectorMapStyleMode !== currentVectorStyleKey()) return;
  const hasRealTiles = hasLoadedBaseVectorTiles(vectorMap);
  // A hidden map may have painted a completely different region. On
  // re-entry, distinguish a cached view with real loaded tiles from an empty repaint.
  if (pendingVectorLoad.checkCachedView) {
    pendingVectorLoad.checkCachedView = false;
    pendingVectorLoad.waitForTile = !hasRealTiles;
    if (pendingVectorLoad.waitForTile && state.baseMap !== "offline" && navigator.onLine === false) {
      vectorLoadFailed(pendingVectorLoad, "map.vectorBaseError");
      return;
    }
  }
  if (!hasRealTiles || pendingVectorLoad.waitForTile) return;
  clearTimeout(pendingVectorLoad.timer);
  pendingVectorLoad = null;
  cancelVectorIdleDestroy();
  vectorMapContainer.style.transform = "";
  vectorMapContainer.classList.add("is-visible");
  syncVectorMap();
  vectorMap.triggerRepaint();
  cancelPendingVectorRasterRemoval();
  pendingVectorRasterRemovalFrame = window.requestAnimationFrame(() => {
    pendingVectorRasterRemovalFrame = window.requestAnimationFrame(() => {
      pendingVectorRasterRemovalFrame = 0;
      if (vectorMap && isVectorBaseMap() && vectorMapContainer?.classList.contains("is-visible")
          && hasLoadedBaseVectorTiles(vectorMap)) {
        syncVectorMap();
        setRasterBaseLayer("");
      }
    });
  });
  if (state.baseMap === "offline" || vectorMap.getSource("terrain-dem")) return;
  try {
    if (!ensureTerrainDemSource()) throw new Error("Terrain renderer unavailable");
    installVectorTerrainLayers();
  } catch {
    setStatus(t("map.contourRuntimeError"), true);
  }
}

function vectorLoadFailed(load, message) {
  if (load !== pendingVectorLoad || !isVectorBaseMap()) return;
  // Offline selection must never silently enable online access. Keep offline
  // selection strictly offline and surface an actionable recovery notice.
  if (state.baseMap === "offline" || currentMapSourceMode() === "offline") {
    state.baseMap = "offline";
    map.getContainer().dataset.baseMap = "offline";
    hideVectorMap();
    clearActiveMapAttribution();
    const offlineRasterActive = activeOfflineResource()?.kind === "raster";
    setRasterBaseLayer(offlineRasterActive ? "offline" : "");
    updateMapTypeOptionState();
    setStatus(t(message), true, "error", { toast: true });
    return;
  }
  state.onlineMapProvider = "arcgis";
  syncMapThemeAttributes();
  refreshOnlineBaseLayer();
  setBaseMap("terrain", { persist: false });
  setStatus(t(message), true);
}

function syncVectorMap() {
  if (!vectorCameraSync || !isVectorBaseMap()) return;
  if (shouldDeferVectorMapResizeSync()) {
    state.mobilePanelDeferredVectorResize = true;
    return;
  }
  if (typeof vectorCameraSync === "function") {
    vectorCameraSync();
  } else {
    vectorCameraSync.sync?.();
  }
}

function resizeAndSyncVectorMap(options = {}) {
  vectorMapResizeFrame = 0;
  if (!vectorMap || !isVectorBaseMap()) return;
  if (!options.force && shouldDeferVectorMapResizeSync()) {
    state.mobilePanelDeferredVectorResize = true;
    return;
  }
  // A residual gesture transform must never feed back into the canvas size.
  const sizeKey = `${vectorMapContainer.clientWidth}:${vectorMapContainer.clientHeight}:${window.devicePixelRatio}`;
  if (sizeKey !== vectorMapLastSizeKey) {
    vectorMapLastSizeKey = sizeKey;
    vectorMap.resize();
  }
  syncVectorMap();
}

/**
 * 功能：把 MapLibre resize/sync 合并到下一帧执行。
 * 输入：无。
 * 输出：无返回值；防止 CSS 过渡和 ResizeObserver 连续触发时重复重绘。
 */
function shouldDeferVectorMapResizeSync() {
  return state.mobilePanelDrag || document.body.dataset.mobilePanelDragging === "true";
}

function scheduleVectorMapResizeSync(options = {}) {
  if (!options.force && shouldDeferVectorMapResizeSync()) {
    state.mobilePanelDeferredVectorResize = true;
    return;
  }
  if (vectorMapResizeFrame) {
    return;
  }
  vectorMapResizeFrame = window.requestAnimationFrame(resizeAndSyncVectorMap);
}

/**
 * 功能：安装地图容器尺寸监听器。
 * 输入：无。
 * 输出：无返回值；浏览器不支持 ResizeObserver 时退回既有 resize 事件。
 */
function ensureVectorMapResizeObserver() {
  if (vectorMapResizeObserver || !window.ResizeObserver || !vectorMapContainer) {
    return;
  }
  vectorMapResizeObserver = new ResizeObserver(scheduleVectorMapResizeSync);
  vectorMapResizeObserver.observe(vectorMapContainer);
}

async function showVectorMap() {
  cancelVectorIdleDestroy();
  cancelPendingVectorRasterRemoval();
  clearTimeout(pendingVectorLoad?.timer);
  const load = { timer: 0 };
  pendingVectorLoad = load;
  const resource = state.baseMap === "offline" ? activeOfflineResource() : null;
  const targetStyleKey = currentVectorStyleKey();
  const darkMode = nativeDarkMapRequested();
  const currentOnlineBase = String(vectorMapStyleMode || "").split(":")[0];
  // There is no Leaflet tile layer to supply a maximum once GL takes over.
  map.setMaxZoom(20);
  const sameStyleAlreadyReady = !resource
    && Boolean(vectorMap)
    && vectorMapStyleMode === targetStyleKey
    && vectorMapStyleReady;
  const hasLiveOnlineVector = !resource
    && Boolean(vectorMap)
    && VECTOR_BASE_MAP_TYPES.has(currentOnlineBase)
    && vectorMapStyleReady;
  const alreadyVisible = sameStyleAlreadyReady && vectorMapContainer?.classList.contains("is-visible");
  if (!resource && !hasLiveOnlineVector && navigator.onLine === false) {
    vectorLoadFailed(load, "map.vectorBaseError");
    return;
  }
  // A local archive may only cover a small region or start at high zoom.
  // Keep listening for the first tile even if the user enters it much later.
  if (!resource && !alreadyVisible) {
    load.timer = setTimeout(() => vectorLoadFailed(load, "map.vectorBaseError"), 18000);
  }
  try {
    if (sameStyleAlreadyReady) {
      ensureVectorMapResizeObserver();
      load.checkCachedView = !alreadyVisible;
      applyVectorTerrainStyle();
      resizeAndSyncVectorMap();
      if (alreadyVisible && vectorHasTiles) {
        revealVectorMap();
      } else {
        vectorMap.triggerRepaint();
      }
      return;
    }
    const archive = resource?.storage_layout === "pmtiles_v1" ? offlinePmtilesUrl(resource) : null;
    const [names, onlineStyle] = await Promise.all([
      loadVectorRuntime(resource, archive),
      resource ? null : loadOnlineStyle(VECTOR_MAP_STYLE, () =>
        currentMapSourceMode() === "online" && VECTOR_BASE_MAP_TYPES.has(state.baseMap)),
    ]);
    if (load !== pendingVectorLoad || !isVectorBaseMap()) return;
    const style = resource
      ? buildOfflineVectorStyle(resource, names)
      : (typeof buildOnlineVectorStyle === "function"
        ? buildOnlineVectorStyle(onlineStyle, state.baseMap, { darkMode })
        : onlineStyle);
    if (names && !style.layers.some(layer => layer.source)) {
      vectorLoadFailed(load, "map.noCompatibleLayers");
      return;
    }
    displayVectorStyle(style);
  } catch (error) {
    if (load === pendingVectorLoad) console.warn("Vector map startup failed", error.message);
    vectorLoadFailed(load, resource ? "map.pmtilesRuntimeError" : "map.vectorBaseError");
  }
}

function displayVectorStyle(style) {
  const container = ensureVectorMapContainer();
  ensureVectorMapResizeObserver();
  const nextStyle = currentVectorStyleKey();
  const changed = vectorMapStyleMode !== nextStyle;
  const previousStyle = vectorMap ? vectorMap.getStyle?.() : null;
  const canDiffInPlace = Boolean(
    vectorMap
    && changed
    && state.baseMap !== "offline"
    && !String(vectorMapStyleMode || "").startsWith("offline:")
    && vectorStylesShareBaseSource(previousStyle, style)
    && hasLoadedBaseVectorTiles(vectorMap)
  );
  pendingVectorLoad.checkCachedView = !changed && !container.classList.contains("is-visible");
  if (changed) {
    vectorMapStyleReady = false;
    if (!canDiffInPlace) {
      vectorHasTiles = false;
    }
    vectorMapStyleMode = nextStyle;
  }
  if (!vectorMap) {
    const view = vectorView(map);
    vectorMap = new window.maplibregl.Map({
      container,
      style,
      center: view.center,
      zoom: view.zoom,
      // The outer map owns min/max zoom. In particular, do not auto-fit one
      // world to the padded GL canvas on tall phones or at the date line.
      minZoom: -1,
      transformConstrain: (center, zoom) => ({ center, zoom }),
      attributionControl: false,
      antialias: false,
      preserveDrawingBuffer: false,
      fadeDuration: 0,
      interactive: false,
      pitchWithRotate: false,
      refreshExpiredTiles: false,
      cancelPendingTileRequestsWhileZooming: true,
      maxTileCacheSize: window.devicePixelRatio > 1 ? 192 : 384,
      trackResize: false,
    });
    vectorCameraSync = connectVectorCamera(map, vectorMap, container);
    vectorMap.on("style.load", markVectorStyleReady);
    vectorMap.on("sourcedata", (event) => {
      if (event.source?.type !== "vector" || event.sourceId === "terrain-contours") return;
      const loadedTileEvent = Boolean(event.tile && event.tile.state === "loaded");
      if (loadedTileEvent || (event.isSourceLoaded && hasLoadedBaseVectorTiles(vectorMap))) {
        vectorHasTiles = true;
        if (pendingVectorLoad) pendingVectorLoad.waitForTile = false;
      }
    });
    vectorMap.on("render", revealVectorMap);
    vectorMap.on("webglcontextlost", handleVectorWebGLContextLost);
    vectorMap.on("webglcontextrestored", handleVectorWebGLContextRestored);
    vectorMap.on("error", (event) => {
      if (!pendingVectorLoad || !isVectorBaseMap() || currentVectorStyleKey() !== vectorMapStyleMode) return;
      if (!vectorMapStyleReady) vectorLoadFailed(pendingVectorLoad, "map.vectorBaseError");
      else console.warn("Vector tile unavailable", event.error);
    });
  } else {
    if (changed) {
      if (canDiffInPlace) {
        vectorMap.setStyle(style, { diff: true });
        if (vectorMap.style?._loaded || vectorMap.isStyleLoaded?.()) {
          vectorHasTiles = hasLoadedBaseVectorTiles(vectorMap);
          markVectorStyleReady();
          revealVectorMap();
        }
      } else {
        // Keep a usable surface behind GL until the replacement style has genuine loaded tiles.
        if (state.baseMap !== "offline" && !map.hasLayer(baseLayers.terrain)) {
          if (baseLayers.terrain?._plannerLayerSignature !== onlineMapTileLayerSignature()) {
            refreshOnlineBaseLayer();
          }
          setRasterBaseLayer("terrain");
        }
        container.classList.remove("is-visible");
        vectorMap.setStyle(style, { diff: false });
      }
    }
    resizeAndSyncVectorMap();
    vectorMap.triggerRepaint();
  }
}

/**
 * 功能：隐藏 `hideVectorMap` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function hideVectorMap() {
  cancelPendingVectorRasterRemoval();
  clearVectorWebGLContextLostTimer();
  clearTimeout(pendingVectorLoad?.timer);
  pendingVectorLoad = null;
  if (map.options.maxZoom !== undefined) map.setMaxZoom(undefined);
  const wasOfflineVectorStyle = vectorMapStyleMode.startsWith("offline:");
  if (vectorMap && (!vectorHasTiles || !vectorMapStyleReady || wasOfflineVectorStyle || currentMapSourceMode() === "offline")) {
    vectorMapStyleMode = "";
    vectorMapStyleReady = false;
    vectorHasTiles = false;
    // Keep a valid projection for a repaint already queued by MapLibre,
    // while detaching the old online/offline sources and cancelling their tile jobs.
    vectorMap.setStyle({ version: 8, sources: {}, layers: [] }, { diff: false });
  }
  vectorMap?.stop();
  vectorMapResizeObserver?.disconnect();
  vectorMapResizeObserver = null;
  if (vectorMapContainer) {
    vectorMapContainer.classList.remove("is-visible");
    vectorMapContainer.style.transform = "";
  }
  scheduleVectorIdleDestroy();
}

/**
 * 功能：显示指定栅格底图并移除其它栅格底图。
 * 输入：type 为 `terrain` 或 `offline`。
 * 输出：无返回值；更新 Leaflet 底图图层。
 */
function setRasterBaseLayer(type) {
  // With no installed package there is no tile layer to bound the camera.
  // Keep the same limit as the vector and online maps for local overlays.
  if (!type && map.options.maxZoom === undefined) map.setMaxZoom(20);
  Object.entries(baseLayers).forEach(([layerType, layer]) => {
    const shouldShow = layerType === type;
    const isShown = map.hasLayer(layer);
    if (shouldShow && !isShown) {
      if (layerType === "offline") {
        configureOfflineRasterLayer();
      }
      layer.addTo(map);
    } else if (!shouldShow && isShown) {
      map.removeLayer(layer);
    }
  });
  if (type !== "terrain") {
    clearOnlineBaseLayerSwap({ removePrevious: true });
  }
}

/**
 * 功能：刷新离线底图瓦片 URL，避免切换资源后浏览器复用旧图块。
 * 输入：无。
 * 输出：无返回值；更新离线图层 URL 并重绘。
 */
function refreshOfflineBaseLayer() {
  // Only the offline style key includes this version. Don't invalidate a
  // loading online style when the initial offline catalogue arrives.
  state.offlineMapTileVersion = Date.now();
  configureOfflineRasterLayer();
  baseLayers.offline.setUrl(apiResourceUrl(`/api/offline-maps/tile/${versionPathSegment(state.offlineMapTileVersion)}/{z}/{x}/{y}.png`));
  if (map.hasLayer(baseLayers.offline)) {
    map._updateZoomLevels?.();
  }
}

/**
 * 功能：刷新在线底图瓦片 URL，应用当前在线 provider 和缓存版本。
 * 输入：bumpVersion 表示是否强制更新 cache-busting 版本。
 * 输出：无返回值；仅影响在线底图层。
 */
function refreshOnlineBaseLayer({ bumpVersion = false } = {}) {
  if (bumpVersion) {
    state.mapCacheTileVersion = Date.now();
  }
  const nextSignature = onlineMapTileLayerSignature();
  const shouldRebuildLayer = baseLayers.terrain?._plannerLayerSignature !== nextSignature || bumpVersion;
  const wasShown = Boolean(baseLayers.terrain && map.hasLayer(baseLayers.terrain));
  if (shouldRebuildLayer) {
    const previousLayer = baseLayers.terrain;
    const nextLayer = createOnlineBaseLayer();
    baseLayers.terrain = nextLayer;
    if (wasShown) {
      nextLayer.addTo(map);
      warmSwapOnlineBaseLayer(nextLayer, previousLayer);
    }
    return;
  }
  Object.assign(baseLayers.terrain.options, onlineMapTileLayerOptions());
  const nextUrl = onlineMapTileUrl();
  if (baseLayers.terrain._url !== nextUrl) {
    baseLayers.terrain.setUrl(nextUrl);
  }
}

function signedLevel(level) {
  return level > 0 ? `+${level}` : String(level);
}

function installLevelOptions(group, levels, onChange) {
  group.innerHTML = Array.from(levels, level => `
    <label>
      <input type="radio" name="${group.id}" value="${level}" />
      <span>${signedLevel(level)}</span>
    </label>
  `).join("");
  group.addEventListener("change", event => onChange(Number(event.target.value)));
}

function syncLevelOptions(group, value) {
  for (const radio of group.querySelectorAll("input")) {
    radio.checked = Number(radio.value) === value;
    if (radio.value === "0") radio.setAttribute("aria-label", `0 (${t("map.zoomOffsetDefault")})`);
  }
}

function uiZoomPercentage(value = state.uiZoomLevel) {
  return Math.round(uiZoomRuntime.factorForLevel(value) * 100);
}

function updateUIZoomControl() {
  syncLevelOptions(elements.uiZoomInput, state.uiZoomLevel);
  elements.uiZoomValue.textContent = t("settings.uiZoomValue", {
    level: signedLevel(state.uiZoomLevel),
    percent: uiZoomPercentage(),
  });
}

function effectiveUIZoomScale() {
  const inlineValue = Number.parseFloat(
    document.documentElement.style.getPropertyValue("--ui-zoom-scale"),
  );
  return Number.isFinite(inlineValue) && inlineValue > 0 ? inlineValue : 1;
}

function syncMobileVisualHeightForUIZoom() {
  const root = document.documentElement;
  if (document.body.dataset.mobileKeyboard === "open" && state.mobileVisualHeight > 0) {
    root.style.setProperty(
      "--mobile-visual-height",
      `${(state.mobileVisualHeight / effectiveUIZoomScale()).toFixed(2)}px`,
    );
  }
}

function scheduleUIZoomLayoutRefresh() {
  if (state.uiZoomLayoutFrame) {
    window.cancelAnimationFrame(state.uiZoomLayoutFrame);
  }
  state.uiZoomLayoutFrame = window.requestAnimationFrame(() => {
    state.uiZoomLayoutFrame = 0;
    invalidateMapSizeWithoutDrift({ animate: false, pan: false });
    scheduleVectorMapResizeSync();
    scheduleFR24ProfileChartResize();
    scheduleCalculateRender();
  });
}

function applyUIZoomLevel(value, {
  persist = true,
  announce = true,
  refreshLayout = true,
} = {}) {
  const normalized = uiZoomRuntime.normalizeLevel(value);
  state.uiZoomLevel = normalized;
  uiZoomRuntime.apply(normalized, { persist });
  invalidateRouteLabelMetrics();
  syncMobileVisualHeightForUIZoom();
  updateUIZoomControl();
  if (refreshLayout) {
    scheduleUIZoomLayoutRefresh();
  }
  if (announce) {
    setStatus(t("settings.uiZoomChanged", {
      level: signedLevel(normalized),
      percent: uiZoomPercentage(normalized),
    }));
  }
}

function updateMapTileZoomOffsetControl() {
  const offset = state.mapTileZoomOffset;
  syncLevelOptions(elements.mapTileZoomOffsetInput, offset);
  elements.mapTileZoomOffsetValue.textContent = t("map.zoomOffsetValue", {
    value: offset === 0 ? `0 (${t("map.zoomOffsetDefault")})` : signedLevel(offset),
  });
}

function applyMapTileZoomOffset(value, { persist = true, announce = true } = {}) {
  const normalized = normalizeMapTileZoomOffset(value);
  if (normalized === state.mapTileZoomOffset) {
    updateMapTileZoomOffsetControl();
    return;
  }
  state.mapTileZoomOffset = normalized;
  if (persist) {
    writeLocalStorageValue("navplannerMapTileZoomOffset", String(normalized));
  }
  updateMapTileZoomOffsetControl();
  refreshOnlineBaseLayer({ bumpVersion: true });
  if (announce) {
    setStatus(t("map.zoomOffsetChanged", { value: signedLevel(normalized) }));
  }
}

/**
 * 功能：同步地图类型菜单按钮的选中状态。
 * 输入：无。
 * 输出：无返回值；更新按钮 class 与 aria-pressed。
 */
function updateMapTypeOptionState() {
  document.querySelectorAll(".map-type-option").forEach((button) => {
    const active = button.dataset.mapType === state.baseMap;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  elements.mapSourceChoiceButtons.forEach((button) => {
    const active = button.dataset.mapSourceChoice === currentMapSourceMode();
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
  elements.onlineMapProviderButtons.forEach((button) => {
    const active = button.dataset.onlineMapProvider === state.onlineMapProvider;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
  elements.onlineMapSettingsPanel?.classList.toggle("hidden", currentMapSourceMode() !== "online");
  elements.offlineMapSettingsPanel?.classList.toggle("hidden", currentMapSourceMode() !== "offline");
  elements.mapTileZoomOffsetInput.closest(".level-control").classList.toggle("hidden", onlineBaseType() !== "terrain");
}

function updateMapTypeOptionLabels() {
  document.querySelectorAll(".map-type-toggle").forEach((button) => {
    button.setAttribute("aria-label", t("map.typeAria"));
    button.title = t("map.typeTitle");
  });
  document.querySelectorAll(".map-type-option").forEach((button) => {
    const config = BASE_MAPS[button.dataset.mapType];
    if (!config) {
      return;
    }
    button.innerHTML = `
      <span>${escapeHtml(t(config.labelKey))}</span>
      <small>${escapeHtml(t(config.titleKey))}</small>
    `;
  });
  elements.mapSourceChoiceButtons.forEach((button) => {
    const isOffline = button.dataset.mapSourceChoice === "offline";
    button.innerHTML = `
      <span>${escapeHtml(t(isOffline ? "map.source.offline" : "map.source.online"))}</span>
      <small>${escapeHtml(t(isOffline ? "map.source.offlineHint" : "map.source.onlineHint"))}</small>
    `;
  });
  elements.onlineMapProviderButtons.forEach((button) => {
    const config = currentOnlineMapProviderConfig(button.dataset.onlineMapProvider);
    if (!config) {
      return;
    }
    button.innerHTML = `
      <span>${escapeHtml(t(config.labelKey))}</span>
      <small>${escapeHtml(t(config.titleKey))}</small>
    `;
  });
}

/**
 * 功能：兼容无 attributionControl 的地图实例，彻底隐藏底图版权水印时避免调用报错。
 * 输入：text 为版权文本。
 * 输出：无返回值；存在控件时才更新 Leaflet 版权列表。
 */
function addMapAttribution(text) {
  map.attributionControl?.addAttribution?.(text);
}

/**
 * 功能：兼容无 attributionControl 的地图实例，移除底图版权文本。
 * 输入：text 为版权文本。
 * 输出：无返回值；存在控件时才更新 Leaflet 版权列表。
 */
function removeMapAttribution(text) {
  map.attributionControl?.removeAttribution?.(text);
}

function setActiveMapAttribution(text) {
  if (activeMapAttributionText && activeMapAttributionText !== text) {
    removeMapAttribution(activeMapAttributionText);
    activeMapAttributionText = "";
  }
  if (text && activeMapAttributionText !== text) {
    addMapAttribution(text);
    activeMapAttributionText = text;
  }
}

function clearActiveMapAttribution() {
  if (activeMapAttributionText) {
    removeMapAttribution(activeMapAttributionText);
    activeMapAttributionText = "";
  }
}

function refreshActiveMapAttributionLanguage() {
  if (!isVectorBaseMap()) {
    clearActiveMapAttribution();
    return;
  }
  setActiveMapAttribution(state.baseMap === "offline" ? offlineVectorAttributionText() : vectorAttributionText());
}

/**
 * 功能：离线资源不可用时，保留用户明确选择的离线模式并提示如何恢复。
 * 输入：openManager 表示是否自动打开离线资源管理器。
 * 输出：无返回值；更新底图、控件和状态栏。
 */
function handleOfflineTerrainUnavailable({ openManager = false, preserveSettingsMode = false, messageKey = "offline.unavailable" } = {}) {
  // Settings switches mode before setBaseMap checks the catalogue. The
  // previously mounted layer can still be an online raster or vector here.
  if (preserveSettingsMode || state.baseMap === "offline") {
    if (preserveSettingsMode) {
      // Stay strictly offline when the user selected Offline mode; never
      // silently mount online ArcGIS tiles while Settings still says Offline.
      state.baseMap = "offline";
      map.getContainer().dataset.baseMap = "offline";
      hideVectorMap();
      clearActiveMapAttribution();
      setRasterBaseLayer("");
      syncMapThemeAttributes();
      updateMapTypeOptionState();
      invalidateMapSizeWithoutDrift({ animate: false, pan: false });
      invalidateNavLayout();
    } else {
      state.baseMap = "terrain";
      if (VECTOR_BASE_MAP_TYPES.has(state.onlineMapProvider)) {
        state.onlineMapProvider = "arcgis";
      }
      map.getContainer().dataset.baseMap = "terrain";
      setMapSourceMode("online");
      hideVectorMap();
      clearActiveMapAttribution();
      setRasterBaseLayer("terrain");
      updateMapTypeOptionState();
      invalidateMapSizeWithoutDrift({ animate: false, pan: false });
      invalidateNavLayout();
    }
  }
  refreshMapTrackTheme();
  if (preserveSettingsMode && !openManager) messageKey = "offline.noBaseMap";
  setStatus(t(messageKey), true, "warning", { toast: Boolean(preserveSettingsMode) });
  if (openManager) {
    state.offlineMapManagerTab = "manage";
    openOfflineMapManager();
  }
}

/**
 * 功能：原生暗色地图启用且进入夜间主题时，保证当前底图来自支持原生暗色瓦片的在线来源。
 * 输入：persist 表示自动切换是否写入用户设置；preserveOffline 表示系统自动入夜时保留离线模式。
 * 输出：是否发生了 provider、在线/离线模式或底图类型切换。
 */
function ensureNativeDarkMapSelection({ persist = true, preserveOffline = false } = {}) {
  if (!nativeDarkMapRequested() || logOfflinePrevious) {
    syncMapThemeAttributes();
    return false;
  }
  if (currentMapSourceMode() === "offline" && state.baseMap === "offline" && activeOfflineResource()?.kind !== "raster") {
    syncMapThemeAttributes();
    updateMapTypeOptionState();
    return false;
  }
  if (preserveOffline && (currentMapSourceMode() === "offline" || state.baseMap === "offline")) {
    syncMapThemeAttributes();
    updateMapTypeOptionState();
    return false;
  }
  if (currentMapSourceMode() === "online" && VECTOR_BASE_MAP_TYPES.has(state.onlineMapProvider)) {
    syncMapThemeAttributes();
    updateMapTypeOptionState();
    return false;
  }

  let switched = false;
  const selectedProvider = currentOnlineMapProviderConfig();
  if (!selectedProvider.nativeDark) {
    state.onlineMapProvider = "arcgis";
    if (persist) {
      writeLocalStorageValue("navplannerOnlineMapProvider", state.onlineMapProvider);
    }
    switched = true;
  }

  if (currentMapSourceMode() !== "online" || state.baseMap !== "terrain") {
    state.baseMap = "terrain";
    setMapSourceMode("online", { persist });
    map.getContainer().dataset.baseMap = "terrain";
    hideVectorMap();
    clearActiveMapAttribution();
    // 先把离线态的在线栅格层重建为暗色图源再挂载，避免白日矢量切夜间先拉一屏亮色瓦片。
    if (baseLayers.terrain?._plannerLayerSignature !== onlineMapTileLayerSignature()) {
      refreshOnlineBaseLayer();
    }
    setRasterBaseLayer("terrain");
    map.invalidateSize({ pan: false });
    invalidateNavLayout();
    switched = true;
  }

  syncMapThemeAttributes();
  updateMapTypeOptionState();
  return switched;
}

/**
 * 功能：设置 `setBaseMap` 对应的业务逻辑。
 * 输入：type。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function setBaseMap(type, { preserveSettingsMode = false, openManagerWhenUnavailable = true, persist = true } = {}) {
  if (logOfflinePrevious) {
    if (type !== "offline") return false;
    preserveSettingsMode = true;
    openManagerWhenUnavailable = false;
    persist = false;
  }
  if (!BASE_MAPS[type]) {
    return false;
  }
  if (type === "offline" && state.offlineMapStatus && !hasActiveOfflineDisplayResource(state.offlineMapStatus)) {
    const noInstalledOfflineMaps = !hasOfflineResources(state.offlineMapStatus);
    handleOfflineTerrainUnavailable({
      openManager: openManagerWhenUnavailable && noInstalledOfflineMaps,
      preserveSettingsMode,
      messageKey: noInstalledOfflineMaps ? "offline.notInstalledPrompt" : "offline.unavailable",
    });
    return false;
  }
  const candidateProvider = VECTOR_BASE_MAP_TYPES.has(type) ? type : state.onlineMapProvider;
  if (!logOfflinePrevious && nativeDarkMapRequested() && (type !== "offline" || state.offlineMapStatus)
      && !supportsNativeDarkBaseMap(type, candidateProvider)) {
    const previousSignature = onlineMapTileLayerSignature();
    ensureNativeDarkMapSelection({ persist });
    if (previousSignature !== onlineMapTileLayerSignature()
        || baseLayers.terrain?._plannerLayerSignature !== onlineMapTileLayerSignature()) {
      refreshOnlineBaseLayer();
    }
    setStatus(t("map.nativeDarkAutoSwitch"));
    return true;
  }
  if (VECTOR_BASE_MAP_TYPES.has(type) && state.onlineMapProvider !== type) {
    state.onlineMapProvider = type;
    if (persist) {
      writeLocalStorageValue("navplannerOnlineMapProvider", type);
    }
  } else if (type === "terrain" && VECTOR_BASE_MAP_TYPES.has(state.onlineMapProvider)) {
    state.onlineMapProvider = "arcgis";
    if (persist) {
      writeLocalStorageValue("navplannerOnlineMapProvider", "arcgis");
    }
  }
  if (state.baseMap === type && type !== "offline" && (!isVectorBaseMap(type) || vectorMapStyleMode === currentVectorStyleKey())) {
    setMapSourceMode(mapSourceModeForBaseMap(type), { persist });
    syncMapThemeAttributes();
    updateMapTypeOptionState();
    return true;
  }
  state.offlineSelectionRequested = type === "offline";
  state.baseMap = type;
  setMapSourceMode(mapSourceModeForBaseMap(type), { persist });
  map.getContainer().dataset.baseMap = type;
  if (isVectorBaseMap(type)) {
    if (type === "offline") {
      if (VECTOR_BASE_MAP_TYPES.has(String(vectorMapStyleMode || "").split(":")[0])) hideVectorMap();
      setRasterBaseLayer("");
      setActiveMapAttribution(offlineVectorAttributionText());
    } else {
      setActiveMapAttribution(vectorAttributionText());
    }
    showVectorMap();
  } else {
    hideVectorMap();
    clearActiveMapAttribution();
    if (type === "terrain" && baseLayers.terrain?._plannerLayerSignature !== onlineMapTileLayerSignature()) {
      refreshOnlineBaseLayer();
    }
    setRasterBaseLayer(type === "offline" ? "offline" : "terrain");
    if (type === "offline" && !state.offlineMapStatus) {
      refreshOfflineMapStatus().catch(setErrorStatus);
    }
  }
  syncMapThemeAttributes();
  updateMapTypeOptionState();
  refreshMapTrackTheme();
  map.invalidateSize({ pan: false });
  invalidateNavLayout();
  return true;
}

function refreshMapTrackTheme() {
  if (state.fr24TrackPayload) drawTrackGeometry(state.fr24TrackPayload);
  if (state.liveTelemetry?.active) renderTelemetryOverlay();
  flightLog?.refreshTheme?.();
}

function applyMapSourceChoice(mode) {
  if (logOfflinePrevious) return showGlobalToast(t("log.offlineActive"), "warning");
  const normalized = normalizeMapSourceMode(mode);
  setMapSourceMode(normalized);
  updateMapTypeOptionState();
  const didSwitch = setBaseMap(
    normalized === "offline" ? "offline" : onlineBaseType(),
    { preserveSettingsMode: normalized === "offline" },
  );
  updateMapTypeOptionState();
  if (didSwitch && currentMapSourceMode() === normalized) {
    setStatus(t("map.sourceChanged", {
      mode: t(normalized === "offline" ? "map.source.offline" : "map.source.online"),
    }));
  }
}

function applyOnlineMapProvider(provider) {
  if (logOfflinePrevious) return showGlobalToast(t("log.offlineActive"), "warning");
  const normalized = normalizeOnlineMapProvider(provider);
  if (state.onlineMapProvider === normalized && currentMapSourceMode() === "online" && state.baseMap === onlineBaseType()) {
    // An explicit click can accept a temporary fallback as the user's choice.
    writeLocalStorageValue("navplannerOnlineMapProvider", normalized);
    return;
  }
  state.onlineMapProvider = normalized;
  const switchedForNativeDark = nativeDarkMapRequested()
    && !currentOnlineMapProviderConfig(normalized).nativeDark;
  if (switchedForNativeDark) {
    state.onlineMapProvider = "arcgis";
  }
  syncMapThemeAttributes();
  writeLocalStorageValue("navplannerOnlineMapProvider", state.onlineMapProvider);
  if (onlineBaseType() === "terrain") refreshOnlineBaseLayer();
  setBaseMap(onlineBaseType());
  updateMapTypeOptionState();
  setStatus(switchedForNativeDark
    ? t("map.nativeDarkAutoSwitch")
    : t("map.providerChanged", { provider: t(currentOnlineMapProviderConfig().labelKey) }));
}

function mapOverlayIconMarkup(icon) {
  switch (icon) {
    case "base":
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4.2 7.2 12 3.8l7.8 3.4-7.8 3.5-7.8-3.5Z" />
          <path d="M5.3 12.1 12 15l6.7-2.9" />
          <path d="M5.3 16.7 12 19.6l6.7-2.9" />
        </svg>
      `;
    case "route":
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path class="overlay-icon-route" d="M4.5 17.5 C8 8.2 13 15.8 19.5 6.5" />
          <circle cx="4.5" cy="17.5" r="1.8" />
          <circle cx="19.5" cy="6.5" r="1.8" />
        </svg>
      `;
    case "manualRoute":
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path class="overlay-icon-manual" d="M5 16.7 8.9 9.7l4.2 4.7L19 7.4" />
          <circle cx="5" cy="16.7" r="1.5" />
          <circle cx="19" cy="7.4" r="1.5" />
        </svg>
      `;
    case "procedure":
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path class="overlay-icon-sid" d="M4.5 7.3 H12.4" />
          <path class="overlay-icon-star" d="M4.5 12 H18.5" />
          <path class="overlay-icon-approach" d="M4.5 16.7 H14.7" />
        </svg>
      `;
    case "fr24":
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path class="overlay-icon-fr24" d="M4.3 15.8 C8 7.8 12.2 18.2 19.7 7.2" />
          <path class="overlay-icon-fr24-dash" d="M4.3 18.6 H19.7" />
        </svg>
      `;
    case "terminal":
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 4.6 16.4 12 12 19.4 7.6 12 12 4.6Z" />
          <circle cx="12" cy="12" r="2.1" />
        </svg>
      `;
    case "points":
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 4.4 17.8 8.1v7.8L12 19.6l-5.8-3.7V8.1L12 4.4Z" />
          <circle cx="12" cy="12" r="2.4" />
        </svg>
      `;
    default:
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="7" />
        </svg>
      `;
  }
}

function setLayerGroupVisible(layerGroup, visible) {
  if (!layerGroup) {
    return;
  }
  const isShown = map.hasLayer(layerGroup);
  if (visible && !isShown) {
    layerGroup.addTo(map);
  } else if (!visible && isShown) {
    map.removeLayer(layerGroup);
  }
}

function isMapOverlayVisible(key) {
  if (logOverlayOverrides && Object.hasOwn(logOverlayOverrides, key)) return logOverlayOverrides[key];
  return state.mapOverlayVisibility[key] !== false;
}

function updateMapOverlayControlState() {
  document.querySelectorAll(".map-overlay-toggle[data-map-overlay]").forEach((button) => {
    const visible = isMapOverlayVisible(button.dataset.mapOverlay);
    button.classList.toggle("is-hidden", !visible);
    button.setAttribute("aria-pressed", String(visible));
  });
  updateEtopsControlUi();
}

function updateMapOverlayControlLabels() {
  document.querySelectorAll(".map-overlay-toggle[data-map-overlay]").forEach((button) => {
    const config = MAP_OVERLAY_CONTROLS.find((item) => item.key === button.dataset.mapOverlay);
    if (!config) {
      return;
    }
    const label = t(config.labelKey);
    button.title = label;
    button.setAttribute("aria-label", label);
  });
  updateEtopsControlUi();
  updateOverlayDensityControls();
}

function applyOverlayDensity(level, { persist = true } = {}) {
  if (!MAP_OVERLAY_DENSITIES.includes(level) || level === state.mapOverlayDensity) return;
  state.mapOverlayDensity = level;
  if (persist) writeLocalStorageValue("navplannerMapOverlayDensity", String(level));
  updateOverlayDensityControls();
  invalidateNavLayout();
}

function updateOverlayDensityControls() {
  const level = state.mapOverlayDensity;
  syncLevelOptions(elements.settingsOverlayDensity, level);
  syncLevelOptions(mapOverlayControlContainer.querySelector("#mapOverlayDensity"), level);
  const toggle = mapOverlayControlContainer.querySelector("#overlayDensityToggle");
  const value = level === 0 ? `0 (${t("map.zoomOffsetDefault")})` : signedLevel(level);
  toggle.title = `${t("map.overlay.density")}: ${value}`;
  toggle.setAttribute("aria-label", toggle.title);
  toggle.dataset.level = level === 0 ? "" : signedLevel(level);
}

function setOverlayDensityOpen(open) {
  const toggle = mapOverlayControlContainer.querySelector("#overlayDensityToggle");
  const panel = mapOverlayControlContainer.querySelector("#overlayDensityPopover");
  panel.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
}

function applyMapOverlayVisibility() {
  map.getContainer().dataset.overlayBaseMap = isMapOverlayVisible("baseMap") ? "visible" : "hidden";
  setLayerGroupVisible(autoRouteLayerGroup, isMapOverlayVisible("route"));
  const navVisibilityChanged = navigation.setVisibility(state.mapOverlayVisibility);
  if (navVisibilityChanged && state.appInitialized) {
    // Hide immediately, then let the remaining groups use the freed space.
    invalidateNavLayout();
  }
  setLayerGroupVisible(manualRouteLayerGroup, isMapOverlayVisible("manualRoute"));
  Object.values(procedureLayerGroups).forEach((group) => {
    setLayerGroupVisible(group, isMapOverlayVisible("procedures"));
  });
  setLayerGroupVisible(manualProcedurePreviewLayerGroup, isMapOverlayVisible("procedures"));
  setLayerGroupVisible(procedureOverviewLayerGroup, isMapOverlayVisible("procedures"));
  setLayerGroupVisible(fr24TrackLayerGroup, isMapOverlayVisible("fr24"));
  setLayerGroupVisible(fr24CursorLayerGroup, isMapOverlayVisible("fr24"));
  setLayerGroupVisible(etopsLayerGroup, state.etopsMinutes > 0 && !logOverlayOverrides);
  setLayerGroupVisible(alternateLegLayerGroup, isMapOverlayVisible(normalizeRouteLayerKind(state.currentRouteLayerKind)));
  setLayerGroupVisible(telemetryLayerGroup, Boolean(state.liveTelemetry?.active));
  if (visibleProfileTrack !== (shouldShowFR24ProfilePanel() ? state.fr24TrackPayload : null)) updateFR24ProfilePanel();
  setLayerGroupVisible(markerLayerGroup, !logOverlayOverrides);
  setLayerGroupVisible(
    labelLayerGroup,
    isMapOverlayVisible(normalizeRouteLayerKind(state.currentRouteLayerKind)),
  );
  setLayerGroupVisible(selectionHighlightLayerGroup, !logOverlayOverrides);
  updateMapOverlayControlState();
}

function toggleMapOverlay(key) {
  if (!Object.prototype.hasOwnProperty.call(state.mapOverlayVisibility, key)) {
    return;
  }
  if (logOverlayOverrides && Object.hasOwn(logOverlayOverrides, key)) {
    logOverlayOverrides[key] = !logOverlayOverrides[key];
  } else {
    state.mapOverlayVisibility[key] = !isMapOverlayVisible(key);
  }
  applyMapOverlayVisibility();
  const toggledPlan = state.currentRoutePayload && key === normalizeRouteLayerKind(state.currentRouteLayerKind);
  if (toggledPlan || (state.procedureOverview && key === "procedures")) {
    // Leaflet recreates the marker children when re-adding their group.
    scheduleRouteLabelRender();
    if (key !== "route") invalidateNavLayout();
  }
}

function etopsIconMarkup() {
  return `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.2" stroke-dasharray="3 2.5" />
      <circle cx="12" cy="12" r="4.1" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
    </svg>
  `;
}

function geodesicDestinationPoint(latDeg, lonDeg, bearingDeg, distanceNm) {
  const earthRadiusNm = 3440.065;
  const angularDistance = distanceNm / earthRadiusNm;
  const lat1 = (latDeg * Math.PI) / 180;
  const lon1 = (lonDeg * Math.PI) / 180;
  const bearing = (bearingDeg * Math.PI) / 180;
  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAd = Math.sin(angularDistance);
  const cosAd = Math.cos(angularDistance);
  const sinLat2 = sinLat1 * cosAd + cosLat1 * sinAd * Math.cos(bearing);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const lon2 = lon1 + Math.atan2(
    Math.sin(bearing) * sinAd * cosLat1,
    cosAd - sinLat1 * Math.sin(lat2),
  );
  return {
    lat: (lat2 * 180) / Math.PI,
    lon: (lon2 * 180) / Math.PI,
  };
}

function buildGreatCircleRingLatLngs(centerLat, centerLon, radiusNm, steps = 72) {
  const ring = [];
  let prevLon = centerLon;
  for (let index = 0; index <= steps; index += 1) {
    const bearing = (index * 360) / steps;
    const dest = geodesicDestinationPoint(centerLat, centerLon, bearing, radiusNm);
    const unwrappedLon = unwrapLongitudeNear(dest.lon, prevLon);
    prevLon = unwrappedLon;
    ring.push([dest.lat, unwrappedLon]);
  }
  return ring;
}

function renderEtopsCircles() {
  etopsLayerGroup.clearLayers();
  const minutes = Number(state.etopsMinutes) || 0;
  const radiusNm = ETOPS_DISTANCES_NM[minutes] || 0;
  if (!radiusNm) {
    setLayerGroupVisible(etopsLayerGroup, false);
    return;
  }
  const seen = new Set();
  const centers = [
    { airport: state.departureAirport, role: "departure" },
    { airport: state.arrivalAirport, role: "arrival" },
    { airport: state.alternateAirport, role: "alternate" },
  ].filter(({ airport }) => {
    const ident = String(airport?.airport_identifier || "").toUpperCase();
    const lat = Number(airport?.airport_ref_latitude);
    const lon = Number(airport?.airport_ref_longitude);
    if (!ident || seen.has(ident) || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      return false;
    }
    seen.add(ident);
    return true;
  });

  if (!centers.length) {
    setLayerGroupVisible(etopsLayerGroup, false);
    return;
  }

  const isDay = document.documentElement.dataset.theme === "day";
  const worldOffsets = [-360, 0, 360];
  centers.forEach(({ airport, role }) => {
    const baseRing = buildGreatCircleRingLatLngs(
      Number(airport.airport_ref_latitude),
      Number(airport.airport_ref_longitude),
      radiusNm,
      72,
    );
    const strokeColor = role === "alternate"
      ? (isDay ? "#c27803" : "#f59e0b")
      : (isDay ? "#0284c7" : "#38bdf8");
    worldOffsets.forEach((offset) => {
      const shifted = offset === 0 ? baseRing : baseRing.map(([lat, lon]) => [lat, lon + offset]);
      L.polygon(shifted, {
        pane: "navPane",
        color: strokeColor,
        weight: 1.5,
        opacity: isDay ? 0.72 : 0.68,
        dashArray: "6 6",
        fillColor: strokeColor,
        fillOpacity: isDay ? 0.045 : 0.05,
        interactive: false,
      }).addTo(etopsLayerGroup);
    });
  });
  setLayerGroupVisible(etopsLayerGroup, !logOverlayOverrides);
}

function closeEtopsPopover() {
  if (!state.etopsPopoverOpen) return;
  state.etopsPopoverOpen = false;
  updateEtopsControlUi();
}

function setEtopsMinutes(minutes, { announce = true } = {}) {
  const numeric = Number(minutes) || 0;
  const normalized = Object.prototype.hasOwnProperty.call(ETOPS_DISTANCES_NM, numeric) ? numeric : 0;
  state.etopsMinutes = normalized;
  updateEtopsControlUi();
  renderEtopsCircles();
  if (announce) {
    const msg = normalized > 0
      ? tFallback("map.etops.enabled", { minutes: normalized, nm: ETOPS_DISTANCES_NM[normalized] }, "已开启 ETOPS {minutes} 分钟覆盖圈（≈ {nm} NM）", "ETOPS {minutes} min rings enabled (≈ {nm} NM)")
      : tFallback("map.etops.disabled", {}, "已关闭 ETOPS 覆盖圈", "ETOPS rings disabled");
    setStatus(msg, false, "info", { toast: true });
  }
}

function updateEtopsControlUi() {
  if (!mapOverlayControlContainer) return;
  const toggleBtn = mapOverlayControlContainer.querySelector("#etopsToggleBtn");
  const popover = mapOverlayControlContainer.querySelector("#etopsPopover");
  const active = state.etopsMinutes > 0;
  const label = active
    ? tFallback("map.etops.activeLabel", { minutes: state.etopsMinutes }, "ETOPS 覆盖圈 ({minutes} min)", "ETOPS Rings ({minutes} min)")
    : tFallback("map.etops.label", {}, "ETOPS 覆盖圈", "ETOPS Rings");
  if (toggleBtn) {
    toggleBtn.title = label;
    toggleBtn.setAttribute("aria-label", label);
    toggleBtn.setAttribute("aria-expanded", String(state.etopsPopoverOpen));
    toggleBtn.classList.toggle("is-hidden", !active);
    toggleBtn.classList.toggle("is-active", active);
  }
  if (popover) {
    popover.classList.toggle("hidden", !state.etopsPopoverOpen);
    popover.querySelectorAll("[data-etops-minutes]").forEach((button) => {
      const value = Number(button.dataset.etopsMinutes) || 0;
      const isSelected = value === state.etopsMinutes;
      button.classList.toggle("active", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
      if (value === 0) {
        button.textContent = tFallback("map.etops.off", {}, "关闭", "Off");
      } else {
        button.textContent = `${value}`;
      }
    });
  }
}

function createMapOverlayControl() {
  const control = L.control({ position: "topleft" });
  control.onAdd = () => {
    const container = L.DomUtil.create("div", "leaflet-control map-overlay-control");
    mapOverlayControlContainer = container;
    MAP_OVERLAY_CONTROLS.forEach((config) => {
      const button = L.DomUtil.create("button", `map-overlay-toggle map-overlay-${config.icon}`, container);
      button.type = "button";
      button.dataset.mapOverlay = config.key;
      button.setAttribute("aria-pressed", String(isMapOverlayVisible(config.key)));
      button.innerHTML = mapOverlayIconMarkup(config.icon);
      button.addEventListener("click", () => toggleMapOverlay(config.key));
    });

    const etopsWrap = L.DomUtil.create("div", "map-overlay-etops-wrap", container);
    const etopsToggle = L.DomUtil.create("button", "map-overlay-toggle map-overlay-etops is-hidden", etopsWrap);
    etopsToggle.id = "etopsToggleBtn";
    etopsToggle.type = "button";
    etopsToggle.setAttribute("aria-controls", "etopsPopover");
    etopsToggle.setAttribute("aria-expanded", "false");
    etopsToggle.innerHTML = etopsIconMarkup();
    etopsToggle.addEventListener("click", () => {
      state.etopsPopoverOpen = !state.etopsPopoverOpen;
      updateEtopsControlUi();
    });

    const popover = L.DomUtil.create("div", "etops-popover hidden", etopsWrap);
    popover.id = "etopsPopover";
    popover.setAttribute("role", "group");
    popover.innerHTML = `
      <div class="etops-pill-group" role="group" aria-label="ETOPS">
        <button type="button" class="etops-pill active" data-etops-minutes="0" aria-pressed="true">${escapeHtml(tFallback("map.etops.off", {}, "关闭", "Off"))}</button>
        <button type="button" class="etops-pill" data-etops-minutes="60" aria-pressed="false">60</button>
        <button type="button" class="etops-pill" data-etops-minutes="120" aria-pressed="false">120</button>
        <button type="button" class="etops-pill" data-etops-minutes="180" aria-pressed="false">180</button>
      </div>
    `;
    popover.addEventListener("click", (event) => {
      const btn = event.target instanceof Element ? event.target.closest("[data-etops-minutes]") : null;
      if (!btn) return;
      event.stopPropagation();
      setEtopsMinutes(Number(btn.dataset.etopsMinutes) || 0);
      state.etopsPopoverOpen = false;
      updateEtopsControlUi();
    });

    const density = L.DomUtil.create("div", "map-overlay-density-wrap", container);
    density.innerHTML = `
      <button id="overlayDensityToggle" type="button" class="map-overlay-toggle" aria-expanded="false" aria-controls="overlayDensityPopover">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 5h3m5 0h10M3 12h10m5 0h3M3 19h5m5 0h8" />
          <circle cx="8.5" cy="5" r="2.5" /><circle cx="15.5" cy="12" r="2.5" /><circle cx="10.5" cy="19" r="2.5" />
        </svg>
      </button>
      <div id="overlayDensityPopover" hidden>
        <strong id="mapOverlayDensityTitle" data-i18n="map.overlay.density"></strong>
        <div id="mapOverlayDensity" class="level-options" role="radiogroup" aria-labelledby="mapOverlayDensityTitle"></div>
      </div>
    `;
    const densityPanel = density.querySelector("#overlayDensityPopover");
    density.querySelector("#overlayDensityToggle").addEventListener("click", () => {
      setOverlayDensityOpen(densityPanel.hidden);
    });
    installLevelOptions(density.querySelector("#mapOverlayDensity"), MAP_OVERLAY_DENSITIES, applyOverlayDensity);

    updateMapOverlayControlLabels();
    updateMapOverlayControlState();
    L.DomEvent.disableClickPropagation(container);
    L.DomEvent.disableScrollPropagation(container);
    return container;
  };
  return control;
}

function trackHistoryIconMarkup(action) {
  switch (action) {
    case "undo":
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9.2 7.2 4.8 11.6l4.4 4.4" />
          <path d="M5.4 11.6h8.4c3.1 0 5.4 2 5.4 4.9" />
        </svg>
      `;
    case "redo":
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14.8 7.2 19.2 11.6l-4.4 4.4" />
          <path d="M18.6 11.6h-8.4c-3.1 0-5.4 2-5.4 4.9" />
        </svg>
      `;
    case "clear":
      return `
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6.3 7.2h11.4" />
          <path d="M9.2 7.2V5.4h5.6v1.8" />
          <path d="M8 9.7l.7 8.5h6.6l.7-8.5" />
          <path d="M10.7 11.6v4.6" />
          <path d="M13.3 11.6v4.6" />
        </svg>
      `;
    default:
      return "";
  }
}

function updateTrackHistoryControlLabels() {
  document.querySelectorAll("[data-track-history-action]").forEach((button) => {
    const labelKey = button.dataset.trackHistoryLabelKey;
    if (!labelKey) {
      return;
    }
    const label = t(labelKey);
    button.title = label;
    button.setAttribute("aria-label", label);
  });
}

function emptyDrawingSnapshot() {
  return {
    route: null,
    procedures: {
      sid: null,
      star: null,
      approach: null,
    },
    fr24Track: null,
    fr24CurrentDrawnKey: null,
  };
}

function normalizeDrawingSnapshot(snapshot) {
  const empty = emptyDrawingSnapshot();
  if (!snapshot) {
    return empty;
  }
  return {
    route: snapshot.route || null,
    procedures: {
      sid: snapshot.procedures?.sid || null,
      star: snapshot.procedures?.star || null,
      approach: snapshot.procedures?.approach || null,
    },
    fr24Track: snapshot.fr24Track || null,
    fr24CurrentDrawnKey: snapshot.fr24CurrentDrawnKey || null,
  };
}

function cloneRouteDrawingSnapshot() {
  const payload = state.currentRoutePayload;
  if (!payload || !Array.isArray(payload.points) || payload.points.length < 2) {
    return null;
  }
  return {
    payload,
    airports: cloneJSON(state.currentRouteAirports),
    routeLayerKind: normalizeRouteLayerKind(state.currentRouteLayerKind),
    lastRouteWasGenerated: Boolean(state.lastRouteWasGenerated),
    lastGeneratedRouteDisplay: state.lastGeneratedRouteDisplay || "",
    routeInputValue: elements.routeInput?.value || routeStringFromPayload(payload),
  };
}

function cloneProcedureDrawingSnapshot(type) {
  const selected = state.selectedProcedures[type];
  if (!selected) {
    return null;
  }
  const payload = state.selectedProcedurePayloads[type] || state.procedureCache.get(procedureCacheKey(type, selected.airport, selected.procedure, selected.transition));
  if (!payload) {
    return null;
  }
  return {
    selected: cloneJSON(selected),
    payload,
  };
}

function currentDrawingSnapshot() {
  return {
    route: cloneRouteDrawingSnapshot(),
    procedures: {
      sid: cloneProcedureDrawingSnapshot("sid"),
      star: cloneProcedureDrawingSnapshot("star"),
      approach: cloneProcedureDrawingSnapshot("approach"),
    },
    fr24Track: state.fr24TrackPayload,
    fr24CurrentDrawnKey: state.fr24CurrentDrawnKey,
  };
}

function drawingSnapshotHasContent(snapshot) {
  const normalized = normalizeDrawingSnapshot(snapshot);
  return Boolean(
    normalized.route ||
    normalized.procedures.sid ||
    normalized.procedures.star ||
    normalized.procedures.approach ||
    normalized.fr24Track,
  );
}

function hasCurrentDrawingState() {
  return Boolean(
    state.currentRoutePayload
    || state.fr24TrackPayload
    || state.procedureOverview
    || state.manualProcedurePreview
    || Object.values(state.selectedProcedures).some(Boolean),
  );
}

function routeSnapshotsEqual(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.routeInputValue !== b.routeInputValue
      || a.routeLayerKind !== b.routeLayerKind
      || Boolean(a.lastRouteWasGenerated) !== Boolean(b.lastRouteWasGenerated)
      || (a.airports?.departure || "") !== (b.airports?.departure || "")
      || (a.airports?.arrival || "") !== (b.airports?.arrival || "")) {
    return false;
  }
  const pa = a.payload;
  const pb = b.payload;
  if (pa === pb) return true;
  if (!pa || !pb) return false;
  const ptsA = pa.points || [];
  const ptsB = pb.points || [];
  if (ptsA.length !== ptsB.length
      || (pa.route_display || "") !== (pb.route_display || "")
      || (pa.legs?.length || 0) !== (pb.legs?.length || 0)) {
    return false;
  }
  for (let i = 0; i < ptsA.length; i += 1) {
    if (ptsA[i].ident !== ptsB[i].ident
        || Number(ptsA[i].lat) !== Number(ptsB[i].lat)
        || Number(ptsA[i].lon) !== Number(ptsB[i].lon)) {
      return false;
    }
  }
  return true;
}

function fr24TrackSnapshotsEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (Boolean(a.planned) !== Boolean(b.planned)) return false;
  const ptsA = a.track_points || [];
  const ptsB = b.track_points || [];
  if (ptsA.length !== ptsB.length) return false;
  for (let i = 0; i < ptsA.length; i += 1) {
    if (Number(ptsA[i].lat) !== Number(ptsB[i].lat)
        || Number(ptsA[i].lon) !== Number(ptsB[i].lon)
        || (ptsA[i].timestamp ?? null) !== (ptsB[i].timestamp ?? null)) {
      return false;
    }
  }
  return true;
}

function procedureSnapshotsEqual(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (a.selected?.airport || "") === (b.selected?.airport || "")
    && (a.selected?.procedure || "") === (b.selected?.procedure || "")
    && (a.selected?.transition || "") === (b.selected?.transition || "")
    && (a.selected?.source || "") === (b.selected?.source || "")
    && (a.payload?.items?.length || 0) === (b.payload?.items?.length || 0);
}

function drawingSnapshotsEqual(left, right) {
  const a = normalizeDrawingSnapshot(left);
  const b = normalizeDrawingSnapshot(right);
  return routeSnapshotsEqual(a.route, b.route)
    && a.fr24CurrentDrawnKey === b.fr24CurrentDrawnKey
    && fr24TrackSnapshotsEqual(a.fr24Track, b.fr24Track)
    && Object.keys(a.procedures).every((type) => procedureSnapshotsEqual(a.procedures[type], b.procedures[type]));
}

function trimDrawingHistoryStack(stack) {
  while (stack.length > DRAWING_HISTORY_LIMIT) {
    stack.shift();
  }
}

function pushDrawingUndoState() {
  if (state.restoringDrawingSnapshot) {
    return false;
  }
  const snapshot = currentDrawingSnapshot();
  const lastSnapshot = state.drawingUndoStack.at(-1);
  if (state.drawingUndoStack.length && drawingSnapshotsEqual(snapshot, lastSnapshot)) {
    updateTrackHistoryControlState();
    return false;
  }
  // The snapshot shares immutable route and track payloads. Restoring clones
  // only what is needed by the live drawing.
  state.drawingUndoStack.push(snapshot);
  trimDrawingHistoryStack(state.drawingUndoStack);
  state.drawingRedoStack = [];
  updateTrackHistoryControlState();
  return true;
}

function pushDrawingRedoState(snapshot) {
  state.drawingRedoStack.push(snapshot);
  trimDrawingHistoryStack(state.drawingRedoStack);
}

function clearRouteDrawingState() {
  cancelAllPendingPointFocus();
  autoRouteLayerGroup.clearLayers();
  manualRouteLayerGroup.clearLayers();
  markerLayerGroup.clearLayers();
  clearLabels();
  routeLayerGroup = autoRouteLayerGroup;
  state.currentRoutePayload = null;
  flightLog?.planChanged();
  routeExtent = null;
  invalidateNavLayout();
  state.currentRouteAirports = null;
  state.currentRouteLayerKind = "route";
  state.routeViewportIntent = "none";
  state.routeAutoFitLatLngs = [];
  state.routeAutoFitPasses = 0;
  state.routeAutoFitLastSize = [0, 0];
  state.routeAutoFitResizeEventSize = null;
  cancelScheduledRouteAutoFit();
  state.lastRouteWasGenerated = false;
  state.lastGeneratedRouteDisplay = "";
  state.airportMarkers.clear();
  resetAirportSlotMarkerKeys();
  state.airwaySegmentLayers.clear();
  state.airwayLegChips.clear();
  state.hoveredAirwayKey = null;
  renderLegs([]);
  calculatePage.cancelRoute();
  clearMatchRestore();
  state.calculateAltitudeOverrides.clear();
  state.telemetryRouteProgressNm = null;
  scheduleCalculateRender();
  renderWaypointEditor();
  renderAlternateLeg();
}

function clearProcedureDrawingState(type) {
  state.procedureRequestVersion[type] += 1;
  procedureLayerGroups[type].clearLayers();
  state.procedureVisualLayers[type] = null;
  state.selectedProcedurePayloads[type] = null;
  state.selectedProcedures[type] = null;
}

function syncProcedureListSelection() {
  document.querySelectorAll(".procedure-chip[data-procedure-type]").forEach((chip) => {
    const type = chip.dataset.procedureType;
    const slot = chip.dataset.procedureSlot || chip.closest("[data-procedure-slot]")?.dataset.procedureSlot || "";
    const selected = slot === "manual"
      ? (state.manualProcedurePreview?.type === type ? state.manualProcedurePreview : null)
      : state.selectedProcedures[type];
    const isSelected = Boolean(
      selected
      && selected.airport === chip.dataset.procedureAirport
      && selected.procedure === chip.dataset.procedureIdent
      && selected.transition === chip.dataset.procedureTransition
    );
    chip.classList.toggle("active", isSelected);
    if (isSelected) {
      chip.closest(".procedure-group")?.setAttribute("open", "");
    }
  });
}

function restoreRouteDrawingSnapshot(routeSnapshot) {
  if (!routeSnapshot?.payload) {
    return;
  }
  const payload = cloneJSON(routeSnapshot.payload);
  const routeLayerKind = normalizeRouteLayerKind(routeSnapshot.routeLayerKind || inferRouteLayerKind(payload));
  drawRoute(payload, { routeLayerKind, fitBounds: false });
  state.currentRoutePayload = payload;
  flightLog?.planChanged();
  invalidateNavLayout();
  state.currentRouteAirports = cloneJSON(routeSnapshot.airports);
  state.currentRouteLayerKind = routeLayerKind;
  state.lastRouteWasGenerated = Boolean(routeSnapshot.lastRouteWasGenerated);
  state.lastGeneratedRouteDisplay = routeSnapshot.lastGeneratedRouteDisplay || "";
  if (elements.routeInput && typeof routeSnapshot.routeInputValue === "string") {
    elements.routeInput.value = routeSnapshot.routeInputValue;
  }
  renderLegs(payload.legs || []);
}

function restoreProcedureDrawingSnapshot(type, procedureSnapshot) {
  if (!procedureSnapshot?.selected || !procedureSnapshot?.payload) {
    return;
  }
  const selected = cloneJSON(procedureSnapshot.selected);
  const payload = cloneJSON(procedureSnapshot.payload);
  const points = (payload.items || []).filter((item) => item.waypoint_latitude !== null && item.waypoint_longitude !== null);
  if (!points.length) {
    return;
  }
  // A restored selection owns its geometry, not the current database cache.
  if (type === "approach") {
    drawApproach(payload.primary_path, payload.missed_path, points, { skipFitBounds: true });
  } else {
    drawProcedure(type, payload.path, points, type === "sid" ? MAP_COLORS.sid : MAP_COLORS.star, { skipFitBounds: true });
  }
  state.selectedProcedurePayloads[type] = payload;
  state.selectedProcedures[type] = selected;
}

function restoreAirportSlotMarkers() {
  AIRPORT_SLOTS.forEach((slot) => {
    const airport = state[`${slot}Airport`];
    if (!airport
        || !Number.isFinite(Number(airport.airport_ref_latitude))
        || !Number.isFinite(Number(airport.airport_ref_longitude))) {
      return;
    }
    drawAirportSlotMarker(slot, {
      ident: airport.airport_identifier,
      kind: "airport",
      lat: airport.airport_ref_latitude,
      lon: airport.airport_ref_longitude,
      label: airport.airport_name,
    });
  });
}

function restoreDrawingSnapshot(snapshot) {
  stopActiveRouteOperation();
  invalidateFlightOperations();
  const normalized = normalizeDrawingSnapshot(snapshot);
  state.restoringDrawingSnapshot = true;
  try {
    clearProcedureOverview({ announce: false });
    clearManualProcedurePreview({ silent: true });
    clearSelectionWaypointHighlight();
    renderSelectionMessage(t("selection.chooseProcedure"));
    clearRouteDrawingState();
    ["sid", "star", "approach"].forEach((type) => clearProcedureDrawingState(type));
    fr24TrackLayerGroup.clearLayers();
    fr24CursorLayerGroup.clearLayers();
    fr24TrackCursorMarkers = [];
    state.fr24TrackPayload = null;
    flightLog?.comparisonChanged();
    state.fr24ProfileCursorIndex = 0;
    setFR24CurrentDrawnCard(null);

    restoreRouteDrawingSnapshot(normalized.route);
    restoreAirportSlotMarkers();
    ["sid", "star", "approach"].forEach((type) => {
      restoreProcedureDrawingSnapshot(type, normalized.procedures[type]);
    });
    if (normalized.fr24Track) {
      renderFR24TrackPayload(normalized.fr24Track, { fitBounds: false, resetCursor: true });
      setFR24CurrentDrawnCard(normalized.fr24CurrentDrawnKey);
    }

    renderSelectedProcedures();
    syncProcedureListSelection();
    applyMapOverlayVisibility();
  } finally {
    state.restoringDrawingSnapshot = false;
    updateTrackHistoryControlState();
    scheduleCalculateRender();
  }
}

function setDrawingHistoryStatus(message, isError = false) {
  setFR24QueryStatus(message, isError);
  setStatus(message, isError);
}

function clearAllMapDrawings(options = {}) {
  cancelFR24CardOperations();
  const eventLike = options && typeof options === "object" && "target" in options;
  const recordHistory = eventLike ? true : options.recordHistory !== false;
  if (!drawingSnapshotHasContent(currentDrawingSnapshot())) {
    if (state.procedureOverview || state.manualProcedurePreview) {
      clearProcedureOverview({ announce: false });
      clearManualProcedurePreview();
      clearSelectionWaypointHighlight();
      renderSelectionMessage(t("selection.chooseProcedure"));
      updateTrackHistoryControlState();
      setDrawingHistoryStatus(t("query.trackCleared"));
      return;
    }
    setDrawingHistoryStatus(t("query.noTrack"), true);
    updateTrackHistoryControlState();
    return;
  }
  if (recordHistory) {
    pushDrawingUndoState();
  }
  restoreDrawingSnapshot(emptyDrawingSnapshot());
  setDrawingHistoryStatus(t("query.trackCleared"));
}

function undoMapDrawing() {
  if (!state.drawingUndoStack.length) {
    setDrawingHistoryStatus(t("query.noTrackUndo"), true);
    updateTrackHistoryControlState();
    return;
  }
  const current = currentDrawingSnapshot();
  const previous = state.drawingUndoStack.pop();
  pushDrawingRedoState(current);
  restoreDrawingSnapshot(previous);
  setDrawingHistoryStatus(drawingSnapshotHasContent(previous) ? t("query.trackUndoRestored") : t("query.trackUndoCleared"));
}

function redoMapDrawing() {
  if (!state.drawingRedoStack.length) {
    setDrawingHistoryStatus(t("query.noTrackRedo"), true);
    updateTrackHistoryControlState();
    return;
  }
  const current = currentDrawingSnapshot();
  const next = state.drawingRedoStack.pop();
  state.drawingUndoStack.push(current);
  trimDrawingHistoryStack(state.drawingUndoStack);
  restoreDrawingSnapshot(next);
  setDrawingHistoryStatus(drawingSnapshotHasContent(next) ? t("query.trackRedoRestored") : t("query.trackCleared"));
}

function updateTrackHistoryControlState() {
  state.scheduleWorkspaceSave?.();
  if (elements.fr24MatchImportedButton) {
    const canMatch = Boolean(
      state.fr24TrackPayload?.planned !== true
      && (state.fr24TrackPayload?.track_points?.length || 0) >= 2
      && !state.fr24QueryBusy
      && !state.routeControlsBusy,
    );
    elements.fr24MatchImportedButton.disabled = !canMatch;
    elements.fr24MatchImportedButton.setAttribute("aria-disabled", String(!canMatch));
  }
  if (!trackHistoryControlContainer) {
    return;
  }
  const hasDrawing = hasCurrentDrawingState();
  trackHistoryControlContainer.querySelectorAll("[data-track-history-action]").forEach((button) => {
    const action = button.dataset.trackHistoryAction;
    const disabled = action === "undo"
      ? state.drawingUndoStack.length === 0
      : action === "redo"
        ? state.drawingRedoStack.length === 0
        : !hasDrawing;
    button.disabled = disabled;
    button.setAttribute("aria-disabled", String(disabled));
  });
}

function createTrackHistoryControl() {
  const control = L.control({ position: "topright" });
  control.onAdd = () => {
    const container = L.DomUtil.create("div", "leaflet-control track-history-control");
    trackHistoryControlContainer = container;
    [
      { action: "undo", labelKey: "query.undoTrack" },
      { action: "redo", labelKey: "query.redoTrack" },
      { action: "clear", labelKey: "query.clearAllTrack" },
    ].forEach((config) => {
      const button = L.DomUtil.create("button", `track-history-button track-history-${config.action}`, container);
      button.type = "button";
      button.dataset.trackHistoryAction = config.action;
      button.dataset.trackHistoryLabelKey = config.labelKey;
      button.innerHTML = trackHistoryIconMarkup(config.action);
      button.addEventListener("click", () => {
        if (config.action === "undo") {
          undoMapDrawing();
        } else if (config.action === "redo") {
          redoMapDrawing();
        } else {
          clearAllMapDrawings();
        }
      });
    });
    updateTrackHistoryControlLabels();
    updateTrackHistoryControlState();
    L.DomEvent.disableClickPropagation(container);
    L.DomEvent.disableScrollPropagation(container);
    return container;
  };
  return control;
}

const TELEMETRY_STALE_EXPIRY_MS = 10_000;

function parseNullableNumber(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function parseValidUdpPort(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const trimmed = String(value).trim();
  if (!trimmed) {
    return null;
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) {
    return null;
  }
  const intPort = Math.trunc(numeric);
  return intPort >= 1024 && intPort <= 65535 ? intPort : null;
}

function isHttpTelemetrySource(rawSource) {
  const normalized = String(rawSource || "").trim().toLowerCase();
  return normalized === "bridge" || normalized.includes("http");
}

function formatTelemetrySourceBadgeName(rawSource) {
  if (isHttpTelemetrySource(rawSource)) {
    return tFallback("map.telemetry.srcHttp", {}, "HTTP", "HTTP");
  }
  const normalized = String(rawSource || "").trim().toLowerCase();
  if (!normalized || normalized === "none") {
    return "UDP";
  }
  if (normalized.includes("udp") || normalized.includes("xplane") || normalized.includes("msfs")) {
    return "UDP";
  }
  return String(rawSource).trim().toUpperCase();
}

function isTelemetryDarkMap() {
  if (document.documentElement.dataset.darkMapActive === "true") {
    return true;
  }
  if (document.documentElement.dataset.theme === "night") {
    if (state.baseMap === "satellite") {
      return true;
    }
    if (state.darkMapEnabled && currentMapSourceMode() === "offline" && !activeOfflineResource()) {
      return true;
    }
  }
  return false;
}

function telemetryTriggerIconMarkup() {
  return `
    <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M19.8 2.5Q21.9 2.1 21.5 4.2L17.3 9.4L20.4 19.5L18.5 20.9L13 13.5L8.8 17.1L10 21L8.6 21.9L6.6 18.7L4.8 19.2L5.3 17.4L2.1 15.4L3 14L6.9 15.2L10.5 11L3.1 5.5L4.5 3.6L14.6 6.7Z" />
    </svg>
  `;
}

function telemetryPlaneIconMarkup(headingDeg = null, darkMode = false) {
  const fill = darkMode ? "#e0629c" : "#c2255c";
  const stroke = darkMode ? "#09131F" : "#FFFFFF";
  const strokeWidth = darkMode ? "2.0" : "1.8";
  const parsedHeading = parseNullableNumber(headingDeg);
  if (parsedHeading === null) {
    return `
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="7.5" fill="${fill}" fill-opacity="0.22" stroke="${fill}" stroke-width="1.6" />
        <circle cx="12" cy="12" r="4.2" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />
      </svg>
    `;
  }
  const rot = ((parsedHeading % 360) + 360) % 360;
  return `
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true" style="transform: rotate(${rot.toFixed(1)}deg);">
      <path d="M14 2.8 16.1 10.6 24 14.3v2.1l-7.9-1.9-.2 5.7 2.8 2.1v1.7L14 22.6 9.3 24v-1.7l2.8-2.1-.2-5.7L4 16.4v-2.1l7.9-3.7L14 2.8Z" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round" paint-order="stroke fill" />
    </svg>
  `;
}

function telemetryRecenterIconMarkup() {
  return `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.5v3.2M12 18.3v3.2M2.5 12h3.2M18.3 12h3.2" />
    </svg>
  `;
}

function telemetryPlayPauseIconMarkup(paused) {
  return paused
    ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.5 5.2 19 12l-11.5 6.8V5.2Z" /></svg>`
    : `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5.5" width="4" height="13" rx="1.2" /><rect x="13.5" y="5.5" width="4" height="13" rx="1.2" /></svg>`;
}

function telemetryExpandIconMarkup(open) {
  return `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="${open ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"}" />
    </svg>
  `;
}

function resolveTelemetryAlongRouteProgress(telemetry) {
  const points = state.currentRoutePayload?.points || [];
  if (!telemetry || !telemetry.active || telemetry.stale || points.length < 2) {
    return null;
  }
  const lat = parseNullableNumber(telemetry.lat);
  const lon = parseNullableNumber(telemetry.lon);
  const isDemo = telemetry.mode === "demo" || state.telemetryMode === "demo";
  const demoProgressNm = isDemo
    ? parseNullableNumber(telemetry.demo_progress_nm ?? state.telemetryDemoProgressNm)
    : null;
  if (demoProgressNm === null && (lat === null || lon === null)) {
    return null;
  }
  const headingDeg = parseNullableNumber(telemetry.heading_deg);
  const prevDistanceNm = isDemo
    ? demoProgressNm
    : parseNullableNumber(state.telemetryRouteProgressNm);
  if (typeof resolveAlongRouteProgress === "function") {
    const resolved = resolveAlongRouteProgress(
      points,
      lat !== null && lon !== null ? { lat, lon } : null,
      { demoProgressNm, headingDeg, prevDistanceNm },
    );
    if (resolved?.valid) {
      state.telemetryRouteProgressNm = resolved.alongNm;
      return resolved;
    }
    return null;
  }
  // Defensive fallback matching cumulative route length if helper not yet loaded.
  const pts = withDisplayLongitudes(points);
  let totalNm = 0;
  for (let i = 1; i < pts.length; i += 1) {
    totalNm += Math.max(0, greatCircleDistanceNm(pts[i - 1], pts[i]));
  }
  if (totalNm <= 0) return null;
  if (demoProgressNm !== null) {
    const alongNm = clampNumber(demoProgressNm, 0, totalNm);
    state.telemetryRouteProgressNm = alongNm;
    return { valid: true, alongNm, totalNm, remainingNm: Math.max(0, totalNm - alongNm), legIndex: 0, crossTrackNm: 0, segmentBearingDeg: headingDeg };
  }
  return null;
}

function estimateTelemetryTodRemainingNm(telemetry) {
  if (!telemetry || !telemetry.active || telemetry.stale) {
    return null;
  }
  const progress = resolveTelemetryAlongRouteProgress(telemetry);
  if (!progress || !progress.valid || !Number.isFinite(progress.totalNm) || progress.totalNm <= 0) {
    return null;
  }
  const profile = state.calculateProfileData;
  const profileTotalNm = parseNullableNumber(profile?.totalDistanceNm);
  const profileTodNm = parseNullableNumber(profile?.todDistanceNm ?? profile?.todNm);
  let todNm = null;
  if (profileTotalNm !== null && profileTotalNm > 0 && profileTodNm !== null && profileTodNm >= 0 && profileTodNm <= profileTotalNm) {
    if (Math.abs(profileTotalNm - progress.totalNm) <= Math.max(5, progress.totalNm * 0.05)) {
      todNm = profileTodNm;
    } else {
      const todFromEnd = Math.max(0, profileTotalNm - profileTodNm);
      todNm = Math.max(0, progress.totalNm - todFromEnd);
    }
  } else {
    const currentAltFt = parseNullableNumber(telemetry.altitude_ft);
    if (currentAltFt === null) {
      return null;
    }
    const destElevFt = Number(state.arrivalAirport?.elevation) || 0;
    const descentHeightFt = Math.max(0, currentAltFt - destElevFt);
    const descentDistNm = Math.min(progress.totalNm * 0.4, (descentHeightFt / 1000) * 3.1);
    todNm = Math.max(0, progress.totalNm - descentDistNm);
  }
  return Math.max(0, todNm - progress.alongNm);
}

function formatTelemetryAltitude(altFt) {
  const numeric = parseNullableNumber(altFt);
  if (numeric === null) return "--";
  if (numeric >= 18000) {
    return `FL${String(Math.round(numeric / 100)).padStart(3, "0")}`;
  }
  return `${Math.round(numeric).toLocaleString(currentLanguage())} ft`;
}

function currentTelemetryStateKey() {
  const mode = state.telemetryMode;
  if (mode === "demo") {
    return state.telemetryDemoPaused ? "paused" : "demo";
  }
  if (mode === "live") {
    return state.liveTelemetry?.active && state.liveTelemetry?.connected && !state.liveTelemetry?.stale
      ? "connected"
      : "waiting";
  }
  return "idle";
}

function formatTelemetrySourceText({ compact = false } = {}) {
  const mode = state.telemetryMode;
  if (mode === "demo") {
    if (compact && state.telemetryDemoPaused) {
      return tFallback("map.telemetry.statusPaused", {}, "已暂停", "PAUSED");
    }
    const demoLabel = tFallback("map.telemetry.srcDemo", {}, "演示", "DEMO");
    return `${demoLabel} ${state.telemetryDemoSpeed}×`;
  }
  if (mode === "live") {
    const srv = state.telemetryServerState || {};
    const port = parseValidUdpPort(srv.udp_port) ?? 49003;
    const isFreshLive = Boolean(state.liveTelemetry?.active && state.liveTelemetry?.connected && !state.liveTelemetry?.stale);
    const isStale = Boolean(state.liveTelemetry?.stale);
    const rawSource = String((isFreshLive ? state.liveTelemetry?.source : "") || srv.source || "").toLowerCase();
    if (compact) {
      if (isStale && !isFreshLive) {
        return tFallback("map.telemetry.statusStaleShort", {}, "超时", "STALE");
      }
      if (!isFreshLive) {
        return tFallback("map.telemetry.statusWaiting", {}, "等待", "WAIT");
      }
      if (isHttpTelemetrySource(rawSource)) {
        return tFallback("map.telemetry.srcHttp", {}, "HTTP", "HTTP");
      }
      return "UDP";
    }
    if (isHttpTelemetrySource(rawSource)) {
      return tFallback("map.telemetry.srcHttp", {}, "HTTP", "HTTP");
    }
    return tFallback("map.telemetry.srcUdp", { port }, "UDP :{port}", "UDP :{port}");
  }
  return tFallback("map.telemetry.srcOff", {}, "未激活", "OFF");
}

function renderTelemetryOverlay() {
  telemetryLayerGroup.clearLayers();
  const data = state.liveTelemetry;
  const lat = parseNullableNumber(data?.lat);
  const lon = parseNullableNumber(data?.lon);
  if (!data?.active || data?.stale || lat === null || lon === null) {
    setLayerGroupVisible(telemetryLayerGroup, false);
    return;
  }
  const rawHeading = parseNullableNumber(data.heading_deg);
  const heading = rawHeading !== null ? ((rawHeading % 360) + 360) % 360 : null;
  const gs = parseNullableNumber(data.ground_speed_kt);
  // Strict 3-minute prediction vector: GS (kt) * (3 / 60) = GS / 20 NM.
  // Suppress completely when stationary (< 15 kt) or when GS/heading is unknown.
  const canDrawVector = Boolean(state.telemetryShowVector && gs !== null && gs >= 15 && heading !== null);
  const vectorNm = canDrawVector ? gs / 20 : 0;
  const trail = Array.isArray(data.trail) ? data.trail : [];
  const projected = canDrawVector ? geodesicDestinationPoint(lat, lon, heading, vectorNm) : null;
  const projectedLon = projected ? unwrapLongitudeNear(projected.lon, lon) : lon;
  const darkMap = isTelemetryDarkMap();
  const trailColor = darkMap ? "#d46492" : "#c2255c";
  const trailCasingColor = darkMap ? "#09131F" : "#FFFFFF";
  const trailCasingOpacity = darkMap ? 0.62 : 0.68;
  const vectorColor = darkMap ? "#de82a8" : "#c2255c";
  const vectorOpacity = darkMap ? 0.88 : 0.84;

  const worldOffsets = [-360, 0, 360];
  worldOffsets.forEach((offset) => {
    if (state.telemetryShowTrail && trail.length >= 2) {
      const latlngs = [];
      let prevLon = lon + offset;
      for (let i = 0; i < trail.length; i += 1) {
        const pt = trail[i];
        const tLat = parseNullableNumber(Array.isArray(pt) ? pt[0] : pt?.lat);
        const tLon = parseNullableNumber(Array.isArray(pt) ? pt[1] : pt?.lon);
        if (tLat === null || tLon === null) continue;
        const unwrapped = i === 0 ? unwrapLongitudeNear(tLon + offset, lon + offset) : unwrapLongitudeNear(tLon + offset, prevLon);
        prevLon = unwrapped;
        latlngs.push([tLat, unwrapped]);
      }
      if (latlngs.length >= 2) {
        L.polyline(latlngs, {
          pane: "routePane",
          color: trailCasingColor,
          weight: 4.4,
          opacity: trailCasingOpacity,
          interactive: false,
        }).addTo(telemetryLayerGroup);
        L.polyline(latlngs, {
          pane: "routePane",
          color: trailColor,
          weight: 2.5,
          opacity: darkMap ? 0.92 : 0.90,
          interactive: false,
        }).addTo(telemetryLayerGroup);
      }
    }

    if (canDrawVector && projected) {
      L.polyline([[lat, lon + offset], [projected.lat, projectedLon + offset]], {
        pane: "routePane",
        color: vectorColor,
        weight: 1.8,
        dashArray: "5 5",
        opacity: vectorOpacity,
        interactive: false,
      }).addTo(telemetryLayerGroup);
    }

    const iconDim = heading === null ? 24 : 28;
    const iconAnchor = iconDim / 2;
    L.marker([lat, lon + offset], {
      pane: "labelPane",
      interactive: false,
      keyboard: false,
      icon: L.divIcon({
        className: "telemetry-aircraft-icon telemetry-aircraft-marker",
        html: telemetryPlaneIconMarkup(heading, darkMap),
        iconSize: [iconDim, iconDim],
        iconAnchor: [iconAnchor, iconAnchor],
      }),
    }).addTo(telemetryLayerGroup);
  });

  setLayerGroupVisible(telemetryLayerGroup, true);
}

function cancelDeferredTelemetrySettingsRefresh() {
  if (telemetrySettingsRefreshFrame) {
    window.cancelAnimationFrame(telemetrySettingsRefreshFrame);
    telemetrySettingsRefreshFrame = 0;
  }
  if (telemetrySettingsRefreshTimer) {
    window.clearTimeout(telemetrySettingsRefreshTimer);
    telemetrySettingsRefreshTimer = 0;
  }
}

function scheduleDeferredTelemetrySettingsRefresh() {
  cancelDeferredTelemetrySettingsRefresh();
  telemetrySettingsRefreshFrame = window.requestAnimationFrame(() => {
    telemetrySettingsRefreshFrame = 0;
    telemetrySettingsRefreshTimer = window.setTimeout(() => {
      telemetrySettingsRefreshTimer = 0;
      if (!state.telemetryPanelOpen) return;
      refreshTelemetrySettingsState().catch(() => {});
    }, 80);
  });
}

function setTelemetryPanelOpen(open, { restoreFocus = false } = {}) {
  const nextOpen = Boolean(open);
  const changed = state.telemetryPanelOpen !== nextOpen;
  state.telemetryPanelOpen = nextOpen;
  const refs = telemetryControlRefs;
  const hudRefs = telemetryHudRefs;
  const cache = telemetryUiCache;

  // Fast-path panel visibility, class, and aria-expanded directly on the click frame.
  if (refs?.panel) {
    const nextHidden = !nextOpen;
    if (!cache || cache.panelHidden !== nextHidden) {
      refs.panel.hidden = nextHidden;
      if (cache) cache.panelHidden = nextHidden;
    }
    if (!cache || cache.panelOpen !== nextOpen) {
      refs.panel.classList.toggle("is-open", nextOpen);
      if (cache) cache.panelOpen = nextOpen;
    }
  }
  if (refs?.toggleBtn) {
    const expanded = String(nextOpen);
    if (!cache || cache.toggleExpanded !== expanded) {
      refs.toggleBtn.setAttribute("aria-expanded", expanded);
      if (cache) cache.toggleExpanded = expanded;
    }
  }
  if (hudRefs?.hudExpandBtn) {
    const openState = nextOpen ? "open" : "closed";
    if (!cache || cache.hudExpandState !== openState) {
      hudRefs.hudExpandBtn.dataset.panelState = openState;
      hudRefs.hudExpandBtn.innerHTML = telemetryExpandIconMarkup(nextOpen);
      hudRefs.hudExpandBtn.classList.toggle("is-active", nextOpen);
      hudRefs.hudExpandBtn.setAttribute("aria-expanded", String(nextOpen));
      if (cache) cache.hudExpandState = openState;
    }
  }

  if (nextOpen) {
    updateTelemetryUi();
    if (changed) {
      scheduleDeferredTelemetrySettingsRefresh();
    }
  } else {
    cancelDeferredTelemetrySettingsRefresh();
    if (restoreFocus) {
      refs?.toggleBtn?.focus();
    }
  }
}

function toggleTelemetryPanelOpen(options = {}) {
  setTelemetryPanelOpen(!state.telemetryPanelOpen, options);
}

function toggleDemoPlayback() {
  if (state.telemetryMode !== "demo") return;
  const totalNm = state.telemetryDemoTotalNm || buildDemoRouteTrack()?.totalNm || 0;
  if (totalNm > 0 && state.telemetryDemoProgressNm >= totalNm) {
    startDemoFlight();
    return;
  }
  state.telemetryDemoPaused = !state.telemetryDemoPaused;
  state.telemetryDemoLastTickMs = performance.now();
  updateTelemetryUi();
}

function recenterTelemetryMap() {
  state.telemetryFollow = true;
  const data = state.liveTelemetry;
  const lat = parseNullableNumber(data?.lat);
  const lon = parseNullableNumber(data?.lon);
  if (data?.active && !data?.stale && lat !== null && lon !== null) {
    maybeFollowTelemetryPosition(lat, lon, parseNullableNumber(data.heading_deg), { force: true });
  }
  updateTelemetryUi();
}

async function clearActiveTelemetryTrail() {
  if (state.telemetryMode === "demo") {
    state.telemetryDemoTrail = [];
    if (state.liveTelemetry) state.liveTelemetry.trail = [];
    renderTelemetryOverlay();
    showGlobalToast(
      tFallback("settings.telemetryTrailCleared", {}, "已清空遥测尾迹。", "Telemetry trail cleared."),
      "success",
    );
    return;
  }
  await configureTelemetryUdp({ clearTrail: true });
}

function renderTelemetrySetupGuideBody(node, port) {
  if (!node) return;
  const key = `${currentLanguage()}:${port}`;
  if (node.dataset.renderKey === key) return;
  node.dataset.renderKey = key;
  const bodyText = tFallback(
    "map.telemetry.setupBody",
    { port },
    "X-Plane 数据输出设为 127.0.0.1:{port}（勾选组 3/4/17/20）；MSFS 或脚本可发送 JSON UDP 或 POST /api/telemetry/update。",
    "Set X-Plane Data Output to 127.0.0.1:{port} (groups 3/4/17/20), or send JSON UDP / POST /api/telemetry/update from MSFS companion bridges.",
  );
  const badgeText = tFallback("map.telemetry.liveLoopbackBadge", {}, "仅本机回环 127.0.0.1", "Loopback 127.0.0.1 only");
  node.innerHTML = `
    <p>${escapeHtml(bodyText)}</p>
    <div class="telemetry-setup-meta">
      <span class="telemetry-loopback-badge">${escapeHtml(badgeText)}</span>
      <code>127.0.0.1:${escapeHtml(String(port))}</code>
      <code>POST /api/telemetry/update</code>
    </div>
  `;
}

function ensureTelemetryHudStrip() {
  if (telemetryHudStripElement) return telemetryHudStripElement;
  const hud = document.createElement("div");
  hud.id = "telemetryHudStrip";
  hud.className = "telemetry-hud-strip";
  hud.setAttribute("role", "region");
  hud.setAttribute("aria-label", tFallback("map.telemetry.title", {}, "实时跟飞", "Moving Map"));
  hud.hidden = true;
  hud.innerHTML = `
    <div class="telemetry-hud-status">
      <span class="telemetry-hud-dot" id="telemetryHudDot" data-telemetry-state="idle" aria-hidden="true"></span>
      <span id="telemetryHudSource" class="telemetry-hud-source">OFF</span>
    </div>
    <div class="telemetry-hud-metrics">
      <div class="telemetry-hud-item"><span data-telemetry-hud-label="gs">GS</span><strong id="telemetryHudGs">--</strong></div>
      <div class="telemetry-hud-item"><span data-telemetry-hud-label="alt">ALT</span><strong id="telemetryHudAlt">--</strong></div>
      <div class="telemetry-hud-item"><span data-telemetry-hud-label="hdg">HDG</span><strong id="telemetryHudHdg">--</strong></div>
      <div class="telemetry-hud-item telemetry-hud-wide"><span data-telemetry-hud-label="vs">VS</span><strong id="telemetryHudVs">--</strong></div>
      <div class="telemetry-hud-item telemetry-hud-wide"><span data-telemetry-hud-label="tod">TOD</span><strong id="telemetryHudTod">--</strong></div>
    </div>
    <div class="telemetry-hud-actions">
      <button type="button" id="telemetryRecenterBtn" class="telemetry-hud-btn is-locked" aria-pressed="true">${telemetryRecenterIconMarkup()}</button>
      <button type="button" id="telemetryHudPlayBtn" class="telemetry-hud-btn telemetry-hud-wide" hidden>${telemetryPlayPauseIconMarkup(false)}</button>
      <button type="button" id="telemetryHudExpandBtn" class="telemetry-hud-btn" aria-expanded="false" aria-controls="telemetryPanel">${telemetryExpandIconMarkup(false)}</button>
    </div>
  `;
  const recenterBtn = hud.querySelector("#telemetryRecenterBtn");
  const hudPlayBtn = hud.querySelector("#telemetryHudPlayBtn");
  const hudExpandBtn = hud.querySelector("#telemetryHudExpandBtn");
  recenterBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    recenterTelemetryMap();
  });
  hudPlayBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleDemoPlayback();
  });
  hudExpandBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleTelemetryPanelOpen();
  });
  L.DomEvent.disableClickPropagation(hud);
  L.DomEvent.disableScrollPropagation(hud);
  map.getContainer().appendChild(hud);
  telemetryHudStripElement = hud;
  telemetryHudRefs = {
    hud,
    hudDot: hud.querySelector("#telemetryHudDot"),
    hudSource: hud.querySelector("#telemetryHudSource"),
    hudGs: hud.querySelector("#telemetryHudGs"),
    hudAlt: hud.querySelector("#telemetryHudAlt"),
    hudHdg: hud.querySelector("#telemetryHudHdg"),
    hudVs: hud.querySelector("#telemetryHudVs"),
    hudTod: hud.querySelector("#telemetryHudTod"),
    recenterBtn,
    hudPlayBtn,
    hudExpandBtn,
  };
  return hud;
}

function setTelemetryTextIfDirty(node, cache, key, next) {
  if (!node || cache[key] === next) return;
  cache[key] = next;
  node.textContent = next;
}

function setTelemetryAttrIfDirty(node, cache, key, attr, next) {
  if (!node || cache[key] === next) return;
  cache[key] = next;
  node.setAttribute(attr, next);
}

function setTelemetryDatasetIfDirty(node, cache, key, prop, next) {
  if (!node || cache[key] === next) return;
  cache[key] = next;
  node.dataset[prop] = next;
}

function setTelemetryHiddenIfDirty(node, cache, key, next) {
  if (!node || cache[key] === next) return;
  cache[key] = next;
  node.hidden = next;
}

function setTelemetryClassIfDirty(node, cache, key, className, next) {
  if (!node || cache[key] === next) return;
  cache[key] = next;
  node.classList.toggle(className, next);
}

function updateTelemetryUi() {
  const refs = telemetryControlRefs;
  if (!refs) return;
  ensureTelemetryHudStrip();
  const hudRefs = telemetryHudRefs;
  const cache = telemetryUiCache || (telemetryUiCache = Object.create(null));
  const lang = currentLanguage();
  const langChanged = cache.lang !== lang;
  const mode = state.telemetryMode;
  const active = mode !== "off";
  const panelOpen = Boolean(state.telemetryPanelOpen);
  const stateKey = currentTelemetryStateKey();
  const data = state.liveTelemetry;
  const srv = state.telemetryServerState || {};
  const port = parseValidUdpPort(srv.udp_port) ?? 49003;

  if (langChanged || !cache.initialized) {
    const titleText = tFallback("map.telemetry.title", {}, "实时跟飞", "Moving Map");
    const toggleText = tFallback("map.telemetry.toggle", {}, "跟飞", "Track");
    const toggleAria = `${toggleText} · ${titleText}`;
    setTelemetryAttrIfDirty(refs.toggleBtn, cache, "toggleAria", "aria-label", toggleAria);
    if (refs.toggleBtn && cache.toggleTitle !== titleText) {
      cache.toggleTitle = titleText;
      refs.toggleBtn.title = titleText;
    }
    setTelemetryTextIfDirty(refs.titleNode, cache, "panelTitle", titleText);
    setTelemetryAttrIfDirty(
      refs.closeBtn,
      cache,
      "closeAria",
      "aria-label",
      tFallback("map.telemetry.close", {}, "关闭", "Close"),
    );
    const modeLabels = {
      live: tFallback("map.telemetry.modeLive", {}, "模拟器", "Live Sim"),
      demo: tFallback("map.telemetry.modeDemo", {}, "演示飞行", "Demo"),
      off: tFallback("map.telemetry.modeOff", {}, "关闭", "Off"),
    };
    refs.modeButtons.forEach(({ el, mode: btnMode }) => {
      setTelemetryTextIfDirty(el, cache, `modeLabel:${btnMode}`, modeLabels[btnMode] || btnMode);
    });
    const metricLabels = {
      gs: tFallback("map.telemetry.gs", {}, "地速 GS", "GS"),
      alt: tFallback("map.telemetry.alt", {}, "高度 ALT", "ALT"),
      hdg: tFallback("map.telemetry.hdg", {}, "航向 HDG", "HDG"),
      vs: tFallback("map.telemetry.vs", {}, "垂速 VS", "VS"),
      tod: tFallback("map.telemetry.tod", {}, "距 TOD", "TOD"),
      src: tFallback("map.telemetry.src", {}, "信号源", "SRC"),
    };
    refs.metricLabelNodes.forEach(({ el, key }) => {
      if (metricLabels[key]) {
        setTelemetryTextIfDirty(el, cache, `metricLabel:${key}`, metricLabels[key]);
      }
    });
    setTelemetryTextIfDirty(refs.followBtn, cache, "followLabel", tFallback("map.telemetry.follow", {}, "视角跟随", "Follow"));
    setTelemetryTextIfDirty(refs.lookAheadBtn, cache, "lookAheadLabel", tFallback("map.telemetry.lookAhead", {}, "前视偏置", "Look-Ahead"));
    setTelemetryTextIfDirty(refs.trailBtn, cache, "trailLabel", tFallback("map.telemetry.trail", {}, "尾迹", "Trail"));
    setTelemetryTextIfDirty(refs.vectorBtn, cache, "vectorLabel", tFallback("map.telemetry.vector", {}, "预测线", "Vector"));
    setTelemetryTextIfDirty(refs.clearTrailBtn, cache, "clearTrailLabel", tFallback("map.telemetry.clearTrail", {}, "清空尾迹", "Clear"));
    setTelemetryTextIfDirty(refs.demoResetBtn, cache, "demoResetLabel", tFallback("map.telemetry.demoRestart", {}, "重播", "Restart"));
    setTelemetryAttrIfDirty(
      refs.livePortInput,
      cache,
      "livePortAria",
      "aria-label",
      tFallback("settings.telemetryPortAria", {}, "UDP 端口", "UDP Port"),
    );
    setTelemetryTextIfDirty(
      refs.setupSummary,
      cache,
      "setupSummary",
      tFallback(
        "map.telemetry.setupSummary",
        {},
        "模拟器接入指引 (X-Plane / MSFS / HTTP)",
        "Simulator Setup Guide (X-Plane / MSFS / HTTP)",
      ),
    );
    if (hudRefs?.hud) {
      setTelemetryAttrIfDirty(hudRefs.hud, cache, "hudAria", "aria-label", titleText);
    }
    if (hudRefs?.hudExpandBtn) {
      const expandLabel = tFallback("map.telemetry.hudExpand", {}, "展开跟飞控制面板", "Toggle Moving Map panel");
      setTelemetryAttrIfDirty(hudRefs.hudExpandBtn, cache, "hudExpandAria", "aria-label", expandLabel);
      if (cache.hudExpandTitle !== expandLabel) {
        cache.hudExpandTitle = expandLabel;
        hudRefs.hudExpandBtn.title = expandLabel;
      }
    }
    cache.lang = lang;
  }

  setTelemetryClassIfDirty(refs.toggleBtn, cache, "toggleActive", "is-active", active);
  setTelemetryAttrIfDirty(refs.toggleBtn, cache, "toggleExpanded", "aria-expanded", String(panelOpen));
  setTelemetryDatasetIfDirty(refs.statusDot, cache, "statusDotState", "telemetryState", stateKey);
  setTelemetryHiddenIfDirty(refs.panel, cache, "panelHidden", !panelOpen);
  setTelemetryClassIfDirty(refs.panel, cache, "panelOpen", "is-open", panelOpen);

  const needReadouts = !cache.initialized || langChanged || panelOpen || active;
  let gsText = "--";
  let altText = "--";
  let hdgText = "--";
  let vsPanelText = "--";
  let vsHudText = "--";
  let isClimb = false;
  let isDescent = false;
  let todText = "--";
  if (needReadouts) {
    const isFreshData = Boolean(data?.active && !data?.stale);
    const gsNumeric = isFreshData ? parseNullableNumber(data.ground_speed_kt) : null;
    const hdgNumeric = isFreshData ? parseNullableNumber(data.heading_deg) : null;
    const vsRaw = isFreshData ? parseNullableNumber(data.vertical_speed_fpm) : null;
    gsText = gsNumeric !== null ? `${Math.round(gsNumeric)} kt` : "--";
    altText = isFreshData ? formatTelemetryAltitude(data.altitude_ft) : "--";
    hdgText = hdgNumeric !== null
      ? `${String(Math.round(((hdgNumeric % 360) + 360) % 360)).padStart(3, "0")}°`
      : "--";
    const hasVs = vsRaw !== null;
    const vsNumeric = hasVs ? Math.round(vsRaw) : 0;
    vsPanelText = hasVs ? `${vsNumeric > 0 ? "+" : ""}${vsNumeric} fpm` : "--";
    vsHudText = hasVs ? `${vsNumeric > 0 ? "+" : ""}${vsNumeric}` : "--";
    isClimb = hasVs && vsNumeric > 150;
    isDescent = hasVs && vsNumeric < -150;
    const todRem = isFreshData ? estimateTelemetryTodRemainingNm(data) : null;
    todText = todRem === null
      ? "--"
      : (todRem <= 1
        ? tFallback("map.telemetry.pastTod", {}, "已过 TOD", "Past TOD")
        : `${Math.round(todRem)} NM`);
  }

  if (refs.panel && (!cache.initialized || langChanged || panelOpen)) {
    let badgeText = tFallback("map.telemetry.statusIdle", {}, "待机", "Idle");
    if (mode === "demo") {
      badgeText = state.telemetryDemoPaused
        ? tFallback("map.telemetry.statusPaused", {}, "已暂停", "Paused")
        : tFallback("map.telemetry.statusDemo", {}, "演示飞行", "Demo Flight");
    } else if (mode === "live") {
      if (data?.active && data?.connected && !data?.stale) {
        badgeText = tFallback("map.telemetry.statusConnected", {}, "已连接", "Connected");
      } else if (data?.stale) {
        badgeText = tFallback("map.telemetry.statusStale", {}, "信号超时", "Stale");
      } else {
        badgeText = tFallback("map.telemetry.statusWaiting", {}, "等待信号", "Waiting");
      }
    }
    setTelemetryTextIfDirty(refs.badgeNode, cache, "badgeText", badgeText);
    setTelemetryDatasetIfDirty(refs.badgeNode, cache, "badgeState", "telemetryState", stateKey);

    refs.modeButtons.forEach(({ el, mode: btnMode }) => {
      const isActiveMode = mode === btnMode;
      setTelemetryClassIfDirty(el, cache, `modeActive:${btnMode}`, "is-active", isActiveMode);
      setTelemetryAttrIfDirty(el, cache, `modePressed:${btnMode}`, "aria-pressed", String(isActiveMode));
    });

    setTelemetryTextIfDirty(refs.gsNode, cache, "panelGs", gsText);
    setTelemetryTextIfDirty(refs.altNode, cache, "panelAlt", altText);
    setTelemetryTextIfDirty(refs.hdgNode, cache, "panelHdg", hdgText);
    setTelemetryTextIfDirty(refs.vsNode, cache, "panelVs", vsPanelText);
    setTelemetryClassIfDirty(refs.vsNode, cache, "panelVsClimb", "is-climb", isClimb);
    setTelemetryClassIfDirty(refs.vsNode, cache, "panelVsDescent", "is-descent", isDescent);
    setTelemetryTextIfDirty(refs.todNode, cache, "panelTod", todText);
    setTelemetryTextIfDirty(refs.srcNode, cache, "panelSrc", formatTelemetrySourceText({ compact: false }));

    const follow = Boolean(state.telemetryFollow);
    const lookAhead = Boolean(state.telemetryLookAhead);
    const showTrail = Boolean(state.telemetryShowTrail);
    const showVector = Boolean(state.telemetryShowVector);
    setTelemetryClassIfDirty(refs.followBtn, cache, "followActive", "is-active", follow);
    setTelemetryAttrIfDirty(refs.followBtn, cache, "followPressed", "aria-pressed", String(follow));
    setTelemetryClassIfDirty(refs.lookAheadBtn, cache, "lookAheadActive", "is-active", lookAhead);
    setTelemetryAttrIfDirty(refs.lookAheadBtn, cache, "lookAheadPressed", "aria-pressed", String(lookAhead));
    setTelemetryClassIfDirty(refs.trailBtn, cache, "trailActive", "is-active", showTrail);
    setTelemetryAttrIfDirty(refs.trailBtn, cache, "trailPressed", "aria-pressed", String(showTrail));
    setTelemetryClassIfDirty(refs.vectorBtn, cache, "vectorActive", "is-active", showVector);
    setTelemetryAttrIfDirty(refs.vectorBtn, cache, "vectorPressed", "aria-pressed", String(showVector));

    const demoHidden = mode !== "demo";
    setTelemetryHiddenIfDirty(refs.demoControls, cache, "demoHidden", demoHidden);
    if (!demoHidden || !cache.initialized || langChanged) {
      const paused = Boolean(state.telemetryDemoPaused);
      const demoPlayLabel = paused
        ? tFallback("map.telemetry.demoPlay", {}, "播放", "Play")
        : tFallback("map.telemetry.demoPause", {}, "暂停", "Pause");
      setTelemetryTextIfDirty(refs.demoPlayBtn, cache, "demoPlayLabel", demoPlayLabel);
      setTelemetryClassIfDirty(refs.demoPlayBtn, cache, "demoPlayActive", "is-active", !paused);
      const currentSpeed = Number(state.telemetryDemoSpeed);
      refs.speedButtons.forEach(({ el, speed }) => {
        const isCurrent = speed === currentSpeed;
        setTelemetryClassIfDirty(el, cache, `speedActive:${speed}`, "is-active", isCurrent);
        setTelemetryAttrIfDirty(el, cache, `speedPressed:${speed}`, "aria-pressed", String(isCurrent));
      });
      const totalNm = Math.max(0, Number(state.telemetryDemoTotalNm) || 0);
      const currentNm = clampNumber(Number(state.telemetryDemoProgressNm) || 0, 0, totalNm || Number.POSITIVE_INFINITY);
      const progressText = tFallback(
        "map.telemetry.demoProgress",
        { current: Math.round(currentNm), total: Math.round(totalNm) },
        "航程 {current} / {total} NM",
        "{current} / {total} NM",
      );
      setTelemetryTextIfDirty(refs.demoProgressText, cache, "demoProgressText", progressText);
      if (refs.demoProgressFill) {
        const pct = totalNm > 0 ? clampNumber((currentNm / totalNm) * 100, 0, 100) : 0;
        const widthText = `${pct.toFixed(1)}%`;
        if (cache.demoProgressWidth !== widthText) {
          cache.demoProgressWidth = widthText;
          refs.demoProgressFill.style.width = widthText;
        }
      }
    }

    const liveHidden = mode !== "live";
    setTelemetryHiddenIfDirty(refs.liveControls, cache, "liveHidden", liveHidden);
    if (!liveHidden || !cache.initialized || langChanged) {
      const portStr = String(port);
      if (refs.livePortInput && document.activeElement !== refs.livePortInput && cache.livePortValue !== portStr) {
        cache.livePortValue = portStr;
        refs.livePortInput.value = portStr;
      }
      const listening = Boolean(srv.listening);
      const liveListenText = listening
        ? tFallback("map.telemetry.liveStop", {}, "停止监听", "Stop")
        : tFallback("map.telemetry.liveListen", {}, "启用监听", "Listen");
      setTelemetryTextIfDirty(refs.liveListenBtn, cache, "liveListenText", liveListenText);
      setTelemetryClassIfDirty(refs.liveListenBtn, cache, "liveListening", "is-active", listening);
      renderTelemetrySetupGuideBody(refs.setupBody, port);
    }
  }

  const activeFlag = active ? "true" : "false";
  if (cache.bodyTelemetryActive !== activeFlag) {
    cache.bodyTelemetryActive = activeFlag;
    document.body.dataset.telemetryActive = activeFlag;
  }

  if (hudRefs?.hud) {
    setTelemetryHiddenIfDirty(hudRefs.hud, cache, "hudHidden", !active);
    if (active || !cache.initialized || langChanged) {
      setTelemetryDatasetIfDirty(hudRefs.hudDot, cache, "hudDotState", "telemetryState", stateKey);
      setTelemetryTextIfDirty(hudRefs.hudSource, cache, "hudSource", formatTelemetrySourceText({ compact: true }));
      setTelemetryTextIfDirty(hudRefs.hudGs, cache, "hudGs", gsText);
      setTelemetryTextIfDirty(hudRefs.hudAlt, cache, "hudAlt", altText);
      setTelemetryTextIfDirty(hudRefs.hudHdg, cache, "hudHdg", hdgText);
      setTelemetryTextIfDirty(hudRefs.hudVs, cache, "hudVs", vsHudText);
      setTelemetryClassIfDirty(hudRefs.hudVs, cache, "hudVsClimb", "is-climb", isClimb);
      setTelemetryClassIfDirty(hudRefs.hudVs, cache, "hudVsDescent", "is-descent", isDescent);
      setTelemetryTextIfDirty(hudRefs.hudTod, cache, "hudTod", todText);

      if (hudRefs.recenterBtn) {
        const locked = Boolean(state.telemetryFollow);
        setTelemetryClassIfDirty(hudRefs.recenterBtn, cache, "hudRecenterLocked", "is-locked", locked);
        setTelemetryClassIfDirty(hudRefs.recenterBtn, cache, "hudRecenterUnlocked", "is-unlocked", !locked);
        setTelemetryAttrIfDirty(hudRefs.recenterBtn, cache, "hudRecenterPressed", "aria-pressed", String(locked));
        const recenterLabel = locked
          ? tFallback("map.telemetry.follow", {}, "视角跟随", "Follow")
          : tFallback("map.telemetry.recenter", {}, "居中跟随", "Recenter");
        setTelemetryAttrIfDirty(hudRefs.recenterBtn, cache, "hudRecenterAria", "aria-label", recenterLabel);
        if (cache.hudRecenterTitle !== recenterLabel) {
          cache.hudRecenterTitle = recenterLabel;
          hudRefs.recenterBtn.title = recenterLabel;
        }
      }

      if (hudRefs.hudPlayBtn) {
        setTelemetryHiddenIfDirty(hudRefs.hudPlayBtn, cache, "hudPlayHidden", mode !== "demo");
        const paused = Boolean(state.telemetryDemoPaused);
        const nextPausedState = paused ? "paused" : "playing";
        if (cache.hudPlayState !== nextPausedState) {
          cache.hudPlayState = nextPausedState;
          hudRefs.hudPlayBtn.dataset.playState = nextPausedState;
          hudRefs.hudPlayBtn.innerHTML = telemetryPlayPauseIconMarkup(paused);
        }
        const playLabel = paused
          ? tFallback("map.telemetry.demoPlay", {}, "播放", "Play")
          : tFallback("map.telemetry.demoPause", {}, "暂停", "Pause");
        setTelemetryAttrIfDirty(hudRefs.hudPlayBtn, cache, "hudPlayAria", "aria-label", playLabel);
        if (cache.hudPlayTitle !== playLabel) {
          cache.hudPlayTitle = playLabel;
          hudRefs.hudPlayBtn.title = playLabel;
        }
      }

      if (hudRefs.hudExpandBtn) {
        const openState = panelOpen ? "open" : "closed";
        if (cache.hudExpandState !== openState) {
          cache.hudExpandState = openState;
          hudRefs.hudExpandBtn.dataset.panelState = openState;
          hudRefs.hudExpandBtn.innerHTML = telemetryExpandIconMarkup(panelOpen);
          hudRefs.hudExpandBtn.classList.toggle("is-active", panelOpen);
          hudRefs.hudExpandBtn.setAttribute("aria-expanded", String(panelOpen));
        }
      }
    }
  }

  cache.initialized = true;

  if (state.telemetryHudVisible !== active) {
    state.telemetryHudVisible = active;
    scheduleRouteLabelRender();
  }
}

function updateTelemetrySettingsUi() {
  const srv = state.telemetryServerState || {};
  const port = parseValidUdpPort(srv.udp_port) ?? 49003;
  const portStr = String(port);
  const listening = Boolean(srv.listening);
  if (elements.telemetryUdpPortInput && document.activeElement !== elements.telemetryUdpPortInput && elements.telemetryUdpPortInput.value !== portStr) {
    elements.telemetryUdpPortInput.value = portStr;
  }
  if (elements.telemetryUdpToggleBtn) {
    const nextToggleText = listening
      ? tFallback("settings.telemetryDisable", {}, "停止监听", "Stop UDP")
      : tFallback("settings.telemetryEnable", {}, "启用监听", "Enable UDP");
    if (elements.telemetryUdpToggleBtn.textContent !== nextToggleText) {
      elements.telemetryUdpToggleBtn.textContent = nextToggleText;
    }
    elements.telemetryUdpToggleBtn.classList.toggle("active", listening);
  }
  if (elements.telemetrySettingsStatus) {
    const connected = Boolean(listening && srv.connected && !srv.stale);
    elements.telemetrySettingsStatus.classList.toggle("is-connected", connected);
    const sourceLabel = formatTelemetrySourceBadgeName(srv.source);
    const nextStatusText = listening
      ? (connected
        ? tFallback("settings.telemetryConnected", { port, source: sourceLabel }, "已连接 ({source}) · 127.0.0.1:{port}", "Connected ({source}) · 127.0.0.1:{port}")
        : tFallback("settings.telemetryListening", { port }, "监听中 · 127.0.0.1:{port}（等待数据）", "Listening · 127.0.0.1:{port} (waiting)"))
      : tFallback("settings.telemetryIdlePort", { port }, "未启用 · 端口 {port}", "Disabled · Port {port}");
    if (elements.telemetrySettingsStatus.textContent !== nextStatusText) {
      elements.telemetrySettingsStatus.textContent = nextStatusText;
    }
  }
  const cache = telemetryUiCache;
  const livePortInput = telemetryControlRefs?.livePortInput;
  if (livePortInput && document.activeElement !== livePortInput && livePortInput.value !== portStr) {
    livePortInput.value = portStr;
    if (cache) cache.livePortValue = portStr;
  }
  const liveListenBtn = telemetryControlRefs?.liveListenBtn;
  if (liveListenBtn) {
    const nextLiveText = listening
      ? tFallback("map.telemetry.liveStop", {}, "停止监听", "Stop")
      : tFallback("map.telemetry.liveListen", {}, "启用监听", "Listen");
    if (cache) {
      setTelemetryTextIfDirty(liveListenBtn, cache, "liveListenText", nextLiveText);
      setTelemetryClassIfDirty(liveListenBtn, cache, "liveListening", "is-active", listening);
    } else {
      liveListenBtn.textContent = nextLiveText;
      liveListenBtn.classList.toggle("is-active", listening);
    }
  }
}

function enqueueTelemetryConfigMutation(task) {
  const run = (state.telemetryConfigChain || Promise.resolve()).then(task, task);
  state.telemetryConfigChain = run.catch(() => {});
  return run;
}

function applyTelemetryServerPayload(payload, { fallbackPort = 49003, preserveDraftWhenStopped = true } = {}) {
  const listening = Boolean(payload.listening);
  const serverPort = parseValidUdpPort(payload.udp_port) ?? parseValidUdpPort(fallbackPort) ?? 49003;
  const draftPort = preserveDraftWhenStopped ? parseValidUdpPort(state.telemetryDraftUdpPort) : null;
  const effectivePort = (!listening && draftPort !== null) ? draftPort : serverPort;
  const positionFreshFlag = payload.positionFresh ?? payload.position_fresh;
  const isStale = Boolean(payload.stale === true || positionFreshFlag === false);
  state.telemetryServerState = {
    enabled: listening,
    listening,
    udp_port: effectivePort,
    source: String(payload.source || "none"),
    connected: Boolean(payload.connected === true && !isStale),
    stale: isStale,
  };
}

async function refreshTelemetrySettingsState({ announce = false } = {}) {
  const reqConfigGen = state.telemetryConfigGen || 0;
  const reqSeq = ++state.telemetryStateSeq;
  try {
    const payload = await fetchJson("/api/telemetry/state");
    if (payload && typeof payload === "object") {
      // Guard against out-of-order GET responses overwriting newer POST mutations.
      if (reqConfigGen !== (state.telemetryConfigGen || 0) || reqSeq < (state.telemetryAppliedStateSeq || 0)) {
        return payload;
      }
      state.telemetryAppliedStateSeq = reqSeq;
      applyTelemetryServerPayload(payload, { preserveDraftWhenStopped: true });
      updateTelemetrySettingsUi();
      updateTelemetryUi();
      if (announce) {
        showGlobalToast(elements.telemetrySettingsStatus?.textContent || "", "info");
      }
      return payload;
    }
  } catch (_) {
    // Graceful degradation if endpoint unavailable.
  }
  return null;
}

function configureTelemetryUdp({ enabled, port, clearTrail = false, toggle = false, onlyIfListening = false } = {}) {
  return enqueueTelemetryConfigMutation(async () => {
    const isClearTrailOnly = Boolean(clearTrail && enabled === undefined && !toggle && port === undefined);
    if (isClearTrailOnly) {
      const myGen = ++state.telemetryConfigGen;
      const mySeq = ++state.telemetryStateSeq;
      try {
        // Send clear_trail alone so clearing the trail can NEVER restart a stopped UDP listener.
        const payload = await fetchJson("/api/telemetry/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clear_trail: true }),
        });
        if (payload && typeof payload === "object" && myGen === state.telemetryConfigGen) {
          state.telemetryAppliedStateSeq = Math.max(state.telemetryAppliedStateSeq || 0, mySeq);
          applyTelemetryServerPayload(payload, {
            fallbackPort: state.telemetryServerState?.udp_port ?? 49003,
            preserveDraftWhenStopped: true,
          });
          updateTelemetrySettingsUi();
          if (state.liveTelemetry) {
            state.liveTelemetry.trail = [];
            renderTelemetryOverlay();
          }
          updateTelemetryUi();
          showGlobalToast(
            tFallback("settings.telemetryTrailCleared", {}, "已清空遥测尾迹。", "Telemetry trail cleared."),
            "success",
          );
        }
      } catch (error) {
        showGlobalToast(localizedErrorMessage(error?.message || ""), "error");
      }
      return;
    }

    const rawPort = (port !== undefined && port !== null && String(port).trim() !== "")
      ? port
      : (telemetryControlRefs?.livePortInput?.value
        || elements.telemetryUdpPortInput?.value
        || state.telemetryDraftUdpPort
        || state.telemetryServerState?.udp_port
        || 49003);
    const parsedPort = clampNumber(Number.parseInt(String(rawPort), 10) || 49003, 1024, 65535);
    const currentlyListening = Boolean(state.telemetryServerState?.listening);
    if (onlyIfListening && !currentlyListening) {
      state.telemetryConfigGen += 1;
      state.telemetryAppliedStateSeq = ++state.telemetryStateSeq;
      state.telemetryDraftUdpPort = parsedPort;
      state.telemetryServerState = {
        ...state.telemetryServerState,
        udp_port: parsedPort,
      };
      updateTelemetrySettingsUi();
      updateTelemetryUi();
      return;
    }
    if (onlyIfListening && currentlyListening && parseValidUdpPort(state.telemetryServerState?.udp_port) === parsedPort) {
      return;
    }
    const targetEnabled = toggle
      ? !currentlyListening
      : (enabled === undefined ? currentlyListening : Boolean(enabled));
    const myGen = ++state.telemetryConfigGen;
    const mySeq = ++state.telemetryStateSeq;
    try {
      const requestBody = {
        enabled: targetEnabled,
        port: parsedPort,
      };
      if (clearTrail) {
        requestBody.clear_trail = true;
      }
      const payload = await fetchJson("/api/telemetry/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      if (payload && typeof payload === "object" && myGen === state.telemetryConfigGen) {
        state.telemetryAppliedStateSeq = Math.max(state.telemetryAppliedStateSeq || 0, mySeq);
        state.telemetryDraftUdpPort = null;
        applyTelemetryServerPayload(payload, {
          fallbackPort: parsedPort,
          preserveDraftWhenStopped: false,
        });
        updateTelemetrySettingsUi();
        if (clearTrail && state.liveTelemetry) {
          state.liveTelemetry.trail = [];
          renderTelemetryOverlay();
        }
        updateTelemetryUi();
        showGlobalToast(
          clearTrail
            ? tFallback("settings.telemetryTrailCleared", {}, "已清空遥测尾迹。", "Telemetry trail cleared.")
            : (state.telemetryServerState.listening
              ? tFallback("settings.telemetryStarted", { port: state.telemetryServerState.udp_port }, "已开启本机 UDP 监听 (127.0.0.1:{port})。", "Local UDP telemetry enabled on 127.0.0.1:{port}.")
              : tFallback("settings.telemetryStopped", {}, "已停止本机 UDP 监听。", "Local UDP telemetry stopped.")),
          "success",
        );
      }
    } catch (error) {
      showGlobalToast(localizedErrorMessage(error?.message || ""), "error");
    }
  });
}

function maybeFollowTelemetryPosition(lat, lon, headingDeg = null, { force = false } = {}) {
  if (!force && !state.telemetryFollow) return;
  const now = performance.now();
  if (!force && now - (state.telemetryLastFollowPanAt || 0) < 420) return;
  if (!force && now < (state.recentMapGestureUntil || 0)) return;
  let targetLatLng = L.latLng(lat, lon);
  const directHeading = parseNullableNumber(headingDeg);
  const effectiveHeading = directHeading !== null
    ? directHeading
    : parseNullableNumber(state.liveTelemetry?.heading_deg);
  if (state.telemetryLookAhead && effectiveHeading !== null) {
    const zoom = map.getZoom();
    const size = map.getSize();
    const offsetPx = Math.min(size.x || 0, size.y || 0) * 0.2;
    if (offsetPx > 4) {
      const rad = (effectiveHeading * Math.PI) / 180;
      const vx = Math.sin(rad);
      const vy = -Math.cos(rad);
      const ownshipPt = map.project(targetLatLng, zoom);
      const shifted = map.unproject(
        L.point(ownshipPt.x + vx * offsetPx, ownshipPt.y + vy * offsetPx),
        zoom,
      );
      targetLatLng = L.latLng(clampNumber(shifted.lat, -82, 82), shifted.lng);
    }
  }
  state.telemetryLastFollowPanAt = now;
  state.programmaticMapViewUntil = now + 500;
  map.panTo(targetLatLng, { animate: true, duration: force ? 0.28 : 0.32, noMoveStart: true });
}

function syncTelemetryToCalculate({ force = false } = {}) {
  const now = performance.now();
  if (!force && now - (state.telemetryLastCalcSyncAt || 0) < 480) return;
  state.telemetryLastCalcSyncAt = now;
  scheduleCalculateRender(40);
}

function clearTelemetryExpiryTimer() {
  if (state.telemetryExpiryTimer) {
    window.clearTimeout(state.telemetryExpiryTimer);
    state.telemetryExpiryTimer = 0;
  }
}

function armTelemetryExpiryTimer(delayMs = TELEMETRY_STALE_EXPIRY_MS) {
  clearTelemetryExpiryTimer();
  state.telemetryExpiryTimer = window.setTimeout(() => {
    state.telemetryExpiryTimer = 0;
    if (state.telemetryMode === "live" && state.liveTelemetry?.mode === "live" && state.liveTelemetry.active) {
      markLiveTelemetryStale({ reason: "timeout" });
    }
  }, delayMs);
}

function markLiveTelemetryStale({ reason = "stale" } = {}) {
  clearTelemetryExpiryTimer();
  const prev = state.liveTelemetry;
  if (prev && prev.mode === "live") {
    state.liveTelemetry = {
      ...prev,
      active: false,
      connected: false,
      stale: true,
      positionFresh: false,
      staleReason: reason,
    };
  }
  if (state.telemetryServerState) {
    state.telemetryServerState = {
      ...state.telemetryServerState,
      connected: false,
      stale: true,
    };
  }
  state.telemetryRouteProgressNm = null;
  renderTelemetryOverlay();
  updateTelemetrySettingsUi();
  updateTelemetryUi();
  syncTelemetryToCalculate({ force: true });
}

function stopTelemetry({ silent = false } = {}) {
  if (state.telemetryPollTimer) {
    window.clearInterval(state.telemetryPollTimer);
    state.telemetryPollTimer = 0;
  }
  if (state.telemetryDemoTimer) {
    window.clearInterval(state.telemetryDemoTimer);
    state.telemetryDemoTimer = 0;
  }
  clearTelemetryExpiryTimer();
  state.telemetryPollInFlight = 0;
  state.telemetryMode = "off";
  state.telemetryDemoPaused = false;
  state.telemetryDemoProgressNm = 0;
  state.telemetryDemoTotalNm = 0;
  state.telemetryDemoTrail = [];
  state.telemetryLastFreshPollMs = 0;
  state.telemetryConsecutivePollFailures = 0;
  state.telemetryRouteProgressNm = null;
  state.liveTelemetry = null;
  telemetryLayerGroup.clearLayers();
  setLayerGroupVisible(telemetryLayerGroup, false);
  updateTelemetryUi();
  scheduleCalculateRender(40);
  if (!silent) {
    setStatus(tFallback("map.telemetry.stoppedMsg", {}, "已停止跟飞。", "Moving map stopped."));
  }
}

async function pollLiveTelemetryOnce() {
  if (state.telemetryMode !== "live" || state.telemetryPollInFlight) return;
  const reqConfigGen = state.telemetryConfigGen || 0;
  const reqSeq = ++state.telemetryStateSeq;
  state.telemetryPollInFlight = reqSeq;
  // A previous Live session may resolve (or fail) after a stop and restart.
  // Neither its position nor its cleanup belongs to the new poll.
  const isCurrent = () => state.telemetryPollInFlight === reqSeq
    && state.telemetryConfigGen === reqConfigGen && reqSeq >= state.telemetryAppliedStateSeq;
  try {
    const res = await fetch(apiResourceUrl("/api/telemetry/state"), runtime.authorizeFetchOptions());
    if (!isCurrent()) return;
    if (!res.ok) {
      state.telemetryConsecutivePollFailures = (state.telemetryConsecutivePollFailures || 0) + 1;
      if (state.telemetryMode === "live" && (state.liveTelemetry?.active || state.liveTelemetry?.connected || state.telemetryServerState?.connected)) {
        markLiveTelemetryStale({ reason: "poll_http_error" });
      }
      return;
    }
    const payload = await res.json();
    if (!isCurrent() || !payload || typeof payload !== "object") return;
    state.telemetryAppliedStateSeq = reqSeq;
    applyTelemetryServerPayload(payload, { preserveDraftWhenStopped: true });
    updateTelemetrySettingsUi();
    const lat = parseNullableNumber(payload.lat);
    const lon = parseNullableNumber(payload.lon);
    const hasCoords = lat !== null && lon !== null;
    const positionFreshFlag = payload.positionFresh ?? payload.position_fresh;
    const staleFlag = payload.stale;
    const isFreshLive = Boolean(
      hasCoords
      && payload.active !== false
      && payload.connected === true
      && staleFlag !== true
      && positionFreshFlag !== false
    );
    if (isFreshLive) {
      state.telemetryLastFreshPollMs = performance.now();
      state.telemetryConsecutivePollFailures = 0;
      armTelemetryExpiryTimer();
      state.liveTelemetry = {
        active: true,
        connected: true,
        stale: false,
        positionFresh: true,
        mode: "live",
        source: payload.source || "udp",
        lat,
        lon,
        altitude_ft: parseNullableNumber(payload.altitude_ft),
        heading_deg: parseNullableNumber(payload.heading_deg),
        ground_speed_kt: parseNullableNumber(payload.ground_speed_kt),
        vertical_speed_fpm: parseNullableNumber(payload.vertical_speed_fpm),
        updated_at: payload.updated_at || new Date().toISOString(),
        position_updated_at: payload.positionUpdatedAt ?? payload.position_updated_at ?? payload.updated_at ?? null,
        trail: Array.isArray(payload.trail) ? payload.trail : [],
      };
      renderTelemetryOverlay();
      maybeFollowTelemetryPosition(state.liveTelemetry.lat, state.liveTelemetry.lon, state.liveTelemetry.heading_deg);
      syncTelemetryToCalculate();
      updateTelemetryUi();
    } else if (state.liveTelemetry?.mode === "live" || state.telemetryServerState?.connected) {
      markLiveTelemetryStale({ reason: staleFlag === true || positionFreshFlag === false ? "stale" : "disconnected" });
    } else {
      updateTelemetryUi();
    }
  } catch (_) {
    if (!isCurrent()) return;
    state.telemetryConsecutivePollFailures = (state.telemetryConsecutivePollFailures || 0) + 1;
    if (state.telemetryMode === "live" && (state.liveTelemetry?.active || state.liveTelemetry?.connected || state.telemetryServerState?.connected)) {
      markLiveTelemetryStale({ reason: "poll_exception" });
    }
  } finally {
    if (state.telemetryPollInFlight === reqSeq) state.telemetryPollInFlight = 0;
  }
}

function startLiveTelemetry() {
  if (flightLog?.blockTelemetry()) return;
  stopTelemetry({ silent: true });
  state.telemetryMode = "live";
  state.telemetryPanelOpen = true;
  state.telemetryFollow = true;
  updateTelemetryUi();
  pollLiveTelemetryOnce();
  state.telemetryPollTimer = window.setInterval(pollLiveTelemetryOnce, 750);
  setStatus(tFallback("map.telemetry.liveStarted", {}, "已开启实时遥测轮询，等待模拟器位置数据。", "Live telemetry polling started; waiting for simulator position."));
}

function buildDemoRouteTrack() {
  const rawPoints = state.currentRoutePayload?.points || [];
  if (rawPoints.length < 2) return null;
  const pts = withDisplayLongitudes(rawPoints);
  const cumulativeNm = [0];
  for (let i = 1; i < pts.length; i += 1) {
    const seg = Math.max(0.01, greatCircleDistanceNm(pts[i - 1], pts[i]));
    cumulativeNm.push(cumulativeNm[i - 1] + seg);
  }
  return {
    points: pts,
    cumulativeNm,
    totalNm: cumulativeNm[cumulativeNm.length - 1],
  };
}

function tickDemoFlight() {
  if (state.telemetryMode !== "demo" || state.telemetryDemoPaused) return;
  const track = buildDemoRouteTrack();
  if (!track || track.totalNm <= 0.1) {
    stopTelemetry({ silent: true });
    return;
  }
  state.telemetryDemoTotalNm = track.totalNm;
  const now = performance.now();
  const dtSec = Math.min(0.5, Math.max(0.04, (now - (state.telemetryDemoLastTickMs || now)) / 1000));
  state.telemetryDemoLastTickMs = now;

  const cruiseAltFt = Number(state.calculateCruiseAltitudeFt) || 32000;
  const depElevFt = Number(state.departureAirport?.elevation) || 200;
  const arrElevFt = Number(state.arrivalAirport?.elevation) || 200;
  const descentRate = Math.max(800, Number(state.calculateDescentRateFpm) || 1500);
  const climbDistNm = Math.min(track.totalNm * 0.35, Math.max(12, ((cruiseAltFt - depElevFt) / 1000) * 2.6));
  const descentDistNm = Math.min(track.totalNm * 0.4, Math.max(12, ((cruiseAltFt - arrElevFt) / 1000) * 3.1));
  const todNm = Math.max(climbDistNm, track.totalNm - descentDistNm);

  let altFt = cruiseAltFt;
  let vsFpm = 0;
  if (state.telemetryDemoProgressNm < climbDistNm) {
    const frac = clampNumber(state.telemetryDemoProgressNm / climbDistNm, 0, 1);
    altFt = depElevFt + (cruiseAltFt - depElevFt) * frac;
    vsFpm = 1800;
  } else if (state.telemetryDemoProgressNm > todNm) {
    const frac = clampNumber((state.telemetryDemoProgressNm - todNm) / Math.max(1, track.totalNm - todNm), 0, 1);
    altFt = cruiseAltFt - (cruiseAltFt - arrElevFt) * frac;
    vsFpm = -descentRate;
  }

  const gsKt = Math.round(230 + clampNumber(altFt / 32000, 0, 1) * 225);
  state.telemetryDemoProgressNm += (gsKt / 3600) * dtSec * (Number(state.telemetryDemoSpeed) || 8);

  if (state.telemetryDemoProgressNm >= track.totalNm) {
    state.telemetryDemoProgressNm = track.totalNm;
    state.telemetryRouteProgressNm = track.totalNm;
    const endPt = track.points[track.points.length - 1];
    state.liveTelemetry = {
      active: true,
      connected: true,
      stale: false,
      positionFresh: true,
      mode: "demo",
      source: "demo",
      lat: Number(endPt.lat),
      lon: normalizeLongitude(Number(endPt.lon)),
      altitude_ft: arrElevFt,
      heading_deg: parseNullableNumber(state.liveTelemetry?.heading_deg),
      ground_speed_kt: 135,
      vertical_speed_fpm: 0,
      demo_progress_nm: track.totalNm,
      updated_at: new Date().toISOString(),
      trail: state.telemetryDemoTrail.slice(),
    };
    renderTelemetryOverlay();
    state.telemetryDemoPaused = true;
    updateTelemetryUi();
    syncTelemetryToCalculate({ force: true });
    showGlobalToast(tFallback("map.telemetry.demoArrived", {}, "演示飞行已抵达目的地。", "Demo flight reached destination."), "success");
    return;
  }

  let segIdx = 0;
  for (let i = 1; i < track.cumulativeNm.length; i += 1) {
    if (track.cumulativeNm[i] >= state.telemetryDemoProgressNm) {
      segIdx = i - 1;
      break;
    }
  }
  const startPt = track.points[segIdx];
  const endPt = track.points[Math.min(track.points.length - 1, segIdx + 1)];
  const segStart = track.cumulativeNm[segIdx];
  const segLen = Math.max(0.001, track.cumulativeNm[segIdx + 1] - segStart);
  const ratio = clampNumber((state.telemetryDemoProgressNm - segStart) / segLen, 0, 1);
  const lat = Number(startPt.lat) + (Number(endPt.lat) - Number(startPt.lat)) * ratio;
  const lon = normalizeLongitude(Number(startPt.lon) + (Number(endPt.lon) - Number(startPt.lon)) * ratio);
  const heading = initialBearingDeg(startPt, endPt);

  const lastTrail = state.telemetryDemoTrail[state.telemetryDemoTrail.length - 1];
  if (!lastTrail || greatCircleDistanceNm({ lat: lastTrail[0], lon: lastTrail[1] }, { lat, lon }) >= 1.2) {
    state.telemetryDemoTrail.push([lat, lon, Math.round(altFt)]);
    if (state.telemetryDemoTrail.length > 600) {
      state.telemetryDemoTrail.shift();
    }
  }

  state.telemetryRouteProgressNm = state.telemetryDemoProgressNm;
  state.liveTelemetry = {
    active: true,
    connected: true,
    stale: false,
    positionFresh: true,
    mode: "demo",
    source: "demo",
    lat,
    lon,
    altitude_ft: Math.round(altFt),
    heading_deg: heading,
    ground_speed_kt: gsKt,
    vertical_speed_fpm: Math.round(vsFpm),
    demo_progress_nm: state.telemetryDemoProgressNm,
    updated_at: new Date().toISOString(),
    trail: state.telemetryDemoTrail,
  };
  renderTelemetryOverlay();
  maybeFollowTelemetryPosition(lat, lon, heading);
  updateTelemetryUi();
  syncTelemetryToCalculate();
}

function startDemoFlight() {
  if (flightLog?.blockTelemetry()) return;
  const track = buildDemoRouteTrack();
  if (!track) {
    showGlobalToast(
      tFallback("map.telemetry.demoNoRoute", {}, "请先生成一条航路，再启动离线演示飞行。", "Build a route first to start offline demo playback."),
      "warning",
    );
    return;
  }
  stopTelemetry({ silent: true });
  state.telemetryMode = "demo";
  state.telemetryPanelOpen = true;
  state.telemetryFollow = true;
  state.telemetryDemoPaused = false;
  state.telemetryDemoProgressNm = 0;
  state.telemetryDemoTotalNm = track.totalNm;
  state.telemetryDemoLastTickMs = performance.now();
  const firstPt = track.points[0];
  state.telemetryDemoTrail = [[Number(firstPt.lat), normalizeLongitude(Number(firstPt.lon)), Number(state.departureAirport?.elevation) || 200]];
  tickDemoFlight();
  state.telemetryDemoTimer = window.setInterval(tickDemoFlight, 120);
  updateTelemetryUi();
  setStatus(tFallback("map.telemetry.demoStarted", {}, "已启动沿当前航路的离线演示飞行。", "Offline demo playback started along the active route."));
}

function createTelemetryControl() {
  const control = L.control({ position: "bottomright" });
  control.onAdd = () => {
    const container = L.DomUtil.create("div", "leaflet-control telemetry-floating-control");
    telemetryControlContainer = container;
    container.innerHTML = `
      <div id="telemetryPanel" class="telemetry-panel" role="dialog" aria-modal="false" aria-labelledby="telemetryPanelTitle" hidden>
        <div class="telemetry-panel-head">
          <div class="telemetry-panel-title-wrap">
            <strong id="telemetryPanelTitle">${escapeHtml(tFallback("map.telemetry.title", {}, "实时跟飞", "Moving Map"))}</strong>
            <span id="telemetryStatusBadge" class="telemetry-status-badge" data-telemetry-state="idle">${escapeHtml(tFallback("map.telemetry.statusIdle", {}, "待机", "Idle"))}</span>
          </div>
          <button type="button" id="telemetryCloseBtn" class="telemetry-close-btn" aria-label="${escapeHtml(tFallback("map.telemetry.close", {}, "关闭", "Close"))}">×</button>
        </div>
        <div class="telemetry-mode-group" role="group" aria-labelledby="telemetryPanelTitle">
          <button type="button" data-telemetry-mode="live" aria-pressed="false">${escapeHtml(tFallback("map.telemetry.modeLive", {}, "模拟器", "Live Sim"))}</button>
          <button type="button" data-telemetry-mode="demo" aria-pressed="false">${escapeHtml(tFallback("map.telemetry.modeDemo", {}, "演示飞行", "Demo"))}</button>
          <button type="button" data-telemetry-mode="off" class="is-active" aria-pressed="true">${escapeHtml(tFallback("map.telemetry.modeOff", {}, "关闭", "Off"))}</button>
        </div>
        <div class="telemetry-metrics-grid">
          <div class="telemetry-metric"><span data-telemetry-label="gs">GS</span><strong id="telemetryReadoutGs">--</strong></div>
          <div class="telemetry-metric"><span data-telemetry-label="alt">ALT</span><strong id="telemetryReadoutAlt">--</strong></div>
          <div class="telemetry-metric"><span data-telemetry-label="hdg">HDG</span><strong id="telemetryReadoutHdg">--</strong></div>
          <div class="telemetry-metric"><span data-telemetry-label="vs">VS</span><strong id="telemetryReadoutVs">--</strong></div>
          <div class="telemetry-metric"><span data-telemetry-label="tod">TOD</span><strong id="telemetryReadoutTod">--</strong></div>
          <div class="telemetry-metric"><span data-telemetry-label="src">SRC</span><strong id="telemetryReadoutSrc">--</strong></div>
        </div>
        <div class="telemetry-toggles-row">
          <button type="button" id="telemetryFollowBtn" class="telemetry-chip-btn is-active" aria-pressed="true"></button>
          <button type="button" id="telemetryLookAheadBtn" class="telemetry-chip-btn is-active" aria-pressed="true"></button>
          <button type="button" id="telemetryTrailBtn" class="telemetry-chip-btn is-active" aria-pressed="true"></button>
          <button type="button" id="telemetryVectorBtn" class="telemetry-chip-btn is-active" aria-pressed="true"></button>
          <button type="button" id="telemetryClearTrailBtn" class="telemetry-chip-btn telemetry-chip-ghost"></button>
        </div>
        <div id="telemetryDemoControls" class="telemetry-context-box" hidden>
          <div class="telemetry-demo-actions">
            <button type="button" id="telemetryDemoPlayBtn" class="telemetry-action-btn"></button>
            <button type="button" id="telemetryDemoResetBtn" class="telemetry-action-btn"></button>
            <div class="telemetry-speed-group">
              <button type="button" data-telemetry-speed="1" aria-pressed="false">1×</button>
              <button type="button" data-telemetry-speed="4" aria-pressed="false">4×</button>
              <button type="button" data-telemetry-speed="8" class="is-active" aria-pressed="true">8×</button>
              <button type="button" data-telemetry-speed="20" aria-pressed="false">20×</button>
            </div>
          </div>
          <div class="telemetry-progress-wrap">
            <span id="telemetryDemoProgressText"></span>
            <div class="telemetry-progress-track">
              <div id="telemetryDemoProgressFill" class="telemetry-progress-fill" style="width: 0%;"></div>
            </div>
          </div>
        </div>
        <div id="telemetryLiveControls" class="telemetry-context-box" hidden>
          <div class="telemetry-live-row">
            <span class="telemetry-host-pill">127.0.0.1</span>
            <input id="telemetryLivePortInput" type="number" min="1024" max="65535" step="1" value="49003" inputmode="numeric" aria-label="UDP Port" />
            <button type="button" id="telemetryLiveListenBtn"></button>
          </div>
          <details class="telemetry-setup-guide">
            <summary id="telemetrySetupSummary"></summary>
            <div class="telemetry-setup-body" id="telemetrySetupBody"></div>
          </details>
        </div>
      </div>
      <button id="telemetryToggleBtn" class="telemetry-toggle-btn" type="button" aria-expanded="false" aria-controls="telemetryPanel">
        <span class="telemetry-toggle-icon" aria-hidden="true">${telemetryTriggerIconMarkup()}</span>
        <span class="telemetry-status-dot" id="telemetryStatusDot" data-telemetry-state="idle"></span>
      </button>
    `;

    ensureTelemetryHudStrip();

    const refs = {
      container,
      toggleBtn: container.querySelector("#telemetryToggleBtn"),
      statusDot: container.querySelector("#telemetryStatusDot"),
      panel: container.querySelector("#telemetryPanel"),
      titleNode: container.querySelector("#telemetryPanelTitle"),
      badgeNode: container.querySelector("#telemetryStatusBadge"),
      closeBtn: container.querySelector("#telemetryCloseBtn"),
      modeButtons: Array.from(container.querySelectorAll("[data-telemetry-mode]")).map((el) => ({
        el,
        mode: el.dataset.telemetryMode,
      })),
      metricLabelNodes: Array.from(container.querySelectorAll("[data-telemetry-label]")).map((el) => ({
        el,
        key: el.dataset.telemetryLabel,
      })),
      gsNode: container.querySelector("#telemetryReadoutGs"),
      altNode: container.querySelector("#telemetryReadoutAlt"),
      hdgNode: container.querySelector("#telemetryReadoutHdg"),
      vsNode: container.querySelector("#telemetryReadoutVs"),
      todNode: container.querySelector("#telemetryReadoutTod"),
      srcNode: container.querySelector("#telemetryReadoutSrc"),
      followBtn: container.querySelector("#telemetryFollowBtn"),
      lookAheadBtn: container.querySelector("#telemetryLookAheadBtn"),
      trailBtn: container.querySelector("#telemetryTrailBtn"),
      vectorBtn: container.querySelector("#telemetryVectorBtn"),
      clearTrailBtn: container.querySelector("#telemetryClearTrailBtn"),
      demoControls: container.querySelector("#telemetryDemoControls"),
      demoPlayBtn: container.querySelector("#telemetryDemoPlayBtn"),
      demoResetBtn: container.querySelector("#telemetryDemoResetBtn"),
      speedButtons: Array.from(container.querySelectorAll("[data-telemetry-speed]")).map((el) => ({
        el,
        speed: Number(el.dataset.telemetrySpeed),
      })),
      demoProgressText: container.querySelector("#telemetryDemoProgressText"),
      demoProgressFill: container.querySelector("#telemetryDemoProgressFill"),
      liveControls: container.querySelector("#telemetryLiveControls"),
      livePortInput: container.querySelector("#telemetryLivePortInput"),
      liveListenBtn: container.querySelector("#telemetryLiveListenBtn"),
      setupSummary: container.querySelector("#telemetrySetupSummary"),
      setupBody: container.querySelector("#telemetrySetupBody"),
    };
    telemetryControlRefs = refs;
    telemetryUiCache = Object.create(null);

    refs.toggleBtn?.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleTelemetryPanelOpen();
    });
    refs.closeBtn?.addEventListener("click", (event) => {
      event.stopPropagation();
      setTelemetryPanelOpen(false, { restoreFocus: true });
    });
    refs.modeButtons.forEach(({ el: btn, mode: nextMode }) => {
      btn.addEventListener("click", () => {
        if (nextMode === "live") {
          startLiveTelemetry();
        } else if (nextMode === "demo") {
          startDemoFlight();
        } else {
          stopTelemetry();
        }
      });
    });
    refs.followBtn?.addEventListener("click", () => {
      const nextFollow = !state.telemetryFollow;
      state.telemetryFollow = nextFollow;
      const lat = parseNullableNumber(state.liveTelemetry?.lat);
      const lon = parseNullableNumber(state.liveTelemetry?.lon);
      if (nextFollow && state.liveTelemetry?.active && !state.liveTelemetry?.stale && lat !== null && lon !== null) {
        maybeFollowTelemetryPosition(
          lat,
          lon,
          parseNullableNumber(state.liveTelemetry.heading_deg),
          { force: true },
        );
      }
      updateTelemetryUi();
    });
    refs.lookAheadBtn?.addEventListener("click", () => {
      state.telemetryLookAhead = !state.telemetryLookAhead;
      const lat = parseNullableNumber(state.liveTelemetry?.lat);
      const lon = parseNullableNumber(state.liveTelemetry?.lon);
      if (state.telemetryFollow && state.liveTelemetry?.active && !state.liveTelemetry?.stale && lat !== null && lon !== null) {
        maybeFollowTelemetryPosition(
          lat,
          lon,
          parseNullableNumber(state.liveTelemetry.heading_deg),
          { force: true },
        );
      }
      updateTelemetryUi();
    });
    refs.trailBtn?.addEventListener("click", () => {
      state.telemetryShowTrail = !state.telemetryShowTrail;
      renderTelemetryOverlay();
      updateTelemetryUi();
    });
    refs.vectorBtn?.addEventListener("click", () => {
      state.telemetryShowVector = !state.telemetryShowVector;
      renderTelemetryOverlay();
      updateTelemetryUi();
    });
    refs.clearTrailBtn?.addEventListener("click", () => {
      clearActiveTelemetryTrail().catch(setErrorStatus);
    });
    refs.demoPlayBtn?.addEventListener("click", () => {
      toggleDemoPlayback();
    });
    refs.demoResetBtn?.addEventListener("click", () => {
      startDemoFlight();
    });
    refs.speedButtons.forEach(({ el: btn, speed: parsed }) => {
      btn.addEventListener("click", () => {
        if (!Number.isFinite(parsed) || parsed <= 0) return;
        state.telemetryDemoSpeed = parsed;
        updateTelemetryUi();
      });
    });

    const livePortInput = refs.livePortInput;
    let lastSubmittedLivePort = "";
    livePortInput?.addEventListener("input", () => {
      lastSubmittedLivePort = "";
    });
    livePortInput?.addEventListener("change", () => {
      const currentVal = String(livePortInput.value || "").trim();
      if (lastSubmittedLivePort && lastSubmittedLivePort === currentVal) {
        return;
      }
      configureTelemetryUdp({ port: currentVal, onlyIfListening: true }).catch(setErrorStatus);
    });
    livePortInput?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (event.isComposing || event.keyCode === 229) return;
        const currentVal = String(livePortInput.value || "").trim();
        lastSubmittedLivePort = currentVal;
        configureTelemetryUdp({ port: currentVal }).catch(setErrorStatus);
      }
    });
    refs.liveListenBtn?.addEventListener("click", () => {
      const currentVal = String(livePortInput?.value || "").trim();
      lastSubmittedLivePort = currentVal;
      configureTelemetryUdp({ toggle: true, port: currentVal }).catch(setErrorStatus);
    });

    updateTelemetryUi();
    L.DomEvent.disableClickPropagation(container);
    L.DomEvent.disableScrollPropagation(container);
    return container;
  };
  return control;
}

/**
 * 功能：确保离线地图管理弹窗 DOM 已创建。
 * 输入：无。
 * 输出：离线地图管理弹窗根节点。
 */
function ensureOfflineMapModal() {
  if (offlineMapModalElement) {
    return offlineMapModalElement;
  }
  offlineMapModalElement = document.createElement("div");
  offlineMapModalElement.id = "offlineMapModal";
  offlineMapModalElement.className = "offline-map-modal hidden";
  offlineMapModalElement.innerHTML = `
    <div class="offline-map-backdrop" data-offline-close="true"></div>
    <section class="offline-map-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(t("offline.modalAria"))}">
      <header class="offline-map-head">
        <div>
          <div class="offline-map-kicker">${escapeHtml(t("offline.modalKicker"))}</div>
          <h2>${escapeHtml(t("offline.modalTitle"))}</h2>
          <p>${escapeHtml(t("offline.modalDescription"))}</p>
        </div>
        <button type="button" class="offline-map-close" data-offline-close="true" aria-label="${escapeHtml(t("offline.modalClose"))}">&times;</button>
      </header>
      <div class="offline-map-tabs" role="tablist">
        <button type="button" class="offline-map-tab active" role="tab" aria-selected="true" data-offline-tab="manage">${escapeHtml(t("offline.tabManage"))}</button>
        <button type="button" class="offline-map-tab" role="tab" aria-selected="false" data-offline-tab="download">${escapeHtml(t("offline.tabDownload"))}</button>
      </div>
      <div class="offline-map-panels">
        <div id="offlineMapManagePanel" class="offline-map-panel"></div>
        <div id="offlineMapDownloadPanel" class="offline-map-panel hidden"></div>
      </div>
    </section>
  `;
  offlineMapModalElement.addEventListener("click", handleOfflineModalClick);
  offlineMapModalElement.addEventListener("input", handleOfflineDownloadFormChange);
  offlineMapModalElement.addEventListener("change", handleOfflineDownloadFormChange);
  offlineMapModalElement.addEventListener("submit", handleOfflineDownloadSubmit);
  offlineMapModalElement.addEventListener("keydown", handleOfflineModalKeydown);
  document.body.appendChild(offlineMapModalElement);
  return offlineMapModalElement;
}

function offlineModalFocusableElements() {
  const dialog = offlineMapModalElement?.querySelector(".offline-map-dialog");
  if (!dialog) {
    return [];
  }
  return Array.from(dialog.querySelectorAll(
    'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )).filter((element) => (
    element instanceof HTMLElement
    && !element.closest(".hidden")
    && element.offsetParent !== null
  ));
}

function handleOfflineModalKeydown(event) {
  if (!offlineMapModalElement || offlineMapModalElement.classList.contains("hidden")) {
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeOfflineMapManager();
    return;
  }
  if (event.key !== "Tab") {
    return;
  }
  const focusables = offlineModalFocusableElements();
  if (!focusables.length) {
    event.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (event.shiftKey) {
    if (active === first || !offlineMapModalElement.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !offlineMapModalElement.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * 功能：打开离线地图管理弹窗并刷新资源状态。
 * 输入：无。
 * 输出：无返回值；显示弹窗并触发状态请求。
 */
function openOfflineMapManager() {
  const wasHidden = !offlineMapModalElement || offlineMapModalElement.classList.contains("hidden");
  if (wasHidden && document.activeElement instanceof HTMLElement) {
    offlineMapModalTriggerElement = document.activeElement;
  }
  const modal = ensureOfflineMapModal();
  modal.classList.remove("hidden");
  renderOfflineMapModal();
  if (wasHidden) {
    window.requestAnimationFrame(() => {
      const target = modal.querySelector(".offline-map-tab.active") || modal.querySelector(".offline-map-close");
      target?.focus?.({ preventScroll: true });
    });
  }
  refreshOfflineMapStatus().catch(setErrorStatus);
}

/**
 * 功能：关闭离线地图管理弹窗。
 * 输入：无。
 * 输出：无返回值；隐藏弹窗并停止界面轮询。
 */
function closeOfflineMapManager() {
  const wasVisible = Boolean(offlineMapModalElement && !offlineMapModalElement.classList.contains("hidden"));
  setOfflineBoundsSelecting(false);
  offlineMapModalElement?.classList.add("hidden");
  window.clearTimeout(state.offlineMapPollTimer);
  state.offlineMapPollTimer = 0;
  if (wasVisible && offlineMapModalTriggerElement?.isConnected) {
    try {
      offlineMapModalTriggerElement.focus({ preventScroll: true });
    } catch (_error) {
      offlineMapModalTriggerElement.focus();
    }
  }
  offlineMapModalTriggerElement = null;
}

/**
 * 功能：切换离线地图管理弹窗中的标签页。
 * 输入：tab 为 `manage` 或 `download`。
 * 输出：无返回值；更新弹窗内容区显隐。
 */
function setOfflineMapManagerTab(tab) {
  state.offlineMapManagerTab = tab === "download" ? "download" : "manage";
  renderOfflineMapModal();
}

/**
 * 功能：把字节数格式化为便于阅读的大小文本。
 * 输入：bytes 为文件大小字节数。
 * 输出：格式化后的字符串。
 */
function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB"];
  let size = value;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size >= 10 || unitIndex === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unitIndex]}`;
}

function offlineProviderLabel(resource = {}) {
  if (String(resource.provider || "").toLowerCase() === "local_import") {
    return t("offline.localResource");
  }
  return resource.provider_label || resource.provider || t("offline.unknownProvider");
}

/**
 * 功能：更新 Settings 中的离线地图摘要。
 * 输入：status 为离线地图 API 返回值。
 * 输出：无返回值；只刷新设置页文本，不重建地图。
 */
function updateOfflineMapSettingsSummary(status = state.offlineMapStatus) {
  if (!elements.offlineMapSummaryTitle || !elements.offlineMapSummaryText) {
    return;
  }
  if (!status) {
    elements.offlineMapSummaryTitle.textContent = t("offline.unread");
    elements.offlineMapSummaryText.textContent = t("offline.refreshPrompt");
    return;
  }
  const resources = status.resources || [];
  const active = activeOfflineResource(status);
  const job = status.download_job;
  if (job?.running) {
    const downloaded = formatCount(job.downloaded || 0);
    const total = formatCount(job.total || 0);
    elements.offlineMapSummaryTitle.textContent = t("offline.downloadingTitle", { name: job.name || t("offline.defaultName") });
    elements.offlineMapSummaryText.textContent = t("offline.downloadSummary", { downloaded, total, size: formatBytes(job.bytes_downloaded) });
    return;
  }
  if (active) {
    elements.offlineMapSummaryTitle.textContent = t("offline.enabledTitle", { name: active.name });
    elements.offlineMapSummaryText.textContent = t("offline.enabledSummary", {
      provider: offlineProviderLabel(active),
      kind: offlineKindLabel(active.kind),
      size: formatBytes(active.size_bytes),
      count: formatCount(active.tile_count || 0),
    });
    return;
  }
  elements.offlineMapSummaryTitle.textContent = resources.length ? t("offline.notEnabled") : t("offline.noResources");
  elements.offlineMapSummaryText.textContent = resources.length
    ? t("offline.foundResources", { count: resources.length })
    : t("offline.noResourcesHint");
}

/**
 * 功能：从 Settings 打开离线地图管理器。
 * 输入：tab 为 manage 或 download。
 * 输出：无返回值；先切换到设置语境，再打开原有管理弹窗。
 */
function openOfflineMapManagerFromSettings(tab = "manage") {
  state.offlineMapManagerTab = tab === "download" ? "download" : "manage";
  openOfflineMapManager();
}

/**
 * 功能：更新 Settings 中的在线地图缓存摘要。
 * 输入：payload 为 `/api/map-cache/status` 或 clear 返回值。
 * 输出：无返回值；显示文件数、大小和后台请求状态。
 */
function updateMapCacheSummary(payload = state.mapCacheStatus) {
  if (!elements.mapCacheSummaryTitle || !elements.mapCacheSummaryText) {
    return;
  }
  if (!payload) {
    elements.mapCacheSummaryTitle.textContent = t("settings.mapCache");
    elements.mapCacheSummaryText.textContent = t("cache.unread");
    return;
  }
  const sizeText = formatBytes(payload.size_bytes);
  const fileCount = formatCount(payload.file_count || 0);
  const pending = Number(payload.pending_count || 0);
  const failed = Number(payload.failed_count || 0);
  elements.mapCacheSummaryTitle.textContent = currentLanguage() === "zh-Hans"
    ? `${sizeText} · ${fileCount} 个文件`
    : `${sizeText} · ${fileCount} files`;
  elements.mapCacheSummaryText.textContent = t("cache.summary", { pending, failed });
}

/**
 * 功能：刷新在线地图缓存状态。
 * 输入：announce 表示是否写入 Plan 状态栏。
 * 输出：Promise，解析为缓存 payload。
 */
async function refreshMapCacheStatus({ announce = false } = {}) {
  const payload = await fetchJson("/api/map-cache/status");
  state.mapCacheStatus = payload;
  updateMapCacheSummary(payload);
  if (announce) {
    setStatus(t("cache.status", { size: formatBytes(payload.size_bytes), count: formatCount(payload.file_count || 0) }));
  }
  return payload;
}

/**
 * 功能：清理在线地图缓存并刷新地形底图 URL。
 * 输入：无。
 * 输出：Promise；只影响在线增强底图缓存，不影响离线地图包。
 */
async function clearMapCache() {
  if (!window.confirm(t("cache.clearConfirm"))) {
    return;
  }
  elements.clearMapCacheButton.disabled = true;
  try {
    const payload = await fetchJson("/api/map-cache/clear", { method: "POST" });
    invalidateDetailRefresh("map-cache-status");
    state.mapCacheStatus = payload;
    updateMapCacheSummary(payload);
    refreshOnlineBaseLayer({ bumpVersion: true });
    setStatus(currentLanguage() === "zh-Hans" && payload.message ? payload.message : t("cache.cleared"));
  } finally {
    elements.clearMapCacheButton.disabled = false;
  }
}

async function resetAllSettingsAndCaches() {
  const confirmMessage = tFallback(
    "settings.resetConfirmWithFavorites",
    {},
    "确认重置所有设置并删除全部缓存？\n\n将恢复默认外观、UI 缩放、语言、重量单位、修正海压单位、图标和地图设置，并清理在线地图缓存与全部 FR24 轨迹缓存（包括已收藏的轨迹）；不会删除导航数据库或离线地图包。",
    "Reset all settings and delete all caches?\n\nThis restores default appearance, UI zoom, language, weight unit, altimeter unit, icon, and map settings, and clears the online map cache plus ALL FR24 track caches (including favorited tracks). Navigation databases and offline map packages are kept.",
  );
  if (!window.confirm(confirmMessage)) {
    return;
  }
  const button = elements.resetAllSettingsButton;
  if (button) {
    button.disabled = true;
    button.textContent = t("settings.resetAllWorking");
  }
  try {
    const mapCachePayload = await fetchJson("/api/map-cache/clear", { method: "POST" });
    const fr24CachePayload = await fetchJson("/api/fr24/cache/clear", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ include_favorites: true }),
    });
    // 仅在后端缓存清理全部成功后才移除本地偏好，避免请求失败时本地设置已被提前抹除。
    await flightLog?.resetSettings();
    LOCAL_SETTING_KEYS.forEach(removeLocalStorageValue);
    elements.desktopPanelHandle?.closest(".shell").style.removeProperty("--stacked-panel-height");
    invalidateDetailRefresh();
    state.mapCacheStatus = mapCachePayload;
    state.fr24CacheStatus = fr24CachePayload;
    // Detach the previous source before resetting theme and cache state.
    // The normal source switch below mounts the default with the final style.
    hideVectorMap();
    setRasterBaseLayer("");
    state.onlineMapProvider = DEFAULT_ONLINE_MAP_PROVIDER;
    if (logOfflinePrevious) {
      logOfflinePrevious = { type: onlineBaseType(), mode: "online" };
    } else {
      setMapSourceMode("online", { persist: false });
      state.baseMap = "terrain";
    }
    state.mapTileZoomOffset = 0;
    state.mapOverlayDensity = 0;
    setOverlayDensityOpen(false);
    state.themeMode = "system";
    state.darkMapEnabled = false;
    state.uiZoomLevel = 0;
    state.languageMode = "system";
    state.weightUnit = "lb";
    state.pressureUnit = "in";
    state.appIconChoice = "style1-day-medium";
    Object.keys(state.mapOverlayVisibility).forEach((key) => {
      state.mapOverlayVisibility[key] = true;
    });
    setEtopsMinutes(0, { announce: false });
    stopTelemetry({ silent: true });
    if (elements.simbriefUsernameInput) {
      elements.simbriefUsernameInput.value = "";
    }
    state.fr24CacheFlights.clear();
    state.fr24CacheItems = [];
    updateMapCacheSummary(mapCachePayload);
    updateFR24CacheSummary(fr24CachePayload);
    renderFR24CacheFlights([]);
    applyLanguageMode("system", { persist: false, refresh: true });
    applyThemeMode("system", { persist: false });
    applyDarkMapEnabled(false, { persist: false, announce: false });
    applyUIZoomLevel(0, { persist: false, announce: false });
    applyWeightUnit("lb", { persist: false, announce: false });
    applyPressureUnit("in", { persist: false, announce: false });
    // 抑制原生 App 图标异步回调把默认值重新写回 localStorage 并覆盖重置完成提示。
    state.suppressNativeAppIconCallbackUntil = performance.now() + 3000;
    applyAppIconChoice("style1-day-medium", { persist: false, notifyNative: true });
    updateMapTypeOptionLabels();
    updateMapTileZoomOffsetControl();
    refreshOnlineBaseLayer({ bumpVersion: true });
    setBaseMap(logOfflinePrevious ? "offline" : onlineBaseType(), { persist: false });
    applyMapOverlayVisibility();
    setStatus(t("settings.resetAllDone"), false, "success", { toast: true });
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = t("settings.resetAllButton");
    }
  }
}

/**
 * 功能：格式化离线地图资源覆盖范围。
 * 输入：bounds 为 west/south/east/north 对象。
 * 输出：范围文本。
 */
function formatOfflineBounds(bounds) {
  if (!bounds) {
    return t("offline.boundsUnknown");
  }
  return [
    `W ${Number(bounds.west).toFixed(1)}`,
    `S ${Number(bounds.south).toFixed(1)}`,
    `E ${Number(bounds.east).toFixed(1)}`,
    `N ${Number(bounds.north).toFixed(1)}`,
  ].join(" / ");
}

/**
 * 功能：查找当前下载表单所选的离线地图供应商配置。
 * 输入：providerKey 为供应商 key。
 * 输出：供应商配置对象；不存在时返回 null。
 */
function offlineProviderByKey(providerKey) {
  return (state.offlineMapStatus?.providers || []).find((provider) => provider.key === providerKey) || null;
}

/**
 * 功能：把数值限制在指定范围内。
 * 输入：value 为原值，min/max 为边界。
 * 输出：限制后的数值。
 */
function clampNumber(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return min;
  }
  return Math.max(min, Math.min(max, number));
}

/**
 * 功能：读取当前设备档位对应的全局文字缩减量。
 * 输入：根节点上的 --device-font-size-reduction CSS 变量。
 * 输出：Mac 为 -0.5，iPad 横屏为 1，iPad/iPhone 竖屏移动布局为 0。
 */
function deviceFontSizeReductionPx() {
  const value = Number.parseFloat(
    window.getComputedStyle(document.documentElement)
      .getPropertyValue("--device-font-size-reduction"),
  );
  return Number.isFinite(value) ? clampNumber(value, -0.5, 1) : 0;
}

/**
 * 功能：把经度转换为离线估算用的瓦片 x 坐标。
 * 输入：lon 为经度，zoom 为缩放等级。
 * 输出：Web Mercator 瓦片 x 坐标。
 */
function offlineLonToTileX(lon, zoom) {
  const n = 2 ** zoom;
  const value = Math.floor(((Number(lon) + 180) / 360) * n);
  return Math.max(0, Math.min(n - 1, value));
}

/**
 * 功能：把纬度转换为离线估算用的瓦片 y 坐标。
 * 输入：lat 为纬度，zoom 为缩放等级。
 * 输出：Web Mercator 瓦片 y 坐标。
 */
function offlineLatToTileY(lat, zoom) {
  const clamped = clampNumber(lat, -85.05112878, 85.05112878);
  const latRad = clamped * Math.PI / 180;
  const n = 2 ** zoom;
  const value = Math.floor((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2 * n);
  return Math.max(0, Math.min(n - 1, value));
}

/**
 * 功能：计算指定范围和缩放等级覆盖的瓦片数量。
 * 输入：bounds 为 west/south/east/north，minZoom/maxZoom 为缩放范围。
 * 输出：预计下载瓦片数量。
 */
function offlineBoxesForBounds(bounds) {
  if (!bounds) {
    return [];
  }
  if (Array.isArray(bounds.boxes) && bounds.boxes.length) {
    return bounds.boxes
      .filter((box) => box && Number.isFinite(Number(box.south)) && Number.isFinite(Number(box.north))
        && Number.isFinite(Number(box.west)) && Number.isFinite(Number(box.east)))
      .map((box) => ({
        south: clampNumber(Number(box.south), -85.0511, 85.0511),
        north: clampNumber(Number(box.north), -85.0511, 85.0511),
        west: clampNumber(Number(box.west), -180, 180),
        east: clampNumber(Number(box.east), -180, 180),
      }));
  }
  const south = parseNullableNumber(bounds.south);
  const north = parseNullableNumber(bounds.north);
  const west = parseNullableNumber(bounds.west);
  const east = parseNullableNumber(bounds.east);
  if (south === null || north === null || west === null || east === null) {
    return [];
  }
  const safeSouth = clampNumber(Math.min(south, north), -85.0511, 85.0511);
  const safeNorth = clampNumber(Math.max(south, north), -85.0511, 85.0511);
  const safeWest = clampNumber(west, -180, 180);
  const safeEast = clampNumber(east, -180, 180);
  if (safeWest > safeEast) {
    return [
      { south: safeSouth, north: safeNorth, west: safeWest, east: 180 },
      { south: safeSouth, north: safeNorth, west: -180, east: safeEast },
    ];
  }
  return [{ south: safeSouth, north: safeNorth, west: safeWest, east: safeEast }];
}

function estimateOfflineTileCount(bounds, minZoom, maxZoom) {
  if (!bounds) {
    return 0;
  }
  if (Array.isArray(bounds.boxes) && bounds.boxes.length) {
    return bounds.boxes.reduce((sum, box) => sum + estimateOfflineTileCount(box, minZoom, maxZoom), 0);
  }
  let total = 0;
  for (let zoom = minZoom; zoom <= maxZoom; zoom += 1) {
    const maxIndex = 2 ** zoom;
    const xRanges = bounds.west > bounds.east
      ? [
          [offlineLonToTileX(bounds.west, zoom), maxIndex - 1],
          [0, offlineLonToTileX(bounds.east, zoom)],
        ]
      : [[
          Math.min(offlineLonToTileX(bounds.west, zoom), offlineLonToTileX(bounds.east, zoom)),
          Math.max(offlineLonToTileX(bounds.west, zoom), offlineLonToTileX(bounds.east, zoom)),
        ]];
    const y1 = offlineLatToTileY(bounds.north, zoom);
    const y2 = offlineLatToTileY(bounds.south, zoom);
    const yCount = Math.abs(y2 - y1) + 1;
    xRanges.forEach(([x1, x2]) => {
      total += (Math.abs(x2 - x1) + 1) * yCount;
    });
  }
  return total;
}

/**
 * 功能：按分级混合策略估算瓦片数。
 * 输入：detailBounds 为高缩放区域，min/sourceMax/baseMaxZoom 为实际下载缩放参数，tiered 表示是否启用分级。
 * 输出：预计瓦片数量。
 */
function estimateOfflineDownloadTileCount(detailBounds, minZoom, sourceMaxZoom, baseMaxZoom, tiered) {
  if (!tiered) {
    return estimateOfflineTileCount(detailBounds, minZoom, sourceMaxZoom);
  }
  const baseZoomEnd = Math.min(sourceMaxZoom, Math.max(minZoom, baseMaxZoom));
  const baseTiles = estimateOfflineTileCount(OFFLINE_MAP_GLOBAL_BOUNDS, minZoom, baseZoomEnd);
  const detailTiles = baseZoomEnd < sourceMaxZoom
    ? estimateOfflineTileCount(detailBounds, baseZoomEnd + 1, sourceMaxZoom)
    : 0;
  return baseTiles + detailTiles;
}

/**
 * 功能：获取供应商推荐的实际下载源瓦片最大级别。
 * 输入：provider 为离线地图供应商，displayMaxZoom 为用户希望显示到的最大级别。
 * 输出：适合估算和默认表单值的源瓦片最大级别。
 */
function recommendedOfflineSourceMaxZoom(provider, displayMaxZoom) {
  const fallback = provider?.kind === "vector" ? OFFLINE_MAP_DEFAULT_DOWNLOAD.sourceMaxZoom : displayMaxZoom;
  const providerValue = Number(provider?.recommended_source_max_zoom ?? fallback);
  return clampNumber(providerValue, 0, displayMaxZoom);
}

/**
 * 功能：估算单个离线地图瓦片的平均大小。
 * 输入：provider 为离线地图供应商配置。
 * 输出：估计字节数。
 */
function estimatedBytesPerOfflineTile(provider) {
  if (!provider) {
    return 32000;
  }
  const matchingResources = (state.offlineMapStatus?.resources || []).filter((resource) => (
    resource.provider === provider.key
    && Number(resource.tile_count) > 0
    && Number(resource.size_bytes) > 0
  ));
  const calibratedBytes = matchingResources.reduce((sum, resource) => sum + Number(resource.size_bytes || 0), 0);
  const calibratedTiles = matchingResources.reduce((sum, resource) => sum + Number(resource.tile_count || 0), 0);
  if (calibratedBytes > 0 && calibratedTiles > 0) {
    return calibratedBytes / calibratedTiles;
  }
  const providerEstimate = Number(provider.estimated_tile_bytes);
  if (Number.isFinite(providerEstimate) && providerEstimate > 0) {
    return providerEstimate;
  }
  return provider.kind === "vector" ? 6500 : 32000;
}

/**
 * 功能：把边界参数格式化为资源名片段。
 * 输入：value 为边界数值。
 * 输出：适合资源名使用的短文本。
 */
function offlineNameNumber(value) {
  return String(Math.round(Number(value) * 100) / 100).replace("-", "m").replace(".", "p");
}

/**
 * 功能：根据供应商、缩放和范围自动生成离线资源名。
 * 输入：providerKey、minZoom、maxZoom、bounds/sourceMaxZoom 为下载参数。
 * 输出：只含安全字符的资源名称。
 */
function buildOfflineResourceName(providerKey, minZoom, maxZoom, bounds, sourceMaxZoom = maxZoom) {
  const zoomPart = sourceMaxZoom < maxZoom ? `z${minZoom}_${maxZoom}_src${sourceMaxZoom}` : `z${minZoom}_${maxZoom}`;
  if (!bounds) {
    return `${providerKey || "offline"}_${zoomPart}_unselected`;
  }
  return [
    providerKey || "offline",
    zoomPart,
    `w${offlineNameNumber(bounds.west)}`,
    `s${offlineNameNumber(bounds.south)}`,
    `e${offlineNameNumber(bounds.east)}`,
    `n${offlineNameNumber(bounds.north)}`,
  ].join("_").slice(0, 80);
}

/**
 * 功能：从下载表单读取供应商、缩放和范围参数。
 * 输入：form 为离线下载表单元素。
 * 输出：参数对象，包含 provider、zoom 和 bounds。
 */
function readOfflineDownloadFormValues(form) {
  const providerKey = form.elements.provider?.value || "";
  const provider = offlineProviderByKey(providerKey);
  const maxProviderZoom = Number(provider?.max_zoom ?? 19);
  const minZoom = clampNumber(form.elements.min_zoom?.value, 0, maxProviderZoom);
  const maxZoom = clampNumber(form.elements.max_zoom?.value, minZoom, maxProviderZoom);
  const recommendedSourceMax = recommendedOfflineSourceMaxZoom(provider, maxZoom);
  const sourceMaxRaw = form.elements.source_max_zoom?.value;
  const sourceMaxZoom = clampNumber(sourceMaxRaw === undefined || sourceMaxRaw === "" ? recommendedSourceMax : sourceMaxRaw, minZoom, maxZoom);
  const tiered = Boolean(form.elements.tiered?.checked);
  const baseMaxZoom = clampNumber(form.elements.base_max_zoom?.value, minZoom, sourceMaxZoom);
  const parseBound = (key) => {
    const raw = String(form.elements[key]?.value ?? "").trim();
    return raw === "" ? Number.NaN : Number(raw);
  };
  const values = {
    west: parseBound("west"),
    south: parseBound("south"),
    east: parseBound("east"),
    north: parseBound("north"),
  };
  const hasBounds = Object.values(values).every(Number.isFinite);
  const bounds = hasBounds
    ? {
        west: clampNumber(values.west, -180, 180),
        south: clampNumber(values.south, -85.0511, 85.0511),
        east: clampNumber(values.east, -180, 180),
        north: clampNumber(values.north, -85.0511, 85.0511),
      }
    : null;
  if (bounds && bounds.south > bounds.north) {
    [bounds.south, bounds.north] = [bounds.north, bounds.south];
  }
  return { providerKey, provider, minZoom, maxZoom, sourceMaxZoom, baseMaxZoom, tiered, bounds };
}

/**
 * 功能：把范围参数写回下载表单输入框。
 * 输入：form 为下载表单，bounds 为范围对象或 null。
 * 输出：无返回值；更新表单显示。
 */
function writeOfflineBoundsToForm(form, bounds) {
  ["west", "south", "east", "north"].forEach((key) => {
    if (!form.elements[key]) {
      return;
    }
    form.elements[key].value = bounds ? String(Math.round(bounds[key] * 10000) / 10000) : "";
  });
}

/**
 * 功能：同步离线下载表单的资源名、最大缩放限制、估算和按钮状态。
 * 输入：form 为离线下载表单。
 * 输出：无返回值；直接更新表单 DOM。
 */
function syncOfflineDownloadForm(form) {
  if (!form) {
    return;
  }
  let values = readOfflineDownloadFormValues(form);
  if (form.dataset.offlineProviderKey !== values.providerKey && form.elements.source_max_zoom) {
    form.dataset.offlineProviderKey = values.providerKey;
    form.elements.source_max_zoom.value = String(recommendedOfflineSourceMaxZoom(values.provider, values.maxZoom));
    values = readOfflineDownloadFormValues(form);
  }
  const maxProviderZoom = Number(values.provider?.max_zoom ?? 19);
  form.elements.min_zoom.max = String(maxProviderZoom);
  form.elements.max_zoom.max = String(maxProviderZoom);
  form.elements.min_zoom.value = String(values.minZoom);
  form.elements.max_zoom.value = String(values.maxZoom);
  if (form.elements.source_max_zoom) {
    form.elements.source_max_zoom.min = String(values.minZoom);
    form.elements.source_max_zoom.max = String(values.maxZoom);
    form.elements.source_max_zoom.value = String(values.sourceMaxZoom);
  }
  if (form.elements.base_max_zoom) {
    form.elements.base_max_zoom.min = String(values.minZoom);
    form.elements.base_max_zoom.max = String(values.sourceMaxZoom);
    form.elements.base_max_zoom.value = String(values.baseMaxZoom);
  }
  if (values.bounds) {
    const boxes = offlineBoxesForBounds(values.bounds);
    state.offlineDownloadBounds = {
      ...values.bounds,
      boxes,
      crossesAntimeridian: values.bounds.west > values.bounds.east,
      minZoom: values.minZoom,
      maxZoom: values.maxZoom,
      sourceMaxZoom: values.sourceMaxZoom,
    };
    writeOfflineBoundsToForm(form, values.bounds);
  }
  const resourceName = buildOfflineResourceName(values.providerKey, values.minZoom, values.maxZoom, values.bounds, values.sourceMaxZoom);
  form.elements.name.value = resourceName;
  form.elements.name.title = resourceName;
  const tileCount = estimateOfflineDownloadTileCount(values.bounds, values.minZoom, values.sourceMaxZoom, values.baseMaxZoom, values.tiered);
  const bytesPerTile = estimatedBytesPerOfflineTile(values.provider);
  const bytes = tileCount * bytesPerTile;
  const limit = Number(state.offlineMapStatus?.max_download_tiles || 0);
  const tooLarge = Boolean(limit && tileCount > limit);
  const invalid = !values.providerKey || !values.bounds || tileCount <= 0 || tooLarge;
  const estimate = form.querySelector("#offlineDownloadEstimate");
  if (estimate) {
    const baseZoomEnd = Math.min(values.sourceMaxZoom, Math.max(values.minZoom, values.baseMaxZoom));
    const overzoomText = values.sourceMaxZoom < values.maxZoom
      ? t("offline.estimate.overzoomDisplay", { min: values.minZoom, max: values.maxZoom, source: values.sourceMaxZoom })
      : t("offline.estimate.displayDownload", { min: values.minZoom, max: values.maxZoom });
    const strategyText = values.tiered
      ? (baseZoomEnd < values.sourceMaxZoom
        ? t("offline.estimate.strategyTiered", { min: values.minZoom, base: baseZoomEnd, next: baseZoomEnd + 1, source: values.sourceMaxZoom })
        : t("offline.estimate.strategyGlobal", { min: values.minZoom, source: values.sourceMaxZoom }))
      : t("offline.estimate.strategyBounds", { min: values.minZoom, source: values.sourceMaxZoom });
    const rasterWarning = values.provider?.kind === "raster" && (values.sourceMaxZoom >= 13 || values.sourceMaxZoom < values.maxZoom);
    const warningText = values.provider?.kind === "raster"
      ? (values.sourceMaxZoom < values.maxZoom
        ? t("offline.estimate.rasterOverzoom")
        : (values.sourceMaxZoom >= 13 ? t("offline.estimate.rasterLarge") : ""))
      : (values.sourceMaxZoom < values.maxZoom ? t("offline.estimate.vectorOverzoom") : "");
    estimate.innerHTML = values.bounds
      ? escapeHtml(t("offline.estimate.summary", {
          count: formatCount(tileCount),
          size: formatBytes(bytes),
          tileSize: formatBytes(bytesPerTile),
          overzoom: overzoomText,
          strategy: strategyText,
          warning: warningText,
          limit: tooLarge ? t("offline.estimate.limitExceeded", { limit: formatCount(limit) }) : "",
        }))
      : escapeHtml(t("offline.estimate.needsBounds"));
    estimate.classList.toggle("error", tooLarge || !values.bounds);
    estimate.classList.toggle("warning", !tooLarge && Boolean(values.bounds) && rasterWarning);
  }
  const button = form.querySelector("button[type='submit']");
  if (button) {
    button.disabled = invalid;
    button.textContent = values.bounds
      ? t("offline.startDownloadWithCount", { count: formatCount(tileCount), size: formatBytes(bytes) })
      : t("offline.startDownloadNeedsBounds");
  }
  updateOfflineBoundsRectangle(values.bounds);
}

/**
 * 功能：获取离线下载弹窗内的表单元素。
 * 输入：无。
 * 输出：表单元素；不存在时返回 null。
 */
function offlineDownloadFormElement() {
  return offlineMapModalElement?.querySelector("#offlineDownloadForm") || null;
}

/**
 * 功能：把普通 bounds 对象转换为 Leaflet LatLngBounds。
 * 输入：bounds 为 west/south/east/north 对象。
 * 输出：Leaflet LatLngBounds；无范围时返回 null。
 */
function leafletBoundsFromOfflineBounds(bounds) {
  if (!bounds) {
    return null;
  }
  return L.latLngBounds(
    [bounds.south, bounds.west],
    [bounds.north, bounds.east],
  );
}

/**
 * 功能：把 Leaflet LatLngBounds 转换为离线下载范围对象。
 * 输入：bounds 为 Leaflet LatLngBounds。
 * 输出：west/south/east/north 范围对象。
 */
function offlineBoundsFromLeafletBounds(bounds) {
  return {
    west: clampNumber(bounds.getWest(), -180, 180),
    south: clampNumber(bounds.getSouth(), -85.0511, 85.0511),
    east: clampNumber(bounds.getEast(), -180, 180),
    north: clampNumber(bounds.getNorth(), -85.0511, 85.0511),
  };
}

/**
 * 功能：更新离线范围小地图上的选择矩形。
 * 输入：bounds 为当前下载范围。
 * 输出：无返回值；直接更新小地图图层。
 */
function updateOfflineBoundsRectangle(bounds) {
  if (!offlineBoundsMiniMap) {
    return;
  }
  if (offlineBoundsRectangle) {
    offlineBoundsMiniMap.removeLayer(offlineBoundsRectangle);
    offlineBoundsRectangle = null;
  }
  const boxes = offlineBoxesForBounds(bounds);
  if (!boxes.length) {
    return;
  }
  const group = L.layerGroup();
  boxes.forEach((box) => {
    const leafletBounds = leafletBoundsFromOfflineBounds(box);
    if (!leafletBounds?.isValid()) {
      return;
    }
    L.rectangle(leafletBounds, {
      color: "#54bdff",
      weight: 2,
      fillColor: "#54bdff",
      fillOpacity: 0.16,
      interactive: false,
    }).addTo(group);
  });
  offlineBoundsRectangle = group.addTo(offlineBoundsMiniMap);
}

/**
 * 功能：把小地图框选结果写入下载表单并刷新估算。
 * 输入：bounds 为 Leaflet LatLngBounds 或普通/跨日界线范围对象。
 * 输出：无返回值；更新表单和估算。
 */
function applyOfflineBoundsSelection(bounds) {
  const form = offlineDownloadFormElement();
  if (!form || !bounds) {
    return;
  }
  let nextBounds = null;
  if (typeof bounds?.getWest === "function" && typeof bounds?.isValid === "function") {
    if (!bounds.isValid()) {
      return;
    }
    nextBounds = offlineBoundsFromLeafletBounds(bounds);
  } else {
    const boxes = offlineBoxesForBounds(bounds);
    if (!boxes.length) {
      return;
    }
    if (boxes.length >= 2) {
      nextBounds = {
        west: boxes[0].west,
        east: boxes[1].east,
        south: Math.min(...boxes.map((box) => box.south)),
        north: Math.max(...boxes.map((box) => box.north)),
        boxes,
        crossesAntimeridian: true,
      };
    } else {
      nextBounds = {
        west: boxes[0].west,
        east: boxes[0].east,
        south: boxes[0].south,
        north: boxes[0].north,
        boxes,
        crossesAntimeridian: false,
      };
    }
  }
  state.offlineDownloadBounds = {
    ...nextBounds,
    minZoom: Number(form.elements.min_zoom?.value || 0),
    maxZoom: Number(form.elements.max_zoom?.value || 0),
    sourceMaxZoom: Number(form.elements.source_max_zoom?.value || 0),
  };
  writeOfflineBoundsToForm(form, nextBounds);
  syncOfflineDownloadForm(form);
}

/**
 * 功能：进入或退出离线范围小地图框选模式。
 * 输入：enabled 表示是否启用框选。
 * 输出：无返回值；更新状态和小地图样式。
 */
function setOfflineBoundsSelecting(enabled) {
  state.offlineBoundsSelecting = Boolean(enabled);
  offlineBoundsMiniMapContainer?.classList.toggle("is-selecting", state.offlineBoundsSelecting);
  if (offlineBoundsMiniMapContainer) {
    offlineBoundsMiniMapContainer.style.touchAction = state.offlineBoundsSelecting ? "none" : "";
  }
  offlineMapModalElement
    ?.querySelector("[data-offline-bounds-action='select']")
    ?.classList.toggle("active", state.offlineBoundsSelecting);
}

function offlineMiniMapLatLngFromPointer(event) {
  if (!offlineBoundsMiniMap || !offlineBoundsMiniMapContainer) {
    return null;
  }
  const rect = offlineBoundsMiniMapContainer.getBoundingClientRect();
  if (!rect.width || !rect.height) {
    return null;
  }
  const scaleX = (offlineBoundsMiniMapContainer.clientWidth || rect.width) / rect.width;
  const scaleY = (offlineBoundsMiniMapContainer.clientHeight || rect.height) / rect.height;
  const x = (event.clientX - rect.left) * scaleX;
  const y = (event.clientY - rect.top) * scaleY;
  return offlineBoundsMiniMap.containerPointToLatLng([x, y]);
}

let activeOfflineBoundsDragCleanup = null;

/**
 * 功能：处理离线范围小地图的指针拖拽框选（兼容鼠标与触屏，窗口级收尾防出界卡死）。
 * 输入：event 为 PointerEvent。
 * 输出：无返回值；拖拽结束后写入范围。
 */
function beginOfflineBoundsDrag(event) {
  if (!offlineBoundsMiniMap || !state.offlineBoundsSelecting) {
    return;
  }
  if (event.pointerType === "mouse" && event.button !== 0) {
    return;
  }
  const start = offlineMiniMapLatLngFromPointer(event);
  if (!start) {
    return;
  }
  activeOfflineBoundsDragCleanup?.();
  event.preventDefault();
  event.stopPropagation();
  const pointerId = event.pointerId;
  offlineBoundsMiniMapContainer?.setPointerCapture?.(pointerId);
  if (offlineBoundsDraftRectangle) {
    offlineBoundsMiniMap.removeLayer(offlineBoundsDraftRectangle);
  }
  offlineBoundsDraftRectangle = L.rectangle(L.latLngBounds(start, start), {
    color: "#ffd166",
    weight: 2,
    dashArray: "5 5",
    fillColor: "#ffd166",
    fillOpacity: 0.12,
    interactive: false,
  }).addTo(offlineBoundsMiniMap);
  offlineBoundsMiniMap.dragging.disable();
  let lastLatLng = start;

  const finish = (endEvent, commit) => {
    if (endEvent && endEvent.pointerId !== pointerId) {
      return;
    }
    cleanup();
    const finalLatLng = (endEvent && offlineMiniMapLatLngFromPointer(endEvent)) || lastLatLng;
    const selected = L.latLngBounds(start, finalLatLng);
    setOfflineBoundsSelecting(false);
    if (commit) {
      applyOfflineBoundsSelection(selected);
    }
  };
  const onMove = (moveEvent) => {
    if (moveEvent.pointerId !== pointerId) {
      return;
    }
    moveEvent.preventDefault();
    const nextLatLng = offlineMiniMapLatLngFromPointer(moveEvent);
    if (!nextLatLng || !offlineBoundsDraftRectangle) {
      return;
    }
    lastLatLng = nextLatLng;
    offlineBoundsDraftRectangle.setBounds(L.latLngBounds(start, nextLatLng));
  };
  const onUp = (upEvent) => finish(upEvent, true);
  const onCancel = (cancelEvent) => finish(cancelEvent, false);
  const cleanup = () => {
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    if (offlineBoundsMiniMapContainer?.hasPointerCapture?.(pointerId)) {
      offlineBoundsMiniMapContainer.releasePointerCapture(pointerId);
    }
    offlineBoundsMiniMap?.dragging?.enable();
    if (offlineBoundsDraftRectangle && offlineBoundsMiniMap) {
      offlineBoundsMiniMap.removeLayer(offlineBoundsDraftRectangle);
    }
    offlineBoundsDraftRectangle = null;
    if (activeOfflineBoundsDragCleanup === cleanup) {
      activeOfflineBoundsDragCleanup = null;
    }
  };
  activeOfflineBoundsDragCleanup = cleanup;
  window.addEventListener("pointermove", onMove, { capture: true, passive: false });
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
}

/**
 * 功能：创建或刷新离线范围选择小地图。
 * 输入：无。
 * 输出：无返回值；初始化后可在小地图中框选下载范围。
 */
function ensureOfflineBoundsMiniMap() {
  const container = offlineMapModalElement?.querySelector("#offlineBoundsMap");
  if (!container) {
    return;
  }
  if (offlineBoundsMiniMapContainer !== container) {
    activeOfflineBoundsDragCleanup?.();
    offlineBoundsMiniMap?.remove();
    offlineBoundsMiniMapContainer = container;
    offlineBoundsMiniMap = L.map(container, {
      attributionControl: false,
      zoomControl: false,
      scrollWheelZoom: true,
      doubleClickZoom: false,
      boxZoom: false,
      worldCopyJump: true,
    }).setView([20, 0], 1);
    disableDoubleTapZoom(offlineBoundsMiniMap);
    createAsyncCachedTileLayer(onlineMapTileUrl(), {
      maxZoom: 6,
      minZoom: 0,
      keepBuffer: 2,
    }).addTo(offlineBoundsMiniMap);
    container.addEventListener("pointerdown", beginOfflineBoundsDrag, { capture: true, passive: false });
  }
  window.setTimeout(() => {
    const form = offlineDownloadFormElement();
    offlineBoundsMiniMap?.invalidateSize();
    updateOfflineBoundsRectangle(form ? readOfflineDownloadFormValues(form).bounds : null);
  }, 80);
}

/**
 * 功能：处理离线范围快捷按钮。
 * 输入：action 为 global、clear 或 select。
 * 输出：无返回值；更新表单或框选模式。
 */
function computeRouteCorridorBoundsCompat(points, radiusNm = 50) {
  if (typeof routeExchange.computeRouteCorridorBounds === "function") {
    const computed = routeExchange.computeRouteCorridorBounds(points, radiusNm);
    if (computed && (
      computed.polarUnsupported
      || (Array.isArray(computed.boxes) && computed.boxes.length > 0)
      || (Number.isFinite(computed.south) && Number.isFinite(computed.north)
        && Number.isFinite(computed.west) && Number.isFinite(computed.east))
    )) {
      return computed;
    }
  }
  const valid = (points || []).filter((pt) => Number.isFinite(Number(pt?.lat)) && Number.isFinite(Number(pt?.lon)));
  if (!valid.length) return null;
  const maxMercatorLat = 85.0511;
  const latPad = radiusNm / 60;
  let south = 90;
  let north = -90;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let prevLon = normalizeLongitude(Number(valid[0].lon));
  valid.forEach((pt) => {
    const lat = Number(pt.lat);
    let lon = normalizeLongitude(Number(pt.lon));
    while (lon - prevLon > 180) lon -= 360;
    while (lon - prevLon < -180) lon += 360;
    prevLon = lon;
    const cosLat = Math.max(0.0871557, Math.cos((Math.min(maxMercatorLat, Math.abs(lat) + latPad) * Math.PI) / 180));
    const lonPad = radiusNm / (60 * cosLat);
    south = Math.min(south, lat - latPad);
    north = Math.max(north, lat + latPad);
    minLon = Math.min(minLon, lon - lonPad);
    maxLon = Math.max(maxLon, lon + lonPad);
  });
  const polarUnsupported = north <= -maxMercatorLat || south >= maxMercatorLat;
  const polarClipped = !polarUnsupported && (south < -maxMercatorLat || north > maxMercatorLat);
  if (polarUnsupported) {
    return {
      south: null,
      north: null,
      west: null,
      east: null,
      boxes: [],
      crossesAntimeridian: false,
      polarUnsupported: true,
      polarClipped: false,
    };
  }
  const clampedSouth = Number(clampNumber(south, -maxMercatorLat, maxMercatorLat).toFixed(4));
  const clampedNorth = Number(clampNumber(north, -maxMercatorLat, maxMercatorLat).toFixed(4));
  if (maxLon - minLon >= 359.5) {
    const box = { south: clampedSouth, north: clampedNorth, west: -180, east: 180 };
    return { ...box, boxes: [box], crossesAntimeridian: false, polarUnsupported: false, polarClipped };
  }
  const normWest = Number(normalizeLongitude(minLon).toFixed(4));
  const normEast = Number(normalizeLongitude(maxLon).toFixed(4));
  if (minLon < -180 || maxLon > 180 || normWest > normEast) {
    const boxes = [
      { south: clampedSouth, north: clampedNorth, west: normWest, east: 180 },
      { south: clampedSouth, north: clampedNorth, west: -180, east: normEast },
    ];
    return {
      south: clampedSouth,
      north: clampedNorth,
      west: normWest,
      east: normEast,
      boxes,
      crossesAntimeridian: true,
      polarUnsupported: false,
      polarClipped,
    };
  }
  const box = { south: clampedSouth, north: clampedNorth, west: normWest, east: normEast };
  return { ...box, boxes: [box], crossesAntimeridian: false, polarUnsupported: false, polarClipped };
}

function getCalculateWeatherSnapshotStatusCompat() {
  const fn = calculatePage?.getCalculateWeatherSnapshotStatus
    || calculatePage?.getWeatherSnapshotStatus
    || calculateModule?.getCalculateWeatherSnapshotStatus;
  try {
    return typeof fn === "function" ? fn(state) : null;
  } catch (_) {
    return null;
  }
}

function saveCalculateWeatherSnapshotCompat() {
  const fn = calculatePage?.saveCalculateWeatherSnapshot
    || calculatePage?.saveWeatherSnapshot
    || calculateModule?.saveCalculateWeatherSnapshot;
  try {
    return typeof fn === "function" ? fn(state) : null;
  } catch (_) {
    return null;
  }
}

async function warmCorridorDemTiles(points) {
  const valid = (points || []).filter((pt) => Number.isFinite(Number(pt?.lat)) && Number.isFinite(Number(pt?.lon)));
  if (valid.length < 2) return;
  const zoom = 10;
  const tileKeys = new Set();
  const samplePoint = (lat, lon) => {
    const x = offlineLonToTileX(lon, zoom);
    const y = offlineLatToTileY(lat, zoom);
    tileKeys.add(`${x}/${y}`);
  };
  for (let i = 0; i < valid.length - 1; i += 1) {
    const a = valid[i];
    const b = valid[i + 1];
    const startLon = normalizeLongitude(Number(a.lon));
    const endLon = unwrapLongitudeNear(normalizeLongitude(Number(b.lon)), startLon);
    const distNm = greatCircleDistanceNm(a, b);
    const steps = Math.max(1, Math.min(20, Math.ceil(distNm / 15)));
    for (let s = 0; s <= steps; s += 1) {
      const ratio = s / steps;
      samplePoint(
        Number(a.lat) + (Number(b.lat) - Number(a.lat)) * ratio,
        normalizeLongitude(startLon + (endLon - startLon) * ratio),
      );
      if (tileKeys.size >= 64) break;
    }
    if (tileKeys.size >= 64) break;
  }
  const list = Array.from(tileKeys).slice(0, 64);
  for (let idx = 0; idx < list.length; idx += 4) {
    const batch = list.slice(idx, idx + 4);
    await Promise.all(batch.map(async (xy) => {
      try {
        const res = await fetch(apiResourceUrl(`/api/terrain/terrarium/${zoom}/${xy}.png`), runtime.authorizeFetchOptions());
        await res.arrayBuffer().catch(() => {});
      } catch (_) {
        // Offline or DEM unavailable: degrade silently.
      }
    }));
  }
}

function handleOfflineBoundsAction(action) {
  const form = offlineDownloadFormElement();
  if (!form) {
    return;
  }
  if (action === "corridor") {
    const points = state.currentRoutePayload?.points || [];
    if (points.length < 2) {
      showGlobalToast(
        tFallback("offline.corridor.needRoute", {}, "请先在计划页生成航路，再自动框选走廊范围。", "Build a route on Plan first to select the corridor."),
        "warning",
      );
      return;
    }
    const corridor = computeRouteCorridorBoundsCompat(points, 50);
    if (!corridor) return;
    if (corridor.polarUnsupported) {
      showGlobalToast(
        tFallback(
          "offline.corridor.polarUnsupported",
          {},
          "当前航路位于极区（超出 Web Mercator ±85.05° 瓦片覆盖范围），暂不支持自动走廊下载。",
          "Route lies in polar latitudes beyond Web Mercator (±85.05°) tile coverage; corridor download is unsupported.",
        ),
        "warning",
      );
      return;
    }
    const boxes = offlineBoxesForBounds(corridor);
    if (!boxes.length) return;
    setOfflineBoundsSelecting(false);
    const normalizedCorridor = boxes.length >= 2
      ? {
          south: Math.min(...boxes.map((box) => box.south)),
          north: Math.max(...boxes.map((box) => box.north)),
          west: boxes[0].west,
          east: boxes[1].east,
          boxes,
          crossesAntimeridian: true,
        }
      : {
          ...boxes[0],
          boxes,
          crossesAntimeridian: false,
        };
    applyOfflineBoundsSelection(normalizedCorridor);
    if (offlineBoundsMiniMap) {
      if (normalizedCorridor.crossesAntimeridian && boxes.length >= 2) {
        const shiftedBounds = L.latLngBounds(
          [normalizedCorridor.south, boxes[0].west],
          [normalizedCorridor.north, boxes[1].east + 360],
        );
        if (shiftedBounds.isValid()) {
          offlineBoundsMiniMap.fitBounds(shiftedBounds, { padding: [18, 18], maxZoom: 6 });
        }
      } else {
        const leafletBounds = leafletBoundsFromOfflineBounds(normalizedCorridor);
        if (leafletBounds?.isValid?.()) {
          offlineBoundsMiniMap.fitBounds(leafletBounds, { padding: [18, 18], maxZoom: 8 });
        }
      }
    }
    if (corridor.polarClipped) {
      showGlobalToast(
        tFallback(
          "offline.corridor.polarClipped",
          {},
          "已沿当前航路 ±50 NM 自动框选（超出 ±85.05° 的极区部分已裁剪）。",
          "Selected ±50 NM corridor bounds (polar latitudes beyond ±85.05° were clipped).",
        ),
        "warning",
      );
    } else if (normalizedCorridor.crossesAntimeridian) {
      showGlobalToast(
        tFallback(
          "offline.corridor.antimeridianSelected",
          {},
          "已沿跨日界线航路 ±50 NM 拆分为东西两段走廊范围。",
          "Selected ±50 NM antimeridian-crossing corridor across both split longitude boxes.",
        ),
        "success",
      );
    } else {
      showGlobalToast(
        tFallback("offline.corridor.selected", {}, "已沿当前航路 ±50 NM 自动框选下载区域。", "Selected ±50 NM corridor bounds along the active route."),
        "success",
      );
    }
    return;
  }
  if (action === "global") {
    setOfflineBoundsSelecting(false);
    writeOfflineBoundsToForm(form, OFFLINE_MAP_DEFAULT_DOWNLOAD);
    syncOfflineDownloadForm(form);
    offlineBoundsMiniMap?.setView([20, 0], 1);
    return;
  }
  if (action === "clear") {
    setOfflineBoundsSelecting(false);
    state.offlineDownloadBounds = null;
    writeOfflineBoundsToForm(form, null);
    syncOfflineDownloadForm(form);
    return;
  }
  if (action === "select") {
    setOfflineBoundsSelecting(!state.offlineBoundsSelecting);
  }
}

/**
 * 功能：计算离线下载任务进度百分比。
 * 输入：job 为后端返回的下载任务。
 * 输出：0 到 100 的百分比数值。
 */
function offlineJobPercent(job) {
  const total = Number(job?.total || 0);
  if (!total) {
    return 0;
  }
  return Math.max(0, Math.min(100, (Number(job.downloaded || 0) / total) * 100));
}

/**
 * 功能：渲染离线下载任务进度区域。
 * 输入：job 为后端返回的下载任务。
 * 输出：HTML 字符串。
 */
function offlineJobHtml(job) {
  if (!job) {
    return `<div class="offline-map-empty">${escapeHtml(t("offline.noJob"))}</div>`;
  }
  const percent = offlineJobPercent(job);
  const isAborted = Boolean(job.aborted);
  const hasFailed = isAborted || (!job.running && Number(job.failed || 0) > 0);
  const stateText = isAborted
    ? (job.running ? t("offline.state.canceling") : t("offline.state.aborted"))
    : (job.running ? t("offline.state.running") : t("offline.state.done"));
  const workerText = Number(job.download_workers || 0) > 1 ? t("offline.workers", { count: Number(job.download_workers) }) : t("offline.singleWorker");
  const speedText = t("offline.speed", { speed: formatBytes(Number(job.bytes_per_second || 0)) });
  const inflightText = Number(job.inflight_limit || 0) > 0
    ? t("offline.inflight", { active: Number(job.active_downloads || 0), limit: Number(job.inflight_limit || 0) })
    : "";
  const zoomText = Number(job.source_max_zoom) < Number(job.max_zoom)
    ? t("offline.displaySourceZoom", { min: job.min_zoom, max: job.max_zoom, source: job.source_max_zoom })
    : t("offline.zoomRange", { min: job.min_zoom, max: job.max_zoom });
  const actualBytes = Number(job.bytes_downloaded || job.downloaded_bytes || 0);
  const estimatedBytes = Number(job.estimated_bytes || 0);
  const sizeText = actualBytes > 0
    ? t("offline.writtenSize", { size: formatBytes(actualBytes) })
    : (estimatedBytes > 0 ? t("offline.estimatedSize", { size: formatBytes(estimatedBytes) }) : "");
  const cancelButton = job.running && !isAborted
    ? `<button type="button" class="offline-action-button danger compact" data-offline-action="cancel-download">${escapeHtml(t("offline.cancelDownload"))}</button>`
    : "";
  return `
    <div class="offline-download-job ${hasFailed ? "failed" : ""}">
      <div class="offline-download-job-head">
        <div>
          <strong>${escapeHtml(job.name || t("offline.defaultName"))}</strong>
          <span>${escapeHtml(stateText)}</span>
        </div>
        ${cancelButton}
      </div>
      <div class="offline-progress" aria-label="${escapeHtml(t("offline.progress"))}">
        <span style="width:${percent.toFixed(1)}%"></span>
      </div>
      <div class="offline-download-meta">
        <span>${escapeHtml(String(offlineProviderLabel(job)))}</span>
        <span>${escapeHtml(zoomText)}</span>
        <span>${escapeHtml(t("offline.tileProgress", { downloaded: formatCount(job.downloaded || 0), total: formatCount(job.total || 0) }))}</span>
        <span>${escapeHtml(t("offline.failedCount", { count: Number(job.failed || 0) }))}</span>
        ${sizeText ? `<span>${escapeHtml(sizeText)}</span>` : ""}
        <span>${escapeHtml(workerText)}</span>
        <span>${escapeHtml(speedText)}</span>
        ${inflightText ? `<span>${escapeHtml(inflightText)}</span>` : ""}
      </div>
      <p>${escapeHtml(job.message || "")}</p>
    </div>
  `;
}

/**
 * 功能：渲染单个离线地图资源卡片。
 * 输入：resource 为离线地图资源元数据。
 * 输出：HTML 字符串。
 */
function offlineResourceCardHtml(resource) {
  const isVector = resource.kind === "vector";
  const isDisplayable = resource.kind === "raster" || isVector;
  const canSelect = isDisplayable && !resource.active;
  const canCompact = resource.can_compact === true;
  const activeText = resource.active ? `<span class="offline-badge active">${escapeHtml(t("offline.current"))}</span>` : "";
  const kindText = !isDisplayable ? t("offline.unsupported")
    : isVector ? t("offline.kind.vectorDesc") : t("offline.kind.rasterDesc");
  const storageText = resource.storage_layout === "sqlite_v1"
    ? t("offline.storageSQLite")
    : (resource.storage_layout === "pmtiles_v1"
      ? t("offline.storagePMTiles")
      : (resource.storage_layout === "files_legacy" ? t("offline.storageLegacy") : (resource.storage_layout || t("common.unknown"))));
  const displayMaxZoom = offlineResourceDisplayMaxZoom(resource);
  const sourceMaxZoom = offlineResourceSourceMaxZoom(resource);
  const zoomText = sourceMaxZoom < displayMaxZoom
    ? `${t("offline.form.maxZoom")} ${resource.min_zoom ?? "--"} - ${displayMaxZoom} / ${t("offline.form.sourceMaxZoom")} ${resource.min_zoom ?? "--"} - ${sourceMaxZoom}`
    : `${resource.min_zoom ?? "--"} - ${displayMaxZoom}`;
  return `
    <article class="offline-resource-card">
      <div class="offline-resource-head">
        <div>
          <strong>${escapeHtml(resource.label || resource.name)}</strong>
          <span>${escapeHtml(offlineProviderLabel(resource))}</span>
        </div>
        ${activeText || `<span class="offline-badge">${escapeHtml(offlineKindLabel(resource.kind))}</span>`}
      </div>
      <div class="offline-resource-grid">
        <span>${escapeHtml(t("offline.field.type"))}</span><strong>${escapeHtml(kindText)}</strong>
        <span>${escapeHtml(t("offline.field.zoom"))}</span><strong>${escapeHtml(zoomText)}</strong>
        <span>${escapeHtml(t("offline.field.tiles"))}</span><strong>${escapeHtml(String(resource.tile_count ?? "--"))}</strong>
        <span>${escapeHtml(t("offline.field.size"))}</span><strong>${escapeHtml(formatBytes(resource.size_bytes))}</strong>
        <span>${escapeHtml(t("offline.field.storage"))}</span><strong>${escapeHtml(storageText)}</strong>
        ${resource.average_tile_bytes ? `<span>${escapeHtml(t("offline.field.average"))}</span><strong>${escapeHtml(formatBytes(resource.average_tile_bytes))} / ${escapeHtml(t("offline.field.tiles"))}</strong>` : ""}
        <span>${escapeHtml(t("offline.field.bounds"))}</span><strong>${escapeHtml(formatOfflineBounds(resource.bounds))}</strong>
      </div>
      <div class="offline-resource-actions">
        <button type="button" class="offline-action-button primary" data-offline-action="select" data-name="${escapeHtml(resource.label || resource.name)}" data-resource-id="${escapeHtml(resource.id || resource.name)}" ${canSelect ? "" : "disabled"}>
          ${escapeHtml(resource.active ? t("offline.action.enabled") : (isDisplayable ? t("offline.action.setBase") : t("offline.action.unavailable")))}
        </button>
        ${canCompact ? `<button type="button" class="offline-action-button" data-offline-action="compact" data-name="${escapeHtml(resource.label || resource.name)}" data-resource-id="${escapeHtml(resource.id || resource.name)}">${escapeHtml(t("offline.action.compact"))}</button>` : ""}
        <button type="button" class="offline-action-button danger" data-offline-action="delete" data-name="${escapeHtml(resource.label || resource.name)}" data-resource-id="${escapeHtml(resource.id || resource.name)}">${escapeHtml(t("offline.action.delete"))}</button>
      </div>
    </article>
  `;
}

/**
 * 功能：渲染离线地图资源管理标签页。
 * 输入：status 为离线地图 API 状态。
 * 输出：HTML 字符串。
 */
function offlineManagePanelHtml(status) {
  const resources = status?.resources || [];
  const active = status?.active || "";
  const resourceHtml = resources.length
    ? resources.map(offlineResourceCardHtml).join("")
    : `<div class="offline-map-empty">${escapeHtml(t("offline.emptyManage"))}</div>`;
  return `
    <div class="offline-panel-toolbar">
      <div>
        <strong>${escapeHtml(t("offline.localResource"))}</strong>
        <span>${escapeHtml(t("offline.activeResource", { name: active || t("offline.unset") }))}</span>
      </div>
      <div class="offline-toolbar-actions">
        <button type="button" class="offline-action-button primary" data-offline-action="import">${escapeHtml(t("offline.action.import"))}</button>
        <button type="button" class="offline-action-button" data-offline-action="refresh">${escapeHtml(t("offline.action.refresh"))}</button>
      </div>
    </div>
    <div class="offline-resource-list">${resourceHtml}</div>
  `;
}

/**
 * 功能：渲染离线地图下载供应商选项。
 * 输入：providers 为后端返回的供应商列表。
 * 输出：HTML 字符串。
 */
function offlineProviderOptionsHtml(providers) {
  if (!providers?.length) {
    return `<option value="">${escapeHtml(t("offline.noProviders"))}</option>`;
  }
  const defaultProvider = providers.find((provider) => provider.key === "openfreemap_vector") || providers.find((provider) => provider.key === "esri_topo") || providers[0];
  return providers.map((provider) => `
    <option value="${escapeHtml(provider.key)}" ${provider.key === defaultProvider?.key ? "selected" : ""}>${escapeHtml(provider.label)} · ${escapeHtml(offlineKindLabel(provider.kind))}</option>
  `).join("");
}

/**
 * 功能：渲染离线地图供应商说明卡片。
 * 输入：providers 为后端返回的供应商列表。
 * 输出：HTML 字符串。
 */
function offlineProviderNotesHtml(providers) {
  if (!providers?.length) {
    return "";
  }
  return providers.map((provider) => `
    <div class="offline-provider-card">
      <div>
        <strong>${escapeHtml(provider.label)}</strong>
        <span>${escapeHtml(offlineKindLabel(provider.kind))} · ${escapeHtml(offlineFormatLabel(provider.format))} · ${escapeHtml(t("offline.maxZoom", { zoom: provider.max_zoom }))}${provider.recommended_source_max_zoom ? ` · ${escapeHtml(t("offline.recommendedSource", { zoom: provider.recommended_source_max_zoom }))}` : ""}</span>
      </div>
      <p>${escapeHtml(provider.description || "")}</p>
    </div>
  `).join("");
}

/**
 * 功能：渲染离线地图下载标签页。
 * 输入：status 为离线地图 API 状态。
 * 输出：HTML 字符串。
 */
function offlineDownloadPanelHtml(status) {
  const providers = status?.providers || [];
  const defaultProvider = providers.find((provider) => provider.key === "openfreemap_vector") || providers.find((provider) => provider.key === "esri_topo") || providers[0] || null;
  const defaultMaxZoom = Math.min(OFFLINE_MAP_DEFAULT_DOWNLOAD.maxZoom, Number(defaultProvider?.max_zoom ?? OFFLINE_MAP_DEFAULT_DOWNLOAD.maxZoom));
  const defaultSourceMaxZoom = recommendedOfflineSourceMaxZoom(defaultProvider, defaultMaxZoom);
  const defaultBaseMaxZoom = Math.min(OFFLINE_MAP_DEFAULT_DOWNLOAD.baseMaxZoom, defaultSourceMaxZoom);
  const initialBounds = state.offlineDownloadBounds || null;
  const defaultName = buildOfflineResourceName(defaultProvider?.key || "", OFFLINE_MAP_DEFAULT_DOWNLOAD.minZoom, defaultMaxZoom, initialBounds, defaultSourceMaxZoom);
  const downloadError = state.offlineDownloadError ? localizedErrorMessage(state.offlineDownloadError) : "";
  const hasRoute = (state.currentRoutePayload?.points?.length || 0) >= 2;
  const weatherSnapshotStatus = getCalculateWeatherSnapshotStatusCompat();
  const weatherSnapshotHint = weatherSnapshotStatus?.saved
    ? tFallback("offline.corridor.snapshotReady", {}, "已有离线气象快照", "Weather snapshot saved")
    : "";
  return `
    <form id="offlineDownloadForm" class="offline-download-form">
      <div id="offlineDownloadError" class="offline-download-alert ${downloadError ? "" : "hidden"}" role="alert">
        ${escapeHtml(downloadError)}
      </div>
      <div class="offline-corridor-bar">
        <button
          type="button"
          id="offlineCorridorBoundsBtn"
          class="offline-action-button"
          data-offline-bounds-action="corridor"
          ${hasRoute ? "" : "disabled"}
        >${escapeHtml(tFallback("offline.corridor.selectBounds", {}, "沿当前航路 ±50 NM 自动框选", "Auto-select ±50 NM Route Corridor"))}</button>
        <label class="offline-inline-check">
          <input id="offlineCorridorCacheDem" name="cache_dem" type="checkbox" ${hasRoute ? "checked" : ""} />
          <span>${escapeHtml(tFallback("offline.corridor.cacheDem", {}, "同时缓存沿线 Terrarium DEM", "Also cache corridor Terrarium DEM"))}</span>
        </label>
        <label class="offline-inline-check">
          <input id="offlineCorridorSaveWeather" name="save_weather_snapshot" type="checkbox" ${hasRoute ? "checked" : ""} />
          <span>${escapeHtml(tFallback("offline.corridor.saveWeather", {}, "保存当前气象快照", "Save current weather snapshot"))}</span>
        </label>
        <span id="offlineCorridorStatus" class="offline-corridor-status">${escapeHtml(weatherSnapshotHint)}</span>
      </div>
      <div class="offline-download-layout">
        <div class="offline-form-grid">
          <label>
            <span>${escapeHtml(t("offline.form.provider"))}</span>
            <select name="provider" required>${offlineProviderOptionsHtml(providers)}</select>
          </label>
          <label>
            <span>${escapeHtml(t("offline.form.name"))}</span>
            <input name="name" value="${escapeHtml(defaultName)}" autocomplete="off" readonly />
          </label>
          <label>
            <span>${escapeHtml(t("offline.form.minZoom"))}</span>
            <input name="min_zoom" type="number" min="0" max="${escapeHtml(defaultProvider?.max_zoom ?? 19)}" value="${OFFLINE_MAP_DEFAULT_DOWNLOAD.minZoom}" />
          </label>
          <label>
            <span>${escapeHtml(t("offline.form.maxZoom"))}</span>
            <input name="max_zoom" type="number" min="0" max="${escapeHtml(defaultProvider?.max_zoom ?? 19)}" value="${defaultMaxZoom}" />
          </label>
          <label>
            <span>${escapeHtml(t("offline.form.sourceMaxZoom"))}</span>
            <input name="source_max_zoom" type="number" min="0" max="${escapeHtml(defaultProvider?.max_zoom ?? 19)}" value="${defaultSourceMaxZoom}" />
          </label>
          <label>
            <span>${escapeHtml(t("offline.form.baseMaxZoom"))}</span>
            <input name="base_max_zoom" type="number" min="0" max="${escapeHtml(defaultProvider?.max_zoom ?? 19)}" value="${defaultBaseMaxZoom}" />
          </label>
          <label class="offline-tiered-field">
            <span>${escapeHtml(t("offline.form.strategy"))}</span>
            <label class="offline-inline-check">
              <input name="tiered" type="checkbox" checked />
              <span>${escapeHtml(t("offline.form.tiered"))}</span>
            </label>
          </label>
          <label>
            <span>${escapeHtml(t("offline.form.west"))}</span>
            <input name="west" type="number" step="0.0001" value="${initialBounds?.west ?? ""}" />
          </label>
          <label>
            <span>${escapeHtml(t("offline.form.south"))}</span>
            <input name="south" type="number" step="0.0001" value="${initialBounds?.south ?? ""}" />
          </label>
          <label>
            <span>${escapeHtml(t("offline.form.east"))}</span>
            <input name="east" type="number" step="0.0001" value="${initialBounds?.east ?? ""}" />
          </label>
          <label>
            <span>${escapeHtml(t("offline.form.north"))}</span>
            <input name="north" type="number" step="0.0001" value="${initialBounds?.north ?? ""}" />
          </label>
        </div>
        <div class="offline-bounds-picker">
          <div id="offlineBoundsMap" class="offline-bounds-map" aria-label="${escapeHtml(t("offline.boundsMap"))}"></div>
          <div class="offline-bounds-actions">
            <button type="button" class="offline-action-button" data-offline-bounds-action="global">${escapeHtml(t("offline.bounds.global"))}</button>
            <button type="button" class="offline-action-button" data-offline-bounds-action="clear">${escapeHtml(t("offline.bounds.clear"))}</button>
            <button type="button" class="offline-action-button primary" data-offline-bounds-action="select">${escapeHtml(t("offline.bounds.select"))}</button>
          </div>
        </div>
      </div>
      <div id="offlineDownloadEstimate" class="offline-download-estimate"></div>
      <div class="offline-download-note">
        ${escapeHtml(t("offline.downloadNote", { limit: status?.max_download_tiles || "--" })).replace(/\n/g, "<br />")}
      </div>
      <button type="submit" class="offline-action-button primary wide">${escapeHtml(t("offline.startDownload"))}</button>
    </form>
    <div class="offline-provider-notes">${offlineProviderNotesHtml(providers)}</div>
    <div id="offlineDownloadJobArea">${offlineJobHtml(status?.download_job)}</div>
  `;
}

function offlineProvidersSignature(status) {
  const providers = status?.providers || [];
  return `${currentLanguage()}|${status?.max_download_tiles || ""}|${providers.map((p) => `${p.key}:${p.max_zoom}:${p.kind}`).join(",")}`;
}

/**
 * 功能：渲染离线地图管理弹窗当前状态。
 * 输入：options.partial 为 true 时（如 1.4s 进度轮询）仅局部更新进度区，避免销毁重建表单与小地图。
 * 输出：无返回值；更新弹窗 DOM。
 */
function renderOfflineMapModal({ partial = false } = {}) {
  const modal = ensureOfflineMapModal();
  const status = state.offlineMapStatus;
  updateOfflineMapSettingsSummary(status);
  const dialog = modal.querySelector(".offline-map-dialog");
  dialog?.setAttribute("aria-label", t("offline.modalAria"));
  const kicker = modal.querySelector(".offline-map-kicker");
  if (kicker) kicker.textContent = t("offline.modalKicker");
  const title = modal.querySelector(".offline-map-head h2");
  if (title) title.textContent = t("offline.modalTitle");
  const description = modal.querySelector(".offline-map-head p");
  if (description) description.textContent = t("offline.modalDescription");
  const closeButton = modal.querySelector(".offline-map-close");
  closeButton?.setAttribute("aria-label", t("offline.modalClose"));
  modal.querySelectorAll(".offline-map-tab").forEach((button) => {
    const active = button.dataset.offlineTab === state.offlineMapManagerTab;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.textContent = button.dataset.offlineTab === "download" ? t("offline.tabDownload") : t("offline.tabManage");
  });
  const managePanel = modal.querySelector("#offlineMapManagePanel");
  const downloadPanel = modal.querySelector("#offlineMapDownloadPanel");
  managePanel.classList.toggle("hidden", state.offlineMapManagerTab !== "manage");
  downloadPanel.classList.toggle("hidden", state.offlineMapManagerTab !== "download");
  if (!status) {
    managePanel.innerHTML = `<div class="offline-map-empty">${escapeHtml(t("offline.readingResources"))}</div>`;
    downloadPanel.innerHTML = `<div class="offline-map-empty">${escapeHtml(t("offline.readingProviders"))}</div>`;
    delete downloadPanel.dataset.providersSignature;
    return;
  }
  const providersSignature = offlineProvidersSignature(status);
  const hasExistingDownloadDom = Boolean(
    downloadPanel.querySelector("#offlineDownloadForm")
    && downloadPanel.querySelector("#offlineDownloadJobArea"),
  );
  const canUpdateDownloadPartially = hasExistingDownloadDom
    && (partial || downloadPanel.dataset.providersSignature === providersSignature);

  if (!partial || state.offlineMapManagerTab === "manage" || !status.download_job?.running) {
    managePanel.innerHTML = offlineManagePanelHtml(status);
  }
  if (canUpdateDownloadPartially) {
    const jobArea = downloadPanel.querySelector("#offlineDownloadJobArea");
    if (jobArea) {
      jobArea.innerHTML = offlineJobHtml(status.download_job);
    }
    const alert = downloadPanel.querySelector("#offlineDownloadError");
    if (alert) {
      const downloadError = state.offlineDownloadError ? localizedErrorMessage(state.offlineDownloadError) : "";
      alert.textContent = downloadError;
      alert.classList.toggle("hidden", !downloadError);
    }
    if (!partial && state.offlineMapManagerTab === "download") {
      const corridorBtn = downloadPanel.querySelector("#offlineCorridorBoundsBtn");
      if (corridorBtn) {
        corridorBtn.disabled = (state.currentRoutePayload?.points?.length || 0) < 2;
      }
      const corridorStatus = downloadPanel.querySelector("#offlineCorridorStatus");
      if (corridorStatus) {
        const snapshotStatus = getCalculateWeatherSnapshotStatusCompat();
        corridorStatus.textContent = snapshotStatus?.saved
          ? tFallback("offline.corridor.snapshotReady", {}, "已有离线气象快照", "Weather snapshot saved")
          : "";
      }
      ensureOfflineBoundsMiniMap();
    }
    return;
  }
  downloadPanel.innerHTML = offlineDownloadPanelHtml(status);
  downloadPanel.dataset.providersSignature = providersSignature;
  if (state.offlineMapManagerTab === "download") {
    const form = offlineDownloadFormElement();
    syncOfflineDownloadForm(form);
    ensureOfflineBoundsMiniMap();
  }
}

/**
 * 功能：从离线地图下载表单读取并规范化参数。
 * 输入：form 为下载表单元素。
 * 输出：可提交给后端的下载任务参数。
 */
function offlineDownloadPayloadFromForm(form) {
  syncOfflineDownloadForm(form);
  const values = readOfflineDownloadFormValues(form);
  const boxes = offlineBoxesForBounds(values.bounds);
  return {
    provider: values.providerKey,
    name: form.elements.name.value,
    min_zoom: values.minZoom,
    max_zoom: values.maxZoom,
    source_max_zoom: values.sourceMaxZoom,
    base_max_zoom: values.baseMaxZoom,
    tiered: values.tiered,
    base_west: OFFLINE_MAP_GLOBAL_BOUNDS.west,
    base_south: OFFLINE_MAP_GLOBAL_BOUNDS.south,
    base_east: OFFLINE_MAP_GLOBAL_BOUNDS.east,
    base_north: OFFLINE_MAP_GLOBAL_BOUNDS.north,
    west: values.bounds?.west,
    south: values.bounds?.south,
    east: values.bounds?.east,
    north: values.bounds?.north,
    boxes,
    crosses_antimeridian: Boolean(values.bounds && values.bounds.west > values.bounds.east),
  };
}

/**
 * 功能：处理离线地图弹窗中的按钮点击。
 * 输入：event 为点击事件。
 * 输出：无返回值；根据按钮动作调用对应 API。
 */
function handleOfflineModalClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) {
    return;
  }
  if (target.closest("[data-offline-close]")) {
    closeOfflineMapManager();
    return;
  }
  const tabButton = target.closest("[data-offline-tab]");
  if (tabButton) {
    setOfflineMapManagerTab(tabButton.dataset.offlineTab);
    return;
  }
  const boundsButton = target.closest("[data-offline-bounds-action]");
  if (boundsButton) {
    handleOfflineBoundsAction(boundsButton.dataset.offlineBoundsAction);
    return;
  }
  const actionButton = target.closest("[data-offline-action]");
  if (!actionButton) {
    return;
  }
  handleOfflineResourceAction(actionButton).catch(setErrorStatus);
}

/**
 * 功能：处理离线下载表单参数变化。
 * 输入：event 为 input/change 事件。
 * 输出：无返回值；同步资源名、范围、估算和按钮状态。
 */
function handleOfflineDownloadFormChange(event) {
  const form = event.target instanceof Element ? event.target.closest("#offlineDownloadForm") : null;
  if (!form) {
    return;
  }
  state.offlineDownloadError = "";
  syncOfflineDownloadForm(form);
}

/**
 * 功能：处理离线地图资源管理动作。
 * 输入：button 为带 data-offline-action 的按钮。
 * 输出：Promise，完成后刷新弹窗状态。
 */
async function handleOfflineResourceAction(button) {
  const action = button.dataset.offlineAction;
  const id = button.dataset.resourceId;
  const name = button.dataset.name || "";
  if (action === "import") {
    button.disabled = true;
    button.textContent = t("offline.action.importing");
    try {
      const payload = await runtime.importOfflineMap();
      if (!payload?.pending_native) {
        await handleNativeOfflineMapImported(payload || {});
      }
    } catch (error) {
      await handleNativeOfflineMapImported({
        error: true,
        message: cleanErrorMessage(error?.message || t("offline.importFailed")),
      });
    }
    return;
  }
  if (action === "refresh") {
    await refreshOfflineMapStatus();
    return;
  }
  if (action === "cancel-download") {
    button.disabled = true;
    button.textContent = t("offline.state.canceling");
    try {
      const response = await fetchJson("/api/offline-maps/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      invalidateDetailRefresh("offline-map-status");
      state.offlineMapStatus = {
        ...(state.offlineMapStatus || {}),
        download_job: response.download_job,
      };
      renderOfflineMapModal({ partial: true });
      scheduleOfflineMapPoll();
      setStatus(t("offline.cancelRequested"));
    } catch (error) {
      button.disabled = false;
      button.textContent = t("offline.cancelDownload");
      throw error;
    }
    return;
  }
  if (action === "select") {
    const result = await fetchJson("/api/offline-maps/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, name }),
    });
    invalidateDetailRefresh("offline-map-status");
    applyOfflineCatalog(result, true);
    setStatus(t("offline.selectedResource", { name }));
    return;
  }
  if (action === "delete") {
    if (!window.confirm(t("offline.deleteConfirm", { name }))) {
      return;
    }
    const result = await fetchJson("/api/offline-maps/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, name }),
    });
    invalidateDetailRefresh("offline-map-status");
    applyOfflineCatalog(result);
    setStatus(t("offline.deletedResource", { name }));
    return;
  }
  if (action === "compact") {
    button.disabled = true;
    button.textContent = t("offline.compacting");
    try {
      const result = await fetchJson("/api/offline-maps/compact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, name }),
      });
      invalidateDetailRefresh("offline-map-status");
      applyOfflineCatalog(result);
      setStatus(result.message || t("offline.compactedResource", { name }), !result.supported);
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = t("offline.action.compact");
      }
    }
  }
}

/**
 * 功能：处理离线地图下载表单提交。
 * 输入：event 为表单提交事件。
 * 输出：无返回值；启动后端下载任务并开启轮询。
 */
function handleOfflineDownloadSubmit(event) {
  if (!(event.target instanceof HTMLFormElement) || event.target.id !== "offlineDownloadForm") {
    return;
  }
  event.preventDefault();
  state.offlineDownloadError = "";
  const payload = offlineDownloadPayloadFromForm(event.target);
  fetchJson("/api/offline-maps/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
    .then((response) => {
      if (!response.download_job?.running || response.download_job.aborted) {
        throw new Error(response.download_job?.message || t("offline.unavailable"));
      }
      invalidateDetailRefresh("offline-map-status");
      state.offlineMapStatus = {
        ...(state.offlineMapStatus || {}),
        download_job: response.download_job,
      };
      renderOfflineMapModal({ partial: true });
      scheduleOfflineMapPoll();
      setStatus(t("offline.startedDownload", { name: response.download_job.name }));
      if (event.target.elements.cache_dem?.checked && (state.currentRoutePayload?.points?.length || 0) >= 2) {
        warmCorridorDemTiles(state.currentRoutePayload.points).catch(() => {});
      }
      if (event.target.elements.save_weather_snapshot?.checked) {
        const saved = saveCalculateWeatherSnapshotCompat();
        const statusNode = event.target.querySelector("#offlineCorridorStatus");
        if (statusNode && saved) {
          statusNode.textContent = tFallback("offline.corridor.snapshotReady", {}, "已有离线气象快照", "Weather snapshot saved");
        }
      }
    })
    .catch((error) => {
      const message = localizedErrorMessage(error.message);
      state.offlineDownloadError = message;
      const alert = event.target.querySelector("#offlineDownloadError");
      if (alert) {
        alert.textContent = message;
        alert.classList.remove("hidden");
      }
      const estimate = event.target.querySelector("#offlineDownloadEstimate");
      if (estimate) {
        estimate.textContent = t("offline.downloadNotStarted", { message });
        estimate.classList.add("error");
      }
      if (state.offlineMapStatus?.download_job && !state.offlineMapStatus.download_job.running) {
        state.offlineMapStatus.download_job = null;
        const jobArea = offlineMapModalElement?.querySelector("#offlineDownloadJobArea");
        if (jobArea) {
          jobArea.innerHTML = offlineJobHtml(null);
        }
      }
      setStatus(message, true);
    });
}

/**
 * 功能：刷新离线地图管理状态。
 * 输入：无。
 * 输出：Promise，解析为最新离线地图状态。
 */
async function refreshOfflineMapStatus({ poll = false } = {}) {
  const before = state.offlineMapStatus;
  const payload = await fetchJson("/api/offline-maps");
  if (before !== state.offlineMapStatus) return state.offlineMapStatus;
  return applyOfflineCatalog(payload, false, { poll });
}

function applyOfflineCatalog(payload, activate = false, { poll = false } = {}) {
  const previousJob = state.offlineMapStatus?.download_job;
  const previous = activeOfflineResource();
  const current = activeOfflineResource(payload);
  const changed = (previous?.id || previous?.name) !== (current?.id || current?.name)
    || previous?.kind !== current?.kind || previous?.revision !== current?.revision
    || (previousJob?.running && !payload.download_job?.running);
  state.offlineMapStatus = payload;
  updateOfflineMapSettingsSummary(payload);
  renderOfflineMapModal({ partial: poll && !changed });
  if (state.baseMap === "offline" && !hasActiveOfflineDisplayResource(payload)) {
    const noInstalledOfflineMaps = !hasOfflineResources(payload);
    const shouldOpenManager = !logOfflinePrevious && state.offlineSelectionRequested && noInstalledOfflineMaps;
    state.offlineSelectionRequested = false;
    handleOfflineTerrainUnavailable({
      openManager: shouldOpenManager,
      preserveSettingsMode: shouldOpenManager || currentMapSourceMode() === "offline",
      messageKey: noInstalledOfflineMaps ? "offline.notInstalledPrompt" : "offline.unavailable",
    });
    scheduleOfflineMapPoll();
    return payload;
  }
  if (changed) refreshOfflineBaseLayer();
  if (activate || (changed && state.baseMap === "offline")) setBaseMap("offline");
  state.offlineSelectionRequested = false;
  if (previousJob?.running && payload.download_job && !payload.download_job.running) {
    const failed = Boolean(payload.download_job.aborted || payload.download_job.partial);
    setStatus(failed || currentLanguage() === "zh-Hans" ? payload.download_job.message : t("offline.downloadEnded"), failed);
  }
  scheduleOfflineMapPoll();
  return payload;
}

/**
 * 功能：在下载任务运行时定时刷新离线地图状态。
 * 输入：无。
 * 输出：无返回值；使用 timeout 安排下一次刷新。
 */
function scheduleOfflineMapPoll() {
  window.clearTimeout(state.offlineMapPollTimer);
  state.offlineMapPollTimer = 0;
  const modalHidden = offlineMapModalElement?.classList.contains("hidden") ?? true;
  const settingsVisible = state.activeMobileTab === "settings" || state.activeDetailTab === "settings";
  if (!state.offlineMapStatus?.download_job?.running || (modalHidden && !settingsVisible)) {
    return;
  }
  state.offlineMapPollTimer = window.setTimeout(() => {
    refreshOfflineMapStatus({ poll: true }).catch(setErrorStatus);
  }, 1400);
}

/**
 * 功能：获取 `fetchJson` 对应的业务逻辑。
 * 输入：path、options。
 * 输出：Promise，解析为函数处理结果。
 */
async function fetchJson(path, options = {}) {
  const { superseded, ...rawFetchOptions } = options;
  const generation = state.databaseGeneration;
  const databaseBound = /^\/api\/(header|airport|search|nav-overlay|procedure|route|airway|databases\/list)/.test(path);
  const fetchOptions = runtime.authorizeFetchOptions(rawFetchOptions);
  const requestWasCancelled = () => (
    (databaseBound && generation !== state.databaseGeneration)
    || Boolean(fetchOptions.signal?.aborted)
    || (typeof superseded === "function" && Boolean(superseded()))
  );
  const abortError = () => new DOMException("Operation was aborted.", "AbortError");
  if (requestWasCancelled()) {
    throw abortError();
  }
  const response = await fetch(path, fetchOptions);
  if (response.ok && path.startsWith("/api/nav-overlay?")) {
    const packed = response.headers.get("Content-Type")?.startsWith("application/octet-stream");
    const data = packed ? await response.arrayBuffer() : await response.json();
    if (requestWasCancelled()) throw abortError();
    return packed ? decodeAirways(data) : data;
  }
  let rawBody = "";
  try {
    rawBody = await response.text();
  } catch (error) {
    if (requestWasCancelled()) {
      throw abortError();
    }
    throw error;
  }
  if (requestWasCancelled()) {
    throw abortError();
  }
  let data = {};
  if (rawBody.trim()) {
    try {
      data = JSON.parse(rawBody);
    } catch (_error) {
      if (response.ok) {
        throw new Error(t("error.invalidJson"));
      }
    }
  } else if (response.ok) {
    // WKURLSchemeHandler 的取消竞态偶尔会把已被新代次取代的请求表现为
    // 200 + 空 body。调用方提供 superseded 判定时把它归为取消；真实的
    // 非空损坏响应仍按 invalid JSON 报错。
    if (requestWasCancelled()) {
      throw abortError();
    }
    throw new Error(t("error.invalidJson"));
  }
  if (!response.ok) {
    throw new Error(data.error || `Request failed: ${response.status}`);
  }
  return data;
}

/**
 * 功能：执行 `debounce` 对应的业务逻辑。
 * 输入：fn、wait。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function debounce(fn, wait = 220) {
  let timeout;
  return (...args) => {
    window.clearTimeout(timeout);
    timeout = window.setTimeout(() => fn(...args), wait);
  };
}

/**
 * 功能：执行 `clampZoom` 对应的业务逻辑。
 * 输入：mapInstance、zoom。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function clampZoom(mapInstance, zoom) {
  const minZoom = mapInstance.getMinZoom();
  const maxZoom = mapInstance.getMaxZoom();
  return Math.max(minZoom, Math.min(maxZoom, zoom));
}

/**
 * 功能：获取地图容器内的事件坐标。
 * 输入：主地图上的浏览器事件。
 * 输出：Leaflet point。
 */
function mapContainerPointFromEvent(event) {
  const { mapRect: bounds, scaleX, scaleY } = mapViewportMetrics();
  return L.point(
    (event.clientX - bounds.left) / scaleX,
    (event.clientY - bounds.top) / scaleY,
  );
}

/**
 * 功能：按地图容器坐标缩放，供滚轮、触控板和双击共用。
 * 输入：mapInstance、anchorPoint、zoom、options。
 * 输出：更新地图相机。
 */
function zoomAroundContainerPoint(mapInstance, anchorPoint, zoom, options = {}) {
  const nextZoom = clampZoom(mapInstance, zoom);
  mapInstance.setZoomAround(anchorPoint, nextZoom, options);
}

/**
 * 功能：取消尚未打开的地图 popup 点击动作。
 * 输入：无。
 * 输出：清空 pending timer。
 */
function cancelPendingMapPopupAction() {
  if (!state.pendingMapPopupTimer) {
    return;
  }
  window.clearTimeout(state.pendingMapPopupTimer);
  state.pendingMapPopupTimer = 0;
}

/**
 * 功能：在地图缩放手势期间临时禁止 popup 点击动作。
 * 输入：duration 为保护时长。
 * 输出：取消待打开 popup，并设置保护时间窗。
 */
function suppressMapPopupActions(duration = MAP_ZOOM.doubleClickPopupGuard) {
  cancelPendingMapPopupAction();
  state.mapPopupSuppressUntil = Math.max(
    state.mapPopupSuppressUntil || 0,
    window.performance.now() + duration,
  );
}

/**
 * 功能：判断当前地图点击是否应被双击/缩放手势吞掉。
 * 输入：event 为 Leaflet 事件。
 * 输出：需要忽略 popup 动作时返回 true。
 */
function shouldSuppressMapPopupAction(event) {
  if (window.performance.now() < (state.mapPopupSuppressUntil || 0)) {
    return true;
  }
  if ((event?.originalEvent?.detail || 0) > 1) {
    suppressMapPopupActions();
    return true;
  }
  return false;
}

/**
 * 功能：延迟执行地图 popup 动作，让双击缩放有机会取消第一次点击。
 * 输入：event、action。
 * 输出：调度成功返回 true。
 */
function scheduleMapPopupAction(event, action) {
  stopMapEvent(event);
  if (event?._plannerMapPopupScheduled || event?.originalEvent?._plannerMapPopupScheduled) {
    if (shouldSuppressMapPopupAction(event)) {
      return false;
    }
    action();
    return true;
  }
  if (shouldSuppressMapPopupAction(event)) {
    return false;
  }
  cancelPendingMapPopupAction();
  const delay = (event?.originalEvent?.detail || 0) === 1
    ? MAP_ZOOM.doubleClickPopupDelay
    : 0;
  const run = () => {
    state.pendingMapPopupTimer = 0;
    if (window.performance.now() < (state.mapPopupSuppressUntil || 0)) {
      return;
    }
    if (event) {
      event._plannerMapPopupScheduled = true;
    }
    if (event?.originalEvent) {
      event.originalEvent._plannerMapPopupScheduled = true;
    }
    try {
      action();
    } finally {
      if (event) {
        event._plannerMapPopupScheduled = false;
      }
      if (event?.originalEvent) {
        event.originalEvent._plannerMapPopupScheduled = false;
      }
    }
  };
  if (delay <= 0) {
    run();
  } else {
    state.pendingMapPopupTimer = window.setTimeout(run, delay);
  }
  return true;
}


/**
 * 功能：安装主地图双击缩放，并阻止双击落到弹窗点击逻辑。
 * 输入：mapInstance。
 * 输出：dblclick 仅缩放地图，不打开航点 / 航路弹窗。
 */
function installMapDoubleClickZoom(mapInstance) {
  mapInstance.doubleClickZoom?.disable();
  const container = mapInstance.getContainer();
  const interactiveControlSelector = "button, input, textarea, select, a, label, summary, [role='button'], .leaflet-control, .leaflet-popup, .telemetry-hud-strip, .telemetry-panel, .map-type-menu, .offline-map-dialog";
  container.addEventListener(
    "click",
    (event) => {
      if ((event.detail || 0) <= 1) {
        return;
      }
      // Always exclude interactive controls BEFORE suppressing multi-click events
      // so rapid +/- zoom clicks (detail = 1, 2, 3) reach the zoom accumulator.
      if (event.target instanceof Element && event.target.closest(interactiveControlSelector)) {
        return;
      }
      suppressMapPopupActions();
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
    },
    { capture: true },
  );
  container.addEventListener(
    "dblclick",
    (event) => {
      if (event.target instanceof Element && event.target.closest(interactiveControlSelector)) {
        return;
      }
      suppressMapPopupActions();
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      const direction = event.shiftKey ? -1 : 1;
      const anchorPoint = mapContainerPointFromEvent(event);
      zoomAroundContainerPoint(
        mapInstance,
        anchorPoint,
        mapInstance.getZoom() + (MAP_ZOOM.doubleClickStep * direction),
        { animate: true },
      );
    },
    { capture: true },
  );
}

/**
 * 功能：禁用地图空白处双击/双击触控缩放，保留单指拖动、双指缩放和控件点击。
 * 输入：mapInstance 为 Leaflet 地图实例。
 * 输出：无返回值；关闭 doubleClickZoom 并拦截 dblclick 默认行为。
 */
function disableDoubleTapZoom(mapInstance) {
  mapInstance.doubleClickZoom?.disable();
  const container = mapInstance.getContainer();
  container.addEventListener(
    "dblclick",
    (event) => {
      if (event.target instanceof Element && event.target.closest("button, input, textarea, select, a")) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true },
  );
}

/**
 * 功能：判断触控目标是否属于原生交互控件。
 * 输入：target 为事件目标。
 * 输出：按钮、输入框、链接、Leaflet 控件和弹窗类控件返回 true。
 */
function isNativeInteractiveTarget(target) {
  return target instanceof Element && Boolean(target.closest(
    "button, input, textarea, select, a, label, summary, [contenteditable='true'], .leaflet-control, .leaflet-popup, .telemetry-hud-strip, .map-type-menu, .offline-map-dialog",
  ));
}

/**
 * 功能：阻止页面级双击放大，同时不影响输入框、按钮和地图控件的正常点击。
 * 输入：event 为 dblclick 或第二次 touchend 事件。
 * 输出：拦截成功返回 true。
 */
function suppressPageZoomEvent(event) {
  if (isNativeInteractiveTarget(event.target)) {
    return false;
  }
  if (event.target instanceof Element && event.target.closest("#map")) {
    return false;
  }
  event.preventDefault();
  event.stopPropagation();
  return true;
}

/**
 * 功能：防止 iOS WKWebView 在地图或面板空白处双击/双触时触发页面级放大。
 * 输入：无。
 * 输出：安装 document 级捕获监听；保留单指拖动、双指缩放、按钮点击和文本输入。
 */
function installPageDoubleTapZoomGuard() {
  let lastTouchEndAt = 0;
  document.addEventListener(
    "dblclick",
    (event) => {
      suppressPageZoomEvent(event);
    },
    { capture: true },
  );
  document.addEventListener(
    "touchend",
    (event) => {
      if (event.touches.length > 0 || event.changedTouches.length !== 1) {
        return;
      }
      if (isNativeInteractiveTarget(event.target)) {
        lastTouchEndAt = 0;
        return;
      }
      const timestamp = event.timeStamp || window.performance.now();
      if (timestamp - lastTouchEndAt > 0 && timestamp - lastTouchEndAt < DOUBLE_TAP_ZOOM_GUARD_MS) {
        suppressPageZoomEvent(event);
        lastTouchEndAt = 0;
        return;
      }
      lastTouchEndAt = timestamp;
    },
    { capture: true, passive: false },
  );
}

/**
 * 功能：锁住竖屏移动工作台的页面级滚动，并在键盘出现时把工作台重新排进可见视口。
 * 输入：无。
 * 输出：安装轻量监听；键盘态隐藏底部 Tab，让当前输入面板停在键盘上方。
 */
function installMobileViewportLock() {
  if (!supportsMobileWorkbenchLayout()) {
    return;
  }
  const root = document.documentElement;
  const KEYBOARD_INPUT_TYPES = new Set([
    "",
    "text",
    "search",
    "number",
    "tel",
    "email",
    "password",
    "url",
  ]);
  const isKeyboardInputControl = (element) => {
    if (!(element instanceof Element) || !element.isConnected) {
      return false;
    }
    if (element.hasAttribute("disabled") || element.getAttribute("readonly") !== null) {
      return false;
    }
    const tag = element.tagName.toLowerCase();
    if (tag === "textarea") {
      return true;
    }
    if (tag === "input") {
      const type = String(element.getAttribute("type") || "text").trim().toLowerCase();
      return KEYBOARD_INPUT_TYPES.has(type);
    }
    return element.getAttribute("contenteditable") === "true";
  };
  const currentViewportWidth = () => Math.round(window.innerWidth || document.documentElement.clientWidth || 0);
  const currentViewportHeight = () => Math.max(window.innerHeight || 0, document.documentElement.clientHeight || 0);
  const currentOrientationKey = () => {
    const w = currentViewportWidth();
    const h = currentViewportHeight();
    if (window.matchMedia) {
      return window.matchMedia("(orientation: portrait)").matches ? "portrait" : "landscape";
    }
    return h >= w ? "portrait" : "landscape";
  };
  let lastBaselineWidth = currentViewportWidth();
  let lastOrientationKey = currentOrientationKey();
  let layoutViewportHeight = currentViewportHeight();
  const rebaseViewportBaseline = () => {
    lastBaselineWidth = currentViewportWidth();
    lastOrientationKey = currentOrientationKey();
    layoutViewportHeight = currentViewportHeight();
  };
  const resetDocumentScroll = () => {
    const scrollingElement = document.scrollingElement || document.documentElement;
    if (window.scrollX || window.scrollY || scrollingElement.scrollTop || document.body.scrollTop) {
      window.scrollTo(0, 0);
      scrollingElement.scrollTop = 0;
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  };
  const activeInputControl = () => {
    const active = document.activeElement;
    return isKeyboardInputControl(active) ? active : null;
  };
  const focusedControl = () => {
    const active = activeInputControl();
    if (active) {
      return active;
    }
    return isKeyboardInputControl(state.mobileFocusedControl) ? state.mobileFocusedControl : null;
  };
  const visualHeight = () => {
    const viewport = window.visualViewport;
    return Math.max(320, Math.round(viewport?.height || window.innerHeight || document.documentElement.clientHeight || 0));
  };
  const keyboardOverlap = () => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return 0;
    }
    const widthNow = currentViewportWidth();
    const orientationNow = currentOrientationKey();
    const measuredLayoutHeight = currentViewportHeight();
    // Rebase unfocused viewport height whenever viewport width or orientation changes
    // (e.g. Portrait -> Landscape) so portrait height never leaks into landscape overlap.
    if (Math.abs(widthNow - lastBaselineWidth) > 2 || orientationNow !== lastOrientationKey) {
      lastBaselineWidth = widthNow;
      lastOrientationKey = orientationNow;
      layoutViewportHeight = measuredLayoutHeight;
    }
    const vpScale = Number(viewport.scale || 1);
    const effectiveVisualHeight = vpScale > 1.02 ? viewport.height * vpScale : viewport.height;
    if (!focusedControl() || effectiveVisualHeight >= measuredLayoutHeight - 2) {
      layoutViewportHeight = measuredLayoutHeight;
    } else {
      layoutViewportHeight = Math.max(layoutViewportHeight, measuredLayoutHeight);
    }
    return Math.max(0, layoutViewportHeight - effectiveVisualHeight - Math.max(0, viewport.offsetTop || 0));
  };
  const refreshMapAfterLayout = () => {
    window.setTimeout(() => invalidateMapSizeWithoutDrift({ animate: false, pan: false }), 40);
    window.setTimeout(() => invalidateMapSizeWithoutDrift({ animate: false, pan: false }), 260);
  };
  const setKeyboardLayout = (open, overlap = 0) => {
    const roundedOverlap = Math.max(0, Math.round(overlap));
    const visible = open ? visualHeight() : 0;
    const changed = Boolean(document.body.dataset.mobileKeyboard) !== open
      || roundedOverlap !== state.mobileKeyboardLift
      || visible !== state.mobileVisualHeight;
    state.mobileKeyboardLift = roundedOverlap;
    state.mobileVisualHeight = visible;
    root.style.setProperty("--mobile-keyboard-height", `${roundedOverlap}px`);
    root.style.setProperty(
      "--mobile-visual-height",
      open ? `${(visible / effectiveUIZoomScale()).toFixed(2)}px` : "100%",
    );
    if (open) {
      document.body.dataset.mobileKeyboard = "open";
    } else {
      delete document.body.dataset.mobileKeyboard;
    }
    if (changed) {
      refreshMapAfterLayout();
    }
  };
  const ensureFocusedControlVisible = () => {
    const control = focusedControl();
    if (!control) {
      return;
    }
    const scrollHost = control.closest(".planner-panel, .detail-panel, .offline-map-panels, .offline-map-dialog");
    if (!(scrollHost instanceof HTMLElement)) {
      return;
    }
    const scale = effectiveUIZoomScale();
    const viewport = window.visualViewport;
    const viewportTop = Math.max(0, Math.round(viewport?.offsetTop || 0));
    const viewportBottom = Math.round((viewport?.height || window.innerHeight || document.documentElement.clientHeight || 0) + viewportTop);
    const rect = control.getBoundingClientRect();
    const hostRect = scrollHost.getBoundingClientRect();
    const marginPx = MOBILE_KEYBOARD_MARGIN_PX * scale;
    const topLimit = Math.max(hostRect.top, viewportTop) + marginPx;
    const bottomLimit = Math.min(hostRect.bottom, viewportBottom) - marginPx;
    if (rect.bottom > bottomLimit) {
      scrollHost.scrollTop += Math.ceil((rect.bottom - bottomLimit) / scale);
    } else if (rect.top < topLimit) {
      scrollHost.scrollTop -= Math.ceil((topLimit - rect.top) / scale);
    }
  };
  const updateKeyboardLayout = () => {
    state.mobileKeyboardFrame = 0;
    if (!isMobileWorkbenchLayout()) {
      setKeyboardLayout(false, 0);
      return;
    }
    resetDocumentScroll();
    const control = focusedControl();
    const overlap = keyboardOverlap();
    const open = Boolean(control && overlap > MOBILE_KEYBOARD_MIN_OVERLAP_PX);
    setKeyboardLayout(open, open ? overlap : 0);
    if (open) {
      window.requestAnimationFrame(ensureFocusedControlVisible);
      window.setTimeout(ensureFocusedControlVisible, 150);
    }
  };
  const scheduleKeyboardLayout = () => {
    if (state.mobileKeyboardFrame) {
      window.cancelAnimationFrame(state.mobileKeyboardFrame);
    }
    state.mobileKeyboardFrame = window.requestAnimationFrame(updateKeyboardLayout);
  };
  const scheduleReset = () => {
    window.requestAnimationFrame(resetDocumentScroll);
    window.setTimeout(resetDocumentScroll, 80);
    scheduleKeyboardLayout();
  };
  window.addEventListener("scroll", scheduleReset, { passive: true });
  window.addEventListener("resize", () => {
    if (Math.abs(currentViewportWidth() - lastBaselineWidth) > 2 || currentOrientationKey() !== lastOrientationKey) {
      rebaseViewportBaseline();
    }
    scheduleReset();
  }, { passive: true });
  window.addEventListener("orientationchange", () => {
    rebaseViewportBaseline();
    scheduleReset();
  }, { passive: true });
  window.visualViewport?.addEventListener?.("resize", scheduleReset, { passive: true });
  window.visualViewport?.addEventListener?.("scroll", scheduleReset, { passive: true });
  let mobileKeyboardFocusTimers = [];
  const clearMobileKeyboardFocusTimers = () => {
    mobileKeyboardFocusTimers.forEach((timerId) => window.clearTimeout(timerId));
    mobileKeyboardFocusTimers = [];
  };
  document.addEventListener(
    "focusin",
    (event) => {
      if (isKeyboardInputControl(event.target)) {
        state.mobileFocusedControl = event.target;
        window.clearTimeout(state.mobileKeyboardResetTimer);
        clearMobileKeyboardFocusTimers();
        scheduleReset();
        [80, 160, 280, 460, 660].forEach((delay) => {
          mobileKeyboardFocusTimers.push(window.setTimeout(scheduleKeyboardLayout, delay));
        });
      }
    },
    true,
  );
  document.addEventListener(
    "focusout",
    () => {
      clearMobileKeyboardFocusTimers();
      scheduleReset();
      window.clearTimeout(state.mobileKeyboardResetTimer);
      state.mobileKeyboardResetTimer = window.setTimeout(() => {
        if (!activeInputControl()) {
          state.mobileFocusedControl = null;
          setKeyboardLayout(false, 0);
        }
      }, 110);
    },
    true,
  );
  scheduleReset();
}

function clampMobilePanelMapRatio(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return MOBILE_PANEL_DEFAULT_MAP_RATIO;
  }
  const clamped = Math.max(MOBILE_PANEL_MIN_MAP_RATIO, Math.min(MOBILE_PANEL_DEFAULT_MAP_RATIO, numeric));
  if (Math.abs(clamped - MOBILE_PANEL_DEFAULT_MAP_RATIO) < MOBILE_PANEL_RATIO_STEP) {
    return MOBILE_PANEL_DEFAULT_MAP_RATIO;
  }
  if (Math.abs(clamped - MOBILE_PANEL_MIN_MAP_RATIO) < MOBILE_PANEL_RATIO_STEP) {
    return MOBILE_PANEL_MIN_MAP_RATIO;
  }
  return Math.round(clamped / MOBILE_PANEL_RATIO_STEP) * MOBILE_PANEL_RATIO_STEP;
}

function cancelScheduledRouteAutoFit() {
  state.routeAutoFitVersion += 1;
  if (state.routeAutoFitTimer) {
    window.clearTimeout(state.routeAutoFitTimer);
    state.routeAutoFitTimer = 0;
  }
}

/**
 * 功能：记录地图视图已离开“整条航路自动适配”意图。
 * 输入：intent 为 manual（用户手势）或 focused（机场/程序/轨迹局部视图）。
 * 输出：后续 banner / resize 不再抢回整条航路视野。
 */
function markRouteViewportIntent(intent = "manual") {
  if (!state.currentRoutePayload && !state.routeAutoFitLatLngs.length) {
    return;
  }
  state.routeViewportIntent = intent;
  cancelScheduledRouteAutoFit();
}

function rememberRouteAutoFitLatLngs(points) {
  state.routeAutoFitLatLngs = (points || []).flatMap((point) => {
    const lat = Number(point?.lat ?? point?.[0]);
    const lon = Number(point?.lon ?? point?.lng ?? point?.[1]);
    return Number.isFinite(lat) && Number.isFinite(lon) ? [[lat, lon]] : [];
  });
}

function routeAutoFitPadding() {
  return isCompactPhoneMap() ? [42, 42] : [36, 36];
}

function fitRememberedRouteBounds(options = {}) {
  if (state.routeAutoFitLatLngs.length < 2) {
    return false;
  }
  state.routeViewportIntent = "auto";
  state.programmaticMapViewUntil = performance.now() + 1200;
  state.routeAutoFitPasses++;
  state.routeAutoFitLastSize = [map.getSize().x, map.getSize().y];
  map.fitBounds(L.latLngBounds(state.routeAutoFitLatLngs), {
    padding: options.padding || routeAutoFitPadding(),
    animate: Boolean(options.animate),
    duration: options.animate ? (options.duration ?? 0.28) : undefined,
    ...(Number.isFinite(options.maxZoom) ? { maxZoom: options.maxZoom } : {}),
  });
  return true;
}

/**
 * 功能：在移动 banner / 详情布局稳定后重新适配航路。
 * 边界：只有仍处于 auto 意图时执行；用户平移、缩放或进入局部预览后静默取消。
 */
function hasAutoFitRouteIntent() {
  return state.routeViewportIntent === "auto" && state.routeAutoFitLatLngs.length >= 2
    && !map._popup?.isOpen() && !(state.telemetryMode !== "off" && state.telemetryFollow);
}

function canAutoFitRoute() {
  return hasAutoFitRouteIntent()
    && !map._animatingZoom && !map._panAnim?._inProgress;
}

function scheduleRouteAutoFitAfterLayout(delayMs = 150) {
  if (!hasAutoFitRouteIntent()) return;
  cancelScheduledRouteAutoFit();
  const version = state.routeAutoFitVersion;
  const attempt = () => {
    state.routeAutoFitTimer = 0;
    if (version !== state.routeAutoFitVersion || !hasAutoFitRouteIntent()) return;
    if (!canAutoFitRoute()) {
      state.routeAutoFitTimer = window.setTimeout(attempt, 32);
      return;
    }
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (version !== state.routeAutoFitVersion || !canAutoFitRoute()) {
          return;
        }
        map.invalidateSize({ animate: false, pan: false });
        fitRememberedRouteBounds({ animate: false });
        scheduleRouteLabelRender();
      });
    });
  };
  state.routeAutoFitTimer = window.setTimeout(attempt, Math.max(0, delayMs));
}

function syncMapAfterMobilePanelResize() {
  if (state.mobilePanelResizeFrame) {
    window.cancelAnimationFrame(state.mobilePanelResizeFrame);
    state.mobilePanelResizeFrame = 0;
  }
  if (vectorMapResizeFrame) {
    window.cancelAnimationFrame(vectorMapResizeFrame);
    vectorMapResizeFrame = 0;
  }
  state.mobilePanelDeferredVectorResize = false;
  updateMapHeightBand(map.getContainer());
  const shouldRefitRoute = hasAutoFitRouteIntent();
  if (shouldRefitRoute && (map._animatingZoom || map._panAnim?._inProgress)) {
    map.stop();
  }
  const prevSuppress = state.suppressRouteAutoFitOnResize;
  state.suppressRouteAutoFitOnResize = true;
  cancelScheduledRouteAutoFit();
  try {
    invalidateMapSizeWithoutDrift({ animate: false, pan: false });
    if (vectorMapResizeFrame) {
      window.cancelAnimationFrame(vectorMapResizeFrame);
      vectorMapResizeFrame = 0;
    }
    if (vectorMap && isVectorBaseMap()) {
      const sizeKey = `${vectorMapContainer.clientWidth}:${vectorMapContainer.clientHeight}:${window.devicePixelRatio}`;
      vectorMapLastSizeKey = sizeKey;
      vectorMap.resize();
      syncVectorMap();
    }
  } finally {
    state.suppressRouteAutoFitOnResize = prevSuppress;
  }
  // Refit after the grid has committed its new size, never during the drag.
  // Two animation frames avoid fitting against the old mobile sheet height.
  // A manual camera, focused procedure or open popup retains its own anchor.
  if (shouldRefitRoute && hasAutoFitRouteIntent() && isMobileWorkbenchLayout()) {
    // Keep the immediate view usable and schedule a second fit after the CSS
    // sheet transition/ResizeObserver tail has committed its final size.
    fitRememberedRouteBounds({ animate: false });
    scheduleRouteLabelRender();
    scheduleRouteAutoFitAfterLayout(240);
  }
}

function scheduleMobilePanelMapResize() {
  if (state.mobilePanelResizeFrame) {
    return;
  }
  state.mobilePanelResizeFrame = window.requestAnimationFrame(() => {
    state.mobilePanelResizeFrame = 0;
    syncMapAfterMobilePanelResize();
  });
}

function applyMobilePanelStateDataset(ratio) {
  document.body.dataset.mobilePanel = ratio <= MOBILE_PANEL_MIN_MAP_RATIO + 0.5 ? "expanded" : "custom";
  if (Math.abs(ratio - MOBILE_PANEL_DEFAULT_MAP_RATIO) < 0.5) {
    delete document.body.dataset.mobilePanel;
  }
}

function mobilePanelPanelRatioForMapRatio(ratio) {
  return Math.max(100 - ratio, 100 - MOBILE_PANEL_DEFAULT_MAP_RATIO);
}

function setMobilePanelDragVariable(name, value) {
  const rootStyle = document.documentElement.style;
  if (rootStyle.getPropertyValue(name) === value) {
    return;
  }
  rootStyle.setProperty(name, value);
}

function clearMobilePanelDragVariables() {
  ["--mobile-map-row-size", "--mobile-panel-row-size"].forEach((name) => {
    document.documentElement.style.removeProperty(name);
  });
  state.mobilePanelMapRowValue = "";
  state.mobilePanelPanelRowValue = "";
}

function activeMobilePanelElement() {
  const candidates = [document.querySelector(".planner-panel"), document.querySelector(".detail-panel")];
  return candidates.find((element) => {
    if (!element) {
      return false;
    }
    const style = window.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden";
  }) || candidates.find(Boolean) || null;
}

function mobilePanelTrackHeight() {
  const mapRect = document.querySelector(".map-wrap")?.getBoundingClientRect();
  const panelRect = activeMobilePanelElement()?.getBoundingClientRect();
  const total = (mapRect?.height || 0) + (panelRect?.height || 0);
  return Math.max(1, total || window.innerHeight || 1);
}

function applyMobilePanelDragRatio(value, drag = state.mobilePanelDrag) {
  if (!drag) {
    return;
  }
  const ratio = clampMobilePanelMapRatio(value);
  const panelRatio = mobilePanelPanelRatioForMapRatio(ratio);
  const scale = effectiveUIZoomScale();
  const visualTrackHeight = Math.max(1, drag.trackHeight || mobilePanelTrackHeight());
  // CSS grid row 变量处在页面 zoom 之前，必须把视觉像素除以 effectiveUIZoomScale() 换算为布局像素。
  const layoutTrackHeight = visualTrackHeight / scale;
  const mapRowValue = `${(layoutTrackHeight * (ratio / 100)).toFixed(2)}px`;
  const panelRowValue = `${(layoutTrackHeight * (panelRatio / 100)).toFixed(2)}px`;
  drag.lastRatio = ratio;
  state.mobilePanelMapRatio = ratio;
  if (state.mobilePanelMapRowValue !== mapRowValue) {
    setMobilePanelDragVariable("--mobile-map-row-size", mapRowValue);
    state.mobilePanelMapRowValue = mapRowValue;
  }
  if (state.mobilePanelPanelRowValue !== panelRowValue) {
    setMobilePanelDragVariable("--mobile-panel-row-size", panelRowValue);
    state.mobilePanelPanelRowValue = panelRowValue;
  }
}

function applyMobilePanelMapRatio(value, options = {}) {
  const ratio = clampMobilePanelMapRatio(value);
  state.mobilePanelMapRatio = ratio;
  const panelRatio = mobilePanelPanelRatioForMapRatio(ratio);
  const mapFlexValue = `${ratio}fr`;
  const panelFlexValue = `${panelRatio}fr`;
  if (state.mobilePanelMapFlexValue !== mapFlexValue) {
    document.documentElement.style.setProperty("--mobile-map-flex", mapFlexValue);
    state.mobilePanelMapFlexValue = mapFlexValue;
  }
  if (state.mobilePanelPanelFlexValue !== panelFlexValue) {
    document.documentElement.style.setProperty("--mobile-panel-flex", panelFlexValue);
    state.mobilePanelPanelFlexValue = panelFlexValue;
  }
  if (!options.dragging) {
    delete document.body.dataset.mobilePanelDragging;
    delete document.body.dataset.mobilePanelPressing;
    applyMobilePanelStateDataset(ratio);
    scheduleMobilePanelMapResize();
  }
}

function installDesktopPanelHandle() {
  const handle = elements.desktopPanelHandle;
  const shell = handle?.closest(".shell");
  const panel = elements.detailPanel;
  if (!shell || !panel) return;
  const key = "simnavStackedPanelHeight";
  const minimum = 22;
  const maximum = 72;
  const height = () => shell.clientHeight
    - parseFloat(getComputedStyle(shell).paddingTop) - parseFloat(getComputedStyle(shell).paddingBottom);
  function configure(value) {
    const ratio = Math.max(minimum, Math.min(maximum, value));
    shell.style.setProperty("--stacked-panel-height", `${ratio.toFixed(2)}%`);
    handle.setAttribute("aria-valuenow", String(Math.round(ratio)));
    return ratio;
  }
  const saved = Number(readLocalStorageValue(key));
  handle.setAttribute("aria-valuemin", String(minimum));
  handle.setAttribute("aria-valuemax", String(maximum));
  if (saved > 0) configure(saved);
  function resizeMap() {
    invalidateMapSizeWithoutDrift({ animate: false, pan: false });
    updateMapHeightBand(map.getContainer());
    scheduleVectorMapResizeSync();
    scheduleDetailLayoutSync(state.activeDetailTab);
  }
  let drag = null;
  let frame = 0;
  let pending = 0;
  handle.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary) return;
    const layoutHeight = height();
    if (!(layoutHeight > 0)) return;
    const scale = shell.getBoundingClientRect().height / shell.offsetHeight;
    drag = { id: event.pointerId, y: event.clientY, height: layoutHeight * scale,
      original: 100 * panel.offsetHeight / layoutHeight };
    pending = drag.original;
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.id) return;
    pending = drag.original + 100 * (drag.y - event.clientY) / drag.height;
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      configure(pending);
      resizeMap();
    });
  });
  function finish(event) {
    if (event.pointerId !== drag?.id) return;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const ratio = configure(pending);
    drag = null;
    writeLocalStorageValue(key, String(ratio));
    resizeMap();
  }
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(event, finish);
  handle.addEventListener("keydown", event => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const h = height();
    if (!(h > 0)) return;
    event.preventDefault();
    const current = 100 * panel.offsetHeight / h;
    const value = { Home: minimum, End: maximum, ArrowUp: current + 4, ArrowDown: current - 4 }[event.key];
    writeLocalStorageValue(key, String(configure(value)));
    resizeMap();
  });
  handle.addEventListener("focus", () => {
    const h = height();
    if (!(h > 0)) return;
    handle.setAttribute("aria-valuenow", String(Math.round(100 * panel.offsetHeight / h)));
  });
}

function installMobilePanelDragHandle() {
  const handle = elements.mobilePanelDragHandle;
  if (!handle || !supportsMobileWorkbenchLayout()) {
    return;
  }
  applyMobilePanelMapRatio(state.mobilePanelMapRatio);
  const isPortraitPhone = () => !window.matchMedia || window.matchMedia("(orientation: portrait)").matches;
  const armTapGuard = (drag) => {
    state.mobilePanelTapGuard = {
      until: performance.now() + 460,
      x: drag?.lastX ?? drag?.startX ?? 0,
      y: drag?.lastY ?? drag?.startY ?? 0,
    };
  };
  const eventPointForTapGuard = (event) => {
    const touch = event?.changedTouches?.[0] || event?.touches?.[0];
    const x = Number.isFinite(event?.clientX) ? event.clientX : touch?.clientX;
    const y = Number.isFinite(event?.clientY) ? event.clientY : touch?.clientY;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  };
  const guardedTapTargetIsFormControl = (event) => (
    event.target instanceof Element
    && Boolean(event.target.closest("input, textarea, select"))
  );
  const suppressGuardedTapEvent = (event) => {
    const guard = state.mobilePanelTapGuard;
    if (!guard) {
      return;
    }
    if (performance.now() > guard.until) {
      state.mobilePanelTapGuard = null;
      return;
    }
    if (guardedTapTargetIsFormControl(event)) {
      return;
    }
    const point = eventPointForTapGuard(event);
    if (!point || Math.hypot(point.x - guard.x, point.y - guard.y) > 28) {
      return;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    event.stopImmediatePropagation?.();
  };
  ["click", "auxclick", "mouseup", "mousedown", "touchend"].forEach((type) => {
    document.addEventListener(type, suppressGuardedTapEvent, { capture: true, passive: false });
  });
  const restoreMapDraggingAfterMobilePanelDrag = () => {
    if (state.mobilePanelDisabledMapDragging) {
      state.mobilePanelDisabledMapDragging = false;
      map.dragging?.enable?.();
    }
    if (!state.mobilePanelDrag) {
      delete document.body.dataset.mobilePanelDragging;
      delete document.body.dataset.mobilePanelPressing;
    }
  };
  const togglePanelByTap = () => {
    const isExpanded = state.mobilePanelMapRatio <= MOBILE_PANEL_MIN_MAP_RATIO + 0.5;
    const targetRatio = isExpanded ? MOBILE_PANEL_DEFAULT_MAP_RATIO : MOBILE_PANEL_MIN_MAP_RATIO;
    window.requestAnimationFrame(() => {
      applyMobilePanelMapRatio(targetRatio, { dragging: true });
      applyMobilePanelStateDataset(targetRatio);
      delete document.body.dataset.mobilePanelDragging;
      delete document.body.dataset.mobilePanelPressing;
      syncMapAfterMobilePanelResize();
    });
  };
  const cancelPendingDragFrame = () => {
    if (state.mobilePanelDragFrame) {
      window.cancelAnimationFrame(state.mobilePanelDragFrame);
      state.mobilePanelDragFrame = 0;
    }
    state.mobilePanelDragPendingRatio = null;
  };
  const scheduleDragRatio = (ratio) => {
    const nextRatio = clampMobilePanelMapRatio(ratio);
    if (
      state.mobilePanelDragPendingRatio !== null
      && Math.abs(state.mobilePanelDragPendingRatio - nextRatio) < 0.01
    ) {
      return;
    }
    if (
      state.mobilePanelDragPendingRatio === null
      && Math.abs(state.mobilePanelMapRatio - nextRatio) < 0.01
    ) {
      return;
    }
    state.mobilePanelDragPendingRatio = nextRatio;
    if (state.mobilePanelDragFrame) {
      return;
    }
    state.mobilePanelDragFrame = window.requestAnimationFrame(() => {
      state.mobilePanelDragFrame = 0;
      const pendingRatio = state.mobilePanelDragPendingRatio;
      state.mobilePanelDragPendingRatio = null;
      if (pendingRatio !== null && state.mobilePanelDrag?.previewing) {
        applyMobilePanelDragRatio(pendingRatio);
      }
    });
  };
  const finishDrag = (event) => {
    const drag = state.mobilePanelDrag;
    if (!drag) {
      restoreMapDraggingAfterMobilePanelDrag();
      return;
    }
    event?.preventDefault?.();
    event?.stopPropagation?.();
    event?.stopImmediatePropagation?.();
    if (event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)) {
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
    }
    const finalRatio = state.mobilePanelDragPendingRatio;
    cancelPendingDragFrame();
    const commitRatio = finalRatio !== null
      ? clampMobilePanelMapRatio(finalRatio)
      : (drag.lastRatio ?? drag.startRatio);
    state.mobilePanelDrag = null;
    delete document.body.dataset.mobilePanelPressing;
    if (!drag.moved) {
      delete document.body.dataset.mobilePanelDragging;
      clearMobilePanelDragVariables();
      restoreMapDraggingAfterMobilePanelDrag();
      const eventType = event?.type || "";
      if (eventType !== "pointercancel" && eventType !== "touchcancel" && eventType !== "lostpointercapture") {
        armTapGuard(drag);
        togglePanelByTap();
      }
      return;
    }
    if (drag.previewing) {
      applyMobilePanelDragRatio(commitRatio, drag);
    }
    applyMobilePanelMapRatio(commitRatio, { dragging: true });
    applyMobilePanelStateDataset(commitRatio);
    delete document.body.dataset.mobilePanelDragging;
    clearMobilePanelDragVariables();
    restoreMapDraggingAfterMobilePanelDrag();
    syncMapAfterMobilePanelResize();
  };

  handle.addEventListener("pointerdown", (event) => {
    if (
      (event.pointerType === "mouse" && event.button !== 0)
      || document.body.dataset.mobileKeyboard === "open"
      || !isPortraitPhone()
      || !isMobileWorkbenchLayout()
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (map.dragging?.enabled?.()) {
      state.mobilePanelDisabledMapDragging = true;
      map.dragging.disable();
    }
    document.body.dataset.mobilePanelPressing = "true";
    document.body.dataset.mobilePanelDragging = "true";
    handle.setPointerCapture?.(event.pointerId);
    const shellRect = document.querySelector(".shell")?.getBoundingClientRect();
    state.mobilePanelDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      startRatio: state.mobilePanelMapRatio,
      shellHeight: Math.max(1, shellRect?.height || window.innerHeight || 1),
      trackHeight: mobilePanelTrackHeight(),
      moved: false,
      previewing: false,
    };
  });

  handle.addEventListener("pointermove", (event) => {
    const drag = state.mobilePanelDrag;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const trackHeight = Math.max(1, drag.trackHeight || drag.shellHeight || 1);
    const deltaRatio = ((event.clientY - drag.startY) / trackHeight) * 100;
    const nextRatio = drag.startRatio + deltaRatio;
    if (Math.abs(event.clientY - drag.startY) > 6) {
      drag.moved = true;
      if (!drag.previewing) {
        drag.previewing = true;
        applyMobilePanelDragRatio(nextRatio, drag);
      }
    }
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (drag.previewing) {
      scheduleDragRatio(nextRatio);
    }
  });

  handle.addEventListener("touchstart", (event) => {
    if (
      document.body.dataset.mobileKeyboard === "open"
      || !isPortraitPhone()
      || !isMobileWorkbenchLayout()
    ) {
      return;
    }
    event.stopPropagation();
    if (map.dragging?.enabled?.()) {
      state.mobilePanelDisabledMapDragging = true;
      map.dragging.disable();
    }
    document.body.dataset.mobilePanelDragging = "true";
  }, { passive: false });
  handle.addEventListener("touchmove", (event) => {
    if (state.mobilePanelDrag || document.body.dataset.mobilePanelDragging === "true") {
      event.preventDefault();
      event.stopPropagation();
    }
  }, { passive: false });
  handle.addEventListener("touchcancel", finishDrag, { passive: false });
  handle.addEventListener("touchend", () => {
    if (!state.mobilePanelDrag) {
      restoreMapDraggingAfterMobilePanelDrag();
    }
  }, { passive: true });

  handle.addEventListener("pointerup", finishDrag);
  handle.addEventListener("pointercancel", finishDrag);
  handle.addEventListener("lostpointercapture", finishDrag);
  window.addEventListener("resize", () => {
    if (!state.mobilePanelDrag) {
      applyMobilePanelMapRatio(state.mobilePanelMapRatio);
    }
  });
  window.addEventListener("orientationchange", () => {
    finishDrag();
    window.setTimeout(() => applyMobilePanelMapRatio(state.mobilePanelMapRatio), 180);
  });
}

/**
 * 功能：在 iPhone WKWebView 的真实点击阶段兜底唤起输入框编辑态。
 * 输入：无。
 * 输出：只处理表单控件点击，不抢占 touchstart 原生输入流程。
 */
function installMobileInputTouchFocus() {
  const isKeyboardTextControl = (control) => {
    if (control instanceof HTMLTextAreaElement) {
      return true;
    }
    if (!(control instanceof HTMLInputElement)) {
      return false;
    }
    const type = (control.getAttribute("type") || control.type || "text").toLowerCase();
    return [
      "text",
      "search",
      "password",
      "email",
      "url",
      "tel",
      "number",
      "decimal",
    ].includes(type);
  };
  if (isMacCompatibilityWorkbench()) {
    const editableControlFromTarget = (target) => {
      const control = target instanceof Element
        ? target.closest("input, textarea, [contenteditable='true']")
        : null;
      if (!control || control.disabled || control.readOnly) return null;
      return control.isContentEditable || isKeyboardTextControl(control) ? control : null;
    };
    const isEditableControl = (target) => Boolean(editableControlFromTarget(target));
    const releaseNativeInputResponder = () => postNativeEvent("blurFormControl");
    const activateEditableControl = (event) => {
      const control = editableControlFromTarget(event.target);
      if (!control) {
        return;
      }
      if (document.activeElement !== control) {
        try {
          control.focus({ preventScroll: true });
        } catch (_error) {
          control.focus();
        }
      }
      postNativeEvent("focusFormControl");
    };
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!isEditableControl(event.target)) {
          releaseNativeInputResponder();
        }
      },
      { capture: true, passive: true },
    );
    document.addEventListener("pointerup", activateEditableControl, { capture: true, passive: true });
    document.addEventListener("click", activateEditableControl, { capture: true });
    document.addEventListener(
      "focusin",
      (event) => {
        if (isEditableControl(event.target)) {
          postNativeEvent("focusFormControl");
        }
      },
      true,
    );
    document.addEventListener(
      "focusout",
      () => {
        window.setTimeout(() => {
          if (!isEditableControl(document.activeElement)) {
            releaseNativeInputResponder();
          }
        }, 0);
      },
      true,
    );
    window.requestAnimationFrame(() => {
      if (!isEditableControl(document.activeElement)) {
        releaseNativeInputResponder();
      }
    });
    return;
  }
  if (!isTouchInputWorkbench()) {
    return;
  }
  const formControlFromEvent = (event) => {
    const control = event.target instanceof Element
      ? event.target.closest("input, textarea, select")
      : null;
    if (!control || control.disabled || control.readOnly || !isKeyboardTextControl(control)) {
      return null;
    }
    return control;
  };
  const notifyNativeFocus = (control) => {
    if (control) {
      postNativeEvent("focusFormControl");
    }
  };
  let pointerDownMeta = null;
  document.addEventListener(
    "pointerdown",
    (event) => {
      const targetControl = formControlFromEvent(event);
      if (targetControl) {
        pointerDownMeta = {
          control: targetControl,
          wasFocused: document.activeElement === targetControl,
          x: event.clientX,
          y: event.clientY,
        };
        return;
      }
      pointerDownMeta = null;
      const active = document.activeElement;
      if (active && isKeyboardTextControl(active)) {
        active.blur();
        postNativeEvent("blurFormControl");
      }
    },
    { capture: true, passive: true },
  );
  const focusControl = (control, event) => {
    if (!control) {
      return;
    }
    const meta = pointerDownMeta && pointerDownMeta.control === control ? pointerDownMeta : null;
    const wasAlreadyFocused = document.activeElement === control || Boolean(meta?.wasFocused);
    const draggedPointer = Boolean(
      meta
      && Number.isFinite(event?.clientX)
      && Number.isFinite(event?.clientY)
      && Math.hypot(event.clientX - meta.x, event.clientY - meta.y) > 6,
    );
    if (document.activeElement !== control) {
      try {
        control.focus({ preventScroll: true });
      } catch (_error) {
        control.focus();
      }
    }
    if (!wasAlreadyFocused && !draggedPointer && event?.type === "click" && typeof control.setSelectionRange === "function" && control.value) {
      try {
        const start = control.selectionStart;
        const end = control.selectionEnd;
        const hasSelection = typeof start === "number" && typeof end === "number" && start !== end;
        const placedInMiddle = typeof start === "number" && start > 0 && start < control.value.length;
        if (!hasSelection && !placedInMiddle && start === 0 && end === 0) {
          const tail = control.value.length;
          control.setSelectionRange(tail, tail);
        }
      } catch (_error) {
        // type="number" 等输入控件不支持 setSelectionRange，忽略即可。
      }
    }
    notifyNativeFocus(control);
  };
  // iOS WKWebView 在 touchstart 阶段强制 focus 会导致键盘闪现后被系统点击流程关闭。
  // 这里在 pointerup/click 用户手势阶段兜底，原生单击聚焦路径优先，且不阻止默认事件。
  const handleInputActivation = (event) => {
    focusControl(formControlFromEvent(event), event);
    if (event.type === "click") {
      pointerDownMeta = null;
    }
  };
  document.addEventListener("pointerup", handleInputActivation, { capture: true, passive: true });
  document.addEventListener("click", handleInputActivation, { capture: true });
  document.addEventListener(
    "focusin",
    (event) => {
      if (event.target && isKeyboardTextControl(event.target)) {
        notifyNativeFocus(event.target);
      }
    },
    true,
  );
}

/**
 * 功能：iPhone 横屏时只在刘海侧保留完整安全区，另一侧释放给工作台。
 * 输入：无。
 * 输出：在 html 上写入 data-landscape-notch-side，并随方向变化更新。
 */
function installPhoneLandscapeSafeAreaTuning() {
  if (!isPhoneWorkbench()) {
    return;
  }
  const root = document.documentElement;
  const landscapeQuery = typeof window.matchMedia === "function"
    ? window.matchMedia("(orientation: landscape)")
    : null;
  const currentOrientationAngle = () => {
    const angle = Number(window.screen?.orientation?.angle);
    if (Number.isFinite(angle)) {
      return angle;
    }
    return window.innerWidth >= window.innerHeight ? 90 : 0;
  };
  const isLandscape = () => landscapeQuery?.matches || window.innerWidth > window.innerHeight;
  const updateLandscapeSafeArea = () => {
    if (!isLandscape()) {
      delete root.dataset.landscapeNotchSide;
      return;
    }
    const normalized = ((currentOrientationAngle() % 360) + 360) % 360;
    root.dataset.landscapeNotchSide = normalized === 270 ? "right" : "left";
    window.setTimeout(() => map.invalidateSize({ animate: false, pan: false }), 80);
  };
  updateLandscapeSafeArea();
  window.setTimeout(updateLandscapeSafeArea, 160);
  window.addEventListener("resize", updateLandscapeSafeArea, { passive: true });
  window.addEventListener("orientationchange", updateLandscapeSafeArea, { passive: true });
  window.screen?.orientation?.addEventListener?.("change", updateLandscapeSafeArea);
  landscapeQuery?.addEventListener?.("change", updateLandscapeSafeArea);
}

let lastGlobalToastMessage = "";
let lastGlobalToastAt = 0;

function ensureGlobalToastHost() {
  let host = elements.globalToastHost || document.querySelector("#globalToastHost");
  if (!host) {
    host = document.createElement("div");
    host.id = "globalToastHost";
    host.className = "global-toast-host";
    host.setAttribute("aria-live", "polite");
    host.setAttribute("aria-atomic", "true");
    document.body.appendChild(host);
  }
  elements.globalToastHost = host;
  if (window.getComputedStyle(host).position === "static") {
    host.dataset.toastInlineFallback = "true";
    Object.assign(host.style, {
      position: "fixed",
      left: "50%",
      bottom: "max(18px, env(safe-area-inset-bottom))",
      transform: "translateX(-50%)",
      zIndex: "2200",
      pointerEvents: "none",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "6px",
      maxWidth: "min(92vw, 420px)",
    });
  }
  return host;
}

/**
 * 功能：显示轻量化全局 Toast，确保在非 Plan 页面（尤其手机竖屏）操作结果与报错直观可见。
 * 输入：message 为提示文案，tone 为 info / success / warning / error。
 * 输出：无返回值；定时自动淡出移除。
 */
function showGlobalToast(message, tone = "info", { duration } = {}) {
  const text = String(message ?? "").trim();
  if (!text) {
    return;
  }
  const now = performance.now();
  if (text === lastGlobalToastMessage && now - lastGlobalToastAt < 450) {
    return;
  }
  lastGlobalToastMessage = text;
  lastGlobalToastAt = now;

  const normalizedTone = ["info", "success", "warning", "error"].includes(tone) ? tone : "info";
  const host = ensureGlobalToastHost();
  while (host.childElementCount >= 2) {
    host.firstElementChild?.remove();
  }
  const toast = document.createElement("div");
  toast.className = `global-toast is-${normalizedTone}`;
  toast.dataset.tone = normalizedTone;
  toast.setAttribute("role", normalizedTone === "error" ? "alert" : "status");
  toast.textContent = text;
  if (host.dataset.toastInlineFallback === "true") {
    const isDay = document.documentElement.dataset.theme === "day";
    const bgByTone = {
      error: isDay ? "rgba(185, 28, 28, 0.94)" : "rgba(153, 27, 27, 0.94)",
      warning: isDay ? "rgba(180, 83, 9, 0.94)" : "rgba(146, 64, 14, 0.94)",
      success: isDay ? "rgba(15, 118, 110, 0.94)" : "rgba(17, 94, 89, 0.94)",
      info: isDay ? "rgba(15, 36, 56, 0.92)" : "rgba(15, 29, 48, 0.94)",
    };
    Object.assign(toast.style, {
      padding: "8px 14px",
      borderRadius: "10px",
      background: bgByTone[normalizedTone],
      color: "#f8fafc",
      fontSize: "12px",
      fontWeight: "600",
      lineHeight: "1.35",
      boxShadow: "0 8px 24px rgba(0, 0, 0, 0.28)",
      transition: "opacity 0.18s ease, transform 0.18s ease",
      opacity: "0",
      transform: "translateY(6px)",
    });
  }
  host.appendChild(toast);
  window.requestAnimationFrame(() => {
    toast.classList.add("is-visible");
    if (host.dataset.toastInlineFallback === "true") {
      toast.style.opacity = "1";
      toast.style.transform = "translateY(0)";
    }
  });
  const hideDelay = Number.isFinite(duration)
    ? Math.max(800, duration)
    : (normalizedTone === "error" || normalizedTone === "warning" ? 4200 : 2800);
  window.setTimeout(() => {
    toast.classList.remove("is-visible");
    toast.classList.add("is-leaving");
    if (host.dataset.toastInlineFallback === "true") {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(6px)";
    }
    window.setTimeout(() => toast.remove(), 220);
  }, hideDelay);
}

/**
 * 功能：设置 `setStatus` 对应的业务逻辑。
 * 输入：text、isError、kind（info / progress / success / error）。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function setStatus(text, isError = false, kind = isError ? "error" : "info", options = {}) {
  const message = String(text ?? "").trim() || t("status.noDetails");
  const normalizedKind = new Set(["info", "progress", "success", "error"]).has(kind)
    ? kind
    : (isError ? "error" : "info");
  elements.statusText.textContent = message;
  elements.statusText.classList.toggle("error", normalizedKind === "error");
  if (elements.planStatus) {
    elements.planStatus.dataset.statusKind = normalizedKind;
  }
  const offPlanMobile = isMobileWorkbenchLayout() && state.activeMobileTab !== "plan";
  const shouldToast = options.toast === true
    || (options.toast !== false
      && state.appInitialized
      && normalizedKind !== "progress"
      && (offPlanMobile || normalizedKind === "error"));
  if (shouldToast) {
    const tone = normalizedKind === "error"
      ? "error"
      : normalizedKind === "success"
        ? "success"
        : "info";
    showGlobalToast(message, tone);
  }
}

/**
 * 功能：获取设置页显示用的数据库文件名。
 * 输入：payload 为 header/status API 返回值。
 * 输出：可显示的数据库名称。
 */
function databaseDisplayName(payload = {}) {
  if (payload.database_name) {
    return payload.database_name;
  }
  const path = String(payload.database_path || "");
  return path.split(/[\\/]/).filter(Boolean).at(-1) || "navdata.sqlite";
}

/**
 * 功能：把本地数据库状态同步到设置页。
 * 输入：payload 为 header/status/import 结果。
 * 输出：无返回值；更新设置页面文案。
 */
function updateDatabaseStatus(payload = {}) {
  state.databaseStatus = payload;
  if (elements.databaseNameText) {
    elements.databaseNameText.textContent = databaseDisplayName(payload);
  }
  if (elements.databaseStatusText) {
    const ready = !payload.local_status || payload.local_status === "ready";
    const airacText = payload.current_airac ? `AIRAC ${payload.current_airac}` : "";
    const revisionText = payload.revision ? t("database.revision", { revision: payload.revision }) : "";
    const fallback = [airacText, revisionText].filter(Boolean).join(" / ") || (ready ? t("database.ready") : t("database.unavailable"));
    elements.databaseStatusText.textContent = currentLanguage() === "zh-Hans" && payload.message ? payload.message : fallback;
    if (payload.missing_optional_tables?.length) {
      elements.databaseStatusText.textContent += ` · ${t("database.limited")}`;
      elements.databaseStatusText.title = payload.missing_optional_tables.join(", ");
    } else {
      elements.databaseStatusText.title = "";
    }
    elements.databaseStatusText.classList.toggle("settings-status-error", !ready);
  }
}

function formatDatabaseModified(timestamp) {
  const value = Number(timestamp || 0);
  if (!Number.isFinite(value) || value <= 0) {
    return "--";
  }
  return new Intl.DateTimeFormat(currentLanguage(), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value * 1000));
}

function updateDatabaseStorageSummary(payload = state.databaseListStatus) {
  state.databaseListStatus = payload || null;
  if (!elements.databaseStorageSummary) {
    return;
  }
  if (!payload) {
    elements.databaseStorageSummary.textContent = t("database.storageInitial");
    return;
  }
  elements.databaseStorageSummary.textContent = t("database.storageSummary", {
    count: formatCount(payload.file_count || 0),
    size: formatBytes(payload.size_bytes || 0),
  });
}

function databaseBadgeList(item = {}) {
  const badges = [];
  if (item.active) {
    badges.push(t("database.active"));
  }
  if (item.built_in) {
    badges.push(t("database.builtIn"));
  }
  if (item.valid === false) {
    badges.push(t("database.invalid"));
  }
  return badges;
}

function databaseMetaParts(item = {}) {
  const parts = [];
  if (item.current_airac) {
    parts.push(t("database.airac", { airac: item.current_airac }));
  }
  if (item.revision) {
    parts.push(t("database.revision", { revision: item.revision }));
  }
  parts.push(formatBytes(item.size_bytes || 0));
  parts.push(t("database.modified", { time: formatDatabaseModified(item.modified_at) }));
  if (item.message) {
    parts.push(cleanErrorMessage(item.message));
  }
  return parts;
}

function renderDatabaseList(items = state.databaseItems) {
  if (!elements.databaseList) {
    return;
  }
  state.databaseItems = items || [];
  if (!state.databaseItems.length) {
    elements.databaseList.innerHTML = `<div class="query-empty">${escapeHtml(t("database.listEmpty"))}</div>`;
    return;
  }
  elements.databaseList.innerHTML = state.databaseItems.map((item) => {
    const name = String(item.name || "");
    const badges = databaseBadgeList(item)
      .map((label) => `<span class="database-badge">${escapeHtml(label)}</span>`)
      .join("");
    const meta = databaseMetaParts(item)
      .map((part) => `<span>${escapeHtml(part)}</span>`)
      .join("");
    const canUse = item.valid !== false && !item.active;
    const canDelete = item.deletable === true;
    return `
      <div class="database-file-card${item.valid === false ? " is-invalid" : ""}">
        <div class="query-flight-head">
          <div>
            <div class="query-flight-number">${escapeHtml(name || "navdata.sqlite")}</div>
            <div class="query-flight-meta">${meta}</div>
          </div>
          <div class="database-badges">${badges}</div>
        </div>
        <div class="database-actions">
          <button class="ghost-button compact-button" type="button" data-database-action="select" data-database-name="${escapeHtml(name)}"${canUse ? "" : " disabled"}>${escapeHtml(t("database.use"))}</button>
          <button class="ghost-button compact-button danger-button" type="button" data-database-action="delete" data-database-name="${escapeHtml(name)}"${canDelete ? "" : " disabled"}>${escapeHtml(t("database.delete"))}</button>
        </div>
      </div>
    `;
  }).join("");
}

async function refreshDatabaseList({ announce = false } = {}) {
  if (elements.databaseList) {
    elements.databaseList.innerHTML = `<div class="query-empty">${escapeHtml(t("database.listLoading"))}</div>`;
  }
  const query = elements.databaseSearchInput?.value.trim() || "";
  const params = new URLSearchParams({ query, limit: "200" });
  const payload = await fetchJson(`/api/databases/list?${params.toString()}`);
  if (query !== (elements.databaseSearchInput?.value.trim() || "")) return payload;
  updateDatabaseStorageSummary(payload);
  if (payload.database) {
    updateDatabaseStatus(payload.database);
  }
  renderDatabaseList(payload.items || []);
  if (announce) {
    setStatus(t("database.listLoaded", { count: payload.file_count || 0 }));
  }
  return payload;
}

async function applyDatabaseManagementPayload(payload = {}, { invalidate = false, statusKey = "database.switched" } = {}) {
  invalidateDetailRefresh("database-list");
  if (invalidate) resetDatabaseDependentCaches();
  if (payload.database) {
    updateDatabaseStatus(payload.database);
  } else {
    updateDatabaseStatus(payload);
  }
  if (payload.databases && !payload.databases.refresh_required) {
    updateDatabaseStorageSummary(payload.databases);
    renderDatabaseList(payload.databases.items || []);
  } else {
    await refreshDatabaseList({ announce: false });
  }
  if (invalidate) {
    try {
      await refreshHeaderStatus({ announce: false });
      await refreshNavOverlay();
    } catch (error) {
      setErrorStatus(error);
      return;
    }
  }
  const message = currentLanguage() === "zh-Hans" && payload.message ? payload.message : t(statusKey);
  setStatus(message);
}

async function selectStoredDatabase(name) {
  if (!name) {
    return;
  }
  const payload = await fetchJson("/api/databases/select", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  await applyDatabaseManagementPayload(payload, { invalidate: true, statusKey: "database.switched" });
}

async function deleteStoredDatabase(name) {
  if (!name) {
    return;
  }
  if (!window.confirm(t("database.deleteConfirm", { name }))) {
    return;
  }
  const payload = await fetchJson("/api/databases/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  await applyDatabaseManagementPayload(payload, { statusKey: "database.deleted" });
}

async function restoreBundledDatabase() {
  const payload = await fetchJson("/api/databases/restore-bundled", { method: "POST" });
  await applyDatabaseManagementPayload(payload, { invalidate: true, statusKey: "database.restored" });
}

function handleDatabaseListAction(event) {
  const button = event.target.closest("[data-database-action]");
  if (!button) {
    return;
  }
  const name = button.dataset.databaseName || "";
  if (button.dataset.databaseAction === "select") {
    selectStoredDatabase(name).catch(setErrorStatus);
    return;
  }
  if (button.dataset.databaseAction === "delete") {
    deleteStoredDatabase(name).catch(setErrorStatus);
  }
}

/**
 * 功能：刷新 header，同时同步设置页数据库状态。
 * 输入：announce 表示是否把状态写入 Plan 状态栏。
 * 输出：Promise，解析为 header payload。
 */
async function refreshHeaderStatus({ announce = true } = {}) {
  const header = await fetchJson("/api/header");
  updateDatabaseStatus(header);
  if (announce) {
    setStatus(t("database.loaded", { airac: header.current_airac || "--", revision: header.revision || "--" }));
  }
  return header;
}

/**
 * 功能：清理与数据库内容相关的前端缓存，避免切库后沿用旧查询结果。
 * 输入：无。
 * 输出：无返回值；下一次刷新会重新读取本地数据库。
 */
function syncAirportCalculateRefs() {
  const altnPayload = state.airportPayloads.alternate;
  const altnAirport = state.alternateAirport || altnPayload?.airport || null;
  if (altnAirport && Number.isFinite(Number(altnAirport.airport_ref_latitude)) && Number.isFinite(Number(altnAirport.airport_ref_longitude))) {
    state.alternateAirportDetail = {
      ...altnAirport,
      ident: altnAirport.airport_identifier,
      icao: altnAirport.airport_identifier,
      name: altnAirport.airport_name || "",
      lat: Number(altnAirport.airport_ref_latitude),
      lon: Number(altnAirport.airport_ref_longitude),
      airport: altnAirport,
      runways: altnPayload?.runways || [],
    };
  } else {
    state.alternateAirportDetail = null;
  }
  state.airports = {
    departure: state.departureAirport,
    arrival: state.arrivalAirport,
    alternate: state.alternateAirportDetail,
    manual: state.manualAirport,
  };
}

function renderAlternateLeg() {
  alternateLegLayerGroup.clearLayers();
  const arr = state.arrivalAirport;
  const altn = state.alternateAirport;
  if (!arr || !altn) return;
  const arrLat = Number(arr.airport_ref_latitude);
  const arrLon = Number(arr.airport_ref_longitude);
  const altnLat = Number(altn.airport_ref_latitude);
  const altnLon = Number(altn.airport_ref_longitude);
  if (![arrLat, arrLon, altnLat, altnLon].every(Number.isFinite)) return;
  const unwrappedAltnLon = unwrapLongitudeNear(altnLon, arrLon);
  const isDay = document.documentElement.dataset.theme === "day";
  const color = isDay ? "#c27803" : "#f59e0b";
  [-360, 0, 360].forEach((offset) => {
    L.polyline([[arrLat, arrLon + offset], [altnLat, unwrappedAltnLon + offset]], {
      pane: "routePane",
      color,
      weight: 2,
      opacity: 0.78,
      dashArray: "6 6",
      interactive: false,
    }).addTo(alternateLegLayerGroup);
  });
}

function clearAirportDetails(slot, endpoint = null) {
  state.airportRequests.get(slot)?.abort();
  state[`${slot}Airport`] = null;
  state.airportPayloads[slot] = null;
  state.airportProcedureData[slot] = null;
  state.selectedRunways[slot] = "ALL";
  clearAirportSlotMarker(slot);
  if (elements[`${slot}AirportIdent`]) elements[`${slot}AirportIdent`].textContent = endpoint?.ident || "—";
  if (elements[`${slot}AirportName`]) elements[`${slot}AirportName`].textContent = endpoint?.name || endpoint?.kind || "";
  if (elements[`${slot}AirportMeta`]) {
    elements[`${slot}AirportMeta`].textContent = endpoint
      ? `${formatCoord(endpoint.lat, ["N", "S"])} • ${formatCoord(endpoint.lon, ["E", "W"])}` : "";
  }
  const metarCard = elements[`${slot}MetarCard`];
  if (metarCard) {
    metarCard.innerHTML = "";
    metarCard.classList.add("hidden");
  }
  for (const list of ["RunwayList", "CommList", "SidList", "StarList", "ApproachList"]) {
    elements[`${slot}${list}`]?.replaceChildren();
  }
  if (slot === "alternate" && state.activeAirportSlot === "alternate") {
    state.activeAirportSlot = "departure";
  }
  syncAirportCalculateRefs();
  populateRunwayFilter(slot, []);
  updateAirportTabs();
  updateAirportPanelVisibility();
  renderAlternateLeg();
  renderEtopsCircles();
  if (slot === "alternate") {
    scheduleCalculateRender();
  }
}

function resetDatabaseDependentCaches() {
  runtime.workspace("")?.catch(() => {});
  state.databaseStatus = null;
  state.databaseGeneration++;
  stopActiveRouteOperation();
  invalidateFlightOperations();
  invalidateDetailRefresh();
  clearMatchRestore();
  hideSearchResults();
  cancelAllPendingPointFocus();
  state.navOverlayVersion++;
  state.navOverlayAbortController?.abort();
  clearProcedureOverview({ announce: false });
  clearManualProcedurePreview({ silent: true });
  clearRouteDrawingState();
  clearAllProcedures({ recordHistory: false, deferCalculate: true });
  clearSelectionWaypointHighlight();
  renderSelectionMessage(t("selection.chooseProcedure"));
  state.drawingUndoStack = [];
  state.drawingRedoStack = [];
  state.activeNavPopup = null;
  map.closePopup();
  for (const slot of AIRPORT_SLOTS) {
    const previous = state[`${slot}Airport`]?.airport_identifier;
    clearAirportDetails(slot);
    if (previous && elements[`${slot}Input`].value.trim().toUpperCase() === previous) {
      loadAirportIntoPanel(previous, slot, { activate: false }).catch(() => {});
    }
  }
  for (const type of Object.keys(state.procedureRequestVersion)) state.procedureRequestVersion[type]++;
  clearNavigationScene();
  state.procedureCache.clear();
  state.procedureOverviewCache.clear();
  state.airportPopupCache.clear();
  state.navOverlayPayload = null;
  state.navOverlayFetchBounds = null;
  state.navOverlayZoom = null;
  state.navOverlayDrawZoom = null;
  calculatePage.cancelRoute();
  flightLog?.databaseChanged();
  scheduleCalculateRender();
  updateTrackHistoryControlState();
}

/**
 * 功能：请求 Swift 侧弹出本地数据库文件选择器。
 * 输入：无。
 * 输出：无返回值；App 内通过 JS bridge 触发 UIDocumentPicker。
 */
async function requestDatabaseSelection() {
  try {
    const payload = await runtime.selectDatabase();
    if (!payload?.pending_native) {
      await handleNativeDatabaseSelected(payload || {});
    }
  } catch (error) {
    await handleNativeDatabaseSelected({
      error: true,
      local_status: "import_failed",
      message: cleanErrorMessage(error?.message || t("database.importFailed")),
    });
  }
}

/**
 * 功能：向 SwiftUI 外壳同步 Web 工作台状态。
 * 输入：type 为事件名，payload 为 JSON 兼容数据。
 * 输出：无返回值；非 iOS WebView 环境下静默忽略。
 */
function postNativeEvent(type, payload = {}) {
  return runtime.postEvent(type, payload);
}

/**
 * 功能：处理 Swift 导入数据库后的回调。
 * 输入：payload 为 Swift 本地服务状态。
 * 输出：无返回值；刷新 header、nav-overlay 和设置页。
 */
async function handleNativeDatabaseSelected(payload = {}) {
  updateDatabaseStatus(payload);
  if (payload.local_status === "cancelled") {
    setStatus(currentLanguage() === "zh-Hans" && payload.message ? payload.message : t("database.cancelled"));
    return;
  }
  if (payload.local_status && payload.local_status !== "ready") {
    setStatus(currentLanguage() === "zh-Hans" && payload.message ? payload.message : t("database.importFailed"), true);
    return;
  }
  resetDatabaseDependentCaches();
  setStatus(currentLanguage() === "zh-Hans" && payload.message ? payload.message : t("database.switched"));
  try {
    if (payload.databases && !payload.databases.refresh_required) {
      updateDatabaseStorageSummary(payload.databases);
      renderDatabaseList(payload.databases.items || []);
    } else {
      await refreshDatabaseList({ announce: false });
    }
    await refreshHeaderStatus({ announce: false });
    await refreshNavOverlay();
  } catch (error) {
    setErrorStatus(error);
  }
}

/**
 * 功能：处理 App 文件选择器或 Local Web 上传完成后的离线地图状态。
 * 输入：payload 为 MapStore 的完整状态或取消/错误信息。
 * 输出：刷新离线底图、资源管理器和全局状态提示。
 */
async function handleNativeOfflineMapImported(payload = {}) {
  if (payload.local_status === "cancelled") {
    renderOfflineMapModal();
    setStatus(t("offline.importCancelled"));
    return;
  }
  if (payload.error || !Array.isArray(payload.resources)) {
    renderOfflineMapModal();
    setStatus(localizedErrorMessage(payload.message || t("offline.importFailed")), true);
    return;
  }
  invalidateDetailRefresh("offline-map-status");
  applyOfflineCatalog(payload, hasActiveOfflineDisplayResource(payload));
  const name = payload.imported?.name || payload.active || t("offline.defaultName");
  setStatus(t("offline.importedResource", { name }));
}

function updateRuntimeCapabilityLabels() {
  const usesManagedBrowser = Boolean(runtime.capabilities?.fr24ManagedBrowserSession);
  if (elements.fr24OpenBrowserButton) {
    elements.fr24OpenBrowserButton.textContent = t("query.accessOpenBrowser");
  }
  if (elements.fr24SyncBrowserButton) {
    elements.fr24SyncBrowserButton.classList.toggle("hidden", usesManagedBrowser);
    elements.fr24SyncBrowserButton.textContent = t("query.accessSyncBrowser");
  }
  document.querySelector(".query-manual-access")?.classList.toggle("hidden", usesManagedBrowser);
  if (elements.fr24AccessHint) {
    elements.fr24AccessHint.textContent = t(
      usesManagedBrowser ? "query.accessHintLocalWeb" : "query.accessHint",
    );
  }
  if (elements.fr24OpenCacheDirectoryButton) {
    elements.fr24OpenCacheDirectoryButton.textContent = t(
      runtime.capabilities?.browserFileDownload
        ? "query.openCacheDownloads"
        : "query.openCacheDirectory",
    );
  }
}

function refreshLocalizedDynamicText() {
  invalidateRouteLabelMetrics();
  refreshActiveMapAttributionLanguage();
  updateLayoutButtonLabels();
  updateMapTypeOptionLabels();
  updateMapTypeOptionState();
  updateMapTileZoomOffsetControl();
  updateUIZoomControl();
  updateDarkMapControl();
  updateMapOverlayControlLabels();
  updateTrackHistoryControlLabels();
  updateTelemetryUi();
  updateTelemetrySettingsUi();
  renderWaypointEditor();
  syncProcedureOverviewHeadings();
  if (state.databaseStatus) {
    updateDatabaseStatus(state.databaseStatus);
  }
  updateDatabaseStorageSummary(state.databaseListStatus);
  renderDatabaseList(state.databaseItems);
  updateOfflineMapSettingsSummary(state.offlineMapStatus);
  updateMapCacheSummary(state.mapCacheStatus);
  updateFR24CacheSummary(state.fr24CacheStatus || {});
  updateFR24AccessSummary(state.fr24AccessStatus || {});
  updateRuntimeCapabilityLabels();
  updateFR24ProfilePanel();
  renderFR24Flights(state.fr24SearchFlights, state.fr24SearchRenderOptions);
  renderFR24CacheFlights(state.fr24CacheItems);
  renderLegs(state.currentRoutePayload?.legs || []);
  updateAirportPanelVisibility();
  AIRPORT_SLOTS.forEach((slot) => {
    const payload = state.airportPayloads[slot];
    if (payload) {
      renderAirportPayload(slot, payload);
    } else {
      renderRunwayButtons(slot);
    }
  });
  renderSelectedProcedures();
  if (state.activeSelectionProcedure) {
    const { type, airport, procedure, transition, payload } = state.activeSelectionProcedure;
    renderProcedureSelectionTable(type, airport, procedure, transition, payload);
  } else {
    renderSelectionMessage(t("selection.chooseProcedure"));
  }
  if (state.currentRoutePayload) {
    const payload = state.currentRoutePayload;
    setStatus(
      payload.generated
        ? t("route.generatedStatus", {
            message: currentLanguage() === "zh-Hans" && payload.message ? payload.message : t("route.generatedFallback"),
            distance: Math.round(payload.distance_nm || 0),
          })
        : t("route.resolvedStatus", { count: payload.points?.length || 0 }),
      false,
      "success",
      { toast: false },
    );
  } else {
    setStatus(t("status.waitingRoute"), false, "info", { toast: false });
  }
  if (state.fr24SearchFlights.length) {
    setFR24QueryStatus(t("query.loaded", { count: state.fr24SearchFlights.length }));
  } else {
    setFR24QueryStatus(t("query.statusInitial"));
  }
  if (offlineMapModalElement && !offlineMapModalElement.classList.contains("hidden")) {
    renderOfflineMapModal();
  }
  syncCalculateControls();
  scheduleCalculateRender();
  refreshActiveNavPopup();
}

function updateLayoutButtonLabels() {
  if (elements.mapExpandButton) {
    const mapExpanded = document.body.classList.contains("map-expanded");
    const label = mapExpanded ? t("layout.restoreMap") : t("layout.expandMap");
    elements.mapExpandButton.setAttribute("aria-label", label);
    elements.mapExpandButton.setAttribute("title", label);
  }
  if (elements.sidebarExpandButton) {
    const sidebarExpanded = document.body.classList.contains("left-panel-expanded");
    const label = sidebarExpanded ? t("layout.restoreSidebar") : t("layout.expandSidebar");
    elements.sidebarExpandButton.setAttribute("aria-label", label);
    elements.sidebarExpandButton.setAttribute("title", label);
  }
}

function applyLanguageMode(mode, { persist = true, refresh = true } = {}) {
  const normalized = normalizeLanguageMode(mode);
  const effectiveLanguage = resolveLanguageMode(normalized);
  state.languageMode = normalized;
  document.documentElement.lang = effectiveLanguage;
  document.documentElement.dataset.languageMode = normalized;
  document.documentElement.dataset.language = effectiveLanguage;
  postNativeEvent("languageChanged", { language: effectiveLanguage });
  elements.languageChoiceButtons.forEach((button) => {
    const active = button.dataset.languageChoice === normalized;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
  if (persist) {
    writeLocalStorageValue("navplannerLanguageMode", normalized);
  }
  applyStaticTranslations();
  if (refresh) {
    flightLog?.localize();
    refreshLocalizedDynamicText();
  }
}

function applyWeightUnit(unit, { persist = true, announce = true } = {}) {
  const normalized = normalizeWeightUnit(unit);
  state.weightUnit = normalized;
  elements.weightUnitButtons.forEach((button) => {
    const active = button.dataset.weightUnitChoice === normalized;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
  if (persist) {
    writeLocalStorageValue("navplannerWeightUnit", normalized);
  }
  syncCalculateControls();
  scheduleCalculateRender();
  if (announce) {
    setStatus(t("settings.weightUnitChanged", { unit: normalized }));
  }
}

function applyPressureUnit(unit, { persist = true, announce = true } = {}) {
  const normalized = normalizePressureUnit(unit);
  state.pressureUnit = normalized;
  elements.pressureUnitButtons.forEach((button) => {
    const active = button.dataset.pressureUnitChoice === normalized;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
  if (persist) {
    writeLocalStorageValue("navplannerPressureUnit", normalized);
  }
  syncCalculateControls();
  scheduleCalculateRender();
  AIRPORT_SLOTS.forEach((slot) => renderAirportMetarCard(slot));
  if (announce) {
    setStatus(t("settings.pressureUnitChanged", { unit: normalized === "in" ? "inHg" : "hPa" }));
  }
}

function updateDarkMapControl() {
  if (elements.darkMapToggle) {
    elements.darkMapToggle.checked = state.darkMapEnabled;
  }
  if (elements.darkMapToggleState) {
    elements.darkMapToggleState.textContent = t(
      state.darkMapEnabled ? "settings.darkMapOn" : "settings.darkMapOff",
    );
  }
}

function applyDarkMapEnabled(enabled, { persist = true, announce = true } = {}) {
  const previousSignature = onlineMapTileLayerSignature();
  const previousDarkMap = isTelemetryDarkMap();
  state.darkMapEnabled = Boolean(enabled);
  if (persist) {
    writeLocalStorageValue("navplannerDarkMapEnabled", String(state.darkMapEnabled));
  }
  const switchedForNativeDark = ensureNativeDarkMapSelection({ persist });
  syncMapThemeAttributes();
  updateDarkMapControl();
  updateMapTypeOptionState();
  if (isVectorBaseMap() && vectorMapStyleMode !== currentVectorStyleKey()) {
    showVectorMap();
  }
  if (previousSignature !== onlineMapTileLayerSignature()) {
    if (baseLayers.terrain?._plannerLayerSignature !== onlineMapTileLayerSignature()) {
      refreshOnlineBaseLayer();
    }
    invalidateNavLayout();
  }
  if (previousDarkMap !== isTelemetryDarkMap()) {
    invalidateNavLayout();
    refreshMapTrackTheme();
  } else {
    flightLog?.refreshTheme?.();
  }
  if (announce) {
    setStatus(switchedForNativeDark
      ? t("map.nativeDarkAutoSwitch")
      : t(state.darkMapEnabled ? "settings.darkMapEnabled" : "settings.darkMapDisabled"));
  }
}

/**
 * 功能：根据日间/夜间/系统自动设置应用主题，并同步原生暗色底图选择。
 * 输入：mode 为 system/day/night，persist 表示是否写入 localStorage。
 * 输出：无返回值；通过 html data 属性驱动 CSS，必要时重建在线瓦片层并重绘图表。
 */
function applyThemeMode(mode, { persist = true, preserveOffline = false } = {}) {
  const previousMapSignature = onlineMapTileLayerSignature();
  const previousDarkMap = isTelemetryDarkMap();
  const normalized = THEME_MODES.has(mode) ? mode : "system";
  state.themeMode = normalized;
  const effectiveTheme = normalized === "system"
    ? (themeMediaQuery?.matches ? "day" : "night")
    : normalized;
  const root = document.documentElement;
  if (root.dataset.theme && root.dataset.theme !== effectiveTheme) {
    // Swap foreground and surface colors together. An interpolated day
    // foreground on an already dark gradient is unreadable for a few frames.
    root.dataset.themeSwitching = "true";
    requestAnimationFrame(() => requestAnimationFrame(() => { delete root.dataset.themeSwitching; }));
  }
  root.dataset.theme = effectiveTheme;
  const switchedForNativeDark = ensureNativeDarkMapSelection({ persist, preserveOffline });
  syncMapThemeAttributes();
  updateDarkMapControl();
  elements.themeChoiceButtons.forEach((button) => {
    const active = button.dataset.themeChoice === normalized;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
  if (persist) {
    writeLocalStorageValue("navplannerThemeMode", normalized);
  }
  if (previousMapSignature !== onlineMapTileLayerSignature()) {
    if (baseLayers.terrain?._plannerLayerSignature !== onlineMapTileLayerSignature()) {
      refreshOnlineBaseLayer();
    }
    invalidateNavLayout();
  }
  if (isVectorBaseMap() && vectorMapStyleMode !== currentVectorStyleKey()) {
    showVectorMap();
  }
  if (state.etopsMinutes > 0) {
    renderEtopsCircles();
  }
  if (previousDarkMap !== isTelemetryDarkMap()) {
    invalidateNavLayout();
    refreshMapTrackTheme();
  } else {
    flightLog?.refreshTheme?.();
  }
  if (state.fr24ProfilePoints.length >= 2 && !elements.fr24ProfileCard?.classList.contains("hidden")) {
    drawFR24ProfileChart();
    updateFR24ProfileCursor(state.fr24ProfileCursorIndex);
  }
  scheduleCalculateRender();
  if (switchedForNativeDark) {
    setStatus(t("map.nativeDarkAutoSwitch"));
  }
  postNativeEvent("themeChanged", {
    mode: normalized,
    effectiveTheme,
  });
}

function normalizeAppIconChoice(choice) {
  const migrated = LEGACY_APP_ICON_CHOICES[choice] || choice;
  return APP_ICON_CHOICES.has(migrated) ? migrated : "style1-day-medium";
}

function appIconStyleFromChoice(choice) {
  return normalizeAppIconChoice(choice).split("-").slice(0, 1).join("");
}

function appIconVariantFromChoice(choice) {
  return normalizeAppIconChoice(choice).split("-").slice(1).join("-");
}

/**
 * 功能：切换图标风格，并保留当前日间/夜间和饱和度选择。
 * 输入：style 为 style1/style2/style3。
 * 输出：无返回值；复用 applyAppIconChoice 完成持久化和原生切换。
 */
function applyAppIconStyle(style) {
  const normalizedStyle = APP_ICON_STYLES.has(style) ? style : "style1";
  applyAppIconChoice(`${normalizedStyle}-${appIconVariantFromChoice(state.appIconChoice)}`);
}

/**
 * 功能：根据设置页选择切换 iOS 主屏幕 App 图标。
 * 输入：choice 可为完整 styleX-day/night-level，也可为当前风格下的 day/night-level。
 * 输出：无返回值；iOS App 内通过 Swift bridge 调用备用图标 API。
 */
function applyAppIconChoice(choice, { persist = true, notifyNative = true } = {}) {
  const requested = APP_ICON_VARIANTS.has(choice)
    ? `${appIconStyleFromChoice(state.appIconChoice)}-${choice}`
    : choice;
  const normalized = normalizeAppIconChoice(requested);
  state.appIconChoice = normalized;
  const style = appIconStyleFromChoice(normalized);
  const variant = appIconVariantFromChoice(normalized);
  elements.appIconStyleButtons.forEach((button) => {
    const active = button.dataset.appIconStyle === style;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
  elements.appIconVariantButtons.forEach((button) => {
    const active = button.dataset.appIconVariant === variant;
    button.classList.toggle("active", active);
    button.setAttribute("aria-checked", String(active));
  });
  elements.appIconPreviewImages.forEach((image) => {
    const previewVariant = image.dataset.appIconPreview;
    if (APP_ICON_VARIANTS.has(previewVariant)) {
      image.src = `/app-icons/${style}-${previewVariant}.png`;
    }
  });
  if (persist) {
    writeLocalStorageValue("navplannerAppIconChoice", normalized);
  }
  if (notifyNative) {
    runtime.setAppIcon(normalized).then((payload) => {
      if (!payload?.pending_native) {
        handleNativeAppIconChanged(payload || {});
      }
    }).catch((error) => {
      handleNativeAppIconChanged({
        error: true,
        icon_choice: normalized,
        message: cleanErrorMessage(error?.message || t("appIcon.changeFailed")),
      });
    });
  }
}

function appIconChoiceLabel(choice) {
  const normalized = normalizeAppIconChoice(choice);
  const style = appIconStyleFromChoice(normalized);
  const key = {
    "day-high": "appIcon.choice.dayHigh",
    "day-medium": "appIcon.choice.primary",
    "day-soft": "appIcon.choice.daySoft",
    "night-high": "appIcon.choice.nightHigh",
    "night-medium": "appIcon.choice.nightMedium",
    "night-soft": "appIcon.choice.nightSoft",
  }[appIconVariantFromChoice(normalized)] || "appIcon.choice.primary";
  return `${t(`appIcon.${style}`)} · ${t(key)}`;
}

function appIconBridgeStatusMessage(payload = {}) {
  if (payload.browser_icon) {
    return t("appIcon.savedOnWeb", { name: appIconChoiceLabel(payload.icon_choice || state.appIconChoice) });
  }
  const rawMessage = cleanErrorMessage(payload.message || "");
  if (payload.persisted_only) {
    return t("appIcon.savedOnMac", { name: appIconChoiceLabel(payload.icon_choice || state.appIconChoice) });
  }
  if (payload.error) {
    if (/不支持|unsupported/i.test(rawMessage)) {
      return t("appIcon.unsupported");
    }
    return currentLanguage() === "zh-Hans" && rawMessage ? rawMessage : t("appIcon.changeFailed");
  }
  if (/已是当前|already/i.test(rawMessage)) {
    return t("appIcon.alreadySelected");
  }
  return t("appIcon.changed", { name: appIconChoiceLabel(payload.icon_choice || state.appIconChoice) });
}

/**
 * 功能：处理 Swift 切换 App 图标后的回调。
 * 输入：payload 为 Swift 返回的状态。
 * 输出：无返回值；同步按钮状态和状态栏提示。
 */
function handleNativeAppIconChanged(payload = {}) {
  const suppressedByReset = performance.now() < (state.suppressNativeAppIconCallbackUntil || 0);
  if (payload.icon_choice) {
    applyAppIconChoice(payload.icon_choice, { persist: !suppressedByReset, notifyNative: false });
  }
  if (payload.message && !suppressedByReset) {
    setStatus(appIconBridgeStatusMessage(payload), Boolean(payload.error));
  }
}

function detailScrollHost(tab) {
  const usesOuterMobileScroller = isMobileWorkbenchLayout()
    && window.innerHeight >= window.innerWidth;
  if (usesOuterMobileScroller) {
    return elements.detailPanel;
  }
  return Array.from(elements.detailTabPanels).find((panel) => panel.dataset.detailPanel === tab) || null;
}

function rememberDetailScrollPosition(tab) {
  const host = detailScrollHost(tab);
  if (host) {
    state.detailScrollPositions.set(tab, host.scrollTop);
  }
}

function restoreDetailScrollPosition(tab) {
  const host = detailScrollHost(tab);
  if (!host) {
    return;
  }
  const scrollTop = state.detailScrollPositions.get(tab) || 0;
  window.requestAnimationFrame(() => {
    host.scrollTop = scrollTop;
  });
}

function invalidateDetailRefresh(...keys) {
  if (!keys.length) {
    state.detailRefreshRecords.clear();
    return;
  }
  keys.forEach((key) => state.detailRefreshRecords.delete(key));
}

function refreshDetailResource(key, task, ttl = DETAIL_REFRESH_TTL_MS) {
  const existing = state.detailRefreshRecords.get(key);
  if (existing?.promise) {
    return existing.promise;
  }
  if (existing?.completedAt && Date.now() - existing.completedAt < ttl) {
    return Promise.resolve(existing.value);
  }
  const record = existing || { completedAt: 0, promise: null, value: null };
  record.promise = Promise.resolve()
    .then(() => {
      state.detailResourceExecutionCounts.set(
        key,
        (state.detailResourceExecutionCounts.get(key) || 0) + 1,
      );
      return task();
    })
    .then((value) => {
      record.value = value;
      record.completedAt = Date.now();
      return value;
    })
    .finally(() => {
      record.promise = null;
    });
  state.detailRefreshRecords.set(key, record);
  return record.promise;
}

function refreshDetailTabData(tab) {
  if (tab === "settings") {
    updateMapTileZoomOffsetControl();
    refreshDetailResource("database-list", () => refreshDatabaseList())
      .catch((error) => console.warn("本地数据库列表刷新失败", error));
    refreshDetailResource("offline-map-status", () => refreshOfflineMapStatus())
      .catch((error) => console.warn("离线地图状态刷新失败", error));
    refreshDetailResource("map-cache-status", () => refreshMapCacheStatus())
      .catch((error) => console.warn("在线地图缓存状态刷新失败", error));
    refreshDetailResource("telemetry-state", () => refreshTelemetrySettingsState(), 5_000)
      .catch(() => {});
  } else if (tab === "query") {
    refreshDetailResource("fr24-cache-status", () => refreshFR24CacheStatus())
      .catch((error) => console.warn("FR24 缓存状态刷新失败", error));
    refreshDetailResource("fr24-access-status", () => refreshFR24AccessStatus(), 5_000)
      .then(() => maybeProbeFR24Access({ announce: false }))
      .catch((error) => console.warn("FR24 访问状态刷新失败", error));
  }
}

function scheduleDetailLayoutSync(tab, delay = 0) {
  if (state.detailLayoutTimer) {
    window.clearTimeout(state.detailLayoutTimer);
  }
  if (state.detailLayoutFrame) {
    window.cancelAnimationFrame(state.detailLayoutFrame);
  }
  state.detailLayoutTimer = window.setTimeout(() => {
    state.detailLayoutTimer = 0;
    state.detailLayoutFrame = window.requestAnimationFrame(() => {
      state.detailLayoutFrame = 0;
      state.detailLayoutExecutionCount += 1;
      invalidateMapSizeWithoutDrift({ animate: false, pan: false });
      scheduleVectorMapResizeSync();
      if (tab === "query") {
        scheduleFR24ProfileChartResize();
      } else if (tab === "calculate") {
        scheduleCalculateRender();
      }
    });
  }, delay);
}

function installDetailPanelScrollPerformance() {
  const panel = elements.detailPanel;
  if (!panel) {
    return;
  }
  panel.addEventListener("scroll", () => {
    panel.classList.add("is-scrolling");
    window.clearTimeout(state.detailScrollIdleTimer);
    state.detailScrollIdleTimer = window.setTimeout(() => {
      panel.classList.remove("is-scrolling");
    }, 160);
  }, { passive: true });
}

/**
 * 功能：切换详情栏页签，不调整面板或地图尺寸。
 * 输入：tab 为 airport、query、calculate、log 或 settings。
 * 输出：无返回值；只切换右侧详情区域，不触碰地图状态。
 */
function setDetailTab(tab) {
  const normalized = DETAIL_TABS.includes(tab) ? tab : "airport";
  const targetPanel = Array.from(elements.detailTabPanels).find((panel) => panel.dataset.detailPanel === normalized);
  const alreadyVisible = state.detailTabInitialized
    && normalized === state.activeDetailTab
    && document.body.dataset.detailTab === normalized
    && (!targetPanel || !targetPanel.classList.contains("hidden"));
  if (alreadyVisible) {
    return;
  }
  if (state.detailTabInitialized) {
    rememberDetailScrollPosition(state.activeDetailTab);
  }
  state.activeDetailTab = normalized;
  if (normalized === "calculate") calculatePage.retryWeather();
  state.detailTabInitialized = true;
  document.body.dataset.detailTab = normalized;
  elements.detailModeTabButtons.forEach((button) => {
    const active = button.dataset.detailTab === normalized;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  elements.detailTabPanels.forEach((panel) => {
    panel.classList.toggle("hidden", panel.dataset.detailPanel !== normalized);
  });
  syncLogPage();
  refreshDetailTabData(normalized);
  restoreDetailScrollPosition(normalized);
  scheduleDetailLayoutSync(normalized);
}

/**
 * 功能：切换 iPhone 下部 Plan / Airport / Query / Calculate / Log / Settings 标签。
 * 输入：tab 为 plan、airport、query、calculate、log 或 settings。
 * 输出：无返回值；顶部地图保持原实例和当前视图。
 */
function setMobileBottomTab(tab) {
  const normalized = ["plan", ...DETAIL_TABS].includes(tab) ? tab : "plan";
  const isDetailBackedTab = DETAIL_TABS.includes(normalized);
  const targetDetailPanel = isDetailBackedTab
    ? Array.from(elements.detailTabPanels).find((panel) => panel.dataset.detailPanel === normalized)
    : null;
  const detailSynced = !isDetailBackedTab || (
    state.detailTabInitialized
    && state.activeDetailTab === normalized
    && document.body.dataset.detailTab === normalized
    && (!targetDetailPanel || !targetDetailPanel.classList.contains("hidden"))
  );
  const changed = normalized !== state.activeMobileTab;
  if (state.mobileTabInitialized && !changed && document.body.dataset.mobileTab === normalized && detailSynced) {
    return;
  }
  if (changed && document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  state.activeMobileTab = normalized;
  state.mobileTabInitialized = true;
  document.body.dataset.mobileTab = normalized;
  elements.mobileBottomTabButtons.forEach((button) => {
    const active = button.dataset.mobileTab === normalized;
    button.classList.toggle("active", active);
    if (active) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  });
  if (isDetailBackedTab) {
    setDetailTab(normalized);
  }
  syncLogPage();
  scheduleDetailLayoutSync(normalized, 90);
}

function reconcileWorkbenchTabsForLayoutTransition() {
  if (!state.appInitialized) {
    return;
  }
  if (isMobileWorkbenchLayout()) {
    if (state.activeMobileTab !== "plan" && DETAIL_TABS.includes(state.activeDetailTab)) {
      setMobileBottomTab(state.activeDetailTab);
    } else if (state.activeMobileTab && state.activeMobileTab !== "plan") {
      setMobileBottomTab(state.activeMobileTab);
    }
    return;
  }
  if (DETAIL_TABS.includes(state.activeDetailTab)) {
    setDetailTab(state.activeDetailTab);
  } else if (DETAIL_TABS.includes(state.activeMobileTab)) {
    setDetailTab(state.activeMobileTab);
  }
}

/**
 * 功能：设置 `setRouteControlsBusy` 对应的业务逻辑（与 Query 页忙碌锁相互独立）。
 * 输入：isBusy。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function setRouteControlsBusy(isBusy) {
  state.routeControlsBusy = Boolean(isBusy);
  if (!state.routeControlsBusy) state.scheduleWorkspaceSave?.();
  [
    elements.planButton,
    elements.recalculateButton,
    elements.resetAndReplanButton,
  ].forEach((button) => {
    if (button) {
      button.disabled = state.routeControlsBusy;
    }
  });
  if (elements.stopRequestButton) {
    elements.stopRequestButton.disabled = !state.routeControlsBusy;
    elements.stopRequestButton.classList.toggle("hidden", !state.routeControlsBusy);
  }
  if (elements.planStatus) {
    elements.planStatus.classList.toggle("is-busy", state.routeControlsBusy);
  }
  updateTrackHistoryControlState();
}

/**
 * 功能：执行 `beginRouteOperation` 对应的业务逻辑。
 * 输入：label。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function beginRouteOperation(label) {
  cancelFR24CardOperations();
  state.activeRouteAbortController?.abort();
  state.navOverlayVersion += 1;
  state.navOverlayDrawVersion += 1;
  pendingOverlay = null;
  state.navOverlayAbortController?.abort();
  state.navOverlayAbortController = null;
  const controller = new AbortController();
  state.activeRouteAbortController = controller;
  state.activeRouteOperation = label;
  setRouteControlsBusy(true);
  return controller;
}

/**
 * 功能：执行 `endRouteOperation` 对应的业务逻辑。
 * 输入：controller。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function endRouteOperation(controller) {
  if (state.activeRouteAbortController !== controller) {
    return;
  }
  state.activeRouteAbortController = null;
  state.activeRouteOperation = "";
  setRouteControlsBusy(false);
  invalidateNavLayout();
  scheduleNavOverlayRetry(32);
}

/**
 * 功能：执行 `stopActiveRouteOperation` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function stopActiveRouteOperation() {
  const controller = state.activeRouteAbortController;
  if (!controller) {
    return;
  }
  const label = state.activeRouteOperation || t("route.currentTask");
  controller.abort();
  state.activeRouteAbortController = null;
  state.activeRouteOperation = "";
  setRouteControlsBusy(false);
  scheduleNavOverlayRetry(32);
  setStatus(t("route.operationStopped", { label }));
}

/**
 * 功能：执行 `throwIfAborted` 对应的业务逻辑。
 * 输入：signal。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw new DOMException("Operation was aborted.", "AbortError");
  }
}

/**
 * 功能：执行 `isAbortError` 对应的业务逻辑。
 * 输入：error。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function isAbortError(error) {
  return error?.name === "AbortError";
}

/**
 * 功能：执行 `cleanErrorMessage` 对应的业务逻辑。
 * 输入：message。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function cleanErrorMessage(message) {
  return String(message || "Request failed.")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 260);
}

/**
 * 功能：把常见底层英文错误转换为中文状态栏文案。
 * 输入：message 为后端或浏览器错误字符串。
 * 输出：中文优先的用户可见错误；未知文本原样保留。
 */
function localizedErrorMessage(message) {
  const clean = cleanErrorMessage(message);
  const replacements = [
    [/^Request failed:?\s*(\d+)\.?$/i, (_match, code) => t("error.http", { code })],
    [/^Failed to fetch\.?$/i, () => t("error.fetch")],
    [/^Load failed\.?$/i, () => t("error.fetch")],
    [/The Internet connection appears to be offline\.?/i, () => t("error.offline")],
    [/^Unknown navplanner host\.?$/i, () => t("error.unknownHost")],
    [/^Web resource not found\.?$/i, () => t("error.webNotFound")],
    [/^API not found\.?$/i, () => t("error.apiNotFound")],
    [/^Airport not found\.?$/i, () => t("error.airportNotFound")],
    [/^Offline maps API not found\.?$/i, () => t("error.offlineApi")],
    [/^PMTiles resource not found\.?$/i, () => t("error.pmtilesNotFound")],
    [/^Invalid map tile path\.?$/i, () => t("error.tilePath")],
    [/^Invalid map tile coordinate\.?$/i, () => t("error.tileCoord")],
    [/^Track match requires POST\.?$/i, () => t("error.trackPost")],
    [/^Departure or arrival could not be resolved\.?$/i, () => t("error.airportsUnresolved")],
    [/^DCT must follow a known fix or airport\.?$/i, () => t("error.dctSource")],
    [/^DCT is missing the target fix\.?$/i, () => t("error.dctMissing")],
    [/^DCT target (.+) not found\.?$/i, (_match, fix) => t("error.dctTarget", { fix })],
    [/^\*\*\* must be between two fixes\.?$/i, () => t("error.starsBetween")],
    [/^\*\*\* is missing the target fix\.?$/i, () => t("error.starsMissing")],
    [/^\*\*\* source (.+) not found\.?$/i, (_match, fix) => t("error.starsSource", { fix })],
    [/^\*\*\* target (.+) not found\.?$/i, (_match, fix) => t("error.starsTarget", { fix })],
    [/^Airway (.+) must follow a fix\.?$/i, (_match, airway) => t("error.airwaySource", { airway })],
    [/^Airway (.+) is missing an exit fix\.?$/i, (_match, airway) => t("error.airwayExit", { airway })],
    [/^Exit fix (.+) not found\.?$/i, (_match, fix) => t("error.exitFix", { fix })],
    [/^Airway (.+) does not connect (.+) to (.+)\.?$/i, (_match, airway, from, to) => t("error.airwayConnect", { airway, from, to })],
    [/^Waypoint (.+) not found\.?$/i, (_match, fix) => t("error.waypoint", { fix })],
    [/^No legal airway path could be built from the imported trajectory\.?$/i, () => t("error.trackNoPath")],
    [/^No drawable route points could be built from the imported trajectory\.?$/i, () => t("error.trackNoPoints")],
    [/^FR24 web access requires verification in the SimNav browser window\.?$/i, () => t("error.fr24Session")],
    [/^FR24 web access was blocked\. Open FR24 verification in Query, complete verification, then sync the session\.?$/i, () => t("error.fr24Session")],
    [/^FR24 web access was blocked by Cloudflare verification\.?$/i, () => t("error.fr24Cloudflare")],
    [/^FR24 web returned an HTML response\.?$/i, () => t("error.fr24Cloudflare")],
    [/^FR24 web returned HTTP 400(?::.*)?\.?$/i, () => t("error.fr24BadRequest")],
    [/^FR24 web returned HTTP 429(?::.*)?\.?$/i, () => t("error.fr24RateLimited")],
    [/^FR24 web playback did not return enough trajectory points\.?$/i, () => t("error.fr24NotEnough")],
    [/^FR24 flightId missing\.?$/i, () => t("error.fr24MissingId")],
  ];
  for (const [pattern, build] of replacements) {
    const match = clean.match(pattern);
    if (match) {
      return build(...match);
    }
  }
  return clean || t("error.requestFailed");
}

/**
 * 功能：显示统一本地化后的错误状态。
 * 输入：error 可以是 Error 或字符串。
 * 输出：无返回值；状态栏显示错误。
 */
function setErrorStatus(error) {
  if (isAbortError(error)) return;
  setStatus(localizedErrorMessage(error?.message ?? error), true);
}

/**
 * 功能：格式化 `formatCoord` 对应的业务逻辑。
 * 输入：value、suffixes。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatCoord(value, suffixes) {
  if (value === null || value === undefined) {
    return "--";
  }
  const abs = Math.abs(value).toFixed(4);
  return `${abs}°${value >= 0 ? suffixes[0] : suffixes[1]}`;
}

/**
 * 功能：渲染 `renderSearchResults` 对应的业务逻辑。
 * 输入：container、items、onSelect。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function renderSearchResults(container, items, onSelect, query = "") {
  container.innerHTML = "";
  [elements.departureResults, elements.arrivalResults, elements.alternateResults, elements.manualResults]
    .filter((item) => item && item !== container)
    .forEach((item) => item.classList.add("hidden"));
  if (!items.length) {
    container.innerHTML = `<div class="search-empty" role="status">${escapeHtml(t("search.noResults", { query }))}</div>`;
    container.classList.remove("hidden");
    return;
  }
  items.forEach((item) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "search-item";
    row.innerHTML = `
      <div class="search-item-main">
        <div class="search-item-title">${escapeHtml(item.ident)}</div>
        <div class="search-item-subtitle">${escapeHtml(item.name)}</div>
      </div>
      <span class="search-kind-pill">${escapeHtml(item.kind)}</span>
    `;
    row.addEventListener("click", () => onSelect(item));
    container.appendChild(row);
  });
  container.classList.remove("hidden");
}

/**
 * 功能：隐藏 `hideSearchResults` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function hideSearchResults() {
  for (const controller of state.searchRequests.values()) controller.abort();
  state.searchRequests.clear();
  state.searchSuppressedUntil = performance.now() + 350;
  elements.departureResults?.classList.add("hidden");
  elements.arrivalResults?.classList.add("hidden");
  elements.alternateResults?.classList.add("hidden");
  elements.manualResults?.classList.add("hidden");
}

/**
 * 功能：处理 `airportSlotForInput` 对应的业务逻辑。
 * 输入：target。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function airportSlotForInput(target) {
  if (target === elements.arrivalInput) {
    return "arrival";
  }
  if (target === elements.alternateInput) {
    return "alternate";
  }
  if (target === elements.manualInput) {
    return "manual";
  }
  return "departure";
}

/**
 * 功能：搜索 `searchEntities` 对应的业务逻辑。
 * 输入：target、container。
 * 输出：Promise，解析为函数处理结果。
 */
async function searchEntities(target, container) {
  state.searchRequests.get(target)?.abort();
  state.searchRequests.delete(target);
  if (performance.now() < state.searchSuppressedUntil) {
    container.classList.add("hidden");
    return [];
  }
  if (document.activeElement !== target) {
    container.classList.add("hidden");
    return [];
  }
  const query = target.value.trim();
  if (query.length < 2) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return [];
  }
  const controller = new AbortController();
  state.searchRequests.set(target, controller);
  let payload;
  try {
    payload = await fetchJson(`/api/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
  } catch (error) {
    if (!isAbortError(error) && state.searchRequests.get(target) === controller && target.value.trim() === query) {
      container.classList.add("hidden");
      setErrorStatus(error);
    }
    return [];
  } finally {
    if (state.searchRequests.get(target) === controller) state.searchRequests.delete(target);
  }
  if (controller.signal.aborted || performance.now() < state.searchSuppressedUntil
      || document.activeElement !== target || target.value.trim() !== query) return [];
  const items = payload.results || [];
  renderSearchResults(container, items, (item) => {
    target.value = item.ident;
    container.classList.add("hidden");
    if (item.kind === "airport") {
      const slot = airportSlotForInput(target);
      loadAirportIntoPanel(item.ident, slot, { focusMap: true }).catch((error) => {
        if (!isAbortError(error)) setErrorStatus(error);
      });
      return;
    }
    flyToPoint(item);
  }, query);
  return items;
}

/**
 * 功能：执行 `markerKeyForPoint` 对应的业务逻辑。
 * 输入：point、options。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function markerKeyForPoint(point, options = {}) {
  return `${point.kind}:${point.ident}:${point.lat}:${point.lon}:${options.keySuffix || ""}`;
}

/**
 * 功能：移除 `removeAirportMarkerByKey` 对应的业务逻辑。
 * 输入：key。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function removeAirportMarkerByKey(key) {
  if (!key) {
    return;
  }
  const marker = state.airportMarkers.get(key);
  if (!marker) {
    return;
  }
  markerLayerGroup.removeLayer(marker);
  state.airportMarkers.delete(key);
}

/**
 * 功能：清理 `clearAirportSlotMarker` 对应的业务逻辑。
 * 输入：slot。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function clearAirportSlotMarker(slot) {
  if (!AIRPORT_SLOTS.includes(slot)) {
    return;
  }
  removeAirportMarkerByKey(state.airportSlotMarkerKeys[slot]);
  state.airportSlotMarkerKeys[slot] = null;
}

function cancelPendingPointFocus(key) {
  if (!Object.prototype.hasOwnProperty.call(state.airportFocusVersions, key)) {
    return;
  }
  state.airportFocusVersions[key] += 1;
  if (state.airportFocusTimers[key]) {
    window.clearTimeout(state.airportFocusTimers[key]);
    state.airportFocusTimers[key] = 0;
  }
}

function cancelAllPendingPointFocus() {
  Object.keys(state.airportFocusVersions).forEach(cancelPendingPointFocus);
}

/**
 * 功能：执行 `resetAirportSlotMarkerKeys` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function resetAirportSlotMarkerKeys() {
  AIRPORT_SLOTS.forEach((slot) => {
    state.airportSlotMarkerKeys[slot] = null;
  });
}

/**
 * 功能：绘制 `drawAirportSlotMarker` 对应的业务逻辑。
 * 输入：slot、point。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function drawAirportSlotMarker(slot, point) {
  const keySuffix = `airport-slot:${slot}`;
  clearAirportSlotMarker(slot);
  const key = markerKeyForPoint(point, { keySuffix });
  const radius = compactPhoneValue(7, 0.72, 4.5);
  const diameter = radius * 2;
  const marker = L.marker([point.lat, point.lon], {
    pane: "pointPane",
    interactive: true,
    bubblingMouseEvents: false,
    icon: L.divIcon({
      className: `airport-slot-marker airport-slot-marker-${slot}`,
      html: "<span></span>",
      iconSize: [diameter, diameter],
      iconAnchor: [radius, radius],
    }),
  }).addTo(markerLayerGroup);
  marker._plannerStableRadius = radius;
  marker.on("click", (event) => {
    scheduleMapPopupAction(event, () => {
      showNavPointPopup(normalizePopupPoint(point), event.latlng);
    });
  });
  state.airportMarkers.set(key, marker);
  state.airportSlotMarkerKeys[slot] = key;
  return marker;
}

/**
 * 功能：先完成地图飞行动画，再一次性绘制选择点，避免 SVG CircleMarker 被中间缩放矩阵放大。
 * 输入：point、目标 zoom，以及可选机场 slot。
 * 输出：Promise，解析为最终绘制的 marker；被更新选择取代时解析为 null。
 */
function flyToStablePointMarker(point, zoom = 8, options = {}) {
  const slot = AIRPORT_SLOTS.includes(options.slot) ? options.slot : null;
  const focusKey = slot || "point";
  cancelPendingPointFocus(focusKey);
  const version = state.airportFocusVersions[focusKey];
  const duration = clampNumber(Number(options.duration) || 0.75, 0, 2);
  const markerKey = slot
    ? state.airportSlotMarkerKeys[slot]
    : markerKeyForPoint(point, options.markerOptions);
  if (slot) {
    clearAirportSlotMarker(slot);
  } else {
    removeAirportMarkerByKey(markerKey);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      map.off("moveend", finish);
      if (state.airportFocusTimers[focusKey]) {
        window.clearTimeout(state.airportFocusTimers[focusKey]);
        state.airportFocusTimers[focusKey] = 0;
      }
      if (state.airportFocusVersions[focusKey] !== version) {
        resolve(null);
        return;
      }
      if (slot) {
        const activeAirport = state[`${slot}Airport`];
        if (activeAirport?.airport_identifier !== point.ident) {
          resolve(null);
          return;
        }
        resolve(drawAirportSlotMarker(slot, point));
        return;
      }
      resolve(drawPointMarker(point, true, options.markerOptions));
    };

    map.once("moveend", finish);
    state.airportFocusTimers[focusKey] = window.setTimeout(finish, duration * 1000 + 420);
    markRouteViewportIntent("focused");
    state.programmaticMapViewUntil = performance.now() + duration * 1000 + 500;
    map.flyTo([point.lat, point.lon], zoom, { duration });
  });
}

/**
 * 功能：绘制 `drawPointMarker` 对应的业务逻辑。
 * 输入：point、highlighted、options。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function drawPointMarker(point, highlighted = false, options = {}) {
  const key = markerKeyForPoint(point, options);
  if (state.airportMarkers.has(key)) {
    return state.airportMarkers.get(key);
  }
  const radius = compactPhoneValue(highlighted ? 7 : 5, 0.72, highlighted ? 4.5 : 3.2);
  const marker = L.circleMarker([point.lat, point.lon], {
    pane: "pointPane",
    radius,
    color: highlighted ? "#2ee6c7" : "#00b4ff",
    weight: compactPhoneValue(2, 0.74, 1.2),
    fillColor: highlighted ? "#2ee6c7" : "#00b4ff",
    fillOpacity: highlighted ? 0.95 : 0.75,
    renderer: pointRenderer,
    bubblingMouseEvents: false,
  })
    .addTo(options.group || markerLayerGroup);
  marker._plannerStableRadius = radius;
  marker.on("click", (event) => {
    scheduleMapPopupAction(event, () => {
      const popupPoint = options.popupPoint || normalizePopupPoint(point);
      showNavPointPopup(popupPoint, event.latlng);
    });
  });
  state.airportMarkers.set(key, marker);
  return marker;
}

/**
 * 功能：执行 `flyToPoint` 对应的业务逻辑。
 * 输入：point。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function flyToPoint(point) {
  flyToStablePointMarker(point, 8);
}

/**
 * 功能：渲染 `renderLegs` 对应的业务逻辑。
 * 输入：legs。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function renderLegs(legs) {
  state.airwayLegChips.clear();
  elements.routeLegs.innerHTML = "";
  if (!legs.length) {
    elements.routeLegs.innerHTML = `<div class="helper-text">${escapeHtml(t("route.noIntermediateLegs"))}</div>`;
    return;
  }
  legs.forEach((leg) => {
    const chip = document.createElement("div");
    const isDrawableLeg = ["airway", "direct"].includes(leg.type);
    const airwayKey = isDrawableLeg ? airwayKeyForLeg(leg) : "";
    chip.className = `route-leg ${isDrawableLeg ? "airway" : ""}`;
    chip.textContent =
      leg.type === "airway"
        ? `${leg.name} ${leg.entry}→${leg.exit}`
        : leg.type === "direct"
          ? `DCT ${leg.entry}→${leg.exit}`
        : leg.name;
    if (isDrawableLeg) {
      chip.dataset.airwayKey = airwayKey;
      chip.addEventListener("pointerenter", () => setAirwayHighlight(airwayKey, true));
      chip.addEventListener("pointerleave", () => setAirwayHighlight(airwayKey, false));
      state.airwayLegChips.set(airwayKey, chip);
    }
    elements.routeLegs.appendChild(chip);
  });
}

/**
 * 功能：渲染 `renderSelectedProcedures` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function renderSelectedProcedures() {
  state.procedureChips.clear();
  elements.selectedProcedures.innerHTML = "";
  const selected = Object.entries(state.selectedProcedures).filter(([, value]) => value);
  if (!selected.length) {
    elements.selectedProcedures.innerHTML = `<div class="helper-text">${escapeHtml(t("selection.noSelectedProcedure"))}</div>`;
    return;
  }
  selected.forEach(([type, value]) => {
    const chip = document.createElement("div");
    chip.className = `route-leg selected-procedure ${type}`;
    chip.dataset.procedureType = type;
    const sourceTag = value.source === "auto" ? t("common.auto") : t("common.manual");
    chip.innerHTML = `<span>${escapeHtml(procedureTypeLabel(type))} ${escapeHtml(value.procedure)} ${escapeHtml(value.transition)} <span class="info-chip">${escapeHtml(sourceTag)}</span></span>`;
    chip.addEventListener("pointerenter", () => setProcedureHighlight(type, true));
    chip.addEventListener("pointerleave", () => setProcedureHighlight(type, false));
    chip.addEventListener("click", (event) => {
      if (event.target instanceof Element && event.target.closest(".selected-remove")) {
        return;
      }
      showSelectedProcedureDetails(type).catch(setErrorStatus);
    });
    state.procedureChips.set(type, chip);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "selected-remove";
    remove.textContent = "x";
    remove.addEventListener("click", () => clearProcedure(type));
    chip.appendChild(remove);
    elements.selectedProcedures.appendChild(chip);
  });
}

/**
 * 功能：格式化 `formatProcedureTitle` 对应的业务逻辑。
 * 输入：type、procedure、transition。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatProcedureTitle(type, procedure, transition) {
  return `${procedureTypeLabel(type)} ${procedure} / ${transition || "ALL"}`;
}

/**
 * 功能：返回程序类型在界面中的显示名称。
 * 输入：type 为 sid/star/approach。
 * 输出：用于芯片和选择表标题的中文/航空缩写标签。
 */
function procedureTypeLabel(type) {
  if (type === "sid") return "SID";
  if (type === "star") return "STAR";
  if (type === "approach") return "APPROACH";
  return String(type || "").toUpperCase();
}

/**
 * 功能：格式化 `formatNumeric` 对应的业务逻辑。
 * 输入：value、suffix。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatNumeric(value, suffix = "") {
  if (value === null || value === undefined || value === "") {
    return "";
  }
  const number = Number(value);
  const text = Number.isFinite(number) ? String(Math.round(number * 10) / 10) : String(value);
  return `${text}${suffix}`;
}

/**
 * 功能：格式化 `formatAltitudeRestriction` 对应的业务逻辑。
 * 输入：item。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatAltitudeRestriction(item) {
  const altitude1 = formatNumeric(item.altitude1);
  const altitude2 = formatNumeric(item.altitude2);
  const code = String(item.altitude_description || "").trim();
  if (!altitude1 && !altitude2) {
    return "—";
  }
  if (code === "+") {
    return `≥ ${altitude1} ft`;
  }
  if (code === "-") {
    return `≤ ${altitude1} ft`;
  }
  if (code === "B" && altitude1 && altitude2) {
    return `${altitude2}–${altitude1} ft`;
  }
  const altitudeText = altitude1 && altitude2 ? `${altitude1} / ${altitude2}` : altitude1 || altitude2;
  return `${altitudeText} ft${code ? ` (${code})` : ""}`;
}

/**
 * 功能：格式化 `formatSpeedRestriction` 对应的业务逻辑。
 * 输入：item。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatSpeedRestriction(item) {
  const speed = formatNumeric(item.speed_limit);
  if (!speed) {
    return "—";
  }
  const description = String(item.speed_limit_description || "").trim();
  if (description === "+") {
    return `≥ ${speed} kt`;
  }
  if (description === "-" || !description) {
    return `≤ ${speed} kt`;
  }
  return `${description} ${speed} kt`;
}

/**
 * 功能：处理 `procedureFeatureText` 对应的业务逻辑。
 * 输入：item。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function procedureFeatureText(item) {
  const path = String(item.path_termination || "").toUpperCase() || "—";
  const turn = String(item.turn_direction || "").trim().toUpperCase();
  const features = [path];
  if (turn) {
    features.push(turn === "L" ? t("procedure.feature.left") : turn === "R" ? t("procedure.feature.right") : t("procedure.feature.turn", { turn }));
  }
  if (["RF", "AF"].includes(path)) {
    features.push(item.center_waypoint ? t("procedure.feature.arcVia", { waypoint: item.center_waypoint }) : t("procedure.feature.arc"));
  }
  if (["HA", "HF", "HM"].includes(path)) {
    features.push(t("procedure.feature.hold"));
  }
  if (item.magnetic_course !== null && item.magnetic_course !== undefined) {
    features.push(`${formatNumeric(item.magnetic_course, "°")}`);
  }
  if (item.route_distance_holding_distance_time !== null && item.route_distance_holding_distance_time !== undefined) {
    features.push(`${formatNumeric(item.route_distance_holding_distance_time, " nm")}`);
  }
  if (item.rnp !== null && item.rnp !== undefined) {
    features.push(`RNP ${formatNumeric(item.rnp)}`);
  }
  if (item.vertical_angle !== null && item.vertical_angle !== undefined) {
    features.push(`VPA ${formatNumeric(item.vertical_angle, "°")}`);
  }
  return features.join(" · ");
}

/**
 * 功能：执行 `isRunwayWaypointIdent` 对应的业务逻辑。
 * 输入：ident。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function isRunwayWaypointIdent(ident) {
  return String(ident || "").toUpperCase().startsWith("RW");
}

/**
 * 功能：处理 `procedureRowsWithPhase` 对应的业务逻辑。
 * 输入：type、items。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function procedureRowsWithPhase(type, items) {
  let missed = false;
  return items.map((item) => {
    const ident = item.waypoint_identifier || item.path_termination || "—";
    const isRunway = isRunwayWaypointIdent(ident);
    const phase = type === "approach"
      ? (missed ? t("selection.phase.missed") : isRunway ? t("selection.phase.runway") : t("selection.phase.final"))
      : t("selection.phase.main");
    if (type === "approach" && isRunway) {
      missed = true;
    }
    return { ...item, selectionPhase: phase };
  });
}

/**
 * 功能：处理 `procedureItemLatLng` 对应的业务逻辑。
 * 输入：item。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function procedureItemLatLng(item) {
  const lat = Number(item?.waypoint_latitude);
  const lon = Number(item?.waypoint_longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return null;
  }
  return L.latLng(lat, lon);
}

/**
 * 功能：清理 `clearSelectionWaypointHighlight` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function clearSelectionWaypointHighlight() {
  selectionHighlightLayerGroup.clearLayers();
  elements.selectionInfo
    ?.querySelectorAll(".selection-table-row.active")
    .forEach((row) => row.classList.remove("active"));
}

function addWaypointHighlightMarker(latlng, layerGroup, options = {}) {
  const color = options.color || "#fff4b5";
  const fillColor = options.fillColor || MAP_COLORS.approach;
  const outer = L.circleMarker(latlng, {
    pane: "routePane",
    radius: options.outerRadius || 10,
    color,
    weight: options.weight || 3,
    opacity: 0.98,
    fillColor,
    fillOpacity: options.fillOpacity ?? 0.34,
    interactive: false,
    className: "waypoint-highlight-pulse",
    renderer: waypointHighlightRenderer,
  }).addTo(layerGroup);
  const inner = L.circleMarker(latlng, {
    pane: "routePane",
    radius: options.innerRadius || 4,
    color: "#ffffff",
    weight: 1.5,
    opacity: 0.95,
    fillColor: options.innerFillColor || "#17243a",
    fillOpacity: 0.9,
    interactive: false,
    className: "waypoint-highlight-core",
    renderer: waypointHighlightRenderer,
  }).addTo(layerGroup);
  return { outer, inner };
}

/**
 * 功能：执行 `highlightSelectionWaypoint` 对应的业务逻辑。
 * 输入：item、rowElement。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function highlightSelectionWaypoint(item, rowElement) {
  const latlng = procedureItemLatLng(item);
  clearSelectionWaypointHighlight();
  if (!latlng) {
    return;
  }
  rowElement?.classList.add("active");
  addWaypointHighlightMarker(latlng, selectionHighlightLayerGroup);
  if (!map.getBounds().pad(-0.08).contains(latlng)) {
    map.panTo(latlng, { animate: true, duration: 0.35 });
  }
}

/**
 * 功能：执行 `attachSelectionRowHandlers` 对应的业务逻辑。
 * 输入：rows。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function attachSelectionRowHandlers(rows) {
  elements.selectionInfo.querySelectorAll(".selection-table-row.is-clickable").forEach((row) => {
    const index = Number(row.dataset.selectionIndex);
    if (!Number.isInteger(index) || !rows[index]) {
      return;
    }
    const activate = () => highlightSelectionWaypoint(rows[index], row);
    row.addEventListener("click", activate);
    row.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }
      event.preventDefault();
      activate();
    });
  });
}

/**
 * 功能：渲染 `renderProcedureSelectionTable` 对应的业务逻辑。
 * 输入：type、airport、procedure、transition、payload。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function renderProcedureSelectionTable(type, airport, procedure, transition, payload) {
  const rows = procedureRowsWithPhase(type, payload.items || []);
  state.activeSelectionProcedure = { type, airport, procedure, transition, payload };
  clearSelectionWaypointHighlight();
  if (!rows.length) {
    elements.selectionInfo.innerHTML = `<div class="selection-empty">${escapeHtml(t("selection.noLegs"))}</div>`;
    return;
  }
  const body = rows.map((item, index) => {
    const hasCoordinate = Boolean(procedureItemLatLng(item));
    return `
    <tr class="selection-table-row${hasCoordinate ? " is-clickable" : ""}" data-selection-index="${index}" tabindex="${hasCoordinate ? "0" : "-1"}">
      <td class="selection-seq">${escapeHtml(item.seqno ?? "—")}</td>
      <td>
        <strong>${escapeHtml(item.waypoint_identifier || "—")}</strong>
        <span>${escapeHtml(item.selectionPhase)}</span>
      </td>
      <td class="selection-altitude">${escapeHtml(formatAltitudeRestriction(item))}</td>
      <td class="selection-speed">${escapeHtml(formatSpeedRestriction(item))}</td>
      <td class="selection-leg-turn">${escapeHtml(procedureFeatureText(item))}</td>
    </tr>
  `;
  }).join("");
  elements.selectionInfo.innerHTML = `
    <div class="selection-summary">
      <div>
        <strong>${escapeHtml(formatProcedureTitle(type, procedure, transition))}</strong>
        <span>${escapeHtml(t("selection.legCount", { airport, count: rows.length }))}</span>
      </div>
    </div>
    <div class="selection-table-wrap">
      <table class="selection-table">
        <colgroup>
          <col class="selection-col-seq" />
          <col class="selection-col-waypoint" />
          <col class="selection-col-altitude" />
          <col class="selection-col-speed" />
          <col class="selection-col-leg-turn" />
        </colgroup>
        <thead>
          <tr>
            <th>SEQ</th>
            <th>WAYPOINT</th>
            <th>ALTITUDE</th>
            <th>SPEED</th>
            <th>LEG / TURN</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </div>
  `;
  attachSelectionRowHandlers(rows);
}

/**
 * 功能：渲染 `renderSelectionMessage` 对应的业务逻辑。
 * 输入：message。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function renderSelectionMessage(message) {
  state.activeSelectionProcedure = null;
  clearSelectionWaypointHighlight();
  elements.selectionInfo.innerHTML = `<div class="selection-empty">${escapeHtml(message)}</div>`;
}

/**
 * 功能：显示 `showSelectedProcedureDetails` 对应的业务逻辑。
 * 输入：type。
 * 输出：Promise，解析为函数处理结果。
 */
async function showSelectedProcedureDetails(type) {
  const selected = state.selectedProcedures[type];
  if (!selected) {
    return;
  }
  const version = ++state.selectionProcedureDetailVersion;
  const { airport, procedure, transition } = selected;
  const payload = await loadProcedurePayload(type, airport, procedure, transition);
  if (version !== state.selectionProcedureDetailVersion) {
    return;
  }
  const current = state.selectedProcedures[type];
  if (!current || current.airport !== airport || current.procedure !== procedure || current.transition !== transition) {
    return;
  }
  renderProcedureSelectionTable(type, airport, procedure, transition, payload);
}

/**
 * 功能：处理 `routeStringFromPayload` 对应的业务逻辑。
 * 输入：payload。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function routeStringFromPayload(payload) {
  if (payload.route_display) {
    return payload.route_display;
  }
  if (!payload.legs?.length) {
    return "";
  }
  const tokens = [];
  payload.legs.forEach((leg, index) => {
    if (leg.type === "fix") {
      tokens.push(leg.name);
      return;
    }
    if (leg.type !== "airway") {
      return;
    }
    if (index === 0) {
      tokens.push(leg.entry);
    }
    tokens.push(leg.name, leg.exit);
  });
  return tokens.join(" ");
}

/**
 * 功能：执行 `unwrapLongitudeNear` 对应的业务逻辑。
 * 输入：lon、referenceLon。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function unwrapLongitudeNear(lon, referenceLon) {
  let adjusted = Number(lon);
  if (!Number.isFinite(adjusted) || !Number.isFinite(referenceLon)) {
    return adjusted;
  }
  while (adjusted - referenceLon > 180) adjusted -= 360;
  while (adjusted - referenceLon < -180) adjusted += 360;
  return adjusted;
}

/**
 * 功能：规范化 `normalizeLongitude` 对应的业务逻辑。
 * 输入：lon。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function normalizeLongitude(lon) {
  const value = Number(lon);
  if (!Number.isFinite(value)) {
    return value;
  }
  return ((value + 540) % 360) - 180;
}

/**
 * 功能：执行 `withDisplayLongitudes` 对应的业务逻辑。
 * 输入：points。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function withDisplayLongitudes(points) {
  let previousLon = null;
  return points.map((point) => {
    const originalLon = Number(point.lon);
    const displayLon = previousLon === null ? originalLon : unwrapLongitudeNear(originalLon, previousLon);
    previousLon = Number.isFinite(displayLon) ? displayLon : previousLon;
    return {
      ...point,
      originalLon,
      lon: displayLon,
    };
  });
}

/**
 * 功能：执行 `restoreOriginalLongitude` 对应的业务逻辑。
 * 输入：point。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function restoreOriginalLongitude(point) {
  return {
    ...point,
    lon: normalizeLongitude(Number.isFinite(point.originalLon) ? point.originalLon : point.lon),
  };
}

/**
 * 功能：执行 `latLngForPoint` 对应的业务逻辑。
 * 输入：point。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function latLngForPoint(point) {
  return [point.lat, point.lon];
}

/**
 * 功能：处理 `routeWorldCopy` 对应的业务逻辑。
 * 输入：points、longitudeOffset。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function routeWorldCopy(points, longitudeOffset) {
  if (!longitudeOffset) {
    return points;
  }
  return points.map((point) => ({
    ...point,
    lon: point.lon + longitudeOffset,
  }));
}

function greatCircleDistanceNm(pointA, pointB) {
  const lat1 = Number(pointA?.lat);
  const lat2 = Number(pointB?.lat);
  const lon1 = Number.isFinite(pointA?.originalLon) ? Number(pointA.originalLon) : Number(pointA?.lon);
  const lon2 = Number.isFinite(pointB?.originalLon) ? Number(pointB.originalLon) : Number(pointB?.lon);
  if (![lat1, lat2, lon1, lon2].every(Number.isFinite)) {
    return 0;
  }
  const toRad = (value) => (value * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(normalizeLongitude(lon2 - lon1));
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 3440.065 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function initialBearingDeg(pointA, pointB) {
  const lat1 = Number(pointA?.lat);
  const lat2 = Number(pointB?.lat);
  const lon1 = Number.isFinite(pointA?.originalLon) ? Number(pointA.originalLon) : Number(pointA?.lon);
  const lon2 = Number.isFinite(pointB?.originalLon) ? Number(pointB.originalLon) : Number(pointB?.lon);
  if (![lat1, lat2, lon1, lon2].every(Number.isFinite)) {
    return null;
  }
  const toRad = (value) => (value * Math.PI) / 180;
  const toDeg = (value) => (value * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const lambda = toRad(normalizeLongitude(lon2 - lon1));
  const y = Math.sin(lambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(lambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function bearingDeltaDeg(a, b) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return 0;
  }
  const diff = Math.abs(((a - b + 540) % 360) - 180);
  return Number.isFinite(diff) ? diff : 0;
}

function fr24SegmentLooksSparseCurve(points, index, distanceNm) {
  if (distanceNm < FR24_TRACK_CURVE_MIN_NM) {
    return false;
  }
  const previousPrevious = points[index - 2];
  const previous = points[index - 1];
  const current = points[index];
  const next = points[index + 1];
  const beforeTurn = previousPrevious
    ? bearingDeltaDeg(initialBearingDeg(previousPrevious, previous), initialBearingDeg(previous, current))
    : 0;
  const afterTurn = next
    ? bearingDeltaDeg(initialBearingDeg(previous, current), initialBearingDeg(current, next))
    : 0;
  return Math.max(beforeTurn, afterTurn) >= FR24_TRACK_CURVE_TURN_DEG;
}

function splitFR24TrackSegments(points) {
  if (!Array.isArray(points) || points.length < 2) {
    return [];
  }
  const segments = [];
  let solidRun = [points[0]];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const distanceNm = greatCircleDistanceNm(previous, current);
    const shouldDash = distanceNm > FR24_TRACK_GAP_NM
      || fr24SegmentLooksSparseCurve(points, index, distanceNm);
    if (shouldDash) {
      if (solidRun.length >= 2) {
        segments.push({ points: solidRun, dashed: false });
      }
      segments.push({ points: [previous, current], dashed: true });
      solidRun = [current];
    } else {
      solidRun.push(current);
    }
  }
  if (solidRun.length >= 2) {
    segments.push({ points: solidRun, dashed: false });
  }
  return segments;
}

/**
 * 功能：执行 `currentMapBounds` 对应的业务逻辑。
 * 输入：paddingDeg、paddingRatio。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function currentMapBounds(paddingDeg = 0, paddingRatio = 0) {
  const bounds = map.getBounds();
  const south = bounds.getSouth();
  const north = bounds.getNorth();
  let west = bounds.getWest();
  let east = bounds.getEast();
  if (west > east) {
    east += 360;
  }
  const latPadding = paddingDeg + Math.max(north - south, 0) * paddingRatio;
  const lonPadding = paddingDeg + Math.max(east - west, 0) * paddingRatio;
  return {
    south: Math.max(-90, south - latPadding),
    west: west - lonPadding,
    north: Math.min(90, north + latPadding),
    east: east + lonPadding,
  };
}

/**
 * 功能：执行 `worldCopyOffsetsForBounds` 对应的业务逻辑。
 * 输入：bounds、extraCopies。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function worldCopyOffsetsForBounds(bounds, extraCopies = 0) {
  const first = Math.ceil((bounds.west - 180) / 360) - extraCopies;
  const last = Math.floor((bounds.east + 180) / 360) + extraCopies;
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * 360);
}

/**
 * 功能：执行 `boundsContainBounds` 对应的业务逻辑。
 * 输入：outer、inner。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function boundsContainBounds(outer, inner) {
  return Boolean(
    outer &&
    inner &&
    outer.south <= inner.south &&
    outer.north >= inner.north &&
    outer.west <= inner.west &&
    outer.east >= inner.east,
  );
}

/**
 * 功能：执行 `navPointWorldCopy` 对应的业务逻辑。
 * 输入：point、longitudeOffset。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function navPointWorldCopy(point, longitudeOffset) {
  const originalLon = Number.isFinite(point.originalLon) ? point.originalLon : Number(point.lon);
  return {
    ...point,
    originalLon: normalizeLongitude(originalLon),
    lon: Number(point.lon) + longitudeOffset,
  };
}

/**
 * 功能：执行 `pathLatLngsForWorld` 对应的业务逻辑。
 * 输入：path、longitudeOffset。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function pathLatLngsForWorld(path, longitudeOffset = 0) {
  let previousLon = null;
  return (path || []).map(([lat, lon]) => {
    const numericLon = Number(lon);
    const displayLon = previousLon === null ? numericLon : unwrapLongitudeNear(numericLon, previousLon);
    if (Number.isFinite(displayLon)) {
      previousLon = displayLon;
    }
    return [Number(lat), displayLon + longitudeOffset];
  });
}

/**
 * 功能：执行 `latLngPathIntersectsBounds` 对应的业务逻辑。
 * 输入：latlngs、bounds。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function latLngPathIntersectsBounds(latlngs, bounds) {
  if (!latlngs.length) {
    return false;
  }
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  // 叠加层刷新会高频调用这里；单次循环避免临时数组和大规模展开运算带来的 GC 压力。
  for (const [lat, lon] of latlngs) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }
  return !(maxLat < bounds.south || minLat > bounds.north || maxLon < bounds.west || minLon > bounds.east);
}

/**
 * 功能：清理 `clearLabels` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function clearLabels() {
  state.routeLabelRenderVersion += 1;
  if (state.routeLabelRenderFrame) {
    window.cancelAnimationFrame(state.routeLabelRenderFrame);
    state.routeLabelRenderFrame = 0;
  }
  labelLayerGroup.clearLayers();
  state.labelMarkers.clear();
  state.routeLabelCandidates = [];
  state.selectedRouteLabelKey = "";
  state.routeLabelStats = null;
}

function routeWaypointLabelKey(point) {
  const restored = restoreOriginalLongitude(point);
  return `waypoint:${String(restored.ident || "POINT")}:${Number(restored.lat).toFixed(5)}:${Number(restored.lon).toFixed(5)}`;
}

function routeAirwayLabelKey(leg) {
  return `airway:${String(leg.name || "AIRWAY")}`;
}

function selectRouteLabel(key) {
  state.selectedRouteLabelKey = key || "";
  scheduleRouteLabelRender();
}

function registerRouteWaypointLabelCandidate(point, index, pointCount, popupPoint, copyKey) {
  const labelKey = routeWaypointLabelKey(point);
  state.routeLabelCandidates.push({
    kind: "waypoint",
    labelKey,
    candidateKey: `${copyKey}:${labelKey}`,
    lat: point.lat,
    lon: point.lon,
    text: point.ident,
    endpoint: index === 0 || index === pointCount - 1,
    pointIndex: index,
    pointCount,
    popupPoint,
  });
}

function registerRouteAirwayLabelCandidate(leg, legPoints, copyKey) {
  const labelKey = routeAirwayLabelKey(leg);
  const path = legPoints.map(point => map.project(latLngForPoint(point), 0));
  const length = path.slice(1).reduce((total, point, i) => total + point.distanceTo(path[i]), 0);
  if (!length) return;
  let remaining = length / 2;
  let midpoint = path[0];
  for (let i = 1; i < path.length; i++) {
    const segment = path[i - 1].distanceTo(path[i]);
    if (remaining <= segment && segment > 0) {
      midpoint = path[i - 1].add(path[i].subtract(path[i - 1]).multiplyBy(remaining / segment));
      break;
    }
    remaining -= segment;
  }
  state.routeLabelCandidates.push({
    kind: "airway",
    labelKey,
    candidateKey: `${copyKey}:${labelKey}`,
    path,
    midpoint,
    text: leg.name,
    weight: legPoints.slice(1).reduce((total, point, i) => total + greatCircleDistanceNm(legPoints[i], point), 0),
    leg,
  });
}

function routeLabelAnchor(candidate, bounds) {
  if (!candidate.path) return L.latLng(candidate.lat, candidate.lon);
  if (bounds.contains(candidate.midpoint)) return map.unproject(candidate.midpoint, 0);
  const previous = state.labelMarkers.get(candidate)?.getLatLng();
  if (previous && bounds.contains(map.project(previous, 0))) return previous;
  // At close range the middle of a multi-fix leg can be many screens away.
  // Anchor to the longest visible section, not to a chord across a turn.
  let best;
  let longest = 0;
  for (let i = 1; i < candidate.path.length; i++) {
    const section = L.LineUtil.clipSegment(candidate.path[i - 1], candidate.path[i], bounds);
    if (!section) continue;
    const length = section[0].distanceTo(section[1]);
    if (length > longest) {
      longest = length;
      best = section;
    }
  }
  return best && map.unproject(best[0].add(best[1]).divideBy(2), 0);
}

function routeWaypointLabelLimit(zoom) {
  return ROUTE_LABEL_MAX_WAYPOINTS_BY_ZOOM.find((item) => zoom <= item.maxZoom)?.count
    || Number.POSITIVE_INFINITY;
}

function routeLabelTierAllows(candidate, zoom) {
  if (candidate.labelKey === state.selectedRouteLabelKey || candidate.endpoint) {
    return true;
  }
  if (candidate.kind === "airway") {
    return zoom >= 4;
  }
  const intermediateCount = Math.max(0, candidate.pointCount - 2);
  const limit = routeWaypointLabelLimit(zoom);
  if (!Number.isFinite(limit) || intermediateCount <= limit) {
    return true;
  }
  const stride = Math.max(1, Math.ceil(intermediateCount / limit));
  return Math.max(0, candidate.pointIndex - 1) % stride === 0;
}

function routeLabelPriority(candidate) {
  if (candidate.labelKey === state.selectedRouteLabelKey) {
    return 4000;
  }
  if (candidate.endpoint) {
    return 3000;
  }
  if (candidate.kind === "airway") {
    return 2000 + Math.min(500, Number(candidate.weight) || 0);
  }
  return 1000;
}

const routeTextMeasure = document.createElement("canvas").getContext("2d");

function invalidateRouteLabelMetrics() {
  cachedRouteLabelMetrics = null;
}

function routeLabelMetrics() {
  if (cachedRouteLabelMetrics) {
    routeTextMeasure.font = cachedRouteLabelMetrics.font;
    return cachedRouteLabelMetrics;
  }
  const style = getComputedStyle(map.getContainer());
  const size = parseFloat(style.getPropertyValue("--route-label-size")) || 10;
  const font = `700 ${size}px ${style.fontFamily}`;
  routeTextMeasure.font = font;
  cachedRouteLabelMetrics = {
    font, size,
    height: parseFloat(style.getPropertyValue("--route-label-height")) || 18,
    gap: parseFloat(style.getPropertyValue("--route-label-gap")) || 6,
  };
  return cachedRouteLabelMetrics;
}

function routeLabelWidth(candidate, metrics) {
  if (candidate.font !== metrics.font) {
    candidate.font = metrics.font;
    const text = String(candidate.text || "");
    // Letter spacing, 5px horizontal padding and a 1px border on each side.
    candidate.width = routeTextMeasure.measureText(text).width + text.length * metrics.size * 0.02 + 12;
  }
  return candidate.width;
}

function labelRectArea(rect) {
  return Math.max(0, Number(rect?.right) - Number(rect?.left))
    * Math.max(0, Number(rect?.bottom) - Number(rect?.top));
}

function labelRectIntersectionArea(left, right) {
  const width = Math.max(0, Math.min(left.right, right.right) - Math.max(left.left, right.left));
  const height = Math.max(0, Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top));
  return width * height;
}

function labelRectOverlapRatio(left, right, { relativeTo = "smaller" } = {}) {
  const intersection = labelRectIntersectionArea(left, right);
  if (intersection <= 0) {
    return 0;
  }
  const leftArea = labelRectArea(left);
  const rightArea = labelRectArea(right);
  const denominator = relativeTo === "left"
    ? leftArea
    : Math.min(leftArea, rightArea);
  return denominator > 0 ? intersection / denominator : 0;
}

// DOM rectangles include the workbench UI zoom; label coordinates do not.
function reserveMapObstacles(index, selector) {
  const { mapRect, scaleX, scaleY } = mapViewportMetrics();
  for (const node of map.getContainer().querySelectorAll(selector)) {
    const rect = node.getBoundingClientRect();
    if (rect.width && rect.height) index.reserve({
      left: (rect.left - mapRect.left) / scaleX, top: (rect.top - mapRect.top) / scaleY,
      right: (rect.right - mapRect.left) / scaleX, bottom: (rect.bottom - mapRect.top) / scaleY,
    }, 'obstacle');
  }
}

function measureProcedureCards() {
  const cards = [];
  for (const marker of state.procedureOverview?.cards || []) {
    const node = marker.getElement()?.firstElementChild;
    if (!node) continue;
    const point = map.latLngToContainerPoint(marker.getLatLng());
    cards.push({ point, node, width: node.offsetWidth, height: node.offsetHeight });
  }
  return cards;
}

function renderRouteLabels() {
  state.routeLabelRenderFrame = 0;
  const retained = new Set();
  const size = map.getSize();
  const zoom = map.getZoom();
  const index = new LabelIndex(size.x, size.y, LABEL_COLLISION_HIDE_OVERLAP_RATIO);
  const metrics = routeLabelMetrics();

  // Phase 1: 集中执行所有 DOM 读取，避免与写入交替引发强制同步回流。
  if (state.routeLabelCandidates.length || state.procedureOverview) {
    reserveMapObstacles(index, ".leaflet-control, .telemetry-hud-strip");
  }
  const procedureCards = (state.procedureOverview && isMapOverlayVisible("procedures"))
    ? measureProcedureCards()
    : [];

  // Phase 2: 纯计算布局与碰撞。
  const procedureCardTransforms = procedureCards.map(({ point, node, width, height }) => ({
    node,
    transform: placeCallout(index, point, width, height, 8, false, true),
  }));

  if (!state.currentRoutePayload || !state.routeLabelCandidates.length) {
    for (const { node, transform } of procedureCardTransforms) {
      node.style.transform = transform;
    }
    labelLayerGroup.clearLayers();
    state.labelMarkers.clear();
    state.routeLabelStats = {
      candidates: state.routeLabelCandidates.length,
      tierEligible: 0,
      visible: 0,
      collisionRejected: 0,
      waypointVisible: 0,
      airwayVisible: 0,
      zoom,
    };
    return;
  }

  const scale = 2 ** zoom;
  const origin = map.containerPointToLayerPoint([0, 0]).add(map.getPixelOrigin());
  const visiblePath = L.bounds(
    origin.add([8, 8]).divideBy(scale),
    origin.add(size).subtract([8, 8]).divideBy(scale),
  );
  const shownAirways = new Set();
  const eligible = state.routeLabelCandidates
    .filter((candidate) => routeLabelTierAllows(candidate, zoom))
    .map(candidate => ({ candidate, latlng: routeLabelAnchor(candidate, visiblePath) }))
    .filter(({ latlng }) => latlng)
    .map(({ candidate, latlng }) => ({ candidate, latlng, point: map.latLngToContainerPoint(latlng) }))
    .filter(({ point }) => (
      point.x >= -ROUTE_LABEL_VIEWPORT_PADDING_PX
      && point.x <= size.x + ROUTE_LABEL_VIEWPORT_PADDING_PX
      && point.y >= -ROUTE_LABEL_VIEWPORT_PADDING_PX
      && point.y <= size.y + ROUTE_LABEL_VIEWPORT_PADDING_PX
    ))
    .sort((left, right) => routeLabelPriority(right.candidate) - routeLabelPriority(left.candidate));

  let collisionRejected = 0;
  let waypointVisible = 0;
  let airwayVisible = 0;
  const placements = [];
  eligible.forEach(({ candidate, latlng, point }) => {
    if (shownAirways.has(candidate.candidateKey)) return;
    const airway = candidate.kind === "airway";
    const width = routeLabelWidth(candidate, metrics);
    const transform = placeCallout(index, point, width, metrics.height, metrics.gap, airway);
    if (!transform) {
      collisionRejected += 1;
      return;
    }
    retained.add(candidate);
    if (airway) {
      airwayVisible++;
      shownAirways.add(candidate.candidateKey);
    } else waypointVisible++;
    placements.push({ candidate, latlng, airway, transform });
  });

  // Phase 3: 集中执行所有 DOM 写入。
  for (const { node, transform } of procedureCardTransforms) {
    node.style.transform = transform;
  }
  for (const { candidate, latlng, airway, transform } of placements) {
    let marker = state.labelMarkers.get(candidate);
    if (!marker) {
      marker = addRouteLabel(candidate, latlng, (latlng) => {
        selectRouteLabel(candidate.labelKey);
        if (airway) {
          setAirwayHighlight(airwayKeyForLeg(candidate.leg), true);
          showRouteLegPopup(candidate.leg, latlng);
        } else {
          showNavPointPopup(candidate.popupPoint, latlng);
        }
      });
      state.labelMarkers.set(candidate, marker);
    } else if (!marker.getLatLng().equals(latlng)) {
      marker.setLatLng(latlng);
    }
    const node = marker.getElement()?.firstElementChild;
    if (node) node.style.transform = transform;
  }
  for (const [candidate, marker] of state.labelMarkers) {
    if (retained.has(candidate)) continue;
    labelLayerGroup.removeLayer(marker);
    state.labelMarkers.delete(candidate);
  }
  state.routeLabelStats = {
    candidates: state.routeLabelCandidates.length,
    tierEligible: eligible.length,
    visible: waypointVisible + airwayVisible,
    collisionRejected,
    waypointVisible,
    airwayVisible,
    zoom,
  };
}

function scheduleRouteLabelRender() {
  if (state.routeLabelRenderFrame) {
    window.cancelAnimationFrame(state.routeLabelRenderFrame);
  }
  const version = state.routeLabelRenderVersion;
  state.routeLabelRenderFrame = window.requestAnimationFrame(() => {
    if (version !== state.routeLabelRenderVersion) {
      state.routeLabelRenderFrame = 0;
      return;
    }
    renderRouteLabels();
  });
}

/**
 * 功能：执行 `stopMapEvent` 对应的业务逻辑。
 * 输入：event。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function stopMapEvent(event) {
  if (!event?.originalEvent) {
    return;
  }
  event.originalEvent._plannerMapHandled = true;
  L.DomEvent.stop(event.originalEvent);
}

/**
 * 功能：执行 `isHandledMapClick` 对应的业务逻辑。
 * 输入：event。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function isHandledMapClick(event) {
  if (event?.originalEvent?._plannerMapHandled) {
    return true;
  }
  const target = event?.originalEvent?.target;
  return target instanceof Element && Boolean(
    target.closest(".leaflet-popup, .leaflet-control, .telemetry-hud-strip, .map-label, .nav-symbol"),
  );
}

/**
 * 功能：规范化 `normalizePopupPoint` 对应的业务逻辑。
 * 输入：point、fallbackKind。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function normalizePopupPoint(point, fallbackKind = "waypoint") {
  const kind = ["departure", "arrival", "airway-fix"].includes(point.kind)
    ? (point.kind === "airway-fix" ? "waypoint" : "airport")
    : (point.kind || fallbackKind);
  return {
    ...point,
    kind,
    ident: point.ident || point.label || "POINT",
    name: point.name || point.label || "",
    lat: Number(point.lat),
    lon: normalizeLongitude(Number(point.lon)),
    associated_routes: point.associated_routes || [],
  };
}

function addRouteLabel({ text, kind }, latlng, onClick) {
  const marker = L.marker(latlng, {
    pane: "labelPane",
    interactive: true,
    bubblingMouseEvents: false,
    icon: L.divIcon({
      className: `map-label ${kind}-label route-smart-label is-interactive`,
      html: `<span>${escapeHtml(text)}</span>`,
      iconSize: [0, 0],
      iconAnchor: [0, 0],
    }),
  }).addTo(labelLayerGroup);
  marker.on("click", (event) => {
    scheduleMapPopupAction(event, () => onClick(event.latlng));
  });
  return marker;
}

function airwayBadgeHeight() {
  const value = getComputedStyle(map.getContainer()).getPropertyValue("--airway-badge-height");
  return parseFloat(value) || 12;
}

function createNavLabelCollisionLayout(bounds, zoom) {
  const mapSize = map.getSize();
  const compact = isCompactPhoneMap();
  // A build may span several display frames. Freeze the projection once:
  // candidates from different batches must collide in the same coordinates.
  const origin = map.getPixelOrigin().subtract(L.DomUtil.getPosition(map.getPane("mapPane")));
  const plan = isMapOverlayVisible(normalizeRouteLayerKind(state.currentRouteLayerKind)) ? state.currentRoutePayload : null;
  const routePoints = withDisplayLongitudes(plan?.points || [])
    .filter((point) => Number.isFinite(Number(point?.lat)) && Number.isFinite(Number(point?.lon)));
  const routeIdentifiers = new Set(routePoints
    .map((point) => String(point.ident || point.identifier || "").trim().toUpperCase())
    .filter(Boolean));
  const layout = {
    compact,
    airwayHeight: airwayBadgeHeight(),
    width: mapSize.x,
    height: mapSize.y,
    origin,
    scale: 2 ** zoom,
    ...chartDetail(zoom, mapSize, state.mapOverlayDensity),
    routeIdentifiers,
    accepted: 0,
    rejected: 0,
    counts: { airway: 0, airport: 0, runway: 0, ils: 0, waypoint: 0, navaid: 0 },
  };

  // 按屏幕线段采样预留主航路走廊（含跨 ±180° 多世界副本），避免叠加层标签盖住黄色/青色主线、
  // 航路点和它们自己的标签。视口外点不会占用预算。
  const screen = L.bounds(
    map.project([bounds.north, bounds.west], zoom).subtract(origin).subtract([24, 24]),
    map.project([bounds.south, bounds.east], zoom).subtract(origin).add([24, 24]),
  );
  const routeOffsets = routePoints.length ? displayWorldOffsets(longitudeExtent(routePoints)) : [];
  for (const offset of routeOffsets) {
    const projected = routeWorldCopy(routePoints, offset)
      .map((point) => map.project(latLngForPoint(point), zoom).subtract(origin));
    for (let index = 1; index < projected.length; index += 1) {
      const start = projected[index - 1];
      const end = projected[index];
      const clipped = L.LineUtil.clipSegment(start, end, screen);
      if (!clipped) continue;
      const distance = start.distanceTo(end);
      const steps = Math.max(1, Math.ceil(distance / 20));
      const first = distance ? Math.floor(start.distanceTo(clipped[0]) / distance * steps) : 0;
      const last = distance ? Math.ceil(start.distanceTo(clipped[1]) / distance * steps) : steps;
      for (let step = first; step <= Math.min(steps, last); step += 1) {
        const ratio = step / steps;
        const x = start.x + (end.x - start.x) * ratio;
        const y = start.y + (end.y - start.y) * ratio;
        layout.index.reserve({
          left: x - 16,
          right: x + 16,
          top: y - 13,
          bottom: y + 13,
        }, "route");
      }
    }
  }
  reserveMapObstacles(layout.index, ".leaflet-control, .telemetry-hud-strip, .route-smart-label span, .procedure-overview-map-label");
  return layout;
}

/**
 * 功能：执行 `offsetSegmentLabel` 对应的业务逻辑。
 * 输入：path、offsetNm。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function offsetSegmentLabel(path, offsetNm = 0.18) {
  if (!Array.isArray(path) || path.length < 2) {
    return null;
  }
  const [a, b] = [path[0], path[path.length - 1]];
  const midLat = (a[0] + b[0]) / 2;
  const midLon = (a[1] + b[1]) / 2;
  const cosLat = Math.max(0.2, Math.cos((midLat * Math.PI) / 180));
  const dx = (b[1] - a[1]) * cosLat;
  const dy = b[0] - a[0];
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;
  const offsetDeg = offsetNm / 60;
  return [
    midLat + ny * offsetDeg,
    midLon + (nx * offsetDeg) / cosLat,
  ];
}

/**
 * 功能：执行 `escapeHtml` 对应的业务逻辑。
 * 输入：value。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => (
    {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    }[char]
  ));
}

/**
 * 功能：执行 `navPopupType` 对应的业务逻辑。
 * 输入：point。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function navPopupType(point) {
  if (point.kind === "airport") return t("popup.airport");
  if (point.kind === "vor") return point.has_dme ? "VOR/DME" : "VOR";
  if (point.kind === "ndb") return "NDB";
  if (point.kind === "airway") return t("popup.airway");
  if (point.kind === "direct") return t("popup.direct");
  if (point.kind === "terminal_waypoint") return t("popup.terminalWaypoint");
  return t("popup.waypoint");
}

function normalizeAirwayDirection(direction, { emptyIsUnrestricted = false } = {}) {
  if (direction === null || direction === undefined) {
    return null;
  }
  const token = String(direction).trim().toUpperCase();
  if (!token) {
    return emptyIsUnrestricted ? "U" : null;
  }
  if (token === "F" || token === "B" || token === "U") {
    return token;
  }
  if (token === "BOTH" || token === "UNRESTRICTED" || token === "BIDIRECTIONAL") {
    return "U";
  }
  if (token === "MIXED") {
    return "mixed";
  }
  return null;
}

function normalizeOverlayAirwayDirection(airway) {
  if (!airway || typeof airway !== "object") {
    return airway;
  }
  // Authoritative overlay rows from tbl_enroute_airways encode unrestricted
  // segments with an empty string; convert explicitly to "U" at the overlay boundary.
  const dir = normalizeAirwayDirection(airway.direction, { emptyIsUnrestricted: airway.direction === "" });
  return {
    ...airway,
    direction: dir,
  };
}

function normalizeOverlayPointDirections(point) {
  if (!point || typeof point !== "object" || !Array.isArray(point.associated_routes)) {
    return point;
  }
  return {
    ...point,
    associated_routes: point.associated_routes.map((route) => (
      route && typeof route === "object"
        ? {
            ...route,
            direction: normalizeAirwayDirection(route.direction, { emptyIsUnrestricted: route.direction === "" }),
          }
        : route
    )),
  };
}

function resolveAirwayFlow(from, to, direction) {
  const dir = normalizeAirwayDirection(direction);
  const start = String(from || "").trim();
  const end = String(to || "").trim();
  if (dir === "F") {
    return { from: start, to: end, sep: "→", oneWay: true, bidirectional: false, mixed: false, unknown: false, kind: "forward", direction: "F" };
  }
  if (dir === "B") {
    return { from: end, to: start, sep: "→", oneWay: true, bidirectional: false, mixed: false, unknown: false, kind: "backward", direction: "B" };
  }
  if (dir === "U") {
    return { from: start, to: end, sep: "↔", oneWay: false, bidirectional: true, mixed: false, unknown: false, kind: "unrestricted", direction: "U" };
  }
  if (dir === "mixed") {
    return { from: start, to: end, sep: "—", oneWay: false, bidirectional: false, mixed: true, unknown: false, kind: "mixed", direction: "mixed" };
  }
  return { from: start, to: end, sep: "—", oneWay: false, bidirectional: false, mixed: false, unknown: true, kind: "unknown", direction: null };
}

/**
 * 功能：执行 `airwayRestrictionText` 对应的业务逻辑。
 * 输入：direction、flow。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function airwayRestrictionText(direction, flow = null) {
  const dir = normalizeAirwayDirection(direction);
  if (flow && flow.from && flow.to) {
    if (flow.oneWay) {
      return tFallback(
        "map.airwayDirectionOneWay",
        { from: flow.from, to: flow.to },
        "单向航路（仅允许 {from} → {to}）",
        "One-way ({from} → {to} only)",
      );
    }
    if (flow.bidirectional) {
      return tFallback(
        "map.airwayDirectionBidirectional",
        { from: flow.from, to: flow.to },
        "双向航路（{from} ↔ {to}）",
        "Bidirectional ({from} ↔ {to})",
      );
    }
    if (flow.mixed) {
      return tFallback(
        "map.airwayDirectionMixed",
        { from: flow.from, to: flow.to },
        "混合方向限制（{from} — {to}）",
        "Mixed restrictions ({from} — {to})",
      );
    }
    return tFallback(
      "map.airwayDirectionUnknown",
      { from: flow.from, to: flow.to },
      "方向限制未标注（{from} — {to}）",
      "Direction unspecified ({from} — {to})",
    );
  }
  if (dir === "F") return t("popup.direction.forward");
  if (dir === "B") return t("popup.direction.backward");
  if (dir === "U") return t("popup.direction.both");
  if (dir === "mixed") return tFallback("popup.direction.mixed", {}, "混合方向限制", "Mixed restrictions");
  return tFallback("popup.direction.unknown", {}, "未提供方向限制", "Direction unspecified");
}

/**
 * 功能：格式化 `formatAssociatedRoutes` 对应的业务逻辑。
 * 输入：routes。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatAssociatedRoutes(routes) {
  if (!routes || !routes.length) {
    return `<div class="nav-popup-empty">${escapeHtml(t("common.none"))}</div>`;
  }
  const oneWayTag = tFallback("map.airwayOneWayTag", {}, "单向", "1-WAY");
  const mixedTag = tFallback("map.airwayMixedTag", {}, "混合", "MIXED");
  return `<ul class="nav-popup-routes">${routes.map((route) => {
    const flow = resolveAirwayFlow(route.from, route.to, route.direction);
    const badgeHtml = flow.oneWay
      ? `<span class="route-direction is-oneway">${escapeHtml(oneWayTag)}</span>`
      : (flow.mixed ? `<span class="route-direction is-mixed">${escapeHtml(mixedTag)}</span>` : "");
    return `
    <li>
      <button type="button" class="nav-popup-route-name nav-popup-route-button" data-airway-name="${escapeHtml(route.name)}">${escapeHtml(route.name)}</button>
      <span class="nav-popup-route-meta">
        ${badgeHtml}
        <span>${escapeHtml(flow.from)} ${escapeHtml(flow.sep)} ${escapeHtml(flow.to)}${route.area_code ? ` / ${escapeHtml(route.area_code)}` : ""}</span>
      </span>
    </li>
  `;
  }).join("")}</ul>`;
}

/**
 * 功能：执行 `isAirportActionCandidate` 对应的业务逻辑。
 * 输入：point。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function isAirportActionCandidate(point) {
  return point.kind === "airport";
}

/**
 * 功能：格式化 `formatAirportPopupActions` 对应的业务逻辑。
 * 输入：point。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatAirportPopupActions(point) {
  if (!isAirportActionCandidate(point)) {
    return "";
  }
  const ident = escapeHtml(point.ident || "");
  return `
    <div class="nav-popup-actions" aria-label="${escapeHtml(t("popup.actionsAria"))}">
      <button type="button" class="nav-popup-action" data-airport-action="departure" data-airport-ident="${ident}">${escapeHtml(t("popup.setDeparture"))}</button>
      <button type="button" class="nav-popup-action" data-airport-action="arrival" data-airport-ident="${ident}">${escapeHtml(t("popup.setArrival"))}</button>
      <button type="button" class="nav-popup-action" data-airport-action="alternate" data-airport-ident="${ident}">${escapeHtml(tFallback("popup.setAlternate", {}, "备降", "ALTN"))}</button>
      <button type="button" class="nav-popup-action" data-airport-action="manual" data-airport-ident="${ident}">${escapeHtml(t("popup.setManual"))}</button>
    </div>
  `;
}

function formatRouteBuilderPopupActions(point) {
  const ident = String(point?.ident || "").trim().toUpperCase();
  if (!ident || point?.kind === "airway") {
    return "";
  }
  const safeIdent = escapeHtml(ident);
  const isAvoided = state.avoidFixes.includes(ident);
  return `
    <div class="nav-popup-actions nav-popup-route-actions" aria-label="${escapeHtml(tFallback("popup.routeActionsAria", {}, "航路编辑操作", "Route editing actions"))}">
      <button type="button" class="nav-popup-action" data-route-point-action="insert" data-route-point-ident="${safeIdent}">${escapeHtml(tFallback("popup.addToRoute", {}, "+ 航路", "+ Route"))}</button>
      <button type="button" class="nav-popup-action" data-route-point-action="dct" data-route-point-ident="${safeIdent}">DCT</button>
      <button type="button" class="nav-popup-action ${isAvoided ? "active" : ""}" data-route-point-action="avoid" data-route-point-ident="${safeIdent}">${escapeHtml(isAvoided ? tFallback("popup.unavoidFix", {}, "取消绕飞", "Unavoid") : tFallback("popup.avoidFix", {}, "绕飞", "Avoid"))}</button>
    </div>
  `;
}

/**
 * 功能：格式化 `formatPopupValue` 对应的业务逻辑。
 * 输入：value、suffix。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatPopupValue(value, suffix = "") {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  return `${value}${suffix}`;
}

/**
 * 功能：格式化 `formatAirportBoolean` 对应的业务逻辑。
 * 输入：value。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatAirportBoolean(value) {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  if (value === "Y") return t("common.yes");
  if (value === "N") return t("common.no");
  return value;
}

/**
 * 功能：格式化 `formatTransitionAltitude` 对应的业务逻辑。
 * 输入：value。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatTransitionAltitude(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return "—";
  }
  return `${numeric} ft`;
}

/**
 * 功能：格式化 `formatLongestRunwayType` 对应的业务逻辑。
 * 输入：value。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatLongestRunwayType(value) {
  const code = String(value || "").trim();
  const labels = {
    H: t("airport.surface.hard"),
    S: t("airport.surface.soft"),
    W: t("airport.surface.water"),
    U: t("airport.surface.unknown"),
  };
  if (!code) {
    return "—";
  }
  return labels[code] ? `${code} (${labels[code]})` : code;
}

/**
 * 功能：格式化 `formatRunwayDimensions` 对应的业务逻辑。
 * 输入：runway。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function formatRunwayDimensions(runway) {
  const length = runway.runway_length ? `${runway.runway_length}` : "";
  const width = runway.runway_width ? `${runway.runway_width}` : "";
  if (length && width) {
    return `${length} x ${width} ft`;
  }
  return length ? `${length} ft` : "—";
}

/**
 * 功能：处理 `airportPopupExtraShell` 对应的业务逻辑。
 * 输入：point。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function airportPopupExtraShell(point) {
  if (!isAirportActionCandidate(point)) {
    return "";
  }
  return `
    <div class="nav-popup-airport-extra hidden" data-airport-ident="${escapeHtml(point.ident || "")}" data-show-loading="${point.kind === "airport" ? "true" : "false"}"></div>
  `;
}

/**
 * 功能：处理 `airportPopupDetailsHtml` 对应的业务逻辑。
 * 输入：payload。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function airportPopupDetailsHtml(payload) {
  const airport = payload.airport || {};
  const runways = payload.runways || [];
  const metaRows = [
    [t("airport.elevation"), formatPopupValue(airport.elevation, " ft")],
    ["IATA", airport.iata_ata_designator || "—"],
    [t("airport.transitionAltLevel"), airport.transition_altitude || airport.transition_level
      ? `${formatTransitionAltitude(airport.transition_altitude)} / ${formatTransitionAltitude(airport.transition_level)}`
      : "—"],
    [t("airport.ifrCapability"), formatAirportBoolean(airport.ifr_capability)],
    [t("airport.longestSurface"), formatLongestRunwayType(airport.longest_runway_surface_code)],
  ].map(([label, value]) => `
    <div class="nav-popup-row nav-popup-row-compact">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(String(value))}</strong>
    </div>
  `).join("");
  const runwayRows = runways.length ? runways.map((runway) => `
    <div class="nav-popup-runway-card">
      <div class="nav-popup-runway-head">
        <strong>${escapeHtml(runway.runway_identifier || "RWY")}</strong>
        <span>${escapeHtml(formatRunwayDimensions(runway))}</span>
      </div>
      <div class="nav-popup-runway-grid">
        <span>${escapeHtml(t("airport.thresholdElevation"))}</span><strong>${escapeHtml(formatPopupValue(runway.landing_threshold_elevation, " ft"))}</strong>
        <span>${escapeHtml(t("airport.surface"))}</span><strong>${escapeHtml(formatPopupValue(runway.surface_code))}</strong>
        <span>${escapeHtml(t("airport.magneticBearing"))}</span><strong>${escapeHtml(formatPopupValue(runway.runway_magnetic_bearing, "°"))}</strong>
        <span>${escapeHtml(t("airport.trueBearing"))}</span><strong>${escapeHtml(formatPopupValue(runway.runway_true_bearing, "°"))}</strong>
        <span>${escapeHtml(t("airport.displacedThreshold"))}</span><strong>${escapeHtml(formatPopupValue(runway.displaced_threshold_distance, " ft"))}</strong>
        <span>TCH</span><strong>${escapeHtml(formatPopupValue(runway.threshold_crossing_height, " ft"))}</strong>
        <span>${escapeHtml(t("airport.gradient"))}</span><strong>${escapeHtml(formatPopupValue(runway.runway_gradient, "%"))}</strong>
        <span>ILS/GLS</span><strong>${escapeHtml(runway.llz_identifier || runway.llz_mls_gls_category || "—")}</strong>
      </div>
    </div>
  `).join("") : `<div class="nav-popup-empty">${escapeHtml(t("airport.noRunwayDetails"))}</div>`;
  return `
    <div class="nav-popup-section-title">${escapeHtml(t("airport.details"))}</div>
    ${metaRows}
    <div class="nav-popup-section-title nav-popup-section-title-spaced">${escapeHtml(t("airport.runwayCount", { count: runways.length }))}</div>
    <div class="nav-popup-runways">${runwayRows}</div>
  `;
}

/**
 * 功能：执行 `hydrateAirportPopupDetails` 对应的业务逻辑。
 * 输入：ident。
 * 输出：Promise，解析为函数处理结果。
 */
async function hydrateAirportPopupDetails(ident) {
  if (!ident) {
    return;
  }
  const normalizedIdent = ident.toUpperCase();
  const extra = map.getContainer().querySelector(".nav-popup-airport-extra");
  if (!extra || extra.dataset.airportIdent?.toUpperCase() !== normalizedIdent) {
    return;
  }
  const showLoading = extra.dataset.showLoading === "true";
  if (showLoading) {
    extra.classList.remove("hidden");
    extra.innerHTML = `
      <div class="nav-popup-section-title">${escapeHtml(t("airport.details"))}</div>
      <div class="nav-popup-loading">${escapeHtml(t("airport.detailsLoading"))}</div>
    `;
  }
  try {
    if (!state.airportPopupCache.has(normalizedIdent)) {
      const request = fetchJson(`/api/airport/${encodeURIComponent(normalizedIdent)}`).catch((error) => {
        state.airportPopupCache.delete(normalizedIdent);
        throw error;
      });
      state.airportPopupCache.set(normalizedIdent, request);
    }
    const payload = await state.airportPopupCache.get(normalizedIdent);
    if (!extra.isConnected || extra.dataset.airportIdent?.toUpperCase() !== normalizedIdent) {
      return;
    }
    extra.classList.remove("hidden");
    extra.innerHTML = airportPopupDetailsHtml(payload);
  } catch (error) {
    if (!extra.isConnected || extra.dataset.airportIdent?.toUpperCase() !== normalizedIdent) {
      return;
    }
    if (!showLoading) {
      extra.remove();
      return;
    }
    extra.innerHTML = `
      <div class="nav-popup-section-title">${escapeHtml(t("airport.details"))}</div>
      <div class="nav-popup-empty">${escapeHtml(t("airport.detailsUnavailable"))}</div>
    `;
  }
}

function latLngSnapshot(latlng) {
  return {
    lat: Number(latlng?.lat ?? latlng?.[0] ?? 0),
    lng: Number(latlng?.lng ?? latlng?.lon ?? latlng?.[1] ?? 0),
  };
}

function rememberActiveNavPopup(point, latlng) {
  state.activeNavPopup = {
    point: normalizePopupPoint({ ...point }, point.kind || "waypoint"),
    latlng: latLngSnapshot(latlng),
  };
}

function refreshActiveNavPopup() {
  const active = state.activeNavPopup;
  if (!active) {
    return;
  }
  state.refreshingNavPopup = true;
  try {
    showNavPointPopup(active.point, active.latlng);
  } finally {
    state.refreshingNavPopup = false;
  }
}

/**
 * 功能：显示 `showNavPointPopup` 对应的业务逻辑。
 * 输入：point、latlng。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function showNavPointPopup(point, latlng) {
  point = normalizePopupPoint(point, point.kind || "waypoint");
  const compact = isCompactPhoneMap();
  const coord = `${Number(point.lat).toFixed(5)}, ${Number(point.lon).toFixed(5)}`;
  const type = navPopupType(point);
  const routes = point.associated_routes || [];
  const title = point.ident || "POINT";
  const airwayFlow = point.kind === "airway"
    ? resolveAirwayFlow(
      point.airwayFrom ?? routes[0]?.from ?? "",
      point.airwayTo ?? routes[0]?.to ?? "",
      point.direction ?? null,
    )
    : null;
  const rawSubtitle = (airwayFlow && airwayFlow.from && airwayFlow.to)
    ? `${airwayFlow.from} ${airwayFlow.sep} ${airwayFlow.to}`
    : (point.name || point.label || "");
  const subtitle = rawSubtitle && rawSubtitle.toUpperCase() !== title.toUpperCase() ? rawSubtitle : "";
  const popupClass = ["nav-point-popup", point.kind === "airport" ? "airport-popup" : ""]
    .filter(Boolean)
    .join(" ");
  const popup = L.popup({
    className: popupClass,
    closeButton: true,
    closeOnClick: false,
    autoPan: true,
    keepInView: true,
    maxWidth: compact ? 180 : 346,
    autoPanPadding: compact ? [32, 34] : [96, 76],
    offset: compact ? [0, -4] : [0, -8],
  })
    .setLatLng(latlng)
    .setContent(`
      <div class="nav-popup-card">
        <div class="nav-popup-head">
          <div class="nav-popup-kicker">${escapeHtml(type)}</div>
          <div class="nav-popup-head-main">
            <span class="nav-popup-ident">${escapeHtml(title)}</span>
            ${subtitle ? `<span class="nav-popup-name">${escapeHtml(subtitle)}</span>` : ""}
          </div>
        </div>
        <div class="nav-popup-body">
          <div class="nav-popup-row"><span>${escapeHtml(t("popup.region"))}</span><strong>${escapeHtml(point.region || point.area_code || "—")}</strong></div>
          <div class="nav-popup-row"><span>${escapeHtml(t("popup.frequency"))}</span><strong>${point.frequency ? escapeHtml(String(point.frequency)) : "—"}</strong></div>
          <div class="nav-popup-row"><span>${escapeHtml(t("popup.coordinates"))}</span><strong>${escapeHtml(coord)}</strong></div>
          ${point.kind === "airway" ? `
            <div class="nav-popup-row"><span>${escapeHtml(t("popup.directionRestriction"))}</span><strong>${escapeHtml(airwayRestrictionText(point.direction ?? null, airwayFlow))}</strong></div>
            ${airwayFlow?.oneWay ? `<div class="nav-popup-direction-legend">${escapeHtml(tFallback("map.airwayDirectionLegend", {}, "地图航路实心箭头指向允许飞行方向", "Solid arrowheads on airways indicate permitted one-way flow"))}</div>` : ""}
          ` : ""}
          ${airportPopupExtraShell(point)}
          <div class="nav-popup-section">
            <div class="nav-popup-section-title">${escapeHtml(t("popup.associatedRoutes", { count: routes.length }))}</div>
            ${formatAssociatedRoutes(routes)}
          </div>
          ${formatAirportPopupActions(point)}
          ${formatRouteBuilderPopupActions(point)}
        </div>
      </div>
    `)
    .openOn(map);
  const baseAdjustPan = popup._adjustPan;
  if (typeof baseAdjustPan === "function") {
    popup._adjustPan = function guardedPopupAdjustPan(...args) {
      if ((state.suppressPopupAutoPanDepth || 0) > 0 || performance.now() < (state.suppressPopupAutoPanUntil || 0)) {
        return;
      }
      return baseAdjustPan.apply(this, args);
    };
  }
  guardPopupPropagation(popup);
  rememberActiveNavPopup(point, latlng);
  if (isAirportActionCandidate(point)) {
    hydrateAirportPopupDetails(point.ident || "");
  }
  return popup;
}

function guardPopupPropagation(popup) {
  const el = popup?.getElement?.();
  if (!el || el.dataset.navPopupPropagationBound === "true") {
    return;
  }
  el.dataset.navPopupPropagationBound = "true";
  L.DomEvent.disableClickPropagation(el);
  L.DomEvent.disableScrollPropagation(el);
}

/**
 * 功能：显示 `showAirwayPopup` 对应的业务逻辑。
 * 输入：airway、latlng。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function showAirwayPopup(airway, latlng) {
  const normalizedDirection = normalizeAirwayDirection(airway.direction);
  const flow = resolveAirwayFlow(airway.from, airway.to, normalizedDirection);
  showNavPointPopup({
    kind: "airway",
    ident: airway.name,
    name: `${flow.from} ${flow.sep} ${flow.to}`,
    lat: latlng.lat,
    lon: latlng.lng,
    region: airway.area_code || "",
    direction: normalizedDirection,
    airwayFrom: airway.from || "",
    airwayTo: airway.to || "",
    associated_routes: [{
      name: airway.name,
      from: airway.from,
      to: airway.to,
      direction: normalizedDirection,
      area_code: airway.area_code || "",
    }],
  }, latlng);
}

/**
 * 功能：显示 `showAirwayPopupFromEvent` 对应的业务逻辑。
 * 输入：airway、event。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function showAirwayPopupFromEvent(airway, event) {
  const normalizedOverlayAirway = normalizeOverlayAirwayDirection(airway);
  scheduleMapPopupAction(event, () => {
    toggleSelectedNavAirway(normalizedOverlayAirway.name);
    showAirwayPopup(normalizedOverlayAirway, event.latlng);
  });
}

function toggleSelectedNavAirway(name) {
  state.selectedNavAirway = state.selectedNavAirway === name ? null : name;
  navigation.select(state.selectedNavAirway);
}

function isTerminalWaypoint(point) {
  return point?.kind === "terminal_waypoint" || /^[A-Z]{2}\d{3}$/i.test(String(point?.ident || ""));
}

/**
 * 功能：执行 `classifyNavaidSymbol` 对应的业务逻辑。
 * 输入：navaid。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function classifyNavaidSymbol(navaid) {
  if (navaid.kind === "ndb") {
    return "ndb";
  }
  const cls = String(navaid.point_type || "").replace(/\s+/g, "").toUpperCase();
  const hasV = cls.includes("V");
  const hasD = cls.includes("D") || Boolean(navaid.has_dme);
  const hasT = cls.includes("T");
  const hasI = cls.includes("I") || cls.includes("L");
  if (hasI && !hasV) {
    return "localizer";
  }
  if (hasV && hasT) {
    return "vortac";
  }
  if (hasT) {
    return "tacan";
  }
  if (hasV && hasD) {
    return "vordme";
  }
  if (hasD && !hasV) {
    return "dme";
  }
  if (hasI && !hasV && !hasT) {
    return "localizer";
  }
  return "vor";
}

// All staging state belongs to one build. A newer viewport can supersede it
// at a frame boundary without ever having to put the old scene back.
class NavOverlaySupersededError extends Error {}

let navOverlayDrawChain = Promise.resolve();
let pendingOverlay = null;
let previousOverlay = null;

function invalidateNavLayout() {
  state.navOverlayDrawVersion++;
  state.navOverlayDrawBounds = null;
  if (pendingOverlay?.drawing) pendingOverlay = null;
  previousOverlay = null;
  scheduleNavOverlayRetry(20);
}

function clearNavigationScene() {
  state.navOverlayAbortController?.abort();
  state.navOverlayAbortController = null;
  state.navOverlayDrawVersion++;
  state.navOverlayDrawPayload = null;
  state.navOverlayDrawBounds = null;
  state.navOverlayLabelStats = null;
  state.navOverlayBuildMetrics = null;
  state.selectedNavAirway = null;
  pendingOverlay = null;
  previousOverlay = null;
  navigation.clear();
}

function assertNavOverlayDrawCurrent(drawVersion) {
  if (drawVersion !== state.navOverlayDrawVersion) throw new NavOverlaySupersededError();
}

async function buildNavOverlayChunked(count, budget, callback) {
  for (let index = 0; index < count; index++) {
    if (index % 32 === 0 && performance.now() >= budget.deadline) {
      await new Promise(resolve => window.requestAnimationFrame(resolve));
      assertNavOverlayDrawCurrent(budget.version);
      budget.deadline = performance.now() + budget.ms;
    }
    callback(index);
  }
}

function drawNavOverlay(payload, bounds, zoom) {
  const drawVersion = ++state.navOverlayDrawVersion;
  const queuedBuild = navOverlayDrawChain.catch(() => false).then(async () => {
    try {
      return await buildNavOverlay(payload, bounds, zoom, drawVersion);
    } catch (error) {
      if (error instanceof NavOverlaySupersededError) return false;
      throw error;
    }
  });
  navOverlayDrawChain = queuedBuild;
  return queuedBuild;
}

function publishNavOverlay(entry) {
  const { payload, fetchBounds, drawBounds, zoom, scene, stats, metrics } = entry;
  const current = navigation.scene;
  if (current && state.navOverlayDrawBounds && state.navOverlayDrawZoom !== zoom) {
    previousOverlay = {
      payload: state.navOverlayDrawPayload, fetchBounds: state.navOverlayFetchBounds,
      drawBounds: state.navOverlayDrawBounds, zoom: state.navOverlayDrawZoom,
      scene: current, stats: state.navOverlayLabelStats, metrics: state.navOverlayBuildMetrics,
    };
  }
  navigation.commit(scene);
  state.navOverlayPayload = payload;
  state.navOverlayDrawPayload = payload;
  state.navOverlayFetchBounds = fetchBounds;
  state.navOverlayDrawBounds = drawBounds;
  state.navOverlayZoom = zoom;
  state.navOverlayDrawZoom = zoom;
  state.navOverlayLabelStats = stats;
  state.navOverlayBuildMetrics = metrics;
}

async function buildNavOverlay(payload, fetchBounds, roundedZoom, drawVersion) {
  assertNavOverlayDrawCurrent(drawVersion);
  const start = performance.now();
  const ms = navigation.mode ? 5 : NAV_OVERLAY_FRAME_BUDGET_MS;
  const budget = { version: drawVersion, ms, deadline: start + ms };
  const phases = {};
  const runPhase = async (name, work) => {
    const t = performance.now();
    await work();
    phases[name] = performance.now() - t;
  };
  const zoom = map.getZoom();
  const density = state.mapOverlayDensity;
  const overviewBadges = payload.packed && density > 0 && isMapOverlayVisible('route');
  // A packed response may span several copies of the globe. Keep the data
  // for future pans, but only build the labelled scene near this camera.
  const buffered = overviewBadges ? currentMapBounds(0, 0.55) : null;
  const viewBounds = buffered && boundsContainBounds(fetchBounds, buffered) ? buffered : fetchBounds;
  const worldOffsets = worldCopyOffsetsForBounds(viewBounds, 1);
  const { airports = [], navaids = [], waypoints = [], runways = [], ils = [] } = payload;
  const vector = isVectorBaseMap();
  const layout = roundedZoom >= 6 || overviewBadges ? createNavLabelCollisionLayout(viewBounds, zoom) : null;
  const dark = isTelemetryDarkMap();
  const sprites = layout ? navigation.prepareSprites(layout.compact, layout.airwayHeight, dark) : null;
  const airways = new AirwayLines(payload, zoom, viewBounds, density);
  // Use this scene's final label objects for dart clearance. A retained
  // segment can appear in several viewports; it doesn't own their badges.
  const badges = [];
  airways.setBadges(badges);
  const scene = { vector, dark, density, airways, sprites, labels: [], symbols: [], runways: [], ils: [] };
  // A wider query changes the database's per-region point selection and
  // airway repeat phase. A pan must not evict a fix under the user's finger.
  // Retain the overlapping on-screen items only, never the old scene itself.
  const prior = layout && state.navOverlayDrawBounds && state.navOverlayDrawZoom === roundedZoom
    && navigation.scene?.sprites === sprites && Math.abs(state.navOverlayLabelStats.zoom - zoom) < 0.001
    ? navigation.scene : null;
  const retainedPoints = new Set();
  const retainedLabels = new Set();
  const preferredBadges = new Map();
  const pointKey = (type, point, lng) => `${type}:${point.ident}:${point.lat}:${lng}`;
  const labelKey = (type, text, lat, lng) => `${type}:${text}:${lat}:${lng}`;
  const counts = { airways: 0, airwayLabels: 0, main: 0, mainLabels: 0, terminal: 0, terminalLabels: 0, points: 0, pointLabels: 0 };
  const stations = new Map();
  await runPhase('indexes', async () => {
    for (const item of navaids) {
      const ident = String(item.ident || '').toUpperCase();
      if (!stations.has(ident)) stations.set(ident, []);
      stations.get(ident).push(item);
    }
  });

  const visibleLabels = [];
  const fringe = [];
  const placements = [];
  function placeLabel(item, refine = false) {
    const { type, text, group } = item;
    const category = type === 'vor' || type === 'ndb' ? 'navaid' : type;
    // The reserved route corridor already excludes ink over the plan.
    // Its name can also occur on a different, visible section.
    if (!item.airway && layout.routeIdentifiers.has(text.trim().toUpperCase())) {
      layout.rejected++;
      return;
    }
    item.sprite = sprites.label(group === 'terminalWaypoints' ? 'terminal' : type, text);
    const entry = placeNavLabel(layout, item);
    if (!entry) {
      layout.rejected++;
      return;
    }
    if (refine) placements.push(entry);
    else finishNavLabel(layout, item);
    layout.counts[category]++;
    layout.accepted++;
    // Populate large-display pages within the cancellable build budget,
    // not all at once in the synchronous scene swap.
    if (sprites.canvasInk?.cache && item.screen.x >= -192 && item.screen.y >= -192
        && item.screen.x <= layout.width + 192 && item.screen.y <= layout.height + 192) {
      item.active = type === 'airway' && text === navigation.selected;
      sprites.canvasInk.prepare(item);
    }
    scene.labels.push(item);
    if (group === 'route') {
      badges.push(item);
      counts.airwayLabels++;
    } else if (group === 'terminalWaypoints') counts.terminalLabels++;
    else if (group === 'otherWaypoints') counts.pointLabels++;
    else counts.mainLabels++;
  }

  function label(lat, lng, text, type, group, point, symbolType, preferred) {
    if (!text || !layout) return;
    if (prior && retainedLabels.has(labelKey(type, text, lat, lng))) return;
    const latlng = L.latLng(lat, lng);
    queueLabel({ type, text: String(text), group, point, symbolType, preferred, latlng, world: map.project(latlng, 0) });
  }

  function queueLabel(item) {
    const { world, symbolType } = item;
    const x = Math.round(world.x * layout.scale) - layout.origin.x;
    const y = Math.round(world.y * layout.scale) - layout.origin.y;
    item.screen = { x, y };
    item.rank = chartLabelRank(item);
    // Leave room for both the symbol halo and the 1px text collision pad.
    // Otherwise even an isolated fix penalizes its own left/right anchors.
    item.clearance = symbolType ? sprites.symbol(symbolType).width / 2 + 2 : 3;
    // Reserve all symbols before choosing text anchors. Labels in the
    // look-ahead buffer never displace a visible label.
    if (x < 0 || y < 0 || x >= layout.width || y >= layout.height) fringe.push(item);
    else visibleLabels.push(item);
  }

  if (prior) {
    const overlap = currentMapBounds(0, 0.06);
    const inside = ({ lat, lng }) => lat >= overlap.south && lat <= overlap.north
      && lng >= overlap.west && lng <= overlap.east && lat >= viewBounds.south && lat <= viewBounds.north
      && lng >= viewBounds.west && lng <= viewBounds.east;
    await runPhase('overlap', async () => {
      await buildNavOverlayChunked(prior.symbols.length, budget, i => {
        const item = prior.symbols[i];
        if (!inside(item.latlng)) return;
        const { type, group, point, latlng, world, radius } = item;
        retainedPoints.add(pointKey(type, point, latlng.lng));
        reserveChartPoint(layout, type, point, world, true);
        scene.symbols.push({ type, group, point, latlng, world, radius });
        if (group === 'terminalWaypoints') counts.terminal++;
        else if (group === 'otherWaypoints') counts.points++;
        else counts.main++;
      });
      await buildNavOverlayChunked(prior.labels.length, budget, i => {
        const { type, text, group, point, airway, latlng, nominal, symbolType, placement } = prior.labels[i];
        if (!inside(latlng)) return;
        if (airway) {
          preferredBadges.set(labelKey(type, text, nominal.lat, nominal.lng), placement);
          return;
        }
        label(latlng.lat, latlng.lng, text, type, group, point, symbolType, placement);
        retainedLabels.add(labelKey(type, text, latlng.lat, latlng.lng));
      });
    });
  }

  function addAirwayLabel(airway, world, delta, length, margin) {
    const nominal = map.unproject(world, 0);
    const preferred = preferredBadges.size ? preferredBadges.get(labelKey('airway', airway.name, nominal.lat, nominal.lng)) : undefined;
    // Collision alternatives may slide along the line, never past a fix.
    const limit = layout.scale * Math.min(2 * margin, 160 / length);
    queueLabel({
      type: 'airway', text: airway.name, group: 'route', airway, preferred,
      nominal, latlng: nominal, world, segmentX: delta.x * limit, segmentY: delta.y * limit,
    });
  }
  const offerBadge = layout && isMapOverlayVisible('route') ? addAirwayLabel : null;
  await runPhase('airways', () => buildNavOverlayChunked(airways.length, budget, i => airways.add(i, offerBadge)));
  counts.airways = airways.indices.length;

  await runPhase('runways_ils', async () => {
    const approachCount = roundedZoom >= NAV_ILS_MIN_ZOOM ? ils.length : 0;
    await buildNavOverlayChunked(runways.length + approachCount, budget, index => {
      const runway = index < runways.length;
      const item = runway ? runways[index] : ils[index - runways.length];
      for (const offset of worldOffsets) {
        const path = pathLatLngsForWorld(item.path, offset);
        if (path.length < 2 || !latLngPathIntersectsBounds(path, viewBounds)) continue;
        const line = path.map(ll => map.project(ll, 0));
        // 平滑过渡 z9→z10 短跑道过滤阈值，消除 roundedZoom === 9 边界的突变。
        if (runway && roundedZoom <= NAV_TERMINAL_DETAIL_MIN_ZOOM + 1) {
          const minRunwayPx = Math.max(4.5, 7 - Math.max(0, zoom - NAV_TERMINAL_DETAIL_MIN_ZOOM) * 2);
          if (line[0].distanceTo(line[1]) * layout.scale < minRunwayPx) continue;
        }
        const lines = runway ? scene.runways : scene.ils;
        lines.push(line);
        counts.main++;
        if (roundedZoom < (runway ? NAV_RUNWAY_LABEL_MIN_ZOOM : NAV_ILS_LABEL_MIN_ZOOM)) continue;
        if (runway) {
          label(path[0][0], path[0][1], (item.ident || '').replace(/^RW/, ''), 'runway');
        } else {
          label(item.lat, Number(item.lon) + offset, item.ident || 'ILS', 'ils');
        }
      }
    });
  });

  function addPoint(item, type, category, group) {
    if (group && !isMapOverlayVisible(group)) return;
    if (item.lat < viewBounds.south || item.lat > viewBounds.north) return;
    for (const offset of worldOffsets) {
      const lng = Number(item.lon) + offset;
      if (lng < viewBounds.west || lng > viewBounds.east) continue;
      if (prior && retainedPoints.has(pointKey(type, item, lng))) continue;
      const point = navPointWorldCopy(item, offset);
      if (type === 'airport') point.kind = 'airport';
      const latlng = L.latLng(point.lat, lng);
      const world = map.project(latlng, 0);
      if (!reserveChartPoint(layout, type, point, world)) continue;
      const radius = type === 'airport' ? 14 : 12;
      scene.symbols.push({ type, group, point, latlng, world, radius });
      if (group === 'terminalWaypoints') counts.terminal++;
      else if (group === 'otherWaypoints') counts.points++;
      else counts.main++;
      if (roundedZoom >= 7) label(point.lat, lng, point.ident, category, group, point, type);
    }
  }
  await runPhase('airports', () => buildNavOverlayChunked(airports.length, budget, i => {
    addPoint(airports[i], 'airport', 'airport');
  }));
  if (roundedZoom >= 6) {
    await runPhase('navaids', () => buildNavOverlayChunked(navaids.length, budget, i => {
      const item = navaids[i];
      const type = classifyNavaidSymbol(item);
      if (type !== 'localizer') addPoint(item, type, item.kind === 'ndb' ? 'ndb' : 'vor', 'otherWaypoints');
    }));
  }
  if (roundedZoom >= 8) {
    await runPhase('runway_clearance', () => buildNavOverlayChunked(scene.runways.length, budget, i => {
      reserveRunway(layout, scene.runways[i]);
    }));
    await runPhase('waypoints_labels', () => buildNavOverlayChunked(waypoints.length, budget, i => {
      const point = waypoints[i];
      // The same identifier can refer to a distinct fix in another region.
      const matches = stations.get(String(point.ident || '').toUpperCase());
      if (matches?.some(station => Math.abs(station.lat - point.lat) < 1e-5 && Math.abs(station.lon - point.lon) < 1e-5)) return;
      const terminal = isTerminalWaypoint(point);
      if (terminal && roundedZoom < NAV_TERMINAL_DETAIL_MIN_ZOOM) return;
      addPoint(point, terminal ? 'small-waypoint' : 'waypoint', 'waypoint', terminal ? 'terminalWaypoints' : 'otherWaypoints');
    }));
  }
  await runPhase('obstacles', () => buildNavOverlayChunked(scene.symbols.length, budget, i => {
    const { type, world } = scene.symbols[i];
    const radius = sprites.symbol(type).width / 2 + 0.75;
    const x = Math.round(world.x * layout.scale) - layout.origin.x;
    const y = Math.round(world.y * layout.scale) - layout.origin.y;
    layout.index.reserve({ left: x - radius, right: x + radius, top: y - radius, bottom: y + radius }, 'symbol');
  }));
  await runPhase('placement', async () => {
    visibleLabels.sort((a, b) => a.rank - b.rank || Number(b.preferred != null) - Number(a.preferred != null));
    await buildNavOverlayChunked(visibleLabels.length, budget, i => placeLabel(visibleLabels[i], sprites.nativeText));
    await buildNavOverlayChunked(placements.length, budget, i => finishNavLabel(layout, scene.labels[i], placements[i]));
  });
  const stats = { accepted: layout?.accepted || 0, rejected: layout?.rejected || 0, buffered: 0, counts: { ...layout?.counts }, zoom };
  const metrics = { generation: drawVersion, density, cancelled: false, frameBudgetMs: budget.ms, phases, counts };
  await runPhase('swap', () => {
    assertNavOverlayDrawCurrent(drawVersion);
    const visible = currentMapBounds();
    const currentZoom = map.getZoom();
    const zoomStillValid = Math.round(currentZoom) === roundedZoom
      || (navigation.mode === 'zoom' && Math.abs(currentZoom - roundedZoom) < 1.3);
    if (!zoomStillValid || !boundsContainBounds(viewBounds, visible)
        || !boundsContainBounds(fetchBounds, visible)) {
      scheduleNavOverlayRetry(32);
      throw new NavOverlaySupersededError();
    }
    publishNavOverlay({ payload, fetchBounds, drawBounds: viewBounds, zoom: roundedZoom, scene, stats, metrics });
  });
  metrics.totalMs = performance.now() - start;
  if (fringe.length && layout) {
    // Only repaint linework if the deferred labels add new dart obstacles.
    window.requestAnimationFrame(async () => {
      try {
        assertNavOverlayDrawCurrent(drawVersion);
        if (navigation.scene !== scene) return;
        const fringeStart = performance.now();
        const fringeBudget = { version: drawVersion, ms: 4, deadline: fringeStart + 4 };
        const beforeCount = scene.labels.length;
        const beforeBadges = badges.length;
        fringe.sort((a, b) => a.rank - b.rank);
        await buildNavOverlayChunked(fringe.length, fringeBudget, i => placeLabel(fringe[i]));
        assertNavOverlayDrawCurrent(drawVersion);
        if (navigation.scene !== scene) return;
        stats.buffered = scene.labels.length - beforeCount;
        phases.fringe = performance.now() - fringeStart;
        metrics.totalMs = performance.now() - start;
        if (scene.labels.length > beforeCount && navigation.frame) {
          if (badges.length > beforeBadges && airways.directed.length) navigation.paintGeometry(navigation.frame);
          navigation.paintItems?.(navigation.labels, scene.labels, navigation.frame);
          navigation.focusItem?.(0);
        }
      } catch (error) {
        if (!(error instanceof NavOverlaySupersededError)) {
          console.warn('Nav overlay fringe build failed', error);
        }
      }
    });
  }
  return true;
}

function scheduleNavOverlayRetry(delayMs = 650) {
  clearTimeout(state.navOverlayRetryTimer);
  state.navOverlayRetryTimer = setTimeout(() => {
    state.navOverlayRetryTimer = 0;
    refreshNavOverlay().catch(error => console.warn('Nav overlay retry failed', error));
  }, delayMs);
}

// Project the buffer in screen pixels, not degrees. A degree of latitude at
// high latitudes is a very different lead distance from one at the equator.
function movingOverlayBounds({ dx, dy, level }, lookAhead) {
  const size = map.getSize();
  // On a zoom reversal, size the fetch for the wider end of this detail
  // level. A request sized for the current fractional frame can already be
  // too narrow by the time it reaches the screen.
  const zoom = map.getZoom();
  const scale = level != null && zoom > level ? map.getZoomScale(zoom, level) : 1;
  const pad = (lookAhead ? 0.87 : 0.66) * scale - 0.5;
  const lead = 0.1;
  const west = size.x * (-pad + lead * dx);
  const north = size.y * (-pad + lead * dy);
  const topLeft = map.containerPointToLatLng([west, north]);
  const bottomRight = map.containerPointToLatLng([west + size.x * (1 + pad * 2), north + size.y * (1 + pad * 2)]);
  return { south: bottomRight.lat, west: topLeft.lng, north: topLeft.lat, east: bottomRight.lng };
}

async function refreshNavOverlay(motion = null) {
  clearTimeout(state.navOverlayRetryTimer);
  state.navOverlayRetryTimer = 0;
  if (state.simulatorDebugHideNavOverlay) {
    clearNavigationScene();
    return;
  }
  if (state.activeRouteAbortController || (!motion && navigation.mode === 'zoom')) return;
  const zoom = motion?.level ?? Math.round(map.getZoom());
  const visible = currentMapBounds();
  const covers = (candidateZoom, bounds) => zoom === candidateZoom && boundsContainBounds(bounds, visible);
  if (pendingOverlay && covers(pendingOverlay.zoom, pendingOverlay.bounds)) return pendingOverlay.promise;
  const desired = motion ? movingOverlayBounds(motion, false) : visible;
  if (pendingOverlay) {
    state.navOverlayAbortController?.abort();
    state.navOverlayDrawVersion++;
    pendingOverlay = null;
  }
  const reusePacked = zoom < 6 && state.navOverlayPayload?.packed;
  if (reusePacked && state.mapOverlayDensity <= 0 && state.navOverlayDrawZoom < 6
      && boundsContainBounds(state.navOverlayDrawBounds, desired)) {
    // Identical geometry and click data at every level below z6.
    if (zoom === Math.round(map.getZoom())) state.navOverlayZoom = state.navOverlayDrawZoom = zoom;
    return;
  }
  const reused = state.navOverlayPayload && (zoom === state.navOverlayZoom || reusePacked)
    && boundsContainBounds(state.navOverlayFetchBounds, desired);
  if (reused && covers(state.navOverlayDrawZoom, state.navOverlayDrawBounds)
      && (motion || Math.abs(state.navOverlayLabelStats.zoom - map.getZoom()) < 0.01)) return;
  if (previousOverlay && zoom === Math.round(map.getZoom()) && covers(previousOverlay.zoom, previousOverlay.fetchBounds)
      && covers(previousOverlay.zoom, previousOverlay.drawBounds) && Math.abs(previousOverlay.stats.zoom - map.getZoom()) < 0.01) {
    publishNavOverlay(previousOverlay);
    return;
  }
  const version = ++state.navOverlayVersion;
  let bounds = state.navOverlayFetchBounds;
  if (!reused) {
    // The first drag starts before directional prefetch is possible. On a
    // wide terminal chart allow for both the query and several build frames.
    const size = map.getSize();
    // At lower zooms a wider query can displace visible results under
    // the regional database cap; keep the original coverage there.
    const largeChart = zoom >= NAV_TERMINAL_DETAIL_MIN_ZOOM && size.x * size.y > 1_000_000;
    bounds = motion ? movingOverlayBounds(motion, true) : currentMapBounds(0, largeChart ? 0.23 : 0.16);
    // Below z6 the dataset is just one uncapped line network. A single
    // background load can serve a long drag, reversal and wrapped worlds.
    if (zoom < 6 && (motion || bounds.east - bounds.west >= 360)) {
      const degreesPerPx = 360 / (256 * Math.pow(2, Math.max(0, map.getZoom())));
      const viewportSpanDeg = Math.max(360, map.getSize().x * degreesPerPx);
      const wrap = Math.min(720, Math.max(360, Math.ceil((180 + viewportSpanDeg) / 180) * 180));
      bounds = { south: -90, north: 90, west: Math.min(-wrap, bounds.west), east: Math.max(wrap, bounds.east) };
    }
  }
  const controller = new AbortController();
  state.navOverlayAbortController = controller;
  const wholeWorld = zoom < 6 && bounds.east - bounds.west >= 360;
  const params = new URLSearchParams({
    south: bounds.south.toFixed(4), west: wholeWorld ? '-180' : bounds.west.toFixed(4),
    north: bounds.north.toFixed(4), east: wholeWorld ? '180' : bounds.east.toFixed(4), zoom: String(zoom),
    ...(zoom < 6 ? { airways: 'packed-v1' } : {}), generation: String(version),
  });
  const request = { zoom, bounds };
  pendingOverlay = request;
  const load = async () => {
    try {
      const payload = reused ? state.navOverlayPayload : await fetchJson(`/api/nav-overlay?${params}`, {
        signal: controller.signal,
        superseded: () => version !== state.navOverlayVersion,
      });
      if (pendingOverlay !== request || version !== state.navOverlayVersion) return;
      if (payload.cancelled || (!reused && Number(payload.generation ?? version) !== version)) {
        scheduleNavOverlayRetry();
        return;
      }
      const currentZoom = map.getZoom();
      const zoomStillValid = zoom === Math.round(currentZoom)
        || (navigation.mode === 'zoom' && Math.abs(currentZoom - zoom) < 1.3);
      if (!zoomStillValid || !boundsContainBounds(bounds, currentMapBounds())) {
        scheduleNavOverlayRetry(32);
        return;
      }
      request.drawing = true;
      await drawNavOverlay(payload, bounds, zoom);
      // moveend can join a build that is still using a fractional preview
      // scale. Recheck collisions at the final scale without refetching.
      if (pendingOverlay === request && !navigation.mode && (zoom >= 6 || state.mapOverlayDensity > 0)
          && Math.abs(state.navOverlayLabelStats?.zoom - map.getZoom()) >= 0.01) {
        scheduleNavOverlayRetry(0);
      }
    } catch (error) {
      if (error.name === 'AbortError' || version !== state.navOverlayVersion) return;
      console.warn('Nav overlay failed', error);
      scheduleNavOverlayRetry();
    } finally {
      if (pendingOverlay === request) pendingOverlay = null;
      if (state.navOverlayAbortController === controller) state.navOverlayAbortController = null;
    }
  };
  request.promise = load();
  return request.promise;
}

const refreshNavOverlayDebounced = debounce(() => refreshNavOverlay(), NAV_OVERLAY_REFRESH_DELAY_MS);
let lastPanCenter;
let lastRouteLayout;
let lastOverlayCheck = 0;
let zoomRefreshTimer;
let zoomRefreshAnchor;
let lastGestureZoom;

function updateMovingViewport() {
  const zoom = map.getZoom();
  const zoomingOut = zoom < lastGestureZoom;
  lastGestureZoom = zoom;
  const center = map.project(map.getCenter(), zoom);
  if ((state.routeLabelCandidates.length || state.procedureOverview) && (!lastRouteLayout
      || Math.abs(lastRouteLayout.zoom - zoom) >= 0.15
      || lastRouteLayout.center.distanceTo(center) >= ROUTE_LABEL_VIEWPORT_PADDING_PX * 0.7)) {
    lastRouteLayout = { center, zoom };
    if (!state.routeLabelRenderFrame) scheduleRouteLabelRender();
  }
  let level = Math.round(zoom);
  if (navigation.mode === 'zoom') {
    // A short wheel burst shouldn't queue each intermediate detail level.
    // A sustained pinch, including two fingers held still, must converge.
    if (zoomRefreshAnchor == null || Math.abs(zoomRefreshAnchor - zoom) > 0.14) {
      zoomRefreshAnchor = zoom;
      clearTimeout(zoomRefreshTimer);
      zoomRefreshTimer = setTimeout(() => {
        if (navigation.mode === 'zoom') refreshNavOverlay({ dx: 0, dy: 0 });
      }, 230);
    }
    // Reversing a zoom should keep the wider scene. Start preparing new
    // detail early for longer gestures, or when approaching an exposed edge.
    if (zoomingOut && map.dragging.moving() && zoom - Math.floor(zoom) < 0.76) level = Math.floor(zoom);
    if (level > state.navOverlayDrawZoom && zoom - state.navOverlayDrawZoom < 1.3) {
      if (!map.dragging.moving()) return;
      level = state.navOverlayDrawZoom;
    }
    if (level === state.navOverlayDrawZoom && !map.dragging.moving()
        && boundsContainBounds(state.navOverlayDrawBounds, currentMapBounds(0, 0.065))) return;
  }
  const now = performance.now();
  if (navigation.mode !== 'zoom' && now - lastOverlayCheck < 45) return;
  lastOverlayCheck = now;
  const delta = lastPanCenter ? center.subtract(map.project(lastPanCenter, zoom)) : L.point(0, 0);
  lastPanCenter = map.getCenter();
  const distance = Math.max(1, Math.abs(delta.x), Math.abs(delta.y));
  const dx = delta.x / distance;
  const dy = delta.y / distance;
  const motion = { dx, dy, level: (zoomingOut || level !== Math.round(zoom)) ? level : undefined };
  if (level !== state.navOverlayDrawZoom
      || !boundsContainBounds(state.navOverlayDrawBounds, movingOverlayBounds(motion, false))) {
    refreshNavOverlay(motion);
  }
}

let mapZoomInteractionGeneration = 0;
const clearZoomingClassDebounced = debounce((generation) => {
  if (generation !== mapZoomInteractionGeneration) {
    return;
  }
  map.getContainer().classList.remove("is-smooth-zooming");
}, MAP_ZOOM.wheelIdleDelay);
const armRecentMapGesture = () => {
  state.recentMapGestureUntil = performance.now() + 1200;
};
map.getContainer().addEventListener("pointerdown", armRecentMapGesture, { passive: true });
map.getContainer().addEventListener("touchstart", armRecentMapGesture, { passive: true });
map.getContainer().addEventListener("wheel", () => {
  armRecentMapGesture();
  markRouteViewportIntent("manual");
}, { passive: true });
map.getContainer().addEventListener("dblclick", () => markRouteViewportIntent("manual"), { passive: true });

function finishNavigationIfIdle() {
  if (!map.dragging.moving() && !map._animatingZoom) {
    clearTimeout(zoomRefreshTimer);
    zoomRefreshTimer = 0;
    zoomRefreshAnchor = null;
    navigation.finish();
    map.getContainer().classList.remove("is-smooth-zooming");
    routeHitRenderer._postponeUpdatePaths = false;
    if (routeHitRenderer._map) {
      routeHitRenderer._update?.();
    }
  }
}

map.on("zoomstart", (event) => {
  mapZoomInteractionGeneration += 1;
  if (
    performance.now() >= state.programmaticMapViewUntil
    && (event?.originalEvent || performance.now() < state.recentMapGestureUntil)
  ) {
    markRouteViewportIntent("manual");
  }
  navigation.mode = "zoom";
  routeHitRenderer._postponeUpdatePaths = true;
  lastGestureZoom = map.getZoom();
  lastPanCenter = map.getCenter();
  map.getContainer().classList.add("is-smooth-zooming");
});
map.on("zoomend", () => {
  clearTimeout(zoomRefreshTimer);
  zoomRefreshTimer = 0;
  zoomRefreshAnchor = null;
  navigation.finish();
  clearZoomingClassDebounced(mapZoomInteractionGeneration);
  if (map.dragging.moving() || map._panAnim?._inProgress) {
    navigation.mode = "pan";
    routeHitRenderer._postponeUpdatePaths = true;
    lastPanCenter = map.getCenter();
  } else {
    routeHitRenderer._postponeUpdatePaths = false;
    if (routeHitRenderer._map) {
      routeHitRenderer._update?.();
    }
  }
});
map.on("movestart", () => {
  routeHitRenderer._postponeUpdatePaths = true;
  map.getContainer().classList.add("is-map-moving");
});
map.on("dragstart", () => {
  markRouteViewportIntent("manual");
  if (state.telemetryMode !== "off" && state.telemetryFollow) {
    state.telemetryFollow = false;
    updateTelemetryUi();
  }
  navigation.mode = "pan";
  routeHitRenderer._postponeUpdatePaths = true;
  lastPanCenter = map.getCenter();
  lastOverlayCheck = 0;
});
map.on("move", event => {
  if (navigation.mode === "pan" || event.pinch) updateMovingViewport();
  syncVectorMap();
});
map.on("moveend", () => {
  lastRouteLayout = null;
  map.getContainer().classList.remove("is-map-moving");
  finishNavigationIfIdle();
  syncVectorMap();
});
map.on("viewprereset", () => {
  finishNavigationIfIdle();
});
map.on("viewreset", () => {
  syncVectorMap();
});
map.on("resize", () => {
  if (state.routeViewportIntent === "auto") state.routeAutoFitResizeEventSize = [map.getSize().x, map.getSize().y];
  updateMapHeightBand(map.getContainer());
  invalidateRouteLabelMetrics();
  refreshNavOverlayDebounced();
  scheduleVectorMapResizeSync();
  invalidateNavLayout();
  if (!state.suppressRouteAutoFitOnResize && !shouldDeferVectorMapResizeSync()) {
    scheduleRouteAutoFitAfterLayout(140);
  }
});
map.on("moveend zoomend", refreshNavOverlayDebounced);
map.on("moveend zoomend", scheduleRouteLabelRender);
map.on("popupopen", (event) => {
  guardPopupPropagation(event?.popup);
});
map.on("popupclose", () => {
  if (!state.refreshingNavPopup) {
    state.activeNavPopup = null;
  }
});
map.on("click", (event) => {
  if (isHandledMapClick(event)) {
    return;
  }
  const hit = navigation.pick(event.containerPoint);
  if (hit?.point) {
    scheduleMapPopupAction(event, () => showNavPointPopup(normalizeOverlayPointDirections(hit.point), hit.label?.latlng || event.latlng));
    return;
  }
  if (hit?.airway) {
    showAirwayPopupFromEvent(hit.airway, { ...event, latlng: hit.label?.latlng || event.latlng });
    return;
  }
  map.closePopup();
  if (state.selectedNavAirway) {
    navigation.select(null);
    state.selectedNavAirway = null;
  }
});

/**
 * 功能：执行 `handleNavPopupRouteButtonClick` 对应的业务逻辑。
 * 输入：event。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function handleNavPopupRouteButtonClick(event) {
  const button = event.target instanceof Element ? event.target.closest(".nav-popup-route-button") : null;
  if (!button) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation?.();
  const airwayName = button.dataset.airwayName;
  if (airwayName) {
    toggleSelectedNavAirway(airwayName);
  }
}

/**
 * 功能：执行 `handleAirportPopupActionClick` 对应的业务逻辑。
 * 输入：event。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function handleAirportPopupActionClick(event) {
  const button = event.target instanceof Element ? event.target.closest(".nav-popup-action") : null;
  if (!button) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation?.();
  const routeAction = button.dataset.routePointAction;
  const routeIdent = String(button.dataset.routePointIdent || "").trim().toUpperCase();
  if (routeAction && routeIdent) {
    handleRouteBuilderPopupAction(routeAction, routeIdent);
    map.closePopup();
    return;
  }
  const ident = button.dataset.airportIdent;
  const slot = button.dataset.airportAction;
  if (!ident || !AIRPORT_SLOTS.includes(slot)) {
    return;
  }
  const input = elements[`${slot}Input`];
  if (input) {
    input.value = ident;
  }
  loadAirportIntoPanel(ident, slot).catch((error) => {
    setErrorStatus(error);
  });
  map.closePopup();
}

document.addEventListener("click", handleNavPopupRouteButtonClick, true);
document.addEventListener("click", handleAirportPopupActionClick, true);

/**
 * 功能：按顺序游标匹配航段对应的航点子序列，防止重名航点错配。
 * 输入：points、leg、fromIndex。
 * 输出：{ points, nextIndex }。
 */
function matchLegPoints(points, leg, fromIndex = 0) {
  const safeFrom = Math.max(0, Math.min(points.length, fromIndex));
  const startIndex = points.findIndex((point, index) => index >= safeFrom && point.ident === leg.entry);
  if (startIndex === -1) {
    return { points: [], nextIndex: safeFrom };
  }
  let endIndex = points.findIndex((point, index) => index > startIndex && point.ident === leg.exit);
  if (endIndex === -1 && points[startIndex]?.ident === leg.exit) {
    endIndex = startIndex;
  }
  if (endIndex === -1) {
    return { points: [], nextIndex: safeFrom };
  }
  return {
    points: points.slice(startIndex, endIndex + 1),
    nextIndex: endIndex,
  };
}

/**
 * 功能：计算 `pointsForLeg` 对应的业务逻辑。
 * 输入：points、leg、fromIndex。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function pointsForLeg(points, leg, fromIndex = 0) {
  return matchLegPoints(points, leg, fromIndex).points;
}

/**
 * 功能：执行 `airwayKeyForLeg` 对应的业务逻辑。
 * 输入：leg。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function airwayKeyForLeg(leg) {
  return `${leg.type}:${leg.name || "DCT"}:${leg.entry}:${leg.exit}`;
}

/**
 * 功能：处理 `routeDetailForLeg` 对应的业务逻辑。
 * 输入：leg。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function routeDetailForLeg(leg) {
  const rawDirection = leg?.direction ?? leg?.direction_restriction ?? null;
  const direction = leg?.type === "airway" ? normalizeAirwayDirection(rawDirection) : null;
  return {
    name: leg.type === "airway" ? leg.name : "DCT",
    from: leg.entry,
    to: leg.exit,
    direction,
    area_code: leg?.area_code || "",
    fromRouteLeg: true,
  };
}

/**
 * 功能：构建 `buildRoutePointAssociations` 对应的业务逻辑。
 * 输入：points、legs。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function buildRoutePointAssociations(points, legs) {
  const associations = new Map();
  const addAssociation = (ident, detail) => {
    if (!ident) {
      return;
    }
    const key = String(ident);
    const list = associations.get(key) || [];
    const existingIdx = list.findIndex((item) => item.name === detail.name && item.from === detail.from && item.to === detail.to);
    if (existingIdx < 0) {
      list.push(detail);
    } else if (!normalizeAirwayDirection(list[existingIdx].direction) && normalizeAirwayDirection(detail.direction)) {
      list[existingIdx] = detail;
    }
    associations.set(key, list);
  };

  let cursor = 0;
  legs
    .filter((leg) => ["airway", "direct"].includes(leg.type))
    .forEach((leg) => {
      const detail = routeDetailForLeg(leg);
      const matched = matchLegPoints(points, leg, cursor);
      cursor = matched.nextIndex;
      const legPoints = matched.points;
      if (legPoints.length) {
        legPoints.forEach((point) => addAssociation(point.ident, detail));
        return;
      }
      addAssociation(leg.entry, detail);
      addAssociation(leg.exit, detail);
    });
  return associations;
}

/**
 * 功能：显示 `showRouteLegPopup` 对应的业务逻辑。
 * 输入：leg、latlng。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function showRouteLegPopup(leg, latlng) {
  if (leg.type === "airway") {
    showAirwayPopup({
      name: leg.name,
      from: leg.entry,
      to: leg.exit,
      direction: normalizeAirwayDirection(leg?.direction ?? leg?.direction_restriction ?? null),
      area_code: leg?.area_code || "",
    }, latlng);
    return;
  }
  showNavPointPopup({
    kind: "direct",
    ident: "DCT",
    name: `${leg.entry} → ${leg.exit}`,
    lat: latlng.lat,
    lon: normalizeLongitude(latlng.lng),
    associated_routes: [routeDetailForLeg(leg)],
  }, latlng);
}

function mergeAssociatedRoutes(existingRoutes = [], routeAssociations = []) {
  const merged = [];
  const findMatchIndex = (target) => {
    const tName = String(target?.name || "").trim().toUpperCase();
    const tFrom = String(target?.from || "").trim().toUpperCase();
    const tTo = String(target?.to || "").trim().toUpperCase();
    return merged.findIndex((item) => {
      const iName = String(item?.name || "").trim().toUpperCase();
      const iFrom = String(item?.from || "").trim().toUpperCase();
      const iTo = String(item?.to || "").trim().toUpperCase();
      if (iName !== tName) return false;
      return (iFrom === tFrom && iTo === tTo) || (iFrom === tTo && iTo === tFrom);
    });
  };
  const pushOrUpgrade = (rawEntry, { isOverlay = false } = {}) => {
    if (!rawEntry || !rawEntry.name) return;
    const normalizedDir = normalizeAirwayDirection(rawEntry.direction, { emptyIsUnrestricted: isOverlay });
    const entry = {
      ...rawEntry,
      direction: normalizedDir,
      area_code: rawEntry.area_code || "",
    };
    const matchIdx = findMatchIndex(entry);
    if (matchIdx < 0) {
      merged.push(entry);
      return;
    }
    const existing = merged[matchIdx];
    const existingHasDir = normalizeAirwayDirection(existing.direction) !== null;
    const incomingHasDir = normalizedDir !== null;
    if (!existingHasDir && incomingHasDir) {
      merged[matchIdx] = {
        ...entry,
        area_code: entry.area_code || existing.area_code || "",
      };
    } else if (!existing.area_code && entry.area_code) {
      merged[matchIdx] = {
        ...existing,
        area_code: entry.area_code,
      };
    }
  };
  (Array.isArray(existingRoutes) ? existingRoutes : []).forEach((item) => {
    const isOverlayOrigin = Boolean(item && item.fromRouteLeg !== true && item.direction === "" && item.area_code);
    pushOrUpgrade(item, { isOverlay: isOverlayOrigin });
  });
  (Array.isArray(routeAssociations) ? routeAssociations : []).forEach((item) => {
    pushOrUpgrade(item, { isOverlay: false });
  });
  return merged;
}

/**
 * 功能：执行 `popupPointWithRouteAssociations` 对应的业务逻辑。
 * 输入：point、associations。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function popupPointWithRouteAssociations(point, associations) {
  const fromRoute = associations?.get?.(String(point.ident)) || [];
  return normalizePopupPoint({
    ...point,
    associated_routes: mergeAssociatedRoutes(point.associated_routes || [], fromRoute),
  });
}

/**
 * 功能：添加 `addRoutePointHitTarget` 对应的业务逻辑。
 * 输入：point、associations。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function addRoutePointHitTarget(point, associations) {
  const popupPoint = popupPointWithRouteAssociations(restoreOriginalLongitude(point), associations);
  L.circleMarker([point.lat, point.lon], {
    pane: "routeHitPane",
    renderer: routeHitRenderer,
    radius: 12,
    color: "#ffffff",
    weight: 0,
    opacity: 0.001,
    fillColor: "#ffffff",
    fillOpacity: 0.001,
    interactive: true,
    bubblingMouseEvents: false,
  })
    .addTo(routeLayerGroup)
    .on("click", (event) => {
      scheduleMapPopupAction(event, () => {
        selectRouteLabel(routeWaypointLabelKey(point));
        showNavPointPopup(popupPoint, event.latlng);
      });
    });
}

/**
 * 功能：执行 `registerAirwaySegmentLayer` 对应的业务逻辑。
 * 输入：airwayKey、visibleLayer、hitLayer。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function registerAirwaySegmentLayer(airwayKey, visibleLayer, hitLayer) {
  const layers = state.airwaySegmentLayers.get(airwayKey) || [];
  layers.push({ visible: visibleLayer, hit: hitLayer });
  state.airwaySegmentLayers.set(airwayKey, layers);
}

/**
 * 功能：设置 `setAirwayHighlight` 对应的业务逻辑。
 * 输入：airwayKey、hovered。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function setAirwayHighlight(airwayKey, hovered) {
  const layers = state.airwaySegmentLayers.get(airwayKey);
  const chip = state.airwayLegChips.get(airwayKey);
  if (!layers && !chip) {
    return;
  }
  if (hovered) {
    const style = routeStyleForKind(state.currentRouteLayerKind);
    if (state.hoveredAirwayKey && state.hoveredAirwayKey !== airwayKey) {
      setAirwayHighlight(state.hoveredAirwayKey, false);
    }
    state.hoveredAirwayKey = airwayKey;
    if (layers) {
      layers.forEach((layer) => {
        layer.visible.setStyle({ weight: routeStrokeWeight(10), opacity: 1, color: style.hoverColor });
        layer.visible.bringToFront();
        layer.hit.bringToFront();
      });
    }
    chip?.classList.add("hovered");
    return;
  }
  if (state.hoveredAirwayKey === airwayKey) {
    state.hoveredAirwayKey = null;
  }
  if (layers) {
    const style = routeStyleForKind(state.currentRouteLayerKind);
    layers.forEach((layer) => {
      layer.visible.setStyle({ weight: routeStrokeWeight(5), opacity: 0.98, color: style.color });
    });
  }
  chip?.classList.remove("hovered");
}

/**
 * 功能：设置 `setProcedureHighlight` 对应的业务逻辑。
 * 输入：type、hovered。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function setProcedureHighlight(type, hovered) {
  const layers = state.procedureVisualLayers[type];
  const chip = state.procedureChips.get(type);
  if (!layers && !chip) {
    return;
  }
  const primaries = layers?.primaries || (layers?.primary ? [layers.primary] : []);
  if (hovered) {
    primaries.forEach((line) => {
      line.setStyle({ weight: routeStrokeWeight(9), opacity: 1 });
      line.bringToFront();
    });
    layers?.highlights?.forEach((marker) => {
      marker.outer.bringToFront();
      marker.inner.bringToFront();
    });
    chip?.classList.add("hovered");
    return;
  }
  primaries.forEach((line) => {
    line.setStyle({ weight: routeStrokeWeight(5), opacity: 0.98, color: layers.color });
  });
  layers?.highlights?.forEach((marker) => {
    marker.outer.bringToFront();
    marker.inner.bringToFront();
  });
  chip?.classList.remove("hovered");
}

/**
 * 功能：绘制 `drawRouteCopy` 对应的业务逻辑。
 * 输入：points、payload、routeAssociations、longitudeOffset、fitBoundsLatLngs。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function drawRouteCopy(points, payload, routeAssociations, longitudeOffset) {
  const routeStyle = routeStyleForKind(state.currentRouteLayerKind);
  const copyKey = String(longitudeOffset);
  const enroutePoints = points.slice(1, -1);
  const visiblePoints = [];
  const seenVisible = new Set();
  [points[0], ...enroutePoints, points.at(-1)]
    .filter(Boolean)
    .forEach((point) => {
      const key = `${point.ident}:${point.lat}:${point.lon}`;
      if (seenVisible.has(key)) {
        return;
      }
      seenVisible.add(key);
      visiblePoints.push(point);
    });

  visiblePoints.forEach((point, index) => {
    const popupPoint = popupPointWithRouteAssociations(restoreOriginalLongitude(point), routeAssociations);
    drawPointMarker(point, index === 0 || index === visiblePoints.length - 1, {
      popupPoint,
      keySuffix: copyKey,
      group: routeLayerGroup,
    });
    registerRouteWaypointLabelCandidate(point, index, visiblePoints.length, popupPoint, copyKey);
  });

  let legCursor = 0;
  payload.legs
    .filter((leg) => ["airway", "direct"].includes(leg.type))
    .forEach((leg) => {
      const airwayKey = airwayKeyForLeg(leg);
      const matched = matchLegPoints(points, leg, legCursor);
      legCursor = matched.nextIndex;
      const legPoints = matched.points;
      if (legPoints.length >= 2) {
        const latlngs = legPoints.map(latLngForPoint);
        const visibleLayer = L.polyline(latlngs, {
          pane: "routePane",
          renderer: routeRenderer,
          color: routeStyle.color,
          weight: routeStrokeWeight(5),
          opacity: 0.98,
          interactive: false,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(routeLayerGroup);
        const hitLayer = L.polyline(latlngs, {
          pane: "routeHitPane",
          renderer: routeHitRenderer,
          color: "#ffffff",
          weight: 14,
          opacity: 0.01,
          interactive: true,
          bubblingMouseEvents: false,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(routeLayerGroup);
        hitLayer.on("mouseover", () => setAirwayHighlight(airwayKey, true));
        hitLayer.on("mouseout", () => setAirwayHighlight(airwayKey, false));
        hitLayer.on("click", (event) => {
          scheduleMapPopupAction(event, () => {
            selectRouteLabel(routeAirwayLabelKey(leg));
            setAirwayHighlight(airwayKey, true);
            showRouteLegPopup(leg, event.latlng);
          });
        });
        registerAirwaySegmentLayer(airwayKey, visibleLayer, hitLayer);
      }
      if (leg.type === "airway" && legPoints.length >= 2) {
        registerRouteAirwayLabelCandidate(leg, legPoints, copyKey);
      }
    });

  visiblePoints.forEach((point, index) => {
    const isEndpoint = index === 0 || index === visiblePoints.length - 1;
    addWaypointHighlightMarker(latLngForPoint(point), routeLayerGroup, {
      outerRadius: compactPhoneValue(isEndpoint ? 8.5 : 7, 0.72, isEndpoint ? 5.6 : 4.8),
      innerRadius: compactPhoneValue(isEndpoint ? 3.3 : 2.7, 0.72, isEndpoint ? 2.5 : 2.1),
      color: "#fff4b5",
      fillColor: routeStyle.color,
      fillOpacity: isEndpoint ? 0.24 : 0.18,
      innerFillColor: "#071928",
    });
  });

  visiblePoints.forEach((point) => addRoutePointHitTarget(point, routeAssociations));

  drawPointMarker({ ...points[0], kind: "departure" }, true, {
    popupPoint: popupPointWithRouteAssociations(restoreOriginalLongitude(points[0]), routeAssociations),
    keySuffix: `${copyKey}:departure`,
    group: routeLayerGroup,
  }).setStyle({
    color: MAP_COLORS.departure,
    fillColor: MAP_COLORS.departure,
  });
  drawPointMarker({ ...points.at(-1), kind: "arrival" }, true, {
    popupPoint: popupPointWithRouteAssociations(restoreOriginalLongitude(points.at(-1)), routeAssociations),
    keySuffix: `${copyKey}:arrival`,
    group: routeLayerGroup,
  }).setStyle({
    color: MAP_COLORS.arrival,
    fillColor: MAP_COLORS.arrival,
  });
}

// Keep the original world for route fitting. Only create extra copies when
// the unwrapped path itself can enter the buffered viewport across ±180°.
function longitudeExtent(points) {
  let west = Infinity;
  let east = -Infinity;
  for (const point of points) {
    west = Math.min(west, point.lon);
    east = Math.max(east, point.lon);
  }
  return { west, east };
}

function displayWorldOffsets(extent) {
  const view = currentMapBounds(0, 0.2);
  const first = Math.ceil((view.west - extent.east) / 360);
  const last = Math.floor((view.east - extent.west) / 360);
  const offsets = [0];
  for (let copy = first; copy <= last; copy++) {
    if (copy) offsets.push(copy * 360);
  }
  return offsets;
}

let routeExtent = null;
let routeWorlds = "";
let trackExtent = null;
let trackWorlds = "";
let procedureWorlds = "";
let procedureOverviewWorlds = "";

function redrawActiveProceduresForWorldCopies() {
  ["sid", "star", "approach"].forEach((type) => {
    const payload = state.selectedProcedurePayloads[type];
    if (!payload || !state.selectedProcedures[type]) {
      return;
    }
    const points = (payload.items || []).filter((item) => item.waypoint_latitude !== null && item.waypoint_longitude !== null);
    if (!points.length) {
      return;
    }
    if (type === "approach") {
      drawApproach(payload.primary_path, payload.missed_path, points, { skipFitBounds: true });
    } else {
      drawProcedure(type, payload.path, points, type === "sid" ? MAP_COLORS.sid : MAP_COLORS.star, { skipFitBounds: true });
    }
  });
  if (state.manualProcedurePreview?.payload) {
    drawManualProcedurePreview(state.manualProcedurePreview, { skipFitBounds: true });
  }
}

map.on("moveend", () => {
  if (state.currentRoutePayload && routeExtent && displayWorldOffsets(routeExtent).join() !== routeWorlds) {
    drawRoute(state.currentRoutePayload, {
      routeLayerKind: state.currentRouteLayerKind, fitBounds: false, copiesOnly: true,
    });
  }
  if (state.fr24TrackPayload && trackExtent && displayWorldOffsets(trackExtent).join() !== trackWorlds) {
    drawTrackGeometry(state.fr24TrackPayload);
  }
  const hasProcedure = Object.values(state.selectedProcedurePayloads).some(Boolean) || Boolean(state.manualProcedurePreview);
  if (hasProcedure) {
    const nextProcWorlds = worldCopyOffsetsForBounds(currentMapBounds(0, 0.2)).join();
    if (nextProcWorlds !== procedureWorlds) {
      procedureWorlds = nextProcWorlds;
      redrawActiveProceduresForWorldCopies();
    }
  }
  if (state.procedureOverview?.payload) {
    const nextOverviewWorlds = worldCopyOffsetsForBounds(currentMapBounds(0, 0.2)).join();
    if (nextOverviewWorlds !== procedureOverviewWorlds) {
      drawProcedureOverview({ skipFitBounds: true });
    }
  }
});

function drawRoute(payload, options = {}) {
  const basePoints = withDisplayLongitudes(payload.points || []);
  if (basePoints.length < 2) {
    return;
  }
  state.currentRouteLayerKind = normalizeRouteLayerKind(options.routeLayerKind || inferRouteLayerKind(payload));
  routeLayerGroup = routeLayerGroupForKind(state.currentRouteLayerKind);
  if (!options.copiesOnly) cancelAllPendingPointFocus();
  autoRouteLayerGroup.clearLayers();
  manualRouteLayerGroup.clearLayers();
  if (!options.copiesOnly) markerLayerGroup.clearLayers();
  const selectedLabel = state.selectedRouteLabelKey;
  clearLabels();
  if (options.copiesOnly) state.selectedRouteLabelKey = selectedLabel;
  if (!options.copiesOnly) {
    state.airportMarkers.clear();
    resetAirportSlotMarkerKeys();
  } else {
    for (const [key, marker] of state.airportMarkers) {
      if (!markerLayerGroup.hasLayer(marker)) state.airportMarkers.delete(key);
    }
  }
  state.airwaySegmentLayers.clear();
  state.hoveredAirwayKey = null;

  const routeAssociations = buildRoutePointAssociations(basePoints, payload.legs || []);
  routeExtent = longitudeExtent(basePoints);
  const offsets = displayWorldOffsets(routeExtent);
  routeWorlds = offsets.join();
  offsets.forEach((longitudeOffset) => {
    drawRouteCopy(
      routeWorldCopy(basePoints, longitudeOffset),
      payload,
      routeAssociations,
      longitudeOffset,
    );
  });

  // 自动适配必须覆盖完整航路点集；只使用 airway/direct 图层会漏掉位于
  // 主干两端之外的 SID / STAR / APPROACH 点，面板尺寸变化后尤为明显。
  rememberRouteAutoFitLatLngs(basePoints.map(latLngForPoint));
  if (options.fitBounds !== false) {
    // Resolve any in-flight airport fly-to or GL glide before laying out the
    // new route. A subsequent manual zoom still uses the normal animation.
    fitRememberedRouteBounds({ animate: false });
  }
  applyMapOverlayVisibility();
  scheduleRouteLabelRender();
}

/**
 * 功能：清理 `clearProcedure` 对应的业务逻辑。
 * 输入：type。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function clearProcedure(type, options = {}) {
  if (options.recordHistory !== false && state.selectedProcedures[type]) {
    pushDrawingUndoState();
  }
  state.procedureRequestVersion[type] += 1;
  procedureLayerGroups[type].clearLayers();
  state.procedureVisualLayers[type] = null;
  const clearedProcedure = state.selectedProcedures[type];
  state.selectedProcedurePayloads[type] = null;
  state.selectedProcedures[type] = null;
  if (
    clearedProcedure &&
    state.activeSelectionProcedure?.type === type &&
    state.activeSelectionProcedure?.airport === clearedProcedure.airport &&
    state.activeSelectionProcedure?.procedure === clearedProcedure.procedure &&
    state.activeSelectionProcedure?.transition === clearedProcedure.transition
  ) {
    renderSelectionMessage(t("selection.chooseProcedure"));
  }
  renderSelectedProcedures();
  syncProcedureListSelection();
  updateTrackHistoryControlState();
  scheduleCalculateRender();
}

/**
 * 功能：清理 `clearAllProcedures` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function clearAllProcedures(options = {}) {
  if (options.recordHistory !== false && ["sid", "star", "approach"].some((type) => state.selectedProcedures[type])) {
    pushDrawingUndoState();
  }
  const clearedActiveSelection = Boolean(state.activeSelectionProcedure?.type);
  ["sid", "star", "approach"].forEach((type) => clearProcedureDrawingState(type));
  if (clearedActiveSelection) {
    renderSelectionMessage(t("selection.chooseProcedure"));
  }
  renderSelectedProcedures();
  syncProcedureListSelection();
  updateTrackHistoryControlState();
  if (!options.deferCalculate) {
    scheduleCalculateRender();
  }
}

function unwrapLatLngSequence(items, referenceLon = null) {
  let prevLon = Number.isFinite(referenceLon) ? referenceLon : null;
  const result = [];
  for (const item of items || []) {
    const lat = Number(item?.lat ?? item?.waypoint_latitude ?? item?.[0]);
    const rawLon = Number(item?.lon ?? item?.lng ?? item?.waypoint_longitude ?? item?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(rawLon)) {
      continue;
    }
    const lon = prevLon === null ? rawLon : unwrapLongitudeNear(rawLon, prevLon);
    prevLon = lon;
    result.push([lat, lon]);
  }
  return result;
}

function latLngsLongitudeExtent(latlngs) {
  let west = Infinity;
  let east = -Infinity;
  for (const [, lon] of latlngs || []) {
    if (lon < west) west = lon;
    if (lon > east) east = lon;
  }
  return Number.isFinite(west) && Number.isFinite(east) ? { west, east } : null;
}

function shiftLatLngsLongitude(latlngs, offset) {
  if (!offset) {
    return latlngs;
  }
  return latlngs.map(([lat, lon]) => [lat, lon + offset]);
}

/**
 * 功能：执行 `latLngsFromProcedurePath` 对应的业务逻辑（自动执行跨 ±180° 经度解缠绕）。
 * 输入：path、points、referenceLon。
 * 输出：连续解缠绕后的 [lat, lon] 数组。
 */
function latLngsFromProcedurePath(path, points, referenceLon = null) {
  const source = path?.length
    ? path
    : (points || []).map((item) => ({
        lat: item.waypoint_latitude,
        lon: item.waypoint_longitude,
      }));
  return unwrapLatLngSequence(source, referenceLon);
}

/**
 * 功能：执行 `panToLatLngsCenter` 对应的业务逻辑。
 * 输入：latlngs。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function panToLatLngsCenter(latlngs) {
  if (!latlngs.length) {
    return;
  }
  const bounds = L.latLngBounds(latlngs);
  if (bounds.isValid()) {
    map.panTo(bounds.getCenter(), { animate: true, duration: 0.42 });
  }
}

function addProcedureWaypointHighlights(layerGroup, points, color, referenceLon = null, worldOffsets = [0]) {
  const markers = [];
  const seen = new Set();
  let prevLon = Number.isFinite(referenceLon) ? referenceLon : null;
  (points || []).forEach((item) => {
    const raw = procedureItemLatLng(item);
    if (!raw) {
      return;
    }
    const lon = prevLon === null ? raw.lng : unwrapLongitudeNear(raw.lng, prevLon);
    prevLon = lon;
    const ident = String(item.waypoint_identifier || item.fix_identifier || "");
    const key = `${ident}:${raw.lat.toFixed(6)}:${normalizeLongitude(lon).toFixed(6)}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    worldOffsets.forEach((offset) => {
      markers.push(addWaypointHighlightMarker([raw.lat, lon + offset], layerGroup, {
        outerRadius: compactPhoneValue(7, 0.72, 4.8),
        innerRadius: compactPhoneValue(2.7, 0.72, 2.1),
        color: "#fff4b5",
        fillColor: color,
        fillOpacity: 0.2,
        innerFillColor: "#071928",
      }));
    });
  });
  return markers;
}

/**
 * 功能：绘制 `drawProcedure` 对应的业务逻辑。
 * 输入：type、path、points、color、options。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function drawProcedure(type, path, points, color, options = {}) {
  const targetGroup = options.layerGroup || procedureLayerGroups[type];
  targetGroup.clearLayers();
  const latlngs = latLngsFromProcedurePath(path, points);
  const extent = latLngsLongitudeExtent(latlngs);
  const offsets = extent ? displayWorldOffsets(extent) : [0];
  procedureWorlds = worldCopyOffsetsForBounds(currentMapBounds(0, 0.2)).join();
  const primaries = offsets.map((offset) => L.polyline(shiftLatLngsLongitude(latlngs, offset), {
    pane: "routePane",
    renderer: routeRenderer,
    color,
    weight: routeStrokeWeight(5),
    opacity: 0.98,
    interactive: false,
    lineCap: "round",
    lineJoin: "round",
  }).addTo(targetGroup));
  const refLon = latlngs.length ? latlngs[0][1] : null;
  const highlights = addProcedureWaypointHighlights(targetGroup, points, color, refLon, offsets);
  if (!options.layerGroup) {
    state.procedureVisualLayers[type] = { primary: primaries[0], primaries, color, highlights };
  }
  primaries.forEach((layer) => layer.bringToFront());
  highlights.forEach((marker) => {
    marker.outer.bringToFront();
    marker.inner.bringToFront();
  });
  if (!options.skipFitBounds) {
    panToLatLngsCenter(latlngs);
  }
}

/**
 * 功能：绘制 `drawApproach` 对应的业务逻辑。
 * 输入：primaryPath、missedPath、points、options。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function drawApproach(primaryPath, missedPath, points, options = {}) {
  const targetGroup = options.layerGroup || procedureLayerGroups.approach;
  targetGroup.clearLayers();
  const latlngs = latLngsFromProcedurePath(primaryPath, points);
  const refLon = latlngs.length ? latlngs[0][1] : null;
  const missedRefLon = latlngs.length ? latlngs.at(-1)[1] : refLon;
  const missedLatLngs = missedPath?.length >= 2
    ? unwrapLatLngSequence(missedPath, missedRefLon)
    : [];
  const panLatLngs = [...latlngs, ...missedLatLngs];
  const extent = latLngsLongitudeExtent(panLatLngs);
  const offsets = extent ? displayWorldOffsets(extent) : [0];
  procedureWorlds = worldCopyOffsetsForBounds(currentMapBounds(0, 0.2)).join();
  const primaries = offsets.map((offset) => L.polyline(shiftLatLngsLongitude(latlngs, offset), {
    pane: "routePane",
    renderer: routeRenderer,
    color: MAP_COLORS.approach,
    weight: routeStrokeWeight(5),
    opacity: 0.98,
    interactive: false,
    lineCap: "round",
    lineJoin: "round",
  }).addTo(targetGroup));
  const highlights = addProcedureWaypointHighlights(targetGroup, points, MAP_COLORS.approach, refLon, offsets);
  if (!options.layerGroup) {
    state.procedureVisualLayers.approach = { primary: primaries[0], primaries, color: MAP_COLORS.approach, highlights };
  }
  if (missedLatLngs.length >= 2) {
    offsets.forEach((offset) => {
      L.polyline(shiftLatLngsLongitude(missedLatLngs, offset), {
        pane: "routePane",
        renderer: routeRenderer,
        color: MAP_COLORS.approach,
        weight: routeStrokeWeight(2),
        opacity: 0.95,
        dashArray: "6 8",
        interactive: false,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(targetGroup);
    });
  }
  primaries.forEach((primary) => primary.bringToFront());
  highlights.forEach((marker) => {
    marker.outer.bringToFront();
    marker.inner.bringToFront();
  });
  if (!options.skipFitBounds) {
    panToLatLngsCenter(panLatLngs);
  }
}

/**
 * 功能：渲染 `renderList` 对应的业务逻辑。
 * 输入：container、items、formatRow。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function renderList(container, items, formatRow, options = {}) {
  container.innerHTML = "";
  if (!items.length) {
    container.innerHTML = `<div class="helper-text">${escapeHtml(t("common.noData"))}</div>`;
    return;
  }
  const table = document.createElement("div");
  table.className = ["list-table", options.className].filter(Boolean).join(" ");
  items.forEach((item) => table.appendChild(formatRow(item)));
  container.appendChild(table);
}

/**
 * 功能：执行 `rowTemplate` 对应的业务逻辑。
 * 输入：title、meta。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function rowTemplate(title, meta) {
  const row = document.createElement("div");
  row.className = "list-row";
  row.innerHTML = `<div class="list-title">${escapeHtml(title)}</div><div class="list-meta">${escapeHtml(meta)}</div>`;
  return row;
}

/**
 * 功能：渲染 `renderCompactCommunications` 对应的业务逻辑。
 * 输入：container、items。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function renderCompactCommunications(container, items) {
  container.innerHTML = "";
  if (!items.length) {
    container.innerHTML = `<div class="helper-text">${escapeHtml(t("common.noData"))}</div>`;
    return;
  }
  const wrap = document.createElement("div");
  wrap.className = "route-legs";
  items.slice(0, 16).forEach((item) => {
    const chip = document.createElement("div");
    chip.className = "route-leg";
    chip.textContent = `${item.communication_type || "COM"} ${item.communication_frequency ?? "--"}`;
    wrap.appendChild(chip);
  });
  container.appendChild(wrap);
}

/**
 * 功能：规范化 `normalizeTransition` 对应的业务逻辑。
 * 输入：transition。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function normalizeTransition(transition) {
  return transition || "ALL";
}

/**
 * 功能：执行 `inferRunwayFromProcedure` 对应的业务逻辑。
 * 输入：type、item。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function inferRunwayFromProcedure(type, item) {
  const transition = normalizeTransition(item.transition_identifier).toUpperCase();
  if (transition.startsWith("RW")) {
    return transition;
  }

  const procedure = String(item.procedure_identifier || "").toUpperCase();
  if ((type === "sid" || type === "star") && !procedure.startsWith("DEP")) {
    return "ALL";
  }
  const match = procedure.match(/(?:^|[^0-9])(0?[0-9]{1,2}[LCRB]?)(?:[^0-9]|$)/);
  if (!match) {
    return "ALL";
  }
  const runwayMatch = match[1].match(/^(0?[0-9]{1,2})([LCRB]?)$/);
  if (!runwayMatch) {
    return "ALL";
  }
  return `RW${String(Number(runwayMatch[1])).padStart(2, "0")}${runwayMatch[2] || ""}`;
}

/**
 * 功能：解析 `parseRunwayIdentifier` 对应的业务逻辑。
 * 输入：runway。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function parseRunwayIdentifier(runway) {
  const match = String(runway || "").toUpperCase().match(/^RW(0?[0-9]{1,2})([LCRB]?)$/);
  if (!match) {
    return null;
  }
  return {
    number: String(Number(match[1])),
    suffix: match[2] || "",
  };
}

/**
 * 功能：执行 `runwayMatches` 对应的业务逻辑。
 * 输入：candidateRunway、selectedRunway。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function runwayMatches(candidateRunway, selectedRunway) {
  if (!selectedRunway || selectedRunway === "ALL") {
    return true;
  }
  if (!candidateRunway || candidateRunway === "ALL") {
    return true;
  }
  if (candidateRunway === selectedRunway) {
    return true;
  }
  const candidate = parseRunwayIdentifier(candidateRunway);
  const selected = parseRunwayIdentifier(selectedRunway);
  if (!candidate || !selected || candidate.number !== selected.number) {
    return false;
  }
  return (
    candidate.suffix === selected.suffix ||
    candidate.suffix === "B" ||
    selected.suffix === "B" ||
    !candidate.suffix ||
    !selected.suffix
  );
}

/**
 * 功能：处理 `procedureMatchesRunway` 对应的业务逻辑。
 * 输入：type、item、runway。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function procedureMatchesRunway(type, item, runway, allItems = []) {
  if (!runway || runway === "ALL") {
    return true;
  }
  const candidateRunway = inferRunwayFromProcedure(type, item);
  if (candidateRunway !== "ALL") {
    return runwayMatches(candidateRunway, runway);
  }
  if (type !== "sid" && type !== "star") {
    return true;
  }
  const procedure = String(item.procedure_identifier || "").toUpperCase();
  const runwayBranches = allItems.filter((candidate) => (
    String(candidate.procedure_identifier || "").toUpperCase() === procedure
    && normalizeTransition(candidate.transition_identifier).toUpperCase().startsWith("RW")
  ));
  return !runwayBranches.length || runwayBranches.some((candidate) => (
    runwayMatches(inferRunwayFromProcedure(type, candidate), runway)
  ));
}

function procedureGroupIdentifier(type, item) {
  const supplied = String(item?.group_identifier || "").trim().toUpperCase();
  if (supplied) {
    return supplied;
  }
  const transition = normalizeTransition(item?.transition_identifier).toUpperCase();
  if (type === "approach") {
    const inferredRunway = inferRunwayFromProcedure(type, item || {});
    return inferredRunway === "ALL"
      ? String(item?.procedure_identifier || "").toUpperCase()
      : inferredRunway;
  }
  if (transition !== "ALL" && !transition.startsWith("RW")) {
    return transition;
  }
  return String(item?.procedure_identifier || t("procedure.group.other")).toUpperCase();
}

function filteredProcedureItems(slot, type) {
  const procedures = state.airportProcedureData[slot]?.[type] || EMPTY_LIST;
  const runway = state.selectedRunways[slot] || "ALL";
  return procedures.filter((item) => procedureMatchesRunway(type, item, runway, procedures));
}

/**
 * 功能：规范化 `normalizeRunwayChoice` 对应的业务逻辑。
 * 输入：slot、value。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function normalizeRunwayChoice(slot, value) {
  const options = state.runwayButtonOptions[slot] || ["ALL"];
  if (!value || value === "ALL") {
    return "ALL";
  }
  const parsed = parseRunwayIdentifier(value);
  if (!parsed) {
    return options.includes(value) ? value : "ALL";
  }
  const canonical = `RW${parsed.number.padStart(2, "0")}${parsed.suffix}`;
  return options.find((option) => {
    const optionParts = parseRunwayIdentifier(option);
    return optionParts
      && `RW${optionParts.number.padStart(2, "0")}${optionParts.suffix}` === canonical;
  }) || "ALL";
}

/**
 * 功能：更新 `updateRunwayChoice` 对应的业务逻辑。
 * 输入：slot、value。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function updateRunwayChoice(slot, value) {
  const nextRunway = normalizeRunwayChoice(slot, value);
  if (state.selectedRunways[slot] !== nextRunway && state.procedureOverview?.slot === slot) {
    clearProcedureOverview({ announce: false });
  }
  state.selectedRunways[slot] = nextRunway;
  renderRunwayButtons(slot);
  if (state[`${slot}Airport`]) {
    rerenderProcedureLists(slot, state[`${slot}Airport`].airport_identifier);
  }
  syncProcedureOverviewHeadings();
}

/**
 * 功能：渲染 `renderRunwayButtons` 对应的业务逻辑。
 * 输入：slot。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function getCachedAirportMetar(icao) {
  const code = String(icao || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(code)) return null;
  const entry = state.airportMetarCache.get(code);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > METAR_CACHE_TTL_MS) {
    state.airportMetarCache.delete(code);
    return null;
  }
  return entry.data;
}

async function fetchAirportMetar(icao) {
  const code = String(icao || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(code)) return null;
  const cached = getCachedAirportMetar(code);
  if (cached !== null) return cached;
  if (state.airportMetarRequests.has(code)) {
    return state.airportMetarRequests.get(code);
  }
  const request = (async () => {
    try {
      const response = await fetch(
        apiResourceUrl(`/api/weather/metar?icao=${encodeURIComponent(code)}`),
        runtime.authorizeFetchOptions(),
      );
      if (!response.ok) return null;
      const data = await response.json();
      if (!data || typeof data !== "object" || Array.isArray(data) || !data.available) {
        return null;
      }
      state.airportMetarCache.set(code, { fetchedAt: Date.now(), data });
      return data;
    } catch (_) {
      return null;
    } finally {
      state.airportMetarRequests.delete(code);
    }
  })();
  state.airportMetarRequests.set(code, request);
  return request;
}

function computeRunwayWindCompat(runwayBearingDeg, metar) {
  const bearing = Number(runwayBearingDeg);
  if (!metar?.available || !Number.isFinite(bearing)) return null;
  const speed = Number(metar.wind_speed_kt);
  if (!Number.isFinite(speed)) return null;
  if (speed <= 0) {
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
  if (metar.wind_variable && !Number.isFinite(Number(metar.wind_dir_deg))) {
    return {
      valid: true,
      headwindKt: 0,
      crosswindKt: speed,
      crosswindSide: "",
      isTailwind: false,
      favorable: false,
      label: `VRB ${Math.round(speed)}kt`,
    };
  }
  const windDir = Number(metar.wind_dir_deg);
  if (!Number.isFinite(windDir)) return null;
  const gust = Number.isFinite(Number(metar.wind_gust_kt)) ? Number(metar.wind_gust_kt) : null;
  if (typeof routeExchange.computeRunwayWind === "function") {
    const computed = routeExchange.computeRunwayWind(bearing, windDir, speed, gust);
    if (computed && computed.valid) return computed;
  }
  const diffRad = (((windDir - bearing + 540) % 360) - 180) * (Math.PI / 180);
  const headwindKt = Math.round(speed * Math.cos(diffRad));
  const crossSigned = speed * Math.sin(diffRad);
  const crosswindKt = Math.round(Math.abs(crossSigned));
  const crosswindSide = crosswindKt === 0 ? "" : (crossSigned > 0 ? "R" : "L");
  const isTailwind = headwindKt < 0;
  const hwLabel = isTailwind ? `TW ${Math.abs(headwindKt)}kt` : `HW ${headwindKt}kt`;
  const xwLabel = crosswindKt > 0 ? ` · XW ${crosswindKt}kt${crosswindSide ? ` ${crosswindSide}` : ""}` : "";
  return {
    valid: true,
    headwindKt,
    crosswindKt,
    crosswindSide,
    isTailwind,
    favorable: !isTailwind && headwindKt >= 0,
    label: `${hwLabel}${xwLabel}`,
  };
}

function findBestHeadwindRunwayIdent(runways, metar) {
  if (!metar?.available || !Array.isArray(runways) || !runways.length) return "";
  let bestIdent = "";
  let bestHw = -Infinity;
  runways.forEach((runway) => {
    const bearing = runway.runway_magnetic_bearing ?? runway.runway_true_bearing;
    const wind = computeRunwayWindCompat(bearing, metar);
    if (wind?.valid && !wind.isTailwind && Number(wind.headwindKt) > bestHw) {
      bestHw = Number(wind.headwindKt);
      bestIdent = String(runway.runway_identifier || "").toUpperCase();
    }
  });
  return bestHw > 0 ? bestIdent : "";
}

function formatMetarWindSummary(metar) {
  if (!metar?.available) return "--";
  const speed = Number(metar.wind_speed_kt);
  const gust = Number(metar.wind_gust_kt);
  const dir = Number(metar.wind_dir_deg);
  if (Number.isFinite(speed) && speed === 0) return "CALM";
  const dirText = metar.wind_variable && !Number.isFinite(dir)
    ? "VRB"
    : (Number.isFinite(dir) ? `${String(Math.round(dir)).padStart(3, "0")}°` : "---");
  const spdText = Number.isFinite(speed) ? `${Math.round(speed)}${Number.isFinite(gust) && gust > speed ? `G${Math.round(gust)}` : ""}kt` : "--";
  return `${dirText} ${spdText}`;
}

function formatMetarPressureSummary(metar) {
  if (!metar?.available) return "--";
  const hpa = Number(metar.altimeter_hpa);
  const inhg = Number(metar.altimeter_inhg);
  if (state.pressureUnit === "hpa") {
    if (Number.isFinite(hpa)) return `QNH ${Math.round(hpa)} hPa`;
    if (Number.isFinite(inhg)) return `QNH ${Math.round(inhg * 33.8639)} hPa`;
    return "--";
  }
  if (Number.isFinite(inhg)) return `QNH ${inhg.toFixed(2)} inHg`;
  if (Number.isFinite(hpa)) return `QNH ${(hpa / 33.8639).toFixed(2)} inHg`;
  return "--";
}

function renderAirportMetarCard(slot) {
  const card = elements[`${slot}MetarCard`];
  if (!card) return;
  const airport = state[`${slot}Airport`];
  const icao = airport?.airport_identifier;
  const metar = getCachedAirportMetar(icao);
  if (!metar?.available) {
    card.innerHTML = "";
    card.classList.add("hidden");
    return;
  }
  const cat = String(metar.flight_category || "VFR").toUpperCase();
  const catClass = ["VFR", "MVFR", "IFR", "LIFR"].includes(cat) ? `is-${cat.toLowerCase()}` : "is-vfr";
  const windText = formatMetarWindSummary(metar);
  const qnhText = formatMetarPressureSummary(metar);
  const tempVal = Number.isFinite(Number(metar.temp_c)) ? `${Math.round(Number(metar.temp_c))}°C` : "--";
  const dewVal = Number.isFinite(Number(metar.dewpoint_c)) ? `${Math.round(Number(metar.dewpoint_c))}°C` : "--";
  const rawMetar = String(metar.raw_metar || "").trim();
  const rawTaf = String(metar.raw_taf || "").trim();
  const rawSummaryLabel = rawTaf
    ? tFallback("airport.metar.rawMetarTaf", {}, "展开 METAR / TAF 原文", "View raw METAR / TAF")
    : tFallback("airport.metar.rawMetar", {}, "展开 METAR 原文", "View raw METAR");
  card.innerHTML = `
    <div class="airport-metar-summary">
      <span class="metar-badge ${catClass}">${escapeHtml(cat)}</span>
      <span class="airport-metar-item">${escapeHtml(windText)}</span>
      <span class="airport-metar-item">${escapeHtml(qnhText)}</span>
      <span class="airport-metar-item">${escapeHtml(`${tempVal}/${dewVal}`)}</span>
    </div>
    ${(rawMetar || rawTaf) ? `
      <details class="airport-metar-raw">
        <summary>${escapeHtml(rawSummaryLabel)}</summary>
        ${rawMetar ? `<pre class="airport-metar-pre">${escapeHtml(rawMetar)}</pre>` : ""}
        ${rawTaf ? `<pre class="airport-metar-pre">${escapeHtml(rawTaf)}</pre>` : ""}
      </details>
    ` : ""}
  `;
  card.classList.remove("hidden");
}

function renderRunwayButtons(slot) {
  const options = state.runwayButtonOptions[slot] || ["ALL"];
  const value = normalizeRunwayChoice(slot, state.selectedRunways[slot]);
  state.selectedRunways[slot] = value;
  const filterContainer = elements[`${slot}RunwaySelect`];
  const planContainer = slot === "arrival"
    ? elements.planArrivalRunway
    : (slot === "departure" ? elements.planDepartureRunway : null);

  const payload = state.airportPayloads[slot];
  const metar = getCachedAirportMetar(payload?.airport?.airport_identifier);
  const runways = payload?.runways || [];
  const bestRunway = findBestHeadwindRunwayIdent(runways, metar);
  const bearingByIdent = new Map();
  runways.forEach((item) => {
    const id = String(item?.runway_identifier || "").toUpperCase();
    const brg = item?.runway_magnetic_bearing ?? item?.runway_true_bearing;
    if (id && Number.isFinite(Number(brg))) {
      bearingByIdent.set(id, Number(brg));
    }
  });

  const buildRunwayOptions = (emptyLabel) => options.map((raw) => {
    if (raw === "ALL") {
      return { value: "ALL", label: emptyLabel };
    }
    const id = String(raw).toUpperCase();
    const wind = bearingByIdent.has(id) ? computeRunwayWindCompat(bearingByIdent.get(id), metar) : null;
    const roundedHeadwind = wind?.valid ? Math.round(Number(wind.headwindKt) || 0) : 0;
    const compactWind = wind?.valid
      ? (wind.label === "CALM"
        ? "CALM"
        : (roundedHeadwind < 0 ? `TW ${Math.abs(roundedHeadwind)}` : `HW ${roundedHeadwind}`))
      : "";
    return {
      value: raw,
      label: raw,
      windBadge: compactWind,
      windTooltip: wind?.label || "",
      favorable: Boolean(wind?.favorable && (!bestRunway || id === bestRunway)),
      isTailwind: Boolean(wind?.isTailwind),
    };
  });

  if (filterContainer) {
    renderChoiceGroup(filterContainer, buildRunwayOptions(t("common.allRunways")), value, (choice) => updateRunwayChoice(slot, choice), t("common.allRunways"));
  }
  if ((slot === "departure" || slot === "arrival") && planContainer) {
    renderChoiceGroup(planContainer, buildRunwayOptions(t("common.auto")), value, (choice) => updateRunwayChoice(slot, choice), t("common.auto"));
  }
  syncProcedureOverviewHeadings();
}

/**
 * 功能：渲染 `renderChoiceGroup` 对应的业务逻辑。
 * 输入：container、options、activeValue、onSelect、emptyLabel。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function renderChoiceGroup(container, options, activeValue, onSelect, emptyLabel = null) {
  container.innerHTML = "";
  const fallbackEmptyLabel = emptyLabel ?? t("common.auto");
  options.forEach((rawOption) => {
    const option = typeof rawOption === "string"
      ? { value: rawOption, label: rawOption === "ALL" ? fallbackEmptyLabel : rawOption }
      : rawOption;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "choice-button";
    if (option.windBadge) {
      const tagClass = [
        "runway-wind-tag",
        option.favorable ? "is-favorable" : "",
        option.isTailwind ? "is-tailwind" : "",
      ].filter(Boolean).join(" ");
      button.innerHTML = `${escapeHtml(option.label)} <span class="${tagClass}">${escapeHtml(option.windBadge)}</span>`;
      if (option.windTooltip) button.title = option.windTooltip;
      if (option.favorable) button.classList.add("is-favorable-runway");
    } else {
      button.textContent = option.label;
    }
    if (option.value === activeValue) {
      button.classList.add("active");
    }
    button.addEventListener("click", () => onSelect(option.value));
    container.appendChild(button);
  });
  if (!options.length) {
    container.innerHTML = `<div class="helper-text">${escapeHtml(t("common.noOptions"))}</div>`;
  }
}

/**
 * 功能：渲染 `renderProcedureList` 对应的业务逻辑。
 * 输入：container、items、type、airportIdent、slot。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function renderProcedureList(container, items, type, airportIdent, slot) {
  const expandedGroups = new Set(
    Array.from(container.querySelectorAll(".procedure-group[open]"))
      .map((group) => group.dataset.procedureGroup)
      .filter(Boolean),
  );
  container.innerHTML = "";
  const runway = state.selectedRunways[slot];
  const filteredItems = items.filter((item) => procedureMatchesRunway(type, item, runway, items));
  if (!filteredItems.length) {
    container.innerHTML = `<div class="helper-text">${escapeHtml(t("procedure.noAvailable"))}</div>`;
    return;
  }

  const selected = (slot === "manual" || slot === "alternate")
    ? (state.manualProcedurePreview?.type === type ? state.manualProcedurePreview : null)
    : state.selectedProcedures[type];

  const groups = new Map();
  filteredItems.forEach((item) => {
    const identifier = procedureGroupIdentifier(type, item) || t("procedure.group.other");
    if (!groups.has(identifier)) {
      groups.set(identifier, []);
    }
    groups.get(identifier).push(item);
  });

  Array.from(groups.entries())
    .sort(([left], [right]) => left.localeCompare(right, "en"))
    .forEach(([identifier, groupItems]) => {
      const group = document.createElement("details");
      group.className = "procedure-group";
      group.dataset.procedureGroup = identifier;
      group.dataset.procedureType = type;
      group.dataset.procedureSlot = slot;
      group.dataset.procedureAirport = airportIdent;

      const selectedInGroup = groupItems.some((item) => {
        const transition = normalizeTransition(item.transition_identifier);
        return selected
          && selected.airport === airportIdent
          && selected.procedure === item.procedure_identifier
          && selected.transition === transition;
      });
      group.open = expandedGroups.has(identifier) || selectedInGroup || groups.size <= 3;
      group.classList.toggle(
        "is-preview-scope",
        Boolean(
          state.procedureOverview
          && state.procedureOverview.slot === slot
          && state.procedureOverview.type === type
          && state.procedureOverview.airport === airportIdent
          && state.procedureOverview.groupIdentifier === identifier
        ),
      );

      const summary = document.createElement("summary");
      summary.className = "procedure-group-summary";
      summary.innerHTML = `
        <span class="procedure-group-ident">${escapeHtml(identifier)}</span>
        <span class="procedure-group-count">${escapeHtml(t("procedure.group.count", { count: groupItems.length }))}</span>
      `;
      group.appendChild(summary);

      const chipList = document.createElement("div");
      chipList.className = "procedure-group-chips";
      groupItems
        .slice()
        .sort((left, right) => {
          const procedureOrder = String(left.procedure_identifier || "")
            .localeCompare(String(right.procedure_identifier || ""), "en");
          if (procedureOrder !== 0) {
            return procedureOrder;
          }
          return normalizeTransition(left.transition_identifier)
            .localeCompare(normalizeTransition(right.transition_identifier), "en");
        })
        .forEach((item) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "procedure-chip";
          const transition = normalizeTransition(item.transition_identifier);
          chip.dataset.procedureType = type;
          chip.dataset.procedureSlot = slot;
          chip.dataset.procedureAirport = airportIdent;
          chip.dataset.procedureIdent = item.procedure_identifier;
          chip.dataset.procedureTransition = transition;
          chip.textContent = `${item.procedure_identifier} ${transition}`;
          if (
            selected
            && selected.airport === airportIdent
            && selected.procedure === item.procedure_identifier
            && selected.transition === transition
          ) {
            chip.classList.add("active");
          }
          chip.addEventListener("click", () => {
            if (slot === "manual" || slot === "alternate") {
              const currentManual = state.manualProcedurePreview;
              if (currentManual
                  && currentManual.type === type
                  && currentManual.airport === airportIdent
                  && currentManual.procedure === item.procedure_identifier
                  && currentManual.transition === transition) {
                clearManualProcedurePreview();
                return;
              }
              clearProcedureOverview({ announce: false });
              previewManualProcedure(type, airportIdent, item.procedure_identifier, transition).catch(setErrorStatus);
              return;
            }
            const currentSelected = state.selectedProcedures[type];
            if (currentSelected
                && currentSelected.airport === airportIdent
                && currentSelected.procedure === item.procedure_identifier
                && currentSelected.transition === transition) {
              clearProcedure(type);
              return;
            }
            clearProcedureOverview({ announce: false });
            clearManualProcedurePreview({ silent: true });
            previewProcedure(type, airportIdent, item.procedure_identifier, transition).catch(setErrorStatus);
          });
          chipList.appendChild(chip);
        });
      group.appendChild(chipList);
      container.appendChild(group);
      let groupToggleReady = false;
      let groupToggleRequestedByUser = false;
      let groupToggleRequestTimer = 0;
      summary.addEventListener("click", () => {
        groupToggleRequestedByUser = true;
        window.clearTimeout(groupToggleRequestTimer);
        groupToggleRequestTimer = window.setTimeout(() => {
          groupToggleRequestedByUser = false;
        }, 600);
      });
      group.addEventListener("toggle", () => {
        // 重新渲染跑道/程序列表会通过 `group.open = ...` 触发延迟 toggle。
        // 只有用户实际点击 summary 才改变地图总览范围，避免旧的自动选中分组
        // 在 STAR 全类总览完成后又把地图抢回单组预览。
        if (!groupToggleReady || !groupToggleRequestedByUser) {
          return;
        }
        groupToggleRequestedByUser = false;
        window.clearTimeout(groupToggleRequestTimer);
        handleProcedureOverviewGroupToggle({
          slot,
          type,
          airport: airportIdent,
          identifier,
          open: group.open,
        });
      });
      window.requestAnimationFrame(() => {
        groupToggleReady = true;
      });
    });
}

/**
 * 功能：处理 `airportForSlot` 对应的业务逻辑。
 * 输入：slot。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function airportForSlot(slot) {
  return state[`${slot}Airport`];
}

/**
 * 功能：处理 `airportEmptyText` 对应的业务逻辑。
 * 输入：slot。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function airportSlotDisplayLabel(slot) {
  if (slot === "alternate") {
    return tFallback("airport.slot.alternate", {}, "备降", "ALTN");
  }
  return t(AIRPORT_SLOT_LABELS[slot]);
}

function airportEmptyText(slot) {
  if (slot === "manual") {
    return t("airport.empty.manual");
  }
  return t("airport.empty.slot", { slot: airportSlotDisplayLabel(slot) });
}

/**
 * 功能：更新 `updateAirportTabs` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function updateAirportTabs() {
  const hasAlternate = Boolean(state.alternateAirport);
  if (elements.alternateAirportTab) {
    elements.alternateAirportTab.classList.toggle("hidden", !hasAlternate);
  }
  if (elements.airportSlotTabs) {
    elements.airportSlotTabs.style.gridTemplateColumns = hasAlternate ? "repeat(4, minmax(0, 1fr))" : "";
  }
  AIRPORT_SLOTS.forEach((slot) => {
    const button = elements[`${slot}AirportTab`];
    if (!button) {
      return;
    }
    const airport = airportForSlot(slot);
    button.classList.toggle("active", state.activeAirportSlot === slot);
    button.setAttribute("aria-selected", String(state.activeAirportSlot === slot));
    button.innerHTML = `
      <span>${escapeHtml(airportSlotDisplayLabel(slot))}</span>
      <strong>${escapeHtml(airport?.airport_identifier || "----")}</strong>
    `;
  });
}

/**
 * 功能：更新 `updateAirportPanelVisibility` 对应的业务逻辑。
 * 输入：无。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function updateAirportPanelVisibility() {
  const activeSlot = AIRPORT_SLOTS.includes(state.activeAirportSlot) ? state.activeAirportSlot : "departure";
  state.activeAirportSlot = activeSlot;
  const activeAirport = airportForSlot(activeSlot);
  updateAirportTabs();
  AIRPORT_SLOTS.forEach((slot) => {
    const panel = document.querySelector(`#${slot}AirportDetails`);
    panel?.classList.toggle("hidden", slot !== activeSlot || !activeAirport);
  });
  elements.airportEmpty.textContent = airportEmptyText(activeSlot);
  elements.airportEmpty.classList.toggle("hidden", Boolean(activeAirport));
  elements.airportPanels.classList.toggle("hidden", !activeAirport);
}

/**
 * 功能：设置 `setActiveAirportSlot` 对应的业务逻辑。
 * 输入：slot。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function setActiveAirportSlot(slot) {
  if (!AIRPORT_SLOTS.includes(slot)) {
    return;
  }
  if (state.procedureOverview && state.procedureOverview.slot !== slot) {
    clearProcedureOverview({ announce: false });
  }
  state.activeAirportSlot = slot;
  updateAirportPanelVisibility();
}

/**
 * 功能：加载 `loadAirport` 对应的业务逻辑。
 * 输入：ident。
 * 输出：Promise，解析为函数处理结果。
 */
async function loadAirport(ident) {
  return loadAirportIntoPanel(ident, "departure");
}

function renderAirportPayload(prefix, payload) {
  if (!payload?.airport) {
    return;
  }
  const airport = payload.airport;
  elements[`${prefix}AirportIdent`].textContent = airport.airport_identifier;
  elements[`${prefix}AirportName`].textContent = airport.airport_name || t("airport.unnamed");
  elements[`${prefix}AirportMeta`].textContent = [
    `${formatCoord(airport.airport_ref_latitude, ["N", "S"])}`,
    `${formatCoord(airport.airport_ref_longitude, ["E", "W"])}`,
    `${t("airport.elevation")} ${airport.elevation ?? "--"} ft`,
    `TA ${airport.transition_altitude ?? "--"}`,
  ].join("  •  ");

  renderAirportMetarCard(prefix);
  const metar = getCachedAirportMetar(airport.airport_identifier);
  const bestRunway = findBestHeadwindRunwayIdent(payload.runways || [], metar);
  renderList(elements[`${prefix}RunwayList`], payload.runways || [], (item) => {
    const row = rowTemplate(
      item.runway_identifier,
      `${item.runway_length ?? "--"} x ${item.runway_width ?? "--"} ft  •  ${t("airport.magneticBearing")} ${item.runway_magnetic_bearing ?? "--"}°  •  ${t("airport.surface")} ${item.surface_code ?? "--"}`,
    );
    const wind = computeRunwayWindCompat(item.runway_magnetic_bearing ?? item.runway_true_bearing, metar);
    if (wind?.valid) {
      const id = String(item.runway_identifier || "").toUpperCase();
      const isBest = Boolean(bestRunway && id === bestRunway);
      const tag = document.createElement("span");
      tag.className = [
        "runway-wind-tag",
        (wind.favorable && (!bestRunway || isBest)) ? "is-favorable" : "",
        wind.isTailwind ? "is-tailwind" : "",
      ].filter(Boolean).join(" ");
      tag.textContent = wind.label;
      row.querySelector(".list-title")?.appendChild(tag);
      if (isBest) {
        row.classList.add("is-favorable-runway");
      }
    }
    return row;
  }, { className: "runway-list-table" });
  renderCompactCommunications(elements[`${prefix}CommList`], payload.communications || []);

  populateRunwayFilter(prefix, payload.runways || []);
  rerenderProcedureLists(prefix, airport.airport_identifier);
}

/**
 * 功能：加载 `loadAirportIntoPanel` 对应的业务逻辑。
 * 输入：ident、slot、options。
 * 输出：Promise，解析为函数处理结果。
 */
async function loadAirportIntoPanel(ident, slot, options = {}) {
  const prefix = AIRPORT_SLOTS.includes(slot) ? slot : "departure";
  state.airportRequests.get(prefix)?.abort();
  cancelPendingPointFocus(prefix);
  throwIfAborted(options.signal);
  const controller = new AbortController();
  state.airportRequests.set(prefix, controller);
  const abort = () => controller.abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  let payload;
  try {
    payload = await fetchJson(`/api/airport/${encodeURIComponent(ident)}`, { signal: controller.signal });
    throwIfAborted(controller.signal);
  } finally {
    options.signal?.removeEventListener("abort", abort);
    if (state.airportRequests.get(prefix) === controller) state.airportRequests.delete(prefix);
  }
  return applyAirportToPanel(payload, prefix, options);
}

async function applyAirportToPanel(payload, prefix, options = {}) {
  if (
    state.procedureOverview?.slot === prefix
    && state.procedureOverview.airport !== payload.airport.airport_identifier
  ) {
    clearProcedureOverview({ announce: false });
  }
  state[`${prefix}Airport`] = payload.airport;
  state.airportProcedureData[prefix] = payload.procedures;
  state.airportPayloads[prefix] = payload;
  syncAirportCalculateRefs();
  renderAirportPayload(prefix, payload);
  if (options.activate !== false) {
    setActiveAirportSlot(prefix);
  } else {
    updateAirportTabs();
  }

  const airportPoint = {
    ident: payload.airport.airport_identifier,
    kind: "airport",
    lat: payload.airport.airport_ref_latitude,
    lon: payload.airport.airport_ref_longitude,
    label: payload.airport.airport_name,
  };
  if (options.focusMap) {
    const focusPromise = flyToStablePointMarker(airportPoint, Number(options.focusZoom) || 8, { slot: prefix });
    if (options.awaitFocus) {
      await focusPromise;
    }
  } else {
    cancelPendingPointFocus(prefix);
    drawAirportSlotMarker(prefix, airportPoint);
  }
  renderAlternateLeg();
  renderEtopsCircles();
  if (prefix === "alternate") {
    scheduleCalculateRender();
  }

  // Silently hydrate live METAR/TAF + runway wind components (never throws or blocks offline).
  const loadedIdent = payload.airport.airport_identifier;
  fetchAirportMetar(loadedIdent).then((metar) => {
    if (!metar?.available) return;
    if (state[`${prefix}Airport`]?.airport_identifier !== loadedIdent) return;
    renderAirportPayload(prefix, state.airportPayloads[prefix]);
  });

  return payload;
}

/**
 * 功能：执行 `populateRunwayFilter` 对应的业务逻辑。
 * 输入：prefix、runways。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function populateRunwayFilter(prefix, runways) {
  const options = ["ALL", ...new Set(runways.map((item) => item.runway_identifier).filter(Boolean))];
  state.runwayButtonOptions[prefix] = options;
  state.selectedRunways[prefix] = normalizeRunwayChoice(prefix, state.selectedRunways[prefix]);
  renderRunwayButtons(prefix);
}

/**
 * 功能：执行 `rerenderProcedureLists` 对应的业务逻辑。
 * 输入：prefix、ident。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function rerenderProcedureLists(prefix, ident) {
  const procedures = state.airportProcedureData[prefix];
  if (!procedures) {
    return;
  }
  renderProcedureList(elements[`${prefix}SidList`], procedures.sid, "sid", ident, prefix);
  renderProcedureList(elements[`${prefix}StarList`], procedures.star, "star", ident, prefix);
  renderProcedureList(elements[`${prefix}ApproachList`], procedures.approach, "approach", ident, prefix);
  syncProcedureOverviewHeadings();
}

function procedureOverviewMatches(overview, slot, type, airport = null) {
  return Boolean(
    overview
    && overview.slot === slot
    && overview.type === type
    && (!airport || overview.airport === airport)
  );
}

function syncProcedureOverviewHeadings() {
  elements.procedureOverviewButtons.forEach((button) => {
    const slot = button.dataset.procedureOverviewSlot;
    const type = button.dataset.procedureOverviewType;
    const airport = airportForSlot(slot)?.airport_identifier || "";
    const runway = state.selectedRunways[slot] || "ALL";
    const active = procedureOverviewMatches(state.procedureOverview, slot, type, airport);
    const loading = active && state.procedureOverview.loading;
    const needsRunway = !airport || runway === "ALL";
    button.classList.toggle("active", active);
    button.classList.toggle("is-loading", loading);
    button.classList.toggle("requires-runway", needsRunway);
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-busy", String(Boolean(loading)));
    button.setAttribute("aria-disabled", String(needsRunway));
    const typeLabel = procedureTypeLabel(type);
    const label = active
      ? t("procedure.overview.close", { type: typeLabel })
      : needsRunway
        ? t("procedure.overview.selectRunway", { type: typeLabel })
        : t("procedure.overview.open", { type: typeLabel, runway });
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
  });
}

function syncProcedureOverviewGroupState() {
  document.querySelectorAll(".procedure-group[data-procedure-type]").forEach((group) => {
    const active = state.procedureOverview;
    group.classList.toggle(
      "is-preview-scope",
      Boolean(
        active
        && active.slot === group.dataset.procedureSlot
        && active.type === group.dataset.procedureType
        && active.airport === group.dataset.procedureAirport
        && active.groupIdentifier === group.dataset.procedureGroup
      ),
    );
  });
}

function collapseProcedureOverviewGroups(slot, type, airport) {
  document.querySelectorAll(".procedure-group[data-procedure-type]").forEach((group) => {
    if (
      group.dataset.procedureSlot === slot
      && group.dataset.procedureType === type
      && group.dataset.procedureAirport === airport
      && group.open
    ) {
      group.open = false;
    }
  });
}

function clearProcedureOverview(options = {}) {
  const previous = state.procedureOverview;
  state.procedureOverviewRequestVersion += 1;
  state.procedureOverviewAbortController?.abort();
  state.procedureOverviewAbortController = null;
  state.procedureOverview = null;
  procedureOverviewWorlds = "";
  procedureOverviewLayerGroup.clearLayers();
  if (previous) {
    scheduleRouteLabelRender();
    invalidateNavLayout();
  }
  syncProcedureOverviewHeadings();
  syncProcedureOverviewGroupState();
  updateTrackHistoryControlState();
  if (options.announce && previous) {
    setStatus(t("procedure.overview.close", { type: procedureTypeLabel(previous.type) }));
  }
}

function procedureOverviewCacheKey(type, airport, items) {
  const signature = items
    .map((item) => [
      String(item.procedure_identifier || "").toUpperCase(),
      normalizeTransition(item.transition_identifier).toUpperCase(),
      procedureGroupIdentifier(type, item),
    ].join("|"))
    .sort()
    .join(";");
  return `${String(type).toUpperCase()}|${String(airport).toUpperCase()}|${signature}`;
}

function rememberProcedureOverviewPayload(key, payload) {
  if (state.procedureOverviewCache.has(key)) {
    state.procedureOverviewCache.delete(key);
  }
  state.procedureOverviewCache.set(key, payload);
  while (state.procedureOverviewCache.size > PROCEDURE_OVERVIEW_CACHE_LIMIT) {
    state.procedureOverviewCache.delete(state.procedureOverviewCache.keys().next().value);
  }
}

async function loadProcedureOverviewPayload(type, airport, items, options = {}) {
  const key = procedureOverviewCacheKey(type, airport, items);
  const cached = state.procedureOverviewCache.get(key);
  if (cached) {
    return cached;
  }
  const procedures = items.map((item) => ({
    procedure_identifier: item.procedure_identifier,
    transition_identifier: normalizeTransition(item.transition_identifier),
    group_identifier: procedureGroupIdentifier(type, item),
  }));
  const payload = await fetchJson(
    `/api/procedure-preview/${encodeURIComponent(type)}/${encodeURIComponent(airport)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ procedures }),
      signal: options.signal,
    },
  );
  rememberProcedureOverviewPayload(key, payload);
  return payload;
}

function procedureOverviewColor(identifier) {
  const text = String(identifier || "").toUpperCase();
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash * 31) + text.charCodeAt(index)) >>> 0;
  }
  return PROCEDURE_OVERVIEW_COLORS[hash % PROCEDURE_OVERVIEW_COLORS.length];
}

function procedureOverviewLatLngs(path, referenceLon = null) {
  return unwrapLatLngSequence(path, referenceLon);
}

function procedureOverviewAnchor(item, type, groupIdentifier, referenceLon = null) {
  const waypoints = (item.waypoints || []).flatMap((waypoint) => {
    const lat = Number(waypoint?.lat);
    const rawLon = Number(waypoint?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(rawLon)) {
      return [];
    }
    const lon = Number.isFinite(referenceLon) ? unwrapLongitudeNear(rawLon, referenceLon) : rawLon;
    return [{
      identifier: String(waypoint.identifier || "").toUpperCase(),
      lat,
      lon,
    }];
  });
  const exact = waypoints.find((waypoint) => waypoint.identifier === groupIdentifier);
  if (exact) {
    return L.latLng(exact.lat, exact.lon);
  }
  const runway = waypoints.find((waypoint) => waypoint.identifier.startsWith("RW"));
  const fallback = type === "star"
    ? waypoints[0]
    : type === "approach"
      ? (runway || waypoints.at(-1))
      : waypoints.at(-1);
  return fallback ? L.latLng(fallback.lat, fallback.lon) : null;
}

function addProcedureOverviewPath(path, color, options = {}) {
  const latlngs = procedureOverviewLatLngs(path, options.referenceLon ?? null);
  if (latlngs.length < 2) {
    return latlngs;
  }
  const focused = Boolean(options.focused);
  const dashArray = options.missed ? "6 7" : null;
  const worldOffsets = options.worldOffsets || [0];
  worldOffsets.forEach((offset) => {
    const shifted = shiftLatLngsLongitude(latlngs, offset);
    L.polyline(shifted, {
      pane: "routePane",
      renderer: procedureOverviewRenderer,
      color: "#102335",
      weight: routeStrokeWeight(focused ? 7.2 : 6.2),
      opacity: focused ? 0.72 : 0.56,
      dashArray,
      interactive: false,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(procedureOverviewLayerGroup);
    L.polyline(shifted, {
      pane: "routePane",
      renderer: procedureOverviewRenderer,
      color,
      weight: routeStrokeWeight(focused ? 4.5 : 3.7),
      opacity: focused ? 1 : 0.92,
      dashArray,
      interactive: false,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(procedureOverviewLayerGroup);
  });
  return latlngs;
}

function addProcedureOverviewWaypoint(latlng, color, focused, worldOffsets = [0]) {
  worldOffsets.forEach((offset) => {
    L.circleMarker([latlng[0], latlng[1] + offset], {
      pane: "routePane",
      renderer: procedureOverviewRenderer,
      radius: compactPhoneValue(focused ? 4.8 : 3.8, 0.78, 3),
      color: "#fff8ce",
      weight: compactPhoneValue(1.8, 0.8, 1.2),
      opacity: 0.98,
      fillColor: color,
      fillOpacity: 0.95,
      interactive: false,
    }).addTo(procedureOverviewLayerGroup);
  });
}

function addProcedureOverviewLabel(groupIdentifier, labelData, focused, worldOffset = 0) {
  if (!labelData?.latlng) {
    return;
  }
  const maxNames = focused ? 8 : 5;
  const names = labelData.names.slice(0, maxNames);
  const remaining = Math.max(0, labelData.names.length - names.length);
  const tags = names.map((item) => `
    <span style="--procedure-overview-color:${escapeHtml(item.color)}">${escapeHtml(item.name)}</span>
  `).join("");
  const more = remaining
    ? `<span class="procedure-overview-label-more">+${escapeHtml(remaining)}</span>`
    : "";
  const icon = L.divIcon({
    className: "procedure-overview-label-icon",
    iconSize: [1, 1],
    iconAnchor: [0, 0],
    html: `
      <div class="procedure-overview-map-label${focused ? " is-focused" : ""}">
        <strong>${escapeHtml(groupIdentifier)}</strong>
        <div>${tags}${more}</div>
      </div>
    `,
  });
  return L.marker([labelData.latlng.lat, labelData.latlng.lng + worldOffset], {
    pane: "labelPane",
    icon,
    interactive: false,
    keyboard: false,
  }).addTo(procedureOverviewLayerGroup);
}

function drawProcedureOverview(options = {}) {
  const overview = state.procedureOverview;
  if (!overview?.payload) {
    return;
  }
  procedureOverviewLayerGroup.clearLayers();
  overview.cards = [];
  const focused = Boolean(overview.groupIdentifier);
  const procedures = (overview.payload.procedures || []).filter((item) => (
    !focused || String(item.group_identifier || "").toUpperCase() === overview.groupIdentifier
  ));
  if (!procedures.length) {
    setStatus(t("procedure.overview.empty", { type: procedureTypeLabel(overview.type) }), true);
    syncProcedureOverviewHeadings();
    syncProcedureOverviewGroupState();
    updateTrackHistoryControlState();
    return;
  }

  const slotAirport = airportForSlot(overview.slot);
  const anchorLon = Number(slotAirport?.airport_ref_longitude);
  const referenceLon = Number.isFinite(anchorLon) ? anchorLon : null;
  const worldOffsets = worldCopyOffsetsForBounds(currentMapBounds(0, 0.2));
  if (!worldOffsets.includes(0)) {
    worldOffsets.unshift(0);
  }
  procedureOverviewWorlds = worldCopyOffsetsForBounds(currentMapBounds(0, 0.2)).join();

  const bounds = L.latLngBounds([]);
  const waypointKeys = new Set();
  const labels = new Map();
  procedures.forEach((item) => {
    const procedure = String(item.procedure_identifier || "").toUpperCase();
    const transition = normalizeTransition(item.transition_identifier).toUpperCase();
    const groupIdentifier = String(item.group_identifier || t("procedure.group.other")).toUpperCase();
    const color = procedureOverviewColor(`${procedure}|${transition}`);
    const primaryPath = overview.type === "approach" ? item.primary_path : item.path;
    const primaryLatLngs = addProcedureOverviewPath(primaryPath, color, { focused, referenceLon, worldOffsets });
    primaryLatLngs.forEach((latlng) => bounds.extend(latlng));
    if (overview.type === "approach") {
      const missedRef = primaryLatLngs.length ? primaryLatLngs.at(-1)[1] : referenceLon;
      const missedLatLngs = addProcedureOverviewPath(item.missed_path, color, {
        focused, missed: true, referenceLon: missedRef, worldOffsets,
      });
      missedLatLngs.forEach((latlng) => bounds.extend(latlng));
    }

    (item.waypoints || []).forEach((waypoint) => {
      const lat = Number(waypoint?.lat);
      const rawLon = Number(waypoint?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(rawLon)) {
        return;
      }
      const lon = referenceLon !== null ? unwrapLongitudeNear(rawLon, referenceLon) : rawLon;
      const identifier = String(waypoint.identifier || "").toUpperCase();
      const key = `${identifier}|${lat.toFixed(6)}|${normalizeLongitude(lon).toFixed(6)}`;
      if (!waypointKeys.has(key)) {
        waypointKeys.add(key);
        addProcedureOverviewWaypoint([lat, lon], color, focused, worldOffsets);
      }
      bounds.extend([lat, lon]);
    });

    if (!labels.has(groupIdentifier)) {
      labels.set(groupIdentifier, {
        latlng: procedureOverviewAnchor(item, overview.type, groupIdentifier, referenceLon),
        names: [],
        nameKeys: new Set(),
      });
    }
    const labelData = labels.get(groupIdentifier);
    if (!labelData.latlng) {
      labelData.latlng = procedureOverviewAnchor(item, overview.type, groupIdentifier, referenceLon);
    }
    if (!labelData.nameKeys.has(procedure)) {
      labelData.nameKeys.add(procedure);
      labelData.names.push({ name: procedure, color });
    }
  });

  labels.forEach((labelData, groupIdentifier) => {
    worldOffsets.forEach((offset) => {
      const card = addProcedureOverviewLabel(groupIdentifier, labelData, focused, offset);
      if (card) overview.cards.push(card);
    });
  });
  scheduleRouteLabelRender();
  invalidateNavLayout();
  if (!options.skipFitBounds && bounds.isValid()) {
    markRouteViewportIntent("focused");
    state.programmaticMapViewUntil = performance.now() + 1400;
    const paddedBounds = bounds.pad(focused ? 0.12 : 0.08);
    map.fitBounds(paddedBounds, {
      animate: true,
      duration: 0.42,
      padding: compactPhoneSize(focused ? [30, 30] : [24, 24]),
      maxZoom: focused ? 10 : 9,
    });
  }
  syncProcedureOverviewHeadings();
  syncProcedureOverviewGroupState();
  updateTrackHistoryControlState();
  if (!options.skipFitBounds) {
    const statusKey = focused ? "procedure.overview.groupReady" : "procedure.overview.ready";
    setStatus(t(statusKey, {
      airport: overview.airport,
      runway: overview.runway,
      group: overview.groupIdentifier || "",
      count: formatCount(procedures.length),
      type: procedureTypeLabel(overview.type),
    }), false, "success");
  }
}

async function activateProcedureOverview(slot, type, options = {}) {
  const airport = airportForSlot(slot)?.airport_identifier || "";
  const runway = state.selectedRunways[slot] || "ALL";
  if (!airport || runway === "ALL") {
    const message = t("procedure.overview.selectRunway", { type: procedureTypeLabel(type) });
    setStatus(message, true);
    renderSelectionMessage(message);
    return;
  }
  if (!options.force && procedureOverviewMatches(state.procedureOverview, slot, type, airport)) {
    clearProcedureOverview({ announce: true });
    return;
  }

  const items = filteredProcedureItems(slot, type);
  if (!items.length) {
    const message = t("procedure.overview.empty", { type: procedureTypeLabel(type) });
    setStatus(message, true);
    renderSelectionMessage(message);
    return;
  }

  clearProcedureOverview({ announce: false });
  collapseProcedureOverviewGroups(slot, type, airport);
  const requestVersion = (state.procedureOverviewRequestVersion += 1);
  const controller = new AbortController();
  state.procedureOverviewAbortController = controller;
  state.procedureOverview = {
    slot,
    type,
    airport,
    runway,
    groupIdentifier: null,
    loading: true,
    payload: null,
    requestVersion,
  };
  procedureOverviewLayerGroup.clearLayers();
  syncProcedureOverviewHeadings();
  syncProcedureOverviewGroupState();
  updateTrackHistoryControlState();
  setStatus(t("procedure.overview.loading", {
    airport,
    runway,
    type: procedureTypeLabel(type),
  }), false, "progress");

  try {
    const payload = await loadProcedureOverviewPayload(type, airport, items, { signal: controller.signal });
    if (state.procedureOverviewRequestVersion !== requestVersion || state.procedureOverview?.requestVersion !== requestVersion) {
      return;
    }
    state.procedureOverview.loading = false;
    state.procedureOverview.payload = payload;
    state.procedureOverviewAbortController = null;
    drawProcedureOverview();
  } catch (error) {
    if (isAbortError(error) || state.procedureOverviewRequestVersion !== requestVersion) {
      return;
    }
    clearProcedureOverview({ announce: false });
    const message = t("procedure.overview.failed", { type: procedureTypeLabel(type) });
    setStatus(message, true);
    renderSelectionMessage(message);
  }
}

function handleProcedureOverviewGroupToggle({ slot, type, airport, identifier, open }) {
  const overview = state.procedureOverview;
  if (!procedureOverviewMatches(overview, slot, type, airport)) {
    return;
  }
  if (open) {
    overview.groupIdentifier = identifier;
  } else if (overview.groupIdentifier === identifier) {
    overview.groupIdentifier = null;
  } else {
    return;
  }
  if (overview.payload) {
    drawProcedureOverview();
  } else {
    syncProcedureOverviewGroupState();
  }
}

/**
 * 功能：处理 `procedureCacheKey` 对应的业务逻辑。
 * 输入：type、airport、procedure、transition。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function procedureCacheKey(type, airport, procedure, transition) {
  return [type, airport, procedure, transition].map((item) => String(item || "").toUpperCase()).join("|");
}

/**
 * 功能：执行 `rememberProcedurePayload` 对应的业务逻辑。
 * 输入：key、payload。
 * 输出：函数处理结果，或对应的界面/地图副作用。
 */
function rememberProcedurePayload(key, payload) {
  if (state.procedureCache.has(key)) {
    state.procedureCache.delete(key);
  }
  state.procedureCache.set(key, payload);
  while (state.procedureCache.size > PROCEDURE_CACHE_LIMIT) {
    state.procedureCache.delete(state.procedureCache.keys().next().value);
  }
}

/**
 * 功能：加载 `loadProcedurePayload` 对应的业务逻辑。
 * 输入：type、airport、procedure、transition、options。
 * 输出：Promise，解析为函数处理结果。
 */
async function loadProcedurePayload(type, airport, procedure, transition, options = {}) {
  const key = procedureCacheKey(type, airport, procedure, transition);
  const cached = state.procedureCache.get(key);
  if (cached) {
    return cached;
  }
  const payload = await fetchJson(
    `/api/procedure/${type}/${encodeURIComponent(airport)}/${encodeURIComponent(procedure)}/${encodeURIComponent(transition)}`,
    { signal: options.signal },
  );
  rememberProcedurePayload(key, payload);
  return payload;
}

function drawManualProcedurePreview(preview, options = {}) {
  if (!preview?.payload) {
    manualProcedurePreviewLayerGroup.clearLayers();
    return;
  }
  const points = (preview.payload.items || []).filter(
    (item) => item.waypoint_latitude !== null && item.waypoint_longitude !== null,
  );
  if (!points.length) {
    manualProcedurePreviewLayerGroup.clearLayers();
    return;
  }
  if (preview.type === "approach") {
    drawApproach(preview.payload.primary_path, preview.payload.missed_path, points, {
      skipFitBounds: options.skipFitBounds,
      layerGroup: manualProcedurePreviewLayerGroup,
    });
  } else {
    drawProcedure(
      preview.type,
      preview.payload.path,
      points,
      preview.type === "sid" ? MAP_COLORS.sid : MAP_COLORS.star,
      {
        skipFitBounds: options.skipFitBounds,
        layerGroup: manualProcedurePreviewLayerGroup,
      },
    );
  }
}

function clearManualProcedurePreview(options = {}) {
  const previous = state.manualProcedurePreview;
  state.manualProcedurePreviewVersion += 1;
  state.manualProcedurePreview = null;
  manualProcedurePreviewLayerGroup.clearLayers();
  if (
    !options.silent
    && previous
    && state.activeSelectionProcedure?.type === previous.type
    && state.activeSelectionProcedure?.airport === previous.airport
    && state.activeSelectionProcedure?.procedure === previous.procedure
    && state.activeSelectionProcedure?.transition === previous.transition
  ) {
    renderSelectionMessage(t("selection.chooseProcedure"));
  }
  syncProcedureListSelection();
  updateTrackHistoryControlState();
}

/**
 * 功能：仅在地图预览与详情表中展示手动机场程序，绝不覆写全局主航路 `state.selectedProcedures` 与 Calc 约束。
 * 输入：type、airport、procedure、transition、options。
 * 输出：Promise。
 */
async function previewManualProcedure(type, airport, procedure, transition, options = {}) {
  const requestVersion = (state.manualProcedurePreviewVersion += 1);
  try {
    const payload = await loadProcedurePayload(type, airport, procedure, transition, { signal: options.signal });
    throwIfAborted(options.signal);
    if (state.manualProcedurePreviewVersion !== requestVersion) {
      return;
    }
    const points = (payload.items || []).filter(
      (item) => item.waypoint_latitude !== null && item.waypoint_longitude !== null,
    );
    if (!points.length) {
      renderSelectionMessage(t("procedure.noDrawable", { procedure, transition }));
      return;
    }
    const preview = { type, airport, procedure, transition, payload };
    state.manualProcedurePreview = preview;
    drawManualProcedurePreview(preview, { skipFitBounds: options.skipFitBounds });
    applyMapOverlayVisibility();
    syncProcedureListSelection();
    updateTrackHistoryControlState();
    if (!options.silent) {
      renderProcedureSelectionTable(type, airport, procedure, transition, payload);
    }
  } catch (error) {
    if (state.manualProcedurePreviewVersion !== requestVersion) {
      return;
    }
    renderSelectionMessage(t("procedure.loadFailed", { type: procedureTypeLabel(type), procedure, transition }));
    throw error;
  }
}

/**
 * 功能：执行 `previewProcedure` 对应的业务逻辑。
 * 输入：type、airport、procedure、transition、options。
 * 输出：Promise，解析为函数处理结果。
 */
async function previewProcedure(type, airport, procedure, transition, options = {}) {
  if (options.slot === "manual") {
    return previewManualProcedure(type, airport, procedure, transition, options);
  }
  const source = options.source || "manual";
  const requestVersion = (state.procedureRequestVersion[type] += 1);
  try {
    const payload = await loadProcedurePayload(type, airport, procedure, transition, { signal: options.signal });
    throwIfAborted(options.signal);
    if (state.procedureRequestVersion[type] !== requestVersion) {
      return;
    }
    const points = payload.items.filter((item) => item.waypoint_latitude !== null && item.waypoint_longitude !== null);
    if (!points.length) {
      renderSelectionMessage(t("procedure.noDrawable", { procedure, transition }));
      return;
    }

    if (options.recordHistory !== false && source !== "auto") {
      pushDrawingUndoState();
    }
    procedureLayerGroups[type].clearLayers();
    state.procedureVisualLayers[type] = null;
    state.selectedProcedurePayloads[type] = null;
    state.selectedProcedures[type] = null;
    if (type === "approach") {
      drawApproach(payload.primary_path, payload.missed_path, points, {
        skipFitBounds: options.skipFitBounds,
      });
    } else {
      drawProcedure(type, payload.path, points, type === "sid" ? MAP_COLORS.sid : MAP_COLORS.star, {
        skipFitBounds: options.skipFitBounds,
      });
    }
    state.selectedProcedurePayloads[type] = payload;
    state.selectedProcedures[type] = {
      airport,
      procedure,
      transition,
      source,
    };
    if (!options.deferUI) {
      renderSelectedProcedures();
      updateTrackHistoryControlState();
      syncProcedureListSelection();

      if (!options.silent) {
        renderProcedureSelectionTable(type, airport, procedure, transition, payload);
      }
    }
    if (!options.deferCalculate) {
      scheduleCalculateRender(80);
    }
  } catch (error) {
    if (state.procedureRequestVersion[type] !== requestVersion) {
      return;
    }
    renderSelectionMessage(t("procedure.loadFailed", { type: procedureTypeLabel(type), procedure, transition }));
    throw error;
  }
}

/**
 * 功能：应用 `applyAutoSelectedProcedures` 对应的业务逻辑。
 * 输入：selectedProcedures、options。
 * 输出：Promise，解析为函数处理结果。
 */
async function applyAutoSelectedProcedures(selectedProcedures = {}, options = {}) {
  clearAllProcedures({ recordHistory: false, deferCalculate: true });
  const order = ["sid", "star", "approach"];
  for (const type of order) {
    throwIfAborted(options.signal);
    const item = selectedProcedures[type];
    if (!item) {
      continue;
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await previewProcedure(type, item.airport, item.procedure, item.transition, {
          source: "auto",
          silent: true,
          skipFitBounds: true,
          deferUI: true,
          deferCalculate: true,
          signal: options.signal,
        });
        break;
      } catch (error) {
        if (isAbortError(error)) {
          throw error;
        }
        if (attempt === 0) {
          await new Promise((resolve) => window.requestAnimationFrame(resolve));
        }
      }
    }
  }
  renderSelectedProcedures();
  syncProcedureListSelection();
  updateTrackHistoryControlState();
  if (Object.keys(selectedProcedures).length) {
    const selectedType = ["approach", "star", "sid"].find((type) => state.selectedProcedures[type]);
    if (selectedType) {
      await showSelectedProcedureDetails(selectedType);
    } else {
      renderSelectionMessage(t("procedure.autoLoaded"));
    }
  } else {
    renderSelectionMessage(t("selection.chooseProcedure"));
  }
  scheduleCalculateRender(80);
}

/**
 * 功能：应用 `applyRoutePayload` 对应的业务逻辑。
 * 输入：payload、departure、arrival、options。
 * 输出：Promise，解析为函数处理结果。
 */
async function applyRoutePayload(payload, departure, arrival, options = {}) {
  throwIfAborted(options.signal);
  clearProcedureOverview({ announce: false });
  state.selectedRunways.departure = payload.selected_runways?.departure || state.selectedRunways.departure || "ALL";
  state.selectedRunways.arrival = payload.selected_runways?.arrival || state.selectedRunways.arrival || "ALL";
  // 路由解析完成后先呈现本地主航路；机场详情、Procedure 与在线增强
  // 随后补齐，避免冷启动时用户在数秒数据库/叠加层工作期间看不到结果。
  const routeLayerKind = normalizeRouteLayerKind(options.routeLayerKind || inferRouteLayerKind(payload));
  if (options.recordHistory !== false) {
    pushDrawingUndoState();
  }
  if (!options.trackMatch) clearMatchRestore();
  if (state.fr24TrackPayload?.planned && (
    state.currentRouteAirports?.departure !== departure || state.currentRouteAirports?.arrival !== arrival
  )) {
    clearFR24TrackDrawing({ recordHistory: false });
  }
  drawRoute(payload, { routeLayerKind });
  renderLegs(payload.legs || []);
  elements.routeInput.value = routeStringFromPayload(payload);
  state.lastRouteWasGenerated = Boolean(payload.generated);
  state.lastGeneratedRouteDisplay = payload.generated ? routeStringFromPayload(payload).toUpperCase() : "";
  state.currentRoutePayload = cloneJSON(payload);
  flightLog?.planChanged();
  state.telemetryRouteProgressNm = null;
  state.currentRouteAirports = { departure, arrival };
  state.currentRouteLayerKind = routeLayerKind;
  scheduleCalculateRender();

  await Promise.all(["departure", "arrival"].map(async slot => {
    const endpoint = payload[slot];
    if (endpoint?.kind && endpoint.kind !== "airport") {
      clearAirportDetails(slot, endpoint);
      return;
    }
    try {
      await loadAirportIntoPanel(slot === "departure" ? departure : arrival, slot, { signal: options.signal });
    } catch (error) {
      if (!isAbortError(error)) clearAirportDetails(slot, endpoint);
    }
  }));
  throwIfAborted(options.signal);
  state.scheduleWorkspaceSave?.();
  setActiveAirportSlot("departure");
  renderRunwayButtons("departure");
  renderRunwayButtons("arrival");
  if (state.departureAirport) {
    rerenderProcedureLists("departure", state.departureAirport.airport_identifier);
  }
  if (state.arrivalAirport) {
    rerenderProcedureLists("arrival", state.arrivalAirport.airport_identifier);
  }
  await applyAutoSelectedProcedures(payload.selected_procedures || {}, { signal: options.signal });
  if (state.alternateAirport) {
    drawAirportSlotMarker("alternate", {
      ident: state.alternateAirport.airport_identifier,
      kind: "airport",
      lat: state.alternateAirport.airport_ref_latitude,
      lon: state.alternateAirport.airport_ref_longitude,
      label: state.alternateAirport.airport_name,
    });
  }
  renderWaypointEditor();
  renderAlternateLeg();
  renderEtopsCircles();
  scheduleRouteAutoFitAfterLayout(180);
  updateTrackHistoryControlState();
}

/**
 * 功能：构建 `buildRoute` 对应的业务逻辑。
 * 输入：options。
 * 输出：Promise，解析为函数处理结果。
 */
async function buildRoute(options = {}) {
  hideSearchResults();
  const departure = elements.departureInput.value.trim().toUpperCase();
  const arrival = elements.arrivalInput.value.trim().toUpperCase();
  const inputRoute = elements.routeInput.value.trim().toUpperCase();
  const shouldForceAuto =
    options.forceAuto ||
    (state.lastGeneratedRouteDisplay && inputRoute === state.lastGeneratedRouteDisplay);
  const route = shouldForceAuto ? "" : inputRoute;
  const departureRunway = state.selectedRunways.departure || "ALL";
  const arrivalRunway = state.selectedRunways.arrival || "ALL";
  const avoidQuery = state.avoidFixes.length
    ? `&avoid=${encodeURIComponent(state.avoidFixes.join(","))}`
    : "";

  if (!departure || !arrival) {
    setStatus(t("route.needAirports"), true);
    return;
  }

  // A previous fly-to or animated pan must not finish after the new route
  // has fitted its own bounds. Otherwise its stale destination can clip the
  // newly calculated route on a phone's compact map.
  if (map._animatingZoom || map._panAnim?._inProgress) {
    map.stop();
    finishNavigationIfIdle();
  }

  const controller = beginRouteOperation(t("route.operation.resolve"));
  setStatus(t("route.parsing"), false, "progress");
  try {
    const payload = await fetchJson(
      `/api/route/resolve?departure=${encodeURIComponent(departure)}&arrival=${encodeURIComponent(arrival)}&route=${encodeURIComponent(route)}&departure_runway=${encodeURIComponent(departureRunway)}&arrival_runway=${encodeURIComponent(arrivalRunway)}${avoidQuery}`,
      { signal: controller.signal },
    );
    throwIfAborted(controller.signal);
    const hasAutoWildcard = /(?:^|\s)\*{3}(?:\s|$)/.test(route);
    payload.selected_runways = payload.selected_runways || { departure: departureRunway, arrival: arrivalRunway };
    await applyRoutePayload(payload, departure, arrival, {
      signal: controller.signal,
      routeLayerKind: (!route || hasAutoWildcard || payload.generated) ? "route" : "manualRoute",
      recordHistory: options.recordHistory,
    });
    const alternateCode = elements.alternateInput?.value.trim().toUpperCase() || "";
    const loadedAlternate = state.alternateAirport?.airport_identifier?.toUpperCase() || "";
    if (alternateCode && alternateCode !== loadedAlternate) {
      await loadAirportIntoPanel(alternateCode, "alternate", {
        activate: false,
        focusMap: false,
        signal: controller.signal,
      }).catch(() => {});
    } else if (!alternateCode && loadedAlternate) {
      clearAirportDetails("alternate");
    }
    const statusText = payload.generated
      ? t("route.generatedStatus", {
          message: currentLanguage() === "zh-Hans" && payload.message ? payload.message : t("route.generatedFallback"),
          distance: Math.round(payload.distance_nm || 0),
        })
      : t("route.resolvedStatus", { count: payload.points.length });
    setStatus(statusText, false, "success");
    if (Array.isArray(payload.warnings) && payload.warnings.length) {
      showGlobalToast(String(payload.warnings[0]), "warning");
    }
  } catch (error) {
    if (isAbortError(error)) {
      setStatus(t("route.resolveStopped"));
    } else {
      setErrorStatus(error);
    }
  } finally {
    endRouteOperation(controller);
  }
}

// ============================================================================
// Phase 3: Plan Swap, Visual Waypoint Editor, Route Exchange, .simnav & SimBrief
// ============================================================================

const CUSTOM_COORD_PATTERN = /^(?:\d{4}[NS]\/?\d{5}[EW]|[NS]\d{4}[EW]\d{5}|\d{2}[NS]\d{3}[EW]|-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?)$/i;

function isLikelyAirwayToken(token) {
  const up = String(token || "").trim().toUpperCase();
  if (!up || up === "DCT" || up === "***") return false;
  if (CUSTOM_COORD_PATTERN.test(up)) return false;
  return /^[A-Z]{1,2}\d{1,4}[A-Z]?$/.test(up);
}

function tokenizeRouteInput() {
  const raw = String(elements.routeInput?.value || "").trim().toUpperCase();
  if (!raw) return [];
  return raw.split(/\s+/).filter(Boolean);
}

function getEditableWaypointEntries() {
  const tokens = tokenizeRouteInput();
  if (tokens.length) {
    const entries = [];
    tokens.forEach((token, tokenIndex) => {
      if (token === "DCT" || token === "***" || isLikelyAirwayToken(token)) return;
      entries.push({ ident: token, tokenIndex });
    });
    if (entries.length) return entries;
  }
  const points = state.currentRoutePayload?.points || [];
  if (points.length > 2) {
    return points.slice(1, -1).map((pt, idx) => ({
      ident: String(pt.ident || "").toUpperCase(),
      tokenIndex: idx,
      fromPayload: true,
    })).filter((entry) => entry.ident);
  }
  return [];
}

function writeRouteTokensAndReplan(tokens, { forceAuto = false } = {}) {
  const cleaned = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = String(tokens[i] || "").trim().toUpperCase();
    if (!tok) continue;
    if (tok === "DCT" && (cleaned.length === 0 || cleaned[cleaned.length - 1] === "DCT")) continue;
    cleaned.push(tok);
  }
  while (cleaned.length && (cleaned[0] === "DCT" || isLikelyAirwayToken(cleaned[0]))) {
    cleaned.shift();
  }
  while (cleaned.length && (cleaned[cleaned.length - 1] === "DCT" || isLikelyAirwayToken(cleaned[cleaned.length - 1]))) {
    cleaned.pop();
  }
  if (elements.routeInput) {
    elements.routeInput.value = cleaned.join(" ");
  }
  state.lastGeneratedRouteDisplay = "";
  state.lastRouteWasGenerated = false;
  renderWaypointEditor();
  const dep = elements.departureInput?.value.trim();
  const arr = elements.arrivalInput?.value.trim();
  if (dep && arr) {
    buildRoute({ forceAuto }).catch(setErrorStatus);
  }
}

function renderWaypointEditor() {
  const container = elements.waypointEditorChips;
  if (container) {
    const entries = getEditableWaypointEntries();
    if (!entries.length) {
      container.innerHTML = `<div class="helper-text">${escapeHtml(tFallback("plan.waypointEditor.empty", {}, "暂无航路点；可在地图弹窗点“+ 航路”或下方添加自定义经纬度航点。", "No enroute waypoints yet. Use '+ Route' on a map popup or add coordinates below."))}</div>`;
    } else {
      container.innerHTML = entries.map((entry, idx) => `
        <div class="waypoint-chip" data-wp-index="${idx}">
          <span class="waypoint-chip-ident">${escapeHtml(entry.ident)}</span>
          <button type="button" class="waypoint-chip-btn" data-wp-action="up" data-wp-index="${idx}" ${idx === 0 ? "disabled" : ""} aria-label="Up">↑</button>
          <button type="button" class="waypoint-chip-btn" data-wp-action="down" data-wp-index="${idx}" ${idx === entries.length - 1 ? "disabled" : ""} aria-label="Down">↓</button>
          <button type="button" class="waypoint-chip-btn is-remove" data-wp-action="remove" data-wp-index="${idx}" aria-label="Remove">×</button>
        </div>
      `).join("");
    }
  }
  const avoidContainer = elements.waypointAvoidList;
  if (avoidContainer) {
    if (!state.avoidFixes.length) {
      avoidContainer.innerHTML = "";
      avoidContainer.classList.add("hidden");
    } else {
      avoidContainer.classList.remove("hidden");
      const label = escapeHtml(tFallback("plan.waypointEditor.avoidLabel", {}, "绕飞排除：", "Avoid:"));
      const clearLabel = escapeHtml(tFallback("plan.waypointEditor.clearAvoid", {}, "清除全部", "Clear All"));
      avoidContainer.innerHTML = `
        <span class="waypoint-avoid-title">${label}</span>
        ${state.avoidFixes.map((fix) => `
          <button type="button" class="waypoint-chip is-avoid" data-avoid-remove="${escapeHtml(fix)}">${escapeHtml(fix)} ×</button>
        `).join("")}
        <button type="button" class="ghost-button compact-button" data-avoid-clear="true">${clearLabel}</button>
      `;
    }
  }
}

function moveWaypointEntry(index, delta) {
  const entries = getEditableWaypointEntries();
  const targetIdx = index + delta;
  if (index < 0 || index >= entries.length || targetIdx < 0 || targetIdx >= entries.length) return;
  const fixes = entries.map((entry) => entry.ident);
  const [moved] = fixes.splice(index, 1);
  fixes.splice(targetIdx, 0, moved);
  writeRouteTokensAndReplan(fixes);
}

function removeWaypointEntry(index) {
  const entries = getEditableWaypointEntries();
  if (index < 0 || index >= entries.length) return;
  const tokens = tokenizeRouteInput();
  if (tokens.length && !entries[index].fromPayload) {
    const pos = entries[index].tokenIndex;
    const nextTokens = tokens.slice();
    nextTokens.splice(pos, 1);
    if (pos < nextTokens.length && (nextTokens[pos] === "DCT" || isLikelyAirwayToken(nextTokens[pos]))) {
      nextTokens.splice(pos, 1);
    }
    if (pos - 1 >= 0 && (nextTokens[pos - 1] === "DCT" || isLikelyAirwayToken(nextTokens[pos - 1]))) {
      nextTokens.splice(pos - 1, 1);
    }
    writeRouteTokensAndReplan(nextTokens);
    return;
  }
  const fixes = entries.map((entry) => entry.ident);
  fixes.splice(index, 1);
  writeRouteTokensAndReplan(fixes);
}

function addCustomCoordinateWaypoint() {
  const raw = String(elements.customCoordInput?.value || "").trim().toUpperCase();
  if (!raw) return;
  if (!CUSTOM_COORD_PATTERN.test(raw)) {
    showGlobalToast(
      tFallback("plan.waypointEditor.invalidCoord", {}, "坐标格式无效，示例：5030N/02000W、50N020W 或 50.5,-20.0。", "Invalid coordinate format. Examples: 5030N/02000W, 50N020W, or 50.5,-20.0."),
      "warning",
    );
    return;
  }
  const tokens = tokenizeRouteInput();
  if (tokens[tokens.length - 1] !== raw) {
    tokens.push(raw);
  }
  if (elements.customCoordInput) elements.customCoordInput.value = "";
  writeRouteTokensAndReplan(tokens);
}

function toggleAvoidFix(ident, { replan = true } = {}) {
  const fix = String(ident || "").trim().toUpperCase();
  if (!fix) return;
  const idx = state.avoidFixes.indexOf(fix);
  const removed = idx >= 0;
  if (removed) {
    state.avoidFixes.splice(idx, 1);
  } else {
    state.avoidFixes.push(fix);
  }
  renderWaypointEditor();
  showGlobalToast(
    removed
      ? tFallback("plan.waypointEditor.avoidRemoved", { fix }, "已取消绕飞：{fix}", "Removed {fix} from avoid list")
      : tFallback("plan.waypointEditor.avoidAdded", { fix }, "已加入绕飞排除：{fix}", "Avoiding {fix}"),
    "info",
  );
  if (!replan) return;
  const dep = elements.departureInput?.value.trim();
  const arr = elements.arrivalInput?.value.trim();
  if (!dep || !arr) return;
  const tokens = tokenizeRouteInput();
  if (!removed && tokens.includes(fix)) {
    const filtered = [];
    for (let i = 0; i < tokens.length; i += 1) {
      if (tokens[i] === fix) {
        if (filtered.length && isLikelyAirwayToken(filtered[filtered.length - 1])) filtered.pop();
        if (i + 1 < tokens.length && isLikelyAirwayToken(tokens[i + 1])) i += 1;
        continue;
      }
      filtered.push(tokens[i]);
    }
    writeRouteTokensAndReplan(filtered, { forceAuto: filtered.length === 0 });
  } else {
    buildRoute({ forceAuto: state.lastRouteWasGenerated || !tokens.length }).catch(setErrorStatus);
  }
}

function clearAvoidFixes() {
  if (!state.avoidFixes.length) return;
  state.avoidFixes = [];
  renderWaypointEditor();
  if (elements.departureInput?.value.trim() && elements.arrivalInput?.value.trim()) {
    buildRoute({ forceAuto: state.lastRouteWasGenerated }).catch(setErrorStatus);
  }
}

function handleRouteBuilderPopupAction(action, ident) {
  const fix = String(ident || "").trim().toUpperCase();
  if (!fix) return;
  if (action === "avoid") {
    toggleAvoidFix(fix, { replan: true });
    return;
  }
  const tokens = tokenizeRouteInput();
  if (action === "dct") {
    if (!tokens.length) {
      writeRouteTokensAndReplan(["DCT", fix]);
    } else if (tokens[tokens.length - 1] !== fix) {
      if (tokens[tokens.length - 1] !== "DCT") tokens.push("DCT");
      tokens.push(fix);
      writeRouteTokensAndReplan(tokens);
    }
    showGlobalToast(
      tFallback("plan.waypointEditor.dctAdded", { fix }, "已添加直飞航点：DCT {fix}", "Added direct fix: DCT {fix}"),
      "success",
    );
    return;
  }
  if (action === "insert") {
    if (tokens[tokens.length - 1] !== fix) {
      tokens.push(fix);
    }
    writeRouteTokensAndReplan(tokens);
    showGlobalToast(
      tFallback("plan.waypointEditor.fixAdded", { fix }, "已插入航路点：{fix}", "Inserted waypoint: {fix}"),
      "success",
    );
  }
}

async function swapDepartureAndArrival() {
  hideSearchResults();
  const prevDep = elements.departureInput?.value.trim().toUpperCase() || "";
  const prevArr = elements.arrivalInput?.value.trim().toUpperCase() || "";
  if (!prevDep && !prevArr) return;
  if (elements.departureInput) elements.departureInput.value = prevArr;
  if (elements.arrivalInput) elements.arrivalInput.value = prevDep;

  state.selectedRunways.departure = "ALL";
  state.selectedRunways.arrival = "ALL";
  state.runwayButtonOptions.departure = ["ALL"];
  state.runwayButtonOptions.arrival = ["ALL"];
  state.lastRouteWasGenerated = false;
  state.lastGeneratedRouteDisplay = "";
  clearProcedureOverview({ announce: false });
  clearAllProcedures({ recordHistory: false, deferCalculate: true });

  const tasks = [];
  if (prevArr) {
    tasks.push(loadAirportIntoPanel(prevArr, "departure", { activate: true, focusMap: false }).catch(() => clearAirportDetails("departure")));
  } else {
    clearAirportDetails("departure");
  }
  if (prevDep) {
    tasks.push(loadAirportIntoPanel(prevDep, "arrival", { activate: false, focusMap: false }).catch(() => clearAirportDetails("arrival")));
  } else {
    clearAirportDetails("arrival");
  }
  await Promise.all(tasks);
  renderRunwayButtons("departure");
  renderRunwayButtons("arrival");
  renderAlternateLeg();
  renderEtopsCircles();
  scheduleCalculateRender();
  showGlobalToast(
    tFallback("plan.swappedAirports", { dep: prevArr || "--", arr: prevDep || "--" }, "已互换起降机场：{dep} → {arr}", "Swapped airports: {dep} → {arr}"),
    "info",
  );
}

async function exportTextFileCompat({ filename, content, mimeType = "text/plain;charset=utf-8" }) {
  if (typeof runtime.exportTextFile === "function") {
    return runtime.exportTextFile({ filename, content, mimeType });
  }
  const blob = new Blob([String(content ?? "")], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { downloaded: true, filename };
}

async function copyTextCompat(text) {
  if (typeof runtime.copyTextToClipboard === "function") {
    return runtime.copyTextToClipboard(text);
  }
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return true;
  }
  const area = document.createElement("textarea");
  area.value = String(text ?? "");
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  return ok;
}

async function pickFlightPlanFileCompat() {
  if (typeof runtime.pickFlightPlanFile === "function") {
    return runtime.pickFlightPlanFile();
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".pln,.fms,.rte,.gpx,.simnav,.json";
    input.hidden = true;
    document.body.appendChild(input);
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(result);
    };
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) {
        finish({ cancelled: true });
        return;
      }
      try {
        finish({ filename: file.name, text: await file.text() });
      } catch (error) {
        finish({ error: error?.message || "Read failed" });
      }
    }, { once: true });
    input.addEventListener("cancel", () => finish({ cancelled: true }), { once: true });
    input.click();
  });
}

function buildRouteExchangeMeta() {
  return {
    departure: elements.departureInput?.value.trim().toUpperCase() || state.departureAirport?.airport_identifier || "",
    arrival: elements.arrivalInput?.value.trim().toUpperCase() || state.arrivalAirport?.airport_identifier || "",
    alternate: elements.alternateInput?.value.trim().toUpperCase() || state.alternateAirport?.airport_identifier || "",
    departureAirport: state.departureAirport || null,
    arrivalAirport: state.arrivalAirport || null,
    alternateAirport: state.alternateAirport || null,
    cruiseAltitudeFt: Number(state.calculateCruiseAltitudeFt) || 30000,
    selectedProcedures: cloneJSON(state.selectedProcedures || {}),
    selectedRunways: cloneJSON(state.selectedRunways || {}),
    avoidFixes: [...state.avoidFixes],
    routeString: elements.routeInput?.value.trim().toUpperCase() || "",
  };
}

function buildWorkspaceSnapshot({ includeRoute = true } = {}) {
  const normalizedRunways = cloneJSON(state.selectedRunways || {});
  const overrideEntries = Array.from(state.calculateAltitudeOverrides?.entries?.() || []);
  return {
    departure: elements.departureInput?.value.trim().toUpperCase() || "",
    arrival: elements.arrivalInput?.value.trim().toUpperCase() || "",
    alternate: elements.alternateInput?.value.trim().toUpperCase() || "",
    route: elements.routeInput?.value.trim().toUpperCase() || "",
    avoidFixes: [...state.avoidFixes],
    runways: normalizedRunways,
    selectedRunways: cloneJSON(normalizedRunways),
    selectedProcedures: cloneJSON(state.selectedProcedures || {}),
    etopsMinutes: Number(state.etopsMinutes) || 0,
    aircraft: {
      manufacturer: state.calculateManufacturer,
      code: state.calculateAircraft,
    },
    calc: {
      manufacturer: state.calculateManufacturer,
      aircraft: state.calculateAircraft,
      zfwKg: state.calculateZfwKg,
      fuelKg: state.calculateFuelKg,
      cruiseAltitudeFt: state.calculateCruiseAltitudeFt,
      cruiseMach: state.calculateCruiseMach,
      descentRateFpm: state.calculateDescentRateFpm,
      costIndex: state.calculateCostIndex,
      weatherSource: state.calculateWeatherSource,
      altitudeOverrides: overrideEntries,
      stepOverrides: overrideEntries,
    },
    routePayload: includeRoute && state.currentRoutePayload ? cloneJSON(state.currentRoutePayload) : null,
  };
}

// Keep the current plan in the enclosing WKWebView, not in local storage.
// A process restart must not trigger a replan, file import or live connection.
async function resumeNativeWorkspace() {
  if (runtime.capabilities.mode !== "webkit") return false;
  const save = debounce(async () => {
    const revision = state.databaseStatus?.database_revision;
    if (!revision || state.routeControlsBusy) return;
    const plan = buildWorkspaceSnapshot({ includeRoute: false });
    const drawing = currentDrawingSnapshot();
    // Track files can be very large and are not part of the active plan.
    drawing.fr24Track = null;
    drawing.fr24CurrentDrawnKey = null;
    const center = map.getCenter();
    const snapshot = {
      revision, plan, drawing, manual: elements.manualInput.value,
      center: [center.lat, center.lng], zoom: map.getZoom(),
      detail: state.activeDetailTab, mobile: state.activeMobileTab, slot: state.activeAirportSlot,
      airports: AIRPORT_SLOTS.map(slot => state[`${slot}Airport`]?.airport_identifier),
    };
    await runtime.workspace(JSON.stringify(snapshot)).catch(() => {});
  }, 180);
  try {
    const snapshot = JSON.parse(await runtime.workspace() || "null");
    if (!snapshot?.revision || snapshot.revision !== state.databaseStatus?.database_revision) return false;
    const { plan, drawing } = snapshot;
    Object.assign(state.selectedRunways, plan.runways);
    state.avoidFixes = plan.avoidFixes;
    restoreDrawingSnapshot(drawing);
    for (const slot of AIRPORT_SLOTS) elements[`${slot}Input`].value = plan[slot] ?? snapshot.manual;
    elements.routeInput.value = plan.route;
    renderWaypointEditor();
    applyImportedCalcSettings(plan.calc, plan.aircraft);
    setEtopsMinutes(plan.etopsMinutes, { announce: false });
    setMobileBottomTab(snapshot.mobile);
    setDetailTab(snapshot.detail);
    setActiveAirportSlot(snapshot.slot);
    map.setView(snapshot.center, snapshot.zoom, { animate: false });
    await Promise.allSettled(snapshot.airports.map((ident, i) =>
      ident && loadAirportIntoPanel(ident, AIRPORT_SLOTS[i], { activate: false })));
    return true;
  } catch (error) {
    console.warn("Could not restore the active plan", error);
    return false;
  } finally {
    state.scheduleWorkspaceSave = save;
    for (const event of ["input", "change", "click"]) document.addEventListener(event, save);
    map.on("moveend", save);
  }
}

async function handleRouteExportFormat(format) {
  const meta = buildRouteExchangeMeta();
  const baseName = `${meta.departure || "SIMNAV"}-${meta.arrival || "PLAN"}`.replace(/[^A-Z0-9_-]/gi, "");
  if (format === "copy") {
    const routeText = typeof routeExchange.formatStandardRouteString === "function"
      ? routeExchange.formatStandardRouteString(state.currentRoutePayload, meta)
      : [meta.departure, meta.routeString, meta.arrival].filter(Boolean).join(" ");
    if (!routeText.trim()) {
      showGlobalToast(tFallback("plan.exchange.needRoute", {}, "请先填写或生成航路。", "Please build or enter a route first."), "warning");
      return;
    }
    await copyTextCompat(routeText.trim());
    showGlobalToast(tFallback("plan.exchange.copied", {}, "已复制标准航路串到剪贴板。", "Route string copied to clipboard."), "success");
    return;
  }

  if (format === "simnav") {
    const snapshot = buildWorkspaceSnapshot();
    const content = typeof routeExchange.exportSimNavWorkspace === "function"
      ? routeExchange.exportSimNavWorkspace(snapshot)
      : JSON.stringify({ schema: "simnav-workspace-v1", exported_at: new Date().toISOString(), ...snapshot }, null, 2);
    await exportTextFileCompat({
      filename: `${baseName}.simnav`,
      content,
      mimeType: "application/json;charset=utf-8",
    });
    showGlobalToast(tFallback("plan.exchange.exported", { file: `${baseName}.simnav` }, "已导出 {file}", "Exported {file}"), "success");
    return;
  }

  if (!state.currentRoutePayload?.points || state.currentRoutePayload.points.length < 2) {
    showGlobalToast(tFallback("plan.exchange.needBuiltRoute", {}, "请先计算并绘制航路后再导出。", "Build and draw a route before exporting."), "warning");
    return;
  }

  const exporters = {
    pln: { fn: routeExchange.exportMSFSPln, ext: "pln", mime: "application/xml;charset=utf-8" },
    fms: { fn: routeExchange.exportXPlaneFms, ext: "fms", mime: "text/plain;charset=utf-8" },
    rte: { fn: routeExchange.exportPMDGRte, ext: "rte", mime: "text/plain;charset=utf-8" },
    gpx: { fn: routeExchange.exportRouteGpx, ext: "gpx", mime: "application/gpx+xml;charset=utf-8" },
    geojson: { fn: routeExchange.exportRouteGeoJson, ext: "geojson", mime: "application/geo+json;charset=utf-8" },
  };
  const spec = exporters[format];
  if (!spec || typeof spec.fn !== "function") {
    showGlobalToast(tFallback("plan.exchange.unavailable", {}, "当前格式导出模块暂不可用。", "Export format unavailable."), "warning");
    return;
  }
  const content = spec.fn(state.currentRoutePayload, meta);
  const filename = `${baseName}.${spec.ext}`;
  await exportTextFileCompat({ filename, content, mimeType: spec.mime });
  showGlobalToast(tFallback("plan.exchange.exported", { file: filename }, "已导出 {file}", "Exported {file}"), "success");
}

function applyCalculateAircraftByIcao(icao) {
  const code = String(icao || "").trim().toUpperCase();
  if (!code) return false;
  const manufacturers = Array.from(elements.calcManufacturerSelect?.options || []).map((opt) => opt.value);
  const candidates = manufacturers.length ? manufacturers : ["boeing", "airbus", "embraer", "bombardier", "comac", "cessna"];
  for (const mfr of candidates) {
    const normalized = normalizeCalculateAircraft(code, mfr);
    if (String(normalized || "").toUpperCase() === code) {
      state.calculateManufacturer = normalizeCalculateManufacturer(mfr);
      state.calculateAircraft = normalized;
      return true;
    }
  }
  // Common ICAO family aliases (e.g. A20N -> A320, B38M -> B738)
  const aliases = {
    A20N: ["airbus", "A320"],
    A21N: ["airbus", "A321"],
    A19N: ["airbus", "A319"],
    B38M: ["boeing", "B738"],
    B39M: ["boeing", "B739"],
    B77W: ["boeing", "B77W"],
    B77L: ["boeing", "B772"],
    B78X: ["boeing", "B789"],
  };
  if (aliases[code]) {
    const [mfr, fallbackCode] = aliases[code];
    state.calculateManufacturer = normalizeCalculateManufacturer(mfr);
    state.calculateAircraft = normalizeCalculateAircraft(fallbackCode, state.calculateManufacturer);
    return true;
  }
  return false;
}

function extractImportedOverrideEntries(calcData) {
  const raw = calcData?.altitudeOverrides ?? calcData?.stepOverrides ?? null;
  const entries = [];
  if (Array.isArray(raw)) {
    raw.forEach((entry) => {
      if (Array.isArray(entry) && entry.length >= 2) {
        const key = String(entry[0] ?? "").trim();
        const alt = parseNullableNumber(entry[1]);
        if (key && alt !== null && alt > 0) {
          entries.push([key, alt]);
        }
      }
    });
  } else if (raw && typeof raw === "object") {
    Object.entries(raw).forEach(([key, val]) => {
      const cleanKey = String(key || "").trim();
      const alt = parseNullableNumber(val);
      if (cleanKey && alt !== null && alt > 0) {
        entries.push([cleanKey, alt]);
      }
    });
  }
  return entries;
}

function computeImportedRouteSignature(payload) {
  const routePoints = withDisplayLongitudes(payload?.points || [])
    .map((point) => ({
      ...point,
      lat: Number(point.lat),
      lon: Number(point.lon),
    }))
    .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon));
  if (routePoints.length < 2) {
    return "";
  }
  return routePoints
    .map((point) => [point.ident || "", point.lat, point.lon].join("@"))
    .join("|");
}

function applyImportedCalcSettings(calcData = {}, aircraftData = null, { applyOverrides = true } = {}) {
  const src = calcData && typeof calcData === "object" ? calcData : {};
  const aircraftIcao = aircraftData?.code || aircraftData?.icao || src.aircraft || src.aircraft_icao || "";
  if (src.manufacturer) {
    state.calculateManufacturer = normalizeCalculateManufacturer(src.manufacturer);
    if (aircraftIcao) {
      state.calculateAircraft = normalizeCalculateAircraft(aircraftIcao, state.calculateManufacturer);
    }
  } else if (aircraftIcao) {
    applyCalculateAircraftByIcao(aircraftIcao);
  }
  const cruiseAlt = parseNullableNumber(src.cruiseAltitudeFt);
  if (cruiseAlt !== null) {
    state.calculateCruiseAltitudeFt = clampNumber(cruiseAlt, 10000, 60000);
  }
  const cruiseMach = parseNullableNumber(src.cruiseMach);
  if (cruiseMach !== null) {
    state.calculateCruiseMach = cruiseMach;
  }
  const descentRate = parseNullableNumber(src.descentRateFpm);
  if (descentRate !== null) {
    state.calculateDescentRateFpm = clampNumber(descentRate, 0, 4000);
  }
  const costIndex = parseNullableNumber(src.costIndex);
  if (costIndex !== null) {
    state.calculateCostIndex = clampNumber(Math.round(costIndex), 0, 99);
    if (elements.calcCostIndexInput) elements.calcCostIndexInput.value = String(state.calculateCostIndex);
  }
  const zfwKg = parseNullableNumber(src.zfwKg);
  if (zfwKg !== null && zfwKg > 0) {
    state.calculateZfwKg = zfwKg;
  }
  const fuelKg = parseNullableNumber(src.fuelKg);
  if (fuelKg !== null && fuelKg >= 0) {
    state.calculateFuelKg = fuelKg;
  }
  if (src.weatherSource && isCalculateWeatherSource(src.weatherSource)) {
    state.calculateWeatherSource = src.weatherSource;
  }
  if (applyOverrides) {
    const overrideEntries = extractImportedOverrideEntries(src);
    if (src.altitudeOverrides !== undefined || src.stepOverrides !== undefined) {
      state.calculateAltitudeOverrides.clear();
      overrideEntries.forEach(([key, alt]) => {
        state.calculateAltitudeOverrides.set(key, alt);
      });
    }
  }
  syncCalculateControls();
  scheduleCalculateRender();
}

async function importFlightPlanText(filename, text) {
  let parsed = null;
  if (typeof routeExchange.parseImportedFlightPlan === "function") {
    parsed = routeExchange.parseImportedFlightPlan(filename, text);
  } else if (String(filename || "").toLowerCase().endsWith(".simnav") || String(filename || "").toLowerCase().endsWith(".json")) {
    try {
      const json = JSON.parse(String(text || "{}"));
      parsed = {
        ok: true,
        format: "simnav",
        departure: json.departure || "",
        arrival: json.arrival || "",
        alternate: json.alternate || "",
        route: json.route || "",
        avoidFixes: Array.isArray(json.avoidFixes) ? json.avoidFixes : [],
        runways: json.runways || json.selectedRunways || null,
        selectedProcedures: json.selectedProcedures || null,
        aircraft: json.aircraft || null,
        calc: json.calc || null,
        workspace: json,
      };
    } catch (error) {
      parsed = { ok: false, error: error?.message || "Invalid JSON" };
    }
  }
  if (!parsed || !parsed.ok) {
    showGlobalToast(
      parsed?.error || tFallback("plan.exchange.importFailed", {}, "无法解析该航路文件。", "Could not parse the flight plan file."),
      "error",
    );
    return false;
  }

  const dep = String(parsed.departure || "").trim().toUpperCase();
  const arr = String(parsed.arrival || "").trim().toUpperCase();
  const altn = String(parsed.alternate || "").trim().toUpperCase();
  const routeStr = String(parsed.route || "").trim().toUpperCase();

  if (elements.departureInput && dep) elements.departureInput.value = dep;
  if (elements.arrivalInput && arr) elements.arrivalInput.value = arr;
  if (elements.alternateInput) elements.alternateInput.value = altn;
  if (elements.routeInput) elements.routeInput.value = routeStr;

  state.avoidFixes = Array.from(new Set(
    (Array.isArray(parsed.avoidFixes) ? parsed.avoidFixes : [])
      .map((item) => String(item || "").trim().toUpperCase())
      .filter(Boolean),
  ));
  state.lastRouteWasGenerated = false;
  state.lastGeneratedRouteDisplay = "";
  renderWaypointEditor();

  const workspace = parsed.workspace || {};
  const importedRunways = parsed.runways || parsed.selectedRunways || workspace.runways || workspace.selectedRunways || null;
  const applyImportedRunways = () => {
    if (!importedRunways || typeof importedRunways !== "object") return;
    if (importedRunways.departure) state.selectedRunways.departure = String(importedRunways.departure).trim().toUpperCase();
    if (importedRunways.arrival) state.selectedRunways.arrival = String(importedRunways.arrival).trim().toUpperCase();
    if (importedRunways.alternate) state.selectedRunways.alternate = String(importedRunways.alternate).trim().toUpperCase();
  };
  applyImportedRunways();
  if (Number.isFinite(Number(workspace.etopsMinutes))) {
    setEtopsMinutes(Number(workspace.etopsMinutes), { announce: false });
  }
  const importedCalc = parsed.calc || workspace.calc || null;
  const importedOverrides = extractImportedOverrideEntries(importedCalc);
  if (importedCalc || parsed.aircraft || workspace.aircraft) {
    applyImportedCalcSettings(importedCalc || {}, parsed.aircraft || workspace.aircraft || null, {
      applyOverrides: !(dep && arr),
    });
  }

  if (altn) {
    loadAirportIntoPanel(altn, "alternate", { activate: false, focusMap: false }).catch(() => {});
  } else {
    clearAirportDetails("alternate");
  }

  if (isMobileWorkbenchLayout()) {
    setMobileBottomTab("plan");
  }

  if (dep && arr) {
    await buildRoute({ forceAuto: !routeStr });
    applyImportedRunways();
    renderRunwayButtons("departure");
    renderRunwayButtons("arrival");
    const procedures = parsed.selectedProcedures || workspace.selectedProcedures;
    if (procedures && (procedures.sid || procedures.star || procedures.approach)) {
      await applyAutoSelectedProcedures(procedures);
    }
    // Restore imported step-altitude overrides AFTER route geometry is established
    // so the initial route-signature change never clears freshly imported overrides.
    const establishedSignature = computeImportedRouteSignature(state.currentRoutePayload);
    if (establishedSignature) {
      state.calculateRouteSignature = establishedSignature;
    }
    if (importedOverrides.length) {
      state.calculateAltitudeOverrides.clear();
      importedOverrides.forEach(([key, alt]) => {
        state.calculateAltitudeOverrides.set(key, alt);
      });
      syncCalculateControls();
      scheduleCalculateRender(0);
    }
  }
  showGlobalToast(
    tFallback("plan.exchange.imported", { file: filename || parsed.format || "plan" }, "已导入计划：{file}", "Imported flight plan: {file}"),
    "success",
  );
  return true;
}

async function handleImportFlightPlan() {
  state.awaitingRuntimeFlightPlanPick = true;
  try {
    const picked = await pickFlightPlanFileCompat();
    if (!picked || picked.cancelled || picked.pending_native) {
      return;
    }
    if (picked.error) {
      showGlobalToast(String(picked.error), "error");
      return;
    }
    await importFlightPlanText(picked.filename || "flightplan", picked.text || "");
  } catch (error) {
    showGlobalToast(localizedErrorMessage(error?.message || ""), "error");
  } finally {
    state.awaitingRuntimeFlightPlanPick = false;
  }
}

async function importSimBriefOFP() {
  const username = String(elements.simbriefUsernameInput?.value || "").trim();
  if (!username) {
    showGlobalToast(
      tFallback("plan.simbrief.needUsername", {}, "请先输入 SimBrief Pilot ID 或用户名。", "Enter your SimBrief Pilot ID or username first."),
      "warning",
    );
    elements.simbriefUsernameInput?.focus();
    return;
  }
  writeLocalStorageValue("navplannerSimBriefUsername", username);
  const button = elements.simbriefImportBtn;
  if (button) button.disabled = true;
  try {
    const response = await fetch(
      apiResourceUrl(`/api/simbrief/ofp?username=${encodeURIComponent(username)}`),
      runtime.authorizeFetchOptions(),
    );
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !data.available) {
      showGlobalToast(
        data?.error || tFallback("plan.simbrief.unavailable", {}, "当前离线或无法获取 SimBrief OFP，请检查网络与用户名。", "Unable to fetch SimBrief OFP. Check network or Pilot ID."),
        "warning",
      );
      return;
    }
    const dep = String(data.departure || "").trim().toUpperCase();
    const arr = String(data.arrival || "").trim().toUpperCase();
    const altn = String(data.alternate || "").trim().toUpperCase();
    const route = String(data.route || "").trim().toUpperCase();
    if (elements.departureInput && dep) elements.departureInput.value = dep;
    if (elements.arrivalInput && arr) elements.arrivalInput.value = arr;
    if (elements.alternateInput) elements.alternateInput.value = altn;
    if (elements.routeInput) elements.routeInput.value = route;
    state.avoidFixes = [];
    state.lastRouteWasGenerated = false;
    state.lastGeneratedRouteDisplay = "";
    renderWaypointEditor();

    applyImportedCalcSettings({
      aircraft_icao: data.aircraft_icao,
      cruiseAltitudeFt: data.cruise_altitude_ft,
      costIndex: data.cost_index,
      zfwKg: data.zfw_kg,
      fuelKg: data.block_fuel_kg,
    });

    if (altn) {
      loadAirportIntoPanel(altn, "alternate", { activate: false, focusMap: false }).catch(() => {});
    } else {
      clearAirportDetails("alternate");
    }

    if (dep && arr) {
      await buildRoute({ forceAuto: !route });
    }
    const flightLabel = data.flight_number ? `${data.flight_number} ` : "";
    showGlobalToast(
      tFallback("plan.simbrief.imported", { flight: flightLabel, dep, arr }, "已导入 SimBrief OFP：{flight}{dep} → {arr}", "Imported SimBrief OFP: {flight}{dep} → {arr}"),
      "success",
    );
  } catch (_) {
    showGlobalToast(
      tFallback("plan.simbrief.offline", {}, "网络不可用，无法连接 SimBrief；离线航路规划不受影响。", "Offline — cannot reach SimBrief. Local planning remains available."),
      "warning",
    );
  } finally {
    if (button) button.disabled = false;
  }
}

/**
 * 功能：仅在用户明确点击“重置并重新规划”时清理航路相关结果，并用当前机场重新自动规划。
 * 输入：无；机场与跑道取自当前计划页。
 * 输出：Promise，解析为重新规划操作的结果。
 */
async function resetAndReplan() {
  hideSearchResults();
  const departure = elements.departureInput.value.trim().toUpperCase();
  const arrival = elements.arrivalInput.value.trim().toUpperCase();
  if (!departure || !arrival) {
    setStatus(t("route.needAirports"), true);
    return;
  }
  const hasExistingWork = Boolean(
    hasCurrentDrawingState()
    || elements.routeInput?.value.trim()
    || state.fr24SearchFlights.length,
  );
  if (hasExistingWork) {
    const confirmReset = tFallback(
      "plan.resetAndReplanConfirm",
      {},
      "确认清空当前航路、程序、剖面和 FR24 查询结果，并按当前起降机场重新自动规划？",
      "Clear the current route, procedures, profiles, and FR24 results, then auto-replan for the current airports?",
    );
    if (!window.confirm(confirmReset)) {
      return;
    }
  }
  stopActiveRouteOperation();

  // 让仍在返回途中的查询失效，并终止每张 FR24 卡片自己的下载/拟合任务。
  invalidateFlightOperations();
  state.fr24HistoryByKey.clear();
  renderFR24Flights([]);

  clearAllMapDrawings();
  clearMatchRestore();
  state.avoidFixes = [];
  elements.routeInput.value = "";
  renderWaypointEditor();
  setFR24QueryStatus(t("query.empty"));
  setStatus(t("plan.resettingForReplan"), false, "progress");
  scheduleCalculateRender();
  await new Promise(resolve => requestAnimationFrame(resolve));
  return buildRoute({ forceAuto: true, recordHistory: false });
}

function invalidateFlightOperations() {
  stopFR24VerificationAutoSync();
  state.fr24QueryRequestVersion++;
  for (const controller of state.airportRequests.values()) controller.abort();
  cancelFR24CardOperations();
  setFR24QueryBusy(false);
}

function cancelFR24CardOperations() {
  if (!state.fr24BusyByKey.size) return;
  state.fr24QueryRequestVersion++;
  Array.from(state.fr24BusyByKey.entries()).forEach(([key, entry]) => {
    entry.controller?.abort?.();
    finishFR24CardProgress(key);
  });
  setFR24QueryBusy(false);
}

function clearMatchRestore() {
  state.preTrackMatchRoutePayload = null;
  state.preTrackMatchAirports = null;
  state.preTrackMatchRouteLayerKind = null;
}

function cloneJSON(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function setFR24QueryStatus(message, isError = false, requestVersion = null) {
  if (requestVersion !== null && requestVersion !== state.fr24QueryRequestVersion) {
    return;
  }
  if (!elements.fr24QueryStatus) {
    return;
  }
  elements.fr24QueryStatus.textContent = message;
  elements.fr24QueryStatus.classList.toggle("settings-status-error", Boolean(isError));
  if (isError && state.appInitialized) {
    showGlobalToast(message, "error");
  }
}

function setFR24ErrorStatus(error) {
  setFR24QueryStatus(localizedErrorMessage(error?.message ?? error), true);
}

function updateFR24CardProgress(key) {
  const entry = state.fr24BusyByKey.get(key);
  document.querySelectorAll("[data-fr24-progress-for]").forEach((container) => {
    if (container.dataset.fr24ProgressFor !== key) {
      return;
    }
    container.classList.toggle("hidden", !entry);
    const text = container.querySelector("[data-fr24-progress-text]");
    if (text && entry) {
      const seconds = Math.max(0, Math.floor((performance.now() - entry.startedAt) / 1000));
      text.textContent = t("query.phaseElapsed", { phase: entry.phase, seconds });
    }
    const cancelButton = container.querySelector('[data-fr24-action="cancel"]');
    if (cancelButton) {
      cancelButton.disabled = !entry || entry.cancelling;
    }
  });
}

function beginFR24CardProgress(key, phase, controller) {
  const previous = state.fr24BusyByKey.get(key);
  previous?.controller?.abort();
  if (previous?.timer) {
    window.clearInterval(previous.timer);
  }
  const entry = {
    phase,
    controller,
    cancelling: false,
    startedAt: performance.now(),
    timer: 0,
  };
  entry.timer = window.setInterval(() => updateFR24CardProgress(key), 1000);
  state.fr24BusyByKey.set(key, entry);
  updateFR24CardProgress(key);
}

function setFR24CardProgressPhase(key, phase) {
  const entry = state.fr24BusyByKey.get(key);
  if (!entry) {
    return;
  }
  entry.phase = phase;
  updateFR24CardProgress(key);
}

function finishFR24CardProgress(key, owner) {
  const entry = state.fr24BusyByKey.get(key);
  if (owner && entry?.controller !== owner) return;
  if (entry?.timer) {
    window.clearInterval(entry.timer);
  }
  state.fr24BusyByKey.delete(key);
  updateFR24CardProgress(key);
}

function cancelFR24CardProgress(key) {
  const entry = state.fr24BusyByKey.get(key);
  if (!entry || entry.cancelling) {
    return;
  }
  entry.cancelling = true;
  entry.phase = t("query.phaseCancelling");
  entry.controller?.abort?.();
  updateFR24CardProgress(key);
}

function setFR24QueryBusy(isBusy) {
  state.fr24QueryBusy = Boolean(isBusy);
  [
    elements.fr24SearchButton,
    elements.fr24ImportGPXButton,
    elements.fr24MatchImportedButton,
    elements.fr24ManualHistoryButton,
    elements.fr24CacheSearchButton,
    elements.fr24OpenCacheDirectoryButton,
    ...Array.from(elements.fr24FlightList?.querySelectorAll("[data-fr24-action]") || []),
    ...Array.from(elements.fr24CacheList?.querySelectorAll("[data-fr24-action]") || []),
  ].filter(Boolean).forEach((button) => {
    const action = button.dataset.fr24Action;
    const key = button.getAttribute("data-fr24-key");
    const entry = state.fr24BusyByKey.get(key);
    const flight = key ? getFR24FlightByKey(key) : null;
    const cancelled = isFR24CancelledFlight(flight);
    const ineligible = (action === "match" && isFR24PlannedFlight(flight))
      || ((action === "draw" || action === "match") && cancelled);
    button.disabled = action === "cancel" ? !entry || entry.cancelling : Boolean(state.fr24QueryBusy || ineligible);
  });
  if (elements.fr24ManualHistoryInput) {
    elements.fr24ManualHistoryInput.disabled = state.fr24QueryBusy;
  }
  if (elements.fr24CacheSearchInput) {
    elements.fr24CacheSearchInput.disabled = state.fr24QueryBusy;
  }
  updateTrackHistoryControlState();
}

function currentQueryRouteInputs() {
  const departure = elements.departureInput.value.trim().toUpperCase();
  const arrival = elements.arrivalInput.value.trim().toUpperCase();
  if (!departure || !arrival) {
    setFR24QueryStatus(t("route.needAirports"), true);
    return null;
  }
  return { departure, arrival };
}

function optionalQueryRouteInputs() {
  const departure = elements.departureInput.value.trim().toUpperCase();
  const arrival = elements.arrivalInput.value.trim().toUpperCase();
  return departure && arrival ? { departure, arrival } : null;
}

function isCanonicalAirportCode(value) {
  return /^[A-Z0-9]{4}$/.test(String(value || "").trim().toUpperCase());
}

function fr24AirportCandidates(flight, side) {
  const values = [
    flight?.[`${side}_actual_code`],
    flight?.[`${side}_actual_iata`],
    flight?.[`${side}_icao`],
    flight?.[`${side}_iata`],
  ].map((value) => String(value || "").trim().toUpperCase()).filter(Boolean);
  return [...new Set(values)];
}

// Resolve both endpoints against the same navigation database without touching
// the current plan. A scheduled preview is a separate drawing, never a plan edit.
async function resolveFR24Airport(candidates, signal) {
  for (const code of candidates) {
    if (!/^[A-Z0-9]{3,4}$/.test(code)) continue;
    try {
      const payload = await fetchJson(`/api/airport/${encodeURIComponent(code)}`, { signal });
      const ident = String(payload?.airport?.airport_identifier || "").trim().toUpperCase();
      if (isCanonicalAirportCode(ident)) return { ident, payload };
    } catch (error) {
      if (isAbortError(error)) throw error;
    }
  }
  throw new Error(t("query.flightAirportUnavailable", { code: candidates.join(" / ") || "—" }));
}

async function resolveFR24Airports(flight, signal, { allowManual = false } = {}) {
  const origins = fr24AirportCandidates(flight, "origin");
  const destinations = fr24AirportCandidates(flight, "dest");
  // Only an actual track with no airport metadata can use a manually entered pair.
  if (allowManual && !origins.length && !destinations.length) return optionalQueryRouteInputs();
  const [origin, destination] = await Promise.all([
    resolveFR24Airport(origins, signal),
    resolveFR24Airport(destinations, signal),
  ]);
  throwIfAborted(signal);
  return {
    departure: origin.ident,
    arrival: destination.ident,
    airports: { departure: origin.payload, arrival: destination.payload },
  };
}

async function syncPlanAirportsFromFR24Flight(flight, options = {}) {
  const { signal, requestVersion } = options;
  const departure = elements.departureInput.value;
  const arrival = elements.arrivalInput.value;
  const route = await resolveFR24Airports(flight, signal, { allowManual: true });
  throwIfAborted(signal);
  if (requestVersion != null && requestVersion !== state.fr24QueryRequestVersion) return null;
  if (departure !== elements.departureInput.value || arrival !== elements.arrivalInput.value) return null;
  if (!route?.airports || isFR24PlannedFlight(flight)) return route;
  const slots = ["departure", "arrival"];
  const changed = slots.filter(slot => elements[`${slot}Input`].value.trim().toUpperCase() !== route[slot]);
  if (!changed.length) return route;
  for (const slot of changed) {
    state.airportRequests.get(slot)?.abort();
    elements[`${slot}Input`].value = route[slot];
    state.selectedRunways[slot] = "ALL";
  }
  await Promise.all(changed.map(slot => applyAirportToPanel(route.airports[slot], slot, { activate: false })));
  throwIfAborted(signal);
  setActiveAirportSlot("departure");
  hideSearchResults();
  const message = t("query.airportsSynced", { departure: route.departure, arrival: route.arrival });
  setFR24QueryStatus(message);
  setStatus(message, false, "success");
  return route;
}

function fr24FlightKey(flight, index = 0, prefix = "flight") {
  return [
    prefix,
    flight.fr24_id || flight.flight || flight.callsign || "unknown",
    flight.timestamp || flight.scheduled_departure || flight.actual_departure || index,
  ].map((part) => String(part).replace(/[^a-z0-9_-]+/gi, "-")).join("-");
}

function flightPrimaryLabel(flight) {
  return flight.flight || flight.callsign || flight.fr24_id || t("query.flightUnknown");
}

function flightAirportCode(flight, side) {
  const actualCode = flight[`${side}_actual_code`];
  const icao = flight[`${side}_icao`];
  return [actualCode, icao]
    .map((value) => String(value || "").trim().toUpperCase())
    .find(isCanonicalAirportCode) || "----";
}

function normalizeFlightTimestamp(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  return numeric > 1_000_000_000_000 ? Math.floor(numeric / 1000) : Math.floor(numeric);
}

function formatFlightTime(value) {
  const timestamp = normalizeFlightTimestamp(value);
  if (!timestamp) {
    return "--";
  }
  try {
    return new Intl.DateTimeFormat(currentLanguage() === "zh-Hans" ? "zh-CN" : "en-US", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(timestamp * 1000));
  } catch (_error) {
    return new Date(timestamp * 1000).toISOString().slice(5, 16).replace("T", " ");
  }
}

function formatFlightDuration(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) {
    return "--";
  }
  const minutes = Math.round(value / 60);
  const hours = Math.floor(minutes / 60);
  const remain = minutes % 60;
  return hours > 0 ? `${hours}h ${remain}m` : `${remain}m`;
}

function formatFlightTimes(flight) {
  const scheduled = [
    formatFlightTime(flight.scheduled_departure),
    formatFlightTime(flight.scheduled_arrival),
  ].join(" → ");
  const actual = [
    formatFlightTime(flight.actual_departure || flight.estimated_departure),
    formatFlightTime(flight.actual_arrival || flight.estimated_arrival),
  ].join(" → ");
  return t("query.scheduleActual", { scheduled, actual });
}

function formatFlightActualRoute(flight) {
  if (flight.actual_route_mismatch !== true) {
    return "";
  }
  const route = `${flightAirportCode(flight, "origin")} → ${flightAirportCode(flight, "dest")}`;
  return t("query.actualRoute", { route });
}

/**
 * 功能：识别尚未起飞、因此没有可下载 playback 的计划航班。
 * 边界：已起飞、已落地、取消或备降记录不进入计划预览；明确 Scheduled/计划状态优先。
 */
function isFR24PlannedFlight(flight) {
  if (!flight || normalizeFlightTimestamp(flight.actual_departure)) {
    return false;
  }
  const status = String(flight.status || "").trim().toLowerCase();
  if (isFR24CancelledFlight(flight) || flight.track_points?.length >= 2) return false;
  if (/(未起飞|尚未离港|not (?:yet )?departed)/i.test(status)) return true;
  if (/(landed|arrived|departed|diverted|落地|到达|起飞|备降)/i.test(status)) {
    return false;
  }
  if (/(scheduled|planned|计划|未起飞|not departed)/i.test(status)) {
    return true;
  }
  const scheduledDeparture = normalizeFlightTimestamp(flight.scheduled_departure);
  return !String(flight.fr24_id || "").trim()
    && Boolean(scheduledDeparture && scheduledDeparture >= Math.floor(Date.now() / 1000) - 6 * 3600);
}

/**
 * 功能：识别 FR24 明确标记为取消的航班，仅用于卡片视觉状态。
 * 边界：取消航班不等同于未起飞计划航班，不改变下载、绘制或拟合分支。
 */
function isFR24CancelledFlight(flight) {
  const status = String(flight?.status || "").trim();
  return /(?:\bcancel(?:led|ed)?\b|取消)/i.test(status);
}

function getFR24FlightByKey(key) {
  return state.fr24Flights.get(key) || state.fr24CacheFlights.get(key) || null;
}

function fr24FlightIdentity(flight) {
  const id = String(flight?.fr24_id || flight?.cache_key || "").trim();
  return id || null;
}

function isFR24CardCurrentDrawn(key, flight) {
  if (state.fr24CurrentDrawnKey && state.fr24CurrentDrawnKey === key) {
    return true;
  }
  const flightId = fr24FlightIdentity(flight);
  return Boolean(state.fr24CurrentDrawnFlightId && flightId && flightId === state.fr24CurrentDrawnFlightId);
}

/**
 * 功能：把当前地图上的 FR24 轨迹关联回触发绘制的航班卡片（同时在查询列表与缓存列表双端同步）。
 * 输入：key 为航班卡片键；空值清除全部“当前绘制”标记。
 * 输出：同步可见卡片的成功色边框与“当前绘制”徽标。
 */
function setFR24CurrentDrawnCard(key) {
  const normalized = key ? String(key) : null;
  const flight = normalized ? getFR24FlightByKey(normalized) : null;
  state.fr24CurrentDrawnKey = normalized;
  state.fr24CurrentDrawnFlightId = normalized ? fr24FlightIdentity(flight) : null;
  document.querySelectorAll(".query-flight-card[data-fr24-card-key]").forEach((card) => {
    const cardKey = card.dataset.fr24CardKey || "";
    const cardFlightId = card.dataset.fr24FlightId || "";
    const current = Boolean(
      (normalized !== null && cardKey === normalized)
      || (state.fr24CurrentDrawnFlightId && cardFlightId && cardFlightId === state.fr24CurrentDrawnFlightId),
    );
    card.classList.toggle("is-current-drawn", current);
    const badges = card.querySelector(".query-flight-badges");
    let badge = card.querySelector(".query-flight-badge-current");
    if (current && badges && !badge) {
      badge = document.createElement("span");
      badge.className = "query-flight-badge query-flight-badge-current";
      badge.textContent = t("query.currentDrawn");
      badges.prepend(badge);
    } else if (!current && badge) {
      badge.remove();
    }
  });
}

function renderFR24FlightActions(flight, key) {
  const planned = isFR24PlannedFlight(flight);
  const cancelled = isFR24CancelledFlight(flight);
  const cancelledTitle = cancelled ? ` title="${escapeHtml(flight.status || t("query.cancelled"))}"` : "";
  const matchDisabled = planned || cancelled;
  const matchTitle = cancelled
    ? cancelledTitle
    : (planned ? ` title="${escapeHtml(t("query.plannedMatchUnavailable"))}"` : "");
  return `
    <div class="query-flight-actions">
      <button class="ghost-button compact-button" type="button" data-fr24-action="draw" data-fr24-key="${escapeHtml(key)}"${cancelled ? ` disabled${cancelledTitle}` : ""}>${escapeHtml(t(planned ? "query.drawPlanned" : "query.downloadDraw"))}</button>
      <button class="ghost-button compact-button" type="button" data-fr24-action="match" data-fr24-key="${escapeHtml(key)}"${matchDisabled ? ` disabled${matchTitle}` : ""}>${escapeHtml(t("query.matchTrack"))}</button>
    </div>
  `;
}

function renderFR24CardProgress(key) {
  const entry = state.fr24BusyByKey.get(key);
  const seconds = entry ? Math.max(0, Math.floor((performance.now() - entry.startedAt) / 1000)) : 0;
  const text = entry ? t("query.phaseElapsed", { phase: entry.phase, seconds }) : "";
  return `
    <div class="query-flight-progress ${entry ? "" : "hidden"}" data-fr24-progress-for="${escapeHtml(key)}" role="status" aria-live="polite">
      <span class="query-flight-progress-spinner" aria-hidden="true"></span>
      <span data-fr24-progress-text>${escapeHtml(text)}</span>
      <button class="ghost-button compact-button" type="button" data-fr24-action="cancel" data-fr24-key="${escapeHtml(key)}" ${entry && !entry.cancelling ? "" : "disabled"}>${escapeHtml(t("query.cancelAction"))}</button>
    </div>
  `;
}

function renderFR24CacheActions(flight, key) {
  const isFavorite = flight.favorite === true;
  const cancelled = isFR24CancelledFlight(flight);
  const cancelledAttrs = cancelled ? ` disabled title="${escapeHtml(flight.status || t("query.cancelled"))}"` : "";
  const favoriteLabel = isFavorite ? t("query.cacheUnfavorite") : t("query.cacheFavorite");
  return `
    <div class="query-flight-actions query-cache-actions">
      <button class="ghost-button compact-button" type="button" data-fr24-action="draw" data-fr24-key="${escapeHtml(key)}"${cancelledAttrs}>${escapeHtml(t("query.cacheDraw"))}</button>
      <button class="ghost-button compact-button" type="button" data-fr24-action="match" data-fr24-key="${escapeHtml(key)}"${cancelledAttrs}>${escapeHtml(t("query.matchTrack"))}</button>
      <button class="ghost-button compact-button" type="button" data-fr24-action="share-cache" data-fr24-key="${escapeHtml(key)}">${escapeHtml(t("query.cacheShare"))}</button>
      <button class="ghost-button compact-button" type="button" data-fr24-action="favorite-cache" data-fr24-key="${escapeHtml(key)}" data-fr24-favorite="${isFavorite ? "false" : "true"}">${escapeHtml(favoriteLabel)}</button>
      <button class="ghost-button compact-button danger-button" type="button" data-fr24-action="delete-cache" data-fr24-key="${escapeHtml(key)}">${escapeHtml(t("query.cacheDelete"))}</button>
    </div>
  `;
}

function renderFR24FlightCard(flight, key, { history = false, cacheItem = false, historyOpen = false } = {}) {
  const planned = !cacheItem && isFR24PlannedFlight(flight);
  const cancelled = isFR24CancelledFlight(flight);
  const flightId = fr24FlightIdentity(flight) || "";
  const route = `${flightAirportCode(flight, "origin")} → ${flightAirportCode(flight, "dest")}`;
  const airline = flight.airline || t("query.airlineUnknown");
  const aircraft = [flight.aircraft, flight.aircraft_registration].filter(Boolean).join(" / ") || t("query.aircraftUnknown");
  const status = flight.status ? `<span>${escapeHtml(flight.status)}</span>` : "";
  const actualRoute = formatFlightActualRoute(flight);
  const actualRouteLine = actualRoute ? `<span class="query-flight-actual-route">${escapeHtml(actualRoute)}</span>` : "";
  const downloadedLine = cacheItem
    ? `<span>${escapeHtml(t("query.cacheDownloaded", {
      time: formatFlightTime(flight.downloaded_at),
      count: formatCount(flight.track_point_count || 0),
    }))}</span>`
    : "";
  const cacheBadge = flight.cache_hit === true
    ? `<span class="query-flight-badge">${escapeHtml(t("query.cacheHit"))}</span>`
    : "";
  const favoriteBadge = flight.favorite === true
    ? `<span class="query-flight-badge query-flight-badge-favorite">${escapeHtml(t("query.cacheFavoriteBadge"))}</span>`
    : "";
  const isCurrentDrawn = isFR24CardCurrentDrawn(key, flight);
  const currentDrawnBadge = isCurrentDrawn
    ? `<span class="query-flight-badge query-flight-badge-current">${escapeHtml(t("query.currentDrawn"))}</span>`
    : "";
  const plannedBadge = planned
    ? `<span class="query-flight-badge query-flight-badge-planned">${escapeHtml(t("query.plannedBadge"))}</span>`
    : "";
  const plannedHint = planned
    ? `<div class="query-flight-planned-hint">${escapeHtml(t("query.plannedHint"))}</div>`
    : "";
  return `
    <article class="query-flight-card ${history ? "is-history" : ""} ${cacheItem ? "is-cache" : ""} ${planned ? "is-planned" : ""} ${cancelled ? "is-cancelled" : ""} ${isCurrentDrawn ? "is-current-drawn" : ""}" data-fr24-card-key="${escapeHtml(key)}" data-fr24-flight-id="${escapeHtml(flightId)}">
      <div class="query-flight-head">
        <div>
          <div class="query-flight-number">${escapeHtml(flightPrimaryLabel(flight))}</div>
          <div class="query-flight-route">${escapeHtml(route)}</div>
        </div>
        <div class="query-flight-badges">${currentDrawnBadge}${plannedBadge}${cacheBadge}${favoriteBadge}</div>
      </div>
      <div class="query-flight-meta">
        <span>${escapeHtml(airline)}</span>
        <span>${escapeHtml(aircraft)}</span>
        ${status}
        ${actualRouteLine}
        <span>${escapeHtml(formatFlightTimes(flight))}</span>
        <span>${escapeHtml(t("query.duration", { duration: formatFlightDuration(flight.duration_seconds) }))}</span>
        ${downloadedLine}
      </div>
      ${plannedHint}
      ${cacheItem ? renderFR24CacheActions(flight, key) : renderFR24FlightActions(flight, key)}
      ${renderFR24CardProgress(key)}
      ${history || cacheItem ? "" : `
        <details class="query-history"${historyOpen ? " open" : ""}>
          <summary>${escapeHtml(t("query.history"))}</summary>
          <button class="ghost-button compact-button query-history-load" type="button" data-fr24-action="history" data-fr24-key="${escapeHtml(key)}">${escapeHtml(t("query.loadHistory"))}</button>
          <div class="query-history-list" data-fr24-history-for="${escapeHtml(key)}">
            ${renderFR24HistoryList(key)}
          </div>
        </details>
      `}
    </article>
  `;
}

function renderFR24HistoryList(key) {
  const histories = state.fr24HistoryByKey.get(key);
  if (!histories) {
    return "";
  }
  if (!histories.length) {
    return `<div class="query-empty query-empty-inline">${escapeHtml(t("query.noHistory"))}</div>`;
  }
  return histories.map((flight, index) => {
    const historyKey = fr24FlightKey(flight, index, `history-${key}`);
    state.fr24Flights.set(historyKey, flight);
    return renderFR24FlightCard(flight, historyKey, { history: true });
  }).join("");
}

function renderFR24Flights(flights = [], options = {}) {
  if (!elements.fr24FlightList) {
    return;
  }
  const openHistoryKeys = new Set(options.openHistoryKeys || []);
  elements.fr24FlightList.querySelectorAll(".query-flight-card[data-fr24-card-key] > details.query-history[open]").forEach((details) => {
    const cardKey = details.closest(".query-flight-card")?.dataset.fr24CardKey;
    if (cardKey) {
      openHistoryKeys.add(cardKey);
    }
  });
  state.fr24SearchRenderOptions = { prefix: options.prefix, history: Boolean(options.history) };
  state.fr24SearchFlights = flights;
  state.fr24Flights.clear();
  if (!flights.length) {
    elements.fr24FlightList.innerHTML = `<div class="query-empty">${escapeHtml(t("query.empty"))}</div>`;
    return;
  }
  elements.fr24FlightList.innerHTML = flights.map((flight, index) => {
    const key = fr24FlightKey(flight, index, options.prefix || "flight");
    state.fr24Flights.set(key, flight);
    return renderFR24FlightCard(flight, key, {
      history: Boolean(options.history),
      historyOpen: openHistoryKeys.has(key),
    });
  }).join("");
}

function renderFR24CacheFlights(items = []) {
  if (!elements.fr24CacheList) {
    return;
  }
  state.fr24CacheItems = items || [];
  state.fr24CacheFlights.clear();
  if (!state.fr24CacheItems.length) {
    elements.fr24CacheList.innerHTML = `<div class="query-empty">${escapeHtml(t("query.cacheEmpty"))}</div>`;
    return;
  }
  elements.fr24CacheList.innerHTML = state.fr24CacheItems.map((flight, index) => {
    const key = fr24FlightKey(flight, index, "cache");
    state.fr24CacheFlights.set(key, flight);
    return renderFR24FlightCard(flight, key, { history: true, cacheItem: true });
  }).join("");
}

function updateFR24CacheSummary(payload) {
  state.fr24CacheStatus = payload || null;
  if (!elements.fr24CacheTitle || !elements.fr24CacheSummary) {
    return;
  }
  const size = formatBytes(payload?.size_bytes || 0);
  const count = formatCount(payload?.file_count || 0);
  elements.fr24CacheTitle.textContent = t("query.cacheSummary", { size, count });
  elements.fr24CacheSummary.textContent = payload?.root || t(
    runtime.capabilities?.browserFileDownload ? "query.cacheInitialLocalWeb" : "query.cacheInitial",
  );
}

function updateFR24AccessSummary(payload) {
  state.fr24AccessStatus = payload || null;
  if (!elements.fr24AccessSummary) {
    return;
  }
  const accessState = String(payload?.access_state || "unknown");
  const labelKey = payload?.probe_in_progress
    ? "query.accessStateVerifying"
    : ({
    available: "query.accessStateAvailable",
    challenge: "query.accessStateChallenge",
    expired: "query.accessStateExpired",
    configured: "query.accessStateConfigured",
    unknown: "query.accessStateUnknown",
  }[accessState] || "query.accessStateUnknown");
  const methodKey = ({
    managed_browser: "query.accessMethodManagedBrowser",
    web_session: "query.accessMethodWeb",
    none: "query.accessMethodNone",
  })[String(payload?.access_method || "none")] || "query.accessMethodNone";
  elements.fr24AccessSummary.textContent = t("query.accessSummary", {
    method: t(methodKey),
    state: t(labelKey),
  });
}

async function waitForFR24SessionWarmup(requestVersion) {
  const warmupUntil = Number(state.fr24AccessStatus?.warmup_until || 0) * 1000;
  while (warmupUntil > Date.now() && requestVersion === state.fr24QueryRequestVersion) {
    const seconds = Math.max(1, Math.ceil((warmupUntil - Date.now()) / 1000));
    setFR24QueryStatus(t("query.accessWarmup", { seconds }), false, requestVersion);
    await new Promise((resolve) => window.setTimeout(resolve, Math.min(1000, warmupUntil - Date.now())));
  }
  return requestVersion === state.fr24QueryRequestVersion;
}

function fr24NativeSessionMessage(payload = {}) {
  const rawMessage = cleanErrorMessage(payload.message || "");
  if (payload.error) {
    if (/没有可同步|no fr24 session/i.test(rawMessage)) {
      return t("query.accessSyncMissing");
    }
    return currentLanguage() === "zh-Hans" && rawMessage ? rawMessage : t("error.fr24Session");
  }
  if (/同步|synced/i.test(rawMessage)) {
    return t("query.accessSynced");
  }
  return currentLanguage() === "zh-Hans" && rawMessage ? rawMessage : t("query.accessSaved");
}

async function openFR24VerificationBrowser() {
  try {
    const payload = await runtime.openFR24Verification();
    updateFR24AccessSummary(payload?.access || state.fr24AccessStatus || {});
    if (payload?.pending_native) {
      setFR24QueryStatus(t("query.accessOpening"));
    } else {
      setFR24QueryStatus(t("query.accessOpeningAuto"), !payload?.opened);
      if (payload?.opened) {
        autoSyncFR24VerificationSession().catch((error) => {
          console.warn("FR24 验证页自动同步结束", error);
        });
      }
    }
  } catch (error) {
    setFR24QueryStatus(localizedErrorMessage(error?.message || "FR24 browser launch failed."), true);
  }
}

function stopFR24VerificationAutoSync() {
  state.fr24VerificationAutoSyncVersion += 1;
  state.fr24VerificationAutoSyncAbortController?.abort();
  state.fr24VerificationAutoSyncAbortController = null;
  if (elements.fr24OpenBrowserButton) {
    elements.fr24OpenBrowserButton.disabled = false;
  }
}

function waitAbortableMs(ms, signal) {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function autoSyncFR24VerificationSession() {
  stopFR24VerificationAutoSync();
  const version = state.fr24VerificationAutoSyncVersion;
  const controller = new AbortController();
  state.fr24VerificationAutoSyncAbortController = controller;
  const deadline = Date.now() + 5 * 60_000;
  if (elements.fr24OpenBrowserButton) {
    elements.fr24OpenBrowserButton.disabled = true;
  }
  try {
    while (version === state.fr24VerificationAutoSyncVersion
        && !controller.signal.aborted
        && Date.now() < deadline) {
      setFR24QueryStatus(t("query.accessAutoSyncing"));
      try {
        const payload = await runtime.syncFR24Session();
        if (version !== state.fr24VerificationAutoSyncVersion || controller.signal.aborted) {
          return null;
        }
        invalidateDetailRefresh("fr24-access-status");
        updateFR24AccessSummary(payload?.access || payload || {});
        if (payload?.verified) {
          setFR24QueryStatus(t("query.accessAutoSynced"));
          await refreshFR24AccessStatus().catch(() => null);
          return payload;
        }
        if (payload?.closed === true
            || payload?.window_closed === true
            || payload?.browser_closed === true
            || payload?.cancelled === true
            || payload?.opened === false) {
          setFR24QueryStatus(t("query.accessProbeFailed"), true);
          return null;
        }
      } catch (_error) {
        if (version !== state.fr24VerificationAutoSyncVersion || controller.signal.aborted) {
          return null;
        }
        await refreshFR24AccessStatus().catch(() => null);
      }
      await waitAbortableMs(1_200, controller.signal);
    }
    if (version === state.fr24VerificationAutoSyncVersion && !controller.signal.aborted) {
      setFR24QueryStatus(t("query.accessAutoSyncTimeout"), true);
    }
    return null;
  } finally {
    if (state.fr24VerificationAutoSyncAbortController === controller) {
      state.fr24VerificationAutoSyncAbortController = null;
      if (elements.fr24OpenBrowserButton) {
        elements.fr24OpenBrowserButton.disabled = false;
      }
    }
  }
}

async function syncFR24BrowserSession() {
  setFR24QueryStatus(t("query.accessSyncing"));
  try {
    const payload = await runtime.syncFR24Session();
    if (payload?.pending_native) {
      return;
    }
    invalidateDetailRefresh("fr24-access-status");
    updateFR24AccessSummary(payload || {});
    setFR24QueryStatus(
      payload?.verified ? t("query.accessSynced") : t("query.accessProbeFailed"),
      !payload?.verified,
    );
  } catch (error) {
    setFR24QueryStatus(localizedErrorMessage(error?.message || "FR24 session sync failed."), true);
    await refreshFR24AccessStatus().catch(() => null);
  }
}

function openFR24CacheDirectory() {
  const payload = runtime.openFR24CacheDirectory();
  setFR24QueryStatus(
    payload?.pending_native ? t("query.cacheDirectoryOpening") : t("query.cacheBrowserList"),
  );
}

async function importFR24GPX() {
  setFR24QueryStatus(t("query.importGPXOpening"));
  try {
    const payload = await runtime.importFR24GPX();
    if (payload?.cancelled) {
      setFR24QueryStatus(t("query.importGPXCancelled"));
    } else if (!payload?.pending_native) {
      handleNativeFR24GPXImported(payload || {});
    }
  } catch (error) {
    handleNativeFR24GPXImported({
      error: true,
      message: cleanErrorMessage(error?.message || "Track import failed."),
    });
  }
}

function handleNativeFR24SessionUpdated(payload = {}) {
  invalidateDetailRefresh("fr24-access-status");
  updateFR24AccessSummary(payload);
  const message = fr24NativeSessionMessage(payload);
  setFR24QueryStatus(message, Boolean(payload.error));
  if (!payload.error) {
    probeFR24Access({ announce: true, force: true }).catch((error) => {
      if (!isAbortError(error)) {
        console.warn("FR24 会话验证失败", error);
      }
    });
  }
}

function handleNativeFR24CacheDirectoryOpened(payload = {}) {
  const rawMessage = cleanErrorMessage(payload.message || "");
  const message = payload.error
    ? (currentLanguage() === "zh-Hans" && rawMessage ? rawMessage : t("query.cacheDirectoryFailed"))
    : (currentLanguage() === "zh-Hans" && rawMessage ? rawMessage : t("query.cacheDirectoryOpened"));
  setFR24QueryStatus(message, Boolean(payload.error));
}

function handleNativeFR24GPXImported(payload = {}) {
  if (payload.error) {
    const rawMessage = cleanErrorMessage(payload.message || "");
    const message = currentLanguage() === "zh-Hans" && rawMessage ? rawMessage : localizedErrorMessage(rawMessage);
    setFR24QueryStatus(message, true);
    return;
  }
  const count = drawFR24TrackPoints(payload.track_points || [], { fitBounds: true });
  setFR24CurrentDrawnCard(null);
  const message = t("query.importGPXDrawn", {
    filename: payload.filename || "GPX",
    count: formatCount(count),
  });
  setFR24QueryStatus(message);
}

async function refreshFR24CacheStatus() {
  const payload = await fetchJson("/api/fr24/cache/status");
  updateFR24CacheSummary(payload);
  return payload;
}

async function searchFR24Cache(owner = null) {
  hideSearchResults();
  const query = elements.fr24CacheSearchInput?.value.trim() || "";
  const requestVersion = owner ?? ++state.fr24QueryRequestVersion;
  if (requestVersion !== state.fr24QueryRequestVersion) return;
  setFR24QueryBusy(true);
  setFR24QueryStatus(t("query.cacheLoading"));
  try {
    const params = new URLSearchParams({ query, limit: "120" });
    const payload = await fetchJson(`/api/fr24/cache/list?${params.toString()}`);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const items = payload.items || [];
    renderFR24CacheFlights(items);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    updateFR24CacheSummary(payload.cache || state.fr24CacheStatus || {});
    setFR24QueryStatus(items.length ? t("query.cacheLoaded", { count: items.length }) : t("query.cacheEmpty"), !items.length);
  } catch (error) {
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    renderFR24CacheFlights([]);
    const message = localizedErrorMessage(error.message);
    setFR24QueryStatus(message, true);
  } finally {
    if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
  }
}

async function refreshFR24AccessStatus() {
  const payload = await fetchJson("/api/fr24/access/status");
  updateFR24AccessSummary(payload);
  return payload;
}

function fr24SessionIsConfigured(payload = state.fr24AccessStatus) {
  return Boolean(
    payload?.cookie_configured
    || payload?.frpl_configured
    || payload?.browser_cookie_detected
  );
}

async function probeFR24Access(options = {}) {
  const force = Boolean(options.force);
  if (!fr24SessionIsConfigured()) {
    return state.fr24AccessStatus;
  }
  if (!force && state.fr24AccessProbePromise) {
    return state.fr24AccessProbePromise;
  }
  if (!force && Date.now() - state.fr24LastProbeStartedAt < 60_000) {
    return state.fr24AccessStatus;
  }

  state.fr24AccessProbeController?.abort();
  const controller = new AbortController();
  const version = ++state.fr24AccessProbeVersion;
  state.fr24AccessProbeController = controller;
  state.fr24LastProbeStartedAt = Date.now();
  updateFR24AccessSummary({
    ...(state.fr24AccessStatus || {}),
    probe_in_progress: true,
  });
  if (options.announce !== false) {
    setFR24QueryStatus(t("query.accessVerifying"));
  }

  const promise = (async () => {
    try {
      const payload = await fetchJson("/api/fr24/access/probe", {
        method: "POST",
        signal: controller.signal,
        superseded: () => version !== state.fr24AccessProbeVersion,
      });
      if (version !== state.fr24AccessProbeVersion) {
        return null;
      }
      updateFR24AccessSummary(payload);
      if (payload.verified) {
        if (options.announce !== false) {
          setFR24QueryStatus(t("query.accessVerified"));
        }
      } else if (options.announce !== false) {
        setFR24QueryStatus(t("query.accessProbeFailed"), true);
      }
      return payload;
    } catch (error) {
      if (isAbortError(error) || version !== state.fr24AccessProbeVersion) {
        return null;
      }
      const payload = await refreshFR24AccessStatus().catch(() => state.fr24AccessStatus);
      if (options.announce !== false) {
        setFR24QueryStatus(t("query.accessProbeFailed"), true);
      }
      return payload;
    } finally {
      if (version === state.fr24AccessProbeVersion) {
        state.fr24AccessProbeController = null;
        state.fr24AccessProbePromise = null;
      }
    }
  })();
  state.fr24AccessProbePromise = promise;
  return promise;
}

function maybeProbeFR24Access(options = {}) {
  const payload = state.fr24AccessStatus;
  if (!fr24SessionIsConfigured(payload) || state.fr24AccessProbePromise) {
    return state.fr24AccessProbePromise || Promise.resolve(payload);
  }
  const lastProbeAt = Number(payload?.last_probe_at || 0) * 1000;
  const accessState = String(payload?.access_state || "unknown");
  const probeIsStale = !lastProbeAt || Date.now() - lastProbeAt > 5 * 60_000;
  if (accessState === "available" && !probeIsStale) {
    return Promise.resolve(payload);
  }
  return probeFR24Access({ announce: options.announce ?? false });
}

function clearFR24AccessInputs() {
  if (elements.fr24CookieInput) {
    elements.fr24CookieInput.value = "";
  }
  if (elements.fr24FrPlInput) {
    elements.fr24FrPlInput.value = "";
  }
}

async function saveFR24Access() {
  const payload = await fetchJson("/api/fr24/access/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      web_cookie: elements.fr24CookieInput?.value || "",
      frpl: elements.fr24FrPlInput?.value || "",
    }),
  });
  invalidateDetailRefresh("fr24-access-status");
  clearFR24AccessInputs();
  updateFR24AccessSummary(payload);
  setFR24QueryStatus(t("query.accessSaved"));
  await probeFR24Access({ announce: true, force: true });
}

async function clearFR24Access() {
  stopFR24VerificationAutoSync();
  state.fr24AccessProbeVersion += 1;
  state.fr24AccessProbeController?.abort();
  state.fr24AccessProbeController = null;
  state.fr24AccessProbePromise = null;
  const payload = await fetchJson("/api/fr24/access/clear", { method: "POST" });
  invalidateDetailRefresh("fr24-access-status");
  clearFR24AccessInputs();
  updateFR24AccessSummary(payload);
  setFR24QueryStatus(t("query.accessCleared"));
}

async function searchFR24Flights() {
  hideSearchResults();
  stopFR24VerificationAutoSync();
  const requestVersion = ++state.fr24QueryRequestVersion;
  const route = currentQueryRouteInputs();
  if (!route) {
    setFR24QueryBusy(false);
    renderFR24Flights([]);
    return;
  }
  setFR24QueryBusy(true);
  try {
    if (!state.fr24AccessStatus) {
      await refreshFR24AccessStatus();
      if (requestVersion !== state.fr24QueryRequestVersion) return;
    }
    if (fr24SessionIsConfigured(state.fr24AccessStatus)) {
      await maybeProbeFR24Access({ announce: true });
      if (requestVersion !== state.fr24QueryRequestVersion) {
        return;
      }
      if (String(state.fr24AccessStatus?.access_state || "") === "challenge") {
        setFR24QueryStatus(t("query.accessProbeFailed"), true, requestVersion);
        return;
      }
      if (!await waitForFR24SessionWarmup(requestVersion)) {
        return;
      }
    }
    setFR24QueryStatus(t("query.loading"), false, requestVersion);
    const payload = await fetchJson(
      `/api/fr24/search?departure=${encodeURIComponent(route.departure)}&arrival=${encodeURIComponent(route.arrival)}&limit=10`,
    );
    if (requestVersion !== state.fr24QueryRequestVersion) {
      return;
    }
    const flights = payload.flights || [];
    state.fr24HistoryByKey.clear();
    renderFR24Flights(flights);
    updateFR24CacheSummary(payload.cache || state.fr24CacheStatus || {});
    updateFR24AccessSummary(payload.access || state.fr24AccessStatus || {});
    setFR24QueryStatus(
      flights.length ? t("query.loaded", { count: flights.length }) : t("query.noFlights"),
      !flights.length,
      requestVersion,
    );
  } catch (error) {
    if (requestVersion !== state.fr24QueryRequestVersion) {
      return;
    }
    // 在线会话或网络失败不清空最近一次成功结果；用户可以直接打开验证页
    // 或点击“验证 / 重试”，本地规划与已下载轨迹继续可用。
    const message = localizedErrorMessage(error.message);
    setFR24QueryStatus(message, true, requestVersion);
    refreshFR24AccessStatus().catch((statusError) => {
      console.warn("FR24 访问状态刷新失败", statusError);
    });
  } finally {
    if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
  }
}

async function searchFR24ManualHistory() {
  hideSearchResults();
  stopFR24VerificationAutoSync();
  const query = elements.fr24ManualHistoryInput?.value.trim() || "";
  if (!query) {
    setFR24QueryStatus(t("query.manualHistoryMissing"), true);
    return;
  }
  const requestVersion = ++state.fr24QueryRequestVersion;
  const route = optionalQueryRouteInputs();
  const params = new URLSearchParams({ query, limit: "0" });
  if (route) {
    params.set("departure", route.departure);
    params.set("arrival", route.arrival);
  }
  setFR24QueryBusy(true);
  setFR24QueryStatus(t("query.manualHistoryLoading"));
  try {
    if (!state.fr24AccessStatus) await refreshFR24AccessStatus();
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const payload = await fetchJson(`/api/fr24/manual-history?${params.toString()}`);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const flights = payload.flights || [];
    state.fr24HistoryByKey.clear();
    renderFR24Flights(flights, { history: true, prefix: "manual" });
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    updateFR24CacheSummary(payload.cache || state.fr24CacheStatus || {});
    updateFR24AccessSummary(payload.access || state.fr24AccessStatus || {});
    setFR24QueryStatus(flights.length ? t("query.manualHistoryLoaded", { count: flights.length }) : t("query.noHistory"), !flights.length);
  } catch (error) {
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    renderFR24Flights([], { history: true, prefix: "manual" });
    const message = localizedErrorMessage(error.message);
    setFR24QueryStatus(message, true);
  } finally {
    if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
  }
}

async function loadFR24History(key) {
  const flight = getFR24FlightByKey(key);
  const route = currentQueryRouteInputs();
  if (!flight || !route) {
    return;
  }
  const requestVersion = ++state.fr24QueryRequestVersion;
  setFR24QueryBusy(true);
  setFR24QueryStatus(t("query.historyLoading"));
  try {
    const payload = await fetchJson(
      `/api/fr24/history?departure=${encodeURIComponent(route.departure)}&arrival=${encodeURIComponent(route.arrival)}&flight=${encodeURIComponent(flight.flight || "")}&callsign=${encodeURIComponent(flight.callsign || "")}`,
    );
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const histories = payload.flights || [];
    state.fr24HistoryByKey.set(key, histories);
    const historyContainer = elements.fr24FlightList?.querySelector(
      `[data-fr24-history-for="${CSS.escape(key)}"]`,
    );
    if (historyContainer) {
      historyContainer.innerHTML = renderFR24HistoryList(key);
      const details = historyContainer.closest("details.query-history");
      if (details) {
        details.open = true;
      }
    } else {
      renderFR24Flights(state.fr24SearchFlights, {
        ...state.fr24SearchRenderOptions,
        openHistoryKeys: [key],
      });
    }
    updateFR24AccessSummary(payload.access || state.fr24AccessStatus || {});
    setFR24QueryStatus(histories.length ? t("query.historyLoaded", { count: histories.length }) : t("query.noHistory"), !histories.length);
  } catch (error) {
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const message = localizedErrorMessage(error.message);
    setFR24QueryStatus(message, true);
  } finally {
    if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
  }
}

async function fetchFR24TrackPayload(flight, options = {}) {
  const flightID = flight.fr24_id;
  if (!flightID) {
    throw new Error(t("error.fr24MissingId"));
  }
  return fetchJson("/api/fr24/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ flight_id: flightID, flight }),
    signal: options.signal,
  });
}

function finiteFR24Number(...values) {
  for (const value of values) {
    if (value == null || typeof value === "boolean" || String(value).trim() === "") continue;
    const number = Number(value);
    if (Number.isFinite(number)) {
      return number;
    }
  }
  return null;
}

function normalizedFR24TrackPoints(trackPoints) {
  return withDisplayLongitudes((trackPoints || []).map((point) => {
    const source = point || {};
    const lat = finiteFR24Number(source.lat, source.latitude, source.position?.lat);
    const lon = finiteFR24Number(source.lon, source.lng, source.longitude, source.position?.lng, source.position?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return null;
    }
    const output = { lat, lon };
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
  }).filter(Boolean));
}

function cloneFR24TrackPayload(payload = state.fr24TrackPayload) {
  if (!payload || !Array.isArray(payload.track_points) || payload.track_points.length < 2) {
    return null;
  }
  return {
    planned: payload.planned === true,
    track_points: payload.track_points.map((point) => ({
      lat: Number(point.lat),
      lon: Number(point.lon),
      timestamp: finiteFR24Number(point.timestamp),
      altitude: finiteFR24Number(point.altitude, point.altitude_ft),
      altitude_ft: finiteFR24Number(point.altitude_ft, point.altitude),
      altitude_m: finiteFR24Number(point.altitude_m),
      speed: finiteFR24Number(point.speed, point.speed_kt),
      speed_kt: finiteFR24Number(point.speed_kt, point.speed),
    })).filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon)).map((point) => {
      Object.keys(point).forEach((key) => {
        if (point[key] === null || point[key] === undefined || !Number.isFinite(point[key])) {
          delete point[key];
        }
      });
      return point;
    }),
  };
}

function formatFR24Altitude(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return "--";
  }
  return `${Math.round(number).toLocaleString(currentLanguage() === "zh-Hans" ? "zh-CN" : "en-US")} ft`;
}

function formatFR24Speed(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return "--";
  }
  return `${Math.round(number)} kt`;
}

function formatFR24ProfileTime(point, index, total) {
  if (Number.isFinite(point?.timestamp)) {
    return formatFlightTime(point.timestamp);
  }
  const denominator = Math.max(1, total - 1);
  return `${Math.round((index / denominator) * 100)}%`;
}

function formatFR24ProfileAxisTime(value) {
  const timestamp = normalizeFlightTimestamp(value);
  if (!timestamp) {
    return "";
  }
  try {
    return new Intl.DateTimeFormat(currentLanguage() === "zh-Hans" ? "zh-CN" : "en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(timestamp * 1000));
  } catch (_error) {
    return new Date(timestamp * 1000).toISOString().slice(11, 16);
  }
}

function fr24ProfileDataPoints() {
  const points = state.fr24TrackPayload?.track_points || [];
  return points.map((point, index) => ({
    ...point,
    index,
    timestamp: finiteFR24Number(point.timestamp),
    altitude: finiteFR24Number(point.altitude_ft, point.altitude),
    speed: finiteFR24Number(point.speed_kt, point.speed),
  }));
}

function shouldShowFR24ProfilePanel() {
  return Boolean(
    state.fr24TrackPayload
    && state.fr24TrackPayload.planned !== true
    && isMapOverlayVisible("fr24"),
  );
}

function arrayMinMax(values) {
  let min = Infinity;
  let max = -Infinity;
  let count = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
    count += 1;
  }
  return count > 0 ? { min, max, count } : null;
}

function decimateProfileForSvg(points, plotWidth, yKey) {
  if (points.length <= 1000) {
    return points;
  }
  const maxCols = Math.max(1, Math.round(plotWidth));
  const result = [];
  let bucketCol = null;
  let first = null;
  let minPoint = null;
  let maxPoint = null;
  let last = null;

  const flushBucket = () => {
    if (!first) return;
    const ordered = [first];
    if (minPoint && minPoint !== first && minPoint !== last) {
      ordered.push(minPoint);
    }
    if (maxPoint && maxPoint !== first && maxPoint !== last && maxPoint !== minPoint) {
      ordered.push(maxPoint);
    }
    if (last && last !== first) {
      ordered.push(last);
    }
    ordered.sort((a, b) => a.index - b.index);
    for (let i = 0; i < ordered.length; i += 1) {
      result.push(ordered[i]);
    }
    first = null;
    minPoint = null;
    maxPoint = null;
    last = null;
    bucketCol = null;
  };

  for (let i = 0; i < points.length; i += 1) {
    const point = points[i];
    const y = point[yKey];
    if (!Number.isFinite(point.x) || !Number.isFinite(y)) {
      flushBucket();
      result.push(point);
      continue;
    }
    const col = Math.min(maxCols, Math.max(0, Math.floor(point.x)));
    if (bucketCol !== col) {
      flushBucket();
      bucketCol = col;
      first = point;
      minPoint = point;
      maxPoint = point;
      last = point;
    } else {
      if (y < minPoint[yKey]) minPoint = point;
      if (y > maxPoint[yKey]) maxPoint = point;
      last = point;
    }
  }
  flushBucket();
  return result;
}

function paddedRange(values, fallbackPadding) {
  const stats = arrayMinMax(values);
  if (!stats) {
    return { min: 0, max: 1 };
  }
  let { min, max } = stats;
  if (min === max) {
    min -= fallbackPadding;
    max += fallbackPadding;
  } else {
    const padding = Math.max(fallbackPadding, (max - min) * 0.08);
    min -= padding;
    max += padding;
  }
  return { min, max };
}

function fr24NiceScaleStep(rawStep) {
  const safeStep = Math.max(Number.EPSILON, Math.abs(Number(rawStep) || 0));
  const magnitude = 10 ** Math.floor(Math.log10(safeStep));
  const normalized = safeStep / magnitude;
  let factor = 10;
  if (normalized <= 1.5) {
    factor = 1;
  } else if (normalized <= 3) {
    factor = 2;
  } else if (normalized <= 7) {
    factor = 5;
  }
  return factor * magnitude;
}

function fr24AltitudeAxis(values, targetIntervals = 4) {
  const stats = arrayMinMax(values);
  if (!stats) {
    return { min: 0, max: 1, step: 1, ticks: [1, 0] };
  }

  const dataMin = stats.min;
  const dataMax = stats.max;
  const baseMin = dataMin >= 0 ? 0 : dataMin;
  const intervalCount = Math.round(clampNumber(targetIntervals, 3, 6));
  const span = Math.max(1, dataMax - baseMin);
  const step = Math.max(500, fr24NiceScaleStep(span / intervalCount));
  const min = dataMin >= 0 ? 0 : Math.floor(dataMin / step) * step;
  let max = Math.ceil(dataMax / step) * step;
  if (max <= min) {
    max = min + step;
  }
  const tickCount = Math.max(1, Math.round((max - min) / step));
  const ticks = Array.from({ length: tickCount + 1 }, (_, index) => {
    const value = max - index * step;
    return Math.abs(value) < step * 1e-9 ? 0 : Number(value.toPrecision(12));
  });
  return { min, max, step, ticks };
}

function svgPathForProfile(points, yKey) {
  let started = false;
  let path = "";
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i];
    const x = point.x;
    const y = point[yKey];
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      started = false;
      continue;
    }
    path += `${started ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)} `;
    started = true;
  }
  return path.trim();
}

function drawFR24ProfileChart() {
  const svg = elements.fr24ProfileSvg;
  const profile = state.fr24ProfilePoints;
  if (!svg || profile.length < 2) {
    state.fr24ProfileLayout = null;
    if (svg) {
      svg.innerHTML = "";
    }
    return;
  }

  const chartElement = svg.parentElement || svg;
  const chartRect = chartElement.getBoundingClientRect();
  // viewBox 必须与 SVG 的布局视口同宽高。移动竖屏图表只有 98px 高，
  // 旧的 120px 下限配合 preserveAspectRatio="none" 会把坐标轴文字纵向压缩。
  // clientWidth/clientHeight 使用 zoom 前的布局尺寸，外层 CSS zoom 会再统一缩放两轴。
  const width = Math.max(1, Math.round(svg.clientWidth || chartElement.clientWidth || chartRect.width || 640));
  const height = Math.max(1, Math.round(svg.clientHeight || chartElement.clientHeight || chartRect.height || 190));
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const fontSizeReduction = deviceFontSizeReductionPx();
  const labelFontSize = Math.max(1, clampNumber(Math.min(width / 62, height / 15), 10, 12.5) - fontSizeReduction);
  const xLabelFontSize = Math.max(1, clampNumber(Math.min(width / 72, height / 17), 9.5, 11.5) - fontSizeReduction);
  const plot = {
    left: Math.round(clampNumber(width * 0.11, 54, 74)),
    right: Math.round(clampNumber(width * 0.035, 18, 34)),
    top: Math.round(clampNumber(height * 0.1, 16, 26)),
    bottom: Math.round(clampNumber(height * 0.2, 36, 50)),
  };
  const plotWidth = width - plot.left - plot.right;
  const plotHeight = height - plot.top - plot.bottom;
  const timestamps = [];
  const altitudeValues = [];
  const speedValues = [];
  for (let i = 0; i < profile.length; i += 1) {
    const point = profile[i];
    if (Number.isFinite(point.timestamp)) timestamps.push(point.timestamp);
    if (Number.isFinite(point.altitude)) altitudeValues.push(point.altitude);
    if (Number.isFinite(point.speed)) speedValues.push(point.speed);
  }
  const timeStats = arrayMinMax(timestamps);
  const minTime = timeStats ? timeStats.min : 0;
  const maxTime = timeStats ? timeStats.max : 0;
  const useTimeAxis = Boolean(timeStats && timeStats.count >= 2 && maxTime > minTime);
  const altitudeRange = fr24AltitudeAxis(
    altitudeValues,
    Math.round(clampNumber(plotHeight / 40, 4, 6)),
  );
  const speedRange = paddedRange(speedValues, 20);
  const xForPoint = (point, index) => {
    if (useTimeAxis && Number.isFinite(point.timestamp)) {
      return plot.left + ((point.timestamp - minTime) / Math.max(1, maxTime - minTime)) * plotWidth;
    }
    return plot.left + (index / Math.max(1, profile.length - 1)) * plotWidth;
  };
  const yForAltitude = (altitude) => plot.top + (1 - ((altitude - altitudeRange.min) / Math.max(1, altitudeRange.max - altitudeRange.min))) * plotHeight;
  const yForSpeed = (speed) => plot.top + (1 - ((speed - speedRange.min) / Math.max(1, speedRange.max - speedRange.min))) * plotHeight;
  let xMonotonic = true;
  let prevX = -Infinity;
  const plotted = profile.map((point, index) => {
    const x = xForPoint(point, index);
    if (x < prevX) {
      xMonotonic = false;
    }
    prevX = x;
    return {
      ...point,
      x,
      altitudeY: Number.isFinite(point.altitude) ? yForAltitude(point.altitude) : null,
      speedY: Number.isFinite(point.speed) ? yForSpeed(point.speed) : null,
    };
  });

  const altitudePath = svgPathForProfile(decimateProfileForSvg(plotted, plotWidth, "altitudeY"), "altitudeY");
  const speedPath = svgPathForProfile(decimateProfileForSvg(plotted, plotWidth, "speedY"), "speedY");
  const dayTheme = document.documentElement.dataset.theme === "day";
  const gridStroke = dayTheme ? "rgba(70, 111, 139, 0.22)" : "rgba(148, 188, 218, 0.18)";
  const axisStroke = dayTheme ? "rgba(43, 84, 112, 0.42)" : "rgba(148, 188, 218, 0.32)";
  const labelFill = dayTheme ? "rgba(39, 73, 98, 0.82)" : "rgba(203, 222, 238, 0.84)";
  const noDataFill = dayTheme ? "rgba(50, 80, 104, 0.72)" : "rgba(203, 222, 238, 0.72)";
  const cursorLineStroke = dayTheme ? "rgba(15, 76, 146, 0.92)" : "rgba(237, 244, 255, 0.96)";
  const altitudeDotStroke = dayTheme ? "#0f2d4a" : "white";
  const yGrid = altitudeRange.ticks.map((altitude) => {
    const y = yForAltitude(altitude);
    const label = altitudeValues.length ? formatFR24Altitude(altitude) : "";
    return `
      <line x1="${plot.left}" y1="${y.toFixed(1)}" x2="${(width - plot.right).toFixed(1)}" y2="${y.toFixed(1)}" stroke="${gridStroke}" stroke-width="1" />
      <text x="${(plot.left - 8).toFixed(1)}" y="${(y + labelFontSize * 0.32).toFixed(1)}" fill="${labelFill}" font-size="${labelFontSize.toFixed(1)}" font-weight="700" text-anchor="end">${escapeHtml(label)}</text>
    `;
  }).join("");
  const xTickCount = Math.round(clampNumber(plotWidth / 118 + 1, 3, 7));
  const xLabelY = height - Math.max(8, plot.bottom * 0.3);
  const xGrid = Array.from({ length: xTickCount }, (_, index) => {
    const level = index / Math.max(1, xTickCount - 1);
    const x = plot.left + level * plotWidth;
    const label = useTimeAxis
      ? formatFR24ProfileAxisTime(minTime + level * (maxTime - minTime))
      : `${Math.round(level * 100)}%`;
    return `
      <line x1="${x.toFixed(1)}" y1="${plot.top}" x2="${x.toFixed(1)}" y2="${(height - plot.bottom).toFixed(1)}" stroke="${gridStroke}" stroke-width="1" />
      <text x="${x.toFixed(1)}" y="${xLabelY.toFixed(1)}" fill="${labelFill}" font-size="${xLabelFontSize.toFixed(1)}" font-weight="700" text-anchor="middle">${escapeHtml(label)}</text>
    `;
  }).join("");
  const noData = !altitudeValues.length && !speedValues.length
    ? `<text x="${width / 2}" y="${height / 2}" fill="${noDataFill}" font-size="${Math.max(1, clampNumber(width / 44, 12, 14) - fontSizeReduction).toFixed(1)}" font-weight="700" text-anchor="middle">${escapeHtml(t("query.profileNoData"))}</text>`
    : "";
  const altitudeStrokeWidth = clampNumber(height / 54, 2.8, 3.8);
  const speedStrokeWidth = clampNumber(height / 78, 1.9, 2.8);
  const cursorStrokeWidth = clampNumber(height / 125, 1.2, 1.7);
  const altitudeDotRadius = clampNumber(height / 42, 3.8, 5.2);
  const speedDotRadius = clampNumber(height / 50, 3.4, 4.6);

  svg.innerHTML = `
    <rect x="0" y="0" width="${width}" height="${height}" fill="transparent" />
    ${xGrid}
    ${yGrid}
    <line x1="${plot.left}" y1="${plot.top}" x2="${plot.left}" y2="${height - plot.bottom}" stroke="${axisStroke}" stroke-width="1.2" />
    <line x1="${plot.left}" y1="${height - plot.bottom}" x2="${width - plot.right}" y2="${height - plot.bottom}" stroke="${axisStroke}" stroke-width="1.2" />
    ${altitudePath ? `<path d="${altitudePath}" fill="none" stroke="#2f96ff" stroke-width="${altitudeStrokeWidth.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" />` : ""}
    ${speedPath ? `<path d="${speedPath}" fill="none" stroke="rgba(255, 198, 86, 0.95)" stroke-width="${speedStrokeWidth.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" />` : ""}
    ${noData}
    <line id="fr24ProfileCursorLine" x1="0" y1="${plot.top}" x2="0" y2="${height - plot.bottom}" stroke="${cursorLineStroke}" stroke-width="${cursorStrokeWidth.toFixed(1)}" stroke-dasharray="6 6" />
    <circle id="fr24ProfileCursorAltitude" cx="0" cy="0" r="${altitudeDotRadius.toFixed(1)}" fill="#2f96ff" stroke="${altitudeDotStroke}" stroke-width="${cursorStrokeWidth.toFixed(1)}" />
    <circle id="fr24ProfileCursorSpeed" cx="0" cy="0" r="${speedDotRadius.toFixed(1)}" fill="#ffc656" stroke="rgba(20, 28, 38, 0.72)" stroke-width="${Math.max(1, cursorStrokeWidth - 0.2).toFixed(1)}" />
  `;
  state.fr24ProfileLayout = {
    width,
    height,
    plotLeft: plot.left,
    plotRight: width - plot.right,
    points: plotted,
    xMonotonic,
    cursorLine: svg.querySelector("#fr24ProfileCursorLine"),
    cursorAltitude: svg.querySelector("#fr24ProfileCursorAltitude"),
    cursorSpeed: svg.querySelector("#fr24ProfileCursorSpeed"),
  };
}

function updateFR24TrackCursorMarker(point) {
  if (!point || !shouldShowFR24ProfilePanel()) {
    fr24CursorLayerGroup.clearLayers();
    fr24TrackCursorMarkers = [];
    return;
  }
  const offsets = trackExtent ? displayWorldOffsets(trackExtent) : [0];
  while (fr24TrackCursorMarkers.length > offsets.length) {
    const extra = fr24TrackCursorMarkers.pop();
    if (extra) fr24CursorLayerGroup.removeLayer(extra);
  }
  offsets.forEach((offset, index) => {
    const latlng = [point.lat, point.lon + offset];
    let marker = fr24TrackCursorMarkers[index];
    if (!marker) {
      marker = L.marker(latlng, {
        pane: "routePane",
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: "fr24-track-position-icon",
          html: "<span></span>",
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
      });
      fr24TrackCursorMarkers.push(marker);
    } else {
      marker.setLatLng(latlng);
    }
    if (!fr24CursorLayerGroup.hasLayer(marker)) {
      marker.addTo(fr24CursorLayerGroup);
    }
  });
}

function updateFR24ProfileCursor(index) {
  const profile = state.fr24ProfilePoints;
  if (!profile.length) {
    updateFR24TrackCursorMarker(null);
    if (elements.fr24ProfileReadout) {
      elements.fr24ProfileReadout.textContent = "--";
    }
    return;
  }
  const clampedIndex = Math.round(clampNumber(index, 0, profile.length - 1));
  state.fr24ProfileCursorIndex = clampedIndex;
  if (elements.fr24ProfileSlider) {
    elements.fr24ProfileSlider.max = String(profile.length - 1);
    elements.fr24ProfileSlider.value = String(clampedIndex);
  }
  const point = profile[clampedIndex];
  if (elements.fr24ProfileReadout) {
    elements.fr24ProfileReadout.textContent = t("query.profileReadout", {
      time: formatFR24ProfileTime(point, clampedIndex, profile.length),
      altitude: formatFR24Altitude(point.altitude),
      speed: formatFR24Speed(point.speed),
    });
  }
  const layout = state.fr24ProfileLayout;
  const plotted = layout?.points?.[clampedIndex];
  if (layout && plotted) {
    const xText = plotted.x.toFixed(1);
    if (layout.cursorLine) {
      layout.cursorLine.setAttribute("x1", xText);
      layout.cursorLine.setAttribute("x2", xText);
    }
    if (layout.cursorAltitude) {
      layout.cursorAltitude.setAttribute("cx", xText);
      layout.cursorAltitude.setAttribute("cy", Number.isFinite(plotted.altitudeY) ? plotted.altitudeY.toFixed(1) : "0");
      layout.cursorAltitude.setAttribute("visibility", Number.isFinite(plotted.altitudeY) ? "visible" : "hidden");
    }
    if (layout.cursorSpeed) {
      layout.cursorSpeed.setAttribute("cx", xText);
      layout.cursorSpeed.setAttribute("cy", Number.isFinite(plotted.speedY) ? plotted.speedY.toFixed(1) : "0");
      layout.cursorSpeed.setAttribute("visibility", Number.isFinite(plotted.speedY) ? "visible" : "hidden");
    }
  }
  updateFR24TrackCursorMarker(point);
}

function updateFR24ProfilePanel() {
  if (!elements.fr24ProfileCard) {
    return;
  }
  const visible = shouldShowFR24ProfilePanel();
  visibleProfileTrack = visible ? state.fr24TrackPayload : null;
  const points = visible ? fr24ProfileDataPoints() : [];
  state.fr24ProfilePoints = points;
  elements.fr24ProfileCard.classList.toggle("hidden", points.length < 2);
  if (points.length < 2) {
    state.fr24ProfileLayout = null;
    if (elements.fr24ProfileSvg) {
      elements.fr24ProfileSvg.innerHTML = "";
    }
    if (elements.fr24ProfileReadout) {
      elements.fr24ProfileReadout.textContent = "--";
    }
    updateFR24TrackCursorMarker(null);
    return;
  }
  drawFR24ProfileChart();
  updateFR24ProfileCursor(state.fr24ProfileCursorIndex);
}

function scheduleFR24ProfileChartResize(delay = 0) {
  if (delay > 0) {
    window.setTimeout(() => scheduleFR24ProfileChartResize(), delay);
    return;
  }
  if (state.fr24ProfileResizeFrame) {
    window.cancelAnimationFrame(state.fr24ProfileResizeFrame);
  }
  state.fr24ProfileResizeFrame = window.requestAnimationFrame(() => {
    state.fr24ProfileResizeFrame = null;
    if (!state.fr24ProfilePoints.length || elements.fr24ProfileCard?.classList.contains("hidden")) {
      return;
    }
    drawFR24ProfileChart();
    updateFR24ProfileCursor(state.fr24ProfileCursorIndex);
  });
}

function ensureFR24ProfileResizeObserver() {
  if (state.fr24ProfileResizeObserver || !window.ResizeObserver) {
    return;
  }
  const targets = new Set([
    elements.detailPanel,
    elements.fr24ProfileCard,
    elements.fr24ProfileSvg?.parentElement,
  ].filter(Boolean));
  if (!targets.size) {
    return;
  }
  state.fr24ProfileResizeObserver = new ResizeObserver(() => scheduleFR24ProfileChartResize());
  targets.forEach((target) => state.fr24ProfileResizeObserver.observe(target));
}

function fr24ProfileIndexFromClientX(clientX) {
  const layout = state.fr24ProfileLayout;
  const svg = elements.fr24ProfileSvg;
  if (!layout || !svg || !layout.points.length) {
    return 0;
  }
  const rect = svg.getBoundingClientRect();
  const x = rect.width > 0
    ? ((clientX - rect.left) / rect.width) * layout.width
    : layout.plotLeft;
  const pts = layout.points;
  if (layout.xMonotonic) {
    let low = 0;
    let high = pts.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (pts[mid].x < x) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    if (low > 0 && Math.abs(pts[low - 1].x - x) <= Math.abs(pts[low].x - x)) {
      return low - 1;
    }
    return low;
  }
  let bestIndex = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < pts.length; i += 1) {
    const distance = Math.abs(pts[i].x - x);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = i;
    }
  }
  return bestIndex;
}

function handleFR24ProfilePointer(event) {
  if (!state.fr24ProfilePoints.length) {
    return;
  }
  event.preventDefault();
  state.fr24ProfilePendingClientX = event.clientX;
  if (state.fr24ProfilePointerFrame) {
    return;
  }
  state.fr24ProfilePointerFrame = window.requestAnimationFrame(() => {
    state.fr24ProfilePointerFrame = 0;
    if (state.fr24ProfilePendingClientX === null || !state.fr24ProfilePoints.length) {
      return;
    }
    const clientX = state.fr24ProfilePendingClientX;
    state.fr24ProfilePendingClientX = null;
    updateFR24ProfileCursor(fr24ProfileIndexFromClientX(clientX));
  });
}

function drawTrackGeometry({ track_points: points, planned }) {
  const paths = { solid: [], dashed: [] };
  const offsets = displayWorldOffsets(trackExtent);
  trackWorlds = offsets.join();
  const segments = planned ? [{ points, dashed: true }] : splitFR24TrackSegments(points);
  for (const offset of offsets) {
    for (const segment of segments) {
      const group = segment.dashed ? paths.dashed : paths.solid;
      group.push(segment.points.map(point => [point.lat, point.lon + offset]));
    }
  }
  const darkMap = isTelemetryDarkMap();
  fr24TrackLayerGroup.clearLayers();
  for (const [kind, lines] of Object.entries(paths)) {
    if (!lines.length) continue;
    const dashed = kind === "dashed";
    const dashArray = dashed ? (planned ? "10 9" : "7 8") : null;
    const baseWeight = routeStrokeWeight(dashed ? 2.8 : 3.4);
    if (darkMap) {
      L.polyline(lines, {
        pane: "routePane",
        renderer: routeRenderer,
        color: "rgba(5, 11, 20, 0.88)",
        weight: baseWeight + 2.4,
        opacity: dashed ? 0.88 : 0.94,
        interactive: false,
        lineCap: "round",
        lineJoin: "round",
        dashArray,
      }).addTo(fr24TrackLayerGroup);
    }
    L.polyline(lines, {
      pane: "routePane",
      renderer: routeRenderer,
      color: darkMap
        ? (planned ? "#a9bfd4" : "#d4e2f0")
        : (planned ? "#4f5965" : "#182230"),
      weight: baseWeight,
      opacity: darkMap ? (dashed ? 0.92 : 0.98) : (dashed ? 0.86 : 0.92),
      interactive: false,
      lineCap: "round",
      lineJoin: "round",
      dashArray,
    }).addTo(fr24TrackLayerGroup);
  }
  if (visibleProfileTrack === state.fr24TrackPayload && state.fr24ProfilePoints.length) {
    const cursorPoint = state.fr24ProfilePoints[clampNumber(state.fr24ProfileCursorIndex, 0, state.fr24ProfilePoints.length - 1)];
    updateFR24TrackCursorMarker(cursorPoint);
  }
}

function renderFR24TrackPayload(payload, { fitBounds = false, resetCursor = true } = {}) {
  const clonedPayload = cloneFR24TrackPayload(payload);
  const basePoints = clonedPayload?.track_points || [];
  if (basePoints.length < 2) {
    fr24TrackLayerGroup.clearLayers();
    fr24CursorLayerGroup.clearLayers();
    fr24TrackCursorMarkers = [];
    state.fr24TrackPayload = null;
    flightLog?.comparisonChanged();
    state.fr24ProfileCursorIndex = 0;
    applyMapOverlayVisibility();
    updateTrackHistoryControlState();
    return 0;
  }
  state.fr24TrackPayload = clonedPayload;
  flightLog?.comparisonChanged();
  trackExtent = longitudeExtent(basePoints);
  state.fr24ProfileCursorIndex = resetCursor
    ? 0
    : clampNumber(state.fr24ProfileCursorIndex, 0, basePoints.length - 1);
  drawTrackGeometry(clonedPayload);
  if (fitBounds) {
    // 只用坐标计算视野，不把透明辅助 polyline 留在 FR24 图层中；
    // 这样图层统计和撤销快照都只包含用户真正看得到的轨迹。
    const bounds = L.latLngBounds(basePoints.map(latLngForPoint));
    markRouteViewportIntent("focused");
    state.programmaticMapViewUntil = performance.now() + 1200;
    map.fitBounds(bounds, { padding: [36, 36] });
  }
  applyMapOverlayVisibility();
  updateTrackHistoryControlState();
  return basePoints.length;
}

function drawFR24TrackPoints(trackPoints, { fitBounds = true, recordHistory = true, planned = false } = {}) {
  const basePoints = normalizedFR24TrackPoints(trackPoints);
  if (basePoints.length < 2) return 0;
  if (recordHistory) {
    pushDrawingUndoState();
  }
  const count = renderFR24TrackPayload({ track_points: basePoints, planned }, { fitBounds, resetCursor: true });
  updateTrackHistoryControlState();
  return count;
}

async function downloadAndDrawFR24Track(key) {
  const flight = getFR24FlightByKey(key);
  if (!flight || state.fr24BusyByKey.has(key) || isFR24CancelledFlight(flight)) {
    return;
  }
  const planned = isFR24PlannedFlight(flight);
  const controller = new AbortController();
  beginFR24CardProgress(key, t(planned ? "query.phasePlanning" : "query.phaseDownloading"), controller);
  const requestVersion = ++state.fr24QueryRequestVersion;
  setFR24QueryBusy(true);
  setFR24QueryStatus(t(planned ? "query.planning" : "query.downloading"));
  try {
    if (planned) {
      const { departure, arrival } = await resolveFR24Airports(flight, controller.signal);
      if (requestVersion !== state.fr24QueryRequestVersion) return;
      const params = new URLSearchParams({
        departure, arrival, route: "", departure_runway: "ALL", arrival_runway: "ALL",
      });
      const { points } = await fetchJson(`/api/route/resolve?${params}`, { signal: controller.signal });
      throwIfAborted(controller.signal);
      if (requestVersion !== state.fr24QueryRequestVersion) return;
      if (!Array.isArray(points) || points.length < 2
          || points[0]?.ident !== departure || points[points.length - 1]?.ident !== arrival
          || !points.every(point => Number.isFinite(point?.lat) && Number.isFinite(point.lon))) {
        throw new Error(t("query.plannedRouteUnavailable"));
      }
      const count = drawFR24TrackPoints(points, { planned: true });
      setFR24CurrentDrawnCard(key);
      const message = t("query.plannedDrawn", { departure, arrival, count });
      setFR24QueryStatus(message);
      setStatus(message, false, "success");
      return;
    }
    const payload = await fetchFR24TrackPayload(flight, { signal: controller.signal });
    throwIfAborted(controller.signal);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const count = drawFR24TrackPoints(payload.track_points || []);
    if (count < 2) {
      throw new Error(t("error.fr24NotEnough"));
    }
    setFR24CurrentDrawnCard(key);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    invalidateDetailRefresh("fr24-cache-status");
    updateFR24CacheSummary(payload.cache || state.fr24CacheStatus || {});
    updateFR24AccessSummary(payload.access || state.fr24AccessStatus || {});
    setFR24QueryStatus(t("query.drawn", { count }));
    // Drawing is the primary action. Airport synchronization is useful for a
    // later match, but a partial/mismatched airport record must not turn the
    // first click into a download-only pass that requires a second click.
    try {
      await syncPlanAirportsFromFR24Flight({ ...flight, ...payload.flight }, {
        signal: controller.signal, requestVersion,
      });
    } catch (syncError) {
      if (isAbortError(syncError)) {
        throw syncError;
      }
      setFR24QueryStatus(`${t("query.drawn", { count })} ${syncError.message}`, true, requestVersion);
    }
  } catch (error) {
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    if (isAbortError(error)) {
      setFR24QueryStatus(t("query.cancelled"));
    } else {
      const message = localizedErrorMessage(error.message);
      setFR24QueryStatus(message, true);
    }
  } finally {
    finishFR24CardProgress(key, controller);
    if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
  }
}

async function matchFR24FlightTrack(key) {
  const flight = getFR24FlightByKey(key);
  if (!flight || state.fr24BusyByKey.has(key) || isFR24CancelledFlight(flight)) {
    return;
  }
  if (isFR24PlannedFlight(flight)) {
    setFR24QueryStatus(t("query.plannedMatchUnavailable"), true);
    return;
  }
  const controller = beginRouteOperation(t("track.operation"));
  beginFR24CardProgress(key, t("query.phaseDownloading"), controller);
  const requestVersion = ++state.fr24QueryRequestVersion;
  setFR24QueryBusy(true);
  setFR24QueryStatus(t("query.matching"));
  try {
    const download = await fetchFR24TrackPayload(flight, { signal: controller.signal });
    throwIfAborted(controller.signal);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const route = await resolveFR24Airports({ ...flight, ...download.flight }, controller.signal, { allowManual: true });
    if (!route) {
      setFR24QueryStatus(t("route.needAirports"), true);
      return;
    }
    throwIfAborted(controller.signal);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    setFR24CardProgressPhase(key, t("query.phaseMatching"));
    if (!Array.isArray(download.track_points) || download.track_points.length < 2) {
      throw new Error(t("error.fr24NotEnough"));
    }
    invalidateDetailRefresh("fr24-cache-status");
    updateFR24CacheSummary(download.cache || state.fr24CacheStatus || {});
    updateFR24AccessSummary(download.access || state.fr24AccessStatus || {});
    const payload = await fetchJson("/api/route/track-match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        departure: route.departure,
        arrival: route.arrival,
        track_points: download.track_points || [],
      }),
      signal: controller.signal,
    });
    throwIfAborted(controller.signal);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const drawnCount = drawFR24TrackPoints(download.track_points, { fitBounds: false });
    if (drawnCount < 2) throw new Error(t("error.fr24NotEnough"));
    setFR24CurrentDrawnCard(key);
    if (state.currentRoutePayload && !state.preTrackMatchRoutePayload) {
      state.preTrackMatchRoutePayload = cloneJSON(state.currentRoutePayload);
      state.preTrackMatchAirports = cloneJSON(state.currentRouteAirports);
      state.preTrackMatchRouteLayerKind = state.currentRouteLayerKind;
    }
    for (const slot of ["departure", "arrival"]) {
      if (elements[`${slot}Input`].value.trim().toUpperCase() !== route[slot]) {
        elements[`${slot}Input`].value = route[slot];
        state.selectedRunways[slot] = "ALL";
      }
    }
    await applyRoutePayload(payload, route.departure, route.arrival, {
      signal: controller.signal,
      trackMatch: true,
      routeLayerKind: "route",
    });
    const message = t("query.matched", {
      message: currentLanguage() === "zh-Hans" && payload.message ? payload.message : t("track.importMatchedFallback"),
      distance: Math.round(payload.distance_nm || 0),
    });
    setFR24QueryStatus(message);
    setStatus(message, false, "success");
  } catch (error) {
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    if (isAbortError(error)) {
      setFR24QueryStatus(t("query.cancelled"));
      setStatus(t("track.stopped"));
    } else {
      const message = localizedErrorMessage(error.message);
      setFR24QueryStatus(message, true);
    }
  } finally {
    finishFR24CardProgress(key, controller);
    if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
    endRouteOperation(controller);
  }
}

async function matchCurrentFR24Track() {
  const trackPoints = state.fr24TrackPayload?.track_points || [];
  if (trackPoints.length < 2 || state.fr24TrackPayload?.planned === true) {
    setFR24QueryStatus(t("query.noFR24Track"), true);
    return;
  }
  const route = currentQueryRouteInputs();
  if (!route) {
    return;
  }
  const controller = beginRouteOperation(t("track.operation"));
  const requestVersion = ++state.fr24QueryRequestVersion;
  setFR24QueryBusy(true);
  setFR24QueryStatus(t("query.matching"));
  try {
    if (state.currentRoutePayload && !state.preTrackMatchRoutePayload) {
      state.preTrackMatchRoutePayload = cloneJSON(state.currentRoutePayload);
      state.preTrackMatchAirports = cloneJSON(state.currentRouteAirports);
      state.preTrackMatchRouteLayerKind = state.currentRouteLayerKind;
    }
    const payload = await fetchJson("/api/route/track-match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        departure: route.departure,
        arrival: route.arrival,
        track_points: trackPoints,
      }),
      signal: controller.signal,
    });
    throwIfAborted(controller.signal);
    await applyRoutePayload(payload, route.departure, route.arrival, {
      signal: controller.signal,
      trackMatch: true,
      routeLayerKind: "route",
    });
    const message = t("query.matched", {
      message: currentLanguage() === "zh-Hans" && payload.message
        ? payload.message
        : t("track.importMatchedFallback"),
      distance: Math.round(payload.distance_nm || 0),
    });
    setFR24QueryStatus(message);
    setStatus(message, false, "success");
  } catch (error) {
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    if (isAbortError(error)) {
      setFR24QueryStatus(t("query.cancelled"));
      setStatus(t("track.stopped"));
    } else {
      setFR24QueryStatus(localizedErrorMessage(error.message), true);
    }
  } finally {
    if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
    endRouteOperation(controller);
  }
}

function clearFR24TrackDrawing(options = {}) {
  cancelFR24CardOperations();
  const eventLike = options && typeof options === "object" && "target" in options;
  const recordHistory = eventLike ? true : options.recordHistory !== false;
  if (!state.fr24TrackPayload) {
    setFR24CurrentDrawnCard(null);
    setFR24QueryStatus(t("query.noFR24Track"), true);
    updateTrackHistoryControlState();
    return;
  }
  if (recordHistory) {
    pushDrawingUndoState();
  }
  fr24TrackLayerGroup.clearLayers();
  fr24CursorLayerGroup.clearLayers();
  fr24TrackCursorMarkers = [];
  state.fr24TrackPayload = null;
  flightLog?.comparisonChanged();
  setFR24CurrentDrawnCard(null);
  state.fr24ProfileCursorIndex = 0;
  applyMapOverlayVisibility();
  updateTrackHistoryControlState();
  setFR24QueryStatus(t("query.fr24TrackCleared"));
}

async function restoreFR24MatchedRoute() {
  if (!state.preTrackMatchRoutePayload || !state.preTrackMatchAirports) {
    setFR24QueryStatus(t("query.noRestore"), true);
    return;
  }
  const controller = beginRouteOperation(t("query.restoreMatch"));
  const restoredDeparture = state.preTrackMatchAirports.departure || "";
  const restoredArrival = state.preTrackMatchAirports.arrival || "";
  try {
    if (elements.departureInput && restoredDeparture) {
      elements.departureInput.value = restoredDeparture;
    }
    if (elements.arrivalInput && restoredArrival) {
      elements.arrivalInput.value = restoredArrival;
    }
    await applyRoutePayload(
      cloneJSON(state.preTrackMatchRoutePayload),
      restoredDeparture,
      restoredArrival,
      { signal: controller.signal, routeLayerKind: state.preTrackMatchRouteLayerKind || inferRouteLayerKind(state.preTrackMatchRoutePayload) },
    );
    state.preTrackMatchRoutePayload = null;
    state.preTrackMatchAirports = null;
    state.preTrackMatchRouteLayerKind = null;
    setFR24QueryStatus(t("query.restored"));
    setStatus(t("query.restored"));
  } catch (error) {
    if (isAbortError(error)) {
      setStatus(t("track.stopped"));
    } else {
      setErrorStatus(error);
    }
  } finally {
    endRouteOperation(controller);
  }
}

async function deleteFR24CachedFlight(key) {
  const flight = state.fr24CacheFlights.get(key);
  const cacheKey = flight?.cache_key || flight?.fr24_id;
  if (!flight || !cacheKey) {
    return;
  }
  const label = flightPrimaryLabel(flight);
  if (!window.confirm(t("query.cacheDeleteConfirm", { flight: label }))) {
    return;
  }
  const requestVersion = ++state.fr24QueryRequestVersion;
  setFR24QueryBusy(true);
  setFR24QueryStatus(t("query.cacheLoading"));
  try {
    const payload = await fetchJson("/api/fr24/cache/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cache_key: cacheKey }),
    });
    invalidateDetailRefresh("fr24-cache-status");
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    updateFR24CacheSummary(payload.cache || state.fr24CacheStatus || {});
    await searchFR24Cache(requestVersion);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    setFR24QueryStatus(t("query.cacheDeleted"));
  } catch (error) {
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const message = localizedErrorMessage(error.message);
    setFR24QueryStatus(message, true);
  } finally {
    if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
  }
}

async function setFR24CacheFavorite(key, favorite) {
  const flight = state.fr24CacheFlights.get(key);
  const cacheKey = flight?.cache_key || flight?.fr24_id;
  if (!flight || !cacheKey) {
    return;
  }
  const requestVersion = ++state.fr24QueryRequestVersion;
  setFR24QueryBusy(true);
  setFR24QueryStatus(t("query.cacheLoading"));
  try {
    const payload = await fetchJson("/api/fr24/cache/favorite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cache_key: cacheKey, favorite: Boolean(favorite) }),
    });
    invalidateDetailRefresh("fr24-cache-status");
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    updateFR24CacheSummary(payload.cache || state.fr24CacheStatus || {});
    await searchFR24Cache(requestVersion);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const message = favorite ? t("query.cacheFavorited") : t("query.cacheUnfavorited");
    setFR24QueryStatus(message);
  } catch (error) {
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const message = localizedErrorMessage(error.message);
    setFR24QueryStatus(message, true);
  } finally {
    if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
  }
}

async function shareFR24CachedFlight(key) {
  const flight = state.fr24CacheFlights.get(key);
  const cacheKey = flight?.cache_key || flight?.fr24_id;
  if (!flight || !cacheKey) {
    return;
  }
  const requestVersion = ++state.fr24QueryRequestVersion;
  setFR24QueryBusy(true);
  setFR24QueryStatus(t("query.cacheSharing"));
  try {
    const payload = await fetchJson("/api/fr24/cache/share", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cache_key: cacheKey }),
    });
    invalidateDetailRefresh("fr24-cache-status");
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    updateFR24CacheSummary(payload.cache || state.fr24CacheStatus || {});
    if (!payload.share_path && !payload.download_url) {
      throw new Error(t("query.cacheDirectoryFailed"));
    }
    await runtime.shareFile({
      path: payload.share_path || "",
      title: payload.filename || flightPrimaryLabel(flight),
      downloadURL: payload.download_url || "",
    });
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    await searchFR24Cache(requestVersion);
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    setFR24QueryStatus(t("query.cacheShareReady"));
  } catch (error) {
    if (requestVersion !== state.fr24QueryRequestVersion) return;
    const message = localizedErrorMessage(error.message);
    setFR24QueryStatus(message, true);
  } finally {
    if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
  }
}

async function clearFR24Cache() {
  if (state.fr24ClearingCache) {
    return;
  }
  state.fr24ClearingCache = true;
  if (elements.fr24ClearCacheButton) {
    elements.fr24ClearCacheButton.disabled = true;
  }
  try {
    const status = state.fr24CacheStatus || await refreshFR24CacheStatus();
    const size = formatBytes(status.size_bytes || 0);
    const count = formatCount(status.file_count || 0);
    if (!window.confirm(`${t("query.clearCacheConfirm")}\n\n${t("query.cacheSummary", { size, count })}`)) {
      return;
    }
    const requestVersion = ++state.fr24QueryRequestVersion;
    setFR24QueryBusy(true);
    try {
      const payload = await fetchJson("/api/fr24/cache/clear", { method: "POST" });
      invalidateDetailRefresh("fr24-cache-status");
      if (requestVersion !== state.fr24QueryRequestVersion) return;
      updateFR24CacheSummary(payload);
      await searchFR24Cache(requestVersion);
      if (requestVersion !== state.fr24QueryRequestVersion) return;
      const favoriteCount = Number(payload.favorite_count || 0);
      const message = favoriteCount > 0
        ? t("query.cacheClearedWithFavorites", { count: formatCount(favoriteCount) })
        : t("query.cacheCleared");
      setFR24QueryStatus(message);
    } finally {
      if (requestVersion === state.fr24QueryRequestVersion) setFR24QueryBusy(false);
    }
  } finally {
    state.fr24ClearingCache = false;
    if (elements.fr24ClearCacheButton) {
      elements.fr24ClearCacheButton.disabled = false;
    }
  }
}

function handleFR24FlightAction(event) {
  const button = event.target instanceof Element ? event.target.closest("[data-fr24-action]") : null;
  if (!button) {
    return;
  }
  event.preventDefault();
  const key = button.getAttribute("data-fr24-key");
  const action = button.dataset.fr24Action;
  if (action === "cancel") {
    cancelFR24CardProgress(key);
  } else if (action === "history") {
    loadFR24History(key).catch(setFR24ErrorStatus);
  } else if (action === "draw") {
    downloadAndDrawFR24Track(key).catch(setFR24ErrorStatus);
  } else if (action === "match") {
    matchFR24FlightTrack(key).catch(setFR24ErrorStatus);
  } else if (action === "delete-cache") {
    deleteFR24CachedFlight(key).catch(setFR24ErrorStatus);
  } else if (action === "favorite-cache") {
    setFR24CacheFavorite(key, button.dataset.fr24Favorite === "true").catch(setFR24ErrorStatus);
  } else if (action === "share-cache") {
    shareFR24CachedFlight(key).catch(setFR24ErrorStatus);
  }
}

const calculatePage = createCalculatePage({
  onProfileChange: () => flightLog?.planChanged(true),
  state,
  elements,
  t,
  tFallback,
  currentLanguage,
  escapeHtml,
  clampNumber,
  deviceFontSizeReductionPx,
  withDisplayLongitudes,
  normalizeLongitude,
  greatCircleDistanceNm,
  initialBearingDeg,
  procedureCacheKey,
  formatAltitudeRestriction,
  svgPathForProfile,
  apiResourceUrl,
  showGlobalToast,
  runtime,
});

function syncCalculateControls(options = {}) {
  calculatePage.syncControls(options);
}

function scheduleCalculateRender(delay = 0) {
  calculatePage.scheduleRender(delay);
}

function normalizeCalculateManufacturer(value) {
  return calculatePage.normalizeManufacturer(value);
}

function normalizeCalculateAircraft(value, manufacturer = state.calculateManufacturer) {
  return calculatePage.normalizeAircraft(value, manufacturer);
}

function isCalculateWeatherSource(value) {
  return calculatePage.hasWeatherSource(value);
}

function forEachCalculateLayer(callback) {
  calculatePage.forEachLayer(callback);
}

registerPlanPage({
  elements,
  buildRoute,
  clearAllMapDrawings,
  resetAndReplan,
  stopActiveRouteOperation,
});

registerAirportPage({
  elements,
  map,
  airportSlots: AIRPORT_SLOTS,
  airportForSlot,
  setActiveAirportSlot,
});

registerQueryPage({
  elements,
  state,
  t,
  formatBytes,
  formatCount,
  searchFR24Flights,
  importFR24GPX,
  matchCurrentFR24Track,
  searchFR24ManualHistory,
  handleFR24FlightAction,
  searchFR24Cache,
  clearFR24TrackDrawing,
  restoreFR24MatchedRoute,
  clearFR24Cache,
  refreshFR24CacheStatus,
  setFR24QueryStatus,
  openFR24CacheDirectory,
  openFR24VerificationBrowser,
  syncFR24BrowserSession,
  saveFR24Access,
  clearFR24Access,
  refreshFR24AccessStatus,
  probeFR24Access,
  updateFR24ProfileCursor,
  handleFR24ProfilePointer,
  ensureFR24ProfileResizeObserver,
  setErrorStatus: setFR24ErrorStatus,
});

calculatePage.registerEvents();

installLevelOptions(elements.uiZoomInput, uiZoomRuntime.allowedLevels, applyUIZoomLevel);
installLevelOptions(elements.mapTileZoomOffsetInput, MAP_TILE_ZOOM_OFFSETS, applyMapTileZoomOffset);
installLevelOptions(elements.settingsOverlayDensity, MAP_OVERLAY_DENSITIES, applyOverlayDensity);
function logUsesDrawer() {
  return isMobileWorkbenchLayout() && !(isPhoneWorkbench()
    && window.matchMedia("(max-width: 1024px) and (orientation: landscape)").matches);
}

function syncLogPage() {
  flightLog?.setTab(logUsesDrawer() ? state.activeMobileTab : state.activeDetailTab);
}

function showWorkbenchTab(tab) {
  if (document.body.classList.contains("map-expanded")) elements.mapExpandButton?.click();
  if (logUsesDrawer() || isPhoneWorkbench()) setMobileBottomTab(tab);
  else if (tab !== "plan") setDetailTab(tab);
  else elements.departureInput?.focus();
}

function showLogTab() {
  showWorkbenchTab("log");
}

// Do not overwrite saved map choices or fall back to an online provider when
// an active recording is using the opt-in offline basemap.
function setLogOffline(enabled) {
  if (Boolean(logOfflinePrevious) === enabled) return;
  if (enabled) {
    const mode = currentMapSourceMode();
    const type = mode === "online" && !state.appInitialized ? onlineBaseType() : state.baseMap;
    logOfflinePrevious = { type, mode };
    setMapSourceMode("offline", { persist: false });
    setBaseMap("offline", { persist: false, preserveSettingsMode: true, openManagerWhenUnavailable: false });
  } else {
    const previous = logOfflinePrevious;
    logOfflinePrevious = null;
    setMapSourceMode(previous.mode, { persist: false });
    setBaseMap(previous.type, { persist: false, preserveSettingsMode: true, openManagerWhenUnavailable: false });
  }
}

flightLog = createFlightLog({
  map, L, t, runtime, currentLanguage, showLogTab, setLogOffline,
  isDark: isTelemetryDarkMap, planeMarkup: telemetryPlaneIconMarkup,
  notify: (text, tone = "warning") => showGlobalToast(text, tone),
  scrollTop: () => { const host = detailScrollHost("log"); if (host) host.scrollTop = 0; },
  offlineName: () => activeOfflineResource()?.name || "",
  openMaps: () => openOfflineMapManagerFromSettings("manage"),
  showWorkbenchTab,
  openAirport: async (ident, slot) => {
    await loadAirportIntoPanel(ident, slot, { activate: true, focusMap: true });
    showWorkbenchTab("airport");
  },
  searchAirports: async query => {
    const payload = await fetchJson(`/api/search?q=${encodeURIComponent(query)}`);
    return payload?.results || [];
  },
  detectAirports: async ({ start, end }) => {
    const payload = await fetchJson("/api/airport/detect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        start_lat: start.lat,
        start_lon: start.lon,
        start_course: Number.isFinite(start.course) ? start.course : null,
        start_track: start.track,
        end_track: end.track,
        end_lat: end.lat,
        end_lon: end.lon,
        end_course: Number.isFinite(end.course) ? end.course : null,
      }),
    });
    const norm = entry => entry ? { ...entry, ident: entry.icao || entry.ident || "" } : null;
    return {
      departure: norm(payload?.departure),
      arrival: norm(payload?.arrival),
    };
  },
  matchTrackToPlan: async ({ departure, arrival, points, current }) => {
    const inputs = [elements.departureInput, elements.arrivalInput, elements.routeInput];
    const draft = inputs.map(input => input?.value);
    const controller = beginRouteOperation(t("track.operation"));
    try {
      const payload = await fetchJson("/api/route/track-match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ departure, arrival, track_points: points }),
        signal: controller.signal,
      });
      throwIfAborted(controller.signal);
      if (!current() || inputs.some((input, index) => input?.value !== draft[index])) {
        showGlobalToast(t("log.matchCancelled"), "warning");
        return null;
      }
      if (state.currentRoutePayload && !state.preTrackMatchRoutePayload) {
        state.preTrackMatchRoutePayload = cloneJSON(state.currentRoutePayload);
        state.preTrackMatchAirports = cloneJSON(state.currentRouteAirports);
        state.preTrackMatchRouteLayerKind = state.currentRouteLayerKind;
      }
      if (elements.departureInput) elements.departureInput.value = departure;
      if (elements.arrivalInput) elements.arrivalInput.value = arrival;
      state.selectedRunways.departure = "ALL";
      state.selectedRunways.arrival = "ALL";
      await applyRoutePayload(payload, departure, arrival, {
        signal: controller.signal,
        trackMatch: true,
        routeLayerKind: "route",
      });
      const message = t("query.matched", {
        message: currentLanguage() === "zh-Hans" && payload.message
          ? payload.message
          : t("track.importMatchedFallback"),
        distance: Math.round(payload.distance_nm || 0),
      });
      setStatus(message, false, "success");
      return payload;
    } finally {
      endRouteOperation(controller);
    }
  },
  planProfile: () => state.currentRoutePayload && state.calculateProfileData?.route?.payload === state.currentRoutePayload
    ? state.calculateProfileData.samples : null,
  flightPlan: () => ({
    departure: state.currentRouteAirports?.departure || elements.departureInput?.value || "",
    arrival: state.currentRouteAirports?.arrival || elements.arrivalInput?.value || "",
    plan: (state.currentRoutePayload?.points || []).map(({ lat, lon }) => ({ lat, lon: normalizeLongitude(lon) })),
  }),
  comparison: () => {
    const payload = state.fr24TrackPayload;
    if (!payload || payload.planned) return [];
    return normalizedFR24TrackPoints(payload.track_points).map(p => ({
      lat: p.lat, lon: normalizeLongitude(p.lon), time: p.timestamp,
      altitudeM: Number.isFinite(p.altitude_ft) ? p.altitude_ft * 0.3048 : null,
    }));
  },
  review: enabled => {
    if (Boolean(logOverlayOverrides) === enabled) return;
    logOverlayOverrides = enabled ? { route: false, manualRoute: false, fr24: false, procedures: false } : null;
    applyMapOverlayVisibility();
    invalidateNavLayout();
    scheduleRouteLabelRender();
  },
  telemetryRunning: () => state.telemetryMode !== "off",
  stopTelemetry: () => stopTelemetry({ silent: true }),
  fit: corners => {
    if (!corners?.length) return;
    markRouteViewportIntent("manual");
    map.fitBounds(L.latLngBounds(corners), { animate: false, maxZoom: 13, padding: routeAutoFitPadding() });
  },
});

registerSettingsPage({
  elements,
  t,
  requestDatabaseSelection,
  refreshDatabaseList,
  restoreBundledDatabase,
  handleDatabaseListAction,
  openOfflineMapManagerFromSettings,
  refreshOfflineMapStatus,
  refreshMapCacheStatus,
  clearMapCache,
  resetAllSettingsAndCaches,
  applyThemeMode,
  applyDarkMapEnabled,
  applyLanguageMode,
  applyWeightUnit,
  applyPressureUnit,
  applyAppIconStyle,
  applyAppIconChoice,
  applyMapSourceChoice,
  applyOnlineMapProvider,
  setStatus,
  setErrorStatus,
  applyTelemetryUdpConfig: configureTelemetryUdp,
  clearTelemetryTrail: clearActiveTelemetryTrail,
  refreshTelemetryState: refreshTelemetrySettingsState,
});

elements.procedureOverviewButtons.forEach((button) => {
  button.addEventListener("click", () => {
    activateProcedureOverview(
      button.dataset.procedureOverviewSlot,
      button.dataset.procedureOverviewType,
    ).catch(setErrorStatus);
  });
});

elements.mapExpandButton?.addEventListener("click", () => {
  const expanded = !document.body.classList.contains("map-expanded");
  document.body.classList.toggle("map-expanded", expanded);
  elements.mapExpandButton.classList.toggle("is-expanded", expanded);
  const label = expanded ? t("layout.restoreMap") : t("layout.expandMap");
  elements.mapExpandButton.setAttribute("aria-label", label);
  elements.mapExpandButton.setAttribute("title", label);
  window.setTimeout(() => {
    map.invalidateSize({ animate: false, pan: false });
    scheduleVectorMapResizeSync();
    scheduleFR24ProfileChartResize();
    scheduleCalculateRender();
    refreshNavOverlay();
  }, 180);
  scheduleFR24ProfileChartResize(260);
  scheduleCalculateRender(260);
});
elements.sidebarExpandButton?.addEventListener("click", () => {
  const expanded = !document.body.classList.contains("left-panel-expanded");
  document.body.classList.toggle("left-panel-expanded", expanded);
  elements.sidebarExpandButton.classList.toggle("is-expanded", expanded);
  const label = expanded ? t("layout.restoreSidebar") : t("layout.expandSidebar");
  elements.sidebarExpandButton.setAttribute("aria-label", label);
  elements.sidebarExpandButton.setAttribute("title", label);
  window.setTimeout(() => {
    map.invalidateSize({ animate: false, pan: false });
    scheduleVectorMapResizeSync();
    scheduleFR24ProfileChartResize();
    scheduleCalculateRender();
    refreshNavOverlay();
  }, 180);
  scheduleFR24ProfileChartResize(260);
  scheduleCalculateRender(260);
});
elements.detailModeTabButtons.forEach((button) => {
  button.addEventListener("click", () => {
    if (isPhoneWorkbench() && !logUsesDrawer()) setMobileBottomTab(button.dataset.detailTab);
    else setDetailTab(button.dataset.detailTab);
  });
});
elements.mobileBottomTabButtons.forEach((button) => {
  button.addEventListener("click", () => setMobileBottomTab(button.dataset.mobileTab));
});
function refreshTileDensity() {
  if (baseLayers.terrain?._plannerLayerSignature !== onlineMapTileLayerSignature()) {
    refreshOnlineBaseLayer();
  }
}

let dprMediaQuery = null;
function handleDevicePixelRatioChange() {
  watchDevicePixelRatio();
  refreshTileDensity();
  scheduleVectorMapResizeSync();
  invalidateNavLayout();
}
function watchDevicePixelRatio() {
  if (typeof window.matchMedia !== "function") {
    return;
  }
  dprMediaQuery?.removeEventListener?.("change", handleDevicePixelRatioChange);
  dprMediaQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  dprMediaQuery.addEventListener?.("change", handleDevicePixelRatioChange, { once: true });
}
watchDevicePixelRatio();

navigator.connection?.addEventListener?.("change", refreshTileDensity);
window.addEventListener("pagehide", () => {
  stopFR24VerificationAutoSync();
  stopTelemetry({ silent: true });
});
window.addEventListener("beforeunload", () => {
  stopFR24VerificationAutoSync();
  stopTelemetry({ silent: true });
});
window.addEventListener("resize", () => {
  const mobileLayoutChanged = syncMobileWorkbenchLayout();
  updateMapHeightBand(map.getContainer());
  invalidateRouteLabelMetrics();
  refreshTileDensity();
  applyUIZoomLevel(state.uiZoomLevel, {
    persist: false,
    announce: false,
    refreshLayout: false,
  });
  if (mobileLayoutChanged) {
    reconcileWorkbenchTabsForLayoutTransition();
    syncLogPage();
    document.body.classList.remove("map-expanded", "left-panel-expanded");
    elements.mapExpandButton?.classList.remove("is-expanded");
    elements.sidebarExpandButton?.classList.remove("is-expanded");
    window.requestAnimationFrame(() => {
      updateMapHeightBand(map.getContainer());
      invalidateMapSizeWithoutDrift({ animate: false, pan: false });
      scheduleVectorMapResizeSync();
    });
  }
  syncLogPage();
  updateMapTileZoomOffsetControl();
  scheduleFR24ProfileChartResize();
  scheduleCalculateRender();
}, { passive: true });
window.addEventListener("orientationchange", () => {
  window.setTimeout(() => {
    const mobileLayoutChanged = syncMobileWorkbenchLayout();
    if (mobileLayoutChanged) {
      reconcileWorkbenchTabsForLayoutTransition();
      syncLogPage();
    }
    updateMapHeightBand(map.getContainer());
    invalidateRouteLabelMetrics();
    applyUIZoomLevel(state.uiZoomLevel, {
      persist: false,
      announce: false,
      refreshLayout: false,
    });
    updateMapTileZoomOffsetControl();
    invalidateMapSizeWithoutDrift({ animate: false, pan: false });
    scheduleVectorMapResizeSync();
    scheduleFR24ProfileChartResize();
    scheduleCalculateRender();
  }, 180);
}, { passive: true });
themeMediaQuery?.addEventListener?.("change", () => {
  if (state.themeMode === "system") {
    applyThemeMode("system", { persist: false, preserveOffline: true });
  }
});
window.addEventListener("languagechange", () => {
  if (state.languageMode === "system") {
    applyLanguageMode("system", { persist: false });
  }
});
window.navplannerNativeDatabaseSelected = handleNativeDatabaseSelected;
window.navplannerNativeOfflineMapImported = handleNativeOfflineMapImported;
window.navplannerNativeAppIconChanged = handleNativeAppIconChanged;
window.navplannerNativeFR24SessionUpdated = handleNativeFR24SessionUpdated;
window.navplannerNativeFR24CacheDirectoryOpened = handleNativeFR24CacheDirectoryOpened;
window.navplannerNativeFR24GPXImported = handleNativeFR24GPXImported;

window.__simnavHandleShortcutRoute = async function handleShortcutRoute(dep, arr) {
  const departure = String(dep || "").trim().toUpperCase();
  const arrival = String(arr || "").trim().toUpperCase();
  if (!departure || !arrival) return false;
  if (isMobileWorkbenchLayout()) {
    setMobileBottomTab("plan");
  }
  if (elements.departureInput) elements.departureInput.value = departure;
  if (elements.arrivalInput) elements.arrivalInput.value = arrival;
  if (elements.routeInput) elements.routeInput.value = "";
  state.selectedRunways.departure = "ALL";
  state.selectedRunways.arrival = "ALL";
  state.lastRouteWasGenerated = false;
  state.lastGeneratedRouteDisplay = "";
  await buildRoute({ forceAuto: true });
  showGlobalToast(
    tFallback("shortcut.routePlanned", { dep: departure, arr: arrival }, "快捷指令已规划：{dep} → {arr}", "Shortcut planned: {dep} → {arr}"),
    "success",
  );
  return true;
};

const existingNativeFlightPlanCallback = typeof window.__simnavImportedFlightPlanFile === "function"
  ? window.__simnavImportedFlightPlanFile
  : null;
window.__simnavImportedFlightPlanFile = function handleNativeImportedFlightPlanFile(filenameOrPayload, maybeText) {
  if (existingNativeFlightPlanCallback && state.awaitingRuntimeFlightPlanPick) {
    return existingNativeFlightPlanCallback(filenameOrPayload, maybeText);
  }
  if (filenameOrPayload && typeof filenameOrPayload === "object") {
    if (filenameOrPayload.cancelled) return;
    if (filenameOrPayload.error) {
      showGlobalToast(String(filenameOrPayload.error), "error");
      return;
    }
    importFlightPlanText(filenameOrPayload.filename || "flightplan", filenameOrPayload.text || "").catch(setErrorStatus);
    return;
  }
  if (filenameOrPayload == null && maybeText == null) {
    return;
  }
  if (!filenameOrPayload && !maybeText) {
    return;
  }
  importFlightPlanText(String(filenameOrPayload || "flightplan"), String(maybeText || "")).catch(setErrorStatus);
};

// Phase 3 UI event listeners
elements.swapAirportsBtn?.addEventListener("click", () => {
  swapDepartureAndArrival().catch(setErrorStatus);
});

elements.routeInput?.addEventListener("input", debounce(() => {
  renderWaypointEditor();
}, 180));

elements.waypointEditorChips?.addEventListener("click", (event) => {
  const btn = event.target instanceof Element ? event.target.closest("[data-wp-action]") : null;
  if (!btn) return;
  const action = btn.dataset.wpAction;
  const index = Number.parseInt(String(btn.dataset.wpIndex || ""), 10);
  if (!Number.isFinite(index)) return;
  if (action === "up") moveWaypointEntry(index, -1);
  else if (action === "down") moveWaypointEntry(index, 1);
  else if (action === "remove") removeWaypointEntry(index);
});

elements.addCustomCoordBtn?.addEventListener("click", addCustomCoordinateWaypoint);
elements.customCoordInput?.addEventListener("keydown", (event) => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "Enter") {
    event.preventDefault();
    addCustomCoordinateWaypoint();
  }
});

elements.waypointAvoidList?.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  if (target.closest("[data-avoid-clear]")) {
    clearAvoidFixes();
    return;
  }
  const removeBtn = target.closest("[data-avoid-remove]");
  if (removeBtn) {
    toggleAvoidFix(removeBtn.dataset.avoidRemove, { replan: true });
  }
});

document.querySelectorAll("[data-route-export]").forEach((button) => {
  button.addEventListener("click", () => {
    handleRouteExportFormat(button.dataset.routeExport).catch(setErrorStatus);
  });
});

elements.planImportFlightPlanBtn?.addEventListener("click", () => {
  handleImportFlightPlan().catch(setErrorStatus);
});

elements.simbriefImportBtn?.addEventListener("click", () => {
  importSimBriefOFP().catch(setErrorStatus);
});

elements.simbriefUsernameInput?.addEventListener("keydown", (event) => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "Enter") {
    event.preventDefault();
    importSimBriefOFP().catch(setErrorStatus);
  }
});

elements.settingsExportWorkspaceBtn?.addEventListener("click", () => {
  handleRouteExportFormat("simnav").catch(setErrorStatus);
});
elements.settingsImportWorkspaceBtn?.addEventListener("click", () => {
  handleImportFlightPlan().catch(setErrorStatus);
});

for (const slot of AIRPORT_SLOTS) {
  const input = elements[`${slot}Input`];
  if (!input) continue;
  input.addEventListener("input", () => {
    state.searchSuppressedUntil = 0;
    state.searchRequests.get(input)?.abort();
    state.airportRequests.get(slot)?.abort();
    cancelPendingPointFocus(slot);
    const typed = input.value.trim().toUpperCase();
    const loadedIdent = state[`${slot}Airport`]?.airport_identifier || "";
    if (slot === "alternate" && !typed && loadedIdent) {
      clearAirportDetails("alternate");
      return;
    }
    if (typed !== loadedIdent && (state.selectedRunways[slot] !== "ALL" || (state.runwayButtonOptions[slot]?.length || 0) > 1)) {
      state.selectedRunways[slot] = "ALL";
      state.runwayButtonOptions[slot] = ["ALL"];
      if (state.procedureOverview?.slot === slot) {
        clearProcedureOverview({ announce: false });
      }
      renderRunwayButtons(slot);
    }
  });
  input.addEventListener("blur", () => state.searchRequests.get(input)?.abort());
}

elements.alternateInput?.addEventListener("keydown", (event) => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key === "Enter") {
    event.preventDefault();
    const code = elements.alternateInput.value.trim().toUpperCase();
    hideSearchResults();
    if (!code) {
      clearAirportDetails("alternate");
      return;
    }
    loadAirportIntoPanel(code, "alternate", { activate: false, focusMap: false }).catch(setErrorStatus);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) {
    return;
  }
  const key = String(event.key || "");
  const lowerKey = key.toLowerCase();
  const hasPrimaryMod = event.metaKey || event.ctrlKey;
  const active = document.activeElement;
  const isTextEditable = active instanceof Element
    && Boolean(active.closest("input, textarea, [contenteditable='true']"));
  const offlineModalOpen = Boolean(offlineMapModalElement && !offlineMapModalElement.classList.contains("hidden"));

  if (key === "Escape") {
    if (offlineModalOpen) {
      event.preventDefault();
      closeOfflineMapManager();
      return;
    }
    const openSearch = [elements.departureResults, elements.arrivalResults, elements.alternateResults, elements.manualResults]
      .some((container) => container && !container.classList.contains("hidden"));
    if (openSearch) {
      event.preventDefault();
      hideSearchResults();
      return;
    }
    if (state.etopsPopoverOpen) {
      event.preventDefault();
      closeEtopsPopover();
      return;
    }
    if (!document.getElementById("overlayDensityPopover").hidden) {
      event.preventDefault();
      setOverlayDensityOpen(false);
      document.getElementById("overlayDensityToggle").focus({ preventScroll: true });
      return;
    }
    if (state.telemetryPanelOpen) {
      event.preventDefault();
      const wasInsidePanel = Boolean(active instanceof Element && active.closest("#telemetryPanel"));
      setTelemetryPanelOpen(false, { restoreFocus: wasInsidePanel });
      return;
    }
    const openMapMenu = document.querySelector(".map-type-control.is-open");
    if (openMapMenu) {
      event.preventDefault();
      openMapMenu.classList.remove("is-open");
      const menu = openMapMenu.querySelector(".map-type-menu");
      if (menu) menu.hidden = true;
      openMapMenu.querySelector(".map-type-toggle")?.setAttribute("aria-expanded", "false");
      return;
    }
    if (state.activeNavPopup || map._popup?.isOpen?.()) {
      event.preventDefault();
      map.closePopup();
      return;
    }
    if (state.procedureOverview) {
      event.preventDefault();
      clearProcedureOverview({ announce: true });
    }
    return;
  }

  if (offlineModalOpen) {
    return;
  }

  if (hasPrimaryMod && key === "Enter") {
    event.preventDefault();
    buildRoute().catch(setErrorStatus);
    return;
  }

  if (hasPrimaryMod && !event.altKey && !isTextEditable) {
    if (lowerKey === "z" && event.shiftKey) {
      event.preventDefault();
      redoMapDrawing();
    } else if (lowerKey === "z") {
      event.preventDefault();
      undoMapDrawing();
    } else if (lowerKey === "y" && !event.metaKey) {
      event.preventDefault();
      redoMapDrawing();
    }
  }
});

elements.departureInput.addEventListener(
  "input",
  debounce(() => searchEntities(elements.departureInput, elements.departureResults)),
);
elements.arrivalInput.addEventListener(
  "input",
  debounce(() => searchEntities(elements.arrivalInput, elements.arrivalResults)),
);
elements.alternateInput?.addEventListener("change", () => {
  const code = elements.alternateInput.value.trim().toUpperCase();
  if (!code) {
    clearAirportDetails("alternate");
    return;
  }
  if (code !== (state.alternateAirport?.airport_identifier || "").toUpperCase()) {
    loadAirportIntoPanel(code, "alternate", { activate: false, focusMap: false }).catch(() => {});
  }
});
elements.alternateInput?.addEventListener(
  "input",
  debounce(() => searchEntities(elements.alternateInput, elements.alternateResults)),
);
elements.manualInput.addEventListener(
  "input",
  debounce(() => searchEntities(elements.manualInput, elements.manualResults)),
);
elements.departureInput.addEventListener("focus", () => {
  elements.arrivalResults.classList.add("hidden");
  elements.alternateResults?.classList.add("hidden");
  elements.manualResults.classList.add("hidden");
});
elements.arrivalInput.addEventListener("focus", () => {
  elements.departureResults.classList.add("hidden");
  elements.alternateResults?.classList.add("hidden");
  elements.manualResults.classList.add("hidden");
});
elements.alternateInput?.addEventListener("focus", () => {
  elements.departureResults.classList.add("hidden");
  elements.arrivalResults.classList.add("hidden");
  elements.manualResults.classList.add("hidden");
});
elements.manualInput.addEventListener("focus", () => {
  elements.departureResults.classList.add("hidden");
  elements.arrivalResults.classList.add("hidden");
  elements.alternateResults?.classList.add("hidden");
});

// Capture first: Leaflet and the floating controls can stop click bubbling.
document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!document.getElementById("overlayDensityPopover").hidden && !target?.closest(".map-overlay-density-wrap")) {
    setOverlayDensityOpen(false);
  }
  if (state.etopsPopoverOpen && !target?.closest(".map-overlay-etops-wrap")) {
    closeEtopsPopover();
  }
}, true);

document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest(".search-wrap")) {
    hideSearchResults();
  }
  if (state.telemetryPanelOpen && !target?.closest(".telemetry-floating-control, .telemetry-hud-strip")) {
    setTelemetryPanelOpen(false);
  }
});

// Only the optional diagnostics module imports these live bindings. Do not
// snapshot the camera or pane references at module load: they change on zoom.
export {
  writeLocalStorageValue, currentLanguage, t, state, MAP_ZOOM, currentMapSourceMode,
  applyOverlayDensity, buildRouteExchangeMeta, buildWorkspaceSnapshot, markRouteViewportIntent,
  setMapSourceMode, navigation, LABEL_COLLISION_HIDE_OVERLAP_RATIO, AIRPORT_SLOTS,
  elements, map, baseLayers, vectorMap, fr24TrackLayerGroup, mapViewportMetrics,
  updateMapTypeOptionState, applyMapOverlayVisibility, clampNumber, clampZoom,
  applyMobilePanelMapRatio, postNativeEvent, applyLanguageMode, applyWeightUnit, applyPressureUnit,
  applyDarkMapEnabled, applyThemeMode, detailScrollHost, setDetailTab, setMobileBottomTab,
  searchEntities, withDisplayLongitudes, latLngForPoint, greatCircleDistanceNm,
  routeWaypointLabelKey, selectRouteLabel, labelRectOverlapRatio, scheduleRouteLabelRender, routeAutoFitPadding,
  refreshNavOverlay, updateRunwayChoice, setActiveAirportSlot, loadAirportIntoPanel,
  collapseProcedureOverviewGroups, drawProcedureOverview, activateProcedureOverview,
  previewProcedure, buildRoute, cloneJSON, setFR24QueryStatus, setFR24ErrorStatus,
  syncPlanAirportsFromFR24Flight, flightPrimaryLabel, setFR24CurrentDrawnCard, renderFR24Flights,
  openFR24VerificationBrowser, searchFR24Cache, searchFR24Flights, scheduleFR24ProfileChartResize,
  drawFR24TrackPoints, downloadAndDrawFR24Track, matchFR24FlightTrack, matchCurrentFR24Track,
  syncCalculateControls, scheduleCalculateRender, normalizeCalculateManufacturer,
  normalizeCalculateAircraft, isCalculateWeatherSource, forEachCalculateLayer, showGlobalToast,
};

function diagnostics() {
  return import("./diagnostics/probes.js");
}

// Read-only/runtime regression surface used by the three platform performance
// harnesses. It deliberately reuses the same user actions and internal state;
// no alternate planner, map, weather, terrain, or FR24 implementation exists.
window.navplannerPerformanceProbe = Object.freeze({
  runWorkflowStress: (options = {}) => diagnostics().then(module => module.runSimulatorWorkflowStress(options)),
  runFR24Stress: (options = {}) => diagnostics().then(module => module.runSimulatorFR24Stress(options)),
  runHeldMapInteraction: (options = {}) => diagnostics().then(module => module.runSimulatorHeldMapInteractionProbe(options)),
  snapshot: () => ({
    navOverlay: cloneJSON(state.navOverlayBuildMetrics),
    navOverlayLabels: cloneJSON(state.navOverlayLabelStats),
    terrain: {
      generation: state.calculateTerrainGeneration,
      active: state.calculateTerrainActiveCount,
      queued: state.calculateTerrainQueuedCount,
      peakActive: state.calculateTerrainPeakActiveCount,
      peakQueued: state.calculateTerrainPeakQueuedCount,
      cancelled: state.calculateTerrainCancelledCount,
      cachedTiles: state.calculateTerrainTileCache.size,
      pendingTiles: state.calculateTerrainPendingTiles.size,
    },
    weather: {
      pending: state.calculateOnlineWeatherPending,
      error: state.calculateOnlineWeatherError,
      cache: state.calculateOnlineWeather?.cacheState || "",
      signature: state.calculateOnlineWeather?.signature || "",
    },
    mapCache: cloneJSON(state.mapCacheStatus),
    resources: performance.getEntriesByType("resource").map((entry) => ({
      name: entry.name,
      duration: Number(entry.duration.toFixed(2)),
      transferSize: entry.transferSize,
    })),
  }),
});

/**
 * 功能：执行 `init` 对应的业务逻辑。
 * 输入：无。
 * 输出：Promise，解析为函数处理结果。
 */
async function init() {
  // Restore an active log's temporary offline mode before the first network
  // basemap is mounted, including after a WebContent process restart.
  if (runtime.flightLog) await flightLog.prepare();
  applyLanguageMode(state.languageMode, { persist: false, refresh: false });
  applyThemeMode(state.themeMode, { persist: false, preserveOffline: true });
  if (currentMapSourceMode() === "online") {
    const initialOnlineType = onlineBaseType();
    if (initialOnlineType === "terrain") {
      setRasterBaseLayer("terrain");
    } else {
      // 冷启动已保存矢量底图时跳过首批无效在线栅格拉流，直接初始化矢量底图。
      setBaseMap(initialOnlineType, { persist: false });
    }
  }
  applyUIZoomLevel(state.uiZoomLevel, {
    persist: false,
    announce: false,
    refreshLayout: false,
  });
  applyWeightUnit(state.weightUnit, { persist: false, announce: false });
  applyPressureUnit(state.pressureUnit, { persist: false, announce: false });
  applyAppIconChoice(state.appIconChoice, { persist: false, notifyNative: false });
  updateMapTypeOptionLabels();
  updateMapTypeOptionState();
  updateMapTileZoomOffsetControl();
  updateRuntimeCapabilityLabels();
  if (elements.simbriefUsernameInput && savedSimBriefUsername) {
    elements.simbriefUsernameInput.value = savedSimBriefUsername;
  }
  renderWaypointEditor();
  updateTelemetryUi();
  updateTelemetrySettingsUi();
  setDetailTab("airport");
  setMobileBottomTab("plan");
  updateMapHeightBand(map.getContainer());
  state.appInitialized = true;
  try {
    await refreshHeaderStatus({ announce: false });
    renderRunwayButtons("departure");
    renderRunwayButtons("arrival");
    renderRunwayButtons("alternate");
    renderRunwayButtons("manual");
    updateAirportPanelVisibility();
    // 先让 header、机场输入和本地规划可交互，再在短暂空闲窗口加载
    // 大体量导航叠加层；在线底图与 nav-overlay 不阻塞本地核心流程。
    scheduleNavOverlayRetry(16);
    refreshOfflineMapStatus().catch((error) => console.warn("离线地图状态刷新失败", error));
    refreshMapCacheStatus().catch((error) => console.warn("在线地图缓存状态刷新失败", error));
    const resumed = await resumeNativeWorkspace();
    syncLogPage();
    if (!resumed && window.__NAVPLANNER_SIM_DEBUG_JSON) await (await diagnostics()).applySimulatorDebugLaunch();
  } catch (error) {
    setErrorStatus(error);
  } finally {
    flightLog.start();
  }
}

init();
