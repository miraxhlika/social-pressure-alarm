// Shared with targets/checkpoint-ring-push, which keeps an identical copy so a
// push can set the same alarm. lib/ring-test-plan.test.ts checks they match.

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
    title: String,
    firesAt: Date,
    repeatAfterStopSeconds: Double = 0,
    originId: String? = nil,
    detail: String? = nil
  ) async throws {
    let alarmId = describe(id)
    let attributes = AlarmAttributes<CheckpointAlarmMetadata>(
      presentation: AlarmPresentation(alert: alert(title: title)),
      tintColor: Color(red: 10 / 255, green: 91 / 255, blue: 196 / 255)
    )

    _ = try await AlarmManager.shared.schedule(
      id: id,
      configuration: .alarm(
        schedule: .fixed(firesAt),
        attributes: attributes,
        stopIntent: StopRingIntent(
          alarmId: alarmId,
          name: title,
          repeatAfterSeconds: repeatAfterStopSeconds
        )
      )
    )
    RingLog.add(.scheduled, alarmId: alarmId, originId: originId, firesAt: firesAt, detail: detail)
  }

  static func list() throws -> [[String: Any]] {
    try AlarmManager.shared.alarms.map { alarm in
      var item: [String: Any] = [
        "id": describe(alarm.id),
        "isRinging": alarm.state == .alerting
      ]
      if case .fixed(let date) = alarm.schedule {
        item["firesAtMs"] = date.timeIntervalSince1970 * 1000
      }
      return item
    }
  }

  static func cancel(id: UUID) throws {
    let isRinging = try AlarmManager.shared.alarms.contains { $0.id == id && $0.state == .alerting }
    if isRinging {
      try AlarmManager.shared.stop(id: id)
    } else {
      try AlarmManager.shared.cancel(id: id)
    }
    RingLog.add(.cancelled, alarmId: describe(id))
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

  private static func alert(title: String) -> AlarmPresentation.Alert {
    let title = LocalizedStringResource(stringLiteral: title)
    if #available(iOS 26.1, *) {
      return AlarmPresentation.Alert(title: title)
    }
    return AlarmPresentation.Alert(
      title: title,
      stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill")
    )
  }
}
