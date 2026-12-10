import { describe, expect, it } from "vitest";
import { driveForRoot, linuxDrives, macDrives, NETWORK_NOTE, parentBlockDevice, parseMacMount, parseProcMounts, parseWindowsDrives, WSL_NOTE } from "../src/drives.ts";
import { gduArgs } from "../src/gdu/scan.ts";

describe("parseWindowsDrives", () => {
  const json = JSON.stringify([
    { letter: "C", type: 3, fs: "NTFS", provider: null, media: "SSD" },
    { letter: "D", type: 3, fs: "NTFS", provider: null, media: "HDD" },
    { letter: "E", type: 2, fs: "FAT32", provider: null, media: null },
    { letter: "Y", type: 4, fs: "9P", provider: "\\\\wsl.localhost\\Ubuntu", media: null },
    { letter: "Z", type: 4, fs: "FUSE-SSHFS", provider: "\\\\sshfs\\me@host", media: null },
  ]);
  it("reads kinds, spinning disks and notes", () => {
    const d = parseWindowsDrives(json);
    expect(d.get("C:\\")).toEqual({ kind: "local" });
    expect(d.get("D:\\")).toEqual({ kind: "local", rotational: true });
    expect(d.get("E:\\")).toEqual({ kind: "removable" });
    expect(d.get("Y:\\")).toEqual({ kind: "network", note: WSL_NOTE });
    expect(d.get("Z:\\")).toEqual({ kind: "network", note: NETWORK_NOTE });
  });
  it("accepts a single object and survives bad JSON", () => {
    expect(parseWindowsDrives(JSON.stringify({ letter: "C", type: 3 })).get("C:\\")).toEqual({ kind: "local" });
    expect(parseWindowsDrives("not json").size).toBe(0);
  });
});

describe("Linux and macOS mounts", () => {
  const proc = [
    "/dev/sda1 / ext4 rw 0 0",
    "/dev/nvme0n1p2 /home ext4 rw 0 0",
    "server:/export /mnt/nas nfs4 rw 0 0",
    "//pc/share /mnt/my\\040share cifs rw 0 0",
    "tmpfs /run tmpfs rw 0 0",
  ].join("\n");
  it("parses /proc/mounts", () => {
    expect(parseProcMounts(proc)[3]).toEqual({ device: "//pc/share", mount: "/mnt/my share", fstype: "cifs" });
  });
  it("marks network filesystems and rotational disks", () => {
    const d = linuxDrives(proc, (dev) => dev === "/dev/sda1");
    expect(d.get("/")).toEqual({ kind: "local", rotational: true });
    expect(d.get("/home")).toEqual({ kind: "local" });
    expect(d.get("/mnt/nas")).toEqual({ kind: "network", note: NETWORK_NOTE });
    expect(d.get("/mnt/my share")?.kind).toBe("network");
  });
  it("finds the parent device of a partition", () => {
    expect(parentBlockDevice("sda1")).toBe("sda");
    expect(parentBlockDevice("nvme0n1p2")).toBe("nvme0n1");
    expect(parentBlockDevice("mmcblk0p1")).toBe("mmcblk0");
    expect(parentBlockDevice("sda")).toBe("sda");
  });
  it("parses macOS mount output", () => {
    const out = "/dev/disk3s1 on / (apfs, local)\n//me@nas/share on /Volumes/share (smbfs, nodev, nosuid)\n";
    expect(parseMacMount(out)).toHaveLength(2);
    const d = macDrives(out);
    expect(d.get("/")).toEqual({ kind: "local" });
    expect(d.get("/Volumes/share")?.kind).toBe("network");
  });
});

describe("driveForRoot", () => {
  it("uses the letter on Windows", () => {
    const drives = [{ mount: "C:\\" }, { mount: "D:\\" }];
    expect(driveForRoot("d:\\Games", drives, "win32")?.mount).toBe("D:\\");
  });
  it("uses the longest mount prefix elsewhere", () => {
    const drives = [{ mount: "/" }, { mount: "/mnt/data" }, { mount: "/mnt/database" }];
    expect(driveForRoot("/mnt/data/x", drives, "linux")?.mount).toBe("/mnt/data");
    expect(driveForRoot("/mnt/database", drives, "linux")?.mount).toBe("/mnt/database");
    expect(driveForRoot("/home/a", drives, "linux")?.mount).toBe("/");
  });
});

describe("gduArgs sequential", () => {
  it("adds --sequential only when asked", () => {
    expect(gduArgs("/", { logFile: "l", platform: "linux" })).not.toContain("--sequential");
    expect(gduArgs("/", { logFile: "l", platform: "linux", sequential: true })).toContain("--sequential");
  });
});
