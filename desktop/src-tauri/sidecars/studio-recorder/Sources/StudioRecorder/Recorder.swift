import AppKit
@preconcurrency import AVFoundation
import CoreImage
import CoreMedia
import Foundation
import ScreenCaptureKit

/// What `start` asks for.
struct StartOptions {
    enum Screen { case display(CGDirectDisplayID?), window(CGWindowID) }
    let sessionId: String
    let outputDir: String
    let screen: Screen
    let hideCursor: Bool
    let camera: String?
    let microphone: String?
    let systemAudio: Bool
    let extraWindows: [CGWindowID]
    let extraCameras: [String]
    let fps: Int
    /// Windows the app wants left out of a display recording (its own
    /// recording control), besides the app's floating windows found here.
    let excludeWindowIds: [CGWindowID]
    /// Also write the microphone as 16 kHz mono float32 PCM for on-device
    /// transcription (`mic-16k.f32`).
    let transcriptionPcm: Bool

    init(_ msg: [String: Any]) throws {
        guard let sessionId = msg["sessionId"] as? String, !sessionId.isEmpty,
              sessionId.range(of: "^[A-Za-z0-9_-]{1,100}$", options: .regularExpression) != nil else {
            throw Fail("start needs a sessionId", code: "bad-request")
        }
        guard let outputDir = msg["outputDir"] as? String, outputDir.hasPrefix("/") else {
            throw Fail("start needs an absolute outputDir", code: "bad-request")
        }
        self.sessionId = sessionId
        self.outputDir = outputDir
        let screen = msg["screen"] as? [String: Any] ?? ["kind": "display"]
        switch screen["kind"] as? String {
        case "window":
            guard let id = (screen["windowId"] as? NSNumber)?.uint32Value else { throw Fail("screen.windowId is missing", code: "bad-request") }
            self.screen = .window(id)
        case "display", nil:
            self.screen = .display((screen["displayId"] as? NSNumber)?.uint32Value)
        default:
            throw Fail("screen.kind must be display or window", code: "bad-request")
        }
        hideCursor = msg["hideCursor"] as? Bool ?? false
        camera = (msg["camera"] as? [String: Any]).map { ($0["deviceId"] as? String) ?? "default" }
        microphone = (msg["microphone"] as? [String: Any]).map { ($0["deviceId"] as? String) ?? "default" }
        systemAudio = msg["systemAudio"] as? Bool ?? false
        extraWindows = ((msg["extraWindows"] as? [[String: Any]]) ?? []).compactMap { ($0["windowId"] as? NSNumber)?.uint32Value }
        extraCameras = ((msg["extraCameras"] as? [[String: Any]]) ?? []).compactMap { $0["deviceId"] as? String }
        if extraWindows.count + extraCameras.count > 6 { throw Fail("at most 6 extra windows and cameras", code: "bad-request") }
        let fps = (msg["fps"] as? NSNumber)?.intValue ?? 60
        guard fps == 60 || fps == 30 else { throw Fail("fps must be 60 or 30", code: "bad-request") }
        self.fps = fps
        excludeWindowIds = ((msg["excludeWindowIds"] as? [NSNumber]) ?? []).map { $0.uint32Value }
        transcriptionPcm = msg["transcriptionPcm"] as? Bool ?? true
    }
}

// MARK: - the screen

