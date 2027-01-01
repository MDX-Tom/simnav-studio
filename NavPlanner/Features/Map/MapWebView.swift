import SwiftUI
import UIKit
import UniformTypeIdentifiers
import WebKit

private func nativeText(_ zh: String, _ en: String) -> String {
    let language = UserDefaults.standard.string(forKey: "SimNavLanguage")
        ?? Locale.preferredLanguages.first ?? "en"
    return language.hasPrefix("zh") ? zh : en
}

struct MapWebView: UIViewRepresentable {
    let environment: AppEnvironment

    func makeCoordinator() -> Coordinator {
        Coordinator(environment: environment)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(
            NavPlannerSchemeHandler(
                plannerService: environment.plannerService,
                mapStore: environment.mapStore
            ),
            forURLScheme: "navplanner"
        )
        let deviceClass = UIDevice.current.userInterfaceIdiom == .pad ? "pad" : "phone"
        let platformClass = ProcessInfo.processInfo.navPlannerIsRunningOnMac ? "mac" : "ios"
        configuration.userContentController.addUserScript(WKUserScript(
            source: """
            (() => {
              const root = document.documentElement;
              const deviceClass = "\(deviceClass)";
              const platformClass = "\(platformClass)";
              root.dataset.device = deviceClass;
              root.dataset.platform = platformClass;
              root.dataset.mobileLayout = deviceClass === "phone"
                || (deviceClass === "pad"
                  && platformClass === "ios"
                  && (!window.matchMedia || window.matchMedia("(orientation: portrait)").matches))
                ? "true"
                : "false";
            })();
            """,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        if platformClass == "mac" {
            configuration.userContentController.addUserScript(WKUserScript(
                source: macTextInputTraitsScript(),
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            ))
        }
#if DEBUG
        configuration.userContentController.addUserScript(WKUserScript(
            source: runtimeDiagnosticsScript(),
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        if let debugScript = simulatorDebugLaunchScript() {
            configuration.userContentController.addUserScript(WKUserScript(
                source: debugScript,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            ))
        }
#endif
        configuration.userContentController.add(context.coordinator.scriptHandler, name: "navplanner")
        configuration.userContentController.add(context.coordinator.scriptHandler, name: "simnavBridge")
        configuration.userContentController.addScriptMessageHandler(
            context.coordinator.scriptHandler, contentWorld: .page, name: "workspace"
        )
        configuration.userContentController.addScriptMessageHandler(
            context.coordinator.scriptHandler, contentWorld: .page, name: "fileExchange"
        )
        configuration.userContentController.addScriptMessageHandler(
            context.coordinator.scriptHandler, contentWorld: .page, name: "flightLog"
        )
        configuration.allowsInlineMediaPlayback = true
#if os(iOS)
        configuration.ignoresViewportScaleLimits = false
#endif

        let webView = WKWebView(frame: .zero, configuration: configuration)
        context.coordinator.webView = webView
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = .clear
        // 需要保持 scroll view 可用，WKWebView 才能把外接鼠标滚轮 / 触控板事件交给地图；页面级偏移仍由 Coordinator 锁定。
        webView.scrollView.isScrollEnabled = true
        webView.scrollView.delegate = context.coordinator
        context.coordinator.locksOuterScroll = true
        webView.scrollView.minimumZoomScale = 1
        webView.scrollView.maximumZoomScale = 1
        webView.scrollView.bounces = false
        webView.scrollView.alwaysBounceVertical = false
        webView.scrollView.alwaysBounceHorizontal = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.contentInset = .zero
        webView.scrollView.scrollIndicatorInsets = .zero
        webView.scrollView.delaysContentTouches = false
        if deviceClass == "phone" || platformClass == "mac" {
            webView.inputAssistantItem.leadingBarButtonGroups = []
            webView.inputAssistantItem.trailingBarButtonGroups = []
        }
#if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
#endif
        _ = Self.loadMap(in: webView)
        return webView
    }

    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        coordinator.detach()
        webView.navigationDelegate = nil
        webView.uiDelegate = nil
        webView.scrollView.delegate = nil
        webView.stopLoading()
        let scripts = webView.configuration.userContentController
        scripts.removeAllScriptMessageHandlers()
        scripts.removeAllUserScripts()
    }

    private static func loadMap(in webView: WKWebView) -> WKNavigation? {
        if let htmlURL = Bundle.main.url(forResource: "map", withExtension: "html", subdirectory: "Web") {
            return webView.loadFileURL(htmlURL, allowingReadAccessTo: htmlURL.deletingLastPathComponent())
        }
        return webView.load(URLRequest(url: URL(string: "navplanner://app/map.html")!))
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

#if DEBUG
    private func runtimeDiagnosticsScript() -> String {
        """
        (() => {
          if (window.__navplannerRuntimeDiagnosticsInstalled) return;
          window.__navplannerRuntimeDiagnosticsInstalled = true;

          const describe = (value) => {
            if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`;
            if (typeof value === "string") return value;
            try {
              return JSON.stringify(value);
            } catch (_) {
              return String(value);
            }
          };
          const report = (level, message, details = {}) => {
            try {
              const payload = {
                level,
                message: String(message || "").slice(0, 8000),
                source: String(details.source || "").slice(0, 2000),
                line: details.line || 0,
                column: details.column || 0,
                stack: String(details.stack || "").slice(0, 12000)
              };
              if (window.SimNavRuntime) window.SimNavRuntime.postEvent("runtimeDiagnostic", payload);
              else (window.__simnavEarlyDiagnostics ??= []).push(payload);
            } catch (_) {}
          };

          for (const level of ["warn", "error"]) {
            const original = console[level];
            console[level] = function(...values) {
              const result = original.apply(this, values);
              report(level === "warn" ? "warning" : "error", values.map(describe).join(" "), {
                stack: new Error().stack || ""
              });
              return result;
            };
          }

          window.addEventListener("error", (event) => {
            report("error", event.message || "Uncaught JavaScript error", {
              source: event.filename,
              line: event.lineno,
              column: event.colno,
              stack: event.error?.stack || ""
            });
          });
          window.addEventListener("unhandledrejection", (event) => {
            report("error", `Unhandled promise rejection: ${describe(event.reason)}`, {
              stack: event.reason?.stack || ""
            });
          });
        })();
        """
    }
    private func simulatorDebugLaunchScript() -> String? {
        let key = "NAVPLANNER_SIM_DEBUG_JSON"
        guard let payload = ProcessInfo.processInfo.environment[key],
              !payload.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let data = try? JSONEncoder().encode(payload),
              let literal = String(data: data, encoding: .utf8)
        else {
            return nil
        }
        return "window.__NAVPLANNER_SIM_DEBUG_JSON = \(literal);"
    }
#endif

    private func macTextInputTraitsScript() -> String {
        """
        (() => {
          if (window.__navplannerMacTextInputTraitsInstalled) return;
          window.__navplannerMacTextInputTraitsInstalled = true;

          const editableTypes = new Set([
            "text", "search", "password", "email", "url", "tel", "number", "decimal"
          ]);
          const configure = (control) => {
            if (!(control instanceof Element)) return;
            const isTextArea = control instanceof HTMLTextAreaElement;
            const isEditable = control.getAttribute("contenteditable") === "true";
            const isTextInput = control instanceof HTMLInputElement
              && editableTypes.has((control.getAttribute("type") || "text").toLowerCase());
            if (!isTextArea && !isEditable && !isTextInput) return;

            // Since iOS 15, disabling autocorrection alone no longer removes the
            // QuickType strip. WebKit maps spellcheck=false to
            // UITextSpellCheckingType.no, which is Apple's supported way to hide it.
            control.setAttribute("spellcheck", "false");
            control.setAttribute("autocorrect", "off");
            control.setAttribute("autocapitalize", "none");
            control.setAttribute("autocomplete", "off");
          };
          const configureTree = (root) => {
            configure(root);
            if (!(root instanceof Document || root instanceof Element)) return;
            root.querySelectorAll("input, textarea, [contenteditable='true']").forEach(configure);
          };

          configureTree(document);
          new MutationObserver((records) => {
            records.forEach((record) => record.addedNodes.forEach(configureTree));
          }).observe(document, { childList: true, subtree: true });
        })();
        """
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate, UIDocumentInteractionControllerDelegate, UIScrollViewDelegate {
        let scriptHandler: MapBridgeScriptHandler
        weak var webView: WKWebView?
        private weak var environment: AppEnvironment?
        private var documentInteractionController: UIDocumentInteractionController?
        private var activePicker: (controller: UIDocumentPickerViewController, purpose: DocumentPickerPurpose, presented: Bool)?
        private var flightPlanRequest: (id: UUID, reply: MapBridgeScriptHandler.FileReply?)?
        private var activeExport: TextExport?
        private weak var fr24VerificationController: FR24VerificationViewController?
        private var shortcutObserver: NSObjectProtocol?
        private var logObserver: NSObjectProtocol?
        private var logPicker: CheckedContinuation<URL?, Error>?
        private var activationObserver: NSObjectProtocol?
        private var terminationObserver: NSObjectProtocol?
        private var needsRecovery = false
        private weak var activeDialog: UIAlertController?
        private var cancelDialog: (() -> Void)?
        private var hasFinishedInitialLoad = false
        private var recoveryNavigation: WKNavigation?
        private var pendingShortcutRoute: (departure: String, arrival: String)?
        var locksOuterScroll = false
        private var isResettingOuterZoom = false
        private var macFormControlIsActive = false

        private enum DocumentPickerPurpose {
            case database
            case offlineMap
            case fr24GPX
            case flightPlan
            case flightLog
        }

        init(environment: AppEnvironment) {
            self.environment = environment
            self.scriptHandler = MapBridgeScriptHandler(environment: environment)
            super.init()
            self.scriptHandler.selectDatabaseHandler = { [weak self] in
                self?.presentDatabasePicker()
            }
            self.scriptHandler.importOfflineMapHandler = { [weak self] in
                self?.presentOfflineMapPicker()
            }
            self.scriptHandler.importFR24GPXHandler = { [weak self] in
                self?.presentFR24GPXPicker()
            }
            self.scriptHandler.setAppIconHandler = { [weak self] choice in
                self?.setAppIconChoice(choice)
            }
            self.scriptHandler.openFR24VerificationHandler = { [weak self] in
                self?.presentFR24VerificationBrowser()
            }
            self.scriptHandler.syncFR24SessionHandler = { [weak self] in
                self?.syncFR24SessionFromBrowser { _ in }
            }
            self.scriptHandler.openFR24CacheDirectoryHandler = { [weak self] in
                self?.openFR24CacheDirectory()
            }
            self.scriptHandler.shareFileHandler = { [weak self] path, title in
                self?.shareFile(path: path, title: title)
            }
            self.scriptHandler.exportTextFileHandler = { [weak self] filename, content, mimeType, requestID, reply in
                guard let self else {
                    reply?(["status": "failed", "code": "unavailable"])
                    return
                }
                self.exportTextFile(
                    filename: filename, content: content, mimeType: mimeType, requestID: requestID, reply: reply
                )
            }
            self.scriptHandler.pickFlightPlanFileHandler = { [weak self] reply in
                guard let self else {
                    reply?(["status": "failed", "code": "unavailable"])
                    return
                }
                self.presentFlightPlanPicker(reply: reply)
            }
            self.scriptHandler.pickLogFile = { [weak self] in
                guard let self, self.logPicker == nil else { throw FlightLogError("busy") }
                return try await withCheckedThrowingContinuation { continuation in
                    self.logPicker = continuation
                    let types: [UTType] = [
                        UTType(filenameExtension: "gpx"),
                        UTType(filenameExtension: "kml"),
                        UTType(filenameExtension: "csv"),
                        UTType(filenameExtension: "simnavlog"),
                        .xml, .commaSeparatedText, .plainText, .data
                    ].compactMap { $0 }
                    self.presentDocumentPicker(contentTypes: types, purpose: .flightLog)
                }
            }
            self.scriptHandler.shareLogFile = { [weak self] file in
                guard let self, self.presentActivityController(for: file, title: file.lastPathComponent, temporary: true)
                else { throw FlightLogError("unavailable") }
            }
            activationObserver = NotificationCenter.default.addObserver(
                forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
            ) { [weak self] _ in
                MainActor.assumeIsolated { self?.recoverIfActive() }
            }
            terminationObserver = NotificationCenter.default.addObserver(
                forName: UIApplication.willTerminateNotification, object: nil, queue: .main
            ) { [weak self] _ in
                MainActor.assumeIsolated { self?.detach() }
            }
            logObserver = NotificationCenter.default.addObserver(forName: .flightLogOpened, object: nil, queue: .main) { [weak self] _ in
                self?.webView?.evaluateJavaScript("window.dispatchEvent(new Event('flight-log-open'))")
            }
            self.scriptHandler.focusFormControlHandler = { [weak self] in
                self?.focusFormControl()
            }
            self.scriptHandler.blurFormControlHandler = { [weak self] in
                self?.blurFormControl()
            }
            self.shortcutObserver = NotificationCenter.default.addObserver(
                forName: SimNavShortcutRouteNotification,
                object: nil,
                queue: .main
            ) { [weak self] notification in
                guard let self else { return }
                let departure = navString(notification.userInfo?["departure"]).trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
                let arrival = navString(notification.userInfo?["arrival"]).trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
                guard !departure.isEmpty || !arrival.isEmpty else { return }
                self.handleIncomingShortcutRoute(departure: departure, arrival: arrival)
            }
        }

        deinit {
            if let activationObserver { NotificationCenter.default.removeObserver(activationObserver) }
            if let terminationObserver { NotificationCenter.default.removeObserver(terminationObserver) }
            if let logObserver { NotificationCenter.default.removeObserver(logObserver) }
            cancelDialog?()
            logPicker?.resume(returning: nil)
            // Dismantling normally finishes these first. A coordinator can
            // also be released without its SwiftUI dismantle callback.
            if let flightPlanRequest {
                let picker = activePicker?.purpose == .flightPlan ? activePicker?.controller : nil
                Task { @MainActor in
                    picker?.dismiss(animated: false)
                    flightPlanRequest.reply?(["cancelled": true])
                }
            }
            if let activeExport {
                Task { @MainActor in
                    activeExport.finish(.cancelled)
                    activeExport.controller?.dismiss(animated: false)
                }
            }
            if let shortcutObserver {
                NotificationCenter.default.removeObserver(shortcutObserver)
            }
        }

        func detach() {
            cancelPresentations()
            webView = nil
            needsRecovery = false
            recoveryNavigation = nil
        }

        private func cancelPresentations() {
            let alert = activeDialog
            cancelDialog?()
            alert?.dismiss(animated: false)
            let picker = activePicker?.controller
            activePicker = nil
            picker?.dismiss(animated: false)
            completeLogPicker(.success(nil))
            let pendingPlan = flightPlanRequest
            flightPlanRequest = nil
            pendingPlan?.reply?(["cancelled": true])
            if let export = activeExport {
                finishExport(export.id, status: .cancelled)
                export.controller?.dismiss(animated: false)
            }
        }

        private func completeLogPicker(_ result: Result<URL?, Error>) {
            let continuation = logPicker
            logPicker = nil
            continuation?.resume(with: result)
        }

        private func availablePresenter() -> UIViewController? {
            guard activeExport?.controller == nil, let window = webView?.window, let top = topViewController(),
                  top.viewIfLoaded?.window === window, !top.isBeingDismissed, !top.isBeingPresented,
                  top.presentedViewController == nil, top.transitionCoordinator == nil,
                  !(top is UIAlertController), !(top is UIDocumentPickerViewController),
                  !(top is UIActivityViewController), !window.isHidden,
                  window.windowScene?.activationState == .foregroundActive else { return nil }
            return top
        }

        func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
            let presented = presentationController.presentedViewController
            if presented === activeDialog { cancelDialog?() }
            if let export = activeExport, presented === export.controller {
                let id = export.id
                DispatchQueue.main.async { [weak self] in self?.finishExport(id, status: .cancelled) }
            }
            if let picker = presented as? UIDocumentPickerViewController {
                // Give the picker delegate's selection/cancellation priority
                // over the adaptive sheet's fallback dismissal notification.
                DispatchQueue.main.async { [weak self] in self?.documentPickerWasCancelled(picker) }
            }
        }

        private func takePicker(_ controller: UIDocumentPickerViewController) -> DocumentPickerPurpose? {
            guard let current = activePicker, current.controller === controller else { return nil }
            activePicker = nil
            return current.purpose
        }

        private func presentDocumentPicker(contentTypes: [UTType], purpose: DocumentPickerPurpose) {
            if activePicker?.purpose == purpose { return }
            guard activePicker == nil, let presenter = availablePresenter() else {
                notifyDocumentPickerUnavailable(purpose: purpose)
                return
            }
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: contentTypes, asCopy: true)
            picker.delegate = self
            picker.allowsMultipleSelection = false
            activePicker = (picker, purpose, false)
            // Files can attach asynchronously. A nil presentingViewController
            // immediately after present() does not mean UIKit refused it.
            presenter.present(picker, animated: true) { [weak self, weak picker] in
                guard let self, let picker, self.activePicker?.controller === picker else { return }
                self.activePicker?.presented = true
                picker.presentationController?.delegate = self
            }
            picker.presentationController?.delegate = self

            // Only catch a silently refused presentation. Never time out a
            // visible picker, a provider download, or a newer request.
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self, weak picker, weak presenter] in
                guard let self, let picker, self.activePicker?.controller === picker,
                      self.activePicker?.presented == false, !picker.isBeingPresented,
                      picker.presentingViewController == nil, presenter?.presentedViewController !== picker,
                      picker.viewIfLoaded?.window == nil, let pending = self.takePicker(picker) else { return }
                self.notifyDocumentPickerUnavailable(purpose: pending)
            }
        }

        private func notifyDocumentPickerUnavailable(purpose: DocumentPickerPurpose) {
            switch purpose {
            case .flightLog:
                completeLogPicker(.failure(FlightLogError("unavailable")))
            case .database:
                notifyDatabaseSelection([
                    "local_status": "picker_unavailable",
                    "error": true,
                    "message": nativeText("当前无法打开数据库文件选择器。", "The database picker is unavailable.")
                ])
            case .offlineMap:
                notifyOfflineMapImported([
                    "error": true,
                    "message": nativeText("当前无法打开离线地图文件选择器。", "The offline map picker is unavailable.")
                ])
            case .fr24GPX:
                notifyFR24GPXImported([
                    "error": true,
                    "message": nativeText("当前无法打开 GPX 文件选择器。", "The GPX picker is unavailable.")
                ])
            case .flightPlan:
                completeFlightPlanPick([
                    "code": "picker_unavailable",
                    "error": nativeText("当前无法打开航路文件选择器。", "The flight plan picker is unavailable.")
                ])
            }
        }

        private func notifyDocumentPickerCancelled(purpose: DocumentPickerPurpose) {
            switch purpose {
            case .flightLog:
                completeLogPicker(.success(nil))
            case .database:
                notifyDatabaseSelection([
                    "local_status": "cancelled",
                    "message": nativeText("已取消选择数据库文件", "Database selection cancelled.")
                ])
            case .offlineMap:
                notifyOfflineMapImported([
                    "local_status": "cancelled",
                    "message": nativeText("已取消选择离线地图文件。", "Offline map selection cancelled.")
                ])
            case .fr24GPX:
                notifyFR24GPXImported([
                    "error": true,
                    "message": nativeText("已取消选择 GPX 文件。", "GPX selection cancelled.")
                ])
            case .flightPlan:
                completeFlightPlanPick(["cancelled": true])
            }
        }

        private func presentDatabasePicker() {
            // Some Files providers advertise .s3db as generic data. The
            // store still validates the extension, SQLite file and schema.
            let types = ["s3db", "sqlite", "sqlite3", "db"].compactMap { UTType(filenameExtension: $0) }
            presentDocumentPicker(contentTypes: types + [.data], purpose: .database)
        }

        private func presentFR24GPXPicker() {
            let types = [
                UTType(filenameExtension: "gpx") ?? .xml,
                .xml,
                .data
            ]
            presentDocumentPicker(contentTypes: types, purpose: .fr24GPX)
        }

        private func presentOfflineMapPicker() {
            let types = [
                UTType(filenameExtension: "pmtiles") ?? .data,
                UTType(filenameExtension: "mbtiles") ?? .data,
                UTType(filenameExtension: "sqlite") ?? .data,
                UTType(filenameExtension: "sqlite3") ?? .data
            ]
            presentDocumentPicker(contentTypes: types, purpose: .offlineMap)
        }

        private func presentFlightPlanPicker(reply: MapBridgeScriptHandler.FileReply?) {
            guard flightPlanRequest == nil else {
                reply?([
                    "code": "busy",
                    "error": nativeText("正在选取或读取航路文件。", "A flight plan is already being selected or read.")
                ])
                return
            }
            flightPlanRequest = (UUID(), reply)
            let types: [UTType] = [
                UTType(filenameExtension: "pln"),
                UTType(filenameExtension: "fms"),
                UTType(filenameExtension: "rte"),
                UTType(filenameExtension: "gpx"),
                UTType(filenameExtension: "geojson"),
                UTType(filenameExtension: "simnav"),
                .json,
                .xml,
                .plainText,
                .data
            ].compactMap { $0 }
            presentDocumentPicker(contentTypes: types, purpose: .flightPlan)
        }

        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            guard let purpose = takePicker(controller) else { return }
            guard let url = urls.first else {
                notifyDocumentPickerCancelled(purpose: purpose)
                return
            }
            if purpose == .flightLog {
                completeLogPicker(.success(url))
                return
            }
            let canAccess = url.startAccessingSecurityScopedResource()
            if purpose == .offlineMap {
                importOfflineMap(from: url, canAccessSecurityScopedResource: canAccess)
                return
            }
            let planner = environment?.plannerService
            let planID = flightPlanRequest?.id
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                defer {
                    if canAccess { url.stopAccessingSecurityScopedResource() }
                    FlightLogController.removeInboxCopy(url)
                }
                switch purpose {
                case .database:
                    guard let planner else {
                        DispatchQueue.main.async {
                            self?.notifyDatabaseSelection(["local_status": "import_failed", "error": true])
                        }
                        return
                    }
                    let payload: [String: Any]
                    do {
                        payload = try planner.importDatabasePayload(from: url) { [weak self] phase in
                            DispatchQueue.main.async {
                                self?.notifyJavaScript(
                                    functionName: "window.navplannerDatabaseProgress",
                                    payload: ["phase": phase.rawValue]
                                )
                            }
                        }
                    }
                    catch {
                        var failed = planner.headerPayload()
                        failed["local_status"] = "import_failed"
                        failed["message"] = nativeText("导入数据库失败：\(error.localizedDescription)", "Database import failed: \(error.localizedDescription)")
                        payload = failed
                    }
                    DispatchQueue.main.async {
                        self?.notifyDatabaseSelection(payload)
                    }
                case .offlineMap, .flightLog: break
                case .fr24GPX:
                    let payload = Self.readFR24GPX(from: url)
                    DispatchQueue.main.async { self?.notifyFR24GPXImported(payload) }
                case .flightPlan:
                    let result = Self.readFlightPlanText(from: url)
                    DispatchQueue.main.async {
                        guard let self, let planID, self.flightPlanRequest?.id == planID else { return }
                        self.completeFlightPlanPick(result)
                    }
                }
            }
        }

        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
            guard let purpose = takePicker(controller) else { return }
            notifyDocumentPickerCancelled(purpose: purpose)
        }

        // UIKit action, interactive dismissal, teardown, and failed presentation
        // all resolve the same WebKit continuation, exactly once.
        private func presentDialog<Value>(
            _ alert: UIAlertController, cancel: Value, completion: @escaping (Value) -> Void,
            configure: (@escaping (Value) -> Void) -> Void
        ) {
            guard cancelDialog == nil, let presenter = availablePresenter() else {
                completion(cancel)
                return
            }
            var handler: ((Value) -> Void)? = completion
            let finish: (Value) -> Void = { [weak self] value in
                guard let callback = handler else { return }
                handler = nil
                self?.cancelDialog = nil
                self?.activeDialog = nil
                callback(value)
            }
            activeDialog = alert
            cancelDialog = { finish(cancel) }
            configure(finish)
            presenter.present(alert, animated: true)
            guard alert.presentingViewController != nil else { finish(cancel); return }
            alert.presentationController?.delegate = self
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptAlertPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping () -> Void
        ) {
            let alert = UIAlertController(title: "SimNav Studio", message: message, preferredStyle: .alert)
            presentDialog(alert, cancel: (), completion: { _ in completionHandler() }) { finish in
                alert.addAction(UIAlertAction(title: nativeText("确定", "OK"), style: .default) { _ in finish(()) })
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            recoveryNavigation = nil
            configureMacTextInput(in: webView)
            hasFinishedInitialLoad = true
            flushPendingShortcutRouteIfNeeded()
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            macFormControlIsActive = false
            hasFinishedInitialLoad = false
            cancelPresentations()
            recoveryNavigation = nil
            needsRecovery = true
            recoverIfActive()
        }

        private func recoverIfActive() {
            guard needsRecovery, let webView, UIApplication.shared.applicationState == .active else { return }
            needsRecovery = false
            NSLog("NavPlanner WebContent terminated; restoring the active in-memory workspace")
            recoveryNavigation = webView.reload() ?? MapWebView.loadMap(in: webView)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            if navigation === recoveryNavigation { recoveryNavigation = nil }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            if navigation === recoveryNavigation { recoveryNavigation = nil }
        }

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
        ) {
            guard navigationAction.navigationType == .linkActivated,
                  navigationAction.sourceFrame.isMainFrame,
                  let url = navigationAction.request.url,
                  Self.isExternalReference(url)
            else {
                decisionHandler(.allow)
                return
            }

            decisionHandler(.cancel)
            UIApplication.shared.open(url)
        }

        // The workspace has no second WKWebView for target="_blank" credits.
        // Hand only the bundled project and attribution links to the browser.
        private static func isExternalReference(_ url: URL) -> Bool {
            guard url.scheme?.lowercased() == "https", let host = url.host?.lowercased(),
                  url.port == nil, url.user == nil, url.password == nil,
                  url.query == nil, url.fragment == nil else { return false }
            switch (host, url.path) {
            case ("github.com", "/MDX-Tom/simnav-studio"),
                 ("github.com", "/tilezen/joerd/blob/master/docs/attribution.md"),
                 ("openfreemap.org", "/"),
                 ("openmaptiles.org", "/"),
                 ("www.openstreetmap.org", "/copyright"):
                return true
            default:
                return false
            }
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptConfirmPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping (Bool) -> Void
        ) {
            let alert = UIAlertController(title: "SimNav Studio", message: message, preferredStyle: .alert)
            presentDialog(alert, cancel: false, completion: completionHandler) { finish in
                alert.addAction(UIAlertAction(title: nativeText("取消", "Cancel"), style: .cancel) { _ in finish(false) })
                alert.addAction(UIAlertAction(title: nativeText("确定", "OK"), style: .default) { _ in finish(true) })
            }
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptTextInputPanelWithPrompt prompt: String,
            defaultText: String?,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping (String?) -> Void
        ) {
            let alert = UIAlertController(title: nativeText("输入轨迹点", "Enter track points"), message: prompt, preferredStyle: .alert)
            alert.addTextField { textField in
                textField.text = defaultText
                textField.placeholder = nativeText("JSON 或 CSV", "JSON or CSV")
                textField.autocapitalizationType = .none
                textField.autocorrectionType = .no
            }
            presentDialog(alert, cancel: nil, completion: completionHandler) { finish in
                alert.addAction(UIAlertAction(title: nativeText("取消", "Cancel"), style: .cancel) { _ in finish(nil) })
                alert.addAction(UIAlertAction(title: nativeText("确定", "OK"), style: .default) { [weak alert] _ in
                    finish(alert?.textFields?.first?.text)
                })
            }
        }

        private func notifyDatabaseSelection(_ payload: [String: Any]) {
            notifyJavaScript(functionName: "window.navplannerNativeDatabaseSelected", payload: payload)
        }

        private func importOfflineMap(from url: URL, canAccessSecurityScopedResource: Bool) {
            guard let mapStore = environment?.mapStore else {
                if canAccessSecurityScopedResource {
                    url.stopAccessingSecurityScopedResource()
                }
                notifyOfflineMapImported([
                    "error": true,
                    "message": nativeText("离线地图服务不可用。", "Offline maps are unavailable.")
                ])
                return
            }
            DispatchQueue.global(qos: .utility).async { [weak self] in
                defer {
                    if canAccessSecurityScopedResource {
                        url.stopAccessingSecurityScopedResource()
                    }
                    FlightLogController.removeInboxCopy(url)
                }
                let payload: [String: Any]
                do {
                    payload = try mapStore.importResource(from: url)
                } catch {
                    payload = [
                        "error": true,
                        "message": nativeText("无法导入离线地图：\(error.localizedDescription)", "Offline map import failed: \(error.localizedDescription)")
                    ]
                }
                DispatchQueue.main.async {
                    self?.notifyOfflineMapImported(payload)
                }
            }
        }

        private func notifyOfflineMapImported(_ payload: [String: Any]) {
            notifyJavaScript(functionName: "window.navplannerNativeOfflineMapImported", payload: payload)
        }

        nonisolated private static func readFR24GPX(from url: URL) -> [String: Any] {
            do {
                let data = try Data(contentsOf: url)
                let tracks = try GPXTrackPointParser.parse(data: data)
                guard let first = tracks.first else {
                    return [
                        "error": true,
                        "filename": url.lastPathComponent,
                        "message": nativeText("GPX 文件中的轨迹点不足，无法绘制。", "The GPX track has too few points to draw.")
                    ]
                }
                var payload: [String: Any] = [
                    "filename": url.lastPathComponent,
                    "track_points": first.points,
                    "track_point_count": first.points.count,
                    "message": nativeText("已导入 GPX 轨迹。", "GPX track imported.")
                ]
                // Keep the existing single-track wire format without serializing
                // every sample twice. A choice includes the default track, too.
                if tracks.count > 1 {
                    payload["tracks"] = tracks.map { ["name": $0.name, "track_points": $0.points] as [String: Any] }
                }
                return payload
            } catch {
                return [
                    "error": true,
                    "filename": url.lastPathComponent,
                    "message": nativeText("无法读取 GPX 文件：\(error.localizedDescription)", "Cannot read GPX: \(error.localizedDescription)")
                ]
            }
        }

        private func notifyFR24GPXImported(_ payload: [String: Any]) {
            notifyJavaScript(functionName: "window.navplannerNativeFR24GPXImported", payload: payload)
        }

        nonisolated private static func readFlightPlanText(from url: URL) -> [String: Any] {
            let maxBytes = 16 * 1_024 * 1_024
            func readFailure() -> [String: Any] {
                ["code": "read_failed", "error": nativeText("无法读取航路文件。", "Could not read the flight plan file.")]
            }
            guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
                  values.isRegularFile == true, let size = values.fileSize else { return readFailure() }
            guard size <= maxBytes else {
                return [
                    "code": "file_too_large",
                    "error": nativeText("航路文件不能超过 16 MiB。", "The flight plan file exceeds 16 MiB.")
                ]
            }
            guard let handle = try? FileHandle(forReadingFrom: url) else { return readFailure() }
            defer { try? handle.close() }
            guard let data = try? handle.read(upToCount: size + 1), data.count == size,
                  let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1)
            else { return readFailure() }
            return ["filename": url.lastPathComponent, "text": text]
        }

        private func completeFlightPlanPick(_ result: [String: Any]) {
            guard let request = flightPlanRequest else { return }
            flightPlanRequest = nil
            if let reply = request.reply {
                reply(result)
                return
            }
            if result["error"] != nil {
                notifyJavaScript(functionName: "window.__simnavImportedFlightPlanFile", payload: result)
                return
            }
            let filenameLiteral = Self.encodeJSONLiteral(result["filename"] as? String)
            let textLiteral = Self.encodeJSONLiteral(result["text"] as? String)
            webView?.evaluateJavaScript("window.__simnavImportedFlightPlanFile?.(\(filenameLiteral), \(textLiteral));")
        }

        private func handleIncomingShortcutRoute(departure: String, arrival: String) {
            if hasFinishedInitialLoad {
                Task { @MainActor in
                    _ = SimNavShortcutRouteStore.shared.consumePendingRoute()
                }
                dispatchShortcutRoute(departure: departure, arrival: arrival)
            } else {
                pendingShortcutRoute = (departure, arrival)
            }
        }

        private func flushPendingShortcutRouteIfNeeded() {
            if let pending = pendingShortcutRoute {
                pendingShortcutRoute = nil
                Task { @MainActor in
                    _ = SimNavShortcutRouteStore.shared.consumePendingRoute()
                }
                dispatchShortcutRoute(departure: pending.departure, arrival: pending.arrival)
                return
            }
            Task { @MainActor [weak self] in
                guard let self,
                      let pending = SimNavShortcutRouteStore.shared.consumePendingRoute() else {
                    return
                }
                self.dispatchShortcutRoute(departure: pending.departure, arrival: pending.arrival)
            }
        }

        private func dispatchShortcutRoute(departure: String, arrival: String) {
            let depLiteral = Self.encodeJSONLiteral(departure)
            let arrLiteral = Self.encodeJSONLiteral(arrival)
            let script = """
            (() => {
              const dep = \(depLiteral);
              const arr = \(arrLiteral);
              const invoke = (tries) => {
                if (typeof window.__simnavHandleShortcutRoute === "function") {
                  window.__simnavHandleShortcutRoute(dep, arr);
                } else if (tries > 0) {
                  window.setTimeout(() => invoke(tries - 1), 150);
                }
              };
              invoke(30);
            })();
            """
            webView?.evaluateJavaScript(script)
        }

        private static func encodeJSONLiteral(_ value: String?) -> String {
            guard let value else { return "null" }
            guard let data = try? JSONEncoder().encode(value),
                  let literal = String(data: data, encoding: .utf8) else {
                return "null"
            }
            return literal
        }

        private func setAppIconChoice(_ choice: String) {
            environment?.setAppIconChoice(choice) { [weak self] payload in
                self?.notifyJavaScript(functionName: "window.navplannerNativeAppIconChanged", payload: payload)
            }
        }

        private func presentFR24VerificationBrowser() {
            if let controller = fr24VerificationController,
               (controller.viewIfLoaded?.window != nil
                || controller.navigationController?.presentingViewController != nil
                || controller.presentingViewController != nil) {
                controller.navigationController?.popToViewController(controller, animated: false)
                NSLog("NavPlanner FR24 verification controller reused")
                return
            }
            let controller = FR24VerificationViewController { [weak self] browserCookie, browserFRPl, browserDiagnostics, completion in
                self?.syncFR24SessionFromBrowser(
                    browserCookie: browserCookie,
                    browserFRPl: browserFRPl,
                    browserDiagnostics: browserDiagnostics,
                    completion: completion
                )
            }
            fr24VerificationController = controller
            let navigation = UINavigationController(rootViewController: controller)
            if UIDevice.current.userInterfaceIdiom == .pad {
                navigation.modalPresentationStyle = .formSheet
            } else {
                navigation.modalPresentationStyle = .fullScreen
            }
            guard let presenter = availablePresenter() else { return }
            NSLog("NavPlanner FR24 verification controller created")
            presenter.present(navigation, animated: true) {
#if DEBUG
                controller.scheduleSimulatorAutoSyncIfConfigured()
                controller.scheduleSimulatorAutoDismissIfConfigured()
#endif
            }
        }

        private func openFR24CacheDirectory() {
            let cacheRoot = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
                ?? FileManager.default.temporaryDirectory
            let directory = cacheRoot
                .appendingPathComponent("NavPlanner", isDirectory: true)
                .appendingPathComponent("FR24", isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            } catch {
                notifyFR24CacheDirectoryOpened([
                    "error": true,
                    "path": directory.path,
                    "message": nativeText("无法创建 FR24 缓存目录：\(error.localizedDescription)", "Cannot create FR24 cache folder: \(error.localizedDescription)")
                ])
                return
            }

            UIApplication.shared.open(directory, options: [:]) { [weak self] opened in
                guard let self else { return }
                if opened {
                    self.notifyFR24CacheDirectoryOpened([
                        "path": directory.path,
                        "message": nativeText("已打开 FR24 缓存目录。", "Opened the FR24 cache folder.")
                    ])
                    return
                }
                if self.presentFR24CacheDirectoryOptions(directory) {
                    self.notifyFR24CacheDirectoryOpened([
                        "path": directory.path,
                        "message": nativeText("已显示 FR24 缓存目录操作面板。", "Showing FR24 cache folder options.")
                    ])
                } else {
                    self.notifyFR24CacheDirectoryOpened([
                        "error": true,
                        "path": directory.path,
                        "message": nativeText("无法直接打开 FR24 缓存目录。", "Cannot open the FR24 cache folder directly.")
                    ])
                }
            }
        }

        private func presentFR24CacheDirectoryOptions(_ directory: URL) -> Bool {
            guard let top = topViewController(), let view = top.view else {
                return false
            }
            let controller = UIDocumentInteractionController(url: directory)
            controller.delegate = self
            documentInteractionController = controller
            return controller.presentOptionsMenu(from: view.bounds, in: view, animated: true)
        }

        func documentInteractionControllerDidDismissOptionsMenu(_ controller: UIDocumentInteractionController) {
            if documentInteractionController === controller {
                documentInteractionController = nil
            }
        }

        private func notifyFR24CacheDirectoryOpened(_ payload: [String: Any]) {
            notifyJavaScript(functionName: "window.navplannerNativeFR24CacheDirectoryOpened", payload: payload)
        }

        private func focusFormControl() {
            guard let webView else { return }
            if ProcessInfo.processInfo.navPlannerIsRunningOnMac {
                configureMacTextInput(in: webView)
                // WKContentView can remain first responder even when no HTML form
                // control is editing, so walking UIKit's responder tree gives a false
                // positive. Track the HTML focus lifecycle instead: promote WebKit once
                // when editing begins, not again while focus moves between controls.
                if macFormControlIsActive {
                    return
                }
                macFormControlIsActive = true
            }
            if !webView.isFirstResponder {
                webView.becomeFirstResponder()
            }
            if ProcessInfo.processInfo.navPlannerIsRunningOnMac {
                DispatchQueue.main.async { [weak self, weak webView] in
                    guard let self, let webView else { return }
                    self.configureMacTextInput(in: webView)
                }
            }
        }

        private func configureMacTextInput(in webView: WKWebView) {
            guard ProcessInfo.processInfo.navPlannerIsRunningOnMac else { return }
            webView.inputAssistantItem.leadingBarButtonGroups = []
            webView.inputAssistantItem.trailingBarButtonGroups = []
        }

        private func blurFormControl() {
            guard let webView else { return }
            if ProcessInfo.processInfo.navPlannerIsRunningOnMac {
                macFormControlIsActive = false
            }
            webView.endEditing(true)
        }

        private func isAllowedShareFile(_ url: URL) -> Bool {
            let fm = FileManager.default
            let resolvedURL = url.resolvingSymlinksInPath().standardizedFileURL
            guard let values = try? resolvedURL.resourceValues(forKeys: [.isRegularFileKey, .isDirectoryKey]),
                  values.isRegularFile == true,
                  values.isDirectory != true else {
                return false
            }
            let cacheRoot = fm.urls(for: .cachesDirectory, in: .userDomainMask).first
                ?? fm.temporaryDirectory
            let allowedDirectories = [
                cacheRoot
                    .appendingPathComponent("NavPlanner", isDirectory: true)
                    .appendingPathComponent("FR24", isDirectory: true)
                    .resolvingSymlinksInPath()
                    .standardizedFileURL,
                cacheRoot
                    .appendingPathComponent("NavPlanner", isDirectory: true)
                    .appendingPathComponent("Exports", isDirectory: true)
                    .resolvingSymlinksInPath()
                    .standardizedFileURL,
                fm.temporaryDirectory
                    .appendingPathComponent("NavPlannerFR24Share", isDirectory: true)
                    .resolvingSymlinksInPath()
                    .standardizedFileURL
            ]
            let resolvedPath = resolvedURL.path
            return allowedDirectories.contains { directory in
                let prefix = directory.path.hasSuffix("/") ? directory.path : directory.path + "/"
                return resolvedPath.hasPrefix(prefix)
            }
        }

        private func shareFile(path: String, title: String) {
            guard !path.isEmpty else { return }
            let url = URL(fileURLWithPath: path).resolvingSymlinksInPath().standardizedFileURL
            guard isAllowedShareFile(url) else { return }
            presentActivityController(for: url, title: title)
        }

        private struct TextExport {
            enum Status: String {
                case completed, cancelled, failed
            }

            let id = UUID()
            let filename: String
            let requestID: String?
            let reply: MapBridgeScriptHandler.FileReply?
            var file: URL?
            var controller: UIActivityViewController?
            var presented = false

            @MainActor func finish(_ status: Status, code: String? = nil) {
                controller?.completionWithItemsHandler = nil
                if let file {
                    if status == .completed {
                        // As with log exports, a provider can still be reading after completion.
                        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 3600) {
                            FlightLogExports.remove(file)
                        }
                    } else {
                        FlightLogExports.remove(file)
                    }
                }
                var result: [String: Any] = [
                    "status": status.rawValue, "filename": filename, "generated": file != nil,
                    "shareRequested": controller != nil, "presented": presented
                ]
                result["code"] = code
                reply?(result)
            }
        }

        private func exportTextFile(
            filename: String, content: String, mimeType: String,
            requestID: String?, reply: MapBridgeScriptHandler.FileReply?
        ) {
            guard activeExport == nil, activePicker == nil else {
                reply?(["status": "failed", "code": "busy"])
                return
            }
            guard content.utf8.count <= 32 * 1_024 * 1_024 else {
                reply?(["status": "failed", "code": "file_too_large"])
                return
            }
            let safeName = Self.sanitizedExportFilename(filename, mimeType: mimeType)
            let export = TextExport(filename: safeName, requestID: requestID, reply: reply)
            activeExport = export
            let id = export.id
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                // Each request owns a separate directory, even for identical filenames.
                let staged = try? FlightLogExports.stage(name: safeName) {
                    try Data(content.utf8).write(to: $0, options: .atomic)
                }
                DispatchQueue.main.async {
                    guard let self, self.activeExport?.id == id else {
                        if let file = staged?.file { FlightLogExports.remove(file) }
                        return
                    }
                    guard let file = staged?.file else {
                        self.finishExport(id, status: .failed, code: "write_failed")
                        return
                    }
                    self.activeExport?.file = file
                    self.reportExportProgress("generated")
                    self.presentTextExport(file, id: id)
                }
            }
        }

        private func reportExportProgress(_ status: String) {
            guard let export = activeExport, let requestID = export.requestID else { return }
            notifyJavaScript(functionName: "window.__simnavExportProgress", payload: [
                "requestID": requestID, "filename": export.filename, "status": status
            ])
        }

        private func finishExport(_ id: UUID, status: TextExport.Status, code: String? = nil) {
            guard let export = activeExport, export.id == id else { return }
            activeExport = nil
            export.finish(status, code: code)
        }

        private func presentTextExport(_ file: URL, id: UUID) {
            guard activePicker == nil, let top = availablePresenter(), let sourceView = top.viewIfLoaded else {
                finishExport(id, status: .failed, code: "share_unavailable")
                return
            }
            let controller = activityController(for: file, title: file.lastPathComponent, sourceView: sourceView)
            activeExport?.controller = controller
            controller.completionWithItemsHandler = { @Sendable [weak self] _, completed, _, error in
                let finish: @MainActor @Sendable () -> Void = { [weak self] in
                    if error is CancellationError || (error as? CocoaError)?.code == .userCancelled {
                        self?.finishExport(id, status: .cancelled)
                    } else if error != nil {
                        self?.finishExport(id, status: .failed, code: "share_failed")
                    } else {
                        self?.finishExport(id, status: completed ? .completed : .cancelled)
                    }
                }
                // Prefer the activity result over a queued interactive dismissal.
                if Thread.isMainThread {
                    MainActor.assumeIsolated { finish() }
                } else {
                    DispatchQueue.main.async(execute: finish)
                }
            }
            reportExportProgress("share_requested")
            top.present(controller, animated: true) { [weak self, weak controller] in
                guard let self, self.activeExport?.id == id else { return }
                self.activeExport?.presented = true
                controller?.presentationController?.delegate = self
                self.reportExportProgress("presented")
            }
            controller.presentationController?.delegate = self

            // A delayed sheet is not a failed share. Time out only a silent
            // refusal, never a user decision or an ongoing provider operation.
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self, weak top, weak controller] in
                guard let self, let controller, self.activeExport?.id == id,
                      self.activeExport?.presented == false, !controller.isBeingPresented,
                      controller.presentingViewController == nil, top?.presentedViewController !== controller,
                      controller.viewIfLoaded?.window == nil else { return }
                self.finishExport(id, status: .failed, code: "share_unavailable")
            }
        }

        private static func sanitizedExportFilename(_ rawFilename: String, mimeType: String) -> String {
            let allowedExtensions = Set(["pln", "fms", "rte", "gpx", "geojson", "simnav", "json", "txt", "xml"])
            let strippedSlashes = rawFilename
                .replacingOccurrences(of: "\\", with: "/")
                .split(separator: "/")
                .last
                .map(String.init) ?? ""
            let cleanedChars = strippedSlashes.unicodeScalars.map { scalar -> Character in
                let value = scalar.value
                let isASCIIAlphaNum = (value >= 65 && value <= 90)
                    || (value >= 97 && value <= 122)
                    || (value >= 48 && value <= 57)
                if isASCIIAlphaNum || scalar == "." || scalar == "-" || scalar == "_" {
                    return Character(scalar)
                }
                return "_"
            }
            var candidate = String(cleanedChars)
            while candidate.contains("..") {
                candidate = candidate.replacingOccurrences(of: "..", with: ".")
            }
            candidate = candidate.trimmingCharacters(in: CharacterSet(charactersIn: "._-"))

            let rawExt = (candidate as NSString).pathExtension.lowercased()
            let stemRaw = rawExt.isEmpty ? candidate : (candidate as NSString).deletingPathExtension
            let cleanStem = stemRaw.trimmingCharacters(in: CharacterSet(charactersIn: "._-"))
            let finalStem = String((cleanStem.isEmpty ? "simnav-flight-plan" : cleanStem).prefix(100))

            let fallbackExt: String
            let loweredMime = mimeType.lowercased()
            if loweredMime.contains("geo+json") {
                fallbackExt = "geojson"
            } else if loweredMime.contains("gpx") {
                fallbackExt = "gpx"
            } else if loweredMime.contains("json") {
                fallbackExt = "json"
            } else if loweredMime.contains("xml") {
                fallbackExt = "xml"
            } else {
                fallbackExt = "txt"
            }
            let finalExt = allowedExtensions.contains(rawExt) ? rawExt : fallbackExt
            return "\(finalStem).\(finalExt)"
        }

        @discardableResult
        private func presentActivityController(for url: URL, title: String, temporary: Bool = false) -> Bool {
            guard let top = availablePresenter(), let sourceView = top.viewIfLoaded else {
                return false
            }
            let controller = activityController(for: url, title: title, sourceView: sourceView)
            if temporary {
                controller.completionWithItemsHandler = { _, _, _, _ in
                    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 3600) {
                        FlightLogExports.remove(url)
                    }
                }
            }
            top.present(controller, animated: true)
            return controller.presentingViewController != nil
        }

        private func activityController(for url: URL, title: String, sourceView: UIView) -> UIActivityViewController {
            let controller = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            if !title.isEmpty {
                controller.setValue(title, forKey: "subject")
            }
            if let popover = controller.popoverPresentationController {
                popover.sourceView = sourceView
                popover.sourceRect = CGRect(
                    x: sourceView.bounds.midX,
                    y: sourceView.bounds.midY,
                    width: 1,
                    height: 1
                )
                popover.permittedArrowDirections = []
            }
            return controller
        }

        private func syncFR24SessionFromBrowser(
            browserCookie: String = "",
            browserFRPl: String = "",
            browserDiagnostics: [String: Any] = [:],
            completion: @escaping ([String: Any]) -> Void
        ) {
            WKWebsiteDataStore.default().httpCookieStore.getAllCookies { [weak self] cookies in
                let fr24Cookies = cookies
                    .filter { cookie in
                        let domain = cookie.domain.lowercased()
                        return domain.contains("flightradar24.com")
                    }
                    .sorted { lhs, rhs in
                        if lhs.domain == rhs.domain {
                            return lhs.name < rhs.name
                        }
                        return lhs.domain < rhs.domain
                    }
                let cookieHeader = Self.mergedCookieHeader(
                    storeCookies: fr24Cookies,
                    browserCookie: browserCookie
                )
                let frPl = fr24Cookies.first { $0.name == "_frPl" }?.value
                    ?? FR24SessionStore.cookieValue(named: "_frPl", in: browserCookie)
                    ?? browserFRPl
                let browserCookieNames = Self.cookieNames(from: browserCookie)
                let storeCookieNames = fr24Cookies.map(\.name)
                let frPlSource: String
                if fr24Cookies.contains(where: { $0.name == "_frPl" }) {
                    frPlSource = "cookieStore"
                } else if FR24SessionStore.cookieValue(named: "_frPl", in: browserCookie) != nil {
                    frPlSource = "document.cookie"
                } else if !browserFRPl.isEmpty {
                    frPlSource = navString(browserDiagnostics["frpl_source"]).isEmpty
                        ? "pageStorage"
                        : navString(browserDiagnostics["frpl_source"])
                } else {
                    frPlSource = "missing"
                }
                var payload: [String: Any]
                if cookieHeader.isEmpty && frPl.isEmpty {
                    payload = FR24SessionStore.accessStatusPayload()
                    payload["error"] = true
                    payload["message"] = nativeText("内置浏览器还没有可同步的 FR24 会话。请先完成 FR24 / Cloudflare 验证。", "Complete verification in the FR24 browser first.")
                } else {
                    _ = FR24SessionStore.updateAccessPayload(
                        webCookie: cookieHeader,
                        frPl: frPl
                    )
                    FR24SessionStore.markBrowserSync()
                    payload = FR24SessionStore.accessStatusPayload()
                    payload["local_status"] = "synced_from_browser"
                    payload["cookie_count"] = fr24Cookies.count
                    payload["browser_cookie_count"] = browserCookieNames.count
                    payload["message"] = nativeText("已保存内置浏览器 FR24 会话，返回 App 后将立即验证。", "Session saved. Verification will resume in the app.")
                }
                payload["debug"] = [
                    "url": navString(browserDiagnostics["url"]),
                    "title": navString(browserDiagnostics["title"]),
                    "store_cookie_names": storeCookieNames,
                    "browser_cookie_names": browserCookieNames,
                    "local_storage_keys": browserDiagnostics["local_storage_keys"] as? [String] ?? [],
                    "session_storage_keys": browserDiagnostics["session_storage_keys"] as? [String] ?? [],
                    "frpl_source": frPlSource,
                    "frpl_configured_after_sync": !frPl.isEmpty
                ]
                NSLog(
                    "NavPlanner FR24 sync debug url=%@ storeCookies=%@ browserCookies=%@ localKeys=%@ sessionKeys=%@ frPlSource=%@ frPl=%@",
                    navString(browserDiagnostics["url"]),
                    storeCookieNames.joined(separator: ","),
                    browserCookieNames.joined(separator: ","),
                    (browserDiagnostics["local_storage_keys"] as? [String] ?? []).joined(separator: ","),
                    (browserDiagnostics["session_storage_keys"] as? [String] ?? []).joined(separator: ","),
                    frPlSource,
                    frPl.isEmpty ? "missing" : "configured"
                )
                DispatchQueue.main.async {
                    self?.notifyJavaScript(functionName: "window.navplannerNativeFR24SessionUpdated", payload: payload)
                    completion(payload)
                }
            }
        }

        private static func cookieNames(from cookieHeader: String) -> [String] {
            cookieHeader.split(separator: ";").compactMap { part in
                let item = part.trimmingCharacters(in: .whitespacesAndNewlines)
                guard let equals = item.firstIndex(of: "=") else { return nil }
                let name = item[..<equals].trimmingCharacters(in: .whitespacesAndNewlines)
                return name.isEmpty ? nil : String(name)
            }
        }

        private static func mergedCookieHeader(storeCookies: [HTTPCookie], browserCookie: String) -> String {
            var values: [String: String] = [:]
            var order: [String] = []
            func set(name: String, value: String) {
                let normalizedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
                let normalizedValue = value.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !normalizedName.isEmpty, !normalizedValue.isEmpty else { return }
                if values[normalizedName] == nil {
                    order.append(normalizedName)
                }
                values[normalizedName] = normalizedValue
            }
            for cookie in storeCookies {
                set(name: cookie.name, value: cookie.value)
            }
            for part in browserCookie.split(separator: ";") {
                let item = part.trimmingCharacters(in: .whitespacesAndNewlines)
                guard let equals = item.firstIndex(of: "=") else { continue }
                set(
                    name: String(item[..<equals]),
                    value: String(item[item.index(after: equals)...])
                )
            }
            return order.compactMap { name in
                values[name].map { "\(name)=\($0)" }
            }.joined(separator: "; ")
        }

        private func notifyJavaScript(functionName: String, payload: [String: Any]) {
            guard let data = try? JSONSerialization.data(withJSONObject: payload),
                  let json = String(data: data, encoding: .utf8) else {
                return
            }
            webView?.evaluateJavaScript("\(functionName)?.(\(json));")
        }

        func scrollViewDidScroll(_ scrollView: UIScrollView) {
            guard locksOuterScroll else { return }
            if scrollView.contentOffset != .zero {
                scrollView.setContentOffset(.zero, animated: false)
            }
            if scrollView.contentInset != .zero {
                scrollView.contentInset = .zero
            }
            scrollView.verticalScrollIndicatorInsets = .zero
            scrollView.horizontalScrollIndicatorInsets = .zero
        }

        func scrollViewDidZoom(_ scrollView: UIScrollView) {
            guard locksOuterScroll, !isResettingOuterZoom else { return }
            if scrollView.zoomScale != 1.0 {
                isResettingOuterZoom = true
                defer { isResettingOuterZoom = false }
                scrollView.setZoomScale(1.0, animated: false)
            }
            if scrollView.contentOffset != .zero {
                scrollView.setContentOffset(.zero, animated: false)
            }
        }

        func viewForZooming(in scrollView: UIScrollView) -> UIView? {
            nil
        }

        private func topViewController() -> UIViewController? {
            let root: UIViewController?
            if let webViewRoot = webView?.window?.rootViewController {
                root = webViewRoot
            } else {
                let scene = UIApplication.shared.connectedScenes
                    .compactMap { $0 as? UIWindowScene }
                    .first { $0.activationState == .foregroundActive }
                root = scene?.windows.first { $0.isKeyWindow }?.rootViewController
                    ?? scene?.windows.first?.rootViewController
            }
            var top = root
            while let presented = top?.presentedViewController {
                top = presented
            }
            return top
        }
    }
}

