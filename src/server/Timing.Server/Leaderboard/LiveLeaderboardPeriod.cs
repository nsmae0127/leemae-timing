using System.Globalization;
using Timing.Server.Progression;

namespace Timing.Server.Leaderboard;

public sealed record LiveLeaderboardPeriod(
    string Kind, string LeaderboardId, string DayId, DateOnly Start, DateOnly End,
    bool Previous, long StartsAtUnixMs, long EndsAtUnixMs)
{
    public string CacheKey => $"{Kind}:{Previous}:{DayId}";

    public static LiveLeaderboardPeriod? Resolve(string? kind, bool previous,
        GameCalendarSnapshot calendar, TimeZoneInfo timeZone)
    {
        if (kind is not ("daily" or "weekly" or "monthly") || kind == "daily" && previous) return null;
        var today = DateOnly.ParseExact(calendar.DayId, "yyyyMMdd", CultureInfo.InvariantCulture);
        var start = kind switch
        {
            "weekly" => today.AddDays(-(((int)today.DayOfWeek + 6) % 7)),
            "monthly" => new DateOnly(today.Year, today.Month, 1),
            _ => today,
        };
        if (previous) start = kind == "weekly" ? start.AddDays(-7) : start.AddMonths(-1);
        var end = kind switch { "weekly" => start.AddDays(7), "monthly" => start.AddMonths(1), _ => start.AddDays(1) };
        var id = kind switch
        {
            "weekly" => $"weekly_points:{start:yyyyMMdd}",
            "monthly" => $"monthly_points:{start:yyyyMM}",
            _ => $"daily:{start:yyyyMMdd}",
        };
        return new(kind, id, calendar.DayId, start, end, previous, ToUnixMs(start, timeZone), ToUnixMs(end, timeZone));
    }

    public static long ToUnixMs(DateOnly date, TimeZoneInfo timeZone) =>
        new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(
            DateTime.SpecifyKind(date.ToDateTime(TimeOnly.MinValue), DateTimeKind.Unspecified), timeZone))
        .ToUnixTimeMilliseconds();
}

public sealed record LiveLeaderboardValue(string UserId, double Score, long AchievedAtUnixMs, double BaselineScore);

public interface ILiveLeaderboardSource
{
    Task<IReadOnlyList<LiveLeaderboardValue>> ReadAsync(LiveLeaderboardPeriod period, CancellationToken cancellationToken);
    Task<LeaderboardStanding?> ReadDailyStandingAsync(string leaderboardId, string userId, CancellationToken cancellationToken);
}
