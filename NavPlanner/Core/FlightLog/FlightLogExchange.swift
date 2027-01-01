import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif

enum FlightLogExchange {
    static let maximumBytes = 512 * 1024 * 1024
    static let maximumPoints = 1_000_000
    private static let forbidden = [Data([0]), Data("<!DOCTYPE".utf8), Data("<!ENTITY".utf8)]
    private static let xmlScanOverlap = (forbidden.map(\.count).max() ?? 1) - 1

    static func readGPX(at url: URL) throws -> FlightLogRecord {
        try parse(validatedXMLStream(at: url))
    }

    private static func validatedXMLStream(at url: URL) throws -> InputStream {
        guard let stream = InputStream(url: url) else { throw FlightLogError("invalid") }
        stream.open()
        defer { stream.close() }
        var buffer = [UInt8](repeating: 0, count: 256 * 1024 + xmlScanOverlap)
        var prefix = 0
        var total = 0
        while true {
            let length = buffer.withUnsafeMutableBufferPointer { bytes in
                stream.read(bytes.baseAddress!.advanced(by: prefix), maxLength: bytes.count - prefix)
            }
            guard length >= 0 else { throw FlightLogError("invalid") }
            if length == 0 { break }
            total += length
            guard total <= maximumBytes else { throw FlightLogError("size") }
            let count = prefix + length
            // FileHandle.read(upToCount:) can retain every bridged chunk in
            // the caller's autorelease pool. Scan one recycled buffer instead.
            // The no-copy view never escapes this synchronous validation.
            try buffer.withUnsafeMutableBufferPointer { bytes in
                try validate(Data(bytesNoCopy: bytes.baseAddress!, count: count, deallocator: .none))
            }
            prefix = min(xmlScanOverlap, count)
            for i in 0..<prefix { buffer[i] = buffer[count - prefix + i] }
        }
        guard total > 0 else { throw FlightLogError("size") }
        guard let input = InputStream(url: url) else { throw FlightLogError("invalid") }
        return input
    }

    static func readGPX(_ data: Data) throws -> FlightLogRecord {
        guard !data.isEmpty, data.count <= maximumBytes else { throw FlightLogError("size") }
        try validate(data)
        return try parse(InputStream(data: data))
    }

    private static func validate(_ data: Data) throws {
        // Reject DTDs before XMLParser can expand internal entities. NULs would
        // allow a UTF-16/32 document to evade the byte checks.
        if forbidden.contains(where: { data.range(of: $0) != nil }) { throw FlightLogError("invalid") }
    }

    private static func parse(_ stream: InputStream) throws -> FlightLogRecord {
        let reader = TrackReader()
        let parser = XMLParser(stream: stream)
        parser.delegate = reader
        parser.shouldProcessNamespaces = true
        parser.shouldResolveExternalEntities = false
        parser.externalEntityResolvingPolicy = .never
        let parsed = parser.parse()
        if let failure = reader.failure { throw failure }
        guard parsed, parser.parserError == nil else { throw FlightLogError("invalid") }
        return try reader.finish()
    }

    static func readTrack(at url: URL) throws -> FlightLogRecord {
        let ext = url.pathExtension.lowercased()
        switch ext {
        case "gpx": return try readGPX(at: url)
        case "kml": return try readKML(at: url)
        case "csv": return try readCSV(at: url)
        default:
            let file = try FileHandle(forReadingFrom: url)
            let head = (try? file.read(upToCount: 4096)) ?? Data()
            try? file.close()
            let sample = String(decoding: head, as: UTF8.self).lowercased()
            if sample.contains("<gpx") { return try readGPX(at: url) }
            if sample.contains("<kml") { return try readKML(at: url) }
            if sample.contains(",") && (sample.contains("lat") || sample.contains("position")) {
                return try readCSV(at: url)
            }
            throw FlightLogError("invalid")
        }
    }

    static func readKML(at url: URL) throws -> FlightLogRecord {
        try parseKML(validatedXMLStream(at: url))
    }

    static func readKML(_ data: Data) throws -> FlightLogRecord {
        guard !data.isEmpty, data.count <= maximumBytes else { throw FlightLogError("size") }
        try validate(data)
        return try parseKML(InputStream(data: data))
    }

    static func readCSV(at url: URL) throws -> FlightLogRecord {
        guard let stream = InputStream(url: url) else { throw FlightLogError("invalid") }
        let bytes = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize
        return try CSVTrackReader.parse(stream, byteCount: bytes)
    }

    static func readCSV(_ data: Data) throws -> FlightLogRecord {
        guard !data.isEmpty, data.count <= maximumBytes else { throw FlightLogError("size") }
        return try CSVTrackReader.parse(InputStream(data: data), byteCount: data.count)
    }

    private static func parseKML(_ stream: InputStream) throws -> FlightLogRecord {
        let reader = KMLTrackReader()
        let parser = XMLParser(stream: stream)
        parser.delegate = reader
        parser.shouldProcessNamespaces = true
        parser.shouldResolveExternalEntities = false
        parser.externalEntityResolvingPolicy = .never
        let parsed = parser.parse()
        if let failure = reader.failure { throw failure }
        guard parsed, parser.parserError == nil else { throw FlightLogError("invalid") }
        return try reader.finish()
    }

    static func write(_ record: FlightLogRecord, options: FlightLogExportOptions, to url: URL) throws {
        guard url.isFileURL, ["gpx", "csv", "geojson", "kml"].contains(options.format) else {
            throw FlightLogError("invalid")
        }
        let export = try Export(record, options)
        let staging = url.deletingLastPathComponent().appendingPathComponent(".\(UUID().uuidString).part")
        do {
            try Data().write(to: staging, options: .withoutOverwriting)
            defer { try? FileManager.default.removeItem(at: staging) }
            let output = try FlightLogOutput(staging)
            switch options.format {
            case "gpx": try export.gpx(output)
            case "csv": try export.csv(output)
            case "kml": try export.kml(output)
            default: try export.geoJSON(output)
            }
            try output.finish()
            if FileManager.default.fileExists(atPath: url.path) {
                // FileManager.replaceItemAt is unavailable on Windows.
                try Data(contentsOf: staging, options: .alwaysMapped).write(to: url, options: .atomic)
            } else {
                try FileManager.default.moveItem(at: staging, to: url)
            }
        } catch let error as FlightLogError {
            throw error
        } catch {
            throw FlightLogError("storage")
        }
    }
}

private let gpxNamespace = "http://www.topografix.com/GPX/1/1"
private let logNamespace = "https://navplanner.app/gpx/1/0"
private let standardFixes = ["2d", "3d", "dgps", "pps"]
private let utc = Date.ISO8601FormatStyle()

private func validCoordinate(_ lat: Double, _ lon: Double) -> Bool {
    (-90...90).contains(lat) && (-180...180).contains(lon)
}

private func finite(_ number: Double?) -> Double? {
    guard let number, number.isFinite else { return nil }
    return number
}

private func validTime(_ time: Double) -> Bool {
    (-62_135_596_800..<253_402_300_800).contains(time)
}

// Foundation's fractional format loses submillisecond fixes. Use the
// original UNIX value, not a rounded Date, for the fractional digits.
private func timestamp(_ time: Double) -> String {
    let seconds = time.rounded(.down)
    let remainder = time - seconds
    // Tiny negative epochs can round the remainder up to 1. Keep that
    // carry rather than formatting a timestamp one second too early.
    if remainder == 1 { return utc.format(Date(timeIntervalSince1970: seconds + 1)) }
    let text = utc.format(Date(timeIntervalSince1970: seconds))
    guard remainder > 0 else { return text }
    let fraction = decimal(time >= 0 ? time : remainder)
    guard let dot = fraction.firstIndex(of: ".") else { return text }
    // Match parseTime's 48-byte limit (21 bytes before fractional digits).
    let digits = fraction[fraction.index(after: dot)...].prefix(27)
    guard digits.contains(where: { $0 != "0" }) else { return text }
    return text.dropLast() + "." + digits + "Z"
}

