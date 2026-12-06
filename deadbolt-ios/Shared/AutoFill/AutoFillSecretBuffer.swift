import Darwin
import Foundation

final class WipeableData: @unchecked Sendable {
    private let lock = NSLock()
    private var storage: Data

    init(_ data: Data) {
        self.storage = data
    }

    init(utf8 string: String) {
        self.storage = Data(string.utf8)
    }

    var isEmpty: Bool {
        lock.withLock { storage.isEmpty }
    }

    var count: Int {
        lock.withLock { storage.count }
    }

    func withUnsafeBytes<R>(_ body: (UnsafeRawBufferPointer) throws -> R) rethrows -> R {
        try lock.withLock {
            try storage.withUnsafeBytes(body)
        }
    }

    func copyBytes() -> Data {
        lock.withLock { Data(storage) }
    }

    func utf8String() -> String? {
        lock.withLock {
            guard !storage.isEmpty else { return nil }
            return String(data: storage, encoding: .utf8)
        }
    }

    func wipe() {
        lock.withLock {
            Self.zeroize(&storage)
        }
    }

    static func zeroize(_ data: inout Data) {
        guard !data.isEmpty else { return }
        data.withUnsafeMutableBytes { raw in
            guard let base = raw.baseAddress, raw.count > 0 else { return }
            _ = memset_s(base, raw.count, 0, raw.count)
        }
        data.removeAll(keepingCapacity: false)
    }

    deinit {
        wipe()
    }
}
