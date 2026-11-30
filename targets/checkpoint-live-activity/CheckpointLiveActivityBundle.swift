import SwiftUI
import WidgetKit

/// The app's single widget extension: the checkpoint Live Activity plus the
/// Home Screen and Lock Screen widgets, so EAS/Xcode only signs one target.
@main
struct CheckpointLiveActivityBundle: WidgetBundle {
  var body: some Widget {
    CheckpointLiveActivityWidget()
    CheckpointHomeWidget()
    CheckpointLockScreenWidget()
  }
}
