import AlarmKit
import ExpoModulesCore
import Foundation

struct AlarmRequest: Record {
  /// A UUID.
  @Field var id: String = ""
  @Field var title: String = ""
  /// One date. Without it, all three weekly fields are needed.
  @Field var firesAtMs: Double?
  @Field var weeklyHour: Int?
  @Field var weeklyMinute: Int?
  /// 0 is Sunday.
  @Field var weeklyDays: [Int]?
  @Field var soundFileName: String?
  @Field var openAppLabel: String?
  @Field var ownerId: String?
  @Field var slot: String?
  @Field var signature: String?
  @Field var windowSeconds: Double?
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

final class InvalidAlarmTimeException: Exception {
  override var reason: String {
    "An alarm needs a date, or a time and at least one weekday."
  }
}

/// JavaScript sees the code `ERR_ALARM_LIMIT_REACHED`.
final class AlarmLimitReachedException: Exception {
  override var reason: String {
    "iOS can't hold more alarms for this app."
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
      let id = try parseId(request.id)
      let weekly = try parseWeekly(request)
      let ring = RingDetails(
        title: request.title,
        ownerId: request.ownerId,
        slot: request.slot,
        signature: request.signature,
        soundFileName: request.soundFileName,
        openAppLabel: request.openAppLabel,
        windowSeconds: request.windowSeconds,
        weekly: weekly
      )
      do {
        try await AlarmController.schedule(
          id: id,
          schedule: makeSchedule(request, weekly),
          ring: ring,
          repeatAfterStopSeconds: request.repeatAfterStopSeconds,
          detail: request.detail
        )
      } catch AlarmManager.AlarmError.maximumLimitReached {
        throw AlarmLimitReachedException()
      }
    }

    /// Every alarm iOS still holds for this app, including one ringing now.
    Function("list") { () throws -> [[String: Any]] in
      guard #available(iOS 26.0, *) else {
        return []
      }
      return try AlarmController.list()
    }

    /// Removes the alarm for good, also one that is ringing or repeats weekly.
    Function("cancel") { (id: String) throws in
      guard #available(iOS 26.0, *) else {
        throw AlarmsUnsupportedException()
      }
      try AlarmController.cancel(id: try parseId(id))
    }

    /// Stops the sound if it is ringing now. A weekly alarm still rings next time.
    Function("silence") { (id: String) throws in
      guard #available(iOS 26.0, *) else {
        throw AlarmsUnsupportedException()
      }
      try AlarmController.silence(id: try parseId(id))
    }

    /// For opening the check-in: also rings again a few minutes later.
    AsyncFunction("silenceAndRingAgain") { (id: String) async throws -> Void in
      guard #available(iOS 26.0, *) else {
        throw AlarmsUnsupportedException()
      }
      try await AlarmController.silenceAndRingAgain(id: try parseId(id))
    }

    /// Nothing rings again after a stopped ring of this run, not even a ring being set right now.
    Function("endRun") { (ownerId: String, runStartMs: Double) in
      RingRegister.endRun(ownerId: ownerId, start: Date(timeIntervalSince1970: runStartMs / 1000))
    }

    Function("endStartedRuns") { (ownerIds: [String]) in
      RingRegister.endStartedRuns(ownerIds: ownerIds)
    }

    Function("reopenRun") { (ownerId: String, runStartMs: Double) in
      RingRegister.reopenRun(ownerId: ownerId, start: Date(timeIntervalSince1970: runStartMs / 1000))
    }

    Function("getRingLog") { () -> [[String: Any]] in
      RingLog.events
    }

    Function("clearRingLog") {
      RingLog.clear()
    }

    /// The file an alarm with this sound plays, for the preview. Nil when it can't be played.
    Function("getSoundUri") { (fileName: String) -> String? in
      AlarmSound.playableFile(named: fileName)?.absoluteString
    }

    AsyncFunction("inspectSound") { (url: URL, count: Int) throws -> [String: Any] in
      let (seconds, levels) = try OwnSound.inspect(url, count: count)
      return ["seconds": seconds, "levels": levels]
    }

    AsyncFunction("saveOwnSound") { (url: URL, startSeconds: Double) throws -> [String: Any] in
      let saved = try OwnSound.save(url, startSeconds: startSeconds)
      return ["fileName": saved.fileName, "seconds": saved.seconds]
    }

    AsyncFunction("pruneOwnSounds") { (keptFileName: String?) in
      OwnSound.prune(keeping: keptFileName)
    }

    AsyncFunction("discardSoundDraft") { (url: URL) in
      OwnSound.discard(url)
    }

    /// Missing in builds without StillUpAnswer.swift.
    Function("canAnswerStillUp") {
      true
    }
  }
}

private func parseId(_ id: String) throws -> UUID {
  guard let uuid = UUID(uuidString: id) else {
    throw InvalidAlarmIdException(id)
  }
  return uuid
}

/// Nil for an alarm with one date.
private func parseWeekly(_ request: AlarmRequest) throws -> WeeklyTime? {
  guard request.firesAtMs == nil else {
    return nil
  }
  guard
    let hour = request.weeklyHour, (0...23).contains(hour),
    let minute = request.weeklyMinute, (0...59).contains(minute),
    let days = request.weeklyDays, !days.isEmpty, days.allSatisfy((0...6).contains)
  else {
    throw InvalidAlarmTimeException()
  }
  return WeeklyTime(hour: hour, minute: minute, days: Set(days).sorted())
}

@available(iOS 26.0, *)
private func makeSchedule(_ request: AlarmRequest, _ weekly: WeeklyTime?) -> Alarm.Schedule {
  guard let weekly else {
    return .fixed(Date(timeIntervalSince1970: (request.firesAtMs ?? 0) / 1000))
  }
  return .relative(
    .init(
      time: .init(hour: weekly.hour, minute: weekly.minute),
      repeats: .weekly(weekly.days.map { AlarmController.weekdays[$0] })
    )
  )
}
