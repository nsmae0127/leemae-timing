using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;

namespace Timing.Server.Authentication;

public sealed class AppsInTossLoginApi(
    HttpClient httpClient,
    AppsInTossApiRequestBudget requestBudget,
    ILogger<AppsInTossLoginApi> logger) : IAppsInTossLoginApi, IDisposable
{
    public const string BaseAddress = "https://apps-in-toss-api.toss.im";
    private const string GenerateTokenPath = "/api-partner/v1/apps-in-toss/user/oauth2/generate-token";
    private const string LoginMePath = "/api-partner/v1/apps-in-toss/user/oauth2/login-me";
    private const int MaximumResponseBytes = 64 * 1024;

    public async ValueTask<AppsInTossLoginResult> ResolveUserKeyAsync(
        string authorizationCode,
        string referrer,
        CancellationToken cancellationToken)
    {
        if (!requestBudget.TryReserveLogin(out var requestReservation) ||
            requestReservation is null)
        {
            logger.LogWarning("Apps in Toss API request budget is exhausted");
            return AppsInTossLoginResult.TemporarilyUnavailable();
        }

        using var reservation = requestReservation;
        try
        {
            reservation.RecordRequest();
            using var tokenResponse = await httpClient.PostAsJsonAsync(
                GenerateTokenPath,
                new { authorizationCode, referrer },
                cancellationToken);
            using var tokenDocument = await ReadJsonAsync(tokenResponse.Content, cancellationToken);
            if (!tokenResponse.IsSuccessStatusCode)
            {
                logger.LogWarning(
                    "Apps in Toss authorization-code exchange failed with status {StatusCode}",
                    (int)tokenResponse.StatusCode);
                return IsInvalidGrant(tokenDocument?.RootElement)
                    ? AppsInTossLoginResult.Rejected()
                    : AppsInTossLoginResult.TemporarilyUnavailable();
            }

            if (tokenDocument is null ||
                !TryReadSuccessfulPayload(tokenDocument.RootElement, out var tokenPayload))
            {
                logger.LogWarning("Apps in Toss authorization-code exchange returned an invalid response");
                return IsInvalidGrant(tokenDocument?.RootElement)
                    ? AppsInTossLoginResult.Rejected()
                    : AppsInTossLoginResult.TemporarilyUnavailable();
            }

            if (!TryGetString(tokenPayload, "tokenType", out var tokenType) ||
                !string.Equals(tokenType, "Bearer", StringComparison.OrdinalIgnoreCase) ||
                !TryGetString(tokenPayload, "accessToken", out var accessToken) ||
                accessToken.Length > 8_192 ||
                accessToken.Any(char.IsWhiteSpace) ||
                !AuthenticationHeaderValue.TryParse($"Bearer {accessToken}", out var authorizationHeader))
            {
                logger.LogWarning("Apps in Toss authorization-code exchange returned an invalid response");
                return AppsInTossLoginResult.TemporarilyUnavailable();
            }

            using var profileRequest = new HttpRequestMessage(HttpMethod.Get, LoginMePath);
            profileRequest.Headers.Authorization = authorizationHeader;
            reservation.RecordRequest();
            using var profileResponse = await httpClient.SendAsync(profileRequest, cancellationToken);
            if (!profileResponse.IsSuccessStatusCode)
            {
                logger.LogWarning(
                    "Apps in Toss login-me failed with status {StatusCode}",
                    (int)profileResponse.StatusCode);
                return AppsInTossLoginResult.TemporarilyUnavailable();
            }

            using var profileDocument = await ReadJsonAsync(profileResponse.Content, cancellationToken);
            if (profileDocument is null ||
                !TryReadSuccessfulPayload(profileDocument.RootElement, out var profilePayload))
            {
                logger.LogWarning("Apps in Toss login-me returned an invalid response");
                return AppsInTossLoginResult.TemporarilyUnavailable();
            }

            if (!profilePayload.TryGetProperty("userKey", out var userKeyProperty) ||
                !userKeyProperty.TryGetInt64(out var userKey) ||
                userKey <= 0)
            {
                logger.LogWarning("Apps in Toss login-me returned an invalid user key");
                return AppsInTossLoginResult.TemporarilyUnavailable();
            }

            return AppsInTossLoginResult.Success(userKey);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            logger.LogWarning("Apps in Toss authentication timed out");
            return AppsInTossLoginResult.TemporarilyUnavailable();
        }
        catch (HttpRequestException exception)
        {
            logger.LogWarning(exception, "Apps in Toss authentication request failed");
            return AppsInTossLoginResult.TemporarilyUnavailable();
        }
        catch (JsonException)
        {
            logger.LogWarning("Apps in Toss authentication returned malformed JSON");
            return AppsInTossLoginResult.TemporarilyUnavailable();
        }
    }

    private static async Task<JsonDocument?> ReadJsonAsync(
        HttpContent content,
        CancellationToken cancellationToken)
    {
        if (content.Headers.ContentLength > MaximumResponseBytes)
        {
            return null;
        }

        var bytes = await content.ReadAsByteArrayAsync(cancellationToken);
        return bytes.Length is 0 or > MaximumResponseBytes
            ? null
            : JsonDocument.Parse(bytes);
    }

    private static bool TryReadSuccessfulPayload(JsonElement root, out JsonElement payload)
    {
        payload = default;
        return root.ValueKind == JsonValueKind.Object &&
            TryGetString(root, "resultType", out var resultType) &&
            string.Equals(resultType, "SUCCESS", StringComparison.Ordinal) &&
            root.TryGetProperty("success", out payload) &&
            payload.ValueKind == JsonValueKind.Object;
    }

    private static bool IsInvalidGrant(JsonElement? root)
    {
        if (root is not { ValueKind: JsonValueKind.Object })
        {
            return false;
        }

        if (TryGetString(root.Value, "error", out var error))
        {
            return string.Equals(error, "invalid_grant", StringComparison.Ordinal);
        }

        return root.Value.TryGetProperty("error", out var errorPayload) &&
            errorPayload.ValueKind == JsonValueKind.Object &&
            TryGetString(errorPayload, "errorCode", out var errorCode) &&
            errorCode is "INVALID_GRANT" or "INVALID_PARAMETER" or "OAUTH_ISSUE_TOKEN_ERROR";
    }

    private static bool TryGetString(JsonElement root, string propertyName, out string value)
    {
        value = "";
        if (!root.TryGetProperty(propertyName, out var property) ||
            property.ValueKind != JsonValueKind.String)
        {
            return false;
        }

        value = property.GetString() ?? "";
        return value.Length > 0;
    }

    public void Dispose() => httpClient.Dispose();
}
