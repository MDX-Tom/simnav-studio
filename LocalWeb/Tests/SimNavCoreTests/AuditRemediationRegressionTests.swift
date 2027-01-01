import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import SimNavCore
#if canImport(SQLite3)
import SQLite3
#else
import CSQLite
#endif

final class AuditRemediationRegressionTests: XCTestCase {
    private let root = FileManager.default.temporaryDirectory
        .appendingPathComponent("SimNavAuditRegression-\(UUID().uuidString)", isDirectory: true)

    override func setUpWithError() throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    private func createSQLite(_ url: URL, sql: String) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(url.path, &db), SQLITE_OK)
        defer { sqlite3_close(db) }
        var errMsg: UnsafeMutablePointer<CChar>?
        let rc = sqlite3_exec(db, sql, nil, nil, &errMsg)
        if rc != SQLITE_OK {
            let message = errMsg.map { String(cString: $0) } ?? "SQLite error \(rc)"
            sqlite3_free(errMsg)
            XCTFail("SQLite exec failed: \(message)")
        }
    }

    private func createVectorMBTiles(at url: URL, tileZ: Int, tileX: Int, tileY: Int, tileBytes: Data) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        var db: OpaquePointer?
        XCTAssertEqual(sqlite3_open(url.path, &db), SQLITE_OK)
        defer { sqlite3_close(db) }
        let schema = """
        CREATE TABLE metadata (name TEXT, value TEXT);
        CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);
        INSERT INTO metadata VALUES ('name', 'vec-test'), ('format', 'pbf'), ('minzoom', '0'), ('maxzoom', '14');
        """
        XCTAssertEqual(sqlite3_exec(db, schema, nil, nil, nil), SQLITE_OK)

        let tmsRow = (1 << tileZ) - 1 - tileY
        var stmt: OpaquePointer?
        let insertSQL = "INSERT INTO tiles (zoom_level, tile_column, tile_row, tile_data) VALUES (?, ?, ?, ?);"
        XCTAssertEqual(sqlite3_prepare_v2(db, insertSQL, -1, &stmt, nil), SQLITE_OK)
        defer { sqlite3_finalize(stmt) }
        sqlite3_bind_int(stmt, 1, Int32(tileZ))
        sqlite3_bind_int(stmt, 2, Int32(tileX))
        sqlite3_bind_int(stmt, 3, Int32(tmsRow))
        tileBytes.withUnsafeBytes { raw in
            _ = sqlite3_bind_blob(stmt, 4, raw.baseAddress, Int32(tileBytes.count), unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        }
        XCTAssertEqual(sqlite3_step(stmt), SQLITE_DONE)
    }

    // 1. NaN / Infinity JSON safe filtering (sanitizeJSON + /nav-overlay)
    func testSanitizeJSONFiltersNonFiniteFloatsAndRouterSurvivesNonFiniteOverlay() throws {
        let dbURL = root.appendingPathComponent("nan.sqlite")
        try createSQLite(dbURL, sql: """
        CREATE TABLE tbl_header(current_airac TEXT, revision TEXT);
        INSERT INTO tbl_header VALUES ('9999', 'nan-test');
        CREATE TABLE tbl_airports(airport_identifier TEXT, airport_name TEXT, area_code TEXT, iata_ata_designator TEXT,
                                  airport_ref_latitude REAL, airport_ref_longitude REAL);
        INSERT INTO tbl_airports VALUES
            ('GOOD', 'Good Field', 'ZZ', 'GOD', 40.0, 116.0),
            ('PINF', 'Pos Inf Field', 'ZZ', 'INF', 9e999, 116.0),
            ('NINF', 'Neg Inf Field', 'ZZ', 'NIF', -9e999, 116.0);
        CREATE TABLE tbl_runways(airport_identifier TEXT, runway_identifier TEXT);
        CREATE TABLE tbl_enroute_waypoints(waypoint_identifier TEXT, waypoint_name TEXT, waypoint_type TEXT, area_code TEXT,
                                           waypoint_usage TEXT, waypoint_latitude REAL, waypoint_longitude REAL);
        INSERT INTO tbl_enroute_waypoints VALUES
            ('OKWP', 'Ok Waypoint', '', 'ZZ', '', 40.1, 116.1),
            ('BADW', 'Bad Inf', '', 'ZZ', '', 40.1, 9e999);
        CREATE TABLE tbl_enroute_airways(route_identifier TEXT, seqno INTEGER, waypoint_identifier TEXT, waypoint_latitude REAL,
                                         waypoint_longitude REAL, direction_restriction TEXT, outbound_course REAL,
                                         inbound_course REAL, area_code TEXT, icao_code TEXT, route_type TEXT);
        CREATE TABLE tbl_vhfnavaids(vor_identifier TEXT, vor_name TEXT, vor_latitude REAL, vor_longitude REAL);
        CREATE TABLE tbl_enroute_ndbnavaids(ndb_identifier TEXT, ndb_name TEXT, ndb_latitude REAL, ndb_longitude REAL);
        """)

        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: dbURL))
        let router = SimNavRuntimeRouter(plannerService: planner)

        let dirty: [String: Any] = [
            "nanDouble": Double.nan,
            "posInf": Double.infinity,
            "negInf": -Double.infinity,
            "nanFloat": Float.nan,
            "infFloat": Float.infinity,
            "nsNan": NSNumber(value: Double.nan),
            "nested": ["bad": Double.infinity, "ok": 42.5],
            "array": [1.0, Double.nan, -Double.infinity, "ok"]
        ]
        let sanitized = try XCTUnwrap(router.sanitizeJSON(dirty) as? [String: Any])
        XCTAssertTrue(JSONSerialization.isValidJSONObject(sanitized))
        let encoded = try JSONSerialization.data(withJSONObject: sanitized)
        let decoded = try XCTUnwrap(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        XCTAssertTrue(decoded["nanDouble"] is NSNull)
        XCTAssertTrue(decoded["posInf"] is NSNull)
        XCTAssertTrue(decoded["negInf"] is NSNull)
        XCTAssertTrue(decoded["nanFloat"] is NSNull)
        XCTAssertTrue(decoded["infFloat"] is NSNull)
        XCTAssertTrue(decoded["nsNan"] is NSNull)
        let nested = try XCTUnwrap(decoded["nested"] as? [String: Any])
        XCTAssertTrue(nested["bad"] is NSNull)
        XCTAssertEqual(nested["ok"] as? Double, 42.5)
        let array = try XCTUnwrap(decoded["array"] as? [Any])
        XCTAssertEqual(array.count, 4)
        XCTAssertTrue(array[1] is NSNull)
        XCTAssertTrue(array[2] is NSNull)

        let overlayResponse = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/nav-overlay",
            query: ["south": ["39"], "north": ["41"], "west": ["115"], "east": ["117"], "zoom": ["8"]]
        ))
        XCTAssertEqual(overlayResponse.status, 200)
        let overlay = try XCTUnwrap(JSONSerialization.jsonObject(with: overlayResponse.body) as? [String: Any])
        let airports = try XCTUnwrap(overlay["airports"] as? [[String: Any]])
        XCTAssertEqual(airports.compactMap { $0["ident"] as? String }, ["GOOD"])
        let waypoints = try XCTUnwrap(overlay["waypoints"] as? [[String: Any]])
        XCTAssertEqual(waypoints.compactMap { $0["ident"] as? String }, ["OKWP"])
    }

    // 2. ?limit=-1 clamping on /api/databases/list
    func testDatabaseListLimitNegativeAndExcessiveAreClamped() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let sql = try String(contentsOf: fixture, encoding: .utf8)
        let db1 = root.appendingPathComponent("db1.sqlite")
        let db2 = root.appendingPathComponent("db2.sqlite")
        try createSQLite(db1, sql: sql)
        try createSQLite(db2, sql: sql.replacingOccurrences(of: "'9999'", with: "'9998'"))

        let dataRoot = root.appendingPathComponent("data-root", isDirectory: true)
        let store = LocalDataStore(rootDirectory: dataRoot, bundledDatabaseURL: db1)
        _ = try store.importDatabase(from: db2)
        let router = SimNavRuntimeRouter(configuration: RuntimeConfiguration(
            dataRoot: dataRoot,
            bundledDatabaseURL: db1
        ))

        for badLimit in ["-1", "-999", "0"] {
            let response = router.handle(RuntimeRequest(
                method: "GET",
                path: "/api/databases/list",
                query: ["limit": [badLimit]]
            ))
            XCTAssertEqual(response.status, 200, "limit=\(badLimit) must not crash or fail")
            let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: response.body) as? [String: Any])
            let items = try XCTUnwrap(payload["items"] as? [[String: Any]])
            XCTAssertEqual(items.count, 1, "limit=\(badLimit) should clamp to at least 1")
            XCTAssertEqual(payload["file_count"] as? Int, 2)
        }

        let hugeResponse = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/databases/list",
            query: ["limit": ["99999"]]
        ))
        XCTAssertEqual(hugeResponse.status, 200)
        let hugePayload = try XCTUnwrap(JSONSerialization.jsonObject(with: hugeResponse.body) as? [String: Any])
        let hugeItems = try XCTUnwrap(hugePayload["items"] as? [[String: Any]])
        XCTAssertEqual(hugeItems.count, 2)
        XCTAssertEqual(hugePayload["file_count"] as? Int, 2)
    }

    // 3. Offline vector missing tile returns 204 No Content (empty body)
    // 4. SimNavGzipDecompressor + offline vector tile decompression strips Content-Encoding
    func testOfflineVectorMissingTileReturns204AndGzippedTileDecompresses() throws {
        let rawPayload = try XCTUnwrap(Data(
            base64Encoded: "U2ltTmF2VmVjdG9yVGlsZVBheWxvYWQtMDEyMzQ1Njc4OS1TaW1OYXZWZWN0b3JUaWxlUGF5bG9hZC0wMTIzNDU2Nzg5LVNpbU5hdlZlY3RvclRpbGVQYXlsb2FkLTAxMjM0NTY3ODktU2ltTmF2VmVjdG9yVGlsZVBheWxvYWQtMDEyMzQ1Njc4OS1TaW1OYXZWZWN0b3JUaWxlUGF5bG9hZC0wMTIzNDU2Nzg5LVNpbU5hdlZlY3RvclRpbGVQYXlsb2FkLTAxMjM0NTY3ODktU2ltTmF2VmVjdG9yVGlsZVBheWxvYWQtMDEyMzQ1Njc4OS1TaW1OYXZWZWN0b3JUaWxlUGF5bG9hZC0wMTIzNDU2Nzg5LVNpbU5hdlZlY3RvclRpbGVQYXlsb2FkLTAxMjM0NTY3ODktU2ltTmF2VmVjdG9yVGlsZVBheWxvYWQtMDEyMzQ1Njc4OS1TaW1OYXZWZWN0b3JUaWxlUGF5bG9hZC0wMTIzNDU2Nzg5LVNpbU5hdlZlY3RvclRpbGVQYXlsb2FkLTAxMjM0NTY3ODktGgVsYXllcggBEAI="
        ))
        let gzippedPayload = try XCTUnwrap(Data(
            base64Encoded: "H4sICAAAAAAC/3RpbGUucGJmAAvOzPVLLAtLTS7JLwrJzEkNSKzMyU9M0TUwNDI2MTUzt7DUDR5VMrBKpFhzEitTizgYBZgAxKrLxq8BAAA="
        ))
        let storedGzipPayload = try XCTUnwrap(Data(
            base64Encoded: "H4sIAAAAAAAA/wEPAPD/c3RvcmVkLXBiZi10aWxlXtm8WA8AAAA="
        ))

        // Direct unit verification of SimNavGzipDecompressor (both platform path and pure-Swift DEFLATE)
        XCTAssertEqual(SimNavGzipDecompressor.decompress(gzippedPayload), rawPayload)
        XCTAssertEqual(SimNavGzipDecompressor.decompress(storedGzipPayload), Data("stored-pbf-tile".utf8))
        XCTAssertNil(SimNavGzipDecompressor.decompress(Data([0x00, 0x01, 0x02])))
        XCTAssertNil(SimNavGzipDecompressor.decompress(gzippedPayload.prefix(12)))

        // Exercise pure-Swift RFC 1951 path directly on the deflate slices as well (guards Linux/Windows parity)
        let fnameOffset = 10 + "tile.pbf".utf8.count + 1
        let pureDynamic = gzippedPayload.withUnsafeBytes { raw -> Data? in
            let bytes = raw.bindMemory(to: UInt8.self)
            let slice = UnsafeBufferPointer(
                start: bytes.baseAddress?.advanced(by: fnameOffset),
                count: bytes.count - fnameOffset - 8
            )
            return SimNavGzipDecompressor.inflatePureSwift(slice)
        }
        XCTAssertEqual(pureDynamic, rawPayload)

        let pureStored = storedGzipPayload.withUnsafeBytes { raw -> Data? in
            let bytes = raw.bindMemory(to: UInt8.self)
            let slice = UnsafeBufferPointer(
                start: bytes.baseAddress?.advanced(by: 10),
                count: bytes.count - 10 - 8
            )
            return SimNavGzipDecompressor.inflatePureSwift(slice)
        }
        XCTAssertEqual(pureStored, Data("stored-pbf-tile".utf8))

        // End-to-end router check with a vector MBTiles archive containing a gzipped tile
        let dataRoot = root.appendingPathComponent("offline-root", isDirectory: true)
        let mbtilesURL = dataRoot.appendingPathComponent("MapOffline/vec-test.mbtiles")
        try createVectorMBTiles(at: mbtilesURL, tileZ: 5, tileX: 2, tileY: 3, tileBytes: gzippedPayload)

        let router = SimNavRuntimeRouter(configuration: RuntimeConfiguration(dataRoot: dataRoot))
        _ = router.handle(RuntimeRequest(
            method: "POST",
            path: "/api/offline-maps/select",
            body: try JSONSerialization.data(withJSONObject: ["name": "vec-test"])
        ))

        let hit = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/offline-maps/resource/vec-test/5/2/3.pbf"
        ))
        XCTAssertEqual(hit.status, 200)
        XCTAssertEqual(hit.headers["Content-Type"], "application/vnd.mapbox-vector-tile")
        XCTAssertNil(hit.headers["Content-Encoding"], "Decompressed local PBF must not keep Content-Encoding: gzip")
        XCTAssertEqual(hit.body, rawPayload)

        let missNamed = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/offline-maps/resource/vec-test/5/1/1.pbf"
        ))
        XCTAssertEqual(missNamed.status, 204)
        XCTAssertTrue(missNamed.body.isEmpty)
        XCTAssertEqual(missNamed.headers["X-Offline-Map"], "MISS")

        let missActive = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/offline-maps/tile/5/1/1.pbf"
        ))
        XCTAssertEqual(missActive.status, 204)
        XCTAssertTrue(missActive.body.isEmpty)
    }

    // 5. SID/STAR route_type transition stitching order
    // 6. SID RW* waypoint is not misclassified as missed approach
    func testSIDAndSTARRouteTypeStitchingAndSIDRunwayNotMissedApproach() throws {
        let dbURL = root.appendingPathComponent("procedures.sqlite")
        let procedureSchema = """
        CREATE TABLE tbl_header(current_airac TEXT, revision TEXT);
        INSERT INTO tbl_header VALUES ('9999', 'proc-test');
        CREATE TABLE tbl_airports(airport_identifier TEXT, airport_name TEXT, area_code TEXT, iata_ata_designator TEXT,
                                  airport_ref_latitude REAL, airport_ref_longitude REAL);
        INSERT INTO tbl_airports VALUES ('ZTEST', 'Procedure Field', 'ZZ', 'ZTS', 40.0, 116.0);
        CREATE TABLE tbl_runways(airport_identifier TEXT, runway_identifier TEXT);
        CREATE TABLE tbl_enroute_waypoints(waypoint_identifier TEXT, waypoint_name TEXT, waypoint_type TEXT, area_code TEXT,
                                           waypoint_usage TEXT, waypoint_latitude REAL, waypoint_longitude REAL);
        CREATE TABLE tbl_enroute_airways(route_identifier TEXT, seqno INTEGER, waypoint_identifier TEXT, waypoint_latitude REAL,
                                         waypoint_longitude REAL, direction_restriction TEXT, outbound_course REAL,
                                         inbound_course REAL, area_code TEXT, icao_code TEXT, route_type TEXT);
        CREATE TABLE tbl_vhfnavaids(vor_identifier TEXT, vor_name TEXT, vor_latitude REAL, vor_longitude REAL);
        CREATE TABLE tbl_enroute_ndbnavaids(ndb_identifier TEXT, ndb_name TEXT, ndb_latitude REAL, ndb_longitude REAL);
        CREATE TABLE tbl_sids(
            airport_identifier TEXT, procedure_identifier TEXT, transition_identifier TEXT, seqno INTEGER,
            waypoint_identifier TEXT, waypoint_latitude REAL, waypoint_longitude REAL,
            waypoint_description_code TEXT, turn_direction TEXT, rnp REAL,
            path_termination TEXT, route_type TEXT, magnetic_course REAL, route_distance_holding_distance_time REAL,
            distance_time TEXT, altitude_description TEXT, altitude1 REAL, altitude2 REAL,
            transition_altitude REAL, speed_limit_description TEXT, speed_limit REAL, vertical_angle REAL,
            arc_radius REAL, theta REAL, rho REAL, center_waypoint TEXT,
            center_waypoint_latitude REAL, center_waypoint_longitude REAL
        );
        CREATE TABLE tbl_stars(
            airport_identifier TEXT, procedure_identifier TEXT, transition_identifier TEXT, seqno INTEGER,
            waypoint_identifier TEXT, waypoint_latitude REAL, waypoint_longitude REAL,
            waypoint_description_code TEXT, turn_direction TEXT, rnp REAL,
            path_termination TEXT, route_type TEXT, magnetic_course REAL, route_distance_holding_distance_time REAL,
            distance_time TEXT, altitude_description TEXT, altitude1 REAL, altitude2 REAL,
            transition_altitude REAL, speed_limit_description TEXT, speed_limit REAL, vertical_angle REAL,
            arc_radius REAL, theta REAL, rho REAL, center_waypoint TEXT,
            center_waypoint_latitude REAL, center_waypoint_longitude REAL
        );
        -- SID common (route_type 2)
        INSERT INTO tbl_sids VALUES
            ('ZTEST','DEP1','ALL',10,'CMN1',40.10,116.10,'','',NULL,'TF','2',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL),
            ('ZTEST','DEP1','ALL',20,'CMN2',40.20,116.20,'','',NULL,'TF','2',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL),
        -- SID runway transition (route_type 1 -> must precede common; includes RW36R)
            ('ZTEST','DEP1','RW36R',10,'RW36R',40.00,116.00,'','',NULL,'IF','1',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL),
            ('ZTEST','DEP1','RW36R',20,'DEP01',40.05,116.05,'','',NULL,'TF','1',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL),
        -- SID enroute transition (route_type 3 -> must follow common)
            ('ZTEST','DEP1','ENRT1',10,'ENR01',40.30,116.30,'','',NULL,'TF','3',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL),
            ('ZTEST','DEP1','ENRT1',20,'ENR02',40.40,116.40,'','',NULL,'TF','3',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL);

        -- STAR common (route_type 5)
        INSERT INTO tbl_stars VALUES
            ('ZTEST','ARR1','ALL',10,'STAR1',39.80,115.80,'','',NULL,'TF','5',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL),
            ('ZTEST','ARR1','ALL',20,'STAR2',39.90,115.90,'','',NULL,'TF','5',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL),
        -- STAR enroute transition (route_type 4 -> must precede common)
            ('ZTEST','ARR1','INB1',10,'IN01',39.60,115.60,'','',NULL,'IF','4',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL),
            ('ZTEST','ARR1','INB1',20,'IN02',39.70,115.70,'','',NULL,'TF','4',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL),
        -- STAR runway transition (route_type 6 -> must follow common)
            ('ZTEST','ARR1','RW18L',10,'FIN01',39.95,115.95,'','',NULL,'TF','6',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL),
            ('ZTEST','ARR1','RW18L',20,'RW18L',40.00,116.00,'','',NULL,'TF','6',NULL,NULL,'','',NULL,NULL,NULL,'',NULL,NULL,NULL,NULL,NULL,'',NULL,NULL);
        """
        try createSQLite(dbURL, sql: procedureSchema)

        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: dbURL))

        // SID runway transition (route_type 1) precedes common AND RW36R does not trigger missed_path
        let sidRunway = planner.procedurePayload(type: "sid", airport: "ZTEST", procedure: "DEP1", transition: "RW36R")
        let sidRunwayIdents = (sidRunway["items"] as? [[String: Any]] ?? []).compactMap { $0["waypoint_identifier"] as? String }
        XCTAssertEqual(sidRunwayIdents, ["RW36R", "DEP01", "CMN1", "CMN2"])
        let sidMissed = try XCTUnwrap(sidRunway["missed_path"] as? [[String: Any]])
        let sidPrimary = try XCTUnwrap(sidRunway["primary_path"] as? [[String: Any]])
        XCTAssertTrue(sidMissed.isEmpty, "SID RW* waypoint must never split departure path into missed_path")
        XCTAssertEqual(sidPrimary.count, 4)

        // SID enroute transition (route_type 3) follows common
        let sidEnroute = planner.procedurePayload(type: "sid", airport: "ZTEST", procedure: "DEP1", transition: "ENRT1")
        let sidEnrouteIdents = (sidEnroute["items"] as? [[String: Any]] ?? []).compactMap { $0["waypoint_identifier"] as? String }
        XCTAssertEqual(sidEnrouteIdents, ["CMN1", "CMN2", "ENR01", "ENR02"])

        // STAR enroute transition (route_type 4) precedes common
        let starEnroute = planner.procedurePayload(type: "star", airport: "ZTEST", procedure: "ARR1", transition: "INB1")
        let starEnrouteIdents = (starEnroute["items"] as? [[String: Any]] ?? []).compactMap { $0["waypoint_identifier"] as? String }
        XCTAssertEqual(starEnrouteIdents, ["IN01", "IN02", "STAR1", "STAR2"])

        // STAR runway transition (route_type 6) follows common
        let starRunway = planner.procedurePayload(type: "star", airport: "ZTEST", procedure: "ARR1", transition: "RW18L")
        let starRunwayIdents = (starRunway["items"] as? [[String: Any]] ?? []).compactMap { $0["waypoint_identifier"] as? String }
        XCTAssertEqual(starRunwayIdents, ["STAR1", "STAR2", "FIN01", "RW18L"])

        // A missing named branch is not equivalent to selecting the common leg.
        let missing = planner.procedurePayload(type: "sid", airport: "ZTEST", procedure: "DEP1", transition: "RW18L")
        XCTAssertEqual((missing["items"] as? [[String: Any]])?.count, 0)
        let preview = planner.procedurePreviewPayload(type: "star", airport: "ZTEST", selections: [
            ["procedure_identifier": "ARR1", "transition_identifier": "INB2"],
            ["procedure_identifier": "ARR1", "transition_identifier": "ALL"],
        ])
        let choices = try XCTUnwrap(preview["procedures"] as? [[String: Any]])
        XCTAssertEqual(choices.compactMap { $0["transition_identifier"] as? String }, ["ALL"])
    }

    func testStandaloneDCTIsExplicitPointToPointAndNotAutoRouting() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let db = root.appendingPathComponent("direct.sqlite")
        try createSQLite(db, sql: String(contentsOf: fixture, encoding: .utf8) + """
            INSERT INTO tbl_airports VALUES ('NEXT','Next','ZZ','NXT',0,-179);
            """)
        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: db))
        let router = SimNavRuntimeRouter(plannerService: planner)
        for route in ["DCT", "  dCt\t\n"] {
            let response = router.handle(RuntimeRequest(
                method: "POST", path: "/api/route/resolve", headers: ["Content-Type": "application/json"],
                body: try JSONSerialization.data(withJSONObject: ["departure": "TEST", "arrival": "NEXT", "route": route])
            ))
            XCTAssertEqual(response.status, 200)
            let result = try XCTUnwrap(JSONSerialization.jsonObject(with: response.body) as? [String: Any])
            XCTAssertNil(result["error"])
            XCTAssertEqual(result["generated"] as? Bool, false)
            XCTAssertEqual(result["route_display"] as? String, "DCT")
            XCTAssertEqual((result["selected_procedures"] as? [String: Any])?.count, 0)
            XCTAssertEqual((result["points"] as? [[String: Any]])?.compactMap { $0["ident"] as? String }, ["TEST", "NEXT"])
            let segments = try XCTUnwrap(result["segments"] as? [String: [[String: Any]]])
            XCTAssertEqual(segments["enroute"]?.count, 0)
            XCTAssertEqual(segments["departure"]?.count, 2)
            XCTAssertEqual(segments["arrival"]?.count, 2)
            let legs = try XCTUnwrap(result["legs"] as? [[String: Any]])
            XCTAssertEqual(legs.count, 1)
            XCTAssertEqual(legs.first?["type"] as? String, "direct")
            XCTAssertEqual(legs.first?["entry"] as? String, "TEST")
            XCTAssertEqual(legs.first?["exit"] as? String, "NEXT")
            XCTAssertEqual(navDouble(result["distance_nm"]) ?? 0, 120.08, accuracy: 0.01)
            XCTAssertEqual(navDouble(legs.first?["distance_nm"]), navDouble(result["distance_nm"]))
        }
        for invalid in ["DCT WEST", "DCT XXX", "EAST DCT"] {
            XCTAssertNotNil(planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: invalid)["error"])
        }
        XCTAssertEqual(planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: "")["generated"] as? Bool, true)
    }

    func testManualAirwayKeepsSelectedDatelineChainAndDirection() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let sql = try String(contentsOf: fixture, encoding: .utf8) + """
            UPDATE tbl_airports SET airport_ref_longitude = 178;
            INSERT INTO tbl_airports VALUES ('NEXT','Next','ZZ','NXT',0,-178);
            INSERT INTO tbl_enroute_waypoints VALUES
                ('EAST','Other East','','AA','',0,5), ('WEST','Other West','','AA','',0,6);
            DELETE FROM tbl_enroute_airways;
            """
        for (localStart, otherStart) in [(1001, 1), (1, 1001), (1, 1)] {
            for restriction in ["", "F", "B"] {
                let local = """
                    ('X1',\(localStart),'EAST',0,179,'',90,90,'ZZ','ZZ',''),
                    ('X1',\(localStart+1),'WEST',0,-179,'\(restriction)',90,90,'ZZ','ZZ','')
                    """
                let other = """
                    ('X1',\(otherStart),'EAST',0,5,'',90,90,'AA','AA',''),
                    ('X1',\(otherStart+1),'WEST',0,6,'',90,90,'AA','AA','')
                    """
                for rows in [[local, other], [other, local]] {
                    let db = root.appendingPathComponent("\(UUID().uuidString).sqlite")
                    try createSQLite(db, sql: sql + "INSERT INTO tbl_enroute_airways VALUES \(rows.joined(separator: ","));")
                    let planner = PlannerService(dataStore: LocalDataStore(databaseURL: db))
                    for forward in [true, false] {
                        let plan = planner.routeResolvePayload(
                            departure: forward ? "TEST" : "NEXT", arrival: forward ? "NEXT" : "TEST",
                            route: forward ? "EAST X1 WEST" : "WEST X1 EAST"
                        )
                        if restriction == (forward ? "B" : "F") {
                            XCTAssertNotNil(plan["error"], "A legal namesake cannot replace a prohibited local leg")
                            continue
                        }
                        XCTAssertNil(plan["error"])
                        XCTAssertEqual(navDouble(plan["distance_nm"]) ?? 0, 240.16, accuracy: 0.02)
                        let points = plan["points"] as? [[String: Any]] ?? []
                        XCTAssertEqual(points.compactMap { navDouble($0["lon"]) },
                                       forward ? [178, 179, -179, -178] : [-178, -179, 179, 178])
                        let legs = plan["legs"] as? [[String: Any]]
                        XCTAssertEqual(legs?.last?["direction"] as? String, restriction.isEmpty ? "U" : "F")
                    }
                }
            }
        }
    }

    func testAirwayRepeatedFixesAndTrackUseTheConnectedSection() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let db = root.appendingPathComponent("repeated.sqlite")
        try createSQLite(db, sql: String(contentsOf: fixture, encoding: .utf8) + """
            UPDATE tbl_airports SET airport_ref_longitude = 178;
            INSERT INTO tbl_airports VALUES ('NEXT','Next','ZZ','NXT',0,-178);
            UPDATE tbl_enroute_airways SET seqno = seqno + 1000;
            INSERT INTO tbl_enroute_airways VALUES
                ('X1',1,'EAST',0,5,'',90,90,'ZZ','ZZ',''),
                ('X1',2,'WEST',0,6,'F',90,90,'ZZ','ZZ',''),
                ('X1',1000,'EAST',2,178,'',90,90,'ZZ','ZZ',''),
                ('X1',1003,'WEST',2,-178,'F',90,90,'ZZ','ZZ',''),
                ('Y2',1,'WEST',2,-178,'',90,90,'ZZ','ZZ',''),
                ('Y2',2,'FINAL',2,-177,'F',90,90,'ZZ','ZZ',''),
                ('Y2',1001,'WEST',0,-179,'',90,90,'ZZ','ZZ',''),
                ('Y2',1002,'FINAL',0,-178,'',90,90,'ZZ','ZZ','');
            CREATE TABLE tbl_sids(airport_identifier TEXT, procedure_identifier TEXT, transition_identifier TEXT,
              seqno INTEGER, waypoint_identifier TEXT, waypoint_latitude REAL, waypoint_longitude REAL,
              path_termination TEXT, route_type TEXT);
            INSERT INTO tbl_sids VALUES ('TEST','REMOTE','ALL',1,'EAST',0,5,'TF','2');
            CREATE TABLE tbl_stars AS SELECT * FROM tbl_sids WHERE 0;
            INSERT INTO tbl_stars VALUES ('NEXT','REMOTE','ALL',1,'WEST',0,6,'TF','5');
            """)
        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: db))
        let manual = planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: "EAST X1 WEST Y2 FINAL")
        XCTAssertNil(manual["error"])
        XCTAssertEqual(navDouble(manual["distance_nm"]) ?? 0, 240.16, accuracy: 0.02)
        let track = planner.trackMatchPayload(departure: "TEST", arrival: "NEXT", trackPoints: [
            ["lat": 0, "lon": 179], ["lat": 0, "lon": -179]
        ])
        XCTAssertNil(track["error"], "\(String(describing: track["error"]))")
        XCTAssertEqual(navDouble(track["distance_nm"]) ?? 0, 240.16, accuracy: 0.02)
        let selected = try XCTUnwrap(track["selected_procedures"] as? [String: Any])
        XCTAssertNil(selected["sid"])
        XCTAssertNil(selected["star"])
        let leg = try XCTUnwrap((track["legs"] as? [[String: Any]])?.first)
        XCTAssertEqual(leg["direction"] as? String, "U")
        XCTAssertNil(leg["entry_point"])
        XCTAssertNil(leg["exit_point"])
    }

    func testManualAirwayUsesPublishedNDBOfSameRegionalVORPair() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let db = root.appendingPathComponent("paired-navaids.sqlite")
        try createSQLite(db, sql: String(contentsOf: fixture, encoding: .utf8) + """
            INSERT INTO tbl_airports VALUES ('NEXT','Next','ZZ','NXT',0,-179);
            ALTER TABLE tbl_vhfnavaids ADD COLUMN id TEXT;
            ALTER TABLE tbl_vhfnavaids ADD COLUMN icao_code TEXT;
            ALTER TABLE tbl_vhfnavaids ADD COLUMN area_code TEXT;
            ALTER TABLE tbl_enroute_ndbnavaids ADD COLUMN id TEXT;
            ALTER TABLE tbl_enroute_ndbnavaids ADD COLUMN icao_code TEXT;
            ALTER TABLE tbl_enroute_ndbnavaids ADD COLUMN area_code TEXT;
            ALTER TABLE tbl_enroute_airways ADD COLUMN id TEXT;
            INSERT INTO tbl_vhfnavaids VALUES ('PAIR','Station',0,179.011,'ZZPAIR','ZZ','ZZ');
            INSERT INTO tbl_enroute_ndbnavaids VALUES
                ('PAIR','Station',0,179,'ZZPAIR','ZZ','ZZ'),
                ('PAIR','Different station',0,5,'ZZPAIR','ZZ','ZZ'),
                ('PAIR','Station',0,179.022,'AAPAIR','AA','AA');
            INSERT INTO tbl_enroute_airways VALUES
                ('A1',1,'PAIR',0,179,'',90,90,'ZZ','ZZ','','tbl_enroute_ndbnavaids|ZZPAIR'),
                ('A1',2,'WEST',0,-179,'F',90,90,'ZZ','ZZ','',NULL),
                ('B2',1,'PAIR',0,179.022,'',90,90,'AA','AA','','tbl_enroute_ndbnavaids|AAPAIR'),
                ('B2',2,'WEST',0,-179,'',90,90,'AA','AA','',NULL),
                ('C3',1,'PAIR',0,179,'',90,90,'ZZ','ZZ','','tbl_enroute_ndbnavaids|ZZPAIR'),
                ('C3',2,'WEST',0,-179,'F',90,90,'ZZ','ZZ','',NULL),
                ('C3',1001,'PAIR',0,179.011,'',90,90,'ZZ','ZZ','','tbl_vhfnavaids|ZZPAIR'),
                ('C3',1002,'WEST',0,-179,'B',90,90,'ZZ','ZZ','',NULL),
                ('D4',1,'PAIR',0,5,'',90,90,'ZZ','ZZ','','tbl_enroute_ndbnavaids|ZZPAIR'),
                ('D4',2,'WEST',0,6,'',90,90,'ZZ','ZZ','',NULL);
            """)
        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: db))
        let direct = planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: "PAIR")
        XCTAssertEqual((direct["points"] as? [[String: Any]])?.dropFirst().first?["kind"] as? String, "vor")
        let plan = planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: "PAIR A1 WEST")
        XCTAssertNil(plan["error"])
        XCTAssertEqual((plan["points"] as? [[String: Any]])?.compactMap { navDouble($0["lon"]) }, [179, 179, -179, -179])
        XCTAssertEqual((plan["legs"] as? [[String: Any]])?.last?["direction"] as? String, "F")
        XCTAssertNotNil(planner.routeResolvePayload(departure: "NEXT", arrival: "TEST", route: "WEST A1 PAIR")["error"])
        XCTAssertNotNil(planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: "PAIR B2 WEST")["error"])
        XCTAssertNotNil(planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: "PAIR C3 WEST")["error"])
        XCTAssertNotNil(planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: "PAIR D4 WEST")["error"])
        let via = planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: "WEST DCT PAIR A1 WEST")
        let directLeg = (via["legs"] as? [[String: Any]])?.first { navString($0["type"]) == "direct" }
        XCTAssertEqual(navDouble(directLeg?["distance_nm"]) ?? 0, 120.08, accuracy: 0.01)
    }

    func testAirwayCommonEntrySelectsExitConnectedToDestinationRegardlessOfOrder() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let sql = try String(contentsOf: fixture, encoding: .utf8)
        for order in [0, 1000] {
            let db = root.appendingPathComponent("equal-entry-\(order).sqlite")
            try createSQLite(db, sql: sql + """
                INSERT INTO tbl_airports VALUES ('NEXT','Next','ZZ','NXT',0,-178);
                DELETE FROM tbl_enroute_airways;
                INSERT INTO tbl_enroute_airways VALUES
                    ('X1',\(order + 1),'EAST',0,179,'',90,90,'ZZ','ZZ',''),
                    ('X1',\(order + 2),'WEST',0,178,'',90,90,'ZZ','ZZ',''),
                    ('X1',\(1001 - order),'EAST',0,179,'',90,90,'ZZ','ZZ',''),
                    ('X1',\(1002 - order),'WEST',0,-179,'F',90,90,'ZZ','ZZ','');
                """)
            let planner = PlannerService(dataStore: LocalDataStore(databaseURL: db))
            let plan = planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: "EAST X1 WEST")
            XCTAssertEqual(navDouble(plan["distance_nm"]) ?? 0, 180.12, accuracy: 0.02)
            XCTAssertEqual((plan["legs"] as? [[String: Any]])?.last?["direction"] as? String, "F")
        }
    }

    func testAirwayRetainsDistinctConsecutiveNamesakesAndRequiresLegalContinuation() throws {
        let fixture = try XCTUnwrap(Bundle.module.resourceURL).appendingPathComponent("Fixtures/Synthetic.sql")
        let db = root.appendingPathComponent("continuation.sqlite")
        try createSQLite(db, sql: String(contentsOf: fixture, encoding: .utf8) + """
            INSERT INTO tbl_airports VALUES ('NEXT','Next','ZZ','NXT',0,-177);
            INSERT INTO tbl_enroute_airways VALUES
                ('X1',3,'WEST',0,-178,'F',90,90,'ZZ','ZZ',''),
                ('Y2',1,'WEST',0,-179,'',90,90,'ZZ','ZZ',''),
                ('Y2',2,'DONE',0,-177,'B',90,90,'ZZ','ZZ',''),
                ('Y2',1001,'WEST',0,-178,'',90,90,'ZZ','ZZ',''),
                ('Y2',1002,'DONE',0,-177,'F',90,90,'ZZ','ZZ','');
            """)
        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: db))
        let plan = planner.routeResolvePayload(departure: "TEST", arrival: "NEXT", route: "EAST X1 WEST Y2 DONE")
        XCTAssertNil(plan["error"])
        let points = try XCTUnwrap(plan["points"] as? [[String: Any]])
        let west = points.filter { navString($0["ident"]) == "WEST" }
        XCTAssertEqual(west.compactMap { navDouble($0["lon"]) }, [-179, -178])
        let legs = try XCTUnwrap(plan["legs"] as? [[String: Any]])
        XCTAssertEqual(legs.compactMap { $0["direction"] as? String }, ["mixed", "F"])
    }

    // 7. Cross-180° antimeridian distance calculation
    func testCrossAntimeridianDistanceToSegmentNM() throws {
        let planner = PlannerService(dataStore: LocalDataStore(rootDirectory: root))

        // Segment crosses 180° from +179.5 to -179.5 along equator; point at (0, -179.9) lies right on it.
        let onSegment = planner.distanceToSegmentNM(
            lat: 0.0,
            lon: -179.9,
            start: ["lat": 0.0, "lon": 179.5],
            end: ["lat": 0.0, "lon": -179.5]
        )
        XCTAssertLessThan(onSegment, 0.01)

        // Point 0.5° north of the cross-dateline segment should be ~30 NM away, not ~21,600 NM.
        let halfDegreeNorth = planner.distanceToSegmentNM(
            lat: 0.5,
            lon: 179.9,
            start: ["lat": 0.0, "lon": 179.5],
            end: ["lat": 0.0, "lon": -179.5]
        )
        XCTAssertEqual(halfDegreeNorth, 30.0, accuracy: 0.2)

        // Reversed segment direction (-179.5 -> +179.5) with point on positive side (+179.9).
        let reversed = planner.distanceToSegmentNM(
            lat: 0.0,
            lon: 179.9,
            start: ["lat": 0.0, "lon": -179.5],
            end: ["lat": 0.0, "lon": 179.5]
        )
        XCTAssertLessThan(reversed, 0.01)
    }

    // 8. OnlineTileCache evicts oldest pending tiles first on queue overflow (> 384)
    func testOnlineTileCacheEvictsOldestPendingTilesFirstOnOverflow() throws {
        EvictionOrderTileURLProtocol.reset()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [EvictionOrderTileURLProtocol.self]
        config.httpMaximumConnectionsPerHost = 8
        let cache = SimNavOnlineTileCache(
            rootDirectory: root.appendingPathComponent("tile-cache", isDirectory: true),
            sessionConfiguration: config
        )
        defer {
            EvictionOrderTileURLProtocol.releaseGate()
            _ = cache.clearPayload()
        }

        // Enqueue 398 distinct visible tiles while the 8 active workers are blocked on the gate.
        // Jobs 8..<398 sit queued, so 14 oldest waiting jobs must be evicted.
        let totalTiles = 398
        for x in 0..<totalTiles {
            _ = cache.tile(
                providerKey: "openstreetmap",
                z: 10,
                x: x,
                y: 10,
                waitForDownload: 0,
                demandGeneration: 1,
                consumer: "eviction-test",
                priority: .visible
            )
            // Let the first 8 workers enter startLoading() before flooding the rest of the queue.
            if x == 7 {
                XCTAssertTrue(EvictionOrderTileURLProtocol.waitForActiveWorkers(count: 8, timeout: 2.0))
            }
        }

        let statusBeforeRelease = cache.statusPayload()
        XCTAssertEqual(statusBeforeRelease["active_count"] as? Int, 8)
        XCTAssertEqual(statusBeforeRelease["pending_count"] as? Int, 384)
        XCTAssertEqual(statusBeforeRelease["cancelled_overflow_count"] as? Int, totalTiles - 384)

        EvictionOrderTileURLProtocol.releaseGate()

        // Observe the original jobs without re-enqueuing missing tiles during the check.
        let deadline = Date().addingTimeInterval(6)
        while Date() < deadline, cache.statusPayload()["pending_count"] as? Int != 0 {
            Thread.sleep(forTimeInterval: 0.05)
        }
        XCTAssertEqual(cache.statusPayload()["successful_download_count"] as? Int, 384)
        for x in 392..<totalTiles {
            guard case .hit = cache.cachedTile(providerKey: "openstreetmap", z: 10, x: x, y: 10) else {
                return XCTFail("Newest queued tile \(x) did not survive overflow")
            }
        }

        // The first eight were already active. Only the next fourteen should be absent.
        let requestedX = EvictionOrderTileURLProtocol.requestedTileXs
        XCTAssertEqual(Set(0..<totalTiles).subtracting(requestedX), Set(8..<22))
    }
}

