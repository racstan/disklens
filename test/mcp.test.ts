import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "../src/mcp/server.ts";
import { DiskLens } from "../src/operations.ts";
import type { ScanOptions, ScanResult } from "../src/scan.ts";
import { DAY, DAY0, dir, file, newStore, snapshotOf, tempDir } from "./helpers.ts";

const WIN = process.platform === "win32";
const ROOT = WIN ? "C:\\Users\\ana" : "/home/ana";
const old = DAY0 - 200 * DAY;
const tree = (name = ROOT) =>
  dir(name, [
    dir("app", [dir(".git", [file("HEAD", 10, old)]), file("package.json", 10, old), dir("node_modules", [file("x.js", 300_000, DAY0)])]),
    file("big.iso", 2_000_000, DAY0),
  ]);

const clients: Client[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
});

async function connect(lens: DiskLens): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(lens).connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  clients.push(client);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  return { isError: r.isError ?? false, text: r.content[0]!.text };
}

describe("MCP server", () => {
  it("offers the seven operations, all but scan read-only, and points Agents at overview first", async () => {
    const client = await connect(new DiskLens({ dataDir: tempDir() }));
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["culprits", "growth", "largest", "list", "overview", "scan", "scan_status"]);
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(t.name !== "scan");
    expect(tools.find((t) => t.name === "overview")!.description).toMatch(/^Start here, with no root/);
    expect(client.getInstructions()).toContain("Start with overview and no root");
  });

  it("answers overview and culprits exactly as the CLI's --json does", async () => {
    const store = newStore();
    snapshotOf(store, tree());
    const lens = new DiskLens({ store, now: () => DAY0 * 1000 + 60 * 60_000 });
    const client = await connect(lens);
    const ov = await call(client, "overview");
    expect(JSON.parse(ov.text).snapshots[0]).toMatchObject({ root: ROOT, age: "1 hour ago" });
    const withRoot = JSON.parse((await call(client, "overview", { root: ROOT })).text);
    expect(withRoot).toEqual(JSON.parse(JSON.stringify(lens.overview(ROOT))));
    const cul = JSON.parse((await call(client, "culprits", { under: ROOT, stale_only: true })).text);
    expect(cul.snapshot.age).toBe("1 hour ago");
    expect(cul.items).toEqual([expect.objectContaining({ kind: "node-modules", stale: true })]);
    const largest = JSON.parse((await call(client, "largest", { under: ROOT, limit: 1 })).text);
    expect(largest.entries[0].name).toBe("big.iso");
    const listed = JSON.parse((await call(client, "list", { path: ROOT, depth: 2 })).text);
    expect(listed.entries.find((e: { name: string }) => e.name === "app").children.length).toBeGreaterThan(0);
  });

  it("returns errors as tool errors", async () => {
    const client = await connect(new DiskLens({ dataDir: tempDir() }));
    const r = await call(client, "growth", { path: ROOT });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("Scan it first");
    expect((await call(client, "scan", { path: `${ROOT}-missing-${Date.now()}` })).text).toContain("There is no folder");
  });

  it("starts a Scan and returns at once; scan_status follows it to done", async () => {
    const store = newStore();
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    const scanner = async (root: string, options: ScanOptions = {}): Promise<ScanResult> => {
      options.onProgress?.({ root, phase: "indexing", elapsedMs: 10, items: 3 });
      await gate;
      const snapshot = snapshotOf(store, tree(root), { takenAt: Date.now() });
      return { snapshot, durationMs: 20, unreadable: 1 };
    };
    const lens = new DiskLens({ store, scanner });
    const client = await connect(lens);
    const target = tempDir();
    const started = JSON.parse((await call(client, "scan", { path: target })).text);
    expect(started.scans[0].status).toMatch(/queued|running/);
    await new Promise((r) => setTimeout(r, 10));
    const running = JSON.parse((await call(client, "scan_status")).text);
    expect(running.scans[0]).toMatchObject({ status: "running", phase: "indexing", items: 3 });
    expect(running.scans[0].snapshot).toBeUndefined();
    finish();
    await new Promise((r) => setTimeout(r, 10));
    const done = JSON.parse((await call(client, "scan_status", { path: target })).text);
    expect(done.scans[0]).toMatchObject({ status: "done", unreadable: 1, snapshot: { age: "just now" } });
  });
});
