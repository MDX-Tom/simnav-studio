import Foundation
import XCTest
@testable import SimNavCore

final class FlightLogExchangeTests: XCTestCase {
    func testGPXTimestampRoundsUnrepresentableFractionsToEpoch() throws {
        for time in [-1e-20, 1e-30, -0.00000125, 0.00000125] {
            let record = FlightLogRecord(summary: .init(started: time), points: [
                .init(time: time, lat: 30, lon: 120, segment: 1)
            ])
            let text = try export(record)
            let fix = try XCTUnwrap(read(text).points.first)
            XCTAssertEqual(fix.time, time, accuracy: 1e-15, "GPX stamp: \(text)")
        }
    }

    func testExportByteBudgetRejectsBeforeAppending() throws {
        let file = root.appendingPathComponent("bounded.csv")
        try Data().write(to: file)
        let output = try FlightLogOutput(file, maximumBytes: 65_539)
        let first = String(repeating: "x", count: 65_536)
        try output.append(first)
        XCTAssertThrowsError(try output.append("✈︎")) { error in
            XCTAssertEqual((error as? FlightLogError)?.code, "range")
        }
        try output.append("中") // exactly three UTF-8 bytes, despite one Character
        XCTAssertThrowsError(try output.append("x"))
        try output.finish()
        XCTAssertEqual(try Data(contentsOf: file), Data((first + "中").utf8))
    }

    func testCSVByteOrderMarkQuotedColumnsAndFieldBoundaries() throws {
        let bytes = Data("\u{FEFF}\"lat\", \"lon\", \"time\"\r\n\"1\", \"2\", \"100\"\r\n".utf8)
        let url = root.appendingPathComponent("Quoted.csv")
        try bytes.write(to: url)
        XCTAssertEqual(try FlightLogExchange.readCSV(at: url).points.first?.lon, 2)
        XCTAssertEqual(try FlightLogExchange.readCSV(bytes).points.first?.time, 100)
        XCTAssertEqual(try FlightLogExchange.readCSV(Data("lat,lon\n1,2".utf8)).points.first?.lon, 2)
        XCTAssertThrowsError(try FlightLogExchange.readCSV(Data("lat,lon,callsign\n1,2,\"foo\" \"bar\"".utf8)))
    }

    func testLargeCSVKeepsStableOrderPrecisionAndSegmentClockResets() throws {
        let file = root.appendingPathComponent("mixed.csv")
        var csv = "type,lat,lon,time,msl_m,segment,event_kind,event_text,pressure_hpa\n"
        for index in 0..<8200 {
            let lon = 123.456789012345 + Double(index) / 1e7
            csv += "point,35,\(lon),\(10000 + index),12345.625,1,,,\n"
        }
        csv += "event,,,12000,,,mark,\"one\ntwo\",\npressure,,,12001,,,,,999.875\n"
        csv += "point,35,80,100.75,7,2,,,\npoint,35,81,100.75,8,2,,,\n"
        try csv.write(to: file, atomically: true, encoding: .utf8)
        let ordered = try FlightLogExchange.readCSV(at: file)
        XCTAssertEqual(ordered.points.count, 8202)
        XCTAssertEqual(ordered.summary.discontinuousTime, true)
        XCTAssertEqual(ordered.points[8199].lon, 123.456789012345 + 8199.0 / 1e7)
        XCTAssertEqual(ordered.points[4096].altitudeM, 12345.625)
        XCTAssertEqual(ordered.events.first?.text, "one\ntwo")
        XCTAssertEqual(ordered.pressure.first?.hPa, 999.875)
        csv += "point,35,82,100.25,9,2,,,\npoint,35,83,,10,3,,,\n"
        let shuffled = try FlightLogExchange.readCSV(Data(csv.utf8))
        XCTAssertEqual(shuffled.points.count, 8203)
        XCTAssertEqual(shuffled.points.prefix(8200), ordered.points.prefix(8200))
        XCTAssertEqual(shuffled.points.suffix(3).map(\.lon), [82, 80, 81])
        XCTAssertEqual(shuffled.points.suffix(3).map(\.segment), [2, 2, 2])
    }

    func testCSVSourceQualityAccuracyAndUnixValidation() throws {
        let bytes = Data("""
        lat,lon,time_utc,timestamp,source,quality,horizontal_m,vertical_m,altitude_m,speed_mps,speed_accuracy_mps,course,course_accuracy_deg
        1,1,,100,system,good,5,8,100,20,1,90,1
        1,2,,101,simulated,good,5,8,110
        1,3,,102,system,bad,5,8,120
        1,4,,103,system,good,x,8,130
        1,5,,oops,system,good,5,8,140
        1,7,,104,system,untimed,5,8,145
        1,6,,105,system,good,5,x,150,20,?,90,?
        """.utf8)
        let points = try FlightLogExchange.readCSV(bytes).points
        XCTAssertEqual(points.map(\.lon), [1, 6])
        XCTAssertEqual(points.last?.quality, "weak")
        XCTAssertNil(points.last?.altitudeM)
        XCTAssertNil(points.last?.speedMps)
        XCTAssertNil(points.last?.course)
    }

