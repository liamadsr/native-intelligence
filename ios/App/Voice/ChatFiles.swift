import Foundation
import Supabase

/// A photo or a file that goes to the agent with the person's words, already in their own folder on the server.
struct ChatFile: Equatable {
    let name: String
    let mime: String
    let size: Int
    let path: String
    let url: String

    var part: [String: Any] { ["type": "file", "mediaType": mime, "filename": name, "url": url] }
    var meta: [String: Any] { ["storagePath": path, "fileName": name, "fileSize": size, "mimeType": mime] }

    /// What is sent when a file goes without words: the same as the website's chat.
    static func wordless(_ count: Int) -> String { "[Attached \(count) file\(count > 1 ? "s" : "")]" }

    static let most = 10 * 1024 * 1024

    private struct Saved: Decodable { let url: String }

    /// Puts the file where the website's chat puts its own (web/src/lib/chat/upload-client.ts).
    @MainActor
    static func upload(_ data: Data, name: String, mime: String) async throws -> ChatFile {
        guard data.count <= most else { throw AIBackendError.serverError("That file is over 10 MB. Add it to Drive on the computer instead.") }
        guard let user = SupabaseManager.shared.currentUser?.id else { throw AIBackendError.notAuthenticated }
        let kind = (name as NSString).pathExtension.lowercased()
        let path = "\(user.uuidString.lowercased())/chat-uploads/\(UUID().uuidString.lowercased()).\(kind.isEmpty ? "bin" : kind)"
        let bucket = SupabaseManager.shared.client.storage.from("attachments")
        _ = try await bucket.upload(path, data: data, options: FileOptions(contentType: mime, upsert: false))
        do {
            let saved: Saved = try await AppAPI.call("POST", "/api/ai/chat/upload", body: ["storage_path": path, "file_name": name, "mime_type": mime])
            return ChatFile(name: name, mime: mime, size: data.count, path: path, url: saved.url)
        } catch {
            _ = try? await bucket.remove(paths: [path])
            throw error
        }
    }
}
