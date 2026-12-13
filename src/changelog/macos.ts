// Reads a volume's FSEvents history through koffi: what changed under a Root since a saved event ID.
// Needs no admin. A stream is opened on the Root with sinceWhen set to the saved ID; macOS replays the
// stored events and then sends HistoryDone, and the stream is closed (docs/adr/0005).
import { existsSync, statSync } from "node:fs";
import { isInside, normalizeRoot } from "../roots.js";
import type { ChangedPath, ChangeLogPosition, ChangeLogRead } from "./types.js";

/** kFSEventStreamEventFlag* values this module looks at. */
export const FLAG = {
  MustScanSubDirs: 0x1,
  UserDropped: 0x2,
  KernelDropped: 0x4,
  EventIdsWrapped: 0x8,
  HistoryDone: 0x10,
  RootChanged: 0x20,
  ItemCreated: 0x100,
  ItemRemoved: 0x200,
  ItemInodeMetaMod: 0x400,
  ItemRenamed: 0x800,
  ItemModified: 0x1000,
  ItemXattrMod: 0x8000,
  ItemIsFile: 0x10000,
  ItemIsDir: 0x20000,
  ItemCloned: 0x400000,
} as const;

const LOST = FLAG.MustScanSubDirs | FLAG.UserDropped | FLAG.KernelDropped;
const CONTENT = FLAG.ItemModified | FLAG.ItemXattrMod | FLAG.ItemCloned | FLAG.ItemCreated | FLAG.ItemRemoved;

export interface FsEvent {
  path: string;
  flags: number;
  id: bigint;
}

/**
 * Turns replayed events into the changes under `root`. `exists` says whether a path is there now: FSEvents
 * reports both names of a rename as separate events, so the name that's gone counts as deleted and the
 * one that's there as created. When the history lost events inside a folder, that folder is to be walked
 * again; when it lost them at or above the Root, or the IDs wrapped, nothing can be trusted (wrapped).
 */
export function eventsToChanges(
  events: FsEvent[],
  root: string,
  exists: (path: string) => boolean,
): { changes: ChangedPath[]; wrapped: boolean } {
  const normalizedRoot = normalizeRoot(root, "darwin");
  const atOrAbove = (p: string) => {
    const n = normalizeRoot(p, "darwin").toLowerCase();
    const r = normalizedRoot.toLowerCase();
    return n === r || isInside(normalizedRoot, n, "darwin");
  };
  const byPath = new Map<string, { flags: number; key: string; path: string }>();
  for (const e of events) {
    if (e.flags & (FLAG.EventIdsWrapped | FLAG.RootChanged)) return { changes: [], wrapped: true };
    if (e.flags & FLAG.HistoryDone) continue;
    const path = withoutDataVolume(normalizeRoot(e.path, "darwin"), normalizedRoot);
    if (e.flags & LOST && atOrAbove(path)) return { changes: [], wrapped: true };
    if (!isInside(path, normalizedRoot, "darwin")) continue;
    // APFS and HFS+ volumes are case-insensitive by default; one entry per path whatever its case.
    const key = path.toLowerCase();
    const prev = byPath.get(key);
    if (prev) {
      prev.flags |= e.flags;
      prev.path = path;
    } else byPath.set(key, { flags: e.flags, key, path });
  }
  const changes: ChangedPath[] = [];
  for (const { flags, path } of byPath.values()) {
    const there = exists(path);
    const renamed = (flags & FLAG.ItemRenamed) !== 0;
    changes.push({
      path,
      previousPaths: [],
      isDir: (flags & FLAG.ItemIsDir) !== 0 || ((flags & LOST) !== 0 && !(flags & FLAG.ItemIsFile)),
      created: (flags & FLAG.ItemCreated) !== 0 || (renamed && there),
      deleted: !there && (flags & (FLAG.ItemRemoved | FLAG.ItemRenamed)) !== 0,
      renamed,
      contentChanged: (flags & CONTENT) !== 0,
      ...((flags & LOST) !== 0 ? { rescan: true } : {}),
    });
  }
  return { changes, wrapped: false };
}

/**
 * Since macOS 10.15, /Users and the rest of the writable files live on the Data volume and appear at /
 * through firmlinks. Events may name them by their /System/Volumes/Data path; give them back in the
 * Root's spelling.
 */
