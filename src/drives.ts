// What kind each drive is: local, removable or network, and whether it spins. Network drives are slow
// to scan and can double-count (the WSL share), and spinning hard drives scan much faster with gdu's
// --sequential. Detection never fails a caller: any error means "local, not rotational".
import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export type DriveKind = "local" | "removable" | "network";

export interface DriveKindInfo {
  kind: DriveKind;
  /** True only for a spinning hard drive. */
  rotational?: boolean;
  note?: string;
}

export const WSL_NOTE = "WSL share: its files are already counted in the WSL disk image on your system drive";
export const NETWORK_NOTE = "Network drive: scanning reads another computer over the network";

const NETWORK_FS = new Set(["nfs", "nfs4", "cifs", "smb3", "smbfs", "fuse.sshfs", "sshfs", "9p", "ceph", "glusterfs", "davfs", "fuse.rclone"]);
const MAC_NETWORK_FS = new Set(["smbfs", "nfs", "afpfs", "webdav", "macfuse", "osxfuse"]);

interface WinRow {
  letter?: unknown;
  type?: unknown;
  fs?: unknown;
  provider?: unknown;
  media?: unknown;
}

/** Reads the JSON the Windows PowerShell query prints (an array, or one object) into drive info by mount (`C:\`). */
export function parseWindowsDrives(json: string): Map<string, DriveKindInfo> {
  const out = new Map<string, DriveKindInfo>();
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return out;
  }
  const rows = (Array.isArray(data) ? data : [data]) as WinRow[];
  for (const row of rows) {
    if (!row || typeof row.letter !== "string" || !/^[A-Za-z]$/.test(row.letter)) continue;
    const mount = `${row.letter.toUpperCase()}:\\`;
    const provider = typeof row.provider === "string" ? row.provider : "";
    if (row.type === 4) {
      out.set(mount, { kind: "network", note: provider.toLowerCase().startsWith("\\\\wsl") ? WSL_NOTE : NETWORK_NOTE });
    } else if (row.type === 2) {
      out.set(mount, { kind: "removable" });
    } else {
      const hdd = typeof row.media === "string" && row.media.toUpperCase() === "HDD";
      out.set(mount, hdd ? { kind: "local", rotational: true } : { kind: "local" });
    }
  }
  return out;
}

export interface MountEntry {
  device: string;
  mount: string;
  fstype: string;
}

/** Reads /proc/mounts. Spaces in a mount point are written as \040. */
export function parseProcMounts(text: string): MountEntry[] {
  const unescape = (s: string) => s.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)));
  const out: MountEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line.split(" ");
    if (parts.length < 3) continue;
    out.push({ device: unescape(parts[0]!), mount: unescape(parts[1]!), fstype: parts[2]! });
  }
  return out;
}

/** Reads macOS `mount` output: `//user@host/share on /Volumes/share (smbfs, nodev)`. */
export function parseMacMount(text: string): MountEntry[] {
  const out: MountEntry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(.+?) on (.+) \(([^,)]+)/.exec(line);
    if (m) out.push({ device: m[1]!, mount: m[2]!, fstype: m[3]!.trim() });
  }
  return out;
}

/** The whole-disk name for a block device name: nvme0n1p2 -> nvme0n1, mmcblk0p1 -> mmcblk0, sda1 -> sda. */
export function parentBlockDevice(name: string): string {
  const m = /^((?:nvme\d+n\d+|mmcblk\d+|loop\d+))p\d+$/.exec(name);
  if (m) return m[1]!;
  return name.replace(/^((?:sd|hd|vd|xvd)[a-z]+)\d+$/, "$1");
}

function networkNote(fstype: string, device: string): string {
  return fstype === "9p" && /wsl/i.test(device) ? WSL_NOTE : NETWORK_NOTE;
}

