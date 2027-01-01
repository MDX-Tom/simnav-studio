import Foundation

/// Time with no measurements excludes only the actual paused subintervals.
/// GPX geometry can span sparse readings without implying coverage there.
struct FlightLogTiming: Codable, Sendable {
    struct Gap: Codable, Sendable {
        var start: Double
        var end: Double
        var reason: String?
    }
    var gaps: [Gap] = []
    var sparse = 0.0
    var longest: Double { gaps.lazy.map { $0.end - $0.start }.max() ?? 0 }

    init(_ record: FlightLogRecord) {
        let info = record.summary
        guard info.untimed != true, info.discontinuousTime != true else { return }
        let boundaries = record.events.filter {
            $0.kind == "pause" || $0.kind == "resume" || $0.kind == "interruption"
        }.sorted { $0.time < $1.time }
        var cursor = 0
        var paused = false
        func inspect(_ from: Double, _ to: Double, forced: Bool, waiting: Bool = false) {
            guard to > from else { return }
            var reason: String?
            var start = from
            var split = false
            while cursor < boundaries.count && boundaries[cursor].time <= to {
                let event = boundaries[cursor]
                cursor += 1
                if event.time < from {
                    if event.kind == "pause" { paused = true }
                    if event.kind == "resume" { paused = false }
                    continue
                }
                switch event.kind {
                case "pause":
                    if !paused && event.time - start > 15 {
                        gaps.append(.init(start: start, end: event.time, reason: reason))
                    }
                    paused = true
                    split = true
                case "resume":
                    if paused {
                        split = true
                        start = event.time
                        reason = nil
                    }
                    paused = false
                default: reason = event.text
                }
            }
            if !paused && to > start && (to - start > 15 || !split && (forced || reason != nil)) {
                gaps.append(.init(start: start, end: to, reason: reason ?? (waiting ? "waiting" : nil)))
            }
        }
        var previous: FlightLogPoint?
        for point in record.points {
            if let previous {
                let split = previous.segment != point.segment
                let switched = previous.source != point.source || previous.fix != point.fix
                if !split && point.time - previous.time > 15 { sparse += point.time - previous.time }
                if split || point.time - previous.time > 15 {
                    inspect(previous.time, point.time, forced: split && !switched)
                }
            } else {
                inspect(info.started, point.time, forced: false, waiting: true)
            }
            previous = point
        }
        if let end = info.ended, info.state != "recording" {
            inspect(previous?.time ?? info.started, end, forced: false, waiting: previous == nil)
        }
    }
}

/// Keep the same moving-speed statistic in both the live journal and debrief.
/// Trust a measured pair for its leg only. A measured taxi does not cap the
/// speed of later legs for which only position and time are available.
struct FlightLogMotion: Codable, Equatable, Sendable {
    static let maximumLegSeconds: TimeInterval = 300
    private var meters = 0.0
    private var seconds = 0.0
    var average: Double? { seconds > 0 ? meters / seconds : nil }

    mutating func add(_ a: FlightLogPoint, _ b: FlightLogPoint, distance: Double) {
        let dt = b.time - a.time
        guard a.segment > 0, a.segment == b.segment, dt > 0, dt <= Self.maximumLegSeconds else { return }
        let inferred = distance / dt
        guard inferred <= 450 else { return }
        let speed: Double
        if let first = a.speedMps, let last = b.speedMps,
           (0...450).contains(first), (0...450).contains(last) {
            speed = (first + last) / 2
        } else {
            speed = inferred
        }
        guard speed >= 2 else { return }
        meters += speed * dt
        seconds += dt
    }
}

/// One analyzer per active record. Raw indices are arrival order (also the
/// journal order); only the current acquisition window is replayable.
struct FlightLogAnalysis: Sendable {
    private static let gapSeconds = 15.0
    private static let maximumSpeed = 450.0  // m/s, allowing for fast cruise and tailwinds
    private static let checkpointStride = 256

    // Sorted indices avoid duplicating the raw points. Each checkpoint is
    // the filter state BEFORE the next block, including any unconfirmed fix.
    private var order: [Int] = []
    private var checkpoints: [State] = []
    private var rejectedTimes: [Double] = []
    private var state = State()

    init() {}

    mutating func append(_ batch: FlightLogBatch, to record: inout FlightLogRecord) {
        guard let breaks = batch.breaks, !breaks.isEmpty else {
            return append(batch.points, to: &record, boundary: batch.boundary,
                          rejected: batch.rejectedTimes ?? [])
        }
        var start = 0
        for end in breaks + [batch.points.count] where end > start && end <= batch.points.count {
            append(Array(batch.points[start..<end]), to: &record, boundary: start > 0 || batch.boundary)
            start = end
        }
    }

