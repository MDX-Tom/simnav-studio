import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import SimNavCore
#if canImport(SQLite3)
import SQLite3
#else
import CSQLite
#endif

final class OfflineAtlasTests: XCTestCase {
    // An empty MVT v2 layer named "water".
    private static let vector = Data([0x1a, 9, 0x0a, 5] + Array("water".utf8) + [0x78, 2])

    private func coverage(_ fields: [String: Any]) throws -> OfflineCoverage {
        try OfflineCoverage(payload: fields)
    }

    private func makeMBTiles(_ url: URL, data: Data, count: Int) throws {
        var handle: OpaquePointer?
        XCTAssertEqual(sqlite3_open(url.path, &handle), SQLITE_OK)
        defer { sqlite3_close(handle) }
        let hex = data.map { String(format: "%02x", $0) }.joined()
        try execute("""
            CREATE TABLE tiles(zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB,
                               PRIMARY KEY(zoom_level, tile_column, tile_row));
            WITH RECURSIVE xs(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM xs WHERE x+1 < \(count))
            INSERT INTO tiles SELECT 11,x,2047,X'\(hex)' FROM xs;
            """, handle: try XCTUnwrap(handle))
    }

    func testSameNameReimportNeverReturnsOldRasterOrVectorTiles() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? fm.removeItem(at: root) }
        let maps = root.appendingPathComponent("maps", isDirectory: true)
        let source = root.appendingPathComponent("same.mbtiles")
        let red = try XCTUnwrap(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"))
        let blue = try XCTUnwrap(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC"))
        let land = Data([0x1a, 9, 0x0a, 5] + Array("earth".utf8) + [0x78, 2])
        try fm.createDirectory(at: maps, withIntermediateDirectories: true)
        for (first, next) in [(red, blue), (Self.vector, land)] {
            for count in [500, 601, 1201] {
                let store = MapStore(rootDirectory: maps)
                try makeMBTiles(source, data: first, count: count)
                let before = try XCTUnwrap(store.importResource(from: source)["imported"] as? [String: Any])
                let id = try XCTUnwrap(before["id"] as? String)
                for x in 0..<count {
                    XCTAssertEqual(store.resourceTile(name: id, z: 11, x: x, y: 0)?.data, first)
                }
                XCTAssertNil(store.deleteResource(name: id)["error"])
                try fm.removeItem(at: source)
                try makeMBTiles(source, data: next, count: count)
                let after = try XCTUnwrap(store.importResource(from: source)["imported"] as? [String: Any])
                XCTAssertEqual(after["id"] as? String, id)
                let cold = MapStore(rootDirectory: maps)
                let stale = (0..<count).reversed().filter { x in
                    let current = store.activeTile(z: 11, x: x, y: 0)?.data
                    return current != next || current != cold.resourceTile(name: id, z: 11, x: x, y: 0)?.data
                }
                XCTAssertEqual(stale.count, 0, "warm=\(count), format=\(before["format"] ?? "")")
                XCTAssertNotEqual(before["tile_id"] as? String, after["tile_id"] as? String)
                if let oldID = before["tile_id"] as? String {
                    XCTAssertNil(store.resourceTile(name: oldID, z: 11, x: 0, y: 0))
                    XCTAssertNotNil(store.deleteResource(name: oldID)["error"])
                }
                XCTAssertNil(store.deleteResource(name: id)["error"])
                try fm.removeItem(at: source)
            }
        }
    }

    func testAliasFirstImportAndTwoReadersKeepTheirOwnResources() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? fm.removeItem(at: root) }
        let real = root.appendingPathComponent("real", isDirectory: true)
        try fm.createDirectory(at: real, withIntermediateDirectories: true)
        #if os(Windows)
        let alias = real
        #else
        let alias = root.appendingPathComponent("alias", isDirectory: true)
        try fm.createSymbolicLink(at: alias, withDestinationURL: real)
        #endif
        let maps = alias.appendingPathComponent("missing/maps", isDirectory: true)
        let store = MapStore(rootDirectory: maps)
        var ids = [String]()
        for name in ["west", "east"] {
            let source = root.appendingPathComponent(name + ".mbtiles")
            try makeMBTiles(source, data: Data(name.utf8), count: 40)
            let imported = try XCTUnwrap(store.importResource(from: source)["imported"] as? [String: Any])
            ids.append(try XCTUnwrap(imported["tile_id"] as? String))
        }
        for x in 0..<40 {
            XCTAssertNil(store.selectResource(name: ids[x % 2])["error"])
            XCTAssertEqual(store.resourceTile(name: ids[0], z: 11, x: x, y: 0)?.data, Data("west".utf8))
            XCTAssertEqual(store.resourceTile(name: ids[1], z: 11, x: x, y: 0)?.data, Data("east".utf8))
        }
    }

    func testMutableLegacyDirectoryDoesNotCacheNestedTileReplacements() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? fm.removeItem(at: root) }
        let folder = root.appendingPathComponent("MapOffline/city/tiles/1/0", isDirectory: true)
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        let tile = folder.appendingPathComponent("0.png")
        try Data([1]).write(to: tile)
        let router = SimNavRuntimeRouter(configuration: RuntimeConfiguration(dataRoot: root))
        let request = RuntimeRequest(method: "GET", path: "/api/offline-maps/resource/city/_v1/1/0/0.png")
        let first = router.handle(request)
        XCTAssertEqual(first.body, Data([1]))
        XCTAssertEqual(first.headers["Cache-Control"], "no-store")
        try Data([2]).write(to: tile, options: .atomic)
        XCTAssertEqual(router.handle(request).body, Data([2]))
        try fm.removeItem(at: tile)
        XCTAssertEqual(router.handle(request).headers["X-Offline-Map"], "MISS")
    }

    func testAtomicReplacementWithPreservedDateInvalidatesReadersAndRevision() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? fm.removeItem(at: root) }
        let maps = root.appendingPathComponent("maps", isDirectory: true)
        try fm.createDirectory(at: maps, withIntermediateDirectories: true)
        let file = maps.appendingPathComponent("source.mbtiles")
        let replacement = root.appendingPathComponent("replacement.mbtiles")
        try makeMBTiles(file, data: Self.vector, count: 2)
        let store = MapStore(rootDirectory: maps)
        let before = try XCTUnwrap((store.statusPayload()["resources"] as? [[String: Any]])?.first)
        XCTAssertEqual(store.activeTile(z: 11, x: 0, y: 0)?.data, Self.vector)
        let date = try XCTUnwrap(fm.attributesOfItem(atPath: file.path)[.modificationDate] as? Date)
        let new = Data([0x1a, 9, 0x0a, 5] + Array("earth".utf8) + [0x78, 2])
        try makeMBTiles(replacement, data: new, count: 2)
        try fm.setAttributes([.modificationDate: date], ofItemAtPath: replacement.path)
        try fm.removeItem(at: file)
        try fm.moveItem(at: replacement, to: file)
        XCTAssertEqual(store.activeTile(z: 11, x: 0, y: 0)?.data, new)
        XCTAssertEqual(store.activeTile(z: 11, x: 1, y: 0)?.data, new)
        let after = try XCTUnwrap((store.statusPayload()["resources"] as? [[String: Any]])?.first)
        XCTAssertEqual(after["id"] as? String, before["id"] as? String)
        XCTAssertNotEqual(try XCTUnwrap(after["revision"] as? String), before["revision"] as? String)
    }

    private func waitForJob(_ store: MapStore) throws -> [String: Any] {
        for _ in 0..<200 {
            if let job = store.statusPayload()["download_job"] as? [String: Any],
               job["running"] as? Bool == false { return job }
            Thread.sleep(forTimeInterval: 0.01)
        }
        throw OfflineAtlasError.busy
    }

    func testCachedDEMUsesNoNetworkAndCountsLocalStorageSeparately() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? fm.removeItem(at: root) }
        let maps = root.appendingPathComponent("maps", isDirectory: true)
        let cacheRoot = root.appendingPathComponent("cache", isDirectory: true)
        let payload = ["west": -40, "east": -35, "south": 10, "north": 15, "source_max_zoom": 0, "dem_zoom": 1]
        let cover = try coverage(payload)
        let png = try Data(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("Fixtures/valid-terrarium.png"))
        let atlas = try OfflineAtlas(directory: maps.appendingPathComponent(".offline-atlas"))
        var pack = OfflinePack(name: "cached", coverage: cover)
        pack.vectorEdition = "20261221_010000_pt"
        try atlas.begin(pack, cells: cover.cells)
        for cell in cover.cells {
            if cell.terrain {
                let folder = cacheRoot.appendingPathComponent(String(format: "terrain_terrarium/z%02d/0000", cell.z))
                try fm.createDirectory(at: folder, withIntermediateDirectories: true)
                try png.write(to: folder.appendingPathComponent(String(format: "%08x_%08x.png", cell.x, cell.y)))
            } else {
                try atlas.save([.init(cell: cell, data: Self.vector, edition: pack.vectorEdition!)])
            }
        }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AtlasMetadataStub.self]
        let cache = SimNavOnlineTileCache(rootDirectory: cacheRoot, sessionConfiguration: config)
        let store = MapStore(rootDirectory: maps, downloadConfiguration: config)
        XCTAssertEqual(store.startDownload(payload: payload, onlineCache: cache)["running"] as? Bool, true)
        let job = try waitForJob(store)
        XCTAssertEqual(job["aborted"] as? Bool, false)
        XCTAssertEqual(job["bytes_downloaded"] as? Int, 0)
        XCTAssertEqual(job["network_bytes"] as? Int, 0)
        XCTAssertEqual(job["bytes_per_second"] as? Int, 0)
        XCTAssertEqual(job["cache_bytes"] as? Int, png.count * 2)
        XCTAssertEqual(job["reused_bytes"] as? Int64, Int64(Self.vector.count))
        XCTAssertEqual(job["bytes_saved"] as? Int, png.count * 2)
        XCTAssertEqual(job["reserved_bytes"] as? Int, 0)
    }

    func testEditionIncreasePreservesOriginalEstimateAndRequiresFreshConsent() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? fm.removeItem(at: root) }
        let payload = ["west": -40, "east": -35, "south": 10, "north": 15, "source_max_zoom": 1]
        let cover = try coverage(payload)
        let atlas = try OfflineAtlas(directory: root.appendingPathComponent(".offline-atlas"))
        var pack = OfflinePack(name: "old overview", coverage: cover)
        pack.vectorEdition = "20261221_010000_pt"
        try atlas.begin(pack, cells: cover.cells)
        try atlas.save([.init(cell: cover.cells[0], data: Self.vector, edition: pack.vectorEdition!)])
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AtlasMetadataStub.self]
        let store = MapStore(rootDirectory: root, downloadConfiguration: config)
        let original = try store.estimateDownload(payload: payload)
        let start = store.startDownload(payload: payload)
        let id = try XCTUnwrap(start["id"] as? String)
        let job = try waitForJob(store)
        XCTAssertEqual(job["reason"] as? String, "editionChanged")
        let transfer = try XCTUnwrap(job["transfer_id"] as? String)
        let terminal = try store.estimateDownload(payload: ["progress_id": transfer])
        XCTAssertEqual((terminal["download_job"] as? [String: Any])?["reason"] as? String, "editionChanged")
        XCTAssertGreaterThan(try XCTUnwrap(job["network_bytes"] as? Int), 0)
        XCTAssertEqual(job["network_bytes"] as? Int, job["metadata_bytes"] as? Int)
        XCTAssertEqual(job["bytes_downloaded"] as? Int, 0)
        let restarted = MapStore(rootDirectory: root, downloadConfiguration: config)
        let updated = try restarted.estimateDownload(payload: ["resume_id": id])
        XCTAssertEqual(updated["vector_edition"] as? String, "20261228_120000_pt")
        XCTAssertEqual(updated["reused"] as? Int, 0)
        let previous = try XCTUnwrap(updated["previous_quote"] as? [String: Any])
        XCTAssertEqual(previous["vector_edition"] as? String, pack.vectorEdition)
        XCTAssertEqual(previous["estimated_bytes"] as? Int, original["estimated_bytes"] as? Int)
        XCTAssertEqual(previous["reused"] as? Int, 1)
        XCTAssertEqual(restarted.startDownload(payload: ["resume_id": id, "confirmed_quote": original])["reason"] as? String,
                       "editionChanged")
        XCTAssertEqual(restarted.startDownload(payload: ["resume_id": id])["reason"] as? String, "editionChanged")
        let resumed = restarted.startDownload(payload: ["resume_id": id, "confirmed_quote": updated])
        XCTAssertEqual(resumed["running"] as? Bool, true)
        XCTAssertNotEqual(resumed["transfer_id"] as? String, transfer)
        XCTAssertNil(try restarted.estimateDownload(payload: ["progress_id": transfer])["download_job"] as? [String: Any])
        XCTAssertEqual(restarted.cancelDownload(id: transfer)["reason"] as? String, "missing")
        let done = try waitForJob(restarted)
        XCTAssertEqual(done["aborted"] as? Bool, false)
        XCTAssertEqual(done["bytes_downloaded"] as? Int, Self.vector.count * 2)
        XCTAssertEqual(done["network_bytes"] as? Int, Self.vector.count * 2)
        XCTAssertEqual(done["metadata_bytes"] as? Int, 0)
        XCTAssertNotNil(try atlas.read(cover.cells[0], packID: id))
    }

    func testApprovedLocalReuseCannotTurnIntoADownloadAfterDeletion() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let atlas = try OfflineAtlas(directory: root.appendingPathComponent(".offline-atlas"))
        var payload: [String: Any] = [
            "west": 16, "east": 17, "north": 40, "south": 39, "source_max_zoom": 0
        ]
        let region = try coverage(payload)
        var pack = OfflinePack(name: "shared", coverage: region)
        pack.vectorEdition = "20261228_120000_pt"
        try atlas.begin(pack, cells: region.cells)
        try atlas.save(region.cells.map { .init(cell: $0, data: Self.vector, edition: pack.vectorEdition!) })
        try atlas.finish(id: pack.id)
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AtlasMetadataStub.self]
        let store = MapStore(rootDirectory: root, downloadConfiguration: config)
        let estimate = try store.estimateDownload(payload: payload)
        XCTAssertEqual(estimate["estimated_bytes"] as? Int, 0)
        XCTAssertNil(store.deleteResource(name: pack.id)["error"])
        payload["confirmed_quote"] = estimate
        let job = store.startDownload(payload: payload)
        XCTAssertEqual(job["reason"] as? String, "editionChanged")
        XCTAssertTrue(try atlas.entries().isEmpty)
    }

    func testPreflightUsesRouteAndAlternateWithoutBuildingOrMixingPackages() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let atlas = try OfflineAtlas(directory: root.appendingPathComponent(".offline-atlas"))
        let main: [String: Any] = [
            "route": [["lat": 25, "lon": 179], ["lat": 26, "lon": -178]],
            "source_max_zoom": 6, "dem_zoom": 5, "corridor_nm": 25
        ]
        var plan = main
        plan["alternate"] = ["lat": 12, "lon": -154]
        plan["preflight"] = true
        let primary = try coverage(main)
        let complete = try coverage(plan)
        XCTAssertGreaterThan(complete.cells.count, primary.cells.count)
        XCTAssertGreaterThan(complete.bounds.west, complete.bounds.east)

        func seed(_ region: OfflineCoverage, edition: String, name: String) throws -> String {
            var pack = OfflinePack(name: name, coverage: region)
            pack.vectorEdition = edition
            try atlas.begin(pack, cells: region.cells)
            try atlas.save(region.cells.map {
                .init(cell: $0, data: Self.vector, edition: $0.terrain ? "terrarium" : edition)
            })
            try atlas.finish(id: pack.id)
            return pack.id
        }

        let older = try seed(complete, edition: "20261221_010000_pt", name: "older full route")
        _ = try seed(primary, edition: "20261228_120000_pt", name: "new overview")
        let store = MapStore(rootDirectory: root)
        let quote = try store.estimateDownload(payload: plan)
        let sections = try XCTUnwrap(quote["checkpoints"] as? [String: [String: Int]])
        for key in ["departure", "arrival", "corridor"] {
            XCTAssertEqual(sections[key]?["new_vector_tiles"], 0)
            XCTAssertEqual(sections[key]?["new_dem_tiles"], 0)
        }
        XCTAssertGreaterThan(try XCTUnwrap(sections["alternate"]?["new_vector_tiles"]), 0)
        XCTAssertGreaterThan(try XCTUnwrap(sections["diversion"]?["new_vector_tiles"]), 0)
        XCTAssertEqual(sections["alternate"]?["new_dem_tiles"], 0)
        XCTAssertEqual(quote["vector_edition"] as? String, "20261228_120000_pt")
        let best = try XCTUnwrap(quote["matching_pack"] as? [String: Any])
        XCTAssertEqual(best["id"] as? String, older)
        XCTAssertEqual(best["matched"] as? Int, complete.cells.count)
        XCTAssertGreaterThan(try XCTUnwrap(quote["free_bytes"] as? Int64), 0)
        XCTAssertEqual(quote["reserve_bytes"] as? Int, OfflineQuote.reserve)
        XCTAssertTrue(JSONSerialization.isValidJSONObject(quote))
        var directPlan = plan
        directPlan.removeValue(forKey: "preflight")
        XCTAssertEqual(try coverage(directPlan).cells, complete.cells)
        XCTAssertEqual(try coverage(directPlan).bounds, complete.bounds)
        XCTAssertEqual(try atlas.entries().count, 2)
        XCTAssertNil(store.statusPayload()["download_job"] as? [String: Any])
        plan["alternate"] = ["lat": 89, "lon": 20]
        XCTAssertThrowsError(try store.estimateDownload(payload: plan))
    }

    func testProgressSnapshotDoesNotEnumeratePackagesWhileReadingTiles() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let atlas = try OfflineAtlas(directory: root.appendingPathComponent(".offline-atlas"))
        let payload = ["west": -180, "east": 180, "south": -85, "north": 85, "source_max_zoom": 5]
        let region = try coverage(payload)
        XCTAssertEqual(region.cells.count, 1365)
        let edition = "20261228_120000_pt"
        try atlas.save(region.cells.map { .init(cell: $0, data: Self.vector, edition: edition) })
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AtlasMetadataStub.self]
        var prior = 0
        for count in [1, 20, 80, 200] {
            var pendingID = ""
            for index in prior..<count {
                var pack = OfflinePack(name: "test-\(index)", coverage: region)
                pack.vectorEdition = edition
                try atlas.begin(pack, cells: region.cells)
                if index == count - 1 {
                    pendingID = pack.id
                } else {
                    try atlas.finish(id: pack.id)
                }
            }
            let store = MapStore(rootDirectory: root, downloadConfiguration: config)
            let start = store.startDownload(payload: ["resume_id": pendingID])
            let id = try XCTUnwrap(start["id"] as? String)
            _ = try waitForJob(store)
            prior = count
            let ready = try atlas.entries()
            XCTAssertEqual(ready.count, prior)
            XCTAssertTrue(ready.allSatisfy { $0.ready && $0.bytes == Int64(1365 * Self.vector.count) })
            let group = DispatchGroup()
            let reading = DispatchSemaphore(value: 0)
            DispatchQueue.global().async(group: group) {
                for (index, cell) in region.cells.enumerated() {
                    XCTAssertEqual(store.resourceTile(name: id, z: cell.z, x: cell.x, y: cell.y)?.data, Self.vector)
                    if index == 0 { reading.signal() }
                }
            }
            defer { group.wait() }
            XCTAssertEqual(reading.wait(timeout: .now() + 5), .success)
            let attempt = try XCTUnwrap(start["transfer_id"] as? String)
            var timings = [Double]()
            for _ in 0..<100 {
                let start = DispatchTime.now().uptimeNanoseconds
                let result = try store.estimateDownload(payload: ["progress_id": attempt])
                let encoded = try JSONSerialization.data(withJSONObject: result)
                timings.append(Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000)
                XCTAssertLessThan(encoded.count, 4096)
                XCTAssertNil(result["resources"])
                let job = try XCTUnwrap(result["download_job"] as? [String: Any])
                XCTAssertEqual(job["id"] as? String, id)
                XCTAssertEqual(job["running"] as? Bool, false)
            }
            print("Atlas progress + JSON, \(count) packs, p95 \(timings.sorted()[94]) ms")
            let other = try store.estimateDownload(payload: ["progress_id": "different"])
            XCTAssertNil(other["download_job"] as? [String: Any])
        }
    }

    func testCoverageCrossesDateLineAndKeepsVectorAndTerrainNamespacesSeparate() throws {
        let cover = try coverage([
            "west": 179.8, "east": -179.8, "south": -0.5, "north": 0.5,
            "min_zoom": 0, "source_max_zoom": 4, "dem_zoom": 2
        ])

        let vector = cover.cells.filter { !$0.terrain && $0.z == 4 }
        XCTAssertTrue(vector.contains { $0.x == 15 })
        XCTAssertTrue(vector.contains { $0.x == 0 })
        XCTAssertTrue(cover.cells.contains(OfflineCell(z: 4, x: 15, y: 8)))
        XCTAssertTrue(cover.cells.contains { $0.terrain && $0.z == 2 && $0.x == 3 })
        XCTAssertTrue(cover.cells.contains { $0.terrain && $0.z == 2 && $0.x == 0 })
        XCTAssertEqual(Set(cover.cells.map(\.key)).count, cover.cells.count)
    }

    func testRouteCorridorUnwrapsDateLineAndRejectsPolarCoverage() throws {
        let route = try coverage([
            "route": [["lat": 35.0, "lon": 179.4], ["lat": 35.0, "lon": -179.4]],
            "corridor_nm": 25, "source_max_zoom": 6
        ])
        XCTAssertGreaterThan(route.bounds.west, route.bounds.east)
        XCTAssertTrue(route.cells.contains { !$0.terrain && $0.z == 6 && $0.x == 0 })
        XCTAssertTrue(route.cells.contains { !$0.terrain && $0.z == 6 && $0.x == 63 })

        XCTAssertThrowsError(try coverage([
            "route": [["lat": 88.0, "lon": 10.0], ["lat": 88.1, "lon": 11.0]],
            "corridor_nm": 50, "source_max_zoom": 6
        ])) { XCTAssertEqual($0 as? OfflineAtlasError, .polar) }
    }

    func testCoverageRejectsInvalidAndExcessiveInputs() throws {
        XCTAssertThrowsError(try coverage(["west": 0, "east": 0, "south": 0, "north": 1]))
        XCTAssertThrowsError(try coverage([
            "west": -180, "east": 180, "south": -85, "north": 85, "source_max_zoom": 8
        ])) { XCTAssertEqual($0 as? OfflineAtlasError, .tooLarge) }
        XCTAssertThrowsError(try coverage([
            "route": [["lat": 91, "lon": 0], ["lat": 10, "lon": 0]], "source_max_zoom": 6
        ])) { XCTAssertEqual($0 as? OfflineAtlasError, .invalid) }
    }

    func testAtlasDeduplicatesAcrossPackagesAndDeletesOnlyUnreferencedTiles() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("simnav-offline-atlas-test-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let atlas = try OfflineAtlas(directory: directory)
        let cover = try coverage([
            "west": -180, "east": 180, "south": -85, "north": 85, "source_max_zoom": 0
        ])
        let vector = try XCTUnwrap(cover.cells.first(where: { !$0.terrain }))
        let terrain = OfflineCell(z: 0, x: 0, y: 0, terrain: true)
        var first = OfflinePack(name: "first", coverage: cover)
        first.vectorEdition = "20261221_010000_pt"
        let tileData = Data([0x1a, 0x01, 0x00])

        try atlas.begin(first, cells: cover.cells)
        try atlas.save([.init(cell: vector, data: tileData, edition: first.vectorEdition!)])
        try atlas.finish(id: first.id)
        XCTAssertEqual(try atlas.read(vector, packID: first.id), tileData)
        XCTAssertNil(try atlas.read(terrain, packID: first.id))

        var second = OfflinePack(name: "second", coverage: cover)
        second.vectorEdition = first.vectorEdition
        let quote = try atlas.quote(pack: second, cells: cover.cells)
        XCTAssertTrue(quote.missing.isEmpty)
        try atlas.begin(second, cells: cover.cells)
        try atlas.finish(id: second.id)
        try atlas.remove(id: first.id)
        XCTAssertEqual(try atlas.read(vector, packID: second.id), tileData)
        try atlas.remove(id: second.id)
        XCTAssertTrue(try atlas.entries().isEmpty)
    }

    func testDifferentOpenFreeMapEditionsRemainIsolatedAcrossPackages() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("simnav-offline-editions-test-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let atlas = try OfflineAtlas(directory: directory)
        let cover = try coverage([
            "west": -180, "east": 180, "south": -85, "north": 85, "source_max_zoom": 0
        ])
        let cell = try XCTUnwrap(cover.cells.first(where: { !$0.terrain }))
        var oldPack = OfflinePack(name: "old", coverage: cover)
        oldPack.vectorEdition = "20261221_010000_pt"
        let oldBytes = Data([0x1a, 0x01, 0x01])
        try atlas.begin(oldPack, cells: cover.cells)
        try atlas.save([.init(cell: cell, data: oldBytes, edition: oldPack.vectorEdition!)])
        try atlas.finish(id: oldPack.id)

        var newPack = OfflinePack(name: "new", coverage: cover)
        newPack.vectorEdition = "20261228_120000_pt"
        let quote = try atlas.quote(pack: newPack, cells: cover.cells)
        XCTAssertEqual(quote.missing, [cell])
        let newBytes = Data([0x1a, 0x01, 0x02])
        try atlas.begin(newPack, cells: cover.cells)
        try atlas.save([.init(cell: cell, data: newBytes, edition: newPack.vectorEdition!)])
        try atlas.finish(id: newPack.id)
        XCTAssertEqual(try atlas.read(cell, packID: oldPack.id), oldBytes)
        XCTAssertEqual(try atlas.read(cell, packID: newPack.id), newBytes)
        try atlas.remove(id: oldPack.id)
        XCTAssertEqual(try atlas.read(cell, packID: newPack.id), newBytes)
    }

    func testLegacySingleEditionAtlasMigratesWithoutChangingItsActiveTiles() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("simnav-offline-migration-test-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let cover = try coverage([
            "west": -180, "east": 180, "south": -85, "north": 85, "source_max_zoom": 0
        ])
        let pack = OfflinePack(name: "legacy", coverage: cover)
        let cell = try XCTUnwrap(cover.cells.first(where: { !$0.terrain }))
        let data = try JSONEncoder().encode(pack)
        let tile = Data([0x1a, 0x01, 0x03])
        var handle: OpaquePointer?
        let path = directory.appendingPathComponent("atlas.sqlite").path
        XCTAssertEqual(sqlite3_open(path, &handle), SQLITE_OK)
        defer { sqlite3_close(handle) }
        try execute("""
            CREATE TABLE packs(id TEXT PRIMARY KEY,info BLOB NOT NULL,ready INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE members(pack TEXT NOT NULL REFERENCES packs(id),cell INTEGER NOT NULL,PRIMARY KEY(pack,cell)) WITHOUT ROWID;
            CREATE INDEX members_by_tile ON members(cell);
            CREATE TABLE tiles(cell INTEGER PRIMARY KEY,layer_zoom INTEGER NOT NULL,source_bytes INTEGER NOT NULL,
                deflated INTEGER NOT NULL,data BLOB NOT NULL,edition TEXT NOT NULL);
            CREATE INDEX tile_samples ON tiles(layer_zoom,source_bytes);
            """, handle: try XCTUnwrap(handle))
        bindLegacy(id: pack.id, cell: cell.key, info: data, tile: tile, handle: try XCTUnwrap(handle))

        let migrated = try OfflineAtlas(directory: directory)
        let entry = try XCTUnwrap(migrated.entries().first)
        XCTAssertTrue(entry.ready)
        XCTAssertEqual(entry.pack.vectorEdition, "20261221_010000_pt")
        XCTAssertEqual(try migrated.read(cell, packID: pack.id), tile)
    }

    func testInterruptedEditionMigrationRecoversItsStagedTiles() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("simnav-offline-staged-migration-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let cover = try coverage(["west": -180, "east": 180, "south": -85, "north": 85,
                                  "source_max_zoom": 0])
        let pack = OfflinePack(name: "staged", coverage: cover)
        let cell = try XCTUnwrap(cover.cells.first(where: { !$0.terrain }))
        let tile = Self.vector
        var handle: OpaquePointer?
        XCTAssertEqual(sqlite3_open(directory.appendingPathComponent("atlas.sqlite").path, &handle), SQLITE_OK)
        defer { sqlite3_close(handle) }
        let db = try XCTUnwrap(handle)
        try execute("""
            CREATE TABLE packs(id TEXT PRIMARY KEY,info BLOB NOT NULL,ready INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE members(pack TEXT NOT NULL REFERENCES packs(id),cell INTEGER NOT NULL,PRIMARY KEY(pack,cell)) WITHOUT ROWID;
            CREATE TABLE tiles(cell INTEGER PRIMARY KEY,layer_zoom INTEGER NOT NULL,source_bytes INTEGER NOT NULL,
                deflated INTEGER NOT NULL,data BLOB NOT NULL,edition TEXT NOT NULL);
            """, handle: db)
        bindLegacy(id: pack.id, cell: cell.key, info: try JSONEncoder().encode(pack), tile: tile, handle: db)
        // Simulate a previous build interrupted between DROP and RENAME.
        try execute("""
            CREATE TABLE tiles_v2 AS SELECT * FROM tiles;
            DROP TABLE tiles;
            """, handle: db)

        let migrated = try OfflineAtlas(directory: directory)
        XCTAssertTrue(try XCTUnwrap(migrated.entries().first).ready)
        XCTAssertEqual(try migrated.read(cell, packID: pack.id), tile)
    }

    func testEditionPinnedPackageRejectsSnapshotRotationWithoutLosingSavedTiles() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("simnav-offline-pinned-edition-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let atlas = try OfflineAtlas(directory: directory)
        let cover = try coverage(["west": -180, "east": 180, "south": -85, "north": 85,
                                  "source_max_zoom": 0])
        var pack = OfflinePack(name: "pinned", coverage: cover)
        pack.vectorEdition = "20261221_010000_pt"
        let cell = try XCTUnwrap(cover.cells.first(where: { !$0.terrain }))
        let tile = Data([0x1a, 0x01, 0x03])
        try atlas.begin(pack, cells: cover.cells)
        try atlas.save([.init(cell: cell, data: tile, edition: pack.vectorEdition!)])

        XCTAssertTrue(try atlas.resume(id: pack.id).missing.isEmpty)
        XCTAssertThrowsError(try atlas.resolveVectorEdition(packID: pack.id, edition: "20261228_120000_pt"))
        XCTAssertTrue(try atlas.resume(id: pack.id).missing.isEmpty)
        try atlas.finish(id: pack.id)
        XCTAssertEqual(try atlas.read(cell, packID: pack.id), tile)
        XCTAssertEqual(try atlas.entries().first?.pack.vectorEdition, pack.vectorEdition)
    }

    func testLegacyMixedPartialPackageOnlyRebindsMissingTilesToNewEdition() throws {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("simnav-offline-mixed-resume-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let cover = try coverage(["west": 0, "east": 180, "south": 0, "north": 85,
                                  "source_max_zoom": 1])
        XCTAssertGreaterThan(cover.cells.count, 1)
        let oldEdition = "20261221_010000_pt"
        let newEdition = "20261228_120000_pt"
        let oldTileCell = try XCTUnwrap(cover.cells.first(where: { !$0.terrain }))
        let oldTile = Self.vector
        let pack = OfflinePack(name: "mixed partial", coverage: cover)
        do {
            let atlas = try OfflineAtlas(directory: directory)
            try atlas.begin(pack, cells: cover.cells)
            try atlas.save([.init(cell: oldTileCell, data: oldTile, edition: oldEdition)])
        }
        var handle: OpaquePointer?
        XCTAssertEqual(sqlite3_open(directory.appendingPathComponent("atlas.sqlite").path, &handle), SQLITE_OK)
        defer { sqlite3_close(handle) }
        let db = try XCTUnwrap(handle)
        try execute("UPDATE members SET edition='\(oldEdition)' WHERE pack='\(pack.id)' AND cell=\(oldTileCell.key)",
                    handle: db)

        let atlas = try OfflineAtlas(directory: directory)
        let refreshed = try atlas.resolveVectorEdition(packID: pack.id, edition: newEdition)
        XCTAssertFalse(refreshed.missing.contains(oldTileCell))
        XCTAssertEqual(refreshed.missing.count, cover.cells.count - 1)
        XCTAssertEqual(try atlas.entries().first?.saved, 1)
        for cell in refreshed.missing {
            try atlas.save([.init(cell: cell, data: Self.vector, edition: newEdition)])
        }
        try atlas.finish(id: pack.id)
        XCTAssertEqual(try atlas.read(oldTileCell, packID: pack.id), oldTile)
    }

    func testMapStoreCreatesPackageFromReusedTilesWithoutNetwork() throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent("simnav-offline-no-network-reuse-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let cover = try coverage(["west": -180, "east": 180, "south": -85, "north": 85,
                                  "source_max_zoom": 0])
        let cell = try XCTUnwrap(cover.cells.first(where: { !$0.terrain }))
        do {
            let atlas = try OfflineAtlas(directory: root.appendingPathComponent(".offline-atlas"))
            var source = OfflinePack(name: "cached source", coverage: cover)
            source.vectorEdition = "20261221_010000_pt"
            try atlas.begin(source, cells: cover.cells)
            try atlas.save([.init(cell: cell, data: Data([0x1a, 0x01, 0x03]), edition: source.vectorEdition!)])
            try atlas.finish(id: source.id)
        }

        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AtlasMetadataStub.self]
        let store = MapStore(rootDirectory: root, downloadConfiguration: config)
        let response = store.startDownload(payload: [
            "name": "offline reuse", "provider": "openfreemap_vector",
            "west": -180, "east": 180, "south": -85, "north": 85, "source_max_zoom": 0,
        ])
        XCTAssertEqual(response["running"] as? Bool, true, String(describing: response))
        XCTAssertEqual(response["missing"] as? Int, 0, String(describing: response))
        var finished: [String: Any]?
        for _ in 0..<100 {
            let job = store.statusPayload()["download_job"] as? [String: Any]
            if job?["running"] as? Bool == false {
                finished = job
                break
            }
            Thread.sleep(forTimeInterval: 0.01)
        }
        XCTAssertEqual(finished?["aborted"] as? Bool, false)
        XCTAssertEqual(finished?["bytes_downloaded"] as? Int, 0)
        XCTAssertEqual((store.statusPayload()["resources"] as? [[String: Any]])?.count, 2)
    }

    func testProviderCapsAndReservedBytesAreEnforcedWithoutArithmeticOverflow() throws {
        let cover = try coverage([
            "west": -180, "east": 180, "south": -85, "north": 85, "source_max_zoom": 0
        ])
        let pack = OfflinePack(name: "budget", coverage: cover)
        let vectorCells = (0..<3_001).map { OfflineCell(z: 12, x: $0, y: 0) }
        let blocked = OfflineQuote(pack: pack, missing: vectorCells, samples: [:], freeBytes: nil)
        XCTAssertEqual(blocked.blocked, .tileLimit)

        XCTAssertTrue(OfflineTransfer.budgetAllows(received: 44_000_000, outstanding: 4_000_000,
                                                   requested: 2_000_000, limit: 50_000_000))
        XCTAssertFalse(OfflineTransfer.budgetAllows(received: 48_000_000, outstanding: 0,
                                                    requested: 4_000_000, limit: 50_000_000))
        XCTAssertFalse(OfflineTransfer.budgetAllows(received: Int.max, outstanding: 1,
                                                    requested: 0, limit: 50_000_000))
    }

    func testTransferAcceptsOnlyExpectedVectorAndTerrariumPayloads() throws {
        XCTAssertTrue(OfflineTransfer.valid(Self.vector, terrain: false))
        XCTAssertFalse(OfflineTransfer.valid(Self.vector.dropLast(), terrain: false))
        XCTAssertFalse(OfflineTransfer.valid(Data([0x1a, 0x01, 0x00]), terrain: false))
        XCTAssertFalse(OfflineTransfer.valid(Data([0x00]), terrain: false))
        // A lossless, 256×256 RGB PNG with one constant elevation.
        let fixtureURL = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .appendingPathComponent("Fixtures/valid-terrarium.png")
        let png = try Data(contentsOf: fixtureURL)
        XCTAssertTrue(OfflineTransfer.valid(png, terrain: true))
        XCTAssertFalse(OfflineTransfer.valid(Data([137,80,78,71,13,10,26,10]), terrain: true))
        var corrupt = png
        corrupt[corrupt.count - 5] ^= 1
        XCTAssertFalse(OfflineTransfer.valid(corrupt, terrain: true))
    }

    func testOpenFreeMapEditionMetadataCannotRedirectToAnotherHost() throws {
        let valid = Data(#"{"tiles":["https://tiles.openfreemap.org/planet/20261228_120000_pt/{z}/{x}/{y}.pbf"]}"#.utf8)
        XCTAssertEqual(try OfflineTransfer.version(from: valid), "20261228_120000_pt")

        let redirected = Data(#"{"tiles":["https://example.invalid/planet/20261228_120000_pt/{z}/{x}/{y}.pbf"]}"#.utf8)
        XCTAssertThrowsError(try OfflineTransfer.version(from: redirected))
    }

    private func execute(_ sql: String, handle: OpaquePointer) throws {
        XCTAssertEqual(sqlite3_exec(handle, sql, nil, nil, nil), SQLITE_OK)
    }

    private func bindLegacy(id: String, cell: Int64, info: Data, tile: Data, handle: OpaquePointer) {
        var packStatement: OpaquePointer?
        XCTAssertEqual(sqlite3_prepare_v2(handle, "INSERT INTO packs(id,info,ready) VALUES(?,?,1)", -1,
                                          &packStatement, nil), SQLITE_OK)
        defer { sqlite3_finalize(packStatement) }
        sqlite3_bind_text(packStatement, 1, id, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        _ = info.withUnsafeBytes { bytes in
            sqlite3_bind_blob(packStatement, 2, bytes.baseAddress, Int32(bytes.count),
                              unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        }
        XCTAssertEqual(sqlite3_step(packStatement), SQLITE_DONE)

        var memberStatement: OpaquePointer?
        XCTAssertEqual(sqlite3_prepare_v2(handle, "INSERT INTO members(pack,cell) VALUES(?,?)", -1,
                                          &memberStatement, nil), SQLITE_OK)
        defer { sqlite3_finalize(memberStatement) }
        sqlite3_bind_text(memberStatement, 1, id, -1, unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        sqlite3_bind_int64(memberStatement, 2, cell)
        XCTAssertEqual(sqlite3_step(memberStatement), SQLITE_DONE)

        var tileStatement: OpaquePointer?
        XCTAssertEqual(sqlite3_prepare_v2(handle, "INSERT INTO tiles VALUES(?,?,?,?,?,?)", -1,
                                          &tileStatement, nil), SQLITE_OK)
        defer { sqlite3_finalize(tileStatement) }
        sqlite3_bind_int64(tileStatement, 1, cell)
        sqlite3_bind_int(tileStatement, 2, 0)
        sqlite3_bind_int64(tileStatement, 3, Int64(tile.count))
        sqlite3_bind_int(tileStatement, 4, 0)
        _ = tile.withUnsafeBytes { bytes in
            sqlite3_bind_blob(tileStatement, 5, bytes.baseAddress, Int32(bytes.count),
                              unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        }
        sqlite3_bind_text(tileStatement, 6, "20261221_010000_pt", -1,
                          unsafeBitCast(-1, to: sqlite3_destructor_type.self))
        XCTAssertEqual(sqlite3_step(tileStatement), SQLITE_DONE)
    }
}

private final class AtlasMetadataStub: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil) else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let metadata = #"{"tiles":["https://tiles.openfreemap.org/planet/20261228_120000_pt/{z}/{x}/{y}.pbf"]}"#
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        if url == OfflineTransfer.metadataURL {
            client?.urlProtocol(self, didLoad: Data(metadata.utf8))
        } else if url.path.hasPrefix("/planet/20261228_120000_pt/") {
            client?.urlProtocol(self, didLoad: Data([0x1a, 9, 0x0a, 5] + Array("water".utf8) + [0x78, 2]))
        } else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}
