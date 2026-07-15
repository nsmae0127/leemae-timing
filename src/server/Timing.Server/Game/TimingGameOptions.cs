namespace Timing.Server.Game;

public sealed class TimingGameOptions
{
    public const string SectionName = "TimingGame";

    public int TargetDurationMs { get; set; } = 10_000;

    public double PerfectToleranceMs { get; set; } = 10;

    public int StartLeadTimeMs { get; set; } = 1_500;

    public double MaximumLatencyCompensationMs { get; set; } = 75;

    public int MaximumRoundDurationMs { get; set; } = 60_000;
}
