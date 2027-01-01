import Foundation

struct FlightLogMarkChange: Decodable, Sendable {
    var index: Int
    var time: Double
    var text: String? // nil removes this mark
    var markId: UUID?
}

/// Shared library operations. Device acquisition is deliberately absent from
/// the HTTP command set. The enclosing service serializes all store access.
struct FlightLogCommand: Decodable, Sendable {
    var action: String
    var id: String?
    var name: String?
    var flight: String?
    var departure: String?
    var arrival: String?
    var notes: String?
    var favorite: Bool?
    var offlineOnly: Bool?
    var plan: [FlightLogCoordinate]?
    var events: [FlightLogEvent]?
    var markChanges: [FlightLogMarkChange]?
    var options: FlightLogExportOptions?
    var offset: Int?
    var pressureOffset: Int?
    var eventCount: Int?
    var segmentCount: Int?
    var markTime: Double?
    var markId: UUID?
    var revision: String?
    var settings: FlightLogSettings?
    var monitor: Bool?
    var imageBase64: String?
    var filename: String?
    var sampleIndex: Int?
    var selection: [FlightLogSelection]?

    func apply(to summary: inout FlightLogSummary) throws {
        if let name { summary.name = String(name.prefix(120)) }
        if let flight { summary.flight = String(flight.prefix(24)) }
        if let departure { summary.departure = Self.airportCode(departure) }
        if let arrival { summary.arrival = Self.airportCode(arrival) }
        if let notes { summary.notes = String(notes.prefix(2000)) }
        if let favorite { summary.favorite = favorite }
        if let plan, action == "start" {
            guard plan.count <= 10_000, plan.allSatisfy({
                (-90...90).contains($0.lat) && (-180...180).contains($0.lon)
            }) else { throw FlightLogError("invalid") }
            summary.plan = plan
        }
    }

    private static func airportCode(_ value: String) -> String {
        String(value.trimmingCharacters(in: .whitespacesAndNewlines).uppercased().prefix(8))
    }
}

struct FlightLogPage: Codable {
    var record: FlightLogRecord
    var revision: String
    var offset: Int
    var pressureOffset: Int
    var hasMore: Bool
    var timing: FlightLogTiming?
    var phases: FlightLogPhaseSummary?
}

struct FlightLogIndex: Encodable {
    var records: [FlightLogSummary]
    var bytes: Int64
    var activeId: String?
}

struct FlightLogState: Codable, Sendable {
    var active: FlightLogSummary?
    var latest: FlightLogPoint?
    var warning: String?
    var bytes: Int64 = 0
    var device: FlightLogDevice?
    var preview: FlightLogPoint?
    var observation: FlightLogObservation?
    var checking: Bool?
    var authorizing: Bool?
    var startError: String?
    var markTime: Double?
    var markId: UUID?
    var settings: FlightLogSettings?
    var openLog: String?
}

struct FlightLogReply: Sendable {
    var data = Data("{}".utf8)
    var file: URL?

    static func json(_ object: some Encodable) throws -> Self {
        Self(data: try JSONEncoder().encode(object))
    }
}

final class FlightLogService: @unchecked Sendable {
    private final class Session {
        var record: FlightLogRecord
        var analysis = FlightLogAnalysis()
        var revision = UUID().uuidString
        var boundary = true
        var since: Double
        var lastWallTime: Double
        var wallAnchor = ContinuousClock.now
        var pressureWindowStart = 0
        var pointWindowStart = 0
        var clockPointStart = 0
        var clockEventStart = 0
        var futureBatches = 0
        var baseDuration: Double
        var startClock = ContinuousClock.now
        var failedPacket: FlightLogBatch?
        var strict = false
        var rejectedThrough = -Double.infinity
        var warning: String?

        init(_ record: FlightLogRecord) {
            self.record = record
            since = record.summary.started
            lastWallTime = record.summary.ended ?? record.summary.started
            baseDuration = record.summary.duration
            // The analyzer cannot replay samples from before a restart.
            // Keep the matching journal prefix immutable as well.
            clockPointStart = record.points.count
            clockEventStart = record.events.count
        }

