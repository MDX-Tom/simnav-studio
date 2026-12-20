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
        let compact = planner.navOverlayPayload(south: -1, west: 178, north: 1, east: -178, zoom: 4, compactAirways: true)
        XCTAssertEqual((compact["airway_rows"] as? [[Any]])?.first?.first as? String, "X1")
        XCTAssertEqual(try airway(), "X1")
        _ = try planner.importDatabasePayload(from: custom)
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
    }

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
