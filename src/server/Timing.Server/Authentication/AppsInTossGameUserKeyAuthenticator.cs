using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Timing.Server.Authentication;

public sealed partial class AppsInTossGameUserKeyAuthenticator : IClientAuthenticator
{
    private const int MaximumTokenLength = 2048;
    private const string Scheme = "appsInTossGameUserKey";
    private const string UserIdPrefix = "toss-game-";

    public ValueTask<ClientAuthenticationResult> AuthenticateAsync(
        string token,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (string.IsNullOrWhiteSpace(token) || token.Length > MaximumTokenLength)
        {
            return ValueTask.FromResult(ClientAuthenticationResult.Failure());
        }

        try
        {
            using var document = JsonDocument.Parse(token);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !TryGetString(root, "scheme", out var scheme) ||
                !string.Equals(scheme, Scheme, StringComparison.Ordinal) ||
                !TryGetString(root, "hash", out var userHash) ||
                !UserHashPattern().IsMatch(userHash))
            {
                return ValueTask.FromResult(ClientAuthenticationResult.Failure());
            }

            return ValueTask.FromResult(ClientAuthenticationResult.Success(CreateStableUserId(userHash)));
        }
        catch (JsonException)
        {
            return ValueTask.FromResult(ClientAuthenticationResult.Failure());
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

    private static string CreateStableUserId(string userHash)
    {
        var digest = SHA256.HashData(Encoding.UTF8.GetBytes(userHash));
        var encoded = Convert
            .ToBase64String(digest)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');

        return UserIdPrefix + encoded;
    }

    [GeneratedRegex("^[A-Za-z0-9._~:/+=-]{1,512}$", RegexOptions.CultureInvariant | RegexOptions.NonBacktracking)]
    private static partial Regex UserHashPattern();
}
