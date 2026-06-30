namespace Timing.Server.Authentication;

public interface IClientAuthenticator
{
    ValueTask<ClientAuthenticationResult> AuthenticateAsync(string token, CancellationToken cancellationToken);
}

public sealed class ClientAuthenticationResult
{
    private ClientAuthenticationResult(bool succeeded, string? userId)
    {
        Succeeded = succeeded;
        UserId = userId;
    }

    public bool Succeeded { get; }

    public string? UserId { get; }

    public static ClientAuthenticationResult Success(string userId) => new(true, userId);

    public static ClientAuthenticationResult Failure() => new(false, null);
}

