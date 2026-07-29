using Microsoft.Extensions.Options;
using Timing.Server.Tickets;

namespace Timing.Server.Tests;

public sealed class PlayTicketFlowTests
{
    [Fact]
    public async Task TicketsResetByBusinessDayKey()
    {
        var repository = new FakePlayTicketRepository();

        for (var index = 0; index < 3; index++)
        {
            var result = await repository.ConsumeAsync("player", "20260621", CancellationToken.None);
            Assert.True(result.Consumed);
        }

        var exhausted = await repository.ConsumeAsync("player", "20260621", CancellationToken.None);
        var nextDay = await repository.GetStateAsync("player", "20260622", CancellationToken.None);

        Assert.False(exhausted.Consumed);
        Assert.Equal(3, nextDay.RemainingTickets);
    }

    [Fact]
    public async Task ShareRewardRequiresExhaustionAndIsIdempotent()
    {
        var repository = new FakePlayTicketRepository(
            maximumShareBonusTickets: 1);
        var beforeExhaustion = await repository.GrantShareBonusAsync(
            "player",
            "20260622",
            "receipt-1",
            1,
            CancellationToken.None);

        for (var index = 0; index < 3; index++)
        {
            _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);
        }

        var granted = await repository.GrantShareBonusAsync(
            "player",
            "20260622",
            "receipt-1",
            1,
            CancellationToken.None);
        var duplicate = await repository.GrantShareBonusAsync(
            "player",
            "20260622",
            "receipt-1",
            1,
            CancellationToken.None);
        var shareAttempt = await repository.ConsumeAsync(
            "player",
            "20260622",
            CancellationToken.None);
        var secondShare = await repository.GrantShareBonusAsync(
            "player",
            "20260622",
            "receipt-2",
            1,
            CancellationToken.None);

