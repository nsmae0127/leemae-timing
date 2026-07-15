namespace Timing.Server.Leaderboard;

public sealed class PointLedgerOptions
{
    public const string SectionName = "PointLedger";
    public const string DefaultKeyPrefix = "timing:point-ledger:v1";

    public string KeyPrefix { get; set; } = DefaultKeyPrefix;
}
