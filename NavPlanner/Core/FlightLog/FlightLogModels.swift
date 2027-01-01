import Foundation

// UTC seconds on the wire. Angles are true degrees; measurements stay in SI.
struct FlightLogCoordinate: Codable, Equatable, Sendable {
    var lat: Double
    var lon: Double
}

struct FlightLogPoint: Codable, Equatable, Sendable {
    static let futureTolerance: TimeInterval = 5

    var time: Double
    var lat: Double
    var lon: Double
    var altitudeM: Double?
    var ellipsoidM: Double?
    var horizontalM: Double?
    var verticalM: Double?
    var speedMps: Double?
    var course: Double?
    var speedAccuracy: Double?
    var courseAccuracy: Double?
    var source = "system"
    var quality = "good"
    var segment = 0
    var received: Double?
    var fix: String?
    var satellites: Int?
    var hdop: Double?

    var isVerifiedGNSSFix: Bool {
        source == "external" && ["gnss", "dgnss", "rtk", "float"].contains(fix ?? "")
    }
}

struct FlightLogEvent: Codable, Equatable, Sendable {
    var time: Double
    var kind: String
    var text = ""
    var lat: Double?
    var lon: Double?
    var positionTime: Double?
    var sampleIndex: Int?
    // Older journals and imported marks have no identity beyond their saved
    // position/index. Never synthesize a different ID each time they open.
    var markId: UUID?
}

extension Array where Element == FlightLogEvent {
    /// Time alone is only an identifier for legacy clients when unique. An
    /// explicit ID must match and must never fall back to a neighboring mark.
    func markIndex(id: UUID?, time: Double?, position: FlightLogEvent? = nil) -> Int? {
        guard id != nil || time != nil else { return nil }
        var match: Int?
        for index in indices {
            let event = self[index]
            guard event.kind == "mark", time == nil || event.time == time else { continue }
            if let id {
                guard event.markId == id else { continue }
            } else if let position {
                guard event.lat == position.lat, event.lon == position.lon else { continue }
            }
            guard match == nil else { return nil }
            match = index
        }
        return match
    }
}

struct FlightLogPressure: Codable, Equatable, Sendable {
    var time: Double
    var hPa: Double
    var relativeM: Double?
}

struct FlightLogSummary: Codable, Equatable, Sendable {
    var id = UUID().uuidString
    var name = ""
    var flight = ""
    var departure = ""
    var arrival = ""
    var notes = ""
    var favorite = false
    var state = "finished"
    var started: Double
    var ended: Double?
    var duration: Double = 0
    var distanceM: Double = 0
    var count = 0
    var segments = 0
    var maxAltitudeM: Double?
    var maxSpeedMps: Double?
    var covered: Double = 0
    var altitudeCovered: Double = 0
    var longestGap: Double = 0
    var motion: FlightLogMotion?
    var untimed: Bool?
    var discontinuousTime: Bool?
    var revision: String?
    var offlineOnly: Bool?
    var analysisVersion: Int?
    var plan: [FlightLogCoordinate] = []

    // Plan geometry is immutable. It travels only with the initial page and
    // the durable base, not every location packet or status response.
    var compact: Self {
        var result = self
        result.plan = []
        return result
    }
}

struct FlightLogRecord: Codable, Equatable, Sendable {
    var summary: FlightLogSummary
    var points: [FlightLogPoint] = []
    var events: [FlightLogEvent] = []
    var pressure: [FlightLogPressure] = []
    var raw: [FlightLogPoint] = []
}

struct FlightLogBatch: Codable, Sendable {
    var points: [FlightLogPoint] = []
    var events: [FlightLogEvent] = []
    var pressure: [FlightLogPressure] = []
    var boundary = false
    var annotation: FlightLogEvent?
    var replacementEvents: [FlightLogEvent]?
    var imported: Bool?
    var importedRaw: [FlightLogPoint]?
    var breaks: [Int]?
    var rejectedTimes: [Double]?
}

struct FlightLogExportOptions: Codable, Sendable {
    var format = "gpx"
    var from: Double?
    var to: Double?
    var trim: Double = 0
    var events = false
    var details = false
    var pressure = false
    var raw = false
    var threeD = false
    var kmlExtrude: Bool?
}

/// Estimated flight phase & cabin pressurization telemetry derived from
/// recorded track and independent barometer channels. Never written as
/// authoritative sensor events.
struct FlightLogPhaseSummary: Codable, Equatable, Sendable {
    var takeoffTime: Double?
    var tocTime: Double?
    var todTime: Double?
    var landingTime: Double?
    var cruiseAltitudeM: Double?
    var airborneSeconds: Double?
    var avgClimbMps: Double?
    var avgDescentMps: Double?
    var greatCircleM: Double?
    var detourRatio: Double?
    var avgGroundSpeedMps: Double?
    var maxCabinAltitudeM: Double?
    var minCabinPressureHPa: Double?
    var maxCabinRateMps: Double?
    var maxCabinRateTime: Double?
}

