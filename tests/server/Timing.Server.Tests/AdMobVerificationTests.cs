using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Options;
using Timing.Contracts;
using Timing.Server.Ads;
using Timing.Server.Progression;

namespace Timing.Server.Tests;

public sealed class AdMobVerificationTests
{
    [Theory]
    [InlineData("2222222222", "1", "랭킹전 티켓", true)]
    [InlineData("ca-app-pub-1111111111111111/2222222222", "1", "랭킹전 티켓", true)]
    [InlineData("1234567890", "1", "랭킹전 티켓", true)]
    [InlineData("3333333333", "1", "랭킹전 티켓", false)]
    [InlineData("2222222222", "2", "랭킹전 티켓", false)]
    [InlineData("2222222222", "1", "coins", false)]
    public async Task ConsoleSetupVerifiesSignatureWithoutCreatingAReward(string adUnit, string amount, string item, bool expected)
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var http = new HttpClient(new AppleAuthenticationTests.JsonHandler(JsonSerializer.Serialize(new { keys = new[] { new { keyId = 123, pem = key.ExportSubjectPublicKeyInfoPem() } } })));
        var clock = TimeProvider.System;
        var calendar = new GameCalendar(clock, Options.Create(new GameCalendarOptions()));
        var store = AppleAuthenticationTests.CreateMemoryStore(clock);
        const string unit = "ca-app-pub-1111111111111111/2222222222";
        var verifier = new AdMobRewardVerifier(store, Options.Create(new IosAdsOptions { RewardedAdUnitId = unit }), calendar, http, clock);
        var raw = $"ad_network=1&ad_unit={adUnit}&custom_data=timing-admob-setup&reward_amount={amount}&reward_item={Uri.EscapeDataString(item)}&timestamp={clock.GetUtcNow().ToUnixTimeMilliseconds()}&transaction_id=setup-check&user_id=timing-admob-setup";
        var signature = WebEncoders.Base64UrlEncode(key.SignData(Encoding.UTF8.GetBytes(raw), HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence));
        var callback = "?" + raw + "&signature=" + signature + "&key_id=123";
        Assert.Equal(expected, await verifier.VerifyCallbackAsync(callback, default));
        Assert.False(await verifier.VerifyCallbackAsync(callback.Replace("setup-check", "tampered"), default));
        Assert.False(await verifier.VerifyCallbackAsync(callback + "&user_id=apple-user-one", default));
        await foreach (var _ in store.KeysAsync("ad-", default)) Assert.Fail("Console setup must not create any reward data.");
    }

    [Fact]
    public async Task ConsoleSetupAcceptsPercentDecodedSignatureAndNeverGrantsARealClaim()
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var http = new HttpClient(new AppleAuthenticationTests.JsonHandler(JsonSerializer.Serialize(new { keys = new[] { new { keyId = 123, pem = key.ExportSubjectPublicKeyInfoPem() } } })));
        var clock = TimeProvider.System;
        var calendar = new GameCalendar(clock, Options.Create(new GameCalendarOptions()));
        var store = AppleAuthenticationTests.CreateMemoryStore(clock);
        const string unit = "ca-app-pub-1111111111111111/2222222222";
        var verifier = new AdMobRewardVerifier(store, Options.Create(new IosAdsOptions { RewardedAdUnitId = unit }), calendar, http, clock);
        var raw = $"ad_network=1&ad_unit=1234567890&custom_data=timing-admob-setup&reward_amount=1&reward_item={Uri.EscapeDataString("랭킹전 티켓")}&timestamp={clock.GetUtcNow().ToUnixTimeMilliseconds()}&transaction_id=setup-check&user_id=timing-admob-setup";
        string Signed(string data) => "?" + data + "&signature=" + WebEncoders.Base64UrlEncode(key.SignData(Encoding.UTF8.GetBytes(Uri.UnescapeDataString(data)), HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence)) + "&key_id=123";
        Assert.True(await verifier.VerifyCallbackAsync(Signed(raw), default));
        Assert.False(await verifier.VerifyCallbackAsync(Signed(raw).Replace("setup-check", "tampered"), default));
        var id = await verifier.CreateOpportunityAsync("apple-user-one", default);
        var realUserWithConsoleUnit = raw.Replace("custom_data=timing-admob-setup", "custom_data=" + id).Replace("user_id=timing-admob-setup", "user_id=apple-user-one");
        Assert.False(await verifier.VerifyCallbackAsync(Signed(realUserWithConsoleUnit), default));
        Assert.Null(await store.GetAsync("ad-verified:" + id, default));
    }

    [Fact]
    public async Task RewardRequiresSignedCallbackBoundToAccountDayAndAdUnit()
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        using var http = new HttpClient(new AppleAuthenticationTests.JsonHandler(JsonSerializer.Serialize(new { keys = new[] { new { keyId = 123, pem = key.ExportSubjectPublicKeyInfoPem() } } })));
        var clock = TimeProvider.System;
        var calendar = new GameCalendar(clock, Options.Create(new GameCalendarOptions()));
        var store = AppleAuthenticationTests.CreateMemoryStore(clock);
        const string unit = "ca-app-pub-1111111111111111/2222222222";
        var verifier = new AdMobRewardVerifier(store, Options.Create(new IosAdsOptions { RewardedAdUnitId = unit }), calendar, http, clock);
        var id = await verifier.CreateOpportunityAsync("apple-user-one", default);
        var raw = $"ad_network=1&ad_unit=2222222222&custom_data={id}&reward_amount=1&reward_item={Uri.EscapeDataString("랭킹전 티켓")}&timestamp={clock.GetUtcNow().ToUnixTimeMilliseconds()}&transaction_id=transaction-one&user_id=apple-user-one";
        var signature = WebEncoders.Base64UrlEncode(key.SignData(Encoding.UTF8.GetBytes(raw), HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence));
        var callback = "?" + raw + "&signature=" + signature + "&key_id=123";
        Assert.False(await verifier.VerifyCallbackAsync(callback.Replace("reward_amount=1", "reward_amount=9"), default));
        Assert.False(await verifier.VerifyCallbackAsync(callback + "&user_id=attacker", default));
        Assert.True(await verifier.VerifyCallbackAsync(callback, default));
        var claim = new ClaimAdRewardPayload { DayId = calendar.GetCurrent().DayId, ClaimId = id, AdGroupId = unit,
            ReceiptToken = "admob-rewarded-ad:" + id, RewardAmount = 1, RewardUnit = "랭킹전 티켓" };
        var result = await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default);
        Assert.True(result.Succeeded);
        Assert.Equal("admob:transaction-one", result.OperationId);
        Assert.False((await verifier.VerifyAsync("attacker", claim.DayId, claim, default)).Succeeded);
        Assert.False((await verifier.VerifyAsync("apple-user-one", "20000101", claim, default)).Succeeded);
        await store.DeleteAsync("ad-verified:" + id, default);
        var pending = await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default);
        Assert.False(pending.Succeeded);
        Assert.True(pending.Pending); // A delayed callback must retain the client's recovery receipt.
        Assert.True(await verifier.VerifyCallbackAsync(callback, default));
        Assert.True((await verifier.VerifyAsync("apple-user-one", claim.DayId, claim, default)).Succeeded);
    }
}
