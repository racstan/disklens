# Important context

DiskLens (npm: disklens, repo racstan/disklens, public, PolyForm Noncommercial 1.0.0) explains where disk space went for people and AI Agents, as one npm package with a CLI, an MCP server and a local Dashboard.

- Built on gdu (github.com/dundee/gdu, MIT): its unmodified release binaries ship as per-platform optional-dependency packages (win32/darwin/linux x x64/arm64). We do not reimplement scanning. See docs/adr/0001.
- Read-only everywhere: never deletes; gdu runs with --no-delete --no-spawn-shell --no-view-file. docs/adr/0002.
- Vocabulary in GLOSSARY.md: Root, Scan, Snapshot, Disk usage, Apparent size, Culprit, Culprit kind, Stale, Growth, Keep Snapshots, Dashboard.
- Snapshot = gdu JSON + node:sqlite index (all folders, files >= 1 MB); latest + previous per Root in %LOCALAPPDATA%\disklens; in memory only when Keep Snapshots is off (then no Growth).
- CLI and MCP mirror each other: scan, scan_status, overview (drive list without Root), list, culprits, largest, growth; --json on CLI. Dashboard on port 4848, separate process, shared Snapshots, one Scan per Root at a time.
- Stack copied from Dejafix/Multimouse/aiusagedashboard: TypeScript, Node http, React bundled with esbuild, MCP SDK + zod, vitest. Node >= 22.13.
- On Windows gdu's disk size isn't rounded up to clusters (~0.6% off TreeSize "Allocated"); label the column "Size" there.
- Measured: gdu scan of C:\Programming = 1.3M items, 35 s, 100 MB JSON. C:\ ~4.4M items.
