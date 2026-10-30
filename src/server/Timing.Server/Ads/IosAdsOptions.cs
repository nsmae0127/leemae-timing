namespace Timing.Server.Ads;

public sealed class IosAdsOptions
{
    public string RewardedAdUnitId { get; set; } = "";
    public string InterstitialAdUnitId { get; set; } = "";
    public bool RewardedEnabled => !string.IsNullOrEmpty(RewardedAdUnitId);
}
