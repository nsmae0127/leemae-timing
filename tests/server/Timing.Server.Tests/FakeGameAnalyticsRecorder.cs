using System.Collections.Concurrent;
using Timing.Server.Observability;

namespace Timing.Server.Tests;

public sealed class FakeGameAnalyticsRecorder : IGameAnalyticsRecorder
{
    public ConcurrentQueue<(string DayId, string UserId)> AuthenticationSuccesses { get; } = new();

    public ConcurrentQueue<(string DayId, string Reason)> AuthenticationFailures { get; } = new();

    public ConcurrentQueue<GameAnalyticsRoundStartedRecord> RoundStarts { get; } = new();

    public ConcurrentQueue<GameAnalyticsRoundCompletedRecord> RoundCompletions { get; } = new();

    public ConcurrentQueue<GameAnalyticsRoundEnrichedRecord> RoundEnrichments { get; } = new();

    public ConcurrentQueue<GameAnalyticsProgressSnapshotRecord> ProgressSnapshots { get; } = new();

    public ConcurrentQueue<(string DayId, string Status, int TicketsGranted)> ShareRewardClaims { get; } = new();

    public ConcurrentQueue<(string DayId, string Status)> AdRewardClaims { get; } = new();

    public void AuthenticationSucceeded(string dayId, string userId) =>
        AuthenticationSuccesses.Enqueue((dayId, userId));

    public void AuthenticationFailed(string dayId, string reason) =>
        AuthenticationFailures.Enqueue((dayId, reason));

    public void RoundStarted(GameAnalyticsRoundStartedRecord record) =>
        RoundStarts.Enqueue(record);

    public void RoundCompleted(GameAnalyticsRoundCompletedRecord record) =>
        RoundCompletions.Enqueue(record);

    public void RoundEnriched(GameAnalyticsRoundEnrichedRecord record) =>
        RoundEnrichments.Enqueue(record);

    public void ProgressSnapshot(GameAnalyticsProgressSnapshotRecord record) =>
        ProgressSnapshots.Enqueue(record);

    public void ShareRewardClaim(string dayId, string status, int ticketsGranted = 0) =>
        ShareRewardClaims.Enqueue((dayId, status, ticketsGranted));

    public void AdRewardClaim(string dayId, string status) =>
        AdRewardClaims.Enqueue((dayId, status));
}
