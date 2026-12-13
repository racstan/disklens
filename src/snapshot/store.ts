// Where Snapshots live: the latest and previous Snapshot of each Root, as <time>.sqlite plus gdu's raw
// <time>.json, in <data folder>/snapshots/<root key>/. A committed Snapshot file is never changed, only
// added and later pruned, so other processes (the Dashboard, the MCP server) can keep reading theirs.
// With Keep Snapshots off a new Snapshot stays in this process's memory and nothing is written.
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { dataDir as defaultDataDir } from "../config.js";
import type { ChangeLogPosition } from "../changelog/types.js";
import { isInside, normalizeRoot, rootKey } from "../roots.js";

export interface SnapshotMeta {
  root: string;
  /** When the Scan finished (ms since the epoch): the Snapshot's time. */
  takenAt: number;
  startedAt: number;
  gduVersion: string;
  items: number;
  dirs: number;
  indexedFiles: number;
  culprits: number;
  dsize: number;
  asize: number;
  unreadableCount: number;
  unreadableSample: string[];
  ignoredFolders: string[];
  indexMinFileSize: number;
  platform: string;
  /** Where the drive's change log stood when the Scan started, if it was read. */
  changeLog?: ChangeLogPosition;
  /** Set when the Snapshot came from a quick Rescan. */
  quick?: { changes: number; walked: number };
}

export class Snapshot {
  readonly meta: SnapshotMeta;
  readonly db: DatabaseSync;
  /** The index file, or undefined for a Snapshot kept only in memory. */
  readonly file?: string;

  constructor(db: DatabaseSync, file?: string) {
    this.db = db;
    this.file = file;
    const rows = db.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>;
    const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const num = (k: string) => Number(m[k] ?? 0);
    this.meta = {
      root: m.root ?? "",
      takenAt: num("finishedAt"),
      startedAt: num("startedAt"),
      gduVersion: m.gduVersion ?? "",
      items: num("items"),
      dirs: num("dirs"),
      indexedFiles: num("indexedFiles"),
      culprits: num("culprits"),
      dsize: num("dsize"),
      asize: num("asize"),
      unreadableCount: num("unreadableCount"),
      unreadableSample: JSON.parse(m.unreadableSample ?? "[]") as string[],
      ignoredFolders: JSON.parse(m.ignoredFolders ?? "[]") as string[],
      indexMinFileSize: num("indexMinFileSize"),
      platform: m.platform ?? process.platform,
      ...(m.changeLog ? { changeLog: JSON.parse(m.changeLog) as ChangeLogPosition } : {}),
      ...(m.quick ? { quick: JSON.parse(m.quick) as { changes: number; walked: number } } : {}),
    };
  }

  /** gdu's raw JSON next to the index, if it was kept. */
  get jsonFile(): string | undefined {
    if (!this.file) return undefined;
    const json = this.file.replace(/\.sqlite$/, ".json");
    return existsSync(json) ? json : undefined;
  }
}

export interface PreparedSnapshot {
  root: string;
  keep: boolean;
  /** Where the builder writes the index (":memory:" when not kept). */
  dbPath: string;
  /** Where gdu's raw JSON is copied while it streams, when kept. */
  jsonPath?: string;
  final?: { db: string; json: string };
}

const KEEP = 2;
const PARTIAL = ".partial";

export class SnapshotStore {
  private readonly memory = new Map<string, Snapshot>();
  private readonly open = new Map<string, Snapshot>();

  readonly dataDir: string;

  constructor(dataDir: string = defaultDataDir()) {
    this.dataDir = dataDir;
  }

  private folder(root: string): string {
    return join(this.dataDir, "snapshots", rootKey(root));
  }

  /** Picks where a new Snapshot of the Root is built. */
  prepare(root: string, keep: boolean): PreparedSnapshot {
    const normalized = normalizeRoot(root);
    if (!keep) return { root: normalized, keep, dbPath: ":memory:" };
    const dir = this.folder(normalized);
    mkdirSync(dir, { recursive: true });
    this.cleanPartials(dir);
    let time = Date.now();
    const newest = this.savedFilesIn(dir)[0];
    if (newest) time = Math.max(time, Number(newest.slice(-22, -7)) + 1); // stay in order within one ms
    const stamp = String(time).padStart(15, "0");
    const db = join(dir, `${stamp}.sqlite`);
    const json = join(dir, `${stamp}.json`);
    return { root: normalized, keep, dbPath: db + PARTIAL, jsonPath: json + PARTIAL, final: { db, json } };
  }

  /** Makes a built Snapshot the Root's latest. Takes ownership of the builder's database. */
  commit(prepared: PreparedSnapshot, db: DatabaseSync): Snapshot {
    const key = rootKey(prepared.root);
    if (!prepared.keep || !prepared.final) {
      this.memory.get(key)?.db.close();
      const snapshot = new Snapshot(db);
      this.memory.set(key, snapshot);
      return snapshot;
    }
    db.close();
    renameSync(prepared.dbPath, prepared.final.db);
    if (prepared.jsonPath && existsSync(prepared.jsonPath)) renameSync(prepared.jsonPath, prepared.final.json);
    const old = this.memory.get(key);
    if (old) {
      old.db.close();
      this.memory.delete(key);
    }
    this.prune(prepared.root);
    const snapshot = this.openFile(prepared.final.db);
    this.dropCovered(prepared.root, snapshot.meta.startedAt);
    return snapshot;
  }

  /** Throws away a build that failed. */
  discard(prepared: PreparedSnapshot): void {
    if (!prepared.keep) return;
    rmSync(prepared.dbPath, { force: true });
    if (prepared.jsonPath) rmSync(prepared.jsonPath, { force: true });
  }