private final class GPXTrackPointParser: NSObject, XMLParserDelegate {
    struct Track {
        var name = ""
        var points: [[String: Any]] = []
    }

    private enum Node { case gpx, track, trackName, segment, point, other }
    private var path: [Node] = []
    private var gpxNamespace: String?
    private var tracks: [Track] = []
    private var track = Track()
    private var segment = -1
    private var startsSegment = true
    private var currentPoint: [String: Any]?
    private var textBuffer = ""
    private var parseError: Error?
    private static let isoFormatter = ISO8601DateFormatter()

    static func parse(data: Data) throws -> [Track] {
        let parserDelegate = GPXTrackPointParser()
        let parser = XMLParser(data: data)
        parser.shouldProcessNamespaces = true
        parser.delegate = parserDelegate
        guard parser.parse() else {
            throw parser.parserError ?? parserDelegate.parseError ?? NSError(
                domain: "NavPlanner.GPX",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "GPX parse failed."]
            )
        }
        if let parseError = parserDelegate.parseError {
            throw parseError
        }
        parserDelegate.finishTrack()
        return parserDelegate.tracks
    }

    private func finishTrack() {
        // Never borrow a point from another trk to satisfy the drawing minimum.
        if track.points.count >= 2 { tracks.append(track) }
        track = Track()
        segment = -1
        startsSegment = true
    }

    func parser(
        _ parser: XMLParser,
        didStartElement elementName: String,
        namespaceURI: String?,
        qualifiedName qName: String?,
        attributes attributeDict: [String: String] = [:]
    ) {
        if path.isEmpty { gpxNamespace = namespaceURI }
        var node = Node.other
        if namespaceURI == gpxNamespace {
            switch (path.last, elementName.lowercased()) {
            case (nil, "gpx"):
                node = .gpx
            case (.gpx, "trk"), (nil, "trk"):
                finishTrack()
                node = .track
            case (.track, "name"):
                node = .trackName
            case (.track, "trkseg"), (.gpx, "trkseg"), (nil, "trkseg"):
                startsSegment = true
                node = .segment
            case (.segment, "trkpt"), (.track, "trkpt"), (.gpx, "trkpt"):
                // Also accept older exports with no trkseg wrapper.
                node = .point
            default:
                break
            }
        }
        path.append(node)
        textBuffer = ""
        guard node == .point else { return }
        if let lat = Double(attributeDict["lat"] ?? ""),
           let lon = Double(attributeDict["lon"] ?? ""),
           (-90...90).contains(lat),
           (-180...180).contains(lon) {
            // Number nonempty segments in source order, including singletons.
            if startsSegment {
                segment += 1
                startsSegment = false
            }
            currentPoint = ["lat": lat, "lon": lon, "segment": segment]
        } else {
            currentPoint = nil
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        guard currentPoint != nil || path.last == .trackName else { return }
        textBuffer += string
    }

    func parser(_ parser: XMLParser, foundCDATA data: Data) {
        self.parser(parser, foundCharacters: String(decoding: data, as: UTF8.self))
    }

    func parser(
        _ parser: XMLParser,
        didEndElement elementName: String,
        namespaceURI: String?,
        qualifiedName qName: String?
    ) {
        let node = path.popLast()
        let text = textBuffer.trimmingCharacters(in: .whitespacesAndNewlines)
        textBuffer = ""
        switch node {
        case .track:
            finishTrack()
        case .trackName:
            track.name = text
        case .segment:
            startsSegment = true
        case .point:
            if let currentPoint { track.points.append(currentPoint) }
            currentPoint = nil
        default:
            break
        }

        guard var point = currentPoint, !text.isEmpty else { return }
        let name = elementName.lowercased()
        if name == "ele", let meters = Double(text), meters.isFinite {
            let feet = meters * 3.280839895
            guard feet.isFinite else { return }
            point["altitude_m"] = meters
            point["altitude_ft"] = feet
            point["altitude"] = feet
        } else if name == "time", let date = Self.isoFormatter.date(from: text) {
            point["timestamp"] = Int(date.timeIntervalSince1970)
        } else if name.contains("altitude_ft"), let feet = Double(text), feet.isFinite {
            point["altitude_ft"] = feet
            point["altitude"] = feet
        } else if name.contains("speed_kt") || name.contains("speed_knot"), let knots = Double(text), knots.isFinite {
            point["speed_kt"] = knots
            point["speed"] = knots
        } else if name.contains("speed_mps") || name.contains("speed"), let metersPerSecond = Double(text), metersPerSecond.isFinite {
            let knots = metersPerSecond / 0.514444
            guard knots.isFinite else { return }
            point["speed_kt"] = knots
            point["speed"] = knots
        }
        currentPoint = point
    }

    func parser(_ parser: XMLParser, parseErrorOccurred parseError: Error) {
        self.parseError = parseError
    }
}

