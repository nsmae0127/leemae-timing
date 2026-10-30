using System.Text.Json.Serialization.Metadata;
using System.Globalization;
using System.Net;
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.Options;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.RateLimiting;
using System.Threading.RateLimiting;
using Timing.Contracts;
using Timing.Server.Achievements;
using Timing.Server.Ads;
using Timing.Server.Authentication;
using Timing.Server.Content;
using Timing.Server.Game;
using Timing.Server.GameCenter;
using Timing.Server.Health;
using Timing.Server.Infrastructure;
using Timing.Server.Infrastructure.Postgres;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Infrastructure.Storage;
using Timing.Server.Leaderboard;
using Timing.Server.Observability;
using Timing.Server.Progression;
using Timing.Server.Tickets;
using Timing.Server.WebSockets;

var builder = WebApplication.CreateBuilder(args);
if (Environment.GetEnvironmentVariable("TIMING_PLATFORM") == "ios")
    builder.Configuration.AddJsonFile("appsettings.iOS.json", optional: false).AddEnvironmentVariables().AddCommandLine(args);

builder.Logging.ClearProviders();
builder.Logging.AddJsonConsole(options =>
{
    options.TimestampFormat = "O";
    options.UseUtcTimestamp = true;
});

builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
    options.SerializerOptions.PropertyNameCaseInsensitive = false;
});

var protocolJsonOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web)
{
    PropertyNameCaseInsensitive = false,
};
// Keep legacy wire payloads byte-for-byte additive-field free. Contracts remain
// serializer-agnostic (netstandard); only the new nullable live fields are omitted.
protocolJsonOptions.TypeInfoResolverChain.Insert(0, TimingProtocolJsonSerializerContext.Default.WithAddedModifier(type =>
{
    foreach (var property in type.Properties)
    {
        if (type.Type == typeof(LeaderboardPayload) && property.Name is
                "live" or "previousPeriod" or "unchanged" or "revision" or "refreshAfterMs" or
                "periodStartsAtUnixMs" or "dayId" or "comparisonDayId" or "rankChangeBasis" or
                "currentPlayerRank" or "currentPlayerScore" or "currentPlayerPreviousRank" or
                "currentPlayerRankDelta" or "currentPlayerIsNew" ||
            type.Type == typeof(LeaderboardEntryPayload) && property.Name is "previousRank" or "rankDelta" or "isNew")
            property.ShouldSerialize = static (_, value) => value is not null;
    }
}));

builder.Services.AddSingleton(protocolJsonOptions);
builder.Services.AddSingleton(TimeProvider.System);

builder.Services.AddOptions<AppleOptions>().BindConfiguration(AppleOptions.SectionName).ValidateOnStart();
builder.Services.AddSingleton<IValidateOptions<AppleOptions>, AppleOptionsValidator>();
var dataProtection = builder.Services.AddDataProtection().SetApplicationName("Timing.iOS");
var appleKeyDirectory = builder.Configuration["Apple:DataProtectionKeyPath"];
if (!string.IsNullOrWhiteSpace(appleKeyDirectory)) dataProtection.PersistKeysToFileSystem(new DirectoryInfo(appleKeyDirectory));
builder.Services.AddSingleton<AppleSessionStore>();
builder.Services.AddOptions<IosAdsOptions>().BindConfiguration("IosAds")
    .Validate(options => new[] { options.RewardedAdUnitId, options.InterstitialAdUnitId }.All(id =>
        string.IsNullOrEmpty(id) || (System.Text.RegularExpressions.Regex.IsMatch(id, @"^ca-app-pub-\d{16}/\d{10}$") && !id.Contains("3940256099942544", StringComparison.Ordinal))),
        "IosAds must use production AdMob ad unit IDs, or be blank.").ValidateOnStart();
builder.Services.AddSingleton<AdMobRewardVerifier>(services => new AdMobRewardVerifier(
    services.GetRequiredService<AppleSessionStore>(), services.GetRequiredService<IOptions<IosAdsOptions>>(),
    services.GetRequiredService<GameCalendar>(), new HttpClient { Timeout = TimeSpan.FromSeconds(5), MaxResponseContentBufferSize = 64 * 1024 },
    services.GetRequiredService<TimeProvider>(), services.GetRequiredService<ILogger<AdMobRewardVerifier>>()));
