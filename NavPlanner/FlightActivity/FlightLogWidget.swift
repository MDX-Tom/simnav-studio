#if os(iOS) && !targetEnvironment(macCatalyst)
import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct FlightLogWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FlightLogAttributes.self) { context in
            let log = FlightLogDisplay(context)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    log.title
                    Spacer(minLength: 6)
                    log.timestamp
                }
                log.summary
                log.controls
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .activityBackgroundTint(Color(uiColor: .secondarySystemBackground))
            .widgetURL(context.attributes.url)
        } dynamicIsland: { context in
            let log = FlightLogDisplay(context)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { log.title }
                DynamicIslandExpandedRegion(.trailing) { log.timestamp }
                DynamicIslandExpandedRegion(.bottom) {
                    log.summary
                    log.expandedReadings
                    log.controls
                }
            } compactLeading: {
                log.symbol
            } compactTrailing: {
                log.compactTime
            } minimal: {
                log.symbol
            }
            .widgetURL(context.attributes.url)
            .keylineTint(log.status.tint)
        }
    }
}

private struct FlightLogDisplay {
    private let state: FlightLogAttributes.ContentState
    private let deadline: Date
    private let phase: FlightLogAttributes.Phase
    private let chinese: Bool
    private let id: String

    init(_ context: ActivityViewContext<FlightLogAttributes>) {
        state = context.state
        id = context.attributes.logID
        chinese = (context.state.language ?? Locale.preferredLanguages.first ?? "en").hasPrefix("zh")
        deadline = context.attributes.staleDate(for: context.state)
        phase = context.isStale ? .stale : context.attributes.phase(for: context.state, at: Date())
    }

    private var name: String { chinese ? "飞行记录本" : "Flight Log" }

    var status: (label: String, icon: String, tint: Color) {
        switch phase {
        case .stale:
            return (chinese ? "数据已过时" : "Stale data", "exclamationmark.triangle.fill", .orange)
        case .paused:
            return (chinese ? "已暂停" : "Paused", "pause.circle.fill", .orange)
        case .waiting:
            return (chinese ? "等待定位" : "Waiting for fix", "location.slash", .secondary)
        case .recording:
            return (chinese ? "记录中" : "Recording", "record.circle.fill", .teal)
        }
    }

