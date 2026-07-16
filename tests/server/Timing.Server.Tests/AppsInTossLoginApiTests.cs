using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Timing.Server.Authentication;

namespace Timing.Server.Tests;

public sealed class AppsInTossLoginApiTests
{
    [Fact]
    public async Task ExchangesOneTimeCodeThenReadsServerVerifiedUserKey()
    {
        var handler = new StubHttpMessageHandler((request, index) =>
        {
            if (index == 0)
            {
                Assert.Equal(HttpMethod.Post, request.Method);
                Assert.Equal(
                    "/api-partner/v1/apps-in-toss/user/oauth2/generate-token",
                    request.RequestUri?.AbsolutePath);
                Assert.Equal("application/json", request.Content?.Headers.ContentType?.MediaType);
                using var requestDocument = JsonDocument.Parse(
                    request.Content!.ReadAsStringAsync().GetAwaiter().GetResult());
                Assert.Equal(
                    "one-time-code",
                    requestDocument.RootElement.GetProperty("authorizationCode").GetString());
                Assert.Equal(
                    "DEFAULT",
                    requestDocument.RootElement.GetProperty("referrer").GetString());
                return JsonResponse(
                    """{"resultType":"SUCCESS","success":{"tokenType":"Bearer","accessToken":"verified-access-token"}}""");
            }

            Assert.Equal(HttpMethod.Get, request.Method);
            Assert.Equal(
                "/api-partner/v1/apps-in-toss/user/oauth2/login-me",
                request.RequestUri?.AbsolutePath);
            Assert.Equal("Bearer", request.Headers.Authorization?.Scheme);
            Assert.Equal("verified-access-token", request.Headers.Authorization?.Parameter);
            return JsonResponse(
                """{"resultType":"SUCCESS","success":{"userKey":443731103}}""");
        });
        using var api = CreateApi(handler);

        var result = await api.ResolveUserKeyAsync(
            "one-time-code",
            "DEFAULT",
            CancellationToken.None);

        Assert.Equal(AppsInTossLoginStatus.Succeeded, result.Status);
        Assert.Equal(443731103, result.UserKey);
        Assert.Equal(2, handler.RequestCount);
    }

    [Fact]
    public async Task DoesNotCallLoginMeWhenCodeExchangeIsRejected()
    {
        var handler = new StubHttpMessageHandler((_, _) => JsonResponse(
            """{"error":"invalid_grant"}""",
            HttpStatusCode.BadRequest));
        using var api = CreateApi(handler);

        var result = await api.ResolveUserKeyAsync(
            "invalid-code",
            "DEFAULT",
            CancellationToken.None);

        Assert.Equal(AppsInTossLoginStatus.Rejected, result.Status);
        Assert.Null(result.UserKey);
        Assert.Equal(1, handler.RequestCount);
    }

    [Theory]
    [InlineData("OAUTH_ISSUE_TOKEN_ERROR")]
    [InlineData("INVALID_PARAMETER")]
    public async Task TreatsWrappedInvalidAuthorizationCodeErrorsAsRejected(string errorCode)
    {
        var handler = new StubHttpMessageHandler((_, _) => JsonResponse(
            $$"""{"resultType":"FAIL","error":{"errorCode":"{{errorCode}}","reason":"invalid authorization code"},"success":null}"""));
        using var api = CreateApi(handler);

        var result = await api.ResolveUserKeyAsync(
            "invalid-code",
            "SANDBOX",
            CancellationToken.None);

        Assert.Equal(AppsInTossLoginStatus.Rejected, result.Status);
        Assert.Null(result.UserKey);
        Assert.Equal(1, handler.RequestCount);
    }

    [Fact]
    public async Task TreatsCommonInternalErrorAsTemporarilyUnavailable()
    {
        var handler = new StubHttpMessageHandler((_, _) => JsonResponse(
            """{"resultType":"FAIL","error":{"errorCode":"INTERNAL_ERROR","reason":"temporary failure"}}"""));
        using var api = CreateApi(handler);

        var result = await api.ResolveUserKeyAsync(
            "invalid-code",
            "DEFAULT",
            CancellationToken.None);

        Assert.Equal(AppsInTossLoginStatus.TemporarilyUnavailable, result.Status);
        Assert.Equal(1, handler.RequestCount);
    }

    [Fact]
    public async Task DoesNotTreatAnUnstructuredBadRequestAsInvalidCredentials()
    {
        var handler = new StubHttpMessageHandler((_, _) => JsonResponse(
            """{"resultType":"FAIL","error":{"errorCode":"INTERNAL_ERROR","reason":"temporary failure"}}""",
            HttpStatusCode.BadRequest));
        using var api = CreateApi(handler);

        var result = await api.ResolveUserKeyAsync(
            "one-time-code",
            "DEFAULT",
            CancellationToken.None);

        Assert.Equal(AppsInTossLoginStatus.TemporarilyUnavailable, result.Status);
        Assert.Equal(1, handler.RequestCount);
    }

