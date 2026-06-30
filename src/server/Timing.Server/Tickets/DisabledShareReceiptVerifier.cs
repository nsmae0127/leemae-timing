namespace Timing.Server.Tickets;

public sealed class DisabledShareReceiptVerifier : IShareReceiptVerifier
{
    public ValueTask<ShareReceiptVerification> VerifyAsync(
        string userId,
        string receiptToken,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return ValueTask.FromResult(new ShareReceiptVerification(false, null));
    }
}
