import Supabase
import SwiftUI

/// The person: their name, their address, their plan.
struct MePage: View {
    @ObservedObject private var account = SupabaseManager.shared
    @StateObject private var plan = KeptLoad { try await SettingsAPI.billing() }
    @State private var name = SupabaseManager.shared.personName
    @State private var saving = false
    @ObservedObject private var workspace = WorkspaceService.shared
    @State private var switching = false
    @State private var leaving = false

    private var space: String? {
        #if DEBUG
        if PreviewServer.on { return "Fernhill Flower Shop" }
        #endif
        return workspace.workspaces.count > 1 ? workspace.activeWorkspace?.name ?? "Pick a workspace" : nil
    }

    static var email: String {
        #if DEBUG
        if PreviewServer.on { return "alex@fernhillflowers.example" }
        #endif
        return SupabaseManager.shared.currentUser?.email ?? ""
    }

    var body: some View {
        NIPage("You", refresh: { await plan.refresh() }) {
            NIAvatar(name: name, size: 84).frame(maxWidth: .infinity).padding(.top, 14).padding(.bottom, 10)
            NIField(label: "Name", text: $name).textContentType(.name).padding(.top, 12)
            VStack(alignment: .leading, spacing: 6) {
                Text("Email").ni(.smallMedium)
                Text(Self.email).font(.ni(17)).foregroundStyle(NI.quiet).lineLimit(1).truncationMode(.middle)
                    .padding(.horizontal, 16).frame(maxWidth: .infinity, minHeight: 52, alignment: .leading)
                    .background(NI.muted, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            }
            .accessibilityElement(children: .combine)
            .padding(.top, 12)
            Button("Save", action: save).buttonStyle(.niPrimary).disabled(saving).padding(.top, 16).padding(.bottom, 8)
            NIListHead("Your plan")
            KeptContent(plan) { NIRow(title: $0.name, detail: Text("Change it on your computer")) }
            if let space {
                NIListHead("Workspace")
                SettingRow(title: space, value: "Change") { switching = true }
            }
            Button { leaving = true } label: { NIRow(title: "Sign out") { NIIcon("log-out", size: 22) } }
                .buttonStyle(.niPress).padding(.top, 18)
        }
        .sheet(isPresented: $switching) { SpacesSheet() }
        .sheet(isPresented: $leaving) { SignOutSheet() }
        #if DEBUG
        .task {
            if PreviewServer.value("-previewPage") == "PhSignOut" { leaving = true }
            if PreviewServer.value("-previewPage") == "PhSpacesMe" { switching = true }
        }
        #endif
    }

    private func save() {
        let new = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !new.isEmpty else { return Toasts.shared.show("Write your name first.") }
        #if DEBUG
        if PreviewServer.on { return Toasts.shared.show("Saved") }
        #endif
        saving = true
        Task {
            defer { saving = false }
            do {
                let user = try await account.client.auth.update(user: UserAttributes(data: ["full_name": .string(new)]))
                // The name others see is on each membership; the website changes both together.
                try await account.client.from("member").update(["display_name": new]).eq("user_id", value: user.id.uuidString.lowercased()).execute()
                _ = try? await WorkspaceService.shared.bootstrap()
                Toasts.shared.show("Saved")
                AppRouter.shared.back()
            } catch { Toasts.shared.show(AppAPI.words(error)) }
        }
    }
}
