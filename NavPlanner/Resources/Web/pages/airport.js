import { computeRunwayWind } from "../shared/route-exchange.js";

function measurement(value) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function metarObservation(metar, now = Date.now()) {
  const stamp = Date.parse(metar?.observed_at || "");
  if (!Number.isFinite(stamp)) return { time: "—", stale: false };
  const time = new Date(stamp).toISOString().slice(5, 16).replace("T", " ") + "Z";
  return { time, stale: now - stamp > 2 * 3600000 || stamp - now > 10 * 60000 };
}

// METAR reports true direction. Magnetic bearing is useful as runway
// information but is not a substitute for an absent true bearing.
export function runwayWind(bearing, metar) {
  const speed = measurement(metar?.wind_speed_kt);
  const direction = measurement(metar?.wind_dir_deg);
  const heading = measurement(bearing);
  if (!metar?.available || metar.wind_variable || speed === null || speed <= 0
      || direction === null || direction < 0 || direction > 360
      || heading === null || heading < 0 || heading > 360 || metarObservation(metar).stale) return null;
  return computeRunwayWind(heading, direction, speed, measurement(metar.wind_gust_kt));
}

export function windSummary(metar) {
  const speed = measurement(metar.wind_speed_kt);
  const gust = measurement(metar.wind_gust_kt);
  const direction = measurement(metar.wind_dir_deg);
  if (speed === 0) return "CALM";
  const heading = metar.wind_variable ? "VRB" : direction !== null && direction >= 0 && direction <= 360
    ? String(Math.round(direction)).padStart(3, "0") + "°" : "—";
  if (speed === null || speed < 0) return heading === "—" ? "—" : heading + " —";
  const peak = gust !== null && gust > speed ? "G" + Math.round(gust) : "";
  return `${heading} ${Math.round(speed)}${peak}kt`;
}

export function pressureSummary(metar, unit) {
  const hpa = measurement(metar.altimeter_hpa);
  const inches = measurement(metar.altimeter_inhg);
  if (!(hpa > 0) && !(inches > 0)) return "QNH —";
  if (unit === "hpa") return `QNH ${Math.round(hpa > 0 ? hpa : inches * 33.8639)} hPa`;
  return `QNH ${(inches > 0 ? inches : hpa / 33.8639).toFixed(2)} inHg`;
}

export function temperatureSummary(value) {
  const degrees = measurement(value);
  return degrees === null ? "—" : Math.round(degrees) + "°C";
}

export function rankedRunways(runways, metar, byWind) {
  const list = (runways || []).map(item => ({ item, wind: runwayWind(item.runway_true_bearing, metar) }));
  const ordered = list.slice().sort((a, b) => {
    const aWind = a.wind?.headwindKt ?? -Infinity;
    const bWind = b.wind?.headwindKt ?? -Infinity;
    return bWind - aWind || a.item.runway_identifier.localeCompare(b.item.runway_identifier);
  });
  const best = ordered.find(entry => entry.wind?.favorable && entry.wind.headwindKt > 0);
  return {
    list: byWind ? ordered : list,
    best: best?.item.runway_identifier || "",
    hasWind: ordered.some(entry => entry.wind),
  };
}

export function registerAirportPage(context) {
  const {
    elements,
    map,
    airportSlots,
    airportForSlot,
    setActiveAirportSlot,
    refreshAirportMetar,
    searchAirport,
    hideSearchResults,
  } = context;

  elements.airportEmpty.addEventListener("click", searchAirport);
  for (const slot of airportSlots) {
    const input = elements[`${slot}Input`];
    const results = elements[`${slot}Results`];
    input.closest(".search-wrap").addEventListener("keydown", event => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229
          || event.ctrlKey || event.metaKey || event.altKey || results.classList.contains("hidden")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        hideSearchResults();
        input.focus({ preventScroll: true });
        return;
      }
      const rows = [...results.querySelectorAll("button")];
      if (!rows.length) return;
      if (event.key === "Enter" && event.target === input) {
        event.preventDefault();
        rows[0].click();
        return;
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      const index = rows.indexOf(event.target);
      const next = event.key === "ArrowDown" ? index + 1 : index < 0 ? rows.length - 1 : index - 1;
      const target = rows[next] || input;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest" });
    }, true);
  }

  function focusAirportSlot(slot) {
    const airport = airportForSlot(slot);
    if (!airport) {
      return;
    }
    map.flyTo(
      [airport.airport_ref_latitude, airport.airport_ref_longitude],
      9,
      { duration: 0.7 },
    );
  }

  elements.focusDepartureButton?.addEventListener("click", () => focusAirportSlot("departure"));
  elements.focusArrivalButton?.addEventListener("click", () => focusAirportSlot("arrival"));
  elements.focusManualButton?.addEventListener("click", () => focusAirportSlot("manual"));
  (elements.focusAlternateButton || document.getElementById("focusAlternateButton"))
    ?.addEventListener("click", () => focusAirportSlot("alternate"));

  if (typeof refreshAirportMetar === "function") {
    airportSlots.forEach((slot) => {
      const btn = elements[`${slot}MetarRefreshButton`] || document.getElementById(`${slot}MetarRefreshBtn`);
      btn?.addEventListener("click", () => {
        Promise.resolve(refreshAirportMetar(slot, { force: true })).catch(() => {});
      });
    });
  }

  airportSlots.forEach((slot) => {
    elements[`${slot}AirportTab`]?.addEventListener("click", () => setActiveAirportSlot(slot));
  });
}
