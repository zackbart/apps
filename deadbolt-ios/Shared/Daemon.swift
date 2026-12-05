import Foundation

struct DaemonError: LocalizedError, Equatable {
    let code: String
    let message: String

    var errorDescription: String? { code == "wrong-passphrase" ? "Wrong passphrase. Try again." : message }

    static func failed(_ message: String) -> DaemonError { DaemonError(code: "failed", message: message) }
}

enum DaemonLocation {
    static let appGroup = "group.dev.zackbart.deadbolt"

    struct Paths {
        let data: URL
        let runtime: URL
        let state: URL
        var socket: URL { runtime.appendingPathComponent("daemon.sock") }
    }

    static func paths(process: String) throws -> Paths {
        guard let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) else {
            throw DaemonError.failed("The shared vault container is unavailable. Check app signing and App Groups.")
        }
        let data = group.appendingPathComponent("Vault", isDirectory: true)
        let state = group.appendingPathComponent("State", isDirectory: true)
        var runtime = group.appendingPathComponent("run-\(process)", isDirectory: true)
        if runtime.appendingPathComponent("daemon.sock").path.utf8.count > 103 {
            let digest = group.path.utf8.reduce(UInt32(2_166_136_261)) { ($0 ^ UInt32($1)) &* 16_777_619 }
            runtime = URL(fileURLWithPath: "/tmp/deadbolt-\(String(digest, radix: 16))-\(process)", isDirectory: true)
        }
        for directory in [data, state] {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete, .posixPermissions: 0o700])
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var mutable = directory
            try mutable.setResourceValues(values)
        }
        return Paths(data: data, runtime: runtime, state: state)
    }
}

final class Daemon: @unchecked Sendable {
    static let protocolVersion = Int(deadbolt_protocol_version())

    private let socketPath: String
    private let queue = DispatchQueue(label: "dev.zackbart.deadbolt.daemon", qos: .userInitiated, attributes: .concurrent)

    init(process: String) throws {
        let paths = try DaemonLocation.paths(process: process)
        if let failure = deadbolt_start(paths.data.path, paths.runtime.path, paths.state.path) {
            defer { deadbolt_free(failure) }
            throw DaemonError.failed("Deadbolt couldn’t start: \(String(cString: failure))")
        }
        socketPath = paths.socket.path
    }

    func call<Reply: Decodable>(_ command: String, _ arguments: [String: Any] = [:], as type: Reply.Type) async throws -> Reply {
        let data = try await run(command, arguments, events: nil, answer: nil)
        do { return try JSONDecoder().decode(Reply.self, from: data) }
        catch { throw DaemonError.failed("Deadbolt sent an unexpected reply to \(command).") }
    }

    @discardableResult
    func call(_ command: String, _ arguments: [String: Any] = [:]) async throws -> [String: Any] {
        let data = try await run(command, arguments, events: nil, answer: nil)
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }

    func conversation<Reply: Decodable>(_ command: String, _ arguments: [String: Any], as type: Reply.Type, events: @escaping @Sendable ([String: Any]) -> Void, answer: @escaping @Sendable ([String: Any]) async -> [String: Any]?) async throws -> Reply {
        let data = try await run(command, arguments, events: events, answer: answer)
        do { return try JSONDecoder().decode(Reply.self, from: data) }
        catch { throw DaemonError.failed("Deadbolt sent an unexpected reply to \(command).") }
    }

    func watch(_ changes: @escaping @Sendable (String) -> Void) async throws {
        _ = try await run("watch", ["app": false], events: { change in
            if let name = change["change"] as? String { changes(name) }
        }, answer: nil)
    }

