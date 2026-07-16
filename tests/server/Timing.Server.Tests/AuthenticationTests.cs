using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Timing.Server.Authentication;
using Timing.Server.Tickets;

namespace Timing.Server.Tests;

public sealed class AuthenticationTests
{
    private readonly DevelopmentClientAuthenticator _developmentAuthenticator = new();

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
    public async Task AppsInTossLoginTokenCreatesStableServerUserIdAfterServerVerification()
    {
        var loginApi = new FakeAppsInTossLoginApi(443731103);
        var authenticator = new AppsInTossLoginAuthenticator(loginApi);
        const string firstToken = """
            {
              "scheme": "appsInTossLogin",
              "authorizationCode": "one-time-code_001",
              "referrer": "SANDBOX"
            }
            """;
        const string secondToken = """
            {
              "scheme": "appsInTossLogin",
              "authorizationCode": "one-time-code_002",
              "referrer": "SANDBOX"
            }
            """;

        var first = await authenticator.AuthenticateAsync(firstToken, CancellationToken.None);
        var second = await authenticator.AuthenticateAsync(secondToken, CancellationToken.None);

        Assert.True(first.Succeeded);
        Assert.Equal(first.UserId, second.UserId);
        Assert.Matches("^toss-user-[A-Za-z0-9_-]{43}$", first.UserId);
        Assert.DoesNotContain("443731103", first.UserId);
        Assert.Equal(2, loginApi.CallCount);
    }

