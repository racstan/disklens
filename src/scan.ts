// One Scan of a Root, end to end: take the Root's lock, run gdu, stream its JSON into a new Snapshot
// (and to disk when Keep Snapshots is on), find the Culprits, and make it the Root's latest Snapshot.
// A quick Rescan instead updates the latest Snapshot's gdu JSON from the drive's change log, and falls
// back to a full Scan whenever it can't (docs/adr/0005).
import { once } from "node:events";
import { createWriteStream, statSync } from "node:fs";
import { finished } from "node:stream/promises";
import { type Config, dataDir as defaultDataDir, loadConfig } from "./config.js";
import { type ChangeLogPosition, type ChangeLogRead, changeLogSupported, currentPosition, type ReadOptions, readChanges } from "./changelog/index.js";
import { acquireScanLock, runGdu } from "./gdu/scan.js";
import { normalizeRoot } from "./roots.js";
import { type FinishInfo, SnapshotBuilder } from "./snapshot/build.js";
import { type GduJsonHandlers, GduJsonParser } from "./snapshot/parse.js";
import { type SpliceDisk, splice } from "./snapshot/splice.js";
import { type Snapshot, SnapshotStore } from "./snapshot/store.js";

export interface ScanProgress {
  root: string;
  /** "scanning": gdu is walking (it reports nothing until done); "indexing": its JSON is being read. */
  phase: "scanning" | "indexing" | "done";
  elapsedMs: number;
  /** Items read into the index so far. */
  items: number;
  /** The item count of the Root's previous Snapshot, as an estimate of the total. */
  expectedItems?: number;
}

export interface ScanOptions {
  config?: Config;
  dataDir?: string;
  store?: SnapshotStore;
  onProgress?(progress: ScanProgress): void;
  /** How often progress is reported, in ms (default 500). */
  progressIntervalMs?: number;
  gduPath?: string;
  /** Use gdu's sequential mode (for a spinning hard drive). */
  sequential?: boolean;
  /** Try a quick Rescan from the drive's change log first; falls back to a full Scan (docs/adr/0005). */
  quick?: boolean;
  /** Reads the Windows change log from an elevated process when this one isn't. */
  elevated?: ReadOptions["elevated"];
  /** The change log; tests give their own. */
  changeLog?: { currentPosition: typeof currentPosition; readChanges: typeof readChanges };
  /** What a quick Rescan reads from the disk; tests give their own. */
  disk?: SpliceDisk;
}

export interface ScanResult {
  snapshot: Snapshot;
  durationMs: number;
  /** Folders gdu couldn't read; their contents are missing from the Snapshot. */
  unreadable: number;
  /** Set when a quick Rescan was asked for: whether it was used, or why it fell back to a full Scan. */
  quick?: { used: boolean; changes?: number; walked?: number; fellBackBecause?: string };
}

export class RootNotFoundError extends Error {
  override name = "RootNotFoundError";
}

export async function scan(rootInput: string, options: ScanOptions = {}): Promise<ScanResult> {
  const dir = options.dataDir ?? options.store?.dataDir ?? defaultDataDir();
  const config = options.config ?? loadConfig(dir);
  const store = options.store ?? new SnapshotStore(dir);
  const root = normalizeRoot(rootInput);
  try {
    if (!statSync(root).isDirectory()) throw new RootNotFoundError(`${root} is a file, not a folder.`);
  } catch (error) {
    if (error instanceof RootNotFoundError) throw error;
    throw new RootNotFoundError(`There is no folder at ${root}.`);
  }

  const release = acquireScanLock(dir, root);
  const log = options.changeLog ?? { currentPosition, readChanges };
  try {
    const previous = safeLatest(store, root);
    let fellBackBecause: string | undefined;
    if (options.quick) {
      const started = Date.now();
      const blocker = quickBlocker(previous, config);
      if (blocker) fellBackBecause = blocker;
      else {
        options.onProgress?.({ root, phase: "scanning", elapsedMs: 0, items: 0, expectedItems: previous!.meta.items });
        const read = await log.readChanges(root, previous!.meta.changeLog!, { elevated: options.elevated });
        if (read.ok) {
          try {
            return await quickRescan(root, previous!, read, started, { config, store, options });
          } catch (error) {
            fellBackBecause = `the Snapshot couldn't be updated from the changes (${error instanceof Error ? error.message : String(error)})`;
          }
        } else fellBackBecause = FALLBACK_REASONS[read.reason] + (read.detail ? ` (${read.detail})` : "");
      }
    }
    // Saved before the walk, so what changes during it is read again by the next quick Rescan.
    const position = options.changeLog || changeLogSupported() ? await log.currentPosition(root) : null;
    const result = await fullScan(root, previous, position, { config, store, options });
    return options.quick ? { ...result, quick: { used: false, fellBackBecause } } : result;
  } finally {
    release();
  }
}

