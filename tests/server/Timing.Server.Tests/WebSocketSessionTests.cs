using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using Timing.Contracts;
using Timing.Server.WebSockets;

namespace Timing.Server.Tests;

public sealed class WebSocketSessionTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
    };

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
            Payload = new StartRoundPayload(),
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        clock.Advance(TimeSpan.FromMilliseconds(10_050));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = "stop-1",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload!.RoundId },
        });

        var result = await ReceiveAsync<RoundResultPayload>(socket);

        Assert.Equal(10_050, result.Payload?.RawElapsedMs);
        Assert.Equal(100, result.Payload?.NetworkRoundTripMs);
        Assert.Equal(50, result.Payload?.LatencyCompensationMs);
        Assert.Equal(10_000, result.Payload?.ElapsedMs);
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
            Payload = new StartRoundPayload(),
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        clock.Advance(TimeSpan.FromSeconds(10));
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload!.RoundId },
        });

        var result = await ReceiveAsync<RoundResultPayload>(socket);

        Assert.Null(result.Payload?.NetworkRoundTripMs);
        Assert.Equal(0, result.Payload?.LatencyCompensationMs);
        Assert.Equal(10_000, result.Payload?.ElapsedMs);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task InvalidTokenClosesAsUnauthorized()
    {
        await using var factory = new TestApplicationFactory();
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
        Assert.Equal(5, bootstrap.Payload?.PlayerState.RemainingTickets);
        Assert.Empty(bootstrap.Payload!.Leaderboard.Entries);
        Assert.Empty(bootstrap.Payload.AchievementProfile.UnlockedAchievements);
        AssertDailyChallengeShape(bootstrap.Payload.DailyChallenge);
        Assert.Equal(bootstrap.Payload.PlayerState.DayId, bootstrap.Payload.DailyChallenge.DayId);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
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
        Assert.Equal(4, started.Payload?.RemainingTickets);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    [Fact]
    public async Task StoryStarMilestonesGrantRankingTickets()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.FromUnixTimeMilliseconds(1_710_000_000_000));
        await using var factory = new TestApplicationFactory(timeProvider: clock);
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:story-reward-player", "auth-1");

        var stage101 = await PlayStoryRoundAsync(socket, clock, 101, 5_000, 5, "stage-101");
        var stage102 = await PlayStoryRoundAsync(socket, clock, 102, 8_000, 5, "stage-102");
        var stage103 = await PlayStoryRoundAsync(socket, clock, 103, 10_000, 5, "stage-103");
        var stage104 = await PlayStoryRoundAsync(socket, clock, 104, 3_000, 5, "stage-104");
        var duplicateStage104 = await PlayStoryRoundAsync(socket, clock, 104, 3_000, 6, "stage-104-duplicate");
        var stage105 = await PlayStoryRoundAsync(socket, clock, 105, 7_000, 6, "stage-105");
        var stage106 = await PlayStoryRoundAsync(socket, clock, 106, 2_000, 6, "stage-106");
        var stage107 = await PlayStoryRoundAsync(socket, clock, 107, 9_000, 6, "stage-107");

        Assert.Equal(0, stage101.ScoreMs);
        Assert.False(stage101.StarMilestoneTicketGranted);
        Assert.Equal(5, stage101.RemainingTickets);
        Assert.False(stage101.LeaderboardRecorded);

        Assert.Equal(0, stage102.ScoreMs);
        Assert.False(stage102.StarMilestoneTicketGranted);
        Assert.Equal(5, stage102.RemainingTickets);

        Assert.Equal(0, stage103.ScoreMs);
        Assert.False(stage103.StarMilestoneTicketGranted);
        Assert.Equal(5, stage103.RemainingTickets);

        Assert.Equal(0, stage104.ScoreMs);
        Assert.True(stage104.StarMilestoneTicketGranted);
        Assert.Equal(10, stage104.StarMilestoneThreshold);
        Assert.Equal(6, stage104.RemainingTickets);
        Assert.False(stage104.LeaderboardRecorded);

        Assert.Equal(0, duplicateStage104.ScoreMs);
        Assert.False(duplicateStage104.StarMilestoneTicketGranted);
        Assert.Equal(6, duplicateStage104.RemainingTickets);

        Assert.Equal(0, stage105.ScoreMs);
        Assert.False(stage105.StarMilestoneTicketGranted);
        Assert.Equal(6, stage105.RemainingTickets);

        Assert.Equal(0, stage106.ScoreMs);
        Assert.False(stage106.StarMilestoneTicketGranted);
        Assert.Equal(6, stage106.RemainingTickets);

        Assert.Equal(0, stage107.ScoreMs);
        Assert.True(stage107.StarMilestoneTicketGranted);
        Assert.Equal(20, stage107.StarMilestoneThreshold);
        Assert.Equal(7, stage107.RemainingTickets);

        await SendAsync(socket, new ProtocolEnvelope<GetPlayerStatePayload>
        {
            Type = MessageTypes.GetPlayerState,
            RequestId = "state-after-story-rewards",
            SentAtUnixMs = 0,
            Payload = new GetPlayerStatePayload(),
        });
        var playerState = await ReceiveAsync<PlayerStatePayload>(socket);
        Assert.Equal(7, playerState.Payload?.RemainingTickets);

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
            Payload = new StartRoundPayload(),
        });

        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        Assert.Equal(MessageTypes.RoundStarted, started.Type);
        Assert.Equal(10_000, started.Payload?.TargetDurationMs);
        Assert.Equal(1_710_000_000_000, started.Payload?.StartedAtUnixMs);
        Assert.Equal(4, started.Payload?.RemainingTickets);
        Assert.False(string.IsNullOrWhiteSpace(started.Payload?.SeasonId));

        clock.Advance(TimeSpan.FromMilliseconds(9_996.75));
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
        Assert.Equal(9_996.75, result.Payload?.ElapsedMs);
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
        Assert.Equal("player-1", entry.UserId);
        Assert.Equal(3.25, entry.ScoreMs);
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
        Assert.Equal(4, playerState.Payload?.RemainingTickets);
        Assert.Equal(5, playerState.Payload?.DailyBaseTickets);
        Assert.Equal(3.25, playerState.Payload?.PersonalBestScoreMs);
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
            Payload = new StartRoundPayload(),
        });
        var firstRound = await ReceiveAsync<RoundStartedPayload>(firstSocket);

        await SendAsync(secondSocket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "blocked-start",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload(),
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
            Payload = new StartRoundPayload(),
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
            Payload = new StartRoundPayload(),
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
            Payload = new StartRoundPayload(),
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
            Payload = new StartRoundPayload(),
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
            Payload = new StartRoundPayload(),
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        clock.Advance(TimeSpan.FromSeconds(10));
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
    public async Task FiveTicketsThenShareRewardAllowsOneAdditionalRound()
    {
        await using var factory = new TestApplicationFactory();
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:ticket-player", "auth-1");

        for (var index = 0; index < 5; index++)
        {
            await PlayImmediateRoundAsync(socket, index);
        }

        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = "exhausted",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload(),
        });
        var exhausted = await ReceiveAsync<ErrorPayload>(socket);
        Assert.Equal(ProtocolErrorCodes.NoTicketsRemaining, exhausted.Payload?.Code);

        await SendAsync(socket, new ProtocolEnvelope<ClaimShareRewardPayload>
        {
            Type = MessageTypes.ClaimShareReward,
            RequestId = "share-1",
            SentAtUnixMs = 0,
            Payload = new ClaimShareRewardPayload { ReceiptToken = "dev-share:receipt-0001" },
        });
        var reward = await ReceiveAsync<ShareRewardGrantedPayload>(socket);
        Assert.Equal(1, reward.Payload?.RemainingTickets);
        Assert.Equal(1, reward.Payload?.ShareBonusTicketsGrantedToday);

        var bonusRound = await PlayImmediateRoundAsync(socket, 6);
        Assert.Equal(0, bonusRound.RemainingTickets);

        await SendAsync(socket, new ProtocolEnvelope<ClaimShareRewardPayload>
        {
            Type = MessageTypes.ClaimShareReward,
            RequestId = "share-duplicate",
            SentAtUnixMs = 0,
            Payload = new ClaimShareRewardPayload { ReceiptToken = "dev-share:receipt-0001" },
        });
        var duplicate = await ReceiveAsync<ErrorPayload>(socket);
        Assert.Equal(ProtocolErrorCodes.ShareAlreadyClaimed, duplicate.Payload?.Code);

        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Test complete", CancellationToken.None);
    }

    private static async Task<WebSocket> ConnectAsync(TestApplicationFactory factory)
    {
        var client = factory.Server.CreateWebSocketClient();
        return await client.ConnectAsync(new Uri("ws://localhost/ws"), CancellationToken.None);
    }

    private static async Task AuthenticateAsync(WebSocket socket, string token, string requestId)
    {
        await SendAsync(socket, new ProtocolEnvelope<AuthenticatePayload>
        {
            Type = MessageTypes.Authenticate,
            RequestId = requestId,
            SentAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Payload = new AuthenticatePayload { Token = token },
        });

        var authenticated = await ReceiveAsync<AuthenticatedPayload>(socket);
        Assert.Equal(MessageTypes.Authenticated, authenticated.Type);
        Assert.Equal(requestId, authenticated.RequestId);
        Assert.False(string.IsNullOrWhiteSpace(authenticated.Payload?.SessionId));
    }

    private static async Task<RoundStartedPayload> PlayImmediateRoundAsync(WebSocket socket, int index)
    {
        await SendAsync(socket, new ProtocolEnvelope<StartRoundPayload>
        {
            Type = MessageTypes.StartRound,
            RequestId = $"start-{index}",
            SentAtUnixMs = 0,
            Payload = new StartRoundPayload(),
        });
        var started = await ReceiveAsync<RoundStartedPayload>(socket);
        await SendAsync(socket, new ProtocolEnvelope<StopRoundPayload>
        {
            Type = MessageTypes.StopRound,
            RequestId = $"stop-{index}",
            SentAtUnixMs = 0,
            Payload = new StopRoundPayload { RoundId = started.Payload!.RoundId },
        });
        _ = await ReceiveAsync<RoundResultPayload>(socket);
        return started.Payload;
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
}
