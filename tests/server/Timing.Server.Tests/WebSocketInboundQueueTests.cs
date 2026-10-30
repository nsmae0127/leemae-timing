using System.Buffers;
using System.Threading.Channels;
using Timing.Server.WebSockets;

namespace Timing.Server.Tests;

public sealed class WebSocketInboundQueueTests
{
    [Fact]
    public async Task FullQueuePreservesAcceptedPacketsThenClosesWithoutWaitingForSpace()
    {
        var source = Channel.CreateUnbounded<PooledInboundMessage>();
        var overflow = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var messages = Enumerable.Range(0, 3).Select(index => new PooledInboundMessage(
            ArrayPool<byte>.Shared.Rent(128), 1, index, index)).ToArray();
        var queue = new WebSocketInboundQueue(async token => await source.Reader.ReadAsync(token),
            _ => { }, () => overflow.TrySetResult(), 2, CancellationToken.None);
        try
        {
            foreach (var message in messages) await source.Writer.WriteAsync(message);
            await overflow.Task.WaitAsync(TimeSpan.FromSeconds(2));
            using var first = await queue.ReadAsync(default);
            using var second = await queue.ReadAsync(default);
            Assert.Same(messages[0], first);
            Assert.Same(messages[1], second);
            Assert.Equal(0, first!.ReceivedAtTimestamp);
            Assert.Equal(1, second!.ReceivedAtTimestamp);
            var exception = await Assert.ThrowsAsync<WebSocketSessionCloseException>(async () => await queue.ReadAsync(default));
            Assert.Equal(ProtocolCloseStatus.TryAgainLater, (int)exception.Status);
            Assert.Throws<ObjectDisposedException>(() => messages[2].Content);
        }
        finally { await queue.DisposeAsync(); }
        Assert.All(messages, message => Assert.Throws<ObjectDisposedException>(() => message.Content));
    }

    [Fact]
    public async Task DisposalCancelsPendingReceiveAndReturnsUnconsumedBuffers()
    {
        var received = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var blocked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var message = new PooledInboundMessage(ArrayPool<byte>.Shared.Rent(128), 1, 123, 456);
        var calls = 0;
        var queue = new WebSocketInboundQueue(async token =>
        {
            if (Interlocked.Increment(ref calls) == 1) return message;
            blocked.TrySetResult();
            await Task.Delay(Timeout.Infinite, token);
            return null;
        }, _ => received.TrySetResult(), () => { }, 2, CancellationToken.None);
        await received.Task.WaitAsync(TimeSpan.FromSeconds(2));
        await blocked.Task.WaitAsync(TimeSpan.FromSeconds(2));
        await queue.DisposeAsync().AsTask().WaitAsync(TimeSpan.FromSeconds(2));
        Assert.Throws<ObjectDisposedException>(() => message.Content);
    }
}