  /** The Root's newest Snapshot: this process's in-memory one if there is one, else the newest saved one. */
  latest(root: string): Snapshot | undefined {
    const mem = this.memory.get(rootKey(root));
    if (mem) return mem;
    const files = this.savedFiles(root);
    return files[0] ? this.openFile(files[0]) : undefined;
  }

  /** The Snapshot before the latest, for Growth. None while the latest lives only in memory. */
  previous(root: string): Snapshot | undefined {
    if (this.memory.has(rootKey(root))) return undefined;
    const files = this.savedFiles(root);
    return files[1] ? this.openFile(files[1]) : undefined;
  }

  /** The latest Snapshot of every Root that has one. */
  all(): Snapshot[] {
    const result = new Map<string, Snapshot>();
    const base = join(this.dataDir, "snapshots");
    if (existsSync(base)) {
      for (const key of readdirSync(base)) {
        const newest = this.savedFilesIn(join(base, key))[0];
        if (newest) result.set(key, this.openFile(newest));
      }
    }
    for (const [key, snap] of this.memory) result.set(key, snap);
    return [...result.values()];
  }

  /** Bytes used by saved Snapshots (indexes and raw JSON). */
  savedSize(): number {
    const base = join(this.dataDir, "snapshots");
    if (!existsSync(base)) return 0;
    let total = 0;
    for (const key of readdirSync(base)) {
      for (const f of readdirSync(join(base, key))) total += statSync(join(base, key, f)).size;
    }
    return total;
  }

  /** Deletes every Snapshot, saved and in memory (DiskLens's own files only). */
  deleteSaved(): void {
    this.closeAll(true);
    rmSync(join(this.dataDir, "snapshots"), { recursive: true, force: true });
  }

  /** Forgets one Root: deletes its Snapshots, saved and in memory (DiskLens's own files only). True if it had any. */
  forget(root: string): boolean {
    const key = rootKey(root);
    const dir = this.folder(root);
    let had = false;
    const mem = this.memory.get(key);
    if (mem) {
      mem.db.close();
      this.memory.delete(key);
      had = true;
    }
    for (const [file, snap] of this.open) {
      if (file.startsWith(dir)) {
        snap.db.close();
        this.open.delete(file);
      }
    }
    if (existsSync(dir)) {
      had = true;
      rmSync(dir, { recursive: true, force: true });
    }
    return had;
  }

  /** Closes open Snapshot files (and in-memory ones too when `memory` is true). */
  closeAll(memory = true): void {
    for (const snap of this.open.values()) snap.db.close();
    this.open.clear();
    if (memory) {
      for (const snap of this.memory.values()) snap.db.close();
      this.memory.clear();
    }
  }

  private openFile(file: string): Snapshot {
    let snap = this.open.get(file);
    if (!snap) {
      snap = new Snapshot(new DatabaseSync(file, { readOnly: true }), file);
      this.open.set(file, snap);
    }
    return snap;
  }

  private savedFiles(root: string): string[] {
    return this.savedFilesIn(this.folder(root));
  }

  /** Committed index files, newest first. */
  private savedFilesIn(dir: string): string[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith(".sqlite"))
      .sort()
      .reverse()
      .map((f) => join(dir, f));
  }

  /** Keeps the newest two Snapshots. A file another process still has open is left for next time. */
  private prune(root: string): void {
    for (const file of this.savedFiles(root).slice(KEEP)) this.removeSaved(file);
  }

  /**
   * Deletes the saved Snapshots of every other Root inside `root` that finished before the new Scan of
   * `root` started: the new Snapshot covers the same files and is newer. Snapshots taken since stay.
   */
  private dropCovered(root: string, startedAt: number): void {
    const base = join(this.dataDir, "snapshots");
    if (!existsSync(base)) return;
    const ownKey = rootKey(root);
    for (const key of readdirSync(base)) {
      if (key === ownKey) continue;
      const dir = join(base, key);
      const files = this.savedFilesIn(dir);
      const otherRoot = files[0] ? this.readMeta(files[0])?.root : undefined;
      if (!otherRoot || !isInside(otherRoot, root)) continue;
      for (const file of files) {
        const finishedAt = this.readMeta(file)?.takenAt;
        if (finishedAt !== undefined && finishedAt <= startedAt) this.removeSaved(file);
      }
      try {
        rmdirSync(dir); // only if nothing is left in it
      } catch {
        // Not empty: Snapshots still open elsewhere, newer ones, or a Scan of that Root writing into it.
      }
    }
  }

  /** A saved Snapshot's meta, or undefined if it can't be read (being written, or damaged). */
  private readMeta(file: string): SnapshotMeta | undefined {
    const open = this.open.get(file);
    if (open) return open.meta;
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      return new Snapshot(db, file).meta;
    } catch {
      return undefined;
    } finally {
      db?.close();
    }
  }

  /** Deletes one saved Snapshot (index and raw JSON). A file another process still has open is left for next time. */
  private removeSaved(file: string): void {
    this.open.get(file)?.db.close();
    this.open.delete(file);
    for (const f of [file, file.replace(/\.sqlite$/, ".json")]) {
      try {
        rmSync(f, { force: true });
      } catch {
        // Still open elsewhere (Windows); removed on a later Scan.
      }
    }
  }

  /** Removes half-built Snapshots left by a Scan that crashed more than a day ago. */
  private cleanPartials(dir: string): void {
    const dayAgo = Date.now() - 24 * 3600 * 1000;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(PARTIAL)) continue;
      try {
        if (statSync(join(dir, f)).mtimeMs < dayAgo) rmSync(join(dir, f), { force: true });
      } catch {
        // In use by a running Scan.
      }
    }
  }
}
