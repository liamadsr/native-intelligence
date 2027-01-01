import SwiftUI

/// What a page read from the server: kept while it is read again, so a page never empties under the person.
@MainActor
final class KeptLoad<Value>: ObservableObject {
    @Published var value: Value?
    @Published private(set) var problem: Error?
    private let read: @MainActor () async throws -> Value

    init(_ read: @escaping @MainActor () async throws -> Value) { self.read = read }

    func refresh() async {
        do {
            value = try await read()
            problem = nil
        } catch {
            // Leaving the page ends the read: nothing went wrong.
            if Task.isCancelled || error is CancellationError || (error as? URLError)?.code == .cancelled { return }
            problem = error
        }
    }
}

/// The page over a load: a quiet spinner the first time, what went wrong, or what came.
struct KeptContent<Value, Content: View>: View {
    @ObservedObject var load: KeptLoad<Value>
    @ViewBuilder var content: (Value) -> Content

    init(_ load: KeptLoad<Value>, @ViewBuilder content: @escaping (Value) -> Content) {
        self.load = load
        self.content = content
    }

    var body: some View {
        Group {
            if let value = load.value {
                if let problem = load.problem {
                    Text(AppAPI.words(problem)).ni(.small).foregroundStyle(NI.quiet).padding(.bottom, 6)
                }
                content(value)
            } else if let problem = load.problem {
                NILoadFailed(message: AppAPI.words(problem)) { Task { await load.refresh() } }
            } else {
                ProgressView().tint(NI.quiet).frame(maxWidth: .infinity).padding(.top, 40)
            }
        }
        .task { await load.refresh() }
    }
}

/// One line of the steps of a job: a small picture, words, and a quieter line under them.
struct StepLine<Lead: View>: View {
    let text: String
    var detail: String?
    @ViewBuilder var lead: Lead

    var body: some View {
        HStack(alignment: .top, spacing: 13) {
            lead.frame(width: 20, height: 22)
            VStack(alignment: .leading, spacing: 1) {
                Text(text).ni(.body)
                if let detail, !detail.isEmpty { Text(detail).ni(.small).foregroundStyle(NI.quiet) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .foregroundStyle(NI.foreground)
        .padding(.vertical, 9)
        .accessibilityElement(children: .combine)
    }
}

extension View {
    /// The first heading of a page stands close under the top bar.
    func firstOnPage(_ first: Bool = true) -> some View { padding(.top, first ? -16 : 0) }
}

/// A page's own heading, big, with a quiet line under it.
struct PageHeading: View {
    let title: String
    var detail: String?
    var type: NIType = .title

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title).ni(type).accessibilityAddTraits(.isHeader)
            if let detail, !detail.isEmpty { Text(detail).ni(.sub).foregroundStyle(NI.quiet) }
        }
        .foregroundStyle(NI.foreground)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A frame whose dock has two buttons over the message box.
struct PairDockPage<Content: View>: View {
    let title: String
    let ask: NIAsk
    let no: String
    let yes: String
    var busy = false
    let onNo: () -> Void
    let onYes: () -> Void
    @ViewBuilder var content: Content

    var body: some View {
        NIPageFrame(leading: .back) { NIBarTitle(title) } trailing: { EmptyView() } content: {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) { content }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20).padding(.top, 6).padding(.bottom, 20)
            }
            .scrollIndicators(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: 2) {
                    HStack(spacing: 8) {
                        Button(no, action: onNo).buttonStyle(.niSecond)
                        Button(yes, action: onYes).buttonStyle(.niPrimary)
                    }
                    .disabled(busy)
                    .padding(.horizontal, 14)
                    .padding(.top, 8)
                    NIDock(ask: ask)
                }
                .background(NI.background)
            }
        }
    }
}
