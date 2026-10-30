using System.Text.Json;
using Microsoft.Extensions.Options;
using Timing.Server.Achievements;
using Timing.Server.Leaderboard;
using Timing.Server.Progression;

namespace Timing.Server.GameCenter;

public sealed class GameCenterCatalog
{
    public string LeaderboardId { get; }
    public IReadOnlyDictionary<string, string> AchievementIds { get; }

    public GameCenterCatalog(AchievementCatalog achievements)
    {
        using var document = JsonDocument.Parse(File.ReadAllText(
            Path.Combine(AppContext.BaseDirectory, "data", "game-center.json")));
        var root = document.RootElement;
        LeaderboardId = root.GetProperty("leaderboardId").GetString()!;
        var ids = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var entry in root.GetProperty("achievements").EnumerateArray())
        {
            var sourceId = entry.GetProperty("sourceId").GetString()!;
            var id = entry.GetProperty("id").GetString()!;
            if (!achievements.TryGet(sourceId, out _) || !id.StartsWith("com.leemae.timing.", StringComparison.Ordinal))
                throw new InvalidOperationException("Invalid Game Center achievement mapping.");
            ids.Add(sourceId, id);
        }
        if (ids.Count != 5 || ids.Values.Distinct(StringComparer.Ordinal).Count() != ids.Count ||
            !LeaderboardId.StartsWith("com.leemae.timing.", StringComparison.Ordinal))
            throw new InvalidOperationException("Invalid Game Center catalog.");
        AchievementIds = ids;
    }
}

// Read-only projection. The client cannot submit a score, another user ID or an
// achievement to this endpoint. Game Center never changes the game's own stores.
public sealed class GameCenterProgressService(
    ILeaderboardRepository leaderboards,
    IAchievementRepository achievements,
    GameCalendar calendar,
    IOptions<GameCalendarOptions> calendarOptions,
    GameCenterCatalog catalog,
    TimeProvider clock)
{
    private readonly TimeZoneInfo timeZone = TimeZoneInfo.FindSystemTimeZoneById(calendarOptions.Value.TimeZoneId);

    public async Task<GameCenterProgress> GetAsync(string userId, CancellationToken ct)
    {
        var day = calendar.GetCurrent();
        var period = LiveLeaderboardPeriod.Resolve("daily", false, day, timeZone)!;
        var standingTask = leaderboards.GetPlayerStandingAsync(period.LeaderboardId, userId, ct);
        var profileTask = achievements.GetProfileAsync(userId, ct);
        await Task.WhenAll(standingTask, profileTask);

        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        long? score = null;
        if (now >= period.StartsAtUnixMs && now < period.EndsAtUnixMs &&
            standingTask.Result is { } standing && double.IsFinite(standing.ScoreMs) &&
            standing.ScoreMs >= 0 && standing.ScoreMs <= int.MaxValue)
            score = checked((long)Math.Round(standing.ScoreMs, MidpointRounding.AwayFromZero));

        var unlocked = profileTask.Result.Unlocked
            .Where(item => catalog.AchievementIds.ContainsKey(item.Id))
            .Select(item => catalog.AchievementIds[item.Id])
            .Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        return new(catalog.LeaderboardId, day.DayId, period.StartsAtUnixMs,
            period.EndsAtUnixMs, now, score, unlocked);
    }
}

public sealed record GameCenterProgress(
    string LeaderboardId,
    string DayId,
    long PeriodStartsAtUnixMs,
    long PeriodEndsAtUnixMs,
    long ServerNowUnixMs,
    long? DailyScoreMs,
    IReadOnlyList<string> UnlockedAchievementIds);
