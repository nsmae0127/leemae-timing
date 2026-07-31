using System.Text.Json;
using Timing.Contracts;

namespace Timing.Contracts.Tests;

public sealed class ProtocolSerializationTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
    };

    [Fact]
    public void EnvelopeSerializesWithCamelCaseAndInt64Timestamp()
    {
        const long timestamp = 4_102_444_800_123;
        var envelope = new ProtocolEnvelope<PingPayload>
        {
            Type = MessageTypes.Ping,
            RequestId = "request-1",
            SentAtUnixMs = timestamp,
            Payload = new PingPayload { ClientTimeUnixMs = timestamp },
        };

        var json = JsonSerializer.Serialize(envelope, JsonOptions);
        using var document = JsonDocument.Parse(json);

        var root = document.RootElement;
        Assert.Equal(MessageTypes.Ping, root.GetProperty("type").GetString());
        Assert.Equal(timestamp, root.GetProperty("sentAtUnixMs").GetInt64());
        Assert.Equal(timestamp, root.GetProperty("payload").GetProperty("clientTimeUnixMs").GetInt64());
        Assert.False(root.TryGetProperty("SentAtUnixMs", out _));
    }

    [Fact]
    public void EnvelopeRoundTripsSharedDto()
    {
        var json = """
            {"type":"authenticate","requestId":"auth-1","sentAtUnixMs":1710000000123,"payload":{"token":"dev:player-1"}}
            """;

        var envelope = JsonSerializer.Deserialize<ProtocolEnvelope<AuthenticatePayload>>(json, JsonOptions);

        Assert.NotNull(envelope);
        Assert.Equal("auth-1", envelope.RequestId);
        Assert.Equal(1_710_000_000_123, envelope.SentAtUnixMs);
        Assert.Equal("dev:player-1", envelope.Payload?.Token);
    }

    [Fact]
    public void RoundResultPreservesSubMillisecondScore()
    {
        var envelope = new ProtocolEnvelope<RoundResultPayload>
        {
            Type = MessageTypes.RoundResult,
            SentAtUnixMs = 1_710_000_010_000,
            Payload = new RoundResultPayload
            {
                RoundId = "round-1",
                TargetDurationMs = 10_000,
                ElapsedMs = 9_999.875,
                RawElapsedMs = 10_024.875,
                LatencyCompensationMs = 25,
                NetworkRoundTripMs = 50,
                ScoreMs = 0.125,
                IsPerfect = true,
                StoppedAtUnixMs = 1_710_000_010_000,
            },
        };

        var json = JsonSerializer.Serialize(envelope, JsonOptions);
        var deserialized = JsonSerializer.Deserialize<ProtocolEnvelope<RoundResultPayload>>(json, JsonOptions);

        Assert.Equal(9_999.875, deserialized?.Payload?.ElapsedMs);
        Assert.Equal(10_024.875, deserialized?.Payload?.RawElapsedMs);
        Assert.Equal(25, deserialized?.Payload?.LatencyCompensationMs);
        Assert.Equal(50, deserialized?.Payload?.NetworkRoundTripMs);
        Assert.Equal(0.125, deserialized?.Payload?.ScoreMs);
        Assert.True(deserialized?.Payload?.IsPerfect);
    }

    [Fact]
    public void BootstrapSerializesNextDailyChallengeInCamelCase()
    {
        var payload = new BootstrapPayload
        {
            NextDailyChallenge = new DailyChallengePayload
            {
                DayId = "20260719",
                TargetDurationMs = 8_000,
                BlindStartMs = 8_000,
                GimmickStartMs = 5_000,
                GimmickType = DailyGimmickTypes.Shake,
                Title = "흔들림",
                Description = "마지막 3초 구간에서 초 표시가 흔들립니다.",
            },
        };

        var json = JsonSerializer.Serialize(payload, JsonOptions);
        using var document = JsonDocument.Parse(json);

        var root = document.RootElement;
        var nextDailyChallenge = root.GetProperty("nextDailyChallenge");
        Assert.Equal("20260719", nextDailyChallenge.GetProperty("dayId").GetString());
        Assert.Equal(8_000, nextDailyChallenge.GetProperty("targetDurationMs").GetInt32());
        Assert.False(root.TryGetProperty("NextDailyChallenge", out _));
    }

    [Fact]
    public void PlayerStateSerializesServerOwnedAdTicketLimitInCamelCase()
    {
        var payload = new PlayerStatePayload
        {
            DailyBaseTickets = 3,
            MaximumAdBonusTickets = 2,
        };

        var json = JsonSerializer.Serialize(payload, JsonOptions);
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;

        Assert.Equal(3, root.GetProperty("dailyBaseTickets").GetInt32());
        Assert.Equal(2, root.GetProperty("maximumAdBonusTickets").GetInt32());
        Assert.False(root.TryGetProperty("MaximumAdBonusTickets", out _));
    }

    [Fact]
    public void PlayerStateSerializesTheNestedStoryInterstitialPolicyInCamelCase()
    {
        var payload = new PlayerStatePayload
        {
            StoryInterstitialAd = new StoryInterstitialAdPolicyPayload
            {
                Enabled = true,
                AdGroupId = "ait-ad-test-interstitial-id",
                FirstEligibleTransition = 4,
                TransitionInterval = 4,
                MaximumImpressionsPerDay = 2,
                MinimumIntervalSeconds = 300,
                RewardedAdSuppressionSeconds = 600,
            },
        };

        var json = JsonSerializer.Serialize(payload, JsonOptions);
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        var policy = root.GetProperty("storyInterstitialAd");

        Assert.True(policy.GetProperty("enabled").GetBoolean());
        Assert.Equal(
            "ait-ad-test-interstitial-id",
            policy.GetProperty("adGroupId").GetString());
        Assert.Equal(4, policy.GetProperty("firstEligibleTransition").GetInt32());
        Assert.Equal(4, policy.GetProperty("transitionInterval").GetInt32());
        Assert.Equal(2, policy.GetProperty("maximumImpressionsPerDay").GetInt32());
        Assert.Equal(300, policy.GetProperty("minimumIntervalSeconds").GetInt32());
        Assert.Equal(600, policy.GetProperty("rewardedAdSuppressionSeconds").GetInt32());
        Assert.False(root.TryGetProperty("StoryInterstitialAd", out _));
    }

    [Fact]
    public void ContactsViralClaimSerializesWithAnIdempotencyReceipt()
    {
        var payload = new ClaimShareRewardPayload
        {
            Source = "contactsViral",
            DayId = "20260719",
            ClaimId = "0123456789abcdef0123456789abcdef",
            ReceiptToken = "contacts-viral:0123456789abcdef0123456789abcdef",
            RewardAmount = 1,
            RewardUnit = "랭킹 티켓",
        };

        var json = JsonSerializer.Serialize(payload, JsonOptions);
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;

        Assert.Equal("contactsViral", root.GetProperty("source").GetString());
        Assert.Equal("20260719", root.GetProperty("dayId").GetString());
        Assert.Equal(
            "0123456789abcdef0123456789abcdef",
            root.GetProperty("claimId").GetString());
        Assert.Equal(1, root.GetProperty("rewardAmount").GetInt32());
        Assert.Equal("랭킹 티켓", root.GetProperty("rewardUnit").GetString());
        Assert.Equal(
            "contacts-viral:0123456789abcdef0123456789abcdef",
            root.GetProperty("receiptToken").GetString());
    }

    [Fact]
    public void ShareRewardResponseReportsTheAtomicBatchSize()
    {
        var payload = new ShareRewardGrantedPayload
        {
            DayId = "20260719",
            RemainingTickets = 2,
            TicketsGranted = 2,
            ShareBonusTicketsGrantedToday = 2,
        };

        var json = JsonSerializer.Serialize(payload, JsonOptions);
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;

        Assert.Equal(2, root.GetProperty("remainingTickets").GetInt32());
        Assert.Equal(2, root.GetProperty("ticketsGranted").GetInt32());
        Assert.Equal(
            2,
            root.GetProperty("shareBonusTicketsGrantedToday").GetInt32());
    }

    [Fact]
    public void AdRewardClaimSerializesWithServerValidatedFields()
    {
        var payload = new ClaimAdRewardPayload
        {
            DayId = "20260719",
            ClaimId = "0123456789abcdef0123456789abcdef",
            ReceiptToken = "ait-rewarded-ad:0123456789abcdef0123456789abcdef",
            AdGroupId = "ait-ad-test-rewarded-id",
            RewardAmount = 1,
            RewardUnit = "랭킹전 티켓",
        };

        var json = JsonSerializer.Serialize(payload, JsonOptions);
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;

        Assert.Equal("20260719", root.GetProperty("dayId").GetString());
        Assert.Equal(
            "0123456789abcdef0123456789abcdef",
            root.GetProperty("claimId").GetString());
        Assert.Equal(
            "ait-rewarded-ad:0123456789abcdef0123456789abcdef",
            root.GetProperty("receiptToken").GetString());
        Assert.Equal("ait-ad-test-rewarded-id", root.GetProperty("adGroupId").GetString());
        Assert.Equal(1, root.GetProperty("rewardAmount").GetInt32());
        Assert.Equal("랭킹전 티켓", root.GetProperty("rewardUnit").GetString());
    }
}
