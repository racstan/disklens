import { describe, expect, it } from "vitest";
import { type Io, runCommand } from "../src/commands/index.ts";
import { bytes, table } from "../src/commands/format.ts";
import { DiskLens } from "../src/operations.ts";
import type { ScanOptions, ScanResult } from "../src/scan.ts";
import { DAY, DAY0, dir, file, newStore, type Node, snapshotOf, tempDir } from "./helpers.ts";

const WIN = process.platform === "win32";
const ROOT = WIN ? "C:\\Users\\ana" : "/home/ana";
const SEP = WIN ? "\\" : "/";
const p = (...parts: string[]) => [ROOT, ...parts].join(SEP);
const old = DAY0 - 200 * DAY;

function tree(extra = 0): Node {
  return dir(ROOT, [
    dir("Code", [
      dir("app", [
        dir(".git", [file("HEAD", 10, old)]),
        file("package.json", 10, old),
        dir("node_modules", [file("react.js", 300_000 + extra, DAY0)]),
      ]),
    ]),
    dir("Videos", [file("big.mp4", 2_000_000, DAY0)]),
  ]);
}

function setup(now = DAY0 * 1000 + 3 * 3600_000) {
  const store = newStore();
  const lens = new DiskLens({ store, now: () => now });
  return { store, lens };
}

function capture(): Io & { stdout: string; stderr: string } {
  const io = {
    stdout: "",
    stderr: "",
    out(t: string) {
      io.stdout += `${t}\n`;
    },
    err(t: string) {
      io.stderr += t;
    },
  };
  return io;
}

async function run(lens: DiskLens, ...argv: string[]) {
  const io = capture();
  const code = await runCommand(argv, io, lens);
  return { code, ...io };
}

describe("format", () => {
  it("shows sizes in units of 1024", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(1536)).toBe("1.50 KB");
    expect(bytes(40.3 * 1024 ** 3)).toBe("40.3 GB");
    expect(bytes(-20 * 1024 ** 2)).toBe("-20.0 MB");
  });

  it("pads table columns", () => {
    expect(table(["A", { title: "Size", align: "right" }], [["x", "1 B"], ["long", "10 B"]])).toBe(
      ["A     Size", "----  ----", "x      1 B", "long  10 B"].join("\n"),
    );
  });
});