struct FlightLogFootprint: Codable, Equatable, Sendable {
    var id: String
    var name: String
    var flight: String
    var departure: String
    var arrival: String
    var started: Double
    var duration: Double
    var distanceM: Double
    var maxAltitudeM: Double?
    var maxSpeedMps: Double?
    var favorite: Bool
    var untimed: Bool?
    var segments: [[FlightLogCoordinate]]
}

struct FlightLogFootprintIndex: Encodable, Sendable {
    var tracks: [FlightLogFootprint]
    var totalFlights: Int
    var totalDistanceM: Double
    var totalDuration: Double
    var airports: [String]
    var peakAltitudeM: Double?
    var peakSpeedMps: Double?
}

struct FlightLogError: LocalizedError {
    let code: String
    init(_ code: String) { self.code = code }
    var errorDescription: String? { code }
}

struct FlightLogSettings: Codable, Equatable, Sendable {
    var power = "auto"
    var pressure = false
    var liveActivity = true
    var lockDetails = false
    var keepAwake = false
    var metric = false
    var offline = false
    // Missing on pre-v143 devices. Neither exact position nor the raw
    // altitudes are copied to ActivityKit without a separate opt-in.
    var mapCoordinates: Bool?
    var mapAltitude: Bool?
    var lockCoordinates: Bool?
    var lockAltitude: Bool?
}

/// A transient sensor display, not a journal entry or an accepted route fix.
/// Poor accuracy remains visible even when the recorder rejects a fix.
struct FlightLogObservation: Codable, Equatable, Sendable {
    let time: Double
    let horizontalM: Double?
    let verticalM: Double?
    var lat: Double?
    var lon: Double?
    var altitudeM: Double?
    var ellipsoidM: Double?

    init?(_ point: FlightLogPoint, strict: Bool) {
        guard point.time.isFinite, (-90...90).contains(point.lat), (-180...180).contains(point.lon),
              ["good", "weak", "coarse"].contains(point.quality),
              point.isVerifiedGNSSFix || (!strict && ["system", "accessory"].contains(point.source))
        else { return nil }
        time = point.time
        horizontalM = point.horizontalM.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil }
        verticalM = point.verticalM.flatMap { $0.isFinite && $0 > 0 ? $0 : nil }
        if horizontalM != nil {
            lat = point.lat
            lon = point.lon
        }
        if verticalM != nil {
            altitudeM = point.altitudeM.flatMap { $0.isFinite ? $0 : nil }
            ellipsoidM = point.ellipsoidM.flatMap { $0.isFinite ? $0 : nil }
        }
    }

    func displayed(coordinates: Bool?, altitude: Bool?) -> Self {
        var result = self
        if coordinates != true {
            result.lat = nil
            result.lon = nil
        }
        if altitude != true {
            result.altitudeM = nil
            result.ellipsoidM = nil
        }
        return result
    }
}

struct FlightLogDevice: Codable, Equatable, Sendable {
    var capable = false
    var supportsLiveActivities = false
    var authorization = "unavailable"
    var authorizationScope: String?
    var backgroundSessionActive: Bool?
    var receiver = "unknown"
    var power = "best"
    var charging = false
    var battery: Double?
    var lowPower = false
    var thermal = "nominal"
    var pressure = "unavailable"
    var error: String?
    var receiving = false
    var canResumeAccessory: Bool?
}

enum FlightLogSourceEvent: Sendable {
    case status
    case precisionFinished
    case points([FlightLogPoint])
    case pressure(FlightLogPressure)
    case interruption(String)
}

// A directly connected receiver must opt in to verifiedGNSS. System accessory
// flags alone do not identify a satellite-only solution. Drivers normalize
// heights to the two labelled fields above; an unknown datum stays nil.
enum FlightLogProvenance: String, Sendable {
    case system
    case verifiedGNSS
}

@MainActor
protocol FlightLogSource: AnyObject {
    var provenance: FlightLogProvenance { get }
    var status: FlightLogDevice { get }
    var onEvent: ((FlightLogSourceEvent) -> Void)? { get set }
    func start(_ options: FlightLogSettings, preview: Bool)
    func monitor(_ options: FlightLogSettings)
    func stop()
    func refresh()
    func requestPrecision()
    func requestAlways()
}

extension FlightLogSource {
    var provenance: FlightLogProvenance { .system }
    func requestAlways() {}
    // External adapters must explicitly opt into permission-free preview.
    func monitor(_ options: FlightLogSettings) {}
}
