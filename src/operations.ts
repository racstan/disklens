// The seven operations the CLI and the MCP server share, one for one: scan, scan_status, overview, list,
// culprits, largest and growth. Each takes plain options and returns the plain object that the MCP tool
// returns and `disklens <command> --json` prints, so the two can't drift apart. Read-only: nothing here
// deletes anything.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type Config, loadConfig } from "./config.js";
import { readScanLock, type ScanLockInfo } from "./gdu/scan.js";
import {
  ageText,
  type CulpritsResult,
  culprits,
  type Entry,
  type GrowthResult,
  growth,
  isUnder,
  type LargestResult,
  largest,
  type ListResult,
  list,
  listDrives,
  NoSnapshotError,
  type Overview,
  type OverviewWithoutRoot,
  overview,
  type QueryContext,
  type SnapshotAge,
} from "./queries.js";
import { elevatedReader } from "./changelog/elevate.js";
import { changeLogSupported } from "./changelog/index.js";
import { driveForRoot } from "./drives.js";
import { normalizeRoot } from "./roots.js";
import { RootNotFoundError, type ScanProgress, type ScanResult, scan } from "./scan.js";
import { type Snapshot, SnapshotStore } from "./snapshot/store.js";

export interface ScanJob {
  root: string;
  /**
   * queued: waits for an earlier Scan started with it (all drives); running; done; failed;
   * idle: no Scan of it was started here or is running anywhere (see snapshot for its newest).
   */
  status: "queued" | "running" | "done" | "failed" | "idle";
  /** While running: "scanning" (gdu walks, no count yet) or "indexing" (its result is being read). */
  phase?: ScanProgress["phase"];
  startedAt?: string;
  elapsedMs?: number;
  /** Items read into the index so far (or in all, when done). */
  items?: number;
  /** The previous Snapshot's item count, as an estimate of the total. */
  expectedItems?: number;
  /** Folders gdu couldn't read (done only). */
  unreadable?: number;
  error?: string;
  /** Another program (the CLI, the Dashboard) runs this Scan; its progress isn't visible from here. */
  otherProcess?: number;
  /** Done, with quick Rescans on: whether it was one, or why it was a full Scan. */
  quick?: ScanResult["quick"];
  /** The Root's newest Snapshot: the new one when done, else the one answers come from meanwhile. */
  snapshot?: SnapshotAge;
}

export interface ScansResult {
  scans: ScanJob[];
  /** All-drives only: network drives left out, because scanning them is slow and can double-count. */
  skipped?: Array<{ mount: string; reason: string }>;
}

export interface ScanRequest {
  path?: string;
  allDrives?: boolean;
}

export type TreeEntry = Entry & { children?: TreeEntry[] };
export type ListTreeResult = Omit<ListResult, "entries"> & { depth: number; entries: TreeEntry[] };

/** Without a path: one answer per scanned Root (Roots inside another scanned Root are left out). */
export interface PerRoot<T> {
  roots: T[];
}

export interface DiskLensOptions {
  store?: SnapshotStore;
  dataDir?: string;
  /** For tests: stands in for the real Scan. */
  scanner?: typeof scan;
  now?: () => number;
  /**
   * Whether a quick Rescan may show a UAC prompt on Windows (default true). The MCP server says no: an
   * Agent's Scan shouldn't stop at a prompt, so there quick Rescans use only the scheduled task.
   */
  adminPrompts?: boolean;
}

interface LiveJob {
  job: ScanJob;
  started?: number;
  done: Promise<void>;
}

export class DiskLens {
  readonly store: SnapshotStore;
  private readonly scanner: typeof scan;
  private readonly now: () => number;
  private readonly adminPrompts: boolean;
  private readonly jobs = new Map<string, LiveJob>();
  private queue: Promise<void> = Promise.resolve();

  constructor(options: DiskLensOptions = {}) {
    this.store = options.store ?? new SnapshotStore(options.dataDir);
    this.scanner = options.scanner ?? scan;
    this.now = options.now ?? Date.now;
    this.adminPrompts = options.adminPrompts ?? true;
  }

  get dataDir(): string {
    return this.store.dataDir;
  }

  config(): Config {
    return loadConfig(this.dataDir);
  }

  private ctx(): QueryContext {
    return { store: this.store, config: this.config(), now: this.now() };
  }

  private age(snapshot: Snapshot | undefined): SnapshotAge | undefined {
    if (!snapshot) return undefined;
    const ageMs = Math.max(0, this.now() - snapshot.meta.takenAt);
    return { root: snapshot.meta.root, takenAt: new Date(snapshot.meta.takenAt).toISOString(), ageMs, age: ageText(ageMs) };
  }

