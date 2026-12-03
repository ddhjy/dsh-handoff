import Foundation

struct HandoffError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

struct DraftLink {
    let cwd: String
    let prompt: String

    init(_ url: URL) throws {
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "dsh-handoff", parts.host?.lowercased() == "open",
              parts.user == nil, parts.password == nil, parts.port == nil,
              parts.path.isEmpty || parts.path == "/", parts.fragment == nil,
              let query = parts.percentEncodedQuery else {
            throw HandoffError("请使用 dsh-handoff://open 并提供 cwd 和 prompt。")
        }
        // Accept web form encoders as well as percent-encoded spaces. An encoded %2B stays a literal plus.
        parts.percentEncodedQuery = query.replacingOccurrences(of: "+", with: "%20")
        let items = parts.queryItems ?? []
        guard items.count == 2,
              let directory = items.first(where: { $0.name == "cwd" })?.value,
              let text = items.first(where: { $0.name == "prompt" })?.value,
              directory.hasPrefix("/"), !directory.utf8.contains(0), directory.utf8.count <= 4096,
              !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              text.utf8.count <= 256 * 1024 else {
            throw HandoffError("链接需要一个绝对目录 cwd 和一段非空提示词 prompt。")
        }
        cwd = directory
        prompt = text
    }
}
