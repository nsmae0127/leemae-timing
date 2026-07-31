using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Timing.Contracts;
using Timing.Server.Ads;
using Timing.Server.Authentication;

namespace Timing.Server.Tests;

public sealed class HealthEndpointTests
{
    [Fact]
    public async Task LiveReturnsHealthyAndCorrelationId()
    {
        await using var factory = new TestApplicationFactory();
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Correlation-ID", "test-correlation");

        var response = await client.GetAsync("/health/live");
        var payload = await response.Content.ReadFromJsonAsync<HealthStatusResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("healthy", payload?.Status);
        Assert.True(payload?.CheckedAtUnixMs > 0);
        Assert.Equal("test-release", payload?.ReleaseId);
        Assert.Equal("test-correlation", response.Headers.GetValues("X-Correlation-ID").Single());
    }

    [Theory]
    [InlineData(true, HttpStatusCode.OK, "ready")]
    [InlineData(false, HttpStatusCode.ServiceUnavailable, "notReady")]
    public async Task ReadyReflectsRedisState(bool redisReady, HttpStatusCode statusCode, string expectedStatus)
    {
        await using var factory = new TestApplicationFactory(redisReady);
        using var client = factory.CreateClient();

        var response = await client.GetAsync("/health/ready");
        var payload = await response.Content.ReadFromJsonAsync<HealthStatusResponse>();

        Assert.Equal(statusCode, response.StatusCode);
        Assert.Equal(expectedStatus, payload?.Status);
        Assert.Equal("redis", payload?.Dependency);
        Assert.Equal("test-release", payload?.ReleaseId);
        Assert.False(payload?.ShareRewardEnabled);
        Assert.False(payload?.AdRewardEnabled);
        Assert.False(payload?.StoryInterstitialAdEnabled);
    }

    [Fact]
    public async Task ReadyReportsWhetherAdRewardConfigurationIsEnabled()
    {
        await using var factory = new TestApplicationFactory(
            adRewardAdGroupId: Timing.Server.Tickets.AdRewardOptions.TestAdGroupId);
        using var client = factory.CreateClient();

        var payload = await client.GetFromJsonAsync<HealthStatusResponse>("/health/ready");

        Assert.True(payload?.AdRewardEnabled);
    }

    [Fact]
    public async Task ReadyReportsWhetherStoryInterstitialConfigurationIsEnabled()
    {
        await using var factory = new TestApplicationFactory(
            storyInterstitialAdGroupId: StoryInterstitialAdOptions.TestAdGroupId);
        using var client = factory.CreateClient();

        var payload = await client.GetFromJsonAsync<HealthStatusResponse>("/health/ready");

        Assert.True(payload?.StoryInterstitialAdEnabled);
    }

    [Fact]
    public async Task ReadyReportsTheOperationalShareRewardKillSwitch()
    {
        await using var factory = new TestApplicationFactory(contactsViralRewardEnabled: true);
        using var client = factory.CreateClient();

        var payload = await client.GetFromJsonAsync<HealthStatusResponse>("/health/ready");

        Assert.True(payload?.ShareRewardEnabled);
    }

    [Fact]
    public async Task ReadyReportsTheEffectiveTicketAndPerUserConnectionPolicy()
    {
        await using var factory = new TestApplicationFactory(
            configurationOverrides: new Dictionary<string, string?>
            {
                ["PlayTickets:DailyBaseTickets"] = "3",
                ["PlayTickets:MaximumAdBonusTickets"] = "2",
                ["WebSocket:MaximumConnectionsPerUser"] = "1",
            });
        using var client = factory.CreateClient();

        var json = await client.GetStringAsync("/health/ready");
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;

        Assert.Equal(3, root.GetProperty("dailyBaseTickets").GetInt32());
        Assert.Equal(2, root.GetProperty("maximumAdBonusTickets").GetInt32());
        Assert.Equal(1, root.GetProperty("maximumConnectionsPerUser").GetInt32());
        Assert.False(root.TryGetProperty("DailyBaseTickets", out _));
    }

    [Fact]
    public async Task ReadyFailsAfterTheLoadedMtlsCertificateExpires()
    {
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest(
            "CN=timing-mtls-ready-test",
            rsa,
            HashAlgorithmName.SHA256,
            RSASignaturePadding.Pkcs1);
        var now = DateTimeOffset.UtcNow;
        var notAfter = now.AddMinutes(2);
        using var generatedCertificate = request.CreateSelfSigned(now.AddMinutes(-1), notAfter);
        var directory = Directory.CreateTempSubdirectory("timing-mtls-ready-test-");
        var certificatePath = Path.Combine(directory.FullName, "client.pem");
        var keyPath = Path.Combine(directory.FullName, "client.key");
        File.WriteAllText(certificatePath, generatedCertificate.ExportCertificatePem());
        File.WriteAllText(keyPath, rsa.ExportPkcs8PrivateKeyPem());

        try
        {
            var clock = new ManualTimeProvider(now);
            await using var factory = new TestApplicationFactory(
                timeProvider: clock,
                clientAuthenticator: new DevelopmentClientAuthenticator(),
                authenticationMode: AuthenticationOptions.AppsInTossLoginMode,
                mtlsCertificatePath: certificatePath,
                mtlsPrivateKeyPath: keyPath);
            using var client = factory.CreateClient();

            using var beforeExpiry = await client.GetAsync("/health/ready");
            clock.Advance(TimeSpan.FromMinutes(3));
            using var afterExpiry = await client.GetAsync("/health/ready");
            var payload = await afterExpiry.Content.ReadFromJsonAsync<HealthStatusResponse>();

            Assert.Equal(HttpStatusCode.OK, beforeExpiry.StatusCode);
            Assert.Equal(HttpStatusCode.ServiceUnavailable, afterExpiry.StatusCode);
            Assert.Equal("redis+mtls", payload?.Dependency);
        }
        finally
        {
            directory.Delete(true);
        }
    }
}
