import SwiftUI
import UIKit

/// The colors of the phone's design, light and dark. The values are the design system's tokens
/// (the master design file's phone page); a screen takes them from here and names no color itself.
enum NI {
    static let background = dyn(0xFFFFFF, 0x0F0F0F)
    static let foreground = dyn(0x0D0D0D, 0xEDEDED)
    /// The one black button on a screen.
    static let primary = dyn(0x171717, 0xEDEDED)
    static let onPrimary = dyn(0xFAFAFA, 0x0A0A0A)
    /// The agent's bubble and other quiet fills.
    static let muted = dyn(0xF5F5F5, 0x1F1F1F)
    static let quiet = dyn(0x737373, 0x8C8C8C)
    /// The person's own words.
    static let ownWords = dyn(0xE6EEFE, 0x1B2C50)
    static let agent = dyn(0x2563EB, 0x3B82F6)
    static let unread = dyn(0x2563EB, 0x5B8DFF)
    static let selectedInk = dyn(0x1A4FC4, 0xA9C6FF)
    static let controlBorder = dyn(0x8A8A8A, 0x6E6E6E)
    static let danger = dyn(0xC81E1E, 0xB91C1C)
    static let recordRed = dyn(0xFF383C, 0xFF4245)
    /// Cards, pills and round buttons stand on this.
    static let raise = dyn(0xFFFFFF, 0x1B1B1C)
    static let segment = dyn(0xFFFFFF, 0x39393B)
    static let tintHover = dyn(0x0D0D0D, 0xEDEDED, 0.06, 0.07)
    static let tintActive = dyn(0x0D0D0D, 0xEDEDED, 0.09, 0.13)
    static let line = dyn(0x0D0D0D, 0xEDEDED, 0.10, 0.12)
    static let fieldLine = dyn(0x0D0D0D, 0xEDEDED, 0.10, 0.10)
    static let ring = dyn(0x0D0D0D, 0xEDEDED, 0.09, 0.13)

    /// Colors that mean something: late, waiting, done, and the marks of people and projects.
    enum Ink {
        static let slate = dyn(0x52657D, 0x9EB3CE)
        static let red = dyn(0xCC272E, 0xFB817F)
        static let orange = dyn(0xBC4F00, 0xFB9D59)
        static let amber = dyn(0x976200, 0xEEB747)
        static let green = dyn(0x0A7E3A, 0x59D483)
        static let teal = dyn(0x087970, 0x55CEC0)
        static let blue = dyn(0x006CD3, 0x67B0F9)
        static let indigo = dyn(0x504FD5, 0x979CFE)
        static let purple = dyn(0x8A3DD4, 0xC691FE)
        static let pink = dyn(0xC9237B, 0xF886BB)
    }

    static func dyn(_ light: UInt32, _ dark: UInt32, _ lightAlpha: CGFloat = 1, _ darkAlpha: CGFloat = 1) -> Color {
        Color(uiColor: UIColor { traits in
            traits.userInterfaceStyle == .dark ? UIColor(hex: dark, alpha: darkAlpha) : UIColor(hex: light, alpha: lightAlpha)
        })
    }
}

private extension UIColor {
    convenience init(hex: UInt32, alpha: CGFloat) {
        self.init(red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                  blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
    }
}

// MARK: - Type

/// The design's type, by the job it does. Every size follows the person's text size.
enum NIType {
    case big, title, card, bar, lead, body, bodyMedium, bodyStrong, head, sub, small, smallMedium, caption
    /// Noto Serif, for the welcome alone.
    case welcome

    fileprivate var spec: (size: CGFloat, line: CGFloat, font: String, tracking: CGFloat, style: Font.TextStyle) {
        switch self {
        case .big: (30, 36, "NIInter-SemiBold", -0.024, .largeTitle)
        case .title: (24, 30, "NIInter-SemiBold", -0.02, .title)
        case .card: (18, 24, "NIInter-SemiBold", -0.012, .title3)
        case .bar: (17, 22, "NIInter-SemiBold", -0.006, .headline)
        case .lead: (17, 25, "NIInter-Regular", -0.006, .body)
        case .body: (16, 23, "NIInter-Regular", -0.006, .body)
        case .bodyMedium: (16, 22, "NIInter-Medium", -0.006, .body)
        case .bodyStrong: (16, 22, "NIInter-SemiBold", -0.006, .body)
        case .head: (15, 20, "NIInter-SemiBold", -0.006, .subheadline)
        case .sub: (15, 21, "NIInter-Regular", -0.006, .subheadline)
        case .small: (14, 19, "NIInter-Regular", -0.006, .footnote)
        case .smallMedium: (14, 19, "NIInter-Medium", -0.006, .footnote)
        case .caption: (13, 18, "NIInter-Regular", -0.006, .caption)
        case .welcome: (42, 47, "NINotoSerif-Light", -0.02, .largeTitle)
        }
    }

    var font: Font { .custom(spec.font, size: spec.size, relativeTo: spec.style) }
}

extension Font {
    /// For the few places a named style doesn't fit (a number in a badge, a letter in an avatar).
    static func ni(_ size: CGFloat, _ weight: Font.Weight = .regular, relativeTo style: Font.TextStyle = .body) -> Font {
        let name = switch weight {
        case .semibold, .bold: "NIInter-SemiBold"
        case .medium: "NIInter-Medium"
        default: "NIInter-Regular"
        }
        return .custom(name, size: size, relativeTo: style)
    }
}

extension View {
    /// A text style of the design: its font, its letter spacing and its line height.
    func ni(_ type: NIType) -> some View {
        let spec = type.spec
        return font(type.font)
            .tracking(spec.size * spec.tracking)
            .lineHeight(.multiple(factor: spec.line / spec.size))
    }

    /// What cards, pills and round buttons stand on: a fill, a hairline and a soft shadow.
    func niRaised<S: InsettableShape>(_ shape: S, fill: Color = NI.raise) -> some View {
        modifier(NIRaised(shape: shape, fill: fill))
    }
}

private struct NIRaised<S: InsettableShape>: ViewModifier {
    let shape: S
    let fill: Color
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.background {
            shape.fill(fill)
                .shadow(color: .black.opacity(scheme == .dark ? 0 : 0.06), radius: 3, y: 2)
                .shadow(color: .black.opacity(scheme == .dark ? 0.5 : 0.10), radius: scheme == .dark ? 13 : 12, y: 9)
                .overlay { shape.strokeBorder(NI.ring, lineWidth: 0.5) }
        }
    }
}
