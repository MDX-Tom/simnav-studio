import Foundation
import XCTest
@testable import SimNavCore

final class FlightLogAnalysisTests: XCTestCase {
    func testFootprintPreservesEveryDisconnectedFix() {
        let points = (1...12).map { FlightLogPoint(time: Double($0), lat: 10, lon: Double($0), segment: $0) }
        XCTAssertEqual(FlightLogAnalysis.simplifyTrack(points), points.map { [.init(lat: $0.lat, lon: $0.lon)] })
    }

    func testShortAirborneOutagePreservesFlightButPauseDoesNot() {
        var log = makeRecord()
        for i in 0...12 {
            let altitude = i < 2 || i > 10 ? 100.0 : 3000.0
            let speed = i == 0 || i == 12 ? 8.0 : 110.0
            log.points.append(.init(time: Double(i * 10 + (i > 5 ? 45 : 0)),
                                    lat: 1, lon: Double(i) / 100, altitudeM: altitude,
                                    speedMps: speed, segment: i > 5 ? 2 : 1))
        }
        let phases = FlightLogPhaseSummary.analyze(log)
        XCTAssertEqual(phases.takeoffTime, 10)
        XCTAssertEqual(phases.landingTime, 155)
        XCTAssertEqual(phases.tocTime, 20)
        XCTAssertEqual(phases.todTime, 145)
        XCTAssertEqual(phases.cruiseAltitudeM, 3000)
        log.events = [.init(time: 52, kind: "pause"), .init(time: 100, kind: "resume")]
        XCTAssertNil(FlightLogPhaseSummary.analyze(log).takeoffTime)
    }

    func testMeasuredTaxiAndInferredCruiseShareOneTimeBase() {
        var log = makeRecord()
        log.summary.maxSpeedMps = 6
        log.points = [.init(time: 0, lat: 0, lon: 0, speedMps: 4, segment: 1),
                      .init(time: 10, lat: 0, lon: 0.00045, speedMps: 6, segment: 1),
                      .init(time: 60, lat: 0, lon: 0.09045, segment: 1)]
        let expected = (50 + FlightLogAnalysis.distance(log.points[1], log.points[2])) / 60
        XCTAssertEqual(FlightLogPhaseSummary.analyze(log).avgGroundSpeedMps ?? 0, expected, accuracy: 0.01)

        // Five-minute import cadence is still usable for implied speed,
        // but moving time cannot extend across a segment break or an outage.
        log.points[2].time = 310
        log.points[2].lon = 0.50045
        let sparse = (50 + FlightLogAnalysis.distance(log.points[1], log.points[2])) / 310
        XCTAssertEqual(FlightLogPhaseSummary.analyze(log).avgGroundSpeedMps ?? 0, sparse, accuracy: 0.01)
        log.points[2].segment = 2
        XCTAssertEqual(FlightLogPhaseSummary.analyze(log).avgGroundSpeedMps, 5)
        log.points[2].segment = 1
        log.points[2].time = 1000
        XCTAssertEqual(FlightLogPhaseSummary.analyze(log).avgGroundSpeedMps, 5)
    }

    func testGapTimingHonorsPauseBeforeInspectedInterval() {
        var log = makeRecord()
        log.events = [.init(time: 2, kind: "pause"), .init(time: 40, kind: "resume")]
        log.points = [.init(time: 0, lat: 0, lon: 0, segment: 1),
                      .init(time: 3, lat: 0, lon: 0, segment: 1),
                      .init(time: 45, lat: 0, lon: 0, segment: 2)]
        XCTAssertEqual(FlightLogTiming(log).longest, 0)
    }

    func testFootprintKeepsExtremesAndEndpointsUnderTightBudget() throws {
        var points = (0...500).map { FlightLogPoint(time: Double($0), lat: 0, lon: Double($0) * 0.01, segment: 1) }
        points[100].lat = 4
        points[375].lat = -3
        let path = try XCTUnwrap(FlightLogAnalysis.simplifyTrack(points, maxPerSegment: 6).first)
        XCTAssertLessThanOrEqual(path.count, 6)
        XCTAssertEqual(path.first?.lon, 0)
        XCTAssertEqual(path.last?.lon, 5)
        XCTAssertTrue(path.contains { $0.lat == 4 })
        XCTAssertTrue(path.contains { $0.lat == -3 })
        XCTAssertEqual(path.map(\.lon), path.map(\.lon).sorted())
    }

