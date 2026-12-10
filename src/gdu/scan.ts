// Runs gdu over one Root, read-only and non-interactive, and streams its JSON export out.
// gdu prints nothing while it walks when its output is piped, and writes the whole JSON only once the
// walk is done; Scan progress is therefore elapsed time first, then items read as the JSON streams in.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { normalizeRoot, rootKey } from "../roots.js";
import { resolveGduBinary } from "./binary.js";

/** The folders gdu ignores by default on Linux; passing -i replaces them, so we pass them again. */
const UNIX_PSEUDO_FS = ["/proc", "/dev", "/sys", "/run"];

export interface GduArgsOptions {
  ignoredFolders?: string[];
  logFile: string;
  platform?: string;
  /** gdu's --sequential: much faster on a spinning hard drive. */
  sequential?: boolean;
}

/** The gdu command line for one Root. Its delete, shell and file-view features stay off (docs/adr/0002). */
export function gduArgs(root: string, options: GduArgsOptions): string[] {
  const platform = options.platform ?? process.platform;
  const ignored = [...(options.ignoredFolders ?? [])];
  if (platform === "linux") ignored.push(...UNIX_PSEUDO_FS);
  const args = [
    "--non-interactive",
    "--no-progress",
    "--no-delete",
    "--no-spawn-shell",
    "--no-view-file",
    // Ignore the User's own ~/.gdu.yaml, so their gdu settings can't change what a Scan measures.
    "--config-file",
    join(tmpdir(), "disklens-no-gdu-config.yaml"),
    "--log-file",
    options.logFile,
    "--output-file",
    "-",
  ];
  if (options.sequential) args.push("--sequential");
  if (ignored.length > 0) args.push("--ignore-dirs", ignored.join(","));
  args.push(root);
  return args;
}

/**
 * The folders gdu couldn't read, from its log. gdu logs each one as
 * `msg="open C:\\path: Access is denied."` (or `lstat` / `readdirent`), at info level.
 */
export function unreadableFromLog(log: string): string[] {
  const found = new Set<string>();
  for (const line of log.split(/\r?\n/)) {
    const m = /msg="(?:open|lstat|readdirent|readdir|read|stat) (.+): ([^:]*)"\s*$/.exec(line);
    if (!m) continue;
    const reason = m[2]!.toLowerCase();
    if (!/denied|permission|not permitted|cannot access|being used/.test(reason)) continue;
    found.add(m[1]!.replace(/\\(["\\])/g, "$1"));
  }
  return [...found];
}

export interface GduRun {
  /** gdu's JSON export, as it is written. */
  stdout: Readable;
  /** Settles when gdu exits: the folders it couldn't read, or an error if it failed. */
  done: Promise<{ unreadable: string[] }>;
  /** Stops gdu. */
  kill(): void;
}

export class GduScanError extends Error {
  override name = "GduScanError";
}

export interface RunGduOptions {
  ignoredFolders?: string[];
  gduPath?: string;
  sequential?: boolean;
}

export function runGdu(root: string, options: RunGduOptions = {}): GduRun {
  const binary = options.gduPath ?? resolveGduBinary();
  const logDir = join(tmpdir(), "disklens");
  mkdirSync(logDir, { recursive: true });
  const logFile = join(logDir, `gdu-${process.pid}-${Date.now()}.log`);
  const child = spawn(binary, gduArgs(root, { ignoredFolders: options.ignoredFolders, logFile, sequential: options.sequential }), {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    if (stderr.length < 10_000) stderr += chunk;
  });
  const done = new Promise<{ unreadable: string[] }>((resolveDone, reject) => {
    child.on("error", (error) => reject(new GduScanError(`Couldn't start gdu (${binary}): ${error.message}`)));
    child.on("close", (code, signal) => {
      let log = "";
      try {
        log = readFileSync(logFile, "utf8");
      } catch {
        // gdu makes no log when it fails before starting.
      }
      rmSync(logFile, { force: true });
      if (code === 0) resolveDone({ unreadable: unreadableFromLog(log) });
      else {
        const why = stderr.trim() || (signal ? `stopped by ${signal}` : `exit code ${code}`);
        reject(new GduScanError(`gdu failed scanning ${root}: ${why}`));
      }
    });
  });
  return { stdout: child.stdout, done, kill: () => child.kill() };
}

// ---- One Scan per Root at a time ----

export interface ScanLockInfo {
  root: string;
  pid: number;
  startedAt: number;
}

export class ScanInProgressError extends Error {
  override name = "ScanInProgressError";
  readonly info: ScanLockInfo;
  constructor(info: ScanLockInfo) {
    super(`A Scan of ${info.root} is already running (process ${info.pid}, started ${new Date(info.startedAt).toISOString()}).`);
    this.info = info;
  }
}

function lockFile(dataDir: string, root: string): string {
  return join(dataDir, "locks", `${rootKey(root)}.lock`);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The running Scan of this Root, if any. A lock left by a process that has died doesn't count. */
export function readScanLock(dataDir: string, root: string): ScanLockInfo | undefined {
  try {
    const info = JSON.parse(readFileSync(lockFile(dataDir, root), "utf8")) as ScanLockInfo;
    return isAlive(info.pid) ? info : undefined;
  } catch {
    return undefined;
  }
}

/** Takes the Root's lock, or throws ScanInProgressError. Returns the function that releases it. */
export function acquireScanLock(dataDir: string, root: string): () => void {
  const normalized = normalizeRoot(root);
  const file = lockFile(dataDir, normalized);
  mkdirSync(join(dataDir, "locks"), { recursive: true });
  const info: ScanLockInfo = { root: normalized, pid: process.pid, startedAt: Date.now() };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, JSON.stringify(info), { flag: "wx" });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        rmSync(file, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const holder = readScanLock(dataDir, normalized);
      if (holder) throw new ScanInProgressError(holder);
      rmSync(file, { force: true }); // left behind by a process that died
    }
  }
  throw new ScanInProgressError(info);
}
