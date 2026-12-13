# Dashboard

## Tasks

- [x] DESIGN.md for DiskLens ^t1
  - summary: Family style (heavy borders, offset shadows, cream/ink) with a teal accent, dark by default, dense tree table; stored in design-md and copied to the repo.
  - code: `DESIGN.md`
  - code: `C:/Programming/design-md/designs/product/disklens/DESIGN.md`
  - commits: f3206cb
  - branch: main
  - estimate: 1h 30m
  - time spent: 1m
  - started: 2026-12-10T10:25:05.014Z
  - finished: 2026-12-10T10:25:56.288Z
  - added: 2026-12-10T08:31:54.162Z by AI
  - updated: 2026-12-10T10:25:56.396Z by AI
- [x] Local server and API ^t2
  - summary: Node http server on 127.0.0.1:4848 serving dist/ui and a JSON API (info, overview, children, culprits, growth, scans, settings, scan, reveal, delete saved Snapshots) over the DiskLens operations; localhost-only Host check, JSON-only same-origin POSTs; reveal only for paths inside a Snapshot.
  - code: `src/dashboard/server.ts`
  - code: `src/dashboard/command.ts`
  - code: `src/queries.ts`
  - code: `src/commands/index.ts`
  - code: `test/dashboard.test.ts`
  - branch: main
  - tests: 5 dashboard tests pass
  - uncommitted: yes
  - estimate: 2h
  - time spent: 4m
  - started: 2026-12-10T10:25:56.289Z
  - finished: 2026-12-10T10:29:46.355Z
  - added: 2026-12-10T08:31:54.162Z by AI
  - updated: 2026-12-10T10:29:46.502Z by AI
- [x] Tree view ^t3
  - summary: Lazy-loaded expandable table: Name, Size, Files, Folders, % of parent bar, Last modified, Culprit badge; Copy path / Copy command / Open in Explorer.
  - code: `src/ui/TreeView.tsx`
  - code: `src/ui/tree.ts`
  - code: `src/ui/format.ts`
  - code: `src/ui/parts.tsx`
  - code: `src/ui/Icon.tsx`
  - code: `src/ui/styles.css`
  - code: `scripts/build-ui.mjs`
  - commits: 0aa7e45
  - branch: dashboard
  - tests: 114 passed
  - estimate: 4h
  - time spent: 11m
  - started: 2026-12-10T10:29:46.355Z
  - finished: 2026-12-10T10:41:14.879Z
  - added: 2026-12-10T08:31:54.162Z by AI
  - updated: 2026-12-10T10:41:15.036Z by AI
- [x] Culprits, Growth, Settings ^t4
  - summary: Culprits grouped by kind with Stale first, Growth since last Snapshot, Settings page; collapsible remembered sidebar with drives and Roots; scan progress.
  - code: `src/ui/CulpritsView.tsx`
  - code: `src/ui/GrowthView.tsx`
  - code: `src/ui/SettingsView.tsx`
  - code: `src/ui/App.tsx`
  - code: `docs/architecture/dashboard.md`
  - code: `README.md`
  - branch: dashboard
  - tests: 114 passed
  - estimate: 4h
  - started: 2026-12-10T10:41:14.880Z
  - finished: 2026-12-10T10:41:14.880Z
  - added: 2026-12-10T08:31:54.162Z by AI
  - updated: 2026-12-10T10:41:15.198Z by AI

## Decisions

- disklens ui falls back to the next free port up to 4858 when another program (aiusagedashboard on this PC) holds 4848; --port fails instead of moving. ^c1
  - added: 2026-12-10T10:41:15.201Z by AI

## Hand tests

- [ ] Run `disklens ui` and check the Tree against TreeSize Free for one folder (Size, Files, Folders). ^h1
  - task: ^t4
  - added: 2026-12-10T10:41:15.204Z by AI
- [ ] In Settings, switch Keep Snapshots off and choose Delete saved Snapshots; check the Snapshots are gone and Growth says there is no earlier Snapshot, then switch it back on and Rescan. ^h2
  - task: ^t4
  - added: 2026-12-10T10:41:15.207Z by AI