        Assert.Equal(ShareTicketGrantStatus.TicketsRemaining, beforeExhaustion.Status);
        Assert.Equal(ShareTicketGrantStatus.Granted, granted.Status);
        Assert.Equal(1, granted.RemainingTickets);
        Assert.Equal(1, granted.ShareBonusTicketsGrantedToday);
        Assert.Equal(ShareTicketGrantStatus.AlreadyClaimed, duplicate.Status);
        Assert.True(shareAttempt.IsRankedAttempt);
        Assert.Equal(ShareTicketGrantStatus.DailyLimitReached, secondShare.Status);
    }

    [Fact]
    public async Task ConcurrentShareClaimsGrantExactlyOneAtomicBatch()
    {
        var repository = new InMemoryPlayTicketRepository(Options.Create(new PlayTicketOptions
        {
            DailyBaseTickets = 1,
            MaximumShareBonusTickets = 5,
        }));
        _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);

        var grants = await Task.WhenAll(Enumerable.Range(0, 20).Select(index =>
            repository.GrantShareBonusAsync(
                "player",
                "20260622",
                $"operation-{index}",
                5,
                CancellationToken.None)));
        var state = await repository.GetStateAsync("player", "20260622", CancellationToken.None);

        Assert.Single(grants, grant => grant.Status == ShareTicketGrantStatus.Granted);
        Assert.Equal(5, state.RemainingTickets);
        Assert.Equal(5, state.ShareBonusTicketsGrantedToday);
        Assert.All(
            grants.Where(grant => grant.Status == ShareTicketGrantStatus.Granted),
            grant => Assert.Equal(5, grant.TicketsGranted));
    }

    [Fact]
    public async Task ShareBatchRetryReturnsOriginalGrantWithoutAddingTickets()
    {
        var repository = new InMemoryPlayTicketRepository(Options.Create(new PlayTicketOptions
        {
            DailyBaseTickets = 1,
            MaximumShareBonusTickets = 5,
        }));
        _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);

        var granted = await repository.GrantShareBonusAsync(
            "player",
            "20260622",
            "batch-operation",
            5,
            CancellationToken.None);
        _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);
        var duplicate = await repository.GrantShareBonusAsync(
            "player",
            "20260622",
            "batch-operation",
            1,
            CancellationToken.None);
        var state = await repository.GetStateAsync(
            "player",
            "20260622",
            CancellationToken.None);

        Assert.Equal(ShareTicketGrantStatus.Granted, granted.Status);
        Assert.Equal(5, granted.RemainingTickets);
        Assert.Equal(5, granted.TicketsGranted);
        Assert.Equal(ShareTicketGrantStatus.AlreadyClaimed, duplicate.Status);
        Assert.Equal(4, duplicate.RemainingTickets);
        Assert.Equal(5, duplicate.TicketsGranted);
        Assert.Equal(4, state.RemainingTickets);
        Assert.Equal(5, state.ShareBonusTicketsGrantedToday);
    }

    [Fact]
    public async Task ShareBatchThatExceedsRemainingDailyLimitIsRejectedAtomically()
    {
        var repository = new InMemoryPlayTicketRepository(Options.Create(new PlayTicketOptions
        {
            DailyBaseTickets = 1,
            MaximumShareBonusTickets = 5,
        }));
        _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);
        _ = await repository.GrantShareBonusAsync(
            "player",
            "20260622",
            "single-operation",
            2,
            CancellationToken.None);
        _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);
        _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);

        var rejected = await repository.GrantShareBonusAsync(
            "player",
            "20260622",
            "too-large-operation",
            4,
            CancellationToken.None);
        var state = await repository.GetStateAsync(
            "player",
            "20260622",
            CancellationToken.None);

        Assert.Equal(ShareTicketGrantStatus.DailyLimitReached, rejected.Status);
        Assert.Equal(0, rejected.TicketsGranted);
        Assert.Equal(0, state.RemainingTickets);
        Assert.Equal(2, state.ShareBonusTicketsGrantedToday);
    }

    [Fact]
    public async Task AdRewardRequiresExhaustionIsIdempotentAndStopsAtDailyLimit()
    {
        var repository = new FakePlayTicketRepository();
        var beforeExhaustion = await repository.GrantAdBonusAsync(
            "player",
            "20260622",
            "ad-operation-1",
            CancellationToken.None);

        for (var index = 0; index < 3; index++)
        {
            _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);
        }

        var granted = await repository.GrantAdBonusAsync(
            "player",
            "20260622",
            "ad-operation-1",
            CancellationToken.None);
        var duplicate = await repository.GrantAdBonusAsync(
            "player",
            "20260622",
            "ad-operation-1",
            CancellationToken.None);
        var adAttempt = await repository.ConsumeAsync(
            "player",
            "20260622",
            CancellationToken.None);
        var secondAd = await repository.GrantAdBonusAsync(
            "player",
            "20260622",
            "ad-operation-2",
            CancellationToken.None);
        _ = await repository.ConsumeAsync(
            "player",
            "20260622",
            CancellationToken.None);
        var thirdAd = await repository.GrantAdBonusAsync(
            "player",
            "20260622",
            "ad-operation-3",
            CancellationToken.None);

        Assert.Equal(AdTicketGrantStatus.TicketsRemaining, beforeExhaustion.Status);
        Assert.Equal(AdTicketGrantStatus.Granted, granted.Status);
        Assert.Equal(1, granted.RemainingTickets);
        Assert.Equal(1, granted.AdBonusTicketsGrantedToday);
        Assert.Equal(AdTicketGrantStatus.AlreadyClaimed, duplicate.Status);
        Assert.True(adAttempt.IsRankedAttempt);
        Assert.Equal(AdTicketGrantStatus.Granted, secondAd.Status);
        Assert.Equal(1, secondAd.RemainingTickets);
        Assert.Equal(2, secondAd.AdBonusTicketsGrantedToday);
        Assert.Equal(AdTicketGrantStatus.DailyLimitReached, thirdAd.Status);
        Assert.Equal(0, thirdAd.RemainingTickets);
        Assert.Equal(2, thirdAd.AdBonusTicketsGrantedToday);
    }

    [Fact]
    public async Task ShareKeepsItsDailyLimitWhileAdsCanRepeatWithinTheirLimit()
    {
        var repository = new FakePlayTicketRepository(
            maximumShareBonusTickets: 1);
        for (var index = 0; index < 3; index++)
        {
            _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);
        }

        var share = await repository.GrantShareBonusAsync(
            "player",
            "20260622",
            "share-operation-1",
            1,
            CancellationToken.None);
        _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);
        var ad = await repository.GrantAdBonusAsync(
            "player",
            "20260622",
            "ad-operation-1",
            CancellationToken.None);
        _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);

        var secondShare = await repository.GrantShareBonusAsync(
            "player",
            "20260622",
            "share-operation-2",
            1,
            CancellationToken.None);
        var secondAd = await repository.GrantAdBonusAsync(
            "player",
            "20260622",
            "ad-operation-2",
            CancellationToken.None);
        var state = await repository.GetStateAsync(
            "player",
            "20260622",
            CancellationToken.None);

        Assert.Equal(ShareTicketGrantStatus.Granted, share.Status);
        Assert.Equal(AdTicketGrantStatus.Granted, ad.Status);
        Assert.Equal(ShareTicketGrantStatus.DailyLimitReached, secondShare.Status);
        Assert.Equal(AdTicketGrantStatus.Granted, secondAd.Status);
        Assert.Equal(1, state.ShareBonusTicketsGrantedToday);
        Assert.Equal(2, state.AdBonusTicketsGrantedToday);
        Assert.Equal(1, state.RemainingTickets);
    }

    [Fact]
    public async Task ConcurrentAdClaimsGrantExactlyOneTicket()
    {
        var repository = new InMemoryPlayTicketRepository(Options.Create(new PlayTicketOptions
        {
            DailyBaseTickets = 1,
            MaximumShareBonusTickets = 1,
            MaximumAdBonusTickets = 0,
        }));
        _ = await repository.ConsumeAsync("player", "20260622", CancellationToken.None);

        var grants = await Task.WhenAll(Enumerable.Range(0, 20).Select(index =>
            repository.GrantAdBonusAsync(
                "player",
                "20260622",
                $"ad-operation-{index}",
                CancellationToken.None)));
        var state = await repository.GetStateAsync("player", "20260622", CancellationToken.None);

        Assert.Single(grants, grant => grant.Status == AdTicketGrantStatus.Granted);
        Assert.Equal(1, state.RemainingTickets);
        Assert.Equal(1, state.AdBonusTicketsGrantedToday);
    }

    [Fact]
    public async Task StarMilestoneRewardsAreGrantedOnceWhenThresholdsAreReached()
    {
        var repository = new FakePlayTicketRepository();
        var thresholds = new[] { 10, 20, 30 };

        var stage101 = await repository.GrantStageStarMilestoneBonusAsync(
            "player",
            "20260622",
            3,
            thresholds,
            CancellationToken.None);
        var stage102 = await repository.GrantStageStarMilestoneBonusAsync(
            "player",
            "20260622",
            6,
            thresholds,
            CancellationToken.None);
        var stage103 = await repository.GrantStageStarMilestoneBonusAsync(
            "player",
            "20260622",
            9,
            thresholds,
            CancellationToken.None);
        var stage104OneStar = await repository.GrantStageStarMilestoneBonusAsync(
            "player",
            "20260622",
            10,
            thresholds,
            CancellationToken.None);
        var stage104Duplicate = await repository.GrantStageStarMilestoneBonusAsync(
            "player",
            "20260622",
            10,
            thresholds,
            CancellationToken.None);
        var stage104Upgrade = await repository.GrantStageStarMilestoneBonusAsync(
            "player",
            "20260622",
            12,
            thresholds,
            CancellationToken.None);
        var stage105NextDay = await repository.GrantStageStarMilestoneBonusAsync(
            "player",
            "20260623",
            15,
            thresholds,
            CancellationToken.None);

        Assert.Equal(StageStarMilestoneTicketGrantStatus.NoMilestoneReached, stage101.Status);
        Assert.Equal(3, stage101.TotalStars);
        Assert.Equal(3, stage101.RemainingTickets);

        Assert.Equal(StageStarMilestoneTicketGrantStatus.NoMilestoneReached, stage102.Status);
        Assert.Equal(6, stage102.TotalStars);

        Assert.Equal(StageStarMilestoneTicketGrantStatus.NoMilestoneReached, stage103.Status);
        Assert.Equal(9, stage103.TotalStars);

        Assert.Equal(StageStarMilestoneTicketGrantStatus.Granted, stage104OneStar.Status);
        Assert.Equal(10, stage104OneStar.TotalStars);
        Assert.Equal(10, stage104OneStar.GrantedThreshold);
        Assert.Equal(4, stage104OneStar.RemainingTickets);

        Assert.Equal(StageStarMilestoneTicketGrantStatus.NoMilestoneReached, stage104Duplicate.Status);
        Assert.Equal(10, stage104Duplicate.TotalStars);
        Assert.Equal(4, stage104Duplicate.RemainingTickets);

        Assert.Equal(StageStarMilestoneTicketGrantStatus.NoMilestoneReached, stage104Upgrade.Status);
        Assert.Equal(12, stage104Upgrade.TotalStars);
        Assert.Equal(4, stage104Upgrade.RemainingTickets);

        Assert.Equal(StageStarMilestoneTicketGrantStatus.NoMilestoneReached, stage105NextDay.Status);
        Assert.Equal(15, stage105NextDay.TotalStars);
        Assert.Equal(3, stage105NextDay.RemainingTickets);
    }

    [Fact]
    public async Task MilestoneBonusAddsRankedAttempt()
    {
        var repository = new FakePlayTicketRepository();
        var grant = await repository.GrantStageStarMilestoneBonusAsync(
            "player",
            "20260622",
            10,
            [10, 20],
            CancellationToken.None);

        var attempts = new List<PlayTicketConsumption>();
        for (var index = 0; index < 4; index++)
        {
            attempts.Add(await repository.ConsumeAsync(
                "player",
                "20260622",
                CancellationToken.None));
        }

        Assert.Equal(StageStarMilestoneTicketGrantStatus.Granted, grant.Status);
        Assert.Equal(4, grant.RemainingTickets);
        Assert.Equal(4, attempts.Count(attempt => attempt.IsRankedAttempt));
        Assert.True(attempts[^1].IsRankedAttempt);
        Assert.Equal(0, attempts[^1].RemainingTickets);
    }
}