private func parseTime(_ text: String) -> Double? {
    guard (20...48).contains(text.utf8.count), text.utf8.allSatisfy({ $0 < 128 }) else { return nil }
    guard text.prefix(19).enumerated().allSatisfy({ index, character in
        switch index {
        case 4, 7: return character == "-"
        case 10: return character == "T"
        case 13, 16: return character == ":"
        default: return character.isNumber
        }
    }) else { return nil }
    let whole = String(text.prefix(19)) + "Z"
    guard let date = try? utc.parse(whole), utc.format(date) == whole else { return nil }
    var rest = text.dropFirst(19)
    var fraction = 0.0
    if rest.first == "." {
        rest = rest.dropFirst()
        let digits = rest.prefix(while: \.isNumber)
        guard !digits.isEmpty, let value = Double("0." + digits) else { return nil }
        fraction = value
        rest = rest.dropFirst(digits.count)
    }
    var offset = 0
    if rest != "Z" && rest != "z" {
        guard rest.count == 6, rest.first == "+" || rest.first == "-",
              rest.dropFirst(3).first == ":",
              rest.dropFirst().prefix(2).allSatisfy(\.isNumber), rest.suffix(2).allSatisfy(\.isNumber),
              let hours = Int(rest.dropFirst().prefix(2)), (0...14).contains(hours),
              let minutes = Int(rest.suffix(2)), (0...59).contains(minutes),
              hours < 14 || minutes == 0 else { return nil }
        offset = (hours * 3600 + minutes * 60) * (rest.first == "-" ? -1 : 1)
    }
    let result = date.timeIntervalSince1970 - Double(offset) + fraction
    return validTime(result) ? result : nil
}

// GPX coordinates, elevation and DOP use xsd:decimal (no exponent).
private func decimal(_ value: Double) -> String {
    let text = String(value)
    guard let e = text.firstIndex(of: "e"), let power = Int(text[text.index(after: e)...]) else { return text }
    let digits = text[..<e].filter(\.isNumber)
    let sign = value < 0 ? "-" : ""
    let split = power + 1
    if split <= 0 { return sign + "0." + String(repeating: "0", count: -split) + digits }
    if split >= digits.count { return sign + digits + String(repeating: "0", count: split - digits.count) }
    return sign + digits.prefix(split) + "." + digits.dropFirst(split)
}

extension FlightLogPoint {
    fileprivate var untimed: Bool { quality == "untimed" }

    var usableForExchange: Bool {
        segment > 0 && validTime(time) && validCoordinate(lat, lon)
            && source != "simulated" && (quality == "good" || quality == "weak" || untimed)
            && (0...100).contains(horizontalM ?? 0) && fix != "none"
    }
}

private extension FlightLogPoint {
    // A GPX elevation need not carry a vertical accuracy. A supplied
    // invalid accuracy, however, invalidates both datums independently of XY.
    var usableHeight: Bool {
        guard let verticalM else { return true }
        return verticalM > 0 && verticalM <= 150
    }

    var msl: Double? { usableHeight ? finite(altitudeM) : nil }
    var hae: Double? { usableHeight ? finite(ellipsoidM) : nil }

    var groundSpeed: Double? {
        guard let speed = speedMps, (0...450).contains(speed),
              (0...20).contains(speedAccuracy ?? 0) else { return nil }
        return speed
    }

    var track: Double? {
        guard let course, (0..<360).contains(course), (0...45).contains(courseAccuracy ?? 0) else { return nil }
        if speedMps != nil {
            guard let speed = groundSpeed, speed >= 2, speed > (speedAccuracy ?? 0) else { return nil }
        }
        return course
    }
}

// MARK: - GPX import

private final class TrackReader: NSObject, XMLParserDelegate {
    private enum Node {
        case root, metadata, track, segment, point, waypoint, trackExtensions, pointExtensions, event, field, ignored
    }

    private var path = [Node]()
    private var namespace = ""
    private var field = ""
    private var text = ""
    private var point = FlightLogPoint(time: 0, lat: 0, lon: 0)
    private var event = FlightLogEvent(time: 0, kind: "mark")
    private var points = [FlightLogPoint]()
    private var events = [FlightLogEvent]()
    private var summary = FlightLogSummary(started: 0)
    private var trackName = ""
    private var segment = 0
    private var newSegment = true
    private var timed = false
    private var samples = 0
    private(set) var failure: FlightLogError?

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI uri: String?,
                qualifiedName: String?, attributes attrs: [String: String]) {
        let uri = uri ?? ""
        guard path.count < 32, attrs.count <= 64, name.utf8.count <= 256,
              attrs.values.allSatisfy({ $0.utf8.count <= 16_384 }) else {
            return fail(parser, "size")
        }
        if path.isEmpty {
            guard name == "gpx", [gpxNamespace, "http://www.topografix.com/GPX/1/0", ""].contains(uri) else {
                return fail(parser, "invalid")
            }
            namespace = uri
            path.append(.root)
            return
        }
        let parent = path.last
        guard parent != .field && parent != .event else { return fail(parser, "invalid") }
        var node = Node.ignored
        if uri == namespace {
            switch (parent, name) {
            case (.root, "metadata"): node = .metadata
            case (.root, "trk"): node = .track
            case (.track, "trkseg"):
                node = .segment
                newSegment = true
            case (.segment, "trkpt"):
                samples += 1
                guard samples <= FlightLogExchange.maximumPoints else { return fail(parser, "size") }
                node = .point
                point = FlightLogPoint(time: .nan, lat: Double(attrs["lat"] ?? "") ?? .nan,
                                       lon: Double(attrs["lon"] ?? "") ?? .nan, source: "import", segment: 1)
            case (.root, "wpt"):
                node = .waypoint
                event = FlightLogEvent(time: .nan, kind: "mark",
                                       lat: Double(attrs["lat"] ?? ""), lon: Double(attrs["lon"] ?? ""))
            case (.track, "extensions"): node = .trackExtensions
            case (.point, "extensions"): node = .pointExtensions
            case (.track, "name"), (.metadata, "name"), (.track, "desc"), (.metadata, "desc"),
                 (.waypoint, "name"), (.waypoint, "time"), (.point, "time"), (.point, "ele"),
                 (.point, "fix"), (.point, "sat"), (.point, "hdop"), (.point, "speed"), (.point, "course"):
                node = .field
            default: break
            }
        } else if uri == logNamespace {
            switch (parent, name) {
            case (.trackExtensions, "event"):
                node = .event
                event = FlightLogEvent(time: parseTime(attrs["time"] ?? "") ?? .nan,
                                       kind: String((attrs["kind"] ?? "").prefix(32)),
                                       lat: Double(attrs["lat"] ?? ""), lon: Double(attrs["lon"] ?? ""))
            case (.trackExtensions, "flight"), (.trackExtensions, "departure"), (.trackExtensions, "arrival"),
                 (.pointExtensions, "ellipsoid_m"), (.pointExtensions, "horizontal_m"), (.pointExtensions, "vertical_m"),
                 (.pointExtensions, "speed_mps"), (.pointExtensions, "course_deg"), (.pointExtensions, "fix"),
                 (.pointExtensions, "speed_accuracy_mps"), (.pointExtensions, "course_accuracy_deg"),
                 (.pointExtensions, "quality"), (.pointExtensions, "source"), (.pointExtensions, "received_utc"):
                node = .field
            default: break
            }
        }
        if node == .field || node == .event {
            field = name
            text = ""
        }
        path.append(node)
    }

    private func fail(_ parser: XMLParser, _ code: String) {
        failure = FlightLogError(code)
        parser.abortParsing()
    }

    func parser(_ parser: XMLParser, foundCharacters value: String) {
        guard path.last == .field || path.last == .event else { return }
        guard text.utf8.count + value.utf8.count <= 16_384 else { return fail(parser, "size") }
        text.append(value)
    }

    func parser(_ parser: XMLParser, foundCDATA data: Data) {
        guard path.last == .field || path.last == .event else { return }
        guard data.count <= 16_384 else { return fail(parser, "size") }
        self.parser(parser, foundCharacters: String(decoding: data, as: UTF8.self))
    }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        switch path.popLast() {
        case .field:
            let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
            switch path.last {
            case .point, .pointExtensions: readField(value)
            case .waypoint:
                if field == "time" { event.time = parseTime(value) ?? .nan }
                if field == "name" { event.text = String(text.prefix(256)) }
            case .metadata, .track:
                if field == "desc" { summary.notes = String(value.prefix(2000)) }
                if field == "name", path.last == .track, trackName.isEmpty { trackName = String(value.prefix(120)) }
                if field == "name", path.last == .metadata { summary.name = String(value.prefix(120)) }
            case .trackExtensions:
                switch field {
                case "flight": summary.flight = String(value.prefix(24))
                case "departure": summary.departure = String(value.prefix(8))
                case "arrival": summary.arrival = String(value.prefix(8))
                default: break
                }
            default: break
            }
        case .point:
            finishPoint()
        case .event:
            event.text = String(text.prefix(256))
            fallthrough
        case .waypoint:
            guard validTime(event.time), !event.kind.isEmpty else { return }
            guard events.count < 10_000 else { return fail(parser, "size") }
            if !event.hasPosition {
                event.lat = nil
                event.lon = nil
            }
            events.append(event)
        default: break
        }
    }

    private func finishPoint() {
        // An absent time is distinguishable from a malformed time and a
        // genuine 1970-01-01 fix. Never promote a rejected fix to "untimed".
        let missingTime = point.time.isNaN
        if missingTime { point.time = 0 }
        guard point.usableForExchange, missingTime || !point.untimed else {
            newSegment = true
            return
        }
        if missingTime {
            point.quality = "untimed"
        } else {
            timed = true
            if let accuracy = point.horizontalM, accuracy == 0 || accuracy > 30 {
                point.quality = "weak"
            }
            if let accuracy = point.verticalM, accuracy <= 0 || accuracy > 50 {
                point.quality = "weak"
            }
        }
        if newSegment || points.last?.untimed != point.untimed { segment += 1 }
        newSegment = false
        point.segment = segment
        point.altitudeM = point.msl
        point.ellipsoidM = point.hae
        point.course = point.track
        point.speedMps = point.groundSpeed
        if (point.verticalM ?? 0) <= 0 { point.verticalM = nil }
        if point.speedMps == nil { point.speedAccuracy = nil }
        if point.course == nil { point.courseAccuracy = nil }
        points.append(point)
    }

    private func readField(_ value: String) {
        var number: Double? { finite(Double(value)) }
        switch field {
        case "time": point.time = parseTime(value) ?? .infinity
        case "received_utc": point.received = parseTime(value)
        case "ele": point.altitudeM = number
        case "ellipsoid_m": point.ellipsoidM = number
        case "horizontal_m": point.horizontalM = number ?? -1
        case "vertical_m": point.verticalM = number ?? -1
        case "speed", "speed_mps": point.speedMps = number
        case "course", "course_deg": point.course = number
        case "speed_accuracy_mps": point.speedAccuracy = number ?? -1
        case "course_accuracy_deg": point.courseAccuracy = number ?? -1
        case "quality": point.quality = String(value.prefix(32))
        case "source":
            // A file can report its origin, but can't establish a live source.
            if value == "simulated" { point.source = "simulated" }
        case "fix": point.fix = String(value.prefix(32))
        case "sat": point.satellites = Int(value).flatMap { $0 >= 0 ? $0 : nil }
        case "hdop": point.hdop = number.flatMap { $0 >= 0 ? $0 : nil }
        default: break
        }
    }

    func finish() throws -> FlightLogRecord {
        guard path.isEmpty, samples > 0 else { throw FlightLogError("invalid") }
        guard !points.isEmpty else { throw FlightLogError("empty") }
        // Preserve entirely untimed geometry. In a timed recording an absent
        // measurement time is a break, never a made-up sample or a bridge.
        if timed { points.removeAll(where: \.untimed) }
        // Multiple tracks can cover the same time span. Sort only within a
        // segment; global sorting would interleave and destroy their geometry.
        if timed {
            points.sort { a, b in
                a.segment == b.segment ? a.time < b.time : a.segment < b.segment
            }
        }
        var previous = 0
        var count = 0
        for index in points.indices {
            let original = points[index].segment
            if original != previous { count += 1 }
            if index > 0, points[index].time < points[index - 1].time {
                summary.discontinuousTime = true
            }
            previous = original
            points[index].segment = count
        }
        events.sort { $0.time < $1.time }
        if !trackName.isEmpty { summary.name = trackName }
        let start = points.lazy.map(\.time).min() ?? 0
        let end = points.lazy.map(\.time).max() ?? start
        summary.started = start
        summary.ended = end
        summary.duration = recordingDuration(from: start, to: end, events: events)
        summary.untimed = !timed
        summary.count = points.count
        summary.segments = count
        return FlightLogRecord(summary: summary, points: points, events: events)
    }

}

