import Foundation
import Security
import Zsign
import ZIPFoundation

/// Подпись MessangeGo на iPhone сертификатом человека (.p12 + .mobileprovision + пароль).
public enum HubSign {
    public enum Failure: LocalizedError {
        case message(String)
        public var errorDescription: String? { if case .message(let m) = self { return m }; return nil }
    }

    // MARK: сертификат

    /// Где Hub хранит сертификат человека (папка приложения, наружу не уходит)
    public static var certDir: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("cert", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }
    public static var p12URL: URL { certDir.appendingPathComponent("cert.p12") }
    public static var provisionURL: URL { certDir.appendingPathComponent("cert.mobileprovision") }

    /// Проверяет сертификат той же библиотекой, что и подписывает (OpenSSL понимает все виды .p12,
    /// в отличие от встроенной проверки iOS). error — текст для человека; revoked — отозван ли Apple.
    public static func validate(p12: URL, provision: URL, password: String, completion: @escaping (_ error: String?, _ revoked: Bool?) -> Void) {
        var finished = false
        let lock = NSLock()
        let finish: (String?, Bool?) -> Void = { e, r in
            lock.lock()
            let first = !finished
            finished = true
            lock.unlock()
            if first { completion(e, r) }
        }
        // Apple может отвечать долго — через 10 секунд считаем, что проверка отзыва не удалась
        DispatchQueue.global().asyncAfter(deadline: .now() + 10) { finish(nil, nil) }
        DispatchQueue.global().async {
            Zsign.checkRevokage(provisionPath: provision.path, p12Path: p12.path, p12Password: password) { status, _, error in
                let msg = error ?? ""
                if msg.contains("Unable to initialize certificate") {
                    finish("Неверный пароль, или сертификат .p12 не подходит к профилю .mobileprovision", nil)
                } else if msg.contains("Error loading certificate") {
                    finish("Файл .p12 повреждён или это не сертификат", nil)
                } else {
                    finish(nil, status == 1 ? true : (status == 0 ? false : nil))
                }
            }
        }
    }

    /// Сведения из .mobileprovision: имя, команда, срок, app id
    public static func profileInfo(_ data: Data) -> [String: Any]? {
        guard let start = data.range(of: Data("<?xml".utf8)),
              let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex) else { return nil }
        let plistData = data.subdata(in: start.lowerBound..<end.upperBound)
        return (try? PropertyListSerialization.propertyList(from: plistData, options: [], format: nil)) as? [String: Any]
    }

    /// Какой bundle id подойдёт к этому профилю. Звёздочка — оставляем свой.
    public static func bundleId(for profile: [String: Any], original: String) -> String {
        let ent = profile["Entitlements"] as? [String: Any] ?? [:]
        let full = ent["application-identifier"] as? String ?? ""
        let prefixes = profile["ApplicationIdentifierPrefix"] as? [String] ?? []
        var appId = full
        for p in prefixes where appId.hasPrefix(p + ".") { appId = String(appId.dropFirst(p.count + 1)) }
        if appId.isEmpty || appId == "*" { return original }
        if appId.hasSuffix(".*") { return String(appId.dropLast(2)) + ".messangego" }
        return appId
    }

    // MARK: подпись

    public struct Signed {
        public let ipa: URL
        public let bundleId: String
        public let version: String
        public let name: String
    }

    /// Распаковывает .ipa, подписывает приложение и собирает новый .ipa
    public static func sign(ipa: URL, stage: (String) -> Void) throws -> Signed {
        let fm = FileManager.default
        guard fm.fileExists(atPath: p12URL.path), fm.fileExists(atPath: provisionURL.path) else {
            throw Failure.message("Сначала добавьте сертификат")
        }
        let work = fm.temporaryDirectory.appendingPathComponent("hubsign", isDirectory: true)
        try? fm.removeItem(at: work)
        try fm.createDirectory(at: work, withIntermediateDirectories: true)

        stage("unzip")
        let unpacked = work.appendingPathComponent("x", isDirectory: true)
        do { try fm.unzipItem(at: ipa, to: unpacked) } catch { throw Failure.message("Не удалось распаковать файл: \(error.localizedDescription)") }
        let payload = unpacked.appendingPathComponent("Payload", isDirectory: true)
        guard let appName = try fm.contentsOfDirectory(atPath: payload.path).first(where: { $0.hasSuffix(".app") }) else {
            throw Failure.message("В файле нет приложения")
        }
        let app = payload.appendingPathComponent(appName, isDirectory: true)
        let infoURL = app.appendingPathComponent("Info.plist")
        let info = NSDictionary(contentsOf: infoURL) as? [String: Any] ?? [:]
        let original = info["CFBundleIdentifier"] as? String ?? "com.messangego.app"
        let version = info["CFBundleShortVersionString"] as? String ?? "1.0"
        let name = info["CFBundleDisplayName"] as? String ?? "MessangeGo"
        let profile = (try? Data(contentsOf: provisionURL)).flatMap(profileInfo) ?? [:]
        let newId = bundleId(for: profile, original: original)

        stage("sign")
        let ok = Zsign.sign(
            appPath: app.path,
            provisionPath: provisionURL.path,
            p12Path: p12URL.path,
            p12Password: Keychain.password() ?? "",
            customIdentifier: newId == original ? "" : newId
        )
        guard ok else { throw Failure.message("Не получилось подписать. Проверьте, что сертификат и профиль от одной учётной записи и не отозваны.") }

        stage("zip")
        let out = work.appendingPathComponent("MessangeGo-signed.ipa")
        do { try fm.zipItem(at: payload, to: out, shouldKeepParent: true, compressionMethod: .deflate) }
        catch { throw Failure.message("Не удалось собрать файл: \(error.localizedDescription)") }
        try? fm.removeItem(at: unpacked)
        return Signed(ipa: out, bundleId: newId, version: version, name: name)
    }
}

/// Пароль от сертификата — в связке ключей iPhone, а не в файле
public enum Keychain {
    private static let service = "com.messangego.hub.cert"
    private static var query: [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: "p12"] }

    public static func save(_ password: String) {
        SecItemDelete(query as CFDictionary)
        var q = query
        q[kSecValueData as String] = Data(password.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
    public static func password() -> String? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    public static func clear() { SecItemDelete(query as CFDictionary) }
}
