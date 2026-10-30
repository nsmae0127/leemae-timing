using System.Net.WebSockets;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Timing.Contracts;
using Timing.Server.Leaderboard;
namespace Timing.Server.Tests;

public sealed partial class WebSocketSessionTests
{
    [Fact]
    public async Task LiveRankingRequiresOptInAndSupportsConditionalRefreshOverRealProtocol()
    {
        var source = new WireLiveSource();
        await using var factory = new TestApplicationFactory(liveLeaderboardSource: source,
            configurationOverrides: new Dictionary<string, string?> { ["LiveLeaderboard:Enabled"] = "true" });
        using var socket = await ConnectAsync(factory);
        _ = await ReceiveAsync<HelloPayload>(socket);
        await AuthenticateAsync(socket, "dev:apple-user-live", "live-auth", true);
        async Task<LeaderboardPayload> Read(bool live, string? revision = null)
        {
            await SendAsync(socket, new ProtocolEnvelope<GetLeaderboardPayload> { Type = MessageTypes.GetLeaderboard,
                RequestId = Guid.NewGuid().ToString(), Payload = new() { LeaderboardId = "weekly", Limit = 100, Live = live, KnownRevision = revision } });
            return (await ReceiveAsync<LeaderboardPayload>(socket)).Payload!;
        }
        var legacy = await Read(false);
        Assert.Null(legacy.Live);
        Assert.Equal(0, source.Reads);
        var options = factory.Services.GetRequiredService<JsonSerializerOptions>();
        var oldJson = JsonSerializer.Serialize(new LeaderboardPayload { Entries = [new LeaderboardEntryPayload()] }, options);
        foreach (var field in new[] { "live", "revision", "previousRank", "rankDelta", "isNew", "currentPlayerRank", "dayId" })
            Assert.DoesNotContain($"\"{field}\"", oldJson);
        Assert.Contains("\"stageNumber\":null", oldJson); // Preserve existing legacy fields.
        var current = await Read(true);
        Assert.True(current.Live);
        Assert.Equal(100, current.CurrentPlayerScore);
        Assert.True(Assert.Single(current.Entries).IsCurrentUser);
        Assert.True(current.CurrentPlayerIsNew);
        var unchanged = await Read(true, current.Revision);
        Assert.True(unchanged.Unchanged);
        Assert.Empty(unchanged.Entries);
        Assert.Equal(100, unchanged.CurrentPlayerScore);
        Assert.Equal(1, source.Reads);
        await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "complete", default);
    }
    private sealed class WireLiveSource : ILiveLeaderboardSource
    {
        public int Reads;
        public Task<IReadOnlyList<LiveLeaderboardValue>> ReadAsync(LiveLeaderboardPeriod period, CancellationToken cancellationToken)
        {
            Reads++;
            return Task.FromResult<IReadOnlyList<LiveLeaderboardValue>>([new("apple-user-live", 100, 1, 0)]);
        }
        public Task<LeaderboardStanding?> ReadDailyStandingAsync(string leaderboardId, string userId, CancellationToken cancellationToken) => Task.FromResult<LeaderboardStanding?>(null);
    }
}
