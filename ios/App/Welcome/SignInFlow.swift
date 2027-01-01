import Auth
import Supabase
import SwiftUI

/// Signing in: the first screen, and the pages behind it.
struct SignInFlow: View {
    enum Page: Hashable { case signUp, signIn, forgot, link(LinkMail) }
    @State var path: [Page] = []

    var body: some View {
        NavigationStack(path: $path) {
            WelcomePage(path: $path)
                .navigationDestination(for: Page.self) { page in
                    switch page {
                    case .signUp: SignUpPage(path: $path)
                    case .signIn: SignInPage(path: $path)
                    case .forgot: ForgotPage(path: $path)
                    case .link(let mail): LinkPage(mail: mail)
                    }
                }
        }
        .tint(NI.foreground)
        .toastHost()
    }
}

/// An email with a link in it, and how to send it once more.
struct LinkMail: Hashable {
    enum Kind { case signIn, confirm, password }
    let kind: Kind
    let email: String

    func send() async throws {
        switch kind {
        case .signIn, .password: try await SupabaseManager.shared.emailSignInLink(email)
        case .confirm: try await SupabaseManager.shared.resendConfirmation(email)
        }
    }
}

// MARK: - The first screen

private struct WelcomePage: View {
    @Binding var path: [SignInFlow.Page]
    @StateObject private var ways = SignInWays()

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                iOSAgentOrb(status: .resting, size: 148).frame(width: 220, height: 200)
                Text("Say what you need done").ni(.welcome).padding(.top, 30)
                Text("Your agent handles the mail, the calls and the follow-ups. You talk to it.")
                    .ni(.lead).foregroundStyle(NI.quiet).frame(maxWidth: 300).padding(.top, 14)
            }
            .multilineTextAlignment(.center)
            .foregroundStyle(NI.foreground)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 26)
            .padding(.bottom, 20)
        }
        .scrollBounceBehavior(.basedOnSize)
        .defaultScrollAnchor(.center, for: .alignment)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: 10) {
                if ways.apple { ProviderButton(.apple, words: "Continue with Apple").buttonStyle(.niPrimary) }
                ProviderButton(.google, words: "Continue with Google").buttonStyle(.niSecond)
                Button { path.append(.signUp) } label: { Label { Text("Continue with email") } icon: { NIIcon("mail", size: 19) } }
                    .buttonStyle(.niSecond)
                SignInFooter(quiet: "Free, with no card.", press: "I have an account") { path.append(.signIn) }
                #if DEVELOPMENT
                ServerChoice()
                #endif
            }
            .padding(.horizontal, 22)
            .padding(.bottom, 8)
            .background(NI.background)
        }
        .background(NI.background.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .task { await ways.load() }
    }
}

/// Which accounts the server takes. A way in that is switched off there isn't offered here.
@MainActor
private final class SignInWays: ObservableObject {
    @Published private(set) var apple = true

    func load() async {
        #if DEBUG
        if PreviewServer.on { return }
        #endif
        guard let ways = await SupabaseManager.shared.signInProviders() else { return }
        apple = ways["apple"] ?? true
    }
}

private struct ProviderButton: View {
    let provider: Provider
    let words: String

    init(_ provider: Provider, words: String) { self.provider = provider; self.words = words }

    var body: some View {
        Button {
            Task {
                do { try await SupabaseManager.shared.signInWithProvider(provider) }
                catch { Toasts.shared.show(AppAPI.words(error)) }
            }
        } label: {
            Label { Text(words) } icon: {
                Image(provider == .apple ? "brand-apple" : "brand-google").resizable().scaledToFit().frame(width: 19, height: 19)
            }
        }
        .accessibilityLabel(words)
    }
}

private struct SignInFooter: View {
    let quiet: String
    let press: String
    let action: () -> Void

    var body: some View {
        HStack(spacing: 4) {
            Text(quiet).ni(.small).foregroundStyle(NI.quiet)
            Button(action: action) { Text(press).ni(.smallMedium).foregroundStyle(NI.foreground).frame(minHeight: 44) }.buttonStyle(.niPress)
        }
        .frame(maxWidth: .infinity)
    }
}

#if DEVELOPMENT
/// Which server the app talks to. Development builds only.
private struct ServerChoice: View {
    @ObservedObject private var account = SupabaseManager.shared
    @State private var choosing = false

