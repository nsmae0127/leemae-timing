using System.Security.Cryptography.X509Certificates;
using Microsoft.Extensions.Options;

namespace Timing.Server.Authentication;

public sealed class AppsInTossMtlsCertificate : IDisposable
{
    private readonly X509Certificate2? _certificate;
    private readonly bool _allowsClientAuthentication;

    public AppsInTossMtlsCertificate(IOptions<AuthenticationOptions> options)
    {
        Enabled = options.Value.IsAppsInTossLoginMode();
        if (!Enabled)
        {
            return;
        }

        _certificate = X509Certificate2.CreateFromPemFile(
            options.Value.MtlsCertificatePath,
            options.Value.MtlsPrivateKeyPath);
        NotBeforeUtc = new DateTimeOffset(_certificate.NotBefore.ToUniversalTime(), TimeSpan.Zero);
        NotAfterUtc = new DateTimeOffset(_certificate.NotAfter.ToUniversalTime(), TimeSpan.Zero);
        _allowsClientAuthentication =
            AppsInTossMtlsCertificatePurpose.AllowsClientAuthentication(_certificate);
    }

    public bool Enabled { get; }

    public DateTimeOffset? NotBeforeUtc { get; }

    public DateTimeOffset? NotAfterUtc { get; }

    public X509Certificate2 Certificate =>
        _certificate ?? throw new InvalidOperationException(
            "Apps in Toss mTLS is not enabled for this process.");

    public bool IsReady(DateTimeOffset now) =>
        !Enabled ||
        (NotBeforeUtc <= now &&
            NotAfterUtc > now &&
            Certificate.HasPrivateKey &&
            _allowsClientAuthentication);

    public void Dispose() => _certificate?.Dispose();
}
