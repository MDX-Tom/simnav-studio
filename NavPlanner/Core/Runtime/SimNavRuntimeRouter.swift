import Foundation
#if canImport(CoreFoundation)
import CoreFoundation
#endif

public struct RuntimeRouteDescriptor: Hashable, Sendable {
    public let method: String
    public let path: String

    public init(method: String, path: String) {
        self.method = method
        self.path = path
    }
}

public final class SimNavRuntimeRouter: @unchecked Sendable {
    public static let coreRoutes = [
        RuntimeRouteDescriptor(method: "GET", path: "/header"),
        RuntimeRouteDescriptor(method: "GET", path: "/search"),
        RuntimeRouteDescriptor(method: "GET", path: "/airport/{ident}"),
        RuntimeRouteDescriptor(method: "POST", path: "/airport/detect"),
        RuntimeRouteDescriptor(method: "GET", path: "/procedure/{type}/{airport}/{procedure}/{transition}"),
        RuntimeRouteDescriptor(method: "POST", path: "/procedure-preview/{type}/{airport}"),
        RuntimeRouteDescriptor(method: "GET", path: "/airway/{airway}"),
        RuntimeRouteDescriptor(method: "GET", path: "/nav-overlay"),
        RuntimeRouteDescriptor(method: "GET", path: "/route/resolve"),
        RuntimeRouteDescriptor(method: "POST", path: "/route/track-match"),
        RuntimeRouteDescriptor(method: "GET", path: "/route/fr24-match"),
        RuntimeRouteDescriptor(method: "POST", path: "/route/fr24-match"),
        RuntimeRouteDescriptor(method: "GET", path: "/databases/list"),
        RuntimeRouteDescriptor(method: "POST", path: "/databases/import"),
        RuntimeRouteDescriptor(method: "POST", path: "/databases/select"),
        RuntimeRouteDescriptor(method: "POST", path: "/databases/delete"),
        RuntimeRouteDescriptor(method: "POST", path: "/databases/restore-bundled"),
        RuntimeRouteDescriptor(method: "GET", path: "/offline-maps"),
        RuntimeRouteDescriptor(method: "POST", path: "/offline-maps/import"),
        RuntimeRouteDescriptor(method: "POST", path: "/offline-maps/select"),
        RuntimeRouteDescriptor(method: "POST", path: "/offline-maps/delete"),
        RuntimeRouteDescriptor(method: "POST", path: "/offline-maps/compact"),
        RuntimeRouteDescriptor(method: "POST", path: "/offline-maps/estimate"),
        RuntimeRouteDescriptor(method: "POST", path: "/offline-maps/download"),
        RuntimeRouteDescriptor(method: "POST", path: "/offline-maps/cancel"),
        RuntimeRouteDescriptor(method: "GET", path: "/offline-maps/tile/{z}/{x}/{y}"),
        RuntimeRouteDescriptor(method: "GET", path: "/offline-maps/resource/{name}/{z}/{x}/{y}"),
        RuntimeRouteDescriptor(method: "GET", path: "/offline-maps/elevation/{id}/{z}/{x}/{y}.png"),
        RuntimeRouteDescriptor(method: "GET", path: "/offline-maps/pmtiles/{name}.pmtiles"),
        RuntimeRouteDescriptor(method: "GET", path: "/map-cache/status"),
        RuntimeRouteDescriptor(method: "GET", path: "/map-cache/ready"),
        RuntimeRouteDescriptor(method: "POST", path: "/map-cache/clear"),
        RuntimeRouteDescriptor(method: "GET", path: "/map-cache/{provider}/{z}/{x}/{y}"),
        RuntimeRouteDescriptor(method: "GET", path: "/terrain/terrarium/{z}/{x}/{y}.png"),
        RuntimeRouteDescriptor(method: "GET", path: "/weather/open-meteo"),
        RuntimeRouteDescriptor(method: "GET", path: "/weather/metar"),
        RuntimeRouteDescriptor(method: "GET", path: "/simbrief/ofp"),
        RuntimeRouteDescriptor(method: "GET", path: "/telemetry/state"),
        RuntimeRouteDescriptor(method: "POST", path: "/telemetry/config"),
        RuntimeRouteDescriptor(method: "POST", path: "/telemetry/update"),
        RuntimeRouteDescriptor(method: "POST", path: "/log"),
        RuntimeRouteDescriptor(method: "POST", path: "/log/import"),
        RuntimeRouteDescriptor(method: "GET", path: "/fr24/cache/status"),
        RuntimeRouteDescriptor(method: "GET", path: "/fr24/cache/list"),
        RuntimeRouteDescriptor(method: "GET", path: "/fr24/cache/file/{cacheKey}"),
        RuntimeRouteDescriptor(method: "POST", path: "/fr24/cache/delete"),
        RuntimeRouteDescriptor(method: "POST", path: "/fr24/cache/favorite"),
        RuntimeRouteDescriptor(method: "POST", path: "/fr24/cache/share"),
        RuntimeRouteDescriptor(method: "POST", path: "/fr24/cache/clear"),
        RuntimeRouteDescriptor(method: "GET", path: "/fr24/access/status"),
        RuntimeRouteDescriptor(method: "POST", path: "/fr24/access/probe"),
        RuntimeRouteDescriptor(method: "POST", path: "/fr24/access/update"),
        RuntimeRouteDescriptor(method: "POST", path: "/fr24/access/clear"),
        RuntimeRouteDescriptor(method: "POST", path: "/fr24/browser/open"),
        RuntimeRouteDescriptor(method: "POST", path: "/fr24/browser/sync"),
        RuntimeRouteDescriptor(method: "GET", path: "/fr24/browser/status"),
        RuntimeRouteDescriptor(method: "GET", path: "/fr24/search"),
        RuntimeRouteDescriptor(method: "GET", path: "/fr24/history"),
        RuntimeRouteDescriptor(method: "GET", path: "/fr24/manual-history"),
        RuntimeRouteDescriptor(method: "POST", path: "/fr24/download")
    ]

    private let plannerService: PlannerService
    private let mapStore: MapStore?
    private let onlineTileCache: SimNavOnlineTileCache?
    private let fr24Service: FR24Service
    private let exposesLocalFilePaths: Bool
    private let weatherProxy: SimNavWeatherProxy
    private let telemetryService: TelemetryService
    private let flightLog: FlightLogService?
    private static let transparentTile = Data(
        base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg=="
    ) ?? Data()

