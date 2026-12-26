import ExpoModulesCore
import Foundation

/// Counts steps for checkpoints that are finished by walking. The rules, such as
/// which steps belong to a run, are in lib/checkpoint-steps-plan.ts.
public class CheckpointStepsModule: Module {
  private let counter = StepCounter()

  public func definition() -> ModuleDefinition {
    Name("CheckpointSteps")

    Events("onSteps", "onStepsFailed")

    /// `granted`, `denied`, `undetermined` or `unavailable`. Never shows the prompt.
    Function("getAccess") { () -> String in
      StepCounter.access()
    }

    AsyncFunction("requestAccess") { (promise: Promise) in
      self.counter.requestAccess { promise.resolve($0) }
    }

    AsyncFunction("countSince") { (sinceMs: Double, promise: Promise) in
      self.counter.count(since: Self.date(sinceMs)) { result in
        switch result {
        case .success(let steps):
          promise.resolve(steps)
        case .failure(let error):
          promise.reject("ERR_STEPS", error.localizedDescription)
        }
      }
    }

    Function("startUpdates") { (sinceMs: Double) in
      self.counter.startUpdates(since: Self.date(sinceMs)) { [weak self] result in
        switch result {
        case .success(let steps):
          self?.sendEvent("onSteps", ["sinceMs": sinceMs, "steps": steps])
        case .failure:
          self?.sendEvent("onStepsFailed", ["sinceMs": sinceMs])
        }
      }
    }

    Function("stopUpdates") {
      self.counter.stopUpdates()
    }

    OnDestroy {
      self.counter.stopUpdates()
    }
  }

  private static func date(_ milliseconds: Double) -> Date {
    Date(timeIntervalSince1970: milliseconds / 1000)
  }
}
