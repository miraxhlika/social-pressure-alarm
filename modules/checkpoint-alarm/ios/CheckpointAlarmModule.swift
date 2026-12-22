import AlarmKit
import ExpoModulesCore
import Foundation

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
