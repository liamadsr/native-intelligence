import Foundation

// MARK: - Website

struct KeptSite: Decodable {
    let site: Site?
    let canChange: Bool?
    let forms: [Form]?
    let change: Change?
    let changed: [Changed]?
    /// The one form of a website connected the earlier way.
    let older: Older?
    /// Why the last change didn't work.
    let failed: String?

    struct Older: Decodable { let name: String?; let thisMonth: Int? }
    struct Site: Decodable { let url: String?; let host: String? }
    struct Form: Decodable, Identifiable {
        let id: String
        let name: String?
        let state: String?
        let thisMonth: Int?
        let lost: Int?
        let gone: Bool?
    }
    struct Change: Decodable, Identifiable {
        let id: String
        let state: String?
        let card: String?
        let now: String?
        let next: String?
        let previewUrl: String?
        let warn: String?
        var waits: Bool { state == "awaiting_yes" }
    }
    struct Changed: Decodable, Identifiable {
        let id: String
        let at: String?
        let title: String?
        let undo: Bool?
        var date: Date? { AppAPI.date(at) }
    }

    var sent: Int { (forms ?? []).compactMap(\.thisMonth).reduce(older?.thisMonth ?? 0, +) }
}

/// A number the reports give as a number, or as words.
struct LooseNumber: Decodable {
    let value: Double
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        value = (try? c.decode(Double.self)) ?? (try? c.decode(String.self)).flatMap(Double.init) ?? 0
    }
}

struct SiteVisits {
    let visits: Int?
    let pages: [(path: String, views: Int)]
}

// MARK: - Outreach

struct EmailRound: Decodable, Identifiable {
    let id: String
    let name: String
    let status: String?
    let enrollmentCounts: Counts?
    struct Counts: Decodable { let total: Int?; let active: Int?; let replied: Int? }
}

struct EmailRoundFull: Decodable {
    let sequence: EmailRound
    let steps: [Step]?
    let enrollments: [Person]?

    struct Step: Decodable, Identifiable {
        let id: String
        let stepOrder: Int?
        let subject: String?
        let body: String?
        let isActive: Bool?
        let counts: Sent?
        struct Sent: Decodable { let sent: Int? }
    }
    struct Person: Decodable, Identifiable {
        let id: String
        let contactId: String?
        let contactEmail: String?
        let status: String?
        let exitReason: String?
        let currentStepOrder: Int?
        let updatedAt: String?
        let contact: Contact?
        /// Their own words in place of the round's, by step.
        let overrides: [String: Own]?
        struct Own: Decodable { let subject: String?; let body: String? }
        struct Contact: Decodable { let fullName: String? }
        var name: String { contact?.fullName.flatMap { $0.isEmpty ? nil : $0 } ?? contactEmail ?? "Someone" }
        var written: Bool { (currentStepOrder ?? 0) > 0 }
    }

    var emails: [Step] { (steps ?? []).filter { $0.isActive != false }.sorted { ($0.stepOrder ?? 0) < ($1.stepOrder ?? 0) } }
    var people: [Person] { (enrollments ?? []).filter { $0.exitReason != "removed" } }
    /// Who starting it writes to.
    var waiting: Int { people.filter { $0.status == "active" }.count }
    /// People who get words of their own.
    var withOwnWords: Int { people.filter { $0.status == "active" && $0.overrides?.isEmpty == false }.count }
    /// Everything a yes to starting it is a yes to.
    var agreed: [String] {
        emails.map { "\($0.id)\u{1}\($0.subject ?? "")\u{1}\($0.body ?? "")" } + people.filter { $0.status == "active" }.map { one in
            "\(one.id)\u{1}\(one.contactEmail ?? "")" + (one.overrides ?? [:]).sorted { $0.key < $1.key }.map { "\u{1}\($0.key)\($0.value.subject ?? "")\u{1}\($0.value.body ?? "")" }.joined()
        }.sorted()
    }
    var progress: String { "\(people.filter(\.written).count) of \(people.count) written to" }
    var answered: Int { people.filter { $0.exitReason == "replied" }.count }
}

struct OutreachNow {
    var going: [EmailRoundFull]
    var waiting: [EmailRoundFull]
    var other: [EmailRound]
    var lists: [PeopleList]
}

struct PeopleList: Decodable, Identifiable {
    let id: String
    let name: String
    let entryCounts: Counts?
    struct Counts: Decodable { let total: Int?; let dismissed: Int?; let saved: Int? }
    var line: String {
        let found = max(0, (entryCounts?.total ?? 0) - (entryCounts?.dismissed ?? 0))
        return found == 0 ? "Nobody found yet" : "\(found) people and companies, \(entryCounts?.saved ?? 0) kept"
    }
}

struct FoundEntry: Decodable, Identifiable {
    let id: String
    let candidate: Candidate?
    let stage: String?
    let fitRationale: String?
    struct Candidate: Decodable { let name: String?; let email: String?; let title: String?; let companyName: String?; let oneLiner: String?; let domain: String? }
    var line: String { [candidate?.title, candidate?.companyName].compactMap { $0 }.joined(separator: ", ").nonEmpty ?? candidate?.oneLiner ?? candidate?.domain ?? fitRationale ?? "" }
}

