import Foundation
import UIKit

/// One per application, not per web view or window. Sensor callbacks and all
/// recording transitions enter the same FIFO; a background batch cannot race
/// ahead of start, or overtake the last commit at stop.
@MainActor
final class FlightLogController {
    private let service: FlightLogService
    private let writer = DispatchQueue(label: "com.simnav.flight-log", qos: .userInitiated)
    private let source: FlightLogSource?
    private let defaultsKey = "NavPlannerFlightLogSettings"
    private let imageCleanup: Task<Void, Never>
    private let imageDirectory = FileManager.default.temporaryDirectory
        .appendingPathComponent("SimNavFlightCards", isDirectory: true)
    private var settings = FlightLogSettings()
    private var recordingID: String?
    private var previewSince: Double?
    private var previewFix: FlightLogPoint?
    private var previewTimeout: Task<Void, Never>?
    private var previewEpoch = 0
    private var pendingStart: (id: UUID, command: FlightLogCommand)?
    private var startError: String?
    private var startTask: Task<Void, Never>?
    private var requestedPrecisionForStart = false
    private var pendingLink: String?
    private var changing = false
    private var priorIdle: Bool?
    private var generation = 0
    private var sceneObservers: [NSObjectProtocol] = []
#if !targetEnvironment(macCatalyst)
    // Even reading Activity.activities can start a simulator system process.
    // Keep that renderer out of ordinary headless runs, not just its updates.
    private let activity: FlightLogActivity? = {
        let process = ProcessInfo.processInfo
        guard !process.navPlannerIsRunningOnMac else { return nil }
#if targetEnvironment(simulator)
        guard process.arguments.contains("-FlightLogSimulatorActivities") else { return nil }
#endif
        return FlightLogActivity()
    }()
#endif

