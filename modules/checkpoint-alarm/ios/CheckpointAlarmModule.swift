import ActivityKit
import AlarmKit
import ExpoModulesCore
import Foundation
import SwiftUI

struct AlarmRequest: Record {
  /// A UUID.
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var firesAtMs: Double = 0
  /// Rings once more this long after Stop. 0 rings once.
  @Field var repeatAfterStopSeconds: Double = 0
  /// Saved in the ring log with the alarm, for example the situation being tested.
  @Field var detail: String?
}

final class AlarmsUnsupportedException: Exception {
  override var reason: String {
    "Alarms need iOS 26 or later."
  }
}

final class InvalidAlarmIdException: GenericException<String> {
  override var reason: String {
    "\"\(param)\" is not a valid alarm id."
  }
}

/// Bridges AlarmKit, the system behind the alarms in Apple's Clock app.
public class CheckpointAlarmModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CheckpointAlarm")

    Function("isSupported") { () -> Bool in
      if #available(iOS 26.0, *) {
        return true
      }
      return false
    }

    /// `undetermined`, `denied` or `granted`.
    Function("getAccess") { () -> String in
      if #available(iOS 26.0, *) {
        return AlarmController.describe(AlarmManager.shared.authorizationState)
      }
      return "denied"
    }

    /// Shows the iOS prompt the first time, then returns the saved answer.
    AsyncFunction("requestAccess") { () async throws -> String in
      guard #available(iOS 26.0, *) else {
        throw AlarmsUnsupportedException()
      }
      return AlarmController.describe(try await AlarmManager.shared.requestAuthorization())
    }

    AsyncFunction("schedule") { (request: AlarmRequest) async throws -> Void in
      guard #available(iOS 26.0, *) else {
        throw AlarmsUnsupportedException()
      }
      try await AlarmController.schedule(
        id: try parseId(request.id),
        title: request.title,
        firesAt: Date(timeIntervalSince1970: request.firesAtMs / 1000),
        repeatAfterStopSeconds: request.repeatAfterStopSeconds,
        detail: request.detail
      )
    }

    /// Every alarm iOS still holds for this app, including one ringing now.
    Function("list") { () throws -> [[String: Any]] in
      guard #available(iOS 26.0, *) else {
        return []
      }
      return try AlarmController.list()
    }

    /// Also silences the alarm if it is ringing. Nothing rings again after this.
    Function("cancel") { (id: String) throws in
      guard #available(iOS 26.0, *) else {
        throw AlarmsUnsupportedException()
      }
      try AlarmController.cancel(id: try parseId(id))
    }

    Function("getRingLog") { () -> [[String: Any]] in
      RingLog.events
    }

    Function("clearRingLog") {
      RingLog.clear()
    }
  }
}

private func parseId(_ id: String) throws -> UUID {
  guard let uuid = UUID(uuidString: id) else {
    throw InvalidAlarmIdException(id)
  }
  return uuid
}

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
