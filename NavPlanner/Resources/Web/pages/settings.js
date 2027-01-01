export function registerSettingsPage(context) {
  const {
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
    applyThemeMode,
    applyDarkMapEnabled,
    applyLanguageMode,
    applyWeightUnit,
    applyPressureUnit,
    applyAppIconStyle,
    applyAppIconChoice,
    applyMapSourceChoice,
    applyOnlineMapProvider,
    applyOfflineVectorStyle,
    applyOfflineRelief,
    setStatus,
    setErrorStatus,
    exportWorkspace,
    importWorkspace,
    applyTelemetryUdpConfig,
    clearTelemetryTrail,
    refreshTelemetryState,
  } = context;

  elements.selectDatabaseButton?.addEventListener("click", requestDatabaseSelection);
  elements.refreshDatabaseListButton?.addEventListener("click", () => {
    refreshDatabaseList({ announce: true }).catch(setErrorStatus);
  });
  elements.restoreBundledDatabaseButton?.addEventListener("click", () => {
    restoreBundledDatabase().catch(setErrorStatus);
  });
  elements.databaseSearchInput?.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter") {
      event.preventDefault();
      refreshDatabaseList({ announce: true }).catch(setErrorStatus);
    }
  });
  elements.databaseList?.addEventListener("click", handleDatabaseListAction);
  elements.manageOfflineMapsButton?.addEventListener("click", () => openOfflineMapManagerFromSettings("manage"));
  elements.refreshOfflineMapsButton?.addEventListener("click", () => {
    refreshOfflineMapStatus()
      .then(() => setStatus(t("offline.statusRefreshed")))
      .catch(setErrorStatus);
  });
  elements.refreshMapCacheButton?.addEventListener("click", () => {
    refreshMapCacheStatus({ announce: true }).catch(setErrorStatus);
  });
  elements.clearMapCacheButton?.addEventListener("click", () => {
    clearMapCache().catch(setErrorStatus);
  });
  elements.themeChoiceButtons.forEach((button) => {
    button.addEventListener("click", () => applyThemeMode(button.dataset.themeChoice));
  });
  elements.darkMapToggle?.addEventListener("change", () => {
    applyDarkMapEnabled(elements.darkMapToggle.checked);
  });
  elements.languageChoiceButtons.forEach((button) => {
    button.addEventListener("click", () => applyLanguageMode(button.dataset.languageChoice));
  });
  elements.weightUnitButtons.forEach((button) => {
    button.addEventListener("click", () => applyWeightUnit(button.dataset.weightUnitChoice));
  });
  elements.pressureUnitButtons.forEach((button) => {
    button.addEventListener("click", () => applyPressureUnit(button.dataset.pressureUnitChoice));
  });
  elements.appIconStyleButtons.forEach((button) => {
    button.addEventListener("click", () => applyAppIconStyle(button.dataset.appIconStyle));
  });
  elements.appIconVariantButtons.forEach((button) => {
    button.addEventListener("click", () => applyAppIconChoice(button.dataset.appIconVariant));
  });
  elements.mapSourceChoiceButtons.forEach((button) => {
    button.addEventListener("click", () => applyMapSourceChoice(button.dataset.mapSourceChoice));
  });
  elements.onlineMapProviderButtons.forEach((button) => {
    button.addEventListener("click", () => applyOnlineMapProvider(button.dataset.onlineMapProvider));
  });
  elements.offlineVectorStyleButtons.forEach((button) => {
    button.addEventListener("change", () => {
      if (button.checked) applyOfflineVectorStyle(button.value);
    });
  });
  elements.offlineReliefToggle?.addEventListener("change", () => {
    applyOfflineRelief(elements.offlineReliefToggle.checked);
  });
  if (typeof exportWorkspace === "function") {
    (elements.settingsExportWorkspaceButton || document.getElementById("settingsExportWorkspaceBtn"))
      ?.addEventListener("click", () => Promise.resolve(exportWorkspace()).catch(setErrorStatus));
  }
  if (typeof importWorkspace === "function") {
    (elements.settingsImportWorkspaceButton || document.getElementById("settingsImportWorkspaceBtn"))
      ?.addEventListener("click", () => Promise.resolve(importWorkspace()).catch(setErrorStatus));
  }
  if (typeof applyTelemetryUdpConfig === "function") {
    const udpToggleBtn = elements.telemetryUdpToggleBtn || document.getElementById("telemetryUdpToggleBtn");
    const udpPortInput = elements.telemetryUdpPortInput || document.getElementById("telemetryUdpPortInput");
    let lastSubmittedUdpPort = "";
    udpPortInput?.addEventListener("input", () => {
      lastSubmittedUdpPort = "";
    });
    udpToggleBtn?.addEventListener("click", () => {
      const currentVal = String(udpPortInput?.value || "").trim();
      lastSubmittedUdpPort = currentVal;
      Promise.resolve(applyTelemetryUdpConfig({ toggle: true, port: currentVal })).catch(setErrorStatus);
    });
    udpPortInput?.addEventListener("change", () => {
      const currentVal = String(udpPortInput.value || "").trim();
      if (lastSubmittedUdpPort && lastSubmittedUdpPort === currentVal) {
        return;
      }
      Promise.resolve(applyTelemetryUdpConfig({ port: currentVal, onlyIfListening: true })).catch(setErrorStatus);
    });
    udpPortInput?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (event.isComposing || event.keyCode === 229) return;
        const currentVal = String(udpPortInput.value || "").trim();
        lastSubmittedUdpPort = currentVal;
        Promise.resolve(applyTelemetryUdpConfig({ port: currentVal })).catch(setErrorStatus);
      }
    });
  }
  if (typeof clearTelemetryTrail === "function") {
    (elements.telemetrySettingsClearTrailBtn || document.getElementById("telemetrySettingsClearTrailBtn"))
      ?.addEventListener("click", () => Promise.resolve(clearTelemetryTrail()).catch(setErrorStatus));
  }
  if (typeof refreshTelemetryState === "function") {
    (elements.telemetryRefreshStateBtn || document.getElementById("telemetryRefreshStateBtn"))
      ?.addEventListener("click", () => Promise.resolve(refreshTelemetryState({ announce: true })).catch(setErrorStatus));
  }
}

