# Quick Rescans read the drive's change log through koffi, in an elevated Node process

A full Rescan walks the whole Root with gdu again. NTFS records every change on a volume in its USN journal, so a Rescan could ask the journal what changed under the Root since the last Scan and update only that. This is the first native code in DiskLens beyond the gdu binary (docs/adr/0001). The setting is opt-in and off by default, it is Windows (USN journal) and macOS (FSEvents) only, and gdu still does every full walk.

On Windows, a quick Rescan opens `\\.\C:` and reads the journal with `FSCTL_READ_USN_JOURNAL` through koffi (a C FFI for Node). It then turns file reference numbers back into paths with `OpenFileById` and `GetFinalPathNameByHandleW`, and keeps only changes under the Root. A file deleted inside a folder that was also deleted gets its path from the names the journal itself recorded. Reading the journal needs admin rights, so the reader runs in a separate elevated Node process. Querying the journal (`FSCTL_QUERY_USN_JOURNAL`: its ID, first and next USN) works without admin, through a handle on the drive's root folder rather than the volume. So DiskLens checks for a wrapped or reset journal before it asks for elevation, and goes straight to a full Scan when the changes it needs are gone.

## What the spike measured (C:, Windows 11, 2026-12-13)

| | Time |
|---|---|
| Full DiskLens Scan of `C:\Programming` (1.06M items), warm cache | 12 s (gdu alone 5.8 s) |
| Same, cold cache (earlier measurement) | 35 s |
| Whole journal: 349k records, 68k changed files, path lookup, filter to `C:\Programming` | 0.8 s (koffi and Go alike) |
| Changes since a USN saved 9 minutes earlier (12.5k records) | 40–60 ms |

- All 11 changes in a test folder were found with correct paths: creates, appends, a file rename (with its old path), a delete, a folder rename, and a folder deleted with its files.
- Renaming a folder logs only the folder, not the files inside it. A quick Rescan has to move or rewalk that subtree.
- C:'s journal is the default 32 MB and covered only **10.8 hours** on this machine. A quick Rescan more than about half a day after the last Scan falls back to a full Scan unless the journal is made bigger.
- Each read leaves a few changes whose parent folder can't be found by ID or by name (45 over the whole journal, 1 in the 9-minute window). The reader has to decide what to do with them.

## Considered Options

- **A small Go helper**: the same speed, standard library only, a 2.1 MB exe, and it could run as a real Windows service. But we would build, sign and ship our own binaries for each platform, which docs/adr/0001 avoids. Without signing, the UAC prompt shows "Unknown publisher".
- **koffi from Node** (chosen): the same speed, no binary of our own, about 2 MB, and its prebuilt per-platform packages install the way gdu's do. It also loads with `--ignore-scripts`. The UAC prompt names Node.js, which is signed.
- **gdu's own options**: `--db` and `--read-from-storage` only reuse an old scan, and `--since` filters totals. gdu has nothing incremental.
- **Pruning by folder timestamps**: unsafe, because a folder's timestamp doesn't change when a file inside it grows.

## Consequences

- koffi becomes a dependency (an optional one, used on Windows and macOS only), and DiskLens now calls Windows APIs directly.
- The elevated reader sees file names changed across the whole drive while it runs. It keeps only paths under the Root and passes them to DiskLens. Nothing else is written or sent anywhere. The setting's warning says so.
- The gain is the walk. A new Snapshot is still written whole: the index (files of at least 1 MB, plus folder totals) can't give a small file's old size, so a quick Rescan rewrites the previous gdu JSON with what changed swapped in, and builds the index from that like any Scan. It therefore needs Keep Snapshots on. On `C:\Programming` that takes about 5 s, against 12 s warm and 35 s cold for a full Scan. Patching the SQLite index in place would be faster, but its depth-first folder ids would have to be renumbered on every insert.
- Turning the setting on offers to enlarge the drive's journal to about 512 MB (`fsutil usn createjournal`, under the same admin approval), so it covers about a week, not half a day. It stays that size when the setting is turned off: `fsutil usn createjournal` can grow an existing journal but not shrink it (tried on 2026-12-13: 512 MB stayed 512 MB), and deleting the journal to recreate it smaller would wipe the change history that backup tools and Windows Search read. The Settings text says so.
- Admin access is a UAC prompt for each quick Rescan by default. Optionally, DiskLens installs a scheduled task that runs the reader elevated, started on demand, so later quick Rescans don't prompt. It is installed once behind one prompt and removed when the setting is turned off. We use a scheduled task, not a Windows service, because Node can't be a service without a wrapper binary. Because the task gives admin rights with no prompt, everything it runs must be something only an admin can change. npm installs DiskLens where the User can write (`%APPDATA%\npm`), so installing the task copies Node, the worker, its reader and koffi into a fresh folder under Program Files and points the task there. The worker builds the task's definition itself from checked fields (the data folder and the user), never from a file the User could swap in. Removing the task deletes that folder.
- Each committed Snapshot stays unchanged. A quick Rescan writes a new one, like any Scan.
