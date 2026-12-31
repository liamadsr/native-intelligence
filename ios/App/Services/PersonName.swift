import Foundation
import Supabase

@MainActor
extension SupabaseManager {
    /// What to call the person: their name in this space, the name on their account, or the start of their address.
    var personName: String {
        #if DEBUG
        if PreviewServer.on { return PreviewServer.person }
        #endif
        let account = currentUser?.userMetadata["full_name"]?.stringValue ?? currentUser?.userMetadata["name"]?.stringValue
        let names = [WorkspaceService.shared.activeMember?.displayName, account, currentUser?.email?.split(separator: "@").first.map(String.init)]
        return names.compactMap { $0?.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty } ?? "You"
    }
}
