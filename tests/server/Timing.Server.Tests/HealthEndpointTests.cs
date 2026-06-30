using System.Net;
using System.Net.Http.Json;
using Timing.Contracts;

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
    }
}
