import SwiftUI

/// A spreadsheet, to read. It is changed by asking, or on the computer.
struct SpreadsheetPage: View {
    let id: String
    let title: String
    @State private var tables: [Int: [[String]]] = [:]
    @State private var names: [String] = []
    @State private var sheet = 0
    @State private var problem: String?
    @State private var shared: CRMShared?

    /// More would be slow to draw at once; the rest is on the computer.
    private static let most = 500

    var body: some View {
        NIPage(leading: .back, ask: NIAsk(placeholder: "“Put tulips up by 8%”", context: "The person is looking at the spreadsheet \(title) (spreadsheet id \(id))\(names.indices.contains(sheet) ? ", sheet \(names[sheet])" : "")."),
               refresh: { await load() }) { EmptyView() } trailing: {
            if tables[sheet] != nil { NIRoundButton(icon: "share", label: "Share") { share() } }
        } content: {
            CRMPageName(text: title)
            CRMQuietLine(text: "Ask to change it").padding(.top, 2)
            if names.count > 1 {
                ScrollView(.horizontal) {
                    HStack(spacing: 6) {
                        ForEach(Array(names.enumerated()), id: \.offset) { index, name in
                            Button(name) { sheet = index }
                                .font(.ni(14, .medium)).foregroundStyle(index == sheet ? NI.foreground : NI.quiet)
                                .padding(.horizontal, 14).frame(minHeight: 36)
                                .background(index == sheet ? NI.tintActive : .clear, in: Capsule())
                                .buttonStyle(.niPress)
                                .accessibilityAddTraits(index == sheet ? .isSelected : [])
                        }
                    }
                }
                .scrollIndicators(.hidden).padding(.top, 10)
            }
            if let rows = tables[sheet] {
                if rows.isEmpty { NIEmpty(title: "This sheet is empty") }
                else {
                    SheetGrid(rows: Array(rows.prefix(Self.most))).padding(.top, 14)
                    if rows.count > Self.most { CRMQuietLine(text: "The first \(Self.most) of \(rows.count) rows. The rest is on the computer.").padding(.top, 12) }
                }
            } else { CRMFirstRead(problem: problem) { await load() } }
        }
        .task(id: sheet) { if tables[sheet] == nil { await load() } }
        .sheet(item: $shared) { CRMShareSheet(items: $0.items) }
    }

    private func load() async {
        let wanted = sheet
        do {
            if names.isEmpty {
                struct List: Decodable { let spreadsheets: [DriveSheet] }
                // Its sheets' names; one sheet is shown without them.
                if let list: List = try? await AppAPI.call("GET", "/api/account/spreadsheets") { names = list.spreadsheets.first { $0.id == id }?.sheetNames ?? [] }
            }
            let data = try await AppAPI.data("GET", "/api/account/spreadsheets/\(AppAPI.segment(id))/export", query: ["format": "csv", "sheet": "\(wanted)"])
            tables[wanted] = DriveCSV.table(String(decoding: data, as: UTF8.self))
            problem = nil
        } catch {
            problem = AppAPI.words(error)
            if tables[wanted] != nil, !(error is CancellationError) { Toasts.shared.show(AppAPI.words(error)) }
        }
    }

    /// The whole workbook, as Excel and Numbers open it.
    private func share() {
        Task {
            do {
                let data = try await AppAPI.data("GET", "/api/account/spreadsheets/\(AppAPI.segment(id))/export", query: ["format": "xlsx"])
                let file = FileManager.default.temporaryDirectory.appendingPathComponent(title.replacingOccurrences(of: "/", with: "-") + ".xlsx")
                try data.write(to: file, options: .atomic)
                shared = CRMShared(items: [file])
            } catch { Toasts.shared.show(AppAPI.words(error)) }
        }
    }
}

/// Rows and columns. It fills the page when it is narrow, and slides sideways when it isn't.
private struct SheetGrid: View {
    let rows: [[String]]
    @State private var width: CGFloat = 0
    @ScaledMetric(relativeTo: .subheadline) private var letter: CGFloat = 8.5

    private var columns: Int { rows.first?.count ?? 0 }

    private var widths: [CGFloat] {
        let wanted = (0..<columns).map { column in
            min(220, max(64, CGFloat(rows.prefix(100).map { $0[column].count }.max() ?? 0) * letter + 26))
        }
        let spare = width - wanted.reduce(0, +)
        guard spare > 0, !wanted.isEmpty else { return wanted }
        return [wanted[0] + spare] + wanted.dropFirst()
    }

    var body: some View {
        let widths = widths
        // A column of amounts stands at the right, with its heading.
        let numbers = (0..<columns).map { column in
            let cells = rows.dropFirst().map { $0[column] }.filter { !$0.isEmpty }
            return !cells.isEmpty && cells.filter(DriveCSV.isNumber).count * 2 > cells.count
        }
        ScrollView(.horizontal) {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                    HStack(spacing: 0) {
                        ForEach(0..<columns, id: \.self) { column in
                            Text(row[column])
                                .font(index == 0 ? .ni(13) : .ni(15)).monospacedDigit()
                                .foregroundStyle(index == 0 ? NI.quiet : NI.foreground)
                                .lineLimit(2)
                                .padding(.trailing, 8).padding(.leading, column == 0 ? 0 : 8)
                                .frame(width: widths[column], alignment: numbers[column] ? .trailing : .leading)
                        }
                    }
                    .frame(minHeight: 43)
                    .overlay(alignment: .bottom) { NI.line.frame(height: 1) }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(spoken(row, index))
                }
            }
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    private func spoken(_ row: [String], _ index: Int) -> String {
        guard index > 0 else { return row.joined(separator: ", ") }
        return zip(rows[0], row).enumerated().filter { !$1.1.isEmpty }.map { $0 == 0 || $1.0.isEmpty ? $1.1 : "\($1.0) \($1.1)" }.joined(separator: ", ")
    }
}