        func clockRolledBack(at now: Double) -> Bool {
            let elapsed = wallAnchor.duration(to: .now).components
            let expected = lastWallTime + Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
            lastWallTime = now
            wallAnchor = .now
            return now < expected - 2
        }

        var running: Bool { record.summary.state == "recording" }
        var duration: Double {
            guard running else { return record.summary.duration }
            let delta = startClock.duration(to: .now).components
            return baseDuration + Double(delta.seconds) + Double(delta.attoseconds) / 1e18
        }

        var summary: FlightLogSummary {
            var current = record.summary
            current.duration = duration
            if running { current.ended = nil }
            return current
        }
    }

    private let directory: URL
    private let lock = NSLock()
    private var storage: FlightLogStore?
    // Track only transitions that change which row is active, not every fix.
    private var lifecycle = 0
    private var active: Session? {
        didSet { lifecycle &+= 1 }
    }
    // Historical reads, JSON decoding and imports do not own the acquisition
    // lock. Only the writer lane touches an in-progress record.
    private let libraryLock = NSLock()
    private var libraryStorage: FlightLogStore?
    // Keep one immutable snapshot. Reopening it only needs a small derived
    // summary; do not retain the potentially large gap list or a second track.
    private final class SavedFlight {
        let record: FlightLogRecord
        private let phaseLock = NSLock()
        private var analysis: FlightLogPhaseSummary?

        init(_ record: FlightLogRecord) { self.record = record }

        var phases: FlightLogPhaseSummary {
            phaseLock.withLock {
                if let analysis { return analysis }
                let result = FlightLogPhaseSummary.analyze(record)
                analysis = result
                return result
            }
        }
    }
    private var cached: SavedFlight?
    // Finished geometry never changes on metadata/mark edits. Cache only
    // the compact paths, keyed by the immutable UUID of the original log.
    private let footprintLock = NSLock()
    private var footprintPaths: [String: [[FlightLogCoordinate]]] = [:]
    private var footprintStorage: FlightLogStore?
    private var recovered: Bool

    init(root: URL, deviceHost: Bool = true) {
        recovered = !deviceHost
        directory = root.appendingPathComponent("FlightLog", isDirectory: true)
    }

    private func archive() throws -> FlightLogStore {
        if let libraryStorage { return libraryStorage }
        let opened = try FlightLogStore(directory: directory)
        libraryStorage = opened
        return opened
    }

    private func store() throws -> FlightLogStore {
        if let storage { return storage }
        let opened = try FlightLogStore(directory: directory)
        storage = opened
        return opened
    }

    // Called only by the device host, not by Local Web. Relaunch offers
    // recovery, never automatic acquisition or backfilling while terminated.
    private func recover() throws {
        guard !recovered else { return }
        let database = try store()
        if let previous = try database.list().first(where: { $0.state != "finished" }) {
            var record = try database.load(id: previous.id)
            record.summary.state = "interrupted"
            active = Session(record)
        }
        recovered = true
    }

    private func state(includeBytes: Bool = false) -> FlightLogState {
        let latest = active.flatMap { session in
            session.record.points.last.flatMap { point in
                session.running && session.warning == nil && session.record.points.count <= session.pointWindowStart ? nil : point
            }
        }
        return FlightLogState(active: active?.summary.compact, latest: latest,
                              warning: active?.warning, bytes: includeBytes ? storage?.bytes ?? 0 : 0)
    }

    func status(includeBytes: Bool = false) throws -> FlightLogState {
        try lock.withLock {
            try recover()
            return state(includeBytes: includeBytes)
        }
    }

