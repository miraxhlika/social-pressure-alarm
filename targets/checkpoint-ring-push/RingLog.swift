// Shared with targets/checkpoint-ring-push, which keeps an identical copy.
// lib/ring-push-plan.test.ts checks they match.

import Foundation

/// What happened to each alarm, oldest first. Written natively because the Stop
/// button and the push extension run before JavaScript has started. Kept in the
/// App Group so the app and the push extension share one log. The keys match
/// `RingEvent` in lib/ring-test-plan.ts.
enum RingLog {
  enum Kind: String {
    /// Only alarms without a checkpoint log `scheduled` and `cancelled`, so
    /// checkpoint alarms can't push ring tests out of the log.
    case scheduled
    /// The Stop button.
    case stopped
    /// The button that opens the app.
    case opened
    /// Stopped by the app while it was ringing.
    case silenced
    case cancelled
    /// An alarm could not be set. `detail` says why.
    case failed
  }

  /// Matches `ios.entitlements` in app.json.
  private static let appGroup = "group.com.miraxhlika.socialpressurealarm"
  private static let key = "checkpoint.ringLog"
  private static let maximumEvents = 400
  private static let lock = NSLock()

  /// Falls back to the app's own storage if the App Group can't be opened.
  static var store: UserDefaults {
    UserDefaults(suiteName: appGroup) ?? .standard
  }

  static var events: [[String: Any]] {
    lock.lock()
    defer { lock.unlock() }
    return readEvents()
  }

  static func add(
    _ kind: Kind,
    alarmId: String,
    originId: String? = nil,
    firesAt: Date? = nil,
    detail: String? = nil,
    ring: RingDetails? = nil
  ) {
    var event: [String: Any] = [
      "kind": kind.rawValue,
      "alarmId": alarmId,
      "atMs": Date().timeIntervalSince1970 * 1000
    ]
    event["originId"] = originId
    event["firesAtMs"] = firesAt.map { $0.timeIntervalSince1970 * 1000 }
    event["detail"] = detail
    event["ownerId"] = ring?.ownerId
    event["slot"] = ring?.slot

    lock.lock()
    defer { lock.unlock() }
    store.set(Array((readEvents() + [event]).suffix(maximumEvents)), forKey: key)
    // The older events are in the App Group now.
    if store != UserDefaults.standard {
      UserDefaults.standard.removeObject(forKey: key)
    }
  }

  static func clear() {
    lock.lock()
    defer { lock.unlock() }
    store.removeObject(forKey: key)
    UserDefaults.standard.removeObject(forKey: key)
  }

  /// Before the log moved to the App Group it lived in the app's own storage.
  /// They are read from there, oldest first, until the next event moves them.
  private static func readEvents() -> [[String: Any]] {
    let shared = store.array(forKey: key) as? [[String: Any]] ?? []
    guard store != UserDefaults.standard else {
      return shared
    }
    let older = UserDefaults.standard.array(forKey: key) as? [[String: Any]] ?? []
    return older + shared
  }
}
