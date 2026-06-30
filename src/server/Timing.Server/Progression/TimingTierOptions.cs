namespace Timing.Server.Progression;

public sealed class TimingTierOptions
{
    public const string SectionName = "TimingTiers";

    public double TimeMasterMaxScoreMs { get; set; } = 10;

    public double GoldMaxScoreMs { get; set; } = 50;

    public double SilverMaxScoreMs { get; set; } = 100;

    public double BronzeMaxScoreMs { get; set; } = 250;
}

