// Shared with targets/checkpoint-ring-push, which keeps an identical copy.
// lib/ring-push-plan.test.ts checks they match.

import AppIntents
import Foundation

/// Runs when someone taps Stop on a ringing alarm, also on the Lock Screen and
/// with the app closed. It saves the time, ends other rings of the same
/// checkpoint, then sets the next ring if there is one.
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

  /// Ring tests only. 0 when the alarm rings only once.
  @Parameter(title: "Seconds until it rings again")
  var repeatAfterSeconds: Double

  /// `RingDetails` as text. Carried here as well as in RingRegister, which can't
  /// be read before the first unlock.
  @Parameter(title: "Details")
  var details: String?

  init() {}

  init(alarmId: String, repeatAfterSeconds: Double, ring: RingDetails) {
    self.alarmId = alarmId
    self.name = ring.title
    self.repeatAfterSeconds = repeatAfterSeconds
    self.details = ring.encoded
  }

  func perform() async throws -> some IntentResult {
    let ring = RingDetails.decode(details) ?? RingDetails(title: name)
    await AlarmController.finish(.stopped, alarmId: alarmId, ring: ring)

    if repeatAfterSeconds > 0 {
      do {
        try await AlarmController.schedule(
          id: UUID(),
          schedule: .fixed(Date().addingTimeInterval(repeatAfterSeconds)),
          ring: RingDetails(title: name),
          originId: alarmId
        )
      } catch {
        RingLog.add(.failed, alarmId: alarmId, detail: String(describing: error), ring: ring)
      }
    }

    return .result()
  }
}
