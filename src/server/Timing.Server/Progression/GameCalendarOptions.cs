namespace Timing.Server.Progression;

public sealed class GameCalendarOptions
{
    public const string SectionName = "GameCalendar";

    public string TimeZoneId { get; set; } = "Asia/Seoul";

    public int DailyTargetMinMs { get; set; } = 3_000;

    public int DailyTargetMaxMs { get; set; } = 10_000;

    public int DailyTargetStepMs { get; set; } = 250;

    public string WholeSecondTargetsEffectiveDayId { get; set; } = "20260722";

    public int DailyGimmickLeadMs { get; set; } = 3_000;

    public int MinimumVisibleBeforeBlindMs { get; set; } = 2_000;
}
