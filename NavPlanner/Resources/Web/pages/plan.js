import { chooseInDialog } from "../shared/choice-dialog.js";
const code = value => String(value ?? "").trim().toUpperCase();
const fields = ["departure", "arrival", "alternate"];
const procedures = ["sid", "star", "approach"];

function readPlanDraft(elements, state) {
  const draft = {};
  for (const name of [...fields, "route"]) draft[name] = code(elements[`${name}Input`].value);
  draft.avoidFixes = [...state.avoidFixes];
  draft.runways = Object.fromEntries(fields.map(slot => [slot, state.selectedRunways[slot] || "ALL"]));
  draft.selectedProcedures = {};
  for (const type of procedures) {
    const selected = state.selectedProcedures[type];
    if (selected) draft.selectedProcedures[type] = { ...selected };
  }
  return draft;
}

export function importedPlan(item) {
  const workspace = item.workspace || {};
  const runways = item.runways || item.selectedRunways || workspace.runways || workspace.selectedRunways;
  const avoid = Array.isArray(item.avoidFixes) ? item.avoidFixes : [];
  return {
    departure: code(item.departure),
    arrival: code(item.arrival),
    alternate: code(item.alternate),
    route: code(item.route),
    avoidFixes: [...new Set(avoid.map(code).filter(Boolean))],
    runways: Object.fromEntries(fields.map(slot => [slot, code(runways?.[slot]) || "ALL"])),
    selectedProcedures: item.selectedProcedures || workspace.selectedProcedures || {},
    calc: item.calc || workspace.calc,
    aircraft: item.aircraft || workspace.aircraft,
    etopsMinutes: workspace.etopsMinutes,
    airacCycle: code(item.airacCycle),
  };
}

export function compactPlanPayload(payload) {
  if (!payload) return null;
  // Keep route geometry only. Matching input and derived line segments
  // can dwarf the plan and can always be reconstructed independently.
  const { segments, source, ...route } = payload;
  if (source && typeof source === "object") {
    const { track_points, ...metadata } = source;
    route.source = metadata;
  } else if (source !== undefined) {
    route.source = source;
  }
  return route;
}

