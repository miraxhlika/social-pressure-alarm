import CoreMotion
import Foundation

/// The phone's own step counter. It keeps counting while the app is closed, so
/// asking for everything since a moment includes steps with the phone locked.
final class StepCounter {
  /// `restricted` is also what iOS reports when Fitness Tracking is off for the
  /// whole phone. Both are changed in Settings.
  static func access() -> String {
    guard CMPedometer.isStepCountingAvailable() else {
      return "unavailable"
    }
    switch CMPedometer.authorizationStatus() {
    case .authorized:
      return "granted"
    case .notDetermined:
      return "undetermined"
    default:
      return "denied"
    }
  }

  private let pedometer = CMPedometer()
  private var isUpdating = false

  /// iOS has no way to only ask. The first question to the counter shows the prompt.
  func requestAccess(completion: @escaping (String) -> Void) {
    guard Self.access() == "undetermined" else {
      completion(Self.access())
      return
    }
    let now = Date()
    pedometer.queryPedometerData(from: now.addingTimeInterval(-1), to: now) { _, _ in
      completion(Self.access())
    }
  }

  /// All steps from `start` until now.
  func count(since start: Date, completion: @escaping (Result<Int, Error>) -> Void) {
    let now = Date()
    pedometer.queryPedometerData(from: min(start, now), to: now) { data, error in
      if let data {
        completion(.success(data.numberOfSteps.intValue))
      } else {
        completion(.failure(error ?? CocoaError(.featureUnsupported)))
      }
    }
  }

  /// Reports the total since `start` again whenever it changes, a few seconds behind.
  func startUpdates(since start: Date, onChange: @escaping (Result<Int, Error>) -> Void) {
    stopUpdates()
    isUpdating = true
    pedometer.startUpdates(from: min(start, Date())) { data, error in
      if let data {
        onChange(.success(data.numberOfSteps.intValue))
      } else if let error {
        onChange(.failure(error))
      }
    }
  }

  /// Stopping a counter that never started would show the prompt, so a reload must not do it.
  func stopUpdates() {
    guard isUpdating else {
      return
    }
    isUpdating = false
    pedometer.stopUpdates()
  }
}