    private func run(_ command: String, _ arguments: [String: Any], events: (@Sendable ([String: Any]) -> Void)?, answer: (@Sendable ([String: Any]) async -> [String: Any]?)?) async throws -> Data {
        var request = arguments
        request["v"] = Self.protocolVersion
        request["cmd"] = command
        let line = try JSONSerialization.data(withJSONObject: request)
        let connection = try SocketLine(path: socketPath)
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Data, Error>) in
                queue.async {
                    do {
                        try connection.write(line)
                        while true {
                            guard let message = try connection.readLine(),
                                  let object = try JSONSerialization.jsonObject(with: message) as? [String: Any],
                                  let type = object["type"] as? String else {
                                throw DaemonError.failed("Deadbolt closed the connection.")
                            }
                            switch type {
                            case "ok":
                                let reply = object["reply"] ?? [:]
                                continuation.resume(returning: try JSONSerialization.data(withJSONObject: reply))
                                connection.close()
                                return
                            case "error":
                                throw DaemonError(code: object["code"] as? String ?? "failed", message: object["message"] as? String ?? "Deadbolt couldn’t finish that.")
                            case "change":
                                events?(object)
                            case "event":
                                let event = object["event"] as? [String: Any] ?? [:]
                                events?(event)
                                if let answer, event["event"] as? String == "joined" {
                                    let semaphore = DispatchSemaphore(value: 0)
                                    let box = AnswerBox()
                                    Task { box.value = await answer(event); semaphore.signal() }
                                    semaphore.wait()
                                    try connection.write(try JSONSerialization.data(withJSONObject: box.value ?? ["answer": false]))
                                }
                            default:
                                continue
                            }
                        }
                    } catch {
                        connection.close()
                        continuation.resume(throwing: error)
                    }
                }
            }
        } onCancel: {
            connection.close()
        }
    }
}

private final class AnswerBox: @unchecked Sendable {
    var value: [String: Any]?
}

private final class SocketLine: @unchecked Sendable {
    private let lock = NSLock()
    private var descriptor: Int32
    private var buffer = Data()

    init(path: String) throws {
        descriptor = socket(AF_UNIX, SOCK_STREAM, 0)
        guard descriptor >= 0 else { throw DaemonError.failed("Deadbolt couldn’t open a connection.") }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let bytes = Array(path.utf8)
        let capacity = MemoryLayout.size(ofValue: address.sun_path)
        guard bytes.count < capacity else { Darwin.close(descriptor); throw DaemonError.failed("Deadbolt’s socket path is too long.") }
        withUnsafeMutableBytes(of: &address.sun_path) { raw in
            raw.copyBytes(from: bytes)
            raw[bytes.count] = 0
        }
        var noSigPipe: Int32 = 1
        setsockopt(descriptor, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe, socklen_t(MemoryLayout<Int32>.size))
        let connected = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(descriptor, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
        }
        guard connected == 0 else { Darwin.close(descriptor); throw DaemonError.failed("Deadbolt isn’t running. Close and reopen the app.") }
    }

    private var current: Int32 { lock.withLock { descriptor } }

    func write(_ data: Data) throws {
        var payload = data
        payload.append(0x0A)
        try payload.withUnsafeBytes { raw in
            var offset = 0
            while offset < raw.count {
                let written = Darwin.write(current, raw.baseAddress!.advanced(by: offset), raw.count - offset)
                guard written > 0 else { throw DaemonError(code: "cancelled", message: "The request was cancelled.") }
                offset += written
            }
        }
    }

    func readLine() throws -> Data? {
        var chunk = [UInt8](repeating: 0, count: 16_384)
        while true {
            if let newline = buffer.firstIndex(of: 0x0A) {
                let line = buffer[buffer.startIndex..<newline]
                buffer.removeSubrange(buffer.startIndex...newline)
                return Data(line)
            }
            let count = Darwin.read(current, &chunk, chunk.count)
            if count <= 0 { return nil }
            buffer.append(contentsOf: chunk[0..<count])
        }
    }

    func close() {
        lock.withLock {
            guard descriptor >= 0 else { return }
            shutdown(descriptor, SHUT_RDWR)
            Darwin.close(descriptor)
            descriptor = -1
        }
    }

    deinit { close() }
}
