import Foundation
#if canImport(SQLite3)
import SQLite3
#else
import CSQLite
#endif

/// Each service lane owns a separate WAL connection. Keep the navigation DB
/// read-only; a log may be started even when the planner has no database.
final class FlightLogStore {
    private let directory: URL
    private var handle: OpaquePointer?
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()
    private var sidecarsProtected = false
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    init(directory: URL) throws {
        self.directory = directory
        let fm = FileManager.default
        try fm.createDirectory(at: directory, withIntermediateDirectories: true)
#if os(iOS)
        var root = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try root.setResourceValues(values)
        try fm.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: root.path)
#endif
        let file = directory.appendingPathComponent("log.sqlite")
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        guard sqlite3_open_v2(file.path, &handle, flags, nil) == SQLITE_OK else {
            throw FlightLogError("storage")
        }
        sqlite3_busy_timeout(handle, 2000)
        try execute("PRAGMA foreign_keys=ON")
        try execute("PRAGMA journal_mode=WAL")
        try execute("PRAGMA synchronous=FULL")
        try execute("""
            CREATE TABLE IF NOT EXISTS flights (
                id TEXT PRIMARY KEY, summary BLOB NOT NULL, base BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS samples (
                sequence INTEGER PRIMARY KEY, flight TEXT NOT NULL REFERENCES flights(id) ON DELETE CASCADE,
                packet BLOB NOT NULL
            );
            CREATE INDEX IF NOT EXISTS samplesByFlight ON samples(flight,sequence);
            """)
        protectSidecarFiles()
    }

    private func protectSidecarFiles() {
#if os(iOS)
        let fm = FileManager.default
        let file = directory.appendingPathComponent("log.sqlite")
        var allPresent = true
        for path in [file.path, file.path + "-wal", file.path + "-shm"] {
            if fm.fileExists(atPath: path) {
                do {
                    try fm.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: path)
                } catch {
                    allPresent = false
                }
            } else {
                allPresent = false
            }
        }
        sidecarsProtected = allPresent
