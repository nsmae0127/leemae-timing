# Server performance preparation — 2026-10-25

This change is prepared locally. It does not deploy, restart a remote service, change production configuration, or connect tests to production data. The comparison baseline is the working tree captured before this task, including pre-existing local changes; it is not a claim about the binary currently deployed.

## Changes and compatibility

| Area | Prepared change | Compatibility |
| --- | --- | --- |
| Daily result recording | Return previous rank and resulting rank from the existing atomic score-submission Lua script. Remove the preceding standing lookup. | Existing score/member/user keys, TTLs, tie order and WebSocket fields remain the same. Existing players need one submission round trip instead of three dependent waits. |
| Ranking titles | One MGET for each nonempty page, including duplicate/missing users. | Same title keys and output. Assumes the current standalone Redis deployment; a future cluster would need slot-aware reads. |
| Empty stage profiles | Persist a per-user legacy migration marker; read stars/best scores together. Migration merges maximum stars atomically and returns current data. | Existing hashes and legacy keys remain intact. The marker is a separate key and is covered by existing Apple account erasure. |
| Packet receipt | Dedicated bounded receiver; serial handlers and response ordering. | Same protocol and authoritative server timestamp. Default inbound capacity 32; full queue closes with 1013 after accepted packets are processed. |
| Stage ranking startup | Persist a catalog-dependent completed generation; serialize builders with an owner lease and project at most 64 profiles per batch. | Same ranking sorted set. Failed/cancelled rebuilds do not publish a completed generation. Lease ownership is checked on renewal, completion and release. |

The new metadata keys are additive:

```text
<stage-prefix>:{<user-id>}:legacy-migrated:v1
<stage-prefix>:leaderboard:initialized
<stage-prefix>:leaderboard:initialization-lease
```

The per-user migration marker expires after 30 days, bounding metadata retained for visitors who never play a stage. An empty profile is checked once again after expiry. The completed generation does not expire; the initialization lease expires after 30 seconds and is renewed during a build. The generation includes the ordered stage-catalog hash. Subsequent restarts reuse the completed generation. Source profiles are projected from their current hashes atomically, so backfill cannot resurrect a profile deleted before projection.

Legacy migration markers assume legacy string keys are no longer being written by active server versions, as in the captured baseline. Rolling back to a server predating the hash-based progress store, importing old records after migration, or modifying progress without updating the ranking index requires deliberate metadata invalidation/rebuild before serving the affected data. Removing a completed-generation marker takes effect on a fresh server instance; existing instances cache successful initialization. No such production operation is performed by this preparation.

## Verification

Tests use in-process HTTP/WebSocket hosts and independently spawned Redis processes bound to random loopback ports, with persistence disabled. They cover atomic previous/new rank, tie/best-score retention, concurrent submissions, MGET command count, empty-user migration reuse across repository restarts, legacy data preservation, account erasure, concurrent backfill builders, completed-generation reuse, failure/retry, bounded queue disposal/overflow and protocol ordering.

A deterministic WebSocket regression holds a ranking request, receives stop at the target time, advances the test clock by another five seconds, and then releases ranking. The result retains the original stop timestamp and responses remain ordered.

Final validation: Release build/publish succeeded with no compiler warnings, and all 315 tests passed (306 server tests and 9 protocol-contract tests). `node --check tests/load/websocket-load.mjs` and `git diff --check` also passed. The baseline had 305 passing tests before this change.

The load client reports round-result percentiles as well as bootstrap percentiles. `timing.websocket.inbound_queue_wait` and `timing.websocket.request_duration` expose server-side queue and handler/send delay. No production metrics exporter or collection configuration is changed.

## Local comparison

The comparison runs the before/after Release builds against separate temporary Redis processes. Each build runs 200 clients, two rounds per client, a two-second ramp and a 26-second hold. The second run reuses the same 200 users and asks for a 100-entry daily leaderboard. Authentication is development-only, latency probes are disabled equally, and per-IP admission/ticket limits are adjusted only in the temporary processes.

Two comparisons were performed with reversed build order. The final comparison used the final Release build, candidate first and baseline second. Every run completed 200 bootstraps and 400 rounds with zero errors, for 1,600 rounds across that comparison. Temporary app/Redis processes were stopped afterward. [Raw final measurements](server-performance-results-20261025.json) contain all latency summaries and Redis command counts.

| Returning-user run | Before | Prepared build |
| --- | ---: | ---: |
| Bootstrap p50 / p95 / p99 (ms) | 1.04 / 1.75 / 2.89 | 0.84 / 1.57 / 5.30 |
| Stop-to-result p50 / p95 / p99 (ms) | 1.42 / 2.32 / 3.47 | 1.24 / 2.21 / 5.77 |
| Redis GET calls | 21,600 | 1,600 |
| Completed rounds / errors | 400 / 0 | 400 / 0 |

The 20,000 fewer GET calls come from batching title reads on 200 populated 100-entry pages. This is a 92.6% reduction in GET calls for this workload, not a 92.6% reduction in all Redis work or application latency. The migration test separately proves that repeated/concurrent empty-profile reads perform just one legacy MGET while the marker is retained. Existing-user score submission removes two dependent Redis waits; Lua still performs the necessary ranking operations internally.

Median latency improved in the final comparison, but p99 increased. The earlier comparison also had higher candidate p99 (stop-to-result 6.78 → 8.69 ms). These local results therefore do not demonstrate a p99 improvement. The receiver adds an asynchronous handoff to protect receipt timestamps. No production traffic or settings were changed to investigate this.

A subsequent temporary-copy diagnostic on October 26 switched only the receiver queue on/off, with per-request timing and 800 warm result samples per condition. Queue-on trial p99 was 2.49 / 2.59 ms versus 2.83 / 3.23 ms with the queue off. Queue waiting p99 was 0.055 / 0.080 ms. This did not reproduce the historical result-latency increase or establish its exact cause; it does not prove that queueing has no cost under other workloads. The diagnostic source was not added to the application. Raw diagnostic records are retained in `/private/tmp/timing-response-diagnostic-nrj7fzui/results.json`.

The measured benefits are reduced Redis command/round-trip work, reuse of completed initialization, and preservation of stop timestamps during a slow earlier handler. Local loopback results do not establish production capacity or network timing guarantees.

The subsequent [October 26 ARM64 Linux readiness rehearsal](server-readiness-20261026.md) adds production-style memory limits, persistent Redis, PostgreSQL, sustained mixed gameplay, reconnect waves and synthetic CPU contention. It is separate candidate-capacity evidence rather than a continuation of this before/after latency comparison.
