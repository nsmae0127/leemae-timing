using System.Text.Json.Serialization;
using Timing.Contracts;

namespace Timing.Server.WebSockets;

[JsonSourceGenerationOptions(
    PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase,
    PropertyNameCaseInsensitive = false)]
[JsonSerializable(typeof(ProtocolEnvelope<HelloPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<AuthenticatePayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<AuthenticatedPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<PingPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<PongPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<LatencyProbePayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<LatencyProbeAckPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<StartRoundPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<RoundStartedPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<StopRoundPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<RoundResultPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<GetLeaderboardPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<LeaderboardPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<GetPlayerStatePayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<PlayerStatePayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<GetBootstrapPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<BootstrapPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<GetAchievementProfilePayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<AchievementProfilePayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<EquipTitlePayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<TitleEquippedPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<ClaimShareRewardPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<ShareRewardGrantedPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<ClaimAdRewardPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<AdRewardGrantedPayload>))]
[JsonSerializable(typeof(ProtocolEnvelope<ErrorPayload>))]
internal sealed partial class TimingProtocolJsonSerializerContext : JsonSerializerContext;