/// The screen (a display or one window) on an exact frame-rate grid (GridVideo):
/// the last picture repeats while nothing changes, so the take is
/// constant-rate when Stop is pressed. Also takes the stream's system audio.
final class ScreenRecorder: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    let queue = DispatchQueue(label: "studio-recorder.screen", qos: .userInteractive)
    let path: String
    let width: Int, height: Int, fps: Int64
    let codec: String
    let grid: GridVideo
    var systemAudio: AudioFileWriter?
    var onFailure: ((String) -> Void)?
    /// Host seconds of slot 0 (the first frame).
    private(set) var firstPTS: Double?
    private var lastPixel: CVPixelBuffer?
    private var tickTimer: DispatchSourceTimer?
    private(set) var failure: String?
    let systemLevel = Locked<Float>(0)

    init(path: String, width: Int, height: Int, fps: Int) throws {
        self.path = path; self.width = width; self.height = height; self.fps = Int64(fps)
        grid = try GridVideo(path: path, width: width, height: height, fps: fps, screen: true)
        codec = grid.codec
        super.init()
    }

    func startGridTimer() {
        // Keep the grid filled while nothing on screen changes; stay 100 ms
        // behind live so real frames win their slot.
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + .milliseconds(100), repeating: .milliseconds(8))
        timer.setEventHandler { [weak self] in
            guard let self, let start = self.firstPTS, let pixel = self.lastPixel else { return }
            self.grid.fill(pixel, upTo: Int64(((hostNow() - start - 0.1) * Double(self.fps)).rounded(.down)))
        }
        timer.resume(); tickTimer = timer
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sb: CMSampleBuffer, of type: SCStreamOutputType) {
        if type == .audio {
            guard let systemAudio, sb.isValid else { return }
            let pts = CMSampleBufferGetPresentationTimeStamp(sb).seconds
            if systemAudio.append(sb, hostSeconds: pts) {
                let rms = audioRMS(sb).rms
                systemLevel.update { $0 = max($0, rms) }
            }
            return
        }
        guard type == .screen,
              let attachments = CMSampleBufferGetSampleAttachmentsArray(sb, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let raw = attachments.first?[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete,
              let pixel = CMSampleBufferGetImageBuffer(sb) else { return }
        let pts = CMSampleBufferGetPresentationTimeStamp(sb).seconds
        if firstPTS == nil { firstPTS = pts }
        grid.place(pixel, at: grid.slot(at: pts - firstPTS!), after: lastPixel)
        lastPixel = pixel
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) {
        let message = "Screen capture stopped: \(error.localizedDescription)"
        queue.async { self.failure = message }
        onFailure?(message)
    }

    /// Wait (up to `timeout`) for the first frame; its time is the take's t0.
    func waitForFirstFrame(timeout: Double) async -> Double? {
        let deadline = hostNow() + timeout
        while hostNow() < deadline {
            if let t0 = queue.sync(execute: { firstPTS }) { return t0 }
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
        return queue.sync { firstPTS }
    }

    /// Stop the grid (the stream must already be stopped) and finalize.
    func finish() async -> [String: Any] {
        grid.stopping = true
        // End on the last frame already on the grid: pushing the final ~100 ms
        // of repeated frames through a real-time encoder after capture stops
        // is what makes Stop slow.
        queue.sync { tickTimer?.cancel(); tickTimer = nil; lastPixel = nil }
        let problem = await grid.finish()
        let frames = grid.next
        let finalized = problem == nil && frames > 0
        let end = firstPTS.map { $0 + Double(frames) / Double(fps) }
        var row: [String: Any] = ["role": "screen", "path": path, "finalized": finalized, "width": width, "height": height,
                                  "fps": Double(fps), "frames": frames, "gridMisses": grid.misses, "codec": codec,
                                  "segments": grid.file.segments, "firstPts": jsonNumber(firstPTS), "lastPts": jsonNumber(end),
                                  "sha256": grid.file.sha256 ?? NSNull()]
        if frames > 0 { row["durationSeconds"] = Double(frames) / Double(fps) }
        if let error = failure ?? (finalized ? nil : (problem ?? "The screen recording did not finalize")) { row["error"] = error }
        return row
    }
}

/// A camera's latest picture as a small JPEG, for the floating control's row of cameras while several record. Holds at
/// most one of the camera's own buffers, taken only when the last one has been used, so the recording is never starved.
final class CameraStill: @unchecked Sendable {
    private let latest = Locked<CVPixelBuffer?>(nil)
    private static let context = CIContext(options: [.cacheIntermediates: false])
    func offer(_ picture: CVPixelBuffer) { latest.update { if $0 == nil { $0 = picture } } }
    /// Base64 of a JPEG 320 wide; nil when no picture came since the last one.
    func take() -> String? {
        guard let picture = latest.update({ held -> CVPixelBuffer? in let p = held; held = nil; return p }) else { return nil }
        let image = CIImage(cvPixelBuffer: picture), width: CGFloat = 320, scale = width / image.extent.width
        let size = CGRect(x: 0, y: 0, width: width, height: (image.extent.height * scale).rounded())
        let small = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale)).clampedToExtent().cropped(to: size)
        guard let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
        let quality = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)
        return Self.context.jpegRepresentation(of: small, colorSpace: space, options: [quality: 0.6])?.base64EncodedString()
    }
}

/// Receives frames for one extra source from AVFoundation or ScreenCaptureKit.
final class SourceSink: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    let track: TrackWriter
    weak var session: AVCaptureSession?
    /// Set when several cameras record.
    var still: CameraStill?
    init(_ track: TrackWriter, session: AVCaptureSession? = nil) { self.track = track; self.session = session }
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        if let still, let picture = CMSampleBufferGetImageBuffer(sampleBuffer) { still.offer(picture) }
        track.append(sampleBuffer, hostSeconds: hostTime(CMSampleBufferGetPresentationTimeStamp(sampleBuffer), from: session?.synchronizationClock))
    }
    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sampleBuffer.isValid,
              let attachments = CMSampleBufferGetSampleAttachmentsArray(sampleBuffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let raw = attachments.first?[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete else { return }
        track.append(sampleBuffer, hostSeconds: CMSampleBufferGetPresentationTimeStamp(sampleBuffer).seconds)
    }
    func stream(_ stream: SCStream, didStopWithError error: Error) { track.failure = "Window capture stopped: \(error.localizedDescription)" }
}

/// The microphone: an AAC file, the level, and (optionally) 16 kHz PCM for
/// the on-device transcription, all from the same buffers.
final class MicSink: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, @unchecked Sendable {
    let writer: AudioFileWriter
    weak var session: AVCaptureSession?
    let level = Locked<Float>(0)
    private let pcm: FileHandle?
    let pcmPath: String?
    private let decimator = Decimator()
    private(set) var pcmSamples: Int64 = 0
    /// Host time of the first 16 kHz sample (the first buffer written).
    private(set) var pcmFirstPTS: Double?
    init(writer: AudioFileWriter, pcmPath: String?) {
        self.writer = writer
        self.pcmPath = pcmPath
        if let pcmPath {
            FileManager.default.createFile(atPath: pcmPath, contents: nil)
            pcm = FileHandle(forWritingAtPath: pcmPath)
        } else { pcm = nil }
    }
    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        let seconds = hostTime(CMSampleBufferGetPresentationTimeStamp(sampleBuffer), from: session?.synchronizationClock)
        let written = writer.append(sampleBuffer, hostSeconds: seconds)
        quiet()
        guard written else { return }
        let (rms, mono) = audioRMS(sampleBuffer, collectFirstChannel: pcm != nil)
        level.update { $0 = max($0, rms) }
        guard let pcm, !mono.isEmpty else { return }
        if pcmFirstPTS == nil { pcmFirstPTS = seconds }
        let out = decimator.process(mono)
        pcmSamples += Int64(out.count)
        out.withUnsafeBufferPointer { pcm.write(Data(buffer: $0)) }
    }
    /// While the microphone is away (on its own queue): silence in the file and in the 16 kHz copy, so both keep time.
    func hold(until seconds: Double) { writer.hold(until: seconds); quiet() }
    private var quietSamples: Int64 = 0
    /// The 16 kHz copy gets every silence the file got: its words are timed by counting samples.
    private func quiet() {
        guard let pcm, pcmFirstPTS != nil else { return }
        let missing = Int64((writer.filledSeconds * 16_000).rounded()) - quietSamples
        guard missing > 0 else { return }
        quietSamples += missing; pcmSamples += missing
        pcm.write(Data(count: Int(missing) * MemoryLayout<Float>.size))
    }
    func close() { try? pcm?.close() }
}