// A request owns both its exact input and the edit serial: A → B → A must
// not make an old response current again. Browser autofill may skip input.
export function createPlanSession(elements, state, t) {
  let serial = 0;
  let committed = null;
  const draft = () => readPlanDraft(elements, state);
  // The alternate's runway is a preview filter, not a routing constraint.
  // Preserve it in .simnav without invalidating the calculated geometry.
  const signature = (input = draft()) => JSON.stringify({
    ...input, runways: { departure: input.runways.departure, arrival: input.runways.arrival },
  });
  const dirty = () => Boolean(committed && committed.signature !== signature());
  function hasInput() {
    const input = draft();
    return Boolean(fields.some(slot => input[slot] || input.runways[slot] !== "ALL")
      || input.route || input.avoidFixes.length || Object.keys(input.selectedProcedures).length);
  }


  function refresh() {
    const ready = Boolean(committed && !dirty());
    for (const button of document.querySelectorAll("[data-route-export]")) {
      if (["copy", "simnav"].includes(button.dataset.routeExport)) continue;
      button.disabled = !ready || state.routeControlsBusy;
      button.title = ready ? "" : t("plan.exchange.needBuiltRoute");
    }
    const badge = document.getElementById("planDraftState");
    if (badge) {
      badge.hidden = !committed;
      badge.textContent = t(ready ? "plan.current" : "plan.dirty");
      badge.classList.toggle("is-dirty", state.planDirty);
    }
    const detail = document.getElementById("planOptionsValue");
    if (detail) {
      const { alternate, runways, avoidFixes } = draft();
      detail.textContent = [
        alternate && `ALTN ${alternate}`,
        ...[runways.departure, runways.arrival].filter(value => value && value !== "ALL"),
        avoidFixes.length && t("plan.avoidCount", { count: avoidFixes.length }),
      ].filter(Boolean).join(" · ");
    }
    document.getElementById("planClearTrackButton").hidden = !committed && !state.fr24TrackPayload;
  }

  function snapshot() {
    const version = serial;
    const db = state.databaseGeneration;
    const input = signature();
    return () => version === serial && db === state.databaseGeneration && input === signature();
  }

  function changed() {
    serial++;
    state.planDirty = dirty();
    refresh();
  }

  function commit(data) {
    const plan = data.plan || draft();
    committed = { ...data, plan, signature: signature(plan) };
    changed();
  }

  function exchangeMeta() {
    const input = draft();
    const drawn = committed && !dirty();
    const meta = {
      ...input,
      current_airac: state.databaseStatus?.current_airac,
      cruiseAltitudeFt: Number(state.calculateCruiseAltitudeFt) || 30000,
      selectedRunways: input.runways,
      selectedProcedures: drawn ? input.selectedProcedures : {},
      routeString: input.route,
    };
    if (drawn) {
      for (const slot of fields) {
        const airport = committed.airports[slot]?.airport;
        if (airport) {
          meta[`${slot}Airport`] = airport;
          meta[slot] = airport.airport_identifier;
        }
      }
    }
    return meta;
  }

  function workspace({ includeRoute = true, history = false } = {}) {
    const input = draft();
    const pending = !history && dirty();
    const offsets = pending ? [] : Array.from(state.calculateAltitudeOverrides || []);
    return {
      ...input,
      selectedRunways: { ...input.runways },
      selectedProcedures: pending ? {} : input.selectedProcedures,
      airacCycle: state.databaseStatus?.current_airac || "",
      etopsMinutes: Number(state.etopsMinutes) || 0,
      aircraft: { manufacturer: state.calculateManufacturer, code: state.calculateAircraft },
      calc: {
        manufacturer: state.calculateManufacturer, aircraft: state.calculateAircraft,
        zfwKg: state.calculateZfwKg, fuelKg: state.calculateFuelKg,
        cruiseAltitudeFt: state.calculateCruiseAltitudeFt, cruiseMach: state.calculateCruiseMach,
        descentRateFpm: state.calculateDescentRateFpm, costIndex: state.calculateCostIndex,
        weatherSource: state.calculateWeatherSource,
        altitudeOverrides: offsets, stepOverrides: offsets,
      },
      routePayload: includeRoute && !pending ? compactPlanPayload(state.currentRoutePayload) : null,
    };
  }

  // The in-memory WebKit checkpoint has two versions: last drawn geometry
  // and any newer edits. Neither a raw track nor the airport panels belong
  // in it. An empty draft selection explicitly clears a committed procedure.
  function checkpoint(drawing, viewport) {
    const plan = workspace({ includeRoute: false });
    drawing.fr24Track = null;
    drawing.fr24CurrentDrawnKey = null;
    if (drawing.route) {
      drawing.route.payload = compactPlanPayload(drawing.route.payload);
      delete drawing.route.panels;
    }
    const pending = dirty() ? draft().selectedProcedures : null;
    return { ...viewport, revision: state.databaseStatus.database_revision, plan, drawing, pending };
  }

  return {
    draft, snapshot, changed, dirty, hasInput, refresh, commit, exchangeMeta, workspace, checkpoint,
    get current() { return committed; },
    clear() { committed = null; changed(); },
  };
}

export async function saveCheckpoint(data, write, current) {
  let response;
  try {
    response = await write(JSON.stringify(data));
  } catch (error) {
    if (error.message !== "workspace_too_large" || !current()) throw error;
    // Only discard values reproducible from the same database revision.
    const { drawing, plan } = data;
    for (const [type, entry] of Object.entries(drawing.procedures)) {
      if (entry) drawing.procedures[type] = { selected: entry.selected };
    }
    delete drawing.route?.calc?.stepOverrides;
    delete plan.calc.stepOverrides;
    response = await write(JSON.stringify(data));
  }
  if (response === false || response?.error || response?.ok === false) throw new Error("Workspace not saved");
}