extension String {
    fileprivate var nonEmpty: String? { isEmpty ? nil : self }
}

// MARK: - SEO

struct RankTracker: Decodable, Identifiable {
    let id: String
    let domain: String?
    let skipMessage: String?
    let lastCheckedAt: String?
    let latestRun: Run?
    struct Run: Decodable { let status: String? }
    var checking: Bool { ["queued", "running"].contains(latestRun?.status) }
}

struct RankWord: Decodable, Identifiable {
    let id: String
    let keyword: String
    let pinned: Bool?
    let desktop: Spot?
    let mobile: Spot?
    struct Spot: Decodable { let status: String?; let position: Int?; let previousPosition: Int?; let movement: String?; let checkedAt: String? }
    /// What people on phones see, when it is followed there.
    var spot: Spot? { mobile ?? desktop }

    var line: String {
        guard let spot, spot.status != "not_checked" else { return "Not checked yet" }
        switch (spot.position, spot.previousPosition) {
        case (nil, nil): return "Not in the results"
        case (nil, let before?): return "Not in the results. It was \(GrowRules.place(before))."
        case (_, nil): return spot.movement == "new" ? "New in the results" : "The first check"
        case (let now?, let before?):
            return now == before ? "Same as last time" : "It was \(GrowRules.place(before)) last time"
        }
    }
}

struct RankPoint: Decodable, Identifiable {
    let runId: String
    let checkedAt: String?
    let position: Int?
    var id: String { runId }
}

struct SiteCheck: Decodable {
    let id: String
    let status: String?
}

struct SiteIssue: Decodable, Identifiable {
    let type: String
    let severity: String?
    let title: String?
    let explanation: String?
    let howToFix: String?
    let count: Int?
    var id: String { type }
}

struct SeoNow {
    let configured: Bool
    let tracker: RankTracker?
    let words: [RankWord]
    let audit: String?
    let issues: [SiteIssue]
    let issuesMissing: Bool
    /// Other websites followed, which this page doesn't show.
    let others: Int
}

@MainActor
enum GrowAPI {
    // MARK: Website

    static func site() async throws -> KeptSite { try await AppAPI.call("GET", "/api/account/website/keep") }

    static func undo(_ change: String) async throws {
        let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/website/keep", body: ["do": "undo", "change": change])
    }

    private struct Google: Decodable { let analytics: Source?; struct Source: Decodable { let state: String? } }
    private struct Report: Decodable {
        let rows: [Row]?
        struct Row: Decodable { let pagePath: String?; let screenPageViews: LooseNumber?; let sessions: LooseNumber? }
    }

    /// This month's visits, when Google Analytics is connected; nil when it isn't.
    static func visits() async -> SiteVisits? {
        guard let google: Google = try? await AppAPI.call("GET", "/api/account/seo/google/status"), google.analytics?.state == "ready" else { return nil }
        let start = Calendar.current.dateInterval(of: .month, for: .now)?.start ?? .now
        func day(_ date: Date) -> String { date.formatted(.iso8601.year().month().day().dateSeparator(.dash)) }
        let dates: [String: Any] = ["channel": "all", "start_date": day(start), "end_date": day(.now)]
        async let sources: Report? = try? AppAPI.call("POST", "/api/account/seo/google/analytics/report", body: dates.merging(["report": "traffic_acquisition", "limit": 100]) { $1 })
        async let pages: Report? = try? AppAPI.call("POST", "/api/account/seo/google/analytics/report", body: dates.merging(["report": "page_performance", "limit": 10]) { $1 })
        let (from, seen) = await (sources, pages)
        let counts = (from?.rows ?? []).compactMap { $0.sessions?.value }
        return SiteVisits(visits: counts.isEmpty ? nil : Int(counts.reduce(0, +)),
                          pages: (seen?.rows ?? []).compactMap { row in row.pagePath.map { ($0, Int(row.screenPageViews?.value ?? 0)) } })
    }

    // MARK: Outreach

    private struct Rounds: Decodable { let sequences: [EmailRound] }
    private struct Lists: Decodable { let lists: [PeopleList] }
    private struct Entries: Decodable { let entries: [FoundEntry] }

    static func outreach() async throws -> OutreachNow {
        async let rounds: Rounds = AppAPI.call("GET", "/api/account/sequences")
        async let lists: Lists? = try? AppAPI.call("GET", "/api/account/prospecting/lists")
        let (all, found) = try await (rounds, lists)
        let live = all.sequences.filter { $0.status != "archived" }
        let going = live.filter { $0.status == "active" }
        let waiting = live.filter { $0.status == "draft" && ($0.enrollmentCounts?.active ?? 0) > 0 }
        // The words and who they go to are only in each one's own answer.
        let shown = Array(going.prefix(6)) + Array(waiting.prefix(4))
        var full: [String: EmailRoundFull] = [:]
        try await withThrowingTaskGroup(of: EmailRoundFull.self) { group in
            for one in shown { group.addTask { try await round(one.id) } }
            for try await one in group { full[one.sequence.id] = one }
        }
        let ready = waiting.compactMap { full[$0.id] }.filter { !$0.emails.isEmpty }
        let taken = Set(going.compactMap { full[$0.id]?.sequence.id } + ready.map(\.sequence.id))
        return OutreachNow(going: going.compactMap { full[$0.id] }, waiting: ready, other: live.filter { !taken.contains($0.id) },
                           lists: found?.lists ?? [])
    }

