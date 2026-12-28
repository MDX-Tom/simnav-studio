#if os(iOS) && !targetEnvironment(macCatalyst)
import CoreLocation
import CoreMotion
import Foundation
import UIKit

@MainActor
final class FlightLogLocationSource: NSObject, FlightLogSource {
    private enum Mode { case preview, recording }

    private(set) var status = FlightLogDevice()
    var onEvent: ((FlightLogSourceEvent) -> Void)?

    private let manager = CLLocationManager()
    private let receiver = FlightLogLocationSource.hardwareReceiver()
    private var lastPublished = FlightLogDevice()
    private var mode: Mode?
    private var settings = FlightLogSettings()
    private var locationStart: Double?
    private var lastReceipt = Date.distantPast.timeIntervalSince1970
    private var newestTime = -Double.infinity
    private var mayRequestAuthorization = false
    private var requestingPrecision = false
    private var servicesCheck: Task<Void, Never>?
    private var altimeter: CMAltimeter?
    private var pressureRetry: Task<Void, Never>?
    private var pressureAttempts = 0
    private var sessionDiagnostics: Task<Void, Never>?
    private var futureBatches = 0
    private lazy var pressureQueue: OperationQueue = {
        let q = OperationQueue()
        q.name = "com.simnav.flight-log.pressure"
        q.maxConcurrentOperationCount = 1
        q.qualityOfService = .utility
        return q
    }()
    private var observers: [NSObjectProtocol] = []
    private var enabledBatteryMonitoring = false
    private var backgroundSession: CLBackgroundActivitySession?
    #if DEBUG
    private let useLiveUpdates = ProcessInfo.processInfo.arguments.contains("-FlightLogLiveUpdates")
    private var liveTask: Task<Void, Never>?
    private var endServiceSession: (() -> Void)?
    #endif

    override init() {
        super.init()
        status.capable = !ProcessInfo.processInfo.isiOSAppOnMac
        status.receiver = receiver
        manager.delegate = self
        manager.activityType = .airborne
        manager.distanceFilter = kCLDistanceFilterNone
        manager.pausesLocationUpdatesAutomatically = false
        refresh()
    }

    deinit {
        servicesCheck?.cancel()
        sessionDiagnostics?.cancel()
        pressureRetry?.cancel()
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        #if DEBUG
        liveTask?.cancel()
        endServiceSession?()
        #endif
        let battery = enabledBatteryMonitoring
        Task { @MainActor [manager, altimeter, backgroundSession] in
            manager.delegate = nil
            manager.stopUpdatingLocation()
            altimeter?.stopRelativeAltitudeUpdates()
            backgroundSession?.invalidate()
            if battery { UIDevice.current.isBatteryMonitoringEnabled = false }
        }
    }

    func start(_ options: FlightLogSettings, preview: Bool) {
        configure(options, preview: preview, allowPrompt: true)
    }

    func monitor(_ options: FlightLogSettings) {
        guard authorization == "precise" else { return }
        configure(options, preview: true, allowPrompt: false)
    }

    private func configure(_ options: FlightLogSettings, preview: Bool, allowPrompt: Bool) {
        guard status.capable else { return }
        let next: Mode = preview ? .preview : .recording
        if mode != next {
            if mode == nil {
                monitorDevice()
            } else {
                stopSensors()
            }
            mode = next
            futureBatches = 0
            pressureAttempts = 0
            status.error = nil
            mayRequestAuthorization = allowPrompt
        }
        if options.pressure != settings.pressure { pressureAttempts = 0 }
        settings = options
        refresh()
    }

    func stop() {
        guard mode != nil else { return }
        mode = nil
        mayRequestAuthorization = false
        stopSensors()
        endMonitoring()
        status.receiver = receiver
        status.error = nil
        updatePower()
        publishStatus()
    }

