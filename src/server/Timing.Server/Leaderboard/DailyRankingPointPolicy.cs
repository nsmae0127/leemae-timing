using Timing.Contracts;

namespace Timing.Server.Leaderboard;

public static class DailyRankingPointPolicy
{
    private static readonly IReadOnlyList<DailyRankingPointBand> OrderedBands =
        Array.AsReadOnly(
        [
            new DailyRankingPointBand(1, 1, 100),
            new DailyRankingPointBand(2, 2, 80),
            new DailyRankingPointBand(3, 3, 60),
            new DailyRankingPointBand(4, 10, 40),
            new DailyRankingPointBand(11, 50, 20),
            new DailyRankingPointBand(51, 100, 10),
        ]);

    public static IReadOnlyList<DailyRankingPointBand> Bands => OrderedBands;

    public static int TopEligibleRank =>
        OrderedBands[^1].RankTo ?? throw new InvalidOperationException(
            "The final daily ranking point band must have a closed upper rank.");

    public static int ResolvePlacementPoints(int rank)
    {
        if (rank < 1)
        {
            throw new ArgumentOutOfRangeException(nameof(rank), "Rank must be greater than zero.");
        }

        foreach (var band in OrderedBands)
        {
            if (rank >= band.RankFrom &&
                (!band.RankTo.HasValue || rank <= band.RankTo.Value))
            {
                return band.Points;
            }
        }

        return 0;
    }

    public static DailyRankingPointPolicyPayload CreatePayload() => new()
    {
        TopEligibleRank = TopEligibleRank,
        Bands = OrderedBands
            .Select(band => new DailyRankingPointBandPayload
            {
                RankFrom = band.RankFrom,
                RankTo = band.RankTo,
                Points = band.Points,
            })
            .ToList(),
        Settlement = new RankingPointSettlementPayload
        {
            SourceLeaderboard = "daily",
            Timing = "afterDayClose",
            ScoreSelection = "bestVerifiedDailyResult",
            SourceTieBreak = "earlierAchievement",
            TargetTieBreak = "earlierFirstPointAward",
            TargetLeaderboards = ["weekly", "monthly", "alltime"],
        },
    };
}

public sealed record DailyRankingPointBand(int RankFrom, int? RankTo, int Points);
