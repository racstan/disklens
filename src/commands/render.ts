// Turns each operation's result into the readable text the CLI prints by default.
import type { ListTreeResult, PerRoot, ScanJob, ScansResult, TreeEntry } from "../operations.js";
import type {
  CulpritKindSummary,
  Drive,
  CulpritsResult,
  GrowthResult,
  LargestResult,
  Overview,
  OverviewWithoutRoot,
  SnapshotAge,
} from "../queries.js";
import { bytes, count, date, percent, right, signedBytes, sizeTitle, table } from "./format.js";

export function snapshotLine(s: SnapshotAge): string {
  return `Snapshot of ${s.root}, taken ${s.age} (${s.takenAt.slice(0, 16).replace("T", " ")} UTC).`;
}

function ms(n: number | undefined): string {
  if (n === undefined) return "";
  const s = Math.round(n / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** SSD/local, HDD, network or removable. */
export function driveKind(d: Drive): string {
  if (d.kind === "network" || d.kind === "removable") return d.kind;
  return d.rotational ? "HDD" : "SSD/local";
}

export function renderOverview(result: Overview | OverviewWithoutRoot): string {
  if ("drives" in result) {
    const out = [
      table(
        ["Drive", "Kind", right("Size"), right("Used"), right("Free"), right("Free %")],
        result.drives.map((d) => [d.mount, driveKind(d), bytes(d.total), bytes(d.used), bytes(d.free), percent(d.free, d.total)]),
      ),
      ...result.drives.filter((d) => d.note).map((d) => `${d.mount} ${d.note}`),
    ];
    if (result.snapshots.length === 0) {
      out.push("", "No Snapshots yet. Scan a drive or folder first: disklens scan <path>");
    } else {
      out.push(
        "",
        "Snapshots:",
        table(
          ["Root", right("Size"), right("Items"), "Taken"],
          result.snapshots.map((s) => [s.root, bytes(s.size), count(s.items), s.age]),
        ),
        "",
        "Next: disklens overview <root>",
      );
    }
    return out.join("\n");
  }
  const out = [
    `${result.root}: ${bytes(result.size)} in ${count(result.items)} items (${count(result.folders)} folders).`,
    snapshotLine(result.snapshot),
  ];
  if (result.unreadable > 0) out.push(`${count(result.unreadable)} folders couldn't be read; their contents are missing.`);
  if (result.ignoredFolders.length > 0) out.push(`Ignored folders: ${result.ignoredFolders.join(", ")}`);
  out.push(
    "",
    "Biggest:",
    table(
      ["Name", right(sizeTitle(result.sizeType)), right("Share"), right("Items"), "Culprit"],
      result.biggest.map((e) => [e.name, bytes(e.size), percent(e.size, result.size), e.items ? count(e.items) : "", e.culprit ?? ""]),
    ),
  );
  if (result.culpritKinds.length > 0) out.push("", "Culprits:", kindTable(result.culpritKinds, result.sizeType));
  return out.join("\n");
}

function kindTable(kinds: CulpritKindSummary[], sizeType: "disk" | "apparent"): string {
  return table(
    ["Kind", "Id", right("Count"), right(sizeTitle(sizeType)), right("Stale"), right("Stale size")],
    kinds.map((k) => [k.name, k.id, count(k.count), bytes(k.size), count(k.staleCount), bytes(k.staleSize)]),
  );
}

export function renderList(result: ListTreeResult): string {
  const rows: string[][] = [];
  const walk = (entries: TreeEntry[], level: number) => {
    for (const e of entries) {
      const name = `${"  ".repeat(level)}${e.name}${e.type === "folder" ? sepOf(result.path) : ""}`;
      rows.push([name, bytes(e.size), percent(e.size, result.size), e.items ? count(e.items) : "", date(e.modified), e.culprit ?? ""]);
      if (e.children) walk(e.children, level + 1);
    }
  };
  walk(result.entries, 0);
  return [
    `${result.path}: ${bytes(result.size)} in ${count(result.items)} items.`,
    snapshotLine(result.snapshot),
    "",
    table(["Name", right(sizeTitle(result.sizeType)), right("Share"), right("Items"), "Modified", "Culprit"], rows),
  ].join("\n");
}

const sepOf = (path: string) => (path.includes("\\") ? "\\" : "/");

function renderCulpritsOne(result: CulpritsResult): string {
  const out = [`Culprits under ${result.path}: ${bytes(result.size)}.`, snapshotLine(result.snapshot)];
  if (result.kinds.length === 0) {
    out.push("", "No Culprits found.");
    return out.join("\n");
  }
  out.push("", kindTable(result.kinds, result.sizeType));
  if (result.items.length > 0) {
    out.push(
      "",
      `Biggest (Stale = its project unchanged for ${result.staleAgeDays} days):`,
      table(
        [right(sizeTitle(result.sizeType)), "Kind", "Stale", "Path"],
        result.items.map((i) => [bytes(i.size), i.kind, i.stale ? "stale" : "", i.path]),
      ),
    );
  }
  out.push("", "How to free (DiskLens never deletes anything):");
  for (const k of result.kinds) out.push(`  ${k.name}: ${k.howToFree}`);
  return out.join("\n");
}

export function renderCulprits(result: CulpritsResult | PerRoot<CulpritsResult>): string {
  return "roots" in result ? result.roots.map(renderCulpritsOne).join("\n\n") : renderCulpritsOne(result);
}

function renderLargestOne(result: LargestResult): string {
  const out = [`Largest ${result.type} under ${result.path}.`, snapshotLine(result.snapshot)];
  if (result.type === "files") out.push(`Files under ${bytes(result.indexMinFileSize)} aren't indexed.`);
  out.push(
    "",
    table(
      [right(sizeTitle(result.sizeType)), "Modified", "Culprit", "Path"],
      result.entries.map((e) => [bytes(e.size), date(e.modified), e.culprit ?? "", e.path]),
    ),
  );
  return out.join("\n");
}

export function renderLargest(result: LargestResult | PerRoot<LargestResult>): string {
  return "roots" in result ? result.roots.map(renderLargestOne).join("\n\n") : renderLargestOne(result);
}

export function renderGrowth(result: GrowthResult): string {
  return [
    `${result.path}: ${bytes(result.before)} -> ${bytes(result.after)} (${signedBytes(result.change)}).`,
    `Between the Snapshot taken ${result.previous.age} and the one taken ${result.snapshot.age}.`,
    "",
    result.entries.length === 0
      ? "No sub-folder changed."
      : table(
          [right("Change"), right("Before"), right("After"), "Status", "Folder"],
          result.entries.map((e) => [signedBytes(e.change), bytes(e.before), bytes(e.after), e.status, e.path]),
        ),
  ].join("\n");
}

function jobRow(j: ScanJob): string[] {
  const items = j.items !== undefined ? count(j.items) + (j.status === "running" && j.expectedItems ? ` of ~${count(j.expectedItems)}` : "") : "";
  const status = j.status === "running" && j.phase ? `${j.status} (${j.phase})` : j.status;
  const quick = j.quick ? (j.quick.used ? `quick: ${count(j.quick.changes ?? 0)} changes` : `full Scan: ${j.quick.fellBackBecause ?? ""}`) : "";
  const unreadable = j.unreadable ? `${count(j.unreadable)} folders unreadable` : "";
  const note = j.error ?? (j.otherProcess ? `run by process ${j.otherProcess}` : [quick, unreadable].filter(Boolean).join("; "));
  return [j.root, status, items, ms(j.elapsedMs), j.snapshot?.age ?? "none", note];
}

export function renderScans(result: ScansResult): string {
  const skipped = (result.skipped ?? []).map((d) => `Skipped ${d.mount} (network drive): ${d.reason}. Scan it by name to include it.`);
  if (result.scans.length === 0) return ["No Scans running or started.", ...skipped].join("\n");
  return [table(["Root", "Status", right("Items"), right("Time"), "Snapshot", "Note"], result.scans.map(jobRow)), ...skipped].join("\n");
}
