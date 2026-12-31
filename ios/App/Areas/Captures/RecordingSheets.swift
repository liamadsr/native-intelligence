import SwiftUI

/// The recorder's three dots.
struct RecordingMoreSheet: View {
    enum Next { case words, attach, place, throwAway }
    let then: (Next) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NISheet {
            row("scroll-text", "See every word so far", .words)
            row("paperclip", "Add a photo or a file", .attach)
            row("folder", "Choose where it goes", .place)
            row("trash-2", "Throw it away", .throwAway)
        }
    }

    private func row(_ icon: String, _ title: String, _ next: Next) -> some View {
        NISheetRow(icon: icon, title: title) { dismiss(); then(next) }
    }
}

struct RecordingAttachSheet: View {
    let choose: (AddsToRecording.Way) -> Void
    @Environment(\.dismiss) private var dismiss

    private var hasCamera: Bool {
        #if DEBUG
        if PreviewServer.on { return true }
        #endif
        return UIImagePickerController.isSourceTypeAvailable(.camera)
    }

    var body: some View {
        NISheet {
            if hasCamera { NISheetRow(icon: "camera", title: "Take a photo") { dismiss(); choose(.camera) } }
            NISheetRow(icon: "image", title: "Choose a photo") { dismiss(); choose(.photo) }
            NISheetRow(icon: "paperclip", title: "Attach a file") { dismiss(); choose(.file) }
        }
    }
}

/// Where the recording is kept once it is finished.
struct RecordingPlaceSheet: View {
    @ObservedObject var work: RecordingWork
    @ObservedObject private var projects = ProjectStore.shared
    @ObservedObject private var needs = NeedsYou.shared

    var body: some View {
        NISheet {
            ChoiceTitle("Where does this go?")
            ChoiceRow(title: "\(needs.agentCalled) files it", detail: "By who’s in it and what it’s about", on: work.goes == .agent) { work.goes = .agent }
            ForEach(projects.open) { project in
                if let id = UUID(uuidString: project.id) { ChoiceRow(title: project.name, detail: "Project", on: work.goes == .project(id)) { work.goes = .project(id) } }
            }
            ChoiceRow(title: "Nowhere yet", detail: "It stays in Captures", on: work.goes == .nowhere) { work.goes = .nowhere }
        }
        .task { await projects.refresh() }
    }
}

struct ChoiceTitle: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).font(.ni(20, .semibold)).tracking(-0.4).padding(.top, 4).padding(.bottom, 8).accessibilityAddTraits(.isHeader) }
}

/// One of several answers, with a check on the one that holds. Pressing it closes the sheet.
struct ChoiceRow: View {
    let title: String
    let detail: String
    let on: Bool
    let pick: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Button { pick(); dismiss() } label: {
            NIRow(title: title, detail: Text(detail), lead: { EmptyView() }) { if on { NIIcon("check", size: 20).foregroundStyle(NI.foreground) } }
        }
        .buttonStyle(.niPress)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// One from before was never saved. It is finished or thrown away, and then the new one starts.
struct RecordingLeftSheet: View {
    @ObservedObject var work: RecordingWork
    @ObservedObject private var recorder = iOSRecordingService.shared
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NISheet {
            ChoiceTitle("Your last recording isn’t saved yet")
            Text("\(about). Finish it or throw it away, and the new one starts.").ni(.body).foregroundStyle(NI.quiet).padding(.bottom, 14)
            HStack(spacing: 8) {
                Button("Throw it away") { Task { await work.throwAway(); dismiss(); work.start() } }.buttonStyle(.niCard(.second))
                Button("Finish it") { Task { await work.finishLeftover(); dismiss() } }.buttonStyle(.niCard(.primary))
            }
            .disabled(work.saving)
        }
    }

    /// "Flower market, 6 minutes, Saturday".
    private var about: String {
        let seconds = Int(recorder.elapsedSeconds), minutes = seconds / 60
        let length = minutes > 0 ? "\(minutes) \(minutes == 1 ? "minute" : "minutes")" : "\(seconds) \(seconds == 1 ? "second" : "seconds")"
        #if DEBUG
        if PreviewServer.on { return "Flower market, 6 minutes, Saturday" }
        #endif
        return [recorder.liveNoteTitle.isEmpty ? "A recording" : recorder.liveNoteTitle, length, recorder.recordingStartedAt.map { CapturesRules.head($0) }].compactMap { $0 }.joined(separator: ", ")
    }
}
