using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text.Json;
using Microsoft.Extensions.Options;
using Timing.Contracts;
using Timing.Server.Achievements;
using Timing.Server.Ads;
using Timing.Server.Authentication;
using Timing.Server.Game;
using Timing.Server.Leaderboard;
using Timing.Server.Observability;
using Timing.Server.Progression;
using Timing.Server.Tickets;

namespace Timing.Server.WebSockets;

public sealed class WebSocketSessionEndpoint(
    IClientAuthenticator authenticator,
    TimeProvider timeProvider,
    JsonSerializerOptions jsonOptions,
    IOptions<WebSocketSessionOptions> sessionOptions,
    IOptions<TimingGameOptions> timingGameOptions,
    ILeaderboardRepository leaderboardRepository,
    IOptions<LeaderboardOptions> leaderboardOptions,
    LeaderboardPayloadFactory leaderboardPayloadFactory,
    LiveLeaderboardService liveLeaderboard,
    StageLeaderboardService stageLeaderboard,
    IPlayTicketRepository ticketRepository,
    IShareRewardVerifier shareRewardVerifier,
    IAdRewardVerifier adRewardVerifier,
    IOptions<PlayTicketOptions> ticketOptions,
    IOptions<ContactsViralRewardOptions> contactsViralRewardOptions,
    IOptions<AdRewardOptions> adRewardOptions,
    IOptions<StoryInterstitialAdOptions> storyInterstitialAdOptions,
    GameCalendar gameCalendar,
    TimingTierEvaluator tierEvaluator,
    IActivePlayerRoundLeaseStore activeRoundLeaseStore,
    WebSocketAdmissionController admissionController,
    GlobalMessageRateLimiter globalMessageRateLimiter,
    IAchievementRepository achievementRepository,
    AchievementCatalog achievementCatalog,
    AchievementProtocolMapper achievementProtocolMapper,
    StageCatalog stageCatalog,
    IStageProgressRepository stageProgressRepository,
    StageProgressProtocolMapper stageProgressProtocolMapper,
    RoundCompletionRecorder roundCompletionRecorder,
    TimingServerMetrics metrics,
    IGameAnalyticsRecorder gameAnalytics,
    OperationalLogThrottler logThrottler,
    ILogger<WebSocketSessionEndpoint> logger,
    IOptions<IosAdsOptions> iosAds,
    IosShareRewardVerifier iosShare)
{
    private readonly ConcurrentDictionary<WebSocket, WebSocketOutboundQueue> _outboundQueues =
        new(ReferenceEqualityComparer.Instance);

    public async Task HandleAsync(HttpContext context)
    {
        if (!context.WebSockets.IsWebSocketRequest)
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            await context.Response.WriteAsJsonAsync(new ErrorPayload
            {
                Code = ProtocolErrorCodes.InvalidMessage,
                Message = "A WebSocket upgrade request is required.",
            });
            return;
        }

        var remoteAddress = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        if (!admissionController.TryAcquireConnection(remoteAddress, out var admissionLease) ||
            admissionLease is null)
        {
            metrics.Failure("admission", "connectionCapacity");
            context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
            await context.Response.WriteAsJsonAsync(new ErrorPayload
            {
                Code = ProtocolErrorCodes.InvalidMessage,
                Message = "The WebSocket server is at connection capacity.",
            });
            return;
        }

        using var connectionAdmission = admissionLease;

        using var socket = await context.WebSockets.AcceptWebSocketAsync();
        await using var outboundQueue = new WebSocketOutboundQueue(
            socket,
            sessionOptions.Value.OutboundQueueCapacity,
            sessionOptions.Value.SendTimeoutMs,
            context.RequestAborted);
        if (!_outboundQueues.TryAdd(socket, outboundQueue))
        {
            socket.Abort();
            return;
        }

        var sessionId = Guid.NewGuid().ToString("N");
        string? authenticatedUserId = null;
        metrics.ConnectionOpened();

        try
        {
            await SendHelloAsync(socket, context.RequestAborted);
            var identity = await AuthenticateAsync(
                socket,
                sessionId,
                connectionAdmission,
                context.RequestAborted);
            if (identity is null)
            {
                return;
            }
            authenticatedUserId = identity.Value.UserId;

            using var sessionScope = logger.BeginScope(new Dictionary<string, object>
            {
                ["sessionId"] = sessionId,
                ["userId"] = authenticatedUserId,
            });
            logger.LogDebug(
                "WebSocket session {SessionId} authenticated for user {UserId}",
                sessionId,
                authenticatedUserId);
            var gameSession = new TimingGameSession(timeProvider, timingGameOptions.Value);

            using var monitorCancellation = CancellationTokenSource.CreateLinkedTokenSource(context.RequestAborted);
            var monitor = authenticatedUserId.StartsWith("apple-user-", StringComparison.Ordinal)
                ? MonitorAppleSessionAsync(socket, identity.Value.Token, monitorCancellation.Token)
                : Task.CompletedTask;
            try
            {
                await ProcessMessagesAsync(socket, authenticatedUserId, sessionId, gameSession, identity.Value.IosRewardTickets, context.RequestAborted);
            }
            finally
            {
                await monitorCancellation.CancelAsync();
                await monitor;
            }
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
            logger.LogDebug("WebSocket request was canceled");
        }
        catch (WebSocketSessionCloseException exception)
        {
            await CloseIfNeededAsync(socket, exception.Status, exception.Message);
        }
        catch (WebSocketException exception)
        {
            logger.LogInformation(exception, "WebSocket connection ended unexpectedly");
        }
        finally
        {
            if (authenticatedUserId is not null)
            {
                await ReleaseActiveRoundLeaseBestEffortAsync(
                    authenticatedUserId,
                    sessionId,
                    CancellationToken.None);
            }

            await CloseIfNeededAsync(socket, WebSocketCloseStatus.NormalClosure, "Session ended");
            _outboundQueues.TryRemove(socket, out _);
            metrics.ConnectionClosed();
        }
    }

    private Task SendHelloAsync(WebSocket socket, CancellationToken cancellationToken)
    {
        var now = GetUnixTimeMilliseconds();
        return SendAsync(socket, new ProtocolEnvelope<HelloPayload>
        {
            Type = MessageTypes.Hello,
            SentAtUnixMs = now,
            Payload = new HelloPayload
            {
                ProtocolVersion = ProtocolConstants.Version,
                ServerTimeUnixMs = now,
            },
        }, cancellationToken);
    }

    private async Task<(string UserId, string Token, bool IosRewardTickets)?> AuthenticateAsync(
        WebSocket socket,
        string sessionId,
        WebSocketAdmissionController.ConnectionLease connectionAdmission,
        CancellationToken requestCancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(requestCancellationToken);
        timeout.CancelAfter(sessionOptions.Value.AuthenticationTimeoutMs);

        PooledInboundMessage? incomingMessage;
        try
        {
            incomingMessage = await WebSocketFrameReceiver.ReceiveAsync(
                socket,
                sessionOptions.Value.MaximumMessageBytes,
                timeProvider,
                timeout.Token);
        }
        catch (OperationCanceledException) when (!requestCancellationToken.IsCancellationRequested)
        {
            metrics.Failure("authentication", "timeout");
            gameAnalytics.AuthenticationFailed(
                gameCalendar.GetCurrent().DayId,
                "timeout");
            await CloseIfNeededAsync(
                socket,
                (WebSocketCloseStatus)ProtocolCloseStatus.AuthenticationTimeout,
                "Authentication timed out");
            return null;
        }

        if (incomingMessage is null)
        {
            return null;
        }

        using var authenticationMessage = incomingMessage;
        var json = authenticationMessage.Content;

        if (!ProtocolEnvelopeDecoder.TryDecode(json, out var metadata) ||
            metadata.Type != MessageTypes.Authenticate)
        {
            await CloseIfNeededAsync(
                socket,
                (WebSocketCloseStatus)ProtocolCloseStatus.Unauthorized,
                "Authentication is required");
            return null;
        }

        ProtocolEnvelope<AuthenticatePayload>? request;
        try
        {
            request = JsonSerializer.Deserialize<ProtocolEnvelope<AuthenticatePayload>>(json.Span, jsonOptions);
        }
        catch (JsonException)
        {
            request = null;
        }

        if (request?.Payload is null)
        {
            await CloseIfNeededAsync(
                socket,
                (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                "Invalid authentication message");
            return null;
        }

        ClientAuthenticationResult result;
        try
        {
            using var authenticationSlot =
                await admissionController.AcquireAuthenticationSlotAsync(timeout.Token);
            result = await authenticator.AuthenticateAsync(request.Payload.Token, timeout.Token);
        }
        catch (OperationCanceledException) when (!requestCancellationToken.IsCancellationRequested)
        {
            gameAnalytics.AuthenticationFailed(
                gameCalendar.GetCurrent().DayId,
                "timeout");
            await CloseIfNeededAsync(
                socket,
                (WebSocketCloseStatus)ProtocolCloseStatus.AuthenticationTimeout,
                "Authentication timed out");
            return null;
        }

        if (!result.Succeeded || result.UserId is null)
        {
            var closeStatus = result.Retryable
                ? ProtocolCloseStatus.TryAgainLater
                : ProtocolCloseStatus.Unauthorized;
            var closeReason = result.Retryable
                ? "Authentication service is temporarily unavailable"
                : "Authentication failed";
            metrics.Failure(
                "authentication",
                result.Retryable ? "dependencyUnavailable" : "invalidCredentials");
            gameAnalytics.AuthenticationFailed(
                gameCalendar.GetCurrent().DayId,
                result.Retryable ? "dependencyUnavailable" : "invalidCredentials");
            await CloseIfNeededAsync(
                socket,
                (WebSocketCloseStatus)closeStatus,
                closeReason);
            return null;
        }

        if (!connectionAdmission.TryBindUser(result.UserId))
        {
            metrics.Failure("admission", "userConnectionLimit");
            gameAnalytics.AuthenticationFailed(
                gameCalendar.GetCurrent().DayId,
                "userConnectionLimit");
            await CloseIfNeededAsync(
                socket,
                (WebSocketCloseStatus)ProtocolCloseStatus.TooManyUserSessions,
                "The user has too many active WebSocket sessions");
            return null;
        }

        gameAnalytics.AuthenticationSucceeded(
            gameCalendar.GetCurrent().DayId,
            result.UserId);
        await SendAsync(socket, new ProtocolEnvelope<AuthenticatedPayload>
        {
            Type = MessageTypes.Authenticated,
            RequestId = metadata.RequestId,
            SentAtUnixMs = GetUnixTimeMilliseconds(),
            Payload = new AuthenticatedPayload
            {
                UserId = result.UserId,
                SessionId = sessionId,
            },
        }, requestCancellationToken);

        return (result.UserId, request.Payload.Token, request.Payload.IosRewardTickets);
    }

    private async Task MonitorAppleSessionAsync(WebSocket socket, string token, CancellationToken ct)
    {
        // Keep revocation checks outside packet handling so Redis latency cannot
        // affect server-side start/stop timestamps. Logout also closes live sessions.
        try
        {
            while (!ct.IsCancellationRequested)
            {
                if (!(await authenticator.AuthenticateAsync(token, ct)).Succeeded)
                {
                    socket.Abort();
                    return;
                }
                await Task.Delay(TimeSpan.FromSeconds(10), ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        catch (Exception)
        {
            socket.Abort();
            logger.LogWarning("Apple session validation failed; connection closed.");
        }
    }

    private async Task ProcessMessagesAsync(
        WebSocket socket,
        string userId,
        string sessionId,
        TimingGameSession gameSession,
        bool iosRewardTickets,
        CancellationToken cancellationToken)
    {
        var rateLimiter = new SessionMessageRateLimiter(
            timeProvider,
            sessionOptions.Value.MaximumMessagesPerSecond);
        var latencyTracker = new SessionLatencyTracker(
            timeProvider,
            sessionOptions.Value.LatencyProbeCount,
            sessionOptions.Value.MaximumAcceptedProbeRoundTripMs);
        await using var inboundQueue = new WebSocketInboundQueue(
            token => ReceiveAuthenticatedTextMessageAsync(socket, token),
            _ => ValidateInboundRate(rateLimiter),
            () => metrics.Failure("admission", "inboundQueueFull"),
            sessionOptions.Value.InboundQueueCapacity,
            cancellationToken);
        await SendNextLatencyProbeAsync(socket, latencyTracker, cancellationToken);

        while (!cancellationToken.IsCancellationRequested)
        {
            using var incomingMessage = await inboundQueue.ReadAsync(cancellationToken);
            if (incomingMessage is null)
            {
                return;
            }

            var json = incomingMessage.Content;

            if (!ProtocolEnvelopeDecoder.TryDecode(json, out var metadata))
            {
                await CloseIfNeededAsync(
                    socket,
                    (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                    "Invalid JSON message");
                return;
            }
            if (!ProtocolMessageDispatcher.TryResolve(metadata.Type, out var messageKind))
            {
                metrics.Message("in", "unknown");
                await SendErrorAsync(
                    socket,
                    metadata.RequestId,
                    ProtocolErrorCodes.UnknownMessageType,
                    $"Unknown message type: {metadata.Type}",
                    cancellationToken);
                continue;
            }
            metrics.Message("in", metadata.Type);
            metrics.InboundQueueWait(metadata.Type,
                timeProvider.GetElapsedTime(incomingMessage.ReceivedAtTimestamp).TotalMilliseconds);
            using var requestMeasurement = metrics.MeasureRequest(metadata.Type);

            if (gameSession.ExpireIfOverdue(incomingMessage.ReceivedAtTimestamp))
            {
                await ReleaseActiveRoundLeaseBestEffortAsync(userId, sessionId, cancellationToken);
                logger.LogInformation(
                    "Expired the active round for user {UserId} in session {SessionId}",
                    userId,
                    sessionId);
            }

            if (messageKind == ProtocolMessageKind.LatencyProbeAck)
            {
                ProtocolEnvelope<LatencyProbeAckPayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<LatencyProbeAckPayload>>(json.Span, jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null ||
                    string.IsNullOrWhiteSpace(request.Payload.ProbeId) ||
                    request.Payload.ProbeId.Length > 64 ||
                    !latencyTracker.TryRecordAcknowledgement(
                        request.Payload.ProbeId,
                        out var roundTripMs,
                        incomingMessage.ReceivedAtTimestamp))
                {
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.InvalidMessage,
                        "The latency probe acknowledgement is invalid.",
                        cancellationToken);
                    continue;
                }

                logger.LogDebug(
                    "Recorded latency probe RTT {RoundTripMs}ms for session {SessionId}",
                    roundTripMs,
                    sessionId);
                await SendNextLatencyProbeAsync(socket, latencyTracker, cancellationToken);
                continue;
            }

            if (messageKind == ProtocolMessageKind.Ping)
            {
                ProtocolEnvelope<PingPayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<PingPayload>>(json.Span, jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null)
                {
                    await CloseIfNeededAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                        "Invalid ping message");
                    return;
                }

                var receivedAt = incomingMessage.ReceivedAtUnixMs;
                var sentAt = GetUnixTimeMilliseconds();
                await SendAsync(socket, new ProtocolEnvelope<PongPayload>
                {
                    Type = MessageTypes.Pong,
                    RequestId = metadata.RequestId,
                    SentAtUnixMs = sentAt,
                    Payload = new PongPayload
                    {
                        ClientTimeUnixMs = request.Payload.ClientTimeUnixMs,
                        ServerReceivedAtUnixMs = receivedAt,
                        ServerSentAtUnixMs = sentAt,
                    },
                }, cancellationToken);
                continue;
            }

            if (messageKind == ProtocolMessageKind.StartRound)
            {
                ProtocolEnvelope<StartRoundPayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<StartRoundPayload>>(json.Span, jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null)
                {
                    await CloseIfNeededAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                        "Invalid start round message");
                    return;
                }

                if (gameSession.HasActiveRound)
                {
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.RoundAlreadyActive,
                        "A timing round is already active.",
                        cancellationToken);
                    continue;
                }

                var gameMode = request.Payload.GameMode;
                if (!string.Equals(gameMode, "story", StringComparison.Ordinal) &&
                    !string.Equals(gameMode, "daily", StringComparison.Ordinal))
                {
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.InvalidMessage,
                        "Game mode must be either 'story' or 'daily'.",
                        cancellationToken);
                    continue;
                }

                bool leaseAcquired;
                try
                {
                    leaseAcquired = await activeRoundLeaseStore.TryAcquireAsync(
                        userId,
                        sessionId,
                        cancellationToken);
                }
                catch (ActivePlayerRoundLeaseStoreUnavailableException exception)
                {
                    await SendDependencyErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.RoundCoordinationUnavailable,
                        "Round coordination is temporarily unavailable.",
                        exception,
                        "Active round lease acquisition failed",
                        cancellationToken);
                    continue;
                }

                if (!leaseAcquired)
                {
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.RoundAlreadyActive,
                        "A timing round is already active.",
                        cancellationToken);
                    continue;
                }

                var calendar = gameCalendar.GetCurrent();
                var stageId = request.Payload.StageId;

                int targetDurationMs = timingGameOptions.Value.TargetDurationMs;
                int blindStartMs = 3000;
                var gimmickType = DailyGimmickTypes.None;
                var gimmickStartMs = blindStartMs;

                if (gameMode == "story")
                {
                    if (!stageId.HasValue || !stageCatalog.TryGet(stageId.Value, out var stageDefinition))
                    {
                        await ReleaseActiveRoundLeaseBestEffortAsync(userId, sessionId, cancellationToken);
                        await SendErrorAsync(
                            socket,
                            metadata.RequestId,
                            ProtocolErrorCodes.InvalidMessage,
                            "The requested story stage is unknown.",
                            cancellationToken);
                        continue;
                    }

                    StageProgressProfile stageProgress;
                    try
                    {
                        stageProgress = await stageProgressRepository.GetAsync(
                            userId,
                            cancellationToken);
                    }
                    catch (StageProgressStoreUnavailableException exception)
                    {
                        await ReleaseActiveRoundLeaseBestEffortAsync(userId, sessionId, cancellationToken);
                        await SendDependencyErrorAsync(
                            socket,
                            metadata.RequestId,
                            ProtocolErrorCodes.ProgressionUnavailable,
                            "Story progress is temporarily unavailable.",
                            exception,
                            "Story progress query failed",
                            cancellationToken);
                        continue;
                    }

                    if (!stageCatalog.IsUnlocked(stageId.Value, stageProgress))
                    {
                        await ReleaseActiveRoundLeaseBestEffortAsync(userId, sessionId, cancellationToken);
                        await SendErrorAsync(
                            socket,
                            metadata.RequestId,
                            ProtocolErrorCodes.StageLocked,
                            "Clear the preceding story stage before starting this stage.",
                            cancellationToken);
                        continue;
                    }

                    targetDurationMs = stageDefinition.TargetDurationMs;
                    blindStartMs = stageDefinition.BlindStartMs;
                    gimmickType = stageDefinition.GimmickType;
                    gimmickStartMs = stageDefinition.BlindStartMs;
                }
                else if (gameMode == "daily")
                {
                    targetDurationMs = calendar.DailyChallenge.TargetDurationMs;
                    blindStartMs = calendar.DailyChallenge.BlindStartMs;
                    gimmickType = calendar.DailyChallenge.GimmickType;
                    gimmickStartMs = calendar.DailyChallenge.GimmickStartMs;
                }

                PlayTicketConsumption ticketConsumption;
                if (gameMode == "story")
                {
                    PlayTicketState ticketState;
                    try
                    {
                        ticketState = await ticketRepository.GetStateAsync(
                            userId,
                            calendar.DayId,
                            cancellationToken);
                    }
                    catch (PlayTicketStoreUnavailableException exception)
                    {
                        await ReleaseActiveRoundLeaseBestEffortAsync(userId, sessionId, cancellationToken);
                        await SendDependencyErrorAsync(
                            socket,
                            metadata.RequestId,
                            ProtocolErrorCodes.TicketsUnavailable,
                            "Play tickets are temporarily unavailable.",
                            exception,
                            "Story ticket state query failed",
                            cancellationToken);
                        continue;
                    }

                    ticketConsumption = new PlayTicketConsumption(
                        Consumed: true,
                        RemainingTickets: ticketState.RemainingTickets,
                        IsRankedAttempt: false);
                }
                else
                {
                    try
                    {
                        ticketConsumption = await ticketRepository.ConsumeAsync(
                            userId,
                            calendar.DayId,
                            cancellationToken);
                    }
                    catch (PlayTicketStoreUnavailableException exception)
                    {
                        await ReleaseActiveRoundLeaseBestEffortAsync(userId, sessionId, cancellationToken);
                        logger.LogWarning(exception, "Ticket consumption failed for user {UserId}", userId);
                        await SendErrorAsync(
                            socket,
                            metadata.RequestId,
                            ProtocolErrorCodes.TicketsUnavailable,
                            "Play tickets are temporarily unavailable.",
                            cancellationToken);
                        continue;
                    }

                    if (!ticketConsumption.Consumed)
                    {
                        await ReleaseActiveRoundLeaseBestEffortAsync(userId, sessionId, cancellationToken);
                        await SendErrorAsync(
                            socket,
                            metadata.RequestId,
                            ProtocolErrorCodes.NoTicketsRemaining,
                            "No play tickets remain for today.",
                            cancellationToken);
                        continue;
                    }
                }

                var operation = gameSession.StartRound(
                    calendar.SeasonId,
                    ticketConsumption.RemainingTickets,
                    gameMode,
                    stageId,
                    targetDurationMs,
                    blindStartMs,
                    gimmickType,
                    gimmickStartMs,
                    calendar,
                    ticketConsumption.IsRankedAttempt);
                if (!operation.Succeeded)
                {
                    await ReleaseActiveRoundLeaseBestEffortAsync(userId, sessionId, cancellationToken);
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        operation.ErrorCode!,
                        operation.ErrorMessage!,
                        cancellationToken);
                    continue;
                }

                gameAnalytics.RoundStarted(new GameAnalyticsRoundStartedRecord(
                    calendar.DayId,
                    userId,
                    gameMode ?? "other",
                    stageId,
                    gimmickType,
                    ticketConsumption.IsRankedAttempt,
                    gameMode == "daily" && ticketConsumption.Consumed));
                await SendAsync(socket, new ProtocolEnvelope<RoundStartedPayload>
                {
                    Type = MessageTypes.RoundStarted,
                    RequestId = metadata.RequestId,
                    SentAtUnixMs = GetUnixTimeMilliseconds(),
                    Payload = operation.Payload,
                }, cancellationToken);
                continue;
            }

            if (messageKind == ProtocolMessageKind.StopRound)
            {
                ProtocolEnvelope<StopRoundPayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<StopRoundPayload>>(json.Span, jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null ||
                    string.IsNullOrWhiteSpace(request.Payload.RoundId) ||
                    request.Payload.RoundId.Length > 64)
                {
                    await CloseIfNeededAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                        "Invalid stop round message");
                    return;
                }

                var operation = gameSession.StopRound(
                    request.Payload.RoundId,
                    latencyTracker.GetCompensationMs(timingGameOptions.Value.MaximumLatencyCompensationMs),
                    latencyTracker.MinimumRoundTripMs,
                    incomingMessage.ReceivedAtTimestamp,
                    incomingMessage.ReceivedAtUnixMs);
                if (!gameSession.HasActiveRound)
                {
                    await ReleaseActiveRoundLeaseBestEffortAsync(userId, sessionId, cancellationToken);
                }

                if (!operation.Succeeded)
                {
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        operation.ErrorCode!,
                        operation.ErrorMessage!,
                        cancellationToken);
                    continue;
                }

                var resultPayload = operation.Payload!;
                logger.LogDebug(
                    "Completed round {RoundId}: raw {RawElapsedMs}ms, compensation {CompensationMs}ms, " +
                    "corrected {ElapsedMs}ms, score {ScoreMs}ms, RTT {RoundTripMs}ms",
                    resultPayload.RoundId,
                    resultPayload.RawElapsedMs,
                    resultPayload.LatencyCompensationMs,
                    resultPayload.ElapsedMs,
                    resultPayload.ScoreMs,
                    resultPayload.NetworkRoundTripMs);
                metrics.RoundCompleted(resultPayload.ScoreMs, resultPayload.NetworkRoundTripMs);
                var calendar = gameSession.TryTakeCompletedCalendarSnapshot(
                    resultPayload.RoundId,
                    out var roundCalendar)
                    ? roundCalendar
                    : gameCalendar.GetCurrent();
                gameAnalytics.RoundCompleted(new GameAnalyticsRoundCompletedRecord(
                    calendar.DayId,
                    userId,
                    resultPayload.GameMode ?? "other",
                    resultPayload.StageId,
                    resultPayload.GimmickType,
                    resultPayload.IsRankedAttempt,
                    resultPayload.ScoreMs,
                    resultPayload.ElapsedMs,
                    resultPayload.TargetDurationMs,
                    resultPayload.NetworkRoundTripMs));
                await roundCompletionRecorder.RecordAsync(
                    resultPayload,
                    userId,
                    calendar,
                    cancellationToken);
                gameAnalytics.RoundEnriched(new GameAnalyticsRoundEnrichedRecord(
                    calendar.DayId,
                    userId,
                    resultPayload.GameMode ?? "other",
                    resultPayload.StageId,
                    resultPayload.Tier,
                    resultPayload.StageStars,
                    resultPayload.StageStars is > 0,
                    resultPayload.LeaderboardRecorded,
                    resultPayload.IsPersonalBest,
                    resultPayload.StarMilestoneTicketGranted));
                if (resultPayload.StageProgress is { } updatedStageProgress)
                {
                    RecordProgressSnapshot(
                        calendar.DayId,
                        userId,
                        updatedStageProgress.HighestUnlockedStageId);
                }

                await SendAsync(socket, new ProtocolEnvelope<RoundResultPayload>
                {
                    Type = MessageTypes.RoundResult,
                    RequestId = metadata.RequestId,
                    SentAtUnixMs = GetUnixTimeMilliseconds(),
                    Payload = resultPayload,
                }, cancellationToken);
                continue;
            }

            if (messageKind == ProtocolMessageKind.GetBootstrap)
            {
                ProtocolEnvelope<GetBootstrapPayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<GetBootstrapPayload>>(
                        json.Span,
                        jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null)
                {
                    await CloseIfNeededAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                        "Invalid bootstrap message");
                    return;
                }

                var limit = request.Payload.LeaderboardLimit ?? leaderboardOptions.Value.DefaultLimit;
                if (limit < 1 || limit > leaderboardOptions.Value.MaximumLimit)
                {
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.InvalidLeaderboardLimit,
                        $"Leaderboard limit must be between 1 and {leaderboardOptions.Value.MaximumLimit}.",
                        cancellationToken);
                    continue;
                }

                var calendar = gameCalendar.GetCurrent();
                var leaderboardId = LeaderboardIdResolver.Resolve(request.Payload.LeaderboardId, calendar);
                if (leaderboardId == "stage" && !IsStageLeaderboardEnabled(userId, iosRewardTickets))
                {
                    await SendErrorAsync(socket, metadata.RequestId, ProtocolErrorCodes.InvalidMessage, "Stage leaderboard is not supported by this client.", cancellationToken);
                    continue;
                }
                var stageLeaderboardTask = leaderboardId == "stage"
                    ? stageLeaderboard.CreateAsync(userId, 0, limit, cancellationToken) : null;
                var ticketTask = ticketRepository.GetStateAsync(userId, calendar.DayId, cancellationToken);
                var standingTask = GetPlayerStandingWithFallbackAsync(
                    leaderboardId == "stage" ? $"daily:{calendar.DayId}" : leaderboardId,
                    userId,
                    calendar,
                    cancellationToken);
                var pointStandingsTask = GetPlayerPointStandingsAsync(
                    userId,
                    calendar,
                    cancellationToken);
                var achievementTask = achievementRepository.GetProfileAsync(userId, cancellationToken);
                var stageProgressTask = stageProgressRepository.GetAsync(userId, cancellationToken);
                var entriesTask = leaderboardRepository.GetPageAsync(
                    leaderboardId,
                    0,
                    limit + 1,
                    cancellationToken);
                try
                {
                    await Task.WhenAll(
                        ticketTask,
                        standingTask,
                        pointStandingsTask,
                        achievementTask,
                        stageProgressTask,
                        entriesTask,
                        (Task?)stageLeaderboardTask ?? Task.CompletedTask);
                }
                catch (Exception) when (!cancellationToken.IsCancellationRequested)
                {
                    // Inspect each task below to preserve dependency-specific protocol errors.
                }

                cancellationToken.ThrowIfCancellationRequested();
                if (!ticketTask.IsCompletedSuccessfully)
                {
                    await SendDependencyErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.TicketsUnavailable,
                        "Play tickets are temporarily unavailable.",
                        ticketTask.Exception,
                        "Bootstrap ticket query failed",
                        cancellationToken);
                    continue;
                }

                if (!standingTask.IsCompletedSuccessfully ||
                    !pointStandingsTask.IsCompletedSuccessfully ||
                    !entriesTask.IsCompletedSuccessfully ||
                    stageLeaderboardTask is { IsCompletedSuccessfully: false })
                {
                    await SendDependencyErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.LeaderboardUnavailable,
                        "The leaderboard is temporarily unavailable.",
                        standingTask.Exception ?? pointStandingsTask.Exception ?? entriesTask.Exception ?? stageLeaderboardTask?.Exception,
                        "Bootstrap leaderboard query failed",
                        cancellationToken);
                    continue;
                }

                if (!achievementTask.IsCompletedSuccessfully)
                {
                    await SendDependencyErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.AchievementsUnavailable,
                        "Achievements are temporarily unavailable.",
                        achievementTask.Exception,
                        "Bootstrap achievement query failed",
                        cancellationToken);
                    continue;
                }

                if (!stageProgressTask.IsCompletedSuccessfully)
                {
                    await SendDependencyErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.ProgressionUnavailable,
                        "Story progress is temporarily unavailable.",
                        stageProgressTask.Exception,
                        "Bootstrap story progress query failed",
                        cancellationToken);
                    continue;
                }

                var ticketState = ticketTask.Result;
                var standing = standingTask.Result;
                var pointStandings = pointStandingsTask.Result;
                var achievementProfile = achievementTask.Result;
                var stageProgressPayload =
                    stageProgressProtocolMapper.ToPayload(stageProgressTask.Result);
                RecordProgressSnapshot(
                    calendar.DayId,
                    userId,
                    stageProgressPayload.HighestUnlockedStageId);
                var leaderboardPayload = stageLeaderboardTask?.Result ?? await leaderboardPayloadFactory.CreateAsync(
                    leaderboardId,
                    calendar.SeasonEndsAtUnixMs,
                    entriesTask.Result.Take(limit).ToList(),
                    userId,
                    cancellationToken);
                if (stageLeaderboardTask is null) leaderboardPayload.NextOffset = entriesTask.Result.Count > limit ? limit : null;
                await SendAsync(socket, new ProtocolEnvelope<BootstrapPayload>
                {
                    Type = MessageTypes.Bootstrap,
                    RequestId = metadata.RequestId,
                    SentAtUnixMs = GetUnixTimeMilliseconds(),
                    Payload = new BootstrapPayload
                    {
                        PlayerState = new PlayerStatePayload
                        {
                            StageLeaderboardEnabled = IsStageLeaderboardEnabled(userId, iosRewardTickets),
                            DayId = calendar.DayId,
                            RemainingTickets = ticketState.RemainingTickets,
                            DailyBaseTickets = ticketOptions.Value.DailyBaseTickets,
                            ShareBonusTicketsGrantedToday = ticketState.ShareBonusTicketsGrantedToday,
                            ShareRewardEnabled = IsShareRewardEnabled(userId, iosRewardTickets),
                            AdBonusTicketsGrantedToday = ticketState.AdBonusTicketsGrantedToday,
                            MaximumAdBonusTickets = ticketOptions.Value.MaximumAdBonusTickets,
                            AdRewardEnabled = IsAdRewardEnabled(userId, iosRewardTickets),
                            AdRewardAdGroupId = AdRewardGroupId(userId, iosRewardTickets),
                            StoryInterstitialAd =
                                CreateStoryInterstitialAdPolicy(storyInterstitialAdOptions.Value, userId, iosRewardTickets),
                            RankedAttemptsRemaining = ticketState.RankedAttemptsRemaining,
                            SeasonId = calendar.SeasonId,
                            SeasonEndsAtUnixMs = calendar.SeasonEndsAtUnixMs,
                            PersonalBestScoreMs = standing?.ScoreMs,
                            LeaderboardRank = standing?.Rank,
                            WeeklyPoints = pointStandings.Weekly?.ScoreMs ?? 0,
                            WeeklyPointRank = pointStandings.Weekly?.Rank,
                            MonthlyPoints = pointStandings.Monthly?.ScoreMs ?? 0,
                            MonthlyPointRank = pointStandings.Monthly?.Rank,
                            AlltimePoints = pointStandings.Alltime?.ScoreMs ?? 0,
                            AlltimePointRank = pointStandings.Alltime?.Rank,
                            Tier = tierEvaluator.Evaluate(standing?.ScoreMs),
                            EquippedTitle = achievementProtocolMapper.ResolveTitle(achievementProfile.EquippedAchievementId),
                            DisplayName = PlayerDisplayName.Create(userId).DisplayName,
                        },
                        Leaderboard = leaderboardPayload,
                        DailyRankingPointPolicy = DailyRankingPointPolicy.CreatePayload(),
                        AchievementProfile = new AchievementProfilePayload
                        {
                            UnlockedAchievements = achievementProfile.Unlocked
                                .Select(achievementProtocolMapper.ToPayload)
                                .ToList(),
                            EquippedAchievementId = achievementProfile.EquippedAchievementId,
                            EquippedTitle = achievementProtocolMapper.ResolveTitle(achievementProfile.EquippedAchievementId),
                            TotalRoundsPlayed = achievementProfile.TotalRoundsPlayed,
                        },
                        DailyChallenge = ToDailyChallengePayload(calendar.DailyChallenge),
                        NextDailyChallenge = ToDailyChallengePayload(calendar.NextDailyChallenge),
                        StageProgress = stageProgressPayload,
                    },
                }, cancellationToken);
                continue;
            }

            if (messageKind == ProtocolMessageKind.GetLeaderboard)
            {
                ProtocolEnvelope<GetLeaderboardPayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<GetLeaderboardPayload>>(json.Span, jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null)
                {
                    await CloseIfNeededAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                        "Invalid leaderboard message");
                    return;
                }

                var limit = request.Payload.Limit ?? leaderboardOptions.Value.DefaultLimit;
                if (limit < 1 || limit > leaderboardOptions.Value.MaximumLimit)
                {
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.InvalidLeaderboardLimit,
                        $"Leaderboard limit must be between 1 and {leaderboardOptions.Value.MaximumLimit}.",
                        cancellationToken);
                    continue;
                }

                var offset = request.Payload.Offset ?? 0;
                if (offset < 0 || offset > int.MaxValue - limit - 1)
                {
                    await SendErrorAsync(socket, metadata.RequestId,
                        ProtocolErrorCodes.InvalidLeaderboardOffset,
                        "Leaderboard offset is out of range.", cancellationToken);
                    continue;
                }

                try
                {
                    var calendar = gameCalendar.GetCurrent();
                    var livePayload = await liveLeaderboard.TryCreateAsync(request.Payload, userId,
                        iosRewardTickets, offset, limit, cancellationToken);
                    if (livePayload is not null)
                    {
                        await SendAsync(socket, new ProtocolEnvelope<LeaderboardPayload>
                        {
                            Type = MessageTypes.Leaderboard, RequestId = metadata.RequestId,
                            SentAtUnixMs = GetUnixTimeMilliseconds(), Payload = livePayload,
                        }, cancellationToken);
                        continue;
                    }
                    var leaderboardId = LeaderboardIdResolver.Resolve(request.Payload.LeaderboardId, calendar);
                    if (leaderboardId == "stage")
                    {
                        if (!IsStageLeaderboardEnabled(userId, iosRewardTickets))
                        {
                            await SendErrorAsync(socket, metadata.RequestId, ProtocolErrorCodes.InvalidMessage, "Stage leaderboard is not supported by this client.", cancellationToken);
                            continue;
                        }
                        await SendAsync(socket, new ProtocolEnvelope<LeaderboardPayload>
                        {
                            Type = MessageTypes.Leaderboard, RequestId = metadata.RequestId, SentAtUnixMs = GetUnixTimeMilliseconds(),
                            Payload = await stageLeaderboard.CreateAsync(userId, offset, limit, cancellationToken),
                        }, cancellationToken);
                        continue;
                    }
                    var entries = await leaderboardRepository.GetPageAsync(
                        leaderboardId,
                        offset,
                        limit + 1,
                        cancellationToken);
                    var leaderboardPayload = await leaderboardPayloadFactory.CreateAsync(
                        leaderboardId,
                        calendar.SeasonEndsAtUnixMs,
                        entries.Take(limit).ToList(),
                        userId,
                        cancellationToken);

                    leaderboardPayload.Offset = offset;
                    leaderboardPayload.NextOffset = entries.Count > limit ? offset + limit : null;
                    await SendAsync(socket, new ProtocolEnvelope<LeaderboardPayload>
                    {
                        Type = MessageTypes.Leaderboard,
                        RequestId = metadata.RequestId,
                        SentAtUnixMs = GetUnixTimeMilliseconds(),
                        Payload = leaderboardPayload,
                    }, cancellationToken);
                }
                catch (Exception exception) when (exception is LeaderboardUnavailableException or StageProgressStoreUnavailableException)
                {
                    logger.LogWarning(exception, "Leaderboard query failed for user {UserId}", userId);
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.LeaderboardUnavailable,
                        "The leaderboard is temporarily unavailable.",
                        cancellationToken);
                }

                continue;
            }

            if (messageKind == ProtocolMessageKind.GetPlayerState)
            {
                ProtocolEnvelope<GetPlayerStatePayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<GetPlayerStatePayload>>(json.Span, jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null)
                {
                    await CloseIfNeededAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                        "Invalid player state message");
                    return;
                }

                var calendar = gameCalendar.GetCurrent();
                var ticketStateTask = ticketRepository.GetStateAsync(
                    userId,
                    calendar.DayId,
                    cancellationToken);
                var standingTask = GetPlayerStandingWithFallbackAsync(
                    $"daily:{calendar.DayId}",
                    userId,
                    calendar,
                    cancellationToken);
                var pointStandingsTask = GetPlayerPointStandingsAsync(
                    userId,
                    calendar,
                    cancellationToken);
                var achievementProfileTask = achievementRepository.GetProfileAsync(
                    userId,
                    cancellationToken);
                try
                {
                    await Task.WhenAll(
                        ticketStateTask,
                        standingTask,
                        pointStandingsTask,
                        achievementProfileTask);
                }
                catch (Exception) when (!cancellationToken.IsCancellationRequested)
                {
                    // Inspect each task below so the protocol reports the failing dependency.
                }

                cancellationToken.ThrowIfCancellationRequested();
                if (!ticketStateTask.IsCompletedSuccessfully)
                {
                    logger.LogWarning(
                        ticketStateTask.Exception?.GetBaseException(),
                        "Ticket state query failed for user {UserId}",
                        userId);
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.TicketsUnavailable,
                        "Play tickets are temporarily unavailable.",
                        cancellationToken);
                    continue;
                }

                if (!standingTask.IsCompletedSuccessfully || !pointStandingsTask.IsCompletedSuccessfully)
                {
                    logger.LogWarning(
                        (standingTask.Exception ?? pointStandingsTask.Exception)?.GetBaseException(),
                        "Player standing query failed for user {UserId}",
                        userId);
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.LeaderboardUnavailable,
                        "The leaderboard is temporarily unavailable.",
                        cancellationToken);
                    continue;
                }

                if (!achievementProfileTask.IsCompletedSuccessfully)
                {
                    logger.LogWarning(
                        achievementProfileTask.Exception?.GetBaseException(),
                        "Achievement profile query failed for user {UserId}",
                        userId);
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.AchievementsUnavailable,
                        "Achievements are temporarily unavailable.",
                        cancellationToken);
                    continue;
                }

                var ticketState = ticketStateTask.Result;
                var standing = standingTask.Result;
                var pointStandings = pointStandingsTask.Result;
                var achievementProfile = achievementProfileTask.Result;

                await SendAsync(socket, new ProtocolEnvelope<PlayerStatePayload>
                {
                    Type = MessageTypes.PlayerState,
                    RequestId = metadata.RequestId,
                    SentAtUnixMs = GetUnixTimeMilliseconds(),
                    Payload = new PlayerStatePayload
                    {
                        StageLeaderboardEnabled = IsStageLeaderboardEnabled(userId, iosRewardTickets),
                        DayId = calendar.DayId,
                        RemainingTickets = ticketState.RemainingTickets,
                        DailyBaseTickets = ticketOptions.Value.DailyBaseTickets,
                        ShareBonusTicketsGrantedToday = ticketState.ShareBonusTicketsGrantedToday,
                        ShareRewardEnabled = IsShareRewardEnabled(userId, iosRewardTickets),
                        AdBonusTicketsGrantedToday = ticketState.AdBonusTicketsGrantedToday,
                        MaximumAdBonusTickets = ticketOptions.Value.MaximumAdBonusTickets,
                        AdRewardEnabled = IsAdRewardEnabled(userId, iosRewardTickets),
                        AdRewardAdGroupId = AdRewardGroupId(userId, iosRewardTickets),
                        StoryInterstitialAd =
                            CreateStoryInterstitialAdPolicy(storyInterstitialAdOptions.Value, userId, iosRewardTickets),
                        RankedAttemptsRemaining = ticketState.RankedAttemptsRemaining,
                        SeasonId = calendar.SeasonId,
                        SeasonEndsAtUnixMs = calendar.SeasonEndsAtUnixMs,
                        PersonalBestScoreMs = standing?.ScoreMs,
                        LeaderboardRank = standing?.Rank,
                        WeeklyPoints = pointStandings.Weekly?.ScoreMs ?? 0,
                        WeeklyPointRank = pointStandings.Weekly?.Rank,
                        MonthlyPoints = pointStandings.Monthly?.ScoreMs ?? 0,
                        MonthlyPointRank = pointStandings.Monthly?.Rank,
                        AlltimePoints = pointStandings.Alltime?.ScoreMs ?? 0,
                        AlltimePointRank = pointStandings.Alltime?.Rank,
                        Tier = tierEvaluator.Evaluate(standing?.ScoreMs),
                        EquippedTitle = achievementProtocolMapper.ResolveTitle(achievementProfile.EquippedAchievementId),
                        DisplayName = PlayerDisplayName.Create(userId).DisplayName,
                    },
                }, cancellationToken);
                continue;
            }

            if (messageKind == ProtocolMessageKind.GetAchievementProfile)
            {
                ProtocolEnvelope<GetAchievementProfilePayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<GetAchievementProfilePayload>>(json.Span, jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null)
                {
                    await CloseIfNeededAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                        "Invalid achievement profile message");
                    return;
                }

                try
                {
                    var profile = await achievementRepository.GetProfileAsync(userId, cancellationToken);
                    await SendAsync(socket, new ProtocolEnvelope<AchievementProfilePayload>
                    {
                        Type = MessageTypes.AchievementProfile,
                        RequestId = metadata.RequestId,
                        SentAtUnixMs = GetUnixTimeMilliseconds(),
                        Payload = new AchievementProfilePayload
                        {
                            UnlockedAchievements = profile.Unlocked.Select(achievementProtocolMapper.ToPayload).ToList(),
                            EquippedAchievementId = profile.EquippedAchievementId,
                            EquippedTitle = achievementProtocolMapper.ResolveTitle(profile.EquippedAchievementId),
                            TotalRoundsPlayed = profile.TotalRoundsPlayed,
                        },
                    }, cancellationToken);
                }
                catch (AchievementStoreUnavailableException exception)
                {
                    logger.LogWarning(exception, "Achievement profile query failed for user {UserId}", userId);
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.AchievementsUnavailable,
                        "Achievements are temporarily unavailable.",
                        cancellationToken);
                }

                continue;
            }

            if (messageKind == ProtocolMessageKind.EquipTitle)
            {
                ProtocolEnvelope<EquipTitlePayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<EquipTitlePayload>>(json.Span, jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null ||
                    !achievementCatalog.TryGet(request.Payload.AchievementId, out var definition))
                {
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.AchievementNotUnlocked,
                        "The requested title is not unlocked.",
                        cancellationToken);
                    continue;
                }

                try
                {
                    var equipped = await achievementRepository.EquipTitleAsync(
                        userId,
                        request.Payload.AchievementId,
                        cancellationToken);
                    if (!equipped)
                    {
                        await SendErrorAsync(
                            socket,
                            metadata.RequestId,
                            ProtocolErrorCodes.AchievementNotUnlocked,
                            "The requested title is not unlocked.",
                            cancellationToken);
                        continue;
                    }

                    await SendAsync(socket, new ProtocolEnvelope<TitleEquippedPayload>
                    {
                        Type = MessageTypes.TitleEquipped,
                        RequestId = metadata.RequestId,
                        SentAtUnixMs = GetUnixTimeMilliseconds(),
                        Payload = new TitleEquippedPayload
                        {
                            AchievementId = definition.Id,
                            Title = definition.Title,
                        },
                    }, cancellationToken);
                }
                catch (AchievementStoreUnavailableException exception)
                {
                    logger.LogWarning(exception, "Title update failed for user {UserId}", userId);
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.AchievementsUnavailable,
                        "Achievements are temporarily unavailable.",
                        cancellationToken);
                }

                continue;
            }

            if (messageKind == ProtocolMessageKind.ClaimShareReward)
            {
                ProtocolEnvelope<ClaimShareRewardPayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<ClaimShareRewardPayload>>(json.Span, jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null)
                {
                    await CloseIfNeededAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                        "Invalid share reward message");
                    return;
                }

                var calendar = gameCalendar.GetCurrent();
                var verification = await shareRewardVerifier.VerifyAsync(
                    userId,
                    calendar.DayId,
                    request.Payload,
                    cancellationToken);
                if (!verification.Succeeded || verification.OperationId is null)
                {
                    metrics.ShareRewardClaim("rejected");
                    gameAnalytics.ShareRewardClaim(calendar.DayId, "rejected");
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.InvalidShareRewardClaim,
                        "The share reward claim is invalid.",
                        cancellationToken);
                    continue;
                }

                ShareTicketGrant grant;
                try
                {
                    grant = await ticketRepository.GrantShareBonusAsync(
                        userId,
                        calendar.DayId,
                        verification.OperationId,
                        verification.TicketCount,
                        cancellationToken);
                }
                catch (PlayTicketStoreUnavailableException exception)
                {
                    logger.LogWarning(exception, "Share ticket grant failed for user {UserId}", userId);
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.TicketsUnavailable,
                        "Play tickets are temporarily unavailable.",
                        cancellationToken);
                    continue;
                }

                if (grant.Status == ShareTicketGrantStatus.AlreadyClaimed)
                {
                    metrics.ShareRewardClaim("idempotent");
                    gameAnalytics.ShareRewardClaim(calendar.DayId, "idempotent");
                    await SendAsync(socket, new ProtocolEnvelope<ShareRewardGrantedPayload>
                    {
                        Type = MessageTypes.ShareRewardGranted,
                        RequestId = metadata.RequestId,
                        SentAtUnixMs = GetUnixTimeMilliseconds(),
                        Payload = new ShareRewardGrantedPayload
                        {
                            DayId = calendar.DayId,
                            RemainingTickets = grant.RemainingTickets,
                            TicketsGranted = grant.TicketsGranted,
                            ShareBonusTicketsGrantedToday = grant.ShareBonusTicketsGrantedToday,
                        },
                    }, cancellationToken);
                    continue;
                }

                if (grant.Status != ShareTicketGrantStatus.Granted)
                {
                    metrics.ShareRewardClaim(grant.Status.ToString());
                    gameAnalytics.ShareRewardClaim(
                        calendar.DayId,
                        grant.Status.ToString());
                    var (code, message) = grant.Status switch
                    {
                        ShareTicketGrantStatus.TicketsRemaining =>
                            (ProtocolErrorCodes.ShareRequiresNoTickets, "Use all remaining tickets before claiming a share reward."),
                        _ =>
                            (ProtocolErrorCodes.ShareBonusLimitReached, "The daily share ticket limit was reached."),
                    };
                    await SendErrorAsync(socket, metadata.RequestId, code, message, cancellationToken);
                    continue;
                }

                metrics.ShareRewardClaim("granted");
                gameAnalytics.ShareRewardClaim(
                    calendar.DayId,
                    "granted",
                    grant.TicketsGranted);
                await SendAsync(socket, new ProtocolEnvelope<ShareRewardGrantedPayload>
                {
                    Type = MessageTypes.ShareRewardGranted,
                    RequestId = metadata.RequestId,
                    SentAtUnixMs = GetUnixTimeMilliseconds(),
                    Payload = new ShareRewardGrantedPayload
                    {
                        DayId = calendar.DayId,
                        RemainingTickets = grant.RemainingTickets,
                        TicketsGranted = grant.TicketsGranted,
                        ShareBonusTicketsGrantedToday = grant.ShareBonusTicketsGrantedToday,
                    },
                }, cancellationToken);
                continue;
            }

            if (messageKind == ProtocolMessageKind.ClaimAdReward)
            {
                ProtocolEnvelope<ClaimAdRewardPayload>? request;
                try
                {
                    request = JsonSerializer.Deserialize<ProtocolEnvelope<ClaimAdRewardPayload>>(json.Span, jsonOptions);
                }
                catch (JsonException)
                {
                    request = null;
                }

                if (request?.Payload is null)
                {
                    await CloseIfNeededAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.InvalidMessage,
                        "Invalid ad reward message");
                    return;
                }

                var calendar = gameCalendar.GetCurrent();
                var verification = await adRewardVerifier.VerifyAsync(
                    userId,
                    calendar.DayId,
                    request.Payload,
                    cancellationToken);
                if (!verification.Succeeded || verification.OperationId is null)
                {
                    var status = verification.Pending ? "pending" : IsAdRewardEnabled(userId, iosRewardTickets) ? "rejected" : "disabled";
                    metrics.AdRewardClaim(status);
                    gameAnalytics.AdRewardClaim(calendar.DayId, status);
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        verification.Pending ? ProtocolErrorCodes.TicketsUnavailable : ProtocolErrorCodes.InvalidAdRewardClaim,
                        verification.Pending ? "The ad provider is still confirming the reward." : "The ad reward claim is invalid.",
                        cancellationToken);
                    continue;
                }

                AdTicketGrant grant;
                try
                {
                    grant = await ticketRepository.GrantAdBonusAsync(
                        userId,
                        calendar.DayId,
                        verification.OperationId,
                        cancellationToken);
                }
                catch (PlayTicketStoreUnavailableException exception)
                {
                    logger.LogWarning(exception, "Ad ticket grant failed for user {UserId}", userId);
                    await SendErrorAsync(
                        socket,
                        metadata.RequestId,
                        ProtocolErrorCodes.TicketsUnavailable,
                        "Play tickets are temporarily unavailable.",
                        cancellationToken);
                    continue;
                }

                if (grant.Status == AdTicketGrantStatus.AlreadyClaimed)
                {
                    metrics.AdRewardClaim("idempotent");
                    gameAnalytics.AdRewardClaim(calendar.DayId, "idempotent");
                    await SendAsync(socket, new ProtocolEnvelope<AdRewardGrantedPayload>
                    {
                        Type = MessageTypes.AdRewardGranted,
                        RequestId = metadata.RequestId,
                        SentAtUnixMs = GetUnixTimeMilliseconds(),
                        Payload = new AdRewardGrantedPayload
                        {
                            DayId = calendar.DayId,
                            RemainingTickets = grant.RemainingTickets,
                            AdBonusTicketsGrantedToday = grant.AdBonusTicketsGrantedToday,
                        },
                    }, cancellationToken);
                    continue;
                }

                if (grant.Status != AdTicketGrantStatus.Granted)
                {
                    metrics.AdRewardClaim(grant.Status.ToString());
                    gameAnalytics.AdRewardClaim(calendar.DayId, grant.Status.ToString());
                    var (code, message) = grant.Status switch
                    {
                        AdTicketGrantStatus.TicketsRemaining =>
                            (ProtocolErrorCodes.AdRequiresNoTickets, "Use all remaining tickets before claiming an ad reward."),
                        _ =>
                            (ProtocolErrorCodes.AdBonusLimitReached, "The daily ad ticket limit was reached."),
                    };
                    await SendErrorAsync(socket, metadata.RequestId, code, message, cancellationToken);
                    continue;
                }

                metrics.AdRewardClaim("granted");
                gameAnalytics.AdRewardClaim(calendar.DayId, "granted");
                await SendAsync(socket, new ProtocolEnvelope<AdRewardGrantedPayload>
                {
                    Type = MessageTypes.AdRewardGranted,
                    RequestId = metadata.RequestId,
                    SentAtUnixMs = GetUnixTimeMilliseconds(),
                    Payload = new AdRewardGrantedPayload
                    {
                        DayId = calendar.DayId,
                        RemainingTickets = grant.RemainingTickets,
                        AdBonusTicketsGrantedToday = grant.AdBonusTicketsGrantedToday,
                    },
                }, cancellationToken);
                continue;
            }

            throw new InvalidOperationException($"No handler was registered for {messageKind}.");
        }
    }

    private void ValidateInboundRate(SessionMessageRateLimiter rateLimiter)
    {
        var reason = !rateLimiter.TryAcquire() ? "session" :
            !globalMessageRateLimiter.TryAcquire(sessionOptions.Value.MaximumMessagesPerSecondGlobal) ? "global" : null;
        if (reason is null) return;
        metrics.Failure("rateLimit", reason);
        if (logThrottler.ShouldLog($"rate-limit:{reason}", TimeSpan.FromSeconds(10)))
            logger.LogWarning("WebSocket {Scope} message rate limit exceeded", reason);
        throw new WebSocketSessionCloseException(ProtocolCloseStatus.TooManyMessages,
            "Message rate limit exceeded");
    }

    private void RecordProgressSnapshot(
        string dayId,
        string userId,
        int highestUnlockedStageId)
    {
        var reachedStageIds = stageCatalog.OrderedStageIds
            .TakeWhile(stageId => stageId <= highestUnlockedStageId)
            .ToArray();
        gameAnalytics.ProgressSnapshot(new GameAnalyticsProgressSnapshotRecord(
            dayId,
            userId,
            reachedStageIds));
    }

    private Task SendErrorAsync(
        WebSocket socket,
        string? requestId,
        string code,
        string message,
        CancellationToken cancellationToken) =>
        SendAsync(socket, new ProtocolEnvelope<ErrorPayload>
        {
            Type = MessageTypes.Error,
            RequestId = requestId,
            SentAtUnixMs = GetUnixTimeMilliseconds(),
            Payload = new ErrorPayload
            {
                Code = code,
                Message = message,
            },
        }, cancellationToken);

    private async Task SendDependencyErrorAsync(
        WebSocket socket,
        string? requestId,
        string code,
        string clientMessage,
        Exception? exception,
        string logMessage,
        CancellationToken cancellationToken)
    {
        metrics.Failure("dependency", code);
        if (logThrottler.ShouldLog($"dependency:{code}", TimeSpan.FromSeconds(10)))
        {
            logger.LogWarning(exception?.GetBaseException(), "{DependencyError}", logMessage);
        }
        await SendErrorAsync(
            socket,
            requestId,
            code,
            clientMessage,
            cancellationToken);
    }

    private async Task ReleaseActiveRoundLeaseBestEffortAsync(
        string userId,
        string ownerId,
        CancellationToken cancellationToken)
    {
        try
        {
            await activeRoundLeaseStore.ReleaseAsync(userId, ownerId, cancellationToken);
        }
        catch (ActivePlayerRoundLeaseStoreUnavailableException exception)
        {
            metrics.Failure("dependency", ProtocolErrorCodes.RoundCoordinationUnavailable);
            if (logThrottler.ShouldLog(
                    "dependency:active-round-lease-release",
                    TimeSpan.FromSeconds(10)))
            {
                logger.LogWarning(exception.GetBaseException(), "Active round lease release failed");
            }
        }
    }

    private Task SendNextLatencyProbeAsync(
        WebSocket socket,
        SessionLatencyTracker latencyTracker,
        CancellationToken cancellationToken)
    {
        if (!latencyTracker.ShouldSendProbe)
        {
            return Task.CompletedTask;
        }

        return SendAsync(socket, new ProtocolEnvelope<LatencyProbePayload>
        {
            Type = MessageTypes.LatencyProbe,
            SentAtUnixMs = GetUnixTimeMilliseconds(),
            Payload = latencyTracker.CreateProbe(),
        }, cancellationToken);
    }

    private static DailyChallengePayload ToDailyChallengePayload(DailyChallengeSnapshot challenge) =>
        new()
        {
            DayId = challenge.DayId,
            TargetDurationMs = challenge.TargetDurationMs,
            BlindStartMs = challenge.BlindStartMs,
            GimmickStartMs = challenge.GimmickStartMs,
            GimmickType = challenge.GimmickType,
            Title = challenge.Title,
            Description = challenge.Description,
        };

    private bool IsAdRewardEnabled(string userId, bool iosRewardTickets) => userId.StartsWith("apple-user-", StringComparison.Ordinal)
        ? iosRewardTickets && iosAds.Value.RewardedEnabled : adRewardOptions.Value.IsEnabled;

    private static bool IsStageLeaderboardEnabled(string userId, bool iosRewardTickets) =>
        iosRewardTickets && userId.StartsWith("apple-user-", StringComparison.Ordinal);

    private bool IsShareRewardEnabled(string userId, bool iosRewardTickets) => userId.StartsWith("apple-user-", StringComparison.Ordinal)
        ? iosRewardTickets && iosShare.Enabled : contactsViralRewardOptions.Value.Enabled;

    private string? AdRewardGroupId(string userId, bool iosRewardTickets) => !IsAdRewardEnabled(userId, iosRewardTickets) ? null :
        userId.StartsWith("apple-user-", StringComparison.Ordinal) ? iosAds.Value.RewardedAdUnitId : adRewardOptions.Value.AdGroupId;

    private StoryInterstitialAdPolicyPayload CreateStoryInterstitialAdPolicy(
        StoryInterstitialAdOptions options, string userId, bool iosRewardTickets)
    {
        var isAppleUser = userId.StartsWith("apple-user-", StringComparison.Ordinal);
        var enabled = isAppleUser ? iosRewardTickets && !string.IsNullOrEmpty(iosAds.Value.InterstitialAdUnitId) : options.IsEnabled;
        return new()
        {
            Enabled = enabled,
            AdGroupId = enabled ? (isAppleUser ? iosAds.Value.InterstitialAdUnitId : options.AdGroupId) : null,
            FirstEligibleTransition = options.FirstEligibleTransition,
            TransitionInterval = options.TransitionInterval,
            MaximumImpressionsPerDay = options.MaximumImpressionsPerDay,
            MinimumIntervalSeconds = options.MinimumIntervalSeconds,
            RewardedAdSuppressionSeconds = options.RewardedAdSuppressionSeconds,
        };
    }

    private async Task<PooledInboundMessage?> ReceiveAuthenticatedTextMessageAsync(
        WebSocket socket,
        CancellationToken requestCancellationToken)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(requestCancellationToken);
        timeout.CancelAfter(sessionOptions.Value.IdleTimeoutMs);
        try
        {
            return await WebSocketFrameReceiver.ReceiveAsync(
                socket,
                sessionOptions.Value.MaximumMessageBytes,
                timeProvider,
                timeout.Token);
        }
        catch (OperationCanceledException) when (!requestCancellationToken.IsCancellationRequested)
        {
            logger.LogInformation("WebSocket session closed after reaching its idle timeout");
            throw new WebSocketSessionCloseException(
                ProtocolCloseStatus.SessionIdleTimeout,
                "Session idle timeout reached");
        }
    }

    private async Task SendAsync<TPayload>(
        WebSocket socket,
        ProtocolEnvelope<TPayload> message,
        CancellationToken cancellationToken)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(message, jsonOptions);
        metrics.Message("out", message.Type);
        if (!_outboundQueues.TryGetValue(socket, out var outboundQueue))
        {
            throw new WebSocketException("The WebSocket outbound queue is unavailable.");
        }

        await outboundQueue.SendAsync(bytes, cancellationToken);
    }

    private static async Task CloseIfNeededAsync(
        WebSocket socket,
        WebSocketCloseStatus status,
        string description)
    {
        if (socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
        {
            try
            {
                await socket.CloseOutputAsync(status, description, CancellationToken.None);
            }
            catch (WebSocketException)
            {
                // The peer may disappear before the close handshake finishes.
            }
        }
    }

    private long GetUnixTimeMilliseconds() => timeProvider.GetUtcNow().ToUnixTimeMilliseconds();

    private async Task<PlayerPointStandings> GetPlayerPointStandingsAsync(
        string userId,
        GameCalendarSnapshot calendar,
        CancellationToken cancellationToken)
    {
        var weeklyTask = leaderboardRepository.GetPlayerStandingAsync(
            $"weekly_points:{calendar.SeasonId}",
            userId,
            cancellationToken);
        var monthlyTask = leaderboardRepository.GetPlayerStandingAsync(
            $"monthly_points:{calendar.DayId[..6]}",
            userId,
            cancellationToken);
        var alltimeTask = leaderboardRepository.GetPlayerStandingAsync(
            "alltime_points",
            userId,
            cancellationToken);

        await Task.WhenAll(weeklyTask, monthlyTask, alltimeTask);
        return new PlayerPointStandings(
            weeklyTask.Result,
            monthlyTask.Result,
            alltimeTask.Result);
    }

    private async Task<LeaderboardStanding?> GetPlayerStandingWithFallbackAsync(
        string leaderboardId,
        string userId,
        GameCalendarSnapshot calendar,
        CancellationToken cancellationToken)
    {
        var standing = await leaderboardRepository.GetPlayerStandingAsync(
            leaderboardId,
            userId,
            cancellationToken);

        if (standing is not null)
        {
            return standing;
        }

        if (leaderboardId == $"weekly_points:{calendar.SeasonId}")
        {
            return await leaderboardRepository.GetPlayerStandingAsync(
                calendar.SeasonId,
                userId,
                cancellationToken);
        }

        return null;
    }

    private sealed record PlayerPointStandings(
        LeaderboardStanding? Weekly,
        LeaderboardStanding? Monthly,
        LeaderboardStanding? Alltime);

}
