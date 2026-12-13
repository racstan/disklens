import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join, sep } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type Dashboard, type RevealTarget, startDashboard } from "../src/dashboard/server.ts";
import { DiskLens } from "../src/operations.ts";
import type { ChildrenResult } from "../src/queries.ts";
import type { SnapshotStore } from "../src/snapshot/store.ts";
import { DAY, DAY0, dir, file, newStore, type Node, snapshotOf, tempDir } from "./helpers.ts";

const old = DAY0 - 200 * DAY;

/** A real folder on disk (so Open in Explorer can check it), with a Snapshot of the same shape. */
function realTree(): { root: string; tree: Node } {
  const root = tempDir("disklens-ui-");
  mkdirSync(join(root, "app", "node_modules"), { recursive: true });
  mkdirSync(join(root, "Videos"), { recursive: true });
  writeFileSync(join(root, "Videos", "big.mp4"), "x");
  const tree = dir(root, [
    dir("app", [dir(".git", [file("HEAD", 10, old)]), file("package.json", 10, old), dir("node_modules", [file("react.js", 300_000, DAY0), file("a.js", 10)])]),
    dir("Videos", [file("big.mp4", 2_000_000, DAY0), file("tiny.txt", 10)]),
    file("notes.txt", 20),
  ]);
  return { root, tree };
}

let store: SnapshotStore | undefined;
let dashboard: Dashboard | undefined;
afterEach(async () => {
  await dashboard?.close();
  store?.closeAll();
  dashboard = undefined;
  store = undefined;
});

async function setup() {
  const { root, tree } = realTree();
  store = newStore();
  snapshotOf(store, tree);
  const lens = new DiskLens({ store, now: () => DAY0 * 1000 + 3600_000 });
  const uiDir = tempDir("disklens-uidir-");
  writeFileSync(join(uiDir, "index.html"), "<!doctype html><title>DiskLens</title>");
  const revealed: RevealTarget[] = [];
  dashboard = await startDashboard({ lens, port: 0, uiDir: uiDir + sep, platform: "win32", reveal: (t) => revealed.push(t) });
  const base = `http://localhost:${dashboard.port}`;
  const get = async (path: string) => {
    const r = await fetch(base + path);
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  const post = async (path: string, body: unknown) => {
    const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  return { root, lens, base, get, post, revealed, port: dashboard.port };
}

function raw(port: number, method: string, path: string, headers: Record<string, string>, body = ""): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("error", reject);
    req.end(body);
  });
}

