using System.Diagnostics.Metrics;

namespace Timing.Server.Observability;

/// <summary>
/// Runtime health instruments for the analytics pipeline itself. These use the
/// server meter name so the deployment's eventual exporter can collect them
/// alongside <see cref="TimingServerMetrics"/>.
/// </summary>
public sealed class GameAnalyticsRuntimeMetrics : IDisposable
{
    private readonly Meter _meter = new(TimingServerMetrics.MeterName);
    private readonly Counter<long> _queueAccepted;
    private readonly Counter<long> _queueDropped;
    private readonly UpDownCounter<long> _queueDepth;
    private readonly Counter<long> _writeSuccessEvents;
    private readonly Counter<long> _writeFailures;
    private readonly Counter<long> _writeFailureEvents;

    public GameAnalyticsRuntimeMetrics()
    {
        _queueAccepted = _meter.CreateCounter<long>("timing.analytics.queue_accepted");
        _queueDropped = _meter.CreateCounter<long>("timing.analytics.queue_dropped");
        _queueDepth = _meter.CreateUpDownCounter<long>("timing.analytics.queue_depth");
        _writeSuccessEvents = _meter.CreateCounter<long>(
            "timing.analytics.write_success_events");
        _writeFailures = _meter.CreateCounter<long>("timing.analytics.write_failures");
        _writeFailureEvents = _meter.CreateCounter<long>(
            "timing.analytics.write_failure_events");
    }

    public void QueueAccepted()
    {
        _queueAccepted.Add(1);
        _queueDepth.Add(1);
    }

    public void QueueDequeued() => _queueDepth.Add(-1);

    public void QueueDropped(string reason, long count = 1, string eventKind = "unknown") =>
        _queueDropped.Add(
            count,
            new KeyValuePair<string, object?>[]
            {
                new("reason", reason),
                new("event_kind", eventKind),
            });

    public void QueueAbandoned(string reason, long count)
    {
        QueueDropped(reason, count);
        _queueDepth.Add(-count);
    }

    public void WriteSucceeded(int eventCount) =>
        _writeSuccessEvents.Add(eventCount);

    public void WriteFailed(int eventCount)
    {
        _writeFailures.Add(1);
        _writeFailureEvents.Add(eventCount);
    }

    public void Dispose() => _meter.Dispose();
}
