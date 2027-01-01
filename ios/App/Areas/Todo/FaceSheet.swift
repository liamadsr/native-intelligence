import LocalAuthentication
import SwiftUI

/// Asks the phone to look at the person before something that costs money.
struct FaceSheet: View {
    let title: String
    let buy: () async -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var busy = false
    @State private var problem: String?

    var body: some View {
        NISheet {
            VStack(spacing: 0) {
                NIIcon("scan-face", size: 56)
                Text(title).ni(.title).padding(.top, 16).accessibilityAddTraits(.isHeader)
                Text(problem ?? "Look at your phone to buy it").ni(.sub).foregroundStyle(problem == nil ? NI.quiet : NI.Ink.red).padding(.top, 4)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.top, 10).padding(.bottom, 6)
            VStack(spacing: 8) {
                Button("Look at the phone") { Task { await look() } }.buttonStyle(.niPrimary).disabled(busy)
                Button("Cancel") { dismiss() }.buttonStyle(.niPlain)
            }
            .padding(.top, 14)
        }
    }

    private func look() async {
        busy = true
        defer { busy = false }
        let context = LAContext()
        var why: NSError?
        // Face ID, or the phone's passcode where Face ID is off or doesn't know them.
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &why) else {
            problem = "This phone has no passcode, so it can’t check it’s you."
            return
        }
        do {
            guard try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: title) else { return }
            await buy()
            dismiss()
        } catch let error as LAError where [.userCancel, .appCancel, .systemCancel].contains(error.code) {
            problem = nil
        } catch { problem = "It didn’t recognize you. Nothing was bought." }
    }
}
