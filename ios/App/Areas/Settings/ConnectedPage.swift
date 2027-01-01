import SwiftUI

/// What the agent can reach.
struct ConnectedPage: View {
    @ObservedObject private var own = OwnAgent.shared
    @StateObject private var load = KeptLoad { try await SettingsAPI.connections() }
    @StateObject private var account = ConnectAccount()
    @Environment(\.openURL) private var openURL

    var body: some View {
        NIPage("Connected apps", ask: NIAsk(placeholder: "“Connect my bank”", context: context), refresh: { await load.refresh() }) {
            KeptContent(load) { all in
                if all.isEmpty { NIEmpty(title: "Nothing connected yet.") }
                ForEach(all) { one in
                    if let app = one.switchID, one.state != .signInAgain {
                        Toggle(isOn: Binding(get: { one.state == .on }, set: { turn(app, on: $0) })) {
                            NIRow(title: one.name, detail: one.detail.isEmpty ? nil : Text(one.detail), line: false)
                        }
                        .toggleStyle(NISwitchStyle())
                        .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
                    } else {
                        NIRow(title: one.name, detail: one.detail.isEmpty ? nil : Text(one.detail), trail: {
                            switch one.state {
                            case .on: Text("On")
                            case .off: Text("Off")
                            case .unknown: EmptyView()
                            case .signInAgain: Text("Sign in again").foregroundStyle(NI.Ink.amber)
                            }
                        })
                    }
                }
                if all.contains(where: { $0.switchID != nil }) {
                    Text("Turn an app off and \(own.name) stops reading it right away.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 14)
                }
                NIListHead("Mail and calendar")
                add("Google", .google)
                add("Microsoft", .microsoft)
                Button { if let page = SettingsAPI.connectorsPage { openURL(page) } } label: {
                    NIRow(title: "Something else", detail: Text("Opens the website, where the rest is connected"), trail: {
                        NIIcon("external-link", size: 18).foregroundStyle(NI.quiet)
                    })
                }
                .buttonStyle(.niPress)
            }
        }
        .task { await own.refresh() }
    }

    /// Also the way to sign in again: the same account takes the old one's place.
    private func add(_ name: String, _ kind: ConnectAccount.Kind) -> some View {
        Button {
            Task {
                do { if try await account.mailAndCalendar(kind) != nil { Toasts.shared.show("\(name) is connected") } }
                catch { Toasts.shared.show(AppAPI.words(error)) }
                await load.refresh()
            }
        } label: {
            NIRow(title: name, detail: Text("Add an account, or sign in again"), trail: { if account.busy == kind { ProgressView() } else { NIIcon("plus", size: 20).foregroundStyle(NI.quiet) } })
        }
        .buttonStyle(.niPress)
        .disabled(account.busy != nil)
    }

    private func turn(_ app: String, on: Bool) {
        guard let at = load.value?.firstIndex(where: { $0.switchID == app }) else { return }
        load.value?[at].state = on ? .on : .off
        Task {
            do { try await SettingsAPI.turn(app, on: on) } catch {
                Toasts.shared.show(AppAPI.words(error))
                await load.refresh()
            }
        }
    }

    private var context: String {
        let names = load.value?.map { "\($0.name) (\($0.detail))" }.joined(separator: "; ") ?? ""
        return "The person is on the page of connected accounts. Connected: \(names). A Google or Microsoft account is added on this page; anything else on the website, in Settings, Connectors."
    }
}