/** Why a quick Rescan can't start from the Root's latest Snapshot, or undefined if it can. */
function quickBlocker(previous: Snapshot | undefined, config: Config): string | undefined {
  if (!previous) return "the Root has no earlier Snapshot";
  if (!previous.meta.changeLog) return "the last Scan didn't save where the drive's change log stood";
  if (!config.keepSnapshots || !previous.jsonFile) return "a quick Rescan needs the last Snapshot's gdu JSON, which is kept only with Keep Snapshots on";
  if (previous.meta.platform !== process.platform) return "the last Snapshot was taken on another platform";
  if (JSON.stringify([...previous.meta.ignoredFolders].sort()) !== JSON.stringify([...config.ignoredFolders].sort())) {
    return "the ignored folders changed since the last Scan";
  }
  return undefined;
}

const FALLBACK_REASONS: Record<"reset" | "wrapped" | "needs-admin" | "unavailable", string> = {
  reset: "the drive's change log was reset since the last Scan",
  wrapped: "the drive's change log no longer reaches back to the last Scan",
  "needs-admin": "reading the drive's change log needs admin rights",
  unavailable: "the drive's change log can't be read",
};

/** Where a Scan's gdu tree goes: as JSON text to parse, or as entries already read plus their text. */
interface BuildSink {
  /** gdu JSON text: parsed into the index and copied to disk. */
  write(chunk: string): Promise<void>;
  /** gdu JSON text only copied to disk; its entries come through `entries`. */
  raw(chunk: string): Promise<void>;
  entries: GduJsonHandlers;
}

interface Context {
  config: Config;
  store: SnapshotStore;
  options: ScanOptions;
}

/** Builds a Snapshot from a stream of gdu JSON chunks: indexes them and, when kept, copies them to disk. */
async function build(
  root: string,
  ctx: Context,
  started: number,
  expectedItems: number | undefined,
  produce: (sink: BuildSink) => Promise<{ unreadable: string[] }>,
  finishInfo: (unreadable: string[]) => Omit<FinishInfo, "startedAt" | "finishedAt" | "ignoredFolders">,
): Promise<ScanResult> {
  const { config, store, options } = ctx;
  const prepared = store.prepare(root, config.keepSnapshots);
  let builder: SnapshotBuilder | undefined;
  let timer: NodeJS.Timeout | undefined;
  const raw = prepared.jsonPath ? createWriteStream(prepared.jsonPath) : undefined;
  try {
    builder = new SnapshotBuilder({ root, dbPath: prepared.dbPath, indexMinFileSize: config.indexMinFileSize });
    const parser = new GduJsonParser(builder);
    let phase: ScanProgress["phase"] = "scanning";
    let entries = 0;
    const report = () =>
      options.onProgress?.({ root, phase, elapsedMs: Date.now() - started, items: parser.entries + entries, expectedItems });
    if (options.onProgress) timer = setInterval(report, options.progressIntervalMs ?? 500);
    report();
    const b = builder;
    const copy = async (chunk: string) => {
      if (raw && !raw.write(chunk)) await once(raw, "drain");
    };
    let parsed = false;
    const { unreadable } = await produce({
      async write(chunk) {
        phase = "indexing";
        parsed = true;
        parser.write(chunk);
        await copy(chunk);
      },
      raw: copy,
      entries: {
        meta: (m) => b.meta(m),
        dirStart: (e) => {
          phase = "indexing";
          entries++;
          b.dirStart(e);
        },
        file: (e) => {
          entries++;
          b.file(e);
        },
        dirEnd: () => b.dirEnd(),
      },
    });
    if (parsed) parser.end();
    if (raw) {
      raw.end();
      await finished(raw);
    }
    const finishedAt = Date.now();
    builder.finish({ startedAt: started, finishedAt, ignoredFolders: config.ignoredFolders, ...finishInfo(unreadable) });
    const snapshot = store.commit(prepared, builder.db);
    builder = undefined;
    phase = "done";
    report();
    return { snapshot, durationMs: finishedAt - started, unreadable: unreadable.length };
  } catch (error) {
    raw?.destroy();
    builder?.abort();
    store.discard(prepared);
    throw error;
  } finally {
    if (timer) clearInterval(timer);
  }
}

