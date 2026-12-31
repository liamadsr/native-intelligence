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
    }
}
