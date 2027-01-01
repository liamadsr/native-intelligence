import AVFoundation
import SwiftUI

/// Name and model: what the agent is called, how it sounds and looks, and which AI model it uses.
struct AgentNamePage: View {
    @ObservedObject private var own = OwnAgent.shared
    @ObservedObject private var models = ClaudeConfiguration.shared
    @State private var naming = false
    @State private var choosing = false

    var body: some View {
        NIPage("Name and model", ask: NIAsk(placeholder: "Ask \(own.name) anything", context: "The person is on the page with your name (\(own.name)), voice, look and AI model."),
               refresh: { await own.refresh() }) {
            VStack(spacing: 0) {
                iOSAgentOrb(status: .resting, size: 112)
                Text(own.name).ni(.title).foregroundStyle(NI.foreground).padding(.top, 34).accessibilityAddTraits(.isHeader)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 24).padding(.bottom, 6)
            NIGroup(inset: 37) {
                row("pencil", "Name", own.name) { naming = true }
                row("audio-lines", "Voice", AgentVoice.current?.name) { AppRouter.shared.open(.agents(.voice)) }
                row("palette", "Color and hat", own.look.words) { AppRouter.shared.open(.agents(.look)) }
            }
            NIGroup(inset: 37) { row("cpu", "AI model", models.selectedModel.displayName) { choosing = true } }
        }
        .task { await own.refresh() }
        .sheet(isPresented: $choosing) { ModelSheet() }
        .sheet(isPresented: $naming) {
            RenameSheet(question: "What should it be called?", detail: "It answers to this name when you talk.", name: own.name) { try await own.rename($0) }
        }
        #if DEBUG
        .task {
            switch PreviewServer.value("-previewPage") {
            case "PhModel": choosing = true
            case "PhName": naming = true
            default: break
            }
        }
        #endif
    }

    private func row(_ icon: String, _ title: String, _ value: String?, _ open: @escaping () -> Void) -> some View {
        Button(action: open) { NIGroupRow(icon: icon, title: title, value: value) }.buttonStyle(.niPress)
    }
}

/// A new name for an agent.
struct RenameSheet: View {
    let question: String
    let detail: String
    @State var name: String
    let save: (String) async throws -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false
    @State private var problem: String?

    var body: some View {
        NISheet {
            Text(question).font(.ni(20, .semibold)).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            Text(detail).ni(.smallMedium).foregroundStyle(NI.quiet)
            TextField("", text: $name)
                .font(.ni(17)).padding(.horizontal, 16).frame(minHeight: 52)
                .overlay { RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(NI.controlBorder, lineWidth: 1) }
                .submitLabel(.done).onSubmit(keep)
                .accessibilityLabel("Name")
                .padding(.top, 6)
            if let problem { Text(problem).ni(.small).foregroundStyle(NI.Ink.red).padding(.top, 8) }
            Button("Save", action: keep).buttonStyle(.niPrimary).disabled(saving).padding(.top, 16)
        }
    }

    private func keep() {
        guard !saving else { return }
        guard let name = AgentsRules.cleanName(name) else {
            problem = "Use up to 30 letters. Spaces, hyphens and apostrophes are fine."
            return
        }
        saving = true
        Task {
            do { try await save(name); dismiss() } catch { problem = AppAPI.words(error) }
            saving = false
        }
    }
}

/// The phone's own voices. The server has no voice for the agent, so this is this phone's choice.
struct AgentVoicePage: View {
    @State private var chosen = AgentVoice.current?.identifier
    @State private var speaker = AVSpeechSynthesizer()
    @State private var heard: String?
    private let voices = AgentVoice.all

