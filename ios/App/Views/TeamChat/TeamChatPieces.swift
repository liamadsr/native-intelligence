//
//  TeamChatPieces.swift
//  Native Intelligence
//
//  What team chat's pages are made of: headers that start on the left, the
//  faces, the "New" line, words lit up where the search found them, and the
//  tile and round cards on top of a channel's or a person's page.
//

import SwiftUI

@MainActor
enum TeamChatSpace {
    static var name: String {
        #if DEBUG
        if PreviewServer.on { return "Fernhill Flower Shop" }
        #endif
        return WorkspaceService.shared.activeWorkspace?.name ?? "Team chat"
    }
}

extension TeamChatStore {
    /// The store a page shows: in the previews, the made-up shop's.
    static var shown: TeamChatStore {
        #if DEBUG
        if PreviewServer.on { TeamChatFixture.fillShop() }
        #endif
        return .shared
    }
}

/// Opening team chat's pages without stacking the same one twice.
@MainActor
enum TeamChatGo {
    static func open(_ route: TeamChatRoute) { AppRouter.shared.open(.team(route)) }

    /// A conversation: back to it when it is the page below.
    static func channel(_ id: String) {
        let path = AppRouter.shared.path
        if path.count > 1, case .team(.channel(let below, _)) = path[path.count - 2], below == id { AppRouter.shared.back() }
        else { open(.channel(id: id, focus: nil)) }
    }

    static func found(_ hit: TeamChatFound) {
        if let root = hit.threadRootId { open(.thread(channelId: hit.channelId, rootId: root, focus: hit.messageId)) }
        else { open(.channel(id: hit.channelId, focus: hit.messageId)) }
    }

    static func write(to member: TeamChatMember, store: TeamChatStore, then: @escaping (String) -> Void) {
        Task {
            do { then(try await store.openDM(with: member.id)) } catch { Toasts.shared.show(AppAPI.words(error)) }
        }
    }
}

// MARK: - Headers

extension View {
    /// The middle of the top bar, from the left: ten points from the button before it and the one after,
    /// or to the page's edge where there is none.
    func teamHeader(full: Bool = false) -> some View {
        frame(maxWidth: .infinity, alignment: .leading).padding(.leading, -6).padding(.trailing, full ? -54 : -6)
    }
}

/// Where you are, in a pill: its name, a quiet line, and an arrow when it opens something.
struct TeamChatPill: View {
    let title: String
    var detail: String?
    var open: (() -> Void)?

    var body: some View {
        if let open {
            Button(action: open) { pill }.buttonStyle(.niPress)
        } else {
            pill.accessibilityElement(children: .combine)
        }
    }

