import Foundation

struct DaemonError: LocalizedError, Equatable {
    let code: String
    let message: String

    var errorDescription: String? { code == "wrong-passphrase" ? "Wrong passphrase. Try again." : message }

    static func failed(_ message: String) -> DaemonError { DaemonError(code: "failed", message: message) }
    static let cancelled = DaemonError(code: "cancelled", message: "The request was cancelled.")
    static let unreachable = DaemonError(code: "unreachable", message: "Deadbolt stopped responding. Close and reopen the app.")
}

enum DaemonLocation {
    static let appGroup = "group.dev.zackbart.deadbolt"
    static let socketPathLimit = 103

    struct Paths {
        let data: URL
        let runtime: URL
        let state: URL
        let storage: EngineStorage?
        let moveProblem: String?
        var socket: URL { runtime.appendingPathComponent("daemon.sock") }
    }

    static func paths(process: String) throws -> Paths {
        guard let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
            throw DaemonError.failed("The shared vault container is unavailable. Check app signing and App Groups.")
        }
        try? FileManager.default.removeItem(at: group.appendingPathComponent("run-\(process)", isDirectory: true))
        let runtime = runtime(process: process, private: FileManager.default.temporaryDirectory)
        let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let storage = EngineStorage(shared: group, local: support.appendingPathComponent("Deadbolt", isDirectory: true))
        if case .failed(let reason) = storage.prepare() {
            let data = group.appendingPathComponent("Vault", isDirectory: true)
            let state = group.appendingPathComponent("State", isDirectory: true)
            try prepareDirectories(data, state)
            return Paths(data: data, runtime: runtime, state: state, storage: nil, moveProblem: reason)
        }
        try prepareDirectories(storage.data, storage.state)
        return Paths(data: storage.data, runtime: runtime, state: storage.state, storage: storage, moveProblem: nil)
    }

    private static func prepareDirectories(_ directories: URL...) throws {
        for directory in directories {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete, .posixPermissions: 0o700])
            excludeFromBackup(directory)
            protectContents(of: directory)
        }
    }

    static func runtime(process: String, private base: URL) -> URL {
        let preferred = base.appendingPathComponent("run-\(process)", isDirectory: true)
        let fits = { (url: URL) in url.appendingPathComponent("daemon.sock").path.utf8.count <= socketPathLimit }
        if fits(preferred) { return preferred }
        if preferred.path.hasPrefix("/private/var/") {
            let unprefixed = URL(fileURLWithPath: String(preferred.path.dropFirst("/private".count)), isDirectory: true)
            if fits(unprefixed) { return unprefixed }
        }
        let digest = base.path.utf8.reduce(UInt32(2_166_136_261)) { ($0 ^ UInt32($1)) &* 16_777_619 }
        return URL(fileURLWithPath: "/tmp/deadbolt-\(String(digest, radix: 16))-\(process)", isDirectory: true)
    }

    static func protectContents(of directory: URL) {
        guard let entries = FileManager.default.enumerator(at: directory, includingPropertiesForKeys: [.fileProtectionKey]) else { return }
        for case let entry as URL in entries {
            guard (try? entry.resourceValues(forKeys: [.fileProtectionKey]).fileProtection) != .complete else { continue }
            try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: entry.path)
        }
    }

    static func excludeFromBackup(_ url: URL) {
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var mutable = url
        try? mutable.setResourceValues(values)
    }
}

enum DaemonDeadline {
    static func seconds(for command: String) -> Double? {
        switch command {
        case "watch", "join": return nil
        case "status", "lock": return 15
        case "unlock", "setup": return 600
        case "pair": return 360
        case "sync", "import", "vault-create", "device-remove": return 180
        default: return 60
        }
    }
}

final class Daemon: @unchecked Sendable {
    static let protocolVersion = Int(deadbolt_protocol_version())
    static let replyLimit = 64 << 20

