import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { parseCustomShortcuts } from "../src/data/custom";

const rootDirectory = fileURLToPath(new URL("..", import.meta.url));
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("custom JSON parser", () => {
  it("parses the shipped example config", async () => {
    const examplePath = path.join(rootDirectory, "examples", "hyper-shortcuts.example.json");
    const assignments = await parseCustomShortcuts(examplePath);
    expect(assignments).toEqual([
      expect.objectContaining({
        key: "Q",
        title: "Open Cubox",
        replace: true,
        icon: { kind: "app", value: "/Applications/Cubox.app" },
      }),
      expect.objectContaining({
        key: "Space",
        title: "Raycast Notes",
        replace: false,
        icon: { kind: "emoji", value: "📝" },
      }),
    ]);
  });

  it("normalizes keys, trims whitespace, resolves icons, and gives appPath precedence", async () => {
    const directory = await makeTempDir("hyper-custom-");
    const configPath = path.join(directory, "shortcuts.json");
    await writeFile(
      configPath,
      JSON.stringify({
        version: 1,
        shortcuts: [
          { key: "space", title: "  Notes  ", description: "   ", icon: " 📝 ", replace: false },
          { key: "q", title: "Queue", icon: "icons/q.png" },
          { key: "w", title: "Web", icon: " https://cdn.example.com/w.png " },
          { key: "e", title: "Editor", appPath: " /Applications/Zed.app ", icon: "📝" },
          { key: "r", title: "Blank App Fallback", appPath: "   ", icon: "✨" },
          { key: "t", title: "No Icon", icon: "   " },
        ],
      }),
    );

    const assignments = await parseCustomShortcuts(configPath);
    expect(assignments[0]).toMatchObject({
      key: "Space",
      title: "Notes",
      description: undefined,
      replace: false,
      icon: { kind: "emoji", value: "📝" },
    });
    expect(assignments[1]).toMatchObject({
      key: "Q",
      replace: true,
      icon: { kind: "file", value: path.join(directory, "icons/q.png") },
    });
    expect(assignments[2]?.icon).toEqual({ kind: "url", value: "https://cdn.example.com/w.png" });
    expect(assignments[3]?.icon).toEqual({ kind: "app", value: "/Applications/Zed.app" });
    expect(assignments[4]?.icon).toEqual({ kind: "emoji", value: "✨" });
    expect(assignments[5]?.icon).toBeUndefined();
  });

  it.each([
    "👨‍💻",
    "🏳️‍🌈",
    "👨‍👩‍👧",
    "👩🏽‍💻",
    "🇺🇸",
    "🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}",
    "1️⃣",
    "#️⃣",
    "*️⃣",
    "👍🏽",
    "❤️",
    "✨",
  ])("recognizes emoji icon %s", async (icon) => {
    const directory = await makeTempDir("hyper-custom-emoji-");
    const configPath = path.join(directory, "shortcuts.json");
    await writeFile(configPath, JSON.stringify({ version: 1, shortcuts: [{ key: "q", title: "Queue", icon }] }));

    const [assignment] = await parseCustomShortcuts(configPath);
    expect(assignment?.icon).toEqual({ kind: "emoji", value: icon });
  });

  it.each(["./x.png", "icons/q.png", "/tmp/q.png", "👨‍💻.png", "👨‍💻-icon", "icon", "123", "\u200d", "\ufe0f", "🇺"])(
    "does not misclassify %s as an emoji icon",
    async (icon) => {
      const directory = await makeTempDir("hyper-custom-file-");
      const configPath = path.join(directory, "shortcuts.json");
      await writeFile(configPath, JSON.stringify({ version: 1, shortcuts: [{ key: "q", title: "Queue", icon }] }));

      const [assignment] = await parseCustomShortcuts(configPath);
      expect(assignment?.icon).toEqual({ kind: "file", value: path.resolve(directory, icon) });
    },
  );

  it("rejects invalid appPath, non-HTTPS URLs, malformed HTTPS URLs, and unsupported keys", async () => {
    const directory = await makeTempDir("hyper-custom-invalid-");
    const configPath = path.join(directory, "shortcuts.json");

    await writeFile(configPath, JSON.stringify({ version: 1, shortcuts: [{ key: "Escape", title: "Nope" }] }));
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("Unsupported key");

    await writeFile(configPath, JSON.stringify({ version: 1, shortcuts: [{ key: "Q", title: "   " }] }));
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("Missing title at shortcuts[0]");

    await writeFile(configPath, JSON.stringify({ version: 1, shortcuts: [{ key: "Q", title: "App", appPath: "Cubox.app" }] }));
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("shortcuts[0].appPath must be an absolute path");

    await writeFile(configPath, JSON.stringify({ version: 1, shortcuts: [{ key: "Q", title: "App", appPath: "/bin/sh" }] }));
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("shortcuts[0].appPath must be an absolute path");

    await writeFile(configPath, JSON.stringify({ version: 1, shortcuts: [{ key: "Q", title: "Http", icon: "http://example.com/a.png" }] }));
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("shortcuts[0].icon must use an https:// URL");

    await writeFile(configPath, JSON.stringify({ version: 1, shortcuts: [{ key: "Q", title: "File", icon: "file:///tmp/a.png" }] }));
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("shortcuts[0].icon must use an https:// URL");

    await writeFile(configPath, JSON.stringify({ version: 1, shortcuts: [{ key: "Q", title: "Bad", icon: "https://" }] }));
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("shortcuts[0].icon must be a valid https:// URL");
  });

  it("reports root and indexed schema errors for malformed entries", async () => {
    const directory = await makeTempDir("hyper-custom-schema-");
    const configPath = path.join(directory, "shortcuts.json");

    await writeFile(configPath, JSON.stringify({ version: 2, shortcuts: [] }));
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("version 1");

    await writeFile(configPath, JSON.stringify({ version: 1, shortcuts: [{ key: "A", title: "Valid" }, null] }));
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("shortcuts[1] must be an object");

    await writeFile(
      configPath,
      JSON.stringify({ version: 1, shortcuts: [{ key: "A", title: "Invalid", description: 7 }] }),
    );
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("shortcuts[0].description must be a string");

    await writeFile(
      configPath,
      JSON.stringify({ version: 1, shortcuts: [{ key: "A", title: "Invalid", replace: "false" }] }),
    );
    await expect(parseCustomShortcuts(configPath)).rejects.toThrow("shortcuts[0].replace must be a boolean");
  });
});
