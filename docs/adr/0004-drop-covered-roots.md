# A Scan of a Root drops older Snapshots of Roots inside it

Each Root keeps its latest and previous Snapshot, so Roots that overlap (`C:\`, `C:\Users\ana`, its `AppData`, `C:\Programming`) stored the same files several times: 1.76 GB of Snapshots on one machine. Queries also go to the closest Root's Snapshot, so a path under `C:\Programming` was answered from a Snapshot hours older than a fresh Scan of `C:\`.

So when a Scan of a Root is committed, DiskLens deletes the saved Snapshots of every other Root inside it that finished before the new Scan started. The scanned Root keeps its own two Snapshots, so its Growth still works. A Snapshot of an inner Root taken after the outer Scan started stays, because it is newer for that folder.

## Considered Options

- **One Snapshot per Root**: halves the space but removes Growth. Rejected.
- **Answer from the newest covering Snapshot instead of the closest Root**: fixes stale answers but not the duplicated space.

## Consequences

After scanning a parent, an inner Root has no Snapshot (or only a newer one) and no Growth of its own until it is scanned twice again; questions about it are answered from the parent's Snapshot. Only DiskLens's own Snapshot files are deleted, as with `forget` (docs/adr/0002). Snapshots kept only in memory (Keep Snapshots off) are not affected.
