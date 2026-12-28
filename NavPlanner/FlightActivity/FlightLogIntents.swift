#if os(iOS) && !targetEnvironment(macCatalyst)
import AppIntents
import Foundation

// LiveActivityIntent performs in the host app. Neither the extension nor a
// shortcut creates a second recorder or accesses the SQLite journal directly.
struct FlightLogActions: Sendable {
    typealias Handler = @MainActor @Sendable (String, String?) async throws -> Void
    let perform: Handler

    @MainActor
    static func register(_ perform: @escaping Handler) {
        AppDependencyManager.shared.add(dependency: Self(perform: perform))
    }

    private static var prefersChinese: Bool {
        let language = UserDefaults.standard.string(forKey: "SimNavLanguage")
            ?? Locale.preferredLanguages.first ?? "en"
        return language.hasPrefix("zh")
    }

    static var markName: String { prefersChinese ? "标记" : "Mark" }

    // Localize the intent result without changing the error codes used by
    // the recorder, its tests, and the Web bridge.
    enum ActionError: LocalizedError {
        case recorder(String)

        var errorDescription: String? {
            let text: (zh: String, en: String)
            switch self {
            case .recorder("stale"):
                text = ("此操作不再适用于当前飞行记录。", "This action no longer applies to the current flight log.")
            case .recorder("foreground"), .recorder("backgroundStart"):
                text = ("应用未进入前台。请打开飞行记录后继续。", "The app did not become active. Open the flight log to resume.")
            case .recorder("precision"), .recorder("denied"), .recorder("restricted"), .recorder("disabled"):
                text = ("请开启精确定位后继续记录。", "Enable Precise Location before resuming the recording.")
            case .recorder("receiver"), .recorder("source"):
                text = ("请在飞行记录中检查定位接收器。", "Check the location receiver in Flight Log.")
            case .recorder("busy"):
                text = ("飞行记录正在处理另一个操作，请重试。", "Flight Log is handling another action. Please try again.")
            case .recorder("storage"):
                text = ("无法读写飞行记录，请检查可用存储空间。", "Could not access the flight log. Check available storage.")
            default:
                text = ("暂时无法执行飞行记录操作，请在应用内重试。", "The flight log action is unavailable. Try again in the app.")
            }
            return FlightLogActions.prefersChinese ? text.zh : text.en
        }
    }
}

struct MarkFlightLogIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Mark Flight"
    @Parameter(title: "Flight Log ID") var logID: String?
    @Dependency private var actions: FlightLogActions

    init() {}
    init(id: String) { logID = id }

    func perform() async throws -> some IntentResult {
        try await actions.perform("mark", logID)
        return .result()
    }
}

struct PauseFlightLogIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Pause Flight Recording"
    @Parameter(title: "Flight Log ID") var logID: String?
    @Dependency private var actions: FlightLogActions

    init() {}
    init(id: String) { logID = id }

    func perform() async throws -> some IntentResult {
        try await actions.perform("pause", logID)
        return .result()
    }
}

struct ResumeFlightLogIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Resume Flight Recording"
    // Pause releases location access. Establish the next session in the
    // foreground; a background-only resume could otherwise record no fixes.
    static var openAppWhenRun = true
    @Parameter(title: "Flight Log ID") var logID: String?
    @Dependency private var actions: FlightLogActions

    init() {}
    init(id: String) { logID = id }

    func perform() async throws -> some IntentResult {
        try await actions.perform("resume", logID)
        return .result()
    }
}
#endif