    public convenience init(
        configuration: RuntimeConfiguration,
        fileManager: FileManager = .default,
        fr24BrowserFetcher: FR24BrowserFetching? = nil,
        fr24APIBaseURL: URL = URL(string: "https://api.flightradar24.com")!
    ) {
        let dataStore = LocalDataStore(
            fileManager: fileManager,
            rootDirectory: configuration.dataRoot,
            bundledDatabaseURL: configuration.bundledDatabaseURL
        )
        let plannerService = PlannerService(
            dataStore: dataStore,
            performanceSubsystem: configuration.performanceSubsystem
        )
        let mapStore = MapStore(
            fileManager: fileManager,
            rootDirectory: configuration.dataRoot.appendingPathComponent("MapOffline", isDirectory: true)
        )
        let onlineTileCache = SimNavOnlineTileCache(
            fileManager: fileManager,
            rootDirectory: configuration.dataRoot.appendingPathComponent("MapCacheV3", isDirectory: true)
        )
        let fr24Service = FR24Service(
            fileManager: fileManager,
            rootDirectory: configuration.dataRoot.appendingPathComponent("FR24", isDirectory: true),
            sessionFileURL: configuration.dataRoot
                .appendingPathComponent("Config", isDirectory: true)
                .appendingPathComponent("fr24-session.json"),
            browserFetcher: fr24BrowserFetcher,
            apiBaseURL: fr24APIBaseURL
        )
        self.init(
            plannerService: plannerService,
            mapStore: mapStore,
            onlineTileCache: onlineTileCache,
            fr24Service: fr24Service,
            weatherProxy: SimNavWeatherProxy(),
            telemetryService: TelemetryService(),
            flightLog: FlightLogService(root: configuration.dataRoot, deviceHost: false),
            exposesLocalFilePaths: false
        )
    }

    init(
        plannerService: PlannerService,
        mapStore: MapStore? = nil,
        onlineTileCache: SimNavOnlineTileCache? = nil,
        fr24Service: FR24Service = FR24Service(),
        weatherProxy: SimNavWeatherProxy = SimNavWeatherProxy(),
        telemetryService: TelemetryService = TelemetryService(),
        flightLog: FlightLogService? = nil,
        exposesLocalFilePaths: Bool = true
    ) {
        self.plannerService = plannerService
        self.mapStore = mapStore
        self.onlineTileCache = onlineTileCache
        self.fr24Service = fr24Service
        self.weatherProxy = weatherProxy
        self.telemetryService = telemetryService
        self.flightLog = flightLog
        self.exposesLocalFilePaths = exposesLocalFilePaths
    }

    private static let literalPaths = Set(coreRoutes.map(\.path).filter { !$0.contains("{") })
    private static let parameterizedPaths = coreRoutes.filter { $0.path.contains("{") }.map {
        $0.path.split(separator: "/")
    }

    public func canHandle(_ request: RuntimeRequest) -> Bool {
        let path = normalizedAPIPath(request.path)
        if Self.literalPaths.contains(path) { return true }
        let parts = path.split(separator: "/")
        // These resource adapters accept version segments, demand suffixes,
        // legacy aliases and provider-specific errors beyond the base contract.
        switch parts.first {
        case "offline-maps", "map-cache", "terrain", "fr24": return true
        case "procedure": return parts.count >= 5
        default:
            return Self.parameterizedPaths.contains { pattern in
                pattern.count == parts.count && zip(pattern, parts).allSatisfy { key, value in
                    key.hasPrefix("{") || key == value
                }
            }
        }
    }

