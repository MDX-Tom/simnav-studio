import Foundation

/// Export names are for people; only their enclosing directory is random.
/// AirDrop and mail can still be reading a file after UIKit reports completion.
enum FlightLogExports {
    static var root: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("SimNavFlightExports", isDirectory: true)
    }

    static func stage(name: String, write: (URL) throws -> Void) throws -> FlightLogReply {
        let directory = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        guard !name.isEmpty, !name.contains("/"), !name.contains("\\"), name != "..", name != "." else {
            throw FlightLogError("invalid")
        }
        let url = directory.appendingPathComponent(name)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        do {
            try write(url)
            return FlightLogReply(file: url)
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw error
        }
    }

    static func remove(_ url: URL) {
        let parent = url.deletingLastPathComponent().standardizedFileURL
        let resolvedParent = parent.resolvingSymlinksInPath()
        let resolvedRoot = root.resolvingSymlinksInPath().standardizedFileURL
        guard resolvedParent.deletingLastPathComponent().path == resolvedRoot.path,
              resolvedParent.lastPathComponent == parent.lastPathComponent,
              UUID(uuidString: parent.lastPathComponent) != nil else { return }
        try? FileManager.default.removeItem(at: resolvedParent)
    }

    static func sweep(in directory: URL = root, now: Date = Date()) {
        let keys: Set<URLResourceKey> = [.contentModificationDateKey, .isSymbolicLinkKey]
        let items = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(keys))
        for url in items ?? [] {
            guard let values = try? url.resourceValues(forKeys: keys), values.isSymbolicLink != true,
                  let date = values.contentModificationDate, now.timeIntervalSince(date) > 24 * 3600 else { continue }
            try? FileManager.default.removeItem(at: url)
        }
    }
}

struct FlightLogSelection: Codable {
    let id: String
    let revision: String
}

struct FlightLogImportReport: Codable {
    var imported = 0
    var skipped = 0
    var similar = 0
}

/// Version 1 is an ordinary ZIP (STORE). No platform-specific codec or
/// extraction directory. Read exactly the manifest's entries in order,
/// validating lengths, CRCs and the central directory before committing.
enum FlightLogArchive {
    private struct Manifest: Codable {
        let version: Int
        let flights: [String]
    }

    private struct Header: Codable {
        let summary: FlightLogSummary
        let events: [FlightLogEvent]
        let chunks: Int
    }

    private struct Chunk: Codable {
        let points: [FlightLogPoint]
        let pressure: [FlightLogPressure]
        let raw: [FlightLogPoint]
    }

    private static let chunkSize = 4096
    private static let entryLimit = 24 * 1024 * 1024
    static let summaryDistanceRange = 0.0...1e10
    // Use the supported timestamp span, not the recorded seconds after
    // pauses: older journals can report gap and capture clocks separately.
    static let summaryElapsedRange = 0.0...315_537_897_600.0

    static func write(_ selection: [FlightLogSelection], to url: URL,
                      load: (FlightLogSelection) throws -> FlightLogRecord) throws {
        guard !selection.isEmpty, selection.count <= 10_000 else { throw FlightLogError("size") }
        guard Set(selection.map { $0.id.uppercased() }).count == selection.count else { throw FlightLogError("invalid") }
        try Data().write(to: url, options: .withoutOverwriting)
        let file = try FileHandle(forWritingTo: url)
        defer { try? file.close() }
        var directory = Directory()
        let encoder = JSONEncoder()
        func add(_ name: String, _ object: some Encodable) throws {
            let data = try encoder.encode(object)
            let header = try directory.entry(name: name, data: data)
            try file.write(contentsOf: header)
            try file.write(contentsOf: data)
        }
        try add("manifest.json", Manifest(version: 1, flights: selection.map(\.id)))
        for item in selection {
            let record = try load(item)
            let count = max(record.points.count, record.pressure.count, record.raw.count)
            let chunks = (count + chunkSize - 1) / chunkSize
            let header = Header(summary: record.summary, events: record.events, chunks: chunks)
            try validate(header, id: item.id)
            try validate(record)
            try add(item.id + "/record.json", header)
            for i in 0..<chunks {
                func part<T>(_ items: [T]) -> [T] {
                    Array(items.dropFirst(i * chunkSize).prefix(chunkSize))
                }
                try add(item.id + "/\(i).json", Chunk(points: part(record.points),
                                                     pressure: part(record.pressure), raw: part(record.raw)))
            }
        }
        try file.write(contentsOf: directory.footer())
        try file.synchronize()
    }

