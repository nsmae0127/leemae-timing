namespace Timing.Server.Tickets;

public sealed class PlayTicketOptions
{
    public const string SectionName = "PlayTickets";

    public string KeyPrefix { get; set; } = "timing:tickets:v1";

    public int DailyBaseTickets { get; set; } = 3;

    public int MaximumShareBonusTickets { get; set; } = 5;

    // Zero means that verified rewarded-ad grants have no daily count limit.
    public int MaximumAdBonusTickets { get; set; } = 2;

    public int RetentionDays { get; set; } = 2;
}
