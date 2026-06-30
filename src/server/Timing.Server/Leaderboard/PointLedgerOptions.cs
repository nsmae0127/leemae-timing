namespace Timing.Server.Leaderboard;

public sealed class PointLedgerOptions
{
    public const string SectionName = "PointLedger";

    public string KeyPrefix { get; set; } = "timing:point-ledger:v1";
}
