namespace Timing.Server.Progression;

public sealed class StageProgressOptions
{
    public const string SectionName = "StageProgress";

    public string KeyPrefix { get; set; } = "timing:stage-progress:v1";
}
