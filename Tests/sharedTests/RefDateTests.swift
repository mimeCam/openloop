import XCTest
import shared

/// The refDate ↔ unix-ms conversions, pinned in shared — the API edge and the executor's claim
/// math both ride these; the anchor is the one the isolated sanity suite asserted first.
final class RefDateTests: XCTestCase {

    func testReferenceDateAnchorIsUnixEpoch2001() {
        XCTAssertEqual(0.0.refToUnixMs, 978_307_200_000,
                       "reference date 0 = 2001-01-01T00:00:00Z in unix ms")
    }

    func testUnixEpochSitsBeforeTheReferenceDate() {
        XCTAssertEqual(Int64(0).unixMsToRefDate, -978_307_200, accuracy: 0.001,
                       "unix epoch 0 ms = reference date -978307200 s")
    }

    func testRoundTripSurvivesBothDirections() {
        let ms: Int64 = 1_700_000_000_123
        XCTAssertEqual(ms.unixMsToRefDate.refToUnixMs, ms, "ms → refDate → ms is lossless")
        let refDate = 700_000_000.25
        XCTAssertEqual(refDate.refToUnixMs.unixMsToRefDate, refDate, accuracy: 0.001,
                       "refDate → ms → refDate keeps sub-ms precision")
    }
}
