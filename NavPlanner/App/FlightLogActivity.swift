#if os(iOS) && !targetEnvironment(macCatalyst)
import ActivityKit
import Foundation

@MainActor
final class FlightLogActivity {
    private typealias LiveActivity = Activity<FlightLogAttributes>
    private typealias State = FlightLogAttributes.ContentState

    private static let lastShownKey = "NavPlannerFlightLogLastShownLogID"
    private let authorization = ActivityAuthorizationInfo()
    private var lastAttemptID: String?
    private var retryAfter = ContinuousClock.now
    private var attributes: FlightLogAttributes?
    var hasSession: Bool { attributes != nil }
    private var activityID: String?
    private var observation: Task<Void, Never>?

    private var retiring: [String]
    private var writing = false
    private var pending: State?
    private var lastSent: State?
    private var nextRefresh = ContinuousClock.now
    private var delayedRefresh: Task<Void, Never>?

    init() {
        // The native recorder doesn't resume on process launch. Retire only the
        // instances we inherited, not one requested while cleanup is suspended.
        retiring = LiveActivity.activities.map(\.id)
        lastAttemptID = UserDefaults.standard.string(forKey: Self.lastShownKey)
        scheduleWrite()
    }

    deinit {
        delayedRefresh?.cancel()
        observation?.cancel()
        if let activityID {
            Task { await Self.dismiss(activityID) }
        }
    }

    func update(
        id: String,
        elapsed: Double,
        paused: Bool,
        fix: Date?,
        observation: FlightLogObservation?,
        altitudeM: Double?,
        speedMps: Double?,
        course: Double?,
        distanceM: Double,
        showDetails: Bool,
        metric: Bool = false,
        enabled: Bool,
        restart: Bool = false
    ) {
        guard enabled, !id.isEmpty, id.utf8.count <= 128 else {
            end()
            return
        }

        // Absence is not an invitation to re-create a swiped or expired card.
        if !restart, attributes == nil, lastAttemptID == id || ContinuousClock.now < retryAfter { return }
        let now = Date()
        if restart || attributes?.logID != id {
            end()
            guard authorization.areActivitiesEnabled else { return }
            // Bound even a paused or continuously refreshed card before the system's
            // eight-hour cutoff. A manual restart has its own clock, not the flight's.
            attributes = FlightLogAttributes(logID: id, expiresAt: now.addingTimeInterval(8 * 3600 - 60))
        }
        guard let attributes, now < attributes.expiresAt else {
            end()
            return
        }

        var state = State(
            now: now, elapsed: elapsed, paused: paused, fix: fix,
            altitudeM: altitudeM, speedMps: speedMps, course: course,
            distanceM: distanceM, showDetails: showDetails, metric: metric
        )
        if !paused, let observation {
            let sample = Date(timeIntervalSince1970: observation.time)
            if (-FlightLogPoint.futureTolerance...15).contains(now.timeIntervalSince(sample)) {
                state.accuracy = .init(
                    sample: min(sample, now), horizontalM: observation.horizontalM, verticalM: observation.verticalM,
                    latitude: observation.lat, longitude: observation.lon,
                    mslM: observation.altitudeM, haeM: observation.ellipsoidM
                )
            }
        }
        if let latest = pending ?? lastSent, let lastFix = latest.fix,
           let sample = state.fix, sample < lastFix, lastFix <= now {
            // Keep the newer fix, but respect privacy changes immediately.
            state.fix = lastFix
            state.readings = showDetails ? latest.readings : nil
        }
        pending = state
        if let lastSent, ContinuousClock.now < nextRefresh,
           attributes.phase(for: lastSent, at: now) == attributes.phase(for: state, at: now),
           (lastSent.readings == nil) == (state.readings == nil),
           lastSent.accuracy?.hasCoordinates == state.accuracy?.hasCoordinates,
           lastSent.accuracy?.hasAltitude == state.accuracy?.hasAltitude,
           lastSent.language == state.language, (lastSent.metric ?? false) == (state.metric ?? false) {
            scheduleRefresh()
            return
        }
        delayedRefresh?.cancel()
        delayedRefresh = nil
        scheduleWrite()
    }

    func end() {
        guard attributes != nil else { return }
        observation?.cancel()
        observation = nil
        delayedRefresh?.cancel()
        delayedRefresh = nil
        pending = nil
        lastSent = nil
        attributes = nil
        if let activityID {
            self.activityID = nil
            retiring.append(activityID)
            scheduleWrite()
        }
    }

