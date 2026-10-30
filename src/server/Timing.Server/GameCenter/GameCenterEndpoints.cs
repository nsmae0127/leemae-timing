using Timing.Server.Achievements;
using Timing.Server.Authentication;
using Timing.Server.Leaderboard;

namespace Timing.Server.GameCenter;

public static class GameCenterEndpoints
{
    public static void MapGameCenterEndpoints(this RouteGroupBuilder group)
    {
        group.MapGet("/game-center/progress", async (HttpContext context, AppleSessionService sessions, GameCenterProgressService progress, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            try
            {
                var session = await sessions.ResolveAsync(AppleEndpoints.Bearer(context), ct);
                return session is null ? Results.Unauthorized() : Results.Ok(await progress.GetAsync(session.UserId, ct));
            }
            catch (LeaderboardUnavailableException) { return Results.StatusCode(503); }
            catch (AchievementStoreUnavailableException) { return Results.StatusCode(503); }
            catch (HttpRequestException) { return Results.StatusCode(503); }
        });
    }
}
