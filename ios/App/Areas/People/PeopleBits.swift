import MessageUI
import SwiftUI

// What Leads, Contacts, Deals and Drive share.

/// A page's first read: a quiet spinner, or what went wrong with a way to try again.
struct CRMFirstRead: View {
    let problem: String?
    let retry: () async -> Void

    var body: some View {
        if let problem { NILoadFailed(message: problem) { Task { await retry() } } }
        else { ProgressView().frame(maxWidth: .infinity).padding(.top, 60) }
    }
}

/// What the agent wrote or the person noted, in a quiet box.
struct CRMFactBox: View {
    let text: String

    var body: some View {
        Text(text).ni(.body).foregroundStyle(NI.foreground).textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16).padding(.vertical, 14)
            .background(NI.muted, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

/// The big name on a page of its own.
struct CRMPageName: View {
    let text: String
    var body: some View {
        Text(text).ni(.title).foregroundStyle(NI.foreground).fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
    }
}

struct CRMQuietLine: View {
    let text: String
    var body: some View { Text(text).ni(.sub).foregroundStyle(NI.quiet).fixedSize(horizontal: false, vertical: true) }
}

/// A row that opens a page.
struct CRMOpenRow<Lead: View>: View {
    let title: String
    var detail: Text?
    var trail: String?
    var line = true
    let route: AppRoute?
    @ViewBuilder var lead: Lead

    var body: some View {
        Button { if let route { AppRouter.shared.open(route) } } label: {
            NIRow(title: title, detail: detail, line: line, lead: { lead }) { if let trail { Text(trail) } else if route != nil { NIChevron() } }
        }
        .buttonStyle(.niPress)
        .disabled(route == nil)
    }
}

/// The phone's own ways to reach someone. The agent never calls: the number goes to the phone.
@MainActor
enum CRMReach {
    static func call(_ number: String?) {
        guard let digits = PeopleWords.dial(number), let url = URL(string: "tel:\(digits)") else { return Toasts.shared.show("There’s no number to call.") }
        UIApplication.shared.open(url) { if !$0 { Toasts.shared.show("This device can’t make calls.") } }
    }

    static func canText(_ number: String?) -> Bool {
        guard PeopleWords.dial(number) != nil else { Toasts.shared.show("There’s no number to text."); return false }
        guard MFMessageComposeViewController.canSendText() else { Toasts.shared.show("This device can’t send texts."); return false }
        return true
    }
}

struct CRMTextMessage: Identifiable {
    let id = UUID()
    let number: String
    var words = ""
}

/// The phone's own message sheet, with the words filled in. The person presses send there.
struct CRMMessageSheet: UIViewControllerRepresentable {
    let message: CRMTextMessage
    var sent: () -> Void = {}
    @Environment(\.dismiss) private var dismiss

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIViewController(context: Context) -> MFMessageComposeViewController {
        let sheet = MFMessageComposeViewController()
        sheet.recipients = [message.number]
        sheet.body = message.words
        sheet.messageComposeDelegate = context.coordinator
        return sheet
    }

    func updateUIViewController(_ sheet: MFMessageComposeViewController, context: Context) {}

    final class Coordinator: NSObject, @preconcurrency MFMessageComposeViewControllerDelegate {
        let parent: CRMMessageSheet
        init(_ parent: CRMMessageSheet) { self.parent = parent }

        @MainActor
        func messageComposeViewController(_ controller: MFMessageComposeViewController, didFinishWith result: MessageComposeResult) {
            if result == .sent { parent.sent() }
            parent.dismiss()
        }
    }
}

struct CRMShared: Identifiable {
    let id = UUID()
    let items: [Any]
}

/// The phone's own share sheet.
struct CRMShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController { UIActivityViewController(activityItems: items, applicationActivities: nil) }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

/// "Who is it?": one line, said or typed, and Add.
struct CRMSayItSheet: View {
    let question: String
    let example: String
    /// What went wrong, or nil when it was added.
    let add: @MainActor (String) async -> String?

    @State private var text = ""
    @State private var problem: String?
    @State private var adding = false
    @StateObject private var dictation = ChatDictationService()
    @ObservedObject private var recording = iOSRecordingService.shared
    @FocusState private var typing: Bool
    @Environment(\.dismiss) private var dismiss

    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NISheet {
            HStack(spacing: 14) {
                iOSAgentOrb(status: dictation.isListening ? .working : .resting, size: 40)
                Text(question).font(.ni(20, .semibold)).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
            }
            Button { text = example; typing = true } label: {
                Text("“\(example)”").ni(.bodyStrong).multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 15).padding(.vertical, 12)
                    .niRaised(RoundedRectangle(cornerRadius: 22, style: .continuous))
            }
            .buttonStyle(.niPress)
            .accessibilityHint("An example. Puts it in the box.")
            .padding(.top, 10)
            box.padding(.top, 14)
            if let problem = problem ?? dictation.errorMessage {
                Text(problem).ni(.small).foregroundStyle(NI.quiet).padding(.top, 10).padding(.horizontal, 4)
            }
        }
        .onAppear { dictation.onFinalText = { heard in text = text.isEmpty ? heard : text + " " + heard } }
        .onDisappear { dictation.stop() }
    }