    mutating func append(_ samples: [FlightLogPoint], to record: inout FlightLogRecord, boundary: Bool = false,
                         rejected: [Double] = []) {
        if boundary || order.isEmpty {
            order.removeAll(keepingCapacity: true)
            rejectedTimes.removeAll(keepingCapacity: true)
            checkpoints.removeAll(keepingCapacity: true)
            // Opening a journal may start with a saved summary but no rebuilt
            // points. Only carry totals from an actual preceding window.
            state = State(totals: record.points.isEmpty ? Totals() : Totals(record.summary))
        }

        let processed = order.count
        // Only the timestamp of an unverified fix participates in replay.
        // Its position must never enter the journal or filtered track.
        if !rejected.isEmpty {
            let needsMerge = (rejectedTimes.last ?? -.infinity) > (rejected.first ?? .infinity)
            rejectedTimes.append(contentsOf: rejected)
            if needsMerge { rejectedTimes.sort() }
        }
        var earliest = rejected.min() ?? Double.infinity
        var needsSort = !rejected.isEmpty
        for sample in samples where sample.time.isFinite && sample.lat.isFinite && sample.lon.isFinite {
            if let last = order.last, Self.precedes(sample, record.raw[last]) {
                needsSort = true
            }
            earliest = min(earliest, sample.time)
            order.append(record.raw.count)
            record.raw.append(Self.rawSample(sample))
        }
        guard processed < order.count || !rejected.isEmpty else { return }

        var start = processed
        if needsSort {
            // Include equal timestamps so a better fix can replace a duplicate,
            // regardless of whether it arrived in the same callback.
            var lower = 0
            var upper = processed
            while lower < upper {
                let mid = lower + (upper - lower) / 2
                if record.raw[order[mid]].time < earliest {
                    lower = mid + 1
                } else {
                    upper = mid
                }
            }
            // Stable sort leaves equally accurate fixes in journal order.
            order[lower...].sort { Self.precedes(record.raw[$0], record.raw[$1]) }
            if lower < processed {
                let checkpoint = lower / Self.checkpointStride
                state = checkpoints[checkpoint]
                start = checkpoint * Self.checkpointStride
                checkpoints.removeSubrange(checkpoint...)
                record.points.removeSubrange(state.totals.count...)
                // A later fix may previously have promoted this earlier suspect.
                if let pending = state.pending {
                    pending.diagnose("jump", in: &record)
                }
            }
        }

        var rejection = 0
        if start > 0 {
            let previous = record.raw[order[start - 1]].time
            var end = rejectedTimes.count
            while rejection < end {
                let mid = rejection + (end - rejection) / 2
                if rejectedTimes[mid] < previous { rejection = mid + 1 }
                else { end = mid }
            }
        }
        for position in start..<order.count {
            if position.isMultiple(of: Self.checkpointStride) {
                checkpoints.append(state)
            }
            while rejection < rejectedTimes.count && rejectedTimes[rejection] < record.raw[order[position]].time {
                state.needsBreak = true
                state.pending = nil
                rejection += 1
            }
            state.consume(order[position], in: &record)
        }
        state.totals.write(to: &record.summary)
    }

    /// Legacy/imported logs may have explicit pauses or interruptions but
    /// no matching segment IDs. A pause belongs after the last measured fix;
    /// a resume belongs before the first new one. Repeated UTC is ambiguous.
    struct Boundaries {
        private var events: ArraySlice<FlightLogEvent> = []
        private var paused = false

        init(_ record: FlightLogRecord) {
            guard record.summary.untimed != true, record.summary.discontinuousTime != true else { return }
            events = record.events.filter {
                $0.kind == "pause" || $0.kind == "resume" || $0.kind == "interruption"
            }.sorted { $0.time < $1.time }[...]
        }

        mutating func breakBefore(_ point: FlightLogPoint) -> Bool {
            var split = paused
            while let event = events.first, event.time <= point.time {
                if event.time == point.time && event.kind == "pause" { break }
                events.removeFirst()
                if event.kind == "pause" { paused = true }
                if event.kind == "resume" { paused = false }
                split = true
            }
            return split
        }
    }

