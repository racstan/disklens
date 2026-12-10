// One Scan of a Root, end to end: take the Root's lock, run gdu, stream its JSON into a new Snapshot
// (and to disk when Keep Snapshots is on), find the Culprits, and make it the Root's latest Snapshot.
import { once } from "node:events";
import { createWriteStream, statSync } from "node:fs";
import { finished } from "node:stream/promises";
import { type Config, dataDir as defaultDataDir, loadConfig } from "./config.js";
import { acquireScanLock, runGdu } from "./gdu/scan.js";
import { normalizeRoot } from "./roots.js";
import { SnapshotBuilder } from "./snapshot/build.js";
import { GduJsonParser } from "./snapshot/parse.js";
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
}

export interface ScanResult {
  snapshot: Snapshot;
  durationMs: number;
  /** Folders gdu couldn't read; their contents are missing from the Snapshot. */
  unreadable: number;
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
  const started = Date.now();
  const expectedItems = safeLatest(store, root)?.meta.items;
  const prepared = store.prepare(root, config.keepSnapshots);
  let builder: SnapshotBuilder | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    builder = new SnapshotBuilder({ root, dbPath: prepared.dbPath, indexMinFileSize: config.indexMinFileSize });
    const parser = new GduJsonParser(builder);
    let phase: ScanProgress["phase"] = "scanning";
    const report = () =>
      options.onProgress?.({ root, phase, elapsedMs: Date.now() - started, items: parser.entries, expectedItems });
    if (options.onProgress) timer = setInterval(report, options.progressIntervalMs ?? 500);
    report();

    const gdu = runGdu(root, { ignoredFolders: config.ignoredFolders, gduPath: options.gduPath, sequential: options.sequential });
    gdu.done.catch(() => undefined); // awaited below; this only keeps an early failure from going unhandled
    const raw = prepared.jsonPath ? createWriteStream(prepared.jsonPath) : undefined;
    gdu.stdout.setEncoding("utf8");
    let streamEnded = false;
    try {
      for await (const chunk of gdu.stdout as AsyncIterable<string>) {
        phase = "indexing";
        parser.write(chunk);
        if (raw && !raw.write(chunk)) await once(raw, "drain");
      }
      streamEnded = true;
      parser.end();
    } catch (error) {
      raw?.destroy();
      if (!streamEnded) {
        gdu.kill();
        await gdu.done.catch(() => undefined);
        throw error;
      }
      // gdu stopped writing on its own: its failure explains more than the half-read JSON it left.
      throw (await gdu.done.then(() => undefined, (gduError: unknown) => gduError)) ?? error;
    }
    if (raw) {
      raw.end();
      await finished(raw);
    }
    const { unreadable } = await gdu.done;
    const finishedAt = Date.now();
    builder.finish({ startedAt: started, finishedAt, unreadable, ignoredFolders: config.ignoredFolders });
    const snapshot = store.commit(prepared, builder.db);
    builder = undefined;
    phase = "done";
    report();
    return { snapshot, durationMs: finishedAt - started, unreadable: unreadable.length };
  } catch (error) {
    builder?.abort();
    store.discard(prepared);
    throw error;
  } finally {
    if (timer) clearInterval(timer);
    release();
  }
}

function safeLatest(store: SnapshotStore, root: string): Snapshot | undefined {
  try {
    return store.latest(root);
  } catch {
    return undefined;
  }
}
