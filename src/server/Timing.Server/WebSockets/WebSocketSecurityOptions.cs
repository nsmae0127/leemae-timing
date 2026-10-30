using Microsoft.Extensions.Options;

namespace Timing.Server.WebSockets;

public sealed class WebSocketSecurityOptions
{
    public const string SectionName = "WebSocketSecurity";

    public bool RequireOrigin { get; set; }

    public string[] AllowedOrigins { get; set; } = [];
}

public sealed class WebSocketSecurityOptionsValidator(IHostEnvironment environment)
    : IValidateOptions<WebSocketSecurityOptions>
{
    public ValidateOptionsResult Validate(string? name, WebSocketSecurityOptions options)
    {
        if (environment.IsProduction() && !options.RequireOrigin)
        {
            return ValidateOptionsResult.Fail(
                "WebSocketSecurity:RequireOrigin must be true in Production.");
        }

        if (options.RequireOrigin && options.AllowedOrigins.Length == 0)
        {
            return ValidateOptionsResult.Fail(
                "WebSocketSecurity:AllowedOrigins must contain at least one origin when origin checks are required.");
        }

        foreach (var origin in options.AllowedOrigins)
        {
            if (!WebSocketOriginPolicy.TryNormalizeOrigin(origin, out var normalized) ||
                !string.Equals(origin, normalized, StringComparison.OrdinalIgnoreCase))
            {
                return ValidateOptionsResult.Fail(
                    $"WebSocketSecurity:AllowedOrigins contains an invalid or non-canonical origin: '{origin}'.");
            }

            if (environment.IsProduction() &&
                !normalized.StartsWith("https://", StringComparison.OrdinalIgnoreCase) && normalized != "capacitor://localhost")
            {
                return ValidateOptionsResult.Fail(
                    "Production WebSocket origins must use HTTPS or the exact capacitor://localhost native origin.");
            }
        }

        return ValidateOptionsResult.Success;
    }
}
