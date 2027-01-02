import { spawnSync } from "node:child_process";
import { chmodSync, readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("npm run preview next step", () => {
  it("points preview at the wrapper and keeps deps outside lint/test", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.scripts.preview).toBe("node scripts/preview.mjs");
    expect(pkg.scripts.deps).toMatch(/vite-node/);
    expect(pkg.scripts.preview).not.toMatch(/vite-node/);
    expect(JSON.stringify(pkg.devDependencies ?? {})).not.toMatch(/vite-node/);
  });

  it("exits 2 with try: npm run deps when the local vite-node bin is missing", async () => {
    // Isolate from the live workspace so installing vite-node via `npm run deps` never breaks tests.
    const isolatedRoot = await makeTempDir("hyper-preview-wrapper-");
    await mkdir(path.join(isolatedRoot, "scripts"), { recursive: true });
    await copyFile(path.join(root, "scripts", "preview.mjs"), path.join(isolatedRoot, "scripts", "preview.mjs"));

    const result = spawnSync(process.execPath, [path.join(isolatedRoot, "scripts", "preview.mjs")], {
      cwd: isolatedRoot,
      encoding: "utf8",
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/error: vite-node is not installed/);
    expect(result.stderr).toMatch(/try: npm run deps/);
    expect(result.stderr).not.toMatch(/vite-node: not found/);
  });

  it("preserves caller cwd and forwards arguments when vite-node is present", async () => {
    const isolatedRoot = await makeTempDir("hyper-preview-runner-");
    const callerCwd = await makeTempDir("hyper-preview-cwd-");
    await mkdir(path.join(isolatedRoot, "scripts"), { recursive: true });
    await mkdir(path.join(isolatedRoot, "node_modules", ".bin"), { recursive: true });
    await copyFile(path.join(root, "scripts", "preview.mjs"), path.join(isolatedRoot, "scripts", "preview.mjs"));

    const fakeViteNode = path.join(isolatedRoot, "node_modules", ".bin", "vite-node");
    await writeFile(
      fakeViteNode,
      `#!${process.execPath}\nconsole.log(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));\n`,
    );
    chmodSync(fakeViteNode, 0o755);

    const result = spawnSync(process.execPath, [path.join(isolatedRoot, "scripts", "preview.mjs"), "./out", "--help"], {
      cwd: callerCwd,
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    const parsed = JSON.parse(result.stdout) as { cwd: string; args: string[] };
    expect(path.basename(parsed.cwd)).toBe(path.basename(callerCwd));
    expect(parsed.args.slice(1)).toEqual(["./out", "--help"]);
  });
});
