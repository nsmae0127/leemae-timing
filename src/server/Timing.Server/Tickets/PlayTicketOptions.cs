namespace Timing.Server.Tickets;

public sealed class PlayTicketOptions
{
    public const string SectionName = "PlayTickets";

    public string KeyPrefix { get; set; } = "timing:tickets:v1";

    public int DailyBaseTickets { get; set; } = 5;

    public int MaximumShareBonusTickets { get; set; } = 5;

    public int MaximumAdBonusTickets { get; set; } = 1;

    public int RetentionDays { get; set; } = 2;
}
