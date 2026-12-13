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
- [x] README and agent docs ^t3
  - summary: README: install, CLI usage, settings, MCP setup for Claude Code and other clients, read-only promise, gdu credit, source-available licence note; docs/architecture/cli-and-mcp.md. The repo has no CLAUDE.md/AGENTS.md, so no pointer lines were added.
  - code: `README.md`
  - code: `docs/architecture/*.md`
  - code: `docs/architecture/cli-and-mcp.md`
  - commits: cde5ac7
  - branch: main
  - tests: 105 passed; CI green on main (cde5ac7)
  - estimate: 1h 30m
  - time spent: 14m
  - started: 2026-12-10T09:48:50.683Z
  - finished: 2026-12-10T10:02:46.718Z
  - added: 2026-12-10T08:31:53.850Z by AI
  - updated: 2026-12-10T10:02:46.931Z by AI

## Decisions

- culprits and largest without --under answer per scanned Root ({ roots: [...] }), leaving out Roots inside another scanned Root. ^c1
  - added: 2026-12-10T09:48:51.106Z by AI
- The CLI has scan-status too, so CLI and MCP mirror all seven operations one for one. ^c2
  - added: 2026-12-10T09:48:51.109Z by AI

## Hand tests

- [ ] Add DiskLens to Claude Code (claude mcp add disklens -- npx -y disklens mcp, once it is on npm) and ask "Why is my C: drive full?"; it should start with overview, scan if needed, and point at the biggest Culprits without deleting anything. ^h1
  - task: ^t2
  - added: 2026-12-10T09:50:09.150Z by AI
