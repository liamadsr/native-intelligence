import SwiftUI

/// The AI model for every chat. Kept on this phone by `ClaudeConfiguration`, which the chat reads as it sends.
struct ModelSheet: View {
    @ObservedObject private var own = OwnAgent.shared
    @ObservedObject private var settings = ClaudeConfiguration.shared
    @Environment(\.dismiss) private var dismiss

    private func detail(_ model: ClaudeModel) -> String? {
        switch model {
        case .auto: "Picks the right one for each job"
        case .haiku45: "The quickest"
        case .sonnet45: "For harder work. Needs Pro."
        default: nil
        }
    }

    var body: some View {
        NISheet {
            Text("Which AI model should \(own.name) use?").font(.ni(20, .semibold)).padding(.top, 4).padding(.bottom, 8).accessibilityAddTraits(.isHeader)
            ForEach(ClaudeModel.allCases, id: \.self) { model in
                let chosen = settings.selectedModel == model
                Button { settings.selectedModel = model; dismiss() } label: {
                    NIRow(title: model.displayName, detail: detail(model).map(Text.init), minHeight: 54, trail: {
                        if chosen { NIIcon("check", size: 20).foregroundStyle(NI.foreground) }
                    })
                }
                .buttonStyle(.niPress)
                .accessibilityAddTraits(chosen ? .isSelected : [])
            }
        }
    }
}
