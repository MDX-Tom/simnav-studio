import Foundation
import NIOCore
import NIOHTTP1
import NIOPosix
import SimNavCore
import XCTest
@testable import SimNavLocalWeb

final class NIOLocalWebServerTests: XCTestCase {
    func testNIOFlightLogUploadArchiveAndDeviceIsolation() async throws {
        let fixture = try await startServer()
        defer {
            Task { try? await fixture.server.shutdown() }
            try? FileManager.default.removeItem(at: fixture.dataRoot)
        }
        func post(_ body: String, file: String? = nil) async throws -> CapturedHTTPResponse {
            let route = file == nil ? "/api/log" : "/api/log/import"
            let fileHeader = file.map { "X-SimNav-Filename: \($0)\r\n" } ?? ""
            return try await sendSingleRequest(port: fixture.port, raw:
                "POST \(route) HTTP/1.1\r\nHost: 127.0.0.1:\(fixture.port)\r\n" +
                "X-SimNav-Token: \(token)\r\n\(fileHeader)Content-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)")
        }
        let bad = try await post("lat,lon\n1,2", file: "CON.csv")
        XCTAssertEqual(bad.status, 400)
        let imported = try await post("lat,lon,time\n1,2,100\n1,3,110", file: "trip.csv")
        let item = try XCTUnwrap(JSONSerialization.jsonObject(with: imported.body) as? [String: Any])
        let id = try XCTUnwrap(item["id"] as? String)
        let revision = item["revision"] as? String ?? id
        let reply = try await post(#"{"action":"archive","selection":[{"id":"\#(id)","revision":"\#(revision)"}]}"#)
        XCTAssertEqual(reply.status, 200)
        XCTAssertTrue(reply.header("content-disposition")?.contains(".simnavlog") == true)
        XCTAssertEqual(reply.body.prefix(4), Data([80, 75, 3, 4]))
        let device = try await post(#"{"action":"start"}"#)
        XCTAssertEqual(device.status, 400)
    }

    private let token = "niofixturetoken0123456789abcdef0"

    func testKeepAlivePipeliningPreservesOrderWithoutFrameInterleaving() async throws {
        let slowPayload = Data(repeating: UInt8(ascii: "A"), count: 64 * 1024)
        let fixture = try await startServer { request, _ in
            guard request.normalizedPath == "/api/test-slow" else { return nil }
            Thread.sleep(forTimeInterval: 0.15)
            return RuntimeResponse(
                status: 200,
                headers: [
                    "Cache-Control": "no-store",
                    "Content-Type": "application/octet-stream",
                    "X-Test-Seq": "1"
                ],
                body: slowPayload
            )
        }
        defer {
            Task { try? await fixture.server.shutdown() }
            try? FileManager.default.removeItem(at: fixture.dataRoot)
        }

        let host = "127.0.0.1:\(fixture.port)"
        let pipelinedRaw =
            "GET /api/test-slow HTTP/1.1\r\nHost: \(host)\r\nConnection: keep-alive\r\n\r\n" +
            "GET /healthz HTTP/1.1\r\nHost: \(host)\r\nConnection: keep-alive\r\n\r\n" +
            "GET /api/header HTTP/1.1\r\nHost: \(host)\r\nConnection: close\r\n\r\n"

        let responses = try await sendRawAndCollectResponses(
            port: fixture.port,
            rawBytes: Data(pipelinedRaw.utf8),
            expectedCount: 3
        )
        XCTAssertEqual(responses.count, 3)

        XCTAssertEqual(responses[0].status, 200)
        XCTAssertEqual(responses[0].header("x-test-seq"), "1")
        XCTAssertEqual(responses[0].header("connection")?.lowercased(), "keep-alive")
        XCTAssertEqual(responses[0].body, slowPayload)

        XCTAssertEqual(responses[1].status, 200)
        XCTAssertEqual(responses[1].header("connection")?.lowercased(), "keep-alive")
        XCTAssertEqual(responses[1].body, Data("{\"status\":\"ok\"}".utf8))

        XCTAssertEqual(responses[2].status, 200)
        XCTAssertEqual(responses[2].header("connection")?.lowercased(), "close")
        let headerJSON = try XCTUnwrap(
            JSONSerialization.jsonObject(with: responses[2].body) as? [String: Any]
        )
        XCTAssertNotNil(headerJSON["local_status"])
    }

    func testConcurrentSlowRequestsDoNotBlockStaticAndHealthChecks() async throws {
        let slowCount = max(8, System.coreCount * 2)
        let enteredSemaphore = DispatchSemaphore(value: 0)
        let releaseGate = DispatchSemaphore(value: 0)

        let fixture = try await startServer { request, shouldCancel in
            guard request.normalizedPath == "/api/test-slow" else { return nil }
            enteredSemaphore.signal()
            let deadline = Date().addingTimeInterval(5)
            while Date() < deadline && !shouldCancel() {
                if releaseGate.wait(timeout: .now() + 0.02) == .success {
                    releaseGate.signal()
                    break
                }
            }
            return RuntimeResponse(
                status: 200,
                headers: ["Content-Type": "application/json", "Cache-Control": "no-store"],
                body: Data("{\"slow\":true}".utf8)
            )
        }
        defer {
            for _ in 0..<slowCount { releaseGate.signal() }
            Task { try? await fixture.server.shutdown() }
            try? FileManager.default.removeItem(at: fixture.dataRoot)
        }

        let port = fixture.port
        let slowTasks: [Task<CapturedHTTPResponse, Error>] = (0..<slowCount).map { _ in
            Task {
                try await self.sendSingleRequest(
                    port: port,
                    raw: "GET /api/test-slow HTTP/1.1\r\nHost: 127.0.0.1:\(port)\r\nConnection: close\r\n\r\n"
                )
            }
        }

        // Wait until all requestPool slots are occupied by slow requests.
        let enteredCount = min(slowCount, 8)
        for _ in 0..<enteredCount {
            XCTAssertEqual(enteredSemaphore.wait(timeout: .now() + 5), .success)
        }

        let probeStart = Date()
        async let health = sendSingleRequest(
            port: port,
            raw: "GET /healthz HTTP/1.1\r\nHost: 127.0.0.1:\(port)\r\nConnection: close\r\n\r\n"
        )
        async let css = sendSingleRequest(
            port: port,
            raw: "GET /styles.css HTTP/1.1\r\nHost: 127.0.0.1:\(port)\r\nConnection: close\r\n\r\n"
        )
        let (healthResponse, cssResponse) = try await (health, css)
        let elapsed = Date().timeIntervalSince(probeStart)

        XCTAssertEqual(healthResponse.status, 200)
        XCTAssertEqual(healthResponse.body, Data("{\"status\":\"ok\"}".utf8))
        XCTAssertEqual(cssResponse.status, 200)
        XCTAssertFalse(cssResponse.body.isEmpty)
        XCTAssertLessThan(elapsed, 2.0, "Health and static probes must not wait behind saturated slow API workers.")

        releaseGate.signal()
        for task in slowTasks {
            let result = try await task.value
            XCTAssertEqual(result.status, 200)
        }
    }

    func testRangeStreamingFileDownloadAndContentLength() async throws {
        let fixture = try await startServer()
        defer {
            Task { try? await fixture.server.shutdown() }
            try? FileManager.default.removeItem(at: fixture.dataRoot)
        }

        let offlineRoot = fixture.dataRoot.appendingPathComponent("MapOffline", isDirectory: true)
        try FileManager.default.createDirectory(at: offlineRoot, withIntermediateDirectories: true)
        let totalLength = 512 * 1024
        let payload = Data((0..<totalLength).map { UInt8($0 & 0xff) })
        try payload.write(to: offlineRoot.appendingPathComponent("streamtest.pmtiles"))

        let host = "127.0.0.1:\(fixture.port)"
        let rangeResponse = try await sendSingleRequest(
            port: fixture.port,
            raw: "GET /api/offline-maps/pmtiles/streamtest.pmtiles HTTP/1.1\r\nHost: \(host)\r\nRange: bytes=1000-300999\r\nConnection: close\r\n\r\n"
        )
        XCTAssertEqual(rangeResponse.status, 206)
        XCTAssertEqual(rangeResponse.header("accept-ranges"), "bytes")
        XCTAssertEqual(rangeResponse.header("content-range"), "bytes 1000-300999/\(totalLength)")
        XCTAssertEqual(rangeResponse.header("content-length"), "300000")
        XCTAssertEqual(rangeResponse.body, payload.subdata(in: 1000..<301000))

        let headRangeResponse = try await sendSingleRequest(
            port: fixture.port,
            raw: "HEAD /api/offline-maps/pmtiles/streamtest.pmtiles HTTP/1.1\r\nHost: \(host)\r\nRange: bytes=1000-300999\r\nConnection: close\r\n\r\n",
            isHead: true
        )
        XCTAssertEqual(headRangeResponse.status, 206)
        XCTAssertEqual(headRangeResponse.header("content-length"), "300000")
        XCTAssertTrue(headRangeResponse.body.isEmpty)

        let fullResponse = try await sendSingleRequest(
            port: fixture.port,
            raw: "GET /api/offline-maps/pmtiles/streamtest.pmtiles HTTP/1.1\r\nHost: \(host)\r\nConnection: close\r\n\r\n"
        )
        XCTAssertEqual(fullResponse.status, 200)
        XCTAssertEqual(fullResponse.header("content-length"), String(totalLength))
        XCTAssertEqual(fullResponse.body, payload)

        let invalidRangeResponse = try await sendSingleRequest(
            port: fixture.port,
            raw: "GET /api/offline-maps/pmtiles/streamtest.pmtiles HTTP/1.1\r\nHost: \(host)\r\nRange: bytes=600000-700000\r\nConnection: close\r\n\r\n"
        )
        XCTAssertEqual(invalidRangeResponse.status, 416)
        XCTAssertEqual(invalidRangeResponse.header("content-range"), "bytes */\(totalLength)")
    }

    func testMixedCaseDuplicateHeadersAreNormalizedDeterministically() async throws {
        let fixture = try await startServer()
        defer {
            Task { try? await fixture.server.shutdown() }
            try? FileManager.default.removeItem(at: fixture.dataRoot)
        }

        let host = "127.0.0.1:\(fixture.port)"
        for _ in 0..<5 {
            let duplicateOrigin = try await sendSingleRequest(
                port: fixture.port,
                raw: "GET /api/header HTTP/1.1\r\nHost: \(host)\r\nOrigin: http://\(host)\r\norigin: http://evil.invalid\r\nConnection: close\r\n\r\n"
            )
            XCTAssertEqual(duplicateOrigin.status, 403)
            XCTAssertNil(duplicateOrigin.header("access-control-allow-origin"))

            let duplicateHost = try await sendSingleRequest(
                port: fixture.port,
                raw: "GET /healthz HTTP/1.1\r\nHost: \(host)\r\nhost: evil.invalid\r\nConnection: close\r\n\r\n"
            )
            XCTAssertEqual(duplicateHost.status, 403)

            let duplicateToken = try await sendSingleRequest(
                port: fixture.port,
                raw: "POST /api/procedure-preview/sid/BIAR HTTP/1.1\r\nHost: \(host)\r\nx-simnav-token: invalid-token-value\r\nX-SimNav-Token: \(token)\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"
            )
            XCTAssertEqual(duplicateToken.status, 403)
        }
    }

    func testPayloadTooLargeReturns413WithConnectionCloseAndIsNotOverwrittenBy400() async throws {
        let fixture = try await startServer()
        defer {
            Task { try? await fixture.server.shutdown() }
            try? FileManager.default.removeItem(at: fixture.dataRoot)
        }

        let host = "127.0.0.1:\(fixture.port)"
        let oversizedCount = LocalWebRequestProcessor.maxRequestBodyBytes + 65_536
        let headerText = [
            "POST /api/route/track-match HTTP/1.1",
            "Host: \(host)",
            "Origin: http://\(host)",
            "X-SimNav-Token: \(token)",
            "Content-Type: application/json",
            "Content-Length: \(oversizedCount)",
            "Connection: keep-alive",
            "",
            ""
        ].joined(separator: "\r\n")
        var raw = Data(headerText.utf8)
        raw.append(Data(repeating: UInt8(ascii: "x"), count: oversizedCount))

        let tooLargeResponse = try await sendRawAndCollectResponses(
            port: fixture.port,
            rawBytes: raw,
            expectedCount: 1,
            ignoreWriteErrors: true
        )
        XCTAssertEqual(tooLargeResponse.count, 1)
        XCTAssertEqual(tooLargeResponse[0].status, 413)
        XCTAssertEqual(tooLargeResponse[0].header("connection")?.lowercased(), "close")

        let oversizedUploadHeader = [
            "POST /api/databases/import HTTP/1.1",
            "Host: \(host)",
            "Origin: http://\(host)",
            "X-SimNav-Token: \(token)",
            "X-SimNav-Filename: oversized.s3db",
            "Content-Length: 9000000000",
            "Connection: keep-alive",
            "",
            ""
        ].joined(separator: "\r\n")
        let upload413 = try await sendRawAndCollectResponses(
            port: fixture.port,
            rawBytes: Data(oversizedUploadHeader.utf8),
            expectedCount: 1,
            ignoreWriteErrors: true
        )
        XCTAssertEqual(upload413.count, 1)
        XCTAssertEqual(upload413[0].status, 413)
        XCTAssertEqual(upload413[0].header("connection")?.lowercased(), "close")
    }

    func testSecurityOriginNoReflectionNormalizedMapHTMLNoStoreAndFR24MatchCSRF() async throws {
        let fixture = try await startServer()
        defer {
            Task { try? await fixture.server.shutdown() }
            try? FileManager.default.removeItem(at: fixture.dataRoot)
        }

        let host = "127.0.0.1:\(fixture.port)"
        let validOrigin = "http://\(host)"

        // 403 invalid Origin must never reflect Access-Control-Allow-Origin.
        let badOrigin = try await sendSingleRequest(
            port: fixture.port,
            raw: "GET /api/header HTTP/1.1\r\nHost: \(host)\r\nOrigin: http://evil.example\r\nConnection: close\r\n\r\n"
        )
        XCTAssertEqual(badOrigin.status, 403)
        XCTAssertNil(badOrigin.header("access-control-allow-origin"))

        // Normalized map.html paths must inject the write token and send Cache-Control: no-store.
        for path in ["/", "/map.html", "//map.html", "/./map.html"] {
            let page = try await sendSingleRequest(
                port: fixture.port,
                raw: "GET \(path) HTTP/1.1\r\nHost: \(host)\r\nConnection: close\r\n\r\n"
            )
            XCTAssertEqual(page.status, 200, path)
            XCTAssertEqual(page.header("cache-control"), "no-store", path)
            let html = String(decoding: page.body, as: UTF8.self)
            XCTAssertTrue(html.contains(token), path)
            XCTAssertFalse(html.contains("__SIMNAV_WRITE_TOKEN__"), path)
        }

        // GET /api/route/fr24-match must be rejected with 405 (even with a token).
        let getFR24Match = try await sendSingleRequest(
            port: fixture.port,
            raw: "GET /api/route/fr24-match?departure=ZBAA&arrival=ZULS HTTP/1.1\r\nHost: \(host)\r\nOrigin: \(validOrigin)\r\nX-SimNav-Token: \(token)\r\nConnection: close\r\n\r\n"
        )
        XCTAssertEqual(getFR24Match.status, 405)
        XCTAssertTrue(getFR24Match.header("allow")?.contains("POST") == true)
        XCTAssertTrue(String(decoding: getFR24Match.body, as: UTF8.self).contains("POST"))

        // POST /api/route/fr24-match without token must be rejected with 403.
        let postWithoutToken = try await sendSingleRequest(
            port: fixture.port,
            raw: "POST /api/route/fr24-match?departure=ZBAA&arrival=ZULS HTTP/1.1\r\nHost: \(host)\r\nOrigin: \(validOrigin)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )
        XCTAssertEqual(postWithoutToken.status, 403)

        // POST /api/route/fr24-match with valid token + Origin must pass LocalWeb CSRF/method gate.
        let authorizedPostRequest = LocalWebTransportRequest(
            method: "POST",
            target: "/api/route/fr24-match?departure=ZBAA&arrival=ZULS",
            authority: host,
            headers: [
                "host": host,
                "origin": validOrigin,
                "x-simnav-token": token
            ]
        )
        XCTAssertNil(fixture.processor.headRejection(for: authorizedPostRequest))

        let postWithToken = try await sendSingleRequest(
            port: fixture.port,
            raw: "POST /api/route/fr24-match?departure=ZBAA&arrival=ZULS HTTP/1.1\r\nHost: \(host)\r\nOrigin: \(validOrigin)\r\nX-SimNav-Token: \(token)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )
        XCTAssertNotEqual(postWithToken.status, 403)
        XCTAssertNil(postWithToken.header("allow"))
        XCTAssertEqual(postWithToken.header("access-control-allow-origin"), validOrigin)
        XCTAssertFalse(String(decoding: postWithToken.body, as: UTF8.self).contains("requires POST"))
    }

    func testSettingsPrefersEnvironmentWriteTokenAndPreservesCLIFallback() throws {
        let webRoot = workspaceRoot().appendingPathComponent("NavPlanner/Resources/Web")
        let dataRoot = FileManager.default.temporaryDirectory.appendingPathComponent(
            "SimNavSettingsTokenTests-\(UUID().uuidString)",
            isDirectory: true
        )
        let envToken = "envtoken0123456789abcdef01234567"
        let cliToken = "clitoken0123456789abcdef01234567"

        let envWins = try LocalWebSettings.load(
            arguments: ["--web-root", webRoot.path, "--write-token", cliToken],
            environment: [
                "SIMNAV_DATA_DIR": dataRoot.path,
                "SIMNAV_WRITE_TOKEN": envToken
            ]
        )
        XCTAssertEqual(envWins.writeToken, envToken)

        let cliFallback = try LocalWebSettings.load(
            arguments: ["--web-root", webRoot.path, "--write-token", cliToken],
            environment: [
                "SIMNAV_DATA_DIR": dataRoot.path
            ]
        )
        XCTAssertEqual(cliFallback.writeToken, cliToken)
    }

    func testBrowserSessionClearRequiresProfileMarkerFile() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(
            "SimNavProfileMarkerTests-\(UUID().uuidString)",
            isDirectory: true
        )
        defer { try? FileManager.default.removeItem(at: root) }

        let unmarkedDir = root.appendingPathComponent("simnav-unrelated", isDirectory: true)
        try FileManager.default.createDirectory(at: unmarkedDir, withIntermediateDirectories: true)
        let keepFile = unmarkedDir.appendingPathComponent("keep.txt")
        try Data("important".utf8).write(to: keepFile)

        let unmarkedBrowser = LocalWebFR24BrowserFetch(configuration: .init(
            profileRoot: unmarkedDir,
            browserExecutableURL: nil,
            apiBaseURL: URL(string: "https://api.flightradar24.com")!,
            websiteBaseURL: URL(string: "https://www.flightradar24.com")!,
            useNativeWebKitVerification: false
        ))
        XCTAssertThrowsError(try unmarkedBrowser.clearBrowserSession())
        XCTAssertTrue(FileManager.default.fileExists(atPath: keepFile.path))

        let markedDir = root.appendingPathComponent("FR24Browser", isDirectory: true)
        try FileManager.default.createDirectory(at: markedDir, withIntermediateDirectories: true)
        try Data("simnav-fr24-browser-profile\n".utf8).write(
            to: markedDir.appendingPathComponent(".simnav-browser-profile")
        )
        let markedBrowser = LocalWebFR24BrowserFetch(configuration: .init(
            profileRoot: markedDir,
            browserExecutableURL: nil,
            apiBaseURL: URL(string: "https://api.flightradar24.com")!,
            websiteBaseURL: URL(string: "https://www.flightradar24.com")!,
            useNativeWebKitVerification: false
        ))
        try markedBrowser.clearBrowserSession()
        XCTAssertFalse(FileManager.default.fileExists(atPath: markedDir.path))
    }

    func testPhase3RoutesEnforceCSRFMethodAndOriginGatesOnSwiftNIO() async throws {
        let fixture = try await startServer()
        defer {
            Task { try? await fixture.server.shutdown() }
            try? FileManager.default.removeItem(at: fixture.dataRoot)
        }
        let host = "127.0.0.1:\(fixture.port)"
        let origin = "http://\(host)"

        // 1. Read-only GET routes
        for path in ["/api/weather/metar?icao=BAD", "/api/simbrief/ofp?username=", "/api/telemetry/state"] {
            let ok = try await sendRawAndCollectResponses(
                port: fixture.port,
                rawBytes: Data("GET \(path) HTTP/1.1\r\nHost: \(host)\r\nConnection: close\r\n\r\n".utf8),
                expectedCount: 1
            )[0]
            XCTAssertEqual(ok.status, 200, "NIO GET \(path) must succeed")

            let evil = try await sendRawAndCollectResponses(
                port: fixture.port,
                rawBytes: Data("GET \(path) HTTP/1.1\r\nHost: \(host)\r\nOrigin: https://evil.example\r\nConnection: close\r\n\r\n".utf8),
                expectedCount: 1
            )[0]
            XCTAssertEqual(evil.status, 403)
            XCTAssertNil(evil.header("access-control-allow-origin"))

            let postNoToken = try await sendRawAndCollectResponses(
                port: fixture.port,
                rawBytes: Data("POST \(path) HTTP/1.1\r\nHost: \(host)\r\nOrigin: \(origin)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8),
                expectedCount: 1
            )[0]
            XCTAssertEqual(postNoToken.status, 403)

            let postWithToken = try await sendRawAndCollectResponses(
                port: fixture.port,
                rawBytes: Data("POST \(path) HTTP/1.1\r\nHost: \(host)\r\nOrigin: \(origin)\r\nX-SimNav-Token: \(token)\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8),
                expectedCount: 1
            )[0]
            XCTAssertEqual(postWithToken.status, 405)
            XCTAssertEqual(postWithToken.header("allow"), "GET, HEAD, OPTIONS")
        }

        // 2. Write-only POST routes
        let postCases: [(path: String, body: String)] = [
            ("/api/telemetry/config", #"{"enabled":false,"clear_trail":true}"#),
            ("/api/telemetry/update", #"{"lat":40.08,"lon":116.58,"altitude_ft":3000}"#)
        ]
        for item in postCases {
            let badGet = try await sendRawAndCollectResponses(
                port: fixture.port,
                rawBytes: Data("GET \(item.path) HTTP/1.1\r\nHost: \(host)\r\nConnection: close\r\n\r\n".utf8),
                expectedCount: 1
            )[0]
            XCTAssertEqual(badGet.status, 405)
            XCTAssertEqual(badGet.header("allow"), "POST, OPTIONS")

            let noToken = try await sendRawAndCollectResponses(
                port: fixture.port,
                rawBytes: Data("POST \(item.path) HTTP/1.1\r\nHost: \(host)\r\nOrigin: \(origin)\r\nContent-Type: application/json\r\nContent-Length: \(item.body.utf8.count)\r\nConnection: close\r\n\r\n\(item.body)".utf8),
                expectedCount: 1
            )[0]
            XCTAssertEqual(noToken.status, 403)

            let evilOrigin = try await sendRawAndCollectResponses(
                port: fixture.port,
                rawBytes: Data("POST \(item.path) HTTP/1.1\r\nHost: \(host)\r\nOrigin: https://evil.example\r\nX-SimNav-Token: \(token)\r\nContent-Type: application/json\r\nContent-Length: \(item.body.utf8.count)\r\nConnection: close\r\n\r\n\(item.body)".utf8),
                expectedCount: 1
            )[0]
            XCTAssertEqual(evilOrigin.status, 403)
            XCTAssertNil(evilOrigin.header("access-control-allow-origin"))

            let preflight = try await sendRawAndCollectResponses(
                port: fixture.port,
                rawBytes: Data("OPTIONS \(item.path) HTTP/1.1\r\nHost: \(host)\r\nOrigin: \(origin)\r\nConnection: close\r\n\r\n".utf8),
                expectedCount: 1
            )[0]
            XCTAssertEqual(preflight.status, 204)

            let allowed = try await sendRawAndCollectResponses(
                port: fixture.port,
                rawBytes: Data("POST \(item.path) HTTP/1.1\r\nHost: \(host)\r\nOrigin: \(origin)\r\nX-SimNav-Token: \(token)\r\nContent-Type: application/json\r\nContent-Length: \(item.body.utf8.count)\r\nConnection: close\r\n\r\n\(item.body)".utf8),
                expectedCount: 1
            )[0]
            XCTAssertEqual(allowed.status, 200)
        }
    }

    // MARK: - Helpers

    private struct ServerFixture {
        let server: NIOHTTPServer.RunningServer
        let processor: LocalWebRequestProcessor
        let port: Int
        let dataRoot: URL
    }

    private struct CapturedHTTPResponse: Sendable {
        let status: Int
        let headers: [(String, String)]
        let body: Data

        func header(_ name: String) -> String? {
            let lowered = name.lowercased()
            return headers.first { $0.0.lowercased() == lowered }?.1
        }
    }

    private func startServer(
        override: NIOHTTPServer.TestResponseOverride? = nil
    ) async throws -> ServerFixture {
        let port = try reserveLoopbackPort()
        let dataRoot = FileManager.default.temporaryDirectory.appendingPathComponent(
            "SimNavNIOServerTests-\(UUID().uuidString)",
            isDirectory: true
        )
        let settings = LocalWebSettings(
            port: port,
            bindHost: "127.0.0.1",
            webRoot: workspaceRoot().appendingPathComponent("NavPlanner/Resources/Web", isDirectory: true),
            dataRoot: dataRoot,
            bundledDatabaseURL: nil,
            writeToken: token
        )
        let server = NIOHTTPServer(settings: settings, testResponseOverride: override)
        let running = try await server.start()
        return ServerFixture(
            server: running,
            processor: server.processor,
            port: running.port,
            dataRoot: dataRoot
        )
    }

    private func reserveLoopbackPort() throws -> Int {
        let group = MultiThreadedEventLoopGroup(numberOfThreads: 1)
        defer { try? group.syncShutdownGracefully() }
        let channel = try ServerBootstrap(group: group)
            .serverChannelOption(ChannelOptions.socketOption(.so_reuseaddr), value: 1)
            .bind(host: "127.0.0.1", port: 0)
            .wait()
        defer { try? channel.close().wait() }
        return try XCTUnwrap(channel.localAddress?.port)
    }

    private func sendSingleRequest(
        port: Int,
        raw: String,
        isHead: Bool = false
    ) async throws -> CapturedHTTPResponse {
        let responses = try await sendRawAndCollectResponses(
            port: port,
            rawBytes: Data(raw.utf8),
            expectedCount: 1,
            isHead: isHead
        )
        return try XCTUnwrap(responses.first)
    }

    private func sendRawAndCollectResponses(
        port: Int,
        rawBytes: Data,
        expectedCount: Int,
        isHead: Bool = false,
        ignoreWriteErrors: Bool = false
    ) async throws -> [CapturedHTTPResponse] {
        let group = MultiThreadedEventLoopGroup(numberOfThreads: 1)
        let eventLoop = group.next()
        let promise = eventLoop.makePromise(of: [CapturedHTTPResponse].self)
        let collector = RawWireHTTPResponseCollector(
            expectedCount: expectedCount,
            isHead: isHead,
            promise: promise
        )
        let bootstrap = ClientBootstrap(group: eventLoop)
            .connectTimeout(.seconds(5))
            .channelOption(ChannelOptions.tcpOption(.tcp_nodelay), value: 1)
            .channelInitializer { channel in
                channel.eventLoop.makeCompletedFuture {
                    try channel.pipeline.syncOperations.addHandler(collector)
                }
            }
        var channel: Channel?
        var timeoutTask: Scheduled<Void>?
        do {
            let connected = try await bootstrap.connect(host: "127.0.0.1", port: port).get()
            channel = connected
            timeoutTask = connected.eventLoop.scheduleTask(in: .seconds(10)) {
                collector.fail(NSError(
                    domain: "NIOLocalWebServerTests",
                    code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "Timed out waiting for \(expectedCount) HTTP response(s)."]
                ))
                connected.close(promise: nil)
            }

            var buffer = connected.allocator.buffer(capacity: rawBytes.count)
            buffer.writeBytes(rawBytes)
            do {
                try await connected.writeAndFlush(buffer).get()
            } catch {
                if !ignoreWriteErrors {
                    throw error
                }
            }
            let result = try await promise.futureResult.get()
            timeoutTask?.cancel()
            try? await connected.close().get()
            try? await group.shutdownGracefully()
            return result
        } catch {
            timeoutTask?.cancel()
            if let channel {
                try? await channel.close().get()
            }
            try? await group.shutdownGracefully()
            throw error
        }
    }

    private final class RawWireHTTPResponseCollector: ChannelInboundHandler, @unchecked Sendable {
        typealias InboundIn = ByteBuffer

        private let expectedCount: Int
        private let isHead: Bool
        private let promise: EventLoopPromise<[CapturedHTTPResponse]>
        private var buffer = Data()
        private var responses: [CapturedHTTPResponse] = []
        private var completed = false

        init(
            expectedCount: Int,
            isHead: Bool,
            promise: EventLoopPromise<[CapturedHTTPResponse]>
        ) {
            self.expectedCount = expectedCount
            self.isHead = isHead
            self.promise = promise
        }

        func fail(_ error: Error) {
            guard !completed else { return }
            completed = true
            promise.fail(error)
        }

        func channelRead(context: ChannelHandlerContext, data: NIOAny) {
            let chunk = unwrapInboundIn(data)
            buffer.append(contentsOf: chunk.readableBytesView)
            parseAvailableResponses(context: context, eof: false)
        }

        func errorCaught(context: ChannelHandlerContext, error: Error) {
            parseAvailableResponses(context: context, eof: true)
            if responses.count >= expectedCount {
                completeSuccess()
            } else {
                fail(error)
            }
            context.close(promise: nil)
        }

        func channelInactive(context: ChannelHandlerContext) {
            parseAvailableResponses(context: context, eof: true)
            if !completed {
                if responses.count >= expectedCount {
                    completeSuccess()
                } else {
                    fail(NSError(
                        domain: "NIOLocalWebServerTests",
                        code: 2,
                        userInfo: [NSLocalizedDescriptionKey: "Channel closed after \(responses.count) of \(expectedCount) responses."]
                    ))
                }
            }
            context.fireChannelInactive()
        }

        private func parseAvailableResponses(context: ChannelHandlerContext, eof: Bool) {
            let delimiter = Data("\r\n\r\n".utf8)
            while responses.count < expectedCount {
                guard let headerRange = buffer.range(of: delimiter) else {
                    return
                }
                let headerData = buffer.subdata(in: buffer.startIndex..<headerRange.lowerBound)
                let headerText = String(decoding: headerData, as: UTF8.self)
                let lines = headerText.components(separatedBy: "\r\n")
                guard let statusLine = lines.first else {
                    fail(NSError(domain: "NIOLocalWebServerTests", code: 3, userInfo: [NSLocalizedDescriptionKey: "Missing HTTP status line."]))
                    return
                }
                let statusParts = statusLine.split(separator: " ", maxSplits: 2)
                guard statusParts.count >= 2, let statusCode = Int(statusParts[1]) else {
                    fail(NSError(domain: "NIOLocalWebServerTests", code: 4, userInfo: [NSLocalizedDescriptionKey: "Invalid HTTP status line: \(statusLine)"]))
                    return
                }
                var headers: [(String, String)] = []
                var contentLength: Int?
                for line in lines.dropFirst() {
                    guard let colon = line.firstIndex(of: ":") else { continue }
                    let name = String(line[..<colon]).trimmingCharacters(in: .whitespaces)
                    let value = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
                    headers.append((name, value))
                    if name.caseInsensitiveCompare("Content-Length") == .orderedSame {
                        contentLength = Int(value)
                    }
                }

                let bodyStart = headerRange.upperBound
                let bodyLength: Int
                if isHead || statusCode == 204 || statusCode == 304 || (100..<200).contains(statusCode) {
                    bodyLength = 0
                } else if let contentLength {
                    bodyLength = contentLength
                } else if eof {
                    bodyLength = buffer.endIndex - bodyStart
                } else {
                    return
                }

                guard buffer.endIndex - bodyStart >= bodyLength else {
                    return
                }
                let bodyEnd = bodyStart + bodyLength
                let body = buffer.subdata(in: bodyStart..<bodyEnd)
                buffer.removeSubrange(buffer.startIndex..<bodyEnd)
                responses.append(CapturedHTTPResponse(
                    status: statusCode,
                    headers: headers,
                    body: body
                ))
            }
            if responses.count >= expectedCount {
                completeSuccess()
                context.close(promise: nil)
            }
        }

        private func completeSuccess() {
            guard !completed else { return }
            completed = true
            promise.succeed(responses)
        }
    }

    private func workspaceRoot() -> URL {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<4 {
            root.deleteLastPathComponent()
        }
        return root
    }
}
