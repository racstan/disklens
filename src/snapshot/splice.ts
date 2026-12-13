// A quick Rescan's gdu JSON: the previous Snapshot's raw gdu JSON with only what the change log named
// replaced (docs/adr/0005). Changed files are read again with lstat, folders that are new, renamed into
// place or lost track of are walked again with gdu, things that are gone are dropped, and every folder
// above a change gets its totals adjusted. The result is the same JSON a full Scan would have written,
// so the Snapshot is built from it exactly as from gdu's.
//
// It reads the old JSON twice: once to find the old sizes of what changed (a folder's totals come
// before its contents, so they must be known before writing it), and once to write the new JSON.
import { createReadStream, lstatSync } from "node:fs";
import { posix, win32 } from "node:path";
import type { ChangedPath } from "../changelog/types.js";
import { runGdu } from "../gdu/scan.js";
import { isInside, normalizeRoot } from "../roots.js";
import { type GduEntry, type GduJsonHandlers, type GduMeta, GduJsonParser } from "./parse.js";

/** One step of a gdu tree, in the order gdu writes it. */
export type GduEvent = { kind: "dir"; entry: GduEntry } | { kind: "file"; entry: GduEntry } | { kind: "end" };

export type Found = { kind: "file"; entry: GduEntry } | { kind: "dir" } | null;

/** What splicing reads from the disk; the defaults use lstat and gdu, tests give their own. */
export interface SpliceDisk {
  /** A file's gdu entry (named by its basename), "dir" for a folder, or null when nothing is there. */
  look(path: string): Found;
  /** gdu's tree of a folder, its top entry named by the folder's full path, and what it couldn't read. */
  walk(dir: string): Promise<{ events: GduEvent[]; unreadable: string[] }>;
}

export interface SpliceOptions {
  root: string;
  /** The previous Snapshot's raw gdu JSON. */
  oldJson: string;
  changes: ChangedPath[];
  ignoredFolders: string[];
  platform?: NodeJS.Platform;
  disk?: SpliceDisk;
  /** The gdu binary for walks, when not the installed one. */
  gduPath?: string;
  /** Stops early. */
  signal?: AbortSignal;
}

export interface SpliceResult {
  /** Folders a gdu walk couldn't read. */
  unreadable: string[];
  /** Paths read again (files) or walked again (folders). */
  touched: number;
  walked: number;
}

interface Totals {
  asize: number;
  dsize: number;
  items: number;
  mtime: number;
}

interface Old {
  isDir: boolean;
  totals: Totals;
}

/** The new contents of a touched path: an entry, a walked subtree, or nothing. */
type Replacement = { kind: "file"; entry: GduEntry } | { kind: "tree"; events: GduEvent[] } | { kind: "none" };

/** gdu's file entry for what lstat says, the way gdu measures it on each platform. */
export function defaultDisk(platform: NodeJS.Platform = process.platform, ignoredFolders: string[] = [], gduPath?: string): SpliceDisk {
  const path = platform === "win32" ? win32 : posix;
  return {
    look(p) {
      let s: ReturnType<typeof lstatSync>;
      try {
        s = lstatSync(p);
      } catch {
        return null;
      }
      if (s.isDirectory()) return { kind: "dir" };
      // gdu reports a file's size as its disk usage on Windows, and 512-byte blocks elsewhere.
      const dsize = platform === "win32" ? s.size : s.blocks * 512;
      return { kind: "file", entry: { name: path.basename(p), asize: s.size, dsize, mtime: Math.floor(s.mtimeMs / 1000) } };
    },
    async walk(dir) {
      const run = runGdu(dir, { ignoredFolders, gduPath });
      run.done.catch(() => undefined);
      const events: GduEvent[] = [];
      const parser = new GduJsonParser({
        dirStart: (entry) => events.push({ kind: "dir", entry }),
        file: (entry) => events.push({ kind: "file", entry }),
        dirEnd: () => events.push({ kind: "end" }),
      });
      run.stdout.setEncoding("utf8");
      for await (const chunk of run.stdout as AsyncIterable<string>) parser.write(chunk);
      parser.end();
      const { unreadable } = await run.done;
      return { events, unreadable };
    },
  };
}

