using Microsoft.Extensions.Options;
using Timing.Contracts;
using Timing.Server.Tickets;

namespace Timing.Server.Tests;

public sealed class ShareRewardVerifierTests
{
    private const string ModuleId = "5cf78f1c-d0ab-45c3-a9b4-60b1069defdd";
    private const string ClaimId = "0123456789abcdef0123456789abcdef";

    [Fact]
    public async Task ContactsViralVerifierAcceptsOnlyTheConfiguredConsoleReward()
    {
        var verifier = CreateVerifier();
        var result = await verifier.VerifyAsync(
            "toss-user-1",
            "20260719",
            CreateContactsViralClaim(),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.Equal($"contacts-viral:{ModuleId}:{ClaimId}", result.OperationId);
        Assert.Equal(1, result.TicketCount);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    [InlineData(4)]
    [InlineData(5)]
    public async Task ContactsViralVerifierAcceptsOneThroughFiveRecipientRewards(int rewardAmount)
    {
        var verifier = CreateVerifier();
        var claim = CreateContactsViralClaim();
        claim.RewardAmount = rewardAmount;

        var result = await verifier.VerifyAsync(
            "toss-user-1",
            "20260719",
            claim,
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.Equal(rewardAmount, result.TicketCount);
    }

    [Theory]
    [InlineData("source")]
    [InlineData("amount")]
    [InlineData("unit")]
    [InlineData("day")]
    [InlineData("claimId")]
    [InlineData("receipt")]
    public async Task ContactsViralVerifierRejectsMismatchedOrDevelopmentClaims(string field)
    {
        var verifier = CreateVerifier();
        var claim = CreateContactsViralClaim();
        switch (field)
        {
            case "source": claim.Source = "development"; break;
            case "amount": claim.RewardAmount = 6; break;
            case "unit": claim.RewardUnit = "티켓"; break;
            case "day": claim.DayId = "20260718"; break;
            case "claimId": claim.ClaimId = "not-a-claim"; break;
            case "receipt": claim.ReceiptToken = "dev-share:forged-0001"; break;
        }

        var result = await verifier.VerifyAsync(
            "toss-user-1",
            "20260719",
            claim,
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Null(result.OperationId);
        Assert.Equal(0, result.TicketCount);
    }

    [Fact]
    public async Task ContactsViralVerifierFailsClosedWhenFeatureIsDisabled()
    {
        var verifier = CreateVerifier(enabled: false);
        var result = await verifier.VerifyAsync(
            "toss-user-1",
            "20260719",
            CreateContactsViralClaim(),
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Null(result.OperationId);
        Assert.Equal(0, result.TicketCount);
    }

    [Fact]
    public async Task DevelopmentVerifierDoesNotAcceptContactsViralClaims()
    {
        var verifier = new DevelopmentShareRewardVerifier();
        var result = await verifier.VerifyAsync(
            "dev-user",
            "20260719",
            CreateContactsViralClaim(),
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Null(result.OperationId);
        Assert.Equal(0, result.TicketCount);
    }

    [Fact]
    public async Task DevelopmentVerifierAcceptsUpToFiveTicketsPerBatch()
    {
        var verifier = new DevelopmentShareRewardVerifier();
        var fiveTicketClaim = new ClaimShareRewardPayload
        {
            ReceiptToken = "dev-share:receipt-0005",
            RewardAmount = 5,
        };
        var excessiveClaim = new ClaimShareRewardPayload
        {
            ReceiptToken = "dev-share:receipt-0006",
            RewardAmount = 6,
        };

        var accepted = await verifier.VerifyAsync(
            "dev-user",
            "20260719",
            fiveTicketClaim,
            CancellationToken.None);
        var rejected = await verifier.VerifyAsync(
            "dev-user",
            "20260719",
            excessiveClaim,
            CancellationToken.None);

        Assert.True(accepted.Succeeded);
        Assert.Equal(5, accepted.TicketCount);
        Assert.False(rejected.Succeeded);
        Assert.Equal(0, rejected.TicketCount);
    }

    [Fact]
    public async Task DevelopmentVerifierRejectsANullReceiptWithoutThrowing()
    {
        var verifier = new DevelopmentShareRewardVerifier();
        var result = await verifier.VerifyAsync(
            "dev-user",
            "20260719",
            new ClaimShareRewardPayload
            {
                Source = "development",
                DayId = "20260719",
                ReceiptToken = null!,
            },
            CancellationToken.None);

        Assert.False(result.Succeeded);
    }

    [Theory]
    [InlineData("", 1, "랭킹 티켓", false, true)]
    [InlineData(ModuleId, 1, "랭킹 티켓", true, true)]
    [InlineData("not-a-uuid", 1, "랭킹 티켓", true, false)]
    [InlineData("11111111-1111-4111-8111-111111111111", 1, "랭킹 티켓", true, false)]
    [InlineData(ModuleId, 2, "랭킹 티켓", true, false)]
    [InlineData(ModuleId, 1, "티켓", true, false)]
    public void EnabledConfigurationMustMatchTheRegisteredReward(
        string moduleId,
        int rewardAmount,
        string rewardUnit,
        bool enabled,
        bool expectedSucceeded)
    {
        var result = new ContactsViralRewardOptionsValidator().Validate(
            null,
            new ContactsViralRewardOptions
            {
                Enabled = enabled,
                ModuleId = moduleId,
                RewardAmount = rewardAmount,
                RewardUnit = rewardUnit,
            });

        Assert.Equal(expectedSucceeded, result.Succeeded);
    }

    private static ContactsViralShareRewardVerifier CreateVerifier(bool enabled = true) =>
        new(Options.Create(new ContactsViralRewardOptions
        {
            Enabled = enabled,
            ModuleId = ModuleId,
            RewardAmount = 1,
            RewardUnit = "랭킹 티켓",
        }));

    private static ClaimShareRewardPayload CreateContactsViralClaim() =>
        new()
        {
            Source = "contactsViral",
            DayId = "20260719",
            ClaimId = ClaimId,
            ReceiptToken = $"contacts-viral:{ClaimId}",
            RewardAmount = 1,
            RewardUnit = "랭킹 티켓",
        };
}