/// What a source of a take tells the app when its device goes or comes: `lost`, or `live` again (with the name of the
/// device it has now).
struct SourceEvent { let role: String, state: String, name: String, at: Double }

/// One camera or the microphone of a take, and the device behind it. A device that goes away mid-take (unplugged, out of
/// reach, its session failed) never stops the take: its file goes on with the last picture, or in silence, and the device
/// is opened again as soon as it is there. Everything here runs on `queue`.
final class DeviceSource: @unchecked Sendable {
    let role: String
    private(set) var deviceID: String, name: String
    private let queue: DispatchQueue
    /// Opens a device into the source's own file; throws when it can't.
    private let open: (String) throws -> (session: AVCaptureSession, name: String)
    private let lost: (Double) -> Void, hold: (Double) -> Void
    private let tell: (SourceEvent) -> Void
    private let close: (AVCaptureSession) -> Void
    private var session: AVCaptureSession?
    private var away = false, ended = false
    private var timer: DispatchSourceTimer?, ticks = 0
    private var observers: [NSObjectProtocol] = []

    init(role: String, deviceID: String, name: String, session: AVCaptureSession?, label: String,
         open: @escaping (String) throws -> (session: AVCaptureSession, name: String), close: @escaping (AVCaptureSession) -> Void = { $0.stopRunning() },
         lost: @escaping (Double) -> Void, hold: @escaping (Double) -> Void, tell: @escaping (SourceEvent) -> Void) {
        self.role = role; self.deviceID = deviceID; self.name = name; self.session = session
        self.open = open; self.close = close; self.lost = lost; self.hold = hold; self.tell = tell
        queue = DispatchQueue(label: "studio-recorder.source.\(label)")
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: AVCaptureDevice.wasDisconnectedNotification, object: nil, queue: nil) { [weak self] note in
            guard let self, let gone = (note.object as? AVCaptureDevice)?.uniqueID else { return }
            self.queue.async { if gone == self.deviceID { self.wentAway() } }
        })
        observers.append(center.addObserver(forName: AVCaptureDevice.wasConnectedNotification, object: nil, queue: nil) { [weak self] note in
            guard let self, let back = (note.object as? AVCaptureDevice)?.uniqueID else { return }
            self.queue.async { if back == self.deviceID { _ = self.comeBack() } }
        })
        observers.append(center.addObserver(forName: AVCaptureSession.runtimeErrorNotification, object: nil, queue: nil) { [weak self] note in
            guard let self, let failed = note.object as? AVCaptureSession else { return }
            self.queue.async { if failed === self.session { self.wentAway() } }
        })
    }

    /// The device is gone (on `queue`).
    private func wentAway() {
        guard !away, !ended else { return }
        away = true
        if let session { close(session) }
        session = nil
        let now = hostNow()
        lost(now)
        tell(SourceEvent(role: role, state: "lost", name: name, at: now))
        ticks = 0
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now() + .milliseconds(500), repeating: .milliseconds(500))
        timer.setEventHandler { [weak self] in
            guard let self, self.away, !self.ended else { return }
            // A little behind now: a picture or sound on its way still has its place.
            self.hold(hostNow() - 0.3)
            self.ticks += 1
            // Not every device says it is back: look every two seconds.
            if self.ticks % 4 == 0 { _ = self.comeBack() }
        }
        timer.resume()
        self.timer = timer
    }

    /// Open the device again, if it is there (on `queue`).
    private func comeBack() -> Bool {
        guard away, !ended else { return !ended }
        guard let opened = try? open(deviceID) else { return false }
        session = opened.session; name = opened.name
        away = false
        timer?.cancel(); timer = nil
        tell(SourceEvent(role: role, state: "live", name: name, at: hostNow()))
        return true
    }

    func disconnected() { queue.sync { wentAway() } }
    /// Look for the device now. Whether it records.
    func retry() -> Bool { queue.sync { comeBack() } }
    /// Go on with another device, in the same file. When it can't be opened, the one before is looked for again.
    func use(_ id: String) -> Bool {
        queue.sync {
            guard !ended else { return false }
            let before = deviceID
            wentAway()
            deviceID = id
            if comeBack() { return true }
            deviceID = before
            _ = comeBack()
            return false
        }
    }
    /// The take ends: nothing is opened again.
    func end() {
        queue.sync {
            ended = true
            timer?.cancel(); timer = nil
            if let session { close(session) }
            session = nil
        }
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers = []
    }
}

