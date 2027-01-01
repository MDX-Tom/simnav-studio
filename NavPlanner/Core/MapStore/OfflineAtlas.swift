import Foundation
#if canImport(Compression)
import Compression
#endif
#if canImport(SQLite3)
import SQLite3
#else
import CSQLite
#endif

/// A pack is a selection of cells in a durable local store. Neither activation
/// nor clearing the HTTP cache changes the membership of another selection.
struct OfflinePack: Codable {
    let id: String
    let name: String
    let created: Double
    let bounds: OfflineExtent
    let minZoom: Int
    let vectorZoom: Int
    let terrainZoom: Int?
    let corridorNM: Int?
    let total: Int
    let terrainCount: Int
    var vectorEdition: String?
    var initialBudget: OfflineBudget?

    init(name: String, coverage: OfflineCoverage) {
        id = "atlas-" + UUID().uuidString.lowercased()
        self.name = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80))
        created = Date().timeIntervalSince1970
        bounds = coverage.bounds
        minZoom = coverage.minZoom
        vectorZoom = coverage.vectorZoom
        terrainZoom = coverage.terrainZoom
        corridorNM = coverage.corridorNM
        total = coverage.cells.count
        terrainCount = coverage.cells.filter(\.terrain).count
        vectorEdition = nil
    }
}

struct OfflinePackEntry {
    let pack: OfflinePack
    let ready: Bool
    let saved: Int
    let bytes: Int64

    var payload: [String: Any] {
        var item: [String: Any] = [
            "id": pack.id, "name": pack.name, "created": pack.created, "ready": ready,
            "total": pack.total, "saved": saved, "size_bytes": bytes,
            "source_max_zoom": pack.vectorZoom, "dem_tiles": pack.terrainCount,
            "vector_tiles": pack.total - pack.terrainCount, "bounds": pack.bounds.payload
        ]
        item["dem_zoom"] = pack.terrainZoom
        item["corridor_nm"] = pack.corridorNM
        item["vector_edition"] = pack.vectorEdition
        return item
    }
}

/// Keep the original local estimate reviewable even after relaunch.
struct OfflineBudget: Codable {
    let edition: String?
    let vector: Int
    let terrain: Int
    let reused: Int

    var payload: [String: Any] {
        var result: [String: Any] = [
            "vector_bytes": vector, "dem_bytes": terrain,
            "estimated_bytes": vector + terrain, "reused": reused
        ]
        result["vector_edition"] = edition
        return result
    }

    func exceeds(_ previous: OfflineBudget) -> Bool {
        vector > previous.vector || terrain > previous.terrain || reused < previous.reused
    }
}

struct OfflineQuote {
    static let vectorBytesLimit = 50_000_000
    static let vectorTileLimit = 3_000
    static let terrainBytesLimit = 250_000_000
    static let terrainTileLimit = 3_000
    static let reserve = 32 * 1_024 * 1_024

    let pack: OfflinePack
    let missing: [OfflineCell]
    let vectorBytes: Int
    let terrainBytes: Int
    let storageBytes: Int
    let blocked: OfflineAtlasError?
    let freeBytes: Int64?
    let reusedBytes: Int64

    var budget: OfflineBudget {
        OfflineBudget(edition: pack.vectorEdition, vector: vectorBytes, terrain: terrainBytes,
                      reused: pack.total - missing.count)
    }

