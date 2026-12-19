<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/racstan/disklens/main/assets/logo-dark.png">
    <img src="https://raw.githubusercontent.com/racstan/disklens/main/assets/logo-light.png" alt="DiskLens logo: a lens over a tree of folders" width="160">
  </picture>
</p>

# DiskLens

<p>
  <a href="https://www.npmjs.com/package/disklens"><img src="https://img.shields.io/npm/v/disklens" alt="npm"></a>
  <a href="https://github.com/racstan/disklens/actions/workflows/ci.yml"><img src="https://github.com/racstan/disklens/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/node/v/disklens" alt="Node.js version">
  <a href="#mcp-server"><img src="https://img.shields.io/badge/MCP-server-8A2BE2" alt="MCP server"></a>
  <a href="LICENSE.md"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-blue" alt="License: PolyForm Noncommercial 1.0.0"></a>
  <a href="https://github.com/sponsors/racstan"><img src="https://img.shields.io/badge/sponsor-%E2%9D%A4-ea4aaa" alt="Sponsor"></a>
</p>

Explains where your disk space went, for people and AI agents: a CLI, an MCP server and a local
dashboard in one npm package. DiskLens is read-only: it never deletes anything (see
[docs/adr/0002](docs/adr/0002-read-only.md)).

<p align="center">
  <a href="https://youtu.be/d4GuRx1njQQ"><img src="https://raw.githubusercontent.com/racstan/disklens/main/assets/demo/thumbnail.png" alt="DiskLens: the CLI, the MCP server for AI agents and the web Dashboard. Click to watch the 2-minute tour on YouTube." width="960"></a>
</p>

<p align="center"><a href="https://youtu.be/d4GuRx1njQQ">Watch the 2-minute tour on YouTube</a></p>

## Install

Needs Node 22.13 or newer.

```sh
npm install -g disklens
```

Or run it without installing: `npx disklens <command>`.

With no Node installed, use the Python package, which brings its own Node.js and the gdu binary for your computer:

```sh
pipx install disklens        # or run it once: uvx disklens scan ~
```

Or in Docker, for the CLI and the MCP server (the image is `rachitasthana/disklens`, also `ghcr.io/racstan/disklens`, for Intel/AMD and ARM Linux). Mount the folder to scan **read-only** on `/scan`, and a volume on `/data` to keep the Snapshots between runs:

```sh
docker run --rm -v "$HOME:/scan:ro" -v disklens:/data rachitasthana/disklens scan /scan
docker run --rm -v disklens:/data rachitasthana/disklens largest --under /scan
docker run -i --rm -v "$HOME:/scan:ro" -v disklens:/data rachitasthana/disklens mcp   # the MCP server on stdio
```

The Dashboard (`disklens ui`) listens on 127.0.0.1 only, so it is not available from the container: use npm or pipx for it. A container sees only what you mount, and reads files as the image's `node` user; add `--user "$(id -u):$(id -g)"` to read files only you can.

## Read-only

DiskLens never deletes, moves or changes your files, from the CLI or from an AI agent over MCP. It
tells you what takes space and, for known Culprits, the command that would free it; you (or an agent
in its own shell, when you ask it to) run that command. The only files DiskLens writes are its own
Snapshots and settings, in `%LOCALAPPDATA%\disklens` on Windows and `~/.local/share/disklens`
elsewhere (or `DISKLENS_DATA_DIR`).

## CLI

```sh
disklens overview                      # drives (SSD/local, HDD, network, removable) with free space, and the Snapshots you have
disklens scan C:\                      # scan a drive or folder (or --all-drives, which skips network drives); progress on stderr
disklens overview C:\                  # its size, biggest folders and Culprits by kind
disklens culprits --under C:\Users     # node_modules, build output, caches, VM disks... with Stale marks
disklens culprits --kind node-modules --stale
disklens list C:\Users\ana --depth 2   # what a folder holds, biggest first
disklens largest --under C:\ --limit 20   # biggest files (--folders for folders)
disklens growth C:\                    # what grew since the previous Snapshot
disklens scan-status                   # Scans running now
disklens config get                    # settings; disklens config set staleAgeDays 60
disklens forget C:\Programming         # delete DiskLens's Snapshots of a Root (--all for every Root)
```

