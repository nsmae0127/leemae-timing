using Timing.Server.Achievements;
using Timing.Contracts;

namespace Timing.Server.Tests;

public sealed class AchievementFlowTests
{
    [Fact]
    public async Task TenthRoundUnlocksMilestoneOnlyOnce()
    {
        var repository = new FakeAchievementRepository();
        AchievementRecording? tenth = null;

        for (var index = 0; index < 10; index++)
        {
            tenth = await repository.RecordRoundAsync(
                "player",
                Round(scoreMs: 250),
                [AchievementCatalog.FirstRoundId],
                CancellationToken.None);
        }

        var eleventh = await repository.RecordRoundAsync(
            "player",
            Round(scoreMs: 250),
            [AchievementCatalog.FirstRoundId],
            CancellationToken.None);

        Assert.Contains(tenth!.NewlyUnlocked, unlocked => unlocked.Id == AchievementCatalog.TenRoundsId);
        Assert.Empty(eleventh.NewlyUnlocked);
        Assert.Equal(11, eleventh.TotalRoundsPlayed);
    }

    [Fact]
    public async Task OnlyUnlockedAchievementCanBeEquipped()
    {
        var repository = new FakeAchievementRepository();
        var beforeUnlock = await repository.EquipTitleAsync(
            "player",
            AchievementCatalog.HumanStopwatchId,
            CancellationToken.None);
        _ = await repository.RecordRoundAsync(
            "player",
            Round(scoreMs: 10),
            [AchievementCatalog.HumanStopwatchId],
            CancellationToken.None);

        var afterUnlock = await repository.EquipTitleAsync(
            "player",
            AchievementCatalog.HumanStopwatchId,
            CancellationToken.None);
        var profile = await repository.GetProfileAsync("player", CancellationToken.None);

        Assert.False(beforeUnlock);
        Assert.True(afterUnlock);
        Assert.Equal(AchievementCatalog.HumanStopwatchId, profile.EquippedAchievementId);
    }

    [Fact]
    public async Task PrecisionMasterUnlocksAfterTenPreciseRounds()
    {
        var repository = new FakeAchievementRepository();
        AchievementRecording? tenth = null;

        for (var index = 0; index < 10; index++)
        {
            tenth = await repository.RecordRoundAsync(
                "player",
                Round(scoreMs: 42),
                [AchievementCatalog.NearMissId],
                CancellationToken.None);
        }

        Assert.Contains(tenth!.NewlyUnlocked, unlocked => unlocked.Id == AchievementCatalog.PrecisionMasterId);
    }

    [Fact]
    public async Task AdvancedCumulativeAchievementsUnlockFromRoundMetrics()
    {
        var repository = new FakeAchievementRepository();
        AchievementRecording? third = null;
        AchievementRecording? fifth = null;

        for (var index = 0; index < 5; index++)
        {
            fifth = await repository.RecordRoundAsync(
                "player",
                Round(scoreMs: 8),
                [AchievementCatalog.HumanStopwatchId],
                CancellationToken.None);
            if (index == 2)
            {
                third = fifth;
            }
        }

        Assert.Contains(third!.NewlyUnlocked, unlocked => unlocked.Id == AchievementCatalog.GoldenStreakId);
        Assert.Contains(fifth!.NewlyUnlocked, unlocked => unlocked.Id == AchievementCatalog.StopwatchAvatarId);
        Assert.Contains(fifth.NewlyUnlocked, unlocked => unlocked.Id == AchievementCatalog.SteadyStreakId);
    }

    [Fact]
    public async Task StoryThreeStarAndGimmickAchievementsUnlock()
    {
        var catalog = new AchievementCatalog();
        var candidates = catalog.EvaluateRound(Round(
            scoreMs: 42,
            gameMode: "story",
            stageId: 107,
            stageCleared: true,
            gimmickType: "Shake",
            stageStars: 3));

        Assert.Contains(AchievementCatalog.ShakeMasterId, candidates);

        var repository = new FakeAchievementRepository();
        AchievementRecording? tenth = null;
        for (var index = 0; index < 10; index++)
        {
            tenth = await repository.RecordRoundAsync(
                "player",
                Round(
                    scoreMs: 25,
                    gameMode: "story",
                    stageId: 101 + index,
                    stageCleared: true,
                    gimmickType: "None",
                    stageStars: 3),
                [AchievementCatalog.FirstRoundId],
                CancellationToken.None);
        }

        Assert.Contains(tenth!.NewlyUnlocked, unlocked => unlocked.Id == AchievementCatalog.StoryRunnerId);
        Assert.Contains(tenth.NewlyUnlocked, unlocked => unlocked.Id == AchievementCatalog.StarCollectorId);
    }

    [Fact]
    public void SpecialResultAndWorldThreeAchievementRemainAvailable()
    {
        var catalog = new AchievementCatalog();
        var candidates = catalog.EvaluateRound(Round(
            scoreMs: 75,
            elapsedMs: 12_777,
            gameMode: "story",
            stageId: 130,
            stageCleared: true,
            gimmickType: "ComplexGlitch"));

        Assert.Contains(AchievementCatalog.Lucky777Id, candidates);
        Assert.Contains(AchievementCatalog.ComplexBreakerId, candidates);
        Assert.Contains(AchievementCatalog.Grandmaster130Id, candidates);
    }

