using Microsoft.Extensions.Options;

namespace Timing.Server.Tickets;

public sealed class ContactsViralRewardOptions
{
    public const string SectionName = "ContactsViralReward";
    public const string RequiredModuleId = "5cf78f1c-d0ab-45c3-a9b4-60b1069defdd";
    public const int RequiredRewardAmount = 1;
    public const string RequiredRewardUnit = "랭킹 티켓";
    public const int MaximumRecipientsPerClaim = 2;

    public bool Enabled { get; set; }

    public string ModuleId { get; set; } = string.Empty;

    public int RewardAmount { get; set; } = RequiredRewardAmount;

    public string RewardUnit { get; set; } = RequiredRewardUnit;
}

public sealed class ContactsViralRewardOptionsValidator
    : IValidateOptions<ContactsViralRewardOptions>
{
    public ValidateOptionsResult Validate(string? name, ContactsViralRewardOptions options)
    {
        if (!options.Enabled)
        {
            return ValidateOptionsResult.Success;
        }

        if (!string.Equals(
                options.ModuleId,
                ContactsViralRewardOptions.RequiredModuleId,
                StringComparison.OrdinalIgnoreCase))
        {
            return ValidateOptionsResult.Fail(
                "ContactsViralReward:ModuleId must match the Apps in Toss console reward ID.");
        }

        if (options.RewardAmount != ContactsViralRewardOptions.RequiredRewardAmount)
        {
            return ValidateOptionsResult.Fail(
                $"ContactsViralReward:RewardAmount must be {ContactsViralRewardOptions.RequiredRewardAmount}.");
        }

        if (!string.Equals(
                options.RewardUnit,
                ContactsViralRewardOptions.RequiredRewardUnit,
                StringComparison.Ordinal))
        {
            return ValidateOptionsResult.Fail(
                $"ContactsViralReward:RewardUnit must be '{ContactsViralRewardOptions.RequiredRewardUnit}'.");
        }

        return ValidateOptionsResult.Success;
    }
}
