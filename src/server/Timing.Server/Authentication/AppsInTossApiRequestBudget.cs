using Microsoft.Extensions.Options;

namespace Timing.Server.Authentication;

public sealed class AppsInTossApiRequestBudget(
    TimeProvider timeProvider,
    IOptions<AuthenticationOptions> options)
{
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(1);
    private const int LoginRequestCost = 2;

    private readonly object _gate = new();
    private readonly Queue<long> _requestTimestamps = new();
    private readonly int _maximumRequestsPerMinute = options.Value.TossApiMaximumRequestsPerMinute;
    private int _heldRequests;

    public bool TryReserveLogin(out LoginReservation? reservation)
    {
        reservation = null;
        var now = timeProvider.GetTimestamp();
        lock (_gate)
        {
            RemoveExpiredRequests(now);
            if (_requestTimestamps.Count + _heldRequests + LoginRequestCost >
                _maximumRequestsPerMinute)
            {
                return false;
            }

            _heldRequests += LoginRequestCost;
            reservation = new LoginReservation(this, LoginRequestCost);
            return true;
        }
    }

    private void RecordRequest()
    {
        var now = timeProvider.GetTimestamp();
        lock (_gate)
        {
            RemoveExpiredRequests(now);
            _heldRequests--;
            _requestTimestamps.Enqueue(now);
        }
    }

    private void ReleaseHeldRequests(int count)
    {
        lock (_gate)
        {
            _heldRequests -= count;
        }
    }

    private void RemoveExpiredRequests(long now)
    {
        while (_requestTimestamps.TryPeek(out var timestamp) &&
               timeProvider.GetElapsedTime(timestamp, now) >= Window)
        {
            _requestTimestamps.Dequeue();
        }
    }

    public sealed class LoginReservation : IDisposable
    {
        private readonly AppsInTossApiRequestBudget _owner;
        private int _remainingRequests;

        internal LoginReservation(AppsInTossApiRequestBudget owner, int requestCount)
        {
            _owner = owner;
            _remainingRequests = requestCount;
        }

        public void RecordRequest()
        {
            var remaining = Interlocked.Decrement(ref _remainingRequests);
            if (remaining < 0)
            {
                Interlocked.Increment(ref _remainingRequests);
                throw new InvalidOperationException("The reserved Toss API request budget is exhausted.");
            }

            _owner.RecordRequest();
        }

        public void Dispose()
        {
            var remaining = Interlocked.Exchange(ref _remainingRequests, 0);
            if (remaining > 0)
            {
                _owner.ReleaseHeldRequests(remaining);
            }
        }
    }
}