export async function hydrateCheckpoint(data, { loadAirports, loadProcedure }) {
  const { plan, drawing, pending } = data;
  const tasks = [];
  if (drawing.route) {
    const previous = drawing.route.draft || importedPlan({ ...plan, ...drawing.route.airports });
    tasks.push(loadAirports(previous, drawing.route.payload).then(panels => { drawing.route.panels = panels; }));
  }
  async function hydrate(type, entry) {
    if (!entry?.selected || entry.payload) return;
    const { airport, procedure, transition } = entry.selected;
    entry.payload = await loadProcedure(type, airport, procedure, transition);
  }
  for (const type of procedures) {
    tasks.push(hydrate(type, drawing.procedures?.[type]));
    if (pending?.[type]) {
      pending[type] = { selected: pending[type] };
      tasks.push(hydrate(type, pending[type]));
    }
  }
  await Promise.all(tasks);
}

export function planRequest(draft, auto) {
  const search = new URLSearchParams({
    departure: draft.departure,
    arrival: draft.arrival,
    route: auto ? "" : draft.route,
    departure_runway: draft.runways.departure,
    arrival_runway: draft.runways.arrival,
  });
  if (draft.avoidFixes.length) search.set("avoid", draft.avoidFixes.join(","));
  if (auto || draft.route !== "DCT") {
    for (const type of ["sid", "star"]) {
      const item = draft.selectedProcedures?.[type];
      const airport = type === "sid" ? draft.departure : draft.arrival;
      if (!item?.procedure || (item.airport && item.airport !== airport)) continue;
      search.set(type, item.procedure);
      search.set(type + "_transition", item.transition || "ALL");
    }
  }
  // Foundation's URLComponents does not decode form-style '+' as a space.
  return "/api/route/resolve?" + search.toString().replaceAll("+", "%20");
}

export async function prepareProcedures(draft, selected, { load, signal, imported, matchesRunway }) {
  const entries = await Promise.all(procedures.map(async type => {
    const slot = type === "sid" ? "departure" : "arrival";
    const airport = draft[slot];
    const picked = draft.selectedProcedures[type];
    const requested = picked?.procedure && (!picked.airport || code(picked.airport) === airport);
    const resolved = selected?.[type];
    const item = requested ? picked : resolved;
    const procedure = code(item?.procedure);
    if (!procedure) return null;
    const transition = code(item.transition) || "ALL";
    const failed = {
      type, failed: `${type.toUpperCase()} ${procedure}${transition === "ALL" ? "" : " · " + transition}`,
      keepDraft: requested && !imported && picked.source === "manual",
    };
    // A procedure preview is not proof that its boundary joined the plan.
    // Only approaches are display overlays independent of route geometry.
    if (requested && type !== "approach" && (code(resolved?.procedure) !== procedure
        || (code(resolved?.transition) || "ALL") !== transition)) return failed;
    if (requested && type === "approach" && !matchesRunway(type, {
      procedure_identifier: procedure, transition_identifier: transition,
    }, draft.runways[slot])) return failed;
    const source = requested ? (imported ? "import" : picked.source) : "auto";
    const selection = { airport: code(item.airport) || airport, procedure, transition, source };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const payload = await load(type, selection.airport, procedure, transition, { signal });
        if (payload?.items?.some(pt => Number.isFinite(pt.waypoint_latitude) && Number.isFinite(pt.waypoint_longitude))) {
          return { type, selected: selection, payload };
        }
        break;
      } catch (error) {
        if (signal?.aborted || error.name === "AbortError") throw error;
      }
    }
    return failed;
  }));
  return {
    missing: entries.filter(item => item?.failed).map(item => item.failed),
    keepDraft: entries.some(item => item?.keepDraft),
    loaded: Object.fromEntries(entries.filter(item => item?.payload).map(item => [item.type, item])),
  };
}