describe("Dashboard server", () => {
  it("serves the page and says what it is", async () => {
    const { base, get } = await setup();
    const page = await fetch(base + "/");
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain("DiskLens");
    expect((await fetch(base + "/../package.json")).status).toBe(404);
    expect((await get("/api/info")).body).toMatchObject({ app: "disklens", platform: "win32", sizeLabel: "Size" });
  });

  it("lists a folder's children with file and folder counts, Culprits and Stale marks", async () => {
    const { root, get } = await setup();
    const top = (await get(`/api/children?path=${encodeURIComponent(root)}`)).body as unknown as ChildrenResult;
    expect(top.folders).toBe(4);
    expect(top.files).toBe(7);
    expect(top.entries.map((e) => e.name)).toEqual(["Videos", "app", "(smaller files)"]);
    const app = top.entries[1]!;
    expect(app).toMatchObject({ type: "folder", folders: 2, files: 4 });
    const inApp = (await get(`/api/children?path=${encodeURIComponent(app.path)}`)).body as unknown as ChildrenResult;
    const nm = inApp.entries.find((e) => e.name === "node_modules")!;
    expect(nm.culprit).toMatchObject({ kind: "node-modules", kindName: expect.any(String), stale: true });
    expect(nm.culprit?.command).toBeTruthy();
    const small = top.entries.at(-1)!;
    expect(small).toMatchObject({ type: "other files", size: 20, files: 1 });
  });

  it("answers Culprits, scans and settings, and explains when there is no Growth", async () => {
    const { root, get, post } = await setup();
    const c = (await get(`/api/culprits?root=${encodeURIComponent(root)}`)).body;
    expect((c.items as Array<{ kind: string }>).map((i) => i.kind)).toContain("node-modules");
    const g = await get(`/api/growth?root=${encodeURIComponent(root)}`);
    expect(g.status).toBe(409);
    expect(g.body).toMatchObject({ code: "no-growth" });
    expect((await get("/api/scans")).body).toEqual({ scans: [] });
    expect((await get("/api/children?path=Z:\\nowhere")).status).toBe(404);

    const s = await post("/api/settings", { staleAgeDays: 30 });
    expect(s.body).toMatchObject({ config: { staleAgeDays: 30, keepSnapshots: true } });
    expect((await post("/api/settings", { nope: 1 })).status).toBe(400);
    expect((await post("/api/settings", { staleAgeDays: -1 })).status).toBe(400);
    // Forgetting one Root, then deleting every Snapshot (allowed whether or not Keep Snapshots is on).
    const roots = (await get("/api/overview")).body.snapshots as Array<{ root: string }>;
    expect((await post("/api/snapshots/forget", {})).status).toBe(400);
    const f = await post("/api/snapshots/forget", { root: join(tempDir("disklens-none-"), "x") });
    expect(f.status).toBe(200);
    expect(f.body.forgotten).toBe(false);
    expect(roots.length).toBeGreaterThan(0);
    const before = (await get("/api/settings")).body.savedSize as number;
    expect(before).toBeGreaterThan(0);
    const d = await post("/api/snapshots/delete-saved", {});
    expect(d.status).toBe(200);
    expect(d.body).toEqual({ savedSize: 0 });
  });

  it("turns quick Rescans on and off, and can't set them through plain settings", async () => {
    const { get, post } = await setup();
    const before = (await get("/api/settings")).body.quickRescans as Record<string, unknown>;
    expect(before).toMatchObject({ on: false, admin: "prompt", supported: process.platform !== "linux" });
    expect(before.warning).toContain("sends nothing anywhere");
    expect((await post("/api/settings", { quickRescans: true })).status).toBe(400);
    expect((await post("/api/quick-rescans", {})).status).toBe(400);
    expect((await post("/api/quick-rescans", { on: true, admin: "service" })).status).toBe(400);
    const on = await post("/api/quick-rescans", { on: true });
    if (process.platform === "linux") {
      expect(on.body).toMatchObject({ config: { quickRescans: false }, error: expect.stringContaining("Linux") });
      return;
    }
    // Prompt mode, no bigger change log: nothing on the drive changes, so no admin prompt.
    expect(on.body).toMatchObject({ config: { quickRescans: true }, quickRescans: { on: true } });
    expect(on.body.error).toBeUndefined();
    expect((await post("/api/quick-rescans", { on: false })).body).toMatchObject({ config: { quickRescans: false } });
  });

  it("opens only folders and files inside a Snapshot", async () => {
    const { root, post, revealed } = await setup();
    expect((await post("/api/reveal", { path: join(root, "Videos") })).status).toBe(200);
    expect((await post("/api/reveal", { path: join(root, "Videos", "big.mp4") })).status).toBe(200);
    expect(revealed).toEqual([{ folder: join(root, "Videos") }, { folder: join(root, "Videos"), select: join(root, "Videos", "big.mp4") }]);
    const outside = await post("/api/reveal", { path: tempDir("disklens-outside-") });
    expect(outside.status).toBe(403);
    expect((await post("/api/reveal", { path: join(root, "gone") })).status).toBe(404);
    expect((await post("/api/reveal", {})).status).toBe(400);
    expect(revealed).toHaveLength(2);
  });

  it("refuses other hosts, cross-site posts and non-JSON posts", async () => {
    const { port, root } = await setup();
    const body = JSON.stringify({ path: root });
    expect(await raw(port, "GET", "/api/info", { host: "evil.example" })).toBe(403);
    expect(await raw(port, "POST", "/api/reveal", { host: `localhost:${port}`, "content-type": "text/plain" }, body)).toBe(415);
    expect(await raw(port, "POST", "/api/reveal", { host: `localhost:${port}`, "content-type": "application/json", origin: "http://evil.example" }, body)).toBe(403);
    expect(await raw(port, "DELETE", "/api/info", { host: `localhost:${port}` })).toBe(405);
    expect(await raw(port, "POST", "/api/reveal", { host: `localhost:${port}`, "content-type": "application/json", origin: `http://localhost:${port}` }, body)).toBe(200);
  });
});
