// Builds gdu-shaped JSON from a small tree, and Snapshots from it, without running gdu.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotBuilder } from "../src/snapshot/build.ts";
import { GduJsonParser } from "../src/snapshot/parse.ts";
import { type Snapshot, SnapshotStore } from "../src/snapshot/store.ts";

export interface Node {
  name: string;
  /** Files: disk usage (defaults to asize, or 100). */
  dsize?: number;
  /** Files: apparent size (defaults to dsize). */
  asize?: number;
  /** Seconds since the epoch (default DAY0). */
  mtime?: number;
  children?: Node[];
}

export const DAY = 86400;
/** 2026-01-01 in seconds. */
export const DAY0 = Date.UTC(2026, 0, 1) / 1000;

export const dir = (name: string, children: Node[], mtime?: number): Node => ({ name, children, mtime });
export const file = (name: string, size = 100, mtime?: number, asize?: number): Node => ({ name, dsize: size, mtime, asize });

interface Totals {
  dsize: number;
  asize: number;
  items: number;
  mtime: number;
}

function render(node: Node, out: string[]): Totals {
  if (!node.children) {
    const dsize = node.dsize ?? node.asize ?? 100;
    const asize = node.asize ?? dsize;
    const mtime = node.mtime ?? DAY0;
    out.push(JSON.stringify({ name: node.name, asize, dsize, mtime }));
    return { dsize, asize, items: 1, mtime };
  }
  const parts: string[] = [];
  const totals: Totals = { dsize: 0, asize: 0, items: 1, mtime: node.mtime ?? 0 };
  for (const child of node.children) {
    const t = render(child, parts);
    totals.dsize += t.dsize;
    totals.asize += t.asize;
    totals.items += t.items;
    totals.mtime = Math.max(totals.mtime, t.mtime);
  }
  const header = JSON.stringify({ name: node.name, asize: totals.asize, dsize: totals.dsize, items: totals.items, mtime: totals.mtime });
  out.push(`[${[header, ...parts].join(",\n")}]`);
  return totals;
}

/** gdu's JSON export for a tree whose top folder's name is the full Root path. */
export function gduJson(root: Node): string {
  const parts: string[] = [];
  render(root, parts);
  return `[1,2,{"progname":"gdu","progver":"v5.38.0","timestamp":${DAY0}},\n${parts[0]}]\n`;
}

export function tempDir(prefix = "disklens-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export interface BuildOptions {
  takenAt?: number;
  keep?: boolean;
  indexMinFileSize?: number;
  platform?: string;
  unreadable?: string[];
}

/** Builds a Snapshot of the tree into the store, as a Scan would. */
export function snapshotOf(store: SnapshotStore, root: Node, options: BuildOptions = {}): Snapshot {
  const prepared = store.prepare(root.name, options.keep ?? true);
  const builder = new SnapshotBuilder({
    root: prepared.root,
    dbPath: prepared.dbPath,
    indexMinFileSize: options.indexMinFileSize ?? 1000,
    platform: options.platform ?? "win32",
  });
  const parser = new GduJsonParser(builder);
  parser.write(gduJson(root));
  parser.end();
  const takenAt = options.takenAt ?? DAY0 * 1000;
  builder.finish({ startedAt: takenAt - 1000, finishedAt: takenAt, unreadable: options.unreadable ?? [], ignoredFolders: [] });
  return store.commit(prepared, builder.db);
}

export function newStore(): SnapshotStore {
  return new SnapshotStore(tempDir());
}
