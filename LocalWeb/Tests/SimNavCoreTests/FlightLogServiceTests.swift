import Foundation
import XCTest
@testable import SimNavCore
#if canImport(SQLite3)
import SQLite3
#else
import CSQLite
#endif

final class FlightLogServiceTests: XCTestCase {
    func testLocalArchiveRoundTripDedupAndAtomicFailure() throws {
        let service = FlightLogService(root: root)
        let id = try XCTUnwrap(service.control(.init(action: "start", flight: "QA12", departure: " abcdefgß ",
                                                       arrival: " rjtt\n", notes: "local", favorite: true,
                                                       plan: [.init(lat: 31, lon: -179)]), now: 100).active?.id)
        _ = service.ingest(.points([point(101), point(102)]), id: id, now: 102)
        _ = service.ingest(.pressure(.init(time: 102, hPa: 800)), id: id, now: 102)
        _ = try service.control(.init(action: "mark", id: id, name: "Boarding"), now: 103)
        _ = try service.control(.init(action: "finish", id: id), now: 104)
        var large = FlightLogRecord(summary: .init(started: 30))
        large.points = (0..<4101).map { FlightLogPoint(time: Double($0 + 30), lat: 20, lon: 130, segment: 1) }
        large.raw = large.points + [.init(time: 100, lat: 20, lon: 130, source: "simulated")]
        FlightLogAnalysis.summarize(&large)
        try FlightLogStore(directory: directory).save(large)
        let first = try stored(id)
        XCTAssertEqual(first.summary.departure, "ABCDEFGS")
        XCTAssertEqual(first.summary.arrival, "RJTT")
        let entries = [first, large].map { ["id": $0.summary.id, "revision": $0.summary.revision ?? $0.summary.id] }
        func batch(_ name: String) throws -> FlightLogReply {
            let data = try JSONSerialization.data(withJSONObject: ["action": name, "selection": entries])
            return try service.library(JSONDecoder().decode(FlightLogCommand.self, from: data))
        }
        var inconsistent = large
        inconsistent.points[0].horizontalM = -1
        let malformed = root.appendingPathComponent("bad.simnavlog")
        let selection = FlightLogSelection(id: large.summary.id, revision: large.summary.id)
        XCTAssertThrowsError(try FlightLogArchive.write([selection], to: malformed) { _ in inconsistent })
        let file = try XCTUnwrap(batch("archive").file)
        defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        let data = try Data(contentsOf: file)
        XCTAssertEqual(file.pathExtension, "simnavlog")
        XCTAssertEqual(data.prefix(4), Data([0x50, 0x4b, 3, 4]))
        let destination = root.appendingPathComponent("destination")
        let restored = FlightLogService(root: destination)
        let corrupt = root.appendingPathComponent("damaged.simnavlog")
        try data.dropLast(1).write(to: corrupt)
        XCTAssertThrowsError(try restored.importTrack(from: corrupt))
        var damaged = data
        damaged[damaged.count / 2] ^= 1
        try damaged.write(to: corrupt)
        XCTAssertThrowsError(try restored.importTrack(from: corrupt))
        let database = try FlightLogStore(directory: destination.appendingPathComponent("FlightLog"))
        XCTAssertEqual(try database.list().count, 0)
        _ = try restored.importTrack(from: file)
        XCTAssertEqual(try database.load(id: id), first)
        XCTAssertEqual(try database.load(id: large.summary.id), large)
        let duplicate = try restored.importTrack(from: file)
        let report = try XCTUnwrap(JSONSerialization.jsonObject(with: duplicate.data) as? [String: Int])
        XCTAssertEqual(report["skipped"], 2)
        XCTAssertEqual(try database.list().count, 2)
        _ = try service.library(.init(action: "edit", id: large.summary.id, name: "New name"))
        XCTAssertThrowsError(try batch("deleteMany"))
        XCTAssertEqual(try stored(id), first, "A stale member rolls the entire batch back")
    }

