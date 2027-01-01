import Supabase
import SwiftUI

/// The agent's browser as the phone sees it: whether it is at work, who drives, and the live picture.
/// It listens where the website does. Only the person, or the agent asking for it to be seen, wakes a
/// browser that is asleep.
@MainActor
final class BrowserWatch: ObservableObject {
    static let shared = BrowserWatch()

    enum Picture: Equatable { case off, waking, connecting, live, asleep, failed(String) }

    /// The card that asks the person to sign in somewhere.
    struct SignIn: Equatable { let card: String; let site: String }

    @Published private(set) var place = BrowserPlace()
    @Published private(set) var picture: Picture = .off
    /// Taking over or handing back is on its way.
    @Published private(set) var turning = false
    /// The site the person is signing in to now, until they hand the browser back.
    @Published private(set) var signingIn: SignIn?
    /// Where the small window was dragged to.
    @Published var spot = BrowserSpot()
    /// The full page is in front.
    @Published private(set) var fullShowing = false

    let screen = BrowserScreen()

    var driving: Bool { place.state.driving }
    /// A sign-in that waits for the person.
    var asked: SignIn? { NeedsYou.shared.items.lazy.compactMap { item in item.site.map { SignIn(card: item.id, site: $0) } }.first }

    private var person: UUID?
    private var space: UUID?
    private var channel: RealtimeChannelV2?
    private var ears: [RealtimeSubscription] = []
    private var away = false
    /// A sign-in that starts as soon as the browser is awake.
    private var waiting: SignIn?
    private var failures = 0
    /// Counts up with every look at the server and every take over, so an older answer never undoes a newer one.
    private var asks = 0
    /// Counts up with every connection, and when one is let go.
    private var turn = 0
    private var connecting: Task<Void, Never>?
    private var leaving: Task<Void, Never>?
    private var previewing: Bool {
        #if DEBUG
        PreviewServer.on
        #else
        false
        #endif
    }