builder.Services.AddSingleton<AppleSessionService>();
builder.Services.AddSingleton<AppleUserDataDeletion>();
builder.Services.AddHostedService<AppleDeletionWorker>();
builder.Services.AddSingleton<IAppleIdentityClient>(services => new AppleIdentityClient(
    new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = false, ConnectTimeout = TimeSpan.FromSeconds(5) })
    { Timeout = TimeSpan.FromSeconds(10), MaxResponseContentBufferSize = 64 * 1024 },
    services.GetRequiredService<IOptions<AppleOptions>>(), services.GetRequiredService<TimeProvider>()));
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = 429;
    options.AddPolicy("ios-auth", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    options.AddPolicy("ios-game-center", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 120, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
});

builder.Services
    .AddOptions<AuthenticationOptions>()
    .BindConfiguration(AuthenticationOptions.SectionName)
    .ValidateOnStart();
builder.Services.AddSingleton<IValidateOptions<AuthenticationOptions>, AuthenticationOptionsValidator>();
builder.Services.AddSingleton<DevelopmentClientAuthenticator>();
builder.Services.AddSingleton<AppsInTossApiRequestBudget>();
builder.Services.AddSingleton<AppsInTossMtlsCertificate>();
builder.Services.AddHostedService<AppsInTossMtlsCertificateMonitor>();
builder.Services.AddSingleton<IAppsInTossLoginApi>(services =>
{
    var options = services.GetRequiredService<IOptions<AuthenticationOptions>>().Value;
    var certificate = services.GetRequiredService<AppsInTossMtlsCertificate>();
    var handler = new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        ConnectTimeout = TimeSpan.FromMilliseconds(options.TossApiTimeoutMs),
        MaxResponseHeadersLength = 16,
        PooledConnectionLifetime = TimeSpan.FromMinutes(10),
        UseCookies = false,
        SslOptions = new SslClientAuthenticationOptions
        {
            ClientCertificates = new X509CertificateCollection { certificate.Certificate },
        },
    };
    var client = new HttpClient(handler)
    {
        BaseAddress = new Uri(AppsInTossLoginApi.BaseAddress),
        Timeout = TimeSpan.FromMilliseconds(options.TossApiTimeoutMs),
        MaxResponseContentBufferSize = 64 * 1024,
    };
    return new AppsInTossLoginApi(
        client,
        services.GetRequiredService<AppsInTossApiRequestBudget>(),
        services.GetRequiredService<ILogger<AppsInTossLoginApi>>());
});
builder.Services.AddSingleton<AppsInTossLoginAuthenticator>();
builder.Services.AddSingleton<IClientAuthenticator>(services =>
{
    var options = services.GetRequiredService<IOptions<AuthenticationOptions>>().Value;
    if (options.IsAppleMode()) return services.GetRequiredService<AppleSessionService>();
    if (options.IsDevelopmentMode())
    {
        return services.GetRequiredService<DevelopmentClientAuthenticator>();
    }

    if (options.IsAppsInTossLoginMode())
    {
        return services.GetRequiredService<AppsInTossLoginAuthenticator>();
    }

    throw new InvalidOperationException($"Unsupported authentication mode '{options.Mode}'.");
});

builder.Services
    .AddOptions<ReverseProxyOptions>()
    .BindConfiguration(ReverseProxyOptions.SectionName)
    .ValidateOnStart();
builder.Services.AddSingleton<IValidateOptions<ReverseProxyOptions>, ReverseProxyOptionsValidator>();

builder.Services
    .AddOptions<WebSocketSecurityOptions>()
    .BindConfiguration(WebSocketSecurityOptions.SectionName)
    .ValidateOnStart();
builder.Services.AddSingleton<IValidateOptions<WebSocketSecurityOptions>, WebSocketSecurityOptionsValidator>();
builder.Services.AddSingleton<WebSocketOriginPolicy>();

