import SwiftUI
import WidgetKit

// MARK: - Paper palette

/// Warm cream (light) and espresso (dark) paper, with a terracotta accent.
private struct PaperPalette {
  let paper: Color
  let ink: Color
  let inkSoft: Color
  let rule: Color
  let accent: Color
  let accentText: Color
  let accentSurface: Color
  let track: Color

  init(_ scheme: ColorScheme) {
    let terracotta = Color(hex: 0xC45735)

    if scheme == .dark {
      paper = Color(hex: 0x161210)
      ink = Color(hex: 0xFAF2E6)
      inkSoft = Color(hex: 0xCCBEB1)
      rule = Color(hex: 0xFAF2E6).opacity(0.12)
      accent = terracotta
      // Lighter terracotta keeps small text readable on espresso.
      accentText = Color(hex: 0xEDAB82)
      accentSurface = terracotta.opacity(0.22)
      track = Color(hex: 0xFAF2E6).opacity(0.12)
    } else {
      paper = Color(hex: 0xFEF4E8)
      ink = Color(hex: 0x30261F)
      inkSoft = Color(hex: 0x67584C)
      rule = Color(hex: 0x30261F).opacity(0.12)
      accent = terracotta
      accentText = Color(hex: 0xA4462A)
      accentSurface = terracotta.opacity(0.14)
      track = Color(hex: 0x30261F).opacity(0.1)
    }
  }
}

private extension Color {
  init(hex: UInt32) {
    self.init(
      red: Double((hex >> 16) & 0xFF) / 255,
      green: Double((hex >> 8) & 0xFF) / 255,
      blue: Double(hex & 0xFF) / 255
    )
  }
}

private extension View {
  /// iOS 17 draws the background edge to edge and adds content margins;
  /// iOS 16 needs both done by hand.
  @ViewBuilder
  func paperBackground(_ color: Color) -> some View {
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

private struct Eyebrow: View {
  let text: String
  let palette: PaperPalette

  var body: some View {
    Text(text)
      .font(.system(size: 10, weight: .bold))
      .tracking(1.1)
      .foregroundStyle(palette.accentText)
      .lineLimit(1)
  }
}

private struct ClockText: View {
  let date: Date
  let size: CGFloat
  let palette: PaperPalette

  var body: some View {
    let parts = ClockParts(date)

    HStack(alignment: .firstTextBaseline, spacing: 3) {
      Text(parts.time)
        .font(.system(size: size, weight: .semibold, design: .rounded))
        .monospacedDigit()
        .foregroundStyle(palette.ink)
      if let period = parts.period {
        Text(period)
          .font(.system(size: size * 0.36, weight: .semibold, design: .rounded))
          .foregroundStyle(palette.inkSoft)
      }
    }
    .lineLimit(1)
    .minimumScaleFactor(0.7)
  }
}

private struct StreakPill: View {
  let streak: Int
  let palette: PaperPalette

  var body: some View {
    Text("🔥 \(streak)")
      .font(.system(size: 12, weight: .semibold, design: .rounded))
      .monospacedDigit()
      .foregroundStyle(palette.accentText)
      .padding(.horizontal, 8)
      .padding(.vertical, 3)
      .background(Capsule().fill(palette.accentSurface))
      .accessibilityLabel("\(streak) clear streak")
  }
}

private struct TodayProgressBar: View {
  let cleared: Int
  let total: Int
  let palette: PaperPalette

  var body: some View {
    GeometryReader { proxy in
      let fraction = total > 0 ? min(1, CGFloat(cleared) / CGFloat(total)) : 0
      ZStack(alignment: .leading) {
        Capsule().fill(palette.track)
        Capsule()
          .fill(palette.accent)
          .frame(width: max(fraction > 0 ? 6 : 0, proxy.size.width * fraction))
      }
    }
    .frame(height: 5)
    .accessibilityHidden(true)
  }
}

/// "Rings in 2 hr, 5 min" while upcoming; "Closes in 4:12" while ringing.
private struct CountdownLine: View {
  let checkpoint: ResolvedCheckpoint
  let phase: ResolvedCheckpoint.Phase
  let palette: PaperPalette

  var body: some View {
    HStack(spacing: 4) {
      Text(phase == .ringing ? "Closes in" : "Rings in")
        .foregroundStyle(palette.inkSoft)
      Text(phase == .ringing ? checkpoint.deadline : checkpoint.firesAt, style: phase == .ringing ? .timer : .relative)
        .monospacedDigit()
        .foregroundStyle(phase == .ringing ? palette.accentText : palette.ink)
    }
    .font(.system(size: 12, weight: .medium))
    .lineLimit(1)
  }
}

private func eyebrowText(_ phase: ResolvedCheckpoint.Phase?) -> String {
  phase == .ringing ? "CHECK IN NOW" : "NEXT CHECKPOINT"
}

private struct EmptyCheckpointMessage: View {
  let palette: PaperPalette

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Image(systemName: "alarm")
        .font(.system(size: 22, weight: .semibold))
        .foregroundStyle(palette.accent)
        .padding(.bottom, 2)
      Text("No checkpoint set")
        .font(.system(size: 15, weight: .semibold))
        .foregroundStyle(palette.ink)
        .lineLimit(2)
      Text("Tap to schedule")
        .font(.system(size: 12, weight: .medium))
        .foregroundStyle(palette.accentText)
    }
    .accessibilityElement(children: .combine)
  }
}

