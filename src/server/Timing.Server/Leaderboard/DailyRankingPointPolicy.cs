namespace Timing.Server.Leaderboard;

public static class DailyRankingPointPolicy
{
    public static int ResolvePlacementPoints(int rank)
    {
        if (rank < 1)
        {
            throw new ArgumentOutOfRangeException(nameof(rank), "Rank must be greater than zero.");
        }

        if (rank == 1) return 100;
        if (rank == 2) return 80;
        if (rank == 3) return 60;
        if (rank <= 10) return 40;
        if (rank <= 50) return 20;
        return 10;
    }
}
