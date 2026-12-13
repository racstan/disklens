import { execSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { readWithTask, readWithUac, setUp, taskInstalled, taskName, taskXml } from "../src/changelog/elevate.ts";
import { journalPosition, journalSize } from "../src/changelog/windows.ts";
import { installFolder, parseRequest } from "../src/changelog/worker.ts";
import { tempDir } from "./helpers.ts";

const at = { kind: "usn", volume: "C", journalId: "1db7e9bd706e54e", usn: "123" };

describe("worker requests", () => {
  it("accepts a read and a set-up", () => {
    expect(parseRequest(JSON.stringify({ op: "read", id: "a-1", root: "C:\\Code", since: at }))).toMatchObject({ op: "read", root: "C:\\Code" });
    const setup = parseRequest(
      JSON.stringify({
        op: "setup",
        id: "b",
        journals: [{ volume: "C", maxBytes: 536870912, deltaBytes: 67108864 }],
        task: { name: "\\DiskLens\\Change log reader (ana)", remove: true },
      }),
    );
    expect(setup).toEqual({
      op: "setup",
      id: "b",
      journals: [{ volume: "C", maxBytes: 536870912, deltaBytes: 67108864 }],
      task: { name: "\\DiskLens\\Change log reader (ana)", remove: true },
    });
  });

  it("refuses anything else, since the worker runs elevated", () => {
    const bad = [
      { op: "read", id: "x", root: "\\\\server\\share", since: at },
      { op: "read", id: "x", root: "C:\\Code", since: { ...at, usn: "1; rm" } },
      { op: "read", id: "../x", root: "C:\\Code", since: at },
      { op: "setup", id: "x", journals: [{ volume: "C:", maxBytes: 1, deltaBytes: 1 }] },
      { op: "setup", id: "x", journals: [{ volume: "C", maxBytes: -1, deltaBytes: 1 }] },
      { op: "setup", id: "x", journals: { volume: "C", maxBytes: 1, deltaBytes: 1 } },
      { op: "setup", id: "x", task: { name: "\\Microsoft\\Windows\\Defrag", remove: true } },
      { op: "delete", id: "x" },
      // The task's definition is built by the worker, never taken from the request.
      { op: "setup", id: "x", task: { name: "\\DiskLens\\Change log reader (ana)", xml: "<Task/>" } },
      { op: "setup", id: "x", task: { name: "\\DiskLens\\Change log reader (ana)", install: true, dataDir: "C:\\d\" --x", user: "ana" } },
      { op: "setup", id: "x", task: { name: "\\DiskLens\\Change log reader (ana)", install: true, dataDir: "relative", user: "ana" } },
      { op: "setup", id: "x", task: { name: "\\DiskLens\\Change log reader (ana)", install: true, dataDir: "C:\\d", user: "<ana>" } },
    ];
    for (const b of bad) expect(() => parseRequest(JSON.stringify(b)), JSON.stringify(b)).toThrow();
  });
});

describe("installing the scheduled task", () => {
  it("takes only the data folder and the user from the request", () => {
    const task = { name: "\\DiskLens\\Change log reader (ana)", install: true, dataDir: "C:\\Users\\ana\\AppData\\Local\\disklens", user: "PC\\ana" };
    expect(parseRequest(JSON.stringify({ op: "setup", id: "c", task }))).toEqual({ op: "setup", id: "c", task });
  });

  it("puts each task's copy of the reader in its own folder under Program Files", () => {
    expect(installFolder("\\DiskLens\\Change log reader (ana)", "C:\\Program Files")).toBe(
      join("C:\\Program Files", "DiskLens", "Change_log_reader_ana_"),
    );
  });
});

describe.runIf(process.platform === "win32")("the scheduled task", () => {
  it("has one name per user and runs the worker on demand, elevated, as that user", () => {
    expect(taskName("ana")).toBe("\\DiskLens\\Change log reader (ana)");
    expect(taskName("a/b<c>")).toBe("\\DiskLens\\Change log reader (a_b_c_)");
    const xml = taskXml({ dataDir: "C:\\Users\\A&B\\AppData\\Local\\disklens", workerPath: "C:\\x\\worker.js", nodePath: "C:\\node\\node.exe", user: "PC\\ana" });
    expect(xml).toContain("<UserId>PC\\ana</UserId>");
    expect(xml).toContain("<RunLevel>HighestAvailable</RunLevel>");
    expect(xml).toContain("<Command>C:\\node\\node.exe</Command>");
    expect(xml).toContain("<Arguments>&quot;C:\\x\\worker.js&quot; --task &quot;C:\\Users\\A&amp;B\\AppData\\Local\\disklens\\changelog\\task&quot;</Arguments>");
    expect(xml).not.toContain("<TimeTrigger>");
  });
});

// GitHub's Windows runners are elevated with no UAC prompt, so the whole round trip runs there.
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workerPath = join(repo, "dist", "changelog", "worker.js");
describe.runIf(process.platform === "win32")("the reader's own copy", () => {
  beforeAll(() => {
    execSync("npx tsc -p tsconfig.build.json", { cwd: repo, stdio: "inherit" });
  }, 120_000);

  it("loads koffi and its native module from the copied folder alone", async () => {
    const folder = tempDir();
    const { copyReader } = (await import(pathToFileURL(workerPath).href)) as typeof import("../src/changelog/worker.ts");
    const { workerPath: copied } = copyReader(folder, { node: false });
    const probe = `import("koffi").then((m) => console.log(typeof m.default.load))`;
    const out = execSync(`node --input-type=module -e "${probe.replace(/"/g, '\\"')}"`, { cwd: dirname(copied), encoding: "utf8" });
    expect(out.trim()).toBe("function");
  }, 30_000);
});

describe.runIf(process.platform === "win32" && process.env.GITHUB_ACTIONS)("elevated reads, for real", () => {
  beforeAll(() => {
    execSync("npx tsc -p tsconfig.build.json", { cwd: repo, stdio: "inherit" });
  }, 120_000);

  async function changedFolder() {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), "disklens-elevate-")));
    const since = (await journalPosition(base))!;
    writeFileSync(join(base, "a.txt"), "a");
    return { base, since };
  }

  it("reads the change log through the worker behind a UAC prompt", async () => {
    const { base, since } = await changedFolder();
    const read = await readWithUac(base, since, { dataDir: tempDir(), workerPath });
    expect(read).toMatchObject({ ok: true });
    if (read.ok) expect(read.changes.map((c) => c.path)).toContain(join(base, "a.txt"));
    rmSync(base, { recursive: true, force: true });
  });

  it("sets the journal's size", async () => {
    const size = (await journalSize(tmpdir()))!;
    expect(size.maxBytes).toBeGreaterThan(0);
    // The size it already has: the call is made for real without changing the runner.
    expect(await setUp({ journals: [size] }, { dataDir: tempDir(), workerPath })).toEqual({ ok: true });
  });

  it("installs the scheduled task, reads through it with no prompt, and removes it", async () => {
    const dataDir = tempDir();
    const name = "\\DiskLens\\Change log reader (ci test)";
    expect(await setUp({ task: "install" }, { dataDir, workerPath, name })).toEqual({ ok: true });
    // The task runs only the copies in Program Files, which only admins can change.
    const folder = installFolder(name, process.env.ProgramFiles ?? "C:\\Program Files");
    try {
      expect(await taskInstalled(name)).toBe(true);
      expect(existsSync(join(folder, "node.exe"))).toBe(true);
      expect(existsSync(join(folder, "changelog", "worker.js"))).toBe(true);
      expect(existsSync(join(folder, "node_modules", "koffi", "package.json"))).toBe(true);
      const { base, since } = await changedFolder();
      const read = await readWithTask(base, since, { dataDir, name, timeoutMs: 60_000 });
      expect(read).toMatchObject({ ok: true });
      if (read.ok) expect(read.changes.map((c) => c.path)).toContain(join(base, "a.txt"));
    } finally {
      expect(await setUp({ task: "remove" }, { dataDir, workerPath, name })).toEqual({ ok: true });
    }
    expect(await taskInstalled(name)).toBe(false);
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(join(dataDir, "changelog", "task"))).toBe(true);
  }, 120_000);
});