    func requestPrecision() {
        guard status.capable, !requestingPrecision, UIApplication.shared.applicationState == .active,
              authorization == "approximate" else { return }
        requestingPrecision = true
        manager.requestTemporaryFullAccuracyAuthorization(withPurposeKey: "FlightLog") { [weak self] _ in
            MainActor.assumeIsolated {
                self?.requestingPrecision = false
                // The completion acknowledges the prompt, not the user's choice.
                self?.refresh()
                self?.onEvent?(.precisionFinished)
            }
        }
    }

    func requestAlways() {
        guard status.capable, UIApplication.shared.applicationState == .active,
              manager.authorizationStatus == .authorizedWhenInUse else { return }
        manager.requestAlwaysAuthorization()
    }

    private var authorizationScope: String {
        guard status.capable else { return "none" }
        switch manager.authorizationStatus {
        case .authorizedAlways: return "always"
        case .authorizedWhenInUse: return "whenInUse"
        default: return "none"
        }
    }

    private var authorization: String {
        guard status.capable else { return "unavailable" }
        switch manager.authorizationStatus {
        case .notDetermined: return "notDetermined"
        case .denied: return "denied"
        case .restricted: return "restricted"
        case .authorizedAlways, .authorizedWhenInUse:
            return manager.accuracyAuthorization == .fullAccuracy ? "precise" : "approximate"
        @unknown default: return "unavailable"
        }
    }

    func refresh() {
        updatePower()
        let access = authorization
        if access == "denied" {
            // Stop immediately, but wait to identify which switch was turned
            // off before writing a single, correctly labelled interruption.
            stopSensors()
            mayRequestAuthorization = false
            status.receiver = receiver
            if status.authorization != "disabled" { status.authorization = "denied" }
            checkLocationServices()
        } else {
            if servicesCheck != nil, mode != nil, access == "precise" {
                // Access returned before the global check finished. Preserve
                // the boundary even when the outage was very short.
                report("denied", interrupt: true)
            }
            servicesCheck?.cancel()
            servicesCheck = nil
            applyAuthorization(access)
        }
        publishStatus()
    }

    private func checkLocationServices() {
        // Core Location reports both global and app denial as denied. The
        // global query may block on IPC; keep it off the main thread.
        guard servicesCheck == nil else { return }
        servicesCheck = Task { [weak self] in
            let enabled = await Task.detached { CLLocationManager.locationServicesEnabled() }.value
            guard !Task.isCancelled, let self else { return }
            guard self.manager.authorizationStatus == .denied else {
                self.refresh()
                return
            }
            self.servicesCheck = nil
            self.applyAuthorization(enabled ? "denied" : "disabled")
            self.publishStatus()
        }
    }

    private func applyAuthorization(_ access: String) {
        let previous = status.authorization
        status.authorization = access
        status.authorizationScope = authorizationScope
        guard mode != nil else {
            status.pressure = pressureAvailability
            return
        }
        if access != "precise" {
            stopSensors()
            status.receiver = receiver
        }
        if access == "notDetermined" {
            if previous == "precise" { report("precision", interrupt: true) }
            guard mayRequestAuthorization, UIApplication.shared.applicationState == .active else { return }
            mayRequestAuthorization = false
            manager.requestWhenInUseAuthorization()
            return
        }
        mayRequestAuthorization = false
        guard access == "precise" else {
            report(access == "approximate" ? "precision" : access, interrupt: true)
            return
        }
        if locationStart == nil, UIApplication.shared.applicationState == .active {
            startLocations()
        }
        updatePressure()
    }

