import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPosition, eventsToChanges, FLAG, type FsEvent, fseventsPosition, readFseventsSince } from "../src/changelog/macos.ts";

const ev = (path: string, flags: number, id = 1n): FsEvent => ({ path, flags, id });
const { ItemCreated, ItemRemoved, ItemRenamed, ItemModified, ItemIsFile, ItemIsDir, MustScanSubDirs, HistoryDone, EventIdsWrapped } = FLAG;

describe("eventsToChanges", () => {
  const now = new Set(["/Users/ana/proj/a.txt", "/Users/ana/proj/d.txt", "/Users/ana/proj/s2"]);
  const exists = (p: string) => now.has(p);

  it("keeps what changed under the Root, and tells renamed-away names from new ones", () => {
    const { changes, wrapped } = eventsToChanges(
      [
        ev("/Users/ana/proj/a.txt", ItemCreated | ItemIsFile),
        ev("/Users/ana/proj/a.txt", ItemModified | ItemIsFile),
        ev("/Users/ana/proj/c.txt", ItemRenamed | ItemIsFile),
        ev("/System/Volumes/Data/Users/ana/proj/d.txt", ItemRenamed | ItemIsFile),
        ev("/Users/ana/proj/s", ItemRenamed | ItemIsDir),
        ev("/Users/ana/proj/s2", ItemRenamed | ItemIsDir),
        ev("/Users/ana/proj/e.txt", ItemCreated | ItemRemoved | ItemIsFile),
        ev("/Users/ana/proj/lost", MustScanSubDirs),
        ev("/Users/ana/other.txt", ItemModified | ItemIsFile),
        ev("/Users/ana/proj", HistoryDone),
      ],
      "/Users/ana/proj",
      exists,
    );
    expect(wrapped).toBe(false);
    const by = Object.fromEntries(changes.map((c) => [c.path, c]));
    expect(Object.keys(by).sort()).toEqual(
      ["a.txt", "c.txt", "d.txt", "e.txt", "lost", "s", "s2"].map((n) => `/Users/ana/proj/${n}`),
    );
    expect(by["/Users/ana/proj/a.txt"]).toMatchObject({ created: true, contentChanged: true, deleted: false });
    expect(by["/Users/ana/proj/c.txt"]).toMatchObject({ deleted: true, renamed: true, created: false });
    expect(by["/Users/ana/proj/d.txt"]).toMatchObject({ deleted: false, renamed: true, created: true });
    expect(by["/Users/ana/proj/s2"]).toMatchObject({ isDir: true, created: true });
    expect(by["/Users/ana/proj/e.txt"]).toMatchObject({ deleted: true });
    expect(by["/Users/ana/proj/lost"]).toMatchObject({ rescan: true, isDir: true });
  });

  it("says wrapped when events were lost at or above the Root, or the IDs wrapped", () => {
    expect(eventsToChanges([ev("/Users/ana", MustScanSubDirs)], "/Users/ana/proj", exists).wrapped).toBe(true);
    expect(eventsToChanges([ev("/Users/ana/proj", MustScanSubDirs)], "/Users/ana/proj", exists).wrapped).toBe(true);
    expect(eventsToChanges([ev("/", EventIdsWrapped)], "/Users/ana/proj", exists).wrapped).toBe(true);
  });
});

describe("checkPosition", () => {
  it("says reset when the volume's history was made again", () => {
    const at = (eventId: string, volumeUuid = "U") => ({ kind: "fsevents" as const, volumeUuid, eventId });
    expect(checkPosition(at("10"), "U", 20n)).toBe("ok");
    expect(checkPosition(at("10", "V"), "U", 20n)).toBe("reset");
    expect(checkPosition(at("30"), "U", 20n)).toBe("reset");
    expect(checkPosition({ kind: "usn", volume: "C", journalId: "1", usn: "1" }, "U", 20n)).toBe("reset");
  });
});

describe.runIf(process.platform === "darwin")("the real FSEvents history", () => {
  it("replays the changes under a folder since a saved position", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "disklens-fsevents-")));
    try {
      const since = await fseventsPosition(base);
      if (since === null) return; // a volume without history
      mkdirSync(join(base, "s"));
      writeFileSync(join(base, "a.txt"), "a");
      writeFileSync(join(base, "c.txt"), "c");
      renameSync(join(base, "c.txt"), join(base, "d.txt"));
      renameSync(join(base, "s"), join(base, "s2"));
      // fseventsd writes its history in batches; give it a moment.
      await new Promise((r) => setTimeout(r, 3000));
      const read = await readFseventsSince(base, since);
      expect(read.ok).toBe(true);
      if (!read.ok) return;
      const names = read.changes.map((c) => c.path.slice(base.length + 1));
      for (const n of ["a.txt", "c.txt", "d.txt", "s2"]) expect(names).toContain(n);
      expect(read.changes.find((c) => c.path.endsWith("c.txt"))).toMatchObject({ deleted: true });
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }, 60_000);
});
