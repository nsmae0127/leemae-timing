using System.Collections.Concurrent;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Options;
using Timing.Contracts;
using Timing.Server.Progression;

namespace Timing.Server.Leaderboard;

public sealed class LiveLeaderboardService(
    ILiveLeaderboardSource source, LeaderboardPayloadFactory payloadFactory, GameCalendar calendar,
    IOptions<GameCalendarOptions> calendarOptions, IOptions<LiveLeaderboardOptions> options,
    TimeProvider clock)
{
    private sealed class Slot
    {
        public readonly SemaphoreSlim Gate = new(1, 1);
        public Snapshot? Value;
    }
    private sealed record Snapshot(LiveLeaderboardPeriod Period, DateTimeOffset CreatedAt,
        IReadOnlyList<LeaderboardEntryPayload> Entries, IReadOnlyDictionary<string, int> UserIndexes,
        string Revision);

    // Only five slots: daily, current/prior week and current/prior month. Dates
    // replace a slot instead of growing an unbounded cache after each midnight.
    private readonly ConcurrentDictionary<string, Slot> _slots = new(StringComparer.Ordinal);

    public async Task<LeaderboardPayload?> TryCreateAsync(GetLeaderboardPayload request,
        string userId, bool iosRewardTickets, int offset, int limit, CancellationToken cancellationToken)
    {
        if (!request.Live || !options.Value.Enabled || !iosRewardTickets ||
            !userId.StartsWith("apple-user-", StringComparison.Ordinal)) return null;
        var period = LiveLeaderboardPeriod.Resolve(request.LeaderboardId, request.PreviousPeriod,
            calendar.GetCurrent(), TimeZoneInfo.FindSystemTimeZoneById(calendarOptions.Value.TimeZoneId));
        if (period is null || period.Kind == "daily" && offset != 0) return null;
        var snapshot = await ReadSharedAsync(period, cancellationToken);
        LeaderboardEntryPayload? player = snapshot.UserIndexes.TryGetValue(userId, out var playerIndex)
            ? snapshot.Entries[playerIndex] : null;
        if (player is null && period.Kind == "daily")
        {
            var standing = await source.ReadDailyStandingAsync(period.LeaderboardId, userId, cancellationToken);
            if (standing is not null)
                player = new LeaderboardEntryPayload { Rank = standing.Rank, ScoreMs = standing.ScoreMs };
        }

        var revision = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{snapshot.Revision}:{userId}:{offset}:{limit}")));
        var unchanged = string.Equals(request.KnownRevision, revision, StringComparison.Ordinal);
        return new LeaderboardPayload
        {
            Live = true,
            PreviousPeriod = period.Previous,
            Unchanged = unchanged,
            Revision = revision,
            RefreshAfterMs = options.Value.RefreshIntervalMs,
            PeriodStartsAtUnixMs = period.StartsAtUnixMs,
            SeasonId = period.LeaderboardId,
            SeasonEndsAtUnixMs = period.EndsAtUnixMs,
            DayId = period.DayId,
            ComparisonDayId = period.Kind != "daily" && !period.Previous
                ? DateOnly.ParseExact(period.DayId, "yyyyMMdd", CultureInfo.InvariantCulture).AddDays(-1).ToString("yyyyMMdd", CultureInfo.InvariantCulture) : null,
            RankChangeBasis = period.Previous ? "none" : period.Kind == "daily" ? "previousRefresh" : "previousDay",
            GeneratedAtUnixMs = snapshot.CreatedAt.ToUnixTimeMilliseconds(),
            Offset = offset,
            NextOffset = snapshot.Entries.Count > (long)offset + limit ? offset + limit : null,
            CurrentPlayerRank = player?.Rank,
            CurrentPlayerScore = player?.ScoreMs,
            CurrentPlayerPreviousRank = player?.PreviousRank,
            CurrentPlayerRankDelta = player?.RankDelta,
            CurrentPlayerIsNew = player?.IsNew,
            Entries = unchanged ? [] : snapshot.Entries.Skip(offset).Take(limit)
                .Select((entry, index) => Copy(entry, playerIndex == offset + index && player is not null && snapshot.UserIndexes.ContainsKey(userId))).ToList(),
        };
    }

    private async Task<Snapshot> ReadSharedAsync(LiveLeaderboardPeriod period, CancellationToken cancellationToken)
    {
        var slot = _slots.GetOrAdd($"{period.Kind}:{period.Previous}", _ => new Slot());
        bool Fresh(Snapshot? snapshot) => snapshot is not null && snapshot.Period.CacheKey == period.CacheKey &&
            clock.GetUtcNow() >= snapshot.CreatedAt &&
            clock.GetUtcNow() - snapshot.CreatedAt < TimeSpan.FromMilliseconds(options.Value.RefreshIntervalMs);
        var current = Volatile.Read(ref slot.Value);
        if (Fresh(current)) return current!;
        await slot.Gate.WaitAsync(cancellationToken);
        try
        {
            current = slot.Value;
            if (Fresh(current)) return current!;
            var values = await source.ReadAsync(period, cancellationToken);
            var ordered = (period.Kind == "daily"
                    ? values.OrderBy(value => value.Score)
                    : values.Where(value => value.Score > 0).OrderByDescending(value => value.Score))
                .ThenBy(value => value.AchievedAtUnixMs).ThenBy(value => value.UserId, StringComparer.Ordinal).ToArray();
            var baseline = values.Where(value => value.BaselineScore > 0)
                .OrderByDescending(value => value.BaselineScore).ThenBy(value => value.AchievedAtUnixMs)
                .ThenBy(value => value.UserId, StringComparer.Ordinal)
                .Select((value, index) => (value.UserId, Rank: index + 1))
                .ToDictionary(value => value.UserId, value => value.Rank, StringComparer.Ordinal);
            var entries = ordered.Select((value, index) => new LeaderboardEntry(
                index + 1, value.UserId, value.Score, value.AchievedAtUnixMs)).ToArray();
            var payload = await payloadFactory.CreateAsync(period.LeaderboardId, period.EndsAtUnixMs,
                entries, cancellationToken);
            if (period.Kind != "daily" && !period.Previous)
            {
                for (var index = 0; index < ordered.Length; index++)
                {
                    var entry = payload.Entries[index];
                    entry.PreviousRank = baseline.TryGetValue(ordered[index].UserId, out var rank) ? rank : null;
                    entry.RankDelta = entry.PreviousRank - entry.Rank;
                    entry.IsNew = entry.PreviousRank is null;
                }
            }
            var revision = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(
                new { period.CacheKey, payload.Entries })));
            var next = new Snapshot(period, clock.GetUtcNow(), payload.Entries,
                ordered.Select((value, index) => (value.UserId, index))
                    .ToDictionary(value => value.UserId, value => value.index, StringComparer.Ordinal), revision);
            Volatile.Write(ref slot.Value, next);
            return next;
        }
        finally { slot.Gate.Release(); }
    }

    private static LeaderboardEntryPayload Copy(LeaderboardEntryPayload entry, bool isCurrentUser) => new()
    {
        Rank = entry.Rank, UserId = entry.UserId, DisplayName = entry.DisplayName, IsCurrentUser = isCurrentUser,
        ScoreMs = entry.ScoreMs, AchievedAtUnixMs = entry.AchievedAtUnixMs, Tier = entry.Tier,
        EquippedTitle = entry.EquippedTitle, PreviousRank = entry.PreviousRank, RankDelta = entry.RankDelta,
        IsNew = entry.IsNew, StageNumber = entry.StageNumber,
    };
}
