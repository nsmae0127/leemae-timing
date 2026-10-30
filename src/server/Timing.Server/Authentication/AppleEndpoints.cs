using Microsoft.Extensions.Options;
using Timing.Server.Ads;
using Timing.Server.Tickets;
using Timing.Server.GameCenter;

namespace Timing.Server.Authentication;

public static class AppleEndpoints
{
    public static void MapAppleEndpoints(this WebApplication app)
    {
        // Background record synchronization must not consume the login budget
        // of people sharing one Wi-Fi network.
        app.MapGroup("/api/ios").RequireRateLimiting("ios-game-center").MapGameCenterEndpoints();
        var group = app.MapGroup("/api/ios").RequireRateLimiting("ios-auth");
        group.MapPost("/share/opportunity", async (HttpContext context, AppleSessionService sessions, IosShareRewardVerifier shares, CancellationToken ct) =>
        {
            if (!shares.Enabled) return Results.NotFound();
            var session = await sessions.ResolveAsync(Bearer(context), ct);
            if (session is null) return Results.Unauthorized();
            var claim = await shares.CreateOpportunityAsync(session.UserId, ct);
            return claim is null ? Results.Unauthorized() : Results.Ok(claim);
        });
        group.MapPost("/ads/opportunity", async (HttpContext context, AppleSessionService sessions, AdMobRewardVerifier ads, IOptions<IosAdsOptions> options, CancellationToken ct) =>
        {
            if (!options.Value.RewardedEnabled) return Results.NotFound();
            var session = await sessions.ResolveAsync(Bearer(context), ct);
            return session is null ? Results.Unauthorized() : Results.Ok(new { claimId = await ads.CreateOpportunityAsync(session.UserId, ct), userId = session.UserId });
        });
        app.MapGet("/api/ios/ads/ssv", async (HttpContext context, AdMobRewardVerifier ads, CancellationToken ct) =>
            await ads.VerifyCallbackAsync(context.Request.QueryString.Value ?? "", ct) ? Results.Ok() : Results.BadRequest());
        group.MapPost("/challenge", async (AppleSessionService sessions, CancellationToken ct) =>
            Results.Ok(new { challenge = await sessions.ChallengeAsync(ct) }));
        group.MapPost("/session", async (AppleLoginRequest request, AppleSessionService sessions, CancellationToken ct) =>
        {
            try
            {
                var token = await sessions.SignInAsync(request, ct);
                return token is null ? Results.Unauthorized() : Results.Ok(new { sessionToken = token });
            }
            catch (HttpRequestException) { return Results.StatusCode(503); }
        });
        group.MapGet("/session", async (HttpContext context, AppleSessionService sessions, CancellationToken ct) =>
            await sessions.ResolveAsync(Bearer(context), ct) is null ? Results.Unauthorized() : Results.Ok(new { authenticated = true }));
        group.MapDelete("/session", async (HttpContext context, AppleSessionStore store, CancellationToken ct) =>
        {
            var token = Bearer(context);
            if (!AppleSessionService.IsToken(token)) return Results.Unauthorized();
            await store.DeleteAsync("session:" + AppleSessionService.Hash(token!), ct);
            return Results.NoContent();
        });
        group.MapDelete("/account", async (HttpContext context, AppleSessionService sessions, CancellationToken ct) =>
        {
            var token = Bearer(context);
            var session = await sessions.ResolveAsync(token, ct);
            if (session is null) return Results.Unauthorized();
            await sessions.RevokeAsync(token!, session, ct);
            return Results.Accepted(value: new { status = "deletionPending" });
        });
    }
    public static string? Bearer(HttpContext context)
    {
        var header = context.Request.Headers.Authorization.ToString();
        return header.StartsWith("Bearer ", StringComparison.Ordinal) ? header[7..] : null;
    }
}
