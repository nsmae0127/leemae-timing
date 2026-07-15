using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.Extensions.Options;
using Timing.Server.Authentication;

namespace Timing.Server.Tests;

public sealed class AppsInTossMtlsCertificateTests
{
    [Fact]
    public void ReadinessTracksTheCertificateActuallyLoadedByTheHttpHandler()
    {
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest(
            "CN=timing-mtls-health-test",
            rsa,
            HashAlgorithmName.SHA256,
            RSASignaturePadding.Pkcs1);
        var notBefore = DateTimeOffset.UtcNow.AddMinutes(-1);
        var notAfter = DateTimeOffset.UtcNow.AddMinutes(1);
        using var generatedCertificate = request.CreateSelfSigned(notBefore, notAfter);
        var directory = Directory.CreateTempSubdirectory("timing-mtls-health-test-");
        var certificatePath = Path.Combine(directory.FullName, "client.pem");
        var keyPath = Path.Combine(directory.FullName, "client.key");
        File.WriteAllText(certificatePath, generatedCertificate.ExportCertificatePem());
        File.WriteAllText(keyPath, rsa.ExportPkcs8PrivateKeyPem());

        try
        {
            using var certificate = new AppsInTossMtlsCertificate(
                Options.Create(new AuthenticationOptions
                {
                    Mode = AuthenticationOptions.AppsInTossLoginMode,
                    MtlsCertificatePath = certificatePath,
                    MtlsPrivateKeyPath = keyPath,
                }));

            Assert.True(certificate.Enabled);
            Assert.True(certificate.IsReady(DateTimeOffset.UtcNow));
            Assert.False(certificate.IsReady(notAfter.AddMilliseconds(1)));
            Assert.True(certificate.Certificate.HasPrivateKey);
        }
        finally
        {
            directory.Delete(true);
        }
    }

    [Fact]
    public void DevelopmentModeDoesNotRequireMtlsMaterial()
    {
        using var certificate = new AppsInTossMtlsCertificate(
            Options.Create(new AuthenticationOptions
            {
                Mode = AuthenticationOptions.DevelopmentMode,
            }));

        Assert.False(certificate.Enabled);
        Assert.True(certificate.IsReady(DateTimeOffset.UtcNow));
    }
}
