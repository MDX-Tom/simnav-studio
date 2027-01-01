import Foundation
import XCTest
@testable import SimNavCore
#if canImport(SQLite3)
import SQLite3
#else
import CSQLite
#endif

final class ResourceLifecycleTests: XCTestCase {
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

    override func setUpWithError() throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: root)
    }

    private func create(_ name: String, sql: String) throws -> URL {
        let url = root.appendingPathComponent(name)
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(url.path, &db), SQLITE_OK)
        defer { sqlite3_close(db) }
        XCTAssertEqual(sqlite3_exec(db, sql, nil, nil, nil), SQLITE_OK)
        return url
    }

    func testPublicFixtureSwitchRestoreAndWrappedOverlay() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let sql = try String(contentsOf: fixture, encoding: .utf8)
            + "INSERT INTO tbl_vhfnavaids VALUES ('TST', 'Remote fix', 53, -9);"
        let bundled = try create("source.sqlite", sql: sql)
        let custom = try create("custom.sqlite", sql: sql.replacingOccurrences(of: "'X1'", with: "'Y2'"))
        let store = LocalDataStore(rootDirectory: root, bundledDatabaseURL: bundled)
        let planner = PlannerService(dataStore: store)
        func airway() throws -> String? {
            let overlay = planner.navOverlayPayload(south: -1, west: 178, north: 1, east: -178, zoom: 8)
            let segments = try XCTUnwrap(overlay["airways"] as? [[String: Any]])
            XCTAssertEqual(segments.count, 1)
            return segments.first?["name"] as? String
        }
        XCTAssertEqual(planner.search(query: "TEST").first?.ident, "TEST")
        XCTAssertNotNil(planner.airportPayload(ident: "TEST")?["airport"])
        XCTAssertEqual(planner.search(query: " tst ", limit: 1).first?.ident, "TEST")
        XCTAssertEqual(planner.search(query: "TST").map(\.ident), ["TEST", "TST"])
        let compact = planner.navOverlayPayload(south: -1, west: 178, north: 1, east: -178, zoom: 4, compactAirways: true)
        XCTAssertEqual((compact["airway_rows"] as? [[Any]])?.first?.first as? String, "X1")
        XCTAssertEqual(try airway(), "X1")
        let previousID = try XCTUnwrap(planner.headerPayload()["database_revision"] as? String)
        let imported = try planner.importDatabasePayload(from: custom)
        let currentID = try XCTUnwrap(planner.headerPayload()["database_revision"] as? String)
        XCTAssertNotEqual(currentID, previousID)
        XCTAssertEqual(imported["database_revision"] as? String, currentID)
        let listed = try XCTUnwrap(planner.databaseListPayload()["database"] as? [String: Any])
        XCTAssertEqual(listed["database_revision"] as? String, currentID)
        XCTAssertEqual(try airway(), "Y2")
        let broken = try create("incomplete.sqlite", sql: sql.replacingOccurrences(of: "airport_ref_latitude", with: "x"))
        XCTAssertThrowsError(try planner.importDatabasePayload(from: broken))
        try FileManager.default.removeItem(at: bundled)
        XCTAssertThrowsError(try store.restoreBundledDatabase())
        XCTAssertEqual(try airway(), "Y2")
        let restarted = LocalDataStore(rootDirectory: root, bundledDatabaseURL: bundled)
        XCTAssertEqual(restarted.databaseURL?.lastPathComponent, "custom.sqlite")
        XCTAssertTrue(FileManager.default.fileExists(atPath: root.appendingPathComponent("Database/navdata.sqlite").path))
    }

    func testRestoreMarkerFailurePreservesOldBundledBytes() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let bundled = try create("original.sqlite", sql: String(contentsOf: fixture, encoding: .utf8))
        let store = LocalDataStore(rootDirectory: root, bundledDatabaseURL: bundled)
        let active = try XCTUnwrap(store.databaseURL)
        let original = try Data(contentsOf: active)
        _ = try create("original.sqlite", sql: "UPDATE tbl_header SET revision='replacement'")
        let marker = root.appendingPathComponent("Database/.active-database")
        try FileManager.default.removeItem(at: marker)
        try FileManager.default.createDirectory(at: marker, withIntermediateDirectories: false)
        XCTAssertThrowsError(try store.restoreBundledDatabase())
        XCTAssertEqual(try Data(contentsOf: active), original)
        XCTAssertEqual(PlannerService(dataStore: store).headerPayload()["revision"] as? String, "synthetic")
        let restarted = LocalDataStore(rootDirectory: root, bundledDatabaseURL: bundled)
        XCTAssertEqual(restarted.databaseURL, active)
        XCTAssertEqual(PlannerService(dataStore: restarted).headerPayload()["revision"] as? String, "synthetic")
        try FileManager.default.removeItem(at: marker)
        XCTAssertEqual(try store.restoreBundledDatabase()["local_status"] as? String, "ready")
        XCTAssertEqual(try Data(contentsOf: active), try Data(contentsOf: bundled))
    }