private final class FR24VerificationViewController: UIViewController, WKNavigationDelegate {
    private let syncHandler: (String, String, [String: Any], @escaping ([String: Any]) -> Void) -> Void
    private var webView: WKWebView!
    private let statusLabel = UILabel()
    private let progressView = UIProgressView(progressViewStyle: .bar)
    private let loadingOverlay = UIView()
    private let loadingSpinner = UIActivityIndicatorView(style: .large)
    private let loadingLabel = UILabel()
    private let retryButton = UIButton(type: .system)
    private var progressObservation: NSKeyValueObservation?
    private var loadingTimeoutWorkItem: DispatchWorkItem?
    private var isDismissingAfterSync = false
    private var didTearDownWebView = false

    init(syncHandler: @escaping (String, String, [String: Any], @escaping ([String: Any]) -> Void) -> Void) {
        self.syncHandler = syncHandler
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        nil
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = nativeText("FR24 验证", "FR24 verification")
        view.backgroundColor = .systemBackground
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
#if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
#endif
        navigationItem.leftBarButtonItem = UIBarButtonItem(
            title: nativeText("关闭", "Close"),
            style: .plain,
            target: self,
            action: #selector(close)
        )
        navigationItem.rightBarButtonItems = [
            UIBarButtonItem(
                title: nativeText("同步会话", "Sync session"),
                style: .done,
                target: self,
                action: #selector(syncSession)
            ),
            UIBarButtonItem(
                barButtonSystemItem: .refresh,
                target: self,
                action: #selector(reload)
            )
        ]

        statusLabel.text = nativeText("完成 FR24 / Cloudflare 验证后，点右上角“同步会话”。", "Once verification finishes, tap Sync session.")
        statusLabel.font = .preferredFont(forTextStyle: .footnote)
        statusLabel.textColor = .secondaryLabel
        statusLabel.numberOfLines = 0
        statusLabel.textAlignment = .center
        statusLabel.backgroundColor = .secondarySystemBackground
        statusLabel.translatesAutoresizingMaskIntoConstraints = false
        progressView.progress = 0
        progressView.translatesAutoresizingMaskIntoConstraints = false
        webView.translatesAutoresizingMaskIntoConstraints = false

        loadingOverlay.backgroundColor = UIColor.systemBackground.withAlphaComponent(0.94)
        loadingOverlay.translatesAutoresizingMaskIntoConstraints = false
        loadingSpinner.translatesAutoresizingMaskIntoConstraints = false
        loadingLabel.text = nativeText("正在连接 flightradar24.com...", "Connecting to flightradar24.com…")
        loadingLabel.font = .preferredFont(forTextStyle: .body)
        loadingLabel.textColor = .secondaryLabel
        loadingLabel.textAlignment = .center
        loadingLabel.numberOfLines = 0
        loadingLabel.translatesAutoresizingMaskIntoConstraints = false
        retryButton.setTitle(nativeText("重新加载", "Reload"), for: .normal)
        retryButton.isHidden = true
        retryButton.addTarget(self, action: #selector(reload), for: .touchUpInside)
        retryButton.translatesAutoresizingMaskIntoConstraints = false

        view.addSubview(statusLabel)
        view.addSubview(progressView)
        view.addSubview(webView)
        view.addSubview(loadingOverlay)
        loadingOverlay.addSubview(loadingSpinner)
        loadingOverlay.addSubview(loadingLabel)
        loadingOverlay.addSubview(retryButton)

        NSLayoutConstraint.activate([
            statusLabel.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            statusLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
            statusLabel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -12),
            progressView.topAnchor.constraint(equalTo: statusLabel.bottomAnchor),
            progressView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            progressView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            progressView.heightAnchor.constraint(equalToConstant: 2),
            webView.topAnchor.constraint(equalTo: progressView.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            loadingOverlay.topAnchor.constraint(equalTo: webView.topAnchor),
            loadingOverlay.leadingAnchor.constraint(equalTo: webView.leadingAnchor),
            loadingOverlay.trailingAnchor.constraint(equalTo: webView.trailingAnchor),
            loadingOverlay.bottomAnchor.constraint(equalTo: webView.bottomAnchor),
            loadingSpinner.centerXAnchor.constraint(equalTo: loadingOverlay.centerXAnchor),
            loadingSpinner.centerYAnchor.constraint(equalTo: loadingOverlay.centerYAnchor, constant: -30),
            loadingLabel.topAnchor.constraint(equalTo: loadingSpinner.bottomAnchor, constant: 16),
            loadingLabel.leadingAnchor.constraint(greaterThanOrEqualTo: loadingOverlay.leadingAnchor, constant: 24),
            loadingLabel.trailingAnchor.constraint(lessThanOrEqualTo: loadingOverlay.trailingAnchor, constant: -24),
            loadingLabel.centerXAnchor.constraint(equalTo: loadingOverlay.centerXAnchor),
            retryButton.topAnchor.constraint(equalTo: loadingLabel.bottomAnchor, constant: 12),
            retryButton.centerXAnchor.constraint(equalTo: loadingOverlay.centerXAnchor)
        ])

        progressObservation = webView.observe(\.estimatedProgress, options: [.initial, .new]) { [weak self] webView, _ in
            DispatchQueue.main.async {
                self?.progressView.setProgress(Float(webView.estimatedProgress), animated: true)
            }
        }

        if let url = URL(string: "https://www.flightradar24.com/") {
            beginLoadingFeedback()
            webView.load(URLRequest(url: url))
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed || navigationController?.isBeingDismissed == true {
            tearDownWebView()
        }
    }

    deinit {
        loadingTimeoutWorkItem?.cancel()
        progressObservation?.invalidate()
    }

    @objc private func close() {
        view.endEditing(true)
        dismiss(animated: true) { [weak self] in
            self?.tearDownWebView()
        }
    }

#if DEBUG
    func scheduleSimulatorAutoSyncIfConfigured() {
        let key = "NAVPLANNER_SIM_VERIFICATION_AUTO_SYNC_MS"
        guard let raw = ProcessInfo.processInfo.environment[key],
              let milliseconds = Double(raw),
              milliseconds > 0
        else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + milliseconds / 1_000) { [weak self] in
            self?.syncSession()
        }
    }

    func scheduleSimulatorAutoDismissIfConfigured() {
        let key = "NAVPLANNER_SIM_VERIFICATION_AUTO_DISMISS_MS"
        guard let raw = ProcessInfo.processInfo.environment[key],
              let milliseconds = Double(raw),
              milliseconds > 0
        else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + milliseconds / 1_000) { [weak self] in
            self?.close()
        }
    }
#endif

