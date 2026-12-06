import XCTest
@testable import Deadbolt

final class EngineStorageTests: XCTestCase {
    private var root: URL!
    private var storage: EngineStorage!

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        storage = EngineStorage(shared: root.appendingPathComponent("group"), local: root.appendingPathComponent("support/Deadbolt"))
        try write("v1 store", "Vault/store.redb")
        try write("old backup", "Vault/store.redb.v1.bak.1")
        try write("pack", "Vault/v/abc/blocks/0001")
        try write("", "Vault/device/LOCK")
        try write("activity", "State/activity.log")
        try write("exported", "AutoFill/pack.json")
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: root)
    }

    private func write(_ text: String, _ path: String, in base: URL? = nil) throws {
        let url = (base ?? storage.shared).appendingPathComponent(path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: url)
    }

    private func read(_ path: String, in base: URL) -> String? {
        (try? Data(contentsOf: base.appendingPathComponent(path))).flatMap { String(data: $0, encoding: .utf8) }
    }

    func testMoveCopiesVerifiesThenSwitchesAndKeepsTheOriginal() throws {
        XCTAssertEqual(storage.prepare(), .moved)
        XCTAssertEqual(read("Vault/store.redb", in: storage.live), "v1 store")
        XCTAssertEqual(read("Vault/store.redb.v1.bak.1", in: storage.live), "old backup")
        XCTAssertEqual(read("State/activity.log", in: storage.live), "activity")
        XCTAssertEqual(try EngineStorage.manifest(of: storage.live), try EngineStorage.manifest(of: storage.shared))
        XCTAssertEqual(read("Vault/store.redb", in: storage.shared), "v1 store")
        XCTAssertFalse(FileManager.default.fileExists(atPath: storage.staging.path))
        XCTAssertNil(read("AutoFill/pack.json", in: storage.live))

        try write("written by an older build", "Vault/store.redb")
        XCTAssertEqual(storage.prepare(), .alreadyMoved)
        XCTAssertEqual(read("Vault/store.redb", in: storage.live), "v1 store")
    }

    func testMoveKilledBeforeTheSwitchStartsOver() throws {
        try write("half", "Vault/store.redb", in: storage.staging)
        try write("stray", "Vault/stray", in: storage.staging)
        XCTAssertEqual(storage.prepare(), .moved)
        XCTAssertEqual(read("Vault/store.redb", in: storage.live), "v1 store")
        XCTAssertNil(read("Vault/stray", in: storage.live))
    }

    func testSharedCopyIsRemovedOnlyWhileItMatchesWhatWasMoved() throws {
        XCTAssertEqual(storage.prepare(), .moved)
        try write("changed after the move", "State/activity.log")
        XCTAssertEqual(storage.retireSharedCopy(), .changedSinceMove)
        XCTAssertEqual(read("Vault/store.redb", in: storage.shared), "v1 store")

        try write("activity", "State/activity.log")
        XCTAssertEqual(storage.retireSharedCopy(), .removed)
        XCTAssertFalse(FileManager.default.fileExists(atPath: storage.shared.appendingPathComponent("Vault").path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: storage.shared.appendingPathComponent("State").path))
        XCTAssertEqual(read("AutoFill/pack.json", in: storage.shared), "exported")
        XCTAssertEqual(read("Vault/store.redb", in: storage.live), "v1 store")
        XCTAssertEqual(storage.retireSharedCopy(), .nothing)
    }

    func testRemovalInterruptedAfterVerificationFinishesNextTime() throws {
        XCTAssertEqual(storage.prepare(), .moved)
        try Data().write(to: storage.local.appendingPathComponent("retire-app-group-copy"))
        try FileManager.default.removeItem(at: storage.shared.appendingPathComponent("Vault/v"))
        XCTAssertEqual(storage.retireSharedCopy(), .removed)
        XCTAssertFalse(FileManager.default.fileExists(atPath: storage.shared.appendingPathComponent("Vault").path))
    }

    func testFreshInstallStartsInPrivateStorage() throws {
        try FileManager.default.removeItem(at: storage.shared.appendingPathComponent("Vault"))
        try FileManager.default.removeItem(at: storage.shared.appendingPathComponent("State"))
        XCTAssertEqual(storage.prepare(), .fresh)
        XCTAssertTrue(FileManager.default.fileExists(atPath: storage.data.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: storage.state.path))
        XCTAssertEqual(storage.retireSharedCopy(), .nothing)
    }
}
