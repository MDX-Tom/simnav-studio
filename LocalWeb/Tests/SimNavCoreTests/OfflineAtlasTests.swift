import Foundation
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
            .appendingPathComponent("simnav-offline-mixed-resume-\\(UUID().uuidString)", isDirectory: true)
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

        let store = MapStore(rootDirectory: root)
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
