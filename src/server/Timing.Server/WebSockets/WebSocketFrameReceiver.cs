using System.Buffers;
using System.Net.WebSockets;

namespace Timing.Server.WebSockets;

internal static class WebSocketFrameReceiver
{
    public static async Task<PooledInboundMessage?> ReceiveAsync(
        WebSocket socket,
        int maximumBytes,
        TimeProvider timeProvider,
        CancellationToken cancellationToken)
    {
        byte[]? rentedBuffer = ArrayPool<byte>.Shared.Rent(Math.Min(4 * 1024, maximumBytes));
        var length = 0;
        var receivedAtTimestamp = 0L;
        var receivedAtUnixMs = 0L;
        try
        {
            WebSocketReceiveResult result;
            do
            {
                if (length == rentedBuffer.Length)
                {
                    if (length >= maximumBytes)
                    {
                        await CloseAsync(
                            socket,
                            (WebSocketCloseStatus)ProtocolCloseStatus.MessageTooBig,
                            "Message exceeds the configured limit");
                        return null;
                    }

                    var expanded = ArrayPool<byte>.Shared.Rent(
                        Math.Min(maximumBytes, rentedBuffer.Length * 2));
                    rentedBuffer.AsSpan(0, length).CopyTo(expanded);
                    ArrayPool<byte>.Shared.Return(rentedBuffer);
                    rentedBuffer = expanded;
                }

                result = await socket.ReceiveAsync(
                    new ArraySegment<byte>(rentedBuffer, length, rentedBuffer.Length - length),
                    cancellationToken);
                if (result.EndOfMessage)
                {
                    // Capture the trusted server receipt instant immediately when the final
                    // frame arrives, before validation, rate limiting, or JSON processing.
                    receivedAtTimestamp = timeProvider.GetTimestamp();
                    receivedAtUnixMs = timeProvider.GetUtcNow().ToUnixTimeMilliseconds();
                }

                if (result.MessageType == WebSocketMessageType.Close)
                {
                    if (socket.State == WebSocketState.CloseReceived)
                    {
                        await socket.CloseOutputAsync(
                            WebSocketCloseStatus.NormalClosure,
                            "Client closed",
                            CancellationToken.None);
                    }

                    return null;
                }

                if (result.MessageType != WebSocketMessageType.Text)
                {
                    await CloseAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.UnsupportedData,
                        "Only text messages are supported");
                    return null;
                }

                if (length + result.Count > maximumBytes)
                {
                    await CloseAsync(
                        socket,
                        (WebSocketCloseStatus)ProtocolCloseStatus.MessageTooBig,
                        "Message exceeds the configured limit");
                    return null;
                }

                length += result.Count;
            }
            while (!result.EndOfMessage);

            var message = new PooledInboundMessage(
                rentedBuffer,
                length,
                receivedAtTimestamp,
                receivedAtUnixMs);
            rentedBuffer = null;
            return message;
        }
        finally
        {
            if (rentedBuffer is not null)
            {
                ArrayPool<byte>.Shared.Return(rentedBuffer);
            }
        }
    }

    private static async Task CloseAsync(
        WebSocket socket,
        WebSocketCloseStatus status,
        string description)
    {
        if (socket.State is WebSocketState.Open or WebSocketState.CloseReceived)
        {
            try
            {
                await socket.CloseOutputAsync(status, description, CancellationToken.None);
            }
            catch (WebSocketException)
            {
            }
        }
    }
}