private func recordingDuration(from start: Double, to end: Double, events: [FlightLogEvent]) -> Double {
    var duration = end - start
    var pausedAt: Double?
    for event in events where event.time <= end {
        if event.kind == "pause", pausedAt == nil {
            pausedAt = max(start, event.time)
        } else if event.kind == "resume", let pause = pausedAt {
            duration -= max(0, event.time - pause)
            pausedAt = nil
        }
    }
    if let pause = pausedAt { duration -= end - pause }
    return max(0, duration)
}

private extension FlightLogEvent {
    var hasPosition: Bool {
        guard let lat, let lon else { return false }
        return validCoordinate(lat, lon)
    }

    var waypoint: Bool { kind == "mark" && hasPosition }
}

// MARK: - Shared export selection and bounded output

final class FlightLogOutput {
    private let handle: FileHandle
    private var remainingBytes: Int
    private var buffer = Data()

    init(_ url: URL, maximumBytes: Int = FlightLogExchange.maximumBytes) throws {
        handle = try FileHandle(forWritingTo: url)
        remainingBytes = maximumBytes
    }

    func append(_ text: String) throws {
        let bytes = text.utf8
        guard bytes.count <= remainingBytes else { throw FlightLogError("range") }
        remainingBytes -= bytes.count
        buffer.append(contentsOf: bytes)
        if buffer.count >= 64 * 1024 {
            try handle.write(contentsOf: buffer)
            buffer.removeAll(keepingCapacity: true)
        }
    }

    func finish() throws {
        try handle.write(contentsOf: buffer)
        try handle.close()
    }
}

private struct Export {
    let record: FlightLogRecord
    let options: FlightLogExportOptions
    let window: ClosedRange<Double>
    let clipped: Bool
    let events: [FlightLogEvent]
    let indices: [Int]

    init(_ record: FlightLogRecord, _ options: FlightLogExportOptions) throws {
        guard options.trim.isFinite, options.trim >= 0,
              options.from?.isFinite != false, options.to?.isFinite != false else { throw FlightLogError("invalid") }
        var selected = record.points.indices.filter { record.points[$0].usableForExchange }
        let times = selected.lazy.map { record.points[$0].time }
        guard let first = times.min(), let last = times.max() else { throw FlightLogError("empty") }
        // Overlapping UTC windows have no reliable notion of acquisition-order ends.
        if options.trim > 0 && record.summary.discontinuousTime == true { throw FlightLogError("range") }
        let cropped = options.trim > 0 || options.from != nil || options.to != nil
        let start = max(options.from ?? -.infinity, first) + options.trim
        let end = min(options.to ?? .infinity, last) - options.trim
        guard start <= end else { throw FlightLogError("empty") }
        let range = start...end
        if cropped {
            selected.removeAll { !range.contains(record.points[$0].time) || record.points[$0].untimed }
        }
        guard !selected.isEmpty else { throw FlightLogError("empty") }
        self.record = record
        self.options = options
        self.clipped = cropped
        self.window = cropped ? range : -Double.infinity...Double.infinity
        self.indices = selected
        self.events = options.events ? record.events.compactMap { event -> FlightLogEvent? in
            guard validTime(event.time), !cropped || range.contains(event.time) else { return nil }
            var copy = event
            if cropped && event.positionTime.map(range.contains) != true {
                // A mark may have borrowed a fix just before the trim boundary.
                // Unproven legacy/GPX coordinates are not safe to include either.
                copy.lat = nil
                copy.lon = nil
                copy.positionTime = nil
            }
            return copy
        }.sorted { $0.time < $1.time } : []
        if ["gpx", "csv", "kml"].contains(options.format),
           selected.count > FlightLogExchange.maximumPoints || events.count > 10_000 {
            throw FlightLogError("range")
        }
    }

