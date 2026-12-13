// What a drive's change log says changed under a Root since a saved position (docs/adr/0005).

/** Where a full or quick Scan left off in the change log, saved with its Snapshot. */
export type ChangeLogPosition =
  | {
      kind: "usn";
      /** The drive letter, such as "C". */
      volume: string;
      /** The journal's ID, as hex: it changes when the journal is deleted and made again. */
      journalId: string;
      /** The next USN to read, as a decimal string (it doesn't fit in a JSON number). */
      usn: string;
    }
  | {
      kind: "fsevents";
      /** The volume's FSEvents UUID: it changes when the volume's event history is reset. */
      volumeUuid: string;
      /** The last event ID read, as a decimal string. */
      eventId: string;
    };

/** One file or folder under the Root that changed since the saved position. */
export interface ChangedPath {
  /** Where it is now, or where it was when it was deleted. */
  path: string;
  /** Where it was before, when it was renamed or moved since the saved position (oldest first). */
  previousPaths: string[];
  isDir: boolean;
  created: boolean;
  deleted: boolean;
  renamed: boolean;
  /** Its contents or anything else that can change its size changed. */
  contentChanged: boolean;
  /** The log lost track of what happened inside this folder: walk it again. */
  rescan?: boolean;
}

export type ChangeLogRead =
  | {
      ok: true;
      changes: ChangedPath[];
      /** Where to start next time. */
      position: ChangeLogPosition;
      /** Changes that couldn't be placed at any path, so may or may not be under the Root. */
      unplaced: number;
    }
  | {
      ok: false;
      /**
       * reset: the log was deleted or made again since the saved position. wrapped: it no longer reaches
       * back that far. needs-admin: reading it needs an elevated process. unavailable: no change log here
       * (another file system, a network drive, another platform).
       */
      reason: "reset" | "wrapped" | "needs-admin" | "unavailable";
      detail?: string;
    };
