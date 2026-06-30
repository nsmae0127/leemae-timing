using Microsoft.Extensions.Options;

namespace Timing.Server.Tickets;

public sealed class InMemoryPlayTicketRepository(IOptions<PlayTicketOptions> options) : IPlayTicketRepository
{
    private readonly object _lock = new();
    private readonly Dictionary<(string UserId, string DayId), TicketRecord> _tickets = new();
    private readonly HashSet<(string UserId, string DayId, string ReceiptId)> _receipts = new();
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
            if (_receipts.Contains((userId, dayId, receiptId)))
            {
                return Task.FromResult(ToGrant(ShareTicketGrantStatus.AlreadyClaimed, record));
            }

            if (record.Remaining > 0)
            {
                return Task.FromResult(ToGrant(ShareTicketGrantStatus.TicketsRemaining, record));
            }

            if (record.ShareBonusCount >= options.Value.MaximumShareBonusTickets)
            {
                return Task.FromResult(ToGrant(ShareTicketGrantStatus.DailyLimitReached, record));
            }

            _receipts.Add((userId, dayId, receiptId));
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

            foreach (var threshold in thresholds.Order())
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
        var key = (userId, dayId);
        if (!_tickets.TryGetValue(key, out var record))
        {
            record = new TicketRecord { Remaining = options.Value.DailyBaseTickets };
            _tickets[key] = record;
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
