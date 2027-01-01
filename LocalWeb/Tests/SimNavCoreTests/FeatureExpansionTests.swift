import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif
import XCTest
@testable import SimNavCore
#if canImport(SQLite3)
import SQLite3
#else
import CSQLite
#endif

final class FeatureExpansionTests: XCTestCase {
    func testAirportDetectUsesObservedRunwayLegWithoutCourse() throws {
        let db = root.appendingPathComponent("runways.sqlite")
        try createSQLite(db, sql: """
            CREATE TABLE tbl_airports(airport_identifier TEXT, airport_ref_latitude REAL, airport_ref_longitude REAL);
            INSERT INTO tbl_airports VALUES ('TEST', 30, 105);
            CREATE TABLE tbl_runways(airport_identifier TEXT, runway_identifier TEXT, runway_true_bearing REAL,
                                     runway_latitude REAL, runway_longitude REAL);
            INSERT INTO tbl_runways VALUES ('TEST','RW09L',90,30.02,105), ('TEST','RW09R',90,30,105),
                                           ('TEST','RW27L',270,30,105.025), ('TEST','RW27R',270,30.02,105.025);
            """)
        let router = SimNavRuntimeRouter(plannerService: PlannerService(dataStore: LocalDataStore(databaseURL: db)))
        let body: [String: Any] = [
            "start_lat": 30.02, "start_lon": 105, "end_lat": 30.02, "end_lon": 105.025,
            "start_track": [["lat": 30, "lon": 105, "time": 100], ["lat": 30, "lon": 105.005, "time": 110]],
            "end_track": [["lat": 30, "lon": 105.03, "time": 200], ["lat": 30, "lon": 105.025, "time": 210]]
        ]
        let request = RuntimeRequest(method: "POST", path: "/api/airport/detect",
                                     body: try JSONSerialization.data(withJSONObject: body))
        let response = router.handle(request)
        let data = try XCTUnwrap(JSONSerialization.jsonObject(with: response.body) as? [String: [String: Any]])
        XCTAssertEqual(data["departure"]?["runway"] as? String, "RW09R")
        XCTAssertEqual(data["arrival"]?["runway"] as? String, "RW27L")
    }

    private let root = FileManager.default.temporaryDirectory
        .appendingPathComponent("SimNavFeatureExpansion-\(UUID().uuidString)", isDirectory: true)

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

