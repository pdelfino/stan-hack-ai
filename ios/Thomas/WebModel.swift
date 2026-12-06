// The web view that shows the web app. No script goes into the page and nothing in it is changed.
// The data store is the default persistent one, so the sign-in survives a restart of the app.

import SwiftUI
import UIKit
import WebKit

@MainActor
final class WebModel: NSObject, ObservableObject {
    let base: BaseAddress
    let webView: WKWebView

    @Published private(set) var url: URL?
    @Published private(set) var canGoBack = false
    @Published private(set) var loadFailed = false

    private var observers: [NSKeyValueObservation] = []
    /// The last address the main frame was asked to load, when "Try again" may load it again (Retry.remembers).
    private var askedURL: URL?
    /// The address whose load failed, for "Try again". After a failed load the web view still shows the
    /// page before, so its own address would lose a scanned code that did not load.
    private var failedURL: URL?

    init(base: BaseAddress) {
        self.base = base
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        // The page polls a fragment to stay live; the address only changes on a real page change.
        observers = [
            webView.observe(\.url, options: [.initial, .new]) { [weak self] view, _ in
                MainActor.assumeIsolated { self?.url = view.url }
            },
            webView.observe(\.canGoBack, options: [.initial, .new]) { [weak self] view, _ in
                MainActor.assumeIsolated { self?.canGoBack = view.canGoBack }
            },
        ]
        // Under the unit tests the app is only a host: it opens nothing on the network.
        if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] == nil {
            webView.load(URLRequest(url: base.homeURL))
        }
    }

    var cookieStore: WKHTTPCookieStore { webView.configuration.websiteDataStore.httpCookieStore }

    /// Loads an address of the web app (a scanned code).
    func open(_ url: URL) {
        guard LinkRoute.decide(url, base: base) == .inApp else { return }
        loadFailed = false
        askedURL = url
        webView.load(URLRequest(url: url))
    }

    func goBack() {
        if webView.canGoBack { webView.goBack() }
    }

    func retry() {
        let action = Retry.action(failed: failedURL, current: webView.url, base: base)
        loadFailed = false
        failedURL = nil
        switch action {
        case let .load(url): webView.load(URLRequest(url: url))
        case .reload: webView.reload()
        case .home: webView.load(URLRequest(url: base.homeURL))
        }
    }

    fileprivate func handOff(_ url: URL) {
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    fileprivate func failed(_ error: Error) {
        let ns = error as NSError
        // A load cancelled by a new one, or stopped because a link was handed to the system, is no failure.
        guard LoadError.isFailure(domain: ns.domain, code: ns.code) else { return }
        failedURL = askedURL
        loadFailed = true
    }
}

extension WebModel: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        let route = LinkRoute.decide(url, base: base)
        let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        switch route {
        case .inApp:
            if mainFrame {
                let again = Retry.remembers(
                    method: navigationAction.request.httpMethod,
                    backForward: navigationAction.navigationType == .backForward
                )
                askedURL = again ? url : nil
            }
            decisionHandler(.allow)
        case .system:
            // Only a page change goes to the system, never a frame inside a page.
            if mainFrame { handOff(url) }
            decisionHandler(.cancel)
        case .block:
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        loadFailed = false
        failedURL = nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }
}

extension WebModel: WKUIDelegate {
    /// A link that asks for a new window opens in this one, or in the system when it leaves the app.
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = navigationAction.request.url else { return nil }
        switch LinkRoute.decide(url, base: base) {
        case .inApp: webView.load(navigationAction.request)
        case .system: handOff(url)
        case .block: break
        }
        return nil
    }
}

/// The web view inside SwiftUI.
struct WebViewContainer: UIViewRepresentable {
    let webView: WKWebView

    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
