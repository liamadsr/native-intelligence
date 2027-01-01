//
//  iOSTeamChatComposer.swift
//  Native Intelligence
//
//  Team chat's composer: the words (an "@" lists the members and the
//  person's own agent to pick), files from Photos or Files (uploaded as soon
//  as they are picked, shown as chips), the typing line above, and an edit
//  of the person's own message in place.
//

import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct iOSTeamChatComposer: View {
    @ObservedObject var model: TeamChatConversationModel
    let placeholder: String
    /// Told to the agent when Talk is pressed here.
    let context: String

    @State private var photoItems: [PhotosPickerItem] = []
    @State private var showingPhotos = false
    @State private var showingFiles = false
    @State private var showingNotes = false
    @State private var adding = false
    @State private var choosingEmoji = false
    /// Files on their way up, by name: the model only counts them.
    @State private var goingUp: [String] = []
    /// Taken off while still going up: they go as soon as they land.
    @State private var unwanted: [String] = []
    /// Photos added so far: each has a name of its own, so the right one can be taken off.
    @State private var photos = 0
    @FocusState private var focused: Bool
    @StateObject private var dictation = ChatDictationService()
    @ObservedObject private var recording = iOSRecordingService.shared
    @ObservedObject private var call = AgentCall.shared

    private var hasWords: Bool { !model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    /// Words in the box: they get a line of their own, with what goes with them under it.
    private var typed: Bool { hasWords || model.editing != nil }
    private var showsSend: Bool { hasWords || model.editing != nil || (!model.attachments.isEmpty && model.uploading == 0 && goingUp.isEmpty) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            let candidates = model.mentionCandidates
            if !candidates.isEmpty { mentionPicker(candidates) }
            if let line = model.typingLine {
                Text(line.replacingOccurrences(of: "…", with: "")).ni(.caption).foregroundStyle(NI.quiet).padding(.horizontal, 6)
                    .transition(.opacity)
            }
            if let problem = dictation.errorMessage { Text(problem).ni(.caption).foregroundStyle(NI.quiet).padding(.horizontal, 6) }
            iOSTeamCallBar()
            if recording.hasActiveSession { RecordingBar() }
            // A talk with the agent goes on over the page; what is typed still goes to the channel.
            if call.isOn { AgentCallStrip() }
            box
        }
        .padding(.horizontal, 14)
        .padding(.top, 8)
        .padding(.bottom, focused || !NIDock.hasHomeIndicator ? 8 : -8)
        // Its own ground: the box never sits over the messages scrolling under it.
        .background(NI.background.ignoresSafeArea(edges: .bottom))
        .animation(.easeOut(duration: 0.15), value: model.typingLine)
        .onAppear {
            let model = model
            dictation.onFinalText = { [weak model] heard in
                guard let model else { return }
                model.draft = model.draft.isEmpty ? heard : model.draft + " " + heard
            }
            #if DEBUG
            if PreviewServer.value("-previewPage") == "PhTeamFiles" { goingUp = ["Route, Thursday.pdf"] }
            if PreviewServer.value("-previewPage") == "PhTeamAdd" { adding = true }
            #endif
        }
        .onDisappear { dictation.stop() }
        .onChange(of: model.editing?.id) { _, id in if id != nil { focused = true } }
        .onChange(of: model.attachments) { old, now in
            for landed in now where !old.contains(landed) {
                if let at = goingUp.firstIndex(of: landed.name) { goingUp.remove(at: at) }
                if let at = unwanted.firstIndex(of: landed.name) { unwanted.remove(at: at); model.removeAttachment(landed) }
            }
        }
        .onChange(of: model.uploading) { _, count in if count == 0 { goingUp = []; unwanted = [] } }
        .sheet(isPresented: $adding) {
            NISheet {
                NISheetRow(icon: "image", title: "Choose photos") { leave { showingPhotos = true } }
                NISheetRow(icon: "paperclip", title: "Attach a file") { leave { showingFiles = true } }
                NISheetRow(icon: "scroll-text", title: "Add a meeting’s notes") { leave { showingNotes = true } }
            }
        }
        .sheet(isPresented: $choosingEmoji, onDismiss: { focused = true }) {
            TeamChatEmojiSheet { model.draft += $0 }
        }
        .sheet(isPresented: $showingNotes) {
            TeamChatNotesSheet { name, data in attach(data, name: name, type: "text/markdown") }
        }
        .photosPicker(isPresented: $showingPhotos, selection: $photoItems, maxSelectionCount: TeamChatFiles.maxFiles, matching: .images)
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            photoItems = []
            for item in items { Task { await attachPhoto(item) } }
        }
        .fileImporter(isPresented: $showingFiles, allowedContentTypes: Self.fileTypes, allowsMultipleSelection: true) { result in
            guard case let .success(urls) = result else { return }
            for url in urls { attachFile(url) }
        }
    }

    /// Closes the sheet first: one can be up at a time.
    private func leave(_ then: @escaping () -> Void) {
        adding = false
        Task {
            try? await Task.sleep(for: .milliseconds(350))
            then()
        }
    }

    private var box: some View {
        VStack(alignment: .leading, spacing: 0) {
            if model.editing != nil {
                HStack(spacing: 8) {
                    NIIcon("pencil", size: 16)
                    Text("Changing your message").ni(.small)
                    Spacer()
                    Button("Cancel") { model.cancelEdit() }.font(.ni(14, .semibold)).foregroundStyle(NI.foreground)
                        .frame(minHeight: 44).contentShape(Rectangle())
                }
                .foregroundStyle(NI.quiet)
                .padding(.horizontal, 18)
                .padding(.bottom, -8)
            } else if !model.attachments.isEmpty || !goingUp.isEmpty {
                chips
            }
            // One field in both: it keeps the keyboard as the first letter lands.
            let layout = typed ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(alignment: .bottom, spacing: 0))
            layout {
                if !typed { plus.padding(.bottom, 5) }
                TextField("", text: $model.draft, prompt: Text(prompt).foregroundStyle(NI.quiet), axis: .vertical)
                    .font(.ni(16)).foregroundStyle(NI.foreground).lineLimit(1...6)
                    .focused($focused)
                    .padding(.top, typed ? 22 : 16).padding(.bottom, typed ? 14 : 16).padding(.horizontal, typed ? 14 : 2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityLabel(placeholder)
                if typed { tools } else { trailing.padding(.bottom, 6) }
            }
            .padding(.leading, 4).padding(.trailing, 6)
            .frame(minHeight: 54)
        }
        .niRaised(RoundedRectangle(cornerRadius: 27, style: .continuous))
        .overlay { if focused { RoundedRectangle(cornerRadius: 28, style: .continuous).inset(by: -1).stroke(NI.agent, lineWidth: 2) } }
    }

    private var prompt: String {
        guard dictation.isListening else { return placeholder }
        return dictation.interimText.isEmpty ? "Listening" : dictation.interimText
    }

    private var plus: some View {
        NIRoundButton(icon: "plus", label: "Add a photo, a file or notes", floating: false) { adding = true }
    }

    /// Under the words: add, an emoji, someone's name, and Send.
    private var tools: some View {
        HStack(spacing: 0) {
            // A sent message's files can't be changed.
            if model.editing == nil { plus }
            NIRoundButton(icon: "smile", label: "Add an emoji", floating: false) { choosingEmoji = true }
            NIRoundButton(icon: "at-sign", label: "Mention someone", floating: false) { model.startMention(); focused = true }
            // Still listening: the way to stop it without sending.
            if dictation.isListening { NIRoundButton(icon: "mic", label: "Stop dictating", floating: false, ink: NI.recordRed) { dictation.stop() } }
            Spacer(minLength: 0)
            send
        }
        .padding(.bottom, 6)
    }

    private var send: some View {
        Button { dictation.stop(); model.send() } label: {
            NIIcon(model.editing == nil ? "arrow-up" : "check", size: 21).foregroundStyle(NI.onPrimary)
                .frame(width: 42, height: 42).background(NI.primary, in: Circle())
                .frame(height: 44)
        }
        .buttonStyle(.niPress)
        .disabled(!model.canSend)
        .opacity(model.canSend ? 1 : 0.4)
        .accessibilityLabel(model.editing == nil ? "Send" : "Save")
        .accessibilityHint(model.uploading > 0 ? "Waits for the file" : "")
    }

    @ViewBuilder private var trailing: some View {
        if showsSend {
            send
        } else {
            HStack(spacing: 0) {
                Button { dictation.isListening ? dictation.stop() : dictation.start() } label: {
                    NIIcon("mic", size: 21).foregroundStyle(dictation.isListening ? NI.recordRed : NI.foreground).frame(width: 42, height: 42)
                }
                .buttonStyle(.niPress)
                .disabled(recording.hasActiveSession || call.isOn)
                .opacity(recording.hasActiveSession || call.isOn ? 0.35 : 1)
                .accessibilityLabel(dictation.isListening ? "Stop dictating" : "Dictate")
                if !call.isOn {
                    Button { dictation.stop(); call.start(about: context) } label: {
                        HStack(spacing: 8) { NIWave(); Text("Talk").font(.ni(15, .semibold)).fixedSize() }
                            .foregroundStyle(NI.onPrimary)
                            .padding(.leading, 14).padding(.trailing, 17)
                            .frame(height: 42).background(NI.primary, in: Capsule())
                    }
                    .buttonStyle(.niPress)
                    .accessibilityLabel("Talk with your agent")
                }
            }
        }
    }

    private var chips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(model.attachments, id: \.path) { a in
                    chip(a.name) { NIIcon(a.isImage ? "image" : "file-text", size: 16) } remove: { model.removeAttachment(a) }
                }
                ForEach(Array(goingUp.enumerated()), id: \.offset) { at, name in
                    chip(name) { ProgressView().controlSize(.small).tint(NI.foreground) } remove: {
                        goingUp.remove(at: at)
                        unwanted.append(name)
                    }
                    .accessibilityValue("Still going up")
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 10)
        }
    }

    private func chip(_ name: String, @ViewBuilder lead: () -> some View, remove: @escaping () -> Void) -> some View {
        HStack(spacing: 6) {
            lead().frame(width: 16, height: 16)
            Text(name).ni(.caption).lineLimit(1).truncationMode(.middle)
            Button(action: remove) { NIIcon("x", size: 15).frame(width: 32, height: 36).contentShape(Rectangle()) }
                .buttonStyle(.niPress)
                .accessibilityLabel("Take off \(name)")
        }
        .foregroundStyle(NI.foreground)
        .padding(.leading, 11)
        .frame(maxWidth: 230)
        .frame(height: 36)
        .background(NI.tintHover, in: Capsule())
        .fixedSize(horizontal: true, vertical: false)
    }

    private func mentionPicker(_ candidates: [TeamChatPickedMention]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(candidates.enumerated()), id: \.offset) { _, c in
                Button { model.pick(c) } label: {
                    HStack(spacing: 12) {
                        TeamChatAvatar(member: c.memberId.flatMap { model.store.members[$0] }, agent: c.memberId == nil, size: 28)
                        Text(c.label).ni(.bodyMedium).lineLimit(1)
                        if c.memberId == nil { Text("Your agent").ni(.small).foregroundStyle(NI.quiet) }
                        else if c.memberId == model.me { Text("You").ni(.small).foregroundStyle(NI.quiet) }
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(NI.foreground)
                    .padding(.horizontal, 12)
                    .frame(minHeight: 48)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.niPress)
            }
        }
        .padding(6)
        .niRaised(RoundedRectangle(cornerRadius: 26, style: .continuous))
    }

    // MARK: Files

    private static let fileTypes: [UTType] = TeamChatFiles.types.keys.compactMap { UTType(filenameExtension: $0) }

    private func attach(_ data: Data, name: String, type: String, width: Int? = nil, height: Int? = nil) {
        let before = model.uploading
        model.attach(data: data, name: name, type: type, width: width, height: height)
        if model.uploading > before { goingUp.append(String(name.prefix(200))) }
    }

    /// A photo goes as a JPEG (every screen draws it), its own size kept so it takes its room before it loads.
    private func attachPhoto(_ item: PhotosPickerItem) async {
        guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) else {
            model.errorMessage = "That photo couldn’t be read."
            return
        }
        let scaled = Self.fitting(image, longest: 2048)
        guard let jpeg = scaled.jpegData(compressionQuality: 0.85) else { return }
        let w = Int(scaled.size.width * scaled.scale), h = Int(scaled.size.height * scaled.scale)
        photos += 1
        attach(jpeg, name: photos == 1 ? "Photo.jpg" : "Photo \(photos).jpg", type: "image/jpeg", width: w, height: h)
    }

    private func attachFile(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else {
            model.errorMessage = "That file couldn’t be read."
            return
        }
        let name = url.lastPathComponent
        guard let type = TeamChatFiles.type(of: name) else {
            model.errorMessage = TeamChatFiles.refusal(name: name, size: data.count)
            return
        }
        var w: Int?, h: Int?
        if TeamChatFiles.isInlineImage(path: name), let image = UIImage(data: data) {
            w = Int(image.size.width * image.scale)
            h = Int(image.size.height * image.scale)
        }
        attach(data, name: name, type: type, width: w, height: h)
    }

    private static func fitting(_ image: UIImage, longest: CGFloat) -> UIImage {
        let size = image.size
        let scale = min(1, longest / max(size.width, size.height))
        guard scale < 1 else { return image }
        let target = CGSize(width: size.width * scale, height: size.height * scale)
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: target)) }
    }
}
