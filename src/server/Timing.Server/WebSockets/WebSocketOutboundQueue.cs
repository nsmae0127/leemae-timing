using System.Net.WebSockets;
using System.Threading.Channels;

namespace Timing.Server.WebSockets;

internal sealed class WebSocketOutboundQueue : IAsyncDisposable
{
    private readonly WebSocket _socket;
    private readonly TimeSpan _sendTimeout;
    private readonly Channel<OutboundMessage> _messages;
    private readonly CancellationTokenSource _lifetime;
    private readonly Task _writerTask;

    public WebSocketOutboundQueue(
        WebSocket socket,
        int capacity,
        int sendTimeoutMs,
        CancellationToken requestCancellationToken)
    {
        _socket = socket;
        _sendTimeout = TimeSpan.FromMilliseconds(sendTimeoutMs);
        _messages = Channel.CreateBounded<OutboundMessage>(new BoundedChannelOptions(capacity)
        {
            FullMode = BoundedChannelFullMode.Wait,
            SingleReader = true,
            SingleWriter = false,
            AllowSynchronousContinuations = false,
        });
        _lifetime = CancellationTokenSource.CreateLinkedTokenSource(requestCancellationToken);
        _writerTask = WriteMessagesAsync();
    }

    public async Task SendAsync(byte[] payload, CancellationToken cancellationToken)
    {
        var completion = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var message = new OutboundMessage(payload, completion);
        if (!_messages.Writer.TryWrite(message))
        {
            throw new WebSocketException("The WebSocket outbound queue is full.");
        }

        await completion.Task.WaitAsync(cancellationToken);
    }

    private async Task WriteMessagesAsync()
    {
        Exception? failure = null;
        try
        {
            await foreach (var message in _messages.Reader.ReadAllAsync(_lifetime.Token))
            {
                try
                {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(_lifetime.Token);
                    timeout.CancelAfter(_sendTimeout);
                    await _socket.SendAsync(
                        message.Payload,
                        WebSocketMessageType.Text,
                        true,
                        timeout.Token);
                    message.Completion.TrySetResult();
                }
                catch (Exception exception)
                {
                    message.Completion.TrySetException(exception);
                    throw;
                }
            }
        }
        catch (Exception exception) when (exception is OperationCanceledException or WebSocketException)
        {
            failure = exception;
            _socket.Abort();
        }
        finally
        {
            while (_messages.Reader.TryRead(out var pending))
            {
                pending.Completion.TrySetException(
                    failure ?? new WebSocketException("The WebSocket outbound queue was closed."));
            }
        }
    }

    public async ValueTask DisposeAsync()
    {
        _messages.Writer.TryComplete();
        try
        {
            await _writerTask;
        }
        catch (Exception exception) when (exception is OperationCanceledException or WebSocketException)
        {
        }
        finally
        {
            _lifetime.Cancel();
            _lifetime.Dispose();
        }
    }

    private sealed record OutboundMessage(
        ReadOnlyMemory<byte> Payload,
        TaskCompletionSource Completion);
}
