using Timing.Contracts;

namespace Timing.Server.Tickets;

public interface IAdRewardVerifier
{
    ValueTask<AdRewardVerification> VerifyAsync(
        string userId,
        string dayId,
        ClaimAdRewardPayload claim,
        CancellationToken cancellationToken);
}

public sealed record AdRewardVerification(bool Succeeded, string? OperationId, bool Pending = false);