function linuxRotational(device: string): boolean | undefined {
  if (!device.startsWith("/dev/")) return undefined;
  const name = device.slice(5).replace(/\//g, "!");
  for (const candidate of [name, parentBlockDevice(name)]) {
    try {
      return readFileSync(`/sys/class/block/${candidate}/queue/rotational`, "utf8").trim() === "1";
    } catch {
      // Not a whole disk; try its parent.
    }
  }
  return undefined;
}

function fromMounts(entries: MountEntry[], networkFs: Set<string>, rotational: (device: string) => boolean | undefined): Map<string, DriveKindInfo> {
  const out = new Map<string, DriveKindInfo>();
  for (const e of entries) {
    if (networkFs.has(e.fstype)) {
      out.set(e.mount, { kind: "network", note: networkNote(e.fstype, e.device) });
    } else {
      out.set(e.mount, rotational(e.device) ? { kind: "local", rotational: true } : { kind: "local" });
    }
  }
  return out;
}

export function linuxDrives(procMounts: string, rotational: (device: string) => boolean | undefined = linuxRotational): Map<string, DriveKindInfo> {
  return fromMounts(parseProcMounts(procMounts), NETWORK_FS, rotational);
}

export function macDrives(mountOutput: string): Map<string, DriveKindInfo> {
  return fromMounts(parseMacMount(mountOutput), MAC_NETWORK_FS, () => undefined);
}

const WINDOWS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$media = @{}
Get-Partition | Where-Object { $_.DriveLetter } | ForEach-Object {
  $d = Get-PhysicalDisk -DeviceNumber $_.DiskNumber
  if ($d) { $media[[string]$_.DriveLetter] = [string]$d.MediaType }
}
$rows = @(Get-CimInstance Win32_LogicalDisk | ForEach-Object {
  $l = $_.DeviceID.Substring(0, 1)
  [pscustomobject]@{ letter = $l; type = [int]$_.DriveType; fs = $_.FileSystem; provider = $_.ProviderName; media = $media[$l] }
})
ConvertTo-Json -InputObject $rows -Compress
`;

/**
 * Detection is cached. After a minute a fresh detection starts in the background (the stale answer is
 * used meanwhile), so a drive plugged in or mapped later is seen without a restart, and the server never
 * waits on PowerShell again after the first time.
 */
const CACHE_MS = 60_000;
let cached: { at: number; info: Map<string, DriveKindInfo> } | undefined;
let refreshing = false;

function windowsArgs(): string[] {
  return ["-NoProfile", "-Command", WINDOWS_SCRIPT];
}

function detectNow(platform: string): Map<string, DriveKindInfo> {
  try {
    if (platform === "win32") {
      return parseWindowsDrives(execFileSync("powershell.exe", windowsArgs(), { encoding: "utf8", timeout: 20_000, windowsHide: true }));
    }
    if (platform === "linux") return linuxDrives(readFileSync("/proc/mounts", "utf8"));
    if (platform === "darwin") return macDrives(execFileSync("mount", { encoding: "utf8", timeout: 10_000 }));
  } catch {
    // Fall back to "local" for every drive.
  }
  return new Map();
}

function refreshInBackground(platform: string): void {
  if (refreshing) return;
  refreshing = true;
  const done = (info: Map<string, DriveKindInfo> | undefined) => {
    refreshing = false;
    cached = { at: Date.now(), info: info && info.size > 0 ? info : (cached?.info ?? new Map()) };
  };
  if (platform !== "win32") {
    done(detectNow(platform)); // Cheap off Windows: a file read or one quick command.
    return;
  }
  execFile("powershell.exe", windowsArgs(), { encoding: "utf8", timeout: 20_000, windowsHide: true }, (error, stdout) => {
    done(error ? undefined : parseWindowsDrives(stdout));
  });
}

/** Drive info by mount, for this computer; empty when detection fails. */
export function detectDrives(platform: string = process.platform): Map<string, DriveKindInfo> {
  if (platform !== process.platform) return detectNow(platform);
  if (!cached) cached = { at: Date.now(), info: detectNow(platform) };
  else if (Date.now() - cached.at >= CACHE_MS) refreshInBackground(platform);
  return cached.info;
}

/** The drive a Root is on: its letter on Windows, else the longest mount prefix. */
export function driveForRoot<T extends { mount: string }>(root: string, drives: T[], platform: string = process.platform): T | undefined {
  if (platform === "win32") {
    const letter = /^([A-Za-z]):/.exec(root)?.[1]?.toUpperCase();
    return letter ? drives.find((d) => d.mount.toUpperCase().startsWith(`${letter}:`)) : undefined;
  }
  let best: T | undefined;
  for (const d of drives) {
    const m = d.mount.endsWith("/") ? d.mount : `${d.mount}/`;
    if ((root === d.mount || root.startsWith(m)) && (!best || d.mount.length > best.mount.length)) best = d;
  }
  return best;
}
