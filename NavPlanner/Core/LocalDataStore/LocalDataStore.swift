import Foundation

final class LocalDataStore: @unchecked Sendable {
    private let queue = DispatchQueue(label: "com.navplanner.local-data", qos: .userInitiated)
    private let fileManager: FileManager
    private let bundle: Bundle
    private let rootDirectory: URL?
    private let explicitBundledDatabaseURL: URL?
    private let writeMarker: (Data, URL) throws -> Void
    // Publish the selected connection and invalidate its bounded read lanes as
    // a unit. In-flight readers own their old handle until their closure returns.
    private var database: SQLiteDatabase? {
        didSet { readers.removeAll() }
    }
    private var readers: [Lane: SQLiteDatabase] = [:]
    private let planningQueue = DispatchQueue(label: "com.navplanner.planning", qos: .userInitiated)
    private let overlayQueue = DispatchQueue(label: "com.navplanner.overlay", qos: .userInitiated)
    enum Lane { case planning, overlay }
    private var selectedURL: URL?
    var databaseURL: URL? { queue.sync { selectedURL } }
    private var fileHeaders: [URL: (Date?, Int?, [String: Any])] = [:]
    private(set) var startupError: String?
    private let bundledDatabaseName = "navdata.sqlite"
    private let activeDatabaseMarkerName = ".active-database"
    private static let supportedDatabaseExtensions = Set(["sqlite", "sqlite3", "s3db", "db"])
    private static let maximumDatabaseBytes = 8 * 1_024 * 1_024 * 1_024
    init(
        bundle: Bundle = .main,
        fileManager: FileManager = .default,
        rootDirectory: URL? = nil,
        bundledDatabaseURL: URL? = nil,
        writeMarker: @escaping (Data, URL) throws -> Void = { try $0.write(to: $1, options: .atomic) }
    ) {
        self.bundle = bundle
        self.fileManager = fileManager
        self.rootDirectory = rootDirectory
        self.explicitBundledDatabaseURL = bundledDatabaseURL
        self.writeMarker = writeMarker

        do {
            try prepareDatabase()
        } catch {
            startupError = error.localizedDescription
        }
    }

    init(databaseURL: URL, fileManager: FileManager = .default) {
        self.bundle = .main
        self.fileManager = fileManager
        self.rootDirectory = nil
        self.explicitBundledDatabaseURL = nil
        self.writeMarker = { try $0.write(to: $1, options: .atomic) }

        do {
            self.selectedURL = databaseURL
            self.database = try SQLiteDatabase(path: databaseURL)
        } catch {
            startupError = error.localizedDescription
        }
    }

    private enum ReadOutcome<T> {
        case value(T)
        case fallback
    }

    func runOnOverlayLaneAsync(_ work: @escaping () -> Void) {
        overlayQueue.async(execute: work)
    }

    func read<T>(fallback: @autoclosure () -> T, _ work: (SQLiteDatabase) throws -> T) -> T {
        let outcome: ReadOutcome<T> = queue.sync {
            guard let database else {
                return .fallback
            }
            do {
                return .value(try work(database))
            } catch {
                return .fallback
            }
        }
        switch outcome {
        case let .value(value):
            return value
        case .fallback:
            return fallback()
        }
    }

    func read<T>(on lane: Lane, fallback: @autoclosure () -> T, shouldCancel: @escaping () -> Bool = { false },
                 _ work: (SQLiteDatabase) throws -> T) -> T {
        let executor = lane == .overlay ? overlayQueue : planningQueue
        let outcome: ReadOutcome<T> = executor.sync {
            let snapshot = queue.sync { () -> SQLiteDatabase? in
                guard let database else { return nil }
                if let reader = readers[lane] { return reader }
                let reader = try? SQLiteDatabase(path: database.path, identity: database.identity)
                readers[lane] = reader
                return reader
            }
            guard let snapshot, !shouldCancel() else { return .fallback }
            snapshot.shouldCancel = shouldCancel
            defer { snapshot.shouldCancel = { false } }
            do {
                let value = try work(snapshot)
                return !shouldCancel() && queue.sync { database?.identity == snapshot.identity } ? .value(value) : .fallback
            } catch {
                return .fallback
            }
        }
        switch outcome {
        case let .value(value):
            return value
        case .fallback:
            return fallback()
        }
    }

