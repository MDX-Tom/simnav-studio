import Foundation
import WebKit

final class MapBridgeScriptHandler: NSObject, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    // Lives only as long as this map view, not in preferences or on disk.
    // WebKit can reclaim its content process while the native scene survives.
    private var workspace: String?
    var pickLogFile: (() async throws -> URL?)?
    var shareLogFile: ((URL) throws -> Void)?

    private func isTrusted(_ frame: WKFrameInfo) -> Bool {
        guard frame.isMainFrame, let url = frame.request.url else { return false }
        if url.absoluteString == "navplanner://app/map.html" { return true }
        guard url.isFileURL, let bundled = Bundle.main.url(forResource: "map", withExtension: "html", subdirectory: "Web") else {
            return false
        }
        return url.resolvingSymlinksInPath().standardizedFileURL == bundled.resolvingSymlinksInPath().standardizedFileURL
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        if message.name == "flightLog" {
            guard isTrusted(message.frameInfo), let environment,
                  let body = message.body as? String, body.utf8.count <= 6_500_000,
                  let command = try? JSONDecoder().decode(FlightLogCommand.self, from: Data(body.utf8)),
                  command.action == "shareImage" || body.utf8.count <= 2_000_000 else {
                replyHandler(nil, "invalid")
                return
            }
            Task { @MainActor in
                do {
                    let reply: FlightLogReply
                    if command.action == "import" {
                        guard let url = try await self.pickLogFile?() else {
                            replyHandler("{}", nil)
                            return
                        }
                        reply = try await environment.flightLog.importFile(url)
                    } else {
                        reply = try await environment.flightLog.perform(command)
                    }
                    if let file = reply.file {
                        do {
                            guard let share = self.shareLogFile else { throw FlightLogError("unavailable") }
                            try share(file)
                        } catch {
                            FlightLogExports.remove(file)
                            throw error
                        }
                    }
                    replyHandler(String(decoding: reply.data, as: UTF8.self), nil)
                } catch {
                    replyHandler(nil, (error as? FlightLogError)?.code ?? "storage")
                }
            }
            return
        }
        guard message.name == "workspace", isTrusted(message.frameInfo) else {
            replyHandler(nil, nil)
            return
        }
        if let snapshot = message.body as? String {
            workspace = !snapshot.isEmpty && snapshot.utf8.count <= 2_000_000 ? snapshot : nil
            replyHandler(nil, nil)
        } else {
            replyHandler(workspace, nil)
        }
    }

    weak var environment: AppEnvironment?
    var selectDatabaseHandler: (() -> Void)?
    var importOfflineMapHandler: (() -> Void)?
    var importFR24GPXHandler: (() -> Void)?
    var setAppIconHandler: ((String) -> Void)?
    var openFR24VerificationHandler: (() -> Void)?
    var syncFR24SessionHandler: (() -> Void)?
    var openFR24CacheDirectoryHandler: (() -> Void)?
    var shareFileHandler: ((String, String) -> Void)?
    var exportTextFileHandler: ((String, String, String) -> Void)?
    var pickFlightPlanFileHandler: (() -> Void)?
    var focusFormControlHandler: (() -> Void)?
    var blurFormControlHandler: (() -> Void)?

    init(environment: AppEnvironment) {
        self.environment = environment
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard isTrusted(message.frameInfo), let event = message.body as? [String: Any] else { return }
        let type = navString(event["type"])
        if type == "runtimeDiagnostic" {
#if DEBUG
            writeRuntimeDiagnostic(event["payload"] as? [String: Any] ?? [:])
#endif
            return
        }
        if type == "focusFormControl" {
            if Thread.isMainThread {
                focusFormControlHandler?()
            } else {
                DispatchQueue.main.async { [weak self] in
                    self?.focusFormControlHandler?()
                }
            }
            return
        }
        if type == "blurFormControl" {
            if Thread.isMainThread {
                blurFormControlHandler?()
            } else {
                DispatchQueue.main.async { [weak self] in
                    self?.blurFormControlHandler?()
                }
            }
            return
        }
        DispatchQueue.main.async { [weak self] in
            if type == "selectDatabase" {
                self?.selectDatabaseHandler?()
                return
            }
            if type == "importOfflineMap" {
                self?.importOfflineMapHandler?()
                return
            }
            if type == "importFR24GPX" {
                self?.importFR24GPXHandler?()
                return
            }
            if type == "setAppIcon" {
                let payload = event["payload"] as? [String: Any] ?? [:]
                self?.setAppIconHandler?(navString(payload["iconChoice"]))
                return
            }
            if type == "openFR24Verification" {
                self?.openFR24VerificationHandler?()
                return
            }
            if type == "syncFR24Session" {
                self?.syncFR24SessionHandler?()
                return
            }
            if type == "openFR24CacheDirectory" {
                self?.openFR24CacheDirectoryHandler?()
                return
            }
            if type == "shareFile" {
                let payload = event["payload"] as? [String: Any] ?? [:]
                self?.shareFileHandler?(navString(payload["path"]), navString(payload["title"]))
                return
            }
            if type == "exportTextFile" {
                let payload = (event["payload"] as? [String: Any]) ?? event
                self?.exportTextFileHandler?(
                    navString(payload["filename"]),
                    navString(payload["content"]),
                    navString(payload["mimeType"])
                )
                return
            }
            if type == "pickFlightPlanFile" {
                self?.pickFlightPlanFileHandler?()
                return
            }
            self?.environment?.handleMapEvent(event)
        }
    }

#if DEBUG
    private func writeRuntimeDiagnostic(_ payload: [String: Any]) {
        let rawLevel = navString(payload["level"]).lowercased()
        let level = rawLevel == "warning" ? "warning" : "error"
        let message = String(navString(payload["message"]).prefix(8_000))
        let source = String(navString(payload["source"]).prefix(2_000))
        let line = navString(payload["line"])
        let column = navString(payload["column"])
        let stack = String(navString(payload["stack"]).prefix(12_000))

        var location = source
        if !line.isEmpty, line != "0" {
            location += ":\(line)"
            if !column.isEmpty, column != "0" {
                location += ":\(column)"
            }
        }

        var output = "[NavPlanner JS \(level)]"
        if !location.isEmpty {
            output += " \(location)"
        }
        output += " \(message)"
        if !stack.isEmpty {
            output += "\n\(stack)"
        }
        output += "\n"
        FileHandle.standardError.write(Data(output.utf8))
    }
#endif
}