#if canImport(Darwin)
    func testRestoreFailuresPreserveSelectionAndRestart() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let sql = try String(contentsOf: fixture, encoding: .utf8)
        let bundled = try create("old.sqlite", sql: sql)
        let custom = try create("custom.sqlite", sql: sql.replacingOccurrences(of: "synthetic", with: "custom"))
        let replacement = try create("new.sqlite", sql: sql.replacingOccurrences(of: "synthetic", with: "new"))
        for useCustom in [false, true] {
            for failure in RestoreFaults.Failure.allCases {
                let directory = root.appendingPathComponent(UUID().uuidString)
                let seed = LocalDataStore(rootDirectory: directory, bundledDatabaseURL: bundled)
                let installed = try XCTUnwrap(seed.databaseURL)
                if useCustom { _ = try seed.importDatabase(from: custom) }
                let selected = try XCTUnwrap(seed.databaseURL)
                let marker = directory.appendingPathComponent("Database/.active-database")
                let selection = try Data(contentsOf: marker)
                let files = RestoreFaults()
                let store = LocalDataStore(fileManager: files, rootDirectory: directory, bundledDatabaseURL: replacement,
                                           writeMarker: { data, url in
                    if files.failure == .marker { throw CocoaError(.fileWriteOutOfSpace) }
                    try data.write(to: url, options: .atomic)
                })
                let identity = store.statusPayload()["database_revision"] as? String
                files.failure = failure
                XCTAssertThrowsError(try store.restoreBundledDatabase(), "\(failure)")
                XCTAssertEqual(store.statusPayload()["local_status"] as? String, "ready", "\(failure)")
                XCTAssertEqual(store.statusPayload()["database_revision"] as? String, identity)
                XCTAssertEqual(store.databaseURL, selected)
                XCTAssertEqual(try Data(contentsOf: installed), try Data(contentsOf: bundled))
                XCTAssertEqual(try Data(contentsOf: marker), selection)
                XCTAssertEqual(try Data(contentsOf: selected), try Data(contentsOf: useCustom ? custom : bundled))
                XCTAssertEqual(PlannerService(dataStore: store).headerPayload()["revision"] as? String,
                               useCustom ? "custom" : "synthetic")
                let filesAfterFailure = try files.contentsOfDirectory(atPath: installed.deletingLastPathComponent().path)
                XCTAssertFalse(filesAfterFailure.contains { $0.hasPrefix(".restore-") || $0.hasPrefix(".previous-") })
                let restarted = LocalDataStore(rootDirectory: directory, bundledDatabaseURL: replacement)
                XCTAssertEqual(restarted.databaseURL, selected)
                XCTAssertEqual(PlannerService(dataStore: restarted).headerPayload()["revision"] as? String,
                               useCustom ? "custom" : "synthetic")
                files.failure = nil
                XCTAssertEqual(try store.restoreBundledDatabase()["local_status"] as? String, "ready")
                XCTAssertEqual(try Data(contentsOf: installed), try Data(contentsOf: replacement))
                XCTAssertEqual(LocalDataStore(rootDirectory: directory, bundledDatabaseURL: replacement).databaseURL,
                               installed)
            }
        }
    }

    func testRestoreRollbackFailureRetainsBackupAndCauses() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let bundled = try create("source.sqlite", sql: String(contentsOf: fixture, encoding: .utf8))
        let files = RestoreFaults()
        let store = LocalDataStore(fileManager: files, rootDirectory: root, bundledDatabaseURL: bundled)
        let installed = try XCTUnwrap(store.databaseURL)
        let old = try Data(contentsOf: installed)
        _ = try create("source.sqlite", sql: "UPDATE tbl_header SET revision='replacement'")
        files.failure = .install
        files.failRollback = true
        XCTAssertThrowsError(try store.restoreBundledDatabase()) { error in
            let details = (error as NSError).userInfo
            XCTAssertEqual((details[NSUnderlyingErrorKey] as? CocoaError)?.code, .fileWriteOutOfSpace)
            XCTAssertEqual((details["rollbackError"] as? CocoaError)?.code, .fileWriteNoPermission)
        }
        let directory = installed.deletingLastPathComponent()
        let backup = try XCTUnwrap(files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
            .first { $0.lastPathComponent.hasPrefix(".previous-") })
        XCTAssertEqual(try Data(contentsOf: backup), old)
        XCTAssertEqual(PlannerService(dataStore: store).headerPayload()["revision"] as? String, "synthetic")
        let restarted = LocalDataStore(rootDirectory: root, bundledDatabaseURL: bundled)
        XCTAssertEqual(PlannerService(dataStore: restarted).headerPayload()["revision"] as? String, "synthetic")
    }

    private final class RestoreFaults: FileManager, @unchecked Sendable {
        enum Failure: CaseIterable { case backup, install, open, marker }
        var failure: Failure?
        var failRollback = false

        override func moveItem(at source: URL, to destination: URL) throws {
            let installing = source.lastPathComponent.hasPrefix(".restore-")
            if failRollback && source.lastPathComponent.hasPrefix(".previous-") {
                throw CocoaError(.fileWriteNoPermission)
            }
            if failure == .backup && source.lastPathComponent == "navdata.sqlite" {
                throw CocoaError(.fileWriteNoPermission)
            }
            if failure == .install && installing { throw CocoaError(.fileWriteOutOfSpace) }
            try super.moveItem(at: source, to: destination)
            if failure == .open && installing {
                try removeItem(at: destination)
            }
        }
    }
