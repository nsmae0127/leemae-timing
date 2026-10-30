using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Options;
using Timing.Contracts;
using Timing.Server.Authentication;
using Timing.Server.Progression;

namespace Timing.Server.Tickets;

public sealed class IosShareRewardOptions
{
    public bool Enabled { get; set; }
}

// iOS reports completion locally, not a signed proof of delivery to a recipient.
// A server-issued receipt binds that report to one account/day; the ticket
// repository atomically enforces exhaustion, deduplication and the daily limit.
public sealed class IosShareRewardVerifier(
    IDataProtectionProvider protection,
    AppleSessionStore store,
    IOptions<IosShareRewardOptions> options,
    IOptions<PlayTicketOptions> tickets,
    GameCalendar calendar,
    TimeProvider clock) : IShareRewardVerifier
{
    private readonly IDataProtector protector = protection.CreateProtector("Timing.iOS.ShareReward.v1");
    private sealed record Receipt(string UserId, string DayId, string ClaimId, string Generation, long ExpiresAtUnixMs);

    public bool Enabled => options.Value.Enabled && tickets.Value.MaximumShareBonusTickets > 0;

    public async Task<ClaimShareRewardPayload?> CreateOpportunityAsync(string userId, CancellationToken ct)
    {
        if (!Enabled || !userId.StartsWith("apple-user-", StringComparison.Ordinal) ||
            await store.GetAsync("deleting:" + userId, ct) is not null) return null;
        var receipt = new Receipt(userId, calendar.GetCurrent().DayId, Guid.NewGuid().ToString("N"),
            await store.GetAsync("generation:" + userId, ct) ?? "0", clock.GetUtcNow().AddHours(24).ToUnixTimeMilliseconds());
        return new()
        {
            Source = "iosShare", DayId = receipt.DayId, ClaimId = receipt.ClaimId,
            ReceiptToken = protector.Protect(JsonSerializer.Serialize(receipt)),
            RewardAmount = 1, RewardUnit = "랭킹 티켓",
        };
    }

    public async ValueTask<ShareRewardVerification> VerifyAsync(
        string userId, string dayId, ClaimShareRewardPayload claim, CancellationToken cancellationToken)
    {
        if (!Enabled || claim.Source != "iosShare" || claim.DayId != dayId ||
            claim.RewardAmount != 1 || claim.RewardUnit != "랭킹 티켓" ||
            claim.ClaimId is not { Length: 32 } || !claim.ClaimId.All(char.IsAsciiHexDigit) ||
            claim.ReceiptToken is not { Length: > 0 and <= 2048 }) return new(false, null, 0);
        Receipt? receipt;
        try { receipt = JsonSerializer.Deserialize<Receipt>(protector.Unprotect(claim.ReceiptToken)); }
        catch (Exception error) when (error is CryptographicException or JsonException) { return new(false, null, 0); }
        if (receipt is null || receipt.UserId != userId || receipt.DayId != dayId || receipt.ClaimId != claim.ClaimId ||
            receipt.ExpiresAtUnixMs <= clock.GetUtcNow().ToUnixTimeMilliseconds() ||
            await store.GetAsync("deleting:" + userId, cancellationToken) is not null ||
            receipt.Generation != (await store.GetAsync("generation:" + userId, cancellationToken) ?? "0"))
            return new(false, null, 0);
        return new(true, "ios-share:" + receipt.ClaimId, 1);
    }
}