describe("disklens CLI", () => {
  it("prints exactly the operation's result with --json", async () => {
    const { store, lens } = setup();
    snapshotOf(store, tree());
    for (const [argv, expected] of [
      [["overview", ROOT], lens.overview(ROOT)],
      [["list", ROOT, "--depth", "2"], lens.list(ROOT, { depth: 2 })],
      [["culprits", "--under", ROOT], lens.culprits({ under: ROOT })],
      [["culprits"], lens.culprits()],
      [["largest", "--limit", "3"], lens.largest({ limit: 3 })],
    ] as const) {
      const r = await run(lens, ...argv, "--json");
      expect(r.code, r.stderr).toBe(0);
      expect(JSON.parse(r.stdout)).toEqual(JSON.parse(JSON.stringify(expected)));
    }
  });

  it("renders readable tables with the Snapshot's age", async () => {
    const { store, lens } = setup();
    snapshotOf(store, tree());
    const overview = await run(lens, "overview", ROOT);
    expect(overview.stdout).toContain("taken 3 hours ago");
    expect(overview.stdout).toContain("Node dependencies");
    const culprits = await run(lens, "culprits");
    expect(culprits.stdout).toMatch(/node-modules\s+stale\s+.*node_modules/);
    expect(culprits.stdout).toContain("DiskLens never deletes anything");
    const list = await run(lens, "list", ROOT, "--depth", "2");
    expect(list.stdout).toContain(`  app${SEP}`);
  });

  it("lists drives and Snapshots without a Root", async () => {
    const { store, lens } = setup();
    expect((await run(lens, "overview")).stdout).toContain("No Snapshots yet");
    snapshotOf(store, tree());
    const r = await run(lens, "overview", "--json");
    expect(JSON.parse(r.stdout).snapshots[0]).toMatchObject({ root: ROOT, age: "3 hours ago" });
  });

  it("forgets one Root or all of them", async () => {
    const { store, lens } = setup();
    snapshotOf(store, tree());
    const r = await run(lens, "forget", ROOT);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("Deleted the Snapshots of");
    expect((await run(lens, "forget", ROOT)).stdout).toContain("There were no Snapshots");
    snapshotOf(store, tree());
    expect(JSON.parse((await run(lens, "forget", "--all", "--json")).stdout)).toEqual({ savedSize: 0 });
    expect((await run(lens, "overview")).stdout).toContain("No Snapshots yet");
    expect((await run(lens, "forget", ROOT, "--all")).code).toBe(2);
  });

  it("shows Growth between the last two Snapshots", async () => {
    const { store, lens } = setup(DAY0 * 1000 + 2 * DAY * 1000);
    snapshotOf(store, tree());
    snapshotOf(store, tree(500_000), { takenAt: DAY0 * 1000 + DAY * 1000 });
    const r = await run(lens, "growth", ROOT);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/\+488 KB.*grew.*Code/);
    const json = await run(lens, "growth", ROOT, "--json");
    expect(JSON.parse(json.stdout).change).toBe(500_000);
  });

  it("answers bad usage with exit 2 and errors with exit 1", async () => {
    const { lens } = setup();
    expect((await run(lens, "list")).code).toBe(2);
    expect((await run(lens, "list", ROOT, "--depth", "x")).code).toBe(2);
    expect((await run(lens, "nope")).code).toBe(2);
    expect((await run(lens, "scan")).code).toBe(2);
    const missing = await run(lens, "overview", ROOT);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("Scan it first");
    expect((await run(lens, "culprits")).stderr).toContain("no Snapshots yet");
  });

  it("gets and sets settings", async () => {
    const lens = new DiskLens({ dataDir: tempDir() });
    expect((await run(lens, "config", "set", "staleAgeDays", "30")).stdout).toBe("staleAgeDays = 30\n");
    expect((await run(lens, "config", "set", "keepSnapshots", "false")).code).toBe(0);
    const folders = WIN ? "C:\\a;C:\\b" : "/a:/b";
    await run(lens, "config", "set", "ignoredFolders", folders);
    const got = JSON.parse((await run(lens, "config", "get", "--json")).stdout);
    expect(got).toMatchObject({ staleAgeDays: 30, keepSnapshots: false, ignoredFolders: folders.split(WIN ? ";" : ":") });
    const bad = await run(lens, "config", "set", "sizeType", "huge");
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain("sizeType");
    expect((await run(lens, "config", "set", "colour", "red")).code).toBe(2);
  });

  it("turns quick Rescans on with the warning, and off; Linux has none", async () => {
    const lens = new DiskLens({ dataDir: tempDir() });
    const on = await run(lens, "config", "set", "quickRescans", "true");
    if (process.platform === "linux") {
      expect(on.code).toBe(1);
      expect(on.stdout).toContain("Linux has no change log");
      expect(lens.config().quickRescans).toBe(false);
      return;
    }
    // Prompt mode without --grow-journal changes nothing on the drive, so no admin prompt is needed.
    expect(on).toMatchObject({ code: 0, stdout: "quickRescans = true\n" });
    expect(on.stderr).toContain("sends nothing anywhere");
    expect(on.stderr).toContain("between you and that provider");
    expect(lens.config().quickRescans).toBe(true);
    expect((await run(lens, "config", "set", "quickRescansAdmin", "servce")).code).toBe(1);
    expect((await run(lens, "config", "set", "quickRescans", "false")).stdout).toBe("quickRescans = false\n");
  });

  it("scans with progress on stderr and prints the finished Scan", async () => {
    const store = newStore();
    const scanner = async (root: string, options: ScanOptions = {}): Promise<ScanResult> => {
      options.onProgress?.({ root, phase: "scanning", elapsedMs: 0, items: 0 });
      options.onProgress?.({ root, phase: "indexing", elapsedMs: 1000, items: 5 });
      const snapshot = snapshotOf(store, { ...tree(), name: root }, { takenAt: Date.now() });
      options.onProgress?.({ root, phase: "done", elapsedMs: 2000, items: snapshot.meta.items });
      return { snapshot, durationMs: 2000, unreadable: 0 };
    };
    const lens = new DiskLens({ store, scanner });
    const target = tempDir();
    const r = await run(lens, "scan", target, "--json");
    expect(r.code, r.stderr).toBe(0);
    expect(r.stderr).toContain("scanning");
    expect(r.stderr).toContain("indexing 5 items");
    const result = JSON.parse(r.stdout);
    expect(result.scans).toHaveLength(1);
    expect(result.scans[0]).toMatchObject({ status: "done", items: 10, snapshot: { age: "just now" } });
  });
});
