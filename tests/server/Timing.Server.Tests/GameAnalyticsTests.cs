using System.Collections.Concurrent;
using System.Diagnostics.Metrics;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Infrastructure.Storage;
using Timing.Server.Observability;

namespace Timing.Server.Tests;

public sealed class GameAnalyticsTests
{
    [Fact]
    public void OptionsValidatorRejectsUnsafeOrUnboundedConfiguration()
    {
        var validator = new GameAnalyticsOptionsValidator();

        var unsafePrefix = validator.Validate(
            null,
            new GameAnalyticsOptions { KeyPrefix = "timing:{user}:analytics" });
        var shortRetention = validator.Validate(
            null,
            new GameAnalyticsOptions { DailyRetentionDays = 6 });
        var oversizedBatch = validator.Validate(
            null,
            new GameAnalyticsOptions
            {
                QueueCapacity = 1_024,
                BatchSize = 513,
            });
        var valid = validator.Validate(
            null,
            new GameAnalyticsOptions
            {
                Enabled = true,
                KeyPrefix = "timing:prod:analytics:v1",
                DailyRetentionDays = 400,
            });

        Assert.True(unsafePrefix.Failed);
        Assert.True(shortRetention.Failed);
        Assert.True(oversizedBatch.Failed);
        Assert.True(valid.Succeeded);
    }

    [Fact]
    public void EnabledAnalyticsRejectsMemoryStorage()
    {
        var validator = new GameAnalyticsStorageOptionsValidator(
            Options.Create(new StorageOptions { Mode = StorageModes.Memory }));

        var result = validator.Validate(
            null,
            new GameAnalyticsOptions { Enabled = true });

        Assert.True(result.Failed);
    }