    init(source supplied: FlightLogSource? = nil) {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        service = FlightLogService(root: (support ?? FileManager.default.temporaryDirectory)
            .appendingPathComponent("NavPlanner", isDirectory: true))
#if targetEnvironment(macCatalyst)
        source = nil
#else
        if let supplied {
            source = supplied
        } else {
            source = ProcessInfo.processInfo.navPlannerIsRunningOnMac ? nil : FlightLogLocationSource()
        }
#endif
        if let data = UserDefaults.standard.data(forKey: defaultsKey),
           let stored = try? JSONDecoder().decode(FlightLogSettings.self, from: data) {
            settings = stored
        }
        // There is one application-level controller. Await this launch-time
        // sweep before any new share can be staged, even after a crash.
        let directory = imageDirectory
        imageCleanup = Task.detached(priority: .utility) {
            _ = try? FileManager.default.removeItem(at: directory)
        }
        source?.onEvent = { [weak self] event in self?.receive(event) }
        for name in [UIApplication.didEnterBackgroundNotification, UIApplication.didBecomeActiveNotification] {
            sceneObservers.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.sceneChanged() }
            })
        }
    }

    deinit {
        for observer in sceneObservers { NotificationCenter.default.removeObserver(observer) }
    }

    func open(_ url: URL) {
        guard url.scheme?.lowercased() == "simnav", url.host == "flight-log",
              let id = UUID(uuidString: url.lastPathComponent) else { return }
        pendingLink = id.uuidString
        NotificationCenter.default.post(name: .flightLogOpened, object: nil)
    }

    private func sceneChanged() {
        if UIApplication.shared.applicationState == .background {
            stopPreview()
        } else {
            source?.refresh()
            advanceStart()
        }
        applyIdlePolicy()
    }

    private func applyIdlePolicy() {
        let app = UIApplication.shared
        if settings.keepAwake, recordingID != nil, app.applicationState == .active {
            if priorIdle == nil { priorIdle = app.isIdleTimerDisabled }
            app.isIdleTimerDisabled = true
        } else if let priorIdle {
            app.isIdleTimerDisabled = priorIdle
            self.priorIdle = nil
        }
    }

    private func stopPreview() {
        previewEpoch += 1
        startTask?.cancel()
        startTask = nil
        pendingStart = nil
        requestedPrecisionForStart = false
        guard previewSince != nil else { return }
        previewTimeout?.cancel()
        previewTimeout = nil
        previewSince = nil
        previewFix = nil
        if recordingID == nil { source?.stop() }
    }

    private func publish(_ state: FlightLogState, restart: Bool = false) {
#if !targetEnvironment(macCatalyst)
        guard let activity else { return }
        guard let summary = state.active, summary.state != "interrupted" else {
            activity.end()
            return
        }
        let latest = state.warning == nil ? state.latest : nil
        activity.update(id: summary.id, elapsed: summary.duration, paused: summary.state == "paused",
                        fix: latest.map { Date(timeIntervalSince1970: $0.time) },
                        altitudeM: latest?.altitudeM, speedMps: latest?.speedMps, course: latest?.course,
                        distanceM: summary.distanceM, showDetails: settings.lockDetails,
                        metric: settings.metric, enabled: settings.liveActivity, restart: restart)
#endif
    }

    // Authorization may arrive synchronously, while UIKit is inactive, or
    // while the first status read owns the writer. Resume from all three exits.
    private func advanceStart() {
        guard let pending = pendingStart, let source, !changing, startTask == nil,
              UIApplication.shared.applicationState == .active else { return }
        switch source.status.authorization {
        case "notDetermined": return
        case "approximate":
            guard !requestedPrecisionForStart else { return }
            requestedPrecisionForStart = true
            source.requestPrecision()
        case "precise":
            startTask = Task { @MainActor [weak self] in
                guard let self, self.pendingStart?.id == pending.id, !Task.isCancelled else { return }
                self.startTask = nil
                guard !self.changing, UIApplication.shared.applicationState == .active else { return }
                do {
                    _ = try await self.execute(pending.command, authorizationID: pending.id)
                } catch {
                    guard self.pendingStart?.id == pending.id else { return }
                    self.startError = (error as? FlightLogError)?.code ?? "storage"
                    self.stopPreview()
                }
            }
        default: stopPreview()
        }
    }

    private func receive(_ event: FlightLogSourceEvent) {
        if case .precisionFinished = event {
            if requestedPrecisionForStart && source?.status.authorization == "approximate" {
                startError = "precision"
                stopPreview()
            } else { advanceStart() }
            return
        }
        if case .status = event {
            advanceStart()
            return
        }
        guard let id = recordingID else {
            if let since = previewSince, case .points(let points) = event {
                var analysis = FlightLogAnalysis()
                var record = FlightLogRecord(summary: FlightLogSummary(started: since))
                let strict = source?.provenance == .verifiedGNSS
                let now = Date().timeIntervalSince1970
                analysis.append(points.filter {
                    $0.time >= since && $0.time <= now + 1 && (!strict || $0.isVerifiedGNSSFix)
                }, to: &record)
                if let point = record.points.last, point.time >= (previewFix?.time ?? since) { previewFix = point }
            }
            if case .interruption = event { previewFix = nil }
            return
        }
        let current = generation
        writer.async { [service, weak self] in
            let state = service.ingest(event, id: id)
            DispatchQueue.main.async {
                guard let self, self.generation == current, self.recordingID == id else { return }
                if state.active?.state == "interrupted" {
                    self.recordingID = nil
                    self.source?.stop()
                    self.applyIdlePolicy()
                }
                self.publish(state)
            }
        }
    }

    private func write<T: Sendable>(_ work: @escaping @Sendable (FlightLogService) throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            writer.async { [service] in
                continuation.resume(with: Result { try work(service) })
            }
        }
    }

    func importFile(_ url: URL) async throws -> FlightLogReply {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        return try await Task.detached(priority: .userInitiated) { [service] in
            try service.importTrack(from: url)
        }.value
    }

    private nonisolated static func stagePNGImage(base64: String?, filename: String?,
                                                  directory: URL) throws -> FlightLogReply {
        guard let base64, !base64.isEmpty, base64.utf8.count <= 6 * 1024 * 1024,
              let data = Data(base64Encoded: base64),
              data.count <= 4 * 1024 * 1024,
              data.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) else {
            throw FlightLogError("invalid")
        }
        let stem = (filename ?? "SimNav-Flight-Card")
            .replacingOccurrences(of: #"[^A-Za-z0-9._-]+"#, with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: ".-"))
        let safeName = (stem.isEmpty ? "SimNav-Flight-Card" : String(stem.prefix(80)))
        let finalName = safeName.lowercased().hasSuffix(".png") ? safeName : "\(safeName).png"
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let url = directory.appendingPathComponent("\(UUID().uuidString)-\(finalName)")
        try data.write(to: url, options: .atomic)
        return FlightLogReply(file: url)
    }

    func perform(_ command: FlightLogCommand) async throws -> FlightLogReply {
        try await execute(command, authorizationID: nil)
    }

    private func execute(_ command: FlightLogCommand, authorizationID: UUID?) async throws -> FlightLogReply {
        let action = command.action
        // Only the explicit foreground handoff can consume a deep link.
        // Status requests from another tab or a queued poll must not steal it.
        if action == "takeLink" {
            defer { pendingLink = nil }
            return try .json(FlightLogState(openLog: pendingLink))
        }
        if action == "shareImage" {
            await imageCleanup.value
            let directory = imageDirectory
            return try await Task.detached(priority: .userInitiated) {
                try Self.stagePNGImage(base64: command.imageBase64, filename: command.filename, directory: directory)
            }.value
        }
        if ["list", "open", "edit", "delete", "export", "footprints"].contains(action) {
            return try await Task.detached(priority: .userInitiated) { [service] in
                try service.library(command)
            }.value
        }
        // A view can disappear while its preview request is still queued.
        // Invalidate pending work even if a command is in flight.
        if action == "stopPreview" {
            stopPreview()
            return FlightLogReply()
        }
        let mutates = action != "status" && action != "storage"
        if mutates {
            guard !changing, pendingStart?.id == authorizationID else { throw FlightLogError("busy") }
            changing = true
        }
        defer {
            if mutates {
                changing = false
                if authorizationID == nil { advanceStart() }
            }
        }
        var state: FlightLogState
        switch action {
        case "status", "storage", "activity", "settings", "preview", "precision", "always", "permissions":
            if action == "preview" {
                guard recordingID == nil, source != nil, UIApplication.shared.applicationState == .active else {
                    throw FlightLogError("unavailable")
                }
                previewSince = Date().timeIntervalSince1970
                previewFix = nil
                previewTimeout?.cancel()
                previewTimeout = Task { [weak self] in
                    try? await Task.sleep(for: .seconds(30))
                    if !Task.isCancelled { self?.stopPreview() }
                }
            }
            state = try await write { try $0.status(includeBytes: action == "storage") }
            switch action {
            case "settings":
                guard let next = command.settings, ["auto", "max", "best"].contains(next.power) else {
                    throw FlightLogError("invalid")
                }
                let reconfigure = settings.power != next.power || settings.pressure != next.pressure
                let restart = !settings.liveActivity && next.liveActivity
                settings = next
                UserDefaults.standard.set(try JSONEncoder().encode(next), forKey: defaultsKey)
                if reconfigure, recordingID != nil || previewSince != nil {
                    source?.start(next, preview: recordingID == nil)
                }
                applyIdlePolicy()
                publish(state, restart: restart)
            case "activity":
                guard state.active?.id == command.id, settings.liveActivity else { throw FlightLogError("stale") }
                publish(state, restart: true)
            case "preview":
                if previewSince != nil { source?.start(settings, preview: true) }
            case "precision": source?.requestPrecision()
            case "always": source?.requestAlways()
            case "permissions":
                if let url = URL(string: UIApplication.openSettingsURLString) { await UIApplication.shared.open(url) }
            default: break
            }
        case "start", "resume", "pause", "finish", "discard", "mark", "annotate":
            guard let source else { throw FlightLogError("unavailable") }
            let starting = action == "start" || action == "resume"
            if starting {
                guard UIApplication.shared.applicationState == .active else { throw FlightLogError("precision") }
                guard source.status.receiver != "wifiOnly" else { throw FlightLogError("receiver") }
                startError = nil
                if source.status.authorization == "notDetermined", action == "start", authorizationID == nil {
                    // Seamless one-tap start: request When-In-Use and auto-start
                    // as soon as full-accuracy permission is granted.
                    let epoch = previewEpoch
                    var waiting = try await write { try $0.status(includeBytes: false) }
                    if epoch != previewEpoch {
                        waiting.device = source.status
                        waiting.authorizing = false
                        waiting.checking = false
                        waiting.settings = settings
                        return try .json(waiting)
                    }
                    guard waiting.active == nil else { throw FlightLogError("active") }
                    guard UIApplication.shared.applicationState == .active else { throw FlightLogError("unavailable") }
                    pendingStart = (UUID(), command)
                    requestedPrecisionForStart = false
                    previewSince = Date().timeIntervalSince1970
                    previewFix = nil
                    previewTimeout?.cancel()
                    previewTimeout = Task { [weak self] in
                        try? await Task.sleep(for: .seconds(45))
                        if !Task.isCancelled {
                            self?.startError = "authorizationTimeout"
                            self?.stopPreview()
                        }
                    }
                    source.start(settings, preview: true)
                    waiting.device = source.status
#if !targetEnvironment(macCatalyst)
                    waiting.device?.supportsLiveActivities = activity != nil
#endif
                    waiting.authorizing = true
                    waiting.checking = true
                    waiting.settings = settings
                    return try .json(waiting)
                }
                guard source.status.authorization == "precise" else { throw FlightLogError("precision") }
            }
            let strict = source.provenance == .verifiedGNSS
            state = try await write { try $0.control(command, strict: strict) }
            if starting, let id = state.active?.id,
               UIApplication.shared.applicationState != .active || source.status.authorization != "precise"
                || pendingStart?.id != authorizationID {
                // The app may lock while SQLite commits the start. Do not
                // advertise an active recorder without a foreground session.
                stopPreview()
                state = try await write { try $0.control(.init(action: "pause", id: id)) }
                startError = "backgroundStart"
            } else if action != "mark" && action != "annotate" {
                pendingStart = nil
                requestedPrecisionForStart = false
                generation += 1
                previewTimeout?.cancel()
                previewTimeout = nil
                previewSince = nil
                previewFix = nil
                recordingID = starting ? state.active?.id : nil
                if starting {
                    source.start(settings, preview: false)
                } else {
                    source.stop()
                }
                applyIdlePolicy()
            }
            // Resume updates an existing card but never resurrects a card
            // that the user dismissed or that expired during the pause.
            publish(state, restart: action == "start" && state.active?.state == "recording")
        default:
            throw FlightLogError("invalid")
        }
        state.device = source?.status ?? FlightLogDevice()
#if !targetEnvironment(macCatalyst)
        state.device?.supportsLiveActivities = activity != nil
#endif
        state.preview = previewFix
        state.checking = previewSince != nil
        state.authorizing = pendingStart != nil
        state.startError = startError
        state.settings = settings
        return try .json(state)
    }
}

extension Notification.Name {
    static let flightLogOpened = Notification.Name("SimNavFlightLogOpened")
}