    func control(_ command: FlightLogCommand, strict: Bool = false,
                 now: Double = Date().timeIntervalSince1970) throws -> FlightLogState {
        try lock.withLock {
            try recover()
            let database = try store()
            if command.action == "start" {
                guard active == nil else { throw FlightLogError("active") }
                var summary = FlightLogSummary(state: "recording", started: now,
                                               offlineOnly: command.offlineOnly, analysisVersion: 1)
                try command.apply(to: &summary)
                let session = Session(FlightLogRecord(summary: summary))
                session.strict = strict
                if strict { session.record.events.append(FlightLogEvent(time: now, kind: "verifiedGNSS")) }
                try database.save(session.record)
                active = session
                return state()
            }
            guard let session = active, command.id == session.record.summary.id else {
                throw FlightLogError("stale")
            }
            if command.action == "discard" {
                guard session.record.points.isEmpty else { throw FlightLogError("invalid") }
                try database.delete(id: session.record.summary.id)
                active = nil
                return state()
            }
            if let failed = session.failedPacket {
                try database.checkpoint(session.record.summary, batch: failed)
                session.failedPacket = nil
                session.warning = nil
            }

            var next = session.summary
            var packet = FlightLogBatch()
            let lastCommitted = session.record.summary.discontinuousTime == true
                ? (session.record.summary.ended ?? session.lastWallTime)
                : max(session.record.summary.ended ?? next.started,
                                    session.record.events.last?.time ?? -.infinity,
                                    session.record.points.last?.time ?? -.infinity,
                                    session.record.pressure.last?.time ?? -.infinity)
            // Compare wall clocks, not GPS time: a valid, slightly early fix
            // must not be interpreted as a clock rollback on pause or finish.
            let rollback = now < session.lastWallTime - 2
            let eventTime = rollback ? now : max(now, lastCommitted)
            var annotationIndex: Int?
            switch command.action {
            case "pause":
                guard session.running else { throw FlightLogError("stale") }
                next.state = "paused"
                next.ended = eventTime
                packet.events = [FlightLogEvent(time: eventTime, kind: "pause")]
            case "resume":
                guard !session.running else { throw FlightLogError("stale") }
                let wasStrict = session.record.events.contains { $0.kind == "verifiedGNSS" }
                guard strict == wasStrict else { throw FlightLogError("source") }
                next.state = "recording"
                // Persist the resume boundary even if the process is killed
                // before its first fix. A running UI still sees ended == nil.
                next.ended = eventTime
                packet.events = [FlightLogEvent(time: eventTime, kind: "resume")]
            case "mark":
                guard session.running else { throw FlightLogError("stale") }
                let point = session.record.points.last.flatMap {
                    (0...15).contains(eventTime - $0.time) && session.record.points.count > session.pointWindowStart
                        && !session.boundary && session.warning == nil ? $0 : nil
                }
                packet.events = [FlightLogEvent(time: eventTime, kind: "mark",
                                                text: String((command.name ?? "").prefix(256)),
                                                lat: point?.lat, lon: point?.lon, positionTime: point?.time,
                                                sampleIndex: point == nil ? nil : session.record.points.count - 1,
                                                markId: UUID())]
                next.ended = eventTime
            case "annotate":
                guard session.running,
                      let index = session.record.events.markIndex(id: command.markId, time: command.markTime)
                else { throw FlightLogError("stale") }
                var mark = session.record.events[index]
                mark.text = String((command.name ?? "").prefix(256))
                packet.annotation = mark
                annotationIndex = index
                next.ended = eventTime
            case "finish":
                next.state = "finished"
                next.ended = session.running ? eventTime : lastCommitted
                next.revision = UUID().uuidString
                var final = session.record
                final.summary = next
                next.longestGap = FlightLogTiming(final).longest
            default: throw FlightLogError("invalid")
            }
            if rollback && (session.running || command.action == "resume") {
                packet.events.insert(FlightLogEvent(time: now, kind: "clock"), at: 0)
                next.discontinuousTime = true
            }
            try database.checkpoint(next, batch: packet)
            session.record.events.append(contentsOf: packet.events)
            if let annotationIndex, let mark = packet.annotation {
                session.record.events[annotationIndex] = mark
            }
            session.record.summary = next
            if rollback {
                session.clockPointStart = session.record.points.count
                session.clockEventStart = session.record.events.count
            }
            session.lastWallTime = now
            session.wallAnchor = .now
            if command.action == "resume" || rollback {
                session.since = rollback || next.discontinuousTime == true
                    ? now : max(eventTime, session.record.points.last?.time.nextUp ?? eventTime)
                session.pointWindowStart = session.record.points.count
                session.rejectedThrough = -.infinity
                session.pressureWindowStart = session.record.pressure.count
                session.boundary = true
            }
            if command.action == "resume" {
                session.baseDuration = next.duration
                session.startClock = .now
                session.strict = strict
                session.warning = nil
            }
            if next.state == "finished" {
                active = nil
                return FlightLogState(openLog: next.id)
            }
            var result = state()
            if command.action == "mark" {
                result.markTime = eventTime
                result.markId = packet.events.last?.markId
            }
            return result
        }
    }