    [Fact]
    public void DailyWriteScriptCarriesSchemaAndExpiryWithEveryDailyKey()
    {
        Assert.Equal(2, RedisGameAnalyticsRecorder.AnalyticsSchemaVersion);
        Assert.Contains(
            $"'{RedisGameAnalyticsRecorder.AnalyticsSchemaVersionField}'",
            RedisGameAnalyticsRecorder.DailyWriteScript,
            StringComparison.Ordinal);
        Assert.Equal(
            4,
            CountOccurrences(
                RedisGameAnalyticsRecorder.DailyWriteScript,
                "redis.call('EXPIRE'"));
        Assert.Equal(
            3,
            CountOccurrences(
                RedisGameAnalyticsRecorder.DailyWriteScript,
                "redis.call('PFCOUNT'"));
        Assert.True(
            RedisGameAnalyticsRecorder.DailyWriteScript.IndexOf(
                "redis.call('PFCOUNT'",
                StringComparison.Ordinal) <
            RedisGameAnalyticsRecorder.DailyWriteScript.IndexOf(
                "redis.call('HSET'",
                StringComparison.Ordinal));
        Assert.DoesNotContain(
            "KEYS",
            RedisGameAnalyticsRecorder.DailyWriteScript
                .Replace("KEYS[1]", string.Empty, StringComparison.Ordinal)
                .Replace("KEYS[2]", string.Empty, StringComparison.Ordinal)
                .Replace("KEYS[3]", string.Empty, StringComparison.Ordinal)
                .Replace("KEYS[3 + stage_index]", string.Empty, StringComparison.Ordinal)
                .Replace("#KEYS", string.Empty, StringComparison.Ordinal),
            StringComparison.Ordinal);
        Assert.Contains(
            "analytics stage key count mismatch",
            RedisGameAnalyticsRecorder.DailyWriteScript,
            StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(0, "le_10")]
    [InlineData(10, "le_10")]
    [InlineData(10.001, "gt_10_le_50")]
    [InlineData(50, "gt_10_le_50")]
    [InlineData(100, "gt_50_le_100")]
    [InlineData(250, "gt_100_le_250")]
    [InlineData(500, "gt_250_le_500")]
    [InlineData(1_000, "gt_500_le_1000")]
    [InlineData(1_000.001, "gt_1000")]
    public void ScoreBucketsAreExclusiveAndLowCardinality(double scoreMs, string expected)
    {
        Assert.Equal(expected, RedisGameAnalyticsRecorder.ResolveScoreBucket(scoreMs));
    }

    [Fact]
    public void DimensionsNormalizeToFixedSafeValues()
    {
        Assert.Equal("story", RedisGameAnalyticsRecorder.NormalizeMode("STORY"));
        Assert.Equal("other", RedisGameAnalyticsRecorder.NormalizeMode("user-supplied-mode"));
        Assert.Equal(
            "complex_glitch",
            RedisGameAnalyticsRecorder.NormalizeGimmick("ComplexGlitch"));
        Assert.Equal("time_master", RedisGameAnalyticsRecorder.NormalizeTier("TimeMaster"));
        Assert.Equal(
            "dependency_unavailable",
            RedisGameAnalyticsRecorder.NormalizeAuthenticationFailure("dependencyUnavailable"));
        Assert.Equal(
            "daily_limit_reached",
            RedisGameAnalyticsRecorder.NormalizeShareRewardStatus("DailyLimitReached"));
        Assert.Equal(
            "tickets_remaining",
            RedisGameAnalyticsRecorder.NormalizeAdRewardStatus("TicketsRemaining"));
        Assert.Equal(
            2,
            RedisGameAnalyticsRecorder.ResolveShareRewardCounterIncrement("granted", 2));
        Assert.Equal(
            1,
            RedisGameAnalyticsRecorder.ResolveShareRewardCounterIncrement("idempotent", 0));
    }

    [Fact]
    public void ProgressStageIdsAreBoundedSortedAndDeduplicated()
    {
        Assert.Equal(
            [101, 102],
            RedisGameAnalyticsRecorder.NormalizeReachedStageIds(
                [102, -1, 101, 102, 10_001],
                1_000));
        Assert.Empty(
            RedisGameAnalyticsRecorder.NormalizeReachedStageIds(
                null,
                1_000));
    }

    [Theory]
    [InlineData("20260719", true)]
    [InlineData("20260229", false)]
    [InlineData("2026-07-19", false)]
    [InlineData("user-value", false)]
    public void DayIdMustBeARealCompactCalendarDate(string dayId, bool expected)
    {
        Assert.Equal(
            expected,
            RedisGameAnalyticsRecorder.TryNormalizeDayId(dayId, out var normalized));
        Assert.Equal(expected ? dayId : string.Empty, normalized);
    }

    [Fact]
    public void UserDigestIsStableWithinDayAndDiffersAcrossDays()
    {
        const string userId = "toss-user-private-identifier";

        var first = RedisGameAnalyticsRecorder.CreateUserDigest("20260719", userId);
        var second = RedisGameAnalyticsRecorder.CreateUserDigest("20260719", userId);
        var nextDay = RedisGameAnalyticsRecorder.CreateUserDigest("20260720", userId);

        Assert.Equal(first, second);
        Assert.NotEqual(first, nextDay);
        Assert.Equal(64, first.Length);
        Assert.DoesNotContain(userId, first, StringComparison.Ordinal);
    }

    [Fact]
    public void RequestThreadOnlyEnqueuesAndNeverCallsRedis()
    {
        var connectionProvider = new NeverRedisConnectionProvider();
        using var runtimeMetrics = new GameAnalyticsRuntimeMetrics();
        using var recorder = new RedisGameAnalyticsRecorder(
            connectionProvider,
            Options.Create(new GameAnalyticsOptions
            {
                Enabled = true,
                KeyPrefix = "timing:test:analytics:v1",
                QueueCapacity = 128,
                BatchSize = 128,
            }),
            runtimeMetrics,
            new OperationalLogThrottler(TimeProvider.System),
            NullLogger<RedisGameAnalyticsRecorder>.Instance);

        for (var index = 0; index < 256; index++)
        {
            recorder.AuthenticationSucceeded("20260719", $"user-{index}");
            recorder.AdRewardClaim("20260719", "granted");
        }

        Assert.Equal(0, connectionProvider.CallCount);
    }

    [Fact]
    public void PipelineHealthMetricsExposeAcceptedDroppedAndPersistedEvents()
    {
        var measurements = new ConcurrentQueue<MetricMeasurement>();
        using var listener = new MeterListener();
        listener.InstrumentPublished = (instrument, currentListener) =>
        {
            if (instrument.Meter.Name == TimingServerMetrics.MeterName &&
                instrument.Name.StartsWith("timing.analytics.", StringComparison.Ordinal))
            {
                currentListener.EnableMeasurementEvents(instrument);
            }
        };
        listener.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
        {
            var reason = tags.ToArray()
                .FirstOrDefault(tag => tag.Key == "reason")
                .Value as string;
            measurements.Enqueue(new MetricMeasurement(instrument.Name, value, reason));
        });
        listener.Start();

        using (var metrics = new GameAnalyticsRuntimeMetrics())
        {
            metrics.QueueAccepted();
            metrics.QueueDequeued();
            metrics.QueueDropped("capacity", 2);
            metrics.WriteSucceeded(3);
            metrics.WriteFailed(4);
        }

        Assert.Contains(
            measurements,
            measurement =>
                measurement.Name == "timing.analytics.queue_dropped" &&
                measurement.Value == 2 &&
                measurement.Reason == "capacity");
        Assert.Contains(
            measurements,
            measurement =>
                measurement.Name == "timing.analytics.write_success_events" &&
                measurement.Value == 3);
        Assert.Contains(
            measurements,
            measurement =>
                measurement.Name == "timing.analytics.write_failure_events" &&
                measurement.Value == 4);
    }

    private static int CountOccurrences(string value, string expected)
    {
        var count = 0;
        var offset = 0;
        while ((offset = value.IndexOf(expected, offset, StringComparison.Ordinal)) >= 0)
        {
            count++;
            offset += expected.Length;
        }

        return count;
    }

    private sealed record MetricMeasurement(string Name, long Value, string? Reason);

    private sealed class NeverRedisConnectionProvider : IRedisConnectionProvider
    {
        private int callCount;

        public int CallCount => Volatile.Read(ref callCount);

        public Task<IConnectionMultiplexer> GetConnectionAsync(
            CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref callCount);
            return Task.FromException<IConnectionMultiplexer>(
                new InvalidOperationException("Redis must not run on the request thread."));
        }
    }
}
