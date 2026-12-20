import Foundation
#if !os(Windows)
import Hummingbird
#endif
#if os(macOS) && canImport(AppKit)
import AppKit
import Darwin
#endif

package enum SimNavLocalWebMain {
#if os(macOS) && canImport(AppKit)
    @MainActor
    package static func run() {
        let settings: LocalWebSettings
        do {
            settings = try LocalWebSettings.load()
        } catch {
            fputs("\(error.localizedDescription)\n", stderr)
            Foundation.exit(EXIT_FAILURE)
        }

        let application = NSApplication.shared
        application.setActivationPolicy(.accessory)
        let delegate = LocalWebMacAppDelegate(settings: settings)
        application.delegate = delegate
        withExtendedLifetime(delegate) {
            application.run()
        }
    }
#else
    package static func run() async throws {
        let settings = try LocalWebSettings.load()
        try await runServer(settings: settings)
    }
#endif

    static func runServer(settings: LocalWebSettings) async throws {
#if os(Windows)
        try await NIOHTTPServer(settings: settings).run()
#else
        if ProcessInfo.processInfo.environment["SIMNAV_HTTP_TRANSPORT"] == "nio" {
            try await NIOHTTPServer(settings: settings).run()
            return
        }
        let server = LocalWebHTTPServer(settings: settings)
        let app = Application(
            router: server.buildRouter(),
            configuration: .init(
                address: .hostname(settings.bindHost, port: settings.port)
            )
        )

        print("SimNav Studio Local Web: http://127.0.0.1:\(settings.port)")
        fflush(stdout)
#if os(macOS) && canImport(AppKit)
        // Signal handling on macOS is coordinated by LocalWebMacAppDelegate so
        // SIGINT/SIGTERM cleanly shut down the server before terminating AppKit.
        try await app.runService(gracefulShutdownSignals: [])
#else
        try await app.runService()
#endif
#endif
    }
}

#if os(macOS) && canImport(AppKit)
private final class LocalWebMacAppDelegate: NSObject, NSApplicationDelegate, @unchecked Sendable {
    private let settings: LocalWebSettings
    private let signalQueue = DispatchQueue(label: "com.simnav.localweb.signals")
    private let stateLock = NSLock()
    private var signalSources: [DispatchSourceSignal] = []
    private var serverTask: Task<Void, Never>?
    private var shutdownRequested = false

    init(settings: LocalWebSettings) {
        self.settings = settings
        super.init()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        installSignalHandlers()
        let settings = self.settings
        let task = Task { [weak self] in
            var failedError: Error?
            do {
                try await SimNavLocalWebMain.runServer(settings: settings)
            } catch is CancellationError {
                // Graceful shutdown via SIGINT/SIGTERM.
            } catch {
                let requested = self?.isShutdownRequested() ?? false
                if !requested {
                    failedError = error
                }
            }
            self?.finishProcess(error: failedError)
        }
        stateLock.lock()
        serverTask = task
        stateLock.unlock()
    }

    private func installSignalHandlers() {
        for sig in [SIGINT, SIGTERM] {
            signal(sig, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: sig, queue: signalQueue)
            source.setEventHandler { [weak self] in
                self?.handleSignal(sig)
            }
            source.resume()
            signalSources.append(source)
        }
    }

    private func handleSignal(_ sig: Int32) {
        let (firstSignal, task): (Bool, Task<Void, Never>?) = {
            stateLock.lock()
            defer { stateLock.unlock() }
            let first = !shutdownRequested
            shutdownRequested = true
            return (first, serverTask)
        }()
        guard firstSignal else {
            Foundation.exit(128 + sig)
        }
        task?.cancel()
        signalQueue.asyncAfter(deadline: .now() + 5) {
            DispatchQueue.main.async {
                NSApp.terminate(nil)
            }
        }
    }

    private func isShutdownRequested() -> Bool {
        stateLock.lock()
        defer { stateLock.unlock() }
        return shutdownRequested
    }

    private func finishProcess(error: Error?) {
        if let error {
            fputs("\(error.localizedDescription)\n", stderr)
            Foundation.exit(EXIT_FAILURE)
        }
        DispatchQueue.main.async {
            NSApp.terminate(nil)
        }
    }
}
#endif
