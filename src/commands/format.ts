// Plain-text tables and sizes for the CLI. --json skips all of this and prints the MCP result as is.

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

/** 1536 -> "1.5 KB". Units of 1024, as Explorer and TreeSize show them. */
export function bytes(n: number): string {
  const sign = n < 0 ? "-" : "";
  let v = Math.abs(n);
  let u = 0;
  while (v >= 1024 && u < UNITS.length - 1) {
    v /= 1024;
    u++;
  }
  const digits = u === 0 || v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return `${sign}${v.toFixed(digits)} ${UNITS[u]}`;
}

/** +1.5 GB / -20 MB. */
export function signedBytes(n: number): string {
  return n > 0 ? `+${bytes(n)}` : bytes(n);
}

export function count(n: number): string {
  return n.toLocaleString("en-US");
}

export function percent(part: number, whole: number): string {
  if (!whole) return "";
  return `${((part / whole) * 100).toFixed(1)}%`;
}

export function date(iso: string | undefined): string {
  return iso ? iso.slice(0, 10) : "";
}

export interface Column {
  title: string;
  align?: "left" | "right";
}

/** A table with a header row, columns padded to their widest cell. */
export function table(columns: Array<string | Column>, rows: string[][]): string {
  const cols = columns.map((c) => (typeof c === "string" ? { title: c, align: "left" as const } : c));
  const widths = cols.map((c, i) => Math.max(c.title.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: string[]) =>
    cols
      .map((c, i) => {
        const cell = cells[i] ?? "";
        return c.align === "right" ? cell.padStart(widths[i]!) : cell.padEnd(widths[i]!);
      })
      .join("  ")
      .trimEnd();
  return [line(cols.map((c) => c.title)), line(widths.map((w) => "-".repeat(w))), ...rows.map(line)].join("\n");
}

export function sizeTitle(sizeType: "disk" | "apparent"): string {
  return sizeType === "apparent" ? "Apparent size" : "Size";
}

export const right = (title: string): Column => ({ title, align: "right" });
