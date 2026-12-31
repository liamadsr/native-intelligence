import Foundation

/// Comma-separated values, as spreadsheets write them: quotes around a cell keep its commas and line
/// breaks, and a quote inside is written twice.
enum DriveCSV {
    static func rows(_ text: String) -> [[String]] {
        var rows: [[String]] = [], row: [String] = [], cell = ""
        var quoted = false, touched = false
        // By scalar: Swift reads "\r\n" as one character.
        let all = Array(text.unicodeScalars)
        var at = all.first == "\u{FEFF}" ? 1 : 0
        func endCell() { row.append(cell); cell = ""; touched = false }
        func endRow() { endCell(); rows.append(row); row = [] }
        while at < all.count {
            let c = all[at]
            if quoted {
                if c == "\"" {
                    if at + 1 < all.count, all[at + 1] == "\"" { cell.unicodeScalars.append(c); at += 1 } else { quoted = false }
                } else { cell.unicodeScalars.append(c) }
            } else if c == "\"", cell.isEmpty, !touched {
                quoted = true
                touched = true
            } else if c == "," { endCell() }
            else if c == "\n" || c == "\r" {
                if c == "\r", at + 1 < all.count, all[at + 1] == "\n" { at += 1 }
                endRow()
            } else { cell.unicodeScalars.append(c) }
            at += 1
        }
        if !cell.isEmpty || touched || !row.isEmpty { endRow() }
        return rows
    }

    /// The part with something in it, every row as wide as the widest.
    static func table(_ text: String) -> [[String]] {
        var rows = rows(text)
        func blank(_ cell: String) -> Bool { cell.allSatisfy(\.isWhitespace) }
        while let last = rows.last, last.allSatisfy(blank) { rows.removeLast() }
        let width = rows.map { ($0.lastIndex { !blank($0) } ?? -1) + 1 }.max() ?? 0
        return rows.map { Array($0.prefix(width)) + Array(repeating: "", count: max(0, width - $0.count)) }
    }

    /// Money, amounts and percentages stand at the right.
    static func isNumber(_ cell: String) -> Bool {
        cell.range(of: #"^\s*[-(+]?\s*[$€£]?\s*-?\d[\d,. ]*\s*(%|[$€£])?\)?\s*$"#, options: .regularExpression) != nil
    }
}

/// What a thing in Drive is, for its icon and the page it opens on.
enum DriveKind: Equatable {
    case document, spreadsheet, image, pdf, file, folder, canvas

    static func of(mime: String?, name: String) -> DriveKind {
        let ending = (name as NSString).pathExtension.lowercased()
        if mime?.hasPrefix("image/") == true || ["png", "jpg", "jpeg", "heic", "gif", "webp"].contains(ending) { return .image }
        if mime == "application/pdf" || ending == "pdf" { return .pdf }
        return .file
    }
}

enum DriveWords {
    /// "today", "yesterday", "Sunday", "December 30", and the year once it is another.
    static func day(_ at: Date, now: Date = .now, calendar: Calendar = .current) -> String {
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: at), to: calendar.startOfDay(for: now)).day ?? 0
        if days == 0 { return "today" }
        if days == 1 { return "yesterday" }
        if (2...6).contains(days) { return at.formatted(.dateTime.weekday(.wide)) }
        return calendar.isDate(at, equalTo: now, toGranularity: .year) ? at.formatted(.dateTime.month(.wide).day()) : at.formatted(.dateTime.month(.wide).day().year())
    }

    /// "Lena made it yesterday"; "Changed Sunday" where nobody is named.
    static func touched(by who: String?, made: Date?, changed: Date?, now: Date = .now) -> String {
        guard let at = changed ?? made else { return who.map { "\($0) made it" } ?? "" }
        // Saved a moment after it was made is still "made".
        let same = made.map { at.timeIntervalSince($0) < 120 } ?? false
        let day = day(at, now: now)
        // The server names who made a document, not who changed it last.
        if same { return who.map { "\($0) made it \(day)" } ?? "Made \(day)" }
        return "Changed \(day)"
    }

    static func size(_ bytes: Int?) -> String? {
        guard let bytes, bytes >= 0 else { return nil }
        if bytes < 1024 { return "\(bytes) B" }
        if bytes < 1024 * 1024 { return "\(Int((Double(bytes) / 1024).rounded())) KB" }
        let mb = Double(bytes) / 1_048_576
        return mb < 10 ? String(format: "%.1f MB", mb) : "\(Int(mb.rounded())) MB"
    }

    /// The name without ".pdf".
    static func stem(_ name: String) -> String { let stem = (name as NSString).deletingPathExtension; return stem.isEmpty ? name : stem }
}
