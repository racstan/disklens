// The drive's change log, whichever platform this is: where it stands now, and what changed under a
// Root since a saved position (docs/adr/0005). Linux has none, so it always takes full Scans.
import { fseventsPosition, readFseventsSince } from "./macos.js";
import type { ChangeLogPosition, ChangeLogRead } from "./types.js";
import { journalPosition, readChangesSince } from "./windows.js";

export type { ChangedPath, ChangeLogPosition, ChangeLogRead } from "./types.js";

/** Whether this platform has a change log quick Rescans can read. */
export function changeLogSupported(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "win32" || platform === "darwin";
}

/** Where the change log of the drive `root` is on stands now. Null when there is none; never throws. */
export async function currentPosition(root: string): Promise<ChangeLogPosition | null> {
  try {
    if (process.platform === "win32") return await journalPosition(root);
    if (process.platform === "darwin") return await fseventsPosition(root);
  } catch {
    // A change log we can't query is the same as none: the next Rescan is a full one.
  }
  return null;
}

export interface ReadOptions {
  /**
   * Reads the Windows journal from an elevated process, when this one isn't. Without it, reading in a
   * process that isn't elevated gives needs-admin.
   */
  elevated?(root: string, since: ChangeLogPosition): Promise<ChangeLogRead>;
}

/** What changed under `root` since `since`. Never throws: a failure is a reason to take a full Scan. */
export async function readChanges(root: string, since: ChangeLogPosition, options: ReadOptions = {}): Promise<ChangeLogRead> {
  try {
    if (process.platform === "win32") {
      const read = await readChangesSince(root, since);
      if (!read.ok && read.reason === "needs-admin" && options.elevated) return await options.elevated(root, since);
      return read;
    }
    if (process.platform === "darwin") return await readFseventsSince(root, since);
    return { ok: false, reason: "unavailable", detail: "this platform has no change log" };
  } catch (error) {
    return { ok: false, reason: "unavailable", detail: error instanceof Error ? error.message : String(error) };
  }
}