// MARK: - Home Screen: small

private struct SmallCheckpointView: View {
  let entry: CheckpointWidgetEntry
  let palette: PaperPalette

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Eyebrow(text: eyebrowText(entry.phase), palette: palette)

      Spacer(minLength: 6)

      if let checkpoint = entry.checkpoint {
        if let day = dayCaption(for: checkpoint.firesAt, relativeTo: entry.date) {
          Text(day)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(palette.inkSoft)
        }
        ClockText(date: checkpoint.firesAt, size: 36, palette: palette)
        Text(checkpoint.label)
          .font(.system(size: 13, weight: .semibold))
          .foregroundStyle(palette.ink)
          .lineLimit(2)
          .padding(.top, 2)
      } else {
        EmptyCheckpointMessage(palette: palette)
      }

      Spacer(minLength: 6)

      if entry.currentStreak > 0 {
        StreakPill(streak: entry.currentStreak, palette: palette)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
  }
}

// MARK: - Home Screen: medium

private struct MediumCheckpointView: View {
  let entry: CheckpointWidgetEntry
  let palette: PaperPalette

  var body: some View {
    HStack(alignment: .top, spacing: 14) {
      VStack(alignment: .leading, spacing: 0) {
        Eyebrow(text: eyebrowText(entry.phase), palette: palette)

        Spacer(minLength: 4)

        if let checkpoint = entry.checkpoint, let phase = entry.phase {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            ClockText(date: checkpoint.firesAt, size: 34, palette: palette)
            if let day = dayCaption(for: checkpoint.firesAt, relativeTo: entry.date) {
              Text(day)
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(palette.inkSoft)
            }
          }
          Text(checkpoint.label)
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(palette.ink)
            .lineLimit(1)
          if let place = checkpoint.placeObject, !place.isEmpty {
            Label(place, systemImage: "mappin")
              .font(.system(size: 11, weight: .medium))
              .foregroundStyle(palette.inkSoft)
              .lineLimit(1)
              .labelStyle(CompactLabelStyle())
          }

          Spacer(minLength: 4)

          CountdownLine(checkpoint: checkpoint, phase: phase, palette: palette)
        } else {
          EmptyCheckpointMessage(palette: palette)
          Spacer(minLength: 0)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)

      Rectangle()
        .fill(palette.rule)
        .frame(width: 1)

      VStack(alignment: .leading, spacing: 0) {
        Eyebrow(text: "TODAY", palette: palette)

        Spacer(minLength: 4)

        if entry.todayTotalCount > 0 {
          HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text("\(entry.todayClearedCount)")
              .font(.system(size: 26, weight: .semibold, design: .rounded))
              .foregroundStyle(palette.ink)
            Text("of \(entry.todayTotalCount)")
              .font(.system(size: 14, weight: .semibold, design: .rounded))
              .foregroundStyle(palette.inkSoft)
          }
          .monospacedDigit()
          Text("cleared")
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(palette.inkSoft)
          TodayProgressBar(cleared: entry.todayClearedCount, total: entry.todayTotalCount, palette: palette)
            .padding(.top, 6)
        } else {
          Text("Nothing due")
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(palette.ink)
          Text("today")
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(palette.inkSoft)
        }

        Spacer(minLength: 4)

        StreakPill(streak: entry.currentStreak, palette: palette)
      }
      .frame(width: 96, alignment: .topLeading)
      .frame(maxHeight: .infinity, alignment: .topLeading)
      .accessibilityElement(children: .combine)
      .accessibilityLabel(
        "\(entry.todayClearedCount) of \(entry.todayTotalCount) cleared today. \(entry.currentStreak) clear streak."
      )
    }
  }
}

private struct CompactLabelStyle: LabelStyle {
  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: 3) {
      configuration.icon
      configuration.title
    }
  }
}

