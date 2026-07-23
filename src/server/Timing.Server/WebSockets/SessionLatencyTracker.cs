using Timing.Contracts;

namespace Timing.Server.WebSockets;

internal sealed class SessionLatencyTracker(
    TimeProvider timeProvider,
    int probeCount,
    int maximumAcceptedRoundTripMs)
{
    private OutstandingProbe? _outstandingProbe;
    private int _probeAttempts;

    public double? MinimumRoundTripMs { get; private set; }

    public bool ShouldSendProbe =>
        _outstandingProbe is null && _probeAttempts < probeCount;

    public LatencyProbePayload CreateProbe()
    {
        if (!ShouldSendProbe)
        {
            throw new InvalidOperationException("A latency probe cannot be created in the current state.");
        }

        var probe = new OutstandingProbe(
            Guid.NewGuid().ToString("N"),
            timeProvider.GetTimestamp());
        _outstandingProbe = probe;
        _probeAttempts++;
        return new LatencyProbePayload
        {
            ProbeId = probe.Id,
            ServerSentAtUnixMs = timeProvider.GetUtcNow().ToUnixTimeMilliseconds(),
        };
    }

    public bool TryRecordAcknowledgement(
        string probeId,
        out double roundTripMs,
        long? receivedAtTimestamp = null)
    {
        roundTripMs = 0;
        if (_outstandingProbe is not { } probe ||
            !string.Equals(probe.Id, probeId, StringComparison.Ordinal))
        {
            return false;
        }

        _outstandingProbe = null;
        roundTripMs = Math.Max(
            0,
            timeProvider.GetElapsedTime(
                probe.SentAtTimestamp,
                receivedAtTimestamp ?? timeProvider.GetTimestamp()).TotalMilliseconds);
        if (roundTripMs > maximumAcceptedRoundTripMs)
        {
            return true;
        }

        MinimumRoundTripMs = MinimumRoundTripMs.HasValue
            ? Math.Min(MinimumRoundTripMs.Value, roundTripMs)
            : roundTripMs;
        return true;
    }

    public double GetCompensationMs(double maximumCompensationMs) =>
        MinimumRoundTripMs.HasValue
            ? Math.Min(MinimumRoundTripMs.Value / 2d, maximumCompensationMs)
            : 0;

    private sealed record OutstandingProbe(string Id, long SentAtTimestamp);
}