    private let socketPath: String
    let storage: EngineStorage?
    let moveProblem: String?
    private let queue = DispatchQueue(label: "dev.zackbart.deadbolt.daemon", qos: .userInitiated, attributes: .concurrent)

    init(process: String) throws {
        let paths = try DaemonLocation.paths(process: process)
        if let failure = deadbolt_start(paths.data.path, paths.runtime.path, paths.state.path) {
            defer { deadbolt_free(failure) }
            throw DaemonError.failed("Deadbolt couldn’t start: \(String(cString: failure))")
        }
        socketPath = paths.socket.path
        storage = paths.storage
        moveProblem = paths.moveProblem
    }

    static var exitReason: String? {
        guard let reason = deadbolt_exit_reason() else { return nil }
        defer { deadbolt_free(reason) }
        return String(cString: reason)
    }

    static func pairingCode() -> String? {
        guard let code = deadbolt_pairing_code() else { return nil }
        defer { deadbolt_free(code) }
        return String(cString: code)
    }

    func ready(within seconds: Double = 15) async throws -> DaemonStatus {
        let deadline = Date().addingTimeInterval(seconds)
        while true {
            do { return try await call("status", as: DaemonStatus.self) }
            catch let error as DaemonError where error.code == "unreachable" && Date() < deadline && Self.exitReason == nil {
                try await Task.sleep(for: .milliseconds(100))
            }
        }
    }

    func call<Reply: Decodable>(_ command: String, _ arguments: [String: Any] = [:], as type: Reply.Type) async throws -> Reply {
        try Self.decode(Reply.self, from: try await run(command, arguments, events: nil, answer: nil), command: command)
    }

    @discardableResult
    func call(_ command: String, _ arguments: [String: Any] = [:]) async throws -> [String: Any] {
        let data = try await run(command, arguments, events: nil, answer: nil)
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }

    func conversation<Reply: Decodable>(_ command: String, _ arguments: [String: Any], as type: Reply.Type, events: @escaping @Sendable ([String: Any]) -> Void, answer: @escaping @Sendable ([String: Any]) -> [String: Any]?) async throws -> Reply {
        try Self.decode(Reply.self, from: try await run(command, arguments, events: events, answer: answer), command: command)
    }

    func watch(_ changes: @escaping @Sendable ([String: Any]) -> Void) async throws {
        _ = try await run("watch", ["app": false], events: changes, answer: nil)
    }

    private static func decode<Reply: Decodable>(_ type: Reply.Type, from data: Data, command: String) throws -> Reply {
        do { return try JSONDecoder().decode(Reply.self, from: data) }
        catch { throw DaemonError.failed("Deadbolt sent an unexpected reply to \(command).") }
    }

    private func run(_ command: String, _ arguments: [String: Any], events: (@Sendable ([String: Any]) -> Void)?, answer: (@Sendable ([String: Any]) -> [String: Any]?)?) async throws -> Data {
        try Task.checkCancellation()
        var request = arguments
        request["v"] = Self.protocolVersion
        request["cmd"] = command
        let line = try JSONSerialization.data(withJSONObject: request)
        let connection = try SocketLine(path: socketPath)
        let timeout = DaemonDeadline.seconds(for: command)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Data, Error>) in
                if let timeout {
                    queue.asyncAfter(deadline: .now() + timeout) { connection.interrupt(.timedOut) }
                }
                queue.async {
                    defer { connection.close() }
                    do {
                        continuation.resume(returning: try Self.exchange(connection, line, events: events, answer: answer))
                    } catch {
                        continuation.resume(throwing: connection.interruption.map(DaemonError.init) ?? error)
                    }
                }
            }
        } onCancel: {
            connection.interrupt(.cancelled)
        }
    }

    private static func exchange(_ connection: SocketLine, _ line: Data, events: (@Sendable ([String: Any]) -> Void)?, answer: (@Sendable ([String: Any]) -> [String: Any]?)?) throws -> Data {
        try connection.write(line)
        while true {
            guard let message = try connection.readLine(limit: replyLimit),
                  let object = try JSONSerialization.jsonObject(with: message) as? [String: Any],
                  let type = object["type"] as? String else {
                throw DaemonError.failed("Deadbolt closed the connection.")
            }
            switch type {
            case "ok":
                return try JSONSerialization.data(withJSONObject: object["reply"] ?? [:])
            case "error":
                throw DaemonError(code: object["code"] as? String ?? "failed", message: object["message"] as? String ?? "Deadbolt couldn’t finish that.")
            case "change":
                events?(object)
            case "event":
                let event = object["event"] as? [String: Any] ?? [:]
                events?(event)
                if event["event"] as? String == "joined", event["passphrase"] as? Bool == true {
                    try connection.write(try JSONSerialization.data(withJSONObject: answer?(event) ?? ["answer": false]))
                }
            default:
                continue
            }
        }
    }
}

