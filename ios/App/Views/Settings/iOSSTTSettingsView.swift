import Speech
import SwiftUI

/// Writing down speech. It happens on the phone, with Apple's speech models: this page says whether
/// the model is there, and picks the language whose model gets installed.
struct iOSSTTSettingsView: View {
    @StateObject private var speechModel = SpeechModelManager.shared
    @ObservedObject private var own = OwnAgent.shared
    @AppStorage("selectedLanguage") private var selectedLanguage: String = "en"
    @State private var choosing = false

    private var state: SpeechModelManager.State {
        #if DEBUG
        switch PreviewServer.value("-previewPage") {
        case "PhSpeech", "PhSpeechLang": return .ready
        case "PhSpeechGet":
            let part = Progress(totalUnitCount: 100)
            part.completedUnitCount = 42
            return .downloading(part)
        case "PhSpeechNo": return .unsupportedDevice
        default: break
        }
        #endif
        return speechModel.state
    }

    private var language: String {
        #if DEBUG
        if PreviewServer.value("-previewPage") == "PhSpeechGet" { return SpokenLanguage.name("es") }
        #endif
        return SpokenLanguage.name(selectedLanguage)
    }

    private var canChoose: Bool { if case .unsupportedDevice = state { false } else { true } }

    var body: some View {
        NIPage("Writing down speech") {
            VStack(spacing: 5) {
                mark.frame(height: 32).padding(.bottom, 9)
                Text(title).ni(.title).foregroundStyle(NI.foreground).accessibilityAddTraits(.isHeader)
                if let detail { Text(detail).ni(.sub).foregroundStyle(NI.quiet).frame(maxWidth: 260) }
                switch state {
                case .downloading(let progress):
                    let done = min(1, max(0, progress.fractionCompleted))
                    Capsule().fill(NI.tintActive).frame(width: 220, height: 6)
                        .overlay(alignment: .leading) { Capsule().fill(NI.foreground).frame(width: 220 * done) }
                        .padding(.top, 13).accessibilityHidden(true)
                    Text("\(Int((done * 100).rounded()))% done").ni(.small).foregroundStyle(NI.quiet).padding(.top, 6)
                case .failed:
                    Button("Try again") { Task { await speechModel.prewarm() } }.buttonStyle(.niSmall(.second)).padding(.top, 13)
                default: EmptyView()
                }
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 16).padding(.top, 44).padding(.bottom, 34)

            if canChoose {
                Button { choosing = true } label: { NIRow(title: "Language you speak", trail: { Text(language) }) }.buttonStyle(.niPress)
                if case .downloading = state {} else {
                    Text("Pick the one you use in most meetings. A new language downloads once.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 12)
                }
            }
        }
        .task {
            #if DEBUG
            if PreviewServer.on { return choosing = PreviewServer.value("-previewPage") == "PhSpeechLang" }
            #endif
            await speechModel.prewarm()
        }
        .onChange(of: selectedLanguage) { _, language in
            // SpeechModelManager listens for this, and fetches the model.
            NotificationCenter.default.post(name: NSNotification.Name("SelectedLanguageChanged"), object: nil, userInfo: ["language": language])
        }
        .sheet(isPresented: $choosing) { SpokenLanguageSheet(chosen: $selectedLanguage, region: speechModel.locale) }
    }

    @ViewBuilder private var mark: some View {
        switch state {
        case .ready, .checking: PhoneMark().foregroundStyle(NI.foreground)
        case .downloading: NIIcon("download", size: 30).foregroundStyle(NI.foreground)
        case .unsupportedDevice, .unsupportedLanguage, .failed: NIIcon("triangle-alert", size: 30).foregroundStyle(NI.Ink.amber)
        }
    }

    private var title: String {
        switch state {
        case .ready: "Ready on this iPhone"
        case .checking: "Getting ready"
        case .downloading: "Getting \(language)"
        case .unsupportedDevice: "This iPhone can’t write down speech"
        case .unsupportedLanguage: "\(language) isn’t on iPhone yet"
        case .failed: "It isn’t ready"
        }
    }

    private var detail: String? {
        switch state {
        case .ready: "What people say is written down here, on the phone. The sound never leaves it."
        case .checking: nil
        case .downloading: "You can go on using the app. Recording waits until it’s here."
        case .unsupportedDevice: "Recording needs an iPhone 12 or later. You can still talk to \(own.name), type, and read every note."
        case .unsupportedLanguage: "Pick another language to record. You can still talk to \(own.name), type, and read every note."
        case .failed(let message): message
        }
    }
}

/// A phone's outline: the icon set has none.
private struct PhoneMark: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 4, style: .continuous).strokeBorder(lineWidth: 2.2).frame(width: 19, height: 27)
            .overlay(alignment: .bottom) { Circle().frame(width: 2.8, height: 2.8).padding(.bottom, 5) }
            .accessibilityHidden(true)
    }
}

