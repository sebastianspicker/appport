import { createHash } from "node:crypto";
import process from "node:process";

const fs = process.getBuiltinModule("node:fs");

export function hash(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

export function readJson(path) {
  return JSON.parse(fs.readFileSync(path, "utf8"));
}

export function readRegularFile(path, maximumBytes) {
  const stat = fs.lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximumBytes) {
    throw new Error(
      "Evidence input must be a bounded regular non-symlink file.",
    );
  }
  return { stat, contents: fs.readFileSync(path) };
}

/**
 * Reads JSON that a Windows shell redirected into a file: Windows PowerShell 5.1 writes
 * UTF-16 with a byte order mark, other tools may add one to UTF-8.
 */
export function parseJsonBytes(contents) {
  const encoding =
    contents[0] === 0xff && contents[1] === 0xfe ? "utf-16le" : "utf-8";
  return JSON.parse(
    new TextDecoder(encoding, { fatal: true }).decode(contents),
  );
}

export function regularFileDigest(path) {
  try {
    return hash(readRegularFile(path, 1024 * 1024).contents);
  } catch {
    return null;
  }
}