builder.Services
    .AddOptions<WebSocketSessionOptions>()
    .BindConfiguration(WebSocketSessionOptions.SectionName)
    .Validate(options => options.AuthenticationTimeoutMs is >= 100 and <= 60_000,
        "WebSocket:AuthenticationTimeoutMs must be between 100 and 60000.")
    .Validate(options => options.MaximumMessageBytes is >= 1024 and <= 1_048_576,
        "WebSocket:MaximumMessageBytes must be between 1024 and 1048576.")
    .Validate(options => options.IdleTimeoutMs is >= 100 and <= 3_600_000,
        "WebSocket:IdleTimeoutMs must be between 100 and 3600000.")
    .Validate(options => options.MaximumMessagesPerSecond is >= 1 and <= 1_000,
        "WebSocket:MaximumMessagesPerSecond must be between 1 and 1000.")
    .Validate(options => options.MaximumMessagesPerSecondGlobal is >= 1 and <= 10_000_000,
        "WebSocket:MaximumMessagesPerSecondGlobal must be between 1 and 10000000.")
    .Validate(options => options.LatencyProbeCount is >= 0 and <= 20,
        "WebSocket:LatencyProbeCount must be between 0 and 20.")
    .Validate(options => options.MaximumAcceptedProbeRoundTripMs is >= 50 and <= 10_000,
        "WebSocket:MaximumAcceptedProbeRoundTripMs must be between 50 and 10000.")
    .Validate(options => options.MaximumConcurrentConnections is >= 1 and <= 1_000_000,
        "WebSocket:MaximumConcurrentConnections must be between 1 and 1000000.")
    .Validate(options => options.MaximumConnectionsPerIp is >= 1 &&
        options.MaximumConnectionsPerIp <= options.MaximumConcurrentConnections,
        "WebSocket:MaximumConnectionsPerIp must be between 1 and MaximumConcurrentConnections.")
    .Validate(options => options.MaximumConnectionsPerUser is >= 1 and <= 100,
        "WebSocket:MaximumConnectionsPerUser must be between 1 and 100.")
    .Validate(options => options.MaximumConcurrentAuthentications is >= 1 and <= 10_000,
        "WebSocket:MaximumConcurrentAuthentications must be between 1 and 10000.")
    .Validate(options => options.OutboundQueueCapacity is >= 1 and <= 10_000,
        "WebSocket:OutboundQueueCapacity must be between 1 and 10000.")
    .Validate(options => options.InboundQueueCapacity is >= 1 and <= 256,
        "WebSocket:InboundQueueCapacity must be between 1 and 256.")
    .Validate(options => options.SendTimeoutMs is >= 100 and <= 60_000,
        "WebSocket:SendTimeoutMs must be between 100 and 60000.")
    .ValidateOnStart();

builder.Services
    .AddOptions<TimingGameOptions>()
    .BindConfiguration(TimingGameOptions.SectionName)
    .Validate(options => options.TargetDurationMs is >= 100 and <= 300_000,
        "TimingGame:TargetDurationMs must be between 100 and 300000.")
    .Validate(options => options.PerfectToleranceMs >= 0 &&
        options.PerfectToleranceMs <= options.TargetDurationMs,
        "TimingGame:PerfectToleranceMs must be between 0 and TargetDurationMs.")
    .Validate(options => options.StartLeadTimeMs is >= 0 and <= 10_000,
        "TimingGame:StartLeadTimeMs must be between 0 and 10000.")
    .Validate(options => options.MaximumLatencyCompensationMs is >= 0 and <= 250,
        "TimingGame:MaximumLatencyCompensationMs must be between 0 and 250.")
    .Validate(options => options.MaximumRoundDurationMs > options.TargetDurationMs &&
        options.MaximumRoundDurationMs <= 3_600_000,
        "TimingGame:MaximumRoundDurationMs must be greater than TargetDurationMs and at most 3600000.")
    .ValidateOnStart();

builder.Services
    .AddOptions<ActivePlayerRoundLeaseOptions>()
    .BindConfiguration(ActivePlayerRoundLeaseOptions.SectionName)
    .Validate(options => !string.IsNullOrWhiteSpace(options.KeyPrefix),
        "ActiveRoundLease:KeyPrefix is required.")
    .Validate(options => options.ExpirationGraceMs is >= 1_000 and <= 300_000,
        "ActiveRoundLease:ExpirationGraceMs must be between 1000 and 300000.")
    .Validate(options => options.OperationTimeoutMs is >= 100 and <= 10_000,
        "ActiveRoundLease:OperationTimeoutMs must be between 100 and 10000.")
    .ValidateOnStart();

builder.Services
    .AddOptions<LeaderboardOptions>()
    .BindConfiguration(LeaderboardOptions.SectionName)
    .Validate(options => !string.IsNullOrWhiteSpace(options.KeyPrefix),
        "Leaderboard:KeyPrefix is required.")
    .Validate(options => options.DefaultLimit is >= 1 and <= 100,
        "Leaderboard:DefaultLimit must be between 1 and 100.")
    .Validate(options => options.MaximumLimit is >= 1 and <= 1000 &&
        options.MaximumLimit >= options.DefaultLimit,
        "Leaderboard:MaximumLimit must be between DefaultLimit and 1000.")
    .Validate(options => options.RetentionDays is >= 7 and <= 90,
        "Leaderboard:RetentionDays must be between 7 and 90.")
    .ValidateOnStart();