    private var box: some View {
        HStack(alignment: .bottom, spacing: 0) {
            TextField("", text: $text, prompt: Text(prompt).foregroundStyle(NI.quiet), axis: .vertical)
                .font(.ni(16)).lineLimit(1...4).focused($typing)
                .padding(.vertical, 16).padding(.leading, 20)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityLabel(question)
            Button { dictation.isListening ? dictation.stop() : dictation.start() } label: {
                NIIcon("mic", size: 21).foregroundStyle(dictation.isListening ? NI.recordRed : NI.foreground).frame(width: 44, height: 42)
            }
            .buttonStyle(.niPress)
            .disabled(recording.hasActiveSession)
            .opacity(recording.hasActiveSession ? 0.35 : 1)
            .accessibilityLabel(dictation.isListening ? "Stop dictating" : "Dictate")
            .padding(.bottom, 6)
            Button("Add") {
                guard !words.isEmpty else { typing = true; return }
                dictation.stop()
                adding = true
                Task {
                    problem = await add(words)
                    adding = false
                    if problem == nil { dismiss() }
                }
            }
            .font(.ni(15, .semibold)).foregroundStyle(NI.onPrimary)
            .padding(.horizontal, 17).frame(height: 42)
            .background(NI.primary, in: Capsule())
            .buttonStyle(.niPress)
            .disabled(adding).opacity(adding ? 0.4 : 1)
            .padding(.bottom, 6)
        }
        .padding(.trailing, 6)
        .frame(minHeight: 54)
        .niRaised(RoundedRectangle(cornerRadius: 27, style: .continuous))
    }

    private var prompt: String {
        guard dictation.isListening else { return "Say it or type it" }
        return dictation.interimText.isEmpty ? "Listening" : dictation.interimText
    }
}

/// The end of a list that goes on: it reads the next part when it comes into view, or offers to try again.
struct CRMMore: View {
    /// Whether it worked.
    let next: () async -> Bool
    @State private var failed = false

    var body: some View {
        Group {
            if failed { Button("Try again") { failed = false }.buttonStyle(.niSmall()) }
            else { ProgressView().task { failed = !(await next()) && !Task.isCancelled } }
        }
        .frame(maxWidth: .infinity, minHeight: 60)
    }
}

/// Words changed by hand, over the page they are from.
struct CRMWordsEditor: View {
    var title = "Edit"
    /// What went wrong, or nil when it was kept.
    let keep: @MainActor (String) async -> String?
    @State private var words: String
    @State private var problem: String?
    @State private var asking = false
    @State private var keeping = false
    @FocusState private var typing: Bool
    @Environment(\.dismiss) private var dismiss
    private let original: String

    init(title: String = "Edit", words: String, keep: @escaping @MainActor (String) async -> String?) {
        self.title = title
        self.keep = keep
        original = words
        _words = State(initialValue: words)
    }

    var body: some View {
        VStack(spacing: 0) {
            NITopBar(leading: .close, leave: { if words != original { asking = true } else { dismiss() } }) { NIBarTitle(title) } trailing: {
                NIRoundButton(icon: "check", label: "Keep the changes", fill: NI.primary, ink: NI.onPrimary) {
                    guard !keeping else { return }
                    guard words != original else { return dismiss() }
                    keeping = true
                    Task {
                        problem = await keep(words)
                        keeping = false
                        if problem == nil { dismiss() }
                    }
                }
                .opacity(keeping ? 0.4 : 1)
            }
            .padding(.top, 12)
            if let problem { Text(problem).ni(.small).foregroundStyle(NI.Ink.red).padding(.horizontal, 20).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading) }
            TextEditor(text: $words).font(.ni(17)).scrollContentBackground(.hidden).focused($typing).padding(.horizontal, 15).padding(.top, 6)
        }
        .foregroundStyle(NI.foreground)
        .presentationBackground(NI.background)
        .presentationCornerRadius(32)
        // What was typed isn't lost to a swipe.
        .interactiveDismissDisabled(words != original)
        .asksBeforeLeaving($asking) { dismiss() }
        .onAppear { typing = true }
    }
}

/// Whether the preview was opened on this screen of the design: its sheet is up from the start.
@MainActor
func crmPreviewShows(_ id: String) -> Bool {
    #if DEBUG
    return PreviewServer.on && PreviewServer.value("-previewPage") == id
    #else
    return false
    #endif
}
