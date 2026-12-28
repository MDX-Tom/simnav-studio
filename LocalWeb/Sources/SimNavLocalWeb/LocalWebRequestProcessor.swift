import Foundation
import SimNavCore

struct LocalWebTransportRequest: Sendable {
    var method: String
    var target: String
    var authority: String?
    var headers: [String: String]
    var body: Data
    var bodyFileURL: URL?

    init(
        method: String,
        target: String,
        authority: String? = nil,
        headers: [String: String] = [:],
        body: Data = Data(),
        bodyFileURL: URL? = nil
    ) {
        self.method = method.uppercased()
        self.target = target.isEmpty ? "/" : target
        self.authority = authority
        self.headers = headers
        self.body = body
        self.bodyFileURL = bodyFileURL
    }

    var path: String {
        let targetPath = target.split(separator: "?", maxSplits: 1).first.map(String.init) ?? "/"
        return targetPath.isEmpty ? "/" : targetPath
    }

    var normalizedPath: String {
        Self.standardizePath(path.removingPercentEncoding ?? path)
    }

    var isHealthCheck: Bool {
        normalizedPath == "/healthz"
    }

    var isAPIRequest: Bool {
        let clean = normalizedPath
        return clean == "/api" || clean.hasPrefix("/api/")
    }

    func headerValue(_ name: String) -> String? {
        if let direct = headers[name.lowercased()] {
            return direct
        }
        return headers.first { key, _ in
            key.caseInsensitiveCompare(name) == .orderedSame
        }?.value
    }

    static func standardizePath(_ rawPath: String) -> String {
        var stack: [Substring] = []
        for segment in rawPath.split(separator: "/", omittingEmptySubsequences: true) {
            if segment == "." {
                continue
            }
            if segment == ".." {
                if let last = stack.last, last != ".." {
                    stack.removeLast()
                } else {
                    stack.append(segment)
                }
                continue
            }
            stack.append(segment)
        }
        return "/" + stack.joined(separator: "/")
    }
}

struct LocalWebUploadPlan: Sendable {
    let rootURL: URL
    let fileURL: URL
    let maximumBytes: Int
    let maximumSizeDescription: String
    let uploadKind: String
}

enum LocalWebUploadDecision: Sendable {
    case none
    case upload(LocalWebUploadPlan)
    case reject(RuntimeResponse)
}

struct LocalWebRequestProcessor: Sendable {
    static let maxRequestBodyBytes = 4 * 1_024 * 1_024
    static let maxDatabaseUploadBytes = 8 * 1_024 * 1_024 * 1_024
    static let maxOfflineMapUploadBytes = 64 * 1_024 * 1_024 * 1_024
    private static let tokenPlaceholder = "__SIMNAV_WRITE_TOKEN__"
    /// Read-only enhancement endpoints governed by loopback Host/Origin checks
    /// without requiring the CSRF write token on GET/HEAD.
    private static let readOnlyAPIPaths: Set<String> = [
        "/api/weather/metar",
        "/api/simbrief/ofp",
        "/api/telemetry/state"
    ]
    /// State-changing API endpoints that must only accept POST (protected by the
    /// per-process CSRF write token and loopback Host/Origin checks) so GET
    /// requests cannot trigger side effects.
    private static let postOnlyAPIPathMessages: [String: String] = [
        "/api/route/track-match": "Track matching requires POST.",
        "/api/route/fr24-match": "FR24 route matching requires POST.",
        "/api/telemetry/config": "Telemetry configuration requires POST.",
        "/api/log": "Flight Log requires POST.",
        "/api/log/import": "Flight Log import requires POST.",
        "/api/airport/detect": "Airport detection requires POST.",
        "/api/telemetry/update": "Telemetry updates require POST."
    ]
    private static let exposedHeaders = [
        "Accept-Ranges",
        "Content-Disposition",
        "Content-Length",
        "Content-Range",
        "Date",
        "ETag",
        "Retry-After",
        "X-Map-Cache",
        "X-Map-Fallback-Levels",
        "X-Map-Fallback-Target-State",
        "X-Map-Fallback-Zoom",
        "X-Map-Retry-After-Ms",
        "X-Offline-Map",
        "X-Weather-Cache",
        "X-Weather-Cache-Age",
        "X-Weather-Source",
        "X-Weather-Stale-Reason",
        "X-Weather-Updated"
    ].joined(separator: ", ")

