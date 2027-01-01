import Foundation
#if canImport(Compression)
import Compression
#endif
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
#if canImport(SQLite3)
import SQLite3
#elseif canImport(CSQLite)
import CSQLite
#else
#error("SQLite3 or CSQLite is required to build SimNavCore")
#endif

struct OfflineTileResult {
    let data: Data
    let contentType: String
    let headers: [String: String]
}

struct OfflineFileRangeResult {
    var fileBody: RuntimeFileBody? = nil
    let statusCode: Int
    let data: Data
    let contentType: String
    let headers: [String: String]
}

private final class CachedOfflineTile {
    let result: OfflineTileResult

    init(result: OfflineTileResult) {
        self.result = result
    }
}

struct OfflineMapResource: Identifiable {
    let name: String
    let url: URL
    let isDirectory: Bool
    let provider: String
    let providerLabel: String
    let kind: String
    let storageLayout: String
    let format: String
    let contentType: String
    let size: Int64
    let tileCount: Int
    let bounds: [String: Any]?
    let minZoom: Int
    let maxZoom: Int
    let sourceMaxZoom: Int
    let vectorLayers: [String]
    let vectorSchema: String

    var pack: OfflinePackEntry?

    // A filename is a stable selection key, not a content identity. Give each
    // parsed import a fresh generation, even when its name and date recur.
    private let generation = UUID().uuidString.lowercased()
    var revision: String { pack?.pack.id ?? generation }
    var tileID: String { pack == nil ? id + "~" + revision : id }

    var id: String { pack?.pack.id ?? "local-" + url.lastPathComponent.utf8.map { String(format: "%02x", $0) }.joined() }

    func payload(active: Bool) -> [String: Any] {
        var item: [String: Any] = [
            "name": name,
            "id": id,
            "tile_id": tileID,
            "revision": revision,
            "file_name": url.lastPathComponent,
            "can_compact": false,
            "label": name,
            "provider": provider,
            "provider_label": providerLabel,
            "kind": kind,
            "storage_layout": storageLayout,
            "format": format,
            "content_type": contentType,
            "active": active,
            "size_bytes": size,
            "tile_count": tileCount,
            "bounds": bounds ?? NSNull(),
            "min_zoom": minZoom,
            "max_zoom": maxZoom,
            "source_max_zoom": sourceMaxZoom,
            "vector_layers": vectorLayers,
            "vector_schema": vectorSchema
        ]
        if let pack { item.merge(pack.payload) { _, new in new } }
        return item
    }
}

private struct OfflineMapImportError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

final class MapStore {
    private let fileManager: FileManager
    private let rootDirectory: URL
    private let queue = DispatchQueue(label: "com.navplanner.map-store", qos: .utility)
    private let tileCache = NSCache<NSString, CachedOfflineTile>()
    private var atlas: OfflineAtlas?
    // Mutations stay on the catalogue queue. Polling only needs a retained
    // reference, never a place in line behind file imports or tile decoding.
    private let transferLock = NSLock()
    private var transfer: OfflineTransfer?
    private var downloadJob: OfflineTransfer? {
        get { transferLock.withLock { transfer } }
        set { transferLock.withLock { transfer = newValue } }
    }
    private let downloadConfiguration: URLSessionConfiguration
    private var atlasDirectory: URL { rootDirectory.appendingPathComponent(".offline-atlas", isDirectory: true) }
    private var catalog: [OfflineMapResource]?
    private struct FileStamp: Equatable {
        let modified: Date?
        let created: Date?
        let number: UInt64?
        let size: UInt64?
    }
    private var catalogByURL: [URL: (stamp: [URL: FileStamp], resource: OfflineMapResource)] = [:]
    private var activeID: String?
    private var catalogChecked = Date.distantPast
    private var catalogStamp: [URL: FileStamp] = [:]
    private var tileReaders: [URL: TileReader] = [:]

    private final class TileReader {
        let db: OpaquePointer
        var statement: OpaquePointer?
        init(_ db: OpaquePointer) { self.db = db }
        deinit {
            sqlite3_finalize(statement)
            sqlite3_close(db)
        }
    }

    private func invalidateResourceCaches(for resourceURL: URL) {
        let normalized = resourceURL.standardizedFileURL
        catalogByURL.removeValue(forKey: normalized)
        tileReaders.removeValue(forKey: normalized)
        tileReaders.removeValue(forKey: normalized.appendingPathComponent("tiles.sqlite").standardizedFileURL)
        // Old NSCache entries are unreachable by generation and evict under
        // the existing count/cost limits. No reverse index can drift behind.
        catalogChecked = .distantPast
    }

    private func stamp(_ url: URL) -> FileStamp {
        let attrs = try? fileManager.attributesOfItem(atPath: url.path)
        return FileStamp(modified: attrs?[.modificationDate] as? Date,
                         created: attrs?[.creationDate] as? Date,
                         number: (attrs?[.systemFileNumber] as? NSNumber)?.uint64Value,
                         size: (attrs?[.size] as? NSNumber)?.uint64Value)
    }

    private func resourceStamps(for url: URL, isDirectory: Bool) -> [URL: FileStamp] {
        var result = [url: stamp(url)]
        if isDirectory {
            for name in ["metadata.json", "tiles.sqlite", "resource.pmtiles", "tiles"] {
                let child = url.appendingPathComponent(name)
                result[child] = stamp(child)
            }
        }
        return result
    }

    private func catalogStamps(_ resources: [OfflineMapResource]) -> [URL: FileStamp] {
        var stamps = [rootDirectory: stamp(rootDirectory), activeFileURL: stamp(activeFileURL)]
        for resource in resources where resource.pack == nil {
            stamps.merge(resourceStamps(for: resource.url, isDirectory: resource.isDirectory)) { _, new in new }
        }
        return stamps
    }

    init(fileManager: FileManager = .default, rootDirectory: URL? = nil,
         downloadConfiguration: URLSessionConfiguration = .ephemeral) {
        self.downloadConfiguration = downloadConfiguration
        self.fileManager = fileManager
        let directory: URL
        if let rootDirectory {
            directory = rootDirectory
        } else {
            let base = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? fileManager.temporaryDirectory
            let supportRoot = base.appendingPathComponent("NavPlanner", isDirectory: true)
            directory = supportRoot.appendingPathComponent("MapOffline", isDirectory: true)
        }
        // Resolve only after creation: a missing child can keep a /tmp alias
        // while contentsOfDirectory later yields its /private/tmp equivalent.
        try? fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
        self.rootDirectory = directory.resolvingSymlinksInPath().standardizedFileURL
        tileCache.countLimit = 512
        tileCache.totalCostLimit = 32 * 1024 * 1024
    }

    deinit { downloadJob?.cancel() }

    private func localAtlas() throws -> OfflineAtlas {
        if let atlas { return atlas }
        let newStore = try OfflineAtlas(directory: atlasDirectory)
        atlas = newStore
        return newStore
    }

    private func packEntries() throws -> [OfflinePackEntry] {
        if atlas == nil && !fileManager.fileExists(atPath: atlasDirectory.path) { return [] }
        return try localAtlas().entries()
    }

    func statusPayload() -> [String: Any] {
        queue.sync {
            statusPayloadLocked(resources: scanResources(checkChanges: true))
        }
    }

    func importResource(from sourceURL: URL) throws -> [String: Any] {
        let supportedExtensions = Set(["pmtiles", "mbtiles", "sqlite", "sqlite3"])
        let source = sourceURL.standardizedFileURL
        let values = try source.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        let fileSize = Int64(values.fileSize ?? 0)
        guard values.isRegularFile == true else {
            throw OfflineMapImportError(message: "离线地图导入源不是普通文件。")
        }
        guard fileSize > 0 else {
            throw OfflineMapImportError(message: "离线地图文件为空。")
        }
        guard fileSize <= 64 * 1_024 * 1_024 * 1_024 else {
            throw OfflineMapImportError(message: "离线地图文件超过 64 GiB 上限。")
        }
        let pathExtension = source.pathExtension.lowercased()
        guard supportedExtensions.contains(pathExtension) else {
            throw OfflineMapImportError(message: "仅支持 PMTiles、MBTiles、SQLite 或 SQLite3 地图包。")
        }

        try fileManager.createDirectory(at: rootDirectory, withIntermediateDirectories: true)
        let stagingRoot = rootDirectory.appendingPathComponent(
            ".import-\(UUID().uuidString)",
            isDirectory: true
        )
        try fileManager.createDirectory(at: stagingRoot, withIntermediateDirectories: true)
        defer { try? fileManager.removeItem(at: stagingRoot) }

        let baseName = safeResourceName(source.deletingPathExtension().lastPathComponent)
        let stagedURL = stagingRoot.appendingPathComponent("\(baseName).\(pathExtension)")
        try fileManager.copyItem(at: source, to: stagedURL)
        try validateImportedMap(at: stagedURL, pathExtension: pathExtension)

        return try queue.sync {
            var targetName = "\(baseName).\(pathExtension)"
            var suffix = 2
            while fileManager.fileExists(atPath: rootDirectory.appendingPathComponent(targetName).path) {
                targetName = "\(baseName)-\(suffix).\(pathExtension)"
                suffix += 1
            }
            let targetURL = rootDirectory.appendingPathComponent(targetName).standardizedFileURL
            try fileManager.moveItem(at: stagedURL, to: targetURL)
            invalidateResourceCaches(for: targetURL)
            let resources = scanResources(forceRefresh: true)
            guard let imported = resources.first(where: { $0.url.standardizedFileURL == targetURL }) else {
                try? fileManager.removeItem(at: targetURL)
                invalidateResourceCaches(for: targetURL)
                throw OfflineMapImportError(message: "地图包已复制，但无法识别其瓦片布局。")
            }
            do { try writeActiveResource(imported) }
            catch {
                try? fileManager.removeItem(at: targetURL)
                invalidateResourceCaches(for: targetURL)
                throw error
            }
            var payload = statusPayloadLocked(resources: resources)
            payload["imported"] = imported.payload(active: true)
            payload["message"] = "已导入并启用离线地图：\(imported.name)"
            return payload
        }
    }

