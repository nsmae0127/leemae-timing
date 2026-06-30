using Microsoft.Extensions.Options;
using Timing.Contracts;

namespace Timing.Server.Progression;

public sealed class TimingTierEvaluator(IOptions<TimingTierOptions> options)
{
    public string Evaluate(double? scoreMs)
    {
        if (scoreMs is null)
        {
            return TimingTiers.Unranked;
        }

        var score = scoreMs.Value;
        if (score <= options.Value.TimeMasterMaxScoreMs)
        {
            return TimingTiers.TimeMaster;
        }

        if (score <= options.Value.GoldMaxScoreMs)
        {
            return TimingTiers.Gold;
        }

        if (score <= options.Value.SilverMaxScoreMs)
        {
            return TimingTiers.Silver;
        }

        return score <= options.Value.BronzeMaxScoreMs
            ? TimingTiers.Bronze
            : TimingTiers.Participant;
    }
}
