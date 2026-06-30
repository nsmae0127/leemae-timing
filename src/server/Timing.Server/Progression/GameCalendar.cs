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
        return new GameCalendarSnapshot(
            DayId: dayId,
            SeasonId: seasonStart.ToString("yyyyMMdd", CultureInfo.InvariantCulture),
            SeasonEndsAtUnixMs: ToUtc(seasonEnd).ToUnixTimeMilliseconds(),
            DailyChallenge: CreateDailyChallenge(dayId));
    }

    private DateTimeOffset ToUtc(DateOnly localDate)
    {
        var localDateTime = DateTime.SpecifyKind(
            localDate.ToDateTime(TimeOnly.MinValue),
            DateTimeKind.Unspecified);
        return new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(localDateTime, _timeZone));
    }

    private DailyChallengeSnapshot CreateDailyChallenge(string dayId)
    {
        var targetStepCount = checked((_options.DailyTargetMaxMs - _options.DailyTargetMinMs) /
            _options.DailyTargetStepMs + 1);
        var targetIndex = StableIndex($"{dayId}:target", targetStepCount);
        var targetDurationMs = checked(_options.DailyTargetMinMs + targetIndex * _options.DailyTargetStepMs);
        var gimmickType = Gimmicks[StableIndex($"{dayId}:gimmick", Gimmicks.Length)];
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
            _ => ("기본", "오늘은 추가 방해 없이 진행됩니다."),
        };

    private static readonly string[] Gimmicks =
    [
        DailyGimmickTypes.Blind,
        DailyGimmickTypes.Shake,
        DailyGimmickTypes.Glitch,
        DailyGimmickTypes.Pulse,
    ];
}

public sealed record GameCalendarSnapshot(
    string DayId,
    string SeasonId,
    long SeasonEndsAtUnixMs,
    DailyChallengeSnapshot DailyChallenge);

public sealed record DailyChallengeSnapshot(
    string DayId,
    int TargetDurationMs,
    int BlindStartMs,
    int GimmickStartMs,
    string GimmickType,
    string Title,
    string Description);