    /// Each delivered batch and its statistics commit together. On failure
    /// keep the unsaved packet in memory and stop; retry it before resuming.
    func ingest(_ event: FlightLogSourceEvent, id: String,
                now: Double = Date().timeIntervalSince1970) -> FlightLogState {
        lock.withLock {
            guard let session = active, session.running, session.record.summary.id == id else { return state() }
            var packet = FlightLogBatch()
            if session.clockRolledBack(at: now) {
                // Never retime a measurement. Open a new acquisition window,
                // leave UTC intact and use sample order for overlapping clocks.
                session.since = now - 2
                session.clockPointStart = session.record.points.count
                session.clockEventStart = session.record.events.count + 1 // Includes the clock event below.
                session.pointWindowStart = session.record.points.count
                session.rejectedThrough = -.infinity
                session.pressureWindowStart = session.record.pressure.count
                session.record.summary.discontinuousTime = true
                session.boundary = true
                session.warning = "clock"
                packet.events.append(.init(time: now, kind: "clock"))
            }
            switch event {
            case .status, .precisionFinished:
                if packet.events.isEmpty { return state() }
            case .interruption(let reason):
                session.boundary = true
                session.since = session.record.summary.discontinuousTime == true
                    ? now : max(now, session.record.points.last?.time.nextUp ?? now)
                session.pointWindowStart = session.record.points.count
                session.warning = reason
                packet.events.append(.init(time: now, kind: "interruption", text: reason))
            case .pressure(let value):
                // Accept a first sensor sample from the preceding boot-clock
                // second, never a measurement from a pause or earlier window.
                let initial = session.record.pressure.isEmpty && session.since == session.record.summary.started
                let floor = initial ? session.since - 1 : session.since
                guard value.time >= floor, value.time <= now + FlightLogPoint.futureTolerance, value.hPa.isFinite,
                      value.hPa > 0, value.relativeM?.isFinite != false,
                      session.record.pressure.count == session.pressureWindowStart ||
                        value.time > (session.record.pressure.last?.time ?? 0) else { break }
                packet.pressure = [value]
            case .points(let input):
                append(input, to: session, packet: &packet, now: now)
            }
            guard !packet.events.isEmpty || !packet.pressure.isEmpty || !packet.points.isEmpty
                    || packet.rejectedTimes != nil else { return state() }
            if let events = packet.replacementEvents { session.record.events = events }
            else { session.record.events.append(contentsOf: packet.events) }
            session.record.pressure.append(contentsOf: packet.pressure)
            session.record.summary.duration = session.duration
            session.record.summary.ended = now
            do {
                try store().checkpoint(session.record.summary, batch: packet)
            } catch {
                session.failedPacket = packet
                session.record.summary.state = "interrupted"
                session.warning = "storage"
            }
            return state()
        }
    }

