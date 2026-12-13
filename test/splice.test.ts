import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ChangedPath } from "../src/changelog/types.ts";
import { type GduEntry, GduJsonParser } from "../src/snapshot/parse.ts";
import { type Found, type GduEvent, type SpliceDisk, splice } from "../src/snapshot/splice.ts";
import { dir, file, gduJson, type Node, tempDir } from "./helpers.ts";

interface Tree {
  entry: GduEntry;
  files: GduEntry[];
  dirs: Tree[];
}

/** gdu JSON as a tree with children sorted by name, so order doesn't matter. */
function parseTree(json: string): Tree {
  const stack: Tree[] = [];
  let top: Tree | undefined;
  const parser = new GduJsonParser({
    dirStart: (entry) => {
      const t: Tree = { entry, files: [], dirs: [] };
      stack.at(-1)?.dirs.push(t);
      stack.push(t);
      top ??= t;
    },
    file: (entry) => stack.at(-1)!.files.push(entry),
    dirEnd: () => {
      const t = stack.pop()!;
      t.files.sort((a, b) => a.name.localeCompare(b.name));
      t.dirs.sort((a, b) => a.entry.name.localeCompare(b.entry.name));
    },
  });
  parser.write(json);
  parser.end();
  return top!;
}

function find(node: Node, parts: string[]): Node | undefined {
  let cur: Node | undefined = node;
  for (const p of parts) cur = cur?.children?.find((c) => c.name.toLowerCase() === p.toLowerCase());
  return cur;
}

/** A disk that holds `tree` (whose name is the Root's full path). */
function diskOf(tree: Node): SpliceDisk & { walks: string[] } {
  const rel = (p: string) => p.slice(tree.name.length).split("\\").filter(Boolean);
  const walks: string[] = [];
  return {
    walks,
    look(p): Found {
      const n = find(tree, rel(p));
      if (!n) return null;
      if (n.children) return { kind: "dir" };
      const dsize = n.dsize ?? n.asize ?? 100;
      return { kind: "file", entry: { name: n.name, asize: n.asize ?? dsize, dsize, mtime: n.mtime ?? Date.UTC(2026, 0, 1) / 1000 } };
    },
    async walk(p) {
      walks.push(p);
      const n = find(tree, rel(p))!;
      const events: GduEvent[] = [];
      const parser = new GduJsonParser({
        dirStart: (entry) => events.push({ kind: "dir", entry }),
        file: (entry) => events.push({ kind: "file", entry }),
        dirEnd: () => events.push({ kind: "end" }),
      });
      parser.write(gduJson({ ...n, name: p }));
      parser.end();
      return { events, unreadable: [`${p}\\locked`] };
    },
  };
}

const change = (path: string, o: Partial<ChangedPath> = {}): ChangedPath => ({
  path,
  previousPaths: [],
  isDir: false,
  created: false,
  deleted: false,
  renamed: false,
  contentChanged: false,
  ...o,
});

async function run(oldTree: Node, newTree: Node, changes: ChangedPath[], ignoredFolders: string[] = []) {
  const oldJson = join(tempDir(), "old.json");
  writeFileSync(oldJson, gduJson(oldTree));
  const disk = diskOf(newTree);
  let out = "";
  const result = await splice(
    { root: oldTree.name, oldJson, changes, ignoredFolders, platform: "win32", disk },
    {
      write: (c) => {
        out += c;
      },
    },
  );
  return { out, result, walks: disk.walks };
}

const R = "C:\\Root";
const oldTree = dir(R, [
  file("a.txt", 100),
  file("b.txt", 200),
  dir("s", [dir("inner", [file("f", 10)])]),
  dir("keep", [file("x", 5), dir("deep", [file("y", 7)]), dir("untouched", [file("u", 1000)])]),
  dir("gone", [file("g", 3)]),
  file("file2dir", 11),
]);
const newTree = dir(R, [
  file("a.txt", 150),
  file("c.txt", 30),
  dir("s2", [dir("inner", [file("f", 10)])]),
  dir("keep", [file("x", 5), dir("deep", [file("y", 70)]), dir("untouched", [file("u", 1000)])]),
  dir("newdir", [file("z", 4), dir("sub", [file("w", 6)])]),
  dir("file2dir", [file("q", 9)]),
]);
const changes = [
  change(`${R}\\a.txt`, { contentChanged: true }),
  change(`${R}\\b.txt`, { deleted: true }),
  change(`${R}\\c.txt`, { created: true, contentChanged: true }),
  change(`${R}\\s2`, { previousPaths: [`${R}\\s`], renamed: true, isDir: true }),
  change(`${R}\\keep\\deep\\y`, { contentChanged: true }),
  change(`${R}\\keep`, { isDir: true }), // only the folder's own metadata
  change(`${R}\\gone\\g`, { deleted: true }),
  change(`${R}\\gone`, { deleted: true, isDir: true }),
  change(`${R}\\newdir`, { created: true, isDir: true }),
  change(`${R}\\newdir\\z`, { created: true }),
  change(`${R}\\newdir\\sub\\w`, { created: true }),
  change(`${R}\\file2dir`, { deleted: true }),
  change(`${R}\\file2dir`, { created: true, isDir: true }),
  change("C:\\Elsewhere\\o.txt", { contentChanged: true }),
];

describe("splice", () => {
  it("writes the same tree, with the same totals, a full Scan of the new disk would", async () => {
    const { out, result, walks } = await run(oldTree, newTree, changes);
    expect(parseTree(out)).toEqual(parseTree(gduJson(newTree)));
    // Only new, renamed or retyped folders are walked; a walked folder covers what changed inside it.
    expect(walks.sort()).toEqual([`${R}\\file2dir`, `${R}\\newdir`, `${R}\\s2`]);
    expect(result.walked).toBe(3);
    expect(result.unreadable).toContain(`${R}\\newdir\\locked`);
  });

  it("matches paths without regard to case on Windows", async () => {
    const lower = changes.map((c) => ({ ...c, path: c.path.toLowerCase(), previousPaths: c.previousPaths.map((p) => p.toLowerCase()) }));
    const { out } = await run(oldTree, newTree, lower);
    const tree = parseTree(out);
    expect(tree.entry).toMatchObject(parseTree(gduJson(newTree)).entry);
  });

  it("changes nothing when nothing changed under the Root", async () => {
    const { out, result } = await run(oldTree, oldTree, [change("C:\\Elsewhere\\o.txt", { contentChanged: true })]);
    expect(parseTree(out)).toEqual(parseTree(gduJson(oldTree)));
    expect(result.touched).toBe(0);
  });

  it("leaves ignored folders alone", async () => {
    const withIgnored = dir(R, [file("a.txt", 100), dir("cache", [file("c", 50)])]);
    const after = dir(R, [file("a.txt", 100), dir("cache", [file("c", 5000)])]);
    const { out } = await run(withIgnored, after, [change(`${R}\\cache\\c`, { contentChanged: true })], [`${R}\\cache`]);
    expect(parseTree(out)).toEqual(parseTree(gduJson(withIgnored)));
  });

  it("refuses an old JSON of another Root", async () => {
    const oldJson = join(tempDir(), "old.json");
    writeFileSync(oldJson, gduJson(dir("C:\\Other", [file("a", 1)])));
    await expect(splice({ root: R, oldJson, changes: [], ignoredFolders: [], platform: "win32", disk: diskOf(newTree) }, { write: () => undefined })).rejects.toThrow(
      /not C:\\Root/,
    );
  });
});
