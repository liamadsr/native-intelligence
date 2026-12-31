import SwiftUI

struct iOSRootView: View {
    @StateObject private var supabaseManager = SupabaseManager.shared
    @ObservedObject private var calls = TeamCallCenter.shared

    var body: some View {
        Group {
            if !supabaseManager.hasCheckedInitialSession {
                NI.background.ignoresSafeArea()
            } else if supabaseManager.isAuthenticated {
                AppShell()
            } else {
                SignInFlow()
            }
        }
        .teamCallPages(calls)
        .onReceive(NotificationCenter.default.publisher(for: .userSignedOut).receive(on: DispatchQueue.main)) { _ in AppRouter.shared.forget(signedOut: true) }
        // At once: what opens in the new space comes right after.
        .onReceive(NotificationCenter.default.publisher(for: .workspaceDidChange)) { _ in AppRouter.shared.forget(signedOut: false) }
    }
}