    var title: some View {
        Label(name, systemImage: "airplane")
            .font(.subheadline.weight(.semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.75)
    }

    var symbol: some View {
        Image(systemName: status.icon)
            .foregroundStyle(status.tint)
            .accessibilityLabel(Text("\(name), \(status.label)"))
    }

    var timestamp: some View {
        HStack(spacing: 4) {
            if state.fix != nil {
                Text(chinese ? "最后定位" : "Last fix")
            } else {
                Text(chinese ? "更新时间" : "Updated")
            }
            Text(state.fix ?? state.updatedAt, format: .dateTime.hour().minute().second())
                .monospacedDigit()
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .accessibilityElement(children: .combine)
    }

    private var timer: some View {
        Text(
            timerInterval: state.timerStart...deadline,
            pauseTime: state.paused ? state.updatedAt : nil,
            countsDown: false,
            showsHours: true
        )
        .monospacedDigit()
        .multilineTextAlignment(.trailing)
        .lineLimit(1)
        .minimumScaleFactor(0.7)
    }

    @ViewBuilder var compactTime: some View {
        if phase == .stale {
            Text(chinese ? "已过时" : "Stale")
                .font(.caption.weight(.semibold))
                .foregroundStyle(status.tint)
        } else {
            timer.font(.caption.weight(.semibold))
                .frame(width: state.updatedAt.timeIntervalSince(state.timerStart) >= 36_000 ? 68 : 58)
        }
    }

    @ViewBuilder var controls: some View {
        if phase != .stale {
            HStack(spacing: 10) {
                if state.paused {
                    Button(intent: ResumeFlightLogIntent(id: id)) {
                        Label(chinese ? "继续" : "Resume", systemImage: "play.fill")
                    }
                } else {
                    Button(intent: MarkFlightLogIntent(id: id)) {
                        Label(chinese ? "快速标记" : "Quick mark", systemImage: "flag.fill")
                    }
                    Button(intent: PauseFlightLogIntent(id: id)) {
                        Label(chinese ? "暂停" : "Pause", systemImage: "pause.fill")
                    }
                }
            }
            .font(.caption.weight(.semibold))
            .buttonStyle(.bordered)
            .controlSize(.small)
        }
    }

    var summary: some View {
        VStack(spacing: 3) {
            HStack(spacing: 8) {
                Label {
                    Text(status.label)
                } icon: {
                    symbol.accessibilityHidden(true)
                }
                .font(.headline)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
                .layoutPriority(1)
                Spacer(minLength: 0)
                if phase != .stale {
                    timer.font(.title2.weight(.semibold))
                }
            }
            if phase == .recording || phase == .waiting {
                precision
            }
            if phase == .recording, let readings = state.readings {
                let isMetric = state.metric == true
                let altVal = isMetric ? (readings.altitudeM ?? readings.altitudeFeet.map { Double($0) * 0.3048 })
                    .flatMap { Int(exactly: $0.rounded()) } : readings.altitudeFeet
                let spdVal = isMetric ? (readings.speedMps ?? readings.groundSpeedKnots.map { Double($0) * 1852 / 3600 })
                    .flatMap { Int(exactly: ($0 * 3.6).rounded()) } : readings.groundSpeedKnots
                HStack(spacing: 12) {
                    metric(chinese ? "高度" : "Altitude", altVal, isMetric ? "m" : "ft",
                           isMetric ? (chinese ? "米" : "meters") : (chinese ? "英尺" : "feet"))
                    Divider().frame(height: 16)
                    metric(chinese ? "地速" : "Ground speed", spdVal, isMetric ? "km/h" : "kt",
                           isMetric ? (chinese ? "公里每小时" : "kilometers per hour") : (chinese ? "节" : "knots"))
                }
                .privacySensitive()
            }
        }
    }

    // ActivityKit gets no raw fields when their lock-screen switches are off.
    // Keep MSL and ellipsoid height distinct, never substitute cabin pressure.
    private var precision: some View {
        let fix = state.accuracy
        let horizontal = value(fix?.horizontalM)
        let vertical = value(fix?.verticalM)
        return VStack(spacing: 2) {
            HStack(spacing: 14) {
                Text(verbatim: (chinese ? "水平 " : "H ") + horizontal)
                Text(verbatim: (chinese ? "垂直 " : "V ") + vertical)
            }
            .accessibilityLabel(Text(verbatim: (chinese ? "水平精度 " : "Horizontal accuracy ") + horizontal
                                      + (chinese ? "，垂直精度 " : ", vertical accuracy ") + vertical))
            if let lat = fix?.latitude, let lon = fix?.longitude {
                Text(verbatim: String(format: "%.5f°  %.5f°", lat, lon))
            }
            if let fix, fix.hasAltitude {
                Text(verbatim: "MSL " + value(fix.mslM) + "   HAE " + value(fix.haeM))
            }
        }
        .font(.caption2.monospacedDigit().weight(.medium))
        .lineLimit(1)
        .minimumScaleFactor(0.75)
        .privacySensitive()
    }

    private func value(_ meters: Double?) -> String {
        guard let meters, meters.isFinite else { return "—" }
        return String(format: "%.1f m", meters)
    }

    @ViewBuilder var expandedReadings: some View {
        if phase == .recording, let readings = state.readings {
            let isMetric = state.metric == true
            let distVal = isMetric ? (readings.distanceM ?? readings.distanceNM.map { Double($0) * 1852 })
                .flatMap { Int(exactly: ($0 / 1000).rounded()) } : readings.distanceNM
            HStack(spacing: 12) {
                metric(chinese ? "真航迹" : "Track", readings.trueTrack, "°T", chinese ? "度" : "degrees true")
                Divider().frame(height: 16)
                metric(chinese ? "实录距离" : "Distance", distVal, isMetric ? "km" : "NM",
                       isMetric ? (chinese ? "公里" : "kilometers") : (chinese ? "海里" : "nautical miles"))
            }
            .padding(.top, 4)
            .privacySensitive()
        }
    }

    private func metric(_ label: String, _ value: Int?, _ unit: String, _ spokenUnit: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 3) {
            Text(label).foregroundStyle(.secondary)
            Spacer(minLength: 0)
            if let value {
                Text(value, format: .number.grouping(.never)).font(.subheadline.bold()).monospacedDigit()
                Text(unit).foregroundStyle(.secondary).accessibilityLabel(Text(spokenUnit))
            } else {
                Text("—").accessibilityLabel(Text(chinese ? "暂无数据" : "Unavailable"))
            }
        }
        .font(.caption)
        .lineLimit(1)
        .minimumScaleFactor(0.75)
        .accessibilityElement(children: .combine)
    }
}
#endif
