// The part of quick Rescans that runs elevated on Windows (docs/adr/0005). It reads the drive's change
// log and keeps only the changes under the asked-for Root, and it makes the settings' one-time changes:
// the journal's size and the scheduled task. It reads requests from, and writes results to, files in
// the asking User's DiskLens data folder.
//
//   node worker.js <request.json> <result.json>   one request, behind a UAC prompt
//   node worker.js --task <folder>                the scheduled task: every read request in <folder>
//
// The scheduled task only reads the change log: set-up requests need a UAC prompt each time.
//
// The task runs with no prompt, so everything it runs must be something only an admin can change.
// Installing it copies Node, this worker, its reader and koffi into Program Files and points the task
// there; the task's definition is built here, from the request's checked fields, not taken from a file
// the User could change.
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChangeLogPosition, ChangeLogRead } from "./types.js";
import { readChangesSince } from "./windows.js";

export interface ReadRequest {
  op: "read";
  id: string;
  root: string;
  since: ChangeLogPosition;
}

export interface SetupRequest {
  op: "setup";
  id: string;
  /** Sets the change log's size on drives (`fsutil usn createjournal`). */
  journals?: { volume: string; maxBytes: number; deltaBytes: number }[];
  /**
   * Installs the scheduled task for this Windows user, taking requests from that DiskLens data folder,
   * or removes it.
   */
  task?: { name: string; install: true; dataDir: string; user: string } | { name: string; remove: true };
}

export type WorkerRequest = ReadRequest | SetupRequest;

export type SetupResult = { ok: true } | { ok: false; error: string };

/** Checks a request read from a file, since this process runs elevated. */
export function parseRequest(text: string): WorkerRequest {
  const r = JSON.parse(text) as Record<string, unknown>;
  if (typeof r.id !== "string" || !/^[a-z0-9-]{1,64}$/i.test(r.id)) throw new Error("bad request id");
  if (r.op === "read") {
    const since = r.since as Record<string, unknown> | undefined;
    if (typeof r.root !== "string" || !/^[A-Za-z]:\\/.test(r.root)) throw new Error("bad root");
    if (!since || since.kind !== "usn" || typeof since.volume !== "string" || typeof since.journalId !== "string" || typeof since.usn !== "string") {
      throw new Error("bad position");
    }
    if (!/^[A-Za-z]$/.test(since.volume) || !/^[0-9a-f]+$/i.test(since.journalId) || !/^[0-9]+$/.test(since.usn)) throw new Error("bad position");
    return { op: "read", id: r.id, root: r.root, since: since as ChangeLogPosition };
  }
  if (r.op === "setup") {
    const out: SetupRequest = { op: "setup", id: r.id };
    if (r.journals !== undefined) {
      if (!Array.isArray(r.journals) || r.journals.length > 26) throw new Error("bad journals");
      out.journals = (r.journals as Record<string, unknown>[]).map((j) => {
        if (typeof j.volume !== "string" || !/^[A-Za-z]$/.test(j.volume)) throw new Error("bad volume");
        for (const k of ["maxBytes", "deltaBytes"] as const) {
          if (!Number.isSafeInteger(j[k]) || (j[k] as number) <= 0) throw new Error(`bad ${k}`);
        }
        return { volume: j.volume, maxBytes: j.maxBytes as number, deltaBytes: j.deltaBytes as number };
      });
    }
    const t = r.task as Record<string, unknown> | undefined;
    if (t) {
      if (typeof t.name !== "string" || !/^\\DiskLens\\[\w .()-]+$/.test(t.name)) throw new Error("bad task name");
      if (t.remove === true) out.task = { name: t.name, remove: true };
      else if (t.install === true) {
        if (typeof t.dataDir !== "string" || !/^[A-Za-z]:\\[^"<>|?*\x00-\x1f]*$/.test(t.dataDir)) throw new Error("bad data folder");
        if (typeof t.user !== "string" || !/^[\w .-]+(\\[\w .$-]+)?$/.test(t.user)) throw new Error("bad user");
        out.task = { name: t.name, install: true, dataDir: t.dataDir, user: t.user };
      } else throw new Error("bad task");
    }
    return out;
  }
  throw new Error("unknown request");
}

/** The folder the scheduled task's request files go in. */
export function taskFolder(dataDir: string): string {
  return join(dataDir, "changelog", "task");
}

/** The scheduled task: the worker on demand, elevated, as this user, only while they're signed in. */
export function taskXml(options: { dataDir: string; user: string; nodePath: string; workerPath: string }): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const args = `"${options.workerPath}" --task "${taskFolder(options.dataDir)}"`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>DiskLens: reads the drive's change log when DiskLens asks, for quick Rescans. Installed from DiskLens's settings; turning quick Rescans off removes it.</Description>
  </RegistrationInfo>
  <Principals>
    <Principal id="Author">
      <UserId>${esc(options.user)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>HighestAvailable</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>Queue</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <ExecutionTimeLimit>PT10M</ExecutionTimeLimit>
    <Hidden>true</Hidden>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${esc(options.nodePath)}</Command>
      <Arguments>${esc(args)}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

/** Program Files as the machine records it (not from environment variables, which the User sets). */
function programFiles(): string {
  const out = execFileSync("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion", "/v", "ProgramFilesDir"], {
    encoding: "utf8",
    windowsHide: true,
  });
  const m = /ProgramFilesDir\s+REG_(?:EXPAND_)?SZ\s+(.+)/.exec(out);
  if (!m) throw new Error("couldn't find Program Files");
  return m[1]!.trim();
}

/** Where a task's own copy of the reader lives: one folder per task, under Program Files. */
export function installFolder(name: string, base: string): string {
  return join(base, "DiskLens", name.replace(/^\\DiskLens\\/, "").replace(/[^\w.-]+/g, "_"));
}

/**
 * Copies what the task runs into `folder`: this worker and its reader, koffi with its native module,
 * and Node itself (unless `node` is false). Returns the copies' paths.
 */
export function copyReader(folder: string, options: { node?: boolean } = {}): { nodePath: string; workerPath: string } {
  const here = dirname(fileURLToPath(import.meta.url)); // dist/changelog
  mkdirSync(join(folder, "changelog"), { recursive: true });
  for (const f of ["worker.js", "windows.js", "types.js"]) copyFileSync(join(here, f), join(folder, "changelog", f));
  copyFileSync(join(here, "..", "roots.js"), join(folder, "roots.js"));
  writeFileSync(join(folder, "package.json"), `${JSON.stringify({ type: "module", private: true })}\n`);
  // koffi's exports don't include its package.json; its main file sits in the package's root folder.
  const koffiMain = createRequire(import.meta.url).resolve("koffi");
  cpSync(dirname(koffiMain), join(folder, "node_modules", "koffi"), { recursive: true });
  // Its native module is a separate package for each platform, found from koffi's own folder.
  const native = `@koromix/koffi-${process.platform}-${process.arch}`;
  const nativeDir = dirname(createRequire(koffiMain).resolve(`${native}/package.json`));
  cpSync(nativeDir, join(folder, "node_modules", ...native.split("/")), { recursive: true });
  const nodePath = join(folder, "node.exe");
  if (options.node !== false) copyFileSync(process.execPath, nodePath);
  return { nodePath, workerPath: join(folder, "changelog", "worker.js") };
}

/** Copies the reader into a fresh folder under Program Files, which only admins can change. */
export function installReader(name: string): { nodePath: string; workerPath: string; folder: string } {
  const folder = installFolder(name, programFiles());
  // Start from nothing, so no file in it was put there by anyone but this elevated process.
  rmSync(folder, { recursive: true, force: true });
  return { ...copyReader(folder), folder };
}

async function handle(request: WorkerRequest): Promise<ChangeLogRead | SetupResult> {
  if (request.op === "read") return readChangesSince(request.root, request.since);
  try {
    for (const { volume, maxBytes, deltaBytes } of request.journals ?? []) {
      execFileSync("fsutil", ["usn", "createjournal", `m=${maxBytes}`, `a=${deltaBytes}`, `${volume}:`], { stdio: "pipe", windowsHide: true });
    }
    if (request.task && "remove" in request.task) {
      try {
        execFileSync("schtasks", ["/Delete", "/TN", request.task.name, "/F"], { stdio: "pipe", windowsHide: true });
      } finally {
        rmSync(installFolder(request.task.name, programFiles()), { recursive: true, force: true });
      }
    } else if (request.task) {
      const { nodePath, workerPath, folder } = installReader(request.task.name);
      const xml = taskXml({ dataDir: request.task.dataDir, user: request.task.user, nodePath, workerPath });
      // Task Scheduler reads task XML as UTF-16 with a byte order mark. It goes in the reader's own
      // folder, which only admins can change, until the task is made from it.
      const xmlFile = join(folder, "task.xml");
      writeFileSync(xmlFile, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, "utf16le")]));
      try {
        execFileSync("schtasks", ["/Create", "/TN", request.task.name, "/XML", xmlFile, "/F"], { stdio: "pipe", windowsHide: true });
      } catch (error) {
        rmSync(folder, { recursive: true, force: true });
        throw error;
      } finally {
        rmSync(xmlFile, { force: true });
      }
    }
    return { ok: true };
  } catch (error) {
    const e = error as { stderr?: Buffer; message: string };
    return { ok: false, error: (e.stderr?.toString().trim() || e.message).slice(0, 500) };
  }
}

