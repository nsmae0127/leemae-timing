using System.Collections.Frozen;
using Timing.Contracts;

namespace Timing.Server.WebSockets;

internal static class ProtocolMessageDispatcher
{
    private static readonly FrozenDictionary<string, ProtocolMessageKind> MessageKinds =
        new Dictionary<string, ProtocolMessageKind>(StringComparer.Ordinal)
        {
            [MessageTypes.LatencyProbeAck] = ProtocolMessageKind.LatencyProbeAck,
            [MessageTypes.Ping] = ProtocolMessageKind.Ping,
            [MessageTypes.StartRound] = ProtocolMessageKind.StartRound,
            [MessageTypes.StopRound] = ProtocolMessageKind.StopRound,
            [MessageTypes.GetBootstrap] = ProtocolMessageKind.GetBootstrap,
            [MessageTypes.GetLeaderboard] = ProtocolMessageKind.GetLeaderboard,
            [MessageTypes.GetPlayerState] = ProtocolMessageKind.GetPlayerState,
            [MessageTypes.GetAchievementProfile] = ProtocolMessageKind.GetAchievementProfile,
            [MessageTypes.EquipTitle] = ProtocolMessageKind.EquipTitle,
            [MessageTypes.ClaimShareReward] = ProtocolMessageKind.ClaimShareReward,
            [MessageTypes.ClaimAdReward] = ProtocolMessageKind.ClaimAdReward,
        }.ToFrozenDictionary(StringComparer.Ordinal);

    public static bool TryResolve(string messageType, out ProtocolMessageKind messageKind) =>
        MessageKinds.TryGetValue(messageType, out messageKind);
}

internal enum ProtocolMessageKind
{
    LatencyProbeAck,
    Ping,
    StartRound,
    StopRound,
    GetBootstrap,
    GetLeaderboard,
    GetPlayerState,
    GetAchievementProfile,
    EquipTitle,
    ClaimShareReward,
    ClaimAdReward,
}
