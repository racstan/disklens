// The part of quick Rescans that runs elevated on Windows (docs/adr/0005). It reads the drive's change
// log and keeps only the changes under the asked-for Root, and it makes the settings' one-time changes:
// the journal's size and the scheduled task. It reads requests from, and writes results to, files in
// the asking User's DiskLens data folder.
//
//   node worker.js <request.json> <result.json>   one request, behind a UAC prompt
//   node worker.js --task <folder>                the scheduled task: every read request in <folder>
//
// The scheduled task only reads the change log: set-up requests need a UAC prompt each time.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
  /** Installs the scheduled task from this XML, or removes it. */
  task?: { name: string; xml: string } | { name: string; remove: true };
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
      else if (typeof t.xml === "string") out.task = { name: t.name, xml: t.xml };
      else throw new Error("bad task");
    }
    return out;
  }
  throw new Error("unknown request");
}

async function handle(request: WorkerRequest): Promise<ChangeLogRead | SetupResult> {
  if (request.op === "read") return readChangesSince(request.root, request.since);
  try {
    for (const { volume, maxBytes, deltaBytes } of request.journals ?? []) {
      execFileSync("fsutil", ["usn", "createjournal", `m=${maxBytes}`, `a=${deltaBytes}`, `${volume}:`], { stdio: "pipe", windowsHide: true });
    }
    if (request.task && "remove" in request.task) {
      execFileSync("schtasks", ["/Delete", "/TN", request.task.name, "/F"], { stdio: "pipe", windowsHide: true });
    } else if (request.task) {
      const xmlFile = join(process.env.TEMP ?? ".", `disklens-task-${request.id}.xml`);
      // Task Scheduler reads task XML as UTF-16 with a byte order mark.
      writeFileSync(xmlFile, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(request.task.xml, "utf16le")]));
      try {
        execFileSync("schtasks", ["/Create", "/TN", request.task.name, "/XML", xmlFile, "/F"], { stdio: "pipe", windowsHide: true });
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
