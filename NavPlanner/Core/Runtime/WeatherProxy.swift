import Foundation
#if canImport(CoreFoundation)
import CoreFoundation
#endif
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

final class SimNavWeatherProxy: @unchecked Sendable {
    private struct CacheEntry {
        let response: RuntimeResponse
        let storedAt: Date
    }

    private struct MetarCacheEntry {
        let payload: [String: Any]
        let storedAt: Date
    }

    private enum FetchDataError: Error {
        case cancelled
        case timedOut(String)
        case sizeExceeded(String)
        case transport(String)
    }

    private static let maxResponseBytes = 4 * 1_024 * 1_024
    private static let maxMetarResponseBytes = 1 * 1_024 * 1_024
    private static let maxSimBriefResponseBytes = 4 * 1_024 * 1_024
    private static let metarRequestTimeout: TimeInterval = 8
    private static let simBriefRequestTimeout: TimeInterval = 10
    private static let metarFreshTTL: TimeInterval = 5 * 60
    private static let metarMaximumCacheEntries = 128
    private static let poundsToKilograms = 0.45359237
    private static let hpaPerInHg = 33.8638866667
    private static let allowedQueryNames = Set([
        "latitude",
        "longitude",
        "hourly",
        "forecast_days",
        "timezone",
        "wind_speed_unit",
        "precipitation_unit",
        "models"
    ])

    private let session: URLSession
    private let baseURL: URL
    private let metarBaseURL: URL
    private let simBriefBaseURL: URL
    private let freshTTL: TimeInterval
    private let staleTTL: TimeInterval
    private let requestTimeout: TimeInterval
    private let waitTimeout: TimeInterval
    private let now: @Sendable () -> Date
    private let lock = NSLock()
    private var cache: [String: CacheEntry] = [:]
    private var metarCache: [String: MetarCacheEntry] = [:]
    private var inFlight: [String: WeatherFlight] = [:]
    private let maximumCacheEntries = 64

    init(
        session: URLSession = .shared,
        baseURL: URL = URL(string: "https://api.open-meteo.com/v1/forecast")!,
        metarBaseURL: URL = URL(string: "https://aviationweather.gov/api/data/metar")!,
        simBriefBaseURL: URL = URL(string: "https://www.simbrief.com/api/xml.fetcher.php")!,
        freshTTL: TimeInterval = 5 * 60,
        staleTTL: TimeInterval = 30 * 60,
        requestTimeout: TimeInterval = 14,
        waitTimeout: TimeInterval = 16,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.session = session
        self.baseURL = baseURL
        self.metarBaseURL = metarBaseURL
        self.simBriefBaseURL = simBriefBaseURL
        self.freshTTL = max(0, freshTTL)
        self.staleTTL = max(freshTTL, staleTTL)
        self.requestTimeout = max(0.1, requestTimeout)
        self.waitTimeout = max(requestTimeout, waitTimeout)
        self.now = now
    }

    func response(
        for request: RuntimeRequest,
        shouldCancel: () -> Bool = { false }
    ) -> RuntimeResponse {
        guard request.method == "GET" else {
            return jsonError("Weather proxy requires GET.", status: 405)
        }
        if shouldCancel() {
            return cancelledResponse()
        }
        let queryItems = canonicalQueryItems(request.query)
        guard queryItems.contains(where: { $0.name == "latitude" }),
              queryItems.contains(where: { $0.name == "longitude" }),
              queryItems.contains(where: { $0.name == "hourly" }) else {
            return jsonError("Invalid weather request.", status: 400)
        }

        var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)
        components?.queryItems = queryItems
        guard let url = components?.url else {
            return jsonError("Invalid weather URL.", status: 400)
        }

        let key = queryItems.map { "\($0.name)=\($0.value ?? "")" }.joined(separator: "&")
        let requestDate = now()
        var staleEntry: CacheEntry?
        var flight: WeatherFlight?
        var leadsFlight = false

        lock.lock()
        if let entry = cache[key] {
            let age = max(0, requestDate.timeIntervalSince(entry.storedAt))
            if age <= freshTTL {
                lock.unlock()
                return response(entry.response, cacheState: "HIT", age: age)
            }
            if age <= staleTTL {
                staleEntry = entry
            } else {
                cache.removeValue(forKey: key)
            }
        }
        if let active = inFlight[key] {
            active.addWaiter()
            flight = active
        } else {
            let active = WeatherFlight()
            active.addWaiter()
            inFlight[key] = active
            flight = active
            leadsFlight = true
        }
        lock.unlock()

