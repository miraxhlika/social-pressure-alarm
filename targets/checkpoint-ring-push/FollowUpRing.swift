// Shared with targets/checkpoint-ring-push, which keeps an identical copy.
// lib/ring-push-plan.test.ts checks they match.

import AlarmKit
import Foundation

/// Sets one more ring after a ring was stopped without a check-in, and moves the
/// rings that were set in advance out of its way.
@available(iOS 26.0, *)
actor FollowUpRing {
  static let shared = FollowUpRing()

  private var latest: Task<Void, Never>?

  /// One at a time: a button and the app can both ask for the same ring.
  func set(after ring: RingDetails, alarmId: String) async {
    let previous = latest
    let task = Task {
      await previous?.value
      await Self.setInTurn(after: ring, alarmId: alarmId)
    }
    latest = task
    await task.value
  }

  private static func setInTurn(after ring: RingDetails, alarmId: String) async {
    let now = Date()
    guard
      let ownerId = ring.ownerId,
      let window = ring.windowSeconds,
      let runStart = RunSlot.start(of: ring, at: now),
      !RingRegister.hasEnded(ownerId: ownerId, start: runStart)
    else {
      return
    }

    do {
      let held = try AlarmManager.shared.alarms.map { alarm in
        (alarm: alarm, ring: RingRegister.ring(alarmId: AlarmController.describe(alarm.id)))
      }
      let ownRun = held.filter {
        $0.ring?.ownerId == ownerId && $0.ring?.slot.flatMap(RunSlot.start(ofSlot:)) == runStart
      }
      // It is waiting already, so this is the second request for the same Stop.
      guard !ownRun.contains(where: { $0.ring?.isFollowUp == true && $0.alarm.state != .alerting }) else {
        return
      }

      let others = held.filter { $0.ring?.ownerId != ownerId }.flatMap { alarm, ring in
        dueDates(of: alarm, from: now, to: runStart.addingTimeInterval(window)).map { due in
          FollowUpTime.Other(
            due: due.timeIntervalSince(runStart),
            // It may be a later ring of this run, which then can't be moved. Leave room for a whole ring.
            lead: ring == nil ? FollowUpTime.ringDistance : FollowUpTime.leadBeforeOther
          )
        }
      }
      guard
        let offset = FollowUpTime.offset(now: now.timeIntervalSince(runStart), window: window, others: others)
      else {
        return
      }

      let firesAt = runStart.addingTimeInterval(Double(offset))
      let id = UUID()
      var followUp = ring
      followUp.slot = RunSlot.describe(start: runStart, offset: offset)
      followUp.weekly = nil
      followUp.isFollowUp = true
      try await AlarmController.schedule(id: id, schedule: .fixed(firesAt), ring: followUp)

      // The check-in came while iOS was setting it.
      guard !RingRegister.hasEnded(ownerId: ownerId, start: runStart) else {
        try AlarmController.cancel(id: id)
        return
      }

      // Only now, so a failure above leaves the rings that were set in advance.
      let clearAt = firesAt.addingTimeInterval(FollowUpTime.ringDistance)
      for (alarm, _) in ownRun {
        if case .fixed(let due) = alarm.schedule, due < clearAt {
          try? AlarmController.cancel(id: alarm.id)
        }
      }
    } catch {
      RingLog.add(.failed, alarmId: alarmId, detail: String(describing: error), ring: ring)
    }
  }

  /// One that sounds now, or starts to once this one stops, is due now.
  private static func dueDates(of alarm: Alarm, from now: Date, to end: Date) -> [Date] {
    var dates = alarm.state == .alerting ? [now] : []

    switch alarm.schedule {
    case .fixed(let date) where date > now:
      dates.append(date)
    case .relative(let relative):
      guard case .weekly(let weekdays) = relative.repeats else {
        break
      }
      let days = AlarmController.describe(weekdays)
      var latest = now
      // Far enough to see one that comes due while the last ring of this run sounds.
      while
        let next = RunSlot.nextDate(hour: relative.time.hour, minute: relative.time.minute, after: latest),
        next < end.addingTimeInterval(FollowUpTime.ringDistance)
      {
        if days.contains(RunSlot.day(of: next)) {
          dates.append(next)
        }
        latest = next
      }
    default:
      break
    }
    return dates
  }
}

/// Slots of dated rings look like `2026-12-26T06:00:00.000Z+120`: the run, then
/// how many seconds into it the ring is. See `getRingSlot` in lib/alarm-engine-plan.ts.
enum RunSlot {
  private static var calendar: Calendar {
    Calendar(identifier: .gregorian)
  }

  private static var formatter: ISO8601DateFormatter {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
  }

  static func describe(start: Date, offset: Int) -> String {
    "\(formatter.string(from: start))+\(offset)"
  }

  static func start(ofSlot slot: String) -> Date? {
    guard let plus = slot.lastIndex(of: "+"), Int(slot[slot.index(after: plus)...]) != nil else {
      return nil
    }
    return formatter.date(from: String(slot[..<plus]))
  }

  /// A weekly ring opened its latest run, on one of its own days.
  static func start(of ring: RingDetails, at now: Date) -> Date? {
    guard let weekly = ring.weekly else {
      return ring.slot.flatMap(start(ofSlot:))
    }
    var latest = now.addingTimeInterval(1)
    for _ in 0..<8 {
      guard
        let date = nextDate(hour: weekly.hour, minute: weekly.minute, after: latest, direction: .backward)
      else {
        return nil
      }
      if weekly.days.contains(day(of: date)) {
        return date
      }
      latest = date
    }
    return nil
  }

  static func nextDate(
    hour: Int,
    minute: Int,
    after date: Date,
    direction: Calendar.SearchDirection = .forward
  ) -> Date? {
    calendar.nextDate(
      after: date,
      matching: DateComponents(hour: hour, minute: minute, second: 0),
      matchingPolicy: .nextTime,
      direction: direction
    )
  }

  /// 0 is Sunday.
  static func day(of date: Date) -> Int {
    calendar.component(.weekday, from: date) - 1
  }
}
