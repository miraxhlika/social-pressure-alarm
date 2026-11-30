import ActivityKit
import SwiftUI
import WidgetKit

// MARK: - Palette

private enum Palette {
  /// Brand terracotta accent.
  static let terracotta = Color(red: 0xC4 / 255, green: 0x57 / 255, blue: 0x35 / 255)
  /// Lighter terracotta for small text on espresso (keeps contrast readable).
  static let terracottaGlow = Color(red: 0xED / 255, green: 0xAB / 255, blue: 0x82 / 255)
  static let espresso = Color(red: 0x1C / 255, green: 0x18 / 255, blue: 0x16 / 255)
  static let espressoRaised = Color(red: 0x29 / 255, green: 0x24 / 255, blue: 0x20 / 255)
  static let cream = Color(red: 0xFA / 255, green: 0xF2 / 255, blue: 0xE6 / 255)
  static let creamSoft = Color(red: 0xCC / 255, green: 0xBE / 255, blue: 0xB1 / 255)
}

// MARK: - Phase

/// Live Activities have no timeline, so the widget works out its phase from
/// the clock each time it renders. The app sets the stale date to the next
/// boundary (`firesAt`, then `deadline`), which makes the system re-render.
private enum CheckpointPhase {
  case upcoming
  case live
  case closed
}

private extension CheckpointActivityAttributes.ContentState {
  func phase(at now: Date = Date()) -> CheckpointPhase {
    if now < firesAt {
      return .upcoming
    }
    return now < deadline ? .live : .closed
  }

  var graceMinutesLabel: String {
    let minutes = max(1, Int((deadline.timeIntervalSince(firesAt) / 60).rounded()))
    return minutes == 1 ? "1 min window" : "\(minutes) min window"
  }

  var badgeSymbol: String {
    switch badgeKind {
    case "scan":
      return "qrcode.viewfinder"
    case "checklist":
      return "checklist"
    default:
      return "hand.tap.fill"
    }
  }
}

private func destinationURL(
  _ context: ActivityViewContext<CheckpointActivityAttributes>,
  phase: CheckpointPhase
) -> URL? {
  URL(string: phase == .upcoming ? context.attributes.homeURL : context.attributes.ringingURL)
}

// MARK: - Building blocks

/// Ticking mm:ss rendered natively by SwiftUI; the app does no background work.
private struct CountdownText: View {
  let state: CheckpointActivityAttributes.ContentState
  let phase: CheckpointPhase

  var body: some View {
    switch phase {
    case .upcoming:
      Text(timerInterval: Date()...max(Date(), state.firesAt), countsDown: true, showsHours: false)
        .monospacedDigit()
    case .live:
      Text(timerInterval: state.firesAt...state.deadline, countsDown: true, showsHours: false)
        .monospacedDigit()
    case .closed:
      Text("0:00")
        .monospacedDigit()
    }
  }
}

private struct AlarmGlyph: View {
  var size: CGFloat = 34
  var isClosed = false