    public func handle(
        _ request: RuntimeRequest,
        shouldCancel: @escaping () -> Bool = { false }
    ) -> RuntimeResponse {
        let path = normalizedAPIPath(request.path)
        let pathComponents = path.split(separator: "/").map(String.init)
        let queryValue: (String, String) -> String = { name, fallback in
            request.queryValue(name, default: fallback)
        }

        if path == "/log" || path == "/log/import" {
            // HTTP only has a local file library. Device commands never go through the router.
            guard request.method == "POST" else {
                return jsonResponse(["error": "unavailable"], status: 405)
            }
            guard let flightLog else {
                return jsonResponse(["error": "unavailable"], status: 503)
            }
            do {
                let reply: FlightLogReply
                if path == "/log/import" {
                    guard let file = request.bodyFileURL else { throw FlightLogError("invalid") }
                    reply = try flightLog.importTrack(from: file)
                } else {
                    let command = try JSONDecoder().decode(FlightLogCommand.self, from: request.body)
                    reply = try flightLog.library(command)
                }
                if let file = reply.file {
                    do {
                        let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                        let body = try RuntimeFileBody(url: file, start: 0, length: size, removeAfterReading: true)
                        return RuntimeResponse(status: 200, headers: [
                            "Cache-Control": "no-store", "Content-Type": "application/octet-stream",
                            "Content-Disposition": "attachment; filename=\"Flight-Log.\(file.pathExtension)\"",
                            "Content-Length": String(size)
                        ], fileBody: body)
                    } catch {
                        FlightLogExports.remove(file)
                        throw error
                    }
                }
                return RuntimeResponse(status: 200, headers: ["Cache-Control": "no-store", "Content-Type": "application/json"], body: reply.data)
            } catch {
                let code = (error as? FlightLogError)?.code ?? "invalid"
                return jsonResponse(["error": code], status: code == "storage" ? 500 : 400)
            }
        }
        if path == "/header" {
            return publicJSONResponse(plannerService.headerPayload())
        }
        if path == "/search" {
            return jsonResponse(plannerService.searchPayload(query: queryValue("q", "")))
        }
        if path == "/airport/detect" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Airport detection requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            let payload = plannerService.detectTrackEndpointsPayload(
                startLat: navDouble(body["start_lat"]),
                startLon: navDouble(body["start_lon"]),
                startCourse: navDouble(body["start_course"]),
                endLat: navDouble(body["end_lat"]),
                endLon: navDouble(body["end_lon"]),
                endCourse: navDouble(body["end_course"]),
                startTrack: body["start_track"] as? [[String: Any]] ?? [],
                endTrack: body["end_track"] as? [[String: Any]] ?? [],
                maxDistanceNM: navDouble(body["max_distance_nm"]) ?? 15.0
            )
            return jsonResponse(payload)
        }
        if pathComponents.first == "airport", pathComponents.count == 2 {
            let ident = decoded(pathComponents[1])
            guard let payload = plannerService.airportPayload(ident: ident) else {
                return jsonResponse(["error": "Airport not found"], status: 404)
            }
            return jsonResponse(payload)
        }
        if pathComponents.first == "procedure", pathComponents.count >= 5 {
            return jsonResponse(plannerService.procedurePayload(
                type: pathComponents[1],
                airport: decoded(pathComponents[2]),
                procedure: decoded(pathComponents[3]),
                transition: decoded(pathComponents[4])
            ))
        }
        if pathComponents.first == "procedure-preview", pathComponents.count == 3 {
            guard request.method == "POST" else {
                return jsonResponse(["error": "API not found"], status: 404)
            }
            let body = jsonBody(request.body)
            return jsonResponse(plannerService.procedurePreviewPayload(
                type: pathComponents[1],
                airport: decoded(pathComponents[2]),
                selections: body["procedures"] as? [[String: Any]] ?? []
            ))
        }
        if pathComponents.first == "airway", pathComponents.count == 2 {
            return jsonResponse(plannerService.airwayPayload(airway: decoded(pathComponents[1])))
        }
        if path == "/nav-overlay" {
            let generation = Int(queryValue("generation", "0")) ?? 0
            if shouldCancel() {
                return jsonResponse(["cancelled": true, "generation": generation])
            }
            let zoom = Double(queryValue("zoom", "4")) ?? 4
            guard zoom.isFinite, (-1...30).contains(zoom) else { return jsonResponse(["error": "Invalid zoom"], status: 400) }
            let south = Double(queryValue("south", "0")) ?? 0
            let west = Double(queryValue("west", "0")) ?? 0
            let north = Double(queryValue("north", "0")) ?? 0
            let east = Double(queryValue("east", "0")) ?? 0
            guard south.isFinite, west.isFinite, north.isFinite, east.isFinite else {
                return jsonResponse(["error": "Invalid bounds"], status: 400)
            }
            let encoding = queryValue("airways", "")
            var payload = plannerService.navOverlayPayload(
                south: south,
                west: west,
                north: north,
                east: east,
                zoom: Int(zoom),
                compactAirways: encoding == "rows-v1",
                packedGeneration: encoding == "packed-v1" ? UInt32(exactly: generation) : nil,
                shouldCancel: shouldCancel
            )
            if shouldCancel() {
                return jsonResponse(["cancelled": true, "generation": generation])
            }
            if let body = payload["packed_airways"] as? Data {
                return RuntimeResponse(status: 200, headers: [
                    "Cache-Control": "no-store", "Content-Type": "application/octet-stream"
                ], body: body)
            }
            payload["generation"] = generation
            // Overlay rows contain only native SQLite values and numeric paths.
            // Verify finite numbers without copying/sorting tens of thousands of rows.
            if isValidFiniteJSON(payload),
               let body = try? JSONSerialization.data(withJSONObject: payload) {
                return RuntimeResponse(status: 200, headers: ["Cache-Control": "no-store", "Content-Type": "application/json"], body: body)
            }
            return jsonResponse(payload)
        }
        if path == "/route/resolve" {
            guard request.method == "GET" || request.method == "POST" else {
                return jsonResponse(["error": "Route resolution requires GET or POST."], status: 405)
            }
            if shouldCancel() {
                return cancelledJSONResponse()
            }
            let body = request.method == "POST" ? jsonBody(request.body) : [:]
            func routeParam(_ name: String, default fallback: String = "") -> String {
                let queryVal = queryValue(name, "")
                if !queryVal.isEmpty {
                    return queryVal
                }
                if let bodyVal = body[name] as? String, !bodyVal.isEmpty {
                    return bodyVal
                }
                return fallback
            }
            var avoidFixes: [String] = []
            for key in ["avoid", "avoid_fixes"] {
                if let queryValues = request.query[key] {
                    avoidFixes.append(contentsOf: queryValues)
                }
            }
            for key in ["avoid_fixes", "avoid"] {
                if let list = body[key] as? [Any] {
                    for item in list {
                        if let text = item as? String, !text.isEmpty {
                            avoidFixes.append(text)
                        }
                    }
                } else if let text = body[key] as? String, !text.isEmpty {
                    avoidFixes.append(text)
                }
            }
            let payload = plannerService.routeResolvePayload(
                departure: routeParam("departure"),
                arrival: routeParam("arrival"),
                route: routeParam("route"),
                departureRunway: routeParam("departure_runway", default: "ALL"),
                arrivalRunway: routeParam("arrival_runway", default: "ALL"),
                avoidFixes: avoidFixes,
                terminalProcedures: [
                    "sid": (routeParam("sid"), routeParam("sid_transition")),
                    "star": (routeParam("star"), routeParam("star_transition"))
                ],
                shouldCancel: shouldCancel
            )
            if shouldCancel() || (payload["cancelled"] as? Bool) == true {
                return cancelledJSONResponse()
            }
            return jsonResponse(payload, status: payload["error"] == nil ? 200 : 400)
        }
        if path == "/route/track-match" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Track match requires POST."], status: 405)
            }
            if shouldCancel() {
                return cancelledJSONResponse()
            }
            let body = jsonBody(request.body)
            guard let trackPoints = Self.trackCoordinates(body) else {
                return jsonResponse(["error": "Invalid track coordinates."], status: 400)
            }
            let payload = plannerService.trackMatchPayload(
                departure: body["departure"] as? String ?? "",
                arrival: body["arrival"] as? String ?? "",
                trackPoints: trackPoints,
                shouldCancel: shouldCancel
            )
            if shouldCancel() || (payload["cancelled"] as? Bool) == true {
                return cancelledJSONResponse()
            }
            return jsonResponse(payload, status: payload["error"] == nil ? 200 : 400)
        }
        if path == "/route/fr24-match" {
            return fr24RouteMatchResponse(request: request, shouldCancel: shouldCancel)
        }
        if pathComponents.first == "fr24" {
            return fr24Response(
                request: request,
                path: path,
                pathComponents: pathComponents,
                shouldCancel: shouldCancel
            )
        }
        if path == "/databases/list" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "Database list requires GET."], status: 405)
            }
            let payload = plannerService.databaseListPayload(
                query: queryValue("query", ""),
                limit: Int(queryValue("limit", "200")) ?? 200
            )
            return publicJSONResponse(payload, status: payload["error"] == nil ? 200 : 500)
        }
        if path == "/databases/import" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Database import requires POST."], status: 405)
            }
            guard let source = request.bodyFileURL else {
                return jsonResponse(["error": "Database upload body is missing."], status: 400)
            }
            do {
                return publicJSONResponse(try plannerService.importDatabasePayload(from: source))
            } catch {
                return jsonResponse(["error": error.localizedDescription], status: 400)
            }
        }
        if path == "/databases/select" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Database selection requires POST."], status: 405)
            }
            do {
                let body = jsonBody(request.body)
                return publicJSONResponse(try plannerService.selectDatabasePayload(
                    name: body["name"] as? String ?? ""
                ))
            } catch {
                return jsonResponse(["error": error.localizedDescription], status: 400)
            }
        }
        if path == "/databases/delete" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Database deletion requires POST."], status: 405)
            }
            do {
                let body = jsonBody(request.body)
                return publicJSONResponse(try plannerService.deleteDatabasePayload(
                    name: body["name"] as? String ?? ""
                ))
            } catch {
                return jsonResponse(["error": error.localizedDescription], status: 400)
            }
        }
        if path == "/databases/restore-bundled" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Database restore requires POST."], status: 405)
            }
            do {
                return publicJSONResponse(try plannerService.restoreBundledDatabasePayload())
            } catch {
                return jsonResponse(["error": error.localizedDescription], status: 400)
            }
        }
        if pathComponents.first == "offline-maps" {
            return offlineMapsResponse(
                request: request,
                path: path,
                pathComponents: pathComponents
            )
        }
        if path == "/map-cache/status" {
            guard let onlineTileCache else {
                return jsonResponse(["error": "Online tile cache is unavailable."], status: 503)
            }
            return publicJSONResponse(onlineTileCache.statusPayload())
        }
        if path == "/map-cache/ready" {
            return tileReadiness(request)
        }
        if path == "/map-cache/clear" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Map cache clear requires POST."], status: 405)
            }
            guard let onlineTileCache else {
                return jsonResponse(["error": "Online tile cache is unavailable."], status: 503)
            }
            let result = onlineTileCache.clearPayload()
            return publicJSONResponse(result, status: result["error"] == nil ? 200 : 500)
        }
        if pathComponents.first == "map-cache" || pathComponents.first == "terrain" {
            return onlineTileResponse(request: request, pathComponents: pathComponents)
        }
        if path == "/weather/open-meteo" {
            return weatherProxy.response(for: request, shouldCancel: shouldCancel)
        }
        if path == "/weather/metar" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "METAR query requires GET."], status: 405)
            }
            if shouldCancel() {
                return cancelledJSONResponse()
            }
            let payload = weatherProxy.metarPayload(
                icao: queryValue("icao", ""),
                shouldCancel: shouldCancel
            )
            if shouldCancel() || (payload["cancelled"] as? Bool) == true {
                return cancelledJSONResponse()
            }
            return jsonResponse(payload, status: 200)
        }
        if path == "/simbrief/ofp" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "SimBrief query requires GET."], status: 405)
            }
            if shouldCancel() {
                return cancelledJSONResponse()
            }
            let payload = weatherProxy.simBriefPayload(
                username: queryValue("username", ""),
                shouldCancel: shouldCancel
            )
            if shouldCancel() || (payload["cancelled"] as? Bool) == true {
                return cancelledJSONResponse()
            }
            return jsonResponse(payload, status: 200)
        }
        if path == "/telemetry/state" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "Telemetry state requires GET."], status: 405)
            }
            return jsonResponse(telemetryService.statePayload(), status: 200)
        }
        if path == "/telemetry/config" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Telemetry config requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            let enabled = parseOptionalBool(body["enabled"])
            let port = parseOptionalInt(body["port"] ?? body["udp_port"])
            let clearTrail = parseOptionalBool(body["clear_trail"] ?? body["clearTrail"]) ?? false
            let payload = telemetryService.configure(
                enabled: enabled,
                port: port,
                clearTrail: clearTrail
            )
            return jsonResponse(payload, status: payload["error"] == nil ? 200 : 400)
        }
        if path == "/telemetry/update" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Telemetry update requires POST."], status: 405)
            }
            let payload = telemetryService.updateFromBridge(jsonBody(request.body))
            return jsonResponse(payload, status: payload["error"] == nil ? 200 : 400)
        }
        return jsonResponse(["error": "API not found"], status: 404)
    }

    private func fr24RouteMatchResponse(request: RuntimeRequest, shouldCancel: @escaping () -> Bool) -> RuntimeResponse {
        guard request.method == "POST" || request.method == "GET" else {
            return jsonResponse(["error": "FR24 route matching requires POST or GET."], status: 405)
        }
        if shouldCancel() {
            return cancelledJSONResponse()
        }
        let body = request.method == "POST" ? jsonBody(request.body) : [:]
        func param(_ name: String, alternate: String? = nil) -> String {
            let queryVal = request.queryValue(name).trimmingCharacters(in: .whitespacesAndNewlines)
            if !queryVal.isEmpty { return queryVal }
            if let value = body[name] as? String, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return value
            }
            if let alternate,
               let value = body[alternate] as? String,
               !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return value
            }
            return ""
        }
        let departure = param("departure")
        let arrival = param("arrival")
        let routeAirports = plannerService.fr24RouteAirportsPayload(
            departure: departure,
            arrival: arrival
        )
        if routeAirports["error"] != nil {
            return jsonResponse(routeAirports, status: 400)
        }
        if shouldCancel() {
            return cancelledJSONResponse()
        }
        let flightHint = param("flight_id", alternate: "flightId")
        let downloadPayload: [String: Any]
        if let hintedFlightID = FR24Service.extractFlightID(from: flightHint) {
            downloadPayload = fr24Service.downloadPayload(
                flightID: hintedFlightID,
                flight: ["fr24_id": hintedFlightID],
                shouldCancel: shouldCancel
            )
        } else {
            let searchPayload = fr24Service.searchPayload(
                routeAirports: routeAirports,
                limit: 1,
                shouldCancel: shouldCancel
            )
            if shouldCancel() || (searchPayload["cancelled"] as? Bool) == true {
                return cancelledJSONResponse()
            }
            guard searchPayload["error"] == nil,
                  let flights = searchPayload["flights"] as? [[String: Any]],
                  let firstFlight = flights.first,
                  let flightID = firstFlight["fr24_id"] as? String,
                  !flightID.isEmpty else {
                return fr24JSONResponse(searchPayload, status: 503)
            }
            if shouldCancel() {
                return cancelledJSONResponse()
            }
            downloadPayload = fr24Service.downloadPayload(
                flightID: flightID,
                flight: firstFlight,
                shouldCancel: shouldCancel
            )
        }
        if shouldCancel() || (downloadPayload["cancelled"] as? Bool) == true {
            return cancelledJSONResponse()
        }
        guard downloadPayload["error"] == nil,
              let trackPoints = downloadPayload["track_points"] as? [[String: Any]] else {
            return fr24JSONResponse(downloadPayload, status: 503)
        }
        var payload = plannerService.trackMatchPayload(
            departure: departure,
            arrival: arrival,
            trackPoints: trackPoints, shouldCancel: shouldCancel
        )
        if shouldCancel() || (payload["cancelled"] as? Bool) == true {
            return cancelledJSONResponse()
        }
        if payload["error"] != nil {
            return jsonResponse(payload, status: 400)
        }
        payload["message"] = "已从 FR24 Web 轨迹匹配本地航路。"
        payload["source"] = [
            "provider": "Flightradar24 web",
            "flight": downloadPayload["flight"] ?? [:],
            "track_points": trackPoints,
            "cache": downloadPayload["cache"] ?? [:]
        ]
        return fr24JSONResponse(payload)
    }

    private func fr24Response(
        request: RuntimeRequest,
        path: String,
        pathComponents: [String],
        shouldCancel: @escaping () -> Bool = { false }
    ) -> RuntimeResponse {
        if path == "/fr24/cache/status" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "FR24 cache status requires GET."], status: 405)
            }
            return fr24JSONResponse(fr24Service.cacheStatusPayload())
        }
        if path == "/fr24/cache/list" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "FR24 cache list requires GET."], status: 405)
            }
            return fr24JSONResponse(fr24Service.cacheListPayload(
                query: request.queryValue("query"),
                limit: Int(request.queryValue("limit", default: "120")) ?? 120
            ))
        }
        if pathComponents.count == 4,
           pathComponents[1] == "cache",
           pathComponents[2] == "file" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "FR24 cache download requires GET."], status: 405)
            }
            let cacheKey = decoded(pathComponents[3])
            guard let export = fr24Service.cacheExport(cacheKey: cacheKey) else {
                return jsonResponse(["error": "FR24 cache GPX file not found."], status: 404)
            }
            let asciiFilename = export.filename.unicodeScalars
                .map { $0.isASCII && $0.value >= 32 && $0.value < 127 ? Character(String($0)) : "_" }
                .map(String.init)
                .joined()
                .replacingOccurrences(of: "\"", with: "_")
            return RuntimeResponse(
                status: 200,
                headers: [
                    "Cache-Control": "private, no-store",
                    "Content-Disposition": "attachment; filename=\"\(asciiFilename)\"",
                    "Content-Type": "application/gpx+xml; charset=utf-8"
                ],
                body: export.data
            )
        }
        if path == "/fr24/cache/delete" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "FR24 cache deletion requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            let payload = fr24Service.deleteCacheItemPayload(
                cacheKey: body["cache_key"] as? String ?? body["cacheKey"] as? String ?? ""
            )
            return fr24JSONResponse(payload, status: payload["error"] == nil ? 200 : 404)
        }
        if path == "/fr24/cache/favorite" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "FR24 favorite update requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            let favorite = body["favorite"] as? Bool
                ?? (body["favorite"] as? NSNumber)?.boolValue
                ?? false
            let payload = fr24Service.updateCacheFavoritePayload(
                cacheKey: body["cache_key"] as? String ?? body["cacheKey"] as? String ?? "",
                favorite: favorite
            )
            return fr24JSONResponse(payload, status: payload["error"] == nil ? 200 : 404)
        }
        if path == "/fr24/cache/share" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "FR24 cache sharing requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            let cacheKey = body["cache_key"] as? String ?? body["cacheKey"] as? String ?? ""
            var payload = fr24Service.shareCacheItemPayload(cacheKey: cacheKey)
            if payload["error"] == nil {
                payload["download_url"] = "/api/fr24/cache/file/\(encodedPathComponent(cacheKey))"
            }
            return fr24JSONResponse(payload, status: payload["error"] == nil ? 200 : 404)
        }
        if path == "/fr24/cache/clear" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "FR24 cache clear requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            let includeFavorites = body["include_favorites"] as? Bool
                ?? body["includeFavorites"] as? Bool
                ?? false
            let result = fr24Service.clearCachePayload(includeFavorites: includeFavorites)
            return fr24JSONResponse(result, status: result["error"] == nil ? 200 : 500)
        }
        if path == "/fr24/access/status" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "FR24 access status requires GET."], status: 405)
            }
            return publicJSONResponse(fr24Service.accessStatusPayload())
        }
        if path == "/fr24/access/probe" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "FR24 access probe requires POST."], status: 405)
            }
            return publicJSONResponse(fr24Service.probeAccessPayload())
        }
        if path == "/fr24/access/update" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "FR24 access update requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            return publicJSONResponse(fr24Service.updateAccessPayload(
                webCookie: body["web_cookie"] as? String,
                frPl: body["frpl"] as? String
            ))
        }
        if path == "/fr24/access/clear" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "FR24 access clear requires POST."], status: 405)
            }
            return publicJSONResponse(fr24Service.clearAccessPayload())
        }
        if path == "/fr24/browser/open" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "FR24 browser open requires POST."], status: 405)
            }
            let payload = fr24Service.openBrowserVerificationPayload()
            return publicJSONResponse(payload, status: payload["error"] == nil ? 200 : 503)
        }
        if path == "/fr24/browser/sync" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "FR24 browser sync requires POST."], status: 405)
            }
            let payload = fr24Service.syncBrowserSessionPayload()
            return publicJSONResponse(payload, status: payload["error"] == nil ? 200 : 503)
        }
        if path == "/fr24/browser/status" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "FR24 browser status requires GET."], status: 405)
            }
            return publicJSONResponse(fr24Service.accessStatusPayload())
        }
        if path == "/fr24/search" || path == "/fr24/history" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "FR24 query requires GET."], status: 405)
            }
            if shouldCancel() {
                return cancelledJSONResponse()
            }
            let routeAirports = plannerService.fr24RouteAirportsPayload(
                departure: request.queryValue("departure"),
                arrival: request.queryValue("arrival")
            )
            if routeAirports["error"] != nil {
                return jsonResponse(routeAirports, status: 400)
            }
            let payload: [String: Any]
            if path == "/fr24/search" {
                payload = fr24Service.searchPayload(
                    routeAirports: routeAirports,
                    limit: Int(request.queryValue("limit", default: "10")) ?? 10,
                    shouldCancel: shouldCancel
                )
            } else {
                payload = fr24Service.historyPayload(
                    routeAirports: routeAirports,
                    flightNumber: request.queryValue("flight"),
                    callsign: request.queryValue("callsign"),
                    limit: Int(request.queryValue("limit", default: "0")) ?? 0,
                    shouldCancel: shouldCancel
                )
            }
            if shouldCancel() || (payload["cancelled"] as? Bool) == true {
                return cancelledJSONResponse()
            }
            return fr24JSONResponse(payload, status: payload["error"] == nil ? 200 : 503)
        }
        if path == "/fr24/manual-history" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "FR24 manual history requires GET."], status: 405)
            }
            if shouldCancel() {
                return cancelledJSONResponse()
            }
            let departure = request.queryValue("departure")
            let arrival = request.queryValue("arrival")
            var routeAirports: [String: Any] = [
                "departure": [String: Any](),
                "arrival": [String: Any]()
            ]
            if !departure.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
               !arrival.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let resolved = plannerService.fr24RouteAirportsPayload(
                    departure: departure,
                    arrival: arrival
                )
                if resolved["error"] == nil {
                    routeAirports = resolved
                }
            }
            let payload = fr24Service.manualHistoryPayload(
                routeAirports: routeAirports,
                query: request.queryValue("query"),
                limit: Int(request.queryValue("limit", default: "0")) ?? 0,
                shouldCancel: shouldCancel
            )
            if shouldCancel() || (payload["cancelled"] as? Bool) == true {
                return cancelledJSONResponse()
            }
            return fr24JSONResponse(payload, status: payload["error"] == nil ? 200 : 503)
        }
        if path == "/fr24/download" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "FR24 download requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            let rawFlight = plannerService.canonicalizedFR24FlightAirports(
                body["flight"] as? [String: Any] ?? [:]
            )
            let flightID = FR24Service.extractFlightID(from: body["flight_id"] as? String ?? "")
                ?? FR24Service.extractFlightID(from: rawFlight["fr24_id"] as? String ?? "")
            guard let flightID, !flightID.isEmpty else {
                return jsonResponse(["error": "FR24 flightId missing."], status: 400)
            }
            let payload = fr24Service.downloadPayload(
                flightID: flightID,
                flight: rawFlight,
                shouldCancel: shouldCancel
            )
            if shouldCancel() || (payload["cancelled"] as? Bool) == true {
                return cancelledJSONResponse()
            }
            return fr24JSONResponse(payload, status: payload["error"] == nil ? 200 : 503)
        }
        return jsonResponse(["error": "FR24 API not found"], status: 404)
    }

    private func tileReadiness(_ request: RuntimeRequest) -> RuntimeResponse {
        guard request.method == "GET" else {
            return jsonResponse(["error": "Map tile requests require GET."], status: 405)
        }
        guard let onlineTileCache else {
            return jsonResponse(["error": "Online tile cache is unavailable."], status: 503)
        }
        let raw = request.queryValue("tiles")
        guard let provider = SimNavOnlineTileCache.providers[request.queryValue("provider")],
              !raw.isEmpty, raw.utf8.count <= 2048 else {
            return jsonResponse(["error": "Invalid map tile batch."], status: 400)
        }
        var tiles: [(z: Int, x: Int, y: Int)] = []
        for tile in raw.split(separator: ";", omittingEmptySubsequences: false) {
            let parts = tile.split(separator: ",", omittingEmptySubsequences: false)
            guard tiles.count < 96, parts.count == 3,
                  let z = Int(parts[0]), (0...provider.maxZoom).contains(z),
                  let x = Int(parts[1]), let y = Int(parts[2]),
                  x >= 0, y >= 0, x < 1 << z, y < 1 << z else {
                return jsonResponse(["error": "Invalid map tile batch."], status: 400)
            }
            tiles.append((z, x, y))
        }
        return jsonResponse(["levels": onlineTileCache.readyLevels(provider: provider, tiles: tiles)])
    }

    private func onlineTileResponse(
        request: RuntimeRequest,
        pathComponents: [String]
    ) -> RuntimeResponse {
        guard request.method == "GET" else {
            return jsonResponse(["error": "Map tile requests require GET."], status: 405)
        }
        guard let onlineTileCache else {
            return jsonResponse(["error": "Online tile cache is unavailable."], status: 503)
        }
        let providerKey: String
        let coordinateStart: Int
        if pathComponents.first == "map-cache", pathComponents.count >= 5 {
            providerKey = pathComponents[1]
            coordinateStart = versionAdjustedIndex(in: pathComponents, defaultIndex: 2)
        } else if pathComponents.first == "terrain", pathComponents.count >= 5 {
            providerKey = pathComponents[1] == "terrarium" ? "terrain_terrarium" : pathComponents[1]
            coordinateStart = versionAdjustedIndex(in: pathComponents, defaultIndex: 2)
        } else {
            return jsonResponse(["error": "Invalid map tile path"], status: 404)
        }
        guard pathComponents.count > coordinateStart + 2,
              let z = Int(pathComponents[coordinateStart]),
              let x = Int(pathComponents[coordinateStart + 1]),
              let y = Int((pathComponents[coordinateStart + 2] as NSString).deletingPathExtension) else {
            return jsonResponse(["error": "Invalid map tile coordinate"], status: 404)
        }
        let suffixStart = coordinateStart + 3
        let demandGeneration: UInt64 = pathComponents.count > suffixStart + 1
            && pathComponents[suffixStart] == "demand"
            ? UInt64(pathComponents[suffixStart + 1]) ?? 0
            : 0

        guard let provider = SimNavOnlineTileCache.providers[providerKey], (0...provider.maxZoom).contains(z),
              x >= 0, y >= 0, x < 1 << z, y < 1 << z else {
            return jsonResponse(["error": "Invalid map tile coordinate"], status: 400)
        }
        let consumer = pathComponents.count > suffixStart + 2 && demandGeneration > 0
            ? String(pathComponents[suffixStart + 2].prefix(80)) : "legacy-" + providerKey
        let mode = pathComponents.count > suffixStart + 3 ? pathComponents[suffixStart + 3] : ""
        let mapTile = pathComponents.first == "map-cache"
        let preview = mode == "preview"
        let progressive = mapTile && (mode == "cover" || mode == "detail" || mode == "refine")

        func requestTile(_ levels: Int, priority: SimNavOnlineTileCache.RequestPriority) -> SimNavOnlineTileCache.TileState {
            onlineTileCache.tile(
                providerKey: providerKey, z: z - levels, x: x >> levels, y: y >> levels,
                demandGeneration: demandGeneration, consumer: consumer, priority: priority
            )
        }

        // On a cold high-DPI grid one parent covers up to four children. Give
        // the first wave of slots to those parents, not to four competing
        // refinements. A retry always asks for the final tile, even if the
        // parent stalled. A warm child never causes a parent download.
        var covering = false
        let state: SimNavOnlineTileCache.TileState
        if mapTile && mode == "cover" && z > 0 {
            if case let .hit(data, type) = onlineTileCache.cachedTile(providerKey: providerKey, z: z, x: x, y: y) {
                return onlineTileHitResponse(data: data, contentType: type)
            }
            let parent = requestTile(1, priority: .visible)
            switch parent {
            case .pending, .queued:
                covering = true
                state = parent
            case .hit, .failed:
                state = requestTile(0, priority: .detail)
            }
        } else {
            let priority: SimNavOnlineTileCache.RequestPriority = preview ? .preview : .visible
            state = requestTile(0, priority: progressive ? .detail : priority)
        }
        if case let .hit(data, contentType) = state {
            return onlineTileHitResponse(data: data, contentType: contentType)
        }

        // Never retransmit the same or coarser parent while a client already
        // displaying an ancestor waits for a sharper replacement.
        let existingFallbackLevels = Int(request.queryValue("fallback_levels"))
        let maxSharperFallback = existingFallbackLevels.map { min(min(3, z), $0 - 1) } ?? min(3, z)
        if mapTile && !preview && mode != "refine" && z > 0 && maxSharperFallback >= 1 {
            for levels in 1...maxSharperFallback {
                if case let .hit(data, type) = onlineTileCache.cachedTile(
                    providerKey: providerKey, z: z - levels, x: x >> levels, y: y >> levels
                ) {
                    return onlineTileFallbackResponse(
                        data: data, contentType: type, sourceZoom: z - levels,
                        fallbackLevels: levels, targetState: state
                    )
                }
            }
            if !covering, case let .hit(data, type) = requestTile(1, priority: progressive ? .visible : .preview) {
                return onlineTileFallbackResponse(data: data, contentType: type,
                    sourceZoom: z - 1, fallbackLevels: 1, targetState: state)
            }
        }
        let name = onlineTileStateName(state)
        return placeholderTileResponse(cacheState: name, retryAfterMilliseconds: name == "MISS" ? 8000 : 350)
    }

    private func onlineTileHitResponse(data: Data, contentType: String) -> RuntimeResponse {
        return RuntimeResponse(
            status: 200,
            headers: [
                "Cache-Control": "public, max-age=31536000, immutable",
                "Content-Type": contentType,
                "X-Map-Cache": "HIT"
            ],
            body: data
        )
    }

    private func onlineTileFallbackResponse(
        data: Data,
        contentType: String,
        sourceZoom: Int,
        fallbackLevels: Int,
        targetState: SimNavOnlineTileCache.TileState
    ) -> RuntimeResponse {
        RuntimeResponse(
            status: 200,
            headers: [
                "Cache-Control": "no-store",
                "Content-Type": contentType,
                "X-Map-Cache": "FALLBACK",
                "X-Map-Fallback-Levels": String(fallbackLevels),
                "X-Map-Fallback-Zoom": String(sourceZoom),
                "X-Map-Fallback-Target-State": onlineTileStateName(targetState),
                "X-Map-Retry-After-Ms": "350",
                "Retry-After": "1"
            ],
            body: data
        )
    }

    private func onlineTileStateName(_ state: SimNavOnlineTileCache.TileState) -> String {
        switch state {
        case .hit: "HIT"
        case .queued: "QUEUED"
        case .pending: "PENDING"
        case .failed: "MISS"
        }
    }

    private func offlineMapsResponse(
        request: RuntimeRequest,
        path: String,
        pathComponents: [String]
    ) -> RuntimeResponse {
        guard let mapStore else {
            return jsonResponse(["error": "Offline map storage is unavailable."], status: 503)
        }
        if path == "/offline-maps" {
            guard request.method == "GET" else {
                return jsonResponse(["error": "Offline map status requires GET."], status: 405)
            }
            return jsonResponse(mapStore.statusPayload())
        }
        if path == "/offline-maps/select" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Offline map selection requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            let result = mapStore.selectResource(name: body["id"] as? String ?? body["name"] as? String ?? "")
            return jsonResponse(result, status: result["error"] == nil ? 200 : 409)
        }
        if path == "/offline-maps/import" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Offline map import requires POST."], status: 405)
            }
            guard let source = request.bodyFileURL else {
                return jsonResponse(["error": "Offline map upload body is missing."], status: 400)
            }
            do {
                return jsonResponse(try mapStore.importResource(from: source))
            } catch {
                return jsonResponse(["error": error.localizedDescription], status: 400)
            }
        }
        if path == "/offline-maps/delete" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Offline map deletion requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            let result = mapStore.deleteResource(name: body["id"] as? String ?? body["name"] as? String ?? "")
            return jsonResponse(result, status: result["error"] == nil ? 200 : 409)
        }
        if path == "/offline-maps/compact" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Offline map compaction requires POST."], status: 405)
            }
            let body = jsonBody(request.body)
            let result = mapStore.compactResource(name: body["id"] as? String ?? body["name"] as? String ?? "")
            return jsonResponse(result, status: result["error"] == nil ? 200 : 409)
        }
        if path == "/offline-maps/estimate" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Offline map estimation requires POST."], status: 405)
            }
            do {
                return jsonResponse(try mapStore.estimateDownload(payload: jsonBody(request.body)))
            } catch {
                let reason = error as? OfflineAtlasError ?? .storage
                return jsonResponse(["error": reason.rawValue], status: reason == .storage ? 500 : 400)
            }
        }
        if path == "/offline-maps/download" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Offline map download requires POST."], status: 405)
            }
            let job = mapStore.startDownload(payload: jsonBody(request.body), onlineCache: onlineTileCache)
            if job["aborted"] as? Bool == true {
                return jsonResponse(["download_job": job, "error": job["message"] ?? "Download failed"], status: 409)
            }
            return jsonResponse(["download_job": job])
        }
        if path == "/offline-maps/cancel" {
            guard request.method == "POST" else {
                return jsonResponse(["error": "Offline map cancellation requires POST."], status: 405)
            }
            let job = mapStore.cancelDownload(id: jsonBody(request.body)["id"] as? String)
            return jsonResponse(["download_job": job])
        }
        if pathComponents.count >= 2, pathComponents[1] == "elevation" {
            guard request.method == "GET" else { return jsonResponse(["error": "GET required"], status: 405) }
            guard pathComponents.count == 6, let z = Int(pathComponents[3]), let x = Int(pathComponents[4]),
                  pathComponents[5].hasSuffix(".png"), let y = Int(pathComponents[5].dropLast(4)),
                  let image = mapStore.elevationTile(id: pathComponents[2], z: z, x: x, y: y)
            else { return jsonResponse(["error": "missing"], status: 404) }
            // A missing DEM never becomes an all-zero elevation or a network fetch.
            return RuntimeResponse(status: 200, headers: [
                "X-Map-Cache": "HIT", "Content-Type": "image/png", "Cache-Control": "no-store"
            ], body: image)
        }
        if pathComponents.count >= 4, pathComponents[1] == "tile" {
            let coordinateStart = versionAdjustedIndex(in: pathComponents, defaultIndex: 2)
            let isVersioned = coordinateStart > 2
            let tileFileSegment = pathComponents.count > coordinateStart + 2
                ? pathComponents[coordinateStart + 2]
                : ""
            let isVectorRequest = isVectorTileExtension(tileFileSegment) || mapStore.isActiveResourceVector()
            guard pathComponents.count > coordinateStart + 2,
                  let z = Int(pathComponents[coordinateStart]),
                  let x = Int(pathComponents[coordinateStart + 1]),
                  let y = Int((tileFileSegment as NSString).deletingPathExtension),
                  let tile = mapStore.activeTile(z: z, x: x, y: y) else {
                return isVectorRequest ? emptyVectorTileResponse() : placeholderTileResponse()
            }
            return RuntimeResponse(
                status: 200,
                headers: [
                    "Cache-Control": isVersioned ? "public, max-age=31536000, immutable" : "no-store",
                    "Content-Type": tile.contentType
                ].merging(tile.headers) { _, new in new },
                body: tile.data
            )
        }
        if pathComponents.count >= 6, pathComponents[1] == "resource" {
            let resourceName = decoded(pathComponents[2])
            let coordinateStart = versionAdjustedIndex(in: pathComponents, defaultIndex: 3)
            let isVersioned = coordinateStart > 3
            let tileFileSegment = pathComponents.count > coordinateStart + 2
                ? pathComponents[coordinateStart + 2]
                : ""
            let isVectorRequest = isVectorTileExtension(tileFileSegment)
                || mapStore.isResourceVector(name: resourceName)
            guard pathComponents.count > coordinateStart + 2,
                  let z = Int(pathComponents[coordinateStart]),
                  let x = Int(pathComponents[coordinateStart + 1]),
                  let y = Int((tileFileSegment as NSString).deletingPathExtension),
                  let tile = mapStore.resourceTile(
                    name: resourceName,
                    z: z,
                    x: x,
                    y: y
                  ) else {
                return isVectorRequest ? emptyVectorTileResponse() : placeholderTileResponse()
            }
            return RuntimeResponse(
                status: 200,
                headers: [
                    "Cache-Control": isVersioned ? "public, max-age=31536000, immutable" : "no-store",
                    "Content-Type": tile.contentType
                ].merging(tile.headers) { _, new in new },
                body: tile.data
            )
        }
        if pathComponents.count >= 3, pathComponents[1] == "pmtiles" {
            let filenameIndex = versionAdjustedIndex(in: pathComponents, defaultIndex: 2)
            guard pathComponents.count > filenameIndex else {
                return jsonResponse(["error": "Invalid PMTiles path"], status: 404)
            }
            let filename = decoded(pathComponents[filenameIndex])
            guard filename.lowercased().hasSuffix(".pmtiles") else {
                return jsonResponse(["error": "Invalid PMTiles filename"], status: 404)
            }
            let name = String(filename.dropLast(".pmtiles".count))
            guard let result = mapStore.pmtilesFileResponse(
                name: name,
                rangeHeader: request.headerValue("Range"),
                head: request.method == "HEAD"
            ) else {
                return jsonResponse(["error": "PMTiles resource not found"], status: 404)
            }
            return RuntimeResponse(
                status: result.statusCode,
                headers: ["Content-Type": result.contentType]
                    .merging(result.headers) { _, new in new },
                body: result.data, fileBody: result.fileBody
            )
        }
        return jsonResponse(["error": "Offline maps API not found"], status: 404)
    }

    private func isVectorTileExtension(_ filename: String) -> Bool {
        let ext = (filename as NSString).pathExtension.lowercased()
        return ext == "pbf" || ext == "mvt"
    }

    private func emptyVectorTileResponse() -> RuntimeResponse {
        RuntimeResponse(
            status: 204,
            headers: [
                "Cache-Control": "no-store",
                "X-Offline-Map": "MISS"
            ],
            body: Data()
        )
    }

    private func cancelledJSONResponse() -> RuntimeResponse {
        jsonResponse(["cancelled": true, "error": "Request cancelled."], status: 499)
    }

    private func placeholderTileResponse(
        cacheState: String = "MISS",
        retryAfterMilliseconds: Int? = nil
    ) -> RuntimeResponse {
        var headers = [
            "Cache-Control": "no-store",
            "Content-Type": "image/png",
            "X-Map-Cache": cacheState,
            "X-Offline-Map": cacheState
        ]
        if let retryAfterMilliseconds {
            headers["X-Map-Retry-After-Ms"] = String(retryAfterMilliseconds)
            headers["Retry-After"] = String(max(1, Int(ceil(Double(retryAfterMilliseconds) / 1_000))))
        }
        return RuntimeResponse(
            status: 200,
            headers: headers,
            body: Self.transparentTile
        )
    }

    private func versionAdjustedIndex(in parts: [String], defaultIndex: Int) -> Int {
        guard parts.indices.contains(defaultIndex), parts[defaultIndex].hasPrefix("_v") else {
            return defaultIndex
        }
        return defaultIndex + 1
    }

    private func normalizedAPIPath(_ path: String) -> String {
        if path == "/api" {
            return "/"
        }
        if path.hasPrefix("/api/") {
            return String(path.dropFirst(4))
        }
        return path
    }

    private func decoded(_ value: String) -> String {
        value.removingPercentEncoding ?? value
    }

    private func encodedPathComponent(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? value
    }

    // The compact representation is an alternative to the original object
    // array. Reject partial buffers before constructing a route from them.
    static func trackCoordinates(_ body: [String: Any]) -> [[String: Any]]? {
        if body["track_f64le"] == nil {
            return body["track_points"] as? [[String: Any]]
        }
        guard body["track_points"] == nil,
              let count = body["track_count"] as? Int, (2...180_000).contains(count),
              let encoded = body["track_f64le"] as? String,
              encoded.utf8.count == ((count * 16 + 2) / 3) * 4,
              let data = Data(base64Encoded: encoded), data.count == count * 16 else { return nil }
        return data.withUnsafeBytes { data in
            var points: [[String: Any]] = []
            points.reserveCapacity(count)
            for offset in stride(from: 0, to: data.count, by: 16) {
                let latitude = data.loadUnaligned(fromByteOffset: offset, as: UInt64.self)
                let longitude = data.loadUnaligned(fromByteOffset: offset + 8, as: UInt64.self)
                let lat = Double(bitPattern: UInt64(littleEndian: latitude))
                let lon = Double(bitPattern: UInt64(littleEndian: longitude))
                guard (-90...90).contains(lat), (-180...180).contains(lon) else { return nil }
                points.append(["lat": lat, "lon": lon])
            }
            return points
        }
    }

    private func jsonBody(_ data: Data) -> [String: Any] {
        guard !data.isEmpty,
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return [:]
        }
        return object
    }

    private func isJSONBoolean(_ value: Any) -> Bool {
#if canImport(CoreFoundation)
        if let number = value as? NSNumber {
            return CFGetTypeID(number) == CFBooleanGetTypeID()
        }
        return false
#else
        return value is Bool
#endif
    }

    private func parseOptionalBool(_ value: Any?) -> Bool? {
        guard let value, !(value is NSNull) else { return nil }
        if isJSONBoolean(value), let bool = value as? Bool {
            return bool
        }
        if let string = value as? String {
            switch string.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            case "true", "1", "yes": return true
            case "false", "0", "no": return false
            default: return nil
            }
        }
        return nil
    }

    private func parseOptionalInt(_ value: Any?) -> Int? {
        guard let value, !(value is NSNull), !isJSONBoolean(value) else { return nil }
        return navInt(value)
    }

    private func fr24JSONResponse(_ object: Any, status: Int = 200) -> RuntimeResponse {
        let canonicalized = canonicalizedFR24AirportObject(object)
        return publicJSONResponse(canonicalized, status: status)
    }

    private func publicJSONResponse(_ object: Any, status: Int = 200) -> RuntimeResponse {
        jsonResponse(
            exposesLocalFilePaths ? object : redactLocalFilePaths(object),
            status: status
        )
    }

    private func canonicalizedFR24AirportObject(_ value: Any) -> Any {
        switch value {
        case let dictionary as [String: Any]:
            var output = dictionary.reduce(into: [String: Any]()) { result, entry in
                result[entry.key] = canonicalizedFR24AirportObject(entry.value)
            }
            let keys = Set(output.keys)
            if !keys.isDisjoint(with: [
                "origin_icao", "origin_iata", "origin_actual_code",
                "dest_icao", "dest_iata", "dest_actual_code"
            ]) {
                output = plannerService.canonicalizedFR24FlightAirports(output)
            }
            return output
        case let array as [Any]:
            return array.map(canonicalizedFR24AirportObject)
        default:
            return value
        }
    }

    private func redactLocalFilePaths(_ value: Any) -> Any {
        let privateKeys = Set([
            "root", "path", "database_path", "gpx_path", "json_path", "share_path"
        ])
        switch value {
        case let dictionary as [String: Any]:
            return dictionary.reduce(into: [String: Any]()) { output, entry in
                if privateKeys.contains(entry.key.lowercased()),
                   entry.value is String || entry.value is NSNull {
                    return
                }
                output[entry.key] = redactLocalFilePaths(entry.value)
            }
        case let array as [Any]:
            return array.map(redactLocalFilePaths)
        default:
            return value
        }
    }

    private func jsonResponse(_ object: Any, status: Int = 200) -> RuntimeResponse {
        let sanitized = sanitizeJSON(object)
        let data = (try? JSONSerialization.data(
            withJSONObject: sanitized,
            options: [.sortedKeys]
        )) ?? Data("{}".utf8)
        return RuntimeResponse(
            status: status,
            headers: [
                "Cache-Control": "no-store",
                "Content-Type": "application/json"
            ],
            body: data
        )
    }

    private func isValidFiniteJSON(_ value: Any) -> Bool {
        switch value {
        case let dictionary as [String: Any]:
            return dictionary.values.allSatisfy(isValidFiniteJSON)
        case let array as [Any]:
            return array.allSatisfy(isValidFiniteJSON)
        case is NSNull, is String:
            return true
        case let number as Double:
            return number.isFinite
        case let number as Float:
            return number.isFinite
        case is Bool, is Int, is Int8, is Int16, is Int32, is Int64,
             is UInt, is UInt8, is UInt16, is UInt32, is UInt64:
            return true
        case let number as NSNumber:
            return number.doubleValue.isFinite
        default:
            return false
        }
    }

    func sanitizeJSON(_ value: Any) -> Any {
        switch value {
        case let dictionary as [String: Any]:
            return dictionary.mapValues(sanitizeJSON)
        case let array as [Any]:
            return array.map(sanitizeJSON)
        case is NSNull, is String:
            return value
        case let number as Double:
            return number.isFinite ? value : NSNull()
        case let number as Float:
            return number.isFinite ? value : NSNull()
        case is Bool, is Int, is Int8, is Int16, is Int32, is Int64,
             is UInt, is UInt8, is UInt16, is UInt32, is UInt64:
            return value
        case let number as NSNumber:
            return number.doubleValue.isFinite ? value : NSNull()
        default:
            return NSNull()
        }
    }
}
