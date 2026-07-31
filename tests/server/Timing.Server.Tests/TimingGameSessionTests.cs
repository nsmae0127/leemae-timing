using Timing.Contracts;
using Timing.Server.Game;

namespace Timing.Server.Tests;

public sealed class TimingGameSessionTests
{
    private static readonly DateTimeOffset InitialTime =
        DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000);

    [Fact]
    public void ExactServerElapsedTimeProducesPerfectZeroScore()
    {
        var clock = new ManualTimeProvider(InitialTime);
        var session = CreateSession(clock);
        var started = session.StartRound("20260622", 0);
        clock.Advance(TimeSpan.FromSeconds(10));

        var stopped = session.StopRound(started.Payload!.RoundId);

        Assert.True(stopped.Succeeded);
        Assert.Equal(10_000, stopped.Payload?.ElapsedMs);
        Assert.Equal(0, stopped.Payload?.ScoreMs);
        Assert.True(stopped.Payload?.IsPerfect);
        Assert.Equal(1_710_000_010_000, stopped.Payload?.StoppedAtUnixMs);
        Assert.Equal(0, stopped.Payload?.RemainingTickets);
    }

    [Fact]
    public void ServerClockDeterminesEarlyStopScore()
    {
        var clock = new ManualTimeProvider(InitialTime);
        var session = CreateSession(clock);
        var started = session.StartRound("20260622", 4);
        clock.Advance(TimeSpan.FromMilliseconds(9_876.5));

        var stopped = session.StopRound(started.Payload!.RoundId);

        Assert.Equal(9_876.5, stopped.Payload?.ElapsedMs);
        Assert.Equal(123.5, stopped.Payload?.ScoreMs);
        Assert.False(stopped.Payload?.IsPerfect);
    }

    [Fact]
    public void ProcessingDelayAfterReceiptDoesNotAffectStopResult()
    {
        var clock = new ManualTimeProvider(InitialTime);
        var session = CreateSession(clock);
        var started = session.StartRound("20260622", 4);
        clock.Advance(TimeSpan.FromSeconds(10));
        var receivedAtTimestamp = clock.GetTimestamp();
        var receivedAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds();
        clock.Advance(TimeSpan.FromMilliseconds(250));

        var stopped = session.StopRound(
            started.Payload!.RoundId,
            stoppedAtTimestamp: receivedAtTimestamp,
            stoppedAtUnixMs: receivedAtUnixMs);

        Assert.True(stopped.Succeeded);
        Assert.Equal(10_000, stopped.Payload?.RawElapsedMs);
        Assert.Equal(10_000, stopped.Payload?.ElapsedMs);
        Assert.Equal(0, stopped.Payload?.ScoreMs);
        Assert.Equal(InitialTime.ToUnixTimeMilliseconds() + 10_000, stopped.Payload?.StoppedAtUnixMs);
    }

    [Fact]
    public void TenMillisecondToleranceIsInclusive()
    {
        var clock = new ManualTimeProvider(InitialTime);
        var session = CreateSession(clock);
        var started = session.StartRound("20260622", 4);
        clock.Advance(TimeSpan.FromMilliseconds(10_010));

        var stopped = session.StopRound(started.Payload!.RoundId);

        Assert.Equal(10, stopped.Payload?.ScoreMs);
        Assert.True(stopped.Payload?.IsPerfect);
    }

    [Fact]
    public void StartingWhileRoundIsActiveReturnsError()
    {
        var session = CreateSession(new ManualTimeProvider(InitialTime));
        _ = session.StartRound("20260622", 4);

        var duplicate = session.StartRound("20260622", 3);

        Assert.False(duplicate.Succeeded);
        Assert.Equal(ProtocolErrorCodes.RoundAlreadyActive, duplicate.ErrorCode);
    }

    [Fact]
    public void MismatchedRoundIdDoesNotConsumeActiveRound()
    {
        var clock = new ManualTimeProvider(InitialTime);
        var session = CreateSession(clock);
        var started = session.StartRound("20260622", 4);

        var mismatch = session.StopRound("different-round");
        clock.Advance(TimeSpan.FromSeconds(10));
        var correct = session.StopRound(started.Payload!.RoundId);

        Assert.Equal(ProtocolErrorCodes.RoundIdMismatch, mismatch.ErrorCode);
        Assert.True(correct.Succeeded);
        Assert.Equal(0, correct.Payload?.ScoreMs);
    }

    [Fact]
    public void StoppingWithoutActiveRoundReturnsError()
    {
        var session = CreateSession(new ManualTimeProvider(InitialTime));

        var result = session.StopRound("no-round");

        Assert.False(result.Succeeded);
        Assert.Equal(ProtocolErrorCodes.RoundNotActive, result.ErrorCode);
    }

    [Fact]
    public void RoundExpiresAndClearsActiveStateAfterMaximumDuration()
    {
        var clock = new ManualTimeProvider(InitialTime);
        var session = CreateSession(clock);
        var started = session.StartRound("20260622", 4);
        clock.Advance(TimeSpan.FromMilliseconds(60_001));

        var proactivelyExpired = session.ExpireIfOverdue();
        var expired = session.StopRound(started.Payload!.RoundId);
        var restarted = session.StartRound("20260622", 3);

        Assert.True(proactivelyExpired);
        Assert.False(expired.Succeeded);
        Assert.Equal(ProtocolErrorCodes.RoundExpired, expired.ErrorCode);
        Assert.False(string.IsNullOrWhiteSpace(restarted.Payload?.RoundId));
    }

    [Fact]
    public void ProcessingDelayAfterTimelyReceiptDoesNotExpireRound()
    {
        var clock = new ManualTimeProvider(InitialTime);
        var session = CreateSession(clock);
        var started = session.StartRound("20260622", 4);
        clock.Advance(TimeSpan.FromMilliseconds(59_999));
        var receivedAtTimestamp = clock.GetTimestamp();
        var receivedAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds();
        clock.Advance(TimeSpan.FromSeconds(2));

        var expired = session.ExpireIfOverdue(receivedAtTimestamp);
        var stopped = session.StopRound(
            started.Payload!.RoundId,
            stoppedAtTimestamp: receivedAtTimestamp,
            stoppedAtUnixMs: receivedAtUnixMs);

        Assert.False(expired);
        Assert.True(stopped.Succeeded);
        Assert.Equal(59_999, stopped.Payload?.RawElapsedMs);
        Assert.Equal(InitialTime.ToUnixTimeMilliseconds() + 59_999, stopped.Payload?.StoppedAtUnixMs);
    }

    [Fact]
    public void ScheduledStartRejectsEarlyStopAndUsesFutureStartInstant()
    {
        var clock = new ManualTimeProvider(InitialTime);
        var session = CreateSession(clock, startLeadTimeMs: 1_500);
        var started = session.StartRound("20260622", 4);

        var early = session.StopRound(started.Payload!.RoundId);
        clock.Advance(TimeSpan.FromMilliseconds(11_500));
        var stopped = session.StopRound(started.Payload.RoundId);

        Assert.Equal(InitialTime.ToUnixTimeMilliseconds() + 1_500, started.Payload.StartedAtUnixMs);
        Assert.Equal(ProtocolErrorCodes.RoundNotStarted, early.ErrorCode);
        Assert.True(stopped.Succeeded);
        Assert.Equal(10_000, stopped.Payload?.ElapsedMs);
        Assert.Equal(0, stopped.Payload?.ScoreMs);
    }

    [Fact]
    public void ServerMeasuredLatencyCompensationIsBoundedAndReported()
    {
        var clock = new ManualTimeProvider(InitialTime);
        var session = CreateSession(clock);
        var started = session.StartRound("20260622", 4);
        clock.Advance(TimeSpan.FromMilliseconds(10_050));

        var stopped = session.StopRound(
            started.Payload!.RoundId,
            latencyCompensationMs: 500,
            networkRoundTripMs: 1_000);

        Assert.Equal(10_050, stopped.Payload?.RawElapsedMs);
        Assert.Equal(75, stopped.Payload?.LatencyCompensationMs);
        Assert.Equal(9_975, stopped.Payload?.ElapsedMs);
        Assert.Equal(1_000, stopped.Payload?.NetworkRoundTripMs);
    }

    private static TimingGameSession CreateSession(
        TimeProvider timeProvider,
        int startLeadTimeMs = 0) =>
        new(timeProvider, new TimingGameOptions
        {
            TargetDurationMs = 10_000,
            PerfectToleranceMs = 10,
            StartLeadTimeMs = startLeadTimeMs,
            MaximumLatencyCompensationMs = 75,
            MaximumRoundDurationMs = 60_000,
        });
}