function totalsOf(entry: GduEntry, isDir: boolean): Totals {
  return { asize: entry.asize ?? 0, dsize: entry.dsize ?? 0, items: isDir ? (entry.items ?? 1) : 1, mtime: entry.mtime ?? 0 };
}

/**
 * Writes the new gdu JSON through `write`, in chunks. Throws when the old JSON isn't of this Root;
 * the caller then falls back to a full Scan.
 */
export interface SpliceOutput {
  /** Each entry of the new tree, in order, as gdu's JSON would give it (a Snapshot builder). */
  entries?: GduJsonHandlers;
  /** The new tree's gdu JSON text, in chunks of about 1 MB. */
  write(chunk: string): void | Promise<void>;
}

export async function splice(options: SpliceOptions, output: SpliceOutput): Promise<SpliceResult> {
  const platform = options.platform ?? process.platform;
  const path = platform === "win32" ? win32 : posix;
  const sep = platform === "win32" ? "\\" : "/";
  const fold = (p: string) => (platform === "linux" ? p : p.toLowerCase());
  const root = normalizeRoot(options.root, platform);
  const disk = options.disk ?? defaultDisk(platform, options.ignoredFolders, options.gduPath);
  const ignored = options.ignoredFolders.map((f) => normalizeRoot(f, platform));
  const isIgnored = (p: string) => ignored.some((f) => fold(f) === fold(p) || isInside(p, f, platform));
  const join = (dir: string, name: string) => (dir.endsWith(sep) ? dir + name : dir + sep + name);

  // ---- What to look at again ----
  // Every place a change had under the Root, with what the change log said about it there.
  const touch = new Map<string, { path: string; walk: boolean }>();
  for (const c of options.changes) {
    for (const p of [...c.previousPaths, c.path]) {
      const n = normalizeRoot(p, platform);
      if (!isInside(n, root, platform) || isIgnored(n)) continue;
      // A folder that is new, renamed into place or lost track of is walked again whole. A folder
      // that only changed itself keeps its contents: changes inside it have entries of their own.
      const walk = p === c.path && c.isDir && (c.created || c.renamed || c.rescan === true);
      const prev = touch.get(fold(n));
      touch.set(fold(n), { path: n, walk: walk || (prev?.walk ?? false) });
    }
  }

  // What is there now.
  const now = new Map<string, Found>();
  for (const [key, t] of touch) now.set(key, disk.look(t.path));

  // Ancestors of touched paths: the only folders whose subtrees pass 1 needs to enter.
  const ancestors = new Set<string>([fold(root)]);
  for (const t of touch.values()) {
    for (let d = path.dirname(t.path); fold(d) !== fold(root) && isInside(d, root, platform); d = path.dirname(d)) ancestors.add(fold(d));
  }

  // ---- Pass 1: the old entries of touched paths, and which folders exist ----
  const old = new Map<string, Old>();
  const seenDirs = new Set<string>();
  let meta: GduMeta = {};
  await readTree(options.oldJson, {
    meta: (m) => (meta = m),
    rootName: (name) => {
      if (fold(normalizeRoot(name, platform)) !== fold(root)) throw new Error(`The previous Snapshot's gdu JSON is of ${name}, not ${root}.`);
    },
    enter: (key) => ancestors.has(key) || touch.has(key),
    dir: (key, entry) => {
      seenDirs.add(key);
      if (touch.has(key)) old.set(key, { isDir: true, totals: totalsOf(entry, true) });
    },
    file: (key, entry) => {
      if (touch.has(key)) old.set(key, { isDir: false, totals: totalsOf(entry, false) });
    },
    fold,
    join,
    signal: options.signal,
  });
  seenDirs.add(fold(root));

  // ---- Decide each touched path's replacement ----
  const replacements = new Map<string, Replacement>();
  const unreadable: string[] = [];
  let walked = 0;
  // Shallowest first, so a walked or removed folder covers everything under it.
  const keys = [...touch.keys()].sort((a, b) => a.length - b.length);
  const covered: string[] = [];
  for (const key of keys) {
    const t = touch.get(key)!;
    if (covered.some((c) => isInside(t.path, c, platform))) continue;
    const found = now.get(key) ?? null;
    const was = old.get(key);
    if (found === null) {
      if (was) replacements.set(key, { kind: "none" });
      covered.push(t.path);
    } else if (found.kind === "file") {
      replacements.set(key, { kind: "file", entry: found.entry });
    } else if (t.walk || !was || !was.isDir) {
      options.signal?.throwIfAborted();
      const result = await disk.walk(t.path);
      walked++;
      unreadable.push(...result.unreadable);
      const events = result.events;
      if (events[0]?.kind === "dir") events[0] = { kind: "dir", entry: { ...events[0].entry, name: path.basename(t.path) } };
      replacements.set(key, { kind: "tree", events });
      covered.push(t.path);
    }
    // A folder that was there and only changed itself: nothing to replace.
  }

  // ---- Adjust the totals of every folder above a replacement ----
  const delta = new Map<string, Totals>();
  const inserts = new Map<string, Replacement[]>();
  for (const [key, r] of [...replacements]) {
    const t = touch.get(key)!;
    const parent = path.dirname(t.path);
    const parentKey = fold(parent);
    const was = old.get(key)?.totals ?? { asize: 0, dsize: 0, items: 0, mtime: 0 };
    let next: Totals = { asize: 0, dsize: 0, items: 0, mtime: 0 };
    if (r.kind === "file") next = totalsOf(r.entry, false);
    else if (r.kind === "tree" && r.events[0]?.kind === "dir") next = totalsOf(r.events[0].entry, true);
    if (!old.has(key)) {
      // New here: it goes at the end of its folder, which must be in the old tree.
      if (!seenDirs.has(parentKey)) {
        replacements.delete(key);
        continue;
      }
      inserts.set(parentKey, [...(inserts.get(parentKey) ?? []), r]);
    }
    for (let d = parent; ; d = path.dirname(d)) {
      const k = fold(d);
      const acc = delta.get(k) ?? { asize: 0, dsize: 0, items: 0, mtime: 0 };
      acc.asize += next.asize - was.asize;
      acc.dsize += next.dsize - was.dsize;
      acc.items += next.items - was.items;
      acc.mtime = Math.max(acc.mtime, next.mtime);
      delta.set(k, acc);
      if (k === fold(root) || !isInside(d, root, platform)) break;
    }
  }

  // ---- Pass 2: write the new JSON ----
  const out = new Writer(output);
  out.meta(meta);
  const adjust = (key: string, entry: GduEntry): GduEntry | undefined => {
    const d = delta.get(key);
    if (!d) return undefined;
    return {
      ...entry,
      asize: (entry.asize ?? 0) + d.asize,
      dsize: (entry.dsize ?? 0) + d.dsize,
      items: (entry.items ?? 1) + d.items,
      mtime: Math.max(entry.mtime ?? 0, d.mtime),
    };
  };
  const emit = (r: Replacement) => {
    if (r.kind === "file") out.file(r.entry);
    else if (r.kind === "tree") for (const e of r.events) e.kind === "dir" ? out.dirStart(e.entry) : e.kind === "file" ? out.file(e.entry) : out.dirEnd();
  };
  await readTree(options.oldJson, {
    rootName: () => undefined,
    enter: (key) => {
      const r = replacements.get(key);
      return !r; // a replaced folder's old contents are skipped
    },
    dir: (key, entry, raw) => {
      const r = replacements.get(key);
      if (r) emit(r);
      else {
        const adjusted = adjust(key, entry);
        out.dirStart(adjusted ?? entry, adjusted ? undefined : raw);
      }
    },
    file: (key, entry, raw) => {
      const r = replacements.get(key);
      if (r) emit(r);
      else out.file(entry, raw);
    },
    dirEnd: (key, entered) => {
      if (!entered) return; // a replaced folder: its replacement was written whole
      for (const r of inserts.get(key) ?? []) emit(r);
      out.dirEnd();
    },
    fold,
    join,
    signal: options.signal,
    flush: () => out.flush(),
  });
  out.end();
  await out.flush(true);
  return { unreadable, touched: replacements.size, walked };
}

