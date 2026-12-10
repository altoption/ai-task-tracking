import XCTest
@testable import TrackerCore

final class TrackerHomeTests: XCTestCase {
    private var names: [String] = []

    /// A fresh, empty suite standing in for one settings domain.
    private func suite(_ tag: String) -> UserDefaults {
        let name = "tracker-home-tests.\(tag)"
        names.append(name)
        let d = UserDefaults(suiteName: name)!
        d.removePersistentDomain(forName: name)
        return d
    }

    override func tearDown() {
        for name in names { UserDefaults(suiteName: name)?.removePersistentDomain(forName: name) }
        names = []
    }

    func testLegacyDomainsNewestFirst() {
        XCTAssertEqual(TrackerHome.legacyDomains, ["dev.tracker.menubar", "com.q-pac.ai-task-tracking"])
    }

    func testCurrentDomainWins() {
        let current = suite("current"), newer = suite("newer")
        current.set("/data/current", forKey: TrackerHome.key)
        newer.set("/data/newer", forKey: TrackerHome.key)
        XCTAssertEqual(TrackerHome.saved(in: current, legacy: [newer]), "/data/current")
    }

    func testNewestLegacyDomainIsAdoptedAndSaved() {
        let current = suite("current"), newer = suite("newer"), older = suite("older")
        newer.set("/data/newer", forKey: TrackerHome.key)
        older.set("/data/older", forKey: TrackerHome.key)
        XCTAssertEqual(TrackerHome.saved(in: current, legacy: [newer, older]), "/data/newer")
        XCTAssertEqual(current.string(forKey: TrackerHome.key), "/data/newer")
    }

    func testOldestLegacyDomainWhenOnlyItHasOne() {
        let current = suite("current"), newer = suite("newer"), older = suite("older")
        older.set("/data/older", forKey: TrackerHome.key)
        XCTAssertEqual(TrackerHome.saved(in: current, legacy: [newer, older]), "/data/older")
        XCTAssertEqual(current.string(forKey: TrackerHome.key), "/data/older")
        // The next launch reads it from the current domain, without the legacy ones.
        XCTAssertEqual(TrackerHome.saved(in: current, legacy: []), "/data/older")
    }

    func testNoneSaved() {
        let current = suite("current"), newer = suite("newer")
        newer.set("", forKey: TrackerHome.key)
        XCTAssertNil(TrackerHome.saved(in: current, legacy: [newer]))
        XCTAssertNil(current.string(forKey: TrackerHome.key))
    }
}
