import Foundation
import NIOCore
import NIOHTTP1
import NIOPosix
import SimNavCore

struct NIOHTTPServer: Sendable {
    typealias TestResponseOverride = @Sendable (
        LocalWebTransportRequest,
        @escaping () -> Bool
    ) -> RuntimeResponse?

    final class RunningServer: @unchecked Sendable {
        let port: Int
        private let channel: Channel
        private let eventLoopGroup: MultiThreadedEventLoopGroup
        private let ioPool: NIOThreadPool
        private let requestPool: NIOThreadPool
        private let shutdownLock = NSLock()
        private var didShutdown = false

        init(
            port: Int,
            channel: Channel,
            eventLoopGroup: MultiThreadedEventLoopGroup,
            ioPool: NIOThreadPool,
            requestPool: NIOThreadPool
        ) {
            self.port = port
            self.channel = channel
            self.eventLoopGroup = eventLoopGroup
            self.ioPool = ioPool
            self.requestPool = requestPool
        }

        func closeChannel() {
            channel.close(promise: nil)
        }

        func waitUntilClosed() async throws {
            try await channel.closeFuture.get()
        }

        func shutdown() async throws {
            let shouldShutdown: Bool = {
                shutdownLock.lock()
                defer { shutdownLock.unlock() }
                if didShutdown { return false }
                didShutdown = true
                return true
            }()
            guard shouldShutdown else { return }
            try? await channel.close().get()
            try? await requestPool.shutdownGracefully()
            try? await ioPool.shutdownGracefully()
            try? await eventLoopGroup.shutdownGracefully()
        }
    }

    let settings: LocalWebSettings
    let processor: LocalWebRequestProcessor
    private let testResponseOverride: TestResponseOverride?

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

    func start() async throws -> RunningServer {
        let cores = max(1, System.coreCount)
        let eventLoopGroup = MultiThreadedEventLoopGroup(numberOfThreads: cores)
        let ioPool = NIOThreadPool(numberOfThreads: max(4, cores))
        let requestPool = NIOThreadPool(numberOfThreads: max(8, cores * 2))
        ioPool.start()
        requestPool.start()

        do {
            let processor = self.processor
            let override = self.testResponseOverride
            let bootstrap = ServerBootstrap(group: eventLoopGroup)
                .serverChannelOption(ChannelOptions.backlog, value: 256)
                .serverChannelOption(
                    ChannelOptions.socketOption(.so_reuseaddr),
                    value: 1
                )
                .childChannelInitializer { channel in
                    channel.pipeline.configureHTTPServerPipeline(
                        withErrorHandling: true
                    ).flatMap {
                        channel.pipeline.addHandler(NIOLocalWebHandler(
                            processor: processor,
                            ioPool: ioPool,
                            requestPool: requestPool,
                            testResponseOverride: override
                        ))
                    }
                }
                .childChannelOption(
                    ChannelOptions.socketOption(.so_reuseaddr),
                    value: 1
                )
                .childChannelOption(ChannelOptions.tcpOption(.tcp_nodelay), value: 1)

            let channel = try await bootstrap.bind(
                host: settings.bindHost,
                port: settings.port
            ).get()
            let boundPort = channel.localAddress?.port ?? settings.port
            return RunningServer(
                port: boundPort,
                channel: channel,
                eventLoopGroup: eventLoopGroup,
                ioPool: ioPool,
                requestPool: requestPool
            )
        } catch {
            try? await requestPool.shutdownGracefully()
            try? await ioPool.shutdownGracefully()
            try? await eventLoopGroup.shutdownGracefully()
            throw error
        }
    }

    func run() async throws {
        let running = try await start()
        print("SimNav Studio Local Web (SwiftNIO): http://127.0.0.1:\(running.port)")
        fflush(stdout)
        do {
            try await withTaskCancellationHandler {
                try await running.waitUntilClosed()
            } onCancel: {
                running.closeChannel()
            }
        } catch {
            try? await running.shutdown()
            throw error
        }
        try await running.shutdown()
    }
}

private final class UploadHandleBox: @unchecked Sendable {
    let plan: LocalWebUploadPlan
    private let lock = NSLock()
    private var file: FileHandle?
    private var aborted = false

    init(plan: LocalWebUploadPlan) {
        self.plan = plan
    }

    var isAborted: Bool {
        lock.lock()
        defer { lock.unlock() }
        return aborted
    }