/// A session for `device` writing into `sink`, running; throws in plain words.
func cameraSession(_ device: AVCaptureDevice, into sink: SourceSink, queue: DispatchQueue) throws -> AVCaptureSession {
    let session = AVCaptureSession()
    session.beginConfiguration()
    session.sessionPreset = .high
    let source = try AVCaptureDeviceInput(device: device)
    guard session.canAddInput(source) else { throw Fail("\(device.localizedName) could not be opened. It may be in use by another app.", code: "device") }
    session.addInput(source)
    let output = AVCaptureVideoDataOutput()
    output.alwaysDiscardsLateVideoFrames = true
    // 4:2:0 in limited range, what the file is encoded as (a camera's
    // own full-range frames would be written full range).
    output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]
    output.setSampleBufferDelegate(sink, queue: queue)
    guard session.canAddOutput(output) else { throw Fail("\(device.localizedName) could not be opened.", code: "device") }
    session.addOutput(output)
    session.commitConfiguration()
    sink.session = session
    session.startRunning()
    guard session.isRunning else { throw Fail("\(device.localizedName) did not start. It may be in use by another app.", code: "device") }
    return session
}

func microphoneSession(_ device: AVCaptureDevice, into sink: MicSink, queue: DispatchQueue) throws -> AVCaptureSession {
    let session = AVCaptureSession()
    session.beginConfiguration()
    let source = try AVCaptureDeviceInput(device: device)
    guard session.canAddInput(source) else { throw Fail("\(device.localizedName) could not be opened.", code: "device") }
    session.addInput(source)
    let output = AVCaptureAudioDataOutput()
    // 48 kHz mono float: the level and the 16 kHz copy read it as is, and every microphone gives the file the same.
    output.audioSettings = [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48_000, AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 32, AVLinearPCMIsFloatKey: true, AVLinearPCMIsNonInterleaved: false, AVLinearPCMIsBigEndianKey: false,
    ]
    output.setSampleBufferDelegate(sink, queue: queue)
    guard session.canAddOutput(output) else { throw Fail("\(device.localizedName) could not be opened.", code: "device") }
    session.addOutput(output)
    session.commitConfiguration()
    sink.session = session
    session.startRunning()
    guard session.isRunning else { throw Fail("\(device.localizedName) did not start.", code: "device") }
    return session
}

/// The computer's own microphone, else its sound input now.
func ownMicrophone() -> AVCaptureDevice? {
    AVCaptureDevice.DiscoverySession(deviceTypes: [.microphone], mediaType: .audio, position: .unspecified).devices
        .first { $0.transportType == 0x626C_746E /* 'bltn' */ } ?? AVCaptureDevice.default(for: .audio)
}

// MARK: - the take

/// Each segment of `file`, once on disk, as a `segment` event: the app uploads
/// it while the take records (its bytes are `offset`, `length` in the file).
/// `startPts`: the host seconds of the file's time 0, the take's clock.
func announce(_ file: SegmentFile, sessionId: String, role: String, start: @escaping () -> Double?) {
    var keptStart = false
    file.onSegment = { record in
        // The file's time 0 on the take's clock, kept beside it (`<file>.start`): a page that missed every event, or
        // a take sent on after a crash, still knows where the file sits on the screen's clock.
        if !keptStart, let at = start(), at.isFinite {
            keptStart = (try? String(format: "%.9f", at).write(toFile: file.path + ".start", atomically: true, encoding: .utf8)) != nil
        }
        var event = record.json
        event["event"] = "segment"
        event["sessionId"] = sessionId
        event["role"] = role
        event["startPts"] = jsonNumber(start())
        emit(event)
    }
}

final class Take: @unchecked Sendable {
    let options: StartOptions
    let gate = CaptureGate()
    var t0: Double = 0
    var stream: SCStream?
    var screen: ScreenRecorder?
    var mic: MicSink?
    /// The microphone and the cameras, each watching its device.
    var devices: [DeviceSource] = []
    var tracks: [TrackWriter] = []
    var sinks: [SourceSink] = []
    var extraStreams: [SCStream] = []
    var trace: InputTrace?
    var statusTimer: DispatchSourceTimer?
    var stills: [(role: String, still: CameraStill)] = []
    var stillTimer: DispatchSourceTimer?
    var exclusionTimer: DispatchSourceTimer?
    var display: SCDisplay?
    var excludedIds: Set<CGWindowID> = []
    var refreshing = false
    var viewport = CGRect.zero
    var scale = 2.0
    var warnings: [String] = []
    var startedPayload: [String: Any] = [:]
    let micQueue = DispatchQueue(label: "studio-recorder.microphone", qos: .userInteractive)
    init(options: StartOptions) { self.options = options }
    /// Said to the app as it happens (`source`), timed on the take's clock.
    var tell: (SourceEvent) -> Void {
        { [weak self] event in
            guard let self else { return }
            log("\(event.role) \(event.state): \(event.name)")
            emit(["event": "source", "sessionId": self.options.sessionId, "role": event.role, "state": event.state, "name": event.name,
                  "atMs": self.t0 > 0 ? max(0, (event.at - self.t0) * 1000) : 0])
        }
    }
    func file(_ name: String) -> String { (options.outputDir as NSString).appendingPathComponent(name) }
    var knownPaths: [String] {
        var paths = [file("screen.mp4"), file("microphone.m4a"), file("system-audio.m4a"), file("trace.jsonl"), file("mic-16k.f32")]
        paths += tracks.map(\.path)
        return paths
    }
}

