import Foundation

public struct RuntimeResponse: Sendable {
    public var status: Int
    public var headers: [String: String]
    public var body: Data
    public var fileBody: RuntimeFileBody?

    public init(
        status: Int,
        headers: [String: String] = [:],
        body: Data = Data(),
        fileBody: RuntimeFileBody? = nil
    ) {
        self.status = status
        self.headers = headers
        self.body = body
        self.fileBody = fileBody
    }

    public var contentType: String {
        headers.first { key, _ in
            key.caseInsensitiveCompare("Content-Type") == .orderedSame
        }?.value ?? "application/octet-stream"
    }
}

/// Single-consumer response, bound to the opened file rather than a path that
/// could be replaced while a transport is awaiting backpressure.
public final class RuntimeFileBody: @unchecked Sendable {
    public let length: Int
    private var remaining: Int
    private let handle: FileHandle
    private let temporaryFile: URL?
    private var closed = false
    private let lock = NSLock()

    init(url: URL, start: UInt64, length: Int, removeAfterReading: Bool = false) throws {
        temporaryFile = removeAfterReading ? url : nil
        handle = try FileHandle(forReadingFrom: url)
        self.length = length
        remaining = length
        do {
            try handle.seek(toOffset: start)
            if length <= 0 {
                closeLocked()
            }
        } catch {
            closeLocked()
            throw error
        }
    }

    public func nextChunk() throws -> Data? {
        lock.lock()
        defer { lock.unlock() }
        guard remaining > 0, !closed else {
            closeLocked()
            return nil
        }
        do {
            guard let bytes = try handle.read(upToCount: min(remaining, 256 * 1024)), !bytes.isEmpty else {
                closeLocked()
                throw CocoaError(.fileReadCorruptFile)
            }
            remaining -= bytes.count
            if remaining <= 0 {
                closeLocked()
            }
            return bytes
        } catch {
            closeLocked()
            throw error
        }
    }

    private func closeLocked() {
        guard !closed else { return }
        closed = true
        try? handle.close()
        if let temporaryFile {
            try? FileManager.default.removeItem(at: temporaryFile)
            FlightLogExports.remove(temporaryFile)
        }
    }

    deinit {
        closeLocked()
    }
}
