// The Dashboard's local web server (`disklens ui`): serves the page built into dist/ui and a JSON API over
// the same DiskLens operations the CLI and MCP server use, so all three agree. It listens on 127.0.0.1
// only, answers only requests addressed to localhost (no DNS rebinding) and takes changes only as JSON
// from its own page (no cross-site posts). Read-only: nothing here deletes the User's files. The one
// removal is DiskLens's own Snapshots, when the User forgets a Root or clears them all.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join, normalize, sep } from "node:path";
import { disableQuickRescans, enableQuickRescans, quickRescanStatus } from "../changelog/setting.js";
import { type Config, ConfigError, saveConfig } from "../config.js";
import { DiskLens } from "../operations.js";
import { children, NoGrowthError, NoSnapshotError, PathNotInSnapshotError, snapshotFor } from "../queries.js";
import { normalizeRoot } from "../roots.js";
import { RootNotFoundError } from "../scan.js";

export const DEFAULT_PORT = 4848;

/** The message for a Snapshot that couldn't be deleted (a Scan is running, or another program has it open). */
function inUse(error: unknown): string {
  const message = (error as Error).message;
  if (message.startsWith("A Scan")) return message;
  return `Some Snapshots are in use by another DiskLens program (such as the MCP server), so they weren't all removed. Close it and try again. (${message})`;
}
export const APP_ID = "disklens";

export interface DashboardOptions {
  lens?: DiskLens;
  port?: number;
  /** The built page (dist/ui). */
  uiDir: string;
  version?: string;
  /** For tests: stands in for opening Explorer / Finder / the file manager. */
  reveal?: (target: RevealTarget) => void;
  platform?: NodeJS.Platform;
}

export interface Dashboard {
  url: string;
  port: number;
  server: Server;
  close(): Promise<void>;
}

export interface RevealTarget {
  /** The folder to open. */
  folder: string;
  /** A file inside it to select, if the path was a file. */
  select?: string;
}

export class PortInUseError extends Error {
  override name = "PortInUseError";
}

class HttpError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".map": "application/json",
};

/** Opens a folder (and selects a file in it) in the system's file manager. Never runs or deletes anything. */
export function revealInFileManager(target: RevealTarget, platform: NodeJS.Platform = process.platform): void {
  let command: string;
  let args: string[];
  let verbatim = false;
  if (platform === "win32") {
    command = "explorer.exe";
    // Explorer parses its own command line; Windows paths can't contain quotes, so this is safe.
    args = [target.select ? `/select,"${target.select}"` : `"${target.folder}"`];
    verbatim = true;
  } else if (platform === "darwin") {
    command = "open";
    args = target.select ? ["-R", target.select] : [target.folder];
  } else {
    command = "xdg-open";
    args = [target.folder];
  }
  try {
    spawn(command, args, { stdio: "ignore", detached: true, windowsVerbatimArguments: verbatim }).on("error", () => undefined).unref();
  } catch {
    // Nothing to do: the path can still be copied.
  }
}

export function openInBrowser(url: string, platform: NodeJS.Platform = process.platform): void {
  const [command, args] = platform === "win32" ? ["explorer.exe", [url]] : platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    spawn(command as string, args as string[], { stdio: "ignore", detached: true }).on("error", () => undefined).unref();
  } catch {
    // The address is printed anyway.
  }
}

/** Asks a port whether a DiskLens Dashboard answers there. */
export async function findRunningDashboard(port: number, timeoutMs = 1000): Promise<string | undefined> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/info`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return undefined;
    const info = (await r.json()) as { app?: unknown };
    return info.app === APP_ID ? `http://localhost:${port}/` : undefined;
  } catch {
    return undefined;
  }
}

