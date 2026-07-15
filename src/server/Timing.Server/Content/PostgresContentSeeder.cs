using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Extensions.Options;
using Npgsql;
using NpgsqlTypes;
using Timing.Server.Infrastructure.Postgres;
using Timing.Server.Infrastructure.Storage;

namespace Timing.Server.Content;

public sealed class PostgresContentSeeder(
    PostgresDataSourceProvider dataSourceProvider,
    IWebHostEnvironment environment,
    IOptions<StorageOptions> storageOptions,
    ILogger<PostgresContentSeeder> logger) : IHostedService
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        if (!ShouldSeedContent(storageOptions.Value))
        {
            return;
        }

        var stagesPath = FindDataFile("stages.json");
        var titlesPath = FindDataFile("titles.json");
        var stageHash = ComputeSha256(stagesPath);
        var titleHash = ComputeSha256(titlesPath);
        var contentVersion = $"bundled-{stageHash[..12]}-{titleHash[..12]}";

        await using var connection = await dataSourceProvider
            .GetDataSource()
            .OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        var stages = await LoadJsonAsync<StageCatalogDocument>(stagesPath, cancellationToken);
        var titles = await LoadJsonAsync<List<TitleDefinitionDocument>>(titlesPath, cancellationToken);

        await UpsertContentVersionAsync(
            connection,
            transaction,
            contentVersion,
            stageHash,
            titleHash,
            cancellationToken);
        await ClearVersionRowsAsync(connection, transaction, contentVersion, cancellationToken);
        await UpsertStagesAsync(connection, transaction, contentVersion, stages, cancellationToken);
        await UpsertTitlesAsync(connection, transaction, contentVersion, titles, cancellationToken);

        await transaction.CommitAsync(cancellationToken);
        logger.LogInformation(
            "Seeded Postgres content version {ContentVersion} from bundled JSON",
            contentVersion);
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    internal static bool ShouldSeedContent(StorageOptions options) =>
        options.IsContentPostgresMode();

    private async Task UpsertContentVersionAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        string contentVersion,
        string stageHash,
        string titleHash,
        CancellationToken cancellationToken)
    {
        await ExecuteNonQueryAsync(
            connection,
            transaction,
            """
            UPDATE content_versions
            SET is_active = FALSE
            WHERE is_active = TRUE AND content_version <> @content_version;
            """,
            cancellationToken,
            ("content_version", contentVersion));

        await ExecuteNonQueryAsync(
            connection,
            transaction,
            """
            INSERT INTO content_versions (
                content_version,
                stage_content_hash,
                title_content_hash,
                source,
                is_active,
                published_at
            )
            VALUES (
                @content_version,
                @stage_content_hash,
                @title_content_hash,
                'bundled-json',
                TRUE,
                now()
            )
            ON CONFLICT (content_version) DO UPDATE SET
                stage_content_hash = EXCLUDED.stage_content_hash,
                title_content_hash = EXCLUDED.title_content_hash,
                source = EXCLUDED.source,
                is_active = TRUE,
                published_at = COALESCE(content_versions.published_at, EXCLUDED.published_at);
            """,
            cancellationToken,
            ("content_version", contentVersion),
            ("stage_content_hash", stageHash),
            ("title_content_hash", titleHash));
    }

    private static async Task ClearVersionRowsAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        string contentVersion,
        CancellationToken cancellationToken)
    {
        await ExecuteNonQueryAsync(
            connection,
            transaction,
            "DELETE FROM stage_definitions WHERE content_version = @content_version;",
            cancellationToken,
            ("content_version", contentVersion));
        await ExecuteNonQueryAsync(
            connection,
            transaction,
            "DELETE FROM stage_world_definitions WHERE content_version = @content_version;",
            cancellationToken,
            ("content_version", contentVersion));
        await ExecuteNonQueryAsync(
            connection,
            transaction,
            "DELETE FROM title_definitions WHERE content_version = @content_version;",
            cancellationToken,
            ("content_version", contentVersion));
        await ExecuteNonQueryAsync(
            connection,
            transaction,
            "DELETE FROM achievement_definitions WHERE content_version = @content_version;",
            cancellationToken,
            ("content_version", contentVersion));
    }

    private static async Task UpsertStagesAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        string contentVersion,
        StageCatalogDocument stages,
        CancellationToken cancellationToken)
    {
        for (var worldIndex = 0; worldIndex < stages.Worlds.Count; worldIndex++)
        {
            var world = stages.Worlds[worldIndex];
            await ExecuteNonQueryAsync(
                connection,
                transaction,
                """
                INSERT INTO stage_world_definitions (content_version, world_id, world_name, sort_order)
                VALUES (@content_version, @world_id, @world_name, @sort_order)
                ON CONFLICT (content_version, world_id) DO UPDATE SET
                    world_name = EXCLUDED.world_name,
                    sort_order = EXCLUDED.sort_order;
                """,
                cancellationToken,
                ("content_version", contentVersion),
                ("world_id", world.WorldId),
                ("world_name", world.WorldName),
                ("sort_order", worldIndex));

            for (var stageIndex = 0; stageIndex < world.Stages.Count; stageIndex++)
            {
                var stage = world.Stages[stageIndex];
                await ExecuteNonQueryAsync(
                    connection,
                    transaction,
                    """
                    INSERT INTO stage_definitions (
                        content_version,
                        stage_id,
                        world_id,
                        stage_name,
                        sort_order,
                        target_duration_ms,
                        blind_start_ms,
                        tolerance_star1_ms,
                        tolerance_star2_ms,
                        tolerance_star3_ms,
                        gimmick_type,
                        guide_text,
                        enabled,
                        updated_at
                    )
                    VALUES (
                        @content_version,
                        @stage_id,
                        @world_id,
                        @stage_name,
                        @sort_order,
                        @target_duration_ms,
                        @blind_start_ms,
                        @tolerance_star1_ms,
                        @tolerance_star2_ms,
                        @tolerance_star3_ms,
                        @gimmick_type,
                        @guide_text,
                        TRUE,
                        now()
                    )
                    ON CONFLICT (content_version, stage_id) DO UPDATE SET
                        world_id = EXCLUDED.world_id,
                        stage_name = EXCLUDED.stage_name,
                        sort_order = EXCLUDED.sort_order,
                        target_duration_ms = EXCLUDED.target_duration_ms,
                        blind_start_ms = EXCLUDED.blind_start_ms,
                        tolerance_star1_ms = EXCLUDED.tolerance_star1_ms,
                        tolerance_star2_ms = EXCLUDED.tolerance_star2_ms,
                        tolerance_star3_ms = EXCLUDED.tolerance_star3_ms,
                        gimmick_type = EXCLUDED.gimmick_type,
                        guide_text = EXCLUDED.guide_text,
                        enabled = EXCLUDED.enabled,
                        updated_at = now();
                    """,
                    cancellationToken,
                    ("content_version", contentVersion),
                    ("stage_id", stage.StageId),
                    ("world_id", world.WorldId),
                    ("stage_name", stage.StageName),
                    ("sort_order", stageIndex),
                    ("target_duration_ms", stage.TargetDurationMs),
                    ("blind_start_ms", stage.BlindStartMs),
                    ("tolerance_star1_ms", stage.ToleranceStar1Ms),
                    ("tolerance_star2_ms", stage.ToleranceStar2Ms),
                    ("tolerance_star3_ms", stage.ToleranceStar3Ms),
                    ("gimmick_type", stage.GimmickType),
                    ("guide_text", stage.GuideText));
            }
        }
    }

    private static async Task UpsertTitlesAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        string contentVersion,
        IReadOnlyList<TitleDefinitionDocument> titles,
        CancellationToken cancellationToken)
    {
        for (var index = 0; index < titles.Count; index++)
        {
            var title = titles[index];
            var ruleJson = JsonSerializer.Serialize(
                new
                {
                    title.ConditionType,
                    title.ConditionValue,
                    title.ConditionCount,
                    title.ConditionLabel,
                    title.UnlockModel,
                },
                JsonOptions);

            await ExecuteNonQueryAsync(
                connection,
                transaction,
                """
                INSERT INTO achievement_definitions (
                    content_version,
                    achievement_id,
                    title,
                    description,
                    rule_json,
                    enabled,
                    updated_at
                )
                VALUES (
                    @content_version,
                    @achievement_id,
                    @title,
                    @description,
                    @rule_json,
                    @enabled,
                    now()
                )
                ON CONFLICT (content_version, achievement_id) DO UPDATE SET
                    title = EXCLUDED.title,
                    description = EXCLUDED.description,
                    rule_json = EXCLUDED.rule_json,
                    enabled = EXCLUDED.enabled,
                    updated_at = now();
                """,
                cancellationToken,
                ("content_version", contentVersion),
                ("achievement_id", title.ServerId),
                ("title", title.TitleName),
                ("description", title.Description),
                ("rule_json", new JsonbParameterValue(ruleJson)),
                ("enabled", title.Enabled));

            await ExecuteNonQueryAsync(
                connection,
                transaction,
                """
                INSERT INTO title_definitions (
                    content_version,
                    title_id,
                    achievement_id,
                    title_name,
                    category,
                    rarity,
                    description,
                    condition_type,
                    condition_value,
                    condition_count,
                    condition_label,
                    unlock_model,
                    badge_color,
                    enabled,
                    sort_order,
                    updated_at
                )
                VALUES (
                    @content_version,
                    @title_id,
                    @achievement_id,
                    @title_name,
                    @category,
                    @rarity,
                    @description,
                    @condition_type,
                    @condition_value,
                    @condition_count,
                    @condition_label,
                    @unlock_model,
                    @badge_color,
                    @enabled,
                    @sort_order,
                    now()
                )
                ON CONFLICT (content_version, title_id) DO UPDATE SET
                    achievement_id = EXCLUDED.achievement_id,
                    title_name = EXCLUDED.title_name,
                    category = EXCLUDED.category,
                    rarity = EXCLUDED.rarity,
                    description = EXCLUDED.description,
                    condition_type = EXCLUDED.condition_type,
                    condition_value = EXCLUDED.condition_value,
                    condition_count = EXCLUDED.condition_count,
                    condition_label = EXCLUDED.condition_label,
                    unlock_model = EXCLUDED.unlock_model,
                    badge_color = EXCLUDED.badge_color,
                    enabled = EXCLUDED.enabled,
                    sort_order = EXCLUDED.sort_order,
                    updated_at = now();
                """,
                cancellationToken,
                ("content_version", contentVersion),
                ("title_id", title.TitleId),
                ("achievement_id", title.ServerId),
                ("title_name", title.TitleName),
                ("category", title.Category),
                ("rarity", title.Rarity),
                ("description", title.Description),
                ("condition_type", title.ConditionType),
                ("condition_value", title.ConditionValue),
                ("condition_count", title.ConditionCount is { } conditionCount
                    ? conditionCount
                    : new TypedNullParameterValue(NpgsqlDbType.Integer)),
                ("condition_label", title.ConditionLabel),
                ("unlock_model", title.UnlockModel),
                ("badge_color", title.BadgeColor),
                ("enabled", title.Enabled),
                ("sort_order", index));
        }
    }

    private string FindDataFile(string fileName)
    {
        var candidatePaths = new[]
        {
            Path.Combine(environment.ContentRootPath, "data", fileName),
            Path.Combine(AppContext.BaseDirectory, "data", fileName),
            Path.GetFullPath(Path.Combine(
                environment.ContentRootPath,
                "..",
                "..",
                "client",
                "public",
                "data",
                fileName)),
        };

        return candidatePaths.FirstOrDefault(File.Exists) ??
            throw new FileNotFoundException($"Could not find {fileName}.", candidatePaths[0]);
    }

    private static string ComputeSha256(string path)
    {
        using var stream = File.OpenRead(path);
        return Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant();
    }

    private static async Task<T> LoadJsonAsync<T>(string path, CancellationToken cancellationToken)
    {
        await using var stream = File.OpenRead(path);
        return await JsonSerializer.DeserializeAsync<T>(stream, JsonOptions, cancellationToken) ??
            throw new InvalidOperationException($"{path} is empty or invalid.");
    }

    private static async Task ExecuteNonQueryAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        string sql,
        CancellationToken cancellationToken,
        params (string Name, object? Value)[] parameters)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = sql;
        foreach (var parameter in parameters)
        {
            if (parameter.Value is JsonbParameterValue jsonb)
            {
                command.Parameters.AddWithValue(parameter.Name, NpgsqlDbType.Jsonb, jsonb.Value);
                continue;
            }

            if (parameter.Value is TypedNullParameterValue typedNull)
            {
                command.Parameters.AddWithValue(parameter.Name, typedNull.Type, DBNull.Value);
                continue;
            }

            command.Parameters.AddWithValue(parameter.Name, parameter.Value ?? DBNull.Value);
        }

        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private sealed class StageCatalogDocument
    {
        public List<StageWorldDocument> Worlds { get; set; } = [];
    }

    private sealed class StageWorldDocument
    {
        public int WorldId { get; set; }

        public string WorldName { get; set; } = "";

        public List<StageDocument> Stages { get; set; } = [];
    }

    private sealed class StageDocument
    {
        public int StageId { get; set; }

        public string StageName { get; set; } = "";

        public int TargetDurationMs { get; set; }

        public int BlindStartMs { get; set; }

        public int ToleranceStar1Ms { get; set; }

        public int ToleranceStar2Ms { get; set; }

        public int ToleranceStar3Ms { get; set; }

        public string GimmickType { get; set; } = "None";

        public string GuideText { get; set; } = "";
    }

    private sealed class TitleDefinitionDocument
    {
        public string TitleId { get; set; } = "";

        public string ServerId { get; set; } = "";

        public string TitleName { get; set; } = "";

        public string Category { get; set; } = "";

        public string Rarity { get; set; } = "";

        public string Description { get; set; } = "";

        public string ConditionType { get; set; } = "";

        public decimal ConditionValue { get; set; }

        public int? ConditionCount { get; set; }

        public string ConditionLabel { get; set; } = "";

        public string UnlockModel { get; set; } = "";

        public string BadgeColor { get; set; } = "";

        public bool Enabled { get; set; } = true;
    }

    private readonly record struct JsonbParameterValue(string Value);

    private readonly record struct TypedNullParameterValue(NpgsqlDbType Type);
}
