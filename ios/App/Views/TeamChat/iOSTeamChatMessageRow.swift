//
//  iOSTeamChatMessageRow.swift
//  Native Intelligence
//
//  One team chat message: who and when (a run of one person's messages
//  draws the name once), the words with their @-mentions, edited and deleted
//  marks, images and files, the link's preview card, reactions as chips, and
//  the thread's summary bar. Press and hold opens one sheet: react, reply
//  in a thread, copy, make it a to-do, change or delete (the person's own;
//  their agent's reply can only be deleted).
//

import SwiftUI

struct iOSTeamChatMessageRow: View {
    let shown: TeamChatShownMessage
    let continues: Bool
    @ObservedObject var model: TeamChatConversationModel
    var closed = false
    var highlighted = false
    /// The thread's summary under this message (the channel's own messages).
    var summary: TeamChatThreadSummary?
    /// Open the thread (nil inside a thread).
    var openThread: ((TeamChatMessage) -> Void)?
    var showsThreadActions = true

    @State private var held: TeamChatHoldSheet.Step?
    @State private var confirmingDelete = false

    private var m: TeamChatMessage { shown.message }
    private var store: TeamChatStore { model.store }
    private var isMine: Bool { m.authorKind == "member" && m.authorMemberId == model.me }
    private var isMyAgent: Bool { m.isAgent && m.agentForMemberId == model.me }
    /// Whose initials or picture the row draws: the member, or a meeting guest by the name they typed (no picture).
    private var avatarMember: TeamChatMember? {
        if m.isGuest { return TeamChatMember(id: m.guestId ?? m.id, userId: nil, displayName: TeamChatNames.guestName(of: m), avatarUrl: nil) }
        return m.authorMemberId.flatMap { store.members[$0] }
    }

