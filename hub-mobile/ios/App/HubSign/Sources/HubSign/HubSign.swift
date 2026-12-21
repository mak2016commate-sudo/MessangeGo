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

    /// Проверяет пароль от .p12. nil — всё хорошо, иначе текст ошибки для человека.
    public static func checkPassword(p12: Data, password: String) -> String? {
        var items: CFArray?
        let status = SecPKCS12Import(p12 as CFData, [kSecImportExportPassphrase as String: password] as CFDictionary, &items)
        if status == errSecAuthFailed { return "Неверный пароль от сертификата" }
        if status == errSecDecode { return "Файл .p12 повреждён или это не сертификат" }
        return nil // другие коды — iOS не понимает старый формат .p12, но zsign справится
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

    /// Отозван ли сертификат (спрашивает Apple). 0 — действует, 1 — отозван, иначе — неизвестно.
    public static func revocation(completion: @escaping (Int32, Date?) -> Void) {
        Zsign.checkRevokage(provisionPath: provisionURL.path, p12Path: p12URL.path, p12Password: Keychain.password() ?? "") { status, date, _ in
            completion(status, date)
        }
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
