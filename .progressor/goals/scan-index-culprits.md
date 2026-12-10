# Scan, index and Culprits

## Tasks

- [ ] Run gdu scans with progress ^t1
  - summary: Run gdu non-interactively with --no-delete/--no-spawn-shell/--no-view-file and ignore dirs, stream its JSON out, report progress, count unreadable folders, one Scan per Root via a lock.
  - code: `src/gdu/scan.ts`
  - estimate: 2h
  - added: 2026-12-10T08:31:53.641Z by AI
- [ ] Stream JSON into SQLite index ^t2
  - summary: Stream-parse gdu JSON into node:sqlite: every folder with totals, files >= 1 MB; keep latest + previous Snapshot per Root in the data folder, or in memory when Keep Snapshots is off.
  - code: `src/snapshot/index.ts`
  - code: `src/snapshot/store.ts`
  - estimate: 3h
  - added: 2026-12-10T08:31:53.641Z by AI
- [ ] Culprit kinds and Stale ^t3
  - summary: Built-in Culprit kinds (Dev, Windows, AI) each with a match rule and a how-to-free note/command; Stale when the surrounding project has no change outside the Culprit for the stale age.
  - code: `src/culprits/kinds.ts`
  - code: `src/culprits/match.ts`
  - estimate: 3h
  - added: 2026-12-10T08:31:53.641Z by AI
- [ ] Queries, Growth, drive list ^t4
  - summary: overview (drive list when no Root), list, culprits, largest, growth between the two Snapshots; every answer carries the Snapshot age.
  - code: `src/queries.ts`
  - estimate: 2h
  - added: 2026-12-10T08:31:53.641Z by AI
- [ ] Settings file ^t5
  - summary: config.json with Keep Snapshots, size type, index minimum file size, stale age and Ignored folders; switching Keep Snapshots off offers to delete saved Snapshots.
  - code: `src/config.ts`
  - estimate: 1h
  - added: 2026-12-10T08:31:53.641Z by AI
- [ ] Check OneDrive placeholders ^t6
  - summary: Find out whether gdu counts online-only OneDrive files at full size; if so, add a 'Cloud placeholders (not on disk)' kind.
  - code: `src/culprits/kinds.ts`
  - estimate: 45m
  - added: 2026-12-10T08:31:53.641Z by AI