    // 1. METAR & SimBrief parameter validation, offline graceful fallback, and success parsing
    func testTrackEndpointLongitudeEnvelopeAtPolesAndDateline() throws {
        let db = root.appendingPathComponent("polar.sqlite")
        try createSQLite(db, sql: """
            CREATE TABLE tbl_airports(airport_identifier TEXT, iata_ata_designator TEXT, airport_name TEXT,
                airport_ref_latitude REAL, airport_ref_longitude REAL, elevation REAL);
            INSERT INTO tbl_airports VALUES ('P001','','Polar',89.95,150,20),('D001','','Date',5,-179.94,10);
            """)
        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: db))
        let result = planner.detectTrackEndpointsPayload(startLat: 89.95, startLon: 0, startCourse: nil,
                                                         endLat: 5, endLon: 179.95, endCourse: nil)
        XCTAssertEqual((result["departure"] as? [String: Any])?["icao"] as? String, "P001")
        XCTAssertEqual((result["arrival"] as? [String: Any])?["icao"] as? String, "D001")
    }

    func testTrackEndpointAcceptsMinimalAirportAndRunwayTables() throws {
        let db = root.appendingPathComponent("minimal.sqlite")
        try createSQLite(db, sql: """
            CREATE TABLE tbl_airports(airport_identifier TEXT, airport_ref_latitude REAL, airport_ref_longitude REAL);
            INSERT INTO tbl_airports VALUES ('TEST', 30, 105);
            CREATE TABLE tbl_runways(airport_identifier TEXT, runway_identifier TEXT, runway_true_bearing REAL);
            INSERT INTO tbl_runways VALUES ('TEST', 'RW01', 10);
            """)
        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: db))
        let result = planner.detectTrackEndpointsPayload(startLat: 30, startLon: 105, startCourse: 10,
                                                         endLat: 30, endLon: 105, endCourse: nil)
        let departure = result["departure"] as? [String: Any]
        XCTAssertEqual(departure?["icao"] as? String, "TEST")
        XCTAssertEqual(departure?["runway"] as? String, "RW01")
        XCTAssertNil((result["arrival"] as? [String: Any])?["runway"])
    }

    func testMetarAndSimBriefValidationOfflineFallbackAndParsing() throws {
        FeatureExpansionURLProtocol.reset()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [FeatureExpansionURLProtocol.self]
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }

        let proxy = SimNavWeatherProxy(session: session)
        let router = SimNavRuntimeRouter(
            plannerService: PlannerService(dataStore: LocalDataStore(rootDirectory: root)),
            weatherProxy: proxy
        )

        // Invalid METAR ICAO codes are rejected cleanly without touching upstream
        for badICAO in ["", "ZB", "ZBAA1", "ZB!A"] {
            let resp = router.handle(RuntimeRequest(
                method: "GET",
                path: "/api/weather/metar",
                query: ["icao": [badICAO]]
            ))
            XCTAssertEqual(resp.status, 200)
            let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: resp.body) as? [String: Any])
            XCTAssertEqual(obj["available"] as? Bool, false)
            XCTAssertFalse((obj["error"] as? String ?? "").isEmpty)
        }

        // Invalid SimBrief usernames are rejected cleanly without touching upstream
        for badUser in ["", "bad user!", "pilot@home", String(repeating: "a", count: 65)] {
            let resp = router.handle(RuntimeRequest(
                method: "GET",
                path: "/api/simbrief/ofp",
                query: ["username": [badUser]]
            ))
            XCTAssertEqual(resp.status, 200)
            let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: resp.body) as? [String: Any])
            XCTAssertEqual(obj["available"] as? Bool, false)
            XCTAssertFalse((obj["error"] as? String ?? "").isEmpty)
        }
        XCTAssertEqual(FeatureExpansionURLProtocol.requestCount, 0)

        // Offline / transport failure returns HTTP 200 with available: false
        FeatureExpansionURLProtocol.configureOffline(true)
        let offlineMetar = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/weather/metar",
            query: ["icao": ["ZBAA"]]
        ))
        XCTAssertEqual(offlineMetar.status, 200)
        let offlineMetarObj = try XCTUnwrap(JSONSerialization.jsonObject(with: offlineMetar.body) as? [String: Any])
        XCTAssertEqual(offlineMetarObj["available"] as? Bool, false)
        XCTAssertEqual(offlineMetarObj["icao"] as? String, "ZBAA")

        let offlineOFP = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/simbrief/ofp",
            query: ["username": ["simpilot_01"]]
        ))
        XCTAssertEqual(offlineOFP.status, 200)
        let offlineOFPObj = try XCTUnwrap(JSONSerialization.jsonObject(with: offlineOFP.body) as? [String: Any])
        XCTAssertEqual(offlineOFPObj["available"] as? Bool, false)
        XCTAssertEqual(offlineOFPObj["username"] as? String, "simpilot_01")

        // Valid upstream METAR & SimBrief JSON (including lbs -> kg unit conversion and METAR cache hit)
        FeatureExpansionURLProtocol.configureOffline(false)
        let metarResp = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/weather/metar",
            query: ["icao": ["zbaa"]]
        ))
        XCTAssertEqual(metarResp.status, 200)
        let metarObj = try XCTUnwrap(JSONSerialization.jsonObject(with: metarResp.body) as? [String: Any])
        XCTAssertEqual(metarObj["available"] as? Bool, true)
        XCTAssertEqual(metarObj["icao"] as? String, "ZBAA")
        XCTAssertEqual(metarObj["wind_dir_deg"] as? Int, 350)
        XCTAssertEqual(metarObj["wind_speed_kt"] as? Int, 14)
        XCTAssertEqual(metarObj["wind_gust_kt"] as? Int, 22)
        XCTAssertEqual(metarObj["flight_category"] as? String, "VFR")
        XCTAssertTrue((metarObj["raw_metar"] as? String ?? "").contains("ZBAA"))
        XCTAssertTrue((metarObj["raw_taf"] as? String ?? "").contains("TAF ZBAA"))

        let requestsBeforeCacheHit = FeatureExpansionURLProtocol.requestCount
        let cachedMetarResp = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/weather/metar",
            query: ["icao": ["ZBAA"]]
        ))
        XCTAssertEqual(cachedMetarResp.status, 200)
        XCTAssertEqual(FeatureExpansionURLProtocol.requestCount, requestsBeforeCacheHit, "METAR should serve from 5-min cache")

        let ofpResp = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/simbrief/ofp",
            query: ["username": ["simpilot_01"]]
        ))
        XCTAssertEqual(ofpResp.status, 200)
        let ofpObj = try XCTUnwrap(JSONSerialization.jsonObject(with: ofpResp.body) as? [String: Any])
        XCTAssertEqual(ofpObj["available"] as? Bool, true)
        XCTAssertEqual(ofpObj["departure"] as? String, "ZBAA")
        XCTAssertEqual(ofpObj["arrival"] as? String, "ZULS")
        XCTAssertEqual(ofpObj["alternate"] as? String, "ZUUU")
        XCTAssertEqual(ofpObj["aircraft_icao"] as? String, "A320")
        XCTAssertEqual(ofpObj["cruise_altitude_ft"] as? Int, 37000)
        XCTAssertEqual(ofpObj["cost_index"] as? Int, 35)
        // 132277 lbs * 0.45359237 ~= 60000 kg
        XCTAssertEqual(try XCTUnwrap(ofpObj["zfw_kg"] as? Double), 60_000, accuracy: 2.0)
        // 22046 lbs * 0.45359237 ~= 10000 kg
        XCTAssertEqual(try XCTUnwrap(ofpObj["block_fuel_kg"] as? Double), 10_000, accuracy: 2.0)
    }

    // 2. TelemetryService loopback UDP (X-Plane DATA\0 + JSON) & HTTP Bridge + out-of-range rejection
    func testTelemetryServiceLoopbackUDPXPlaneJSONAndBridgeValidation() throws {
        let telemetry = TelemetryService()
        let router = SimNavRuntimeRouter(
            plannerService: PlannerService(dataStore: LocalDataStore(rootDirectory: root)),
            telemetryService: telemetry
        )
        defer {
            _ = telemetry.configure(enabled: false, clearTrail: true)
        }

        // Default state is inactive / not listening
        let initialState = telemetry.statePayload()
        XCTAssertEqual(initialState["listening"] as? Bool, false)
        XCTAssertEqual(initialState["connected"] as? Bool, false)

        // Bridge POST /telemetry/update rejects out-of-range coordinates
        for badBody in [
            ["lat": 95.0, "lon": 116.0],
            ["lat": 40.0, "lon": 185.0],
            ["lat": -91.0, "lon": 0.0]
        ] {
            let badResp = router.handle(RuntimeRequest(
                method: "POST",
                path: "/api/telemetry/update",
                headers: ["Content-Type": "application/json"],
                body: try JSONSerialization.data(withJSONObject: badBody)
            ))
            XCTAssertEqual(badResp.status, 400)
            let badObj = try XCTUnwrap(JSONSerialization.jsonObject(with: badResp.body) as? [String: Any])
            XCTAssertNotNil(badObj["error"])
        }

        // Valid bridge update succeeds and updates state
        let bridgeResp = router.handle(RuntimeRequest(
            method: "POST",
            path: "/api/telemetry/update",
            headers: ["Content-Type": "application/json"],
            body: try JSONSerialization.data(withJSONObject: [
                "lat": 40.08,
                "lon": 116.58,
                "altitude_ft": 3500,
                "heading_deg": 240,
                "ground_speed_kt": 220,
                "vertical_speed_fpm": 1800
            ])
        ))
        XCTAssertEqual(bridgeResp.status, 200)
        let bridgeObj = try XCTUnwrap(JSONSerialization.jsonObject(with: bridgeResp.body) as? [String: Any])
        XCTAssertEqual(bridgeObj["connected"] as? Bool, true)
        XCTAssertEqual(try XCTUnwrap(bridgeObj["lat"] as? Double), 40.08, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(bridgeObj["altitude_ft"] as? Double), 3500, accuracy: 1.0)

#if canImport(Darwin) || canImport(Glibc)
        // Find an available loopback UDP port and enable listener via /api/telemetry/config
        var boundPort: Int?
        for candidate in 49210...49260 {
            let cfgResp = router.handle(RuntimeRequest(
                method: "POST",
                path: "/api/telemetry/config",
                headers: ["Content-Type": "application/json"],
                body: try JSONSerialization.data(withJSONObject: [
                    "enabled": true,
                    "port": candidate,
                    "clear_trail": true
                ])
            ))
            let cfgObj = try XCTUnwrap(JSONSerialization.jsonObject(with: cfgResp.body) as? [String: Any])
            if cfgObj["listening"] as? Bool == true {
                boundPort = candidate
                break
            }
        }
        let port = try XCTUnwrap(boundPort, "Should bind an available loopback UDP port")

        // Send X-Plane DATA\0 packet (groups 3=speed, 4=vspeed, 17=heading, 20=lat/lon/alt)
        let xplanePacket = makeXPlaneDATAPacket(
            lat: 39.85,
            lon: 116.12,
            altitudeFt: 12500,
            headingDeg: 215,
            groundSpeedKt: 290,
            verticalSpeedFpm: 1400
        )
        try sendLoopbackUDP(port: UInt16(port), payload: xplanePacket)

        let xplaneDeadline = Date().addingTimeInterval(2.5)
        var gotXPlane = false
        while Date() < xplaneDeadline {
            let st = telemetry.statePayload()
            if let lat = st["lat"] as? Double, abs(lat - 39.85) < 0.01 {
                XCTAssertEqual(try XCTUnwrap(st["lon"] as? Double), 116.12, accuracy: 0.01)
                XCTAssertEqual(try XCTUnwrap(st["altitude_ft"] as? Double), 12500, accuracy: 5.0)
                XCTAssertEqual(try XCTUnwrap(st["heading_deg"] as? Double), 215, accuracy: 0.5)
                XCTAssertEqual(try XCTUnwrap(st["ground_speed_kt"] as? Double), 290, accuracy: 0.5)
                XCTAssertEqual(try XCTUnwrap(st["vertical_speed_fpm"] as? Double), 1400, accuracy: 5.0)
                gotXPlane = true
                break
            }
            Thread.sleep(forTimeInterval: 0.03)
        }
        XCTAssertTrue(gotXPlane, "TelemetryService must parse loopback UDP X-Plane DATA\\0 datagrams")

        // A different sender / JSON feed must not inherit the X-Plane trail.
        let jsonPacket = try JSONSerialization.data(withJSONObject: [
            "lat": 39.10,
            "lon": 115.40,
            "altitude_ft": 24000,
            "heading_deg": 230,
            "ground_speed_kt": 410,
            "vertical_speed_fpm": 800
        ])
        try sendLoopbackUDP(port: UInt16(port), payload: jsonPacket)

        let jsonDeadline = Date().addingTimeInterval(2.5)
        var gotJSON = false
        while Date() < jsonDeadline {
            let st = telemetry.statePayload()
            if let lat = st["lat"] as? Double, abs(lat - 39.10) < 0.01 {
                XCTAssertEqual(try XCTUnwrap(st["altitude_ft"] as? Double), 24000, accuracy: 1.0)
                let trail = try XCTUnwrap(st["trail"] as? [[Double]])
                XCTAssertEqual(trail, [[39.10, 115.40, 24000]])
                gotJSON = true
                break
            }
            Thread.sleep(forTimeInterval: 0.03)
        }
        XCTAssertTrue(gotJSON, "TelemetryService must parse loopback UDP JSON datagrams")

        // Stop listener and clear trail
        let stopResp = router.handle(RuntimeRequest(
            method: "POST",
            path: "/api/telemetry/config",
            headers: ["Content-Type": "application/json"],
            body: try JSONSerialization.data(withJSONObject: [
                "enabled": false,
                "clear_trail": true
            ])
        ))
        XCTAssertEqual(stopResp.status, 200)
        let stopObj = try XCTUnwrap(JSONSerialization.jsonObject(with: stopResp.body) as? [String: Any])
        XCTAssertEqual(stopObj["listening"] as? Bool, false)
        XCTAssertEqual(stopObj["connected"] as? Bool, false)
        XCTAssertTrue(stopObj["lat"] is NSNull)
        XCTAssertEqual((stopObj["trail"] as? [[Double]])?.count, 0)
#endif
    }

    // 3. /route/resolve avoid_fixes rerouting + 5 custom lat/lon waypoint formats
    func testRouteResolveAvoidFixesAndFiveCustomCoordinateFormats() throws {
        let dbURL = root.appendingPathComponent("avoid-custom.sqlite")
        try createSQLite(dbURL, sql: """
        CREATE TABLE tbl_header(current_airac TEXT, revision TEXT);
        INSERT INTO tbl_header VALUES ('9999', 'phase3-test');
        CREATE TABLE tbl_airports(airport_identifier TEXT, airport_name TEXT, area_code TEXT, iata_ata_designator TEXT,
                                  airport_ref_latitude REAL, airport_ref_longitude REAL);
        INSERT INTO tbl_airports VALUES
            ('ZAAA', 'Alpha Field', 'ZZ', 'ALP', 0.0, 0.0),
            ('ZBBB', 'Bravo Field', 'ZZ', 'BRV', 0.0, 6.0);
        CREATE TABLE tbl_runways(airport_identifier TEXT, runway_identifier TEXT);
        CREATE TABLE tbl_enroute_waypoints(waypoint_identifier TEXT, waypoint_name TEXT, waypoint_type TEXT, area_code TEXT,
                                           waypoint_usage TEXT, waypoint_latitude REAL, waypoint_longitude REAL);
        INSERT INTO tbl_enroute_waypoints VALUES
            ('ENTRY', 'Entry', '', 'ZZ', '', 0.0, 1.0),
            ('MID1', 'Direct Mid', '', 'ZZ', '', 0.0, 3.0),
            ('ALT1', 'Detour Mid', '', 'ZZ', '', 0.8, 3.0),
            ('EXIT', 'Exit', '', 'ZZ', '', 0.0, 5.0);
        CREATE TABLE tbl_enroute_airways(route_identifier TEXT, seqno INTEGER, waypoint_identifier TEXT, waypoint_latitude REAL,
                                         waypoint_longitude REAL, direction_restriction TEXT, outbound_course REAL,
                                         inbound_course REAL, area_code TEXT, icao_code TEXT, route_type TEXT);
        INSERT INTO tbl_enroute_airways VALUES
            ('A1', 1, 'ENTRY', 0.0, 1.0, '', 90, 90, 'ZZ', 'ZZ', 'H'),
            ('A1', 2, 'MID1', 0.0, 3.0, '', 90, 90, 'ZZ', 'ZZ', 'H'),
            ('A1', 3, 'EXIT', 0.0, 5.0, '', 90, 90, 'ZZ', 'ZZ', 'H'),
            ('A2', 1, 'ENTRY', 0.0, 1.0, '', 70, 70, 'ZZ', 'ZZ', 'H'),
            ('A2', 2, 'ALT1', 0.8, 3.0, '', 110, 110, 'ZZ', 'ZZ', 'H'),
            ('A2', 3, 'EXIT', 0.0, 5.0, '', 110, 110, 'ZZ', 'ZZ', 'H');
        CREATE TABLE tbl_vhfnavaids(vor_identifier TEXT, vor_name TEXT, vor_latitude REAL, vor_longitude REAL);
        CREATE TABLE tbl_enroute_ndbnavaids(ndb_identifier TEXT, ndb_name TEXT, ndb_latitude REAL, ndb_longitude REAL);
        """)

        let router = SimNavRuntimeRouter(plannerService: PlannerService(dataStore: LocalDataStore(databaseURL: dbURL)))

        // Baseline auto route uses shorter corridor A1 through MID1
        let baselineResp = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/route/resolve",
            query: ["departure": ["ZAAA"], "arrival": ["ZBBB"]]
        ))
        XCTAssertEqual(baselineResp.status, 200)
        let baseline = try XCTUnwrap(JSONSerialization.jsonObject(with: baselineResp.body) as? [String: Any])
        let baselineIdents = (baseline["points"] as? [[String: Any]] ?? []).compactMap { $0["ident"] as? String }
        XCTAssertTrue(baselineIdents.contains("MID1"), "Baseline route should prefer shorter corridor via MID1: \(baselineIdents)")

        // With avoid=MID1 (GET), route avoids MID1 and detours via ALT1
        let avoidGetResp = router.handle(RuntimeRequest(
            method: "GET",
            path: "/api/route/resolve",
            query: ["departure": ["ZAAA"], "arrival": ["ZBBB"], "avoid": ["MID1"]]
        ))
        XCTAssertEqual(avoidGetResp.status, 200)
        let avoidGet = try XCTUnwrap(JSONSerialization.jsonObject(with: avoidGetResp.body) as? [String: Any])
        let avoidGetIdents = (avoidGet["points"] as? [[String: Any]] ?? []).compactMap { $0["ident"] as? String }
        XCTAssertFalse(avoidGetIdents.contains("MID1"), "GET avoid=MID1 must exclude MID1: \(avoidGetIdents)")
        XCTAssertTrue(avoidGetIdents.contains("ALT1"), "GET avoid=MID1 must detour through ALT1: \(avoidGetIdents)")

        // With POST avoid_fixes=["MID1"], route also avoids MID1
        let avoidPostResp = router.handle(RuntimeRequest(
            method: "POST",
            path: "/api/route/resolve",
            headers: ["Content-Type": "application/json"],
            body: try JSONSerialization.data(withJSONObject: [
                "departure": "ZAAA",
                "arrival": "ZBBB",
                "avoid_fixes": ["MID1"]
            ])
        ))
        XCTAssertEqual(avoidPostResp.status, 200)
        let avoidPost = try XCTUnwrap(JSONSerialization.jsonObject(with: avoidPostResp.body) as? [String: Any])
        let avoidPostIdents = (avoidPost["points"] as? [[String: Any]] ?? []).compactMap { $0["ident"] as? String }
        XCTAssertFalse(avoidPostIdents.contains("MID1"))
        XCTAssertTrue(avoidPostIdents.contains("ALT1"))

        // All 5 custom lat/lon waypoint formats resolve as custom_fix with exact coordinates
        let formats: [(token: String, expectedLat: Double, expectedLon: Double)] = [
            ("5030N/02000W", 50.5, -20.0),
            ("5030N02000W", 50.5, -20.0),
            ("N5030W02000", 50.5, -20.0),
            ("50N020W", 50.0, -20.0),
            ("50.5,-20.0", 50.5, -20.0)
        ]
        for entry in formats {
            let resp = router.handle(RuntimeRequest(
                method: "GET",
                path: "/api/route/resolve",
                query: ["departure": ["ZAAA"], "arrival": ["ZBBB"], "route": [entry.token]]
            ))
            XCTAssertEqual(resp.status, 200, "Format \(entry.token) must resolve")
            let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: resp.body) as? [String: Any])
            XCTAssertNil(payload["error"], "Format \(entry.token) returned error: \(String(describing: payload["error"]))")
            let points = try XCTUnwrap(payload["points"] as? [[String: Any]])
            let customPoint = try XCTUnwrap(
                points.first { ($0["kind"] as? String) == "custom_fix" },
                "Format \(entry.token) should produce kind == custom_fix"
            )
            XCTAssertEqual(try XCTUnwrap(customPoint["lat"] as? Double), entry.expectedLat, accuracy: 0.001)
            XCTAssertEqual(try XCTUnwrap(customPoint["lon"] as? Double), entry.expectedLon, accuracy: 0.001)
        }
    }

    // 4. MapStore Protomaps v4 (MBTiles) & OpenMapTiles (PMTiles v3) vector_schema / vector_layers detection
    func testMapStoreDetectsProtomapsAndOpenMapTilesVectorMetadata() throws {
        let mapRoot = root.appendingPathComponent("MapOffline", isDirectory: true)
        try FileManager.default.createDirectory(at: mapRoot, withIntermediateDirectories: true)

        // Synthetic Protomaps v4 MBTiles
        let protomapsURL = mapRoot.appendingPathComponent("protomaps-demo.mbtiles")
        let protomapsMetaJSON = #"{"vector_layers":[{"id":"earth"},{"id":"water"},{"id":"roads"},{"id":"places"},{"id":"buildings"},{"id":"landuse"}]}"#
        try createSQLite(protomapsURL, sql: """
        CREATE TABLE metadata (name TEXT, value TEXT);
        CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);
        INSERT INTO metadata VALUES
            ('name', 'protomaps-demo'),
            ('format', 'pbf'),
            ('minzoom', '0'),
            ('maxzoom', '14'),
            ('json', '\(protomapsMetaJSON)');
        INSERT INTO tiles VALUES (0, 0, 0, X'1A00');
        """)

        // Synthetic OpenMapTiles PMTiles v3 with uncompressed JSON metadata
        let omtURL = mapRoot.appendingPathComponent("omt-demo.pmtiles")
        let omtMetaBytes = Data(#"{"vector_layers":[{"id":"water"},{"id":"transportation"},{"id":"place"},{"id":"landcover"},{"id":"boundary"}]}"#.utf8)
        let pmData = makeMinimalPMTilesV3(metadataJSON: omtMetaBytes)
        try pmData.write(to: omtURL)

        let store = MapStore(rootDirectory: mapRoot)
        let status = store.statusPayload()
        let resources = try XCTUnwrap(status["resources"] as? [[String: Any]])

        let protomaps = try XCTUnwrap(resources.first { ($0["name"] as? String) == "protomaps-demo" })
        XCTAssertEqual(protomaps["kind"] as? String, "vector")
        XCTAssertEqual(protomaps["vector_schema"] as? String, "protomaps")
        let pmLayers = Set(try XCTUnwrap(protomaps["vector_layers"] as? [String]))
        XCTAssertTrue(pmLayers.isSuperset(of: ["earth", "water", "roads", "places"]))

        let omt = try XCTUnwrap(resources.first { ($0["name"] as? String) == "omt-demo" })
        XCTAssertEqual(omt["kind"] as? String, "vector")
        XCTAssertEqual(omt["vector_schema"] as? String, "openmaptiles")
        let omtLayers = Set(try XCTUnwrap(omt["vector_layers"] as? [String]))
        XCTAssertTrue(omtLayers.isSuperset(of: ["water", "transportation", "place", "landcover"]))
    }

    // 5. P1-02: Planned airway leg direction preservation (F, B, U, mixed, nil for DCT/unknown)
    func testPlannedAirwayLegDirectionPreservation() throws {
        let dbURL = root.appendingPathComponent("airway-directions.sqlite")
        try createSQLite(dbURL, sql: """
        CREATE TABLE tbl_header(current_airac TEXT, revision TEXT);
        INSERT INTO tbl_header VALUES ('9999', 'dir-test');
        CREATE TABLE tbl_airports(airport_identifier TEXT, airport_name TEXT, area_code TEXT, iata_ata_designator TEXT,
                                  airport_ref_latitude REAL, airport_ref_longitude REAL);
        INSERT INTO tbl_airports VALUES
            ('ZAAA', 'Alpha', 'ZZ', 'AAA', 40.0, 116.0),
            ('ZBBB', 'Bravo', 'ZZ', 'BBB', 40.0, 118.0),
            ('ZCCC', 'Charlie', 'ZZ', 'CCC', 40.0, 114.0),
            ('ZDDD', 'Delta', 'ZZ', 'DDD', 42.0, 116.0),
            ('ZEEE', 'Echo', 'ZZ', 'EEE', 38.0, 116.0);
        CREATE TABLE tbl_runways(airport_identifier TEXT, runway_identifier TEXT);
        CREATE TABLE tbl_enroute_waypoints(waypoint_identifier TEXT, waypoint_name TEXT, waypoint_type TEXT, area_code TEXT,
                                           waypoint_usage TEXT, waypoint_latitude REAL, waypoint_longitude REAL);
        INSERT INTO tbl_enroute_waypoints VALUES
            ('HUR', 'Huairou', '', 'ZZ', '', 40.0, 116.0),
            ('DOTRA', 'Dotra', '', 'ZZ', '', 40.0, 118.0),
            ('OSUBA', 'Osuba', '', 'ZZ', '', 40.0, 114.0),
            ('BUMDU', 'Bumdu', '', 'ZZ', '', 42.0, 116.0),
            ('MID1', 'Mid1', '', 'ZZ', '', 39.0, 116.0),
            ('END1', 'End1', '', 'ZZ', '', 38.0, 116.0);
        CREATE TABLE tbl_enroute_airways(route_identifier TEXT, seqno INTEGER, waypoint_identifier TEXT, waypoint_latitude REAL,
                                         waypoint_longitude REAL, direction_restriction TEXT, outbound_course REAL,
                                         inbound_course REAL, area_code TEXT, icao_code TEXT, route_type TEXT);
        INSERT INTO tbl_enroute_airways VALUES
            ('B334', 1, 'HUR', 40.0, 116.0, '', 90, 90, 'ZZ', 'ZZ', 'H'),
            ('B334', 2, 'DOTRA', 40.0, 118.0, 'F', 90, 90, 'ZZ', 'ZZ', 'H'),
            ('W49', 1, 'HUR', 40.0, 116.0, '', 270, 270, 'ZZ', 'ZZ', 'H'),
            ('W49', 2, 'OSUBA', 40.0, 114.0, 'B', 270, 270, 'ZZ', 'ZZ', 'H'),
            ('W64', 1, 'HUR', 40.0, 116.0, '', 0, 0, 'ZZ', 'ZZ', 'H'),
            ('W64', 2, 'BUMDU', 42.0, 116.0, '', 0, 0, 'ZZ', 'ZZ', 'H'),
            ('M1', 1, 'HUR', 40.0, 116.0, '', 180, 180, 'ZZ', 'ZZ', 'H'),
            ('M1', 2, 'MID1', 39.0, 116.0, 'F', 180, 180, 'ZZ', 'ZZ', 'H'),
            ('M1', 3, 'END1', 38.0, 116.0, '', 180, 180, 'ZZ', 'ZZ', 'H');
        CREATE TABLE tbl_vhfnavaids(vor_identifier TEXT, vor_name TEXT, vor_latitude REAL, vor_longitude REAL);
        CREATE TABLE tbl_enroute_ndbnavaids(ndb_identifier TEXT, ndb_name TEXT, ndb_latitude REAL, ndb_longitude REAL);
        """)

        let planner = PlannerService(dataStore: LocalDataStore(databaseURL: dbURL))

        // 1. Manual F one-way airway: B334 HUR -> DOTRA => direction == "F"
        let manualF = planner.routeResolvePayload(departure: "ZAAA", arrival: "ZBBB", route: "HUR B334 DOTRA")
        XCTAssertNil(manualF["error"])
        let manualFLeg = try XCTUnwrap((manualF["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
        XCTAssertEqual(manualFLeg["name"] as? String, "B334")
        XCTAssertEqual(manualFLeg["entry"] as? String, "HUR")
        XCTAssertEqual(manualFLeg["exit"] as? String, "DOTRA")
        XCTAssertEqual(manualFLeg["direction"] as? String, "F")

        // Illegal reverse on F one-way airway is rejected
        let illegalReverseF = planner.routeResolvePayload(departure: "ZBBB", arrival: "ZAAA", route: "DOTRA B334 HUR")
        XCTAssertNotNil(illegalReverseF["error"])

        // 2. Manual DB-B one-way airway flown legally OSUBA -> HUR => leg-relative direction == "F" (from->to)
        let manualB = planner.routeResolvePayload(departure: "ZCCC", arrival: "ZAAA", route: "OSUBA W49 HUR")
        XCTAssertNil(manualB["error"])
        let manualBLeg = try XCTUnwrap((manualB["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
        XCTAssertEqual(manualBLeg["name"] as? String, "W49")
        XCTAssertEqual(manualBLeg["entry"] as? String, "OSUBA")
        XCTAssertEqual(manualBLeg["exit"] as? String, "HUR")
        XCTAssertEqual(manualBLeg["direction"] as? String, "F")

        // Illegal forward on DB-B one-way airway is rejected
        let illegalForwardB = planner.routeResolvePayload(departure: "ZAAA", arrival: "ZCCC", route: "HUR W49 OSUBA")
        XCTAssertNotNil(illegalForwardB["error"])

        // 3. Manual explicitly unrestricted bidirectional airway => direction == "U" in both directions
        for (dep, arr, route) in [
            ("ZAAA", "ZDDD", "HUR W64 BUMDU"),
            ("ZDDD", "ZAAA", "BUMDU W64 HUR")
        ] {
            let manualU = planner.routeResolvePayload(departure: dep, arrival: arr, route: route)
            XCTAssertNil(manualU["error"])
            let manualULeg = try XCTUnwrap((manualU["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
            XCTAssertEqual(manualULeg["name"] as? String, "W64")
            XCTAssertEqual(manualULeg["direction"] as? String, "U")
        }

        // 4. Multi-segment mixed airway (F + U) => direction == "mixed"
        let manualMixed = planner.routeResolvePayload(departure: "ZAAA", arrival: "ZEEE", route: "HUR M1 END1")
        XCTAssertNil(manualMixed["error"])
        let manualMixedLeg = try XCTUnwrap((manualMixed["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
        XCTAssertEqual(manualMixedLeg["name"] as? String, "M1")
        XCTAssertEqual(manualMixedLeg["direction"] as? String, "mixed")

        // 5. Direct leg carries nil direction (never fabricated as bidirectional)
        let manualDCT = planner.routeResolvePayload(departure: "ZAAA", arrival: "ZDDD", route: "HUR DCT BUMDU")
        XCTAssertNil(manualDCT["error"])
        let directLeg = try XCTUnwrap((manualDCT["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "direct" })
        XCTAssertNil(directLeg["direction"])

        // 6. Auto-planned routes preserve F, DB-B (flown OSUBA -> HUR as F), U, and mixed
        let autoF = planner.routeResolvePayload(departure: "ZAAA", arrival: "ZBBB", route: "")
        let autoFLeg = try XCTUnwrap((autoF["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
        XCTAssertEqual(autoFLeg["name"] as? String, "B334")
        XCTAssertEqual(autoFLeg["direction"] as? String, "F")

        let autoB = planner.routeResolvePayload(departure: "ZCCC", arrival: "ZAAA", route: "")
        let autoBLeg = try XCTUnwrap((autoB["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
        XCTAssertEqual(autoBLeg["name"] as? String, "W49")
        XCTAssertEqual(autoBLeg["entry"] as? String, "OSUBA")
        XCTAssertEqual(autoBLeg["exit"] as? String, "HUR")
        XCTAssertEqual(autoBLeg["direction"] as? String, "F")

        let autoU = planner.routeResolvePayload(departure: "ZAAA", arrival: "ZDDD", route: "")
        let autoULeg = try XCTUnwrap((autoU["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
        XCTAssertEqual(autoULeg["name"] as? String, "W64")
        XCTAssertEqual(autoULeg["direction"] as? String, "U")

        let autoMixed = planner.routeResolvePayload(departure: "ZAAA", arrival: "ZEEE", route: "")
        let autoMixedLeg = try XCTUnwrap((autoMixed["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
        XCTAssertEqual(autoMixedLeg["name"] as? String, "M1")
        XCTAssertEqual(autoMixedLeg["direction"] as? String, "mixed")

        // 7. Background overlay preserves F, raw seqno B (HUR -> OSUBA => B), and explicit U (W64)
        let overlay = planner.navOverlayPayload(south: 37, west: 113, north: 43, east: 119, zoom: 8)
        let overlayAirways = try XCTUnwrap(overlay["airways"] as? [[String: Any]])
        let b334Overlay = try XCTUnwrap(overlayAirways.first { ($0["name"] as? String) == "B334" })
        XCTAssertEqual(b334Overlay["direction"] as? String, "F")
        let w49Overlay = try XCTUnwrap(overlayAirways.first { ($0["name"] as? String) == "W49" })
        XCTAssertEqual(w49Overlay["from"] as? String, "HUR")
        XCTAssertEqual(w49Overlay["to"] as? String, "OSUBA")
        XCTAssertEqual(w49Overlay["direction"] as? String, "B")
        let w64Overlay = try XCTUnwrap(overlayAirways.first { ($0["name"] as? String) == "W64" })
        XCTAssertEqual(w64Overlay["direction"] as? String, "U")

        // 8. Direction helper semantics for F, B, U, mixed, and unknown (nil)
        XCTAssertEqual(PlannerService.legRelativeAirwayDirection(dbRestriction: "F", traversingForwardInChain: true), "F")
        XCTAssertEqual(PlannerService.legRelativeAirwayDirection(dbRestriction: "F", traversingForwardInChain: false), "B")
        XCTAssertEqual(PlannerService.legRelativeAirwayDirection(dbRestriction: "B", traversingForwardInChain: true), "B")
        XCTAssertEqual(PlannerService.legRelativeAirwayDirection(dbRestriction: "B", traversingForwardInChain: false), "F")
        XCTAssertEqual(PlannerService.legRelativeAirwayDirection(dbRestriction: "U", traversingForwardInChain: true), "U")
        XCTAssertEqual(PlannerService.legRelativeAirwayDirection(dbRestriction: "U", traversingForwardInChain: false), "U")
        XCTAssertNil(PlannerService.legRelativeAirwayDirection(dbRestriction: nil, traversingForwardInChain: true))
        XCTAssertEqual(PlannerService.combineAirwayLegDirections(["B", "B"]), "B")
        XCTAssertEqual(PlannerService.combineAirwayLegDirections(["F", "B"]), "mixed")
        XCTAssertEqual(PlannerService.combineAirwayLegDirections(["F", "U"]), "mixed")
        XCTAssertNil(PlannerService.combineAirwayLegDirections([nil, nil]))

        // 9. Database without direction_restriction column keeps planned leg direction nil (unknown)
        let noColDB = root.appendingPathComponent("airway-no-dir-col.sqlite")
        try createSQLite(noColDB, sql: """
        CREATE TABLE tbl_header(current_airac TEXT, revision TEXT);
        INSERT INTO tbl_header VALUES ('9999', 'no-dir');
        CREATE TABLE tbl_airports(airport_identifier TEXT, airport_name TEXT, area_code TEXT, iata_ata_designator TEXT,
                                  airport_ref_latitude REAL, airport_ref_longitude REAL);
        INSERT INTO tbl_airports VALUES ('ZAAA', 'Alpha', 'ZZ', 'AAA', 40.0, 116.0), ('ZDDD', 'Delta', 'ZZ', 'DDD', 42.0, 116.0);
        CREATE TABLE tbl_runways(airport_identifier TEXT, runway_identifier TEXT);
        CREATE TABLE tbl_enroute_waypoints(waypoint_identifier TEXT, waypoint_name TEXT, waypoint_type TEXT, area_code TEXT,
                                           waypoint_usage TEXT, waypoint_latitude REAL, waypoint_longitude REAL);
        INSERT INTO tbl_enroute_waypoints VALUES ('HUR', 'Huairou', '', 'ZZ', '', 40.0, 116.0), ('BUMDU', 'Bumdu', '', 'ZZ', '', 42.0, 116.0);
        CREATE TABLE tbl_enroute_airways(route_identifier TEXT, seqno INTEGER, waypoint_identifier TEXT, waypoint_latitude REAL,
                                         waypoint_longitude REAL, area_code TEXT, icao_code TEXT, route_type TEXT);
        INSERT INTO tbl_enroute_airways VALUES ('W64', 1, 'HUR', 40.0, 116.0, 'ZZ', 'ZZ', 'H'), ('W64', 2, 'BUMDU', 42.0, 116.0, 'ZZ', 'ZZ', 'H');
        CREATE TABLE tbl_vhfnavaids(vor_identifier TEXT, vor_name TEXT, vor_latitude REAL, vor_longitude REAL);
        CREATE TABLE tbl_enroute_ndbnavaids(ndb_identifier TEXT, ndb_name TEXT, ndb_latitude REAL, ndb_longitude REAL);
        """)
        let noColPlanner = PlannerService(dataStore: LocalDataStore(databaseURL: noColDB))
        let unknownDirRoute = noColPlanner.routeResolvePayload(departure: "ZAAA", arrival: "ZDDD", route: "HUR W64 BUMDU")
        let unknownDirLeg = try XCTUnwrap((unknownDirRoute["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
        XCTAssertNil(unknownDirLeg["direction"], "Missing direction_restriction column must yield nil (unknown), not U")

        // 10. Real release DB cross-check (B334 HUR->DOTRA = F, W49 OSUBA->HUR = F, W64 HUR->BUMDU = U)
        var workspace = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 { workspace.deleteLastPathComponent() }
        let releaseDB = workspace.appendingPathComponent("database/e_dfd_PMDG_release.s3db")
        if FileManager.default.fileExists(atPath: releaseDB.path) {
            let realPlanner = PlannerService(dataStore: LocalDataStore(databaseURL: releaseDB))
            let b334 = realPlanner.routeResolvePayload(departure: "ZBAA", arrival: "ZSPD", route: "HUR B334 DOTRA")
            let b334Leg = try XCTUnwrap((b334["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
            XCTAssertEqual(b334Leg["direction"] as? String, "F")

            let w49 = realPlanner.routeResolvePayload(departure: "ZSPD", arrival: "ZBAA", route: "OSUBA W49 HUR")
            let w49Leg = try XCTUnwrap((w49["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
            XCTAssertEqual(w49Leg["direction"] as? String, "F")

            let w64 = realPlanner.routeResolvePayload(departure: "ZBAA", arrival: "ZSPD", route: "HUR W64 BUMDU")
            let w64Leg = try XCTUnwrap((w64["legs"] as? [[String: Any]])?.first { ($0["type"] as? String) == "airway" })
            XCTAssertEqual(w64Leg["direction"] as? String, "U")
        }
    }

    // 6. P1-03 & P2-03: TelemetryService position freshness separation, expiry, and nullable metrics
    func testTelemetryServicePositionFreshnessExpiryAndNullableMetrics() throws {
        let clock = TelemetryTestClock(Date(timeIntervalSince1970: 1_800_000_000))
        let telemetry = TelemetryService(staleTimeout: 15, monotonicNow: { clock.instant }, now: { clock.current })

        // Initial idle state: inactive, not connected, not stale, null position timestamps/age
        let initial = telemetry.statePayload()
        XCTAssertEqual(initial["active"] as? Bool, false)
        XCTAssertEqual(initial["connected"] as? Bool, false)
        XCTAssertEqual(initial["stale"] as? Bool, false)
        XCTAssertEqual(initial["positionFresh"] as? Bool, false)
        XCTAssertTrue(initial["positionUpdatedAt"] is NSNull)
        XCTAssertTrue(initial["positionAgeSeconds"] is NSNull)

        // Bridge update with coordinates only must keep missing altitude/gs/heading/vs as null (not 0)
        let bridgeState = telemetry.updateFromBridge(["lat": 40.08, "lon": 116.58])
        XCTAssertEqual(bridgeState["source"] as? String, "bridge")
        XCTAssertEqual(bridgeState["active"] as? Bool, true)
        XCTAssertEqual(bridgeState["connected"] as? Bool, true)
        XCTAssertEqual(bridgeState["stale"] as? Bool, false)
        XCTAssertEqual(bridgeState["positionFresh"] as? Bool, true)
        XCTAssertNotNil(bridgeState["positionUpdatedAt"] as? String)
        XCTAssertEqual(try XCTUnwrap(bridgeState["positionAgeSeconds"] as? Double), 0.0, accuracy: 0.01)
        XCTAssertTrue(bridgeState["altitude_ft"] is NSNull)
        XCTAssertTrue(bridgeState["heading_deg"] is NSNull)
        XCTAssertTrue(bridgeState["ground_speed_kt"] is NSNull)
        XCTAssertTrue(bridgeState["vertical_speed_fpm"] is NSNull)
        XCTAssertEqual((bridgeState["trail"] as? [[Double]])?.count, 1)

        // Establish a position from the SAME feed as the partial packets.
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(20, [40.08, 116.58])]))
        let firstPositionUpdatedAt = try XCTUnwrap(telemetry.statePayload()["positionUpdatedAt"] as? String)
        // Advance +10s and ingest X-Plane speed-only & heading-only packets (no group 20 lat/lon):
        // packet updated_at advances, but positionUpdatedAt MUST NOT refresh!
        clock.advance(by: 10)
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(3, [-999, -999, -999, 265])]))
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(17, [-999, -999, 180, 180])]))
        let afterPartial = telemetry.statePayload()
        XCTAssertEqual(afterPartial["active"] as? Bool, true)
        XCTAssertEqual(afterPartial["connected"] as? Bool, true)
        XCTAssertEqual(afterPartial["stale"] as? Bool, false)
        XCTAssertEqual(afterPartial["positionFresh"] as? Bool, true)
        XCTAssertEqual(afterPartial["positionUpdatedAt"] as? String, firstPositionUpdatedAt)
        XCTAssertNotEqual(afterPartial["updated_at"] as? String, firstPositionUpdatedAt)
        XCTAssertEqual(try XCTUnwrap(afterPartial["positionAgeSeconds"] as? Double), 10.0, accuracy: 0.01)
        XCTAssertEqual(try XCTUnwrap(afterPartial["ground_speed_kt"] as? Double), 265.0, accuracy: 0.1)
        XCTAssertEqual(try XCTUnwrap(afterPartial["heading_deg"] as? Double), 180.0, accuracy: 0.1)
        XCTAssertTrue(afterPartial["altitude_ft"] is NSNull)
        XCTAssertTrue(afterPartial["vertical_speed_fpm"] is NSNull)
        XCTAssertEqual((afterPartial["trail"] as? [[Double]])?.count, 1, "Non-position packets must not append trail points")

        // Advance +6s (16s since last position > 15s TTL) and send another speed-only packet:
        // updated_at is fresh (0s), yet position is stale => active == false, connected == false, stale == true!
        clock.advance(by: 6)
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(3, [-999, -999, -999, 270])]))
        let staleAfterSpeedOnly = telemetry.statePayload()
        XCTAssertEqual(staleAfterSpeedOnly["positionUpdatedAt"] as? String, firstPositionUpdatedAt)
        XCTAssertEqual(try XCTUnwrap(staleAfterSpeedOnly["positionAgeSeconds"] as? Double), 16.0, accuracy: 0.01)
        XCTAssertEqual(staleAfterSpeedOnly["positionFresh"] as? Bool, false)
        XCTAssertEqual(staleAfterSpeedOnly["stale"] as? Bool, true)
        XCTAssertEqual(staleAfterSpeedOnly["connected"] as? Bool, false)
        XCTAssertEqual(staleAfterSpeedOnly["active"] as? Bool, false, "Stale position must NEVER advertise active=true")

        // Fresh X-Plane position packet restores active/connected/positionFresh and updates positionUpdatedAt
        clock.advance(by: 1)
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(20, [40.20, 116.70, -999, -999])]))
        let recovered = telemetry.statePayload()
        XCTAssertEqual(recovered["active"] as? Bool, true)
        XCTAssertEqual(recovered["connected"] as? Bool, true)
        XCTAssertEqual(recovered["stale"] as? Bool, false)
        XCTAssertEqual(recovered["positionFresh"] as? Bool, true)
        XCTAssertNotEqual(recovered["positionUpdatedAt"] as? String, firstPositionUpdatedAt)
        XCTAssertEqual(try XCTUnwrap(recovered["positionAgeSeconds"] as? Double), 0.0, accuracy: 0.01)
        XCTAssertTrue(recovered["altitude_ft"] is NSNull)
        XCTAssertEqual((recovered["trail"] as? [[Double]])?.count, 1)

        // Silence past TTL expires telemetry cleanly
        clock.advance(by: 16)
        let expired = telemetry.statePayload()
        XCTAssertEqual(expired["active"] as? Bool, false)
        XCTAssertEqual(expired["connected"] as? Bool, false)
        XCTAssertEqual(expired["stale"] as? Bool, true)
        XCTAssertEqual(expired["positionFresh"] as? Bool, false)
        XCTAssertEqual(try XCTUnwrap(expired["positionAgeSeconds"] as? Double), 16.0, accuracy: 0.01)

        // Explicit zero metrics on HTTP bridge stay 0.0 (not confused with missing null)
        let zeroMetrics = telemetry.updateFromBridge([
            "lat": 0.0,
            "lon": 0.0,
            "altitude_ft": 0.0,
            "heading_deg": 0.0,
            "ground_speed_kt": 0.0,
            "vertical_speed_fpm": 0.0
        ])
        XCTAssertEqual(zeroMetrics["active"] as? Bool, true)
        XCTAssertEqual(try XCTUnwrap(zeroMetrics["altitude_ft"] as? Double), 0.0, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(zeroMetrics["heading_deg"] as? Double), 0.0, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(zeroMetrics["ground_speed_kt"] as? Double), 0.0, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(zeroMetrics["vertical_speed_fpm"] as? Double), 0.0, accuracy: 0.001)
    }

    func testTelemetrySourceSwitchAndTypedXPlaneGroups() throws {
        let telemetry = TelemetryService()
        _ = telemetry.updateFromBridge(["lat": 40, "lon": 116, "ground_speed_kt": 440, "altitude_ft": 34500])
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(17, [-999, -999, 83])]))
        let headingOnly = telemetry.statePayload()
        XCTAssertEqual(headingOnly["source"] as? String, "udp")
        XCTAssertEqual(headingOnly["active"] as? Bool, false)
        XCTAssertEqual(headingOnly["heading_deg"] as? Double, 83)
        for key in ["lat", "lon", "position_updated_at", "position_age_seconds", "altitude_ft", "ground_speed_kt"] {
            XCTAssertTrue(headingOnly[key] is NSNull, key)
        }
        XCTAssertEqual((headingOnly["trail"] as? [[Double]])?.count, 0)

        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(20, [3, 5, -999, 900]), (3, [310, 302, 422, -999])]))
        let position = telemetry.statePayload()
        XCTAssertEqual(position["active"] as? Bool, true)
        XCTAssertEqual(position["heading_deg"] as? Double, 83)
        XCTAssertTrue(position["ground_speed_kt"] is NSNull, "TAS and IAS are not GS")
        XCTAssertTrue(position["altitude_ft"] is NSNull, "AGL is not MSL")
        XCTAssertEqual(position["trail"] as? [[Double]], [[3, 5]])

        let bridge = telemetry.updateFromBridge(["lat": 0, "lon": -1, "altitude_ft": 0])
        XCTAssertEqual(bridge["source"] as? String, "bridge")
        XCTAssertTrue(bridge["heading_deg"] is NSNull)
        XCTAssertEqual(bridge["trail"] as? [[Double]], [[0, -1, 0]])
    }

    func testTelemetrySessionsAndExplicitMissingGroupsDoNotBleed() throws {
        let telemetry = TelemetryService()
        let first = telemetry.updateFromBridge(["lat": 1, "lon": 2, "session_id": "A"])
        let second = telemetry.updateFromBridge(["lat": 3, "lon": 4, "session_id": "A"])
        XCTAssertEqual(first["session_id"] as? String, second["session_id"] as? String)
        XCTAssertEqual((second["trail"] as? [[Double]])?.count, 2)
        let third = telemetry.updateFromBridge(["lat": 5, "lon": 6, "session_id": "B", "track_deg": 93])
        XCTAssertNotEqual(first["session_id"] as? String, third["session_id"] as? String)
        XCTAssertEqual(third["trail"] as? [[Double]], [[5, 6]])
        XCTAssertTrue(third["heading_deg"] is NSNull)
        XCTAssertEqual(telemetry.configure(enabled: false)["source"] as? String, "bridge")

        telemetry.ingestUDPPacket(Data(#"{"lat":7,"lon":8,"ground_speed_kt":440}"#.utf8))
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(4, [0, 0, -700]), (17, [0, 0, 90])]))
        let partial = telemetry.statePayload()
        XCTAssertFalse(try XCTUnwrap(partial["active"] as? Bool))
        XCTAssertTrue(partial["ground_speed_kt"] is NSNull)
        XCTAssertEqual(partial["vertical_speed_fpm"] as? Double, -700)
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(20, [7, 8, 300]), (3, [0, 0, 0, 80])]))
        let full = telemetry.statePayload()
        XCTAssertEqual(full["session_id"] as? String, partial["session_id"] as? String)
        XCTAssertEqual(full["ground_speed_kt"] as? Double, 80)
        XCTAssertEqual(full["heading_deg"] as? Double, 90)
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(17, [0, 0, -999, 77]), (3, [88, 92, 95, -999])]))
        let missing = telemetry.statePayload()
        XCTAssertTrue(missing["heading_deg"] is NSNull)
        XCTAssertTrue(missing["ground_speed_kt"] is NSNull)
        XCTAssertEqual(missing["vertical_speed_fpm"] as? Double, -700)
        XCTAssertEqual(missing["altitude_ft"] as? Double, 300)
        let switched = telemetry.configure(port: 49004)
        XCTAssertEqual(switched["connected"] as? Bool, false)
        XCTAssertEqual(switched["trail"] as? [[Double]], [])
        XCTAssertNotEqual(switched["session_id"] as? String, full["session_id"] as? String)
    }

    func testTelemetryWallClockRollbackDoesNotExtendPositionLifetime() throws {
        let clock = TelemetryTestClock(Date(timeIntervalSince1970: 1_800_000_000))
        let telemetry = TelemetryService(staleTimeout: 15, monotonicNow: { clock.instant }, now: { clock.current })
        _ = telemetry.updateFromBridge(["lat": 30, "lon": 80])
        clock.advance(by: 16)
        clock.adjustWall(by: -3600)
        let state = telemetry.statePayload()
        XCTAssertEqual(state["position_age_seconds"] as? Double, 16)
        XCTAssertEqual(state["position_timeout_seconds"] as? Double, 15)
        XCTAssertEqual(state["active"] as? Bool, false)
        XCTAssertEqual(state["stale"] as? Bool, true)
        clock.adjustWall(by: 7200)
        XCTAssertEqual(telemetry.statePayload()["position_age_seconds"] as? Double, 16)
    }

    func testTelemetryMetricLifetimeIndependentOfOtherGroups() throws {
        let clock = TelemetryTestClock(Date(timeIntervalSince1970: 1_800_000_000))
        let telemetry = TelemetryService(staleTimeout: 15, monotonicNow: { clock.instant }, now: { clock.current })
        telemetry.ingestUDPPacket(makeXPlaneDATAPacket(lat: 3, lon: 5, altitudeFt: 10100, headingDeg: 4,
                                                       groundSpeedKt: 300, verticalSpeedFpm: 900))
        clock.advance(by: 10)
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(20, [4, 6, 10600])]))
        clock.advance(by: 6)
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(17, [0, 0, 85])]))
        let state = telemetry.statePayload()
        XCTAssertEqual(state["active"] as? Bool, true)
        XCTAssertEqual(state["altitude_ft"] as? Double, 10600)
        XCTAssertEqual(state["heading_deg"] as? Double, 85)
        XCTAssertTrue(state["ground_speed_kt"] is NSNull)
        XCTAssertTrue(state["vertical_speed_fpm"] is NSNull)
        clock.advance(by: 20)
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(3, [0, 0, 0, 0])]))
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(20, [10, 11])]))
        let resumed = telemetry.statePayload()
        XCTAssertEqual(resumed["ground_speed_kt"] as? Double, 0)
        XCTAssertTrue(resumed["altitude_ft"] is NSNull)
        XCTAssertTrue(resumed["heading_deg"] is NSNull)
        XCTAssertEqual(resumed["trail"] as? [[Double]], [[10, 11]])
    }

    func testTelemetryTimeoutBoundaryAndTrailLimit() throws {
        let clock = TelemetryTestClock(Date(timeIntervalSince1970: 1_800_000_000))
        let telemetry = TelemetryService(staleTimeout: 5, monotonicNow: { clock.instant }, now: { clock.current })
        for index in 0...1_200 {
            telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(20, [0, Float(index) / 100, 0])]))
        }
        let before = telemetry.statePayload()
        let trail = try XCTUnwrap(before["trail"] as? [[Double]])
        XCTAssertEqual(trail.count, 1_200)
        XCTAssertEqual(trail.first, [0, 0.01, 0])
        XCTAssertEqual(trail.last, [0, 12, 0])
        clock.advance(by: 5)
        XCTAssertEqual(telemetry.statePayload()["position_fresh"] as? Bool, true)
        clock.advance(by: 0.001)
        let stale = telemetry.statePayload()
        XCTAssertEqual(stale["position_timeout_seconds"] as? Double, 5)
        XCTAssertEqual(stale["position_age_seconds"] as? Double, 5.001)
        XCTAssertTrue(stale["altitude_ft"] is NSNull)
        XCTAssertEqual(stale["active"] as? Bool, false)
        telemetry.ingestUDPPacket(makeXPlaneGroupsPacket([(17, [0, 0, 88])]))
        let newSession = telemetry.statePayload()
        XCTAssertNotEqual(newSession["session_id"] as? String, before["session_id"] as? String)
        XCTAssertTrue(newSession["position_updated_at"] is NSNull)
        XCTAssertEqual(newSession["trail"] as? [[Double]], [])
    }

    // MARK: - Helpers

    private func makeMinimalPMTilesV3(metadataJSON: Data) -> Data {
        let rootDirBytes = Data([0x00])
        let tileDataBytes = Data([0x1a, 0x00])
        let rootDirOffset: UInt64 = 127
        let rootDirLength = UInt64(rootDirBytes.count)
        let metadataOffset = rootDirOffset + rootDirLength
        let metadataLength = UInt64(metadataJSON.count)
        let tileDataOffset = metadataOffset + metadataLength
        let tileDataLength = UInt64(tileDataBytes.count)

        var header = Data(repeating: 0, count: 127)
        let magic = Array("PMTiles".utf8)
        for i in 0..<magic.count { header[i] = magic[i] }
        header[7] = 3 // PMTiles v3

        func writeU64(_ value: UInt64, at offset: Int) {
            var le = value.littleEndian
            withUnsafeBytes(of: &le) { header.replaceSubrange(offset..<(offset + 8), with: $0) }
        }
        func writeI32(_ value: Int32, at offset: Int) {
            var le = value.littleEndian
            withUnsafeBytes(of: &le) { header.replaceSubrange(offset..<(offset + 4), with: $0) }
        }

        writeU64(rootDirOffset, at: 8)
        writeU64(rootDirLength, at: 16)
        writeU64(metadataOffset, at: 24)
        writeU64(metadataLength, at: 32)
        writeU64(0, at: 40) // leaf_dirs_offset
        writeU64(0, at: 48) // leaf_dirs_length
        writeU64(tileDataOffset, at: 56)
        writeU64(tileDataLength, at: 64)
        writeU64(1, at: 72) // addressed_tiles_count
        writeU64(1, at: 80) // tile_entries_count
        writeU64(1, at: 88) // tile_contents_count
        header[96] = 0 // clustered
        header[97] = 1 // internal_compression = none
        header[98] = 1 // tile_compression = none
        header[99] = 1 // tile_type = MVT
        header[100] = 0 // min_zoom
        header[101] = 14 // max_zoom
        writeI32(-180 * 10_000_000, at: 102)
        writeI32(-85 * 10_000_000, at: 106)
        writeI32(180 * 10_000_000, at: 110)
        writeI32(85 * 10_000_000, at: 114)

        var file = Data()
        file.append(header)
        file.append(rootDirBytes)
        file.append(metadataJSON)
        file.append(tileDataBytes)
        return file
    }

    private func makeXPlaneGroupsPacket(_ groups: [(Int32, [Float])]) -> Data {
        var packet = Data([0x44, 0x41, 0x54, 0x41, 0x00]) // "DATA\0"
        for (index, values) in groups {
            var leIndex = UInt32(bitPattern: index).littleEndian
            withUnsafeBytes(of: &leIndex) { packet.append(contentsOf: $0) }
            for i in 0..<8 {
                let val: Float = i < values.count ? values[i] : -999
                var bits = val.bitPattern.littleEndian
                withUnsafeBytes(of: &bits) { packet.append(contentsOf: $0) }
            }
        }
        return packet
    }

    private func makeXPlaneDATAPacket(
        lat: Float,
        lon: Float,
        altitudeFt: Float,
        headingDeg: Float,
        groundSpeedKt: Float,
        verticalSpeedFpm: Float
    ) -> Data {
        makeXPlaneGroupsPacket([
            (3, [-999, -999, -999, groundSpeedKt]),
            (4, [-999, -999, verticalSpeedFpm]),
            (17, [-999, -999, headingDeg, headingDeg]),
            (20, [lat, lon, altitudeFt, -999])
        ])
    }