function withoutDataVolume(path: string, root: string): string {
  const data = "/System/Volumes/Data";
  if (root.startsWith(data + "/") || root === data) return path;
  return path.startsWith(data + "/") ? path.slice(data.length) : path;
}

/** Whether reading from `saved` still works for the volume as it is now. */
export function checkPosition(saved: ChangeLogPosition, volumeUuid: string, currentEventId: bigint): "ok" | "reset" {
  if (saved.kind !== "fsevents" || saved.volumeUuid !== volumeUuid) return "reset";
  if (BigInt(saved.eventId) > currentEventId) return "reset";
  return "ok";
}

// ---- Native calls, through koffi ----

const kCFStringEncodingUTF8 = 0x08000100;
const kFSEventStreamCreateFlagNoDefer = 0x2;
const kFSEventStreamCreateFlagWatchRoot = 0x4;
const kFSEventStreamCreateFlagFileEvents = 0x10;
/** How long a replay may take before we give up and fall back to a full Scan. */
const REPLAY_LIMIT_MS = 120_000;

interface CoreServices {
  currentEventId(): bigint;
  volumeUuid(dev: number): string | null;
  replay(root: string, since: bigint, onEvents: (events: FsEvent[]) => void): Promise<boolean>;
}

let coreServices: Promise<CoreServices | null> | undefined;

function loadCoreServices(): Promise<CoreServices | null> {
  coreServices ??= (async () => {
    if (process.platform !== "darwin") return null;
    let koffi: (typeof import("koffi"))["default"];
    try {
      koffi = (await import("koffi")).default;
    } catch {
      return null;
    }
    const cf = koffi.load("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation");
    const cs = koffi.load("/System/Library/Frameworks/CoreServices.framework/CoreServices");
    const CFStringCreateWithCString = cf.func("void *CFStringCreateWithCString(void *alloc, const char *s, uint32 encoding)");
    const CFStringGetCString = cf.func("bool CFStringGetCString(void *s, _Out_ uint8_t *buf, long size, uint32 encoding)");
    const CFArrayCreate = cf.func("void *CFArrayCreate(void *alloc, void **values, long count, void *callbacks)");
    const CFRelease = cf.func("void CFRelease(void *cf)");
    const CFRunLoopGetCurrent = cf.func("void *CFRunLoopGetCurrent()");
    const CFRunLoopRunInMode = cf.func("int32 CFRunLoopRunInMode(void *mode, double seconds, bool returnAfterSourceHandled)");
    const CFUUIDCreateString = cf.func("void *CFUUIDCreateString(void *alloc, void *uuid)");
    const FSEventsGetCurrentEventId = cs.func("uint64 FSEventsGetCurrentEventId()");
    const FSEventsCopyUUIDForDevice = cs.func("void *FSEventsCopyUUIDForDevice(int32 dev)");
    const Callback = koffi.proto(
      "void FSEventStreamCallback(void *stream, void *info, size_t count, void *paths, void *flags, void *ids)",
    );
    const FSEventStreamCreate = cs.func(
      "void *FSEventStreamCreate(void *alloc, FSEventStreamCallback *callback, void *context, void *paths, uint64 since, double latency, uint32 flags)",
    );
    const FSEventStreamScheduleWithRunLoop = cs.func("void FSEventStreamScheduleWithRunLoop(void *stream, void *runLoop, void *mode)");
    const FSEventStreamStart = cs.func("bool FSEventStreamStart(void *stream)");
    const FSEventStreamStop = cs.func("void FSEventStreamStop(void *stream)");
    const FSEventStreamInvalidate = cs.func("void FSEventStreamInvalidate(void *stream)");
    const FSEventStreamRelease = cs.func("void FSEventStreamRelease(void *stream)");

    const cfString = (s: string) => CFStringCreateWithCString(null, s, kCFStringEncodingUTF8);
    const fromCfString = (s: unknown) => {
      const buf = Buffer.alloc(256);
      return CFStringGetCString(s, buf, buf.length, kCFStringEncodingUTF8) ? buf.toString("utf8", 0, buf.indexOf(0)) : null;
    };
    // Run loop modes are compared by value, so a CFString with the mode's name stands for kCFRunLoopDefaultMode.
    const defaultMode = cfString("kCFRunLoopDefaultMode");

    return {
      currentEventId: () => BigInt(FSEventsGetCurrentEventId()),
      volumeUuid(dev) {
        const uuid = FSEventsCopyUUIDForDevice(dev);
        if (!uuid) return null;
        const s = CFUUIDCreateString(null, uuid);
        CFRelease(uuid);
        const text = fromCfString(s);
        CFRelease(s);
        return text;
      },
      async replay(root, since, onEvents) {
        let done = false;
        const callback = koffi.register((_stream: unknown, _info: unknown, count: number, paths: unknown, flags: unknown, ids: unknown) => {
          const p = koffi.decode(paths, "const char *", count) as string[];
          const f = koffi.decode(flags, "uint32", count) as number[];
          const i = koffi.decode(ids, "uint64", count) as (number | bigint)[];
          const events: FsEvent[] = [];
          for (let n = 0; n < count; n++) {
            events.push({ path: p[n]!, flags: f[n]!, id: BigInt(i[n]!) });
            if (f[n]! & FLAG.HistoryDone) done = true;
          }
          onEvents(events);
        }, koffi.pointer(Callback));
        const pathString = cfString(root);
        const paths = CFArrayCreate(null, [pathString], 1, null);
        const stream = FSEventStreamCreate(
          null,
          callback,
          null,
          paths,
          since,
          0,
          kFSEventStreamCreateFlagNoDefer | kFSEventStreamCreateFlagWatchRoot | kFSEventStreamCreateFlagFileEvents,
        );
        try {
          FSEventStreamScheduleWithRunLoop(stream, CFRunLoopGetCurrent(), defaultMode);
          if (!FSEventStreamStart(stream)) return false;
          const deadline = Date.now() + REPLAY_LIMIT_MS;
          while (!done && Date.now() < deadline) {
            CFRunLoopRunInMode(defaultMode, 0.05, false);
            await new Promise((r) => setImmediate(r)); // let Node breathe between slices
          }
          FSEventStreamStop(stream);
          FSEventStreamInvalidate(stream);
          return done;
        } finally {
          FSEventStreamRelease(stream);
          CFRelease(paths);
          CFRelease(pathString);
          koffi.unregister(callback);
        }
      },
    } satisfies CoreServices;
  })();
  return coreServices;
}

