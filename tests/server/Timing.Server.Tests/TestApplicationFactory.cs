using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Timing.Server.Achievements;
using Timing.Server.Authentication;
using Timing.Server.Game;
using Timing.Server.Health;
using Timing.Server.Leaderboard;
using Timing.Server.Observability;
using Timing.Server.Progression;
using Timing.Server.Tickets;

namespace Timing.Server.Tests;

public sealed class TestApplicationFactory(
    bool redisReady = true,
    int authenticationTimeoutMs = 5_000,
    int maximumMessageBytes = 16 * 1024,
    int idleTimeoutMs = 120_000,
    int maximumMessagesPerSecond = 30,
    int maximumMessagesPerSecondGlobal = 100_000,
    int latencyProbeCount = 0,
    int maximumAcceptedProbeRoundTripMs = 1_000,
    int maximumConcurrentConnections = 10_000,
    int maximumConnectionsPerIp = 100,
    int maximumConnectionsPerUser = 3,
    int maximumConcurrentAuthentications = 256,
    int outboundQueueCapacity = 64,
    int sendTimeoutMs = 5_000,
    int startLeadTimeMs = 0,
    double maximumLatencyCompensationMs = 75,
    TimeProvider? timeProvider = null,
    IActivePlayerRoundLeaseStore? activeRoundLeaseStore = null,
    ILeaderboardRepository? leaderboardRepository = null,
    ILiveLeaderboardSource? liveLeaderboardSource = null,
    IPointLedgerRepository? pointLedgerRepository = null,
    IPlayTicketRepository? ticketRepository = null,
    IAchievementRepository? achievementRepository = null,
    IStageProgressRepository? stageProgressRepository = null,
    IClientAuthenticator? clientAuthenticator = null,
    IShareRewardVerifier? shareRewardVerifier = null,
    IAdRewardVerifier? adRewardVerifier = null,
    string authenticationMode = AuthenticationOptions.DevelopmentMode,
    string? mtlsCertificatePath = null,
    string? mtlsPrivateKeyPath = null,
    bool contactsViralRewardEnabled = false,
    string? adRewardAdGroupId = null,
    string? storyInterstitialAdGroupId = null,
    IGameAnalyticsRecorder? gameAnalyticsRecorder = null,
    string environmentName = "Development",
    IReadOnlyDictionary<string, string?>? configurationOverrides = null) : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment(environmentName);
        builder.ConfigureAppConfiguration((_, configuration) =>
        {
            configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Deployment:ReleaseId"] = "test-release",
                ["Authentication:Mode"] = authenticationMode,
                ["Authentication:MtlsCertificatePath"] = mtlsCertificatePath,
                ["Authentication:MtlsPrivateKeyPath"] = mtlsPrivateKeyPath,
                ["ContactsViralReward:Enabled"] = contactsViralRewardEnabled.ToString(),
                ["ContactsViralReward:ModuleId"] =
                    "5cf78f1c-d0ab-45c3-a9b4-60b1069defdd",
                ["ContactsViralReward:RewardAmount"] = "1",
                ["ContactsViralReward:RewardUnit"] = "랭킹 티켓",
                ["AdReward:AdGroupId"] = adRewardAdGroupId ?? string.Empty,
                ["AdReward:RewardAmount"] = "1",
                ["AdReward:RewardUnit"] = "랭킹전 티켓",
                ["StoryInterstitialAd:AdGroupId"] =
                    storyInterstitialAdGroupId ?? string.Empty,
                ["StoryInterstitialAd:FirstEligibleTransition"] = "4",
                ["StoryInterstitialAd:TransitionInterval"] = "4",
                ["StoryInterstitialAd:MaximumImpressionsPerDay"] = "2",
                ["StoryInterstitialAd:MinimumIntervalSeconds"] = "300",
                ["StoryInterstitialAd:RewardedAdSuppressionSeconds"] = "600",
                ["GameAnalytics:Enabled"] = "false",
                ["WebSocket:AuthenticationTimeoutMs"] = authenticationTimeoutMs.ToString(),
                ["WebSocket:MaximumMessageBytes"] = maximumMessageBytes.ToString(),
                ["WebSocket:IdleTimeoutMs"] = idleTimeoutMs.ToString(),
                ["WebSocket:MaximumMessagesPerSecond"] = maximumMessagesPerSecond.ToString(),
                ["WebSocket:MaximumMessagesPerSecondGlobal"] =
                    maximumMessagesPerSecondGlobal.ToString(),
                ["WebSocket:LatencyProbeCount"] = latencyProbeCount.ToString(),
                ["WebSocket:MaximumAcceptedProbeRoundTripMs"] = maximumAcceptedProbeRoundTripMs.ToString(),
                ["WebSocket:MaximumConcurrentConnections"] = maximumConcurrentConnections.ToString(),
                ["WebSocket:MaximumConnectionsPerIp"] = maximumConnectionsPerIp.ToString(),
                ["WebSocket:MaximumConnectionsPerUser"] = maximumConnectionsPerUser.ToString(),
                ["WebSocket:MaximumConcurrentAuthentications"] = maximumConcurrentAuthentications.ToString(),
                ["WebSocket:OutboundQueueCapacity"] = outboundQueueCapacity.ToString(),
                ["WebSocket:SendTimeoutMs"] = sendTimeoutMs.ToString(),
                ["TimingGame:StartLeadTimeMs"] = startLeadTimeMs.ToString(),
                ["TimingGame:MaximumLatencyCompensationMs"] =
                    maximumLatencyCompensationMs.ToString(System.Globalization.CultureInfo.InvariantCulture),
            });
            if (configurationOverrides is not null)
            {
                configuration.AddInMemoryCollection(configurationOverrides);
            }
        });

        builder.ConfigureTestServices(services =>
        {
            services.RemoveAll<IRedisReadinessCheck>();
            services.AddSingleton<IRedisReadinessCheck>(new FakeRedisReadinessCheck(redisReady));
            services.RemoveAll<ILeaderboardRepository>();
            services.AddSingleton(leaderboardRepository ?? new FakeLeaderboardRepository());
            if (liveLeaderboardSource is not null)
            {
                services.RemoveAll<ILiveLeaderboardSource>();
                services.AddSingleton(liveLeaderboardSource);
            }
            services.RemoveAll<IPointLedgerRepository>();
            services.AddSingleton(pointLedgerRepository ?? new InMemoryPointLedgerRepository());
            services.RemoveAll<IPlayTicketRepository>();
            services.AddSingleton(ticketRepository ?? new FakePlayTicketRepository());
            services.RemoveAll<IAchievementRepository>();
            services.AddSingleton(achievementRepository ?? new FakeAchievementRepository());
            services.RemoveAll<IStageProgressRepository>();
            services.AddSingleton<IStageProgressRepository>(provider => stageProgressRepository ??
                new InMemoryStageProgressRepository(provider.GetRequiredService<StageCatalog>()));
            services.RemoveAll<IActivePlayerRoundLeaseStore>();
            services.AddSingleton(
                activeRoundLeaseStore ?? new ActivePlayerRoundRegistry());

            if (clientAuthenticator is not null)
            {
                services.RemoveAll<IClientAuthenticator>();
                services.AddSingleton(clientAuthenticator);
            }

            if (shareRewardVerifier is not null)
            {
                services.RemoveAll<IShareRewardVerifier>();
                services.AddSingleton(shareRewardVerifier);
            }

            if (adRewardVerifier is not null)
            {
                services.RemoveAll<IAdRewardVerifier>();
                services.AddSingleton(adRewardVerifier);
            }

            if (gameAnalyticsRecorder is not null)
            {
                services.RemoveAll<IGameAnalyticsRecorder>();
                services.AddSingleton(gameAnalyticsRecorder);
            }

            if (timeProvider is not null)
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton(timeProvider);
            }
        });
    }

    private sealed class FakeRedisReadinessCheck(bool ready) : IRedisReadinessCheck
    {
        public Task<bool> IsReadyAsync(CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return Task.FromResult(ready);
        }
    }
}
