import AuthenticationServices
import Capacitor
import CryptoKit
import Security
import UIKit
#if canImport(UserMessagingPlatform)
import UserMessagingPlatform
#endif

final class TimingViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(TimingNativePlugin())
        webView?.scrollView.bounces = false
    }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portrait }
}

private enum SessionKeychain {
    private static var query: [String: Any] { [kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: Bundle.main.bundleIdentifier! + ".apple-session",
        kSecAttrAccount as String: "session"] }
    static func read() -> String? {
        var item = query
        item[kSecReturnData as String] = true
        item[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(item as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func save(_ token: String) throws {
        clear()
        var item = query
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw NativeError.storage }
    }
    static func clear() { SecItemDelete(query as CFDictionary) }
}

private enum NativeError: Error { case configuration, response(Int), storage, cancelled, credential }

@objc(TimingNativePlugin)
public final class TimingNativePlugin: CAPPlugin, CAPBridgedPlugin, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    public let identifier = "TimingNativePlugin"
    public let jsName = "TimingNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "request", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "adConsentStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "gameCenter", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "account", returnType: CAPPluginReturnPromise)
    ]
    private var authorization: CheckedContinuation<ASAuthorizationAppleIDCredential, Error>?
    private var expectedState: String?
    private var authenticating = false
    private var gameCenterCoordinator: TimingGameCenter?

    @MainActor private func gameCenterController() throws -> TimingGameCenter {
        if let gameCenterCoordinator { return gameCenterCoordinator }
        let coordinator = try TimingGameCenter(presenter: { [weak self] in self?.bridge?.viewController },
            sessionToken: { SessionKeychain.read() }, authenticationChanged: { [weak self] in
                self?.bridge?.webView?.evaluateJavaScript("window.dispatchEvent(new Event('timing-game-center-ready'))", completionHandler: nil)
            }, loadProgress: { [weak self] token in
                guard let self else { throw NativeError.cancelled }
                return try await self.http("/api/ios/game-center/progress", token: token)
            })
        gameCenterCoordinator = coordinator
        return coordinator
    }

    @objc func gameCenter(_ call: CAPPluginCall) {
        Task { @MainActor in
            do { try gameCenterController().handle(call) }
            catch { call.reject("Game Center 설정을 확인하지 못했어요.", "configurationUnavailable") }
        }
    }

    private func metadata() throws -> [String: Any] {
        guard let url = Bundle.main.url(forResource: "timing-build", withExtension: "json", subdirectory: "public"),
              let value = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any] else { throw NativeError.configuration }
        return value
    }
    private func apiURL(_ path: String) throws -> URL {
        guard path.hasPrefix("/api/ios/"), !path.contains(".."), !path.contains("?"), !path.contains("#"),
              let ws = try metadata()["serverWsUrl"] as? String, var parts = URLComponents(string: ws) else { throw NativeError.configuration }
        var allowLocal = false
        #if DEBUG && targetEnvironment(simulator)
        allowLocal = ["127.0.0.1", "localhost"].contains(parts.host ?? "") && parts.scheme == "ws"
        #endif
        guard parts.scheme == "wss" || allowLocal else { throw NativeError.configuration }
        parts.scheme = allowLocal ? "http" : "https"
        parts.path = path
        parts.query = nil
        parts.fragment = nil
        guard let url = parts.url else { throw NativeError.configuration }
        return url
    }
    private func http(_ path: String, method: String = "GET", body: Any? = nil, token: String? = nil) async throws -> [String: Any] {
        var request = URLRequest(url: try apiURL(path))
        request.httpMethod = method
        request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        if let body { request.httpBody = try JSONSerialization.data(withJSONObject: body) }
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw NativeError.configuration }
        guard (200..<300).contains(response.statusCode) else { throw NativeError.response(response.statusCode) }
        if data.isEmpty { return [:] }
        return (try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }

    @objc func authenticate(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard !self.authenticating else { call.reject("이미 로그인 중입니다."); return }
            self.authenticating = true
            defer { self.authenticating = false }
            do {
                #if DEBUG && targetEnvironment(simulator)
                if try self.metadata()["profile"] as? String == "ios-simulator" {
                    call.resolve(["token": "dev:ios-simulator"])
                    return
                }
                #endif
                if let saved = SessionKeychain.read() {
                    do {
                        _ = try await self.http("/api/ios/session", token: saved)
                        try self.resolve(call, token: saved)
                        return
                    } catch NativeError.response(401) { SessionKeychain.clear() }
                }
                // A fresh Apple sign-in may belong to another person. Ask for
                // Game Center sharing again instead of inheriting prior consent.
                try? self.gameCenterController().invalidate()
                let challengeReply = try await self.http("/api/ios/challenge", method: "POST")
                guard let challenge = challengeReply["challenge"] as? String else { throw NativeError.configuration }
                let credential: ASAuthorizationAppleIDCredential = try await withCheckedThrowingContinuation { continuation in
                    self.authorization = continuation
                    let request = ASAuthorizationAppleIDProvider().createRequest()
                    request.requestedScopes = []
                    request.nonce = SHA256.hash(data: Data(challenge.utf8)).map { String(format: "%02x", $0) }.joined()
                    self.expectedState = UUID().uuidString
                    request.state = self.expectedState
                    let controller = ASAuthorizationController(authorizationRequests: [request])
                    controller.delegate = self
                    controller.presentationContextProvider = self
                    controller.performRequests()
                }
                guard let identity = credential.identityToken.flatMap({ String(data: $0, encoding: .utf8) }),
                      let code = credential.authorizationCode.flatMap({ String(data: $0, encoding: .utf8) }) else { throw NativeError.credential }
                let response = try await self.http("/api/ios/session", method: "POST", body: ["challenge": challenge, "identityToken": identity, "authorizationCode": code])
                guard let token = response["sessionToken"] as? String else { throw NativeError.credential }
                try SessionKeychain.save(token)
                try self.resolve(call, token: token)
            } catch is URLError {
                call.reject("서버에 다시 연결하고 있어요.", "networkUnavailable")
            } catch NativeError.response(let status) where status == 408 || status == 429 || status >= 500 {
                call.reject("서버에 다시 연결하고 있어요.", "serviceUnavailable")
            } catch let error as ASAuthorizationError where error.code == .canceled {
                call.reject("Apple 로그인을 취소했어요.", "signInCancelled")
            } catch {
                call.reject("Apple 로그인에 실패했어요. 다시 연결해 주세요.", "signInFailed")
            }
        }
    }
    private func resolve(_ call: CAPPluginCall, token: String) throws {
        let data = try JSONSerialization.data(withJSONObject: ["scheme": "appleSession", "sessionToken": token])
        call.resolve(["token": String(data: data, encoding: .utf8)!])
    }
    public func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization result: ASAuthorization) {
        let pending = authorization; authorization = nil
        guard let credential = result.credential as? ASAuthorizationAppleIDCredential,
              credential.state == expectedState else { pending?.resume(throwing: NativeError.credential); return }
        pending?.resume(returning: credential)
    }
    public func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        let pending = authorization; authorization = nil
        pending?.resume(throwing: error)
    }
    public func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        bridge!.viewController!.view.window!
    }

    @objc func request(_ call: CAPPluginCall) {
        guard let path = call.getString("path"),
              ["/api/ios/ads/opportunity", "/api/ios/share/opportunity"].contains(path) else { call.reject("지원하지 않는 요청입니다."); return }
        Task { @MainActor in
            do { call.resolve(["data": try await self.http(path, method: "POST", token: SessionKeychain.read())]) }
            catch { call.reject("서버에 연결하지 못했어요.") }
        }
    }

    @objc func adConsentStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            #if canImport(UserMessagingPlatform)
            call.resolve(["canRequestAds": ConsentInformation.shared.canRequestAds])
            #else
            call.resolve(["canRequestAds": false])
            #endif
        }
    }

    @objc func account(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let action = call.getString("action") {
                if action == "gameCenterLeaderboard" || action == "gameCenterAchievements" {
                    do { try self.gameCenterController().handle(call, action: action == "gameCenterLeaderboard" ? "leaderboard" : "achievements") }
                    catch { call.reject("Game Center 설정을 확인하지 못했어요.", "configurationUnavailable") }
                    return
                }
                guard ["privacy", "support", "adPrivacy", "logout", "delete"].contains(action) else {
                    call.reject("지원하지 않는 계정 메뉴입니다.")
                    return
                }
                self.performAccountAction(action)
                call.resolve()
                return
            }
            let sheet = UIAlertController(title: "계정 및 설정", message: "Apple 계정으로 진행 기록을 보관합니다.", preferredStyle: .actionSheet)
            sheet.addAction(UIAlertAction(title: "개인정보 처리방침", style: .default) { _ in self.performAccountAction("privacy") })
            if self.publicURL("supportUrl") != nil {
                sheet.addAction(UIAlertAction(title: "고객 지원", style: .default) { _ in self.performAccountAction("support") })
            }
            if (try? self.metadata()["iosAdsEnabled"] as? Bool) == true {
                sheet.addAction(UIAlertAction(title: "광고 개인정보 설정", style: .default) { _ in self.performAccountAction("adPrivacy") })
            }
            sheet.addAction(UIAlertAction(title: "로그아웃", style: .default) { _ in self.performAccountAction("logout") })
            sheet.addAction(UIAlertAction(title: "계정 삭제", style: .destructive) { _ in self.performAccountAction("delete") })
            sheet.addAction(UIAlertAction(title: "닫기", style: .cancel))
            sheet.popoverPresentationController?.sourceView = self.bridge?.viewController?.view
            sheet.popoverPresentationController?.sourceRect = self.bridge?.viewController?.view.bounds ?? .zero
            self.bridge?.viewController?.present(sheet, animated: true)
            call.resolve()
        }
    }
    @MainActor private func performAccountAction(_ action: String) {
        switch action {
        case "privacy":
            if let url = publicURL("privacyUrl") { UIApplication.shared.open(url) }
            else { showMessage("개인정보 안내", "이 앱은 Apple 계정 식별자와 플레이 기록을 iOS 전용 서버에 저장합니다. 이름과 이메일은 요청하지 않습니다. 계정 삭제에서 기록 삭제를 요청할 수 있습니다.") }
        case "support":
            if let url = publicURL("supportUrl") { UIApplication.shared.open(url) }
        case "adPrivacy":
            if (try? metadata()["iosAdsEnabled"] as? Bool) == true {
                bridge?.webView?.evaluateJavaScript("window.dispatchEvent(new Event('timing-ad-privacy'))", completionHandler: nil)
            }
        case "logout":
            endSession(deleteAccount: false)
        case "delete":
            let confirmation = UIAlertController(title: "계정을 삭제할까요?", message: "타이밍 서버의 스테이지 진행, 칭호, 티켓과 랭킹 기록이 삭제됩니다. 삭제한 기록은 복구할 수 없습니다. Game Center 기록은 Apple 계정에서 별도로 관리됩니다.", preferredStyle: .alert)
            confirmation.addAction(UIAlertAction(title: "취소", style: .cancel))
            confirmation.addAction(UIAlertAction(title: "삭제 요청", style: .destructive) { _ in self.endSession(deleteAccount: true) })
            bridge?.viewController?.present(confirmation, animated: true)
        default: break
        }
    }
    private func publicURL(_ key: String) -> URL? {
        guard let value = try? metadata()[key] as? String, let url = URL(string: value),
              url.scheme == "https", url.host != nil, url.user == nil, url.password == nil else { return nil }
        return url
    }
    @MainActor private func endSession(deleteAccount: Bool) {
        Task { @MainActor in
            do {
                #if DEBUG && targetEnvironment(simulator)
                if try self.metadata()["profile"] as? String != "ios-simulator" {
                    _ = try await self.http(deleteAccount ? "/api/ios/account" : "/api/ios/session", method: "DELETE", token: SessionKeychain.read())
                }
                #else
                _ = try await self.http(deleteAccount ? "/api/ios/account" : "/api/ios/session", method: "DELETE", token: SessionKeychain.read())
                #endif
                self.gameCenterCoordinator?.invalidate()
                SessionKeychain.clear()
                // Clear only this app's WebView storage after a successful server response.
                self.bridge?.webView?.evaluateJavaScript("localStorage.clear(); sessionStorage.clear();", completionHandler: nil)
                self.showMessage(deleteAccount ? "삭제 요청을 접수했어요" : "로그아웃했어요",
                    deleteAccount ? "Apple 연결과 서버 기록을 삭제하고 있습니다. 삭제가 끝나면 새 계정으로 시작할 수 있어요." : "확인을 누르면 Apple 로그인 화면으로 돌아갑니다.") {
                    self.bridge?.webView?.reload()
                }
            } catch { self.showMessage("요청을 완료하지 못했어요", "인터넷 연결을 확인하고 다시 시도해 주세요.") }
        }
    }
    @MainActor private func showMessage(_ title: String, _ message: String, onDismiss: (() -> Void)? = nil) {
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in onDismiss?() })
        bridge?.viewController?.present(alert, animated: true)
    }
}
