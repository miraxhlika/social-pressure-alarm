import ExpoModulesCore

internal struct TagReadOptions: Record {
  @Field var prompt: String = ""
  @Field var matched: String = ""
  @Field var different: String = ""
  @Field var random: String = ""
  @Field var several: String = ""
  @Field var expectedTagId: String?
}

/// Opens the system sheet for reading an NFC tag. What the answers mean is
/// decided in lib/checkpoint-tag-plan.ts.
public class CheckpointTagModule: Module {
  private var reader: TagReader?

  public func definition() -> ModuleDefinition {
    Name("CheckpointTag")

    Function("isAvailable") { () -> Bool in
      TagReader.isAvailable
    }

    AsyncFunction("read") { (options: TagReadOptions, promise: Promise) in
      // iOS shows one sheet at a time.
      guard self.reader == nil else {
        promise.resolve(["status": "busy"])
        return
      }
      let reader = TagReader(
        messages: TagReaderMessages(
          prompt: options.prompt,
          matched: options.matched,
          different: options.different,
          random: options.random,
          several: options.several
        ),
        expected: options.expectedTagId
      ) { [weak self] outcome in
        self?.reader = nil
        promise.resolve(Self.describe(outcome))
      }
      self.reader = reader
      reader.begin()
    }.runOnQueue(.main)

    /// For when the screen goes away while the sheet is open.
    AsyncFunction("cancel") {
      self.reader?.cancel()
    }.runOnQueue(.main)
  }

  private static func describe(_ outcome: TagReaderOutcome) -> [String: String] {
    switch outcome {
    case .read(let id):
      return ["status": "read", "tagId": id]
    case .random:
      return ["status": "random"]
    case .cancelled:
      return ["status": "cancelled"]
    case .timedOut:
      return ["status": "timed-out"]
    case .busy:
      return ["status": "busy"]
    case .failed:
      return ["status": "failed"]
    }
  }
}