    let settings: LocalWebSettings
    let runtimeRouter: SimNavRuntimeRouter
    let webResourceStore: SimNavWebResourceStore

    init(
        settings: LocalWebSettings,
        fr24BrowserFetcher: FR24BrowserFetching? = nil
    ) {
        self.settings = settings
        let browserFetcher = fr24BrowserFetcher ?? LocalWebFR24BrowserFetch(dataRoot: settings.dataRoot)
        self.runtimeRouter = SimNavRuntimeRouter(
            configuration: settings.runtimeConfiguration,
            fr24BrowserFetcher: browserFetcher
        )
        self.webResourceStore = SimNavWebResourceStore(rootURL: settings.webRoot)
    }

    func headRejection(for request: LocalWebTransportRequest) -> RuntimeResponse? {
        guard isAllowedHost(request.authority ?? request.headerValue("Host")) else {
            return errorResponse("Invalid Host header.", status: 403, request: request)
        }
        guard isAllowedOrigin(request.headerValue("Origin")) else {
            return errorResponse("Origin is not allowed.", status: 403, request: request)
        }
        if request.method == "OPTIONS" {
            return finalize(
                RuntimeResponse(
                    status: 204,
                    headers: [
                        "Access-Control-Allow-Headers": "Content-Type, X-SimNav-Filename, X-SimNav-Token",
                        "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
                        "Access-Control-Max-Age": "600",
                        "Cache-Control": "no-store"
                    ]
                ),
                request: request
            )
        }
        // Enforce POST-only semantics on side-effecting endpoints (/api/route/fr24-match,
        // /api/telemetry/config, /api/telemetry/update) before dispatching to the runtime router.
        if let requiredPostMessage = postOnlyRequiredMessage(for: request) {
            guard request.method == "POST" else {
                return errorResponse(
                    requiredPostMessage,
                    status: 405,
                    additionalHeaders: ["Allow": "POST, OPTIONS"],
                    request: request
                )
            }
        }
        // All mutating HTTP verbs (including POST /api/telemetry/config and POST /api/telemetry/update)
        // require the per-process X-SimNav-Token alongside loopback Host and Origin validation.
        // JSON payloads use the shared `maxRequestBodyBytes` (4 MiB) limit without extra restriction.
        if isWriteMethod(request.method) || postOnlyRequiredMessage(for: request) != nil,
           !tokensEqual(request.headerValue("X-SimNav-Token") ?? "", settings.writeToken) {
            return errorResponse("Missing or invalid write token.", status: 403, request: request)
        }
        // Read-only enhancement routes (/api/weather/metar, /api/simbrief/ofp, /api/telemetry/state)
        // allow loopback GET/HEAD without a write token and reject mutating methods.
        if isReadOnlyAPIPath(request),
           request.method != "GET" && request.method != "HEAD" {
            return errorResponse(
                "This endpoint only supports GET or HEAD.",
                status: 405,
                additionalHeaders: ["Allow": "GET, HEAD, OPTIONS"],
                request: request
            )
        }
        return nil
    }