interface TreeHandlers {
  meta?(meta: GduMeta): void;
  rootName(name: string): void;
  /** Whether to go into a folder's contents; when not, its files and folders aren't reported. */
  enter(key: string): boolean;
  dir(key: string, entry: GduEntry, raw: string): void;
  file(key: string, entry: GduEntry, raw: string): void;
  dirEnd?(key: string, entered: boolean): void;
  fold(path: string): string;
  join(dir: string, name: string): string;
  signal?: AbortSignal;
  flush?(): Promise<void>;
}

/** Streams a gdu JSON file, with each entry's full path, skipping the contents of folders not entered. */
async function readTree(file: string, h: TreeHandlers): Promise<void> {
  // Each open folder: its path, its key, and whether its contents are reported.
  const stack: { path: string; key: string; entered: boolean }[] = [];
  const parser: GduJsonParser = new GduJsonParser({
    meta: (m) => h.meta?.(m),
    dirStart: (entry, raw) => {
      const parent = stack.at(-1);
      let path: string;
      if (!parent) {
        h.rootName(entry.name);
        path = entry.name;
      } else path = h.join(parent.path, entry.name);
      const key = h.fold(path);
      h.dir(key, entry, raw);
      const entered = !parent || h.enter(key);
      stack.push({ path, key, entered });
      if (!entered) parser.skipCurrentDir(); // its contents aren't even parsed
    },
    file: (entry, raw) => {
      const parent = stack.at(-1);
      if (!parent) return;
      h.file(h.fold(h.join(parent.path, entry.name)), entry, raw);
    },
    dirEnd: () => {
      const f = stack.pop();
      if (f) h.dirEnd?.(f.key, f.entered);
    },
  });
  const stream = createReadStream(file, { encoding: "utf8", highWaterMark: 1 << 20 });
  for await (const chunk of stream as AsyncIterable<string>) {
    h.signal?.throwIfAborted();
    parser.write(chunk);
    await h.flush?.();
  }
  parser.end();
}

