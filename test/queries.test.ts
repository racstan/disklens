import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.ts";
import {
  ageText,
  culprits,
  growth,
  largest,
  list,
  NoGrowthError,
  NoSnapshotError,
  type Overview,
  type OverviewWithoutRoot,
  overview,
  parseDf,
  PathNotInSnapshotError,
} from "../src/queries.ts";
import type { SnapshotStore } from "../src/snapshot/store.ts";
import { DAY, DAY0, dir, file, newStore, type Node, snapshotOf } from "./helpers.ts";

const WIN = process.platform === "win32";
const HOME = WIN ? "C:\\Users\\ana" : "/home/ana";
const SEP = WIN ? "\\" : "/";
const p = (...parts: string[]) => [HOME, ...parts].join(SEP);
const MB = 1024 * 1024;
const old = DAY0 - 200 * DAY;
const recent = DAY0 - 10 * DAY;

/** A home folder with active and abandoned projects, caches, a WSL disk and OneDrive. */
function home(nodeModulesSize = 300_000, extra: Node[] = []): Node {
  return dir(HOME, [
    dir(".npm", [dir("_cacache", [file("index", 50_000)])]),
    dir("Code", [
      dir("webapp", [
        dir(".git", [file("HEAD", 10, recent)]),
        file("package.json", 10, recent),
        dir("src", [file("index.ts", 10, recent)]),
        dir("node_modules", [file("react.js", nodeModulesSize, DAY0)]),
        dir(".next", [file("cache.bin", 20_000, DAY0)]),
      ]),
      dir("oldapp", [
        dir(".git", [file("HEAD", 10, old)]),
        file("package.json", 10, old),
        // Installed yesterday, but the project itself hasn't changed in 200 days: still Stale.
        dir("node_modules", [file("lodash.js", 100_000, DAY0 - DAY), dir("dep", [dir("node_modules", [file("x.js", 5000)])])]),
      ]),
      dir("rusty", [file("Cargo.toml", 10, recent), dir("target", [file("app.exe", 2 * MB, recent)])]),
      dir("notrust", [file("readme.md", 10), dir("target", [file("practice.txt", 70_000)])]),
      dir("agents", [
        dir(".git", [file("HEAD", 10, recent)]),
        dir(".claude", [dir("worktrees", [dir("wt1", [file("package.json", 10), dir("node_modules", [file("y.js", 40_000)])])])]),
      ]),
    ]),
    dir("OneDrive", [file("online-only.docx", 5 * MB, recent, 0), file("kept.docx", 300, recent)]),
    dir("AppData", [dir("Local", [dir("Packages", [dir("Ubuntu", [dir("LocalState", [file("ext4.vhdx", 8 * MB)])])])])]),
    file("video.mp4", 3 * MB),
    ...extra,
  ]);
}

let store: SnapshotStore;
afterEach(() => store?.closeAll());

const ctx = (config = {}) => ({ store, config: { ...DEFAULT_CONFIG, ...config }, now: DAY0 * 1000 + 3 * 3600 * 1000 });

