// The questions DiskLens answers from Snapshots: overview, list, culprits, largest and growth. These
// are what the CLI, MCP server and Dashboard will call. Every answer carries its Snapshot's age.
import { execFileSync } from "node:child_process";
import { statfsSync } from "node:fs";
import { type Config, loadConfig } from "./config.js";
import { CULPRIT_KINDS, type CulpritGroup, findKind } from "./culprits/kinds.js";
import { type DriveKind, detectDrives } from "./drives.js";
import { normalizeRoot } from "./roots.js";
import { type Snapshot, SnapshotStore } from "./snapshot/store.js";

export interface QueryContext {
  store?: SnapshotStore;
  config?: Config;
  /** The time "now", for Snapshot ages (ms since the epoch). */
  now?: number;
}

export interface SnapshotAge {
  root: string;
  takenAt: string;
  ageMs: number;
  /** Such as "3 hours ago". */
  age: string;
}

export class NoSnapshotError extends Error {
  override name = "NoSnapshotError";
}

export class PathNotInSnapshotError extends Error {
  override name = "PathNotInSnapshotError";
}

interface Resolved {
  store: SnapshotStore;
  config: Config;
  now: number;
  snapshot: Snapshot;
  /** The column for the chosen size type. */
  col: "dsize" | "asize";
}

function context(ctx: QueryContext): { store: SnapshotStore; config: Config; now: number } {
  const store = ctx.store ?? new SnapshotStore();
  return { store, config: ctx.config ?? loadConfig(store.dataDir), now: ctx.now ?? Date.now() };
}

/** Whether a path is the Root itself or inside it (case-insensitive). */
export function isUnder(path: string, root: string): boolean {
  const p = path.toLowerCase();
  const r = root.toLowerCase();
  if (p === r) return true;
  return p.startsWith(/[\\/]$/.test(r) ? r : r + (r.includes("\\") ? "\\" : "/"));
}

/** The newest Snapshot covering a path: one of the path itself, or of the deepest scanned Root above it. */
export function snapshotFor(path: string, store: SnapshotStore): Snapshot | undefined {
  const target = normalizeRoot(path);
  const own = store.latest(target);
  if (own) return own;
  let best: Snapshot | undefined;
  for (const snap of store.all()) {
    if (isUnder(target, snap.meta.root) && (!best || snap.meta.root.length > best.meta.root.length)) best = snap;
  }
  return best;
}

function resolve(path: string, ctx: QueryContext): Resolved {
  const base = context(ctx);
  const snapshot = snapshotFor(path, base.store);
  if (!snapshot) throw new NoSnapshotError(`There is no Snapshot of ${normalizeRoot(path)} yet. Scan it first.`);
  return { ...base, snapshot, col: base.config.sizeType === "apparent" ? "asize" : "dsize" };
}

export function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return "just now";
  const units: Array<[number, string]> = [
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [size, name] of units) {
    if (s >= size) {
      const n = Math.floor(s / size);
      return `${n} ${name}${n === 1 ? "" : "s"} ago`;
    }
  }
  return "just now";
}

function age(snapshot: Snapshot, now: number): SnapshotAge {
  const ageMs = Math.max(0, now - snapshot.meta.takenAt);
  return { root: snapshot.meta.root, takenAt: new Date(snapshot.meta.takenAt).toISOString(), ageMs, age: ageText(ageMs) };
}

interface DirRow {
  id: number;
  last_id: number;
  depth: number;
  name: string;
  path: string;
  size: number;
  items: number;
  mtime: number;
}

function findDir(r: Resolved, path: string | undefined): DirRow {
  const target = path ? normalizeRoot(path) : r.snapshot.meta.root;
  const rows = r.snapshot.db
    .prepare(`SELECT id, last_id, depth, name, path, ${r.col} AS size, items, mtime FROM dirs WHERE path = ? COLLATE NOCASE`)
    .all(target) as unknown as DirRow[];
  const row = rows.find((d) => d.path === target) ?? rows[0];
  if (!row) throw new PathNotInSnapshotError(`${target} isn't a folder in the Snapshot of ${r.snapshot.meta.root}.`);
  return row;
}

function joinPath(dir: string, name: string): string {
  if (/[\\/]$/.test(dir)) return dir + name;
  return dir + (dir.includes("\\") ? "\\" : "/") + name;
}

const iso = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000).toISOString() : undefined);