    var metadata: Bool { options.details && !clipped }

    private func receipt(_ point: FlightLogPoint) -> String? {
        guard let received = point.received, validTime(received), window.contains(received) else { return nil }
        return timestamp(received)
    }

    func segments(_ body: (Int, ArraySlice<Int>) throws -> Void) rethrows {
        var number = 1
        var start = 0
        for i in indices.indices.dropFirst() {
            let previous = record.points[indices[i - 1]]
            let current = record.points[indices[i]]
            if previous.segment != current.segment || previous.source != current.source || indices[i] != indices[i - 1] + 1 {
                try body(number, indices[start..<i])
                start = i
                number += 1
            }
        }
        try body(number, indices[start...])
    }
}

// MARK: - GPX 1.1

private func xml(_ value: String) -> String {
    var result = ""
    for scalar in value.unicodeScalars {
        switch scalar {
        case "&": result += "&amp;"
        case "<": result += "&lt;"
        case ">": result += "&gt;"
        case "\"": result += "&quot;"
        case "'": result += "&apos;"
        case "\r": result += "&#13;"
        case "\n", "\t": result.unicodeScalars.append(scalar)
        default:
            if scalar.value >= 32 && scalar.value != 0xfffe && scalar.value != 0xffff {
                result.unicodeScalars.append(scalar)
            }
        }
    }
    return result
}

private func location(_ lat: Double, _ lon: Double) -> String {
    "lat=\"\(decimal(lat))\" lon=\"\(decimal(lon == 180 ? -180 : lon))\""
}

private extension Export {
    func gpx(_ out: FlightLogOutput) throws {
        try out.append("""
        <?xml version="1.0" encoding="UTF-8"?>
        <gpx version="1.1" creator="SimNav Studio" xmlns="\(gpxNamespace)" xmlns:log="\(logNamespace)">

        """)
        for event in events where event.waypoint {
            guard let lat = event.lat, let lon = event.lon else { continue }
            try out.append("<wpt \(location(lat, lon))><time>\(timestamp(event.time))</time>")
            try out.append("<name>\(xml(event.text))</name><type>mark</type></wpt>\n")
        }
        try out.append("<trk>\n")
        if metadata {
            try out.append("<name>\(xml(record.summary.name))</name><desc>\(xml(record.summary.notes))</desc>\n")
        }
        if metadata || events.contains(where: { !$0.waypoint }) {
            try out.append("<extensions>\n")
            if metadata {
                let summary = record.summary
                try out.append("<log:flight>\(xml(summary.flight))</log:flight>")
                try out.append("<log:departure>\(xml(summary.departure))</log:departure>")
                try out.append("<log:arrival>\(xml(summary.arrival))</log:arrival>\n")
            }
            for event in events where !event.waypoint {
                var attrs = "time=\"\(timestamp(event.time))\" kind=\"\(xml(event.kind))\""
                if event.hasPosition, let lat = event.lat, let lon = event.lon { attrs += " " + location(lat, lon) }
                try out.append("<log:event \(attrs)>\(xml(event.text))</log:event>\n")
            }
            try out.append("</extensions>\n")
        }
        try segments { _, group in
            try out.append("<trkseg>\n")
            for index in group {
                let point = record.points[index]
                var row = "<trkpt \(location(point.lat, point.lon))>"
                if let altitude = point.msl { row += "<ele>\(decimal(altitude))</ele>" }
                if !point.untimed { row += "<time>\(timestamp(point.time))</time>" }
                if options.details {
                    if let fix = point.fix, standardFixes.contains(fix) { row += "<fix>\(fix)</fix>" }
                    if let sat = point.satellites, sat >= 0 { row += "<sat>\(sat)</sat>" }
                    if let dop = finite(point.hdop), dop >= 0 { row += "<hdop>\(decimal(dop))</hdop>" }
                    row += "<extensions><log:source>\(xml(point.source))</log:source>"
                    row += "<log:quality>\(xml(point.quality))</log:quality>"
                    if let received = receipt(point) { row += "<log:received_utc>\(received)</log:received_utc>" }
                    if let fix = point.fix, !standardFixes.contains(fix) { row += "<log:fix>\(xml(fix))</log:fix>" }
                    if let hae = point.hae { row += "<log:ellipsoid_m>\(decimal(hae))</log:ellipsoid_m>" }
                    for (name, value) in [
                        ("horizontal_m", point.horizontalM), ("vertical_m", point.verticalM),
                        ("speed_mps", point.groundSpeed), ("course_deg", point.track),
                        ("speed_accuracy_mps", point.groundSpeed == nil ? nil : point.speedAccuracy),
                        ("course_accuracy_deg", point.track == nil ? nil : point.courseAccuracy)
                    ] {
                        if let value = finite(value), value >= 0 {
                            row += "<log:\(name)>\(decimal(value))</log:\(name)>"
                        }
                    }
                    row += "</extensions>"
                }
                try out.append(row + "</trkpt>\n")
            }
            try out.append("</trkseg>\n")
        }
        try out.append("</trk></gpx>\n")
    }
}

// MARK: - CSV

private func csvText(_ text: String) -> String {
    guard !text.isEmpty else { return "" }
    let first = text.trimmingCharacters(in: .whitespacesAndNewlines).first
    let prefix = first.map { "=+-@".contains($0) } == true ? "'" : ""
    return "\"" + prefix + text.replacingOccurrences(of: "\"", with: "\"\"") + "\""
}

private func number(_ value: Double?) -> String {
    guard let value = finite(value) else { return "" }
    return String(value)
}

private extension Export {
    func csv(_ out: FlightLogOutput) throws {
        var header = "record,segment,sequence,type,time_utc,lat_deg,lon_deg,msl_m,hae_m,"
            + "horizontal_accuracy_m,vertical_accuracy_m,speed_mps,course_deg,speed_accuracy_mps,"
            + "course_accuracy_deg,source,quality,received_utc,fix,satellites,hdop"
        if options.events { header += ",event_kind,event_text" }
        if options.pressure { header += ",pressure_hpa,relative_m" }
        try out.append(header + "\r\n")
        let raw = options.raw ? record.raw.indices.filter {
            validTime(record.raw[$0].time) && window.contains(record.raw[$0].time)
        }.sorted { record.raw[$0].time < record.raw[$1].time } : []
        let pressure = options.pressure ? record.pressure.filter {
            validTime($0.time) && window.contains($0.time) && $0.hPa.isFinite && $0.hPa > 0
        }.sorted { $0.time < $1.time } : []
        let id = metadata ? csvText(record.summary.id) : "1"
        var rawIndex = 0
        var eventIndex = 0
        var pressureIndex = 0
        var sequence = 0
        var segment = 1
        func row(_ kind: String, time: String, sample: FlightLogPoint? = nil,
                 event: FlightLogEvent? = nil, cabin: FlightLogPressure? = nil) throws {
            sequence += 1
            var fields = [id, kind == "point" ? String(segment) : "", String(sequence), kind, time]
            if let p = sample {
                let raw = kind == "raw"
                let speed = raw ? p.speedMps : p.groundSpeed
                let course = raw ? p.course : p.track
                fields += [number(p.lat), number(p.lon), number(raw ? p.altitudeM : p.msl), number(raw ? p.ellipsoidM : p.hae)]
                fields += [number(p.horizontalM), number(p.verticalM), number(speed), number(course)]
                fields += [raw || speed != nil ? number(p.speedAccuracy) : "", raw || course != nil ? number(p.courseAccuracy) : ""]
                fields += [csvText(p.source), csvText(p.quality), receipt(p) ?? ""]
                fields += [csvText(p.fix ?? ""), p.satellites.map(String.init) ?? "", number(p.hdop)]
            } else {
                if let event, event.hasPosition {
                    fields += [number(event.lat), number(event.lon)]
                } else {
                    fields += ["", ""]
                }
                fields += Array(repeating: "", count: 14)
            }
            if options.events { fields += [csvText(event?.kind ?? ""), csvText(event?.text ?? "")] }
            if options.pressure { fields += [number(cabin?.hPa), number(cabin?.relativeM)] }
            try out.append(fields.joined(separator: ",") + "\r\n")
        }
        func auxiliary(before limit: Double) throws {
            while true {
                let sampleTime = rawIndex < raw.count ? record.raw[raw[rawIndex]].time : .infinity
                let eventTime = eventIndex < events.count ? events[eventIndex].time : .infinity
                let pressureTime = pressureIndex < pressure.count ? pressure[pressureIndex].time : .infinity
                let next = min(sampleTime, eventTime, pressureTime)
                guard next < limit else { return }
                if next == sampleTime {
                    try row("raw", time: timestamp(next), sample: record.raw[raw[rawIndex]])
                    rawIndex += 1
                } else if next == eventTime {
                    try row("event", time: timestamp(next), event: events[eventIndex])
                    eventIndex += 1
                } else {
                    try row("pressure", time: timestamp(next), cabin: pressure[pressureIndex])
                    pressureIndex += 1
                }
            }
        }
        try segments { number, group in
            segment = number
            for index in group {
                let point = record.points[index]
                try auxiliary(before: point.time)
                try row("point", time: point.untimed ? "" : timestamp(point.time), sample: point)
            }
        }
        try auxiliary(before: .infinity)
    }
}