describe("Culprits", () => {
  it("finds each kind, outermost only, with Stale marks and commands", () => {
    store = newStore();
    snapshotOf(store, home());
    const result = culprits(HOME, {}, ctx());
    expect(result.snapshot.age).toBe("3 hours ago");
    const byKind = Object.fromEntries(result.kinds.map((k) => [k.id, k]));
    expect(Object.keys(byKind).sort()).toEqual(
      ["agent-worktrees", "cloud-placeholders", "js-build-cache", "node-modules", "npm-cache", "rust-target", "wsl-disk"].sort(),
    );
    // webapp's and oldapp's; the one nested in oldapp's node_modules and the worktree's are inside other Culprits.
    expect(byKind["node-modules"]).toMatchObject({ count: 2, size: 300_000 + 105_000, staleCount: 1, staleSize: 105_000 });
    expect(byKind["cloud-placeholders"]).toMatchObject({ count: 1, size: 0 });

    const items = Object.fromEntries(result.items.map((i) => [i.path, i]));
    expect(items[p("Code", "oldapp", "node_modules")]).toMatchObject({
      stale: true,
      project: p("Code", "oldapp"),
      projectChanged: new Date(old * 1000).toISOString(),
    });
    expect(items[p("Code", "webapp", "node_modules")]?.stale).toBe(false);
    expect(items[p("Code", "rusty", "target")]?.command).toContain("cargo clean");
    expect(items[p(".npm")]).toMatchObject({ stale: false, command: "npm cache clean --force" });
    expect(items[p(".npm")]?.project).toBeUndefined();
    expect(items[p("Code", "agents", ".claude", "worktrees")]?.project).toBe(p("Code", "agents"));
    expect(Object.keys(items).some((k) => k.includes("notrust"))).toBe(false);
  });

  it("filters by kind and Stale, and honours the stale age", () => {
    store = newStore();
    snapshotOf(store, home());
    expect(culprits(HOME, { staleOnly: true }, ctx()).items.map((i) => i.path)).toEqual([p("Code", "oldapp", "node_modules")]);
    expect(culprits(HOME, { staleOnly: true }, ctx({ staleAgeDays: 365 })).items).toEqual([]);
    expect(culprits(HOME, { kind: "rust-target" }, ctx()).items).toHaveLength(1);
    expect(() => culprits(HOME, { kind: "nope" }, ctx())).toThrow(/no Culprit kind "nope"/);
    // Only the Culprits under the asked path.
    expect(culprits(p("Code", "webapp"), {}, ctx()).kinds.map((k) => k.id).sort()).toEqual(["js-build-cache", "node-modules"]);
  });

  it("shows sizes as Apparent size when asked", () => {
    store = newStore();
    snapshotOf(store, home());
    const cloud = culprits(HOME, { kind: "cloud-placeholders" }, ctx({ sizeType: "apparent" }));
    expect(cloud.kinds.find((k) => k.id === "cloud-placeholders")?.size).toBe(5 * MB);
    expect(cloud.items[0]).toMatchObject({ path: p("OneDrive"), size: 5 * MB });
  });
});

describe("overview and list", () => {
  it("leaves online-only cloud files out of Disk usage", () => {
    store = newStore();
    snapshotOf(store, home());
    const o = overview(HOME, ctx()) as Overview;
    const oneDrive = o.biggest.find((e) => e.name === "OneDrive");
    expect(oneDrive?.size ?? 300).toBe(300);
    expect(list(p("OneDrive"), {}, ctx()).size).toBe(300);
  });

  it("gives the Root's size, biggest entries and Culprit kinds", () => {
    store = newStore();
    snapshotOf(store, home(), { unreadable: [p("Locked")] });
    const o = overview(HOME, ctx()) as Overview;
    expect(o.root).toBe(HOME);
    expect(o.unreadable).toBe(1);
    expect(o.biggest[0]).toMatchObject({ name: "AppData", type: "folder" });
    expect(o.biggest.map((e) => e.name)).toContain("video.mp4");
    expect(o.culpritKinds[0]?.id).toBe("wsl-disk");
  });

  it("lists a folder biggest first, with smaller files as one line and Culprits marked", () => {
    store = newStore();
    snapshotOf(store, home());
    const r = list(p("Code", "webapp"), {}, ctx());
    expect(r.entries.map((e) => [e.name, e.type, e.culprit])).toEqual([
      ["node_modules", "folder", "node-modules"],
      [".next", "folder", "js-build-cache"],
      [".git", "folder", undefined],
      ["src", "folder", undefined],
      ["(smaller files)", "other files", undefined],
    ]);
    expect(r.entries.reduce((s, e) => s + e.size, 0)).toBe(r.size);
  });

  it("answers about a sub-folder from its Root's Snapshot, and explains missing ones", () => {
    store = newStore();
    snapshotOf(store, home());
    expect(list(p("Code"), {}, ctx()).snapshot.root).toBe(HOME);
    expect(() => list(p("Nowhere"), {}, ctx())).toThrow(PathNotInSnapshotError);
    expect(() => list(WIN ? "D:\\Other" : "/srv/other", {}, ctx())).toThrow(NoSnapshotError);
  });

  it("without a Root, lists the drives and the Snapshots on hand", () => {
    store = newStore();
    snapshotOf(store, home());
    const o = overview(undefined, ctx()) as OverviewWithoutRoot;
    expect(o.drives.length).toBeGreaterThan(0);
    expect(o.drives[0]!.total).toBeGreaterThan(o.drives[0]!.free);
    expect(o.snapshots).toHaveLength(1);
    expect(o.snapshots[0]).toMatchObject({ root: HOME, age: "3 hours ago" });
  });
});

