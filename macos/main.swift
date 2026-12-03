import AppKit
import CoreServices
import Darwin

private let homePreference = "DesktopHandoffHome"

// Cordis registers the installed copy on activation, including after a package upgrade.
// Launch Services gives the GUI process its own environment, so keep the active Desktop home.
private func register(for desktopHome: String) {
    guard desktopHome.hasPrefix("/") else { exit(2) }
    let status = LSRegisterURL(Bundle.main.bundleURL as CFURL, true)
    guard status == noErr else {
        FileHandle.standardError.write(Data("Launch Services registration failed (\(status)).\n".utf8))
        exit(1)
    }
    UserDefaults.standard.set(desktopHome, forKey: homePreference)
}

private struct DesktopSender {
    let home: URL
    let node: URL
    let script: URL

    @MainActor init() throws {
        let files = FileManager.default
        home = UserDefaults.standard.string(forKey: homePreference).map { URL(fileURLWithPath: $0) }
            ?? files.homeDirectoryForCurrentUser.appendingPathComponent(".dsh")
        guard let desktop = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.deepseek.dsh") else {
            throw HandoffError("请先安装 DeepSeek Harness 桌面端。")
        }
        node = desktop.appendingPathComponent("Contents/Resources/runtime/primary-runtime/dependencies/node/bin/node")
        script = home.appendingPathComponent("profiles/desktop/node_modules/dsh-handoff/bin/dsh-handoff.js")
        guard files.isExecutableFile(atPath: node.path), files.isReadableFile(atPath: script.path) else {
            throw HandoffError("请在 DeepSeek Harness 的插件页安装并启用 dsh-handoff。")
        }
    }

    func deliver(_ draft: DraftLink) throws {
        let child = Process()
        child.executableURL = node
        child.arguments = [script.path, "--cwd", draft.cwd]
        child.environment = ProcessInfo.processInfo.environment.merging(["DSH_HOME": home.path]) { _, home in home }
        let input = Pipe()
        let errors = Pipe()
        child.standardInput = input
        child.standardOutput = FileHandle.nullDevice
        child.standardError = errors
        try child.run()
        let write = Result { try input.fileHandleForWriting.write(contentsOf: Data(draft.prompt.utf8)) }
        try? input.fileHandleForWriting.close()
        let diagnostic = errors.fileHandleForReading.readDataToEndOfFile()
        child.waitUntilExit()
        guard child.terminationStatus == 0 else {
            let message = String(decoding: diagnostic, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            throw HandoffError(message.isEmpty ? "DSH 未确认收到草稿。" : message)
        }
        try write.get()
    }
}

@MainActor
private final class LinkReceiver: NSObject, NSApplicationDelegate {
    private let worker = DispatchQueue(label: "local.dsh-handoff.urls")
    private var pending = 0
    private var quitTimer: Timer?

    func applicationDidFinishLaunching(_ notification: Notification) { quitWhenIdle() }

    func application(_ application: NSApplication, open urls: [URL]) {
        quitTimer?.invalidate()
        for url in urls {
            do {
                let draft = try DraftLink(url)
                let sender = try DesktopSender()
                pending += 1
                worker.async {
                    let result = Result { try sender.deliver(draft) }
                    DispatchQueue.main.async {
                        self.pending -= 1
                        if case .failure(let error) = result { self.show(error) }
                        self.quitWhenIdle()
                    }
                }
            } catch {
                show(error)
            }
        }
        quitWhenIdle()
    }

    private func quitWhenIdle() {
        quitTimer?.invalidate()
        guard pending == 0 else { return }
        quitTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: false) { _ in NSApp.terminate(nil) }
    }

    private func show(_ error: Error) {
        let alert = NSAlert()
        alert.messageText = "DSH 会话交接失败"
        alert.informativeText = error.localizedDescription
        alert.addButton(withTitle: "好")
        NSApp.activate(ignoringOtherApps: true)
        alert.runModal()
    }
}

@main
private enum HandoffApplication {
    @MainActor static func main() {
        if CommandLine.arguments.count == 3, CommandLine.arguments[1] == "--register" {
            register(for: CommandLine.arguments[2])
            return
        }
        // A receiver can be removed while it is reading. Surface that error through its receipt.
        signal(SIGPIPE, SIG_IGN)
        let application = NSApplication.shared
        let receiver = LinkReceiver()
        application.delegate = receiver
        withExtendedLifetime(receiver) { application.run() }
    }
}