/** Writes JSON so a reader never sees half of it. */
function writeResult(file: string, value: unknown): void {
  writeFileSync(`${file}.partial`, JSON.stringify(value));
  renameSync(`${file}.partial`, file);
}

async function main(args: string[]): Promise<void> {
  if (args[0] === "--task") {
    const folder = args[1]!;
    for (const name of readdirSync(folder)) {
      const m = /^request-([a-z0-9-]+)\.json$/i.exec(name);
      if (!m) continue;
      const requestFile = join(folder, name);
      let result: ChangeLogRead | SetupResult;
      try {
        const request = parseRequest(readFileSync(requestFile, "utf8"));
        if (request.op !== "read") throw new Error("the scheduled task only reads the change log");
        result = await handle(request);
      } catch (error) {
        result = { ok: false, reason: "unavailable", detail: error instanceof Error ? error.message : String(error) };
      }
      rmSync(requestFile, { force: true });
      writeResult(join(folder, `result-${m[1]}.json`), result);
    }
    return;
  }
  const [requestFile, resultFile] = args;
  if (!requestFile || !resultFile) throw new Error("usage: worker.js <request.json> <result.json> | --task <folder>");
  let result: ChangeLogRead | SetupResult;
  try {
    result = await handle(parseRequest(readFileSync(requestFile, "utf8")));
  } catch (error) {
    result = { ok: false, reason: "unavailable", detail: error instanceof Error ? error.message : String(error) };
  }
  writeResult(resultFile, result);
}

if (process.argv[1] && /worker\.[cm]?js$/.test(process.argv[1])) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
