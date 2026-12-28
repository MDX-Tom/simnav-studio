import Foundation
import XCTest
import SimNavCore
@testable import SimNavLocalWeb
#if !os(Windows)
import Hummingbird
import HummingbirdTesting
import HTTPTypes
#endif

final class FlightLogLibraryTests: XCTestCase {
    func testPortableUploadNamesAndTrackMatchMethods() throws {
        let processor = LocalWebRequestProcessor(settings: settings)
        var post = request("/api/log/import")
        for name in ["a%00.gpx", "a%01.gpx", "CON.gpx", "Lpt1.KML", "C:trip.gpx", "AUX.csv",
                     "PrN.gpx", "NUL.foo.gpx", "coM9.gpx", "foo%7C.gpx", "test%2A.csv"] {
            post.headers["X-SimNav-Filename"] = name
            guard case .reject(let res) = processor.uploadDecision(for: post) else {
                XCTFail("Unexpected upload name \(name)")
                continue
            }
            XCTAssertEqual(res.status, 400)
        }
        post.headers["X-SimNav-Filename"] = "Trip%20One.GPX"
        guard case .upload(let plan) = processor.uploadDecision(for: post) else { return XCTFail() }
        XCTAssertEqual(plan.fileURL.lastPathComponent, "upload.gpx")
        let get = request("/api/route/track-match", method: "GET")
        XCTAssertEqual(processor.headRejection(for: get)?.status, 405)
    }

    private typealias Object = [String: Any]
    private enum FixtureError: Error {
        case expectedGPXUpload(LocalWebUploadDecision)
    }

    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private let token = UUID().uuidString
    private let host = "127.0.0.1:8010"
    private let trip = Data("""
        <gpx version="1.1" creator="Fixture" xmlns="http://www.topografix.com/GPX/1/1">
          <trk><trkseg>
            <trkpt lat="40" lon="-74"><ele>125</ele><time>2026-01-01T00:00:00Z</time></trkpt>
            <trkpt lat="40" lon="-73.999"><time>2026-01-01T00:00:01Z</time></trkpt>
          </trkseg><trkseg>
            <trkpt lat="40" lon="-73.997"><ele>130</ele><time>2026-01-01T00:00:03Z</time></trkpt>
          </trkseg></trk>
        </gpx>
        """.utf8)

    private var settings: LocalWebSettings {
        LocalWebSettings(port: 8010, bindHost: "127.0.0.1", webRoot: root.appendingPathComponent("Web"),
                         dataRoot: root, bundledDatabaseURL: nil, writeToken: token)
    }