  var body: some View {
    ZStack {
      Circle()
        .fill(isClosed ? Palette.espressoRaised : Palette.terracotta)
      Image(systemName: isClosed ? "alarm" : "alarm.fill")
        .font(.system(size: size * 0.48, weight: .semibold))
        .foregroundStyle(Palette.cream)
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

private struct CompletionBadge: View {
  let state: CheckpointActivityAttributes.ContentState

  var body: some View {
    HStack(spacing: 4) {
      Image(systemName: state.badgeSymbol)
        .font(.system(size: 10, weight: .bold))
      Text(state.badgeLabel)
        .font(.system(size: 11, weight: .semibold))
        .lineLimit(1)
    }
    .foregroundStyle(Palette.terracottaGlow)
    .padding(.horizontal, 8)
    .padding(.vertical, 3)
    .background(
      Capsule().fill(Palette.terracotta.opacity(0.18))
    )
    .overlay(
      Capsule().strokeBorder(Palette.terracotta.opacity(0.45), lineWidth: 0.5)
    )
  }
}

private struct PlaceHint: View {
  let text: String

  var body: some View {
    if !text.isEmpty {
      HStack(spacing: 3) {
        Image(systemName: "mappin")
          .font(.system(size: 10, weight: .semibold))
        Text(text)
          .font(.system(size: 12, weight: .medium))
          .lineLimit(1)
      }
      .foregroundStyle(Palette.creamSoft)
    }
  }
}

/// Terracotta grace-window bar. The system animates it natively while live.
private struct GraceProgressBar: View {
  let state: CheckpointActivityAttributes.ContentState
  let phase: CheckpointPhase

  var body: some View {
    Group {
      switch phase {
      case .live:
        ProgressView(timerInterval: state.firesAt...state.deadline, countsDown: true) {
          EmptyView()
        } currentValueLabel: {
          EmptyView()
        }
      case .upcoming:
        ProgressView(value: 1)
      case .closed:
        ProgressView(value: 0)
      }
    }
    .progressViewStyle(.linear)
    .tint(Palette.terracotta)
    .background(Capsule().fill(Palette.cream.opacity(0.12)))
    .frame(height: 4)
  }
}

private func phaseCaption(_ phase: CheckpointPhase) -> String {
  switch phase {
  case .upcoming:
    return "UP NEXT"
  case .live:
    return "CHECKPOINT LIVE"
  case .closed:
    return "WINDOW CLOSED"
  }
}

private func countdownCaption(_ phase: CheckpointPhase) -> String {
  switch phase {
  case .upcoming:
    return "Rings in"
  case .live:
    return "Time left"
  case .closed:
    return "Open to log"
  }
}

// MARK: - Lock Screen banner

private struct LockScreenBanner: View {
  let context: ActivityViewContext<CheckpointActivityAttributes>

  var body: some View {
    let state = context.state
    let phase = state.phase()

    VStack(alignment: .leading, spacing: 12) {
      HStack(alignment: .center, spacing: 12) {
        AlarmGlyph(size: 38, isClosed: phase == .closed)

        VStack(alignment: .leading, spacing: 3) {
          Text(phaseCaption(phase))
            .font(.system(size: 11, weight: .bold))
            .tracking(0.9)
            .foregroundStyle(Palette.terracottaGlow)
          Text(state.title)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(Palette.cream)
            .lineLimit(1)
        }

        Spacer(minLength: 8)

        VStack(alignment: .trailing, spacing: 1) {
          CountdownText(state: state, phase: phase)
            .font(.system(size: 32, weight: .semibold, design: .rounded))
            .foregroundStyle(phase == .closed ? Palette.creamSoft : Palette.cream)
            .multilineTextAlignment(.trailing)
            .frame(maxWidth: 110, alignment: .trailing)
          Text(countdownCaption(phase))
            .font(.system(size: 11, weight: .medium))
            .foregroundStyle(Palette.creamSoft)
        }
      }

      HStack(spacing: 8) {
        CompletionBadge(state: state)
        PlaceHint(text: state.placeHint)
        Spacer(minLength: 0)
        if phase == .upcoming {
          Text(state.graceMinutesLabel)
            .font(.system(size: 11, weight: .medium))
            .foregroundStyle(Palette.creamSoft)
        }
      }

      GraceProgressBar(state: state, phase: phase)
    }
    .padding(16)
    .widgetURL(destinationURL(context, phase: phase))
  }
}

// MARK: - Widget

struct CheckpointLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: CheckpointActivityAttributes.self) { context in
      LockScreenBanner(context: context)
        .activityBackgroundTint(Palette.espresso.opacity(0.94))
        .activitySystemActionForegroundColor(Palette.cream)
    } dynamicIsland: { context in
      let state = context.state
      let phase = state.phase()

      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          AlarmGlyph(size: 40, isClosed: phase == .closed)
            .padding(.leading, 4)
        }

        // Priority keeps the countdown from being squeezed to "…" by the title.
        DynamicIslandExpandedRegion(.trailing, priority: 1) {
          VStack(alignment: .trailing, spacing: 0) {
            CountdownText(state: state, phase: phase)
              .font(.system(size: 28, weight: .semibold, design: .rounded))
              .foregroundStyle(Palette.cream)
              .lineLimit(1)
              .multilineTextAlignment(.trailing)
              .frame(width: 84, alignment: .trailing)
            Text(countdownCaption(phase))
              .font(.system(size: 11, weight: .medium))
              .foregroundStyle(Palette.creamSoft)
              .lineLimit(1)
              .fixedSize()
          }
          .padding(.trailing, 4)
        }

        DynamicIslandExpandedRegion(.center) {
          VStack(alignment: .leading, spacing: 2) {
            Text(phaseCaption(phase))
              .font(.system(size: 10, weight: .bold))
              .tracking(0.8)
              .foregroundStyle(Palette.terracottaGlow)
            Text(state.title)
              .font(.system(size: 16, weight: .semibold))
              .foregroundStyle(Palette.cream)
              .lineLimit(2)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }

        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
              CompletionBadge(state: state)
              PlaceHint(text: state.placeHint)
              Spacer(minLength: 0)
            }
            GraceProgressBar(state: state, phase: phase)
          }
          .padding(.horizontal, 4)
          .padding(.top, 4)
        }
      } compactLeading: {
        Image(systemName: "alarm.fill")
          .font(.system(size: 14, weight: .semibold))
          .foregroundStyle(Palette.terracotta)
          .accessibilityLabel(state.title)
      } compactTrailing: {
        CountdownText(state: state, phase: phase)
          .font(.system(size: 14, weight: .semibold, design: .rounded))
          .foregroundStyle(phase == .live ? Palette.terracottaGlow : Palette.cream)
          .multilineTextAlignment(.trailing)
          .frame(width: 44, alignment: .trailing)
      } minimal: {
        Image(systemName: "alarm.fill")
          .font(.system(size: 13, weight: .semibold))
          .foregroundStyle(Palette.terracotta)
          .accessibilityLabel(state.title)
      }
      .widgetURL(destinationURL(context, phase: phase))
      .keylineTint(Palette.terracotta)
    }
  }
}
