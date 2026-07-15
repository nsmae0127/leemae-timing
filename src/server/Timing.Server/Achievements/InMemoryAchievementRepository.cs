namespace Timing.Server.Achievements;

public sealed class InMemoryAchievementRepository(TimeProvider timeProvider) : IAchievementRepository
{
    private readonly object _lock = new();
    private readonly Dictionary<string, PlayerAchievements> _players = new(StringComparer.Ordinal);

    public Task<AchievementRecording> RecordRoundAsync(
        string userId,
        AchievementRoundMetrics metrics,
        IReadOnlyList<string> candidateAchievementIds,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var player = GetOrCreate(userId);
            player.Rounds++;
            var candidates = candidateAchievementIds.ToList();
            if (player.Rounds >= 10)
            {
                candidates.Add(AchievementCatalog.TenRoundsId);
            }

            if (player.Rounds >= 50)
            {
                candidates.Add(AchievementCatalog.FiftyRoundsId);
            }

            if (player.Rounds >= 100)
            {
                candidates.Add(AchievementCatalog.HundredRoundsId);
            }

            if (metrics.ScoreMs <= 100)
            {
                player.Precision100Rounds++;
                player.Precision100Streak++;
                if (player.Precision100Rounds >= 10)
                {
                    candidates.Add(AchievementCatalog.PrecisionApprenticeId);
                }

                if (player.Precision100Streak >= 5)
                {
                    candidates.Add(AchievementCatalog.SteadyStreakId);
                }
            }
            else
            {
                player.Precision100Streak = 0;
            }

            if (metrics.ScoreMs <= 50)
            {
                player.Precision50Rounds++;
                player.Precision50Streak++;
                if (player.Precision50Rounds >= 10)
                {
                    candidates.Add(AchievementCatalog.PrecisionMasterId);
                }

                if (player.Precision50Streak >= 3)
                {
                    candidates.Add(AchievementCatalog.GoldenStreakId);
                }
            }
            else
            {
                player.Precision50Streak = 0;
            }

            if (metrics.ScoreMs <= 10)
            {
                player.Precision10Rounds++;
                if (player.Precision10Rounds >= 5)
                {
                    candidates.Add(AchievementCatalog.StopwatchAvatarId);
                }
            }

            if (string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
                metrics.StageCleared &&
                metrics.StageId is { } clearedStageId &&
                player.ClearedStoryStageIds.Add(clearedStageId))
            {
                player.StoryClears++;
                if (player.StoryClears >= 10)
                {
                    candidates.Add(AchievementCatalog.StoryRunnerId);
                }
            }

            if (string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
                metrics.StageStars >= 3 &&
                metrics.StageId is { } threeStarStageId &&
                player.ThreeStarStoryStageIds.Add(threeStarStageId))
            {
                player.StoryThreeStars++;
                if (player.StoryThreeStars >= 10)
                {
                    candidates.Add(AchievementCatalog.StarCollectorId);
                }
            }

            if (string.Equals(metrics.GameMode, "daily", StringComparison.Ordinal) &&
                metrics.IsRankedAttempt &&
                metrics.ScoreMs <= 50)
            {
                player.Ranking50Rounds++;
                if (player.Ranking50Rounds >= 3)
                {
                    candidates.Add(AchievementCatalog.RankingAceId);
                }
            }

            if (string.Equals(metrics.GimmickType, "Blind", StringComparison.Ordinal) &&
                metrics.ScoreMs <= 50)
            {
                player.Blind50Rounds++;
                if (player.Blind50Rounds >= 3)
                {
                    candidates.Add(AchievementCatalog.BlindMasterId);
                }
            }

            if (metrics.ScoreMs >= 1000)
            {
                player.SlowRounds++;
                if (player.SlowRounds >= 10)
                {
                    candidates.Add(AchievementCatalog.PigeonId);
                }
            }

            var newlyUnlocked = new List<UnlockedAchievement>();
            foreach (var achievementId in candidates.Distinct(StringComparer.Ordinal))
            {
                if (player.Unlocked.ContainsKey(achievementId))
                {
                    continue;
                }

                var unlocked = new UnlockedAchievement(
                    achievementId,
                    timeProvider.GetUtcNow().ToUnixTimeMilliseconds());
                player.Unlocked[achievementId] = unlocked;
                newlyUnlocked.Add(unlocked);
            }

            return Task.FromResult(new AchievementRecording(player.Rounds, newlyUnlocked));
        }
    }

    public Task<AchievementProfile> GetProfileAsync(
        string userId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var player = GetOrCreate(userId);
            return Task.FromResult(new AchievementProfile(
                player.Rounds,
                player.Unlocked.Values.OrderBy(value => value.UnlockedAtUnixMs).ToList(),
                player.EquippedAchievementId));
        }
    }

    public Task<bool> EquipTitleAsync(
        string userId,
        string achievementId,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            var player = GetOrCreate(userId);
            if (!player.Unlocked.ContainsKey(achievementId))
            {
                return Task.FromResult(false);
            }

            player.EquippedAchievementId = achievementId;
            return Task.FromResult(true);
        }
    }

    public Task<IReadOnlyDictionary<string, string>> GetEquippedAchievementIdsAsync(
        IReadOnlyList<string> userIds,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        lock (_lock)
        {
            IReadOnlyDictionary<string, string> result = userIds
                .Where(userId => GetOrCreate(userId).EquippedAchievementId is not null)
                .ToDictionary(
                    userId => userId,
                    userId => GetOrCreate(userId).EquippedAchievementId!,
                    StringComparer.Ordinal);
            return Task.FromResult(result);
        }
    }

    private PlayerAchievements GetOrCreate(string userId)
    {
        if (!_players.TryGetValue(userId, out var player))
        {
            player = new PlayerAchievements();
            _players[userId] = player;
        }

        return player;
    }

    private sealed class PlayerAchievements
    {
        public int Rounds { get; set; }

        public int Precision100Rounds { get; set; }

        public int Precision50Rounds { get; set; }

        public int Precision10Rounds { get; set; }

        public int Precision100Streak { get; set; }

        public int Precision50Streak { get; set; }

        public int StoryClears { get; set; }

        public int StoryThreeStars { get; set; }

        public int Ranking50Rounds { get; set; }

        public int Blind50Rounds { get; set; }

        public int SlowRounds { get; set; }

        public HashSet<int> ClearedStoryStageIds { get; } = [];

        public HashSet<int> ThreeStarStoryStageIds { get; } = [];

        public Dictionary<string, UnlockedAchievement> Unlocked { get; } = new(StringComparer.Ordinal);

        public string? EquippedAchievementId { get; set; }
    }
}
