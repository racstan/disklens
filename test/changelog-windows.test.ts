import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkPosition,
  journalPosition,
  parseUsnRecords,
  placeChanges,
  REASON,
  readChangesSince,
  respell,
  type UsnRecord,
  volumeOf,
} from "../src/changelog/windows.ts";

/** A USN_RECORD_V2 as FSCTL_READ_USN_JOURNAL returns it. */
function v2(id: bigint, parent: bigint, usn: bigint, reason: number, name: string, attributes = 0x20): Buffer {
  const nameBytes = Buffer.from(name, "utf16le");
  const length = Math.ceil((60 + nameBytes.length) / 8) * 8;
  const b = Buffer.alloc(length);
  b.writeUInt32LE(length, 0);
  b.writeUInt16LE(2, 4);
  b.writeBigUInt64LE(id, 8);
  b.writeBigUInt64LE(parent, 16);
  b.writeBigInt64LE(usn, 24);
  b.writeUInt32LE(reason, 40);
  b.writeUInt32LE(attributes, 52);
  b.writeUInt16LE(nameBytes.length, 56);
  b.writeUInt16LE(60, 58);
  nameBytes.copy(b, 60);
  return b;
}

/** A USN_RECORD_V3, with 128-bit file IDs. */
function v3(idHigh: bigint, idLow: bigint, usn: bigint, reason: number, name: string): Buffer {
  const nameBytes = Buffer.from(name, "utf16le");
  const length = Math.ceil((76 + nameBytes.length) / 8) * 8;
  const b = Buffer.alloc(length);
  b.writeUInt32LE(length, 0);
  b.writeUInt16LE(3, 4);
  b.writeBigUInt64LE(idLow, 8);
  b.writeBigUInt64LE(idHigh, 16);
  b.writeBigUInt64LE(5n, 24);
  b.writeBigInt64LE(usn, 40);
  b.writeUInt32LE(reason, 56);
  b.writeUInt32LE(0x10, 68);
  b.writeUInt16LE(nameBytes.length, 72);
  b.writeUInt16LE(76, 74);
  nameBytes.copy(b, 76);
  return b;
}

describe("parseUsnRecords", () => {
  it("reads v2 and v3 records after the leading next-USN", () => {
    const next = Buffer.alloc(8);
    const buf = Buffer.concat([next, v2(0x10n, 0x5n, 100n, REASON.FILE_CREATE, "a.txt"), v3(1n, 2n, 200n, REASON.FILE_DELETE, "ünï")]);
    const records = parseUsnRecords(buf, 8, buf.length);
    expect(records).toEqual([
      { id: "10", parentId: "5", usn: 100n, reason: REASON.FILE_CREATE, attributes: 0x20, name: "a.txt" },
      { id: "00000000000000010000000000000002", parentId: "00000000000000000000000000000005", usn: 200n, reason: REASON.FILE_DELETE, attributes: 0x10, name: "ünï" },
    ]);
  });

  it("stops at a truncated record", () => {
    const rec = v2(1n, 2n, 3n, 0, "x");
    expect(parseUsnRecords(rec, 0, rec.length - 4)).toEqual([]);
  });
});

describe("placeChanges", () => {
  const R = (id: string, parentId: string, reason: number, name: string, attributes = 0x20): UsnRecord => ({
    id,
    parentId,
    usn: 0n,
    reason,
    attributes,
    name,
  });
  // Folders that exist now: 1 = C:\, 2 = C:\Root, 3 = C:\Root\s2 (was s), 4 = C:\Root\s2\inner, 9 = C:\Other, x = C:\$Extend\$Deleted
  const existing: Record<string, string> = {
    "1": "C:\\",
    "2": "C:\\Root",
    "3": "C:\\Root\\s2",
    "4": "C:\\Root\\s2\\inner",
    "9": "C:\\Other",
    x: "C:\\$Extend\\$Deleted",
    a: "C:\\Root\\a.txt",
  };
  const resolveId = (id: string) => existing[id] ?? null;
  const { CLOSE, FILE_CREATE, FILE_DELETE, DATA_EXTEND, RENAME_OLD_NAME, RENAME_NEW_NAME } = REASON;
  const records = [
    R("a", "2", FILE_CREATE | DATA_EXTEND | CLOSE, "a.txt"),
    R("c", "2", FILE_CREATE, "c.txt"),
    R("c", "2", RENAME_OLD_NAME, "c.txt"),
    R("c", "2", RENAME_NEW_NAME | CLOSE, "d.txt"),
    R("3", "2", RENAME_OLD_NAME, "s", 0x10),
    R("3", "2", RENAME_NEW_NAME | CLOSE, "s2", 0x10),
    // A folder made and deleted with its file: neither exists now.
    R("g", "2", FILE_CREATE, "gone", 0x10),
    R("gf", "g", FILE_CREATE | DATA_EXTEND, "g.txt"),
    R("gf", "g", FILE_DELETE | CLOSE, "g.txt"),
    R("g", "2", FILE_DELETE | CLOSE, "gone", 0x10),
    // Deleted the POSIX way: moved into $Extend\$Deleted, then deleted there.
    R("p", "4", RENAME_OLD_NAME, "p.bin"),
    R("p", "x", RENAME_NEW_NAME, "0001"),
    R("p", "x", FILE_DELETE | CLOSE, "0001"),
    // Moved out of the Root: a change there.
    R("m", "2", RENAME_OLD_NAME, "moved.txt"),
    R("m", "9", RENAME_NEW_NAME | CLOSE, "moved.txt"),
    // Outside the Root.
    R("o", "9", DATA_EXTEND | CLOSE, "other.txt"),
    // A parent nobody can place.
    R("u", "zz", DATA_EXTEND | CLOSE, "lost.txt"),
  ];

  it("keeps what changed under the Root, with old paths, deletes and folder renames", () => {
    const { changes, unplaced } = placeChanges(records, resolveId, "C:\\Root");
    const byPath = Object.fromEntries(changes.map((c) => [c.path, c]));
    expect(Object.keys(byPath).sort()).toEqual(
      [
        "C:\\Other\\moved.txt",
        "C:\\Root\\a.txt",
        "C:\\Root\\d.txt",
        "C:\\Root\\gone",
        "C:\\Root\\gone\\g.txt",
        "C:\\Root\\s2",
        "C:\\Root\\s2\\inner\\p.bin",
      ].sort(),
    );
    expect(unplaced).toBe(1);
    expect(byPath["C:\\Root\\a.txt"]).toMatchObject({ created: true, contentChanged: true, deleted: false, renamed: false, isDir: false });
    expect(byPath["C:\\Root\\d.txt"]).toMatchObject({ previousPaths: ["C:\\Root\\c.txt"], renamed: true, created: true });
    expect(byPath["C:\\Root\\s2"]).toMatchObject({ previousPaths: ["C:\\Root\\s"], isDir: true, renamed: true, contentChanged: false });
    expect(byPath["C:\\Root\\gone"]).toMatchObject({ created: true, deleted: true, isDir: true });
    expect(byPath["C:\\Root\\gone\\g.txt"]).toMatchObject({ deleted: true });
    expect(byPath["C:\\Root\\s2\\inner\\p.bin"]).toMatchObject({ deleted: true, previousPaths: [] });
    expect(byPath["C:\\Other\\moved.txt"]).toMatchObject({ previousPaths: ["C:\\Root\\moved.txt"] });
  });

  it("matches the Root without regard to case, and a drive Root takes everything placed", () => {
    expect(placeChanges(records, resolveId, "c:\\root").changes).toHaveLength(7);
    expect(placeChanges(records, resolveId, "C:\\").changes).toHaveLength(8);
  });
});

