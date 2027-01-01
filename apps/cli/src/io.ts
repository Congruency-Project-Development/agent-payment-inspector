import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  unlinkSync,
  writeSync,
} from "node:fs";

import { CliFailure, type InputArgument } from "./args.js";

const MAX_INPUT_BYTES = 1_048_576;
const MAX_TOTAL_INPUT_BYTES = 2_097_152;
const READ_CHUNK_BYTES = 65_536;

export interface ReadInput {
  readonly source: InputArgument["source"];
  readonly encoding: "utf8-json";
  readonly bytes: Uint8Array;
}

function readBounded(fd: number, maximum: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const remaining = maximum + 1 - total;
    if (remaining <= 0) throw new CliFailure("input_limit_exceeded", 5);
    const chunk = new Uint8Array(Math.min(READ_CHUNK_BYTES, remaining));
    const count = readSync(fd, chunk, 0, chunk.length, null);
    if (count === 0) break;
    total += count;
    if (total > maximum) throw new CliFailure("input_limit_exceeded", 5);
    chunks.push(count === chunk.length ? chunk : chunk.slice(0, count));
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function readRegularFile(filename: string, maximum: number): Uint8Array {
  let fd: number | undefined;
  try {
    const initial = lstatSync(filename);
    if (!initial.isFile() || initial.isSymbolicLink()) throw new CliFailure("input_io_failed");
    fd = openSync(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    if (!fstatSync(fd).isFile()) throw new CliFailure("input_io_failed");
    return readBounded(fd, maximum);
  } catch (error) {
    if (error instanceof CliFailure) throw error;
    throw new CliFailure("input_io_failed");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function readInputs(inputs: readonly InputArgument[]): readonly ReadInput[] {
  const output: ReadInput[] = [];
  let total = 0;
  for (const input of inputs) {
    if (MAX_TOTAL_INPUT_BYTES - total < 0) throw new CliFailure("input_limit_exceeded", 5);
    let bytes: Uint8Array;
    if (input.path === "-") {
      try {
        bytes = readBounded(0, Math.min(MAX_INPUT_BYTES, MAX_TOTAL_INPUT_BYTES - total));
      } catch (error) {
        if (error instanceof CliFailure) throw error;
        throw new CliFailure("input_io_failed");
      }
    } else {
      bytes = readRegularFile(input.path, Math.min(MAX_INPUT_BYTES, MAX_TOTAL_INPUT_BYTES - total));
      if (bytes.length > MAX_TOTAL_INPUT_BYTES - total) throw new CliFailure("input_limit_exceeded", 5);
    }
    total += bytes.length;
    output.push({ source: input.source, encoding: "utf8-json", bytes });
  }
  return output;
}

export function writeExclusiveExport(filename: string, contents: string): void {
  let fd: number | undefined;
  let created = false;
  try {
    const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
    fd = openSync(filename, flags, 0o600);
    created = true;
    if (!fstatSync(fd).isFile()) throw new CliFailure("export_io_failed");
    fchmodSync(fd, 0o600);
    const bytes = new TextEncoder().encode(contents);
    let offset = 0;
    while (offset < bytes.length) offset += writeSync(fd, bytes.subarray(offset));
    closeSync(fd);
    fd = undefined;
  } catch (error) {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* static I/O error below */ }
    }
    if (created) {
      try { unlinkSync(filename); } catch { /* static I/O error below */ }
    }
    if (error instanceof CliFailure) throw error;
    throw new CliFailure("export_io_failed");
  }
}
