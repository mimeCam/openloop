import XCTest
import shared

/// The prompt-window cut, shared by the wire's `mini_subtasks` and the executor's ask history —
/// last `n`, oldest first, exactly the order both documents promise (llms.txt).
final class MiniSubtaskWindowTests: XCTestCase {

    func testWindowKeepsTheNewestTailOldestFirst() {
        let steps = (1...12).map { MiniSubtask(id: "s\($0)", task: "step \($0)") }
        XCTAssertEqual(steps.windowed(3).map(\.task), ["step 10", "step 11", "step 12"],
                       "a 12-step history windows to its last 3, oldest first")
    }

    func testEmptyWindowsToEmpty() {
        XCTAssertEqual([MiniSubtask]().windowed(3), [], "an empty sediment windows to empty")
    }

    func testWindowWiderThanTheListIsTheList() {
        let two = [MiniSubtask(id: "s1", task: "one"), MiniSubtask(id: "s2", task: "two")]
        XCTAssertEqual(two.windowed(3), two, "a short list passes through uncut and unreordered")
    }
}
