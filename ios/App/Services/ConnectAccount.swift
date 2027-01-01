import AuthenticationServices
import UIKit

/// Connects an outside account (mail, calendar) without leaving the app.
///
/// It is the desktop app's connect: the server hands the provider's code back sealed, to an address only
/// apps open, and exchanges it only for the signed-in person who holds the secret this connect started
/// with. iOS's sign-in sheet catches that address by itself, so no other app sees it.
@MainActor
final class ConnectAccount: NSObject, ObservableObject, ASWebAuthenticationPresentationContextProviding {
    enum Kind: String { case google, microsoft }

    struct Refused: LocalizedError {
        let errorDescription: String?
    }

    @Published private(set) var busy: Kind?
    private var sheet: ASWebAuthenticationSession?

    private struct Start: Decodable { let url: String; let state: String; let claimSecret: String? }
    private struct Claim: Decodable { let success: Bool; let email: String?; let error: String? }

    /// Mail, then the calendar of the same account: the server keeps them as two permissions.
    /// - Returns: the address that was connected, or nil when the person closed the sheet.
    func mailAndCalendar(_ kind: Kind) async throws -> String? {
        guard let email = try await connect(kind, "email") else { return nil }
        _ = try await connect(kind, "calendar", hint: email)
        return email
    }

    func connect(_ kind: Kind, _ capability: String, hint: String? = nil) async throws -> String? {
        guard let workspace = AppAPI.workspace else { throw AIBackendError.notAuthenticated }
        busy = kind
        defer { busy = nil }
        let start: Start = try await AppAPI.call("GET", "/api/oauth/\(kind.rawValue)/authorize", query: [
            "capability": capability, "source": "desktop", "workspace_id": workspace.uuidString.lowercased(), "login_hint": hint?.isEmpty == false ? hint : nil,
        ])
        guard let page = URL(string: start.url), let secret = start.claimSecret else { throw Refused(errorDescription: "Couldn’t start connecting.") }
        guard let back = try await open(page) else { return nil }
        let answer = Dictionary((URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") }) { first, _ in first }
        if answer["error"] == "access_denied" { return nil }
        guard answer["state"] == start.state, let sealed = answer["sealed"], !sealed.isEmpty else { throw Refused(errorDescription: "That didn’t connect. Try again.") }
        let claim: Claim = try await AppAPI.call("POST", "/api/oauth/\(kind.rawValue)/claim", body: ["sealed": sealed, "state": start.state, "claimSecret": secret])
        guard claim.success else { throw Refused(errorDescription: "That didn’t connect. Try again.") }
        return claim.email ?? ""
    }

    private func open(_ page: URL) async throws -> URL? {
        try await withCheckedThrowingContinuation { (waiting: CheckedContinuation<URL?, Error>) in
            // Answered once, whichever comes first.
            var left: CheckedContinuation<URL?, Error>? = waiting
            func finish(_ result: Result<URL?, Error>) { left?.resume(with: result); left = nil }
            let sheet = ASWebAuthenticationSession(url: page, callbackURLScheme: "dial8desktop") { url, error in
                if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin { finish(.success(nil)) }
                else if let error { finish(.failure(error)) }
                else { finish(.success(url)) }
            }
            sheet.presentationContextProvider = self
            self.sheet = sheet
            if !sheet.start() { finish(.failure(Refused(errorDescription: "The sign-in page didn’t open. Try again."))) }
        }
    }

    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? ASPresentationAnchor(windowScene: scenes[0])
        }
    }
}