    func testFootprintsPreserveLongUnwrappedArcsAndPolarTurns() throws {
        var points: [FlightLogPoint] = []
        for i in 0...240 {
            let longitude = Double(i < 161 ? i + 20 : i - 340)
            points.append(.init(time: Double(i), lat: Double(i) * 0.02, lon: longitude, segment: 1))
        }
        let arc = try XCTUnwrap(FlightLogAnalysis.simplifyTrack(points, maxPerSegment: 8).first)
        XCTAssertLessThanOrEqual(arc.count, 4)
        let travelled = zip(arc, arc.dropFirst()).reduce(0.0) { sum, pair in
            let dx = pair.1.lon - pair.0.lon
            return sum + dx - 360 * (dx / 360).rounded()
        }
        XCTAssertEqual(travelled, 240, accuracy: 0.01)
        let polar = (0...30).map { i in
            FlightLogPoint(time: Double(i), lat: 89 + Double(i) / 100,
                           lon: i == 12 ? 0.05 : 0, segment: 1)
        }
        XCTAssertEqual(FlightLogAnalysis.simplifyTrack(polar, maxPerSegment: 6).first?.count, 2)
    }

    private func makeRecord() -> FlightLogRecord {
        FlightLogRecord(summary: FlightLogSummary(id: "test", state: "recording", started: 0))
    }

    private func fix(_ time: Double, lon: Double = 0, altitude: Double? = 100,
                     horizontal: Double? = 5, vertical: Double? = 10,
                     source: String = "system", fix: String? = nil) -> FlightLogPoint {
        FlightLogPoint(time: time, lat: 0, lon: lon, altitudeM: altitude, ellipsoidM: altitude.map { $0 + 40 },
                       horizontalM: horizontal, verticalM: vertical, source: source, fix: fix)
    }

    func testCruiseOnlyAndDisconnectedFixesAreNotObservedDeparturesAndArrivals() {
        var record = makeRecord()
        record.points = (0..<6).map { i in
            FlightLogPoint(time: Double(i * 10), lat: 0, lon: Double(i) * 0.02,
                           altitudeM: 10000, speedMps: 220, segment: 1)
        }
        let cruise = FlightLogPhaseSummary.analyze(record)
        XCTAssertNil(cruise.takeoffTime)
        XCTAssertNil(cruise.landingTime)
        XCTAssertNil(cruise.airborneSeconds)
        record.points[0].speedMps = 0
        record.points[5].speedMps = 0
        record.points[3].segment = 2
        record.points[4].segment = 2
        record.points[5].segment = 2
        record.points[3].time = 5000
        record.points[4].time = 5010
        record.points[5].time = 5020
        XCTAssertNil(FlightLogPhaseSummary.analyze(record).airborneSeconds)
    }

    func testPressureRateNeverSpansPause() {
        var record = makeRecord()
        record.events = [.init(time: 105, kind: "pause"), .init(time: 128, kind: "resume")]
        record.pressure = [.init(time: 100, hPa: 980), .init(time: 130, hPa: 950)]
        XCTAssertNil(FlightLogPhaseSummary.analyze(record).maxCabinRateMps)
    }