Every command prints a table; add `--json` to get exactly what the MCP tool of the same name returns.
Every answer says how old its Snapshot is: scan again when it is too old. Without `--under`,
`culprits` and `largest` answer for every scanned Root.

DiskLens keeps the latest and previous Snapshot of each Root (for Growth). When a Scan of a Root
finishes, the older Snapshots of Roots inside it are deleted: after `disklens scan C:\`, earlier
Snapshots of `C:\Users\ana` or `C:\Programming` go, so the same files aren't stored twice and answers
come from the newer Scan. Scan the inner Root again to get its own Growth back. `forget` deletes a
Root's Snapshots by hand.

Settings (`disklens config set <key> <value>`): `keepSnapshots` (true: save Snapshots to disk, needed
for Growth), `sizeType` (`disk` or `apparent`), `indexMinFileSize` (bytes, default 1 MB),
`staleAgeDays` (default 90), `ignoredFolders` (paths separated by `;` on Windows and `:` elsewhere,
or a JSON list).

## Dashboard

```sh
disklens ui                # http://localhost:4848/ (the next free port if another program has 4848)
disklens ui --port 5000 --no-open
```

A local page that browses a Snapshot as a tree, like TreeSize: Name, Size, Files, Folders, % of parent,
Last modified and a Culprit badge with a Stale mark on each row, loaded as you open folders. Copy a
path or a Culprit's command, or open a folder in Explorer / Finder. Culprits (grouped by kind, Stale
first, with how to free each), Growth since the previous Snapshot (click a folder to go deeper), Settings, and Rescan with
progress. The sidebar lists drives and scanned Roots and can be collapsed. Light or dark follows the system by
default. It listens on this computer only, shares Snapshots with the CLI and the MCP server, and
never deletes anything. How it works: [docs/architecture/dashboard.md](docs/architecture/dashboard.md).

<p align="center">
  <img src="https://raw.githubusercontent.com/racstan/disklens/main/assets/demo/demo.gif" alt="DiskLens Dashboard: opening folders in the Tree, the Culprits list, Growth since the last scan, and the dark theme" width="960">
</p>

### Screenshots

These come from a made-up demo drive (see [scripts/demo](scripts/demo/README.md)), so the folders are examples.

**Tree:** every folder with its size, share of its parent and Culprit badge.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/racstan/disklens/main/assets/demo/tree-dark.png">
  <img src="https://raw.githubusercontent.com/racstan/disklens/main/assets/demo/tree-light.png" alt="The Tree: folders with sizes, bars, dates and Culprit badges such as Rust build output and a Stale Python virtual environment">
</picture>

**Culprits:** known space users grouped by kind, Stale ones first, with how to free each.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/racstan/disklens/main/assets/demo/culprits-dark.png">
  <img src="https://raw.githubusercontent.com/racstan/disklens/main/assets/demo/culprits-light.png" alt="The Culprits view: 202.5 GB of Culprits, 8.4 GB Stale, grouped by kind with paths and commands">
</picture>

**Growth:** what grew since the previous Snapshot; click a folder to see what grew inside it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/racstan/disklens/main/assets/demo/growth-dark.png">
  <img src="https://raw.githubusercontent.com/racstan/disklens/main/assets/demo/growth-light.png" alt="The Growth view inside Users/sam: AppData +11.3 GB, .ollama +5.9 GB, Code +5.0 GB, Downloads +3.1 GB">
</picture>

**Settings**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/racstan/disklens/main/assets/demo/settings-dark.png">
  <img src="https://raw.githubusercontent.com/racstan/disklens/main/assets/demo/settings-light.png" alt="Settings: Keep Snapshots, Delete all Snapshots, size type, smallest file to list, stale age, folders to skip">
</picture>

## MCP server

`disklens mcp` runs an MCP server on stdio with the same seven operations as tools: `overview`,
`scan`, `scan_status`, `list`, `culprits`, `largest` and `growth`. `scan` starts a Scan and returns
at once; the agent polls `scan_status`. Agents are told to start with `overview` and no root.

Claude Code:

```sh
claude mcp add disklens -- npx -y disklens mcp
```

Other clients (Claude Desktop, Cursor, VS Code and others) take the same command in their MCP config:

```json
{
  "mcpServers": {
    "disklens": { "command": "npx", "args": ["-y", "disklens", "mcp"] }
  }
}
```

On Windows some clients can't start `npx` directly; use `"command": "cmd"` with
`"args": ["/c", "npx", "-y", "disklens", "mcp"]`. Then ask, for example, "Why is my C: drive full?".
How the CLI and the MCP server share one set of operations:
[docs/architecture/cli-and-mcp.md](docs/architecture/cli-and-mcp.md).

## How it measures

The scanning is done by [gdu](https://github.com/dundee/gdu), Daniel Milde's fast disk usage
analyzer; thanks to it, DiskLens doesn't scan the disk itself. It runs the unmodified release binary of
[gdu](https://github.com/dundee/gdu) (MIT), which npm installs for your computer from one of the
`@disklens/gdu-<os>-<cpu>` packages (Windows, macOS and Linux, each on x64 and arm64). See
[docs/adr/0001](docs/adr/0001-ship-upstream-gdu-binaries.md).

Each Scan becomes a Snapshot: gdu's JSON plus a SQLite index of every folder, the bigger files and
the Culprits found, so questions are answered in milliseconds. See
[docs/architecture/snapshots.md](docs/architecture/snapshots.md).

### Quick Rescans (Windows and macOS, off by default)

With quick Rescans on, a Rescan reads the drive's change log (the NTFS journal on Windows, FSEvents on
macOS) and updates only what changed since the last Scan, instead of walking every folder again. When
the log no longer reaches back that far, it takes a full Scan. Turn them on in the Dashboard's
Settings or with `disklens config set quickRescans true`. Linux always takes full Scans. On Windows,
turning them on can make the drive's change log 512 MB so it reaches back about a week; it stays that
size if you turn them off, because Windows can't shrink a change log without wiping it.

Before you turn them on: on Windows, reading the change log needs admin rights. Windows asks at each
quick Rescan, unless you install the background task. The change log lists the names of files changed
anywhere on the drive. DiskLens reads it on your computer, keeps only the changes under the folders
you scan, and sends nothing anywhere. If you connect an AI Agent, what it sends to its provider is
between you and that provider. How it works:
[docs/architecture/change-log.md](docs/architecture/change-log.md).

If npm skipped that package (for example with `--omit=optional`), or you're on another platform, set
`DISKLENS_GDU_PATH` to a gdu binary you installed yourself.

## Development

Needs Node 22.13 or newer.

```sh
npm install
npm run fetch-gdu      # download the pinned gdu release, check its SHA-256, lay out npm/gdu-*/
npm run typecheck
npm test
npm run build          # also bundles the Dashboard page (src/ui) into dist/ui
```

`npm run dev:ui` rebuilds the page on change while `node dist/cli.js ui` runs.

`npm run fetch-gdu -- --current` lays out only this computer's platform. The gdu version and the
checksums are pinned in `scripts/lib/gdu-release.ts`; the binaries are never committed.

The README screenshots, GIF and video are recorded from a made-up drive: [scripts/demo/README.md](scripts/demo/README.md).

Releasing to npm (all seven packages, one version): [docs/architecture/release.md](docs/architecture/release.md).

## Licence

DiskLens is source-available rather than open source: it is under the [PolyForm Noncommercial License 1.0.0](LICENSE.md): free for noncommercial
use; commercial use needs a separate licence from the author
([docs/adr/0003](docs/adr/0003-polyform-noncommercial.md)). The gdu platform packages stay under gdu's
own MIT licence; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

To use DiskLens at work or in a product, [ask for a commercial licence](https://github.com/racstan/disklens/issues/new?template=commercial_license.yml).

## Sponsor

If DiskLens saved you some space, you can support it through [GitHub Sponsors](https://github.com/sponsors/racstan)
or [Buy Me a Coffee](https://buymeacoffee.com/rachitasthana).
