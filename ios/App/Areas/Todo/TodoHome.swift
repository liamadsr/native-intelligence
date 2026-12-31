import SwiftUI

struct TodoHome: View {
    @State private var recording = false
    var body: some View {
        iOSTodoTab(showingRecordingSheet: $recording)
            .safeAreaInset(edge: .bottom) { NIDock(ask: nil, tabs: true) }
    }
}