    [Theory]
    [InlineData("""{"resultType":"SUCCESS","success":{"accessToken":"token"}}""")]
    [InlineData("""{"resultType":"SUCCESS","success":{"tokenType":"MAC","accessToken":"token"}}""")]
    [InlineData("""{"resultType":"SUCCESS","success":{"tokenType":"Bearer","accessToken":"bad\r\nvalue"}}""")]
    public async Task DoesNotCallLoginMeForInvalidBearerTokenResponse(string responseJson)
    {
        var handler = new StubHttpMessageHandler((_, _) => JsonResponse(responseJson));
        using var api = CreateApi(handler);

        var result = await api.ResolveUserKeyAsync(
            "one-time-code",
            "SANDBOX",
            CancellationToken.None);

        Assert.Equal(AppsInTossLoginStatus.TemporarilyUnavailable, result.Status);
        Assert.Null(result.UserKey);
        Assert.Equal(1, handler.RequestCount);
    }

    [Fact]
    public async Task AcceptsBearerTokenTypeCaseInsensitively()
    {
        var handler = new StubHttpMessageHandler((_, index) => index == 0
            ? JsonResponse(
                """{"resultType":"SUCCESS","success":{"tokenType":"bearer","accessToken":"token"}}""")
            : JsonResponse(
                """{"resultType":"SUCCESS","success":{"userKey":443731103}}"""));
        using var api = CreateApi(handler);

        var result = await api.ResolveUserKeyAsync(
            "one-time-code",
            "DEFAULT",
            CancellationToken.None);

        Assert.Equal(AppsInTossLoginStatus.Succeeded, result.Status);
        Assert.Equal(2, handler.RequestCount);
    }

    [Fact]
    public async Task ReturnsUnavailableWhenTossRateLimitsTheRequest()
    {
        var handler = new StubHttpMessageHandler((_, _) =>
            new HttpResponseMessage(HttpStatusCode.TooManyRequests));
        using var api = CreateApi(handler);

        var result = await api.ResolveUserKeyAsync(
            "one-time-code",
            "DEFAULT",
            CancellationToken.None);

        Assert.Equal(AppsInTossLoginStatus.TemporarilyUnavailable, result.Status);
        Assert.Equal(1, handler.RequestCount);
    }

    [Fact]
    public async Task ReservesBothLoginCallsBeforeUsingTheSlidingWindowBudget()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.UnixEpoch);
        var handler = new StubHttpMessageHandler((_, index) => index % 2 == 0
            ? JsonResponse(
                """{"resultType":"SUCCESS","success":{"tokenType":"Bearer","accessToken":"token"}}""")
            : JsonResponse(
                """{"resultType":"SUCCESS","success":{"userKey":443731103}}"""));
        using var api = CreateApi(handler, clock, maximumRequestsPerMinute: 2);

        var first = await api.ResolveUserKeyAsync("code-1", "DEFAULT", CancellationToken.None);
        var limited = await api.ResolveUserKeyAsync("code-2", "DEFAULT", CancellationToken.None);

        Assert.Equal(AppsInTossLoginStatus.Succeeded, first.Status);
        Assert.Equal(AppsInTossLoginStatus.TemporarilyUnavailable, limited.Status);
        Assert.Equal(2, handler.RequestCount);

        clock.Advance(TimeSpan.FromMinutes(1));
        var afterWindow = await api.ResolveUserKeyAsync("code-3", "DEFAULT", CancellationToken.None);

        Assert.Equal(AppsInTossLoginStatus.Succeeded, afterWindow.Status);
        Assert.Equal(4, handler.RequestCount);
    }

    private static AppsInTossLoginApi CreateApi(
        HttpMessageHandler handler,
        TimeProvider? timeProvider = null,
        int maximumRequestsPerMinute = 2_800)
    {
        var client = new HttpClient(handler)
        {
            BaseAddress = new Uri(AppsInTossLoginApi.BaseAddress),
        };
        var options = Options.Create(new AuthenticationOptions
        {
            TossApiMaximumRequestsPerMinute = maximumRequestsPerMinute,
        });
        var requestBudget = new AppsInTossApiRequestBudget(
            timeProvider ?? TimeProvider.System,
            options);
        return new AppsInTossLoginApi(
            client,
            requestBudget,
            NullLogger<AppsInTossLoginApi>.Instance);
    }

    private static HttpResponseMessage JsonResponse(
        string json,
        HttpStatusCode statusCode = HttpStatusCode.OK) => new(statusCode)
    {
        Content = new StringContent(json, Encoding.UTF8, "application/json"),
    };

    private sealed class StubHttpMessageHandler(
        Func<HttpRequestMessage, int, HttpResponseMessage> handler) : HttpMessageHandler
    {
        public int RequestCount { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var response = handler(request, RequestCount);
            RequestCount++;
            return Task.FromResult(response);
        }
    }
}
