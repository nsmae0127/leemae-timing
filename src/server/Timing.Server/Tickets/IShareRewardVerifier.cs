using Timing.Contracts;

namespace Timing.Server.Tickets;

public interface IShareRewardVerifier
{
    ValueTask<ShareRewardVerification> VerifyAsync(
        string userId,
        string dayId,
        ClaimShareRewardPayload claim,
        CancellationToken cancellationToken);
}

public sealed record ShareRewardVerification(
    bool Succeeded,
    string? OperationId,
    int TicketCount);
