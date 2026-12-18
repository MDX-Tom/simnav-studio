import Foundation
#if canImport(CoreFoundation)
import CoreFoundation
#endif
#if canImport(Darwin)
import Darwin
#elseif canImport(Glibc)
import Glibc
#endif

public final class TelemetryService: @unchecked Sendable {
    public static let defaultUDPPort = 49003
    private static let minimumUDPPort = 1024
    private static let maximumUDPPort = 65535
    private static let maxTrailPoints = 1_200
    private static let minimumTrailSpacingNM = 0.05
    private static let minimumTrailAltitudeDeltaFt = 100.0
    private static let maxUDPPacketBytes = 8_192

    private struct Snapshot {
        var source: String = "none"
        var lat: Double?
        var lon: Double?
        var altitudeFt: Double?
        var headingDeg: Double?
        var groundSpeedKt: Double?
        var verticalSpeedFpm: Double?
        var updatedAt: Date?
        var positionUpdatedAt: Date?
        var trail: [[Double]] = []
    }

    private struct ParsedUpdate {
        var lat: Double?
        var lon: Double?
        var altitudeFt: Double?
        var headingDeg: Double?
        var groundSpeedKt: Double?
        var verticalSpeedFpm: Double?

        var hasAnyValue: Bool {
            lat != nil || lon != nil || altitudeFt != nil || headingDeg != nil || groundSpeedKt != nil || verticalSpeedFpm != nil
        }
    }

#if canImport(Darwin) || canImport(Glibc)
    private final class UDPListenerThread: Thread, @unchecked Sendable {
        private let work: @Sendable () -> Void

        init(work: @escaping @Sendable () -> Void) {
            self.work = work
            super.init()
            self.name = "com.navplanner.telemetry.udp"
            self.qualityOfService = .utility
        }

        override func main() {
            work()
        }
    }

    private final class UDPListenerSession: @unchecked Sendable {
        private let lock = NSLock()
        private var stopRequested = false
        private let stoppedSemaphore = DispatchSemaphore(value: 0)
        private let socketFD: Int32
        private let onPacket: @Sendable (Data) -> Void

        init(socketFD: Int32, onPacket: @escaping @Sendable (Data) -> Void) {
            self.socketFD = socketFD
            self.onPacket = onPacket
        }

        private var isStopRequested: Bool {
            lock.lock()
            defer { lock.unlock() }
            return stopRequested
        }

        func start() {
            let thread = UDPListenerThread { [self] in
                self.runLoop()
            }
            thread.start()
        }

        func stopAndWait(timeout: TimeInterval = 0.5) {
            lock.lock()
            let alreadyStopped = stopRequested
            stopRequested = true
            lock.unlock()
            if !alreadyStopped {
                _ = stoppedSemaphore.wait(timeout: .now() + timeout)
            }
        }

        private func runLoop() {
            defer {
                TelemetryService.closeSocket(socketFD)
                stoppedSemaphore.signal()
            }
            var buffer = [UInt8](repeating: 0, count: TelemetryService.maxUDPPacketBytes)
            while !isStopRequested {
                var pfd = pollfd(fd: socketFD, events: Int16(POLLIN), revents: 0)
                let pollResult = TelemetryService.pollSocket(&pfd, timeoutMs: 80)
                if pollResult <= 0 {
                    continue
                }
                if (pfd.revents & Int16(POLLIN)) == 0 {
                    if (pfd.revents & Int16(POLLERR | POLLHUP | POLLNVAL)) != 0 {
                        break
                    }
                    continue
                }
                for _ in 0..<64 {
                    if isStopRequested { break }
                    let receivedCount: Int = buffer.withUnsafeMutableBytes { rawBuffer in
                        guard let baseAddress = rawBuffer.baseAddress else { return -1 }
                        return TelemetryService.receiveDatagram(socketFD, buffer: baseAddress, capacity: rawBuffer.count)
                    }
                    if receivedCount > 0 {
                        onPacket(Data(buffer[0..<receivedCount]))
                    } else {
                        break
                    }
                }
            }
        }
    }
#endif