    init(pack: OfflinePack, missing: [OfflineCell], samples: [Int: Int], freeBytes: Int64?, reusedBytes: Int64 = 0) {
        self.freeBytes = freeBytes
        self.reusedBytes = reusedBytes
        self.pack = pack
        self.missing = missing
        var vector = 0, terrain = 0, demCount = 0
        for cell in missing {
            // A compressed network average is not an on-disk guarantee. Use
            // decoded bytes, observed per-zoom means and conservative priors.
            if cell.terrain {
                demCount += 1
                terrain += samples[100 + cell.z] ?? 80_000
            } else {
                let overview = [85_000, 225_000, 1_100_000, 740_000, 420_000, 350_000, 225_000]
                let fallback = cell.z < overview.count ? overview[cell.z] : cell.z <= 9 ? 135_000 : 70_000
                vector += samples[cell.z] ?? fallback
            }
        }
        vectorBytes = vector
        terrainBytes = terrain
        storageBytes = vector + terrain + missing.count * 4096 + pack.total * 128
        if missing.count - demCount > Self.vectorTileLimit || demCount > Self.terrainTileLimit {
            blocked = .tileLimit
        } else if vector > Self.vectorBytesLimit {
            blocked = .vectorLimit
        } else if terrain > Self.terrainBytesLimit {
            blocked = .terrainLimit
        } else if let freeBytes, freeBytes < Int64(storageBytes + Self.reserve) {
            blocked = .lowSpace
        } else {
            blocked = nil
        }
    }

    var payload: [String: Any] {
        let terrain = missing.filter(\.terrain).count
        var result: [String: Any] = [
            "total": pack.total, "missing": missing.count,
            "vector_tiles": pack.total - pack.terrainCount, "dem_tiles": pack.terrainCount,
            "new_vector_tiles": missing.count - terrain, "new_dem_tiles": terrain,
            "reused_bytes": reusedBytes, "storage_bytes": storageBytes, "reserve_bytes": Self.reserve,
            "allowed": blocked == nil, "bounds": pack.bounds.payload,
            "source_max_zoom": pack.vectorZoom
        ]
        result.merge(budget.payload) { _, value in value }
        result["previous_quote"] = pack.initialBudget?.payload
        result["free_bytes"] = freeBytes
        result["dem_zoom"] = pack.terrainZoom
        result["reason"] = blocked?.rawValue
        return result
    }
}

