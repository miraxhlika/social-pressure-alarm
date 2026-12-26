// Shared with targets/checkpoint-ring-push, which keeps an identical copy so a
// push can set the same alarm. lib/ring-push-plan.test.ts checks they match.

import ActivityKit
import AlarmKit
import Foundation
import SwiftUI

@available(iOS 26.0, *)
struct CheckpointAlarmMetadata: AlarmMetadata {}

@available(iOS 26.0, *)
enum AlarmController {
  static func schedule(
    id: UUID,
    schedule: Alarm.Schedule,
    ring: RingDetails,
    repeatAfterStopSeconds: Double = 0,
    originId: String? = nil,
    detail: String? = nil
  ) async throws {
    let alarmId = describe(id)
    let attributes = AlarmAttributes<CheckpointAlarmMetadata>(
      presentation: AlarmPresentation(alert: alert(title: ring.title, openAppLabel: ring.openAppLabel)),
      tintColor: Color(red: 10 / 255, green: 91 / 255, blue: 196 / 255)
    )

    // First, so that a crash in between leaves a spare entry, which `list`
    // removes, and never an alarm whose checkpoint is unknown.
    RingRegister.save(ring, alarmId: alarmId)

    do {
      _ = try await AlarmManager.shared.schedule(
        id: id,
        configuration: .alarm(
          schedule: schedule,
          attributes: attributes,
          stopIntent: StopRingIntent(
            alarmId: alarmId,
            repeatAfterSeconds: repeatAfterStopSeconds,
            ring: ring
          ),
          secondaryIntent: ring.openAppLabel == nil ? nil : OpenRingIntent(alarmId: alarmId, ring: ring),
          sound: sound(fileName: ring.soundFileName)
        )
      )
    } catch {
      RingRegister.remove(alarmId: alarmId)
      throw error
    }

    if ring.ownerId == nil {
      RingLog.add(.scheduled, alarmId: alarmId, originId: originId, firesAt: date(of: schedule), detail: detail)
    }
  }

  /// Every alarm iOS holds, also one whose register entry is missing.
  static func list() throws -> [[String: Any]] {
    let alarms = try AlarmManager.shared.alarms
    RingRegister.prune(keeping: Set(alarms.map { describe($0.id) }))

    return alarms.map { alarm in
      let alarmId = describe(alarm.id)
      let ring = RingRegister.ring(alarmId: alarmId)
      var item: [String: Any] = [
        "id": alarmId,
        "isRinging": alarm.state == .alerting
      ]
      item["firesAtMs"] = date(of: alarm.schedule).map { $0.timeIntervalSince1970 * 1000 }
      if case .relative(let relative) = alarm.schedule, case .weekly(let weekdays) = relative.repeats {
        item["weekly"] = [
          "hour": relative.time.hour,
          "minute": relative.time.minute,
          "days": describe(weekdays)
        ]
      }
      item["ownerId"] = ring?.ownerId
      item["slot"] = ring?.slot
      item["signature"] = ring?.signature
      return item
    }
  }

  /// Removes the alarm for good. One that is already gone is fine.
  static func cancel(id: UUID) throws {
    let alarmId = describe(id)
    let ring = RingRegister.ring(alarmId: alarmId)
    let wasRinging = try silence(id: id, ring: ring)

    // Stop alone keeps the next ring of a weekly alarm.
    if try find(id) != nil {
      do {
        try AlarmManager.shared.cancel(id: id)
      } catch {
        if try find(id) != nil {
          throw error
        }
      }
      if !wasRinging && ring?.ownerId == nil {
        RingLog.add(.cancelled, alarmId: alarmId)
      }
    }
    RingRegister.remove(alarmId: alarmId)
  }

  /// Stops the sound if it is ringing now. A weekly alarm rings again next time.
  static func silence(id: UUID) throws {
    _ = try silence(id: id, ring: RingRegister.ring(alarmId: describe(id)))
  }

