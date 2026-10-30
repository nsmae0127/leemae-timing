using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Extensions.Options;

namespace Timing.Server.Authentication;

public sealed class AuthenticationOptions
{
    public const string SectionName = "Authentication";
    public const string DevelopmentMode = "Development";
    public const string AppsInTossLoginMode = "AppsInTossLogin";
    public const string AppleMode = "Apple";

    public string Mode { get; set; } = DevelopmentMode;

    public string MtlsCertificatePath { get; set; } = "";

    public string MtlsPrivateKeyPath { get; set; } = "";

    public int TossApiTimeoutMs { get; set; } = 3_500;

    public int TossApiMaximumRequestsPerMinute { get; set; } = 2_800;

    public bool IsDevelopmentMode() =>
        string.Equals(Mode, DevelopmentMode, StringComparison.OrdinalIgnoreCase);

    public bool IsAppleMode() => string.Equals(Mode, AppleMode, StringComparison.OrdinalIgnoreCase);

    public bool IsAppsInTossLoginMode() =>
        string.Equals(Mode, AppsInTossLoginMode, StringComparison.OrdinalIgnoreCase);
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

        if (options.IsAppsInTossLoginMode())
        {
            return ValidateAppsInTossLoginOptions(options);
        }

        if (options.IsAppleMode()) return ValidateOptionsResult.Success;

        if (!options.IsDevelopmentMode())
        {
            return ValidateOptionsResult.Fail(
                $"Unsupported Authentication:Mode '{options.Mode}'. Supported values: " +
                $"{AuthenticationOptions.DevelopmentMode}, {AuthenticationOptions.AppsInTossLoginMode}. " +
                "The legacy AppsInTossGameUserKey mode is intentionally rejected because a client-supplied " +
                "game-user hash is not a server-verifiable credential.");
        }

        return environment.IsDevelopment()
            ? ValidateOptionsResult.Success
            : ValidateOptionsResult.Fail("Development authentication may only run in the Development environment.");
    }

    private static ValidateOptionsResult ValidateAppsInTossLoginOptions(AuthenticationOptions options)
    {
        if (options.TossApiTimeoutMs is < 1_000 or > 15_000)
        {
            return ValidateOptionsResult.Fail(
                "Authentication:TossApiTimeoutMs must be between 1000 and 15000.");
        }

        if (options.TossApiMaximumRequestsPerMinute is < 2 or > 3_000)
        {
            return ValidateOptionsResult.Fail(
                "Authentication:TossApiMaximumRequestsPerMinute must be between 2 and 3000.");
        }

        if (string.IsNullOrWhiteSpace(options.MtlsCertificatePath) ||
            string.IsNullOrWhiteSpace(options.MtlsPrivateKeyPath))
        {
            return ValidateOptionsResult.Fail(
                "Authentication:MtlsCertificatePath and Authentication:MtlsPrivateKeyPath are required " +
                "for AppsInTossLogin.");
        }

        if (!Path.IsPathRooted(options.MtlsCertificatePath) ||
            !Path.IsPathRooted(options.MtlsPrivateKeyPath))
        {
            return ValidateOptionsResult.Fail(
                "Apps in Toss mTLS certificate and private-key paths must be absolute paths.");
        }

        if (!File.Exists(options.MtlsCertificatePath) || !File.Exists(options.MtlsPrivateKeyPath))
        {
            return ValidateOptionsResult.Fail(
                "The configured Apps in Toss mTLS certificate or private-key file does not exist.");
        }

        try
        {
            using var certificate = X509Certificate2.CreateFromPemFile(
                options.MtlsCertificatePath,
                options.MtlsPrivateKeyPath);
            var now = DateTimeOffset.UtcNow;
            if (!certificate.HasPrivateKey)
            {
                return ValidateOptionsResult.Fail(
                    "The configured Apps in Toss mTLS certificate does not contain its private key.");
            }

            if (!AppsInTossMtlsCertificatePurpose.AllowsClientAuthentication(certificate))
            {
                return ValidateOptionsResult.Fail(
                    "The configured Apps in Toss mTLS certificate is not valid for " +
                    "TLS Web Client Authentication.");
            }

            if (certificate.NotBefore.ToUniversalTime() > now.UtcDateTime ||
                certificate.NotAfter.ToUniversalTime() <= now.UtcDateTime)
            {
                return ValidateOptionsResult.Fail(
                    "The configured Apps in Toss mTLS certificate is not currently valid.");
            }
        }
        catch (Exception exception) when (
            exception is CryptographicException or IOException or UnauthorizedAccessException)
        {
            return ValidateOptionsResult.Fail(
                "The configured Apps in Toss mTLS certificate and private key could not be loaded.");
        }

        return ValidateOptionsResult.Success;
    }
}
