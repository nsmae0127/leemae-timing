using System.Text.Json;

namespace Timing.Server.Game;

public sealed class StageCatalog
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private readonly IReadOnlyDictionary<int, StageTimingDefinition> _stages;

    public StageCatalog(IWebHostEnvironment environment, ILogger<StageCatalog> logger)
    {
        _stages = LoadStages(environment.ContentRootPath, logger);
    }

    public bool TryGet(int stageId, out StageTimingDefinition definition) =>
        _stages.TryGetValue(stageId, out definition!);

    public int TotalPossibleStars => _stages.Count * 3;

    public IReadOnlyList<int> OrderedStageIds => _stages.Keys.Order().ToArray();

    public int FirstStageId => OrderedStageIds[0];

    public bool IsUnlocked(int stageId, Progression.StageProgressProfile progress)
    {
        var orderedStageIds = OrderedStageIds;
        var stageIndex = Array.IndexOf(orderedStageIds.ToArray(), stageId);
        if (stageIndex < 0)
        {
            return false;
        }

        if (stageIndex == 0)
        {
            return true;
        }

        var prerequisiteStageId = orderedStageIds[stageIndex - 1];
        return progress.Stages.Any(stage =>
            stage.StageId == prerequisiteStageId && stage.MaxStars > 0);
    }

    public int GetHighestUnlockedStageId(Progression.StageProgressProfile progress)
    {
        var highestUnlocked = FirstStageId;
        foreach (var stageId in OrderedStageIds)
        {
            if (!IsUnlocked(stageId, progress))
            {
                break;
            }

            highestUnlocked = stageId;
        }

        return highestUnlocked;
    }

    private static IReadOnlyDictionary<int, StageTimingDefinition> LoadStages(
        string contentRootPath,
        ILogger logger)
    {
        var candidatePaths = new[]
        {
            Path.Combine(contentRootPath, "data", "stages.json"),
            Path.Combine(AppContext.BaseDirectory, "data", "stages.json"),
            Path.GetFullPath(Path.Combine(
                contentRootPath,
                "..",
                "..",
                "client",
                "public",
                "data",
                "stages.json")),
        };

        var path = candidatePaths.FirstOrDefault(File.Exists) ??
            throw new FileNotFoundException(
                "Could not find stages.json for server-side timing validation.",
                candidatePaths[0]);

        using var stream = File.OpenRead(path);
        var document = JsonSerializer.Deserialize<StageCatalogDocument>(stream, JsonOptions) ??
            throw new InvalidOperationException("stages.json is empty or invalid.");

        var stages = new Dictionary<int, StageTimingDefinition>();
        foreach (var world in document.Worlds)
        {
            foreach (var stage in world.Stages)
            {
                if (stage.StageId <= 0 ||
                    stage.TargetDurationMs <= 0 ||
                    stage.BlindStartMs < 0 ||
                    stage.BlindStartMs > stage.TargetDurationMs ||
                    stage.ToleranceStar1Ms <= 0 ||
                    stage.ToleranceStar2Ms <= 0 ||
                    stage.ToleranceStar3Ms <= 0 ||
                    stage.ToleranceStar3Ms > stage.ToleranceStar2Ms ||
                    stage.ToleranceStar2Ms > stage.ToleranceStar1Ms ||
                    string.IsNullOrWhiteSpace(stage.GimmickType))
                {
                    throw new InvalidOperationException(
                        $"Invalid stage timing data for stage {stage.StageId}.");
                }

                var definition = new StageTimingDefinition(
                    stage.StageId,
                    stage.TargetDurationMs,
                    stage.BlindStartMs,
                    stage.ToleranceStar1Ms,
                    stage.ToleranceStar2Ms,
                    stage.ToleranceStar3Ms,
                    stage.GimmickType);
                if (!stages.TryAdd(stage.StageId, definition))
                {
                    throw new InvalidOperationException(
                        $"Duplicate stage ID {stage.StageId} in stages.json.");
                }
            }
        }

        if (stages.Count == 0)
        {
            throw new InvalidOperationException("stages.json must contain at least one stage.");
        }

        var orderedStageIds = stages.Keys.Order().ToArray();
        for (var index = 1; index < orderedStageIds.Length; index++)
        {
            if (orderedStageIds[index] != orderedStageIds[index - 1] + 1)
            {
                throw new InvalidOperationException(
                    $"Stage IDs must be sequential. Found {orderedStageIds[index - 1]} followed by {orderedStageIds[index]}.");
            }
        }

        logger.LogInformation("Loaded {StageCount} stages from {StageCatalogPath}", stages.Count, path);
        return stages;
    }

    private sealed class StageCatalogDocument
    {
        public List<StageWorldDocument> Worlds { get; set; } = [];
    }

    private sealed class StageWorldDocument
    {
        public List<StageDocument> Stages { get; set; } = [];
    }

    private sealed class StageDocument
    {
        public int StageId { get; set; }

        public int TargetDurationMs { get; set; }

        public int BlindStartMs { get; set; }

        public int ToleranceStar1Ms { get; set; }

        public int ToleranceStar2Ms { get; set; }

        public int ToleranceStar3Ms { get; set; }

        public string GimmickType { get; set; } = "None";
    }
}

public sealed record StageTimingDefinition(
    int StageId,
    int TargetDurationMs,
    int BlindStartMs,
    int ToleranceStar1Ms,
    int ToleranceStar2Ms,
    int ToleranceStar3Ms,
    string GimmickType);
