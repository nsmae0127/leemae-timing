import Foundation

struct GameCenterProgress: Decodable {
    let leaderboardId: String
    let dayId: String
    let periodStartsAtUnixMs: Int64
    let periodEndsAtUnixMs: Int64
    let serverNowUnixMs: Int64
    let dailyScoreMs: Int?
    let unlockedAchievementIds: [String]
}

enum GameCenterSyncPolicy {
    // Use the server clock plus monotonic request age. The device's wall clock
    // must not move a result into another daily competition.
    static func score(_ progress: GameCenterProgress, expectedLeaderboard: String,
                      occurrenceStartMs: Int64, occurrenceDurationMs: Int64,
                      requestAgeSeconds: TimeInterval) -> Int? {
        guard progress.leaderboardId == expectedLeaderboard,
              let score = progress.dailyScoreMs, score >= 0, score <= Int32.max,
              requestAgeSeconds.isFinite, requestAgeSeconds >= 0, requestAgeSeconds < 60,
              progress.periodStartsAtUnixMs >= 0,
              progress.periodEndsAtUnixMs > progress.periodStartsAtUnixMs,
              progress.periodEndsAtUnixMs - progress.periodStartsAtUnixMs == 86_400_000,
              occurrenceStartMs == progress.periodStartsAtUnixMs,
              occurrenceDurationMs == progress.periodEndsAtUnixMs - progress.periodStartsAtUnixMs,
              progress.serverNowUnixMs >= progress.periodStartsAtUnixMs,
              progress.serverNowUnixMs < progress.periodEndsAtUnixMs,
              progress.periodEndsAtUnixMs - progress.serverNowUnixMs > Int64(requestAgeSeconds * 1000)
        else { return nil }
        return score
    }

    static func achievements(_ progress: GameCenterProgress, allowed: Set<String>,
                             completed: Set<String>) -> [String] {
        Array(Set(progress.unlockedAchievementIds).intersection(allowed).subtracting(completed)).sorted()
    }
}

struct GameCenterConfiguration: Decodable {
    struct Achievement: Decodable { let id: String }
    let leaderboardId: String
    let achievements: [Achievement]

    static func load() throws -> GameCenterConfiguration {
        guard let url = Bundle.main.url(forResource: "game-center", withExtension: "json", subdirectory: "public/data")
        else { throw CocoaError(.fileNoSuchFile) }
        return try JSONDecoder().decode(Self.self, from: Data(contentsOf: url))
    }
}
