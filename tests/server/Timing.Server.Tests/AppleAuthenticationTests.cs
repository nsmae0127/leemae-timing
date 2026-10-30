using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using StackExchange.Redis;
using Timing.Server.Authentication;
using Timing.Server.Infrastructure.Redis;
using Timing.Server.Infrastructure.Storage;

namespace Timing.Server.Tests;

public sealed class AppleAuthenticationTests
{
    [Theory]
    [InlineData("com.leemae.timing", "https://appleid.apple.com", "nonce", true)]
    [InlineData("other.app", "https://appleid.apple.com", "nonce", false)]
    [InlineData("com.leemae.timing", "https://attacker.example", "nonce", false)]
    [InlineData("com.leemae.timing", "https://appleid.apple.com", "wrong", false)]
    public async Task IdentityValidationRequiresAppleSignatureAudienceIssuerAndNonce(string audience, string issuer, string nonce, bool accepted)
    {
        using var rsa = RSA.Create(2048);
        var key = new RsaSecurityKey(rsa) { KeyId = "apple-test" };
        var parameters = rsa.ExportParameters(false);
        var jwks = JsonSerializer.Serialize(new { keys = new[] { new { kty = "RSA", kid = "apple-test", alg = "RS256", use = "sig", n = Base64UrlEncoder.Encode(parameters.Modulus!), e = Base64UrlEncoder.Encode(parameters.Exponent!) } } });
        using var http = new HttpClient(new JsonHandler(jwks));
        var client = new AppleIdentityClient(http, Options.Create(new AppleOptions()), TimeProvider.System);
        var token = new JsonWebTokenHandler().CreateToken(new SecurityTokenDescriptor
        {
            Issuer = issuer, Audience = audience, Expires = DateTime.UtcNow.AddMinutes(5),
            Claims = new Dictionary<string, object> { ["sub"] = "apple-subject", ["nonce"] = nonce },
            SigningCredentials = new SigningCredentials(key, SecurityAlgorithms.RsaSha256)
        });
        Assert.Equal(accepted ? "apple-subject" : null, await client.ValidateAsync(token, "nonce", default));
        Assert.Null(await client.ValidateAsync(token[..^8] + "AAAAAAAA", "nonce", default));
    }

    [Fact]
    public async Task SessionSurvivesReconnectAndChallengeCannotBeReused()
    {
        var (service, _, _) = CreateService();
        var challenge = await service.ChallengeAsync(default);
        var request = new AppleLoginRequest(challenge, "identity", "code");
        var token = await service.SignInAsync(request, default);
        Assert.NotNull(token);
        Assert.Null(await service.SignInAsync(request, default));
        var result = await service.AuthenticateAsync(JsonSerializer.Serialize(new { scheme = "appleSession", sessionToken = token }), default);
        Assert.True(result.Succeeded);
        Assert.StartsWith("apple-user-", result.UserId);
        Assert.False((await service.AuthenticateAsync("dev:ios-simulator", default)).Succeeded);
        Assert.False((await service.AuthenticateAsync(JsonSerializer.Serialize(new { scheme = "appleSession", sessionToken = new string('a', 64) }), default)).Succeeded);
    }

    [Fact]
    public async Task DeletionRevokesEverySessionAndBlocksSignInUntilErasure()
    {
        var (service, store, _) = CreateService();
        async Task<string> Login() => (await service.SignInAsync(new(await service.ChallengeAsync(default), "identity", "code"), default))!;
        var first = await Login();
        var second = await Login();
        var session = (await service.ResolveAsync(first, default))!;
        await service.RevokeAsync(first, session, default);
        Assert.Null(await service.ResolveAsync(first, default));
        Assert.Null(await service.ResolveAsync(second, default));
        Assert.NotNull(await store.GetAsync("deletion:" + session.UserId, default));
        Assert.Null(await service.SignInAsync(new(await service.ChallengeAsync(default), "identity", "code"), default));
    }

    [Fact]
    public async Task ExpiredChallengeAndMismatchedCodeSubjectAreRejected()
    {
        var (service, _, clock) = CreateService();
        var challenge = await service.ChallengeAsync(default);
        clock.Advance(TimeSpan.FromMinutes(6));
        Assert.Null(await service.SignInAsync(new(challenge, "identity", "code"), default));
        Assert.Null(await service.SignInAsync(new(await service.ChallengeAsync(default), "wrong-subject", "code"), default));
    }

    private static (AppleSessionService, AppleSessionStore, ManualTimeProvider) CreateService()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.UtcNow);
        var store = CreateMemoryStore(clock);
        return (new(store, new FakeAppleClient(), new EphemeralDataProtectionProvider(), clock), store, clock);
    }
    internal static AppleSessionStore CreateMemoryStore(TimeProvider clock) => new(new UnusedRedis(),
        Options.Create(new StorageOptions { Mode = "Memory" }), Options.Create(new AppleOptions()), clock);
    private sealed class FakeAppleClient : IAppleIdentityClient
    {
        public Task<string?> ValidateAsync(string token, string? nonce, CancellationToken ct) => Task.FromResult<string?>(token == "wrong-subject" ? "different" : "subject");
        public Task<AppleTokenResponse> ExchangeAsync(string value, bool refresh, CancellationToken ct) => Task.FromResult(new AppleTokenResponse("identity", "refresh"));
        public Task RevokeAsync(string token, CancellationToken ct) => Task.CompletedTask;
    }
    internal sealed class JsonHandler(string json) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(json) });
    }
    private sealed class UnusedRedis : IRedisConnectionProvider
    {
        public Task<IConnectionMultiplexer> GetConnectionAsync(CancellationToken ct) => throw new InvalidOperationException("Unexpected Redis access.");
    }
}
