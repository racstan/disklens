// Reads a drive's NTFS change log (the USN journal) through koffi: what changed under a Root since a
// saved position. Querying the journal's position works without admin; reading it needs an elevated
// process. Only changes under the Root are kept; the rest of the drive's changes are seen in memory
// while reading and dropped (docs/adr/0005).
import { realpathSync } from "node:fs";
import { isInside, normalizeRoot } from "../roots.js";
import type { ChangedPath, ChangeLogPosition, ChangeLogRead } from "./types.js";

/** USN_REASON_* flags this module looks at. */
export const REASON = {
  DATA_OVERWRITE: 0x1,
  DATA_EXTEND: 0x2,
  DATA_TRUNCATION: 0x4,
  NAMED_DATA_OVERWRITE: 0x10,
  NAMED_DATA_EXTEND: 0x20,
  NAMED_DATA_TRUNCATION: 0x40,
  FILE_CREATE: 0x100,
  FILE_DELETE: 0x200,
  RENAME_OLD_NAME: 0x1000,
  RENAME_NEW_NAME: 0x2000,
  COMPRESSION_CHANGE: 0x20000,
  ENCRYPTION_CHANGE: 0x40000,
  REPARSE_POINT_CHANGE: 0x100000,
  STREAM_CHANGE: 0x200000,
  CLOSE: 0x80000000,
} as const;

/** Reasons after which a file's size on disk may differ. A reparse point change covers cloud placeholders. */
const SIZE_REASONS =
  REASON.DATA_OVERWRITE |
  REASON.DATA_EXTEND |
  REASON.DATA_TRUNCATION |
  REASON.NAMED_DATA_OVERWRITE |
  REASON.NAMED_DATA_EXTEND |
  REASON.NAMED_DATA_TRUNCATION |
  REASON.COMPRESSION_CHANGE |
  REASON.ENCRYPTION_CHANGE |
  REASON.REPARSE_POINT_CHANGE |
  REASON.STREAM_CHANGE;

const FILE_ATTRIBUTE_DIRECTORY = 0x10;

export interface UsnRecord {
  /** The file reference number, as hex: 64-bit in v2 records, 128-bit (always 32 digits) in v3. */
  id: string;
  parentId: string;
  usn: bigint;
  reason: number;
  attributes: number;
  name: string;
}

const hex64 = (buf: Buffer, at: number) => buf.readBigUInt64LE(at).toString(16);
/** Always 32 digits, so a 128-bit ID is told apart from a 64-bit one by its length. */
const hex128 = (buf: Buffer, at: number) =>
  buf.readBigUInt64LE(at + 8).toString(16).padStart(16, "0") + buf.readBigUInt64LE(at).toString(16).padStart(16, "0");

/**
 * The USN_RECORD_V2 and V3 records in buf[start, end), as FSCTL_READ_USN_JOURNAL returns them after
 * its leading 8-byte next USN. Records of other versions are skipped.
 */
export function parseUsnRecords(buf: Buffer, start: number, end: number): UsnRecord[] {
  const records: UsnRecord[] = [];
  let off = start;
  while (off + 8 <= end) {
    const length = buf.readUInt32LE(off);
    if (length < 8 || off + length > end) break;
    const major = buf.readUInt16LE(off + 4);
    if (major === 2) {
      const nameLength = buf.readUInt16LE(off + 56);
      const nameOffset = buf.readUInt16LE(off + 58);
      records.push({
        id: hex64(buf, off + 8),
        parentId: hex64(buf, off + 16),
        usn: buf.readBigInt64LE(off + 24),
        reason: buf.readUInt32LE(off + 40),
        attributes: buf.readUInt32LE(off + 52),
        name: buf.toString("utf16le", off + nameOffset, off + nameOffset + nameLength),
      });
    } else if (major === 3) {
      const nameLength = buf.readUInt16LE(off + 72);
      const nameOffset = buf.readUInt16LE(off + 74);
      records.push({
        id: hex128(buf, off + 8),
        parentId: hex128(buf, off + 24),
        usn: buf.readBigInt64LE(off + 40),
        reason: buf.readUInt32LE(off + 56),
        attributes: buf.readUInt32LE(off + 68),
        name: buf.toString("utf16le", off + nameOffset, off + nameOffset + nameLength),
      });
    }
    off += length;
  }
  return records;
}