    func testPositionAndHeightQualityAreIndependent() throws {
        var record = makeRecord()
        var analysis = FlightLogAnalysis()
        let samples = [
            fix(0, lon: 181), fix(1, horizontal: -1), fix(2, horizontal: 100.01),
            fix(3, altitude: -20, horizontal: 30, vertical: 50),
            fix(4, altitude: 0, horizontal: 30.01), fix(5, horizontal: 100, vertical: 150),
            fix(6, horizontal: 0), fix(7, vertical: 50.01),
            fix(8, altitude: 9_000, vertical: 150.01), fix(9, vertical: -1),
            fix(10, vertical: 0), fix(11, vertical: nil)
        ]
        analysis.append(samples, to: &record, boundary: true)
        XCTAssertEqual(record.raw.count, samples.count)
        XCTAssertEqual(record.raw.prefix(3).map(\.quality), ["invalid", "invalid", "coarse"])
        XCTAssertEqual(record.raw.prefix(3).map(\.segment), [0, 0, 0])
        XCTAssertEqual(record.raw[8].altitudeM, 9_000)
        XCTAssertEqual(record.raw[9].verticalM, -1)
        XCTAssertEqual(record.points.first?.quality, "good")
        XCTAssertTrue(record.points.dropFirst().allSatisfy { $0.quality == "weak" })
        XCTAssertEqual(record.points.compactMap(\.altitudeM), [-20, 0, 100, 100, 100])
        XCTAssertEqual(record.points.compactMap(\.ellipsoidM), [20, 40, 140, 140, 140])
        XCTAssertEqual(record.summary.count, 9)
        XCTAssertEqual(record.summary.maxAltitudeM, 100)
        XCTAssertEqual(record.summary.covered, 8)
        XCTAssertEqual(record.summary.altitudeCovered, 4)

        var badOptionals = fix(12, vertical: .nan)
        badOptionals.speedMps = .infinity
        badOptionals.course = .nan
        badOptionals.received = -.infinity
        badOptionals.hdop = .nan
        analysis.append([badOptionals, fix(.infinity), fix(13, lon: .nan), fix(14, horizontal: .nan)], to: &record)
        XCTAssertEqual(record.points.last?.time, 12)
        XCTAssertNil(record.points.last?.altitudeM)
        XCTAssertEqual(record.raw.last?.quality, "invalid")
        XCTAssertNoThrow(try JSONEncoder().encode(record))
    }

    func testSourceTrustAndFixChanges() {
        var record = makeRecord()
        var analysis = FlightLogAnalysis()
        var simulated = fix(0)
        simulated.quality = "simulated"
        var coarse = fix(1)
        coarse.quality = "coarse"
        analysis.append([simulated, coarse, fix(2, source: "simulated"), fix(3, source: "import"),
                         fix(4, source: "external"), fix(5, source: "external", fix: "GNSS")], to: &record)
        XCTAssertTrue(record.points.isEmpty)
        XCTAssertEqual(record.raw.map(\.quality), ["simulated", "coarse", "simulated", "invalid", "invalid", "invalid"])
        analysis.append([fix(6)], to: &record)
        XCTAssertEqual(record.points.map(\.segment), [1], "First good fix must be visible immediately")
        var receiver = fix(9, source: "external", fix: "gnss")
        receiver.satellites = 12
        receiver.hdop = 0.8
        analysis.append([
            fix(7, source: "accessory"), fix(8, source: "accessory"), receiver,
            fix(10, source: "external", fix: "gnss"), fix(11, source: "external", fix: "estimated"),
            fix(12, source: "external", fix: "gnss"), fix(13, source: "external", fix: "dgnss"),
            fix(14, source: "external", fix: "rtk"), fix(15, source: "external", fix: "float")
        ], to: &record)
        XCTAssertEqual(record.points.map(\.segment), [1, 2, 2, 3, 3, 4, 5, 6, 7])
        XCTAssertEqual(record.points[3].satellites, 12)
        XCTAssertEqual(record.points[3].hdop, 0.8)
        XCTAssertEqual(record.summary.covered, 2)
        analysis.append([fix(16, source: "simulator")], to: &record)
        #if DEBUG && os(iOS) && targetEnvironment(simulator)
        XCTAssertEqual(record.points.last?.source, "simulator")
        #else
        XCTAssertEqual(record.points.last?.time, 15)
        #endif
    }

