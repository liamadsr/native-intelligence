import CryptoKit
import Foundation

/// The widget's few words with the server, with its own key.
enum WidgetServer {
    enum Problem: Error { case refused, failed }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        // iOS gives a widget little time to draw itself.
        config.timeoutIntervalForRequest = 12
        config.timeoutIntervalForResource = 15
        config.httpCookieStorage = nil
        return URLSession(configuration: config)
    }()

    private static func call(_ method: String, _ path: String, _ access: WidgetStore.Access, body: [String: Any]? = nil) async throws -> Data {
        guard let url = URL(string: path, relativeTo: access.server) else { throw Problem.failed }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(access.key)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: request)
        switch (response as? HTTPURLResponse)?.statusCode ?? 0 {
        case 200..<300: return data
        case 401: throw Problem.refused
        default: throw Problem.failed
        }
    }

    /// Reads the day and keeps it. What was known stays when it can't be read.
    static func refresh() async {
        guard WidgetStore.signedIn == true, let access = WidgetStore.access else { return }
        let zone = TimeZone.current.identifier.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "UTC"
        do {
            let data = try await call("GET", "/api/widget?tz=\(zone)", access)
            // Signed out, or in another space, meanwhile.
            guard WidgetStore.access == access, let day = WidgetDay(answer: data, kept: WidgetStore.day), day.workspace == access.workspace else { return }
            // The app may have read a newer one.
            if let kept = WidgetStore.day, kept.workspace == day.workspace, kept.readAt > day.readAt { return }
            WidgetStore.day = day
            // Forgotten while it was being written.
            if WidgetStore.access != access { WidgetStore.day = nil }
        } catch Problem.refused {
            // The app asks for a new one when it is next open.
            if WidgetStore.access == access { WidgetStore.access = nil }
        } catch {}
    }

    /// Checks a to-do off, or puts it back.
    static func finish(_ id: String, done: Bool) async throws {
        guard let access = WidgetStore.access, UUID(uuidString: id) != nil else { throw Problem.failed }
        _ = try await call("POST", "/api/widget/todos/\(id)/done", access, body: ["done": done])
    }

    /// Tells the server where to send "read again", once for each key.
    static func tellPushToken() async {
        guard let access = WidgetStore.access else { return }
        let token = WidgetStore.pushToken
        let mark = SHA256.hash(data: Data("\(access.key) \(token ?? "")".utf8)).map { String(format: "%02x", $0) }.joined()
        guard WidgetStore.pushTold != mark, token != nil || WidgetStore.pushTold != nil else { return }
        guard (try? await call("PUT", "/api/widget/push-token", access, body: ["token": token ?? NSNull()])) != nil, WidgetStore.access == access else { return }
        WidgetStore.pushTold = mark
    }

    static func revoke(_ access: WidgetStore.Access) async { _ = try? await call("DELETE", "/api/widget/key", access) }
}
