# Version management

`version.json` is the source of truth for the service version. The client
`package.json` and `.NET` `Directory.Build.props` must carry the same value;
`npm run version:check` fails when they drift in a full repository checkout.
The same command also runs in Vercel's client-only upload context, where it
validates the deployable client version without requiring parent directories.

## Baseline

- Service version: `1.0.0`
- Apps in Toss bundle: `20260716-6`
- Source commit: `29755c0`
- Released: 2026-07-16 19:23 KST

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
the final `.ait` is not byte-identical to `qa.3` and requires a separate console
QR test. Tag `v1.1.0` only after that update is actually released.

For every version change:

1. update `version.json`;
2. update the client and `.NET` versions;
3. add a `CHANGELOG.md` entry;
4. run `npm run version:check`, client tests/build, and server tests;
5. tag the exact released commit as `v<version>` only after the Apps in Toss
   update is actually released.
