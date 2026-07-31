using Timing.Contracts;
using Timing.Server.Progression;

namespace Timing.Server.Game;

public sealed class TimingGameSession(TimeProvider timeProvider, TimingGameOptions options)
{
    private readonly object _stateLock = new();
    private ActiveRound? _activeRound;
    private string? _expiredRoundId;
    private CompletedCalendarSnapshot? _lastCompletedCalendarSnapshot;

    public bool HasActiveRound
    {
        get
        {
            lock (_stateLock)
            {
                return _activeRound is not null;
            }
        }
    }

    public TimingGameOperation<RoundStartedPayload> StartRound(
        string seasonId,
        int remainingTickets,
        string? gameMode = null,
        int? stageId = null,
        int targetDurationMs = 10000,
        int blindStartMs = 3000,
        string gimmickType = "None",
        int? gimmickStartMs = null,
        GameCalendarSnapshot? calendarSnapshot = null,
        bool isRankedAttempt = true)
    {
        lock (_stateLock)
        {
            if (_activeRound is not null)
            {
                return TimingGameOperation<RoundStartedPayload>.Failure(
                    ProtocolErrorCodes.RoundAlreadyActive,
                    "A timing round is already active.");
            }

            var roundId = Guid.NewGuid().ToString("N");
            var startedAtUnixMs = checked(
                timeProvider.GetUtcNow().ToUnixTimeMilliseconds() + options.StartLeadTimeMs);
            var startedAtTimestamp = AddMilliseconds(
                timeProvider.GetTimestamp(),
                options.StartLeadTimeMs);
            _activeRound = new ActiveRound(
                roundId,
                seasonId,
                startedAtTimestamp,
                targetDurationMs,
                remainingTickets,
                gameMode,
                stageId,
                blindStartMs,
                gimmickType,
                gimmickStartMs ?? blindStartMs,
                calendarSnapshot,
                isRankedAttempt);

            return TimingGameOperation<RoundStartedPayload>.Success(new RoundStartedPayload
            {
                RoundId = roundId,
                TargetDurationMs = targetDurationMs,
                StartedAtUnixMs = startedAtUnixMs,
                SeasonId = seasonId,
                RemainingTickets = remainingTickets,
                GameMode = gameMode,
                StageId = stageId,
                BlindStartMs = blindStartMs,
                GimmickType = gimmickType,
                GimmickStartMs = gimmickStartMs ?? blindStartMs,
                IsRankedAttempt = isRankedAttempt,
            });
        }
    }