    func testSensorReadoutsRedactByDestinationAndAcceptLegacyPreferences() throws {
        let data = Data(#"{"power":"max","pressure":true,"liveActivity":true,"lockDetails":true,"keepAwake":true,"metric":true,"offline":true}"#.utf8)
        let settings = try JSONDecoder().decode(FlightLogSettings.self, from: data)
        XCTAssertEqual(settings.power, "max")
        XCTAssertNil(settings.lockCoordinates)
        XCTAssertNil(settings.lockAltitude)
        var sample = FlightLogPoint(time: 10, lat: 0, lon: -180, altitudeM: -17, ellipsoidM: 4.25,
                                    horizontalM: 0.7, verticalM: 3)
        let raw = try XCTUnwrap(FlightLogObservation(sample, strict: false))
        let locked = raw.displayed(coordinates: settings.lockCoordinates, altitude: settings.lockAltitude)
        XCTAssertEqual(locked.horizontalM, 0.7)
        XCTAssertEqual(locked.verticalM, 3)
        let encoded = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(locked)) as? [String: Any])
        XCTAssertEqual(Set(encoded.keys), ["time", "horizontalM", "verticalM"])
        let positions = raw.displayed(coordinates: true, altitude: false)
        XCTAssertEqual(positions.lat, 0)
        XCTAssertEqual(positions.lon, -180)
        XCTAssertNil(positions.altitudeM)
        let heights = raw.displayed(coordinates: false, altitude: true)
        XCTAssertEqual(heights.altitudeM, -17)
        XCTAssertEqual(heights.ellipsoidM, 4.25)
        XCTAssertNil(heights.lat)
        XCTAssertNil(FlightLogObservation(sample, strict: true))
        sample.horizontalM = -1
        sample.verticalM = .nan
        let missing = try XCTUnwrap(FlightLogObservation(sample, strict: false))
        XCTAssertNil(missing.lat)
        XCTAssertNil(missing.verticalM)
        XCTAssertNil(missing.altitudeM)
        sample.source = "simulated"
        XCTAssertNil(FlightLogObservation(sample, strict: false))
    }

    func testArchiveRejectsOutOfRangeSummaryMeasurements() throws {
        let record = FlightLogRecord(summary: .init(started: 0))
        let selection = FlightLogSelection(id: record.summary.id, revision: record.summary.id)
        let keys: [WritableKeyPath<FlightLogSummary, Double>] = [
            \.distanceM, \.covered, \.altitudeCovered, \.longestGap
        ]
        for key in keys {
            var invalid = record
            invalid.summary[keyPath: key] = 1e308
            let file = root.appendingPathComponent(UUID().uuidString + ".simnavlog")
            assertLogError("invalid", try FlightLogArchive.write([selection], to: file) { _ in invalid })
        }
        for key: WritableKeyPath<FlightLogSummary, Double?> in [\.maxAltitudeM, \.maxSpeedMps] {
            var invalid = record
            invalid.summary[keyPath: key] = 1e308
            let file = root.appendingPathComponent(UUID().uuidString + ".simnavlog")
            assertLogError("invalid", try FlightLogArchive.write([selection], to: file) { _ in invalid })
        }

        let file = root.appendingPathComponent("distance.simnavlog")
        var valid = record
        valid.summary.distanceM = 123_456
        try FlightLogArchive.write([selection], to: file) { _ in valid }
        let service = FlightLogService(root: root)
        XCTAssertNoThrow(try FlightLogArchive.read(file) { _ in })
        // Change only the summary's distance. Fix both ZIP CRCs so the test
        // reaches summary validation, rather than failing on a corrupt archive.
        var zip = try Data(contentsOf: file)
        let originalField = Data("\"distanceM\":123456".utf8)
        let oversizedField = Data("\"distanceM\":1e+308".utf8)
        XCTAssertEqual(originalField.count, oversizedField.count)
        let field = try XCTUnwrap(zip.range(of: originalField))
        let headerName = Data((record.summary.id + "/record.json").utf8)
        let localName = try XCTUnwrap(zip.range(of: headerName))
        let centralName = try XCTUnwrap(zip.range(of: headerName, options: .backwards))
        let local = localName.lowerBound - 30
        let central = centralName.lowerBound - 46
        let size = zip[(local + 18)..<(local + 22)].reversed().reduce(0) { $0 * 256 + Int($1) }
        zip.replaceSubrange(field, with: oversizedField)
        var crc = UInt32.max
        for byte in zip[localName.upperBound..<(localName.upperBound + size)] {
            crc ^= UInt32(byte)
            for _ in 0..<8 { crc = (crc >> 1) ^ (crc & 1 == 0 ? 0 : 0xedb88320) }
        }
        let checksum = withUnsafeBytes(of: (~crc).littleEndian) { Data($0) }
        zip.replaceSubrange((local + 14)..<(local + 18), with: checksum)
        zip.replaceSubrange((central + 16)..<(central + 20), with: checksum)
        try zip.write(to: file)
        assertLogError("invalid", try service.importTrack(from: file))
        let loaded = try FlightLogStore(directory: directory).list()
        XCTAssertTrue(loaded.isEmpty)
    }

    func testFootprintsCanReadLibrariesWithLegacyOutOfRangeSummaries() throws {
        let store = try FlightLogStore(directory: directory)
        for (distance, duration) in [(1e308, 1e308), (1e308, 1e308), (1200.0, 60.0)] {
            var summary = FlightLogSummary(started: 100)
            summary.distanceM = distance
            summary.duration = duration
            try store.save(.init(summary: summary))
        }
        let service = FlightLogService(root: root)
        let data = try service.library(.init(action: "footprints")).data
        let index = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(index["totalFlights"] as? Int, 3)
        XCTAssertEqual(index["totalDistanceM"] as? Double, 1200)
        XCTAssertEqual(index["totalDuration"] as? Double, 60)
    }

    func testDebriefMarkUsesRealSampleAndRevision() throws {
        let service = FlightLogService(root: root)
        let csv = root.appendingPathComponent("track.csv")
        try "lat,lon,time\n0,179.99,100\n0,-179.99,110".write(to: csv, atomically: true, encoding: .utf8)
        let imported = try JSONDecoder().decode(FlightLogSummary.self, from: service.importTrack(from: csv).data)
        let data = try JSONSerialization.data(withJSONObject: [
            "action": "addMark", "id": imported.id, "revision": imported.revision ?? imported.id,
            "sampleIndex": 1, "markTime": 110, "name": "Landing", "lon": 100
        ])
        let command = try JSONDecoder().decode(FlightLogCommand.self, from: data)
        var invalid = command
        invalid.markTime = 100
        assertLogError("stale", try service.library(invalid))
        invalid.sampleIndex = nil
        invalid.markTime = 111
        assertLogError("invalid", try service.library(invalid))
        _ = try service.library(command)
        assertLogError("stale", try service.library(command))
        let mark = try XCTUnwrap(stored(imported.id).events.last)
        XCTAssertNotNil(mark.markId)
        XCTAssertEqual(mark.text, "Landing")
        XCTAssertEqual(mark.time, 110)
        XCTAssertEqual(mark.lon, -179.99)
    }

    func testClockWindowReplayKeepsPriorEventsAndSourceOrder() throws {
        let service = FlightLogService(root: root)
        let id = try start(service, now: 3600)
        _ = service.ingest(.points([point(3601), point(3602, source: "accessory")]), id: id, now: 3602)
        _ = try service.control(.init(action: "mark", id: id, name: "earlier"), now: 3603)
        _ = service.ingest(.points([point(101), point(103)]), id: id, now: 103)
        _ = service.ingest(.points([point(102, source: "accessory")]), id: id, now: 104)
        let events = try stored(id).events
        XCTAssertEqual(events.prefix(3).map(\.kind), ["source", "mark", "clock"])
        XCTAssertEqual(events.prefix(2).map(\.time), [3602, 3603])
        XCTAssertEqual(events, try page(service, id).record.events)

        // A process interruption seals the existing journal. A late fix in
        // the next acquisition must not erase pre-recovery source changes.
        let restarted = FlightLogService(root: root)
        _ = try restarted.control(.init(action: "resume", id: id), now: 110)
        _ = restarted.ingest(.points([point(111), point(113)]), id: id, now: 113)
        _ = restarted.ingest(.points([point(112, source: "accessory")]), id: id, now: 114)
        let replayed = try stored(id)
        XCTAssertEqual(Array(replayed.events.prefix(events.count)), events)
        XCTAssertEqual(replayed.events.suffix(3).map(\.kind), ["resume", "source", "source"])
        XCTAssertEqual(replayed.events, try page(restarted, id).record.events)
    }

    func testOpenUsesCurrentClockAndFirstLibraryReadRecoversWriter() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        let saved = service.ingest(.points([point(101)]), id: id, now: 101)
        let active = try page(service, id).record.summary
        XCTAssertNil(active.ended)
        XCTAssertGreaterThan(active.duration, saved.active?.duration ?? 0)
        let cold = FlightLogService(root: root)
        let index = try cold.library(.init(action: "list"))
        let list = try XCTUnwrap(JSONSerialization.jsonObject(with: index.data) as? [String: Any])
        XCTAssertEqual(list["activeId"] as? String, id)
        XCTAssertEqual(try page(FlightLogService(root: root), id).record.summary.state, "interrupted")
    }

    func testMinorFutureSkewDoesNotHideFixOrTriggerFalseRollback() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        let next = service.ingest(.points([point(105)]), id: id, now: 101)
        XCTAssertEqual(next.latest?.time, 105)
        _ = try service.control(.init(action: "pause", id: id), now: 102)
        XCTAssertNotEqual(try stored(id).summary.discontinuousTime, true)
    }

    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private var directory: URL { root.appendingPathComponent("FlightLog") }

    override func setUpWithError() throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: root)
    }

    private func point(_ time: Double, source: String = "system", fix: String? = nil) -> FlightLogPoint {
        FlightLogPoint(time: time, lat: 30, lon: 110 + time / 1000, altitudeM: 800, ellipsoidM: 830,
                       horizontalM: 5, verticalM: 8, source: source, fix: fix)
    }

    private func start(_ service: FlightLogService, now: Double = 100, strict: Bool = false) throws -> String {
        try XCTUnwrap(service.control(.init(action: "start"), strict: strict, now: now).active?.id)
    }

    private func page(_ service: FlightLogService, _ id: String, offset: Int = 0,
                      pressureOffset: Int = 0, revision: String? = nil) throws -> FlightLogPage {
        let reply = try service.library(.init(action: "open", id: id, offset: offset,
                                              pressureOffset: pressureOffset, revision: revision))
        return try JSONDecoder().decode(FlightLogPage.self, from: reply.data)
    }

    private func stored(_ id: String) throws -> FlightLogRecord {
        try FlightLogStore(directory: directory).load(id: id)
    }

    private func assertLogError<T>(_ code: String, _ operation: @autoclosure () throws -> T,
                                   file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertThrowsError(try operation(), file: file, line: line) { error in
            XCTAssertEqual((error as? FlightLogError)?.code, code, file: file, line: line)
        }
    }

    func testDelayedVerifiedFixCannotClearNewerReceiverOutage() throws {
        let service = FlightLogService(root: root)
        let id = try start(service, strict: true)
        func verified(_ t: Double) -> FlightLogPoint { point(t, source: "external", fix: "gnss") }
        _ = service.ingest(.points([verified(101)]), id: id, now: 101)
        _ = service.ingest(.points([point(104)]), id: id, now: 104)
        let late = service.ingest(.points([verified(102)]), id: id, now: 105)
        XCTAssertEqual(late.warning, "source")
        _ = try service.control(.init(action: "mark", id: id), now: 106)
        XCTAssertNil(try stored(id).events.last?.lat)
        let fresh = service.ingest(.points([verified(107)]), id: id, now: 107)
        XCTAssertNil(fresh.warning)
        XCTAssertEqual(try stored(id).points.map(\.segment), [1, 1, 2])
    }

    func testLateStrictRejectionSplitsAtMeasurementAndPersists() throws {
        let service = FlightLogService(root: root)
        let id = try start(service, strict: true)
        func valid(_ t: Double) -> FlightLogPoint { point(t, source: "external", fix: "gnss") }
        _ = service.ingest(.points([valid(101), valid(103)]), id: id, now: 103)
        let initial = try page(service, id)
        _ = service.ingest(.points([point(102)]), id: id, now: 104)
        _ = service.ingest(.points([valid(104)]), id: id, now: 104)
        let after = try page(service, id)
        XCTAssertNotEqual(initial.revision, after.revision)
        XCTAssertEqual(after.record.points.map(\.segment), [1, 2, 2])
        XCTAssertEqual(try stored(id).points, after.record.points)
        XCTAssertEqual(try stored(id).raw.map(\.time), [101, 103, 104])
    }

    func testCollidingLiveMarksRejectAmbiguousTimeAndAnnotateByIdentity() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(104)]), id: id, now: 100)
        let first = try service.control(.init(action: "mark", id: id, name: "A"), now: 101)
        let second = try service.control(.init(action: "mark", id: id, name: "B"), now: 102)
        XCTAssertEqual(first.markTime, 104)
        XCTAssertEqual(second.markTime, first.markTime)
        assertLogError("stale", try service.control(.init(action: "annotate", id: id, name: "wrong",
                                                           markTime: 104), now: 103))
        let markId = try XCTUnwrap(first.markId)
        XCTAssertNotEqual(markId, second.markId)
        let command = FlightLogCommand(action: "annotate", id: id, name: "A-note", markTime: 104, markId: markId)
        var wrongID = command
        wrongID.markId = UUID()
        assertLogError("stale", try service.control(wrongID, now: 103))
        _ = service.ingest(.points([point(103, source: "accessory")]), id: id, now: 104)
        _ = try service.control(command, now: 105)
        func marks(_ record: FlightLogRecord) -> [String] { record.events.filter { $0.kind == "mark" }.map(\.text) }
        XCTAssertEqual(marks(try page(service, id).record), ["A-note", "B"])
        XCTAssertEqual(marks(try stored(id)), ["A-note", "B"])
        XCTAssertEqual(try stored(id).events.filter { $0.kind == "mark" }.map(\.sampleIndex), [1, 1])
        let restarted = FlightLogService(root: root)
        _ = try restarted.control(.init(action: "resume", id: id), now: 90)
        _ = try restarted.control(.init(action: "mark", id: id, name: "C"), now: 104)
        var updated = command
        updated.name = "A-final"
        _ = try restarted.control(updated, now: 105)
        _ = try restarted.control(.init(action: "finish", id: id), now: 106)
        let record = try stored(id)
        XCTAssertEqual(marks(record), ["A-final", "B", "C"])
        let selection = FlightLogSelection(id: id, revision: try XCTUnwrap(record.summary.revision))
        let file = try XCTUnwrap(restarted.library(.init(action: "archive", selection: [selection])).file)
        defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        let other = FlightLogService(root: root.appendingPathComponent("migrated"))
        _ = try other.importTrack(from: file)
        let migrated = try page(other, id)
        XCTAssertEqual(migrated.record.events, record.events)
        let target = try XCTUnwrap(record.events.firstIndex { $0.markId == markId })
        let invalid = FlightLogMarkChange(index: target, time: 104, text: nil, markId: second.markId)
        assertLogError("stale", try other.library(.init(action: "edit", id: id, markChanges: [invalid],
                                                        revision: migrated.revision)))
        let edit = FlightLogMarkChange(index: target, time: 104, text: "A-migrated", markId: markId)
        _ = try other.library(.init(action: "edit", id: id, markChanges: [edit], revision: migrated.revision))
        XCTAssertEqual(marks(try page(other, id).record), ["A-migrated", "B", "C"])
    }

    func testArchiveRefusesDuplicateMarkIdsButImportsLegacyEvents() throws {
        let duplicate = FlightLogEvent(time: 100, kind: "mark", text: "A", markId: UUID())
        var record = FlightLogRecord(summary: .init(started: 100), events: [duplicate, duplicate])
        let id = record.summary.id
        let selection = FlightLogSelection(id: id, revision: id)
        let file = root.appendingPathComponent("duplicate.simnavlog")
        assertLogError("invalid", try FlightLogArchive.write([selection], to: file) { _ in record })
        let legacy = root.appendingPathComponent("legacy.simnavlog")
        record.events = [.init(time: 100, kind: "mark", text: "A"), .init(time: 100, kind: "mark", text: "B")]
        try FlightLogArchive.write([selection], to: legacy) { _ in record }
        let service = FlightLogService(root: root)
        _ = try service.importTrack(from: legacy)
        XCTAssertEqual(try stored(id).events, record.events)
        _ = try service.library(.init(action: "edit", id: id, markChanges: [
            .init(index: 0, time: 100, text: "A-note")
        ], revision: id))
        XCTAssertEqual(try stored(id).events.map(\.text), ["A-note", "B"])
    }

    func testAmbiguousLegacyJournalPacketCannotReplaceEitherMark() throws {
        let store = try FlightLogStore(directory: directory)
        let a = FlightLogEvent(time: 100, kind: "mark", text: "A")
        var b = a
        b.text = "B"
        let record = FlightLogRecord(summary: .init(started: 100), events: [a, b])
        try store.save(record)
        var note = a
        note.text = "ambiguous"
        try store.checkpoint(record.summary, batch: .init(annotation: note))
        XCTAssertEqual(try store.load(id: record.summary.id).events, [a, b])
        b.lat = 31
        b.lon = 121
        try store.checkpoint(record.summary, batch: .init(replacementEvents: [a, b]))
        try store.checkpoint(record.summary, batch: .init(annotation: note))
        XCTAssertEqual(try store.load(id: record.summary.id).events, [note, b])
    }

    func testLegacyMarkEditRefusesIndistinguishableTargets() throws {
        let a = FlightLogEvent(time: 100, kind: "mark", text: "A")
        let b = FlightLogEvent(time: 100, kind: "mark", text: "B")
        let record = FlightLogRecord(summary: .init(started: 100), events: [a, b])
        try FlightLogStore(directory: directory).save(record)
        let service = FlightLogService(root: root)
        let id = record.summary.id
        assertLogError("stale", try service.library(.init(action: "edit", id: id, events: [b])))
        XCTAssertEqual(try stored(id).events, [a, b])
    }

    func testExportRejectsMetadataChangedSincePreview() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101)]), id: id, now: 101)
        _ = try service.control(.init(action: "finish", id: id), now: 102)
        let revision = try page(service, id).revision
        let other = FlightLogService(root: root)
        _ = try other.library(.init(action: "edit", id: id, name: "New name", revision: revision))
        var command = FlightLogCommand(action: "export", id: id, options: .init(details: true), revision: revision)
        assertLogError("stale", try service.library(command))
        command.revision = try page(service, id).revision
        let file = try XCTUnwrap(service.library(command).file)
        defer { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        XCTAssertTrue(try String(contentsOf: file, encoding: .utf8).contains("New name"))
    }

    func testEqualTimeMarkDeletionPreservesSurvivorsLocation() throws {
        let service = FlightLogService(root: root)
        let a = FlightLogEvent(time: 100, kind: "mark", text: "A", lat: 11, lon: 22)
        let b = FlightLogEvent(time: 100, kind: "mark", text: "B", lat: 33, lon: 44)
        let record = FlightLogRecord(summary: .init(started: 100), events: [a, b])
        let id = record.summary.id
        try FlightLogStore(directory: directory).save(record)
        _ = try service.library(.init(action: "edit", id: id, events: [b]))
        XCTAssertEqual(try stored(id).events, [b])
    }

    func testIndexedMarkEditsAreCompactAtomicAndRevisionBound() throws {
        let service = FlightLogService(root: root)
        let a = FlightLogEvent(time: 100, kind: "mark", text: "A", lat: 11, lon: 22)
        let b = FlightLogEvent(time: 100, kind: "mark", text: "B", lat: 33, lon: 44)
        let record = FlightLogRecord(summary: .init(started: 100), events: [a, b])
        let id = record.summary.id
        try FlightLogStore(directory: directory).save(record)
        let bad = FlightLogCommand(action: "edit", id: id, markChanges: [
            .init(index: 1, time: 100, text: nil), .init(index: 3, time: 100, text: "C")
        ], revision: id)
        assertLogError("stale", try service.library(bad))
        XCTAssertEqual(try stored(id).events, [a, b])
        let edit = FlightLogCommand(action: "edit", id: id, markChanges: [
            .init(index: 0, time: 100, text: nil), .init(index: 1, time: 100, text: "C")
        ], revision: id)
        _ = try service.library(edit)
        var renamed = b
        renamed.text = "C"
        XCTAssertEqual(try stored(id).events, [renamed])
        assertLogError("stale", try service.library(edit))
    }

    func testFootprintsKeepSingletonsAndUntimedLabel() throws {
        let database = try FlightLogStore(directory: directory)
        for n in 1...2 {
            let points = (1...n).map { FlightLogPoint(time: 0, lat: 0, lon: Double($0), quality: "untimed", segment: 1) }
            try database.save(.init(summary: .init(started: 0, count: n, untimed: true), points: points))
        }
        let service = FlightLogService(root: root)
        let reply = try service.library(.init(action: "footprints"))
        let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: reply.data) as? [String: Any])
        let tracks = try XCTUnwrap(obj["tracks"] as? [[String: Any]])
        XCTAssertEqual(tracks.count, 2)
        XCTAssertEqual(tracks.first?["untimed"] as? Bool, true)
        XCTAssertEqual(obj["totalFlights"] as? Int, 2)
    }

    func testLegacyUnsegmentedPauseAndLossAreNotDrawnAsContinuousFootprint() throws {
        var points = (100...106).map { point(Double($0)) }
        for index in points.indices { points[index].segment = 1 }
        let record = FlightLogRecord(summary: .init(started: 100, ended: 106, count: 7, segments: 1), points: points,
                                     events: [.init(time: 101, kind: "pause"), .init(time: 102, kind: "resume"),
                                              .init(time: 104.5, kind: "interruption", text: "locationUnknown")])
        let store = try FlightLogStore(directory: directory)
        try store.save(record)
        XCTAssertEqual(try store.footprint(id: record.summary.id).map(\.count), [2, 3, 2])
        XCTAssertEqual(try store.load(id: record.summary.id), record)
        var imported = record
        FlightLogAnalysis.summarize(&imported)
        XCTAssertEqual(imported.points.map(\.segment), [1, 1, 2, 2, 2, 3, 3])
        XCTAssertEqual(imported.summary.covered, 4)
    }

    func testFootprintReplaysOutOfOrderFixesAndExcludesInvalidSamples() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        var rejected = point(105)
        rejected.horizontalM = 900
        _ = service.ingest(.points([point(101), point(103), rejected]), id: id, now: 105)
        _ = service.ingest(.points([point(102, source: "accessory")]), id: id, now: 106)
        _ = try service.control(.init(action: "finish", id: id), now: 107)
        let database = try FlightLogStore(directory: directory)
        let paths = try database.footprint(id: id)
        XCTAssertEqual(paths.map(\.count), [1, 1, 1])
        XCTAssertEqual(paths, FlightLogAnalysis.simplifyTrack(try stored(id).points))
    }

    func testFootprintStreamsImportedPacketsWithoutIntroducingChunkBreaks() throws {
        let database = try FlightLogStore(directory: directory)
        var record = FlightLogRecord(summary: .init(started: 0))
        for index in 0..<86400 {
            var point = point(Double(index))
            point.lon = 120 + Double(index) / 10000
            point.segment = index < 4096 ? 1 : index == 4096 ? 2 : 3
            record.points.append(point)
        }
        record.raw = record.points
        record.pressure = (0..<8640).map { .init(time: Double($0 * 10), hPa: 900) }
        FlightLogAnalysis.summarize(&record)
        try database.saveImport(record)
        let paths = try database.footprint(id: record.summary.id)
        XCTAssertEqual(paths.map(\.count), [2, 1, 2])
        XCTAssertEqual(paths, FlightLogAnalysis.simplifyTrack(record.points))
    }

    func testIncrementalActiveStatsIncludeNewMotion() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101)]), id: id, now: 101)
        let first = try page(service, id)
        _ = service.ingest(.points([point(102)]), id: id, now: 102)
        let data = try service.library(.init(action: "open", id: id, offset: 1, eventCount: 0,
                                             segmentCount: 1, revision: first.revision))
        let update = try JSONDecoder().decode(FlightLogPage.self, from: data.data)
        XCTAssertNotNil(update.phases?.avgGroundSpeedMps)
    }

    func testDiscardInvalidatesLibraryCacheAfterRejectedDeleteOfActiveLog() throws {
        let service = FlightLogService(root: root)
        let discarded = try start(service)
        _ = try service.control(.init(action: "mark", id: discarded, name: "Discard me"), now: 101)
        assertLogError("active", try service.library(.init(action: "delete", id: discarded)))
        XCTAssertNil(try service.control(.init(action: "discard", id: discarded), now: 102).active)
        assertLogError("missing", try stored(discarded))
        assertLogError("missing", try page(service, discarded))
    }

    func testCommittedResumeIsTheRecoveryEndpointUntilNextFix() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101)]), id: id, now: 101)
        _ = try service.control(.init(action: "pause", id: id), now: 104)
        _ = try service.control(.init(action: "resume", id: id), now: 900)
        let next = FlightLogService(root: root)
        _ = try next.control(.init(action: "finish", id: id), now: 1000)
        XCTAssertEqual(try stored(id).summary.ended, 900)
    }

    func testPauseDoesNotHideWaitingAfterResume() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(100), point(101)]), id: id, now: 101)
        _ = try service.control(.init(action: "pause", id: id), now: 104)
        _ = try service.control(.init(action: "resume", id: id), now: 124)
        _ = service.ingest(.points([point(749)]), id: id, now: 749)
        _ = try service.control(.init(action: "finish", id: id), now: 750)
        let result = try page(service, id)
        XCTAssertEqual(result.timing?.gaps.count, 1)
        XCTAssertEqual(result.timing?.gaps.first?.start, 124)
        XCTAssertEqual(result.timing?.longest, 625)
        XCTAssertEqual(try stored(id).summary.longestGap, 625)
    }

    func testClockRollbackAcceptsNewMeasurementsWithoutUsingPreviousFix() throws {
        let service = FlightLogService(root: root)
        let id = try start(service, now: 3600)
        _ = service.ingest(.points([point(3601)]), id: id, now: 3601)
        for i in 2...121 {
            let time = Double(i)
            let state = service.ingest(.points([point(time)]), id: id, now: time)
            XCTAssertEqual(state.latest?.time, time)
        }
        let saved = try stored(id)
        XCTAssertEqual(saved.points.count, 121)
        XCTAssertEqual(saved.summary.segments, 2)
        XCTAssertEqual(saved.events.map(\.kind), ["clock"])
    }

    func testColdDeleteChecksRevisionWithoutDecodingSamples() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101)]), id: id, now: 101)
        _ = try service.control(.init(action: "finish", id: id), now: 102)
        let revision = try XCTUnwrap(stored(id).summary.revision)
        // Make reading a sample observable without relying on a timing threshold.
        // The finished summary, revision and foreign keys are still intact.
        var connection: OpaquePointer?
        let path = directory.appendingPathComponent("log.sqlite").path
        guard sqlite3_open_v2(path, &connection, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK, let connection else {
            return XCTFail("Could not open the synthetic log.")
        }
        defer { sqlite3_close(connection) }
        XCTAssertEqual(sqlite3_exec(connection, "UPDATE samples SET packet=x'21'", nil, nil, nil), SQLITE_OK)
        XCTAssertThrowsError(try stored(id))
        let cold = FlightLogService(root: root)
        assertLogError("stale", try cold.library(.init(action: "delete", id: id, revision: id)))
        XCTAssertEqual(try FlightLogStore(directory: directory).summary(id: id).revision, revision)
        _ = try cold.library(.init(action: "delete", id: id, revision: revision))
        assertLogError("missing", try stored(id))
    }

    func testStoredEditsRejectStaleWritersAndDeletedRecordsCannotReappear() throws {
        let first = FlightLogService(root: root)
        let second = FlightLogService(root: root)
        let id = try start(first)
        _ = try first.control(.init(action: "mark", id: id, name: "A"), now: 101)
        _ = try first.control(.init(action: "finish", id: id), now: 102)
        let version = try page(second, id).revision
        _ = try first.library(.init(action: "edit", id: id, events: [.init(time: 101, kind: "mark", text: "A1")], revision: version))
        let stale = FlightLogCommand(action: "edit", id: id, name: "Undo", revision: version)
        assertLogError("stale", try second.library(stale))
        XCTAssertEqual(try page(second, id).record.events.first?.text, "A1")
        _ = try first.library(.init(action: "delete", id: id))
        assertLogError("missing", try page(second, id))
        assertLogError("missing", try second.library(stale))
    }

    func testLateAccessoryFixRebuildsBothSourceChanges() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101), point(103)]), id: id, now: 103)
        _ = service.ingest(.points([point(102, source: "accessory")]), id: id, now: 104)
        let saved = try stored(id)
        XCTAssertEqual(saved.events.map(\.text), ["accessory", "system"])
        XCTAssertEqual(saved.events.map(\.time), [102, 103])
        XCTAssertEqual(try page(service, id).record.events, saved.events)
    }

    func testStrictMixedBatchKeepsBothVerifiedRuns() throws {
        let service = FlightLogService(root: root)
        let id = try start(service, strict: true)
        let samples = [point(101, source: "external", fix: "gnss"),
                       point(102, source: "external", fix: "estimated"),
                       point(103, source: "external", fix: "rtk")]
        _ = service.ingest(.points(samples), id: id, now: 105)
        let saved = try stored(id)
        XCTAssertEqual(saved.points.map(\.time), [101, 103])
        XCTAssertEqual(saved.points.map(\.segment), [1, 2])
        XCTAssertEqual(saved.raw.map(\.time), [101, 103])
        XCTAssertEqual(saved.events.last?.text, "source")
    }

    func testWaitingForFirstFixAllowsSavingTimeOnlyMarks() throws {
        let service = FlightLogService(root: root)
        XCTAssertNil(try service.status().active)
        let invalid = FlightLogCommand(action: "start", plan: [.init(lat: 91, lon: 10)])
        assertLogError("invalid", try service.control(invalid, now: 109))
        let id = try start(service, now: 110)
        assertLogError("active", try service.control(.init(action: "start"), now: 111))
        let waiting = service.ingest(.points([point(109), point(120)]), id: id, now: 111)
        XCTAssertEqual(waiting.active?.state, "recording")
        XCTAssertNil(waiting.latest)
        _ = try service.control(.init(action: "mark", id: id, name: "Boarding"), now: 112)
        let finished = try service.control(.init(action: "finish", id: id), now: 113)
        XCTAssertNil(finished.active)
        XCTAssertEqual(finished.openLog, id)
        let record = try stored(id)
        XCTAssertEqual(record.summary.state, "finished")
        XCTAssertEqual(record.summary.count, 0)
        XCTAssertTrue(record.raw.isEmpty)
        XCTAssertTrue(record.points.isEmpty)
        let markId = try XCTUnwrap(record.events.first?.markId)
        XCTAssertEqual(record.events, [.init(time: 112, kind: "mark", text: "Boarding", markId: markId)])
    }

    func testPauseAndInterruptionRejectCachedFixesAndBreakContinuity() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101)]), id: id, now: 101)
        assertLogError("invalid", try service.control(.init(action: "discard", id: id), now: 102))
        let pause = FlightLogCommand(action: "pause", id: id)
        let paused = try service.control(pause, now: 102)
        XCTAssertEqual(paused.active?.state, "paused")
        assertLogError("stale", try service.control(pause, now: 103))
        XCTAssertEqual(service.ingest(.points([point(103)]), id: id, now: 103).active, paused.active)
        assertLogError("source", try service.control(.init(action: "resume", id: id), strict: true, now: 104))
        let resumed = try service.control(.init(action: "resume", id: id), now: 104)
        XCTAssertNil(resumed.latest)
        XCTAssertNil(service.ingest(.points([point(103)]), id: id, now: 104).latest)
        _ = service.ingest(.points([point(103), point(105)]), id: id, now: 105)
        let interrupted = service.ingest(.interruption("permission"), id: id, now: 106)
        XCTAssertEqual(interrupted.warning, "permission")
        _ = try service.control(.init(action: "mark", id: id, name: "Gap"), now: 107)
        let recovered = service.ingest(.points([point(105.5), point(108)]), id: id, now: 108)
        XCTAssertNil(recovered.warning)
        let finalPause = try service.control(pause, now: 109)
        _ = try service.control(.init(action: "finish", id: id), now: 200)

        let record = try stored(id)
        XCTAssertEqual(record.raw.map(\.time), [101, 105, 108])
        XCTAssertEqual(record.points.map(\.segment), [1, 2, 3])
        XCTAssertEqual(record.summary.distanceM, 0)
        XCTAssertEqual(record.summary.duration, finalPause.active?.duration)
        XCTAssertEqual(record.summary.ended, 109)
        XCTAssertEqual(record.events.map(\.kind), ["pause", "resume", "interruption", "mark", "pause"])
        let mark = try XCTUnwrap(record.events.first { $0.kind == "mark" })
        XCTAssertEqual(mark, .init(time: 107, kind: "mark", text: "Gap", markId: try XCTUnwrap(mark.markId)))
    }

    func testMarkIsDurableBeforeTypingAndAnnotationKeepsOriginalTimeAndPosition() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101)]), id: id, now: 101)
        let mark = try service.control(.init(action: "mark", id: id), now: 102)
        let first = try XCTUnwrap(stored(id).events.first)
        XCTAssertEqual(first.time, mark.markTime)
        XCTAssertEqual(first.lon, point(101).lon)
        _ = service.ingest(.points([point(110)]), id: id, now: 110)
        assertLogError("stale", try service.control(.init(action: "annotate", id: id, name: "Taxi", markTime: 111), now: 115))
        _ = try service.control(.init(action: "annotate", id: id, name: "Taxi", markTime: mark.markTime), now: 115)
        var updated = first
        updated.text = "Taxi"
        XCTAssertEqual(try stored(id).events, [updated])
        XCTAssertEqual(try page(service, id).record.events, [updated])
    }

    func testInterleavedReadersKeepOffsetsAndPlanSnapshotAfterMetadataUpdate() throws {
        let service = FlightLogService(root: root)
        let plan = (0..<10000).map { FlightLogCoordinate(lat: 30, lon: Double($0) / 100) }
        let state = try service.control(.init(action: "start", plan: plan), now: 100)
        let id = try XCTUnwrap(state.active?.id)
        XCTAssertEqual(state.active?.plan, [])
        _ = service.ingest(.points([point(101), point(102)]), id: id, now: 102)
        _ = try service.control(.init(action: "finish", id: id), now: 103)
        _ = try service.library(.init(action: "edit", id: id, name: "Trip", favorite: true))
        let first = try page(service, id)
        let other = try start(service, now: 104)
        _ = try service.control(.init(action: "finish", id: other), now: 105)
        _ = try page(service, other)
        let tail = try page(service, id, offset: 1, revision: first.revision)
        XCTAssertEqual(tail.revision, first.revision)
        XCTAssertEqual(tail.offset, 1)
        XCTAssertEqual(tail.record.points.map(\.time), [102])
        XCTAssertEqual(tail.record.summary.plan, [])
        let summary = try stored(id).summary
        XCTAssertTrue(summary.favorite)
        XCTAssertEqual(summary.name, "Trip")
        XCTAssertEqual(summary.plan, plan)
    }

    func testReopeningSQLiteRequiresExplicitContinuationWithoutBridgingOrReplayingFixes() throws {
        let id: String
        do {
            let service = FlightLogService(root: root)
            id = try start(service)
            _ = service.ingest(.points([point(102), point(101)]), id: id, now: 102)
            _ = try service.control(.init(action: "mark", id: id, name: "Taxi"), now: 102.5)
        }

        let reopened = FlightLogService(root: root)
        let recovered = try reopened.status(includeBytes: true)
        XCTAssertGreaterThan(recovered.bytes, 0)
        XCTAssertEqual(recovered.active?.id, id)
        XCTAssertEqual(recovered.active?.state, "interrupted")
        XCTAssertEqual(recovered.latest?.time, 102)
        XCTAssertEqual(reopened.ingest(.points([point(103)]), id: id, now: 103).active, recovered.active)
        assertLogError("active", try reopened.control(.init(action: "start"), now: 103))
        _ = try reopened.control(.init(action: "resume", id: id), now: 104)
        _ = reopened.ingest(.points([point(102), point(103), point(105), point(106)]), id: id, now: 106)
        _ = try reopened.control(.init(action: "finish", id: id), now: 107)

        let saved = try stored(id)
        XCTAssertEqual(saved.points.map(\.time), [101, 102, 105, 106])
        XCTAssertEqual(saved.raw.count, 4)
        XCTAssertEqual(saved.points.map(\.segment), [1, 1, 2, 2])
        XCTAssertEqual(saved.events.map(\.kind), ["mark", "resume"])
        XCTAssertEqual(saved.summary.count, 4)
        XCTAssertEqual(saved.summary.covered, 2)
        XCTAssertEqual(saved.summary.longestGap, 3)
        XCTAssertEqual(saved.summary.distanceM, try XCTUnwrap(recovered.active).distanceM * 2, accuracy: 0.001)
        let reader = FlightLogService(root: root)
        XCTAssertNil(try reader.status().active)
        XCTAssertEqual(try page(reader, id).record.points, saved.points)
    }

    func testReplayedLastFixAtTheExactResumeBoundaryIsNotANewMeasurement() throws {
        let id: String
        let last = point(102)
        do {
            let service = FlightLogService(root: root)
            id = try start(service)
            _ = service.ingest(.points([last]), id: id, now: 102)
        }
        // A coarse receiver clock can repeat the last committed fix on reconnect.
        let reopened = FlightLogService(root: root)
        _ = try reopened.control(.init(action: "resume", id: id), now: last.time)
        _ = reopened.ingest(.points([last, point(103)]), id: id, now: 103)
        _ = try reopened.control(.init(action: "finish", id: id), now: 104)
        let saved = try stored(id)
        XCTAssertEqual(saved.points.map(\.time), [102, 103])
        XCTAssertEqual(saved.points.map(\.segment), [1, 2])
        XCTAssertEqual(saved.summary.count, 2)
        XCTAssertEqual(saved.summary.distanceM, 0)
    }

    func testPressureIsAnIndependentSeriesAndNeverFillsMissingHeight() throws {
        let service = FlightLogService(root: root)
        var missing = point(102)
        missing.verticalM = 0
        let positions = [point(101), missing, point(103)]
        let baselineID = try start(service)
        _ = service.ingest(.points(positions), id: baselineID, now: 103)
        _ = try service.control(.init(action: "finish", id: baselineID), now: 104)
        let baseline = try stored(baselineID)

        let id = try start(service)
        // Core Motion may timestamp its initial packet slightly before the
        // start callback. A stale sample, or one from a pause, is not valid.
        _ = service.ingest(.pressure(.init(time: 98.9, hPa: 950)), id: id, now: 100)
        let first = FlightLogPressure(time: 99.5, hPa: 990, relativeM: 0)
        let second = FlightLogPressure(time: 102.5, hPa: 800, relativeM: 2_000)
        XCTAssertNil(service.ingest(.pressure(first), id: id, now: 101).latest)
        _ = service.ingest(.points(positions), id: id, now: 103)
        for reading in [second, second, first, .init(time: 103, hPa: -1), .init(time: 103, hPa: .nan)] {
            let state = service.ingest(.pressure(reading), id: id, now: 103)
            XCTAssertNil(state.warning)
            XCTAssertEqual(state.latest, baseline.points.last)
        }
        _ = try service.control(.init(action: "finish", id: id), now: 104)
        let saved = try stored(id)
        XCTAssertEqual(saved.pressure, [first, second])
        XCTAssertEqual(saved.points, baseline.points)
        XCTAssertEqual(saved.points.map(\.altitudeM), [800, nil, 800])
        XCTAssertEqual(saved.summary.maxAltitudeM, 800)
        XCTAssertEqual(saved.summary.altitudeCovered, 0)
        XCTAssertEqual(saved.summary.distanceM, baseline.summary.distanceM)
    }

    func testCSVExportIncludesIndependentCabinReadingsOnlyOnRequest() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101), point(102)]), id: id, now: 102)
        let cabin = FlightLogPressure(time: 101.5, hPa: 901.25, relativeM: 12.5)
        _ = service.ingest(.pressure(cabin), id: id, now: 102)
        _ = try service.control(.init(action: "finish", id: id), now: 103)

        func csv(_ options: FlightLogExportOptions) throws -> [Substring] {
            let reply = try service.library(.init(action: "export", id: id, options: options))
            let url = try XCTUnwrap(reply.file)
            defer { try? FileManager.default.removeItem(at: url) }
            return try String(contentsOf: url, encoding: .utf8).split(whereSeparator: \.isNewline)
        }
        let standard = try csv(.init(format: "csv"))
        XCTAssertEqual(standard.count, 3)
        XCTAssertFalse(standard.contains { $0.contains("pressure") })
        let detailed = try csv(.init(format: "csv", pressure: true))
        XCTAssertEqual(detailed.count, 4)
        let reading = try XCTUnwrap(detailed.first { $0.contains(",pressure,") })
        XCTAssertTrue(reading.hasSuffix(",901.25,12.5"))
        let clipped = try csv(.init(format: "csv", from: 102, pressure: true))
        XCTAssertEqual(clipped.count, 2)
        XCTAssertFalse(clipped.contains { $0.contains(",pressure,") })
        XCTAssertEqual(try stored(id).pressure, [cabin])
    }

    func testStrictReceiverCannotFallBackToSystemOrAccessoryAfterRelaunch() throws {
        let id: String
        do {
            let service = FlightLogService(root: root)
            id = try start(service, strict: true)
            _ = service.ingest(.points([point(101, source: "external", fix: "gnss")]), id: id, now: 101)
        }
        let service = FlightLogService(root: root)
        let resume = FlightLogCommand(action: "resume", id: id)
        assertLogError("source", try service.control(resume, now: 102))
        _ = try service.control(resume, strict: true, now: 102)
        _ = service.ingest(.points([point(103, source: "external", fix: "gnss")]), id: id, now: 103)
        for sample in [point(104), point(105, source: "accessory")] {
            let rejected = service.ingest(.points([sample]), id: id, now: sample.time)
            XCTAssertEqual(rejected.warning, "source")
            XCTAssertEqual(rejected.latest?.time, 103)
        }
        let accepted = service.ingest(.points([point(106, source: "external", fix: "gnss")]), id: id, now: 106)
        XCTAssertNil(accepted.warning)
        _ = try service.control(.init(action: "finish", id: id), now: 107)
        let saved = try stored(id)
        XCTAssertEqual(saved.points.map(\.time), [101, 103, 106])
        XCTAssertEqual(saved.points.map(\.segment), [1, 2, 3])
        XCTAssertTrue(saved.points.allSatisfy { $0.source == "external" })
        XCTAssertTrue(saved.events.contains { $0.kind == "interruption" && $0.text == "source" })
    }

    func testSystemAccessorySwitchIsRecordedWithoutClaimingVerifiedGNSS() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101)]), id: id, now: 101)
        _ = service.ingest(.points([point(102, source: "accessory")]), id: id, now: 102)
        _ = service.ingest(.points([point(103)]), id: id, now: 103)
        let saved = try stored(id)
        XCTAssertEqual(saved.points.map(\.source), ["system", "accessory", "system"])
        XCTAssertEqual(saved.points.map(\.segment), [1, 2, 3])
        XCTAssertEqual(saved.events, [
            .init(time: 102, kind: "source", text: "accessory"),
            .init(time: 103, kind: "source", text: "system")
        ])
    }

    func testRepeatedOpenKeepsPhaseSummaryBoundToSavedSnapshot() throws {
        let service = FlightLogService(root: root)
        let store = try FlightLogStore(directory: directory)
        var record = FlightLogRecord(summary: .init(started: 100), points: [point(100), point(101)])
        FlightLogAnalysis.summarize(&record)
        try store.save(record)
        let id = record.summary.id
        let first = try page(service, id)
        XCTAssertEqual(first.phases, FlightLogPhaseSummary.analyze(record))
        XCTAssertEqual(try page(service, id).phases, first.phases)
        XCTAssertNil(try page(service, id, offset: 1, revision: first.revision).phases)
        _ = try service.library(.init(action: "delete", id: id, revision: first.revision))
        // A legacy, unversioned record can be reimported under the same UUID.
        record.points[1].lon += 0.001
        FlightLogAnalysis.summarize(&record)
        try store.save(record)
        let replacement = try page(service, id)
        XCTAssertNotEqual(replacement.phases, first.phases)
        XCTAssertEqual(replacement.phases, FlightLogPhaseSummary.analyze(record))
        service.releaseCaches()
        XCTAssertEqual(try page(service, id).phases, replacement.phases)
    }

    func testPagedOpenAdvancesPositionAndPressureCursorsIndependently() throws {
        let plan = [FlightLogCoordinate(lat: 30, lon: 110)]
        var record = FlightLogRecord(summary: .init(started: 100, plan: plan))
        record.points = (0...4096).map { point(100 + Double($0)) }
        record.pressure = (0...4097).map { .init(time: 100.5 + Double($0), hPa: 900) }
        FlightLogAnalysis.summarize(&record)
        try FlightLogStore(directory: directory).save(record)
        let service = FlightLogService(root: root)
        let id = record.summary.id
        let first = try page(service, id)
        XCTAssertEqual(first.record.points.count, 4096)
        XCTAssertEqual(first.record.pressure.count, 4096)
        XCTAssertEqual(first.record.summary.plan, plan)
        XCTAssertTrue(first.hasMore)
        let tail = try page(service, id, offset: 4096, pressureOffset: 4096, revision: first.revision)
        XCTAssertEqual(tail.record.points, Array(record.points.suffix(1)))
        XCTAssertEqual(tail.record.pressure, Array(record.pressure.suffix(2)))
        XCTAssertTrue(tail.record.summary.plan.isEmpty)
        XCTAssertFalse(tail.hasMore)
        let pressureOnly = try page(service, id, offset: 4097, pressureOffset: 0, revision: first.revision)
        XCTAssertTrue(pressureOnly.record.points.isEmpty)
        XCTAssertTrue(pressureOnly.hasMore)
    }

    func testLateFixInvalidatesBothCursorsButAppendOnlyUpdatesRemainIncremental() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101), point(103)]), id: id, now: 103)
        _ = service.ingest(.pressure(.init(time: 101.5, hPa: 900)), id: id, now: 103)
        let first = try page(service, id)
        _ = service.ingest(.points([point(104)]), id: id, now: 104)
        _ = service.ingest(.pressure(.init(time: 103.5, hPa: 899)), id: id, now: 104)
        let delta = try page(service, id, offset: 2, pressureOffset: 1, revision: first.revision)
        XCTAssertEqual(delta.revision, first.revision)
        XCTAssertEqual(delta.record.points.map(\.time), [104])
        XCTAssertEqual(delta.record.pressure.map(\.time), [103.5])

        let updated = service.ingest(.points([point(102)]), id: id, now: 105)
        XCTAssertEqual(updated.latest?.time, 104)
        let reset = try page(service, id, offset: 3, pressureOffset: 2, revision: first.revision)
        XCTAssertNotEqual(reset.revision, first.revision)
        XCTAssertEqual(reset.offset, 0)
        XCTAssertEqual(reset.pressureOffset, 0)
        XCTAssertEqual(reset.record.points.map(\.time), [101, 102, 103, 104])
        XCTAssertEqual(reset.record.pressure.map(\.time), [101.5, 103.5])
        XCTAssertTrue(reset.record.raw.isEmpty)
        XCTAssertEqual(try stored(id).points, reset.record.points)
    }

    func testStaleCallbacksAndCommandsCannotAffectAnotherSession() throws {
        let service = FlightLogService(root: root)
        let old = try start(service)
        _ = service.ingest(.points([point(101)]), id: old, now: 101)
        _ = try service.control(.init(action: "finish", id: old), now: 102)
        let previous = try page(service, old)
        let current = try start(service, now: 103)
        _ = service.ingest(.points([point(104)]), id: current, now: 104)
        _ = service.ingest(.points([point(105)]), id: old, now: 105)
        _ = service.ingest(.pressure(.init(time: 105, hPa: 800)), id: old, now: 105)
        _ = service.ingest(.interruption("late"), id: old, now: 105)
        assertLogError("stale", try service.control(.init(action: "finish", id: old), now: 106))
        assertLogError("stale", try service.control(.init(action: "mark"), now: 106))
        for action in ["edit", "delete", "export"] {
            assertLogError("active", try service.library(.init(action: action, id: current, options: .init())))
        }
        let snapshot = try page(service, current, offset: 1, revision: previous.revision)
        XCTAssertNotEqual(snapshot.revision, previous.revision)
        XCTAssertEqual(snapshot.offset, 0)
        XCTAssertEqual(snapshot.record.points.map(\.time), [104])
        XCTAssertTrue(snapshot.record.pressure.isEmpty)
        XCTAssertTrue(snapshot.record.events.isEmpty)
        XCTAssertEqual(try service.status().active?.id, current)
        XCTAssertEqual(try stored(old).points, previous.record.points)
    }

    func testFailedCheckpointRollsBackAndRetriesThePendingBatchExactlyOnce() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = service.ingest(.points([point(101)]), id: id, now: 101)
        let committed = try stored(id)

        // Fail between the journal INSERT and summary UPDATE, not before the transaction.
        var db: OpaquePointer?
        let path = directory.appendingPathComponent("log.sqlite").path
        guard sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK, let db else {
            return XCTFail("Could not open the test log for fault injection.")
        }
        defer { sqlite3_close(db) }
        let trigger = """
            CREATE TRIGGER fail_summary BEFORE UPDATE OF summary ON flights
            BEGIN SELECT RAISE(ABORT, 'injected checkpoint failure'); END;
            """
        guard sqlite3_exec(db, trigger, nil, nil, nil) == SQLITE_OK else {
            return XCTFail(String(cString: sqlite3_errmsg(db)))
        }
        assertLogError("storage", try service.control(.init(action: "mark", id: id), now: 101.5))
        XCTAssertTrue(try page(service, id).record.events.isEmpty)
        let failure = service.ingest(.points([point(102), point(103)]), id: id, now: 103)
        XCTAssertEqual(failure.active?.state, "interrupted")
        XCTAssertEqual(failure.warning, "storage")
        _ = service.ingest(.points([point(104)]), id: id, now: 104)
        assertLogError("storage", try service.control(.init(action: "finish", id: id), now: 105))
        XCTAssertEqual(try stored(id), committed)
        XCTAssertEqual(try service.status().warning, "storage")

        XCTAssertEqual(sqlite3_exec(db, "DROP TRIGGER fail_summary", nil, nil, nil), SQLITE_OK)
        let resumed = try service.control(.init(action: "resume", id: id), now: 106)
        XCTAssertNil(resumed.warning)
        _ = service.ingest(.points([point(107)]), id: id, now: 107)
        _ = try service.control(.init(action: "finish", id: id), now: 108)
        let saved = try stored(id)
        XCTAssertEqual(saved.summary.state, "finished")
        XCTAssertEqual(saved.summary.count, 4)
        XCTAssertEqual(saved.raw.map(\.time), [101, 102, 103, 107])
        XCTAssertEqual(saved.points.map(\.segment), [1, 1, 1, 2])
        XCTAssertEqual(saved.events.map(\.kind), ["resume"])
    }

    func testSavedMarkEditsCanRenameAndRemoveButNotRelocateOrInventEvents() throws {
        let service = FlightLogService(root: root)
        let id = try start(service)
        _ = try service.control(.init(action: "mark", id: id, name: "Remove"), now: 101)
        _ = service.ingest(.points([point(102)]), id: id, now: 102)
        _ = try service.control(.init(action: "mark", id: id, name: "Keep"), now: 103)
        _ = try service.control(.init(action: "pause", id: id), now: 104)
        _ = try service.control(.init(action: "finish", id: id), now: 105)
        let original = try stored(id)
        let before = try page(service, id)
        let invented = FlightLogEvent(time: 102.5, kind: "mark", text: "Invented")
        assertLogError("stale", try service.library(.init(action: "edit", id: id, name: "Rejected", events: [invented])))
        XCTAssertEqual(try stored(id), original)
        XCTAssertEqual(try page(service, id).record, before.record)

        let renamed = FlightLogEvent(time: 103, kind: "mark", text: "Takeoff", lat: 0, lon: 0)
        _ = try service.library(.init(action: "edit", id: id, name: "Trip", favorite: true,
                                      events: [renamed, .init(time: 104, kind: "resume")]))
        let edited = try page(service, id, offset: 1, revision: before.revision)
        XCTAssertNotEqual(edited.revision, before.revision)
        XCTAssertEqual(edited.offset, 0)
        let saved = try stored(id)
        XCTAssertEqual(saved.summary.name, "Trip")
        XCTAssertTrue(saved.summary.favorite)
        XCTAssertEqual(saved.points, original.points)
        XCTAssertEqual(saved.raw, original.raw)
        let position = try XCTUnwrap(original.points.first)
        XCTAssertEqual(saved.events, [
            .init(time: 103, kind: "mark", text: "Takeoff", lat: position.lat, lon: position.lon,
                  positionTime: position.time, sampleIndex: 0, markId: original.events[1].markId),
            .init(time: 104, kind: "pause")
        ])
        XCTAssertEqual(edited.record.events, saved.events)
    }

    func testLibraryImportsAndReexportsSegmentedGPXWithoutMutatingTheOriginal() throws {
        let service = FlightLogService(root: root)
        let empty = root.appendingPathComponent("empty.gpx")
        try Data().write(to: empty)
        assertLogError("size", try service.importGPX(from: empty))
        let input = root.appendingPathComponent("trip.gpx")
        let gpx = """
            <gpx version="1.1" creator="Fixture" xmlns="http://www.topografix.com/GPX/1/1">
              <trk><trkseg>
                <trkpt lat="30" lon="110"><ele>-2</ele><time>2026-01-02T00:00:00.250Z</time></trkpt>
                <trkpt lat="30" lon="110.001"><time>2026-01-02T00:00:01.250Z</time></trkpt>
              </trkseg><trkseg>
                <trkpt lat="30" lon="110.002"><ele>0</ele><time>2026-01-02T00:00:02.250Z</time></trkpt>
              </trkseg></trk>
            </gpx>
            """
        try Data(gpx.utf8).write(to: input)
        let imported = try service.importGPX(from: input)
        let summary = try JSONDecoder().decode(FlightLogSummary.self, from: imported.data)
        XCTAssertEqual(summary.state, "finished")
        XCTAssertEqual(summary.count, 3)
        XCTAssertEqual(summary.segments, 2)
        let original = try stored(summary.id)
        XCTAssertEqual(original.points.map(\.segment), [1, 1, 2])
        XCTAssertEqual(original.points.map(\.altitudeM), [-2, nil, 0])
        XCTAssertEqual(original.points.first?.time, 1_767_312_000.25)
        let export = try service.library(.init(action: "export", id: summary.id, options: .init(format: "gpx")))
        let file = try XCTUnwrap(export.file)
        defer { try? FileManager.default.removeItem(at: file) }
        let copy = try JSONDecoder().decode(FlightLogSummary.self, from: service.importGPX(from: file).data)
        XCTAssertNotEqual(copy.id, summary.id)
        let reloaded = try stored(copy.id)
        XCTAssertEqual(reloaded.points.map(\.segment), original.points.map(\.segment))
        XCTAssertEqual(reloaded.points.map(\.time), original.points.map(\.time))
        XCTAssertEqual(reloaded.points.map(\.altitudeM), original.points.map(\.altitudeM))
        _ = try service.library(.init(action: "delete", id: copy.id))
        assertLogError("missing", try page(service, copy.id))
        XCTAssertEqual(try stored(summary.id), original)
    }
}
