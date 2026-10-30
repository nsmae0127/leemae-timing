using Microsoft.Extensions.Options;
using Microsoft.Extensions.Primitives;

namespace Timing.Server.WebSockets;

public sealed class WebSocketOriginPolicy
{
    private readonly bool _requireOrigin;
    private readonly HashSet<string> _allowedOrigins;

    public WebSocketOriginPolicy(IOptions<WebSocketSecurityOptions> options)
    {
        _requireOrigin = options.Value.RequireOrigin;
        _allowedOrigins = options.Value.AllowedOrigins
            .Select(origin => TryNormalizeOrigin(origin, out var normalized) ? normalized : origin)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    public bool IsAllowed(StringValues originHeader)
    {
        if (originHeader.Count == 0)
        {
            return !_requireOrigin;
        }

        if (originHeader.Count != 1 ||
            !TryNormalizeOrigin(originHeader[0], out var normalizedOrigin))
        {
            return false;
        }

        return _allowedOrigins.Count == 0
            ? !_requireOrigin
            : _allowedOrigins.Contains(normalizedOrigin);
    }

    internal static bool TryNormalizeOrigin(string? origin, out string normalized)
    {
        normalized = "";
        if (string.IsNullOrWhiteSpace(origin) ||
            !Uri.TryCreate(origin, UriKind.Absolute, out var uri) ||
            (uri.Scheme is not ("http" or "https") && !(uri.Scheme == "capacitor" && uri.Host == "localhost" && uri.Port == -1)) ||
            string.IsNullOrWhiteSpace(uri.Host) ||
            !string.IsNullOrEmpty(uri.UserInfo) ||
            uri.AbsolutePath != "/" ||
            !string.IsNullOrEmpty(uri.Query) ||
            !string.IsNullOrEmpty(uri.Fragment))
        {
            return false;
        }

        normalized = uri.GetComponents(
            UriComponents.SchemeAndServer,
            UriFormat.UriEscaped);
        return true;
    }
}
