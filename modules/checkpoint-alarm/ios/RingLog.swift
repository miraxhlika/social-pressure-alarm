import Foundation

/// What happened to each alarm, oldest first. Written natively because the Stop
/// button runs while the app is closed, before JavaScript has started. The keys
/// match `RingEvent` in lib/ring-test-plan.ts.
enum RingLog {
  enum Kind: String {
    case scheduled
    case stopped
    case cancelled
    /// The repeat could not be set after Stop. `detail` says why.
    case failed
  }

  private static let key = "checkpoint.ringLog"
  private static let maximumEvents = 400
  private static let lock = NSLock()

  static var events: [[String: Any]] {
    UserDefaults.standard.array(forKey: key) as? [[String: Any]] ?? []
  }

  static func add(
    _ kind: Kind,
    alarmId: String,
    originId: String? = nil,
    firesAt: Date? = nil,
    detail: String? = nil
  ) {
    var event: [String: Any] = [
      "kind": kind.rawValue,
      "alarmId": alarmId,
      "atMs": Date().timeIntervalSince1970 * 1000
    ]
    event["originId"] = originId
    event["firesAtMs"] = firesAt.map { $0.timeIntervalSince1970 * 1000 }
    event["detail"] = detail

    lock.lock()
    defer { lock.unlock() }
    UserDefaults.standard.set(Array((events + [event]).suffix(maximumEvents)), forKey: key)
  }

  static func clear() {
    lock.lock()
    defer { lock.unlock() }
    UserDefaults.standard.removeObject(forKey: key)
  }
}