// ---- overview ----

export interface Drive {
  mount: string;
  total: number;
  free: number;
  used: number;
  /** Network drives are slow to scan and can double-count; removable ones are USB sticks and the like. */
  kind: DriveKind;
  /** True only for a spinning hard drive (it scans faster with gdu's sequential mode). */
  rotational?: boolean;
  /** Why a drive needs care (network drives). */
  note?: string;
}

/** The computer's drives with their size and free space, and what kind each is. */
export function listDrives(platform = process.platform): Drive[] {
  const info = detectDrives(platform);
  return listDrivesRaw(platform).map((d) => ({ ...d, ...(info.get(d.mount) ?? {}) }));
}

function listDrivesRaw(platform: string): Drive[] {
  const drives: Drive[] = [];
  if (platform === "win32") {
    for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
      try {
        const s = statfsSync(`${letter}:\\`);
        const total = s.blocks * s.bsize;
        const free = s.bavail * s.bsize;
        if (total > 0) drives.push({ mount: `${letter}:\\`, total, free, used: total - free, kind: "local" });
      } catch {
        // No drive with this letter.
      }
    }
    return drives;
  }
  let out = "";
  try {
    out = execFileSync("df", ["-kP"], { encoding: "utf8" });
  } catch {
    return drives;
  }
  return parseDf(out);
}

const PSEUDO_MOUNTS = /^\/(?:dev|proc|sys|run|snap|boot\/efi|System\/Volumes\/(?!Data$))/;
const PSEUDO_FS = new Set(["tmpfs", "devtmpfs", "udev", "none", "overlay", "devfs", "map", "efivarfs"]);

/** Reads `df -kP` output, leaving out pseudo filesystems. */
export function parseDf(out: string): Drive[] {
  const drives: Drive[] = [];
  for (const line of out.split(/\r?\n/).slice(1)) {
    const m = /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\S+\s+(.+)$/.exec(line.trim());
    if (!m) continue;
    const [, fs, total, used, free, mount] = m;
    if (PSEUDO_FS.has(fs!) || fs!.startsWith("map ") || PSEUDO_MOUNTS.test(mount!)) continue;
    drives.push({ mount: mount!, total: Number(total) * 1024, used: Number(used) * 1024, free: Number(free) * 1024, kind: "local" });
  }
  return drives;
}

export interface Entry {
  name: string;
  path: string;
  type: "folder" | "file" | "other files";
  size: number;
  /** Folders: items under it. */
  items?: number;
  /** Newest change under it (ISO time). */
  modified?: string;
  /** The Culprit kind, when this entry is a Culprit. */
  culprit?: string;
}

export interface OverviewWithoutRoot {
  drives: Drive[];
  snapshots: Array<SnapshotAge & { size: number; items: number }>;
}

export interface Overview {
  snapshot: SnapshotAge;
  root: string;
  sizeType: Config["sizeType"];
  size: number;
  items: number;
  folders: number;
  /** Folders gdu couldn't read; their contents are missing. */
  unreadable: number;
  ignoredFolders: string[];
  biggest: Entry[];
  culpritKinds: CulpritKindSummary[];
}

/** Without a Root: the drives and the Snapshots on hand. With one: the Root's size, biggest folders and Culprits. */
export function overview(root?: string, ctx: QueryContext = {}): Overview | OverviewWithoutRoot {
  if (!root) {
    const { store, config, now } = context(ctx);
    return {
      drives: listDrives(),
      snapshots: store.all().map((s) => ({
        ...age(s, now),
        size: config.sizeType === "apparent" ? s.meta.asize : s.meta.dsize,
        items: s.meta.items,
      })),
    };
  }
  const r = resolve(root, ctx);
  const dir = findDir(r, root);
  const isRoot = dir.path === r.snapshot.meta.root;
  return {
    snapshot: age(r.snapshot, r.now),
    root: dir.path,
    sizeType: r.config.sizeType,
    size: dir.size,
    items: dir.items,
    folders: dir.last_id - dir.id + 1,
    unreadable: isRoot ? r.snapshot.meta.unreadableCount : r.snapshot.meta.unreadableSample.filter((p) => isUnder(p, dir.path)).length,
    ignoredFolders: r.snapshot.meta.ignoredFolders,
    biggest: childEntries(r, dir, 10),
    culpritKinds: kindSummaries(r, dir),
  };
}

// ---- list ----

