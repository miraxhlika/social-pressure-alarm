import AVFAudio
import ExpoModulesCore
import Foundation

final class SoundUnreadableException: Exception {
  override var reason: String {
    "This file can't be read as sound."
  }
}

final class SoundTooShortException: Exception {
  override var reason: String {
    "This sound is too short."
  }
}

final class SoundTooQuietException: Exception {
  override var reason: String {
    "This sound is too quiet for an alarm."
  }
}

/// Turns a recording or a picked file into a sound an alarm can play, and keeps it on this phone.
enum OwnSound {
  /// Each saved sound gets a new name, so an alarm that still holds the last one is never changed.
  private static let prefix = "own-sound-"
  private static let sampleRate: Double = 44_100
  /// A little under Apple's 30 seconds.
  static let longestSeconds: Double = 29
  private static let shortestSeconds: Double = 0.5
  /// Shorter sounds are repeated inside the file, with a breath in between.
  private static let filledSeconds: Double = 15
  private static let breathSeconds: Double = 0.4
  /// Loud enough to wake someone next to the bundled tones.
  private static let targetLevel: Float = 0.25
  private static let silentLevel: Float = 0.002
  private static let largestGain: Float = 30

  struct Saved {
    let fileName: String
    let seconds: Double
  }

  /// The length, and how loud each of `count` equal parts is from 0 to 1. Reads only a bit of each
  /// part, so a long song is quick too.
  static func inspect(_ url: URL, count: Int) throws -> (seconds: Double, levels: [Double]) {
    let file = try open(url)
    let format = file.processingFormat
    let part = max(1, file.length / AVAudioFramePosition(max(1, count)))
    let sampled = AVAudioFrameCount(min(part, 8192))
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: sampled) else {
      throw SoundUnreadableException()
    }

