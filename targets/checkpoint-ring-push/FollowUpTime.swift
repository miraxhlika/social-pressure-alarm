// Shared with targets/checkpoint-ring-push, which keeps an identical copy.
// lib/ring-push-plan.test.ts checks they match.

/// When a checkpoint rings again after a ring was stopped. All numbers are
/// seconds since the run started. iOS sounds one alarm at a time: a second one
/// that comes due meanwhile leaves both silent, and an untouched alarm sounds
/// for 15 minutes. The distances match lib/attention-plan.ts.
enum FollowUpTime {
  static let ringDistance: Double = 16 * 60
  /// The last ring still leaves this long to check in.
  static let lastRingLead: Double = 60

  /// How long a follow-up can sound before another alarm comes due. If nobody
  /// touches it by then, both go silent. Keeping `ringDistance` here instead would
  /// often leave no ring at all after Stop, just when people fall asleep again.
  static let leadBeforeOther: Double = 5 * 60

  /// Another alarm that must be heard too.
  struct Other {
    let due: Double
    var lead: Double = leadBeforeOther
  }

  /// Nil when no ring fits in the window any more.
  static func offset(now: Double, window: Double, others: [Other]) -> Int? {
    let delay: Double = now < 10 * 60 ? 2 * 60 : now < 30 * 60 ? 5 * 60 : 15 * 60
    let last = (window - lastRingLead).rounded(.down)
    var offset = (now + delay).rounded(.up)

    if offset > last {
      guard last - now >= 60 else {
        return nil
      }
      offset = last
    }
    while let other = others.first(where: { offset > $0.due - $0.lead && offset < $0.due + ringDistance }) {
      offset = (other.due + ringDistance).rounded(.up)
    }
    return offset <= last ? Int(offset) : nil
  }
}