    /// Imported measurements are already selected. Don't require live sensor
    /// accuracies, sort across GPX segments or discard untimed/sparse geometry.
    static func summarize(_ record: inout FlightLogRecord) {
        var boundaries = Boundaries(record)
        var totals = Totals()
        var start = 0
        while start < record.points.count {
            let original = record.points[start].segment
            var end = start + 1
            var shortIntervals = 0
            var longIntervals = 0
            while end < record.points.count, record.points[end].segment == original {
                let dt = record.points[end].time - record.points[end - 1].time
                if dt > gapSeconds {
                    longIntervals += 1
                } else if dt > 0 {
                    shortIntervals += 1
                }
                end += 1
            }
            // A mostly sparse GPX can still have the occasional close pair.
            // Keep its explicit geometry but don't infer coverage in long gaps.
            let dense = shortIntervals >= longIntervals
            for index in start..<end {
                let previous = index > 0 ? record.points[index - 1] : nil
                var point = record.points[index]
                let gap = point.time - (previous?.time ?? point.time)
                let explicit = boundaries.breakBefore(point)
                let split = explicit || index == start || (dense && gap > gapSeconds)
                point.segment = totals.segments + (split ? 1 : 0)
                record.points[index].segment = point.segment
                totals.add(point, after: previous)
            }
            start = end
        }
        totals.write(to: &record.summary)
    }

    private static func precedes(_ a: FlightLogPoint, _ b: FlightLogPoint) -> Bool {
        if a.time != b.time { return a.time < b.time }
        let first = a.horizontalM ?? 0
        let second = b.horizontalM ?? 0
        return (first > 0 ? first : .infinity) < (second > 0 ? second : .infinity)
    }

    // Keep finite sensor values, including invalid accuracy sentinels, in the
    // journal. Non-finite optional readings cannot be encoded by JSONEncoder.
    private static func rawSample(_ sample: FlightLogPoint) -> FlightLogPoint {
        var raw = sample
        raw.segment = 0
        if raw.horizontalM?.isFinite == false {
            raw.horizontalM = nil
            raw.quality = "invalid"
        }
        if raw.verticalM?.isFinite == false { raw.verticalM = nil }
        if raw.altitudeM?.isFinite == false { raw.altitudeM = nil }
        if raw.ellipsoidM?.isFinite == false { raw.ellipsoidM = nil }
        if raw.speedAccuracy?.isFinite == false {
            raw.speedAccuracy = nil
            raw.speedMps = nil
        }
        if raw.courseAccuracy?.isFinite == false {
            raw.courseAccuracy = nil
            raw.course = nil
        }
        if raw.speedMps?.isFinite == false { raw.speedMps = nil }
        if raw.course?.isFinite == false { raw.course = nil }
        if raw.received?.isFinite == false { raw.received = nil }
        if raw.hdop?.isFinite == false { raw.hdop = nil }
        return raw
    }

    private static func rejection(_ point: FlightLogPoint) -> String? {
        if point.source == "simulated" || point.quality == "simulated" { return "simulated" }
        switch point.source {
        case "system", "accessory":
            break
        case "external":
            guard point.isVerifiedGNSSFix else { return "invalid" }
        #if DEBUG && os(iOS) && targetEnvironment(simulator)
        case "simulator":
            break
        #endif
        default:
            return "invalid"
        }
        guard (-90...90).contains(point.lat), (-180...180).contains(point.lon),
              (point.horizontalM ?? 0) >= 0 else { return "invalid" }
        if (point.horizontalM ?? 0) > 100 || point.quality == "coarse" { return "coarse" }
        // These decisions depend on neighboring samples and must be revisited
        // when replaying the journal. Sensor rejections, in contrast, persist.
        switch point.quality {
        case "good", "weak", "jump", "jump-weak", "duplicate", "duplicate-weak", "verticalJump", "verticalJump-weak":
            return nil
        default:
            return "invalid"
        }
    }

    private struct Candidate: Sendable {
        let index: Int
        let flaggedWeak: Bool
        var point: FlightLogPoint

        init(index: Int, raw: FlightLogPoint) {
            self.index = index
            point = raw
            let horizontal = raw.horizontalM ?? 0
            let vertical = raw.verticalM ?? 0
            let missingAccuracy = vertical <= 0 && (raw.verticalM != nil || raw.altitudeM != nil || raw.ellipsoidM != nil)
            let weak = horizontal == 0 || horizontal > 30 || vertical > 50 || missingAccuracy
            flaggedWeak = !weak && (raw.quality == "weak" || raw.quality.hasSuffix("-weak"))
            point.quality = weak || flaggedWeak ? "weak" : "good"
            if vertical <= 0 { point.verticalM = nil }
            if vertical <= 0 || vertical > 150 {
                point.altitudeM = nil
                point.ellipsoidM = nil
            }
            // Accuracy fields are optional. A reported negative accuracy is
            // invalid, not "unknown"; zero ground speed is a real reading.
            let usableSpeed = (0...maximumSpeed).contains(raw.speedMps ?? -1)
            let usableSpeedAccuracy = (0...20).contains(raw.speedAccuracy ?? 0)
            if !usableSpeed || !usableSpeedAccuracy {
                point.speedMps = nil
                point.speedAccuracy = nil
            }
            let speed = point.speedMps ?? 0
            let moving = speed >= 2 && speed > (point.speedAccuracy ?? 0)
            let usableCourse = (0..<360).contains(raw.course ?? -1)
            let usableCourseAccuracy = (0...45).contains(raw.courseAccuracy ?? 0)
            if !moving || !usableCourse || !usableCourseAccuracy {
                point.course = nil
                point.courseAccuracy = nil
            }
        }

