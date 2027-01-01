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

    private enum Feed: Equatable {
        case bridge(String?)
        case udpJSON(UInt16?, String?)
        case xPlane(UInt16?, UInt8)

        var source: String {
            if case .bridge = self { return "bridge" }
            return "udp"
        }
    }

    private struct Timestamp {
        let date: Date
        let instant: ContinuousClock.Instant

        func age(at now: ContinuousClock.Instant) -> TimeInterval {
            let elapsed = instant.duration(to: now).components
            return Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
        }
    }

    private struct Metric {
        let value: Double
        let expires: ContinuousClock.Instant

        func fresh(at instant: ContinuousClock.Instant) -> Double? {
            instant <= expires ? value : nil
        }
    }

    private struct Snapshot {
        var feed: Feed?
        var sessionID = UUID()
        var lat: Double?
        var lon: Double?
        var altitudeFt: Metric?
        var headingDeg: Metric?
        var groundSpeedKt: Metric?
        var verticalSpeedFpm: Metric?
        var updatedAt: Timestamp?
        var positionUpdatedAt: Timestamp?
        var trail: [[Double]] = []
    }

    private struct ParsedUpdate {
        var lat: Double?
        var lon: Double?
        var altitudeFt: Double?
        var headingDeg: Double?
        var groundSpeedKt: Double?
        var verticalSpeedFpm: Double?

        // Missing DATA groups do not invalidate other groups. A group that
        // was supplied with an unavailable value explicitly clears that metric.
        var groups: Set<Int32> = []
        var sessionID: String?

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
        private let onPacket: @Sendable (Data, UInt16) -> Void

        init(socketFD: Int32, onPacket: @escaping @Sendable (Data, UInt16) -> Void) {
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
                    var sender = sockaddr_in()
                    let receivedCount: Int = buffer.withUnsafeMutableBytes { rawBuffer in
                        guard let baseAddress = rawBuffer.baseAddress else { return -1 }
                        return TelemetryService.receiveDatagram(socketFD, buffer: baseAddress,
                                                                capacity: rawBuffer.count, sender: &sender)
                    }
                    if receivedCount > 0 {
                        onPacket(Data(buffer[0..<receivedCount]), sender.sin_port)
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
    private let monotonicNow: @Sendable () -> ContinuousClock.Instant
    private var snapshot = Snapshot()
    private var listenerID: UUID?
    private var udpPort: Int
    private var listening = false
#if canImport(Darwin) || canImport(Glibc)
    private var activeSession: UDPListenerSession?
#endif

    public init(
        defaultPort: Int = TelemetryService.defaultUDPPort,
        staleTimeout: TimeInterval = 15,
        monotonicNow: @escaping @Sendable () -> ContinuousClock.Instant = { .now },
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.udpPort = Self.isValidPort(defaultPort) ? defaultPort : Self.defaultUDPPort
        self.staleTimeout = staleTimeout.isFinite ? max(1, staleTimeout) : 15
        self.now = now
        self.monotonicNow = monotonicNow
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
        if snapshot.feed?.source == "udp" && (enabled == false || targetPort != currentPort) {
            snapshot = Snapshot()
        }
        if needsRestart {
            listening = false
            listenerID = nil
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
                    let id = UUID()
                    let session = UDPListenerSession(socketFD: fd) { [weak self] packet, sender in
                        self?.ingestUDPPacket(packet, sender: sender, listener: id)
                    }
                    lock.lock()
                    listenerID = id
                    if snapshot.feed?.source == "udp" { snapshot = Snapshot() }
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
        guard let update = Self.parseJSONUpdate(payload) else {
            return ["error": "Invalid telemetry coordinates (lat must be -90..90, lon must be -180..180)."]
        }
        lock.lock()
        applyUpdateLocked(update, feed: .bridge(update.sessionID))
        let state = captureStateLocked()
        lock.unlock()
        return buildStatePayload(from: state, error: nil)
    }

    public func ingestUDPPacket(_ data: Data) {
        ingestUDPPacket(data, sender: nil, listener: nil)
    }

    private func ingestUDPPacket(_ data: Data, sender: UInt16?, listener: UUID?) {
        guard !data.isEmpty, data.count <= Self.maxUDPPacketBytes else { return }
        let update: ParsedUpdate
        let feed: Feed
        if let parsed = Self.parseXPlaneDATAPacket(data) {
            update = parsed
            feed = .xPlane(sender, data[data.startIndex + 4])
        } else if let parsed = Self.parseJSONPacket(data) {
            update = parsed
            feed = .udpJSON(sender, parsed.sessionID)
        } else {
            return
        }
        lock.lock()
        defer { lock.unlock() }
        // A stopped listener can still finish parsing an in-flight datagram.
        if let listener, listenerID != listener { return }
        applyUpdateLocked(update, feed: feed)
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

    private func applyUpdateLocked(_ update: ParsedUpdate, feed: Feed) {
        let timestamp = Timestamp(date: now(), instant: monotonicNow())
        let expired = (snapshot.updatedAt?.age(at: timestamp.instant) ?? 0) > staleTimeout
        if snapshot.feed != feed || expired {
            guard update.hasAnyValue else { return }
            snapshot = Snapshot(feed: feed)
        }
        let expiry = timestamp.instant.advanced(by: .seconds(staleTimeout))
        func sample(_ value: Double?) -> Metric? {
            value.map { Metric(value: $0, expires: expiry) }
        }
        let completeFrame = update.groups.isEmpty
        if completeFrame || update.groups.contains(20) { snapshot.altitudeFt = sample(update.altitudeFt) }
        if completeFrame || update.groups.contains(17) { snapshot.headingDeg = sample(update.headingDeg) }
        if completeFrame || update.groups.contains(3) { snapshot.groundSpeedKt = sample(update.groundSpeedKt) }
        if completeFrame || update.groups.contains(4) { snapshot.verticalSpeedFpm = sample(update.verticalSpeedFpm) }
        guard update.hasAnyValue else { return }
        snapshot.updatedAt = timestamp
        guard let lat = update.lat, let lon = update.lon else { return }
        if let previous = snapshot.positionUpdatedAt, previous.age(at: timestamp.instant) > staleTimeout {
            // Heading packets may still be flowing during a position outage.
            snapshot.sessionID = UUID()
            snapshot.trail.removeAll()
        }
        snapshot.lat = lat
        snapshot.lon = lon
        snapshot.positionUpdatedAt = timestamp
        appendTrailPointLocked(lat: lat, lon: lon, altitudeFt: update.altitudeFt)
    }

    private func appendTrailPointLocked(lat: Double, lon: Double, altitudeFt: Double?) {
        let roundedLat = (lat * 1_000_000).rounded() / 1_000_000
        let roundedLon = (lon * 1_000_000).rounded() / 1_000_000
        let roundedAlt = altitudeFt?.rounded()
        if let last = snapshot.trail.last {
            let distanceNM = Self.greatCircleNM(lat1: last[0], lon1: last[1], lat2: roundedLat, lon2: roundedLon)
            let altDelta = last.count == 3 ? roundedAlt.map { abs($0 - last[2]) } : nil
            if distanceNM < Self.minimumTrailSpacingNM && (altDelta ?? 0) < Self.minimumTrailAltitudeDeltaFt {
                return
            }
        }
        var point = [roundedLat, roundedLon]
        if let roundedAlt { point.append(roundedAlt) }
        snapshot.trail.append(point)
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
        let instant = monotonicNow()
        let snapshot = state.snapshot
        let hasPosition = snapshot.lat != nil && snapshot.lon != nil && snapshot.positionUpdatedAt != nil
        let positionAgeSeconds: Double?
        let positionFresh: Bool
        if hasPosition, let positionUpdatedAt = snapshot.positionUpdatedAt {
            let rawAge = positionUpdatedAt.age(at: instant)
            positionAgeSeconds = (max(0.0, rawAge) * 1000).rounded() / 1000
            positionFresh = rawAge <= staleTimeout
        } else {
            positionAgeSeconds = nil
            positionFresh = false
        }
        let stale = hasPosition && !positionFresh
        let connected = hasPosition && positionFresh
        let active = connected
        let updatedAtString: Any = snapshot.updatedAt.map { formatISO8601($0.date) } ?? NSNull()
        let positionUpdatedAtString: Any = snapshot.positionUpdatedAt.map { formatISO8601($0.date) } ?? NSNull()
        let positionAgeValue: Any = positionAgeSeconds ?? NSNull()

        var payload: [String: Any] = [
            "active": active,
            "connected": connected,
            "stale": stale,
            "positionFresh": positionFresh,
            "position_fresh": positionFresh,
            "source": snapshot.feed?.source ?? "none",
            "session_id": snapshot.sessionID.uuidString,
            "listening": state.listening,
            "udp_port": state.udpPort,
            "lat": snapshot.lat ?? NSNull(),
            "lon": snapshot.lon ?? NSNull(),
            "altitude_ft": snapshot.altitudeFt?.fresh(at: instant) ?? NSNull(),
            "heading_deg": snapshot.headingDeg?.fresh(at: instant) ?? NSNull(),
            "ground_speed_kt": snapshot.groundSpeedKt?.fresh(at: instant) ?? NSNull(),
            "vertical_speed_fpm": snapshot.verticalSpeedFpm?.fresh(at: instant) ?? NSNull(),
            "updated_at": updatedAtString,
            "positionUpdatedAt": positionUpdatedAtString,
            "position_updated_at": positionUpdatedAtString,
            "positionAgeSeconds": positionAgeValue,
            "position_age_seconds": positionAgeValue,
            "position_timeout_seconds": staleTimeout,
            "trail": snapshot.trail
        ]
        if let error {
            payload["error"] = error
        }
        return payload
    }

}

// MARK: - Simulator packet decoding

extension TelemetryService {
    private static func parseXPlaneDATAPacket(_ data: Data) -> ParsedUpdate? {
        guard data.count >= 41, (data.count - 5).isMultiple(of: 36) else { return nil }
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
                    update.groups.insert(groupIndex)
                    if isValidXPlaneFloat(values[3]), (0...3_000).contains(values[3]) {
                        update.groundSpeedKt = round1(Double(values[3]))
                    }
                case 4: // Mach, VVI, G-load: 2=vvi fpm
                    update.groups.insert(groupIndex)
                    if isValidXPlaneFloat(values[2]), (-30_000...30_000).contains(Double(values[2])) {
                        update.verticalSpeedFpm = Double(values[2]).rounded()
                    }
                case 17: // Pitch, roll, headings: 2=true heading, 3=mag heading
                    update.groups.insert(groupIndex)
                    if isValidXPlaneFloat(values[2]) {
                        update.headingDeg = normalizedHeading(round1(Double(values[2])))
                    }
                case 20: // Lat, lon, altitude: 0=lat, 1=lon, 2=alt ftmsl, 3=alt ftagl
                    update.groups.insert(groupIndex)
                    if isValidXPlaneFloat(values[0]), isValidXPlaneFloat(values[1]) {
                        let lat = Double(values[0])
                        let lon = Double(values[1])
                        if isValidCoordinate(lat: lat, lon: lon) {
                            update.lat = lat
                            update.lon = lon
                        }
                    }
                    if isValidXPlaneFloat(values[2]), (-2_000...150_000).contains(Double(values[2])) {
                        update.altitudeFt = Double(values[2]).rounded()
                    }
                default:
                    break
                }
                offset += 36
            }
            return update.groups.isEmpty ? nil : update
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
        return parseJSONUpdate(object)
    }

    private static func parseJSONUpdate(_ object: [String: Any]) -> ParsedUpdate? {
        guard let lat = extractDouble(object, keys: ["lat", "latitude"]),
              let lon = extractDouble(object, keys: ["lon", "lng", "longitude"]),
              isValidCoordinate(lat: lat, lon: lon) else {
            return nil
        }
        let altitudeFt = extractDouble(object, keys: ["altitude_ft", "altitude", "alt_ft"])
            .flatMap { (-2_000...150_000).contains($0) ? $0 : nil }
        let headingDeg = extractDouble(object, keys: ["heading_deg", "heading", "hdg"])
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
            verticalSpeedFpm: verticalSpeedFpm,
            sessionID: object["session_id"] as? String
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

}

#if canImport(Darwin) || canImport(Glibc)
extension TelemetryService {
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

    private static func receiveDatagram(
        _ fd: Int32, buffer: UnsafeMutableRawPointer, capacity: Int, sender: inout sockaddr_in
    ) -> Int {
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        return withUnsafeMutablePointer(to: &sender) { address in
            address.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                recvfrom(fd, buffer, capacity, 0, $0, &length)
            }
        }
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
}
#endif
