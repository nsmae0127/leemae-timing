using System.Collections.Concurrent;
using System.Diagnostics.Metrics;
using System.Globalization;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.DependencyInjection;
using Timing.Contracts;
using Timing.Server.Ads;
using Timing.Server.Authentication;
using Timing.Server.Leaderboard;
using Timing.Server.Observability;
using Timing.Server.Progression;
using Timing.Server.Tickets;
using Timing.Server.WebSockets;

namespace Timing.Server.Tests;

public sealed partial class WebSocketSessionTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
    };

    [Fact]
    public async Task IosStageLeaderboardIncludesExistingProgressAndDoesNotAwardPointsOrTickets()
    {
        await using var factory = new TestApplicationFactory();
        var progress = factory.Services.GetRequiredService<IStageProgressRepository>();
        const string user = "apple-user-stage-reader";
        foreach (var player in new[] { user, "apple-user-stage-other" })
            foreach (var stage in Enumerable.Range(101, 4))
                await progress.RecordResultAsync(player, stage, 1, 50, default);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:" + user, "stage-auth", true);
        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload>
        {
            Type = MessageTypes.GetBootstrap, RequestId = "stage-bootstrap",
            Payload = new() { LeaderboardId = "stage", LeaderboardLimit = 1 },
        });
        var bootstrap = (await ReceiveAsync<BootstrapPayload>(socket)).Payload!;
        Assert.True(bootstrap.PlayerState.StageLeaderboardEnabled);
        Assert.Equal(1, bootstrap.Leaderboard.CurrentPlayerStageRank);
        Assert.Equal(5, bootstrap.Leaderboard.CurrentPlayerStageNumber);
        Assert.Equal(1, bootstrap.Leaderboard.NextOffset);
        var first = Assert.Single(bootstrap.Leaderboard.Entries);
        Assert.Equal(5, first.StageNumber);
        Assert.Equal(TimingTiers.Unranked, first.Tier);
        Assert.DoesNotContain("apple-user-", first.UserId);
        Assert.Equal("stage", bootstrap.Leaderboard.SeasonId);
        Assert.Equal(0, bootstrap.Leaderboard.SeasonEndsAtUnixMs);
        for (var attempt = 0; attempt < 2; attempt++)
        {
            await SendAsync(socket, new ProtocolEnvelope<GetLeaderboardPayload>
            {
                Type = MessageTypes.GetLeaderboard, RequestId = "stage-page-" + attempt,
                Payload = new() { LeaderboardId = "stage", Offset = 1, Limit = 1 },
            });
            var page = (await ReceiveAsync<LeaderboardPayload>(socket)).Payload!;
            Assert.Null(page.NextOffset);
            var entry = Assert.Single(page.Entries);
            Assert.Equal(1, entry.Rank);
            Assert.Equal(5, entry.StageNumber);
            Assert.NotEqual(first.UserId, entry.UserId);
        }
        await SendAsync(socket, new ProtocolEnvelope<GetPlayerStatePayload> { Type = MessageTypes.GetPlayerState, RequestId = "after-stage-ranking", Payload = new() });
        var after = (await ReceiveAsync<PlayerStatePayload>(socket)).Payload!;
        Assert.Equal(bootstrap.PlayerState.RemainingTickets, after.RemainingTickets);
        Assert.Equal(bootstrap.PlayerState.WeeklyPoints, after.WeeklyPoints);
        Assert.Equal(bootstrap.PlayerState.MonthlyPoints, after.MonthlyPoints);
        Assert.Equal(bootstrap.PlayerState.AlltimePoints, after.AlltimePoints);
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", default);
    }

    [Fact]
    public async Task AlltimeLeaderboardPaginatesBeyond100AndBootstrapAdvertisesNextPage()
    {
        var repository = new FakeLeaderboardRepository();
        for (var index = 0; index < 132; index++)
            await repository.IncrementPointsAsync("alltime_points", $"ranker-{index}", 20, CancellationToken.None);
        await using var factory = new TestApplicationFactory(leaderboardRepository: repository);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:pagination-reader", "auth-pages");
        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload>
        {
            Type = MessageTypes.GetBootstrap, RequestId = "bootstrap-pages",
            Payload = new GetBootstrapPayload { LeaderboardLimit = 100, LeaderboardId = "alltime" },
        });
        var bootstrap = (await ReceiveAsync<BootstrapPayload>(socket)).Payload!;
        Assert.Equal(100, bootstrap.Leaderboard.Entries.Count);
        Assert.Equal(100, bootstrap.Leaderboard.NextOffset);
        await SendAsync(socket, new ProtocolEnvelope<GetLeaderboardPayload>
        {
            Type = MessageTypes.GetLeaderboard, RequestId = "second-page",
            Payload = new GetLeaderboardPayload { Limit = 100, LeaderboardId = "alltime", Offset = 100 },
        });
        var page = (await ReceiveAsync<LeaderboardPayload>(socket)).Payload!;
        Assert.Equal(100, page.Offset);
        Assert.Null(page.NextOffset);
        Assert.Equal(Enumerable.Range(101, 32), page.Entries.Select(entry => entry.Rank));
        Assert.Equal(132, bootstrap.Leaderboard.Entries.Concat(page.Entries).Select(entry => entry.UserId).Distinct().Count());
        Assert.All(page.Entries, entry => Assert.DoesNotContain("ranker-", entry.UserId));
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(int.MaxValue)]
    public async Task InvalidLeaderboardOffsetReturnsError(int offset)
    {
        await using var factory = new TestApplicationFactory();
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:invalid-offset", "auth-offset");
        await SendAsync(socket, new ProtocolEnvelope<GetLeaderboardPayload>
        {
            Type = MessageTypes.GetLeaderboard, RequestId = "invalid-offset",
            Payload = new GetLeaderboardPayload { Limit = 100, LeaderboardId = "alltime", Offset = offset },
        });
        var error = await ReceiveAsync<ErrorPayload>(socket);
        Assert.Equal(ProtocolErrorCodes.InvalidLeaderboardOffset, error.Payload!.Code);
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task AuthenticatedClientCanPingServer()
    {
        await using var factory = new TestApplicationFactory();
        using var socket = await ConnectAsync(factory);

        var hello = await ReceiveAsync<HelloPayload>(socket);
        Assert.Equal(MessageTypes.Hello, hello.Type);
        Assert.Equal(ProtocolConstants.Version, hello.Payload?.ProtocolVersion);

        await AuthenticateAsync(socket, "dev:player-1", "auth-1");

        const long clientTime = 1_710_000_000_123;
        await SendAsync(socket, new ProtocolEnvelope<PingPayload>
        {
            Type = MessageTypes.Ping,
            RequestId = "ping-1",
            SentAtUnixMs = clientTime,
            Payload = new PingPayload { ClientTimeUnixMs = clientTime },
        });

        var pong = await ReceiveAsync<PongPayload>(socket);
        Assert.Equal(MessageTypes.Pong, pong.Type);
        Assert.Equal("ping-1", pong.RequestId);
        Assert.Equal(clientTime, pong.Payload?.ClientTimeUnixMs);
        Assert.True(pong.Payload?.ServerReceivedAtUnixMs > 0);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task UnknownMessageMetricsCollapseAttackerControlledTypes()
    {
        var inboundTypes = new ConcurrentQueue<string>();
        using var listener = new MeterListener();
        listener.InstrumentPublished = (instrument, currentListener) =>
        {
            if (instrument.Meter.Name == TimingServerMetrics.MeterName &&
                instrument.Name == "timing.websocket.messages")
            {
                currentListener.EnableMeasurementEvents(instrument);
            }
        };
        listener.SetMeasurementEventCallback<long>((_, _, tags, _) =>
        {
            string? direction = null;
            string? type = null;
            foreach (var tag in tags)
            {
                if (tag.Key == "direction")
                {
                    direction = tag.Value as string;
                }
                else if (tag.Key == "type")
                {
                    type = tag.Value as string;
                }
            }

            if (direction == "in" && type is not null)
            {
                inboundTypes.Enqueue(type);
            }
        });
        listener.Start();

        await using var factory = new TestApplicationFactory();
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:metric-cardinality-player", "auth-1");

        var attackerTypes = Enumerable.Range(0, 5)
            .Select(index => $"attacker-controlled-{index}")
            .ToArray();
        foreach (var attackerType in attackerTypes)
        {
            await SendRawAsync(
                socket,
                JsonSerializer.Serialize(
                    new { type = attackerType, sentAtUnixMs = 0, payload = new { } },
                    JsonOptions));
            var error = await ReceiveAsync<ErrorPayload>(socket);
            Assert.Equal(ProtocolErrorCodes.UnknownMessageType, error.Payload?.Code);
        }

        Assert.True(inboundTypes.Count(type => type == "unknown") >= attackerTypes.Length);
        Assert.DoesNotContain(inboundTypes, type => attackerTypes.Contains(type));

        await socket.CloseAsync(
            WebSocketCloseStatus.NormalClosure,
            "Test complete",
            CancellationToken.None);
    }

    [Fact]
    public async Task RecordsServerAuthoritativeAnalyticsWithoutBlockingTheRound()
    {
        var clock = new ManualTimeProvider(
            DateTimeOffset.Parse(
                "2026-07-19T03:00:00Z",
                CultureInfo.InvariantCulture));
        var analytics = new FakeGameAnalyticsRecorder();
        await using var factory = new TestApplicationFactory(
            timeProvider: clock,
            gameAnalyticsRecorder: analytics);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:analytics-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "start-analytics",
            SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
            Payload = new StartRoundPayload { GameMode = "story", StageId = 101 },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        clock.Advance(TimeSpan.FromMilliseconds(started.Payload!.TargetDurationMs));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = "stop-analytics",
            SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
            Payload = new StopRoundPayload { RoundId = started.Payload.RoundId },
        });

        var result = await ReceiveAsync<RoundResultPayload>(socket);
        var authentication = Assert.Single(analytics.AuthenticationSuccesses);
        var roundStart = Assert.Single(analytics.RoundStarts);
        var completion = Assert.Single(analytics.RoundCompletions);
        var enrichment = Assert.Single(analytics.RoundEnrichments);
        var progress = Assert.Single(analytics.ProgressSnapshots);

        Assert.Equal("20260719", authentication.DayId);
        Assert.Equal(authentication.UserId, roundStart.UserId);
        Assert.Equal(authentication.UserId, completion.UserId);
        Assert.Equal(authentication.UserId, enrichment.UserId);
        Assert.Equal("story", roundStart.GameMode);
        Assert.Equal(101, roundStart.StageId);
        Assert.False(roundStart.TicketConsumed);
        Assert.Equal(result.Payload?.ScoreMs, completion.ScoreMs);
        Assert.Equal(3, enrichment.Stars);
        Assert.True(enrichment.StageCleared);
        Assert.Equal([101, 102], progress.ReachedStageIds);

        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload>
        {
            Type = MessageTypes.GetBootstrap,
            RequestId = "bootstrap-analytics",
            SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
            Payload = new GetBootstrapPayload { LeaderboardLimit = 10 },
        });
        _ = await ReceiveAsync<BootstrapPayload>(socket);
        var snapshots = analytics.ProgressSnapshots.ToArray();
        Assert.Equal(2, snapshots.Length);
        Assert.All(
            snapshots,
            snapshot => Assert.Equal([101, 102], snapshot.ReachedStageIds));

        await socket.CloseAsync(
            WebSocketCloseStatus.NormalClosure,
            "Test complete",
            CancellationToken.None);
    }

    [Fact]
    public async Task CoreCompletionIsRecordedBeforeLeaderboardEnrichmentFinishes()
    {
        var clock = new ManualTimeProvider(
            DateTimeOffset.Parse(
                "2026-07-19T03:00:00Z",
                CultureInfo.InvariantCulture));
        var analytics = new FakeGameAnalyticsRecorder();
        var leaderboard = new GatedLeaderboardRepository();
        await using var factory = new TestApplicationFactory(
            timeProvider: clock,
            leaderboardRepository: leaderboard,
            gameAnalyticsRecorder: analytics);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:analytics-order-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "start-analytics-order",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        clock.Advance(TimeSpan.FromMilliseconds(started.Payload!.TargetDurationMs));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = "stop-analytics-order",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload.RoundId },
        });

        await leaderboard.EnrichmentStarted.Task.WaitAsync(TimeSpan.FromSeconds(2));
        Assert.Single(analytics.RoundCompletions);
        Assert.Empty(analytics.RoundEnrichments);

        leaderboard.AllowEnrichment.TrySetResult();
        _ = await ReceiveAsync<RoundResultPayload>(socket);
        Assert.Single(analytics.RoundEnrichments);

        await socket.CloseAsync(
            WebSocketCloseStatus.NormalClosure,
            "Test complete",
            CancellationToken.None);
    }

    [Fact]
    public async Task ServerMeasuredRoundTripCompensatesStopArrivalLatency()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000));
        await using var factory = new TestApplicationFactory(
            latencyProbeCount: 1,
            timeProvider: clock);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:latency-player", "auth-1");

        var probe = await ReceiveAsync<LatencyProbePayload>(socket);
        clock.Advance(TimeSpan.FromMilliseconds(100));
        await SendAsync(socket, new ProtocolEnvelope<LatencyProbeAckPayload>
        {
            Type = MessageTypes.LatencyProbeAck,
            RequestId = "probe-ack",
            SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
            Payload = new LatencyProbeAckPayload { ProbeId = probe.Payload!.ProbeId },
        });

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "start-1",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        clock.Advance(TimeSpan.FromMilliseconds(started.Payload!.TargetDurationMs + 50));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = "stop-1",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload!.RoundId },
        });

        var result = await ReceiveAsync<RoundResultPayload>(socket);

        Assert.Equal(started.Payload.TargetDurationMs + 50, result.Payload?.RawElapsedMs);
        Assert.Equal(100, result.Payload?.NetworkRoundTripMs);
        Assert.Equal(50, result.Payload?.LatencyCompensationMs);
        Assert.Equal(started.Payload.TargetDurationMs, result.Payload?.ElapsedMs);
        Assert.Equal(0, result.Payload?.ScoreMs);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task ProbeAboveAcceptedRoundTripLimitDoesNotAffectScore()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000));
        await using var factory = new TestApplicationFactory(
            latencyProbeCount: 1,
            maximumAcceptedProbeRoundTripMs: 50,
            timeProvider: clock);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:slow-probe-player", "auth-1");

        var probe = await ReceiveAsync<LatencyProbePayload>(socket);
        clock.Advance(TimeSpan.FromMilliseconds(100));
        await SendAsync(socket, new ProtocolEnvelope<LatencyProbeAckPayload>
        {
            Type = MessageTypes.LatencyProbeAck,
            SentAtUnixMs = 0,
            Payload = new LatencyProbeAckPayload { ProbeId = probe.Payload!.ProbeId },
        });
        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        clock.Advance(TimeSpan.FromMilliseconds(started.Payload!.TargetDurationMs));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload!.RoundId },
        });

        var result = await ReceiveAsync<RoundResultPayload>(socket);

        Assert.Null(result.Payload?.NetworkRoundTripMs);
        Assert.Equal(0, result.Payload?.LatencyCompensationMs);
        Assert.Equal(started.Payload.TargetDurationMs, result.Payload?.ElapsedMs);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task InvalidTokenClosesAsUnauthorized()
    {
        var analytics = new FakeGameAnalyticsRecorder();
        await using var factory = new TestApplicationFactory(
            gameAnalyticsRecorder: analytics);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);

        await SendAsync(socket, new ProtocolEnvelope<AuthenticatePayload>
        {
            Type = MessageTypes.Authenticate,
            SentAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Payload = new AuthenticatePayload { Token = "invalid-token" },
        });

        var close = await ReceiveCloseAsync(socket);

        Assert.Equal(ProtocolCloseStatus.Unauthorized, (int?)close.CloseStatus);
        Assert.Equal(
            "invalidCredentials",
            Assert.Single(analytics.AuthenticationFailures).Reason);
    }

    [Fact]
    public async Task TemporaryAuthenticationDependencyFailureAsksClientToRetry()
    {
        var analytics = new FakeGameAnalyticsRecorder();
        await using var factory = new TestApplicationFactory(
            clientAuthenticator: new RetryableFailureAuthenticator(),
            gameAnalyticsRecorder: analytics);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);

        await SendAsync(socket, new ProtocolEnvelope<AuthenticatePayload>
        {
            Type = MessageTypes.Authenticate,
            SentAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Payload = new AuthenticatePayload { Token = "temporary-token" },
        });

        var close = await ReceiveCloseAsync(socket);

        Assert.Equal(ProtocolCloseStatus.TryAgainLater, (int?)close.CloseStatus);
        Assert.Equal(
            "dependencyUnavailable",
            Assert.Single(analytics.AuthenticationFailures).Reason);
    }

    [Fact]
    public async Task MissingAuthenticationClosesAfterTimeout()
    {
        await using var factory = new TestApplicationFactory(authenticationTimeoutMs: 100);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);

        var close = await ReceiveCloseAsync(socket);

        Assert.Equal(ProtocolCloseStatus.AuthenticationTimeout, (int?)close.CloseStatus);
    }

    [Fact]
    public async Task InvalidJsonAfterAuthenticationClosesConnection()
    {
        await using var factory = new TestApplicationFactory();
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:player-1", "auth-1");

        await SendRawAsync(socket, "{not-json");
        var close = await ReceiveCloseAsync(socket);

        Assert.Equal(ProtocolCloseStatus.InvalidMessage, (int?)close.CloseStatus);
    }

    [Fact]
    public async Task OversizedMessageClosesConnection()
    {
        await using var factory = new TestApplicationFactory(maximumMessageBytes: 1024);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:player-1", "auth-1");

        await SendRawAsync(socket, new string('x', 1025));
        var close = await ReceiveCloseAsync(socket);

        Assert.Equal(ProtocolCloseStatus.MessageTooBig, (int?)close.CloseStatus);
    }

    [Fact]
    public async Task BinaryMessageClosesConnection()
    {
        await using var factory = new TestApplicationFactory();
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:player-1", "auth-1");

        await socket.SendAsync(
            new byte[] { 1, 2, 3 },
            WebSocketMessageType.Binary,
            true,
            CancellationToken.None);
        var close = await ReceiveCloseAsync(socket);

        Assert.Equal(ProtocolCloseStatus.UnsupportedData, (int?)close.CloseStatus);
    }

    [Fact]
    public async Task AuthenticatedSessionClosesAfterIdleTimeout()
    {
        await using var factory = new TestApplicationFactory(idleTimeoutMs: 100);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:idle-player", "auth-1");

        var close = await ReceiveCloseAsync(socket);

        Assert.Equal(ProtocolCloseStatus.SessionIdleTimeout, (int?)close.CloseStatus);
    }

    [Fact]
    public async Task MessageBurstOverConfiguredLimitClosesConnection()
    {
        await using var factory = new TestApplicationFactory(maximumMessagesPerSecond: 2);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:burst-player", "auth-1");

        for (var index = 0; index < 3; index++)
        {
            await SendAsync(socket, new ProtocolEnvelope<PingPayload>
            {
                Type = MessageTypes.Ping,
                RequestId = $"ping-{index}",
                SentAtUnixMs = index,
                Payload = new PingPayload { ClientTimeUnixMs = index },
            });
        }

        _ = await ReceiveAsync<PongPayload>(socket);
        _ = await ReceiveAsync<PongPayload>(socket);
        var close = await ReceiveCloseAsync(socket);

        Assert.Equal(ProtocolCloseStatus.TooManyMessages, (int?)close.CloseStatus);
    }

    [Fact]
    public async Task UnknownMessageReturnsErrorWithoutClosingConnection()
    {
        await using var factory = new TestApplicationFactory();
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:player-1", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<Dictionary<string, string>>
        {
            Type = "futureMessage",
            RequestId = "future-1",
            SentAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Payload = new Dictionary<string, string>(),
        });

        var error = await ReceiveAsync<ErrorPayload>(socket);

        Assert.Equal(MessageTypes.Error, error.Type);
        Assert.Equal("future-1", error.RequestId);
        Assert.Equal(ProtocolErrorCodes.UnknownMessageType, error.Payload?.Code);
        Assert.Equal(WebSocketState.Open, socket.State);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task RoundStartRejectsMissingAndUnknownGameModesWithoutConsumingTicket()
    {
        await using var factory = new TestApplicationFactory();
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:mode-player", "auth-1");

        foreach (var mode in new string?[] { null, "weekly", "future-mode" })
        {
            await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
            {
                Type = MessageTypes.StartRound,
                RequestId = $"mode-{mode ?? "null"}",
                SentAtUnixMs = 0,
                Payload = new StartRoundPayload { GameMode = mode },
            });
            var error = await ReceiveAsync<ErrorPayload>(socket);
            Assert.Equal(ProtocolErrorCodes.InvalidMessage, error.Payload?.Code);
        }

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "valid-daily",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        Assert.Equal(2, started.Payload?.RemainingTickets);
        Assert.Equal("daily", started.Payload?.GameMode);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task StoryTicketQueryFailureReturnsErrorAndReleasesRoundLease()
    {
        var tickets = new FailFirstTicketStateRepository();
        await using var factory = new TestApplicationFactory(ticketRepository: tickets);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:story-ticket-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "story-ticket-failure",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "story", StageId = 101 },
        });
        var error = await ReceiveAsync<ErrorPayload>(socket);
        Assert.Equal(ProtocolErrorCodes.TicketsUnavailable, error.Payload?.Code);
        Assert.Equal(WebSocketState.Open, socket.State);

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "story-ticket-retry",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "story", StageId = 101 },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        Assert.Equal(101, started.Payload?.StageId);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task BootstrapReturnsInitialScreenDataInOneResponse()
    {
        await using var factory = new TestApplicationFactory();
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:bootstrap-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload>
        {
            Type = MessageTypes.GetBootstrap,
            RequestId = "bootstrap-1",
            SentAtUnixMs = 0,
            Payload = new GetBootstrapPayload { LeaderboardLimit = 10 },
        });

        var bootstrap = await ReceiveAsync<BootstrapPayload>(socket);

        Assert.Equal(MessageTypes.Bootstrap, bootstrap.Type);
        Assert.Equal("bootstrap-1", bootstrap.RequestId);
        Assert.Equal(3, bootstrap.Payload?.PlayerState.RemainingTickets);
        Assert.Empty(bootstrap.Payload!.Leaderboard.Entries);
        Assert.Empty(bootstrap.Payload.AchievementProfile.UnlockedAchievements);
        Assert.Equal(101, bootstrap.Payload.StageProgress.HighestUnlockedStageId);
        Assert.Equal(0, bootstrap.Payload.StageProgress.TotalStars);
        Assert.Empty(bootstrap.Payload.StageProgress.Stages);
        Assert.Equal(3, bootstrap.Payload.PlayerState.RankedAttemptsRemaining);
        Assert.Equal(2, bootstrap.Payload.PlayerState.MaximumAdBonusTickets);
        Assert.False(string.IsNullOrWhiteSpace(bootstrap.Payload.PlayerState.DisplayName));
        AssertDailyChallengeShape(bootstrap.Payload.DailyChallenge);
        AssertDailyChallengeShape(bootstrap.Payload.NextDailyChallenge);
        Assert.Equal(bootstrap.Payload.PlayerState.DayId, bootstrap.Payload.DailyChallenge.DayId);
        Assert.Equal(
            DateOnly.ParseExact(
                bootstrap.Payload.PlayerState.DayId,
                "yyyyMMdd",
                CultureInfo.InvariantCulture)
                .AddDays(1)
                .ToString("yyyyMMdd", CultureInfo.InvariantCulture),
            bootstrap.Payload.NextDailyChallenge.DayId);
        Assert.Equal(100, bootstrap.Payload.DailyRankingPointPolicy.TopEligibleRank);
        Assert.Collection(
            bootstrap.Payload.DailyRankingPointPolicy.Bands,
            band => AssertRankingPointBand(band, 1, 1, 100),
            band => AssertRankingPointBand(band, 2, 2, 80),
            band => AssertRankingPointBand(band, 3, 3, 60),
            band => AssertRankingPointBand(band, 4, 10, 40),
            band => AssertRankingPointBand(band, 11, 50, 20),
            band => AssertRankingPointBand(band, 51, 100, 10));
        Assert.Equal(
            "daily",
            bootstrap.Payload.DailyRankingPointPolicy.Settlement.SourceLeaderboard);
        Assert.Equal(
            "afterDayClose",
            bootstrap.Payload.DailyRankingPointPolicy.Settlement.Timing);
        Assert.Equal(
            "bestVerifiedDailyResult",
            bootstrap.Payload.DailyRankingPointPolicy.Settlement.ScoreSelection);
        Assert.Equal(
            "earlierAchievement",
            bootstrap.Payload.DailyRankingPointPolicy.Settlement.SourceTieBreak);
        Assert.Equal(
            "earlierFirstPointAward",
            bootstrap.Payload.DailyRankingPointPolicy.Settlement.TargetTieBreak);
        Assert.Equal(
            ["weekly", "monthly", "alltime"],
            bootstrap.Payload.DailyRankingPointPolicy.Settlement.TargetLeaderboards);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task IosShareReceiptEnablesTheExistingTicketActionAndRecoversWithoutDoubleGrant()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 10, 24, 1, 0, 0, TimeSpan.Zero));
        var shares = new IosShareRewardVerifier(new Microsoft.AspNetCore.DataProtection.EphemeralDataProtectionProvider(),
            AppleAuthenticationTests.CreateMemoryStore(clock), Options.Create(new IosShareRewardOptions { Enabled = true }),
            Options.Create(new PlayTicketOptions()), new GameCalendar(clock, Options.Create(new GameCalendarOptions())), clock);
        var tickets = new FakePlayTicketRepository();
        var claim = (await shares.CreateOpportunityAsync("apple-user-share", default))!;
        for (var i = 0; i < 3; i++) await tickets.ConsumeAsync("apple-user-share", claim.DayId, default);
        await using var factory = new TestApplicationFactory(timeProvider: clock, shareRewardVerifier: shares, ticketRepository: tickets,
            configurationOverrides: new Dictionary<string, string?> { ["IosShareReward:Enabled"] = "true" });
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:apple-user-share", "ios-share-auth", iosRewardTickets: true);
        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload> { Type = MessageTypes.GetBootstrap, RequestId = "ios-share-bootstrap", Payload = new() });
        var bootstrap = await ReceiveAsync<BootstrapPayload>(socket);
        Assert.True(bootstrap.Payload!.PlayerState.ShareRewardEnabled);
        Assert.False(bootstrap.Payload.PlayerState.AdRewardEnabled);
        for (var i = 0; i < 2; i++)
        {
            await SendAsync(socket, new ProtocolEnvelope<ClaimShareRewardPayload> { Type = MessageTypes.ClaimShareReward, RequestId = "ios-share-" + i, Payload = claim });
            var response = await ReceiveAsync<ShareRewardGrantedPayload>(socket);
            Assert.Equal(MessageTypes.ShareRewardGranted, response.Type);
            Assert.Equal(1, response.Payload!.RemainingTickets);
            Assert.Equal(1, response.Payload.ShareBonusTicketsGrantedToday);
        }
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", default);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task IosRewardSettingsAreSentOnlyToClientsThatSupportThem(bool supported)
    {
        const string rewardId = "ca-app-pub-9406708857321655/4269475464";
        const string interstitialId = "ca-app-pub-9406708857321655/7250862024";
        await using var factory = new TestApplicationFactory(configurationOverrides: new Dictionary<string, string?>
        {
            ["IosAds:RewardedAdUnitId"] = rewardId,
            ["IosAds:InterstitialAdUnitId"] = interstitialId,
            ["IosShareReward:Enabled"] = "true",
        });
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:apple-user-compatibility", "ios-auth", supported);
        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload> { Type = MessageTypes.GetBootstrap, RequestId = "ios-bootstrap", Payload = new() });
        var bootstrap = await ReceiveAsync<BootstrapPayload>(socket);
        await SendAsync(socket, new ProtocolEnvelope<GetPlayerStatePayload> { Type = MessageTypes.GetPlayerState, RequestId = "ios-state", Payload = new() });
        var state = await ReceiveAsync<PlayerStatePayload>(socket);
        foreach (var player in new[] { bootstrap.Payload!.PlayerState, state.Payload! })
        {
            Assert.Equal(supported, player.ShareRewardEnabled);
            Assert.Equal(supported, player.AdRewardEnabled);
            Assert.Equal(supported ? rewardId : null, player.AdRewardAdGroupId);
            Assert.Equal(supported, player.StoryInterstitialAd!.Enabled);
            Assert.Equal(supported, player.StageLeaderboardEnabled);
            Assert.Equal(supported ? interstitialId : null, player.StoryInterstitialAd.AdGroupId);
            Assert.Equal(4, player.StoryInterstitialAd.FirstEligibleTransition);
            Assert.Equal(4, player.StoryInterstitialAd.TransitionInterval);
            Assert.Equal(2, player.StoryInterstitialAd.MaximumImpressionsPerDay);
            Assert.Equal(300, player.StoryInterstitialAd.MinimumIntervalSeconds);
            Assert.Equal(600, player.StoryInterstitialAd.RewardedAdSuppressionSeconds);
            if (!supported) AssertDisabledAppleAds(player);
        }
        // A released client must still be able to start playing when server-side ads are configured.
        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload> { Type = MessageTypes.StartRound, RequestId = "ios-start", Payload = new() { GameMode = "daily" } });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        Assert.Equal(MessageTypes.RoundStarted, started.Type);
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", default);
    }

    [Fact]
    public async Task ApplePlayerWithoutAdsReceivesNullAdIdsInBootstrapAndPlayerState()
    {
        await using var factory = new TestApplicationFactory(
            storyInterstitialAdGroupId: StoryInterstitialAdOptions.TestAdGroupId,
            configurationOverrides: new Dictionary<string, string?>
            {
                ["IosAds:RewardedAdUnitId"] = "",
                ["IosAds:InterstitialAdUnitId"] = "",
            });
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:apple-user-no-ads", "apple-auth");

        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload>
        {
            Type = MessageTypes.GetBootstrap,
            RequestId = "apple-bootstrap",
            Payload = new GetBootstrapPayload { LeaderboardLimit = 10 },
        });
        var bootstrap = await ReceiveAsync<BootstrapPayload>(socket);
        AssertDisabledAppleAds(bootstrap.Payload!.PlayerState);

        await SendAsync(socket, new ProtocolEnvelope<GetPlayerStatePayload>
        {
            Type = MessageTypes.GetPlayerState,
            RequestId = "apple-player-state",
            Payload = new GetPlayerStatePayload(),
        });
        var playerState = await ReceiveAsync<PlayerStatePayload>(socket);
        AssertDisabledAppleAds(playerState.Payload!);
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    private static void AssertDisabledAppleAds(PlayerStatePayload playerState)
    {
        Assert.False(playerState.ShareRewardEnabled);
        Assert.False(playerState.AdRewardEnabled);
        Assert.Null(playerState.AdRewardAdGroupId);
        var interstitial = Assert.IsType<StoryInterstitialAdPolicyPayload>(playerState.StoryInterstitialAd);
        Assert.False(interstitial.Enabled);
        // The client contract accepts null/omitted IDs for a disabled policy, never an empty string.
        Assert.Null(interstitial.AdGroupId);
        Assert.True(interstitial.FirstEligibleTransition > 0);
        Assert.True(interstitial.TransitionInterval > 0);
        Assert.True(interstitial.MaximumImpressionsPerDay > 0);
    }

    [Fact]
    public async Task StoryInterstitialPolicyIsIncludedInBootstrapAndPlayerState()
    {
        await using var factory = new TestApplicationFactory(
            storyInterstitialAdGroupId: StoryInterstitialAdOptions.TestAdGroupId,
            configurationOverrides: new Dictionary<string, string?>
            {
                ["StoryInterstitialAd:FirstEligibleTransition"] = "5",
                ["StoryInterstitialAd:TransitionInterval"] = "6",
                ["StoryInterstitialAd:MaximumImpressionsPerDay"] = "3",
                ["StoryInterstitialAd:MinimumIntervalSeconds"] = "420",
                ["StoryInterstitialAd:RewardedAdSuppressionSeconds"] = "720",
            });
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:interstitial-policy-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload>
        {
            Type = MessageTypes.GetBootstrap,
            RequestId = "interstitial-bootstrap",
            SentAtUnixMs = 0,
            Payload = new GetBootstrapPayload { LeaderboardLimit = 10 },
        });
        var bootstrap = await ReceiveAsync<BootstrapPayload>(socket);
        AssertStoryInterstitialPolicy(bootstrap.Payload?.PlayerState.StoryInterstitialAd);

        await SendAsync(socket, new ProtocolEnvelope<GetPlayerStatePayload>
        {
            Type = MessageTypes.GetPlayerState,
            RequestId = "interstitial-player-state",
            SentAtUnixMs = 0,
            Payload = new GetPlayerStatePayload(),
        });
        var playerState = await ReceiveAsync<PlayerStatePayload>(socket);
        AssertStoryInterstitialPolicy(playerState.Payload?.StoryInterstitialAd);

        await socket.CloseAsync(
            WebSocketCloseStatus.NormalClosure,
            "Test complete",
            CancellationToken.None);
    }

    private static void AssertRankingPointBand(
        DailyRankingPointBandPayload band,
        int rankFrom,
        int? rankTo,
        int points)
    {
        Assert.Equal(rankFrom, band.RankFrom);
        Assert.Equal(rankTo, band.RankTo);
        Assert.Equal(points, band.Points);
    }

    private static void AssertStoryInterstitialPolicy(
        StoryInterstitialAdPolicyPayload? policy)
    {
        Assert.NotNull(policy);
        Assert.True(policy.Enabled);
        Assert.Equal(StoryInterstitialAdOptions.TestAdGroupId, policy.AdGroupId);
        Assert.Equal(5, policy.FirstEligibleTransition);
        Assert.Equal(6, policy.TransitionInterval);
        Assert.Equal(3, policy.MaximumImpressionsPerDay);
        Assert.Equal(420, policy.MinimumIntervalSeconds);
        Assert.Equal(720, policy.RewardedAdSuppressionSeconds);
    }

    [Fact]
    public async Task DailyRoundUsesBootstrapChallengeConfiguration()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 6, 26, 3, 0, 0, TimeSpan.Zero));
        await using var factory = new TestApplicationFactory(timeProvider: clock);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:daily-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload>
        {
            Type = MessageTypes.GetBootstrap,
            RequestId = "bootstrap-daily",
            SentAtUnixMs = 0,
            Payload = new GetBootstrapPayload { LeaderboardLimit = 10 },
        });

        var bootstrap = await ReceiveAsync<BootstrapPayload>(socket);
        var challenge = bootstrap.Payload!.DailyChallenge;
        AssertDailyChallengeShape(challenge);
        AssertDailyChallengeShape(bootstrap.Payload.NextDailyChallenge);
        Assert.Equal("20260627", bootstrap.Payload.NextDailyChallenge.DayId);

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "daily-start",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });

        var started = await ReceiveAsync<RoundStartedPayload>(socket);

        Assert.Equal(MessageTypes.RoundStarted, started.Type);
        Assert.Equal("daily-start", started.RequestId);
        Assert.Equal("daily", started.Payload?.GameMode);
        Assert.Null(started.Payload?.StageId);
        Assert.Equal(challenge.TargetDurationMs, started.Payload?.TargetDurationMs);
        Assert.Equal(challenge.BlindStartMs, started.Payload?.BlindStartMs);
        Assert.Equal(challenge.GimmickType, started.Payload?.GimmickType);
        Assert.Equal(challenge.GimmickStartMs, started.Payload?.GimmickStartMs);
        Assert.Equal(2, started.Payload?.RemainingTickets);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task DailyLeaderboardQuantizesScoreToVisibleMillisecond()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 6, 26, 3, 0, 0, TimeSpan.Zero));
        await using var factory = new TestApplicationFactory(timeProvider: clock);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:daily-quantized-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload>
        {
            Type = MessageTypes.GetBootstrap,
            RequestId = "quantized-bootstrap",
            SentAtUnixMs = 0,
            Payload = new GetBootstrapPayload { LeaderboardLimit = 10 },
        });
        var bootstrap = await ReceiveAsync<BootstrapPayload>(socket);

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "quantized-start",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        Assert.True(started.Payload?.IsRankedAttempt);
        clock.Advance(TimeSpan.FromMilliseconds(started.Payload!.TargetDurationMs + 10.49));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = "quantized-stop",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload.RoundId },
        });
        var result = await ReceiveAsync<RoundResultPayload>(socket);
        Assert.Equal(10.49, result.Payload?.ScoreMs);
        Assert.Equal(TimingTiers.TimeMaster, result.Payload?.Tier);

        await SendAsync(socket, new ProtocolEnvelope<GetLeaderboardPayload>
        {
            Type = MessageTypes.GetLeaderboard,
            RequestId = "quantized-leaderboard",
            SentAtUnixMs = 0,
            Payload = new GetLeaderboardPayload
            {
                Limit = 10,
                LeaderboardId = $"daily:{bootstrap.Payload!.PlayerState.DayId}",
            },
        });
        var leaderboard = await ReceiveAsync<LeaderboardPayload>(socket);
        Assert.Equal(10, Assert.Single(leaderboard.Payload!.Entries).ScoreMs);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task RoundCrossingMidnightUsesStartDayChallengeAndLeaderboard()
    {
        var clock = new ManualTimeProvider(
            new DateTimeOffset(2026, 6, 21, 14, 59, 58, TimeSpan.Zero));
        await using var factory = new TestApplicationFactory(timeProvider: clock);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:midnight-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload>
        {
            Type = MessageTypes.GetBootstrap,
            RequestId = "midnight-bootstrap",
            SentAtUnixMs = 0,
            Payload = new GetBootstrapPayload { LeaderboardLimit = 10 },
        });
        var bootstrap = await ReceiveAsync<BootstrapPayload>(socket);
        var startDayId = bootstrap.Payload!.PlayerState.DayId;
        Assert.Equal("20260621", startDayId);

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "midnight-start",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        clock.Advance(TimeSpan.FromMilliseconds(started.Payload!.TargetDurationMs));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = "midnight-stop",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload.RoundId },
        });
        var result = await ReceiveAsync<RoundResultPayload>(socket);
        Assert.Equal(0, result.Payload?.ScoreMs);
        Assert.Equal(bootstrap.Payload.PlayerState.SeasonId, result.Payload?.SeasonId);

        await SendAsync(socket, new ProtocolEnvelope<GetLeaderboardPayload>
        {
            Type = MessageTypes.GetLeaderboard,
            RequestId = "old-day-board",
            SentAtUnixMs = 0,
            Payload = new GetLeaderboardPayload
            {
                Limit = 10,
                LeaderboardId = $"daily:{startDayId}",
            },
        });
        var oldDay = await ReceiveAsync<LeaderboardPayload>(socket);
        Assert.Single(oldDay.Payload!.Entries);

        await SendAsync(socket, new ProtocolEnvelope<GetLeaderboardPayload>
        {
            Type = MessageTypes.GetLeaderboard,
            RequestId = "new-day-board",
            SentAtUnixMs = 0,
            Payload = new GetLeaderboardPayload
            {
                Limit = 10,
                LeaderboardId = "daily:20260622",
            },
        });
        var newDay = await ReceiveAsync<LeaderboardPayload>(socket);
        Assert.Empty(newDay.Payload!.Entries);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task StoryStarMilestonesGrantRankedTickets()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000));
        await using var factory = new TestApplicationFactory(timeProvider: clock);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:story-reward-player", "auth-1");

        var stage101 = await PlayStoryRoundAsync(socket, clock, 101, 5_000, 3, "stage-101");
        var stage102 = await PlayStoryRoundAsync(socket, clock, 102, 8_000, 3, "stage-102");
        var stage103 = await PlayStoryRoundAsync(socket, clock, 103, 10_000, 3, "stage-103");
        var stage104 = await PlayStoryRoundAsync(socket, clock, 104, 3_000, 3, "stage-104");
        var duplicateStage104 = await PlayStoryRoundAsync(socket, clock, 104, 3_000, 4, "stage-104-duplicate");
        var stage105 = await PlayStoryRoundAsync(socket, clock, 105, 7_000, 4, "stage-105");
        var stage106 = await PlayStoryRoundAsync(socket, clock, 106, 2_000, 4, "stage-106");
        var stage107 = await PlayStoryRoundAsync(socket, clock, 107, 9_000, 4, "stage-107");

        Assert.Equal(0, stage101.ScoreMs);
        Assert.Equal(3, stage101.StageStars);
        Assert.Equal(3, stage101.StageMaxStars);
        Assert.Equal(3, stage101.StageProgress?.TotalStars);
        Assert.Equal(102, stage101.StageProgress?.HighestUnlockedStageId);
        Assert.False(stage101.StarMilestoneTicketGranted);
        Assert.Equal(3, stage101.RemainingTickets);
        Assert.False(stage101.LeaderboardRecorded);

        Assert.Equal(0, stage102.ScoreMs);
        Assert.False(stage102.StarMilestoneTicketGranted);
        Assert.Equal(3, stage102.RemainingTickets);

        Assert.Equal(0, stage103.ScoreMs);
        Assert.False(stage103.StarMilestoneTicketGranted);
        Assert.Equal(3, stage103.RemainingTickets);

        Assert.Equal(0, stage104.ScoreMs);
        Assert.True(stage104.StarMilestoneTicketGranted);
        Assert.Equal(10, stage104.StarMilestoneThreshold);
        Assert.Equal(4, stage104.RemainingTickets);
        Assert.False(stage104.LeaderboardRecorded);

        Assert.Equal(0, duplicateStage104.ScoreMs);
        Assert.False(duplicateStage104.StarMilestoneTicketGranted);
        Assert.Equal(4, duplicateStage104.RemainingTickets);

        Assert.Equal(0, stage105.ScoreMs);
        Assert.False(stage105.StarMilestoneTicketGranted);
        Assert.Equal(4, stage105.RemainingTickets);

        Assert.Equal(0, stage106.ScoreMs);
        Assert.False(stage106.StarMilestoneTicketGranted);
        Assert.Equal(4, stage106.RemainingTickets);

        Assert.Equal(0, stage107.ScoreMs);
        Assert.True(stage107.StarMilestoneTicketGranted);
        Assert.Equal(20, stage107.StarMilestoneThreshold);
        Assert.Equal(5, stage107.RemainingTickets);

        await SendAsync(socket, new ProtocolEnvelope<GetPlayerStatePayload>
        {
            Type = MessageTypes.GetPlayerState,
            RequestId = "state-after-story-rewards",
            SentAtUnixMs = 0,
            Payload = new GetPlayerStatePayload(),
        });
        var playerState = await ReceiveAsync<PlayerStatePayload>(socket);
        Assert.Equal(5, playerState.Payload?.RemainingTickets);
        Assert.Equal(5, playerState.Payload?.RankedAttemptsRemaining);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task StoryStageRequiresPrecedingClearAndBootstrapUsesServerProgress()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000));
        await using var factory = new TestApplicationFactory(timeProvider: clock);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:stage-gate-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "locked-stage",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "story", StageId = 102 },
        });
        var locked = await ReceiveAsync<ErrorPayload>(socket);
        Assert.Equal(ProtocolErrorCodes.StageLocked, locked.Payload?.Code);

        var firstResult = await PlayStoryRoundAsync(
            socket,
            clock,
            101,
            5_000,
            3,
            "first-clear");
        Assert.Equal(3, firstResult.StageStars);
        Assert.Equal(102, firstResult.StageProgress?.HighestUnlockedStageId);

        await SendAsync(socket, new ProtocolEnvelope<GetBootstrapPayload>
        {
            Type = MessageTypes.GetBootstrap,
            RequestId = "progress-bootstrap",
            SentAtUnixMs = 0,
            Payload = new GetBootstrapPayload { LeaderboardLimit = 10 },
        });
        var bootstrap = await ReceiveAsync<BootstrapPayload>(socket);
        var stage = Assert.Single(bootstrap.Payload!.StageProgress.Stages);
        Assert.Equal(101, stage.StageId);
        Assert.Equal(3, stage.MaxStars);
        Assert.Equal(0, stage.BestScoreMs);
        Assert.Equal(3, bootstrap.Payload.StageProgress.TotalStars);
        Assert.Equal(102, bootstrap.Payload.StageProgress.HighestUnlockedStageId);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task UserConnectionAdmissionLimitClosesAdditionalSession()
    {
        await using var factory = new TestApplicationFactory(maximumConnectionsPerUser: 1);
        using var firstSocket = await ConnectAsync(factory);
        using var secondSocket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(firstSocket);
        _ = await ReceiveAsync<HelloPayload>(secondSocket);
        await AuthenticateAsync(firstSocket, "dev:limited-player", "auth-1");

        await SendAsync(secondSocket, new ProtocolEnvelope<AuthenticatePayload>
        {
            Type = MessageTypes.Authenticate,
            RequestId = "auth-2",
            SentAtUnixMs = 0,
            Payload = new AuthenticatePayload { Token = "dev:limited-player" },
        });
        var close = await ReceiveCloseAsync(secondSocket);

        Assert.Equal(ProtocolCloseStatus.TooManyUserSessions, (int?)close.CloseStatus);
        await firstSocket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task TimingRoundUsesServerClockAndReturnsScore()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000));
        await using var factory = new TestApplicationFactory(timeProvider: clock);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:player-1", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "start-1",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });

        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        Assert.Equal(MessageTypes.RoundStarted, started.Type);
        Assert.InRange(started.Payload!.TargetDurationMs, 3_000, 10_000);
        Assert.Equal(1_710_000_000_000, started.Payload?.StartedAtUnixMs);
        Assert.Equal(2, started.Payload?.RemainingTickets);
        Assert.False(string.IsNullOrWhiteSpace(started.Payload?.SeasonId));

        clock.Advance(TimeSpan.FromMilliseconds(started.Payload.TargetDurationMs - 3.25));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = "stop-1",
            SentAtUnixMs = long.MaxValue,
            Payload = new StopRoundPayload { RoundId = started.Payload!.RoundId },
        });

        var result = await ReceiveAsync<RoundResultPayload>(socket);
        Assert.Equal(MessageTypes.RoundResult, result.Type);
        Assert.Equal("stop-1", result.RequestId);
        Assert.Equal(started.Payload.TargetDurationMs - 3.25, result.Payload?.ElapsedMs);
        Assert.Equal(3.25, result.Payload?.ScoreMs);
        Assert.True(result.Payload?.IsPerfect);
        Assert.True(result.Payload?.LeaderboardRecorded);
        Assert.True(result.Payload?.IsPersonalBest);
        Assert.Equal(1, result.Payload?.LeaderboardRank);
        Assert.True(result.Payload?.AchievementsRecorded);
        Assert.Equal(1, result.Payload?.TotalRoundsPlayed);
        Assert.Contains(
            result.Payload!.NewAchievements,
            achievement => achievement.Id == "humanStopwatch");

        await SendAsync(socket, new ProtocolEnvelope<GetLeaderboardPayload>
        {
            Type = MessageTypes.GetLeaderboard,
            RequestId = "leaderboard-1",
            SentAtUnixMs = long.MinValue,
            Payload = new GetLeaderboardPayload { Limit = 10 },
        });

        var leaderboard = await ReceiveAsync<LeaderboardPayload>(socket);
        var entry = Assert.Single(leaderboard.Payload!.Entries);
        Assert.Equal(MessageTypes.Leaderboard, leaderboard.Type);
        Assert.NotEqual("player-1", entry.UserId);
        Assert.StartsWith("player-", entry.UserId, StringComparison.Ordinal);
        Assert.False(string.IsNullOrWhiteSpace(entry.DisplayName));
        Assert.True(entry.IsCurrentUser);
        Assert.Equal(3, entry.ScoreMs);
        Assert.Equal(1, entry.Rank);
        Assert.Equal(TimingTiers.TimeMaster, entry.Tier);

        await SendAsync(socket, new ProtocolEnvelope<GetPlayerStatePayload>
        {
            Type = MessageTypes.GetPlayerState,
            RequestId = "state-1",
            SentAtUnixMs = 0,
            Payload = new GetPlayerStatePayload(),
        });

        var playerState = await ReceiveAsync<PlayerStatePayload>(socket);
        Assert.Equal(2, playerState.Payload?.RemainingTickets);
        Assert.Equal(3, playerState.Payload?.DailyBaseTickets);
        Assert.Equal(2, playerState.Payload?.MaximumAdBonusTickets);
        Assert.Equal(3, playerState.Payload?.PersonalBestScoreMs);
        Assert.Equal(1, playerState.Payload?.LeaderboardRank);
        Assert.Equal(TimingTiers.TimeMaster, playerState.Payload?.Tier);

        await SendAsync(socket, new ProtocolEnvelope<EquipTitlePayload>
        {
            Type = MessageTypes.EquipTitle,
            RequestId = "equip-1",
            SentAtUnixMs = 0,
            Payload = new EquipTitlePayload { AchievementId = "humanStopwatch" },
        });
        var equipped = await ReceiveAsync<TitleEquippedPayload>(socket);
        Assert.Equal("신의 경지", equipped.Payload?.Title);

        await SendAsync(socket, new ProtocolEnvelope<GetAchievementProfilePayload>
        {
            Type = MessageTypes.GetAchievementProfile,
            RequestId = "achievements-1",
            SentAtUnixMs = 0,
            Payload = new GetAchievementProfilePayload(),
        });
        var achievements = await ReceiveAsync<AchievementProfilePayload>(socket);
        Assert.Equal("humanStopwatch", achievements.Payload?.EquippedAchievementId);
        Assert.Equal("신의 경지", achievements.Payload?.EquippedTitle);
        Assert.True(achievements.Payload?.UnlockedAchievements.Count >= 2);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task SamePlayerCannotStartRoundsOnTwoConnections()
    {
        await using var factory = new TestApplicationFactory();
        using var firstSocket = await ConnectAsync(factory);
        using var secondSocket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(firstSocket);
        _ = await ReceiveAsync<HelloPayload>(secondSocket);
        await AuthenticateAsync(firstSocket, "dev:same-player", "auth-1");
        await AuthenticateAsync(secondSocket, "dev:same-player", "auth-2");

        await SendAsync(firstSocket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "first-start",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var firstRound = await ReceiveAsync<RoundStartedPayload>(firstSocket);

        await SendAsync(secondSocket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "blocked-start",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var blocked = await ReceiveAsync<ErrorPayload>(secondSocket);
        Assert.Equal(ProtocolErrorCodes.RoundAlreadyActive, blocked.Payload?.Code);

        await SendAsync(firstSocket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = "first-stop",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = firstRound.Payload!.RoundId },
        });
        _ = await ReceiveAsync<RoundResultPayload>(firstSocket);

        await SendAsync(secondSocket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "second-start",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var secondRound = await ReceiveAsync<RoundStartedPayload>(secondSocket);
        Assert.False(string.IsNullOrWhiteSpace(secondRound.Payload?.RoundId));

        await SendAsync(secondSocket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = "second-stop",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = secondRound.Payload!.RoundId },
        });
        _ = await ReceiveAsync<RoundResultPayload>(secondSocket);

        await firstSocket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
        await secondSocket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task RoundStartFailsClosedWhenDistributedLeaseStoreIsUnavailable()
    {
        await using var factory = new TestApplicationFactory(
            activeRoundLeaseStore: new UnavailableActivePlayerRoundLeaseStore());
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:lease-failure-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "start-1",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });

        var error = await ReceiveAsync<ErrorPayload>(socket);

        Assert.Equal(ProtocolErrorCodes.RoundCoordinationUnavailable, error.Payload?.Code);
        Assert.Equal(WebSocketState.Open, socket.State);
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task ExpiredRoundReleasesPlayerForAnotherRound()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000));
        await using var factory = new TestApplicationFactory(timeProvider: clock);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:expiry-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "start-expiring",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        clock.Advance(TimeSpan.FromMilliseconds(60_001));

        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = "stop-expired",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload!.RoundId },
        });
        var expired = await ReceiveAsync<ErrorPayload>(socket);
        Assert.Equal(ProtocolErrorCodes.RoundExpired, expired.Payload?.Code);

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "restart",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var restarted = await ReceiveAsync<RoundStartedPayload>(socket);
        Assert.False(string.IsNullOrWhiteSpace(restarted.Payload?.RoundId));

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task RedisFailureDoesNotDiscardRoundResult()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000));
        await using var factory = new TestApplicationFactory(
            timeProvider: clock,
            leaderboardRepository: new UnavailableLeaderboardRepository());
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:player-1", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        clock.Advance(TimeSpan.FromMilliseconds(started.Payload!.TargetDurationMs));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload!.RoundId },
        });

        var result = await ReceiveAsync<RoundResultPayload>(socket);

        Assert.Equal(0, result.Payload?.ScoreMs);
        Assert.False(result.Payload?.LeaderboardRecorded);
        Assert.Null(result.Payload?.LeaderboardRank);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task InvalidLeaderboardLimitReturnsProtocolError()
    {
        await using var factory = new TestApplicationFactory();
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:player-1", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<GetLeaderboardPayload>
        {
            Type = MessageTypes.GetLeaderboard,
            RequestId = "bad-limit",
            SentAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Payload = new GetLeaderboardPayload { Limit = 101 },
        });

        var error = await ReceiveAsync<ErrorPayload>(socket);

        Assert.Equal(MessageTypes.Error, error.Type);
        Assert.Equal(ProtocolErrorCodes.InvalidLeaderboardLimit, error.Payload?.Code);
        Assert.Equal(WebSocketState.Open, socket.State);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task ThreeBaseTicketsThenBatchedShareRewardsAllowFiveAdditionalRounds()
    {
        var analytics = new FakeGameAnalyticsRecorder();
        await using var factory = new TestApplicationFactory(
            gameAnalyticsRecorder: analytics);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:ticket-player", "auth-1");

        for (var index = 0; index < 3; index++)
        {
            await PlayImmediateRoundAsync(socket, index);
        }

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "exhausted",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var exhausted = await ReceiveAsync<ErrorPayload>(socket);
        Assert.Equal(ProtocolErrorCodes.NoTicketsRemaining, exhausted.Payload?.Code);

        await SendAsync(socket, new ProtocolEnvelope<ClaimShareRewardPayload>
        {
            Type = MessageTypes.ClaimShareReward,
            RequestId = "share-1",
            SentAtUnixMs = 0,
            Payload = new ClaimShareRewardPayload
            {
                ReceiptToken = "dev-share:receipt-0001",
                RewardAmount = 2,
            },
        });
        var reward = await ReceiveAsync<ShareRewardGrantedPayload>(socket);
        Assert.Equal(2, reward.Payload?.RemainingTickets);
        Assert.Equal(2, reward.Payload?.TicketsGranted);
        Assert.Equal(2, reward.Payload?.ShareBonusTicketsGrantedToday);

        var firstBonusRound = await PlayImmediateRoundAsync(socket, 6);
        Assert.Equal(1, firstBonusRound.Started.RemainingTickets);
        Assert.Equal(1, firstBonusRound.Result.RemainingTickets);
        Assert.True(firstBonusRound.Started.IsRankedAttempt);
        Assert.True(firstBonusRound.Result.LeaderboardRecorded);
        var secondBonusRound = await PlayImmediateRoundAsync(socket, 7);
        Assert.Equal(0, secondBonusRound.Started.RemainingTickets);
        Assert.Equal(0, secondBonusRound.Result.RemainingTickets);
        Assert.True(secondBonusRound.Started.IsRankedAttempt);
        Assert.True(secondBonusRound.Result.LeaderboardRecorded);

        await SendAsync(socket, new ProtocolEnvelope<ClaimShareRewardPayload>
        {
            Type = MessageTypes.ClaimShareReward,
            RequestId = "share-duplicate",
            SentAtUnixMs = 0,
            Payload = new ClaimShareRewardPayload
            {
                ReceiptToken = "dev-share:receipt-0001",
                RewardAmount = 2,
            },
        });
        var duplicate = await ReceiveAsync<ShareRewardGrantedPayload>(socket);
        Assert.Equal(0, duplicate.Payload?.RemainingTickets);
        Assert.Equal(2, duplicate.Payload?.TicketsGranted);
        Assert.Equal(2, duplicate.Payload?.ShareBonusTicketsGrantedToday);

        await SendAsync(socket, new ProtocolEnvelope<ClaimShareRewardPayload>
        {
            Type = MessageTypes.ClaimShareReward,
            RequestId = "share-2",
            SentAtUnixMs = 0,
            Payload = new ClaimShareRewardPayload
            {
                ReceiptToken = "dev-share:receipt-0002",
                RewardAmount = 3,
            },
        });
        var secondReward = await ReceiveAsync<ShareRewardGrantedPayload>(socket);
        Assert.Equal(3, secondReward.Payload?.RemainingTickets);
        Assert.Equal(3, secondReward.Payload?.TicketsGranted);
        Assert.Equal(5, secondReward.Payload?.ShareBonusTicketsGrantedToday);

        for (var index = 8; index < 11; index++)
        {
            var bonusRound = await PlayImmediateRoundAsync(socket, index);
            Assert.True(bonusRound.Started.IsRankedAttempt);
            Assert.True(bonusRound.Result.LeaderboardRecorded);
        }

        await SendAsync(socket, new ProtocolEnvelope<ClaimShareRewardPayload>
        {
            Type = MessageTypes.ClaimShareReward,
            RequestId = "share-daily-limit",
            SentAtUnixMs = 0,
            Payload = new ClaimShareRewardPayload
            {
                ReceiptToken = "dev-share:receipt-0003",
                RewardAmount = 1,
            },
        });
        var dailyLimit = await ReceiveAsync<ErrorPayload>(socket);
        Assert.Equal(ProtocolErrorCodes.ShareBonusLimitReached, dailyLimit.Payload?.Code);
        Assert.Equal(
            ["granted", "idempotent", "granted", "DailyLimitReached"],
            analytics.ShareRewardClaims.Select(claim => claim.Status).ToArray());
        Assert.Equal(
            [2, 0, 3, 0],
            analytics.ShareRewardClaims.Select(claim => claim.TicketsGranted).ToArray());

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task ContactsViralClaimUsesTheProductionVerifierThroughTheWebSocketEndpoint()
    {
        const string moduleId = "5cf78f1c-d0ab-45c3-a9b4-60b1069defdd";
        const string dayId = "20260719";
        const string claimId = "0123456789abcdef0123456789abcdef";
        var clock = new ManualTimeProvider(
            new DateTimeOffset(2026, 7, 19, 6, 0, 0, TimeSpan.Zero));
        var verifier = new ContactsViralShareRewardVerifier(
            Options.Create(new ContactsViralRewardOptions
            {
                Enabled = true,
                ModuleId = moduleId,
                RewardAmount = 1,
                RewardUnit = "랭킹 티켓",
            }));
        await using var factory = new TestApplicationFactory(
            timeProvider: clock,
            shareRewardVerifier: verifier,
            contactsViralRewardEnabled: true);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:contacts-player", "auth-1");

        for (var index = 0; index < 3; index++)
        {
            _ = await PlayImmediateRoundAsync(socket, index);
        }

        await SendAsync(socket, new ProtocolEnvelope<ClaimShareRewardPayload>
        {
            Type = MessageTypes.ClaimShareReward,
            RequestId = "contacts-share-1",
            SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
            Payload = new ClaimShareRewardPayload
            {
                Source = "contactsViral",
                DayId = dayId,
                ClaimId = claimId,
                ReceiptToken = $"contacts-viral:{claimId}",
                RewardAmount = 5,
                RewardUnit = "랭킹 티켓",
            },
        });

        var reward = await ReceiveAsync<ShareRewardGrantedPayload>(socket);
        Assert.Equal(dayId, reward.Payload?.DayId);
        Assert.Equal(5, reward.Payload?.RemainingTickets);
        Assert.Equal(5, reward.Payload?.TicketsGranted);
        Assert.Equal(5, reward.Payload?.ShareBonusTicketsGrantedToday);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task RewardedAdClaimGrantsTwoAdditionalRankedAttemptsThenStops()
    {
        const string dayId = "20260719";
        const string firstClaimId = "0123456789abcdef0123456789abcdef";
        const string secondClaimId = "fedcba9876543210fedcba9876543210";
        const string thirdClaimId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        var clock = new ManualTimeProvider(
            new DateTimeOffset(2026, 7, 19, 6, 0, 0, TimeSpan.Zero));
        var analytics = new FakeGameAnalyticsRecorder();
        await using var factory = new TestApplicationFactory(
            timeProvider: clock,
            adRewardAdGroupId: AdRewardOptions.TestAdGroupId,
            gameAnalyticsRecorder: analytics);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:ad-player", "auth-1");

        await SendAsync(socket, new ProtocolEnvelope<GetPlayerStatePayload>
        {
            Type = MessageTypes.GetPlayerState,
            RequestId = "ad-player-state",
            SentAtUnixMs = 0,
            Payload = new GetPlayerStatePayload(),
        });
        var playerState = await ReceiveAsync<PlayerStatePayload>(socket);
        Assert.True(playerState.Payload?.AdRewardEnabled);
        Assert.Equal(AdRewardOptions.TestAdGroupId, playerState.Payload?.AdRewardAdGroupId);
        Assert.Equal(0, playerState.Payload?.AdBonusTicketsGrantedToday);
        Assert.Equal(2, playerState.Payload?.MaximumAdBonusTickets);

        for (var index = 0; index < 3; index++)
        {
            _ = await PlayImmediateRoundAsync(socket, index);
        }

        await SendAsync(socket, new ProtocolEnvelope<ClaimAdRewardPayload>
        {
            Type = MessageTypes.ClaimAdReward,
            RequestId = "ad-reward-1",
            SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
            Payload = CreateAdRewardClaim(dayId, firstClaimId),
        });
        var reward = await ReceiveAsync<AdRewardGrantedPayload>(socket);
        Assert.Equal(dayId, reward.Payload?.DayId);
        Assert.Equal(1, reward.Payload?.RemainingTickets);
        Assert.Equal(1, reward.Payload?.AdBonusTicketsGrantedToday);

        var bonusRound = await PlayImmediateRoundAsync(socket, 6);
        Assert.Equal(0, bonusRound.Started.RemainingTickets);
        Assert.True(bonusRound.Started.IsRankedAttempt);
        Assert.True(bonusRound.Result.LeaderboardRecorded);

        await SendAsync(socket, new ProtocolEnvelope<ClaimAdRewardPayload>
        {
            Type = MessageTypes.ClaimAdReward,
            RequestId = "ad-reward-duplicate",
            SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
            Payload = CreateAdRewardClaim(dayId, firstClaimId),
        });
        var duplicate = await ReceiveAsync<AdRewardGrantedPayload>(socket);
        Assert.Equal(0, duplicate.Payload?.RemainingTickets);
        Assert.Equal(1, duplicate.Payload?.AdBonusTicketsGrantedToday);

        await SendAsync(socket, new ProtocolEnvelope<ClaimAdRewardPayload>
        {
            Type = MessageTypes.ClaimAdReward,
            RequestId = "ad-reward-repeat",
            SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
            Payload = CreateAdRewardClaim(dayId, secondClaimId),
        });
        var secondReward = await ReceiveAsync<AdRewardGrantedPayload>(socket);
        Assert.Equal(1, secondReward.Payload?.RemainingTickets);
        Assert.Equal(2, secondReward.Payload?.AdBonusTicketsGrantedToday);
        var secondBonusRound = await PlayImmediateRoundAsync(socket, 7);
        Assert.Equal(0, secondBonusRound.Started.RemainingTickets);
        Assert.True(secondBonusRound.Started.IsRankedAttempt);
        Assert.True(secondBonusRound.Result.LeaderboardRecorded);

        await SendAsync(socket, new ProtocolEnvelope<ClaimAdRewardPayload>
        {
            Type = MessageTypes.ClaimAdReward,
            RequestId = "ad-reward-daily-limit",
            SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
            Payload = CreateAdRewardClaim(dayId, thirdClaimId),
        });
        var dailyLimit = await ReceiveAsync<ErrorPayload>(socket);
        Assert.Equal(ProtocolErrorCodes.AdBonusLimitReached, dailyLimit.Payload?.Code);
        Assert.Equal(
            ["granted", "idempotent", "granted", "DailyLimitReached"],
            analytics.AdRewardClaims.Select(claim => claim.Status).ToArray());

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task RewardedAdClaimRejectsTicketsRemainingAndDisabledConfiguration()
    {
        const string dayId = "20260719";
        const string claimId = "0123456789abcdef0123456789abcdef";
        var clock = new ManualTimeProvider(
            new DateTimeOffset(2026, 7, 19, 6, 0, 0, TimeSpan.Zero));

        await using (var enabledFactory = new TestApplicationFactory(
            timeProvider: clock,
            adRewardAdGroupId: AdRewardOptions.TestAdGroupId))
        {
            using var socket = await ConnectAsync(enabledFactory);
            _ = await ReceiveAsync<HelloPayload>(socket);
            await AuthenticateAsync(socket, "dev:ad-tickets-player", "auth-1");

            await SendAsync(socket, new ProtocolEnvelope<ClaimAdRewardPayload>
            {
                Type = MessageTypes.ClaimAdReward,
                RequestId = "ad-tickets-remaining",
                SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
                Payload = CreateAdRewardClaim(dayId, claimId),
            });
            var ticketsRemaining = await ReceiveAsync<ErrorPayload>(socket);
            Assert.Equal(ProtocolErrorCodes.AdRequiresNoTickets, ticketsRemaining.Payload?.Code);

            await socket.CloseAsync(
                WebSocketCloseStatus.NormalClosure,
                "Test complete",
                CancellationToken.None);
        }

        await using (var disabledFactory = new TestApplicationFactory(timeProvider: clock))
        {
            using var socket = await ConnectAsync(disabledFactory);
            _ = await ReceiveAsync<HelloPayload>(socket);
            await AuthenticateAsync(socket, "dev:ad-disabled-player", "auth-1");

            await SendAsync(socket, new ProtocolEnvelope<ClaimAdRewardPayload>
            {
                Type = MessageTypes.ClaimAdReward,
                RequestId = "ad-disabled",
                SentAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds(),
                Payload = CreateAdRewardClaim(dayId, claimId),
            });
            var disabled = await ReceiveAsync<ErrorPayload>(socket);
            Assert.Equal(ProtocolErrorCodes.InvalidAdRewardClaim, disabled.Payload?.Code);

            await socket.CloseAsync(
                WebSocketCloseStatus.NormalClosure,
                "Test complete",
                CancellationToken.None);
        }
    }

    private static async Task<WebSocket> ConnectAsync(TestApplicationFactory factory)
    {
        var client = factory.Server.CreateWebSocketClient();
        return await client.ConnectAsync(new Uri("ws://localhost/ws"), CancellationToken.None);
    }

    private static ClaimAdRewardPayload CreateAdRewardClaim(string dayId, string claimId) =>
        new()
        {
            DayId = dayId,
            ClaimId = claimId,
            ReceiptToken = $"ait-rewarded-ad:{claimId}",
            AdGroupId = AdRewardOptions.TestAdGroupId,
            RewardAmount = 1,
            RewardUnit = "랭킹전 티켓",
        };

    private static async Task AuthenticateAsync(WebSocket socket, string token, string requestId, bool iosRewardTickets = false)
    {
        await SendAsync(socket, new ProtocolEnvelope<object>
        {
            Type = MessageTypes.Authenticate,
            RequestId = requestId,
            SentAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Payload = iosRewardTickets ? new AuthenticatePayload { Token = token, IosRewardTickets = true } : new { token },
        });

        var authenticated = await ReceiveAsync<AuthenticatedPayload>(socket);
        Assert.Equal(MessageTypes.Authenticated, authenticated.Type);
        Assert.Equal(requestId, authenticated.RequestId);
        Assert.False(string.IsNullOrWhiteSpace(authenticated.Payload?.SessionId));
    }

    private static async Task<(RoundStartedPayload Started, RoundResultPayload Result)>
        PlayImmediateRoundAsync(WebSocket socket, int index)
    {
        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = $"start-{index}",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = $"stop-{index}",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload!.RoundId },
        });
        var result = await ReceiveAsync<RoundResultPayload>(socket);
        return (started.Payload, result.Payload!);
    }

    private static async Task<RoundResultPayload> PlayStoryRoundAsync(
        WebSocket socket,
        ManualTimeProvider clock,
        int stageId,
        int elapsedMs,
        int expectedRemainingTicketsAtStart,
        string requestPrefix)
    {
        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = $"{requestPrefix}-start",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload
            {
                GameMode = "story",
                StageId = stageId,
            },
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        Assert.Equal("story", started.Payload?.GameMode);
        Assert.Equal(stageId, started.Payload?.StageId);
        Assert.Equal(expectedRemainingTicketsAtStart, started.Payload?.RemainingTickets);

        clock.Advance(TimeSpan.FromMilliseconds(elapsedMs));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = $"{requestPrefix}-stop",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload!.RoundId },
        });

        var result = await ReceiveAsync<RoundResultPayload>(socket);
        Assert.Equal("story", result.Payload?.GameMode);
        Assert.Equal(stageId, result.Payload?.StageId);
        return result.Payload!;
    }

    private static void AssertDailyChallengeShape(DailyChallengePayload challenge)
    {
        Assert.InRange(challenge.TargetDurationMs, 3_000, 10_000);
        Assert.Equal(0, (challenge.TargetDurationMs - 3_000) % 250);
        Assert.Equal(challenge.TargetDurationMs - 3_000, challenge.GimmickStartMs);
        Assert.Contains(
            challenge.GimmickType,
            new[]
            {
                DailyGimmickTypes.Blind,
                DailyGimmickTypes.Shake,
                DailyGimmickTypes.Glitch,
                DailyGimmickTypes.Pulse,
                DailyGimmickTypes.None,
            });
        Assert.False(string.IsNullOrWhiteSpace(challenge.Title));
        Assert.False(string.IsNullOrWhiteSpace(challenge.Description));

        if (challenge.GimmickType == DailyGimmickTypes.Blind)
        {
            Assert.Equal(challenge.GimmickStartMs, challenge.BlindStartMs);
        }
        else
        {
            Assert.Equal(challenge.TargetDurationMs, challenge.BlindStartMs);
        }
    }

    private static Task SendAsync<T>(WebSocket socket, ProtocolEnvelope<T> envelope)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(envelope, JsonOptions);
        return socket.SendAsync(bytes, WebSocketMessageType.Text, true, CancellationToken.None);
    }

    private static Task SendRawAsync(WebSocket socket, string message)
    {
        var bytes = Encoding.UTF8.GetBytes(message);
        return socket.SendAsync(bytes, WebSocketMessageType.Text, true, CancellationToken.None);
    }

    private static async Task<ProtocolEnvelope<T>> ReceiveAsync<T>(WebSocket socket)
    {
        var buffer = new byte[64 * 1024];
        using var message = new MemoryStream();
        WebSocketReceiveResult result;
        do
        {
            result = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);
            Assert.Equal(WebSocketMessageType.Text, result.MessageType);
            await message.WriteAsync(buffer.AsMemory(0, result.Count));
        }
        while (!result.EndOfMessage);

        var envelope = JsonSerializer.Deserialize<ProtocolEnvelope<T>>(message.ToArray(), JsonOptions);
        return Assert.IsType<ProtocolEnvelope<T>>(envelope);
    }

    private static async Task<WebSocketReceiveResult> ReceiveCloseAsync(WebSocket socket)
    {
        var buffer = new byte[256];
        var result = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);
        Assert.Equal(WebSocketMessageType.Close, result.MessageType);
        return result;
    }

    private sealed class FailFirstTicketStateRepository : IPlayTicketRepository
    {
        private readonly FakePlayTicketRepository _inner = new();
        private int _failuresRemaining = 1;

        public Task<PlayTicketState> GetStateAsync(
            string userId,
            string dayId,
            CancellationToken cancellationToken)
        {
            if (Interlocked.Exchange(ref _failuresRemaining, 0) == 1)
            {
                throw new PlayTicketStoreUnavailableException("Injected failure.");
            }

            return _inner.GetStateAsync(userId, dayId, cancellationToken);
        }

        public Task<PlayTicketConsumption> ConsumeAsync(
            string userId,
            string dayId,
            CancellationToken cancellationToken) =>
            _inner.ConsumeAsync(userId, dayId, cancellationToken);

        public Task<ShareTicketGrant> GrantShareBonusAsync(
            string userId,
            string dayId,
            string receiptId,
            int ticketCount,
            CancellationToken cancellationToken) =>
            _inner.GrantShareBonusAsync(
                userId,
                dayId,
                receiptId,
                ticketCount,
                cancellationToken);

        public Task<AdTicketGrant> GrantAdBonusAsync(
            string userId,
            string dayId,
            string receiptId,
            CancellationToken cancellationToken) =>
            _inner.GrantAdBonusAsync(userId, dayId, receiptId, cancellationToken);

        public Task<StageStarMilestoneTicketGrant> GrantStageStarMilestoneBonusAsync(
            string userId,
            string dayId,
            int totalStars,
            IReadOnlyList<int> thresholds,
            CancellationToken cancellationToken) =>
            _inner.GrantStageStarMilestoneBonusAsync(
                userId,
                dayId,
                totalStars,
                thresholds,
                cancellationToken);
    }

    private sealed class RetryableFailureAuthenticator : IClientAuthenticator
    {
        public ValueTask<ClientAuthenticationResult> AuthenticateAsync(
            string token,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return ValueTask.FromResult(ClientAuthenticationResult.Failure(retryable: true));
        }
    }

    [Fact]
    public async Task SlowLeaderboardDoesNotChangeStopReceiptTimeOrResponseOrder()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.Parse("2026-07-19T03:00:00Z", CultureInfo.InvariantCulture));
        var observedClock = new ObservingTimeProvider(clock);
        var leaderboard = new GatedLeaderboardRepository(blockPage: true);
        await using var factory = new TestApplicationFactory(timeProvider: observedClock,
            leaderboardRepository: leaderboard);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:receive-time-player", "auth");
        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound, RequestId = "start",
            Payload = new StartRoundPayload { GameMode = "daily" },
        });
        var started = (await ReceiveAsync<RoundStartedPayload>(socket)).Payload!;
        await SendAsync(socket, new ProtocolEnvelope<GetLeaderboardPayload>
        {
            Type = MessageTypes.GetLeaderboard, RequestId = "slow-ranking",
            Payload = new GetLeaderboardPayload(),
        });
        await leaderboard.EnrichmentStarted.Task.WaitAsync(TimeSpan.FromSeconds(2));
        try
        {
            clock.Advance(TimeSpan.FromMilliseconds(started.TargetDurationMs));
            var receipt = observedClock.ObserveNextTimestamp();
            await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
            {
                Type = MessageTypes.StopRound, RequestId = "stop",
                Payload = new StopRoundPayload { RoundId = started.RoundId },
            });
            await receipt.WaitAsync(TimeSpan.FromSeconds(2));
            // Simulate five seconds spent waiting on the earlier ranking request.
            clock.Advance(TimeSpan.FromSeconds(5));
        }
        finally { leaderboard.AllowEnrichment.TrySetResult(); }

        Assert.Equal("slow-ranking", (await ReceiveAsync<LeaderboardPayload>(socket)).RequestId);
        var result = await ReceiveAsync<RoundResultPayload>(socket);
        Assert.Equal("stop", result.RequestId);
        Assert.Equal(started.TargetDurationMs, result.Payload!.RawElapsedMs);
        Assert.Equal(0, result.Payload.ScoreMs);
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    private sealed class ObservingTimeProvider(ManualTimeProvider clock) : TimeProvider
    {
        private TaskCompletionSource? _nextRead;
        public override long TimestampFrequency => clock.TimestampFrequency;
        public override DateTimeOffset GetUtcNow() => clock.GetUtcNow();
        public Task ObserveNextTimestamp()
        {
            var signal = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            Interlocked.Exchange(ref _nextRead, signal);
            return signal.Task;
        }
        public override long GetTimestamp()
        {
            var timestamp = clock.GetTimestamp();
            Interlocked.Exchange(ref _nextRead, null)?.TrySetResult();
            return timestamp;
        }
    }

    private sealed class GatedLeaderboardRepository(bool blockPage = false) : ILeaderboardRepository
    {
        private readonly FakeLeaderboardRepository _inner = new();

        public TaskCompletionSource EnrichmentStarted { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);

        public TaskCompletionSource AllowEnrichment { get; } =
            new(TaskCreationOptions.RunContinuationsAsynchronously);

        public async Task<LeaderboardSubmission> SubmitScoreAsync(
            string seasonId,
            string userId,
            double scoreMs,
            CancellationToken cancellationToken)
        {
            if (!blockPage)
            {
                EnrichmentStarted.TrySetResult();
                await AllowEnrichment.Task.WaitAsync(cancellationToken);
            }
            return await _inner.SubmitScoreAsync(
                seasonId,
                userId,
                scoreMs,
                cancellationToken);
        }

        public async Task<IReadOnlyList<LeaderboardEntry>> GetPageAsync(
            string seasonId, int offset, int limit, CancellationToken cancellationToken)
        {
            if (blockPage)
            {
                EnrichmentStarted.TrySetResult();
                await AllowEnrichment.Task.WaitAsync(cancellationToken);
            }
            return await _inner.GetPageAsync(seasonId, offset, limit, cancellationToken);
        }

        public Task<IReadOnlyList<LeaderboardEntry>> GetTopAsync(
            string seasonId,
            int limit,
            CancellationToken cancellationToken) =>
            _inner.GetTopAsync(seasonId, limit, cancellationToken);

        public async Task<LeaderboardStanding?> GetPlayerStandingAsync(
            string seasonId,
            string userId,
            CancellationToken cancellationToken)
        {
            return await _inner.GetPlayerStandingAsync(
                seasonId,
                userId,
                cancellationToken);
        }

        public Task IncrementPointsAsync(
            string seasonId,
            string userId,
            double points,
            CancellationToken cancellationToken) =>
            _inner.IncrementPointsAsync(
                seasonId,
                userId,
                points,
                cancellationToken);

        public Task<bool> IncrementPointsOnceAsync(
            string seasonId,
            string userId,
            double points,
            string operationId,
            CancellationToken cancellationToken) =>
            _inner.IncrementPointsOnceAsync(
                seasonId,
                userId,
                points,
                operationId,
                cancellationToken);

        public Task<bool> TryAcquireSettlementLockAsync(
            string dayId,
            CancellationToken cancellationToken) =>
            _inner.TryAcquireSettlementLockAsync(dayId, cancellationToken);

        public Task ReleaseSettlementLockAsync(
            string dayId,
            CancellationToken cancellationToken) =>
            _inner.ReleaseSettlementLockAsync(dayId, cancellationToken);
    }
}
