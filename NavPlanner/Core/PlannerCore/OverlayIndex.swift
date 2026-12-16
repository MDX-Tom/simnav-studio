import Foundation

/// Geometric data stays typed until the caller actually needs a JSON result.
/// Longitude of the second fix is unwrapped relative to the first fix.
struct OverlayAirway {
    let name: String
    let from: String
    let to: String
    let lat1: Double
    let lon1: Double
    let lat2: Double
    let lon2: Double
    let direction: String
    let area: String

    var isValid: Bool {
        lat1.isFinite && lon1.isFinite && lat2.isFinite && lon2.isFinite
    }

    var center: (lat: Double, lon: Double) { ((lat1 + lat2) / 2, (lon1 + lon2) / 2) }
    var path: [[Double]] { [[lat1, lon1], [lat2, lon2]] }
    var detail: [String: Any] {
        ["name": name, "from": from, "to": to, "direction": direction, "area_code": area]
    }

    // SNM1 (little endian): magic, record count, generation, string-table offset;
    // each record is four Float64 coordinates and five UInt32 string indices.
    // Only the low-zoom renderer opts in. Keep the public JSON contract intact.
    static func pack(_ segments: [Self], generation: UInt32, shouldCancel: () -> Bool) throws -> Data {
        let stringOffset = 16 + segments.count * 52
        guard let offset = UInt32(exactly: stringOffset) else {
            throw EncodingError.invalidValue(segments.count, .init(
                codingPath: [], debugDescription: "SNM1 string table offset exceeds UInt32"
            ))
        }
        var words: [String] = []
        var ids: [String: UInt32] = [:]
        func intern(_ word: String) -> UInt32 {
            if let id = ids[word] { return id }
            let id = UInt32(words.count)
            words.append(word)
            ids[word] = id
            return id
        }
        var data = Data(count: stringOffset)
        try data.withUnsafeMutableBytes { (bytes: UnsafeMutableRawBufferPointer) in
            var cursor = 0
            func write<T: FixedWidthInteger>(_ value: T) {
                bytes.storeBytes(of: value.littleEndian, toByteOffset: cursor, as: T.self)
                cursor += MemoryLayout<T>.size
            }
            write(UInt32(0x314d4e53))
            write(UInt32(segments.count))
            write(generation)
            write(offset)
            for (i, row) in segments.enumerated() {
                if i.isMultiple(of: 1024), shouldCancel() { throw CancellationError() }
                write(row.lat1.bitPattern)
                write(row.lon1.bitPattern)
                write(row.lat2.bitPattern)
                write(row.lon2.bitPattern)
                write(intern(row.name))
                write(intern(row.from))
                write(intern(row.to))
                write(intern(row.direction))
                write(intern(row.area))
            }
        }
        data.append(try JSONEncoder().encode(words))
        return data
    }
}

struct OverlayAirport {
    let ident: String
    let areaCode: String?
    let iata: String
    let name: String
    let lat: Double
    let lon: Double

    var dictionary: [String: Any] {
        [
            "ident": ident,
            "area_code": areaCode ?? NSNull(),
            "iata": iata,
            "name": name,
            "lat": lat,
            "lon": lon,
            "kind": "airport"
        ]
    }
}

struct OverlayNavaid {
    let ident: String
    let areaCode: String?
    let name: String
    let pointType: String
    let hasDME: Int?
    let frequency: Double?
    let lat: Double
    let lon: Double
    let kind: String

    var dictionary: [String: Any] {
        var output: [String: Any] = [
            "ident": ident,
            "area_code": areaCode ?? NSNull(),
            "name": name,
            "point_type": pointType,
            "frequency": frequency ?? NSNull(),
            "lat": lat,
            "lon": lon,
            "kind": kind
        ]
        if let hasDME {
            output["has_dme"] = hasDME
        }
        return output
    }
}

struct OverlayWaypoint {
    let ident: String
    let areaCode: String?
    let regionCode: String?
    let name: String
    let pointType: String
    let usage: String
    let lat: Double
    let lon: Double
    let kind: String

    var dictionary: [String: Any] {
        var output: [String: Any] = [
            "ident": ident,
            "area_code": areaCode ?? NSNull(),
            "name": name,
            "point_type": pointType,
            "usage": usage,
            "lat": lat,
            "lon": lon,
            "kind": kind
        ]
        if let regionCode {
            output["region_code"] = regionCode
        }
        return output
    }
}

struct OverlayRunway {
    let airport: String
    let ident: String
    let lat: Double
    let lon: Double
    let bearing: Double
    let lengthFt: Double
    let lat1: Double
    let lon1: Double
    let lat2: Double
    let lon2: Double

    var minLat: Double { min(lat1, lat2) }
    var maxLat: Double { max(lat1, lat2) }
    var minLon: Double { min(lon1, lon2) }
    var maxLon: Double { max(lon1, lon2) }