        func diagnose(_ reason: String, in record: inout FlightLogRecord, segment: Int = 0) {
            record.raw[index].segment = segment
            // Preserve explicit receiver downgrades that can't be recovered
            // from the numeric accuracies alone when the journal is replayed.
            record.raw[index].quality = flaggedWeak ? reason + "-weak" : reason
        }
    }

    private struct State: Sendable {
        var totals = Totals()
        var needsBreak = true
        var lastTime: Double?
        var pending: Candidate?
        var msl = HeightFilter()
        var ellipsoid = HeightFilter()

        mutating func consume(_ index: Int, in record: inout FlightLogRecord) {
            let raw = record.raw[index]
            if let reason = rejection(raw) {
                record.raw[index].segment = 0
                record.raw[index].quality = reason
                if raw.source == "external" {
                    needsBreak = true
                    pending = nil
                }
                return
            }
            let candidate = Candidate(index: index, raw: raw)
            guard lastTime != raw.time else {
                candidate.diagnose("duplicate", in: &record)
                return
            }
            lastTime = raw.time
            let suspect = pending
            pending = nil
            guard !needsBreak, let last = record.points.last,
                  last.source == raw.source, last.fix == raw.fix else {
                accept(candidate, newSegment: true, in: &record)
                return
            }

            // Prefer a return to the established track over an isolated spike.
            // Two mutually consistent fixes in a new place recover both real
            // measurements, without drawing the implausible leg to the old one.
            if reachable(from: last, to: raw) {
                accept(candidate, newSegment: false, in: &record)
            } else if let suspect, reachable(from: suspect.point, to: raw) {
                accept(suspect, newSegment: true, in: &record)
                accept(candidate, newSegment: false, in: &record)
            } else if raw.time - last.time > gapSeconds {
                accept(candidate, newSegment: true, in: &record)
            } else {
                pending = candidate
                candidate.diagnose("jump", in: &record)
            }
        }

        private func reachable(from a: FlightLogPoint, to b: FlightLogPoint) -> Bool {
            let dt = b.time - a.time
            let uncertainty = (a.horizontalM ?? 0) + (b.horizontalM ?? 0)
            return dt > 0 && dt <= gapSeconds && distance(a, b) <= maximumSpeed * dt + uncertainty
        }

        private mutating func accept(_ candidate: Candidate, newSegment: Bool, in record: inout FlightLogRecord) {
            if newSegment {
                msl = HeightFilter()
                ellipsoid = HeightFilter()
            }
            needsBreak = false
            var point = candidate.point
            point.segment = totals.segments + (newSegment ? 1 : 0)
            let accuracy = point.verticalM ?? 0
            let validMSL = msl.check(point.altitudeM, at: point.time, accuracy: accuracy)
            let validHAE = ellipsoid.check(point.ellipsoidM, at: point.time, accuracy: accuracy)
            if !validMSL { point.altitudeM = nil }
            if !validHAE { point.ellipsoidM = nil }
            if !validMSL || !validHAE {
                candidate.diagnose("verticalJump", in: &record, segment: point.segment)
                point.quality = "weak"
            } else {
                record.raw[candidate.index].segment = point.segment
                record.raw[candidate.index].quality = point.quality
            }
            totals.add(point, after: record.points.last)
            record.points.append(point)
        }
    }

    // Compare only like height datums. A spike cannot poison the next reading.
    // A sustained step may re-establish a baseline after a visible blank.
    private struct HeightFilter: Sendable {
        private struct Reading: Sendable {
            let time: Double
            let meters: Double
            let accuracy: Double

            func agrees(with other: Reading) -> Bool {
                let dt = time - other.time
                let allowance = 80 * dt + accuracy + other.accuracy  // 80 m/s plus both error estimates
                return dt > gapSeconds || abs(meters - other.meters) <= allowance
            }
        }
        private var last: Reading?
        private var suspect: Reading?

        mutating func check(_ meters: Double?, at time: Double, accuracy: Double) -> Bool {
            guard let meters else { return true }
            let current = Reading(time: time, meters: meters, accuracy: accuracy)
            let confirmed = suspect.map { current.agrees(with: $0) } ?? false
            if let last, !current.agrees(with: last), !confirmed {
                suspect = current
                return false
            }
            last = current
            suspect = nil
            return true
        }
    }

