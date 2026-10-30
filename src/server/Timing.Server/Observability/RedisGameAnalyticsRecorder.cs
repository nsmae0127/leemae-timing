using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Channels;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using StackExchange.Redis;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Tickets;

namespace Timing.Server.Observability;

/// <summary>
/// Buffers gameplay analytics in memory and writes aggregate-only Redis data.
/// User identifiers are reduced to a one-way digest before entering the queue and are
/// only submitted to HyperLogLog structures, which cannot enumerate members.
/// </summary>
public sealed class RedisGameAnalyticsRecorder : BackgroundService, IGameAnalyticsRecorder
{
    private const double MaximumScoreMs = 3_600_000;
    private const double MaximumElapsedMs = 3_600_000;
    private const double MaximumRoundTripMs = 60_000;
    internal const string AnalyticsSchemaVersionField = "analytics.schema_version";
    internal const long AnalyticsSchemaVersion = 2;
    internal const string DailyWriteScript = """
        local retention_seconds = tonumber(ARGV[1])
        local counter_count = tonumber(ARGV[2])
        local counter_start = 3
        local validation_cursor = counter_start

        -- Redis scripts prevent interleaving but do not roll back runtime errors.
        -- Validate every existing HLL and numeric counter before any mutation.
        redis.call('PFCOUNT', KEYS[2])
        redis.call('PFCOUNT', KEYS[3])

        for index = 1, counter_count do
            local current = redis.call('HGET', KEYS[1], ARGV[validation_cursor])
            if current and not tonumber(current) then
                return redis.error_reply('analytics counter is not numeric')
            end
            validation_cursor = validation_cursor + 2
        end

        local active_count = tonumber(ARGV[validation_cursor])
        validation_cursor = validation_cursor + 1 + active_count
        local round_count = tonumber(ARGV[validation_cursor])
        validation_cursor = validation_cursor + 1 + round_count
        local stage_count = tonumber(ARGV[validation_cursor])
        validation_cursor = validation_cursor + 1
        if #KEYS ~= 3 + stage_count then
            return redis.error_reply('analytics stage key count mismatch')
        end
        for stage_index = 1, stage_count do
            redis.call('PFCOUNT', KEYS[3 + stage_index])
            local stage_user_count = tonumber(ARGV[validation_cursor])
            validation_cursor = validation_cursor + 1 + stage_user_count
        end

        redis.call('HSET', KEYS[1], 'analytics.schema_version', '2')
        redis.call('EXPIRE', KEYS[1], retention_seconds)

        local cursor = counter_start
        for index = 1, counter_count do
            redis.call('HINCRBYFLOAT', KEYS[1], ARGV[cursor], ARGV[cursor + 1])
            cursor = cursor + 2
        end

        active_count = tonumber(ARGV[cursor])
        cursor = cursor + 1
        if active_count > 0 then
            local active_values = {}
            for index = 1, active_count do
                active_values[index] = ARGV[cursor]
                cursor = cursor + 1
            end
            redis.call('PFADD', KEYS[2], unpack(active_values))
        end
        if redis.call('EXISTS', KEYS[2]) == 1 then
            redis.call('EXPIRE', KEYS[2], retention_seconds)
        end

        round_count = tonumber(ARGV[cursor])
        cursor = cursor + 1
        if round_count > 0 then
            local round_values = {}
            for index = 1, round_count do
                round_values[index] = ARGV[cursor]
                cursor = cursor + 1
            end
            redis.call('PFADD', KEYS[3], unpack(round_values))
        end
        if redis.call('EXISTS', KEYS[3]) == 1 then
            redis.call('EXPIRE', KEYS[3], retention_seconds)
        end

        stage_count = tonumber(ARGV[cursor])
        cursor = cursor + 1
        for stage_index = 1, stage_count do
            local stage_user_count = tonumber(ARGV[cursor])
            cursor = cursor + 1
            if stage_user_count > 0 then
                local stage_user_values = {}
                for user_index = 1, stage_user_count do
                    stage_user_values[user_index] = ARGV[cursor]
                    cursor = cursor + 1
                end
                redis.call('PFADD', KEYS[3 + stage_index], unpack(stage_user_values))
            end
            if redis.call('EXISTS', KEYS[3 + stage_index]) == 1 then
                redis.call('EXPIRE', KEYS[3 + stage_index], retention_seconds)
            end
        end

        return 1
        """;

