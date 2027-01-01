# CLAUDE.md

Guidance for Claude Code in this repository. `README.md` has the layout and build steps.

Before any work on a screen, iPhone, watch or widget, read the master design file, and design
a new feature there before building it: the links and the rule are in "One design file" in
[`../CLAUDE.md`](../CLAUDE.md#one-design-file).

## Building

- Simulator builds need no signing, so verify every change with one:
  ```sh
  xcodebuild -project Dial8.xcodeproj -scheme Dial8 -configuration Development \
    -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
  ```
  The `Dial8` scheme also builds the watch app and the widgets.
- To RUN it in the Simulator, sign it ad hoc instead (`CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual
  DEVELOPMENT_TEAM=`): an unsigned app can't use the Keychain, so Supabase can't store the PKCE code
  verifier and Google sign-in fails with "both auth code and code verifier should be non-empty".
- On-device transcription (`SpeechTranscriber`) isn't available in the Simulator; test voice notes on a device.
- Device builds, archives and uploads need Liam's signing identity: leave those to him.
- `project.yml` is the source of truth for the Xcode project. Never hand-edit
  `Dial8.xcodeproj/project.pbxproj`; change `project.yml`, run `xcodegen`, commit both.
  Adding or removing a Swift file needs neither (synchronized folders).
- `Scripts/test-eve-chat.sh` runs the Eve chat contract tests; `Scripts/test-chat-reply-text.sh`
  runs the chat bubble's comment-stripping tests (`Core/Models/ChatReplyText.swift`);
  `Scripts/test-team-chat.sh` runs team chat's rules (`Core/Models/TeamChat/`, Foundation only:
  keep the decisions there, and the Supabase and SwiftUI code in `App/`).
  `Scripts/test-team-calls.sh` runs team calls' rules (`Core/Models/TeamCalls/`: the VoIP push, the
  ring's state machine against CallKit, the call's session and tiles). CallKit and PushKit don't
  deliver in the Simulator: keep their code thin (`App/Services/TeamCalls/`) and the decisions in Core.

- `Scripts/test-agent-call.sh` runs the rules of a call with the agent (`Core/Models/AgentCall/`: when a
  turn ends, the echo of its own voice, what "send it" means and when a message needs a press).
- `Scripts/test-connectors.sh` runs the rules of connected apps (`Core/Models/Connectors/`: what a server's
  tool may do, worked out as `web/src/lib/mcp-client` does it, and the list of apps to add).
- `Scripts/test-chats.sh` runs the days and the search of the Chats page (`App/Home/ChatRules.swift`).
- `Scripts/test-chat-acts.sh` runs the rules of reacting, replying and Undo in the agent chat (`Core/Models/ChatActs/`).
  A reaction is saved by the place of its bubble as the WEBSITE counts them: `ReplySplit.swift` is its
  `split-long-reply.ts` in Swift, compared with it over `Tests/ChatActs/bubbles.json`. When that file changes, change both
  and run `node Tests/ChatActs/make-bubbles.mjs`.
- `Scripts/test-browser.sh` runs the rules of the agent's browser on the phone (`Core/Models/Browser/`: which
  address its picture may come from, when the small window comes and goes, the keys it is sent).
- `Scripts/test-widget.sh` runs the rules of the Home Screen and Lock Screen widgets (`Shared/Widget/WidgetDay.swift`:
  what the count and the rows say, what is never shown, when a recording counts as ended).
- To look at a screen without signing in, launch a DEBUG build over made-up data with
  `-previewApp YES -previewPage <screen>`, the screen's name in the design file (`PhMail`, `PhTalkMail`).
  The answers and pages are in `App/Debug/Preview*.swift`. `-previewBar agent|lists` picks the bottom bar.

## Code

- The app is `App/Shell` (the places of the bottom bar, the pages over them in `AppRouter`, the message box and the
  bottom bar), `App/Home` (the conversation), `App/Voice` (calls with the agent, sending) and
  `App/Areas/<part>` (each part's screens and its own list of pages). Colors, type, icons and shared
  pieces are in `App/Design`: use them, not system colors or fonts.
- The bottom bar is Home, Team chat, the agent and record (approved December 31, 2026). An earlier one, with To do and
  Made for you, is still in the code: `chosen` in `App/Shell/NIBar.swift` picks.
- A card in the chat: `Core/Models/AgentCall/ChatCard.swift` decides which ones an answer brings, `App/Home/RecordReader.swift`
  reads one record into a `CardFace`, `App/Home/RecordCards.swift` draws it. A fact the server doesn't have is left out.
- A held, swiped or quoted message: `App/Home/ChatBubbles.swift` draws it, `App/Services/ChatActs.swift` saves it. Undo is only
  offered once the server answers for `/api/account/chat/take-back`; an older one has no such route.
- Screens read and write through `AppAPI` (the website's own routes). "Send it" said out loud sends only
  what `SendByVoice` allows; everything else waits for a press.

- iOS and watchOS only. There is no macOS target; don't add `#if os(macOS)` branches.
- `Shared/` is compiled into both the app and the widget extension. Keep it to what the widgets need.
- The widgets (`Widgets/NIWidget.swift`, `NIWidgetViews.swift`) draw what the app last saved in the app group
  (`App/Shell/WidgetNews.swift` writes, `Shared/Widget/WidgetStore.swift` keeps) and, with their own limited key,
  read `/api/widget` themselves. Without that route they still work from the saved copy. The kind
  `dial8CaptureWidget` and the Start Capture control keep their names: people have them placed.
  `-previewWidget <address>` (DEBUG, with `-previewApp YES`) points them at a made-up server.
- The watch app has no package dependencies and talks to the phone only through WatchConnectivity
  (`Watch/WatchSync.swift` ↔ `App/Services/WatchConnectivityService.swift`).
- Chat runs on the web app's Eve chat agent; the contract is in `docs/ios-eve-chat.md`. The app
  never calls a model provider directly.
- Team chat goes through the web app's team chat routes (the same rules as the web page) and
  reads members, Realtime and files straight from Supabase as the person.
  `-previewTeamChat YES -previewTeamChatScreen <screen>` shows its screens over fixtures (DEBUG).
- Team calls use the same routes (`/api/account/team-calls/*`) and LiveKit's Swift SDK (pinned in
  `project.yml`); CallKit owns the audio session (LiveKit's engine runs only between `didActivate`
  and `didDeactivate`). `-previewTeamCall YES -previewTeamCallScreen <screen>` shows the call screens
  over fixtures (DEBUG).
- New fixtures and examples use made-up names, never real people, customers or companies.
