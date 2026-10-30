using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using Timing.Server.Achievements;
using Timing.Server.Authentication;
using Timing.Server.GameCenter;
using Timing.Server.Leaderboard;
using Timing.Server.Progression;

namespace Timing.Server.Tests;

public sealed class GameCenterTests
{
    private static readonly DateTimeOffset Today = DateTimeOffset.Parse("2026-10-29T03:00:00Z");

    private static GameCenterProgressService Service(TimeProvider clock, ILeaderboardRepository boards, IAchievementRepository achievements)
    {
        var options = Options.Create(new GameCalendarOptions());
        return new(boards, achievements, new GameCalendar(clock, options), options,
            new GameCenterCatalog(new AchievementCatalog()), clock);
    }

    [Fact]
    public async Task ProjectsOnlyOwnCurrentDailyBestAndWhitelistedUnlockedAchievements()
    {
        var boards = new FakeLeaderboardRepository();
        var achievements = new FakeAchievementRepository();
        await boards.SubmitScoreAsync("daily:20261029", "me", 18, default);
        await boards.SubmitScoreAsync("daily:20261029", "me", 41, default);
        await boards.SubmitScoreAsync("daily:20261028", "me", 0, default);
        await boards.SubmitScoreAsync("daily:20261029", "someone-else", 0, default);
        await achievements.RecordRoundAsync("me", new(300, 10300, "daily", null, false),
            [AchievementCatalog.FirstRoundId, AchievementCatalog.Metronome100Id, AchievementCatalog.PigeonId], default);
        var value = await Service(new ManualTimeProvider(Today), boards, achievements).GetAsync("me", default);

        Assert.Equal(18, value.DailyScoreMs);
        Assert.Equal("20261029", value.DayId);
        Assert.Equal(DateTimeOffset.Parse("2026-10-28T15:00:00Z").ToUnixTimeMilliseconds(), value.PeriodStartsAtUnixMs);
        Assert.Equal(DateTimeOffset.Parse("2026-10-29T15:00:00Z").ToUnixTimeMilliseconds(), value.PeriodEndsAtUnixMs);
        Assert.Equal(["com.leemae.timing.firstBoss", "com.leemae.timing.firstRound"], value.UnlockedAchievementIds);
        Assert.Null((await Service(new ManualTimeProvider(Today), boards, achievements).GetAsync("new-player", default)).DailyScoreMs);
    }

    [Fact]
    public async Task KeepsPerfectZeroAndUsesTheSameMillisecondRoundingAsTheDailyRanking()
    {
        var boards = new FakeLeaderboardRepository();
        await boards.SubmitScoreAsync("daily:20261029", "perfect", 0, default);
        await boards.SubmitScoreAsync("daily:20261029", "rounding", 17.5, default);
        var service = Service(new ManualTimeProvider(Today), boards, new FakeAchievementRepository());
        Assert.Equal(0, (await service.GetAsync("perfect", default)).DailyScoreMs);
        Assert.Equal(18, (await service.GetAsync("rounding", default)).DailyScoreMs);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(double.NaN)]
    [InlineData(double.PositiveInfinity)]
    [InlineData(2147483648d)]
    public async Task DoesNotExportInvalidStoredScores(double score)
    {
        var boards = new FakeLeaderboardRepository();
        await boards.SubmitScoreAsync("daily:20261029", "me", score, default);
        var value = await Service(new ManualTimeProvider(Today), boards, new FakeAchievementRepository()).GetAsync("me", default);
        Assert.Null(value.DailyScoreMs);
    }

    [Fact]
    public async Task ReadingAcrossMidnightCannotExportThePreviousDaysScore()
    {
        var boards = new FakeLeaderboardRepository();
        await boards.SubmitScoreAsync("daily:20261029", "me", 0, default);
        var clock = new MidnightClock();
        var value = await Service(clock, boards, new FakeAchievementRepository()).GetAsync("me", default);
        Assert.Equal("20261029", value.DayId);
        Assert.True(value.ServerNowUnixMs >= value.PeriodEndsAtUnixMs);
        Assert.Null(value.DailyScoreMs);
    }

    [Fact]
    public async Task EndpointRequiresTheAppleSessionAndCannotAcceptScoresOrAnotherUserId()
    {
        var clock = new ManualTimeProvider(Today);
        var store = AppleAuthenticationTests.CreateMemoryStore(clock);
        var sessions = new AppleSessionService(store, new FakeAppleClient(), new EphemeralDataProtectionProvider(), clock);
        var token = (await sessions.SignInAsync(new(await sessions.ChallengeAsync(default), "identity", "code"), default))!;
        var user = (await sessions.ResolveAsync(token, default))!;
        var boards = new FakeLeaderboardRepository();
        await boards.SubmitScoreAsync("daily:20261029", user.UserId, 23, default);
        await boards.SubmitScoreAsync("daily:20261029", "victim", 0, default);

        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddSingleton(sessions);
        builder.Services.AddSingleton(Service(clock, boards, new FakeAchievementRepository()));
        await using var app = builder.Build();
        app.MapGroup("/api/ios").MapGameCenterEndpoints();
        await app.StartAsync();
        using var client = app.GetTestClient();
        const string path = "/api/ios/game-center/progress";
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(path)).StatusCode);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var response = await client.GetAsync(path + "?userId=victim&dailyScoreMs=0");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(23, json.RootElement.GetProperty("dailyScoreMs").GetInt64());
        Assert.False(json.RootElement.TryGetProperty("userId", out _));
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await client.PostAsJsonAsync(path, new { dailyScoreMs = 0 })).StatusCode);
        await store.DeleteAsync("session:" + AppleSessionService.Hash(token), default);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(path)).StatusCode);
    }

    [Fact]
    public async Task GameCenterEndpointDoesNotExistOnTheAppsInTossServer()
    {
        await using var factory = new TestApplicationFactory();
        using var client = factory.CreateClient();
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/api/ios/game-center/progress")).StatusCode);
    }

    [Fact]
    public async Task GameCenterTrafficHasItsOwnLimitAndCannotExhaustAppleSignIn()
    {
        await using var source = new TestApplicationFactory(authenticationMode: AuthenticationOptions.AppleMode,
            configurationOverrides: new Dictionary<string, string?> { ["Storage:Mode"] = "Memory" });
        await using var factory = source.WithWebHostBuilder(builder => builder.ConfigureTestServices(services =>
            services.RemoveAll<IValidateOptions<AppleOptions>>()));
        using var client = factory.CreateClient();
        for (var i = 0; i < 120; i++)
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/ios/game-center/progress")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await client.GetAsync("/api/ios/game-center/progress")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/api/ios/challenge", null)).StatusCode);
    }

    private sealed class MidnightClock : TimeProvider
    {
        private int reads;
        public override DateTimeOffset GetUtcNow() => Interlocked.Increment(ref reads) == 1
            ? DateTimeOffset.Parse("2026-10-29T14:59:59.999Z")
            : DateTimeOffset.Parse("2026-10-29T15:00:00Z");
    }

    private sealed class FakeAppleClient : IAppleIdentityClient
    {
        public Task<string?> ValidateAsync(string token, string? nonce, CancellationToken ct) => Task.FromResult<string?>("game-center-test");
        public Task<AppleTokenResponse> ExchangeAsync(string value, bool refresh, CancellationToken ct) => Task.FromResult(new AppleTokenResponse("identity", "refresh"));
        public Task RevokeAsync(string token, CancellationToken ct) => Task.CompletedTask;
    }
}
