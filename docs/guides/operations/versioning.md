# Version management

`version.json` is the source of truth for the service version. The client
`package.json` and `.NET` `Directory.Build.props` must carry the same value;
`npm run version:check` fails when they drift in a full repository checkout.
The same command also runs in Vercel's client-only upload context, where it
validates the deployable client version without requiring parent directories.

## Baseline

- Service version: `1.1.1`
- Apps in Toss bundle: `20260720-8`
- Release tag target: `2b09640`
- Client artifact source: `397d226`
- Production server release: `20260719T160004Z-2b0964046e01-clean`
- Released: 2026-07-20 08:41 KST

## Current QA candidate

- Candidate version: `1.1.2-qa.1`
- Released baseline: `1.1.1`
- Channel: Vercel QA
- Source commit: `b53fc17`
- QA server: `20260720T013835Z-b53fc17bcc1a-clean`
- Vercel deployment: `dpl_2p8jDBVG3S5hD8uBxjdmPaVfVsJa`
- QA URL: `https://client-five-sepia-27.vercel.app`
- Verified: 2026-07-20 10:47 KST

This candidate gives the rewarded ad a single primary CTA when ranking tickets
first reach zero, then reveals the contacts-share reward only after the ad
ticket is consumed, or immediately when the native ad cannot be loaded or
shown. A verified contacts-share session can grant one ticket per recipient,
up to two share tickets per authenticated user and Korean day, in one atomic
and idempotent server claim.

The ranking screen now uses the clearer `실시간 랭킹` title, moves the daily
point policy into a help button next to refresh, and compresses tomorrow's
challenge preview without removing its target or gimmick. The header ticket
control and its existing behavior are intentionally unchanged.

The isolated QA server candidate and public WebSocket smoke passed before the
Vercel cutover. Vercel then passed server connection, the final-ticket result
CTA, ranking point-sheet interaction, 320/360 px layout checks, and a
warning/error console-log check. Keep the production server and Apps in Toss
bundle unchanged until user QA approves promotion to `1.1.2`; the stable review
`.ait` must be built only after that approval.

## Released baseline

- Version: `1.1.1`
- Console bundle: `20260720-8`
- SDK: `2.10.6`
- Status: `현재 출시됨`
- Released: 2026-07-20 08:41 KST

This release aligns the registered unit for the Apps in Toss contacts-share
reward and restores reward claims after returning from the native share screen
or reconnecting to the server. It also removes duplicate guidance from the
ranking `READY` screen and adds one rewarded-ad ticket per Korean date after
the daily ranking tickets are exhausted. After the final ranking ticket is
consumed, the result screen now replaces the unusable retry action with the
same share/ad reward actions shown on the `READY` screen.

The console-issued live rewarded-ad group ID is configured only in the
root-owned production server environment. QA continues to use the official
Apps in Toss rewarded test ID. Production was cut over server-first at
08:40 KST, and public readiness then exposed `shareRewardEnabled: true` and
`adRewardEnabled: true`. The reviewed client bundle was released one minute
later.

The production server also introduces analytics schema v2 and the privacy-safe
daily email report infrastructure without changing the client protocol. The
2026-07-20 report day is partial because the server changed at 08:40 KST. The
first authoritative full-day v2 metrics are for 2026-07-21 and are mailed on
2026-07-22. SMTP and the deduplicating systemd timer are enabled.

## Numbering

Use Semantic Versioning:

- `MAJOR`: incompatible protocol, account, or saved-data changes
- `MINOR`: backward-compatible gameplay or feature additions
- `PATCH`: backward-compatible fixes
- `-qa.N`: Vercel QA candidate; increment `N` for each QA rebuild of the same
  intended release

The Vercel-approved gameplay/UI candidate `1.1.0-qa.3` was promoted to the Apps
in Toss update line `1.1.0` on 2026-07-19. The subsequently registered official
`contactsViral` reward changed the production bridge and server contract, so
the final `.ait` is not byte-identical to `qa.3`. The separately reviewed bundle
`20260719-7` was released on 2026-07-19 at 21:35 KST after the matching server
cutover.

Tag `v1.1.0` at `5ceaf1a`. The client artifact was built at `77e57d7`, and the
only changes through `5ceaf1a` are release documentation and the production
deployment helper; client and server application sources are identical across
that range. Later commits contain game analytics work that was not part of the
released client or server and must not be included in the tag.

Tag `v1.1.1` at `2b09640`. The reviewed client artifact was built at
`397d226`; client application sources are unchanged from that commit through
`2b09640`. The later commit is the exact source of the live production server
and includes the privacy-safe analytics and daily report infrastructure shipped
with this service release.

For every version change:

1. update `version.json`;
2. update the client and `.NET` versions;
3. add a `CHANGELOG.md` entry;
4. run `npm run version:check`, client tests/build, and server tests;
5. tag the exact released commit as `v<version>` only after the Apps in Toss
   update is actually released.