    static func round(_ id: String) async throws -> EmailRoundFull {
        try await AppAPI.call("GET", "/api/account/sequences/\(AppAPI.segment(id))")
    }

    /// Real mail goes out after this. Returns how many people it was started for.
    static func launch(_ id: String) async throws -> Int? {
        struct Started: Decodable { let armedEnrollments: Int? }
        let started: Started = try await AppAPI.call("POST", "/api/account/sequences/\(AppAPI.segment(id))/launch", body: [:])
        return started.armedEnrollments
    }

    static func pause(_ id: String) async throws {
        let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/sequences/\(AppAPI.segment(id))", body: ["status": "paused"])
    }

    /// Goes on with one that was paused.
    static func resume(_ id: String) async throws {
        let _: AppAPI.Done = try await AppAPI.call("PATCH", "/api/account/sequences/\(AppAPI.segment(id))", body: ["status": "active"])
    }

    static func people(_ list: String) async throws -> [FoundEntry] {
        let all: Entries = try await AppAPI.call("GET", "/api/account/prospecting/lists/\(AppAPI.segment(list))")
        return all.entries.filter { $0.stage != "dismissed" }
    }

    // MARK: SEO

    private struct Trackers: Decodable {
        let trackers: Page?
        let configured: Bool?
        struct Page: Decodable { let rows: [RankTracker]? }
    }
    private struct Words: Decodable { let rows: [RankWord]? }
    private struct Checks: Decodable { let audits: [SiteCheck]? }
    private struct Check: Decodable { let issues: [SiteIssue]? }

    static func words(_ tracker: String) async throws -> [RankWord] {
        let found: Words = try await AppAPI.call("GET", "/api/account/seo/rank/trackers/\(AppAPI.segment(tracker))/keywords", query: ["limit": "50"])
        return found.rows ?? []
    }

    /// One of the words of a tracker, which can have hundreds.
    static func word(_ id: String, in tracker: String) async throws -> RankWord? {
        for start in stride(from: 0, to: 1000, by: 50) {
            let found: Words = try await AppAPI.call("GET", "/api/account/seo/rank/trackers/\(AppAPI.segment(tracker))/keywords", query: ["offset": "\(start)", "limit": "50"])
            let rows = found.rows ?? []
            if let word = rows.first(where: { $0.id.lowercased() == id.lowercased() }) { return word }
            if rows.count < 50 { return nil }
        }
        return nil
    }

    static func issues(_ audit: String) async throws -> [SiteIssue] {
        let found: Check = try await AppAPI.call("GET", "/api/account/seo/audits/\(AppAPI.segment(audit))")
        return found.issues ?? []
    }

    static func seo() async throws -> SeoNow {
        async let trackers: Trackers = AppAPI.call("GET", "/api/account/seo/rank/trackers")
        async let checks: Checks? = try? AppAPI.call("GET", "/api/account/seo/audits")
        let (all, audits) = try await (trackers, checks)
        let tracker = all.trackers?.rows?.first
        let audit = audits?.audits?.first { $0.status == "completed" }?.id
        async let words: [RankWord] = tracker == nil ? [] : words(tracker!.id)
        async let issues: [SiteIssue]? = audit == nil ? [] : try? issues(audit!)
        let found = await issues
        return SeoNow(configured: all.configured != false, tracker: tracker, words: try await words, audit: audit,
                      issues: (found ?? []).filter { $0.severity != "info" }, issuesMissing: audits == nil || found == nil, others: max(0, (all.trackers?.rows?.count ?? 0) - 1))
    }

    static func history(_ tracker: String, _ word: String) async throws -> [RankPoint] {
        struct Answer: Decodable {
            let history: History?
            struct History: Decodable { let series: Series? }
            struct Series: Decodable { let desktop: [RankPoint]?; let mobile: [RankPoint]? }
        }
        let found: Answer = try await AppAPI.call("GET", "/api/account/seo/rank/trackers/\(AppAPI.segment(tracker))/history", query: ["days": "90", "keyword_id": word])
        let series = found.history?.series
        return (series?.mobile ?? series?.desktop ?? []).sorted { ($0.checkedAt ?? "") < ($1.checkedAt ?? "") }
    }

    /// Asks Google again. It costs money, so above a small amount the server wants a yes first.
    static func check(_ tracker: String, confirmed: Bool) async throws {
        let _: AppAPI.Done = try await AppAPI.call("POST", "/api/account/seo/rank/trackers/\(AppAPI.segment(tracker))/runs", body: ["confirmed": confirmed])
    }
}
