import SwiftUI

struct MailListPage: View {
    @ObservedObject private var store = MailStore.shared
    @State private var segment: MailRules.Segment = .needs
    /// What the tidy archived is shown over the rest, after "See what it filed".
    @State private var filedOpen = false

    var body: some View {
        NIPage("Mail", ask: NIAsk(placeholder: "Ask about your mail", context: context), refresh: { await store.load() }) {
            NIRoundButton(icon: "square-pen", label: "Write an email") { AppRouter.shared.open(.mail(.compose(to: nil, name: nil))) }
        } content: {
            if store.sorted == nil {
                if let problem = store.problem { NILoadFailed(message: problem) { Task { await store.load() } } }
                else { ProgressView().frame(maxWidth: .infinity).padding(.top, 60) }
            } else {
                if store.sorted == true { MailSegments(selection: Binding(get: { segment }, set: { segment = $0; filedOpen = false })) }
                if store.sorted == true, segment == .needs, store.shown(in: .needs).isEmpty { clear }
                else {
                    if filedOpen { filed }
                    list(store.sorted == true ? store.shown(in: segment) : store.inbox)
                }
                if let problem = store.problem { Text(problem).ni(.small).foregroundStyle(NI.quiet).padding(.top, 14) }
            }
        }
        .task {
            #if DEBUG
            if let shown = ["PhMailCust": MailRules.Segment.customers, "PhMailTeam": .team, "PhMailRest": .rest][PreviewServer.value("-previewPage") ?? ""] { segment = shown }
            if PreviewServer.value("-previewPage") == "MailFiled" { (segment, filedOpen) = (.rest, true) }
            #endif
            await store.load()
        }
    }

    private var context: String {
        store.sorted == true ? "The person is looking at their mail, at the list “\(segment.label)”." : "The person is looking at their inbox."
    }

    @ViewBuilder
    private func list(_ items: [MailItem]) -> some View {
        if items.isEmpty, !filedOpen { NIEmpty(title: "No email here").padding(.top, 18) }
        LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(items) { item in
                MailRow(item: item, showsStatus: segment == .needs && store.sorted == true, line: segment == .rest || item.id != items.last?.id)
            }
        }
        .padding(.top, 8)
        if store.sorted == true, segment == .needs { done }
        if store.sorted == true, segment == .rest, !store.later.isEmpty {
            Button { AppRouter.shared.open(.mail(.later)) } label: {
                NIRow(title: "Coming back later", line: false, lead: { NIIcon("clock", size: 20) }, trail: { Text("\(store.later.count)") })
            }
            .buttonStyle(.niPress)
        }
        if store.more, segment == .rest || store.sorted == false {
            Text("Older email is in your mailbox. Ask for one to find it.").ni(.small).foregroundStyle(NI.quiet).padding(.vertical, 14)
        }
    }

    /// Nothing needs the person: said in the middle, with the way to what was put away.
    private var clear: some View {
        VStack(spacing: 0) {
            Text("Nothing needs you").ni(.title).accessibilityAddTraits(.isHeader)
            if let tidy = store.tidy {
                Text(MailRules.filed(tidy.items.count, by: TeamChatStore.shared.agentName, at: store.tidiedAt)).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4)
                Button("See what it filed") {
                    segment = .rest
                    filedOpen = true
                    Task { await store.fillTidy() }
                }
                .buttonStyle(.niCard(.second)).fixedSize().padding(.top, 18)
            }
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(NI.foreground)
        .frame(maxWidth: .infinity)
        .padding(.top, 160).padding(.horizontal, 14)
    }

    @ViewBuilder private var filed: some View {
        if let tidy = store.tidy {
            NIListHead(MailRules.tidied(tidy.items.map(\.group)), actionLabel: "Undo") {
                Task {
                    await store.undoTidy(tidy.batch)
                    filedOpen = false
                }
            }
            LazyVStack(alignment: .leading, spacing: 0) { ForEach(tidy.items) { MailRow(item: $0) } }
        }
    }

    @ViewBuilder private var done: some View {
        if let tidy = store.tidy {
            NIListHead("Done since last night")
            NIRow(title: MailRules.tidied(tidy.items.map(\.group)), line: false, lead: { NIIcon("archive", size: 20).foregroundStyle(NI.quiet) }, trail: {
                Button("Undo") { Task { await store.undoTidy(tidy.batch) } }
                    .frame(minWidth: 44, minHeight: 44, alignment: .trailing).contentShape(Rectangle())
            })
            .accessibilityElement(children: .contain)
        }
    }
}

