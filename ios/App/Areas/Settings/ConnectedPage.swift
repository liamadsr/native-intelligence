import SwiftUI

/// What the agent can reach, and what it could.
struct ConnectedPage: View {
    @StateObject private var load = KeptLoad { try await SettingsAPI.connections() }
    @StateObject private var account = ConnectAccount()
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase
    @State private var words = ""
    @State private var going: ConnectorApp?
    @State private var connecting: ConnectorApp?

    var body: some View {
        NIPage("Connectors", refresh: { await load.refresh() }) {
            FindField(prompt: "Search", words: $words, label: "Search connectors")
            KeptContent(load) { all in
                let yours = all.filter { ConnectorApp.fits(words, $0.name, $0.detail) }
                let more = ConnectorApp.toAdd(providers: Set(all.compactMap(\.provider)), addresses: all.compactMap { $0.server?.address })
                    .filter { ConnectorApp.fits(words, $0.name, $0.about) }
                if all.isEmpty, words.isEmpty { NIEmpty(title: "Nothing connected yet.").padding(.top, 14) }
                if !yours.isEmpty { NIGroup("Your connectors") { ForEach(yours) { row($0) } } }
                if !more.isEmpty {
                    NIGroup("Add more") {
                        ForEach(more) { app in add(app, again: app.way == .here && all.contains { $0.provider == app.id }) }
                    }
                }
                if yours.isEmpty, more.isEmpty, !words.isEmpty {
                    NIEmpty(title: "Nothing by that name.", detail: "If it has an MCP server, add it with its address.").padding(.top, 14)
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            Button { AppRouter.shared.open(.settings(.newServer)) } label: {
                HStack(spacing: 8) { NIIcon("plus", size: 20); Text("Add custom connector") }
            }
            .buttonStyle(.niPrimary)
            .padding(.horizontal, 14).padding(.vertical, 8).background(NI.background)
        }
        // The sign-in comes up once this sheet is down: iOS shows one at a time.
        .sheet(item: $connecting, onDismiss: { if let app = going { going = nil; go(app) } }) { app in
            ConnectSheet(app: app) { going = app; connecting = nil }
        }
        // Back from the website, where something may have been connected.
        .onChange(of: phase) { _, now in if now == .active { Task { await load.refresh() } } }
        .task { await OwnAgent.shared.refresh() }
        #if DEBUG
        .task { if PreviewServer.value("-previewPage") == "PhAppGo" { connecting = ConnectorApp.all.first { $0.id == "notion" } } }
        #endif
    }

    @ViewBuilder
    private func row(_ one: Connection) -> some View {
        if let server = one.server {
            Button { AppRouter.shared.open(.settings(.server(id: server.id, name: server.name))) } label: {
                NIRow(title: one.name, detail: Text(one.detail), minHeight: 56, line: false, trail: {
                    HStack(spacing: 6) {
                        state(one.state == .on ? .unknown : one.state)
                        NIChevron()
                    }
                })
            }
            .buttonStyle(.niPress)
        } else if one.state == .signInAgain {
            Button { signInAgain(one) } label: {
                NIRow(title: one.name, detail: Text(one.detail), minHeight: 56, line: false, trail: {
                    if let busy = account.busy, busy.rawValue == one.provider { ProgressView() } else { state(.signInAgain) }
                })
            }
            .buttonStyle(.niPress)
            .disabled(account.busy != nil)
        } else {
            NIRow(title: one.name, detail: one.detail.isEmpty ? nil : Text(one.detail), minHeight: 56, line: false, trail: { state(one.state) })
        }
    }

    @ViewBuilder
    private func state(_ state: Connection.State) -> some View {
        switch state {
        case .on: Text("On")
        case .off: Text("Off")
        case .signInAgain: Text("Sign in again").foregroundStyle(NI.Ink.amber)
        case .unknown: EmptyView()
        }
    }

    private func add(_ app: ConnectorApp, again: Bool) -> some View {
        HStack(spacing: 13) {
            NIRow(title: app.name, detail: Text(again ? "Another account" : app.about), minHeight: 56, line: false) { ConnectorTile(app: app) }
            if let busy = account.busy, busy.rawValue == app.id {
                ProgressView().frame(width: 85)
            } else {
                Button { connecting = app } label: { Text("Connect") }.buttonStyle(.niSmall())
                    // As tall as a finger.
                    .padding(.vertical, 4).contentShape(Rectangle())
                    .accessibilityLabel("Connect \(app.name)")
                    .disabled(account.busy != nil)
            }
        }
    }

    private func go(_ app: ConnectorApp) {
        switch app.way {
        case .here: if let kind = ConnectAccount.Kind(rawValue: app.id) { signIn(kind, app.name) }
        case .website(let page): if let url = ConnectorsAPI.website(page) { openURL(url) }
        }
    }

    private func signInAgain(_ one: Connection) {
        if one.signsInHere, let kind = one.provider.flatMap(ConnectAccount.Kind.init) { signIn(kind, one.name) }
        else if let url = ConnectorsAPI.website(one.provider == "slack" ? "slack" : "") { openURL(url) }
    }

    /// Also the way to sign in again: the same account takes the old one's place.
    private func signIn(_ kind: ConnectAccount.Kind, _ name: String) {
        Task {
            do { if try await account.mailAndCalendar(kind) != nil { Toasts.shared.show("\(name) is connected") } }
            catch { Toasts.shared.show(AppAPI.words(error)) }
            await load.refresh()
        }
    }
}

/// An app by its letter.
struct ConnectorTile: View {
    let app: ConnectorApp

    var body: some View {
        Text(app.name.prefix(1).uppercased())
            .font(.custom("NIInter-SemiBold", fixedSize: 16))
            .foregroundStyle(.white)
            .frame(width: 36, height: 36)
            .background(NI.dyn(app.color, app.color), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// What happens next, before the app's own sign-in page.
struct ConnectSheet: View {
    let app: ConnectorApp
    let go: () -> Void
    @ObservedObject private var own = OwnAgent.shared
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NISheet {
            HStack(spacing: 13) {
                ConnectorTile(app: app)
                Text("Connect \(app.name)").font(.ni(20, .semibold)).accessibilityAddTraits(.isHeader)
            }
            .padding(.bottom, 12)
            Text(words).ni(.body).padding(.bottom, 16)
            HStack(spacing: 8) {
                Button("Not now") { dismiss() }.buttonStyle(.niSecond)
                Button(app.way == .here ? "Go to \(app.name)" : "Open the website", action: go).buttonStyle(.niPrimary)
            }
        }
    }

    private var words: String {
        if app.way == .here {
            return "\(app.name)’s own sign-in page opens, once for mail and once for the calendar. You see there what \(own.name) gets to use."
        }
        // An app with an MCP server: what isn't a plain read starts as "Needs approval".
        return "This one is connected on the website. It opens in Safari: press Connect next to \(app.name), sign in there, and come back here."
            + (app.host == nil ? "" : " Anything that changes something asks you first.")
    }
}