private final class EvictionOrderTileURLProtocol: URLProtocol {
    static let tileData = Data(
        base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg=="
    )!
    private static let gate = NSCondition()
    private static var gateOpen = false
    private static var pending: [EvictionOrderTileURLProtocol] = []
    private static var requested = Set<Int>()

    static var requestedTileXs: Set<Int> {
        gate.lock()
        defer { gate.unlock() }
        return requested
    }

    static func reset() {
        gate.lock()
        defer { gate.unlock() }
        gateOpen = false
        pending.removeAll()
        requested.removeAll()
    }

    static func waitForActiveWorkers(count: Int, timeout: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        gate.lock()
        defer { gate.unlock() }
        while pending.count < count {
            if !gate.wait(until: deadline) { break }
        }
        return pending.count >= count
    }

    static func releaseGate() {
        gate.lock()
        gateOpen = true
        let waiting = pending
        pending.removeAll()
        gate.unlock()
        waiting.forEach { $0.respond() }
    }

    override class func canInit(with request: URLRequest) -> Bool {
        request.url?.host == "tile.openstreetmap.org"
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        // FoundationNetworking can serialize protocol starts on the session
        // queue. Hold responses, not that queue, while filling the cache.
        Self.gate.lock()
        if let url = request.url, let x = Int(url.deletingLastPathComponent().lastPathComponent) {
            Self.requested.insert(x)
        }
        let ready = Self.gateOpen
        if !ready {
            Self.pending.append(self)
            Self.gate.broadcast()
        }
        Self.gate.unlock()
        if ready { respond() }
    }

    private func respond() {
        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "image/png"]
        )!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Self.tileData)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {
        Self.gate.lock()
        Self.pending.removeAll { $0 === self }
        Self.gate.unlock()
    }
}