// Resolved legs, not the spelling of an identifier, define airway edges.
// For an unparsed draft, accept a short connector only between two fixes
// and never consume an explicit DCT or wildcard's target as an airway.
export function waypointEntries(tokens, payload) {
  const airways = new Set();
  const fixes = new Set((payload?.points || []).map(p => code(p.ident)));
  for (const leg of payload?.legs || []) {
    if (leg.type === "airway") airways.add(code(leg.name));
    if (leg.type === "fix") fixes.add(code(leg.name));
    if (leg.exit) fixes.add(code(leg.exit));
  }
  const entries = [];
  const explicit = value => value === "DCT" || value === "***";
  tokens.forEach((ident, tokenIndex) => {
    if (explicit(ident)) return;
    const between = entries.at(-1)?.tokenIndex === tokenIndex - 1
      && tokenIndex > 0 && tokenIndex < tokens.length - 1 && !explicit(tokens[tokenIndex + 1]);
    if (between && (airways.has(ident) || (!fixes.has(ident) && /^[A-Z]\d+$/.test(ident)))) return;
    entries.push({ ident, tokenIndex });
  });
  return entries;
}

export function removeFixes(tokens, entries, remove) {
  const output = [];
  let previous = -1;
  entries.forEach((entry, index) => {
    if (remove(entry, index)) return;
    if (previous !== -1) {
      // Infer adjacency from the fix sequence, not token distance. A single
      // intervening token could itself be the bare waypoint being removed.
      if (index === previous + 1) output.push(...tokens.slice(entries[previous].tokenIndex + 1, entry.tokenIndex));
      else output.push("DCT");
    }
    output.push(entry.ident);
    previous = index;
  });
  return output;
}

export function moveFix(tokens, entries, index, target) {
  const result = [...tokens];
  const from = entries[index].tokenIndex;
  const to = entries[target].tokenIndex;
  [result[from], result[to]] = [tokens[to], tokens[from]];
  // An airway is valid for its original, directed endpoint pair only.
  // Keep DCT and automatic bridges; change just the affected named links.
  for (const i of [index, target]) {
    for (const j of [i - 1, i]) {
      if (!entries[j] || !entries[j + 1]) continue;
      const middle = entries[j].tokenIndex + 1;
      if (entries[j + 1].tokenIndex === middle + 1 && tokens[middle] !== "***") {
        result[middle] = "DCT";
      }
    }
  }
  return result;
}

function planRows(old, next, { t, estimate, formatWeight, settings }) {
  const rows = [];
  const add = (name, get) => {
    const before = String(get(old) ?? "—") || "—";
    const after = String(get(next) ?? "—") || "—";
    if (before !== after) rows.push([name, before, after]);
  };
  add("plan.compare.endpoints", x => x.plan.departure + " → " + x.plan.arrival);
  add("plan.alternateAirport", x => x.plan.alternate);
  add("plan.compare.runways", x => [x.plan.runways.departure, x.plan.runways.arrival]
    .map(val => val === "ALL" ? t("common.auto") : val).join(" / "));
  add("section.selectedProcedures", x => procedures.map(type => x.plan.selectedProcedures[type])
    .filter(Boolean).map(item => [item.procedure, item.transition !== "ALL" && item.transition].filter(Boolean).join(".")).join(" / "));
  add("plan.compare.avoid", x => x.plan.avoidFixes.join(" "));
  add("plan.compare.distance", x => Number.isFinite(x.payload.distance_nm) ? x.payload.distance_nm.toFixed(1) + " NM" : "");
  add("plan.compare.points", x => x.payload.points.length);
  add("plan.compare.source", x => x.source?.includes(".") ? t(x.source) : x.source);
  add("calculate.aircraftType", x => x.plan.aircraft?.code || x.plan.aircraft?.icao
    || x.plan.calc?.aircraft || x.plan.calc?.aircraft_icao || settings.aircraft.code);
  add("calculate.cruiseAltitude", x => (x.plan.calc?.cruiseAltitudeFt ?? settings.calc.cruiseAltitudeFt) + " ft");
  add("map.etopsTitle", x => {
    const minutes = x.plan.etopsMinutes ?? settings.etopsMinutes;
    return minutes ? minutes + " min" : t("map.etopsOff");
  });
  const estimates = new Map();
  for (const entry of [old, next]) {
    estimates.set(entry, estimate(entry.payload, {
      alternateAirport: entry.airports.alternate?.airport || null,
      calc: entry.plan.calc || entry.calc,
      aircraft: entry.plan.aircraft,
    }));
  }
  add("plan.compare.time", x => Number.isFinite(estimates.get(x)?.minutes) ? Math.round(estimates.get(x).minutes) + " min" : "");
  add("plan.compare.fuel", x => {
    const kg = estimates.get(x)?.fuelKg;
    return Number.isFinite(kg) ? formatWeight(kg, { roundUp: true }) : "";
  });
  add("plan.route", x => x.plan.route);
  return rows;
}