    override func setUpWithError() throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: root)
    }

    private func request(_ path: String, method: String = "POST") -> LocalWebTransportRequest {
        LocalWebTransportRequest(method: method, target: path, authority: host, headers: [
            "Host": host, "Origin": "http://\(host)", "X-SimNav-Token": token
        ])
    }

    private func command(_ processor: LocalWebRequestProcessor, _ payload: Object) throws -> RuntimeResponse {
        var post = request("/api/log")
        post.headers["Content-Type"] = "application/json"
        post.body = try JSONSerialization.data(withJSONObject: payload)
        return processor.response(to: post)
    }

    private func upload(_ processor: LocalWebRequestProcessor, _ bytes: Data) throws -> RuntimeResponse {
        var post = request("/api/log/import")
        post.headers["Content-Type"] = "application/octet-stream"
        post.headers["Content-Length"] = String(bytes.count)
        post.headers["X-SimNav-Filename"] = "Test%20Flight.GPX"
        XCTAssertNil(processor.headRejection(for: post))
        let decision = processor.uploadDecision(for: post)
        guard case .upload(let plan) = decision else {
            throw FixtureError.expectedGPXUpload(decision)
        }
        XCTAssertEqual(plan.fileURL.lastPathComponent, "upload.gpx")
        XCTAssertEqual(plan.maximumBytes, 512 * 1024 * 1024)
        try FileManager.default.createDirectory(at: plan.rootURL, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: plan.rootURL) }
        try bytes.write(to: plan.fileURL)
        post.bodyFileURL = plan.fileURL
        return processor.response(to: post)
    }

    private func json(_ response: RuntimeResponse, status: Int = 200,
                      file: StaticString = #filePath, line: UInt = #line) throws -> Object {
        XCTAssertEqual(response.status, status, String(decoding: response.body.prefix(160), as: UTF8.self),
                       file: file, line: line)
        XCTAssertEqual(response.contentType, "application/json", file: file, line: line)
        XCTAssertEqual(response.headers["Cache-Control"], "no-store", file: file, line: line)
        XCTAssertNil(response.fileBody, file: file, line: line)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: response.body) as? Object, file: file, line: line)
    }

    private func export(_ id: String, format: String) -> Object {
        let options: Object = [
            "format": format, "trim": 0, "events": false, "details": false,
            "pressure": false, "raw": false, "threeD": false
        ]
        return ["action": "export", "id": id, "options": options]
    }

    func testBothRoutesEnforcePOSTAndTokenBeforeAcceptingABody() throws {
        let processor = LocalWebRequestProcessor(settings: settings)
        for path in ["/api/log", "/api/log/import"] {
            for method in ["GET", "HEAD", "PUT", "DELETE"] {
                let response = processor.response(to: request(path, method: method))
                XCTAssertEqual(response.status, 405, "\(method) \(path)")
                XCTAssertTrue(response.headers["Allow"]?.contains("POST") == true)
            }
            var post = request(path)
            XCTAssertNil(processor.headRejection(for: post))
            post.headers["Origin"] = "http://example.invalid"
            XCTAssertEqual(processor.headRejection(for: post)?.status, 403)
            post = request(path)
            post.headers["X-SimNav-Token"] = nil
            XCTAssertEqual(processor.headRejection(for: post)?.status, 403)
            post.headers["X-SimNav-Token"] = UUID().uuidString
            XCTAssertEqual(processor.response(to: post).status, 403)
            post.method = "OPTIONS"
            post.headers["X-SimNav-Token"] = nil
            let preflight = processor.response(to: post)
            XCTAssertEqual(preflight.status, 204)
            let allowed = try XCTUnwrap(preflight.headers["Access-Control-Allow-Headers"])
            XCTAssertTrue(allowed.contains("X-SimNav-Token"))
            XCTAssertTrue(allowed.contains("X-SimNav-Filename"))
        }
    }

    func testImportRequiresAStagedGPXWithinTheUploadLimit() throws {
        let processor = LocalWebRequestProcessor(settings: settings)
        var post = request("/api/log/import")
        for name in ["", "plan.json", "track.txt", "..%2Ftrip.gpx", "..%5Ctrip.gpx"] {
            post.headers["X-SimNav-Filename"] = name
            guard case .reject(let response) = processor.uploadDecision(for: post) else {
                return XCTFail("Expected a rejected filename: \(name)")
            }
            XCTAssertEqual(response.status, 400)
        }
        post.headers["X-SimNav-Filename"] = "trip.gpx"
        post.headers["Content-Length"] = String(512 * 1024 * 1024 + 1)
        guard case .reject(let oversized) = processor.uploadDecision(for: post) else {
            return XCTFail("An oversized upload must be rejected before creating a file.")
        }
        XCTAssertEqual(oversized.status, 413)
        post.headers["Content-Length"] = String(trip.count)
        post.body = trip
        XCTAssertEqual(try json(processor.response(to: post), status: 400)["error"] as? String, "invalid")
        let broken = try upload(processor, Data("<gpx><trk>".utf8))
        XCTAssertNotNil(try json(broken, status: 400)["error"] as? String)
        let index = try json(command(processor, ["action": "list"]))
        XCTAssertEqual((index["records"] as? [Object])?.count, 0)
    }

    func testLocalWebRejectsDeviceControlsAndInvalidCommandPayloads() throws {
        let processor = LocalWebRequestProcessor(settings: settings)
        for action in ["start", "pause", "resume", "mark", "finish", "discard", "ingest"] {
            let response = try command(processor, ["action": action])
            XCTAssertEqual(try json(response, status: 400)["error"] as? String, "invalid", action)
        }
        var malformed = request("/api/log")
        malformed.body = Data("{".utf8)
        XCTAssertEqual(try json(processor.response(to: malformed), status: 400)["error"] as? String, "invalid")
        malformed.body = Data(repeating: 32, count: LocalWebRequestProcessor.maxRequestBodyBytes + 1)
        XCTAssertEqual(processor.response(to: malformed).status, 413)
        let unsupported = try command(processor, export("unknown", format: "shp"))
        XCTAssertEqual(try json(unsupported, status: 400)["error"] as? String, "invalid")
        let index = try json(command(processor, ["action": "list"]))
        XCTAssertNil(index["activeId"])
        XCTAssertEqual((index["records"] as? [Object])?.count, 0)
    }

    func testImportOpenEditAndDeletePayloadsPersistAcrossProcessorRestart() throws {
        let processor = LocalWebRequestProcessor(settings: settings)
        let summary = try json(upload(processor, trip))
        let id = try XCTUnwrap(summary["id"] as? String)
        XCTAssertEqual(summary["state"] as? String, "finished")
        XCTAssertEqual(summary["count"] as? Int, 3)
        XCTAssertEqual(summary["segments"] as? Int, 2)
        let open = ["action": "open", "id": id]
        let page = try json(command(processor, open))
        let revision = try XCTUnwrap(page["revision"] as? String)
        XCTAssertFalse(revision.isEmpty)
        XCTAssertEqual(page["offset"] as? Int, 0)
        XCTAssertEqual(page["pressureOffset"] as? Int, 0)
        XCTAssertEqual(page["hasMore"] as? Bool, false)
        let record = try XCTUnwrap(page["record"] as? Object)
        let points = try XCTUnwrap(record["points"] as? [Object])
        XCTAssertEqual(points.compactMap { $0["segment"] as? Int }, [1, 1, 2])
        XCTAssertEqual(points.map { $0["altitudeM"] as? Double }, [125, nil, 130])
        XCTAssertEqual((record["raw"] as? [Object])?.count, 0)
        let delta = try json(command(processor, [
            "action": "open", "id": id, "revision": revision, "offset": 3, "pressureOffset": 0
        ]))
        let tail = try XCTUnwrap(delta["record"] as? Object)
        XCTAssertEqual(delta["offset"] as? Int, 3)
        XCTAssertEqual((tail["points"] as? [Object])?.count, 0)
        let edited = try json(command(processor, [
            "action": "edit", "id": id, "name": "回程", "flight": "SN123",
            "departure": "kjfk", "arrival": "kbos", "favorite": true, "notes": "Window"
        ]))
        XCTAssertEqual(edited["id"] as? String, id)
        XCTAssertEqual(edited["departure"] as? String, "KJFK")
        XCTAssertEqual(edited["arrival"] as? String, "KBOS")

        let restarted = LocalWebRequestProcessor(settings: settings)
        let index = try json(command(restarted, ["action": "list"]))
        XCTAssertGreaterThan(try XCTUnwrap(index["bytes"] as? Int), 0)
        let records = try XCTUnwrap(index["records"] as? [Object])
        XCTAssertEqual(records.compactMap { $0["id"] as? String }, [id])
        XCTAssertEqual(records.first?["name"] as? String, "回程")
        XCTAssertEqual(records.first?["favorite"] as? Bool, true)
        XCTAssertEqual(records.first?["notes"] as? String, "Window")
        XCTAssertTrue(try json(command(restarted, ["action": "delete", "id": id])).isEmpty)
        XCTAssertEqual(try json(command(restarted, open), status: 400)["error"] as? String, "missing")
        let empty = try json(command(restarted, ["action": "list"]))
        XCTAssertEqual((empty["records"] as? [Object])?.count, 0)
    }

    func testGPXDownloadStreamsTheEntireArchiveAcrossChunkBoundaries() throws {
        let processor = LocalWebRequestProcessor(settings: settings)
        let points = (0..<3600).map { index in
            let time = String(format: "00:%02d:%02d", index / 60, index % 60)
            return """
                <trkpt lat="40" lon="110.\(10_000 + index)"><ele>125</ele><time>2026-01-01T\(time)Z</time></trkpt>
                """
        }
        let gpx = """
            <gpx version="1.1" creator="Fixture" xmlns="http://www.topografix.com/GPX/1/1">
              <trk><trkseg>\(points.joined())</trkseg></trk>
            </gpx>
            """
        let imported = try json(upload(processor, Data(gpx.utf8)))
        let id = try XCTUnwrap(imported["id"] as? String)
        let response = try command(processor, export(id, format: "gpx"))
        XCTAssertEqual(response.status, 200)
        XCTAssertEqual(response.contentType, "application/octet-stream")
        XCTAssertEqual(response.headers["Cache-Control"], "no-store")
        XCTAssertEqual(response.headers["Content-Disposition"], "attachment; filename=\"Flight-Log.gpx\"")
        XCTAssertTrue(response.headers["Access-Control-Expose-Headers"]?.contains("Content-Disposition") == true)
        XCTAssertTrue(response.body.isEmpty)
        let stream = try XCTUnwrap(response.fileBody)
        XCTAssertGreaterThan(stream.length, 256 * 1024)
        XCTAssertEqual(response.headers["Content-Length"], String(stream.length))
        var download = Data()
        while let chunk = try stream.nextChunk() {
            XCTAssertFalse(chunk.isEmpty)
            XCTAssertLessThanOrEqual(chunk.count, 256 * 1024)
            download.append(chunk)
        }
        XCTAssertEqual(download.count, stream.length)
        XCTAssertNil(try stream.nextChunk())
        let copy = try json(upload(processor, download))
        XCTAssertEqual(copy["count"] as? Int, points.count)
        XCTAssertNotEqual(copy["id"] as? String, id)
    }

