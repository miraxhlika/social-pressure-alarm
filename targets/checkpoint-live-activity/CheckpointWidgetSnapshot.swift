import Foundation
import WidgetKit

// MARK: - Shared snapshot

/// Must match `WIDGET_APP_GROUP_ID` in lib/widget-snapshot-plan.ts and the
/// App Group in app.json / expo-target.config.js.
enum CheckpointWidgetStore {
  static let appGroupID = "group.com.miraxhlika.socialpressurealarm"
  static let snapshotKey = "checkpoint-widget-snapshot-v1"
  static let supportedSchemaVersion = 1

  static func load() -> WidgetSnapshot? {
    guard
      let json = UserDefaults(suiteName: appGroupID)?.string(forKey: snapshotKey),
      let data = json.data(using: .utf8),
      let snapshot = try? JSONDecoder().decode(WidgetSnapshot.self, from: data),
      snapshot.schemaVersion == supportedSchemaVersion
    else {
      return nil
    }
    return snapshot
  }
}

/// Mirrors `WidgetCheckpoint` in lib/widget-snapshot-plan.ts.
struct WidgetCheckpoint: Codable, Hashable {
  var id: String
  var label: String
  var scheduledForISO: String
  var deadlineISO: String
  var completionMethod: String
  var placeObject: String?
}

/// Mirrors `WidgetDay` in lib/widget-snapshot-plan.ts.
struct WidgetDay: Codable, Hashable {
  var day: String
  var isKept: Bool
}

/// Mirrors `WidgetSnapshot` in lib/widget-snapshot-plan.ts. The app writes it
/// as JSON on every checkpoint or history change.
struct WidgetSnapshot: Codable {
  var schemaVersion: Int
  var nextAlarmId: String?
  var nextAlarmLabel: String?
  var nextScheduledForISO: String?
  var nextDeadlineISO: String?
  var completionMethod: String?
  var placeObject: String?
  var currentStreak: Int
  var todayClearedCount: Int
  var todayTotalCount: Int
  var todayKey: String
  var updatedAtISO: String
  var laterCheckpoints: [WidgetCheckpoint]
  // Missing until the app has run once since it was updated.
  var weekDays: [WidgetDay]?
  var weekKnownUntilISO: String?
}

// MARK: - Resolved model

struct ResolvedCheckpoint: Hashable {
  let id: String
  let label: String
  let firesAt: Date
  let deadline: Date
  let completionMethod: String
  let placeObject: String?

  enum Phase {
    case upcoming
    case ringing
  }

  func phase(at date: Date) -> Phase {
    date < firesAt ? .upcoming : .ringing
  }
}

private enum ISODate {
  private static let withFraction: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
  }()

  private static let plain = ISO8601DateFormatter()

  static func parse(_ value: String?) -> Date? {
    guard let value else {
      return nil
    }
    return withFraction.date(from: value) ?? plain.date(from: value)
  }
}

extension WidgetSnapshot {
  /// The next checkpoint followed by the later ones, earliest first.
  var checkpoints: [ResolvedCheckpoint] {
    var result: [ResolvedCheckpoint] = []

    if
      let id = nextAlarmId,
      let firesAt = ISODate.parse(nextScheduledForISO),
      let deadline = ISODate.parse(nextDeadlineISO)
    {
      result.append(
        ResolvedCheckpoint(
          id: id,
          label: nextAlarmLabel ?? "Checkpoint",
          firesAt: firesAt,
          deadline: deadline,
          completionMethod: completionMethod ?? "confirm",
          placeObject: placeObject
        )
      )
    }

    for checkpoint in laterCheckpoints {
      guard
        let firesAt = ISODate.parse(checkpoint.scheduledForISO),
        let deadline = ISODate.parse(checkpoint.deadlineISO)
      else {
        continue
      }
      result.append(
        ResolvedCheckpoint(
          id: checkpoint.id,
          label: checkpoint.label,
          firesAt: firesAt,
          deadline: deadline,
          completionMethod: checkpoint.completionMethod,
          placeObject: checkpoint.placeObject
        )
      )
    }

    return result.sorted { $0.firesAt < $1.firesAt }
  }
}

/// Same format as `getLocalDayKey` in lib/widget-snapshot-plan.ts, which always
/// counts in Gregorian years, also on a phone set to another calendar.
func checkpointLocalDayKey(_ date: Date) -> String {
  let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: date)
  return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
}

/// "5 of 7 days": how many of the last seven days had nothing missed.
struct DaysKept: Hashable {
  let kept: Int
  let counted: Int

  var text: String {
    "\(kept) of \(counted) \(counted == 1 ? "day" : "days")"
  }

  var spokenText: String {
    "Nothing missed on \(text) in the last 7 days."
  }
}

extension WidgetSnapshot {
  /// The week as it stands at `date`, which can be days after the app last wrote.
  /// Days that are too old drop off at midnight. Nil once a window has closed that
  /// the app has not reported on, because that day may have been missed.
  func daysKept(at date: Date) -> DaysKept? {
    if let knownUntil = ISODate.parse(weekKnownUntilISO), date > knownUntil {
      return nil
    }
    guard let weekDays, let firstDay = Calendar.current.date(byAdding: .day, value: -6, to: date) else {
      return nil
    }
    let week = checkpointLocalDayKey(firstDay)...checkpointLocalDayKey(date)
    let counted = weekDays.filter { week.contains($0.day) }
    guard !counted.isEmpty else {
      return nil
    }
    return DaysKept(kept: counted.filter(\.isKept).count, counted: counted.count)
  }
}

