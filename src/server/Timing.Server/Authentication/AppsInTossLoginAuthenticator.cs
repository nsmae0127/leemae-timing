using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Timing.Server.Authentication;

public sealed class AppsInTossLoginAuthenticator(IAppsInTossLoginApi loginApi)
    : IClientAuthenticator
{
    private const int MaximumTokenLength = 4_096;
    private const int MaximumAuthorizationCodeLength = 2_048;
    private const string Scheme = "appsInTossLogin";
    private const string UserIdPrefix = "toss-user-";

    public async ValueTask<ClientAuthenticationResult> AuthenticateAsync(
        string token,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (!TryReadToken(token, out var authorizationCode, out var referrer))
        {
            return ClientAuthenticationResult.Failure();
        }

        var loginResult = await loginApi.ResolveUserKeyAsync(
            authorizationCode,
            referrer,
            cancellationToken);
        return loginResult.Status switch
        {
            AppsInTossLoginStatus.Succeeded when loginResult.UserKey is > 0 =>
                ClientAuthenticationResult.Success(CreateStableUserId(loginResult.UserKey.Value)),
            AppsInTossLoginStatus.TemporarilyUnavailable =>
                ClientAuthenticationResult.Failure(retryable: true),
            _ => ClientAuthenticationResult.Failure(),
        };
    }

    private static bool TryReadToken(
        string token,
        out string authorizationCode,
        out string referrer)
    {
        authorizationCode = "";
        referrer = "";
        if (string.IsNullOrWhiteSpace(token) || token.Length > MaximumTokenLength)
        {
            return false;
        }

        try
        {
            using var document = JsonDocument.Parse(token);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !TryGetString(root, "scheme", out var scheme) ||
                !string.Equals(scheme, Scheme, StringComparison.Ordinal) ||
                !TryGetString(root, "authorizationCode", out authorizationCode) ||
                authorizationCode.Length > MaximumAuthorizationCodeLength ||
                authorizationCode.Any(char.IsWhiteSpace) ||
                !TryGetString(root, "referrer", out referrer) ||
                referrer is not ("DEFAULT" or "SANDBOX"))
            {
                authorizationCode = "";
                referrer = "";
                return false;
            }

            return true;
        }
        catch (JsonException)
        {
            return false;
        }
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

    private static string CreateStableUserId(long userKey)
    {
        var normalizedKey = userKey.ToString(CultureInfo.InvariantCulture);
        var digest = SHA256.HashData(Encoding.UTF8.GetBytes(normalizedKey));
        var encoded = Convert
            .ToBase64String(digest)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');

        return UserIdPrefix + encoded;
    }
}
