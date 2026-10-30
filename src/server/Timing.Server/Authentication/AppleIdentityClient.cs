using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Timing.Server.Authentication;

public interface IAppleIdentityClient
{
    Task<string?> ValidateAsync(string token, string? nonce, CancellationToken cancellationToken);
    Task<AppleTokenResponse> ExchangeAsync(string value, bool refresh, CancellationToken cancellationToken);
    Task RevokeAsync(string refreshToken, CancellationToken cancellationToken);
}

public sealed record AppleTokenResponse(string IdentityToken, string RefreshToken);

public sealed class AppleIdentityClient(HttpClient http, IOptions<AppleOptions> options, TimeProvider clock)
    : IAppleIdentityClient
{
    public const string Issuer = "https://appleid.apple.com";
    private readonly SemaphoreSlim keyGate = new(1, 1);
    private IList<SecurityKey> keys = [];
    private DateTimeOffset keysExpire;
    private DateTimeOffset keysFetched;
    private readonly JsonWebTokenHandler handler = new() { MaximumTokenSizeInBytes = 16_384 };

    public async Task<string?> ValidateAsync(string token, string? nonce, CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(token) || token.Length > 16_384 || !handler.CanReadToken(token)) return null;
        string? keyId;
        try { keyId = handler.ReadJsonWebToken(token).Kid; }
        catch (Exception error) when (error is ArgumentException or SecurityTokenException) { return null; }
        await keyGate.WaitAsync(cancellationToken);
        try
        {
            if (clock.GetUtcNow() >= keysExpire ||
                (keys.All(key => key.KeyId != keyId) && clock.GetUtcNow() - keysFetched >= TimeSpan.FromMinutes(1)))
            {
                using var response = await http.GetAsync(Issuer + "/auth/keys", cancellationToken);
                response.EnsureSuccessStatusCode();
                keys = new JsonWebKeySet(await response.Content.ReadAsStringAsync(cancellationToken)).GetSigningKeys();
                keysExpire = clock.GetUtcNow().AddMinutes(30);
                keysFetched = clock.GetUtcNow();
            }
        }
        finally { keyGate.Release(); }

        var validation = await handler.ValidateTokenAsync(token, new TokenValidationParameters
        {
            ValidateIssuer = true, ValidIssuer = Issuer,
            ValidateAudience = true, ValidAudience = options.Value.BundleId,
            ValidateIssuerSigningKey = true, IssuerSigningKeys = keys,
            RequireSignedTokens = true, RequireExpirationTime = true,
            ValidateLifetime = true, ClockSkew = TimeSpan.FromSeconds(30),
            ValidAlgorithms = [SecurityAlgorithms.RsaSha256],
        });
        if (!validation.IsValid) return null;
        var jwt = (JsonWebToken)validation.SecurityToken;
        if (nonce is not null && (!jwt.TryGetClaim("nonce", out var claim) || claim.Value != nonce)) return null;
        return string.IsNullOrWhiteSpace(jwt.Subject) || jwt.Subject.Length > 256 ? null : jwt.Subject;
    }

    public async Task<AppleTokenResponse> ExchangeAsync(string value, bool refresh, CancellationToken cancellationToken)
    {
        var body = await BaseFormAsync(cancellationToken);
        body["grant_type"] = refresh ? "refresh_token" : "authorization_code";
        body[refresh ? "refresh_token" : "code"] = value;
        using var response = await http.PostAsync(Issuer + "/auth/token", new FormUrlEncodedContent(body), cancellationToken);
        response.EnsureSuccessStatusCode();
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
        return new(json.RootElement.GetProperty("id_token").GetString()!,
            json.RootElement.TryGetProperty("refresh_token", out var replacement) ? replacement.GetString()! : (refresh ? value : ""));
    }

    public async Task RevokeAsync(string refreshToken, CancellationToken cancellationToken)
    {
        var body = await BaseFormAsync(cancellationToken);
        body["token"] = refreshToken;
        body["token_type_hint"] = "refresh_token";
        using var response = await http.PostAsync(Issuer + "/auth/revoke", new FormUrlEncodedContent(body), cancellationToken);
        response.EnsureSuccessStatusCode();
    }

    private async Task<Dictionary<string, string>> BaseFormAsync(CancellationToken ct)
    {
        using var key = ECDsa.Create();
        key.ImportFromPem(await File.ReadAllTextAsync(options.Value.PrivateKeyPath, ct));
        var secret = handler.CreateToken(new SecurityTokenDescriptor
        {
            Issuer = options.Value.TeamId, Audience = Issuer,
            Claims = new Dictionary<string, object> { ["sub"] = options.Value.BundleId },
            IssuedAt = clock.GetUtcNow().UtcDateTime, Expires = clock.GetUtcNow().AddMinutes(5).UtcDateTime,
            SigningCredentials = new SigningCredentials(new ECDsaSecurityKey(key) { KeyId = options.Value.KeyId, CryptoProviderFactory = new CryptoProviderFactory { CacheSignatureProviders = false } }, SecurityAlgorithms.EcdsaSha256),
        });
        return new() { ["client_id"] = options.Value.BundleId, ["client_secret"] = secret };
    }
}