    private func append(_ input: [FlightLogPoint], to session: Session, packet: inout FlightLogBatch, now: Double) {
        let samples = input.filter {
            $0.time >= session.since && $0.time <= now + FlightLogPoint.futureTolerance && $0.lat.isFinite && $0.lon.isFinite
        }
        if samples.isEmpty {
            if input.contains(where: { $0.time > now + FlightLogPoint.futureTolerance }) {
                session.futureBatches += 1
                if session.futureBatches == 3 {
                    session.warning = "futureClock"
                    packet.events.append(.init(time: now, kind: "interruption", text: "futureClock"))
                    session.boundary = true
                    session.pointWindowStart = session.record.points.count
                }
            }
            return
        }
        session.futureBatches = 0
        packet.boundary = session.boundary
        if session.strict {
            for point in samples.sorted(by: { $0.time < $1.time }) {
                if !point.isVerifiedGNSSFix {
                    if session.warning != "source" {
                        packet.events.append(.init(time: point.time, kind: "interruption", text: "source"))
                    }
                    if packet.rejectedTimes == nil { packet.rejectedTimes = [] }
                    packet.rejectedTimes?.append(point.time)
                    session.rejectedThrough = max(session.rejectedThrough, point.time)
                    if point.time >= (session.record.points.last?.time ?? -.infinity) {
                        session.warning = "source"
                    }
                    continue
                }
                packet.points.append(point)
            }
        } else {
            packet.points = samples
        }
        guard !packet.points.isEmpty || packet.rejectedTimes != nil else { return }
        if !packet.points.isEmpty { session.boundary = false }
        let prior = session.record.points.last
        let latestTime = prior?.time ?? -.infinity
        let replay = !packet.boundary && (packet.points.contains { $0.time <= latestTime }
            || packet.rejectedTimes?.contains { $0 < latestTime } == true)
        let first = session.record.raw.count
        let firstChanged = max(1, replay ? session.clockPointStart : session.record.points.count)
        session.analysis.append(packet, to: &session.record)
        packet.points = Array(session.record.raw.dropFirst(first))
        if !session.boundary, let latest = session.record.points.last, latest != prior, latest.time > session.rejectedThrough {
            session.warning = nil
        }
        // Source events follow accepted measurement order, not callback order.
        // A late A → B → A transition can leave the very last fix unchanged.
        let points = session.record.points
        if firstChanged < points.count {
            for index in firstChanged..<points.count where points[index].source != points[index-1].source {
                let point = points[index]
                packet.events.append(.init(time: point.time, kind: "source", text: point.source))
            }
        }
        if replay {
            session.revision = UUID().uuidString
            let journal = session.record.events
            let start = session.clockEventStart
            var current = journal[start...].filter { $0.kind != "source" }
            current.append(contentsOf: packet.events)
            // A late arrival may insert a fix before a saved mark, or replace
            // its original fix. Never redirect it to an adjacent measurement.
            for index in current.indices where current[index].kind == "mark" && current[index].sampleIndex != nil {
                let mark = current[index]
                guard let time = mark.positionTime else { continue }
                var lower = session.clockPointStart
                var upper = points.count
                while lower < upper {
                    let mid = (lower + upper) / 2
                    if points[mid].time < time { lower = mid + 1 } else { upper = mid }
                }
                let matches = lower < points.count && points[lower].time == time
                    && points[lower].lat == mark.lat && points[lower].lon == mark.lon
                current[index].sampleIndex = matches ? lower : nil
            }
            current.sort { $0.time < $1.time }
            packet.replacementEvents = Array(journal[..<start]) + current
        }
    }

    private func savedFlight(_ id: String) throws -> SavedFlight {
        let database = try archive()
        let info = try database.summary(id: id)
        guard info.state == "finished" else { throw FlightLogError("active") }
        if let cached, cached.record.summary.id == id, cached.record.summary.revision == info.revision {
            return cached
        }
        // Drop the superseded full track before allocating its replacement.
        // Other readers still own immutable snapshots of their pages.
        cached = nil
        let flight = SavedFlight(try database.load(id: id))
        cached = flight
        return flight
    }

    private func page(_ request: FlightLogCommand, data: FlightLogRecord, revision: String,
                      estimates: FlightLogPhaseSummary? = nil) -> FlightLogPage {
        let reset = request.revision != revision
        let start = reset ? 0 : min(max(0, request.offset ?? 0), data.points.count)
        let pressureStart = reset ? 0 : min(max(0, request.pressureOffset ?? 0), data.pressure.count)
        let end = min(start + 4096, data.points.count)
        let pressureEnd = min(pressureStart + 4096, data.pressure.count)
        let info = reset ? data.summary : data.summary.compact
        let events = reset || request.eventCount != data.events.count ? data.events : []
        let refreshTiming = reset || request.segmentCount != data.summary.segments || request.eventCount != data.events.count
        // Only debrief needs the full phase analysis. On the writer lane
        // use current running totals instead of rescanning a flight each poll.
        var phases = estimates
        if info.state != "finished" {
            phases = FlightLogPhaseSummary()
            phases?.avgGroundSpeedMps = info.motion?.average
            if info.motion == nil, info.covered > 0 {
                phases?.avgGroundSpeedMps = info.distanceM / info.covered
            }
        }
        let partial = FlightLogRecord(
            summary: info, points: Array(data.points[start..<end]), events: events,
            pressure: Array(data.pressure[pressureStart..<pressureEnd])
        )
        return FlightLogPage(record: partial, revision: revision, offset: start,
                             pressureOffset: pressureStart,
                             hasMore: end < data.points.count || pressureEnd < data.pressure.count,
                             timing: refreshTiming ? FlightLogTiming(data) : nil,
                             phases: phases)
    }