    func isActiveResourceVector() -> Bool {
        queue.sync {
            let resources = scanResources()
            return resources.first(where: { $0.id == activeID })?.kind == "vector"
        }
    }

    func isResourceVector(name: String) -> Bool {
        queue.sync {
            resolve(name, in: scanResources())?.kind == "vector"
        }
    }

    private func resourceForRead(_ name: String?) -> OfflineMapResource? {
        let resources = scanResources()
        guard let key = name ?? activeID, let resource = resolve(key, in: resources) else { return nil }
        if resource.pack == nil,
           catalogByURL[resource.url]?.stamp != resourceStamps(for: resource.url, isDirectory: resource.isDirectory) {
            // An external replacement may preserve the mtime and happen inside
            // the catalogue polling interval. Close the old SQLite reader too.
            let updated = scanResources(forceRefresh: true)
            guard let next = name ?? activeID else { return nil }
            return resolve(next, in: updated)
        }
        return resource
    }

    func activeTile(z: Int, x: Int, y: Int) -> OfflineTileResult? {
        queue.sync {
            guard let resource = resourceForRead(nil) else { return nil }
            return tile(resource: resource, z: z, x: x, y: y)
        }
    }

    func resourceTile(name: String, z: Int, x: Int, y: Int) -> OfflineTileResult? {
        queue.sync {
            guard let resource = resourceForRead(name) else {
                return nil
            }
            return tile(resource: resource, z: z, x: x, y: y)
        }
    }

    func pmtilesFileResponse(name: String, rangeHeader: String?, head: Bool = false) -> OfflineFileRangeResult? {
        queue.sync {
            guard let resource = resourceForRead(name),
                  let url = pmtilesURL(for: resource) else {
                return nil
            }
            return fileRangeResponse(url: url, contentType: "application/octet-stream", rangeHeader: rangeHeader,
                                     head: head, pinned: name == resource.tileID)
        }
    }

    /// Older clients send display names. Never guess when more than one file matches.
    private func resolve(_ value: String, in resources: [OfflineMapResource]) -> OfflineMapResource? {
        if value.hasPrefix("local-"), value.contains("~") {
            // A stale page must not resolve a retired generation by display name.
            return resources.first { $0.tileID == value }
        }
        if let match = resources.first(where: { $0.id == value }) { return match }
        guard !value.isEmpty else { return nil }
        let matches = resources.filter { $0.name == value || $0.name == safeResourceName(value) }
        return matches.count == 1 ? matches[0] : nil
    }

    func selectResource(name: String) -> [String: Any] {
        queue.sync {
            let resources = scanResources(checkChanges: true)
            guard let resource = resolve(name, in: resources), resource.kind != "unsupported" else {
                return ["error": "资源不可用或名称不唯一，请刷新后重新选择。"]
            }
            do {
                try writeActiveResource(resource)
                return statusPayloadLocked(resources: resources)
            } catch { return ["error": error.localizedDescription] }
        }
    }

    func deleteResource(name: String) -> [String: Any] {
        queue.sync {
            let resources = scanResources(checkChanges: true)
            if let job = downloadJob?.snapshot, job["running"] as? Bool == true, job["id"] as? String == name {
                return ["error": "busy"]
            }
            guard let resource = resolve(name, in: resources) else {
                do {
                    guard try packEntries().contains(where: { $0.pack.id == name && !$0.ready }) else {
                        return ["error": "missing"]
                    }
                    try localAtlas().remove(id: name)
                    downloadJob = downloadJob?.snapshot["id"] as? String == name ? nil : downloadJob
                    return statusPayloadLocked(resources: scanResources(forceRefresh: true))
                } catch { return ["error": "storage"] }
            }
            let selected = activeID == resource.id
            do {
                let next = resources.first { $0.id != resource.id && $0.kind != "unsupported" }
                if selected {
                    if let next { try writeActiveResource(next) }
                    else if fileManager.fileExists(atPath: activeFileURL.path) { try fileManager.removeItem(at: activeFileURL) }
                }
                invalidateResourceCaches(for: resource.url)
                do {
                    if resource.pack != nil { try localAtlas().remove(id: resource.id) }
                    else { try fileManager.removeItem(at: resource.url) }
                } catch {
                    if selected { try writeActiveResource(resource) }
                    throw error
                }
                if downloadJob?.snapshot["id"] as? String == resource.id { downloadJob = nil }
                return statusPayloadLocked(resources: scanResources(forceRefresh: true))
            } catch { return ["error": "storage"] }
        }
    }

    func compactResource(name: String) -> [String: Any] {
        ["supported": false, "error": "暂不支持压缩迁移；原离线地图未改变。"]
    }

    func estimateDownload(payload: [String: Any]) throws -> [String: Any] {
        // A running job already publishes an immutable snapshot. A stale ID
        // means the client must reconcile the catalogue, not adopt another job.
        if let id = payload["progress_id"] as? String {
            guard let job = downloadJob?.snapshot,
                  job["id"] as? String == id || job["transfer_id"] as? String == id else {
                return ["download_job": NSNull()]
            }
            return ["download_job": job]
        }
        if let id = payload["resume_id"] as? String {
            return try queue.sync { try localAtlas().resume(id: id).payload }
        }
        let coverage = try OfflineCoverage(payload: payload)
        var result = try queue.sync { () throws -> [String: Any] in
            let store = try localAtlas()
            var pack = OfflinePack(name: "", coverage: coverage)
            pack.vectorEdition = store.latestVectorEdition
            let quote = try store.quote(pack: pack, cells: coverage.cells)
            var result = quote.payload
            if !coverage.checkpoints.isEmpty {
                let missing = Set(quote.missing)
                result["checkpoints"] = coverage.checkpoints.mapValues { cells in
                    let gaps = cells.intersection(missing)
                    let dem = gaps.filter(\.terrain).count
                    return ["total": cells.count, "new_vector_tiles": gaps.count - dem, "new_dem_tiles": dem]
                }
                result["matching_pack"] = try store.matchingPack(cells: coverage.cells)
            }
            return result
        }
        // Share the exact highest-zoom footprint with the preview. Sending
        // compact XYZ pairs avoids separate Web and native planning math.
        result["preview"] = coverage.cells.compactMap { cell -> [Int]? in
            guard cell.z == coverage.vectorZoom && !cell.terrain else { return nil }
            return [cell.x, cell.y]
        }
        return result
    }

