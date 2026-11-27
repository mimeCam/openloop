import XCTest
import SystemPackage
import shared

// `Paths.contextLookupDirs` — the persona-context instance ladder: start
// folder, parents short of home (home is a trust boundary, not a project),
// the user-global share LAST (nearest wins), with the never-twice guard for
// a worker registered AT the share and for projects nested under it. All
// entries are instance folders — no `.openloop` suffix (each consumer
// appends the wrapper itself).
final class ContextLadderTests: XCTestCase {

    private var tmp: String!
    private var inst: String!
    private var parentProject: String!
    private var global: String!

    override func setUpWithError() throws {
        tmp = NSTemporaryDirectory() + "openloop-ctx-ladder-\(UUID().uuidString)"
        parentProject = tmp + "/root"
        inst = parentProject + "/inst"
        global = tmp + "/global" // plays the share folder
        for d in [parentProject!, inst!, global!] {
            try FileManager.default.createDirectory(atPath: d, withIntermediateDirectories: true)
        }
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(atPath: tmp)
    }

    private func dirs(from start: String) -> [FilePath] {
        Paths.contextLookupDirs(from: FilePath(start), globalRoot: FilePath(global))
    }

    func testAppendsGlobalShareLastWhenWalkMissesIt() {
        let walked = dirs(from: inst)
        XCTAssertEqual(walked.first?.string, inst, "nearest first")
        XCTAssertEqual(walked.last?.string, global, "global share is the last-resort stop")
        XCTAssertEqual(walked.filter { $0.string == global }.count, 1)
    }

    func testStartAtGlobalShareReadsItExactlyOnce() {
        // The share worker's own walk starts at the share — the explicit
        // append must not read the global content a second time.
        let walked = dirs(from: global)
        XCTAssertEqual(walked.first?.string, global)
        XCTAssertEqual(walked.filter { $0.string == global }.count, 1)
    }

    // Home is a trust boundary, not a project stop: the walk ends SHORT of it.
    // An instance registered AT home is not a legal instance (`w2` refuses it),
    // so its ladder is empty by design — never a hole to plug.
    func testHomeFolderIsNotAProjectStop() {
        let home = FilePath(NSHomeDirectory())
        let dev = home.appending("dev")
        let project = dev.appending("project")
        let walked = Paths.dirsToHome(from: project)
        XCTAssertEqual(walked.first?.string, project.string, "nearest first")
        XCTAssertEqual(walked.last?.string, dev.string, "the walk ends at home's child — home itself is never a project stop")
        XCTAssertFalse(walked.contains(home), "home is the trust boundary — not on the ladder")
    }

    func testInstanceAtHomeWalksNothing() {
        let home = FilePath(NSHomeDirectory())
        XCTAssertTrue(Paths.dirsToHome(from: home).isEmpty,
                      "home is not a project — an instance registered there has no legal ladder")
    }

    func testGlobalShareFollowsTheWalk() {
        let home = FilePath(NSHomeDirectory())
        let dev = home.appending("dev")
        let project = dev.appending("project")
        let walked = Paths.contextLookupDirs(from: project, globalRoot: FilePath("/openloop-ladder-global"))
        XCTAssertEqual(walked.map(\.string),
                       [project.string, dev.string, "/openloop-ladder-global"],
                       "the walk stops short of home and the share still rides last")
        XCTAssertFalse(walked.contains(home))
    }

    func testProjectNestedUnderGlobalShareDoesNotDoubleAppend() {
        let nested = global + "/proj"
        let walked = dirs(from: nested)
        XCTAssertEqual(walked.filter { $0.string == global }.count, 1)
        XCTAssertEqual(walked.first?.string, nested, "nearest first, reached via the walk itself")
    }

    func testNearestOrderIsPreservedWithGlobalAppend() {
        let walked = dirs(from: inst)
        let strings = walked.map(\.string)
        XCTAssertEqual(strings.firstIndex(of: inst), 0)
        XCTAssertEqual(strings.firstIndex(of: parentProject), 1)
        XCTAssertEqual(strings.firstIndex(of: global), strings.count - 1)
    }
}