    func uploadDecision(for request: LocalWebTransportRequest) -> LocalWebUploadDecision {
        guard request.method == "POST" else { return .none }

        let specification: (
            maximumBytes: Int,
            maximumSizeDescription: String,
            extensions: Set<String>,
            uploadKind: String
        )
        switch request.normalizedPath {
        case "/api/log/import":
            specification = (512 * 1_024 * 1_024, "512 MiB", ["gpx", "kml", "csv", "simnavlog"], "Flight log")
        case "/api/databases/import":
            specification = (
                Self.maxDatabaseUploadBytes,
                "8 GiB",
                ["sqlite", "sqlite3", "s3db", "db"],
                "Database"
            )
        case "/api/offline-maps/import":
            specification = (
                Self.maxOfflineMapUploadBytes,
                "64 GiB",
                ["pmtiles", "mbtiles", "sqlite", "sqlite3"],
                "Offline map"
            )
        default:
            return .none
        }

        if let rawLength = request.headerValue("Content-Length"),
           let contentLength = Int(rawLength),
           contentLength > specification.maximumBytes {
            return .reject(errorResponse(
                "\(specification.uploadKind) upload exceeds the \(specification.maximumSizeDescription) limit.",
                status: 413,
                request: request
            ))
        }

        let encodedName = request.headerValue("X-SimNav-Filename") ?? ""
        let invalidCharacters = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\:*?\"<>|"))
        guard let decodedName = encodedName.removingPercentEncoding,
              !decodedName.isEmpty, decodedName.utf8.count <= 255,
              decodedName.rangeOfCharacter(from: invalidCharacters) == nil,
              decodedName.range(of: #"^(CON|NUL|PRN|AUX|COM[1-9]|LPT[1-9]) *\."#,
                                options: [.regularExpression, .caseInsensitive]) == nil,
              specification.extensions.contains((decodedName as NSString).pathExtension.lowercased()) else {
            return .reject(errorResponse(
                "A valid \(specification.uploadKind.lowercased()) filename is required.",
                status: 400,
                request: request
            ))
        }

        let uploadRoot = settings.dataRoot
            .appendingPathComponent("Uploads", isDirectory: true)
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        let fileName = request.normalizedPath == "/api/log/import"
            ? "upload." + (decodedName as NSString).pathExtension.lowercased() : decodedName
        let uploadURL = uploadRoot.appendingPathComponent(fileName).standardizedFileURL
        guard uploadURL.deletingLastPathComponent() == uploadRoot.standardizedFileURL else {
            return .reject(errorResponse("Invalid upload path.", status: 400, request: request))
        }
        return .upload(LocalWebUploadPlan(
            rootURL: uploadRoot,
            fileURL: uploadURL,
            maximumBytes: specification.maximumBytes,
            maximumSizeDescription: specification.maximumSizeDescription,
            uploadKind: specification.uploadKind
        ))
    }

    func response(to request: LocalWebTransportRequest, shouldCancel: @escaping () -> Bool = { false }) -> RuntimeResponse {
        if let rejection = headRejection(for: request) {
            return rejection
        }

        if request.isHealthCheck {
            return finalize(
                RuntimeResponse(
                    status: 200,
                    headers: [
                        "Cache-Control": "no-store",
                        "Content-Type": "application/json"
                    ],
                    body: Data("{\"status\":\"ok\"}".utf8)
                ),
                request: request
            )
        }

        if request.isAPIRequest {
            guard request.body.count <= Self.maxRequestBodyBytes || request.bodyFileURL != nil else {
                return errorResponse("Request body is too large.", status: 413, request: request)
            }
            let apiTarget = request.target.hasPrefix("//")
                ? "/" + String(request.target.drop(while: { $0 == "/" }))
                : request.target
            let runtimeRequest = RuntimeRequest(
                httpMethod: request.method,
                httpTarget: apiTarget,
                httpHeaders: request.headers,
                body: request.body,
                bodyFileURL: request.bodyFileURL
            )
            guard runtimeRouter.canHandle(runtimeRequest) else {
                return errorResponse("API not found.", status: 404, request: request)
            }
            return finalize(runtimeRouter.handle(runtimeRequest, shouldCancel: shouldCancel), request: request)
        }

        guard request.method == "GET" || request.method == "HEAD" else {
            return errorResponse("Method not allowed.", status: 405, request: request)
        }
        var result = webResourceStore.response(for: request.path)
        if result.status == 200,
           isEntryHTMLPath(request),
           var html = String(data: result.body, encoding: .utf8) {
            html = html.replacingOccurrences(
                of: Self.tokenPlaceholder,
                with: settings.writeToken
            )
            result.body = Data(html.utf8)
            Self.removeHeaderCaseInsensitive("Cache-Control", from: &result.headers)
            Self.removeHeaderCaseInsensitive("Content-Length", from: &result.headers)
            result.headers["Cache-Control"] = "no-store"
        }
        return finalize(result, request: request)
    }

    func uploadFailure(
        _ message: String,
        status: Int,
        request: LocalWebTransportRequest
    ) -> RuntimeResponse {
        errorResponse(message, status: status, request: request)
    }

    private func errorResponse(
        _ message: String,
        status: Int,
        additionalHeaders: [String: String] = [:],
        request: LocalWebTransportRequest
    ) -> RuntimeResponse {
        let data = (try? JSONSerialization.data(
            withJSONObject: ["error": message],
            options: [.sortedKeys]
        )) ?? Data("{\"error\":\"Local Web error\"}".utf8)
        var headers = [
            "Cache-Control": "no-store",
            "Content-Type": "application/json"
        ]
        for (name, value) in additionalHeaders {
            headers[name] = value
        }
        return finalize(
            RuntimeResponse(
                status: status,
                headers: headers,
                body: data
            ),
            request: request
        )
    }

    private func finalize(
        _ source: RuntimeResponse,
        request: LocalWebTransportRequest
    ) -> RuntimeResponse {
        var response = source
        response.headers["X-Content-Type-Options"] = "nosniff"
        if response.headers.first(where: {
            $0.key.caseInsensitiveCompare("Access-Control-Expose-Headers") == .orderedSame
        }) == nil {
            response.headers["Access-Control-Expose-Headers"] = Self.exposedHeaders
        }
        if let origin = request.headerValue("Origin") {
            if isAllowedOrigin(origin) {
                response.headers["Access-Control-Allow-Origin"] = origin
            } else {
                Self.removeHeaderCaseInsensitive("Access-Control-Allow-Origin", from: &response.headers)
            }
            response.headers["Vary"] = "Origin"
        }
        if request.method == "HEAD" {
            let hasContentLength = response.headers.keys.contains {
                $0.caseInsensitiveCompare("Content-Length") == .orderedSame
            }
            if !hasContentLength {
                let length = response.fileBody?.length ?? response.body.count
                response.headers["Content-Length"] = String(length)
            }
            response.fileBody = nil
            response.body = Data()
        }
        return response
    }

    private static func removeHeaderCaseInsensitive(
        _ name: String,
        from headers: inout [String: String]
    ) {
        for key in headers.keys where key.caseInsensitiveCompare(name) == .orderedSame {
            headers.removeValue(forKey: key)
        }
    }

    private func isEntryHTMLPath(_ request: LocalWebTransportRequest) -> Bool {
        let normalized = request.normalizedPath.lowercased()
        return normalized == "/" || normalized == "/map.html"
    }

    private func postOnlyRequiredMessage(for request: LocalWebTransportRequest) -> String? {
        Self.postOnlyAPIPathMessages[request.normalizedPath.lowercased()]
    }

    private func isReadOnlyAPIPath(_ request: LocalWebTransportRequest) -> Bool {
        Self.readOnlyAPIPaths.contains(request.normalizedPath.lowercased())
    }

    private func isAllowedHost(_ rawHost: String?) -> Bool {
        guard let host = rawHost?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
              !host.isEmpty else {
            return false
        }
        return Set([
            "127.0.0.1",
            "127.0.0.1:\(settings.port)",
            "localhost",
            "localhost:\(settings.port)",
            "[::1]",
            "[::1]:\(settings.port)"
        ]).contains(host)
    }

    private func isAllowedOrigin(_ origin: String?) -> Bool {
        guard let origin else { return true }
        let trimmed = origin.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let components = URLComponents(string: trimmed),
              components.scheme?.lowercased() == "http",
              let host = components.host?.lowercased(),
              ["127.0.0.1", "localhost", "::1"].contains(host),
              components.user == nil,
              components.password == nil,
              components.path.isEmpty,
              components.query == nil,
              components.fragment == nil else {
            return false
        }
        return (components.port ?? 80) == settings.port
    }

    private func isWriteMethod(_ method: String) -> Bool {
        !["GET", "HEAD", "OPTIONS"].contains(method)
    }

    private func tokensEqual(_ lhs: String, _ rhs: String) -> Bool {
        let left = Array(lhs.utf8)
        let right = Array(rhs.utf8)
        guard left.count == right.count else { return false }
        var difference: UInt8 = 0
        for index in left.indices {
            difference |= left[index] ^ right[index]
        }
        return difference == 0
    }
}