    private readonly IRedisConnectionProvider _connectionProvider;
    private readonly GameAnalyticsOptions _options;
    private readonly GameAnalyticsRuntimeMetrics _metrics;
    private readonly OperationalLogThrottler _logThrottler;
    private readonly ILogger<RedisGameAnalyticsRecorder> _logger;
    private readonly Channel<AnalyticsEvent> _events;
    private int acceptingEvents = 1;
    private long queuedEventCount;

    public RedisGameAnalyticsRecorder(
        IRedisConnectionProvider connectionProvider,
        IOptions<GameAnalyticsOptions> options,
        GameAnalyticsRuntimeMetrics metrics,
        OperationalLogThrottler logThrottler,
        ILogger<RedisGameAnalyticsRecorder> logger)
    {
        _connectionProvider = connectionProvider;
        _options = options.Value;
        _metrics = metrics;
        _logThrottler = logThrottler;
        _logger = logger;
        _events = Channel.CreateBounded<AnalyticsEvent>(new BoundedChannelOptions(
            _options.QueueCapacity)
        {
            AllowSynchronousContinuations = false,
            FullMode = BoundedChannelFullMode.Wait,
            SingleReader = true,
            SingleWriter = false,
        });
    }

    public void AuthenticationSucceeded(string dayId, string userId)
    {
        if (!_options.Enabled)
        {
            return;
        }

        TryEnqueueUserEvent(
            dayId,
            userId,
            (normalizedDayId, userHash) =>
                new AuthenticationSucceededEvent(normalizedDayId, userHash));
    }

    public void AuthenticationFailed(string dayId, string reason)
    {
        if (!_options.Enabled)
        {
            return;
        }

        try
        {
            if (!TryNormalizeDayId(dayId, out var normalizedDayId))
            {
                _metrics.QueueDropped("invalid");
                return;
            }

            Enqueue(new AuthenticationFailedEvent(
                normalizedDayId,
                NormalizeAuthenticationFailure(reason)));
        }
        catch (Exception)
        {
            _metrics.QueueDropped("invalid");
        }
    }

    public void RoundStarted(GameAnalyticsRoundStartedRecord record)
    {
        if (!_options.Enabled)
        {
            return;
        }

        if (record is null)
        {
            _metrics.QueueDropped("invalid");
            return;
        }

        TryEnqueueUserEvent(
            record.DayId,
            record.UserId,
            (normalizedDayId, userHash) => new RoundStartedEvent(
                normalizedDayId,
                userHash,
                NormalizeMode(record.GameMode),
                NormalizeStageId(record.StageId),
                NormalizeGimmick(record.GimmickType),
                record.IsRankedAttempt,
                record.TicketConsumed));
    }

    public void RoundCompleted(GameAnalyticsRoundCompletedRecord record)
    {
        if (!_options.Enabled)
        {
            return;
        }

        if (record is null)
        {
            _metrics.QueueDropped("invalid");
            return;
        }

        TryEnqueueUserEvent(
            record.DayId,
            record.UserId,
            (normalizedDayId, userHash) => new RoundCompletedEvent(
                normalizedDayId,
                userHash,
                NormalizeMode(record.GameMode),
                NormalizeStageId(record.StageId),
                NormalizeGimmick(record.GimmickType),
                record.IsRankedAttempt,
                NormalizeMeasurement(record.ScoreMs, MaximumScoreMs),
                NormalizeMeasurement(record.ElapsedMs, MaximumElapsedMs),
                NormalizeMeasurement(record.TargetDurationMs, MaximumElapsedMs),
                record.NetworkRoundTripMs.HasValue
                    ? NormalizeMeasurement(record.NetworkRoundTripMs.Value, MaximumRoundTripMs)
                    : null));
    }

