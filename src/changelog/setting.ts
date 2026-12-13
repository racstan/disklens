// Turning quick Rescans on and off (docs/adr/0005). On Windows, turning them on can make the drives'
// change logs bigger and install the scheduled task, behind one UAC prompt; turning them off removes the
// task, and the change logs stay big (NTFS can't shrink one in place). What was changed is recorded in
// <data folder>/changelog/state.json. On macOS it's only the setting. Linux has no change log.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Config, saveConfig } from "../config.js";
import { type AdminMode, type ElevateOptions, setUp, taskInstalled } from "./elevate.js";
import { changeLogSupported } from "./index.js";
import { journalSize } from "./windows.js";

/** The size quick Rescans offer to give a drive's change log: about a week of changes on a busy PC. */
export const BIG_JOURNAL = { maxBytes: 512 * 1024 * 1024, deltaBytes: 64 * 1024 * 1024 };

/** The warning shown before quick Rescans are turned on. */
export function quickRescanWarning(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") {
    return [
      "Quick Rescans read macOS's record of file changes (FSEvents) to update only what changed since the last Scan.",
      "That record lists the names of files changed anywhere on the disk. DiskLens reads it on this Mac, keeps only the changes under the folders you scan, and sends nothing anywhere.",
      "If you connect an AI Agent, what it sends to its provider is between you and that provider.",
    ].join(" ");
  }
  return [
    "Quick Rescans read the drive's change log to update only what changed since the last Scan.",
    "Reading it needs admin rights: Windows asks each time, unless you install the background task.",
    "The change log lists the names of files changed anywhere on the drive. DiskLens reads it on this PC, keeps only the changes under the folders you scan, and sends nothing anywhere.",
    "If you connect an AI Agent, what it sends to its provider is between you and that provider.",
  ].join(" ");
}

interface State {
  /** Change logs DiskLens made bigger, with the size each had before (kept as a record: they stay big). */
  journals: { volume: string; maxBytes: number; deltaBytes: number }[];
  /** Whether DiskLens installed the scheduled task. */
  task: boolean;
}

const statePath = (dataDir: string) => join(dataDir, "changelog", "state.json");

function loadState(dataDir: string): State {
  try {
    return JSON.parse(readFileSync(statePath(dataDir), "utf8")) as State;
  } catch {
    return { journals: [], task: false };
  }
}

function saveState(dataDir: string, state: State): void {
  mkdirSync(join(dataDir, "changelog"), { recursive: true });
  writeFileSync(statePath(dataDir), `${JSON.stringify(state, null, 2)}\n`);
}

export interface QuickRescanStatus {
  supported: boolean;
  on: boolean;
  admin: AdminMode;
  /** Windows: whether the scheduled task is installed. */
  taskInstalled: boolean;
  /** Windows: change logs DiskLens made bigger. */
  enlarged: string[];
  warning: string;
}

export async function quickRescanStatus(config: Config, dataDir: string): Promise<QuickRescanStatus> {
  const state = existsSync(statePath(dataDir)) ? loadState(dataDir) : { journals: [], task: false };
  return {
    supported: changeLogSupported(),
    on: config.quickRescans,
    admin: config.quickRescansAdmin,
    taskInstalled: process.platform === "win32" && state.task ? await taskInstalled() : false,
    enlarged: state.journals.map((j) => j.volume),
    warning: quickRescanWarning(),
  };
}

export interface EnableOptions {
  admin?: AdminMode;
  /** Windows: make the change logs of these Roots' drives bigger (BIG_JOURNAL), where they're smaller. */
  enlargeFor?: string[];
}

export type ChangeResult = { ok: true; config: Config } | { ok: false; error: string; config: Config };

/**
 * Turns quick Rescans on, or changes how they get admin rights. On Windows the drive and task changes
 * this needs are made behind one UAC prompt; if it's declined, nothing changes.
 */
export async function enableQuickRescans(options: EnableOptions, ctx: ElevateOptions & { config: Config }): Promise<ChangeResult> {
  const { dataDir } = ctx;
  if (!changeLogSupported()) return { ok: false, error: "Linux has no change log, so Rescans there are always full Scans.", config: ctx.config };
  const admin = options.admin ?? ctx.config.quickRescansAdmin;
  if (process.platform === "win32") {
    const state = loadState(dataDir);
    const journals: State["journals"] = [];
    const seen = new Set(state.journals.map((j) => j.volume));
    for (const root of options.enlargeFor ?? []) {
      const size = await journalSize(root);
      if (!size || seen.has(size.volume) || size.maxBytes >= BIG_JOURNAL.maxBytes) continue;
      seen.add(size.volume);
      journals.push(size);
    }
    const installTask = admin === "task" && !(state.task && (await taskInstalled()));
    const removeTask = admin === "prompt" && state.task;
    if (journals.length > 0 || installTask || removeTask) {
      const result = await setUp(
        {
          journals: journals.map((j) => ({ volume: j.volume, ...BIG_JOURNAL })),
          ...(installTask ? { task: "install" as const } : removeTask ? { task: "remove" as const } : {}),
        },
        ctx,
      );
      if (!result.ok) return { ok: false, error: result.error, config: ctx.config };
      saveState(dataDir, { journals: [...state.journals, ...journals], task: installTask || (state.task && !removeTask) });
    }
  }
  return { ok: true, config: saveConfig({ quickRescans: true, quickRescansAdmin: admin }, dataDir) };
}

/**
 * Turns quick Rescans off. On Windows it also removes the scheduled task, behind one UAC prompt; if
 * that's declined the setting is still off, and the removal is offered again next time. Change logs
 * made bigger stay that size: NTFS can grow a journal in place but not shrink it, and deleting it to
 * start smaller would wipe the history that backup tools and Windows Search read.
 */
export async function disableQuickRescans(ctx: ElevateOptions & { config: Config }): Promise<ChangeResult> {
  const config = saveConfig({ quickRescans: false }, ctx.dataDir);
  if (process.platform !== "win32") return { ok: true, config };
  const state = loadState(ctx.dataDir);
  if (!state.task) return { ok: true, config };
  const result = await setUp({ task: "remove" }, ctx);
  if (!result.ok) return { ok: false, error: `Quick Rescans are off, but the background task couldn't be removed: ${result.error}`, config };
  saveState(ctx.dataDir, { ...state, task: false });
  return { ok: true, config };
}
