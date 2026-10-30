using Microsoft.Extensions.Options;
using Timing.Server.Authentication;

namespace Timing.Server.Progression;

// Complete the existing-record backfill before the new iOS server becomes ready.
public sealed class StageLeaderboardWarmup(IStageProgressRepository progress, IOptions<AuthenticationOptions> auth) : IHostedService
{
    public Task StartAsync(CancellationToken cancellationToken) => auth.Value.IsAppleMode()
        ? progress.InitializeLeaderboardAsync(cancellationToken) : Task.CompletedTask;
    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