    func abort() {
        lock.lock()
        aborted = true
        lock.unlock()
    }

    func setFile(_ handle: FileHandle) {
        lock.lock()
        if aborted {
            lock.unlock()
            try? handle.close()
            return
        }
        file = handle
        lock.unlock()
    }

    func write(_ chunk: Data) throws {
        let handle: FileHandle? = {
            lock.lock()
            defer { lock.unlock() }
            if aborted { return nil }
            return file
        }()
        guard let handle else {
            if isAborted { return }
            throw CocoaError(.fileWriteUnknown)
        }
        try handle.write(contentsOf: chunk)
    }

    func synchronizeAndClose() throws {
        let handle: FileHandle? = {
            lock.lock()
            defer { lock.unlock() }
            let existing = file
            file = nil
            return existing
        }()
        guard let handle else { return }
        do {
            try handle.synchronize()
            try handle.close()
        } catch {
            try? handle.close()
            throw error
        }
    }

    func closeFile() {
        let handle: FileHandle? = {
            lock.lock()
            defer { lock.unlock() }
            let existing = file
            file = nil
            return existing
        }()
        try? handle?.close()
    }
}

private final class NIOLocalWebHandler: ChannelInboundHandler, @unchecked Sendable {
    typealias InboundIn = HTTPServerRequestPart
    typealias OutboundOut = HTTPServerResponsePart

    private struct RequestState {
        let id: UInt64
        var version: HTTPVersion
        var keepAlive: Bool
        var request: LocalWebTransportRequest
        var response: RuntimeResponse?
        var bodyBuffer: ByteBuffer
        var uploadPlan: LocalWebUploadPlan?
        var uploadBox: UploadHandleBox?
        var receivedBytes = 0
    }

    private let processor: LocalWebRequestProcessor
    private let ioPool: NIOThreadPool
    private let requestPool: NIOThreadPool
    private let testResponseOverride: NIOHTTPServer.TestResponseOverride?

    private var nextRequestID: UInt64 = 0
    private var state: RequestState?
    private var pendingWrite: EventLoopFuture<Void>?
    private var isResponding = false
    private var closing = false
    private var bufferedParts: [HTTPServerRequestPart] = []
    private var autoReadPausedForResponse = false
    private var autoReadPausedForUpload = false
    private var autoReadEnabled = true

    private var disconnected = false
    private let cancelLock = NSLock()

    private func cancelled() -> Bool {
        cancelLock.lock()
        defer { cancelLock.unlock() }
        return disconnected
    }

    init(
        processor: LocalWebRequestProcessor,
        ioPool: NIOThreadPool,
        requestPool: NIOThreadPool,
        testResponseOverride: NIOHTTPServer.TestResponseOverride?
    ) {
        self.processor = processor
        self.ioPool = ioPool
        self.requestPool = requestPool
        self.testResponseOverride = testResponseOverride
    }

    func channelRead(context: ChannelHandlerContext, data: NIOAny) {
        let part = unwrapInboundIn(data)
        guard !closing else { return }
        if isResponding || !bufferedParts.isEmpty {
            bufferedParts.append(part)
            return
        }
        processPart(part, context: context)
    }

    func errorCaught(context: ChannelHandlerContext, error: Error) {
        closing = true
        bufferedParts.removeAll()
        context.close(promise: nil)
    }

    func channelInactive(context: ChannelHandlerContext) {
        cancelLock.lock()
        disconnected = true
        cancelLock.unlock()
        closing = true
        bufferedParts.removeAll()
        let activeState = state
        state = nil
        scheduleCleanupUpload(activeState, eventLoop: context.eventLoop)
        context.fireChannelInactive()
    }

    private func updateAutoRead(context: ChannelHandlerContext) {
        let desired = !closing && !autoReadPausedForResponse && !autoReadPausedForUpload
        guard desired != autoReadEnabled, context.channel.isActive else { return }
        autoReadEnabled = desired
        _ = context.channel.setOption(ChannelOptions.autoRead, value: desired)
    }

    private func drainBufferedParts(context: ChannelHandlerContext) {
        while !closing, !isResponding, !bufferedParts.isEmpty {
            let nextPart = bufferedParts.removeFirst()
            processPart(nextPart, context: context)
        }
        updateAutoRead(context: context)
    }

