using Timing.Server.WebSockets;

namespace Timing.Server.Tests;

public sealed class SessionLatencyTrackerTests
{
    private static readonly DateTimeOffset InitialTime =
        DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000);

    [Fact]
    public void AcknowledgementUsesReceiptTimestampInsteadOfLaterProcessingTime()
    {
        var clock = new ManualTimeProvider(InitialTime);
        var tracker = new SessionLatencyTracker(clock, probeCount: 1, maximumAcceptedRoundTripMs: 1_000);
        var probe = tracker.CreateProbe();
        clock.Advance(TimeSpan.FromMilliseconds(100));
        var receivedAtTimestamp = clock.GetTimestamp();
        clock.Advance(TimeSpan.FromMilliseconds(50));

        var recorded = tracker.TryRecordAcknowledgement(
            probe.ProbeId,
            out var roundTripMs,
            receivedAtTimestamp);

        Assert.True(recorded);
        Assert.Equal(100, roundTripMs);
        Assert.Equal(100, tracker.MinimumRoundTripMs);
    }
}
