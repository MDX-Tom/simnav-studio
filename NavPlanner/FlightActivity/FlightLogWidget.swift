#if os(iOS) && !targetEnvironment(macCatalyst)
import ActivityKit
import SwiftUI
import WidgetKit

@main
struct FlightLogWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FlightLogAttributes.self) { context in
            let log = FlightLogDisplay(context)
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    log.title
                    Spacer(minLength: 6)
                    log.timestamp
                }
                log.summary
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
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
    private let chinese = Locale.current.language.languageCode?.identifier == "zh"

    init(_ context: ActivityViewContext<FlightLogAttributes>) {
        state = context.state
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
            timer.font(.caption.weight(.semibold)).frame(width: 56)
        }
    }

    var summary: some View {
        VStack(spacing: 8) {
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
            if phase == .recording, let readings = state.readings {
                let isMetric = state.metric == true
                let altVal = readings.altitudeFeet.map { isMetric ? Int((Double($0) * 0.3048).rounded()) : $0 }
                let spdVal = readings.groundSpeedKnots.map { isMetric ? Int((Double($0) * 1.852).rounded()) : $0 }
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

    @ViewBuilder var expandedReadings: some View {
        if phase == .recording, let readings = state.readings {
            let isMetric = state.metric == true
            let distVal = readings.distanceNM.map { isMetric ? Int((Double($0) * 1.852).rounded()) : $0 }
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
