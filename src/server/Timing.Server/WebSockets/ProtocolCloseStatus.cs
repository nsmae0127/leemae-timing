namespace Timing.Server.WebSockets;

public static class ProtocolCloseStatus
{
    public const int InvalidMessage = 4400;
    public const int TryAgainLater = 1013;
    public const int Unauthorized = 4401;
    public const int UnsupportedData = 4403;
    public const int AuthenticationTimeout = 4408;
    public const int MessageTooBig = 4409;
    public const int SessionIdleTimeout = 4410;
    public const int TooManyMessages = 4429;
    public const int TooManyUserSessions = 4421;
}
