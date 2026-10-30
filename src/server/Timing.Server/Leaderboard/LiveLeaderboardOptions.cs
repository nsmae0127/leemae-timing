namespace Timing.Server.Leaderboard;

public sealed class LiveLeaderboardOptions
{
    public const string SectionName = "LiveLeaderboard";
    public bool Enabled { get; set; }
    public int RefreshIntervalMs { get; set; } = 5_000;
}
