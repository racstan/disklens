// Builds a Snapshot's SQLite index from gdu's JSON as it streams in: every folder with its totals,
// files at or above the index minimum size, the marker files that say what a folder is, and the
// Culprits found. Folder ids are given in depth-first order, so a folder's whole subtree is the id
// range [id, last_id]: subtree questions are range scans.
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { CULPRIT_KINDS, type CulpritKind, type MatchItem, markerBit } from "../culprits/kinds.js";
import type { ChangeLogPosition } from "../changelog/types.js";
import type { GduEntry, GduJsonHandlers, GduMeta } from "./parse.js";

export const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE dirs (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER,
  last_id INTEGER NOT NULL,
  depth INTEGER NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  dsize INTEGER NOT NULL,
  asize INTEGER NOT NULL,
  items INTEGER NOT NULL,
  mtime INTEGER NOT NULL,
  files_mtime INTEGER NOT NULL,
  markers INTEGER NOT NULL,
  -- Bytes of online-only cloud files (OneDrive placeholders) under it, left out of dsize.
  cloud INTEGER NOT NULL
);
CREATE TABLE files (
  id INTEGER PRIMARY KEY,
  dir_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  dsize INTEGER NOT NULL,
  asize INTEGER NOT NULL,
  mtime INTEGER NOT NULL
);
CREATE TABLE culprits (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  dir_id INTEGER,
  file_id INTEGER,
  path TEXT NOT NULL,
  dsize INTEGER NOT NULL,
  asize INTEGER NOT NULL,
  mtime INTEGER NOT NULL,
  project_path TEXT,
  project_changed INTEGER
);
`;

const INDEXES = `
CREATE INDEX dirs_parent ON dirs(parent_id);
CREATE INDEX dirs_path ON dirs(path COLLATE NOCASE);
CREATE INDEX dirs_dsize ON dirs(dsize);
CREATE INDEX dirs_asize ON dirs(asize);
CREATE INDEX files_dsize ON files(dsize);
CREATE INDEX files_asize ON files(asize);
CREATE INDEX files_dir ON files(dir_id);
CREATE INDEX culprits_kind ON culprits(kind);
`;

interface Frame {
  id: number;
  parentId: number | null;
  depth: number;
  name: string;
  path: string;
  dsize: number;
  asize: number;
  items: number;
  mtime: number;
  filesMtime: number;
  markers: number;
  cloud: number;
}

export interface BuildOptions {
  root: string;
  /** Where to write the index; ":memory:" keeps it in memory. */
  dbPath: string;
  indexMinFileSize: number;
  /** The platform gdu ran on (default: this one). */
  platform?: string;
}

export interface FinishInfo {
  startedAt: number;
  finishedAt: number;
  unreadable: string[];
  /** When more folders were unreadable than `unreadable` lists (a quick Rescan carries the count over). */
  unreadableCount?: number;
  ignoredFolders: string[];
  platform?: string;
  /** Where the drive's change log stood when the Scan started, for the next quick Rescan. */
  changeLog?: ChangeLogPosition;
  /** Set for a quick Rescan: how many paths it read or walked again. */
  quick?: { changes: number; walked: number };
}

export interface BuildSummary {
  dirs: number;
  indexedFiles: number;
  items: number;
  culprits: number;
  dsize: number;
  asize: number;
}

export class SnapshotBuilder implements GduJsonHandlers {
  readonly db: DatabaseSync;
  private readonly stack: Frame[] = [];
  private readonly filesMtime: number[] = [0];
  private nextId = 1;
  private indexedFiles = 0;
  private sep = "/";
  private gduVersion = "";
  private rootFrame?: Frame;
  private readonly windows: boolean;
  private readonly insertDir;
  private readonly insertFile;

  private readonly options: BuildOptions;

  constructor(options: BuildOptions) {
    this.options = options;
    this.db = new DatabaseSync(options.dbPath);
    this.db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA temp_store = MEMORY;");
    this.db.exec(SCHEMA);
    this.db.exec("BEGIN");
    this.insertDir = this.db.prepare("INSERT INTO dirs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)");
    this.windows = (options.platform ?? process.platform) === "win32";
    this.insertFile = this.db.prepare("INSERT INTO files (dir_id, name, dsize, asize, mtime) VALUES (?,?,?,?,?)");
  }

  meta(meta: GduMeta): void {
    this.gduVersion = meta.progver ?? "";
  }

  dirStart(entry: GduEntry): void {
    const parent = this.stack.at(-1);
    let path: string;
    if (parent) {
      path = parent.path.endsWith(this.sep) ? parent.path + entry.name : parent.path + this.sep + entry.name;
      if (entry.name === ".git") parent.markers |= markerBit(".git");
    } else {
      // The top folder's name is the full path gdu was given.
      path = entry.name;
      this.sep = path.includes("\\") && !path.includes("/") ? "\\" : "/";
    }
    const frame: Frame = {
      id: this.nextId++,
      parentId: parent?.id ?? null,
      depth: this.stack.length,
      name: entry.name,
      path,
      dsize: entry.dsize ?? 0,
      asize: entry.asize ?? 0,
      items: entry.items ?? 1,
      mtime: entry.mtime ?? 0,
      filesMtime: 0,
      markers: 0,
      cloud: 0,
    };
    this.stack.push(frame);
    this.rootFrame ??= frame;
  }

  file(entry: GduEntry): void {
    const dir = this.stack.at(-1);
    if (!dir) return;
    const mtime = entry.mtime ?? 0;
    if (mtime > dir.filesMtime) dir.filesMtime = mtime;
    const bit = markerBit(entry.name);
    if (bit) dir.markers |= bit;
    let dsize = entry.dsize ?? 0;
    const asize = entry.asize ?? 0;
    if (this.windows && asize === 0 && dsize > 0) {
      // An online-only cloud file (OneDrive placeholder). On Windows gdu reports a file's disk usage as
      // its full size and zeroes the apparent size of these, but they take no space on this disk.
      dir.cloud += dsize;
      dsize = 0;
    }
    if (Math.max(dsize, asize) >= this.options.indexMinFileSize) {
      this.insertFile.run(dir.id, entry.name, dsize, asize, mtime);
      this.indexedFiles++;
    }
  }

  dirEnd(): void {
    const f = this.stack.pop();
    if (!f) return;
    this.filesMtime[f.id] = f.filesMtime;
    const parent = this.stack.at(-1);
    if (parent) parent.cloud += f.cloud;
    const dsize = Math.max(0, f.dsize - f.cloud);
    this.insertDir.run(f.id, f.parentId, this.nextId - 1, f.depth, f.name, f.path, dsize, f.asize, f.items, f.mtime, f.filesMtime, f.markers, f.cloud);
  }

  /** Adds indexes, finds Culprits and writes the meta table. The database stays open. */
  finish(info: FinishInfo): BuildSummary {
    const root = this.rootFrame;
    if (!root || this.stack.length > 0) throw new Error("The Scan produced no complete folder tree.");
    const rootDsize = Math.max(0, root.dsize - root.cloud);
    this.db.exec(INDEXES);
    const culprits = findCulprits(this.db, this.filesMtime);
    const summary: BuildSummary = {
      dirs: this.nextId - 1,
      indexedFiles: this.indexedFiles,
      items: root.items,
      culprits,
      dsize: rootDsize,
      asize: root.asize,
    };
    const meta: Record<string, string | number> = {
      schema: SCHEMA_VERSION,
      root: this.options.root,
      gduPath: root.path,
      startedAt: info.startedAt,
      finishedAt: info.finishedAt,
      gduVersion: this.gduVersion,
      indexMinFileSize: this.options.indexMinFileSize,
      ignoredFolders: JSON.stringify(info.ignoredFolders),
      unreadableCount: Math.max(info.unreadableCount ?? 0, info.unreadable.length),
      unreadableSample: JSON.stringify(info.unreadable.slice(0, 50)),
      platform: this.options.platform ?? process.platform,
      cloud: root.cloud,
      dirs: summary.dirs,
      indexedFiles: summary.indexedFiles,
      items: summary.items,
      culprits: summary.culprits,
      dsize: summary.dsize,
      asize: summary.asize,
    };
    if (info.changeLog) meta.changeLog = JSON.stringify(info.changeLog);
    if (info.quick) meta.quick = JSON.stringify(info.quick);
    const insert = this.db.prepare("INSERT INTO meta VALUES (?, ?)");
    for (const [key, value] of Object.entries(meta)) insert.run(key, String(value));
    this.db.exec("COMMIT");
    this.db.exec("ANALYZE");
    return summary;
  }

  /** Abandons a failed build. */
  abort(): void {
    try {
      this.db.exec("ROLLBACK");
    } catch {
      // No transaction open.
    }
    this.db.close();
  }
}

/** A max-segment-tree over folder ids, for "newest file in this id range" in O(log n). */
class RangeMax {
  private readonly size: number;
  private readonly tree: Float64Array;
  constructor(values: number[]) {
    let size = 1;
    while (size < values.length) size <<= 1;
    this.size = size;
    this.tree = new Float64Array(2 * size);
    for (let i = 0; i < values.length; i++) this.tree[size + i] = values[i] ?? 0;
    for (let i = size - 1; i >= 1; i--) this.tree[i] = Math.max(this.tree[2 * i]!, this.tree[2 * i + 1]!);
  }
  /** Max over [lo, hi], inclusive. 0 for an empty range. */
  max(lo: number, hi: number): number {
    let best = 0;
    let l = lo + this.size;
    let r = hi + this.size + 1;
    while (l < r) {
      if (l & 1) best = Math.max(best, this.tree[l++]!);
      if (r & 1) best = Math.max(best, this.tree[--r]!);
      l >>= 1;
      r >>= 1;
    }
    return best;
  }
}

interface DirRow {
  id: number;
  last_id: number;
  depth: number;
  cloud: number;
  name: string;
  path: string;
  markers: number;
  pmarkers: number | null;
  pname: string | null;
  dsize: number;
  asize: number;
  mtime: number;
}

interface Ancestor {
  id: number;
  last_id: number;
  path: string;
  markers: number;
}

const GIT = markerBit(".git");
const DIR_KINDS = CULPRIT_KINDS.filter((k) => k.appliesTo === "dir" && !k.overlay);
const OVERLAY_KINDS = CULPRIT_KINDS.filter((k) => k.overlay);
const FILE_KINDS = CULPRIT_KINDS.filter((k) => k.appliesTo === "file");

function lowerPath(path: string): string {
  return path.toLowerCase().replace(/\\/g, "/");
}

/**
 * Finds the Culprits in a freshly loaded index. The outermost match wins: nothing inside a Culprit
 * is a Culprit of its own. For kinds inside a project, records when the project last changed outside
 * the Culprit (the newest file mtime in the project's subtree, the Culprit's subtree left out); the
 * project is the nearest folder above holding a .git, or else the folder holding the Culprit.
 */
function findCulprits(db: DatabaseSync, filesMtime: number[]): number {
  const range = new RangeMax(filesMtime);
  const insert = db.prepare(
    "INSERT INTO culprits (kind, dir_id, file_id, path, dsize, asize, mtime, project_path, project_changed) VALUES (?,?,?,?,?,?,?,?,?)",
  );
  // Statements are held in variables and touched after their loops: on Node 22.13 an iterator doesn't
  // keep its statement alive, and a collected statement ends the loop with "statement has been finalized".
  const dirStatement = db.prepare(
    `SELECT d.id, d.last_id, d.depth, d.cloud, d.name, d.path, d.markers, p.markers AS pmarkers, p.name AS pname, d.dsize, d.asize, d.mtime
     FROM dirs d LEFT JOIN dirs p ON p.id = d.parent_id ORDER BY d.id`,
  );
  const rows = dirStatement.iterate() as Iterable<DirRow>;
  const stack: Ancestor[] = [];
  let skipUntil = 0;
  let count = 0;
  const intervals: Array<[number, number]> = [];
  for (const row of rows) {
    while (stack.length > 0 && stack.at(-1)!.last_id < row.id) stack.pop();
    if (row.id > skipUntil) {
      const item: MatchItem = {
        name: row.name.toLowerCase(),
        lpath: lowerPath(row.path),
        markers: row.markers,
        parentMarkers: row.pmarkers ?? 0,
        parentName: (row.pname ?? "").toLowerCase(),
        cloud: row.cloud,
        isRoot: row.depth === 0,
      };
      // Overlay kinds describe a folder without hiding the Culprits inside it. Their size is the
      // cloud bytes, which aren't on this disk: no Disk usage, and that much Apparent size.
      const overlay = OVERLAY_KINDS.find((k) => k.match(item));
      if (overlay) {
        insert.run(overlay.id, row.id, null, row.path, 0, row.cloud, row.mtime, null, null);
        count++;
      }
      const kind = DIR_KINDS.find((k) => k.match(item));
      if (kind) {
        const project = kind.inProject ? projectOf(stack, kind) : undefined;
        let changed: number | null = null;
        if (project) {
          const newest = Math.max(range.max(project.id, row.id - 1), range.max(row.last_id + 1, project.last_id));
          changed = newest > 0 ? newest : null;
        }
        insert.run(kind.id, row.id, null, row.path, row.dsize, row.asize, row.mtime, project?.path ?? null, changed);
        intervals.push([row.id, row.last_id]);
        skipUntil = row.last_id;
        count++;
      }
    }
    stack.push({ id: row.id, last_id: row.last_id, path: row.path, markers: row.markers });
  }
  keepAlive(dirStatement);

  if (FILE_KINDS.length > 0) {
    const fileStatement = db.prepare(
      "SELECT f.id, f.dir_id, f.name, d.path AS dpath, d.name AS dname, d.markers AS dmarkers, f.dsize, f.asize, f.mtime FROM files f JOIN dirs d ON d.id = f.dir_id",
    );
    const files = fileStatement.iterate() as Iterable<{ id: number; dir_id: number; name: string; dpath: string; dname: string; dmarkers: number; dsize: number; asize: number; mtime: number }>;
    for (const f of files) {
      if (insideAny(intervals, f.dir_id)) continue;
      const path = f.dpath.endsWith("\\") || f.dpath.endsWith("/") ? f.dpath + f.name : f.dpath + (f.dpath.includes("\\") ? "\\" : "/") + f.name;
      const item = { name: f.name.toLowerCase(), lpath: lowerPath(path), markers: 0, parentMarkers: f.dmarkers, parentName: f.dname.toLowerCase() };
      const kind = FILE_KINDS.find((k) => k.match(item));
      if (!kind) continue;
      insert.run(kind.id, null, f.id, path, f.dsize, f.asize, f.mtime, null, null);
      count++;
    }
    keepAlive(fileStatement);
  }
  return count;
}

function keepAlive(statement: StatementSync): void {
  if (!statement.sourceSQL) throw new Error("unreachable");
}

function projectOf(stack: Ancestor[], kind: CulpritKind): Ancestor | undefined {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i]!.markers & GIT) return stack[i];
  }
  // No git repository above: the folder holding the Culprit (or the one above .claude for worktrees).
  const up = kind.id === "agent-worktrees" ? 2 : 1;
  return stack[stack.length - up] ?? stack.at(-1);
}

function insideAny(intervals: Array<[number, number]>, id: number): boolean {
  // Intervals are sorted by start and never overlap.
  let lo = 0;
  let hi = intervals.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [start, end] = intervals[mid]!;
    if (id < start) hi = mid - 1;
    else if (id > end) lo = mid + 1;
    else return true;
  }
  return false;
}
