namespace Timing.Server.Infrastructure.Storage;

public sealed class StorageOptions
{
    public const string SectionName = "Storage";

    public string Mode { get; set; } = StorageModes.Redis;

    public string? PointLedgerMode { get; set; }

    public string ContentMode { get; set; } = StorageModes.Json;

    public string EffectivePointLedgerMode =>
        string.IsNullOrWhiteSpace(PointLedgerMode) ? Mode : PointLedgerMode;

    public bool IsMemoryMode() =>
        string.Equals(Mode, StorageModes.Memory, StringComparison.OrdinalIgnoreCase);

    public bool IsPointLedgerMemoryMode() =>
        string.Equals(EffectivePointLedgerMode, StorageModes.Memory, StringComparison.OrdinalIgnoreCase);

    public bool IsPointLedgerRedisMode() =>
        string.Equals(EffectivePointLedgerMode, StorageModes.Redis, StringComparison.OrdinalIgnoreCase);

    public bool IsPointLedgerPostgresMode() =>
        StorageModes.IsPostgresMode(EffectivePointLedgerMode);

    public bool IsContentPostgresMode() =>
        StorageModes.IsPostgresMode(ContentMode);

    public bool UsesPostgres() =>
        IsPointLedgerPostgresMode() || IsContentPostgresMode();
}

public static class StorageModes
{
    public const string Redis = "Redis";
    public const string Memory = "Memory";
    public const string Json = "Json";
    public const string Postgres = "Postgres";
    public const string PostgreSql = "PostgreSql";

    public static bool IsPrimaryStorageMode(string? mode) =>
        string.Equals(mode, Redis, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(mode, Memory, StringComparison.OrdinalIgnoreCase);

    public static bool IsPointLedgerStorageMode(string? mode) =>
        IsPrimaryStorageMode(mode) || IsPostgresMode(mode);

    public static bool IsContentStorageMode(string? mode) =>
        string.Equals(mode, Json, StringComparison.OrdinalIgnoreCase) ||
        IsPostgresMode(mode);

    public static bool IsPostgresMode(string? mode) =>
        string.Equals(mode, Postgres, StringComparison.OrdinalIgnoreCase) ||
        string.Equals(mode, PostgreSql, StringComparison.OrdinalIgnoreCase);
}