    func releaseCaches() {
        libraryLock.withLock {
            cached = nil
            libraryStorage = nil
        }
        footprintLock.withLock {
            footprintPaths.removeAll()
            footprintStorage = nil
        }
    }

    func importGPX(from url: URL) throws -> FlightLogReply {
        try importTrack(from: url)
    }

    func importTrack(from url: URL) throws -> FlightLogReply {
        // A prior million-fix debrief must not overlap the next parse just
        // because it was the last page served. Keep parsing off the read lock.
        libraryLock.withLock { cached = nil }
        if url.pathExtension.lowercased() == "simnavlog" {
            let report = try libraryLock.withLock {
                let result = try archive().importArchive(url)
                cached = nil
                return result
            }
            if report.imported > 0 { footprintLock.withLock { footprintPaths.removeAll() } }
            return try .json(report)
        }
        var record = try FlightLogExchange.readTrack(at: url)
        guard !record.points.isEmpty else { throw FlightLogError("empty") }
        record.summary.id = UUID().uuidString
        for index in record.events.indices where record.events[index].kind == "mark" {
            record.events[index].markId = UUID()
        }
        record.summary.state = "finished"
        record.summary.analysisVersion = 1
        record.summary.untimed = record.points.first?.quality == "untimed"
        FlightLogAnalysis.summarize(&record)
        record.summary.longestGap = FlightLogTiming(record).longest
        try libraryLock.withLock {
            try archive().saveImport(record)
            cached = SavedFlight(record)
        }
        return try .json(record.summary)
    }

