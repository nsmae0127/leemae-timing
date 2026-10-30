using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Primitives;
using Timing.Server.Infrastructure;
using Timing.Server.WebSockets;

namespace Timing.Server.Tests;

public sealed class WebSocketSecurityTests
{
    [Fact]
    public void NativeOriginMustBeExplicitAndExact()
    {
        var options = new WebSocketSecurityOptions { RequireOrigin = true, AllowedOrigins = ["capacitor://localhost"] };
        Assert.False(new WebSocketSecurityOptionsValidator(new TestHostEnvironment("Production")).Validate(null, options).Failed);
        var policy = new WebSocketOriginPolicy(Options.Create(options));
        Assert.True(policy.IsAllowed("capacitor://localhost"));
        Assert.False(policy.IsAllowed("capacitor://localhost.evil.example"));
        Assert.False(policy.IsAllowed("capacitor://localhost:443"));
        Assert.False(policy.IsAllowed("capacitor://localhost/path"));
        Assert.False(policy.IsAllowed("https://localhost"));
    }
    [Fact]
    public void RequiredOriginPolicyAllowsOnlyAnExactConfiguredOrigin()
    {
        var policy = new WebSocketOriginPolicy(Options.Create(new WebSocketSecurityOptions
        {
            RequireOrigin = true,
            AllowedOrigins = ["https://leemae-timing.apps.tossmini.com"],
        }));

        Assert.True(policy.IsAllowed("https://leemae-timing.apps.tossmini.com"));
        Assert.False(policy.IsAllowed(StringValues.Empty));
        Assert.False(policy.IsAllowed("https://evil.example"));
        Assert.False(policy.IsAllowed("https://leemae-timing.apps.tossmini.com.evil.example"));
        Assert.False(policy.IsAllowed("https://leemae-timing.apps.tossmini.com/path"));
        Assert.False(policy.IsAllowed(new StringValues([
            "https://leemae-timing.apps.tossmini.com",
            "https://evil.example",
        ])));
    }

    [Fact]
    public void ProductionRequiresHttpsOriginAllowlist()
    {
        var validator = new WebSocketSecurityOptionsValidator(new TestHostEnvironment("Production"));

        Assert.True(validator.Validate(null, new WebSocketSecurityOptions()).Failed);
        Assert.True(validator.Validate(null, new WebSocketSecurityOptions
        {
            RequireOrigin = true,
            AllowedOrigins = ["http://leemae-timing.apps.tossmini.com"],
        }).Failed);
        Assert.False(validator.Validate(null, new WebSocketSecurityOptions
        {
            RequireOrigin = true,
            AllowedOrigins = ["https://leemae-timing.apps.tossmini.com"],
        }).Failed);
    }

    [Fact]
    public void ProductionRequiresExactValidTrustedProxyAddresses()
    {
        var validator = new ReverseProxyOptionsValidator(new TestHostEnvironment("Production"));

        Assert.True(validator.Validate(null, new ReverseProxyOptions()).Failed);
        Assert.True(validator.Validate(null, new ReverseProxyOptions
        {
            KnownProxies = ["caddy"],
        }).Failed);
        Assert.False(validator.Validate(null, new ReverseProxyOptions
        {
            KnownProxies = ["127.0.0.1", "::1"],
        }).Failed);
    }

    private sealed class TestHostEnvironment(string environmentName) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = environmentName;

        public string ApplicationName { get; set; } = "Timing.Server.Tests";

        public string ContentRootPath { get; set; } = Directory.GetCurrentDirectory();

        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
