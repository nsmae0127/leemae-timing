namespace Timing.Server.Tickets;

public interface IPlayTicketRepository
{
    Task<PlayTicketState> GetStateAsync(
        string userId,
        string dayId,
        CancellationToken cancellationToken);

    Task<PlayTicketConsumption> ConsumeAsync(
        string userId,
        string dayId,
        CancellationToken cancellationToken);

    Task<ShareTicketGrant> GrantShareBonusAsync(
        string userId,
        string dayId,
        string receiptId,
        int ticketCount,
        CancellationToken cancellationToken);

    Task<AdTicketGrant> GrantAdBonusAsync(
        string userId,
        string dayId,
        string receiptId,
        CancellationToken cancellationToken);

    Task<StageStarMilestoneTicketGrant> GrantStageStarMilestoneBonusAsync(
        string userId,
        string dayId,
        int totalStars,
        IReadOnlyList<int> thresholds,
        CancellationToken cancellationToken);
}

public sealed record PlayTicketState(
    int RemainingTickets,
    int ShareBonusTicketsGrantedToday,
    int AdBonusTicketsGrantedToday,
    int RankedAttemptsRemaining = 0);

public sealed record PlayTicketConsumption(
    bool Consumed,
    int RemainingTickets,
    bool IsRankedAttempt = true);

public enum ShareTicketGrantStatus
{
    Granted,
    AlreadyClaimed,
    TicketsRemaining,
    DailyLimitReached,
}

public sealed record ShareTicketGrant(
    ShareTicketGrantStatus Status,
    int RemainingTickets,
    int ShareBonusTicketsGrantedToday,
    int TicketsGranted);

public enum AdTicketGrantStatus
{
    Granted,
    AlreadyClaimed,
    TicketsRemaining,
    DailyLimitReached,
}

public sealed record AdTicketGrant(
    AdTicketGrantStatus Status,
    int RemainingTickets,
    int AdBonusTicketsGrantedToday);

public enum StageStarMilestoneTicketGrantStatus
{
    Granted,
    AlreadyClaimed,
    NoMilestoneReached,
}

public sealed record StageStarMilestoneTicketGrant(
    StageStarMilestoneTicketGrantStatus Status,
    int RemainingTickets,
    int ShareBonusTicketsGrantedToday,
    int TotalStars,
    int? GrantedThreshold);

public sealed class PlayTicketStoreUnavailableException(string message, Exception? innerException = null)
    : Exception(message, innerException);