enum SpokenLanguage {
    /// A language in its own words: "Español". "auto" is the phone's own.
    static func name(_ code: String) -> String {
        let code = code == "auto" ? Locale.current.language.languageCode?.identifier ?? "en" : code
        let locale = Locale(identifier: code)
        return (locale.localizedString(forLanguageCode: code) ?? code).capitalized(with: locale)
    }
}

private struct SpokenLanguageSheet: View {
    @Binding var chosen: String
    /// The region the phone's model is for, once it is there.
    let region: Locale?
    @Environment(\.dismiss) private var dismiss
    /// One entry per language Apple has a model for; `SpeechModelManager` picks the region.
    @State private var codes: [String] = []
    @State private var loaded = false

    /// The phone's own languages that have no model.
    private var missing: [String] {
        var seen = Set(codes)
        return Locale.preferredLanguages.compactMap { Locale(identifier: $0).language.languageCode?.identifier }.filter { seen.insert($0).inserted }
    }

    var body: some View {
        NISheet {
            Text("Which language?").font(.ni(20, .semibold)).padding(.top, 4).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            if codes.isEmpty {
                if loaded { Text("This iPhone has no languages for this.").ni(.body).foregroundStyle(NI.quiet).padding(.vertical, 9) }
                else { ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.vertical, 20) }
            } else {
                row("The phone’s own language", SpokenLanguage.name("auto"), "auto")
                ForEach(codes, id: \.self) { row(SpokenLanguage.name($0), place($0), $0) }
                ForEach(missing, id: \.self) { NIRow(title: SpokenLanguage.name($0), detail: Text("Not on iPhone yet")).opacity(0.5) }
            }
        }
        .task { await load() }
    }

    private func place(_ code: String) -> String? {
        guard code == chosen, let region, region.language.languageCode?.identifier == code, let id = region.region?.identifier else { return nil }
        return Locale.current.localizedString(forRegionCode: id)
    }

    private func row(_ name: String, _ detail: String?, _ code: String) -> some View {
        Button { chosen = code; dismiss() } label: {
            NIRow(title: name, detail: detail.map(Text.init), minHeight: 54, trail: { if chosen == code { NIIcon("check", size: 20).foregroundStyle(NI.foreground) } })
        }
        .buttonStyle(.niPress)
        .accessibilityAddTraits(chosen == code ? .isSelected : [])
    }

    private func load() async {
        var found = Set(await SpeechTranscriber.supportedLocales.compactMap { $0.language.languageCode?.identifier })
        #if DEBUG
        // The Simulator has no speech models.
        if PreviewServer.on, found.isEmpty { found = ["en", "es", "fr", "de", "ja"] }
        #endif
        codes = found.sorted { a, b in a == chosen || (b != chosen && SpokenLanguage.name(a).localizedCompare(SpokenLanguage.name(b)) == .orderedAscending) }
        loaded = true
        // A language this phone lost would silently block recording.
        if chosen != "auto", !found.isEmpty, !found.contains(chosen) { chosen = "auto" }
    }
}
