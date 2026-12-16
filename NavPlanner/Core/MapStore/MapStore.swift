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

    var id: String { "local-" + url.lastPathComponent.utf8.map { String(format: "%02x", $0) }.joined() }

    func payload(active: Bool) -> [String: Any] {
        [
            "name": name,
            "id": id,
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
    }
}

private struct OfflineDownloadProvider {
    let key: String
    let label: String
    let kind: String
    let format: String
    let contentType: String
    let templates: [String]
    let maxZoom: Int
    let recommendedSourceMaxZoom: Int
    let estimatedTileBytes: Int
    let description: String

    func payload() -> [String: Any] {
        [
            "key": key,
            "label": label,
            "kind": kind,
            "format": format,
            "max_zoom": maxZoom,
            "recommended_source_max_zoom": recommendedSourceMaxZoom,
            "estimated_tile_bytes": estimatedTileBytes,
            "description": description
        ]
    }

    func requestURL(z: Int, x: Int, y: Int) -> URL? {
        requestURLs(z: z, x: x, y: y).first
    }

    func requestURLs(z: Int, x: Int, y: Int) -> [URL] {
        guard !templates.isEmpty else { return [] }
        let startIndex = abs(z + x + y) % templates.count
        return (0..<templates.count).compactMap { offset in
            let template = templates[(startIndex + offset) % templates.count]
            let text = template
                .replacingOccurrences(of: "{z}", with: String(z))
                .replacingOccurrences(of: "{x}", with: String(x))
                .replacingOccurrences(of: "{y}", with: String(y))
            return URL(string: text)
        }
    }
}

private struct OfflineTileRange {
    let zoom: Int
    let xStart: Int
    let xEnd: Int
    let yStart: Int
    let yEnd: Int

    var tileCount: Int {
        max(0, xEnd - xStart + 1) * max(0, yEnd - yStart + 1)
    }
}

private struct OfflineTileCoordinate {
    let z: Int
    let x: Int
    let y: Int
}

private struct OfflineTileFetchOutcome {
    let coordinate: OfflineTileCoordinate
    let result: Result<Data, Error>
}

private final class OfflineTileOutcomeBuffer: @unchecked Sendable {
    private let condition = NSCondition()
    private var outcomes: [OfflineTileFetchOutcome] = []

    func append(_ outcome: OfflineTileFetchOutcome) {
        condition.lock()
        outcomes.append(outcome)
        condition.signal()
        condition.unlock()
    }

    func drain(waitingUntil deadline: Date) -> [OfflineTileFetchOutcome] {
        condition.lock()
        if outcomes.isEmpty {
            _ = condition.wait(until: deadline)
        }
        let drained = outcomes
        outcomes.removeAll(keepingCapacity: true)
        condition.unlock()
        return drained
    }
}

private final class OfflineTileRequestResultBox: @unchecked Sendable {
    private let lock = NSLock()
    private var result: Result<Data, Error>?

    func store(_ result: Result<Data, Error>) {
        lock.lock()
        self.result = result
        lock.unlock()
    }

    func snapshot() -> Result<Data, Error>? {
        lock.lock()
        defer { lock.unlock() }
        return result
    }
}

private struct OfflineTileHTTPError: LocalizedError {
    let statusCode: Int

    var errorDescription: String? {
        "HTTP \(statusCode)"
    }
}

private struct OfflineMapImportError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

private final class OfflineDownloadJobState {
    private let lock = NSLock()
    private var payload: [String: Any]
    private var cancelled = false

    init(payload: [String: Any]) {
        self.payload = payload
    }

    var isCancelled: Bool {
        lock.withLock { cancelled }
    }

    func snapshot() -> [String: Any] {
        lock.withLock { payload }
    }

    func update(_ body: (inout [String: Any]) -> Void) {
        lock.withLock {
            body(&payload)
        }
    }

    func requestCancel() -> [String: Any] {
        lock.withLock {
            cancelled = true
            payload["aborted"] = true
            payload["message"] = "用户已请求取消下载，正在停止当前瓦片请求。"
            payload["cancel_requested_at"] = Self.timestamp()
            return payload
        }
    }

    static func timestamp() -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "zh_CN")
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return formatter.string(from: Date())
    }
}

final class MapStore {
    private let fileManager: FileManager
    private let rootDirectory: URL
    private let queue = DispatchQueue(label: "com.navplanner.map-store", qos: .utility)
    private let downloadQueue = DispatchQueue(label: "com.navplanner.map-store.download", qos: .utility)
    private let downloadLock = NSLock()
    private let tileCache = NSCache<NSString, CachedOfflineTile>()
    private var downloadJob: OfflineDownloadJobState?
    private var catalog: [OfflineMapResource]?
    private var catalogByURL: [URL: (stamp: [URL: Date], resource: OfflineMapResource)] = [:]
    private var activeID: String?
    private var catalogChecked = Date.distantPast
    private var catalogStamp: [URL: Date] = [:]
    private var tileReaders: [URL: TileReader] = [:]
    private var tileCacheKeysByResource: [URL: Set<NSString>] = [:]

    private final class TileReader {
        let db: OpaquePointer
        var statement: OpaquePointer?
        init(_ db: OpaquePointer) { self.db = db }
        deinit {
            sqlite3_finalize(statement)
            sqlite3_close(db)
        }
    }

    private func invalidateCatalog() {
        catalog = nil
        catalogByURL.removeAll()
        activeID = nil
        catalogChecked = .distantPast
        tileCache.removeAllObjects()
        tileCacheKeysByResource.removeAll()
        tileReaders.removeAll()
    }

    private func invalidateResourceCaches(for resourceURL: URL) {
        let normalized = resourceURL.standardizedFileURL
        catalogByURL.removeValue(forKey: normalized)
        tileReaders.removeValue(forKey: normalized)
        tileReaders.removeValue(forKey: normalized.appendingPathComponent("tiles.sqlite").standardizedFileURL)
        if let keys = tileCacheKeysByResource.removeValue(forKey: normalized) {
            for key in keys {
                tileCache.removeObject(forKey: key)
            }
        }
        catalogChecked = .distantPast
    }

    private func resourceModificationDates(for url: URL, isDirectory: Bool) -> [URL: Date] {
        var urls = [url]
        if isDirectory {
            for name in ["metadata.json", "tiles.sqlite", "resource.pmtiles"] {
                urls.append(url.appendingPathComponent(name))
            }
        }
        var dates: [URL: Date] = [:]
        for itemURL in urls {
            dates[itemURL.standardizedFileURL] = (try? fileManager.attributesOfItem(atPath: itemURL.path)[.modificationDate] as? Date) ?? .distantPast
        }
        return dates
    }

    private func modificationDates(_ resources: [OfflineMapResource]) -> [URL: Date] {
        var dates: [URL: Date] = [:]
        for url in [rootDirectory, activeFileURL] {
            dates[url.standardizedFileURL] = (try? fileManager.attributesOfItem(atPath: url.path)[.modificationDate] as? Date) ?? .distantPast
        }
        for resource in resources {
            for (url, date) in resourceModificationDates(for: resource.url, isDirectory: resource.isDirectory) {
                dates[url] = date
            }
        }
        return dates
    }

