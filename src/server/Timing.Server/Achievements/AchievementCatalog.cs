namespace Timing.Server.Achievements;

public sealed class AchievementCatalog
{
    public const string FirstRoundId = "firstRound";
    public const string PerfectZeroId = "perfectZero";
    public const string MiracleId = "miracle001";
    public const string HumanStopwatchId = "humanStopwatch";
    public const string NearMissId = "nearMiss";
    public const string SilverTierId = "silverTier";
    public const string PrecisionApprenticeId = "precisionApprentice";
    public const string PrecisionMasterId = "precisionMaster";
    public const string StopwatchAvatarId = "stopwatchAvatar";
    public const string SteadyStreakId = "steadyStreak";
    public const string GoldenStreakId = "goldenStreak";
    public const string Metronome100Id = "metronome100";
    public const string TenRoundsId = "tenRounds";
    public const string FiftyRoundsId = "fiftyRounds";
    public const string HundredRoundsId = "hundredRounds";
    public const string Darkness110Id = "darkness110";
    public const string Ghost120Id = "ghost120";
    public const string Grandmaster130Id = "grandmaster130";
    public const string RiftWitness131Id = "riftWitness131";
    public const string FrozenWorld135Id = "frozenWorld135";
    public const string RiftMaster140Id = "riftMaster140";
    public const string RiftPerfect140Id = "riftPerfect140";
    public const string StoryRunnerId = "storyRunner";
    public const string StarCollectorId = "starCollector";
    public const string RankingAceId = "rankingAce";
    public const string BlindStarterId = "blindStarter";
    public const string BlindMasterId = "blindMaster";
    public const string ShakeMasterId = "shakeMaster";
    public const string GlitchReaderId = "glitchReader";
    public const string GhostConductorId = "ghostConductor";
    public const string PulseKeeperId = "pulseKeeper";
    public const string ComplexBreakerId = "complexBreaker";
    public const string PigeonId = "pigeon";
    public const string Lucky777Id = "lucky777";

    private const int FirstBossStageId = 105;
    private const int SecondBossStageId = 110;
    private const int ThirdBossStageId = 120;
    private const int ThirdWorldBossStageId = 130;
    private const int FourthWorldEntryStageId = 131;
    private const int FourthWorldMidBossStageId = 135;
    private const int FourthWorldBossStageId = 140;

    private static readonly IReadOnlyDictionary<string, AchievementDefinition> Definitions =
        new Dictionary<string, AchievementDefinition>(StringComparer.Ordinal)
        {
            [FirstRoundId] = new(FirstRoundId, "첫 발걸음", "첫 번째 타이밍 도전을 완료했어요."),
            [TenRoundsId] = new(TenRoundsId, "시간 여행자", "누적 10번의 도전을 완료했어요."),
            [FiftyRoundsId] = new(FiftyRoundsId, "초침 수련자", "누적 50번의 도전을 완료했어요."),
            [HundredRoundsId] = new(HundredRoundsId, "시간 탐구자", "누적 100번의 도전을 완료했어요."),
            [SilverTierId] = new(SilverTierId, "은빛 초침", "목표와의 오차를 100ms 이내로 기록했어요."),
            [NearMissId] = new(NearMissId, "황금빛 조율자", "목표와의 오차를 50ms 이내로 기록했어요."),
            [HumanStopwatchId] = new(HumanStopwatchId, "신의 경지", "목표와의 오차를 10ms 이내로 기록했어요."),
            [MiracleId] = new(MiracleId, "0.001초의 기적", "목표와의 오차를 1ms 이내로 기록했어요."),
            [PerfectZeroId] = new(PerfectZeroId, "무오차의 순간", "목표와의 오차를 0.5ms 이내로 기록했어요."),
            [PrecisionApprenticeId] = new(PrecisionApprenticeId, "정밀 입문자", "오차 100ms 이하 기록을 10회 누적했어요."),
            [PrecisionMasterId] = new(PrecisionMasterId, "정밀의 달인", "오차 50ms 이하 기록을 10회 누적했어요."),
            [StopwatchAvatarId] = new(StopwatchAvatarId, "초시계의 화신", "오차 10ms 이하 기록을 5회 누적했어요."),
            [SteadyStreakId] = new(SteadyStreakId, "흔들림 없는 손", "오차 100ms 이하 기록을 5회 연속 달성했어요."),
            [GoldenStreakId] = new(GoldenStreakId, "금빛 연속 박자", "오차 50ms 이하 기록을 3회 연속 달성했어요."),
            [Metronome100Id] = new(Metronome100Id, "인간 메트로놈", "첫 보스 관문을 클리어했어요."),
            [Darkness110Id] = new(Darkness110Id, "어둠의 지배자", "110 스테이지를 클리어했어요."),
            [Ghost120Id] = new(Ghost120Id, "유령 박자", "120 스테이지를 클리어했어요."),
            [Grandmaster130Id] = new(Grandmaster130Id, "시간의 지배자", "월드 3의 최종 관문을 클리어했어요."),
            [RiftWitness131Id] = new(RiftWitness131Id, "균열의 목격자", "시간의 균열에 첫발을 내디뎠어요."),
            [FrozenWorld135Id] = new(FrozenWorld135Id, "멈춘 세계의 생존자", "135 스테이지의 완전 암전을 넘어섰어요."),
            [RiftMaster140Id] = new(RiftMaster140Id, "시공의 지배자", "140 스테이지를 클리어해 시간의 균열을 정복했어요."),
            [RiftPerfect140Id] = new(RiftPerfect140Id, "초월의 조율자", "140 스테이지를 별 3개로 클리어했어요."),
            [StoryRunnerId] = new(StoryRunnerId, "스테이지 러너", "스토리 스테이지를 10개 클리어했어요."),
            [StarCollectorId] = new(StarCollectorId, "별 수집가", "스테이지 별 3개 클리어를 10회 달성했어요."),
            [RankingAceId] = new(RankingAceId, "랭킹전 에이스", "랭킹전에서 오차 50ms 이하 기록을 3회 누적했어요."),
            [BlindStarterId] = new(BlindStarterId, "블라인드 입문자", "블라인드 기믹에서 오차 100ms 이하를 기록했어요."),
            [BlindMasterId] = new(BlindMasterId, "암전의 감각", "블라인드 기믹에서 오차 50ms 이하 기록을 3회 누적했어요."),
            [ShakeMasterId] = new(ShakeMasterId, "흔들림 파훼자", "흔들림 기믹에서 오차 80ms 이하를 기록했어요."),
            [GlitchReaderId] = new(GlitchReaderId, "글리치 해독가", "글리치 기믹에서 오차 80ms 이하를 기록했어요."),
            [GhostConductorId] = new(GhostConductorId, "잔상의 지휘자", "잔상 기믹에서 오차 80ms 이하를 기록했어요."),
            [PulseKeeperId] = new(PulseKeeperId, "맥동 조율사", "맥동 기믹에서 오차 80ms 이하를 기록했어요."),
            [ComplexBreakerId] = new(ComplexBreakerId, "복합 기믹 브레이커", "복합 글리치 기믹에서 오차 100ms 이하를 기록했어요."),
            [PigeonId] = new(PigeonId, "삐끗한 타이머", "오차 1000ms 이상 기록을 10회 누적했어요."),
            [Lucky777Id] = new(Lucky777Id, "럭키 세븐", "결과 시간이 x.777초로 끝났어요."),
        };

