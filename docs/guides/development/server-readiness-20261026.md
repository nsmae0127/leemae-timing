# Server performance readiness — 2026-10-26

Follow-up: the same image subsequently passed the iOS-specific 512 MiB checks and was deployed only to iOS. See the [iOS deployment report](../operations/ios-server-performance-20261026.md), including the existing shared-proxy capacity limit. Statements below about no deployment and untested iOS settings describe this earlier rehearsal.

The prepared server completed the isolated capacity rehearsal without protocol failures, unexpected disconnects, missing reconciled round records, container restarts or out-of-memory events. Within the tested workload, no performance blocker was observed. This is performance evidence for the current working-tree build, not a guarantee of production capacity or a complete release approval. Nothing was deployed and no production endpoint, credential or dataset was used.

## Environment and workload

- Separate Colima ARM64 Linux VM on the local Mac: one virtual CPU and 4 GiB RAM. This matches the architecture/core count described in the repository's OCI guide, but does not reproduce the actual OCI processor or its other services.
- Unmodified application built in Release using `src/server/deploy/oci/Dockerfile`; .NET/ASP.NET Core 10.0.14. All 157 snapshotted build-input files still matched the working tree after testing.
- App: 768 MiB memory/swap ceiling, 256 PID limit, non-root user, read-only root filesystem, 64 MiB temporary filesystem and CPU shares 1024. No hard CPU quota was added.
- Redis 8.0.5: 1,280 MiB container limit, 512 MiB dataset limit, `noeviction`, AOF with `appendfsync everysec`, and periodic RDB snapshots. PostgreSQL 18.3: 640 MiB container limit, 128 MiB shared buffers and 30 maximum connections. Point ledger and content both used PostgreSQL; game state used Redis.
- Game analytics enabled and the usual five latency probes retained. Development authentication required a Development environment. The only admission override was the test server's per-IP cap of 2,000, allowing the single local generator to exercise many users. Synthetic users received 100 daily tickets; the production ticket/admission settings were not edited.
- Each mixed scenario split users equally between daily ranking and stage 101. Clients immediately started the next round and fetched a 100-entry daily ranking page after every third result. The generator ran outside the Linux VM. All endpoints were host-loopback only; the test databases belonged solely to this run.

## Results

Result latency measures client `stopRound` send to `roundResult` receive, including the local VM network path. It is not pure server execution time or a measurement of score precision. Percentiles are per scenario; they should not be averaged together.

| Scenario | Completed rounds | Result p50 / p95 / p99 (ms) | Maximum (ms) | Errors / unexpected closes |
| --- | ---: | ---: | ---: | ---: |
| Initial 20 clients, two rounds | 40 | 6.70 / 11.84 / 52.47 | 52.47 | 0 / 0 |
| 500 clients, 10-second ramp + 10-minute sustained play | 43,614 | 6.19 / 20.06 / 27.65 | 53.97 | 0 / 0 |
| 1,000 clients, 10-second ramp + two-minute sustained play | 18,434 | 2.29 / 3.65 / 5.02 | 32.38 | 0 / 0 |
| 1,000 clients in one second, two rounds, first wave | 2,000 | 10.90 / 30.69 / 35.09 | 35.45 | 0 / 0 |
| Same users reconnect, second wave | 2,000 | 9.39 / 27.37 / 63.58 | 98.17 | 0 / 0 |
| Same users reconnect, third wave | 2,000 | 12.33 / 33.78 / 36.85 | 38.72 | 0 / 0 |
| 500 clients for two minutes alongside a CPU busy loop | 9,062 | 1.63 / 3.55 / 4.89 | 14.78 | 0 / 0 |
| After 30 seconds idle: 100 clients, two rounds | 200 | 6.03 / 8.27 / 12.74 | 15.48 | 0 / 0 |

Total: **77,350 completed rounds over 5,120 sessions**, with zero reported errors and zero unexpected disconnects. Every session bootstrapped and all client sockets closed at scenario completion. The busy-loop container shared the VM's one CPU with the app using CPU shares 512; its own CPU usage was not separately sampled, so it is a synthetic contention case rather than a calibrated model of the production neighbors.

During the 500-client soak, minute-level result p99 rose from 9.65 ms in the first minute to roughly 30–34 ms late in the run. The last partial minute, when clients were finishing and disconnecting, reached 43.34 ms p99. This trend should not be hidden by the overall percentile. The same server subsequently handled the 1,000-client scenario at 5.02 ms p99 without a restart; therefore these measurements do not show an unavoidable latency increase with server uptime. They do not isolate the cause of the earlier rise. Request timing/concentration, VM scheduling and runtime effects remain possible factors. The faster later scenarios do not mean that adding clients or CPU contention improves performance.

## Resources and persistence

- Kernel-reported app cgroup memory peak: **277.62 MiB of 768 MiB**. The 500-client soak's five-second samples peaked at 118.53 MiB; the sampled reconnect peak was 265.43 MiB. Recovery samples were about 133 MiB. These are container memory measurements, not managed-heap size or proof that multi-hour leaks are impossible.
- All three containers reported zero memory-limit/oom/oom-kill events and zero restarts. App CPU's largest five-second sampled average was 27.07% of one core; this does not exclude shorter CPU spikes.
- **202/202 readiness probes succeeded** during the run. App logs contained only four startup warnings for the test environment's temporary data-protection keys and HTTP port configuration; no game/dependency failure warnings were recorded.
- Redis completed an automatic AOF rewrite; final AOF/RDB status was `ok`, and delayed fsync count was zero.
- The 500-client soak was reconciled directly against Redis: all 43,614 achievement round increments, all 500 player profiles, all 250 daily leaderboard members and all 250 stage best-score profiles were present. Subsequent scenarios additionally checked result persistence flags and strictly increasing per-user achievement round counts in each response.
- Existing Release automated tests passed: **306 server + 9 contract tests**. Linux ARM64 image build/publish, load-client syntax checking and whitespace checking also passed.

## Scope of the conclusion

The tests support the candidate's handling of these 500–1,000-client workloads under the stated resource limits. They do not establish the production maximum, multi-hour reliability, the performance of external Toss/Apple authentication, mobile networks, TLS/reverse proxy overhead, or shared-host contention on the actual OCI machine. The iOS-specific 512 MiB deployment profile was not exercised. There was no before/after comparison in this Linux environment, so this run does not prove an improvement relative to the currently deployed binary. Response time and millisecond adjudication accuracy are separate properties.

The earlier local comparison used different hardware/runtime conditions, storage settings, sample sizes and game workloads. Its 2–9 ms warm p99 values cannot be used directly to calculate a regression against this rehearsal.

## Reproduction and retained artifacts

- [Load client](../../../tests/load/websocket-readiness.mjs) and [load-testing instructions](load-testing.md).
- [Structured results and environment](server-readiness-results-20261026.json), including minute-by-minute percentiles, sampled resource summaries and the storage reconciliation.
- Full source manifest, orchestration script, resource samples, client outputs and container logs: `/private/tmp/timing-readiness-20261026-n0p43i4d/`.
- Tested image ID: `sha256:3b36e058e3fd117aa00f932e2803c1e259638c4da454abe0d4c8d3d4bba33227`.
- Exported image: `/private/tmp/timing-readiness-20261026-n0p43i4d/timing-readiness-linux-arm64.tar`, SHA-256 `a7eb3ca9c69c4f5346f3aa560f8751ca7bfb91c0c21265b3b6dd0af4c74f267a`.

Test containers, their temporary data volumes and network were removed. The dedicated test VM was removed after exporting the image. Existing deployment configuration and other local VM profiles were left unchanged.