    public void RoundEnriched(GameAnalyticsRoundEnrichedRecord record)
    {
        if (!_options.Enabled)
        {
            return;
        }

        if (record is null)
        {
            _metrics.QueueDropped("invalid");
            return;
        }

        TryEnqueueUserEvent(
            record.DayId,
            record.UserId,
            (normalizedDayId, userHash) => new RoundEnrichedEvent(
                normalizedDayId,
                userHash,
                NormalizeMode(record.GameMode),
                NormalizeStageId(record.StageId),
                NormalizeTier(record.Tier),
                NormalizeStars(record.Stars),
                record.StageCleared,
                record.LeaderboardRecorded,
                record.IsPersonalBest,
                record.StarMilestoneTicketGranted));
    }

    public void ProgressSnapshot(GameAnalyticsProgressSnapshotRecord record)
    {
        if (!_options.Enabled)
        {
            return;
        }

        if (record is null)
        {
            _metrics.QueueDropped("invalid");
            return;
        }

        TryEnqueueUserEvent(
            record.DayId,
            record.UserId,
            (normalizedDayId, userHash) =>
            {
                var reachedStageIds = NormalizeReachedStageIds(
                    record.ReachedStageIds,
                    _options.MaximumTrackedStageId);
                return new ProgressSnapshotEvent(
                    normalizedDayId,
                    userHash,
                    reachedStageIds);
            });
    }

    internal static int[] NormalizeReachedStageIds(
        IEnumerable<int>? stageIds,
        int maximumTrackedStageId) =>
        stageIds?
            .Where(stageId =>
                stageId >= 1 &&
                stageId <= maximumTrackedStageId)
            .Distinct()
            .Order()
            .Take(maximumTrackedStageId)
            .ToArray() ?? [];

    public void ShareRewardClaim(string dayId, string status, int ticketsGranted = 0)
    {
        if (!_options.Enabled)
        {
            return;
        }

        try
        {
            if (!TryNormalizeDayId(dayId, out var normalizedDayId))
            {
                _metrics.QueueDropped("invalid");
                return;
            }

            var normalizedStatus = NormalizeShareRewardStatus(status);
            var normalizedTicketsGranted =
                string.Equals(normalizedStatus, "granted", StringComparison.Ordinal) &&
                ticketsGranted is >= 1 and <= ContactsViralRewardOptions.MaximumRecipientsPerClaim
                    ? ticketsGranted
                    : 0;
            Enqueue(new ShareRewardClaimEvent(
                normalizedDayId,
                normalizedStatus,
                normalizedTicketsGranted));
        }
        catch (Exception)
        {
            _metrics.QueueDropped("invalid");
        }
    }

