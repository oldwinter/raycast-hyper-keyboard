import { statSync } from "node:fs";
import { access, open, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DEFAULT_MAX_JSON_BYTES = 16 * 1024 * 1024;
const READ_CHUNK_BYTES = 64 * 1024;

export interface ReadJsonOptions {
  maxBytes?: number;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function expandHomePath(input: string): string {
  const trimmed = input.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith(`~${path.sep}`)) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export function isAbsoluteAppBundle(filePath: string): boolean {
  if (!path.isAbsolute(filePath)) return false;
  const normalized = path.normalize(filePath);
  const extension = path.extname(normalized);
  const name = path.basename(normalized, extension).trim();
  return extension.toLowerCase() === ".app" && name.length > 0;
}

export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function readBoundedFile(
  filePath: string,
  maxBytes: number,
  label = "File",
): Promise<{ buffer: Buffer; modifiedAtMs: number }> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error(`${label} byte limit must be a positive integer`);
  }

  const handle = await open(filePath, "r");
  try {
    const fileStats = await handle.stat();
    if (!fileStats.isFile()) {
      throw new Error(`${label} must be a regular file: ${filePath}`);
    }
    if (fileStats.size > maxBytes) {
      throw new Error(`${label} exceeds the ${maxBytes}-byte limit: ${filePath} (${fileStats.size} bytes)`);
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const chunkSize = Math.min(READ_CHUNK_BYTES, maxBytes + 1);
    const scratch = Buffer.allocUnsafe(chunkSize);

    while (true) {
      const remainingBudget = maxBytes + 1 - totalBytes;
      const toRead = Math.min(chunkSize, remainingBudget);
      const { bytesRead } = await handle.read(scratch, 0, toRead, null);
      if (bytesRead === 0) break;
      totalBytes += bytesRead;
      if (totalBytes > maxBytes) {
        throw new Error(`${label} exceeds the ${maxBytes}-byte limit: ${filePath} (>${maxBytes} bytes)`);
      }
      chunks.push(Buffer.from(scratch.subarray(0, bytesRead)));
    }

    return { buffer: Buffer.concat(chunks, totalBytes), modifiedAtMs: fileStats.mtimeMs };
  } finally {
    await handle.close();
  }
}

export async function readJsonFileWithMeta(
  filePath: string,
  options: ReadJsonOptions = {},
): Promise<{ data: unknown; modifiedAtMs: number }> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_JSON_BYTES;
  const { buffer, modifiedAtMs } = await readBoundedFile(filePath, maxBytes, "JSON file");
  return { data: JSON.parse(buffer.toString("utf8")) as unknown, modifiedAtMs };
}

export async function readJsonFile(filePath: string, options: ReadJsonOptions = {}): Promise<unknown> {
  return (await readJsonFileWithMeta(filePath, options)).data;
}

export async function jsonFilesByRecency(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const candidates = await Promise.all(
    entries
      .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && entry.name.endsWith(".json"))
      .map(async (entry) => {
        const filePath = path.join(directory, entry.name);
        try {
          const fileStats = await stat(filePath);
          if (!fileStats.isFile()) return undefined;
          return { filePath, fileName: entry.name, modifiedAt: fileStats.mtimeMs };
        } catch {
          return undefined;
        }
      }),
  );
  return candidates
    .filter((entry): entry is { filePath: string; fileName: string; modifiedAt: number } => Boolean(entry))
    .sort(
      (left, right) =>
        right.modifiedAt - left.modifiedAt ||
        (left.fileName < right.fileName ? 1 : left.fileName > right.fileName ? -1 : 0),
    )
    .map(({ filePath }) => filePath);
}

function isRegularFileSync(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function resolveRelativeToAncestor(sourcePath: string, relativePath: string): string | undefined {
  let directory = path.dirname(path.resolve(sourcePath));
  while (true) {
    const candidate = path.join(directory, relativePath);
    if (isRegularFileSync(candidate)) return candidate;
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
}
