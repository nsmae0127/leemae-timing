using Timing.Server.Progression;

namespace Timing.Server.Leaderboard;

public static class LeaderboardIdResolver
{
    public static string Resolve(string? requestedId, GameCalendarSnapshot calendar)
    {
        if (string.Equals(requestedId, "daily", StringComparison.OrdinalIgnoreCase))
        {
            return $"daily:{calendar.DayId}";
        }

        if (string.Equals(requestedId, "weekly", StringComparison.OrdinalIgnoreCase))
        {
            return $"weekly_points:{calendar.SeasonId}";
        }

        if (string.Equals(requestedId, "monthly", StringComparison.OrdinalIgnoreCase))
        {
            return $"monthly_points:{calendar.DayId[..6]}";
        }

        if (string.Equals(requestedId, "alltime", StringComparison.OrdinalIgnoreCase))
        {
            return "alltime_points";
        }

        return requestedId ?? $"daily:{calendar.DayId}";
    }
}
