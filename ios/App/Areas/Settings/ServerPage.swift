import SwiftUI

/// One MCP server: whether the agent uses it, and what each of its tools may do.
struct ServerPage: View {
    let name: String
    @StateObject private var model: ServerModel
    @ObservedObject private var own = OwnAgent.shared
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase
    @State private var leaving = false

    init(id: String, name: String) {
        self.name = name
        _model = StateObject(wrappedValue: ServerModel(id: id))
    }

    var body: some View {
        NIPage(name, refresh: { await model.refresh() }) {
            switch model.shown {
            case .loading: ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.top, 40)
            case .gone: NIEmpty(title: "It isn’t connected any more.")
            case .failed(let error): NILoadFailed(message: AppAPI.words(error)) { Task { await model.refresh() } }
            case .here(let server): page(server)
            }
        }
        .task { await model.refresh() }
        .task { await own.refresh() }
        .onChange(of: phase) { _, now in if now == .active { Task { await model.refresh() } } }
        .sheet(isPresented: $leaving) { DisconnectSheet(id: model.id, name: name) }
        #if DEBUG
        .task { if PreviewServer.value("-previewPage") == "PhMcpOff" { leaving = true } }
        #endif
    }

    @ViewBuilder
    private func page(_ server: ConnectorServer) -> some View {
        NIGroup {
            Toggle(isOn: Binding(get: { model.isOn(server) }, set: { model.turn(on: $0) })) {
                NIRow(title: "\(own.name) can use it", detail: Text(server.host), minHeight: 56, line: false)
            }
            .toggleStyle(NISwitchStyle())
            if server.needsSignIn {
                Button { if let url = ConnectorsAPI.website("mcp/\(server.id)") { openURL(url) } } label: {
                    NIRow(title: "Sign in again", detail: Text("Its sign-in ran out. Opens the website"), minHeight: 56, line: false, trail: {
                        NIIcon("external-link", size: 18).foregroundStyle(NI.quiet)
                    })
                }
                .buttonStyle(.niPress)
            }
        }
        // The first card stands close under the top bar.
        .padding(.top, -24)
        if let problem = server.problem, !server.needsSignIn {
            note("The last time it was asked: \(problem)")
        }
        let reads = server.tools.filter(server.onlyReads), changes = server.tools.filter { !server.onlyReads($0) }
        if !reads.isEmpty { NIGroup("It can look things up") { ForEach(reads) { tool($0, server) } } }
        if !changes.isEmpty { NIGroup("It can change things") { ForEach(changes) { tool($0, server) } } }
        note(server.tools.isEmpty ? "It hasn’t listed any tools yet." : "Press one to change it. A new tool is blocked until you pick.")
        NIGroup(inset: 37) {
            Button { model.lookForTools() } label: {
                NIRow(title: "Look for new tools", minHeight: 56, line: false, lead: { NIIcon("refresh-cw", size: 20).foregroundStyle(NI.quiet) }) {
                    if model.looking { ProgressView() } else { NIChevron() }
                }
            }
            .buttonStyle(.niPress).disabled(model.looking)
            Button { leaving = true } label: {
                NIRow(title: "Disconnect", minHeight: 56, line: false, lead: { NIIcon("unplug", size: 20).foregroundStyle(NI.quiet) }) { NIChevron() }
            }
            .buttonStyle(.niPress)
        }
    }

    private func note(_ text: String) -> some View {
        Text(text).ni(.small).foregroundStyle(NI.quiet).padding(.horizontal, 16).padding(.top, 10)
    }

    private func tool(_ tool: ConnectorTool, _ server: ConnectorServer) -> some View {
        let now = model.permission(tool, of: server)
        return Menu {
            Picker(tool.title, selection: Binding(get: { now }, set: { if $0 != now || server.isNew(tool) { model.set(tool, to: $0) } })) {
                ForEach(ToolPermission.allCases.filter { $0 != .allow || server.canAlwaysAllow(tool) }, id: \.self) { Text($0.label).tag($0) }
            }
            .pickerStyle(.inline)
            if !server.canAlwaysAllow(tool) { Text("It can publish, schedule or delete for you, so it always asks.") }
        } label: {
            NIRow(title: tool.title, isNew: server.isNew(tool), minHeight: 56, line: false, trail: { Text(now.label) })
        }
        .buttonStyle(.niPress)
        .accessibilityHint("Changes what \(own.name) may do with it")
    }
}

private struct DisconnectSheet: View {
    let id: String
    let name: String
    @ObservedObject private var own = OwnAgent.shared
    @Environment(\.dismiss) private var dismiss
    @State private var leaving = false

    var body: some View {
        NISheet {
            Text("Disconnect \(name)?").font(.ni(20, .semibold)).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            Text("\(own.name) can’t use it after this, and what you picked for its tools is forgotten. What it already wrote down stays.")
                .ni(.body).foregroundStyle(NI.quiet).padding(.bottom, 16)
            HStack(spacing: 8) {
                Button("Keep it") { dismiss() }.buttonStyle(.niSecond)
                Button("Disconnect", action: disconnect).buttonStyle(.niPrimary)
            }
            .disabled(leaving)
        }
        .interactiveDismissDisabled(leaving)
    }

    private func disconnect() {
        leaving = true
        let here = AppRouter.shared.path
        Task {
            defer { leaving = false }
            do {
                try await ConnectorsAPI.disconnect(id)
                Toasts.shared.show("\(name) is disconnected")
                dismiss()
                AppRouter.shared.back(from: here)
            } catch { Toasts.shared.show(AppAPI.words(error)) }
        }
    }
}