    var body: some View {
        Button { choosing = true } label: { Text(account.activeEnvironment.description).ni(.caption).foregroundStyle(NI.quiet) }
            .confirmationDialog("Which server?", isPresented: $choosing) {
                Button("Development") { change(.development) }
                Button("Production") { change(.production) }
            }
    }

    private func change(_ environment: SupabaseConfig.Environment) {
        guard account.activeEnvironment != environment else { return }
        Task { await account.switchEnvironment(environment) }
    }
}
#endif

// MARK: - With an email address

/// The frame of the pages behind the first one: back, the agent's face, a title, and what is under it.
private struct SignInFrame<Content: View, Foot: View>: View {
    let title: String
    var detail: String?
    var face: iOSAgentOrb.Status = .resting
    @ViewBuilder var content: Content
    @ViewBuilder var foot: Foot

    var body: some View {
        NIPageFrame(leading: .back) { iOSAgentOrb(status: face, size: 40).frame(width: 52, height: 48) } trailing: { EmptyView() } content: {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(title).ni(.title).padding(.top, 14).accessibilityAddTraits(.isHeader)
                    if let detail { Text(detail).ni(.sub).foregroundStyle(NI.quiet).padding(.top, 4) }
                    content
                }
                .foregroundStyle(NI.foreground)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.bottom, 20)
            }
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom) { foot.padding(.bottom, 8) }
        }
    }
}

private struct EmailField: View {
    @Binding var email: String

    var body: some View {
        NIField(label: "Email", text: $email)
            .textContentType(.username)
            .keyboardType(.emailAddress)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
    }
}

private struct Problem: View {
    let words: String?
    /// Right under the field it is about.
    var near = false
    var body: some View {
        if let words { Text(words).ni(.small).foregroundStyle(NI.Ink.red).padding(.top, near ? 8 : 12) }
    }
}

private struct SignUpPage: View {
    @Binding var path: [SignInFlow.Page]
    @State private var email = ""
    @State private var password = ""
    @State private var problem: String?
    @State private var busy = false

    var body: some View {
        SignInFrame(title: "Create your account", detail: "Free, with no card.") {
            EmailField(email: $email).padding(.top, 24)
            NIField(label: "Password", text: $password, secure: true).textContentType(.newPassword).padding(.top, 12)
            Text("8 characters or more.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 6)
            Problem(words: problem)
            Button("Create account", action: create).buttonStyle(.niPrimary).padding(.top, 22)
                .disabled(busy || !email.contains("@") || password.count < 8)
        } foot: {
            SignInFooter(quiet: "Already have an account?", press: "Sign in") { path = [.signIn] }
        }
    }

    private func create() {
        busy = true
        problem = nil
        let address = email.trimmingCharacters(in: .whitespaces)
        Task {
            do {
                try await SupabaseManager.shared.signUpWithEmail(email: address, password: password)
                // Signed in at once where the server doesn't ask for a confirmation; else the link is in the mail.
                if !SupabaseManager.shared.isAuthenticated { path.append(.link(LinkMail(kind: .confirm, email: address))) }
            } catch { problem = AppAPI.words(error) }
            busy = false
        }
    }
}

private struct SignInPage: View {
    @Binding var path: [SignInFlow.Page]
    @StateObject private var ways = SignInWays()
    @State private var email = ""
    @State private var password = ""
    @State private var problem: String?
    @State private var busy = false

    init(path: Binding<[SignInFlow.Page]>) {
        _path = path
        #if DEBUG
        if PreviewServer.value("-previewPage") == "PhSignInWrong" {
            _email = State(initialValue: "alex@fernhillflowers.example")
            _password = State(initialValue: "tulips26")
            _problem = State(initialValue: "That password isn’t right. Try again, or get a link by email.")
        }
        #endif
    }