function childEntries(r: Resolved, dir: DirRow, limit: number): Entry[] {
  const db = r.snapshot.db;
  const dirs = db
    .prepare(
      `SELECT d.name, d.path, d.${r.col} AS size, d.items, d.mtime, c.kind FROM dirs d LEFT JOIN culprits c ON c.dir_id = d.id
       WHERE d.parent_id = ? ORDER BY size DESC`,
    )
    .all(dir.id) as Array<{ name: string; path: string; size: number; items: number; mtime: number; kind: string | null }>;
  const files = db
    .prepare(
      `SELECT f.name, f.${r.col} AS size, f.mtime, c.kind FROM files f LEFT JOIN culprits c ON c.file_id = f.id
       WHERE f.dir_id = ? ORDER BY size DESC`,
    )
    .all(dir.id) as Array<{ name: string; size: number; mtime: number; kind: string | null }>;
  const entries: Entry[] = [
    ...dirs.map((d) => ({
      name: d.name,
      path: d.path,
      type: "folder" as const,
      size: d.size,
      items: d.items,
      modified: iso(d.mtime),
      ...(d.kind ? { culprit: d.kind } : {}),
    })),
    ...files.map((f) => ({
      name: f.name,
      path: joinPath(dir.path, f.name),
      type: "file" as const,
      size: f.size,
      modified: iso(f.mtime),
      ...(f.kind ? { culprit: f.kind } : {}),
    })),
  ];
  const known = entries.reduce((sum, e) => sum + e.size, 0);
  const rest = dir.size - known;
  if (rest > 0) {
    entries.push({ name: "(smaller files)", path: dir.path, type: "other files", size: rest });
  }
  entries.sort((a, b) => b.size - a.size);
  return entries.slice(0, limit);
}

export interface ListOptions {
  limit?: number;
}

export interface ListResult {
  snapshot: SnapshotAge;
  path: string;
  sizeType: Config["sizeType"];
  size: number;
  items: number;
  entries: Entry[];
}

/** What a folder holds, biggest first: its sub-folders, its indexed files, and the smaller files as one line. */
export function list(path: string, options: ListOptions = {}, ctx: QueryContext = {}): ListResult {
  const r = resolve(path, ctx);
  const dir = findDir(r, path);
  return {
    snapshot: age(r.snapshot, r.now),
    path: dir.path,
    sizeType: r.config.sizeType,
    size: dir.size,
    items: dir.items,
    entries: childEntries(r, dir, options.limit ?? 50),
  };
}

// ---- culprits ----

export interface CulpritKindSummary {
  id: string;
  name: string;
  group: CulpritGroup;
  count: number;
  size: number;
  staleCount: number;
  staleSize: number;
  howToFree: string;
}

export interface CulpritItem {
  kind: string;
  kindName: string;
  path: string;
  size: number;
  /** Its project has had no change outside it for longer than the stale age. */
  stale: boolean;
  /** The project folder, for kinds inside projects. */
  project?: string;
  /** When the project last changed outside the Culprit (ISO time). */
  projectChanged?: string;
  /** A command the User can run to free it. DiskLens never runs it. */
  command?: string;
}

interface CulpritRow {
  kind: string;
  path: string;
  size: number;
  project_path: string | null;
  project_changed: number | null;
}

function staleCutoff(r: Resolved): number {
  return r.snapshot.meta.takenAt / 1000 - r.config.staleAgeDays * 86400;
}

function culpritRows(r: Resolved, dir: DirRow): CulpritRow[] {
  return r.snapshot.db
    .prepare(
      `SELECT c.kind, c.path, c.${r.col} AS size, c.project_path, c.project_changed FROM culprits c
       LEFT JOIN files f ON f.id = c.file_id
       WHERE COALESCE(c.dir_id, f.dir_id) BETWEEN ? AND ? ORDER BY size DESC`,
    )
    .all(dir.id, dir.last_id) as unknown as CulpritRow[];
}

function kindSummaries(r: Resolved, dir: DirRow, rows = culpritRows(r, dir)): CulpritKindSummary[] {
  const cutoff = staleCutoff(r);
  const byKind = new Map<string, CulpritKindSummary>();
  for (const row of rows) {
    const kind = findKind(row.kind);
    if (!kind) continue;
    let s = byKind.get(kind.id);
    if (!s) {
      s = { id: kind.id, name: kind.name, group: kind.group, count: 0, size: 0, staleCount: 0, staleSize: 0, howToFree: kind.howToFree };
      byKind.set(kind.id, s);
    }
    s.count++;
    s.size += row.size;
    if (row.project_changed !== null && row.project_changed < cutoff) {
      s.staleCount++;
      s.staleSize += row.size;
    }
  }
  return [...byKind.values()].sort((a, b) => b.size - a.size);
}