        guard let flight else {
            return jsonError("Weather proxy state error.", status: 500)
        }
        if !leadsFlight {
            defer { flight.removeWaiter() }
            switch flight.wait(timeout: waitTimeout + 0.5, shouldCancel: shouldCancel) {
            case let .completed(completed):
                return completed
            case .cancelled:
                return cancelledResponse()
            case .timedOut:
                if let staleEntry {
                    return staleResponse(staleEntry, reason: "coalesced request timeout")
                }
                return jsonError("Weather request timed out.", status: 504)
            }
        }

        let fetched = fetch(url: url, shouldCancel: {
            shouldCancel() && flight.waiterCount <= 1
        })
        let finalResponse: RuntimeResponse
        if fetched.status == 499 {
            finalResponse = fetched
        } else if (200..<300).contains(fetched.status) {
            let stored = response(fetched, cacheState: "MISS", age: 0)
            lock.lock()
            cache[key] = CacheEntry(response: stored, storedAt: now())
            trimCacheIfNeeded()
            lock.unlock()
            finalResponse = stored
        } else if let staleEntry {
            finalResponse = staleResponse(staleEntry, reason: "upstream status \(fetched.status)")
        } else {
            finalResponse = fetched
        }

        lock.lock()
        if inFlight[key] === flight {
            inFlight.removeValue(forKey: key)
        }
        lock.unlock()
        flight.removeWaiter()
        flight.complete(finalResponse)
        return finalResponse
    }

    func metarPayload(
        icao: String,
        shouldCancel: () -> Bool = { false }
    ) -> [String: Any] {
        let normalized = icao.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard Self.isValidICAO(normalized) else {
            return unavailableMetarPayload(icao: normalized, error: "Invalid ICAO code (expected 4 alphanumeric characters).")
        }
        if shouldCancel() {
            return unavailableMetarPayload(icao: normalized, error: "METAR request cancelled.", cancelled: true)
        }

        let requestDate = now()
        lock.lock()
        if let entry = metarCache[normalized] {
            let age = max(0, requestDate.timeIntervalSince(entry.storedAt))
            if age <= Self.metarFreshTTL {
                lock.unlock()
                return entry.payload
            }
            metarCache.removeValue(forKey: normalized)
        }
        lock.unlock()

        var components = URLComponents(url: metarBaseURL, resolvingAgainstBaseURL: false)
        components?.queryItems = [
            URLQueryItem(name: "ids", value: normalized),
            URLQueryItem(name: "format", value: "json"),
            URLQueryItem(name: "taf", value: "true")
        ]
        guard let url = components?.url else {
            return unavailableMetarPayload(icao: normalized, error: "Invalid METAR URL.")
        }

        switch fetchData(
            url: url,
            timeout: Self.metarRequestTimeout,
            maxBytes: Self.maxMetarResponseBytes,
            userAgent: "SimNav Studio METAR proxy",
            shouldCancel: shouldCancel
        ) {
        case .failure(.cancelled):
            return unavailableMetarPayload(icao: normalized, error: "METAR request cancelled.", cancelled: true)
        case let .failure(.timedOut(message)),
             let .failure(.sizeExceeded(message)),
             let .failure(.transport(message)):
            return unavailableMetarPayload(icao: normalized, error: message)
        case let .success((statusCode, data)):
            if statusCode == 204 || data.isEmpty {
                return unavailableMetarPayload(icao: normalized, error: "No recent METAR report available for \(normalized).")
            }
            guard (200..<300).contains(statusCode) else {
                return unavailableMetarPayload(icao: normalized, error: "AviationWeather returned HTTP \(statusCode).")
            }
            guard let parsed = try? JSONSerialization.jsonObject(with: data) else {
                return unavailableMetarPayload(icao: normalized, error: "AviationWeather returned invalid JSON.")
            }
            let record: [String: Any]?
            if let array = parsed as? [[String: Any]] {
                record = array.first { item in
                    Self.cleanString(item["icaoId"])?.uppercased() == normalized
                } ?? array.first
            } else if let object = parsed as? [String: Any] {
                record = object
            } else {
                record = nil
            }
            guard let record else {
                return unavailableMetarPayload(icao: normalized, error: "No recent METAR report available for \(normalized).")
            }

            let payload = parseMetarRecord(record, fallbackICAO: normalized)
            lock.lock()
            metarCache[normalized] = MetarCacheEntry(payload: payload, storedAt: now())
            trimMetarCacheIfNeeded()
            lock.unlock()
            return payload
        }
    }

    func simBriefPayload(
        username: String,
        shouldCancel: () -> Bool = { false }
    ) -> [String: Any] {
        let trimmed = username.trimmingCharacters(in: .whitespacesAndNewlines)
        guard Self.isValidSimBriefUsername(trimmed) else {
            return unavailableSimBriefPayload(
                username: trimmed,
                error: "Invalid SimBrief username (1-64 characters: letters, numbers, underscore, hyphen)."
            )
        }
        if shouldCancel() {
            return unavailableSimBriefPayload(username: trimmed, error: "SimBrief request cancelled.", cancelled: true)
        }

        var components = URLComponents(url: simBriefBaseURL, resolvingAgainstBaseURL: false)
        components?.queryItems = [
            URLQueryItem(name: "username", value: trimmed),
            URLQueryItem(name: "json", value: "1")
        ]
        guard let url = components?.url else {
            return unavailableSimBriefPayload(username: trimmed, error: "Invalid SimBrief URL.")
        }

        switch fetchData(
            url: url,
            timeout: Self.simBriefRequestTimeout,
            maxBytes: Self.maxSimBriefResponseBytes,
            userAgent: "SimNav Studio SimBrief proxy",
            shouldCancel: shouldCancel
        ) {
        case .failure(.cancelled):
            return unavailableSimBriefPayload(username: trimmed, error: "SimBrief request cancelled.", cancelled: true)
        case let .failure(.timedOut(message)),
             let .failure(.sizeExceeded(message)),
             let .failure(.transport(message)):
            return unavailableSimBriefPayload(username: trimmed, error: message)
        case let .success((statusCode, data)):
            guard !data.isEmpty,
                  let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
                if !(200..<300).contains(statusCode) {
                    return unavailableSimBriefPayload(username: trimmed, error: "SimBrief returned HTTP \(statusCode).")
                }
                return unavailableSimBriefPayload(username: trimmed, error: "SimBrief returned invalid JSON.")
            }

            if let fetchInfo = root["fetch"] as? [String: Any],
               let statusText = Self.cleanString(fetchInfo["status"]),
               statusText.caseInsensitiveCompare("Success") != .orderedSame {
                return unavailableSimBriefPayload(username: trimmed, error: statusText)
            }
            guard (200..<300).contains(statusCode) else {
                return unavailableSimBriefPayload(username: trimmed, error: "SimBrief returned HTTP \(statusCode).")
            }

            return parseSimBriefOFP(root, username: trimmed)
        }
    }

    private func fetchData(
        url: URL,
        timeout: TimeInterval,
        maxBytes: Int,
        userAgent: String,
        shouldCancel: () -> Bool
    ) -> Result<(statusCode: Int, data: Data), FetchDataError> {
        if shouldCancel() {
            return .failure(.cancelled)
        }
        var upstreamRequest = URLRequest(url: url)
        upstreamRequest.timeoutInterval = timeout
        upstreamRequest.cachePolicy = .reloadIgnoringLocalCacheData
        upstreamRequest.setValue("application/json", forHTTPHeaderField: "Accept")
        upstreamRequest.setValue(userAgent, forHTTPHeaderField: "User-Agent")

        let semaphore = DispatchSemaphore(value: 0)
        let result = WeatherResult()
        let task = session.dataTask(with: upstreamRequest) { data, response, error in
            result.store(data: data, response: response, error: error)
            semaphore.signal()
        }
        task.resume()
        let deadline = Date().addingTimeInterval(timeout + 0.5)
        while true {
            if shouldCancel() {
                task.cancel()
                return .failure(.cancelled)
            }
            if task.countOfBytesReceived > Int64(maxBytes)
                || task.countOfBytesExpectedToReceive > Int64(maxBytes) {
                task.cancel()
                return .failure(.sizeExceeded("Upstream response exceeded size limit."))
            }
            let remaining = deadline.timeIntervalSinceNow
            if remaining <= 0 {
                task.cancel()
                return .failure(.timedOut("Upstream request timed out."))
            }
            let step = min(0.05, remaining)
            if semaphore.wait(timeout: .now() + step) == .success {
                break
            }
        }
        if shouldCancel() {
            return .failure(.cancelled)
        }
        let output = result.value()
        if let error = output.error {
            if (error as NSError).code == NSURLErrorCancelled, shouldCancel() {
                return .failure(.cancelled)
            }
            if (error as NSError).code == NSURLErrorTimedOut {
                return .failure(.timedOut("Upstream request timed out."))
            }
            return .failure(.transport("Request failed: \(error.localizedDescription)"))
        }
        guard let upstreamResponse = output.response else {
            return .failure(.transport("Upstream service returned no HTTP response."))
        }
        if upstreamResponse.expectedContentLength > Int64(maxBytes) {
            return .failure(.sizeExceeded("Upstream response exceeded size limit."))
        }
        let body = output.data ?? Data()
        if body.count > maxBytes {
            return .failure(.sizeExceeded("Upstream response exceeded size limit."))
        }
        return .success((upstreamResponse.statusCode, body))
    }

    private func unavailableMetarPayload(icao: String, error: String, cancelled: Bool = false) -> [String: Any] {
        var payload: [String: Any] = [
            "available": false,
            "icao": icao,
            "raw_metar": NSNull(),
            "raw_taf": NSNull(),
            "wind_dir_deg": NSNull(),
            "wind_speed_kt": NSNull(),
            "wind_gust_kt": NSNull(),
            "wind_variable": false,
            "temp_c": NSNull(),
            "dewpoint_c": NSNull(),
            "altimeter_hpa": NSNull(),
            "altimeter_inhg": NSNull(),
            "flight_category": NSNull(),
            "observed_at": NSNull(),
            "source": "aviationweather",
            "error": error
        ]
        if cancelled {
            payload["cancelled"] = true
        }
        return payload
    }

    private func parseMetarRecord(_ record: [String: Any], fallbackICAO: String) -> [String: Any] {
        let icao = Self.cleanString(record["icaoId"])?.uppercased() ?? fallbackICAO
        let rawMetar = Self.cleanString(record["rawOb"]) ?? Self.cleanString(record["raw_text"])
        let rawTaf = Self.cleanString(record["rawTaf"]) ?? Self.cleanString(record["raw_taf"])

        var windVariable = false
        var windDirDeg: Double?
        if let wdirString = Self.cleanString(record["wdir"]) {
            if wdirString.uppercased() == "VRB" {
                windVariable = true
            } else if let numeric = Double(wdirString), numeric.isFinite {
                windDirDeg = numeric
            }
        } else if let numeric = Self.cleanDouble(record["wdir"]) {
            windDirDeg = numeric
        }

        var windSpeedKt = Self.cleanDouble(record["wspd"])
        var windGustKt = Self.cleanDouble(record["wgst"])
        if (windDirDeg == nil && !windVariable) || windSpeedKt == nil, let rawMetar {
            let fallbackWind = Self.parseWindFromRawMetar(rawMetar)
            if windDirDeg == nil && !windVariable {
                windVariable = fallbackWind.variable
                windDirDeg = fallbackWind.dirDeg
            }
            if windSpeedKt == nil {
                windSpeedKt = fallbackWind.speedKt
            }
            if windGustKt == nil {
                windGustKt = fallbackWind.gustKt
            }
        }

        let tempC = Self.cleanDouble(record["temp"])
        let dewpointC = Self.cleanDouble(record["dewp"])

        var altimeterHpa: Double?
        var altimeterInhg: Double?
        if let altim = Self.cleanDouble(record["altim"]) {
            if altim > 500 {
                altimeterHpa = Self.round1(altim)
                altimeterInhg = Self.round2(altim / Self.hpaPerInHg)
            } else if (20...40).contains(altim) {
                altimeterInhg = Self.round2(altim)
                altimeterHpa = Self.round1(altim * Self.hpaPerInHg)
            }
        } else if let rawMetar {
            let fallbackAltim = Self.parseAltimeterFromRawMetar(rawMetar)
            altimeterHpa = fallbackAltim.hpa
            altimeterInhg = fallbackAltim.inhg
        }

        let flightCategory = (
            Self.cleanString(record["fltCat"])
            ?? Self.cleanString(record["flightCategory"])
            ?? Self.cleanString(record["flight_category"])
        )?.uppercased()

        let observedAt = Self.parseObservedTimestamp(
            reportTime: record["reportTime"],
            obsTime: record["obsTime"],
            receiptTime: record["receiptTime"]
        )

        return [
            "available": true,
            "icao": icao,
            "raw_metar": rawMetar ?? NSNull(),
            "raw_taf": rawTaf ?? NSNull(),
            "wind_dir_deg": windDirDeg ?? NSNull(),
            "wind_speed_kt": windSpeedKt ?? NSNull(),
            "wind_gust_kt": windGustKt ?? NSNull(),
            "wind_variable": windVariable,
            "temp_c": tempC ?? NSNull(),
            "dewpoint_c": dewpointC ?? NSNull(),
            "altimeter_hpa": altimeterHpa ?? NSNull(),
            "altimeter_inhg": altimeterInhg ?? NSNull(),
            "flight_category": flightCategory ?? NSNull(),
            "observed_at": observedAt ?? NSNull(),
            "source": "aviationweather",
            "error": NSNull()
        ]
    }

    private func unavailableSimBriefPayload(username: String, error: String, cancelled: Bool = false) -> [String: Any] {
        var payload: [String: Any] = [
            "available": false,
            "username": username,
            "flight_number": NSNull(),
            "departure": NSNull(),
            "arrival": NSNull(),
            "alternate": NSNull(),
            "route": NSNull(),
            "aircraft_icao": NSNull(),
            "cruise_altitude_ft": NSNull(),
            "cost_index": NSNull(),
            "zfw_kg": NSNull(),
            "block_fuel_kg": NSNull(),
            "units": NSNull(),
            "generated_at": NSNull(),
            "error": error
        ]
        if cancelled {
            payload["cancelled"] = true
        }
        return payload
    }

    private func parseSimBriefOFP(_ root: [String: Any], username: String) -> [String: Any] {
        let params = root["params"] as? [String: Any] ?? [:]
        let general = root["general"] as? [String: Any] ?? [:]
        let origin = root["origin"] as? [String: Any] ?? [:]
        let destination = root["destination"] as? [String: Any] ?? [:]
        let aircraft = root["aircraft"] as? [String: Any] ?? [:]
        let weights = root["weights"] as? [String: Any] ?? [:]
        let fuel = root["fuel"] as? [String: Any] ?? [:]
        let atc = root["atc"] as? [String: Any] ?? [:]

        let alternateDict: [String: Any]?
        if let single = root["alternate"] as? [String: Any] {
            alternateDict = single
        } else if let list = root["alternate"] as? [[String: Any]] {
            alternateDict = list.first
        } else {
            alternateDict = nil
        }

        let departure = Self.cleanString(origin["icao_code"])?.uppercased()
        let arrival = Self.cleanString(destination["icao_code"])?.uppercased()
        let alternate = Self.cleanString(alternateDict?["icao_code"])?.uppercased()
        let route = Self.cleanString(general["route"])
            ?? Self.cleanString(general["route_navigraph"])
            ?? Self.cleanString(atc["route"])
        let aircraftICAO = (
            Self.cleanString(aircraft["icaocode"])
            ?? Self.cleanString(aircraft["icao_code"])
        )?.uppercased()

        let airline = Self.cleanString(general["icao_airline"])?.uppercased()
        let rawFlightNumber = Self.cleanString(general["flight_number"])?.uppercased()
        let atcCallsign = Self.cleanString(atc["callsign"])?.uppercased()
        let flightNumber: String?
        if let airline, let rawFlightNumber {
            flightNumber = rawFlightNumber.hasPrefix(airline) ? rawFlightNumber : "\(airline)\(rawFlightNumber)"
        } else {
            flightNumber = rawFlightNumber ?? atcCallsign
        }

        let cruiseAltitudeFt = Self.cleanInt(general["initial_altitude"])
        let costIndex = Self.cleanInt(general["costindex"])

        let units = Self.cleanString(params["units"])?.lowercased()
        let weightFactor = (units == "lbs" || units == "lb") ? Self.poundsToKilograms : 1.0
        let zfwKg = Self.cleanDouble(weights["est_zfw"]).map { Self.round1($0 * weightFactor) }
        let blockFuelKg = Self.cleanDouble(fuel["plan_ramp"]).map { Self.round1($0 * weightFactor) }
        let generatedAt = Self.parseEpochTimestamp(params["time_generated"])

        guard departure != nil || arrival != nil || route != nil else {
            return unavailableSimBriefPayload(
                username: username,
                error: "SimBrief response did not contain a flight plan."
            )
        }

        return [
            "available": true,
            "username": username,
            "flight_number": flightNumber ?? NSNull(),
            "departure": departure ?? NSNull(),
            "arrival": arrival ?? NSNull(),
            "alternate": alternate ?? NSNull(),
            "route": route ?? NSNull(),
            "aircraft_icao": aircraftICAO ?? NSNull(),
            "cruise_altitude_ft": cruiseAltitudeFt ?? NSNull(),
            "cost_index": costIndex ?? NSNull(),
            "zfw_kg": zfwKg ?? NSNull(),
            "block_fuel_kg": blockFuelKg ?? NSNull(),
            "units": units ?? NSNull(),
            "generated_at": generatedAt ?? NSNull(),
            "error": NSNull()
        ]
    }

    private func trimMetarCacheIfNeeded() {
        guard metarCache.count > Self.metarMaximumCacheEntries else { return }
        let overflow = metarCache.count - Self.metarMaximumCacheEntries
        let oldestKeys = metarCache
            .sorted { $0.value.storedAt < $1.value.storedAt }
            .prefix(overflow)
            .map(\.key)
        oldestKeys.forEach { metarCache.removeValue(forKey: $0) }
    }

    private static func isValidICAO(_ value: String) -> Bool {
        guard value.count == 4 else { return false }
        return value.unicodeScalars.allSatisfy { scalar in
            (scalar.value >= 65 && scalar.value <= 90) || (scalar.value >= 48 && scalar.value <= 57)
        }
    }

    private static func isValidSimBriefUsername(_ value: String) -> Bool {
        guard (1...64).contains(value.count) else { return false }
        return value.unicodeScalars.allSatisfy { scalar in
            (scalar.value >= 65 && scalar.value <= 90)
                || (scalar.value >= 97 && scalar.value <= 122)
                || (scalar.value >= 48 && scalar.value <= 57)
                || scalar.value == 95 // '_'
                || scalar.value == 45 // '-'
        }
    }

    private static func isJSONBoolean(_ value: Any) -> Bool {
#if canImport(CoreFoundation)
        if let number = value as? NSNumber {
            return CFGetTypeID(number) == CFBooleanGetTypeID()
        }
        return false
#else
        return value is Bool
#endif
    }

    private static func cleanString(_ value: Any?) -> String? {
        guard let value, !isJSONBoolean(value) else { return nil }
        switch value {
        case let string as String:
            let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        case let number as NSNumber:
            let text = number.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            return text.isEmpty ? nil : text
        default:
            return nil
        }
    }

    private static func cleanDouble(_ value: Any?) -> Double? {
        guard let value, !isJSONBoolean(value) else { return nil }
        switch value {
        case let double as Double:
            return double.isFinite ? double : nil
        case let float as Float:
            let d = Double(float)
            return d.isFinite ? d : nil
        case let int as Int:
            return Double(int)
        case let int64 as Int64:
            return Double(int64)
        case let number as NSNumber:
            let d = number.doubleValue
            return d.isFinite ? d : nil
        case let string as String:
            let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let d = Double(trimmed), d.isFinite else { return nil }
            return d
        default:
            return nil
        }
    }

    private static func cleanInt(_ value: Any?) -> Int? {
        guard let value, !isJSONBoolean(value) else { return nil }
        switch value {
        case let int as Int:
            return int
        case let int64 as Int64:
            return Int(exactly: int64)
        case let double as Double:
            guard double.isFinite, double >= Double(Int.min), double <= Double(Int.max) else { return nil }
            return Int(double.rounded())
        case let number as NSNumber:
            let d = number.doubleValue
            guard d.isFinite, d >= Double(Int.min), d <= Double(Int.max) else { return nil }
            return Int(d.rounded())
        case let string as String:
            let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
            if let direct = Int(trimmed) {
                return direct
            }
            if let d = Double(trimmed), d.isFinite, d >= Double(Int.min), d <= Double(Int.max) {
                return Int(d.rounded())
            }
            return nil
        default:
            return nil
        }
    }

    private static func round1(_ value: Double) -> Double {
        (value * 10).rounded() / 10
    }

    private static func round2(_ value: Double) -> Double {
        (value * 100).rounded() / 100
    }

    private static func parseEpochTimestamp(_ value: Any?) -> String? {
        guard let seconds = cleanDouble(value), seconds > 0 else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.string(from: Date(timeIntervalSince1970: seconds))
    }

    private static func parseObservedTimestamp(reportTime: Any?, obsTime: Any?, receiptTime: Any?) -> String? {
        if let epoch = parseEpochTimestamp(obsTime) {
            return epoch
        }
        for candidate in [reportTime, receiptTime] {
            guard let text = cleanString(candidate) else { continue }
            if text.contains("T") {
                return text
            }
            if text.count == 19, text.contains(" ") {
                return text.replacingOccurrences(of: " ", with: "T") + "Z"
            }
            return text
        }
        return nil
    }

    private static func parseWindFromRawMetar(_ raw: String) -> (variable: Bool, dirDeg: Double?, speedKt: Double?, gustKt: Double?) {
        let tokens = raw.uppercased().split(whereSeparator: { $0.isWhitespace }).map(String.init)
        for token in tokens {
            let unitFactor: Double
            let core: String
            if token.hasSuffix("KT") {
                unitFactor = 1.0
                core = String(token.dropLast(2))
            } else if token.hasSuffix("MPS") {
                unitFactor = 1.94384449244
                core = String(token.dropLast(3))
            } else {
                continue
            }
            let isVariable = core.hasPrefix("VRB")
            let rest: String
            let dirDeg: Double?
            if isVariable {
                dirDeg = nil
                rest = String(core.dropFirst(3))
            } else if core.count >= 5,
                      let dir = Int(core.prefix(3)),
                      (0...360).contains(dir) {
                dirDeg = Double(dir)
                rest = String(core.dropFirst(3))
            } else {
                continue
            }
            let parts = rest.split(separator: "G", maxSplits: 1).map(String.init)
            guard let baseSpeed = Double(parts[0]), baseSpeed.isFinite else { continue }
            let speedKt = round1(baseSpeed * unitFactor)
            let gustKt = parts.count == 2 ? Double(parts[1]).map { round1($0 * unitFactor) } : nil
            return (isVariable, dirDeg, speedKt, gustKt)
        }
        return (false, nil, nil, nil)
    }

    private static func parseAltimeterFromRawMetar(_ raw: String) -> (hpa: Double?, inhg: Double?) {
        let tokens = raw.uppercased().split(whereSeparator: { $0.isWhitespace }).map(String.init)
        for token in tokens where token.count == 5 {
            if token.hasPrefix("Q"), let qnh = Double(token.dropFirst()), (850...1100).contains(qnh) {
                return (round1(qnh), round2(qnh / hpaPerInHg))
            }
            if token.hasPrefix("A"), let rawInHg = Double(token.dropFirst()) {
                let inhg = rawInHg / 100.0
                if (25...33).contains(inhg) {
                    return (round1(inhg * hpaPerInHg), round2(inhg))
                }
            }
        }
        return (nil, nil)
    }

    private func canonicalQueryItems(_ query: [String: [String]]) -> [URLQueryItem] {
        query.keys.sorted().flatMap { name -> [URLQueryItem] in
            guard Self.allowedQueryNames.contains(name) else { return [] }
            return (query[name] ?? [])
                .filter { !$0.isEmpty && $0.count <= 900 }
                .sorted()
                .map { URLQueryItem(name: name, value: $0) }
        }
    }

    private func fetch(url: URL, shouldCancel: () -> Bool) -> RuntimeResponse {
        if shouldCancel() {
            return cancelledResponse()
        }
        var upstreamRequest = URLRequest(url: url)
        upstreamRequest.timeoutInterval = requestTimeout
        upstreamRequest.cachePolicy = .reloadIgnoringLocalCacheData
        upstreamRequest.setValue("application/json", forHTTPHeaderField: "Accept")
        upstreamRequest.setValue("SimNav Studio weather proxy", forHTTPHeaderField: "User-Agent")

        let semaphore = DispatchSemaphore(value: 0)
        let result = WeatherResult()
        let task = session.dataTask(with: upstreamRequest) { data, response, error in
            result.store(data: data, response: response, error: error)
            semaphore.signal()
        }
        task.resume()
        let deadline = Date().addingTimeInterval(waitTimeout)
        while true {
            if shouldCancel() {
                task.cancel()
                return cancelledResponse()
            }
            if task.countOfBytesReceived > Int64(Self.maxResponseBytes)
                || task.countOfBytesExpectedToReceive > Int64(Self.maxResponseBytes) {
                task.cancel()
                return jsonError("Weather response exceeded 4 MB size limit.", status: 502)
            }
            let remaining = deadline.timeIntervalSinceNow
            if remaining <= 0 {
                task.cancel()
                return jsonError("Weather request timed out.", status: 504)
            }
            let step = min(0.05, remaining)
            if semaphore.wait(timeout: .now() + step) == .success {
                break
            }
        }
        if shouldCancel() {
            return cancelledResponse()
        }
        let output = result.value()
        if let error = output.error {
            if (error as NSError).code == NSURLErrorCancelled, shouldCancel() {
                return cancelledResponse()
            }
            return jsonError("Weather request failed: \(error.localizedDescription)", status: 502)
        }
        guard let upstreamResponse = output.response else {
            return jsonError("Weather service returned no HTTP response.", status: 502)
        }
        if upstreamResponse.expectedContentLength > Int64(Self.maxResponseBytes) {
            return jsonError("Weather response exceeded 4 MB size limit.", status: 502)
        }
        let body = output.data ?? Data()
        if body.count > Self.maxResponseBytes {
            return jsonError("Weather response exceeded 4 MB size limit.", status: 502)
        }

        let contentType = upstreamResponse.value(forHTTPHeaderField: "Content-Type") ?? "application/json"
        var headers = [
            "Cache-Control": "no-store",
            "Content-Type": contentType,
            "X-Weather-Source": "Open-Meteo"
        ]
        if let date = upstreamResponse.value(forHTTPHeaderField: "Date") {
            headers["Date"] = date
            headers["X-Weather-Updated"] = date
        }
        return RuntimeResponse(
            status: upstreamResponse.statusCode,
            headers: headers,
            body: body
        )
    }

    private func cancelledResponse() -> RuntimeResponse {
        let data = (try? JSONSerialization.data(
            withJSONObject: ["cancelled": true, "error": "Weather request cancelled."],
            options: [.sortedKeys]
        )) ?? Data("{\"cancelled\":true,\"error\":\"Weather request cancelled.\"}".utf8)
        return RuntimeResponse(
            status: 499,
            headers: [
                "Cache-Control": "no-store",
                "Content-Type": "application/json",
                "X-Weather-Cache": "MISS"
            ],
            body: data
        )
    }

    private func staleResponse(_ entry: CacheEntry, reason: String) -> RuntimeResponse {
        var stale = response(
            entry.response,
            cacheState: "STALE",
            age: max(0, now().timeIntervalSince(entry.storedAt))
        )
        stale.headers["Warning"] = "110 - Response is stale"
        stale.headers["X-Weather-Stale-Reason"] = reason
        return stale
    }

    private func response(
        _ original: RuntimeResponse,
        cacheState: String,
        age: TimeInterval
    ) -> RuntimeResponse {
        var output = original
        output.headers["X-Weather-Cache"] = cacheState
        output.headers["X-Weather-Cache-Age"] = String(max(0, Int(age.rounded(.down))))
        return output
    }

    private func trimCacheIfNeeded() {
        guard cache.count > maximumCacheEntries else { return }
        let overflow = cache.count - maximumCacheEntries
        let oldestKeys = cache
            .sorted { $0.value.storedAt < $1.value.storedAt }
            .prefix(overflow)
            .map(\.key)
        oldestKeys.forEach { cache.removeValue(forKey: $0) }
    }

    private func jsonError(_ message: String, status: Int) -> RuntimeResponse {
        let data = (try? JSONSerialization.data(
            withJSONObject: ["error": message],
            options: [.sortedKeys]
        )) ?? Data("{\"error\":\"Weather proxy error\"}".utf8)
        return RuntimeResponse(
            status: status,
            headers: [
                "Cache-Control": "no-store",
                "Content-Type": "application/json",
                "X-Weather-Cache": "MISS"
            ],
            body: data
        )
    }
}

