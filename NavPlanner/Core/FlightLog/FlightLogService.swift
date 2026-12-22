import Foundation

struct FlightLogMarkChange: Decodable, Sendable {
    var index: Int
    var time: Double
    var text: String? // nil removes this mark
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
    var revision: String?
    var settings: FlightLogSettings?
    var imageBase64: String?
    var filename: String?

    func apply(to summary: inout FlightLogSummary) throws {
        if let name { summary.name = String(name.prefix(120)) }
        if let flight { summary.flight = String(flight.prefix(24)) }
        if let departure { summary.departure = String(departure.prefix(8)).uppercased() }
        if let arrival { summary.arrival = String(arrival.prefix(8)).uppercased() }
        if let notes { summary.notes = String(notes.prefix(2000)) }
        if let favorite { summary.favorite = favorite }
        if let plan, action == "start" {
            guard plan.count <= 10_000, plan.allSatisfy({
                (-90...90).contains($0.lat) && (-180...180).contains($0.lon)
            }) else { throw FlightLogError("invalid") }
            summary.plan = plan
        }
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
    var checking: Bool?
    var authorizing: Bool?
    var startError: String?
    var markTime: Double?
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
    private var active: Session?
    // Historical reads, JSON decoding and imports do not own the acquisition
    // lock. Only the writer lane touches an in-progress record.
    private let libraryLock = NSLock()
    private var libraryStorage: FlightLogStore?
    private var cached: FlightLogRecord?
    // Finished geometry never changes on metadata/mark edits. Cache only
    // the compact paths, keyed by the immutable UUID of the original log.
    private let footprintLock = NSLock()
    private var footprintPaths: [String: [[FlightLogCoordinate]]] = [:]
    private var recovered = false

    init(root: URL) {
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
            let rollback = now < lastCommitted - 2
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
                                                lat: point?.lat, lon: point?.lon, positionTime: point?.time)]
                next.ended = eventTime
            case "annotate":
                guard session.running, let time = command.markTime,
                      let index = session.record.events.lastIndex(where: { $0.kind == "mark" && $0.time == time })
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
            if command.action == "resume" || rollback {
                session.since = rollback || next.discontinuousTime == true
                    ? now : max(eventTime, session.record.points.last?.time.nextUp ?? eventTime)
                session.lastWallTime = now
                session.wallAnchor = .now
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
            if command.action == "mark" { result.markTime = eventTime }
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
                guard value.time >= session.since, value.time <= now + 1, value.hPa.isFinite,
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
            $0.time >= session.since && $0.time <= now + 1 && $0.lat.isFinite && $0.lon.isFinite
        }
        guard !samples.isEmpty else { return }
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
        let firstChanged = replay ? 1 : max(1, session.record.points.count)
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
            var events = session.record.events.filter { $0.kind != "source" }
            events.append(contentsOf: packet.events)
            events.sort { $0.time < $1.time }
            packet.replacementEvents = events
        }
    }

    private func savedRecord(_ id: String) throws -> FlightLogRecord {
        let database = try archive()
        let info = try database.summary(id: id)
        guard info.state == "finished" else { throw FlightLogError("active") }
        if let cached, cached.summary.id == id, cached.summary.revision == info.revision { return cached }
        let record = try database.load(id: id)
        cached = record
        return record
    }

    private func page(_ request: FlightLogCommand, data: FlightLogRecord, revision: String) -> FlightLogPage {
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
        var phases: FlightLogPhaseSummary?
        if info.state == "finished" {
            if reset { phases = FlightLogPhaseSummary.analyze(data) }
        } else {
            phases = FlightLogPhaseSummary()
            if info.covered > 0 {
                let speed = info.distanceM / info.covered
                phases?.avgGroundSpeedMps = min(speed, info.maxSpeedMps ?? speed)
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

    func importGPX(from url: URL) throws -> FlightLogReply {
        try importTrack(from: url)
    }

    func importTrack(from url: URL) throws -> FlightLogReply {
        var record = try FlightLogExchange.readTrack(at: url)
        guard !record.points.isEmpty else { throw FlightLogError("empty") }
        record.summary.id = UUID().uuidString
        record.summary.state = "finished"
        record.summary.analysisVersion = 1
        record.summary.untimed = record.points.first?.quality == "untimed"
        FlightLogAnalysis.summarize(&record)
        record.summary.longestGap = FlightLogTiming(record).longest
        try libraryLock.withLock {
            try archive().saveImport(record)
            cached = record
        }
        return try .json(record.summary)
    }

    func library(_ request: FlightLogCommand) throws -> FlightLogReply {
        let id = request.id ?? ""
        if request.action == "export" {
            guard let options = request.options, ["gpx","geojson","csv","kml"].contains(options.format) else {
                throw FlightLogError("invalid")
            }
            let record = try libraryLock.withLock { try savedRecord(id) }
            guard record.summary.state == "finished" else { throw FlightLogError("active") }
            let url = FileManager.default.temporaryDirectory
                .appendingPathComponent("Flight-Log-" + UUID().uuidString)
                .appendingPathExtension(options.format)
            do {
                try FlightLogExchange.write(record, options: options, to: url)
                return FlightLogReply(file: url)
            } catch {
                try? FileManager.default.removeItem(at: url)
                throw error
            }
        }
        if request.action == "footprints" {
            return try footprintLock.withLock {
                // Decoding a cold archive must not serialize list/edit/open.
                // Take a second metadata snapshot after the slow pass so a
                // concurrent deletion or rename doesn't reappear on the map.
                let database = try FlightLogStore(directory: directory)
                let initial = try database.list().filter { $0.state == "finished" }
                for summary in initial where footprintPaths[summary.id] == nil {
                    do {
                        let points = try database.load(id: summary.id).points
                        footprintPaths[summary.id] = FlightLogAnalysis.simplifyTrack(points)
                    } catch let error as FlightLogError where error.code == "missing" {
                        continue
                    }
                }
                let initialIDs = Set(initial.map(\.id))
                let summaries = try database.list().filter { initialIDs.contains($0.id) }
                let ids = Set(summaries.map(\.id))
                footprintPaths = footprintPaths.filter { ids.contains($0.key) }
                var tracks: [FlightLogFootprint] = []
                var totalDistance = 0.0
                var totalDuration = 0.0
                var airportSet = Set<String>()
                var peakAlt: Double?
                var peakSpeed: Double?
                for summary in summaries {
                    totalDistance += summary.distanceM
                    totalDuration += summary.duration
                    if !summary.departure.isEmpty { airportSet.insert(summary.departure) }
                    if !summary.arrival.isEmpty { airportSet.insert(summary.arrival) }
                    if let alt = summary.maxAltitudeM { peakAlt = max(peakAlt ?? alt, alt) }
                    if let spd = summary.maxSpeedMps { peakSpeed = max(peakSpeed ?? spd, spd) }
                    if let simplified = footprintPaths[summary.id], !simplified.isEmpty {
                        tracks.append(FlightLogFootprint(
                            id: summary.id, name: summary.name, flight: summary.flight,
                            departure: summary.departure, arrival: summary.arrival,
                            started: summary.started, duration: summary.duration,
                            distanceM: summary.distanceM, maxAltitudeM: summary.maxAltitudeM,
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
            let live = lock.withLock { () -> FlightLogPage? in
                guard let active, active.record.summary.id == id else { return nil }
                return page(request, data: active.record, revision: active.revision)
            }
            if let live { return try .json(live) }
            let data = try libraryLock.withLock { try savedRecord(id) }
            return try .json(page(request, data: data, revision: data.summary.revision ?? id))
        }
        return try libraryLock.withLock {
            let database = try archive()
            switch request.action {
            case "list":
                var entries = try database.list()
                let current = lock.withLock { active?.summary.compact }
                for i in entries.indices {
                    if let current, current.id == entries[i].id { entries[i] = current }
                    entries[i].plan = []
                }
                return try .json(FlightLogIndex(records: entries, bytes: database.bytes, activeId: current?.id))
            case "edit", "delete":
                var record = try savedRecord(id)
                let expected = record.summary.revision ?? id
                if let revision = request.revision, revision != expected { throw FlightLogError("stale") }
                if request.action == "delete" {
                    try database.delete(id: id, expected: expected)
                    cached = nil
                    return FlightLogReply()
                }
                try request.apply(to: &record.summary)
                if let changes = request.markChanges {
                    guard request.revision == expected, request.events == nil else { throw FlightLogError("stale") }
                    var removed = IndexSet()
                    var previous = -1
                    for change in changes {
                        let index = change.index
                        guard index > previous, record.events.indices.contains(index),
                              record.events[index].kind == "mark", record.events[index].time == change.time else {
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
                        if (duplicates[event.time]?.count ?? 0) > 1 &&
                            (mark.lat != event.lat || mark.lon != event.lon) { return nil }
                        marks.removeFirst()
                        var updated = event
                        updated.text = String(mark.text.prefix(256))
                        return updated
                    }
                    guard marks.isEmpty else { throw FlightLogError("stale") }
                }
                record.summary.revision = UUID().uuidString
                let events = record.events == cached?.events ? nil : record.events
                try database.edit(record.summary, events: events, expected: expected)
                cached = record
                return try .json(record.summary)
            default: throw FlightLogError("invalid")
            }
        }
    }
}
