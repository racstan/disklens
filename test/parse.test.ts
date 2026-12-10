import { describe, expect, it } from "vitest";
import { type GduEntry, GduJsonError, GduJsonParser } from "../src/snapshot/parse.ts";
import { dir, file, gduJson } from "./helpers.ts";

function collect(chunks: string[]) {
  const events: string[] = [];
  const parser = new GduJsonParser({
    meta: (m) => events.push(`meta ${m.progver}`),
    dirStart: (e: GduEntry) => events.push(`[${e.name} ${e.dsize} ${e.items}`),
    file: (e: GduEntry) => events.push(`${e.name} ${e.dsize}`),
    dirEnd: () => events.push("]"),
  });
  for (const c of chunks) parser.write(c);
  parser.end();
  return { events, parser };
}

const tricky = gduJson(
  dir("C:\\Root", [
    file('we]ird{name}"quoted".txt', 10),
    file("back\\slash\\", 20),
    dir("sub", [file("a", 1), dir("empty", [])]),
    file("ünïcødé 文件", 5),
  ]),
);

const expected = [
  "meta v5.38.0",
  "[C:\\Root 36 7",
  'we]ird{name}"quoted".txt 10',
  "back\\slash\\ 20",
  "[sub 1 3",
  "a 1",
  "[empty 0 1",
  "]",
  "]",
  "ünïcødé 文件 5",
  "]",
];

describe("GduJsonParser", () => {
  it("reads folders, files and their nesting", () => {
    const { events, parser } = collect([tricky]);
    expect(events).toEqual(expected);
    expect(parser.entries).toBe(7);
  });

  it("gives the same result however the stream is cut into chunks", () => {
    for (let cut = 1; cut < tricky.length; cut++) {
      expect(collect([tricky.slice(0, cut), tricky.slice(cut)]).events).toEqual(expected);
    }
    const singleChars = [...tricky];
    expect(collect(singleChars).events).toEqual(expected);
  });

  it("reads gdu's real line layout", () => {
    const real =
      '[1,2,{"progname":"gdu","progver":"v5.38.0","timestamp":1796893624},\n' +
      '[{"name":"C:\\\\src","asize":5193,"dsize":5193,"items":3,"mtime":1796891739},\n' +
      '{"name":"cli.ts","asize":756,"dsize":756,"mtime":1796891739},\n' +
      '[{"name":"gdu","asize":4230,"dsize":4230,"items":1,"mtime":1796891739}]]]\n';
    expect(collect([real]).events).toEqual(["meta v5.38.0", "[C:\\src 5193 3", "cli.ts 756", "[gdu 4230 1", "]", "]"]);
  });

  it("refuses JSON that ends early", () => {
    expect(() => collect([tricky.slice(0, tricky.length / 2)])).toThrow(GduJsonError);
    expect(() => collect([""])).toThrow(/ended early/);
  });
});