interface Entry {
  /** Every (parent, name) it had in the records, oldest first, without repeats. */
  locations: { parentId: string; name: string }[];
  reasons: number;
  isDir: boolean;
}

/**
 * Turns records into the changes under `root`. `resolveId` gives the current path of a file or folder
 * that still exists, or null. A folder deleted since is placed by the names and parents the records
 * themselves hold. A change is kept when any place it had is under the Root, so a file moved out of the
 * Root counts as a change there. Paths in the drive's hidden `$Extend` folder are left out: Windows moves
 * deleted files into `$Extend\$Deleted` until their last handle closes.
 */
export function placeChanges(
  records: UsnRecord[],
  resolveId: (id: string) => string | null,
  root: string,
): { changes: ChangedPath[]; unplaced: number } {
  const entries = new Map<string, Entry>();
  for (const r of records) {
    let e = entries.get(r.id);
    if (!e) entries.set(r.id, (e = { locations: [], reasons: 0, isDir: false }));
    const last = e.locations.at(-1);
    if (!last || last.parentId !== r.parentId || last.name !== r.name) e.locations.push({ parentId: r.parentId, name: r.name });
    e.reasons = (e.reasons | r.reason) >>> 0;
    if (r.attributes & FILE_ATTRIBUTE_DIRECTORY) e.isDir = true;
  }

  const cache = new Map<string, string | null>();
  const resolving = new Set<string>();
  const resolve = (id: string): string | null => {
    const cached = cache.get(id);
    if (cached !== undefined) return cached;
    if (resolving.has(id)) return null;
    resolving.add(id);
    let path = resolveId(id);
    if (path === null) {
      const locations = entries.get(id)?.locations ?? [];
      for (let i = locations.length - 1; i >= 0 && path === null; i--) {
        const parent = resolve(locations[i]!.parentId);
        if (parent !== null && !isHidden(parent)) path = joinPath(parent, locations[i]!.name);
      }
    }
    resolving.delete(id);
    cache.set(id, path);
    return path;
  };

  const normalizedRoot = normalizeRoot(root, "win32");
  const underRoot = (p: string) => isInside(p, normalizedRoot, "win32");
  const changes: ChangedPath[] = [];
  let unplaced = 0;
  for (const e of entries.values()) {
    const paths: string[] = [];
    for (const l of e.locations) {
      const parent = resolve(l.parentId);
      if (parent === null) continue;
      const p = joinPath(parent, l.name);
      if (isHidden(p)) continue;
      if (paths.at(-1)?.toLowerCase() !== p.toLowerCase()) paths.push(p);
    }
    if (paths.length === 0) {
      unplaced++;
      continue;
    }
    if (!paths.some(underRoot)) continue;
    changes.push({
      path: paths.at(-1)!,
      previousPaths: paths.slice(0, -1),
      isDir: e.isDir,
      created: (e.reasons & REASON.FILE_CREATE) !== 0,
      deleted: (e.reasons & REASON.FILE_DELETE) !== 0,
      renamed: paths.length > 1,
      contentChanged: (e.reasons & SIZE_REASONS) !== 0,
    });
  }
  return { changes, unplaced };
}

/**
 * Writes changed paths under `realRoot` (the Root's long, true-case name, as Windows gives paths back) in
 * the Root's own spelling, so they match the paths in its Snapshot. Paths elsewhere stay as they are.
 */
export function respell(changes: ChangedPath[], realRoot: string, root: string): ChangedPath[] {
  const from = normalizeRoot(realRoot, "win32");
  const to = normalizeRoot(root, "win32");
  if (from === to) return changes;
  const fix = (p: string) =>
    p.toLowerCase() === from.toLowerCase() || isInside(p, from, "win32") ? to + p.slice(from.length) : p;
  return changes.map((c) => ({ ...c, path: fix(c.path), previousPaths: c.previousPaths.map(fix) }));
}

