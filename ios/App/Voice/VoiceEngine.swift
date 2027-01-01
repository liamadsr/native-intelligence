import AVFoundation
import Foundation

/// The phone's side of a call with the agent: it hears the person (on the device, never in the cloud),
/// says the agent's words in the voice they picked, and hears them over its own voice.
///
/// It has its own audio session mode (`.voiceChat`, with the system's echo canceller), which a recording
/// deliberately doesn't use: the two never run together.
@MainActor
final class VoiceEngine: NSObject {
    /// What has been heard in this turn, each time it changes.
    var onHeard: ((String) -> Void)?
    /// The last queued sentence has been said.
    var onQuiet: (() -> Void)?
    /// A sentence started: for the echo guard.
    var onSaying: ((String) -> Void)?
    /// It can no longer hear: why, in words for the screen.
    var onDeaf: ((String) -> Void)?

    private var engine: AVAudioEngine?
    private var transcriber: AppleSpeechLiveTranscriber?
    private let feed = FeedBox()
    private var finals = ""
    private var volatile = ""
    private let speech = AVSpeechSynthesizer()
    private var queued = 0
    private var watchers: [NSObjectProtocol] = []
    /// Goes up with every start and end, so a start that was overtaken stops where it is.
    private var round = 0

    override init() {
        super.init()
        speech.delegate = self
        speech.usesApplicationAudioSession = true
    }

    var isSpeaking: Bool { queued > 0 }

    /// Opens the microphone. Throws words for the screen when the phone can't listen; speaking still works then.
    func listen() async throws {
        round += 1
        let mine = round
        let allowed = await AVAudioApplication.requestRecordPermission()
        guard mine == round else { throw CancellationError() }
        guard allowed else { throw Problem.noMicrophone }
        let model = SpeechModelManager.shared
        if !model.isReady { await model.prewarm() }
        guard mine == round else { throw CancellationError() }
        guard model.isReady, model.locale != nil else { throw Problem.noSpeech(model.userFacingMessage ?? "This phone can’t turn speech into words yet.") }
        try session()
        try await newTranscriber()
        guard mine == round else { throw CancellationError() }
        let engine = AVAudioEngine()
        // The system's echo canceller, so the agent's own voice isn't taken for the person's.
        try engine.inputNode.setVoiceProcessingEnabled(true)
        let format = engine.inputNode.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw Problem.noMicrophone }
        let feed = feed
        engine.inputNode.installTap(onBus: 0, bufferSize: 2048, format: format) { buffer, _ in feed.take(buffer) }
        engine.prepare()
        try engine.start()
        self.engine = engine
        watch()
    }

    /// The audio session for a call that only speaks (no microphone, or speech can't be read here).
    func session() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try session.setActive(true)
    }

    /// Stops hearing without closing the microphone, and starts again.
    func mute(_ on: Bool) { feed.muted = on }

    /// The turn is over: what was said, whole. The next turn's words go to a new transcriber at once,
    /// so nothing said while this one finishes is lost.
    func takeTurn() async -> String {
        let old = transcriber
        let heardAlready = finals
        let guess = volatile
        finals = ""
        volatile = ""
        transcriber = nil
        var rest = ""
        // Before anything waits: the last words can come back at once.
        old?.onSegment = { segment in if segment.isFinal { rest = [rest, segment.text.trimmingCharacters(in: .whitespacesAndNewlines)].filter { !$0.isEmpty }.joined(separator: " ") } }
        old?.onStatus = nil
        let mine = round
        do { try await newTranscriber() } catch { if mine == round { onDeaf?("I stopped hearing you. End the call and try again.") } }
        guard let old else { return join(heardAlready, guess) }
        await old.finish()
        // The guess on screen is better than nothing when the last words never came back whole.
        return join(heardAlready, rest.isEmpty ? guess : rest)
    }

    /// What has been heard so far in this turn.
    var heardSoFar: String { join(finals, volatile) }

    /// Forgets what was heard (the agent's own voice, coming back).
    func forget() {
        finals = ""
        volatile = ""
        guard let old = transcriber else { return }
        transcriber = nil
        old.onSegment = nil
        old.onStatus = nil
        Task { try? await newTranscriber(); old.cancel() }
    }

    func say(_ sentence: String) {
        let utterance = AVSpeechUtterance(string: sentence)
        utterance.voice = AgentVoice.current
        utterance.postUtteranceDelay = 0.08
        queued += 1
        speech.speak(utterance)
    }

    func hush() {
        queued = 0
        speech.stopSpeaking(at: .immediate)
    }

    /// - Parameter handingOver: something else has the microphone from here, so the audio is left on for it.
    func close(handingOver: Bool = false) {
        round += 1
        hush()
        feed.muted = false
        watchers.forEach(NotificationCenter.default.removeObserver)
        watchers = []
        feed.target = nil
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        transcriber?.onSegment = nil
        transcriber?.cancel()
        transcriber = nil
        finals = ""
        volatile = ""
        guard !handingOver, !iOSRecordingService.shared.hasActiveSession, TeamCallCenter.shared.session == nil else { return }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: - Inside

    enum Problem: LocalizedError {
        case noMicrophone
        case noSpeech(String)
        var errorDescription: String? {
            switch self {
            case .noMicrophone: "I can’t hear you. The microphone is off for Native Intelligence. Turn it on in your iPhone’s settings, or type."
            case .noSpeech(let words): words
            }
        }
    }

    private func newTranscriber() async throws {
        let model = SpeechModelManager.shared
        guard let locale = model.locale else { throw Problem.noSpeech("This phone can’t turn speech into words yet.") }
        let next = AppleSpeechLiveTranscriber(locale: locale, analyzerFormat: model.analyzerFormat)
        next.onSegment = { [weak self, weak next] segment in
            guard let self, self.transcriber === next else { return }
            let text = segment.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if segment.isFinal {
                self.finals = self.join(self.finals, text)
                self.volatile = ""
            } else {
                self.volatile = text
            }
            self.onHeard?(self.join(self.finals, self.volatile))
        }
        next.onStatus = { [weak self] status in if case .failed(let message) = status { self?.onDeaf?(message) } }
        transcriber = next
        // Fed from here on: what is said before it has started waits inside it.
        feed.target = next
        try await next.start()
    }

    private func join(_ a: String, _ b: String) -> String { [a, b].filter { !$0.isEmpty }.joined(separator: " ") }

    /// A phone call, or headphones pulled out: iOS stops the engine, and it starts again when it may.
    private func watch() {
        let center = NotificationCenter.default
        watchers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            MainActor.assumeIsolated {
                guard let self, let raw, let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
                if type == .began { self.hush(); self.onQuiet?() } else { self.restart() }
            }
        })
        watchers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.restart() }
        })
    }

    private func restart() {
        guard let engine, !engine.isRunning else { return }
        do {
            try AVAudioSession.sharedInstance().setActive(true)
            try engine.start()
        } catch { onDeaf?("Something else is using the microphone. End the call and try again.") }
    }
}

