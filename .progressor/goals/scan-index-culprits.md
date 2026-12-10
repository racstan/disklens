# Scan, index and Culprits

## Tasks

- [x] Run gdu scans with progress ^t1
  - summary: Runs gdu read-only and non-interactive (ignoring ~/.gdu.yaml) with Ignored folders and JSON on stdout; progress is elapsed time then items indexed; unreadable folders counted from gdu's log; one Scan per Root through a pid lock file.
  - code: `src/gdu/scan.ts`
  - code: `src/scan.ts`
  - code: `src/roots.ts`
  - code: `test/scan.test.ts`
  - commits: f6ec47c
  - branch: main
  - tests: 91 passed
  - estimate: 2h
  - time spent: 16m
  - started: 2026-12-10T09:09:04.122Z
  - finished: 2026-12-10T09:25:00.405Z
  - added: 2026-12-10T08:31:53.641Z by AI
  - updated: 2026-12-10T09:25:00.581Z by AI
- [x] Stream JSON into SQLite index ^t2
  - summary: Stream-parse gdu JSON into node:sqlite: every folder with totals, files >= 1 MB; keep latest + previous Snapshot per Root in the data folder, or in memory when Keep Snapshots is off.
  - code: `src/snapshot/index.ts`
  - code: `src/snapshot/store.ts`
  - code: `src/snapshot/parse.ts`
  - code: `src/snapshot/build.ts`
  - code: `test/parse.test.ts`
  - branch: main
  - tests: 91 passed
  - estimate: 3h
  - finished: 2026-12-10T09:25:00.406Z
  - added: 2026-12-10T08:31:53.641Z by AI
  - updated: 2026-12-10T09:25:00.696Z by AI
- [x] Culprit kinds and Stale ^t3
  - summary: Built-in Culprit kinds (Dev, Windows, AI) each with a match rule and a how-to-free note/command; Stale when the surrounding project has no change outside the Culprit for the stale age.
  - code: `src/culprits/kinds.ts`
  - code: `src/culprits/match.ts`
  - code: `src/snapshot/build.ts`
  - code: `test/culprits.test.ts`
  - branch: main
  - tests: 91 passed
  - estimate: 3h
  - finished: 2026-12-10T09:25:00.407Z
  - added: 2026-12-10T08:31:53.641Z by AI
  - updated: 2026-12-10T09:25:00.805Z by AI
- [x] Queries, Growth, drive list ^t4
  - summary: overview (drive list when no Root), list, culprits, largest, growth between the two Snapshots; every answer carries the Snapshot age.
  - code: `src/queries.ts`
  - code: `test/queries.test.ts`
  - branch: main
  - tests: 91 passed
  - estimate: 2h
  - finished: 2026-12-10T09:25:00.407Z
  - added: 2026-12-10T08:31:53.641Z by AI
  - updated: 2026-12-10T09:25:00.920Z by AI
- [x] Settings file ^t5
  - summary: config.json with Keep Snapshots, size type, index minimum file size, stale age and Ignored folders; SnapshotStore.savedSize/deleteSaved let a later UI offer to delete saved Snapshots when Keep Snapshots goes off.
  - code: `src/config.ts`
  - code: `test/config.test.ts`
  - branch: main
  - tests: 91 passed
  - estimate: 1h
  - finished: 2026-12-10T09:25:00.408Z
  - added: 2026-12-10T08:31:53.641Z by AI
  - updated: 2026-12-10T09:25:01.036Z by AI
- [x] Check OneDrive placeholders ^t6
  - summary: Find out whether gdu counts online-only OneDrive files at full size; if so, add a 'Cloud placeholders (not on disk)' kind.
  - code: `src/culprits/kinds.ts`
  - code: `src/snapshot/build.ts`
  - branch: main
  - tests: 91 passed
  - estimate: 45m
  - finished: 2026-12-10T09:25:00.408Z
  - added: 2026-12-10T08:31:53.641Z by AI
  - updated: 2026-12-10T09:25:01.156Z by AI

## Decisions

- Snapshot files are named by time and never renamed or changed once committed (newest two kept, older pruned), so the Dashboard and MCP server can keep theirs open on Windows. ^c1
  - added: 2026-12-10T09:25:01.160Z by AI
- A Culprit's project is the nearest folder above with a .git, else the folder holding it; Stale compares the newest file outside the Culprit in that project with the stale age at the Snapshot's time. The outermost Culprit wins. ^c2
  - added: 2026-12-10T09:25:01.165Z by AI
- gdu on Windows counts OneDrive online-only files at full Disk usage (it zeroes only their apparent size), so the index subtracts them from every folder's Disk usage and shows them as the 'Cloud placeholders (not on disk)' kind. Not tried against a real placeholder: OneDrive isn't syncing on this PC. ^c3
  - added: 2026-12-10T09:25:01.169Z by AI

## Hand tests

- [ ] With OneDrive syncing and some files set to 'Free up space' (online-only), scan your OneDrive folder later through DiskLens and check the folder's size counts only files kept on this PC, with the rest shown as 'Cloud placeholders (not on disk)'. ^h1
  - added: 2026-12-10T09:38:33.007Z by AI
