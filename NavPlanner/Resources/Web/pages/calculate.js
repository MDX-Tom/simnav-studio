import { resolveAlongRouteProgress } from "../shared/route-exchange.js";
import { createCalcSummary } from "./calc-summary.js";

const BUILTIN_AIRCRAFT_CATALOG = Object.freeze({
  boeing: {
    label: { "zh-Hans": "波音", en: "Boeing" },
    aircraft: [
      { code: "B737", label: "737-700", econMach: 0.78, maxMach: 0.82, mtowKg: 70080, mlwKg: 58059, zfwKg: 54657, oewKg: 37648, maxFuelKg: 20894, taxiKg: 220, baseFuelKgH: 2200, climbFuelKgH: 3800, descentFuelKgH: 900, climbRateFpm: 2550, ceilingFt: 41000 },
      { code: "B738", label: "737-800", econMach: 0.78, maxMach: 0.82, mtowKg: 79015, mlwKg: 66360, zfwKg: 62730, oewKg: 41413, maxFuelKg: 20894, taxiKg: 230, baseFuelKgH: 2500, climbFuelKgH: 4300, descentFuelKgH: 1100, climbRateFpm: 2450, ceilingFt: 41000 },
      { code: "B38M", label: "737 MAX 8", econMach: 0.79, maxMach: 0.82, mtowKg: 82191, mlwKg: 69309, zfwKg: 65952, oewKg: 45300, maxFuelKg: 20894, taxiKg: 230, baseFuelKgH: 2300, climbFuelKgH: 4050, descentFuelKgH: 980, climbRateFpm: 2550, ceilingFt: 41000 },
      { code: "B39M", label: "737 MAX 9", econMach: 0.79, maxMach: 0.82, mtowKg: 88314, mlwKg: 74389, zfwKg: 70600, oewKg: 50100, maxFuelKg: 25800, taxiKg: 250, baseFuelKgH: 2600, climbFuelKgH: 4550, descentFuelKgH: 1100, climbRateFpm: 2350, ceilingFt: 41000 },
      { code: "B752", label: "757-200", econMach: 0.80, maxMach: 0.86, mtowKg: 115680, mlwKg: 89811, zfwKg: 83460, oewKg: 58200, maxFuelKg: 34400, taxiKg: 320, baseFuelKgH: 3900, climbFuelKgH: 6200, descentFuelKgH: 1500, climbRateFpm: 2650, ceilingFt: 42000 },
      { code: "B763", label: "767-300ER", econMach: 0.80, maxMach: 0.86, mtowKg: 186880, mlwKg: 145150, zfwKg: 130635, oewKg: 90400, maxFuelKg: 72400, taxiKg: 420, baseFuelKgH: 5200, climbFuelKgH: 8400, descentFuelKgH: 2100, climbRateFpm: 2050, ceilingFt: 43100 },
      { code: "B764", label: "767-400ER", econMach: 0.80, maxMach: 0.86, mtowKg: 204120, mlwKg: 158757, zfwKg: 140614, oewKg: 103000, maxFuelKg: 91380, taxiKg: 460, baseFuelKgH: 5900, climbFuelKgH: 9300, descentFuelKgH: 2300, climbRateFpm: 1950, ceilingFt: 43100 },
      { code: "B788", label: "787-8", econMach: 0.85, maxMach: 0.90, mtowKg: 227930, mlwKg: 172365, zfwKg: 161025, oewKg: 119950, maxFuelKg: 101456, taxiKg: 450, baseFuelKgH: 5100, climbFuelKgH: 9000, descentFuelKgH: 2150, climbRateFpm: 2150, ceilingFt: 43100 },
      { code: "B789", label: "787-9", econMach: 0.85, maxMach: 0.90, mtowKg: 254011, mlwKg: 192776, zfwKg: 181437, oewKg: 128850, maxFuelKg: 126206, taxiKg: 480, baseFuelKgH: 5600, climbFuelKgH: 9700, descentFuelKgH: 2300, climbRateFpm: 2050, ceilingFt: 43100 },
      { code: "B78X", label: "787-10", econMach: 0.85, maxMach: 0.90, mtowKg: 254011, mlwKg: 201848, zfwKg: 192776, oewKg: 135000, maxFuelKg: 126372, taxiKg: 500, baseFuelKgH: 6200, climbFuelKgH: 10400, descentFuelKgH: 2500, climbRateFpm: 1900, ceilingFt: 43100 },
      { code: "B772", label: "777-200ER", econMach: 0.84, maxMach: 0.89, mtowKg: 297550, mlwKg: 213188, zfwKg: 195044, oewKg: 139225, maxFuelKg: 117300, taxiKg: 560, baseFuelKgH: 6900, climbFuelKgH: 11300, descentFuelKgH: 2800, climbRateFpm: 1850, ceilingFt: 43100 },
      { code: "B77L", label: "777-200LR", econMach: 0.84, maxMach: 0.89, mtowKg: 347815, mlwKg: 223168, zfwKg: 209106, oewKg: 145150, maxFuelKg: 202290, taxiKg: 610, baseFuelKgH: 7600, climbFuelKgH: 12600, descentFuelKgH: 3100, climbRateFpm: 1750, ceilingFt: 43100 },
      { code: "B77W", label: "777-300ER", econMach: 0.84, maxMach: 0.89, mtowKg: 351534, mlwKg: 251290, zfwKg: 237682, oewKg: 167829, maxFuelKg: 181283, taxiKg: 620, baseFuelKgH: 7600, climbFuelKgH: 12800, descentFuelKgH: 3100, climbRateFpm: 1700, ceilingFt: 43100 },
      { code: "B744", label: "747-400", econMach: 0.85, maxMach: 0.92, mtowKg: 396890, mlwKg: 295742, zfwKg: 242672, oewKg: 178800, maxFuelKg: 173240, taxiKg: 760, baseFuelKgH: 10500, climbFuelKgH: 17000, descentFuelKgH: 4300, climbRateFpm: 1450, ceilingFt: 45100 },
      { code: "B748", label: "747-8", econMach: 0.85, maxMach: 0.92, mtowKg: 447700, mlwKg: 346091, zfwKg: 295742, oewKg: 220128, maxFuelKg: 243120, taxiKg: 820, baseFuelKgH: 11000, climbFuelKgH: 18200, descentFuelKgH: 4500, climbRateFpm: 1400, ceilingFt: 43100 },
    ],
  },
  airbus: {
    label: { "zh-Hans": "空客", en: "Airbus" },
    aircraft: [
      { code: "A319", label: "A319", econMach: 0.78, maxMach: 0.82, mtowKg: 75500, mlwKg: 62500, zfwKg: 58500, oewKg: 40700, maxFuelKg: 19000, taxiKg: 200, baseFuelKgH: 2050, climbFuelKgH: 3600, descentFuelKgH: 850, climbRateFpm: 2650, ceilingFt: 39800 },
      { code: "A320", label: "A320", econMach: 0.78, maxMach: 0.82, mtowKg: 78000, mlwKg: 66000, zfwKg: 62500, oewKg: 42600, maxFuelKg: 19000, taxiKg: 210, baseFuelKgH: 2200, climbFuelKgH: 3850, descentFuelKgH: 920, climbRateFpm: 2550, ceilingFt: 39800 },
      { code: "A321", label: "A321", econMach: 0.78, maxMach: 0.82, mtowKg: 93500, mlwKg: 77800, zfwKg: 73800, oewKg: 48500, maxFuelKg: 24200, taxiKg: 240, baseFuelKgH: 2600, climbFuelKgH: 4500, descentFuelKgH: 1050, climbRateFpm: 2300, ceilingFt: 39800 },
      { code: "A20N", label: "A320neo", econMach: 0.78, maxMach: 0.82, mtowKg: 79000, mlwKg: 67400, zfwKg: 64300, oewKg: 44500, maxFuelKg: 20000, taxiKg: 210, baseFuelKgH: 2250, climbFuelKgH: 3950, descentFuelKgH: 950, climbRateFpm: 2600, ceilingFt: 39800 },
      { code: "A21N", label: "A321neo", econMach: 0.78, maxMach: 0.82, mtowKg: 97000, mlwKg: 79200, zfwKg: 75600, oewKg: 50200, maxFuelKg: 26700, taxiKg: 250, baseFuelKgH: 2550, climbFuelKgH: 4400, descentFuelKgH: 1050, climbRateFpm: 2350, ceilingFt: 39800 },
      { code: "A332", label: "A330-200", econMach: 0.82, maxMach: 0.86, mtowKg: 242000, mlwKg: 182000, zfwKg: 170000, oewKg: 120600, maxFuelKg: 109185, taxiKg: 420, baseFuelKgH: 5600, climbFuelKgH: 9200, descentFuelKgH: 2300, climbRateFpm: 1900, ceilingFt: 41450 },
      { code: "A333", label: "A330-300", econMach: 0.82, maxMach: 0.86, mtowKg: 242000, mlwKg: 187000, zfwKg: 175000, oewKg: 124500, maxFuelKg: 97530, taxiKg: 430, baseFuelKgH: 5800, climbFuelKgH: 9600, descentFuelKgH: 2400, climbRateFpm: 1850, ceilingFt: 41450 },
      { code: "A339", label: "A330-900neo", econMach: 0.82, maxMach: 0.86, mtowKg: 251000, mlwKg: 191000, zfwKg: 181000, oewKg: 132000, maxFuelKg: 111000, taxiKg: 440, baseFuelKgH: 5500, climbFuelKgH: 9200, descentFuelKgH: 2200, climbRateFpm: 1900, ceilingFt: 41450 },
      { code: "A343", label: "A340-300", econMach: 0.82, maxMach: 0.86, mtowKg: 276500, mlwKg: 192000, zfwKg: 178000, oewKg: 130000, maxFuelKg: 141500, taxiKg: 540, baseFuelKgH: 7600, climbFuelKgH: 12200, descentFuelKgH: 3100, climbRateFpm: 1550, ceilingFt: 41000 },
      { code: "A346", label: "A340-600", econMach: 0.83, maxMach: 0.86, mtowKg: 380000, mlwKg: 259000, zfwKg: 241000, oewKg: 177000, maxFuelKg: 204500, taxiKg: 680, baseFuelKgH: 11200, climbFuelKgH: 17400, descentFuelKgH: 4300, climbRateFpm: 1350, ceilingFt: 41000 },
      { code: "A359", label: "A350-900", econMach: 0.85, maxMach: 0.89, mtowKg: 280000, mlwKg: 207000, zfwKg: 195700, oewKg: 142000, maxFuelKg: 138000, taxiKg: 500, baseFuelKgH: 6100, climbFuelKgH: 10100, descentFuelKgH: 2500, climbRateFpm: 2000, ceilingFt: 43100 },
      { code: "A35K", label: "A350-1000", econMach: 0.85, maxMach: 0.89, mtowKg: 319000, mlwKg: 236000, zfwKg: 223000, oewKg: 155000, maxFuelKg: 156000, taxiKg: 560, baseFuelKgH: 7200, climbFuelKgH: 11700, descentFuelKgH: 2900, climbRateFpm: 1850, ceilingFt: 43100 },
      { code: "A388", label: "A380-800", econMach: 0.85, maxMach: 0.89, mtowKg: 575000, mlwKg: 394000, zfwKg: 361000, oewKg: 277000, maxFuelKg: 253983, taxiKg: 980, baseFuelKgH: 13800, climbFuelKgH: 21900, descentFuelKgH: 5500, climbRateFpm: 1250, ceilingFt: 43100 },
    ],
  },
  embraer: {
    label: { "zh-Hans": "巴航工业", en: "Embraer" },
    aircraft: [
      { code: "E170", label: "E170", econMach: 0.76, maxMach: 0.82, mtowKg: 37200, mlwKg: 34200, zfwKg: 30700, oewKg: 21000, maxFuelKg: 9420, taxiKg: 150, baseFuelKgH: 1350, climbFuelKgH: 2300, descentFuelKgH: 620, climbRateFpm: 2450, ceilingFt: 41000 },
      { code: "E175", label: "E175", econMach: 0.76, maxMach: 0.82, mtowKg: 38790, mlwKg: 34200, zfwKg: 31750, oewKg: 21800, maxFuelKg: 9420, taxiKg: 150, baseFuelKgH: 1450, climbFuelKgH: 2400, descentFuelKgH: 650, climbRateFpm: 2350, ceilingFt: 41000 },
      { code: "E190", label: "E190", econMach: 0.78, maxMach: 0.82, mtowKg: 51800, mlwKg: 44400, zfwKg: 40900, oewKg: 28200, maxFuelKg: 12970, taxiKg: 170, baseFuelKgH: 1850, climbFuelKgH: 3150, descentFuelKgH: 760, climbRateFpm: 2250, ceilingFt: 41000 },
      { code: "E195", label: "E195", econMach: 0.78, maxMach: 0.82, mtowKg: 52290, mlwKg: 45000, zfwKg: 41800, oewKg: 28900, maxFuelKg: 12970, taxiKg: 180, baseFuelKgH: 1950, climbFuelKgH: 3250, descentFuelKgH: 780, climbRateFpm: 2150, ceilingFt: 41000 },
      { code: "E290", label: "E190-E2", econMach: 0.78, maxMach: 0.82, mtowKg: 56400, mlwKg: 49000, zfwKg: 45000, oewKg: 29600, maxFuelKg: 13900, taxiKg: 170, baseFuelKgH: 1700, climbFuelKgH: 2950, descentFuelKgH: 710, climbRateFpm: 2300, ceilingFt: 41000 },
      { code: "E295", label: "E195-E2", econMach: 0.78, maxMach: 0.82, mtowKg: 62300, mlwKg: 54000, zfwKg: 50000, oewKg: 33000, maxFuelKg: 13900, taxiKg: 180, baseFuelKgH: 1900, climbFuelKgH: 3200, descentFuelKgH: 760, climbRateFpm: 2150, ceilingFt: 41000 },
    ],
  },
  bombardier: {
    label: { "zh-Hans": "庞巴迪", en: "Bombardier" },
    aircraft: [
      { code: "CRJ7", label: "CRJ700", econMach: 0.78, maxMach: 0.83, mtowKg: 34020, mlwKg: 30390, zfwKg: 29100, oewKg: 19700, maxFuelKg: 8880, taxiKg: 130, baseFuelKgH: 1300, climbFuelKgH: 2150, descentFuelKgH: 560, climbRateFpm: 2350, ceilingFt: 41000 },
      { code: "CRJ9", label: "CRJ900", econMach: 0.78, maxMach: 0.83, mtowKg: 38330, mlwKg: 33340, zfwKg: 31800, oewKg: 21400, maxFuelKg: 8880, taxiKg: 140, baseFuelKgH: 1450, climbFuelKgH: 2350, descentFuelKgH: 610, climbRateFpm: 2200, ceilingFt: 41000 },
      { code: "CRJX", label: "CRJ1000", econMach: 0.78, maxMach: 0.83, mtowKg: 41277, mlwKg: 36100, zfwKg: 34473, oewKg: 23500, maxFuelKg: 8880, taxiKg: 150, baseFuelKgH: 1600, climbFuelKgH: 2550, descentFuelKgH: 660, climbRateFpm: 2050, ceilingFt: 41000 },
      { code: "BCS1", label: "A220-100", econMach: 0.78, maxMach: 0.82, mtowKg: 63100, mlwKg: 52000, zfwKg: 50000, oewKg: 35700, maxFuelKg: 21918, taxiKg: 180, baseFuelKgH: 1800, climbFuelKgH: 3150, descentFuelKgH: 760, climbRateFpm: 2450, ceilingFt: 41000 },
      { code: "BCS3", label: "A220-300", econMach: 0.78, maxMach: 0.82, mtowKg: 70900, mlwKg: 58700, zfwKg: 55700, oewKg: 39000, maxFuelKg: 21918, taxiKg: 190, baseFuelKgH: 2050, climbFuelKgH: 3500, descentFuelKgH: 820, climbRateFpm: 2300, ceilingFt: 41000 },
    ],
  },
  mcdonnell: {
    label: { "zh-Hans": "麦道", en: "McDonnell Douglas" },
    aircraft: [
      { code: "DC10", label: "DC-10-30", econMach: 0.82, maxMach: 0.88, mtowKg: 263085, mlwKg: 190510, zfwKg: 164654, oewKg: 120700, maxFuelKg: 138700, taxiKg: 600, baseFuelKgH: 8500, climbFuelKgH: 13400, descentFuelKgH: 3400, climbRateFpm: 1450, ceilingFt: 42000 },
      { code: "MD11", label: "MD-11", econMach: 0.82, maxMach: 0.87, mtowKg: 286000, mlwKg: 222900, zfwKg: 202300, oewKg: 130165, maxFuelKg: 146173, taxiKg: 560, baseFuelKgH: 7700, climbFuelKgH: 12300, descentFuelKgH: 3200, climbRateFpm: 1500, ceilingFt: 43000 },
      { code: "MD82", label: "MD-82", econMach: 0.76, maxMach: 0.80, mtowKg: 67812, mlwKg: 58967, zfwKg: 55338, oewKg: 35400, maxFuelKg: 17600, taxiKg: 210, baseFuelKgH: 2700, climbFuelKgH: 4200, descentFuelKgH: 1150, climbRateFpm: 2100, ceilingFt: 37000 },
      { code: "MD88", label: "MD-88", econMach: 0.76, maxMach: 0.80, mtowKg: 67812, mlwKg: 58967, zfwKg: 55338, oewKg: 36000, maxFuelKg: 17700, taxiKg: 210, baseFuelKgH: 2650, climbFuelKgH: 4150, descentFuelKgH: 1120, climbRateFpm: 2050, ceilingFt: 37000 },
      { code: "MD90", label: "MD-90", econMach: 0.76, maxMach: 0.80, mtowKg: 70760, mlwKg: 63500, zfwKg: 59000, oewKg: 39200, maxFuelKg: 17100, taxiKg: 220, baseFuelKgH: 2500, climbFuelKgH: 4000, descentFuelKgH: 1050, climbRateFpm: 2050, ceilingFt: 37000 },
      { code: "B712", label: "717-200", econMach: 0.76, maxMach: 0.82, mtowKg: 54885, mlwKg: 49170, zfwKg: 42900, oewKg: 31100, maxFuelKg: 13800, taxiKg: 190, baseFuelKgH: 2150, climbFuelKgH: 3450, descentFuelKgH: 860, climbRateFpm: 2250, ceilingFt: 37000 },
    ],
  },
  comac: {
    label: { "zh-Hans": "COMAC", en: "COMAC" },
    aircraft: [
      { code: "C919", label: "C919", econMach: 0.78, maxMach: 0.82, mtowKg: 77300, mlwKg: 66600, zfwKg: 62500, oewKg: 42600, maxFuelKg: 19000, taxiKg: 220, baseFuelKgH: 2350, climbFuelKgH: 4000, descentFuelKgH: 980, climbRateFpm: 2450, ceilingFt: 39800 },
      { code: "ARJ21", label: "ARJ21-700", econMach: 0.74, maxMach: 0.78, mtowKg: 43500, mlwKg: 40500, zfwKg: 37400, oewKg: 25150, maxFuelKg: 10100, taxiKg: 150, baseFuelKgH: 1650, climbFuelKgH: 2850, descentFuelKgH: 720, climbRateFpm: 2100, ceilingFt: 39000 },
    ],
  },
});

const CALC_CUSTOM_PERF_STORAGE_KEY = "simnavCustomPerfPackV1";
const CALC_CUSTOM_PERF_VERSION = 2;
const CALC_WEATHER_SNAPSHOT_STORAGE_KEY = "simnavCalculateWeatherSnapshotsV1";
const CALC_WEATHER_SNAPSHOT_MAX_ENTRIES = 6;
const CALC_WEATHER_SAMPLING_VERSION = 2;
const CALC_DEFAULT_COST_INDEX = 35;

let CALC_AIRCRAFT_CATALOG = {};
let customPerfPackEntries = [];
let activeCalculateInstance = null;

function readStorageJson(key, fallback) {
  try {
    const raw = window.localStorage?.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (_) {
    return fallback;
  }
}

function writeStorageJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (_) {
    return false;
  }
}

function manufacturerIdentity(raw) {
  const name = raw.manufacturer || raw.manufacturerLabel || raw.manufacturerKey;
  const label = typeof name === "string" ? name.trim() : "";
  const en = String(name?.en || "").trim();
  const zh = String(name?.["zh-Hans"] || name?.["zh-CN"] || name?.zh || "").trim();
  const manufacturerLabel = en || zh ? { en: en || zh, "zh-Hans": zh || en } : label || "custom";
  // v1's ASCII keys collapsed both Chinese names and mixed labels such
  // as "Fleet 东" and "Fleet 西". Preserve explicit keys that were not lossy.
  const storedKey = typeof raw.manufacturerKey === "string" ? raw.manufacturerKey.trim() : "";
  const normalized = (label || en || zh).normalize("NFC").toLowerCase();
  const derived = normalized.replace(/[^\p{L}\p{M}\p{N}]+/gu, "_");
  const oldKey = normalized.replace(/[^a-z0-9]+/g, "_");
  const manufacturerKey = storedKey && storedKey !== oldKey ? storedKey : derived || "custom";
  return { manufacturerKey, manufacturerLabel };
}

function normalizeCustomPerfEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const code = String(raw.type || raw.code || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 12);
  if (!code) return null;
  const label = String(raw.label || code).trim().slice(0, 48);
  const oewKg = Number(raw.emptyWeightKg ?? raw.oewKg);
  const zfwKg = Number(raw.maxZeroFuelWeightKg ?? raw.zfwKg);
  const mtowKg = Number(raw.maxTakeoffWeightKg ?? raw.mtowKg);
  const mlwKg = Number(raw.maxLandingWeightKg ?? raw.mlwKg);
  const maxFuelKg = Number(raw.maxFuelKg);
  const baseFuelKgH = Number(raw.cruiseBurnKgHr ?? raw.baseFuelKgH);
  if (![oewKg, zfwKg, mtowKg, mlwKg, maxFuelKg, baseFuelKgH].every((n) => Number.isFinite(n) && n > 0)) {
    return null;
  }
  const safeOew = Math.min(oewKg, zfwKg);
  const safeZfw = Math.max(zfwKg, safeOew + 100);
  const safeMtow = Math.max(mtowKg, safeZfw + 100);
  const safeMlw = Math.min(Math.max(mlwKg, safeZfw), safeMtow);
  const econMach = Math.min(0.95, Math.max(0.50, Number(raw.defaultCruiseMach ?? raw.econMach) || 0.78));
  const maxMach = Math.min(0.98, Math.max(econMach, Number(raw.maxMach) || (econMach + 0.04)));
  const defaultCruiseFl = Number(raw.defaultCruiseFl) > 0 ? Number(raw.defaultCruiseFl) : NaN;
  const ceilingFt = Math.min(60000, Math.max(20000, Number(raw.ceilingFt) || (Number.isFinite(defaultCruiseFl) ? Math.max(41000, defaultCruiseFl * 100 + 4000) : 41000)));
  const climbFuelKgH = Number(raw.climbBurnKgHr ?? raw.climbFuelKgH) || Math.round(baseFuelKgH * 1.65);
  const descentFuelKgH = Number(raw.descentBurnKgHr ?? raw.descentFuelKgH) || Math.round(baseFuelKgH * 0.42);
  const taxiKg = Number(raw.taxiFuelKg ?? raw.taxiKg) || Math.max(120, Math.round(baseFuelKgH * 0.09));
  const climbRateFpm = Number(raw.climbRateFpm) || 2200;
  return {
    ...manufacturerIdentity(raw),
    code,
    label,
    econMach: Number(econMach.toFixed(2)),
    maxMach: Number(maxMach.toFixed(2)),
    mtowKg: Math.round(safeMtow),
    mlwKg: Math.round(safeMlw),
    zfwKg: Math.round(safeZfw),
    oewKg: Math.round(safeOew),
    maxFuelKg: Math.round(maxFuelKg),
    taxiKg: Math.round(taxiKg),
    baseFuelKgH: Math.round(baseFuelKgH),
    climbFuelKgH: Math.round(climbFuelKgH),
    descentFuelKgH: Math.round(descentFuelKgH),
    climbRateFpm: Math.round(climbRateFpm),
    ceilingFt: Math.round(ceilingFt),
    defaultCruiseFl: Number.isFinite(defaultCruiseFl) ? Math.round(defaultCruiseFl) : null,
    isCustom: true,
  };
}

function rebuildAircraftCatalog() {
  const catalog = Object.create(null);
  Object.entries(BUILTIN_AIRCRAFT_CATALOG).forEach(([key, entry]) => {
    catalog[key] = {
      label: { ...entry.label },
      aircraft: entry.aircraft.map((item) => ({ ...item })),
    };
  });
  customPerfPackEntries.forEach((entry) => {
    const key = entry.manufacturerKey;
    if (!catalog[key]) {
      catalog[key] = {
        label: typeof entry.manufacturerLabel === "object" ? entry.manufacturerLabel : {
          "zh-Hans": key === "custom" ? "自定义机型" : entry.manufacturerLabel,
          en: key === "custom" ? "Custom" : entry.manufacturerLabel,
        },
        aircraft: [],
      };
    }
    const existingIndex = catalog[key].aircraft.findIndex((item) => item.code === entry.code);
    if (existingIndex >= 0) {
      catalog[key].aircraft[existingIndex] = { ...entry };
    } else {
      catalog[key].aircraft.push({ ...entry });
    }
  });
  CALC_AIRCRAFT_CATALOG = catalog;
}

function storedPerformanceEntries() {
  const stored = readStorageJson(CALC_CUSTOM_PERF_STORAGE_KEY, []);
  const list = Array.isArray(stored) ? stored : Array.isArray(stored?.aircraft) ? stored.aircraft : [];
  return list.map(normalizeCustomPerfEntry).filter(Boolean);
}

customPerfPackEntries = storedPerformanceEntries();
rebuildAircraftCatalog();

function weatherSnapshotStore() {
  const parsed = readStorageJson(CALC_WEATHER_SNAPSHOT_STORAGE_KEY, { entries: {} });
  if (!parsed?.entries || typeof parsed.entries !== "object" || Array.isArray(parsed.entries)) {
    return { entries: {} };
  }
  return parsed;
}

function weatherDate(time) {
  return new Date(/Z$|[+-]\d\d:\d\d$/.test(time) ? time : `${time}Z`);
}

function weatherHour(time) {
  if (typeof time !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(time)) return "";
  const date = weatherDate(time);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 13) : "";
}

// Exact route geometry, not just endpoints or a truncated waypoint string.
// Bump the sampling version when point selection or field semantics change.
function routeSnapshotKey(routeSignature, source, hour) {
  if (!routeSignature || !hour || !CALC_WEATHER_SOURCE_KEYS.has(source)) return "";
  return JSON.stringify([CALC_WEATHER_SAMPLING_VERSION, routeSignature, source, CALC_WEATHER_MODELS[source], hour]);
}

function hasWeatherWind(point) {
  return CALC_WEATHER_LEVELS.some(({ pressure }) => {
    const level = point?.levels?.[pressure];
    return Number.isFinite(level?.speedKt) && level.speedKt >= 0 && Number.isFinite(level.directionDeg);
  });
}

function matchesWeatherIdentity(weather, signature) {
  if (!signature || weather?.signature !== signature || weather.samplingVersion !== CALC_WEATHER_SAMPLING_VERSION
      || weather.model !== CALC_WEATHER_MODELS[weather.source]) return false;
  const hour = weatherHour(weather.weatherTime);
  return routeSnapshotKey(weather.routeSignature, weather.source, hour) === signature
    && Array.isArray(weather.points) && weather.points.length === weather.sampleCount
    && weather.points.length > 0 && weather.points.length <= CALC_WEATHER_MAX_POINTS
    && weather.points.every((point, index, points) => hasWeatherWind(point)
      && weatherHour(point.weatherTime) === hour && Number.isFinite(point.distanceNm)
      && (index ? point.distanceNm > points[index - 1].distanceNm : point.distanceNm === 0));
}

function loadWeatherSnapshot(signature) {
  const snapshot = weatherSnapshotStore().entries[signature];
  return matchesWeatherIdentity(snapshot, signature) ? { ...snapshot, isOfflineSnapshot: true } : null;
}

function saveWeatherSnapshot(instance, options = {}) {
  const weather = options.weather || instance?.getOnlineWeather();
  const routeInfo = instance?.getRouteSnapshotMeta();
  if (!matchesWeatherIdentity(weather, routeInfo?.signature) || weather.isOfflineSnapshot
      || (options.routeSignature && options.routeSignature !== weather.routeSignature)) {
    return { ok: false, reason: "no_weather" };
  }
  const departure = String(options.departure || routeInfo.departure || "").trim().toUpperCase();
  const arrival = String(options.arrival || routeInfo.arrival || "").trim().toUpperCase();
  const key = weather.signature;
  const savedAt = new Date().toISOString();
  const store = weatherSnapshotStore();
  store.entries[key] = { ...weather, departure, arrival, savedAt };
  const previousKeys = Object.keys(store.entries).filter(item => item !== key).sort((a, b) => (
    String(store.entries[b]?.savedAt || "").localeCompare(String(store.entries[a]?.savedAt || ""))
  ));
  for (const oldKey of previousKeys.slice(CALC_WEATHER_SNAPSHOT_MAX_ENTRIES - 1)) {
    delete store.entries[oldKey];
  }
  if (!writeStorageJson(CALC_WEATHER_SNAPSHOT_STORAGE_KEY, store)) {
    return { ok: false, reason: "storage_failed" };
  }
  return {
    ok: true, key, departure, arrival, savedAt,
    weatherTime: weather.weatherTime, pointCount: weather.points.length, source: weather.source,
  };
}

export function saveCalculateWeatherSnapshot(options) {
  return saveWeatherSnapshot(activeCalculateInstance, options);
}

function weatherSnapshotStatus(instance) {
  const store = weatherSnapshotStore();
  const entries = Object.entries(store.entries)
    .filter(([key, item]) => matchesWeatherIdentity(item, key))
    .map(([, item]) => item);
  const signature = instance?.getRouteSnapshotMeta().signature;
  const current = entries.find(item => item.signature === signature);
  const latest = current || entries.sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")))[0];
  return {
    hasSnapshot: entries.length > 0,
    count: entries.length,
    currentRouteHasSnapshot: Boolean(current),
    key: latest?.signature || "",
    departure: latest?.departure || "",
    arrival: latest?.arrival || "",
    savedAt: latest?.savedAt || "",
    weatherTime: latest?.weatherTime || "",
    source: latest?.source || "",
  };
}

export function getCalculateWeatherSnapshotStatus() {
  return weatherSnapshotStatus(activeCalculateInstance);
}

const KG_TO_LB = 2.2046226218;
const CALC_DEFAULT_MANUFACTURER = "boeing";
const CALC_DEFAULT_AIRCRAFT = "B738";
const CALC_WEATHER_SOURCE_LABELS = Object.freeze({
  ecmwf: "ECMWF",
  gfs: "GFS",
});
const CALC_WEATHER_SOURCE_KEYS = new Set(Object.keys(CALC_WEATHER_SOURCE_LABELS));
const CALC_LAYER_KEYS = new Set(["wind", "cloud", "rain"]);
const CALC_PROFILE_SAMPLE_NM = 8;
const CALC_MAX_PROFILE_POINTS = 420;
const TERRAIN_TILE_BUDGET = 32 * 1024 * 1024;
const CALC_TERRAIN_TILE_ZOOM = 10;
const CALC_TERRAIN_FALLBACK_MAX_FT = 16800;
const CALC_TERRAIN_MAX_RETRIES = 8;
const CALC_TERRAIN_MAX_CONCURRENT = 4;
const CALC_WEATHER_LEVELS = Object.freeze([
  { pressure: 900, altitudeFt: 3000 },
  { pressure: 800, altitudeFt: 6400 },
  { pressure: 700, altitudeFt: 10000 },
  { pressure: 600, altitudeFt: 14000 },
  { pressure: 500, altitudeFt: 18000 },
  { pressure: 400, altitudeFt: 24000 },
  { pressure: 300, altitudeFt: 30000 },
  { pressure: 250, altitudeFt: 34000 },
  { pressure: 200, altitudeFt: 39000 },
  { pressure: 150, altitudeFt: 45000 },
]);
const CALC_WEATHER_MODELS = Object.freeze({
  ecmwf: "ecmwf_ifs025",
  gfs: "gfs_seamless",
});
const CALC_WEATHER_MAX_POINTS = 22;

export const CALCULATE_DEFAULTS = Object.freeze({
  manufacturer: CALC_DEFAULT_MANUFACTURER,
  aircraft: CALC_DEFAULT_AIRCRAFT,
  weatherSource: "ecmwf",
  layers: Object.freeze(Array.from(CALC_LAYER_KEYS)),
});

