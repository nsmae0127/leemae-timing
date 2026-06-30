using Timing.Contracts;

namespace Timing.Server.Achievements;

public sealed class AchievementProtocolMapper(AchievementCatalog achievementCatalog)
{
    public AchievementPayload ToPayload(UnlockedAchievement unlocked)
    {
        var definition = achievementCatalog.Get(unlocked.Id);
        return new AchievementPayload
        {
            Id = definition.Id,
            Title = definition.Title,
            Description = definition.Description,
            UnlockedAtUnixMs = unlocked.UnlockedAtUnixMs,
        };
    }

    public string? ResolveTitle(string? achievementId) =>
        achievementId is not null && achievementCatalog.TryGet(achievementId, out var definition)
            ? definition.Title
            : null;
}
