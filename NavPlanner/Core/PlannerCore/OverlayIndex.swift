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

/// A disposable read-side index. Row order (including ties) is part of the
/// overlay contract: budgets and repeated labels are applied after selection.
final class OverlayIndex {
    typealias Row = [String: Any]
    private struct Cell: Hashable {
        let lat: Int
        let lon: Int
    }

    private struct Table<Element> {
        let rows: [Element]
        var cells: [Cell: [Int]] = [:]
        var unindexed: [Int] = []

        private func bucket(_ degrees: Double) -> Int { Int(floor(degrees / 4)) }

        mutating func register(_ index: Int, south: Double, west: Double, north: Double, east: Double) {
            guard south >= -90, north <= 90, west >= -540, east <= 540, north >= south, east >= west else {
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
            // For a wide view avoid gathering, deduplicating and sorting a near-full table.
            guard east - west < 90, south >= -91, north <= 91, west >= -1080, east <= 1080,
                  west <= east, south <= north else { return rows }
            var indices = Set(unindexed)
            for offset in offsets {
                for lat in bucket(south)...bucket(north) {
                    for lon in bucket(west - offset)...bucket(east - offset) {
                        if let hits = cells[Cell(lat: lat, lon: lon)] { indices.formUnion(hits) }
                    }
                }
            }
            return indices.sorted().map { rows[$0] }
        }
    }

    let identity: String
    private var tables: [String: Table<Row>] = [:]
    private var airways: Table<OverlayAirway>?
    private var endpoints: [String: [Int]]?
    var hasAirways: Bool { airways != nil }

    init(identity: String) { self.identity = identity }

    func contains(_ name: String) -> Bool { tables[name] != nil }

    func insert(_ name: String, rows: [Row]) {
        var table = Table(rows: rows)
        for (index, row) in rows.enumerated() {
            guard let south = navDouble(row["min_lat"] ?? row["lat"]),
                  let west = navDouble(row["min_lon"] ?? row["lon"]),
                  let north = navDouble(row["max_lat"] ?? row["lat"]),
                  let east = navDouble(row["max_lon"] ?? row["lon"]) else {
                table.unindexed.append(index)
                continue
            }
            table.register(index, south: south, west: west, north: north, east: east)
        }
        tables[name] = table
    }

    func insertAirways(_ rows: [OverlayAirway], shouldCancel: () -> Bool) throws {
        var table = Table(rows: rows)
        for (i, segment) in rows.enumerated() {
            if i.isMultiple(of: 1024), shouldCancel() { throw CancellationError() }
            table.register(i, south: min(segment.lat1, segment.lat2), west: min(segment.lon1, segment.lon2),
                           north: max(segment.lat1, segment.lat2), east: max(segment.lon1, segment.lon2))
        }
        airways = table
        endpoints = nil
    }

    func candidates(_ name: String, south: Double, west: Double, north: Double,
                    east: Double, offsets: [Double]) -> [Row] {
        tables[name]?.candidates(south: south, west: west, north: north, east: east, offsets: offsets) ?? []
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
