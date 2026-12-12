// Roots: the folder or drive a Scan starts from, normalised so one Root always has one key.
import { createHash } from "node:crypto";
import { posix, win32 } from "node:path";

/** An absolute path without a trailing separator, except for a drive or filesystem root (C:\ or /). */
export function normalizeRoot(root: string, platform = process.platform): string {
  const path = platform === "win32" ? win32 : posix;
  let abs = path.resolve(root);
  if (platform === "win32") {
    abs = abs.replace(/\//g, "\\");
    if (/^[a-z]:/.test(abs)) abs = abs[0]!.toUpperCase() + abs.slice(1);
  }
  const { root: fsRoot } = path.parse(abs);
  while (abs.length > fsRoot.length && /[\\/]$/.test(abs)) abs = abs.slice(0, -1);
  return abs;
}

/** A file-name-safe key for a Root, such as "c-programming-1a2b3c4d". Case-insensitive on Windows and macOS. */
export function rootKey(root: string, platform = process.platform): string {
  const normalized = normalizeRoot(root, platform);
  const id = platform === "linux" ? normalized : normalized.toLowerCase();
  const slug = id
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(-40) || "root";
  const hash = createHash("sha1").update(id).digest("hex").slice(0, 8);
  return `${slug}-${hash}`;
}

/**
 * True if `path` lies inside `root` (a descendant, not the Root itself). Case-insensitive on Windows and
 * macOS, separator-aware, so C:\Prog doesn't contain C:\Programming2.
 */
export function isInside(path: string, root: string, platform = process.platform): boolean {
  const fold = (p: string) => (platform === "linux" ? p : p.toLowerCase());
  const child = fold(normalizeRoot(path, platform));
  const parent = fold(normalizeRoot(root, platform));
  if (child === parent) return false;
  const sep = platform === "win32" ? "\\" : "/";
  const prefix = parent.endsWith(sep) ? parent : parent + sep; // a drive or filesystem root already ends in one
  return child.startsWith(prefix);
}
