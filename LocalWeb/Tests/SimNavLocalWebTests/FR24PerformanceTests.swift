import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
#if !os(Windows)
import Hummingbird
import HummingbirdTesting
import XCTest
@testable import SimNavCore

final class FR24PerformanceTests: XCTestCase {
    func testRouteLessManualFlightNumberUsesFlightListWithoutScheduleBranches() async throws {
        let recorder = FR24ScheduleRequestRecorder()
        let upstreamRouter = Router()
        upstreamRouter.get("/common/v1/flight/list.json") { request, _ in
            let decodedTarget = request.uri.string.removingPercentEncoding ?? request.uri.string
            await recorder.record(code: "CA1519", mode: "flight-list")
            XCTAssertTrue(decodedTarget.contains("query=CA1519"))
            XCTAssertTrue(decodedTarget.contains("fetchBy=flight"))
            let body = try Self.flightListFixtureJSON()
            var headers: HTTPFields = [:]
            headers[.contentType] = "application/json; charset=utf-8"
            return Response(
                status: .ok,
                headers: headers,
                body: .init(byteBuffer: ByteBuffer(bytes: body))
            )
        }
        upstreamRouter.get("/common/v1/airport.json") { _, _ in
            await recorder.record(code: "unexpected", mode: "schedule")
            return Response(status: .internalServerError)
        }
        let upstream = Application(router: upstreamRouter)

        try await upstream.test(.live) { client in
            let port = try XCTUnwrap(client.port)
            let baseURL = try XCTUnwrap(URL(string: "http://localhost:\(port)"))
            let root = FileManager.default.temporaryDirectory.appendingPathComponent(
                "SimNavFR24ManualHistoryTests-\(UUID().uuidString)",
                isDirectory: true
            )
            defer { try? FileManager.default.removeItem(at: root) }
            let service = FR24Service(
                rootDirectory: root.appendingPathComponent("FR24", isDirectory: true),
                sessionFileURL: root.appendingPathComponent("Config/fr24-session.json"),
                apiBaseURL: baseURL
            )
            let routeAirports: [String: Any] = [
                "departure": [String: Any](),
                "arrival": [String: Any]()
            ]

            let payload = service.manualHistoryPayload(
                routeAirports: routeAirports,
                query: "CA1519",
                limit: 0
            )
            XCTAssertNil(payload["error"])
            let flights = try XCTUnwrap(payload["flights"] as? [[String: Any]])
            XCTAssertEqual(flights.count, 2)
            XCTAssertEqual(flights.compactMap { $0["flight"] as? String }, ["CA1519", "CA1519"])
            XCTAssertEqual(flights.first?["fr24_id"] as? String, "")
            XCTAssertEqual(flights.first?["status"] as? String, "Scheduled")
            XCTAssertEqual(flights.last?["fr24_id"] as? String, "landed001")
            XCTAssertEqual(flights.last?["origin_icao"] as? String, "ZBAA")
            XCTAssertEqual(flights.last?["dest_icao"] as? String, "ZSSS")
            XCTAssertEqual(flights.last?["status"] as? String, "Landed")
            XCTAssertEqual(flights.last?["aircraft"] as? String, "B789")
            let requests = await recorder.snapshot()
            XCTAssertEqual(requests, ["flight-list:CA1519"])
        }
    }