/**
 * Writes gdu JSON with commas in the right places, in chunks of about 1 MB, and hands each entry to the
 * entry handlers. An unchanged entry is copied as the text it was read as.
 */
class Writer {
  private parts: string[] = [];
  private size = 0;
  /** For each open folder, whether something was written in it yet. */
  private open: boolean[] = [];
  private readonly output: SpliceOutput;

  constructor(output: SpliceOutput) {
    this.output = output;
  }

  private push(s: string): void {
    this.parts.push(s);
    this.size += s.length;
  }

  private comma(): void {
    const n = this.open.length;
    if (n > 0) {
      if (this.open[n - 1]) this.push(",\n");
      this.open[n - 1] = true;
    }
  }

  meta(meta: GduMeta): void {
    this.push(`[1,2,${JSON.stringify(meta)},\n`);
    this.output.entries?.meta?.(meta);
  }

  dirStart(entry: GduEntry, raw?: string): void {
    this.comma();
    const text = raw ?? JSON.stringify(entry);
    this.push(`[${text}`);
    this.open.push(true); // the folder's own entry comes first: what follows needs a comma
    this.output.entries?.dirStart(entry, text);
  }

  file(entry: GduEntry, raw?: string): void {
    this.comma();
    const text = raw ?? JSON.stringify(entry);
    this.push(text);
    this.output.entries?.file(entry, text);
  }

  dirEnd(): void {
    this.open.pop();
    this.push("]");
    this.output.entries?.dirEnd();
  }

  end(): void {
    this.push("]\n");
  }

  /** Hands on what was written once there is about 1 MB of it, or all of it when `all`. */
  async flush(all = false): Promise<void> {
    if (this.size === 0 || (!all && this.size < 1 << 20)) return;
    const chunk = this.parts.join("");
    this.parts = [];
    this.size = 0;
    await this.output.write(chunk);
  }
}
