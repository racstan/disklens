// The User's settings, kept in config.json in DiskLens's data folder.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type SizeType = "disk" | "apparent";

export interface Config {
  /** Save Snapshots to disk (needed for Growth). Off: Snapshots live only in memory. */
  keepSnapshots: boolean;
  /** Which size answers use: Disk usage (default) or Apparent size. */
  sizeType: SizeType;
  /** Files at least this big (bytes) are kept in the index; folders are always kept. */
  indexMinFileSize: number;
  /** A Culprit is Stale when its project has had no change outside it for this many days. */
  staleAgeDays: number;
  /** Folders gdu skips, as absolute paths. */
  ignoredFolders: string[];
  /** Rescans read the drive's change log and update only what changed (Windows, macOS; docs/adr/0005). */
  quickRescans: boolean;
  /** Windows: how quick Rescans get admin rights: a UAC prompt each time, or the scheduled task. */
  quickRescansAdmin: "prompt" | "task";
}

export const DEFAULT_CONFIG: Readonly<Config> = Object.freeze({
  keepSnapshots: true,
  sizeType: "disk",
  indexMinFileSize: 1024 * 1024,
  staleAgeDays: 90,
  ignoredFolders: [],
  quickRescans: false,
  quickRescansAdmin: "prompt",
});

/** Set this to use another data folder (tests, portable installs). */
export const DATA_DIR_ENV = "DISKLENS_DATA_DIR";

/** %LOCALAPPDATA%\disklens on Windows, $XDG_DATA_HOME/disklens or ~/.local/share/disklens elsewhere. */
export function dataDir(env: Record<string, string | undefined> = process.env, platform = process.platform): string {
  if (env[DATA_DIR_ENV]) return env[DATA_DIR_ENV];
  if (platform === "win32") {
    return join(env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "disklens");
  }
  return join(env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "disklens");
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

/** Checks a partial config and fills the gaps with defaults. Unknown keys are dropped. */
export function normalizeConfig(input: unknown): Config {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const config: Config = { ...DEFAULT_CONFIG, ignoredFolders: [...DEFAULT_CONFIG.ignoredFolders] };
  if (raw.keepSnapshots !== undefined) {
    if (typeof raw.keepSnapshots !== "boolean") throw new ConfigError("keepSnapshots must be true or false.");
    config.keepSnapshots = raw.keepSnapshots;
  }
  if (raw.sizeType !== undefined) {
    if (raw.sizeType !== "disk" && raw.sizeType !== "apparent") {
      throw new ConfigError('sizeType must be "disk" or "apparent".');
    }
    config.sizeType = raw.sizeType;
  }
  if (raw.indexMinFileSize !== undefined) {
    if (!Number.isInteger(raw.indexMinFileSize) || (raw.indexMinFileSize as number) < 0) {
      throw new ConfigError("indexMinFileSize must be a whole number of bytes, 0 or more.");
    }
    config.indexMinFileSize = raw.indexMinFileSize as number;
  }
  if (raw.staleAgeDays !== undefined) {
    if (typeof raw.staleAgeDays !== "number" || !(raw.staleAgeDays > 0)) {
      throw new ConfigError("staleAgeDays must be a number of days above 0.");
    }
    config.staleAgeDays = raw.staleAgeDays;
  }
  if (raw.ignoredFolders !== undefined) {
    if (!Array.isArray(raw.ignoredFolders) || raw.ignoredFolders.some((f) => typeof f !== "string" || f === "")) {
      throw new ConfigError("ignoredFolders must be a list of folder paths.");
    }
    config.ignoredFolders = [...(raw.ignoredFolders as string[])];
  }
  if (raw.quickRescans !== undefined) {
    if (typeof raw.quickRescans !== "boolean") throw new ConfigError("quickRescans must be true or false.");
    config.quickRescans = raw.quickRescans;
  }
  if (raw.quickRescansAdmin !== undefined) {
    if (raw.quickRescansAdmin !== "prompt" && raw.quickRescansAdmin !== "task") throw new ConfigError('quickRescansAdmin must be "prompt" or "task".');
    config.quickRescansAdmin = raw.quickRescansAdmin;
  }
  return config;
}

export function configPath(dir = dataDir()): string {
  return join(dir, "config.json");
}

/** Reads config.json; a missing file means all defaults. */
export function loadConfig(dir = dataDir()): Config {
  let text: string;
  try {
    text = readFileSync(configPath(dir), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return normalizeConfig({});
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ConfigError(`${configPath(dir)} isn't valid JSON.`);
  }
  return normalizeConfig(parsed);
}

/** Merges changes into the saved config and writes it back. Returns the new config. */
export function saveConfig(changes: Partial<Config>, dir = dataDir()): Config {
  const config = normalizeConfig({ ...loadConfig(dir), ...changes });
  mkdirSync(dir, { recursive: true });
  writeFileSync(configPath(dir), `${JSON.stringify(config, null, 2)}\n`);
  return config;
}
