using Microsoft.Extensions.Options;
using Timing.Server.Authentication;

namespace Timing.Server.Tests;

public sealed class AppsInTossApiRequestBudgetTests
{
    [Fact]
    public void ConcurrentLoginsCannotReserveMoreThanTheConfiguredRequestBudget()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.UnixEpoch);
        var budget = new AppsInTossApiRequestBudget(
            clock,
            Options.Create(new AuthenticationOptions
            {
                TossApiMaximumRequestsPerMinute = 200,
            }));
        var admitted = 0;

        Parallel.For(0, 10_000, _ =>
        {
            if (budget.TryReserveLogin(out var reservation) && reservation is not null)
            {
                using (reservation)
                {
                    reservation.RecordRequest();
                    reservation.RecordRequest();
                }
                Interlocked.Increment(ref admitted);
            }
        });

        Assert.Equal(100, admitted);
        Assert.False(budget.TryReserveLogin(out _));

        clock.Advance(TimeSpan.FromMinutes(1));

        Assert.True(budget.TryReserveLogin(out var afterWindow));
        afterWindow?.Dispose();
    }

    [Fact]
    public void EachRequestKeepsItsOwnSixtySecondSlidingWindow()
    {
        var clock = new ManualTimeProvider(DateTimeOffset.UnixEpoch);
        var budget = new AppsInTossApiRequestBudget(
            clock,
            Options.Create(new AuthenticationOptions
            {
                TossApiMaximumRequestsPerMinute = 2,
            }));
        Assert.True(budget.TryReserveLogin(out var firstLogin));
        var reservation = Assert.IsType<AppsInTossApiRequestBudget.LoginReservation>(firstLogin);

        using (reservation)
        {
            reservation.RecordRequest();
            clock.Advance(TimeSpan.FromSeconds(59));
            reservation.RecordRequest();
        }

        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.False(budget.TryReserveLogin(out _));

        clock.Advance(TimeSpan.FromSeconds(59));
        Assert.True(budget.TryReserveLogin(out var afterBothRequestsExpire));
        afterBothRequestsExpire?.Dispose();
    }
}
