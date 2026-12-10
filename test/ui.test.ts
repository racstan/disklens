import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { type Io, runCommand } from "../src/commands/index.ts";
import { runDashboard } from "../src/dashboard/command.ts";
import { DiskLens } from "../src/operations.ts";
import type { TreeRow } from "../src/queries.ts";
import { badgeHue, bytes, day, percent, shortAge } from "../src/ui/format.ts";
import { groupCulprits, sortRows } from "../src/ui/tree.ts";
import { newStore } from "./helpers.ts";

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

describe("Dashboard formatting", () => {
  it("shows sizes, dates, ages and shares", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(8.6 * 1024 ** 3)).toBe("8.6 GB");
    expect(bytes(-42.2 * 1024 ** 2)).toBe("-42.2 MB");
    expect(day("2026-12-07T10:00:00Z")).toBe("Dec 7, 2026");
    expect(day(undefined)).toBe("");
    expect(shortAge("3 hours ago")).toBe("3 h ago");
    expect(shortAge("1 minute ago")).toBe("1 min ago");
    expect(percent(1, 3)).toBe(33.3);
    expect(percent(5, 0)).toBe(0);
    expect(badgeHue("node-modules")).toBe("deps");
    expect(badgeHue("npm-cache")).toBe("cache");
    expect(badgeHue("winsxs")).toBe("other");
  });

  it("sorts tree rows, keeping the smaller files last", () => {
    const rows: TreeRow[] = [
      { name: "b", path: "b", type: "folder", size: 10, files: 5 },
      { name: "(smaller files)", path: ".", type: "other files", size: 50 },
      { name: "A", path: "A", type: "file", size: 30 },
    ];
    expect(sortRows(rows, { col: "size", desc: true }).map((r) => r.name)).toEqual(["A", "b", "(smaller files)"]);
    expect(sortRows(rows, { col: "name", desc: false }).map((r) => r.name)).toEqual(["A", "b", "(smaller files)"]);
    expect(sortRows(rows, { col: "files", desc: true }).map((r) => r.name)).toEqual(["b", "A", "(smaller files)"]);
  });

  it("puts Culprit kinds with Stale Culprits first, and Stale items first in each", () => {
    const kinds = [
      { id: "rust-target", size: 100, staleSize: 0 },
      { id: "node-modules", size: 10, staleSize: 2 },
    ];
    const items = [
      { kind: "node-modules", size: 8, stale: false },
      { kind: "node-modules", size: 2, stale: true },
      { kind: "rust-target", size: 100, stale: false },
    ];
    const groups = groupCulprits(kinds, items);
    expect(groups.map((g) => g.kind.id)).toEqual(["node-modules", "rust-target"]);
    expect(groups[0]!.items.map((i) => i.stale)).toEqual([true, false]);
  });
});

describe("disklens ui", () => {
  it("serves the Dashboard until told to stop", async () => {
    const io = capture();
    const lens = new DiskLens({ store: newStore() });
    let stop!: () => void;
    const until = new Promise<void>((r) => (stop = r));
    const run = runDashboard({ io, lens, port: 0, open: false, until });
    for (let i = 0; i < 50 && !io.stdout.includes("Dashboard:"); i++) await new Promise((r) => setTimeout(r, 20));
    const url = /Dashboard: (\S+)/.exec(io.stdout)?.[1];
    expect(url).toMatch(/^http:\/\/localhost:\d+\/$/);
    expect(await (await fetch(`${url}api/info`)).json()).toMatchObject({ app: "disklens" });
    stop();
    expect(await run).toBe(0);
    lens.store.closeAll();
  });

  it("says so when the port asked for is taken", async () => {
    const other = createServer();
    await new Promise<void>((r) => other.listen(0, "127.0.0.1", () => r()));
    const port = (other.address() as AddressInfo).port;
    const io = capture();
    const code = await runCommand(["ui", "--port", String(port), "--no-open"], io, new DiskLens({ store: newStore() }));
    other.close();
    expect(code).toBe(1);
    expect(io.stderr).toContain(`Port ${port} is in use`);
    expect(await runCommand(["ui", "--port", "nope"], capture(), new DiskLens({ store: newStore() }))).toBe(2);
  });
});