describe("respell", () => {
  it("writes paths under the Root in the Root's own spelling", () => {
    const c = (path: string, previousPaths: string[] = []) => ({ path, previousPaths, isDir: false, created: false, deleted: false, renamed: false, contentChanged: true });
    expect(respell([c("C:\\Users\\Runneradmin\\x.txt", ["C:\\Users\\runneradmin\\y.txt"]), c("C:\\Other\\z")], "C:\\Users\\runneradmin", "C:\\Users\\RUNNER~1")).toEqual([
      c("C:\\Users\\RUNNER~1\\x.txt", ["C:\\Users\\RUNNER~1\\y.txt"]),
      c("C:\\Other\\z"),
    ]);
  });
});

describe("checkPosition", () => {
  const journal = { journalId: "abc", firstUsn: 1000n, nextUsn: 5000n, maxBytes: 0, deltaBytes: 0 };
  const at = (usn: string, journalId = "abc", volume = "C") => ({ kind: "usn" as const, volume, journalId, usn });
  it("says ok, reset or wrapped", () => {
    expect(checkPosition(at("1000"), "C", journal)).toBe("ok");
    expect(checkPosition(at("5000"), "c", journal)).toBe("ok");
    expect(checkPosition(at("999"), "C", journal)).toBe("wrapped");
    expect(checkPosition(at("2000", "def"), "C", journal)).toBe("reset");
    expect(checkPosition(at("6000"), "C", journal)).toBe("reset");
    expect(checkPosition(at("2000", "abc", "D"), "C", journal)).toBe("reset");
    expect(checkPosition({ kind: "fsevents", volumeUuid: "u", eventId: "1" }, "C", journal)).toBe("reset");
  });
});

describe("volumeOf", () => {
  it("gives the drive letter of a local path only", () => {
    expect(volumeOf("c:\\Programming")).toBe("C");
    expect(volumeOf("D:\\")).toBe("D");
    expect(volumeOf("\\\\server\\share\\x")).toBeNull();
  });
});

describe.runIf(process.platform === "win32")("the real change log", () => {
  it("reads its position without admin, and the changes under a folder when elevated", async () => {
    const base = mkdtempSync(join(tmpdir(), "disklens-usn-"));
    try {
      const since = await journalPosition(base);
      if (since === null) return; // a drive without a change log
      expect(since).toMatchObject({ kind: "usn", volume: volumeOf(base) });
      mkdirSync(join(base, "s"));
      writeFileSync(join(base, "a.txt"), "a");
      appendFileSync(join(base, "a.txt"), "more");
      writeFileSync(join(base, "c.txt"), "c");
      renameSync(join(base, "c.txt"), join(base, "d.txt"));
      writeFileSync(join(base, "s", "f.txt"), "f");
      renameSync(join(base, "s"), join(base, "s2"));
      writeFileSync(join(base, "e.txt"), "e");
      rmSync(join(base, "e.txt"));

      const read = await readChangesSince(base, since);
      if (!read.ok) {
        // GitHub's Windows runners are elevated, so there the journal must be read for real.
        if (process.env.GITHUB_ACTIONS) expect(read).toMatchObject({ ok: true });
        expect(read.reason).toBe("needs-admin"); // not elevated, as on a developer's machine
        return;
      }
      const real = (p: string) => p.toLowerCase();
      const paths = read.changes.map((c) => real(c.path).slice(real(base).length + 1)).sort();
      expect(paths).toEqual(["a.txt", "d.txt", "e.txt", "s2", "s2\\f.txt"]);
      expect(read.changes.find((c) => c.path.endsWith("d.txt"))!.previousPaths[0]!.toLowerCase()).toBe(real(join(base, "c.txt")));
      expect(read.position.kind === "usn" && since.kind === "usn" && BigInt(read.position.usn) > BigInt(since.usn)).toBe(true);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