// MARK: - GeoJSON

private func jsonString(_ value: String) throws -> String {
    String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
}

private extension Export {
    /// Visit the same geometry for coordinates and aligned property arrays.
    /// A nil sample is a map cut, never a new position or time measurement.
    func vertices(_ group: ArraySlice<Int>, _ visit: (Bool, Double, Double, Double?, FlightLogPoint?) throws -> Void) rethrows {
        guard let first = group.first else { return }
        var prior = record.points[first]
        var lon = prior.lon
        if abs(lon) == 180, let next = group.first(where: { abs(record.points[$0].lon) < 180 }) {
            lon = record.points[next].lon < 0 ? -180 : 180
        }
        try visit(false, lon, prior.lat, prior.hae, prior)
        for index in group.dropFirst() {
            let p = record.points[index]
            let target = abs(p.lon) == 180 ? (lon < 0 ? -180.0 : 180.0) : p.lon
            if abs(target - lon) > 180 {
                let edge = lon < 0 ? -180.0 : 180.0
                let ratio = (edge - lon) / (target + 2 * edge - lon)
                let lat = prior.lat + (p.lat - prior.lat) * ratio
                var height: Double?
                if let a = prior.hae, let b = p.hae { height = a * (1 - ratio) + b * ratio }
                if lon != edge { try visit(false, edge, lat, height, nil) }
                try visit(true, -edge, lat, height, nil)
            }
            try visit(false, target, p.lat, p.hae, p)
            prior = p
            lon = target
        }
    }

    func geoJSON(_ out: FlightLogOutput) throws {
        try out.append("{\"type\":\"FeatureCollection\",\"features\":[")
        var separator = ""
        try segments { segment, group in
            let single = group.count == 1
            var multi = false
            vertices(group) { cut, _, _, _, _ in if cut { multi = true } }
            let type = single ? "Point" : (multi ? "MultiLineString" : "LineString")
            func array(_ value: (Double, Double, Double?, FlightLogPoint?) throws -> String) throws {
                if !single { try out.append(multi ? "[[" : "[") }
                var comma = ""
                try vertices(group) { cut, lon, lat, hae, sample in
                    try out.append(cut ? "],[" : comma)
                    try out.append(try value(lon, lat, hae, sample))
                    comma = ","
                }
                if !single { try out.append(multi ? "]]" : "]") }
            }
            try out.append(separator + "{\"type\":\"Feature\",\"geometry\":{\"type\":\"\(type)\",\"coordinates\":")
            try array { lon, lat, hae, _ in
                if options.threeD, let z = finite(hae) { return "[\(lon),\(lat),\(z)]" }
                return "[\(lon),\(lat)]"
            }
            try out.append("},\"properties\":{\"segment\":\(segment),\"time_utc\":")
            try array { _, _, _, sample in
                guard let sample, !sample.untimed else { return "null" }
                return "\"\(timestamp(sample.time))\""
            }
            try out.append(",\"msl_m\":")
            try array { _, _, _, sample in sample?.msl.map { String($0) } ?? "null" }
            if multi {
                // Untimed geometry may also lack MSL; nulls alone would not
                // distinguish a measured vertex from an antimeridian cut.
                try out.append(",\"measured\":")
                try array { _, _, _, sample in sample == nil ? "false" : "true" }
            }
            try out.append("}}")
            separator = ","
        }
        for event in events {
            var geometry = "null"
            if event.hasPosition, let lat = event.lat, let lon = event.lon {
                geometry = "{\"type\":\"Point\",\"coordinates\":[\(lon),\(lat)]}"
            }
            try out.append(",{\"type\":\"Feature\",\"geometry\":\(geometry),\"properties\":{")
            try out.append("\"time_utc\":\"\(timestamp(event.time))\",\"kind\":\(jsonString(event.kind)),")
            try out.append("\"text\":\(jsonString(event.text))}}")
        }
        try out.append("]}\n")
    }

    // MARK: - KML 2.2 (3D Google Earth)

    func kml(_ out: FlightLogOutput) throws {
        let extrude = options.kmlExtrude ?? true
        try out.append("""
        <?xml version="1.0" encoding="UTF-8"?>
        <kml xmlns="http://www.opengis.net/kml/2.2">
        <Document>

        """)
        if metadata {
            let docName = record.summary.name.isEmpty ? "SimNav Flight Log" : record.summary.name
            try out.append("<name>\(xml(docName))</name>\n")
            if !record.summary.notes.isEmpty {
                try out.append("<description>\(xml(record.summary.notes))</description>\n")
            }
        } else {
            try out.append("<name>SimNav Flight Log</name>\n")
        }
        try out.append("""
        <Style id="simnavTrack">
          <LineStyle><color>ffb5a000</color><width>3</width></LineStyle>
          <PolyStyle><color>4db5a000</color></PolyStyle>
        </Style>
        <Style id="simnavMark">
          <IconStyle><color>ff58b6ff</color><scale>0.9</scale></IconStyle>
        </Style>

        """)
        try segments { number, group in
            // Split mixed altitude/no-altitude runs so missing MSL never drops
            // to a fabricated 0 m cliff in Google Earth's absolute 3D mode.
            var runStart = group.startIndex
            var part = 0
            while runStart < group.endIndex {
                let withAlt = record.points[group[runStart]].msl != nil
                var runEnd = runStart + 1
                while runEnd < group.endIndex && (record.points[group[runEnd]].msl != nil) == withAlt {
                    runEnd += 1
                }
                part += 1
                let label = (runStart == group.startIndex && runEnd == group.endIndex)
                    ? "Segment \(number)"
                    : "Segment \(number).\(part)"
                try out.append("<Placemark id=\"simnav-s\(number)-p\(part)\"><name>\(label)</name><styleUrl>#simnavTrack</styleUrl>")
                if runEnd == runStart + 1 {
                    // A LineString requires two vertices. Distinguish a track
                    // singleton from an unrelated user waypoint on reimport.
                    let p = record.points[group[runStart]]
                    let mode = withAlt ? "absolute" : "clampToGround"
                    let lon = p.lon == 180 ? -180.0 : p.lon
                    let z = p.msl.map { "," + decimal($0) } ?? ""
                    try out.append("<Point>")
                    if withAlt { try out.append("<extrude>\(extrude ? 1 : 0)</extrude>") }
                    try out.append("<altitudeMode>\(mode)</altitudeMode>")
                    try out.append("<coordinates>\(decimal(lon)),\(decimal(p.lat))\(z)</coordinates></Point></Placemark>\n")
                    runStart = runEnd
                    continue
                }
                try out.append("<LineString>")
                if withAlt {
                    try out.append("<extrude>\(extrude ? 1 : 0)</extrude><tessellate>1</tessellate><altitudeMode>absolute</altitudeMode>")
                } else {
                    try out.append("<tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode>")
                }
                try out.append("<coordinates>\n")
                for idx in runStart..<runEnd {
                    let p = record.points[group[idx]]
                    let lon = p.lon == 180 ? -180.0 : p.lon
                    if withAlt, let alt = p.msl {
                        try out.append("\(decimal(lon)),\(decimal(p.lat)),\(decimal(alt))\n")
                    } else {
                        try out.append("\(decimal(lon)),\(decimal(p.lat))\n")
                    }
                }
                try out.append("</coordinates></LineString></Placemark>\n")
                runStart = runEnd
            }
        }
        for event in events where event.waypoint {
            guard let lat = event.lat, let lon = event.lon else { continue }
            let safeLon = lon == 180 ? -180.0 : lon
            let label = event.text.isEmpty ? event.kind : event.text
            try out.append("<Placemark><name>\(xml(label))</name><styleUrl>#simnavMark</styleUrl>")
            try out.append("<TimeStamp><when>\(timestamp(event.time))</when></TimeStamp>")
            try out.append("<Point><coordinates>\(decimal(safeLon)),\(decimal(lat))</coordinates></Point></Placemark>\n")
        }
        try out.append("</Document>\n</kml>\n")
    }
}

