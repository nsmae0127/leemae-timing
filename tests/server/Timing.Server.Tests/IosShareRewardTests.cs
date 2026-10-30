using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Options;
using Timing.Server.Authentication;
using Timing.Server.Progression;
using Timing.Server.Tickets;

namespace Timing.Server.Tests;

public sealed class IosShareRewardTests
{
    private readonly ManualTimeProvider clock = new(new DateTimeOffset(2026, 10, 24, 1, 0, 0, TimeSpan.Zero));
    private readonly IosShareRewardOptions settings = new() { Enabled = true };
    private readonly PlayTicketOptions ticketSettings = new() { DailyBaseTickets = 0, MaximumShareBonusTickets = 5 };

    private IosShareRewardVerifier Create(AppleSessionStore store) => new(new EphemeralDataProtectionProvider(), store,
        Options.Create(settings), Options.Create(ticketSettings), new GameCalendar(clock, Options.Create(new GameCalendarOptions())), clock);

    [Fact]
    public async Task SignedReceiptRejectsTamperingDifferentAccountsDaysAndAmounts()
    {
        var verifier = Create(AppleAuthenticationTests.CreateMemoryStore(clock));
        var claim = (await verifier.CreateOpportunityAsync("apple-user-one", default))!;
        var accepted = await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default);
        Assert.True(accepted.Succeeded);
        Assert.Equal(1, accepted.TicketCount);
        Assert.False((await verifier.VerifyAsync("apple-user-two", claim.DayId, claim, default)).Succeeded);
        Assert.False((await verifier.VerifyAsync("apple-user-one", "20261025", claim, default)).Succeeded);
        claim.RewardAmount = 5;
        Assert.False((await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default)).Succeeded);
        claim.RewardAmount = 1;
        claim.Source = "contactsViral";
        Assert.False((await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default)).Succeeded);
        claim.Source = "iosShare";
        var original = claim.ReceiptToken;
        claim.ReceiptToken = original[..30] + (original[30] == 'a' ? 'b' : 'a') + original[31..];
        Assert.False((await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default)).Succeeded);
        claim.ReceiptToken = original;
        claim.ClaimId = Guid.NewGuid().ToString("N");
        Assert.False((await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default)).Succeeded);
    }

    [Fact]
    public async Task DeletedAccountsExpiredReceiptsAndDisabledRewardsAreRejected()
    {
        var store = AppleAuthenticationTests.CreateMemoryStore(clock);
        var verifier = Create(store);
        var claim = (await verifier.CreateOpportunityAsync("apple-user-one", default))!;
        await store.BeginDeletionAsync("apple-user-one", "job", default);
        Assert.Null(await verifier.CreateOpportunityAsync("apple-user-one", default));
        Assert.False((await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default)).Succeeded);
        await store.CompleteDeletionAsync("apple-user-one", default);
        Assert.False((await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default)).Succeeded);
        var current = (await verifier.CreateOpportunityAsync("apple-user-one", default))!;
        clock.Advance(TimeSpan.FromHours(24));
        Assert.False((await verifier.VerifyAsync("apple-user-one", current.DayId, current, default)).Succeeded);
        settings.Enabled = false;
        Assert.Null(await verifier.CreateOpportunityAsync("apple-user-one", default));
        settings.Enabled = true;
        ticketSettings.MaximumShareBonusTickets = 0;
        Assert.False(verifier.Enabled);
        Assert.Null(await verifier.CreateOpportunityAsync("apple-user-one", default));
        Assert.Null(await verifier.CreateOpportunityAsync("toss-user-one", default));
    }

    [Fact]
    public async Task RetriedReceiptGrantsOnceAndFiveIndependentSharesReachDailyLimit()
    {
        var verifier = Create(AppleAuthenticationTests.CreateMemoryStore(clock));
        var repository = new InMemoryPlayTicketRepository(Options.Create(ticketSettings));
        for (var i = 0; i < 6; i++)
        {
            var claim = (await verifier.CreateOpportunityAsync("apple-user-one", default))!;
            var verified = await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default);
            var attempts = await Task.WhenAll(Enumerable.Range(0, 10).Select(_ =>
                repository.GrantShareBonusAsync("apple-user-one", claim.DayId, verified.OperationId!, verified.TicketCount, default)));
            if (i < 5)
            {
                Assert.Single(attempts, result => result.Status == ShareTicketGrantStatus.Granted);
                Assert.Equal(9, attempts.Count(result => result.Status == ShareTicketGrantStatus.AlreadyClaimed));
                Assert.All(attempts, result => Assert.Equal(1, result.RemainingTickets));
                var consume = await repository.ConsumeAsync("apple-user-one", claim.DayId, default);
                Assert.True(consume.IsRankedAttempt);
            }
            else Assert.All(attempts, result => Assert.Equal(ShareTicketGrantStatus.DailyLimitReached, result.Status));
        }
    }
}