function sameFolder(a: string, b: string, platform: NodeJS.Platform): boolean {
  return platform === "win32" || platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * What "Open in Explorer" may open for a path: a folder in a Snapshot, or a file whose folder is in one.
 * Anything else (a path no Snapshot covers, a folder that isn't there any more) is refused.
 */
export function revealTarget(lens: DiskLens, path: string, platform: NodeJS.Platform = process.platform): RevealTarget {
  if (typeof path !== "string" || path.trim() === "") throw new HttpError(400, "Give the path to open.");
  const target = normalizeRoot(path);
  const inSnapshot = (folder: string): boolean => {
    const snap = snapshotFor(folder, lens.store);
    if (!snap) return false;
    const row = snap.db.prepare("SELECT path FROM dirs WHERE path = ? COLLATE NOCASE").all(folder) as Array<{ path: string }>;
    return row.some((r) => sameFolder(r.path, folder, platform));
  };
  let isDir = false;
  let exists = false;
  try {
    const s = statSync(target);
    exists = true;
    isDir = s.isDirectory();
  } catch {
    // Gone since the Scan.
  }
  if (!exists) throw new HttpError(404, `${target} isn't there any more. Scan again to update the Snapshot.`, "gone");
  if (isDir) {
    if (!inSnapshot(target)) throw new HttpError(403, `${target} isn't a folder in any Snapshot.`, "not-in-snapshot");
    return { folder: target };
  }
  const folder = dirname(target);
  if (!inSnapshot(folder)) throw new HttpError(403, `${target} isn't in any Snapshot.`, "not-in-snapshot");
  return { folder, select: target };
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) throw new HttpError(413, "Request too large.");
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "The request body must be a JSON object.");
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(text);
}

function errorStatus(error: unknown): { status: number; code?: string; message: string } {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof HttpError) return { status: error.status, code: error.code, message };
  if (error instanceof NoGrowthError) return { status: 409, code: "no-growth", message };
  if (error instanceof NoSnapshotError) return { status: 404, code: "no-snapshot", message };
  if (error instanceof PathNotInSnapshotError) return { status: 404, code: "not-in-snapshot", message };
  if (error instanceof RootNotFoundError) return { status: 404, code: "no-folder", message };
  if (error instanceof ConfigError) return { status: 400, code: "bad-config", message };
  return { status: 500, message };
}

function query(url: URL, name: string): string {
  const v = url.searchParams.get(name);
  if (!v) throw new HttpError(400, `Give ${name}.`);
  return v;
}

const CONFIG_KEYS: Array<keyof Config> = ["keepSnapshots", "sizeType", "indexMinFileSize", "staleAgeDays", "ignoredFolders"];