    func startDownload(payload: [String: Any], onlineCache: SimNavOnlineTileCache? = nil) -> [String: Any] {
        do {
            let resume = payload["resume_id"] as? String
            let coverage = try resume == nil ? OfflineCoverage(payload: payload) : nil
            return try queue.sync {
                guard downloadJob?.snapshot["running"] as? Bool != true else { throw OfflineAtlasError.busy }
                let store = try localAtlas()
                let quote: OfflineQuote
                if let resume {
                    quote = try store.resume(id: resume)
                } else if let coverage {
                    let name = (payload["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                    let fallback = "Aero · z\(coverage.vectorZoom) · \(Int(Date().timeIntervalSince1970))"
                    let pack = OfflinePack(name: name.isEmpty ? fallback : name, coverage: coverage)
                    var quotePack = pack
                    quotePack.vectorEdition = store.latestVectorEdition
                    quote = try store.quote(pack: quotePack, cells: coverage.cells)
                } else { throw OfflineAtlasError.invalid }
                if let reason = quote.blocked { throw reason }
                // Recalculate on this queue immediately before committing. A
                // stale estimate (another window, cache eviction, edition
                // change) must not silently authorize a larger transfer.
                if let confirmed = payload["confirmed_quote"] {
                    guard let approved = confirmed as? [String: Any],
                          let vector = approved["vector_bytes"] as? Int,
                          let dem = approved["dem_bytes"] as? Int,
                          let reused = approved["reused"] as? Int,
                          approved["vector_edition"] as? String == quote.pack.vectorEdition,
                          vector >= quote.vectorBytes, dem >= quote.terrainBytes,
                          reused <= quote.budget.reused else { throw OfflineAtlasError.editionChanged }
                } else if let original = quote.pack.initialBudget, quote.budget.exceeds(original) {
                    throw OfflineAtlasError.editionChanged
                }
                let needsEdition = quote.missing.contains { !$0.terrain }
                    && (resume == nil || quote.pack.vectorEdition == nil)
                if let coverage {
                    var pack = quote.pack
                    // A local estimate can refer to a previous snapshot. Bind
                    // the new selection only after metadata confirms its edition.
                    pack.initialBudget = quote.budget
                    if needsEdition { pack.vectorEdition = nil }
                    try store.begin(pack, cells: coverage.cells)
                }
                _ = scanResources(checkChanges: true)
                let previous = activeID
                let job = OfflineTransfer(
                    quote: quote, cache: onlineCache, configuration: downloadConfiguration,
                    checkEdition: needsEdition,
                    resolveEdition: { [weak self] edition in
                        guard let self else { throw OfflineAtlasError.cancelled }
                        return try self.queue.sync { try store.resolveVectorEdition(packID: quote.pack.id, edition: edition) }
                    },
                    save: { [weak self] tiles in
                        guard let self else { throw OfflineAtlasError.cancelled }
                        return try self.queue.sync { try store.save(tiles) }
                    },
                    complete: { [weak self] failure in
                        guard let self else { return .cancelled }
                        return self.queue.sync {
                            if let failure { return failure }
                            do {
                                try store.finish(id: quote.pack.id)
                                let shouldSelect = self.activeID == previous
                                let resources = self.scanResources(forceRefresh: true)
                                guard let pack = resources.first(where: { $0.id == quote.pack.id }) else { return .storage }
                                if shouldSelect { try self.writeActiveResource(pack) }
                                return nil
                            } catch { return .storage }
                        }
                    }
                )
                downloadJob = job
                let initial = job.snapshot
                job.start()
                return initial
            }
        } catch {
            let reason = (error as? OfflineAtlasError ?? .storage).rawValue
            return ["running": false, "aborted": true, "reason": reason, "message": reason]
        }
    }

    func cancelDownload(id: String? = nil) -> [String: Any] {
        queue.sync {
            guard let job = downloadJob, job.snapshot["running"] as? Bool == true,
                  id == nil || job.snapshot["id"] as? String == id || job.snapshot["transfer_id"] as? String == id else {
                return ["running": false, "aborted": true, "reason": "missing"]
            }
            job.cancel()
            return job.snapshot
        }
    }

    func elevationTile(id: String, z: Int, x: Int, y: Int) -> Data? {
        guard (0...13).contains(z), (0..<(1 << z)).contains(x), (0..<(1 << z)).contains(y) else { return nil }
        return queue.sync {
            guard let resource = scanResources().first(where: { $0.id == id }),
                  let maxZoom = resource.pack?.pack.terrainZoom, z <= maxZoom else { return nil }
            return try? atlas?.read(OfflineCell(z: z, x: x, y: y, terrain: true), packID: id)
        }
    }

    private func scanResources(forceRefresh: Bool = false, checkChanges: Bool = false) -> [OfflineMapResource] {
        if !forceRefresh, let catalog {
            if !checkChanges, Date().timeIntervalSince(catalogChecked) < 1 { return catalog }
            catalogChecked = Date()
            if catalogStamps(catalog) == catalogStamp { return catalog }
        }
        try? fileManager.createDirectory(at: rootDirectory, withIntermediateDirectories: true)
        guard let items = try? fileManager.contentsOfDirectory(
            at: rootDirectory,
            includingPropertiesForKeys: [.fileSizeKey, .isDirectoryKey, .isRegularFileKey],
            options: [.skipsHiddenFiles]
        ) else {
            return []
        }

        let currentURLs = Set(items.map(\.standardizedFileURL))
        for staleURL in Array(catalogByURL.keys) where !currentURLs.contains(staleURL) {
            invalidateResourceCaches(for: staleURL)
        }

        var resources: [OfflineMapResource] = []
        resources.reserveCapacity(items.count)
        for rawURL in items {
            let url = rawURL.standardizedFileURL
            let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .isRegularFileKey])
            let isDirectory = values?.isDirectory == true
            let isRegularFile = values?.isRegularFile == true
            guard isDirectory || isRegularFile else { continue }

            let stamp = resourceStamps(for: url, isDirectory: isDirectory)
            if let cached = catalogByURL[url],
               cached.stamp == stamp {
                resources.append(cached.resource)
                continue
            }

            invalidateResourceCaches(for: url)
            let parsed: OfflineMapResource?
            if isDirectory {
                parsed = directoryResource(url: url)
            } else {
                parsed = fileResource(url: url)
            }
            if let parsed {
                catalogByURL[url] = (stamp: stamp, resource: parsed)
                resources.append(parsed)
            }
        }
        for item in (try? packEntries()) ?? [] where item.ready {
            let pack = item.pack
            resources.append(OfflineMapResource(
                name: pack.name, url: atlasDirectory.appendingPathComponent(pack.id), isDirectory: false,
                provider: "openfreemap_vector", providerLabel: "OpenFreeMap", kind: "vector",
                storageLayout: "atlas_v2", format: "pbf", contentType: "application/vnd.mapbox-vector-tile",
                size: item.bytes, tileCount: pack.total, bounds: pack.bounds.payload,
                minZoom: pack.minZoom, maxZoom: 20, sourceMaxZoom: pack.vectorZoom,
                vectorLayers: [], vectorSchema: "openmaptiles", pack: item
            ))
        }
        resources.sort { $0.name == $1.name ? $0.id < $1.id : $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        catalog = resources
        catalogChecked = Date()
        catalogStamp = catalogStamps(resources)
        let available = resources.filter { $0.kind != "unsupported" }
        if let data = try? Data(contentsOf: activeFileURL),
           let marker = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let requested = (marker["id"] ?? marker["name"] ?? marker["active"]) as? String ?? ""
            activeID = resolve(requested, in: available)?.id
            if activeID == nil && !available.contains(where: { $0.name == requested }) { activeID = available.first?.id }
        } else { activeID = available.first?.id }
        return resources
    }

    private func directoryResource(url: URL) -> OfflineMapResource? {
        let metadata = loadMetadata(directory: url)
        let tilesSQLiteURL = url.appendingPathComponent("tiles.sqlite")
        let pmtilesURL = url.appendingPathComponent("resource.pmtiles")
        let tilesDirectoryURL = url.appendingPathComponent("tiles", isDirectory: true)
        let hasSQLite = fileManager.fileExists(atPath: tilesSQLiteURL.path)
        let hasPMTiles = fileManager.fileExists(atPath: pmtilesURL.path)
        let hasTilesDir = fileManager.fileExists(atPath: tilesDirectoryURL.path)
        let hasKnownStorage = hasSQLite || hasPMTiles || hasTilesDir
        guard metadata != nil || hasKnownStorage else {
            return nil
        }

        let pmHeader = hasPMTiles ? (try? pmtilesHeader(pmtilesURL)) : nil
        let rawName = stringValue(metadata?["name"]) ?? url.lastPathComponent
        let name = safeResourceName(rawName)
        let provider = stringValue(metadata?["provider"]) ?? "local_import"
        let providerLabel = stringValue(metadata?["provider_label"]) ?? "本地导入"
        let format = stringValue(metadata?["format"]) ?? (hasPMTiles ? "pbf" : "png")
        let contentType = stringValue(metadata?["content_type"]) ?? contentType(forFormat: format)
        let storageLayout = stringValue(metadata?["storage_layout"])
            ?? (hasPMTiles ? "pmtiles_v1" : (hasSQLite ? "sqlite_v1" : "files_legacy"))
        let kind: String
        if hasPMTiles && pmHeader == nil && !hasSQLite && !hasTilesDir {
            kind = "unsupported"
        } else {
            kind = stringValue(metadata?["kind"]) ?? kindForContentType(contentType, format: format, storageLayout: storageLayout)
        }
        let tileCount: Int
        let sizeBytes: Int64
        let minZoom: Int
        let maxZoom: Int
        if hasPMTiles, let pmHeader {
            tileCount = intValue(metadata?["tile_count"]) ?? pmHeader.count
            sizeBytes = directorySize(url)
            minZoom = intValue(metadata?["min_zoom"]) ?? pmHeader.min
            maxZoom = intValue(metadata?["max_zoom"]) ?? pmHeader.max
        } else {
            let sqliteRange = hasSQLite ? sqliteZoomRange(url: tilesSQLiteURL, layout: "sqlite_v1") : nil
            tileCount = (hasSQLite ? sqliteTileCount(url: tilesSQLiteURL, layout: "sqlite_v1") : nil)
                ?? intValue(metadata?["tile_count"]) ?? 0
            sizeBytes = directorySize(url)
            minZoom = intValue(metadata?["min_zoom"]) ?? sqliteRange?.min ?? 0
            maxZoom = intValue(metadata?["max_zoom"]) ?? sqliteRange?.max ?? 14
        }
        let bounds = (metadata?["bounds"] as? [String: Any]) ?? pmHeader?.bounds
        var vectorLayers: [String] = []
        var vectorSchema = "unknown"
        if kind == "vector" {
            if let explicitLayers = metadata?["vector_layers"] as? [String] {
                vectorLayers = explicitLayers.filter { !$0.isEmpty }
            } else if let pmHeader {
                vectorLayers = pmHeader.vectorLayers
            } else if hasSQLite, let db = openSQLiteReadOnly(tilesSQLiteURL) {
                defer { sqlite3_close(db) }
                let sqliteMeta = sqliteMetadata(db)
                if let jsonText = sqliteMeta["json"],
                   let jsonData = jsonText.data(using: .utf8),
                   let metaJSON = (try? JSONSerialization.jsonObject(with: jsonData)) as? [String: Any] {
                    vectorLayers = extractVectorLayerIDs(from: metaJSON)
                }
            }
            if let explicitSchema = stringValue(metadata?["vector_schema"])?.lowercased(),
               ["protomaps", "openmaptiles"].contains(explicitSchema) {
                vectorSchema = explicitSchema
            } else if let pmHeader, pmHeader.vectorSchema != "unknown" {
                vectorSchema = pmHeader.vectorSchema
            } else {
                let hint = [rawName, providerLabel].joined(separator: " ")
                vectorSchema = detectVectorSchema(layers: vectorLayers, provider: provider, metadataHint: hint)
            }
        }
        return OfflineMapResource(
            name: name,
            url: url,
            isDirectory: true,
            provider: provider,
            providerLabel: providerLabel,
            kind: kind,
            storageLayout: storageLayout,
            format: format,
            contentType: contentType,
            size: sizeBytes,
            tileCount: tileCount,
            bounds: bounds,
            minZoom: minZoom,
            maxZoom: maxZoom,
            sourceMaxZoom: intValue(metadata?["source_max_zoom"]) ?? maxZoom,
            vectorLayers: vectorLayers,
            vectorSchema: vectorSchema
        )
    }