const joinPath = (parent: string, name: string) => (parent.endsWith("\\") ? parent + name : `${parent}\\${name}`);
const isHidden = (p: string) => /^[A-Za-z]:\\\$Extend(\\|$)/i.test(p);

export interface JournalInfo {
  journalId: string;
  firstUsn: bigint;
  nextUsn: bigint;
  /** The journal's size limit and how much it grows or shrinks by, in bytes. */
  maxBytes: number;
  deltaBytes: number;
}

/** Whether reading from `saved` still works with the journal as it is now. */
export function checkPosition(saved: ChangeLogPosition, volume: string, journal: JournalInfo): "ok" | "reset" | "wrapped" {
  if (saved.kind !== "usn" || saved.volume.toUpperCase() !== volume.toUpperCase()) return "reset";
  if (saved.journalId !== journal.journalId) return "reset";
  const usn = BigInt(saved.usn);
  if (usn > journal.nextUsn) return "reset";
  if (usn < journal.firstUsn) return "wrapped";
  return "ok";
}

/** The drive letter of a local Windows path, or null for a network path. */
export function volumeOf(root: string): string | null {
  const m = /^([A-Za-z]):(\\|$)/.exec(normalizeRoot(root, "win32"));
  return m ? m[1]!.toUpperCase() : null;
}

// ---- Native calls, through koffi ----

const FSCTL_QUERY_USN_JOURNAL = 0x000900f4;
const FSCTL_READ_USN_JOURNAL = 0x000900bb;
const GENERIC_READ = 0x80000000;
const SHARE_ALL = 0x7;
const OPEN_EXISTING = 3;
const FILE_FLAG_BACKUP_SEMANTICS = 0x02000000;
const ERROR_ACCESS_DENIED = 5;
const ERROR_JOURNAL_DELETE_IN_PROGRESS = 1178;
const ERROR_JOURNAL_NOT_ACTIVE = 1179;
const ERROR_JOURNAL_ENTRY_DELETED = 1181;
const INVALID_HANDLE = 0xffffffffffffffffn;

class Win32Error extends Error {
  readonly code: number;
  constructor(what: string, code: number) {
    super(`${what}: Windows error ${code}`);
    this.code = code;
  }
}

type Handle = unknown;

interface Kernel32 {
  createFile(path: string, access: number, flags: number): Handle;
  ioctl(h: Handle, code: number, input: Buffer | null, output: Buffer): number;
  openById(volume: Handle, id: string): Handle | null;
  finalPath(h: Handle): string | null;
  close(h: Handle): void;
}

let kernel32: Promise<Kernel32 | null> | undefined;

