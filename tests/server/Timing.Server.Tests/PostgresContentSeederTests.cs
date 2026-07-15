using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Timing.Server.Content;
using Timing.Server.Infrastructure.Postgres;
using Timing.Server.Infrastructure.Storage;

namespace Timing.Server.Tests;

public sealed class PostgresContentSeederTests
{
    [Fact]
    public void ContentSeedingDependsOnlyOnContentStorageMode()
    {
        Assert.False(PostgresContentSeeder.ShouldSeedContent(new StorageOptions
        {
            PointLedgerMode = StorageModes.Postgres,
            ContentMode = StorageModes.Json,
        }));
        Assert.True(PostgresContentSeeder.ShouldSeedContent(new StorageOptions
        {
            PointLedgerMode = StorageModes.Redis,
            ContentMode = StorageModes.Postgres,
        }));
    }

    [Fact]
    public async Task PointLedgerOnlyPostgresModeDoesNotAccessContentOrDatabase()
    {
        var configuration = new ConfigurationBuilder().Build();
        await using var dataSourceProvider = new PostgresDataSourceProvider(configuration);
        var seeder = new PostgresContentSeeder(
            dataSourceProvider,
            new TestWebHostEnvironment(),
            Options.Create(new StorageOptions
            {
                PointLedgerMode = StorageModes.Postgres,
                ContentMode = StorageModes.Json,
            }),
            NullLogger<PostgresContentSeeder>.Instance);

        await seeder.StartAsync(CancellationToken.None);
    }

    private sealed class TestWebHostEnvironment : IWebHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Development";

        public string ApplicationName { get; set; } = "Timing.Server.Tests";

        public string ContentRootPath { get; set; } = "/content-must-not-be-read";

        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();

        public string WebRootPath { get; set; } = "/web-root-must-not-be-read";

        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
    }
}