    private static func validate(_ header: Header, id: String) throws {
        let summary = header.summary
        guard UUID(uuidString: id) != nil, summary.id == id, summary.state == "finished",
              summary.name.count <= 120, summary.flight.count <= 24,
              summary.departure.count <= 8, summary.arrival.count <= 8, summary.notes.count <= 2000,
              summary.plan.count <= 10_000, summary.plan.allSatisfy({ valid($0.lat, $0.lon) }),
              summary.revision.map({ UUID(uuidString: $0) != nil }) ?? true,
              summaryElapsedRange.contains(summary.duration), summaryDistanceRange.contains(summary.distanceM),
              summaryElapsedRange.contains(summary.covered), summaryElapsedRange.contains(summary.altitudeCovered),
              summaryElapsedRange.contains(summary.longestGap),
              summary.maxAltitudeM.map({ (-1_000...200_000).contains($0) }) ?? true,
              summary.maxSpeedMps.map({ (0...2_000).contains($0) }) ?? true,
              validTime(summary.started),
              summary.ended.map(validTime) ?? true,
              (0...FlightLogExchange.maximumPoints).contains(summary.count),
              (0...summary.count).contains(summary.segments), header.events.count <= 10_000,
              header.chunks >= 0, header.chunks <= (FlightLogExchange.maximumPoints + chunkSize - 1) / chunkSize
        else { throw FlightLogError("invalid") }
        var markIDs = Set<UUID>()
        for event in header.events {
            if let id = event.markId {
                guard event.kind == "mark", markIDs.insert(id).inserted else { throw FlightLogError("invalid") }
            }
            guard validTime(event.time), event.kind.utf8.count <= 64,
                  event.text.utf8.count <= 16_384, event.positionTime.map(validTime) ?? true,
                  (event.lat == nil && event.lon == nil) || valid(event.lat ?? .nan, event.lon ?? .nan)
            else { throw FlightLogError("invalid") }
        }
    }

    // Validate both directions with the same rules. Rejected raw observations
    // remain raw; they must never become a drawable or exportable fix.
    private static func validate(_ record: FlightLogRecord) throws {
        let summary = record.summary
        guard record.points.count == summary.count,
              record.pressure.count <= FlightLogExchange.maximumPoints,
              record.raw.count <= FlightLogExchange.maximumPoints,
              record.events.allSatisfy({ $0.sampleIndex.map(record.points.indices.contains) ?? true }),
              record.pressure.allSatisfy({ validTime($0.time) && $0.hPa > 0 }),
              record.raw.allSatisfy({ validTime($0.time) && ($0.source != "simulated" || $0.segment == 0) })
        else { throw FlightLogError("invalid") }
        var segment = 0
        var lastTime = -Double.infinity
        for point in record.points {
            guard point.usableForExchange, point.segment >= segment, point.segment <= segment + 1,
                  point.source.utf8.count <= 128, point.fix?.utf8.count ?? 0 <= 128,
                  point.time >= lastTime || (summary.discontinuousTime == true && point.segment != segment)
            else { throw FlightLogError("invalid") }
            segment = point.segment
            lastTime = point.time
        }
        guard segment == summary.segments else { throw FlightLogError("invalid") }
    }

    private static func valid(_ lat: Double, _ lon: Double) -> Bool {
        (-90...90).contains(lat) && (-180...180).contains(lon)
    }

    private static func validTime(_ value: Double) -> Bool {
        (-62_135_596_800..<253_402_300_800).contains(value)
    }