    var dictionary: [String: Any] {
        [
            "airport": airport,
            "ident": ident,
            "lat": lat,
            "lon": lon,
            "bearing": bearing,
            "length_ft": lengthFt,
            "path": [[lat1, lon1], [lat2, lon2]],
            "min_lat": minLat,
            "max_lat": maxLat,
            "min_lon": minLon,
            "max_lon": maxLon
        ]
    }
}

struct OverlayILS {
    let airport: String
    let runway: String
    let ident: String
    let llzLat: Double
    let llzLon: Double
    let bearing: Double
    let frequency: Double?
    let lat: Double
    let lon: Double
    let runwayBearing: Double?
    let lat1: Double
    let lon1: Double
    let lat2: Double
    let lon2: Double

    var minLat: Double { min(lat1, lat2) }
    var maxLat: Double { max(lat1, lat2) }
    var minLon: Double { min(lon1, lon2) }
    var maxLon: Double { max(lon1, lon2) }

    var dictionary: [String: Any] {
        [
            "airport": airport,
            "runway": runway,
            "ident": ident,
            "llz_lat": llzLat,
            "llz_lon": llzLon,
            "bearing": bearing,
            "frequency": frequency ?? NSNull(),
            "lat": lat,
            "lon": lon,
            "runway_bearing": runwayBearing ?? NSNull(),
            "path": [[lat1, lon1], [lat2, lon2]],
            "min_lat": minLat,
            "max_lat": maxLat,
            "min_lon": minLon,
            "max_lon": maxLon
        ]
    }
}

/// A disposable read-side index. Row order (including ties) is part of the
/// overlay contract: budgets and repeated labels are applied after selection.
final class OverlayIndex {
    private struct Cell: Hashable {
        let lat: Int
        let lon: Int
    }

    private struct Table<Element> {
        let rows: [Element]
        var cells: [Cell: [Int]] = [:]
        var unindexed: [Int] = []

        private func bucket(_ degrees: Double) -> Int {
            guard degrees.isFinite else { return 0 }
            let scaled = floor(degrees / 4)
            if scaled >= Double(Int.max) { return Int.max }
            if scaled <= Double(Int.min) { return Int.min }
            return Int(scaled)
        }

        mutating func register(_ index: Int, south: Double, west: Double, north: Double, east: Double) {
            guard south.isFinite, west.isFinite, north.isFinite, east.isFinite,
                  south >= -90, north <= 90, west >= -540, east <= 540, north >= south, east >= west else {
                unindexed.append(index)
                return
            }
            for lat in bucket(south)...bucket(north) {
                for lon in bucket(west)...bucket(east) {
                    cells[Cell(lat: lat, lon: lon), default: []].append(index)
                }
            }
        }

        func candidates(south: Double, west: Double, north: Double, east: Double, offsets: [Double]) -> [Element] {
            guard south.isFinite, west.isFinite, north.isFinite, east.isFinite,
                  west <= east, south <= north else {
                return []
            }
            // For a wide view avoid gathering, deduplicating and sorting a near-full table.
            guard east - west < 90 else { return rows }
            let clampedSouth = max(-90.0, min(90.0, south))
            let clampedNorth = max(-90.0, min(90.0, north))
            guard clampedSouth <= clampedNorth else { return [] }
            let minLatBucket = bucket(clampedSouth)
            let maxLatBucket = bucket(clampedNorth)

            var indices = Set(unindexed)
            for offset in offsets where offset.isFinite {
                let shiftedWest = west - offset
                let shiftedEast = east - offset
                guard shiftedEast >= -540, shiftedWest <= 540 else { continue }
                let clampedWest = max(-540.0, shiftedWest)
                let clampedEast = min(540.0, shiftedEast)
                guard clampedWest <= clampedEast else { continue }
                let minLonBucket = bucket(clampedWest)
                let maxLonBucket = bucket(clampedEast)
                for lat in minLatBucket...maxLatBucket {
                    for lon in minLonBucket...maxLonBucket {
                        if let hits = cells[Cell(lat: lat, lon: lon)] {
                            indices.formUnion(hits)
                        }
                    }
                }
            }
            return indices.sorted().map { rows[$0] }
        }
    }

    let identity: String
    private var airportsTable: Table<OverlayAirport>?
    private var navaidsTable: Table<OverlayNavaid>?
    private var terminalNavaidsTable: Table<OverlayNavaid>?
    private var waypointsTable: Table<OverlayWaypoint>?
    private var terminalWaypointsTable: Table<OverlayWaypoint>?
    private var runwaysTable: Table<OverlayRunway>?
    private var ilsTable: Table<OverlayILS>?
    private var airways: Table<OverlayAirway>?
    private var endpoints: [String: [Int]]?

