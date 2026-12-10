# Dashboard

`disklens ui`: a local web page over the same `DiskLens` operations as the CLI and MCP server. Words as
in `GLOSSARY.md`; look and feel from `DESIGN.md` (copied from racstan/design-md).

## Server (`src/dashboard/`)

- `command.ts` runs `disklens ui [--port n] [--no-open]`: reuses a DiskLens Dashboard already answering
  `/api/info` on 4848..4858, else listens on 4848 or, without `--port`, the next free port of the ten
  after it (another program, such as aiusagedashboard, may hold 4848). Opens the browser.
- `server.ts` is plain `node:http` on 127.0.0.1. It serves `dist/ui` and a JSON API:
  `GET /api/info | overview | children?path= | culprits?root= | growth?root= | scans | settings`,
  `POST /api/scan | settings | snapshots/delete-saved | snapshots/forget | reveal`. Forget and delete-saved remove only DiskLens's own Snapshots; the sidebar's bin and "Clear all" and Settings' "Delete all" ask for a second click.
- Safety: requests must be addressed to localhost (DNS rebinding); POSTs must be JSON and, when the
  browser sends an Origin, from the page's own origin (no cross-site posts). `reveal` opens only a
  folder in a Snapshot, or a file whose folder is in one, that still exists (Explorer `/select`,
  `open -R`, `xdg-open`). The only removal is DiskLens's own saved Snapshots, after Keep Snapshots is
  switched off, and not while a Scan runs.
- Scans run in the server's own process through `DiskLens.startScans`; the Root lock keeps one Scan per
  Root across the CLI, MCP server and Dashboard. Snapshots are read from the shared data folder.
- `children()` in `src/queries.ts` is the tree's query: every sub-folder and indexed file with file and
  folder counts (`folders = last_id - id`, `files = items - folders - 1`), the Culprit with its Stale
  mark and command, then the smaller files as one row.

## Page (`src/ui/`, React bundled by esbuild into `dist/ui/app.js`)

- `App.tsx`: top bar (Root, Snapshot age, Rescan or scan progress, theme), the collapsible sidebar
  (views, drives, saved Roots, "Scan a folder"; collapsed state in localStorage) and hash routes
  `#/tree | culprits | growth | settings`. Polls `/api/scans` every second while a Scan runs, every
  five otherwise, and reloads when one finishes.
- `TreeView.tsx`: the tree table; children load when a folder opens; keyboard Up/Down/Left/Right/Enter.
- `CulpritsView.tsx`, `GrowthView.tsx`, `SettingsView.tsx`; `tree.ts` and `format.ts` hold the pure
  helpers (tested in `test/ui.test.ts`). `src/ui/tsconfig.json` typechecks the page with DOM types.
- `GrowthView` opens a folder that changed (`growth?root=` takes any folder in the Snapshot) and shows a trail back up.
- Theme: follows the system by default; System / Light / Dark in localStorage `disklens.theme`, applied before paint.

Tests: `test/dashboard.test.ts` (API, reveal rules, host/origin checks), `test/ui.test.ts`.

Drives: network drives sit behind a collapsed "Show network drives" toggle in the sidebar, with a Network badge and the note as tooltip; selecting one with no Snapshot shows the note and needs a second click to Scan. HDDs get an "HDD" badge.