    func testHTTP400ScheduleCodeFallbackKeepsSuccessfulSiblingBranch() async throws {
        let recorder = FR24ScheduleRequestRecorder()
        let upstreamRouter = Router()
        upstreamRouter.get("/common/v1/airport.json") { request, _ in
            let decodedTarget = request.uri.string.removingPercentEncoding ?? request.uri.string
            let code = ["PEK", "ZBAA", "LXA", "ZULS"].first {
                decodedTarget.contains("code=\($0)")
            } ?? ""
            let mode = decodedTarget.contains("plugin-setting[schedule][mode]=arrivals")
                ? "arrivals"
                : "departures"
            await recorder.record(code: code, mode: mode)
            if code == "ZBAA", mode == "departures" {
                let body = try Self.scheduleFixtureJSON(mode: mode)
                var headers: HTTPFields = [:]
                headers[.contentType] = "application/json; charset=utf-8"
                return Response(
                    status: .ok,
                    headers: headers,
                    body: .init(byteBuffer: ByteBuffer(bytes: body))
                )
            }
            let body = Data(#"{"message":"fixture rejected schedule code"}"#.utf8)
            var headers: HTTPFields = [:]
            headers[.contentType] = "application/json; charset=utf-8"
            return Response(
                status: .badRequest,
                headers: headers,
                body: .init(byteBuffer: ByteBuffer(bytes: body))
            )
        }
        let upstream = Application(router: upstreamRouter)

        try await upstream.test(.live) { client in
            let port = try XCTUnwrap(client.port)
            let baseURL = try XCTUnwrap(URL(string: "http://localhost:\(port)"))
            let root = FileManager.default.temporaryDirectory.appendingPathComponent(
                "SimNavFR24FallbackTests-\(UUID().uuidString)",
                isDirectory: true
            )
            defer { try? FileManager.default.removeItem(at: root) }
            let service = FR24Service(
                rootDirectory: root.appendingPathComponent("FR24", isDirectory: true),
                sessionFileURL: root.appendingPathComponent("Config/fr24-session.json"),
                apiBaseURL: baseURL
            )
            let routeAirports: [String: Any] = [
                "departure": [
                    "ident": "ZBAA", "icao": "ZBAA", "iata": "PEK",
                    "schedule_code": "PEK", "codes": ["ZBAA", "PEK"]
                ],
                "arrival": [
                    "ident": "ZULS", "icao": "ZULS", "iata": "LXA",
                    "schedule_code": "LXA", "codes": ["ZULS", "LXA"]
                ]
            ]

            let payload = service.searchPayload(routeAirports: routeAirports, limit: 1)
            XCTAssertNil(payload["error"])
            let flights = try XCTUnwrap(payload["flights"] as? [[String: Any]])
            XCTAssertEqual(flights.compactMap { $0["fr24_id"] as? String }, ["dep001"])
            let requests = await recorder.snapshot()
            XCTAssertTrue(requests.contains("departures:PEK"))
            XCTAssertTrue(requests.contains("departures:ZBAA"))
            XCTAssertTrue(requests.contains("arrivals:LXA"))
            XCTAssertTrue(requests.contains("arrivals:ZULS"))
        }
    }

    func testRouteScheduleBranchesRunConcurrentlyAndWarmQueryUsesSessionScopedCache() async throws {
        let recorder = FR24ScheduleTimingRecorder()
        let upstreamRouter = Router()
        upstreamRouter.get("/common/v1/airport.json") { request, _ in
            let decodedTarget = request.uri.string.removingPercentEncoding ?? request.uri.string
            let mode = decodedTarget.contains("plugin-setting[schedule][mode]=arrivals")
                ? "arrivals"
                : "departures"
            await recorder.begin(mode: mode)
            try await Task.sleep(for: .milliseconds(350))
            await recorder.end(mode: mode)
            let body = try Self.scheduleFixtureJSON(mode: mode)
            var headers: HTTPFields = [:]
            headers[.contentType] = "application/json; charset=utf-8"
            return Response(
                status: .ok,
                headers: headers,
                body: .init(byteBuffer: ByteBuffer(bytes: body))
            )
        }
        let upstream = Application(router: upstreamRouter)

        try await upstream.test(.live) { client in
            let port = try XCTUnwrap(client.port)
            let baseURL = try XCTUnwrap(URL(string: "http://localhost:\(port)"))
            let root = FileManager.default.temporaryDirectory.appendingPathComponent(
                "SimNavFR24PerformanceTests-\(UUID().uuidString)",
                isDirectory: true
            )
            defer { try? FileManager.default.removeItem(at: root) }
            let clock = FR24MutableClock(Date(timeIntervalSince1970: 1_787_280_000))
            let service = FR24Service(
                rootDirectory: root.appendingPathComponent("FR24", isDirectory: true),
                sessionFileURL: root.appendingPathComponent("Config/fr24-session.json"),
                apiBaseURL: baseURL,
                routeCacheTTL: 1,
                now: { clock.value }
            )
            let routeAirports: [String: Any] = [
                "departure": [
                    "ident": "ZBAA", "icao": "ZBAA", "iata": "PEK",
                    "schedule_code": "PEK", "codes": ["ZBAA", "PEK"]
                ],
                "arrival": [
                    "ident": "ZULS", "icao": "ZULS", "iata": "LXA",
                    "schedule_code": "LXA", "codes": ["ZULS", "LXA"]
                ]
            ]

            // Synchronous clients must not occupy the same small Linux worker
            // pool as the mock server and URLSession callbacks they wait for.
            let coldStart = DispatchTime.now().uptimeNanoseconds
            let coldResults = await withTaskGroup(of: [String: Any].self) { group in
                for _ in 0..<5 {
                    group.addTask {
                        await withCheckedContinuation { continuation in
                            Thread.detachNewThread {
                                continuation.resume(returning: service.searchPayload(
                                    routeAirports: routeAirports, limit: 2
                                ))
                            }
                        }
                    }
                }
                var values: [[String: Any]] = []
                for await value in group { values.append(value) }
                return values
            }
            let coldMilliseconds = Double(DispatchTime.now().uptimeNanoseconds - coldStart) / 1_000_000
            let cold = try XCTUnwrap(coldResults.first)
            XCTAssertEqual(coldResults.count, 5)
            XCTAssertTrue(coldResults.allSatisfy { $0["error"] == nil })
            XCTAssertNil(cold["error"])
            let flights = try XCTUnwrap(cold["flights"] as? [[String: Any]])
            XCTAssertEqual(flights.compactMap { $0["fr24_id"] as? String }, ["arr002", "dep001"])
            let coldSnapshot = await recorder.snapshot()
            XCTAssertEqual(coldSnapshot.requestCount, 2)
            XCTAssertEqual(coldSnapshot.peakConcurrent, 2)
            XCTAssertLessThan(coldMilliseconds, 600)

            let warmStart = DispatchTime.now().uptimeNanoseconds
            let warm = service.searchPayload(routeAirports: routeAirports, limit: 2)
            let warmMilliseconds = Double(DispatchTime.now().uptimeNanoseconds - warmStart) / 1_000_000
            XCTAssertNil(warm["error"])
            let warmSnapshot = await recorder.snapshot()
            XCTAssertEqual(warmSnapshot.requestCount, 2)
            XCTAssertLessThan(warmMilliseconds, 100)

            _ = service.updateAccessPayload(webCookie: "simnav_session=changed", frPl: nil)
            let refreshed = service.searchPayload(routeAirports: routeAirports, limit: 2)
            XCTAssertNil(refreshed["error"])
            let refreshedSnapshot = await recorder.snapshot()
            XCTAssertEqual(refreshedSnapshot.requestCount, 4)

            clock.advance(by: 2)
            let expired = service.searchPayload(routeAirports: routeAirports, limit: 2)
            XCTAssertNil(expired["error"])
            let expiredSnapshot = await recorder.snapshot()
            XCTAssertEqual(expiredSnapshot.requestCount, 6)
            print(
                "FR24_PERFORMANCE cold_ms=\(coldMilliseconds) warm_ms=\(warmMilliseconds) "
                + "peak_concurrent=\(coldSnapshot.peakConcurrent) request_count=\(expiredSnapshot.requestCount)"
            )
        }
    }

    private static func scheduleFixtureJSON(mode: String) throws -> Data {
        let isArrival = mode == "arrivals"
        let identifier = isArrival ? "arr002" : "dep001"
        let timestamp = isArrival ? 1_786_590_000 : 1_786_580_000
        let flight: [String: Any] = [
            "identification": [
                "id": identifier,
                "number": ["default": isArrival ? "CA4002" : "CA4001"],
                "callsign": isArrival ? "CCA4002" : "CCA4001"
            ],
            "airline": ["name": "Fixture Air"],
            "aircraft": ["model": ["code": "A320"], "registration": isArrival ? "B-0002" : "B-0001"],
            "airport": [
                "origin": ["code": ["icao": "ZBAA", "iata": "PEK"], "name": "Beijing"],
                "destination": ["code": ["icao": "ZULS", "iata": "LXA"], "name": "Lhasa"]
            ],
            "time": [
                "scheduled": ["departure": timestamp, "arrival": timestamp + 7_200],
                "real": ["departure": timestamp, "arrival": timestamp + 7_200]
            ],
            "status": ["text": "Landed"]
        ]
        let payload: [String: Any] = [
            "result": [
                "response": [
                    "airport": [
                        "pluginData": [
                            "schedule": [mode: ["data": [["flight": flight]]]]
                        ]
                    ]
                ]
            ]
        ]
        return try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
    }

    private static func flightListFixtureJSON() throws -> Data {
        func flight(id: String?, status: String, timestamp: Int) -> [String: Any] {
            let identification: [String: Any] = [
                "id": (id as Any?) ?? NSNull(),
                "number": ["default": "CA1519"],
                "callsign": id.map { _ in "CCA1519" as Any } ?? NSNull()
            ]
            let aircraft: [String: Any] = [
                "model": ["code": "B789"],
                "registration": id.map { _ in "B-0001" as Any } ?? NSNull()
            ]
            let realTimes: [String: Any] = [
                "departure": id.map { _ in (timestamp + 300) as Any } ?? NSNull(),
                "arrival": id.map { _ in (timestamp + 7_500) as Any } ?? NSNull()
            ]
            return [
                "identification": identification,
                "status": ["text": status],
                "aircraft": aircraft,
                "airport": [
                    "origin": ["code": ["icao": "ZBAA", "iata": "PEK"], "name": "Beijing"],
                    "destination": ["code": ["icao": "ZSSS", "iata": "SHA"], "name": "Shanghai"]
                ],
                "time": [
                    "scheduled": ["departure": timestamp, "arrival": timestamp + 7_200],
                    "real": realTimes
                ]
            ]
        }
        let payload: [String: Any] = [
            "result": [
                "response": [
                    "data": [
                        flight(id: nil, status: "Scheduled", timestamp: 1_787_300_000),
                        flight(id: "landed001", status: "Landed", timestamp: 1_787_200_000)
                    ]
                ]
            ]
        ]
        return try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
    }
}

private final class FR24MutableClock: @unchecked Sendable {
    private let lock = NSLock()
    private var date: Date

    init(_ date: Date) { self.date = date }

    var value: Date {
        lock.lock()
        defer { lock.unlock() }
        return date
    }

    func advance(by interval: TimeInterval) {
        lock.lock()
        date = date.addingTimeInterval(interval)
        lock.unlock()
    }
}

private actor FR24ScheduleTimingRecorder {
    private var requestCount = 0
    private var active = 0
    private var peakConcurrent = 0
    private var starts: [String: [UInt64]] = [:]
    private var ends: [String: [UInt64]] = [:]

    func begin(mode: String) {
        requestCount += 1
        active += 1
        peakConcurrent = max(peakConcurrent, active)
        starts[mode, default: []].append(DispatchTime.now().uptimeNanoseconds)
    }

    func end(mode: String) {
        ends[mode, default: []].append(DispatchTime.now().uptimeNanoseconds)
        active = max(0, active - 1)
    }

    func snapshot() -> (requestCount: Int, peakConcurrent: Int) {
        (requestCount, peakConcurrent)
    }
}

private actor FR24ScheduleRequestRecorder {
    private var requests: [String] = []

    func record(code: String, mode: String) {
        requests.append("\(mode):\(code)")
    }

    func snapshot() -> [String] {
        requests
    }
}
#endif
