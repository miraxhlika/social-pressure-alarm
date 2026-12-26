import SwiftUI
import WidgetKit

// MARK: - Backgrounds

private extension View {
  /// iOS 17 draws the background edge to edge and adds content margins;
  /// iOS 16 needs both done by hand.
  @ViewBuilder
  func dialBackground(_ color: Color) -> some View {
    if #available(iOS 17.0, *) {
      containerBackground(for: .widget) { color }
    } else {
      padding(16).background(color)
    }
  }

  @ViewBuilder
  func accessoryBackground() -> some View {
    if #available(iOS 17.0, *) {
      containerBackground(for: .widget) { Color.clear }
    } else {
      self
    }
  }
}

// MARK: - Clock formatting

/// "07:00" in 24-hour locales; "7:00" + "AM" in 12-hour locales, so the
/// numerals stay large and the period can sit small beside them.
private struct ClockParts {
  let time: String
  let period: String?

  init(_ date: Date, locale: Locale = .current) {
    let template = DateFormatter.dateFormat(fromTemplate: "j", options: 0, locale: locale) ?? "HH"
    let usesPeriod = template.contains("a")
    let formatter = DateFormatter()
    formatter.locale = locale

    if usesPeriod {
      formatter.dateFormat = "h:mm"
      time = formatter.string(from: date)
      formatter.dateFormat = "a"
      period = formatter.string(from: date)
    } else {
      formatter.dateFormat = "HH:mm"
      time = formatter.string(from: date)
      period = nil
    }
  }
}

/// "Today", "Tomorrow", or a short weekday, for checkpoints that aren't today.
private func dayCaption(for date: Date, relativeTo now: Date) -> String? {
  let calendar = Calendar.current
  if calendar.isDate(date, inSameDayAs: now) {
    return nil
  }
  if let tomorrow = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(date, inSameDayAs: tomorrow) {
    return "Tomorrow"
  }
  let formatter = DateFormatter()
  formatter.setLocalizedDateFormatFromTemplate("EEE")
  return formatter.string(from: date)
}

// MARK: - Building blocks

private struct Caption: View {
  let text: String
  let palette: DialPalette

  var body: some View {
    Text(text)
      .font(.system(size: 13, weight: .medium))
      .foregroundStyle(palette.inkSoft)
      .lineLimit(1)
      .minimumScaleFactor(0.8)
  }
}

private struct ClockText: View {
  let date: Date
  let size: CGFloat
  let palette: DialPalette

  var body: some View {
    let parts = ClockParts(date)

    HStack(alignment: .firstTextBaseline, spacing: 3) {
      Text(parts.time)
        .font(Numerals.light(size))
        .foregroundStyle(palette.ink)
      if let period = parts.period {
        Text(period)
          .font(.system(size: max(12, size * 0.28), weight: .medium))
          .foregroundStyle(palette.inkSoft)
      }
    }
    .lineLimit(1)
    .minimumScaleFactor(0.6)
  }
}

/// "Due in 2 hr, 5 min" while upcoming; "Closes in 4:12" while the window is open.
private struct CountdownLine: View {
  let checkpoint: ResolvedCheckpoint
  let phase: ResolvedCheckpoint.Phase
  let palette: DialPalette

  var body: some View {
    HStack(spacing: 4) {
      Text(phase == .ringing ? "Closes in" : "Due in")
        .foregroundStyle(palette.inkSoft)
      Text(phase == .ringing ? checkpoint.deadline : checkpoint.firesAt, style: phase == .ringing ? .timer : .relative)
        .monospacedDigit()
        .foregroundStyle(palette.accent)
    }
    .font(.system(size: 13, weight: .medium))
    .lineLimit(1)
    .minimumScaleFactor(0.8)
  }
}

/// "Next today", "Next tomorrow" or "Next Mon" before it rings.
private func captionText(_ entry: CheckpointWidgetEntry) -> String {
  guard let checkpoint = entry.checkpoint else {
    return "Checkpoint"
  }
  if entry.phase == .ringing {
    return "Check in now"
  }
  guard let day = dayCaption(for: checkpoint.firesAt, relativeTo: entry.date) else {
    return "Next today"
  }
  return day == "Tomorrow" ? "Next tomorrow" : "Next \(day)"
}

private struct EmptyCheckpointMessage: View {
  let palette: DialPalette

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text("Nothing set")
        .font(.system(size: 20, weight: .semibold))
        .foregroundStyle(palette.ink)
      Text("Tap to add a checkpoint")
        .font(.system(size: 13))
        .foregroundStyle(palette.inkSoft)
        .lineLimit(2)
    }
    .accessibilityElement(children: .combine)
  }
}

