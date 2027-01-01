import SwiftUI

/// A page's own search, over what is on that page.
struct NISearchField: View {
    let placeholder: String
    @Binding var words: String

    var body: some View {
        HStack(spacing: 9) {
            NIIcon("search", size: 18).foregroundStyle(NI.quiet)
            TextField("", text: $words, prompt: Text(placeholder).foregroundStyle(NI.quiet))
                .font(.ni(16)).foregroundStyle(NI.foreground).autocorrectionDisabled().submitLabel(.search)
                .accessibilityLabel(placeholder)
            if !words.isEmpty {
                Button { words = "" } label: { NIIcon("x", size: 17).frame(width: 44, height: 44) }
                    .buttonStyle(.niPress).foregroundStyle(NI.quiet).accessibilityLabel("Clear")
                    .padding(.trailing, -14)
            }
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 46)
        .background(NI.muted, in: Capsule())
    }
}
