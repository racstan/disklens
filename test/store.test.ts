import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isInside, rootKey } from "../src/roots.ts";
import type { SnapshotStore } from "../src/snapshot/store.ts";
import { DAY0, dir, file, newStore, snapshotOf } from "./helpers.ts";

const WIN = process.platform === "win32";
const SEP = WIN ? "\\" : "/";
const TOP = WIN ? "C:\\" : "/";
const p = (...parts: string[]) => TOP + parts.join(SEP);
const T = DAY0 * 1000;
const HOUR = 3600 * 1000;

describe("isInside", () => {
  it("knows a folder inside a Windows Root, ignoring case, from a drive root down", () => {
    expect(isInside("C:\\Users\\ana", "C:\\", "win32")).toBe(true);
    expect(isInside("c:\\users\\ana\\AppData", "C:\\Users\\Ana", "win32")).toBe(true);
    expect(isInside("C:/Programming/disklens/", "c:\\programming", "win32")).toBe(true);
    expect(isInside("D:\\Users", "C:\\", "win32")).toBe(false);
    expect(isInside("C:\\", "C:\\Users", "win32")).toBe(false);
  });

  it("knows a folder inside a POSIX Root, case-sensitive on Linux", () => {
    expect(isInside("/home/ana", "/", "linux")).toBe(true);
    expect(isInside("/home/ana/code/", "/home/ana", "linux")).toBe(true);
    expect(isInside("/home/Ana/code", "/home/ana", "linux")).toBe(false);
    expect(isInside("/Users/Ana/code", "/Users/ana", "darwin")).toBe(true);
    expect(isInside("/home", "/home/ana", "linux")).toBe(false);
  });

  it("doesn't count a sibling that shares a prefix", () => {
    expect(isInside("C:\\Programming2", "C:\\Prog", "win32")).toBe(false);
    expect(isInside("C:\\Programming2", "C:\\Programming", "win32")).toBe(false);
    expect(isInside("/home/ana2", "/home/ana", "linux")).toBe(false);
  });

  it("doesn't count a Root as inside itself", () => {
    expect(isInside("C:\\Programming", "c:\\programming\\", "win32")).toBe(false);
    expect(isInside("C:\\", "C:\\", "win32")).toBe(false);
    expect(isInside("/home/ana/", "/home/ana", "linux")).toBe(false);
    expect(isInside("/", "/", "linux")).toBe(false);
  });
});

describe("Snapshots of Roots covered by a newer Scan", () => {
  let store: SnapshotStore;
  afterEach(() => store?.closeAll());

  const tree = (root: string) => dir(root, [file("a.bin", 10)]);
  const saved = (root: string) => {
    const folder = join(store.dataDir, "snapshots", rootKey(root));
    return existsSync(folder) ? readdirSync(folder).sort() : [];
  };

  it("drops older Snapshots of Roots inside the scanned Root and keeps the Root's own two", () => {
    store = newStore();
    const users = p("Users", "ana");
    const appData = p("Users", "ana", "AppData");
    const code = p("Programming");
    snapshotOf(store, tree(users), { takenAt: T });
    snapshotOf(store, tree(users), { takenAt: T + HOUR });
    snapshotOf(store, tree(appData), { takenAt: T + HOUR });
    snapshotOf(store, tree(code), { takenAt: T + HOUR });
    snapshotOf(store, tree(TOP), { takenAt: T });
    snapshotOf(store, tree(TOP), { takenAt: T + 2 * HOUR });

    for (const root of [users, appData, code]) {
      expect(saved(root)).toEqual([]);
      expect(store.latest(root)).toBeUndefined();
      expect(existsSync(join(store.dataDir, "snapshots", rootKey(root)))).toBe(false);
    }
    expect(saved(TOP).filter((f) => f.endsWith(".sqlite"))).toHaveLength(2);
    expect(store.previous(TOP)?.meta.takenAt).toBe(T);
    expect(store.latest(TOP)?.meta.takenAt).toBe(T + 2 * HOUR);
  });

  it("keeps a Snapshot of a Root inside that finished after the new Scan started", () => {
    store = newStore();
    const code = p("Programming");
    snapshotOf(store, tree(code), { takenAt: T });
    snapshotOf(store, tree(code), { takenAt: T + 3 * HOUR });
    // The helper starts each Scan a second before it finishes.
    snapshotOf(store, tree(TOP), { takenAt: T + 2 * HOUR });

    expect(store.latest(code)?.meta.takenAt).toBe(T + 3 * HOUR);
    expect(store.previous(code)).toBeUndefined();
    expect(saved(code)).toHaveLength(1); // only the newer one
  });

  it("leaves Roots outside the scanned Root, including siblings sharing its prefix, and parents", () => {
    store = newStore();
    const prog = p("Prog");
    const sibling = p("Programming2");
    const inner = p("Prog", "app");
    snapshotOf(store, tree(TOP), { takenAt: T });
    snapshotOf(store, tree(sibling), { takenAt: T });
    snapshotOf(store, tree(inner), { takenAt: T });
    snapshotOf(store, tree(prog), { takenAt: T + HOUR });

    expect(store.latest(TOP)).toBeDefined();
    expect(store.latest(sibling)).toBeDefined();
    expect(store.latest(inner)).toBeUndefined();
  });

  it("saves and drops nothing with Keep Snapshots off", () => {
    store = newStore();
    const code = p("Programming");
    snapshotOf(store, tree(code), { takenAt: T });
    snapshotOf(store, tree(TOP), { takenAt: T + HOUR, keep: false });

    expect(store.latest(code)?.meta.takenAt).toBe(T);
    expect(saved(TOP)).toEqual([]);
  });

  it("closes this process's handle on a dropped Snapshot", () => {
    store = newStore();
    const code = p("Programming");
    const old = snapshotOf(store, tree(code), { takenAt: T });
    snapshotOf(store, tree(TOP), { takenAt: T + HOUR });
    expect(() => old.db.prepare("SELECT 1")).toThrow(); // closed (isOpen needs a newer Node than 22.13)
    expect(saved(code)).toEqual([]);
  });
});
