# All-time ranking pagination — 1.2.4

Status: server active; client uploaded as `20260917-24` for manual testing,
not released. Superseded by [1.2.5](alltime-ranking-1.2.5.md). The 1.2.4 list-only
scroll listener failed when the document itself scrolled; it must not be released.
The currently released client is 1.2.3. The following records the original design
and checks; server/Redis checks did not validate the actual scroll trigger.

## Behavior

The original client always requested 100 entries, and the server's request limit
was capped at 100. Redis retained every ranker; no records were removed.
Production had 132 all-time point holders when checked on 2026-09-17.

The all-time tab now requests another 100-row page when the existing scroll list
is within 320 px of its bottom. Previously loaded rows remain visible. Requests
are serialized, stale tab/refresh responses are ignored, and disconnects reset
pending state. Bootstrap and leaderboard responses include optional pagination
metadata, preserving compatibility with the 1.2.3 client. A duplicate player
between pages prompts a refresh if standings changed during pagination.

Redis pages preserve descending points, earlier first award, and ordinal user
ID tie order. The page size remains bounded at 100; the total visible ranking
has no top-100 cutoff. Daily/weekly/monthly display behavior and daily top-100
point settlement are unchanged. Players with no settled ranking points are not
all-time rankers.

No layout, color, or graphics changed. The existing ranking list receives only
scroll behavior, tab scroll reset, and accessibility busy state. Open Design MCP
active context was checked against Timing Ranking Points UX 20260716; its shared
artifact was unavailable to the local daemon.

## Artifact

- Version: 1.2.4; Apps in Toss SDK: 3.4.0
- File: `Local/AppsInToss/Releases/leemae-timing-v1.2.4-alltime-ranking.ait`
- SHA-256: `a422b96ad8a2763b0f1cf1713640c0e02c8f4a2bffd6e8915b3755df40cf3524`
- Size: 621305 bytes; 17 entries
- Embedded deployment ID: `01a0acf9-f23c-7564-9a98-9484f5bb6ed3`
- Production endpoint: `wss://prod.3.39.21.210.sslip.io/ws`
- The immutable 1.2.3 endpoint-recovery artifact is preserved.

Release note:

> 통산 랭킹에서 100위 이후의 모든 랭커를 확인할 수 있도록 개선했어요.

## Server rollout and verification

- Active release: `20260917T012725Z-c95c1162895e-clean`
- Server source commit: `c95c1162895e` on `codex/alltime-ranking-server-20260917`
- Separate worktree: `Local/Worktrees/alltime-ranking`
- Server artifact SHA-256: `6b79c6c0b70c4f5303f2d67f425004c6de9f08bc7a5c423db7f67b3cf46931f6`
- Backup ID: `20260917T012821Z` (PostgreSQL/Redis and verified off-host copy)
- Previous server: `20260731T074141Z-16dd4e34ed42-clean`
- Prepared with the existing isolated-candidate deployment workflow and cut over
  using its maintenance gate and automatic rollback protection.
- Production ready: HTTP 200, `redis+postgres+mtls`, matching new release ID.
- Deployment checks: public/private Toss WebSocket origins 101, untrusted origin 403.
- Service active/running, restart count 0, no failed systemd units.
- Read-only production Redis verification: first page 100 rows, second page 32,
  ranks 101–132, all rows correctly ordered and unique, all-time TTL remains -1.
- Client: 37 files / 306 tests, TypeScript and production artifact validation pass.
- Server/contracts: 278 tests pass, including real ephemeral Redis pagination
  through 237 players, ties across page boundaries, absolute ranks, empty end
  pages, invalid offsets, bootstrap metadata and public-ID protection.
- Physical-device scroll verification remains part of manual release testing.

The server is deployed first. Old clients ignore the new fields; the new client
requires this server for subsequent pages. If rolling the server back, roll the
client back to the preserved 1.2.3 endpoint-recovery artifact as well.
