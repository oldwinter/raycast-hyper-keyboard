import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findUsableRaycastSnapshot, parseRaycastSnapshot } from "../src/data/raycast";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function hotkey(code: number, modifiers = ["Shift", "Ctrl", "Alt", "Meta"], locality = "Global") {
  return {
    locality,
    kind: { shortcut: { modifiers: modifiers.map((modifier) => ({ modifier })), key: { code } } },
  };
}

async function writeSnapshot(root: string, commands: unknown[], name = "snapshot.json"): Promise<string> {
  const snapshotPath = path.join(root, name);
  await writeFile(snapshotPath, JSON.stringify({ tables: { commands } }));
  return snapshotPath;
}

describe("Raycast settings snapshot parser", () => {
  it("keeps enabled global Hyper commands and resolves app and extension icons", async () => {
    const root = await makeTempDir("hyper-raycast-");
    const extensionsDirectory = path.join(root, "extensions");
    const uuid = "606e26d8-b3c5-4760-8001-dccce1b872c4";
    await mkdir(path.join(extensionsDirectory, uuid, "assets"), { recursive: true });
    await writeFile(
      path.join(extensionsDirectory, uuid, "package.json"),
      JSON.stringify({
        title: "Arc",
        icon: "icon.png",
        commands: [{ name: "search", title: "Search Arc" }],
      }),
    );
    await writeFile(path.join(extensionsDirectory, uuid, "assets", "icon.png"), "icon");
    const snapshotPath = await writeSnapshot(root, [
      {
        id: "c:r:applications::*::application::=::/Applications/Arc.app",
        extensionId: "e:r:applications",
        enabled: true,
        macosHotkey: hotkey(0),
      },
      {
        id: `c:n:${uuid}::-::search`,
        extensionId: `e:n:${uuid}`,
        macosHotkey: hotkey(19), // omitted enabled defaults to active
      },
      {
        id: "c:r:emoji-picker::-::searchEmoji",
        extensionId: "e:r:emoji-picker",
        enabled: true,
        macosHotkey: hotkey(22),
      },
      {
        id: "not-hyper",
        extensionId: "e:r:ignored",
        enabled: true,
        macosHotkey: hotkey(1, ["Meta"]),
      },
      {
        id: "not-global",
        extensionId: "e:r:ignored",
        enabled: true,
        macosHotkey: hotkey(3, ["Shift", "Ctrl", "Alt", "Meta"], "Local"),
      },
      {
        id: "disabled",
        extensionId: "e:r:ignored",
        enabled: false,
        macosHotkey: hotkey(2),
      },
      {
        id: "keypad-enter",
        extensionId: "e:r:notes",
        enabled: true,
        macosHotkey: hotkey(76),
      },
    ]);

    const assignments = await parseRaycastSnapshot(snapshotPath, extensionsDirectory);
    expect(assignments).toHaveLength(4);
    expect(assignments[0]).toMatchObject({
      key: "A",
      title: "Arc",
      icon: { kind: "app", value: "/Applications/Arc.app" },
    });
    expect(assignments[1]).toMatchObject({
      key: "2",
      title: "Search Arc",
      icon: { kind: "file", value: await realpath(path.join(extensionsDirectory, uuid, "assets", "icon.png")) },
    });
    expect(assignments[2]).toMatchObject({ key: "6", title: "Emoji Search", icon: { kind: "emoji", value: "😀" } });
    expect(assignments[3]).toMatchObject({ key: "Enter", title: "Raycast Command" });
  });

  it("skips malformed command records, bad modifiers, empty ids, and unknown key codes", async () => {
    const root = await makeTempDir("hyper-raycast-schema-");
    const snapshotPath = await writeSnapshot(root, [
      null,
      7,
      { id: "", extensionId: "e:r:emoji-picker", enabled: true, macosHotkey: hotkey(1) },
      { id: "missing-extension", macosHotkey: hotkey(1) },
      {
        id: "bad-modifiers",
        extensionId: "e:r:emoji-picker",
        enabled: true,
        macosHotkey: { locality: "Global", kind: { shortcut: { modifiers: [null, "Alt", "Ctrl", "Meta"], key: { code: 1 } } } },
      },
      {
        id: "duplicate-modifiers",
        extensionId: "e:r:emoji-picker",
        enabled: true,
        macosHotkey: hotkey(1, ["Alt", "Alt", "Ctrl", "Meta"]),
      },
      {
        id: "unknown-key-code",
        extensionId: "e:r:emoji-picker",
        enabled: true,
        macosHotkey: hotkey(999),
      },
      {
        id: "c:r:emoji-picker::-::searchEmoji",
        extensionId: "e:r:emoji-picker",
        enabled: true,
        macosHotkey: hotkey(0),
      },
    ]);

    await expect(parseRaycastSnapshot(snapshotPath, path.join(root, "extensions"))).resolves.toEqual([
      expect.objectContaining({ key: "A", title: "Emoji Search" }),
    ]);
  });

  it("respects delimiter boundaries for built-in command prefixes", async () => {
    const root = await makeTempDir("hyper-raycast-builtins-");
    const snapshotPath = await writeSnapshot(root, [
      { id: "c:r:clipboard-history::-::search", extensionId: "e:r:clipboard-history", macosHotkey: hotkey(0) },
      { id: "c:r:file-search::-::search", extensionId: "e:r:file-search", macosHotkey: hotkey(1) },
      { id: "c:r:notes::-::open", extensionId: "e:r:notes", macosHotkey: hotkey(2) },
      { id: "c:r:snippets::-::search", extensionId: "e:r:snippets", macosHotkey: hotkey(3) },
      { id: "c:r:browser::-::ask", extensionId: "e:r:browser", macosHotkey: hotkey(4) },
      { id: "c:r:quicklinks::-::q1", extensionId: "e:r:quicklinks", macosHotkey: hotkey(5) },
      { id: "c:r:ai::-::chat", extensionId: "e:r:ai", macosHotkey: hotkey(6) },
      { id: "c:r:airdrop::-::send", extensionId: "e:r:airdrop", macosHotkey: hotkey(7) },
    ]);

    const assignments = await parseRaycastSnapshot(snapshotPath, path.join(root, "extensions"));
    expect(assignments.map((item) => item.title)).toEqual([
      "Clipboard History",
      "File Search",
      "Raycast Notes",
      "Raycast Snippets",
      "Ask Browser",
      "Quicklink",
      "AI Command",
      "Raycast Command",
    ]);
  });

  it("creates app icon references only for absolute application bundles", async () => {
    const root = await makeTempDir("hyper-raycast-app-path-");
    const paths = ["", "relative/Foo.app", "/tmp/not-an-app.txt", "/Applications/.app", "/Applications/Valid.APP"];
    const snapshotPath = await writeSnapshot(
      root,
      paths.map((appPath, index) => ({
        id: `c:r:applications::*::application::=::${appPath}`,
        extensionId: "e:r:applications",
        enabled: true,
        macosHotkey: hotkey(index),
      })),
    );

    const assignments = await parseRaycastSnapshot(snapshotPath, path.join(root, "extensions"));
    expect(assignments).toHaveLength(5);
    expect(assignments.slice(0, 4).map((assignment) => assignment.icon)).toEqual([
      { kind: "emoji", value: "🚀" },
      { kind: "emoji", value: "🚀" },
      { kind: "emoji", value: "🚀" },
      { kind: "emoji", value: "🚀" },
    ]);
    expect(assignments[4]).toMatchObject({
      title: "Valid",
      icon: { kind: "app", value: "/Applications/Valid.APP" },
    });
  });

  it("confines extension icons to assets (blocking traversal, symlinks, symlinked assets, and directories)", async () => {
    const root = await makeTempDir("hyper-raycast-assets-");
    const extensionsDirectory = path.join(root, "extensions");
    const uuid = "606e26d8-b3c5-4760-8001-dccce1b872c4";
    const escapedUuid = "706e26d8-b3c5-4760-8001-dccce1b872c4";
    const assetsDirectory = path.join(extensionsDirectory, uuid, "assets");
    const outsideFile = path.join(root, "outside.png");
    const outsideDir = path.join(root, "outside-assets");

    await mkdir(path.join(assetsDirectory, "nested"), { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    await mkdir(path.join(extensionsDirectory, escapedUuid), { recursive: true });
    await writeFile(outsideFile, "secret");
    await writeFile(path.join(outsideDir, "icon.png"), "secret-dir");
    await writeFile(path.join(assetsDirectory, "nested", "icon.png"), "icon");
    await symlink(outsideFile, path.join(assetsDirectory, "symlink-escape.png"));
    await symlink(outsideDir, path.join(extensionsDirectory, escapedUuid, "assets"));

    await writeFile(
      path.join(extensionsDirectory, uuid, "package.json"),
      JSON.stringify({
        title: "Example",
        commands: [
          { name: "escape", title: "Escape", icon: "../../outside.png" },
          { name: "absolute", title: "Absolute", icon: outsideFile },
          { name: "symlink", title: "Symlink", icon: "symlink-escape.png" },
          { name: "directory", title: "Directory", icon: "nested" },
          { name: "nested", title: "Nested", icon: "nested/icon.png" },
        ],
      }),
    );
    await writeFile(
      path.join(extensionsDirectory, escapedUuid, "package.json"),
      JSON.stringify({
        title: "Escaped Assets",
        icon: "icon.png",
        commands: [{ name: "run", title: "Run" }],
      }),
    );

    const snapshotPath = await writeSnapshot(root, [
      { id: `c:n:${uuid}::-::escape`, extensionId: `e:n:${uuid}`, enabled: true, macosHotkey: hotkey(0) },
      { id: `c:n:${uuid}::-::absolute`, extensionId: `e:n:${uuid}`, enabled: true, macosHotkey: hotkey(1) },
      { id: `c:n:${uuid}::-::symlink`, extensionId: `e:n:${uuid}`, enabled: true, macosHotkey: hotkey(2) },
      { id: `c:n:${uuid}::-::directory`, extensionId: `e:n:${uuid}`, enabled: true, macosHotkey: hotkey(3) },
      { id: `c:n:${uuid}::-::nested`, extensionId: `e:n:${uuid}`, enabled: true, macosHotkey: hotkey(4) },
      { id: `c:n:${escapedUuid}::-::run`, extensionId: `e:n:${escapedUuid}`, enabled: true, macosHotkey: hotkey(5) },
    ]);

    const assignments = await parseRaycastSnapshot(snapshotPath, extensionsDirectory);
    expect(assignments[0]?.icon).toEqual({ kind: "emoji", value: "🧩" });
    expect(assignments[1]?.icon).toEqual({ kind: "emoji", value: "🧩" });
    expect(assignments[2]?.icon).toEqual({ kind: "emoji", value: "🧩" });
    expect(assignments[3]?.icon).toEqual({ kind: "emoji", value: "🧩" });
    expect(assignments[4]?.icon).toEqual({
      kind: "file",
      value: await realpath(path.join(assetsDirectory, "nested", "icon.png")),
    });
    expect(assignments[5]?.icon).toEqual({ kind: "emoji", value: "🧩" });
  });

  it("falls back from invalid command icon/title to manifest icon/title", async () => {
    const root = await makeTempDir("hyper-raycast-fallback-");
    const extensionsDirectory = path.join(root, "extensions");
    const uuid = "606e26d8-b3c5-4760-8001-dccce1b872c4";
    const assetsDirectory = path.join(extensionsDirectory, uuid, "assets");
    await mkdir(assetsDirectory, { recursive: true });
    await writeFile(path.join(assetsDirectory, "manifest.png"), "icon");
    await writeFile(
      path.join(extensionsDirectory, uuid, "package.json"),
      JSON.stringify({
        title: "Manifest Title",
        icon: "manifest.png",
        commands: [{ name: "search", title: "   ", icon: "missing-command-icon.png" }],
      }),
    );

    const snapshotPath = await writeSnapshot(root, [
      { id: `c:n:${uuid}::-::search`, extensionId: `e:n:${uuid}`, enabled: true, macosHotkey: hotkey(0) },
    ]);

    const assignments = await parseRaycastSnapshot(snapshotPath, extensionsDirectory);
    expect(assignments[0]).toMatchObject({
      title: "Manifest Title",
      icon: { kind: "file", value: await realpath(path.join(assetsDirectory, "manifest.png")) },
    });
  });

  it("falls back per command when an extension manifest is malformed", async () => {
    const root = await makeTempDir("hyper-raycast-manifest-");
    const extensionsDirectory = path.join(root, "extensions");
    const uuid = "606e26d8-b3c5-4760-8001-dccce1b872c4";
    await mkdir(path.join(extensionsDirectory, uuid), { recursive: true });
    await writeFile(path.join(extensionsDirectory, uuid, "package.json"), "{truncated");
    const snapshotPath = await writeSnapshot(root, [
      { id: `c:n:${uuid}::-::broken`, extensionId: `e:n:${uuid}`, enabled: true, macosHotkey: hotkey(0) },
      { id: "c:r:emoji-picker::-::searchEmoji", extensionId: "e:r:emoji-picker", enabled: true, macosHotkey: hotkey(1) },
    ]);

    const assignments = await parseRaycastSnapshot(snapshotPath, extensionsDirectory);
    expect(assignments).toHaveLength(2);
    expect(assignments[0]).toMatchObject({ title: "Raycast Command", icon: { kind: "emoji", value: "🚀" } });
    expect(assignments[1]).toMatchObject({ title: "Emoji Search", icon: { kind: "emoji", value: "😀" } });
  });

  it("skips snapshots missing tables.commands and returns commands plus mtime from the winning snapshot", async () => {
    const root = await makeTempDir("hyper-raycast-selection-");
    const validPath = await writeSnapshot(root, [{ id: "c:r:notes::-::open", extensionId: "e:r:notes", macosHotkey: hotkey(0) }], "a.json");
    const noCommandsPath = path.join(root, "b.json");
    await writeFile(noCommandsPath, JSON.stringify({ tables: {} }));
    const older = new Date("2026-09-28T00:00:00Z");
    const newer = new Date("2026-09-29T00:00:00Z");
    await utimes(validPath, older, older);
    await utimes(noCommandsPath, newer, newer);

    const selection = await findUsableRaycastSnapshot(root);
    expect(selection.snapshotPath).toBe(validPath);
    expect(selection.commands).toHaveLength(1);
    expect(selection.modifiedAtMs).toBeGreaterThan(0);
    expect(selection.skipped).toEqual([expect.stringContaining("b.json: missing tables.commands")]);
  });
});