    private struct PMTilesHeaderInfo {
        let min: Int
        let max: Int
        let count: Int
        let bounds: [String: Any]
        let vectorLayers: [String]
        let vectorSchema: String
    }

    // PMTiles v3, little-endian fixed header plus optional JSON metadata payload.
    private func pmtilesHeader(_ url: URL) throws -> PMTilesHeaderInfo {
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let bytes = try file.read(upToCount: 127) ?? Data()
        guard bytes.count == 127, bytes.starts(with: Data("PMTiles".utf8)), bytes[7] == 3 else {
            throw OfflineMapImportError(message: "无法读取 PMTiles v3 文件头。")
        }
        func uint(_ offset: Int) -> UInt64 {
            UInt64(littleEndian: bytes.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: offset, as: UInt64.self) })
        }
        func coordinate(_ offset: Int) -> Double {
            let value = bytes.withUnsafeBytes { $0.loadUnaligned(fromByteOffset: offset, as: Int32.self) }
            return Double(Int32(littleEndian: value)) / 10_000_000
        }
        let size = try file.seekToEnd()
        for offset in [8, 24, 40, 56] {
            guard uint(offset) <= size, uint(offset + 8) <= size - uint(offset) else {
                throw OfflineMapImportError(message: "PMTiles 数据不完整。")
            }
        }
        guard bytes[99] == 1, [1, 2].contains(bytes[97]), [1, 2].contains(bytes[98]) else {
            throw OfflineMapImportError(message: "此 PMTiles 类型或压缩方式不支持；请选择 MVT 矢量包。")
        }
        // Per PMTiles v3 specification, addressed_tiles_count (offset 72) may be 0 when unknown.
        guard uint(16) > 0, uint(64) > 0, bytes[100] <= bytes[101], bytes[101] <= 30 else {
            throw OfflineMapImportError(message: "PMTiles 没有可用瓦片或缩放范围无效。")
        }
        let addressedCount = uint(72)
        let entryCount = uint(80)
        let contentCount = uint(88)
        let tileCount = addressedCount > 0 ? addressedCount : (entryCount > 0 ? entryCount : contentCount)

        let metadataOffset = uint(24)
        let metadataLength = uint(32)
        let internalCompression = bytes[97]
        var vectorLayers: [String] = []
        var vectorSchema = "unknown"
        if metadataLength > 0 && metadataLength <= 2 * 1_024 * 1_024 {
            do {
                try file.seek(toOffset: metadataOffset)
                if let rawMetadata = try file.read(upToCount: Int(metadataLength)),
                   rawMetadata.count == Int(metadataLength) {
                    let jsonBytes: Data?
                    if internalCompression == 2 {
                        jsonBytes = SimNavGzipDecompressor.decompress(rawMetadata)
                    } else {
                        jsonBytes = rawMetadata
                    }
                    if let jsonBytes,
                       let metaObject = (try? JSONSerialization.jsonObject(with: jsonBytes)) as? [String: Any] {
                        vectorLayers = extractVectorLayerIDs(from: metaObject)
                        let hint = [
                            stringValue(metaObject["name"]),
                            stringValue(metaObject["description"]),
                            stringValue(metaObject["attribution"]),
                            stringValue(metaObject["type"])
                        ].compactMap { $0 }.joined(separator: " ")
                        vectorSchema = detectVectorSchema(
                            layers: vectorLayers,
                            provider: nil,
                            metadataHint: hint
                        )
                    }
                }
            } catch {
                // Metadata JSON is optional; keep header valid when unreadable.
            }
        }
        if vectorSchema == "unknown" {
            vectorSchema = detectVectorSchema(
                layers: vectorLayers,
                provider: nil,
                metadataHint: url.deletingPathExtension().lastPathComponent
            )
        }

        return PMTilesHeaderInfo(
            min: Int(bytes[100]),
            max: Int(bytes[101]),
            count: Int(clamping: tileCount),
            bounds: ["west": coordinate(102), "south": coordinate(106), "east": coordinate(110), "north": coordinate(114)],
            vectorLayers: vectorLayers,
            vectorSchema: vectorSchema
        )
    }

    private func fileResource(url: URL) -> OfflineMapResource? {
        let ext = url.pathExtension.lowercased()
        guard ["pmtiles", "mbtiles", "sqlite", "sqlite3"].contains(ext) else {
            return nil
        }
        if ext == "pmtiles" {
            let header = try? pmtilesHeader(url)
            return OfflineMapResource(
                name: safeResourceName(url.deletingPathExtension().lastPathComponent),
                url: url,
                isDirectory: false,
                provider: "local_import",
                providerLabel: "本地导入",
                kind: header == nil ? "unsupported" : "vector",
                storageLayout: "pmtiles_v1",
                format: "pbf",
                contentType: "application/vnd.mapbox-vector-tile",
                size: fileSize(url),
                tileCount: header?.count ?? 0,
                bounds: header?.bounds,
                minZoom: header?.min ?? 0,
                maxZoom: header?.max ?? 0,
                sourceMaxZoom: header?.max ?? 0,
                vectorLayers: header?.vectorLayers ?? [],
                vectorSchema: header?.vectorSchema ?? "unknown"
            )
        }
        return sqliteFileResource(url: url)
    }

    private func sqliteFileResource(url: URL) -> OfflineMapResource? {
        guard let db = openSQLiteReadOnly(url) else {
            return nil
        }
        defer { sqlite3_close(db) }

        let metadata = sqliteMetadata(db)
        guard let layout = sqliteLayout(db) else { return nil }
        let metadataFormat = metadata["format"]?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let format: String
        if let metadataFormat, !metadataFormat.isEmpty {
            format = metadataFormat
        } else {
            format = detectSQLiteTileFormat(db: db, layout: layout) ?? "png"
        }
        let contentType = contentType(forFormat: format)
        let kind = kindForContentType(contentType, format: format, storageLayout: layout)
        let zoomRange = sqliteZoomRange(db: db, layout: layout)
        var vectorLayers: [String] = []
        var vectorSchema = "unknown"
        if kind == "vector" {
            if let jsonText = metadata["json"],
               let jsonData = jsonText.data(using: .utf8),
               let metaJSON = (try? JSONSerialization.jsonObject(with: jsonData)) as? [String: Any] {
                vectorLayers = extractVectorLayerIDs(from: metaJSON)
            }
            let hint = [
                metadata["name"],
                metadata["description"],
                metadata["attribution"],
                url.deletingPathExtension().lastPathComponent
            ].compactMap { $0 }.joined(separator: " ")
            vectorSchema = detectVectorSchema(layers: vectorLayers, provider: nil, metadataHint: hint)
        }
        return OfflineMapResource(
            name: safeResourceName(metadata["name"] ?? url.deletingPathExtension().lastPathComponent),
            url: url,
            isDirectory: false,
            provider: "local_import",
            providerLabel: "本地导入",
            kind: kind,
            storageLayout: layout,
            format: format,
            contentType: contentType,
            size: fileSize(url),
            tileCount: sqliteTileCount(db: db, layout: layout) ?? 0,
            bounds: parseBounds(metadata["bounds"]),
            minZoom: intFromString(metadata["minzoom"]) ?? zoomRange?.min ?? 0,
            maxZoom: intFromString(metadata["maxzoom"]) ?? zoomRange?.max ?? 14,
            sourceMaxZoom: intFromString(metadata["maxzoom"]) ?? zoomRange?.max ?? 14,
            vectorLayers: vectorLayers,
            vectorSchema: vectorSchema
        )
    }

    private func extractVectorLayerIDs(from metadataJSON: [String: Any]) -> [String] {
        var seen = Set<String>()
        var ids: [String] = []
        if let layers = metadataJSON["vector_layers"] as? [[String: Any]] {
            for layer in layers {
                if let rawID = stringValue(layer["id"])?.trimmingCharacters(in: .whitespacesAndNewlines),
                   !rawID.isEmpty,
                   seen.insert(rawID).inserted {
                    ids.append(rawID)
                }
            }
        }
        if ids.isEmpty,
           let tilestats = metadataJSON["tilestats"] as? [String: Any],
           let statLayers = tilestats["layers"] as? [[String: Any]] {
            for layer in statLayers {
                if let rawID = stringValue(layer["layer"])?.trimmingCharacters(in: .whitespacesAndNewlines),
                   !rawID.isEmpty,
                   seen.insert(rawID).inserted {
                    ids.append(rawID)
                }
            }
        }
        return ids
    }

    private func detectVectorSchema(layers: [String], provider: String?, metadataHint: String?) -> String {
        let layerSet = Set(layers.map { $0.lowercased() })
        let protomapsSignatures = ["earth", "roads", "boundaries", "places", "physical_line", "physical_point", "transit"]
        let openMapTilesSignatures = ["landcover", "transportation", "boundary", "place", "aeroway", "water_name", "transportation_name", "park", "mountain_peak"]

        let protomapsScore = protomapsSignatures.filter { layerSet.contains($0) }.count
        let openMapTilesScore = openMapTilesSignatures.filter { layerSet.contains($0) }.count

        if protomapsScore > 0 {
            if protomapsScore > openMapTilesScore
                || (layerSet.contains("earth") && (layerSet.contains("roads") || layerSet.contains("boundaries") || layerSet.contains("places"))) {
                return "protomaps"
            }
        }
        if openMapTilesScore > 0 && openMapTilesScore >= protomapsScore {
            return "openmaptiles"
        }
        if provider?.lowercased() == "openfreemap_vector" {
            return "openmaptiles"
        }
        if let hint = metadataHint?.lowercased(), !hint.isEmpty {
            if hint.contains("protomaps") {
                return "protomaps"
            }
            if hint.contains("openmaptiles") || hint.contains("openfreemap") {
                return "openmaptiles"
            }
        }
        return "unknown"
    }

    private func detectSQLiteTileFormat(db: OpaquePointer, layout: String) -> String? {
        let column = layout == "mbtiles" ? "tile_data" : "data"
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "SELECT \(column) FROM tiles WHERE \(column) IS NOT NULL LIMIT 1", -1, &statement, nil) == SQLITE_OK,
              let statement else {
            return nil
        }
        defer { sqlite3_finalize(statement) }
        guard sqlite3_step(statement) == SQLITE_ROW,
              let bytes = sqlite3_column_blob(statement, 0) else {
            return nil
        }
        let count = Int(sqlite3_column_bytes(statement, 0))
        guard count > 0 else { return nil }
        let sample = Data(bytes: bytes, count: min(count, 16))
        if isPNG(sample) { return "png" }
        if isJPEG(sample) { return "jpg" }
        if sample.count >= 12,
           sample.prefix(4).elementsEqual([0x52, 0x49, 0x46, 0x46]),
           sample[8] == 0x57, sample[9] == 0x45, sample[10] == 0x42, sample[11] == 0x50 {
            return "webp"
        }
        if sample.count >= 2, sample[0] == 0x1f, sample[1] == 0x8b {
            return "pbf"
        }
        return "pbf"
    }

    private func tile(resource: OfflineMapResource, z: Int, x: Int, y: Int) -> OfflineTileResult? {
        guard (0...30).contains(z), x >= 0, y >= 0, x < 1 << z, y < 1 << z else { return nil }
        let cacheKey = "\(resource.revision)|\(z)|\(x)|\(y)" as NSString
        // Mutable legacy directory tiles are independent files: reading one
        // directly avoids trusting a parent directory timestamp for its bytes.
        let cacheable = !resource.isDirectory
        if cacheable, let cached = tileCache.object(forKey: cacheKey) {
            return cached.result
        }

        let rawData: Data?
        switch resource.storageLayout {
        case "atlas_v2":
            guard resource.pack != nil, z <= resource.sourceMaxZoom else { return nil }
            rawData = try? atlas?.read(OfflineCell(z: z, x: x, y: y), packID: resource.id)
        case "sqlite_v1":
            rawData = readSQLiteV1Tile(resource: resource, z: z, x: x, y: y)
                ?? readFileLayoutTile(resource: resource, z: z, x: x, y: y)
        case "mbtiles":
            rawData = readMBTilesTile(resource: resource, z: z, x: x, y: y)
        case "files_legacy":
            rawData = readFileLayoutTile(resource: resource, z: z, x: x, y: y)
        default:
            rawData = nil
        }

        guard let rawData else {
            return nil
        }
        let payloadData: Data
        if resource.kind == "vector",
           rawData.count >= 2,
           rawData[rawData.startIndex] == 0x1f,
           rawData[rawData.index(after: rawData.startIndex)] == 0x8b {
            guard let decompressed = SimNavGzipDecompressor.decompress(rawData) else {
                return nil
            }
            payloadData = decompressed
        } else {
            payloadData = rawData
        }
        let result = OfflineTileResult(
            data: payloadData,
            contentType: resource.contentType,
            headers: cacheable ? [:] : ["Cache-Control": "no-store"]
        )
        if cacheable {
            tileCache.setObject(CachedOfflineTile(result: result), forKey: cacheKey, cost: payloadData.count)
        }
        return result
    }

    private func readSQLiteV1Tile(resource: OfflineMapResource, z: Int, x: Int, y: Int) -> Data? {
        let sqliteURL = resource.isDirectory ? resource.url.appendingPathComponent("tiles.sqlite") : resource.url
        return sqliteBlob(url: sqliteURL, sql: "SELECT data FROM tiles WHERE z=? AND x=? AND y=?", arguments: [z, x, y])
    }

    private func readMBTilesTile(resource: OfflineMapResource, z: Int, x: Int, y: Int) -> Data? {
        let tmsY = (1 << z) - 1 - y
        return sqliteBlob(url: resource.url,
                          sql: "SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?",
                          arguments: [z, x, tmsY])
    }

    private func readFileLayoutTile(resource: OfflineMapResource, z: Int, x: Int, y: Int) -> Data? {
        guard resource.isDirectory else { return nil }
        let extensions = candidateExtensions(format: resource.format)
        for ext in extensions {
            let modern = modernTileURL(resourceDir: resource.url, z: z, x: x, y: y, ext: ext)
            if let data = try? Data(contentsOf: modern) {
                return data
            }
            let legacy = legacyTileURL(resourceDir: resource.url, z: z, x: x, y: y, ext: ext)
            if let data = try? Data(contentsOf: legacy) {
                return data
            }
        }
        return nil
    }

    private var activeFileURL: URL { rootDirectory.appendingPathComponent("active.json") }

    private func writeActiveResource(_ resource: OfflineMapResource) throws {
        let data = try JSONSerialization.data(withJSONObject: ["id": resource.id, "name": resource.name])
        try data.write(to: activeFileURL, options: [.atomic])
        activeID = resource.id
        catalogStamp = catalogStamps(catalog ?? [])
    }

    private func statusPayloadLocked(resources: [OfflineMapResource]) -> [String: Any] {
        let active = resources.first { $0.id == activeID }
        let groups = Dictionary(grouping: resources, by: \.name)
        let entries = try? packEntries()
        let partials = entries?.filter { !$0.ready }.map(\.payload) ?? []
        let imported = resources.filter { $0.pack == nil }.reduce(Int64(0)) { $0 + $1.size }
        return [
            "active": active?.name as Any,
            "active_id": activeID as Any,
            "resources": resources.map { resource in
                var item = resource.payload(active: resource.id == activeID)
                if groups[resource.name, default: []].count > 1 {
                    item["label"] = "\(resource.name) · \(resource.url.lastPathComponent)"
                }
                return item
            },
            "providers": [["key": "openfreemap_vector", "kind": "vector", "format": "pbf",
                           "label": "OpenFreeMap", "max_zoom": 14, "recommended_source_max_zoom": 8]],
            "download_job": downloadJob?.snapshot as Any,
            "partial_packs": partials,
            "atlas_error": entries == nil,
            "atlas_bytes": atlas?.fileBytes ?? 0,
            "imported_bytes": imported,
            "max_download_tiles": OfflineQuote.vectorTileLimit,
            "max_vector_bytes": OfflineQuote.vectorBytesLimit,
            "max_dem_bytes": OfflineQuote.terrainBytesLimit,
            "download_workers": OfflineTransfer.workers
        ]
    }

    private func isJPEG(_ data: Data) -> Bool {
        data.count >= 2 && data[data.startIndex] == 0xff && data[data.index(after: data.startIndex)] == 0xd8
    }

    private func isPNG(_ data: Data) -> Bool {
        let signature: [UInt8] = [0x89, 0x50, 0x4e, 0x47]
        return data.starts(with: signature)
    }

    private func pmtilesURL(for resource: OfflineMapResource) -> URL? {
        let url = resource.isDirectory
            ? resource.url.appendingPathComponent("resource.pmtiles")
            : resource.url
        guard url.pathExtension.lowercased() == "pmtiles",
              fileManager.fileExists(atPath: url.path) else {
            return nil
        }
        return url
    }

    private enum FileRange {
        case full
        case partial(start: Int64, end: Int64)
        case unsatisfiable
    }

    private func fileRangeResponse(url: URL, contentType: String, rangeHeader: String?, head: Bool,
                                   pinned: Bool) -> OfflineFileRangeResult? {
        let cacheControl = pinned ? "public, max-age=31536000, immutable" : "no-store"
        let size = fileSize(url)
        let range = parseRange(rangeHeader, fileSize: size)
        if case .unsatisfiable = range {
            return OfflineFileRangeResult(
                statusCode: 416,
                data: Data(),
                contentType: contentType,
                headers: [
                    "Accept-Ranges": "bytes",
                    "Content-Length": "0",
                    "Content-Range": "bytes */\(max(0, size))",
                    "Cache-Control": cacheControl
                ]
            )
        }

        let start: Int64
        let end: Int64
        let statusCode: Int
        switch range {
        case .full:
            start = 0
            end = max(0, size - 1)
            statusCode = 200
        case let .partial(rangeStart, rangeEnd):
            start = rangeStart
            end = rangeEnd
            statusCode = 206
        case .unsatisfiable:
            return nil
        }

        guard size >= 0, start >= 0, end >= start else {
            return OfflineFileRangeResult(
                statusCode: statusCode,
                data: Data(),
                contentType: contentType,
                headers: [
                    "Accept-Ranges": "bytes",
                    "Content-Length": "0",
                    "Cache-Control": cacheControl
                ]
            )
        }

        let length = size == 0 ? 0 : end - start + 1
        let stream: RuntimeFileBody?
        let data: Data
        do {
            let reader = head ? nil : try RuntimeFileBody(url: url, start: UInt64(start), length: Int(length))
            stream = length > 256 * 1024 ? reader : nil
            data = stream == nil ? try reader?.nextChunk() ?? Data() : Data()
        } catch { return nil }
        var headers = [
            "Accept-Ranges": "bytes",
            "Content-Length": "\(length)",
            "Cache-Control": cacheControl
        ]
        if statusCode == 206 {
            headers["Content-Range"] = "bytes \(start)-\(end)/\(size)"
        }
        return OfflineFileRangeResult(fileBody: stream, statusCode: statusCode, data: data, contentType: contentType, headers: headers)
    }

    private func parseRange(_ rangeHeader: String?, fileSize size: Int64) -> FileRange {
        guard let rangeHeader,
              !rangeHeader.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return .full
        }
        let header = rangeHeader.trimmingCharacters(in: .whitespacesAndNewlines)
        guard header.lowercased().hasPrefix("bytes=") else {
            return .full
        }
        guard size > 0 else {
            return .unsatisfiable
        }

        let rangeText = String(header.dropFirst(6)).split(separator: ",", maxSplits: 1).first.map(String.init) ?? ""
        let parts = rangeText.split(separator: "-", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 2 else {
            return .unsatisfiable
        }
        let rawStart = parts[0].trimmingCharacters(in: .whitespacesAndNewlines)
        let rawEnd = parts[1].trimmingCharacters(in: .whitespacesAndNewlines)

        let start: Int64
        let end: Int64
        if rawStart.isEmpty {
            guard let suffix = Int64(rawEnd), suffix > 0 else {
                return .unsatisfiable
            }
            start = max(0, size - suffix)
            end = size - 1
        } else {
            guard let parsedStart = Int64(rawStart), parsedStart >= 0 else {
                return .unsatisfiable
            }
            start = parsedStart
            if rawEnd.isEmpty {
                end = size - 1
            } else {
                guard let parsedEnd = Int64(rawEnd), parsedEnd >= 0 else {
                    return .unsatisfiable
                }
                end = min(size - 1, parsedEnd)
            }
        }

        guard start < size, start <= end else {
            return .unsatisfiable
        }
        return .partial(start: start, end: end)
    }

    private func loadMetadata(directory: URL) -> [String: Any]? {
        let url = directory.appendingPathComponent("metadata.json")
        guard let data = try? Data(contentsOf: url),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        return object
    }

    private func openSQLiteReadOnly(_ url: URL) -> OpaquePointer? {
        guard fileManager.fileExists(atPath: url.path) else { return nil }
        var db: OpaquePointer?
        let flags = SQLITE_OPEN_READONLY | SQLITE_OPEN_FULLMUTEX
        guard sqlite3_open_v2(url.path, &db, flags, nil) == SQLITE_OK, let db else {
            if let db {
                sqlite3_close(db)
            }
            return nil
        }
        sqlite3_exec(db, "PRAGMA query_only=ON", nil, nil, nil)
        sqlite3_exec(db, "PRAGMA temp_store=MEMORY", nil, nil, nil)
        sqlite3_exec(db, "PRAGMA cache_size=-32768", nil, nil, nil)
        sqlite3_exec(db, "PRAGMA busy_timeout=1000", nil, nil, nil)
        return db
    }

    private func validateImportedMap(at url: URL, pathExtension: String) throws {
        if pathExtension == "pmtiles" {
            _ = try pmtilesHeader(url)
            return
        }

        guard let db = openSQLiteReadOnly(url) else {
            throw OfflineMapImportError(message: "SQLite 地图包无法打开。")
        }
        defer { sqlite3_close(db) }
        guard sqliteQuickCheck(db), sqliteLayout(db) != nil else {
            throw OfflineMapImportError(
                message: "SQLite 地图包校验失败，必须包含 MBTiles 或 SimNav tiles 表结构。"
            )
        }
    }

    private func sqliteQuickCheck(_ db: OpaquePointer) -> Bool {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "PRAGMA quick_check(1)", -1, &statement, nil) == SQLITE_OK,
              let statement else {
            return false
        }
        defer { sqlite3_finalize(statement) }
        guard sqlite3_step(statement) == SQLITE_ROW,
              let text = sqlite3_column_text(statement, 0) else {
            return false
        }
        return String(cString: text).lowercased() == "ok"
    }

    private func sqliteLayout(_ db: OpaquePointer) -> String? {
        let columns = Set(sqliteColumnNames(db: db, table: "tiles"))
        if columns.isSuperset(of: ["z", "x", "y", "data"]) {
            return "sqlite_v1"
        }
        if columns.isSuperset(of: ["zoom_level", "tile_column", "tile_row", "tile_data"]) {
            return "mbtiles"
        }
        return nil
    }

    private func sqliteColumnNames(db: OpaquePointer, table: String) -> [String] {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "PRAGMA table_info(\(table))", -1, &statement, nil) == SQLITE_OK, let statement else {
            return []
        }
        defer { sqlite3_finalize(statement) }
        var columns: [String] = []
        while sqlite3_step(statement) == SQLITE_ROW {
            if let text = sqlite3_column_text(statement, 1) {
                columns.append(String(cString: text))
            }
        }
        return columns
    }

    private func sqliteMetadata(_ db: OpaquePointer) -> [String: String] {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "SELECT name, value FROM metadata", -1, &statement, nil) == SQLITE_OK, let statement else {
            return [:]
        }
        defer { sqlite3_finalize(statement) }
        var metadata: [String: String] = [:]
        while sqlite3_step(statement) == SQLITE_ROW {
            guard let nameText = sqlite3_column_text(statement, 0),
                  let valueText = sqlite3_column_text(statement, 1) else {
                continue
            }
            metadata[String(cString: nameText).lowercased()] = String(cString: valueText)
        }
        return metadata
    }

    private func sqliteTileCount(url: URL, layout: String) -> Int? {
        guard let db = openSQLiteReadOnly(url) else { return nil }
        defer { sqlite3_close(db) }
        return sqliteTileCount(db: db, layout: layout)
    }

    private func sqliteTileCount(db: OpaquePointer, layout: String) -> Int? {
        let sql = layout == "mbtiles" ? "SELECT COUNT(1) FROM tiles" : "SELECT COUNT(1) FROM tiles"
        return sqliteIntRow(db: db, sql: sql, arguments: []).first
    }

    private func sqliteZoomRange(url: URL, layout: String) -> (min: Int, max: Int)? {
        guard let db = openSQLiteReadOnly(url) else { return nil }
        defer { sqlite3_close(db) }
        return sqliteZoomRange(db: db, layout: layout)
    }

    private func sqliteZoomRange(db: OpaquePointer, layout: String) -> (min: Int, max: Int)? {
        let column = layout == "mbtiles" ? "zoom_level" : "z"
        let values = sqliteIntRow(db: db, sql: "SELECT MIN(\(column)), MAX(\(column)) FROM tiles", arguments: [])
        guard values.count == 2 else { return nil }
        return (values[0], values[1])
    }

    private func sqliteIntRow(db: OpaquePointer, sql: String, arguments: [Int]) -> [Int] {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK, let statement else {
            return []
        }
        defer { sqlite3_finalize(statement) }
        for (index, value) in arguments.enumerated() {
            sqlite3_bind_int64(statement, Int32(index + 1), sqlite3_int64(value))
        }
        guard sqlite3_step(statement) == SQLITE_ROW else {
            return []
        }
        var results: [Int] = []
        let count = sqlite3_column_count(statement)
        results.reserveCapacity(Int(count))
        for index in 0..<count {
            guard sqlite3_column_type(statement, index) != SQLITE_NULL else {
                return []
            }
            results.append(Int(sqlite3_column_int64(statement, index)))
        }
        return results
    }

    private func sqliteBlob(url: URL, sql: String, arguments: [Int]) -> Data? {
        let normalizedURL = url.standardizedFileURL
        if tileReaders[normalizedURL] == nil {
            guard let db = openSQLiteReadOnly(normalizedURL) else { return nil }
            if tileReaders.count >= 4 { tileReaders.remove(at: tileReaders.startIndex) }
            let reader = TileReader(db)
            guard sqlite3_prepare_v2(db, sql, -1, &reader.statement, nil) == SQLITE_OK else { return nil }
            tileReaders[normalizedURL] = reader
        }
        guard let statement = tileReaders[normalizedURL]?.statement else { return nil }
        defer { sqlite3_reset(statement) }
        for (index, value) in arguments.enumerated() {
            sqlite3_bind_int64(statement, Int32(index + 1), sqlite3_int64(value))
        }
        guard sqlite3_step(statement) == SQLITE_ROW,
              let bytes = sqlite3_column_blob(statement, 0) else {
            return nil
        }
        let count = Int(sqlite3_column_bytes(statement, 0))
        return Data(bytes: bytes, count: count)
    }

    private func modernTileURL(resourceDir: URL, z: Int, x: Int, y: Int, ext: String) -> URL {
        resourceDir
            .appendingPathComponent("tiles", isDirectory: true)
            .appendingPathComponent(String(format: "z%02d", z), isDirectory: true)
            .appendingPathComponent(String(format: "%04x", x >> 8), isDirectory: true)
            .appendingPathComponent("\(String(format: "%08x", x))_\(String(format: "%08x", y)).\(ext)")
    }

    private func legacyTileURL(resourceDir: URL, z: Int, x: Int, y: Int, ext: String) -> URL {
        resourceDir
            .appendingPathComponent("tiles", isDirectory: true)
            .appendingPathComponent(String(z), isDirectory: true)
            .appendingPathComponent(String(x), isDirectory: true)
            .appendingPathComponent("\(y).\(ext)")
    }

    private func parseBounds(_ text: String?) -> [String: Any]? {
        guard let text else { return nil }
        let parts = text.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
        guard parts.count == 4 else { return nil }
        return [
            "west": parts[0],
            "south": parts[1],
            "east": parts[2],
            "north": parts[3]
        ]
    }

    private func candidateExtensions(format: String) -> [String] {
        var values = [format.lowercased()]
        if values[0] == "jpeg" {
            values.append("jpg")
        }
        if values[0] == "jpg" {
            values.append("jpeg")
        }
        for fallback in ["png", "jpg", "jpeg", "pbf", "mvt"] where !values.contains(fallback) {
            values.append(fallback)
        }
        return values
    }

    private func contentType(forFormat format: String) -> String {
        switch format.lowercased() {
        case "jpg", "jpeg":
            return "image/jpeg"
        case "pbf", "mvt":
            return "application/vnd.mapbox-vector-tile"
        case "webp":
            return "image/webp"
        default:
            return "image/png"
        }
    }

    private func kindForContentType(_ contentType: String, format: String, storageLayout: String) -> String {
        let normalized = "\(contentType) \(format) \(storageLayout)".lowercased()
        return normalized.contains("vector") || normalized.contains("pbf") || normalized.contains("mvt") || normalized.contains("pmtiles")
            ? "vector"
            : "raster"
    }

    private func fileSize(_ url: URL) -> Int64 {
        let values = try? url.resourceValues(forKeys: [.fileSizeKey])
        return Int64(values?.fileSize ?? 0)
    }

    private func directorySize(_ url: URL) -> Int64 {
        guard let enumerator = fileManager.enumerator(at: url, includingPropertiesForKeys: [.fileSizeKey], options: [.skipsHiddenFiles]) else {
            return 0
        }
        var total: Int64 = 0
        for case let file as URL in enumerator {
            let values = try? file.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            if values?.isRegularFile == true {
                total += Int64(values?.fileSize ?? 0)
            }
        }
        return total
    }

    private func safeResourceName(_ value: String) -> String {
        let cleaned = value.trimmingCharacters(in: .whitespacesAndNewlines).map { character -> Character in
            if character.isLetter || character.isNumber || character == "-" || character == "_" || character == "." {
                return character
            }
            return "_"
        }
        let text = String(cleaned).trimmingCharacters(in: CharacterSet(charactersIn: "._-"))
        return text.isEmpty ? "offline_resource" : String(text.prefix(80))
    }

    private func stringValue(_ value: Any?) -> String? {
        if let string = value as? String {
            return string
        }
        if let number = value as? NSNumber {
            return number.stringValue
        }
        return nil
    }

    private func intValue(_ value: Any?) -> Int? {
        if let integer = value as? Int {
            return integer
        }
        if let number = value as? NSNumber {
            return number.intValue
        }
        if let string = value as? String {
            return Int(string)
        }
        return nil
    }

    private func intFromString(_ value: String?) -> Int? {
        guard let value else { return nil }
        return Int(value.trimmingCharacters(in: .whitespacesAndNewlines))
    }
}

