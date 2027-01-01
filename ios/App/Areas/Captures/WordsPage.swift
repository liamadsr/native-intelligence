import AVFoundation
import SwiftUI

/// A capture word for word, with the line it was opened for lit up. Where the website keeps its sound, it plays.
struct WordsPage: View {
    let id: UUID
    let quote: String?
    @StateObject private var sound = CaptureSound()
    @State private var lines: [CapturesRules.Line] = []
    @State private var lit: Int?
    @State private var title = ""
    @State private var loaded = false
    @State private var problem: String?
    @State private var finding = false
    @State private var words = ""
    @FocusState private var typing: Bool

    private var found: [CapturesRules.Line] { words.isEmpty ? lines : lines.filter { CapturesRules.matches(words, in: [$0.who, $0.text]) } }

    var body: some View {
        NIPageFrame { NIBarTitle("Word for word") } trailing: {
            NIRoundButton(icon: finding ? "x" : "search", label: finding ? "Stop looking" : "Find a word") {
                finding.toggle()
                words = ""
                typing = finding
            }
        } content: {
            ScrollViewReader { scroll in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if finding { FindField(prompt: "Find a word", words: $words).focused($typing).padding(.horizontal, 4).padding(.bottom, 8) }
                        if let problem { NILoadFailed(message: problem) { Task { await load() } }.padding(.horizontal, 14) }
                        else if !loaded { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
                        else if lines.isEmpty { NIEmpty(title: "No words were kept").padding(.horizontal, 14) }
                        else if found.isEmpty { NIEmpty(title: "Nobody said that").padding(.horizontal, 14) }
                        ForEach(found) { line($0).id($0.id) }
                    }
                    .padding(.horizontal, 6).padding(.top, 6).padding(.bottom, 20)
                }
                .scrollIndicators(.hidden)
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: lit) { _, lit in if let lit { scroll.scrollTo(lit, anchor: .center) } }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { if sound.kept { SoundBar(sound: sound) } }
        }
        .task { await load() }
        .onDisappear { sound.stop() }
    }

    private func load() async {
        do {
            problem = nil
            let capture = try await CaptureStore.shared.look(id)
            title = capture?.title ?? ""
            lines = CapturesRules.lines(capture?.transcript)
            loaded = true
        } catch is CancellationError { return } catch { problem = AppAPI.words(error); return }
        // After the lines are laid out, or there is nothing to scroll to.
        try? await Task.sleep(for: .milliseconds(50))
        lit = CapturesRules.line(of: quote, in: lines)?.id
        await sound.find(id)
    }

    private func line(_ line: CapturesRules.Line) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if let who = line.who { Text(who == "Me" ? "You" : who).font(.ni(14, .semibold)) }
            Text(line.text).ni(.lead).textSelection(.enabled)
        }
        .foregroundStyle(NI.foreground)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 14).padding(.vertical, 11)
        .background(line.id == lit ? NI.ownWords : .clear, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

/// The sound of a capture, where the website keeps it (team calls, so far).
@MainActor
final class CaptureSound: ObservableObject {
    @Published private(set) var kept = false
    @Published private(set) var playing = false
    @Published private(set) var at: Double = 0
    @Published private(set) var length: Double = 0
    @Published private(set) var fast = false
    private var file: File?
    private var capture: UUID?
    private var player: AVPlayer?
    private var clock: Any?

    struct File: Decodable { let id: String; let state: String?; let durationMs: Double? }
    private struct Files: Decodable { let files: [File]? }
    private struct Link: Decodable { let url: String }

    static func file(of capture: UUID) async -> File? {
        let answer: Files? = try? await AppAPI.call("GET", "/api/account/captures/\(capture.uuidString.lowercased())/audio")
        return answer?.files?.first { $0.state == "ready" }
    }

    static func link(_ file: File, of capture: UUID, as use: String) async throws -> URL? {
        let answer: Link = try await AppAPI.call("GET", "/api/account/captures/\(capture.uuidString.lowercased())/audio", query: ["file": file.id, "as": use])
        return URL(string: answer.url)
    }

    func find(_ capture: UUID) async {
        self.capture = capture
        file = await Self.file(of: capture)
        length = (file?.durationMs ?? 0) / 1000
        kept = file != nil
    }

    func press() async {
        if playing { player?.pause(); playing = false; return }
        if player == nil {
            guard let file, let capture else { return }
            do {
                guard let url = try await Self.link(file, of: capture, as: "play") else { return }
                try? AVAudioSession.sharedInstance().setCategory(.playback)
                let player = AVPlayer(url: url)
                clock = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main) { [weak self] time in
                    MainActor.assumeIsolated { self?.moved(to: time.seconds) }
                }
                self.player = player
            } catch { Toasts.shared.show(AppAPI.words(error)); return }
        }
        if length > 0, at >= length - 0.5 { await player?.seek(to: .zero) }
        player?.playImmediately(atRate: fast ? 1.5 : 1)
        playing = true
    }

    private func moved(to seconds: Double) {
        at = seconds
        if length > 0, seconds >= length - 0.3 { playing = false }
    }

    func changeSpeed() {
        fast.toggle()
        if playing { player?.rate = fast ? 1.5 : 1 }
    }

    func stop() {
        if let clock { player?.removeTimeObserver(clock) }
        clock = nil
        player?.pause()
        player = nil
        playing = false
    }
}

private struct SoundBar: View {
    @ObservedObject var sound: CaptureSound

    var body: some View {
        HStack(spacing: 12) {
            NIRoundButton(icon: sound.playing ? "pause" : "play", label: sound.playing ? "Pause" : "Play", fill: NI.tintHover, ink: NI.foreground) { Task { await sound.press() } }
            VStack(spacing: 6) {
                GeometryReader { bar in
                    Capsule().fill(NI.tintActive).overlay(alignment: .leading) {
                        Capsule().fill(NI.foreground).frame(width: bar.size.width * (sound.length > 0 ? min(sound.at / sound.length, 1) : 0))
                    }
                }
                .frame(height: 4)
                HStack { Text(time(sound.at)); Spacer(); Text(time(sound.length)) }.font(.ni(13)).monospacedDigit().foregroundStyle(NI.quiet)
            }
            .accessibilityElement(children: .combine)
            Button(sound.fast ? "1.5×" : "1×") { sound.changeSpeed() }.buttonStyle(.niSmall()).accessibilityLabel("Speed")
        }
        .padding(.leading, 6).padding(.trailing, 12)
        .frame(minHeight: 62)
        .niRaised(RoundedRectangle(cornerRadius: 31, style: .continuous))
        .padding(.horizontal, 14).padding(.top, 8).padding(.bottom, bottomRoom)
        .background(NI.background)
    }

    private func time(_ seconds: Double) -> String { Duration.seconds(seconds.isFinite ? seconds : 0).formatted(.time(pattern: .minuteSecond)) }
}
