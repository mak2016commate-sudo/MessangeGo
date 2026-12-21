import SwiftUI
import UIKit
import Capacitor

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
}