    func statusPayload() -> [String: Any] {
        queue.sync { statusPayloadLocked() }
    }

    enum ImportPhase: String, Sendable { case copying, validating, switching }

    func importDatabase(from source: URL, progress: ((ImportPhase) -> Void)? = nil) throws -> [String: Any] {
        let databaseDirectory = try queue.sync { try databaseDirectoryLocked() }
        try validateDatabaseSourceMetadata(source)
        let staging = databaseDirectory.appendingPathComponent(
            ".simnav-database-import-\(UUID().uuidString).sqlite"
        )
        defer {
            if fileManager.fileExists(atPath: staging.path) {
                try? fileManager.removeItem(at: staging)
            }
        }
        progress?(.copying)
        try fileManager.copyItem(at: source, to: staging)
        progress?(.validating)
        try validateDatabaseFile(staging)
        progress?(.switching)

        let cleanName = source.deletingPathExtension().lastPathComponent
            .components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }
            .joined(separator: "_")
        let baseName = cleanName.isEmpty || cleanName == "navdata" ? "navdata_custom" : cleanName

        return try queue.sync {
            let destination = uniqueDatabaseURLLocked(baseName: baseName, directory: databaseDirectory)
            try fileManager.moveItem(at: staging, to: destination)

            let nextDatabase: SQLiteDatabase
            do {
                nextDatabase = try SQLiteDatabase(path: destination)
                try persistActiveDatabaseLocked(destination, directory: databaseDirectory)
            } catch {
                try? fileManager.removeItem(at: destination)
                throw error
            }
            fileHeaders.removeValue(forKey: destination.standardizedFileURL)
            database = nextDatabase
            selectedURL = destination
            startupError = nil
            var payload = statusPayloadLocked(message: "已切换本地导航数据库：\(destination.lastPathComponent)")
            payload["databases"] = refreshedListLocked()
            return payload
        }
    }

    func databaseListPayload(query: String = "", limit: Int = 200) -> [String: Any] {
        do {
            return try queue.sync {
                try databaseListPayloadLocked(query: query, limit: limit)
            }
        } catch {
            return [
                "error": "读取本地数据库列表失败：\(error.localizedDescription)",
                "items": [],
                "file_count": 0,
                "size_bytes": 0,
                "database": statusPayload()
            ]
        }
    }

    func selectDatabase(named name: String) throws -> [String: Any] {
        try queue.sync {
            let databaseDirectory = try databaseDirectoryLocked()
            let target = try databaseFileURLLocked(name: name, directory: databaseDirectory)
            guard fileManager.fileExists(atPath: target.path) else {
                throw CocoaError(.fileNoSuchFile, userInfo: [
                    NSLocalizedDescriptionKey: "数据库文件不存在：\(target.lastPathComponent)"
                ])
            }
            try validateDatabaseFile(target)
            let nextDatabase = try SQLiteDatabase(path: target)
            try persistActiveDatabaseLocked(target, directory: databaseDirectory)
            database = nextDatabase
            selectedURL = target
            startupError = nil
            var payload = statusPayloadLocked(message: "已切换本地导航数据库：\(target.lastPathComponent)")
            payload["databases"] = refreshedListLocked()
            return payload
        }
    }

    func deleteDatabase(named name: String) throws -> [String: Any] {
        try queue.sync {
            let databaseDirectory = try databaseDirectoryLocked()
            let target = try databaseFileURLLocked(name: name, directory: databaseDirectory)
            let activePath = selectedURL?.standardizedFileURL.path ?? ""
            if target.standardizedFileURL.path == activePath {
                throw CocoaError(.fileWriteNoPermission, userInfo: [
                    NSLocalizedDescriptionKey: "当前使用中的数据库不能删除。"
                ])
            }
            if target.lastPathComponent == bundledDatabaseName {
                throw CocoaError(.fileWriteNoPermission, userInfo: [
                    NSLocalizedDescriptionKey: "内置数据库不能删除。"
                ])
            }
            guard fileManager.fileExists(atPath: target.path) else {
                throw CocoaError(.fileNoSuchFile, userInfo: [
                    NSLocalizedDescriptionKey: "数据库文件不存在：\(target.lastPathComponent)"
                ])
            }
            try fileManager.removeItem(at: target)
            fileHeaders.removeValue(forKey: target.standardizedFileURL)
            return [
                "message": "已删除本地数据库：\(target.lastPathComponent)",
                "database": statusPayloadLocked(),
                "databases": refreshedListLocked()
            ]
        }
    }

    func restoreBundledDatabase() throws -> [String: Any] {
        let (databaseDirectory, source) = try queue.sync { () -> (URL, URL) in
            let directory = try databaseDirectoryLocked()
            guard let bundled = bundledDatabaseURLLocked() else {
                throw CocoaError(.fileNoSuchFile, userInfo: [
                    NSLocalizedDescriptionKey: "App Bundle 中缺少 Database/navdata.sqlite"
                ])
            }
            return (directory, bundled)
        }
        let destination = databaseDirectory.appendingPathComponent(bundledDatabaseName).standardizedFileURL
        let stage = databaseDirectory.appendingPathComponent(".restore-\(UUID().uuidString).sqlite")
        defer { try? fileManager.removeItem(at: stage) }
        try fileManager.copyItem(at: source, to: stage)
        try validateDatabaseFile(stage)

        // Drain both read lanes before releasing open handles so replacement works
        // cleanly even on platforms with mandatory file locks (e.g. Windows).
        return try planningQueue.sync {
            try overlayQueue.sync {
                try queue.sync {
                    try installBundledDatabaseLocked(stage: stage, destination: destination, directory: databaseDirectory)
                }
            }
        }
    }

    private func installBundledDatabaseLocked(stage: URL, destination: URL, directory: URL) throws -> [String: Any] {
        let backup = directory.appendingPathComponent(".previous-\(UUID().uuidString).sqlite")
        let wasUsingBundled = selectedURL?.standardizedFileURL == destination
        let previousIdentity = database?.identity
        // Do not retain the old handle across the move (mandatory locks on Windows).
        readers.removeAll()
        if wasUsingBundled { database = nil }

        var backedUp = false
        var installed = false
        do {
            if fileManager.fileExists(atPath: destination.path) {
                try fileManager.moveItem(at: destination, to: backup)
                backedUp = true
            }
            try fileManager.moveItem(at: stage, to: destination)
            installed = true
            let candidate = try SQLiteDatabase(path: destination)
            try validateBasicSchema(candidate)
            // The atomic marker write is the commit point. Publish only after it succeeds.
            try persistActiveDatabaseLocked(destination, directory: directory)
            database = candidate
            selectedURL = destination
            startupError = nil
        } catch let failure {
            do {
                if installed && fileManager.fileExists(atPath: destination.path) {
                    try fileManager.removeItem(at: destination)
                }
                if backedUp {
                    try fileManager.moveItem(at: backup, to: destination)
                }
                if wasUsingBundled, let previousIdentity {
                    database = try SQLiteDatabase(path: destination, identity: previousIdentity)
                }
            } catch {
                // Never unlink the last good copy on a secondary failure.
                let retained = backedUp && fileManager.fileExists(atPath: backup.path)
                if retained && !fileManager.fileExists(atPath: destination.path) {
                    // Restore the original name without consuming the recovery copy
                    // or requiring another database's worth of free space.
                    try? fileManager.linkItem(at: backup, to: destination)
                }
                let message = "\(failure.localizedDescription)；回滚失败：\(error.localizedDescription)"
                    + (retained ? "；已保留备份：\(backup.lastPathComponent)" : "")
                if wasUsingBundled {
                    if retained, let previousIdentity {
                        database = try? SQLiteDatabase(path: backup, identity: previousIdentity)
                    }
                    startupError = message
                }
                throw CocoaError(.fileWriteUnknown, userInfo: [
                    NSLocalizedDescriptionKey: message, NSUnderlyingErrorKey: failure, "rollbackError": error
                ])
            }
            throw failure
        }

        if backedUp { try? fileManager.removeItem(at: backup) }
        fileHeaders.removeValue(forKey: destination)
        var payload = statusPayloadLocked(message: "已恢复并启用内置导航数据库：\(bundledDatabaseName)")
        payload["databases"] = refreshedListLocked()
        return payload
    }

    private func prepareDatabase() throws {
        let databaseDirectory = try databaseDirectoryLocked()
        if let activeURL = activeDatabaseURLLocked(directory: databaseDirectory) {
            do {
                let candidate = try SQLiteDatabase(path: activeURL)
                try validateBasicSchema(candidate)
                selectedURL = activeURL
                database = candidate
                return
            } catch {
                selectedURL = nil
                database = nil
                clearActiveDatabaseMarkerLocked(directory: databaseDirectory)
            }
        }

        let destination = databaseDirectory.appendingPathComponent(bundledDatabaseName)
        if !fileManager.fileExists(atPath: destination.path) {
            guard let source = bundledDatabaseURLLocked() else {
                throw CocoaError(.fileNoSuchFile, userInfo: [
                    NSLocalizedDescriptionKey: "App Bundle 中缺少 Database/navdata.sqlite"
                ])
            }
            try fileManager.copyItem(at: source, to: destination)
        }

        let candidate = try SQLiteDatabase(path: destination)
        try validateBasicSchema(candidate)
        selectedURL = destination
        database = candidate
        try? persistActiveDatabaseLocked(destination, directory: databaseDirectory)
    }

    private func statusPayloadLocked(message: String? = nil) -> [String: Any] {
        [
            "local_status": database == nil ? "missing_database" : "ready",
            "database_revision": database?.identity ?? "",
            "database_path": selectedURL?.path ?? "",
            "database_name": selectedURL?.lastPathComponent ?? "",
            "message": message ?? startupError ?? "本地导航数据库已就绪"
        ]
    }

    private func databaseDirectoryLocked() throws -> URL {
        let supportRoot: URL
        if let rootDirectory {
            supportRoot = rootDirectory
        } else {
            let base = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? fileManager.temporaryDirectory
            supportRoot = base.appendingPathComponent("NavPlanner", isDirectory: true)
        }
        let databaseDirectory = supportRoot.appendingPathComponent("Database", isDirectory: true)
        try fileManager.createDirectory(at: databaseDirectory, withIntermediateDirectories: true)
        return databaseDirectory
    }

    private func bundledDatabaseURLLocked() -> URL? {
        if let explicitBundledDatabaseURL {
            return explicitBundledDatabaseURL
        }
        return bundle.url(
            forResource: "navdata",
            withExtension: "sqlite",
            subdirectory: "Database"
        )
    }

    private func uniqueDatabaseURLLocked(baseName: String, directory: URL) -> URL {
        var index = 0
        while true {
            let suffix = index == 0 ? "" : "_\(index + 1)"
            let candidate = directory.appendingPathComponent("\(baseName)\(suffix).sqlite")
            if !fileManager.fileExists(atPath: candidate.path) {
                return candidate
            }
            index += 1
        }
    }

    private func databaseFileURLLocked(name: String, directory: URL) throws -> URL {
        let fileName = URL(fileURLWithPath: name).lastPathComponent
        let ext = URL(fileURLWithPath: fileName).pathExtension.lowercased()
        guard !name.isEmpty,
              !name.contains("/"),
              !name.contains("\\"),
              fileName == name,
              Self.supportedDatabaseExtensions.contains(ext) else {
            throw CocoaError(.fileReadUnsupportedScheme, userInfo: [
                NSLocalizedDescriptionKey: "不支持的数据库文件类型：\(fileName)"
            ])
        }
        let target = directory.appendingPathComponent(fileName).standardizedFileURL
        guard target.deletingLastPathComponent().path == directory.standardizedFileURL.path else {
            throw CocoaError(.fileReadNoPermission, userInfo: [
                NSLocalizedDescriptionKey: "数据库文件路径无效。"
            ])
        }
        return target
    }

    private func activeDatabaseURLLocked(directory: URL) -> URL? {
        let marker = directory.appendingPathComponent(activeDatabaseMarkerName)
        guard fileManager.fileExists(atPath: marker.path),
              let data = try? Data(contentsOf: marker),
              !data.isEmpty,
              data.count <= 512,
              let rawName = String(data: data, encoding: .utf8) else {
            return nil
        }
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let target = try? databaseFileURLLocked(name: name, directory: directory),
              fileManager.fileExists(atPath: target.path),
              ((try? target.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) ?? false) else {
            clearActiveDatabaseMarkerLocked(directory: directory)
            return nil
        }
        return target
    }

    private func persistActiveDatabaseLocked(_ url: URL, directory: URL) throws {
        let target = try databaseFileURLLocked(name: url.lastPathComponent, directory: directory)
        guard target.standardizedFileURL == url.standardizedFileURL else {
            throw CocoaError(.fileWriteNoPermission, userInfo: [
                NSLocalizedDescriptionKey: "数据库选择路径无效。"
            ])
        }
        let marker = directory.appendingPathComponent(activeDatabaseMarkerName)
        try writeMarker(Data("\(target.lastPathComponent)\n".utf8), marker)
#if !os(Windows)
        try? fileManager.setAttributes([.posixPermissions: 0o600], ofItemAtPath: marker.path)
#endif
    }

    private func clearActiveDatabaseMarkerLocked(directory: URL) {
        let marker = directory.appendingPathComponent(activeDatabaseMarkerName)
        if fileManager.fileExists(atPath: marker.path) {
            try? fileManager.removeItem(at: marker)
        }
    }

    private func validateDatabaseSourceMetadata(_ source: URL) throws {
        let fileName = source.lastPathComponent
        let ext = source.pathExtension.lowercased()
        guard Self.supportedDatabaseExtensions.contains(ext) else {
            throw CocoaError(.fileReadUnsupportedScheme, userInfo: [
                NSLocalizedDescriptionKey: "不支持的数据库文件类型：\(fileName)"
            ])
        }
        let values = try source.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard values.isRegularFile == true else {
            throw CocoaError(.fileReadInvalidFileName, userInfo: [
                NSLocalizedDescriptionKey: "数据库来源不是普通文件。"
            ])
        }
        let size = values.fileSize ?? 0
        guard size > 0, size <= Self.maximumDatabaseBytes else {
            throw CocoaError(.fileReadTooLarge, userInfo: [
                NSLocalizedDescriptionKey: "数据库文件大小无效或超过 8 GiB 限制。"
            ])
        }
    }

    private func validateBasicSchema(_ candidate: SQLiteDatabase) throws {
        let columns = [
            "tbl_header": ["current_airac"],
            "tbl_airports": ["airport_identifier", "airport_ref_latitude", "airport_ref_longitude"],
            "tbl_runways": ["airport_identifier", "runway_identifier"],
            "tbl_enroute_waypoints": ["waypoint_identifier", "waypoint_latitude", "waypoint_longitude"],
            "tbl_enroute_airways": ["route_identifier", "seqno", "waypoint_identifier", "waypoint_latitude", "waypoint_longitude"]
        ]
        for (table, required) in columns {
            let actual = try candidate.rows(sql: "pragma table_info(\(table))").map { navString($0["name"]).lowercased() }
            let missing = Set(required).subtracting(actual)
            if !missing.isEmpty {
                throw SQLiteDatabaseError.openFailed("缺少导航表或字段：\(table) / \(missing.sorted().joined(separator: ", "))")
            }
        }
        let header = try candidate.first(sql: "select current_airac from tbl_header limit 1")
        guard !navString(header?["current_airac"]).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw SQLiteDatabaseError.openFailed("导航数据库缺少 AIRAC 周期")
        }
    }

    private func validateDatabaseFile(_ source: URL) throws {
        try validateDatabaseSourceMetadata(source)
        let candidate = try SQLiteDatabase(path: source)
        let integrity = try candidate.first(sql: "pragma quick_check(1)")
        guard String(describing: integrity?.values.first ?? "").lowercased() == "ok" else {
            throw SQLiteDatabaseError.openFailed("SQLite quick_check 未通过")
        }
        try validateBasicSchema(candidate)
    }

    private func refreshedListLocked() -> [String: Any] {
        do { return try databaseListPayloadLocked(query: "", limit: 200) }
        catch { return ["error": error.localizedDescription, "refresh_required": true] }
    }

    private func databaseListPayloadLocked(query: String, limit: Int) throws -> [String: Any] {
        let clampedLimit = max(1, min(limit, 500))
        let databaseDirectory = try databaseDirectoryLocked()
        let rawItems = try fileManager.contentsOfDirectory(
            at: databaseDirectory,
            includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey, .isRegularFileKey],
            options: [.skipsHiddenFiles]
        )
        let queryText = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let currentPath = selectedURL?.standardizedFileURL.path ?? ""
        var items = rawItems
            .filter { Self.supportedDatabaseExtensions.contains($0.pathExtension.lowercased()) }
            .compactMap { databaseFileInfoLocked(url: $0, currentPath: currentPath) }
            .filter { item in
                guard !queryText.isEmpty else { return true }
                return [
                    item["name"],
                    item["current_airac"],
                    item["revision"],
                    item["message"]
                ].contains { value in
                    String(describing: value ?? "").lowercased().contains(queryText)
                }
            }
            .sorted { lhs, rhs in
                let lhsActive = (lhs["active"] as? Bool) == true
                let rhsActive = (rhs["active"] as? Bool) == true
                if lhsActive != rhsActive {
                    return lhsActive
                }
                return String(describing: lhs["name"] ?? "") < String(describing: rhs["name"] ?? "")
            }
        let totalCount = items.count
        let totalSize = items.reduce(0) { partial, item in
            partial + (item["size_bytes"] as? Int ?? 0)
        }
        if items.count > clampedLimit {
            items = Array(items.prefix(clampedLimit))
        }
        return [
            "root": databaseDirectory.path,
            "items": items,
            "file_count": totalCount,
            "size_bytes": totalSize,
            "database": statusPayloadLocked(),
            "message": "本地数据库列表已读取。"
        ]
    }

    private func databaseFileInfoLocked(url: URL, currentPath: String) -> [String: Any]? {
        guard ((try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) ?? true) else {
            return nil
        }
        let values = try? url.resourceValues(forKeys: [.contentModificationDateKey, .fileSizeKey])
        let active = url.standardizedFileURL.path == currentPath
        let builtIn = url.lastPathComponent == bundledDatabaseName
        var item: [String: Any] = [
            "name": url.lastPathComponent,
            "path": url.path,
            "size_bytes": values?.fileSize ?? 0,
            "modified_at": Int((values?.contentModificationDate ?? Date.distantPast).timeIntervalSince1970),
            "active": active,
            "built_in": builtIn,
            "deletable": !active && !builtIn,
            "valid": true
        ]
        let normalizedURL = url.standardizedFileURL
        if let cached = fileHeaders[normalizedURL], cached.0 == values?.contentModificationDate, cached.1 == values?.fileSize {
            item.merge(cached.2) { _, next in next }
            return item
        }
        do {
            let checkDatabase = try SQLiteDatabase(path: normalizedURL)
            if let header = try checkDatabase.first(sql: "select * from tbl_header limit 1") {
                item["current_airac"] = header["current_airac"] ?? NSNull()
                item["revision"] = header["revision"] ?? NSNull()
                fileHeaders[normalizedURL] = (values?.contentModificationDate, values?.fileSize,
                                              item.filter { ["current_airac", "revision"].contains($0.key) })
            }
        } catch {
            item["valid"] = false
            item["message"] = error.localizedDescription
        }
        return item
    }
}
