import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@raycast/api", () => ({
  environment: { supportPath: "", appearance: "dark" },
  getPreferenceValues: () => ({}),
}));

import { loadShortcutMapState } from "../src/lib/use-shortcut-map";
import type { Preferences } from "../src/types";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const preferences: Preferences = {
  readRaycastSnapshots: false,
  readCanvas: false,
  showUnassignedKeys: false,
};

describe("loadShortcutMapState", () => {
  it("does not touch preview generation when previews are not requested", async () => {
    const supportPath = await makeTempDir("hyper-support-");

    const result = await loadShortcutMapState(preferences, { previews: false, supportPath });

    expect(result.previews).toBeUndefined();
    expect(result.data.keys.size).toBe(0);
    expect(existsSync(path.join(supportPath, "preview"))).toBe(false);
  });

  it("generates preview files forwarding appearance and showUnassignedKeys", async () => {
    const supportPath = await makeTempDir("hyper-support-");

    const result = await loadShortcutMapState(preferences, {
      previews: true,
      supportPath,
      appearance: "light",
    });

    expect(result.previews).toBeDefined();
    if (!result.previews) return;
    expect(existsSync(result.previews.overviewPath)).toBe(true);
    expect(result.previews.zoomedPaths.every((zoomedPath) => existsSync(zoomedPath))).toBe(true);
    expect(result.data.warnings).toEqual([]);

    const svg = await readFile(path.join(supportPath, "preview", "hyper-keyboard.svg"), "utf8");
    expect(svg).toContain('fill="#f5f2ea"');
    expect(svg).not.toContain('class="unassigned-key"');
  });

  it("preserves loaded shortcuts and prior warnings when preview generation fails", async () => {
    const root = await makeTempDir("hyper-support-");
    const customPath = path.join(root, "custom.json");
    const missingCanvas = path.join(root, "missing.canvas");
    const fileBlockingSupportPath = path.join(root, "not-a-directory");
    await writeFile(customPath, JSON.stringify({ version: 1, shortcuts: [{ key: "Q", title: "Cubox", icon: "📦" }] }));
    await writeFile(fileBlockingSupportPath, "occupied");

    const result = await loadShortcutMapState(
      {
        readRaycastSnapshots: false,
        readCanvas: true,
        canvasPath: missingCanvas,
        customConfigPath: customPath,
        showUnassignedKeys: true,
      },
      {
        previews: true,
        supportPath: fileBlockingSupportPath,
      },
    );

    expect(result.previews).toBeUndefined();
    expect(result.data.keys.get("Q")?.assignments[0]?.title).toBe("Cubox");
    expect(result.data.warnings).toHaveLength(2);
    expect(result.data.warnings[0]).toContain("Canvas file not found");
    expect(result.data.warnings[1]).toMatch(/^Keyboard preview could not be generated: /);
    expect(result.data.warnings[1]).toMatch(/Refresh Keymap/);
  });
});