#endif

    func testAirwaySectionsAndDistantNamesakes() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let sql = try String(contentsOf: fixture, encoding: .utf8)
        let database = try create("sections.sqlite", sql: sql + """
            INSERT INTO tbl_enroute_waypoints VALUES ('EAST', 'Other', '', 'ZZ', '', 1, 178);
            INSERT INTO tbl_enroute_airways VALUES
                ('X1', 1002, 'BREAK', 0, -178, '', 90, 90, 'ZZ', 'ZZ', ''),
                ('X1', 1012, 'NEXT', 0, -177, 'F', 90, 90, 'ZZ', 'ZZ', ''),
                ('Y2', -9223372036854775808, 'LOW', 0, 178, '', 90, 90, 'ZZ', 'ZZ', ''),
                ('Y2', 9223372036854775807, 'HIGH', 0, 179, '', 90, 90, 'ZZ', 'ZZ', ''),
                ('Z3', 1, 'START', 0, 168, '', 90, 90, 'ZZ', 'ZZ', ''),
                ('Z3', 2, 'END', 0, 174, '', 90, 90, 'ZZ', 'ZZ', ''),
                ('Z3', 3, 'FAR', 0, -179, '', 90, 90, 'ZZ', 'ZZ', '');
            ALTER TABLE tbl_enroute_airways ADD COLUMN inbound_distance REAL;
            UPDATE tbl_enroute_airways SET inbound_distance = 360 WHERE waypoint_identifier = 'START';
            UPDATE tbl_enroute_airways SET inbound_distance = 40 WHERE waypoint_identifier = 'END';
            """)
        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: database))
        let overlay = planner.navOverlayPayload(south: -2, west: 167, north: 2, east: -176, zoom: 8)
        let segments = try XCTUnwrap(overlay["airways"] as? [[String: Any]])
        let segmentStarts = Set(segments.compactMap { $0["from"] as? String })
        XCTAssertEqual(segmentStarts, ["EAST", "BREAK", "START"])
        let waypoints = try XCTUnwrap(overlay["waypoints"] as? [[String: Any]])
        let other = try XCTUnwrap(waypoints.first { navDouble($0["lat"]) == 1 })
        XCTAssertEqual(other["connections"] as? [String], [])
        let west = try XCTUnwrap(waypoints.first { navString($0["ident"]) == "WEST" })
        XCTAssertEqual(west["connections"] as? [String], ["X1"])
        XCTAssertEqual(planner.search(query: "EAST").count, 2)
        let rows = try XCTUnwrap(planner.airwayPayload(airway: " x1 ")["items"] as? [[String: Any]])
        XCTAssertEqual(rows.last?["direction_restriction"] as? String, "F")
        XCTAssertNil(navInt(Double(Int.max)))
    }

    func testPackedAirwaysKeepDateLineCoordinatesAndClickMetadata() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let sql = try String(contentsOf: fixture, encoding: .utf8)
        let database = try create("map.sqlite", sql: sql + """
            INSERT INTO tbl_enroute_airways VALUES ('X1', 3, 'NEXT', 1, -178, 'F', 90, 90, 'ZZ', 'ZZ', '');
            """)
        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: database))
        let router = SimNavRuntimeRouter(plannerService: planner)
        var query = ["south": ["-2"], "north": ["2"], "west": ["177"], "east": ["-176"],
                     "zoom": ["4"], "generation": ["95"]]
        func read() -> RuntimeResponse {
            router.handle(RuntimeRequest(method: "GET", path: "/api/nav-overlay", query: query))
        }
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: read().body) as? [String: Any])
        let rows = try XCTUnwrap(object["airways"] as? [[String: Any]])
        XCTAssertEqual(rows.count, 2)
        query["airways"] = ["packed-v1"]
        let packed = read()
        XCTAssertEqual(packed.contentType, "application/octet-stream")
        let data = packed.body
        guard data.count >= 16 + rows.count * 52 else { return XCTFail("Missing packed geometry") }
        func uint(_ offset: Int) -> Int {
            data.withUnsafeBytes { Int(UInt32(littleEndian: $0.loadUnaligned(fromByteOffset: offset, as: UInt32.self))) }
        }
        XCTAssertEqual(uint(0), 0x314d4e53)
        XCTAssertEqual(uint(4), rows.count)
        XCTAssertEqual(uint(8), 95)
        XCTAssertEqual(uint(12), 16 + rows.count * 52)
        let strings = try JSONDecoder().decode([String].self, from: data.dropFirst(uint(12)))
        for (index, expected) in rows.enumerated() {
            let base = 16 + index * 52
            let path = try XCTUnwrap(expected["path"] as? [[Double]])
            for (position, coordinate) in path.joined().enumerated() {
                let bits = data.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: base + position * 8, as: UInt64.self) }
                XCTAssertEqual(Double(bitPattern: UInt64(littleEndian: bits)), coordinate)
            }
            for (position, key) in ["name", "from", "to", "direction", "area_code"].enumerated() {
                let id = uint(base + 32 + position * 4)
                guard strings.indices.contains(id) else { return XCTFail("Bad reference for \(key)") }
                XCTAssertEqual(strings[id], expected[key] as? String)
            }
        }
        query["zoom"] = ["8"]
        XCTAssertEqual(read().contentType, "application/json")
    }

    func testLimitedDatabaseKeepsBasicSearchAndMapAfterImport() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let sql = try String(contentsOf: fixture, encoding: .utf8)
        let limited = try create("limited.sqlite", sql: sql + """
            DROP TABLE tbl_vhfnavaids;
            DROP TABLE tbl_enroute_ndbnavaids;
            ALTER TABLE tbl_airports RENAME COLUMN airport_name TO old_name;
            ALTER TABLE tbl_airports RENAME COLUMN iata_ata_designator TO old_iata;
            ALTER TABLE tbl_enroute_waypoints RENAME COLUMN waypoint_name TO old_name;
            ALTER TABLE tbl_enroute_airways RENAME COLUMN outbound_course TO old_course;
            """)
        let store = LocalDataStore(rootDirectory: root)
        let planner = PlannerService(dataStore: store)
        _ = try planner.importDatabasePayload(from: limited)
        let missing = try XCTUnwrap(planner.headerPayload()["missing_optional_tables"] as? [String])
        XCTAssertTrue(missing.contains("tbl_vhfnavaids"))
        XCTAssertEqual(planner.search(query: "TEST").first?.ident, "TEST")
        XCTAssertEqual(planner.search(query: "EAST").first?.ident, "EAST")
        XCTAssertNotNil(planner.airportPayload(ident: "TEST")?["airport"])
        let overlay = planner.navOverlayPayload(south: -1, west: 178, north: 1, east: -178, zoom: 8)
        XCTAssertEqual((overlay["airways"] as? [[String: Any]])?.count, 1)
    }

    private final class PlaybackFixture: FR24BrowserFetching {
        var requests = 0
        func performJSONRequest(path: String, params: [(String, String)]) throws -> [String: Any] {
            XCTAssertEqual(path, "/common/v1/flight-playback.json")
            requests += 1
            return ["trail": [
                ["lat": 10, "lon": 21, "timestamp": 1_800_000_000],
                ["lat": 11, "lon": 22, "timestamp": 1_800_000_100]
            ]]
        }
        func performFlightHistoryPageRequest(flightToken: String) throws -> [String: Any] {
            XCTFail("No history lookup expected")
            return [:]
        }
    }

    func testFR24FailureWritingGPXDoesNotPublishJSON() throws {
        let cache = root.appendingPathComponent("cache")
        let service = FR24Service(rootDirectory: cache, sessionFileURL: root.appendingPathComponent("session"),
                                  browserFetcher: PlaybackFixture())
        let json = cache.appendingPathComponent("sample.json")
        let original = Data(#"{"flight":{"flight":"OLD"}}"#.utf8)
        try original.write(to: json)
        let failed = service.downloadPayload(flightID: "sample", flight: ["flight": String(repeating: "X", count: 1024)])
        XCTAssertNotNil(failed["error"])
        XCTAssertEqual(try Data(contentsOf: json), original)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.path), ["sample.json"])
    }

    func testFR24GenerationFailureKeepsLegacyFavoriteRetryAndExportConsistent() throws {
        for stage in ["json", "gpx", "meta"] {
            let cache = root.appendingPathComponent(stage)
            try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
            let session = root.appendingPathComponent("session")
            let playback = PlaybackFixture()
            // Pre-generation layouts may have only a GPX path from another
            // sandbox, a flat playback JSON and no embedded track array.
            let meta = cache.appendingPathComponent("sample.meta.json")
            let json = cache.appendingPathComponent("sample.json")
            let gpx = cache.appendingPathComponent("old.gpx")
            let old = Data(#"{"flight":{"flight":"OLD"},"favorite":true,"gpx_path":"/old/root/old.gpx","json_filename":"sample.json"}"#.utf8)
            try old.write(to: meta)
            try Data("{}".utf8).write(to: json)
            try Data("<gpx>old</gpx>".utf8).write(to: gpx)

            let failing = FR24Service(rootDirectory: cache, sessionFileURL: session, browserFetcher: playback,
                                      cacheWriter: { data, url in
                let step = url.lastPathComponent.hasSuffix(".meta.json") ? "meta" : url.pathExtension
                if step == stage { throw CocoaError(.fileWriteOutOfSpace) }
                try data.write(to: url, options: .atomic)
            })
            let failure = failing.downloadPayload(flightID: "sample", flight: ["flight": "NEW"])
            XCTAssertNotNil(failure["error"])
            XCTAssertEqual(try Data(contentsOf: meta), old)
            XCTAssertEqual(try Data(contentsOf: json), Data("{}".utf8))
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.path).count, 3)
            let restarted = FR24Service(rootDirectory: cache, sessionFileURL: session, browserFetcher: playback)
            XCTAssertEqual(restarted.cacheExport(cacheKey: "sample")?.data, Data("<gpx>old</gpx>".utf8))
            let listed = restarted.cacheListPayload(query: "OLD", limit: 5)["items"] as? [[String: Any]]
            XCTAssertEqual(listed?.first?["favorite"] as? Bool, true)

            let success = restarted.downloadPayload(flightID: "sample", flight: ["flight": "NEW"])
            XCTAssertNil(success["error"])
            XCTAssertEqual(success["cache_hit"] as? Bool, false)
            XCTAssertEqual((success["flight"] as? [String: Any])?["favorite"] as? Bool, true)
            XCTAssertFalse(FileManager.default.fileExists(atPath: gpx.path))
            XCTAssertFalse(FileManager.default.fileExists(atPath: json.path))
            let committed = try Data(contentsOf: meta)
            let after = FR24Service(rootDirectory: cache, sessionFileURL: session, browserFetcher: playback)
            let cleared = after.clearCachePayload()
            XCTAssertEqual(cleared["favorite_count"] as? Int, 1)
            XCTAssertEqual(cleared["preserved_favorite_file_count"] as? Int, 3)
            let hit = after.downloadPayload(flightID: "sample", flight: [:])
            XCTAssertEqual(hit["cache_hit"] as? Bool, true)
            XCTAssertEqual(playback.requests, 2)
            let path = try XCTUnwrap(hit["gpx_path"] as? String)
            let exported = try XCTUnwrap(after.cacheExport(cacheKey: "sample"))
            XCTAssertEqual(exported.data, try Data(contentsOf: URL(fileURLWithPath: path)))
            XCTAssertTrue(String(decoding: exported.data, as: UTF8.self).contains(#"lat="10.0" lon="21.0""#))
            XCTAssertEqual(after.shareCacheItemPayload(cacheKey: "sample")["share_path"] as? String, path)
            XCTAssertEqual(try Data(contentsOf: meta), committed, "Sharing an existing GPX must not rewrite its index")
            XCTAssertEqual(after.cacheStatusPayload()["file_count"] as? Int, 3)
            XCTAssertEqual(after.deleteCacheItemPayload(cacheKey: "sample")["removed_file_count"] as? Int, 3)
            XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.path), [])
        }
    }

    func testFR24RepairAndFavoriteFailuresDoNotClaimSuccessOrLoseOldMetadata() throws {
        let cache = root.appendingPathComponent("cache")
        let session = root.appendingPathComponent("session")
        let playback = PlaybackFixture()
        let service = FR24Service(rootDirectory: cache, sessionFileURL: session, browserFetcher: playback)
        let meta = cache.appendingPathComponent("legacy.meta.json")
        let old = Data(#"{"flight":{"flight":"OLD"},"favorite":true,"gpx_filename":"old.gpx","track_points":[{"lat":1,"lon":2},{"lat":3,"lon":4}]}"#.utf8)
        try old.write(to: meta)
        let json = cache.appendingPathComponent("legacy.json")
        try Data(#"{"playback":{"trail":[{"lat":31,"lon":32},{"lat":33,"lon":34}]}}"#.utf8).write(to: json)
        let failing = FR24Service(rootDirectory: cache, sessionFileURL: session, browserFetcher: playback,
                                  cacheWriter: { data, url in
            if url.lastPathComponent.hasSuffix(".meta.json") { throw CocoaError(.fileWriteOutOfSpace) }
            try data.write(to: url, options: .atomic)
        })
        XCTAssertNotNil(failing.downloadPayload(flightID: "legacy", flight: [:])["error"])
        XCTAssertNotNil(failing.shareCacheItemPayload(cacheKey: "legacy")["error"])
        XCTAssertNil(failing.cacheExport(cacheKey: "legacy"))
        XCTAssertNotNil(failing.updateCacheFavoritePayload(cacheKey: "legacy", favorite: false)["error"])
        XCTAssertEqual(try Data(contentsOf: meta), old)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.path).count, 2)
        let hit = service.downloadPayload(flightID: "legacy", flight: [:])
        XCTAssertEqual(hit["cache_hit"] as? Bool, true)
        XCTAssertEqual((hit["track_points"] as? [[String: Any]])?.first?["lat"] as? Int, 1)
        let exported = try XCTUnwrap(service.cacheExport(cacheKey: "legacy"))
        XCTAssertTrue(String(decoding: exported.data, as: UTF8.self).contains(#"lat="1.0" lon="2.0""#))
        let committed = try Data(contentsOf: meta)
        let path = try XCTUnwrap(hit["gpx_path"] as? String)
        try FileManager.default.removeItem(atPath: path)
        XCTAssertNotNil(failing.downloadPayload(flightID: "legacy", flight: [:])["error"])
        XCTAssertEqual(try Data(contentsOf: meta), committed)
        XCTAssertEqual(service.cacheExport(cacheKey: "legacy")?.data, exported.data)
        XCTAssertEqual(playback.requests, 0)
        XCTAssertNil(service.updateCacheFavoritePayload(cacheKey: "legacy", favorite: false)["error"])
        XCTAssertNil(service.clearCachePayload()["error"])
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: cache.path), [])
    }

    func testFR24FlatCacheSurvivesRelocationAndMissingIndexDoesNotPublishAPartialGeneration() throws {
        let cache = root.appendingPathComponent("relocated")
        let session = root.appendingPathComponent("session")
        let playback = PlaybackFixture()
        let service = FR24Service(rootDirectory: cache, sessionFileURL: session, browserFetcher: playback)
        let meta = cache.appendingPathComponent("abc123.meta.json")
        let gpxName = "2026-12-28T0830+0800_AB123_B123_abc123.gpx"
        let flight: [String: Any] = ["flight": "AB123", "fr24_id": "abc123", "cache_key": "abc123"]
        let track = [["lat": 1, "lon": 5], ["lat": 2, "lon": 6]]
        let original: [String: Any] = [
            "flight": flight, "track_points": track, "downloaded_at": 1_798_464_000,
            "gpx_filename": gpxName, "gpx_path": "/old/container/\(gpxName)",
            "json_filename": "abc123.json", "favorite": true
        ]
        try JSONSerialization.data(withJSONObject: original).write(to: meta)
        try JSONSerialization.data(withJSONObject: ["flight": flight, "track_points": track, "playback": ["trail": track]])
            .write(to: cache.appendingPathComponent("abc123.json"))
        let gpx = cache.appendingPathComponent(gpxName)
        let bytes = Data(#"<gpx><trk><trkseg><trkpt lat="1" lon="5"/><trkpt lat="2" lon="6"/></trkseg></trk></gpx>"#.utf8)
        try bytes.write(to: gpx)
        let hit = service.downloadPayload(flightID: "ABC123", flight: [:])
        XCTAssertEqual(hit["cache_hit"] as? Bool, true)
        XCTAssertEqual(hit["gpx_path"] as? String, gpx.path)
        XCTAssertEqual(service.cacheExport(cacheKey: "abc123")?.data, bytes)
        XCTAssertEqual(service.shareCacheItemPayload(cacheKey: "abc123")["share_path"] as? String, gpx.path)
        XCTAssertEqual(service.clearCachePayload()["preserved_favorite_file_count"] as? Int, 3)

        // Simulate interruption before a new generation is indexed.
        let partial = cache.appendingPathComponent("abc123.\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: partial, withIntermediateDirectories: false)
        try Data("incomplete".utf8).write(to: partial.appendingPathComponent("abc123.json"))
        let restarted = FR24Service(rootDirectory: cache, sessionFileURL: session, browserFetcher: playback)
        XCTAssertEqual((restarted.cacheListPayload(query: "", limit: 10)["items"] as? [[String: Any]])?.count, 1)
        XCTAssertEqual(restarted.cacheExport(cacheKey: "abc123")?.data, bytes)
        XCTAssertEqual(restarted.clearCachePayload()["file_count"] as? Int, 3)
        XCTAssertEqual(playback.requests, 0)
    }

    func testFR24LegacyFlatJSONOnlyTrackAndInterruptedRewrite() throws {
        let cache = root.appendingPathComponent("cache")
        let session = root.appendingPathComponent("session")
        let playback = PlaybackFixture()
        let service = FR24Service(rootDirectory: cache, sessionFileURL: session, browserFetcher: playback)
        let index = cache.appendingPathComponent("old.meta.json")
        let json = cache.appendingPathComponent("old.json")
        let gpx = cache.appendingPathComponent("old.gpx")
        let committed = [["lat": 6, "lon": 7], ["lat": 8, "lon": 9]]
        try Data(#"{"flight":{"flight":"OLD"},"favorite":true,"json_filename":"old.json"}"#.utf8).write(to: index)
        try JSONSerialization.data(withJSONObject: ["track_points": committed]).write(to: json)
        let hit = service.downloadPayload(flightID: "old", flight: [:])
        XCTAssertEqual(hit["cache_hit"] as? Bool, true)
        XCTAssertEqual(hit["track_points"] as? [[String: Int]], committed)
        XCTAssertEqual(playback.requests, 0)
        XCTAssertNil(service.deleteCacheItemPayload(cacheKey: "old")["error"])

        // v146 could replace both files before the index write failed.
        try JSONSerialization.data(withJSONObject: [
            "flight": ["flight": "OLD"], "track_points": committed, "favorite": true
        ]).write(to: index)
        try Data(#"{"track_points":[{"lat":30,"lon":31},{"lat":32,"lon":33}]}"#.utf8).write(to: json)
        try Data("<gpx>wrong generation</gpx>".utf8).write(to: gpx)
        let exported = try XCTUnwrap(service.cacheExport(cacheKey: "old"))
        XCTAssertTrue(String(decoding: exported.data, as: UTF8.self).contains(#"lat="6.0" lon="7.0""#))
        let restarted = FR24Service(rootDirectory: cache, sessionFileURL: session, browserFetcher: playback)
        XCTAssertEqual(restarted.cacheExport(cacheKey: "old")?.data, exported.data)
        XCTAssertEqual(restarted.clearCachePayload()["preserved_favorite_file_count"] as? Int, 3)
    }

    func testFavoritesSurviveRestartAndUnreadableMetadataStopsCleanup() throws {
        let service = FR24Service(rootDirectory: root)
        let meta = root.appendingPathComponent("sample.meta.json")
        try Data(#"{"flight":{"flight":"CA1519"},"track_points":[{"lat":0,"lon":0},{"lat":1,"lon":1}]}"#.utf8).write(to: meta)
        XCTAssertNil(service.updateCacheFavoritePayload(cacheKey: "sample", favorite: true)["error"])
        let restarted = FR24Service(rootDirectory: root)
        let items = try XCTUnwrap(restarted.cacheListPayload(query: "CA1519", limit: 10)["items"] as? [[String: Any]])
        XCTAssertEqual(items.first?["favorite"] as? Bool, true)
        XCTAssertEqual(restarted.clearCachePayload()["favorite_count"] as? Int, 1)
        XCTAssertTrue(FileManager.default.fileExists(atPath: meta.path))
        try Data("incomplete".utf8).write(to: meta)
        XCTAssertNotNil(restarted.clearCachePayload()["error"])
        XCTAssertTrue(FileManager.default.fileExists(atPath: meta.path))
    }

    func testDuplicateDisplayNamesDoNotSelectOrDeleteTheWrongFile() throws {
        let store = MapStore(rootDirectory: root)
        for (name, value) in [("east", "01"), ("west", "02")] {
            _ = try create("\(name).mbtiles", sql: """
                CREATE TABLE metadata(name TEXT, value TEXT);
                INSERT INTO metadata VALUES('name','City');
                CREATE TABLE tiles(zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB,
                                   PRIMARY KEY(zoom_level, tile_column, tile_row));
                INSERT INTO tiles VALUES(1,0,1,x'\(value)');
                """)
        }
        try Data(#"{"name":"City"}"#.utf8).write(to: root.appendingPathComponent("active.json"))
        let items = try XCTUnwrap(store.statusPayload()["resources"] as? [[String: Any]])
        XCTAssertEqual(items.count, 2)
        XCTAssertNil(store.activeTile(z: 1, x: 0, y: 0))
        XCTAssertNotNil(store.deleteResource(name: "City")["error"])
        let west = try XCTUnwrap(items.first { $0["file_name"] as? String == "west.mbtiles" }?["id"] as? String)
        let selected = try XCTUnwrap(store.selectResource(name: west)["resources"] as? [[String: Any]])
        XCTAssertEqual(selected.filter { $0["active"] as? Bool == true }.count, 1)
        XCTAssertEqual(store.activeTile(z: 1, x: 0, y: 0)?.data, Data([2]))
        XCTAssertEqual(MapStore(rootDirectory: root).activeTile(z: 1, x: 0, y: 0)?.data, Data([2]))
        XCTAssertNil(store.deleteResource(name: west)["error"])
        XCTAssertEqual(store.activeTile(z: 1, x: 0, y: 0)?.data, Data([1]))
    }

    func testLargeRangeAndHeadDoNotMaterializeWholeFile() throws {
        let bytes = Data(repeating: 0x65, count: 900_000)
        try bytes.write(to: root.appendingPathComponent("fixture.pmtiles"))
        let store = MapStore(rootDirectory: root)
        let head = try XCTUnwrap(store.pmtilesFileResponse(name: "fixture", rangeHeader: nil, head: true))
        XCTAssertEqual(head.headers["Content-Length"], "900000")
        XCTAssertTrue(head.data.isEmpty)
        XCTAssertNil(head.fileBody)
        let part = try XCTUnwrap(store.pmtilesFileResponse(name: "fixture", rangeHeader: "bytes=10-800000"))
        XCTAssertEqual(part.statusCode, 206)
        XCTAssertTrue(part.data.isEmpty)
        let stream = try XCTUnwrap(part.fileBody)
        var count = 0
        while let chunk = try stream.nextChunk() {
            XCTAssertLessThanOrEqual(chunk.count, 256 * 1024)
            count += chunk.count
        }
        XCTAssertEqual(count, 799991)
    }
}
