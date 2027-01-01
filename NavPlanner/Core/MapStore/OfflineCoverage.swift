import Foundation

enum OfflineAtlasError: String, Error {
    case invalid, tooLarge, polar, source, busy, storage, missing, cancelled
    case tileLimit, vectorLimit, terrainLimit, lowSpace, network, throttled, invalidTile
    case editionChanged, editionExpired
}

/// Stable XYZ address. Vector and elevation tiles never share a key, even at z0.
/// 16 bits per axis leave room above the current maximum vector zoom of 14.
struct OfflineCell: Hashable, Sendable {
    let z: Int
    let x: Int
    let y: Int
    let terrain: Bool

    var key: Int64 {
        (terrain ? 1 << 40 : 0) | (Int64(z) << 32) | (Int64(x) << 16) | Int64(y)
    }

    init(z: Int, x: Int, y: Int, terrain: Bool = false) {
        self.z = z
        self.x = x
        self.y = y
        self.terrain = terrain
    }

    init(key: Int64) {
        self.init(z: Int(key >> 32 & 255), x: Int(key >> 16 & 65535),
                  y: Int(key & 65535), terrain: key & (1 << 40) != 0)
    }
}

struct OfflineExtent: Codable, Equatable {
    let west: Double
    let south: Double
    let east: Double
    let north: Double

    var payload: [String: Double] {
        ["west": west, "south": south, "east": east, "north": north]
    }
}

/// The same cells drive the preview, budget, download and durable membership.
/// We only persist the tile cover, not the actual route or its waypoints.
struct OfflineCoverage {
    static let mercatorLimit = 85.0511287798066
    private static let nmiPerRadian = 3440.065
    private static let maxCells = 12_000
    let cells: [OfflineCell]
    let bounds: OfflineExtent
    let minZoom: Int
    let vectorZoom: Int
    let terrainZoom: Int?
    let corridorNM: Int?
    // Checkpoints overlap; never sum them or persist the plan with a pack.
    let checkpoints: [String: Set<OfflineCell>]