#if canImport(Darwin) || canImport(Glibc)
    private func sendLoopbackUDP(port: UInt16, payload: Data) throws {
#if canImport(Darwin)
        let fd = Darwin.socket(AF_INET, SOCK_DGRAM, 0)
        defer { if fd >= 0 { Darwin.close(fd) } }
#else
        let fd = Glibc.socket(AF_INET, Int32(SOCK_DGRAM.rawValue), 0)
        defer { if fd >= 0 { Glibc.close(fd) } }
#endif
        XCTAssertGreaterThanOrEqual(fd, 0)
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        let sent = payload.withUnsafeBytes { rawBuffer -> Int in
            withUnsafePointer(to: &addr) { ptr in
                ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                    sendto(fd, rawBuffer.baseAddress, rawBuffer.count, 0, sockPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
        }
        XCTAssertEqual(sent, payload.count)
    }
#endif
}

private final class TelemetryTestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var date: Date
    private var ticks = ContinuousClock.now

    init(_ initial: Date) {
        self.date = initial
    }

    var current: Date {
        lock.lock()
        defer { lock.unlock() }
        return date
    }

    var instant: ContinuousClock.Instant {
        lock.lock()
        defer { lock.unlock() }
        return ticks
    }

    func adjustWall(by seconds: TimeInterval) {
        lock.lock()
        date = date.addingTimeInterval(seconds)
        lock.unlock()
    }

    func advance(by seconds: TimeInterval) {
        lock.lock()
        ticks = ticks.advanced(by: .seconds(seconds))
        date = date.addingTimeInterval(seconds)
        lock.unlock()
    }
}