    var body: some View {
        NIPage("Voice") {
            iOSAgentOrb(status: heard == nil ? .resting : .speaking, size: 96)
                .frame(maxWidth: .infinity).padding(.top, 26).padding(.bottom, 10)
            Text("Press one to hear it say good morning.")
                .ni(.body).foregroundStyle(NI.quiet).multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 46).padding(.top, 14)
            ForEach(voices, id: \.identifier) { voice in
                HStack(spacing: 0) {
                    Button {
                        chosen = voice.identifier
                        AgentVoice.chosenID = voice.identifier
                        play(voice)
                    } label: {
                        NIRow(title: voice.name, detail: Text(line(voice)), line: false) {
                            EmptyView()
                        } trail: {
                            if voice.identifier == chosen { NIIcon("check", size: 20).foregroundStyle(NI.foreground) }
                        }
                    }
                    .buttonStyle(.niPress)
                    .accessibilityAddTraits(voice.identifier == chosen ? .isSelected : [])
                    Button { play(voice) } label: {
                        NIIcon("play", size: 19).foregroundStyle(NI.quiet).frame(width: 44, height: 44)
                    }
                    .buttonStyle(.niPress)
                    .accessibilityLabel("Hear \(voice.name)")
                }
                .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
            }
            if voices.isEmpty { NIEmpty(title: "No voices on this phone.") }
            Text("This is for this phone. More voices: iPhone Settings, Accessibility, Read & Speak, Voices.")
                .ni(.small).foregroundStyle(NI.quiet).padding(.top, 14)
        }
        .onDisappear { speaker.stopSpeaking(at: .immediate) }
        .task(id: heard) {
            guard heard != nil else { return }
            try? await Task.sleep(for: .milliseconds(300))
            while speaker.isSpeaking, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(150)) }
            if !Task.isCancelled { heard = nil }
        }
    }

    private func line(_ voice: AVSpeechSynthesisVoice) -> String {
        let place = Locale.current.localizedString(forIdentifier: voice.language) ?? voice.language
        if voice.identifier == chosen { return "The one you have" }
        return switch voice.quality {
        case .premium: "\(place), best sound"
        case .enhanced: "\(place), better sound"
        default: place
        }
    }

    private func play(_ voice: AVSpeechSynthesisVoice) {
        guard !AgentCall.shared.isOn, TeamCallCenter.shared.session == nil else { return Toasts.shared.show("End the call to hear a voice.") }
        guard !iOSRecordingService.shared.hasActiveSession else { return Toasts.shared.show("Stop the recording to hear a voice.") }
        speaker.stopSpeaking(at: .immediate)
        // Its own audio, so a recording's is left alone.
        speaker.usesApplicationAudioSession = false
        let words = AVSpeechUtterance(string: "Good morning. Here is what I have for you today.")
        words.voice = voice
        speaker.speak(words)
        heard = voice.identifier + UUID().uuidString
    }
}

struct AgentLookPage: View {
    @ObservedObject private var own = OwnAgent.shared

    var body: some View {
        NIPage("Color and hat") {
            iOSAgentOrb(status: .resting, size: 132, wearing: ["color": own.look.color, "hat": own.look.hat, "wear": own.look.wear])
                .accessibilityHidden(false).accessibilityElement().accessibilityLabel(own.look.words)
                .frame(maxWidth: .infinity).padding(.top, 44).padding(.bottom, 40)
            NIListHead("Color")
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: 8), spacing: 8) {
                ForEach(AgentLook.colors, id: \.id) { color in
                    let on = own.look.color == color.id
                    Button { wear { $0.color = color.id } } label: {
                        dot(color.id, color.hex)
                            .overlay { Circle().strokeBorder(.black.opacity(0.12), lineWidth: 1) }
                            .frame(width: 30, height: 30)
                            .overlay { if on { Circle().inset(by: -4).stroke(NI.foreground, lineWidth: 2) } }
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.niPress)
                    .accessibilityLabel(color.name)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(.top, 8).padding(.bottom, 4)
            NIListHead("Hat")
            NISegments(options: [("none", "None"), ("beret", "Beret"), ("beanie", "Beanie")], selection: Binding(get: { own.look.hat }, set: { hat in wear { $0.hat = hat } }))
            Text("It looks like this everywhere: here, on your computer and in team chat.")
                .ni(.small).foregroundStyle(NI.quiet).padding(.top, 14)
        }
        .task { await own.refresh() }
    }

    @ViewBuilder private func dot(_ id: String, _ hex: UInt32) -> some View {
        if id == "all" {
            Circle().fill(AngularGradient(colors: [0x3073FF, 0x9259FB, 0xEE8BDB, 0xEFDB8E, 0x1ED3C6, 0x3073FF].map { AgentLook.paint($0) },
                                          center: .center, angle: .degrees(110)))
        } else { Circle().fill(AgentLook.paint(hex)) }
    }

    private func wear(_ change: (inout AgentLook) -> Void) {
        var look = own.look
        change(&look)
        guard look != own.look else { return }
        Task { do { try await own.wear(look) } catch { Toasts.shared.show(AppAPI.words(error)) } }
    }
}