/** Where the FSEvents history of the volume `root` is on is now, to save before a Scan starts. */
export async function fseventsPosition(root: string): Promise<ChangeLogPosition | null> {
  const c = await loadCoreServices();
  if (!c) return null;
  const uuid = c.volumeUuid(statSync(root).dev);
  if (!uuid) return null; // the volume keeps no history
  return { kind: "fsevents", volumeUuid: uuid, eventId: c.currentEventId().toString() };
}

/** What changed under `root` since `since`, from the volume's FSEvents history. Needs no admin. */
export async function readFseventsSince(root: string, since: ChangeLogPosition): Promise<ChangeLogRead> {
  const c = await loadCoreServices();
  if (!c) return { ok: false, reason: "unavailable", detail: "FSEvents can only be read on macOS, with koffi installed" };
  const uuid = c.volumeUuid(statSync(root).dev);
  if (!uuid) return { ok: false, reason: "unavailable", detail: "the volume keeps no FSEvents history" };
  const current = c.currentEventId();
  if (checkPosition(since, uuid, current) !== "ok" || since.kind !== "fsevents") return { ok: false, reason: "reset" };
  const events: FsEvent[] = [];
  const finished = await c.replay(normalizeRoot(root, "darwin"), BigInt(since.eventId), (batch) => events.push(...batch));
  if (!finished) return { ok: false, reason: "unavailable", detail: "the FSEvents history didn't finish replaying" };
  const { changes, wrapped } = eventsToChanges(events, root, existsSync);
  if (wrapped) return { ok: false, reason: "wrapped" };
  // Start next time from the ID read before the replay: events during it are read again, never missed.
  return { ok: true, changes, unplaced: 0, position: { kind: "fsevents", volumeUuid: uuid, eventId: current.toString() } };
}
