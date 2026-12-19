import SwiftUI

// The app's dial, drawn for the widgets. The shapes follow components/ui/day-dial.tsx and plot.tsx,
// and the colors follow constants/theme.ts.

extension Color {
  init(hex: UInt32) {
    self.init(
      red: Double((hex >> 16) & 0xFF) / 255,
      green: Double((hex >> 8) & 0xFF) / 255,
      blue: Double(hex & 0xFF) / 255
    )
  }
}

/// One dial per color scheme: white in light, graphite in dark.
struct DialPalette {
  let face: Color
  let ink: Color
  let inkSoft: Color
  let line: Color
  let track: Color
  let trackStrong: Color
  /// Time running out. Blue in both.
  let accent: Color
  let lume: Color
  let lumeEdge: Color
  /// Outline of a mark that is not lit. Lume is kept for now and for done.
  let indexEdge: Color

  static let silver = DialPalette(
    face: Color(hex: 0xF2F3F5),
    ink: Color(hex: 0x15171A),
    inkSoft: Color(hex: 0x4C5057),
    line: Color(hex: 0x15171A).opacity(0.11),
    track: Color(hex: 0xB7BBC2),
    trackStrong: Color(hex: 0x737880),
    accent: Color(hex: 0x0A5BC4),
    lume: Color(hex: 0x8BE3B6),
    lumeEdge: Color(hex: 0x0B5A39),
    indexEdge: Color(hex: 0x15171A)
  )

  static let tropical = DialPalette(
    face: Color(hex: 0x0F1012),
    ink: Color(hex: 0xF2F3F5),
    inkSoft: Color(hex: 0xB0B4BB),
    line: Color(hex: 0xF2F3F5).opacity(0.12),
    track: Color(hex: 0x4A4E55),
    trackStrong: Color(hex: 0x9A9FA8),
    accent: Color(hex: 0x5AA8FF),
    lume: Color(hex: 0x52DDA0),
    lumeEdge: Color(hex: 0x52DDA0),
    indexEdge: Color(hex: 0x9A9FA8)
  )

  init(_ scheme: ColorScheme) {
    self = scheme == .dark ? .tropical : .silver
  }

  private init(
    face: Color, ink: Color, inkSoft: Color, line: Color, track: Color, trackStrong: Color,
    accent: Color, lume: Color, lumeEdge: Color, indexEdge: Color
  ) {
    self.face = face
    self.ink = ink
    self.inkSoft = inkSoft
    self.line = line
    self.track = track
    self.trackStrong = trackStrong
    self.accent = accent
    self.lume = lume
    self.lumeEdge = lumeEdge
    self.indexEdge = indexEdge
  }
}

/// Checkpoint Numerals has figures and clock punctuation only, so never set words in it.
enum Numerals {
  static func light(_ size: CGFloat) -> Font { .custom("CheckpointNumerals-Light", fixedSize: size) }
  static func medium(_ size: CGFloat) -> Font { .custom("CheckpointNumerals-Medium", fixedSize: size) }
}

/// Lines round a circle, one in every `step` hours of 24.
private struct DialTicks: Shape {
  let step: Int
  let length: CGFloat
  /// Leaves out 00, 06, 12 and 18, which are drawn longer.
  var skipsCardinals = false

  func path(in rect: CGRect) -> Path {
    let radius = min(rect.width, rect.height) / 2
    var path = Path()
    for hour in stride(from: 0, to: 24, by: step) where !(skipsCardinals && hour % 6 == 0) {
      let angle = CGFloat(hour) / 24 * 2 * .pi
      let direction = CGPoint(x: sin(angle), y: cos(angle))
      path.move(to: CGPoint(x: rect.midX + direction.x * radius, y: rect.midY + direction.y * radius))
      path.addLine(to: CGPoint(
        x: rect.midX + direction.x * (radius - length),
        y: rect.midY + direction.y * (radius - length)
      ))
    }
    return path
  }
}

/// The day as a 24-hour dial, noon at the top, with the checkpoint's index on the rim.
/// It has no hand: a widget is redrawn too rarely for one to tell the truth.
struct CheckpointDial: View {
  let firesAt: Date?
  /// Filled while the check-in is open, outlined before and after.
  let isLit: Bool
  let size: CGFloat
  let ink: Color
  let track: Color
  let lume: Color
  let lumeEdge: Color
  /// Leaves the middle free for a reading when the dial is small.
  var hasShortTicks = false

  private var markSize: CGSize {
    CGSize(width: max(3, size * 0.075), height: max(5, size * 0.13))
  }

  private var markAngle: Angle? {
    guard let firesAt else {
      return nil
    }
    let parts = Calendar.current.dateComponents([.hour, .minute], from: firesAt)
    let minutes = Double((parts.hour ?? 0) * 60 + (parts.minute ?? 0))
    return .degrees((minutes - 720) / 4)
  }

  var body: some View {
    let face = size - markSize.height * 2 - 2
    let step = size < 30 ? 3 : size < 60 ? 2 : 1

    ZStack {
      DialTicks(step: step, length: face * (hasShortTicks ? 0.05 : 0.09), skipsCardinals: true)
        .stroke(track, lineWidth: size < 60 ? 1 : 1.25)
        .frame(width: face, height: face)
      DialTicks(step: 6, length: face * (hasShortTicks ? 0.07 : 0.13))
        .stroke(ink, lineWidth: size < 60 ? 1 : 1.5)
        .frame(width: face, height: face)

      if let markAngle {
        RoundedRectangle(cornerRadius: markSize.width * 0.22, style: .continuous)
          .fill(isLit ? lume : .clear)
          .overlay(
            RoundedRectangle(cornerRadius: markSize.width * 0.22, style: .continuous)
              .strokeBorder(lumeEdge, lineWidth: size < 60 ? 1 : 1.5)
          )
          .frame(width: markSize.width, height: markSize.height)
          .offset(y: -(size - markSize.height) / 2)
          .rotationEffect(markAngle)
      }
    }
    .frame(width: size, height: size)
  }
}

extension CheckpointDial {
  init(firesAt: Date?, isLit: Bool, size: CGFloat, palette: DialPalette) {
    self.init(
      firesAt: firesAt,
      isLit: isLit,
      size: size,
      ink: palette.trackStrong,
      track: palette.track,
      lume: palette.lume,
      lumeEdge: isLit ? palette.lumeEdge : palette.indexEdge
    )
  }
}
