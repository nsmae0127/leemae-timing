using System.Runtime.ExceptionServices;
using System.Threading.Channels;

namespace Timing.Server.WebSockets;

internal sealed class WebSocketInboundQueue : IAsyncDisposable
{
    private readonly Channel<PooledInboundMessage> _messages;
    private readonly CancellationTokenSource _lifetime;
    private readonly Task _readerTask;
    private ExceptionDispatchInfo? _failure;

    public WebSocketInboundQueue(
        Func<CancellationToken, Task<PooledInboundMessage?>> receive,
        Action<PooledInboundMessage> onReceived,
        Action onOverflow,
        int capacity,
        CancellationToken cancellationToken)
    {
        _messages = Channel.CreateBounded<PooledInboundMessage>(new BoundedChannelOptions(capacity)
        {
            SingleReader = true,
            SingleWriter = true,
            AllowSynchronousContinuations = false,
        });
        _lifetime = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        _readerTask = ReceiveMessagesAsync(receive, onReceived, onOverflow);
    }

    public async ValueTask<PooledInboundMessage?> ReadAsync(CancellationToken cancellationToken)
    {
        try
        {
            // Accepted messages keep their ordering, including replies before a
            // rate-limit close. No more messages enter the queue after failure.
            return await _messages.Reader.ReadAsync(cancellationToken);
        }
        catch (ChannelClosedException)
        {
            Volatile.Read(ref _failure)?.Throw();
            return null;
        }
    }

    private async Task ReceiveMessagesAsync(Func<CancellationToken, Task<PooledInboundMessage?>> receive,
        Action<PooledInboundMessage> onReceived, Action onOverflow)
    {
        try
        {
            while (!_lifetime.IsCancellationRequested)
            {
                var message = await receive(_lifetime.Token);
                if (message is null) break;
                try
                {
                    onReceived(message);
                    if (!_messages.Writer.TryWrite(message))
                    {
                        onOverflow();
                        // Waiting for space would make subsequent receipt timestamps late.
                        throw new WebSocketSessionCloseException(ProtocolCloseStatus.TryAgainLater,
                            "Inbound message queue is full");
                    }
                }
                catch
                {
                    message.Dispose();
                    throw;
                }
            }
        }
        catch (OperationCanceledException) when (_lifetime.IsCancellationRequested) { }
        catch (Exception exception)
        {
            Volatile.Write(ref _failure, ExceptionDispatchInfo.Capture(exception));
        }
        finally { _messages.Writer.TryComplete(); }
    }

    public async ValueTask DisposeAsync()
    {
        await _lifetime.CancelAsync();
        await _readerTask;
        while (_messages.Reader.TryRead(out var message)) message.Dispose();
        _lifetime.Dispose();
    }
}
