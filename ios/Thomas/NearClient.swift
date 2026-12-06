// The three near routes of the web app, called with the session cookie of the web view.
// The cookie is read from the web view's cookie store (it is httpOnly; no page script can read it).
// Nothing here logs a cookie or a token.

import Foundation
import WebKit

@MainActor
final class NearClient {
    let base: BaseAddress
    private let cookieStore: WKHTTPCookieStore
    private let session: URLSession

    init(base: BaseAddress, cookieStore: WKHTTPCookieStore) {
        self.base = base
        self.cookieStore = cookieStore
        let config = URLSessionConfiguration.ephemeral
        // The cookie is set by hand on each request. This session keeps none and caches nothing.
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 10
        session = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    }

    /// GET /stamps/:stamp/near.
    func read(stamp: String) async -> (NearOutcome, NearReply?) {
        guard var request = await request(path: "/stamps/\(stamp)/near") else { return (.later, nil) }
        request.httpMethod = "GET"
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (outcome, data) = await send(request)
        guard outcome == .ok else { return (outcome, nil) }
        guard let data, let reply = NearReply.decode(data) else { return (.later, nil) }
        return (.ok, reply)
    }

    /// POST /stamps/:stamp/near/token with the form field token.
    func sendToken(stamp: String, base64Token: String) async -> NearOutcome {
        await post(path: "/stamps/\(stamp)/near/token", fields: [("token", base64Token)])
    }

    /// POST /stamps/:stamp/near/distance with the form field cm.
    func sendDistance(stamp: String, cm: Int) async -> NearOutcome {
        await post(path: "/stamps/\(stamp)/near/distance", fields: [("cm", String(cm))])
    }

    private func post(path: String, fields: [(String, String)]) async -> NearOutcome {
        guard var request = await request(path: path) else { return .later }
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(FormBody.encode(fields).utf8)
        return await send(request).0
    }

    private func request(path: String) async -> URLRequest? {
        guard let url = base.url(path: path) else { return nil }
        var request = URLRequest(url: url)
        // The server refuses a POST whose Origin is not its own.
        request.setValue(base.origin, forHTTPHeaderField: "Origin")
        let cookies = await cookieStore.allCookies()
        if let header = CookieRules.header(from: cookies, for: url) {
            request.setValue(header, forHTTPHeaderField: "Cookie")
        }
        return request
    }

    private func send(_ request: URLRequest) async -> (NearOutcome, Data?) {
        do {
            let (data, response) = try await session.data(for: request)
            return (NearOutcome.of(status: (response as? HTTPURLResponse)?.statusCode), data)
        } catch {
            return (.later, nil)
        }
    }
}

/// A redirect is answered as it is, never followed: these routes answer with JSON or nothing.
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(
        _ session: URLSession,
        task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}