    func testSpeedCourseAndStationaryJitter() {
        var record = makeRecord()
        var analysis = FlightLogAnalysis()
        var samples = (0..<100).map { i in
            var point = fix(Double(i), lon: i.isMultiple(of: 2) ? 0 : 0.00002)
            point.speedMps = 0
            point.course = 250
            return point
        }
        samples[1].speedMps = -1
        samples[2].speedMps = 1
        analysis.append(samples, to: &record)
        XCTAssertEqual(record.summary.distanceM, 0)
        XCTAssertEqual(record.summary.covered, 99)
        XCTAssertEqual(record.points.count, 100)
        XCTAssertEqual(record.points.first?.speedMps, 0)
        XCTAssertNil(record.points[1].speedMps)
        XCTAssertTrue(record.points.allSatisfy { $0.course == nil })

        var cruise = (100...106).map { i in
            FlightLogPoint(time: Double(i), lat: 0, lon: Double(i - 100) * 0.002, horizontalM: 8,
                           speedMps: 222, course: 90, speedAccuracy: 0.5, courseAccuracy: 1)
        }
        cruise[0].speedMps = 1_000
        cruise[1].speedAccuracy = -1
        cruise[2].speedAccuracy = 100
        cruise[3].course = 360
        cruise[4].courseAccuracy = 100
        cruise[5].courseAccuracy = -1
        analysis.append(cruise, to: &record)
        XCTAssertEqual(record.points.suffix(7).compactMap(\.speedMps), [222, 222, 222, 222])
        XCTAssertEqual(record.points.compactMap(\.course), [90])
        XCTAssertEqual(record.raw[100].speedMps, 1_000)
        XCTAssertEqual(record.summary.maxSpeedMps, 222)
        XCTAssertEqual(record.summary.distanceM, 1_334.34, accuracy: 0.1)
    }

    func testSmallStepsWithoutSpeedEventuallyLeaveTheNoiseRadius() {
        var record = makeRecord()
        var analysis = FlightLogAnalysis()
        // Each step is ~2.2 m, less than the combined 10 m error estimate.
        for index in 0...50 {
            analysis.append([fix(Double(index), lon: Double(index) * 0.00002)], to: &record)
        }
        XCTAssertEqual(record.summary.distanceM, 111.195, accuracy: 0.01)
        XCTAssertEqual(record.summary.covered, 50)
        XCTAssertNil(record.summary.maxSpeedMps)
        let summary = record.summary
        FlightLogAnalysis.summarize(&record)
        XCTAssertEqual(record.summary, summary)
    }

    func testSpikeIsQuarantinedButTwoConsistentFixesRecoverBoth() {
        var record = makeRecord()
        var analysis = FlightLogAnalysis()
        analysis.append([fix(0, lon: 179.999), fix(1, lon: 15, altitude: 12_000)], to: &record)
        XCTAssertEqual(record.points.map(\.time), [0])
        XCTAssertEqual(record.raw.last?.quality, "jump")
        analysis.append([fix(2, lon: -179.999), fix(3, lon: 30, altitude: 5_000)], to: &record)
        XCTAssertEqual(record.points.map(\.time), [0, 2])
        XCTAssertEqual(record.summary.maxAltitudeM, 100)
        XCTAssertEqual(record.summary.distanceM, 222.39, accuracy: 0.01)
        analysis.append([fix(4, lon: 30.001, altitude: 5_010)], to: &record)
        XCTAssertEqual(record.points.map(\.time), [0, 2, 3, 4])
        XCTAssertEqual(record.raw.map(\.segment), [1, 0, 1, 2, 2])
        XCTAssertEqual(record.raw[3].quality, "good")
        XCTAssertEqual(record.summary.maxAltitudeM, 5_010)
        XCTAssertEqual(record.summary.segments, 2)
        XCTAssertEqual(record.summary.distanceM, 333.585, accuracy: 0.01)
        XCTAssertEqual(record.summary.covered, 3)
        XCTAssertEqual(record.summary.altitudeCovered, 3)
    }

    func testVerticalSpikesCannotPoisonFollowingReadingsOrUseCabinPressure() {
        var record = makeRecord()
        let pressure = [FlightLogPressure(time: 1, hPa: 750, relativeM: 2_000)]
        record.pressure = pressure
        var onlyHAE = fix(3, altitude: nil)
        onlyHAE.ellipsoidM = 33
        var analysis = FlightLogAnalysis()
        analysis.append([fix(0, altitude: -10), fix(1, altitude: 15_000), fix(2, altitude: -8),
                         onlyHAE, fix(4, altitude: -6), fix(5, altitude: -5)], to: &record)
        XCTAssertEqual(record.points.map(\.altitudeM), [-10, nil, -8, nil, -6, -5])
        XCTAssertEqual(record.points.map(\.ellipsoidM), [30, nil, 32, 33, 34, 35])
        XCTAssertEqual(record.points[1].quality, "weak")
        XCTAssertEqual(record.raw[1].altitudeM, 15_000)
        XCTAssertEqual(record.summary.maxAltitudeM, -5)
        XCTAssertEqual(record.summary.covered, 5)
        XCTAssertEqual(record.summary.altitudeCovered, 1)
        XCTAssertEqual(record.pressure, pressure)
    }

