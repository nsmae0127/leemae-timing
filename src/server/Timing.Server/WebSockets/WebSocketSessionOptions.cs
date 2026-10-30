using Timing.Contracts;

namespace Timing.Server.WebSockets;

public sealed class WebSocketSessionOptions
{
    public const string SectionName = "WebSocket";

    public int AuthenticationTimeoutMs { get; set; } = 5_000;

    public int MaximumMessageBytes { get; set; } = ProtocolConstants.MaximumMessageBytes;

    public int IdleTimeoutMs { get; set; } = 120_000;

    public int MaximumMessagesPerSecond { get; set; } = 30;

    public int MaximumMessagesPerSecondGlobal { get; set; } = 100_000;

    public int LatencyProbeCount { get; set; } = 5;

    public int MaximumAcceptedProbeRoundTripMs { get; set; } = 1_000;

    public int MaximumConcurrentConnections { get; set; } = 10_000;

    public int MaximumConnectionsPerIp { get; set; } = 100;

    public int MaximumConnectionsPerUser { get; set; } = 3;

    public int MaximumConcurrentAuthentications { get; set; } = 256;

    public int OutboundQueueCapacity { get; set; } = 64;

    public int InboundQueueCapacity { get; set; } = 32;

    public int SendTimeoutMs { get; set; } = 5_000;
}