  /// For opening the check-in. Rings again a few minutes later, as after the Stop button.
  static func silenceAndRingAgain(id: UUID) async throws {
    let alarmId = describe(id)
    guard let ring = RingRegister.ring(alarmId: alarmId) else {
      return try silence(id: id)
    }
    guard try silence(id: id, ring: ring) else {
      return
    }
    silenceOthers(of: ring, except: alarmId)
    await FollowUpRing.shared.set(after: ring, alarmId: alarmId)
  }

  /// What both buttons on the alert do.
  static func finish(_ kind: RingLog.Kind, alarmId: String, ring: RingDetails) async {
    RingLog.add(kind, alarmId: alarmId, ring: ring)
    if let id = UUID(uuidString: alarmId) {
      _ = try? stopIfRinging(id: id)
    }
    silenceOthers(of: ring, except: alarmId)
    await FollowUpRing.shared.set(after: ring, alarmId: alarmId)
  }

  /// Rings of one checkpoint can overlap. One tap ends them all.
  static func silenceOthers(of ring: RingDetails, except alarmId: String) {
    guard let ownerId = ring.ownerId, let alarms = try? AlarmManager.shared.alarms else {
      return
    }
    for alarm in alarms where alarm.state == .alerting && describe(alarm.id) != alarmId {
      let other = RingRegister.ring(alarmId: describe(alarm.id))
      if other?.ownerId == ownerId {
        _ = try? silence(id: alarm.id, ring: other)
      }
    }
  }

  /// Returns whether it was ringing. Leaves an alarm that is still to come alone.
  static func stopIfRinging(id: UUID) throws -> Bool {
    guard try find(id)?.state == .alerting else {
      return false
    }
    do {
      try AlarmManager.shared.stop(id: id)
    } catch {
      if try find(id)?.state == .alerting {
        throw error
      }
      // Someone tapped Stop in the meantime. That tap is logged by itself.
      return false
    }
    return true
  }

  /// 0 is Sunday.
  static let weekdays: [Locale.Weekday] = [
    .sunday, .monday, .tuesday, .wednesday, .thursday, .friday, .saturday
  ]

  static func describe(_ days: [Locale.Weekday]) -> [Int] {
    weekdays.indices.filter { days.contains(weekdays[$0]) }
  }

  /// Lowercase like the ids JavaScript makes, so both sides compare equal.
  static func describe(_ id: UUID) -> String {
    id.uuidString.lowercased()
  }

  static func describe(_ state: AlarmManager.AuthorizationState) -> String {
    switch state {
    case .authorized:
      return "granted"
    case .denied:
      return "denied"
    case .notDetermined:
      return "undetermined"
    @unknown default:
      return "denied"
    }
  }

  private static func find(_ id: UUID) throws -> Alarm? {
    try AlarmManager.shared.alarms.first { $0.id == id }
  }

  /// Returns whether it was ringing.
  private static func silence(id: UUID, ring: RingDetails?) throws -> Bool {
    guard try stopIfRinging(id: id) else {
      return false
    }
    RingLog.add(.silenced, alarmId: describe(id), ring: ring)
    return true
  }

  private static func date(of schedule: Alarm.Schedule?) -> Date? {
    if case .fixed(let date) = schedule {
      return date
    }
    return nil
  }

  /// A file that isn't in the app falls back to the system sound, so it is never silent.
  private static func sound(fileName: String?) -> AlertConfiguration.AlertSound {
    guard let fileName, Bundle.main.url(forResource: fileName, withExtension: nil) != nil else {
      return .default
    }
    return .named(fileName)
  }

  private static func alert(title: String, openAppLabel: String?) -> AlarmPresentation.Alert {
    let title = LocalizedStringResource(stringLiteral: title)
    let openButton = openAppLabel.map {
      AlarmButton(text: LocalizedStringResource(stringLiteral: $0), textColor: .white, systemImageName: "checkmark")
    }

    if #available(iOS 26.1, *) {
      return AlarmPresentation.Alert(
        title: title,
        secondaryButton: openButton,
        secondaryButtonBehavior: openButton == nil ? nil : .custom
      )
    }
    return AlarmPresentation.Alert(
      title: title,
      stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill"),
      secondaryButton: openButton,
      secondaryButtonBehavior: openButton == nil ? nil : .custom
    )
  }
}