    func testLateMeasurementsRepairGapsWithoutCrossingManualBoundaries() {
        var analysis = FlightLogAnalysis()
        var record = makeRecord()
        analysis.append([fix(0), fix(15), fix(30.5)], to: &record, boundary: true)
        XCTAssertEqual(record.points.map(\.segment), [1, 1, 2])
        XCTAssertEqual(record.summary.longestGap, 15.5)
        XCTAssertEqual(record.summary.covered, 15)
        var late = fix(22.5)
        late.received = 90
        analysis.append([late, late], to: &record)
        XCTAssertEqual(record.points.map(\.time), [0, 15, 22.5, 30.5])
        XCTAssertEqual(record.summary.segments, 1)
        XCTAssertEqual(record.summary.covered, 30.5)
        XCTAssertEqual(record.summary.longestGap, 0)
        XCTAssertEqual(record.raw.last?.quality, "duplicate")

        analysis.append([], to: &record, boundary: true)
        analysis.append([fix(32, horizontal: -1), fix(35, lon: 1), fix(36, lon: 1.001)], to: &record)
        let event = FlightLogEvent(time: 33, kind: "resume")
        record.events.append(event)
        record.summary.notes = "metadata edited during recording"
        record.summary.duration = 34
        analysis.append([fix(34, lon: 1), fix(35, lon: 1.0005, horizontal: 1)], to: &record)
        XCTAssertEqual(record.points.map(\.time), [0, 15, 22.5, 30.5, 34, 35, 36])
        XCTAssertEqual(record.points.map(\.segment), [1, 1, 1, 1, 2, 2, 2])
        XCTAssertEqual(record.points[5].horizontalM, 1)
        XCTAssertEqual(record.raw.map(\.time), [0, 15, 30.5, 22.5, 22.5, 32, 35, 36, 34, 35])
        XCTAssertEqual(record.summary.distanceM, 111.195, accuracy: 0.01)
        XCTAssertEqual(record.summary.covered, 32.5)
        XCTAssertEqual(record.summary.duration, 34)
        XCTAssertEqual(record.summary.notes, "metadata edited during recording")
        XCTAssertEqual(record.events, [event])
    }

    func testDelayedHighRateBurstKeepsSubsecondFixesAcrossMidnight() {
        let start = 1_800_057_599.75
        let samples = (0...100).map { index -> FlightLogPoint in
            var point = fix(start + Double(index) / 10, lon: Double(index) * 0.0002)
            point.received = start + 200
            return point
        }
        var record = FlightLogRecord(summary: FlightLogSummary(started: start))
        var analysis = FlightLogAnalysis()
        analysis.append([samples[100]], to: &record, boundary: true)
        analysis.append(Array(samples.dropLast().reversed()), to: &record)
        XCTAssertEqual(record.points.map(\.time), samples.map(\.time))
        XCTAssertEqual(record.summary.count, 101)
        XCTAssertEqual(record.summary.segments, 1)
        XCTAssertEqual(record.summary.distanceM, 2_223.9, accuracy: 0.1)
        XCTAssertEqual(record.summary.covered, 10)
        XCTAssertEqual(record.summary.longestGap, 0)
    }