    public TimingGameOperation<RoundResultPayload> StopRound(
        string roundId,
        double latencyCompensationMs = 0,
        double? networkRoundTripMs = null,
        long? stoppedAtTimestamp = null,
        long? stoppedAtUnixMs = null)
    {
        lock (_stateLock)
        {
            if (_activeRound is null)
            {
                if (string.Equals(_expiredRoundId, roundId, StringComparison.Ordinal))
                {
                    return ExpiredRoundFailure();
                }

                return TimingGameOperation<RoundResultPayload>.Failure(
                    ProtocolErrorCodes.RoundNotActive,
                    "There is no active timing round.");
            }

            if (!string.Equals(_activeRound.RoundId, roundId, StringComparison.Ordinal))
            {
                return TimingGameOperation<RoundResultPayload>.Failure(
                    ProtocolErrorCodes.RoundIdMismatch,
                    "The round ID does not match the active round.");
            }

            var effectiveStoppedAtTimestamp = stoppedAtTimestamp ?? timeProvider.GetTimestamp();
            var effectiveStoppedAtUnixMs = stoppedAtUnixMs ??
                timeProvider.GetUtcNow().ToUnixTimeMilliseconds();
            if (effectiveStoppedAtTimestamp < _activeRound.StartedAtTimestamp)
            {
                return TimingGameOperation<RoundResultPayload>.Failure(
                    ProtocolErrorCodes.RoundNotStarted,
                    "The scheduled round start time has not been reached.");
            }

            var rawElapsedMs = Math.Max(
                0,
                timeProvider.GetElapsedTime(
                    _activeRound.StartedAtTimestamp,
                    effectiveStoppedAtTimestamp).TotalMilliseconds);
            if (rawElapsedMs > options.MaximumRoundDurationMs)
            {
                _expiredRoundId = _activeRound.RoundId;
                _activeRound = null;
                return ExpiredRoundFailure();
            }

            var appliedCompensationMs = Math.Clamp(
                latencyCompensationMs,
                0,
                options.MaximumLatencyCompensationMs);
            var elapsedMs = Math.Max(0, rawElapsedMs - appliedCompensationMs);
            var scoreMs = Math.Abs(elapsedMs - _activeRound.TargetDurationMs);

            var result = new RoundResultPayload
            {
                RoundId = _activeRound.RoundId,
                TargetDurationMs = _activeRound.TargetDurationMs,
                ElapsedMs = RoundMilliseconds(elapsedMs),
                RawElapsedMs = RoundMilliseconds(rawElapsedMs),
                LatencyCompensationMs = RoundMilliseconds(appliedCompensationMs),
                NetworkRoundTripMs = networkRoundTripMs.HasValue
                    ? RoundMilliseconds(networkRoundTripMs.Value)
                    : null,
                ScoreMs = RoundMilliseconds(scoreMs),
                IsPerfect = scoreMs <= options.PerfectToleranceMs,
                StoppedAtUnixMs = effectiveStoppedAtUnixMs,
                SeasonId = _activeRound.SeasonId,
                RemainingTickets = _activeRound.RemainingTickets,
                GameMode = _activeRound.GameMode,
                StageId = _activeRound.StageId,
                GimmickType = _activeRound.GimmickType,
                IsRankedAttempt = _activeRound.IsRankedAttempt,
            };

            _lastCompletedCalendarSnapshot = _activeRound.CalendarSnapshot is null
                ? null
                : new CompletedCalendarSnapshot(
                    _activeRound.RoundId,
                    _activeRound.CalendarSnapshot);
            _activeRound = null;
            return TimingGameOperation<RoundResultPayload>.Success(result);
        }
    }

    public bool TryTakeCompletedCalendarSnapshot(
        string roundId,
        out GameCalendarSnapshot snapshot)
    {
        lock (_stateLock)
        {
            if (_lastCompletedCalendarSnapshot is not null &&
                string.Equals(
                    _lastCompletedCalendarSnapshot.RoundId,
                    roundId,
                    StringComparison.Ordinal))
            {
                snapshot = _lastCompletedCalendarSnapshot.Snapshot;
                _lastCompletedCalendarSnapshot = null;
                return true;
            }

            snapshot = null!;
            return false;
        }
    }

    public bool ExpireIfOverdue(long? observedAtTimestamp = null)
    {
        lock (_stateLock)
        {
            if (_activeRound is null)
            {
                return false;
            }

            var elapsedMs = timeProvider
                .GetElapsedTime(
                    _activeRound.StartedAtTimestamp,
                    observedAtTimestamp ?? timeProvider.GetTimestamp())
                .TotalMilliseconds;
            if (elapsedMs <= options.MaximumRoundDurationMs)
            {
                return false;
            }

            _expiredRoundId = _activeRound.RoundId;
            _activeRound = null;
            return true;
        }
    }

    private static TimingGameOperation<RoundResultPayload> ExpiredRoundFailure() =>
        TimingGameOperation<RoundResultPayload>.Failure(
            ProtocolErrorCodes.RoundExpired,
            "The active round exceeded its maximum duration.");

    private long AddMilliseconds(long timestamp, int milliseconds)
    {
        var timestampDelta = checked((long)Math.Ceiling(
            (milliseconds / 1000d) * timeProvider.TimestampFrequency));
        return checked(timestamp + timestampDelta);
    }

    private static double RoundMilliseconds(double value) =>
        Math.Round(value, 3, MidpointRounding.AwayFromZero);

    private sealed record ActiveRound(
        string RoundId,
        string SeasonId,
        long StartedAtTimestamp,
        int TargetDurationMs,
        int RemainingTickets,
        string? GameMode,
        int? StageId,
        int BlindStartMs,
        string GimmickType,
        int GimmickStartMs,
        GameCalendarSnapshot? CalendarSnapshot,
        bool IsRankedAttempt);

    private sealed record CompletedCalendarSnapshot(
        string RoundId,
        GameCalendarSnapshot Snapshot);
}
