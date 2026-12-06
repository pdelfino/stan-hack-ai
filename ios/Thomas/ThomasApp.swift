// The iPhone app of Thomas: the web app in a web view, a scanner for its codes,
// and on the page of a stamp, the distance between the two phones.

import SwiftUI

@main
struct ThomasApp: App {
    @StateObject private var web: WebModel
    @StateObject private var near: NearMeasurer

    init() {
        let base = BaseAddress.fromBundle()
        let web = WebModel(base: base)
        _web = StateObject(wrappedValue: web)
        _near = StateObject(wrappedValue: NearMeasurer(client: NearClient(base: base, cookieStore: web.cookieStore)))
    }

    var body: some Scene {
        WindowGroup {
            ContentView(web: web, near: near)
        }
    }
}

struct ContentView: View {
    @ObservedObject var web: WebModel
    @ObservedObject var near: NearMeasurer
    @State private var scanning = false

    private static let paper = Color("Paper")
    private static let ink = Color(red: 0x1A / 255, green: 0x17 / 255, blue: 0x14 / 255)

    var body: some View {
        VStack(spacing: 0) {
            bar
            if let line = near.line {
                Text(line)
                    .font(.footnote)
                    .foregroundStyle(ContentView.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 6)
                    .background(ContentView.ink.opacity(0.06))
                    .accessibilityAddTraits(.updatesFrequently)
            }
            ZStack {
                WebViewContainer(webView: web.webView)
                if web.loadFailed {
                    VStack(spacing: 12) {
                        Text(Words.pageDidNotLoad)
                            .multilineTextAlignment(.center)
                            .foregroundStyle(ContentView.ink)
                        Button(Words.tryAgain) { web.retry() }
                            .buttonStyle(.bordered)
                    }
                    .padding(24)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(ContentView.paper)
                }
            }
        }
        .background(ContentView.paper.ignoresSafeArea())
        .onChange(of: web.url) { _, url in near.follow(url) }
        .onAppear { near.follow(web.url) }
        .fullScreenCover(isPresented: $scanning) {
            ScannerScreen(
                base: web.base,
                onFound: { url in
                    scanning = false
                    web.open(url)
                },
                onCancel: { scanning = false }
            )
        }
    }

    private var bar: some View {
        HStack(spacing: 12) {
            if web.canGoBack {
                Button {
                    web.goBack()
                } label: {
                    Label(Words.back, systemImage: "chevron.backward")
                }
            }
            Text(Brand.appName)
                .font(.headline)
            Spacer()
            Button(Words.scanButton) { scanning = true }
        }
        .foregroundStyle(ContentView.ink)
        .padding(.horizontal, 16)
        .frame(height: 44)
        .background(ContentView.paper)
    }
}
