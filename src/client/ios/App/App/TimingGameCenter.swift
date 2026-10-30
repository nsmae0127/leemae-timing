import Capacitor
import GameKit
import UIKit

@MainActor
final class TimingGameCenter: NSObject, GKGameCenterControllerDelegate {
    private enum Failure: Error { case configuration, sessionChanged, unavailable }
    private struct Presentation {
        let call: CAPPluginCall
        let screen: String
        let id = UUID()
    }
    private let presenter: () -> UIViewController?
    private let sessionToken: () -> String?
    private let loadProgress: (String) async throws -> [String: Any]
    private let authenticationChanged: () -> Void
    private let configuration: GameCenterConfiguration
    private var initialized = false
    private var loginController: UIViewController?
    private var pending: Presentation?
    private var authenticationFinished = false
    private var syncing: Task<Bool, Error>?
    private var cacheSession: String?
    private var cachePlayer: String?
    private var completed: Set<String> = []
    private var achievementsLoaded = false
    private var previousDaily: (day: String, score: Int)?
    private var hasSynced = false
    private var presenting = false
    private let sharingPreference = "timing.gameCenter.sharingEnabled.v1"
    private var sharingEnabled: Bool { UserDefaults.standard.bool(forKey: sharingPreference) }

    init(presenter: @escaping () -> UIViewController?, sessionToken: @escaping () -> String?,
         authenticationChanged: @escaping () -> Void,
         loadProgress: @escaping (String) async throws -> [String: Any]) throws {
        self.presenter = presenter
        self.sessionToken = sessionToken
        self.loadProgress = loadProgress
        self.authenticationChanged = authenticationChanged
        self.configuration = try GameCenterConfiguration.load()
        super.init()
    }

    func handle(_ call: CAPPluginCall, action: String? = nil) {
        let action = action ?? call.getString("action")
        switch action {
        case "initialize":
            if sharingEnabled { initialize() }
            call.resolve(["authenticated": GKLocalPlayer.local.isAuthenticated])
        case "sync":
            if sharingEnabled { initialize() }
            Task {
                do { call.resolve(["synced": try await synchronize(), "authenticated": GKLocalPlayer.local.isAuthenticated]) }
                catch { call.reject("Game Center 기록을 나중에 다시 동기화할게요.", "syncUnavailable") }
            }
        case "leaderboard", "achievements":
            guard pending == nil, !presenting, sessionToken() != nil else {
                call.reject("잠시 후 다시 열어 주세요.", "presentationBusy"); return
            }
            pending = Presentation(call: call, screen: action!)
            if sharingEnabled { authenticateAndOpen() }
            else { requestSharing() }
        default: call.reject("지원하지 않는 Game Center 메뉴입니다.", "invalidAction")
        }
    }

