import PhotosUI
import SwiftUI

/// What the recorder shows, from the recorder itself or, in a preview, from made-up words.
struct RecordingNow {
    struct Line: Identifiable, Equatable {
        let id: Int
        let who: String?
        let at: String
        let text: String
    }

    var clock: String
    var lines: [Line]
    /// Still being heard, so it may change.
    var hearing: String?
    var on: Bool
    var paused: Bool
    var level: Float

    @MainActor init(_ recorder: iOSRecordingService) {
        let said = recorder.segments.sorted { $0.segmentIndex < $1.segmentIndex }.filter { !$0.text.isEmpty }
        // A phone hears the whole room as one voice, and one name on every line says nothing.
        let names = Set(said.map(\.source.displayLabel)).count > 1
        var lines = said.map { Line(id: $0.segmentIndex, who: names ? ($0.source == .microphone ? "You" : $0.source.displayLabel) : nil, at: CapturesRules.clock($0.recordingOffsetSeconds), text: $0.text) }
        hearing = recorder.isTranscribingChunk ? lines.popLast()?.text : nil
        self.lines = lines
        clock = recorder.formattedDuration
        on = recorder.hasActiveSession
        paused = recorder.isPaused
        level = recorder.inputLevel
    }

    init(clock: String, lines: [Line], hearing: String?) {
        self.clock = clock
        self.lines = lines
        self.hearing = hearing
        on = true
        paused = false
        level = 0.6
    }
}

/// The red dot and how long.
struct RecordingClock: View {
    let now: RecordingNow

    var body: some View {
        HStack(spacing: 8) {
            Circle().fill(now.on && !now.paused ? NI.recordRed : NI.quiet).frame(width: 10, height: 10)
            Text(now.clock).font(.ni(17, .semibold)).monospacedDigit()
        }
        .foregroundStyle(NI.foreground)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(now.paused ? "Paused at \(now.clock)" : "Recording, \(now.clock)")
    }
}

/// Something added to the recording, and when.
struct AddedTile: View {
    let item: RecordingWork.Added

    var body: some View {
        HStack(spacing: 12) {
            NIIcon(item.isPhoto ? "image" : "file", size: 20).foregroundStyle(NI.Ink.purple)
            VStack(alignment: .leading, spacing: 0) {
                Text(item.isPhoto ? "Photo" : item.name).font(.ni(15, .semibold)).lineLimit(1)
                Text("At \(CapturesRules.clock(item.at))").ni(.small).foregroundStyle(NI.quiet)
            }
            Spacer(minLength: 0)
        }
        .foregroundStyle(NI.foreground)
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(NI.muted, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
        .padding(.top, 8)
        .accessibilityElement(children: .combine)
    }
}

/// The person's own notes, in the blue of their own words.
struct OwnNotes: View {
    let text: String

    var body: some View {
        Group {
            if let lines = CapturesRules.notes(text) {
                VStack(alignment: .leading, spacing: 6) { ForEach(Array(lines.enumerated()), id: \.offset) { _, line in row(line) } }
            } else { ReplyWords(text: text) }
        }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16).padding(.vertical, 12)
            .background(NI.ownWords, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

private extension OwnNotes {
    @ViewBuilder func row(_ line: CapturesRules.NoteLine) -> some View {
        let words = (try? AttributedString(markdown: line.text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(line.text)
        switch line.kind {
        case .heading: Text(words).font(.ni(16, .semibold)).accessibilityAddTraits(.isHeader)
        case .words: Text(words).ni(.body)
        case .item(let mark): HStack(alignment: .firstTextBaseline, spacing: 8) { Text(mark).ni(.body).frame(minWidth: 12, alignment: .trailing); Text(words).ni(.body) }
        }
    }
}

/// A line under the name that says something is wrong, or worth knowing.
struct RecordingNotice: View {
    let icon: String
    let words: String
    let ink: Color

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            NIIcon(icon, size: 18).foregroundStyle(ink).padding(.top, 2)
            Text(words).ni(.sub)
        }
        .padding(.top, 12)
    }
}

/// Bars that move with the voice.
struct LevelBars: View {
    let level: Float
    let still: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 20, paused: still || reduceMotion)) { time in
            let t = time.date.timeIntervalSinceReferenceDate
            GeometryReader { room in
                let count = max(Int(room.size.width / 8), 1)
                HStack(spacing: 0) {
                    ForEach(0..<count, id: \.self) { i in
                        Capsule().frame(width: 3, height: height(i, t))
                        if i < count - 1 { Spacer(minLength: 0) }
                    }
                }
                .frame(maxHeight: .infinity)
            }
        }
        .frame(height: 34)
        .foregroundStyle(NI.quiet)
        .accessibilityHidden(true)
    }

    private func height(_ i: Int, _ t: Double) -> CGFloat {
        let own = 0.5 + 0.5 * sin(Double(i * i % 17) + (still || reduceMotion ? 0 : t * 2.4))
        let loud = still ? 0.15 : 0.35 + 0.65 * Double(min(max(level, 0), 1))
        return 6 + 28 * own * loud
    }
}

/// The ways something gets into a recording. The page holds them, so they outlive the sheet they are chosen in.
struct AddsToRecording: ViewModifier {
    enum Way { case camera, photo, file }
    @Binding var way: Way?
    @ObservedObject var work: RecordingWork
    @State private var photo: PhotosPickerItem?

    private func isOn(_ which: Way) -> Binding<Bool> { Binding { way == which } set: { if !$0, way == which { way = nil } } }

    func body(content: Content) -> some View {
        content
            .photosPicker(isPresented: isOn(.photo), selection: $photo, matching: .images)
            .onChange(of: photo) { _, picked in
                guard let picked else { return }
                photo = nil
                Task {
                    guard let data = try? await picked.loadTransferable(type: Data.self), let image = UIImage(data: data) else { return Toasts.shared.show("That photo couldn’t be opened.") }
                    await add(image)
                }
            }
            .fileImporter(isPresented: isOn(.file), allowedContentTypes: [.item]) { result in
                guard case .success(let url) = result else { return }
                Task { if await work.add(file: url) { Toasts.shared.show("The file is in the notes") } }
            }
            .fullScreenCover(isPresented: isOn(.camera)) {
                RecordingCamera { image in
                    way = nil
                    if let image { Task { await add(image) } }
                }
                .ignoresSafeArea()
            }
    }

    private func add(_ image: UIImage) async {
        guard let data = image.jpegData(compressionQuality: 0.85) else { return }
        Toasts.shared.show("It’s in the notes, at this minute")
        await work.add(photo: data)
    }
}

private struct RecordingCamera: UIViewControllerRepresentable {
    let done: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ picker: UIImagePickerController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let done: (UIImage?) -> Void
        init(done: @escaping (UIImage?) -> Void) { self.done = done }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) { done(info[.originalImage] as? UIImage) }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { done(nil) }
    }
}
