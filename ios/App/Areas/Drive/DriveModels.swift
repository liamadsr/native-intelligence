import Foundation
import PDFKit
import SwiftUI

struct DriveFile: Decodable, Identifiable, Equatable {
    struct Parent: Decodable, Equatable {
        struct Folder: Decodable, Equatable { let id: String; let name: String? }
        let type: String?
        let label: String?
        let folder: Folder?
    }
    let id: String
    let fileName: String?
    let fileSizeBytes: Int?
    let mimeType: String?
    let storagePath: String?
    let createdAt: String?
    let userId: String?
    let parent: Parent?
    /// Sent by a stranger through a form.
    let fromForm: Bool?

    var name: String { fileName ?? "File" }
    var kind: DriveKind { .of(mime: mimeType, name: name) }

    /// "From Wedding flowers, Elm Street"
    var from: String? {
        if fromForm == true { return "Sent through a form" }
        if let folder = parent?.folder?.name { return "In \(folder)" }
        guard parent?.type != "drive", let label = parent?.label, !label.isEmpty else { return nil }
        return "From \(label)"
    }
}

struct DriveDocument: Decodable, Identifiable, Equatable {
    let id: String
    let title: String?
    let content: String?
    /// Its first words, in lists.
    let contentPreview: String?
    let revision: Int?
    let createdByName: String?
    let createdAt: String?
    let updatedAt: String?
    let canEdit: Bool?

    var words: String { contentPreview ?? content ?? "" }
}

struct DriveSheet: Decodable, Identifiable, Equatable {
    let id: String
    let title: String?
    let sheetNames: [String]?
    let updatedAt: String?
    let createdAt: String?
}

struct DriveFolder: Decodable, Identifiable, Equatable {
    let id: String
    let name: String?
    let parentId: String?
}

/// Something filed in a folder.
struct DriveFolderItem: Decodable, Identifiable, Equatable {
    struct File: Decodable, Equatable { let storagePath: String?; let mimeType: String?; let size: Int? }
    let type: String
    let id: String
    let title: String?
    let updatedAt: String?
    let file: File?

    var kind: DriveKind {
        switch type {
        case "document": .document
        case "spreadsheet", "data_table": .spreadsheet
        case "canvas": .canvas
        default: .of(mime: file?.mimeType, name: title ?? "")
        }
    }

    /// Nil for what the phone has no page for.
    var route: AppRoute? {
        switch type {
        case "document": .drive(.document(id: id))
        case "spreadsheet": .drive(.spreadsheet(id: id, title: title ?? "Spreadsheet"))
        case "attachment": .drive(.file(id: id))
        default: nil
        }
    }
}

/// The icon of a thing in Drive.
struct DriveIcon: View {
    let kind: DriveKind
    var size: CGFloat = 22

    var body: some View {
        switch kind {
        case .document: NIIcon("file-text", size: size).foregroundStyle(NI.Ink.teal)
        case .spreadsheet: NIIcon("table", size: size).foregroundStyle(NI.Ink.green)
        case .image: NIIcon("image", size: size).foregroundStyle(NI.Ink.purple)
        case .pdf: NIIcon("file", size: size).foregroundStyle(NI.Ink.red)
        case .folder: NIIcon("folder", size: size).foregroundStyle(NI.Ink.teal)
        case .canvas: NIIcon("square-pen", size: size).foregroundStyle(NI.Ink.orange)
        case .file: NIIcon("file", size: size).foregroundStyle(NI.Ink.slate)
        }
    }
}

/// The bytes of a file, from the storage, kept on the phone for as long as iOS likes.
@MainActor
enum DriveStore {
    static func file(_ path: String, named name: String) async throws -> URL {
        #if DEBUG
        if PreviewServer.on { return try PreviewServer.driveFile(path, named: name) }
        #endif
        // In a folder of its own, so it keeps its name when it is shared.
        let safe = name.replacingOccurrences(of: "/", with: "-")
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("drive/" + path.replacingOccurrences(of: "/", with: "_"), isDirectory: true)
        let kept = folder.appendingPathComponent(safe.isEmpty ? "File" : safe)
        if FileManager.default.fileExists(atPath: kept.path) { return kept }
        let signed = try await SupabaseManager.shared.client.storage.from("attachments").createSignedURL(path: path, expiresIn: 3600)
        let (temporary, response) = try await URLSession.shared.download(from: signed)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: kept)
        try FileManager.default.moveItem(at: temporary, to: kept)
        return kept
    }

    /// A picture as big as it is shown, read off the main thread.
    static func picture(_ url: URL, side: CGFloat) async -> UIImage? {
        await Task.detached(priority: .userInitiated) {
            let options = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: side] as CFDictionary
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { return nil }
            return UIImage(cgImage: image)
        }.value
    }

    /// No route has one file with where it is kept, so its row is read as the person.
    static func one(_ id: String) async throws -> DriveFile {
        #if DEBUG
        if PreviewServer.on { return try await AppAPI.call("GET", "/preview/files/\(id)") }
        #endif
        guard let workspace = AppAPI.workspace, UUID(uuidString: id) != nil else { throw EveHTTPError(status: 404, code: nil, message: "This file isn’t here any more.") }
        let rows = try await SupabaseManager.shared.client.from("attachments")
            .select("id,file_name,file_size_bytes,mime_type,storage_path,created_at,user_id,from_form")
            .eq("id", value: id).eq("workspace_id", value: workspace.uuidString.lowercased()).limit(1).execute().data
        guard let row = try AppAPI.decoder.decode([DriveFile].self, from: rows).first else { throw EveHTTPError(status: 404, code: nil, message: "This file isn’t here any more.") }
        return row
    }

    struct Paper { let pages: Int; let first: UIImage? }

    /// How long a PDF is, and its first page.
    static func paper(_ url: URL) async -> Paper? {
        await Task.detached(priority: .userInitiated) {
            guard let pdf = PDFDocument(url: url) else { return nil }
            return Paper(pages: pdf.pageCount, first: pdf.page(at: 0)?.thumbnail(of: CGSize(width: 1100, height: 1500), for: .cropBox))
        }.value
    }
}