    private func requestSharing() {
        guard let presenter = presenter(), presenter.presentedViewController == nil else {
            failPending("열려 있는 화면을 닫고 다시 시도해 주세요.", code: "presentationBusy"); return
        }
        let alert = UIAlertController(title: "Game Center 연결", message: "오늘의 최고 기록과 달성한 도전 과제를 Apple Game Center에 보냅니다. Game Center 닉네임과 기록은 친구·전체 랭킹에 표시될 수 있어요. 연결하지 않아도 게임을 이용할 수 있습니다.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "나중에", style: .cancel) { [weak self] _ in
            self?.failPending("Game Center를 연결하지 않았어요. 게임은 계속 이용할 수 있어요.", code: "sharingDeclined")
        })
        alert.addAction(UIAlertAction(title: "연결하기", style: .default) { [weak self, weak alert] _ in
            guard let self else { return }
            self.presenting = true
            alert?.dismiss(animated: true) {
                self.presenting = false
                guard self.pending != nil, self.sessionToken() != nil else { return }
                UserDefaults.standard.set(true, forKey: self.sharingPreference)
                self.authenticateAndOpen()
            }
        })
        presenter.present(alert, animated: true)
    }

    private func authenticateAndOpen() {
        initialize()
        if GKLocalPlayer.local.isAuthenticated { openPendingDashboard() }
        else if loginController != nil { presentLogin() }
        else if authenticationFinished {
            failPending("iPhone 설정의 Game Center에 로그인한 뒤 다시 열어 주세요.", code: "signInRequired")
        } else {
            let requestID = pending?.id
            Task {
                try? await Task.sleep(nanoseconds: 30_000_000_000)
                if self.pending?.id == requestID, self.loginController == nil, !GKLocalPlayer.local.isAuthenticated {
                    self.failPending("Game Center에 연결하지 못했어요. 다시 시도해 주세요.", code: "authenticationUnavailable")
                }
            }
        }
    }

    private func initialize() {
        guard !initialized else { return }
        initialized = true
        GKLocalPlayer.local.authenticateHandler = { [weak self] viewController, error in
            Task { @MainActor in
                guard let self else { return }
                if let viewController {
                    self.loginController = viewController
                    // Game Center is optional. Only a deliberate menu tap may
                    // show its sign-in sheet; launch/reconnect never interrupts play.
                    if self.sharingEnabled, self.pending != nil { self.presentLogin() }
                    return
                }
                self.authenticationFinished = true
                self.authenticationChanged()
                if !GKLocalPlayer.local.isAuthenticated {
                    self.clearCache()
                    self.failPending("Game Center 로그인을 완료하지 않았어요. 게임은 계속 이용할 수 있어요.", code: "signInCancelled")
                    self.loginController = nil
                    return
                }
                self.openPendingDashboard()
                self.loginController = nil
            }
        }
    }

    private func presentLogin() {
        guard let loginController, let presenter = presenter() else {
            failPending("Game Center 화면을 열지 못했어요.", code: "presentationUnavailable"); return
        }
        if presenter.presentedViewController === loginController { return }
        guard presenter.presentedViewController == nil else {
            failPending("열려 있는 화면을 닫고 다시 시도해 주세요.", code: "presentationBusy"); return
        }
        presenter.present(loginController, animated: true)
    }

    private func openPendingDashboard() {
        guard sharingEnabled, let request = pending else { return }
        // Consume immediately so repeated GameKit authentication callbacks do
        // not present the same dashboard or resolve one bridge call twice.
        pending = nil
        presenting = true
        let originalToken = sessionToken()
        let originalPlayer = GKLocalPlayer.local.gamePlayerID
        let presentedLogin = loginController
        Task {
            defer { presenting = false }
            guard GKLocalPlayer.local.isAuthenticated, originalToken != nil, sessionToken() == originalToken,
                  GKLocalPlayer.local.gamePlayerID == originalPlayer,
                  let presenter = presenter() else {
                request.call.reject("Game Center 연결 상태를 다시 확인해 주세요.", "signInRequired"); return
            }
            if let presentedLogin, presenter.presentedViewController === presentedLogin {
                await withCheckedContinuation { continuation in
                    presentedLogin.dismiss(animated: true) { continuation.resume() }
                }
            }
            guard presenter.presentedViewController == nil else {
                request.call.reject("열려 있는 화면을 닫고 다시 시도해 주세요.", "presentationBusy"); return
            }
            let controller = request.screen == "leaderboard"
                ? GKGameCenterViewController(leaderboardID: configuration.leaderboardId, playerScope: .friendsOnly, timeScope: .allTime)
                : GKGameCenterViewController(state: .achievements)
            controller.gameCenterDelegate = self
            presenter.present(controller, animated: true) {
                request.call.resolve(["authenticated": true])
            }
            Task { _ = try? await synchronize() }
        }
    }

    private func failPending(_ message: String, code: String) {
        pending?.call.reject(message, code)
        pending = nil
    }

    nonisolated func gameCenterViewControllerDidFinish(_ gameCenterViewController: GKGameCenterViewController) {
        Task { @MainActor in gameCenterViewController.dismiss(animated: true) }
    }

    func invalidate() {
        syncing?.cancel()
        clearCache()
        UserDefaults.standard.removeObject(forKey: sharingPreference)
        failPending("계정이 변경되었어요. 다시 로그인해 주세요.", code: "sessionChanged")
    }

    private func clearCache() {
        cacheSession = nil
        cachePlayer = nil
        completed.removeAll()
        achievementsLoaded = false
        previousDaily = nil
        hasSynced = false
    }

    private func checkSession(_ token: String, _ player: String) throws {
        try Task.checkCancellation()
        guard sessionToken() == token, GKLocalPlayer.local.isAuthenticated,
              GKLocalPlayer.local.gamePlayerID == player else { throw Failure.sessionChanged }
    }

    private func synchronize() async throws -> Bool {
        guard sharingEnabled, GKLocalPlayer.local.isAuthenticated, let token = sessionToken() else { return false }
        if let syncing { return try await syncing.value }
        let player = GKLocalPlayer.local.gamePlayerID
        if cacheSession != token || cachePlayer != player {
            clearCache()
            cacheSession = token
            cachePlayer = player
        }
        let task = Task { try await self.submitProgress(token: token, player: player) }
        syncing = task
        defer { syncing = nil }
        return try await task.value
    }

    private func submitProgress(token: String, player: String) async throws -> Bool {
        let requestStart = ProcessInfo.processInfo.systemUptime
        let json = try await loadProgress(token)
        let progress = try JSONDecoder().decode(GameCenterProgress.self, from: JSONSerialization.data(withJSONObject: json))
        try checkSession(token, player)
        guard progress.leaderboardId == configuration.leaderboardId else { throw Failure.configuration }

        if !achievementsLoaded {
            let existing = try await GKAchievement.loadAchievements()
            try checkSession(token, player)
            completed = Set(existing.filter { $0.percentComplete >= 100 }.map(\.identifier))
            achievementsLoaded = true
        }
        let allowed = Set(configuration.achievements.map(\.id))
        let newIDs = GameCenterSyncPolicy.achievements(progress, allowed: allowed, completed: completed)
        if !newIDs.isEmpty {
            let reports = newIDs.map { id in
                let achievement = GKAchievement(identifier: id)
                achievement.percentComplete = 100
                achievement.showsCompletionBanner = hasSynced
                return achievement
            }
            try checkSession(token, player)
            try await GKAchievement.report(reports)
            try checkSession(token, player)
            completed.formUnion(newIDs)
        }

        if let score = progress.dailyScoreMs,
           previousDaily?.day != progress.dayId || score < (previousDaily?.score ?? Int.max) {
            let boards = try await GKLeaderboard.loadLeaderboards(IDs: [configuration.leaderboardId])
            try checkSession(token, player)
            guard let board = boards.first, board.type == .recurring,
                  let start = board.startDate else { throw Failure.configuration }
            if let verifiedScore = GameCenterSyncPolicy.score(progress, expectedLeaderboard: configuration.leaderboardId,
                    occurrenceStartMs: Int64((start.timeIntervalSince1970 * 1000).rounded()),
                    occurrenceDurationMs: Int64((board.duration * 1000).rounded()),
                    requestAgeSeconds: ProcessInfo.processInfo.systemUptime - requestStart) {
                // Use this occurrence, never the class method that could submit
                // yesterday's snapshot to a newly-started leaderboard.
                try checkSession(token, player)
                try await board.submitScore(verifiedScore, context: 0, player: GKLocalPlayer.local)
                try checkSession(token, player)
                previousDaily = (progress.dayId, verifiedScore)
            }
        }
        hasSynced = true
        return true
    }
}
