import Foundation
#if canImport(SQLite3)
import SQLite3
#elseif canImport(CSQLite)
import CSQLite
#else
#error("SQLite3 or CSQLite is required to build SimNavCore")
#endif

private let sqliteTransient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

enum SQLiteArgument {
    case text(String)
    case int(Int)
    case double(Double)
    case null
}

enum SQLiteDatabaseError: LocalizedError {
    case openFailed(String)
    case prepareFailed(String)
    case bindFailed(String)
    case stepFailed(String)

    var errorDescription: String? {
        switch self {
        case .openFailed(let message):
            "无法打开导航数据库：\(message)"
        case .prepareFailed(let message):
            "无法准备 SQLite 查询：\(message)"
        case .bindFailed(let message):
            "无法绑定 SQLite 参数：\(message)"
        case .stepFailed(let message):
            "SQLite 查询执行失败：\(message)"
        }
    }
}

final class SQLiteDatabase {
    private var handle: OpaquePointer?
    private var readSources: [ReadSource: String] = [:]

    // Assigned only while a serialized reader owns this connection. No other
    // request can cancel a shared statement or retain the previous callback.
    var shouldCancel: () -> Bool = { false }
    func checkCancellation() throws {
        if shouldCancel() { throw CancellationError() }
    }

    let path: URL
    let identity: String

    init(path: URL, identity: String = UUID().uuidString) throws {
        self.path = path
        self.identity = identity
        var db: OpaquePointer?
        let flags = SQLITE_OPEN_READONLY | SQLITE_OPEN_FULLMUTEX
        guard sqlite3_open_v2(path.path, &db, flags, nil) == SQLITE_OK, let db else {
            let message = db.map { String(cString: sqlite3_errmsg($0)) } ?? "未知错误"
            if let db {
                sqlite3_close(db)
            }
            throw SQLiteDatabaseError.openFailed(message)
        }
        handle = db
    }

    deinit {
        if let handle {
            sqlite3_close(handle)
        }
    }

    func rows(sql: String, arguments: [SQLiteArgument] = [], firstOnly: Bool = false) throws -> [[String: Any]] {
        var output: [[String: Any]] = []
        try scan(sql: sql, arguments: arguments, firstOnly: firstOnly) { row in
            output.append(row)
        }
        return output
    }

    // The overlay reader only needs the previous and current fix, not a
    // second in-memory copy of the entire airway table.
    func scan(sql: String, arguments: [SQLiteArgument] = [], firstOnly: Bool = false,
              visit: ([String: Any]) throws -> Void) throws {
        guard let handle else {
            throw SQLiteDatabaseError.openFailed("数据库连接不存在")
        }

        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(handle, sql, -1, &statement, nil) == SQLITE_OK, let statement else {
            throw SQLiteDatabaseError.prepareFailed(message)
        }
        defer {
            sqlite3_finalize(statement)
        }

        for (index, argument) in arguments.enumerated() {
            guard bind(argument, to: statement, at: Int32(index + 1)) == SQLITE_OK else {
                throw SQLiteDatabaseError.bindFailed(message)
            }
        }

        let names = (0..<sqlite3_column_count(statement)).map { index in
            sqlite3_column_name(statement, index).map { String(cString: $0) } ?? "column_\(index)"
        }
        var count = 0
        while true {
            if count.isMultiple(of: 512) { try checkCancellation() }
            let result = sqlite3_step(statement)
            if result == SQLITE_DONE {
                break
            }
            guard result == SQLITE_ROW else {
                throw SQLiteDatabaseError.stepFailed(message)
            }
            try visit(row(from: statement, names: names))
            if firstOnly { break }
            count += 1
        }
    }

    func first(sql: String, arguments: [SQLiteArgument] = []) throws -> [String: Any]? {
        try rows(sql: sql, arguments: arguments, firstOnly: true).first
    }

    // Optional columns are for search and display only. The routing graph
    // must still use the real restrictions from the navigation database.
    enum ReadSource: String {
        case airports = "tbl_airports"
        case runways = "tbl_runways"
        case waypoints = "tbl_enroute_waypoints"
        case terminal = "tbl_terminal_waypoints"
        case vor = "tbl_vhfnavaids"
        case ndb = "tbl_enroute_ndbnavaids"
        case airways = "tbl_enroute_airways"

        var fields: [String] {
            switch self {
            case .airports: ["airport_name", "iata_ata_designator", "area_code", "elevation"]
            case .runways: ["airport_identifier", "runway_identifier", "runway_true_bearing",
                            "runway_latitude", "runway_longitude"]
            case .waypoints: ["waypoint_name", "waypoint_type", "waypoint_usage", "area_code"]
            case .terminal: ["waypoint_identifier", "waypoint_name", "waypoint_latitude", "waypoint_longitude"]
            case .vor: ["vor_identifier", "vor_name", "vor_latitude", "vor_longitude"]
            case .ndb: ["ndb_identifier", "ndb_name", "ndb_latitude", "ndb_longitude"]
            case .airways: [
                "direction_restriction", "outbound_course", "inbound_course", "inbound_distance",
                "waypoint_description_code", "minimum_altitude1", "maximum_altitude",
                "area_code", "icao_code", "route_type"
            ]
            }
        }
    }

    // Keep the original table on a full database. A missing optional navaid
    // table should contribute zero rows, not invalidate the entire UNION.
    func readSource(_ source: ReadSource) throws -> String {
        if let cached = readSources[source] { return cached }
        let table = source.rawValue
        let fields = try rows(sql: "pragma table_info(\(table))")
        let available = Set(fields.compactMap { ($0["name"] as? String)?.lowercased() })
        let missing = source.fields.filter { !available.contains($0) }
        var sql = table
        if !missing.isEmpty {
            let extra = missing.map { "null as \($0)" }.joined(separator: ", ")
            sql = available.isEmpty ? "(select \(extra) where 0)" : "(select *, \(extra) from \(table))"
        }
        readSources[source] = sql
        return sql
    }

    private var message: String {
        guard let handle else { return "数据库连接不存在" }
        return String(cString: sqlite3_errmsg(handle))
    }

    private func bind(_ argument: SQLiteArgument, to statement: OpaquePointer, at index: Int32) -> Int32 {
        switch argument {
        case .text(let value):
            return sqlite3_bind_text(statement, index, value, -1, sqliteTransient)
        case .int(let value):
            return sqlite3_bind_int64(statement, index, sqlite3_int64(value))
        case .double(let value):
            return sqlite3_bind_double(statement, index, value)
        case .null:
            return sqlite3_bind_null(statement, index)
        }
    }

    private func row(from statement: OpaquePointer, names: [String]) -> [String: Any] {
        var row = [String: Any](minimumCapacity: names.count)
        for (position, name) in names.enumerated() {
            let index = Int32(position)
            switch sqlite3_column_type(statement, index) {
            case SQLITE_INTEGER:
                row[name] = Int(sqlite3_column_int64(statement, index))
            case SQLITE_FLOAT:
                row[name] = sqlite3_column_double(statement, index)
            case SQLITE_TEXT:
                row[name] = sqlite3_column_text(statement, index).map { String(cString: $0) } ?? ""
            case SQLITE_NULL:
                row[name] = NSNull()
            default:
                row[name] = NSNull()
            }
        }
        return row
    }
}
