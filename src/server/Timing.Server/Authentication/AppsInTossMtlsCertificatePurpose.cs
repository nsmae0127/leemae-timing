using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

namespace Timing.Server.Authentication;

internal static class AppsInTossMtlsCertificatePurpose
{
    private const string AnyExtendedKeyUsageOid = "2.5.29.37.0";
    private const string ClientAuthenticationOid = "1.3.6.1.5.5.7.3.2";

    public static bool AllowsClientAuthentication(X509Certificate2 certificate)
    {
        var extendedKeyUsageExtensions = certificate.Extensions
            .OfType<X509EnhancedKeyUsageExtension>()
            .ToArray();

        // RFC 5280 treats a missing EKU extension as unrestricted. OpenSSL and
        // .NET therefore accept such a certificate for TLS client authentication.
        if (extendedKeyUsageExtensions.Length == 0)
        {
            return true;
        }

        return extendedKeyUsageExtensions.Any(extension =>
            extension.EnhancedKeyUsages.Cast<Oid>().Any(oid =>
                oid.Value is ClientAuthenticationOid or AnyExtendedKeyUsageOid));
    }
}