    private struct Totals: Sendable {
        var count = 0
        var segments = 0
        var distanceM = 0.0
        var maxAltitudeM: Double?
        var maxSpeedMps: Double?
        var covered = 0.0
        var altitudeCovered = 0.0
        var longestGap = 0.0
        private var stationaryAnchor: FlightLogPoint?
        private var motion = FlightLogMotion()

        init() {}

        init(_ summary: FlightLogSummary) {
            count = summary.count
            segments = summary.segments
            distanceM = summary.distanceM
            maxAltitudeM = summary.maxAltitudeM
            maxSpeedMps = summary.maxSpeedMps
            covered = summary.covered
            altitudeCovered = summary.altitudeCovered
            longestGap = summary.longestGap
            motion = summary.motion ?? FlightLogMotion()
        }

        func write(to summary: inout FlightLogSummary) {
            summary.count = count
            summary.segments = segments
            summary.distanceM = distanceM
            summary.maxAltitudeM = maxAltitudeM
            summary.maxSpeedMps = maxSpeedMps
            summary.covered = covered
            summary.altitudeCovered = altitudeCovered
            summary.longestGap = longestGap
            summary.motion = motion
        }

        mutating func add(_ point: FlightLogPoint, after previous: FlightLogPoint?) {
            count += 1
            segments = point.segment
            if let altitude = point.altitudeM, altitude.isFinite {
                maxAltitudeM = max(maxAltitudeM ?? altitude, altitude)
            }
            if let speed = point.speedMps, speed.isFinite, speed >= 0 {
                maxSpeedMps = max(maxSpeedMps ?? speed, speed)
            }
            guard let previous else { return }
            let dt = point.time - previous.time
            let continuous = previous.segment == point.segment
            if dt.isFinite && dt > 0 {
                if !continuous || dt > gapSeconds {
                    longestGap = max(longestGap, dt)
                } else {
                    covered += dt
                    if previous.altitudeM != nil && point.altitudeM != nil { altitudeCovered += dt }
                }
            }
            guard continuous else {
                stationaryAnchor = nil
                return
            }
            // Compare with the start of the noise cluster, not just the last
            // fix. Slow taxi without usable speed must eventually earn distance.
            let anchor = stationaryAnchor ?? previous
            let meters = distance(anchor, point)
            motion.add(previous, point, distance: stationaryAnchor == nil ? meters : distance(previous, point))
            let noise = (anchor.horizontalM ?? 0) + (point.horizontalM ?? 0)
            let speed = max(previous.speedMps ?? 0, point.speedMps ?? 0)
            if speed < 1.5 && meters <= noise {
                stationaryAnchor = anchor
            } else {
                distanceM += meters
                stationaryAnchor = nil
            }
        }
    }

    // Same mean Earth radius as the planner/telemetry great-circle distance.
    static func distance(_ a: FlightLogPoint, _ b: FlightLogPoint) -> Double {
        haversineMeters(lat1: a.lat, lon1: a.lon, lat2: b.lat, lon2: b.lon)
    }

    static func haversineMeters(lat1: Double, lon1: Double, lat2: Double, lon2: Double) -> Double {
        let radians = Double.pi / 180
        let dLat = sin((lat2 - lat1) * radians / 2)
        let dLon = sin((lon2 - lon1) * radians / 2)
        let h = dLat * dLat + cos(lat1 * radians) * cos(lat2 * radians) * dLon * dLon
        return 2 * (3440.065 * 1852) * atan2(sqrt(min(1, max(0, h))), sqrt(max(0, 1 - h)))
    }

    /// Standard ICAO ISA pressure-to-altitude conversion for independent cabin
    /// barometer analysis only. Never used to substitute aircraft GPS altitude.
    static func isaCabinAltitudeMeters(hPa: Double) -> Double? {
        guard hPa.isFinite, hPa > 100, hPa < 1200 else { return nil }
        return 44330.77 * (1.0 - pow(hPa / 1013.25, 0.1902632))
    }

    /// Segment-preserving Douglas-Peucker simplification for the global flight
    /// footprint map. Never merges separate segments or invents coordinates.
    static func simplifyTrack(_ points: [FlightLogPoint], maxPerSegment: Int = 96) -> [[FlightLogCoordinate]] {
        var builder = FootprintBuilder(maxPerSegment: maxPerSegment)
        builder.append(points)
        return builder.finish()
    }

    /// Keep only coordinates in the open run, even across SQLite packet
    /// boundaries. A singleton is real geometry, not a line to its neighbor.
    struct FootprintBuilder {
        private let limit: Int
        private var paths: [[FlightLogCoordinate]] = []
        private var coordinates: [FlightLogCoordinate] = []
        private var previous: FlightLogPoint?
        var boundaries: Boundaries?

