using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;

namespace Timing.Server.Authentication;

public sealed record AppleLoginRequest(string Challenge, string IdentityToken, string AuthorizationCode);
public sealed record AppleSession(string Subject, string UserId, string RefreshToken, long CheckedAtUnixMs);
public sealed record AppleDeletionJob(AppleSession Session, long RequestedAtUnixMs);

public sealed class AppleSessionService(AppleSessionStore store, IAppleIdentityClient apple, IDataProtectionProvider protection, TimeProvider clock)
    : IClientAuthenticator
{
    private readonly IDataProtector protector = protection.CreateProtector("Timing.AppleSession.v1");
    private static readonly TimeSpan SessionLifetime = TimeSpan.FromDays(30);
    public static string Hash(string value) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
    public static string RandomToken() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
    public static bool IsToken(string? value) => value is { Length: 64 } && value.All(char.IsAsciiHexDigit);

    public async Task<string> ChallengeAsync(CancellationToken ct)
    {
        var challenge = RandomToken();
        await store.SetAsync("challenge:" + Hash(challenge), "1", TimeSpan.FromMinutes(5), ct);
        return challenge;
    }

    public async Task<string?> SignInAsync(AppleLoginRequest request, CancellationToken ct)
    {
        if (!IsToken(request.Challenge) || request.AuthorizationCode is not { Length: > 0 and < 4096 } ||
            await store.TakeAsync("challenge:" + Hash(request.Challenge), ct) is null) return null;
        var subject = await apple.ValidateAsync(request.IdentityToken, Hash(request.Challenge), ct);
        if (subject is null) return null;
        var userId = "apple-user-" + Hash(subject);
        if (await store.GetAsync("deleting:" + userId, ct) is not null) return null;
        var tokens = await apple.ExchangeAsync(request.AuthorizationCode, false, ct);
        if (string.IsNullOrEmpty(tokens.RefreshToken) || await apple.ValidateAsync(tokens.IdentityToken, null, ct) != subject) return null;
        if (await store.GetAsync("deleting:" + userId, ct) is not null) return null;
        var generation = await store.GetAsync("generation:" + userId, ct) ?? "0";
        var token = RandomToken();
        var session = new AppleSession(subject, userId, tokens.RefreshToken, clock.GetUtcNow().ToUnixTimeMilliseconds());
        await store.SetAsync("session:" + Hash(token), protector.Protect(JsonSerializer.Serialize(session)), SessionLifetime, ct);
        await store.SetAsync("session-generation:" + Hash(token), generation, SessionLifetime, ct);
        await store.SetAsync("user-session:" + userId + ":" + Hash(token), "1", SessionLifetime, ct);
        return token;
    }

    public async Task<AppleSession?> ResolveAsync(string? token, CancellationToken ct)
    {
        if (!IsToken(token)) return null;
        var key = "session:" + Hash(token!);
        var encrypted = await store.GetAsync(key, ct);
        if (encrypted is null) return null;
        AppleSession? session;
        try { session = JsonSerializer.Deserialize<AppleSession>(protector.Unprotect(encrypted)); }
        catch (Exception error) when (error is CryptographicException or JsonException) { return null; }
        if (session is null || await store.GetAsync("deleting:" + session.UserId, ct) is not null) return null;
        var generation = await store.GetAsync("generation:" + session.UserId, ct) ?? "0";
        if (await store.GetAsync("session-generation:" + Hash(token!), ct) != generation) return null;
        if (clock.GetUtcNow().ToUnixTimeMilliseconds() - session.CheckedAtUnixMs > TimeSpan.FromHours(24).TotalMilliseconds)
        {
            AppleTokenResponse refreshed;
            try { refreshed = await apple.ExchangeAsync(session.RefreshToken, true, ct); }
            catch (HttpRequestException error) when (error.StatusCode == System.Net.HttpStatusCode.BadRequest)
            {
                await store.DeleteAsync(key, ct);
                return null;
            }
            if (await apple.ValidateAsync(refreshed.IdentityToken, null, ct) != session.Subject) return null;
            session = session with { RefreshToken = refreshed.RefreshToken, CheckedAtUnixMs = clock.GetUtcNow().ToUnixTimeMilliseconds() };
            await store.SetAsync(key, protector.Protect(JsonSerializer.Serialize(session)), SessionLifetime, ct);
            await store.SetAsync("session-generation:" + Hash(token!), generation, SessionLifetime, ct);
            await store.SetAsync("user-session:" + session.UserId + ":" + Hash(token!), "1", SessionLifetime, ct);
        }
        return session;
    }

    public async ValueTask<ClientAuthenticationResult> AuthenticateAsync(string token, CancellationToken ct)
    {
        try
        {
            using var json = JsonDocument.Parse(token);
            if (json.RootElement.GetProperty("scheme").GetString() != "appleSession") return ClientAuthenticationResult.Failure();
            var session = await ResolveAsync(json.RootElement.GetProperty("sessionToken").GetString(), ct);
            return session is null ? ClientAuthenticationResult.Failure() : ClientAuthenticationResult.Success(session.UserId);
        }
        catch (Exception error) when (error is JsonException or KeyNotFoundException or InvalidOperationException) { return ClientAuthenticationResult.Failure(); }
        catch (HttpRequestException) { return ClientAuthenticationResult.Failure(retryable: true); }
    }

    public async Task RevokeAsync(string token, AppleSession session, CancellationToken ct)
    {
        var job = new AppleDeletionJob(session, clock.GetUtcNow().ToUnixTimeMilliseconds());
        await store.BeginDeletionAsync(session.UserId, protector.Protect(JsonSerializer.Serialize(job)), ct);
        await store.DeleteAsync("session:" + Hash(token), ct);
    }

    public async Task ProcessDeletionAsync(string key, AppleUserDataDeletion deletion, CancellationToken ct)
    {
        var encrypted = await store.GetAsync(key, ct);
        if (encrypted is null) return;
        var job = JsonSerializer.Deserialize<AppleDeletionJob>(protector.Unprotect(encrypted))!;
        // Allow revoked live sockets and already-running writes to drain first.
        if (clock.GetUtcNow().ToUnixTimeMilliseconds() - job.RequestedAtUnixMs < 60_000) return;
        var session = job.Session;
        await apple.RevokeAsync(session.RefreshToken, ct);
        await deletion.DeleteAsync(session.UserId, ct);
        await foreach (var adKey in store.KeysAsync("ad-user:" + session.UserId + ":*", ct))
        {
            var claim = adKey.Split(':')[^1];
            await store.DeleteAsync("ad-opportunity:" + claim, ct);
            await store.DeleteAsync("ad-verified:" + claim, ct);
            await store.DeleteAsync(adKey, ct);
        }
        await foreach (var userKey in store.KeysAsync("user-session:" + session.UserId + ":*", ct))
        {
            var digest = userKey.Split(':')[^1];
            await store.DeleteAsync("session:" + digest, ct);
            await store.DeleteAsync("session-generation:" + digest, ct);
            await store.DeleteAsync(userKey, ct);
        }
        await store.CompleteDeletionAsync(session.UserId, ct);
    }
}
