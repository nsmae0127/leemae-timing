namespace Timing.Server.Observability;

public sealed class NoopGameAnalyticsRecorder : IGameAnalyticsRecorder
{
    public void AuthenticationSucceeded(string dayId, string userId)
    {
    }

    public void AuthenticationFailed(string dayId, string reason)
    {
    }

    public void RoundStarted(GameAnalyticsRoundStartedRecord record)
    {
    }

    public void RoundCompleted(GameAnalyticsRoundCompletedRecord record)
    {
    }

    public void RoundEnriched(GameAnalyticsRoundEnrichedRecord record)
    {
    }

    public void ProgressSnapshot(GameAnalyticsProgressSnapshotRecord record)
    {
    }

    public void ShareRewardClaim(string dayId, string status, int ticketsGranted = 0)
    {
    }

    public void AdRewardClaim(string dayId, string status)
    {
    }
}
