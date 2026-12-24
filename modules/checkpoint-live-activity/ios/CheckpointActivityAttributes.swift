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
    /// `QR Scan`, `Barcode Scan`, `Checklist`, or `Open to check in`.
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
  /// Opens `/ringing` for this checkpoint. The app decides at tap time what to
  /// show, so the link is right even when the widget was drawn too early.
  var ringingURL: String
}