// Scope the destructive part of a reset to the user's explicit choices.
// Leave completed domains unchecked on retry, including after a partial error.
export function setupReset({ trigger, t, domains, estimates, recording }) {
  const dialog = document.getElementById("resetReview");
  const form = dialog.querySelector("form");
  const run = form.querySelector(".primary-button");
  const cancel = form.querySelector(".ghost-button");
  const status = dialog.querySelector('[role="status"]');
  const choices = Array.from(form.querySelectorAll("input"));
  let busy = false;
  const note = (key, text) => {
    const output = form.querySelector(`[data-reset-note="${key}"]`);
    output.textContent = text || "";
  };
  function sync() {
    run.disabled = busy || !choices.some(control => control.checked && !control.disabled);
  }

  trigger.addEventListener("click", () => {
    const summary = estimates();
    status.textContent = "";
    run.textContent = t("settings.resetSelected");
    cancel.textContent = t("plan.compare.cancel");
    for (const choice of choices) {
      const key = choice.value;
      const skip = key === "log" && recording();
      choice.checked = false;
      choice.disabled = skip;
      note(key, skip ? t("settings.resetBusy") : summary[key]);
    }
    sync();
    dialog.showModal();
    dialog.scrollTop = 0;
  });
  form.addEventListener("change", sync);
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || run.disabled) return;
    const selected = choices.filter(control => control.checked && !control.disabled);
    for (const control of choices) control.disabled = true;
    busy = true;
    trigger.disabled = run.disabled = cancel.disabled = true;
    run.textContent = t("settings.resetAllWorking");
    const outcomes = new Map();
    try {
      for (const choice of selected) {
        const key = choice.value;
        if (key === "preferences" && (outcomes.get("map") === "failed" || outcomes.get("fr24") === "failed")) {
          outcomes.set(key, "deferred");
          continue;
        }
        try {
          const result = await domains[key]();
          outcomes.set(key, result === false ? "busy" : "done");
          choice.checked = result === false;
        } catch {
          outcomes.set(key, "failed");
        }
      }
    } finally {
      busy = false;
      trigger.disabled = cancel.disabled = false;
      for (const choice of choices) {
        choice.disabled = choice.value === "log" && recording();
        const result = outcomes.get(choice.value);
        if (result) note(choice.value, t("settings.reset." + result));
      }
      const complete = selected.length === [...outcomes.values()].filter(item => item === "done").length;
      status.textContent = t(complete ? "settings.resetDone" : "settings.resetPartial");
      run.textContent = t(complete ? "settings.resetSelected" : "settings.resetRetry");
      cancel.textContent = t("map.done");
      sync();
      cancel.focus();
    }
  });
}

export function installSettingsShortcuts(openMaps) {
  document.getElementById("settingsShortcuts").addEventListener("click", event => {
    const shortcut = event.target.closest("button");
    if (!shortcut) return;
    if (shortcut.id === "currentMap") return openMaps("manage");
    const target = document.getElementById(shortcut.dataset.settingsTarget);
    if (!target) return;
    target.scrollIntoView({ block: "start" });
    const first = target.querySelector('button:not([disabled]),input:not([disabled]),summary');
    first?.focus({ preventScroll: true });
  });
}