/// Confined to MapStore's serial queue. No network or wait happens in a
/// transaction; ready packs are visible only after every cell is committed.
final class OfflineAtlas {
    private let db: OpaquePointer
    private let directory: URL
    private static let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    init(directory: URL) throws {
        self.directory = directory
        var handle: OpaquePointer?
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            #if os(iOS)
            var path = directory
            var flags = URLResourceValues()
            flags.isExcludedFromBackup = true
            try path.setResourceValues(flags)
            #endif
        } catch { throw OfflineAtlasError.storage }
        let path = directory.appendingPathComponent("atlas.sqlite").path
        guard sqlite3_open_v2(path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil) == SQLITE_OK,
              let handle else {
            sqlite3_close(handle)
            throw OfflineAtlasError.storage
        }
        db = handle
        sqlite3_busy_timeout(db, 1500)
        try execute("""
            PRAGMA auto_vacuum=FULL;
            PRAGMA journal_mode=WAL;
            PRAGMA synchronous=NORMAL;
            PRAGMA foreign_keys=ON;
            PRAGMA journal_size_limit=4194304;
            """)
        try transaction {
            try execute("""
                CREATE TABLE IF NOT EXISTS packs(
                    id TEXT PRIMARY KEY, info BLOB NOT NULL, ready INTEGER NOT NULL DEFAULT 0, vector_edition TEXT
                );
                CREATE TABLE IF NOT EXISTS members(
                    pack TEXT NOT NULL REFERENCES packs(id) ON DELETE CASCADE,
                    cell INTEGER NOT NULL, edition TEXT NOT NULL DEFAULT '', PRIMARY KEY(pack,cell)
                ) WITHOUT ROWID;
                """)
            try ensureColumn("vector_edition", in: "packs", definition: "TEXT")
            try migrateTileEditions()
            try ensureColumn("ready_count", in: "packs", definition: "INTEGER")
            try ensureColumn("ready_bytes", in: "packs", definition: "INTEGER")
            // A ready selection is immutable. Migrate old catalogues once in
            // the same transaction, not on each status or tile request.
            try execute("""
                UPDATE packs SET (ready_count,ready_bytes)=(
                    SELECT COUNT(t.cell),COALESCE(SUM(length(t.data)),0)
                    FROM members m JOIN tiles t ON t.cell=m.cell AND t.edition=m.edition
                    WHERE m.pack=packs.id
                ) WHERE ready=1 AND ready_bytes IS NULL;
                """)
            try execute("""
                CREATE INDEX IF NOT EXISTS members_by_tile ON members(cell,edition);
                CREATE INDEX IF NOT EXISTS tile_samples ON tiles(layer_zoom,source_bytes);
                """)
        }
    }

    deinit { sqlite3_close_v2(db) }

    var freeBytes: Int64? {
        let attributes = try? FileManager.default.attributesOfFileSystem(forPath: directory.path)
        return (attributes?[.systemFreeSize] as? NSNumber)?.int64Value
    }

    var fileBytes: Int64 {
        ["atlas.sqlite", "atlas.sqlite-wal", "atlas.sqlite-shm"].reduce(0) { total, name in
            total + Int64((try? directory.appendingPathComponent(name).resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
        }
    }

    private func execute(_ sql: String) throws {
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw OfflineAtlasError.storage }
    }

    private func tableExists(_ name: String) throws -> Bool {
        try query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?") { statement in
            guard sqlite3_bind_text(statement, 1, name, -1, Self.transient) == SQLITE_OK else {
                throw OfflineAtlasError.storage
            }
            return try step(statement)
        }
    }

    private func ensureColumn(_ name: String, in table: String, definition: String) throws {
        try query("PRAGMA table_info(\(table))") { statement in
            while try step(statement) {
                guard let text = sqlite3_column_text(statement, 1) else { continue }
                if String(cString: text) == name { return }
            }
            try execute("ALTER TABLE \(table) ADD COLUMN \(name) \(definition)")
        }
    }

    private func migrateTileEditions() throws {
        let version = try query("PRAGMA user_version") { statement -> Int in
            guard try step(statement) else { throw OfflineAtlasError.storage }
            return Int(sqlite3_column_int(statement, 0))
        }
        guard version <= 3 else { throw OfflineAtlasError.storage }
        if version < 2 {
            // Recover an older, interrupted migration if its staging table
            // holds the only remaining copy. All DDL now commits together.
            let hasTiles = try tableExists("tiles")
            if !hasTiles, try tableExists("tiles_v2") {
                try execute("ALTER TABLE tiles_v2 RENAME TO tiles")
            } else {
                try execute("""
                    DROP TABLE IF EXISTS tiles_v2;
                    CREATE TABLE tiles_v2(
                        cell INTEGER NOT NULL, edition TEXT NOT NULL, layer_zoom INTEGER NOT NULL,
                        source_bytes INTEGER NOT NULL, deflated INTEGER NOT NULL, data BLOB NOT NULL,
                        PRIMARY KEY(cell,edition)
                    ) WITHOUT ROWID;
                    """)
                if hasTiles {
                    try execute("""
                        INSERT INTO tiles_v2(cell,edition,layer_zoom,source_bytes,deflated,data)
                        SELECT cell,edition,layer_zoom,source_bytes,deflated,data FROM tiles;
                        DROP TABLE tiles;
                        """)
                }
                try execute("ALTER TABLE tiles_v2 RENAME TO tiles")
            }
            try execute("""
                UPDATE packs SET vector_edition=(
                    SELECT CASE WHEN COUNT(DISTINCT t.edition)=1 THEN MIN(t.edition) ELSE NULL END
                    FROM members m JOIN tiles t ON t.cell=m.cell
                    WHERE m.pack=packs.id AND (m.cell & 1099511627776)=0
                ) WHERE vector_edition IS NULL;
                """)
        }
        guard version < 3 else { return }
        try ensureColumn("edition", in: "members", definition: "TEXT")
        // Preserve the actual per-cell edition for mixed, legacy selections.
        try execute("""
            DROP TABLE IF EXISTS members_v3;
            CREATE TABLE members_v3(
                pack TEXT NOT NULL REFERENCES packs(id) ON DELETE CASCADE,
                cell INTEGER NOT NULL, edition TEXT NOT NULL, PRIMARY KEY(pack,cell)
            ) WITHOUT ROWID;
            UPDATE packs SET vector_edition=NULL WHERE vector_edition='legacy-mixed';
            INSERT INTO members_v3(pack,cell,edition)
            SELECT m.pack,m.cell,CASE WHEN (m.cell & 1099511627776)!=0 THEN 'terrarium'
                ELSE COALESCE(NULLIF(m.edition,''),p.vector_edition,
                    (SELECT t.edition FROM tiles t WHERE t.cell=m.cell LIMIT 1),'pending') END
            FROM members m JOIN packs p ON p.id=m.pack;
            DROP TABLE members;
            ALTER TABLE members_v3 RENAME TO members;
            PRAGMA user_version=3;
            """)
    }

    private func transaction(_ work: () throws -> Void) throws {
        try execute("BEGIN IMMEDIATE")
        do {
            try work()
            try execute("COMMIT")
        } catch {
            try? execute("ROLLBACK")
            throw error
        }
    }

    private func query<T>(_ sql: String, id: String? = nil, _ body: (OpaquePointer) throws -> T) throws -> T {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK, let statement
        else { throw OfflineAtlasError.storage }
        defer { sqlite3_finalize(statement) }
        if let id {
            guard sqlite3_bind_text(statement, 1, id, -1, Self.transient) == SQLITE_OK else { throw OfflineAtlasError.storage }
        }
        return try body(statement)
    }

    private func bind(_ data: Data, to statement: OpaquePointer, at column: Int32) throws {
        let code = data.withUnsafeBytes {
            sqlite3_bind_blob(statement, column, $0.baseAddress, Int32($0.count), Self.transient)
        }
        guard code == SQLITE_OK else { throw OfflineAtlasError.storage }
    }

    private func step(_ statement: OpaquePointer) throws -> Bool {
        switch sqlite3_step(statement) {
        case SQLITE_DONE: return false
        case SQLITE_ROW: return true
        default: throw OfflineAtlasError.storage
        }
    }

    private func blob(_ statement: OpaquePointer, _ column: Int32) throws -> Data {
        let count = Int(sqlite3_column_bytes(statement, column))
        guard (1...16_777_216).contains(count), let pointer = sqlite3_column_blob(statement, column)
        else { throw OfflineAtlasError.storage }
        return Data(bytes: pointer, count: count)
    }

    private func memberStats(id: String, total: Int) throws -> (saved: Int, bytes: Int64) {
        try query("""
            SELECT COUNT(t.cell),COALESCE(SUM(length(t.data)),0)
            FROM members m LEFT JOIN tiles t ON t.cell=m.cell AND t.edition=m.edition
            WHERE m.pack=?
            """, id: id) { statement in
            guard try step(statement) else { throw OfflineAtlasError.storage }
            let saved = Int(sqlite3_column_int64(statement, 0))
            guard (0...total).contains(saved) else { throw OfflineAtlasError.storage }
            return (saved, sqlite3_column_int64(statement, 1))
        }
    }

    func entries() throws -> [OfflinePackEntry] {
        try query("SELECT id,info,ready,vector_edition,ready_count,ready_bytes FROM packs ORDER BY rowid DESC") { statement in
            var items: [OfflinePackEntry] = []
            while try step(statement) {
                let id = String(cString: sqlite3_column_text(statement, 0))
                var pack = try JSONDecoder().decode(OfflinePack.self, from: blob(statement, 1))
                pack.vectorEdition = sqlite3_column_type(statement, 3) == SQLITE_NULL
                    ? nil : String(cString: sqlite3_column_text(statement, 3))
                guard pack.id == id, pack.total > 0 else { throw OfflineAtlasError.storage }
                let ready = sqlite3_column_int(statement, 2) != 0 && sqlite3_column_int64(statement, 4) == pack.total
                let stats = ready ? (saved: pack.total, bytes: sqlite3_column_int64(statement, 5))
                    : try memberStats(id: id, total: pack.total)
                items.append(OfflinePackEntry(pack: pack, ready: ready, saved: stats.saved, bytes: stats.bytes))
            }
            return items
        }
    }

    var latestVectorEdition: String? {
        try? query("""
            SELECT vector_edition FROM packs
            WHERE vector_edition IS NOT NULL AND vector_edition NOT IN ('','legacy-mixed')
            ORDER BY vector_edition DESC LIMIT 1
            """) { statement in
            guard try step(statement), let text = sqlite3_column_text(statement, 0) else { return nil }
            return String(cString: text)
        }
    }

    func quote(pack: OfflinePack, cells: [OfflineCell]) throws -> OfflineQuote {
        var bytes: Int64 = 0
        let missing = try query("SELECT length(data) FROM tiles WHERE cell=? AND edition=?") { statement in
            try cells.filter { tile in
                guard let edition = tile.terrain ? "terrarium" : pack.vectorEdition else { return true }
                sqlite3_reset(statement)
                sqlite3_bind_int64(statement, 1, tile.key)
                sqlite3_bind_text(statement, 2, edition, -1, Self.transient)
                guard try step(statement) else { return true }
                bytes += sqlite3_column_int64(statement, 0)
                return false
            }
        }
        return try quote(pack: pack, missing: missing, reusedBytes: bytes)
    }

    // A reusable union (including partial packs) is not necessarily displayable
    // as one map. Only suggest a single ready pack containing every requested
    // XYZ/layer. Probe a detailed vector tile first, then stop at the first gap.
    func matchingPack(cells: [OfflineCell]) throws -> [String: Any]? {
        guard let test = cells.last(where: { !$0.terrain }) else { return nil }
        return try query("""
            SELECT p.id,p.info,p.vector_edition,p.ready_count FROM members m JOIN packs p ON p.id=m.pack
            WHERE m.cell=? AND p.ready=1 ORDER BY p.vector_edition DESC,p.rowid DESC
            """) { statement in
            sqlite3_bind_int64(statement, 1, test.key)
            while try step(statement) {
                let count = sqlite3_column_int64(statement, 3)
                guard count >= cells.count else { continue }
                let pack = try JSONDecoder().decode(OfflinePack.self, from: blob(statement, 1))
                guard count == pack.total, String(cString: sqlite3_column_text(statement, 0)) == pack.id else { continue }
                let matched = try query("SELECT 1 FROM members WHERE pack=? AND cell=?", id: pack.id) { member in
                    for cell in cells.reversed() {
                        sqlite3_reset(member)
                        sqlite3_bind_int64(member, 2, cell.key)
                        if try !step(member) { return false }
                    }
                    return true
                }
                if matched {
                    var match: [String: Any] = ["id": pack.id, "name": pack.name, "matched": cells.count]
                    match["vector_edition"] = sqlite3_column_text(statement, 2).map { String(cString: $0) }
                    return match
                }
            }
            return nil
        }
    }

    private func quote(pack: OfflinePack, missing: [OfflineCell], reusedBytes: Int64) throws -> OfflineQuote {
        let samples = try query("""
            SELECT layer_zoom, CAST(AVG(source_bytes) AS INTEGER)
            FROM tiles GROUP BY layer_zoom HAVING COUNT(*) >= 8
            """) { statement in
            var result: [Int: Int] = [:]
            while try step(statement) {
                let zoom = Int(sqlite3_column_int(statement, 0))
                let mean = Int(sqlite3_column_int(statement, 1))
                result[zoom] = max(zoom >= 100 ? 32_000 : 12_000, mean)
            }
            return result
        }
        return OfflineQuote(pack: pack, missing: missing, samples: samples, freeBytes: freeBytes, reusedBytes: reusedBytes)
    }

    private func unfinishedPack(id: String) throws -> OfflinePack {
        try query("SELECT info,vector_edition FROM packs WHERE id=? AND ready=0", id: id) { statement in
            guard try step(statement) else { throw OfflineAtlasError.missing }
            var pack = try JSONDecoder().decode(OfflinePack.self, from: blob(statement, 0))
            guard pack.id == id else { throw OfflineAtlasError.storage }
            pack.vectorEdition = sqlite3_column_text(statement, 1).map { String(cString: $0) }
            return pack
        }
    }

    func resume(id: String) throws -> OfflineQuote {
        let pack = try unfinishedPack(id: id)
        var bytes: Int64 = 0
        let missing = try query("""
            SELECT m.cell,length(t.data) FROM members m LEFT JOIN tiles t ON t.cell=m.cell AND t.edition=m.edition
            WHERE m.pack=? ORDER BY m.cell
            """, id: id) { statement in
            var cells: [OfflineCell] = []
            while try step(statement) {
                if sqlite3_column_type(statement, 1) == SQLITE_NULL {
                    cells.append(OfflineCell(key: sqlite3_column_int64(statement, 0)))
                } else {
                    bytes += sqlite3_column_int64(statement, 1)
                }
            }
            return cells
        }
        return try quote(pack: pack, missing: missing, reusedBytes: bytes)
    }

    func resolveVectorEdition(packID: String, edition: String) throws -> OfflineQuote {
        guard OfflineTransfer.isEdition(edition) else { throw OfflineAtlasError.source }
        try transaction {
            let pack = try unfinishedPack(id: packID)
            if let current = pack.vectorEdition {
                guard current == edition else { throw OfflineAtlasError.source }
                return
            }
            try query("UPDATE packs SET vector_edition=? WHERE id=?") { statement in
                sqlite3_bind_text(statement, 1, edition, -1, Self.transient)
                sqlite3_bind_text(statement, 2, packID, -1, Self.transient)
                _ = try step(statement)
            }
            // Only unresolved slots are assigned. A resumed pack never loses
            // any of its previously downloaded tiles when the planet rotates.
            try query("""
                UPDATE members SET edition=? WHERE pack=? AND (cell & 1099511627776)=0
                    AND NOT EXISTS (
                        SELECT 1 FROM tiles t WHERE t.cell=members.cell AND t.edition=members.edition
                    )
                """) { statement in
                sqlite3_bind_text(statement, 1, edition, -1, Self.transient)
                sqlite3_bind_text(statement, 2, packID, -1, Self.transient)
                _ = try step(statement)
            }
        }
        return try resume(id: packID)
    }

    func begin(_ pack: OfflinePack, cells: [OfflineCell]) throws {
        guard pack.total == cells.count, pack.total > 0 else { throw OfflineAtlasError.invalid }
        try transaction {
            try query("INSERT INTO packs (id,info,vector_edition) VALUES (?,?,?)", id: pack.id) { statement in
                try bind(JSONEncoder().encode(pack), to: statement, at: 2)
                if let edition = pack.vectorEdition {
                    sqlite3_bind_text(statement, 3, edition, -1, Self.transient)
                } else {
                    sqlite3_bind_null(statement, 3)
                }
                _ = try step(statement)
            }
            try query("INSERT INTO members (pack,cell,edition) VALUES (?,?,?)", id: pack.id) { statement in
                for tile in cells {
                    sqlite3_reset(statement)
                    sqlite3_bind_int64(statement, 2, tile.key)
                    let edition = tile.terrain ? "terrarium" : pack.vectorEdition ?? "pending"
                    sqlite3_bind_text(statement, 3, edition, -1, Self.transient)
                    _ = try step(statement)
                }
            }
        }
    }

    struct Tile {
        let cell: OfflineCell
        let data: Data
        let edition: String
        let sourceBytes: Int
        let deflated: Bool

        init(cell: OfflineCell, data: Data, edition: String) {
            self.cell = cell
            self.edition = edition
            self.sourceBytes = data.count
            #if canImport(Compression)
            // Raw DEFLATE is also readable by the pure Swift fallback on
            // Windows and Linux. Never recompress an already compressed PNG.
            if !cell.terrain, data.count > 512, !data.starts(with: [0x1f, 0x8b]) {
                var buffer = Data(count: data.count)
                let used = buffer.withUnsafeMutableBytes { dst in
                    data.withUnsafeBytes { src in
                        compression_encode_buffer(dst.baseAddress!.assumingMemoryBound(to: UInt8.self), dst.count,
                                                  src.baseAddress!.assumingMemoryBound(to: UInt8.self), src.count,
                                                  nil, COMPRESSION_ZLIB)
                    }
                }
                if used > 0 && used < data.count {
                    self.data = buffer.prefix(used)
                    self.deflated = true
                    return
                }
            }
            #endif
            self.data = data
            self.deflated = false
        }
    }

    @discardableResult
    func save(_ tiles: [Tile]) throws -> Int {
        guard !tiles.isEmpty else { return 0 }
        var written = 0
        if let freeBytes, freeBytes < OfflineQuote.reserve + tiles.reduce(0, { $0 + $1.data.count }) {
            throw OfflineAtlasError.lowSpace
        }
        try transaction {
            try query("INSERT OR IGNORE INTO tiles (cell,layer_zoom,source_bytes,deflated,data,edition) VALUES (?,?,?,?,?,?)") { statement in
                for tile in tiles {
                    sqlite3_reset(statement)
                    sqlite3_bind_int64(statement, 1, tile.cell.key)
                    sqlite3_bind_int(statement, 2, Int32(tile.cell.z + (tile.cell.terrain ? 100 : 0)))
                    sqlite3_bind_int64(statement, 3, Int64(tile.sourceBytes))
                    sqlite3_bind_int(statement, 4, tile.deflated ? 1 : 0)
                    try bind(tile.data, to: statement, at: 5)
                    sqlite3_bind_text(statement, 6, tile.edition, -1, Self.transient)
                    _ = try step(statement)
                    if sqlite3_changes(db) > 0 { written += tile.data.count }
                }
            }
        }
        return written
    }

    func finish(id: String) throws {
        try transaction {
            let pack = try unfinishedPack(id: id)
            let stats = try memberStats(id: id, total: pack.total)
            guard stats.saved == pack.total else { throw OfflineAtlasError.missing }
            try query("UPDATE packs SET ready=1,ready_count=?2,ready_bytes=?3 WHERE id=?1", id: id) { statement in
                sqlite3_bind_int64(statement, 2, Int64(stats.saved))
                sqlite3_bind_int64(statement, 3, stats.bytes)
                _ = try step(statement)
                guard sqlite3_changes(db) == 1 else { throw OfflineAtlasError.missing }
            }
        }
        sqlite3_wal_checkpoint_v2(db, nil, SQLITE_CHECKPOINT_TRUNCATE, nil, nil)
    }

    func remove(id: String) throws {
        try transaction {
            try query("DELETE FROM packs WHERE id=?", id: id) { statement in
                _ = try step(statement)
                guard sqlite3_changes(db) == 1 else { throw OfflineAtlasError.missing }
            }
            // Keep content while any ready or partial package still names the
            // same cell and provider edition.
            try execute("""
                DELETE FROM tiles WHERE NOT EXISTS (
                    SELECT 1 FROM members m WHERE m.cell=tiles.cell AND m.edition=tiles.edition
                );
                """)
        }
        sqlite3_wal_checkpoint_v2(db, nil, SQLITE_CHECKPOINT_TRUNCATE, nil, nil)
    }

    func read(_ cell: OfflineCell, packID: String) throws -> Data? {
        try query("""
            SELECT t.data,t.deflated FROM members m JOIN packs p ON p.id=m.pack
            JOIN tiles t ON t.cell=m.cell AND t.edition=m.edition
            WHERE m.pack=? AND m.cell=? AND p.ready=1
            """, id: packID) { statement in
            sqlite3_bind_int64(statement, 2, cell.key)
            guard try step(statement) else { return nil }
            let data = try blob(statement, 0)
            guard sqlite3_column_int(statement, 1) != 0 else { return data }
            return SimNavGzipDecompressor.inflateRaw(data)
        }
    }
}