    var hasAirways: Bool { airways != nil }
    var hasAirports: Bool { airportsTable != nil }
    var hasNavaids: Bool { navaidsTable != nil }
    var hasTerminalNavaids: Bool { terminalNavaidsTable != nil }
    var hasWaypoints: Bool { waypointsTable != nil }
    var hasTerminalWaypoints: Bool { terminalWaypointsTable != nil }
    var hasRunways: Bool { runwaysTable != nil }
    var hasILS: Bool { ilsTable != nil }

    init(identity: String) { self.identity = identity }

    func insertAirports(_ rows: [OverlayAirport]) {
        var table = Table(rows: rows)
        for (index, item) in rows.enumerated() {
            table.register(index, south: item.lat, west: item.lon, north: item.lat, east: item.lon)
        }
        airportsTable = table
    }

    func insertNavaids(_ rows: [OverlayNavaid], terminal: Bool) {
        var table = Table(rows: rows)
        for (index, item) in rows.enumerated() {
            table.register(index, south: item.lat, west: item.lon, north: item.lat, east: item.lon)
        }
        if terminal {
            terminalNavaidsTable = table
        } else {
            navaidsTable = table
        }
    }

    func insertWaypoints(_ rows: [OverlayWaypoint], terminal: Bool) {
        var table = Table(rows: rows)
        for (index, item) in rows.enumerated() {
            table.register(index, south: item.lat, west: item.lon, north: item.lat, east: item.lon)
        }
        if terminal {
            terminalWaypointsTable = table
        } else {
            waypointsTable = table
        }
    }

    func insertRunways(_ rows: [OverlayRunway]) {
        var table = Table(rows: rows)
        for (index, item) in rows.enumerated() {
            table.register(index, south: item.minLat, west: item.minLon, north: item.maxLat, east: item.maxLon)
        }
        runwaysTable = table
    }

    func insertILS(_ rows: [OverlayILS]) {
        var table = Table(rows: rows)
        for (index, item) in rows.enumerated() {
            table.register(index, south: item.minLat, west: item.minLon, north: item.maxLat, east: item.maxLon)
        }
        ilsTable = table
    }

    func insertAirways(_ rows: [OverlayAirway], shouldCancel: () -> Bool) throws {
        let validRows = rows.filter(\.isValid)
        var table = Table(rows: validRows)
        for (i, segment) in validRows.enumerated() {
            if i.isMultiple(of: 1024), shouldCancel() { throw CancellationError() }
            table.register(i, south: min(segment.lat1, segment.lat2), west: min(segment.lon1, segment.lon2),
                           north: max(segment.lat1, segment.lat2), east: max(segment.lon1, segment.lon2))
        }
        airways = table
        endpoints = nil
    }

    func airports(south: Double, west: Double, north: Double, east: Double, offsets: [Double]) -> [OverlayAirport] {
        airportsTable?.candidates(south: south, west: west, north: north, east: east, offsets: offsets) ?? []
    }

    func navaids(terminal: Bool, south: Double, west: Double, north: Double, east: Double, offsets: [Double]) -> [OverlayNavaid] {
        let table = terminal ? terminalNavaidsTable : navaidsTable
        return table?.candidates(south: south, west: west, north: north, east: east, offsets: offsets) ?? []
    }

    func waypoints(terminal: Bool, south: Double, west: Double, north: Double, east: Double, offsets: [Double]) -> [OverlayWaypoint] {
        let table = terminal ? terminalWaypointsTable : waypointsTable
        return table?.candidates(south: south, west: west, north: north, east: east, offsets: offsets) ?? []
    }

    func runways(south: Double, west: Double, north: Double, east: Double, offsets: [Double]) -> [OverlayRunway] {
        runwaysTable?.candidates(south: south, west: west, north: north, east: east, offsets: offsets) ?? []
    }

    func ils(south: Double, west: Double, north: Double, east: Double, offsets: [Double]) -> [OverlayILS] {
        ilsTable?.candidates(south: south, west: west, north: north, east: east, offsets: offsets) ?? []
    }

    func segments(south: Double, west: Double, north: Double, east: Double, offsets: [Double]) -> [OverlayAirway] {
        guard let candidates = airways?.candidates(south: south, west: west, north: north, east: east, offsets: offsets)
        else { return [] }
        return candidates.filter { row in
            guard max(row.lat1, row.lat2) >= south, min(row.lat1, row.lat2) <= north else { return false }
            return offsets.contains { max(row.lon1, row.lon2) + $0 >= west && min(row.lon1, row.lon2) + $0 <= east }
        }
    }

    // Only landmarks that survive viewport filtering need popup details.
    func connections(for ident: String) -> [OverlayAirway] {
        guard let rows = airways?.rows else { return [] }
        if endpoints == nil {
            var index: [String: [Int]] = [:]
            for (i, segment) in rows.enumerated() {
                index[segment.from, default: []].append(i)
                if segment.from != segment.to { index[segment.to, default: []].append(i) }
            }
            endpoints = index
        }
        return (endpoints?[ident] ?? []).map { rows[$0] }
    }
}