  // ---- scan ----

  /** The network drives an all-drives request leaves out. */
  private skippedDrives(request: ScanRequest): ScansResult["skipped"] {
    if (!request.allDrives) return undefined;
    const skipped = listDrives()
      .filter((d) => d.kind === "network")
      .map((d) => ({ mount: d.mount, reason: d.note ?? "Network drive" }));
    return skipped.length > 0 ? skipped : undefined;
  }

  /** The Roots a request covers: one folder, or every drive. */
  scanRoots(request: ScanRequest): string[] {
    if (request.allDrives) return listDrives().filter((d) => d.kind !== "network").map((d) => d.mount);
    if (!request.path) throw new Error("Give a folder or drive to scan, or ask for all drives.");
    const root = normalizeRoot(request.path);
    let isDir = false;
    try {
      isDir = statSync(root).isDirectory();
    } catch {
      throw new RootNotFoundError(`There is no folder at ${root}.`);
    }
    if (!isDir) throw new RootNotFoundError(`${root} is a file, not a folder.`);
    return [root];
  }

  /**
   * Starts Scans and returns at once with their status; `done` settles when every one has finished.
   * Scans started together run one after another. A Root already being scanned isn't started again.
   */
  startScans(request: ScanRequest, onProgress?: (progress: ScanProgress) => void): ScansResult & { done: Promise<void> } {
    const roots = this.scanRoots(request);
    const waits: Promise<void>[] = [];
    for (const root of roots) {
      const key = root.toLowerCase();
      const existing = this.jobs.get(key);
      if (existing && (existing.job.status === "queued" || existing.job.status === "running")) {
        waits.push(existing.done);
        continue;
      }
      const other = readScanLock(this.dataDir, root);
      if (other) {
        this.jobs.set(key, { job: this.otherJob(other), done: Promise.resolve() });
        continue;
      }
      const live: LiveJob = { job: { root, status: "queued" }, done: Promise.resolve() };
      live.done = this.queue.then(() => this.runJob(live, onProgress));
      this.queue = live.done;
      this.jobs.set(key, live);
      waits.push(live.done);
    }
    const scans = roots.map((r) => this.jobOf(r));
    const skipped = this.skippedDrives(request);
    return { scans, ...(skipped && { skipped }), done: Promise.all(waits).then(() => undefined) };
  }

  private async runJob(live: LiveJob, onProgress?: (progress: ScanProgress) => void): Promise<void> {
    const job = live.job;
    live.started = this.now();
    Object.assign(job, { status: "running", phase: "scanning", startedAt: new Date(live.started).toISOString(), items: 0 });
    let result: ScanResult;
    const config = this.config();
    const quick = config.quickRescans && changeLogSupported();
    const canElevate = process.platform === "win32" && (config.quickRescansAdmin === "task" || this.adminPrompts);
    try {
      result = await this.scanner(job.root, {
        store: this.store,
        config,
        ...(quick && { quick, ...(canElevate && { elevated: elevatedReader(config.quickRescansAdmin, { dataDir: this.dataDir }) }) }),
        sequential: this.onSpinningDrive(job.root),
        onProgress: (p) => {
          Object.assign(job, { phase: p.phase, items: p.items, expectedItems: p.expectedItems });
          onProgress?.(p);
        },
      });
    } catch (error) {
      Object.assign(job, { status: "failed", error: error instanceof Error ? error.message : String(error) });
      delete job.phase;
      return;
    }
    delete job.phase;
    Object.assign(job, {
      status: "done",
      elapsedMs: result.durationMs,
      items: result.snapshot.meta.items,
      unreadable: result.unreadable,
      ...(result.quick && { quick: result.quick }),
    });
  }

  /** Whether a Root is on a spinning hard drive, where gdu's sequential mode is much faster. */
  private onSpinningDrive(root: string): boolean {
    try {
      return driveForRoot(root, listDrives())?.rotational === true;
    } catch {
      return false;
    }
  }

  private otherJob(lock: ScanLockInfo): ScanJob {
    return {
      root: lock.root,
      status: "running",
      startedAt: new Date(lock.startedAt).toISOString(),
      elapsedMs: Math.max(0, this.now() - lock.startedAt),
      otherProcess: lock.pid,
    };
  }

  private latestAge(root: string): SnapshotAge | undefined {
    try {
      return this.age(this.store.latest(root));
    } catch {
      return undefined;
    }
  }

