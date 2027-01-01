import SwiftUI

/// A line icon of the design (Lucide, in Assets.xcassets/Design), by its Lucide name.
/// It takes the text color around it. Say what it does on the button that holds it: VoiceOver skips the drawing.
struct NIIcon: View {
    let name: String
    var size: CGFloat = 21

    init(_ name: String, size: CGFloat = 21) {
        self.name = name
        self.size = size
    }

    var body: some View {
        Image("ni-\(name)").resizable().frame(width: size, height: size).accessibilityHidden(true)
    }
}

/// A part of the app, with its own color: the same icon and color it has on the website.
enum NISection: String {
    case home, drive, mail, tasks, reviews, calendar, contacts, outreach, seo, agents
    case teamChat = "team-chat"

    var color: Color {
        switch self {
        case .home, .mail: NI.dyn(0x2563EB, 0x7AA5FF)
        case .drive: NI.dyn(0x0D8A7B, 0x45C4B2)
        case .teamChat: NI.dyn(0x7A4FDB, 0xB295FF)
        case .tasks: NI.dyn(0x2C8A45, 0x66C67F)
        case .reviews: NI.dyn(0x5D6675, 0xA3ADBB)
        case .calendar: NI.dyn(0xD4502B, 0xFF8A66)
        case .contacts: NI.dyn(0xB26F08, 0xE8AC4E)
        case .outreach: NI.dyn(0xC43C78, 0xF583B1)
        case .seo: NI.dyn(0x0A7EA4, 0x55BFE2)
        case .agents: NI.dyn(0x5A55D2, 0xA09CFF)
        }
    }
}

/// A section's icon: its outline over a soft fill of the same color.
struct NISectionIcon: View {
    let section: NISection
    var size: CGFloat = 22

    init(_ section: NISection, size: CGFloat = 22) {
        self.section = section
        self.size = size
    }

    var body: some View {
        ZStack {
            Image("ni-s-\(section.rawValue)-fill").resizable().opacity(0.16)
            Image("ni-s-\(section.rawValue)-line").resizable()
        }
        .foregroundStyle(section.color)
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
