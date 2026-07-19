using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Timing.Contracts;
using Timing.Server.Tickets;

namespace Timing.Server.Tests;

public sealed class AdRewardVerifierTests
{
    private const string ClaimId = "0123456789abcdef0123456789abcdef";
    private const string LiveAdGroupId = "ait.live.43daa14da3ae487b";

    [Fact]
    public async Task VerifierAcceptsTheExactServerConfiguredReward()
    {
        var verifier = CreateVerifier(AdRewardOptions.TestAdGroupId);

        var result = await verifier.VerifyAsync(
            "authenticated-user",
            "20260719",
            CreateClaim(),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.Equal(
            $"ait-rewarded-ad:{AdRewardOptions.TestAdGroupId}:{ClaimId}",
            result.OperationId);
    }

    [Theory]
    [InlineData("day")]
    [InlineData("claimId")]
    [InlineData("receipt")]
    [InlineData("adGroupId")]
    [InlineData("amount")]
    [InlineData("unit")]
    public async Task VerifierRejectsAnyClaimFieldDrift(string field)
    {
        var verifier = CreateVerifier(AdRewardOptions.TestAdGroupId);
        var claim = CreateClaim();
        switch (field)
        {
            case "day": claim.DayId = "20260718"; break;
            case "claimId": claim.ClaimId = "not-a-claim"; break;
            case "receipt": claim.ReceiptToken = "ait-rewarded-ad:forged"; break;
            case "adGroupId": claim.AdGroupId = LiveAdGroupId; break;
            case "amount": claim.RewardAmount = 2; break;
            case "unit": claim.RewardUnit = "랭킹 티켓"; break;
        }

        var result = await verifier.VerifyAsync(
            "authenticated-user",
            "20260719",
            claim,
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Null(result.OperationId);
    }

    [Fact]
    public async Task VerifierFailsClosedWhenAdGroupConfigurationIsEmpty()
    {
        var verifier = CreateVerifier(string.Empty);

        var result = await verifier.VerifyAsync(
            "authenticated-user",
            "20260719",
            CreateClaim(),
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Null(result.OperationId);
    }

    [Fact]
    public async Task VerifierRequiresAnAuthenticatedUser()
    {
        var verifier = CreateVerifier(AdRewardOptions.TestAdGroupId);

        var result = await verifier.VerifyAsync(
            string.Empty,
            "20260719",
            CreateClaim(),
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Null(result.OperationId);
    }

    [Fact]
    public async Task CompatibilityReceiptIsNotTreatedAsSignedProof()
    {
        // Apps in Toss has no signed rewarded-ad receipt or server callback. This
        // client-generated token is accepted only as an idempotency key after all
        // exact server-owned fields match; the repository enforces the daily cap.
        var verifier = CreateVerifier(AdRewardOptions.TestAdGroupId);
        var claim = CreateClaim();
        claim.ReceiptToken = $"ait-rewarded-ad:{claim.ClaimId}";

        var result = await verifier.VerifyAsync(
            "authenticated-user",
            "20260719",
            claim,
            CancellationToken.None);

        Assert.True(result.Succeeded);
    }

    [Theory]
    [InlineData("Development", "", true)]
    [InlineData("Development", AdRewardOptions.TestAdGroupId, true)]
    [InlineData("Development", LiveAdGroupId, false)]
    [InlineData("QA", AdRewardOptions.TestAdGroupId, true)]
    [InlineData("QA", LiveAdGroupId, false)]
    [InlineData("Testing", AdRewardOptions.TestAdGroupId, true)]
    [InlineData("Production", AdRewardOptions.TestAdGroupId, false)]
    [InlineData("Production", "ait-ad-test-interstitial-id", false)]
    [InlineData("Production", "ait-ad-test-banner-id", false)]
    [InlineData("Production", LiveAdGroupId, true)]
    [InlineData("Production", "bad group id", false)]
    public void ConfigurationSeparatesQaTestAndProductionLiveIds(
        string environmentName,
        string adGroupId,
        bool expectedSucceeded)
    {
        var validator = new AdRewardOptionsValidator(new FakeHostEnvironment(environmentName));
        var result = validator.Validate(
            null,
            new AdRewardOptions
            {
                AdGroupId = adGroupId,
                RewardAmount = 1,
                RewardUnit = "랭킹전 티켓",
            });

        Assert.Equal(expectedSucceeded, result.Succeeded);
    }

    [Theory]
    [InlineData(2, "랭킹전 티켓")]
    [InlineData(1, "랭킹 티켓")]
    public void EnabledConfigurationRequiresTheRegisteredAmountAndUnit(
        int rewardAmount,
        string rewardUnit)
    {
        var validator = new AdRewardOptionsValidator(
            new FakeHostEnvironment(Environments.Development));
        var result = validator.Validate(
            null,
            new AdRewardOptions
            {
                AdGroupId = AdRewardOptions.TestAdGroupId,
                RewardAmount = rewardAmount,
                RewardUnit = rewardUnit,
            });

        Assert.False(result.Succeeded);
    }

    [Fact]
    public void HostStartupRejectsALiveAdGroupInDevelopment()
    {
        using var factory = new TestApplicationFactory(adRewardAdGroupId: LiveAdGroupId);

        var exception = Record.Exception(() => factory.CreateClient());

        Assert.NotNull(exception);
        Assert.Contains("Non-production environments must use", exception.ToString());
    }

    [Fact]
    public async Task HostBindingRejectsProductionTestIdAndStartsWithLiveId()
    {
        var certificate = CreateClientCertificate();
        try
        {
            await using (var invalidFactory = CreateProductionFactory(
                certificate.CertificatePath,
                certificate.PrivateKeyPath,
                AdRewardOptions.TestAdGroupId))
            {
                var exception = Record.Exception(() => invalidFactory.CreateClient());

                Assert.NotNull(exception);
                Assert.Contains(
                    "Production must not use an Apps in Toss test ad group ID.",
                    exception.ToString());
            }

            await using var validFactory = CreateProductionFactory(
                certificate.CertificatePath,
                certificate.PrivateKeyPath,
                LiveAdGroupId);
            using var client = validFactory.CreateClient();

            var health = await client.GetFromJsonAsync<HealthStatusResponse>("/health/ready");

            Assert.True(health?.AdRewardEnabled);
        }
        finally
        {
            certificate.Directory.Delete(recursive: true);
        }
    }

    private static AppsInTossAdRewardVerifier CreateVerifier(string adGroupId) =>
        new(Options.Create(new AdRewardOptions
        {
            AdGroupId = adGroupId,
            RewardAmount = 1,
            RewardUnit = "랭킹전 티켓",
        }));

    private static ClaimAdRewardPayload CreateClaim() =>
        new()
        {
            DayId = "20260719",
            ClaimId = ClaimId,
            ReceiptToken = $"ait-rewarded-ad:{ClaimId}",
            AdGroupId = AdRewardOptions.TestAdGroupId,
            RewardAmount = 1,
            RewardUnit = "랭킹전 티켓",
        };

    private static TestApplicationFactory CreateProductionFactory(
        string certificatePath,
        string privateKeyPath,
        string adGroupId) =>
        new(
            authenticationMode: Authentication.AuthenticationOptions.AppsInTossLoginMode,
            mtlsCertificatePath: certificatePath,
            mtlsPrivateKeyPath: privateKeyPath,
            adRewardAdGroupId: adGroupId,
            environmentName: Environments.Production,
            configurationOverrides: new Dictionary<string, string?>
            {
                ["ReverseProxy:KnownProxies:0"] = "127.0.0.1",
                ["WebSocketSecurity:RequireOrigin"] = "true",
                ["WebSocketSecurity:AllowedOrigins:0"] = "https://example.com",
            });

    private static ClientCertificateFiles CreateClientCertificate()
    {
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest(
            "CN=timing-ad-options-test",
            rsa,
            HashAlgorithmName.SHA256,
            RSASignaturePadding.Pkcs1);
        request.CertificateExtensions.Add(new X509KeyUsageExtension(
            X509KeyUsageFlags.DigitalSignature,
            critical: true));
        request.CertificateExtensions.Add(new X509EnhancedKeyUsageExtension(
            new OidCollection
            {
                new("1.3.6.1.5.5.7.3.2"),
            },
            critical: true));
        var now = DateTimeOffset.UtcNow;
        using var generatedCertificate = request.CreateSelfSigned(
            now.AddMinutes(-1),
            now.AddHours(1));
        var directory = Directory.CreateTempSubdirectory("timing-ad-options-test-");
        var certificatePath = Path.Combine(directory.FullName, "client.pem");
        var privateKeyPath = Path.Combine(directory.FullName, "client.key");
        File.WriteAllText(certificatePath, generatedCertificate.ExportCertificatePem());
        File.WriteAllText(privateKeyPath, rsa.ExportPkcs8PrivateKeyPem());
        return new ClientCertificateFiles(directory, certificatePath, privateKeyPath);
    }

    private sealed record ClientCertificateFiles(
        DirectoryInfo Directory,
        string CertificatePath,
        string PrivateKeyPath);

    private sealed class FakeHostEnvironment(string environmentName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;

        public string ApplicationName { get; set; } = "Timing.Server.Tests";

        public string ContentRootPath { get; set; } = "/";

        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