/** The Windows calls this module needs, or null when koffi isn't installed or this isn't Windows. */
function loadKernel32(): Promise<Kernel32 | null> {
  kernel32 ??= (async () => {
    if (process.platform !== "win32") return null;
    let koffi: (typeof import("koffi"))["default"];
    try {
      koffi = (await import("koffi")).default;
    } catch {
      return null;
    }
    const lib = koffi.load("kernel32.dll");
    const CreateFileW = lib.func(
      "void *CreateFileW(str16 name, uint32 access, uint32 share, void *sa, uint32 disposition, uint32 flags, void *template)",
    );
    const DeviceIoControl = lib.func(
      "bool DeviceIoControl(void *h, uint32 code, void *inBuf, uint32 inSize, _Out_ void *outBuf, uint32 outSize, _Out_ uint32 *returned, void *overlapped)",
    );
    const OpenFileById = lib.func("void *OpenFileById(void *volume, void *descriptor, uint32 access, uint32 share, void *sa, uint32 flags)");
    const GetFinalPathNameByHandleW = lib.func("uint32 GetFinalPathNameByHandleW(void *h, _Out_ void *buf, uint32 length, uint32 flags)");
    const CloseHandle = lib.func("bool CloseHandle(void *h)");
    const GetLastError = lib.func("uint32 GetLastError()");
    const invalid = (h: unknown) => h === null || koffi.address(h) === INVALID_HANDLE;
    const descriptor = Buffer.alloc(24);
    let pathBuf = Buffer.alloc(1024 * 2);
    return {
      createFile(path, access, flags) {
        const h = CreateFileW(path, access, SHARE_ALL, null, OPEN_EXISTING, flags, null);
        if (invalid(h)) throw new Win32Error(`open ${path}`, GetLastError());
        return h;
      },
      ioctl(h, code, input, output) {
        const returned = [0];
        if (!DeviceIoControl(h, code, input, input?.length ?? 0, output, output.length, returned, null)) {
          throw new Win32Error(`DeviceIoControl 0x${code.toString(16)}`, GetLastError());
        }
        return returned[0]!;
      },
      openById(volume, id) {
        descriptor.fill(0);
        descriptor.writeUInt32LE(24, 0);
        const wide = id.length === 32;
        descriptor.writeUInt32LE(wide ? 2 : 0, 4); // ExtendedFileIdType or FileIdType
        const n = BigInt(`0x${id}`);
        descriptor.writeBigUInt64LE(n & 0xffffffffffffffffn, 8);
        if (wide) descriptor.writeBigUInt64LE(n >> 64n, 16);
        const h = OpenFileById(volume, descriptor, 0, SHARE_ALL, null, FILE_FLAG_BACKUP_SEMANTICS);
        return invalid(h) ? null : h;
      },
      finalPath(h) {
        let n = GetFinalPathNameByHandleW(h, pathBuf, pathBuf.length / 2, 0);
        if (n > pathBuf.length / 2) {
          pathBuf = Buffer.alloc(n * 2);
          n = GetFinalPathNameByHandleW(h, pathBuf, pathBuf.length / 2, 0);
        }
        if (n === 0 || n > pathBuf.length / 2) return null;
        return pathBuf.toString("utf16le", 0, n * 2).replace(/^\\\\\?\\/, "");
      },
      close(h) {
        CloseHandle(h);
      },
    } satisfies Kernel32;
  })();
  return kernel32;
}

function queryJournal(k: Kernel32, h: Handle): JournalInfo {
  const out = Buffer.alloc(80);
  k.ioctl(h, FSCTL_QUERY_USN_JOURNAL, null, out);
  return {
    journalId: out.readBigUInt64LE(0).toString(16),
    firstUsn: out.readBigUInt64LE(8),
    nextUsn: out.readBigUInt64LE(16),
    maxBytes: Number(out.readBigUInt64LE(40)),
    deltaBytes: Number(out.readBigUInt64LE(48)),
  };
}

/** The journal of the drive `root` is on, queried without admin through a handle on its root folder. */
async function journalOf(root: string): Promise<{ k: Kernel32; volume: string; journal: JournalInfo } | { error: ChangeLogRead & { ok: false } }> {
  const volume = volumeOf(root);
  if (!volume) return { error: { ok: false, reason: "unavailable", detail: "not on a local drive" } };
  const k = await loadKernel32();
  if (!k) return { error: { ok: false, reason: "unavailable", detail: "the change log can only be read on Windows, with koffi installed" } };
  let h: Handle;
  try {
    h = k.createFile(`${volume}:\\`, 0, FILE_FLAG_BACKUP_SEMANTICS);
  } catch (e) {
    return { error: { ok: false, reason: "unavailable", detail: (e as Error).message } };
  }
  try {
    return { k, volume, journal: queryJournal(k, h) };
  } catch (e) {
    const code = e instanceof Win32Error ? e.code : 0;
    if (code === ERROR_JOURNAL_DELETE_IN_PROGRESS) return { error: { ok: false, reason: "reset", detail: "the change log is being deleted" } };
    return { error: { ok: false, reason: "unavailable", detail: code === ERROR_JOURNAL_NOT_ACTIVE ? "the drive has no change log" : (e as Error).message } };
  } finally {
    k.close(h);
  }
}

