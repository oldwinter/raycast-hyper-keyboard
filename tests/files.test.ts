import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  expandHomePath,
  isAbsoluteAppBundle,
  jsonFilesByRecency,
  pathExists,
  readJsonFile,
  resolveRelativeToAncestor,
} from "../src/lib/files";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("JSON and path utilities", () => {
  it("sorts JSON files by recency with deterministic filename tie-breaking and symlink resilience", async () => {
    const directory = await makeTempDir("hyper-files-");
    const olderName = path.join(directory, "a.json");
    const newerName = path.join(directory, "z.json");
    const targetOutside = path.join(directory, "sub", "linked-target.json");
    const symlinkName = path.join(directory, "m.json");
    const brokenSymlink = path.join(directory, "broken.json");
    const jsonDir = path.join(directory, "dir.json");

    await mkdir(path.dirname(targetOutside), { recursive: true });
    await mkdir(jsonDir);
    await writeFile(olderName, "{}");
    await writeFile(newerName, "{}");
    await writeFile(path.join(directory, "notes.txt"), "ignored");
    await writeFile(targetOutside, "{}");
    await symlink(targetOutside, symlinkName);
    await symlink(path.join(directory, "does-not-exist.json"), brokenSymlink);

    const tied = new Date("2026-09-29T00:00:00Z");
    await utimes(olderName, tied, tied);
    await utimes(newerName, tied, tied);
    await utimes(targetOutside, tied, tied);

    expect(await jsonFilesByRecency(directory)).toEqual([newerName, symlinkName, olderName]);

    const later = new Date("2026-09-30T00:00:00Z");
    await utimes(olderName, later, later);
    expect(await jsonFilesByRecency(directory)).toEqual([olderName, newerName, symlinkName]);
  });

  it("enforces exact byte limits and rejects invalid limits or non-regular files", async () => {
    const directory = await makeTempDir("hyper-files-limit-");
    const filePath = path.join(directory, "exact.json");
    const payload = JSON.stringify({ ok: true });
    await writeFile(filePath, payload);

    await expect(readJsonFile(filePath, { maxBytes: Buffer.byteLength(payload) })).resolves.toEqual({ ok: true });
    await expect(readJsonFile(filePath, { maxBytes: Buffer.byteLength(payload) - 1 })).rejects.toThrow(
      new RegExp(`${Buffer.byteLength(payload) - 1}-byte limit`),
    );

    await expect(readJsonFile(filePath, { maxBytes: 0 })).rejects.toThrow(/positive integer/);
    await expect(readJsonFile(filePath, { maxBytes: -5 })).rejects.toThrow(/positive integer/);
    await expect(readJsonFile(filePath, { maxBytes: 1.5 })).rejects.toThrow(/positive integer/);
    await expect(readJsonFile(directory)).rejects.toThrow(/regular file/);

    if (await pathExists("/dev/zero")) {
      await expect(readJsonFile("/dev/zero", { maxBytes: 64 })).rejects.toThrow(/regular file/);
    }
  });

  it("resolves relative paths across ancestors for relative source paths and ignores directories", async () => {
    const root = await makeTempDir("hyper-ancestor-");
    const canvasDir = path.join(root, "Atlas", "Canvas");
    const collisionDir = path.join(canvasDir, "Extras", "arc.png");
    const realFile = path.join(root, "Extras", "arc.png");
    await mkdir(collisionDir, { recursive: true });
    await mkdir(path.dirname(realFile), { recursive: true });
    await writeFile(realFile, "png-bytes");

    const canvasPath = path.join(canvasDir, "hyper.canvas");
    await writeFile(canvasPath, "{}");

    expect(resolveRelativeToAncestor(canvasPath, "Extras/arc.png")).toBe(realFile);

    const relativeCanvasPath = path.relative(process.cwd(), canvasPath);
    expect(resolveRelativeToAncestor(relativeCanvasPath, "Extras/arc.png")).toBe(realFile);
    expect(resolveRelativeToAncestor(canvasPath, "Extras/missing.png")).toBeUndefined();
  });

  it("expands home paths and validates absolute macOS .app bundle paths", () => {
    expect(expandHomePath(" ~ ")).toBe(os.homedir());
    expect(expandHomePath(" ~/Notes/map.canvas ")).toBe(path.join(os.homedir(), "Notes", "map.canvas"));
    expect(expandHomePath("/Applications/Arc.app")).toBe("/Applications/Arc.app");

    expect(isAbsoluteAppBundle("/Applications/Arc.app")).toBe(true);
    expect(isAbsoluteAppBundle("/Applications/Valid.APP")).toBe(true);
    expect(isAbsoluteAppBundle("Arc.app")).toBe(false);
    expect(isAbsoluteAppBundle("/Applications/.app")).toBe(false);
    expect(isAbsoluteAppBundle("/bin/sh")).toBe(false);
  });
});
