using System.Collections.Concurrent;
using Microsoft.Extensions.Options;

namespace Timing.Server.WebSockets;

public sealed class WebSocketAdmissionController : IDisposable
{
    private readonly WebSocketSessionOptions _options;
    private readonly ConcurrentDictionary<string, int> _connectionsByIp =
        new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, int> _connectionsByUser =
        new(StringComparer.Ordinal);
    private readonly SemaphoreSlim _authenticationSlots;
    private int _connectionCount;

    public WebSocketAdmissionController(IOptions<WebSocketSessionOptions> options)
    {
        _options = options.Value;
        _authenticationSlots = new SemaphoreSlim(
            _options.MaximumConcurrentAuthentications,
            _options.MaximumConcurrentAuthentications);
    }

    public bool TryAcquireConnection(string ipAddress, out ConnectionLease? lease)
    {
        lease = null;
        var total = Interlocked.Increment(ref _connectionCount);
        if (total > _options.MaximumConcurrentConnections)
        {
            Interlocked.Decrement(ref _connectionCount);
            return false;
        }

        var ipCount = _connectionsByIp.AddOrUpdate(ipAddress, 1, static (_, current) => current + 1);
        if (ipCount > _options.MaximumConnectionsPerIp)
        {
            Decrement(_connectionsByIp, ipAddress);
            Interlocked.Decrement(ref _connectionCount);
            return false;
        }

        lease = new ConnectionLease(this, ipAddress);
        return true;
    }

    public async ValueTask<IDisposable> AcquireAuthenticationSlotAsync(
        CancellationToken cancellationToken)
    {
        await _authenticationSlots.WaitAsync(cancellationToken);
        return new AuthenticationLease(_authenticationSlots);
    }

    private bool TryBindUser(ConnectionLease lease, string userId)
    {
        var userCount = _connectionsByUser.AddOrUpdate(userId, 1, static (_, current) => current + 1);
        if (userCount <= _options.MaximumConnectionsPerUser)
        {
            lease.BindUser(userId);
            return true;
        }

        Decrement(_connectionsByUser, userId);
        return false;
    }

    private void Release(ConnectionLease lease)
    {
        Decrement(_connectionsByIp, lease.IpAddress);
        if (lease.UserId is not null)
        {
            Decrement(_connectionsByUser, lease.UserId);
        }

        Interlocked.Decrement(ref _connectionCount);
    }

    private static void Decrement(ConcurrentDictionary<string, int> counts, string key)
    {
        while (counts.TryGetValue(key, out var current))
        {
            if (current <= 1)
            {
                if (counts.TryRemove(new KeyValuePair<string, int>(key, current)))
                {
                    return;
                }
            }
            else if (counts.TryUpdate(key, current - 1, current))
            {
                return;
            }
        }
    }

    public void Dispose() => _authenticationSlots.Dispose();

    public sealed class ConnectionLease : IDisposable
    {
        private readonly WebSocketAdmissionController _owner;
        private int _released;

        internal ConnectionLease(WebSocketAdmissionController owner, string ipAddress)
        {
            _owner = owner;
            IpAddress = ipAddress;
        }

        internal string IpAddress { get; }

        internal string? UserId { get; private set; }

        public bool TryBindUser(string userId) => _owner.TryBindUser(this, userId);

        internal void BindUser(string userId) => UserId = userId;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                _owner.Release(this);
            }
        }
    }

    private sealed class AuthenticationLease(SemaphoreSlim semaphore) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                semaphore.Release();
            }
        }
    }
}
