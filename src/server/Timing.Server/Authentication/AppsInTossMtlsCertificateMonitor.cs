namespace Timing.Server.Authentication;

public sealed class AppsInTossMtlsCertificateMonitor(
    AppsInTossMtlsCertificate certificate,
    TimeProvider timeProvider,
    ILogger<AppsInTossMtlsCertificateMonitor> logger) : BackgroundService
{
    private static readonly TimeSpan CheckInterval = TimeSpan.FromDays(1);
    private static readonly TimeSpan WarningWindow = TimeSpan.FromDays(30);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!certificate.Enabled)
        {
            return;
        }

        using var timer = new PeriodicTimer(CheckInterval, timeProvider);
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            LogWhenRotationIsRequired();
        }
    }

    private void LogWhenRotationIsRequired()
    {
        if (certificate.NotAfterUtc is not { } expiresAtUtc)
        {
            return;
        }

        var remaining = expiresAtUtc - timeProvider.GetUtcNow();
        if (remaining <= TimeSpan.Zero)
        {
            logger.LogError(
                "The Apps in Toss mTLS certificate expired at {ExpiresAtUtc}",
                expiresAtUtc);
        }
        else if (remaining <= WarningWindow)
        {
            logger.LogWarning(
                "The Apps in Toss mTLS certificate expires at {ExpiresAtUtc}; rotate it now",
                expiresAtUtc);
        }
    }
}
