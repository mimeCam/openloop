import XCTest
import SystemPackage
import shared

// `Paths.isInsideHome` — home is a trust boundary: a project must live
// strictly below it, with symlinks resolved (a shortcut inside home that
// points outside it is still outside — the OS reports the real folder).
final class HomeContainmentTests: XCTestCase {

    private var tmp: String!
    private var home: String!
    private var project: String!
    private var outside: String!

    override func setUpWithError() throws {
        tmp = NSTemporaryDirectory() + "openloop-home-\(UUID().uuidString)"
        home = tmp + "/home"
        project = home + "/dev/project"
        outside = tmp + "/outside"
        for d in [home!, project!, outside!] {
            try FileManager.default.createDirectory(atPath: d, withIntermediateDirectories: true)
        }
    }

    override func tearDownWithError() throws {
        try FileManager.default.removeItem(atPath: tmp)
    }

    private func inside(_ path: String) -> Bool {
        Paths.isInsideHome(FilePath(path), home: FilePath(home))
    }

    func testProjectUnderHomeIsInside() {
        XCTAssertTrue(inside(project))
        XCTAssertTrue(inside(home + "/dev"))
    }

    func testHomeItselfIsNotAProject() {
        XCTAssertFalse(inside(home), "home is the boundary, not a project — its ladder is empty")
    }

    func testSiblingWithSharedPrefixIsNotInside() throws {
        // "/tmp/x/home-other" starts with "/tmp/x/home" but is a sibling
        try FileManager.default.createDirectory(atPath: home + "-other", withIntermediateDirectories: true)
        XCTAssertFalse(inside(home + "-other/proj"), "component equality, not a substring test")
    }

    func testOutsideIsRejected() {
        XCTAssertFalse(inside(outside))
    }

    func testSymlinkEscapeIsRejected() throws {
        // A shortcut inside home pointing at a folder outside it does not count.
        let link = home + "/ios"
        try FileManager.default.createSymbolicLink(atPath: link, withDestinationPath: outside)
        XCTAssertFalse(inside(link), "the OS reports the real folder — the shortcut must not smuggle it in")
    }

    func testRealPathUnfoldsSymlinks() throws {
        let link = home + "/link"
        try FileManager.default.createSymbolicLink(atPath: link, withDestinationPath: project)
        XCTAssertEqual(PathIO.realPath(atPath: link), PathIO.realPath(atPath: project))
    }
}