export interface CulpritsOptions {
  /** Only this Culprit kind (its id, such as "node-modules"). */
  kind?: string;
  staleOnly?: boolean;
  limit?: number;
}

export interface CulpritsResult {
  snapshot: SnapshotAge;
  path: string;
  sizeType: Config["sizeType"];
  staleAgeDays: number;
  size: number;
  kinds: CulpritKindSummary[];
  items: CulpritItem[];
}

/** The Culprits under a path, added up per kind, and the biggest ones with their Stale marks. */
export function culprits(path: string, options: CulpritsOptions = {}, ctx: QueryContext = {}): CulpritsResult {
  if (options.kind && !findKind(options.kind)) {
    throw new Error(`There is no Culprit kind "${options.kind}". Known kinds: ${CULPRIT_KINDS.map((k) => k.id).join(", ")}.`);
  }
  const r = resolve(path, ctx);
  const dir = findDir(r, path);
  const cutoff = staleCutoff(r);
  const all = culpritRows(r, dir);
  const kinds = kindSummaries(r, dir, all);
  const items: CulpritItem[] = [];
  for (const row of all) {
    if (options.kind && row.kind !== options.kind) continue;
    const stale = row.project_changed !== null && row.project_changed < cutoff;
    if (options.staleOnly && !stale) continue;
    const kind = findKind(row.kind)!;
    const project = row.project_path ?? undefined;
    items.push({
      kind: kind.id,
      kindName: kind.name,
      path: row.path,
      size: row.size,
      stale,
      ...(project ? { project } : {}),
      ...(row.project_changed ? { projectChanged: iso(row.project_changed) } : {}),
      ...(kind.command ? { command: kind.command({ path: row.path, project, platform: r.snapshot.meta.platform }) } : {}),
    });
    if (items.length >= (options.limit ?? 100)) break;
  }
  return {
    snapshot: age(r.snapshot, r.now),
    path: dir.path,
    sizeType: r.config.sizeType,
    staleAgeDays: r.config.staleAgeDays,
    size: kinds.reduce((sum, k) => sum + k.size, 0),
    kinds,
    items,
  };
}

// ---- largest ----

export interface LargestOptions {
  /** "files" (default): the biggest indexed files. "folders": the biggest folders up to maxDepth levels down. */
  type?: "files" | "folders";
  limit?: number;
  /** For folders: how many levels below the path to look (default 3). */
  maxDepth?: number;
}

export interface LargestResult {
  snapshot: SnapshotAge;
  path: string;
  sizeType: Config["sizeType"];
  type: "files" | "folders";
  /** Files smaller than this aren't in the index. */
  indexMinFileSize: number;
  entries: Entry[];
}

/** The biggest files (or folders) anywhere under a path. */
export function largest(path: string, options: LargestOptions = {}, ctx: QueryContext = {}): LargestResult {
  const r = resolve(path, ctx);
  const dir = findDir(r, path);
  const type = options.type ?? "files";
  const limit = options.limit ?? 20;
  let entries: Entry[];
  if (type === "files") {
    const rows = r.snapshot.db
      .prepare(
        `SELECT f.name, d.path AS dir, f.${r.col} AS size, f.mtime, c.kind FROM files f JOIN dirs d ON d.id = f.dir_id
         LEFT JOIN culprits c ON c.file_id = f.id
         WHERE f.dir_id BETWEEN ? AND ? ORDER BY f.${r.col} DESC LIMIT ?`,
      )
      .all(dir.id, dir.last_id, limit) as Array<{ name: string; dir: string; size: number; mtime: number; kind: string | null }>;
    entries = rows.map((f) => ({
      name: f.name,
      path: joinPath(f.dir, f.name),
      type: "file",
      size: f.size,
      modified: iso(f.mtime),
      ...(f.kind ? { culprit: f.kind } : {}),
    }));
  } else {
    const rows = r.snapshot.db
      .prepare(
        `SELECT d.name, d.path, d.${r.col} AS size, d.items, d.mtime, c.kind FROM dirs d LEFT JOIN culprits c ON c.dir_id = d.id
         WHERE d.id BETWEEN ? AND ? AND d.depth BETWEEN ? AND ? ORDER BY d.${r.col} DESC LIMIT ?`,
      )
      .all(dir.id + 1, dir.last_id, dir.depth + 1, dir.depth + (options.maxDepth ?? 3), limit) as Array<{
      name: string;
      path: string;
      size: number;
      items: number;
      mtime: number;
      kind: string | null;
    }>;
    entries = rows.map((d) => ({
      name: d.name,
      path: d.path,
      type: "folder",
      size: d.size,
      items: d.items,
      modified: iso(d.mtime),
      ...(d.kind ? { culprit: d.kind } : {}),
    }));
  }
  return {
    snapshot: age(r.snapshot, r.now),
    path: dir.path,
    sizeType: r.config.sizeType,
    type,
    indexMinFileSize: r.snapshot.meta.indexMinFileSize,
    entries,
  };
}

