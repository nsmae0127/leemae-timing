using Timing.Contracts;
using Timing.Server.Game;
using Timing.Server.Progression;

namespace Timing.Server.Leaderboard;

public sealed class StageLeaderboardService(
    IStageProgressRepository progress, StageCatalog catalog, LeaderboardPayloadFactory payloadFactory)
{
    public async Task<LeaderboardPayload> CreateAsync(string userId, int offset, int limit, CancellationToken cancellationToken)
    {
        var page = await progress.GetLeaderboardAsync(userId, offset, limit + 1, cancellationToken);
        var entries = page.Entries.Take(limit).ToList();
        var payload = await payloadFactory.CreateAsync("stage", 0,
            entries.Select(entry => new LeaderboardEntry(entry.Rank, entry.UserId, 0, 0)).ToList(), userId, cancellationToken);
        for (var index = 0; index < entries.Count; index++)
        {
            payload.Entries[index].StageNumber = entries[index].HighestUnlockedStageId - catalog.FirstStageId + 1;
            payload.Entries[index].Tier = TimingTiers.Unranked;
        }
        payload.Offset = offset;
        payload.NextOffset = page.Entries.Count > limit ? offset + limit : null;
        payload.CurrentPlayerStageRank = page.PlayerRank;
        payload.CurrentPlayerStageNumber = page.PlayerHighestUnlockedStageId is { } stageId ? stageId - catalog.FirstStageId + 1 : 1;
        return payload;
    }
}
