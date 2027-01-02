import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCanvasShortcuts } from "../src/data/canvas";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("Canvas shortcut parser", () => {
  it("extracts keys, wiki labels, notes, and the nearest image", async () => {
    const root = await makeTempDir("hyper-canvas-");
    const canvasDirectory = path.join(root, "Atlas", "Canvas");
    const imageDirectory = path.join(root, "Extras", "Images");
    await mkdir(canvasDirectory, { recursive: true });
    await mkdir(imageDirectory, { recursive: true });
    await writeFile(path.join(imageDirectory, "arc.png"), "not-a-real-image");
    const canvasPath = path.join(canvasDirectory, "hyper.canvas");
    await writeFile(
      canvasPath,
      JSON.stringify({
        nodes: [
          { id: "a", type: "text", text: "## A\n[[Arc浏览器|Arc]]\n浏览器", x: 0, y: 0, width: 160, height: 160 },
          { id: "icon", type: "file", file: "Extras/Images/arc.png", x: 85, y: 12, width: 60, height: 60 },
          { id: "period", type: "text", text: "## 。\nai command：语法检查", x: 400, y: 0, width: 160, height: 160 },
          { id: "empty", type: "text", text: "## L\n", x: 800, y: 0, width: 160, height: 160 },
        ],
      }),
    );

    const assignments = await parseCanvasShortcuts(canvasPath);
    expect(assignments).toHaveLength(2);
    expect(assignments[0]).toMatchObject({ key: "A", title: "Arc", description: "Arc\n浏览器" });
    expect(assignments[0]?.icon).toEqual({ kind: "file", value: path.join(imageDirectory, "arc.png") });
    expect(assignments[1]).toMatchObject({ key: ".", title: "ai command：语法检查" });
  });

  it("strips Obsidian embeds and prevents later aliased links from hijacking first-line titles", async () => {
    const root = await makeTempDir("hyper-canvas-wiki-");
    const canvasPath = path.join(root, "hyper.canvas");
    await writeFile(
      canvasPath,
      JSON.stringify({
        nodes: [
          { id: "embed", type: "text", text: "# A\r\n![[arc.png|64]]\r\nArc Browser", x: 0, y: 0, width: 160, height: 160 },
          {
            id: "multi",
            type: "text",
            text: "\n## S\n[[Safari]]\nSee [[Raycast Notes|Notes]]",
            x: 300,
            y: 0,
            width: 160,
            height: 160,
          },
          {
            id: "plain-then-alias",
            type: "text",
            text: "## D\nOpen Settings\nRef: [[macOS Settings|Settings]]",
            x: 600,
            y: 0,
            width: 160,
            height: 160,
          },
          {
            id: "blank-alias",
            type: "text",
            text: "## F\n[[Finder|   ]]\nFiles",
            x: 900,
            y: 0,
            width: 160,
            height: 160,
          },
          { id: "embed-only", type: "text", text: "## G\n![[only.png]]", x: 1200, y: 0, width: 160, height: 160 },
          { id: "h3", type: "text", text: "### H\nIgnored H3", x: 1500, y: 0, width: 160, height: 160 },
          { id: "newline-heading", type: "text", text: "##\nJ\nIgnored", x: 1800, y: 0, width: 160, height: 160 },
        ],
      }),
    );

    const assignments = await parseCanvasShortcuts(canvasPath);
    expect(assignments.map((item) => ({ key: item.key, title: item.title, description: item.description }))).toEqual([
      { key: "A", title: "Arc Browser", description: "Arc Browser" },
      { key: "S", title: "Safari", description: "Safari\nSee Notes" },
      { key: "D", title: "Open Settings", description: "Open Settings\nRef: Settings" },
      { key: "F", title: "Finder", description: "Finder\nFiles" },
    ]);
  });

  it("enforces HTTPS image link schemes, node types, distance cutoff, and nearest-icon selection", async () => {
    const root = await makeTempDir("hyper-canvas-icons-");
    const canvasPath = path.join(root, "hyper.canvas");
    await writeFile(
      canvasPath,
      JSON.stringify({
        nodes: [
          { id: "a", type: "text", text: "## A\nFragment Icon", x: 0, y: 0, width: 160, height: 160, url: "https://evil.example/self.png" },
          { id: "far", type: "link", url: "https://cdn.example.com/far.png", x: 130, y: 100, width: 40, height: 40 },
          { id: "near", type: "link", url: "https://cdn.example.com/icons.svg#arc", x: 60, y: 60, width: 40, height: 40 },
          { id: "b", type: "text", text: "## B\nUnsafe Link", x: 500, y: 0, width: 160, height: 160 },
          { id: "file-scheme", type: "link", url: "file:///etc/passwd.png", x: 540, y: 40, width: 40, height: 40 },
          { id: "http-scheme", type: "link", url: "http://127.0.0.1/local.png", x: 540, y: 40, width: 40, height: 40 },
          { id: "c", type: "text", text: "## C\nOut Of Range", x: 1000, y: 0, width: 160, height: 160 },
          { id: "too-far", type: "link", url: "https://cdn.example.com/distant.webp?v=2", x: 1300, y: 0, width: 40, height: 40 },
        ],
      }),
    );

    const assignments = await parseCanvasShortcuts(canvasPath);
    expect(assignments[0]?.icon).toEqual({ kind: "url", value: "https://cdn.example.com/icons.svg#arc" });
    expect(assignments[1]?.icon).toBeUndefined();
    expect(assignments[2]?.icon).toBeUndefined();
  });

  it("ignores malformed nodes while keeping valid shortcuts and rejects non-node root documents", async () => {
    const root = await makeTempDir("hyper-canvas-schema-");
    const canvasPath = path.join(root, "hyper.canvas");
    await writeFile(
      canvasPath,
      JSON.stringify({
        nodes: [
          null,
          "bad-node",
          { id: "missing-geometry", type: "text", text: "## B\nBroken" },
          { id: "valid", type: "text", text: "## A\nAvailable", x: 0, y: 0, width: 160, height: 160 },
        ],
      }),
    );

    await expect(parseCanvasShortcuts(canvasPath)).resolves.toEqual([
      expect.objectContaining({ key: "A", title: "Available" }),
    ]);

    await writeFile(canvasPath, JSON.stringify({ edges: [] }));
    await expect(parseCanvasShortcuts(canvasPath)).rejects.toThrow("Canvas does not contain a nodes array");
  });
});