#if !os(Windows)
    func testHTTPUploadAndGeoJSONDownloadKeepExplicitSegments() async throws {
        let app = Application(router: LocalWebHTTPServer(settings: settings).buildRouter())
        try await app.test(.router) { client in
            var headers: HTTPFields = [:]
            headers[try XCTUnwrap(HTTPField.Name("X-SimNav-Token"))] = token
            var uploadHeaders = headers
            uploadHeaders[.contentType] = "application/octet-stream"
            uploadHeaders[try XCTUnwrap(HTTPField.Name("X-SimNav-Filename"))] = "trip.gpx"
            let imported = try await client.execute(uri: "/api/log/import", method: .post, headers: uploadHeaders,
                                                    body: ByteBuffer(bytes: trip))
            XCTAssertEqual(imported.status, .ok)
            let summary = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(imported.body.readableBytesView)) as? Object)
            let id = try XCTUnwrap(summary["id"] as? String)
            let body = try JSONSerialization.data(withJSONObject: export(id, format: "geojson"))
            headers[.contentType] = "application/json"
            let response = try await client.execute(uri: "/api/log", method: .post, headers: headers,
                                                    body: ByteBuffer(bytes: body))
            XCTAssertEqual(response.status, .ok)
            let bytes = Data(response.body.readableBytesView)
            XCTAssertEqual(response.headers[.contentLength], String(bytes.count))
            let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: bytes) as? Object)
            XCTAssertEqual(payload["type"] as? String, "FeatureCollection")
            let features = try XCTUnwrap(payload["features"] as? [Object])
            let geometries = features.compactMap { $0["geometry"] as? Object }
            XCTAssertEqual(geometries.compactMap { $0["type"] as? String }, ["LineString", "Point"])
            let line = try XCTUnwrap(geometries.first?["coordinates"] as? [[Double]])
            XCTAssertEqual(line, [[-74, 40], [-73.999, 40]])
        }
    }
