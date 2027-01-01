import SwiftUI

/// A titled group in a raised card. Its rows have no lines of their own: the group draws them between its rows.
struct NIGroup<Content: View>: View {
    private let title: String?
    private let inset: CGFloat
    private let content: Content

    init(_ title: String? = nil, inset: CGFloat = 0, @ViewBuilder content: () -> Content) {
        self.title = title
        self.inset = inset
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title {
                Text(title).font(.ni(14, .semibold)).foregroundStyle(NI.quiet).padding(.horizontal, 16).accessibilityAddTraits(.isHeader)
            }
            VStack(alignment: .leading, spacing: 0) {
                Group(subviews: content) { rows in
                    ForEach(rows) { row in
                        if row.id != rows.first?.id { NI.line.frame(height: 1).padding(.leading, inset) }
                        row.frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 2)
            .niRaised(RoundedRectangle(cornerRadius: 24, style: .continuous))
        }
        .padding(.top, 24)
    }
}

/// One line of a group: an icon, its name, what it is now, and an arrow when it opens something.
struct NIGroupRow: View {
    var icon: String?
    let title: String
    var detail: String?
    var value: String?
    var opens = true
    @Environment(\.dynamicTypeSize) private var type

    /// Large text has no room for both on one line.
    private var below: Bool { type.isAccessibilitySize && value != nil }

    var body: some View {
        HStack(spacing: 13) {
            if let icon { NIIcon(icon, size: 21).foregroundStyle(NI.quiet).frame(width: 24) }
            VStack(alignment: .leading, spacing: 1) {
                Text(title).ni(.bodyMedium)
                if let detail { Text(detail).ni(.small).foregroundStyle(NI.quiet) }
                if below, let value { Text(value).font(.ni(15)).foregroundStyle(NI.quiet) }
            }
            .multilineTextAlignment(.leading)
            .layoutPriority(1)
            HStack(spacing: 6) {
                if !below, let value { Text(value).font(.ni(15)).foregroundStyle(NI.quiet).lineLimit(1).truncationMode(.middle) }
                if opens { NIChevron() }
            }
            .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .foregroundStyle(NI.foreground)
        .padding(.vertical, 9)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
