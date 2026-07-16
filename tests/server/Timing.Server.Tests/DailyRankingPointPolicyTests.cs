using System.Text.Json;
using Timing.Contracts;
using Timing.Server.Leaderboard;
using Timing.Server.WebSockets;

namespace Timing.Server.Tests;

public sealed class DailyRankingPointPolicyTests
{
    [Theory]
    [InlineData(1, 100)]
    [InlineData(2, 80)]
    [InlineData(3, 60)]
    [InlineData(4, 40)]
    [InlineData(10, 40)]
    [InlineData(11, 20)]
    [InlineData(50, 20)]
    [InlineData(51, 10)]
    [InlineData(100, 10)]
    [InlineData(101, 0)]
    public void ResolvePlacementPointsUsesExactRewardBoundaries(int rank, int expectedPoints)
    {
        Assert.Equal(expectedPoints, DailyRankingPointPolicy.ResolvePlacementPoints(rank));
    }

    [Fact]
    public void BandsAreOrderedContiguousAndCloseAtTopEligibleRank()
    {
        Assert.NotEmpty(DailyRankingPointPolicy.Bands);

        var expectedRankFrom = 1;
        foreach (var band in DailyRankingPointPolicy.Bands)
        {
            Assert.Equal(expectedRankFrom, band.RankFrom);
            Assert.NotNull(band.RankTo);
            Assert.True(band.RankTo >= band.RankFrom);
            Assert.True(band.Points > 0);
            expectedRankFrom = band.RankTo!.Value + 1;
        }

        Assert.Equal(100, DailyRankingPointPolicy.TopEligibleRank);
        Assert.Equal(DailyRankingPointPolicy.TopEligibleRank + 1, expectedRankFrom);
    }

    [Fact]
    public void NonPositiveRankIsRejected()
    {
        Assert.Throws<ArgumentOutOfRangeException>(
            () => DailyRankingPointPolicy.ResolvePlacementPoints(0));
    }

    [Fact]
    public void BootstrapPolicySerializesWithExactCamelCaseContract()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web)
        {
            PropertyNameCaseInsensitive = false,
        };
        options.TypeInfoResolverChain.Insert(0, TimingProtocolJsonSerializerContext.Default);
        var envelope = new ProtocolEnvelope<BootstrapPayload>
        {
            Type = MessageTypes.Bootstrap,
            Payload = new BootstrapPayload
            {
                DailyRankingPointPolicy = DailyRankingPointPolicy.CreatePayload(),
            },
        };

        using var document = JsonDocument.Parse(JsonSerializer.SerializeToUtf8Bytes(envelope, options));
        var payload = document.RootElement.GetProperty("payload");
        Assert.False(payload.TryGetProperty("DailyRankingPointPolicy", out _));
        var policy = payload.GetProperty("dailyRankingPointPolicy");
        Assert.Equal(100, policy.GetProperty("topEligibleRank").GetInt32());
        var bands = policy.GetProperty("bands").EnumerateArray().ToArray();
        Assert.Equal(6, bands.Length);
        Assert.Equal(1, bands[0].GetProperty("rankFrom").GetInt32());
        Assert.Equal(1, bands[0].GetProperty("rankTo").GetInt32());
        Assert.Equal(100, bands[0].GetProperty("points").GetInt32());
        Assert.Equal(51, bands[^1].GetProperty("rankFrom").GetInt32());
        Assert.Equal(100, bands[^1].GetProperty("rankTo").GetInt32());
        Assert.Equal(10, bands[^1].GetProperty("points").GetInt32());

        var settlement = policy.GetProperty("settlement");
        Assert.Equal("daily", settlement.GetProperty("sourceLeaderboard").GetString());
        Assert.Equal("afterDayClose", settlement.GetProperty("timing").GetString());
        Assert.Equal(
            "bestVerifiedDailyResult",
            settlement.GetProperty("scoreSelection").GetString());
        Assert.Equal(
            "earlierAchievement",
            settlement.GetProperty("sourceTieBreak").GetString());
        Assert.Equal(
            "earlierFirstPointAward",
            settlement.GetProperty("targetTieBreak").GetString());
        Assert.Equal(
            ["weekly", "monthly", "alltime"],
            settlement.GetProperty("targetLeaderboards")
                .EnumerateArray()
                .Select(value => value.GetString()!)
                .ToArray());
    }
}
