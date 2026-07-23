using System.Buffers;

namespace Timing.Server.WebSockets;

internal sealed class PooledInboundMessage(
    byte[] buffer,
    int length,
    long receivedAtTimestamp,
    long receivedAtUnixMs) : IDisposable
{
    private byte[]? _buffer = buffer;

    public long ReceivedAtTimestamp { get; } = receivedAtTimestamp;

    public long ReceivedAtUnixMs { get; } = receivedAtUnixMs;

    public ReadOnlyMemory<byte> Content =>
        _buffer is not null
            ? _buffer.AsMemory(0, length)
            : throw new ObjectDisposedException(nameof(PooledInboundMessage));

    public void Dispose()
    {
        var bufferToReturn = Interlocked.Exchange(ref _buffer, null);
        if (bufferToReturn is not null)
        {
            ArrayPool<byte>.Shared.Return(bufferToReturn);
        }
    }
}
