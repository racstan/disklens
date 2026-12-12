// A Snapshot file another process still has open can't be deleted on Windows: the drop skips it and a
// later Scan removes it. Simulated by making rmSync fail for that file.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rootKey } from "../src/roots.ts";
import type { SnapshotStore } from "../src/snapshot/store.ts";
import { DAY0, dir, file, newStore, snapshotOf } from "./helpers.ts";

const busy = new Set<string>();
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const rmSync: typeof fs.rmSync = (path, options) => {
    if (busy.has(String(path))) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    fs.rmSync(path, options);
  };
  return { ...fs, rmSync, default: { ...fs, rmSync } };
});

const WIN = process.platform === "win32";
const TOP = WIN ? "C:\\" : "/";
const CODE = WIN ? "C:\\Programming" : "/Programming";
const T = DAY0 * 1000;
const HOUR = 3600 * 1000;

describe("dropping a covered Snapshot still open elsewhere", () => {
  let store: SnapshotStore;
  afterEach(() => {
    busy.clear();
    store?.closeAll();
  });

  it("skips it without failing the Scan and removes it on a later Scan", () => {
    store = newStore();
    const tree = (root: string) => dir(root, [file("a.bin", 10)]);
    const old = snapshotOf(store, tree(CODE), { takenAt: T });
    busy.add(old.file!);
    const folder = join(store.dataDir, "snapshots", rootKey(CODE));

    expect(() => snapshotOf(store, tree(TOP), { takenAt: T + HOUR })).not.toThrow();
    expect(readdirSync(folder)).toEqual([old.file!.split(/[\\/]/).pop()]); // the open .sqlite stayed

    busy.clear();
    snapshotOf(store, tree(TOP), { takenAt: T + 2 * HOUR });
    expect(existsSync(folder)).toBe(false);
  });
});
