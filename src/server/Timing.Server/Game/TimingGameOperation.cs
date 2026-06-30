namespace Timing.Server.Game;

public sealed class TimingGameOperation<TPayload>
{
    private TimingGameOperation(TPayload? payload, string? errorCode, string? errorMessage)
    {
        Payload = payload;
        ErrorCode = errorCode;
        ErrorMessage = errorMessage;
    }

    public bool Succeeded => ErrorCode is null;

    public TPayload? Payload { get; }

    public string? ErrorCode { get; }

    public string? ErrorMessage { get; }

    public static TimingGameOperation<TPayload> Success(TPayload payload) => new(payload, null, null);

    public static TimingGameOperation<TPayload> Failure(string errorCode, string errorMessage) =>
        new(default, errorCode, errorMessage);
}