private final class WeatherFlight: @unchecked Sendable {
    enum WaitOutcome {
        case completed(RuntimeResponse)
        case cancelled
        case timedOut
    }

    private let condition = NSCondition()
    private var response: RuntimeResponse?
    private var waiters = 0

    var waiterCount: Int {
        condition.lock()
        defer { condition.unlock() }
        return waiters
    }

    func addWaiter() {
        condition.lock()
        waiters += 1
        condition.unlock()
    }

    func removeWaiter() {
        condition.lock()
        waiters = max(0, waiters - 1)
        condition.unlock()
    }

    func complete(_ response: RuntimeResponse) {
        condition.lock()
        self.response = response
        condition.broadcast()
        condition.unlock()
    }

    func wait(timeout: TimeInterval, shouldCancel: () -> Bool) -> WaitOutcome {
        let deadline = Date().addingTimeInterval(timeout)
        condition.lock()
        defer { condition.unlock() }
        while response == nil {
            if shouldCancel() {
                return .cancelled
            }
            let remaining = deadline.timeIntervalSinceNow
            if remaining <= 0 {
                return .timedOut
            }
            let stepDeadline = Date().addingTimeInterval(min(0.05, remaining))
            _ = condition.wait(until: stepDeadline)
        }
        return .completed(response!)
    }
}

private final class WeatherResult: @unchecked Sendable {
    private let lock = NSLock()
    private var data: Data?
    private var response: HTTPURLResponse?
    private var error: Error?

    func store(data: Data?, response: URLResponse?, error: Error?) {
        lock.lock()
        self.data = data
        self.response = response as? HTTPURLResponse
        self.error = error
        lock.unlock()
    }

    func value() -> (data: Data?, response: HTTPURLResponse?, error: Error?) {
        lock.lock()
        defer { lock.unlock() }
        return (data, response, error)
    }
}
