#if !os(Windows)
import Foundation
import Hummingbird
import HTTPTypes
import SimNavCore

struct LocalWebHTTPServer: Sendable {
    typealias TestResponseOverride = @Sendable (
        LocalWebTransportRequest,
        @escaping () -> Bool
    ) -> RuntimeResponse?

    private final class CancellationFlag: @unchecked Sendable {
        private let lock = NSLock()
        private var cancelled = false

        var isCancelled: Bool {
            lock.lock()
            defer { lock.unlock() }
            return cancelled
        }

        func cancel() {
            lock.lock()
            cancelled = true
            lock.unlock()
        }
    }

    let settings: LocalWebSettings
    let processor: LocalWebRequestProcessor
    private let testResponseOverride: TestResponseOverride?

    var runtimeRouter: SimNavRuntimeRouter { processor.runtimeRouter }
    var webResourceStore: SimNavWebResourceStore { processor.webResourceStore }

    init(
        settings: LocalWebSettings,
        fr24BrowserFetcher: FR24BrowserFetching? = nil,
        testResponseOverride: TestResponseOverride? = nil
    ) {
        self.settings = settings
        self.processor = LocalWebRequestProcessor(
            settings: settings,
            fr24BrowserFetcher: fr24BrowserFetcher
        )
        self.testResponseOverride = testResponseOverride
    }

    func buildRouter() -> Router<BasicRequestContext> {
        let router = Router()
        let methods: [HTTPRequest.Method] = [
            .get, .head, .post, .put, .patch, .delete, .options
        ]
        for method in methods {
            router.on("/", method: method) { request, _ in
                await respond(to: request)
            }
            router.on("/**", method: method) { request, _ in
                await respond(to: request)
            }
        }
        return router
    }

    private static let fileIO: OperationQueue = {
        let queue = OperationQueue()
        queue.name = "com.simnav.localweb.file-io"
        queue.maxConcurrentOperationCount = max(4, ProcessInfo.processInfo.activeProcessorCount)
        return queue
    }()

    /// Dedicated bounded worker pool for synchronous blocking API/network requests so slow
    /// upstream calls or heavy route matching never occupy Swift's cooperative thread pool
    /// or starve `/healthz` and static assets.
    private static let apiWorkerPool: OperationQueue = {
        let queue = OperationQueue()
        queue.name = "com.simnav.localweb.api-worker"
        queue.maxConcurrentOperationCount = 16
        return queue
    }()

    /// Separate bounded worker pool for static asset reads.
    private static let staticWorkerPool: OperationQueue = {
        let queue = OperationQueue()
        queue.name = "com.simnav.localweb.static-worker"
        queue.maxConcurrentOperationCount = max(4, ProcessInfo.processInfo.activeProcessorCount)
        return queue
    }()

    private static func performIO<T: Sendable>(_ work: @escaping @Sendable () throws -> T) async throws -> T {
        try Task.checkCancellation()
        return try await withCheckedThrowingContinuation { continuation in
            fileIO.addOperation { continuation.resume(with: Result { try work() }) }
        }
    }

