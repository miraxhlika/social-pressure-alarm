// Shared with targets/checkpoint-ring-push, which keeps an identical copy.
// lib/ring-push-plan.test.ts checks they match.

import ActivityKit
import AVFAudio
import Foundation

/// Finds the file an alarm plays. iOS gets only a name and doesn't say when it can't play it, so
/// every file is opened here first. What can't be played becomes Crisp Beacon, never silence.
enum AlarmSound {
  /// Matches `CHECKPOINT_ALARM_SOUND` in lib/attention-plan.ts.
  static let fallbackFileName = "crisp_beacon.wav"
  /// Apple asks for less than 30 seconds.
  static let longestSeconds: Double = 30

  /// Where iOS looks for sounds that didn't come with the app.
  static var ownFolder: URL {
    FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("Sounds", isDirectory: true)
  }

  /// Nil when this file is missing, damaged or too long.
  static func playableFile(named fileName: String) -> URL? {
    guard !fileName.isEmpty, fileName == (fileName as NSString).lastPathComponent else {
      return nil
    }
    return [ownFolder.appendingPathComponent(fileName), Bundle.main.url(forResource: fileName, withExtension: nil)]
      .compactMap { $0 }
      .first(where: isPlayable)
  }

  @available(iOS 26.0, *)
  static func alert(fileName: String?) -> AlertConfiguration.AlertSound {
    if let fileName, playableFile(named: fileName) != nil {
      return .named(fileName)
    }
    return Bundle.main.url(forResource: fallbackFileName, withExtension: nil) == nil
      ? .default
      : .named(fallbackFileName)
  }

  private static func isPlayable(_ url: URL) -> Bool {
    guard
      let file = try? AVAudioFile(forReading: url),
      file.length > 0,
      Double(file.length) / file.processingFormat.sampleRate < longestSeconds,
      let start = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 1024),
      (try? file.read(into: start)) != nil
    else {
      return false
    }
    return start.frameLength > 0
  }
}