builder.Services
    .AddOptions<GameCalendarOptions>()
    .BindConfiguration(GameCalendarOptions.SectionName)
    .Validate(options => options.DailyTargetMinMs is >= 1_000 and <= 60_000,
        "GameCalendar:DailyTargetMinMs must be between 1000 and 60000.")
    .Validate(options => options.DailyTargetMaxMs >= options.DailyTargetMinMs &&
        options.DailyTargetMaxMs <= 60_000,
        "GameCalendar:DailyTargetMaxMs must be between DailyTargetMinMs and 60000.")
    .Validate(options => options.DailyTargetStepMs is >= 1 and <= 10_000 &&
        (options.DailyTargetMaxMs - options.DailyTargetMinMs) % options.DailyTargetStepMs == 0,
        "GameCalendar:DailyTargetStepMs must evenly divide the daily target range.")
    .Validate(options => DateOnly.TryParseExact(
            options.WholeSecondTargetsEffectiveDayId,
            "yyyyMMdd",
            CultureInfo.InvariantCulture,
            DateTimeStyles.None,
            out _),
        "GameCalendar:WholeSecondTargetsEffectiveDayId must use yyyyMMdd format.")
    .Validate(options => options.DailyTargetMinMs == 3_000 &&
        options.DailyTargetMaxMs == 10_000,
        "GameCalendar whole-second daily targets require a 3000-10000 ms range.")
    .Validate(options => options.DailyGimmickLeadMs is >= 0 and <= 30_000,
        "GameCalendar:DailyGimmickLeadMs must be between 0 and 30000.")
    .Validate(options => options.MinimumVisibleBeforeBlindMs is >= 0 and <= 30_000 &&
        options.DailyGimmickLeadMs + options.MinimumVisibleBeforeBlindMs <= options.DailyTargetMaxMs,
        "GameCalendar blind visibility window must fit within DailyTargetMaxMs.")
    .Validate(options =>
    {
        const int wholeSecondStepMs = 1_000;
        const int blindMinimumMs = 5_000;
        var minimumMs = Math.Max(
            blindMinimumMs,
            Math.Max(
                options.DailyTargetMinMs,
                options.DailyGimmickLeadMs + options.MinimumVisibleBeforeBlindMs));
        var offsetMs = Math.Max(0, minimumMs - options.DailyTargetMinMs);
        var alignedMinimumMs = checked(options.DailyTargetMinMs +
            (offsetMs + wholeSecondStepMs - 1) / wholeSecondStepMs * wholeSecondStepMs);
        return alignedMinimumMs + wholeSecondStepMs <= options.DailyTargetMaxMs;
    }, "GameCalendar blind whole-second targets require at least two candidates at or above 5000 ms.")
    .Validate(options =>
    {
        try
        {
            _ = TimeZoneInfo.FindSystemTimeZoneById(options.TimeZoneId);
            return true;
        }
        catch (TimeZoneNotFoundException)
        {
            return false;
        }
        catch (InvalidTimeZoneException)
        {
            return false;
        }
    }, "GameCalendar:TimeZoneId must be a valid system time zone.")
    .ValidateOnStart();

builder.Services
    .AddOptions<PlayTicketOptions>()
    .BindConfiguration(PlayTicketOptions.SectionName)
    .Validate(options => !string.IsNullOrWhiteSpace(options.KeyPrefix),
        "PlayTickets:KeyPrefix is required.")
    .Validate(options => options.DailyBaseTickets is >= 1 and <= 100,
        "PlayTickets:DailyBaseTickets must be between 1 and 100.")
    .Validate(options => options.MaximumShareBonusTickets is >= 0 and <= 100,
        "PlayTickets:MaximumShareBonusTickets must be between 0 and 100.")
    .Validate(options => options.MaximumAdBonusTickets is >= 0 and <= 1000,
        "PlayTickets:MaximumAdBonusTickets must be 0 (unlimited) or between 1 and 1000.")
    .Validate(options => options.RetentionDays is >= 1 and <= 30,
        "PlayTickets:RetentionDays must be between 1 and 30.")
    .ValidateOnStart();

builder.Services
    .AddOptions<ContactsViralRewardOptions>()
    .BindConfiguration(ContactsViralRewardOptions.SectionName)
    .ValidateOnStart();
builder.Services.AddSingleton<
    IValidateOptions<ContactsViralRewardOptions>,
    ContactsViralRewardOptionsValidator>();

builder.Services
    .AddOptions<AdRewardOptions>()
    .BindConfiguration(AdRewardOptions.SectionName)
    .ValidateOnStart();
