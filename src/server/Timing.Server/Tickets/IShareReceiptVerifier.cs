namespace Timing.Server.Tickets;

public interface IShareReceiptVerifier
{
    ValueTask<ShareReceiptVerification> VerifyAsync(
        string userId,
        string receiptToken,
        CancellationToken cancellationToken);
}

public sealed record ShareReceiptVerification(bool Succeeded, string? ReceiptId);