// A browser-owned dialog stays inside WKWebView, traps focus, and does not
// use the native alert delegate. Cancelling never modifies the current plan.
export function reviewPlan(old, next, context) {
  const { t, signal, replacingEdits } = context;
  if (signal.aborted) return false;
  const rows = planRows(old, next, context);
  if (!rows.length) return replacingEdits ? context.confirmDraftReplacement({ signal }) : true;
  const dialog = document.getElementById("planComparison");
  dialog.querySelector("[data-i18n='plan.compare.edits']").hidden = !replacingEdits;
  const list = dialog.querySelector("dl");
  list.replaceChildren();
  for (const [label, before, after] of rows) {
    const term = document.createElement("dt");
    term.textContent = t(label);
    const value = document.createElement("dd");
    const prior = document.createElement("span");
    prior.textContent = before;
    const current = document.createElement("strong");
    current.textContent = after;
    if (label === "plan.compare.endpoints") {
      value.className = "comparison-endpoints";
      const from = document.createElement("small");
      const to = document.createElement("small");
      from.textContent = t("plan.compare.before");
      to.textContent = t("plan.compare.after");
      value.append(from, prior, to, current);
    } else {
      value.append(prior, " → ", current);
    }
    list.append(term, value);
  }
  const choice = chooseInDialog(dialog, signal);
  list.scrollTop = 0;
  return choice.then(value => !signal.aborted && value === "apply");
}

export function registerPlanPage(context) {
  const {
    elements, buildRoute, clearAllMapDrawings, resetAndReplan, stopActiveRouteOperation,
    swapAirports, importFlightPlan, importSimBrief, exportRouteFormat, addCustomWaypoint, setErrorStatus,
  } = context;

  elements.planButton.addEventListener("click", () => buildRoute({ review: true }));
  elements.recalculateButton.addEventListener("click", () => buildRoute({ forceAuto: true, review: true }));
  elements.planClearTrackButton.addEventListener("click", clearAllMapDrawings);
  elements.resetAndReplanButton.addEventListener("click", () => resetAndReplan().catch(setErrorStatus));
  elements.stopRequestButton.addEventListener("click", stopActiveRouteOperation);
  elements.swapAirportsBtn.addEventListener("click", () => swapAirports().catch(setErrorStatus));
  elements.planImportFlightPlanBtn.addEventListener("click", importFlightPlan);
  elements.simbriefImportBtn.addEventListener("click", importSimBrief);
  elements.simbriefUsernameInput.addEventListener("keydown", event => {
    if (event.isComposing || event.keyCode === 229 || event.key !== "Enter") return;
    event.preventDefault();
    importSimBrief().catch(setErrorStatus);
  });
  document.querySelectorAll("[data-route-export]").forEach(button => {
    button.addEventListener("click", () => exportRouteFormat(button.dataset.routeExport).catch(setErrorStatus));
  });
  elements.addCustomCoordBtn.addEventListener("click", addCustomWaypoint);
}