    private var pill: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.ni(16, .semibold)).foregroundStyle(NI.foreground).lineLimit(1).accessibilityAddTraits(.isHeader)
            if let detail {
                HStack(spacing: 2) {
                    Text(detail).ni(.caption).lineLimit(1)
                    if open != nil { NIIcon("chevron-right", size: 14) }
                }
                .foregroundStyle(NI.quiet)
            }
        }
        .padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 5)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .niRaised(RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

// MARK: - Faces

/// A few people, one over the edge of the next.
struct TeamChatFaces: View {
    let ids: [String]
    @ObservedObject var store: TeamChatStore
    var size: CGFloat = 26
    var overlap: CGFloat = 7
    var most = 3

    var body: some View {
        HStack(spacing: -overlap) {
            ForEach(Array(ids.prefix(most)), id: \.self) { id in
                TeamChatAvatar(member: store.members[id], size: size)
                    .background(NI.background, in: Circle())
                    .padding(2).background(NI.background, in: Circle()).padding(-2)
            }
        }
        .accessibilityHidden(true)
    }
}

/// Everything under it is new.
struct TeamChatNewLine: View {
    var body: some View {
        HStack(spacing: 10) {
            NI.Ink.red.opacity(0.45).frame(height: 1)
            Text("New").font(.ni(13, .semibold)).foregroundStyle(NI.Ink.red)
        }
        .padding(.vertical, 8)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("New messages start here")
        .accessibilityAddTraits(.isHeader)
    }
}

// MARK: - Words found

private struct TeamChatMark: TextAttribute {}

private struct TeamChatMarks: TextRenderer {
    func draw(layout: Text.Layout, in context: inout GraphicsContext) {
        for line in layout {
            for run in line where run[TeamChatMark.self] != nil {
                let box = run.typographicBounds.rect.insetBy(dx: -1, dy: 0)
                context.fill(Path(roundedRect: box, cornerRadius: 4), with: .color(NI.Ink.amber.opacity(0.32)))
            }
            context.draw(line)
        }
    }
}

/// Words with what was typed lit up, wherever it begins a word.
struct TeamChatLit: View {
    let text: String
    let query: String

    var body: some View { words.textRenderer(TeamChatMarks()) }

    private var words: Text {
        var out = Text(""), at = text.startIndex
        for mark in TeamChatSearch.marks(in: text, for: query) {
            out = Text("\(out)\(Text(verbatim: String(text[at..<mark.lowerBound])))\(Text(verbatim: String(text[mark])).customAttribute(TeamChatMark()))")
            at = mark.upperBound
        }
        return Text("\(out)\(Text(verbatim: String(text[at...])))")
    }
}

// MARK: - The top of a channel's or a person's page

/// A raised card with an icon over a word.
struct TeamChatAct: View {
    let icon: String
    let title: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 5) {
                NIIcon(icon, size: 21)
                Text(title).ni(.caption).lineLimit(1).minimumScaleFactor(0.7)
            }
            .foregroundStyle(NI.foreground)
            .padding(.horizontal, 4).padding(.top, 12).padding(.bottom, 10)
            .frame(maxWidth: 116)
            .niRaised(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.niPress)
    }
}

/// A file by its kind, in that kind's color.
struct TeamChatFileIcon: View {
    let name: String
    var size: CGFloat = 22

    var body: some View {
        let (icon, ink): (String, Color) = switch TeamChatFiles.ext(name) {
        case "csv", "xls", "xlsx": ("table", NI.Ink.green)
        case "png", "jpg", "jpeg", "gif", "webp", "heic": ("image", NI.Ink.purple)
        case "pdf": ("file", NI.Ink.red)
        case "zip", "json": ("file", NI.Ink.slate)
        default: ("file-text", NI.Ink.blue)
        }
        NIIcon(icon, size: size).foregroundStyle(ink)
    }
}

/// Opens a file: a picture on a page of its own, the rest through its signed link.
@MainActor
enum TeamChatFileOpener {
    static func open(_ file: TeamChatAttachment, line: String, store: TeamChatStore, with openURL: OpenURLAction) {
        if file.isImage { return TeamChatGo.open(.file(file, line: line)) }
        Task {
            if let url = await store.fileURL(file.path) { openURL(url) } else { Toasts.shared.show("That file can’t be opened right now.") }
        }
    }

    /// "Theo sent it on Monday".
    static func line(_ author: String, _ at: String) -> String {
        let day = TeamChatFormat.day(at)
        return "\(author) sent it \(["today", "yesterday"].contains(day) ? day : "on \(day)")"
    }
}

/// Nothing to show: what that means, and perhaps one thing to do about it.
struct TeamChatNothing: View {
    let title: String
    var detail: String?
    var icon = "plus"
    var button: String?
    var action: () -> Void = {}

    var body: some View {
        VStack(spacing: 5) {
            Text(title).ni(.title)
            if let detail { Text(detail).ni(.sub).foregroundStyle(NI.quiet).frame(maxWidth: 260) }
            if let button {
                Button(action: action) {
                    HStack(spacing: 8) { NIIcon(icon, size: 18); Text(button).font(.ni(16, .medium)) }
                        .foregroundStyle(NI.foreground)
                        .padding(.horizontal, 20).frame(minHeight: 48).background(NI.tintHover, in: Capsule())
                }
                .buttonStyle(.niPress)
                .padding(.top, 17)
            }
        }
        .foregroundStyle(NI.foreground)
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 150)
    }
}
