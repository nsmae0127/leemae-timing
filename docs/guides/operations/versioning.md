# Version management

`version.json` is the source of truth for the service version. The client
`package.json` and `.NET` `Directory.Build.props` must carry the same value;
`npm run version:check` fails when they drift in a full repository checkout.
The same command also runs in Vercel's client-only upload context, where it
validates the deployable client version without requiring parent directories.

## Baseline

- Service version: `1.1.0`
- Apps in Toss bundle: `20260719-7`
- Release tag target: `5ceaf1a`
- Client artifact source: `77e57d7`
- Production server release: `20260719T072132Z-5ceaf1a90e19-clean`
- Released: 2026-07-19 21:35 KST

## Current release candidate

- Candidate version: `1.1.1`
- Prepared: 2026-07-20
- Released baseline: `1.1.0`
- Channel: Apps in Toss update review

This release aligns the registered unit for the Apps in Toss contacts-share
reward and restores reward claims after returning from the native share screen
or reconnecting to the server. It also removes duplicate guidance from the
ranking `READY` screen and adds one rewarded-ad ticket per Korean date after
the daily ranking tickets are exhausted. After the final ranking ticket is
consumed, the result screen now replaces the unusable retry action with the
same share/ad reward actions shown on the `READY` screen.

The console-issued live rewarded-ad group ID is configured only in the
root-owned production server environment. QA continues to use the official
Apps in Toss rewarded test ID. Version `1.1.0` remains the production baseline;
cut over the reviewed `1.1.1` server candidate before releasing the matching
client update, and do not create tag `v1.1.1` until the Apps in Toss update is
actually released.

The same server candidate also introduces analytics schema v2 and the
privacy-safe daily email report infrastructure. These changes do not alter the
client protocol. Stage-reach and DAU reporting becomes authoritative only after
the first complete Korean calendar day on the v2 server; SMTP remains disabled
until the sender credential is configured and a dry-run is reviewed.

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

For every version change:

1. update `version.json`;
2. update the client and `.NET` versions;
3. add a `CHANGELOG.md` entry;
4. run `npm run version:check`, client tests/build, and server tests;
5. tag the exact released commit as `v<version>` only after the Apps in Toss
   update is actually released.
