import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { ChangedPath, ChangeLogPosition, ChangeLogRead } from "../src/changelog/types.ts";
import { DEFAULT_CONFIG } from "../src/config.ts";
import { binaryFileName, findPlatform } from "../src/gdu/platforms.ts";
import { growth } from "../src/queries.ts";
import { normalizeRoot } from "../src/roots.ts";
import { scan } from "../src/scan.ts";
import { type GduEntry, GduJsonParser } from "../src/snapshot/parse.ts";
import { SnapshotStore } from "../src/snapshot/store.ts";
import { tempDir } from "./helpers.ts";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const here = findPlatform(process.platform, process.arch);
const gduPath = here ? join(repo, "npm", `gdu-${here.os}-${here.cpu}`, "bin", binaryFileName(here)) : "";

const POSITION: ChangeLogPosition = { kind: "usn", volume: "C", journalId: "1", usn: "100" };
const NEXT: ChangeLogPosition = { kind: "usn", volume: "C", journalId: "1", usn: "200" };

/** A change log that says `changes` happened, or fails with `reason`. */
function fakeLog(read: () => ChangeLogRead) {
  const calls: ChangeLogPosition[] = [];
  return {
    calls,
    log: {
      currentPosition: async () => POSITION,
      readChanges: async (_root: string, since: ChangeLogPosition) => {
        calls.push(since);
        return read();
      },
    },
  };
}

const change = (path: string, o: Partial<ChangedPath> = {}): ChangedPath => ({
  path,
  previousPaths: [],
  isDir: false,
  created: false,
  deleted: false,
  renamed: false,
  contentChanged: false,
  ...o,
});

/** Every entry of a gdu JSON file by path: files exactly, folders without their mtime. */
function entries(file: string): Map<string, GduEntry & { dir: boolean }> {
  const out = new Map<string, GduEntry & { dir: boolean }>();
  const stack: string[] = [];
  const parser = new GduJsonParser({
    dirStart: (e) => {
      const path = stack.length ? `${stack.at(-1)}/${e.name}` : ".";
      stack.push(path);
      const { mtime: _mtime, ...rest } = e;
      out.set(path, { ...rest, name: path === "." ? "." : e.name, dir: true });
    },
    file: (e) => out.set(`${stack.at(-1)}/${e.name}`, { ...e, dir: false }),
    dirEnd: () => stack.pop(),
  });
  parser.write(readFileSync(file, "utf8"));
  parser.end();
  return out;
}