// MARK: - KML & CSV import

private final class KMLTrackReader: NSObject, XMLParserDelegate {
    private enum Node {
        case root, document, placemark, lineString, point, gxMultiTrack, gxTrack, field, ignored
    }

    private var path: [Node] = []
    private var field = ""
    private var text = ""
    private var docName = ""
    private var docDesc = ""
    private var placemarkName = ""
    private var placemarkTime: Double?
    private var trackStyle = false
    private var exportedSegment: String?
    private var previousExportedSegment: String?
    private var absoluteAltitude = false
    private var multiTrackAltitude: [Bool] = []
    private var gxWhens: [Double?] = []
    private var gxCoords: [(lat: Double, lon: Double, alt: Double?)] = []
    private var points: [FlightLogPoint] = []
    private var events: [FlightLogEvent] = []
    private var segment = 0
    private var timed = false
    private(set) var failure: FlightLogError?

    private func fail(_ parser: XMLParser, _ code: String) {
        failure = FlightLogError(code)
        parser.abortParsing()
    }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI uri: String?,
                qualifiedName: String?, attributes attrs: [String: String]) {
        guard path.count < 32, attrs.count <= 64, name.utf8.count <= 256,
              attrs.values.allSatisfy({ $0.utf8.count <= 16_384 }) else { return fail(parser, "size") }
        let local = name.lowercased()
        if path.isEmpty {
            guard local == "kml" else { return fail(parser, "invalid") }
            path.append(.root)
            return
        }
        let parent = path.last
        var node = Node.ignored
        switch local {
        case "document":
            node = .document
        case "placemark":
            node = .placemark
            placemarkName = ""
            placemarkTime = nil
            trackStyle = false
            let id = attrs["id"] ?? ""
            exportedSegment = id.hasPrefix("simnav-s") ? id.components(separatedBy: "-p").first : nil
        case "multitrack":
            node = .gxMultiTrack
            multiTrackAltitude.append(false)
        case "linestring", "point", "track":
            absoluteAltitude = local == "track" && parent == .gxMultiTrack && multiTrackAltitude.last == true
            if local == "linestring" { node = .lineString }
            else if local == "point" { node = .point }
            else {
                node = .gxTrack
                gxWhens.removeAll(keepingCapacity: true)
                gxCoords.removeAll(keepingCapacity: true)
            }
        case "styleurl", "altitudemode", "name", "description", "coordinates", "when", "coord":
            if parent == .document || parent == .placemark || parent == .lineString || parent == .point || parent == .gxTrack || parent == .gxMultiTrack || local == "when" {
                node = .field
                field = local
                text = ""
            }
        default:
            break
        }
        path.append(node)
    }

    func parser(_ parser: XMLParser, foundCharacters value: String) {
        guard path.last == .field else { return }
        let maxField = field == "coordinates" ? 64 * 1024 * 1024 : 16_384
        guard text.utf8.count + value.utf8.count <= maxField else { return fail(parser, "size") }
        text.append(value)
    }

    func parser(_ parser: XMLParser, foundCDATA data: Data) {
        guard path.last == .field else { return }
        let maxField = field == "coordinates" ? 64 * 1024 * 1024 : 16_384
        guard data.count <= maxField, text.utf8.count + data.count <= maxField else { return fail(parser, "size") }
        self.parser(parser, foundCharacters: String(decoding: data, as: UTF8.self))
    }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI uri: String?, qualifiedName: String?) {
        guard let popped = path.popLast() else { return }
        let parent = path.last
        switch popped {
        case .field:
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            switch field {
            case "styleurl":
                if parent == .placemark { trackStyle = trimmed == "#simnavTrack" }
            case "altitudemode":
                if parent == .gxMultiTrack {
                    multiTrackAltitude[multiTrackAltitude.count - 1] = trimmed.lowercased() == "absolute"
                } else if parent == .lineString || parent == .point || parent == .gxTrack {
                    absoluteAltitude = trimmed.lowercased() == "absolute"
                }
            case "name":
                if parent == .document, docName.isEmpty { docName = String(trimmed.prefix(120)) }
                else if parent == .placemark { placemarkName = String(trimmed.prefix(120)) }
            case "description":
                if parent == .document, docDesc.isEmpty { docDesc = String(trimmed.prefix(2000)) }
            case "when":
                let parsed = parseTime(trimmed)
                if parent == .gxTrack {
                    guard gxWhens.count < FlightLogExchange.maximumPoints else { return fail(parser, "size") }
                    gxWhens.append(parsed)
                }
                else if placemarkTime == nil { placemarkTime = parsed }
            case "coord":
                if parent == .gxTrack {
                    guard gxCoords.count < FlightLogExchange.maximumPoints else { return fail(parser, "size") }
                    let parts = trimmed.split(maxSplits: 3, whereSeparator: \.isWhitespace)
                    if parts.count >= 2, let lon = Double(parts[0]), let lat = Double(parts[1]),
                       validCoordinate(lat, lon) {
                        let alt = parts.count >= 3 ? finite(Double(parts[2])) : nil
                        gxCoords.append((lat, lon, alt))
                    } else {
                        gxCoords.append((.nan, .nan, nil))
                    }
                }
            case "coordinates":
                if parent == .lineString || (parent == .point && trackStyle) {
                    consumeCoordinateList(trimmed, parser: parser)
                } else if parent == .point {
                    consumeWaypoint(trimmed, parser: parser)
                }
            default:
                break
            }
        case .gxMultiTrack:
            multiTrackAltitude.removeLast()
        case .gxTrack:
            previousExportedSegment = nil
            consumeGxTrack(parser: parser)
        default:
            break
        }
    }

    private func consumeGxTrack(parser: XMLParser) {
        guard gxWhens.count == gxCoords.count else { return fail(parser, "invalid") }
        let count = gxWhens.count
        guard count > 0 else { return }
        var startedSegment = false
        for i in 0..<count {
            let coord = gxCoords[i]
            guard validCoordinate(coord.lat, coord.lon) else {
                startedSegment = false
                continue
            }
            guard points.count < FlightLogExchange.maximumPoints else { return fail(parser, "size") }
            let t = gxWhens[i]
            if !startedSegment || points.last?.untimed != (t == nil) {
                segment += 1
                startedSegment = true
            }
            if let t {
                timed = true
                points.append(FlightLogPoint(time: t, lat: coord.lat, lon: coord.lon,
                                             altitudeM: absoluteAltitude ? coord.alt : nil, source: "import", quality: "good", segment: segment))
            } else {
                points.append(FlightLogPoint(time: 0, lat: coord.lat, lon: coord.lon,
                                             altitudeM: absoluteAltitude ? coord.alt : nil, source: "import", quality: "untimed", segment: segment))
            }
        }
    }

    private func consumeCoordinateList(_ raw: String, parser: XMLParser) {
        // Restore adjacent parts split only for Google Earth's altitude modes.
        let sourceSegment = trackStyle ? exportedSegment : nil
        var startedSegment = sourceSegment != nil && sourceSegment == previousExportedSegment && !points.isEmpty
        previousExportedSegment = sourceSegment
        var remaining = raw[...]
        while let start = remaining.firstIndex(where: { !$0.isWhitespace }) {
            let end = remaining[start...].firstIndex(where: \.isWhitespace) ?? raw.endIndex
            let token = remaining[start..<end]
            remaining = remaining[end...]
            let parts = token.split(separator: ",", maxSplits: 3, omittingEmptySubsequences: false)
            guard parts.count >= 2, let lon = Double(parts[0]), let lat = Double(parts[1]),
                  validCoordinate(lat, lon) else {
                startedSegment = false
                continue
            }
            guard points.count < FlightLogExchange.maximumPoints else { return fail(parser, "size") }
            if !startedSegment {
                segment += 1
                startedSegment = true
            }
            let alt = absoluteAltitude && parts.count >= 3 ? finite(Double(parts[2])) : nil
            points.append(FlightLogPoint(time: 0, lat: lat, lon: lon,
                                         altitudeM: alt, source: "import", quality: "untimed", segment: segment))
        }
    }

    private func consumeWaypoint(_ raw: String, parser: XMLParser) {
        guard let first = raw.split(maxSplits: 1, whereSeparator: \.isWhitespace).first else { return }
        let parts = first.split(separator: ",", maxSplits: 3, omittingEmptySubsequences: false)
        guard parts.count >= 2, let lon = Double(parts[0]), let lat = Double(parts[1]),
              validCoordinate(lat, lon), let t = placemarkTime, validTime(t) else { return }
        guard events.count < 10_000 else { return fail(parser, "size") }
        events.append(FlightLogEvent(time: t, kind: "mark", text: String(placemarkName.prefix(256)), lat: lat, lon: lon))
    }

    func finish() throws -> FlightLogRecord {
        guard path.isEmpty, !points.isEmpty else { throw FlightLogError("empty") }
        if timed { points.removeAll(where: \.untimed) }
        guard !points.isEmpty else { throw FlightLogError("empty") }
        var summary = FlightLogSummary(started: 0)
        summary.name = docName
        summary.notes = docDesc
        if timed {
            points.sort { a, b in a.segment == b.segment ? a.time < b.time : a.segment < b.segment }
        }
        var previous = 0
        var count = 0
        for index in points.indices {
            let orig = points[index].segment
            if orig != previous { count += 1 }
            if index > 0, timed, points[index].time < points[index - 1].time {
                summary.discontinuousTime = true
            }
            previous = orig
            points[index].segment = count
        }
        events.sort { $0.time < $1.time }
        let start = points.lazy.map(\.time).min() ?? 0
        let end = points.lazy.map(\.time).max() ?? start
        summary.started = start
        summary.ended = end
        summary.duration = timed ? recordingDuration(from: start, to: end, events: events) : 0
        summary.untimed = !timed
        summary.count = points.count
        summary.segments = count
        return FlightLogRecord(summary: summary, points: points, events: events)
    }
}

