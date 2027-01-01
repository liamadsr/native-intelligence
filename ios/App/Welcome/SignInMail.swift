import Foundation
import Supabase

@MainActor
extension SupabaseManager {
    /// The page every sign-in email and provider comes back to; it hands the code to the app.
    private var comeBack: URL { EveChatAPI.appBaseURL.appending(path: "welcome") }

    /// A link that signs in on this phone. Only for someone who has an account.
    func emailSignInLink(_ email: String) async throws {
        try await client.auth.signInWithOTP(email: email, redirectTo: comeBack, shouldCreateUser: false)
    }

    func resendConfirmation(_ email: String) async throws {
        try await client.auth.resend(email: email, type: .signup, emailRedirectTo: comeBack)
    }

    /// The outside accounts this server lets people sign in with, by name.
    func signInProviders() async -> [String: Bool]? {
        struct Settings: Decodable { let external: [String: Bool] }
        var request = URLRequest(url: URL(string: activeEnvironment.projectURL)!.appending(path: "auth/v1/settings"))
        request.setValue(activeEnvironment.anonPublicKey, forHTTPHeaderField: "apikey")
        request.timeoutInterval = 8
        guard let (data, _) = try? await URLSession.shared.data(for: request) else { return nil }
        return try? JSONDecoder().decode(Settings.self, from: data).external
    }
}