    private var canReact: Bool { model.canPost && !closed }
    private var canHold: Bool { !m.isDeleted && !shown.isSending && !shown.failed }
    private var author: String {
        if isMine { return "You" }
        if isMyAgent { return m.agentName ?? store.agentName }
        return TeamChatNames.author(of: m, members: store.members, me: model.me)
    }

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            if continues { Color.clear.frame(width: 36, height: 1) }
            else { TeamChatAvatar(member: avatarMember, agent: m.isAgent, size: 36) }
            VStack(alignment: .leading, spacing: 0) {
                if !continues { header }
                content
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, continues ? 0 : 9)
        .padding(.bottom, 9)
        .padding(.horizontal, 12)
        .background { if highlighted { RoundedRectangle(cornerRadius: 18, style: .continuous).fill(NI.ownWords) } }
        .padding(.horizontal, 8)
        .contentShape(Rectangle())
        .onLongPressGesture(minimumDuration: 0.35) {
            guard canHold else { return }
            UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            held = .what
        }
        .accessibilityAction(named: "What you can do with it") { if canHold { held = .what } }
        .sheet(item: $held) { step in
            TeamChatHoldSheet(step: step, author: author, message: m, member: avatarMember, reacts: canReact, actions: actions) { emoji in
                model.toggleReaction(messageId: m.id, emoji: emoji)
            }
        }
        .alert("Delete this message?", isPresented: $confirmingDelete) {
            Button("Keep it", role: .cancel) {}
            Button("Delete", role: .destructive) { model.delete(m) }
        } message: {
            Text("It goes away for everyone in the \(model.channel?.kind == .dm ? "conversation" : "channel").")
        }
        #if DEBUG
        .task { showPreview() }
        #endif
    }

    #if DEBUG
    private func showPreview() {
        guard PreviewServer.on, !continues else { return }
        switch PreviewServer.value("-previewPage") {
        case "PhMsgHold" where m.id == TeamChatFixture.held: held = .what
        case "PhReact" where m.id == TeamChatFixture.held: held = .emoji
        case "PhMsgDelete" where m.id == TeamChatFixture.held: confirmingDelete = true
        case "PhMsgMine" where isMine: held = .what
        default: break
        }
    }
    #endif

    /// What the person may do with it.
    private var actions: [TeamChatHoldSheet.Action] {
        var all: [TeamChatHoldSheet.Action] = []
        // A guest reads top-level messages only: no thread under theirs (as on the web).
        if showsThreadActions, !closed, !m.isGuest, let openThread {
            all.append(.init(icon: "messages-square", title: "Reply in a thread") { openThread(m) })
        }
        if !m.body.isEmpty, !m.isCall {
            all.append(.init(icon: "copy", title: "Copy") {
                UIPasteboard.general.string = m.body
                Toasts.shared.show("Copied.")
            })
        }
        if isMine, !closed, !m.body.isEmpty, !m.isCall { all.append(.init(icon: "pencil", title: "Change it") { model.beginEdit(m) }) }
        if !isMine, !m.body.isEmpty, !m.isCall { all.append(.init(icon: "list-checks", title: "Make it a to-do") { TeamChatTodo.make(from: m, me: model.me) }) }
        // Anyone in the conversation can take a guest's message out of it.
        if !closed, (isMine && !m.isCall) || isMyAgent || m.isGuest { all.append(.init(icon: "trash-2", title: "Delete it") { confirmingDelete = true }) }
        return all
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 7) {
            Text(author).font(.ni(15, .semibold)).lineLimit(1)
            if m.isGuest {
                // Someone without an account, let into the meeting's call from its link.
                Text("Guest").font(.ni(12)).padding(.horizontal, 7).padding(.vertical, 1).background(NI.tintActive, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            Text(TeamChatFormat.messageTime(m.createdAt)).ni(.caption).foregroundStyle(NI.quiet)
        }
        .foregroundStyle(NI.foreground)
    }

    @ViewBuilder private var content: some View {
        if m.isCall {
            // A call's message is the call's: its card (live with Join, or how it went), reactions, its thread.
            iOSTeamCallCard(message: m, model: model).padding(.top, 6)
            under
        } else if m.isDeleted {
            Text("This message was deleted.").ni(.body).foregroundStyle(NI.quiet)
        } else {
            Group {
                if !m.body.isEmpty {
                    Text("\(bodyText)\(editedMark)").ni(.body).foregroundStyle(NI.foreground).tint(NI.selectedInk)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if !m.attachments.isEmpty { files.padding(.top, 6) }
                if let preview = m.linkPreview { linkCard(preview).padding(.top, 6) }
            }
            .opacity(shown.failed || shown.isSending ? 0.55 : 1)
            if shown.failed { failedLine }
            if shown.isSending { Text("Sending").ni(.caption).foregroundStyle(NI.quiet) }
            under
        }
    }

    @ViewBuilder private var under: some View {
        let chips = model.chips(for: m.id)
        if !chips.isEmpty { reactions(chips).padding(.top, 6) }
        if let summary, summary.replyCount > 0, let openThread {
            Button { openThread(m) } label: {
                HStack(spacing: 8) {
                    let known = summary.participantIds.filter { store.members[$0] != nil }
                    if !known.isEmpty { TeamChatFaces(ids: known, store: store, size: 24, overlap: 6).padding(.trailing, 1) }
                    Text(summary.replyCount == 1 ? "1 reply" : "\(summary.replyCount) replies").font(.ni(14, .semibold)).foregroundStyle(NI.selectedInk)
                    Text(TeamChatFormat.listTime(summary.lastReplyAt)).ni(.caption).foregroundStyle(NI.quiet)
                }
                .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.niPress)
            .padding(.bottom, -8)
            .accessibilityElement(children: .combine)
        }
    }

    // MARK: Words

    private var bodyText: Text {
        let labels = TeamChatNames.mentionLabels(of: m, members: store.members, agentName: store.agentName, me: model.me)
        var out = Text("")
        for seg in TeamChatMentions.segments(m.body, labels: labels) {
            if seg.mention { out = Text("\(out)\(Text(seg.text).fontWeight(.medium).foregroundStyle(NI.selectedInk))") }
            else { out = Text("\(out)\(Text(Self.linked(seg.text)))") }
        }
        return out
    }

    private var editedMark: Text {
        m.editedAt == nil ? Text("") : Text("  Changed").font(.ni(13)).foregroundStyle(NI.quiet)
    }

    /// Links in the words tappable.
    private static func linked(_ text: String) -> AttributedString {
        var out = AttributedString(text)
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return out }
        for match in detector.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            // Only http and https open from a message (never tel:, sms:, file: or an app's scheme).
            guard let found = match.url, let url = TeamChatLinks.safeURL(found.absoluteString),
                  let r = Range(match.range, in: text), let ar = Range(r, in: out) else { continue }
            out[ar].link = url
            out[ar].underlineStyle = .single
        }
        return out
    }

    // MARK: Files, preview

    private var files: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(m.attachments, id: \.path) { a in
                if a.isImage {
                    Button { TeamChatGo.open(.file(a, line: TeamChatFileOpener.line(author == "You" ? "You" : TeamChatPeople.first(author), m.createdAt))) } label: {
                        TeamChatFileImage(attachment: a, store: store)
                    }
                    .buttonStyle(.niPress)
                    .accessibilityHint("Opens it")
                } else {
                    TeamChatFileChip(attachment: a, store: store)
                }
            }
        }
    }

    @ViewBuilder
    private func linkCard(_ p: TeamChatLinkPreview) -> some View {
        // Only an http or https preview opens (the server reads only those; this holds it here too).
        if let url = TeamChatLinks.safeURL(p.url) {
            Link(destination: url) { linkCardBody(p) }
                .buttonStyle(.plain)
        } else {
            linkCardBody(p)
        }
    }

    private func linkCardBody(_ p: TeamChatLinkPreview) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(p.site).ni(.caption).foregroundStyle(NI.quiet).lineLimit(1)
            if let title = p.title { Text(title).font(.ni(15, .semibold)).foregroundStyle(NI.foreground).lineLimit(2) }
            if let d = p.description { Text(d).ni(.small).foregroundStyle(NI.quiet).lineLimit(3) }
            if let image = TeamChatLinks.safeURL(p.image), !store.isFixture {
                AsyncImage(url: image) { $0.resizable().scaledToFill() } placeholder: { Color.clear }
                    .frame(maxWidth: 240, maxHeight: 130)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .padding(.top, 4)
            }
        }
        .multilineTextAlignment(.leading)
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .frame(maxWidth: 300, alignment: .leading)
        .background(NI.muted, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    private var failedLine: some View {
        HStack(spacing: 16) {
            HStack(spacing: 6) { NIIcon("triangle-alert", size: 16); Text("Didn’t send").ni(.small) }.foregroundStyle(NI.Ink.red)
            Button("Try again") { if let id = m.clientId { model.retry(clientId: id) } }
                .frame(minHeight: 44).contentShape(Rectangle())
            Button("Delete") { if let id = m.clientId { model.discard(clientId: id) } }
                .frame(minHeight: 44).contentShape(Rectangle())
        }
        .font(.ni(14, .semibold))
        .foregroundStyle(NI.foreground)
        .buttonStyle(.niPress)
    }

    // MARK: Reactions

    private func reactions(_ chips: [TeamChatReactionChip]) -> some View {
        TeamChatFlow(spacing: 6) {
            ForEach(chips) { chip in
                Button { model.toggleReaction(messageId: m.id, emoji: chip.emoji) } label: {
                    HStack(spacing: 5) {
                        Text(chip.emoji).font(.system(size: 15))
                        Text("\(chip.count)").font(.ni(13, .semibold)).foregroundStyle(NI.foreground)
                    }
                    .padding(.horizontal, 10)
                    .frame(height: 32)
                    .background(chip.mine ? NI.ownWords : NI.tintHover, in: Capsule())
                    .overlay { if chip.mine { Capsule().strokeBorder(NI.agent, lineWidth: 1.5) } }
                }
                .buttonStyle(.niPress)
                .disabled(!canReact)
                .accessibilityLabel("\(chip.emoji), \(chip.count)")
                .accessibilityAddTraits(chip.mine ? .isSelected : [])
            }
            if canReact {
                Button { held = .emoji } label: {
                    NIIcon("smile-plus", size: 17).foregroundStyle(NI.quiet).padding(.horizontal, 10).frame(height: 32).background(NI.tintHover, in: Capsule())
                }
                .buttonStyle(.niPress)
                .accessibilityLabel("Add a reaction")
            }
        }
    }
}

/// Chips that wrap onto the next line.
struct TeamChatFlow: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0, widest: CGFloat = 0
        for s in subviews {
            let size = s.sizeThatFits(.unspecified)
            if x > 0 && x + size.width > width {
                y += row + spacing
                x = 0
                row = 0
            }
            x += size.width + spacing
            row = max(row, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: min(widest, width), height: y + row)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for s in subviews {
            let size = s.sizeThatFits(.unspecified)
            if x > bounds.minX && x + size.width > bounds.maxX {
                y += row + spacing
                x = bounds.minX
                row = 0
            }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            row = max(row, size.height)
        }
    }
}
