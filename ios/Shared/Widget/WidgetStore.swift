import Foundation
import Security

/// What the app and its widget share, in the App Group both are in. The app writes it; the widget reads it, and writes
/// what it read itself. All of it goes when the person signs out.
enum WidgetStore {
    static let group = "group.com.dial8-iOS-26"
    /// "dial8CaptureWidget" is the first widget's: one that is already on a Home Screen turns into this one.
    static let kind = "dial8CaptureWidget"
    static let lockKind = "NILockScreen"

    private static let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    private static var settings: UserDefaults? { UserDefaults(suiteName: group) }

    private static func read<T: Decodable>(_ name: String) -> T? {
        folder.flatMap { try? Data(contentsOf: $0.appending(path: name)) }.flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }

    private static func write<T: Encodable>(_ value: T?, _ name: String) {
        guard let file = folder?.appending(path: name) else { return }
        guard let value, let data = try? JSONEncoder().encode(value) else { try? FileManager.default.removeItem(at: file); return }
        // A widget is drawn while the phone is locked.
        try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// Whether somebody is signed in to the app. Nil until this version of the app has been open once.
    static var signedIn: Bool? {
        get { settings?.object(forKey: "signedIn") as? Bool }
        set { settings?.set(newValue, forKey: "signedIn") }
    }

    static var day: WidgetDay? { get { read("day.json") } set { write(newValue, "day.json") } }
    static var recording: WidgetRecording? { get { read("recording.json") } set { write(newValue, "recording.json") } }
    static var ticks: [String: WidgetTick] { get { read("ticks.json") ?? [:] } set { write(newValue, "ticks.json") } }

    // MARK: The agent's pictures

    enum Face: String, CaseIterable { case resting, needs, listening }

    static func picture(_ face: Face, dark: Bool) -> URL? { folder?.appending(path: "face-\(face.rawValue)-\(dark ? "dark" : "light").png") }
    static func save(_ picture: Data, _ face: Face, dark: Bool) {
        guard let file = self.picture(face, dark: dark) else { return }
        try? picture.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// The color and hat they were drawn with.
    static var drawn: String? { get { settings?.string(forKey: "drawn") } set { settings?.set(newValue, forKey: "drawn") } }

    // MARK: The widget's own key

    /// Lets the widget read what it shows and check off a to-do, and nothing else. Not the app's sign-in.
    struct Access: Codable, Equatable {
        let key: String
        let server: URL
        let workspace: String
        let expires: Date
    }

    private static let place: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "widget", kSecAttrAccount: "key", kSecAttrAccessGroup: group]

    static var access: Access? {
        get {
            var found: CFTypeRef?
            guard SecItemCopyMatching(place.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
            return try? JSONDecoder().decode(Access.self, from: data)
        }
        set {
            SecItemDelete(place as CFDictionary)
            guard let newValue, let data = try? JSONEncoder().encode(newValue) else { return }
            SecItemAdd(place.merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
        }
    }

    /// Apple's address for telling this widget to read again, and the key it was last given to the server with.
    static var pushToken: String? { get { settings?.string(forKey: "pushToken") } set { settings?.set(newValue, forKey: "pushToken") } }
    static var pushTold: String? { get { settings?.string(forKey: "pushTold") } set { settings?.set(newValue, forKey: "pushTold") } }

    /// Another space: its day isn't known yet.
    static func forgetDay() {
        day = nil
        ticks = [:]
        access = nil
        pushTold = nil
    }

    static func forgetPerson() {
        signedIn = false
        forgetDay()
        drawn = nil
        for face in Face.allCases { for dark in [true, false] { if let file = picture(face, dark: dark) { try? FileManager.default.removeItem(at: file) } } }
    }
}