    public void AdRewardClaim(string dayId, string status)
    {
        if (!_options.Enabled)
        {
            return;
        }

        try
        {
            if (!TryNormalizeDayId(dayId, out var normalizedDayId))
            {
                _metrics.QueueDropped("invalid");
                return;
            }

            Enqueue(new AdRewardClaimEvent(
                normalizedDayId,
                NormalizeAdRewardStatus(status)));
        }
        catch (Exception)
        {
            _metrics.QueueDropped("invalid");
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!_options.Enabled)
        {
            return;
        }

        _logger.LogInformation(
            "Aggregate game analytics started with {RetentionDays}-day daily retention",
            _options.DailyRetentionDays);

        try
        {
            using var timer = new PeriodicTimer(
                TimeSpan.FromMilliseconds(_options.FlushIntervalMs));
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                await FlushAvailableAsync(stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
        finally
        {
            Volatile.Write(ref acceptingEvents, 0);
            _events.Writer.TryComplete();

            // A bounded best-effort drain reduces shutdown loss without making
            // request threads or normal host shutdown wait on Redis.
            using var drainTimeout = new CancellationTokenSource(
                TimeSpan.FromMilliseconds(_options.ShutdownDrainTimeoutMs));
            await FlushAvailableAsync(drainTimeout.Token);

            var shutdownDropped = Interlocked.Exchange(ref queuedEventCount, 0);
            if (shutdownDropped > 0)
            {
                _metrics.QueueAbandoned("shutdown", shutdownDropped);
                _logger.LogWarning(
                    "Game analytics stopped with {EventCount} queued events not persisted",
                    shutdownDropped);
            }
        }
    }

    private void TryEnqueueUserEvent(
        string dayId,
        string userId,
        Func<string, string, AnalyticsEvent> eventFactory)
    {
        try
        {
            if (!TryNormalizeDayId(dayId, out var normalizedDayId) ||
                string.IsNullOrWhiteSpace(userId) ||
                userId.Length > 256)
            {
                _metrics.QueueDropped("invalid");
                return;
            }

            // The raw identifier is discarded before the event enters the queue.
            var userHash = CreateUserDigest(normalizedDayId, userId);
            Enqueue(eventFactory(normalizedDayId, userHash));
        }
        catch (Exception)
        {
            _metrics.QueueDropped("invalid");
        }
    }

    private void Enqueue(AnalyticsEvent analyticsEvent)
    {
        if (Volatile.Read(ref acceptingEvents) == 0)
        {
            RecordQueueDrop("shutdown", analyticsEvent);
            return;
        }

        Interlocked.Increment(ref queuedEventCount);
        if (!_events.Writer.TryWrite(analyticsEvent))
        {
            Interlocked.Decrement(ref queuedEventCount);
            var dropReason = Volatile.Read(ref acceptingEvents) == 0
                ? "shutdown"
                : "capacity";
            RecordQueueDrop(dropReason, analyticsEvent);
            return;
        }

        _metrics.QueueAccepted();
    }

    private void RecordQueueDrop(string reason, AnalyticsEvent analyticsEvent)
    {
        var eventKind = analyticsEvent switch
        {
            AuthenticationSucceededEvent => "auth_succeeded",
            AuthenticationFailedEvent => "auth_failed",
            RoundStartedEvent => "round_started",
            RoundCompletedEvent => "round_completed",
            RoundEnrichedEvent => "round_enriched",
            ProgressSnapshotEvent => "progress_snapshot",
            ShareRewardClaimEvent => "share_reward",
            AdRewardClaimEvent => "ad_reward",
            _ => "unknown",
        };
        _metrics.QueueDropped(reason, eventKind: eventKind);
        if (_logThrottler.ShouldLog(
                $"game-analytics:queue-{reason}",
                TimeSpan.FromSeconds(_options.FailureLogThrottleSeconds)))
        {
            _logger.LogWarning(
                "Game analytics {EventKind} event was dropped due to {DropReason}",
                eventKind,
                reason);
        }
    }

    private async Task FlushAvailableAsync(CancellationToken cancellationToken)
    {
        var batch = new List<AnalyticsEvent>(_options.BatchSize);
        while (!cancellationToken.IsCancellationRequested)
        {
            batch.Clear();
            while (batch.Count < _options.BatchSize &&
                   _events.Reader.TryRead(out var analyticsEvent))
            {
                Interlocked.Decrement(ref queuedEventCount);
                _metrics.QueueDequeued();
                batch.Add(analyticsEvent);
            }

            if (batch.Count == 0)
            {
                return;
            }

            await WriteBatchAsync(batch, cancellationToken);
            if (batch.Count < _options.BatchSize)
            {
                return;
            }
        }
    }

    private async Task WriteBatchAsync(
        IReadOnlyList<AnalyticsEvent> events,
        CancellationToken cancellationToken)
    {
        var days = Aggregate(events);
        IConnectionMultiplexer connection;
        try
        {
            connection = await _connectionProvider.GetConnectionAsync(cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            _metrics.WriteFailed(events.Count);
            _logger.LogWarning(
                "Game analytics connection was canceled with {EventCount} dequeued events not persisted",
                events.Count);
            return;
        }
        catch (Exception exception)
        {
            _metrics.WriteFailed(events.Count);
            LogWriteFailure(exception, events.Count, "connection");
            return;
        }

        var database = connection.GetDatabase();
        var canceledEvents = 0;
        foreach (var (dayId, day) in days)
        {
            if (cancellationToken.IsCancellationRequested)
            {
                _metrics.WriteFailed(day.EventCount);
                canceledEvents += day.EventCount;
                continue;
            }

            try
            {
                var keys = new RedisKey[]
                    {
                        CountersKey(dayId),
                        ActiveUsersKey(dayId),
                        RoundUsersKey(dayId),
                    }
                    .Concat(day.StageReachUserHashes.Keys
                        .Order()
                        .Select(stageId => (RedisKey)StageReachUsersKey(dayId, stageId)))
                    .ToArray();
                await database.ScriptEvaluateAsync(
                    DailyWriteScript,
                    keys,
                    BuildDailyScriptArguments(day));
                _metrics.WriteSucceeded(day.EventCount);
            }
            catch (Exception exception)
            {
                // Each day uses one cluster-slot Lua operation. Every successful
                // daily-key mutation is immediately paired with its retention
                // TTL inside the same uninterrupted script. Ambiguous timeouts
                // are not retried because replaying increments could overcount.
                _metrics.WriteFailed(day.EventCount);
                LogWriteFailure(exception, day.EventCount, "daily");
            }
        }

        if (canceledEvents > 0)
        {
            _logger.LogWarning(
                "Game analytics drain ended with {EventCount} dequeued events not persisted",
                canceledEvents);
        }
    }

    private RedisValue[] BuildDailyScriptArguments(DayAggregation day)
    {
        var arguments = new List<RedisValue>(
            3 +
            ((day.IntegerCounters.Count + day.MeasurementSums.Count) * 2) +
            day.ActiveUserHashes.Count +
            day.RoundUserHashes.Count +
            day.StageReachUserHashes.Sum(pair => pair.Value.Count + 1));
        arguments.Add(checked(_options.DailyRetentionDays * 86_400L));
        arguments.Add(day.IntegerCounters.Count + day.MeasurementSums.Count);

        foreach (var (field, increment) in day.IntegerCounters.OrderBy(
                     pair => pair.Key,
                     StringComparer.Ordinal))
        {
            arguments.Add(field);
            arguments.Add(increment);
        }
        foreach (var (field, increment) in day.MeasurementSums.OrderBy(
                     pair => pair.Key,
                     StringComparer.Ordinal))
        {
            arguments.Add(field);
            arguments.Add(increment.ToString("0.###", CultureInfo.InvariantCulture));
        }

        arguments.Add(day.ActiveUserHashes.Count);
        arguments.AddRange(ToRedisValues(day.ActiveUserHashes));
        arguments.Add(day.RoundUserHashes.Count);
        arguments.AddRange(ToRedisValues(day.RoundUserHashes));
        arguments.Add(day.StageReachUserHashes.Count);
        foreach (var (_, userHashes) in day.StageReachUserHashes.OrderBy(pair => pair.Key))
        {
            arguments.Add(userHashes.Count);
            arguments.AddRange(ToRedisValues(userHashes));
        }
        return arguments.ToArray();
    }

    private void LogWriteFailure(Exception exception, int eventCount, string scope)
    {
        if (_logThrottler.ShouldLog(
                $"game-analytics:redis-write:{scope}",
                TimeSpan.FromSeconds(_options.FailureLogThrottleSeconds)))
        {
            _logger.LogWarning(
                exception.GetBaseException(),
                "Game analytics {Scope} write failed; {EventCount} aggregate events were not retried",
                scope,
                eventCount);
        }
    }

    private Dictionary<string, DayAggregation> Aggregate(
        IReadOnlyList<AnalyticsEvent> events)
    {
        var days = new Dictionary<string, DayAggregation>(StringComparer.Ordinal);
        foreach (var analyticsEvent in events)
        {
            if (!days.TryGetValue(analyticsEvent.DayId, out var day))
            {
                day = new DayAggregation();
                days.Add(analyticsEvent.DayId, day);
            }

            switch (analyticsEvent)
            {
                case AuthenticationSucceededEvent succeeded:
                    day.Increment("auth.succeeded");
                    day.AddActiveUser(succeeded.UserHash);
                    break;

                case AuthenticationFailedEvent failed:
                    day.Increment("auth.failed");
                    day.Increment($"auth.failed.{failed.Reason}");
                    break;

                case RoundStartedEvent started:
                    AddRoundStarted(day, started);
                    break;

                case RoundCompletedEvent completed:
                    AddRoundCompleted(day, completed);
                    break;

                case RoundEnrichedEvent enriched:
                    AddRoundEnriched(day, enriched);
                    break;

                case ProgressSnapshotEvent progress:
                    day.AddActiveUser(progress.UserHash);
                    foreach (var stageId in progress.ReachedStageIds)
                    {
                        day.AddStageReachUser(stageId, progress.UserHash);
                    }
                    break;

                case ShareRewardClaimEvent share:
                    day.Increment(
                        $"ticket.share.{share.Status}",
                        ResolveShareRewardCounterIncrement(
                            share.Status,
                            share.TicketsGranted));
                    break;
                case AdRewardClaimEvent ad:
                    day.Increment($"ticket.ad.{ad.Status}");
                    break;
            }

            day.EventCount++;
        }

        return days;
    }

    private static void AddRoundStarted(DayAggregation day, RoundStartedEvent started)
    {
        day.AddActiveUser(started.UserHash);
        day.AddRoundUser(started.UserHash);
        day.Increment("round.started.total");
        day.Increment($"round.started.mode.{started.GameMode}");
        day.Increment($"round.started.gimmick.{started.GimmickType}");
        if (started.StageId is { } stageId)
        {
            day.Increment($"round.started.stage.{stageId}");
            if (string.Equals(started.GameMode, "story", StringComparison.Ordinal))
            {
                day.Increment($"story.stage.{stageId}.started");
            }
        }
        if (started.IsRankedAttempt)
        {
            day.Increment("round.started.ranked");
        }
        if (started.TicketConsumed &&
            string.Equals(started.GameMode, "daily", StringComparison.Ordinal))
        {
            day.Increment("ticket.consumed.daily");
        }
    }

    private static void AddRoundCompleted(DayAggregation day, RoundCompletedEvent completed)
    {
        day.AddActiveUser(completed.UserHash);
        day.AddRoundUser(completed.UserHash);
        day.Increment("round.completed.total");
        day.Increment($"round.completed.mode.{completed.GameMode}");
        day.Increment($"round.completed.gimmick.{completed.GimmickType}");
        if (completed.StageId is { } stageId)
        {
            day.Increment($"round.completed.stage.{stageId}");
            if (string.Equals(completed.GameMode, "story", StringComparison.Ordinal))
            {
                day.Increment($"story.stage.{stageId}.completed");
            }
        }

        if (completed.IsRankedAttempt)
        {
            day.Increment("round.completed.ranked");
        }

        if (completed.ScoreMs is { } scoreMs)
        {
            day.Increment("round.score.count");
            day.AddMeasurement("round.score.sum_ms", scoreMs);
            day.Increment($"round.score.{completed.GameMode}.count");
            day.AddMeasurement($"round.score.{completed.GameMode}.sum_ms", scoreMs);
            day.Increment(
                $"round.score.bucket.{completed.GameMode}.{ResolveScoreBucket(scoreMs)}");
        }
        if (completed.ElapsedMs is { } elapsedMs)
        {
            day.Increment("round.elapsed.count");
            day.AddMeasurement("round.elapsed.sum_ms", elapsedMs);
        }
        if (completed.TargetDurationMs is { } targetDurationMs)
        {
            day.Increment("round.target.count");
            day.AddMeasurement("round.target.sum_ms", targetDurationMs);
        }
        if (completed.NetworkRoundTripMs is { } roundTripMs)
        {
            day.Increment("round.rtt.count");
            day.AddMeasurement("round.rtt.sum_ms", roundTripMs);
        }
    }

    private static void AddRoundEnriched(DayAggregation day, RoundEnrichedEvent enriched)
    {
        day.Increment("round.enriched.total");
        day.Increment($"round.enriched.mode.{enriched.GameMode}");
        day.Increment($"round.enriched.tier.{enriched.Tier}");
        if (enriched.LeaderboardRecorded)
        {
            day.Increment("leaderboard.recorded");
        }
        if (enriched.IsPersonalBest)
        {
            day.Increment("leaderboard.personal_best");
        }
        if (enriched.StarMilestoneTicketGranted)
        {
            day.Increment("ticket.star_milestone.granted");
        }

        if (string.Equals(enriched.GameMode, "story", StringComparison.Ordinal) &&
            enriched.StageId is { } storyStageId)
        {
            day.Increment($"story.stage.{storyStageId}.enriched");
            if (enriched.StageCleared)
            {
                day.Increment($"story.stage.{storyStageId}.clear");
            }
            if (enriched.Stars is { } stars)
            {
                day.Increment($"story.stage.{storyStageId}.stars.{stars}");
            }
        }
    }

    private int? NormalizeStageId(int? stageId) =>
        stageId is >= 1 && stageId <= _options.MaximumTrackedStageId
            ? stageId
            : null;

    private static double? NormalizeMeasurement(double value, double maximum) =>
        double.IsFinite(value) && value >= 0 && value <= maximum
            ? value
            : null;

    private static int? NormalizeStars(int? stars) =>
        stars is >= 0 and <= 3 ? stars : null;

    internal static string CreateUserDigest(string dayId, string userId) =>
        Convert.ToHexString(
            SHA256.HashData(Encoding.UTF8.GetBytes($"{dayId}\0{userId}")));

    internal static bool TryNormalizeDayId(string dayId, out string normalized)
    {
        normalized = string.Empty;
        if (dayId is not { Length: 8 } ||
            dayId.Any(character => character is < '0' or > '9') ||
            !DateOnly.TryParseExact(
                dayId,
                "yyyyMMdd",
                CultureInfo.InvariantCulture,
                DateTimeStyles.None,
                out _))
        {
            return false;
        }

        normalized = dayId;
        return true;
    }

    internal static string NormalizeMode(string? mode) =>
        mode?.Trim().ToLowerInvariant() switch
        {
            "daily" => "daily",
            "story" => "story",
            _ => "other",
        };

    internal static string NormalizeGimmick(string? gimmick) =>
        gimmick?.Trim().ToLowerInvariant() switch
        {
            "none" => "none",
            "blind" => "blind",
            "dailyblind" => "daily_blind",
            "shake" => "shake",
            "dailyshake" => "daily_shake",
            "glitch" => "glitch",
            "dailyglitch" => "daily_glitch",
            "pulse" => "pulse",
            "dailypulse" => "daily_pulse",
            "blurglitch" => "blur_glitch",
            "ghosttrail" => "ghost_trail",
            "complexglitch" => "complex_glitch",
            "totaldarkness" => "total_darkness",
            _ => "other",
        };

    internal static string NormalizeTier(string? tier) =>
        tier?.Trim().ToLowerInvariant() switch
        {
            "timemaster" => "time_master",
            "gold" => "gold",
            "silver" => "silver",
            "bronze" => "bronze",
            "participant" => "participant",
            "unranked" => "unranked",
            _ => "other",
        };

    internal static string NormalizeAuthenticationFailure(string? reason) =>
        reason?.Trim().ToLowerInvariant() switch
        {
            "timeout" => "timeout",
            "dependencyunavailable" => "dependency_unavailable",
            "invalidcredentials" => "invalid_credentials",
            "userconnectionlimit" => "user_connection_limit",
            "capacity" => "capacity",
            _ => "other",
        };

    internal static string NormalizeShareRewardStatus(string? status) =>
        status?.Trim().ToLowerInvariant() switch
        {
            "granted" => "granted",
            "rejected" => "rejected",
            "idempotent" => "idempotent",
            "alreadyclaimed" => "already_claimed",
            "ticketsremaining" => "tickets_remaining",
            "dailylimitreached" => "daily_limit_reached",
            "disabled" => "disabled",
            _ => "other",
        };

    internal static long ResolveShareRewardCounterIncrement(
        string status,
        int ticketsGranted) =>
        string.Equals(status, "granted", StringComparison.Ordinal)
            ? ticketsGranted
            : 1;

    internal static string NormalizeAdRewardStatus(string? status) =>
        status?.Trim().ToLowerInvariant() switch
        {
            "granted" => "granted",
            "pending" => "pending",
            "rejected" => "rejected",
            "idempotent" => "idempotent",
            "alreadyclaimed" => "already_claimed",
            "ticketsremaining" => "tickets_remaining",
            "dailylimitreached" => "daily_limit_reached",
            "disabled" => "disabled",
            _ => "other",
        };

    internal static string ResolveScoreBucket(double scoreMs) =>
        scoreMs <= 10 ? "le_10" :
        scoreMs <= 50 ? "gt_10_le_50" :
        scoreMs <= 100 ? "gt_50_le_100" :
        scoreMs <= 250 ? "gt_100_le_250" :
        scoreMs <= 500 ? "gt_250_le_500" :
        scoreMs <= 1_000 ? "gt_500_le_1000" :
        "gt_1000";

    private string CountersKey(string dayId) =>
        $"{_options.KeyPrefix}:{{{dayId}}}:counters";

    private string ActiveUsersKey(string dayId) =>
        $"{_options.KeyPrefix}:{{{dayId}}}:active-users";

    private string RoundUsersKey(string dayId) =>
        $"{_options.KeyPrefix}:{{{dayId}}}:round-users";

    private string StageReachUsersKey(string dayId, int stageId) =>
        $"{_options.KeyPrefix}:{{{dayId}}}:stage-reached:{stageId}";

    private static RedisValue[] ToRedisValues(IEnumerable<string> values) =>
        values.Select(value => (RedisValue)value).ToArray();

    private abstract record AnalyticsEvent(string DayId);

    private sealed record AuthenticationSucceededEvent(
        string DayId,
        string UserHash) : AnalyticsEvent(DayId);

    private sealed record AuthenticationFailedEvent(
        string DayId,
        string Reason) : AnalyticsEvent(DayId);

    private sealed record RoundStartedEvent(
        string DayId,
        string UserHash,
        string GameMode,
        int? StageId,
        string GimmickType,
        bool IsRankedAttempt,
        bool TicketConsumed) : AnalyticsEvent(DayId);

    private sealed record RoundCompletedEvent(
        string DayId,
        string UserHash,
        string GameMode,
        int? StageId,
        string GimmickType,
        bool IsRankedAttempt,
        double? ScoreMs,
        double? ElapsedMs,
        double? TargetDurationMs,
        double? NetworkRoundTripMs) : AnalyticsEvent(DayId);

    private sealed record RoundEnrichedEvent(
        string DayId,
        string UserHash,
        string GameMode,
        int? StageId,
        string Tier,
        int? Stars,
        bool StageCleared,
        bool LeaderboardRecorded,
        bool IsPersonalBest,
        bool StarMilestoneTicketGranted) : AnalyticsEvent(DayId);

    private sealed record ProgressSnapshotEvent(
        string DayId,
        string UserHash,
        IReadOnlyList<int> ReachedStageIds) : AnalyticsEvent(DayId);

    private sealed record ShareRewardClaimEvent(
        string DayId,
        string Status,
        int TicketsGranted) : AnalyticsEvent(DayId);

    private sealed record AdRewardClaimEvent(
        string DayId,
        string Status) : AnalyticsEvent(DayId);

    private sealed class DayAggregation
    {
        public int EventCount { get; set; }

        public Dictionary<string, long> IntegerCounters { get; } =
            new(StringComparer.Ordinal);

        public Dictionary<string, double> MeasurementSums { get; } =
            new(StringComparer.Ordinal);

        public HashSet<string> ActiveUserHashes { get; } =
            new(StringComparer.Ordinal);

        public HashSet<string> RoundUserHashes { get; } =
            new(StringComparer.Ordinal);

        public Dictionary<int, HashSet<string>> StageReachUserHashes { get; } = [];

        public void Increment(string field, long amount = 1)
        {
            IntegerCounters[field] =
                IntegerCounters.GetValueOrDefault(field) + amount;
        }

        public void AddMeasurement(string field, double value)
        {
            MeasurementSums[field] = MeasurementSums.GetValueOrDefault(field) + value;
        }

        public void AddActiveUser(string userHash) => ActiveUserHashes.Add(userHash);

        public void AddRoundUser(string userHash) => RoundUserHashes.Add(userHash);

        public void AddStageReachUser(int stageId, string userHash)
        {
            if (!StageReachUserHashes.TryGetValue(stageId, out var users))
            {
                users = new HashSet<string>(StringComparer.Ordinal);
                StageReachUserHashes.Add(stageId, users);
            }

            users.Add(userHash);
        }
    }
}
