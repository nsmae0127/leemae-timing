namespace Timing.Server.Leaderboard;

public sealed class DailyLeaderboardSettlementHostedService(
    DailyLeaderboardSettlementService settlementService,
    ILogger<DailyLeaderboardSettlementHostedService> logger) : BackgroundService
{
    private static readonly TimeSpan SettlementInterval = TimeSpan.FromMinutes(15);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await RunSettlementAsync(stoppingToken);

        try
        {
            using var timer = new PeriodicTimer(SettlementInterval);
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                await RunSettlementAsync(stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
    }

    private async Task RunSettlementAsync(CancellationToken stoppingToken)
    {
        try
        {
            await settlementService.SettlePreviousDaysAsync(stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Daily leaderboard settlement failed");
        }
    }
}
