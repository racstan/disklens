# Roadmap

## Goals

- [/] [Ship gdu on npm](goals/gdu-on-npm.md) ^gdu-on-npm
  - outcome: `npm i disklens` on Windows x64 installs a working, unmodified gdu binary for that platform, and the main package can find and run it.
  - claimed by: s-5b94fc (pid 14396) on homepc since 2026-12-10T08:33:09.776Z
  - added: 2026-12-10T08:31:53.376Z by AI
  - updated: 2026-12-10T08:33:09.776Z by AI
- [ ] [Scan, index and Culprits](goals/scan-index-culprits.md) ^scan-index-culprits
  - outcome: A Scan of any Root produces a Snapshot (gdu JSON + SQLite index) that answers top folders, Culprits (with Stale marking), largest files and Growth in milliseconds, and respects Keep Snapshots and Ignored folders.
  - waits on: gdu-on-npm
  - added: 2026-12-10T08:31:53.644Z by AI
  - updated: 2026-12-10T08:31:53.652Z by AI
- [ ] [CLI and MCP server](goals/cli-and-mcp.md) ^cli-and-mcp
  - outcome: `disklens <command>` and `disklens mcp` expose the same seven operations (scan, scan_status, overview, list, culprits, largest, growth) plus config, with tables or --json, and an Agent can find out why a disk is full end to end.
  - waits on: scan-index-culprits
  - added: 2026-12-10T08:31:53.853Z by AI
  - updated: 2026-12-10T08:31:53.862Z by AI
- [ ] [Dashboard](goals/dashboard.md) ^dashboard
  - outcome: `disklens ui` opens a TreeSize-style local Dashboard on port 4848 in the family style with a teal accent, with Tree, Culprits, Growth and Settings views, sharing Snapshots with the MCP server.
  - waits on: cli-and-mcp
  - added: 2026-12-10T08:31:54.287Z by AI
  - updated: 2026-12-10T08:31:54.557Z by AI
