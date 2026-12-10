import { spawn } from "node:child_process";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.ts";
import { binaryFileName, findPlatform } from "../src/gdu/platforms.ts";
import { acquireScanLock, gduArgs, readScanLock, ScanInProgressError, unreadableFromLog } from "../src/gdu/scan.ts";
import { culprits, growth, list } from "../src/queries.ts";
import { normalizeRoot, rootKey } from "../src/roots.ts";
import { RootNotFoundError, type ScanProgress, scan } from "../src/scan.ts";
import { SnapshotStore } from "../src/snapshot/store.ts";
import { tempDir } from "./helpers.ts";

describe("gdu command line", () => {
  it("runs gdu read-only, non-interactive, ignoring the User's gdu config, with JSON on stdout", () => {
    const args = gduArgs("C:\\Code", { logFile: "C:\\t\\gdu.log", ignoredFolders: ["C:\\Code\\huge", "C:\\Code\\vm"], platform: "win32" });
    for (const flag of ["--non-interactive", "--no-delete", "--no-spawn-shell", "--no-view-file", "--no-progress"]) {
      expect(args).toContain(flag);
    }
    expect(args.slice(args.indexOf("--output-file"), args.indexOf("--output-file") + 2)).toEqual(["--output-file", "-"]);
    expect(args[args.indexOf("--ignore-dirs") + 1]).toBe("C:\\Code\\huge,C:\\Code\\vm");
    expect(args).toContain("--config-file");
    expect(args.at(-1)).toBe("C:\\Code");
  });

  it("keeps gdu's default ignored pseudo filesystems on Linux", () => {
    const args = gduArgs("/", { logFile: "/tmp/l", platform: "linux" });
    expect(args[args.indexOf("--ignore-dirs") + 1]).toBe("/proc,/dev,/sys,/run");
    expect(gduArgs("/", { logFile: "/tmp/l", platform: "darwin" })).not.toContain("--ignore-dirs");
  });

  it("counts the folders gdu couldn't read from its log", () => {
    const log = [
      'time="2026-12-10T14:37:26+05:30" level=info msg="Analyzing path: C:\\\\Windows"',
      'time="2026-12-10T14:37:26+05:30" level=info msg="open C:\\\\Windows\\\\System32\\\\LogFiles\\\\WMI\\\\RtBackup: Access is denied."',
      'time="2026-12-10T14:37:26+05:30" level=info msg="open /root/.ssh: permission denied"',
      'time="2026-12-10T14:37:26+05:30" level=info msg="open /root/.ssh: permission denied"',
      'time="2026-12-10T14:37:26+05:30" level=info msg="lstat /x/y: no such file or directory"',
    ].join("\n");
    expect(unreadableFromLog(log)).toEqual(["C:\\Windows\\System32\\LogFiles\\WMI\\RtBackup", "/root/.ssh"]);
  });
});

describe("Roots", () => {
  it("normalises paths so one Root has one key", () => {
    expect(normalizeRoot("c:/Code/", "win32")).toBe("C:\\Code");
    expect(normalizeRoot("C:\\", "win32")).toBe("C:\\");
    expect(normalizeRoot("/home/ana/", "linux")).toBe("/home/ana");
    expect(normalizeRoot("/", "linux")).toBe("/");
    expect(rootKey("C:\\Code", "win32")).toBe(rootKey("c:\\code\\", "win32"));
    expect(rootKey("/a/B", "linux")).not.toBe(rootKey("/a/b", "linux"));
    expect(rootKey("C:\\Programming", "win32")).toMatch(/^c-programming-[0-9a-f]{8}$/);
  });
});

