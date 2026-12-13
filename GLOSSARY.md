# Glossary

DiskLens shows where a computer's disk space went and explains why, for both people and AI agents.

## Language

**User**
The person whose computer is being looked at.
_Avoid_: operator, owner

**Agent**
An AI program that asks DiskLens about disk space, through the MCP server or the CLI.
_Avoid_: bot, assistant, model

**Root**
The folder or drive a Scan starts from, such as `C:\` or `C:\Users\ana\Programming`.
_Avoid_: target, base path

**Scan**
One walk of a Root that measures the size of everything under it.
_Avoid_: analysis, index, crawl

**Snapshot**
The saved result of a Scan, taken at a known time. The CLI, Dashboard and MCP server all read from Snapshots, and every answer says how old its Snapshot is.
_Avoid_: report, cache, index

**Disk usage**
The space an item really takes on the disk (what frees up when it is deleted). This is the default size everywhere.
_Avoid_: allocated size, size on disk

**Apparent size**
The size of an item's contents in bytes, which can differ from its Disk usage (compressed, sparse or very small files).
_Avoid_: real size, file size

**Culprit**
A folder or file that matches a known reason for using space, such as a `node_modules` folder, a Python virtual environment or a WSL disk image. A Culprit always has a Culprit kind.
_Avoid_: hog, offender, finding

**Culprit kind**
A named reason for using space, with the rule that recognises it, such as "Node dependencies" or "Build output". Culprits of one kind are added up across the whole Snapshot.
_Avoid_: category, rule, pattern

**Stale**
Said of a Culprit whose surrounding project has had no changes, outside the Culprit itself, for longer than the stale age (90 days by default). Stale Culprits are the ones most likely safe to remove.
_Avoid_: old, unused, abandoned

**Change log**
The record a file system keeps of which files changed: the NTFS USN journal on Windows, FSEvents on macOS. It lists changed file names across the whole drive, not their sizes.
_Avoid_: journal (except for NTFS itself), event log, history

**Quick Rescan**
A Scan that updates the Root's latest Snapshot with only what the change log lists since it, instead of walking every folder again. It falls back to a full Scan when the change log no longer reaches back that far. Off unless the User turns it on.
_Avoid_: incremental scan, delta scan, fast scan

**Growth**
The change in Disk usage under a Root between its latest Snapshot and the one before it.
_Avoid_: diff, delta, change

**Keep Snapshots**
The User's choice of whether Snapshots are saved to disk. Each Root keeps its latest and previous saved Snapshot; a newer Scan of a Root above it replaces both. When it is off, a Snapshot exists only while the program that made it is running, and there is no Growth.
_Avoid_: private mode, cache setting

**Dashboard**
The local web page, started from the CLI, where the User browses a Snapshot as a tree like TreeSize, with its Culprits marked.
_Avoid_: web UI, web app, GUI
