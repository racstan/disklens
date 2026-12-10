// Reads one file out of a .tgz or .zip in memory, with Node's zlib only, so the fetch script works
// the same on Windows, macOS and Linux without tar or unzip installed.
import { createHash } from "node:crypto";
import { crc32, gunzipSync, inflateRawSync } from "node:zlib";

export function sha256(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function cString(buf: Buffer, start: number, length: number): string {
  const slice = buf.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
}

/** Returns the regular file called `member` from a gzipped tar archive. */
export function extractFromTgz(archive: Uint8Array, member: string): Buffer {
  const tar = gunzipSync(archive);
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break; // end-of-archive marker
    const name = cString(header, 0, 100);
    const prefix = cString(header, 345, 155);
    const fullName = prefix ? `${prefix}/${name}` : name;
    const size = parseInt(cString(header, 124, 12).trim() || "0", 8);
    const type = String.fromCharCode(header[156] ?? 0);
    const dataStart = offset + 512;
    if ((type === "0" || type === "\0") && fullName.replace(/^\.\//, "") === member) {
      if (dataStart + size > tar.length) throw new Error(`Truncated tar entry ${member}`);
      return Buffer.from(tar.subarray(dataStart, dataStart + size));
    }
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${member} not found in the tar archive`);
}

/** Returns the file called `member` from a zip archive (stored or deflated, no zip64). */
export function extractFromZip(archive: Uint8Array, member: string): Buffer {
  const zip = Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error("Not a zip archive: no end-of-central-directory record");
  const entries = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error("Corrupt zip central directory");
    const method = zip.readUInt16LE(p + 10);
    const crc = zip.readUInt32LE(p + 16);
    const compressedSize = zip.readUInt32LE(p + 20);
    const size = zip.readUInt32LE(p + 24);
    const nameLength = zip.readUInt16LE(p + 28);
    const extraLength = zip.readUInt16LE(p + 30);
    const commentLength = zip.readUInt16LE(p + 32);
    const localOffset = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + nameLength).toString("utf8");
    p += 46 + nameLength + extraLength + commentLength;
    if (name !== member) continue;

    if (compressedSize === 0xffffffff || size === 0xffffffff) throw new Error("zip64 archives aren't supported");
    if (zip.readUInt32LE(localOffset) !== 0x04034b50) throw new Error("Corrupt zip local header");
    const dataStart = localOffset + 30 + zip.readUInt16LE(localOffset + 26) + zip.readUInt16LE(localOffset + 28);
    const raw = zip.subarray(dataStart, dataStart + compressedSize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`Unsupported zip compression method ${method}`);
    if (data.length !== size || crc32(data) !== crc) throw new Error(`${member} failed its zip CRC check`);
    return data;
  }
  throw new Error(`${member} not found in the zip archive`);
}

export function extractMember(archiveName: string, archive: Uint8Array, member: string): Buffer {
  if (archiveName.endsWith(".zip")) return extractFromZip(archive, member);
  if (archiveName.endsWith(".tgz") || archiveName.endsWith(".tar.gz")) return extractFromTgz(archive, member);
  throw new Error(`Don't know how to open ${archiveName}`);
}