final class Recorder: @unchecked Sendable {
    private var take: Take?

    /// Left out of a display recording: the app's floating windows (the
    /// recording control, the agent HUD: on screen at a level above normal
    /// windows, and content-protected besides) and any window the app names.
    /// Its main window stays in, so a take can show the app itself.
    static func floatingWindowIds(_ options: StartOptions) -> Set<CGWindowID> {
        let parent = Int(getppid())
        let info = (CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]) ?? []
        var ids = Set(options.excludeWindowIds)
        for w in info where (w[kCGWindowOwnerPID as String] as? Int) == parent && (w[kCGWindowLayer as String] as? Int ?? 0) != 0 {
            if let id = w[kCGWindowNumber as String] as? UInt32 { ids.insert(id) }
        }
        return ids
    }

    static func excludedWindows(_ content: SCShareableContent, _ options: StartOptions) -> [SCWindow] {
        let parent = getppid()
        return content.windows.filter { w in
            options.excludeWindowIds.contains(w.windowID) || (w.owningApplication?.processID == parent && w.windowLayer != 0)
        }
    }

    /// A display take follows the app's floating windows: one shown after
    /// the take started (the recording control) is left out within a second.
    private func startExclusionRefresh(_ take: Take) {
        guard take.display != nil else { return }
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "studio-recorder.exclusions"))
        timer.schedule(deadline: .now() + 1, repeating: .seconds(1))
        timer.setEventHandler { [weak take] in
            guard let take, let display = take.display, let stream = take.stream, !take.refreshing else { return }
            let ids = Recorder.floatingWindowIds(take.options)
            guard !ids.isSubset(of: take.excludedIds) else { return }
            take.refreshing = true
            Task {
                defer { take.refreshing = false }
                guard let content = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true) else { return }
                let excluded = Recorder.excludedWindows(content, take.options)
                do {
                    try await stream.updateContentFilter(SCContentFilter(display: display, excludingWindows: excluded))
                    take.excludedIds = Set(excluded.map(\.windowID)).union(take.excludedIds)
                    log("take \(take.options.sessionId): now leaving out \(excluded.count) window(s)")
                } catch {
                    log("take \(take.options.sessionId): could not update the exclusions: \(error.localizedDescription)")
                }
            }
        }
        timer.resume()
        take.exclusionTimer = timer
    }
    /// The last finished take's `stopped` payload, so a repeated stop answers the same.
    private var lastStopped: (id: String, payload: [String: Any])?

    func statusSnapshot() -> [String: Any] {
        guard let take else { return ["recording": false] }
        return ["recording": true, "sessionId": take.options.sessionId, "t0HostTime": take.t0,
                "elapsedMs": max(0, (hostNow() - take.t0) * 1000)]
    }

    // MARK: start

    func start(_ options: StartOptions) async throws -> [String: Any] {
        if let take { throw Fail("a take is already recording (\(take.options.sessionId))", code: "busy") }
        // Never prompt from here: the app asks first (requestPermissions).
        var missing: [String] = []
        if Permissions.screenRecording() != "granted" { missing.append("screenRecording") }
        if options.microphone != nil && Permissions.device(.audio) != "granted" { missing.append("microphone") }
        if (options.camera != nil || !options.extraCameras.isEmpty) && Permissions.device(.video) != "granted" { missing.append("camera") }
        if !missing.isEmpty {
            throw Fail("not allowed yet: \(missing.joined(separator: ", "))", code: "permission")
        }
        try FileManager.default.createDirectory(atPath: options.outputDir, withIntermediateDirectories: true)

        let take = Take(options: options)
        do {
            try await open(take)
        } catch {
            await teardown(take)
            throw error
        }
        self.take = take
        lastStopped = nil
        return take.startedPayload
    }

    private func open(_ take: Take) async throws {
        let options = take.options
        let opened = hostNow()
        // 1. The microphone and the cameras first: they hold their samples
        //    until the screen's first frame opens the gate.
        if let micID = options.microphone {
            guard let device = micID == "default" ? AVCaptureDevice.default(for: .audio) : AVCaptureDevice(uniqueID: micID) else {
                throw Fail("The selected microphone is not connected.", code: "device")
            }
            let writer = AudioFileWriter(role: "microphone", path: take.file("microphone.m4a"), channels: 1, gate: take.gate)
            writer.onOpen = { file, start in announce(file, sessionId: options.sessionId, role: "microphone") { start } }
            let sink = MicSink(writer: writer, pcmPath: options.transcriptionPcm ? take.file("mic-16k.f32") : nil)
            take.mic = sink
            let queue = take.micQueue
            let session = try await withCheckedThrowingContinuation { done in
                DispatchQueue.global(qos: .userInitiated).async { done.resume(with: Result { try microphoneSession(device, into: sink, queue: queue) }) }
            }
            take.devices.append(DeviceSource(role: "microphone", deviceID: device.uniqueID, name: device.localizedName, session: session, label: "microphone",
                open: { id in
                    guard let device = AVCaptureDevice(uniqueID: id) else { throw Fail("not connected", code: "device") }
                    return (try microphoneSession(device, into: sink, queue: queue), device.localizedName)
                },
                lost: { at in queue.sync { writer.lost(at: at) } }, hold: { at in queue.async { sink.hold(until: at) } }, tell: take.tell))
        }
        var cameraIDs: [(role: String, id: String)] = []
        if let camera = options.camera { cameraIDs.append(("camera", camera)) }
        for (i, id) in options.extraCameras.enumerated() { cameraIDs.append(("camera-\(i + 1)", id)) }
        for (role, id) in cameraIDs {
            guard let device = id == "default" ? AVCaptureDevice.default(for: .video) : AVCaptureDevice(uniqueID: id) else {
                throw Fail("A selected camera is not connected.", code: "device")
            }
            let track = TrackWriter(role: role, kind: "camera", sourceID: device.uniqueID, name: device.localizedName,
                                    path: take.file("\(role).mp4"), gate: take.gate)
            track.onOpen = { file, start in announce(file, sessionId: options.sessionId, role: role) { start } }
            let sink = SourceSink(track)
            if cameraIDs.count > 1 { let still = CameraStill(); sink.still = still; take.stills.append((role, still)) }
            take.tracks.append(track); take.sinks.append(sink)
            let queue = DispatchQueue(label: "studio-recorder.\(role)")
            let session = try await withCheckedThrowingContinuation { done in
                DispatchQueue.global(qos: .userInitiated).async { done.resume(with: Result { try cameraSession(device, into: sink, queue: queue) }) }
            }
            take.devices.append(DeviceSource(role: role, deviceID: device.uniqueID, name: device.localizedName, session: session, label: role,
                open: { id in
                    guard let device = AVCaptureDevice(uniqueID: id) else { throw Fail("not connected", code: "device") }
                    return (try cameraSession(device, into: sink, queue: queue), device.localizedName)
                },
                lost: { track.lost(at: $0) }, hold: { track.hold(until: $0) }, tell: take.tell))
        }

        // 2. The screen. Screen Recording is granted (checked above), so this
        //    never prompts.
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        let filter: SCContentFilter
        let surface: InputTrace.Surface
        switch options.screen {
        case .display(let wanted):
            let id = wanted ?? CGMainDisplayID()
            guard let display = content.displays.first(where: { $0.displayID == id }) else {
                throw Fail("That display is not connected.", code: "target")
            }
            let excluded = Recorder.excludedWindows(content, options)
            filter = SCContentFilter(display: display, excludingWindows: excluded)
            take.display = display
            take.excludedIds = Set(excluded.map(\.windowID))
            take.viewport = display.frame
            surface = .display(frame: display.frame)
        case .window(let id):
            guard let window = content.windows.first(where: { $0.windowID == id }) else {
                throw Fail("That window is closed or not on screen.", code: "target")
            }
            filter = SCContentFilter(desktopIndependentWindow: window)
            take.viewport = window.frame
            surface = .window(id: id, pid: window.owningApplication?.processID ?? 0, frame: window.frame)
        }
        take.scale = Double(filter.pointPixelScale)
        var width = Int((take.viewport.width * take.scale).rounded()) & ~1
        var height = Int((take.viewport.height * take.scale).rounded()) & ~1
        // HEVC's ceiling: keep the shape, fit 8192.
        let fit = min(1.0, 8192.0 / Double(max(width, height)))
        if fit < 1 { width = Int(Double(width) * fit) & ~1; height = Int(Double(height) * fit) & ~1 }
        guard width >= 2, height >= 2 else { throw Fail("The recorded surface has no size.", code: "target") }

        let screen = try ScreenRecorder(path: take.file("screen.mp4"), width: width, height: height, fps: options.fps)
        if options.systemAudio {
            let systemAudio = AudioFileWriter(role: "system-audio", path: take.file("system-audio.m4a"), channels: 2, gate: take.gate)
            systemAudio.onOpen = { file, start in announce(file, sessionId: options.sessionId, role: "system-audio") { start } }
            screen.systemAudio = systemAudio
        }
        let sessionId = options.sessionId
        screen.onFailure = { message in
            emit(["event": "error", "sessionId": sessionId, "message": message, "fatal": true])
        }
        take.screen = screen
        announce(screen.grid.file, sessionId: sessionId, role: "screen") { [weak screen] in screen?.firstPTS }

        let config = SCStreamConfiguration()
        config.width = width
        config.height = height
        config.showsCursor = !options.hideCursor
        config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(options.fps))
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.queueDepth = 8
        config.scalesToFit = true
        if options.systemAudio {
            config.capturesAudio = true
            config.excludesCurrentProcessAudio = true
            config.sampleRate = 48_000
            config.channelCount = 2
        }
        let stream = SCStream(filter: filter, configuration: config, delegate: screen)
        try stream.addStreamOutput(screen, type: .screen, sampleHandlerQueue: screen.queue)
        if options.systemAudio { try stream.addStreamOutput(screen, type: .audio, sampleHandlerQueue: screen.queue) }

        // 3. Extra windows (their own streams, one file each).
        for (i, id) in options.extraWindows.enumerated() {
            guard let window = content.windows.first(where: { $0.windowID == id }) else {
                throw Fail("A selected window closed before recording.", code: "target")
            }
            let name = [window.owningApplication?.applicationName, window.title].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
            let role = "window-\(i + 1)"
            let track = TrackWriter(role: role, kind: "window", sourceID: String(id), name: name.isEmpty ? "Window" : name,
                                    path: take.file("\(role).mp4"), gate: take.gate)
            track.onOpen = { file, start in announce(file, sessionId: options.sessionId, role: role) { start } }
            let windowFilter = SCContentFilter(desktopIndependentWindow: window)
            let windowConfig = SCStreamConfiguration()
            let windowScale = Double(windowFilter.pointPixelScale)
            windowConfig.width = max(2, Int(window.frame.width * windowScale))
            windowConfig.height = max(2, Int(window.frame.height * windowScale))
            windowConfig.minimumFrameInterval = CMTime(value: 1, timescale: 30)
            windowConfig.pixelFormat = kCVPixelFormatType_32BGRA
            windowConfig.showsCursor = !options.hideCursor
            windowConfig.queueDepth = 6
            let sink = SourceSink(track)
            let extra = SCStream(filter: windowFilter, configuration: windowConfig, delegate: sink)
            try extra.addStreamOutput(sink, type: .screen, sampleHandlerQueue: DispatchQueue(label: "studio-recorder.\(role)"))
            try await extra.startCapture()
            take.tracks.append(track); take.sinks.append(sink); take.extraStreams.append(extra)
        }

        // 4. The trace listens before the first frame, so it covers t0 (the
        //    build keeps only what falls in the take).
        let trace = InputTrace(surface: surface, scale: take.scale, jsonlPath: take.file("trace.jsonl"))
        trace.start()
        take.trace = trace
        log("take \(options.sessionId): sources ready in \(Int((hostNow() - opened) * 1000)) ms")

        // 5. Go: the screen's first frame is t0 for everything.
        try await stream.startCapture()
        take.stream = stream
        guard let t0 = await screen.waitForFirstFrame(timeout: 3) else {
            throw Fail("No picture came from ScreenCaptureKit.", code: "capture")
        }
        take.t0 = t0
        take.gate.begin(t0)
        screen.queue.async { screen.startGridTimer() }
        log("take \(options.sessionId): first frame \(Int((hostNow() - opened) * 1000)) ms after start")
        if trace.mode != "events" {
            take.warnings.append(trace.mode == "polled"
                ? "Input trace: pointer and clicks polled at 60 Hz; typing from the time of the last key press (no input monitor)."
                : "Input trace: typing from the time of the last key press (no keyboard monitor).")
        }

        var planned: [[String: Any]] = [["role": "screen", "path": screen.path]]
        if take.mic != nil { planned.append(["role": "microphone", "path": take.file("microphone.m4a")]) }
        if options.systemAudio { planned.append(["role": "system-audio", "path": take.file("system-audio.m4a")]) }
        for track in take.tracks { planned.append(["role": track.role, "path": track.path]) }
        take.startedPayload = [
            "sessionId": sessionId,
            "t0HostTime": t0,
            "startedAt": ISO8601DateFormatter().string(from: Date()),
            "viewport": ["x": Double(take.viewport.minX), "y": Double(take.viewport.minY), "width": Double(take.viewport.width),
                         "height": Double(take.viewport.height), "scale": take.scale],
            "screen": ["width": width, "height": height, "fps": options.fps, "codec": screen.codec],
            "files": planned,
            "trace": ["mode": trace.mode, "path": take.file("trace.jsonl")],
            "transcriptionPcm": take.mic?.pcmPath.map { ["path": $0, "sampleRate": 16_000, "format": "f32le"] as [String: Any] } ?? NSNull(),
            "warnings": take.warnings,
        ]
        // The take's clock, saved now so an interrupted take can be recovered.
        writeJSONAtomic(take.file("take.json"), ["sessionId": sessionId, "t0HostTime": t0, "state": "recording",
                                                 "started": take.startedPayload])

        // 5. Progress for the recording control.
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "studio-recorder.status"))
        timer.schedule(deadline: .now() + .milliseconds(500), repeating: .milliseconds(500))
        timer.setEventHandler { [weak take] in
            guard let take else { return }
            let bytes = take.knownPaths.reduce(Int64(0)) { $0 + fileSize($1) }
            let mic = take.mic?.level.update { v -> Float in let x = v; v = 0; return x } ?? 0
            let system = take.screen?.systemLevel.update { v -> Float in let x = v; v = 0; return x } ?? 0
            emit(["event": "status", "sessionId": take.options.sessionId, "elapsedMs": max(0, (hostNow() - take.t0) * 1000),
                  "bytes": bytes, "levels": ["mic": Double(min(1, mic * 2.5)), "system": Double(min(1, system * 2.5))]])
        }
        timer.resume()
        take.statusTimer = timer
        if !take.stills.isEmpty {
            let pictures = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "studio-recorder.stills", qos: .utility))
            pictures.schedule(deadline: .now() + .milliseconds(200), repeating: .milliseconds(400))
            pictures.setEventHandler { [weak take] in
                guard let take else { return }
                var out: [String: String] = [:]
                for (role, still) in take.stills { if let picture = still.take() { out[role] = picture } }
                if !out.isEmpty { emit(["event": "previews", "sessionId": take.options.sessionId, "pictures": out]) }
            }
            pictures.resume()
            take.stillTimer = pictures
        }
        startExclusionRefresh(take)
        log("take \(sessionId) started: \(width)x\(height)@\(options.fps) \(screen.codec), t0 \(t0)")
    }

    /// Stop every source (best effort); writers are left for finish().
    private func stopSources(_ take: Take) async {
        take.statusTimer?.cancel(); take.statusTimer = nil
        take.stillTimer?.cancel(); take.stillTimer = nil
        take.exclusionTimer?.cancel(); take.exclusionTimer = nil
        take.trace?.stop()
        if let stream = take.stream { try? await stream.stopCapture() }
        take.stream = nil
        for stream in take.extraStreams { try? await stream.stopCapture() }
        take.gate.halt()
        let devices = take.devices
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            DispatchQueue.global(qos: .userInitiated).async { for device in devices { device.end() }; done.resume() }
        }
        take.mic?.close()
    }

    /// A start that failed halfway: release what it opened.
    private func teardown(_ take: Take) async {
        await stopSources(take)
        _ = await take.screen?.finish()
        _ = await take.screen?.systemAudio?.finish()
        _ = await take.mic?.writer.finish()
        for track in take.tracks { _ = await track.finish(holdUntil: nil) }
    }

    // MARK: stop

    func stop(sessionId: String?) async throws -> [String: Any] {
        guard let take else {
            if let last = lastStopped, sessionId == nil || last.id == sessionId { return last.payload }
            throw Fail("nothing is recording", code: "not-recording")
        }
        if let sessionId, sessionId != take.options.sessionId { throw Fail("that take is not recording", code: "not-recording") }
        self.take = nil
        let end = hostNow()
        await stopSources(take)
        var files: [[String: Any]] = []
        var warnings = take.warnings
        // Said to the person as they are (a track that ended before the take did).
        var notes: [String] = []
        func collect(_ row: [String: Any]) {
            guard let path = row["path"] as? String else { return }
            if let error = row["error"] as? String { warnings.append("\(row["role"] as? String ?? "file"): \(error)") }
            if let note = row["endedEarly"] as? String { notes.append(note) }
            guard row["finalized"] as? Bool == true else { return }
            var out = row
            out["bytes"] = fileSize(path)
            out.removeValue(forKey: "finalized")
            out.removeValue(forKey: "error")
            if let first = row["firstPts"] as? Double { out["offsetMs"] = ((first - take.t0) * 1000).rounded() }
            files.append(out)
        }
        if let screen = take.screen { collect(await screen.finish()) }
        if let system = take.screen?.systemAudio { collect(await system.finish()) }
        if let mic = take.mic { collect(await mic.writer.finish()) }
        for track in take.tracks { collect(await track.finish(holdUntil: track.kind == "window" ? end : nil)) }

        let screenEnd = (files.first { $0["role"] as? String == "screen" }?["lastPts"] as? Double) ?? end
        let trace = take.trace?.build(t0: take.t0, end: screenEnd) ?? [:]
        let tracePath = take.file("trace.json")
        writeJSONAtomic(tracePath, trace)

        var payload: [String: Any] = [
            "sessionId": take.options.sessionId,
            "t0": take.t0,
            "endedAt": screenEnd,
            "durationMs": max(0, (screenEnd - take.t0) * 1000).rounded(),
            "files": files,
            "tracePath": tracePath,
            "traceMode": take.trace?.mode ?? NSNull(),
            "warnings": warnings,
            "notes": notes,
        ]
        if let mic = take.mic, let pcmPath = mic.pcmPath, let first = mic.pcmFirstPTS {
            payload["transcriptionPcm"] = ["path": pcmPath, "sampleRate": 16_000, "format": "f32le", "samples": mic.pcmSamples,
                                           "firstPts": first, "offsetMs": ((first - take.t0) * 1000)]
        } else {
            payload["transcriptionPcm"] = NSNull()
        }
        writeJSONAtomic(take.file("take.json"), ["sessionId": take.options.sessionId, "t0HostTime": take.t0, "state": "stopped",
                                                 "started": take.startedPayload, "stopped": payload])
        lastStopped = (take.options.sessionId, payload)
        log("take \(take.options.sessionId) stopped: \(files.count) file(s), \(warnings.count) warning(s)")
        return payload
    }

    // MARK: a device that went away

    /// `retry`: look for the source's device now. `own-microphone`: go on with the computer's own microphone, in the same file.
    func source(sessionId: String?, role: String, action: String) async throws -> [String: Any] {
        guard let take, sessionId == nil || sessionId == take.options.sessionId else { throw Fail("that take is not recording", code: "not-recording") }
        guard let device = take.devices.first(where: { $0.role == role }) else { throw Fail("the take has no \(role)", code: "bad-request") }
        let live = try await withCheckedThrowingContinuation { (done: CheckedContinuation<Bool, Error>) in
            DispatchQueue.global(qos: .userInitiated).async {
                switch action {
                case "retry": done.resume(returning: device.retry())
                case "own-microphone" where role == "microphone":
                    guard let own = ownMicrophone() else { done.resume(throwing: Fail("This computer has no microphone of its own.", code: "device")); return }
                    done.resume(returning: device.use(own.uniqueID))
                default: done.resume(throwing: Fail("unknown action \(action)", code: "bad-request"))
                }
            }
        }
        return ["live": live, "name": device.name]
    }

    // MARK: cancel / exit

    func cancel(sessionId: String?) async throws -> [String: Any] {
        guard let take else { return ["cancelled": false] }
        if let sessionId, sessionId != take.options.sessionId { throw Fail("that take is not recording", code: "not-recording") }
        self.take = nil
        await teardown(take)
        try? FileManager.default.removeItem(atPath: take.options.outputDir)
        log("take \(take.options.sessionId) cancelled")
        return ["cancelled": true, "sessionId": take.options.sessionId]
    }

    /// The app went away mid-take: finalize so the files stay playable.
    func finalizeForExit() async -> Bool {
        guard take != nil else { return false }
        _ = try? await stop(sessionId: nil)
        return true
    }
}