/**
 * Where the change log of the drive `root` is now, to save with a Snapshot before its Scan starts, so
 * changes made during the Scan are read again next time. Needs no admin. Null when there's no change log.
 */
export async function journalPosition(root: string): Promise<ChangeLogPosition | null> {
  const j = await journalOf(root);
  if ("error" in j) return null;
  return { kind: "usn", volume: j.volume, journalId: j.journal.journalId, usn: j.journal.nextUsn.toString() };
}

/** The size of the change log of the drive `root` is on, without admin. Null when there's none. */
export async function journalSize(root: string): Promise<{ volume: string; maxBytes: number; deltaBytes: number } | null> {
  const j = await journalOf(root);
  if ("error" in j) return null;
  return { volume: j.volume, maxBytes: j.journal.maxBytes, deltaBytes: j.journal.deltaBytes };
}

/**
 * What changed under `root` since `since`. Reading needs an elevated process; without one this returns
 * needs-admin, after checking (without admin) that the journal still reaches back to `since`, so the
 * caller never asks for elevation only to fall back to a full Scan.
 */
export async function readChangesSince(root: string, since: ChangeLogPosition): Promise<ChangeLogRead> {
  const j = await journalOf(root);
  if ("error" in j) return j.error;
  const { k, volume, journal } = j;
  const check = checkPosition(since, volume, journal);
  if (check !== "ok") return { ok: false, reason: check };

  let h: Handle;
  try {
    h = k.createFile(`\\\\.\\${volume}:`, GENERIC_READ, 0);
  } catch (e) {
    if (e instanceof Win32Error && e.code === ERROR_ACCESS_DENIED) return { ok: false, reason: "needs-admin" };
    return { ok: false, reason: "unavailable", detail: (e as Error).message };
  }
  try {
    const input = Buffer.alloc(48); // READ_USN_JOURNAL_DATA_V1
    input.writeUInt32LE(0xffffffff, 8); // every reason
    input.writeBigUInt64LE(BigInt(`0x${journal.journalId}`), 32);
    input.writeUInt16LE(2, 40);
    input.writeUInt16LE(3, 42);
    const out = Buffer.alloc(1 << 20);
    const records: UsnRecord[] = [];
    let usn = BigInt(since.kind === "usn" ? since.usn : 0);
    // Read up to where the journal was when we queried it; later changes are read next time.
    while (usn < journal.nextUsn) {
      input.writeBigInt64LE(usn, 0);
      let n: number;
      try {
        n = k.ioctl(h, FSCTL_READ_USN_JOURNAL, input, out);
      } catch (e) {
        if (e instanceof Win32Error && e.code === ERROR_JOURNAL_ENTRY_DELETED) return { ok: false, reason: "wrapped" };
        if (e instanceof Win32Error && e.code === ERROR_JOURNAL_DELETE_IN_PROGRESS) return { ok: false, reason: "reset" };
        throw e;
      }
      if (n < 8) break;
      const next = out.readBigInt64LE(0);
      records.push(...parseUsnRecords(out, 8, n));
      if (next <= usn) break;
      usn = next;
    }
    const resolveId = (id: string) => {
      const fh = k.openById(h, id);
      if (fh === null) return null;
      try {
        return k.finalPath(fh);
      } finally {
        k.close(fh);
      }
    };
    // Windows gives back long, true-case names; the Root may be spelled with short (8.3) names or another case.
    let realRoot = root;
    try {
      realRoot = realpathSync.native(root);
    } catch {}
    const placed = placeChanges(records, resolveId, realRoot);
    const changes = respell(placed.changes, realRoot, root);
    return { ok: true, changes, unplaced: placed.unplaced, position: { kind: "usn", volume, journalId: journal.journalId, usn: usn.toString() } };
  } finally {
    k.close(h);
  }
}
