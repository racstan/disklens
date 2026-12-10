# Dashboard

## Tasks

- [ ] DESIGN.md for DiskLens ^t1
  - summary: Family style (heavy borders, offset shadows, cream/ink) with a teal accent, dark by default, dense tree table; stored in design-md and copied to the repo.
  - code: `DESIGN.md`
  - code: `C:/Programming/design-md/designs/product/disklens/DESIGN.md`
  - estimate: 1h 30m
  - added: 2026-12-10T08:31:54.162Z by AI
- [ ] Local server and API ^t2
  - summary: Node http server on 4848 serving the built page and a JSON API over the same queries; open in browser, reveal folder in Explorer.
  - code: `src/dashboard/server.ts`
  - estimate: 2h
  - added: 2026-12-10T08:31:54.162Z by AI
- [ ] Tree view ^t3
  - summary: Lazy-loaded expandable table: Name, Size, Files, Folders, % of parent bar, Last modified, Culprit badge; Copy path / Copy command / Open in Explorer.
  - code: `src/ui/TreeView.tsx`
  - estimate: 4h
  - added: 2026-12-10T08:31:54.162Z by AI
- [ ] Culprits, Growth, Settings ^t4
  - summary: Culprits grouped by kind with Stale first, Growth since last Snapshot, Settings page; collapsible remembered sidebar with drives and Roots; scan progress.
  - code: `src/ui/CulpritsView.tsx`
  - code: `src/ui/GrowthView.tsx`
  - code: `src/ui/SettingsView.tsx`
  - estimate: 4h
  - added: 2026-12-10T08:31:54.162Z by AI