    func library(_ request: FlightLogCommand) throws -> FlightLogReply {
        let id = request.id ?? ""
        if request.action == "archive" || request.action == "deleteMany" {
            guard let items = request.selection, (1...10_000).contains(items.count),
                  items.allSatisfy({ UUID(uuidString: $0.id) != nil }),
                  Set(items.map { $0.id.uppercased() }).count == items.count else { throw FlightLogError("invalid") }
            if request.action == "deleteMany" {
                try libraryLock.withLock {
                    try archive().delete(items)
                    if let cachedID = cached?.record.summary.id, items.contains(where: { $0.id == cachedID }) {
                        cached = nil
                    }
                }
                return FlightLogReply()
            }
            return try FlightLogExports.stage(name: "Flight-Log.simnavlog") { url in
                try FlightLogArchive.write(items, to: url) { item in
                    let flight = try libraryLock.withLock { try savedFlight(item.id).record }
                    guard (flight.summary.revision ?? item.id) == item.revision else { throw FlightLogError("stale") }
                    return flight
                }
            }
        }
        if request.action == "export" {
            guard let options = request.options, ["gpx","geojson","csv","kml"].contains(options.format) else {
                throw FlightLogError("invalid")
            }
            let record = try libraryLock.withLock { try savedFlight(id).record }
            // Older clients export directly without a preview. If a preview
            // revision was supplied, only serialize that immutable snapshot.
            if let revision = request.revision, revision != (record.summary.revision ?? id) {
                throw FlightLogError("stale")
            }
            return try FlightLogExports.stage(name: "Flight-Log." + options.format) { url in
                try FlightLogExchange.write(record, options: options, to: url)
            }
        }
        if request.action == "footprints" {
            return try footprintLock.withLock {
                // Decoding a cold archive must not serialize list/edit/open.
                // Take a second metadata snapshot after the slow pass so a
                // concurrent deletion or rename doesn't reappear on the map.
                let database = try footprintStorage ?? FlightLogStore(directory: directory)
                footprintStorage = database
                let initial = try database.list().filter { $0.state == "finished" }
                var paths = footprintPaths
                for summary in initial where paths[summary.id] == nil {
                    do {
                        paths[summary.id] = try database.footprint(id: summary.id)
                    } catch let error as FlightLogError where error.code == "missing" {
                        continue
                    }
                }
                let initialIDs = Set(initial.map(\.id))
                let summaries = try database.list().filter { initialIDs.contains($0.id) }
                // Retain only a compact working set between reads. A highly
                // fragmented log can legitimately have one run per fix.
                footprintPaths.removeAll(keepingCapacity: true)
                var remaining = 100_000
                var tracks: [FlightLogFootprint] = []
                var totalDistance = 0.0
                var totalDuration = 0.0
                var airportSet = Set<String>()
                var peakAlt: Double?
                var peakSpeed: Double?
                for summary in summaries {
                    // Leave existing records intact, but ignore invalid totals
                    // admitted by older archive validators.
                    let distanceM = FlightLogArchive.summaryDistanceRange.contains(summary.distanceM) ? summary.distanceM : 0
                    let duration = FlightLogArchive.summaryElapsedRange.contains(summary.duration) ? summary.duration : 0
                    totalDistance += distanceM
                    totalDuration += duration
                    if !summary.departure.isEmpty { airportSet.insert(summary.departure) }
                    if !summary.arrival.isEmpty { airportSet.insert(summary.arrival) }
                    if let alt = summary.maxAltitudeM { peakAlt = max(peakAlt ?? alt, alt) }
                    if let spd = summary.maxSpeedMps { peakSpeed = max(peakSpeed ?? spd, spd) }
                    if let simplified = paths[summary.id], !simplified.isEmpty {
                        let cost = simplified.reduce(0) { $0 + $1.count + 2 }
                        if cost <= remaining {
                            footprintPaths[summary.id] = simplified
                            remaining -= cost
                        }
                        tracks.append(FlightLogFootprint(
                            id: summary.id, name: summary.name, flight: summary.flight,
                            departure: summary.departure, arrival: summary.arrival,
                            started: summary.started, duration: duration,
                            distanceM: distanceM, maxAltitudeM: summary.maxAltitudeM,
                            maxSpeedMps: summary.maxSpeedMps, favorite: summary.favorite,
                            untimed: summary.untimed, segments: simplified
                        ))
                    }
                }
                return try .json(FlightLogFootprintIndex(
                    tracks: tracks, totalFlights: summaries.count,
                    totalDistanceM: totalDistance, totalDuration: totalDuration,
                    airports: airportSet.sorted(), peakAltitudeM: peakAlt, peakSpeedMps: peakSpeed
                ))
            }
        }
        if request.action == "open" {
            let live = try lock.withLock { () -> FlightLogPage? in
                try recover()
                guard let active, active.record.summary.id == id else { return nil }
                var snapshot = active.record
                snapshot.summary = active.summary
                return page(request, data: snapshot, revision: active.revision)
            }
            if let live { return try .json(live) }
            let flight = try libraryLock.withLock { try savedFlight(id) }
            let revision = flight.record.summary.revision ?? id
            // An analysis in progress never owns the library or writer lock.
            let estimates = request.revision == revision ? nil : flight.phases
            return try .json(page(request, data: flight.record, revision: revision, estimates: estimates))
        }
        return try libraryLock.withLock {
            let database = try archive()
            switch request.action {
            case "list":
                // Never hold the writer lock while SQLite decodes a large
                // library. Retry only if a start/finish crossed the snapshot.
                var entries: [FlightLogSummary]
                var current: FlightLogSummary?
                while true {
                    let before = try lock.withLock { try recover(); return lifecycle }
                    entries = try database.list()
                    let snapshot = lock.withLock { (lifecycle, active?.summary.compact) }
                    if snapshot.0 == before {
                        current = snapshot.1
                        break
                    }
                }
                for i in entries.indices {
                    if let current, current.id == entries[i].id { entries[i] = current }
                    entries[i].plan = []
                }
                return try .json(FlightLogIndex(records: entries, bytes: database.bytes, activeId: current?.id))
            case "addMark":
                var record = try savedFlight(id).record
                let expected = record.summary.revision ?? id
                guard request.revision == expected else { throw FlightLogError("stale") }
                guard let time = request.markTime, (-62_135_596_800..<253_402_300_800).contains(time),
                      let text = request.name?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty,
                      record.events.count < 10_000 else { throw FlightLogError("invalid") }
                let index = request.sampleIndex
                let point: FlightLogPoint?
                if let index {
                    guard record.points.indices.contains(index), record.points[index].segment > 0,
                          record.points[index].time == time else { throw FlightLogError("stale") }
                    point = record.points[index]
                } else {
                    guard record.summary.untimed != true, record.summary.discontinuousTime != true,
                          time >= record.summary.started, time <= (record.summary.ended ?? record.points.last?.time ?? time)
                    else { throw FlightLogError("invalid") }
                    point = nil
                }
                let mark = FlightLogEvent(time: time, kind: "mark", text: String(text.prefix(256)),
                                          lat: point?.lat, lon: point?.lon, positionTime: point?.time, sampleIndex: index,
                                          markId: UUID())
                record.events.append(mark)
                record.summary.revision = UUID().uuidString
                try database.edit(record.summary, events: record.events, expected: expected)
                cached = SavedFlight(record)
                return try .json(record.summary)
            case "delete":
                // A cascading delete needs only the finished row's version.
                // The store rechecks it inside the same transaction as DELETE.
                let info = try database.summary(id: id)
                guard info.state == "finished" else { throw FlightLogError("active") }
                try database.delete(id: id, expected: request.revision ?? info.revision ?? id)
                if cached?.record.summary.id == id { cached = nil }
                return FlightLogReply()
            case "edit":
                var record = try savedFlight(id).record
                let expected = record.summary.revision ?? id
                if let revision = request.revision, revision != expected { throw FlightLogError("stale") }
                try request.apply(to: &record.summary)
                if let changes = request.markChanges {
                    guard request.revision == expected, request.events == nil else { throw FlightLogError("stale") }
                    var removed = IndexSet()
                    var previous = -1
                    for change in changes {
                        let index = change.index
                        guard index > previous, record.events.indices.contains(index),
                              record.events[index].kind == "mark", record.events[index].time == change.time,
                              change.markId == nil || change.markId == record.events[index].markId else {
                            throw FlightLogError("stale")
                        }
                        previous = index
                        if let text = change.text { record.events[index].text = String(text.prefix(256)) }
                        else { removed.insert(index) }
                    }
                    if !removed.isEmpty {
                        record.events = record.events.enumerated().compactMap { removed.contains($0.offset) ? nil : $0.element }
                    }
                } else if let events = request.events {
                    var marks = events.filter { $0.kind == "mark" }[...]
                    // Older clients submit the retained marks. Use original
                    // coordinates to disambiguate equal timestamps, never to
                    // overwrite a stored position.
                    let duplicates = Dictionary(grouping: record.events.filter { $0.kind == "mark" }, by: { $0.time })
                    record.events = record.events.compactMap { event in
                        guard event.kind == "mark" else { return event }
                        guard let mark = marks.first, event.time == mark.time else { return nil }
                        if let markId = mark.markId {
                            guard event.markId == markId else { return nil }
                        } else if let candidates = duplicates[event.time], candidates.count > 1 {
                            guard candidates.markIndex(id: nil, time: mark.time, position: mark) != nil,
                                  mark.lat == event.lat, mark.lon == event.lon else { return nil }
                        }
                        marks.removeFirst()
                        var updated = event
                        updated.text = String(mark.text.prefix(256))
                        return updated
                    }
                    guard marks.isEmpty else { throw FlightLogError("stale") }
                }
                record.summary.revision = UUID().uuidString
                let events = record.events == cached?.record.events ? nil : record.events
                try database.edit(record.summary, events: events, expected: expected)
                cached = SavedFlight(record)
                return try .json(record.summary)
            default: throw FlightLogError("invalid")
            }
        }
    }
}
