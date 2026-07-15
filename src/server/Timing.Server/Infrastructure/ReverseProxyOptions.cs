using System.Net;
using Microsoft.Extensions.Options;

namespace Timing.Server.Infrastructure;

public sealed class ReverseProxyOptions
{
    public const string SectionName = "ReverseProxy";

    public string[] KnownProxies { get; set; } = [];
}

public sealed class ReverseProxyOptionsValidator(IHostEnvironment environment)
    : IValidateOptions<ReverseProxyOptions>
{
    public ValidateOptionsResult Validate(string? name, ReverseProxyOptions options)
    {
        if (environment.IsProduction() && options.KnownProxies.Length == 0)
        {
            return ValidateOptionsResult.Fail(
                "ReverseProxy:KnownProxies must contain the exact Caddy address in Production.");
        }

        foreach (var proxy in options.KnownProxies)
        {
            if (!IPAddress.TryParse(proxy, out _))
            {
                return ValidateOptionsResult.Fail(
                    $"ReverseProxy:KnownProxies contains an invalid IP address: '{proxy}'.");
            }
        }

        return ValidateOptionsResult.Success;
    }
}