    private func startLocations() {
        let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String]
        let background = mode == .recording && modes?.contains("location") == true
        // Setting allowsBackgroundLocationUpdates without the built mode is fatal.
        guard mode == .preview || background else {
            report("background", interrupt: true)
            return
        }
        status.error = nil
        lastReceipt = Date().timeIntervalSince1970
        locationStart = lastReceipt
        newestTime = -Double.infinity
        status.receiving = true
        // Hold a foreground-initiated CLBackgroundActivitySession (iOS 17+)
        // during active recording so When-In-Use stays active across lock screen
        // and transient fuselage GNSS signal dropouts.
        if background, backgroundSession == nil {
            let session = CLBackgroundActivitySession()
            backgroundSession = session
            if #available(iOS 18, *) {
                // The Swift overlay exposes the diagnostic handler as an
                // AsyncSequence. A session object alone is not proof of use.
                status.backgroundSessionActive = nil
                sessionDiagnostics = Task { [weak self] in
                    do {
                        for try await diagnostic in session.diagnostics {
                            guard !Task.isCancelled, let self, self.backgroundSession === session else { return }
                            let denied = diagnostic.authorizationDenied || diagnostic.authorizationDeniedGlobally
                                || diagnostic.authorizationRestricted
                            self.status.backgroundSessionActive = !denied && !diagnostic.insufficientlyInUse
                                && !diagnostic.serviceSessionRequired && !diagnostic.authorizationRequestInProgress
                            if denied { self.refresh() }
                            self.publishStatus()
                        }
                    } catch {}
                    guard !Task.isCancelled, let self, self.backgroundSession === session else { return }
                    self.status.backgroundSessionActive = false
                    self.publishStatus()
                }
            } else {
                // iOS 17 reports no diagnostics: requested, not verified.
                status.backgroundSessionActive = nil
            }
        }
        #if DEBUG
        if useLiveUpdates {
            startLiveUpdates()
            return
        }
        #endif
        manager.allowsBackgroundLocationUpdates = background
        manager.showsBackgroundLocationIndicator = background
        manager.startUpdatingLocation()
    }

    private func stopSensors() {
        stopPressure()
        sessionDiagnostics?.cancel()
        sessionDiagnostics = nil
        if let session = backgroundSession {
            session.invalidate()
            backgroundSession = nil
        }
        status.backgroundSessionActive = false
        guard locationStart != nil else { return }
        locationStart = nil
        status.receiving = false
        #if DEBUG
        if useLiveUpdates {
            liveTask?.cancel()
            liveTask = nil
            endServiceSession?()
            endServiceSession = nil
            return
        }
        #endif
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
        manager.showsBackgroundLocationIndicator = false
    }

    #if DEBUG
    // Mutually exclusive with standard updates. Keep the manager for permission
    // observation only; a session must never implicitly request full accuracy.
    private func startLiveUpdates() {
        if #available(iOS 18.0, *) {
            let session = CLServiceSession(authorization: .whenInUse)
            endServiceSession = { session.invalidate() }
        }
        liveTask = Task { [weak self] in
            guard !Task.isCancelled else { return }
            do {
                for try await update in CLLocationUpdate.liveUpdates(.airborne) {
                    guard !Task.isCancelled, let self else { return }
                    if #available(iOS 18.0, *) {
                        if update.authorizationDenied || update.authorizationDeniedGlobally
                            || update.authorizationRestricted || update.accuracyLimited {
                            self.refresh()
                            continue
                        }
                        if update.insufficientlyInUse || update.serviceSessionRequired {
                            self.status.receiving = false
                            self.report("locationPaused", interrupt: true)
                            continue
                        }
                    }
                    if let location = update.location {
                        self.receive([location])
                    } else {
                        self.report("locationUnknown", interrupt: false)
                    }
                }
            } catch {
                // An unexpected error and a normally exhausted stream both end acquisition.
            }
            guard !Task.isCancelled, let self else { return }
            self.stopSensors()
            self.report("location", interrupt: true)
        }
    }
    #endif

    private func report(_ reason: String, interrupt: Bool) {
        guard mode != nil else { return }
        if status.error != reason {
            status.error = reason
            if interrupt { onEvent?(.interruption(reason)) }
        }
        publishStatus()
    }

    private func publishStatus() {
        guard status != lastPublished else { return }
        lastPublished = status
        onEvent?(.status)
    }

    // MARK: - Power and lifecycle

    private func endMonitoring() {
        for token in observers { NotificationCenter.default.removeObserver(token) }
        observers.removeAll()
        if enabledBatteryMonitoring { UIDevice.current.isBatteryMonitoringEnabled = false }
        enabledBatteryMonitoring = false
    }

    private func monitorDevice() {
        let device = UIDevice.current
        enabledBatteryMonitoring = !device.isBatteryMonitoringEnabled
        device.isBatteryMonitoringEnabled = true
        let names = [
            UIDevice.batteryLevelDidChangeNotification, UIDevice.batteryStateDidChangeNotification,
            ProcessInfo.thermalStateDidChangeNotification, Notification.Name.NSProcessInfoPowerStateDidChange,
            UIApplication.didBecomeActiveNotification, UIApplication.didEnterBackgroundNotification
        ]
        observers = names.map { name in
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self, self.mode != nil else { return }
                    if name == UIApplication.didEnterBackgroundNotification, self.mode == .preview {
                        self.stop()
                    } else if name == UIApplication.didBecomeActiveNotification {
                        self.refresh()
                    } else {
                        self.updatePower()
                        self.publishStatus()
                    }
                }
            }
        }
    }

    private func updatePower() {
        let device = UIDevice.current
        let process = ProcessInfo.processInfo
        status.charging = device.batteryState == .charging || device.batteryState == .full
        let level = Double(device.batteryLevel)
        status.battery = (0...1).contains(level) ? level : nil
        status.lowPower = process.isLowPowerModeEnabled
        switch process.thermalState {
        case .nominal: status.thermal = "nominal"
        case .fair: status.thermal = "fair"
        case .serious: status.thermal = "serious"
        case .critical: status.thermal = "critical"
        @unknown default: status.thermal = "unknown"
        }
        #if DEBUG
        // The comparison API doesn't expose the BestForNavigation power boost.
        if useLiveUpdates { return }
        #endif
        let navigation: Bool
        if mode != nil && settings.power == "max" {
            // Maximum continuous GNSS + sensor fusion accuracy even on battery
            // and screen-off; only step down under critical thermal pressure.
            navigation = status.thermal != "critical"
        } else {
            navigation = mode != nil && settings.power == "auto" && status.charging && !status.lowPower
                && (status.battery ?? 0) > 0.2
                && (status.thermal == "nominal" || status.thermal == "fair")
        }
        status.power = navigation ? "navigation" : "best"
        let accuracy = navigation ? kCLLocationAccuracyBestForNavigation : kCLLocationAccuracyBest
        if manager.desiredAccuracy != accuracy { manager.desiredAccuracy = accuracy }
    }

    // MARK: - Independent cabin pressure

    private var pressureAvailability: String {
        guard CMAltimeter.isRelativeAltitudeAvailable(),
              Bundle.main.object(forInfoDictionaryKey: "NSMotionUsageDescription") != nil else { return "unavailable" }
        switch CMAltimeter.authorizationStatus() {
        case .denied, .restricted: return "denied"
        case .authorized, .notDetermined: return "off"
        @unknown default: return "unavailable"
        }
    }

    private func stopPressure() {
        pressureRetry?.cancel()
        pressureRetry = nil
        altimeter?.stopRelativeAltitudeUpdates()
        altimeter = nil
        status.pressure = pressureAvailability
    }

    private func updatePressure() {
        guard mode == .recording, locationStart != nil, settings.pressure, pressureAvailability == "off" else {
            stopPressure()
            return
        }
        guard altimeter == nil, pressureRetry == nil, pressureAttempts < 4 else { return }
        guard UIApplication.shared.applicationState == .active ||
                CMAltimeter.authorizationStatus() == .authorized else { return }
        pressureAttempts += 1
        let sensor = CMAltimeter()
        let start = ProcessInfo.processInfo.systemUptime
        altimeter = sensor
        status.pressure = "requesting"
        sensor.startRelativeAltitudeUpdates(to: pressureQueue) { [weak self, weak sensor] data, error in
            DispatchQueue.main.async {
                guard let self, let sensor, self.altimeter === sensor else { return }
                guard error == nil, let data else {
                    self.stopPressure()
                    if let error = error as NSError?, error.domain == CMErrorDomain,
                       error.code == Int(CMErrorNotAuthorized.rawValue) || error.code == Int(CMErrorMotionActivityNotAuthorized.rawValue) {
                        self.status.pressure = "denied"
                        self.pressureAttempts = 4
                    } else if self.status.pressure == "off" {
                        self.status.pressure = "unavailable"
                        if self.pressureAttempts < 4 {
                            let delay = max(1, self.pressureAttempts) * 2
                            self.pressureRetry = Task { [weak self] in
                                try? await Task.sleep(for: .seconds(delay))
                                guard !Task.isCancelled, let self else { return }
                                self.pressureRetry = nil
                                self.updatePressure()
                                self.publishStatus()
                            }
                        }
                    }
                    self.publishStatus()
                    return
                }
                guard data.timestamp >= start - 1 else { return }
                self.receivePressure(data)
            }
        }
    }

    private func receivePressure(_ data: CMAltitudeData) {
        // Core Motion timestamps are in seconds since boot, not callback time.
        let age = ProcessInfo.processInfo.systemUptime - data.timestamp
        let hPa = data.pressure.doubleValue * 10
        guard age.isFinite, age >= -FlightLogPoint.futureTolerance, hPa.isFinite, hPa > 0 else { return }
        let relative = data.relativeAltitude.doubleValue
        let sample = FlightLogPressure(
            time: Date().timeIntervalSince1970 - age, hPa: hPa,
            relativeM: relative.isFinite ? relative : nil
        )
        pressureAttempts = 0
        status.pressure = "active"
        onEvent?(.pressure(sample))
        publishStatus()
    }

    // MARK: - Location samples

    private func receive(_ locations: [CLLocation]) {
        guard locationStart != nil else { return }
        guard authorization == "precise" else {
            refresh()
            return
        }
        let received = Date().timeIntervalSince1970
        if received < lastReceipt - 2 {
            // A clock correction invalidates the previous UTC cache floor.
            // Start with fresh measurements only, not arbitrary old fixes.
            locationStart = received - 2
            newestTime = -Double.infinity
        }
        lastReceipt = received
        guard let locationStart else { return }
        var batch: [FlightLogPoint] = []
        // Core Location delivers oldest first. The recorder checkpoints one
        // source per batch, even if a single callback switches A → B → A.
        for location in locations {
            let time = location.timestamp.timeIntervalSince1970
            if time > received + FlightLogPoint.futureTolerance {
                futureBatches += 1
                if futureBatches == 3 { report("futureClock", interrupt: true) }
                continue
            }
            guard time >= locationStart else { continue }
            futureBatches = 0
            let source = Self.source(of: location)
            if let last = batch.last, last.source != source {
                deliver(batch)
                guard self.locationStart == locationStart else { return }
                batch.removeAll(keepingCapacity: true)
            }
            // Never pass injected locations to the real recorder, even its
            // optional raw journal. The Debug simulator has a distinct source.
            if source == "simulated" {
                if time >= newestTime {
                    newestTime = time
                    status.receiver = receiver
                    report("simulated", interrupt: false)
                }
                continue
            }
            let vertical = location.verticalAccuracy
            let hasHeight = vertical.isFinite && vertical > 0
            let wifiOnly = receiver == "wifiOnly" && source == "system"
            batch.append(FlightLogPoint(
                time: time, lat: location.coordinate.latitude, lon: location.coordinate.longitude,
                altitudeM: hasHeight ? location.altitude : nil,
                ellipsoidM: hasHeight ? location.ellipsoidalAltitude : nil,
                horizontalM: location.horizontalAccuracy, verticalM: vertical,
                speedMps: location.speed, course: location.course,
                speedAccuracy: location.speedAccuracy, courseAccuracy: location.courseAccuracy,
                source: source, quality: wifiOnly ? "coarse" : "good", received: received
            ))
        }
        deliver(batch)
    }

    private func deliver(_ batch: [FlightLogPoint]) {
        guard let last = batch.last, locationStart != nil else { return }
        if last.time >= newestTime {
            newestTime = last.time
            let previousReceiver = status.receiver
            status.receiver = last.source == "accessory" ? "accessory" : receiver
            status.receiving = true
            if status.receiver == "wifiOnly" {
                report("receiver", interrupt: previousReceiver == "accessory")
            } else {
                status.error = nil
            }
        }
        if locationStart != nil { onEvent?(.points(batch)) }
        publishStatus()
    }

    private static func source(of location: CLLocation) -> String {
        #if targetEnvironment(simulator)
        #if DEBUG
        return "simulator"
        #else
        return "simulated"
        #endif
        #else
        if location.sourceInformation?.isSimulatedBySoftware == true { return "simulated" }
        return location.sourceInformation?.isProducedByAccessory == true ? "accessory" : "system"
        #endif
    }

    private static func hardwareReceiver() -> String {
        var system = utsname()
        guard uname(&system) == 0 else { return "unknown" }
        let model = withUnsafeBytes(of: &system.machine) {
            String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self)
        }
        if model.hasPrefix("iPhone") { return "builtIn" }
        // Capability hint only. Don't infer GNSS from a SIM, authorization or a fix.
        switch model {
        case "iPad7,1", "iPad7,3", "iPad7,5", "iPad7,11", "iPad8,1", "iPad8,2", "iPad8,5", "iPad8,6",
             "iPad8,9", "iPad8,11", "iPad11,1", "iPad11,3", "iPad11,6", "iPad12,1", "iPad13,1",
             "iPad13,4", "iPad13,5", "iPad13,8", "iPad13,9", "iPad13,16", "iPad13,18", "iPad14,1",
             "iPad14,3", "iPad14,5", "iPad14,8", "iPad14,10", "iPad15,3", "iPad15,5", "iPad15,7",
             "iPad16,1", "iPad16,3", "iPad16,5", "iPad16,8", "iPad16,10", "iPad17,1", "iPad17,3", "iPad19,1":
            return "wifiOnly"
        case "iPad7,2", "iPad7,4", "iPad7,6", "iPad7,12", "iPad8,3", "iPad8,4", "iPad8,7", "iPad8,8",
             "iPad8,10", "iPad8,12", "iPad11,2", "iPad11,4", "iPad11,7", "iPad12,2", "iPad13,2",
             "iPad13,6", "iPad13,7", "iPad13,10", "iPad13,11", "iPad13,17", "iPad13,19", "iPad14,2",
             "iPad14,4", "iPad14,6", "iPad14,9", "iPad14,11", "iPad15,4", "iPad15,6", "iPad15,8",
             "iPad16,2", "iPad16,4", "iPad16,6", "iPad16,9", "iPad16,11", "iPad17,2", "iPad17,4", "iPad19,2":
            return "builtIn"
        default: return "unknown"
        }
    }
}

extension FlightLogLocationSource: @preconcurrency CLLocationManagerDelegate {
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        refresh()
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        receive(locations)
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard locationStart != nil else { return }
        switch (error as? CLError)?.code {
        case .locationUnknown: report("locationUnknown", interrupt: false)
        case .denied:
            if authorization == "precise" {
                stopSensors()
                status.receiver = receiver
                report("denied", interrupt: true)
            } else {
                refresh()
            }
        default: report("location", interrupt: false)
        }
    }

    func locationManagerDidPauseLocationUpdates(_ manager: CLLocationManager) {
        guard locationStart != nil else { return }
        status.receiving = false
        report("locationPaused", interrupt: true)
    }

    func locationManagerDidResumeLocationUpdates(_ manager: CLLocationManager) {
        guard locationStart != nil else { return }
        status.receiving = true
        status.error = nil
        publishStatus()
    }
}
#endif
