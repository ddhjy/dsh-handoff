import Foundation

struct HandoffError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

struct DraftLink {
    let cwd: String
    /// Empty when the link carries no prompt: the session opens with an empty composer.
    let prompt: String

    init(_ url: URL) throws {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "dsh-handoff", parts.host?.lowercased() == "open",
              parts.user == nil, parts.password == nil, parts.port == nil,
              parts.path.isEmpty || parts.path == "/", parts.fragment == nil,
              let query = parts.percentEncodedQuery else {
            throw HandoffError("请使用 dsh-handoff://open 并提供 cwd。")
        }
        // Accept web form encoders as well as percent-encoded spaces. An encoded %2B stays a literal plus.
        parts.percentEncodedQuery = query.replacingOccurrences(of: "+", with: "%20")
        let items = parts.queryItems ?? []
        let names = items.map(\.name).sorted()
        let text = items.first(where: { $0.name == "prompt" })?.value ?? ""
        guard names == ["cwd"] || names == ["cwd", "prompt"],
              let directory = items.first(where: { $0.name == "cwd" })?.value,
              directory.hasPrefix("/"), !directory.utf8.contains(0), directory.utf8.count <= 4096,
              text.utf8.count <= 256 * 1024 else {
            throw HandoffError("链接需要一个绝对目录 cwd，可以再带一段提示词 prompt，各传一次。")
        }
        cwd = directory
        prompt = text
    }
}