    private var address: String { email.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        SignInFrame(title: "Welcome back") {
            EmailField(email: $email).padding(.top, 24)
            NIField(label: "Password", text: $password, prompt: "Your password", secure: true).textContentType(.password).padding(.top, 12)
            Problem(words: problem, near: true)
            HStack {
                Spacer()
                Button { path.append(.forgot) } label: { Text("Forgot password?").ni(.smallMedium).frame(minHeight: 44) }.buttonStyle(.niPress)
            }
            VStack(spacing: 10) {
                Button("Sign in") { run { try await SupabaseManager.shared.signInWithEmail(email: address, password: password) } }
                    .buttonStyle(.niPrimary).disabled(busy || !email.contains("@") || password.isEmpty)
                Button("Email me a link instead") {
                    run {
                        let mail = LinkMail(kind: .signIn, email: address)
                        try await mail.send()
                        path.append(.link(mail))
                    }
                }
                .buttonStyle(.niSecond).disabled(busy || !email.contains("@"))
            }
            .padding(.top, 6)
            Text("or").ni(.small).foregroundStyle(NI.quiet).frame(maxWidth: .infinity).padding(.top, 26).padding(.bottom, 14)
            HStack(spacing: 8) {
                if ways.apple { ProviderButton(.apple, words: "Apple").buttonStyle(.niSecond) }
                ProviderButton(.google, words: "Google").buttonStyle(.niSecond)
            }
        } foot: {
            SignInFooter(quiet: "New here?", press: "Create an account") { path = [.signUp] }
        }
        .task { await ways.load() }
    }

    private func run(_ work: @escaping @MainActor () async throws -> Void) {
        busy = true
        problem = nil
        Task {
            do { try await work() } catch {
                let words = AppAPI.words(error)
                problem = words.localizedCaseInsensitiveContains("invalid login") ? "That password isn’t right. Try again, or get a link by email." : words
            }
            busy = false
        }
    }
}

/// The link signs the person in on this phone, and the app then asks for the new password. A reset link
/// itself only works in the browser that asked for it, so one asked for here would fail.
private struct ForgotPage: View {
    @Binding var path: [SignInFlow.Page]
    @State private var email = ""
    @State private var problem: String?
    @State private var busy = false

    var body: some View {
        SignInFrame(title: "Pick a new password", detail: "We’ll email you a link for it.") {
            EmailField(email: $email).padding(.top, 24)
            Problem(words: problem)
            Button("Email me the link") {
                busy = true
                problem = nil
                let mail = LinkMail(kind: .password, email: email.trimmingCharacters(in: .whitespaces))
                Task {
                    do {
                        try await mail.send()
                        NewPassword.wanted = Date()
                        path.append(.link(mail))
                    } catch { problem = AppAPI.words(error) }
                    busy = false
                }
            }
            .buttonStyle(.niPrimary).padding(.top, 22).disabled(busy || !email.contains("@"))
        } foot: { EmptyView() }
    }
}

private struct LinkPage: View {
    let mail: LinkMail
    @State private var sending = false

    var body: some View {
        SignInFrame(title: "Check your email", face: .working) {
            Text("We sent a link to \(mail.email). Open it on this phone and you’re in.").ni(.lead).padding(.top, 10)
            VStack(spacing: 10) {
                Button("Open Mail") { UIApplication.shared.open(URL(string: "message://")!) }.buttonStyle(.niPrimary)
                Button("Send it again") {
                    sending = true
                    Task {
                        do { try await mail.send(); Toasts.shared.show("Sent again. Check your junk mail too.") }
                        catch { Toasts.shared.show(AppAPI.words(error)) }
                        sending = false
                    }
                }
                .buttonStyle(.niSecond).disabled(sending)
            }
            .padding(.top, 26)
        } foot: { EmptyView() }
    }
}

// MARK: - A new password

/// Shown once after the link from "Forgot password?" signed the person in.
struct NewPassword: View {
    private static let key = "ni.new.password.wanted"
    /// When the link was asked for. An old wish is dropped: the link in the mail has run out by then.
    static var wanted: Date? {
        get { (UserDefaults.standard.object(forKey: key) as? Date).flatMap { $0.timeIntervalSinceNow > -86_400 ? $0 : nil } }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }

    @Environment(\.dismiss) private var dismiss
    @State private var password = ""
    @State private var problem: String?
    @State private var busy = false

    var body: some View {
        NISheet {
            Text("Pick a new password").ni(.title)
            NIField(label: "Password", text: $password, secure: true).textContentType(.newPassword).padding(.top, 20)
            Text("8 characters or more.").ni(.small).foregroundStyle(NI.quiet).padding(.top, 6)
            Problem(words: problem)
            Button("Save") {
                busy = true
                problem = nil
                Task {
                    do {
                        try await SupabaseManager.shared.client.auth.update(user: UserAttributes(password: password))
                        Toasts.shared.show("Your new password is saved.")
                        dismiss()
                    } catch { problem = AppAPI.words(error) }
                    busy = false
                }
            }
            .buttonStyle(.niPrimary).padding(.top, 22).disabled(busy || password.count < 8)
        }
        .onAppear { Self.wanted = nil }
    }
}
