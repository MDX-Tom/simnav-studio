import Foundation

extension Notification.Name {
    static let simNavShortcutRoute = Notification.Name("SimNavShortcutRouteNotification")
}

let SimNavShortcutRouteNotification = Notification.Name.simNavShortcutRoute

@MainActor
final class SimNavShortcutRouteStore {
    static let shared = SimNavShortcutRouteStore()
    private var pendingRoute: (departure: String, arrival: String)?

    private init() {}

    func storePendingRoute(departure: String, arrival: String) {
        pendingRoute = (departure, arrival)
    }

    func consumePendingRoute() -> (departure: String, arrival: String)? {
        defer { pendingRoute = nil }
        return pendingRoute
    }
}

#if canImport(AppIntents) && !os(Linux) && !os(Windows)
import AppIntents

@available(iOS 16.0, macCatalyst 16.0, macOS 13.0, *)
struct PlanFlightRouteIntent: AppIntent {
    static var title: LocalizedStringResource = "Plan Flight Route"
    static var description = IntentDescription(
        "Open SimNav Studio and plan a flight route between a departure and arrival airport."
    )
    static var openAppWhenRun: Bool = true

    @Parameter(title: "Departure ICAO", default: "ZBAA")
    var departure: String

    @Parameter(title: "Arrival ICAO", default: "ZULS")
    var arrival: String

    static var parameterSummary: some ParameterSummary {
        Summary("Plan flight route from \(\.$departure) to \(\.$arrival)")
    }

    init() {}

    init(departure: String, arrival: String) {
        self.departure = departure
        self.arrival = arrival
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        let normalizedDeparture = departure.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let normalizedArrival = arrival.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        SimNavShortcutRouteStore.shared.storePendingRoute(
            departure: normalizedDeparture,
            arrival: normalizedArrival
        )
        NotificationCenter.default.post(
            name: SimNavShortcutRouteNotification,
            object: nil,
            userInfo: [
                "departure": normalizedDeparture,
                "arrival": normalizedArrival
            ]
        )
        return .result()
    }
}

@available(iOS 16.0, macCatalyst 16.0, macOS 13.0, *)
struct SimNavShortcutsProvider: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: PlanFlightRouteIntent(),
            phrases: [
                "Plan a flight route in \(.applicationName)",
                "Plan route in \(.applicationName)",
                "在\(.applicationName)中规划航路",
                "用\(.applicationName)规划航线"
            ],
            shortTitle: "Plan Flight Route",
            systemImageName: "airplane.departure"
        )
#if os(iOS) && !targetEnvironment(macCatalyst)
        AppShortcut(intent: MarkFlightLogIntent(),
                    phrases: ["Mark flight in \(.applicationName)", "在\(.applicationName)中标记飞行"],
                    shortTitle: "Mark Flight", systemImageName: "flag")
        AppShortcut(intent: PauseFlightLogIntent(),
                    phrases: ["Pause recording in \(.applicationName)", "在\(.applicationName)中暂停记录"],
                    shortTitle: "Pause Flight Recording", systemImageName: "pause")
        AppShortcut(intent: ResumeFlightLogIntent(),
                    phrases: ["Resume recording in \(.applicationName)", "在\(.applicationName)中继续记录"],
                    shortTitle: "Resume Flight Recording", systemImageName: "play")
#endif
    }
}
#endif
