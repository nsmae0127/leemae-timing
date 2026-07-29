using Timing.Server.Tickets;

namespace Timing.Server.Tests;

public sealed class FakePlayTicketRepository(
    int dailyBaseTickets = 3,
    int maximumShareBonusTickets = 5,
    int maximumAdBonusTickets = 2)
    : IPlayTicketRepository
{
    private readonly object _lock = new();
    private readonly Dictionary<(string UserId, string DayId), TicketRecord> _tickets = new();
    private readonly Dictionary<(string UserId, string DayId, string ReceiptId), int> _shareReceipts = new();
    private readonly HashSet<(string UserId, string DayId, string ReceiptId)> _adReceipts = new();
    private readonly HashSet<(string UserId, int Threshold)> _starMilestoneRewards = new();

    public Task<PlayTicketState> GetStateAsync(
        string userId,
        string dayId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var record = GetOrCreate(userId, dayId);
            return Task.FromResult(new PlayTicketState(
                record.Remaining,
                record.ShareBonusCount,
                record.AdBonusCount,
                record.Remaining));
        }
    }

    public Task<PlayTicketConsumption> ConsumeAsync(
        string userId,
        string dayId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var record = GetOrCreate(userId, dayId);
            if (record.Remaining <= 0)
            {
                return Task.FromResult(new PlayTicketConsumption(false, 0, false));
            }

            record.Remaining--;

            return Task.FromResult(new PlayTicketConsumption(
                true,
                record.Remaining,
                IsRankedAttempt: true));
        }
    }

    public Task<ShareTicketGrant> GrantShareBonusAsync(
        string userId,
        string dayId,
        string receiptId,
        int ticketCount,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var record = GetOrCreate(userId, dayId);
            if (_shareReceipts.TryGetValue(
                    (userId, dayId, receiptId),
                    out var previouslyGranted))
            {
                return Task.FromResult(ToGrant(
                    ShareTicketGrantStatus.AlreadyClaimed,
                    record,
                    previouslyGranted));
            }

            if (record.Remaining > 0)
            {
                return Task.FromResult(ToGrant(ShareTicketGrantStatus.TicketsRemaining, record));
            }

            if (ticketCount <= 0 ||
                record.ShareBonusCount + ticketCount > maximumShareBonusTickets)
            {
                return Task.FromResult(ToGrant(ShareTicketGrantStatus.DailyLimitReached, record));
            }

            _shareReceipts.Add((userId, dayId, receiptId), ticketCount);
            record.Remaining += ticketCount;
            record.ShareBonusCount += ticketCount;
            return Task.FromResult(ToGrant(
                ShareTicketGrantStatus.Granted,
                record,
                ticketCount));
        }
    }

    public Task<AdTicketGrant> GrantAdBonusAsync(
        string userId,
        string dayId,
        string receiptId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var record = GetOrCreate(userId, dayId);
            if (_adReceipts.Contains((userId, dayId, receiptId)))
            {
                return Task.FromResult(ToAdGrant(AdTicketGrantStatus.AlreadyClaimed, record));
            }

            if (record.Remaining > 0)
            {
                return Task.FromResult(ToAdGrant(AdTicketGrantStatus.TicketsRemaining, record));
            }

            if (maximumAdBonusTickets > 0 &&
                record.AdBonusCount >= maximumAdBonusTickets)
            {
                return Task.FromResult(ToAdGrant(AdTicketGrantStatus.DailyLimitReached, record));
            }

            _adReceipts.Add((userId, dayId, receiptId));
            record.Remaining++;
            record.AdBonusCount++;
            return Task.FromResult(ToAdGrant(AdTicketGrantStatus.Granted, record));
        }
    }

    public Task<StageStarMilestoneTicketGrant> GrantStageStarMilestoneBonusAsync(
        string userId,
        string dayId,
        int totalStars,
        IReadOnlyList<int> thresholds,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var record = GetOrCreate(userId, dayId);
            foreach (var threshold in thresholds.OrderBy(threshold => threshold))
            {
                if (totalStars < threshold)
                {
                    return Task.FromResult(ToStageGrant(
                        StageStarMilestoneTicketGrantStatus.NoMilestoneReached,
                        record,
                        totalStars,
                        grantedThreshold: null));
                }

                if (_starMilestoneRewards.Add((userId, threshold)))
                {
                    record.Remaining++;
                    return Task.FromResult(ToStageGrant(
                        StageStarMilestoneTicketGrantStatus.Granted,
                        record,
                        totalStars,
                        threshold));
                }
            }

            return Task.FromResult(ToStageGrant(
                StageStarMilestoneTicketGrantStatus.AlreadyClaimed,
                record,
                totalStars,
                grantedThreshold: null));
        }
    }

    private TicketRecord GetOrCreate(string userId, string dayId)
    {
        if (!_tickets.TryGetValue((userId, dayId), out var record))
        {
            record = new TicketRecord
            {
                Remaining = dailyBaseTickets,
            };
            _tickets[(userId, dayId)] = record;
        }

        return record;
    }

    private static ShareTicketGrant ToGrant(
        ShareTicketGrantStatus status,
        TicketRecord record,
        int ticketsGranted = 0) =>
        new(status, record.Remaining, record.ShareBonusCount, ticketsGranted);

    private static AdTicketGrant ToAdGrant(AdTicketGrantStatus status, TicketRecord record) =>
        new(status, record.Remaining, record.AdBonusCount);

    private static StageStarMilestoneTicketGrant ToStageGrant(
        StageStarMilestoneTicketGrantStatus status,
        TicketRecord record,
        int totalStars,
        int? grantedThreshold) =>
        new(status, record.Remaining, record.ShareBonusCount, totalStars, grantedThreshold);

    private sealed class TicketRecord
    {
        public int Remaining { get; set; }

        public int ShareBonusCount { get; set; }

        public int AdBonusCount { get; set; }
    }
}