    private init() {
        screen.said = { [weak self] in self?.heard($0) }
        let center = NotificationCenter.default
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.slept() }
        }
        center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.woke() }
        }
    }

    // MARK: - Listening

    /// Runs while the app is up: joins the person's topic, and looks in now and then while the browser shows.
    func keep() async {
        guard !previewing else { return }
        while !Task.isCancelled {
            await join()
            await refresh()
            // The rings say when something changes; this is for one that was missed, and it keeps a browser that is watched awake.
            // On a cold launch the space isn't known yet.
            try? await Task.sleep(for: .seconds(AppAPI.workspace == nil ? 2 : place.window == .none ? 300 : 30))
        }
    }

    private func join() async {
        guard let id = SupabaseManager.shared.currentUser?.id else { return }
        if person == id, channel?.status == .subscribed || channel?.status == .subscribing { return }
        await leave()
        person = id
        let channel = SupabaseManager.shared.client.channel(BrowserPlace.topic(person: id)) {
            $0.isPrivate = true
            $0.broadcast.receiveOwnBroadcasts = false
        }
        ears = BrowserPlace.Ring.allCases.map { ring in
            channel.onBroadcast(event: ring.rawValue) { [weak self] json in
                let named = (json["payload"]?.value as? [String: Any])?["workspaceId"] as? String
                Task { @MainActor in await self?.rang(ring, in: named) }
            }
        }
        self.channel = channel
        try? await channel.subscribeWithError()
    }

    private func leave() async {
        ears.forEach { $0.cancel() }
        ears = []
        let old = channel
        channel = nil
        person = nil
        if let old { await SupabaseManager.shared.client.removeChannel(old) }
    }

    private func rang(_ ring: BrowserPlace.Ring, in named: String?) async {
        guard BrowserPlace.isHere(named, space: AppAPI.workspace) else { return }
        switch ring {
        case .show:
            place.asked()
            settle(wake: true)
        case .hide:
            place.hidden()
            settle()
        case .down:
            place.down()
            signingIn = nil
            settle()
        case .changed, .driver, .up:
            await refresh()
            // A job that stopped at a sign-in page has just put its card up.
            if ring == .changed, !place.state.busy { await NeedsYou.shared.refresh() }
        }
    }

    private struct Live: Decodable {
        let exists: Bool?
        let status: String?
        let driver: String?
        let busy: Bool?
    }

    func refresh() async {
        guard !previewing, let space = AppAPI.workspace else { return }
        self.space = space
        asks += 1
        let mine = asks
        guard let live: Live = try? await AppAPI.call("GET", "/api/account/browser/live", in: space), space == AppAPI.workspace, !turning, mine == asks else { return }
        take(BrowserState(status: live.exists == true ? live.status.flatMap(BrowserState.Status.init) ?? .none : .none, busy: live.busy == true, driving: live.driver == "person"))
    }

    private func take(_ state: BrowserState) {
        let drove = driving
        place.now(state)
        if !driving { signingIn = nil }
        // Taken or handed back somewhere else: this pass is for the other way.
        fill()
        if drove != driving, picture != .off { connect(wake: false) }
        settle()
    }

    // MARK: - Showing

    /// The picture is on while somebody can see it, and the window goes by itself once it is of no use.
    private func settle(wake: Bool = false) {
        let seen = (fullShowing || place.window == .small) && !away
        if !seen { letGo() } else if picture == .off || (picture == .asleep && (wake || place.state.status == .running)) { connect(wake: wake) }
        if place.mayLeave, !fullShowing, asked == nil {
            guard leaving == nil else { return }
            leaving = Task { [weak self] in
                try? await Task.sleep(for: .seconds(BrowserPlace.linger))
                guard !Task.isCancelled, let self else { return }
                leaving = nil
                if !fullShowing, asked == nil { place.left() }
                settle()
            }
        } else {
            leaving?.cancel()
            leaving = nil
        }
    }

    /// The person wants to see it: pressed the window, the line, or a card.
    func open() {
        place.shown()
        let router = AppRouter.shared
        if let at = router.path.lastIndex(of: .browser) { router.path.removeSubrange((at + 1)...) } else { router.open(.browser) }
    }

    /// Back to small, from the line.
    func show() {
        place.shown()
        settle(wake: true)
    }

    func pageShown(_ on: Bool) {
        guard fullShowing != on else { return }
        fullShowing = on
        if on { place.shown() } else { waiting = nil }
        fill()
        // Coming to the page is asking for it, so it may be woken.
        settle(wake: on)
    }

    /// The x. The agent goes on; what the person was driving goes back to it first.
    func putAway() async {
        if driving, !(await handBack()) { return }
        place.putAway()
        if AppRouter.shared.path.last == .browser { AppRouter.shared.back() }
        settle()
    }

    func wake() {
        failures = 0
        connect(wake: true)
    }

    // MARK: - Driving

    /// Opens the browser for the person to sign in, and gives it to them once it is awake.
    func signIn(_ card: SignIn) async {
        open()
        if place.state.status == .running { await takeOver(for: card) } else { waiting = card; settle(wake: true) }
    }

    private struct Driver: Decodable { let driver: String? }

    /// - Parameter signIn: the card it is for. Handing the browser back answers it.
    func takeOver(for signIn: SignIn? = nil) async {
        guard !turning else { return }
        if driving { signingIn = signIn; return }
        signingIn = signIn
        if !(await turn(to: true)) { signingIn = nil }
    }

    /// Whether it went back. Until it has, the person still drives.
    @discardableResult func handBack() async -> Bool {
        guard !turning else { return false }
        let signedIn = signingIn
        guard await turn(to: false) else { return false }
        signingIn = nil
        if let signedIn {
            // Once, and only while it still waits: the yes sends the agent on.
            await NeedsYou.shared.refresh()
            if NeedsYou.shared.items.contains(where: { $0.id == signedIn.card }) {
                do { try await NeedsYou.shared.answer(signedIn.card, .accept) } catch { Toasts.shared.show(AppAPI.words(error)) }
            }
        }
        return true
    }

    private func turn(to person: Bool) async -> Bool {
        guard let space = AppAPI.workspace else { return false }
        turning = true
        defer { turning = false; asks += 1 }
        do {
            let _: Driver = try await AppAPI.call("POST", "/api/account/browser/driver", body: ["driver": person ? "person" : "agent"], in: space)
        } catch {
            if space == AppAPI.workspace { Toasts.shared.show(AppAPI.words(error)) }
            return false
        }
        guard space == AppAPI.workspace else {
            // They have gone to another space meanwhile: nobody drives there.
            if person { giveBack(in: space) }
            return false
        }
        var state = place.state
        state.status = .running
        state.driving = person
        place.now(state)
        fill()
        if !previewing { connect(wake: false) }
        return true
    }

    private func fill() { screen.fill(driving && fullShowing, middle: signingIn != nil) }

    // MARK: - The picture

    private struct Pass: Decodable {
        let state: String
        let token: String?
        let viewerUrl: String?
        let control: Bool?
    }

    private func connect(wake: Bool) {
        guard !previewing, !away, let space = AppAPI.workspace else { return }
        turn += 1
        let mine = turn
        connecting?.cancel()
        picture = wake && !place.state.isUp ? .waking : .connecting
        connecting = Task {
            do {
                let pass: Pass = try await AppAPI.call("POST", "/api/account/browser/live", body: ["mode": "view", "wake": wake], in: space)
                guard mine == turn, space == AppAPI.workspace else { return }
                guard pass.state == "running" else { picture = .asleep; screen.close(); return }
                guard let ticket = BrowserTicket(viewer: pass.viewerUrl, token: pass.token, control: pass.control) else {
                    picture = .failed(BrowserRetry.unreachable)
                    return
                }
                fill()
                screen.open(ticket)
                watchStart(mine)
                // It may have been woken just now.
                if wake { await refresh() }
            } catch {
                guard mine == turn, !Task.isCancelled else { return }
                // The website said why. Whether to try again is the person's call.
                picture = .failed(AppAPI.words(error))
                screen.close()
            }
        }
    }

    /// A connection that says nothing at all counts as one that failed.
    private func watchStart(_ mine: Int) {
        Task {
            try? await Task.sleep(for: .seconds(20))
            if mine == turn, picture == .waking || picture == .connecting { heard(.closed(0)) }
        }
    }

    private func heard(_ word: BrowserScreen.Word) {
        guard picture != .off else { return }
        switch word {
        case .live:
            failures = 0
            picture = .live
            stayUp()
            if let card = waiting { waiting = nil; Task { await takeOver(for: card) } }
        case .noViewer:
            picture = .failed("The live picture could not load.")
        case .closed(let code):
            switch BrowserRetry.after(code: code, failures: failures) {
            case .stop(let why): picture = .failed(why)
            case .again(let wait):
                failures += 1
                picture = .connecting
                turn += 1
                let mine = turn
                connecting?.cancel()
                connecting = Task {
                    try? await Task.sleep(for: .seconds(wait))
                    guard !Task.isCancelled, mine == turn else { return }
                    connect(wake: false)
                }
            }
        }
    }

    /// The browser goes to sleep when nobody has used it for a while: watching counts.
    private func stayUp() {
        let mine = turn
        Task {
            while mine == turn, picture == .live {
                let _: AppAPI.Done? = try? await AppAPI.call("POST", "/api/account/browser/live/ping", body: [:])
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }

    private func letGo() {
        guard picture != .off else { return }
        turn += 1
        connecting?.cancel()
        failures = 0
        picture = .off
        screen.close()
    }

    /// Behind another app the picture stops. The person goes on driving: they may be off to copy a password.
    private func slept() {
        away = true
        settle()
    }

    private func woke() {
        away = false
        guard !previewing else { return }
        Task { await join(); await refresh(); settle() }
    }

    // MARK: - Another space, or nobody

    /// While the session can still say so: what the person drives goes back to the agent.
    func signingOut() async {
        guard driving, let space, !previewing else { return }
        let _: Driver? = try? await AppAPI.call("POST", "/api/account/browser/driver", body: ["driver": "agent"], in: space)
    }

    func forget(signedOut: Bool) {
        // What the person drove in the space they leave goes back to its agent.
        if !signedOut, driving, let space, !previewing { giveBack(in: space) }
        waiting = nil
        leaving?.cancel()
        leaving = nil
        place = BrowserPlace()
        signingIn = nil
        spot = BrowserSpot()
        fullShowing = false
        space = nil
        letGo()
        if signedOut { Task { await leave() } } else { Task { await refresh() } }
    }

    private func giveBack(in space: UUID) {
        Task { let _: Driver? = try? await AppAPI.call("POST", "/api/account/browser/driver", body: ["driver": "agent"], in: space) }
    }

    #if DEBUG
    func setPreview(_ state: BrowserState, window: BrowserPlace.Window, signIn: SignIn? = nil, page: String) {
        place = BrowserPlace()
        place.now(state)
        if window == .away { place.putAway() }
        signingIn = signIn
        picture = .live
        screen.showPreview(page)
    }
    #endif
}
