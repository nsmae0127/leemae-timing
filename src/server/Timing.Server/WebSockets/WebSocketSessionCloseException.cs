using System.Net.WebSockets;

namespace Timing.Server.WebSockets;

// The packet processor owns close output, just as the outbound queue owns sends.
// A receiver must never start a concurrent close write while a reply is sending.
internal sealed class WebSocketSessionCloseException(int status, string description) : Exception(description)
{
    public WebSocketCloseStatus Status { get; } = (WebSocketCloseStatus)status;
}
