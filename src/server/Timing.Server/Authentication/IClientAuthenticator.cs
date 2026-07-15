namespace Timing.Server.Authentication;

public interface IClientAuthenticator
{
    ValueTask<ClientAuthenticationResult> AuthenticateAsync(string token, CancellationToken cancellationToken);
}

public sealed class ClientAuthenticationResult
{
    private ClientAuthenticationResult(bool succeeded, string? userId, bool retryable)
    {
        Succeeded = succeeded;
        UserId = userId;
        Retryable = retryable;
    }

    public bool Succeeded { get; }

    public string? UserId { get; }

    public bool Retryable { get; }

    public static ClientAuthenticationResult Success(string userId) => new(true, userId, false);

    public static ClientAuthenticationResult Failure(bool retryable = false) =>
        new(false, null, retryable);
}