builder.Services.AddSingleton<
    IValidateOptions<AdRewardOptions>,
    AdRewardOptionsValidator>();

builder.Services
    .AddOptions<StoryInterstitialAdOptions>()
    .BindConfiguration(StoryInterstitialAdOptions.SectionName)
    .ValidateOnStart();
builder.Services.AddSingleton<
    IValidateOptions<StoryInterstitialAdOptions>,
    StoryInterstitialAdOptionsValidator>();

builder.Services
    .AddOptions<TimingTierOptions>()
    .BindConfiguration(TimingTierOptions.SectionName)
    .Validate(options => options.TimeMasterMaxScoreMs >= 0 &&
        options.TimeMasterMaxScoreMs <= options.GoldMaxScoreMs &&
        options.GoldMaxScoreMs <= options.SilverMaxScoreMs &&
        options.SilverMaxScoreMs <= options.BronzeMaxScoreMs,
        "Timing tier thresholds must be non-negative and ascending.")
    .ValidateOnStart();

builder.Services
    .AddOptions<AchievementOptions>()
    .BindConfiguration(AchievementOptions.SectionName)
    .Validate(options => !string.IsNullOrWhiteSpace(options.KeyPrefix),
        "Achievements:KeyPrefix is required.")
    .ValidateOnStart();

builder.Services
    .AddOptions<StageProgressOptions>()
    .BindConfiguration(StageProgressOptions.SectionName)
    .Validate(options => !string.IsNullOrWhiteSpace(options.KeyPrefix),
        "StageProgress:KeyPrefix is required.")
    .ValidateOnStart();

builder.Services
    .AddOptions<PointLedgerOptions>()
    .BindConfiguration(PointLedgerOptions.SectionName)
    .Validate(options => !string.IsNullOrWhiteSpace(options.KeyPrefix),
        "PointLedger:KeyPrefix is required.")
    .ValidateOnStart();

builder.Services
    .AddOptions<GameAnalyticsOptions>()
    .BindConfiguration(GameAnalyticsOptions.SectionName)
    .ValidateOnStart();
builder.Services.AddSingleton<
    IValidateOptions<GameAnalyticsOptions>,
    GameAnalyticsOptionsValidator>();
builder.Services.AddSingleton<
    IValidateOptions<GameAnalyticsOptions>,
    GameAnalyticsStorageOptionsValidator>();

builder.Services
    .AddOptions<StorageOptions>()
    .BindConfiguration(StorageOptions.SectionName)
    .Validate(options => StorageModes.IsPrimaryStorageMode(options.Mode),
        "Storage:Mode must be Redis or Memory.")
    .Validate(options =>
        string.IsNullOrWhiteSpace(options.PointLedgerMode) ||
        StorageModes.IsPointLedgerStorageMode(options.PointLedgerMode),
        "Storage:PointLedgerMode must be Redis, Memory, or Postgres.")
    .Validate(options => StorageModes.IsContentStorageMode(options.ContentMode),
        "Storage:ContentMode must be Json or Postgres.")
    .ValidateOnStart();

builder.Services.AddSingleton<PostgresDataSourceProvider>();
builder.Services.AddSingleton<PostgresReadinessCheck>();
builder.Services.AddSingleton<PostgresSchemaMigrator>();
builder.Services.AddHostedService(services => services.GetRequiredService<PostgresSchemaMigrator>());
builder.Services.AddSingleton<PostgresContentSeeder>();
builder.Services.AddHostedService(services => services.GetRequiredService<PostgresContentSeeder>());
builder.Services.AddSingleton<IRedisConnectionProvider, RedisConnectionProvider>();
builder.Services.AddSingleton<RedisReadinessCheck>();
builder.Services.AddSingleton<InMemoryReadinessCheck>();
builder.Services.AddSingleton<RedisLeaderboardRepository>();
builder.Services.AddSingleton<InMemoryLeaderboardRepository>();
builder.Services.AddSingleton<RedisPlayTicketRepository>();
builder.Services.AddSingleton<InMemoryPlayTicketRepository>();
builder.Services.AddSingleton<RedisPointLedgerRepository>();
builder.Services.AddSingleton<InMemoryPointLedgerRepository>();
builder.Services.AddSingleton<PostgresPointLedgerRepository>();
builder.Services.AddSingleton<DevelopmentShareRewardVerifier>();
builder.Services.AddSingleton<ContactsViralShareRewardVerifier>();
builder.Services.AddOptions<IosShareRewardOptions>().BindConfiguration("IosShareReward");
builder.Services.AddSingleton<IosShareRewardVerifier>();
builder.Services.AddSingleton<IShareRewardVerifier>(services =>
{
    var authentication = services.GetRequiredService<IOptions<AuthenticationOptions>>().Value;
    if (authentication.IsAppleMode()) return services.GetRequiredService<IosShareRewardVerifier>();
    return authentication.IsDevelopmentMode()
        ? services.GetRequiredService<DevelopmentShareRewardVerifier>()
        : services.GetRequiredService<ContactsViralShareRewardVerifier>();
});
builder.Services.AddSingleton<AppsInTossAdRewardVerifier>();
builder.Services.AddSingleton<IAdRewardVerifier>(
    services => services.GetRequiredService<IOptions<AuthenticationOptions>>().Value.IsAppleMode()
        ? services.GetRequiredService<AdMobRewardVerifier>() : services.GetRequiredService<AppsInTossAdRewardVerifier>());
