import Combine
import Foundation
import UIKit

private let legacyAppIconChoices: [String: String] = [
    "day-high": "style3-day-high",
    "primary": "style3-day-medium",
    "day-soft": "style3-day-soft",
    "night-high": "style3-night-high",
    "night-medium": "style3-night-medium",
    "night-soft": "style3-night-soft"
]

private func normalizedAppIconChoice(_ choice: String?) -> String {
    guard let choice, !choice.isEmpty else { return "style1-day-medium" }
    if let migrated = legacyAppIconChoices[choice] {
        return migrated
    }
    let styles = ["style1", "style2", "style3"]
    let variants = ["day-high", "day-medium", "day-soft", "night-high", "night-medium", "night-soft"]
    return styles.contains { style in variants.contains { choice == "\(style)-\($0)" } }
        ? choice
        : "style1-day-medium"
}

@MainActor
final class AppEnvironment: ObservableObject {
    let dataStore: LocalDataStore
    let plannerService: PlannerService
    let mapStore: MapStore
    let flightLog = FlightLogController.shared

    @Published var webThemeMode = "system"
    @Published var webEffectiveTheme = "night"
    var appIconChoice = normalizedAppIconChoice(
        UserDefaults.standard.string(forKey: "NavPlannerAppIconChoice")
    )

    init() {
        let dataStore = LocalDataStore()
        let plannerService = PlannerService(dataStore: dataStore)
        self.dataStore = dataStore
        self.plannerService = plannerService
        self.mapStore = MapStore()
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 0.35) {
            plannerService.prewarmAirportIndex()
        }
    }

    func handleMapEvent(_ event: [String: Any]) {
        let type = navString(event["type"])
        let payload = event["payload"] as? [String: Any] ?? [:]
        if type == "languageChanged", let language = payload["language"] as? String,
           ["en", "zh-Hans"].contains(language) {
            UserDefaults.standard.set(language, forKey: "SimNavLanguage")
            flightLog.languageChanged()
            return
        }
        guard type == "themeChanged" else { return }
        updateWebTheme(
            mode: navString(payload["mode"]),
            effectiveTheme: navString(payload["effectiveTheme"])
        )
    }

    func updateWebTheme(mode: String, effectiveTheme: String) {
        let normalizedMode = ["system", "day", "night"].contains(mode) ? mode : "system"
        let normalizedEffective = ["day", "night"].contains(effectiveTheme) ? effectiveTheme : "night"
        if webThemeMode != normalizedMode {
            webThemeMode = normalizedMode
        }
        if webEffectiveTheme != normalizedEffective {
            webEffectiveTheme = normalizedEffective
        }
    }

    func setAppIconChoice(_ choice: String, completion: @escaping ([String: Any]) -> Void) {
        let iconOptions: [String: (iconName: String?, label: String)] = [
            "style1-day-high": ("AppIconStyle1DayHigh", "风格1 · 日间高饱和"),
            "style1-day-medium": (nil, "风格1 · 日间默认"),
            "style1-day-soft": ("AppIconStyle1DaySoft", "风格1 · 日间柔和"),
            "style1-night-high": ("AppIconStyle1NightHigh", "风格1 · 夜间高饱和"),
            "style1-night-medium": ("AppIconStyle1NightMedium", "风格1 · 夜间默认"),
            "style1-night-soft": ("AppIconStyle1NightSoft", "风格1 · 夜间柔和"),
            "style2-day-high": ("AppIconStyle2DayHigh", "风格2 · 日间高饱和"),
            "style2-day-medium": ("AppIconStyle2DayMedium", "风格2 · 日间默认"),
            "style2-day-soft": ("AppIconStyle2DaySoft", "风格2 · 日间柔和"),
            "style2-night-high": ("AppIconStyle2NightHigh", "风格2 · 夜间高饱和"),
            "style2-night-medium": ("AppIconStyle2NightMedium", "风格2 · 夜间默认"),
            "style2-night-soft": ("AppIconStyle2NightSoft", "风格2 · 夜间柔和"),
            "style3-day-high": ("AppIconDayHigh", "风格3 · 日间高饱和"),
            "style3-day-medium": ("AppIconStyle3DayMedium", "风格3 · 日间默认"),
            "style3-day-soft": ("AppIconDaySoft", "风格3 · 日间柔和"),
            "style3-night-high": ("AppIconNightHigh", "风格3 · 夜间高饱和"),
            "style3-night-medium": ("AppIconNightMedium", "风格3 · 夜间默认"),
            "style3-night-soft": ("AppIconNightSoft", "风格3 · 夜间柔和")
        ]
        let normalized = normalizedAppIconChoice(choice)
        let iconName = iconOptions[normalized]?.iconName ?? nil
        guard UIApplication.shared.supportsAlternateIcons else {
            if ProcessInfo.processInfo.isMacCatalystApp {
                appIconChoice = normalized
                UserDefaults.standard.set(normalized, forKey: "NavPlannerAppIconChoice")
                completion([
                    "icon_choice": normalized,
                    "persisted_only": true,
                    "message": "已保存图标选择；Mac 版的 Dock 与访达图标保持默认。"
                ])
                return
            }
            completion([
                "icon_choice": appIconChoice,
                "error": true,
                "message": "当前系统不支持切换 App 图标。"
            ])
            return
        }
        if UIApplication.shared.alternateIconName == iconName {
            appIconChoice = normalized
            UserDefaults.standard.set(normalized, forKey: "NavPlannerAppIconChoice")
            completion([
                "icon_choice": normalized,
                "message": "应用图标已是当前选择。"
            ])
            return
        }
        UIApplication.shared.setAlternateIconName(iconName) { [weak self] error in
            Task { @MainActor in
                guard let self else { return }
                if let error {
                    completion([
                        "icon_choice": self.appIconChoice,
                        "error": true,
                        "message": "切换应用图标失败：\(error.localizedDescription)"
                    ])
                    return
                }
                self.appIconChoice = normalized
                UserDefaults.standard.set(normalized, forKey: "NavPlannerAppIconChoice")
                let label = iconOptions[normalized]?.label ?? "默认"
                completion([
                    "icon_choice": normalized,
                    "message": "已切换为\(label)应用图标。"
                ])
            }
        }
    }

}
