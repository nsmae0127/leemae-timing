namespace Timing.Server.Infrastructure.Storage;

public sealed class StorageOptions
{
    public const string SectionName = "Storage";

    public string Mode { get; set; } = StorageModes.Redis;

    public bool IsMemoryMode() =>
        string.Equals(Mode, StorageModes.Memory, StringComparison.OrdinalIgnoreCase);
}

public static class StorageModes
{
    public const string Redis = "Redis";
    public const string Memory = "Memory";
}
