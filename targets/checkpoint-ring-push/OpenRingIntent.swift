// Shared with targets/checkpoint-ring-push, which keeps an identical copy.
// lib/ring-push-plan.test.ts checks they match.

import AppIntents
import Foundation

/// The second button on a ringing alarm, for example "Check in". iOS doesn't
/// stop the sound for this button, so the intent does, and the app opens.
@available(iOS 26.0, *)
struct OpenRingIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Open app"
  static let isDiscoverable = false
  static let supportedModes: IntentModes = .foreground(.immediate)
  static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

  @Parameter(title: "Alarm")
  var alarmId: String

  /// `RingDetails` as text. See StopRingIntent.
  @Parameter(title: "Details")
  var details: String?

  init() {}

  init(alarmId: String, ring: RingDetails) {
    self.alarmId = alarmId
    self.details = ring.encoded
  }

  func perform() async throws -> some IntentResult {
    let ring = RingDetails.decode(details) ?? RingDetails(title: "")
    await AlarmController.finish(.opened, alarmId: alarmId, ring: ring)
    return .result()
  }
}
