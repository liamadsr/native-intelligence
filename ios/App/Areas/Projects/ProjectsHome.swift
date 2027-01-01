import SwiftUI

enum ProjectsRoute: Hashable {
    case list
    case project(id: String)
}

struct ProjectsPages: View {
    let route: ProjectsRoute

    var body: some View {
        switch route {
        case .list: ProjectsHome()
        case .project(let id): ProjectPage(id: id)
        }
    }
}

struct ProjectsHome: View {
    @ObservedObject private var store = ProjectStore.shared
    @State private var adding = false

    var body: some View {
        NIPage("Projects", ask: NIAsk(placeholder: "Ask about a project", context: "The person is on their projects."), refresh: { await store.refresh() }) {
            NIRoundButton(icon: "plus", label: "A new project") { adding = true }
        } content: {
            if !store.open.isEmpty { rows("Open", store.open, first: true) }
            else if store.loaded, store.closed.isEmpty { NIEmpty(title: "No projects yet", detail: "One keeps the meetings, files and to-dos that belong together.") }
            else if let problem = store.problem { NILoadFailed(message: problem) { Task { await store.refresh() } } }
            else if !store.loaded { ProgressView().frame(maxWidth: .infinity).padding(.top, 40) }
            if !store.closed.isEmpty { rows("Closed", store.closed) }
        }
        .sheet(isPresented: $adding) { NewProjectSheet() }
        .task {
            await store.refresh()
            if previewOpens("PhNewProject") { adding = true }
        }
    }

    @ViewBuilder private func rows(_ title: String, _ projects: [ProjectRow], first: Bool = false) -> some View {
        NIListHead(title, count: projects.count).padding(.top, first ? -14 : 0)
        ForEach(projects) { project in
            Button { AppRouter.shared.open(.projects(.project(id: project.id))) } label: {
                NIRow(title: project.name, detail: project.about.map { Text($0) }, lead: { ProjectTile(project: project) }) { NIChevron() }
            }
            .buttonStyle(.niPress)
        }
    }
}

/// A project's own picture on its own color.
struct ProjectTile: View {
    let project: ProjectRow
    var size: CGFloat = 40

    @Environment(\.colorScheme) private var scheme

    private var ink: Color {
        guard let hex = project.color, hex.wholeMatch(of: /#?[0-9A-Fa-f]{6}/) != nil else { return NI.Ink.amber }
        // The website keeps one color, made for a white page.
        return scheme == .dark ? Color(hex: hex).mix(with: .white, by: 0.35) : Color(hex: hex)
    }

    /// The website keeps a picture as an emoji, or as the word "folder" where nobody chose one.
    private var emoji: String? { project.icon.flatMap { icon in icon.unicodeScalars.contains { !$0.isASCII } ? icon : nil } }

    var body: some View {
        Group {
            if let emoji { Text(emoji).font(.system(size: size * 0.5)) } else { NIIcon("folder-kanban", size: size * 0.5) }
        }
        .foregroundStyle(ink)
        .frame(width: size, height: size)
        .background(ink.opacity(0.14), in: RoundedRectangle(cornerRadius: size * 0.325, style: .continuous))
        .accessibilityHidden(true)
    }
}

struct NewProjectSheet: View {
    @ObservedObject private var needs = NeedsYou.shared
    @Environment(\.dismiss) private var dismiss
    @FocusState private var typing: Bool

    var body: some View {
        NISheet {
            ChoiceTitle("What’s it for?")
            Text("\(needs.agentCalled) puts the meetings, files and to-dos that belong to it in one place.").ni(.body).foregroundStyle(NI.quiet).padding(.bottom, 14)
            NIAskBox(ask: NIAsk(placeholder: "Say it or type it", talk: false, plus: false, submit: { words in
                guard await ProjectStore.shared.add(words) != nil else { return false }
                dismiss()
                Toasts.shared.show("Added")
                return true
            }), typing: $typing)
        }
    }
}