// MARK: - Deep links

/// Mirrors `buildWidgetDeepLink` in lib/widget-snapshot-plan.ts.
enum CheckpointWidgetLinks {
  static let scheme = "socialpressurealarm"

  private static let idAllowed: CharacterSet = {
    var set = CharacterSet.alphanumerics
    set.insert(charactersIn: "-_.~")
    return set
  }()

  static var home: URL {
    URL(string: "\(scheme)://")!
  }

  static func url(for checkpoint: ResolvedCheckpoint?, at date: Date) -> URL {
    guard let checkpoint else {
      return home
    }
    let id = checkpoint.id.addingPercentEncoding(withAllowedCharacters: idAllowed) ?? checkpoint.id
    // While the window is open, jump straight to the check-in screen, like the Live Activity.
    let path = checkpoint.phase(at: date) == .ringing ? "ringing?alarmId=\(id)" : "checkpoint/\(id)"
    return URL(string: "\(scheme)://\(path)") ?? home
  }
}

// MARK: - Timeline

struct CheckpointWidgetEntry: TimelineEntry {
  let date: Date
  /// First checkpoint whose grace window is still open at `date`.
  let checkpoint: ResolvedCheckpoint?
  /// Nil when there is nothing to count, or nothing sure to say.
  let daysKept: DaysKept?
  let todayClearedCount: Int
  let todayTotalCount: Int

  var phase: ResolvedCheckpoint.Phase? {
    checkpoint?.phase(at: date)
  }

  var url: URL {
    CheckpointWidgetLinks.url(for: checkpoint, at: date)
  }

  init(
    date: Date,
    checkpoint: ResolvedCheckpoint?,
    daysKept: DaysKept?,
    todayClearedCount: Int,
    todayTotalCount: Int
  ) {
    self.date = date
    self.checkpoint = checkpoint
    self.daysKept = daysKept
    self.todayClearedCount = todayClearedCount
    self.todayTotalCount = todayTotalCount
  }

  init(date: Date, snapshot: WidgetSnapshot?) {
    let checkpoints = snapshot?.checkpoints ?? []
    let todayKey = checkpointLocalDayKey(date)
    let isSnapshotToday = snapshot?.todayKey == todayKey

    self.date = date
    checkpoint = checkpoints.first { $0.deadline > date }
    daysKept = snapshot?.daysKept(at: date)

    if let snapshot, isSnapshotToday {
      todayClearedCount = snapshot.todayClearedCount
      todayTotalCount = max(snapshot.todayTotalCount, snapshot.todayClearedCount)
    } else {
      // A new day began since the app last wrote: nothing is cleared yet, and
      // today's total is whatever the widget knows is scheduled today.
      todayClearedCount = 0
      todayTotalCount = checkpoints.filter { checkpointLocalDayKey($0.firesAt) == todayKey }.count
    }
  }

  static let preview: CheckpointWidgetEntry = {
    let now = Date()
    let firesAt = Calendar.current.date(byAdding: .minute, value: 95, to: now) ?? now
    return CheckpointWidgetEntry(
      date: now,
      checkpoint: ResolvedCheckpoint(
        id: "preview",
        label: "Take morning meds",
        firesAt: firesAt,
        deadline: firesAt.addingTimeInterval(300),
        completionMethod: "confirm",
        placeObject: "Bathroom cabinet"
      ),
      daysKept: DaysKept(kept: 5, counted: 7),
      todayClearedCount: 2,
      todayTotalCount: 3
    )
  }()
}

struct CheckpointTimelineProvider: TimelineProvider {
  /// Widgets only need to change at checkpoint boundaries and at midnight.
  private static let maxEntries = 16

  func placeholder(in context: Context) -> CheckpointWidgetEntry {
    .preview
  }

  func getSnapshot(in context: Context, completion: @escaping (CheckpointWidgetEntry) -> Void) {
    let snapshot = CheckpointWidgetStore.load()

    if context.isPreview && snapshot == nil {
      completion(.preview)
      return
    }

    completion(CheckpointWidgetEntry(date: Date(), snapshot: snapshot))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<CheckpointWidgetEntry>) -> Void) {
    let now = Date()
    let snapshot = CheckpointWidgetStore.load()
    var boundaries: Set<Date> = [now]

    // Each checkpoint flips upcoming → ringing at `firesAt` and drops off at
    // `deadline`, letting the widget roll to the next one without the app.
    for checkpoint in snapshot?.checkpoints ?? [] {
      if checkpoint.firesAt > now {
        boundaries.insert(checkpoint.firesAt)
      }
      if checkpoint.deadline > now {
        boundaries.insert(checkpoint.deadline.addingTimeInterval(1))
      }
    }

    if let knownUntil = ISODate.parse(snapshot?.weekKnownUntilISO), knownUntil > now {
      boundaries.insert(knownUntil.addingTimeInterval(1))
    }

    let startOfToday = Calendar.current.startOfDay(for: now)
    if let nextMidnight = Calendar.current.date(byAdding: .day, value: 1, to: startOfToday) {
      boundaries.insert(nextMidnight)
    }

    let entries = boundaries
      .sorted()
      .prefix(Self.maxEntries)
      .map { CheckpointWidgetEntry(date: $0, snapshot: snapshot) }

    completion(Timeline(entries: Array(entries), policy: .atEnd))
  }
}
