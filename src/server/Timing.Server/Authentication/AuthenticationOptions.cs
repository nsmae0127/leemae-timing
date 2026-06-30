using Microsoft.Extensions.Options;

namespace Timing.Server.Authentication;

public sealed class AuthenticationOptions
{
    public const string SectionName = "Authentication";
    public const string DevelopmentMode = "Development";
    public const string AppsInTossGameUserKeyMode = "AppsInTossGameUserKey";

    public string Mode { get; set; } = DevelopmentMode;

    public bool IsDevelopmentMode() =>
        string.Equals(Mode, DevelopmentMode, StringComparison.OrdinalIgnoreCase);

    public bool IsAppsInTossGameUserKeyMode() =>
        string.Equals(Mode, AppsInTossGameUserKeyMode, StringComparison.OrdinalIgnoreCase);
}

public sealed class AuthenticationOptionsValidator(IHostEnvironment environment)
    : IValidateOptions<AuthenticationOptions>
{
    public ValidateOptionsResult Validate(string? name, AuthenticationOptions options)
    {
        if (string.IsNullOrWhiteSpace(options.Mode))
        {
            return ValidateOptionsResult.Fail("Authentication:Mode is required.");
        }

        if (options.IsAppsInTossGameUserKeyMode())
        {
            return ValidateOptionsResult.Success;
        }

        if (!options.IsDevelopmentMode())
        {
            return ValidateOptionsResult.Fail(
                $"Unsupported Authentication:Mode '{options.Mode}'. Supported values: " +
                $"{AuthenticationOptions.DevelopmentMode}, {AuthenticationOptions.AppsInTossGameUserKeyMode}.");
        }

        return environment.IsDevelopment()
            ? ValidateOptionsResult.Success
            : ValidateOptionsResult.Fail("Development authentication may only run in the Development environment.");
    }
}
