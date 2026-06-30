using Timing.Server.Infrastructure.Storage;

namespace Timing.Server.Tests;

public sealed class StorageOptionsTests
{
    [Fact]
    public void PointLedgerModeDefaultsToPrimaryStorageMode()
    {
        var options = new StorageOptions { Mode = StorageModes.Redis };

        Assert.Equal(StorageModes.Redis, options.EffectivePointLedgerMode);
        Assert.True(options.IsPointLedgerRedisMode());
        Assert.False(options.IsPointLedgerPostgresMode());
        Assert.Equal(StorageModes.Json, options.ContentMode);
        Assert.False(options.UsesPostgres());
    }

    [Theory]
    [InlineData(StorageModes.Postgres)]
    [InlineData(StorageModes.PostgreSql)]
    [InlineData("postgres")]
    public void PointLedgerModeSupportsPostgresAliases(string mode)
    {
        var options = new StorageOptions
        {
            Mode = StorageModes.Redis,
            PointLedgerMode = mode,
        };

        Assert.True(options.IsPointLedgerPostgresMode());
        Assert.True(StorageModes.IsPointLedgerStorageMode(mode));
        Assert.True(options.UsesPostgres());
    }

    [Theory]
    [InlineData(StorageModes.Postgres)]
    [InlineData(StorageModes.PostgreSql)]
    [InlineData("postgres")]
    public void ContentModeSupportsPostgresAliases(string mode)
    {
        var options = new StorageOptions
        {
            Mode = StorageModes.Redis,
            ContentMode = mode,
        };

        Assert.True(options.IsContentPostgresMode());
        Assert.True(StorageModes.IsContentStorageMode(mode));
        Assert.True(options.UsesPostgres());
    }
}