#endif
    }

    deinit { sqlite3_close_v2(handle) }

    var bytes: Int64 {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.fileSizeKey])) ?? []
        return files.reduce(0) { total, file in
            total + Int64((try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
        }
    }

    private func execute(_ sql: String) throws {
        guard sqlite3_exec(handle, sql, nil, nil, nil) == SQLITE_OK else { throw FlightLogError("storage") }
    }

    private func transaction(_ body: () throws -> Void) throws {
        try execute("BEGIN IMMEDIATE")
        do {
            try body()
            try execute("COMMIT")
        } catch {
            try? execute("ROLLBACK")
            throw error
        }
    }

    private func statement(
        _ sql: String, id: String? = nil, values: [Data] = [],
        row: ((OpaquePointer) throws -> Void)? = nil
    ) throws {
        var prepared: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &prepared, nil) == SQLITE_OK, let prepared else {
            throw FlightLogError("storage")
        }
        defer { sqlite3_finalize(prepared) }
        if let id, sqlite3_bind_text(prepared, 1, id, -1, Self.transient) != SQLITE_OK {
            throw FlightLogError("storage")
        }
        for (index, value) in values.enumerated() {
            let result = value.withUnsafeBytes {
                sqlite3_bind_blob(prepared, Int32(index + 2), $0.baseAddress, Int32($0.count), Self.transient)
            }
            guard result == SQLITE_OK else { throw FlightLogError("storage") }
        }
        while true {
            switch sqlite3_step(prepared) {
            case SQLITE_ROW: try row?(prepared)
            case SQLITE_DONE: return
            default: throw FlightLogError("storage")
            }
        }
    }

    private func read<T: Decodable>(_ stmt: OpaquePointer, column: Int32 = 0) throws -> T {
        guard let data = sqlite3_column_blob(stmt, column) else { throw FlightLogError("storage") }
        return try decoder.decode(T.self, from: Data(bytes: data, count: Int(sqlite3_column_bytes(stmt, column))))
    }

    func list() throws -> [FlightLogSummary] {
        var summaries = [FlightLogSummary]()
        try statement("SELECT summary FROM flights") { row in
            summaries.append(try self.read(row))
        }
        return summaries.sorted { $0.started > $1.started }
    }

    func save(_ record: FlightLogRecord) throws {
        let summary = try encoder.encode(record.summary.compact)
        let base = try encoder.encode(record)
        try transaction {
            try statement("INSERT INTO flights(id,summary,base) VALUES(?1,?2,?3)",
                          id: record.summary.id, values: [summary, base])
        }
        if !sidecarsProtected { protectSidecarFiles() }
    }

    // Encode large imports in bounded packets before taking the main WAL
    // write lock. The temporary table is private to this connection and is
    // dropped on failure, including a failure during the final atomic copy.
    func saveImport(_ record: FlightLogRecord) throws {
        guard max(record.points.count, record.pressure.count, record.raw.count) > 4096 else { return try save(record) }
        _ = try stageImports(skipExisting: false) { add in try add(record) }
    }

    func importArchive(_ url: URL) throws -> FlightLogImportReport {
        try stageImports(skipExisting: true) { add in try FlightLogArchive.read(url, accept: add) }
    }

    private struct Fingerprint: Hashable {
        let start: Double
        let count: Int
        let meters: Double

        init(_ summary: FlightLogSummary) {
            start = summary.started.rounded()
            count = summary.count
            meters = summary.distanceM.rounded()
        }
    }

    // All payloads are validated and staged privately before the short WAL
    // transaction. A truncated entry must never leave earlier flights imported.
    private func stageImports(skipExisting: Bool, readRecords: ((FlightLogRecord) throws -> Void) throws -> Void) throws -> FlightLogImportReport {
        let existing = skipExisting ? try list() : []
        var ids = Set(existing.map { $0.id.uppercased() })
        var fingerprints = Set(existing.map(Fingerprint.init))
        var result = FlightLogImportReport()
        try execute("CREATE TEMP TABLE importedFlights(id TEXT PRIMARY KEY, summary BLOB, base BLOB)")
        defer { try? execute("DROP TABLE temp.importedFlights") }
        try execute("CREATE TEMP TABLE importedPackets(flight TEXT, packet BLOB)")
        defer { try? execute("DROP TABLE temp.importedPackets") }
        try readRecords { record in
            let id = record.summary.id
            guard ids.insert(id.uppercased()).inserted else { result.skipped += 1; return }
            if !fingerprints.insert(Fingerprint(record.summary)).inserted { result.similar += 1 }
            let summary = try encoder.encode(record.summary.compact)
            let base = try encoder.encode(FlightLogRecord(summary: record.summary, events: record.events))
            try statement("INSERT INTO temp.importedFlights VALUES(?1,?2,?3)", id: id, values: [summary, base])
            let count = max(record.points.count, record.pressure.count, record.raw.count)
            for start in stride(from: 0, to: count, by: 4096) {
                func part<T>(_ items: [T]) -> [T] { Array(items.dropFirst(start).prefix(4096)) }
                let batch = FlightLogBatch(points: part(record.points), pressure: part(record.pressure),
                                           imported: true, importedRaw: start < record.raw.count ? part(record.raw) : nil)
                try statement("INSERT INTO temp.importedPackets VALUES(?1,?2)", id: id, values: [encoder.encode(batch)])
            }
            result.imported += 1
        }
        if result.imported > 0 {
            try transaction {
                try execute("INSERT INTO flights(id,summary,base) SELECT id,summary,base FROM temp.importedFlights")
                try execute("INSERT INTO samples(flight,packet) SELECT flight,packet FROM temp.importedPackets ORDER BY rowid")
            }
            if !sidecarsProtected { protectSidecarFiles() }
        }
        return result
    }

    func summary(id: String) throws -> FlightLogSummary {
        var result: FlightLogSummary?
        try statement("SELECT summary FROM flights WHERE id=?1", id: id) { row in
            result = try self.read(row)
        }
        guard let result else { throw FlightLogError("missing") }
        return result
    }

    func edit(_ summary: FlightLogSummary, events: [FlightLogEvent]?, expected: String) throws {
        try transaction {
            try checkRevision(id: summary.id, expected: expected)
            if let events {
                let packet = try encoder.encode(FlightLogBatch(replacementEvents: events))
                try statement("INSERT INTO samples(flight,packet) VALUES(?1,?2)", id: summary.id, values: [packet])
            }
            try update(summary)
        }
    }

    private func checkRevision(id: String, expected: String) throws {
        let current = try summary(id: id)
        guard current.state == "finished", (current.revision ?? id) == expected else {
            throw FlightLogError("stale")
        }
    }

    /// Atomically append only the new measurements and their corresponding
    /// totals. A failed commit never leaves a half-updated record.
    func checkpoint(_ summary: FlightLogSummary, batch: FlightLogBatch) throws {
        let packet = try encoder.encode(batch)
        try transaction {
            try statement("INSERT INTO samples(flight,packet) VALUES(?1,?2)", id: summary.id, values: [packet])
            try update(summary)
        }
        if !sidecarsProtected { protectSidecarFiles() }
    }

    private func update(_ summary: FlightLogSummary) throws {
        let updated = try encoder.encode(summary.compact)
        try statement("UPDATE flights SET summary=?2 WHERE id=?1", id: summary.id, values: [updated])
        guard sqlite3_changes(handle) == 1 else { throw FlightLogError("missing") }
    }

    func load(id: String) throws -> FlightLogRecord {
        try execute("BEGIN")
        defer { try? execute("ROLLBACK") }
        return try readSnapshot(id: id)
    }

    // Decode only the inputs to the position filter in this read lane.
    // In particular, never materialize importedRaw for an archive overview.
    private struct GeometryPacket: Decodable {
        let points: [FlightLogPoint]
        let imported: Bool?
        let boundary: Bool
        let breaks: [Int]?
        let rejectedTimes: [Double]?
    }

    func footprint(id: String) throws -> [[FlightLogCoordinate]] {
        try execute("BEGIN")
        defer { try? execute("ROLLBACK") }
        var builder = FlightLogAnalysis.FootprintBuilder()
        let record = try readSnapshot(id: id) { points, base in
            if builder.boundaries == nil { builder.boundaries = FlightLogAnalysis.Boundaries(base) }
            builder.append(points)
        }
        // Live journals must finish late-fix replay before reducing geometry.
        if !record.points.isEmpty {
            builder.boundaries = FlightLogAnalysis.Boundaries(record)
            builder.append(record.points)
        }
        return builder.finish()
    }

    private func readSnapshot(
        id: String, importedGeometry: (([FlightLogPoint], FlightLogRecord) -> Void)? = nil
    ) throws -> FlightLogRecord {
        var seed: FlightLogRecord?
        var current: FlightLogSummary?
        try statement("SELECT base,summary FROM flights WHERE id=?1", id: id) { row in
            seed = try self.read(row)
            current = try self.read(row, column: 1)
        }
        guard var record = seed, var current else { throw FlightLogError("missing") }
        seed = nil
        current.plan = record.summary.plan
        // Packetized imports and journals have an empty base. The persisted
        // count is a capacity hint only; still replay every packet in order.
        if importedGeometry == nil, record.points.isEmpty,
           (1...FlightLogExchange.maximumPoints).contains(current.count) {
            record.points.reserveCapacity(current.count)
        }
        var analysis = FlightLogAnalysis()
        try statement("SELECT packet FROM samples WHERE flight=?1 ORDER BY sequence", id: id) { row in
            let packet: FlightLogBatch
            if let importedGeometry {
                let geometry: GeometryPacket = try self.read(row)
                if geometry.imported == true {
                    importedGeometry(geometry.points, record)
                    return
                }
                packet = FlightLogBatch(points: geometry.points, boundary: geometry.boundary,
                                        breaks: geometry.breaks, rejectedTimes: geometry.rejectedTimes)
            } else {
                packet = try self.read(row)
            }
            if packet.imported == true {
                record.points.append(contentsOf: packet.points)
                if let raw = packet.importedRaw { record.raw.append(contentsOf: raw) }
            } else if !packet.points.isEmpty || packet.rejectedTimes != nil {
                analysis.append(packet, to: &record)
            }
            guard importedGeometry == nil else { return }
            record.pressure.append(contentsOf: packet.pressure)
            record.events.append(contentsOf: packet.events)
            if let replacement = packet.replacementEvents { record.events = replacement }
            // Legacy annotations contain the original position. An ambiguous
            // packet cannot safely change either mark; retain both originals.
            if let mark = packet.annotation,
               let index = record.events.markIndex(id: mark.markId, time: mark.time, position: mark) {
                record.events[index].text = mark.text
            }
        }
        record.summary = current
        return record
    }

    func delete(_ selection: [FlightLogSelection]) throws {
        try transaction {
            for item in selection {
                try checkRevision(id: item.id, expected: item.revision)
                try statement("DELETE FROM flights WHERE id=?1", id: item.id)
            }
        }
    }

    func delete(id: String, expected: String? = nil) throws {
        try transaction {
            if let expected { try checkRevision(id: id, expected: expected) }
            try statement("DELETE FROM flights WHERE id=?1", id: id)
        }
    }
}
