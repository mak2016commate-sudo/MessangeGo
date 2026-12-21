import XCTest
import ZIPFoundation
@testable import HubSign

/// Файлы готовит Tests/run.sh: одноразовый сертификат, профиль и .ipa из последнего выпуска
final class HubSignTests: XCTestCase {
    private var dir: URL { URL(fileURLWithPath: ProcessInfo.processInfo.environment["HUB_TEST_DIR"] ?? "/nonexistent") }
    private var profile: URL { dir.appendingPathComponent("test.mobileprovision") }

    private func validate(_ p12: String, _ password: String) -> String? {
        let done = expectation(description: p12)
        var result: String?
        HubSign.validate(p12: dir.appendingPathComponent(p12), provision: profile, password: password) { error, _ in result = error; done.fulfill() }
        wait(for: [done], timeout: 20)
        return result
    }

    func testProfile() throws {
        let p = try XCTUnwrap(HubSign.profileInfo(Data(contentsOf: profile)))
        XCTAssertEqual(p["Name"] as? String, "Hub Test")
        XCTAssertNotNil(p["ExpirationDate"] as? Date)
    }

    func testPasswordNewAndOldP12() {
        for p12 in ["modern.p12", "legacy.p12"] { // современное шифрование и старое (RC2/3DES)
            XCTAssertNil(validate(p12, "1"), p12)
            XCTAssertNotNil(validate(p12, "wrong"), p12)
        }
        XCTAssertNil(validate("nopass.p12", ""), "без пароля")
        XCTAssertNotNil(validate("test.mobileprovision", "1"), "не сертификат")
    }

    func testSign() throws {
        for p12 in ["modern.p12", "legacy.p12"] {
            var stages: [String] = []
            let signed = try HubSign.sign(ipa: dir.appendingPathComponent("app.ipa"), p12: dir.appendingPathComponent(p12), provision: profile, password: "1") { stages.append($0) }
            XCTAssertEqual(stages, ["unzip", "sign", "zip"])
            XCTAssertEqual(signed.bundleId, "com.messangego.app")
            XCTAssertFalse(signed.version.isEmpty)
            let out = dir.appendingPathComponent("signed-" + p12 + ".ipa")
            try? FileManager.default.removeItem(at: out)
            try FileManager.default.copyItem(at: signed.ipa, to: out)
        }
    }

    func testWrongPasswordDoesNotSign() {
        XCTAssertThrowsError(try HubSign.sign(ipa: dir.appendingPathComponent("app.ipa"), p12: dir.appendingPathComponent("modern.p12"), provision: profile, password: "wrong") { _ in })
    }
}
