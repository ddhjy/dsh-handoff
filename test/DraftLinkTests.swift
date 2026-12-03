import Foundation

@main
enum DraftLinkTests {
    static func main() throws {
        let url = URL(string: "dsh-handoff://open?cwd=%2Ftmp%2F%E9%A1%B9%E7%9B%AE+A&prompt=C%2B%2B+%26+%23%0A%2525")!
        let draft = try DraftLink(url)
        precondition(draft.cwd == "/tmp/项目 A")
        precondition(draft.prompt == "C++ & #\n%25")
        for value in [
            "dsh://open?cwd=/tmp&prompt=test",
            "dsh-handoff://open/other?cwd=/tmp&prompt=test",
            "dsh-handoff://open?cwd=/tmp&prompt=one&prompt=two",
            "dsh-handoff://open?cwd=/tmp&prompt=test&send=1",
            "dsh-handoff://open?cwd=relative&prompt=test",
            "dsh-handoff://open?cwd=/tmp&prompt=%20",
            "dsh-handoff://open?cwd=/tmp",
        ] {
            precondition((try? DraftLink(URL(string: value)!)) == nil)
        }
    }
}