    public AchievementDefinition Get(string id) => Definitions[id];

    public bool TryGet(string id, out AchievementDefinition definition) =>
        Definitions.TryGetValue(id, out definition!);

    public IReadOnlyList<string> EvaluateRound(AchievementRoundMetrics metrics)
    {
        var candidates = new List<string> { FirstRoundId };
        if (metrics.ScoreMs <= 0.5)
        {
            candidates.Add(PerfectZeroId);
        }

        if (metrics.ScoreMs <= 1)
        {
            candidates.Add(MiracleId);
        }

        if (metrics.ScoreMs <= 10)
        {
            candidates.Add(HumanStopwatchId);
        }

        if (metrics.ScoreMs <= 50)
        {
            candidates.Add(NearMissId);
        }

        if (metrics.ScoreMs <= 100)
        {
            candidates.Add(SilverTierId);
        }

        if (metrics.StageCleared &&
            string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
            metrics.StageId is >= FirstBossStageId)
        {
            candidates.Add(Metronome100Id);
        }

        if (metrics.StageCleared &&
            string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
            metrics.StageId is >= SecondBossStageId)
        {
            candidates.Add(Darkness110Id);
        }

        if (metrics.StageCleared &&
            string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
            metrics.StageId is >= ThirdBossStageId)
        {
            candidates.Add(Ghost120Id);
        }

        if (metrics.StageCleared &&
            string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
            metrics.StageId is >= ThirdWorldBossStageId)
        {
            candidates.Add(Grandmaster130Id);
        }

        if (metrics.StageCleared &&
            string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
            metrics.StageId is >= FourthWorldEntryStageId)
        {
            candidates.Add(RiftWitness131Id);
        }

        if (metrics.StageCleared &&
            string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
            metrics.StageId is >= FourthWorldMidBossStageId)
        {
            candidates.Add(FrozenWorld135Id);
        }

        if (metrics.StageCleared &&
            string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
            metrics.StageId is >= FourthWorldBossStageId)
        {
            candidates.Add(RiftMaster140Id);
        }

        if (metrics.StageCleared &&
            string.Equals(metrics.GameMode, "story", StringComparison.Ordinal) &&
            metrics.StageId is FourthWorldBossStageId &&
            metrics.StageStars >= 3)
        {
            candidates.Add(RiftPerfect140Id);
        }

        if (IsGimmick(metrics, "Blind") && metrics.ScoreMs <= 100)
        {
            candidates.Add(BlindStarterId);
        }

        if (IsGimmick(metrics, "Shake") && metrics.ScoreMs <= 80)
        {
            candidates.Add(ShakeMasterId);
        }

        if ((IsGimmick(metrics, "BlurGlitch") || IsGimmick(metrics, "Glitch")) && metrics.ScoreMs <= 80)
        {
            candidates.Add(GlitchReaderId);
        }

        if (IsGimmick(metrics, "GhostTrail") && metrics.ScoreMs <= 80)
        {
            candidates.Add(GhostConductorId);
        }

        if (IsGimmick(metrics, "Pulse") && metrics.ScoreMs <= 80)
        {
            candidates.Add(PulseKeeperId);
        }

        if (IsGimmick(metrics, "ComplexGlitch") && metrics.ScoreMs <= 100)
        {
            candidates.Add(ComplexBreakerId);
        }

        if (EndsWithLucky777(metrics.ElapsedMs))
        {
            candidates.Add(Lucky777Id);
        }

        return candidates;
    }

    private static bool IsGimmick(AchievementRoundMetrics metrics, string gimmickType) =>
        string.Equals(metrics.GimmickType, gimmickType, StringComparison.Ordinal);

    private static bool EndsWithLucky777(double elapsedMs)
    {
        var roundedMs = (long)Math.Round(elapsedMs, MidpointRounding.AwayFromZero);
        return roundedMs % 1000 == 777;
    }
}

public sealed record AchievementDefinition(string Id, string Title, string Description);