    [Theory]
    [InlineData("""{"scheme":"appsInTossLogin","authorizationCode":"code","referrer":"UNKNOWN"}""")]
    [InlineData("""{"scheme":"appsInTossLogin","authorizationCode":"bad code","referrer":"DEFAULT"}""")]
    [InlineData("""{"scheme":"appsInTossLogin","authorizationCode":"","referrer":"SANDBOX"}""")]
    [InlineData("""{"scheme":"appsInTossGameUserKey","hash":""}""")]
    [InlineData("not-json")]
    public async Task AppsInTossLoginTokenValidationIsStrict(string token)
    {
        var loginApi = new FakeAppsInTossLoginApi(443731103);
        var authenticator = new AppsInTossLoginAuthenticator(loginApi);

        var result = await authenticator.AuthenticateAsync(token, CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Null(result.UserId);
        Assert.Equal(0, loginApi.CallCount);
    }

    [Fact]
    public async Task AppsInTossLoginRejectsCodeWhenTossCannotVerifyIt()
    {
        var authenticator = new AppsInTossLoginAuthenticator(
            new FakeAppsInTossLoginApi(AppsInTossLoginResult.Rejected()));
        const string token =
            """{"scheme":"appsInTossLogin","authorizationCode":"expired-code","referrer":"DEFAULT"}""";

        var result = await authenticator.AuthenticateAsync(token, CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Null(result.UserId);
    }

    [Fact]
    public async Task AppsInTossLoginMarksTossDependencyFailuresAsRetryable()
    {
        var authenticator = new AppsInTossLoginAuthenticator(
            new FakeAppsInTossLoginApi(AppsInTossLoginResult.TemporarilyUnavailable()));
        const string token =
            """{"scheme":"appsInTossLogin","authorizationCode":"code","referrer":"DEFAULT"}""";

        var result = await authenticator.AuthenticateAsync(token, CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.True(result.Retryable);
    }

    [Fact]
    public void DevelopmentAuthenticationIsRejectedOutsideDevelopmentEnvironment()
    {
        var validator = new AuthenticationOptionsValidator(new TestHostEnvironment("Production"));

        var result = validator.Validate(null, new AuthenticationOptions { Mode = "Development" });

        Assert.True(result.Failed);
    }

    [Fact]
    public void AppsInTossLoginAuthenticationRequiresMtlsMaterial()
    {
        var validator = new AuthenticationOptionsValidator(new TestHostEnvironment("Production"));

        var result = validator.Validate(
            null,
            new AuthenticationOptions { Mode = AuthenticationOptions.AppsInTossLoginMode });

        Assert.True(result.Failed);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(3001)]
    public void AppsInTossLoginRejectsRequestBudgetsOutsideOfficialLimit(int requestsPerMinute)
    {
        var validator = new AuthenticationOptionsValidator(new TestHostEnvironment("Production"));

        var result = validator.Validate(
            null,
            new AuthenticationOptions
            {
                Mode = AuthenticationOptions.AppsInTossLoginMode,
                TossApiMaximumRequestsPerMinute = requestsPerMinute,
            });

        Assert.True(result.Failed);
        Assert.Contains("between 2 and 3000", result.FailureMessage);
    }

    [Fact]
    public void AppsInTossLoginAuthenticationAcceptsMatchingMtlsMaterialWithoutEkuRestriction()
    {
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest(
            "CN=timing-test",
            rsa,
            HashAlgorithmName.SHA256,
            RSASignaturePadding.Pkcs1);
        using var certificate = request.CreateSelfSigned(
            DateTimeOffset.UtcNow.AddMinutes(-1),
            DateTimeOffset.UtcNow.AddDays(1));
        var directory = Directory.CreateTempSubdirectory("timing-auth-test-");
        var certificatePath = Path.Combine(directory.FullName, "client.pem");
        var keyPath = Path.Combine(directory.FullName, "client.key");
        File.WriteAllText(certificatePath, certificate.ExportCertificatePem());
        File.WriteAllText(keyPath, rsa.ExportPkcs8PrivateKeyPem());

        try
        {
            var validator = new AuthenticationOptionsValidator(new TestHostEnvironment("Production"));
            var result = validator.Validate(
                null,
                new AuthenticationOptions
                {
                    Mode = AuthenticationOptions.AppsInTossLoginMode,
                    MtlsCertificatePath = certificatePath,
                    MtlsPrivateKeyPath = keyPath,
                });

            Assert.False(result.Failed);
        }
        finally
        {
            directory.Delete(true);
        }
    }

    [Theory]
    [InlineData("1.3.6.1.5.5.7.3.2")]
    [InlineData("2.5.29.37.0")]
    public void AppsInTossLoginAuthenticationAcceptsClientOrUnrestrictedEku(string ekuOid)
    {
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest(
            "CN=timing-client-auth-test",
            rsa,
            HashAlgorithmName.SHA256,
            RSASignaturePadding.Pkcs1);
        var usages = new OidCollection { new Oid(ekuOid) };
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(usages, critical: true));
        using var certificate = request.CreateSelfSigned(
            DateTimeOffset.UtcNow.AddMinutes(-1),
            DateTimeOffset.UtcNow.AddDays(1));
        var directory = Directory.CreateTempSubdirectory("timing-client-auth-test-");
        var certificatePath = Path.Combine(directory.FullName, "client.pem");
        var keyPath = Path.Combine(directory.FullName, "client.key");
        File.WriteAllText(certificatePath, certificate.ExportCertificatePem());
        File.WriteAllText(keyPath, rsa.ExportPkcs8PrivateKeyPem());

        try
        {
            var validator = new AuthenticationOptionsValidator(new TestHostEnvironment("Production"));
            var result = validator.Validate(
                null,
                new AuthenticationOptions
                {
                    Mode = AuthenticationOptions.AppsInTossLoginMode,
                    MtlsCertificatePath = certificatePath,
                    MtlsPrivateKeyPath = keyPath,
                });

            Assert.False(result.Failed);
        }
        finally
        {
            directory.Delete(true);
        }
    }

    [Fact]
    public void AppsInTossLoginAuthenticationRejectsServerAuthenticationOnlyEku()
    {
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest(
            "CN=timing-server-auth-only-test",
            rsa,
            HashAlgorithmName.SHA256,
            RSASignaturePadding.Pkcs1);
        var usages = new OidCollection { new Oid("1.3.6.1.5.5.7.3.1") };
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(usages, critical: true));
        using var certificate = request.CreateSelfSigned(
            DateTimeOffset.UtcNow.AddMinutes(-1),
            DateTimeOffset.UtcNow.AddDays(1));
        var directory = Directory.CreateTempSubdirectory("timing-server-auth-only-test-");
        var certificatePath = Path.Combine(directory.FullName, "client.pem");
        var keyPath = Path.Combine(directory.FullName, "client.key");
        File.WriteAllText(certificatePath, certificate.ExportCertificatePem());
        File.WriteAllText(keyPath, rsa.ExportPkcs8PrivateKeyPem());

        try
        {
            var validator = new AuthenticationOptionsValidator(new TestHostEnvironment("Production"));
            var result = validator.Validate(
                null,
                new AuthenticationOptions
                {
                    Mode = AuthenticationOptions.AppsInTossLoginMode,
                    MtlsCertificatePath = certificatePath,
                    MtlsPrivateKeyPath = keyPath,
                });

            Assert.True(result.Failed);
            Assert.Contains("TLS Web Client Authentication", result.FailureMessage);
        }
        finally
        {
            directory.Delete(true);
        }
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

    private sealed class FakeAppsInTossLoginApi : IAppsInTossLoginApi
    {
        private readonly AppsInTossLoginResult _result;

        public FakeAppsInTossLoginApi(long userKey)
            : this(AppsInTossLoginResult.Success(userKey))
        {
        }

        public FakeAppsInTossLoginApi(AppsInTossLoginResult result)
        {
            _result = result;
        }

        public int CallCount { get; private set; }

        public ValueTask<AppsInTossLoginResult> ResolveUserKeyAsync(
            string authorizationCode,
            string referrer,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            CallCount++;
            return ValueTask.FromResult(_result);
        }
    }
}