    private let lock = NSLock()
    private let configLock = NSLock()
    private let formatterLock = NSLock()
    private let iso8601Formatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter
    }()
    private let staleTimeout: TimeInterval
    private let now: @Sendable () -> Date
    private var snapshot = Snapshot()
    private var udpPort: Int
    private var listening = false
#if canImport(Darwin) || canImport(Glibc)
    private var activeSession: UDPListenerSession?
#endif

    public init(
        defaultPort: Int = TelemetryService.defaultUDPPort,
        staleTimeout: TimeInterval = 15,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.udpPort = Self.isValidPort(defaultPort) ? defaultPort : Self.defaultUDPPort
        self.staleTimeout = max(1, staleTimeout)
        self.now = now
    }

    deinit {
        stopListenerSync()
    }

    public func statePayload() -> [String: Any] {
        lock.lock()
        let state = captureStateLocked()
        lock.unlock()
        return buildStatePayload(from: state, error: nil)
    }

    public func configure(
        enabled: Bool? = nil,
        port: Int? = nil,
        clearTrail: Bool = false
    ) -> [String: Any] {
        configLock.lock()
        defer { configLock.unlock() }

        if let port, !Self.isValidPort(port) {
            lock.lock()
            let state = captureStateLocked()
            lock.unlock()
            return buildStatePayload(
                from: state,
                error: "UDP port must be between \(Self.minimumUDPPort) and \(Self.maximumUDPPort)."
            )
        }

        var sessionToStop: AnyObject?
        var targetEnabled: Bool
        var targetPort: Int

        lock.lock()
        if clearTrail {
            snapshot.trail.removeAll(keepingCapacity: false)
        }
        let currentlyListening = listening
        let currentPort = udpPort
        targetPort = port ?? currentPort
        targetEnabled = enabled ?? currentlyListening

        let needsRestart = currentlyListening && (!targetEnabled || targetPort != currentPort)
        if needsRestart {
            listening = false
#if canImport(Darwin) || canImport(Glibc)
            sessionToStop = activeSession
            activeSession = nil
#endif
        }
        udpPort = targetPort
        lock.unlock()

#if canImport(Darwin) || canImport(Glibc)
        if let session = sessionToStop as? UDPListenerSession {
            session.stopAndWait()
        }
#else
        _ = sessionToStop
#endif

        var configError: String?
        if targetEnabled {
            lock.lock()
            let alreadyRunning = listening && udpPort == targetPort
            lock.unlock()

            if !alreadyRunning {
#if canImport(Darwin) || canImport(Glibc)
                switch Self.openLoopbackUDPSocket(port: UInt16(targetPort)) {
                case let .success(fd):
                    let session = UDPListenerSession(socketFD: fd) { [weak self] packet in
                        self?.ingestUDPPacket(packet)
                    }
                    lock.lock()
                    activeSession = session
                    udpPort = targetPort
                    listening = true
                    lock.unlock()
                    session.start()
                case let .failure(message):
                    lock.lock()
                    listening = false
                    lock.unlock()
                    configError = message
                }
#else
                lock.lock()
                listening = false
                lock.unlock()
                configError = "Loopback UDP listener is unavailable on this platform; use POST /api/telemetry/update instead."
#endif
            }
        }

        lock.lock()
        let state = captureStateLocked()
        lock.unlock()
        return buildStatePayload(from: state, error: configError)
    }

    public func updateFromBridge(_ payload: [String: Any]) -> [String: Any] {
        guard let lat = Self.extractDouble(payload, keys: ["lat", "latitude"]),
              let lon = Self.extractDouble(payload, keys: ["lon", "lng", "longitude"]),
              Self.isValidCoordinate(lat: lat, lon: lon) else {
            return ["error": "Invalid telemetry coordinates (lat must be -90..90, lon must be -180..180)."]
        }

        let altitudeFt = Self.extractDouble(payload, keys: ["altitude_ft", "altitude", "alt_ft"])
            .flatMap { (-2_000...150_000).contains($0) ? $0 : nil }
        let headingDeg = Self.extractDouble(payload, keys: ["heading_deg", "heading", "hdg", "track_deg"])
            .map(Self.normalizedHeading)
        let groundSpeedKt = Self.extractDouble(payload, keys: ["ground_speed_kt", "ground_speed", "gs_kt", "speed_kt"])
            .flatMap { (0...3_000).contains($0) ? $0 : nil }
        let verticalSpeedFpm = Self.extractDouble(payload, keys: ["vertical_speed_fpm", "vertical_speed", "vs_fpm", "vsi"])
            .flatMap { (-30_000...30_000).contains($0) ? $0 : nil }

        let update = ParsedUpdate(
            lat: lat,
            lon: lon,
            altitudeFt: altitudeFt,
            headingDeg: headingDeg,
            groundSpeedKt: groundSpeedKt,
            verticalSpeedFpm: verticalSpeedFpm
        )
        applyUpdate(update, source: "bridge", replaceMissingFields: true)
        return statePayload()
    }

    public func ingestUDPPacket(_ data: Data) {
        guard !data.isEmpty, data.count <= Self.maxUDPPacketBytes else { return }
        if let update = Self.parseXPlaneDATAPacket(data), update.hasAnyValue {
            applyUpdate(update, source: "udp", replaceMissingFields: false)
            return
        }
        if let update = Self.parseJSONPacket(data), update.hasAnyValue {
            applyUpdate(update, source: "udp", replaceMissingFields: true)
        }
    }

    private func stopListenerSync() {
        configLock.lock()
        defer { configLock.unlock() }
#if canImport(Darwin) || canImport(Glibc)
        lock.lock()
        let session = activeSession
        activeSession = nil
        listening = false
        lock.unlock()
        session?.stopAndWait()
#else
        lock.lock()
        listening = false
        lock.unlock()
#endif
    }

    private func applyUpdate(
        _ update: ParsedUpdate,
        source: String,
        replaceMissingFields: Bool
    ) {
        let timestamp = now()
        lock.lock()
        let previousSessionExpired: Bool
        if let previousUpdatedAt = snapshot.updatedAt {
            previousSessionExpired = timestamp.timeIntervalSince(previousUpdatedAt) > staleTimeout
        } else {
            previousSessionExpired = false
        }
        snapshot.source = source
        let hasFreshPosition: Bool
        if let lat = update.lat, let lon = update.lon, Self.isValidCoordinate(lat: lat, lon: lon) {
            snapshot.lat = lat
            snapshot.lon = lon
            snapshot.positionUpdatedAt = timestamp
            hasFreshPosition = true
        } else {
            hasFreshPosition = false
        }
        if replaceMissingFields {
            snapshot.altitudeFt = update.altitudeFt
            snapshot.headingDeg = update.headingDeg.map(Self.normalizedHeading)
            snapshot.groundSpeedKt = update.groundSpeedKt
            snapshot.verticalSpeedFpm = update.verticalSpeedFpm
        } else {
            if previousSessionExpired && hasFreshPosition {
                snapshot.altitudeFt = nil
                snapshot.headingDeg = nil
                snapshot.groundSpeedKt = nil
                snapshot.verticalSpeedFpm = nil
            }
            if let altitudeFt = update.altitudeFt {
                snapshot.altitudeFt = altitudeFt
            }
            if let headingDeg = update.headingDeg {
                snapshot.headingDeg = Self.normalizedHeading(headingDeg)
            }
            if let groundSpeedKt = update.groundSpeedKt {
                snapshot.groundSpeedKt = groundSpeedKt
            }
            if let verticalSpeedFpm = update.verticalSpeedFpm {
                snapshot.verticalSpeedFpm = verticalSpeedFpm
            }
        }
        snapshot.updatedAt = timestamp
        if hasFreshPosition, let lat = snapshot.lat, let lon = snapshot.lon {
            appendTrailPointLocked(lat: lat, lon: lon, altitudeFt: snapshot.altitudeFt ?? 0)
        }
        lock.unlock()
    }

    private func appendTrailPointLocked(lat: Double, lon: Double, altitudeFt: Double) {
        let roundedLat = (lat * 1_000_000).rounded() / 1_000_000
        let roundedLon = (lon * 1_000_000).rounded() / 1_000_000
        let roundedAlt = altitudeFt.rounded()
        if let last = snapshot.trail.last, last.count >= 3 {
            let distanceNM = Self.greatCircleNM(lat1: last[0], lon1: last[1], lat2: roundedLat, lon2: roundedLon)
            let altDelta = abs(roundedAlt - last[2])
            if distanceNM < Self.minimumTrailSpacingNM && altDelta < Self.minimumTrailAltitudeDeltaFt {
                return
            }
        }
        snapshot.trail.append([roundedLat, roundedLon, roundedAlt])
        if snapshot.trail.count > Self.maxTrailPoints {
            snapshot.trail.removeFirst(snapshot.trail.count - Self.maxTrailPoints)
        }
    }

    private struct CapturedState {
        let snapshot: Snapshot
        let listening: Bool
        let udpPort: Int
    }

    private func captureStateLocked() -> CapturedState {
        CapturedState(snapshot: snapshot, listening: listening, udpPort: udpPort)
    }

    private func formatISO8601(_ date: Date) -> String {
        formatterLock.lock()
        defer { formatterLock.unlock() }
        return iso8601Formatter.string(from: date)
    }

    private func buildStatePayload(from state: CapturedState, error: String?) -> [String: Any] {
        let currentDate = now()
        let snapshot = state.snapshot
        let hasPosition = snapshot.lat != nil && snapshot.lon != nil && snapshot.positionUpdatedAt != nil
        let positionAgeSeconds: Double?
        let positionFresh: Bool
        if hasPosition, let positionUpdatedAt = snapshot.positionUpdatedAt {
            let rawAge = currentDate.timeIntervalSince(positionUpdatedAt)
            positionAgeSeconds = (max(0.0, rawAge) * 1000).rounded() / 1000
            positionFresh = rawAge <= staleTimeout
        } else {
            positionAgeSeconds = nil
            positionFresh = false
        }
        let stale = hasPosition && !positionFresh
        let connected = hasPosition && positionFresh
        let active = connected
        let updatedAtString: Any = snapshot.updatedAt.map { formatISO8601($0) } ?? NSNull()
        let positionUpdatedAtString: Any = snapshot.positionUpdatedAt.map { formatISO8601($0) } ?? NSNull()
        let positionAgeValue: Any = positionAgeSeconds ?? NSNull()

        var payload: [String: Any] = [
            "active": active,
            "connected": connected,
            "stale": stale,
            "positionFresh": positionFresh,
            "position_fresh": positionFresh,
            "source": snapshot.source,
            "listening": state.listening,
            "udp_port": state.udpPort,
            "lat": snapshot.lat ?? NSNull(),
            "lon": snapshot.lon ?? NSNull(),
            "altitude_ft": snapshot.altitudeFt ?? NSNull(),
            "heading_deg": snapshot.headingDeg ?? NSNull(),
            "ground_speed_kt": snapshot.groundSpeedKt ?? NSNull(),
            "vertical_speed_fpm": snapshot.verticalSpeedFpm ?? NSNull(),
            "updated_at": updatedAtString,
            "positionUpdatedAt": positionUpdatedAtString,
            "position_updated_at": positionUpdatedAtString,
            "positionAgeSeconds": positionAgeValue,
            "position_age_seconds": positionAgeValue,
            "trail": snapshot.trail
        ]
        if let error {
            payload["error"] = error
        }
        return payload
    }

    private static func parseXPlaneDATAPacket(_ data: Data) -> ParsedUpdate? {
        guard data.count >= 41 else { return nil }
        return data.withUnsafeBytes { rawBuffer -> ParsedUpdate? in
            let bytes = rawBuffer.bindMemory(to: UInt8.self)
            guard bytes[0] == 0x44, // 'D'
                  bytes[1] == 0x41, // 'A'
                  bytes[2] == 0x54, // 'T'
                  bytes[3] == 0x41 else { // 'A'
                return nil
            }
            var update = ParsedUpdate()
            var offset = 5
            while offset + 36 <= bytes.count {
                let rawIndex = rawBuffer.loadUnaligned(fromByteOffset: offset, as: UInt32.self)
                let groupIndex = Int32(bitPattern: UInt32(littleEndian: rawIndex))
                var values = [Float](repeating: -999, count: 8)
                for slot in 0..<8 {
                    let bits = rawBuffer.loadUnaligned(fromByteOffset: offset + 4 + (slot * 4), as: UInt32.self)
                    values[slot] = Float(bitPattern: UInt32(littleEndian: bits))
                }
                switch groupIndex {
                case 3: // Speeds: 0=kias, 1=keas, 2=ktas, 3=ktgs
                    let candidate = [values[3], values[2], values[0]].first {
                        isValidXPlaneFloat($0) && $0 >= 0 && $0 <= 3_000
                    }
                    if let gs = candidate {
                        update.groundSpeedKt = round1(Double(gs))
                    }
                case 4: // Mach, VVI, G-load: 2=vvi fpm
                    if isValidXPlaneFloat(values[2]), (-30_000...30_000).contains(Double(values[2])) {
                        update.verticalSpeedFpm = Double(values[2]).rounded()
                    }
                case 17: // Pitch, roll, headings: 2=true heading, 3=mag heading
                    let candidate = [values[2], values[3]].first { isValidXPlaneFloat($0) }
                    if let hdg = candidate {
                        update.headingDeg = round1(normalizedHeading(Double(hdg)))
                    }
                case 20: // Lat, lon, altitude: 0=lat, 1=lon, 2=alt ftmsl, 3=alt ftagl
                    if isValidXPlaneFloat(values[0]), isValidXPlaneFloat(values[1]) {
                        let lat = Double(values[0])
                        let lon = Double(values[1])
                        if isValidCoordinate(lat: lat, lon: lon) {
                            update.lat = lat
                            update.lon = lon
                        }
                    }
                    let altCandidate = [values[2], values[3]].first {
                        isValidXPlaneFloat($0) && (-2_000...150_000).contains(Double($0))
                    }
                    if let alt = altCandidate {
                        update.altitudeFt = Double(alt).rounded()
                    }
                default:
                    break
                }
                offset += 36
            }
            return update.hasAnyValue ? update : nil
        }
    }

    private static func parseJSONPacket(_ data: Data) -> ParsedUpdate? {
        guard let firstNonWhitespace = data.first(where: { $0 != 0x20 && $0 != 0x09 && $0 != 0x0a && $0 != 0x0d }),
              firstNonWhitespace == 0x7b else { // '{'
            return nil
        }
        guard let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return nil
        }
        guard let lat = extractDouble(object, keys: ["lat", "latitude"]),
              let lon = extractDouble(object, keys: ["lon", "lng", "longitude"]),
              isValidCoordinate(lat: lat, lon: lon) else {
            return nil
        }
        let altitudeFt = extractDouble(object, keys: ["altitude_ft", "altitude", "alt_ft"])
            .flatMap { (-2_000...150_000).contains($0) ? $0 : nil }
        let headingDeg = extractDouble(object, keys: ["heading_deg", "heading", "hdg", "track_deg"])
            .map(normalizedHeading)
        let groundSpeedKt = extractDouble(object, keys: ["ground_speed_kt", "ground_speed", "gs_kt", "speed_kt"])
            .flatMap { (0...3_000).contains($0) ? $0 : nil }
        let verticalSpeedFpm = extractDouble(object, keys: ["vertical_speed_fpm", "vertical_speed", "vs_fpm", "vsi"])
            .flatMap { (-30_000...30_000).contains($0) ? $0 : nil }

        return ParsedUpdate(
            lat: lat,
            lon: lon,
            altitudeFt: altitudeFt,
            headingDeg: headingDeg,
            groundSpeedKt: groundSpeedKt,
            verticalSpeedFpm: verticalSpeedFpm
        )
    }

    private static func isValidXPlaneFloat(_ value: Float) -> Bool {
        value.isFinite && abs(value - (-999.0)) > 0.5
    }

    private static func isValidPort(_ port: Int) -> Bool {
        (minimumUDPPort...maximumUDPPort).contains(port)
    }

    private static func isValidCoordinate(lat: Double, lon: Double) -> Bool {
        lat.isFinite && lon.isFinite && (-90.0...90.0).contains(lat) && (-180.0...180.0).contains(lon)
    }

    private static func normalizedHeading(_ value: Double) -> Double {
        let remainder = value.truncatingRemainder(dividingBy: 360.0)
        return remainder < 0 ? remainder + 360.0 : remainder
    }

    private static func round1(_ value: Double) -> Double {
        (value * 10).rounded() / 10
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

    private static func extractDouble(_ dictionary: [String: Any], keys: [String]) -> Double? {
        for key in keys {
            guard let raw = dictionary[key], !(raw is NSNull), !isJSONBoolean(raw) else { continue }
            if let value = navDouble(raw), value.isFinite {
                return value
            }
        }
        return nil
    }

    private static func greatCircleNM(lat1: Double, lon1: Double, lat2: Double, lon2: Double) -> Double {
        let rad = Double.pi / 180.0
        let dLat = (lat2 - lat1) * rad
        let dLon = (lon2 - lon1) * rad
        let a = sin(dLat / 2) * sin(dLat / 2)
            + cos(lat1 * rad) * cos(lat2 * rad) * sin(dLon / 2) * sin(dLon / 2)
        let c = 2 * atan2(sqrt(min(1, max(0, a))), sqrt(max(0, 1 - a)))
        return 3440.065 * c
    }

#if canImport(Darwin) || canImport(Glibc)
    private enum SocketBindResult {
        case success(Int32)
        case failure(String)
    }

    private static func openLoopbackUDPSocket(port: UInt16) -> SocketBindResult {
#if canImport(Darwin)
        let fd = Darwin.socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
#else
        let fd = Glibc.socket(AF_INET, Int32(SOCK_DGRAM.rawValue), Int32(IPPROTO_UDP))
#endif
        guard fd >= 0 else {
            return .failure("Failed to create UDP socket: \(lastPOSIXError())")
        }

        var reuseAddr: Int32 = 1
        _ = withUnsafePointer(to: &reuseAddr) { ptr in
            setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, ptr, socklen_t(MemoryLayout<Int32>.size))
        }

        let currentFlags = fcntl(fd, F_GETFL, 0)
        if currentFlags >= 0 {
            _ = fcntl(fd, F_SETFL, currentFlags | O_NONBLOCK)
        }

        var address = sockaddr_in()
#if canImport(Darwin)
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
#endif
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        // Strictly bind to IPv4 loopback 127.0.0.1 only (never 0.0.0.0).
        address.sin_addr = in_addr(s_addr: UInt32(0x7f00_0001).bigEndian)

        let bindStatus = withUnsafePointer(to: &address) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                bind(fd, sockPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bindStatus == 0 else {
            let reason = lastPOSIXError()
            closeSocket(fd)
            return .failure("Failed to bind 127.0.0.1:\(port): \(reason)")
        }
        return .success(fd)
    }

    private static func pollSocket(_ pfd: inout pollfd, timeoutMs: Int32) -> Int32 {
#if canImport(Darwin)
        return Darwin.poll(&pfd, 1, timeoutMs)
#else
        return Glibc.poll(&pfd, 1, timeoutMs)
#endif
    }

    private static func receiveDatagram(_ fd: Int32, buffer: UnsafeMutableRawPointer, capacity: Int) -> Int {
#if canImport(Darwin)
        return Darwin.recv(fd, buffer, capacity, 0)
#else
        return Glibc.recv(fd, buffer, capacity, 0)
#endif
    }

    private static func closeSocket(_ fd: Int32) {
#if canImport(Darwin)
        _ = Darwin.close(fd)
#else
        _ = Glibc.close(fd)
#endif
    }

    private static func lastPOSIXError() -> String {
        let code = errno
        if let cString = strerror(code) {
            return String(cString: cString)
        }
        return "errno \(code)"
    }
#endif
}
