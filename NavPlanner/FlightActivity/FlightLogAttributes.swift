#if os(iOS) && !targetEnvironment(macCatalyst)
import ActivityKit
import Foundation

struct FlightLogAttributes: ActivityAttributes, Sendable {
    static let freshness: TimeInterval = 30

    // Only the opaque local record key goes into the link, never a flight number or route.
    let logID: String
    let expiresAt: Date

    var url: URL? {
        URL(string: "simnav://flight-log")?.appending(component: logID, directoryHint: .notDirectory)
    }

    struct Readings: Codable, Hashable, Sendable {
        let altitudeFeet: Int?
        let groundSpeedKnots: Int?
        var trueTrack: Int?
        var distanceNM: Int?
        var distanceM: Double?
        var altitudeM: Double?
        var speedMps: Double?
    }

    struct ContentState: Codable, Hashable, Sendable {
        let timerStart: Date
        let updatedAt: Date
        let paused: Bool
        let fix: Date?
        var readings: Readings?
        var metric: Bool?
        var language: String?
    }

    enum Phase: Sendable {
        case waiting, recording, paused, stale
    }

    func phase(for state: ContentState, at date: Date) -> Phase {
        guard date >= state.updatedAt, date < staleDate(for: state) else { return .stale }
        if state.paused { return .paused }
        return state.fix == nil ? .waiting : .recording
    }

    func staleDate(for state: ContentState) -> Date {
        // A delayed batch must not buy an old measurement another freshness interval.
        guard !state.paused else { return expiresAt }
        return min(expiresAt, (state.fix ?? state.updatedAt).addingTimeInterval(Self.freshness))
    }
}
#endif
