namespace Timing.Server.Authentication;

public interface IAppsInTossLoginApi
{
    ValueTask<AppsInTossLoginResult> ResolveUserKeyAsync(
        string authorizationCode,
        string referrer,
        CancellationToken cancellationToken);
}

public enum AppsInTossLoginStatus
{
    Succeeded,
    Rejected,
    TemporarilyUnavailable,
}

public readonly record struct AppsInTossLoginResult
{
    private AppsInTossLoginResult(AppsInTossLoginStatus status, long? userKey)
    {
        Status = status;
        UserKey = userKey;
    }

    public AppsInTossLoginStatus Status { get; }

    public long? UserKey { get; }

    public static AppsInTossLoginResult Success(long userKey) =>
        new(AppsInTossLoginStatus.Succeeded, userKey);

    public static AppsInTossLoginResult Rejected() =>
        new(AppsInTossLoginStatus.Rejected, null);

    public static AppsInTossLoginResult TemporarilyUnavailable() =>
        new(AppsInTossLoginStatus.TemporarilyUnavailable, null);
}
