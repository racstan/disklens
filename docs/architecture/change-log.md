# Quick Rescans from the drive's change log

How a Rescan updates only what changed, on Windows (NTFS USN journal) and macOS (FSEvents). Off by default; Linux always takes full Scans. Why it's built this way: `docs/adr/0005`. Words as in `GLOSSARY.md`.

## Position (`src/changelog/index.ts`)

Every Scan on Windows and macOS saves where the change log stood **before** gdu walks (`currentPosition`), in the Snapshot's `meta.changeLog`. Changes made during the walk are read again by the next quick Rescan, never missed.
- Windows: `{ kind: "usn", volume, journalId, usn }`. Queried without admin through a handle on the drive's root folder (`FSCTL_QUERY_USN_JOURNAL`); opening the volume itself needs admin.
- macOS: `{ kind: "fsevents", volumeUuid, eventId }` (`FSEventsGetCurrentEventId`, `FSEventsCopyUUIDForDevice`).

## Reading changes

- Windows (`windows.ts`, koffi): checks the journal ID and range first, without admin, so a reset (new ID) or wrapped (saved USN below the first one) journal goes straight to a full Scan without a prompt. Then, elevated, `FSCTL_READ_USN_JOURNAL` up to the next USN seen at query time. File reference numbers become paths with `OpenFileById` + `GetFinalPathNameByHandleW`. A file deleted with its folder is placed by the names in the journal itself; `$Extend\$Deleted` is skipped. A change is kept if any place it had is under the Root (a file moved out counts). Paths come back long and true-case and are put back into the Root's spelling (`respell`). Changes that can't be placed at all are counted as `unplaced` and ignored: their parent folder was already gone when the last Scan's position was taken.
- macOS (`macos.ts`, koffi): a stream on the Root with `sinceWhen` = the saved ID, run on a CFRunLoop until `HistoryDone`. Both names of a rename arrive as separate events; the one that's gone counts as deleted. Lost events inside a folder mark it `rescan`; lost events at or above the Root, wrapped IDs or a new volume UUID mean a full Scan.

## Admin rights on Windows (`elevate.ts`, `worker.ts`)

`worker.ts` is the only code that runs elevated. It takes one request file and writes one result file, both in the User's data folder: `read` (the changes under a Root), or `setup` (journal sizes, install or remove the scheduled task). It checks every field, since the files are writable without admin.
- `prompt` (default): `Start-Process -Verb RunAs node worker.js request result`, one UAC prompt per quick Rescan, naming Node.js.
- `task`: a scheduled task `\DiskLens\Change log reader (<user>)`, installed once behind one prompt: no trigger, `RunLevel HighestAvailable`, `InteractiveToken`, running its own copies of Node and the worker from `<Program Files>\DiskLens\Change_log_reader_<user>_\` (copied fresh at install, so only admins can change them; the folder is deleted with the task) with `--task <data>\changelog\task`. The worker builds the task XML itself: the install request carries only the data folder and the user. A quick Rescan drops `request-<id>.json` there, runs `schtasks /Run` and waits for `result-<id>.json`. The task only accepts reads. A missing or silent task means a full Scan, never a prompt.
- Scans an Agent starts through MCP never prompt (`DiskLens({ adminPrompts: false })`): they use the task or take a full Scan.

## Building the Snapshot (`src/snapshot/splice.ts`, `src/scan.ts`)

A quick Rescan needs the latest Snapshot's gdu JSON (so Keep Snapshots on) and the same ignored folders. It writes the new gdu JSON from the old one:
1. Every path a change had under the Root is looked at now: gone means drop it; a file is read again with `lstat` (disk usage = size on Windows, 512-byte blocks elsewhere, as gdu measures); a folder that is new, renamed into place, was a file, or is marked `rescan` is walked with gdu. A folder that only changed itself keeps its contents. What's under a dropped or walked folder is covered by it.
2. Pass 1 over the old JSON finds the old entries of those paths. It enters only folders above a change, and skips the rest without parsing (`GduJsonParser.skipCurrentDir`).
3. The difference in size and items goes to every folder above each change.
4. Pass 2 writes the new JSON, copying unchanged entries as they were read, and hands every entry straight to the Snapshot builder. New entries go at the end of their folder.

The Snapshot is then committed like any other: committed files never change, Growth compares it with the one before, and its `meta.quick` says how many paths were read or walked again. On `C:\Programming` (1.06M items, 80 MB of JSON) this takes about 5 s, against 12 s warm and 35 s cold for a full Scan. Anything that fails falls back to a full Scan, and the Scan's status says why (`ScanResult.quick.fellBackBecause`).

## Setting (`setting.ts`)

`quickRescans` and `quickRescansAdmin` in config.json, changed only through `enableQuickRescans` / `disableQuickRescans` (CLI `config set quickRescans`, Dashboard `POST /api/quick-rescans`), not plain settings. Turning on can set the scanned drives' journals to 512 MB (64 MB steps) and install the task, behind one prompt; the old sizes are recorded in `<data>/changelog/state.json`, but the journals stay big when it's turned off (NTFS can't shrink one in place); turning off only removes the task. The warning (`quickRescanWarning`) says it needs admin rights, that the log lists file names changed across the whole drive, that DiskLens keeps them on this PC and sends nothing, and that what a connected AI Agent sends to its provider is between the User and that provider.
