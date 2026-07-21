using Microsoft.Extensions.Options;
using Timing.Contracts;
using Timing.Server.Progression;

namespace Timing.Server.Tests;

public sealed class GameCalendarTests
{
    [Fact]
    public void KoreanMondayMidnightStartsNewDayAndSeason()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 6, 21, 14, 59, 0, TimeSpan.Zero));
        var calendar = new GameCalendar(
            clock,
            Options.Create(new GameCalendarOptions { TimeZoneId = "Asia/Seoul" }));

        var sunday = calendar.GetCurrent();
        clock.Advance(TimeSpan.FromMinutes(2));
        var monday = calendar.GetCurrent();

        Assert.Equal("20260621", sunday.DayId);
        Assert.Equal("20260615", sunday.SeasonId);
        Assert.Equal("20260622", sunday.NextDailyChallenge.DayId);
        Assert.Equal("20260622", monday.DayId);
        Assert.Equal("20260622", monday.SeasonId);
        Assert.Equal(sunday.NextDailyChallenge, monday.DailyChallenge);
        Assert.Equal("20260623", monday.NextDailyChallenge.DayId);
        Assert.Equal(
            new DateTimeOffset(2026, 6, 28, 15, 0, 0, TimeSpan.Zero).ToUnixTimeMilliseconds(),
            monday.SeasonEndsAtUnixMs);
    }

    [Fact]
    public void DailyChallengeIsStableForSameKoreanDay()
    {
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 6, 26, 3, 0, 0, TimeSpan.Zero));
        var calendar = new GameCalendar(
            clock,
            Options.Create(new GameCalendarOptions { TimeZoneId = "Asia/Seoul" }));

        var first = calendar.GetCurrent();
        clock.Advance(TimeSpan.FromHours(2));
        var second = calendar.GetCurrent();

        Assert.Equal("20260626", first.DayId);
        Assert.Equal(first.DayId, second.DayId);
        Assert.Equal(first.DailyChallenge, second.DailyChallenge);
        Assert.Equal(first.NextDailyChallenge, second.NextDailyChallenge);
    }

    [Fact]
    public void DailyChallengeUsesTargetRangeAndGimmickLead()
    {
        var options = new GameCalendarOptions
        {
            TimeZoneId = "Asia/Seoul",
            DailyTargetMinMs = 3_000,
            DailyTargetMaxMs = 10_000,
            DailyTargetStepMs = 250,
            DailyGimmickLeadMs = 3_000,
        };
        var clock = new ManualTimeProvider(new DateTimeOffset(2026, 6, 26, 3, 0, 0, TimeSpan.Zero));
        var calendar = new GameCalendar(clock, Options.Create(options));

        var snapshot = calendar.GetCurrent();

        foreach (var challenge in new[] { snapshot.DailyChallenge, snapshot.NextDailyChallenge })
        {
            Assert.InRange(challenge.TargetDurationMs, options.DailyTargetMinMs, options.DailyTargetMaxMs);
            Assert.Equal(0, (challenge.TargetDurationMs - options.DailyTargetMinMs) % options.DailyTargetStepMs);
            Assert.Equal(challenge.TargetDurationMs - options.DailyGimmickLeadMs, challenge.GimmickStartMs);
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
                Assert.True(challenge.GimmickStartMs >= options.MinimumVisibleBeforeBlindMs);
            }
            else
            {
                Assert.Equal(challenge.TargetDurationMs, challenge.BlindStartMs);
            }
        }
    }

    [Fact]
    public void WholeSecondTargetsActivateAtConfiguredKoreanDayBoundary()
    {
        var clock = new ManualTimeProvider(
            new DateTimeOffset(2026, 7, 21, 3, 0, 0, TimeSpan.Zero));
        var calendar = new GameCalendar(
            clock,
            Options.Create(new GameCalendarOptions
            {
                TimeZoneId = "Asia/Seoul",
                WholeSecondTargetsEffectiveDayId = "20260722",
            }));

        var beforeActivation = calendar.GetCurrent();

        Assert.Equal("20260721", beforeActivation.DayId);
        Assert.Equal(DailyGimmickTypes.Blind, beforeActivation.DailyChallenge.GimmickType);
        Assert.Equal(7_750, beforeActivation.DailyChallenge.TargetDurationMs);
        Assert.Equal(0, beforeActivation.NextDailyChallenge.TargetDurationMs % 1_000);

        clock.Advance(TimeSpan.FromDays(1));
        var afterActivation = calendar.GetCurrent();

        Assert.Equal("20260722", afterActivation.DayId);
        Assert.Equal(beforeActivation.NextDailyChallenge, afterActivation.DailyChallenge);
        Assert.Equal(0, afterActivation.DailyChallenge.TargetDurationMs % 1_000);
    }

    [Fact]
    public void WholeSecondTargetsStayInRangeAndNeverRepeatOnConsecutiveDays()
    {
        var clock = new ManualTimeProvider(
            new DateTimeOffset(2026, 7, 21, 15, 0, 0, TimeSpan.Zero));
        var options = new GameCalendarOptions
        {
            TimeZoneId = "Asia/Seoul",
            WholeSecondTargetsEffectiveDayId = "20260722",
        };
        var calendar = new GameCalendar(clock, Options.Create(options));
        int? previousTargetDurationMs = null;

        for (var day = 0; day < 120; day++)
        {
            var challenge = calendar.GetCurrent().DailyChallenge;

            Assert.InRange(challenge.TargetDurationMs, 3_000, 10_000);
            Assert.Equal(0, challenge.TargetDurationMs % 1_000);
            Assert.NotEqual(previousTargetDurationMs, challenge.TargetDurationMs);
            if (challenge.GimmickType == DailyGimmickTypes.Blind)
            {
                Assert.InRange(challenge.TargetDurationMs, 5_000, 10_000);
            }

            previousTargetDurationMs = challenge.TargetDurationMs;
            clock.Advance(TimeSpan.FromDays(1));
        }
    }

    [Fact]
    public void WholeSecondTargetSequenceIsDeterministicAcrossCalendarInstances()
    {
        var instant = new DateTimeOffset(2026, 8, 15, 3, 0, 0, TimeSpan.Zero);
        var options = Options.Create(new GameCalendarOptions
        {
            TimeZoneId = "Asia/Seoul",
            WholeSecondTargetsEffectiveDayId = "20260722",
        });
        var first = new GameCalendar(new ManualTimeProvider(instant), options).GetCurrent();
        var second = new GameCalendar(new ManualTimeProvider(instant), options).GetCurrent();

        Assert.Equal(first.DailyChallenge, second.DailyChallenge);
        Assert.Equal(first.NextDailyChallenge, second.NextDailyChallenge);
    }

    [Fact]
    public void WeeklyShuffleBagIncludesRestDayAndPreventsThreeDayGimmickStreaks()
    {
        var clock = new ManualTimeProvider(
            new DateTimeOffset(2026, 6, 21, 15, 0, 0, TimeSpan.Zero));
        var calendar = new GameCalendar(
            clock,
            Options.Create(new GameCalendarOptions { TimeZoneId = "Asia/Seoul" }));
        var gimmicks = new List<string>();

        for (var index = 0; index < 14; index++)
        {
            var challenge = calendar.GetCurrent().DailyChallenge;
            gimmicks.Add(challenge.GimmickType);
            if (challenge.GimmickType == DailyGimmickTypes.Blind)
            {
                Assert.True(challenge.GimmickStartMs >= 2_000);
            }

            clock.Advance(TimeSpan.FromDays(1));
        }

        foreach (var week in gimmicks.Chunk(7))
        {
            Assert.Contains(DailyGimmickTypes.None, week);
            Assert.Contains(DailyGimmickTypes.Blind, week);
            Assert.Contains(DailyGimmickTypes.Shake, week);
            Assert.Contains(DailyGimmickTypes.Glitch, week);
            Assert.Contains(DailyGimmickTypes.Pulse, week);
        }

        for (var index = 2; index < gimmicks.Count; index++)
        {
            Assert.False(
                gimmicks[index] == gimmicks[index - 1] &&
                gimmicks[index] == gimmicks[index - 2]);
        }
    }
}