    func testJournalReplayReversesAPromotionAcrossCheckpoint() throws {
        var analysis = FlightLogAnalysis()
        var record = makeRecord()
        var journal: [FlightLogPoint] = []
        let initial = (0..<255).map { fix(Double($0)) } + [fix(255, lon: 1, altitude: 1_000)]
        analysis.append(initial, to: &record, boundary: true)
        journal += record.raw
        analysis.append([fix(257, lon: 1.001, altitude: 1_010)], to: &record)
        journal += record.raw.suffix(1)
        XCTAssertEqual(record.summary.maxAltitudeM, 1_010)
        analysis.append([fix(256), fix(258)], to: &record)
        journal += record.raw.suffix(2)
        XCTAssertEqual(record.raw[255].quality, "jump")
        XCTAssertEqual(record.raw[256].quality, "jump")
        XCTAssertEqual(record.summary.maxAltitudeM, 100)
        XCTAssertEqual(record.summary.segments, 1)
        XCTAssertEqual(record.summary.covered, 258)

        var rebuilt = FlightLogRecord(summary: record.summary)
        var replay = FlightLogAnalysis()
        let decoded = try JSONDecoder().decode([FlightLogPoint].self, from: JSONEncoder().encode(journal))
        replay.append(decoded, to: &rebuilt, boundary: true)
        XCTAssertEqual(rebuilt, record)
    }

    func testReplayingAnnotatedRawPreservesWeakFixesAndWindowBoundaries() {
        var record = makeRecord()
        var analysis = FlightLogAnalysis()
        var weak = fix(1, lon: 30)
        weak.quality = "weak"
        analysis.append([fix(0), weak], to: &record)
        let firstBatch = record.raw
        analysis.append([fix(2, lon: 30.001), fix(3, lon: 31)], to: &record)
        let secondBatch = Array(record.raw.suffix(2))
        analysis.append([fix(5, lon: 31.001)], to: &record, boundary: true)
        analysis.append([fix(4, lon: 31)], to: &record)
        XCTAssertEqual(record.points.map(\.time), [0, 1, 2, 4, 5])
        XCTAssertEqual(record.points.map(\.segment), [1, 2, 2, 3, 3])
        XCTAssertEqual(record.points[1].quality, "weak")
        XCTAssertEqual(record.raw[3].segment, 0, "A new window cannot confirm the prior window's jump")
        var replay = FlightLogAnalysis()
        var rebuilt = makeRecord()
        replay.append(firstBatch + secondBatch, to: &rebuilt, boundary: true)
        replay.append(Array(record.raw.suffix(2)), to: &rebuilt, boundary: true)
        XCTAssertEqual(rebuilt, record)
    }

    func testImportedSegmentsKeepSparseAndUntimedGeometryWithoutInventedCoverage() {
        var record = makeRecord()
        record.summary.duration = 90
        record.summary.maxSpeedMps = 999
        record.points = [
            FlightLogPoint(time: 0, lat: 0, lon: 0, altitudeM: -20, source: "import", segment: 1),
            FlightLogPoint(time: 0, lat: 0, lon: 0.01, source: "import", segment: 1),
            FlightLogPoint(time: 1, lat: 0, lon: 10, source: "import", segment: 2),
            FlightLogPoint(time: 31, lat: 0, lon: 10.01, source: "import", segment: 2),
            FlightLogPoint(time: 61, lat: 0, lon: 10.02, source: "import", segment: 2),
            FlightLogPoint(time: 62, lat: 0, lon: 20, altitudeM: 0, source: "import", segment: 3),
            FlightLogPoint(time: 64, lat: 0, lon: 20.01, altitudeM: 10, source: "import", segment: 3),
            FlightLogPoint(time: 90, lat: 0, lon: 50, source: "import", segment: 3)
        ]
        FlightLogAnalysis.summarize(&record)
        XCTAssertEqual(record.points.map(\.segment), [1, 1, 2, 2, 2, 3, 3, 4])
        XCTAssertEqual(record.summary.count, 8)
        XCTAssertEqual(record.summary.segments, 4)
        XCTAssertEqual(record.summary.maxAltitudeM, 10)
        XCTAssertNil(record.summary.maxSpeedMps)
        XCTAssertEqual(record.summary.distanceM, 4_447.8, accuracy: 0.1)
        XCTAssertEqual(record.summary.covered, 2)
        XCTAssertEqual(record.summary.altitudeCovered, 2)
        XCTAssertEqual(record.summary.longestGap, 30)
        XCTAssertEqual(record.summary.duration, 90)
        let once = record
        FlightLogAnalysis.summarize(&record)
        XCTAssertEqual(record, once)
        record.points = []
        FlightLogAnalysis.summarize(&record)
        XCTAssertEqual(record.summary.count, 0)
        XCTAssertNil(record.summary.maxAltitudeM)
        XCTAssertEqual(record.summary.distanceM, 0)
    }

