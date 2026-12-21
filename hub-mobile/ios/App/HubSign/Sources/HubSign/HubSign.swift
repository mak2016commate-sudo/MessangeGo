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

    // MARK: подпись

    public struct Signed {
        public let ipa: URL
        public let bundleId: String
        public let version: String
        public let name: String
    }

    /// Подписывает .ipa сохранённым сертификатом человека
    public static func sign(ipa: URL, stage: (String) -> Void) throws -> Signed {
        let fm = FileManager.default
        guard fm.fileExists(atPath: p12URL.path), fm.fileExists(atPath: provisionURL.path) else {
            throw Failure.message("Сначала добавьте сертификат")
        }
        return try sign(ipa: ipa, p12: p12URL, provision: provisionURL, password: Keychain.password() ?? "", stage: stage)
    }

    /// Права для подписи. В профиле «для любых приложений» вместо имени стоит звёздочка — ставим имя приложения, как это делает Xcode.
    /// Пустая строка — взять права из профиля как есть.
    private static func entitlements(provision: URL, bundleId: String, in work: URL) throws -> String {
        guard let profile = profileInfo(try Data(contentsOf: provision)), var ent = profile["Entitlements"] as? [String: Any],
              let appId = ent["application-identifier"] as? String, appId.hasSuffix("*"), let dot = appId.firstIndex(of: ".") else { return "" }
        let team = String(appId[...dot])
        let full = team + bundleId
        guard full.hasPrefix(appId.dropLast()) else { return "" }
        ent["application-identifier"] = full
        if let groups = ent["keychain-access-groups"] as? [String] {
            ent["keychain-access-groups"] = groups.map { $0 == team + "*" ? full : $0 }
        }
        let url = work.appendingPathComponent("entitlements.plist")
        try PropertyListSerialization.data(fromPropertyList: ent, format: .xml, options: 0).write(to: url)
        return url.path
    }

    /// Файлы внутри приложения с пометкой «запускаемый»; сама программа — всегда
    private static func executableFiles(in app: URL) -> [String] {
        let fm = FileManager.default
        var result: Set<String> = []
        for rel in (try? fm.subpathsOfDirectory(atPath: app.path)) ?? [] {
            let path = app.appendingPathComponent(rel).path
            guard let attrs = try? fm.attributesOfItem(atPath: path), attrs[.type] as? FileAttributeType == .typeRegular,
                  let mode = attrs[.posixPermissions] as? NSNumber, mode.intValue & 0o111 != 0 else { continue }
            result.insert(path)
        }
        let info = NSDictionary(contentsOf: app.appendingPathComponent("Info.plist"))
        if let exe = info?["CFBundleExecutable"] as? String { result.insert(app.appendingPathComponent(exe).path) }
        return Array(result)
    }

    /// Распаковывает .ipa, подписывает приложение и собирает новый .ipa.
    /// Идентификатор приложения не меняем: иначе MessangeGo мог бы встать поверх Hub, а обновление — рядом со старой версией.
    public static func sign(ipa: URL, p12: URL, provision: URL, password: String, stage: (String) -> Void) throws -> Signed {
        let fm = FileManager.default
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
        guard let bundleId = info["CFBundleIdentifier"] as? String else { throw Failure.message("В файле нет описания приложения") }
        let version = info["CFBundleShortVersionString"] as? String ?? "1.0"
        let name = info["CFBundleDisplayName"] as? String ?? "MessangeGo"

        stage("sign")
        let executables = executableFiles(in: app)
        // removeProvision: false — положить профиль в приложение и учесть его в подписи (в библиотеке это чинит Vendor-правка, см. hub-ios.yml).
        // completion обязателен: библиотека вызывает его без проверки, без него приложение вылетает.
        let ok = try Zsign.sign(
            appPath: app.path,
            provisionPath: provision.path,
            p12Path: p12.path,
            p12Password: password,
            entitlementsPath: try entitlements(provision: provision, bundleId: bundleId, in: work),
            removeProvision: false,
            completion: { _ in }
        )
        guard ok else { throw Failure.message("Не получилось подписать. Проверьте, что сертификат и профиль от одной учётной записи.") }
        guard fm.fileExists(atPath: app.appendingPathComponent("embedded.mobileprovision").path),
              fm.fileExists(atPath: app.appendingPathComponent("_CodeSignature/CodeResources").path) else {
            throw Failure.message("Подпись получилась неполной — попробуйте ещё раз")
        }

        // библиотека пересоздаёт подписанные файлы и теряет пометку «запускаемый» — возвращаем её
        do { for path in executables { try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: path) } }
        catch { throw Failure.message("Не удалось подготовить приложение: \(error.localizedDescription)") }

        stage("zip")
        let out = work.appendingPathComponent("MessangeGo-signed.ipa")
        do { try fm.zipItem(at: payload, to: out, shouldKeepParent: true, compressionMethod: .deflate) }
        catch { throw Failure.message("Не удалось собрать файл: \(error.localizedDescription)") }
        try? fm.removeItem(at: unpacked)
        return Signed(ipa: out, bundleId: bundleId, version: version, name: name)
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