    private func processPart(_ part: HTTPServerRequestPart, context: ChannelHandlerContext) {
        switch part {
        case .head(let head):
            receiveHead(head, context: context)
        case .body(var buffer):
            receiveBody(&buffer, context: context)
        case .end:
            isResponding = true
            autoReadPausedForResponse = true
            updateAutoRead(context: context)
            if let pendingWrite {
                pendingWrite.whenComplete { _ in
                    self.receiveEnd(context: context)
                }
            } else {
                receiveEnd(context: context)
            }
        }
    }

    private func receiveHead(_ head: HTTPRequestHead, context: ChannelHandlerContext) {
        guard state == nil else {
            closing = true
            bufferedParts.removeAll()
            context.close(promise: nil)
            return
        }
        var headers: [String: String] = [:]
        for (rawName, value) in head.headers {
            let name = rawName.lowercased()
            if let existing = headers[name] {
                headers[name] = "\(existing), \(value)"
            } else {
                headers[name] = value
            }
        }
        let request = LocalWebTransportRequest(
            method: head.method.rawValue,
            target: head.uri,
            authority: headers["host"],
            headers: headers
        )
        nextRequestID &+= 1
        let requestID = nextRequestID
        var next = RequestState(
            id: requestID,
            version: head.version,
            keepAlive: head.isKeepAlive,
            request: request,
            response: processor.headRejection(for: request),
            bodyBuffer: context.channel.allocator.buffer(capacity: 0),
            uploadPlan: nil,
            uploadBox: nil
        )
        guard next.response == nil else {
            state = next
            return
        }

        switch processor.uploadDecision(for: request) {
        case .none:
            state = next
        case .reject(let response):
            if response.status == 413 {
                rejectPayloadTooLarge(response, current: &next, context: context)
                return
            }
            next.response = response
            state = next
        case .upload(let plan):
            let box = UploadHandleBox(plan: plan)
            next.uploadPlan = plan
            next.uploadBox = box
            state = next
            autoReadPausedForUpload = true
            updateAutoRead(context: context)
            let openFuture = ioPool.runIfActive(eventLoop: context.eventLoop) {
                guard !self.cancelled(), !box.isAborted else { return }
                try FileManager.default.createDirectory(
                    at: plan.rootURL,
                    withIntermediateDirectories: true
                )
                guard FileManager.default.createFile(atPath: plan.fileURL.path, contents: nil) else {
                    throw CocoaError(.fileWriteUnknown)
                }
                let handle = try FileHandle(forWritingTo: plan.fileURL)
                box.setFile(handle)
            }
            pendingWrite = openFuture
            openFuture.whenComplete { result in
                if case .failure(let error) = result,
                   var active = self.state,
                   active.id == requestID,
                   active.response == nil,
                   !self.closing {
                    active.response = self.processor.uploadFailure(
                        "\(plan.uploadKind) upload failed: \(error.localizedDescription)",
                        status: 400,
                        request: request
                    )
                    self.state = active
                }
                if self.pendingWrite === openFuture {
                    self.pendingWrite = nil
                    self.autoReadPausedForUpload = false
                    self.updateAutoRead(context: context)
                }
            }
        }
    }

    private func receiveBody(_ buffer: inout ByteBuffer, context: ChannelHandlerContext) {
        guard !closing, var current = state, current.response == nil else { return }
        current.receivedBytes += buffer.readableBytes

        if let plan = current.uploadPlan, let box = current.uploadBox {
            guard current.receivedBytes <= plan.maximumBytes else {
                let response = processor.uploadFailure(
                    "\(plan.uploadKind) upload exceeds the \(plan.maximumSizeDescription) limit.",
                    status: 413,
                    request: current.request
                )
                rejectPayloadTooLarge(response, current: &current, context: context)
                return
            }
            let chunk = Data(buffer.readableBytesView)
            let request = current.request
            let requestID = current.id
            autoReadPausedForUpload = true
            updateAutoRead(context: context)
            let prior = pendingWrite ?? context.eventLoop.makeSucceededVoidFuture()
            let writeFuture = prior.flatMap {
                self.ioPool.runIfActive(eventLoop: context.eventLoop) {
                    guard !self.cancelled(), !box.isAborted else { return }
                    try box.write(chunk)
                }
            }
            pendingWrite = writeFuture
            writeFuture.whenComplete { result in
                if case .failure(let error) = result,
                   var active = self.state,
                   active.id == requestID,
                   active.response == nil,
                   !self.closing {
                    active.response = self.processor.uploadFailure(
                        "\(plan.uploadKind) upload failed: \(error.localizedDescription)",
                        status: 400,
                        request: request
                    )
                    self.state = active
                }
                if self.pendingWrite === writeFuture {
                    self.pendingWrite = nil
                    self.autoReadPausedForUpload = false
                    self.updateAutoRead(context: context)
                }
            }
            state = current
        } else if current.receivedBytes <= LocalWebRequestProcessor.maxRequestBodyBytes {
            current.bodyBuffer.writeBuffer(&buffer)
            state = current
        } else {
            let response = processor.uploadFailure(
                "Request body is too large.",
                status: 413,
                request: current.request
            )
            rejectPayloadTooLarge(response, current: &current, context: context)
        }
    }