        init(maxPerSegment: Int = 96) {
            limit = max(2, maxPerSegment)
        }

        mutating func append(_ points: [FlightLogPoint]) {
            for point in points {
                guard point.segment > 0, (-90...90).contains(point.lat), (-180...180).contains(point.lon) else {
                    flush()
                    continue
                }
                let explicit = boundaries?.breakBefore(point) == true
                if let previous, explicit || previous.segment != point.segment || previous.source != point.source
                    || previous.time > point.time {
                    flush()
                }
                coordinates.append(.init(lat: point.lat, lon: point.lon))
                previous = point
            }
        }

        private mutating func flush() {
            guard !coordinates.isEmpty else { return }
            paths.append(douglasPeucker(coordinates, targetCount: limit))
            coordinates = []
            previous = nil
        }

        mutating func finish() -> [[FlightLogCoordinate]] {
            flush()
            return paths
        }
    }

    private static func douglasPeucker(_ segment: [FlightLogCoordinate], targetCount: Int) -> [FlightLogCoordinate] {
        guard segment.count > targetCount else { return segment }
        // Unwrap along the recorded path, not relative to each chord's
        // first point. A flight can travel east for more than half a world.
        var longitude = [segment[0].lon]
        longitude.reserveCapacity(segment.count)
        for i in 1..<segment.count {
            longitude.append(longitude[i - 1] + unwrapDeltaLon(segment[i].lon - segment[i - 1].lon))
        }
        // Split the worst remaining chord first. Unlike searching a tolerance
        // with repeated whole-track passes, each candidate is evaluated once.
        struct Split {
            let start: Int
            let end: Int
            let index: Int
            let errorSquared: Double
        }
        let tolerance = 2.0 / 1024  // Finest previous overview tolerance, degrees.
        var pending: [Split] = []
        func consider(_ start: Int, _ end: Int) {
            guard end - start > 1 else { return }
            let delta = longitude[end] - longitude[start]
            if abs(delta) >= 180 {
                // Prefer preserving the recorded world to adding local detail.
                pending.append(Split(start: start, end: end, index: (start + end) / 2, errorSquared: .infinity))
                return
            }
            let a = segment[start], b = segment[end]
            let scale = cos((a.lat + b.lat) * .pi / 360)
            let dx = delta * scale
            let dy = b.lat - a.lat
            let lengthSquared = dx * dx + dy * dy
            var worst = tolerance * tolerance
            var index = start
            for i in (start + 1)..<end {
                let px = (longitude[i] - longitude[start]) * scale
                let py = segment[i].lat - a.lat
                let t = lengthSquared <= 1e-12 ? 0 : min(1, max(0, (px * dx + py * dy) / lengthSquared))
                let x = px - t * dx, y = py - t * dy
                let error = x * x + y * y
                if error > worst {
                    worst = error
                    index = i
                }
            }
            if index != start {
                pending.append(Split(start: start, end: end, index: index, errorSquared: worst))
            }
        }
        var kept = [0, segment.count - 1]
        consider(0, segment.count - 1)
        while kept.count < targetCount,
              let next = pending.indices.max(by: { pending[$0].errorSquared < pending[$1].errorSquared }) {
            let split = pending.remove(at: next)
            kept.append(split.index)
            consider(split.start, split.index)
            consider(split.index, split.end)
        }
        return kept.sorted().map { segment[$0] }
    }

    private static func unwrapDeltaLon(_ delta: Double) -> Double {
        if delta > 180 { return delta - 360 }
        if delta < -180 { return delta + 360 }
        return delta
    }
}

