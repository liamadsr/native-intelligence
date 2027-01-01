import SwiftUI

/// Words written on any page. They go into the one conversation; on another page than Home the answer
/// comes up in a sheet over it.
@MainActor
final class AskAnywhere: ObservableObject {
    static let shared = AskAnywhere()

    struct Question: Identifiable, Equatable {
        let id = UUID()
        let words: String
        let context: String?
    }

    @Published var answer: Question?
    private init() {}

    /// Whether the words are on their way; false leaves them in the box.
    func send(_ words: String, context: String?, files: [ChatFile] = [], reply: MessageReply? = nil) async -> Bool {
        guard Signal.shared.online else {
            // It goes when the signal is back; a file can't wait, so it stays in the box.
            guard files.isEmpty else { Toasts.shared.show("No signal. The file goes when you’re back."); return false }
            Outbox.shared.hold(words, context: context, reply: reply)
            if reply != nil { ChatSessionStore.shared.general.replying = nil }
            if !AppRouter.shared.homeShowing { Toasts.shared.show("No signal. It goes when you’re back.") }
            return true
        }
        let away = !AppRouter.shared.homeShowing && !AgentCall.shared.isOn
        do {
            try await ChatSessionStore.shared.general.say(words, about: context, files: files, reply: reply)
            if away { answer = Question(words: words, context: context) }
            return true
        } catch {
            Toasts.shared.show(AppAPI.words(error))
            return false
        }
    }
}

/// The answer, over the page it was asked on.
struct AskedSheet: View {
    let question: AskAnywhere.Question
    @ObservedObject private var chat = ChatSessionStore.shared.general
    @Environment(\.dismiss) private var dismiss

    private var reply: AgentMessage? {
        guard let mine = chat.messages.lastIndex(where: { $0.role == .user && $0.content == question.words }) else { return nil }
        return chat.messages[mine...].first { $0.role == .assistant }
    }

    private var words: String { ChatReplyText.strippingComments(chat.streamingContent ?? reply?.content ?? "", streaming: chat.streamingContent != nil) }
    private var pieces: [ChatPiece] { chat.streamingPieces.isEmpty ? reply.flatMap { chat.pieces[$0.id] } ?? [] : chat.streamingPieces }

    var body: some View {
        NISheet {
            HStack { Spacer(minLength: 40); MyWords(text: question.words) }
            HStack(alignment: .top, spacing: 12) {
                iOSAgentOrb(status: chat.isProcessing ? .working : .resting, size: 28).padding(.top, 2)
                VStack(alignment: .leading, spacing: 12) {
                    if !words.isEmpty { ReplyWords(text: words, lead: true) }
                    else if let problem = chat.lastError {
                        Text(problem).ni(.lead)
                        Button("Try again") { chat.retryLastMessage() }.buttonStyle(.niSmall())
                    }
                    else { Text(chat.isProcessing ? "One moment" : "").ni(.lead).foregroundStyle(NI.quiet) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.top, 14)
            VStack(alignment: .leading, spacing: 12) {
                ForEach(Array(pieces.enumerated()), id: \.offset) { _, piece in
                    if case .card(let card) = piece { ChatCardView(card: card, words: pieces.said) }
                }
                ForEach(chat.inputRequests) { AskedQuestion(request: $0) }
            }
            .padding(.top, 14)
            HStack(spacing: 8) {
                Button("Close") { dismiss() }.buttonStyle(.niSecond)
                Button("Talk about it") {
                    dismiss()
                    AgentCall.shared.start(about: question.context)
                }
                .buttonStyle(.niPrimary)
            }
            .padding(.top, 14)
        }
    }
}
