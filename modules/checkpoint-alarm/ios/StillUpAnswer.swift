import ExpoModulesCore
import ExpoNotifications
import UIKit
import UserNotifications

/// Match `NOTIFICATION_CATEGORY_IDS.STILL_UP` and `NOTIFICATION_ACTION_IDS.IM_UP` in
/// lib/notification-categories.ts.
private let stillUpCategoryIdentifier = "still-up"
private let imUpActionIdentifier = "im-up"

/// "I'm up" on the Lock Screen doesn't open the app, and iOS can suspend it again before
/// JavaScript has started. The alarm that would ring next is removed here, before that.
final class StillUpAnswerHandler: NotificationDelegate {
  static let shared = StillUpAnswerHandler()

  func didReceive(_ response: UNNotificationResponse, completionHandler: @escaping () -> Void) -> Bool {
    let content = response.notification.request.content
    let isAnswer = response.actionIdentifier == imUpActionIdentifier
      || response.actionIdentifier == UNNotificationDefaultActionIdentifier

    if #available(iOS 26.0, *),
      isAnswer,
      content.categoryIdentifier == stillUpCategoryIdentifier,
      let ringId = (content.userInfo["stillUpRingId"] as? String).flatMap(UUID.init(uuidString:)) {
      try? AlarmController.cancel(id: ringId)
    }

    // Not handled here: expo-notifications still has to pass the tap to JavaScript.
    return false
  }
}

/// Registers at launch, before iOS delivers the tap that started the app.
public class StillUpAnswerSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    NotificationCenterManager.shared.addDelegate(StillUpAnswerHandler.shared)
    return true
  }
}