    init(payload: [String: Any]) throws {
        let provider = payload["provider"] as? String ?? "openfreemap_vector"
        guard provider == "openfreemap_vector" else { throw OfflineAtlasError.source }
        let minZoom = try Self.integer(payload["min_zoom"], fallback: 0, range: 0...14)
        let vectorZoom = try Self.integer(payload["source_max_zoom"] ?? payload["max_zoom"],
                                          fallback: 8, range: minZoom...14)
        let dem = try Self.integer(payload["dem_zoom"], fallback: 0, range: 0...13)
        self.minZoom = minZoom
        self.vectorZoom = vectorZoom
        terrainZoom = dem == 0 ? nil : dem
        let global = payload["tiered"] as? Bool == true
        let baseZoom = try Self.integer(payload["base_max_zoom"], fallback: min(2, vectorZoom), range: 0...14)
        var cover = Builder()
        let highest = max(vectorZoom, dem)
        func pyramid(_ tiles: Set<OfflineCell>) throws -> Set<OfflineCell> {
            var result = Set<OfflineCell>()
            for tile in tiles {
                for z in minZoom...vectorZoom {
                    result.insert(OfflineCell(z: z, x: tile.x >> (highest - z), y: tile.y >> (highest - z)))
                }
                if dem > 0 {
                    for z in 0...dem {
                        result.insert(OfflineCell(z: z, x: tile.x >> (highest - z), y: tile.y >> (highest - z), terrain: true))
                    }
                }
                guard result.count <= Self.maxCells else { throw OfflineAtlasError.tooLarge }
            }
            return result
        }
        var sections: [String: Set<OfflineCell>] = [:]
        if let route = payload["route"] {
            guard let waypoints = route as? [[String: Any]], (2...10_000).contains(waypoints.count)
            else { throw OfflineAtlasError.invalid }
            let width = try Self.integer(payload["corridor_nm"], fallback: 50, range: 5...150)
            corridorNM = width
            let points = try waypoints.map { try Position($0) }
            let radius = Double(width) / Self.nmiPerRadian
            let arrival = points[points.count - 1]
            try cover.corridor(points, radius: radius, zoom: highest)
            var endpoints = ["departure": points[0], "arrival": arrival]
            let preflight = payload["preflight"] as? Bool == true
            if preflight { sections["corridor"] = try pyramid(cover.cells) }
            if let value = payload["alternate"] {
                guard let point = value as? [String: Any] else { throw OfflineAtlasError.invalid }
                let alternate = try Position(point)
                if preflight {
                    var diversion = Builder()
                    try diversion.corridor([arrival, alternate], radius: radius, zoom: highest)
                    sections["diversion"] = try pyramid(diversion.cells)
                }
                try cover.corridor([arrival, alternate], radius: radius, zoom: highest)
                endpoints["alternate"] = alternate
            }
            if preflight {
                for (key, point) in endpoints {
                    var airport = Builder()
                    try airport.addCap(latitude: point.lat, longitude: point.lon * 180 / .pi, radius: radius, zoom: highest)
                    sections[key] = try pyramid(airport.cells)
                }
            }
            bounds = cover.extent
        } else {
            corridorNM = nil
            let region = try Self.readBounds(payload)
            bounds = region
            try cover.add(region, zoom: highest)
        }

        // All lower zooms are parents of a covered tile, not the bounding
        // rectangle of the route. This also deduplicates crossings and holds.
        checkpoints = sections
        var result = try pyramid(cover.cells)
        if global, baseZoom >= minZoom {
            let overview = try Self.readBounds(payload, prefix: "base_")
            var base = Builder()
            for z in minZoom...min(baseZoom, vectorZoom) { try base.add(overview, zoom: z) }
            result.formUnion(base.cells)
        }
        guard !result.isEmpty, result.count <= Self.maxCells else { throw OfflineAtlasError.tooLarge }
        cells = result.sorted { $0.key < $1.key }
    }

    private static func integer(_ value: Any?, fallback: Int, range: ClosedRange<Int>) throws -> Int {
        guard let value else { return fallback }
        guard let number = value as? NSNumber, let result = Int(exactly: number.doubleValue),
              range.contains(result) else { throw OfflineAtlasError.invalid }
        return result
    }

    private static func readBounds(_ body: [String: Any], prefix: String = "") throws -> OfflineExtent {
        func number(_ field: String, _ limit: Double) throws -> Double {
            let key = prefix + field
            if body[key] == nil && !prefix.isEmpty {
                return field == "west" || field == "south" ? -limit : limit
            }
            guard let number = (body[key] as? NSNumber)?.doubleValue, abs(number) <= limit
            else { throw OfflineAtlasError.invalid }
            return number
        }
        let west = try number("west", 180)
        let east = try number("east", 180)
        let south = max(-mercatorLimit, try number("south", 90))
        let north = min(mercatorLimit, try number("north", 90))
        guard north > south, west != east, !(west == 180 && east == -180) else { throw OfflineAtlasError.invalid }
        return OfflineExtent(west: west, south: south, east: east, north: north)
    }

    private struct Position {
        let lat: Double
        let lon: Double

        init(_ point: [String: Any]) throws {
            guard let lat = (point["lat"] as? NSNumber)?.doubleValue, abs(lat) <= 90,
                  let lon = (point["lon"] as? NSNumber)?.doubleValue, abs(lon) <= 180
            else { throw OfflineAtlasError.invalid }
            self.lat = lat * .pi / 180
            self.lon = lon * .pi / 180
        }