    [Fact]
    public void WorldFourAchievementsUnlockAtTheirIntendedMilestones()
    {
        var catalog = new AchievementCatalog();

        var entry = catalog.EvaluateRound(Round(
            scoreMs: 100,
            gameMode: "story",
            stageId: 131,
            stageCleared: true));
        var midBoss = catalog.EvaluateRound(Round(
            scoreMs: 80,
            gameMode: "story",
            stageId: 135,
            stageCleared: true,
            gimmickType: "TotalDarkness"));
        var twoStarFinale = catalog.EvaluateRound(Round(
            scoreMs: 40,
            gameMode: "story",
            stageId: 140,
            stageCleared: true,
            gimmickType: "ComplexGlitch",
            stageStars: 2));
        var threeStarFinale = catalog.EvaluateRound(Round(
            scoreMs: 30,
            gameMode: "story",
            stageId: 140,
            stageCleared: true,
            gimmickType: "ComplexGlitch",
            stageStars: 3));

        Assert.Contains(AchievementCatalog.RiftWitness131Id, entry);
        Assert.DoesNotContain(AchievementCatalog.FrozenWorld135Id, entry);
        Assert.Contains(AchievementCatalog.FrozenWorld135Id, midBoss);
        Assert.Contains(AchievementCatalog.RiftMaster140Id, twoStarFinale);
        Assert.DoesNotContain(AchievementCatalog.RiftPerfect140Id, twoStarFinale);
        Assert.Contains(AchievementCatalog.RiftPerfect140Id, threeStarFinale);
    }

    [Fact]
    public void WorldFourAchievementsRequireAClearedStoryRound()
    {
        var catalog = new AchievementCatalog();
        var dailyCandidates = catalog.EvaluateRound(Round(
            scoreMs: 30,
            gameMode: "daily",
            stageId: 140,
            stageCleared: true,
            stageStars: 3));
        var failedStoryCandidates = catalog.EvaluateRound(Round(
            scoreMs: 30,
            gameMode: "story",
            stageId: 140,
            stageCleared: false,
            stageStars: 3));

        foreach (var achievementId in new[]
        {
            AchievementCatalog.RiftWitness131Id,
            AchievementCatalog.FrozenWorld135Id,
            AchievementCatalog.RiftMaster140Id,
            AchievementCatalog.RiftPerfect140Id,
        })
        {
            Assert.DoesNotContain(achievementId, dailyCandidates);
            Assert.DoesNotContain(achievementId, failedStoryCandidates);
        }
    }

    [Fact]
    public async Task SilverTierUnlocksAtHundredMilliseconds()
    {
        var catalog = new AchievementCatalog();
        var candidates = catalog.EvaluateRound(Round(scoreMs: 100));

        Assert.Contains(AchievementCatalog.SilverTierId, candidates);
    }

    [Fact]
    public async Task StoryMilestonesCountUniqueStagesInsteadOfReplays()
    {
        var repository = new InMemoryAchievementRepository(TimeProvider.System);
        AchievementRecording? replay = null;
        for (var index = 0; index < 10; index++)
        {
            replay = await repository.RecordRoundAsync(
                "player",
                Round(
                    scoreMs: 10,
                    gameMode: "story",
                    stageId: 101,
                    stageCleared: true,
                    stageStars: 3),
                [AchievementCatalog.FirstRoundId],
                CancellationToken.None);
        }

        Assert.DoesNotContain(
            replay!.NewlyUnlocked,
            unlocked => unlocked.Id is AchievementCatalog.StoryRunnerId or AchievementCatalog.StarCollectorId);

        AchievementRecording? tenthUnique = null;
        for (var stageId = 102; stageId <= 110; stageId++)
        {
            tenthUnique = await repository.RecordRoundAsync(
                "player",
                Round(
                    scoreMs: 10,
                    gameMode: "story",
                    stageId: stageId,
                    stageCleared: true,
                    stageStars: 3),
                [AchievementCatalog.FirstRoundId],
                CancellationToken.None);
        }

        Assert.Contains(
            tenthUnique!.NewlyUnlocked,
            unlocked => unlocked.Id == AchievementCatalog.StoryRunnerId);
        Assert.Contains(
            tenthUnique.NewlyUnlocked,
            unlocked => unlocked.Id == AchievementCatalog.StarCollectorId);
    }

    [Fact]
    public async Task PracticeDailyRoundsDoNotAdvanceRankingAchievement()
    {
        var repository = new InMemoryAchievementRepository(TimeProvider.System);
        for (var index = 0; index < 3; index++)
        {
            _ = await repository.RecordRoundAsync(
                "player",
                new AchievementRoundMetrics(
                    ScoreMs: 10,
                    ElapsedMs: 10_000,
                    GameMode: "daily",
                    StageId: null,
                    StageCleared: false,
                    GimmickType: DailyGimmickTypes.None,
                    StageStars: 0,
                    IsRankedAttempt: false),
                [AchievementCatalog.FirstRoundId],
                CancellationToken.None);
        }

        var profile = await repository.GetProfileAsync("player", CancellationToken.None);
        Assert.DoesNotContain(
            profile.Unlocked,
            unlocked => unlocked.Id == AchievementCatalog.RankingAceId);
    }

    private static AchievementRoundMetrics Round(
        double scoreMs,
        double elapsedMs = 10_000,
        string? gameMode = null,
        int? stageId = null,
        bool stageCleared = false,
        string? gimmickType = null,
        int stageStars = 0) =>
        new(scoreMs, elapsedMs, gameMode, stageId, stageCleared, gimmickType, stageStars);
}