builder.Services.AddSingleton<RedisAchievementRepository>();
builder.Services.AddSingleton<InMemoryAchievementRepository>();
builder.Services.AddSingleton<RedisStageProgressRepository>();
builder.Services.AddSingleton<InMemoryStageProgressRepository>();
builder.Services.AddSingleton<AchievementCatalog>();
builder.Services.AddSingleton<AchievementProtocolMapper>();
builder.Services.AddSingleton<StageCatalog>();
builder.Services.AddSingleton<StageProgressProtocolMapper>();
builder.Services.AddSingleton<GameCalendar>();
builder.Services.AddSingleton<TimingTierEvaluator>();
builder.Services.AddSingleton<RoundCompletionRecorder>();
builder.Services.AddSingleton<GameCenterCatalog>();
builder.Services.AddSingleton<GameCenterProgressService>();
builder.Services.AddSingleton<DailyLeaderboardSettlementService>();
builder.Services.AddHostedService<DailyLeaderboardSettlementHostedService>();
builder.Services.AddSingleton<LeaderboardPayloadFactory>();
builder.Services.AddOptions<LiveLeaderboardOptions>()
    .BindConfiguration(LiveLeaderboardOptions.SectionName)
    .Validate(value => value.RefreshIntervalMs is >= 2_000 and <= 30_000,
        "LiveLeaderboard:RefreshIntervalMs must be between 2000 and 30000.")
    .ValidateOnStart();
builder.Services.AddSingleton<ILiveLeaderboardSource, RedisLiveLeaderboardSource>();
builder.Services.AddSingleton<LiveLeaderboardService>();
builder.Services.AddSingleton<StageLeaderboardService>();
builder.Services.AddHostedService<StageLeaderboardWarmup>();
builder.Services.AddSingleton<TimingServerMetrics>();
builder.Services.AddSingleton<GameAnalyticsRuntimeMetrics>();
builder.Services.AddSingleton<OperationalLogThrottler>();
builder.Services.AddSingleton<NoopGameAnalyticsRecorder>();
builder.Services.AddSingleton<RedisGameAnalyticsRecorder>();
builder.Services.AddSingleton<IGameAnalyticsRecorder>(services =>
{
    var analytics = services.GetRequiredService<IOptions<GameAnalyticsOptions>>().Value;
    return analytics.Enabled && !UseMemoryStorage(services)
        ? services.GetRequiredService<RedisGameAnalyticsRecorder>()
        : services.GetRequiredService<NoopGameAnalyticsRecorder>();
});
builder.Services.AddHostedService(
    services => services.GetRequiredService<RedisGameAnalyticsRecorder>());
builder.Services.AddSingleton<RedisActivePlayerRoundLeaseStore>();
builder.Services.AddSingleton<InMemoryActivePlayerRoundLeaseStore>();
builder.Services.AddSingleton<IRedisReadinessCheck>(services =>
    UseMemoryStorage(services)
        ? services.GetRequiredService<InMemoryReadinessCheck>()
        : services.GetRequiredService<RedisReadinessCheck>());
builder.Services.AddSingleton<ILeaderboardRepository>(services =>
    UseMemoryStorage(services)
        ? services.GetRequiredService<InMemoryLeaderboardRepository>()
        : services.GetRequiredService<RedisLeaderboardRepository>());
builder.Services.AddSingleton<IPlayTicketRepository>(services =>
    UseMemoryStorage(services)
        ? services.GetRequiredService<InMemoryPlayTicketRepository>()
        : services.GetRequiredService<RedisPlayTicketRepository>());
