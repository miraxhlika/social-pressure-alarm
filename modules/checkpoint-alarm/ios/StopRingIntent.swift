// Shared with targets/checkpoint-ring-push, which keeps an identical copy.
// lib/ring-test-plan.test.ts checks they match.

import AppIntents
import Foundation

/// Runs when someone taps Stop on a ringing alarm, also on the Lock Screen and
/// with the app closed. It saves the time, then sets the repeat if there is one.
@available(iOS 26.0, *)
struct StopRingIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Stop alarm"
  static let isDiscoverable = false
  static let supportedModes: IntentModes = .background
  static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

  @Parameter(title: "Alarm")
  var alarmId: String

  @Parameter(title: "Name")
  var name: String

  /// 0 when the alarm rings only once.
  @Parameter(title: "Seconds until it rings again")
  var repeatAfterSeconds: Double

  init() {}

  init(alarmId: String, name: String, repeatAfterSeconds: Double) {
    self.alarmId = alarmId
    self.name = name
    self.repeatAfterSeconds = repeatAfterSeconds
  }

  func perform() async throws -> some IntentResult {
    RingLog.add(.stopped, alarmId: alarmId)

    if repeatAfterSeconds > 0 {
      do {
        try await AlarmController.schedule(
          id: UUID(),
          title: name,
          firesAt: Date().addingTimeInterval(repeatAfterSeconds),
          originId: alarmId
        )
      } catch {
        RingLog.add(.failed, alarmId: alarmId, detail: String(describing: error))
      }
    }

    return .result()
  }
}
