// Shared with targets/checkpoint-ring-push, which keeps an identical copy.
// lib/ring-push-plan.test.ts checks they match.

import Foundation

struct WeeklyTime: Codable {
  var hour: Int
  var minute: Int
  /// 0 is Sunday.
  var days: [Int]
}

/// What an alarm is for, and all that is needed to ring again after it.
struct RingDetails: Codable {
  var title: String
  /// The checkpoint. `ownerId`, `slot` and `signature` match `SystemAlarmTag` in lib/checkpoint-alarm.ts.
  var ownerId: String?
  var slot: String?
  var signature: String?
  var soundFileName: String?
  var openAppLabel: String?
  /// How long a run stays open. Without it nothing follows a stopped ring.
  var windowSeconds: Double?
  var weekly: WeeklyTime?
  /// Set after a stopped ring, not in advance.
  var isFollowUp: Bool?

  /// Intents carry it as text.
  var encoded: String? {
    (try? JSONEncoder().encode(self)).flatMap { String(data: $0, encoding: .utf8) }
  }

  static func decode(_ text: String?) -> RingDetails? {
    text.flatMap { try? JSONDecoder().decode(RingDetails.self, from: Data($0.utf8)) }
  }
}

/// Remembers the details of each alarm, because iOS gives back only its id, time
/// and state. One key per alarm, so the app and the push extension never
/// overwrite each other's entries. Also remembers which runs have ended.
enum RingRegister {
  private static let alarmPrefix = "checkpoint.alarm."
  private static let endedRunPrefix = "checkpoint.endedRun."
  private static let removedAtPrefix = "checkpoint.removedAt."
  /// An alarm is registered just before it is set. Until then iOS doesn't list it.
  private static let setupSeconds: Double = 60
  /// Longer than any window, so nothing of the run can still be stopped.
  private static let endedRunSeconds: Double = 48 * 60 * 60

  static func save(_ ring: RingDetails, alarmId: String) {
    var entry: [String: Any] = ["savedAt": Date().timeIntervalSince1970]
    entry["ring"] = ring.encoded
    RingLog.store.set(entry, forKey: alarmPrefix + alarmId)
  }

  /// Nil when nothing is known about the alarm, as before the first unlock.
  static func ring(alarmId: String) -> RingDetails? {
    RingDetails.decode(RingLog.store.dictionary(forKey: alarmPrefix + alarmId)?["ring"] as? String)
  }

  static func remove(alarmId: String) {
    RingLog.store.removeObject(forKey: alarmPrefix + alarmId)
  }

  /// The sounds that alarms still need.
  static var soundFileNames: Set<String> {
    Set(RingLog.store.dictionaryRepresentation().compactMap { key, value in
      key.hasPrefix(alarmPrefix)
        ? RingDetails.decode((value as? [String: Any])?["ring"] as? String)?.soundFileName
        : nil
    })
  }

  /// Drops the entries of alarms iOS no longer holds.
  static func prune(keeping heldIds: Set<String>) {
    let oldest = Date().timeIntervalSince1970 - setupSeconds
    removeEntries(removedAtPrefix) { _, value in (value as? Double ?? 0) < oldest - endedRunSeconds }
    removeEntries(alarmPrefix) { alarmId, value in
      let savedAt = (value as? [String: Any])?["savedAt"] as? Double ?? 0
      return savedAt < oldest && !heldIds.contains(alarmId)
    }
  }

  static func endRun(ownerId: String, start: Date) {
    let now = Date().timeIntervalSince1970
    removeEntries(endedRunPrefix) { _, value in (value as? Double ?? 0) < now }
    // A run can be ended early, before it starts.
    let forgetAt = max(now, start.timeIntervalSince1970) + endedRunSeconds
    RingLog.store.set(forgetAt, forKey: endedRunKey(ownerId, start))
  }

  /// A paused or deleted checkpoint may already have disappeared from the system
  /// list while Stop is still running. Later runs after a resume remain eligible.
  static func endStartedRuns(ownerIds: [String]) {
    let now = Date().timeIntervalSince1970
    let store = RingLog.store
    for ownerId in ownerIds {
      store.set(now, forKey: removedAtPrefix + ownerId)
    }
  }

  static func reopenRun(ownerId: String, start: Date) {
    RingLog.store.removeObject(forKey: endedRunKey(ownerId, start))
  }

  static func hasEnded(ownerId: String, start: Date) -> Bool {
    let store = RingLog.store
    return store.object(forKey: endedRunKey(ownerId, start)) != nil
      || start.timeIntervalSince1970 <= store.double(forKey: removedAtPrefix + ownerId)
  }

  private static func endedRunKey(_ ownerId: String, _ start: Date) -> String {
    "\(endedRunPrefix)\(ownerId)|\(Int(start.timeIntervalSince1970.rounded()))"
  }

  private static func removeEntries(_ prefix: String, where isOld: (String, Any) -> Bool) {
    let store = RingLog.store
    for (key, value) in store.dictionaryRepresentation() where key.hasPrefix(prefix) {
      if isOld(String(key.dropFirst(prefix.count)), value) {
        store.removeObject(forKey: key)
      }
    }
  }
}