extension VoiceEngine: AVSpeechSynthesizerDelegate {
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        let words = utterance.speechString
        Task { @MainActor in self.onSaying?(words) }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in
            guard self.queued > 0 else { return }
            self.queued -= 1
            if self.queued == 0 { self.onQuiet?() }
        }
    }
}

/// Where the microphone's sound goes. Read on the audio thread, changed on the main one.
private final class FeedBox: @unchecked Sendable {
    private let lock = NSLock()
    private var current: AppleSpeechLiveTranscriber?
    private var quiet = false

    var target: AppleSpeechLiveTranscriber? {
        get { lock.withLock { current } }
        set { lock.withLock { current = newValue } }
    }

    var muted: Bool {
        get { lock.withLock { quiet } }
        set { lock.withLock { quiet = newValue } }
    }

    func take(_ buffer: AVAudioPCMBuffer) {
        let to = lock.withLock { quiet ? nil : current }
        to?.feed(buffer)
    }
}

/// The voice the agent speaks with on this phone: one of the phone's own. The voices of the desktop
/// app run on the computer and aren't on the phone.
enum AgentVoice {
    private static let key = "ni.agent.voice"

    static var chosenID: String? {
        get { UserDefaults.standard.string(forKey: key) }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }

    /// The phone's voices for its language, the best-sounding first, without the novelty ones.
    static var all: [AVSpeechSynthesisVoice] {
        let language = String((Locale.preferredLanguages.first ?? "en-US").prefix(2))
        return AVSpeechSynthesisVoice.speechVoices()
            .filter { $0.language.hasPrefix(language) && !$0.voiceTraits.contains(.isNoveltyVoice) }
            .sorted { ($0.quality.rawValue, $1.name) > ($1.quality.rawValue, $0.name) }
    }

    static var current: AVSpeechSynthesisVoice? {
        chosenID.flatMap(AVSpeechSynthesisVoice.init(identifier:)) ?? all.first
    }
}