private enum CSVTrackReader {
    // Consume one logical record at a time, including escaped quotes and
    // newlines in notes. A large file never needs a second file-sized string.
    private struct Rows {
        let stream: InputStream
        private var buffer = [UInt8](repeating: 0, count: 64 * 1024)
        private var index = 0
        private var count = 0
        private var total = 0

        var consumedBytes: Int { total - count + index }

        init(_ stream: InputStream) throws {
            self.stream = stream
            // Fill at least the three-byte UTF-8 prefix before checking for a
            // BOM. A short first read must not shrink all subsequent buffers.
            while count < 3 && stream.streamStatus != .atEnd {
                let offset = count
                let read = buffer.withUnsafeMutableBufferPointer { bytes in
                    stream.read(bytes.baseAddress!.advanced(by: offset), maxLength: bytes.count - offset)
                }
                guard read >= 0 else { throw FlightLogError("invalid") }
                if read == 0 { break }
                count += read
            }
            total = count
            if count >= 3 && buffer.starts(with: [0xef, 0xbb, 0xbf]) { index = 3 }
        }

        private mutating func nextByte() throws -> UInt8? {
            if index == count {
                if stream.streamStatus == .atEnd { return nil }
                index = 0
                count = stream.read(&buffer, maxLength: buffer.count)
                guard count >= 0 else { throw FlightLogError("invalid") }
                guard count > 0 else { return nil }
                total += count
                guard total <= FlightLogExchange.maximumBytes else { throw FlightLogError("size") }
            }
            defer { index += 1 }
            return buffer[index]
        }

        mutating func next() throws -> [String]? {
            var row: [String] = []
            var field: [UInt8] = []
            var quoted = false
            var afterQuote = false
            var quotePadding = false
            var bytes = 0
            func finishField() throws {
                guard row.count < 1024 else { throw FlightLogError("size") }
                guard let value = String(bytes: field, encoding: .utf8) else { throw FlightLogError("invalid") }
                row.append(value)
                field.removeAll(keepingCapacity: true)
                afterQuote = false
                quotePadding = false
            }
            while let byte = try nextByte() {
                bytes += 1
                guard bytes <= 1024 * 1024 else { throw FlightLogError("size") }
                guard byte != 0 else { throw FlightLogError("invalid") }
                if quoted {
                    if byte == 34 {
                        quoted = false
                        afterQuote = true
                    } else { field.append(byte) }
                } else if byte == 34, afterQuote {
                    guard !quotePadding else { throw FlightLogError("invalid") }
                    field.append(byte)
                    quoted = true
                    afterQuote = false
                } else if byte == 34 {
                    guard field.allSatisfy({ $0 == 32 || $0 == 9 }) else { throw FlightLogError("invalid") }
                    field.removeAll(keepingCapacity: true)
                    quoted = true
                } else if byte == 44 {
                    try finishField()
                } else if byte == 10 || byte == 13 {
                    if row.isEmpty && field.isEmpty && !afterQuote { bytes = 0; continue }
                    try finishField()
                    return row
                } else if afterQuote {
                    guard byte == 32 || byte == 9 else { throw FlightLogError("invalid") }
                    quotePadding = true
                } else {
                    field.append(byte)
                }
            }
            guard !quoted else { throw FlightLogError("invalid") }
            guard !row.isEmpty || !field.isEmpty || afterQuote else { return nil }
            try finishField()
            return row
        }
    }

