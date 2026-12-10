# DiskLens

Explains where your disk space went, for people and AI agents: a CLI, an MCP server and a local
dashboard in one npm package. DiskLens is read-only: it never deletes anything (see
[docs/adr/0002](docs/adr/0002-read-only.md)).

> Work in progress. Today the package only finds and runs its bundled gdu: `disklens --version`.

## How it measures

DiskLens doesn't scan the disk itself. It runs the unmodified release binary of
[gdu](https://github.com/dundee/gdu) (MIT), which npm installs for your computer from one of the
`@disklens/gdu-<os>-<cpu>` packages (Windows, macOS and Linux, each on x64 and arm64). See
[docs/adr/0001](docs/adr/0001-ship-upstream-gdu-binaries.md).

Each Scan becomes a Snapshot: gdu's JSON plus a SQLite index of every folder, the bigger files and
the Culprits found, so questions are answered in milliseconds. See
[docs/architecture/snapshots.md](docs/architecture/snapshots.md).

If npm skipped that package (for example with `--omit=optional`), or you're on another platform, set
`DISKLENS_GDU_PATH` to a gdu binary you installed yourself.

## Development

Needs Node 22.13 or newer.

```sh
npm install
npm run fetch-gdu      # download the pinned gdu release, check its SHA-256, lay out npm/gdu-*/
npm run typecheck
npm test
npm run build
```

`npm run fetch-gdu -- --current` lays out only this computer's platform. The gdu version and the
checksums are pinned in `scripts/lib/gdu-release.ts`; the binaries are never committed.

## Licence

DiskLens is under the [PolyForm Noncommercial License 1.0.0](LICENSE.md): free for noncommercial
use; commercial use needs a separate licence from the author
([docs/adr/0003](docs/adr/0003-polyform-noncommercial.md)). The gdu platform packages stay under gdu's
own MIT licence; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
