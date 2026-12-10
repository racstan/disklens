// Sorting for the tree table. No DOM here, so tests can import it.
import type { TreeRow } from "../queries.ts";

export type SortCol = "name" | "size" | "files" | "folders" | "modified";
export interface SortState {
  col: SortCol;
  desc: boolean;
}

const value = (r: TreeRow, col: SortCol): number | string => {
  switch (col) {
    case "name":
      return r.name.toLowerCase();
    case "size":
      return r.size;
    case "files":
      return r.files ?? -1;
    case "folders":
      return r.folders ?? -1;
    case "modified":
      return r.modified ?? "";
  }
};

/** Sorts rows by a column; the "smaller files" row always stays last. Ties go biggest first. */
export function sortRows(rows: TreeRow[], sort: SortState): TreeRow[] {
  const dir = sort.desc ? -1 : 1;
  const main = rows.filter((r) => r.type !== "other files");
  const rest = rows.filter((r) => r.type === "other files");
  main.sort((a, b) => {
    const x = value(a, sort.col);
    const y = value(b, sort.col);
    if (x < y) return -dir;
    if (x > y) return dir;
    return b.size - a.size;
  });
  return [...main, ...rest];
}

/** Culprit kinds for the Culprits view: kinds with Stale Culprits first, then by size; Stale items first. */
export function groupCulprits<K extends { id: string; size: number; staleSize: number }, I extends { kind: string; size: number; stale: boolean }>(
  kinds: K[],
  items: I[],
): Array<{ kind: K; items: I[] }> {
  const byKind = new Map<string, I[]>();
  for (const item of items) byKind.set(item.kind, [...(byKind.get(item.kind) ?? []), item]);
  return [...kinds]
    .sort((a, b) => Number(b.staleSize > 0) - Number(a.staleSize > 0) || b.staleSize - a.staleSize || b.size - a.size)
    .map((kind) => ({ kind, items: [...(byKind.get(kind.id) ?? [])].sort((a, b) => Number(b.stale) - Number(a.stale) || b.size - a.size) }));
}
