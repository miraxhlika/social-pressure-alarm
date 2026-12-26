import AlarmKit
import Foundation
import UserNotifications

/// What a push asks for. Built by `buildRingPush` in lib/ring-push-plan.ts.
struct RingPushRequest {
  static let key = "ringPush"
  /// iOS gives an extension about 30 seconds, so a ring is never set sooner than this.
  static let shortestDelaySeconds: Double = 5
  static let longestDelaySeconds: Double = 24 * 60 * 60

  let title: String
  let ringInSeconds: Double
  let repeatAfterStopSeconds: Double
  let sentAt: Date?

  /// Expo's push service puts `data` under `body`. A push sent straight to
  /// Apple can put `ringPush` at the top level instead.
  init?(userInfo: [AnyHashable: Any]) {
    let body = userInfo["body"] as? [String: Any]
    guard let raw = (body?[Self.key] ?? userInfo[Self.key]) as? [String: Any] else {
      return nil
    }

    let ringIn = (raw["ringInSeconds"] as? NSNumber)?.doubleValue ?? 60
    title = (raw["title"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Ring test"
    ringInSeconds = min(max(ringIn, Self.shortestDelaySeconds), Self.longestDelaySeconds)
    repeatAfterStopSeconds = max((raw["repeatAfterStopSeconds"] as? NSNumber)?.doubleValue ?? 0, 0)
    sentAt = (raw["sentAtMs"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue / 1000) }
  }

  /// Saved as the ring test's situation, so the results say how long the push took.
  func describeArrival(at now: Date) -> String {
    guard let sentAt else {
      return "By push"
    }
    return "By push, arrived \(max(Int(now.timeIntervalSince(sentAt).rounded()), 0)) s after sending"
  }
}

/// Runs for every push with `mutable-content`, also while the phone is locked
/// and the app is closed. A push carrying `ringPush` sets a real alarm; any
/// other push is shown unchanged.
final class NotificationService: UNNotificationServiceExtension {
  private var contentHandler: ((UNNotificationContent) -> Void)?
  private var content: UNMutableNotificationContent?

  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    guard
      let content = request.content.mutableCopy() as? UNMutableNotificationContent,
      let ringPush = RingPushRequest(userInfo: request.content.userInfo)
    else {
      contentHandler(request.content)
      return
    }

    self.contentHandler = contentHandler
    self.content = content

    Task {
      content.body = await Self.setAlarm(for: ringPush)
      deliver()
    }
  }

  override func serviceExtensionTimeWillExpire() {
    content?.body = "The alarm may not be set. Open the ring test to check."
    deliver()
  }

  private func deliver() {
    guard let contentHandler, let content else {
      return
    }
    self.contentHandler = nil
    contentHandler(content)
  }

  /// Returns the text shown in the notification.
  private static func setAlarm(for ringPush: RingPushRequest) async -> String {
    let now = Date()
    let firesAt = now.addingTimeInterval(ringPush.ringInSeconds)
    let situation = ringPush.describeArrival(at: now)

    // On a phone the extension doesn't read the app's access as granted, even
    // when the app has it. So always try, and let iOS decide. The access it
    // read is saved with any failure. Never ask from here: only the app can
    // show the prompt.
    let access = AlarmController.describe(AlarmManager.shared.authorizationState)

    do {
      try await AlarmController.schedule(
        id: UUID(),
        schedule: .fixed(firesAt),
        ring: RingDetails(title: ringPush.title),
        repeatAfterStopSeconds: ringPush.repeatAfterStopSeconds,
        detail: situation
      )
      return "Rings at \(firesAt.formatted(date: .omitted, time: .standard))."
    } catch {
      RingLog.add(
        .failed,
        alarmId: AlarmController.describe(UUID()),
        detail: "\(situation). Access read as \(access). \(error)"
      )
      return "Couldn't set the alarm (access read as \(access)): \(error.localizedDescription)"
    }
  }
}