describe.skipIf(!gduPath || !existsSync(gduPath))("a quick Rescan", () => {
  let stores: SnapshotStore[] = [];
  afterEach(() => {
    for (const s of stores) s.closeAll();
    stores = [];
  });
  const newStore = () => {
    const s = new SnapshotStore(tempDir());
    stores.push(s);
    return s;
  };

  function makeTree(root: string) {
    const write = (rel: string, bytes: number) => {
      const path = join(root, rel);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, Buffer.alloc(bytes, 1));
    };
    write("a.txt", 1000);
    write("b.txt", 2000);
    write("s/inner/f.bin", 3000);
    write("keep/deep/y.bin", 4000);
    write("keep/untouched/u.bin", 2 * 1024 * 1024);
    write("gone/g.bin", 5000);
    return write;
  }

  it("matches a full Scan of the same files, saves the new position, and keeps Growth working", async () => {
    const root = normalizeRoot(join(tempDir(), "tree"));
    const write = makeTree(root);
    const store = newStore();
    const config = DEFAULT_CONFIG;
    const { calls, log } = fakeLog(() => ({
      ok: true,
      position: NEXT,
      unplaced: 0,
      changes: [
        change(join(root, "a.txt"), { contentChanged: true }),
        change(join(root, "b.txt"), { deleted: true }),
        change(join(root, "c.txt"), { created: true, contentChanged: true }),
        change(join(root, "s2"), { previousPaths: [join(root, "s")], renamed: true, isDir: true }),
        change(join(root, "keep", "deep", "y.bin"), { contentChanged: true }),
        change(join(root, "gone", "g.bin"), { deleted: true }),
        change(join(root, "gone"), { deleted: true, isDir: true }),
        change(join(root, "newdir"), { created: true, isDir: true }),
        change(join(root, "newdir", "z.bin"), { created: true, contentChanged: true }),
      ],
    }));

    const first = await scan(root, { store, config, gduPath, changeLog: log, quick: true });
    expect(first.quick).toEqual({ used: false, fellBackBecause: "the Root has no earlier Snapshot" });
    expect(first.snapshot.meta.changeLog).toEqual(POSITION);

    write("a.txt", 1500);
    rmSync(join(root, "b.txt"));
    write("c.txt", 30_000);
    renameSync(join(root, "s"), join(root, "s2"));
    write("keep/deep/y.bin", 40_000);
    rmSync(join(root, "gone"), { recursive: true });
    write("newdir/z.bin", 6000);
    write("newdir/sub/w.bin", 7000);

    const quick = await scan(root, { store, config, gduPath, changeLog: log, quick: true });
    expect(calls).toEqual([POSITION]);
    expect(quick.quick).toMatchObject({ used: true, changes: 9, walked: 2 });
    expect(quick.snapshot.meta.changeLog).toEqual(NEXT);
    expect(quick.snapshot.meta.quick).toEqual({ changes: 8, walked: 2 });

    const full = await scan(root, { store: newStore(), config, gduPath, changeLog: log });
    expect(full.quick).toBeUndefined();
    const a = entries(quick.snapshot.jsonFile!);
    const b = entries(full.snapshot.jsonFile!);
    expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
    for (const [path, e] of b) {
      const q = a.get(path)!;
      if (!e.dir) expect(q, path).toEqual(e);
      else {
        expect(q.items, path).toBe(e.items);
        // A folder's own size can change with what it holds (APFS); the files' sizes are exact.
        expect(Math.abs((q.asize ?? 0) - (e.asize ?? 0)), path).toBeLessThan(64 * 1024);
      }
    }
    expect(quick.snapshot.meta.items).toBe(full.snapshot.meta.items);

    const g = growth(root, {}, { store, config });
    expect(g.change).toBeGreaterThan(30_000);
    expect(g.entries.map((e) => e.name)).toContain("keep");
  });

  it("falls back to a full Scan, with the reason, when the change log can't be read", async () => {
    const root = normalizeRoot(join(tempDir(), "tree"));
    makeTree(root);
    const store = newStore();
    const config = DEFAULT_CONFIG;
    const { log } = fakeLog(() => ({ ok: false, reason: "wrapped" }));
    await scan(root, { store, config, gduPath, changeLog: log });
    writeFileSync(join(root, "a.txt"), Buffer.alloc(9000, 1));
    const second = await scan(root, { store, config, gduPath, changeLog: log, quick: true });
    expect(second.quick).toEqual({ used: false, fellBackBecause: "the drive's change log no longer reaches back to the last Scan" });
    expect(second.snapshot.meta.quick).toBeUndefined();
    expect(second.snapshot.meta.changeLog).toEqual(POSITION);
  });

  it("needs the last Snapshot's gdu JSON, so not with Keep Snapshots off", async () => {
    const root = normalizeRoot(join(tempDir(), "tree"));
    makeTree(root);
    const store = newStore();
    const config = { ...DEFAULT_CONFIG, keepSnapshots: false };
    const { log, calls } = fakeLog(() => ({ ok: true, changes: [], unplaced: 0, position: NEXT }));
    await scan(root, { store, config, gduPath, changeLog: log });
    const second = await scan(root, { store, config, gduPath, changeLog: log, quick: true });
    expect(second.quick?.used).toBe(false);
    expect(second.quick?.fellBackBecause).toMatch(/Keep Snapshots/);
    expect(calls).toEqual([]);
  });
});
