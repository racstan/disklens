# Roadmap

## Goals

- [/] [Ship gdu on npm](goals/gdu-on-npm.md) ^gdu-on-npm
  - outcome: `npm i disklens` on Windows x64 installs a working, unmodified gdu binary for that platform, and the main package can find and run it.
  - waiting on: hand tests
  - added: 2026-12-10T08:31:53.376Z by AI
  - updated: 2026-12-10T08:52:09.540Z by AI
- [/] [Scan, index and Culprits](goals/scan-index-culprits.md) ^scan-index-culprits
  - outcome: A Scan of any Root produces a Snapshot (gdu JSON + SQLite index) that answers top folders, Culprits (with Stale marking), largest files and Growth in milliseconds, and respects Keep Snapshots and Ignored folders.
  - waits on: gdu-on-npm
  - waiting on: hand tests
  - added: 2026-12-10T08:31:53.644Z by AI
  - updated: 2026-12-10T09:38:33.072Z by AI
- [/] [CLI and MCP server](goals/cli-and-mcp.md) ^cli-and-mcp
  - outcome: `disklens <command>` and `disklens mcp` expose the same seven operations (scan, scan_status, overview, list, culprits, largest, growth) plus config, with tables or --json, and an Agent can find out why a disk is full end to end.
  - waits on: scan-index-culprits
  - waiting on: hand tests
  - added: 2026-12-10T08:31:53.853Z by AI
  - updated: 2026-12-10T10:02:47.046Z by AI
- [/] [Dashboard](goals/dashboard.md) ^dashboard
  - outcome: `disklens ui` opens a TreeSize-style local Dashboard on port 4848 in the family style with a teal accent, with Tree, Culprits, Growth and Settings views, sharing Snapshots with the MCP server.
  - waits on: cli-and-mcp
  - waiting on: hand tests
  - added: 2026-12-10T08:31:54.287Z by AI
  - updated: 2026-12-10T10:43:50.902Z by AI
- [/] [Demo screenshots, GIF and video](goals/demo-screenshots-gif-and-video.md) ^demo-screenshots-gif-and-video
  - outcome: The README shows Dashboard screenshots, a short GIF and a demo video recorded from a made-up demo folder, so no personal paths appear.
  - waiting on: hand tests
  - added: 2026-12-10T12:23:54.909Z by AI
  - updated: 2026-12-10T12:41:54.469Z by AI
- [/] [Full demo video (KDE AI Chat style)](goals/full-demo-video-kde-ai-chat-style.md) ^full-demo-video-kde-ai-chat-style
  - outcome: A 2–3 minute chaptered DiskLens video (silent and music versions, YouTube description with chapters) shows the problem, the CLI, the MCP server with an agent, the Dashboard and how it works, all from the made-up demo drive, approved by the Developer from a preview first.
  - waiting on: hand tests
  - added: 2026-12-10T13:06:46.102Z by AI
  - updated: 2026-12-10T13:29:21.463Z by AI
- [x] [Publish disklens 0.0.1 to npm](goals/publish-disklens-0-0-1-to-npm.md) ^publish-disklens-0-0-1-to-npm
  - outcome: disklens and the six @disklens/gdu-* packages are live on npm, and a clean install works on Windows and Linux.
  - added: 2026-12-10T14:16:00.446Z by AI
