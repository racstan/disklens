# Scans, Snapshots and Culprits

How a Scan becomes a Snapshot that answers questions in milliseconds. Words as in `GLOSSARY.md`.

## Scan (`src/scan.ts`, `src/gdu/scan.ts`)

1. Take the Root's lock: `<data>/locks/<root key>.lock` holds the pid; a lock whose process has died is taken over. One Scan per Root at a time, across processes.
2. Run gdu with `--non-interactive --no-progress --no-delete --no-spawn-shell --no-view-file --output-file -`, the Ignored folders as `--ignore-dirs` (plus `/proc,/dev,/sys,/run` on Linux, which `-i` would otherwise drop), a `--config-file` that doesn't exist (so the User's `~/.gdu.yaml` can't change a Scan) and a `--log-file`.
3. gdu prints nothing while it walks when piped, and writes all of its JSON only at the end. Progress is therefore `scanning` (elapsed time, with the previous Snapshot's item count as an estimate), then `indexing` (items read).
4. Unreadable folders come from gdu's log (`msg="open <path>: Access is denied."`).
5. With quick Rescans on, a Rescan first tries to update the latest Snapshot from the drive's change log instead: `docs/architecture/change-log.md`.

## Snapshot (`src/snapshot/`)

- `parse.ts` streams gdu's ncdu-format JSON. Only each small entry object is `JSON.parse`d; a whole-drive export is hundreds of MB.
- `build.ts` loads `node:sqlite`: every folder (`dirs`) with gdu's totals, files at or above `indexMinFileSize` (`files`), marker files per folder (`markers` bits: package.json, Cargo.toml, `.git`, ...), and `culprits`.
- Folder ids are depth-first, and each folder stores `last_id`: its subtree is the id range `[id, last_id]`, so "everything under X" is a range scan.
- Online-only cloud files (OneDrive placeholders): on Windows gdu reports their disk usage at full size and zeroes their apparent size. The builder treats `asize == 0 && dsize > 0` files as placeholders, subtracts them from every folder's `dsize` and keeps them in `dirs.cloud`.
- `store.ts` keeps `<data>/snapshots/<root key>/<time>.sqlite` and gdu's raw `<time>.json`, newest two per Root. Committed files never change (other processes may have them open); older ones are pruned. After a Scan of a Root is committed, `dropCovered` deletes the saved Snapshots of every other Root inside it (`isInside` in `src/roots.ts`: case-insensitive on Windows and macOS, separator-aware, the Root itself not counted) that finished before the new Scan started; Snapshots of inner Roots taken since stay. A file another process still has open is skipped and removed on a later Scan. See `docs/adr/0004`. With Keep Snapshots off, the Snapshot stays in memory in the process that made it and there is no Growth. `forget(root)` deletes one Root's Snapshots and `deleteSaved()` all of them (CLI `disklens forget <root> | --all`; not an MCP tool, so Agents can't remove them).

## Culprits (`src/culprits/kinds.ts`)

- Each kind has a match rule, a how-to-free note and maybe a command (DiskLens never runs it). Rules need the name and its surroundings (`target` only next to Cargo.toml or pom.xml; caches only at their exact home-relative path) to keep folders in use from being mislabelled (risk r3).
- The outermost match wins: nothing inside a Culprit is a Culprit of its own. Overlay kinds (Cloud placeholders) mark a folder without hiding what is inside.
- Stale: for kinds inside a project, the project is the nearest folder above with a `.git`, else the folder holding the Culprit. `project_changed` is the newest file mtime in the project outside the Culprit (a segment tree over `files_mtime` by folder id). Stale = older than the stale age at the Snapshot's time.

## Queries (`src/queries.ts`)

`overview` (drives with free space when no Root is given), `list`, `culprits`, `largest`, `growth`. A path inside a scanned Root is answered from that Root's Snapshot. Every answer carries `snapshot: { root, takenAt, ageMs, age }`. Sizes follow `sizeType` (Disk usage or Apparent size).

## Settings (`src/config.ts`)

`<data>/config.json`: `keepSnapshots`, `sizeType`, `indexMinFileSize` (1 MB), `staleAgeDays` (90), `ignoredFolders`. `<data>` is `%LOCALAPPDATA%\disklens` on Windows and `~/.local/share/disklens` elsewhere, or `DISKLENS_DATA_DIR`.

## Drive kinds (`src/drives.ts`)
`listDrives` tags each drive `kind: local | removable | network`, `rotational` (a spinning HDD only) and a `note` for network drives. Windows: one cached `powershell.exe` call (Win32_LogicalDisk DriveType and ProviderName, Get-Partition to Get-PhysicalDisk MediaType). Linux: `/proc/mounts` fstype plus `/sys/class/block/<dev>/queue/rotational` (parent device for partitions). macOS: `mount` output. Parsers are pure functions; any failure means `local`. A `\\wsl...` share is already counted in the WSL disk image, so scanning it double-counts. A Root on a rotational drive (`driveForRoot`) is scanned with gdu's `--sequential`. `--all-drives` skips network drives and reports them as `skipped`.
