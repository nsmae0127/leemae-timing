using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Timing.Server.Authentication;
using Timing.Server.Tickets;

namespace Timing.Server.Tests;

public sealed class AuthenticationTests
{
    private readonly DevelopmentClientAuthenticator _developmentAuthenticator = new();
    private readonly AppsInTossGameUserKeyAuthenticator _appsInTossAuthenticator = new();

    [Theory]
    [InlineData("dev:player-1", true, "player-1")]
    [InlineData("dev:user.name_2", true, "user.name_2")]
    [InlineData("player-1", false, null)]
    [InlineData("dev:", false, null)]
    [InlineData("dev:bad user", false, null)]
    public async Task DevelopmentTokenValidationIsStrict(string token, bool succeeds, string? expectedUserId)
    {
        var result = await _developmentAuthenticator.AuthenticateAsync(token, CancellationToken.None);

        Assert.Equal(succeeds, result.Succeeded);
        Assert.Equal(expectedUserId, result.UserId);
    }

    [Fact]
    public async Task AppsInTossGameUserKeyTokenCreatesStableServerUserId()
    {
        const string token = """
            {
              "scheme": "appsInTossGameUserKey",
              "hash": "sandbox-user-hash_001",
              "runtime": "sandbox",
              "issuedAtUnixMs": 1766559600000
            }
            """;

        var first = await _appsInTossAuthenticator.AuthenticateAsync(token, CancellationToken.None);
        var second = await _appsInTossAuthenticator.AuthenticateAsync(token, CancellationToken.None);

        Assert.True(first.Succeeded);
        Assert.Equal(first.UserId, second.UserId);
        Assert.Matches("^toss-game-[A-Za-z0-9_-]{43}$", first.UserId);
        Assert.DoesNotContain("sandbox-user-hash", first.UserId);
    }

    [Theory]
    [InlineData("""{"scheme":"tossAuthorizationCode","authorizationCode":"code","referrer":"SANDBOX"}""")]
    [InlineData("""{"scheme":"appsInTossGameUserKey","hash":""}""")]
    [InlineData("""{"scheme":"appsInTossGameUserKey","hash":"bad user"}""")]
    [InlineData("""{"scheme":"appsInTossGameUserKey","hash":42}""")]
    [InlineData("not-json")]
    public async Task AppsInTossGameUserKeyTokenValidationIsStrict(string token)
    {
        var result = await _appsInTossAuthenticator.AuthenticateAsync(token, CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Null(result.UserId);
    }

    [Fact]
    public void DevelopmentAuthenticationIsRejectedOutsideDevelopmentEnvironment()
    {
        var validator = new AuthenticationOptionsValidator(new TestHostEnvironment("Production"));

        var result = validator.Validate(null, new AuthenticationOptions { Mode = "Development" });

        Assert.True(result.Failed);
    }

    [Fact]
    public void AppsInTossGameUserKeyAuthenticationIsAllowedOutsideDevelopmentEnvironment()
    {
        var validator = new AuthenticationOptionsValidator(new TestHostEnvironment("Production"));

        var result = validator.Validate(
            null,
            new AuthenticationOptions { Mode = AuthenticationOptions.AppsInTossGameUserKeyMode });

        Assert.False(result.Failed);
    }

    [Fact]
    public void UnknownAuthenticationModeIsRejected()
    {
        var validator = new AuthenticationOptionsValidator(new TestHostEnvironment("Development"));

        var result = validator.Validate(null, new AuthenticationOptions { Mode = "TossLogin" });

        Assert.True(result.Failed);
    }

    [Fact]
    public async Task DisabledShareReceiptVerifierRejectsEveryReceipt()
    {
        var verifier = new DisabledShareReceiptVerifier();

        var result = await verifier.VerifyAsync("user", "dev-share:receipt-0001", CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Null(result.ReceiptId);
    }

    private sealed class TestHostEnvironment(string environmentName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;

        public string ApplicationName { get; set; } = "Timing.Server.Tests";

        public string ContentRootPath { get; set; } = Directory.GetCurrentDirectory();

        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
