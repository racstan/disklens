// A streaming reader for gdu's JSON export (the ncdu format):
//   [1, 2, {meta}, [{root dir}, {file}, [{sub dir}, {file}, ...], ...]]
// A folder is an array whose first object describes the folder (with its totals); the rest are its
// files and sub-folders. A Scan of a whole drive is hundreds of MB, so it is never JSON.parse'd whole:
// only each small entry object is.

export interface GduMeta {
  progname?: string;
  progver?: string;
  timestamp?: number;
}

export interface GduEntry {
  name: string;
  /** Apparent size in bytes. */
  asize?: number;
  /** Disk usage in bytes. */
  dsize?: number;
  /** Folders only: the number of items under it, itself included. */
  items?: number;
  /** Seconds since the epoch. For a folder, the newest mtime of anything under it. */
  mtime?: number;
  notreg?: boolean;
}

export interface GduJsonHandlers {
  meta?(meta: GduMeta): void;
  /** `raw` is the entry's JSON text as it was read. */
  dirStart(entry: GduEntry, raw: string): void;
  file(entry: GduEntry, raw: string): void;
  dirEnd(): void;
}

export class GduJsonError extends Error {
  override name = "GduJsonError";
}

const OPEN_BRACKET = 91; // [
const CLOSE_BRACKET = 93; // ]
const OPEN_BRACE = 123; // {

export class GduJsonParser {
  private depth = 0;
  private sawMeta = false;
  private pendingDir = false;
  private inObject = false;
  private inString = false;
  private carry = "";
  /** While > 0, the depth of a folder whose contents are being skipped. */
  private skipDepth = 0;
  /** Characters read so far. */
  chars = 0;
  /** Entries (folders and files) read so far. */
  entries = 0;

  private readonly handlers: GduJsonHandlers;

  constructor(handlers: GduJsonHandlers) {
    this.handlers = handlers;
  }

  write(chunk: string): void {
    this.chars += chunk.length;
    const text = this.carry + chunk;
    let i = this.carry.length;
    let objStart = 0;
    this.carry = "";
    const n = text.length;
    while (i < n) {
      if (this.inObject) {
        // Find the object's closing brace, skipping over strings. Objects here are flat.
        for (;;) {
          if (this.inString) {
            const q = text.indexOf('"', i);
            if (q < 0) {
              i = n;
              break;
            }
            let backslashes = 0;
            for (let b = q - 1; b >= objStart && text.charCodeAt(b) === 92; b--) backslashes++;
            i = q + 1;
            if (backslashes % 2 === 0) this.inString = false;
          } else {
            const q = text.indexOf('"', i);
            const c = text.indexOf("}", i);
            if (q >= 0 && (c < 0 || q < c)) {
              this.inString = true;
              i = q + 1;
            } else if (c >= 0) {
              this.inObject = false;
              this.emit(text.slice(objStart, c + 1));
              i = c + 1;
              break;
            } else {
              i = n;
              break;
            }
          }
        }
        if (this.inObject) break;
      } else {
        const ch = text.charCodeAt(i++);
        if (ch === OPEN_BRACKET) {
          this.depth++;
          if (this.depth >= 2) this.pendingDir = true;
        } else if (ch === CLOSE_BRACKET) {
          if (this.skipDepth > 0) {
            if (this.depth === this.skipDepth) {
              this.skipDepth = 0;
              this.handlers.dirEnd();
            }
          } else if (this.depth >= 2) this.handlers.dirEnd();
          this.depth--;
          if (this.depth < 0) throw new GduJsonError("gdu's JSON has an unmatched ].");
        } else if (ch === OPEN_BRACE) {
          this.inObject = true;
          this.inString = false;
          objStart = i - 1;
        }
      }
    }
    // An object cut off by the end of the chunk is finished by the next one.
    if (this.inObject) this.carry = text.slice(objStart);
  }

  /** Checks the JSON was complete. */
  end(): void {
    if (this.inObject || this.depth !== 0 || !this.sawMeta) {
      throw new GduJsonError("gdu's JSON ended early: the Scan didn't finish.");
    }
  }

  /**
   * Called from dirStart: the folder's contents are neither parsed nor reported, only its dirEnd. Much
   * faster than reading them, for a caller that only needs part of the tree.
   */
  skipCurrentDir(): void {
    this.skipDepth = this.depth;
  }

  private emit(json: string): void {
    if (this.skipDepth > 0) {
      this.pendingDir = false;
      return;
    }
    let value: unknown;
    try {
      value = JSON.parse(json);
    } catch {
      throw new GduJsonError(`gdu's JSON has an entry that can't be read: ${json.slice(0, 200)}`);
    }
    if (this.depth === 1 && !this.sawMeta) {
      this.sawMeta = true;
      this.handlers.meta?.(value as GduMeta);
      return;
    }
    if (this.depth < 2) throw new GduJsonError("gdu's JSON has an entry outside any folder.");
    this.entries++;
    if (this.pendingDir) {
      this.pendingDir = false;
      this.handlers.dirStart(value as GduEntry, json);
    } else {
      this.handlers.file(value as GduEntry, json);
    }
  }
}