    private func perform(_ request: LocalWebTransportRequest) async -> RuntimeResponse {
        // `/healthz` performs zero blocking I/O; serve directly so saturated worker queues never delay it.
        if request.isHealthCheck, testResponseOverride == nil {
            return processor.response(to: request, shouldCancel: { false })
        }

        let targetQueue = request.isAPIRequest ? Self.apiWorkerPool : Self.staticWorkerPool
        let flag = CancellationFlag()
        let processor = self.processor
        let override = self.testResponseOverride
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                targetQueue.addOperation {
                    if flag.isCancelled {
                        continuation.resume(returning: RuntimeResponse(
                            status: 499,
                            headers: ["Cache-Control": "no-store"]
                        ))
                        return
                    }
                    let shouldCancel: () -> Bool = { flag.isCancelled }
                    if let response = override?(request, shouldCancel) {
                        continuation.resume(returning: response)
                        return
                    }
                    let response = processor.response(to: request, shouldCancel: shouldCancel)
                    continuation.resume(returning: response)
                }
            }
        } onCancel: {
            flag.cancel()
        }
    }

    private func respond(to request: Request) async -> Response {
        var transportRequest = makeTransportRequest(request)
        if let rejection = processor.headRejection(for: transportRequest) {
            return makeResponse(rejection)
        }

        switch processor.uploadDecision(for: transportRequest) {
        case .reject(let response):
            return makeResponse(response)
        case .upload(let plan):
            return await uploadedFileResponse(
                to: request,
                transportRequest: transportRequest,
                plan: plan
            )
        case .none:
            break
        }

        do {
            let buffer = try await request.body.collect(
                upTo: LocalWebRequestProcessor.maxRequestBodyBytes
            )
            transportRequest.body = Data(buffer.readableBytesView)
        } catch {
            return makeResponse(processor.uploadFailure(
                "Request body is too large.",
                status: 413,
                request: transportRequest
            ))
        }

        let result = await perform(transportRequest)
        return makeResponse(result)
    }

    private func uploadedFileResponse(
        to request: Request,
        transportRequest: LocalWebTransportRequest,
        plan: LocalWebUploadPlan
    ) async -> Response {
        do {
            let file: FileHandle = try await Self.performIO {
                try FileManager.default.createDirectory(
                    at: plan.rootURL,
                    withIntermediateDirectories: true
                )
                guard FileManager.default.createFile(atPath: plan.fileURL.path, contents: nil) else {
                    throw CocoaError(.fileWriteUnknown)
                }
                return try FileHandle(forWritingTo: plan.fileURL)
            }
            defer {
                Self.fileIO.addOperation {
                    try? file.close()
                    try? FileManager.default.removeItem(at: plan.rootURL)
                }
            }

            var receivedBytes = 0
            for try await buffer in request.body {
                receivedBytes += buffer.readableBytes
                guard receivedBytes <= plan.maximumBytes else {
                    return makeResponse(processor.uploadFailure(
                        "\(plan.uploadKind) upload exceeds the \(plan.maximumSizeDescription) limit.",
                        status: 413,
                        request: transportRequest
                    ))
                }
                let chunk = Data(buffer.readableBytesView)
                try await Self.performIO { try file.write(contentsOf: chunk) }
            }
            try await Self.performIO {
                try file.synchronize()
                try file.close()
            }
            guard receivedBytes > 0 else {
                return makeResponse(processor.uploadFailure(
                    "\(plan.uploadKind) upload is empty.",
                    status: 400,
                    request: transportRequest
                ))
            }

            var uploadedRequest = transportRequest
            uploadedRequest.bodyFileURL = plan.fileURL
            let result = await perform(uploadedRequest)
            return makeResponse(result)
        } catch {
            return makeResponse(processor.uploadFailure(
                "\(plan.uploadKind) upload failed: \(error.localizedDescription)",
                status: 400,
                request: transportRequest
            ))
        }
    }

    private func makeTransportRequest(_ request: Request) -> LocalWebTransportRequest {
        var headers: [String: String] = [:]
        for field in request.headers {
            let name = field.name.rawName.lowercased()
            if let existing = headers[name] {
                headers[name] = "\(existing), \(field.value)"
            } else {
                headers[name] = field.value
            }
        }
        return LocalWebTransportRequest(
            method: request.method.rawValue,
            target: request.uri.string,
            authority: headers["host"] ?? request.head.authority,
            headers: headers
        )
    }

    private func makeResponse(_ source: RuntimeResponse) -> Response {
        var headers = HTTPFields()
        for (name, value) in source.headers.sorted(by: { $0.key < $1.key }) {
            guard let fieldName = HTTPField.Name(name) else { continue }
            headers[fieldName] = value
        }
        let responseBody: ResponseBody = if let stream = source.fileBody {
            .init(contentLength: stream.length) { writer in
                while let data = try await Self.performIO({ try stream.nextChunk() }) {
                    try await writer.write(ByteBuffer(bytes: data))
                }
                try await writer.finish(nil)
            }
        } else if source.body.isEmpty {
            .init()
        } else {
            .init(byteBuffer: ByteBuffer(bytes: source.body))
        }
        return Response(
            status: .init(code: source.status),
            headers: headers,
            body: responseBody
        )
    }
}
#endif
