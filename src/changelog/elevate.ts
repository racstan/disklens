// Getting admin rights for quick Rescans on Windows (docs/adr/0005). By default each quick Rescan starts
// the worker behind a UAC prompt. Optionally, a scheduled task that runs the worker elevated is
// installed once (one prompt); later quick Rescans start it with no prompt. Turning the setting off
// removes it. Requests and results are files in the User's DiskLens data folder.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { ChangeLogPosition, ChangeLogRead } from "./types.js";
import type { SetupRequest, SetupResult, WorkerRequest } from "./worker.js";

const run = promisify(execFile);

/** The worker script, next to this module once built. */
export function defaultWorkerPath(): string {
  return fileURLToPath(new URL("./worker.js", import.meta.url));
}

export interface ElevateOptions {
  dataDir: string;
  /** The built worker script; tests point it elsewhere. */
  workerPath?: string;
  /** The Node binary that runs it (default: this one, so the UAC prompt names Node.js). */
  nodePath?: string;
}

/** The scheduled task's name, one per Windows user. */
export function taskName(user = userInfo().username): string {
  return `\\DiskLens\\Change log reader (${user.replace(/[^\w .-]/g, "_")})`;
}

/** The folder the scheduled task takes requests from. */
export function taskFolder(dataDir: string): string {
  return join(dataDir, "changelog", "task");
}

/** Quotes for a single-quoted PowerShell string. */
const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/**
 * Runs one worker request behind a UAC prompt and returns its result, or null when the prompt was
 * declined or the worker didn't answer.
 */
export async function runElevated(request: WorkerRequest, options: ElevateOptions): Promise<unknown> {
  const folder = join(options.dataDir, "changelog", request.id);
  mkdirSync(folder, { recursive: true });
  const requestFile = join(folder, "request.json");
  const resultFile = join(folder, "result.json");
  writeFileSync(requestFile, JSON.stringify(request));
  const node = options.nodePath ?? process.execPath;
  const args = [options.workerPath ?? defaultWorkerPath(), requestFile, resultFile].map((a) => psQuote(`"${a}"`));
  const script = `$p = Start-Process -FilePath ${psQuote(node)} -ArgumentList @(${args.join(",")}) -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode`;
  try {
    await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true });
  } catch {
    // Declined, or the worker failed: the missing result says so.
  }
  try {
    return existsSync(resultFile) ? (JSON.parse(readFileSync(resultFile, "utf8")) as unknown) : null;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Reads what changed under `root` since `since` behind a UAC prompt. */
export async function readWithUac(root: string, since: ChangeLogPosition, options: ElevateOptions): Promise<ChangeLogRead> {
  const result = await runElevated({ op: "read", id: randomUUID(), root, since }, options);
  if (result === null) return { ok: false, reason: "needs-admin", detail: "the admin prompt was declined" };
  return result as ChangeLogRead;
}

/** Whether the scheduled task is installed for this user. */
export async function taskInstalled(name = taskName()): Promise<boolean> {
  try {
    await run("schtasks", ["/Query", "/TN", name], { windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

/** Reads what changed under `root` since `since` through the scheduled task: no prompt. */
export async function readWithTask(
  root: string,
  since: ChangeLogPosition,
  options: ElevateOptions & { name?: string; timeoutMs?: number },
): Promise<ChangeLogRead> {
  const folder = taskFolder(options.dataDir);
  mkdirSync(folder, { recursive: true });
  const id = randomUUID();
  const resultFile = join(folder, `result-${id}.json`);
  writeFileSync(join(folder, `request-${id}.json`), JSON.stringify({ op: "read", id, root, since } satisfies WorkerRequest));
  try {
    await run("schtasks", ["/Run", "/TN", options.name ?? taskName()], { windowsHide: true });
  } catch (error) {
    rmSync(join(folder, `request-${id}.json`), { force: true });
    return { ok: false, reason: "needs-admin", detail: `the scheduled task didn't start: ${(error as Error).message.split("\n")[0]}` };
  }
  const deadline = Date.now() + (options.timeoutMs ?? 120_000);
  while (Date.now() < deadline) {
    if (existsSync(resultFile)) {
      try {
        return JSON.parse(readFileSync(resultFile, "utf8")) as ChangeLogRead;
      } finally {
        rmSync(resultFile, { force: true });
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  rmSync(join(folder, `request-${id}.json`), { force: true });
  return { ok: false, reason: "needs-admin", detail: "the scheduled task didn't answer" };
}

/** The scheduled task: the worker on demand, elevated, as this user, only while they're signed in. */
export function taskXml(options: ElevateOptions & { user?: string }): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const user = options.user ?? `${process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\` : ""}${userInfo().username}`;
  const args = `"${options.workerPath ?? defaultWorkerPath()}" --task "${taskFolder(options.dataDir)}"`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>DiskLens: reads the drive's change log when DiskLens asks, for quick Rescans. Installed from DiskLens's settings; turning quick Rescans off removes it.</Description>
  </RegistrationInfo>
  <Principals>
    <Principal id="Author">
      <UserId>${esc(user)}</UserId>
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
      <Command>${esc(options.nodePath ?? process.execPath)}</Command>
      <Arguments>${esc(args)}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

export interface SetupChange {
  /** Set drives' change logs to these sizes (and growth steps), in bytes. */
  journals?: { volume: string; maxBytes: number; deltaBytes: number }[];
  /** Install the scheduled task, or remove it. */
  task?: "install" | "remove";
}

/** Makes the setting's one-time changes behind one UAC prompt. */
export async function setUp(change: SetupChange, options: ElevateOptions & { name?: string }): Promise<SetupResult> {
  const request: SetupRequest = { op: "setup", id: randomUUID() };
  if (change.journals?.length) request.journals = change.journals;
  const name = options.name ?? taskName();
  if (change.task === "install") request.task = { name, xml: taskXml(options) };
  if (change.task === "remove") request.task = { name, remove: true };
  const result = (await runElevated(request, options)) as { ok: boolean; error?: string; detail?: string } | null;
  if (result === null) return { ok: false, error: "the admin prompt was declined" };
  if (result.ok) return { ok: true };
  return { ok: false, error: result.error ?? result.detail ?? "the change couldn't be made" };
}

export type AdminMode = "prompt" | "task";

/**
 * How a quick Rescan reads the Windows change log when DiskLens isn't elevated: a UAC prompt each time,
 * or the installed scheduled task. A task that's missing or doesn't answer means a full Scan, never a
 * prompt the User didn't choose.
 */
export function elevatedReader(mode: AdminMode, options: ElevateOptions): (root: string, since: ChangeLogPosition) => Promise<ChangeLogRead> {
  return mode === "task" ? (root, since) => readWithTask(root, since, options) : (root, since) => readWithUac(root, since, options);
}