// ---- growth ----

export interface GrowthEntry {
  name: string;
  path: string;
  before: number;
  after: number;
  change: number;
  status: "grew" | "shrank" | "new" | "gone" | "same";
}

export interface GrowthResult {
  snapshot: SnapshotAge;
  previous: SnapshotAge;
  path: string;
  sizeType: Config["sizeType"];
  before: number;
  after: number;
  change: number;
  /** The path's sub-folders, biggest change first. */
  entries: GrowthEntry[];
}

export class NoGrowthError extends Error {
  override name = "NoGrowthError";
}

/** How much a folder and each of its sub-folders grew or shrank between the latest Snapshot and the one before. */
export function growth(path: string, options: { limit?: number } = {}, ctx: QueryContext = {}): GrowthResult {
  const r = resolve(path, ctx);
  const root = r.snapshot.meta.root;
  const prev = r.store.previous(root);
  if (!prev) {
    const why = r.config.keepSnapshots
      ? `There is only one Snapshot of ${root}. Scan it again later to see Growth.`
      : "Keep Snapshots is off, so there is no earlier Snapshot to compare with.";
    throw new NoGrowthError(why);
  }
  const now = findDir(r, path);
  const prevResolved: Resolved = { ...r, snapshot: prev };
  let before: DirRow | undefined;
  try {
    before = findDir(prevResolved, now.path);
  } catch (error) {
    if (!(error instanceof PathNotInSnapshotError)) throw error;
  }
  const children = (res: Resolved, id: number | undefined) =>
    id === undefined
      ? []
      : (res.snapshot.db.prepare(`SELECT name, path, ${r.col} AS size FROM dirs WHERE parent_id = ?`).all(id) as Array<{
          name: string;
          path: string;
          size: number;
        }>);
  const map = new Map<string, GrowthEntry>();
  for (const c of children(r, now.id)) {
    map.set(c.path.toLowerCase(), { name: c.name, path: c.path, before: 0, after: c.size, change: c.size, status: "new" });
  }
  for (const c of children(prevResolved, before?.id)) {
    const e = map.get(c.path.toLowerCase());
    if (e) {
      e.before = c.size;
      e.change = e.after - c.size;
      e.status = e.change > 0 ? "grew" : e.change < 0 ? "shrank" : "same";
    } else {
      map.set(c.path.toLowerCase(), { name: c.name, path: c.path, before: c.size, after: 0, change: -c.size, status: "gone" });
    }
  }
  const entries = [...map.values()]
    .filter((e) => e.status !== "same")
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, options.limit ?? 20);
  const beforeSize = before?.size ?? 0;
  return {
    snapshot: age(r.snapshot, r.now),
    previous: age(prev, r.now),
    path: now.path,
    sizeType: r.config.sizeType,
    before: beforeSize,
    after: now.size,
    change: now.size - beforeSize,
    entries,
  };
}

// ---- tree (the Dashboard's tree table) ----

export interface TreeCulprit {
  kind: string;
  kindName: string;
  group: CulpritGroup;
  stale: boolean;
  /** A command the User can run to free it. DiskLens never runs it. */
  command?: string;
}

export interface TreeRow {
  name: string;
  path: string;
  type: Entry["type"];
  size: number;
  /** Folders: files and folders anywhere under it (gdu's counts; small files included). */
  files?: number;
  folders?: number;
  modified?: string;
  culprit?: TreeCulprit;
}