    let peaks: [Float] = (0..<max(1, count)).map { index in
      let position = AVAudioFramePosition(index) * part
      guard position < file.length else {
        return 0
      }
      file.framePosition = position
      guard (try? file.read(into: buffer, frameCount: sampled)) != nil else {
        return 0
      }
      return mono(buffer).reduce(0) { max($0, abs($1)) }
    }
    let loudest = max(peaks.max() ?? 0, 0.001)
    return (Double(file.length) / format.sampleRate, peaks.map { Double($0 / loudest) })
  }

  static func save(_ url: URL, startSeconds: Double) throws -> Saved {
    var samples = try read(url, startSeconds: startSeconds)
    guard Double(samples.count) >= shortestSeconds * sampleRate else {
      throw SoundTooShortException()
    }
    try raise(&samples)
    fadeEdges(&samples)

    let breath = [Float](repeating: 0, count: Int(breathSeconds * sampleRate))
    let single = samples
    while
      Double(samples.count) < filledSeconds * sampleRate,
      Double(samples.count + breath.count + single.count) <= longestSeconds * sampleRate
    {
      samples += breath + single
    }

    let fileName = "\(prefix)\(UUID().uuidString.lowercased()).wav"
    try write(samples, fileName: fileName)
    guard AlarmSound.playableFile(named: fileName) != nil else {
      try? FileManager.default.removeItem(at: AlarmSound.ownFolder.appendingPathComponent(fileName))
      throw SoundUnreadableException()
    }
    return Saved(fileName: fileName, seconds: Double(single.count) / sampleRate)
  }

  /// Removes own sounds except this one and any that an alarm still set would play.
  static func prune(keeping fileName: String?) {
    let kept = RingRegister.soundFileNames.union([fileName].compactMap { $0 })
    let files = (try? FileManager.default.contentsOfDirectory(atPath: AlarmSound.ownFolder.path)) ?? []
    for file in files where file.hasPrefix(prefix) && !kept.contains(file) {
      try? FileManager.default.removeItem(at: AlarmSound.ownFolder.appendingPathComponent(file))
    }
  }

  /// Removes the copy a recording or the file picker left in the app's temporary folders.
  static func discard(_ url: URL) {
    let path = url.resolvingSymlinksInPath().path
    let folders = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask) + [
      FileManager.default.temporaryDirectory
    ]
    if folders.contains(where: { path.hasPrefix($0.resolvingSymlinksInPath().path + "/") }) {
      try? FileManager.default.removeItem(at: url)
    }
  }

  private static func open(_ url: URL) throws -> AVAudioFile {
    guard let file = try? AVAudioFile(forReading: url), file.length > 0 else {
      throw SoundUnreadableException()
    }
    return file
  }

  private static func mono(_ buffer: AVAudioPCMBuffer) -> [Float] {
    guard let channels = buffer.floatChannelData else {
      return []
    }
    let count = Int(buffer.format.channelCount)
    return (0..<Int(buffer.frameLength)).map { frame in
      (0..<count).reduce(0) { $0 + channels[$1][frame] } / Float(count)
    }
  }

  /// Up to `longestSeconds` from the start, as one channel at `sampleRate`.
  private static func read(_ url: URL, startSeconds: Double) throws -> [Float] {
    let file = try open(url)
    let format = file.processingFormat
    let start = AVAudioFramePosition(max(0, startSeconds) * format.sampleRate)
    guard
      start < file.length,
      let output = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1),
      let input = AVAudioFormat(standardFormatWithSampleRate: format.sampleRate, channels: 1),
      let converter = AVAudioConverter(from: input, to: output),
      let chunk = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 16_384),
      let single = AVAudioPCMBuffer(pcmFormat: input, frameCapacity: 16_384),
      let converted = AVAudioPCMBuffer(pcmFormat: output, frameCapacity: 16_384)
    else {
      throw SoundUnreadableException()
    }

    file.framePosition = start
    let longest = Int(longestSeconds * sampleRate)
    var samples: [Float] = []

    while samples.count < longest {
      var failure: NSError?
      let status = converter.convert(to: converted, error: &failure) { _, inputStatus in
        guard (try? file.read(into: chunk)) != nil, chunk.frameLength > 0 else {
          inputStatus.pointee = .endOfStream
          return nil
        }
        // Averaged here, because the converter would keep only the first channel.
        mono(chunk).withUnsafeBufferPointer { source in
          single.floatChannelData![0].update(from: source.baseAddress!, count: source.count)
        }
        single.frameLength = chunk.frameLength
        inputStatus.pointee = .haveData
        return single
      }
      samples += mono(converted)
      guard status == .haveData else {
        break
      }
    }
    return Array(samples.prefix(longest))
  }

  /// Makes a quiet sound as loud as the bundled tones. Judged by its louder parts, so pauses in
  /// speech don't count.
  private static func raise(_ samples: inout [Float]) throws {
    let block = Int(sampleRate / 20)
    let levels = stride(from: 0, to: samples.count, by: block).map { start -> Float in
      let part = samples[start..<min(start + block, samples.count)]
      return (part.reduce(0) { $0 + $1 * $1 } / Float(part.count)).squareRoot()
    }.sorted()
    let level = levels[min(levels.count - 1, Int(Double(levels.count) * 0.9))]
    guard level > silentLevel else {
      throw SoundTooQuietException()
    }

    let gain = min(max(targetLevel / level, 1), largestGain)
    // Rounds off the peaks above the knee instead of cutting them.
    let knee: Float = 0.7
    let room: Float = 0.95 - knee
    for index in samples.indices {
      let sample = samples[index] * gain
      let size = abs(sample)
      samples[index] = size <= knee ? sample : (knee + room * tanh((size - knee) / room)) * (sample < 0 ? -1 : 1)
    }
  }

  /// So neither the cut nor a repeat clicks.
  private static func fadeEdges(_ samples: inout [Float]) {
    let fadeIn = Int(0.005 * sampleRate)
    let fadeOut = Int(0.05 * sampleRate)
    for index in 0..<min(fadeIn, samples.count) {
      samples[index] *= Float(index) / Float(fadeIn)
    }
    for index in 0..<min(fadeOut, samples.count) {
      samples[samples.count - 1 - index] *= Float(index) / Float(fadeOut)
    }
  }

  private static func write(_ samples: [Float], fileName: String) throws {
    let manager = FileManager.default
    let draft = manager.temporaryDirectory.appendingPathComponent(fileName)
    defer { try? manager.removeItem(at: draft) }
    let settings: [String: Any] = [
      AVFormatIDKey: kAudioFormatLinearPCM,
      AVSampleRateKey: sampleRate,
      AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 16,
      AVLinearPCMIsFloatKey: false,
      AVLinearPCMIsBigEndianKey: false
    ]

    do {
      let file = try AVAudioFile(forWriting: draft, settings: settings)
      guard
        let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(samples.count))
      else {
        throw SoundUnreadableException()
      }
      samples.withUnsafeBufferPointer { source in
        buffer.floatChannelData![0].update(from: source.baseAddress!, count: source.count)
      }
      buffer.frameLength = AVAudioFrameCount(samples.count)
      try file.write(from: buffer)
      // Closing the file here writes its final length.
    }

    try manager.createDirectory(at: AlarmSound.ownFolder, withIntermediateDirectories: true)
    // An alarm can ring after a restart, before the phone is unlocked for the first time.
    try manager.setAttributes([.protectionKey: FileProtectionType.none], ofItemAtPath: draft.path)
    var saved = AlarmSound.ownFolder.appendingPathComponent(fileName)
    try manager.moveItem(at: draft, to: saved)
    // The sound stays on this phone, also out of its backups.
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try saved.setResourceValues(values)
  }
}