// MARK: - Home Screen: small

private struct SmallCheckpointView: View {
  let entry: CheckpointWidgetEntry
  let palette: DialPalette

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .top) {
        Caption(text: captionText(entry), palette: palette)
        Spacer(minLength: 4)
        CheckpointDial(
          firesAt: entry.checkpoint?.firesAt,
          isLit: entry.phase == .ringing,
          size: 38,
          palette: palette
        )
      }

      Spacer(minLength: 0)

      if let checkpoint = entry.checkpoint {
        ClockText(date: checkpoint.firesAt, size: 52, palette: palette)
        Text(checkpoint.label)
          .font(.system(size: 15, weight: .medium))
          .foregroundStyle(palette.ink)
          .lineLimit(1)
        if let days = entry.daysKept {
          Text(days.text)
            .font(.system(size: 13))
            .monospacedDigit()
            .foregroundStyle(palette.inkSoft)
            .accessibilityLabel(days.spokenText)
        }
      } else {
        EmptyCheckpointMessage(palette: palette)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

// MARK: - Home Screen: medium

private struct MediumCheckpointView: View {
  let entry: CheckpointWidgetEntry
  let palette: DialPalette

  var body: some View {
    HStack(alignment: .center, spacing: 16) {
      VStack(alignment: .leading, spacing: 0) {
        Caption(text: captionText(entry), palette: palette)

        Spacer(minLength: 0)

        if let checkpoint = entry.checkpoint, let phase = entry.phase {
          ClockText(date: checkpoint.firesAt, size: 60, palette: palette)
          Text(checkpoint.label)
            .font(.system(size: 16, weight: .medium))
            .foregroundStyle(palette.ink)
            .lineLimit(1)
          if let place = checkpoint.placeObject, !place.isEmpty {
            Text(place)
              .font(.system(size: 13))
              .foregroundStyle(palette.inkSoft)
              .lineLimit(1)
          }
          CountdownLine(checkpoint: checkpoint, phase: phase, palette: palette)
            .padding(.top, 2)
        } else {
          EmptyCheckpointMessage(palette: palette)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)

      VStack(spacing: 4) {
        ZStack {
          CheckpointDial(
            firesAt: entry.checkpoint?.firesAt,
            isLit: entry.phase == .ringing,
            size: 112,
            palette: palette
          )
          VStack(spacing: -1) {
            Text("\(entry.todayClearedCount)")
              .font(Numerals.light(34))
              .foregroundStyle(palette.ink)
            Text(entry.todayTotalCount > 0 ? "of \(entry.todayTotalCount)" : "due")
              .font(.system(size: 12))
              .monospacedDigit()
              .foregroundStyle(palette.inkSoft)
          }
        }
        if let days = entry.daysKept {
          Text(days.text)
            .font(.system(size: 13))
            .monospacedDigit()
            .foregroundStyle(palette.inkSoft)
            .lineLimit(1)
        }
      }
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(
        ["\(entry.todayClearedCount) of \(entry.todayTotalCount) cleared today.", entry.daysKept?.spokenText]
          .compactMap { $0 }
          .joined(separator: " ")
      )
    }
  }
}

// MARK: - Lock Screen

private struct RectangularCheckpointView: View {
  let entry: CheckpointWidgetEntry

  var body: some View {
    HStack(spacing: 8) {
      ZStack {
        AccessoryDial(entry: entry, size: 50)
        if entry.todayTotalCount > 0 {
          Text("\(entry.todayClearedCount)/\(entry.todayTotalCount)")
            .font(Numerals.medium(15))
            .minimumScaleFactor(0.6)
            .lineLimit(1)
            .frame(width: 26)
            .accessibilityLabel("\(entry.todayClearedCount) of \(entry.todayTotalCount) cleared today")
        }
      }

      VStack(alignment: .leading, spacing: 0) {
        if let checkpoint = entry.checkpoint {
          let parts = ClockParts(checkpoint.firesAt)

          HStack(alignment: .firstTextBaseline, spacing: 3) {
            Text(parts.time)
              .font(Numerals.medium(25))
            if let period = parts.period {
              Text(period)
                .font(.system(size: 12, weight: .medium))
            }
          }
          Text(checkpoint.label)
            .font(.system(size: 14, weight: .semibold))
          Text(entry.phase == .ringing ? "Check in now" : entry.daysKept?.text ?? captionText(entry))
            .font(.system(size: 12, weight: .medium))
            .monospacedDigit()
            .foregroundStyle(.secondary)
        } else {
          Text("Nothing set")
            .font(.system(size: 15, weight: .semibold))
          Text(entry.daysKept?.text ?? "Tap to add one")
            .font(.system(size: 13, weight: .medium))
            .foregroundStyle(.secondary)
        }
      }
      .lineLimit(1)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

/// One color, so it takes the tint of the Lock Screen.
private struct AccessoryDial: View {
  let entry: CheckpointWidgetEntry
  let size: CGFloat

  var body: some View {
    CheckpointDial(
      firesAt: entry.checkpoint?.firesAt,
      isLit: entry.phase == .ringing,
      size: size,
      ink: .primary,
      track: .primary.opacity(0.5),
      lume: .primary,
      lumeEdge: .primary,
      hasShortTicks: true
    )
    .widgetAccentable()
  }
}

private struct CircularCheckpointView: View {
  let entry: CheckpointWidgetEntry

  var body: some View {
    GeometryReader { proxy in
      let size = min(proxy.size.width, proxy.size.height)

      ZStack {
        AccessoryWidgetBackground()
          .clipShape(Circle())
        AccessoryDial(entry: entry, size: size - 2)

        if let checkpoint = entry.checkpoint {
          VStack(spacing: 0) {
            Text(ClockParts(checkpoint.firesAt).time)
              .font(Numerals.medium(size * 0.21))
              .minimumScaleFactor(0.6)
              .lineLimit(1)
            if let days = entry.daysKept {
              // Spelled out, because "5/7" beside a time reads as a date.
              Text("\(days.kept) of \(days.counted)")
                .font(.system(size: size * 0.14, weight: .medium))
                .monospacedDigit()
                .minimumScaleFactor(0.7)
                .lineLimit(1)
            }
          }
          .frame(width: size * 0.48)
        } else {
          Image(systemName: "plus")
            .font(.system(size: size * 0.25, weight: .medium))
        }
      }
      .frame(width: proxy.size.width, height: proxy.size.height)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(circularAccessibilityLabel)
  }

  private var circularAccessibilityLabel: String {
    guard let checkpoint = entry.checkpoint else {
      return "No checkpoint set. Tap to add one."
    }
    let parts = ClockParts(checkpoint.firesAt)
    let time = [parts.time, parts.period].compactMap { $0 }.joined(separator: " ")
    return ["\(checkpoint.label) at \(time).", entry.daysKept?.spokenText].compactMap { $0 }.joined(separator: " ")
  }
}

// MARK: - Entry views

private struct HomeCheckpointEntryView: View {
  let entry: CheckpointWidgetEntry
  @Environment(\.widgetFamily) private var family
  @Environment(\.colorScheme) private var colorScheme

  var body: some View {
    let palette = DialPalette(colorScheme)

    Group {
      switch family {
      case .systemMedium:
        MediumCheckpointView(entry: entry, palette: palette)
      default:
        SmallCheckpointView(entry: entry, palette: palette)
      }
    }
    .dialBackground(palette.face)
    .widgetURL(entry.url)
  }
}

private struct LockScreenCheckpointEntryView: View {
  let entry: CheckpointWidgetEntry
  @Environment(\.widgetFamily) private var family

  var body: some View {
    Group {
      switch family {
      case .accessoryCircular:
        CircularCheckpointView(entry: entry)
      default:
        RectangularCheckpointView(entry: entry)
      }
    }
    .accessoryBackground()
    .widgetURL(entry.url)
  }
}

// MARK: - Widgets

struct CheckpointHomeWidget: Widget {
  let kind = "CheckpointHomeWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: CheckpointTimelineProvider()) { entry in
      HomeCheckpointEntryView(entry: entry)
    }
    .configurationDisplayName("Next Checkpoint")
    .description("Your next checkpoint, today's check-ins, and your last 7 days.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

struct CheckpointLockScreenWidget: Widget {
  let kind = "CheckpointLockScreenWidget"

  var body: some WidgetConfiguration {
    StaticConfiguration(kind: kind, provider: CheckpointTimelineProvider()) { entry in
      LockScreenCheckpointEntryView(entry: entry)
    }
    .configurationDisplayName("Checkpoint")
    .description("Your next checkpoint and your last 7 days.")
    .supportedFamilies([.accessoryRectangular, .accessoryCircular])
  }
}