private extension DaemonError {
    init(_ interruption: SocketLine.Interruption) {
        switch interruption {
        case .cancelled: self = .cancelled
        case .timedOut: self = DaemonError(code: "timed-out", message: "Deadbolt took too long to answer. Try again.")
        }
    }
}

private final class SocketLine: @unchecked Sendable {
    enum Interruption { case cancelled, timedOut }

    private let lock = NSLock()
    private let descriptor: Int32
    private var open = true
    private var interrupted: Interruption?
    private var buffer = Data()
    private var scanned = 0

    init(path: String) throws {
        let candidate = socket(AF_UNIX, SOCK_STREAM, 0)
        guard candidate >= 0 else { throw DaemonError.failed("Deadbolt couldn’t open a connection.") }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        guard bytes.count < MemoryLayout.size(ofValue: address.sun_path) else {
            Darwin.close(candidate)
            throw DaemonError.failed("Deadbolt’s socket path is too long.")
        }
        withUnsafeMutableBytes(of: &address.sun_path) { raw in
            raw.copyBytes(from: bytes)
            raw[bytes.count] = 0
        }
        var noSigPipe: Int32 = 1
        setsockopt(candidate, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, socklen_t(MemoryLayout<Int32>.size))
        let connected = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(candidate, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        guard connected == 0 else {
            Darwin.close(candidate)
            throw DaemonError.unreachable
        }
        descriptor = candidate
    }

    var interruption: Interruption? { lock.withLock { interrupted } }

    func interrupt(_ reason: Interruption) {
        lock.withLock {
            guard open, interrupted == nil else { return }
            interrupted = reason
            shutdown(descriptor, SHUT_RDWR)
        }
    }

    func write(_ data: Data) throws {
        var payload = data
        payload.append(0x0A)
        try payload.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            var offset = 0
            while offset < raw.count {
                let written = Darwin.write(descriptor, base.advanced(by: offset), raw.count - offset)
                if written < 0, errno == EINTR { continue }
                guard written > 0 else { throw DaemonError.failed("Deadbolt closed the connection.") }
                offset += written
            }
        }
    }

    func readLine(limit: Int) throws -> Data? {
        var chunk = [UInt8](repeating: 0, count: 65_536)
        while true {
            if let newline = buffer[(buffer.startIndex + scanned)...].firstIndex(of: 0x0A) {
                let line = Data(buffer[buffer.startIndex..<newline])
                buffer.removeSubrange(buffer.startIndex...newline)
                scanned = 0
                return line
            }
            scanned = buffer.count
            guard buffer.count <= limit else { throw DaemonError.failed("Deadbolt’s reply was too large.") }
            let count = Darwin.read(descriptor, &chunk, chunk.count)
            if count < 0, errno == EINTR { continue }
            if count <= 0 { return nil }
            buffer.append(contentsOf: chunk[0..<count])
        }
    }

    func close() {
        lock.withLock {
            guard open else { return }
            open = false
            Darwin.close(descriptor)
        }
    }

    deinit { close() }
}