    func testDayAtOneHertzMatchesOutOfOrderBursts() {
        let count = 86_400
        var live = makeRecord()
        var analysis = FlightLogAnalysis()
        for index in 0..<count {
            let sample = fix(Double(index), lon: Double(index) * 0.002, altitude: 10_000)
            analysis.append([sample], to: &live)
        }
        XCTAssertEqual(live.raw.count, count)
        XCTAssertEqual(live.summary.count, count)
        XCTAssertEqual(live.summary.segments, 1)
        XCTAssertEqual(live.summary.covered, Double(count - 1))
        XCTAssertEqual(live.summary.altitudeCovered, Double(count - 1))
        XCTAssertEqual(live.summary.distanceM, 222.39 * Double(count - 1), accuracy: 25)

        var replay = FlightLogAnalysis()
        var bursts = makeRecord()
        for start in stride(from: 0, to: count, by: 600) {
            let middle = start + 300
            replay.append(Array(live.raw[middle..<(start + 600)].reversed()), to: &bursts)
            replay.append(Array(live.raw[start..<middle].reversed()), to: &bursts)
        }
        XCTAssertEqual(bursts.raw.count, count)
        XCTAssertEqual(bursts.summary, live.summary)
        XCTAssertTrue(bursts.points == live.points)
    }

    func testPhaseSummaryDetectsOOOICruiseCabinAltitudeAndBoundedAvgSpeed() {
        var record = makeRecord()
        let start = 1_767_312_000.0
        record.summary.started = start
        // 0..20 taxi, 21..40 takeoff+climb to 10,600m, 41..80 cruise, 81..100 descent+landing, 101..110 taxi
        for i in 0...110 {
            let t = start + Double(i * 30)
            let alt: Double
            let spd: Double
            if i < 10 { alt = 100; spd = 8 }
            else if i < 30 { alt = 100 + Double(i - 10) / 20.0 * 10_500; spd = 90 + Double(i - 10) * 6.5 }
            else if i <= 80 { alt = 10_600; spd = 230 }
            else if i < 100 { alt = 10_600 - Double(i - 80) / 20.0 * 10_500; spd = 220 - Double(i - 80) * 7.5 }
            else { alt = 100; spd = 10 }
            record.points.append(FlightLogPoint(
                time: t, lat: 37.9 + Double(i) * 0.06, lon: 23.9 - Double(i) * 0.08,
                altitudeM: alt, horizontalM: 5, verticalM: 8, speedMps: spd, course: 315, segment: 1
            ))
            let hPa = i < 10 || i >= 100 ? 1013.25 : 800.0
            record.pressure.append(FlightLogPressure(time: t, hPa: hPa, relativeM: 0))
        }
        FlightLogAnalysis.summarize(&record)
        let phases = FlightLogPhaseSummary.analyze(record)
        XCTAssertNotNil(phases.takeoffTime)
        XCTAssertNotNil(phases.tocTime)
        XCTAssertNotNil(phases.todTime)
        XCTAssertNotNil(phases.landingTime)
        XCTAssertEqual(phases.cruiseAltitudeM ?? 0, 10_600, accuracy: 200)
        XCTAssertGreaterThan(phases.airborneSeconds ?? 0, 2000)
        XCTAssertGreaterThan(phases.avgClimbMps ?? 0, 5)
        XCTAssertLessThan(phases.avgDescentMps ?? 0, -5)
        XCTAssertLessThanOrEqual(phases.avgGroundSpeedMps ?? 999, record.summary.maxSpeedMps ?? 0)
        // 800 hPa ISA cabin altitude is ~1,949 m (~6,394 ft)
        XCTAssertEqual(phases.maxCabinAltitudeM ?? 0, 1949, accuracy: 30)
        XCTAssertEqual(phases.minCabinPressureHPa ?? 0, 800.0, accuracy: 0.1)

        let simplified = FlightLogAnalysis.simplifyTrack(record.points, maxPerSegment: 32)
        XCTAssertEqual(simplified.count, 1)
        XCTAssertLessThanOrEqual(simplified[0].count, 32)
        XCTAssertGreaterThanOrEqual(simplified[0].count, 2)
    }
}