extension FlightLogPhaseSummary {
    /// Derives moving average ground speed, great-circle detour, estimated
    /// OOOI / TOC / TOD flight phases, and independent cabin pressurization
    /// metrics without mutating or inventing recorded fixes.
    static func analyze(_ record: FlightLogRecord) -> FlightLogPhaseSummary {
        var result = FlightLogPhaseSummary()
        let points = record.points

        if let first = points.first, let last = points.last, points.count >= 2 {
            let gc = FlightLogAnalysis.distance(first, last)
            if gc.isFinite && gc > 0 {
                result.greatCircleM = gc
                if gc >= 5_000, record.summary.distanceM > 0 {
                    result.detourRatio = max(0, (record.summary.distanceM - gc) / gc)
                }
            }
        }

        // Independent cabin pressurization analysis (strictly isolated from MSL).
        func valid(_ sample: FlightLogPressure) -> Bool {
            sample.hPa.isFinite && sample.hPa > 100 && sample.hPa < 1200
        }
        let validPressure = record.pressure.allSatisfy(valid) ? record.pressure : record.pressure.filter(valid)
        if !validPressure.isEmpty {
            var minHPa = Double.infinity
            var maxCabinM = -Double.infinity
            for sample in validPressure {
                if sample.hPa < minHPa { minHPa = sample.hPa }
                if let alt = FlightLogAnalysis.isaCabinAltitudeMeters(hPa: sample.hPa), alt > maxCabinM {
                    maxCabinM = alt
                }
            }
            if minHPa.isFinite { result.minCabinPressureHPa = minHPa }
            if maxCabinM.isFinite { result.maxCabinAltitudeM = maxCabinM }

            // Compute smoothed cabin climb/descent rate over ~25-60s windows.
            if validPressure.count >= 2, record.summary.discontinuousTime != true {
                let boundaries = record.events.filter { $0.kind == "pause" || $0.kind == "resume" }
                    .map(\.time).sorted()
                var boundary = 0
                var maxAbsRate = 0.0
                var left = 0
                for right in 1..<validPressure.count {
                    let cur = validPressure[right]
                    let previous = validPressure[right - 1]
                    while boundary < boundaries.count && boundaries[boundary] <= previous.time { boundary += 1 }
                    if cur.time <= previous.time || cur.time - previous.time > 15 ||
                        (boundary < boundaries.count && boundaries[boundary] <= cur.time) {
                        left = right
                        continue
                    }
                    while left < right - 1 && cur.time - validPressure[left].time > 60 {
                        left += 1
                    }
                    let dt = cur.time - validPressure[left].time
                    guard dt >= 20, dt <= 120,
                          let a = FlightLogAnalysis.isaCabinAltitudeMeters(hPa: validPressure[left].hPa),
                          let b = FlightLogAnalysis.isaCabinAltitudeMeters(hPa: cur.hPa) else { continue }
                    let rate = abs(b - a) / dt
                    if rate.isFinite && rate < 30 && rate > maxAbsRate {
                        maxAbsRate = rate
                        result.maxCabinRateTime = cur.time
                    }
                }
                if maxAbsRate > 0 { result.maxCabinRateMps = maxAbsRate }
            }
        }

        let timed = record.summary.untimed != true && record.summary.discontinuousTime != true
        guard timed, points.count >= 2 else { return result }

        // Only the two transition searches need individual speeds. Reuse
        // leg distances for the peak instead of retaining a speed per fix.
        func speed(at index: Int, distance: Double? = nil) -> Double {
            let point = points[index]
            if let measured = point.speedMps, measured.isFinite, measured >= 0 { return measured }
            guard index > 0 else { return 0 }
            let previous = points[index - 1]
            let dt = point.time - previous.time
            guard point.segment == previous.segment, dt > 0, dt <= FlightLogMotion.maximumLegSeconds else { return 0 }
            let inferred = (distance ?? FlightLogAnalysis.distance(previous, point)) / dt
            return inferred.isFinite && inferred <= 450 ? inferred : 0
        }

        var motion = FlightLogMotion()
        var peakSpeed = speed(at: 0)
        for i in 1..<points.count {
            let a = points[i - 1], b = points[i]
            let distance = FlightLogAnalysis.distance(a, b)
            motion.add(a, b, distance: distance)
            peakSpeed = max(peakSpeed, speed(at: i, distance: distance))
        }
        result.avgGroundSpeedMps = motion.average

        let validAlts = points.lazy.compactMap(\.altitudeM)
        let minAlt = validAlts.min() ?? 0
        let maxAlt = validAlts.max() ?? 0
        let altGain = maxAlt - minAlt
        // Require a genuine flight envelope (either fast aircraft speed or significant climb).
        guard peakSpeed >= 40 || altGain >= 250 else { return result }

        let startGroundAlt = points.prefix(min(10, points.count)).compactMap(\.altitudeM).min() ?? minAlt
        let endGroundAlt = points.suffix(min(10, points.count)).compactMap(\.altitudeM).min() ?? minAlt
        let useHeightEnvelope = altGain >= 300 && points.first?.altitudeM != nil && points.last?.altitudeM != nil

        // Estimated Takeoff (Off): first point reaching flying speed (>= 38 m/s ~ 74 kt)
        // or climbing clearly above field elevation (>= +100 m with speed, or >= +300 m on sparse imports).
        var takeoffIdx: Int?
        for i in points.indices {
            let spd = speed(at: i)
            let aboveStart = (points[i].altitudeM ?? startGroundAlt) - startGroundAlt
            let speedEvidence = spd >= 38 && (!useHeightEnvelope || points[i].speedMps != nil)
            if speedEvidence || (aboveStart >= 100 && spd >= 22) || aboveStart >= 300 {
                takeoffIdx = i
                break
            }
        }

        // Estimated Landing (On): last point still airborne before slowing below 38 m/s
        // near destination elevation.
        var landingIdx: Int?
        if let toIdx = takeoffIdx {
            for i in stride(from: points.count - 1, through: toIdx, by: -1) {
                let spd = speed(at: i)
                let aboveEnd = (points[i].altitudeM ?? endGroundAlt) - endGroundAlt
                let speedEvidence = spd >= 38 && (!useHeightEnvelope || points[i].speedMps != nil)
                if speedEvidence || (aboveEnd >= 100 && spd >= 22) || aboveEnd >= 300 {
                    landingIdx = i
                    break
                }
            }
        }

        guard let toIdx = takeoffIdx, let ldIdx = landingIdx, ldIdx > toIdx else { return result }
        // A cruise excerpt alone gives no evidence of a takeoff or landing.
        // Sparse imports can demonstrate a transition by height rather than speed.
        guard toIdx > 0, ldIdx + 1 < points.count,
              points[toIdx - 1].segment == points[toIdx].segment,
              points[ldIdx + 1].segment == points[ldIdx].segment,
              points[ldIdx].time > points[toIdx].time else { return result }
        // An internal reception gap need not invalidate two observed
        // transitions. Never infer an entire flight across a long outage.
        for index in (toIdx + 1)...ldIdx {
            let gap = points[index].time - points[index - 1].time
            guard gap >= 0, gap <= 15 * 60 else { return result }
        }
        let takeoffTime = points[toIdx].time
        let landingTime = points[ldIdx].time
        guard !record.events.contains(where: {
            ($0.kind == "pause" || $0.kind == "resume") && (takeoffTime...landingTime).contains($0.time)
        }) else { return result }
        result.takeoffTime = takeoffTime
        result.landingTime = landingTime
        result.airborneSeconds = max(0, landingTime - takeoffTime)

        // Determine main cruise altitude (100 m mode over the upper-altitude airborne points).
        let airborneAlts = points[toIdx...ldIdx].lazy.compactMap(\.altitudeM)
        guard airborneAlts.prefix(3).count == 3 else { return result }
        let airbornePeak = airborneAlts.max() ?? maxAlt
        guard airbornePeak - min(startGroundAlt, endGroundAlt) >= 250 else { return result }

        let highThreshold = min(startGroundAlt, endGroundAlt) + (airbornePeak - min(startGroundAlt, endGroundAlt)) * 0.72
        var bins: [Double: Int] = [:]
        for alt in airborneAlts where alt >= highThreshold {
            let bin = (alt / 100.0).rounded() * 100
            bins[bin, default: 0] += 1
        }
        let cruiseAlt: Double
        if let bestBin = bins.max(by: { a, b in a.value == b.value ? a.key < b.key : a.value < b.value })?.key {
            // Keep the exact median. This is the only altitude array needed.
            var nearBin = [Double]()
            nearBin.reserveCapacity(bins[bestBin] ?? 0)
            for altitude in airborneAlts where abs(altitude - bestBin) <= 120 { nearBin.append(altitude) }
            nearBin.sort()
            cruiseAlt = nearBin.isEmpty ? bestBin : nearBin[nearBin.count / 2]
        } else {
            cruiseAlt = airbornePeak
        }
        result.cruiseAltitudeM = cruiseAlt

        let levelBand = max(120.0, (cruiseAlt - min(startGroundAlt, endGroundAlt)) * 0.04)
        var tocIdx: Int?
        for i in toIdx...ldIdx {
            if let alt = points[i].altitudeM, alt >= cruiseAlt - levelBand {
                tocIdx = i
                break
            }
        }
        var todIdx: Int?
        if let toc = tocIdx {
            for i in stride(from: ldIdx, through: toc, by: -1) {
                if let alt = points[i].altitudeM, alt >= cruiseAlt - levelBand {
                    todIdx = i
                    break
                }
            }
        }
        if let toc = tocIdx {
            result.tocTime = points[toc].time
            let climbDt = points[toc].time - takeoffTime
            if climbDt >= 30, let tocAlt = points[toc].altitudeM {
                let dAlt = tocAlt - (points[toIdx].altitudeM ?? startGroundAlt)
                if dAlt > 50 { result.avgClimbMps = dAlt / climbDt }
            }
        }
        if let tod = todIdx {
            result.todTime = points[tod].time
            let descDt = landingTime - points[tod].time
            if descDt >= 30, let todAlt = points[tod].altitudeM {
                let dAlt = (points[ldIdx].altitudeM ?? endGroundAlt) - todAlt
                if dAlt < -50 { result.avgDescentMps = dAlt / descDt }
            }
        }
        return result
    }
}
