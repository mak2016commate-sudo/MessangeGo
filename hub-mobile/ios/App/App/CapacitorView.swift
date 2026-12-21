import SwiftUI
import UIKit
import Capacitor
import HubSign

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        HubBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// Окно Capacitor с подключённым плагином Hub
class HubBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(HubPlugin())
    }
}

/// Hub для iPhone: скачивает .ipa MessangeGo внутри себя и передаёт его в приложение для подписи
/// (ESign, Feather, Scarlet и другие) через системное окно «Поделиться».
@objc(HubPlugin)
public class HubPlugin: CAPPlugin, CAPBridgedPlugin, URLSessionDownloadDelegate {
    public let identifier = "HubPlugin"
    public let jsName = "Hub"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "info", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "download", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancel", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "launch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "certInfo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "certSave", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "certRemove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signInstall", returnType: CAPPluginReturnPromise),
    ]

    private var session: URLSession?
    private var task: URLSessionDownloadTask?
    private var pending: CAPPluginCall?
    private var fileName = "MessangeGo.ipa"
    private var lastTick = Date.distantPast

    private var docs: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0] }

    @objc func info(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let installed = UIApplication.shared.canOpenURL(URL(string: "messangego://")!)
            let hub = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
            call.resolve(["installed": installed, "hubVersion": hub])
        }
    }

    @objc func download(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), s.hasPrefix("https://"), let url = URL(string: s) else {
            call.reject("Неверная ссылка"); return
        }
        let raw = call.getString("name") ?? "MessangeGo.ipa"
        fileName = String(raw.map { $0.isLetter || $0.isNumber || $0 == "." || $0 == "-" || $0 == "_" ? $0 : "_" })
        task?.cancel()
        pending = call
        let conf = URLSessionConfiguration.default
        conf.requestCachePolicy = .reloadIgnoringLocalCacheData
        conf.timeoutIntervalForRequest = 30
        session = URLSession(configuration: conf, delegate: self, delegateQueue: nil)
        task = session?.downloadTask(with: url)
        task?.resume()
    }

    @objc func cancel(_ call: CAPPluginCall) {
        task?.cancel()
        call.resolve()
    }

    public func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64, totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        let now = Date()
        if now.timeIntervalSince(lastTick) < 0.12 { return }
        lastTick = now
        notifyListeners("progress", data: ["received": totalBytesWritten, "total": totalBytesExpectedToWrite])
    }

    public func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let call = pending else { return }
        pending = nil
        if let http = downloadTask.response as? HTTPURLResponse, http.statusCode != 200 {
            call.reject("Сервер ответил \(http.statusCode)"); return
        }
        do {
            // старые .ipa больше не нужны
            for f in (try? FileManager.default.contentsOfDirectory(at: docs, includingPropertiesForKeys: nil)) ?? [] where f.pathExtension == "ipa" {
                try? FileManager.default.removeItem(at: f)
            }
            let dest = docs.appendingPathComponent(fileName)
            try FileManager.default.moveItem(at: location, to: dest)
            let size = ((try? FileManager.default.attributesOfItem(atPath: dest.path))?[.size] as? NSNumber)?.int64Value ?? 0
            call.resolve(["path": dest.path, "size": size])
        } catch {
            call.reject("Не удалось сохранить файл: \(error.localizedDescription)")
        }
    }

    public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error = error, let call = pending else { return }
        pending = nil
        let cancelled = (error as NSError).code == NSURLErrorCancelled
        call.reject(cancelled ? "Загрузка отменена" : "Ошибка загрузки: \(error.localizedDescription)")
    }

    /// Системное окно «Поделиться»: человек выбирает своё приложение для подписи
    @objc func share(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), FileManager.default.fileExists(atPath: path) else {
            call.reject("Файл не найден — скачайте ещё раз"); return
        }
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else { call.reject("Нет окна"); return }
            let sheet = UIActivityViewController(activityItems: [URL(fileURLWithPath: path)], applicationActivities: nil)
            if let pop = sheet.popoverPresentationController { // iPad
                pop.sourceView = vc.view
                pop.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.maxY - 120, width: 1, height: 1)
                pop.permittedArrowDirections = []
            }
            sheet.completionWithItemsHandler = { _, completed, _, _ in call.resolve(["completed": completed]) }
            vc.present(sheet, animated: true)
        }
    }

    @objc func launch(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIApplication.shared.open(URL(string: "messangego://")!) { ok in
                ok ? call.resolve() : call.reject("MessangeGo не установлен")
            }
        }
    }

    @objc func open(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), s.hasPrefix("https://"), let url = URL(string: s) else { call.reject("Неверная ссылка"); return }
        DispatchQueue.main.async { UIApplication.shared.open(url); call.resolve() }
    }

    // MARK: свой сертификат и подпись внутри Hub

    private func certDict() -> [String: Any] {
        let fm = FileManager.default
        guard fm.fileExists(atPath: HubSign.p12URL.path), fm.fileExists(atPath: HubSign.provisionURL.path),
              let data = try? Data(contentsOf: HubSign.provisionURL), let p = HubSign.profileInfo(data) else { return ["has": false] }
        var r: [String: Any] = ["has": true]
        r["name"] = p["Name"] as? String ?? ""
        r["team"] = p["TeamName"] as? String ?? ""
        if let d = p["ExpirationDate"] as? Date { r["expires"] = ISO8601DateFormatter().string(from: d) }
        r["bundleId"] = HubSign.bundleId(for: p, original: "com.messangego.app")
        r["hasPassword"] = !(Keychain.password() ?? "").isEmpty
        return r
    }

    @objc func certInfo(_ call: CAPPluginCall) {
        var r = certDict()
        guard r["has"] as? Bool == true else { call.resolve(r); return }
        HubSign.validate(p12: HubSign.p12URL, provision: HubSign.provisionURL, password: Keychain.password() ?? "") { error, revoked in
            if let revoked = revoked { r["revoked"] = revoked; r["checked"] = true }
            if let error = error { r["problem"] = error }
            call.resolve(r)
        }
    }

    @objc func certSave(_ call: CAPPluginCall) {
        guard let p12s = call.getString("p12"), let p12 = Data(base64Encoded: p12s) else { call.reject("Выберите файл сертификата .p12"); return }
        guard let provs = call.getString("provision"), let prov = Data(base64Encoded: provs) else { call.reject("Выберите профиль .mobileprovision"); return }
        let password = call.getString("password") ?? ""
        guard let p = HubSign.profileInfo(prov) else { call.reject("Файл .mobileprovision повреждён или это не профиль"); return }
        if let d = p["ExpirationDate"] as? Date, d < Date() { call.reject("Срок этого профиля уже закончился"); return }
        // сначала кладём во временные файлы и проверяем, потом заменяем сохранённые
        let tmpP12 = HubSign.certDir.appendingPathComponent("new.p12")
        let tmpProv = HubSign.certDir.appendingPathComponent("new.mobileprovision")
        do {
            try p12.write(to: tmpP12, options: .atomic)
            try prov.write(to: tmpProv, options: .atomic)
        } catch { call.reject("Не удалось сохранить: \(error.localizedDescription)"); return }
        HubSign.validate(p12: tmpP12, provision: tmpProv, password: password) { error, revoked in
            let fm = FileManager.default
            if let error = error {
                try? fm.removeItem(at: tmpP12); try? fm.removeItem(at: tmpProv)
                call.reject(error); return
            }
            try? fm.removeItem(at: HubSign.p12URL); try? fm.removeItem(at: HubSign.provisionURL)
            do {
                try fm.moveItem(at: tmpP12, to: HubSign.p12URL)
                try fm.moveItem(at: tmpProv, to: HubSign.provisionURL)
            } catch { call.reject("Не удалось сохранить: \(error.localizedDescription)"); return }
            Keychain.save(password)
            var r = self.certDict()
            if let revoked = revoked { r["revoked"] = revoked; r["checked"] = true }
            call.resolve(r)
        }
    }

    @objc func certRemove(_ call: CAPPluginCall) {
        try? FileManager.default.removeItem(at: HubSign.p12URL)
        try? FileManager.default.removeItem(at: HubSign.provisionURL)
        Keychain.clear()
        call.resolve()
    }

    /// Подписать скачанный .ipa своим сертификатом и поставить его на iPhone
    @objc func signInstall(_ call: CAPPluginCall) {
        guard let path = call.getString("path"), FileManager.default.fileExists(atPath: path) else { call.reject("Файл не найден — скачайте ещё раз"); return }
        guard let server = call.getString("server"), server.hasPrefix("https://") else { call.reject("Нет адреса сервера"); return }
        Task.detached {
            do {
                let signed = try HubSign.sign(ipa: URL(fileURLWithPath: path)) { st in self.notifyListeners("stage", data: ["stage": st]) }
                self.notifyListeners("stage", data: ["stage": "upload"])
                var comps = URLComponents(string: server + "/api/ota/upload")!
                comps.queryItems = [URLQueryItem(name: "bundleId", value: signed.bundleId), URLQueryItem(name: "version", value: signed.version), URLQueryItem(name: "title", value: signed.name)]
                var req = URLRequest(url: comps.url!)
                req.httpMethod = "POST"
                req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
                req.timeoutInterval = 180 // сервер мог уснуть — просыпается до минуты
                let (data, resp) = try await URLSession.shared.upload(for: req, fromFile: signed.ipa)
                let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
                guard (resp as? HTTPURLResponse)?.statusCode == 200, let install = json["install"] as? String, let url = URL(string: install) else {
                    throw HubSign.Failure.message(json["error"] as? String ?? "Сервер не принял файл")
                }
                try? FileManager.default.removeItem(at: signed.ipa)
                self.notifyListeners("stage", data: ["stage": "install"])
                await MainActor.run { UIApplication.shared.open(url) }
                call.resolve(["bundleId": signed.bundleId])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }
}
