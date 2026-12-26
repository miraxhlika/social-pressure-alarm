import ExpoModulesCore
import Foundation

#if canImport(ActivityKit)
import ActivityKit
#endif

struct CheckpointActivityPayload: Record {
  @Field var alarmId: String = ""
  @Field var title: String = ""
  @Field var badgeKind: String = "confirm"
  @Field var badgeLabel: String = "Open to check in"
  @Field var placeHint: String = ""
  @Field var firesAtMs: Double = 0
  @Field var deadlineMs: Double = 0
  @Field var ringingUrl: String = ""
}

final class LiveActivitiesDisabledException: Exception {
  override var reason: String {
    "Live Activities are turned off for this app in iOS Settings."
  }
}

public class CheckpointLiveActivityModule: Module {
  private var observers: [Task<Void, Never>] = []

  public func definition() -> ModuleDefinition {
    Name("CheckpointLiveActivity")

    /// `onStartToken`: iOS gave this phone a new token for cards started by the
    /// server. `onActivityStarted`: a card went up, from the app or the server.
    Events("onStartToken", "onActivityStarted")

    // From the first moment, because iOS launches the app in the background
    // when the server starts a card.
    OnCreate {
      self.observe()
    }

    OnDestroy {
      self.observers.forEach { $0.cancel() }
      self.observers = []
    }

    /// Null below iOS 17.2, and until iOS has given one.
    Function("getStartToken") { () -> String? in
      if #available(iOS 17.2, *) {
        return CheckpointActivityController.CheckpointActivity.pushToStartToken.map(Self.describe)
      }
      return nil
    }

    /// Which of Apple's servers knows this build's tokens.
    Function("getPushEnvironment") { () -> String in
      PushEnvironment.current
    }

    /// ActivityKit with `ActivityContent` and stale dates needs iOS 16.2.
    Function("isSupported") { () -> Bool in
      if #available(iOS 16.2, *) {
        return true
      }
      return false
    }

    /// False when the user switched Live Activities off in iOS Settings.
    Function("areActivitiesEnabled") { () -> Bool in
      if #available(iOS 16.2, *) {
        return ActivityAuthorizationInfo().areActivitiesEnabled
      }
      return false
    }

    Function("getActiveAlarmIds") { () -> [String] in
      if #available(iOS 16.2, *) {
        return CheckpointActivityController.activeAlarmIds()
      }
      return []
    }

    /// Updates this checkpoint's activity in place, or requests a new one.
    /// Any activity for a different checkpoint is ended first so the Lock
    /// Screen only ever shows the most urgent checkpoint.
    AsyncFunction("startOrUpdate") { (payload: CheckpointActivityPayload) async throws -> String? in
      if #available(iOS 16.2, *) {
        return try await CheckpointActivityController.startOrUpdate(payload)
      }
      return nil
    }

    /// Ends the activity for `alarmId`, or every checkpoint activity when nil.
    AsyncFunction("end") { (alarmId: String?) async -> Void in
      if #available(iOS 16.2, *) {
        await CheckpointActivityController.end(alarmId: alarmId)
      }
    }
  }

  private func observe() {
    if #available(iOS 16.2, *) {
      observers.append(
        Task { [weak self] in
          for await activity in CheckpointActivityController.CheckpointActivity.activityUpdates {
            await CheckpointActivityController.tidy()
            self?.sendEvent("onActivityStarted", ["alarmId": activity.attributes.alarmId])
          }
        })
    }

    if #available(iOS 17.2, *) {
      observers.append(
        Task { [weak self] in
          for await token in CheckpointActivityController.CheckpointActivity.pushToStartTokenUpdates {
            self?.sendEvent("onStartToken", ["token": Self.describe(token)])
          }
        })
    }
  }

  private static func describe(_ token: Data) -> String {
    token.map { String(format: "%02x", $0) }.joined()
  }
}

/// How the app was signed decides which of Apple's servers its tokens belong to.
enum PushEnvironment {
  static let current: String = {
    #if targetEnvironment(simulator)
      return "development"
    #else
      // The App Store and TestFlight leave the profile out, and always use production.
      guard
        let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
        let profile = try? Data(contentsOf: url)
      else {
        return "production"
      }
      return read(profile: profile)
    #endif
  }()

  /// The profile is a signed file with a property list inside.
  static func read(profile: Data) -> String {
    guard
      let start = profile.range(of: Data("<?xml".utf8)),
      let end = profile.range(of: Data("</plist>".utf8), in: start.lowerBound..<profile.endIndex),
      let plist = try? PropertyListSerialization.propertyList(
        from: profile.subdata(in: start.lowerBound..<end.upperBound), format: nil) as? [String: Any],
      let entitlements = plist["Entitlements"] as? [String: Any],
      let environment = entitlements["aps-environment"] as? String
    else {
      return "production"
    }
    return environment
  }
}

@available(iOS 16.2, *)
enum CheckpointActivityController {
  typealias CheckpointActivity = Activity<CheckpointActivityAttributes>

  static func activeAlarmIds() -> [String] {
    CheckpointActivity.activities
      .filter { isLive($0) }
      .map { $0.attributes.alarmId }
  }

  static func startOrUpdate(_ payload: CheckpointActivityPayload) async throws -> String {
    let firesAt = Date(timeIntervalSince1970: payload.firesAtMs / 1000)
    let deadline = Date(timeIntervalSince1970: max(payload.deadlineMs, payload.firesAtMs) / 1000)
    let state = CheckpointActivityAttributes.ContentState(
      title: payload.title,
      badgeKind: payload.badgeKind,
      badgeLabel: payload.badgeLabel,
      placeHint: payload.placeHint,
      firesAt: firesAt,
      deadline: deadline
    )
    // Going stale makes the system re-render the widget, which is how the UI
    // moves on at `firesAt` or `deadline` without the app running. There is only
    // one such moment per update, and iOS never honors it sooner than two minutes
    // after the update. When `firesAt` is closer than that, the widget shows its
    // `imminent` layout, which stays true past `firesAt`, so `deadline` is the
    // one to spend it on.
    let staleDate = firesAt.timeIntervalSince(Date()) > 2 * 60 ? firesAt : deadline
    let content = ActivityContent(state: state, staleDate: staleDate, relevanceScore: 100)

    var existing: CheckpointActivity?
    for activity in CheckpointActivity.activities {
      if existing == nil, isLive(activity), activity.attributes.alarmId == payload.alarmId {
        existing = activity
      } else {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }

    if let existing {
      await existing.update(content)
      return existing.id
    }

    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
      throw LiveActivitiesDisabledException()
    }

    let attributes = CheckpointActivityAttributes(
      alarmId: payload.alarmId,
      ringingURL: payload.ringingUrl
    )
    let activity = try CheckpointActivity.request(attributes: attributes, content: content, pushType: nil)
    return activity.id
  }

  static func end(alarmId: String?) async {
    for activity in CheckpointActivity.activities where alarmId == nil || activity.attributes.alarmId == alarmId {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
  }

  /// The server can start a card for a run the app is already showing, and iOS
  /// doesn't mind two. The first by id stays, so that doing this twice is safe.
  /// Cards of runs that are over go too, as nobody may have opened the app since.
  static func tidy() async {
    var shown = Set<String>()
    for activity in CheckpointActivity.activities.filter(isLive).sorted(by: { $0.id < $1.id }) {
      let isOver = activity.content.state.deadline < Date()
      if isOver || !shown.insert(activity.attributes.alarmId).inserted {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }
  }

  private static func isLive(_ activity: CheckpointActivity) -> Bool {
    activity.activityState == .active || activity.activityState == .stale
  }
}
