import ActivityKit
import SwiftUI
import WidgetKit

/// Always the dark dial: it sits on the Lock Screen wallpaper and the black Dynamic Island.
private let dial = DialPalette.tropical

// MARK: - Phase

/// Live Activities have no timeline, so the widget works out its phase from
/// the clock each time it renders. The app sets one stale date, at which the
/// system re-renders: `firesAt`, or `deadline` once `firesAt` is near or past.
private enum CheckpointPhase {
  case upcoming
  /// Due so soon that the re-render at `firesAt` may come late. Everything
  /// shown here has to stay true on both sides of `firesAt`.
  case imminent
  case live
  case closed
}

/// iOS marks an activity stale no sooner than this after its last update.
/// CheckpointLiveActivityModule.swift picks the stale date by the same rule.
private let minimumStaleDelay: TimeInterval = 2 * 60

private extension CheckpointActivityAttributes.ContentState {
  func phase(at now: Date = Date()) -> CheckpointPhase {
    if now < firesAt {
      return firesAt.timeIntervalSince(now) > minimumStaleDelay ? .upcoming : .imminent
    }
    return now < deadline ? .live : .closed
  }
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
    case .imminent, .live:
      // Holds at the full window until `firesAt`, then counts down by itself.
      Text(timerInterval: state.firesAt...state.deadline, countsDown: true, showsHours: false)
    case .closed:
      Text("0:00")
    }
  }
}

/// Where in the day this checkpoint sits. Its index is lit while the window is open.
private struct ActivityDial: View {
  let state: CheckpointActivityAttributes.ContentState
  let phase: CheckpointPhase
  let size: CGFloat

  var body: some View {
    CheckpointDial(
      firesAt: state.firesAt,
      isLit: phase == .live || phase == .imminent,
      size: size,
      palette: dial
    )
  }
}

/// How to finish, and where: "QR Scan, Bathroom cabinet".
private struct FinishLine: View {
  let state: CheckpointActivityAttributes.ContentState

  var body: some View {
    Text(state.placeHint.isEmpty ? state.badgeLabel : "\(state.badgeLabel), \(state.placeHint)")
      .font(.system(size: 13))
      .foregroundStyle(dial.inkSoft)
      .lineLimit(1)
  }
}

/// What is left of the window. The system animates it natively while live.
private struct GraceProgressBar: View {
  let state: CheckpointActivityAttributes.ContentState
  let phase: CheckpointPhase

  var body: some View {
    Group {
      switch phase {
      case .imminent, .live:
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
    .tint(dial.lume)
    .background(Capsule().fill(dial.line))
    .frame(height: 4)
  }
}

/// Names fixed times, so the text stays true if a re-render comes late or, as
/// after `deadline` with the app closed, never comes.
private struct PhaseCaption: View {
  let state: CheckpointActivityAttributes.ContentState
  let phase: CheckpointPhase

  var body: some View {
    switch phase {
    case .upcoming:
      Text("Checkpoint")
    case .imminent:
      Text("Due \(state.firesAt, style: .time)")
    case .live:
      Text("Window \(state.firesAt, style: .time) to \(state.deadline, style: .time)")
        .lineLimit(1)
        .minimumScaleFactor(0.75)
    case .closed:
      Text("Window closed")
    }
  }
}

private struct CountdownCaption: View {
  let state: CheckpointActivityAttributes.ContentState
  let phase: CheckpointPhase

  var body: some View {
    switch phase {
    case .upcoming:
      Text("Until due")
    case .imminent:
      Text("Closes \(state.deadline, style: .time)")
    case .live:
      Text("Time left")
    case .closed:
      Text("Open to log")
    }
  }
}

/// Both ends of the window. `imminent` names the same two times in its captions.
/// They are fixed times, so they hold even when iOS never redraws the activity.
private struct WindowTimes: View {
  let state: CheckpointActivityAttributes.ContentState
  let phase: CheckpointPhase

  var body: some View {
    if phase == .upcoming {
      Text("Due \(state.firesAt, style: .time), closes \(state.deadline, style: .time)")
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(dial.inkSoft)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }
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
        ActivityDial(state: state, phase: phase, size: 52)

        VStack(alignment: .leading, spacing: 3) {
          PhaseCaption(state: state, phase: phase)
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(dial.lume)
          Text(state.title)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(dial.ink)
            .lineLimit(1)
          WindowTimes(state: state, phase: phase)
        }

        Spacer(minLength: 8)

        VStack(alignment: .trailing, spacing: 1) {
          CountdownText(state: state, phase: phase)
            .font(Numerals.light(42))
            .foregroundStyle(phase == .closed ? dial.inkSoft : dial.ink)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .multilineTextAlignment(.trailing)
            // Wide enough for 29:59. Anything narrower loses the seconds to "…".
            .frame(maxWidth: 98, alignment: .trailing)
          CountdownCaption(state: state, phase: phase)
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(dial.inkSoft)
        }
      }

      if phase != .closed {
        FinishLine(state: state)
      }

      GraceProgressBar(state: state, phase: phase)
    }
    .padding(16)
    .widgetURL(URL(string: context.attributes.ringingURL))
  }
}