enum SimNavGzipDecompressor {
    private static let maxOutputBytes = 16 * 1_024 * 1_024

    static func inflateRaw(_ data: Data) -> Data? {
        data.withUnsafeBytes { raw in
            let input = raw.bindMemory(to: UInt8.self)
            #if canImport(Compression)
            return inflateWithCompression(input)
            #else
            return inflatePureSwift(input)
            #endif
        }
    }

    static func decompress(_ data: Data) -> Data? {
        guard data.count >= 18 else { return nil }
        return data.withUnsafeBytes { rawBuffer -> Data? in
            let bytes = rawBuffer.bindMemory(to: UInt8.self)
            guard bytes.count >= 18,
                  bytes[0] == 0x1f,
                  bytes[1] == 0x8b,
                  bytes[2] == 0x08 else {
                return nil
            }
            let flags = bytes[3]
            var offset = 10
            let trailerStart = bytes.count - 8
            if (flags & 0x04) != 0 { // FEXTRA
                guard offset + 2 <= trailerStart else { return nil }
                let xlen = Int(bytes[offset]) | (Int(bytes[offset + 1]) << 8)
                offset += 2 + xlen
                guard offset <= trailerStart else { return nil }
            }
            if (flags & 0x08) != 0 { // FNAME
                while offset < trailerStart && bytes[offset] != 0 { offset += 1 }
                guard offset < trailerStart else { return nil }
                offset += 1
            }
            if (flags & 0x10) != 0 { // FCOMMENT
                while offset < trailerStart && bytes[offset] != 0 { offset += 1 }
                guard offset < trailerStart else { return nil }
                offset += 1
            }
            if (flags & 0x02) != 0 { // FHCRC
                offset += 2
                guard offset <= trailerStart else { return nil }
            }
            guard offset <= trailerStart else { return nil }
            let deflateSlice = UnsafeBufferPointer(
                start: bytes.baseAddress?.advanced(by: offset),
                count: trailerStart - offset
            )
#if canImport(Compression)
            return inflateWithCompression(deflateSlice)
#else
            return inflatePureSwift(deflateSlice)
#endif
        }
    }

#if canImport(Compression)
    private static func inflateWithCompression(_ input: UnsafeBufferPointer<UInt8>) -> Data? {
        guard let baseAddress = input.baseAddress, input.count > 0 else { return Data() }
        let dummyDst = UnsafeMutablePointer<UInt8>.allocate(capacity: 1)
        defer { dummyDst.deallocate() }
        var stream = compression_stream(
            dst_ptr: dummyDst,
            dst_size: 0,
            src_ptr: baseAddress,
            src_size: input.count,
            state: nil
        )
        guard compression_stream_init(&stream, COMPRESSION_STREAM_DECODE, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
            return nil
        }
        defer { compression_stream_destroy(&stream) }

        stream.src_ptr = baseAddress
        stream.src_size = input.count
        let chunkSize = 64 * 1024
        let outBuffer = UnsafeMutablePointer<UInt8>.allocate(capacity: chunkSize)
        defer { outBuffer.deallocate() }

        var output = Data()
        while true {
            stream.dst_ptr = outBuffer
            stream.dst_size = chunkSize
            let status = compression_stream_process(&stream, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
            let produced = chunkSize - stream.dst_size
            if produced > 0 {
                if output.count + produced > maxOutputBytes {
                    return nil
                }
                output.append(outBuffer, count: produced)
            }
            switch status {
            case COMPRESSION_STATUS_OK:
                if produced == 0 && stream.src_size == 0 {
                    return nil
                }
            case COMPRESSION_STATUS_END:
                return output
            default:
                return nil
            }
        }
    }
#endif

    static func inflatePureSwift(_ input: UnsafeBufferPointer<UInt8>) -> Data? {
        var reader = DeflateBitReader(bytes: input)
        var output: [UInt8] = []
        output.reserveCapacity(min(maxOutputBytes, max(256, input.count * 4)))

        let lengthBase = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
                          35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
        let lengthExtra = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
                           3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0]
        let distBase = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
                        257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
        let distExtra = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
                         7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13]
        let codeLenOrder = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