    @objc private func reload() {
        guard webView != nil else { return }
        beginLoadingFeedback()
        webView.reload()
    }

    @objc private func syncSession() {
        navigationItem.rightBarButtonItems?.forEach { $0.isEnabled = false }
        statusLabel.text = nativeText("正在同步 FR24 会话...", "Syncing FR24 session…")
        extractBrowserSession { [weak self] browserCookie, browserFRPl, diagnostics in
            guard let self else { return }
            self.syncHandler(browserCookie, browserFRPl, diagnostics) { [weak self] payload in
                guard let self else { return }
                let message = navString(payload["message"]).isEmpty
                    ? nativeText("FR24 会话同步完成。", "FR24 session synced.")
                    : navString(payload["message"])
                self.statusLabel.text = message
                let hasError = (payload["error"] as? Bool) ?? false
                guard hasError else {
                    self.dismissAfterSuccessfulSync()
                    return
                }
                self.navigationItem.rightBarButtonItems?.forEach { $0.isEnabled = true }
                let alert = UIAlertController(title: "FR24", message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: nativeText("继续", "Continue"), style: .default))
                DispatchQueue.main.async { [weak self] in
                    self?.present(alert, animated: true)
                }
            }
        }
    }

    private func beginLoadingFeedback() {
        loadingTimeoutWorkItem?.cancel()
        loadingOverlay.alpha = 1
        loadingOverlay.isHidden = false
        loadingLabel.text = nativeText("正在连接 flightradar24.com...", "Connecting to flightradar24.com…")
        retryButton.isHidden = true
        loadingSpinner.startAnimating()
        progressView.isHidden = false
        progressView.setProgress(0.05, animated: false)
        let workItem = DispatchWorkItem { [weak self] in
            guard let self, self.webView?.isLoading == true else { return }
            self.loadingLabel.text = nativeText("页面加载时间较长，可继续等待或重新加载。", "Still loading. Wait or reload the page.")
            self.retryButton.isHidden = false
        }
        loadingTimeoutWorkItem = workItem
        DispatchQueue.main.asyncAfter(deadline: .now() + 12, execute: workItem)
    }

    private func finishLoadingFeedback() {
        loadingTimeoutWorkItem?.cancel()
        loadingTimeoutWorkItem = nil
        progressView.setProgress(1, animated: true)
        UIView.animate(withDuration: 0.2, animations: { [weak self] in
            self?.loadingOverlay.alpha = 0
        }, completion: { [weak self] _ in
            self?.loadingSpinner.stopAnimating()
            self?.loadingOverlay.isHidden = true
            self?.loadingOverlay.alpha = 1
            self?.progressView.isHidden = true
        })
    }

    private func showMainFrameLoadError(_ error: Error) {
        if (error as NSError).code == NSURLErrorCancelled {
            return
        }
        loadingTimeoutWorkItem?.cancel()
        loadingTimeoutWorkItem = nil
        loadingSpinner.stopAnimating()
        loadingOverlay.alpha = 1
        loadingOverlay.isHidden = false
        loadingLabel.text = nativeText("FR24 主页面加载失败：\(error.localizedDescription)", "FR24 could not load: \(error.localizedDescription)")
        retryButton.isHidden = false
        progressView.isHidden = true
    }

    private func dismissAfterSuccessfulSync() {
        guard !isDismissingAfterSync else { return }
        isDismissingAfterSync = true
        view.endEditing(true)
        // Separate bar/status updates and the full-screen dismissal across run-loop
        // turns to avoid multiple iOS 27 Liquid Glass mutations in one frame.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in
            guard let self else { return }
            self.dismiss(animated: true) { [weak self] in
                self?.tearDownWebView()
            }
        }
    }

    private func tearDownWebView() {
        guard !didTearDownWebView else { return }
        didTearDownWebView = true
        loadingTimeoutWorkItem?.cancel()
        loadingTimeoutWorkItem = nil
        progressObservation?.invalidate()
        progressObservation = nil
        webView?.stopLoading()
        webView?.navigationDelegate = nil
        webView?.removeFromSuperview()
        webView = nil
        NSLog("NavPlanner FR24 verification controller web view released")
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        beginLoadingFeedback()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        finishLoadingFeedback()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showMainFrameLoadError(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showMainFrameLoadError(error)
    }

    private func extractBrowserSession(completion: @escaping (String, String, [String: Any]) -> Void) {
        let script = """
        (() => {
          const storageKeys = (storage) => {
            const keys = [];
            try {
              for (let i = 0; i < storage.length; i += 1) {
                const key = storage.key(i);
                if (key) keys.push(key);
              }
            } catch (_error) {}
            return keys;
          };
          const findFRPl = (storage) => {
            try {
              const exact = storage.getItem("_frPl") || storage.getItem("_frpl") || storage.getItem("frPl") || storage.getItem("frpl");
              if (exact) return { value: exact, source: "storage:_frPl" };
              for (const key of storageKeys(storage)) {
                if (String(key).toLowerCase().includes("frpl")) {
                  const value = storage.getItem(key);
                  if (value) return { value, source: `storage:${key}` };
                }
              }
            } catch (_error) {}
            return { value: "", source: "" };
          };
          const local = findFRPl(window.localStorage);
          const session = findFRPl(window.sessionStorage);
          const frpl = local.value ? local : session;
          return JSON.stringify({
            url: location.href,
            title: document.title || "",
            cookie: document.cookie || "",
            frpl: frpl.value || "",
            frpl_source: frpl.source || "",
            local_storage_keys: storageKeys(window.localStorage),
            session_storage_keys: storageKeys(window.sessionStorage)
          });
        })();
        """
        webView.evaluateJavaScript(script) { result, _ in
            guard let text = result as? String,
                  let data = text.data(using: .utf8),
                  let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                completion("", "", [:])
                return
            }
            completion(
                navString(payload["cookie"]),
                navString(payload["frpl"]),
                payload
            )
        }
    }
}