private final class FeatureExpansionURLProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var offline = false
    private static var _requestCount = 0

    static var requestCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return _requestCount
    }

    static func reset() {
        lock.lock()
        offline = false
        _requestCount = 0
        lock.unlock()
    }

    static func configureOffline(_ isOffline: Bool) {
        lock.lock()
        offline = isOffline
        lock.unlock()
    }

    override class func canInit(with request: URLRequest) -> Bool {
        let host = request.url?.host ?? ""
        return host == "aviationweather.gov" || host == "www.simbrief.com"
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.lock.lock()
        Self._requestCount += 1
        let isOffline = Self.offline
        Self.lock.unlock()

        if isOffline {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }

        let host = request.url?.host ?? ""
        let body: Data
        if host == "aviationweather.gov" {
            body = Data(#"""
            [{
              "icaoId": "ZBAA",
              "rawOb": "METAR ZBAA 160800Z 35014G22KT 9999 FEW040 02/M12 Q1026 NOSIG",
              "rawTaf": "TAF ZBAA 160500Z 1606/1712 34012KT CAVOK",
              "wdir": 350,
              "wspd": 14,
              "wgst": 22,
              "temp": 2,
              "dewp": -12,
              "altim": 1026,
              "fltCat": "VFR",
              "reportTime": "2026-12-16T08:00:00Z"
            }]
            """#.utf8)
        } else {
            body = Data(#"""
            {
              "params": { "units": "lbs", "time_generated": "1797408000" },
              "general": { "icao_airline": "CCA", "flight_number": "4123", "route": "PEGSO B215 OVKOM", "initial_altitude": "37000", "costindex": "35" },
              "origin": { "icao_code": "ZBAA" },
              "destination": { "icao_code": "ZULS" },
              "alternate": { "icao_code": "ZUUU" },
              "aircraft": { "icaocode": "A320" },
              "weights": { "est_zfw": "132277" },
              "fuel": { "plan_ramp": "22046" }
            }
            """#.utf8)
        }

        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: 200,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
