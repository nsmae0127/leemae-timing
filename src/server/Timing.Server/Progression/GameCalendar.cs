using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using Timing.Contracts;

namespace Timing.Server.Progression;

public sealed class GameCalendar(TimeProvider timeProvider, IOptions<GameCalendarOptions> options)
{
    private readonly TimeZoneInfo _timeZone = TimeZoneInfo.FindSystemTimeZoneById(options.Value.TimeZoneId);
    private readonly GameCalendarOptions _options = options.Value;

    public GameCalendarSnapshot GetCurrent()
    {
        var utcNow = timeProvider.GetUtcNow();
        var localNow = TimeZoneInfo.ConvertTime(utcNow, _timeZone);
        var localDate = DateOnly.FromDateTime(localNow.DateTime);
        var daysSinceMonday = ((int)localDate.DayOfWeek + 6) % 7;
        var seasonStart = localDate.AddDays(-daysSinceMonday);
        var seasonEnd = seasonStart.AddDays(7);

        var dayId = localDate.ToString("yyyyMMdd", CultureInfo.InvariantCulture);
        var nextDate = localDate.AddDays(1);
        var nextDayId = nextDate.ToString("yyyyMMdd", CultureInfo.InvariantCulture);
        return new GameCalendarSnapshot(
            DayId: dayId,
            SeasonId: seasonStart.ToString("yyyyMMdd", CultureInfo.InvariantCulture),
            SeasonEndsAtUnixMs: ToUtc(seasonEnd).ToUnixTimeMilliseconds(),
            DailyChallenge: CreateDailyChallenge(localDate, dayId),
            NextDailyChallenge: CreateDailyChallenge(nextDate, nextDayId));
    }

    private DateTimeOffset ToUtc(DateOnly localDate)
    {
        var localDateTime = DateTime.SpecifyKind(
            localDate.ToDateTime(TimeOnly.MinValue),
            DateTimeKind.Unspecified);
        return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(localDateTime, _timeZone));
    }

    private DailyChallengeSnapshot CreateDailyChallenge(DateOnly localDate, string dayId)
    {
        var gimmickType = CreateWeeklyGimmickBag(GetMonday(localDate))[
            ((int)localDate.DayOfWeek + 6) % 7];
        var targetMinimumMs = string.Equals(
                gimmickType,
                DailyGimmickTypes.Blind,
                StringComparison.Ordinal)
            ? Math.Max(
                _options.DailyTargetMinMs,
                _options.DailyGimmickLeadMs + _options.MinimumVisibleBeforeBlindMs)
            : _options.DailyTargetMinMs;
        targetMinimumMs = AlignUpToStep(targetMinimumMs);
        var targetStepCount = checked((_options.DailyTargetMaxMs - targetMinimumMs) /
            _options.DailyTargetStepMs + 1);
        var targetIndex = StableIndex($"{dayId}:target", targetStepCount);
        var targetDurationMs = checked(targetMinimumMs + targetIndex * _options.DailyTargetStepMs);
        var gimmickStartMs = Math.Max(0, targetDurationMs - _options.DailyGimmickLeadMs);
        var blindStartMs = string.Equals(gimmickType, DailyGimmickTypes.Blind, StringComparison.Ordinal)
            ? gimmickStartMs
            : targetDurationMs;
        var (title, description) = Describe(gimmickType);

        return new DailyChallengeSnapshot(
            dayId,
            targetDurationMs,
            blindStartMs,
            gimmickStartMs,
            gimmickType,
            title,
            description);
    }

    private IReadOnlyList<string> CreateWeeklyGimmickBag(DateOnly weekStart)
    {
        var remaining = WeeklyGimmickBag.ToList();
        var result = new List<string>(remaining.Count);
        for (var position = 0; position < WeeklyGimmickBag.Length; position++)
        {
            var candidates = remaining
                .Where(gimmick =>
                    result.Count == 0 ||
                    !string.Equals(gimmick, result[^1], StringComparison.Ordinal))
                .Distinct(StringComparer.Ordinal)
                .Order(StringComparer.Ordinal)
                .ToList();
            if (candidates.Count == 0)
            {
                candidates = remaining.Distinct(StringComparer.Ordinal).ToList();
            }

            var seed = $"{weekStart:yyyyMMdd}:gimmick-bag:{position}";
            var selected = candidates[StableIndex(seed, candidates.Count)];
            result.Add(selected);
            remaining.Remove(selected);
        }

        return result;
    }

    private DateOnly GetMonday(DateOnly date) =>
        date.AddDays(-(((int)date.DayOfWeek + 6) % 7));

    private int AlignUpToStep(int value)
    {
        var offset = Math.Max(0, value - _options.DailyTargetMinMs);
        var stepCount = (offset + _options.DailyTargetStepMs - 1) /
            _options.DailyTargetStepMs;
        return checked(_options.DailyTargetMinMs + stepCount * _options.DailyTargetStepMs);
    }

    private static int StableIndex(string input, int modulo)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        var value = BitConverter.ToUInt32(hash, 0);
        return checked((int)(value % (uint)modulo));
    }

    private static (string Title, string Description) Describe(string gimmickType) =>
        gimmickType switch
        {
            DailyGimmickTypes.Blind => ("블라인드", "마지막 3초 구간에서 숫자가 가려집니다."),
            DailyGimmickTypes.Shake => ("흔들림", "마지막 3초 구간에서 초 표시가 흔들립니다."),
            DailyGimmickTypes.Glitch => ("글리치", "마지막 3초 구간에서 초 표시가 불안정하게 왜곡됩니다."),
            DailyGimmickTypes.Pulse => ("맥동", "마지막 3초 구간에서 초 표시가 강하게 맥동합니다."),
            _ => ("기본", "추가 방해 없이 진행됩니다."),
        };

    private static readonly string[] WeeklyGimmickBag =
    [
        DailyGimmickTypes.None,
        DailyGimmickTypes.Blind,
        DailyGimmickTypes.Shake,
        DailyGimmickTypes.Glitch,
        DailyGimmickTypes.Pulse,
        DailyGimmickTypes.Shake,
        DailyGimmickTypes.Glitch,
    ];
}

public sealed record GameCalendarSnapshot(
    string DayId,
    string SeasonId,
    long SeasonEndsAtUnixMs,
    DailyChallengeSnapshot DailyChallenge,
    DailyChallengeSnapshot NextDailyChallenge);

public sealed record DailyChallengeSnapshot(
    string DayId,
    int TargetDurationMs,
    int BlindStartMs,
    int GimmickStartMs,
    string GimmickType,
    string Title,
    string Description);
