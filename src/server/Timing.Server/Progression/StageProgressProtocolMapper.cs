using Timing.Contracts;
using Timing.Server.Game;

namespace Timing.Server.Progression;

public sealed class StageProgressProtocolMapper(StageCatalog stageCatalog)
{
    public StageProgressPayload ToPayload(StageProgressProfile profile) =>
        new()
        {
            TotalStars = profile.TotalStars,
            HighestUnlockedStageId = stageCatalog.GetHighestUnlockedStageId(profile),
            Stages = profile.Stages
                .Select(stage => new StageProgressEntryPayload
                {
                    StageId = stage.StageId,
                    MaxStars = stage.MaxStars,
                    BestScoreMs = stage.BestScoreMs,
                })
                .ToList(),
        };
}