  private jobOf(root: string): ScanJob {
    const live = this.jobs.get(root.toLowerCase());
    const job: ScanJob = live ? { ...live.job } : { root, status: "idle" };
    if (job.status === "running" && live?.started !== undefined) job.elapsedMs = this.now() - live.started;
    if (job.otherProcess !== undefined) {
      const lock = readScanLock(this.dataDir, root);
      if (!lock) {
        job.status = "idle";
        delete job.otherProcess;
      } else Object.assign(job, this.otherJob(lock));
    }
    const snapshot = this.latestAge(root);
    if (snapshot) job.snapshot = snapshot;
    return job;
  }

  /** The Scans this program started, and those other programs are running now. With a path, only that Root's. */
  scanStatus(path?: string): ScansResult {
    const roots = new Map<string, string>();
    for (const live of this.jobs.values()) roots.set(live.job.root.toLowerCase(), live.job.root);
    for (const lock of this.otherLocks()) roots.set(lock.root.toLowerCase(), lock.root);
    let wanted = [...roots.values()];
    if (path) {
      const root = normalizeRoot(path);
      wanted = [roots.get(root.toLowerCase()) ?? root];
    }
    return { scans: wanted.map((r) => this.jobOf(r)) };
  }

  private otherLocks(): ScanLockInfo[] {
    const dir = join(this.dataDir, "locks");
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return [];
    }
    const locks: ScanLockInfo[] = [];
    for (const name of names) {
      try {
        const info = JSON.parse(readFileSync(join(dir, name), "utf8")) as ScanLockInfo;
        if (info.pid !== process.pid && readScanLock(this.dataDir, info.root)) locks.push(info);
      } catch {
        // Gone or half written: not a running Scan.
      }
    }
    return locks;
  }

  // ---- forgetting Snapshots (DiskLens's own files; never the User's) ----

  private assertNoScan(root?: string): void {
    const busy = this.scanStatus().scans.filter((s) => (s.status === "running" || s.status === "queued") && (!root || s.root.toLowerCase() === root.toLowerCase()));
    if (busy.length > 0) throw new Error(`A Scan of ${busy[0]!.root} is running. Try again when it has finished.`);
  }

  /** Deletes the Snapshots of one Root, so it leaves the saved Roots. */
  forget(path: string): { root: string; forgotten: boolean; savedSize: number } {
    const root = normalizeRoot(path);
    this.assertNoScan(root);
    const forgotten = this.store.forget(root);
    return { root, forgotten, savedSize: this.store.savedSize() };
  }

  /** Deletes the Snapshots of every Root. */
  forgetAll(): { savedSize: number } {
    this.assertNoScan();
    this.store.deleteSaved();
    return { savedSize: this.store.savedSize() };
  }

  // ---- questions ----

  overview(root?: string): Overview | OverviewWithoutRoot {
    return overview(root, this.ctx());
  }

  list(path: string, options: { depth?: number; limit?: number } = {}): ListTreeResult {
    const depth = Math.max(1, Math.floor(options.depth ?? 1));
    const ctx = this.ctx();
    const top = list(path, { limit: options.limit ?? 50 }, ctx);
    const grow = (entries: Entry[], level: number): TreeEntry[] =>
      entries.map((e) => {
        if (e.type !== "folder" || level >= depth) return e;
        const inner = list(e.path, { limit: Math.min(options.limit ?? 50, 10) }, ctx);
        return { ...e, children: grow(inner.entries, level + 1) };
      });
    return { ...top, depth, entries: grow(top.entries, 1) };
  }

  /** The scanned Roots to answer for when no path is given: newest Snapshots, not inside another Root. */
  private topRoots(): string[] {
    const roots = this.store.all().map((s) => s.meta.root);
    if (roots.length === 0) throw new NoSnapshotError("There are no Snapshots yet. Scan a folder or drive first.");
    return roots.filter((r) => !roots.some((o) => o !== r && isUnder(r, o))).sort();
  }

  culprits(options: { under?: string; kind?: string; staleOnly?: boolean; limit?: number } = {}): CulpritsResult | PerRoot<CulpritsResult> {
    const opts = { kind: options.kind, staleOnly: options.staleOnly, limit: options.limit };
    if (options.under) return culprits(options.under, opts, this.ctx());
    const ctx = this.ctx();
    return { roots: this.topRoots().map((r) => culprits(r, opts, ctx)) };
  }

  largest(options: { under?: string; type?: "files" | "folders"; limit?: number; maxDepth?: number } = {}): LargestResult | PerRoot<LargestResult> {
    const opts = { type: options.type, limit: options.limit, maxDepth: options.maxDepth };
    if (options.under) return largest(options.under, opts, this.ctx());
    const ctx = this.ctx();
    return { roots: this.topRoots().map((r) => largest(r, opts, ctx)) };
  }

  growth(path: string, options: { limit?: number } = {}): GrowthResult {
    return growth(path, options, this.ctx());
  }
}