export function createCalculatePage(context) {
  const {
    state,
    elements,
    t,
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
  } = context;
  const { optionalNumber } = window.SimNavRuntime;
  let summary;
  let renderTimer = 0;
  let weatherRetryAfter = 0;
  let weatherHourTimer = 0;
  let weatherRecoveryAttempted = false;
  let terrainBytes = 0;
  let terrainRevision = 0;
  let terrainSource = currentTerrainSource();
  // The native cache orders generations per consumer, across WebContent lifetimes.
  const terrainConsumer = `calc-dem-${crypto.getRandomValues(new Uint32Array(4)).join("-")}`;
  let routeGeometry = null;
  let lastProfile;
  let lastConstraints;
  let calculateSliderFrame = null;
  let calculateTerrainActiveCount = 0;
  let calculateTerrainJobSequence = 0;
  let terrainDecodeCanvas = null;
  let terrainDecodeCtx = null;
  let weatherCursorLine = null;
  let weatherCursorDot = null;
  let speedCursorLine = null;
  let speedCursorDot = null;
  let stepAltEditMode = false;
  let stepAltPointerActive = false;
  let fillButton;
  let fillNotice;
  let pendingPackRead;
  const planInputs = [
    elements.calcManufacturerSelect, elements.calcAircraftSelect, elements.calcImportPerfPackBtn,
    elements.calcZfwInput, elements.calcFuelInput, elements.calcCruiseAltitudeInput,
    elements.calcCruiseMachInput, elements.calcCostIndexInput, elements.calcDescentRateInput,
  ].filter(Boolean);
  let lastCommittedCi = CALC_DEFAULT_COST_INDEX;
  let lastAppliedOverrideSnapshot = "";
  let lastTelemetryAlongNm = null;
  let lastTelemetryRouteSignature = "";
  const smoothedCloudCache = new WeakMap();
  const calculateTerrainQueue = [];
  const calculateTerrainJobs = new Map();
  const calculateTerrainRetryCount = new Map();
  const calculateTerrainRetryAfter = new Map();
  const calculateTerrainRetryTimers = new Map();

  function resolveEl(propName, domId) {
    return (propName && elements?.[propName]) || (domId ? document.getElementById(domId) : null);
  }

  function tr(key, fallbackZh, fallbackEn, params = {}) {
    const translated = t?.(key, params);
    if (translated && translated !== key) {
      return translated;
    }
    const template = currentLanguage() === "zh-Hans" ? fallbackZh : fallbackEn;
    return String(template || "").replace(/\{(\w+)\}/g, (_, name) => (
      params[name] === undefined || params[name] === null ? "" : String(params[name])
    ));
  }

  function emitCalcToast(message, tone = "info", channel) {
    const text = String(message || "").trim();
    if (!text) return;
    if (typeof context.showGlobalToast === "function") {
      context.showGlobalToast(text, tone, { channel });
      return;
    }
    if (typeof context.showToast === "function") {
      context.showToast(text, tone);
      return;
    }
    let host = elements?.globalToastHost || document.getElementById("globalToastHost");
    if (!host) {
      host = document.createElement("div");
      host.id = "globalToastHost";
      host.className = "global-toast-host";
      host.setAttribute("aria-live", "polite");
      host.setAttribute("aria-atomic", "true");
      document.body.appendChild(host);
    }
    while (host.childElementCount >= 2) {
      host.firstElementChild?.remove();
    }
    const toast = document.createElement("div");
    toast.className = `global-toast is-${tone}`;
    toast.dataset.tone = tone;
    if (channel) toast.dataset.channel = channel;
    toast.setAttribute("role", tone === "error" ? "alert" : "status");
    toast.textContent = text;
    host.appendChild(toast);
    window.setTimeout(() => {
      toast.classList.add("is-leaving");
      window.setTimeout(() => toast.remove(), 220);
    }, 3200);
  }

  function currentCostIndex() {
    const parsed = optionalNumber(state.calculateCostIndex);
    return clampNumber(Number.isFinite(parsed) ? Math.round(parsed) : CALC_DEFAULT_COST_INDEX, 0, 99);
  }

  function costIndexFuelFactor(ci = currentCostIndex()) {
    return clampNumber(1 + (ci - CALC_DEFAULT_COST_INDEX) * 0.0008, 0.96, 1.06);
  }

  function costIndexTargetMach(aircraft, ci = currentCostIndex()) {
    const delta = ci <= CALC_DEFAULT_COST_INDEX
      ? ((ci - CALC_DEFAULT_COST_INDEX) / CALC_DEFAULT_COST_INDEX) * 0.02
      : ((ci - CALC_DEFAULT_COST_INDEX) / (99 - CALC_DEFAULT_COST_INDEX)) * Math.min(0.035, Math.max(0.01, aircraft.maxMach - aircraft.econMach));
    return Number(clampNumber(aircraft.econMach + delta, 0.50, aircraft.maxMach).toFixed(2));
  }

  function isaStandardTempCAtAltitude(altitudeFt) {
    const altitude = clampNumber(Number(altitudeFt) || 0, -2000, 65000);
    return altitude <= 36089 ? 15 - 0.0019812 * altitude : -56.5;
  }

  function alternateInputCode() {
    return elements.alternateInput?.value?.trim().toUpperCase();
  }

  function resolveAlternateAirportInfo() {
    const requested = alternateInputCode();
    if (state.planDirty || requested === "") return null;
    const raw = state.alternateAirportDetail
      || state.airports?.alternate
      || state.airportPayloads?.alternate?.airport
      || state.alternateAirport
      || state.currentRoutePayload?.alternate;
    return alternateAirportInfo(raw, requested);
  }

  function alternateAirportInfo(raw, requested) {
    if (!raw || typeof raw !== "object") return null;
    const ident = String(raw.airport_identifier || raw.icao || raw.ident || raw.airport_iata_identifier || "").trim().toUpperCase();
    const iata = String(raw.airport_iata_identifier || "").trim().toUpperCase();
    if (!ident || (requested && requested !== ident && requested !== iata)) return null;

    // Do not treat Number(null) from a derived alias as a real fix.
    const lat = optionalNumber("airport_ref_latitude" in raw ? raw.airport_ref_latitude : raw.lat ?? raw.latitude);
    const lon = optionalNumber("airport_ref_longitude" in raw ? raw.airport_ref_longitude : raw.lon ?? raw.longitude);
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) return null;
    return { ident, lat, lon };
  }

  function computeAlternateFuelAndTime(profile, aircraft) {
    const altn = profile.alternate;
    const arrObj = profile.arrival;
    const arrLat = optionalNumber(arrObj?.airport_ref_latitude ?? arrObj?.lat ?? arrObj?.latitude);
    const arrLon = optionalNumber(arrObj?.airport_ref_longitude ?? arrObj?.originalLon ?? arrObj?.lon ?? arrObj?.longitude);
    if (altn && Number.isFinite(arrLat) && Number.isFinite(arrLon)) {
      const distanceNm = greatCircleDistanceNm({ lat: arrLat, lon: arrLon }, { lat: altn.lat, lon: altn.lon });
      if (Number.isFinite(distanceNm) && distanceNm > 1) {
        const altnCruiseFt = clampNumber(Math.round((distanceNm * 65 + 8000) / 1000) * 1000, 12000, Math.min(28000, aircraft.ceilingFt || 41000));
        const altnTasKt = clampNumber(speedOfSoundKtAtAltitude(altnCruiseFt) * Math.min(0.76, aircraft.econMach), 240, 440);
        const timeMinutes = Math.max(12, (distanceNm / altnTasKt) * 60 + 8);
        const climbFractionHours = Math.min(10, timeMinutes * 0.3) / 60;
        const climbExtraKg = Math.max(0, (aircraft.climbFuelKgH - aircraft.baseFuelKgH) * climbFractionHours);
        const fuelKg = Math.max(500, aircraft.baseFuelKgH * (timeMinutes / 60) * 1.1 + climbExtraKg);
        return {
          hasAlternate: true,
          code: altn.ident,
          distanceNm,
          fuelKg,
          timeMinutes,
        };
      }
    }
    return {
      hasAlternate: false,
      code: "ALTN",
      distanceNm: 0,
      fuelKg: Math.max(500, aircraft.baseFuelKgH * 0.28),
      timeMinutes: 17,
    };
  }

  function computePlannedFuelBreakdown(profile) {
    const aircraft = profile.aircraft;
    const tripFuel = Math.max(0, profile.tripFuelKg);
    const contFuel = Math.max(450, aircraft.baseFuelKgH * 0.25, tripFuel * 0.05);
    const altnInfo = computeAlternateFuelAndTime(profile, aircraft);
    const alternateFuel = altnInfo.fuelKg;
    const finalReserveFuel = Math.max(900, aircraft.baseFuelKgH * 0.5);
    const taxiFuel = aircraft.taxiKg;
    const requiredOffFuel = tripFuel + contFuel + alternateFuel + finalReserveFuel;
    const requiredBlockFuel = requiredOffFuel + taxiFuel;
    return {
      tripFuel,
      contFuel,
      altnInfo,
      alternateFuel,
      alternateTime: altnInfo.timeMinutes,
      finalReserveFuel,
      taxiFuel,
      requiredOffFuel,
      requiredBlockFuel,
    };
  }

  function computeStepClimbRecommendation(profile) {
    if (!profile?.samples?.length) return null;
    const aircraft = profile.aircraft;
    const totalNm = Number(profile.totalDistanceNm) || 0;
    const baseCruiseFt = Math.round((Number(state.calculateCruiseAltitudeFt) || 30000) / 1000) * 1000;
    const ceilingFt = Number(aircraft.ceilingFt) || 41000;
    if (totalNm < 550 || baseCruiseFt + 2000 > ceilingFt) {
      return null;
    }
    const tocNm = Number(profile.tocNm) || totalNm * 0.12;
    const todNm = Number(profile.todNm) || totalNm * 0.88;
    const cruiseSpanNm = todNm - tocNm;
    if (cruiseSpanNm < 320) {
      return null;
    }
    const weightRatio = clampNumber(
      ((profile.takeoffWeightKg || aircraft.mtowKg * 0.8) - aircraft.oewKg) / Math.max(1, aircraft.mtowKg - aircraft.oewKg),
      0,
      1.1,
    );
    const steps = [];
    const step1Ft = baseCruiseFt + 2000;
    if (step1Ft <= ceilingFt && (weightRatio >= 0.45 || totalNm >= 900)) {
      const ratio = clampNumber(0.32 + (weightRatio - 0.5) * 0.22, 0.25, 0.55);
      const dist1Nm = Math.round(clampNumber(tocNm + cruiseSpanNm * ratio, tocNm + 120, todNm - 160) / 10) * 10;
      steps.push({ fromFl: Math.round(baseCruiseFt / 100), toFl: Math.round(step1Ft / 100), distanceNm: dist1Nm });
      const step2Ft = baseCruiseFt + 4000;
      if (totalNm >= 2100 && step2Ft <= ceilingFt && dist1Nm + 420 < todNm - 180) {
        const dist2Nm = Math.round(clampNumber(tocNm + cruiseSpanNm * 0.68, dist1Nm + 360, todNm - 180) / 10) * 10;
        steps.push({ fromFl: Math.round(step1Ft / 100), toFl: Math.round(step2Ft / 100), distanceNm: dist2Nm });
      }
    }
    if (!steps.length) return null;
    return {
      steps,
      text: steps.map((step) => `FL${step.fromFl} → FL${step.toFl} @ ${step.distanceNm.toLocaleString("en-US")} NM`).join(" · "),
    };
  }

  function updateStepClimbHint(profile) {
    const hintEl = resolveEl("calcStepClimbHint", "calcStepClimbHint");
    if (!hintEl) return;
    if (!profile) {
      hintEl.textContent = "";
      hintEl.classList.remove("is-active");
      hintEl.classList.add("hidden");
      return;
    }
    const recommendation = computeStepClimbRecommendation(profile);
    if (recommendation) {
      hintEl.textContent = tr(
        "calculate.stepClimbSuggestion",
        "建议阶梯爬升：{plan}",
        "Step climb: {plan}",
        { plan: recommendation.text },
      );
      hintEl.classList.add("is-active");
      hintEl.classList.remove("hidden");
    } else {
      hintEl.textContent = tr(
        "calculate.stepClimbNone",
        "当前航程无需阶梯爬升",
        "No step climb needed for this leg",
      );
      hintEl.classList.remove("is-active");
      hintEl.classList.remove("hidden");
    }
  }

  function syncPlanActions() {
    const readOnly = Boolean(state.planDirty);
    for (const control of planInputs) {
      if (control.disabled !== readOnly) control.disabled = readOnly;
    }
    if (fillButton) {
      fillButton.disabled = readOnly;
      fillNotice.hidden = !readOnly;
      if (readOnly) {
        const reason = t("calculate.fillNeedsPlan");
        if (fillNotice.textContent !== reason) fillNotice.textContent = reason;
        fillButton.setAttribute("aria-describedby", fillNotice.id);
      } else {
        fillButton.removeAttribute("aria-describedby");
      }
    }
    if (readOnly) {
      pendingPackRead = null;
      document.querySelector('#globalToastHost [data-channel="calc-fuel"]')?.remove();
      stepAltEditMode = false;
      stepAltPointerActive = false;
    }
    syncStepAltButtons();
  }

  function syncStepAltButtons() {
    const modeBtn = resolveEl("calcStepAltModeBtn", "calcStepAltModeBtn");
    const resetBtn = resolveEl("calcResetStepAltBtn", "calcResetStepAltBtn");
    const overrideCount = state.calculateAltitudeOverrides?.size || 0;
    const hasOverrides = overrideCount > 0;
    if (modeBtn) {
      modeBtn.disabled = Boolean(state.planDirty);
      modeBtn.classList.toggle("active", stepAltEditMode);
      modeBtn.setAttribute("aria-pressed", String(stepAltEditMode));
    }
    if (resetBtn) {
      resetBtn.disabled = Boolean(state.planDirty) || !hasOverrides;
      resetBtn.classList.toggle("is-has-overrides", hasOverrides);
      resetBtn.classList.toggle("hidden", !hasOverrides);
    }
    elements.calcWeatherProfileSvg?.classList.toggle("is-step-alt-mode", stepAltEditMode);
    elements.calcWeatherProfileSvg?.closest?.(".calculate-chart-frame")?.classList.toggle("is-step-alt-mode", stepAltEditMode);
  }

  function roundUpPracticalFuelKg(requiredKg) {
    const req = Math.max(0, Number(requiredKg) || 0);
    if (currentWeightUnit() === "lb") {
      const lbStep = Math.ceil((req * KG_TO_LB) / 10) * 10;
      return Math.ceil(lbStep / KG_TO_LB);
    }
    return Math.ceil(req / 10) * 10;
  }

  function fillMinimumTakeoffFuel() {
    // The draft can change before the debounced render disables the button.
    // A reference profile may be viewed, but can never supply a plan write.
    if (state.planDirty) {
      syncPlanActions();
      return null;
    }
    const payload = state.currentRoutePayload;
    const initialProfile = buildCalculateProfile();
    if (!initialProfile) {
      emitCalcToast(tr("calculate.statusNoRoute", "请先在计划页生成航路。", "Build a route in Plan first."), "warning");
      return null;
    }
    const aircraft = selectedCalculateAircraft();
    const maxFuel = fuelMaxForZfwKg(aircraft, state.calculateZfwKg);
    const MAX_ITERATIONS = 12;
    const stepKg = currentWeightUnit() === "lb" ? Math.ceil(10 / KG_TO_LB) : 10;
    const initialBreakdown = computePlannedFuelBreakdown(initialProfile);
    let candidateFuelKg = clampNumber(roundUpPracticalFuelKg(initialBreakdown.requiredBlockFuel), 0, maxFuel);
    const visited = new Set();
    let bestFeasibleFuelKg = Infinity;

    for (let pass = 0; pass < MAX_ITERATIONS; pass += 1) {
      const iterProfile = integrateProfile({ ...initialProfile, blockFuelKg: candidateFuelKg });
      const iterBreakdown = computePlannedFuelBreakdown(iterProfile);
      const requiredKg = iterBreakdown.requiredBlockFuel;
      const shortfallKg = requiredKg - candidateFuelKg;
      if (shortfallKg <= 1e-6 && candidateFuelKg < bestFeasibleFuelKg) {
        bestFeasibleFuelKg = candidateFuelKg;
      }
      const nextTargetKg = clampNumber(roundUpPracticalFuelKg(requiredKg), 0, maxFuel);
      if (shortfallKg <= 1e-6 && Math.abs(nextTargetKg - candidateFuelKg) <= 1e-6) {
        break;
      }
      if (candidateFuelKg >= maxFuel - 1e-6 && requiredKg > maxFuel + 1e-6) {
        candidateFuelKg = maxFuel;
        break;
      }
      if (visited.has(nextTargetKg)) {
        if (Number.isFinite(bestFeasibleFuelKg)) {
          candidateFuelKg = bestFeasibleFuelKg;
        } else if (shortfallKg > 1e-6) {
          candidateFuelKg = clampNumber(candidateFuelKg + stepKg, 0, maxFuel);
        }
        break;
      }
      visited.add(candidateFuelKg);
      candidateFuelKg = nextTargetKg;
    }

    if (state.planDirty || initialProfile.planDirty || payload !== state.currentRoutePayload) return null;
    pendingPackRead = null;
    state.calculateFuelKg = candidateFuelKg;
    const finalProfile = buildCalculateProfile();
    state.calculateProfileData = finalProfile;
    context.onProfileChange?.();
    const finalBreakdown = finalProfile ? computePlannedFuelBreakdown(finalProfile) : null;
    const finalRequiredKg = finalBreakdown ? finalBreakdown.requiredBlockFuel : 0;
    const finalShortfallKg = Math.max(0, finalRequiredKg - candidateFuelKg);
    syncCalculateControls();
    scheduleCalculateRender();

    if (finalShortfallKg > 1e-6) {
      emitCalcToast(
        tr(
          "calc_fill_min_fuel_capped",
          "已补至当前上限燃油 {fuel}（最低需求 {req}，仍缺油 {shortfall}）。",
          "Filled to max allowed fuel {fuel} (minimum required {req}, shortfall {shortfall}).",
          {
            fuel: formatWeight(candidateFuelKg),
            req: formatWeight(finalRequiredKg, { roundUp: true }),
            shortfall: formatWeight(finalShortfallKg, { roundUp: true }),
          },
        ),
        "warning",
        "calc-fuel",
      );
    } else {
      emitCalcToast(
        tr(
          "calculate.fillMinFuelDone",
          "已自动补齐最低起飞油（含滑行油）：{fuel}。",
          "Filled minimum takeoff + taxi fuel: {fuel}.",
          { fuel: formatWeight(candidateFuelKg) },
        ),
        "success",
        "calc-fuel",
      );
    }

    return {
      ok: finalShortfallKg <= 1e-6,
      blockFuelKg: candidateFuelKg,
      requiredBlockFuelKg: finalRequiredKg,
      shortfallKg: finalShortfallKg,
      capped: finalShortfallKg > 1e-6,
      profile: finalProfile,
    };
  }

  async function exportPerformancePackJson() {
    const toExportEntry = (item, manufacturerName) => ({
      manufacturer: manufacturerName,
      ...(item.manufacturerKey && item.manufacturerKey !== manufacturerIdentity({ manufacturer: manufacturerName }).manufacturerKey
        ? { manufacturerKey: item.manufacturerKey } : {}),
      type: item.code,
      label: item.label,
      emptyWeightKg: item.oewKg,
      maxZeroFuelWeightKg: item.zfwKg,
      maxTakeoffWeightKg: item.mtowKg,
      maxLandingWeightKg: item.mlwKg,
      maxFuelKg: item.maxFuelKg,
      defaultCruiseFl: item.isCustom ? item.defaultCruiseFl : Math.round(Math.min(item.ceilingFt || 39000, 36000) / 100),
      defaultCruiseMach: item.econMach,
      maxMach: item.maxMach,
      cruiseBurnKgHr: item.baseFuelKgH,
      climbBurnKgHr: item.climbFuelKgH,
      descentBurnKgHr: item.descentFuelKgH,
      taxiFuelKg: item.taxiKg,
      climbRateFpm: item.climbRateFpm,
      ceilingFt: item.ceilingFt,
    });
    const list = customPerfPackEntries.length
      ? customPerfPackEntries.map((item) => toExportEntry(item, item.manufacturerLabel))
      : [toExportEntry(selectedCalculateAircraft(), state.calculateManufacturer || "custom")];
    const content = `${JSON.stringify(list, null, 2)}\n`;
    const filename = "simnav-aircraft-pack.json";
    await context.exportTextFile({ filename, content, mimeType: "application/json;charset=utf-8" });
  }

  function applyImportedPerfPackText(rawText) {
    if (state.planDirty) return false;
    let parsed;
    try {
      parsed = JSON.parse(String(rawText || ""));
    } catch (_) {
      emitCalcToast(
        tr("calculate.perfPackInvalid", "性能包 JSON 解析失败，请检查文件格式。", "Invalid performance pack JSON."),
        "error",
      );
      return false;
    }
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.aircraft)
        ? parsed.aircraft
        : (parsed && typeof parsed === "object" ? [parsed] : []);
    const normalized = rawList.map(normalizeCustomPerfEntry).filter(Boolean);
    if (!normalized.length) {
      emitCalcToast(
        tr("calculate.perfPackEmpty", "未在 JSON 中找到有效的自定义机型条目。", "No valid aircraft entries found in performance pack."),
        "warning",
      );
      return false;
    }
    const entryKey = entry => JSON.stringify([entry.manufacturerKey, entry.code]);
    const mergedByKey = new Map();
    for (const entry of [...storedPerformanceEntries(), ...normalized]) {
      mergedByKey.set(entryKey(entry), entry);
    }
    const aircraft = Array.from(mergedByKey.values());
    if (!writeStorageJson(CALC_CUSTOM_PERF_STORAGE_KEY, { version: CALC_CUSTOM_PERF_VERSION, aircraft })) {
      emitCalcToast(t("calculate.perfPackStorageFailed"), "error");
      return false;
    }
    customPerfPackEntries = aircraft;
    rebuildAircraftCatalog();
    lastProfile = null;
    const first = mergedByKey.get(entryKey(normalized[0]));
    state.calculateManufacturer = first.manufacturerKey;
    state.calculateAircraft = first.code;
    state.calculateCruiseMach = first.econMach;
    if (Number.isFinite(first.defaultCruiseFl) && first.defaultCruiseFl >= 100) {
      state.calculateCruiseAltitudeFt = clampNumber(first.defaultCruiseFl * 100, 10000, first.ceilingFt);
    }
    state.calculateZfwKg = null;
    state.calculateFuelKg = null;
    syncCalculateControls({ resetMach: true, resetWeights: true });
    scheduleCalculateRender();
    emitCalcToast(
      tr(
        "calculate.perfPackImported",
        "已导入 {count} 个自定义机型性能包，并切换至 {aircraft}。",
        "Imported {count} custom aircraft profile(s); switched to {aircraft}.",
        { count: normalized.length, aircraft: `${first.label} (${first.code})` },
      ),
      "success",
    );
    return true;
  }

  function triggerImportPerfPack() {
    if (state.planDirty) return;
    const payload = state.currentRoutePayload;
    const request = Symbol();
    pendingPackRead = request;
    const isCurrent = () => pendingPackRead === request && payload === state.currentRoutePayload && !state.planDirty;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.hidden = true;
    document.body.appendChild(input);
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file || !isCurrent()) return;
      try {
        const text = await file.text();
        if (isCurrent()) applyImportedPerfPackText(text);
      } catch (_) {
        if (!isCurrent()) return;
        emitCalcToast(
          tr("calculate.perfPackInvalid", "性能包 JSON 读取失败。", "Failed to read performance pack JSON."),
          "error",
        );
      }
    }, { once: true });
    input.addEventListener("cancel", () => input.remove(), { once: true });
    input.click();
  }

  function projectTelemetryOntoRoute(telemetry, profile) {
    if (!telemetry?.active || telemetry?.stale || telemetry?.positionFresh === false || telemetry?.position_fresh === false || !profile?.samples?.length) {
      lastTelemetryAlongNm = null;
      return null;
    }
    const lat = optionalNumber(telemetry.lat);
    const lon = optionalNumber(telemetry.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) {
      return null;
    }
    const routeSig = state.calculateRouteSignature || "";
    if (routeSig !== lastTelemetryRouteSignature) {
      lastTelemetryAlongNm = null;
      lastTelemetryRouteSignature = routeSig;
    }
    const isDemo = telemetry.mode === "demo" || telemetry.source === "demo" || state.telemetryMode === "demo";
    const demoProgressNm = isDemo
      ? optionalNumber(telemetry.demoProgressNm ?? telemetry.progress_nm ?? state.telemetryDemoProgressNm)
      : NaN;
    const headingDeg = optionalNumber(telemetry.heading_deg ?? telemetry.headingDeg);
    const explicitPrevNm = optionalNumber(telemetry.prevDistanceNm ?? telemetry.prev_distance_nm);
    const prevDistanceNm = Number.isFinite(explicitPrevNm)
      ? explicitPrevNm
      : (Number.isFinite(lastTelemetryAlongNm) ? lastTelemetryAlongNm : null);

    const progress = resolveAlongRouteProgress(
      profile.samples,
      { lat, lon },
      {
        demoProgressNm: Number.isFinite(demoProgressNm) ? demoProgressNm : null,
        headingDeg: Number.isFinite(headingDeg) ? headingDeg : null,
        prevDistanceNm: Number.isFinite(prevDistanceNm) ? prevDistanceNm : null,
      },
    );
    if (!progress?.valid) {
      return null;
    }

    lastTelemetryAlongNm = progress.alongNm;
    lastTelemetryRouteSignature = routeSig;

    const plannedSample = nearestProfileSample(profile.samples, progress.alongNm);
    const altFt = optionalNumber(telemetry.altitude_ft);
    const altitudeFt = Number.isFinite(altFt) ? Math.max(0, altFt) : (plannedSample?.altitudeFt || 0);
    const plannedAltFt = plannedSample?.altitudeFt || 0;
    const altDevFt = Math.round(altitudeFt - plannedAltFt);
    const distToTodNm = Math.round((Number(profile.todNm) || 0) - progress.alongNm);
    const gsKt = optionalNumber(telemetry.ground_speed_kt);
    return {
      distanceNm: progress.alongNm,
      alongNm: progress.alongNm,
      remainingNm: progress.remainingNm,
      totalNm: progress.totalNm,
      legIndex: progress.legIndex,
      segmentBearingDeg: progress.segmentBearingDeg,
      altitudeFt,
      plannedAltFt,
      altDevFt,
      distToTodNm,
      crossTrackNm: progress.crossTrackNm,
      groundSpeedKt: Number.isFinite(gsKt) ? Math.round(gsKt) : null,
    };
  }

  function isCalculateSectionVisible() {
    return Boolean(elements.calculateSection?.getClientRects?.().length);
  }

  function effectiveDescentRateFpm() {
    const raw = state.calculateDescentRateFpm;
    const hasValue = raw !== null && raw !== undefined && raw !== "" && Number.isFinite(Number(raw));
    const configured = hasValue ? Number(raw) : 1500;
    return Math.max(300, configured);
  }

  function localizedCatalogLabel(label) {
    if (!label) {
      return "";
    }
    return label[currentLanguage()] || label["zh-Hans"] || label.en || "";
  }

  function calculateManufacturerKeys() {
    return Object.keys(CALC_AIRCRAFT_CATALOG);
  }

  function normalizeCalculateManufacturer(value) {
    if (CALC_AIRCRAFT_CATALOG[value]) return value;
    // Restore old workspace keys only when they still identify a single fleet.
    const candidates = calculateManufacturerKeys().filter(key => key.replace(/[^a-z0-9]+/g, "_") === value);
    return candidates.length === 1 ? candidates[0] : CALC_DEFAULT_MANUFACTURER;
  }

  function calculateAircraftList(manufacturer = state.calculateManufacturer) {
    return CALC_AIRCRAFT_CATALOG[normalizeCalculateManufacturer(manufacturer)]?.aircraft || [];
  }

  function normalizeCalculateAircraft(value, manufacturer = state.calculateManufacturer) {
    const list = calculateAircraftList(manufacturer);
    return list.some((item) => item.code === value) ? value : (list[0]?.code || CALC_DEFAULT_AIRCRAFT);
  }

  function selectedCalculateAircraft() {
    return calculateAircraftList().find((item) => item.code === state.calculateAircraft)
      || CALC_AIRCRAFT_CATALOG[CALC_DEFAULT_MANUFACTURER].aircraft[0];
  }

  function currentWeightUnit() {
    return state.weightUnit === "kg" ? "kg" : "lb";
  }

  function displayWeightValue(kg) {
    const value = optionalNumber(kg);
    if (!Number.isFinite(value)) {
      return NaN;
    }
    return currentWeightUnit() === "lb" ? value * KG_TO_LB : value;
  }

  function formatWeight(kg, { roundUp = false } = {}) {
    const value = displayWeightValue(kg);
    if (!Number.isFinite(value)) {
      return "--";
    }
    const rounded = roundUp ? Math.ceil(value) : Math.round(value);
    return `${rounded.toLocaleString("en-US")} ${currentWeightUnit()}`;
  }

  function currentPressureUnit() {
    return state.pressureUnit === "hpa" ? "hpa" : "in";
  }

  function formatPressure(hpa) {
    const value = optionalNumber(hpa);
    if (!Number.isFinite(value)) {
      return "--";
    }
    if (currentPressureUnit() === "hpa") {
      return `${Math.round(value)} hPa`;
    }
    return `${(value * 0.0295299830714).toFixed(2)} inHg`;
  }

  function formatWeatherTime(iso) {
    if (!iso) {
      return "--";
    }
    const date = weatherDate(iso);
    if (Number.isNaN(date.getTime())) {
      return String(iso).replace("T", " ");
    }
    return `${date.toISOString().slice(0, 16).replace("T", " ")}Z`;
  }

  function formatSignedWindComponent(value) {
    const rounded = Math.round(Math.abs(Number(value) || 0));
    return Number(value) >= 0
      ? t("calculate.componentTail", { value: rounded })
      : t("calculate.componentHead", { value: rounded });
  }

  function windComponentsForCourse(speedKt, windFromDeg, courseDeg) {
    const speed = Math.max(0, Number(speedKt) || 0);
    const fromDeg = ((Number(windFromDeg) || 0) % 360 + 360) % 360;
    const course = ((Number(courseDeg) || 0) % 360 + 360) % 360;
    const relativeWindFromDeg = ((fromDeg - course) % 360 + 360) % 360;
    const relativeWindFromSignedDeg = ((relativeWindFromDeg + 540) % 360) - 180;
    const relativeFromRad = (relativeWindFromSignedDeg * Math.PI) / 180;
    const headwindKt = speed * Math.cos(relativeFromRad);
    const crosswindKt = speed * Math.sin(relativeFromRad);
    const windToDeg = (fromDeg + 180) % 360;
    return {
      windSpeedKt: speed,
      windDirectionDeg: fromDeg,
      windToDeg,
      headwindKt,
      tailwindKt: -headwindKt,
      crosswindKt,
      relativeWindSpeedKt: speed,
      relativeWindDeg: relativeWindFromDeg,
      relativeWindFromDeg,
      relativeWindFromSignedDeg,
    };
  }

  function formatRelativeWindLabel(components, compact = false) {
    const speed = Math.round(Math.max(0, Number(components.windSpeedKt) || 0));
    if (speed < 1) {
      return t("calculate.wind.calm");
    }
    const signed = Number.isFinite(Number(components.relativeWindFromSignedDeg))
      ? Number(components.relativeWindFromSignedDeg)
      : (((Number(components.relativeWindDeg) || 0) + 540) % 360) - 180;
    const absolute = Math.round(Math.abs(signed));
    let direction;
    if (absolute <= 7) {
      direction = t("calculate.wind.head");
    } else if (absolute >= 173) {
      direction = t("calculate.wind.tail");
    } else {
      const side = signed > 0 ? t("calculate.wind.right") : t("calculate.wind.left");
      direction = `${side}${absolute}°`;
    }
    return compact && direction.length > 4 ? `${direction} ${speed}` : `${direction} ${speed}kt`;
  }

  function interpolateNumber(left, right, ratio) {
    const a = optionalNumber(left);
    const b = optionalNumber(right);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return a + (b - a) * ratio;
    }
    return Number.isFinite(a) ? a : b;
  }

  function interpolateDirectionDeg(left, right, ratio) {
    const a = optionalNumber(left);
    const b = optionalNumber(right);
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      return Number.isFinite(a) ? ((a % 360) + 360) % 360 : ((b % 360) + 360) % 360;
    }
    const ar = (a * Math.PI) / 180;
    const br = (b * Math.PI) / 180;
    const x = Math.cos(ar) * (1 - ratio) + Math.cos(br) * ratio;
    const y = Math.sin(ar) * (1 - ratio) + Math.sin(br) * ratio;
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  function interpolateWeatherLevel(leftLevel, rightLevel, ratio) {
    if (!leftLevel && !rightLevel) {
      return null;
    }
    const speedKt = interpolateNumber(leftLevel?.speedKt, rightLevel?.speedKt, ratio);
    const directionDeg = interpolateDirectionDeg(leftLevel?.directionDeg, rightLevel?.directionDeg, ratio);
    const cloud = interpolateNumber(leftLevel?.cloud, rightLevel?.cloud, ratio);
    const tempC = interpolateNumber(leftLevel?.tempC, rightLevel?.tempC, ratio);
    const level = {};
    if (Number.isFinite(speedKt)) {
      level.speedKt = speedKt;
    }
    if (Number.isFinite(directionDeg)) {
      level.directionDeg = directionDeg;
    }
    if (Number.isFinite(cloud)) {
      level.cloud = clampNumber(cloud, 0, 100);
    }
    if (Number.isFinite(tempC)) {
      level.tempC = tempC;
    }
    return Object.keys(level).length ? level : null;
  }

  function formatBriefWeight(kg, width = 8, roundUp = false) {
    const value = displayWeightValue(kg);
    const rounded = roundUp ? Math.ceil(value) : Math.round(value);
    return (Number.isFinite(value) ? String(rounded) : "--").padStart(width, " ");
  }

  function formatMach(value) {
    const number = Number(value);
    return Number.isFinite(number) ? `M${number.toFixed(2)}` : "M--";
  }

  function formatFlightLevelFromFeet(value) {
    const feet = Number(value);
    if (!Number.isFinite(feet)) {
      return "FL---";
    }
    return `FL${Math.round(feet / 100)}`;
  }

  function formatFuelTime(minutes) {
    if (minutes === null || minutes === undefined || minutes === "") {
      return "----";
    }
    const parsed = Number(minutes);
    if (!Number.isFinite(parsed)) {
      return "----";
    }
    const rounded = Math.max(0, Math.round(parsed));
    const hours = Math.floor(rounded / 60);
    const mins = rounded % 60;
    return `${String(hours).padStart(2, "0")}${String(mins).padStart(2, "0")}`;
  }

  function formatReadableDuration(minutes) {
    const rounded = Math.max(0, Math.round(Number(minutes) || 0));
    const hours = Math.floor(rounded / 60);
    const mins = rounded % 60;
    return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  }

  function updateCalculateSliderProgress(input) {
    if (!input) {
      return;
    }
    const min = Number(input.min);
    const max = Number(input.max);
    const value = Number(input.value);
    const range = Math.max(0.0001, max - min);
    const progressRatio = clampNumber((value - min) / range, 0, 1);
    const progress = progressRatio * 100;
    input.style.setProperty("--slider-progress", `${progress.toFixed(3)}%`);
    input.style.setProperty("--slider-progress-ratio", progressRatio.toFixed(5));
    input.parentElement?.style.setProperty("--slider-progress", `${progress.toFixed(3)}%`);
    input.parentElement?.style.setProperty("--slider-progress-ratio", progressRatio.toFixed(5));
    const control = input.closest?.(".calculate-slider-control") || input.parentElement;
    if (control) {
      // clientWidth is expressed in layout CSS pixels; getBoundingClientRect()
      // is already multiplied by CSS zoom. Mixing the latter with unscaled CSS
      // inset/thumb variables applies zoom twice and shifts the visual thumb
      // away from its tick. Keep every calculation in layout pixels.
      const width = control.clientWidth || control.getBoundingClientRect?.().width || 0;
      const styles = window.getComputedStyle(control);
      const inset = Number.parseFloat(styles.getPropertyValue("--calculate-track-inset")) || 0;
      const thumbSize = Number.parseFloat(styles.getPropertyValue("--calculate-thumb-size")) || 0;
      const trackLength = Math.max(0, width - inset * 2);
      if (trackLength <= 0) {
        return;
      }
      const safeMin = Math.max(inset, thumbSize / 2);
      const safeMax = Math.min(width - inset, width - thumbSize / 2);
      const thumbX = clampNumber(inset + trackLength * progressRatio, safeMin, safeMax);
      control.style.setProperty("--slider-progress-length", `${(trackLength * progressRatio).toFixed(2)}px`);
      control.style.setProperty("--slider-thumb-x", `${thumbX.toFixed(2)}px`);
    }
  }

  function updateCalculateSliderProgresses() {
    [
      elements.calcZfwInput,
      elements.calcFuelInput,
      elements.calcCruiseAltitudeInput,
      elements.calcCruiseMachInput,
      elements.calcDescentRateInput,
      elements.calcProfileZoomInput,
      elements.calcProfilePanInput,
    ].forEach(updateCalculateSliderProgress);
  }

  function scheduleCalculateSliderProgresses() {
    updateCalculateSliderProgresses();
    if (calculateSliderFrame) {
      window.cancelAnimationFrame(calculateSliderFrame);
    }
    calculateSliderFrame = window.requestAnimationFrame(() => {
      calculateSliderFrame = null;
      updateCalculateSliderProgresses();
    });
  }

  function calculateTicksHtml(min, max, interval, formatter) {
    const ticks = [];
    for (let value = min; value <= max + 0.1; value += interval) {
      const position = ((value - min) / Math.max(1, max - min)) * 100;
      ticks.push(`<span style="--tick-position: ${position.toFixed(3)}%;"><i></i><b>${escapeHtml(formatter(value))}</b></span>`);
    }
    return ticks.join("");
  }

  function cruiseAltitudeMaxFt(aircraft = selectedCalculateAircraft()) {
    return clampNumber(Math.round((aircraft.ceilingFt || 60000) / 100) * 100, 10000, 60000);
  }

  function calculateCruiseAltitudeTicksHtml(min, max, formatter) {
    const ticks = [];
    for (let value = min; value <= max + 0.1; value += 10000) {
      ticks.push(value);
    }
    if (!ticks.length || Math.abs(ticks.at(-1) - max) > 100) {
      if (ticks.length > 1 && max - ticks.at(-1) < 4000) {
        ticks.pop();
      }
      ticks.push(max);
    }
    return ticks.map((value) => {
      const position = ((value - min) / Math.max(1, max - min)) * 100;
      return `<span style="--tick-position: ${position.toFixed(3)}%;"><i></i><b>${escapeHtml(formatter(value))}</b></span>`;
    }).join("");
  }

  function calculateMinMaxTicksHtml(min, max, formatter) {
    return [
      { value: min, position: 0 },
      { value: max, position: 100 },
    ].map((tick) => (
      `<span style="--tick-position: ${tick.position.toFixed(3)}%;"><i></i><b>${escapeHtml(formatter(tick.value))}</b></span>`
    )).join("");
  }

  function defaultZfwKg(aircraft) {
    return clampNumber(
      aircraft.oewKg + (aircraft.zfwKg - aircraft.oewKg) * 0.58,
      aircraft.oewKg,
      aircraft.zfwKg,
    );
  }

  function fuelMaxForZfwKg(aircraft, zfwKg) {
    return Math.max(0, Math.min(aircraft.maxFuelKg, aircraft.mtowKg - zfwKg + aircraft.taxiKg));
  }

  function defaultFuelKg(aircraft, zfwKg) {
    const maxFuel = fuelMaxForZfwKg(aircraft, zfwKg);
    return clampNumber(
      Math.max(aircraft.taxiKg + aircraft.baseFuelKgH * 1.6, maxFuel * 0.42),
      0,
      maxFuel,
    );
  }

  function normalizeCalculateWeights({ reset = false } = {}) {
    const aircraft = selectedCalculateAircraft();
    const weights = profileWeights(aircraft, reset ? null : state.calculateZfwKg, reset ? null : state.calculateFuelKg);
    state.calculateZfwKg = weights.zfwKg;
    state.calculateFuelKg = weights.blockFuelKg;
  }

  function profileWeights(aircraft, zfwInput, fuelInput) {
    const zfw = optionalNumber(zfwInput);
    const zfwKg = !Number.isFinite(zfw)
      ? defaultZfwKg(aircraft)
      : clampNumber(zfw, aircraft.oewKg, aircraft.zfwKg);
    const fuel = optionalNumber(fuelInput);
    const blockFuelKg = !Number.isFinite(fuel)
      ? defaultFuelKg(aircraft, zfwKg)
      : clampNumber(fuel, 0, fuelMaxForZfwKg(aircraft, zfwKg));
    return { zfwKg, blockFuelKg };
  }

  function calculateTakeoffWeightKg(aircraft = selectedCalculateAircraft()) {
    normalizeCalculateWeights();
    return state.calculateZfwKg + Math.max(0, state.calculateFuelKg - aircraft.taxiKg);
  }

  function estimateRangeNm(aircraft = selectedCalculateAircraft(), fuelKg = state.calculateFuelKg) {
    const usableFuel = Math.max(0, fuelKg - aircraft.taxiKg - Math.max(aircraft.baseFuelKgH * 0.75, aircraft.maxFuelKg * 0.08));
    const cruiseAltitude = clampNumber(state.calculateCruiseAltitudeFt || 30000, 10000, Math.min(60000, aircraft.ceilingFt + 4000));
    const altitudeFactor = clampNumber(1.1 - cruiseAltitude / 150000, 0.72, 1.12);
    const speedDelta = ((state.calculateCruiseMach || aircraft.econMach) - aircraft.econMach) / 0.04;
    const speedFactor = 1 + Math.max(0, speedDelta) ** 2 * 0.075;
    const burnKgH = aircraft.baseFuelKgH * altitudeFactor * speedFactor;
    const tasKt = speedOfSoundKtAtAltitude(cruiseAltitude) * (state.calculateCruiseMach || aircraft.econMach);
    return Math.max(0, (usableFuel / Math.max(1, burnKgH)) * tasKt);
  }

  function updateCalculateWeightSummary(profile = state.calculateProfileData) {
    if (!elements.calcWeightSummary) {
      return;
    }
    const aircraft = selectedCalculateAircraft();
    normalizeCalculateWeights();
    const towKg = calculateTakeoffWeightKg(aircraft);
    const tripFuelKg = Math.max(0, profile?.tripFuelKg || 0);
    const ldwKg = clampNumber(towKg - tripFuelKg, state.calculateZfwKg, towKg);
    const rangeNm = estimateRangeNm(aircraft);
    elements.calcWeightSummary.textContent = t("calculate.weightSummary", {
      tow: formatWeight(towKg),
      ldw: profile ? formatWeight(ldwKg) : "--",
      range: Math.round(rangeNm).toLocaleString("en-US"),
    });
    const overLimit = towKg > aircraft.mtowKg
      || (Boolean(profile) && ldwKg > aircraft.mlwKg)
      || state.calculateZfwKg > aircraft.zfwKg;
    elements.calcWeightSummary.classList.toggle("is-warning", overLimit);
  }

  function updateCalculateAircraftLimits() {
    const aircraft = selectedCalculateAircraft();
    if (elements.calcAircraftLimits) {
      elements.calcAircraftLimits.textContent = t("calculate.aircraftLimits", {
        mtow: formatWeight(aircraft.mtowKg),
        mlw: formatWeight(aircraft.mlwKg),
        mzfw: formatWeight(aircraft.zfwKg),
        oew: formatWeight(aircraft.oewKg),
        fuel: formatWeight(aircraft.maxFuelKg),
        ceiling: formatFlightLevelFromFeet(aircraft.ceilingFt),
      });
    }
  }

  function syncCalculateAircraftControls({ resetMach = false, resetWeights = false } = {}) {
    const manufacturer = normalizeCalculateManufacturer(state.calculateManufacturer);
    state.calculateManufacturer = manufacturer;
    if (elements.calcManufacturerSelect) {
      elements.calcManufacturerSelect.innerHTML = calculateManufacturerKeys().map((key) => {
        const label = localizedCatalogLabel(CALC_AIRCRAFT_CATALOG[key].label);
        return `<option value="${escapeHtml(key)}"${key === manufacturer ? " selected" : ""}>${escapeHtml(label)}</option>`;
      }).join("");
    }

    const aircraftList = calculateAircraftList(manufacturer);
    state.calculateAircraft = normalizeCalculateAircraft(state.calculateAircraft, manufacturer);
    if (elements.calcAircraftSelect) {
      elements.calcAircraftSelect.innerHTML = aircraftList.map((aircraft) => (
        `<option value="${escapeHtml(aircraft.code)}"${aircraft.code === state.calculateAircraft ? " selected" : ""}>${escapeHtml(`${aircraft.label} (${aircraft.code})`)}</option>`
      )).join("");
    }

    const aircraft = selectedCalculateAircraft();
    if (resetMach || !Number.isFinite(state.calculateCruiseMach)) {
      state.calculateCruiseMach = aircraft.econMach;
    }
    state.calculateCruiseMach = clampNumber(state.calculateCruiseMach, 0.5, aircraft.maxMach);
    normalizeCalculateWeights({ reset: resetWeights });
    updateCalculateAircraftLimits();
    if (elements.calcCruiseMachInput) {
      elements.calcCruiseMachInput.max = aircraft.maxMach.toFixed(2);
      elements.calcCruiseMachInput.value = state.calculateCruiseMach.toFixed(2);
    }
    if (elements.calcCruiseMachTicks) {
      const max = Number(aircraft.maxMach.toFixed(2));
      elements.calcCruiseMachTicks.innerHTML = [
        { value: 0.5, label: "M0.5", role: "min" },
        { value: aircraft.econMach, label: formatMach(aircraft.econMach), marker: "ECON", role: "econ" },
        { value: max, label: formatMach(max), marker: "MAX", role: "max" },
      ].map((tick) => {
        const position = ((tick.value - 0.5) / Math.max(0.01, max - 0.5)) * 100;
        const marker = tick.marker ? `<em>${escapeHtml(tick.marker)}</em>` : "";
        return `<span data-tick-role="${tick.role}" style="--tick-position: ${position.toFixed(3)}%;">${marker}<i></i><b>${escapeHtml(tick.label)}</b></span>`;
      }).join("");
    }
    updateCalculateSliderProgress(elements.calcCruiseMachInput);
  }

  // Some accessibility trees read the native range, even if aria-valuetext
  // is present. Expose the displayed unit, keeping stored weights in kg.
  function syncSliderReadout(input, output, text, unit) {
    if (output) output.textContent = text;
    if (!input) return;
    input.setAttribute("aria-label", `${t(input.dataset.i18nAriaLabel)} (${unit})`);
    input.setAttribute("aria-valuetext", text);
  }

  function syncWeightSlider(input, output, kg, minKg, maxKg) {
    if (input) {
      input.min = String(Math.round(displayWeightValue(minKg)));
      input.max = String(Math.round(displayWeightValue(maxKg)));
      input.value = String(Math.round(displayWeightValue(kg)));
    }
    syncSliderReadout(input, output, formatWeight(kg), currentWeightUnit());
  }

  function weightFromSlider(input, minKg, maxKg) {
    // Home and End select the true physical limits, not rounded conversions.
    const value = input.valueAsNumber;
    if (value === Number(input.min)) return minKg;
    if (value === Number(input.max)) return maxKg;
    const kg = currentWeightUnit() === "lb" ? value / KG_TO_LB : value;
    return clampNumber(kg, minKg, maxKg);
  }

  function syncWeightReadouts(aircraft) {
    syncWeightSlider(elements.calcZfwInput, elements.calcZfwValue,
      state.calculateZfwKg, aircraft.oewKg, aircraft.zfwKg);
    syncWeightSlider(elements.calcFuelInput, elements.calcFuelValue,
      state.calculateFuelKg, 0, fuelMaxForZfwKg(aircraft, state.calculateZfwKg));
  }

  function syncAltitudeReadout() {
    syncSliderReadout(elements.calcCruiseAltitudeInput, elements.calcCruiseAltitudeValue,
      formatFlightLevelFromFeet(state.calculateCruiseAltitudeFt), "FL");
  }

  function syncCalculateControls({ resetMach = false, resetWeights = false } = {}) {
    syncCalculateAircraftControls({ resetMach, resetWeights });
    if (!CALC_WEATHER_SOURCE_KEYS.has(state.calculateWeatherSource)) {
      state.calculateWeatherSource = CALCULATE_DEFAULTS.weatherSource;
    }
    const altitudeValue = optionalNumber(state.calculateCruiseAltitudeFt);
    const descentRateValue = optionalNumber(state.calculateDescentRateFpm);
    const aircraft = selectedCalculateAircraft();
    const altitudeMax = cruiseAltitudeMaxFt(aircraft);
    state.calculateCruiseAltitudeFt = clampNumber(Number.isFinite(altitudeValue) ? altitudeValue : 30000, 10000, altitudeMax);
    state.calculateDescentRateFpm = clampNumber(Number.isFinite(descentRateValue) ? descentRateValue : 1500, 0, 4000);
    const zoomValue = optionalNumber(state.calculateProfileZoom);
    const panValue = optionalNumber(state.calculateProfilePanRatio);
    state.calculateProfileZoom = clampNumber(Number.isFinite(zoomValue) ? zoomValue : 1, 1, 4);
    state.calculateProfilePanRatio = clampNumber(Number.isFinite(panValue) ? panValue : 0.5, 0, 1);
    const fuelMax = fuelMaxForZfwKg(aircraft, state.calculateZfwKg);
    syncWeightReadouts(aircraft);
    if (elements.calcZfwTicks) {
      elements.calcZfwTicks.innerHTML = calculateMinMaxTicksHtml(aircraft.oewKg, aircraft.zfwKg, formatWeight);
    }
    if (elements.calcFuelTicks) {
      elements.calcFuelTicks.innerHTML = calculateMinMaxTicksHtml(0, fuelMax, formatWeight);
    }
    if (elements.calcCruiseAltitudeInput) {
      elements.calcCruiseAltitudeInput.max = String(altitudeMax / 100);
      elements.calcCruiseAltitudeInput.value = String(Math.round(state.calculateCruiseAltitudeFt / 100));
    }
    syncAltitudeReadout();
    if (elements.calcCruiseAltitudeTicks) {
      elements.calcCruiseAltitudeTicks.innerHTML = calculateCruiseAltitudeTicksHtml(10000, altitudeMax, (value) => `FL${Math.round(value / 100)}`);
    }
    if (elements.calcCruiseMachValue) {
      elements.calcCruiseMachValue.textContent = formatMach(state.calculateCruiseMach);
    }
    if (elements.calcDescentRateInput) {
      elements.calcDescentRateInput.value = String(Math.round(state.calculateDescentRateFpm));
    }
    if (elements.calcDescentRateValue) {
      elements.calcDescentRateValue.textContent = `${Math.round(state.calculateDescentRateFpm)} fpm`;
    }
    if (elements.calcDescentRateTicks && !elements.calcDescentRateTicks.childElementCount) {
      elements.calcDescentRateTicks.innerHTML = calculateTicksHtml(0, 4000, 1000, (value) => String(value));
    }
    if (elements.calcProfileZoomInput) {
      elements.calcProfileZoomInput.value = state.calculateProfileZoom.toFixed(1);
    }
    if (elements.calcProfilePanInput) {
      elements.calcProfilePanInput.value = String(Math.round(state.calculateProfilePanRatio * 100));
      elements.calcProfilePanInput.disabled = state.calculateProfileZoom <= 1.01;
    }
    const costIndex = currentCostIndex();
    state.calculateCostIndex = costIndex;
    lastCommittedCi = costIndex;
    const costIndexInput = resolveEl("calcCostIndexInput", "calcCostIndexInput");
    if (costIndexInput && document.activeElement !== costIndexInput) {
      costIndexInput.value = String(costIndex);
    }
    if (costIndexInput?.type === "range") {
      updateCalculateSliderProgress(costIndexInput);
    }
    const costIndexValue = resolveEl("calcCostIndexValue", "calcCostIndexValue");
    if (costIndexValue) {
      costIndexValue.textContent = `CI ${costIndex}`;
    }
    syncPlanActions();
    updateCalculateWeightSummary();
    scheduleCalculateSliderProgresses();
    syncWeatherSourceButtons();
    elements.calcLayerButtons.forEach((button) => {
      const layer = button.dataset.calcLayer;
      const active = Boolean(state.calculateLayerVisibility[layer]);
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function calculateRouteSignature(points) {
    return points
      .map((point) => [
        point.ident || "",
        point.lat, point.lon,
      ].join("@"))
      .join("|");
  }

  function interpolateRoutePoint(start, end, ratio) {
    const startLat = (Number(start.lat) * Math.PI) / 180;
    const endLat = (Number(end.lat) * Math.PI) / 180;
    const startLon = (normalizeLongitude(Number(start.originalLon ?? start.lon) || 0) * Math.PI) / 180;
    const endLon = (normalizeLongitude(Number(end.originalLon ?? end.lon) || 0) * Math.PI) / 180;
    const angularDistance = Math.acos(clampNumber(
      Math.sin(startLat) * Math.sin(endLat)
        + Math.cos(startLat) * Math.cos(endLat) * Math.cos(endLon - startLon),
      -1,
      1,
    ));
    if (!Number.isFinite(angularDistance) || angularDistance < 1e-7) {
      const originalLon = normalizeLongitude((Number(start.originalLon ?? start.lon) || 0)
        + normalizeLongitude((Number(end.originalLon ?? end.lon) || 0) - (Number(start.originalLon ?? start.lon) || 0)) * ratio);
      return {
        lat: Number(start.lat) + (Number(end.lat) - Number(start.lat)) * ratio,
        lon: originalLon,
        originalLon,
      };
    }
    const sinDistance = Math.sin(angularDistance);
    const startWeight = Math.sin((1 - ratio) * angularDistance) / sinDistance;
    const endWeight = Math.sin(ratio * angularDistance) / sinDistance;
    const x = startWeight * Math.cos(startLat) * Math.cos(startLon) + endWeight * Math.cos(endLat) * Math.cos(endLon);
    const y = startWeight * Math.cos(startLat) * Math.sin(startLon) + endWeight * Math.cos(endLat) * Math.sin(endLon);
    const z = startWeight * Math.sin(startLat) + endWeight * Math.sin(endLat);
    const originalLon = normalizeLongitude((Math.atan2(y, x) * 180) / Math.PI);
    return {
      lat: (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI,
      lon: originalLon,
      originalLon,
    };
  }

  function currentTerrainSource() {
    if (state.baseMap !== "offline" && state.mapSourceMode !== "offline") {
      return { key: `online:terrarium:${state.mapCacheTileVersion ?? 0}`, zoom: CALC_TERRAIN_TILE_ZOOM };
    }
    const catalog = state.offlineMapStatus;
    const resources = Array.isArray(catalog?.resources) ? catalog.resources : [];
    const resource = catalog?.active_id
      ? resources.find(item => item.id === catalog.active_id)
      : resources.find(item => item.active) || resources.find(item => catalog?.active && item.name === catalog.active);
    const zoom = optionalNumber(resource?.dem_zoom);
    const hasDEM = resource?.storage_layout === "atlas_v2" && resource.id && resource.ready !== false
      && resource.dem_tiles !== 0 && Number.isInteger(zoom) && zoom > 0;
    const identity = [resource?.id ?? catalog?.active_id, resource?.revision ?? state.offlineMapTileVersion, hasDEM ? zoom : 0];
    return {
      key: `offline:${JSON.stringify(identity)}`,
      offline: true,
      id: hasDEM ? resource.id : null,
      zoom: hasDEM ? Math.min(CALC_TERRAIN_TILE_ZOOM, zoom) : 0,
    };
  }

  function syncTerrainSource() {
    const next = currentTerrainSource();
    if (next.key === terrainSource.key) return false;
    terrainSource = next;
    cancelCalculateTerrainGeneration();
    state.calculateTerrainCache.clear();
    state.calculateTerrainTileCache.clear();
    terrainBytes = 0;
    terrainRevision++;
    lastProfile = null;
    if (routeGeometry) routeGeometry.terrainKey = null;
    discardProfile();
    return true;
  }

  function refreshTerrainSource() {
    if (syncTerrainSource() && state.currentRoutePayload) scheduleCalculateRender();
  }

  function terrainSampleKey(point) {
    const lon = point.originalLon ?? point.lon;
    return `${terrainSource.key}:${point.lat.toFixed(4)},${lon.toFixed(4)}`;
  }

  function explicitTerrainFt(point) {
    const explicit = [
      point.elevation,
      point.elevation_ft,
      point.airport_elevation,
      point.field_elevation_ft,
    ].map((value) => (value === null || value === "" || value === undefined ? Number.NaN : Number(value))).find(Number.isFinite);
    return Number.isFinite(explicit) ? Math.round(clampNumber(explicit, -1200, 29000)) : null;
  }

  function fallbackTerrainFt(point, totalDistanceNm, distanceNm) {
    const lat = Number(point.lat) || 0;
    const lon = Number.isFinite(point.originalLon) ? Number(point.originalLon) : Number(point.lon) || 0;
    const routeRatio = totalDistanceNm > 0 ? distanceNm / totalDistanceNm : 0;
    const absLat = Math.abs(lat);
    const tibetPlateau = Math.exp(-(((lat - 32) ** 2) / 95 + ((lon - 88) ** 2) / 360)) * 11800;
    const andes = Math.exp(-(((lat + 18) ** 2) / 150 + ((lon + 70) ** 2) / 58)) * 10500;
    const rockies = Math.exp(-(((lat - 42) ** 2) / 180 + ((lon + 112) ** 2) / 95)) * 7600;
    const alps = Math.exp(-(((lat - 46) ** 2) / 20 + ((lon - 10) ** 2) / 45)) * 5400;
    const coastalBias = Math.max(0, Math.cos((lon + routeRatio * 18) * Math.PI / 90)) * Math.max(0, 38 - absLat) * 18;
    return Math.round(clampNumber(Math.max(tibetPlateau, andes, rockies, alps) + coastalBias, 0, CALC_TERRAIN_FALLBACK_MAX_FT));
  }

  function terrainTileForPoint(point) {
    const zoom = terrainSource.zoom;
    const lat = clampNumber(Number(point.lat) || 0, -85.0511, 85.0511);
    const lon = normalizeLongitude(Number.isFinite(point.originalLon) ? Number(point.originalLon) : Number(point.lon) || 0);
    const scale = 2 ** zoom;
    const xFloat = ((lon + 180) / 360) * scale;
    const sinLat = Math.sin((lat * Math.PI) / 180);
    const yFloat = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
    const x = clampNumber(Math.floor(xFloat), 0, scale - 1);
    const y = clampNumber(Math.floor(yFloat), 0, scale - 1);
    return {
      zoom,
      x,
      y,
      px: clampNumber((xFloat - x) * 256, 0, 255),
      py: clampNumber((yFloat - y) * 256, 0, 255),
    };
  }

  function terrariumPixelToFeet(r, g, b) {
    const meters = (r * 256 + g + b / 256) - 32768;
    return meters * 3.280839895;
  }

  function terrariumSampleFeet(tileData, px, py) {
    const x0 = clampNumber(Math.floor(px), 0, 255);
    const y0 = clampNumber(Math.floor(py), 0, 255);
    const x1 = clampNumber(x0 + 1, 0, 255);
    const y1 = clampNumber(y0 + 1, 0, 255);
    const fx = clampNumber(px - x0, 0, 1);
    const fy = clampNumber(py - y0, 0, 1);
    const read = (x, y) => {
      const offset = ((y * 256) + x) * 4;
      return terrariumPixelToFeet(tileData[offset], tileData[offset + 1], tileData[offset + 2]);
    };
    const top = read(x0, y0) * (1 - fx) + read(x1, y0) * fx;
    const bottom = read(x0, y1) * (1 - fx) + read(x1, y1) * fx;
    return top * (1 - fy) + bottom * fy;
  }

  async function decodeTerrainTile(blob) {
    const source = typeof window.createImageBitmap === "function"
      ? await window.createImageBitmap(blob)
      : await new Promise((resolve, reject) => {
        const image = new Image();
        const url = URL.createObjectURL(blob);
        image.onload = () => {
          URL.revokeObjectURL(url);
          resolve(image);
        };
        image.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error("terrain image decode failed"));
        };
        image.src = url;
      });
    try {
      if (source.width !== 256 || source.height !== 256) throw new Error("terrain tile dimensions");
      if (!terrainDecodeCanvas) {
        terrainDecodeCanvas = document.createElement("canvas");
        terrainDecodeCanvas.width = 256;
        terrainDecodeCanvas.height = 256;
        terrainDecodeCtx = terrainDecodeCanvas.getContext("2d", { willReadFrequently: true });
      }
      terrainDecodeCtx.clearRect(0, 0, 256, 256);
      terrainDecodeCtx.drawImage(source, 0, 0, 256, 256);
      return terrainDecodeCtx.getImageData(0, 0, 256, 256).data;
    } finally {
      source.close?.();
    }
  }

  function syncTerrainSchedulerMetrics() {
    state.calculateTerrainActiveCount = calculateTerrainActiveCount;
    state.calculateTerrainQueuedCount = calculateTerrainQueue.length;
    state.calculateTerrainPeakActiveCount = Math.max(
      state.calculateTerrainPeakActiveCount || 0,
      calculateTerrainActiveCount,
    );
    state.calculateTerrainPeakQueuedCount = Math.max(
      state.calculateTerrainPeakQueuedCount || 0,
      calculateTerrainQueue.length,
    );
  }

  function terrainRetryHeaderMilliseconds(response) {
    const explicit = optionalNumber(response.headers.get("X-Map-Retry-After-Ms"));
    if (Number.isFinite(explicit) && explicit >= 0) {
      return explicit;
    }
    const seconds = optionalNumber(response.headers.get("Retry-After"));
    return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 0;
  }

  function terrainRetryJitterMilliseconds(key, attempt) {
    const hash = Array.from(`${key}:${attempt}`).reduce(
      (value, character) => ((value * 33) ^ character.charCodeAt(0)) >>> 0,
      5381,
    );
    return 25 + (hash % 91);
  }

  function cancelCalculateTerrainGeneration() {
    state.calculateTerrainGeneration = (state.calculateTerrainGeneration || 0) + 1;
    calculateTerrainQueue.splice(0).forEach((job) => {
      state.calculateTerrainPendingTiles.delete(job.key);
      calculateTerrainJobs.delete(job.key);
      state.calculateTerrainCancelledCount += 1;
    });
    calculateTerrainJobs.forEach((job) => {
      if (job.controller) {
        job.controller.abort();
        state.calculateTerrainCancelledCount += 1;
      }
      state.calculateTerrainPendingTiles.delete(job.key);
    });
    calculateTerrainJobs.clear();
    calculateTerrainRetryTimers.forEach((timer, key) => {
      window.clearTimeout(timer);
      calculateTerrainRetryCount.delete(key);
      calculateTerrainRetryAfter.delete(key);
      state.calculateTerrainCancelledCount += 1;
    });
    calculateTerrainRetryTimers.clear();
    calculateTerrainRetryCount.clear();
    calculateTerrainRetryAfter.clear();
    syncTerrainSchedulerMetrics();
  }

  function retryTerrain(job, delay) {
    calculateTerrainRetryAfter.set(job.key, Date.now() + delay);
    const timer = window.setTimeout(() => {
      calculateTerrainRetryTimers.delete(job.key);
      calculateTerrainRetryAfter.delete(job.key);
      if (job.generation !== state.calculateTerrainGeneration || calculateTerrainJobs.get(job.key) !== job) return;
      calculateTerrainQueue.push(job);
      drainTerrainQueue();
    }, delay);
    calculateTerrainRetryTimers.set(job.key, timer);
  }

  function cacheTerrainTile(key, bytes) {
    const cache = state.calculateTerrainTileCache;
    terrainBytes -= cache.get(key)?.byteLength || 0;
    cache.set(key, bytes);
    terrainBytes += bytes.byteLength;
    terrainRevision++;
    while (terrainBytes > TERRAIN_TILE_BUDGET && cache.size) {
      const victim = cache.keys().next().value;
      terrainBytes -= cache.get(victim).byteLength;
      cache.delete(victim);
    }
  }

  async function runTerrainJob(job) {
    calculateTerrainActiveCount += 1;
    syncTerrainSchedulerMetrics();
    try {
      if (job.generation === state.calculateTerrainGeneration) {
        job.controller = new AbortController();
        let timedOut = false;
        const timeoutTimer = window.setTimeout(() => {
          timedOut = true;
          job.controller?.abort();
        }, 15000);
        try {
          const { zoom, x, y } = job.tile;
          const path = job.source.offline
            ? `/api/offline-maps/elevation/${encodeURIComponent(job.source.id)}/${zoom}/${x}/${y}.png`
            : `/api/terrain/terrarium/${zoom}/${x}/${y}.png/demand/${Math.max(1, job.generation)}/${terrainConsumer}`;
          const response = await fetch(apiResourceUrl(path), { signal: job.controller.signal });
          if (!response.ok) {
            const error = new Error(`terrain ${response.status}`);
            error.terrainPermanent = job.source.offline && response.status === 404;
            throw error;
          }
          const cacheState = String(response.headers.get("X-Map-Cache") || "").toUpperCase();
          if (cacheState !== "HIT") {
            const error = new Error(`terrain cache ${cacheState}`);
            error.terrainPending = cacheState === "QUEUED" || cacheState === "PENDING" || cacheState === "FALLBACK";
            error.terrainRetryAfterMs = terrainRetryHeaderMilliseconds(response);
            throw error;
          }
          const data = await decodeTerrainTile(await response.blob());
          if (!data?.length || (data[3] === 0 && data[(128 * 256 + 128) * 4 + 3] === 0)) {
            const error = new Error("terrain placeholder tile");
            error.terrainPending = true;
            throw error;
          }
          if (job.generation !== state.calculateTerrainGeneration || job.source.key !== currentTerrainSource().key) {
            return;
          }
          cacheTerrainTile(job.key, data);
          calculateTerrainRetryCount.delete(job.key);
          calculateTerrainRetryAfter.delete(job.key);
          scheduleCalculateRender(40);
          return;
        } catch (error) {
          if (job.generation !== state.calculateTerrainGeneration || (error?.name === "AbortError" && !timedOut)) {
            return;
          }
          if (error?.terrainPermanent) {
            calculateTerrainRetryCount.delete(job.key);
            calculateTerrainRetryAfter.set(job.key, Date.now() + 5 * 60 * 1000);
            return;
          }
          const attempt = (calculateTerrainRetryCount.get(job.key) || 0) + 1;
          calculateTerrainRetryCount.set(job.key, attempt);
          const pending = Boolean(error?.terrainPending);
          const serverDelay = Number(error?.terrainRetryAfterMs) || 0;
          const baseDelay = pending
            ? clampNumber(280 + attempt * 180, 350, 1800)
            : clampNumber(1800 * attempt, 2500, 12000);
          const delay = Math.max(serverDelay, baseDelay)
            + terrainRetryJitterMilliseconds(job.key, attempt);
          if (attempt > CALC_TERRAIN_MAX_RETRIES) {
            calculateTerrainRetryCount.set(job.key, 0);
            calculateTerrainRetryAfter.set(job.key, Date.now() + 5 * 60 * 1000);
            return;
          }
          job.controller = null;
          retryTerrain(job, delay);
        } finally {
          window.clearTimeout(timeoutTimer);
        }
      }
    } finally {
      calculateTerrainActiveCount = Math.max(0, calculateTerrainActiveCount - 1);
      if (calculateTerrainJobs.get(job.key) === job && !calculateTerrainRetryTimers.has(job.key)) {
        calculateTerrainJobs.delete(job.key);
        state.calculateTerrainPendingTiles.delete(job.key);
        if (!calculateTerrainJobs.size) scheduleCalculateRender(40);
      }
      syncTerrainSchedulerMetrics();
      drainTerrainQueue();
    }
  }

  function drainTerrainQueue() {
    if (calculateTerrainActiveCount >= CALC_TERRAIN_MAX_CONCURRENT) return;
    calculateTerrainQueue.sort((left, right) => (
      left.priority === right.priority
        ? left.sequence - right.sequence
        : left.priority - right.priority
    ));
    while (calculateTerrainActiveCount < CALC_TERRAIN_MAX_CONCURRENT && calculateTerrainQueue.length) {
      const job = calculateTerrainQueue.shift();
      if (job.generation !== state.calculateTerrainGeneration) {
        calculateTerrainJobs.delete(job.key);
        state.calculateTerrainPendingTiles.delete(job.key);
        state.calculateTerrainCancelledCount += 1;
        continue;
      }
      runTerrainJob(job);
    }
    syncTerrainSchedulerMetrics();
  }

  function queueTerrainTile(tile, priority = 1) {
    if (terrainSource.offline && !terrainSource.id) return;
    const key = `${terrainSource.key}:${tile.zoom}/${tile.x}/${tile.y}`;
    const retryAfter = calculateTerrainRetryAfter.get(key) || 0;
    if (state.calculateTerrainTileCache.has(key)
      || Date.now() < retryAfter
      || calculateTerrainRetryTimers.has(key)
      || !apiResourceUrl) {
      return;
    }
    const existing = calculateTerrainJobs.get(key);
    if (existing) {
      existing.priority = Math.min(existing.priority, priority);
      drainTerrainQueue();
      return;
    }
    calculateTerrainJobSequence += 1;
    const job = {
      key,
      tile,
      priority,
      sequence: calculateTerrainJobSequence,
      generation: state.calculateTerrainGeneration,
      source: terrainSource,
      controller: null,
    };
    calculateTerrainJobs.set(key, job);
    state.calculateTerrainPendingTiles.add(key);
    calculateTerrainQueue.push(job);
    syncTerrainSchedulerMetrics();
    drainTerrainQueue();
  }

  function terrainSampleForPoint(point, totalDistanceNm, distanceNm) {
    const key = terrainSampleKey(point);
    const cached = state.calculateTerrainCache.get(key);
    if (Number.isFinite(cached)) {
      return { elevationFt: cached, source: "dem" };
    }
    const tile = terrainTileForPoint(point);
    const tileKey = `${terrainSource.key}:${tile.zoom}/${tile.x}/${tile.y}`;
    const tileData = state.calculateTerrainTileCache.get(tileKey);
    if (tileData) {
      const elevationFt = terrariumSampleFeet(tileData, tile.px, tile.py);
      const normalized = Math.round(clampNumber(elevationFt, -1400, 29000));
      state.calculateTerrainCache.set(key, normalized);
      if (state.calculateTerrainCache.size > 8192) {
        state.calculateTerrainCache.delete(state.calculateTerrainCache.keys().next().value);
      }
      return { elevationFt: normalized, source: "dem" };
    }
    const routeRatio = totalDistanceNm > 0 ? distanceNm / totalDistanceNm : 0;
    const focusDistance = optionalNumber(state.calculateProfileFocusNm);
    const priority = routeRatio <= 0.12
      || routeRatio >= 0.88
      || (Number.isFinite(focusDistance) && Math.abs(distanceNm - focusDistance) <= 80)
      ? 0
      : 1;
    queueTerrainTile(tile, priority);
    return localTerrainForPoint(point, totalDistanceNm, distanceNm);
  }

  function localTerrainForPoint(point, totalDistanceNm, distanceNm) {
    const explicit = explicitTerrainFt(point);
    if (Number.isFinite(explicit)) {
      return { elevationFt: explicit, source: "navdata" };
    }
    return { elevationFt: fallbackTerrainFt(point, totalDistanceNm, distanceNm), source: "estimated" };
  }

  function serializeAltitudeOverrides() {
    if (!(state.calculateAltitudeOverrides instanceof Map) || !state.calculateAltitudeOverrides.size) {
      return "";
    }
    return JSON.stringify(Array.from(state.calculateAltitudeOverrides.entries()));
  }

  function discardProfile() {
    if (!state.calculateProfileData) return;
    state.calculateProfileData = null;
    context.onProfileChange?.();
  }

  function cancelRoute() {
    pendingPackRead = null;
    clearTimeout(renderTimer);
    renderTimer = 0;
    if (state.calculateResizeFrame) window.cancelAnimationFrame(state.calculateResizeFrame);
    state.calculateResizeFrame = null;
    cancelCalculateTerrainGeneration();
    resetWeather();
    state.calculateRouteSignature = "";
    discardProfile();
    summary?.render(null, { aircraft: selectedCalculateAircraft() });
    lastAppliedOverrideSnapshot = "";
    lastTelemetryAlongNm = null;
    lastTelemetryRouteSignature = "";
    routeGeometry = lastProfile = lastConstraints = null;
  }

  function normalizedRoutePoints(payload) {
    if (!Array.isArray(payload?.points)) return [];
    const validPoints = payload.points.filter(point => (
      Math.abs(optionalNumber(point?.lat)) <= 90 && Math.abs(optionalNumber(point?.lon)) <= 540
    ));
    return withDisplayLongitudes(validPoints).map(point => ({
      ...point,
      lat: Number(point.lat),
      lon: Number(point.lon),
      originalLon: Number.isFinite(point.originalLon) ? point.originalLon : Number(point.lon),
    }));
  }

  function buildCalculateRouteSamples() {
    syncTerrainSource();
    if (routeGeometry && routeGeometry.payload === state.currentRoutePayload) {
      const sameSource = routeGeometry.terrainKey === terrainSource.key;
      for (const sample of routeGeometry.samples) {
        if (sameSource && sample.terrainSource === "dem") continue;
        const terrain = terrainSampleForPoint(sample, routeGeometry.totalDistanceNm, sample.distanceNm);
        sample.terrainFt = terrain.elevationFt;
        sample.terrainSource = terrain.source;
      }
      routeGeometry.terrainKey = terrainSource.key;
      return routeGeometry;
    }
    const routePoints = normalizedRoutePoints(state.currentRoutePayload);
    if (routePoints.length < 2) {
      if (state.calculateRouteSignature) cancelRoute();
      return null;
    }
    const signature = calculateRouteSignature(routePoints);
    if (signature !== state.calculateRouteSignature) {
      const previousSignature = state.calculateRouteSignature;
      const currentOverrideSnapshot = serializeAltitudeOverrides();
      const hasFreshExternalOverrides = Boolean(currentOverrideSnapshot)
        && (!previousSignature || currentOverrideSnapshot !== lastAppliedOverrideSnapshot);
      const preserveImported = Boolean(state.calculatePreserveAltitudeOverrides) || hasFreshExternalOverrides;
      if (state.calculatePreserveAltitudeOverrides) {
        state.calculatePreserveAltitudeOverrides = false;
      }
      if (!preserveImported) {
        state.calculateAltitudeOverrides.clear();
        lastAppliedOverrideSnapshot = "";
      } else {
        lastAppliedOverrideSnapshot = currentOverrideSnapshot;
      }
      state.calculateRouteSignature = signature;
      state.calculateProfileFocusNm = null;
      lastTelemetryAlongNm = null;
      lastTelemetryRouteSignature = signature;
    }
    // Workspace restore may establish the public signature before the first
    // render; cancel against the actual previous geometry, not that marker.
    if (signature !== routeGeometry?.signature) {
      cancelCalculateTerrainGeneration();
      resetWeather();
    }
    routeGeometry = sampleRoute(state.currentRoutePayload, routePoints, terrainSampleForPoint);
    if (!routeGeometry) {
      cancelRoute();
      return null;
    }
    routeGeometry.signature = signature;
    routeGeometry.terrainKey = terrainSource.key;
    return routeGeometry;
  }

  function sampleRoute(payload, routePoints, readTerrain) {
    const segments = [];
    const pointDistances = new Array(routePoints.length).fill(null);
    let totalDistanceNm = 0;
    for (let index = 1; index < routePoints.length; index += 1) {
      const start = routePoints[index - 1];
      const end = routePoints[index];
      const distanceNm = greatCircleDistanceNm(start, end);
      if (distanceNm <= 0) {
        continue;
      }
      if (pointDistances[index - 1] === null) {
        pointDistances[index - 1] = totalDistanceNm;
      }
      segments.push({ start, end, startIndex: index - 1, endIndex: index, distanceNm, startDistanceNm: totalDistanceNm });
      totalDistanceNm += distanceNm;
      pointDistances[index] = totalDistanceNm;
    }
    if (!Number.isFinite(totalDistanceNm) || totalDistanceNm <= 0) return null;
    const sampleSpacingNm = totalDistanceNm < 48
      ? Math.max(1, totalDistanceNm / 12)
      : Math.max(CALC_PROFILE_SAMPLE_NM, totalDistanceNm / Math.max(1, CALC_MAX_PROFILE_POINTS - 1));
    const samples = [];
    segments.forEach((segment) => {
      const steps = Math.max(1, Math.ceil(segment.distanceNm / sampleSpacingNm));
      for (let step = 0; step <= steps; step += 1) {
        if (samples.length && step === 0) {
          continue;
        }
        const ratio = step / steps;
        const interpolatedPoint = interpolateRoutePoint(segment.start, segment.end, ratio);
        const point = ratio === 0
          ? { ...segment.start, ...interpolatedPoint }
          : (ratio === 1 ? { ...segment.end, ...interpolatedPoint } : interpolatedPoint);
        const distanceNm = segment.startDistanceNm + segment.distanceNm * ratio;
        const terrain = readTerrain(point, totalDistanceNm, distanceNm);
        samples.push({
          ...point,
          ident: ratio === 0 ? segment.start.ident : ratio === 1 ? segment.end.ident : "",
          sourceIndex: ratio === 0 ? segment.startIndex : ratio === 1 ? segment.endIndex : null,
          legIndex: segment.startIndex,
          distanceNm,
          courseDeg: 0,
          terrainFt: terrain.elevationFt,
          terrainSource: terrain.source,
        });
      }
    });
    samples.forEach((sample, index) => {
      const next = samples[index + 1];
      const previous = samples[index - 1];
      sample.courseDeg = next
        ? (initialBearingDeg(sample, next) || 0)
        : (previous ? (initialBearingDeg(previous, sample) || 0) : 0);
    });
    const legAnnotations = buildCalculateLegAnnotations(payload, routePoints, pointDistances);
    const adjustablePoints = buildCalculateAdjustablePoints(routePoints, pointDistances, legAnnotations);
    return { payload, points: routePoints, samples, totalDistanceNm, pointDistances, legAnnotations, adjustablePoints };
  }

  function buildCalculateLegAnnotations(payload, routePoints, pointDistances) {
    const legs = (Array.isArray(payload.legs) ? payload.legs : [])
      .filter((leg) => ["airway", "direct"].includes(leg?.type));
    const usedRanges = [];
    const findIndexAfter = (ident, afterIndex = 0) => routePoints.findIndex((point, index) => index >= afterIndex && point.ident === ident);
    let searchCursor = 0;
    return legs.map((leg) => {
      let startIndex = findIndexAfter(leg.entry, searchCursor);
      if (startIndex < 0 && searchCursor > 0) {
        startIndex = findIndexAfter(leg.entry, 0);
      }
      const endIndex = startIndex >= 0 ? findIndexAfter(leg.exit, startIndex + 1) : -1;
      if (startIndex < 0 || endIndex < 0 || endIndex <= startIndex) {
        return null;
      }
      searchCursor = endIndex;
      const startNm = Number(pointDistances[startIndex]);
      const endNm = Number(pointDistances[endIndex]);
      if (!Number.isFinite(startNm) || !Number.isFinite(endNm) || endNm <= startNm) {
        return null;
      }
      const duplicate = usedRanges.some((range) => Math.abs(range.startNm - startNm) < 0.1 && Math.abs(range.endNm - endNm) < 0.1);
      if (duplicate) {
        return null;
      }
      const annotation = {
        label: leg.type === "airway" ? leg.name : "DCT",
        entry: leg.entry,
        exit: leg.exit,
        startIndex,
        endIndex,
        startNm,
        endNm,
        midNm: (startNm + endNm) / 2,
        type: leg.type,
      };
      usedRanges.push(annotation);
      return annotation;
    }).filter(Boolean);
  }

  function buildCalculateAdjustablePoints(routePoints, pointDistances, legAnnotations) {
    const byIndex = new Map();
    const preferredLegs = (legAnnotations || []).filter((leg) => leg.type === "airway");
    const sourceLegs = preferredLegs.length ? preferredLegs : (legAnnotations || []);
    sourceLegs.forEach((leg) => {
      [leg.startIndex, leg.endIndex].forEach((index) => {
        if (!routePoints[index] || !Number.isFinite(pointDistances[index])) {
          return;
        }
        const point = routePoints[index];
        byIndex.set(index, {
          ...point,
          sourceIndex: index,
          distanceNm: Number(pointDistances[index]),
          key: `point:${index}`,
        });
      });
    });
    if (!byIndex.size && routePoints[0] && Number.isFinite(pointDistances[0])) {
      byIndex.set(0, { ...routePoints[0], sourceIndex: 0, distanceNm: pointDistances[0], key: "point:0" });
    }
    const lastIndex = routePoints.length - 1;
    if (!byIndex.size && routePoints[lastIndex] && Number.isFinite(pointDistances[lastIndex])) {
      byIndex.set(lastIndex, { ...routePoints[lastIndex], sourceIndex: lastIndex, distanceNm: pointDistances[lastIndex], key: `point:${lastIndex}` });
    }
    return Array.from(byIndex.values()).sort((a, b) => a.distanceNm - b.distanceNm);
  }

  function weatherRequestSignature(route) {
    const source = CALC_WEATHER_SOURCE_KEYS.has(state.calculateWeatherSource)
      ? state.calculateWeatherSource : CALCULATE_DEFAULTS.weatherSource;
    return routeSnapshotKey(route?.signature, source, new Date().toISOString().slice(0, 13));
  }

  function selectWeatherRequestSamples(route) {
    if (!route?.samples?.length) {
      return [];
    }
    const selected = [];
    const slots = Math.min(CALC_WEATHER_MAX_POINTS, Math.max(3, Math.ceil(route.totalDistanceNm / 85)));
    for (let index = 0; index < slots; index += 1) {
      const ratio = index / Math.max(1, slots - 1);
      const distance = ratio * route.totalDistanceNm;
      const nearest = nearestProfileSample(route.samples, distance);
      if (nearest && !selected.some((item) => Math.abs(item.distanceNm - nearest.distanceNm) < 0.5)) {
        selected.push(nearest);
      }
    }
    return selected;
  }

  function normalizeWeatherPayload(payload, requestSamples, source, updatedHeader, cacheState, signature, routeSignature) {
    const payloads = Array.isArray(payload) ? payload : [payload];
    if (payloads.length !== requestSamples.length) throw new Error("weather: incomplete coverage");
    const hour = new Date().toISOString().slice(0, 13);
    const points = payloads.map((item, index) => {
      const hourly = item?.hourly || {};
      const times = Array.isArray(hourly.time) ? hourly.time : [];
      const timeIndex = times.findIndex(time => weatherHour(time) === hour);
      if (timeIndex < 0) throw new Error("weather: current hour unavailable");
      const sourceSample = requestSamples[index];
      const levels = {};
      CALC_WEATHER_LEVELS.forEach((level) => {
        const speed = optionalNumber(hourly[`wind_speed_${level.pressure}hPa`]?.[timeIndex]);
        const direction = optionalNumber(hourly[`wind_direction_${level.pressure}hPa`]?.[timeIndex]);
        const cloudLevel = optionalNumber(hourly[`cloud_cover_${level.pressure}hPa`]?.[timeIndex]);
        const tempC = optionalNumber(hourly[`temperature_${level.pressure}hPa`]?.[timeIndex]);
        if (Number.isFinite(speed) || Number.isFinite(direction) || Number.isFinite(cloudLevel) || Number.isFinite(tempC)) {
          const levelData = {};
          if (Number.isFinite(speed)) {
            levelData.speedKt = speed;
          }
          if (Number.isFinite(direction)) {
            levelData.directionDeg = ((direction % 360) + 360) % 360;
          }
          if (Number.isFinite(cloudLevel)) {
            levelData.cloud = clampNumber(cloudLevel, 0, 100);
          }
          if (Number.isFinite(tempC)) {
            levelData.tempC = clampNumber(tempC, -95, 60);
          }
          levels[level.pressure] = levelData;
        }
      });
      const precipitation = optionalNumber(hourly.precipitation?.[timeIndex]);
      const rain = optionalNumber(hourly.rain?.[timeIndex]);
      const showers = optionalNumber(hourly.showers?.[timeIndex]);
      const cape = optionalNumber(hourly.cape?.[timeIndex]);
      const pressureMsl = optionalNumber(hourly.pressure_msl?.[timeIndex]);
      const cloudRaw = optionalNumber(hourly.cloud_cover?.[timeIndex]);
      const cloudLowRaw = optionalNumber(hourly.cloud_cover_low?.[timeIndex]);
      const cloudMidRaw = optionalNumber(hourly.cloud_cover_mid?.[timeIndex]);
      const cloudHighRaw = optionalNumber(hourly.cloud_cover_high?.[timeIndex]);
      const cloud = Number.isFinite(cloudRaw) ? clampNumber(cloudRaw, 0, 100) : NaN;
      const rainRate = Number.isFinite(precipitation) ? precipitation : rain;
      return {
        distanceNm: Number(sourceSample.distanceNm) || 0,
        lat: Number.isFinite(optionalNumber(item?.latitude)) ? Number(item.latitude) : sourceSample.lat,
        lon: Number.isFinite(optionalNumber(item?.longitude)) ? Number(item.longitude) : sourceSample.originalLon ?? sourceSample.lon,
        elevationFt: Number.isFinite(optionalNumber(item?.elevation)) ? Number(item.elevation) * 3.280839895 : NaN,
        weatherTime: times[timeIndex] || "",
        cloud,
        cloudLow: Number.isFinite(cloudLowRaw) ? clampNumber(cloudLowRaw, 0, 100) : clampNumber(cloud * 0.46, 0, 100),
        cloudMid: Number.isFinite(cloudMidRaw) ? clampNumber(cloudMidRaw, 0, 100) : clampNumber(cloud * 0.36, 0, 100),
        cloudHigh: Number.isFinite(cloudHighRaw) ? clampNumber(cloudHighRaw, 0, 100) : clampNumber(cloud * 0.28, 0, 100),
        rainMmH: Number.isFinite(rainRate) ? clampNumber(rainRate, 0, 80) : NaN,
        convectiveRainMmH: clampNumber(Number.isFinite(showers) ? showers : 0, 0, 80),
        cape: Number.isFinite(cape) ? cape : 0,
        qnhHpa: Number.isFinite(pressureMsl) ? pressureMsl : NaN,
        levels,
      };
    });
    return {
      source,
      routeSignature,
      samplingVersion: CALC_WEATHER_SAMPLING_VERSION,
      sampleCount: requestSamples.length,
      model: CALC_WEATHER_MODELS[source] || CALC_WEATHER_MODELS[CALCULATE_DEFAULTS.weatherSource],
      updatedAt: updatedHeader || "",
      cacheState: cacheState || "MISS",
      signature,
      weatherTime: points.find((point) => point.weatherTime)?.weatherTime || "",
      points,
    };
  }

  async function requestCalculateOnlineWeather(route, signature, controller) {
    const source = CALC_WEATHER_SOURCE_KEYS.has(state.calculateWeatherSource)
      ? state.calculateWeatherSource
      : CALCULATE_DEFAULTS.weatherSource;
    const requestSamples = selectWeatherRequestSamples(route);
    if (!requestSamples.length) {
      return;
    }
    const hourly = [
      ...CALC_WEATHER_LEVELS.flatMap((level) => [
        `wind_speed_${level.pressure}hPa`,
        `wind_direction_${level.pressure}hPa`,
        `cloud_cover_${level.pressure}hPa`,
        `temperature_${level.pressure}hPa`,
      ]),
      "cloud_cover",
      "cloud_cover_low",
      "cloud_cover_mid",
      "cloud_cover_high",
      "precipitation",
      "rain",
      "showers",
      "cape",
      "surface_pressure",
      "pressure_msl",
    ].join(",");
    const params = new URLSearchParams({
      latitude: requestSamples.map((sample) => Number(sample.lat).toFixed(4)).join(","),
      longitude: requestSamples.map((sample) => Number(sample.originalLon ?? sample.lon).toFixed(4)).join(","),
      hourly,
      forecast_days: "1",
      timezone: "UTC",
      wind_speed_unit: "kn",
      precipitation_unit: "mm",
      models: CALC_WEATHER_MODELS[source] || CALC_WEATHER_MODELS[CALCULATE_DEFAULTS.weatherSource],
    });
    const isCurrent = () => state.calculateOnlineWeatherController === controller
      && state.calculateOnlineWeatherSignature === signature
      && state.currentRoutePayload === route.payload && signature === weatherRequestSignature(route);
    try {
      const response = await fetch(apiResourceUrl(`/api/weather/open-meteo?${params.toString()}`), {
        signal: controller.signal,
      });
      const updatedHeader = response.headers.get("X-Weather-Updated") || response.headers.get("Date") || "";
      const cacheState = response.headers.get("X-Weather-Cache") || "MISS";
      if (!response.ok) {
        throw new Error(`weather ${response.status}`);
      }
      const payload = await response.json();
      if (!isCurrent()) return;
      const normalized = normalizeWeatherPayload(
        payload, requestSamples, source, updatedHeader, cacheState, signature, route.signature,
      );
      if (!matchesWeatherIdentity(normalized, signature)) throw new Error("weather: missing samples");
      state.calculateOnlineWeather = normalized;
      state.calculateOnlineWeatherError = "";
    } catch (error) {
      if (error?.name === "AbortError" || !isCurrent()) return;
      state.calculateOnlineWeather = loadWeatherSnapshot(signature);
      state.calculateOnlineWeatherError = error?.message || "weather request failed";
      weatherRetryAfter = Date.now() + 30000;
    } finally {
      if (state.calculateOnlineWeatherController === controller) {
        state.calculateOnlineWeatherPending = false;
        state.calculateOnlineWeatherController = null;
        scheduleCalculateRender(40);
      }
    }
  }

  function resetWeather() {
    window.clearTimeout(weatherHourTimer);
    weatherHourTimer = 0;
    weatherRetryAfter = 0;
    weatherRecoveryAttempted = false;
    state.calculateOnlineWeatherController?.abort();
    state.calculateOnlineWeatherController = null;
    state.calculateOnlineWeatherPending = false;
    state.calculateOnlineWeatherError = "";
    state.calculateOnlineWeatherSignature = "";
    state.calculateOnlineWeather = null;
  }

  function ensureCalculateOnlineWeather(route) {
    const signature = weatherRequestSignature(route);
    if (state.calculateOnlineWeatherSignature !== signature) {
      resetWeather();
      state.calculateOnlineWeatherSignature = signature;
      // A stationary profile also expires at the next UTC forecast hour.
      weatherHourTimer = window.setTimeout(() => scheduleCalculateRender(), 3600000 - Date.now() % 3600000 + 50);
    }
    if (state.calculateOnlineWeather?.signature !== signature) state.calculateOnlineWeather = null;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      weatherRecoveryAttempted = false;
      if (state.calculateOnlineWeatherError === "offline") return;
      state.calculateOnlineWeatherController?.abort();
      state.calculateOnlineWeatherController = null;
      state.calculateOnlineWeatherPending = false;
      state.calculateOnlineWeather = loadWeatherSnapshot(signature);
      state.calculateOnlineWeatherError = "offline";
      weatherRetryAfter = 0;
      return;
    }
    if (state.calculateOnlineWeatherPending || Date.now() < weatherRetryAfter) return;
    if (state.calculateOnlineWeather && !state.calculateOnlineWeather.isOfflineSnapshot) return;
    if (state.calculateOnlineWeatherError === "offline") weatherRecoveryAttempted = true;
    const controller = new AbortController();
    state.calculateOnlineWeatherController = controller;
    state.calculateOnlineWeatherPending = true;
    state.calculateOnlineWeatherError = "";
    requestCalculateOnlineWeather(route, signature, controller);
  }

  function onlineWeatherPointForDistance(distanceNm, weather) {
    const points = weather?.points || [];
    if (!points.length) {
      return null;
    }
    const targetDistance = Number(distanceNm) || 0;
    if (targetDistance <= points[0].distanceNm || points.length === 1) {
      return points[0];
    }
    const lastPoint = points.at(-1);
    if (targetDistance >= lastPoint.distanceNm) {
      return lastPoint;
    }
    let rightIndex = points.findIndex((point) => point.distanceNm >= targetDistance);
    if (rightIndex <= 0) {
      rightIndex = 1;
    }
    const left = points[rightIndex - 1];
    const right = points[rightIndex];
    const ratio = clampNumber((targetDistance - left.distanceNm) / Math.max(0.001, right.distanceNm - left.distanceNm), 0, 1);
    const levels = {};
    CALC_WEATHER_LEVELS.forEach((level) => {
      const interpolated = interpolateWeatherLevel(left.levels?.[level.pressure], right.levels?.[level.pressure], ratio);
      if (interpolated) {
        levels[level.pressure] = interpolated;
      }
    });
    return {
      ...left,
      distanceNm: targetDistance,
      lat: interpolateNumber(left.lat, right.lat, ratio),
      lon: interpolateNumber(left.lon, right.lon, ratio),
      elevationFt: interpolateNumber(left.elevationFt, right.elevationFt, ratio),
      cloud: interpolateNumber(left.cloud, right.cloud, ratio),
      cloudLow: clampNumber(interpolateNumber(left.cloudLow, right.cloudLow, ratio) || 0, 0, 100),
      cloudMid: clampNumber(interpolateNumber(left.cloudMid, right.cloudMid, ratio) || 0, 0, 100),
      cloudHigh: clampNumber(interpolateNumber(left.cloudHigh, right.cloudHigh, ratio) || 0, 0, 100),
      rainMmH: interpolateNumber(left.rainMmH, right.rainMmH, ratio),
      convectiveRainMmH: clampNumber(interpolateNumber(left.convectiveRainMmH, right.convectiveRainMmH, ratio) || 0, 0, 80),
      cape: clampNumber(interpolateNumber(left.cape, right.cape, ratio) || 0, 0, 8000),
      qnhHpa: interpolateNumber(left.qnhHpa, right.qnhHpa, ratio),
      weatherTime: ratio < 0.5 ? left.weatherTime : right.weatherTime,
      levels,
    };
  }

  function onlineWindAt(sample, altitudeFt, weather) {
    const point = onlineWeatherPointForDistance(sample.distanceNm, weather);
    if (!point) {
      return null;
    }
    const windLevels = CALC_WEATHER_LEVELS
      .map((item) => ({ level: item, wind: point.levels[item.pressure] }))
      .filter((item) => Number.isFinite(item.wind?.speedKt) && Number.isFinite(item.wind?.directionDeg));
    if (!windLevels.length) {
      return null;
    }
    const { level, wind } = windLevels.reduce((best, item) => (
      Math.abs(item.level.altitudeFt - altitudeFt) < Math.abs(best.level.altitudeFt - altitudeFt) ? item : best
    ), windLevels[0]);
    const tempLevels = CALC_WEATHER_LEVELS
      .map((item) => ({ altitudeFt: item.altitudeFt, tempC: optionalNumber(point.levels[item.pressure]?.tempC) }))
      .filter((item) => Number.isFinite(item.tempC))
      .sort((a, b) => a.altitudeFt - b.altitudeFt);
    let oatC = NaN;
    if (tempLevels.length === 1) {
      oatC = tempLevels[0].tempC;
    } else if (tempLevels.length > 1) {
      if (altitudeFt <= tempLevels[0].altitudeFt) {
        oatC = tempLevels[0].tempC;
      } else if (altitudeFt >= tempLevels.at(-1).altitudeFt) {
        oatC = tempLevels.at(-1).tempC;
      } else {
        const upperIdx = tempLevels.findIndex((item) => item.altitudeFt >= altitudeFt);
        const lower = tempLevels[Math.max(0, upperIdx - 1)];
        const upper = tempLevels[Math.max(0, upperIdx)];
        const ratio = clampNumber((altitudeFt - lower.altitudeFt) / Math.max(1, upper.altitudeFt - lower.altitudeFt), 0, 1);
        oatC = lower.tempC + (upper.tempC - lower.tempC) * ratio;
      }
    }
    const components = windComponentsForCourse(wind.speedKt, wind.directionDeg, sample.courseDeg);
    return {
      ...components,
      oatC,
      cloud: Number.isFinite(wind.cloud) ? wind.cloud : optionalNumber(point.cloud),
      cloudLow: point.cloudLow,
      cloudMid: point.cloudMid,
      cloudHigh: point.cloudHigh,
      cloudLevels: point.levels,
      rainMmH: optionalNumber(point.rainMmH),
      convectiveRainMmH: point.convectiveRainMmH,
      cape: point.cape,
      qnhHpa: point.qnhHpa,
      weatherTime: point.weatherTime,
      levelPressure: level.pressure,
    };
  }

  function speedOfSoundKtAtAltitude(altitudeFt, oatC = NaN) {
    const altitude = clampNumber(Number(altitudeFt) || 0, 0, 60000);
    const temperatureC = Number.isFinite(oatC)
      ? clampNumber(oatC, -95, 60)
      : isaStandardTempCAtAltitude(altitude);
    return 38.967854 * Math.sqrt(Math.max(150, temperatureC + 273.15));
  }

  function calculateAtmosphereAt(sample, altitudeFt, sourceKey, weather) {
    const isaTempC = isaStandardTempCAtAltitude(altitudeFt);
    if (sourceKey === "still-air") {
      return { oatC: isaTempC, tailwindKt: 0, isaDeviationC: 0 };
    }
    const online = onlineWindAt(sample, altitudeFt, weather);
    if (online) {
      const hasMeasuredTemp = Number.isFinite(online.oatC);
      const isaDeviationC = hasMeasuredTemp
        ? clampNumber(online.oatC - isaTempC, -40, 40)
        : clampNumber(Math.sin(((Number(sample.lat) || 0) * 0.4 + altitudeFt / 9000) * Math.PI / 12) * 4, -12, 12);
      const oatC = hasMeasuredTemp ? online.oatC : (isaTempC + isaDeviationC);
      return {
        ...online,
        oatC,
        isaDeviationC,
        temperatureMeasured: hasMeasuredTemp,
      };
    }
    const sourceShift = { ecmwf: 0.58, gfs: 1.14 }[sourceKey] || 0.58;
    const lat = Number(sample.lat) || 0;
    const lon = Number.isFinite(sample.originalLon) ? Number(sample.originalLon) : Number(sample.lon) || 0;
    const flightLevel = Math.max(0, altitudeFt / 100);
    const wave = Math.sin((sample.distanceNm * 0.035 + lat * 0.18 + sourceShift) * Math.PI);
    const cross = Math.cos((lon * 0.12 - flightLevel * 0.025 + sourceShift * 1.8) * Math.PI);
    const windSpeedKt = clampNumber(18 + flightLevel * 0.12 + wave * 22 + cross * 11, 0, 145);
    const windDirectionDeg = (sample.courseDeg + 210 + wave * 54 + sourceShift * 38 + lon * 0.08 + 720) % 360;
    const wind = windComponentsForCourse(windSpeedKt, windDirectionDeg, sample.courseDeg);
    const cloud = clampNumber(42 + wave * 34 + Math.sin((lat + lon + sourceShift * 44) * Math.PI / 42) * 18, 0, 100);
    const rainMmH = cloud > 60 ? clampNumber(((cloud - 58) / 42) * (1 + Math.max(0, cross)) * 5.2, 0, 12) : 0;
    const convectiveRainMmH = rainMmH > 0 ? clampNumber(rainMmH * Math.max(0, cross), 0, 12) : 0;
    const isaDeviationC = clampNumber(Math.sin((lat * 0.35 + lon * 0.12 + sourceShift * 40) * Math.PI / 90) * 8 + wave * 3, -18, 18);
    const oatC = isaTempC + isaDeviationC;
    const cloudLow = clampNumber(cloud * (rainMmH > 0 ? 0.72 : 0.34) + Math.max(0, cross) * 12, 0, 100);
    const cloudMid = clampNumber(cloud * 0.54 + Math.max(0, wave) * 18, 0, 100);
    const cloudHigh = clampNumber(cloud * 0.42 + Math.max(0, -cross) * 16, 0, 100);
    return { ...wind, oatC, temperatureMeasured: false, cloud, cloudLow, cloudMid, cloudHigh, rainMmH, convectiveRainMmH, isaDeviationC };
  }

  function calculateClimbRateFpm(aircraft, altitudeFt, weightKg) {
    const altitudeFactor = clampNumber(1.08 - (Number(altitudeFt) || 0) / Math.max(52000, aircraft.ceilingFt * 1.35), 0.44, 1.08);
    const weightRatio = clampNumber((weightKg - aircraft.oewKg) / Math.max(1, aircraft.mtowKg - aircraft.oewKg), 0, 1.2);
    const weightFactor = clampNumber(1.08 - weightRatio * 0.34, 0.62, 1.08);
    return clampNumber((aircraft.climbRateFpm || 2000) * altitudeFactor * weightFactor, 450, 3600);
  }

  function altitudeEnvelope(totalDistanceNm, aircraft, cruise, takeoffWeight, mach, descentRate) {
    const avgClimbRate = calculateClimbRateFpm(aircraft, cruise * 0.52, takeoffWeight);
    const climbSpeed = clampNumber(speedOfSoundKtAtAltitude(cruise * 0.45) * Math.min(mach, aircraft.econMach), 230, 340);
    const descentSpeed = clampNumber(speedOfSoundKtAtAltitude(cruise * 0.55) * Math.min(mach, 0.80), 240, 340);
    const rawClimbNm = (cruise / Math.max(450, avgClimbRate)) * (climbSpeed / 60);
    const rawDescentNm = (cruise / descentRate) * (descentSpeed / 60);
    let climbDistanceNm;
    let descentDistanceNm;
    let effectiveCruiseFt = cruise;
    if (totalDistanceNm > 0 && (rawClimbNm + rawDescentNm > totalDistanceNm * 0.85 || totalDistanceNm < 46)) {
      const availableVerticalNm = Math.max(0.5, totalDistanceNm * 0.85);
      const sumRaw = Math.max(0.001, rawClimbNm + rawDescentNm);
      climbDistanceNm = availableVerticalNm * (rawClimbNm / sumRaw);
      descentDistanceNm = availableVerticalNm * (rawDescentNm / sumRaw);
      const maxClimbAlt = (climbDistanceNm / Math.max(0.001, climbSpeed / 60)) * Math.max(450, avgClimbRate);
      const maxDescentAlt = (descentDistanceNm / Math.max(0.001, descentSpeed / 60)) * descentRate;
      effectiveCruiseFt = clampNumber(
        Math.min(cruise, maxClimbAlt, maxDescentAlt),
        Math.min(cruise, 3000),
        cruise,
      );
    } else {
      climbDistanceNm = clampNumber(rawClimbNm, 24, Math.max(34, totalDistanceNm * 0.35));
      descentDistanceNm = clampNumber(rawDescentNm, 22, Math.max(28, totalDistanceNm * 0.38));
      if (climbDistanceNm + descentDistanceNm > totalDistanceNm * 0.88) {
        const scale = (totalDistanceNm * 0.88) / Math.max(0.001, climbDistanceNm + descentDistanceNm);
        climbDistanceNm *= scale;
        descentDistanceNm *= scale;
      }
    }
    const todNm = Math.max(climbDistanceNm, totalDistanceNm - descentDistanceNm);
    return (distanceNm, terrainFt) => {
      let altitudeFt = effectiveCruiseFt;
      let phase = "cruise";
      if (distanceNm < climbDistanceNm) {
        altitudeFt = effectiveCruiseFt * (distanceNm / Math.max(0.5, climbDistanceNm));
        phase = "climb";
      } else if (distanceNm > todNm) {
        altitudeFt = effectiveCruiseFt * ((totalDistanceNm - distanceNm) / Math.max(0.5, totalDistanceNm - todNm));
        phase = "descent";
      }
      altitudeFt = Math.max(terrainFt + 1500, altitudeFt);
      return { altitudeFt: clampNumber(altitudeFt, 0, 60000), phase, todNm, climbDistanceNm, descentDistanceNm };
    };
  }

  function buildCalculateProcedureConstraints(samples) {
    const constraints = [];
    Object.entries(state.selectedProcedures).forEach(([type, selected]) => {
      if (!selected) {
        return;
      }
      const payload = state.selectedProcedurePayloads[type] || state.procedureCache.get(procedureCacheKey(type, selected.airport, selected.procedure, selected.transition));
      let inMissedApproach = false;
      (payload?.items || []).forEach((item) => {
        const ident = String(item.waypoint_identifier || "").trim().toUpperCase();
        const isRunway = /^RW\d{2}[LRC]?$/.test(ident);
        if (type === "approach" && (inMissedApproach || item.is_missed || item.phase === "missed")) {
          return;
        }
        if (type === "approach" && isRunway) {
          inMissedApproach = true;
        }
        const lat = optionalNumber(item.waypoint_latitude);
        const lon = optionalNumber(item.waypoint_longitude);
        const altitude1 = item.altitude1 === null || item.altitude1 === "" || item.altitude1 === undefined ? null : Number(item.altitude1);
        const altitude2 = item.altitude2 === null || item.altitude2 === "" || item.altitude2 === undefined ? null : Number(item.altitude2);
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || (!Number.isFinite(altitude1) && !Number.isFinite(altitude2))) {
          return;
        }
        let best = null;
        let bestDistance = Infinity;
        samples.forEach((sample) => {
          const distance = greatCircleDistanceNm(sample, { lat, lon });
          if (distance < bestDistance) {
            bestDistance = distance;
            best = sample;
          }
        });
        if (!best || bestDistance > 30) {
          return;
        }
        const descriptor = String(item.altitude_description || "").trim();
        let kind = "exact";
        let minFt = null;
        let maxFt = null;
        if (descriptor === "+") {
          kind = "above";
          minFt = Number.isFinite(altitude1) ? altitude1 : altitude2;
        } else if (descriptor === "-") {
          kind = "below";
          maxFt = Number.isFinite(altitude1) ? altitude1 : altitude2;
        } else if (descriptor === "B" && Number.isFinite(altitude1) && Number.isFinite(altitude2)) {
          kind = "between";
          minFt = Math.min(altitude1, altitude2);
          maxFt = Math.max(altitude1, altitude2);
        } else {
          const exactFt = Number.isFinite(altitude1) ? altitude1 : altitude2;
          minFt = exactFt;
          maxFt = exactFt;
        }
        if (!Number.isFinite(minFt) && !Number.isFinite(maxFt)) {
          return;
        }
        constraints.push({
          type,
          ident: item.waypoint_identifier || "",
          label: formatAltitudeRestriction(item),
          distanceNm: best.distanceNm,
          kind,
          minFt,
          maxFt,
        });
      });
    });
    const deduplicated = new Map();
    constraints
      .sort((left, right) => left.distanceNm - right.distanceNm)
      .forEach((constraint) => {
        const key = [
          constraint.type,
          constraint.kind,
          Math.round((constraint.minFt || 0) / 50),
          Math.round((constraint.maxFt || 0) / 50),
          Math.round(constraint.distanceNm / 2),
        ].join(":");
        if (!deduplicated.has(key)) {
          deduplicated.set(key, { ...constraint, mergedCount: 1 });
        } else {
          deduplicated.get(key).mergedCount += 1;
        }
      });
    return Array.from(deduplicated.values());
  }

  function estimateAircraft(calc, aircraft) {
    const manufacturer = aircraft?.manufacturer || calc?.manufacturer;
    const code = String(aircraft?.code || aircraft?.icao || calc?.aircraft || calc?.aircraft_icao || "").trim().toUpperCase();
    if (!manufacturer && !code) return selectedCalculateAircraft();
    if (manufacturer) {
      const key = manufacturerIdentity({ manufacturer }).manufacturerKey;
      const list = CALC_AIRCRAFT_CATALOG[manufacturer]?.aircraft || CALC_AIRCRAFT_CATALOG[key]?.aircraft;
      return list?.find(item => item.code === (code || state.calculateAircraft));
    }
    // An ICAO-only import may be ambiguous across custom fleets. Do not
    // silently price an unknown model as the first aircraft in the catalog.
    const matches = Object.values(CALC_AIRCRAFT_CATALOG).flatMap(group => (
      group.aircraft.filter(item => item.code === code)
    ));
    return matches.length === 1 ? matches[0] : null;
  }

  function estimateOverrides(calc, points) {
    const raw = calc?.altitudeOverrides ?? calc?.stepOverrides;
    if (raw == null) {
      // Leg keys are positional and must not migrate to an unrelated plan.
      return calculateRouteSignature(points) === state.calculateRouteSignature
        ? new Map(state.calculateAltitudeOverrides) : new Map();
    }
    const entries = Array.isArray(raw) || raw instanceof Map ? raw : Object.entries(raw);
    const overrides = new Map();
    for (const entry of entries) {
      if (!Array.isArray(entry)) continue;
      const key = String(entry[0] ?? "").trim();
      const feet = optionalNumber(entry[1]);
      if (key && feet > 0) overrides.set(key, feet);
    }
    return overrides;
  }

  // Synchronous plan-to-plan comparison: identical still air and ISA on
  // both sides. Do not read live airport slots, procedures, DEM or weather.
  function estimatePlan(payload, { alternateAirport = null, calc, aircraft } = {}) {
    const points = normalizedRoutePoints(payload);
    if (points.length < 2 || points.length !== payload.points.length) return null;
    const model = estimateAircraft(calc, aircraft);
    if (!model) return null;
    const route = sampleRoute(payload, points, localTerrainForPoint);
    if (!route) return null;

    const setting = (key, current, fallback) => {
      const value = optionalNumber(calc?.[key]);
      if (Number.isFinite(value)) return value;
      return Number.isFinite(current) ? current : fallback;
    };
    const zfw = optionalNumber(calc?.zfwKg);
    const fuel = optionalNumber(calc?.fuelKg);
    const profile = integrateProfile({
      route,
      aircraft: model,
      constraints: [],
      altitudeOverrides: estimateOverrides(calc, points),
      arrival: points.at(-1),
      alternate: alternateAirportInfo(alternateAirport),
      costIndex: clampNumber(Math.round(setting("costIndex", state.calculateCostIndex, CALC_DEFAULT_COST_INDEX)), 0, 99),
      cruiseAltitudeFt: clampNumber(setting("cruiseAltitudeFt", state.calculateCruiseAltitudeFt, 30000), 10000, cruiseAltitudeMaxFt(model)),
      cruiseMach: clampNumber(setting("cruiseMach", state.calculateCruiseMach, model.econMach), 0.5, model.maxMach),
      descentRateFpm: clampNumber(setting("descentRateFpm", state.calculateDescentRateFpm, 1500), 300, 4000),
      ...profileWeights(model, zfw > 0 ? zfw : state.calculateZfwKg, fuel >= 0 ? fuel : state.calculateFuelKg),
      weatherSource: "still-air",
    });
    const minutes = profile.totalTimeMinutes;
    const fuelKg = computePlannedFuelBreakdown(profile).requiredBlockFuel;
    return Number.isFinite(minutes) && Number.isFinite(fuelKg) ? { minutes, fuelKg } : null;
  }

  function buildCalculateProfile() {
    const route = buildCalculateRouteSamples();
    if (!route) {
      return null;
    }
    ensureCalculateOnlineWeather(route);
    const aircraft = selectedCalculateAircraft();
    normalizeCalculateWeights();
    const costIndex = currentCostIndex();
    const alternate = resolveAlternateAirportInfo();
    const planDirty = Boolean(state.planDirty);
    const arrival = planDirty ? route.points.at(-1) : state.arrivalAirport || state.airports?.arrival
      || state.airportPayloads?.arrival?.airport || route.points.at(-1);
    const options = JSON.stringify([state.calculateManufacturer, state.calculateAircraft, state.calculateZfwKg,
      state.calculateFuelKg, state.calculateCruiseMach, state.calculateCruiseAltitudeFt, state.calculateDescentRateFpm,
      costIndex, alternate, planDirty, state.calculateWeatherSource, [...state.calculateAltitudeOverrides], terrainRevision, currentLanguage()]);
    const selected = planDirty ? [] : ["sid", "star", "approach"].map(type => state.selectedProcedurePayloads[type]);
    const sameProcedures = lastConstraints?.route === route && lastConstraints.language === currentLanguage()
      && lastConstraints.planDirty === planDirty
      && selected.every((value, index) => value === lastConstraints.selected[index]);
    if (sameProcedures && lastProfile?.options === options && lastProfile.weather === state.calculateOnlineWeather
        && lastProfile.profile.arrival === arrival) {
      return lastProfile.profile;
    }
    const constraints = sameProcedures ? lastConstraints.constraints
      : planDirty ? [] : buildCalculateProcedureConstraints(route.samples);
    lastConstraints = { route, language: currentLanguage(), selected, constraints, planDirty };
    const profile = integrateProfile({
      route, constraints, aircraft, costIndex, alternate, arrival, planDirty,
      altitudeOverrides: new Map(state.calculateAltitudeOverrides),
      cruiseAltitudeFt: state.calculateCruiseAltitudeFt,
      cruiseMach: state.calculateCruiseMach || aircraft.econMach,
      descentRateFpm: effectiveDescentRateFpm(),
      zfwKg: state.calculateZfwKg,
      blockFuelKg: state.calculateFuelKg,
      weatherMeta: state.calculateOnlineWeather,
      weatherSource: state.calculateWeatherSource,
    });
    lastAppliedOverrideSnapshot = serializeAltitudeOverrides();
    lastProfile = { options, weather: state.calculateOnlineWeather, profile };
    return profile;
  }

  // The active plan, minimum-fuel solver and what-if column all use this same
  // integration. A trial cannot start a fetch, publish a profile or edit inputs.
  function integrateProfile({
    route, constraints, aircraft, costIndex, altitudeOverrides, cruiseAltitudeFt, cruiseMach,
    descentRateFpm, zfwKg, blockFuelKg, weatherMeta, weatherSource, alternate, arrival, planDirty,
  }) {
    const takeoffWeightKg = zfwKg + Math.max(0, blockFuelKg - aircraft.taxiKg);
    const ciFuelFactor = costIndexFuelFactor(costIndex);
    const altitudeAt = altitudeEnvelope(
      route.totalDistanceNm, aircraft, cruiseAltitudeFt, takeoffWeightKg, cruiseMach, descentRateFpm,
    );
    let legIndex = 0;
    const orderedLegs = route.legAnnotations.every((leg, index, legs) => !index || leg.startNm >= legs[index - 1].startNm);
    const baseEntries = route.samples.map((sample) => {
      const base = altitudeAt(sample.distanceNm, sample.terrainFt);
      while (legIndex < route.legAnnotations.length && sample.distanceNm > route.legAnnotations[legIndex].endNm + 0.1) legIndex++;
      const leg = route.legAnnotations[legIndex];
      const profileLeg = orderedLegs
        ? (leg && sample.distanceNm >= leg.startNm - 0.1 ? leg : null)
        : route.legAnnotations.find((item) => sample.distanceNm >= item.startNm - 0.1 && sample.distanceNm <= item.endNm + 0.1);
      const profileLegKey = profileLeg ? `leg:${profileLeg.startIndex}:${profileLeg.endIndex}` : `leg:${sample.legIndex}`;
      return { sample, base, profileLegKey };
    });

    const cruiseEligibleLegKeys = new Set();
    for (const entry of baseEntries) {
      if (entry.base.phase === "cruise") {
        cruiseEligibleLegKeys.add(entry.profileLegKey);
      }
    }

    const hasActiveStepOverride = altitudeOverrides.size > 0
      && baseEntries.some((entry) => (
        cruiseEligibleLegKeys.has(entry.profileLegKey)
        && Number.isFinite(altitudeOverrides.get(entry.profileLegKey))
      ));

    const sampleCount = baseEntries.length;
    const resolvedAltitudes = new Array(sampleCount);
    const resolvedPhases = new Array(sampleCount);
    const sampleHasStepOverride = new Array(sampleCount).fill(false);
    let profileTocNm = baseEntries[0]?.base.climbDistanceNm || 0;
    let profileTodNm = baseEntries[0]?.base.todNm || 0;

    if (!hasActiveStepOverride) {
      for (let i = 0; i < sampleCount; i += 1) {
        resolvedAltitudes[i] = baseEntries[i].base.altitudeFt;
        resolvedPhases[i] = baseEntries[i].base.phase;
      }
    } else {
      const ceilingMaxFt = Math.min(60000, aircraft.ceilingFt || 41000);
      const climbSlopeAtAlt = (altFt) => {
        const rateFpm = calculateClimbRateFpm(aircraft, altFt, takeoffWeightKg);
        const climbMach = Math.min(cruiseMach, aircraft.econMach);
        const speedKt = clampNumber(speedOfSoundKtAtAltitude(altFt) * climbMach, 220, 450);
        return Math.max(85, (rateFpm * 60) / speedKt);
      };
      const descentSlopeAtAlt = (altFt) => {
        const descentMach = Math.min(cruiseMach, 0.80);
        const speedKt = clampNumber(speedOfSoundKtAtAltitude(altFt) * descentMach, 220, 380);
        return Math.max(120, (descentRateFpm * 60) / speedKt);
      };

      const targets = new Array(sampleCount);
      for (let i = 0; i < sampleCount; i += 1) {
        const { sample, base, profileLegKey } = baseEntries[i];
        const minTerrainFt = sample.terrainFt + 1500;
        const rawOverride = cruiseEligibleLegKeys.has(profileLegKey)
          ? altitudeOverrides.get(profileLegKey)
          : NaN;

        let procMinFt = -Infinity;
        let procMaxFt = Infinity;
        for (const constraint of constraints) {
          if (Math.abs(constraint.distanceNm - sample.distanceNm) <= 4) {
            if (Number.isFinite(constraint.minFt)) procMinFt = Math.max(procMinFt, constraint.minFt);
            if (Number.isFinite(constraint.maxFt)) procMaxFt = Math.min(procMaxFt, constraint.maxFt);
          }
        }

        if (i === 0 || i === sampleCount - 1) {
          targets[i] = base.altitudeFt;
        } else if (Number.isFinite(rawOverride)) {
          let desired = clampNumber(rawOverride, minTerrainFt, ceilingMaxFt);
          if (Number.isFinite(procMaxFt)) {
            desired = Math.min(desired, Math.max(minTerrainFt, procMaxFt));
          }
          if (Number.isFinite(procMinFt)) {
            desired = Math.max(desired, Math.min(ceilingMaxFt, procMinFt));
          }
          targets[i] = desired;
        } else {
          targets[i] = base.altitudeFt;
        }
      }

      // Forward climb-envelope pass: enforce realistic climb gradients from origin and step climbs
      resolvedAltitudes[0] = targets[0];
      for (let i = 1; i < sampleCount; i += 1) {
        const segNm = Math.max(0, baseEntries[i].sample.distanceNm - baseEntries[i - 1].sample.distanceNm);
        const maxReachable = resolvedAltitudes[i - 1] + climbSlopeAtAlt(resolvedAltitudes[i - 1]) * segNm;
        resolvedAltitudes[i] = Math.min(targets[i], maxReachable);
      }

      // Backward descent-envelope pass: enforce realistic descent gradients into destination and step descents
      resolvedAltitudes[sampleCount - 1] = Math.min(resolvedAltitudes[sampleCount - 1], targets[sampleCount - 1]);
      for (let i = sampleCount - 2; i >= 0; i -= 1) {
        const segNm = Math.max(0, baseEntries[i + 1].sample.distanceNm - baseEntries[i].sample.distanceNm);
        const maxDescendable = resolvedAltitudes[i + 1] + descentSlopeAtAlt(resolvedAltitudes[i + 1]) * segNm;
        resolvedAltitudes[i] = Math.min(resolvedAltitudes[i], maxDescendable);
      }

      // Enforce terrain clearance and ceiling bounds across every sample
      for (let i = 0; i < sampleCount; i += 1) {
        const minTerrainFt = baseEntries[i].sample.terrainFt + 1500;
        resolvedAltitudes[i] = clampNumber(Math.max(minTerrainFt, resolvedAltitudes[i]), 0, 60000);
      }

      // Classify phases directly from the smoothed vertical envelope
      for (let i = 0; i < sampleCount; i += 1) {
        if (sampleCount === 1) {
          resolvedPhases[i] = baseEntries[i].base.phase;
          continue;
        }
        if (i === 0) {
          resolvedPhases[i] = resolvedAltitudes[1] > resolvedAltitudes[0] + 15
            ? "climb"
            : (resolvedAltitudes[1] < resolvedAltitudes[0] - 15 ? "descent" : "cruise");
          continue;
        }
        if (i === sampleCount - 1) {
          resolvedPhases[i] = resolvedAltitudes[sampleCount - 1] < resolvedAltitudes[sampleCount - 2] - 15
            ? "descent"
            : (resolvedAltitudes[sampleCount - 1] > resolvedAltitudes[sampleCount - 2] + 15 ? "climb" : "cruise");
          continue;
        }
        const prevDist = Math.max(0.1, baseEntries[i].sample.distanceNm - baseEntries[i - 1].sample.distanceNm);
        const nextDist = Math.max(0.1, baseEntries[i + 1].sample.distanceNm - baseEntries[i].sample.distanceNm);
        const prevSlope = (resolvedAltitudes[i] - resolvedAltitudes[i - 1]) / prevDist;
        const nextSlope = (resolvedAltitudes[i + 1] - resolvedAltitudes[i]) / nextDist;
        if (prevSlope > 15 && nextSlope > 15) {
          resolvedPhases[i] = "climb";
        } else if (prevSlope < -15 && nextSlope < -15) {
          resolvedPhases[i] = "descent";
        } else if (Math.abs(prevSlope) <= 15 && Math.abs(nextSlope) <= 15) {
          resolvedPhases[i] = "cruise";
        } else if (prevSlope > 15 && Math.abs(nextSlope) <= 15) {
          resolvedPhases[i] = "cruise";
        } else if (Math.abs(prevSlope) <= 15 && nextSlope < -15) {
          resolvedPhases[i] = "cruise";
        } else if (prevSlope > 15 && nextSlope < -15) {
          resolvedPhases[i] = "cruise";
        } else if (prevSlope > 15 || nextSlope > 15) {
          resolvedPhases[i] = "climb";
        } else {
          resolvedPhases[i] = "descent";
        }
      }

      const firstCruiseIdx = resolvedPhases.indexOf("cruise");
      const lastCruiseIdx = resolvedPhases.lastIndexOf("cruise");
      if (firstCruiseIdx >= 0 && lastCruiseIdx >= firstCruiseIdx) {
        profileTocNm = baseEntries[firstCruiseIdx].sample.distanceNm;
        profileTodNm = baseEntries[lastCruiseIdx].sample.distanceNm;
      } else {
        let peakIdx = 0;
        for (let i = 1; i < sampleCount; i += 1) {
          if (resolvedAltitudes[i] > resolvedAltitudes[peakIdx]) peakIdx = i;
        }
        profileTocNm = baseEntries[peakIdx].sample.distanceNm;
        profileTodNm = baseEntries[peakIdx].sample.distanceNm;
      }

      for (let i = 0; i < sampleCount; i += 1) {
        const key = baseEntries[i].profileLegKey;
        sampleHasStepOverride[i] = Boolean(
          resolvedPhases[i] === "cruise"
          && cruiseEligibleLegKeys.has(key)
          && Number.isFinite(altitudeOverrides.get(key)),
        );
      }
    }

    const samples = baseEntries.map(({ sample, base, profileLegKey }, index) => {
      const altitudeFt = resolvedAltitudes[index];
      const phase = resolvedPhases[index];
      const atmosphere = calculateAtmosphereAt(sample, altitudeFt, weatherSource, weatherMeta);
      const cruiseTas = speedOfSoundKtAtAltitude(altitudeFt, atmosphere.oatC) * cruiseMach;
      const phaseSpeedFactor = phase === "climb" ? 0.76 : phase === "descent" ? 0.68 : 1;
      const tasKt = clampNumber(cruiseTas * phaseSpeedFactor, phase === "cruise" ? 330 : 180, aircraft.maxMach * speedOfSoundKtAtAltitude(altitudeFt, atmosphere.oatC));
      const groundSpeedKt = clampNumber(tasKt + atmosphere.tailwindKt, 125, 610);
      return {
        ...sample,
        index,
        profileLegKey,
        hasStepOverride: sampleHasStepOverride[index],
        altitudeFt,
        phase,
        todNm: profileTodNm,
        climbDistanceNm: profileTocNm,
        descentDistanceNm: Math.max(0, route.totalDistanceNm - profileTodNm),
        tasKt,
        groundSpeedKt,
        verticalSpeedFpm: phase === "climb"
          ? calculateClimbRateFpm(aircraft, altitudeFt, takeoffWeightKg)
          : (phase === "descent" ? -descentRateFpm : 0),
        timeMinutes: 0,
        fuelKg: 0,
        ...atmosphere,
      };
    });

    let cumulativeTime = 0;
    let tripFuelKg = 0;
    let weightedWind = 0;
    const speedDelta = (cruiseMach - aircraft.econMach) / 0.04;
    const speedFactor = 1 + Math.max(0, speedDelta) ** 2 * 0.075;
    for (let index = 1; index < samples.length; index += 1) {
      const previous = samples[index - 1];
      const current = samples[index];
      const distanceNm = Math.max(0, current.distanceNm - previous.distanceNm);
      const groundSpeedKt = Math.max(90, (previous.groundSpeedKt + current.groundSpeedKt) / 2);
      const minutes = (distanceNm / groundSpeedKt) * 60;
      const altitudeFt = (previous.altitudeFt + current.altitudeFt) / 2;
      const phase = current.phase;
      const phaseRate = phase === "climb" ? aircraft.climbFuelKgH : phase === "descent" ? aircraft.descentFuelKgH : aircraft.baseFuelKgH;
      const altitudeFactor = clampNumber(1.08 - altitudeFt / 140000, 0.72, 1.14);
      const weightRatio = clampNumber(((zfwKg + Math.max(0, blockFuelKg - previous.fuelKg)) - aircraft.oewKg) / Math.max(1, aircraft.mtowKg - aircraft.oewKg), 0, 1.15);
      const weightFactor = clampNumber(0.86 + weightRatio * 0.28, 0.9, 1.18);
      const fuelKg = phaseRate * altitudeFactor * speedFactor * weightFactor * ciFuelFactor * (minutes / 60);
      cumulativeTime += minutes;
      tripFuelKg += fuelKg;
      weightedWind += ((previous.tailwindKt + current.tailwindKt) / 2) * distanceNm;
      current.timeMinutes = cumulativeTime;
      current.fuelKg = tripFuelKg;
    }
    if (samples.length > 1) {
      samples[0].verticalSpeedFpm = samples[1].verticalSpeedFpm;
    }

    const avgWindComponentKt = weightedWind / Math.max(1, route.totalDistanceNm);
    const avgIsaDeviationC = samples.reduce((sum, sample) => sum + sample.isaDeviationC, 0) / Math.max(1, samples.length);
    return {
      aircraft,
      route,
      samples,
      constraints,
      alternate, arrival, planDirty,
      costIndex, altitudeOverrides, cruiseAltitudeFt, cruiseMach, descentRateFpm,
      totalDistanceNm: route.totalDistanceNm,
      totalTimeMinutes: cumulativeTime,
      tripFuelKg,
      avgWindComponentKt,
      avgIsaDeviationC,
      weatherMeta,
      weatherSource,
      weatherOnline: Boolean(weatherMeta?.points?.length && !weatherMeta.isOfflineSnapshot),
      todNm: profileTodNm,
      tocNm: profileTocNm,
      zfwKg,
      blockFuelKg,
      takeoffWeightKg,
      landingWeightKg: clampNumber(takeoffWeightKg - tripFuelKg, zfwKg, takeoffWeightKg),
    };
  }

  function calculateProfileViewport(totalDistanceNm) {
    const total = Math.max(1, totalDistanceNm);
    const zoom = clampNumber(state.calculateProfileZoom || 1, 1, 4);
    const visible = total / zoom;
    const minCenter = visible / 2;
    const maxCenter = total - visible / 2;
    const panValue = Number(state.calculateProfilePanRatio);
    const panRatio = zoom <= 1.01 ? 0.5 : clampNumber(Number.isFinite(panValue) ? panValue : 0.5, 0, 1);
    const center = minCenter + (maxCenter - minCenter) * panRatio;
    return {
      start: Math.max(0, center - visible / 2),
      end: Math.min(total, center + visible / 2),
    };
  }

  function visibleCalculateSamples(profile) {
    const viewport = calculateProfileViewport(profile.totalDistanceNm);
    const paddedStart = Math.max(0, viewport.start - profile.totalDistanceNm * 0.015);
    const paddedEnd = Math.min(profile.totalDistanceNm, viewport.end + profile.totalDistanceNm * 0.015);
    const visibleSamples = profile.samples.filter((sample) => sample.distanceNm >= paddedStart && sample.distanceNm <= paddedEnd);
    if (!visibleSamples.length && profile.samples.length) {
      const center = (viewport.start + viewport.end) / 2;
      let nearestIndex = 0;
      let nearestDistance = Infinity;
      profile.samples.forEach((sample, index) => {
        const distance = Math.abs(sample.distanceNm - center);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestIndex = index;
        }
      });
      visibleSamples.push(...profile.samples.slice(Math.max(0, nearestIndex - 1), Math.min(profile.samples.length, nearestIndex + 2)));
    }
    return {
      viewport,
      samples: visibleSamples,
    };
  }

  function calculateChartColors() {
    const dayTheme = document.documentElement.dataset.theme === "day";
    return {
      grid: dayTheme ? "rgba(58, 74, 88, 0.105)" : "rgba(214, 226, 238, 0.15)",
      gridStrong: dayTheme ? "rgba(58, 74, 88, 0.17)" : "rgba(214, 226, 238, 0.22)",
      axis: dayTheme ? "rgba(18, 30, 42, 0.53)" : "rgba(226, 239, 250, 0.48)",
      label: dayTheme ? "rgba(18, 29, 40, 0.81)" : "rgba(224, 238, 250, 0.84)",
      muted: dayTheme ? "rgba(43, 55, 66, 0.59)" : "rgba(216, 228, 238, 0.66)",
      plotBg: "transparent",
      terrainLow: dayTheme ? "#22a987" : "#168148",
      terrainMid: dayTheme ? "#6bd0bc" : "#54be9d",
      terrainHigh: dayTheme ? "#b7ece1" : "#96e0c8",
      terrainStroke: dayTheme ? "rgba(24, 145, 126, 0.88)" : "rgba(107, 226, 188, 0.84)",
      route: "#b00018",
      point: "#fff025",
      speed: "rgba(26, 148, 140, 0.84)",
      speedFill: dayTheme ? "rgba(112, 206, 216, 0.21)" : "rgba(89, 201, 214, 0.20)",
      vs: "rgba(245, 133, 93, 0.84)",
      cloud: dayTheme ? "rgba(202, 222, 250, 0.34)" : "rgba(180, 205, 238, 0.22)",
      cloudCore: dayTheme ? "rgba(176, 207, 246, 0.40)" : "rgba(205, 222, 246, 0.28)",
      cloudDense: dayTheme ? "rgba(145, 189, 238, 0.44)" : "rgba(224, 234, 250, 0.34)",
      cloudStroke: dayTheme ? "rgba(126, 170, 224, 0.22)" : "rgba(216, 230, 250, 0.22)",
      rain: "rgba(46, 122, 255, 0.86)",
      convectiveRain: "rgba(154, 59, 238, 0.88)",
      rainLabel: dayTheme ? "rgba(0, 42, 150, 0.94)" : "rgba(151, 190, 255, 0.96)",
      convectiveRainLabel: dayTheme ? "rgba(104, 35, 168, 0.94)" : "rgba(220, 180, 255, 0.96)",
      wind: dayTheme ? "rgba(21, 29, 37, 0.74)" : "rgba(230, 238, 246, 0.76)",
      windTail: dayTheme ? "rgba(21, 29, 37, 0.74)" : "rgba(230, 238, 246, 0.76)",
      windHead: dayTheme ? "rgba(21, 29, 37, 0.74)" : "rgba(230, 238, 246, 0.76)",
      constraint: dayTheme ? "rgba(136, 91, 242, 0.64)" : "rgba(176, 142, 255, 0.70)",
    };
  }

  function svgText(x, y, text, options = {}) {
    const family = options.family ? ` font-family="${escapeHtml(options.family)}"` : "";
    const size = Math.max(1, options.size - deviceFontSizeReductionPx());
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" fill="${options.fill}" font-size="${size.toFixed(1)}" font-weight="${options.weight || 760}" text-anchor="${options.anchor || "middle"}"${family}>${escapeHtml(text)}</text>`;
  }

  function drawRelativeWindBarbSvg(x, y, components, colors) {
    const speedKt = Math.max(0, Number(components.windSpeedKt) || 0);
    const length = clampNumber(7.5 + speedKt * 0.075, 10, 16);
    const angle = ((Number(components.relativeWindDeg) || 0) * Math.PI) / 180;
    const stroke = components.tailwindKt >= 0 ? colors.windTail : colors.windHead;
    const x2 = x + Math.sin(angle) * length;
    const y2 = y - Math.cos(angle) * length;
    const featherCount = clampNumber(Math.round(speedKt / 22), 1, 3);
    const featherPieces = [];
    for (let index = 0; index < featherCount; index += 1) {
      const ratio = 0.34 + index * 0.17;
      const bx = x + (x2 - x) * ratio;
      const by = y + (y2 - y) * ratio;
      const sideAngle = angle + Math.PI * 0.72;
      const featherLength = 3.4 + Math.min(5.4, speedKt / 24);
      const fx = bx + Math.sin(sideAngle) * featherLength;
      const fy = by - Math.cos(sideAngle) * featherLength;
      featherPieces.push(`<line x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${fx.toFixed(1)}" y2="${fy.toFixed(1)}" stroke="${stroke}" stroke-width="0.82" stroke-linecap="round" />`);
    }
    return `
      <line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${stroke}" stroke-width="0.96" stroke-linecap="round" />
      ${featherPieces.join("")}
    `;
  }

  function calculateProfileAltitudeMax(profile) {
    let sampleMax = Number(state.calculateCruiseAltitudeFt) || 0;
    for (const sample of profile?.samples || []) {
      const alt = Number(sample.altitudeFt) || 0;
      if (alt > sampleMax) sampleMax = alt;
    }
    for (const constraint of profile?.constraints || []) {
      const bound = Math.max(Number(constraint.maxFt) || 0, Number(constraint.minFt) || 0);
      if (bound > sampleMax) sampleMax = bound;
    }
    const desired = Math.ceil((sampleMax + 3000) / 5000) * 5000;
    return clampNumber(Math.max(45000, desired), 45000, 60000);
  }

  function calculateWeatherCycleLabel(profile) {
    const weather = profile?.weatherMeta;
    if (!weather) return t("calculate.source.localEstimate");
    const source = CALC_WEATHER_SOURCE_LABELS[weather.source];
    const time = formatWeatherTime(weather.weatherTime).slice(-6);
    const tag = weather.isOfflineSnapshot ? t("calculate.weatherSnapshotShort") : "";
    return [source, time, tag].filter(Boolean).join(" · ");
  }

  function weatherOrigin(profile) {
    const weather = profile?.weatherMeta;
    const parts = [];
    if (!weather) {
      parts.push(state.calculateOnlineWeatherPending ? t("calculate.source.localEstimate") : t("calculate.weatherMissing"));
    } else {
      parts.push(t(weather.isOfflineSnapshot ? "calculate.weatherSaved" : "calculate.weatherForecast", {
        model: CALC_WEATHER_SOURCE_LABELS[weather.source], time: formatWeatherTime(weather.weatherTime),
      }));
      if (weather.cacheState === "STALE") parts.push(t("calculate.weatherStale"));
      if (profile.samples.some(sample => !sample.temperatureMeasured)) parts.push(t("calculate.weatherEstimatedTemp"));
    }
    if (state.calculateOnlineWeatherPending) parts.push(t("calculate.weatherRefreshing"));
    return parts.join(" · ");
  }

  function terrainOrigin(profile) {
    if (!profile) return "";
    const sources = new Set(profile.samples.map(sample => sample.terrainSource));
    const parts = [];
    if (sources.has("dem")) {
      parts.push(t(terrainSource.offline ? "calculate.terrainPack" : "calculate.terrainDem"));
    } else {
      parts.push(t(calculateTerrainJobs.size ? "calculate.terrainLoading" : "calculate.terrainMissing"));
    }
    if (sources.has("navdata")) parts.push(t("calculate.terrainNavdata"));
    if (sources.has("estimated")) parts.push(t("calculate.terrainEstimated"));
    return t("calculate.terrain", { source: parts.join(" · ") });
  }

  function altitudeFeetForPressureHpa(pressureHpa) {
    const pressure = clampNumber(Number(pressureHpa) || 1013.25, 1, 1100);
    const altitudeMeters = 44330.77 * (1 - Math.pow(pressure / 1013.25, 0.190263));
    return altitudeMeters * 3.28084;
  }

  function nearestProfileSample(samples, distanceNm) {
    if (!samples?.length) {
      return null;
    }
    if (samples.length === 1 || distanceNm <= samples[0].distanceNm) {
      return samples[0];
    }
    const lastIndex = samples.length - 1;
    if (distanceNm >= samples[lastIndex].distanceNm) {
      return samples[lastIndex];
    }
    let lo = 0;
    let hi = lastIndex;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].distanceNm < distanceNm) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const right = samples[lo];
    const left = samples[Math.max(0, lo - 1)];
    return Math.abs(left.distanceNm - distanceNm) <= Math.abs(right.distanceNm - distanceNm) ? left : right;
  }

  function cloudValueForBand(sample, key) {
    const value = Number(sample[key]);
    if (Number.isFinite(value)) {
      return clampNumber(value, 0, 100);
    }
    const total = clampNumber(Number(sample.cloud) || 0, 0, 100);
    if (key === "cloudLow") {
      return clampNumber(total * (sample.rainMmH > 0.05 ? 0.74 : 0.36), 0, 100);
    }
    if (key === "cloudMid") {
      return clampNumber(total * 0.54, 0, 100);
    }
    return clampNumber(total * 0.42, 0, 100);
  }

  function smoothSvgPathForPoints(points, { omitMove = false } = {}) {
    const safePoints = points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
    if (!safePoints.length) {
      return "";
    }
    if (safePoints.length === 1) {
      return `${omitMove ? "L" : "M"}${safePoints[0].x.toFixed(1)} ${safePoints[0].y.toFixed(1)}`;
    }
    const pieces = omitMove
      ? [`L${safePoints[0].x.toFixed(1)} ${safePoints[0].y.toFixed(1)}`]
      : [`M${safePoints[0].x.toFixed(1)} ${safePoints[0].y.toFixed(1)}`];
    for (let index = 1; index < safePoints.length - 1; index += 1) {
      const current = safePoints[index];
      const next = safePoints[index + 1];
      const midX = (current.x + next.x) / 2;
      const midY = (current.y + next.y) / 2;
      pieces.push(`Q${current.x.toFixed(1)} ${current.y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`);
    }
    const last = safePoints.at(-1);
    pieces.push(`L${last.x.toFixed(1)} ${last.y.toFixed(1)}`);
    return pieces.join(" ");
  }

  function hasPressureCloudData(sample) {
    return CALC_WEATHER_LEVELS.some((level) => Number.isFinite(Number(sample.cloudLevels?.[level.pressure]?.cloud)));
  }

  function cloudCoverageForPressureLevel(sample, level) {
    const pressureValue = Number(sample.cloudLevels?.[level.pressure]?.cloud);
    if (Number.isFinite(pressureValue)) {
      return clampNumber(pressureValue, 0, 100);
    }
    const altitude = level.altitudeFt;
    if (altitude < 8000) {
      return cloudValueForBand(sample, "cloudLow");
    }
    if (altitude < 22000) {
      return cloudValueForBand(sample, "cloudMid");
    }
    return cloudValueForBand(sample, "cloudHigh");
  }

  function smoothCloudCoverage(samples, sampleIndex, level) {
    let weighted = 0;
    let totalWeight = 0;
    for (let offset = -2; offset <= 2; offset += 1) {
      const sample = samples[sampleIndex + offset];
      if (!sample) {
        continue;
      }
      const coverage = cloudCoverageForPressureLevel(sample, level);
      const weight = 1 / (1 + Math.abs(offset));
      weighted += coverage * weight;
      totalWeight += weight;
    }
    return totalWeight ? weighted / totalWeight : 0;
  }

  function getSmoothedCloudCoverageSeries(allSamples, level) {
    let byLevel = smoothedCloudCache.get(allSamples);
    if (!byLevel) {
      byLevel = new Map();
      smoothedCloudCache.set(allSamples, byLevel);
    }
    const cacheKey = `${level.pressure}:${level.altitudeFt}`;
    let series = byLevel.get(cacheKey);
    if (!series) {
      series = new Float32Array(allSamples.length);
      for (let index = 0; index < allSamples.length; index += 1) {
        series[index] = smoothCloudCoverage(allSamples, index, level);
      }
      byLevel.set(cacheKey, series);
    }
    return series;
  }

  function renderCloudBands(allSamples, samples, xForDistance, yForAltitude, colors) {
    const onlinePressureClouds = samples.some(hasPressureCloudData);
    const cloudLevels = onlinePressureClouds
      ? CALC_WEATHER_LEVELS
      : [
        { pressure: 850, altitudeFt: 6200 },
        { pressure: 700, altitudeFt: 12500 },
        { pressure: 500, altitudeFt: 20500 },
        { pressure: 300, altitudeFt: 33000 },
      ];
    const pieces = [];
    const tiers = [
      { threshold: 40, fill: colors.cloud, opacity: 0.40, lift: -80, halfBase: 230, halfScale: 7.0, maxHalf: 760 },
      { threshold: 66, fill: colors.cloudCore, opacity: 0.38, lift: 8, halfBase: 185, halfScale: 5.0, maxHalf: 560 },
      { threshold: 84, fill: colors.cloudDense, opacity: 0.34, lift: 78, halfBase: 145, halfScale: 3.5, maxHalf: 420 },
    ];
    const cloudEnvelopePath = (segment, level, tier) => {
      const upperPoints = [];
      const lowerPoints = [];
      segment.forEach((item) => {
        const coverageExcess = Math.max(0, item.coverage - tier.threshold);
        const terrainFloor = Number(item.sample.terrainFt || 0) + 420;
        const wave = Math.sin((item.sample.distanceNm * 0.018 + level.pressure * 0.013 + tier.threshold * 0.031) * Math.PI)
          * clampNumber(36 + item.coverage * 1.15, 52, 170);
        const centerFt = level.altitudeFt + wave + tier.lift;
        const halfHeightFt = clampNumber(tier.halfBase + coverageExcess * tier.halfScale, 150, tier.maxHalf);
        const lowerFt = Math.max(terrainFloor, centerFt - halfHeightFt);
        const upperFt = Math.max(lowerFt + 420, centerFt + halfHeightFt);
        upperPoints.push({
          x: xForDistance(item.sample.distanceNm),
          y: yForAltitude(upperFt),
        });
        lowerPoints.push({
          x: xForDistance(item.sample.distanceNm),
          y: yForAltitude(lowerFt),
        });
      });
      if (upperPoints.length < 2 || lowerPoints.length < 2) {
        return "";
      }
      const top = smoothSvgPathForPoints(upperPoints);
      const bottom = smoothSvgPathForPoints(lowerPoints.reverse(), { omitMove: true });
      return top && bottom ? `${top} ${bottom} Z` : "";
    };
    const flushSegment = (segment, level, tier) => {
      if (segment.length < 2) {
        return;
      }
      const path = cloudEnvelopePath(segment, level, tier);
      if (!path) {
        return;
      }
      pieces.push(`<path d="${path}" fill="${tier.fill}" stroke="${colors.cloudStroke}" stroke-width="0.22" opacity="${tier.opacity.toFixed(2)}" />`);
    };
    const sourceSamples = allSamples?.length ? allSamples : samples;
    cloudLevels.forEach((level) => {
      const smoothedSeries = getSmoothedCloudCoverageSeries(sourceSamples, level);
      tiers.forEach((tier) => {
        let segment = [];
        for (let index = 0; index < samples.length; index += 1) {
          const sample = samples[index];
          const seriesIndex = Number.isInteger(sample.index) && sample.index < smoothedSeries.length
            ? sample.index
            : index;
          const coverage = smoothedSeries[seriesIndex] ?? smoothCloudCoverage(samples, index, level);
          const usable = coverage >= tier.threshold && level.altitudeFt >= Number(sample.terrainFt || 0) + 350;
          if (usable) {
            segment.push({ sample, coverage });
            continue;
          }
          flushSegment(segment, level, tier);
          segment = [];
        }
        flushSegment(segment, level, tier);
      });
    });
    if (!pieces.length) {
      return "";
    }
    const useBlur = pieces.length <= 64;
    return `<g${useBlur ? ' filter="url(#calculateCloudSoftBlur)"' : ""} opacity="0.88">${pieces.join("")}</g>`;
  }

  function renderPrecipitationBars(samples, xForDistance, colors, precipPlot) {
    const pieces = [];
    const averageStep = samples.length > 1
      ? Math.abs(xForDistance(samples[1].distanceNm) - xForDistance(samples[0].distanceNm))
      : 7;
    const bucketWidth = clampNumber(averageStep * 1.9, 18, 42);
    const buckets = new Map();
    samples.forEach((sample, index) => {
      const rain = Math.max(0, Number(sample.rainMmH) || 0);
      const convective = Math.max(0, Number(sample.convectiveRainMmH) || 0);
      if (rain <= 0.04 && convective <= 0.04) {
        return;
      }
      const x = xForDistance(sample.distanceNm);
      const total = rain + convective;
      const bucketKey = Math.round((x - precipPlot.left) / bucketWidth);
      const existing = buckets.get(bucketKey);
      if (!existing || total > existing.total || (Math.abs(total - existing.total) < 0.05 && index > existing.index)) {
        buckets.set(bucketKey, { x, rain, convective, total, index });
      }
    });
    let lastLabelX = -Infinity;
    Array.from(buckets.values())
      .sort((left, right) => left.x - right.x)
      .forEach((item) => {
      const total = item.total;
      const barTop = precipPlot.top + 10;
      const availableHeight = Math.max(8, precipPlot.bottom - barTop);
      const barHeight = clampNumber(total * 2.4 + Math.sqrt(total) * 2.4, 3.5, availableHeight);
      const barWidth = clampNumber(bucketWidth * 0.62, 7, 18);
      const bottomY = precipPlot.bottom;
      const y = Math.max(barTop, bottomY - barHeight);
      const rainHeight = barHeight * (item.rain / Math.max(0.001, total));
      const convectiveHeight = barHeight - rainHeight;
      const x = clampNumber(item.x, precipPlot.left + barWidth / 2, precipPlot.right - barWidth / 2);
      if (rainHeight > 1) {
        pieces.push(`<rect x="${(x - barWidth / 2).toFixed(1)}" y="${(y + convectiveHeight).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${rainHeight.toFixed(1)}" rx="0.9" fill="${colors.rain}" opacity="0.92" />`);
      }
      if (convectiveHeight > 1) {
        pieces.push(`<rect x="${(x - barWidth / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${convectiveHeight.toFixed(1)}" rx="0.9" fill="${colors.convectiveRain}" opacity="0.94" />`);
      }
      if (total >= 0.12 && x - lastLabelX >= 34) {
        lastLabelX = x;
        const label = total >= 10 ? Math.round(total).toString() : total.toFixed(1);
        pieces.push(svgText(x, precipPlot.top + 7, label, { fill: colors.rainLabel, size: 6.8, weight: 840 }));
      }
    });
    return pieces.length ? `<g class="calculate-rain-bars" filter="url(#calculateRainSoftGlow)">${pieces.join("")}</g>` : "";
  }

  function renderCalculateWeatherProfile(profile) {
    const svg = elements.calcWeatherProfileSvg;
    if (!svg) {
      return;
    }
    if (!profile?.samples?.length) {
      state.calculateWeatherLayout = null;
      weatherCursorLine = null;
      weatherCursorDot = null;
      svg.innerHTML = `<text x="50%" y="50%" fill="rgba(190,205,220,.78)" font-size="${Math.max(1, 13 - deviceFontSizeReductionPx())}" font-weight="780" text-anchor="middle">${escapeHtml(t("calculate.statusNoRoute"))}</text>`;
      return;
    }
    const colors = calculateChartColors();
    const chartElement = svg.parentElement || svg;
    const rect = chartElement.getBoundingClientRect();
    // 外部 viewBox 必须和 SVG 的布局视口保持同一比例。iPad 横屏右侧栏
    // 只有约 262px 可见宽度；旧的 340px 宽度下限配合
    // preserveAspectRatio="none" 会把坐标轴与文字横向挤窄。
    // clientWidth/clientHeight 是 CSS zoom 前的布局尺寸，外层缩放会继续
    // 对两轴使用相同倍率；最小绘图区只应由下方 plot margin 控制。
    const width = Math.max(1, Math.round(svg.clientWidth || chartElement.clientWidth || rect.width || 760));
    const height = Math.max(1, Math.round(svg.clientHeight || chartElement.clientHeight || rect.height || 390));
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

    const lowerReserved = Math.round(clampNumber(height * 0.38, 140, 176));
    const mainBottom = Math.round(height - lowerReserved);
    const terrainPlot = {
      left: Math.round(clampNumber(width * 0.085, 44, 62)),
      right: width - Math.round(clampNumber(width * 0.055, 28, 48)),
      top: mainBottom + 18,
      bottom: height - 92,
    };
    const precipPlot = {
      left: terrainPlot.left,
      right: terrainPlot.right,
      top: height - 84,
      bottom: height - 55,
    };
    const plot = {
      left: terrainPlot.left,
      right: width - terrainPlot.right,
      top: 50,
      bottom: height - mainBottom,
    };
    const plotWidth = width - plot.left - plot.right;
    const plotHeight = mainBottom - plot.top;
    const { viewport, samples } = visibleCalculateSamples(profile);
    const altitudeMaxFt = calculateProfileAltitudeMax(profile);
    const xForDistance = (distanceNm) => plot.left + ((distanceNm - viewport.start) / Math.max(1, viewport.end - viewport.start)) * plotWidth;
    const yForAltitude = (altitudeFt) => plot.top + (1 - clampNumber(altitudeFt, 0, altitudeMaxFt) / altitudeMaxFt) * plotHeight;
    state.calculateWeatherLayout = { width, height, plot, mainBottom, viewport, xForDistance, yForAltitude, altitudeMaxFt };
    const tickLabelY = height - 43;
    const distanceLabelY = height - 26;
    const footerY = height - 8;

    let maxTerrainSampleFt = 1500;
    for (const sample of samples) {
      const value = Math.max(0, Number(sample.terrainFt) || 0);
      if (value > maxTerrainSampleFt) maxTerrainSampleFt = value;
    }
    const terrainMaxFt = clampNumber(Math.ceil((maxTerrainSampleFt + 800) / 1000) * 1000, 3000, 18000);
    const yForTerrain = (altitudeFt) => terrainPlot.bottom - (clampNumber(altitudeFt, 0, terrainMaxFt) / terrainMaxFt) * Math.max(1, terrainPlot.bottom - terrainPlot.top);
    const terrainMidFt = Math.round((terrainMaxFt / 2) / 500) * 500;
    const formatTerrainTick = (altitudeFt) => {
      if (altitudeFt >= 1000) {
        const thousands = altitudeFt / 1000;
        return `${Number.isInteger(thousands) ? thousands.toFixed(0) : thousands.toFixed(1)}k`;
      }
      return String(Math.round(altitudeFt));
    };

    const grid = [];
    const legend = [];
    const cycleLabel = calculateWeatherCycleLabel(profile);
    legend.push(svgText(width / 2, 14, cycleLabel, { fill: colors.muted, size: width < 420 ? 8.6 : 9.5, weight: 820 }));
    legend.push(svgText(plot.left, 14, "FL", { fill: colors.label, size: 10, anchor: "start", weight: 860 }));
    legend.push(svgText(width - plot.right, 14, "hPa", { fill: colors.label, size: 10, anchor: "end", weight: 860 }));
    const legendY = 27;
    const legendSize = width < 430 ? 7.1 : 8.4;
    const isNarrowLegend = width < 430;
    const legendItems = isNarrowLegend
      ? [
        { key: "route", label: t("calculate.legend.profileShort"), width: 42 },
        { key: "constraint", label: t("calculate.legend.constraintShort"), width: 46 },
        { key: "cloud", label: t("calculate.legend.cloud"), width: 46 },
        { key: "wind", label: t("calculate.legend.windShort"), width: 50 },
        { key: "rain", label: t("calculate.legend.precip"), width: 48 },
      ]
      : [
        { key: "route", label: t("calculate.legend.profile"), width: 78 },
        { key: "constraint", label: t("calculate.legend.constraint"), width: 84 },
        { key: "cloud", label: t("calculate.legend.cloud"), width: 58 },
        { key: "wind", label: t("calculate.legend.wind"), width: 92 },
        { key: "rain", label: t("calculate.legend.precip"), width: 62 },
      ];
    const legendGap = width < 430 ? 4 : 10;
    const legendTotalWidth = legendItems.reduce((sum, item) => sum + item.width, 0) + legendGap * (legendItems.length - 1);
    let legendCursor = clampNumber((width - legendTotalWidth) / 2, plot.left + 16, Math.max(plot.left + 16, width - plot.right - legendTotalWidth));
    legendItems.forEach((item) => {
      const x = legendCursor;
      if (item.key === "route") {
        legend.push(`<line x1="${x.toFixed(1)}" y1="${legendY.toFixed(1)}" x2="${(x + 16).toFixed(1)}" y2="${legendY.toFixed(1)}" stroke="${colors.route}" stroke-width="1.4" />`);
        legend.push(svgText(x + 18, legendY + 3, item.label, { fill: colors.muted, size: legendSize, anchor: "start", weight: 760 }));
      } else if (item.key === "constraint") {
        legend.push(`<line x1="${x.toFixed(1)}" y1="${legendY.toFixed(1)}" x2="${(x + 16).toFixed(1)}" y2="${legendY.toFixed(1)}" stroke="${colors.constraint}" stroke-width="1.15" stroke-dasharray="4 3" />`);
        legend.push(svgText(x + 18, legendY + 3, item.label, { fill: colors.muted, size: legendSize, anchor: "start", weight: 760 }));
      } else if (item.key === "cloud") {
        legend.push(`<rect x="${x.toFixed(1)}" y="${(legendY - 5.5).toFixed(1)}" width="15" height="7" rx="2" fill="${colors.cloudDense}" stroke="${colors.cloudStroke}" stroke-width="0.35" />`);
        legend.push(svgText(x + 17, legendY + 3, item.label, { fill: colors.muted, size: legendSize, anchor: "start", weight: 760 }));
      } else if (item.key === "wind") {
        legend.push(`<g transform="translate(${(x + 4).toFixed(1)} ${legendY.toFixed(1)}) scale(${width < 430 ? "0.82" : "0.92"})">${drawRelativeWindBarbSvg(0, 0, { windSpeedKt: 42, relativeWindDeg: 115, tailwindKt: -18 }, colors)}</g>`);
        legend.push(svgText(x + 19, legendY + 3, item.label, { fill: colors.muted, size: legendSize, anchor: "start", weight: 760 }));
      } else if (item.key === "rain") {
        legend.push(`<rect x="${x.toFixed(1)}" y="${(legendY - 5.5).toFixed(1)}" width="8" height="7" rx="1" fill="${colors.rain}" /><rect x="${(x + 9.5).toFixed(1)}" y="${(legendY - 5.5).toFixed(1)}" width="8" height="7" rx="1" fill="${colors.convectiveRain}" />`);
        legend.push(svgText(x + 20, legendY + 3, item.label, { fill: colors.muted, size: legendSize, anchor: "start", weight: 760 }));
      }
      legendCursor += item.width + legendGap;
    });

    const altitudeLabelStep = altitudeMaxFt > 50000 ? 10000 : 5000;
    for (let altitude = 0; altitude <= altitudeMaxFt; altitude += 5000) {
      const y = yForAltitude(altitude);
      const major = altitude % altitudeLabelStep === 0 || altitude === altitudeMaxFt || altitude === 0;
      grid.push(`<line x1="${plot.left}" y1="${y.toFixed(1)}" x2="${(width - plot.right).toFixed(1)}" y2="${y.toFixed(1)}" stroke="${major ? colors.gridStrong : colors.grid}" stroke-width="${major ? "0.78" : "0.52"}" stroke-dasharray="${major ? "3 2.5" : "2 3"}" />`);
      if (major) {
        const label = altitude === 0 ? "SFC" : `FL${String(Math.round(altitude / 100)).padStart(3, "0")}`;
        const numericLabel = altitude === 0 ? "0" : String(Math.round(altitude / 100));
        grid.push(svgText(plot.left - 13, y + 3.2, numericLabel, { fill: colors.label, size: width < 420 ? 6.8 : 7.8, anchor: "end", weight: 720 }));
        grid.push(svgText(plot.left + 2, y + 3.0, label, { fill: colors.muted, size: width < 420 ? 5.9 : 6.8, anchor: "start", weight: 620 }));
      }
    }
    const pressureAxisTicks = [150, 175, 200, 225, 250, 275, 300, 350, 400, 450, 500, 600, 700, 850, 1000];
    pressureAxisTicks.forEach((pressure) => {
      const altitudeFt = altitudeFeetForPressureHpa(pressure);
      if (altitudeFt < -500 || altitudeFt > altitudeMaxFt + 800) {
        return;
      }
      const y = yForAltitude(altitudeFt);
      grid.push(svgText(width - plot.right + 7, y + 2.8, String(pressure), { fill: colors.muted, size: width < 420 ? 6.3 : 7.1, anchor: "start", weight: 650 }));
    });

    const xTickCount = Math.round(clampNumber(plotWidth / 116 + 1, 3, 8));
    for (let index = 0; index < xTickCount; index += 1) {
      const ratio = index / Math.max(1, xTickCount - 1);
      const distance = viewport.start + ratio * (viewport.end - viewport.start);
      const x = xForDistance(distance);
      grid.push(`<line x1="${x.toFixed(1)}" y1="${plot.top}" x2="${x.toFixed(1)}" y2="${precipPlot.bottom.toFixed(1)}" stroke="${colors.grid}" stroke-width="0.58" stroke-dasharray="2 3.5" />`);
      grid.push(svgText(x, tickLabelY, String(Math.round(distance)), { fill: colors.label, size: width < 420 ? 7.4 : 8.4, weight: 720 }));
    }
    grid.push(svgText(width / 2, distanceLabelY, t("calculate.axis.distance"), { fill: colors.muted, size: width < 420 ? 7.4 : 8.4, weight: 780 }));

    const terrainPath = samples.map((sample, index) => {
      const x = xForDistance(sample.distanceNm);
      const y = yForTerrain(Math.max(0, sample.terrainFt));
      return `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    }).join(" ");
    const terrainArea = terrainPath
      ? `${terrainPath} L${xForDistance(samples.at(-1).distanceNm).toFixed(1)} ${terrainPlot.bottom.toFixed(1)} L${xForDistance(samples[0].distanceNm).toFixed(1)} ${terrainPlot.bottom.toFixed(1)} Z`
      : "";
    const plannedPath = svgPathForProfile(samples.map((sample) => ({
      x: xForDistance(sample.distanceNm),
      y: yForAltitude(sample.altitudeFt),
    })), "y");
    const waitingForOnlineWeather = state.calculateOnlineWeatherPending;
    const cruiseSamples = profile.samples.filter((sample) => sample.phase === "cruise");
    const cruiseAltitudeFt = cruiseSamples.length
      ? cruiseSamples.reduce((sum, sample) => sum + sample.altitudeFt, 0) / cruiseSamples.length
      : profile.samples.reduce((max, sample) => Math.max(max, Number(sample.altitudeFt) || 0), 0);
    const avgCruiseFl = Math.round(cruiseAltitudeFt / 100);

    const cloudLayer = state.calculateLayerVisibility.cloud
      ? renderCloudBands(profile.samples, samples, xForDistance, yForAltitude, colors)
      : "";
    const rainLayer = state.calculateLayerVisibility.rain
      ? renderPrecipitationBars(samples, xForDistance, colors, precipPlot)
      : "";
    const windLayer = state.calculateLayerVisibility.wind
      ? (() => {
        const windLevels = CALC_WEATHER_LEVELS.filter((level) => level.altitudeFt >= 3000 && level.altitudeFt <= altitudeMaxFt);
        const xSlots = Math.round(clampNumber(plotWidth / (width < 430 ? 58 : 78), width < 430 ? 5 : 4, width < 430 ? 7 : 11));
        const pieces = [];
        for (let xi = 0; xi < xSlots; xi += 1) {
          const slotRatio = (xi + 0.5) / Math.max(1, xSlots);
          const distance = viewport.start + slotRatio * (viewport.end - viewport.start);
          const nearest = nearestProfileSample(samples, distance);
          windLevels.forEach((level) => {
            const met = profile.weatherMeta
              ? onlineWindAt(nearest, level.altitudeFt, profile.weatherMeta)
              : calculateAtmosphereAt(nearest, level.altitudeFt, profile.weatherSource);
            if (!met) {
              return;
            }
            const x = xForDistance(distance);
            const y = yForAltitude(level.altitudeFt);
            pieces.push(`<g opacity="0.90">${drawRelativeWindBarbSvg(x, y, met, colors)}</g>`);
            pieces.push(svgText(x, y - 4.1, formatRelativeWindLabel(met, width < 430), { fill: colors.wind, size: width < 420 ? 5.0 : 5.8, weight: 740 }));
          });
        }
        return pieces.join("");
      })()
      : "";

    const showLegLabels = (state.calculateProfileZoom || 1) >= 2.05;
    const legMarkers = (profile.route.legAnnotations || [])
      .map((leg) => {
        if (leg.endNm < viewport.start || leg.startNm > viewport.end) {
          return "";
        }
        const startX = xForDistance(clampNumber(leg.startNm, viewport.start, viewport.end));
        const endX = xForDistance(clampNumber(leg.endNm, viewport.start, viewport.end));
        const midX = xForDistance(clampNumber(leg.midNm, viewport.start, viewport.end));
        const visibleWidth = Math.max(0, endX - startX);
        const labelWidth = clampNumber(String(leg.label || "").length * 6.5 + 12, 32, Math.max(34, visibleWidth - 8));
        const labelY = plot.top + 18;
        const label = showLegLabels && visibleWidth >= 74
          ? `
            <rect x="${(midX - labelWidth / 2).toFixed(1)}" y="${(labelY - 12).toFixed(1)}" width="${labelWidth.toFixed(1)}" height="16" rx="2" fill="rgba(131, 194, 213, 0.82)" stroke="rgba(34, 83, 104, 0.82)" stroke-width="1" />
            ${svgText(midX, labelY, leg.label, { fill: "rgba(20, 51, 66, 0.96)", size: 8.4, weight: 860 })}
          `
          : "";
        return `
          <line x1="${startX.toFixed(1)}" y1="${plot.top}" x2="${startX.toFixed(1)}" y2="${precipPlot.bottom.toFixed(1)}" stroke="rgba(38, 80, 99, ${showLegLabels ? "0.13" : "0.055"})" stroke-width="0.72" stroke-dasharray="3 7" />
          <line x1="${endX.toFixed(1)}" y1="${plot.top}" x2="${endX.toFixed(1)}" y2="${precipPlot.bottom.toFixed(1)}" stroke="rgba(38, 80, 99, ${showLegLabels ? "0.10" : "0.045"})" stroke-width="0.72" stroke-dasharray="3 7" />
          ${label}
        `;
      }).join("");
    const showAdjustableLabels = width >= 700 || (state.calculateProfileZoom || 1) >= 1.65;
    let lastAdjustableLabelX = -Infinity;
    const adjustableLabelGap = showAdjustableLabels
      ? (width < 430 ? 74 : 66)
      : (width < 430 ? 58 : 62);
    const visibleAdjustableEntries = (profile.route.adjustablePoints || []).map((point, index) => {
      const sample = nearestProfileSample(profile.samples, point.distanceNm);
      if (!sample) {
        return null;
      }
      const x = xForDistance(point.distanceNm);
      if (x < plot.left - 2 || x > width - plot.right + 2 || !point.ident) {
        return null;
      }
      return { point, sample, x, index };
    }).filter(Boolean);
    const defaultAdjustableLabelIndexes = new Set();
    if (!showAdjustableLabels && visibleAdjustableEntries.length) {
      const preferred = visibleAdjustableEntries.filter((entry) => (
        entry.sample.altitudeFt >= 5000
        || entry.index === 0
        || entry.index === profile.route.adjustablePoints.length - 1
      ));
      const sourceEntries = preferred.length >= 3 ? preferred : visibleAdjustableEntries;
      const targetCount = Math.min(width < 430 ? 6 : 10, sourceEntries.length);
      for (let cursor = 0; cursor < targetCount; cursor += 1) {
        const sourceIndex = targetCount === 1
          ? 0
          : Math.round((cursor / Math.max(1, targetCount - 1)) * (sourceEntries.length - 1));
        defaultAdjustableLabelIndexes.add(sourceEntries[sourceIndex].index);
      }
    }
    const adjustablePointMarkers = (profile.route.adjustablePoints || []).map((point, index) => {
      const sample = nearestProfileSample(profile.samples, point.distanceNm);
      if (!sample) {
        return "";
      }
      const x = xForDistance(point.distanceNm);
      if (x < plot.left - 2 || x > width - plot.right + 2) {
        return "";
      }
      const y = yForAltitude(sample.altitudeFt);
      const shouldLabelPoint = showAdjustableLabels || defaultAdjustableLabelIndexes.has(index);
      const canPlaceLabel = shouldLabelPoint && point.ident && x - lastAdjustableLabelX >= adjustableLabelGap;
      if (canPlaceLabel) {
        lastAdjustableLabelX = x;
      }
      const labelAbove = y > plot.top + 40;
      const labelHeight = width < 430 ? 16 : 18;
      const labelTop = labelAbove
        ? Math.max(plot.top + 2, y - labelHeight - 5 - (index % 2) * 7)
        : Math.min(mainBottom - labelHeight - 2, y + 5 + (index % 2) * 7);
      const labelWidth = clampNumber(String(point.ident || "").length * 6.0 + 10, 30, width < 430 ? 50 : 56);
      const altitudeLabel = `FL${String(Math.round(sample.altitudeFt / 100)).padStart(3, "0")}`;
      return `
        <rect x="${(x - 2.1).toFixed(1)}" y="${(y - 2.1).toFixed(1)}" width="4.2" height="4.2" rx="0.8" fill="${colors.point}" stroke="rgba(48, 55, 20, 0.78)" stroke-width="0.72" />
        ${canPlaceLabel ? `
          <rect x="${(x - labelWidth / 2).toFixed(1)}" y="${labelTop.toFixed(1)}" width="${labelWidth.toFixed(1)}" height="${labelHeight}" rx="1.8" fill="rgba(195, 225, 237, 0.94)" stroke="rgba(42, 100, 123, 0.76)" stroke-width="0.7" />
          ${svgText(x, labelTop + (width < 430 ? 6.3 : 7.0), point.ident, { fill: "rgba(18, 51, 66, 0.96)", size: width < 430 ? 6.8 : 7.5, weight: 860 })}
          ${svgText(x, labelTop + (width < 430 ? 12.3 : 14.0), altitudeLabel, { fill: colors.muted, size: width < 430 ? 4.9 : 5.5, weight: 740 })}
        ` : ""}
      `;
    }).join("");
    const markerLine = (distanceNm, label, color) => {
      const markerX = xForDistance(distanceNm);
      if (markerX < plot.left || markerX > width - plot.right) {
        return "";
      }
      const anchor = markerX > width - plot.right - 44 ? "end" : "start";
      const labelX = anchor === "end" ? markerX - 4 : markerX + 4;
      return `
        <line x1="${markerX.toFixed(1)}" y1="${plot.top}" x2="${markerX.toFixed(1)}" y2="${mainBottom.toFixed(1)}" stroke="${color}" stroke-width="0.95" stroke-opacity="0.78" stroke-dasharray="5 6" />
        ${svgText(labelX, plot.top + 12, label, { fill: color, size: width < 420 ? 7.4 : 8.0, anchor, weight: 840 })}
      `;
    };
    const tocMarker = markerLine(profile.tocNm || 0, "TOC", "rgba(40, 142, 202, 0.86)");
    const todMarker = markerLine(profile.todNm, t("calculate.tod"), "rgba(255, 170, 64, 0.88)");
    const stepOverrideHighlight = (() => {
      if (!state.calculateAltitudeOverrides?.size) return "";
      const byLeg = new Map();
      samples.forEach((sample) => {
        if (!sample.hasStepOverride || !state.calculateAltitudeOverrides.has(sample.profileLegKey)) return;
        const entry = byLeg.get(sample.profileLegKey) || { points: [], altFt: state.calculateAltitudeOverrides.get(sample.profileLegKey) };
        entry.points.push({ x: xForDistance(sample.distanceNm), y: yForAltitude(sample.altitudeFt) });
        byLeg.set(sample.profileLegKey, entry);
      });
      const pieces = [];
      byLeg.forEach((entry) => {
        if (entry.points.length < 2) return;
        const d = svgPathForProfile(entry.points, "y");
        const mid = entry.points[Math.floor(entry.points.length / 2)];
        const flText = `FL${Math.round(entry.altFt / 100)}`;
        pieces.push(`<path d="${d}" fill="none" stroke="#38bdf8" stroke-width="2.1" stroke-dasharray="5 3" stroke-linecap="round" />`);
        pieces.push(`<rect x="${(mid.x - 20).toFixed(1)}" y="${Math.max(plot.top + 3, mid.y - 18).toFixed(1)}" width="40" height="13" rx="3" fill="rgba(14, 116, 168, 0.88)" />`);
        pieces.push(svgText(mid.x, Math.max(plot.top + 12, mid.y - 9), flText, { fill: "#ffffff", size: 7.2, weight: 820 }));
      });
      return pieces.join("");
    })();
    const telemetryOverlay = (() => {
      const projected = projectTelemetryOntoRoute(state.liveTelemetry, profile);
      if (!projected) return "";
      const ax = xForDistance(projected.distanceNm);
      const ay = yForAltitude(projected.altitudeFt);
      if (ax < plot.left - 4 || ax > width - plot.right + 4) return "";
      const clampedX = clampNumber(ax, plot.left, width - plot.right);
      const clampedY = clampNumber(ay, plot.top + 4, mainBottom - 4);
      const flLabel = projected.altitudeFt >= 10000
        ? `FL${String(Math.round(projected.altitudeFt / 100)).padStart(3, "0")}`
        : `${Math.round(projected.altitudeFt)}ft`;
      const devSign = projected.altDevFt >= 0 ? "+" : "-";
      const devAbs = Math.abs(projected.altDevFt);
      const devLabel = devAbs >= 50 ? ` Δ${devSign}${devAbs}ft` : "";
      const todLabel = projected.distToTodNm > 0
        ? ` · TOD ${projected.distToTodNm}NM`
        : "";
      const badgeText = `${flLabel}${devLabel}${todLabel}`;
      const badgeW = clampNumber(badgeText.length * 4.9 + 14, 72, Math.min(200, plotWidth - 12));
      const badgeH = 16;
      const badgeX = clampNumber(clampedX + 10 + badgeW > width - plot.right ? clampedX - badgeW - 10 : clampedX + 10, plot.left + 4, Math.max(plot.left + 4, width - plot.right - badgeW - 4));
      const badgeY = clampNumber(clampedY - 22 < plot.top + 4 ? clampedY + 8 : clampedY - 22, plot.top + 4, Math.max(plot.top + 4, mainBottom - badgeH - 4));
      const isDay = document.documentElement.dataset.theme === "day";
      const badgeFill = isDay ? "rgba(15, 42, 66, 0.92)" : "rgba(12, 26, 44, 0.94)";
      const badgeStroke = Math.abs(projected.altDevFt) > 1000 ? "#fbbf24" : "#38bdf8";
      return `
        <g class="calculate-telemetry-layer" pointer-events="none">
          <line x1="${plot.left}" y1="${clampedY.toFixed(1)}" x2="${(width - plot.right).toFixed(1)}" y2="${clampedY.toFixed(1)}" stroke="${badgeStroke}" stroke-width="0.95" stroke-opacity="0.65" stroke-dasharray="4 3" />
          <line x1="${clampedX.toFixed(1)}" y1="${clampedY.toFixed(1)}" x2="${clampedX.toFixed(1)}" y2="${mainBottom.toFixed(1)}" stroke="${badgeStroke}" stroke-width="0.85" stroke-opacity="0.45" stroke-dasharray="2 3" />
          <circle cx="${clampedX.toFixed(1)}" cy="${clampedY.toFixed(1)}" r="7.5" fill="${badgeStroke}" opacity="0.22" />
          <polygon points="${clampedX.toFixed(1)},${(clampedY - 5.2).toFixed(1)} ${(clampedX + 5.2).toFixed(1)},${clampedY.toFixed(1)} ${clampedX.toFixed(1)},${(clampedY + 5.2).toFixed(1)} ${(clampedX - 5.2).toFixed(1)},${clampedY.toFixed(1)}" fill="${badgeStroke}" stroke="#ffffff" stroke-width="1.25" />
          <rect x="${badgeX.toFixed(1)}" y="${badgeY.toFixed(1)}" width="${badgeW.toFixed(1)}" height="${badgeH}" rx="4" fill="${badgeFill}" stroke="${badgeStroke}" stroke-width="0.9" />
          ${svgText(badgeX + badgeW / 2, badgeY + 10.6, badgeText, { fill: "#f0f9ff", size: width < 420 ? 6.6 : 7.4, weight: 820 })}
        </g>
      `;
    })();
    const showConstraintLabels = (state.calculateProfileZoom || 1) >= 2.4;
    let lastConstraintLabelX = -Infinity;
    const constraintMarkers = profile.constraints.map((constraint) => {
      const x = xForDistance(constraint.distanceNm);
      if (x < plot.left || x > width - plot.right) {
        return "";
      }
      const sample = nearestProfileSample(profile.samples, constraint.distanceNm);
      const referenceFt = Number.isFinite(constraint.minFt)
        ? constraint.minFt
        : (Number.isFinite(constraint.maxFt) ? constraint.maxFt : sample?.altitudeFt || 0);
      const yMin = yForAltitude(clampNumber(Number.isFinite(constraint.minFt) ? constraint.minFt : referenceFt, 0, altitudeMaxFt));
      const yMax = yForAltitude(clampNumber(Number.isFinite(constraint.maxFt) ? constraint.maxFt : referenceFt, 0, altitudeMaxFt));
      const yTop = Math.min(yMin, yMax);
      const yBottom = Math.max(yMin, yMax);
      const canLabel = showConstraintLabels && constraint.ident && x - lastConstraintLabelX >= 62;
      if (canLabel) {
        lastConstraintLabelX = x;
      }
      const labelAnchor = x > width - plot.right - 82 ? "end" : "start";
      const labelX = labelAnchor === "end" ? x - 7 : x + 7;
      let glyph = "";
      if (constraint.kind === "between" && yBottom - yTop >= 2) {
        glyph = `
          <line x1="${x.toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${x.toFixed(1)}" y2="${yBottom.toFixed(1)}" stroke="${colors.constraint}" stroke-width="0.82" />
          <line x1="${(x - 3.2).toFixed(1)}" y1="${yTop.toFixed(1)}" x2="${(x + 3.2).toFixed(1)}" y2="${yTop.toFixed(1)}" stroke="${colors.constraint}" stroke-width="0.82" />
          <line x1="${(x - 3.2).toFixed(1)}" y1="${yBottom.toFixed(1)}" x2="${(x + 3.2).toFixed(1)}" y2="${yBottom.toFixed(1)}" stroke="${colors.constraint}" stroke-width="0.82" />
        `;
      } else if (constraint.kind === "above") {
        glyph = `
          <line x1="${(x - 3.2).toFixed(1)}" y1="${yMin.toFixed(1)}" x2="${(x + 3.2).toFixed(1)}" y2="${yMin.toFixed(1)}" stroke="${colors.constraint}" stroke-width="0.82" />
          <path d="M${x.toFixed(1)} ${yMin.toFixed(1)} L${x.toFixed(1)} ${(yMin - 5.5).toFixed(1)} M${(x - 2).toFixed(1)} ${(yMin - 3.4).toFixed(1)} L${x.toFixed(1)} ${(yMin - 5.5).toFixed(1)} L${(x + 2).toFixed(1)} ${(yMin - 3.4).toFixed(1)}" fill="none" stroke="${colors.constraint}" stroke-width="0.82" stroke-linecap="round" stroke-linejoin="round" />
        `;
      } else if (constraint.kind === "below") {
        glyph = `
          <line x1="${(x - 3.2).toFixed(1)}" y1="${yMax.toFixed(1)}" x2="${(x + 3.2).toFixed(1)}" y2="${yMax.toFixed(1)}" stroke="${colors.constraint}" stroke-width="0.82" />
          <path d="M${x.toFixed(1)} ${yMax.toFixed(1)} L${x.toFixed(1)} ${(yMax + 5.5).toFixed(1)} M${(x - 2).toFixed(1)} ${(yMax + 3.4).toFixed(1)} L${x.toFixed(1)} ${(yMax + 5.5).toFixed(1)} L${(x + 2).toFixed(1)} ${(yMax + 3.4).toFixed(1)}" fill="none" stroke="${colors.constraint}" stroke-width="0.82" stroke-linecap="round" stroke-linejoin="round" />
        `;
      } else {
        const exactY = (yMin + yMax) / 2;
        glyph = `
          <line x1="${(x - 3.8).toFixed(1)}" y1="${exactY.toFixed(1)}" x2="${(x + 3.8).toFixed(1)}" y2="${exactY.toFixed(1)}" stroke="${colors.constraint}" stroke-width="0.82" />
          <path d="M${x.toFixed(1)} ${(exactY - 1.8).toFixed(1)} L${(x + 1.8).toFixed(1)} ${exactY.toFixed(1)} L${x.toFixed(1)} ${(exactY + 1.8).toFixed(1)} L${(x - 1.8).toFixed(1)} ${exactY.toFixed(1)} Z" fill="${colors.constraint}" />
        `;
      }
      return `
        <g opacity="0.76">${glyph}</g>
        ${canLabel ? svgText(labelX, Math.max(plot.top + 9, yTop - 4), `${constraint.ident} ${constraint.label}`, { fill: colors.constraint, size: 6.7, anchor: labelAnchor, weight: 780 }) : ""}
      `;
    }).join("");

    svg.innerHTML = `
      <defs>
        <clipPath id="calculateWeatherMainClip">
          <rect x="${plot.left}" y="${plot.top}" width="${Math.max(1, plotWidth)}" height="${Math.max(1, plotHeight)}" />
        </clipPath>
        <clipPath id="calculateTerrainClip">
          <rect x="${terrainPlot.left}" y="${terrainPlot.top}" width="${Math.max(1, terrainPlot.right - terrainPlot.left)}" height="${Math.max(1, terrainPlot.bottom - terrainPlot.top)}" />
        </clipPath>
        <clipPath id="calculatePrecipClip">
          <rect x="${precipPlot.left}" y="${precipPlot.top}" width="${Math.max(1, precipPlot.right - precipPlot.left)}" height="${Math.max(1, precipPlot.bottom - precipPlot.top)}" />
        </clipPath>
        <filter id="calculateCloudSoftBlur" x="-8%" y="-12%" width="116%" height="124%">
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
        <filter id="calculateRainSoftGlow" x="-12%" y="-18%" width="124%" height="136%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="0.22" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id="calculateTerrainGradient" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${colors.terrainHigh}" />
          <stop offset="48%" stop-color="${colors.terrainMid}" />
          <stop offset="100%" stop-color="${colors.terrainLow}" />
        </linearGradient>
      </defs>
      ${legend.join("")}
      ${grid.join("")}
      <g clip-path="url(#calculateWeatherMainClip)">
        ${cloudLayer}
        ${windLayer}
        ${waitingForOnlineWeather ? svgText(plot.left + 12, plot.top + 18, t("calculate.weatherLoading"), { fill: colors.muted, size: width < 420 ? 7.2 : 8.2, anchor: "start", weight: 780 }) : ""}
        ${plannedPath ? `<path d="${plannedPath}" fill="none" stroke="${colors.route}" stroke-width="1.24" stroke-linecap="round" stroke-linejoin="round" />` : ""}
        ${stepOverrideHighlight}
        ${tocMarker}
        ${todMarker}
        ${constraintMarkers}
        ${legMarkers}
        ${adjustablePointMarkers}
        ${telemetryOverlay}
      </g>
      <line x1="${plot.left}" y1="${plot.top}" x2="${plot.left}" y2="${mainBottom}" stroke="${colors.axis}" stroke-width="1.05" />
      <line x1="${plot.left}" y1="${mainBottom}" x2="${width - plot.right}" y2="${mainBottom}" stroke="${colors.axis}" stroke-width="0.95" />
      <line x1="${width - plot.right}" y1="${plot.top}" x2="${width - plot.right}" y2="${mainBottom}" stroke="${colors.axis}" stroke-width="0.85" />
      <line x1="${terrainPlot.left}" y1="${terrainPlot.top}" x2="${terrainPlot.left}" y2="${terrainPlot.bottom}" stroke="${colors.axis}" stroke-width="0.78" />
      <line x1="${terrainPlot.left}" y1="${terrainPlot.bottom}" x2="${terrainPlot.right}" y2="${terrainPlot.bottom}" stroke="${colors.axis}" stroke-width="0.85" />
      <g clip-path="url(#calculateTerrainClip)">
        ${terrainArea ? `<path d="${terrainArea}" fill="url(#calculateTerrainGradient)" opacity="0.92" />` : ""}
        ${terrainPath ? `<path d="${terrainPath}" fill="none" stroke="${colors.terrainStroke}" stroke-width="1.05" stroke-linejoin="round" />` : ""}
      </g>
      ${svgText(terrainPlot.left - 7, terrainPlot.top - 5, t("calculate.axis.altitude"), { fill: colors.muted, size: width < 420 ? 5.9 : 6.8, anchor: "end", weight: 760 })}
      <line x1="${terrainPlot.left - 3}" y1="${terrainPlot.top}" x2="${terrainPlot.left}" y2="${terrainPlot.top}" stroke="${colors.axis}" stroke-width="0.72" />
      <line x1="${terrainPlot.left - 3}" y1="${yForTerrain(terrainMidFt).toFixed(1)}" x2="${terrainPlot.left}" y2="${yForTerrain(terrainMidFt).toFixed(1)}" stroke="${colors.axis}" stroke-width="0.72" />
      <line x1="${terrainPlot.left - 3}" y1="${terrainPlot.bottom}" x2="${terrainPlot.left}" y2="${terrainPlot.bottom}" stroke="${colors.axis}" stroke-width="0.72" />
      ${svgText(terrainPlot.left - 5, terrainPlot.top + 2.5, formatTerrainTick(terrainMaxFt), { fill: colors.muted, size: width < 420 ? 6.0 : 6.8, anchor: "end", weight: 700 })}
      ${svgText(terrainPlot.left - 5, yForTerrain(terrainMidFt) + 2.5, formatTerrainTick(terrainMidFt), { fill: colors.muted, size: width < 420 ? 6.0 : 6.8, anchor: "end", weight: 700 })}
      ${svgText(terrainPlot.left - 5, terrainPlot.bottom + 2.5, "0", { fill: colors.muted, size: width < 420 ? 6.0 : 6.8, anchor: "end", weight: 700 })}
      <line x1="${precipPlot.left}" y1="${precipPlot.bottom}" x2="${precipPlot.right}" y2="${precipPlot.bottom}" stroke="${colors.axis}" stroke-width="0.75" />
      <g clip-path="url(#calculatePrecipClip)">
        ${rainLayer}
      </g>
      ${svgText(plot.left - 8, precipPlot.bottom - 1, t("calculate.axis.precip"), { fill: colors.muted, size: width < 420 ? 6.4 : 7.4, anchor: "end", weight: 760 })}
      ${svgText(plot.left, footerY, t("calculate.stats.totalDistance", { value: Math.round(profile.totalDistanceNm).toLocaleString("en-US") }), { fill: colors.label, size: width < 420 ? 7.4 : 8.4, anchor: "start", weight: 780 })}
      ${svgText(width / 2, footerY, t("calculate.stats.totalTime", { value: formatReadableDuration(profile.totalTimeMinutes) }), { fill: colors.label, size: width < 420 ? 7.4 : 8.4, weight: 780 })}
      ${svgText(width - plot.right, footerY, t("calculate.stats.avgCruise", { value: avgCruiseFl }), { fill: colors.label, size: width < 420 ? 7.4 : 8.4, anchor: "end", weight: 780 })}
      <g class="calculate-cursor-layer" pointer-events="none">
        <line class="calculate-cursor-line" x1="0" y1="${plot.top}" x2="0" y2="${precipPlot.bottom}" stroke="${colors.axis}" stroke-width="1" stroke-dasharray="3 3" style="display:none" />
        <circle class="calculate-cursor-dot" cx="0" cy="0" r="3.2" fill="${colors.route}" stroke="${colors.point}" stroke-width="1.2" style="display:none" />
      </g>
    `;
    weatherCursorLine = svg.querySelector(".calculate-cursor-line");
    weatherCursorDot = svg.querySelector(".calculate-cursor-dot");
  }

  function renderCalculateSpeedProfile(profile) {
    const svg = elements.calcSpeedProfileSvg;
    if (!svg) {
      return;
    }
    if (!profile?.samples?.length) {
      state.calculateSpeedLayout = null;
      speedCursorLine = null;
      speedCursorDot = null;
      svg.innerHTML = `<text x="50%" y="50%" fill="rgba(190,205,220,.78)" font-size="${Math.max(1, 13 - deviceFontSizeReductionPx())}" font-weight="780" text-anchor="middle">${escapeHtml(t("calculate.statusNoRoute"))}</text>`;
      return;
    }
    const colors = calculateChartColors();
    const chartElement = svg.parentElement || svg;
    const rect = chartElement.getBoundingClientRect();
    const width = Math.max(1, Math.round(svg.clientWidth || chartElement.clientWidth || rect.width || 760));
    const height = Math.max(1, Math.round(svg.clientHeight || chartElement.clientHeight || rect.height || 250));
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    const plot = {
      left: Math.round(clampNumber(width * 0.085, 45, 64)),
      right: Math.round(clampNumber(width * 0.08, 42, 58)),
      top: 38,
      bottom: 58,
    };
    const plotWidth = width - plot.left - plot.right;
    const plotHeight = height - plot.top - plot.bottom;
    const { viewport, samples } = visibleCalculateSamples(profile);
    const xForDistance = (distanceNm) => plot.left + ((distanceNm - viewport.start) / Math.max(1, viewport.end - viewport.start)) * plotWidth;
    let maxGroundSpeed = 0;
    let maxAbsVerticalSpeed = 0;
    let sumGroundSpeed = 0;
    let maxDescentRate = 0;
    for (const sample of samples) {
      const gs = Number(sample.groundSpeedKt) || 0;
      const vs = Number(sample.verticalSpeedFpm) || 0;
      sumGroundSpeed += gs;
      if (gs > maxGroundSpeed) maxGroundSpeed = gs;
      if (Math.abs(vs) > maxAbsVerticalSpeed) maxAbsVerticalSpeed = Math.abs(vs);
      if (vs < maxDescentRate) maxDescentRate = vs;
    }
    const speedMax = Math.max(500, Math.ceil(maxGroundSpeed / 50) * 50);
    const yForSpeed = (speed) => plot.top + (1 - speed / speedMax) * plotHeight;
    const vsMax = clampNumber(Math.ceil(Math.max(3000, maxAbsVerticalSpeed) / 500) * 500, 3000, 4000);
    const yForVS = (vs) => plot.top + (1 - ((clampNumber(vs, -vsMax, vsMax) + vsMax) / (vsMax * 2))) * plotHeight;
    state.calculateSpeedLayout = { width, height, plot, viewport, xForDistance, yForSpeed };
    const grid = [];
    for (let speed = 0; speed <= speedMax; speed += 100) {
      const y = yForSpeed(speed);
      grid.push(`<line x1="${plot.left}" y1="${y.toFixed(1)}" x2="${(width - plot.right).toFixed(1)}" y2="${y.toFixed(1)}" stroke="${colors.grid}" stroke-width="0.72" />`);
      grid.push(svgText(plot.left - 8, y + 4, String(speed), { fill: colors.label, size: width < 420 ? 8.8 : 9.7, anchor: "end", weight: 720 }));
    }
    const vsTicks = vsMax <= 3000
      ? [-3000, -1000, 0, 1000, 3000]
      : [-4000, -2000, 0, 2000, 4000];
    vsTicks.forEach((vs) => {
      const y = yForVS(vs);
      grid.push(`<line x1="${plot.left}" y1="${y.toFixed(1)}" x2="${(width - plot.right).toFixed(1)}" y2="${y.toFixed(1)}" stroke="${vs === 0 ? "rgba(255, 145, 104, 0.32)" : colors.grid}" stroke-width="${vs === 0 ? "1.05" : "0.72"}" stroke-dasharray="${vs === 0 ? "5 4" : "none"}" />`);
      grid.push(svgText(width - plot.right + 8, y + 4, String(vs), { fill: vs === 0 ? colors.vs : colors.label, size: width < 420 ? 8.5 : 9.3, anchor: "start", weight: 720 }));
    });
    const xTickCount = Math.round(clampNumber(plotWidth / 140 + 1, 3, 7));
    for (let index = 0; index < xTickCount; index += 1) {
      const ratio = index / Math.max(1, xTickCount - 1);
      const distance = viewport.start + ratio * (viewport.end - viewport.start);
      const x = xForDistance(distance);
      grid.push(`<line x1="${x.toFixed(1)}" y1="${plot.top}" x2="${x.toFixed(1)}" y2="${(height - plot.bottom).toFixed(1)}" stroke="${colors.grid}" stroke-width="0.72" />`);
      grid.push(svgText(x, height - 39, `${Math.round(distance)}`, { fill: colors.label, size: width < 420 ? 7.6 : 8.8, weight: 720 }));
    }
    const speedPoints = samples.map((sample) => ({ x: xForDistance(sample.distanceNm), y: yForSpeed(sample.groundSpeedKt) }));
    const speedPath = svgPathForProfile(speedPoints, "y");
    const speedArea = speedPath
      ? `${speedPath} L${xForDistance(samples.at(-1).distanceNm).toFixed(1)} ${(height - plot.bottom).toFixed(1)} L${xForDistance(samples[0].distanceNm).toFixed(1)} ${(height - plot.bottom).toFixed(1)} Z`
      : "";
    const vsPath = svgPathForProfile(samples.map((sample) => ({ x: xForDistance(sample.distanceNm), y: yForVS(sample.verticalSpeedFpm) })), "y");
    const avgGroundSpeed = sumGroundSpeed / Math.max(1, samples.length);
    const legendY = 17;
    const legendCenter = width / 2;
    svg.innerHTML = `
      <defs>
        <clipPath id="calculateSpeedMainClip">
          <rect x="${plot.left}" y="${plot.top}" width="${Math.max(1, plotWidth)}" height="${Math.max(1, plotHeight)}" />
        </clipPath>
        <linearGradient id="calculateSpeedFillGradient" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${colors.speed}" stop-opacity="0.24" />
          <stop offset="70%" stop-color="${colors.speed}" stop-opacity="0.12" />
          <stop offset="100%" stop-color="${colors.speed}" stop-opacity="0.035" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="${width}" height="${height}" fill="transparent" />
      <line x1="${(legendCenter - 88).toFixed(1)}" y1="${legendY}" x2="${(legendCenter - 64).toFixed(1)}" y2="${legendY}" stroke="${colors.speed}" stroke-width="1.8" />
      ${svgText(legendCenter - 42, legendY + 3, t("calculate.legend.gs"), { fill: colors.muted, size: width < 420 ? 7.4 : 8.5, weight: 780 })}
      <line x1="${(legendCenter + 28).toFixed(1)}" y1="${legendY}" x2="${(legendCenter + 52).toFixed(1)}" y2="${legendY}" stroke="${colors.vs}" stroke-width="1.45" />
      ${svgText(legendCenter + 88, legendY + 3, t("calculate.legend.vs"), { fill: colors.muted, size: width < 420 ? 7.4 : 8.5, weight: 780 })}
      ${grid.join("")}
      <g clip-path="url(#calculateSpeedMainClip)">
        ${speedArea ? `<path d="${speedArea}" fill="url(#calculateSpeedFillGradient)" />` : ""}
        ${speedPath ? `<path d="${speedPath}" fill="none" stroke="${colors.speed}" stroke-width="1.45" stroke-linejoin="round" stroke-linecap="round" />` : ""}
        ${vsPath ? `<path d="${vsPath}" fill="none" stroke="${colors.vs}" stroke-width="1.25" stroke-linejoin="round" stroke-linecap="round" />` : ""}
      </g>
      <line x1="${plot.left}" y1="${plot.top}" x2="${plot.left}" y2="${height - plot.bottom}" stroke="${colors.axis}" stroke-width="1.05" />
      <line x1="${plot.left}" y1="${height - plot.bottom}" x2="${width - plot.right}" y2="${height - plot.bottom}" stroke="${colors.axis}" stroke-width="1.05" />
      ${svgText(plot.left, plot.top - 8, t("calculate.axis.gs"), { fill: colors.label, size: width < 420 ? 8.2 : 9.4, anchor: "start", weight: 820 })}
      ${svgText(width - plot.right, plot.top - 8, t("calculate.axis.vs"), { fill: colors.vs, size: width < 420 ? 8.2 : 9.4, anchor: "end", weight: 820 })}
      ${svgText(width / 2, height - 23, t("calculate.axis.distance"), { fill: colors.label, size: width < 420 ? 8 : 9.5, weight: 820 })}
      ${svgText(plot.left, height - 6, t("calculate.stats.avgGs", { value: Math.round(avgGroundSpeed) }), { fill: colors.label, size: width < 420 ? 7.4 : 8.4, anchor: "start", weight: 780 })}
      ${svgText(width / 2, height - 6, t("calculate.stats.maxGs", { value: Math.round(maxGroundSpeed) }), { fill: colors.label, size: width < 420 ? 7.4 : 8.4, weight: 780 })}
      ${svgText(width - plot.right, height - 6, t("calculate.stats.minVs", { value: Math.round(maxDescentRate) }), { fill: colors.label, size: width < 420 ? 7.4 : 8.4, anchor: "end", weight: 780 })}
      <g class="calculate-cursor-layer" pointer-events="none">
        <line class="calculate-cursor-line" x1="0" y1="${plot.top}" x2="0" y2="${height - plot.bottom}" stroke="${colors.axis}" stroke-width="1" stroke-dasharray="3 3" style="display:none" />
        <circle class="calculate-cursor-dot" cx="0" cy="0" r="3.2" fill="${colors.speed}" stroke="${colors.point}" stroke-width="1.2" style="display:none" />
      </g>
    `;
    speedCursorLine = svg.querySelector(".calculate-cursor-line");
    speedCursorDot = svg.querySelector(".calculate-cursor-dot");
  }

  function routeAirportCode(side, profile) {
    if (profile.planDirty) {
      return profile.route.points.at(side === "departure" ? 0 : -1)?.ident || "----";
    }
    const airport = side === "departure" ? state.departureAirport : state.arrivalAirport;
    return airport?.airport_iata_identifier || airport?.airport_identifier || elements[`${side}Input`]?.value?.trim()?.toUpperCase() || "----";
  }

  function renderCalculateFuel(profile, breakdown) {
    if (!elements.calcFuelBrief || !elements.calcFuelSummary) {
      return;
    }
    if (!profile) {
      elements.calcFuelSummary.textContent = t("calculate.fuelSummaryInitial");
      elements.calcFuelBrief.textContent = `PLANNED FUEL\n------------------------------\n${t("calculate.noFuel")}`;
      return;
    }
    const aircraft = profile.aircraft;
    const {
      tripFuel,
      contFuel,
      altnInfo,
      alternateFuel,
      alternateTime,
      finalReserveFuel,
      taxiFuel,
      requiredOffFuel,
      requiredBlockFuel,
    } = breakdown;
    const altnArptCode = altnInfo.hasAlternate ? altnInfo.code : "EST";
    const blockFuel = profile.blockFuelKg;
    const offFuel = Math.max(0, blockFuel - taxiFuel);
    const zfw = profile.zfwKg;
    const estimatedTow = zfw + offFuel;
    const estimatedLaw = zfw + Math.max(0, offFuel - tripFuel);
    const extraFuel = Math.max(0, blockFuel - requiredBlockFuel);
    const fuelShortfall = Math.max(0, requiredBlockFuel - blockFuel);
    const dest = routeAirportCode("arrival", profile);
    const dep = routeAirportCode("departure", profile);
    const tripTime = profile.totalTimeMinutes;
    const contTime = 15;
    const finalReserveTime = 30;
    const minTakeoffTime = tripTime + contTime + alternateTime + finalReserveTime;
    const cruiseBurnRateKgH = Math.max(
      1,
      tripTime > 10 && tripFuel > 0 ? (tripFuel / (tripTime / 60)) : aircraft.baseFuelKgH,
    );
    const extraTime = extraFuel > 0 ? (extraFuel / cruiseBurnRateKgH) * 60 : 0;
    const takeoffFuelTime = offFuel >= requiredOffFuel
      ? minTakeoffTime + extraTime
      : (offFuel / Math.max(1, requiredOffFuel)) * minTakeoffTime;
    const windCode = `${profile.avgWindComponentKt >= 0 ? "P" : "M"}${String(Math.round(Math.abs(profile.avgWindComponentKt))).padStart(3, "0")}`;
    const isaCode = `${profile.avgIsaDeviationC >= 0 ? "P" : "M"}${String(Math.round(Math.abs(profile.avgIsaDeviationC))).padStart(3, "0")}`;
    const line = (label, arpt, fuel, time, roundUp = false) => (
      `${label.padEnd(15, " ")}${String(arpt || "").padEnd(7, " ")}${formatBriefWeight(fuel, 8, roundUp)}  ${formatFuelTime(time)}`
    );
    const compactWeight = (kg, roundUp = false) => formatBriefWeight(kg, 6, roundUp);
    const compactLine = (label, arpt, fuel, time, roundUp = false) => (
      `${label.padEnd(11, " ")}${String(arpt || "").padEnd(5, " ")}${compactWeight(fuel, roundUp)} ${formatFuelTime(time)}`
    );
    const unitLabel = currentWeightUnit().toUpperCase();
    const leftLines = [
      "          PLANNED FUEL",
      "------------------------------",
      "FUEL           ARPT      FUEL  TIME",
      "------------------------------",
      line("TRIP", dest, tripFuel, tripTime),
      line("CONT 15 MIN", "", contFuel, contTime),
      line("ALTN", altnArptCode, alternateFuel, alternateTime),
      line("FINRES", "", finalReserveFuel, finalReserveTime),
      "------------------------------",
      line("MINIMUM T/OFF", "", requiredOffFuel, minTakeoffTime, true),
      "------------------------------",
      line("EXTRA", "", extraFuel, extraTime),
      "------------------------------",
      line("T/OFF FUEL", "", offFuel, takeoffFuelTime),
      line("TAXI", dep, taxiFuel, 20),
      "------------------------------",
      line("BLOCK FUEL", dep, blockFuel, ""),
      fuelShortfall > 0 ? `FUEL SHORT      ${formatBriefWeight(fuelShortfall, 8, true)}  ${t("calculate.fuel.shortfall")}` : null,
      "PIC EXTRA       .....",
      "TOTAL FUEL      .....",
      "REASON FOR PIC EXTRA ..........",
      "------------------------------",
    ].filter((lineText) => lineText !== null);
    const rightLines = [
      `UNITS      ${unitLabel}`,
      "",
      `MAXIMUM    TOW ${formatBriefWeight(aircraft.mtowKg)}  LAW ${formatBriefWeight(aircraft.mlwKg)}`,
      `           ZFW ${formatBriefWeight(aircraft.zfwKg)}  AVG W/C ${windCode}`,
      `ESTIMATED  TOW ${formatBriefWeight(estimatedTow)}  LAW ${formatBriefWeight(estimatedLaw)}`,
      `           ZFW ${formatBriefWeight(zfw)}  AVG ISA ${isaCode}`,
      "",
      "------------------------------",
      "FMC INFO:",
      `FINRES+ALTN       ${formatBriefWeight(finalReserveFuel + alternateFuel)}`,
      `TRIP+TAXI         ${formatBriefWeight(tripFuel + taxiFuel)}`,
      "",
      `MODEL: ${aircraft.code}  CI ${currentCostIndex()}`,
      `${formatMach(state.calculateCruiseMach || aircraft.econMach)} / ${formatFlightLevelFromFeet(state.calculateCruiseAltitudeFt)}`,
      ...(altnInfo.hasAlternate ? [`ALTN: ${altnArptCode} (${Math.round(altnInfo.distanceNm)} NM)`] : []),
    ];
    const compactLeftLines = [
      "      PLANNED FUEL",
      "----------------------------",
      "FUEL        ARPT   FUEL TIME",
      "----------------------------",
      compactLine("TRIP", dest, tripFuel, tripTime),
      compactLine("CONT 15", "", contFuel, contTime),
      compactLine("ALTN", altnArptCode, alternateFuel, alternateTime),
      compactLine("FINRES", "", finalReserveFuel, finalReserveTime),
      "----------------------------",
      compactLine("MIN T/OFF", "", requiredOffFuel, minTakeoffTime, true),
      "----------------------------",
      compactLine("EXTRA", "", extraFuel, extraTime),
      "----------------------------",
      compactLine("T/OFF FUEL", "", offFuel, takeoffFuelTime),
      compactLine("TAXI", dep, taxiFuel, 20),
      "----------------------------",
      compactLine("BLOCK", dep, blockFuel, ""),
      fuelShortfall > 0 ? `SHORT        ${compactWeight(fuelShortfall, true)} ${t("calculate.fuel.shortfall")}` : null,
      "PIC EXTRA    .....",
      "TOTAL FUEL   .....",
      "PIC REASON   ..........",
      "----------------------------",
    ].filter((lineText) => lineText !== null);
    const compactRightLines = [
      `UNITS ${unitLabel}`,
      "",
      `MAX TOW ${compactWeight(aircraft.mtowKg).trim()} LAW ${compactWeight(aircraft.mlwKg).trim()}`,
      `MAX ZFW ${compactWeight(aircraft.zfwKg).trim()} W/C ${windCode}`,
      `EST TOW ${compactWeight(estimatedTow).trim()} LAW ${compactWeight(estimatedLaw).trim()}`,
      `EST ZFW ${compactWeight(zfw).trim()} ISA ${isaCode}`,
      "",
      "--------------------------",
      "FMC INFO:",
      `FINRES+ALTN ${compactWeight(finalReserveFuel + alternateFuel).trim()}`,
      `TRIP+TAXI   ${compactWeight(tripFuel + taxiFuel).trim()}`,
      "",
      `MODEL ${aircraft.code} CI ${currentCostIndex()}`,
      `${formatMach(state.calculateCruiseMach || aircraft.econMach)} ${formatFlightLevelFromFeet(state.calculateCruiseAltitudeFt)}`,
      ...(altnInfo.hasAlternate ? [`ALTN ${altnArptCode} ${Math.round(altnInfo.distanceNm)}NM`] : []),
    ];
    const briefWidth = elements.calcFuelBrief.clientWidth || elements.calcFuelBrief.getBoundingClientRect?.().width || 0;
    const stackedBrief = briefWidth > 0 && briefWidth < 286;
    const compactBrief = !stackedBrief && briefWidth > 0 && briefWidth < 520;
    let brief = "";
    if (stackedBrief) {
      brief = `${leftLines.join("\n")}\n\n${rightLines.join("\n")}`;
    } else if (compactBrief) {
      const leftColumnWidth = Math.max(28, ...compactLeftLines.map((item) => item.length));
      const briefRows = [];
      const rowCount = Math.max(compactLeftLines.length, compactRightLines.length);
      for (let index = 0; index < rowCount; index += 1) {
        briefRows.push(`${(compactLeftLines[index] || "").padEnd(leftColumnWidth, " ")}  ${compactRightLines[index] || ""}`.trimEnd());
      }
      brief = briefRows.join("\n");
    } else {
      const leftColumnWidth = Math.max(34, ...leftLines.map((item) => item.length));
      const briefRows = [];
      const rowCount = Math.max(leftLines.length, rightLines.length);
      for (let index = 0; index < rowCount; index += 1) {
        briefRows.push(`${(leftLines[index] || "").padEnd(leftColumnWidth, " ")}   ${rightLines[index] || ""}`.trimEnd());
      }
      brief = briefRows.join("\n");
    }
    elements.calcFuelBrief.textContent = brief;
    elements.calcFuelBrief.classList.toggle("is-stacked", stackedBrief);
    elements.calcFuelBrief.classList.toggle("is-compact", compactBrief);
    elements.calcFuelSummary.textContent = t("calculate.fuelSummary", {
      distance: Math.round(profile.totalDistanceNm),
      time: formatReadableDuration(profile.totalTimeMinutes),
      fuel: formatWeight(requiredOffFuel, { roundUp: true }),
    });
    updateCalculateWeightSummary(profile);
  }

  function nearestCalculateSampleFromEvent(event, layout, profile) {
    if (!layout || !profile?.samples?.length) {
      return null;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const x = rect.width > 0
      ? ((event.clientX - rect.left) / rect.width) * layout.width
      : layout.plot.left;
    const distanceNm = layout.viewport.start + ((x - layout.plot.left) / Math.max(1, layout.width - layout.plot.left - layout.plot.right)) * (layout.viewport.end - layout.viewport.start);
    return nearestProfileSample(profile.samples, distanceNm);
  }

  function updateCalculateCursorOverlay(sample) {
    const weatherLayout = state.calculateWeatherLayout;
    if (weatherCursorLine && weatherCursorDot && weatherLayout && sample) {
      const wx = weatherLayout.xForDistance(sample.distanceNm);
      const wy = weatherLayout.yForAltitude(sample.altitudeFt);
      const inWeatherBounds = wx >= weatherLayout.plot.left && wx <= weatherLayout.width - weatherLayout.plot.right;
      weatherCursorLine.style.display = inWeatherBounds ? "" : "none";
      weatherCursorDot.style.display = inWeatherBounds ? "" : "none";
      if (inWeatherBounds) {
        weatherCursorLine.setAttribute("x1", wx.toFixed(1));
        weatherCursorLine.setAttribute("x2", wx.toFixed(1));
        weatherCursorDot.setAttribute("cx", wx.toFixed(1));
        weatherCursorDot.setAttribute("cy", wy.toFixed(1));
      }
    }
    const speedLayout = state.calculateSpeedLayout;
    if (speedCursorLine && speedCursorDot && speedLayout && sample) {
      const sx = speedLayout.xForDistance(sample.distanceNm);
      const sy = speedLayout.yForSpeed(sample.groundSpeedKt);
      const inSpeedBounds = sx >= speedLayout.plot.left && sx <= speedLayout.width - speedLayout.plot.right;
      speedCursorLine.style.display = inSpeedBounds ? "" : "none";
      speedCursorDot.style.display = inSpeedBounds ? "" : "none";
      if (inSpeedBounds) {
        speedCursorLine.setAttribute("x1", sx.toFixed(1));
        speedCursorLine.setAttribute("x2", sx.toFixed(1));
        speedCursorDot.setAttribute("cx", sx.toFixed(1));
        speedCursorDot.setAttribute("cy", sy.toFixed(1));
      }
    }
  }

  function updateCalculateReadouts(sample) {
    const profile = state.calculateProfileData;
    if (!profile?.samples?.length) {
      if (elements.calcWeatherReadout) {
        elements.calcWeatherReadout.textContent = t("calculate.weatherReadoutEmpty");
      }
      if (elements.calcSpeedReadout) {
        elements.calcSpeedReadout.textContent = "--";
      }
      return;
    }
    const target = sample || profile.samples[Math.floor(profile.samples.length / 2)];
    if (elements.calcWeatherReadout) {
      if (state.calculateOnlineWeatherPending) {
        elements.calcWeatherReadout.textContent = t("calculate.weatherReadoutPending");
      } else {
        const baseReadout = t("calculate.weatherReadout", {
          distance: Math.round(target.distanceNm),
          flightLevel: Math.round(target.altitudeFt / 100),
          wind: Math.round(target.windSpeedKt),
          component: formatSignedWindComponent(target.tailwindKt),
          crosswind: Math.round(Math.abs(target.crosswindKt || 0)),
          cloud: Number.isFinite(target.cloud) ? Math.round(target.cloud) : "—",
          rain: Number.isFinite(target.rainMmH) ? target.rainMmH.toFixed(1) : "—",
        });
        const oatVal = Number.isFinite(target.oatC)
          ? Math.round(target.oatC)
          : Math.round(isaStandardTempCAtAltitude(target.altitudeFt) + (Number(target.isaDeviationC) || 0));
        const isaDevRounded = Math.round(Number(target.isaDeviationC) || 0);
        const isaSign = isaDevRounded >= 0 ? "+" : "-";
        const tempTag = tr(
          "calculate.weatherTempTag",
          "OAT {oat}°C (ISA {sign}{dev}°C)",
          "OAT {oat}°C (ISA {sign}{dev}°C)",
          { oat: oatVal, sign: isaSign, dev: Math.abs(isaDevRounded) },
        );
        const estimate = target.temperatureMeasured ? "" : ` · ${t("calculate.source.localEstimate")}`;
        elements.calcWeatherReadout.textContent = `${baseReadout} · ${tempTag}${estimate}`;
      }
    }
    if (elements.calcSpeedReadout) {
      elements.calcSpeedReadout.textContent = t("calculate.speedReadout", {
        distance: Math.round(target.distanceNm),
        groundSpeed: Math.round(target.groundSpeedKt),
        verticalSpeed: Math.round(target.verticalSpeedFpm),
        phase: t(`calculate.phase${target.phase[0].toUpperCase()}${target.phase.slice(1)}`),
      });
    }
  }

  function updateCalculatePressureSummary(profile) {
    if (!elements.calcWeatherPressure) {
      return;
    }
    if (!profile?.weatherMeta?.points?.length) {
      elements.calcWeatherPressure.textContent = t("calculate.weatherPressureSummary", {
        departure: "--",
        arrival: "--",
      });
      return;
    }
    const points = profile.weatherMeta.points;
    const airports = profile.planDirty ? null : state.currentRouteAirports;
    const departureIdent = airports?.departure || profile.route.points[0]?.ident || "DEP";
    const arrivalIdent = airports?.arrival || profile.route.points.at(-1)?.ident || "ARR";
    const departure = points[0];
    const arrival = points.at(-1);
    elements.calcWeatherPressure.textContent = t("calculate.weatherPressureSummary", {
      departure: `${departureIdent} ${formatPressure(departure?.qnhHpa)}`,
      arrival: `${arrivalIdent} ${formatPressure(arrival?.qnhHpa)}`,
    });
  }

  function renderCalculatePanel() {
    syncCalculateControls();
    if (!isCalculateSectionVisible()) {
      // Plan and Settings can change the source or replace the route while
      // Calc is closed. Discard invalid results without starting new requests.
      syncTerrainSource();
      const newRoute = routeGeometry && routeGeometry.payload !== state.currentRoutePayload;
      const expired = state.calculateOnlineWeatherSignature
        && state.calculateOnlineWeatherSignature !== weatherRequestSignature(routeGeometry);
      if (newRoute || expired || navigator.onLine === false) {
        resetWeather();
        if (newRoute && calculateTerrainJobs.size) cancelCalculateTerrainGeneration();
        discardProfile();
      }
      if (state.calculateProfileData?.planDirty !== Boolean(state.planDirty)) discardProfile();
      return;
    }
    const profile = buildCalculateProfile();
    const breakdown = profile && computePlannedFuelBreakdown(profile);
    state.calculateProfileData = profile;
    context.onProfileChange?.();
    summary?.render(profile, {
      breakdown,
      aircraft: selectedCalculateAircraft(),
      weatherText: weatherOrigin(profile),
      terrainText: terrainOrigin(profile),
      planDirty: Boolean(state.planDirty),
      alternateRequested: Boolean(alternateInputCode()),
      unit: currentWeightUnit(),
      unitFactor: currentWeightUnit() === "kg" ? 1 : KG_TO_LB,
    });
    if (!profile) {
      updateCalculatePressureSummary(null);
      updateStepClimbHint(null);
      syncStepAltButtons();
      renderCalculateWeatherProfile(null);
      renderCalculateSpeedProfile(null);
      renderCalculateFuel(null);
      updateCalculateReadouts(null);
      return;
    }
    updateCalculatePressureSummary(profile);
    updateStepClimbHint(profile);
    syncStepAltButtons();
    renderCalculateWeatherProfile(profile);
    renderCalculateSpeedProfile(profile);
    renderCalculateFuel(profile, breakdown);
    const midpointNm = profile.totalDistanceNm * 0.5;
    const cruiseHeadwindSample = profile.samples
      .filter((sample) => sample.phase === "cruise" && Number(sample.tailwindKt) <= -1)
      .sort((left, right) => Math.abs(left.distanceNm - midpointNm) - Math.abs(right.distanceNm - midpointNm))[0];
    updateCalculateReadouts(cruiseHeadwindSample || nearestProfileSample(profile.samples, midpointNm));
  }

  function scheduleCalculateRender(delay = 0) {
    if (fillButton && fillButton.disabled !== Boolean(state.planDirty)) syncPlanActions();
    if (delay > 0) {
      if (!renderTimer) renderTimer = window.setTimeout(() => scheduleCalculateRender(), delay);
      return;
    }
    clearTimeout(renderTimer);
    renderTimer = 0;
    if (state.calculateResizeFrame) {
      window.cancelAnimationFrame(state.calculateResizeFrame);
    }
    state.calculateResizeFrame = window.requestAnimationFrame(() => {
      state.calculateResizeFrame = null;
      renderCalculatePanel();
    });
  }

  function ensureCalculateResizeObserver() {
    if (state.calculateResizeObserver || !window.ResizeObserver) {
      return;
    }
    const targets = new Set([
      elements.detailPanel,
      elements.calculateSection,
      elements.calcWeatherProfileSvg?.parentElement,
      elements.calcSpeedProfileSvg?.parentElement,
    ]);
    state.calculateResizeObserver = new ResizeObserver(() => {
      if (!isCalculateSectionVisible()) {
        return;
      }
      scheduleCalculateRender();
    });
    targets.forEach((target) => {
      if (target) {
        state.calculateResizeObserver.observe(target);
      }
    });
  }

  function handleCalculateWeatherPointer(event, { commit = false } = {}) {
    const profile = state.calculateProfileData;
    const sample = nearestCalculateSampleFromEvent(event, state.calculateWeatherLayout, profile);
    if (!sample) {
      return;
    }
    if (commit || event.pointerType !== "touch") {
      event.preventDefault();
    }
    updateCalculateReadouts(sample);
    updateCalculateCursorOverlay(sample);
    if (commit && !state.planDirty && !profile.planDirty && profile.route.payload === state.currentRoutePayload) {
      const targetLegKey = sample.profileLegKey || `leg:${sample.legIndex}`;
      const legHasCruise = Boolean(
        profile?.samples?.some((item) => item.profileLegKey === targetLegKey && item.phase === "cruise"),
      );
      if (!legHasCruise) {
        emitCalcToast(
          tr(
            "calculate.stepAltCruiseOnly",
            "仅包含巡航段的航段支持阶梯高度覆盖。",
            "Step-altitude overrides apply to legs with a cruise segment.",
          ),
          "info",
        );
        return;
      }
      const layout = state.calculateWeatherLayout;
      const altitudeMaxFt = layout?.altitudeMaxFt || 60000;
      const rect = event.currentTarget.getBoundingClientRect();
      const y = rect.height > 0
        ? ((event.clientY - rect.top) / rect.height) * layout.height
        : layout.plot.top;
      const rawAltitude = altitudeMaxFt * (1 - ((y - layout.plot.top) / Math.max(1, layout.height - layout.plot.top - layout.plot.bottom)));
      const aircraftCeiling = selectedCalculateAircraft()?.ceilingFt || altitudeMaxFt;
      const maxAllowedAlt = Math.min(altitudeMaxFt, aircraftCeiling);
      const roundedAltitude = Math.round(clampNumber(rawAltitude, sample.terrainFt + 1500, maxAllowedAlt) / 1000) * 1000;
      state.calculateAltitudeOverrides.set(targetLegKey, roundedAltitude);
      lastAppliedOverrideSnapshot = serializeAltitudeOverrides();
      syncStepAltButtons();
      scheduleCalculateRender();
    }
  }

  function resetCalculateProfileAdjustments() {
    if (!state.planDirty) {
      state.calculateAltitudeOverrides.clear();
      lastAppliedOverrideSnapshot = "";
    }
    state.calculateProfileFocusNm = null;
    state.calculateProfileZoom = 1;
    state.calculateProfilePanRatio = 0.5;
    stepAltEditMode = false;
    syncStepAltButtons();
    scheduleCalculateRender();
  }

  function retryWeather() {
    if (state.calculateOnlineWeatherPending
        || (!state.calculateOnlineWeatherError && !state.calculateOnlineWeather?.isOfflineSnapshot)) return;
    weatherRetryAfter = 0;
    scheduleCalculateRender();
  }

  function syncWeatherSourceButtons() {
    elements.calcWeatherSourceButtons.forEach(button => {
      const active = button.dataset.calcWeatherSource === state.calculateWeatherSource;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", String(active));
      button.tabIndex = active ? 0 : -1;
    });
  }

  function registerEvents() {
    fillButton = resolveEl("calcFillMinFuelBtn", "calcFillMinFuelBtn");
    if (fillButton) {
      fillNotice = document.createElement("div");
      fillNotice.id = "calcFillMinFuelNotice";
      fillNotice.setAttribute("role", "status");
      fillButton.after(fillNotice);
      fillButton.addEventListener("click", fillMinimumTakeoffFuel);
    }
    summary = createCalcSummary({
      elements, t, formatWeight, integrateProfile,
      formatDuration: minutes => formatFuelTime(minutes).replace(/(\d{2})$/, ":$1"),
      fuelBreakdown: computePlannedFuelBreakdown,
      fuelLimit: fuelMaxForZfwKg,
      levelLimit: cruiseAltitudeMaxFt,
    });
    window.addEventListener("online", () => {
      if (weatherRecoveryAttempted) return;
      weatherRecoveryAttempted = true;
      retryWeather();
    });
    window.addEventListener("offline", () => {
      weatherRecoveryAttempted = false;
      scheduleCalculateRender();
    });
    window.addEventListener("pagehide", cancelRoute);
    window.addEventListener("pageshow", event => {
      if (event.persisted) scheduleCalculateRender();
    });
    syncCalculateControls({ resetMach: true });
    ensureCalculateResizeObserver();
    // A queued input event can still fire after a plan edit or while a pack
    // is being read. Only the current editable plan owns the input values.
    function bindPlanInput(control, type, apply) {
      control?.addEventListener(type, event => {
        if (state.planDirty) return;
        pendingPackRead = null;
        apply(event);
      });
    }
    bindPlanInput(elements.calcManufacturerSelect, "change", (event) => {
      state.calculateManufacturer = normalizeCalculateManufacturer(event.target.value);
      state.calculateAircraft = normalizeCalculateAircraft("", state.calculateManufacturer);
      state.calculateCruiseMach = null;
      state.calculateZfwKg = null;
      state.calculateFuelKg = null;
      scheduleCalculateRender();
    });
    bindPlanInput(elements.calcAircraftSelect, "change", (event) => {
      state.calculateAircraft = normalizeCalculateAircraft(event.target.value, state.calculateManufacturer);
      state.calculateCruiseMach = null;
      state.calculateZfwKg = null;
      state.calculateFuelKg = null;
      scheduleCalculateRender();
    });
    bindPlanInput(elements.calcZfwInput, "input", (event) => {
      const aircraft = selectedCalculateAircraft();
      state.calculateZfwKg = weightFromSlider(event.target, aircraft.oewKg, aircraft.zfwKg);
      state.calculateFuelKg = clampNumber(Number(state.calculateFuelKg), 0, fuelMaxForZfwKg(aircraft, state.calculateZfwKg));
      syncWeightReadouts(aircraft);
      updateCalculateSliderProgress(event.target);
      scheduleCalculateRender();
    });
    bindPlanInput(elements.calcFuelInput, "input", (event) => {
      const aircraft = selectedCalculateAircraft();
      state.calculateFuelKg = weightFromSlider(event.target, 0, fuelMaxForZfwKg(aircraft, state.calculateZfwKg));
      syncWeightReadouts(aircraft);
      updateCalculateSliderProgress(event.target);
      scheduleCalculateRender();
    });
    bindPlanInput(elements.calcCruiseAltitudeInput, "input", (event) => {
      state.calculateCruiseAltitudeFt = event.target.valueAsNumber * 100;
      state.calculateProfileFocusNm = null;
      syncAltitudeReadout();
      updateCalculateSliderProgress(event.target);
      scheduleCalculateRender();
    });
    bindPlanInput(elements.calcCruiseMachInput, "input", (event) => {
      const aircraft = selectedCalculateAircraft();
      state.calculateCruiseMach = clampNumber(Number(event.target.value), 0.5, aircraft.maxMach);
      updateCalculateSliderProgress(event.target);
      scheduleCalculateRender();
    });
    bindPlanInput(elements.calcDescentRateInput, "input", (event) => {
      state.calculateDescentRateFpm = clampNumber(Number(event.target.value), 0, 4000);
      updateCalculateSliderProgress(event.target);
      scheduleCalculateRender();
    });
    elements.calcProfileZoomInput?.addEventListener("input", (event) => {
      state.calculateProfileZoom = clampNumber(Number(event.target.value), 1, 4);
      if (state.calculateProfileZoom <= 1.01) {
        state.calculateProfilePanRatio = 0.5;
      }
      updateCalculateSliderProgress(event.target);
      scheduleCalculateRender();
    });
    elements.calcProfilePanInput?.addEventListener("input", (event) => {
      state.calculateProfilePanRatio = clampNumber(Number(event.target.value) / 100, 0, 1);
      updateCalculateSliderProgress(event.target);
      scheduleCalculateRender();
    });
    elements.calcResetProfileButton?.addEventListener("click", resetCalculateProfileAdjustments);
    const costIndexInput = resolveEl("calcCostIndexInput", "calcCostIndexInput");
    lastCommittedCi = currentCostIndex();
    const commitCostIndexValue = (rawValue, { normalizeInput = false } = {}) => {
      if (state.planDirty) return;
      const committedCi = currentCostIndex();
      const trimmed = String(rawValue ?? "").trim();
      if (!trimmed) {
        if (!normalizeInput) {
          return;
        }
        state.calculateCostIndex = committedCi;
        lastCommittedCi = committedCi;
        if (costIndexInput) {
          costIndexInput.value = String(committedCi);
        }
        return;
      }
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) {
        if (normalizeInput && costIndexInput) {
          costIndexInput.value = String(committedCi);
        }
        return;
      }
      const ci = clampNumber(Math.round(parsed), 0, 99);
      if (normalizeInput && costIndexInput) {
        costIndexInput.value = String(ci);
      }
      if (ci === committedCi && ci === lastCommittedCi) {
        return;
      }
      pendingPackRead = null;
      state.calculateCostIndex = ci;
      lastCommittedCi = ci;
      const aircraft = selectedCalculateAircraft();
      state.calculateCruiseMach = costIndexTargetMach(aircraft, ci);
      syncCalculateControls();
      scheduleCalculateRender();
    };
    costIndexInput?.addEventListener("focus", () => {
      lastCommittedCi = currentCostIndex();
    });
    costIndexInput?.addEventListener("input", (event) => {
      event.target?.setCustomValidity?.("");
      if (costIndexInput?.type === "range") {
        commitCostIndexValue(event.target.value, { normalizeInput: false });
      }
    });
    costIndexInput?.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        commitCostIndexValue(event.target.value, { normalizeInput: true });
      }
    });
    costIndexInput?.addEventListener("change", (event) => {
      commitCostIndexValue(event.target.value, { normalizeInput: true });
    });
    costIndexInput?.addEventListener("blur", (event) => {
      commitCostIndexValue(event.target.value, { normalizeInput: true });
    });
    resolveEl("calcImportPerfPackBtn", "calcImportPerfPackBtn")?.addEventListener("click", triggerImportPerfPack);
    resolveEl("calcExportPerfPackBtn", "calcExportPerfPackBtn")?.addEventListener("click", exportPerformancePackJson);
    resolveEl("calcStepAltModeBtn", "calcStepAltModeBtn")?.addEventListener("click", () => {
      if (state.planDirty) return;
      stepAltEditMode = !stepAltEditMode;
      syncStepAltButtons();
      if (stepAltEditMode) {
        emitCalcToast(
          tr(
            "calculate.stepAltModeEnabled",
            "阶梯高度编辑已开启：点击或拖动剖面巡航航段调整该段巡航高度。",
            "Step-altitude edit on: click or drag a cruise leg in the profile to adjust its FL.",
          ),
          "info",
        );
      }
    });
    resolveEl("calcResetStepAltBtn", "calcResetStepAltBtn")?.addEventListener("click", () => {
      if (state.planDirty || !state.calculateAltitudeOverrides.size) return;
      state.calculateAltitudeOverrides.clear();
      lastAppliedOverrideSnapshot = "";
      syncStepAltButtons();
      scheduleCalculateRender();
      emitCalcToast(
        tr("calculate.stepAltResetDone", "已重置所有航段阶梯高度覆盖。", "Cleared all step-altitude overrides."),
        "info",
      );
    });
    const weatherButtons = Array.from(elements.calcWeatherSourceButtons);
    weatherButtons.forEach((button, index) => {
      button.addEventListener("click", () => {
        const source = button.dataset.calcWeatherSource;
        if (!CALC_WEATHER_SOURCE_KEYS.has(source)) return;
        if (state.calculateWeatherSource === source) return retryWeather();
        resetWeather();
        state.calculateWeatherSource = source;
        syncWeatherSourceButtons();
        scheduleCalculateRender();
      });
      button.addEventListener("keydown", event => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const next = weatherButtons[(index + step + weatherButtons.length) % weatherButtons.length];
        next.click();
        next.focus();
      });
    });
    elements.calcLayerButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const layer = button.dataset.calcLayer;
        if (!CALC_LAYER_KEYS.has(layer)) {
          return;
        }
        state.calculateLayerVisibility[layer] = !state.calculateLayerVisibility[layer];
        scheduleCalculateRender();
      });
    });
    const handleSpeedPointer = (event) => {
      const sample = nearestCalculateSampleFromEvent(event, state.calculateSpeedLayout, state.calculateProfileData);
      if (sample) {
        updateCalculateReadouts(sample);
        updateCalculateCursorOverlay(sample);
      }
    };
    elements.calcWeatherProfileSvg?.addEventListener("pointerdown", (event) => {
      if (stepAltEditMode) {
        event.preventDefault();
        stepAltPointerActive = true;
        elements.calcWeatherProfileSvg.setPointerCapture?.(event.pointerId);
        handleCalculateWeatherPointer(event, { commit: true });
      } else {
        handleCalculateWeatherPointer(event);
      }
    });
    elements.calcWeatherProfileSvg?.addEventListener("pointermove", (event) => {
      if (stepAltEditMode && stepAltPointerActive) {
        event.preventDefault();
        handleCalculateWeatherPointer(event, { commit: true });
      } else {
        handleCalculateWeatherPointer(event, { commit: false });
      }
    });
    elements.calcWeatherProfileSvg?.addEventListener("touchstart", (event) => {
      if (stepAltEditMode) {
        event.preventDefault();
      }
    }, { passive: false });
    elements.calcWeatherProfileSvg?.addEventListener("touchmove", (event) => {
      if (stepAltEditMode) {
        event.preventDefault();
      }
    }, { passive: false });
    elements.calcWeatherProfileSvg?.addEventListener("pointerup", (event) => {
      if (stepAltPointerActive) {
        stepAltPointerActive = false;
        elements.calcWeatherProfileSvg.releasePointerCapture?.(event.pointerId);
      }
    });
    elements.calcWeatherProfileSvg?.addEventListener("pointercancel", () => {
      stepAltPointerActive = false;
    });
    elements.calcWeatherProfileSvg?.addEventListener("dblclick", (event) => {
      handleCalculateWeatherPointer(event, { commit: true });
    });
    elements.calcSpeedProfileSvg?.addEventListener("pointerdown", handleSpeedPointer);
    elements.calcSpeedProfileSvg?.addEventListener("pointermove", handleSpeedPointer);
  }

  function refreshTelemetryOverlay() {
    if (!isCalculateSectionVisible() || !state.calculateProfileData) return;
    renderCalculateWeatherProfile(state.calculateProfileData);
  }

  const instance = {
    getOnlineWeather: () => state.calculateOnlineWeather,
    getRouteSnapshotMeta: () => ({
      departure: routeGeometry?.points[0]?.ident || "",
      arrival: routeGeometry?.points.at(-1)?.ident || "",
      signature: routeGeometry?.payload === state.currentRoutePayload ? weatherRequestSignature(routeGeometry) : "",
    }),
  };
  activeCalculateInstance = instance;

  return {
    cancelRoute,
    refreshTerrainSource,
    retryWeather,
    registerEvents,
    syncControls: syncCalculateControls,
    scheduleRender: scheduleCalculateRender,
    ensureResizeObserver: ensureCalculateResizeObserver,
    normalizeManufacturer: normalizeCalculateManufacturer,
    normalizeAircraft: normalizeCalculateAircraft,
    selectedAircraft: selectedCalculateAircraft,
    hasWeatherSource: (value) => CALC_WEATHER_SOURCE_KEYS.has(value),
    forEachLayer: (callback) => CALC_LAYER_KEYS.forEach(callback),
    fillMinimumTakeoffFuel,
    exportPerformancePackJson,
    applyImportedPerfPackText,
    saveWeatherSnapshot: options => saveWeatherSnapshot(instance, options),
    getWeatherSnapshotStatus: () => weatherSnapshotStatus(instance),
    refreshTelemetryOverlay,
    estimatePlan,
    formatWeight,
    buildProfile: buildCalculateProfile,
    projectTelemetryOntoRoute,
    preserveAltitudeOverridesForNextRoute: () => {
      state.calculatePreserveAltitudeOverrides = true;
    },
  };
}
