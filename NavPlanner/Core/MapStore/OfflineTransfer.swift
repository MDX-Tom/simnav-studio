import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// A user-initiated transfer. All URLSession callbacks and the scheduler
/// run on one serial delegate queue. Only immutable snapshots cross to the
/// catalog queue. No semaphore or one-thread-per-tile waits.
final class OfflineTransfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    static let workers = 4
    static let metadataURL = URL(string: "https://tiles.openfreemap.org/planet")!
    static let userAgent = "SimNavStudio/1.0 (offline maps; https://github.com/MDX-Tom/simnav-studio)"

    static func budgetAllows(received: Int, outstanding: Int, requested: Int, limit: Int) -> Bool {
        guard received >= 0, outstanding >= 0, requested >= 0, limit >= 0,
              received <= limit, outstanding <= limit - received else { return false }
        return requested <= limit - received - outstanding
    }

    private struct Request {
        let cell: OfflineCell?
        var bytes = Data()
        var reservedBytes = 0
        var limit: Int { cell == nil ? 512 * 1024 : 4 * 1024 * 1024 }
    }

    private let work = OperationQueue()
    private let lock = NSLock()
    private var quote: OfflineQuote
    private let cache: SimNavOnlineTileCache?
    private let checkEdition: Bool
    private let resolveEdition: (String) throws -> OfflineQuote
    private let save: ([OfflineAtlas.Tile]) throws -> Int
    private let complete: (OfflineAtlasError?) -> OfflineAtlasError?
    private let configuration: URLSessionConfiguration
    private var session: URLSession?
    private var edition: String?
    private var pending: [Int: Request] = [:]
    private var batch: [OfflineAtlas.Tile] = []
    private var batchBytes = 0
    private var index = 0
    private var vectorBytes = 0
    // The local DEM cap includes promoted PNGs. Traffic counters do not.
    private var terrainBytes = 0
    private var promotedBytes = 0
    private var networkBytes = 0
    private var metadataBytes = 0
    private var savedBytes = 0
    private var promoted = 0
    private var saved = 0
    private var stopped = false
    private var cancelRequested = false
    private var report: [String: Any]
    private let started = Date()

    init(quote: OfflineQuote, cache: SimNavOnlineTileCache?, configuration: URLSessionConfiguration,
         checkEdition: Bool, resolveEdition: @escaping (String) throws -> OfflineQuote,
         save: @escaping ([OfflineAtlas.Tile]) throws -> Int,
         complete: @escaping (OfflineAtlasError?) -> OfflineAtlasError?) {
        self.quote = quote
        self.cache = cache
        self.checkEdition = checkEdition
        self.resolveEdition = resolveEdition
        self.save = save
        self.complete = complete
        self.configuration = configuration
        report = quote.payload
        super.init()
        work.name = "com.navplanner.offline-transfer"
        work.qualityOfService = .utility
        work.maxConcurrentOperationCount = 1
        report["id"] = quote.pack.id
        report["transfer_id"] = UUID().uuidString.lowercased()
        report["name"] = quote.pack.name
        report["running"] = true
        report["download_workers"] = Self.workers
        report["started_at"] = started.timeIntervalSince1970
        refresh()
    }

    func start() {
        work.addOperation { [self] in
            guard !cancelled else { return stop(.cancelled) }
            if quote.missing.isEmpty { return stop(nil) }
            configuration.httpMaximumConnectionsPerHost = Self.workers
            configuration.httpShouldSetCookies = false
            configuration.urlCache = nil
            configuration.timeoutIntervalForRequest = 16
            configuration.timeoutIntervalForResource = 40
            configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
            session = URLSession(configuration: configuration, delegate: self, delegateQueue: work)
            if checkEdition {
                fetch(Self.metadataURL, cell: nil)
            } else {
                if let pinned = quote.pack.vectorEdition, !Self.isEdition(pinned) { return stop(.source) }
                edition = quote.pack.vectorEdition
                advance()
            }
        }
    }

    var snapshot: [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        return report
    }

    private var cancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return cancelRequested
    }

    func cancel() {
        lock.lock()
        if report["running"] as? Bool == true {
            cancelRequested = true
            report["cancelling"] = true
        }
        lock.unlock()
        work.addOperation { [weak self] in self?.stop(.cancelled) }
    }

    private func refresh(reason: OfflineAtlasError? = nil) {
        let reused = quote.pack.total - quote.missing.count
        let seconds = max(0.1, Date().timeIntervalSince(started))
        let reserved = outstandingBytes(terrain: false) + outstandingBytes(terrain: true)
        lock.lock()
        defer { lock.unlock() }
        report["downloaded"] = reused + saved
        report["skipped"] = reused + promoted
        report["bytes_downloaded"] = vectorBytes + terrainBytes - promotedBytes
        report["network_bytes"] = networkBytes
        report["metadata_bytes"] = metadataBytes
        report["cache_bytes"] = promotedBytes
        report["bytes_saved"] = savedBytes
        report["reserved_bytes"] = reserved
        report["bytes_per_second"] = Int(Double(networkBytes) / seconds)
        report["active_downloads"] = pending.count
        report["running"] = !stopped
        report["partial"] = stopped && saved < quote.missing.count
        report["aborted"] = reason != nil
        report["reason"] = reason?.rawValue
        report["phase"] = stopped ? "done" : edition == nil && pending.values.contains(where: { $0.cell == nil })
            ? "metadata" : pending.values.contains(where: { $0.cell?.terrain == true }) ? "terrain" : "vector"
    }

    private func flush() throws {
        guard !batch.isEmpty else { return }
        savedBytes += try save(batch)
        saved += batch.count
        batch.removeAll(keepingCapacity: true)
        batchBytes = 0
    }

    private func stop(_ failure: OfflineAtlasError?) {
        guard !stopped else { return }
        stopped = true
        session?.invalidateAndCancel()
        session = nil
        pending.removeAll()
        var reason = failure
        do { try flush() }
        catch { reason = error as? OfflineAtlasError ?? .storage }
        if cancelled { reason = .cancelled }
        let outcome = complete(reason)
        refresh(reason: outcome)
    }

    private func accept(_ data: Data, cell: OfflineCell, edition: String) throws {
        guard Self.valid(data, terrain: cell.terrain) else { throw OfflineAtlasError.invalidTile }
        let tile = OfflineAtlas.Tile(cell: cell, data: data, edition: edition)
        batch.append(tile)
        batchBytes += tile.data.count
        if batch.count >= 12 || batchBytes >= 512 * 1024 { try flush() }
    }

    private func outstandingBytes(terrain: Bool) -> Int {
        pending.values.reduce(0) { total, request in
            guard request.cell?.terrain == terrain else { return total }
            return total + max(0, request.reservedBytes - request.bytes.count)
        }
    }

    private func advance() {
        guard !stopped else { return }
        do {
            while index < quote.missing.count && pending.count < Self.workers {
                guard !cancelled else { return stop(.cancelled) }
                let cell = quote.missing[index]
                // Reduce parallelism near a cap, rather than rejecting four
                // unknown-size responses that would fit one at a time.
                let remaining = cell.terrain ? OfflineQuote.terrainBytesLimit - terrainBytes
                    : OfflineQuote.vectorBytesLimit - vectorBytes
                let inFlight = pending.values.filter { $0.cell?.terrain == cell.terrain }.count
                if inFlight > 0 && remaining < (inFlight + 1) * 4 * 1024 * 1024 { break }
                if remaining <= 0 { return stop(cell.terrain ? .terrainLimit : .vectorLimit) }
                index += 1
                if cell.terrain {
                    if let cache, case let .hit(data, _) = cache.cachedTile(
                        providerKey: "terrain_terrarium", z: cell.z, x: cell.x, y: cell.y
                    ), Self.valid(data, terrain: true) {
                        guard Self.budgetAllows(received: terrainBytes,
                                                outstanding: outstandingBytes(terrain: true),
                                                requested: data.count,
                                                limit: OfflineQuote.terrainBytesLimit) else {
                            return stop(.terrainLimit)
                        }
                        terrainBytes += data.count
                        promotedBytes += data.count
                        try accept(data, cell: cell, edition: "terrarium")
                        promoted += 1
                        if batch.isEmpty { refresh() }
                        continue
                    }
                    guard let url = SimNavOnlineTileCache.providers["terrain_terrarium"]?
                        .requestURLs(z: cell.z, x: cell.x, y: cell.y).first else { return stop(.source) }
                    fetch(url, cell: cell)
                } else {
                    guard let edition else { return stop(.source) }
                    let path = "\(edition)/\(cell.z)/\(cell.x)/\(cell.y).pbf"
                    fetch(Self.metadataURL.appendingPathComponent(path), cell: cell)
                }
            }
            if pending.isEmpty { return stop(nil) }
            refresh()
        } catch {
            stop(error as? OfflineAtlasError ?? .storage)
        }
    }

    private func fetch(_ url: URL, cell: OfflineCell?) {
        guard let session else { return }
        var request = URLRequest(url: url)
        request.setValue(Self.userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        let task = session.dataTask(with: request)
        pending[task.taskIdentifier] = Request(cell: cell)
        if cell == nil { refresh() }
        task.resume()
    }

    // The service rotates snapshots. Never let metadata direct the app to
    // another host, an arbitrary path, or a URL supplied by a browser client.
    static func isEdition(_ version: String) -> Bool {
        version.utf8.count == 18 &&
            version.range(of: #"^[0-9]{8}_[0-9]{6}_pt$"#, options: .regularExpression) != nil
    }

    static func version(from data: Data) throws -> String {
        guard let metadata = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let templates = metadata["tiles"] as? [String] else { throw OfflineAtlasError.source }
        let prefix = metadataURL.absoluteString + "/"
        let suffix = "/{z}/{x}/{y}.pbf"
        for template in templates where template.hasPrefix(prefix) && template.hasSuffix(suffix) {
            let version = String(template.dropFirst(prefix.count).dropLast(suffix.count))
            if isEdition(version) { return version }
        }
        throw OfflineAtlasError.source
    }

    static func valid(_ data: Data, terrain: Bool) -> Bool {
        if terrain {
            return validTerrariumPNG(data)
        }
        let tile: Data
        if data.starts(with: [0x1f, 0x8b]) {
            guard let inflated = SimNavGzipDecompressor.decompress(data) else { return false }
            tile = inflated
        } else { tile = data }
        // A tile is a sequence of length-delimited layers. Validate required
        // fields and skip opaque feature data without allocating per feature.
        return tile.withUnsafeBytes { raw in
            let bytes = raw.bindMemory(to: UInt8.self)
            var index = 0
            func number(until end: Int) -> Int? {
                var value = 0
                for shift in stride(from: 0, through: 28, by: 7) {
                    guard index < end else { return nil }
                    let byte = bytes[index]
                    index += 1
                    value |= Int(byte & 127) << shift
                    if byte < 128 { return value }
                }
                return nil
            }
            while index < bytes.count {
                guard number(until: bytes.count) == 0x1a, let size = number(until: bytes.count),
                      size <= bytes.count - index else { return false }
                let end = index + size
                var named = false, versioned = false
                while index < end {
                    guard let tag = number(until: end), tag >= 8 else { return false }
                    switch tag & 7 {
                    case 0:
                        guard let value = number(until: end) else { return false }
                        if tag == 0x78 { versioned = value == 1 || value == 2 }
                    case 2:
                        guard let length = number(until: end), length <= end - index else { return false }
                        if tag == 0x0a { named = length > 0 }
                        index += length
                    default: return false
                    }
                }
                guard named && versioned else { return false }
            }
            return index > 0
        }
    }

    private static let pngCRCTable: [UInt32] = (0..<256).map { index in
        var value = UInt32(index)
        for _ in 0..<8 { value = (value >> 1) ^ (value & 1 == 0 ? 0 : 0xedb88320) }
        return value
    }

    private static func pngCRC(_ data: Data) -> UInt32 {
        var crc = UInt32.max
        data.withUnsafeBytes { bytes in
            for byte in bytes.bindMemory(to: UInt8.self) {
                crc = pngCRCTable[Int((crc ^ UInt32(byte)) & 255)] ^ (crc >> 8)
            }
        }
        return ~crc
    }

    private static func uint32(_ data: Data, at offset: Int) -> UInt32 {
        UInt32(data[offset]) << 24 | UInt32(data[offset + 1]) << 16
            | UInt32(data[offset + 2]) << 8 | UInt32(data[offset + 3])
    }

    private static func validTerrariumPNG(_ data: Data) -> Bool {
        let signature: [UInt8] = [137,80,78,71,13,10,26,10]
        guard data.count >= 57, data.starts(with: signature) else { return false }
        var offset = data.startIndex + 8
        var chunkIndex = 0
        var sawImageData = false

        while offset <= data.endIndex - 12 {
            let length = Int(uint32(data, at: offset))
            guard length <= data.endIndex - offset - 12 else { return false }
            let typeStart = offset + 4
            let payloadStart = offset + 8
            let checksumStart = payloadStart + length
            let type = data[typeStart..<payloadStart]
            let checksumData = data[typeStart..<checksumStart]
            guard pngCRC(checksumData) == uint32(data, at: checksumStart) else { return false }

            if chunkIndex == 0 {
                guard type.elementsEqual([73,72,68,82]), length == 13,
                      uint32(data, at: payloadStart) == 256,
                      uint32(data, at: payloadStart + 4) == 256,
                      data[payloadStart + 8] == 8,
                      data[payloadStart + 9] == 2 || data[payloadStart + 9] == 6,
                      data[payloadStart + 10] == 0, data[payloadStart + 11] == 0,
                      data[payloadStart + 12] == 0 else { return false }
            } else if type.elementsEqual([73,68,65,84]) {
                guard length > 0 else { return false }
                sawImageData = true
            } else if type.elementsEqual([73,69,78,68]) {
                return length == 0 && sawImageData && checksumStart + 4 == data.endIndex
            } else if type.first.map({ $0 & 32 == 0 }) == true {
                // Unknown critical chunks cannot be safely ignored.
                return false
            }

            offset = checksumStart + 4
            chunkIndex += 1
        }
        return false
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
        guard !stopped, let request = pending[dataTask.taskIdentifier], !cancelled else {
            completionHandler(.cancel)
            return
        }
        let status = (response as? HTTPURLResponse)?.statusCode
        guard status == 200, response.expectedContentLength <= request.limit else {
            completionHandler(.cancel)
            if status == 429 { stop(.throttled) }
            else if status == 404 && request.cell?.terrain == false { stop(.editionExpired) }
            else { stop(status == 200 ? .invalidTile : .network) }
            return
        }
        if let cell = request.cell {
            let terrain = cell.terrain
            let received = terrain ? terrainBytes : vectorBytes
            let outstanding = outstandingBytes(terrain: terrain)
            let limit = terrain ? OfflineQuote.terrainBytesLimit : OfflineQuote.vectorBytesLimit
            // URLSession can expand a content-encoded response. Reserve
            // its whole allowance unless the unencoded size is known.
            let encoding = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Encoding")
            let length = Int(response.expectedContentLength)
            let reserve = length > 0 && (encoding == nil || encoding?.lowercased() == "identity")
                ? length : min(request.limit, max(0, limit - received - outstanding))
            guard reserve > 0, Self.budgetAllows(received: received, outstanding: outstanding,
                                                 requested: reserve, limit: limit) else {
                completionHandler(.cancel)
                stop(terrain ? .terrainLimit : .vectorLimit)
                return
            }
            pending[dataTask.taskIdentifier]?.reservedBytes = reserve
            refresh()
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        let key = dataTask.taskIdentifier
        guard !stopped, let request = pending[key] else { return }
        guard !cancelled else { return stop(.cancelled) }
        networkBytes += data.count
        if request.cell == nil { metadataBytes += data.count }
        guard request.bytes.count + data.count <= request.limit else { return stop(.invalidTile) }
        pending[key]?.bytes.append(data)
        if let cell = request.cell {
            let terrain = cell.terrain
            let current = terrain ? terrainBytes : vectorBytes
            let limit = terrain ? OfflineQuote.terrainBytesLimit : OfflineQuote.vectorBytesLimit
            let (received, overflow) = current.addingReportingOverflow(data.count)
            let outstanding = outstandingBytes(terrain: terrain)
            guard !overflow, Self.budgetAllows(received: received, outstanding: outstanding,
                                               requested: 0, limit: limit) else {
                return stop(terrain ? .terrainLimit : .vectorLimit)
            }
            if terrain { terrainBytes = received } else { vectorBytes = received }
        }
        refresh()
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard !stopped, let request = pending.removeValue(forKey: task.taskIdentifier) else { return }
        guard !cancelled else { return stop(.cancelled) }
        guard error == nil else { return stop(.network) }
        do {
            if let cell = request.cell {
                try accept(request.bytes, cell: cell, edition: cell.terrain ? "terrarium" : edition ?? "")
            } else {
                let nextEdition = try Self.version(from: request.bytes)
                let nextQuote = try resolveEdition(nextEdition)
                let revisedEstimateIncreased = nextQuote.budget.exceeds(quote.budget)
                edition = nextEdition
                quote = nextQuote
                lock.withLock { report.merge(nextQuote.payload) { _, updated in updated } }
                if let reason = nextQuote.blocked { return stop(reason) }
                // Never charge for a larger download than the user chose
                // when their estimate was based on an older local snapshot.
                if revisedEstimateIncreased { return stop(.editionChanged) }
            }
            advance()
        } catch {
            stop(error as? OfflineAtlasError ?? .storage)
        }
    }
}