    static func read(_ url: URL, accept: (FlightLogRecord) throws -> Void) throws {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let size = try file.seekToEnd()
        guard size <= UInt64(FlightLogExchange.maximumBytes) else { throw FlightLogError("size") }
        try file.seek(toOffset: 0)
        var directory = Directory()
        let decoder = JSONDecoder()
        func read(_ count: Int) throws -> Data {
            guard let data = try file.read(upToCount: count), data.count == count else {
                throw FlightLogError("invalid")
            }
            return data
        }
        func entry<T: Decodable>(_ name: String) throws -> T {
            let header = try read(30 + name.utf8.count)
            let length = header[18..<22].reversed().reduce(0) { $0 * 256 + Int($1) }
            guard (1...entryLimit).contains(length) else { throw FlightLogError("size") }
            let data = try read(length)
            guard header == (try directory.entry(name: name, data: data)),
                  let object = try? decoder.decode(T.self, from: data) else { throw FlightLogError("invalid") }
            return object
        }
        let manifest: Manifest = try entry("manifest.json")
        guard manifest.version == 1, (1...10_000).contains(manifest.flights.count),
              Set(manifest.flights.map { $0.uppercased() }).count == manifest.flights.count
        else { throw FlightLogError("invalid") }
        for id in manifest.flights {
            guard UUID(uuidString: id) != nil else { throw FlightLogError("invalid") }
            let header: Header = try entry(id + "/record.json")
            try validate(header, id: id)
            var record = FlightLogRecord(summary: header.summary, events: header.events)
            for i in 0..<header.chunks {
                let chunk: Chunk = try entry(id + "/\(i).json")
                guard max(chunk.points.count, chunk.pressure.count, chunk.raw.count) <= chunkSize,
                      record.points.count + chunk.points.count <= header.summary.count
                else { throw FlightLogError("invalid") }
                record.points.append(contentsOf: chunk.points)
                record.pressure.append(contentsOf: chunk.pressure)
                record.raw.append(contentsOf: chunk.raw)
            }
            try validate(record)
            try accept(record)
        }
        let footer = directory.footer()
        guard try read(footer.count) == footer, try file.offset() == size else { throw FlightLogError("invalid") }
    }

    // ZIP32 needs only little-endian integers, a per-file CRC and offsets.
    // Regenerating these bytes while reading rejects alternate file names,
    // compression, data descriptors, overlapping offsets and trailing data.
    private struct Directory {
        var offset = 0
        var count: UInt16 = 0
        var bytes = Data()

        mutating func entry(name: String, data: Data) throws -> Data {
            let path = Data(name.utf8)
            let next = offset + 30 + path.count + data.count
            guard count < UInt16.max - 1, data.count <= entryLimit, path.count <= 256,
                  next + bytes.count + 46 + path.count + 22 <= FlightLogExchange.maximumBytes
            else { throw FlightLogError("size") }
            var common = Data()
            common.le16(20) // ZIP 2.0
            common.le16(0)
            common.le16(0) // STORE
            common.le16(0)
            common.le16(33) // 1980-01-01
            common.le32(crc32(data))
            common.le32(UInt32(data.count))
            common.le32(UInt32(data.count))
            common.le16(UInt16(path.count))
            common.le16(0)
            bytes.le32(0x02014b50)
            bytes.le16(20)
            bytes.append(common)
            bytes.le16(0)
            bytes.le16(0)
            bytes.le16(0)
            bytes.le32(0)
            bytes.le32(UInt32(offset))
            bytes.append(path)
            offset = next
            count += 1
            var local = Data()
            local.le32(0x04034b50)
            local.append(common)
            local.append(path)
            return local
        }

        func footer() -> Data {
            var result = bytes
            result.le32(0x06054b50)
            result.le16(0)
            result.le16(0)
            result.le16(count)
            result.le16(count)
            result.le32(UInt32(bytes.count))
            result.le32(UInt32(offset))
            result.le16(0)
            return result
        }
    }

    private static let crcTable: [UInt32] = (0..<256).map { index in
        var value = UInt32(index)
        for _ in 0..<8 { value = (value >> 1) ^ (value & 1 == 0 ? 0 : 0xedb88320) }
        return value
    }

    private static func crc32(_ data: Data) -> UInt32 {
        var crc = UInt32.max
        data.withUnsafeBytes { bytes in
            for byte in bytes.bindMemory(to: UInt8.self) {
                crc = crcTable[Int((crc ^ UInt32(byte)) & 255)] ^ (crc >> 8)
            }
        }
        return ~crc
    }
}

private extension Data {
    mutating func le16(_ value: UInt16) {
        append(UInt8(truncatingIfNeeded: value))
        append(UInt8(value >> 8))
    }

    mutating func le32(_ value: UInt32) {
        le16(UInt16(truncatingIfNeeded: value))
        le16(UInt16(value >> 16))
    }
}