/// The four lists. Each takes the room its words need, as drawn.
private struct MailSegments: View {
    @Binding var selection: MailRules.Segment
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Group {
            if size.isAccessibilitySize {
                ScrollView(.horizontal) { pills }.scrollIndicators(.hidden)
            } else { pills }
        }
        .padding(3)
        .background(NI.tintHover, in: Capsule())
    }

    private var pills: some View {
        HStack(spacing: 0) {
            ForEach(MailRules.Segment.allCases, id: \.self) { segment in
                let on = segment == selection
                Button { selection = segment } label: {
                    Text(segment.label)
                        .font(.ni(14, .medium)).lineLimit(1).fixedSize()
                        .foregroundStyle(on ? NI.foreground : NI.quiet)
                        .padding(.horizontal, 15)
                        .frame(minHeight: 36)
                        .background { if on { Capsule().fill(NI.segment).shadow(color: .black.opacity(0.12), radius: 1.5, y: 1) } }
                        .contentShape(Rectangle().inset(by: -4))
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
                if segment != .rest { Spacer(minLength: 0) }
            }
        }
    }
}

/// One email: who, what it wants, and what is ready for it. Held down, it can be dealt with from the list.
struct MailRow: View {
    let item: MailItem
    var showsStatus = false
    var line = true
    @ObservedObject private var store = MailStore.shared
    @State private var laterOpen = false

    private var status: String? {
        if let back = item.back, item.lane == "snoozed" { return "Back \(back.formatted(.dateTime.weekday(.wide).hour().minute()))" }
        if item.backNow { return "It’s back" }
        return showsStatus && item.written ? "Reply written" : nil
    }

    var body: some View {
        Button { AppRouter.shared.open(.mail(.thread(id: item.thread, account: item.account))) } label: {
            HStack(alignment: .top, spacing: 14) {
                NIAvatar(name: item.from.hasPrefix("To ") ? String(item.from.dropFirst(3)) : item.from)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 8) {
                        Text(item.from).ni(item.isNew ? .bodyStrong : .bodyMedium).lineLimit(1)
                        if item.isNew { Circle().fill(NI.unread).frame(width: 8, height: 8).accessibilityLabel("New") }
                    }
                    if !item.line.isEmpty { Text(item.line).ni(.small).foregroundStyle(NI.quiet).lineLimit(status == nil ? 2 : 1) }
                    if let status { Text(status).ni(.smallMedium).foregroundStyle(NI.selectedInk) }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                Text(MailRules.time(item.at)).ni(.caption).foregroundStyle(NI.quiet)
            }
            .foregroundStyle(NI.foreground)
            .padding(.vertical, 10)
            .frame(minHeight: 64, alignment: .top)
            .overlay(alignment: .bottom) { if line { NI.line.frame(height: 1) } }
            .contentShape(Rectangle())
            .accessibilityElement(children: .combine)
        }
        .buttonStyle(.niPress)
        .contextMenu {
            Button("Done") { Task { _ = await store.archive(item.thread) } }
            if store.sorted == true { Button("Later") { laterOpen = true } }
            Button(item.isNew ? "Mark as read" : "Mark as new") { Task { await store.mark(item, read: item.isNew) } }
            Button("Move to trash", role: .destructive) { Task { _ = await store.trash(item.thread) } }
        }
        .sheet(isPresented: $laterOpen) { MailLaterSheet { choice in Task { _ = await store.later(item.thread, account: item.account, choice) } } }
    }
}

/// "Bring it back": when an email that can wait returns.
struct MailLaterSheet: View {
    let pick: (MailRules.Later) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let choices = MailRules.laterChoices()
        NISheet {
            Text("Bring it back").font(.ni(20, .semibold)).padding(.top, 4).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            ForEach(choices) { choice in
                Button {
                    dismiss()
                    pick(choice)
                } label: {
                    NIRow(title: choice.title, detail: Text(choice.detail), line: choice.id != choices.last?.id, lead: { NIIcon(choice.icon, size: 22) })
                }
                .buttonStyle(.niPress)
            }
        }
    }
}

/// The emails put off until later, the next one back first.
struct MailLaterPage: View {
    @ObservedObject private var store = MailStore.shared

    var body: some View {
        NIPage("Coming back later", ask: NIAsk(placeholder: "Ask about your mail", context: "The person is looking at the emails they put off until later."), refresh: { await store.load() }) {
            if store.sorted == nil, let problem = store.problem { NILoadFailed(message: problem) { Task { await store.load() } } }
            else if store.sorted == nil { ProgressView().frame(maxWidth: .infinity).padding(.top, 60) }
            else if store.later.isEmpty { NIEmpty(title: "Nothing put off") }
            ForEach(store.later) { MailRow(item: $0, line: $0.id != store.later.last?.id) }
        }
        .task { await store.load() }
    }
}