        var xyz: (Double, Double, Double) {
            (cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat))
        }
    }

    private struct Builder {
        var cells = Set<OfflineCell>()
        private var visits = 0
        private var previousLongitude: Double?
        private var west = Double.infinity
        private var east = -Double.infinity
        private var south = 90.0
        private var north = -90.0

        private func wrapped(_ lon: Double) -> Double {
            lon - 360 * floor((lon + 180) / 360)
        }

        var extent: OfflineExtent {
            let full = east - west >= 360
            return OfflineExtent(west: full ? -180 : wrapped(west), south: south,
                                 east: full ? 180 : wrapped(east), north: north)
        }

        mutating func corridor(_ points: [Position], radius: Double, zoom: Int) throws {
            var previous = points[0]
            // Spherical interpolation follows the short arc across the date
            // line. Pad each cap by half the sample spacing to cover the
            // entire arc, including midpoints between very sparse fixes.
            let step = min(radius / 3, Double.pi / Double(1 << zoom))
            var samples = 0
            for next in points.dropFirst() {
                let a = previous.xyz, b = next.xyz
                let angle = acos(max(-1, min(1, a.0*b.0 + a.1*b.1 + a.2*b.2)))
                guard angle < .pi - 1e-7 else { throw OfflineAtlasError.invalid }
                let count = max(1, Int(ceil(angle / step)))
                samples += count
                guard samples <= 60_000 else { throw OfflineAtlasError.tooLarge }
                for index in 0...count {
                    let t = Double(index) / Double(count)
                    let u = angle > 1e-10 ? sin((1 - t) * angle) : 1 - t
                    let v = angle > 1e-10 ? sin(t * angle) : t
                    let x = a.0*u + b.0*v, y = a.1*u + b.1*v
                    let latitude = atan2(a.2*u + b.2*v, hypot(x, y))
                    let longitude = atan2(y, x) * 180 / .pi
                    try addCap(latitude: latitude, longitude: longitude,
                               radius: radius + angle / Double(2 * count), zoom: zoom)
                }
                previous = next
            }
        }

        mutating func addCap(latitude: Double, longitude: Double, radius: Double, zoom: Int) throws {
            guard abs(latitude) + radius <= OfflineCoverage.mercatorLimit * .pi / 180
            else { throw OfflineAtlasError.polar }
            let mid = longitude + 360 * (((previousLongitude ?? longitude) - longitude) / 360).rounded()
            previousLongitude = mid
            let half = asin(min(1, sin(radius) / cos(latitude))) * 180 / .pi
            let bottom = (latitude - radius) * 180 / .pi
            let top = (latitude + radius) * 180 / .pi
            west = min(west, mid - half)
            east = max(east, mid + half)
            south = min(south, bottom)
            north = max(north, top)
            try add(OfflineExtent(west: wrapped(mid - half), south: bottom,
                                  east: wrapped(mid + half), north: top), zoom: zoom)
        }

        mutating func add(_ bounds: OfflineExtent, zoom: Int) throws {
            let n = 1 << zoom
            func x(_ lon: Double) -> Double { (lon + 180) * Double(n) / 360 }
            func y(_ lat: Double) -> Double {
                (1 - asinh(tan(lat * .pi / 180)) / .pi) * Double(n) * 0.5
            }
            func tile(_ position: Double) -> Int { min(n - 1, max(0, Int(floor(position)))) }
            let left = tile(x(bounds.west)), right = tile(x(bounds.east).nextDown)
            let top = tile(y(bounds.north)), bottom = max(top, tile(y(bounds.south).nextDown))
            var columns = [left...max(left, right)]
            if bounds.west > bounds.east {
                columns = []
                if bounds.west < 180 { columns.append(left...(n - 1)) }
                if bounds.east > -180 { columns.append(0...right) }
            }
            for range in columns {
                visits += range.count * (bottom - top + 1)
                guard visits <= 1_000_000 else { throw OfflineAtlasError.tooLarge }
                for column in range {
                    for row in top...bottom {
                        cells.insert(OfflineCell(z: zoom, x: column, y: row))
                        if cells.count > OfflineCoverage.maxCells { throw OfflineAtlasError.tooLarge }
                    }
                }
            }
        }
    }
}