    func testMultiTrackInheritsAbsoluteUnlessOverriddenAndBoundsAttributes() throws {
        let input = """
        <kml xmlns:gx="http://www.google.com/kml/ext/2.2"><Placemark><gx:MultiTrack>
        <altitudeMode>absolute</altitudeMode>
        <gx:Track><when>2026-01-01T00:00:01Z</when><gx:coord>121 30 100</gx:coord></gx:Track>
        <gx:Track><altitudeMode>relativeToGround</altitudeMode><when>2026-01-01T00:00:02Z</when><gx:coord>121 30 20</gx:coord></gx:Track>
        <gx:Track><when>2026-01-01T00:00:03Z</when><gx:coord>121 30 200</gx:coord></gx:Track>
        </gx:MultiTrack></Placemark></kml>
        """
        XCTAssertEqual(try FlightLogExchange.readKML(Data(input.utf8)).points.map(\.altitudeM), [100, nil, 200])
        let long = input.replacingOccurrences(of: "<Placemark>", with: "<Placemark id=\"\(String(repeating: "x", count: 16_385))\">")
        XCTAssertThrowsError(try FlightLogExchange.readKML(Data(long.utf8)))
    }

    private let root = FileManager.default.temporaryDirectory.appendingPathComponent("FlightLogExchange-\(UUID())")