describe("one Scan per Root", () => {
  it("refuses a second Scan of the same Root while the first runs", () => {
    const data = tempDir();
    const release = acquireScanLock(data, join(data, "root"));
    expect(readScanLock(data, join(data, "root"))?.pid).toBe(process.pid);
    expect(() => acquireScanLock(data, join(data, "root"))).toThrow(ScanInProgressError);
    const other = acquireScanLock(data, join(data, "other"));
    release();
    other();
    expect(readScanLock(data, join(data, "root"))).toBeUndefined();
    acquireScanLock(data, join(data, "root"))();
  });

  it("takes over a lock left by a process that died", async () => {
    const data = tempDir();
    const child = spawn(process.execPath, ["-e", ""]);
    const deadPid = await new Promise<number>((done) => child.on("exit", () => done(child.pid!)));
    mkdirSync(join(data, "locks"), { recursive: true });
    const root = normalizeRoot(join(data, "root"));
    writeFileSync(join(data, "locks", `${rootKey(root)}.lock`), JSON.stringify({ root, pid: deadPid, startedAt: 0 }));
    expect(readScanLock(data, root)).toBeUndefined();
    acquireScanLock(data, root)();
  });
});

// End to end with the real gdu, when `npm run fetch-gdu` has laid out this computer's platform package.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const here = findPlatform(process.platform, process.arch);
const gduPath = here ? join(repo, "npm", `gdu-${here.os}-${here.cpu}`, "bin", binaryFileName(here)) : "";

describe.skipIf(!gduPath || !existsSync(gduPath))("a real Scan", () => {
  let store: SnapshotStore | undefined;
  afterEach(() => store?.closeAll());

  function makeTree(root: string, nodeModulesBytes: number) {
    const write = (rel: string, bytes: number, ageDays = 0) => {
      const path = join(root, rel);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, Buffer.alloc(bytes, 1));
      const t = new Date(Date.now() - ageDays * 86400_000);
      utimesSync(path, t, t);
    };
    write("old/package.json", 10, 400);
    write("old/index.js", 10, 400);
    write("old/node_modules/lib/index.js", nodeModulesBytes);
    write("fresh/package.json", 10, 1);
    write("fresh/node_modules/x.js", 2000);
    write("skip/me.bin", 50_000);
    write("big.bin", 2 * 1024 * 1024);
  }

  it("builds a Snapshot with Culprits and Stale marks, then Growth from a second Scan", async () => {
    const data = tempDir();
    const root = join(tempDir(), "tree");
    makeTree(root, 10_000);
    store = new SnapshotStore(data);
    const config = { ...DEFAULT_CONFIG, ignoredFolders: [join(root, "skip")] };
    const progress: ScanProgress[] = [];
    const first = await scan(root, { store, config, gduPath, onProgress: (p) => progress.push(p) });
    expect(first.snapshot.meta.items).toBeGreaterThan(8);
    expect(first.snapshot.file && existsSync(first.snapshot.file)).toBeTruthy();
    expect(first.snapshot.jsonFile && existsSync(first.snapshot.jsonFile)).toBeTruthy();
    expect(progress[0]?.phase).toBe("scanning");
    expect(progress.at(-1)).toMatchObject({ phase: "done" });

    const ctx = { store, config };
    const entries = list(root, {}, ctx).entries.map((e) => e.name);
    expect(entries).toContain("big.bin");
    expect(entries).not.toContain("skip");
    const found = culprits(root, {}, ctx);
    expect(found.items.map((i) => [i.path, i.stale])).toEqual([
      [join(normalizeRoot(root), "old", "node_modules"), true],
      [join(normalizeRoot(root), "fresh", "node_modules"), false],
    ]);

    writeFileSync(join(root, "old", "node_modules", "lib", "more.js"), Buffer.alloc(20_000, 1));
    await scan(root, { store, config, gduPath });
    const g = growth(root, {}, ctx);
    expect(g.change).toBeGreaterThanOrEqual(20_000);
    expect(g.entries[0]).toMatchObject({ name: "old", status: "grew" });
  });

  it("explains a Root that doesn't exist", async () => {
    await expect(scan(join(tempDir(), "missing"), { dataDir: tempDir(), config: DEFAULT_CONFIG, gduPath })).rejects.toThrow(
      RootNotFoundError,
    );
  });
});