export interface ChildrenResult {
  snapshot: SnapshotAge;
  path: string;
  sizeType: Config["sizeType"];
  size: number;
  files: number;
  folders: number;
  /** Every sub-folder and indexed file, biggest first, then the smaller files as one row. */
  entries: TreeRow[];
  /** Rows left out past the limit. */
  more: number;
}

interface CulpritJoin {
  kind: string | null;
  project_path: string | null;
  project_changed: number | null;
}

/** What a folder holds, for the tree table: like list, with file and folder counts and Culprit details. */
export function children(path: string, options: { limit?: number } = {}, ctx: QueryContext = {}): ChildrenResult {
  const r = resolve(path, ctx);
  const dir = findDir(r, path);
  const cutoff = staleCutoff(r);
  const platform = r.snapshot.meta.platform;
  const culpritOf = (row: CulpritJoin, itemPath: string): TreeCulprit | undefined => {
    const kind = row.kind ? findKind(row.kind) : undefined;
    if (!kind) return undefined;
    const project = row.project_path ?? undefined;
    return {
      kind: kind.id,
      kindName: kind.name,
      group: kind.group,
      stale: row.project_changed !== null && row.project_changed < cutoff,
      ...(kind.command ? { command: kind.command({ path: itemPath, project, platform }) } : {}),
    };
  };
  const db = r.snapshot.db;
  const dirRows = db
    .prepare(
      `SELECT d.id, d.last_id, d.name, d.path, d.${r.col} AS size, d.items, d.mtime, c.kind, c.project_path, c.project_changed
       FROM dirs d LEFT JOIN culprits c ON c.dir_id = d.id WHERE d.parent_id = ?`,
    )
    .all(dir.id) as unknown as Array<CulpritJoin & { id: number; last_id: number; name: string; path: string; size: number; items: number; mtime: number }>;
  const fileRows = db
    .prepare(
      `SELECT f.id, f.name, f.${r.col} AS size, f.mtime, c.kind, c.project_path, c.project_changed
       FROM files f LEFT JOIN culprits c ON c.file_id = f.id WHERE f.dir_id = ?`,
    )
    .all(dir.id) as unknown as Array<CulpritJoin & { id: number; name: string; size: number; mtime: number }>;
  // A folder can carry an overlay Culprit (cloud files) and a real one; the real one wins.
  const rows = new Map<string, TreeRow>();
  for (const d of dirRows) {
    const culprit = culpritOf(d, d.path);
    const seen = rows.get(`d${d.id}`);
    if (seen) {
      if (culprit && !findKind(culprit.kind)?.overlay) seen.culprit = culprit;
      continue;
    }
    const folders = d.last_id - d.id;
    rows.set(`d${d.id}`, {
      name: d.name,
      path: d.path,
      type: "folder",
      size: d.size,
      files: Math.max(0, d.items - folders - 1),
      folders,
      ...(d.mtime ? { modified: iso(d.mtime) } : {}),
      ...(culprit ? { culprit } : {}),
    });
  }
  for (const f of fileRows) {
    if (rows.has(`f${f.id}`)) continue;
    const filePath = joinPath(dir.path, f.name);
    const culprit = culpritOf(f, filePath);
    rows.set(`f${f.id}`, {
      name: f.name,
      path: filePath,
      type: "file",
      size: f.size,
      ...(f.mtime ? { modified: iso(f.mtime) } : {}),
      ...(culprit ? { culprit } : {}),
    });
  }
  const entries = [...rows.values()].sort((a, b) => b.size - a.size);
  const known = entries.reduce((sum, e) => sum + e.size, 0);
  const folders = dir.last_id - dir.id;
  const files = Math.max(0, dir.items - folders - 1);
  const indexedFiles = fileRows.length;
  const directFiles = files - entries.reduce((sum, e) => sum + (e.files ?? 0), 0);
  if (dir.size - known > 0) {
    entries.push({ name: "(smaller files)", path: dir.path, type: "other files", size: dir.size - known, files: Math.max(0, directFiles - indexedFiles) });
  }
  const limit = options.limit ?? 1000;
  return {
    snapshot: age(r.snapshot, r.now),
    path: dir.path,
    sizeType: r.config.sizeType,
    size: dir.size,
    files,
    folders,
    entries: entries.slice(0, limit),
    more: Math.max(0, entries.length - limit),
  };
}