// MARK: - Widget

struct CheckpointLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: CheckpointActivityAttributes.self) { context in
      LockScreenBanner(context: context)
        .activityBackgroundTint(dial.face.opacity(0.94))
        .activitySystemActionForegroundColor(dial.ink)
    } dynamicIsland: { context in
      let state = context.state
      let phase = state.phase()

      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          ActivityDial(state: state, phase: phase, size: 46)
            .padding(.leading, 4)
        }

        // Priority keeps the countdown from being squeezed to "…" by the title.
        DynamicIslandExpandedRegion(.trailing, priority: 1) {
          VStack(alignment: .trailing, spacing: 0) {
            CountdownText(state: state, phase: phase)
              .font(Numerals.light(36))
              .foregroundStyle(dial.ink)
              .lineLimit(1)
              .multilineTextAlignment(.trailing)
              .frame(width: 84, alignment: .trailing)
            CountdownCaption(state: state, phase: phase)
              .font(.system(size: 12, weight: .medium))
              .foregroundStyle(dial.inkSoft)
              .lineLimit(1)
              .fixedSize()
          }
          .padding(.trailing, 4)
        }

        DynamicIslandExpandedRegion(.center) {
          VStack(alignment: .leading, spacing: 2) {
            PhaseCaption(state: state, phase: phase)
              .font(.system(size: 12, weight: .medium))
              .foregroundStyle(dial.lume)
            Text(state.title)
              .font(.system(size: 16, weight: .semibold))
              .foregroundStyle(dial.ink)
              .lineLimit(phase == .upcoming ? 1 : 2)
            WindowTimes(state: state, phase: phase)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }

        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 8) {
            if phase != .closed {
              FinishLine(state: state)
            }
            GraceProgressBar(state: state, phase: phase)
          }
          .padding(.horizontal, 4)
          .padding(.top, 4)
        }
      } compactLeading: {
        ActivityDial(state: state, phase: phase, size: 24)
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(state.title)
      } compactTrailing: {
        // ActivityKit may keep the same view across firesAt, so before it this
        // names the deadline. The countdown ends at 0:00 without a refresh.
        let clock = state.deadline.formatted(
          date: .omitted,
          time: Calendar.current.component(.second, from: state.deadline) == 0 ? .shortened : .standard
        )
        Group {
          if phase == .closed {
            Text("Closed")
          } else if phase == .live {
            // A timer takes all the width it is offered, so it needs a fixed one.
            CountdownText(state: state, phase: phase)
              .multilineTextAlignment(.trailing)
              .frame(width: 52, alignment: .trailing)
          } else {
            Text("By \(clock)")
              .accessibilityLabel("Check in by \(clock)")
          }
        }
        .font(.system(size: 14, weight: .semibold))
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.72)
        .foregroundStyle(phase == .live ? dial.lume : dial.ink)
        .frame(maxWidth: 84, alignment: .trailing)
      } minimal: {
        ActivityDial(state: state, phase: phase, size: 24)
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(state.title)
      }
      .widgetURL(URL(string: context.attributes.ringingURL))
      .keylineTint(dial.lume)
    }
  }
}