    private func rejectPayloadTooLarge(
        _ response: RuntimeResponse,
        current: inout RequestState,
        context: ChannelHandlerContext
    ) {
        current.response = response
        current.keepAlive = false
        current.uploadBox?.abort()
        let version = current.version
        let cleanupState = current
        state = nil
        closing = true
        isResponding = true
        autoReadPausedForResponse = true
        bufferedParts.removeAll()
        updateAutoRead(context: context)
        scheduleCleanupUpload(cleanupState, eventLoop: context.eventLoop)
        write(response, version: version, keepAlive: false, context: context)
    }

    private func receiveEnd(context: ChannelHandlerContext) {
        guard !closing else { return }
        guard var current = state else {
            closing = true
            bufferedParts.removeAll()
            context.close(promise: nil)
            return
        }
        state = nil

        if cancelled() {
            scheduleCleanupUpload(current, eventLoop: context.eventLoop)
            return
        }
        if let plan = current.uploadPlan, current.response == nil, current.receivedBytes == 0 {
            current.response = processor.uploadFailure(
                "\(plan.uploadKind) upload is empty.",
                status: 400,
                request: current.request
            )
        }

        if let response = current.response {
            let keepAlive = current.keepAlive && response.status != 413
            if !keepAlive {
                closing = true
                bufferedParts.removeAll()
            }
            scheduleCleanupUpload(current, eventLoop: context.eventLoop)
            write(response, version: current.version, keepAlive: keepAlive, context: context)
            return
        }

        if current.request.isHealthCheck, testResponseOverride == nil {
            let response = processor.response(to: current.request, shouldCancel: cancelled)
            write(response, version: current.version, keepAlive: current.keepAlive, context: context)
            return
        }

        current.request.body = Data(current.bodyBuffer.readableBytesView)
        current.request.bodyFileURL = current.uploadPlan?.fileURL
        let request = current.request
        let version = current.version
        let keepAlive = current.keepAlive
        let uploadRoot = current.uploadPlan?.rootURL
        let uploadBox = current.uploadBox
        let pool = request.isAPIRequest ? requestPool : ioPool
        let override = testResponseOverride

        pool.runIfActive(eventLoop: context.eventLoop) {
            defer {
                uploadBox?.closeFile()
                if let uploadRoot {
                    try? FileManager.default.removeItem(at: uploadRoot)
                }
            }
            try uploadBox?.synchronizeAndClose()
            guard !self.cancelled() else { throw CancellationError() }
            if let response = override?(request, self.cancelled) {
                return response
            }
            return self.processor.response(to: request, shouldCancel: self.cancelled)
        }.whenComplete { result in
            guard !self.cancelled() else { return }
            switch result {
            case .success(let response):
                self.write(response, version: version, keepAlive: keepAlive, context: context)
            case .failure(let error):
                let response = self.processor.uploadFailure(
                    "Local Web request failed: \(error.localizedDescription)",
                    status: 500,
                    request: request
                )
                self.write(response, version: version, keepAlive: keepAlive, context: context)
            }
        }
    }

