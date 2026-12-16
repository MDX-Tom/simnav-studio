import Foundation

struct SearchResult: Identifiable, Hashable {
    let ident: String
    let name: String
    let kind: String
    let lat: Double
    let lon: Double

    var id: String {
        "\(kind)-\(ident)-\(lat)-\(lon)"
    }

    var localizedKind: String {
        switch kind {
        case "airport": "机场"
        case "waypoint": "航点"
        case "vor": "VOR"
        case "ndb": "NDB"
        default: "导航点"
        }
    }

    var dictionary: [String: Any] {
        [
            "ident": ident,
            "name": name,
            "kind": kind,
            "lat": lat,
            "lon": lon
        ]
    }

    init?(row: [String: Any]) {
        let ident = navString(row["ident"]).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !ident.isEmpty,
              let lat = navDouble(row["lat"]),
              let lon = navDouble(row["lon"]) else {
            return nil
        }
        self.ident = ident
        self.name = navString(row["name"]).isEmpty ? ident : navString(row["name"])
        self.kind = navString(row["kind"]).isEmpty ? "waypoint" : navString(row["kind"])
        self.lat = lat
        self.lon = lon
    }
}

func navString(_ value: Any?) -> String {
    switch value {
    case _ as NSNull:
        return ""
    case let value as String:
        return value
    case let value as NSNumber:
        return value.stringValue
    case .some(let value):
        return String(describing: value)
    case .none:
        return ""
    }
}

func navDouble(_ value: Any?) -> Double? {
    let result: Double?
    switch value {
    case let value as Double:
        result = value
    case let value as Float:
        result = Double(value)
    case let value as Int:
        result = Double(value)
    case let value as Int64:
        result = Double(value)
    case let value as NSNumber:
        result = value.doubleValue
    case let value as String:
        result = Double(value)
    default:
        result = nil
    }
    guard let result, result.isFinite else { return nil }
    return result
}

func navInt(_ value: Any?) -> Int? {
    switch value {
    case let value as Int:
        return value
    case let value as Int64:
        return Int(exactly: value)
    case let value as Double:
        guard value.isFinite, value >= Double(Int.min), value <= Double(Int.max) else { return nil }
        return Int(value)
    case let value as Float:
        guard value.isFinite, value >= Float(Int.min), value <= Float(Int.max) else { return nil }
        return Int(value)
    case let value as NSNumber:
        let d = value.doubleValue
        guard d.isFinite, d >= Double(Int.min), d <= Double(Int.max) else { return nil }
        return value.intValue
    case let value as String:
        return Int(value.trimmingCharacters(in: .whitespacesAndNewlines))
    default:
        return nil
    }
}