builder.Services.AddSingleton<IAchievementRepository>(services =>
    UseMemoryStorage(services)
        ? services.GetRequiredService<InMemoryAchievementRepository>()
        : services.GetRequiredService<RedisAchievementRepository>());
builder.Services.AddSingleton<IStageProgressRepository>(services =>
    UseMemoryStorage(services)
        ? services.GetRequiredService<InMemoryStageProgressRepository>()
        : services.GetRequiredService<RedisStageProgressRepository>());
builder.Services.AddSingleton<IPointLedgerRepository>(services =>
    UseMemoryPointLedgerStorage(services)
        ? services.GetRequiredService<InMemoryPointLedgerRepository>()
        : UsePostgresPointLedgerStorage(services)
            ? services.GetRequiredService<PostgresPointLedgerRepository>()
        : services.GetRequiredService<RedisPointLedgerRepository>());
builder.Services.AddSingleton<IActivePlayerRoundLeaseStore>(services =>
    UseMemoryStorage(services)
        ? services.GetRequiredService<InMemoryActivePlayerRoundLeaseStore>()
        : services.GetRequiredService<RedisActivePlayerRoundLeaseStore>());
builder.Services.AddSingleton<WebSocketAdmissionController>();
builder.Services.AddSingleton<GlobalMessageRateLimiter>();
builder.Services.AddSingleton<WebSocketSessionEndpoint>();

var app = builder.Build();
var releaseId = ResolveReleaseId(app.Configuration);

// Eagerly construct the selected adapter so production certificate/handler failures
// stop the process before the first WebSocket upgrade reaches the server.
_ = app.Services.GetRequiredService<IClientAuthenticator>();
if (app.Services.GetRequiredService<IOptions<AuthenticationOptions>>().Value.IsAppleMode())
    _ = app.Services.GetRequiredService<GameCenterCatalog>();
LogAppsInTossCertificateStatus(app);

var reverseProxyOptions = app.Services.GetRequiredService<IOptions<ReverseProxyOptions>>().Value;
if (reverseProxyOptions.KnownProxies.Length > 0)
{
    var forwardedHeadersOptions = new ForwardedHeadersOptions
    {
        ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
        ForwardLimit = 1,
        RequireHeaderSymmetry = true,
    };
    forwardedHeadersOptions.KnownIPNetworks.Clear();
    forwardedHeadersOptions.KnownProxies.Clear();
    foreach (var proxy in reverseProxyOptions.KnownProxies)
    {
        forwardedHeadersOptions.KnownProxies.Add(IPAddress.Parse(proxy));
    }

    app.UseForwardedHeaders(forwardedHeadersOptions);
}

app.Use(async (context, next) =>
{
    const string headerName = "X-Correlation-ID";
    var suppliedId = context.Request.Headers[headerName].FirstOrDefault();
    var correlationId = !string.IsNullOrWhiteSpace(suppliedId) && suppliedId.Length <= 128
        ? suppliedId
        : context.TraceIdentifier;

    context.Response.Headers[headerName] = correlationId;
    using (app.Logger.BeginScope(new Dictionary<string, object> { ["correlationId"] = correlationId }))
    {
        await next(context);
    }
});

app.UseRateLimiter();
if (app.Services.GetRequiredService<IOptions<AuthenticationOptions>>().Value.IsAppleMode()) app.MapAppleEndpoints();

app.UseWebSockets(new Microsoft.AspNetCore.Builder.WebSocketOptions
{
    KeepAliveInterval = TimeSpan.FromSeconds(30),
});

app.Use(async (context, next) =>
{
    if (context.Request.Path.Equals("/ws") &&
        context.WebSockets.IsWebSocketRequest &&
        !context.RequestServices
            .GetRequiredService<WebSocketOriginPolicy>()
            .IsAllowed(context.Request.Headers.Origin))
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        return;
    }

    await next(context);
});

app.MapGet("/health/live", (TimeProvider timeProvider) =>
    Results.Ok(new HealthStatusResponse
    {
        Status = "healthy",
        CheckedAtUnixMs = timeProvider.GetUtcNow().ToUnixTimeMilliseconds(),
        ReleaseId = releaseId,
    }));