#endif

    func testFootprintsKMLAndCSVImportExportWorkflow() throws {
        let processor = LocalWebRequestProcessor(settings: settings)
        let summary = try json(upload(processor, trip))
        let id = try XCTUnwrap(summary["id"] as? String)
        _ = try json(command(processor, [
            "action": "edit", "id": id, "departure": "KJFK", "arrival": "KBOS"
        ]))

        // Export KML 3D with extrude
        let kmlResp = try command(processor, [
            "action": "export", "id": id,
            "options": [
                "format": "kml", "trim": 0, "events": false, "details": false,
                "pressure": false, "raw": false, "threeD": false, "kmlExtrude": true
            ]
        ])
        XCTAssertEqual(kmlResp.status, 200)
        XCTAssertEqual(kmlResp.headers["Content-Disposition"], "attachment; filename=\"Flight-Log.kml\"")
        let kmlStream = try XCTUnwrap(kmlResp.fileBody)
        var kmlBytes = Data()
        while let chunk = try kmlStream.nextChunk() { kmlBytes.append(chunk) }
        let kmlText = String(decoding: kmlBytes, as: UTF8.self)
        XCTAssertTrue(kmlText.contains("<kml"))
        XCTAssertTrue(kmlText.contains("<extrude>1</extrude>"))
        XCTAssertTrue(kmlText.contains("<altitudeMode>absolute</altitudeMode>"))

        // Re-import exported KML via /api/log/import
        func uploadNamed(_ name: String, _ bytes: Data) throws -> Object {
            var post = request("/api/log/import")
            post.headers["Content-Type"] = "application/octet-stream"
            post.headers["Content-Length"] = String(bytes.count)
            post.headers["X-SimNav-Filename"] = name
            guard case .upload(let plan) = processor.uploadDecision(for: post) else {
                throw FixtureError.expectedGPXUpload(processor.uploadDecision(for: post))
            }
            try FileManager.default.createDirectory(at: plan.rootURL, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: plan.rootURL) }
            try bytes.write(to: plan.fileURL)
            post.bodyFileURL = plan.fileURL
            return try json(processor.response(to: post))
        }
        let kmlCopy = try uploadNamed("roundtrip.kml", kmlBytes)
        XCTAssertEqual(kmlCopy["count"] as? Int, 3)

        // Import FR24-style CSV
        let csv = Data("""
        Timestamp,UTC,Callsign,Position,Altitude,Speed,Direction
        1767225600,2026-01-01T00:00:00Z,TEST1,"40.0000,-74.0000",1000,150,90
        1767225610,2026-01-01T00:00:10Z,TEST1,"40.0000,-73.9900",1500,160,90
        """.utf8)
        let csvCopy = try uploadNamed("fr24.csv", csv)
        XCTAssertEqual(csvCopy["count"] as? Int, 2)

        // Query footprints index across all saved tracks
        let footprints = try json(command(processor, ["action": "footprints"]))
        XCTAssertEqual(footprints["totalFlights"] as? Int, 3)
        XCTAssertEqual(footprints["airports"] as? [String], ["KBOS", "KJFK"])
        let tracks = try XCTUnwrap(footprints["tracks"] as? [Object])
        XCTAssertEqual(tracks.count, 3)
        let firstSegs = try XCTUnwrap(tracks.first?["segments"] as? [[Object]])
        XCTAssertFalse(firstSegs.isEmpty)
        XCTAssertNotNil(firstSegs.first?.first?["lat"] as? Double)
        XCTAssertNotNil(firstSegs.first?.first?["lon"] as? Double)
    }

    func testAirportDetectEndpointEnforcesMethodTokenAndResolvesAirports() throws {
        let repoDB = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("database/e_dfd_PMDG_release.s3db")
        let bundledURL = FileManager.default.fileExists(atPath: repoDB.path) ? repoDB : nil
        let cfg = LocalWebSettings(port: 8010, bindHost: "127.0.0.1", webRoot: root.appendingPathComponent("Web"),
                                   dataRoot: root, bundledDatabaseURL: bundledURL, writeToken: token)
        let processor = LocalWebRequestProcessor(settings: cfg)

        // Method & token guard
        XCTAssertEqual(processor.response(to: request("/api/airport/detect", method: "GET")).status, 405)
        var unauth = request("/api/airport/detect", method: "POST")
        unauth.headers["X-SimNav-Token"] = nil
        XCTAssertEqual(processor.headRejection(for: unauth)?.status, 403)

        var post = request("/api/airport/detect", method: "POST")
        post.headers["Content-Type"] = "application/json"
        post.body = try JSONSerialization.data(withJSONObject: [
            "start_lat": 31.1434, "start_lon": 121.8052, "start_course": 350.0,
            "end_lat": 35.5533, "end_lon": 139.7811, "end_course": 340.0
        ])
        let payload = try json(processor.response(to: post))
        if bundledURL != nil {
            let dep = try XCTUnwrap(payload["departure"] as? Object)
            let arr = try XCTUnwrap(payload["arrival"] as? Object)
            XCTAssertEqual(dep["icao"] as? String, "ZSPD")
            XCTAssertEqual(arr["icao"] as? String, "RJTT")
            XCTAssertFalse((dep["runway"] as? String ?? "").isEmpty)
            XCTAssertFalse((arr["runway"] as? String ?? "").isEmpty)
        }
    }
}
