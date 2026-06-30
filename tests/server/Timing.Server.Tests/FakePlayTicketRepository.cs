using Timing.Server.Tickets;

namespace Timing.Server.Tests;

public sealed class FakePlayTicketRepository(int dailyBaseTickets = 5, int maximumShareBonusTickets = 3)
    : IPlayTicketRepository
{
    private readonly object _lock = new();
    private readonly Dictionary<(string UserId, string DayId), TicketRecord> _tickets = new();
    private readonly HashSet<(string DayId, string ReceiptId)> _receipts = new();
    private readonly Dictionary<(string UserId, int StageId), int> _stageStars = new();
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
            return Task.FromResult(new PlayTicketState(record.Remaining, record.ShareBonusCount));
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
                return Task.FromResult(new PlayTicketConsumption(false, 0));
            }

            record.Remaining--;
            return Task.FromResult(new PlayTicketConsumption(true, record.Remaining));
        }
    }

    public Task<ShareTicketGrant> GrantShareBonusAsync(
        string userId,
        string dayId,
        string receiptId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var record = GetOrCreate(userId, dayId);
            if (_receipts.Contains((dayId, receiptId)))
            {
                return Task.FromResult(ToGrant(ShareTicketGrantStatus.AlreadyClaimed, record));
            }

            if (record.Remaining > 0)
            {
                return Task.FromResult(ToGrant(ShareTicketGrantStatus.TicketsRemaining, record));
            }

            if (record.ShareBonusCount >= maximumShareBonusTickets)
            {
                return Task.FromResult(ToGrant(ShareTicketGrantStatus.DailyLimitReached, record));
            }

            _receipts.Add((dayId, receiptId));
            record.Remaining++;
            record.ShareBonusCount++;
            return Task.FromResult(ToGrant(ShareTicketGrantStatus.Granted, record));
        }
    }

    public Task<StageStarMilestoneTicketGrant> GrantStageStarMilestoneBonusAsync(
        string userId,
        string dayId,
        int stageId,
        int stageStars,
        IReadOnlyList<int> thresholds,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var record = GetOrCreate(userId, dayId);
            var stageKey = (userId, stageId);
            var previousStageStars = _stageStars.GetValueOrDefault(stageKey);
            if (stageStars > previousStageStars)
            {
                _stageStars[stageKey] = stageStars;
            }

            var totalStars = _stageStars
                .Where(pair => string.Equals(pair.Key.UserId, userId, StringComparison.Ordinal))
                .Sum(pair => pair.Value);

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
            record = new TicketRecord { Remaining = dailyBaseTickets };
            _tickets[(userId, dayId)] = record;
        }

        return record;
    }

    private static ShareTicketGrant ToGrant(ShareTicketGrantStatus status, TicketRecord record) =>
        new(status, record.Remaining, record.ShareBonusCount);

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
    }
}
