namespace Timing.Server.Game;

public sealed class ActivePlayerRoundLeaseOptions
{
    public const string SectionName = "ActiveRoundLease";

    public string KeyPrefix { get; set; } = "timing:active-round:v1";

    public int ExpirationGraceMs { get; set; } = 30_000;

    public int OperationTimeoutMs { get; set; } = 750;
}
