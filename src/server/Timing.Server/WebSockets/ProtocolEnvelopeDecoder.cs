using System.Text.Json;

namespace Timing.Server.WebSockets;

internal static class ProtocolEnvelopeDecoder
{
    public static bool TryDecode(
        ReadOnlyMemory<byte> json,
        out IncomingMessageMetadata metadata)
    {
        metadata = default;
        try
        {
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("type", out var typeElement) ||
                typeElement.ValueKind != JsonValueKind.String ||
                !root.TryGetProperty("sentAtUnixMs", out var sentAtElement) ||
                !sentAtElement.TryGetInt64(out var sentAtUnixMs) ||
                !root.TryGetProperty("payload", out var payloadElement) ||
                payloadElement.ValueKind != JsonValueKind.Object)
            {
                return false;
            }

            string? requestId = null;
            if (root.TryGetProperty("requestId", out var requestIdElement) &&
                requestIdElement.ValueKind is not JsonValueKind.Null)
            {
                if (requestIdElement.ValueKind != JsonValueKind.String)
                {
                    return false;
                }

                requestId = requestIdElement.GetString();
                if (requestId?.Length > 128)
                {
                    return false;
                }
            }

            var type = typeElement.GetString();
            if (string.IsNullOrWhiteSpace(type) || type.Length > 64)
            {
                return false;
            }

            metadata = new IncomingMessageMetadata(type, requestId, sentAtUnixMs);
            return true;
        }
        catch (JsonException)
        {
            return false;
        }
    }
}

internal readonly record struct IncomingMessageMetadata(
    string Type,
    string? RequestId,
    long SentAtUnixMs);
