import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadShortcutMap } from "../src/data/load";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function hyperHotkey(code: number) {
  return {
    locality: "Global",
    kind: {
      shortcut: {
        modifiers: ["Shift", "Ctrl", "Alt", "Meta"].map((modifier) => ({ modifier })),
        key: { code },
      },
    },
  };
}

describe("shortcut source merger and conflict detector", () => {
  it("merges semantic duplicates, applies custom overrides, sorts by keyOrder, and reports stale snapshots", async () => {
    const root = await makeTempDir("hyper-loader-");
    const snapshotsDirectory = path.join(root, "snapshots");
    await mkdir(snapshotsDirectory);
    const canvasPath = path.join(root, "hyper.canvas");
    await writeFile(
      canvasPath,
      JSON.stringify({
        nodes: [
          { id: "d", type: "text", text: "## D\n[[滴答清单]]\n任务管理", x: 0, y: 0, width: 160, height: 160 },
          { id: "six", type: "text", text: "## 6\nemoji 搜索", x: 200, y: 0, width: 160, height: 160 },
          { id: "c", type: "text", text: "## C\n剪贴板历史", x: 400, y: 0, width: 160, height: 160 },
          { id: "q", type: "text", text: "## Q\nOriginal Canvas", x: 600, y: 0, width: 160, height: 160 },
          { id: "f1", type: "text", text: "## F1\nHelp", x: 800, y: 0, width: 160, height: 160 },
        ],
      }),
    );
    const snapshotPath = path.join(snapshotsDirectory, "snapshot.json");
    await writeFile(
      snapshotPath,
      JSON.stringify({
        tables: {
          commands: [
            {
              id: "c:r:applications::*::application::=::/Applications/TickTick.app",
              extensionId: "e:r:applications",
              enabled: true,
              macosHotkey: hyperHotkey(2), // D
            },
            {
              id: "c:r:emoji-picker::-::searchEmoji",
              extensionId: "e:r:emoji-picker",
              enabled: true,
              macosHotkey: hyperHotkey(22), // 6
            },
            {
              id: "c:r:clipboard-history::-::search",
              extensionId: "e:r:clipboard-history",
              enabled: true,
              macosHotkey: hyperHotkey(8), // C
            },
          ],
        },
      }),
    );
    const staleDate = new Date(Date.now() - 20 * 86_400_000);
    await utimes(snapshotPath, staleDate, staleDate);
    const customPath = path.join(root, "custom.json");
    await writeFile(
      customPath,
      JSON.stringify({ version: 1, shortcuts: [{ key: "Q", title: "Do Something Else", icon: "✅" }] }),
    );

    const result = await loadShortcutMap({
      readCanvas: true,
      canvasPath,
      readRaycastSnapshots: true,
      raycastSnapshotsDirectory: snapshotsDirectory,
      customConfigPath: customPath,
      showUnassignedKeys: true,
    });

    expect(result.keys.get("D")?.assignments).toEqual([
      expect.objectContaining({
        title: "TickTick",
        description: "滴答清单\n任务管理",
        source: "raycast",
        icon: { kind: "app", value: "/Applications/TickTick.app" },
      }),
    ]);
    expect(result.keys.get("6")?.assignments).toHaveLength(1);
    expect(result.keys.get("6")?.assignments[0]).toMatchObject({ title: "Emoji Search", source: "raycast" });
    expect(result.keys.get("C")?.assignments).toHaveLength(1);
    expect(result.keys.get("C")?.assignments[0]).toMatchObject({ title: "Clipboard History", source: "raycast" });
    expect(result.keys.get("Q")?.assignments).toEqual([
      expect.objectContaining({ title: "Do Something Else", source: "custom" }),
    ]);
    expect([...result.keys.keys()]).toEqual(["F1", "6", "Q", "D", "C"]);
    expect(result.warnings).toContain(
      "The newest Raycast settings snapshot is 20 days old. Export fresh settings or check the snapshots directory in Extension Preferences.",
    );
  });

  it("preserves real conflicts when titles only share a raw substring or have emoji/Kana-only names", async () => {
    const root = await makeTempDir("hyper-loader-conflicts-");
    const snapshotsDirectory = path.join(root, "snapshots");
    await mkdir(snapshotsDirectory);
    const canvasPath = path.join(root, "hyper.canvas");
    await writeFile(
      canvasPath,
      JSON.stringify({
        nodes: [
          { id: "arc", type: "text", text: "## A\n[[Arc浏览器|Arc]]", x: 0, y: 0, width: 160, height: 160 },
          { id: "code", type: "text", text: "## X\nCode", x: 200, y: 0, width: 160, height: 160 },
          { id: "emoji1", type: "text", text: "## M\n🎯", x: 400, y: 0, width: 160, height: 160 },
          { id: "emoji2", type: "text", text: "## M\n📝", x: 600, y: 0, width: 160, height: 160 },
          { id: "kana1", type: "text", text: "## K\nメモ", x: 800, y: 0, width: 160, height: 160 },
          { id: "kana2", type: "text", text: "## K\nコピー", x: 1000, y: 0, width: 160, height: 160 },
        ],
      }),
    );
    await writeFile(
      path.join(snapshotsDirectory, "snapshot.json"),
      JSON.stringify({
        tables: {
          commands: [
            {
              id: "c:r:file-search::-::searchFiles",
              extensionId: "e:r:file-search",
              enabled: true,
              macosHotkey: hyperHotkey(0), // A ("File Search" contains "arc" as substring!)
            },
            {
              id: "c:r:applications::*::application::=::/Applications/Xcode.app",
              extensionId: "e:r:applications",
              enabled: true,
              macosHotkey: hyperHotkey(7), // X ("Xcode" contains "code" as substring!)
            },
          ],
        },
      }),
    );

    const result = await loadShortcutMap({
      readCanvas: true,
      canvasPath,
      readRaycastSnapshots: true,
      raycastSnapshotsDirectory: snapshotsDirectory,
      showUnassignedKeys: true,
    });

    expect(result.keys.get("A")?.assignments.map((item) => item.title)).toEqual(["Arc", "File Search"]);
    expect(result.keys.get("X")?.assignments.map((item) => item.title)).toEqual(["Code", "Xcode"]);
    expect(result.keys.get("M")?.assignments.map((item) => item.title)).toEqual(["🎯", "📝"]);
    expect(result.keys.get("K")?.assignments.map((item) => item.title)).toEqual(["メモ", "コピー"]);
  });

  it("keeps distinct same-extension generic Raycast commands as conflicts and preserves Canvas icons/labels", async () => {
    const root = await makeTempDir("hyper-loader-generic-");
    const snapshotsDirectory = path.join(root, "snapshots");
    await mkdir(snapshotsDirectory);
    const canvasPath = path.join(root, "hyper.canvas");
    await writeFile(
      canvasPath,
      JSON.stringify({
        nodes: [
          { id: "q1", type: "text", text: "## Q\nGitHub Quicklink\nOpen repo", x: 0, y: 0, width: 160, height: 160 },
          { id: "qicon", type: "link", url: "https://cdn.example.com/gh.png", x: 40, y: 40, width: 40, height: 40 },
          { id: "w1", type: "text", text: "## W\nFirst Note", x: 300, y: 0, width: 160, height: 160 },
          { id: "w2", type: "text", text: "## W\nSecond Note", x: 500, y: 0, width: 160, height: 160 },
        ],
      }),
    );
    await writeFile(
      path.join(snapshotsDirectory, "snapshot.json"),
      JSON.stringify({
        tables: {
          commands: [
            {
              id: "c:r:quicklinks::-::quicklink-one",
              extensionId: "e:r:quicklinks",
              enabled: true,
              macosHotkey: hyperHotkey(12), // Q
            },
            {
              id: "c:r:quicklinks::-::quicklink-two",
              extensionId: "e:r:quicklinks",
              enabled: true,
              macosHotkey: hyperHotkey(12), // Q
            },
            {
              id: "c:r:quicklinks::-::dup-id",
              extensionId: "e:r:quicklinks",
              enabled: true,
              macosHotkey: hyperHotkey(13), // W
            },
            {
              id: "c:r:quicklinks::-::dup-id",
              extensionId: "e:r:quicklinks",
              enabled: true,
              macosHotkey: hyperHotkey(13), // W duplicate commandId must NOT overwrite Second Note
            },
          ],
        },
      }),
    );

    const result = await loadShortcutMap({
      readCanvas: true,
      canvasPath,
      readRaycastSnapshots: true,
      raycastSnapshotsDirectory: snapshotsDirectory,
      showUnassignedKeys: true,
    });

    expect(result.keys.get("Q")?.assignments).toEqual([
      expect.objectContaining({
        title: "GitHub Quicklink",
        description: "GitHub Quicklink\nOpen repo",
        source: "raycast",
        commandId: "c:r:quicklinks::-::quicklink-one",
        icon: { kind: "url", value: "https://cdn.example.com/gh.png" },
      }),
      expect.objectContaining({
        title: "Quicklink",
        source: "raycast",
        commandId: "c:r:quicklinks::-::quicklink-two",
      }),
    ]);
    expect(result.keys.get("W")?.assignments.map((item) => ({ title: item.title, source: item.source }))).toEqual([
      { title: "First Note", source: "raycast" },
      { title: "Second Note", source: "canvas" },
    ]);
  });

  it("handles Custom JSON replace=false appends and intra-file duplicate keys without clobbering", async () => {
    const root = await makeTempDir("hyper-loader-custom-");
    const canvasPath = path.join(root, "hyper.canvas");
    await writeFile(
      canvasPath,
      JSON.stringify({
        nodes: [
          { id: "space", type: "text", text: "## Space\nRaycast Notes", x: 0, y: 0, width: 160, height: 160 },
          { id: "q", type: "text", text: "## Q\nCanvas Q", x: 300, y: 0, width: 160, height: 160 },
        ],
      }),
    );
    const customPath = path.join(root, "custom.json");
    await writeFile(
      customPath,
      JSON.stringify({
        version: 1,
        shortcuts: [
          { key: "Space", title: "Raycast Notes", description: "Extra custom note", replace: false },
          { key: "Q", title: "First Custom", replace: false },
          { key: "Q", title: "Second Custom", replace: true },
          { key: "A", title: "Work", appPath: "/Applications/Alpha.app", replace: false },
          { key: "A", title: "Work", appPath: "/Applications/Beta.app", replace: false },
        ],
      }),
    );

    const result = await loadShortcutMap({
      readCanvas: true,
      canvasPath,
      readRaycastSnapshots: false,
      customConfigPath: customPath,
      showUnassignedKeys: true,
    });

    expect(result.keys.get("Space")?.assignments.map((item) => item.source)).toEqual(["canvas", "custom"]);
    expect(result.keys.get("Q")?.assignments.map((item) => item.title)).toEqual(["First Custom", "Second Custom"]);
    expect(result.keys.get("A")?.assignments).toHaveLength(2);
  });

  it("skips Canvas when readCanvas is on but Canvas File is unset even if legacy personal vault exists", async () => {
    const fakeHome = await makeTempDir("hyper-fake-home-");
    const legacyCanvas = path.join(
      fakeHome,
      "oldwinter-notes",
      "Atlas",
      "Canvas",
      "快捷键键盘布局",
      "键盘快捷键映射图 - Hyper - macOS.canvas",
    );
    await mkdir(path.dirname(legacyCanvas), { recursive: true });
    await writeFile(
      legacyCanvas,
      JSON.stringify({
        nodes: [{ id: "a", type: "text", text: "## A\nPersonal Vault Secret", x: 0, y: 0, width: 160, height: 160 }],
      }),
    );
    vi.spyOn(os, "homedir").mockReturnValue(fakeHome);

    const result = await loadShortcutMap({
      readCanvas: true,
      readRaycastSnapshots: false,
      showUnassignedKeys: true,
    });

    expect(result.sourceFiles).toEqual([]);
    expect(result.keys.size).toBe(0);
    expect(result.warnings.join("\n")).not.toMatch(/oldwinter-notes/);
  });

  it("surfaces next-step warnings for missing/invalid sources and respects the 14-day staleness boundary", async () => {
    const root = await makeTempDir("hyper-loader-warnings-");
    const missingCanvas = path.join(root, "missing.canvas");
    const missingCustom = path.join(root, "missing-custom.json");
    const emptySnapshots = path.join(root, "empty-snapshots");
    await mkdir(emptySnapshots);

    const missingResult = await loadShortcutMap({
      readCanvas: true,
      canvasPath: missingCanvas,
      readRaycastSnapshots: true,
      raycastSnapshotsDirectory: emptySnapshots,
      customConfigPath: missingCustom,
      showUnassignedKeys: true,
    });

    expect(missingResult.sourceFiles).toEqual([]);
    expect(missingResult.warnings).toEqual([
      `Canvas file not found: ${missingCanvas}. Check the Canvas path in Extension Preferences.`,
      "No Raycast settings snapshot was found. Export Raycast settings or disable snapshot import in Extension Preferences.",
      `Custom JSON file not found: ${missingCustom}. Check Custom JSON in Extension Preferences.`,
    ]);
    for (const warning of missingResult.warnings) {
      expect(warning).toContain("Extension Preferences");
    }

    // Fresh boundary: 14 days old should NOT warn; 15 days old SHOULD warn.
    const freshSnapshot = path.join(emptySnapshots, "fresh.json");
    await writeFile(
      freshSnapshot,
      JSON.stringify({
        tables: {
          commands: [{ id: "c:r:notes::-::open", extensionId: "e:r:notes", enabled: true, macosHotkey: hyperHotkey(0) }],
        },
      }),
    );
    const fourteenDaysAgo = new Date(Date.now() - 14 * 86_400_000 + 60_000);
    await utimes(freshSnapshot, fourteenDaysAgo, fourteenDaysAgo);

    const freshResult = await loadShortcutMap({
      readCanvas: false,
      readRaycastSnapshots: true,
      raycastSnapshotsDirectory: emptySnapshots,
      showUnassignedKeys: true,
    });
    expect(freshResult.warnings).toEqual([]);

    const fifteenDaysAgo = new Date(Date.now() - 15 * 86_400_000 - 60_000);
    await utimes(freshSnapshot, fifteenDaysAgo, fifteenDaysAgo);
    const staleResult = await loadShortcutMap({
      readCanvas: false,
      readRaycastSnapshots: true,
      raycastSnapshotsDirectory: emptySnapshots,
      showUnassignedKeys: true,
    });
    expect(staleResult.warnings).toEqual([expect.stringContaining("15 days old")]);
  });

  it("falls back to an older valid snapshot when the newest export is malformed", async () => {
    const root = await makeTempDir("hyper-loader-fallback-");
    const snapshotsDirectory = path.join(root, "snapshots");
    await mkdir(snapshotsDirectory);
    const validPath = path.join(snapshotsDirectory, "2026-09-28.json");
    const invalidPath = path.join(snapshotsDirectory, "2026-09-29.json");
    await writeFile(
      validPath,
      JSON.stringify({
        tables: {
          commands: [
            {
              id: "c:r:emoji-picker::-::searchEmoji",
              extensionId: "e:r:emoji-picker",
              enabled: true,
              macosHotkey: hyperHotkey(0),
            },
          ],
        },
      }),
    );
    await writeFile(invalidPath, "{truncated");
    const older = new Date("2026-09-28T12:00:00Z");
    const newer = new Date("2026-09-29T12:00:00Z");
    await utimes(validPath, older, older);
    await utimes(invalidPath, newer, newer);

    const result = await loadShortcutMap({
      readCanvas: false,
      readRaycastSnapshots: true,
      raycastSnapshotsDirectory: snapshotsDirectory,
      showUnassignedKeys: true,
    });

    expect(result.keys.get("A")?.assignments[0]).toMatchObject({ title: "Emoji Search", source: "raycast" });
    expect(result.sourceFiles).toContain(validPath);
    expect(result.warnings.join("\n")).toContain("2026-09-29.json");
    expect(result.warnings.join("\n")).toContain("Skipped invalid Raycast snapshots");
    expect(result.warnings.join("\n")).toContain("Extension Preferences");
  });

  it("keeps loading remaining sources when Canvas or Custom JSON fails to parse", async () => {
    const root = await makeTempDir("hyper-loader-partial-");
    const badCanvas = path.join(root, "bad.canvas");
    const badCustom = path.join(root, "bad-custom.json");
    await writeFile(badCanvas, "{not-json");
    await writeFile(badCustom, JSON.stringify({ version: 99, shortcuts: [] }));

    const result = await loadShortcutMap({
      readCanvas: true,
      canvasPath: badCanvas,
      readRaycastSnapshots: false,
      customConfigPath: badCustom,
      showUnassignedKeys: true,
    });

    expect(result.warnings).toHaveLength(2);
    expect(result.warnings[0]).toMatch(/^Canvas: .*Extension Preferences\.$/);
    expect(result.warnings[1]).toMatch(/^Custom JSON: .*Extension Preferences\.$/);
  });
});
