using System.Security.Cryptography;
using System.Text;

namespace Timing.Server.Leaderboard;

public sealed record PlayerDisplayIdentity(string PublicId, string DisplayName);

public static class PlayerDisplayName
{
    private static readonly string[] Adjectives =
    [
        "고요한", "날쌘", "든든한", "반짝이는", "용감한", "정확한", "차분한", "쾌활한",
        "푸른", "행복한", "신중한", "재빠른", "빛나는", "따뜻한", "멋진", "유쾌한",
    ];

    private static readonly string[] Nouns =
    [
        "초침", "토끼", "수달", "여우", "펭귄", "별빛", "고래", "참새",
        "구름", "라쿤", "달빛", "햄스터", "나침반", "돌고래", "부엉이", "다람쥐",
    ];

    public static PlayerDisplayIdentity Create(string userId)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(userId));
        var adjective = Adjectives[hash[0] % Adjectives.Length];
        var noun = Nouns[hash[1] % Nouns.Length];
        var suffix = ((hash[2] << 8) | hash[3]) % 10_000;
        var publicId = $"player-{Convert.ToHexString(hash.AsSpan(0, 6)).ToLowerInvariant()}";
        return new PlayerDisplayIdentity(publicId, $"{adjective} {noun} {suffix:D4}");
    }
}
