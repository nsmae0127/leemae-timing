namespace Timing.Server.Leaderboard;

public sealed class LeaderboardOptions
{
    public const string SectionName = "Leaderboard";

    public string KeyPrefix { get; set; } = "timing:leaderboard:v1";

    public int DefaultLimit { get; set; } = 10;

    public int MaximumLimit { get; set; } = 100;

    public int RetentionDays { get; set; } = 21;
}
