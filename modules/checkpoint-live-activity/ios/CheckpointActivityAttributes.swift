// SHARED FILE — keep byte-for-byte identical with
// targets/checkpoint-live-activity/CheckpointActivityAttributes.swift.
// ActivityKit matches the app's and the widget extension's attributes by type
// name and Codable shape, so both Swift modules compile their own copy.
// `lib/live-activity-plan.test.ts` fails if the two copies drift.

import ActivityKit
import Foundation

@available(iOS 16.1, *)
struct CheckpointActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// Checkpoint label, e.g. "Take morning meds".
    var title: String
    /// `scan`, `checklist`, or `confirm`. Picks the badge glyph.
    var badgeKind: String
    /// `QR Scan`, `Barcode Scan`, `Checklist`, or `Hold to confirm`.
    var badgeLabel: String
    /// Saved place or object, e.g. "Bathroom cabinet". Empty when unset.
    var placeHint: String
    /// When the checkpoint rings.
    var firesAt: Date
    /// When the grace window closes (`firesAt` + grace period).
    var deadline: Date
  }

  /// Stable checkpoint id; one Live Activity per checkpoint.
  var alarmId: String
  /// Opens `/ringing` for this checkpoint once it is live.
  var ringingURL: String
  /// Opens the app's home screen while the checkpoint is still upcoming.
  var homeURL: String
}
