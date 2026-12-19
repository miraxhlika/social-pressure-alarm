import ExpoNotifications
import ExpoModulesCore
import UIKit
import UserNotifications

/// Matches `NOTIFICATION_ACTION_IDS.MARK_DONE` in lib/notification-categories.ts.
private let markDoneActionIdentifier = "mark-done"

/// "Done" taps waiting to be turned into clears by lib/lock-screen-done.ts,
/// oldest first. The keys match `DoneTap` in lib/lock-screen-done-plan.ts.
enum DoneTapStore {
  private static let key = "checkpoint.doneTaps"

  static var taps: [[String: Any]] {
    UserDefaults.standard.array(forKey: key) as? [[String: Any]] ?? []
  }

  static func add(_ tap: [String: Any]) {
    UserDefaults.standard.set(taps + [tap], forKey: key)
  }

  static func removeFirst(_ count: Int) {
    UserDefaults.standard.set(Array(taps.dropFirst(max(0, count))), forKey: key)
  }
}

/// expo-notifications tells iOS a tap has been handled straight away, which lets
/// iOS suspend the app before JavaScript has saved the clear. This saves the tap
/// first, then asks for a little time so the clear usually goes through at once.
final class DoneTapRecorder: NotificationDelegate {
  static let shared = DoneTapRecorder()

  private static let maximumBackgroundSeconds: TimeInterval = 20
  private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

  func didReceive(_ response: UNNotificationResponse, completionHandler: @escaping () -> Void) -> Bool {
    let data = response.notification.request.content.userInfo

    if response.actionIdentifier == markDoneActionIdentifier,
      let alarmId = data["alarmId"] as? String,
      let scheduleRevision = data["scheduleRevision"] as? NSNumber {
      DoneTapStore.add([
        "alarmId": alarmId,
        "scheduleRevision": scheduleRevision.intValue,
        "deliveredAtMs": response.notification.date.timeIntervalSince1970 * 1000,
        "tappedAtMs": Date().timeIntervalSince1970 * 1000
      ])
      beginBackgroundWork()
    }

    // Not handled here: expo-notifications still has to pass the tap to JavaScript.
    return false
  }

  private func beginBackgroundWork() {
    guard backgroundTask == .invalid else {
      return
    }

    backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "checkpoint-done") { [weak self] in
      self?.finishBackgroundWork()
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.maximumBackgroundSeconds) { [weak self] in
      self?.finishBackgroundWork()
    }
  }

  /// Call on the main thread.
  func finishBackgroundWork() {
    guard backgroundTask != .invalid else {
      return
    }

    UIApplication.shared.endBackgroundTask(backgroundTask)
    backgroundTask = .invalid
  }
}

/// Registers at launch, before iOS delivers the tap that started the app.
public class CheckpointDoneTapsSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    NotificationCenterManager.shared.addDelegate(DoneTapRecorder.shared)
    return true
  }
}

public class CheckpointDoneTapsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CheckpointDoneTaps")

    Function("getTaps") { () -> [[String: Any]] in
      DoneTapStore.taps
    }

    Function("removeTaps") { (count: Int) in
      DoneTapStore.removeFirst(count)
    }

    Function("finishBackgroundWork") {
      DispatchQueue.main.async {
        DoneTapRecorder.shared.finishBackgroundWork()
      }
    }
  }
}