    static func parse(_ stream: InputStream, byteCount: Int?) throws -> FlightLogRecord {
        stream.open()
        defer { stream.close() }
        var rows = try Rows(stream)
        guard let first = try rows.next() else { throw FlightLogError("empty") }
        let header = first.map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines)
                .trimmingCharacters(in: CharacterSet(charactersIn: "\u{FEFF}"))
                .lowercased()
        }
        func col(_ names: String...) -> Int? {
            for name in names {
                if let idx = header.firstIndex(of: name) { return idx }
            }
            return nil
        }

        let typeIdx = col("type")
        let segIdx = col("segment")
        let timeIdx = col("time_utc", "utc", "time", "timestamp")
        let unixIdx = col("timestamp")
        let posIdx = col("position")
        let latIdx = col("lat_deg", "lat", "latitude")
        let lonIdx = col("lon_deg", "lon", "lng", "longitude")
        let mslIdx = col("msl_m", "ele", "elevation_m", "altitude_m")
        let altFtIdx = col("altitude", "altitude_ft")
        let haeIdx = col("hae_m", "ellipsoid_m")
        let hAccIdx = col("horizontal_accuracy_m", "horizontal_m")
        let vAccIdx = col("vertical_accuracy_m", "vertical_m")
        let speedMpsIdx = col("speed_mps")
        let speedKtIdx = col("speed", "speed_kt")
        let courseIdx = col("course_deg", "direction", "course", "heading")
        let callsignIdx = col("callsign", "flight")
        let eventKindIdx = col("event_kind")
        let eventTextIdx = col("event_text")
        let pressureIdx = col("pressure_hpa")
        let relAltIdx = col("relative_m")
        let qualityIdx = col("quality")
        let sourceIdx = col("source")
        let receivedIdx = col("received_utc")
        let speedAccuracyIdx = col("speed_accuracy_mps")
        let courseAccuracyIdx = col("course_accuracy_deg")
        let fixIdx = col("fix")
        let satellitesIdx = col("satellites")
        let hdopIdx = col("hdop")

        guard posIdx != nil || (latIdx != nil && lonIdx != nil) else { throw FlightLogError("invalid") }

        var points: [FlightLogPoint] = []
        var events: [FlightLogEvent] = []
        var pressure: [FlightLogPressure] = []
        var detectedFlight = ""
        var timed = false
        var lastSegmentKey = ""
        var segmentNumber = 0
        var needsSort = false
        var hasUntimed = false
        var breakBeforeNext = false
        while let fields = try rows.next() {
            func value(_ idx: Int?) -> String {
                guard let idx, idx < fields.count else { return "" }
                return fields[idx].trimmingCharacters(in: .whitespacesAndNewlines)
            }

            let rowType = typeIdx != nil ? value(typeIdx).lowercased() : "point"
            if rowType == "raw" { continue }

            // Parse timestamp (ISO-8601 or UNIX epoch seconds).
            let rawTime = value(timeIdx)
            let rawUnix = value(unixIdx)
            let parsedTime: Double? = {
                if let t = parseTime(rawTime) { return t }
                if let u = finite(Double(rawUnix)), validTime(u) { return u }
                if let u = finite(Double(rawTime)), validTime(u) { return u }
                return nil
            }()

            if rowType == "pressure" {
                if let t = parsedTime, let hPa = finite(Double(value(pressureIdx))), hPa > 0 {
                    guard pressure.count < FlightLogExchange.maximumPoints else { throw FlightLogError("size") }
                    pressure.append(FlightLogPressure(time: t, hPa: hPa, relativeM: finite(Double(value(relAltIdx)))))
                }
                continue
            }

            if rowType == "event" {
                if let t = parsedTime, validTime(t) {
                    guard events.count < 10_000 else { throw FlightLogError("size") }
                    let kind = value(eventKindIdx)
                    let text = eventTextIdx.flatMap { $0 < fields.count ? fields[$0] : nil } ?? ""
                    let lat = finite(Double(value(latIdx)))
                    let lon = finite(Double(value(lonIdx)))
                    let hasPos = lat != nil && lon != nil && validCoordinate(lat!, lon!)
                    events.append(FlightLogEvent(time: t, kind: kind.isEmpty ? "mark" : String(kind.prefix(32)),
                                                 text: String(text.prefix(256)),
                                                 lat: hasPos ? lat : nil, lon: hasPos ? lon : nil))
                }
                continue
            }

            var lat: Double?
            var lon: Double?
            if let posIdx {
                let parts = value(posIdx).split(separator: ",")
                if parts.count >= 2 {
                    lat = finite(Double(parts[0].trimmingCharacters(in: .whitespaces)))
                    lon = finite(Double(parts[1].trimmingCharacters(in: .whitespaces)))
                }
            } else {
                lat = finite(Double(value(latIdx)))
                lon = finite(Double(value(lonIdx)))
            }
            func accuracy(_ column: Int?) -> Double? {
                let raw = value(column)
                return raw.isEmpty ? nil : finite(Double(raw)) ?? -1
            }
            let hAcc = accuracy(hAccIdx)
            let qualityCode = value(qualityIdx).lowercased()
            guard let lat, let lon, validCoordinate(lat, lon), (0...100).contains(hAcc ?? 0),
                  value(fixIdx).lowercased() != "none", value(sourceIdx).lowercased() != "simulated",
                  ["", "good", "weak", "untimed"].contains(qualityCode),
                  qualityCode != "untimed" || parsedTime == nil,
                  (rawTime.isEmpty && rawUnix.isEmpty) || parsedTime != nil else {
                breakBeforeNext = true
                continue
            }
            guard points.count < FlightLogExchange.maximumPoints else { throw FlightLogError("size") }

            if detectedFlight.isEmpty {
                let cs = value(callsignIdx)
                if !cs.isEmpty { detectedFlight = String(cs.prefix(24)) }
            }

            let segKey = segIdx != nil ? value(segIdx) : "1"
            if breakBeforeNext || segKey != lastSegmentKey || points.last?.untimed != (parsedTime == nil) {
                breakBeforeNext = false
                segmentNumber += 1
                lastSegmentKey = segKey
            }

            let msl: Double? = {
                if let m = finite(Double(value(mslIdx))) { return m }
                if let ft = finite(Double(value(altFtIdx))) { return ft * 0.3048 }
                return nil
            }()
            let speedMps: Double? = {
                if let mps = finite(Double(value(speedMpsIdx))), (0...450).contains(mps) { return mps }
                if let kt = finite(Double(value(speedKtIdx))), kt >= 0 {
                    let mps = kt * (1852.0 / 3600.0)
                    return mps <= 450 ? mps : nil
                }
                return nil
            }()
            let course: Double? = {
                guard let c = finite(Double(value(courseIdx))), (0...360).contains(c) else { return nil }
                return c == 360 ? 0 : c
            }()
            let vAcc = accuracy(vAccIdx)
            let hae = finite(Double(value(haeIdx)))

            let isTimed = parsedTime != nil
            if let parsedTime {
                timed = true
                if let last = points.last, last.segment == segmentNumber, last.time > parsedTime {
                    needsSort = true
                }
            } else {
                hasUntimed = true
            }
            var quality = isTimed ? "good" : "untimed"
            if isTimed, qualityCode == "weak" { quality = "weak" }
            if isTimed, let hAcc, hAcc == 0 || hAcc > 30 { quality = "weak" }
            if isTimed, let vAcc, vAcc <= 0 || vAcc > 50 { quality = "weak" }

            let fix = value(fixIdx)
            var point = FlightLogPoint(
                time: parsedTime ?? 0, lat: lat, lon: lon, altitudeM: msl, ellipsoidM: hae,
                horizontalM: hAcc, verticalM: vAcc, speedMps: speedMps, course: course,
                speedAccuracy: accuracy(speedAccuracyIdx),
                courseAccuracy: accuracy(courseAccuracyIdx),
                source: "import", quality: quality, segment: segmentNumber,
                received: parseTime(value(receivedIdx)), fix: fix.isEmpty ? nil : String(fix.prefix(32)),
                satellites: Int(value(satellitesIdx)).flatMap { $0 >= 0 ? $0 : nil },
                hdop: finite(Double(value(hdopIdx))).flatMap { $0 >= 0 ? $0 : nil }
            )
            point.altitudeM = point.msl
            point.ellipsoidM = point.hae
            point.course = point.track
            point.speedMps = point.groundSpeed
            if (point.verticalM ?? 0) <= 0 { point.verticalM = nil }
            if point.speedMps == nil { point.speedAccuracy = nil }
            if point.course == nil { point.courseAccuracy = nil }
            points.append(point)
            // Estimate from accepted rows, not file size alone: a large CSV
            // can be mostly padding, rejected samples or auxiliary records.
            // Reserve once before growth starts copying large fix buffers.
            if points.count == 4096, let byteCount, byteCount > rows.consumedBytes {
                let bytes = min(byteCount, FlightLogExchange.maximumBytes)
                let estimate = Int(Double(bytes) * Double(points.count) / Double(rows.consumedBytes))
                let limit = FlightLogExchange.maximumPoints
                // Near the limit, a single underestimate would otherwise
                // double the large allocation past the supported point count.
                points.reserveCapacity(estimate > limit / 2 ? limit : estimate + estimate / 8)
            }
        }

        if timed && hasUntimed { points.removeAll(where: \.untimed) }
        guard !points.isEmpty else { throw FlightLogError("empty") }
        var summary = FlightLogSummary(started: 0)
        summary.flight = detectedFlight
        // Segment numbers already increase in acquisition order. Skip the
        // stable sort's scratch buffer unless a run actually went backwards.
        if needsSort {
            points.sort { a, b in a.segment == b.segment ? a.time < b.time : a.segment < b.segment }
        }
        var previous = 0
        var count = 0
        for index in points.indices {
            let orig = points[index].segment
            if orig != previous { count += 1 }
            if index > 0, timed, points[index].time < points[index - 1].time {
                summary.discontinuousTime = true
            }
            previous = orig
            points[index].segment = count
        }
        events.sort { $0.time < $1.time }
        pressure.sort { $0.time < $1.time }
        let start = points.lazy.map(\.time).min() ?? 0
        let end = points.lazy.map(\.time).max() ?? start
        summary.started = start
        summary.ended = end
        summary.duration = timed ? recordingDuration(from: start, to: end, events: events) : 0
        summary.untimed = !timed
        summary.count = points.count
        summary.segments = count
        return FlightLogRecord(summary: summary, points: points, events: events, pressure: pressure)
    }
}
