# CLI and MCP server

The CLI and the MCP server are two faces of one set of operations, so they can't drift apart. Words
as in `GLOSSARY.md`.

## Operations (`src/operations.ts`)

`DiskLens` holds one `SnapshotStore` and runs the seven operations: `startScans` (scan),
`scanStatus`, `overview`, `list`, `culprits`, `largest`, `growth`. Each returns a plain object: the
MCP tool's answer and what `disklens <command> --json` prints. The questions are thin wrappers over
`src/queries.ts`; settings are re-read from `config.json` on every call.

- **Scans** run in this process, one after another (`--all-drives` queues every drive). A job is
  `queued`, `running` (phase `scanning` or `indexing`, items read, the previous item count as an
  estimate), `done` or `failed`; `idle` means nothing was started here. Scans run by another program
  are found from the Root locks in `<data>/locks/` and shown with `otherProcess`.
- **Snapshot age:** every answer carries `snapshot: { root, takenAt, ageMs, age }`; scan jobs carry
  the Root's newest Snapshot, overview without a Root lists every Snapshot with its age.
- **Without a path,** `culprits` and `largest` answer `{ roots: [...] }`, one per scanned Root,
  leaving out Roots inside another scanned Root (they'd be counted twice).
- `list --depth n` expands folders by calling `list` again (10 entries per folder below the first
  level).

## CLI (`src/cli.ts`, `src/commands/`)

- `cli.ts` handles `--version` and `mcp`, hides node:sqlite's ExperimentalWarning, and hands
  everything else to `commands/index.ts` (`runCommand(argv, io, lens)`, testable with a fake `io`).
- Arguments go through `node:util` `parseArgs` (strict). Exit codes: 0 ok, 1 error, 2 bad usage.
- `render.ts` turns each result into tables (`format.ts`: sizes in units of 1024). Scan progress
  goes to stderr: one redrawn line on a terminal, one line per phase otherwise.
- `config get|set` is CLI-only. `ui` starts the Dashboard (see `dashboard.md`).

## MCP server (`src/mcp/server.ts`)

`@modelcontextprotocol/sdk` `McpServer` with zod input schemas, on stdio (`disklens mcp`), the same
pattern as Dejafix. Answers are compact JSON text; failures are `isError` with the message. All
tools but `scan` are marked read-only. The server instructions and the `overview` description tell
an Agent to start with `overview` and no root. `scan` returns at once with the queued job; the
Agent polls `scan_status`. With Keep Snapshots off, Snapshots live in the server process's memory
for as long as it runs.

Tests: `test/cli.test.ts` (commands, `--json` equals the operation), `test/mcp.test.ts` (an SDK
client over `InMemoryTransport`; a fake scanner stands in for gdu).

`overview` (no Root) lists drives with `kind`, `rotational` and `note`; the CLI shows a Kind column (SSD/local, HDD, network, removable). `scan --all-drives` skips network drives and lists them under `skipped` in the result.