    private func runningDownloadTargetSnapshot() -> (name: String, snapshot: [String: Any])? {
        guard let snapshot = downloadLock.withLock({ downloadJob?.snapshot() }),
              snapshot["running"] as? Bool == true,
              let name = snapshot["name"] as? String,
              !name.isEmpty else {
            return nil
        }
        return (name, snapshot)
    }

    private let maxDownloadTiles = 5_000_000
    private let downloadWorkers = 12
    private let downloadInflightFactor = 2
    private let tileTimeoutSeconds: TimeInterval = 12
    private let tileRetries = 1

    private var downloadInflightLimit: Int {
        max(downloadWorkers, downloadWorkers * downloadInflightFactor)
    }

    private let downloadProviders: [String: OfflineDownloadProvider] = [
        "opentopomap": OfflineDownloadProvider(
            key: "opentopomap",
            label: "OpenTopoMap Terrain",
            kind: "raster",
            format: "png",
            contentType: "image/png",
            templates: [
                "https://a.tile.opentopomap.org/{z}/{x}/{y}.png",
                "https://b.tile.opentopomap.org/{z}/{x}/{y}.png",
                "https://c.tile.opentopomap.org/{z}/{x}/{y}.png"
            ],
            maxZoom: 17,
            recommendedSourceMaxZoom: 10,
            estimatedTileBytes: 42_000,
            description: "全球地形栅格瓦片；iOS 本地下载后写入 SQLite 瓦片库。"
        ),
        "esri_topo": OfflineDownloadProvider(
            key: "esri_topo",
            label: "Esri World Topographic",
            kind: "raster",
            format: "jpg",
            contentType: "image/jpeg",
            templates: [
                "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}"
            ],
            maxZoom: 19,
            recommendedSourceMaxZoom: 10,
            estimatedTileBytes: 8_500,
            description: "全球地形/地理信息栅格瓦片，适合离线地形浏览。"
        ),
        "osm_standard": OfflineDownloadProvider(
            key: "osm_standard",
            label: "OpenStreetMap Standard",
            kind: "raster",
            format: "png",
            contentType: "image/png",
            templates: [
                "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            ],
            maxZoom: 19,
            recommendedSourceMaxZoom: 10,
            estimatedTileBytes: 18_000,
            description: "全球通用栅格瓦片，地形表达较弱但覆盖稳定。"
        ),
        "openfreemap_vector": OfflineDownloadProvider(
            key: "openfreemap_vector",
            label: "OpenFreeMap Vector",
            kind: "vector",
            format: "pbf",
            contentType: "application/vnd.mapbox-vector-tile",
            templates: [
                "https://tiles.openfreemap.org/planet/20260520_001001_pt/{z}/{x}/{y}.pbf"
            ],
            maxZoom: 14,
            recommendedSourceMaxZoom: 10,
            estimatedTileBytes: 6_500,
            description: "全球矢量瓦片资源；下载为 SQLite 瓦片库后可作为离线地形矢量底图。"
        )
    ]

    private struct OfflineDownloadRequest {
        let provider: OfflineDownloadProvider
        let name: String
        let bounds: [String: Double]
        let baseBounds: [String: Double]
        let tiered: Bool
        let baseMaxZoom: Int
        let minZoom: Int
        let maxZoom: Int
        let sourceMaxZoom: Int
        let ranges: [OfflineTileRange]
        let total: Int
        let estimatedBytes: Int
    }

    init(fileManager: FileManager = .default, rootDirectory: URL? = nil) {
        self.fileManager = fileManager
        if let rootDirectory {
            self.rootDirectory = rootDirectory.standardizedFileURL
        } else {
            let base = fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                ?? fileManager.temporaryDirectory
            let supportRoot = base.appendingPathComponent("NavPlanner", isDirectory: true)
            self.rootDirectory = supportRoot.appendingPathComponent("MapOffline", isDirectory: true)
        }
        tileCache.countLimit = 512
        tileCache.totalCostLimit = 32 * 1024 * 1024
        try? fileManager.createDirectory(at: self.rootDirectory, withIntermediateDirectories: true)
    }

    func statusPayload() -> [String: Any] {
        queue.sync {
            statusPayloadLocked(resources: scanResources())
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

    func activeTile(z: Int, x: Int, y: Int) -> OfflineTileResult? {
        queue.sync {
            let resources = scanResources()
            guard let resource = resources.first(where: { $0.id == activeID }) else {
                return nil
            }
            return tile(resource: resource, z: z, x: x, y: y)
        }
    }

    func resourceTile(name: String, z: Int, x: Int, y: Int) -> OfflineTileResult? {
        queue.sync {
            guard let resource = resolve(name, in: scanResources()) else {
                return nil
            }
            return tile(resource: resource, z: z, x: x, y: y)
        }
    }

    func pmtilesFileResponse(name: String, rangeHeader: String?, head: Bool = false) -> OfflineFileRangeResult? {
        queue.sync {
            guard let resource = resolve(name, in: scanResources()),
                  let url = pmtilesURL(for: resource) else {
                return nil
            }
            return fileRangeResponse(url: url, contentType: "application/octet-stream", rangeHeader: rangeHeader, head: head)
        }
    }

    /// Older clients send display names. Never guess when more than one file matches.
    private func resolve(_ value: String, in resources: [OfflineMapResource]) -> OfflineMapResource? {
        if let match = resources.first(where: { $0.id == value }) { return match }
        guard !value.isEmpty else { return nil }
        let matches = resources.filter { $0.name == value || $0.name == safeResourceName(value) }
        return matches.count == 1 ? matches[0] : nil
    }

    func selectResource(name: String) -> [String: Any] {
        queue.sync {
            let resources = scanResources()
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
            let resources = scanResources()
            guard let resource = resolve(name, in: resources) else {
                return ["error": "未找到唯一的离线地图资源，请刷新后重试。"]
            }
            if let job = downloadLock.withLock({ downloadJob?.snapshot() }),
               job["running"] as? Bool == true, job["name"] as? String == resource.url.lastPathComponent {
                return ["error": "此资源正在下载，请先取消下载。"]
            }
            let selected = activeID == resource.id
            do {
                let next = resources.first { $0.id != resource.id && $0.kind != "unsupported" }
                if selected {
                    if let next { try writeActiveResource(next) }
                    else if fileManager.fileExists(atPath: activeFileURL.path) { try fileManager.removeItem(at: activeFileURL) }
                }
                invalidateResourceCaches(for: resource.url)
                do { try fileManager.removeItem(at: resource.url) }
                catch {
                    if selected { try writeActiveResource(resource) }
                    throw error
                }
                return statusPayloadLocked(resources: scanResources(forceRefresh: true))
            } catch { return ["error": error.localizedDescription] }
        }
    }

    func compactResource(name: String) -> [String: Any] {
        ["supported": false, "error": "暂不支持压缩迁移；原离线地图未改变。"]
    }

    func startDownload(payload: [String: Any]) -> [String: Any] {
        guard let request = makeDownloadRequest(payload: payload) else {
            return failedDownloadJob(message: "离线地图下载参数无效。", name: stringValue(payload["name"]) ?? "离线地图资源")
        }
        if request.total <= 0 {
            return failedDownloadJob(message: "下载范围内没有可用瓦片。", name: request.name)
        }
        if request.total > maxDownloadTiles {
            return failedDownloadJob(message: "下载将包含 \(request.total) 个瓦片，超过上限 \(maxDownloadTiles)。", name: request.name)
        }
        let job = OfflineDownloadJobState(payload: initialDownloadJobPayload(request: request))
        let reserved = downloadLock.withLock {
            guard downloadJob?.snapshot()["running"] as? Bool != true else { return false }
            downloadJob = job
            return true
        }
        guard reserved else { return failedDownloadJob(message: "已有离线地图下载任务正在运行。", name: request.name) }
        do { try probeDownloadProvider(request: request, isCancelled: { job.isCancelled }) }
        catch {
            let failure = failedDownloadJob(message: "\(request.provider.label) 当前无法访问：\(cleanTileError(error))", name: request.name)
            job.update { $0 = failure }
            return failure
        }
        if job.isCancelled {
            job.update { $0["running"] = false }
            return job.snapshot()
        }
        downloadQueue.async { [weak self, job] in
            self?.runDownload(request: request, job: job)
        }
        return job.snapshot()
    }

    func cancelDownload() -> [String: Any] {
        guard let job = downloadLock.withLock({ downloadJob }),
              job.snapshot()["running"] as? Bool == true else {
            return failedDownloadJob(message: "当前没有正在运行的离线地图下载任务。", name: "离线地图资源")
        }
        return job.requestCancel()
    }

    private func scanResources(forceRefresh: Bool = false) -> [OfflineMapResource] {
        let runningDownload = runningDownloadTargetSnapshot()
        if !forceRefresh, let catalog {
            if Date().timeIntervalSince(catalogChecked) < 1 { return catalog }
            catalogChecked = Date()
            if runningDownload == nil && modificationDates(catalog) == catalogStamp { return catalog }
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

            let isActiveDownload = isDirectory && runningDownload?.name == url.lastPathComponent
            let stamp = resourceModificationDates(for: url, isDirectory: isDirectory)
            if !isActiveDownload,
               let cached = catalogByURL[url],
               cached.stamp == stamp {
                resources.append(cached.resource)
                continue
            }

            if !isActiveDownload {
                invalidateResourceCaches(for: url)
            }
            let parsed: OfflineMapResource?
            if isDirectory {
                parsed = directoryResource(
                    url: url,
                    activeDownloadSnapshot: isActiveDownload ? runningDownload?.snapshot : nil
                )
            } else {
                parsed = fileResource(url: url)
            }
            if let parsed {
                catalogByURL[url] = (stamp: stamp, resource: parsed)
                resources.append(parsed)
            }
        }
        resources.sort { $0.name == $1.name ? $0.id < $1.id : $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        catalog = resources
        catalogChecked = Date()
        catalogStamp = modificationDates(resources)
        let available = resources.filter { $0.kind != "unsupported" }
        if let data = try? Data(contentsOf: activeFileURL),
           let marker = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let requested = (marker["id"] ?? marker["name"] ?? marker["active"]) as? String ?? ""
            activeID = resolve(requested, in: available)?.id
            if activeID == nil && !available.contains(where: { $0.name == requested }) { activeID = available.first?.id }
        } else { activeID = available.first?.id }
        return resources
    }

    private func directoryResource(
        url: URL,
        activeDownloadSnapshot: [String: Any]? = nil
    ) -> OfflineMapResource? {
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
        if let activeDownloadSnapshot {
            tileCount = intValue(activeDownloadSnapshot["downloaded"]) ?? intValue(metadata?["tile_count"]) ?? 0
            let walURL = URL(fileURLWithPath: tilesSQLiteURL.path + "-wal")
            sizeBytes = fileSize(tilesSQLiteURL) + fileSize(walURL) + fileSize(url.appendingPathComponent("metadata.json"))
            minZoom = intValue(metadata?["min_zoom"]) ?? intValue(activeDownloadSnapshot["min_zoom"]) ?? 0
            maxZoom = intValue(metadata?["max_zoom"]) ?? intValue(activeDownloadSnapshot["max_zoom"]) ?? 14
        } else if hasPMTiles, let pmHeader {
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
        let cacheKey = "\(resource.url.path)|\(z)|\(x)|\(y)" as NSString
        if let cached = tileCache.object(forKey: cacheKey) {
            return cached.result
        }

        let rawData: Data?
        switch resource.storageLayout {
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
            headers: [:]
        )
        tileCache.setObject(CachedOfflineTile(result: result), forKey: cacheKey, cost: payloadData.count)
        let normalizedURL = resource.url.standardizedFileURL
        var keys = tileCacheKeysByResource[normalizedURL] ?? []
        if keys.count >= 600 {
            keys.removeAll(keepingCapacity: true)
        }
        keys.insert(cacheKey)
        tileCacheKeysByResource[normalizedURL] = keys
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
        catalogStamp = modificationDates(catalog ?? [])
    }

    private func statusPayloadLocked(resources: [OfflineMapResource]) -> [String: Any] {
        let active = resources.first { $0.id == activeID }
        let groups = Dictionary(grouping: resources, by: \.name)
        return [
            "active": active?.name as Any,
            "active_id": activeID as Any,
            "resources": resources.map { resource in
                var item = resource.payload(active: resource.id == activeID)
                if groups[resource.name, default: []].count > 1 {
                    item["label"] = "\(resource.name) · \(resource.url.lastPathComponent)"
                }
                let updated = resource.isDirectory ? ["tiles.sqlite", "resource.pmtiles", "metadata.json"].compactMap {
                    catalogStamp[resource.url.appendingPathComponent($0).standardizedFileURL]
                }.max() : nil
                item["revision"] = max(updated ?? .distantPast, catalogStamp[resource.url.standardizedFileURL] ?? .distantPast).timeIntervalSince1970
                return item
            },
            "providers": ["opentopomap", "esri_topo", "osm_standard", "openfreemap_vector"]
                .compactMap { downloadProviders[$0]?.payload() },
            "download_job": currentDownloadJobPayload() as Any,
            "max_download_tiles": maxDownloadTiles,
            "download_workers": downloadWorkers,
            "download_inflight_factor": downloadInflightFactor,
            "tile_timeout_seconds": Int(tileTimeoutSeconds),
            "tile_retries": tileRetries,
            "message": "已支持读取本地 PMTiles Range、MBTiles、SQLite 瓦片库和 Web map_offline 文件布局；下载标签可直接在 iOS 本地创建 SQLite 离线瓦片库。"
        ]
    }

    private func currentDownloadJobPayload() -> Any? {
        guard let job = downloadLock.withLock({ downloadJob }) else {
            return NSNull()
        }
        return job.snapshot()
    }

    private func failedDownloadJob(message: String, name: String) -> [String: Any] {
        [
            "name": safeResourceName(name),
            "running": false,
            "aborted": true,
            "downloaded": 0,
            "skipped": 0,
            "total": 0,
            "failed": 0,
            "bytes_downloaded": 0,
            "bytes_per_second": 0,
            "tiles_per_second": 0,
            "download_workers": downloadWorkers,
            "inflight_limit": downloadInflightLimit,
            "active_downloads": 0,
            "message": message,
            "finished_at": OfflineDownloadJobState.timestamp()
        ]
    }

    private func makeDownloadRequest(payload: [String: Any]) -> OfflineDownloadRequest? {
        let providerKey = stringValue(payload["provider"])?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard let provider = downloadProviders[providerKey] else {
            return nil
        }

        let boundsKeys = ["west", "east", "south", "north", "base_west", "base_east", "base_south", "base_north"]
        for key in boundsKeys where payload[key] != nil {
            guard let number = doubleValue(payload[key]), number.isFinite else { return nil }
        }
        let minZoom = clampInt(intValue(payload["min_zoom"]) ?? 0, min: 0, max: provider.maxZoom)
        let maxZoom = clampInt(intValue(payload["max_zoom"]) ?? min(14, provider.maxZoom), min: minZoom, max: provider.maxZoom)
        let sourceMaxZoom = clampInt(
            intValue(payload["source_max_zoom"]) ?? min(maxZoom, provider.recommendedSourceMaxZoom),
            min: minZoom,
            max: maxZoom
        )
        let baseMaxZoom = clampInt(
            intValue(payload["base_max_zoom"]) ?? min(sourceMaxZoom, 5),
            min: minZoom,
            max: sourceMaxZoom
        )
        let bounds = normalizedBounds(
            west: doubleValue(payload["west"]) ?? -180,
            south: doubleValue(payload["south"]) ?? -85,
            east: doubleValue(payload["east"]) ?? 180,
            north: doubleValue(payload["north"]) ?? 85
        )
        let baseBounds = normalizedBounds(
            west: doubleValue(payload["base_west"]) ?? -180,
            south: doubleValue(payload["base_south"]) ?? -85,
            east: doubleValue(payload["base_east"]) ?? 180,
            north: doubleValue(payload["base_north"]) ?? 85
        )
        let tiered = boolValue(payload["tiered"])
        let ranges = downloadTileRanges(
            baseBounds: baseBounds,
            detailBounds: bounds,
            minZoom: minZoom,
            maxZoom: sourceMaxZoom,
            baseMaxZoom: baseMaxZoom,
            tiered: tiered
        )
        let total = ranges.reduce(0) { $0 + $1.tileCount }
        guard total <= Int.max / max(1, provider.estimatedTileBytes) else { return nil }
        let defaultName = "\(provider.key)_z\(minZoom)_\(maxZoom)_src\(sourceMaxZoom)"
        let requested = safeResourceName(stringValue(payload["name"]) ?? defaultName)
        var name = requested
        var suffix = 2
        while fileManager.fileExists(atPath: rootDirectory.appendingPathComponent(name).path) {
            let metadata = loadMetadata(directory: rootDirectory.appendingPathComponent(name))
            if metadata?["provider"] as? String == provider.key,
               metadata?["storage_layout"] as? String == "sqlite_v1",
               metadata?["format"] as? String == provider.format { break }
            name = "\(requested.prefix(68))-\(suffix)"
            suffix += 1
        }
        return OfflineDownloadRequest(
            provider: provider,
            name: name,
            bounds: bounds,
            baseBounds: baseBounds,
            tiered: tiered,
            baseMaxZoom: baseMaxZoom,
            minZoom: minZoom,
            maxZoom: maxZoom,
            sourceMaxZoom: sourceMaxZoom,
            ranges: ranges,
            total: total,
            estimatedBytes: total * provider.estimatedTileBytes
        )
    }

    private func initialDownloadJobPayload(request: OfflineDownloadRequest) -> [String: Any] {
        [
            "id": "job_\(UUID().uuidString)",
            "running": true,
            "name": request.name,
            "provider": request.provider.key,
            "provider_label": request.provider.label,
            "kind": request.provider.kind,
            "format": request.provider.format,
            "bounds": request.bounds,
            "base_bounds": request.baseBounds,
            "tiered": request.tiered,
            "base_max_zoom": request.baseMaxZoom,
            "min_zoom": request.minZoom,
            "max_zoom": request.maxZoom,
            "source_max_zoom": request.sourceMaxZoom,
            "total": request.total,
            "downloaded": 0,
            "skipped": 0,
            "failed": 0,
            "bytes_downloaded": 0,
            "estimated_tile_bytes": request.provider.estimatedTileBytes,
            "estimated_bytes": request.estimatedBytes,
            "download_workers": downloadWorkers,
            "inflight_limit": downloadInflightLimit,
            "active_downloads": 0,
            "tile_timeout_seconds": Int(tileTimeoutSeconds),
            "tile_retries": tileRetries,
            "bytes_per_second": 0,
            "tiles_per_second": 0,
            "message": "准备使用 \(downloadWorkers) 个线程下载离线地图资源，单瓦片超时 \(Int(tileTimeoutSeconds)) 秒。",
            "started_at": OfflineDownloadJobState.timestamp()
        ]
    }

    private func runDownload(request: OfflineDownloadRequest, job: OfflineDownloadJobState) {
        let resourceDirectory = rootDirectory.appendingPathComponent(request.name, isDirectory: true)
        let sqliteURL = resourceDirectory.appendingPathComponent("tiles.sqlite")
        var db: OpaquePointer?
        var session: URLSession?
        var fetchQueue: OperationQueue?
        var networkProcessedCount = 0
        var networkBytesCount = 0
        var processedAtLastSample = 0
        var bytesAtLastSample = 0
        var sampleDate = Date()
        var pendingWrites = 0

        func closeDatabaseIfOpen() {
            guard let currentDB = db else { return }
            db = nil
            if sqlite3_get_autocommit(currentDB) == 0 {
                // Preserve completed batches on cancellation, never claim a failed commit.
                if sqlite3_exec(currentDB, "COMMIT", nil, nil, nil) != SQLITE_OK {
                    sqlite3_exec(currentDB, "ROLLBACK", nil, nil, nil)
                    job.update { $0["commit_failed"] = true }
                }
            }
            sqlite3_exec(currentDB, "PRAGMA wal_checkpoint(TRUNCATE)", nil, nil, nil)
            sqlite3_exec(currentDB, "PRAGMA journal_mode=DELETE", nil, nil, nil)
            sqlite3_close(currentDB)
        }

        func finish(running: Bool = false, aborted: Bool = false, message: String? = nil) {
            fetchQueue?.cancelAllOperations()
            session?.invalidateAndCancel()
            closeDatabaseIfOpen()
            job.update { payload in
                payload["running"] = running
                payload["active_downloads"] = 0
                payload["aborted"] = aborted || (payload["aborted"] as? Bool == true)
                payload["finished_at"] = OfflineDownloadJobState.timestamp()
                if payload["commit_failed"] as? Bool == true {
                    payload["aborted"] = true
                    payload["message"] = "离线瓦片提交失败；已保留此前成功写入的批次。"
                } else if let message { payload["message"] = message }
            }
            queue.sync { invalidateResourceCaches(for: resourceDirectory) }
        }

        do {
            try fileManager.createDirectory(at: resourceDirectory, withIntermediateDirectories: true)
            db = try openSQLiteWritable(sqliteURL)
            guard let db else {
                finish(aborted: true, message: "无法创建离线地图 SQLite 瓦片库。")
                return
            }
            try createTileStoreIfNeeded(db)
            if loadMetadata(directory: resourceDirectory) == nil {
                try writeDownloadMetadata(request: request, job: job, directory: resourceDirectory)
            }
            func transaction(_ sql: String) throws {
                guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else {
                    throw OfflineMapImportError(message: "SQLite \(sql): \(String(cString: sqlite3_errmsg(db)))")
                }
            }
            try transaction("BEGIN IMMEDIATE")

            session = URLSession(configuration: tileSessionConfiguration(timeout: tileTimeoutSeconds, maxConnections: downloadWorkers))
            fetchQueue = OperationQueue()
            fetchQueue?.name = "com.navplanner.map-store.offline-tile"
            fetchQueue?.qualityOfService = .utility
            fetchQueue?.maxConcurrentOperationCount = max(1, downloadWorkers)

            var consecutiveFailures = 0
            let abortThreshold = min(50, max(12, downloadWorkers * 2, request.total / 100))
            let maxInflight = downloadInflightLimit
            let completed = OfflineTileOutcomeBuffer()
            var pendingCount = 0
            var shouldAbort = false
            var rangeIndex = 0
            var nextX: Int?
            var nextY: Int?
            var lastWaitNotice = Date()

            func nextCoordinate() -> OfflineTileCoordinate? {
                while rangeIndex < request.ranges.count {
                    let range = request.ranges[rangeIndex]
                    guard range.xStart <= range.xEnd, range.yStart <= range.yEnd else {
                        rangeIndex += 1
                        nextX = nil
                        nextY = nil
                        continue
                    }
                    let x = nextX ?? range.xStart
                    let y = nextY ?? range.yStart
                    let coordinate = OfflineTileCoordinate(z: range.zoom, x: x, y: y)
                    if y < range.yEnd {
                        nextX = x
                        nextY = y + 1
                    } else if x < range.xEnd {
                        nextX = x + 1
                        nextY = range.yStart
                    } else {
                        rangeIndex += 1
                        nextX = nil
                        nextY = nil
                    }
                    return coordinate
                }
                return nil
            }

            func commitIfNeeded(force: Bool = false) throws {
                guard force || pendingWrites >= 250 else { return }
                try transaction("COMMIT")
                pendingWrites = 0
                if !force { try transaction("BEGIN IMMEDIATE") }
            }

            func markAcceptedTile(coordinate: OfflineTileCoordinate, data: Data?, size: Int) throws {
                if let data {
                    try writeTileStoreTile(db, z: coordinate.z, x: coordinate.x, y: coordinate.y, data: data)
                    pendingWrites += 1
                }
                let byteCount = data?.count ?? size
                consecutiveFailures = 0
                job.update { payload in
                    payload["downloaded"] = (intValue(payload["downloaded"]) ?? 0) + 1
                    payload["skipped"] = (intValue(payload["skipped"]) ?? 0) + 1
                    payload["bytes_downloaded"] = (intValue(payload["bytes_downloaded"]) ?? 0) + byteCount
                }
                try commitIfNeeded()
                updateDownloadSpeed(
                    job: job,
                    networkProcessed: networkProcessedCount,
                    networkBytes: networkBytesCount,
                    processedAtLastSample: &processedAtLastSample,
                    bytesAtLastSample: &bytesAtLastSample,
                    sampleDate: &sampleDate
                )
            }

            func queueRemoteTiles() throws -> Bool {
                while !job.isCancelled && !shouldAbort && pendingCount < maxInflight {
                    guard let coordinate = nextCoordinate() else {
                        return true
                    }
                    if let existingSize = tileStoreTileSize(db, z: coordinate.z, x: coordinate.x, y: coordinate.y), existingSize > 0 {
                        try markAcceptedTile(coordinate: coordinate, data: nil, size: existingSize)
                        continue
                    }
                    if let existingData = existingDownloadFileTile(resourceDirectory: resourceDirectory, provider: request.provider, coordinate: coordinate) {
                        try markAcceptedTile(coordinate: coordinate, data: existingData, size: existingData.count)
                        continue
                    }
                    guard let session, let fetchQueue else {
                        throw NSError(domain: "NavPlannerOfflineMap", code: -20, userInfo: [NSLocalizedDescriptionKey: "下载队列尚未初始化"])
                    }
                    pendingCount += 1
                    job.update { payload in
                        payload["active_downloads"] = pendingCount
                    }
                    fetchQueue.addOperation { [provider = request.provider, coordinate, session] in
                        let result: Result<Data, Error>
                        do {
                            let data = try self.fetchOfflineTile(
                                provider: provider,
                                coordinate: coordinate,
                                session: session,
                                timeout: self.tileTimeoutSeconds,
                                maxRetries: self.tileRetries,
                                isCancelled: { job.isCancelled }
                            )
                            result = .success(data)
                        } catch {
                            result = .failure(error)
                        }
                        completed.append(OfflineTileFetchOutcome(coordinate: coordinate, result: result))
                    }
                }
                return false
            }

            var exhausted = try queueRemoteTiles()
            while pendingCount > 0 && !job.isCancelled && !shouldAbort {
                let outcomes = completed.drain(waitingUntil: Date(timeIntervalSinceNow: 0.25))

                guard !outcomes.isEmpty else {
                    let now = Date()
                    if now.timeIntervalSince(sampleDate) >= 3 {
                        job.update { payload in
                            payload["bytes_per_second"] = 0
                            payload["tiles_per_second"] = 0.0
                        }
                    }
                    if now.timeIntervalSince(lastWaitNotice) >= 3 {
                        job.update { payload in
                            payload["message"] = "等待 \(pendingCount) 个慢请求返回，单瓦片超时 \(Int(tileTimeoutSeconds)) 秒；如长期为 0 KB/s，可稍后重试或减少下载范围。"
                        }
                        lastWaitNotice = now
                    }
                    continue
                }

                for outcome in outcomes {
                    pendingCount = max(0, pendingCount - 1)
                    job.update { payload in
                        payload["active_downloads"] = pendingCount
                    }
                    switch outcome.result {
                    case let .success(data):
                        try writeTileStoreTile(db, z: outcome.coordinate.z, x: outcome.coordinate.x, y: outcome.coordinate.y, data: data)
                        pendingWrites += 1
                        consecutiveFailures = 0
                        networkProcessedCount += 1
                        networkBytesCount += data.count
                        job.update { payload in
                            payload["downloaded"] = (intValue(payload["downloaded"]) ?? 0) + 1
                            payload["bytes_downloaded"] = (intValue(payload["bytes_downloaded"]) ?? 0) + data.count
                        }
                        try commitIfNeeded()
                    case let .failure(error):
                        consecutiveFailures += 1
                        networkProcessedCount += 1
                        job.update { payload in
                            payload["failed"] = (intValue(payload["failed"]) ?? 0) + 1
                            payload["message"] = "下载 \(outcome.coordinate.z)/\(outcome.coordinate.x)/\(outcome.coordinate.y) 失败：\(cleanTileError(error))"
                        }
                        if consecutiveFailures >= abortThreshold {
                            shouldAbort = true
                            job.update { payload in
                                payload["aborted"] = true
                                payload["message"] = "连续 \(consecutiveFailures) 个瓦片下载失败，已自动中止。建议换用 Esri World Topographic 或缩小范围后重试。"
                            }
                            break
                        }
                    }
                    updateDownloadSpeed(
                        job: job,
                        networkProcessed: networkProcessedCount,
                        networkBytes: networkBytesCount,
                        processedAtLastSample: &processedAtLastSample,
                        bytesAtLastSample: &bytesAtLastSample,
                        sampleDate: &sampleDate
                    )
                }

                if !exhausted && !job.isCancelled && !shouldAbort {
                    exhausted = try queueRemoteTiles()
                }
            }

            if job.isCancelled {
                finish(aborted: true, message: "离线地图下载已取消。")
                return
            }
            if shouldAbort || (job.snapshot()["aborted"] as? Bool == true) {
                finish(aborted: true)
                return
            }

            try commitIfNeeded(force: true)
            try writeDownloadMetadata(request: request, job: job, directory: resourceDirectory)
            let failed = intValue(job.snapshot()["failed"]) ?? 0
            if failed > 0 {
                job.update { $0["partial"] = true }
                finish(message: "有 \(failed) 张瓦片未下载，按相同设置重试可补齐。")
                return
            }
            // Checkpoint WAL and close before activating resource so readers see clean DELETE mode.
            closeDatabaseIfOpen()
            try queue.sync {
                invalidateResourceCaches(for: resourceDirectory)
                guard let resource = directoryResource(url: resourceDirectory) else {
                    throw OfflineMapImportError(message: "下载目录不可读取")
                }
                try writeActiveResource(resource)
            }
            finish(message: "离线地图下载完成。")
        } catch {
            finish(aborted: true, message: "离线地图下载失败：\(error.localizedDescription)")
        }
    }

    private func probeDownloadProvider(
        request: OfflineDownloadRequest,
        isCancelled: @escaping () -> Bool = { false }
    ) throws {
        guard let coordinate = firstCoordinate(in: request.ranges) else {
            throw NSError(domain: "NavPlannerOfflineMap", code: -21, userInfo: [NSLocalizedDescriptionKey: "下载范围内没有可探测的瓦片"])
        }
        let probeTimeout: TimeInterval = 4
        let session = URLSession(configuration: tileSessionConfiguration(timeout: probeTimeout, maxConnections: 1))
        defer { session.invalidateAndCancel() }
        _ = try fetchOfflineTile(
            provider: request.provider,
            coordinate: coordinate,
            session: session,
            timeout: probeTimeout,
            maxRetries: 0,
            isCancelled: isCancelled
        )
    }

    private func firstCoordinate(in ranges: [OfflineTileRange]) -> OfflineTileCoordinate? {
        for range in ranges where range.xStart <= range.xEnd && range.yStart <= range.yEnd {
            return OfflineTileCoordinate(z: range.zoom, x: range.xStart, y: range.yStart)
        }
        return nil
    }

    private func tileSessionConfiguration(timeout: TimeInterval, maxConnections: Int) -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = timeout
        configuration.timeoutIntervalForResource = timeout * 2
        configuration.httpMaximumConnectionsPerHost = max(1, maxConnections)
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.urlCache = nil
        return configuration
    }

    private func existingDownloadFileTile(
        resourceDirectory: URL,
        provider: OfflineDownloadProvider,
        coordinate: OfflineTileCoordinate
    ) -> Data? {
        for ext in candidateExtensions(format: provider.format) {
            let modern = modernTileURL(resourceDir: resourceDirectory, z: coordinate.z, x: coordinate.x, y: coordinate.y, ext: ext)
            if let data = try? Data(contentsOf: modern), isValidDownloadedTile(data, provider: provider) {
                return data
            }
            let legacy = legacyTileURL(resourceDir: resourceDirectory, z: coordinate.z, x: coordinate.x, y: coordinate.y, ext: ext)
            if let data = try? Data(contentsOf: legacy), isValidDownloadedTile(data, provider: provider) {
                return data
            }
        }
        return nil
    }

    private func cleanTileError(_ error: Error) -> String {
        let text = error.localizedDescription
            .replacingOccurrences(of: "\n", with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .split(separator: " ")
            .joined(separator: " ")
        return String((text.isEmpty ? String(describing: type(of: error)) : text).prefix(220))
    }

    private func formatBytesPerSecond(_ bytesPerSecond: Int) -> String {
        let value = max(0, bytesPerSecond)
        if value >= 1024 * 1024 {
            return String(format: "%.1f MB/s", Double(value) / Double(1024 * 1024))
        }
        return "\(value / 1024) KB/s"
    }

    private func updateDownloadSpeed(
        job: OfflineDownloadJobState,
        networkProcessed: Int,
        networkBytes: Int,
        processedAtLastSample: inout Int,
        bytesAtLastSample: inout Int,
        sampleDate: inout Date
    ) {
        let now = Date()
        let elapsed = now.timeIntervalSince(sampleDate)
        guard elapsed >= 1 else { return }
        let snapshot = job.snapshot()
        let downloaded = intValue(snapshot["downloaded"]) ?? 0
        let failed = intValue(snapshot["failed"]) ?? 0
        let totalProcessed = downloaded + failed
        let bytesPerSecond = max(0, Int(Double(networkBytes - bytesAtLastSample) / elapsed))
        let tilesPerSecond = max(0, Double(networkProcessed - processedAtLastSample) / elapsed)
        job.update { payload in
            payload["bytes_per_second"] = bytesPerSecond
            payload["tiles_per_second"] = (tilesPerSecond * 100).rounded() / 100
            let active = intValue(payload["active_downloads"]) ?? 0
            let inflight = intValue(payload["inflight_limit"]) ?? downloadInflightLimit
            payload["message"] = "已处理 \(totalProcessed) / \(intValue(payload["total"]) ?? 0) 个瓦片，在途 \(active) / \(inflight)，速度 \(formatBytesPerSecond(bytesPerSecond))。"
        }
        processedAtLastSample = networkProcessed
        bytesAtLastSample = networkBytes
        sampleDate = now
    }

    private func fetchOfflineTile(
        provider: OfflineDownloadProvider,
        coordinate: OfflineTileCoordinate,
        session: URLSession,
        timeout: TimeInterval,
        maxRetries: Int = 1,
        isCancelled: () -> Bool = { false }
    ) throws -> Data {
        let urls = provider.requestURLs(z: coordinate.z, x: coordinate.x, y: coordinate.y)
        guard !urls.isEmpty else {
            throw NSError(domain: "NavPlannerOfflineMap", code: -2, userInfo: [NSLocalizedDescriptionKey: "供应商没有可用瓦片 URL"])
        }

        var lastError: Error?
        var permanentNotFound = false
        for attempt in 0...max(0, maxRetries) {
            if isCancelled() {
                throw URLError(.cancelled)
            }
            for url in urls {
                if isCancelled() {
                    throw URLError(.cancelled)
                }
                do {
                    return try fetchSingleOfflineTile(
                        url: url,
                        provider: provider,
                        session: session,
                        timeout: timeout,
                        isCancelled: isCancelled
                    )
                } catch let error as OfflineTileHTTPError where error.statusCode == 404 || error.statusCode == 410 {
                    lastError = error
                    permanentNotFound = true
                    break
                } catch {
                    lastError = error
                    if isCancelled() {
                        throw URLError(.cancelled)
                    }
                }
            }
            if permanentNotFound || attempt >= max(0, maxRetries) { break }
            let sleepDuration = min(1.5, 0.25 * pow(2.0, Double(attempt)))
            let sleepEnd = Date().addingTimeInterval(sleepDuration)
            while Date() < sleepEnd {
                if isCancelled() {
                    throw URLError(.cancelled)
                }
                Thread.sleep(forTimeInterval: min(0.05, max(0.0, sleepEnd.timeIntervalSinceNow)))
            }
        }
        throw lastError ?? NSError(domain: "NavPlannerOfflineMap", code: -5, userInfo: [NSLocalizedDescriptionKey: "瓦片请求失败"])
    }

    private func fetchSingleOfflineTile(
        url: URL,
        provider: OfflineDownloadProvider,
        session: URLSession,
        timeout: TimeInterval,
        isCancelled: () -> Bool
    ) throws -> Data {
        if isCancelled() {
            throw URLError(.cancelled)
        }
        let semaphore = DispatchSemaphore(value: 0)
        let resultBox = OfflineTileRequestResultBox()
        var request = URLRequest(url: url)
        request.timeoutInterval = timeout
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let userAgent = (provider.key == "osm_standard" || provider.key == "opentopomap")
            ? "SimNav-Studio/1.0 (+https://github.com/mdxtom/SimNav-Studio)"
            : "SimNav-Studio/1.0 (Offline Map Downloader)"
        request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        request.setValue("image/png,image/jpeg,application/x-protobuf,application/octet-stream,*/*;q=0.5", forHTTPHeaderField: "Accept")
        let task = session.dataTask(with: request) { data, response, error in
            defer { semaphore.signal() }
            if let error {
                resultBox.store(.failure(error))
                return
            }
            guard let httpResponse = response as? HTTPURLResponse else {
                resultBox.store(.failure(NSError(domain: "NavPlannerOfflineMap", code: -3, userInfo: [NSLocalizedDescriptionKey: "瓦片响应无效"])))
                return
            }
            guard (200..<300).contains(httpResponse.statusCode) else {
                resultBox.store(.failure(OfflineTileHTTPError(statusCode: httpResponse.statusCode)))
                return
            }
            guard let data,
                  !data.isEmpty,
                  self.isValidDownloadedTile(data, provider: provider) else {
                resultBox.store(.failure(NSError(domain: "NavPlannerOfflineMap", code: -3, userInfo: [NSLocalizedDescriptionKey: "瓦片响应无效"])))
                return
            }
            resultBox.store(.success(data))
        }
        task.resume()

        let deadline = Date().addingTimeInterval(timeout + 3)
        while true {
            if isCancelled() {
                task.cancel()
                throw URLError(.cancelled)
            }
            let remaining = deadline.timeIntervalSinceNow
            if remaining <= 0 {
                task.cancel()
                throw NSError(domain: "NavPlannerOfflineMap", code: -4, userInfo: [NSLocalizedDescriptionKey: "瓦片请求超时"])
            }
            if semaphore.wait(timeout: .now() + min(0.1, remaining)) == .success {
                break
            }
        }
        if isCancelled() {
            throw URLError(.cancelled)
        }
        switch resultBox.snapshot() {
        case let .success(data):
            return data
        case let .failure(error):
            throw error
        case .none:
            throw NSError(domain: "NavPlannerOfflineMap", code: -4, userInfo: [NSLocalizedDescriptionKey: "瓦片请求超时"])
        }
    }

    private func isValidDownloadedTile(_ data: Data, provider: OfflineDownloadProvider) -> Bool {
        guard !data.isEmpty else { return false }
        switch provider.format {
        case "jpg", "jpeg":
            return isJPEG(data) || isPNG(data)
        case "png":
            return isPNG(data)
        default:
            return true
        }
    }

    private func isJPEG(_ data: Data) -> Bool {
        data.count >= 2 && data[data.startIndex] == 0xff && data[data.index(after: data.startIndex)] == 0xd8
    }

    private func isPNG(_ data: Data) -> Bool {
        let signature: [UInt8] = [0x89, 0x50, 0x4e, 0x47]
        return data.starts(with: signature)
    }

    private func openSQLiteWritable(_ url: URL) throws -> OpaquePointer {
        var db: OpaquePointer?
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX
        guard sqlite3_open_v2(url.path, &db, flags, nil) == SQLITE_OK, let db else {
            if let db {
                sqlite3_close(db)
            }
            throw NSError(domain: "NavPlannerOfflineMap", code: -10, userInfo: [NSLocalizedDescriptionKey: "SQLite 打开失败"])
        }
        sqlite3_exec(db, "PRAGMA journal_mode=WAL", nil, nil, nil)
        sqlite3_exec(db, "PRAGMA synchronous=NORMAL", nil, nil, nil)
        sqlite3_exec(db, "PRAGMA temp_store=MEMORY", nil, nil, nil)
        sqlite3_exec(db, "PRAGMA busy_timeout=3000", nil, nil, nil)
        return db
    }

    private func createTileStoreIfNeeded(_ db: OpaquePointer) throws {
        let sql = """
        CREATE TABLE IF NOT EXISTS tiles (
            z INTEGER NOT NULL,
            x INTEGER NOT NULL,
            y INTEGER NOT NULL,
            data BLOB NOT NULL,
            PRIMARY KEY (z, x, y)
        );
        """
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else {
            throw NSError(domain: "NavPlannerOfflineMap", code: -11, userInfo: [NSLocalizedDescriptionKey: "SQLite 瓦片表创建失败"])
        }
    }

    private func tileStoreTileSize(_ db: OpaquePointer, z: Int, x: Int, y: Int) -> Int? {
        sqliteIntRow(db: db, sql: "SELECT length(data) FROM tiles WHERE z=? AND x=? AND y=?", arguments: [z, x, y]).first
    }

    private func writeTileStoreTile(_ db: OpaquePointer, z: Int, x: Int, y: Int, data: Data) throws {
        var statement: OpaquePointer?
        let sql = "INSERT OR REPLACE INTO tiles (z, x, y, data) VALUES (?, ?, ?, ?)"
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK, let statement else {
            throw NSError(domain: "NavPlannerOfflineMap", code: -12, userInfo: [NSLocalizedDescriptionKey: "SQLite 写入语句创建失败"])
        }
        defer { sqlite3_finalize(statement) }
        sqlite3_bind_int64(statement, 1, sqlite3_int64(z))
        sqlite3_bind_int64(statement, 2, sqlite3_int64(x))
        sqlite3_bind_int64(statement, 3, sqlite3_int64(y))
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        try data.withUnsafeBytes { buffer in
            guard let baseAddress = buffer.baseAddress else {
                throw NSError(domain: "NavPlannerOfflineMap", code: -13, userInfo: [NSLocalizedDescriptionKey: "瓦片数据为空"])
            }
            sqlite3_bind_blob(statement, 4, baseAddress, Int32(data.count), transient)
            guard sqlite3_step(statement) == SQLITE_DONE else {
                throw NSError(domain: "NavPlannerOfflineMap", code: -14, userInfo: [NSLocalizedDescriptionKey: "SQLite 瓦片写入失败"])
            }
        }
    }

    private func writeDownloadMetadata(request: OfflineDownloadRequest, job: OfflineDownloadJobState, directory: URL) throws {
        let snapshot = job.snapshot()
        let downloaded = intValue(snapshot["downloaded"]) ?? 0
        let bytes = intValue(snapshot["bytes_downloaded"]) ?? 0
        let metadata: [String: Any] = [
            "name": request.name,
            "provider": request.provider.key,
            "provider_label": request.provider.label,
            "kind": request.provider.kind,
            "format": request.provider.format,
            "content_type": request.provider.contentType,
            "bounds": request.bounds,
            "base_bounds": request.baseBounds,
            "tiered": request.tiered,
            "base_max_zoom": request.baseMaxZoom,
            "min_zoom": request.minZoom,
            "max_zoom": request.maxZoom,
            "source_max_zoom": request.sourceMaxZoom,
            "tile_count": sqliteTileCount(url: directory.appendingPathComponent("tiles.sqlite"), layout: "sqlite_v1") ?? downloaded,
            "planned_tile_count": request.total,
            "failed": intValue(snapshot["failed"]) ?? 0,
            "storage_layout": "sqlite_v1",
            "estimated_tile_bytes": request.provider.estimatedTileBytes,
            "estimated_bytes": request.estimatedBytes,
            "download_workers": downloadWorkers,
            "inflight_limit": downloadInflightLimit,
            "tile_timeout_seconds": Int(tileTimeoutSeconds),
            "tile_retries": tileRetries,
            "downloaded_bytes": bytes,
            "average_tile_bytes": bytes / max(1, downloaded),
            "created_at": snapshot["started_at"] ?? OfflineDownloadJobState.timestamp(),
            "updated_at": OfflineDownloadJobState.timestamp()
        ]
        let data = try JSONSerialization.data(withJSONObject: metadata, options: [.prettyPrinted, .sortedKeys])
        try data.write(to: directory.appendingPathComponent("metadata.json"), options: [.atomic])
    }

    private func normalizedBounds(west: Double, south: Double, east: Double, north: Double) -> [String: Double] {
        var normalizedSouth = clampDouble(south, min: -85.05112878, max: 85.05112878)
        var normalizedNorth = clampDouble(north, min: -85.05112878, max: 85.05112878)
        if normalizedSouth > normalizedNorth {
            swap(&normalizedSouth, &normalizedNorth)
        }
        return [
            "west": clampDouble(west, min: -180, max: 180),
            "south": normalizedSouth,
            "east": clampDouble(east, min: -180, max: 180),
            "north": normalizedNorth
        ]
    }

    private func downloadTileRanges(
        baseBounds: [String: Double],
        detailBounds: [String: Double],
        minZoom: Int,
        maxZoom: Int,
        baseMaxZoom: Int,
        tiered: Bool
    ) -> [OfflineTileRange] {
        if !tiered {
            return tileRanges(bounds: detailBounds, minZoom: minZoom, maxZoom: maxZoom)
        }
        let baseZoomEnd = min(maxZoom, max(minZoom, baseMaxZoom))
        var ranges = tileRanges(bounds: baseBounds, minZoom: minZoom, maxZoom: baseZoomEnd)
        if baseZoomEnd < maxZoom {
            ranges.append(contentsOf: tileRanges(bounds: detailBounds, minZoom: baseZoomEnd + 1, maxZoom: maxZoom))
        }
        return mergeTileRanges(ranges)
    }

    private func tileRanges(bounds: [String: Double], minZoom: Int, maxZoom: Int) -> [OfflineTileRange] {
        let west = bounds["west"] ?? -180
        let east = bounds["east"] ?? 180
        let south = bounds["south"] ?? -85
        let north = bounds["north"] ?? 85
        var ranges: [OfflineTileRange] = []
        for zoom in minZoom...maxZoom {
            let maxIndex = (1 << zoom) - 1
            let xRanges: [(Int, Int)]
            if west > east {
                xRanges = [
                    (lonToTileX(west, zoom: zoom), maxIndex),
                    (0, lonToTileX(east, zoom: zoom))
                ]
            } else {
                let x1 = lonToTileX(west, zoom: zoom)
                let x2 = lonToTileX(east, zoom: zoom)
                xRanges = [(min(x1, x2), max(x1, x2))]
            }
            let y1 = latToTileY(north, zoom: zoom)
            let y2 = latToTileY(south, zoom: zoom)
            for (xStart, xEnd) in xRanges {
                ranges.append(OfflineTileRange(
                    zoom: zoom,
                    xStart: xStart,
                    xEnd: xEnd,
                    yStart: min(y1, y2),
                    yEnd: max(y1, y2)
                ))
            }
        }
        return ranges
    }

    private func mergeTileRanges(_ ranges: [OfflineTileRange]) -> [OfflineTileRange] {
        let grouped = Dictionary(grouping: ranges) { "\($0.zoom)|\($0.yStart)|\($0.yEnd)" }
        return grouped.values.flatMap { group -> [OfflineTileRange] in
            let sorted = group.sorted { lhs, rhs in
                lhs.xStart == rhs.xStart ? lhs.xEnd < rhs.xEnd : lhs.xStart < rhs.xStart
            }
            var merged: [OfflineTileRange] = []
            for range in sorted {
                guard let last = merged.last else {
                    merged.append(range)
                    continue
                }
                if range.xStart <= last.xEnd {
                    merged[merged.count - 1] = OfflineTileRange(
                        zoom: last.zoom,
                        xStart: last.xStart,
                        xEnd: max(last.xEnd, range.xEnd),
                        yStart: last.yStart,
                        yEnd: last.yEnd
                    )
                } else {
                    merged.append(range)
                }
            }
            return merged
        }
        .sorted {
            if $0.zoom != $1.zoom { return $0.zoom < $1.zoom }
            if $0.xStart != $1.xStart { return $0.xStart < $1.xStart }
            return $0.yStart < $1.yStart
        }
    }

    private func lonToTileX(_ lon: Double, zoom: Int) -> Int {
        let n = Double(1 << zoom)
        let value = Int(((lon + 180.0) / 360.0) * n)
        return clampInt(value, min: 0, max: Int(n) - 1)
    }

    private func latToTileY(_ lat: Double, zoom: Int) -> Int {
        let clamped = clampDouble(lat, min: -85.05112878, max: 85.05112878)
        let latRad = clamped * .pi / 180
        let n = Double(1 << zoom)
        let value = Int((1.0 - asinh(tan(latRad)) / .pi) / 2.0 * n)
        return clampInt(value, min: 0, max: Int(n) - 1)
    }

    private func clampInt(_ value: Int, min minValue: Int, max maxValue: Int) -> Int {
        Swift.max(minValue, Swift.min(maxValue, value))
    }

    private func clampDouble(_ value: Double, min minValue: Double, max maxValue: Double) -> Double {
        Swift.max(minValue, Swift.min(maxValue, value))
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

    private func fileRangeResponse(url: URL, contentType: String, rangeHeader: String?, head: Bool) -> OfflineFileRangeResult? {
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
                    "Cache-Control": "public, max-age=31536000, immutable"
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
                    "Cache-Control": "public, max-age=31536000, immutable"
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
            "Cache-Control": "public, max-age=31536000, immutable"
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

    private func doubleValue(_ value: Any?) -> Double? {
        if let double = value as? Double {
            return double
        }
        if let integer = value as? Int {
            return Double(integer)
        }
        if let number = value as? NSNumber {
            return number.doubleValue
        }
        if let string = value as? String {
            return Double(string.trimmingCharacters(in: .whitespacesAndNewlines))
        }
        return nil
    }

    private func boolValue(_ value: Any?) -> Bool {
        if let bool = value as? Bool {
            return bool
        }
        if let number = value as? NSNumber {
            return number.boolValue
        }
        if let string = value as? String {
            return ["1", "true", "yes"].contains(string.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())
        }
        return false
    }

    private func intFromString(_ value: String?) -> Int? {
        guard let value else { return nil }
        return Int(value.trimmingCharacters(in: .whitespacesAndNewlines))
    }
}

enum SimNavGzipDecompressor {
    private static let maxOutputBytes = 16 * 1_024 * 1_024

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

private extension NSLock {
    func withLock<T>(_ body: () -> T) -> T {
        lock()
        defer { unlock() }
        return body()
    }
}