// MARK: - Lock Screen

private struct RectangularCheckpointView: View {
  let entry: CheckpointWidgetEntry

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      if let checkpoint = entry.checkpoint {
        let parts = ClockParts(checkpoint.firesAt)

        HStack(alignment: .firstTextBaseline, spacing: 4) {
          Image(systemName: entry.phase == .ringing ? "bell.fill" : "alarm.fill")
            .font(.system(size: 13, weight: .semibold))
            .widgetAccentable()
          Text(parts.time)
            .font(.system(size: 22, weight: .bold, design: .rounded))
            .monospacedDigit()
          if let period = parts.period {
            Text(period)
              .font(.system(size: 11, weight: .bold, design: .rounded))
          }
          Spacer(minLength: 0)
          StreakGlyph(streak: entry.currentStreak)
        }
        .lineLimit(1)

        Text(checkpoint.label)
          .font(.system(size: 14, weight: .semibold))
          .lineLimit(1)

        if entry.phase == .ringing {
          Text("Check in now")
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(.secondary)
        } else if entry.todayTotalCount > 0 {
          Text("\(entry.todayClearedCount) of \(entry.todayTotalCount) cleared today")
            .font(.system(size: 12, weight: .medium))
            .monospacedDigit()
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
      } else {
        HStack(spacing: 4) {
          Image(systemName: "alarm")
            .font(.system(size: 13, weight: .semibold))
            .widgetAccentable()
          Text("No checkpoint set")
            .font(.system(size: 15, weight: .semibold))
        }
        Text("Tap to schedule")
          .font(.system(size: 13, weight: .medium))
          .foregroundStyle(.secondary)
        if entry.currentStreak > 0 {
          StreakGlyph(streak: entry.currentStreak)
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

/// Monochrome flame + count: emoji don't tint with the Lock Screen.
private struct StreakGlyph: View {
  let streak: Int

  var body: some View {
    HStack(spacing: 2) {
      Image(systemName: "flame.fill")
        .widgetAccentable()
      Text("\(streak)")
        .monospacedDigit()
    }
    .font(.system(size: 12, weight: .bold, design: .rounded))
    .accessibilityLabel("\(streak) clear streak")
  }
}

private struct CircularCheckpointView: View {
  let entry: CheckpointWidgetEntry

  var body: some View {
    ZStack {
      AccessoryWidgetBackground()

      VStack(spacing: 0) {
        if let checkpoint = entry.checkpoint {
          Image(systemName: entry.phase == .ringing ? "bell.fill" : "alarm.fill")
            .font(.system(size: 11, weight: .semibold))
            .widgetAccentable()
          Text(ClockParts(checkpoint.firesAt).time)
            .font(.system(size: 17, weight: .bold, design: .rounded))
            .monospacedDigit()
            .minimumScaleFactor(0.6)
            .lineLimit(1)
          HStack(spacing: 1) {
            Image(systemName: "flame.fill")
              .widgetAccentable()
            Text("\(entry.currentStreak)")
              .monospacedDigit()
          }
          .font(.system(size: 10, weight: .bold, design: .rounded))
        } else {
          Image(systemName: "alarm")
            .font(.system(size: 18, weight: .semibold))
            .widgetAccentable()
          Text("Set")
            .font(.system(size: 11, weight: .semibold))
        }
      }
      .padding(.horizontal, 4)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(circularAccessibilityLabel)
  }

  private var circularAccessibilityLabel: String {
    guard let checkpoint = entry.checkpoint else {
      return "No checkpoint set. Tap to schedule."
    }
    let parts = ClockParts(checkpoint.firesAt)
    let time = [parts.time, parts.period].compactMap { $0 }.joined(separator: " ")
    return "\(checkpoint.label) at \(time). \(entry.currentStreak) clear streak."
  }
}

// MARK: - Entry views

private struct HomeCheckpointEntryView: View {
  let entry: CheckpointWidgetEntry
  @Environment(\.widgetFamily) private var family
  @Environment(\.colorScheme) private var colorScheme

  var body: some View {
    let palette = PaperPalette(colorScheme)

    Group {
      switch family {
      case .systemMedium:
        MediumCheckpointView(entry: entry, palette: palette)
      default:
        SmallCheckpointView(entry: entry, palette: palette)
      }
    }
    .paperBackground(palette.paper)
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
    .description("Your next checkpoint, today's clears, and your streak.")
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
    .description("Next checkpoint time and streak at a glance.")
    .supportedFamilies([.accessoryRectangular, .accessoryCircular])
  }
}
