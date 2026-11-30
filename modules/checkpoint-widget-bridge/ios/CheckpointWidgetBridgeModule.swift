import ExpoModulesCore
import Foundation
import WidgetKit

/// Writes the widget snapshot JSON to the shared App Group `UserDefaults` and
/// asks WidgetKit to re-run the timelines. The widget extension decodes the
/// JSON in `CheckpointWidgetSnapshot.swift`.
public class CheckpointWidgetBridgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CheckpointWidgetBridge")

    /// False when this build isn't signed with the App Group, in which case
    /// `UserDefaults(suiteName:)` would silently write to an app-private file
    /// the widget can never read.
    Function("isAppGroupAvailable") { (appGroup: String) -> Bool in
      FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup) != nil
    }

    Function("writeSnapshot") { (appGroup: String, key: String, json: String) -> Bool in
      guard let defaults = UserDefaults(suiteName: appGroup) else {
        return false
      }
      defaults.set(json, forKey: key)
      return true
    }

    Function("clearSnapshot") { (appGroup: String, key: String) in
      UserDefaults(suiteName: appGroup)?.removeObject(forKey: key)
    }

    Function("reloadAllTimelines") {
      WidgetCenter.shared.reloadAllTimelines()
    }
  }
}
