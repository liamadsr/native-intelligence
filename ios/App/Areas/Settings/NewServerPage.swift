import SwiftUI
import UIKit

/// Adding any app that has an MCP server, by its address.
struct NewServerPage: View {
    enum SignIn { case none, token, ownPage }

    @ObservedObject private var own = OwnAgent.shared
    @Environment(\.openURL) private var openURL
    @State private var name = ""
    @State private var address = ""
    @State private var signIn = SignIn.none
    /// Only ever here: gone with the page.
    @State private var token = ""
    @State private var problem: String?
    @State private var adding = false

    var body: some View {
        NIPage("Custom connector") {
            Text("Any app with an MCP server works. Paste the address it gives you. \(own.name) checks it, and then you choose what it may do.")
                .ni(.sub).foregroundStyle(NI.quiet).padding(.bottom, 14)
            VStack(alignment: .leading, spacing: 16) {
                NIField(label: "Name", text: $name, prompt: "Shop stock")
                NIField(label: "Server address", text: $address, prompt: "https://example.com/mcp")
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            NIGroup("How it signs in") {
                choice(.none, "No sign-in")
                choice(.token, "An access token", "Paste it from the app")
                choice(.ownPage, "Its own sign-in page", "Connected on the website")
            }
            .padding(.bottom, 20)
            switch signIn {
            case .none: EmptyView()
            case .token:
                NIField(label: "Access token", text: $token, prompt: "Paste it here", secure: true)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().privacySensitive().padding(.bottom, 20)
            case .ownPage:
                Text(elsewhere).ni(.sub).foregroundStyle(NI.quiet).padding(.horizontal, 16).padding(.bottom, 20)
            }
            if let problem { Text(problem).ni(.sub).foregroundStyle(NI.Ink.red).padding(.horizontal, 16).padding(.bottom, 14) }
            Button(action: signIn == .ownPage ? openWebsite : add) {
                if adding { ProgressView().tint(NI.onPrimary).accessibilityLabel("Adding") } else { Text(signIn == .ownPage ? "Copy the address and open the website" : "Add it") }
            }
            .buttonStyle(.niPrimary).disabled(adding)
        }
        .onChange(of: signIn) { token = ""; problem = nil }
        .onDisappear { token = "" }
        #if DEBUG
        .task {
            guard PreviewServer.value("-previewPage") == "PhMcpAdd" else { return }
            (name, address, signIn) = ("Shop stock", "https://stock.fernhillflowers.example/mcp", .token)
            try? await Task.sleep(for: .milliseconds(100))
            token = "made-up-it"
        }
        #endif
    }

    private func choice(_ one: SignIn, _ title: String, _ detail: String? = nil) -> some View {
        Button { signIn = one } label: {
            NIRow(title: title, detail: detail.map(Text.init), minHeight: 56, line: false, trail: {
                if signIn == one { NIIcon("check", size: 20) }
            })
        }
        .buttonStyle(.niPress)
        .accessibilityAddTraits(signIn == one ? .isSelected : [])
    }

    /// The website's own form takes no such server either: only its chat does, with the card the agent puts there.
    private var elsewhere: String {
        if let known = (try? NewServer.address(address)).flatMap(ConnectorApp.at) { return "\(known.name) is on the website’s Connectors page. Press Connect next to it there, and its sign-in page opens." }
        return "An app with its own sign-in page is connected on the website. Ask \(own.name) in the chat there to connect this address, and press Connect on the card that comes."
    }

    private func openWebsite() {
        do {
            let full = try NewServer.address(address)
            problem = nil
            UIPasteboard.general.string = full
            if let page = ConnectorApp.at(full) != nil ? ConnectorsAPI.website() : URL(string: "/account", relativeTo: EveChatAPI.shared.baseURL)?.absoluteURL { openURL(page) }
        } catch { problem = AppAPI.words(error) }
    }

    private func add() {
        let secret = token.trimmingCharacters(in: .whitespacesAndNewlines)
        let wanted: (name: String, address: String)
        do {
            wanted = (try NewServer.name(name), try NewServer.address(address))
            if signIn == .token, secret.isEmpty { throw NewServer.Wrong(errorDescription: "Paste the access token first.") }
        } catch { return problem = AppAPI.words(error) }
        problem = nil
        adding = true
        let here = AppRouter.shared.path
        Task {
            defer { adding = false }
            do {
                let made = try await ConnectorsAPI.add(name: wanted.name, address: wanted.address, token: signIn == .token ? secret : nil)
                token = ""
                Toasts.shared.show("\(wanted.name) is connected")
                guard !here.isEmpty, AppRouter.shared.path == here else { return }
                // Its page takes this one's place: back goes to the list.
                if let made { AppRouter.shared.path[here.count - 1] = .settings(.server(id: made.id, name: made.name)) } else { AppRouter.shared.back() }
            } catch {
                let said = NewServer.words(AppAPI.words(error), hiding: secret)
                if AppRouter.shared.path == here { problem = said } else { Toasts.shared.show(said) }
            }
        }
    }
}