    override func setUpWithError() throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(at: root)
    }

    private func export(_ log: FlightLogRecord, _ options: FlightLogExportOptions = .init()) throws -> String {
        let file = root.appendingPathComponent("log.\(options.format)")
        try FlightLogExchange.write(log, options: options, to: file)
        return try String(contentsOf: file, encoding: .utf8)
    }

    private func read(_ xml: String) throws -> FlightLogRecord {
        try FlightLogExchange.readGPX(Data(xml.utf8))
    }

    private func features(_ json: String) throws -> [[String: Any]] {
        let collection = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertEqual(collection["type"] as? String, "FeatureCollection")
        return try XCTUnwrap(collection["features"] as? [[String: Any]])
    }

    func testCSVLogicalRowsAndDropoutsSurviveFileImport() throws {
        let source = FlightLogRecord(summary: .init(started: 10), points: [
            .init(time: 10, lat: 1, lon: 2, segment: 1),
            .init(time: 11, lat: 1, lon: 3, segment: 1)
        ], events: [.init(time: 10, kind: "mark", text: "A, \"B\"\n第二行")])
        let csv = try export(source, .init(format: "csv", events: true))
        let file = root.appendingPathComponent("log.csv")
        let saved = try FlightLogExchange.readCSV(at: file)
        XCTAssertEqual(saved.events, source.events)
        XCTAssertEqual(try FlightLogExchange.readCSV(Data(csv.utf8)).events, saved.events)
        let dropout = "lat,lon,time\n1,2,10\n,3,11\n1,4,12\n1,5,13"
        let track = try FlightLogExchange.readCSV(Data(dropout.utf8))
        XCTAssertEqual(track.points.map(\.segment), [1, 2, 2])
        XCTAssertThrowsError(try FlightLogExchange.readCSV(Data("lat,lon\n1,2\n3,\"4".utf8)))
    }

    func testKMLSeparateHeightDatumsAndPreserveSingletons() throws {
        let kml = """
        <kml><Document>
          <Placemark><LineString><altitudeMode>relativeToGround</altitudeMode>
          <coordinates>110,20,120 111,21,130</coordinates></LineString></Placemark>
          <Placemark><LineString><altitudeMode>clampToGround</altitudeMode>
          <coordinates>112,22,0 113,23,0</coordinates></LineString></Placemark>
          <Placemark><LineString><altitudeMode>absolute</altitudeMode>
          <coordinates>114,24,720</coordinates></LineString></Placemark>
        </Document></kml>
        """
        let track = try FlightLogExchange.readKML(Data(kml.utf8))
        XCTAssertEqual(track.points.map(\.altitudeM), [nil, nil, nil, nil, 720])
        let output = try export(track, .init(format: "kml"))
        XCTAssertEqual(output.components(separatedBy: "<LineString>").count - 1, 2)
        XCTAssertTrue(output.contains("<Point>"))
        let copy = try FlightLogExchange.readKML(Data(output.utf8))
        XCTAssertEqual(copy.points.map(\.segment), [1, 1, 2, 2, 3])
        XCTAssertEqual(copy.points.last?.altitudeM, 720)
        XCTAssertTrue(copy.events.isEmpty)
    }

    func testOverlappingClockRejectsAmbiguousEndTrim() throws {
        let record = FlightLogRecord(summary: .init(started: 0, discontinuousTime: true), points: [
            .init(time: 600, lat: 1, lon: 1, segment: 1), .init(time: 1200, lat: 2, lon: 2, segment: 1),
            .init(time: 0, lat: 3, lon: 3, segment: 2), .init(time: 900, lat: 4, lon: 4, segment: 2)
        ])
        XCTAssertThrowsError(try export(record, .init(trim: 120)))
        XCTAssertFalse(try export(record, .init(from: 601, to: 900)).isEmpty)
    }

    func testCSVQuotesAndUnicodeSpanReadBuffer() throws {
        let prefix = "lat,lon,time,detail\r\n1,1,100,\""
        let pad = String(repeating: "a", count: 65535 - prefix.utf8.count)
        let csv = prefix + pad + "标记\"\"B\nC\"\r\n1,2,101,ok"
        let file = root.appendingPathComponent("chunk.csv")
        try Data(csv.utf8).write(to: file)
        XCTAssertEqual(try FlightLogExchange.readCSV(at: file).points.map(\.time), [100, 101])
        let defaultKML = "<kml><Placemark><LineString><coordinates>1,1,99 1,2,88</coordinates></LineString></Placemark></kml>"
        let track = try FlightLogExchange.readKML(Data(defaultKML.utf8))
        XCTAssertEqual(track.points.map(\.altitudeM), [nil, nil])
    }

    func testCSVRestoresMeasuredFieldsAndPause() throws {
        let source = FlightLogRecord(summary: .init(started: 0), points: [
            .init(time: 0, lat: 5, lon: 6, speedMps: 15, course: 90, speedAccuracy: 2,
                  courseAccuracy: 3, quality: "weak", segment: 1, received: 0.25),
            .init(time: 120, lat: 5, lon: 7, segment: 2)
        ], events: [.init(time: 10, kind: "pause"), .init(time: 110, kind: "resume")])
        let text = try export(source, .init(format: "csv", events: true, details: true))
        let copy = try FlightLogExchange.readCSV(Data(text.utf8))
        XCTAssertEqual(copy.summary.duration, 20)
        XCTAssertEqual(copy.points.first?.quality, "weak")
        XCTAssertEqual(copy.points.first?.received, 0.25)
        XCTAssertEqual(copy.points.first?.speedAccuracy, 2)
        XCTAssertEqual(copy.points.first?.courseAccuracy, 3)
        XCTAssertEqual(copy.points.first?.source, "import")
        let gap = "time,lat,lon,horizontal_m\n101,0,0,10\n102,0,1,170\n103,0,2,5\n,0,3,5\n105,0,4,5"
        XCTAssertEqual(try FlightLogExchange.readCSV(Data(gap.utf8)).points.map(\.segment), [1, 2, 3])
    }

    func testGPXRoundTripPreservesFixesNotPlanOrCabinHeight() throws {
        let start = 1_767_311_999.1234567
        let summary = FlightLogSummary(name: "航班 & <Test>", flight: "BA'12", departure: "EGLL", arrival: "RJTT",
                                       notes: "A\"B\r\nテスト", started: start,
                                       plan: [.init(lat: 63.12, lon: 82.23)])
        let log = FlightLogRecord(summary: summary, points: [
            .init(time: start, lat: 0.00000025, lon: 180, altitudeM: -12.25, ellipsoidM: -2.125,
                  horizontalM: 4.5, verticalM: 5, speedMps: 208, course: 179.5, speedAccuracy: 1.3,
                  courseAccuracy: 2, source: "external", quality: "weak", segment: 1, received: start + 0.006,
                  fix: "rtk", satellites: 13, hdop: 0.7),
            .init(time: start + 1, lat: 0, lon: -179, altitudeM: 0, horizontalM: 20, verticalM: 5,
                  speedMps: 0, source: "external", segment: 1),
            .init(time: start + 172_800, lat: 5, lon: -165, ellipsoidM: 92, verticalM: 10, segment: 2),
            .init(time: start + 172_801, lat: 6, lon: -164, altitudeM: 999, ellipsoidM: 555, verticalM: 0, segment: 2)
        ], events: [
            .init(time: start, kind: "mark", text: "<&'\" 中 ☀️", lat: 0.1, lon: -22),
            .init(time: start + 2, kind: "pause"),
            .init(time: start + 30, kind: "mark", text: "No location"),
            .init(time: start + 72, kind: "resume")
        ], pressure: [.init(time: start, hPa: 888.55, relativeM: 2233.55)])

        let minimal = try export(log)
        for hidden in ["BA", "EGLL", "テスト", "wpt", "extensions", "hdop", "555", "888.55", "2233.55", "63.12"] {
            XCTAssertFalse(minimal.contains(hidden), hidden)
        }
        let detailed = try export(log, .init(events: true, details: true, pressure: true, raw: true))
        XCTAssertTrue(detailed.contains("lat=\"0.00000025\" lon=\"-180.0\""))
        XCTAssertTrue(detailed.contains("2026-01-01T23:59:59.1234567Z"))
        XCTAssertTrue(detailed.contains("航班 &amp; &lt;Test&gt;"))
        XCTAssertEqual(detailed.components(separatedBy: "<wpt ").count - 1, 1)
        XCTAssertEqual(detailed.components(separatedBy: "<hdop>").count - 1, 1)
        XCTAssertFalse(detailed.contains("888.55"))
        for value in [minimal, detailed] {
            let copy = try read(value)
            XCTAssertEqual(copy.points.map(\.time), log.points.map(\.time))
            XCTAssertEqual(copy.points.map(\.segment), [1, 1, 2, 2])
            XCTAssertEqual(copy.points.map(\.altitudeM), [-12.25, 0, nil, nil])
            XCTAssertTrue(copy.points.allSatisfy { $0.source == "import" })
            XCTAssertTrue(copy.raw.isEmpty && copy.pressure.isEmpty && copy.summary.plan.isEmpty)
            XCTAssertEqual(copy.summary.started, start)
            XCTAssertEqual(copy.summary.ended, start + 172_801)
        }
        let copy = try read(detailed)
        XCTAssertEqual(copy.summary.name, summary.name)
        XCTAssertEqual(copy.summary.notes, summary.notes)
        XCTAssertEqual(copy.summary.flight, summary.flight)
        XCTAssertEqual(copy.summary.departure, summary.departure)
        XCTAssertEqual(copy.summary.arrival, summary.arrival)
        XCTAssertEqual(copy.summary.duration, 172_731)
        XCTAssertEqual(copy.events, log.events)
        XCTAssertEqual(copy.points.map(\.ellipsoidM), [-2.125, nil, 92, nil])
        XCTAssertEqual(copy.points.map(\.speedMps), [208, 0, nil, nil])
        XCTAssertEqual(copy.points.first?.horizontalM, 4.5)
        XCTAssertEqual(copy.points.first?.verticalM, 5)
        XCTAssertEqual(copy.points.first?.course, 179.5)
        XCTAssertEqual(copy.points.first?.courseAccuracy, 2)
        XCTAssertEqual(copy.points.first?.speedAccuracy, 1.3)
        XCTAssertEqual(copy.points.first?.quality, "weak")
        XCTAssertEqual(copy.points.first?.received, log.points.first?.received)
        XCTAssertEqual(copy.points.first?.fix, "rtk")
        XCTAssertEqual(copy.points.first?.satellites, 13)
        XCTAssertEqual(copy.points.first?.hdop, 0.7)
    }

    func testNamespaceAndTimeOrderWithInvalidAndMissingFixes() throws {
        let log = try read("""
        <g:gpx xmlns:g="http://www.topografix.com/GPX/1/1" xmlns:s="https://navplanner.app/gpx/1/0" xmlns:x="urn:other">
          <g:metadata><g:name>Fallback</g:name></g:metadata>
          <g:rte><g:rtept lat="47" lon="8"/></g:rte>
          <g:trk><g:name>A&amp;<![CDATA[B <C>]]></g:name>
            <g:trkseg>
              <g:trkpt lat="2" lon="0"><g:time>2026-01-02T00:00:02.125Z</g:time></g:trkpt>
              <g:trkpt lat="1" lon="0"><g:time>2026-01-01T19:00:01.125-05:00</g:time>
                <g:extensions><s:speed_mps>152.25</s:speed_mps><x:ele>6000</x:ele></g:extensions>
              </g:trkpt>
              <g:trkpt lat="3" lon="0"/>
              <g:trkpt lat="4" lon="0"><g:time>2026-01-02T05:30:04.125+05:30</g:time></g:trkpt>
              <g:trkpt lat="91" lon="0"><g:time>2026-01-02T00:00:05Z</g:time></g:trkpt>
              <g:trkpt lat="6" lon="0"><g:time>2026-01-02T00:00:06Z</g:time></g:trkpt>
              <g:trkpt lat="7" lon="0"><g:time>2026-02-30T00:00:07Z</g:time></g:trkpt>
              <g:trkpt lat="8" lon="0"><g:ele>NaN</g:ele><g:time>2026-01-02T00:00:08Z</g:time></g:trkpt>
            </g:trkseg>
          </g:trk>
          <g:trk><g:trkseg><g:trkpt lat="9" lon="0"><g:time>2026-01-02T00:00:09Z</g:time></g:trkpt></g:trkseg></g:trk>
        </g:gpx>
        """)
        XCTAssertEqual(log.summary.name, "A&B <C>")
        XCTAssertEqual(log.points.map(\.lat), [1, 2, 4, 6, 8, 9])
        XCTAssertEqual(log.points.map(\.segment), [1, 1, 2, 3, 4, 5])
        XCTAssertEqual(log.points.map(\.time), [1.125, 2.125, 4.125, 6, 8, 9].map { $0 + 1_767_312_000 })
        XCTAssertTrue(log.points.allSatisfy { $0.altitudeM == nil })
        XCTAssertEqual(log.points.first?.speedMps, 152.25)
        XCTAssertNoThrow(try JSONEncoder().encode(log))
    }

    func testUntimedGeometryDoesNotAcquireEpochDatesOrDuration() throws {
        let log = try read("""
        <gpx><trk><trkseg><trkpt lat="2" lon="1"/><trkpt lat="-1" lon="0"><ele>0</ele></trkpt></trkseg>
        <trkseg><trkpt lat="0" lon="2"/></trkseg></trk></gpx>
        """)
        XCTAssertEqual(log.points.map(\.lat), [2, -1, 0])
        XCTAssertEqual(log.points.map(\.segment), [1, 1, 2])
        XCTAssertTrue(log.points.allSatisfy { $0.quality == "untimed" && $0.time == 0 })
        XCTAssertEqual(log.summary.duration, 0)
        XCTAssertEqual(log.summary.untimed, true)
        let gpx = try export(log)
        XCTAssertFalse(gpx.contains("<time>"))
        XCTAssertEqual(try read(gpx).points, log.points)
        for format in ["csv", "geojson"] {
            XCTAssertFalse(try export(log, .init(format: format)).contains("1970"))
        }
        XCTAssertThrowsError(try export(log, .init(from: 0)))
    }

    func testAccuracyAndQualityRejectionsBreakTheTrackWithoutLosingValidXY() throws {
        let log = try read("""
        <gpx xmlns:s="https://navplanner.app/gpx/1/0"><trk><trkseg>
          <trkpt lat="1" lon="0"><time>1970-01-01T00:00:00Z</time><extensions>
            <s:speed_mps>0</s:speed_mps><s:course_deg>82</s:course_deg>
          </extensions></trkpt>
          <trkpt lat="2" lon="0"><time>1970-01-01T00:00:01Z</time><fix>none</fix></trkpt>
          <trkpt lat="3" lon="0"><time>1970-01-01T00:00:02Z</time><extensions>
            <s:horizontal_m>101</s:horizontal_m>
          </extensions></trkpt>
          <trkpt lat="4" lon="0"><time>1970-01-01T00:00:03Z</time><extensions>
            <s:source>simulated</s:source>
          </extensions></trkpt>
          <trkpt lat="5" lon="0"><ele>200</ele><time>1970-01-01T00:00:04Z</time><extensions>
            <s:vertical_m>-1</s:vertical_m><s:ellipsoid_m>230</s:ellipsoid_m>
            <s:speed_mps>123</s:speed_mps><s:speed_accuracy_mps>NaN</s:speed_accuracy_mps>
          </extensions></trkpt>
          <trkpt lat="6" lon="0"><time>1970-01-01T00:00:05Z</time><extensions>
            <s:horizontal_m>34</s:horizontal_m><s:course_deg>360</s:course_deg>
          </extensions></trkpt>
        </trkseg></trk></gpx>
        """)
        XCTAssertEqual(log.points.map(\.time), [0, 4, 5])
        XCTAssertEqual(log.points.map(\.segment), [1, 2, 2])
        XCTAssertEqual(log.points.map(\.quality), ["good", "weak", "weak"])
        XCTAssertTrue(log.points.allSatisfy { $0.altitudeM == nil && $0.ellipsoidM == nil && $0.course == nil })
        XCTAssertEqual(log.points.map(\.speedMps), [0, nil, nil])
        XCTAssertTrue(try export(log).contains("1970-01-01T00:00:00Z"))
    }

    func testRejectsNonTracksMalformedAndExcessiveXML() throws {
        let track = #"<trk><trkseg><trkpt lat="0" lon="0"/></trkseg></trk>"#
        let nested = String(repeating: "<a>", count: 40) + String(repeating: "</a>", count: 40)
        for (ext, read) in [("gpx", FlightLogExchange.readGPX(at:)), ("kml", FlightLogExchange.readKML(at:))] {
            let file = root.appendingPathComponent("chunked." + ext)
            // '<!DOC' ends the first validation buffer; the rest must be
            // rejected before the XML parser is invoked.
            let pad = "<!--" + String(repeating: " ", count: 256 * 1024 - 11) + "-->"
            try Data((pad + "<!DOCTYPE \(ext)><\(ext)>\(track)</\(ext)>").utf8).write(to: file)
            XCTAssertThrowsError(try read(file)) { error in
                XCTAssertEqual((error as? FlightLogError)?.code, "invalid")
            }
        }
        for bad in [
            "", "<gpx><rte><rtept lat=\"0\" lon=\"0\"/></rte></gpx>",
            "<gpx><wpt lat=\"1\" lon=\"2\"/></gpx>", "<root>\(track)</root>",
            "<gpx><extensions>\(track)</extensions></gpx>",
            "<gpx xmlns=\"urn:other\">\(track)</gpx>",
            "<gpx>\(track)", "<gpx>\(track)</gpx><gpx/>",
            "<!DOCTYPE gpx [<!ENTITY title 'unexpected'>]><gpx>\(track)</gpx>",
            "<gpx>\(nested)\(track)</gpx>",
            "<gpx><metadata><name>\(String(repeating: "x", count: 17_000))</name></metadata>\(track)</gpx>",
            "<gpx><trk><trkseg><trkpt lat=\"0\" lon=\"NaN\"/></trkseg></trk></gpx>",
            "<gpx><trk><trkseg><trkpt lat=\"0\" lon=\"0\"><time>not-a-date</time></trkpt></trkseg></trk></gpx>"
        ] {
            XCTAssertThrowsError(try read(bad), String(bad.prefix(80))) { error in
                XCTAssertTrue(error is FlightLogError)
            }
        }
    }

    func testTrimUsesInclusiveTimeWindowForEveryStreamAndStripsMetadata() throws {
        let log = FlightLogRecord(
            summary: .init(id: "private-id", name: "private-trip", flight: "private-flight", notes: "private-notes", started: 0),
            points: [0, 10, 130, 154, 170, 290, 300].map {
                FlightLogPoint(time: $0, lat: 3, lon: 4, speedMps: 5, segment: $0 < 170 ? 1 : 2, received: 300)
            },
            events: [.init(time: 129.99, kind: "mark", text: "private-first", lat: 1, lon: 2),
                     .init(time: 170, kind: "mark", text: "included", lat: 2, lon: 3),
                     .init(time: 170.01, kind: "mark", text: "private-last")],
            pressure: [.init(time: 171, hPa: 712.5), .init(time: 155.5, hPa: 912.5), .init(time: 129, hPa: 812.5)],
            raw: [.init(time: 129, lat: 70.25, lon: 3), .init(time: 145, lat: 64.25, lon: 3, quality: "jump")]
        )
        let original = log
        for format in ["gpx", "csv", "geojson"] {
            let result = try export(log, .init(format: format, from: 10, to: 290, trim: 120,
                                               events: true, details: true, pressure: true, raw: true))
            for secret in ["private", "712.5", "812.5", "70.25", "00:05:00Z"] {
                XCTAssertFalse(result.contains(secret), secret)
            }
            XCTAssertTrue(result.contains("included"))
            if format == "gpx" {
                let copy = try read(result)
                XCTAssertEqual(copy.points.map(\.time), [130, 154, 170])
                XCTAssertEqual(copy.points.map(\.segment), [1, 1, 2])
                XCTAssertEqual(copy.points.first?.speedMps, 5)
            }
            XCTAssertEqual(result.contains("912.5"), format == "csv")
            XCTAssertEqual(result.contains("64.25"), format == "csv")
        }
        XCTAssertEqual(log, original)
        XCTAssertEqual(try read(export(log, .init(from: 154, to: 154))).points.map(\.time), [154])
        let url = root.appendingPathComponent("log.gpx")
        let saved = try Data(contentsOf: url)
        for options: FlightLogExportOptions in [.init(trim: 151), .init(trim: -1), .init(from: .nan),
                                                .init(from: 7, to: 3), .init(to: .infinity), .init(format: "other")] {
            XCTAssertThrowsError(try FlightLogExchange.write(log, options: options, to: url))
            XCTAssertEqual(try Data(contentsOf: url), saved)
        }
    }

    func testTrimDoesNotRevealExcludedFixThroughAMark() throws {
        let log = FlightLogRecord(summary: .init(started: 0), points: [0, 115, 124, 180, 300].map {
            FlightLogPoint(time: $0, lat: 35, lon: $0 == 115 ? 12.3456789 : 12.4, segment: 1)
        }, events: [.init(time: 121, kind: "mark", text: "Gate A", lat: 35, lon: 12.3456789)])
        for format in ["gpx", "geojson", "csv"] {
            let copy = try export(log, .init(format: format, trim: 120, events: true))
            XCTAssertTrue(copy.contains("Gate A"))
            XCTAssertFalse(copy.contains("12.3456789"))
        }
    }

    func testOverlappingSegmentsPreserveGeometryAcrossRoundTrip() throws {
        let input = """
        <gpx><trk><trkseg>
        <trkpt lat="1" lon="1"><time>2026-01-01T00:00:00Z</time></trkpt>
        <trkpt lat="1" lon="2"><time>2026-01-01T00:00:02Z</time></trkpt>
        </trkseg><trkseg>
        <trkpt lat="2" lon="1"><time>2026-01-01T00:00:01Z</time></trkpt>
        <trkpt lat="2" lon="2"><time>2026-01-01T00:00:03Z</time></trkpt>
        </trkseg></trk></gpx>
        """
        var log = try read(input)
        FlightLogAnalysis.summarize(&log)
        XCTAssertEqual(log.points.map(\.segment), [1, 1, 2, 2])
        XCTAssertGreaterThan(log.summary.distanceM, 220_000)
        let copy = try read(export(log, .init()))
        XCTAssertEqual(copy.points.map(\.lat), [1, 1, 2, 2])
        XCTAssertEqual(copy.points.map(\.segment), [1, 1, 2, 2])
    }

    func testCSVRowsAreIndependentChronologicalAndUseSIUnits() throws {
        let log = FlightLogRecord(summary: .init(id: "private-id", started: 0), points: [
            .init(time: 1, lat: 3, lon: 4, altitudeM: -4, ellipsoidM: 44, verticalM: 5, speedMps: 0, segment: 1),
            .init(time: 2, lat: 5, lon: 6, altitudeM: 4000, segment: 0),
            .init(time: 4, lat: 7, lon: 8, altitudeM: 8000, verticalM: -1, segment: 1)
        ], events: [.init(time: 3, kind: "mark", text: "=x,\"y\"")],
           pressure: [.init(time: 1.75, hPa: 730.5, relativeM: -3)],
           raw: [.init(time: 2, lat: 1, lon: 2, verticalM: -1, quality: "invalid"),
                 .init(time: 1.5, lat: 6, lon: 7, speedMps: -1, quality: "duplicate")])
        let plain = try export(log, .init(format: "csv"))
        XCTAssertEqual(plain.components(separatedBy: "\r\n").count, 4)
        for hidden in ["private-id", "pressure", "event", "raw", "4000", "8000", "invalid"] {
            XCTAssertFalse(plain.contains(hidden))
        }
        let detailed = try export(log, .init(format: "csv", events: true, details: true, pressure: true, raw: true))
        let rows = detailed.components(separatedBy: "\r\n").filter { !$0.isEmpty }
        XCTAssertEqual(rows.count, 7)
        XCTAssertTrue(rows[0].contains("msl_m,hae_m,horizontal_accuracy_m,vertical_accuracy_m,speed_mps,course_deg"))
        XCTAssertTrue(rows[0].hasSuffix("pressure_hpa,relative_m"))
        XCTAssertTrue(rows[1].contains("\"private-id\",1,1,point,1970-01-01T00:00:01Z,3.0,4.0,-4.0,44.0,,5.0,0.0"))
        XCTAssertTrue(rows[2].contains(",raw,1970-01-01T00:00:01.5Z"))
        XCTAssertTrue(rows[3].contains(",pressure,1970-01-01T00:00:01.75Z"))
        XCTAssertTrue(rows[3].hasSuffix(",730.5,-3.0"))
        XCTAssertTrue(rows[4].contains("\"invalid\""))
        XCTAssertTrue(rows[5].contains("\"'=x,\"\"y\"\"\""))
        XCTAssertTrue(rows[6].contains(",2,6,point,"))
        let columns = rows[0].components(separatedBy: ",").count
        for row in rows where !row.contains(",event,") {
            XCTAssertEqual(row.components(separatedBy: ",").count, columns)
        }
    }

    func testGeoJSONCutsBothWaysWithAlignedNullsAndEllipsoidOnly() throws {
        let log = FlightLogRecord(summary: .init(started: 0), points: [
            .init(time: 0, lat: 10, lon: 179, altitudeM: 1, ellipsoidM: 21, segment: 1),
            .init(time: 1, lat: 14, lon: -179, altitudeM: 2, ellipsoidM: 25, segment: 1),
            .init(time: 2, lat: 21, lon: 178, altitudeM: 3, segment: 1),
            .init(time: 3, lat: -1, lon: -2, altitudeM: -10, segment: 2)
        ], events: [.init(time: 2, kind: "mark", text: "A \"quote\"\nturn")])
        let flat = try features(export(log, .init(format: "geojson")))
        XCTAssertEqual(flat.count, 2)
        let first = try XCTUnwrap(flat[0]["geometry"] as? [String: Any])
        XCTAssertEqual(first["type"] as? String, "MultiLineString")
        let parts = try XCTUnwrap(first["coordinates"] as? [[[Double]]])
        XCTAssertEqual(parts.count, 3)
        XCTAssertEqual(parts[0], [[179, 10], [180, 12]])
        XCTAssertEqual(parts[1].first, [-180, 12])
        XCTAssertEqual(parts[1].last?.first, -180)
        XCTAssertEqual(parts[2].first?.first, 180)
        let properties = try XCTUnwrap(flat[0]["properties"] as? [String: Any])
        let times = try XCTUnwrap(properties["time_utc"] as? [[Any]])
        let heights = try XCTUnwrap(properties["msl_m"] as? [[Any]])
        XCTAssertEqual(properties["measured"] as? [[Bool]], [[true, false], [false, true, false], [false, true]])
        XCTAssertEqual(times.map(\.count), parts.map(\.count))
        XCTAssertEqual(times.flatMap { $0 }.compactMap { $0 as? String }.count, 3)
        XCTAssertEqual(heights.flatMap { $0 }.compactMap { $0 as? Double }, [1, 2, 3])
        XCTAssertTrue(times[0][1] is NSNull && heights[0][1] is NSNull)
        let threeD = try features(export(log, .init(format: "geojson", events: true, threeD: true)))
        let geometry = try XCTUnwrap(threeD[0]["geometry"] as? [String: Any])
        let clipped = try XCTUnwrap(geometry["coordinates"] as? [[[Double]]])
        XCTAssertEqual(clipped[0], [[179, 10, 21], [180, 12, 23]])
        XCTAssertEqual(clipped[2].last, [178, 21])
        let single = try XCTUnwrap(threeD[1]["geometry"] as? [String: Any])
        XCTAssertEqual(single["type"] as? String, "Point")
        XCTAssertEqual(single["coordinates"] as? [Double], [-2, -1])
        XCTAssertTrue(threeD[2]["geometry"] is NSNull)
        XCTAssertEqual((threeD[2]["properties"] as? [String: Any])?["text"] as? String, log.events.first?.text)
    }

    func testBufferedGPXAcrossManyWritesIsCompleteAndOrdered() throws {
        var log = FlightLogRecord(summary: .init(started: 0))
        for index in 0..<4096 {
            log.points.append(.init(time: Double(index) + 0.125, lat: 0, lon: Double(index) / 1000,
                                    altitudeM: 34, verticalM: 2, segment: 1 + index / 1024))
        }
        let gpx = try export(log, .init(details: true))
        XCTAssertGreaterThan(gpx.utf8.count, 256 * 1024)
        let result = try read(gpx)
        XCTAssertEqual(result.points.map(\.time), log.points.map(\.time))
        XCTAssertEqual(result.points.map(\.lon), log.points.map(\.lon))
        XCTAssertEqual(result.points.map(\.segment), log.points.map(\.segment))
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path), ["log.gpx"])
    }

    func testExactDatelineVerticesNeverProduceSingletonLinesOrWorldSpanningEdges() throws {
        for track: [Double] in [[180, -180, -170], [179, 180, -179], [-170, 180, 170, -180], [-180, 180]] {
            let points = track.enumerated().map { index, lon in
                FlightLogPoint(time: Double(index), lat: 1, lon: lon, segment: 1)
            }
            let log = FlightLogRecord(summary: .init(started: 0), points: points)
            let output = try features(export(log, .init(format: "geojson")))
            let g = try XCTUnwrap(output.first?["geometry"] as? [String: Any])
            let lines: [[[Double]]]
            if g["type"] as? String == "MultiLineString" {
                lines = try XCTUnwrap(g["coordinates"] as? [[[Double]]])
            } else {
                lines = [try XCTUnwrap(g["coordinates"] as? [[Double]])]
            }
            for line in lines {
                XCTAssertGreaterThanOrEqual(line.count, 2)
                for (a, b) in zip(line, line.dropFirst()) {
                    XCTAssertLessThanOrEqual(abs(a[0] - b[0]), 180)
                }
            }
        }
    }

    func testKML3DExportAndKMLCSVImportPreserveSegmentsAltitudeAndPrivacy() throws {
        let start = 1_767_312_000.0
        let log = FlightLogRecord(
            summary: .init(name: "Athens to Munich", flight: "A3802", departure: "LGAV", arrival: "EDDM", notes: "12A", started: start),
            points: [
                .init(time: start, lat: 37.936, lon: 23.944, altitudeM: 120, speedMps: 15, course: 315, segment: 1),
                .init(time: start + 120, lat: 38.2, lon: 23.5, altitudeM: 5200, speedMps: 180, course: 318, segment: 1),
                .init(time: start + 300, lat: 48.353, lon: 11.786, altitudeM: 460, speedMps: 72, course: 264, segment: 2)
            ],
            events: [
                .init(time: start + 120, kind: "mark", text: "Climb", lat: 38.2, lon: 23.5, positionTime: start + 120)
            ]
        )
        let kml = try export(log, .init(format: "kml", events: true, details: true, kmlExtrude: true))
        XCTAssertTrue(kml.contains("<kml xmlns=\"http://www.opengis.net/kml/2.2\">"))
        XCTAssertTrue(kml.contains("<extrude>1</extrude>"))
        XCTAssertTrue(kml.contains("<altitudeMode>absolute</altitudeMode>"))
        XCTAssertTrue(kml.contains("23.5,38.2,5200.0"))
        XCTAssertTrue(kml.contains("<name>Climb</name>"))

        let reimportedKML = try FlightLogExchange.readKML(Data(kml.utf8))
        XCTAssertEqual(reimportedKML.points.count, 3)
        XCTAssertEqual(reimportedKML.points.map(\.segment), [1, 1, 2])
        XCTAssertEqual(reimportedKML.summary.untimed, true)

        let gxKML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
          <Document><name>GX Flight</name><Placemark><gx:Track><altitudeMode>absolute</altitudeMode>
            <when>2026-01-02T00:00:00Z</when><when>2026-01-02T00:00:10Z</when>
            <gx:coord>23.944 37.936 120</gx:coord><gx:coord>23.900 37.980 420</gx:coord>
          </gx:Track></Placemark></Document>
        </kml>
        """
        let gxRecord = try FlightLogExchange.readKML(Data(gxKML.utf8))
        XCTAssertEqual(gxRecord.summary.name, "GX Flight")
        XCTAssertEqual(gxRecord.summary.untimed, false)
        XCTAssertEqual(gxRecord.points.count, 2)
        XCTAssertEqual(gxRecord.points[1].altitudeM, 420)

        let fr24CSV = """
        Timestamp,UTC,Callsign,Position,Altitude,Speed,Direction
        1767312000,2026-01-02T00:00:00Z,CA935,"37.936,23.944",1000,150,315
        1767312060,2026-01-02T00:01:00Z,CA935,"38.010,23.850",10000,280,318
        """
        let csvRecord = try FlightLogExchange.readCSV(Data(fr24CSV.utf8))
        XCTAssertEqual(csvRecord.summary.flight, "CA935")
        XCTAssertEqual(csvRecord.points.count, 2)
        XCTAssertEqual(csvRecord.points[1].altitudeM ?? 0, 3048.0, accuracy: 0.5)
        XCTAssertEqual(csvRecord.points[1].speedMps ?? 0, 280 * 1852.0 / 3600.0, accuracy: 0.2)
    }

    func testKMLCDATAMixedAltitudeSplitAndLargeImportPreservesPressure() throws {
        let cdataKML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <kml xmlns="http://www.opengis.net/kml/2.2">
          <Document>
            <name><![CDATA[MU575 Shanghai -> Tokyo]]></name>
            <description><![CDATA[Window seat 42A]]></description>
            <Placemark>
              <LineString><coordinates>121.8052,31.1434,50 139.7811,35.5533,100</coordinates></LineString>
            </Placemark>
          </Document>
        </kml>
        """
        let imported = try FlightLogExchange.readKML(Data(cdataKML.utf8))
        XCTAssertEqual(imported.summary.name, "MU575 Shanghai -> Tokyo")
        XCTAssertEqual(imported.summary.notes, "Window seat 42A")

        // Mixed MSL/nil segment must split into absolute + clampToGround runs (never fabricate 0 m cliff).
        let mixed = FlightLogRecord(
            summary: FlightLogSummary(state: "finished", started: 1_767_225_600, ended: 1_767_225_620,
                                      duration: 20, count: 3, segments: 1),
            points: [
                FlightLogPoint(time: 1_767_225_600, lat: 31.14, lon: 121.80, altitudeM: 10000, segment: 1),
                FlightLogPoint(time: 1_767_225_610, lat: 31.20, lon: 122.00, altitudeM: nil, segment: 1),
                FlightLogPoint(time: 1_767_225_620, lat: 31.26, lon: 122.20, altitudeM: 10200, segment: 1),
            ]
        )
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let kmlOut = dir.appendingPathComponent("mixed.kml")
        try FlightLogExchange.write(mixed, options: FlightLogExportOptions(format: "kml", kmlExtrude: true), to: kmlOut)
        let kmlText = try String(contentsOf: kmlOut, encoding: .utf8)
        XCTAssertTrue(kmlText.contains("<altitudeMode>absolute</altitudeMode>"))
        XCTAssertTrue(kmlText.contains("<altitudeMode>clampToGround</altitudeMode>"))
        XCTAssertFalse(kmlText.contains("122,31.2,0"))
        XCTAssertFalse(kmlText.contains("<LineString>"))
        let restored = try FlightLogExchange.readKML(at: kmlOut)
        XCTAssertEqual(restored.points.map(\.segment), [1, 1, 1])
        XCTAssertEqual(restored.points.map(\.altitudeM), [10000, nil, 10200])

        // >4,096 point import with cabin pressure must persist pressure rows through FlightLogStore.saveImport.
        var bigPoints: [FlightLogPoint] = []
        bigPoints.reserveCapacity(4200)
        for i in 0..<4200 {
            bigPoints.append(FlightLogPoint(
                time: 1_767_225_600 + Double(i),
                lat: 31.0 + Double(i) * 0.0005,
                lon: 121.0 + Double(i) * 0.0005,
                altitudeM: 9000,
                source: "import",
                segment: 1
            ))
        }
        let pressureRows = [
            FlightLogPressure(time: 1_767_225_700, hPa: 812.5, relativeM: nil),
            FlightLogPressure(time: 1_767_226_000, hPa: 798.0, relativeM: nil),
        ]
        var bigRecord = FlightLogRecord(
            summary: FlightLogSummary(state: "finished", started: 1_767_225_600, ended: 1_767_229_799,
                                      duration: 4199, count: 4200, segments: 1),
            points: bigPoints,
            pressure: pressureRows
        )
        FlightLogAnalysis.summarize(&bigRecord)
        let store = try FlightLogStore(directory: dir.appendingPathComponent("store", isDirectory: true))
        try store.saveImport(bigRecord)
        let loaded = try store.load(id: bigRecord.summary.id)
        XCTAssertEqual(loaded.points.count, 4200)
        XCTAssertEqual(loaded.pressure.count, 2)
        XCTAssertEqual(loaded.pressure[1].hPa, 798.0, accuracy: 0.01)
    }
}
