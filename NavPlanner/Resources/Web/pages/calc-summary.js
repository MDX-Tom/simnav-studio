// The comparison owns its draft. Only the active plan may publish profile
// data to the map, Flight Log, workspace and minimum-fuel action.
export function createCalcSummary({
  elements, t, formatWeight, formatDuration, fuelBreakdown, integrateProfile, fuelLimit, levelLimit,
}) {
  const params = elements.calculateSection?.querySelector?.(".calculate-params-card");
  if (!params) return null;

  const overview = document.createElement("div");
  overview.id = "calcOverview";
  overview.className = "calculate-card calc-overview";
  overview.innerHTML = `
    <div id="calcPlanNotice" role="status" hidden></div>
    <div class="calc-heading">
      <strong data-i18n="calculate.estimate"></strong>
      <span id="calcEstimateAircraft"></span>
    </div>
    <dl class="calc-metrics">
      <div><dt data-i18n="calculate.distance"></dt><dd id="calcDistance"></dd></div>
      <div><dt data-i18n="calculate.duration"></dt><dd id="calcDuration"></dd></div>
      <div><dt data-i18n="calculate.required"></dt><dd id="calcRequired"></dd></div>
      <div><dt data-i18n="calculate.gap"></dt><dd id="calcGap"></dd></div>
    </dl>
    <div id="calcOrigins"></div>
    <details class="plan-utility-details" id="calcCompare">
      <summary data-i18n="calculate.compare"></summary>
      <div class="plan-utility-body">
        <table>
          <thead><tr>
            <td></td>
            <th scope="col" data-i18n="calculate.current"></th>
            <th scope="col" id="calcTrialTitle" data-i18n="calculate.trial"></th>
          </tr></thead>
          <tbody>
            <tr>
              <th scope="row" id="calcLevelLabel" data-i18n="calculate.level"></th>
              <td id="calcCurrentLevel"></td>
              <td><input id="calcTrialLevel" aria-labelledby="calcTrialTitle calcLevelLabel" aria-describedby="calcTrialNotice"
                type="number" min="100" step="1" inputmode="numeric" required></td>
            </tr>
            <tr>
              <th scope="row" id="calcFuelLabel"></th>
              <td id="calcCurrentFuel"></td>
              <td><input id="calcTrialFuel" aria-labelledby="calcTrialTitle calcFuelLabel" aria-describedby="calcTrialNotice"
                type="number" min="0" step="1" inputmode="numeric" required></td>
            </tr>
            <tr>
              <th scope="row" data-i18n="calculate.duration"></th>
              <td id="calcCurrentDuration"></td><td id="calcTrialDuration"></td>
            </tr>
            <tr>
              <th scope="row" data-i18n="calculate.required"></th>
              <td id="calcCurrentRequired"></td><td id="calcTrialRequired"></td>
            </tr>
            <tr>
              <th scope="row" data-i18n="calculate.gap"></th>
              <td id="calcCurrentGap"></td><td id="calcTrialGap"></td>
            </tr>
          </tbody>
        </table>
        <div id="calcTrialNotice" role="status"></div>
      </div>
    </details>`;
  params.before(overview);
  const find = id => overview.querySelector(`#${id}`);
  const origins = find("calcOrigins");
  const status = elements.calcStatusText;
  delete status.dataset.i18n;
  status.setAttribute("role", "status");
  origins.append(params.querySelector(".calculate-source-row"), status);
  const terrain = document.createElement("div");
  terrain.id = "calcTerrainOrigin";
  const alternate = document.createElement("div");
  alternate.id = "calcAlternateOrigin";
  origins.append(terrain, alternate);

  const packs = document.createElement("details");
  packs.className = "plan-utility-details calc-packs";
  packs.innerHTML = `<summary data-i18n="calculate.packs"></summary><div class="plan-utility-body"></div>`;
  params.querySelector(".calculate-grid").after(packs);
  packs.lastElementChild.append(elements.calcAircraftLimits, params.querySelector(".calc-perf-pack-actions"));
  for (const root of [overview, packs]) {
    root.querySelectorAll("[data-i18n]").forEach(node => {
      node.textContent = t(node.dataset.i18n);
    });
  }

  const compare = find("calcCompare");
  const level = find("calcTrialLevel");
  const fuel = find("calcTrialFuel");
  const notice = find("calcTrialNotice");
  let current = null;
  let currentBreakdown = null;
  let draftFuelKg = NaN;
  let fuelEdited = false;
  let draftUnit = "";
  let toDisplay = 1;

  function showEstimate(prefix, profile, breakdown) {
    const gap = find(`${prefix}Gap`);
    const shortfall = breakdown ? Math.max(0, breakdown.requiredBlockFuel - profile.blockFuelKg) : NaN;
    gap.classList.toggle("is-short", shortfall > 0);
    gap.textContent = breakdown ? formatWeight(shortfall, { roundUp: true }) : "—";
    find(`${prefix}Duration`).textContent = profile ? formatDuration(profile.totalTimeMinutes) : "—";
    find(`${prefix}Required`).textContent = breakdown ? formatWeight(breakdown.requiredBlockFuel, { roundUp: true }) : "—";
  }

  function updateTrial() {
    if (!current || !compare.open) return;
    const validLevel = level.validity.valid;
    const validFuel = fuel.validity.valid;
    level.setAttribute("aria-invalid", String(!validLevel));
    fuel.setAttribute("aria-invalid", String(!validFuel));
    if (!validLevel || !validFuel) {
      notice.textContent = t("calculate.trialLimits", { max: level.max, fuel: fuel.max, unit: draftUnit });
      showEstimate("calcTrial", null, null);
      return;
    }
    const trial = integrateProfile({
      ...current,
      cruiseAltitudeFt: level.valueAsNumber * 100,
      blockFuelKg: Math.min(draftFuelKg, fuelLimit(current.aircraft, current.zfwKg)),
    });
    const breakdown = fuelBreakdown(trial);
    showEstimate("calcTrial", trial, breakdown);
    const delta = Math.ceil(breakdown.requiredBlockFuel * toDisplay)
      - Math.ceil(currentBreakdown.requiredBlockFuel * toDisplay);
    const sign = delta > 0 ? "+" : "";
    notice.textContent = t("calculate.trialDelta", { delta: `${sign}${delta.toLocaleString("en-US")} ${draftUnit}` });
  }

  compare.addEventListener("toggle", updateTrial);
  level.addEventListener("input", updateTrial);
  fuel.addEventListener("input", () => {
    fuelEdited = true;
    draftFuelKg = fuel.valueAsNumber / toDisplay;
    updateTrial();
  });

  function render(profile, { aircraft, breakdown, weatherText, terrainText, unit, unitFactor, alternateRequested, planDirty }) {
    const planNotice = find("calcPlanNotice");
    planNotice.hidden = !planDirty;
    const message = planDirty ? t("calculate.planDirty") : "";
    if (planNotice.textContent !== message) planNotice.textContent = message;
    find("calcEstimateAircraft").textContent = profile
      ? `${aircraft.code} · FL${Math.round(profile.cruiseAltitudeFt / 100)}` : aircraft.code;
    currentBreakdown = breakdown;
    find("calcDistance").textContent = profile ? `${Math.round(profile.totalDistanceNm).toLocaleString("en-US")} NM` : "—";
    showEstimate("calc", profile, breakdown);
    const nextStatus = profile ? weatherText : t("calculate.statusNoRoute");
    if (status.textContent !== nextStatus) status.textContent = nextStatus;
    terrain.textContent = profile ? terrainText : "";
    alternate.textContent = "";
    compare.hidden = !profile;
    if (!profile) {
      current = null;
      compare.open = false;
      showEstimate("calcCurrent", null, null);
      showEstimate("calcTrial", null, null);
      notice.textContent = "";
      return;
    }
    const altn = breakdown.altnInfo;
    alternate.classList.toggle("is-unresolved", (planDirty || alternateRequested) && !altn.hasAlternate);
    if (!altn.hasAlternate) {
      const key = planDirty ? "calculate.alternatePending"
        : alternateRequested ? "calculate.alternateUnresolved" : "calculate.alternateDefault";
      alternate.textContent = t(key, { time: altn.timeMinutes });
    }
    const changed = !current || current.route.signature !== profile.route.signature || current.aircraft !== aircraft;
    current = profile;
    toDisplay = unitFactor;
    level.max = String(Math.floor(levelLimit(aircraft) / 100));
    fuel.max = String(Math.round(fuelLimit(aircraft, profile.zfwKg) * toDisplay));
    const fl = Math.round(profile.cruiseAltitudeFt / 100);
    if (changed) {
      level.value = String(fl + 20 <= Number(level.max) ? fl + 20 : fl - 20);
      fuelEdited = false;
      showEstimate("calcTrial", null, null);
      notice.textContent = "";
    }
    // Until B has its own fuel input, it is an altitude-only comparison.
    // A successful fill or slider change must not leave a hidden old fuel assumption.
    if (!fuelEdited) draftFuelKg = profile.blockFuelKg;
    if (!fuelEdited || draftUnit !== unit) {
      fuel.value = Number.isFinite(draftFuelKg) ? String(Math.round(draftFuelKg * toDisplay)) : "";
      draftUnit = unit;
    }
    find("calcFuelLabel").textContent = t("calculate.trialFuel", { unit });
    find("calcCurrentLevel").textContent = `FL${fl}`;
    find("calcCurrentFuel").textContent = formatWeight(profile.blockFuelKg);
    showEstimate("calcCurrent", profile, breakdown);
    updateTrial();
  }

  return { render };
}
