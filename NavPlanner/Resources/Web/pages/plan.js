export function registerPlanPage(context) {
  const {
    elements,
    buildRoute,
    clearAllMapDrawings,
    resetAndReplan,
    stopActiveRouteOperation,
    swapAirports,
    importFlightPlan,
    importSimBrief,
    exportRouteFormat,
    addCustomWaypoint,
    clearAvoidFixes,
    setErrorStatus,
  } = context;

  const onError = typeof setErrorStatus === "function" ? setErrorStatus : () => {};

  elements.planButton?.addEventListener("click", buildRoute);
  elements.recalculateButton?.addEventListener("click", () => buildRoute({ forceAuto: true }));
  elements.planClearTrackButton?.addEventListener("click", clearAllMapDrawings);
  elements.resetAndReplanButton?.addEventListener("click", resetAndReplan);
  elements.stopRequestButton?.addEventListener("click", stopActiveRouteOperation);

  if (typeof swapAirports === "function") {
    (elements.swapAirportsButton || document.getElementById("swapAirportsBtn"))
      ?.addEventListener("click", () => Promise.resolve(swapAirports()).catch(onError));
  }
  if (typeof importFlightPlan === "function") {
    (elements.planImportFlightPlanButton || document.getElementById("planImportFlightPlanBtn"))
      ?.addEventListener("click", () => Promise.resolve(importFlightPlan()).catch(onError));
  }
  if (typeof importSimBrief === "function") {
    (elements.simbriefImportButton || document.getElementById("simbriefImportBtn"))
      ?.addEventListener("click", () => Promise.resolve(importSimBrief()).catch(onError));
    (elements.simbriefUsernameInput || document.getElementById("simbriefUsernameInput"))
      ?.addEventListener("keydown", (event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") {
          event.preventDefault();
          Promise.resolve(importSimBrief()).catch(onError);
        }
      });
  }
  if (typeof exportRouteFormat === "function") {
    const exportButtons = elements.planExchangeButtons || document.querySelectorAll("[data-route-export]");
    exportButtons.forEach((button) => {
      button.addEventListener("click", () => {
        const format = button.dataset.routeExport || button.dataset.exportFormat;
        if (format) {
          Promise.resolve(exportRouteFormat(format)).catch(onError);
        }
      });
    });
  }
  if (typeof addCustomWaypoint === "function") {
    (elements.addCustomCoordBtn || document.getElementById("addCustomCoordBtn"))
      ?.addEventListener("click", () => Promise.resolve(addCustomWaypoint()).catch(onError));
  }
  if (typeof clearAvoidFixes === "function") {
    const clearButton = document.querySelector("[data-avoid-clear]");
    if (clearButton) {
      clearButton.addEventListener("click", () => Promise.resolve(clearAvoidFixes()).catch(onError));
    } else {
      (elements.waypointAvoidList || document.getElementById("waypointAvoidList"))
        ?.addEventListener("click", (event) => {
          if (event.target instanceof Element && event.target.closest("[data-avoid-clear]")) {
            Promise.resolve(clearAvoidFixes()).catch(onError);
          }
        });
    }
  }
}
