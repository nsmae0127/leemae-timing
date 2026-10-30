import Foundation

@main
struct GameCenterPolicyChecks {
    static func main() throws {
        let start: Int64 = 1_792_162_800_000
        let end = start + 86_400_000
        let id = "com.leemae.timing.daily.precision"
        func progress(score: Int? = 0, now: Int64? = nil, leaderboard: String? = nil) -> GameCenterProgress {
            GameCenterProgress(leaderboardId: leaderboard ?? id, dayId: "20261029", periodStartsAtUnixMs: start,
                periodEndsAtUnixMs: end, serverNowUnixMs: now ?? (start + 60_000), dailyScoreMs: score,
                unlockedAchievementIds: ["first", "first", "unknown", "already"])
        }
        func score(_ value: GameCenterProgress, occurrence: Int64? = nil, duration: Int64 = 86_400_000, age: Double = 0.1) -> Int? {
            GameCenterSyncPolicy.score(value, expectedLeaderboard: id, occurrenceStartMs: occurrence ?? start,
                occurrenceDurationMs: duration, requestAgeSeconds: age)
        }
        precondition(score(progress()) == 0, "Perfect zero must not be treated as missing")
        precondition(score(progress(score: 18)) == 18)
        precondition(score(progress(score: nil)) == nil)
        precondition(score(progress(score: -1)) == nil)
        precondition(score(progress(score: Int(Int32.max) + 1)) == nil)
        precondition(score(progress(leaderboard: "another-board")) == nil)
        precondition(score(progress(), occurrence: end) == nil, "Never post yesterday's score to today's occurrence")
        precondition(score(progress(), duration: 7 * 86_400_000) == nil)
        precondition(score(progress(now: start - 1)) == nil)
        precondition(score(progress(now: end)) == nil)
        precondition(score(progress(now: end - 500), age: 0.1) == 0)
        precondition(score(progress(now: end - 500), age: 0.6) == nil, "Network age may expire the snapshot")
        precondition(score(progress(), age: .nan) == nil)
        precondition(score(progress(), age: -1) == nil)
        precondition(score(progress(), age: 60) == nil)
        precondition(GameCenterSyncPolicy.achievements(progress(), allowed: ["first", "already"], completed: ["already"]) == ["first"])
        let json = """
        {"leaderboardId":"\(id)","dayId":"20261029","periodStartsAtUnixMs":\(start),"periodEndsAtUnixMs":\(end),"serverNowUnixMs":\(start + 1000),"dailyScoreMs":0,"unlockedAchievementIds":[]}
        """
        let decoded = try JSONDecoder().decode(GameCenterProgress.self, from: Data(json.utf8))
        precondition(score(decoded) == 0)
        print("Game Center native policy: 17 checks passed")
    }
}
