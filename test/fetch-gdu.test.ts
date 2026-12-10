import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { PLATFORMS } from "../src/gdu/platforms.ts";
import { extractFromTgz, extractFromZip, extractMember, sha256 } from "../scripts/lib/archive.ts";
import { gduAsset, gduAssetUrl } from "../scripts/lib/gdu-release.ts";
import { platformDirName, platformPackageJson } from "../scripts/lib/layout.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function tarEntry(name: string, data: Buffer, type = "0"): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, "utf8");
  header.write("0000755\0", 100);
  header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
  header.write(type, 156);
  header.write("ustar\0", 257);
  const padded = Buffer.alloc(Math.ceil(data.length / 512) * 512);
  data.copy(padded);
  return Buffer.concat([header, padded]);
}

function tgz(...entries: Buffer[]): Buffer {
  return gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
}

function zip(name: string, data: Buffer, method: 0 | 8 = 8): Buffer {
  const body = method === 8 ? deflateRawSync(data) : data;
  const nameBuf = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(crc32(data), 16);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const cdOffset = local.length + nameBuf.length + body.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + nameBuf.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, nameBuf, body, central, nameBuf, eocd]);
}

describe("archive extraction", () => {
  const binary = Buffer.from("\x7fELF pretend binary ".repeat(100));

  it("reads a file out of a .tgz, skipping other entries", () => {
    const archive = tgz(tarEntry("README", Buffer.from("hi")), tarEntry("gdu_linux_arm64", binary));
    expect(extractFromTgz(archive, "gdu_linux_arm64").equals(binary)).toBe(true);
    expect(() => extractFromTgz(archive, "nope")).toThrow(/not found/);
  });

  it("reads deflated and stored files out of a .zip", () => {
    expect(extractFromZip(zip("gdu.exe", binary), "gdu.exe").equals(binary)).toBe(true);
    expect(extractFromZip(zip("gdu.exe", binary, 0), "gdu.exe").equals(binary)).toBe(true);
    expect(() => extractFromZip(zip("gdu.exe", binary), "other.exe")).toThrow(/not found/);
  });

  it("rejects a zip entry that fails its CRC", () => {
    const bad = zip("gdu.exe", binary, 0);
    const at = 30 + "gdu.exe".length; // first byte of the stored data
    bad[at] = (bad[at] ?? 0) ^ 0xff;
    expect(() => extractFromZip(bad, "gdu.exe")).toThrow(/CRC/);
  });

  it("picks the format from the asset name", () => {
    expect(extractMember("x.exe.zip", zip("a", binary), "a").equals(binary)).toBe(true);
    expect(extractMember("x.tgz", tgz(tarEntry("a", binary)), "a").equals(binary)).toBe(true);
    expect(() => extractMember("x.rar", binary, "a")).toThrow(/Don't know/);
  });

  it("hashes with SHA-256", () => {
    expect(sha256(Buffer.from("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("gdu release pins", () => {
  it("pins a 64-hex checksum and a download URL for every platform", () => {
    for (const p of PLATFORMS) {
      const asset = gduAsset(p);
      expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(gduAssetUrl(asset)).toBe(`https://github.com/dundee/gdu/releases/download/v5.38.0/${asset.asset}`);
    }
  });
});

describe("platform package layout", () => {
  it("restricts each package to its os and cpu and keeps gdu's MIT licence", () => {
    const json = platformPackageJson({ os: "linux", cpu: "arm64" }, "1.2.3", "5.38.0");
    expect(json).toMatchObject({
      name: "@disklens/gdu-linux-arm64",
      version: "1.2.3",
      license: "MIT",
      os: ["linux"],
      cpu: ["arm64"],
      files: ["bin", "LICENSE.md", "README.md"],
    });
    expect(platformDirName({ os: "win32", cpu: "x64" })).toBe("gdu-win32-x64");
  });

  it("ships gdu's own licence text", () => {
    expect(readFileSync(join(root, "third_party", "gdu", "LICENSE.md"), "utf8")).toMatch(/Daniel Milde/);
  });
});
