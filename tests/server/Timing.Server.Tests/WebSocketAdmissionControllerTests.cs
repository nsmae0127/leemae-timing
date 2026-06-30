using Microsoft.Extensions.Options;
using Timing.Server.WebSockets;

namespace Timing.Server.Tests;

public sealed class WebSocketAdmissionControllerTests
{
    [Fact]
    public void EnforcesAndReleasesTotalAndIpConnectionLimits()
    {
        using var controller = CreateController(maximumConnections: 2, maximumConnectionsPerIp: 1);

        Assert.True(controller.TryAcquireConnection("10.0.0.1", out var first));
        Assert.False(controller.TryAcquireConnection("10.0.0.1", out _));
        Assert.True(controller.TryAcquireConnection("10.0.0.2", out var second));
        Assert.False(controller.TryAcquireConnection("10.0.0.3", out _));

        first!.Dispose();
        Assert.True(controller.TryAcquireConnection("10.0.0.1", out var replacement));

        replacement!.Dispose();
        second!.Dispose();
    }

    [Fact]
    public void EnforcesAndReleasesPerUserConnectionLimit()
    {
        using var controller = CreateController(maximumConnectionsPerUser: 1);
        Assert.True(controller.TryAcquireConnection("10.0.0.1", out var first));
        Assert.True(controller.TryAcquireConnection("10.0.0.2", out var second));

        Assert.True(first!.TryBindUser("player-1"));
        Assert.False(second!.TryBindUser("player-1"));

        first.Dispose();
        Assert.True(second.TryBindUser("player-1"));
        second.Dispose();
    }

    private static WebSocketAdmissionController CreateController(
        int maximumConnections = 10,
        int maximumConnectionsPerIp = 10,
        int maximumConnectionsPerUser = 10) =>
        new(Options.Create(new WebSocketSessionOptions
        {
            MaximumConcurrentConnections = maximumConnections,
            MaximumConnectionsPerIp = maximumConnectionsPerIp,
            MaximumConnectionsPerUser = maximumConnectionsPerUser,
            MaximumConcurrentAuthentications = 2,
        }));
}
