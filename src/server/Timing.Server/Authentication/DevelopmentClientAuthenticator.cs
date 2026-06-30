using System.Text.RegularExpressions;

namespace Timing.Server.Authentication;

public sealed partial class DevelopmentClientAuthenticator : IClientAuthenticator
{
    private const string Prefix = "dev:";

    public ValueTask<ClientAuthenticationResult> AuthenticateAsync(
        string token,
        CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();

        if (string.IsNullOrWhiteSpace(token) || !token.StartsWith(Prefix, StringComparison.Ordinal))
        {
            return ValueTask.FromResult(ClientAuthenticationResult.Failure());
        }

        var userId = token[Prefix.Length..];
        var result = DevelopmentUserIdPattern().IsMatch(userId)
            ? ClientAuthenticationResult.Success(userId)
            : ClientAuthenticationResult.Failure();

        return ValueTask.FromResult(result);
    }

    [GeneratedRegex("^[A-Za-z0-9._-]{1,64}$", RegexOptions.CultureInvariant)]
    private static partial Regex DevelopmentUserIdPattern();
}