        var finalBlock = false
        while !finalBlock {
            guard let bfinal = reader.readBits(1), let btype = reader.readBits(2) else { return nil }
            finalBlock = bfinal != 0
            switch btype {
            case 0:
                reader.alignToByte()
                guard let len = reader.readUInt16LE(), let nlen = reader.readUInt16LE(),
                      (len ^ nlen) == 0xffff else { return nil }
                let count = Int(len)
                guard output.count + count <= maxOutputBytes,
                      let literal = reader.readBytes(count) else { return nil }
                output.append(contentsOf: literal)
            case 1, 2:
                let litLenTree: DeflateHuffman
                let distTree: DeflateHuffman
                if btype == 1 {
                    litLenTree = DeflateHuffman.fixedLitLen
                    distTree = DeflateHuffman.fixedDist
                } else {
                    guard let hlitBits = reader.readBits(5),
                          let hdistBits = reader.readBits(5),
                          let hclenBits = reader.readBits(4) else { return nil }
                    let hlit = hlitBits + 257
                    let hdist = hdistBits + 1
                    let hclen = hclenBits + 4
                    guard hlit <= 286, hdist <= 30 else { return nil }
                    var clLengths = [Int](repeating: 0, count: 19)
                    for i in 0..<hclen {
                        guard let v = reader.readBits(3) else { return nil }
                        clLengths[codeLenOrder[i]] = v
                    }
                    guard let clTree = DeflateHuffman(lengths: clLengths) else { return nil }
                    let totalCodes = hlit + hdist
                    var lengths = [Int](repeating: 0, count: totalCodes)
                    var idx = 0
                    while idx < totalCodes {
                        guard let sym = clTree.decode(&reader) else { return nil }
                        if sym < 16 {
                            lengths[idx] = sym
                            idx += 1
                        } else if sym == 16 {
                            guard idx > 0, let rep = reader.readBits(2) else { return nil }
                            let count = rep + 3
                            guard idx + count <= totalCodes else { return nil }
                            let prev = lengths[idx - 1]
                            for _ in 0..<count {
                                lengths[idx] = prev
                                idx += 1
                            }
                        } else if sym == 17 {
                            guard let rep = reader.readBits(3) else { return nil }
                            let count = rep + 3
                            guard idx + count <= totalCodes else { return nil }
                            idx += count
                        } else if sym == 18 {
                            guard let rep = reader.readBits(7) else { return nil }
                            let count = rep + 11
                            guard idx + count <= totalCodes else { return nil }
                            idx += count
                        } else {
                            return nil
                        }
                    }
                    guard let lit = DeflateHuffman(lengths: Array(lengths[0..<hlit])),
                          let dist = DeflateHuffman(lengths: Array(lengths[hlit..<totalCodes])) else {
                        return nil
                    }
                    litLenTree = lit
                    distTree = dist
                }

                while true {
                    guard let sym = litLenTree.decode(&reader) else { return nil }
                    if sym < 256 {
                        guard output.count < maxOutputBytes else { return nil }
                        output.append(UInt8(sym))
                    } else if sym == 256 {
                        break
                    } else {
                        let lenIndex = sym - 257
                        guard lenIndex >= 0, lenIndex < lengthBase.count,
                              let lenExtra = reader.readBits(lengthExtra[lenIndex]) else { return nil }
                        let length = lengthBase[lenIndex] + lenExtra
                        guard let distSym = distTree.decode(&reader),
                              distSym >= 0, distSym < distBase.count,
                              let dExtra = reader.readBits(distExtra[distSym]) else { return nil }
                        let distance = distBase[distSym] + dExtra
                        guard distance > 0, distance <= output.count,
                              output.count + length <= maxOutputBytes else { return nil }
                        for _ in 0..<length {
                            output.append(output[output.count - distance])
                        }
                    }
                }
            default:
                return nil
            }
        }
        return Data(output)
    }

    private struct DeflateBitReader {
        let bytes: UnsafeBufferPointer<UInt8>
        var byteOffset = 0
        var bitBuffer: UInt64 = 0
        var bitCount = 0

        mutating func readBits(_ count: Int) -> Int? {
            if count == 0 { return 0 }
            while bitCount < count {
                guard byteOffset < bytes.count else { return nil }
                bitBuffer |= UInt64(bytes[byteOffset]) << bitCount
                byteOffset += 1
                bitCount += 8
            }
            let mask: UInt64 = (1 << count) - 1
            let result = Int(bitBuffer & mask)
            bitBuffer >>= count
            bitCount -= count
            return result
        }

        mutating func alignToByte() {
            let discard = bitCount & 7
            bitBuffer >>= discard
            bitCount -= discard
        }

        mutating func readUInt16LE() -> UInt16? {
            guard let lo = readBits(8), let hi = readBits(8) else { return nil }
            return UInt16(lo) | (UInt16(hi) << 8)
        }

        mutating func readBytes(_ count: Int) -> [UInt8]? {
            var result: [UInt8] = []
            result.reserveCapacity(count)
            for _ in 0..<count {
                guard let byte = readBits(8) else { return nil }
                result.append(UInt8(byte))
            }
            return result
        }
    }

    private struct DeflateHuffman {
        private static let maxBits = 15
        let counts: [Int]
        let symbols: [Int]

        static let fixedLitLen: DeflateHuffman = {
            var lengths = [Int](repeating: 0, count: 288)
            for i in 0...143 { lengths[i] = 8 }
            for i in 144...255 { lengths[i] = 9 }
            for i in 256...279 { lengths[i] = 7 }
            for i in 280...287 { lengths[i] = 8 }
            return DeflateHuffman(lengths: lengths)!
        }()

        static let fixedDist: DeflateHuffman = {
            DeflateHuffman(lengths: [Int](repeating: 5, count: 32))!
        }()

        init?(lengths: [Int]) {
            var counts = [Int](repeating: 0, count: Self.maxBits + 1)
            for len in lengths where len > 0 {
                guard len <= Self.maxBits else { return nil }
                counts[len] += 1
            }
            var offsets = [Int](repeating: 0, count: Self.maxBits + 1)
            var total = 0
            for bits in 1...Self.maxBits {
                offsets[bits] = total
                total += counts[bits]
            }
            var symbols = [Int](repeating: 0, count: total)
            for (symbol, len) in lengths.enumerated() where len > 0 {
                symbols[offsets[len]] = symbol
                offsets[len] += 1
            }
            self.counts = counts
            self.symbols = symbols
        }

        func decode(_ reader: inout DeflateBitReader) -> Int? {
            var code = 0
            var first = 0
            var index = 0
            for bits in 1...Self.maxBits {
                guard let bit = reader.readBits(1) else { return nil }
                code = (code << 1) | bit
                let count = counts[bits]
                if code - count < first {
                    return symbols[index + (code - first)]
                }
                index += count
                first = (first + count) << 1
            }
            return nil
        }
    }
}