    private func scheduleRefresh() {
        // One trailing delivery for the newest sample, never a repeating timer.
        guard delayedRefresh == nil else { return }
        delayedRefresh = Task { [weak self, nextRefresh] in
            try? await Task.sleep(until: nextRefresh, clock: .continuous)
            guard !Task.isCancelled else { return }
            self?.delayedRefresh = nil
            self?.scheduleWrite()
        }
    }

    private func scheduleWrite() {
        guard !writing, !retiring.isEmpty || pending != nil else { return }
        writing = true
        Task { await drainWrites() }
    }

    private nonisolated static func activity(withID id: String) -> LiveActivity? {
        LiveActivity.activities.first { $0.id == id }
    }

    private nonisolated static func dismiss(_ id: String) async {
        await activity(withID: id)?.end(nil, dismissalPolicy: .immediate)
    }

    private func drainWrites() async {
        defer { writing = false }
        // Re-read the desired state after every await. No update can overtake
        // an end, and no completion writes back into a replacement activity.
        while true {
            if let oldID = retiring.popLast() {
                await Self.dismiss(oldID)
                continue
            }
            guard let attributes, var state = pending, delayedRefresh == nil else { return }
            pending = nil
            let now = Date()
            guard now < attributes.expiresAt, authorization.areActivitiesEnabled else {
                end()
                continue
            }
            let staleDate = attributes.staleDate(for: state)
            if staleDate <= now {
                state.readings = nil
                state.accuracy = nil
            }
            let content = ActivityContent(state: state, staleDate: staleDate)
            lastSent = state
            nextRefresh = ContinuousClock.now.advanced(by: .seconds(15))
            if let activityID {
                guard let activity = Self.activity(withID: activityID),
                      activity.activityState == .active || activity.activityState == .stale else {
                    self.activityID = nil
                    end()
                    continue
                }
                await activity.update(content)
            } else {
                // A denied request or missing extension must not affect recording,
                // or cause a fresh request on each location callback.
                guard let started = try? LiveActivity.request(attributes: attributes, content: content, pushType: nil) else {
                    retryAfter = ContinuousClock.now.advanced(by: .seconds(60))
                    end()
                    continue
                }
                lastAttemptID = attributes.logID
                activityID = started.id
                UserDefaults.standard.set(attributes.logID, forKey: Self.lastShownKey)
                observe(started)
            }
        }
    }

    private func observe(_ started: LiveActivity) {
        observation = Task { [weak self] in
            for await state in started.activityStateUpdates {
                guard !Task.isCancelled, self?.activityID == started.id else { return }
                if state == .dismissed || state == .ended {
                    self?.activityID = nil
                    self?.end()
                    return
                }
            }
        }
    }
}

private extension FlightLogAttributes.ContentState {
    init(
        now: Date, elapsed: Double, paused: Bool, fix: Date?,
        altitudeM: Double?, speedMps: Double?, course: Double?, distanceM: Double, showDetails: Bool, metric: Bool = false
    ) {
        let duration = elapsed.isFinite ? max(0, elapsed) : 0
        timerStart = max(.distantPast, now.addingTimeInterval(-duration))
        updatedAt = now
        self.paused = paused
        self.metric = metric
        language = UserDefaults.standard.string(forKey: "SimNavLanguage")
        guard !paused, let fix, fix.timeIntervalSinceReferenceDate.isFinite,
              fix.timeIntervalSince(now) <= FlightLogPoint.futureTolerance else {
            self.fix = nil
            return
        }
        self.fix = min(fix, now)
        guard showDetails, now.timeIntervalSince(fix) < FlightLogAttributes.freshness else { return }
        readings = FlightLogAttributes.Readings(
            altitudeFeet: altitudeM.flatMap { Int(exactly: ($0 / 0.3048).rounded()) },
            groundSpeedKnots: speedMps.flatMap { speed in
                guard speed >= 0 else { return nil }
                return Int(exactly: (speed * 3600 / 1852).rounded())
            },
            trueTrack: course.flatMap { (0..<360).contains($0) ? Int($0.rounded()) % 360 : nil },
            distanceNM: Int(exactly: (distanceM / 1852).rounded()),
            distanceM: distanceM.isFinite ? distanceM : nil, altitudeM: altitudeM, speedMps: speedMps
        )
    }
}
#endif
