import CryptoKit
import Foundation

/// Turns the number of a tag into what the app may keep: a hash, so the number
/// itself never leaves this file.
enum TagIdentity: Equatable {
  case tag(String)
  /// The number is made up again on every tap, so it can't be recognised later.
  case random

  /// Keep in sync with `TAG_ID_PREFIX` in lib/checkpoint-tag-plan.ts.
  static let prefix = "tag1:"

  init?(identifier: Data) {
    guard !identifier.isEmpty else {
      return nil
    }
    // ISO 14443-3: a 4-byte number that starts with 08 is random. Bank cards,
    // passports and phones do this.
    if identifier.count == 4, identifier.first == 0x08 {
      self = .random
      return
    }
    // The words in front keep it from matching a list of hashed numbers made for something else.
    let digest = SHA256.hash(data: Data("checkpoint-alarm-tag:".utf8) + identifier)
    self = .tag(Self.prefix + digest.map { String(format: "%02x", $0) }.joined())
  }
}
