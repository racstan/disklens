# CLI and MCP server

## Tasks

- [x] CLI commands ^t1
  - summary: disklens overview, scan (--all-drives), scan-status, list (--depth), culprits, largest, growth, config get|set, ui stub and mcp, all over one DiskLens operations layer; tables by default, the MCP result with --json, scan progress on stderr.
  - code: `src/cli.ts`
  - code: `src/commands/*.ts`
  - code: `src/commands/index.ts`
  - code: `src/commands/render.ts`
  - code: `src/commands/format.ts`
  - code: `src/operations.ts`
  - code: `test/cli.test.ts`
  - branch: main
  - tests: 105 passed
  - uncommitted: yes
  - estimate: 3h
  - time spent: 5m
  - started: 2026-12-10T09:43:58.510Z
  - finished: 2026-12-10T09:48:50.679Z
  - added: 2026-12-10T08:31:53.850Z by AI
  - updated: 2026-12-10T09:48:50.937Z by AI
- [x] MCP server ^t2
  - summary: disklens mcp: stdio MCP server with overview, scan (returns at once), scan_status, list, culprits, largest, growth; answers are the operation's JSON with the Snapshot age; server instructions and the overview description send Agents to overview with no root first.
  - code: `src/mcp/server.ts`
  - code: `test/mcp.test.ts`
  - branch: main
  - tests: 105 passed; SDK stdio client against dist got real overview and culprits for C:\Programming
  - uncommitted: yes
  - estimate: 2h 30m
  - started: 2026-12-10T09:48:50.680Z
  - finished: 2026-12-10T09:48:50.681Z
  - added: 2026-12-10T08:31:53.850Z by AI
  - updated: 2026-12-10T09:48:51.103Z by AI
- [/] README and agent docs ^t3
  - summary: Install, CLI and MCP setup for Claude Code and others, read-only promise, source-available licence note, gdu credit.
  - code: `README.md`
  - code: `docs/architecture/*.md`
  - estimate: 1h 30m
  - timing since: 2026-12-10T09:48:50.683Z
  - started: 2026-12-10T09:48:50.683Z
  - added: 2026-12-10T08:31:53.850Z by AI
  - updated: 2026-12-10T09:48:50.683Z by AI

## Decisions

- culprits and largest without --under answer per scanned Root ({ roots: [...] }), leaving out Roots inside another scanned Root. ^c1
  - added: 2026-12-10T09:48:51.106Z by AI
- The CLI has scan-status too, so CLI and MCP mirror all seven operations one for one. ^c2
  - added: 2026-12-10T09:48:51.109Z by AI
