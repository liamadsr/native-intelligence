//
//  iOSTeamChatComponents.swift
//  Native Intelligence
//
//  The small pieces team chat's screens share: the palette, avatars,
//  times, a file's signed image.
//

import SwiftUI

/// Team chat's surfaces, from the app's own palette (the calls' screens use them too).
enum TeamChatStyle {
    static let background = NI.background
    static let tile = NI.tintActive
    static let card = NI.muted
}

enum TeamChatFormat {
    /// The time without AM or PM, as every list here writes it.
    private static func time(_ date: Date) -> String {
        date.formatted(.dateTime.hour(.defaultDigits(amPM: .omitted)).minute())
    }

    /// "8:15" today, "Yesterday", "Mon" this week, "December 3" before.
    static func listTime(_ raw: String?) -> String {
        guard let date = TeamChatTime.date(raw) else { return "" }
        let cal = Calendar.current
        if cal.isDateInToday(date) { return time(date) }
        if cal.isDateInYesterday(date) { return "Yesterday" }
        let days = cal.dateComponents([.day], from: cal.startOfDay(for: date), to: .now).day ?? 99
        return date.formatted(days < 7 ? .dateTime.weekday(.abbreviated) : .dateTime.month(.abbreviated).day())
    }

    /// The same with AM or PM today: where the search found something.
    static func foundTime(_ raw: String) -> String {
        guard let date = TeamChatTime.date(raw), Calendar.current.isDateInToday(date) else { return listTime(raw) }
        return date.formatted(.dateTime.hour().minute())
    }

    /// The day inside a line: "today", "yesterday", "Monday" this week, "December 20".
    static func day(_ raw: String) -> String {
        guard let date = TeamChatTime.date(raw) else { return "" }
        let cal = Calendar.current
        if cal.isDateInToday(date) { return "today" }
        if cal.isDateInYesterday(date) { return "yesterday" }
        let days = cal.dateComponents([.day], from: cal.startOfDay(for: date), to: .now).day ?? 99
        return days < 7 ? date.formatted(.dateTime.weekday(.wide)) : dayTitle(raw)
    }

    static func messageTime(_ raw: String) -> String { TeamChatTime.date(raw).map(time) ?? "" }

    /// The day a run of messages is on: "Today", "Yesterday", "December 27".
    static func dayTitle(_ raw: String) -> String {
        guard let date = TeamChatTime.date(raw) else { return "" }
        let cal = Calendar.current
        if cal.isDateInToday(date) { return "Today" }
        if cal.isDateInYesterday(date) { return "Yesterday" }
        let base = Date.FormatStyle.dateTime.month(.wide).day()
        return date.formatted(cal.isDate(date, equalTo: .now, toGranularity: .year) ? base : base.year())
    }

    static func sameDay(_ a: String, _ b: String) -> Bool {
        guard let x = TeamChatTime.date(a), let y = TeamChatTime.date(b) else { return true }
        return Calendar.current.isDate(x, inSameDayAs: y)
    }
}

extension TeamChatStore {
    /// A channel's name as people say it, without the #.
    func name(of channel: TeamChatChannel) -> String {
        channel.kind == .channel ? channel.name ?? "channel" : title(of: channel)
    }
    /// The same at the top of its page.
    func heading(of channel: TeamChatChannel) -> String {
        channel.kind == .channel ? "# \(name(of: channel))" : name(of: channel)
    }
}

/// A member's picture, else their letters; the agent's own face for the agent.
struct TeamChatAvatar: View {
    let member: TeamChatMember?
    var agent = false
    var size: CGFloat = 36

    var body: some View {
        Group {
            if agent {
                AgentFace(size: size)
            } else if let url = member?.avatarUrl.flatMap(URL.init(string:)) {
                AsyncImage(url: url) { $0.resizable().scaledToFill() } placeholder: { letters }
                    .frame(width: size, height: size)
                    .clipShape(Circle())
            } else {
                letters
            }
        }
        .accessibilityHidden(true)
    }

    private var letters: some View { NIAvatar(name: member?.name ?? "?", size: size) }
}

/// An image on a message, through a signed link (the bucket is private).
struct TeamChatFileImage: View {
    let attachment: TeamChatAttachment
    @ObservedObject var store: TeamChatStore
    var widest: CGFloat = 260
    @State private var url: URL?

    var body: some View {
        let ratio: CGFloat = {
            guard let w = attachment.width, let h = attachment.height, w > 0, h > 0 else { return 4 / 3 }
            return max(0.6, min(2.2, CGFloat(w) / CGFloat(h)))
        }()
        ZStack {
            RoundedRectangle(cornerRadius: 14, style: .continuous).fill(TeamChatStyle.tile)
            if store.isFixture {
                fixtureArt
            } else if let url {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case let .success(image): image.resizable().scaledToFill()
                    case .failure: NIIcon("image", size: 24).foregroundStyle(NI.quiet)
                    default: ProgressView()
                    }
                }
            } else {
                ProgressView()
            }
        }
        .aspectRatio(ratio, contentMode: .fit)
        .frame(maxWidth: widest)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .task(id: attachment.path) {
            guard !store.isFixture else { return }
            url = await store.fileURL(attachment.path)
        }
        .accessibilityLabel(attachment.name)
    }

    /// The DEBUG preview's stand-in for a photo: a dusk sky over two hills.
    private var fixtureArt: some View {
        ZStack(alignment: .bottom) {
            LinearGradient(colors: [Color(red: 0.36, green: 0.42, blue: 0.62), Color(red: 0.93, green: 0.62, blue: 0.45)], startPoint: .top, endPoint: .bottom)
            Ellipse().fill(Color(red: 0.20, green: 0.27, blue: 0.30)).frame(width: 320, height: 120).offset(x: -70, y: 60)
            Ellipse().fill(Color(red: 0.14, green: 0.20, blue: 0.23)).frame(width: 300, height: 110).offset(x: 90, y: 62)
        }
    }
}

/// A file that isn't drawn inline: its name and size, opened through a signed link.
struct TeamChatFileChip: View {
    let attachment: TeamChatAttachment
    @ObservedObject var store: TeamChatStore
    @Environment(\.openURL) private var openURL

    var body: some View {
        Button {
            Task {
                if let url = await store.fileURL(attachment.path) { openURL(url) }
            }
        } label: {
            HStack(spacing: 10) {
                NIIcon(icon, size: 21).foregroundStyle(NI.foreground).frame(width: 36, height: 36)
                    .background(NI.background, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(attachment.name).font(.ni(15, .medium)).lineLimit(1).foregroundStyle(NI.foreground)
                    Text(TeamChatFiles.size(attachment.size)).ni(.caption).foregroundStyle(NI.quiet)
                }
                Spacer(minLength: 0)
            }
            .padding(8)
            .frame(maxWidth: 280, alignment: .leading)
            .background(TeamChatStyle.card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
        .buttonStyle(.niPress)
        .accessibilityLabel("\(attachment.name), \(TeamChatFiles.size(attachment.size))")
    }

    private var icon: String {
        switch TeamChatFiles.ext(attachment.path) {
        case "csv", "xls", "xlsx": "table"
        case "png", "jpg", "jpeg", "gif", "webp", "heic": "image"
        case "zip", "json": "file"
        default: "file-text"
        }
    }
}