describe("largest", () => {
  it("finds the biggest files anywhere, and folders a few levels down", () => {
    store = newStore();
    snapshotOf(store, home());
    const files = largest(HOME, { limit: 3 }, ctx());
    expect(files.entries.map((e) => [e.name, e.culprit])).toEqual([
      ["ext4.vhdx", "wsl-disk"],
      ["video.mp4", undefined],
      ["app.exe", undefined],
    ]);
    const folders = largest(p("Code"), { type: "folders", maxDepth: 1 }, ctx());
    expect(folders.entries.map((e) => e.name)).toEqual(["rusty", "webapp", "oldapp", "notrust", "agents"]);
    expect(largest(p("Code"), { type: "folders", maxDepth: 2, limit: 1 }, ctx()).entries[0]!.name).toBe("rusty");
  });
});

describe("growth", () => {
  it("compares the latest Snapshot with the one before", () => {
    store = newStore();
    snapshotOf(store, home(300_000, [dir("Gone", [file("old.bin", 1000)])]), { takenAt: (DAY0 - DAY) * 1000 });
    snapshotOf(store, home(900_000, [dir("Downloads", [file("new.iso", 4000)])]));
    const g = growth(HOME, {}, ctx());
    expect(g.previous.age).toBe("1 day ago");
    expect(g.change).toBe(600_000 + 4000 - 1000);
    expect(g.entries.map((e) => [e.name, e.status, e.change])).toEqual([
      ["Code", "grew", 600_000],
      ["Downloads", "new", 4000],
      ["Gone", "gone", -1000],
    ]);
    expect(growth(p("Code", "webapp"), {}, ctx()).entries[0]).toMatchObject({ name: "node_modules", before: 300_000, after: 900_000 });
  });

  it("needs two Snapshots, which Keep Snapshots off never keeps", () => {
    store = newStore();
    snapshotOf(store, home());
    expect(() => growth(HOME, {}, ctx())).toThrow(/only one Snapshot/);
    snapshotOf(store, home(), { keep: false });
    expect(() => growth(HOME, {}, ctx({ keepSnapshots: false }))).toThrow(NoGrowthError);
  });
});

describe("the Snapshot store", () => {
  it("keeps the latest two Snapshots per Root, with gdu's JSON beside them when it was copied", () => {
    store = newStore();
    for (let i = 0; i < 4; i++) snapshotOf(store, home());
    const folder = join(store.dataDir, "snapshots");
    const [rootFolder] = readdirSync(folder);
    expect(readdirSync(join(folder, rootFolder!)).filter((f) => f.endsWith(".sqlite"))).toHaveLength(2);
    expect(store.savedSize()).toBeGreaterThan(0);
    store.deleteSaved();
    expect(existsSync(folder)).toBe(false);
  });

  it("forgets one Root, saved and in memory, leaving the others", () => {
    store = newStore();
    snapshotOf(store, home());
    snapshotOf(store, home());
    expect(store.all()).toHaveLength(1);
    expect(store.forget(HOME)).toBe(true);
    expect(store.all()).toHaveLength(0);
    expect(store.latest(HOME)).toBeUndefined();
    expect(store.forget(HOME)).toBe(false);
    snapshotOf(store, home(), { keep: false });
    expect(store.forget(HOME)).toBe(true);
    expect(store.latest(HOME)).toBeUndefined();
  });

  it("keeps a Snapshot only in memory when Keep Snapshots is off", () => {
    store = newStore();
    const snap = snapshotOf(store, home(), { keep: false });
    expect(snap.file).toBeUndefined();
    expect(existsSync(join(store.dataDir, "snapshots"))).toBe(false);
    expect(list(HOME, {}, ctx()).size).toBe(snap.meta.dsize);
  });
});

describe("helpers", () => {
  it("words Snapshot ages", () => {
    expect(ageText(5_000)).toBe("just now");
    expect(ageText(60_000)).toBe("1 minute ago");
    expect(ageText(2 * 3600_000 + 5)).toBe("2 hours ago");
    expect(ageText(3 * 86400_000)).toBe("3 days ago");
  });

  it("reads df output without pseudo filesystems", () => {
    const df = [
      "Filesystem     1024-blocks      Used Available Capacity Mounted on",
      "/dev/sda1       100000000  40000000  60000000      40% /",
      "tmpfs             1000000         0   1000000       0% /dev/shm",
      "/dev/sdb1        50000000  10000000  40000000      20% /mnt/my data",
      "/dev/loop0          10000     10000         0     100% /snap/core/1",
    ].join("\n");
    expect(parseDf(df).map((d) => [d.mount, d.free])).toEqual([
      ["/", 60000000 * 1024],
      ["/mnt/my data", 40000000 * 1024],
    ]);
  });
});
