import SwiftUI

struct CapturesHome: View {
    var body: some View {
        iOSNotesTab().safeAreaInset(edge: .bottom) { NIDock(ask: nil, tabs: true) }
    }
}

struct RecordingPage: View {
    var body: some View { iOSActiveRecordingView() }
}