/** A full Scan: gdu walks the whole Root. */
async function fullScan(root: string, previous: Snapshot | undefined, position: ChangeLogPosition | null, ctx: Context): Promise<ScanResult> {
  const { config, options } = ctx;
  return build(
    root,
    ctx,
    Date.now(),
    previous?.meta.items,
    async (sink) => {
      const gdu = runGdu(root, { ignoredFolders: config.ignoredFolders, gduPath: options.gduPath, sequential: options.sequential });
      gdu.done.catch(() => undefined); // awaited below; this only keeps an early failure from going unhandled
      gdu.stdout.setEncoding("utf8");
      let streamEnded = false;
      try {
        for await (const chunk of gdu.stdout as AsyncIterable<string>) await sink.write(chunk);
        streamEnded = true;
      } catch (error) {
        if (!streamEnded) {
          gdu.kill();
          await gdu.done.catch(() => undefined);
          throw error;
        }
        // gdu stopped writing on its own: its failure explains more than the half-read JSON it left.
        throw (await gdu.done.then(() => undefined, (gduError: unknown) => gduError)) ?? error;
      }
      return gdu.done;
    },
    (unreadable) => ({ unreadable, ...(position ? { changeLog: position } : {}) }),
  );
}

/** A quick Rescan: the latest Snapshot's gdu JSON with what the change log named read again (docs/adr/0005). */
async function quickRescan(
  root: string,
  previous: Snapshot,
  read: ChangeLogRead & { ok: true },
  started: number,
  ctx: Context,
): Promise<ScanResult> {
  const { config, options } = ctx;
  let stats = { touched: 0, walked: 0 };
  const result = await build(
    root,
    ctx,
    started,
    previous.meta.items,
    async (sink) => {
      const r = await splice(
        { root, oldJson: previous.jsonFile!, changes: read.changes, ignoredFolders: config.ignoredFolders, disk: options.disk, gduPath: options.gduPath },
        { entries: sink.entries, write: sink.raw },
      );
      stats = r;
      return { unreadable: r.unreadable };
    },
    (unreadable) => ({
      // The last full walk's unreadable folders still stand, apart from any walked again.
      unreadable: [...unreadable, ...previous.meta.unreadableSample],
      unreadableCount: previous.meta.unreadableCount + unreadable.length,
      changeLog: read.position,
      quick: { changes: stats.touched, walked: stats.walked },
    }),
  );
  return { ...result, quick: { used: true, changes: read.changes.length, walked: stats.walked } };
}

function safeLatest(store: SnapshotStore, root: string): Snapshot | undefined {
  try {
    return store.latest(root);
  } catch {
    return undefined;
  }
}
