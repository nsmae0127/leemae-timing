using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Options;
using Timing.Contracts;
using Timing.Server.Authentication;
using Timing.Server.Progression;
using Timing.Server.Tickets;

namespace Timing.Server.Ads;

public sealed record AdMobOpportunity(string UserId, string DayId, string AdUnitId);

public sealed class AdMobRewardVerifier(AppleSessionStore store, IOptions<IosAdsOptions> options, GameCalendar calendar,
    HttpClient http, TimeProvider clock, ILogger<AdMobRewardVerifier>? logger = null) : IAdRewardVerifier
{
    // These values are entered only in AdMob's console URL verification tool.
    // A signed setup callback is acknowledged without creating reward records.
    private const string SetupMarker = "timing-admob-setup";
    private readonly SemaphoreSlim keyGate = new(1, 1);
    private Dictionary<string, string> keys = [];
    private DateTimeOffset keysExpire;
    private DateTimeOffset keysFetched;
    public static bool IsClaimId(string? id) => id is { Length: 32 } && id.All(char.IsAsciiHexDigit);

    public async Task<string> CreateOpportunityAsync(string userId, CancellationToken ct)
    {
        var id = Guid.NewGuid().ToString("N");
        await store.SetAsync("ad-opportunity:" + id, JsonSerializer.Serialize(new AdMobOpportunity(userId, calendar.GetCurrent().DayId, options.Value.RewardedAdUnitId)), TimeSpan.FromHours(1), ct);
        await store.SetAsync("ad-user:" + userId + ":" + id, "1", TimeSpan.FromHours(25), ct);
        return id;
    }

    public async Task<bool> VerifyCallbackAsync(string query, CancellationToken ct)
    {
        if (query.Length > 16_384 || !options.Value.RewardedEnabled) return false;
        var raw = query.TrimStart('?');
        var signatureOffset = raw.IndexOf("&signature=", StringComparison.Ordinal);
        if (signatureOffset < 0) return false;
        var tail = raw[(signatureOffset + 1)..].Split('&');
        if (tail.Length != 2 || !tail[1].StartsWith("key_id=", StringComparison.Ordinal)) return false;
        var values = QueryHelpers.ParseQuery(query);
        if (values.Any(pair => pair.Value.Count != 1)) return false;
        string Value(string key) => values.TryGetValue(key, out var value) ? value.ToString() : "";
        var setup = Value("custom_data") == SetupMarker && Value("user_id") == SetupMarker;
        if (setup)
            logger?.LogWarning("AdMob console setup received: adUnit={AdUnit}, amount={Amount}, item={Item}, timestamp={Timestamp}, keyId={KeyId}",
                Value("ad_unit")[..Math.Min(Value("ad_unit").Length, 64)], Value("reward_amount")[..Math.Min(Value("reward_amount").Length, 16)],
                Value("reward_item")[..Math.Min(Value("reward_item").Length, 64)], Value("timestamp")[..Math.Min(Value("timestamp").Length, 32)], Value("key_id")[..Math.Min(Value("key_id").Length, 32)]);
        if (!long.TryParse(Value("timestamp"), out var timestamp) ||
            Math.Abs((double)clock.GetUtcNow().ToUnixTimeMilliseconds() - timestamp) > TimeSpan.FromHours(1).TotalMilliseconds ||
            (!setup && !IsClaimId(Value("custom_data"))) || Value("transaction_id").Length is < 1 or > 256) return false;
        var id = Value("custom_data");
        var expectedUnit = options.Value.RewardedAdUnitId;
        if (!setup)
        {
            var opportunityJson = await store.GetAsync("ad-opportunity:" + id, ct);
            if (opportunityJson is null) return false;
            var opportunity = JsonSerializer.Deserialize<AdMobOpportunity>(opportunityJson)!;
            if (await store.GetAsync("deleting:" + opportunity.UserId, ct) is not null || Value("user_id") != opportunity.UserId) return false;
            expectedUnit = opportunity.AdUnitId;
        }
        // AdMob's console sends this fixed ad_unit when verifying a callback URL.
        // It is accepted only with both setup markers and never creates a reward.
        var consoleUnit = setup && Value("ad_unit") == "1234567890";
        if ((!consoleUnit && Value("ad_unit") != expectedUnit && Value("ad_unit") != expectedUnit.Split('/')[^1]) || Value("reward_amount") != "1" || Value("reward_item") != "랭킹전 티켓") return false;

        await keyGate.WaitAsync(ct);
        try
        {
            if (clock.GetUtcNow() >= keysExpire ||
                (!keys.ContainsKey(Value("key_id")) && clock.GetUtcNow() - keysFetched >= TimeSpan.FromMinutes(1)))
            {
                using var response = await http.GetAsync("https://www.gstatic.com/admob/reward/verifier-keys.json", ct);
                response.EnsureSuccessStatusCode();
                using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct));
                keys = json.RootElement.GetProperty("keys").EnumerateArray().ToDictionary(key => key.GetProperty("keyId").ToString(), key => key.GetProperty("pem").GetString()!);
                keysExpire = clock.GetUtcNow().AddHours(6);
                keysFetched = clock.GetUtcNow();
            }
        }
        finally { keyGate.Release(); }
        if (!keys.TryGetValue(Value("key_id"), out var pem)) return false;
        try
        {
            using var key = ECDsa.Create();
            key.ImportFromPem(pem);
            var signedContent = raw[..signatureOffset];
            var signature = WebEncoders.Base64UrlDecode(Value("signature"));
            if (!key.VerifyData(Encoding.UTF8.GetBytes(signedContent), signature, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence))
            {
                // Google's Tink reference verifier uses URI.getQuery(), which
                // percent-decodes Unicode reward names while preserving '+'.
                var decodedContent = Uri.UnescapeDataString(signedContent);
                if (decodedContent == signedContent || !key.VerifyData(Encoding.UTF8.GetBytes(decodedContent), signature, HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence)) return false;
            }
        }
        catch (Exception error) when (error is CryptographicException or FormatException) { return false; }
        if (setup)
        {
            logger?.LogWarning("AdMob console setup signature verified; no reward granted.");
            return true;
        }
        await store.SetAsync("ad-verified:" + id, Value("transaction_id"), TimeSpan.FromHours(24), ct);
        return true;
    }

    public async ValueTask<AdRewardVerification> VerifyAsync(string userId, string dayId, ClaimAdRewardPayload claim, CancellationToken ct)
    {
        if (!options.Value.RewardedEnabled || !IsClaimId(claim.ClaimId) || claim.DayId != dayId ||
            claim.AdGroupId != options.Value.RewardedAdUnitId || claim.RewardAmount != 1 || claim.RewardUnit != "랭킹전 티켓" ||
            claim.ReceiptToken != "admob-rewarded-ad:" + claim.ClaimId) return new(false, null);
        var json = await store.GetAsync("ad-opportunity:" + claim.ClaimId, ct);
        if (json is null) return new(false, null);
        var opportunity = JsonSerializer.Deserialize<AdMobOpportunity>(json)!;
        if (opportunity.UserId != userId || opportunity.DayId != dayId) return new(false, null);
        // Google's callback can arrive shortly after the native reward event.
        for (var attempt = 0; attempt < 6; attempt++)
        {
            var transaction = await store.GetAsync("ad-verified:" + claim.ClaimId, ct);
            if (transaction is not null) return new(true, "admob:" + transaction);
            if (attempt < 5) await Task.Delay(500, ct);
        }
        return new(false, null, Pending: true);
    }
}
