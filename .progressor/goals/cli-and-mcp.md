# CLI and MCP server

## Tasks

- [ ] CLI commands ^t1
  - summary: scan, overview, list, culprits, largest, growth, config get|set, ui, mcp; readable tables by default, --json for exactly what MCP returns.
  - code: `src/cli.ts`
  - code: `src/commands/*.ts`
  - estimate: 3h
  - added: 2026-12-10T08:31:53.850Z by AI
- [ ] MCP server ^t2
  - summary: stdio MCP server with the seven tools (zod schemas); scan returns at once and scan_status reports progress.
  - code: `src/mcp/server.ts`
  - estimate: 2h 30m
  - added: 2026-12-10T08:31:53.850Z by AI
- [ ] README and agent docs ^t3
  - summary: Install, CLI and MCP setup for Claude Code and others, read-only promise, source-available licence note, gdu credit.
  - code: `README.md`
  - code: `docs/architecture/*.md`
  - estimate: 1h 30m
  - added: 2026-12-10T08:31:53.850Z by AI
