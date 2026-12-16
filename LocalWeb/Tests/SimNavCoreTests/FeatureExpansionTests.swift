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

        // Send UTF-8 JSON UDP packet (far enough away to append a 2nd trail point)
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
                XCTAssertGreaterThanOrEqual(trail.count, 2)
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

    private func makeXPlaneDATAPacket(
        lat: Float,
        lon: Float,
        altitudeFt: Float,
        headingDeg: Float,
        groundSpeedKt: Float,
        verticalSpeedFpm: Float
    ) -> Data {
        var packet = Data([0x44, 0x41, 0x54, 0x41, 0x00]) // "DATA\0"
        func appendGroup(_ index: Int32, _ values: [Float]) {
            var leIndex = UInt32(bitPattern: index).littleEndian
            withUnsafeBytes(of: &leIndex) { packet.append(contentsOf: $0) }
            for i in 0..<8 {
                let val: Float = i < values.count ? values[i] : -999
                var bits = val.bitPattern.littleEndian
                withUnsafeBytes(of: &bits) { packet.append(contentsOf: $0) }
            }
        }
        appendGroup(3, [-999, -999, -999, groundSpeedKt])
        appendGroup(4, [-999, -999, verticalSpeedFpm])
        appendGroup(17, [-999, -999, headingDeg, headingDeg])
        appendGroup(20, [lat, lon, altitudeFt, -999])
        return packet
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
