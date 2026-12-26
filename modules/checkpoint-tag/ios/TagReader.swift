import CoreNFC
import Foundation

struct TagReaderMessages {
  /// In the sheet while it waits.
  var prompt = ""
  var matched = ""
  var different = ""
  var random = ""
  var several = ""
}

enum TagReaderOutcome {
  case read(String)
  case random
  case cancelled
  case timedOut
  case busy
  case failed
}

/// One tap of one tag. It reads the number that every tag gives away when it is
/// found, never connects to the tag, and never writes to it.
final class TagReader: NSObject, NFCTagReaderSessionDelegate {
  static var isAvailable: Bool {
    NFCTagReaderSession.readingAvailable
  }

  private let messages: TagReaderMessages
  /// When set, a different tag ends the sheet with an error, where the eyes are.
  private let expected: String?
  private var completion: ((TagReaderOutcome) -> Void)?
  private var session: NFCTagReaderSession?

  init(messages: TagReaderMessages, expected: String?, completion: @escaping (TagReaderOutcome) -> Void) {
    self.messages = messages
    self.expected = expected
    self.completion = completion
  }

  /// Everything runs on the main queue, so the one answer is given once.
  func begin() {
    guard
      Self.isAvailable,
      let session = NFCTagReaderSession(pollingOption: [.iso14443, .iso15693], delegate: self, queue: .main)
    else {
      finish(.failed)
      return
    }
    session.alertMessage = messages.prompt
    self.session = session
    session.begin()
  }

  func cancel() {
    session?.invalidate()
    finish(.cancelled)
  }

  private func finish(_ outcome: TagReaderOutcome) {
    let completion = self.completion
    self.completion = nil
    session = nil
    completion?(outcome)
  }

  func tagReaderSessionDidBecomeActive(_ session: NFCTagReaderSession) {}

  func tagReaderSession(_ session: NFCTagReaderSession, didDetect tags: [NFCTag]) {
    guard tags.count == 1, let identifier = tags.first.flatMap(Self.identifier) else {
      session.alertMessage = messages.several
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
        session.restartPolling()
      }
      return
    }

    switch TagIdentity(identifier: identifier) {
    case .tag(let id):
      if let expected, expected != id {
        session.invalidate(errorMessage: messages.different)
      } else {
        session.alertMessage = messages.matched
        session.invalidate()
      }
      finish(.read(id))
    case .random:
      session.invalidate(errorMessage: messages.random)
      finish(.random)
    case nil:
      session.invalidate()
      finish(.failed)
    }
  }

  func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError error: Error) {
    // After a tap this only confirms that the sheet closed.
    switch (error as? NFCReaderError)?.code {
    case .readerSessionInvalidationErrorUserCanceled:
      finish(.cancelled)
    case .readerSessionInvalidationErrorSessionTimeout:
      finish(.timedOut)
    case .readerSessionInvalidationErrorSystemIsBusy:
      finish(.busy)
    default:
      finish(.failed)
    }
  }

  private static func identifier(of tag: NFCTag) -> Data? {
    switch tag {
    case .miFare(let tag):
      return tag.identifier
    case .iso7816(let tag):
      return tag.identifier
    case .iso15693(let tag):
      return tag.identifier
    default:
      return nil
    }
  }
}
