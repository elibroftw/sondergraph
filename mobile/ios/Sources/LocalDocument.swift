import SwiftUI
import WebKit

struct LocalDocument: UIViewRepresentable {
    let url: URL
    let connect: (String) -> Void

    func makeCoordinator() -> DocumentBridge { DocumentBridge(url: url, connect: connect) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(context.coordinator, forURLScheme: "sglocal")
        config.userContentController.addUserScript(WKUserScript(source: """
            window.SondergraphStorage = Object.freeze({
                read: () => window.prompt('sg-read', ''),
                save: data => window.prompt('sg-save', data) === 'ok',
                openSite: site => window.prompt('sg-open', site)
            });
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let view = WKWebView(frame: .zero, configuration: config)
        view.uiDelegate = context.coordinator
        view.navigationDelegate = context.coordinator
        view.load(URLRequest(url: DocumentBridge.home))
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) {}
    static func dismantleUIView(_ view: WKWebView, coordinator: DocumentBridge) {
        view.stopLoading()
        coordinator.close()
    }
}

final class DocumentBridge: NSObject, WKURLSchemeHandler, WKUIDelegate, WKNavigationDelegate {
    static let home = URL(string: "sglocal://local.sondergraph.invalid/")!
    private let file: URL
    private var scoped: Bool
    private let connect: (String) -> Void
    private var previous: Data?
    private let maximum = 16 * 1024 * 1024

    init(url: URL, connect: @escaping (String) -> Void) {
        file = url
        scoped = url.startAccessingSecurityScopedResource()
        self.connect = connect
        super.init()
    }
    func close() {
        if scoped { file.stopAccessingSecurityScopedResource(); scoped = false }
    }
    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
           let target = action.request.url, let scheme = target.scheme?.lowercased(),
           ["http", "https"].contains(scheme), target.host != nil, target.user == nil, target.password == nil {
            decisionHandler(.cancel)
            UIApplication.shared.open(target)
            return
        }
        decisionHandler(action.request.url == Self.home ? .allow : .cancel)
    }
    func webView(_ view: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.scheme == Self.home.scheme, url.host == Self.home.host,
              let folder = Bundle.main.resourceURL?.appendingPathComponent("wwwroot") else {
            task.didFailWithError(URLError(.badURL)); return
        }
        let path = url.path == "/" ? "index.html" : String(url.path.dropFirst())
        let types = ["html":"text/html", "css":"text/css", "js":"text/javascript",
                     "woff2":"font/woff2", "svg":"image/svg+xml"]
        guard !path.contains(".."), (path == "index.html" || path.hasPrefix("assets/") || path == "favicon.svg"),
              let type = types[(path as NSString).pathExtension],
              let data = try? Data(contentsOf: folder.appendingPathComponent(path)),
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type":type, "Access-Control-Allow-Origin":"*",
                  "Content-Security-Policy":"default-src 'self' sglocal:; style-src 'self' sglocal: 'unsafe-inline'; img-src sglocal: data:; frame-src 'none'; connect-src 'none'"])
        else { task.didFailWithError(URLError(.fileDoesNotExist)); return }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ view: WKWebView, stop task: WKURLSchemeTask) {}

    private func read() throws -> Data {
        if !FileManager.default.fileExists(atPath: file.path) {
            let folder = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                      appropriateFor: nil, create: false)
            guard file == folder.appendingPathComponent("workspace.json") else { throw CocoaError(.fileNoSuchFile) }
            return Data()
        }
        let handle = try FileHandle(forReadingFrom: file)
        defer { try? handle.close() }
        let data = try handle.read(upToCount: maximum + 1) ?? Data()
        guard data.count <= maximum else { throw CocoaError(.fileReadTooLarge) }
        return data
    }

    func webView(_ view: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        guard frame.isMainFrame, frame.request.url == Self.home else { completionHandler(nil); return }
        do {
            switch prompt {
            case "sg-read":
                let data = try read()
                previous = data
                completionHandler(String(data: data, encoding: .utf8))
            case "sg-save":
                guard let text = defaultText, let last = previous, last == (try read()),
                      text.utf8.count <= maximum else { completionHandler(nil); return }
                let data = Data(text.utf8)
                try data.write(to: file, options: .atomic)
                previous = data
                completionHandler("ok")
            case "sg-open":
                completionHandler("ok")
                if let site = defaultText { connect(site) }
            default: completionHandler(nil)
            }
        } catch { completionHandler(nil) }
    }

    func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard let controller = view.window?.rootViewController else { completionHandler(false); return }
        let dialog = UIAlertController(title: "Sondergraph", message: message, preferredStyle: .alert)
        dialog.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        dialog.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        controller.present(dialog, animated: true)
    }
}