app.MapGet("/health/ready", async (
    IRedisReadinessCheck redis,
    PostgresReadinessCheck postgres,
    IOptions<StorageOptions> storage,
    IOptions<ContactsViralRewardOptions> contactsViralReward,
    IOptions<AdRewardOptions> adReward,
    IOptions<StoryInterstitialAdOptions> storyInterstitialAd,
    IOptions<PlayTicketOptions> playTickets,
    IOptions<AuthenticationOptions> authentication,
    IOptions<IosAdsOptions> iosAds,
    IosShareRewardVerifier iosShare,
    IOptions<WebSocketSessionOptions> webSocket,
    AppsInTossMtlsCertificate mtlsCertificate,
    TimeProvider timeProvider,
    CancellationToken cancellationToken) =>
{
    var redisReady = await redis.IsReadyAsync(cancellationToken);
    var postgresReady = !storage.Value.IsPointLedgerPostgresMode() ||
        await postgres.IsReadyAsync(cancellationToken);
    var mtlsReady = mtlsCertificate.IsReady(timeProvider.GetUtcNow());
    var isReady = redisReady && postgresReady && mtlsReady;
    var response = new HealthStatusResponse
    {
        Status = isReady ? "ready" : "notReady",
        CheckedAtUnixMs = timeProvider.GetUtcNow().ToUnixTimeMilliseconds(),
        Dependency = ResolveReadinessDependency(storage.Value, mtlsCertificate.Enabled),
        ReleaseId = releaseId,
        ShareRewardEnabled = authentication.Value.IsAppleMode() ? iosShare.Enabled : contactsViralReward.Value.Enabled,
        AdRewardEnabled = authentication.Value.IsAppleMode() ? iosAds.Value.RewardedEnabled : adReward.Value.IsEnabled,
        StoryInterstitialAdEnabled = authentication.Value.IsAppleMode() ? !string.IsNullOrEmpty(iosAds.Value.InterstitialAdUnitId) : storyInterstitialAd.Value.IsEnabled,
        DailyBaseTickets = playTickets.Value.DailyBaseTickets,
        MaximumAdBonusTickets = playTickets.Value.MaximumAdBonusTickets,
        MaximumConnectionsPerUser = webSocket.Value.MaximumConnectionsPerUser,
    };

    return isReady ? Results.Ok(response) : Results.Json(response, statusCode: StatusCodes.Status503ServiceUnavailable);
});

app.Map("/ws", async context =>
{
    var endpoint = context.RequestServices.GetRequiredService<WebSocketSessionEndpoint>();
    await endpoint.HandleAsync(context);
});

app.Run();

static bool UseMemoryStorage(IServiceProvider services) =>
    services.GetRequiredService<IOptions<StorageOptions>>().Value.IsMemoryMode();

static bool UseMemoryPointLedgerStorage(IServiceProvider services) =>
    services.GetRequiredService<IOptions<StorageOptions>>().Value.IsPointLedgerMemoryMode();

static bool UsePostgresPointLedgerStorage(IServiceProvider services) =>
    services.GetRequiredService<IOptions<StorageOptions>>().Value.IsPointLedgerPostgresMode();

static string ResolveReadinessDependency(StorageOptions storage, bool includeMtls)
{
    string dependency;
    if (storage.IsMemoryMode())
    {
        dependency = storage.IsPointLedgerPostgresMode() ? "memory+postgres" : "memory";
    }
    else
    {
        dependency = storage.IsPointLedgerPostgresMode()
            ? "redis+postgres"
            : "redis";
    }

    return includeMtls ? dependency + "+mtls" : dependency;
}

static string ResolveReleaseId(IConfiguration configuration)
{
    const int maximumReleaseIdLength = 128;
    var configuredReleaseId = configuration["Deployment:ReleaseId"]?.Trim();
    if (!string.IsNullOrEmpty(configuredReleaseId))
    {
        return configuredReleaseId.Length <= maximumReleaseIdLength
            ? configuredReleaseId
            : configuredReleaseId[..maximumReleaseIdLength];
    }

    return typeof(Program).Assembly.GetName().Version?.ToString() ?? "unknown";
}

static void LogAppsInTossCertificateStatus(WebApplication app)
{
    const int expiryWarningDays = 30;
    var certificate = app.Services.GetRequiredService<AppsInTossMtlsCertificate>();
    if (!certificate.Enabled || certificate.NotAfterUtc is not { } expiresAtUtc)
    {
        return;
    }

    var remaining = expiresAtUtc - DateTimeOffset.UtcNow;
    if (remaining <= TimeSpan.FromDays(expiryWarningDays))
    {
        app.Logger.LogWarning(
            "Apps in Toss mTLS certificate expires at {ExpiresAtUtc}; rotate it before expiry",
            expiresAtUtc);
        return;
    }

    app.Logger.LogInformation(
        "Apps in Toss mTLS certificate loaded; expires at {ExpiresAtUtc}",
        expiresAtUtc);
}

public partial class Program;
