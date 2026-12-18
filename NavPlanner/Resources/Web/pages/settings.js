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
    resetAllSettingsAndCaches,
    applyThemeMode,
    applyDarkMapEnabled,
    applyUIZoomLevel,
    applyLanguageMode,
    applyWeightUnit,
    applyPressureUnit,
    applyAppIconStyle,
    applyAppIconChoice,
    applyMapSourceChoice,
    applyOnlineMapProvider,
    applyMapTileZoomOffset,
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
  elements.resetAllSettingsButton?.addEventListener("click", () => {
    resetAllSettingsAndCaches().catch(setErrorStatus);
  });
  elements.themeChoiceButtons.forEach((button) => {
    button.addEventListener("click", () => applyThemeMode(button.dataset.themeChoice));
  });
  elements.darkMapToggle?.addEventListener("change", () => {
    applyDarkMapEnabled(elements.darkMapToggle.checked);
  });
  elements.uiZoomInput?.addEventListener("input", () => {
    applyUIZoomLevel(elements.uiZoomInput.value, { announce: false });
  });
  elements.uiZoomInput?.addEventListener("change", () => {
    applyUIZoomLevel(elements.uiZoomInput.value, { announce: true });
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
  elements.mapTileZoomOffsetInput?.addEventListener("input", () => {
    applyMapTileZoomOffset(elements.mapTileZoomOffsetInput.value, { announce: false });
  });
  elements.mapTileZoomOffsetInput?.addEventListener("change", () => {
    applyMapTileZoomOffset(elements.mapTileZoomOffsetInput.value, { announce: true });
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