    private func write(
        _ response: RuntimeResponse,
        version: HTTPVersion,
        keepAlive: Bool,
        context: ChannelHandlerContext
    ) {
        guard context.channel.isActive else { return }
        var headers = HTTPHeaders()
        for (name, value) in response.headers.sorted(by: { $0.key < $1.key }) {
            headers.replaceOrAdd(name: name, value: value)
        }
        let expectsNoBody = response.status == 204
            || response.status == 304
            || (100..<200).contains(response.status)
        if !expectsNoBody && !headers.contains(name: "content-length") {
            let length = response.fileBody?.length ?? response.body.count
            headers.replaceOrAdd(name: "Content-Length", value: String(length))
        }
        let effectiveKeepAlive = keepAlive && response.status != 413 && !closing
        headers.replaceOrAdd(name: "Connection", value: effectiveKeepAlive ? "keep-alive" : "close")
        let responseHead = HTTPResponseHead(
            version: version,
            status: HTTPResponseStatus(statusCode: response.status),
            headers: headers
        )
        context.write(wrapOutboundOut(.head(responseHead)), promise: nil)
        if !response.body.isEmpty {
            let buffer = context.channel.allocator.buffer(bytes: response.body)
            context.write(wrapOutboundOut(.body(.byteBuffer(buffer))), promise: nil)
        }
        if let stream = response.fileBody {
            writeChunk(stream, keepAlive: effectiveKeepAlive, context: context)
        } else {
            endResponse(keepAlive: effectiveKeepAlive, drainRejectedBody: response.status == 413, context: context)
        }
    }

    private func writeChunk(
        _ stream: RuntimeFileBody,
        keepAlive: Bool,
        context: ChannelHandlerContext
    ) {
        guard context.channel.isActive else { return }
        ioPool.runIfActive(eventLoop: context.eventLoop) {
            try stream.nextChunk()
        }.whenComplete { result in
            switch result {
            case .success(let data?):
                let buffer = context.channel.allocator.buffer(bytes: data)
                context.writeAndFlush(self.wrapOutboundOut(.body(.byteBuffer(buffer)))).whenComplete { written in
                    if case .success = written {
                        self.writeChunk(stream, keepAlive: keepAlive, context: context)
                    } else {
                        self.closing = true
                        self.bufferedParts.removeAll()
                        context.close(promise: nil)
                    }
                }
            case .success(nil):
                self.endResponse(keepAlive: keepAlive, context: context)
            case .failure:
                self.closing = true
                self.bufferedParts.removeAll()
                context.close(promise: nil)
            }
        }
    }

    private func endResponse(
        keepAlive: Bool,
        drainRejectedBody: Bool = false,
        context: ChannelHandlerContext
    ) {
        let shouldClose = !keepAlive || closing
        context.writeAndFlush(wrapOutboundOut(.end(nil))).whenComplete { result in
            if case .failure = result {
                self.closing = true
                self.bufferedParts.removeAll()
                context.close(promise: nil)
                return
            }
            if shouldClose {
                self.closing = true
                self.bufferedParts.removeAll()
                if drainRejectedBody {
                    self.finishRejectedUpload(channel: context.channel)
                } else {
                    context.close(promise: nil)
                }
                return
            }
            self.isResponding = false
            self.autoReadPausedForResponse = false
            self.drainBufferedParts(context: context)
        }
    }

    private func finishRejectedUpload(channel: Channel) {
        // A full close with unread bytes can reset TCP before the client sees
        // the 413 on Windows. Send FIN after the response, discard further
        // input (closing is set), and bound the wait for the peer's FIN.
        channel.eventLoop.execute {
            guard channel.isActive else { return }
            let deadline = channel.eventLoop.scheduleTask(in: .seconds(1)) {
                channel.close(promise: nil)
            }
            channel.closeFuture.whenComplete { _ in deadline.cancel() }
            channel.close(mode: .output).flatMap {
                channel.setOption(ChannelOptions.autoRead, value: true)
            }.whenFailure { _ in
                channel.close(promise: nil)
            }
        }
    }

    private func scheduleCleanupUpload(_ requestState: RequestState?, eventLoop: EventLoop) {
        let box = requestState?.uploadBox
        let root = requestState?.uploadPlan?.rootURL
        guard box != nil || root != nil else { return }
        box?.abort()
        let performCleanup: @Sendable () -> Void = {
            box?.closeFile()
            if let root {
                try? FileManager.default.removeItem(at: root)
            }
        }
        let dispatchCleanup = {
            self.ioPool.runIfActive(eventLoop: eventLoop) {
                performCleanup()
            }.whenFailure { _ in
                DispatchQueue.global(qos: .utility).async(execute: performCleanup)
            }
        }
        if let pendingWrite {
            pendingWrite.whenComplete { _ in
                dispatchCleanup()
            }
        } else {
            dispatchCleanup()
        }
    }
}