export function createDashboard(options: DashboardOptions): { handle(req: IncomingMessage, res: ServerResponse): Promise<void>; lens: DiskLens } {
  const lens = options.lens ?? new DiskLens();
  const platform = options.platform ?? process.platform;
  const reveal = options.reveal ?? ((t: RevealTarget) => revealInFileManager(t, platform));
  const uiDir = normalize(options.uiDir).replace(/[\\/]+$/, "");

  const settings = async () => ({
    config: lens.config(),
    dataDir: lens.dataDir,
    savedSize: lens.store.savedSize(),
    quickRescans: await quickRescanStatus(lens.config(), lens.dataDir),
  });

  const api = async (method: string, url: URL, req: IncomingMessage): Promise<unknown> => {
    const route = `${method} ${url.pathname}`;
    switch (route) {
      case "GET /api/info":
        return { app: APP_ID, version: options.version ?? "", platform, sizeLabel: platform === "win32" ? "Size" : "Disk usage" };
      case "GET /api/overview": {
        const root = url.searchParams.get("root") ?? undefined;
        return lens.overview(root);
      }
      case "GET /api/children":
        return children(query(url, "path"), { limit: Number(url.searchParams.get("limit")) || 1000 }, {
          store: lens.store,
          config: lens.config(),
        });
      case "GET /api/culprits":
        return lens.culprits({ under: query(url, "root"), limit: 1000 });
      case "GET /api/growth":
        return lens.growth(query(url, "root"), { limit: 50 });
      case "GET /api/scans":
        return lens.scanStatus();
      case "GET /api/settings":
        return settings();
      case "POST /api/quick-rescans": {
        // Turning quick Rescans on or off, or changing how they get admin rights, can change the drives
        // (the change log's size, the scheduled task) behind a UAC prompt on this PC.
        const body = await readJson(req);
        if (typeof body.on !== "boolean") throw new HttpError(400, "Say whether quick Rescans are to be on.");
        if (body.admin !== undefined && body.admin !== "prompt" && body.admin !== "task") throw new HttpError(400, 'admin must be "prompt" or "task".');
        const ctx = { dataDir: lens.dataDir, config: lens.config() };
        const result = body.on
          ? await enableQuickRescans(
              {
                ...(body.admin !== undefined && { admin: body.admin as "prompt" | "task" }),
                ...(body.growJournal === true && { enlargeFor: lens.store.all().map((s) => s.meta.root) }),
              },
              ctx,
            )
          : await disableQuickRescans(ctx);
        return { ...(await settings()), ...(!result.ok && { error: result.error }) };
      }
      case "POST /api/scan": {
        const body = await readJson(req);
        if (typeof body.path !== "string" || !body.path) throw new HttpError(400, "Give the folder or drive to scan.");
        const { done, ...result } = lens.startScans({ path: body.path });
        done.catch(() => undefined);
        return result;
      }
      case "POST /api/settings": {
        const body = await readJson(req);
        const changes: Partial<Config> = {};
        for (const key of Object.keys(body)) {
          if (!CONFIG_KEYS.includes(key as keyof Config)) throw new HttpError(400, `Unknown setting "${key}".`);
          (changes as Record<string, unknown>)[key] = body[key];
        }
        saveConfig(changes, lens.dataDir);
        return settings();
      }
      case "POST /api/snapshots/delete-saved": {
        try {
          return lens.forgetAll();
        } catch (error) {
          throw new HttpError(409, inUse(error), "in-use");
        }
      }
      case "POST /api/snapshots/forget": {
        const body = await readJson(req);
        if (typeof body.root !== "string" || !body.root) throw new HttpError(400, "Give the Root to forget.");
        try {
          return lens.forget(body.root);
        } catch (error) {
          throw new HttpError(409, inUse(error), "in-use");
        }
      }
      case "POST /api/reveal": {
        const body = await readJson(req);
        const target = revealTarget(lens, body.path as string, platform);
        reveal(target);
        return { opened: target.folder, ...(target.select ? { selected: target.select } : {}) };
      }
      default:
        throw new HttpError(404, `No such API: ${route}.`);
    }
  };

  const serveFile = (pathname: string, res: ServerResponse) => {
    const rel = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
    const file = normalize(join(uiDir, rel));
    if (!file.startsWith(uiDir + sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
    res.end(readFileSync(file));
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      // Only requests addressed to this computer by name: a page on another site can't reach us
      // through a DNS name that points at 127.0.0.1.
      const host = (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
      if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new HttpError(403, "Open the Dashboard at http://localhost.");
      const url = new URL(req.url ?? "/", "http://localhost");
      const method = req.method ?? "GET";
      if (method === "POST") {
        // Changes come only from the Dashboard's own page: JSON (which a cross-site form can't send
        // without a CORS preflight we never answer) and, when the browser says, from our own origin.
        const type = req.headers["content-type"] ?? "";
        if (!type.startsWith("application/json")) throw new HttpError(415, "Send JSON.");
        const origin = req.headers.origin;
        if (origin) {
          const o = new URL(origin);
          if (!["localhost", "127.0.0.1", "[::1]"].includes(o.hostname.toLowerCase()) || o.host !== req.headers.host) {
            throw new HttpError(403, "Changes are only taken from the Dashboard's own page.");
          }
        }
      } else if (method !== "GET" && method !== "HEAD") {
        throw new HttpError(405, "Not allowed.");
      }
      if (url.pathname.startsWith("/api/")) {
        send(res, 200, await api(method, url, req));
        return;
      }
      serveFile(url.pathname, res);
    } catch (error) {
      const { status, code, message } = errorStatus(error);
      send(res, status, { error: message, ...(code ? { code } : {}) });
    }
  };

  return { handle, lens };
}

/** Starts the Dashboard on 127.0.0.1 (port 4848 unless told otherwise; 0 picks a free one). */
export async function startDashboard(options: DashboardOptions): Promise<Dashboard> {
  const { handle } = createDashboard(options);
  const server = createServer((req, res) => void handle(req, res));
  const port = options.port ?? DEFAULT_PORT;
  await new Promise<void>((resolve, reject) => {
    server.once("error", (error: NodeJS.ErrnoException) =>
      reject(error.code === "EADDRINUSE" ? new PortInUseError(`Port ${port} is in use by another program. Try disklens ui --port <n>.`) : error),
    );
    server.listen(port, "127.0.0.1", () => resolve());
  });
  const actual = (server.address() as AddressInfo).port;
  return {
    url: `http://localhost:${actual}/`,
    port: actual,
    server,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
