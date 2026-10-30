using System.Diagnostics.Metrics;
using System.Diagnostics;

namespace Timing.Server.Observability;

public sealed class TimingServerMetrics : IDisposable
{
    public const string MeterName = "Timing.Server";

    private readonly Meter _meter = new(MeterName);
    private readonly UpDownCounter<long> _activeConnections;
    private readonly Counter<long> _messages;
    private readonly Counter<long> _failures;
    private readonly Counter<long> _shareRewardClaims;
    private readonly Counter<long> _adRewardClaims;
    private readonly Histogram<double> _roundTripMs;
    private readonly Histogram<double> _scoreMs;
    private readonly Histogram<double> _inboundQueueWaitMs;
    private readonly Histogram<double> _requestDurationMs;

    public TimingServerMetrics()
    {
        _activeConnections = _meter.CreateUpDownCounter<long>(
            "timing.websocket.active_connections");
        _messages = _meter.CreateCounter<long>("timing.websocket.messages");
        _failures = _meter.CreateCounter<long>("timing.server.failures");
        _shareRewardClaims = _meter.CreateCounter<long>("timing.share_reward.claims");
        _adRewardClaims = _meter.CreateCounter<long>("timing.ad_reward.claims");
        _roundTripMs = _meter.CreateHistogram<double>(
            "timing.network.round_trip",
            "ms");
        _scoreMs = _meter.CreateHistogram<double>("timing.round.score", "ms");
        _inboundQueueWaitMs = _meter.CreateHistogram<double>("timing.websocket.inbound_queue_wait", "ms");
        _requestDurationMs = _meter.CreateHistogram<double>("timing.websocket.request_duration", "ms");
    }

    public void ConnectionOpened() => _activeConnections.Add(1);

    public void ConnectionClosed() => _activeConnections.Add(-1);

    public void Message(string direction, string type) =>
        _messages.Add(1, new("direction", direction), new("type", type));

    public void InboundQueueWait(string type, double milliseconds) =>
        _inboundQueueWaitMs.Record(milliseconds, new KeyValuePair<string, object?>("type", type));

    public RequestMeasurement MeasureRequest(string type) => new(_requestDurationMs, type);

    public readonly struct RequestMeasurement(Histogram<double> histogram, string type) : IDisposable
    {
        private readonly long _startedAt = Stopwatch.GetTimestamp();

        public void Dispose() => histogram.Record(Stopwatch.GetElapsedTime(_startedAt).TotalMilliseconds,
            new KeyValuePair<string, object?>("type", type));
    }

    public void Failure(string category, string reason) =>
        _failures.Add(1, new("category", category), new("reason", reason));

    public void ShareRewardClaim(string status) =>
        _shareRewardClaims.Add(1, new("status", status), new("reward", "rankingTicket"));

    public void AdRewardClaim(string status) =>
        _adRewardClaims.Add(1, new("status", status), new("reward", "rankingTicket"));

    public void RoundCompleted(double scoreMs, double? roundTripMs)
    {
        _scoreMs.Record(scoreMs);
        if (roundTripMs.HasValue)
        {
            _roundTripMs.Record(roundTripMs.Value);
        }
    }

    public void Dispose() => _meter.Dispose();
}
