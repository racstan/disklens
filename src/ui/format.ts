// Formatting for the Dashboard: sizes in units of 1024 with one decimal, counts with separators, dates.
// No DOM here, so tests can import it.

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

export function bytes(n: number): string {
  const sign = n < 0 ? "-" : "";
  let v = Math.abs(n);
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  if (i === 0) return `${sign}${v} B`;
  return `${sign}${v.toFixed(1)} ${UNITS[i]}`;
}

export const count = (n: number | undefined): string => (n === undefined ? "" : n.toLocaleString("en-US"));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function day(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** "3 hours ago" becomes "3 h ago"; the API's wording otherwise. */
export function shortAge(age: string): string {
  return age.replace(/ minutes? ago/, " min ago").replace(/ hours? ago/, " h ago");
}

/** Share of a parent, 0..100, one decimal. */
export function percent(part: number, whole: number): number {
  if (!(whole > 0)) return 0;
  return Math.max(0, Math.min(100, Math.round((part / whole) * 1000) / 10));
}

/** Which badge colour a Culprit kind gets: dependencies, build output, caches, disk images, cloud, other. */
export type BadgeHue = "deps" | "build" | "cache" | "vm" | "cloud" | "other";

const HUES: Record<string, BadgeHue> = {
  "node-modules": "deps",
  "python-venv": "deps",
  "composer-vendor": "deps",
  "rust-target": "build",
  "maven-target": "build",
  "gradle-build": "build",
  "dotnet-build": "build",
  "js-build-cache": "build",
  "dart-build": "build",
  "xcode-derived-data": "build",
  "docker-disk": "vm",
  "wsl-disk": "vm",
  "ollama-models": "vm",
  "lm-studio-models": "vm",
  "huggingface-cache": "vm",
  "cloud-placeholders": "cloud",
};

export function badgeHue(kind: string): BadgeHue {
  if (HUES[kind]) return HUES[kind];
  if (/cache|store|registry|packages|repo|pkgs|python-cache/.test(kind)) return "cache";
  return "other";
}
