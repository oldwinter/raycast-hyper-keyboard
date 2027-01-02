import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateKeyboardPreview, isSafeRemoteImageUrl, renderKeyboardSvg } from "../src/lib/preview";
import type { ShortcutMap } from "../src/types";

const tempDirs: string[] = [];
const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function samplePngBrightestInBox(
  pngBuffer: Buffer,
  box: { x0: number; y0: number; x1: number; y1: number },
): { r: number; g: number; b: number } {
  let pos = 8;
  const idatChunks: Buffer[] = [];
  let width = 0;
  let height = 0;
  let colorType = 6;
  while (pos < pngBuffer.length) {
    const length = pngBuffer.readUInt32BE(pos);
    const type = pngBuffer.toString("ascii", pos + 4, pos + 8);
    const chunk = pngBuffer.subarray(pos + 8, pos + 8 + length);
    pos += 12 + length;
    if (type === "IHDR") {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      colorType = chunk[9] ?? 6;
    } else if (type === "IDAT") {
      idatChunks.push(chunk);
    }
  }
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const rowStart = y * (stride + 1) + 1;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? pixels[y * stride + i - bpp]! : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + i]! : 0;
      const c = y > 0 && i >= bpp ? pixels[(y - 1) * stride + i - bpp]! : 0;
      const v = raw[rowStart + i] ?? 0;
      let p = v;
      if (filter === 1) p = (v + a) & 0xff;
      else if (filter === 2) p = (v + b) & 0xff;
      else if (filter === 3) p = (v + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        p = (v + pr) & 0xff;
      }
      pixels[y * stride + i] = p;
    }
  }
  let brightest = { r: 0, g: 0, b: 0 };
  for (let y = box.y0; y < box.y1; y++) {
    for (let x = box.x0; x < box.x1; x++) {
      const i = (y * width + x) * bpp;
      const r = pixels[i]!;
      const g = pixels[i + 1]!;
      const b = pixels[i + 2]!;
      if (r + g + b > brightest.r + brightest.g + brightest.b) {
        brightest = { r, g, b };
      }
    }
  }
  return brightest;
}

describe("keyboard preview renderer", () => {
  it("renders the complete keyboard, theme tokens, conflict state, and stays within frame bounds", async () => {
    const iconDirectory = await makeTempDir("hyper-preview-");
    const iconPath = path.join(iconDirectory, "arc.png");
    await writeFile(iconPath, ONE_PIXEL_PNG);
    const map: ShortcutMap = {
      keys: new Map([
        [
          "A",
          {
            key: "A",
            assignments: [
              { key: "A", title: "Arc", description: "Arc\nBrowser\nWork", source: "raycast", icon: { kind: "file", value: iconPath } },
              { key: "A", title: "Another Arc", source: "custom", icon: { kind: "emoji", value: "A" } },
            ],
          },
        ],
        [
          "F12",
          {
            key: "F12",
            assignments: [{ key: "F12", title: "Screenshot", source: "canvas", icon: { kind: "emoji", value: "📸" } }],
          },
        ],
        [
          "Q",
          {
            key: "Q",
            assignments: [{ key: "Q", title: "Text Only", source: "custom" }],
          },
        ],
      ]),
      sourceFiles: [],
      warnings: ["The newest Raycast settings snapshot is 19 days old."],
      loadedAt: new Date("2026-08-31T00:00:00Z"),
    };
    const svg = await renderKeyboardSvg(map, iconDirectory);
    expect(svg).toContain("Hyper Keyboard");
    expect(svg).toContain("3 mapped · 1 conflicts");
    expect(svg).toContain("Raycast snapshot 19d old");
    expect(svg).toContain('class="warning"');
    expect(svg).toContain("Arc");
    expect(svg).toContain("Browser · Work");
    expect(svg).toContain(">F12<");
    expect(svg).toContain(">Space<");
    expect(svg).toContain('width="54" height="54"');
    expect(svg).toContain('class="title title-large"');
    expect(svg).toContain("color-scheme: light dark");
    expect(svg).toContain("@media (prefers-color-scheme: light)");
    expect(svg).toContain('class="canvas-bg"');
    expect(svg).toContain('class="frame"');
    expect(svg).toContain('class="key-face key-face-conflict"');
    expect(svg).toContain(".key-face-conflict { stroke: var(--conflict-border); }");
    expect(svg).toContain('class="heading" fill="#f7f8fa"');
    expect(svg).not.toContain("Unassigned");

    // Layout geometry invariant: every key rect must sit strictly inside frame [18, 1722].
    const keyFaces = [...svg.matchAll(/<rect class="key-face[^"]*" x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/g)];
    expect(keyFaces.length).toBe(54);
    for (const match of keyFaces) {
      const x = Number(match[1]);
      const y = Number(match[2]);
      const width = Number(match[3]);
      const height = Number(match[4]);
      expect(x).toBeGreaterThanOrEqual(18);
      expect(x + width).toBeLessThanOrEqual(1722);
      expect(y).toBeGreaterThanOrEqual(18);
      expect(y + height).toBeLessThanOrEqual(882);
    }

    // Monotonic ANSI stagger across numbers (y=224) <= top (y=354) <= home (y=484) <= bottom (y=614).
    const firstXByY = new Map<number, number>();
    for (const match of keyFaces) {
      const x = Number(match[1]);
      const y = Number(match[2]);
      const existing = firstXByY.get(y);
      if (existing === undefined || x < existing) firstXByY.set(y, x);
    }
    expect(firstXByY.get(224)!).toBeLessThan(firstXByY.get(354)!);
    expect(firstXByY.get(354)!).toBeLessThan(firstXByY.get(484)!);
    expect(firstXByY.get(484)!).toBeLessThan(firstXByY.get(614)!);
  });

  it("escapes XML entities, strips illegal XML 1.0 control chars, and truncates without splitting grapheme clusters", async () => {
    const iconDirectory = await makeTempDir("hyper-preview-xml-");
    const map: ShortcutMap = {
      keys: new Map([
        [
          "A",
          {
            key: "A",
            assignments: [
              {
                key: "A",
                title: "A&B<C>\u0007\u000b\"'",
                description: "Line\u0000One\nLine\u001fTwo",
                source: "custom",
              },
            ],
          },
        ],
        [
          "B",
          {
            key: "B",
            assignments: [
              {
                key: "B",
                title: "👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦",
                source: "custom",
              },
            ],
          },
        ],
      ]),
      sourceFiles: [],
      warnings: [],
      loadedAt: new Date("2026-08-31T00:00:00Z"),
    };

    const svg = await renderKeyboardSvg(map, iconDirectory);
    expect(svg).toContain("A&amp;B&lt;C&gt;&quot;&apos;");
    expect(svg).toContain("LineOne · LineTwo");
    expect(svg).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    // Truncated ZWJ emoji title must end with intact cluster + ellipsis (not broken ZWJ).
    const emojiTitleMatch = svg.match(/<text[^>]*class="title title-large"[^>]*>([^<]*👨‍👩‍👧‍👦[^<]*)<\/text>/);
    expect(emojiTitleMatch?.[1]).toMatch(/^(?:👨‍👩‍👧‍👦)+…$/);
  });

  it("supports light appearance and hiding unassigned keys", async () => {
    const iconDirectory = await makeTempDir("hyper-preview-light-");
    const map: ShortcutMap = {
      keys: new Map([
        ["A", { key: "A", assignments: [{ key: "A", title: "Arc", source: "raycast" }] }],
      ]),
      sourceFiles: [],
      warnings: [],
      loadedAt: new Date("2026-08-31T00:00:00Z"),
    };

    const svg = await renderKeyboardSvg(map, iconDirectory, { appearance: "light", showUnassignedKeys: false });
    expect(svg).toContain('class="canvas-bg" width="1740" height="900" fill="#f5f2ea"');
    expect(svg).toContain('class="heading" fill="#1d2129"');
    expect(svg).toContain("@media (prefers-color-scheme: dark)");
    expect(svg).toContain(">Arc<");
    expect(svg).not.toContain('class="unassigned-key"');
  });

  it("falls back to the keyboard emoji for unparseable, non-HTTPS, private/SSRF, and non-image icon URLs", async () => {
    const iconDirectory = await makeTempDir("hyper-preview-ssrf-");
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    expect(isSafeRemoteImageUrl("https://cdn.example.com/icon.png")?.hostname).toBe("cdn.example.com");
    expect(isSafeRemoteImageUrl("http://cdn.example.com/icon.png")).toBeUndefined();
    expect(isSafeRemoteImageUrl("file:///etc/passwd.png")).toBeUndefined();
    expect(isSafeRemoteImageUrl("https://127.0.0.1/icon.png")).toBeUndefined();
    expect(isSafeRemoteImageUrl("https://localhost/icon.png")).toBeUndefined();
    expect(isSafeRemoteImageUrl("https://169.254.169.254/latest/meta-data")).toBeUndefined();
    expect(isSafeRemoteImageUrl("https://10.0.0.1/icon.png")).toBeUndefined();
    expect(isSafeRemoteImageUrl("https://[::1]/icon.png")).toBeUndefined();
    expect(isSafeRemoteImageUrl("https://[::ffff:127.0.0.1]/icon.png")).toBeUndefined();

    const map: ShortcutMap = {
      keys: new Map([
        ["B", { key: "B", assignments: [{ key: "B", title: "Broken Icon", source: "canvas", icon: { kind: "url", value: "icons/app.png" } }] }],
        ["C", { key: "C", assignments: [{ key: "C", title: "File Scheme", source: "canvas", icon: { kind: "url", value: "file:///etc/passwd.png" } }] }],
        ["D", { key: "D", assignments: [{ key: "D", title: "Loopback", source: "canvas", icon: { kind: "url", value: "https://127.0.0.1:8080/secret.png" } }] }],
      ]),
      sourceFiles: [],
      warnings: [],
      loadedAt: new Date("2026-08-31T00:00:00Z"),
    };
    const svg = await renderKeyboardSvg(map, iconDirectory);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(svg).toContain("Broken Icon");
    expect(svg).toContain("⌨️");
  });

  it("blocks SSRF redirects and non-image responses while caching valid extensionless HTTPS images once across viewports", async () => {
    const supportDirectory = await makeTempDir("hyper-preview-fetch-");
    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>');
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "https://cdn.example.com/avatar?id=1") {
        return new Response(svgBytes, { status: 200, headers: { "content-type": "image/svg+xml; charset=utf-8" } });
      }
      if (url === "https://cdn.example.com/html") {
        return new Response("<html>captive portal</html>", { status: 200, headers: { "content-type": "text/html" } });
      }
      if (url === "https://cdn.example.com/redirect-private") {
        return new Response(null, { status: 302, headers: { location: "https://127.0.0.1/internal.png" } });
      }
      return new Response(null, { status: 404 });
    });

    const map: ShortcutMap = {
      keys: new Map([
        ["A", { key: "A", assignments: [{ key: "A", title: "Good SVG", source: "custom", icon: { kind: "url", value: "https://cdn.example.com/avatar?id=1" } }] }],
        ["B", { key: "B", assignments: [{ key: "B", title: "Captive Portal", source: "custom", icon: { kind: "url", value: "https://cdn.example.com/html" } }] }],
        ["C", { key: "C", assignments: [{ key: "C", title: "SSRF Redirect", source: "custom", icon: { kind: "url", value: "https://cdn.example.com/redirect-private" } }] }],
      ]),
      sourceFiles: [],
      warnings: [],
      loadedAt: new Date("2026-08-31T00:00:00Z"),
    };

    const previews = await generateKeyboardPreview(map, supportDirectory);
    // Each unique remote URL must be fetched ONCE across overview + left + right (not 3x).
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy).not.toHaveBeenCalledWith("https://127.0.0.1/internal.png", expect.anything());

    const overviewSvg = await readFile(path.join(supportDirectory, "preview", "hyper-keyboard.svg"), "utf8");
    expect(overviewSvg).toContain("data:image/svg+xml;base64,");
    expect(overviewSvg).not.toContain("captive portal");
    expect(existsSync(previews.overviewPath)).toBe(true);

    // Captive portal response must NOT have poisoned the icon cache.
    const cachedFiles = await (await import("node:fs/promises")).readdir(path.join(supportDirectory, "icons"));
    expect(cachedFiles).toHaveLength(1);
    expect(cachedFiles[0]).toMatch(/^url-[0-9a-f]{12}\.svg$/);
  });

  it("renders a cropped viewport and produces high-contrast dark/light PNGs via sips when available", async () => {
    const supportDirectory = await makeTempDir("hyper-preview-crop-");
    const map: ShortcutMap = {
      keys: new Map([
        ["A", { key: "A", assignments: [{ key: "A", title: "Arc", source: "raycast" }] }],
      ]),
      sourceFiles: [],
      warnings: [],
      loadedAt: new Date("2026-08-31T00:00:00Z"),
    };
    const svg = await renderKeyboardSvg(map, path.join(supportDirectory, "icons"), { x: 740, y: 0, width: 1000, height: 900 });
    expect(svg).toContain('width="1000" height="900" viewBox="740 0 1000 900"');

    if (existsSync("/usr/bin/sips")) {
      const darkDir = await makeTempDir("hyper-sips-dark-");
      const dark = await generateKeyboardPreview(map, darkDir, { appearance: "dark" });
      expect(dark.overviewPath.endsWith(".png")).toBe(true);
      const darkPng = await readFile(dark.overviewPath);
      const darkHeading = samplePngBrightestInBox(darkPng, { x0: 52, y0: 40, x1: 340, y1: 76 });
      // Prove CoreSVG @media dark-on-dark regression is fixed (heading must be bright white, not #1d2129).
      expect(darkHeading.r).toBeGreaterThan(200);
      expect(darkHeading.g).toBeGreaterThan(200);
      expect(darkHeading.b).toBeGreaterThan(200);

      const lightDir = await makeTempDir("hyper-sips-light-");
      const light = await generateKeyboardPreview(map, lightDir, { appearance: "light" });
      const lightPng = await readFile(light.overviewPath);
      const lightBg = samplePngBrightestInBox(lightPng, { x0: 2, y0: 2, x1: 12, y1: 12 });
      expect(lightBg.r).toBeGreaterThan(230);
    }
  });

  it("rejects non-image local files and supports svg/jpg/webp/gif MIME types", async () => {
    const iconDirectory = await makeTempDir("hyper-preview-local-");
    const nonImagePath = path.join(iconDirectory, "notes.txt");
    const emptyPngPath = path.join(iconDirectory, "empty.png");
    const jpgPath = path.join(iconDirectory, "photo.jpg");
    await writeFile(nonImagePath, "hello");
    await writeFile(emptyPngPath, Buffer.alloc(0));
    await writeFile(jpgPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const map: ShortcutMap = {
      keys: new Map([
        ["A", { key: "A", assignments: [{ key: "A", title: "Txt", source: "custom", icon: { kind: "file", value: nonImagePath } }] }],
        ["B", { key: "B", assignments: [{ key: "B", title: "Empty", source: "custom", icon: { kind: "file", value: emptyPngPath } }] }],
        ["C", { key: "C", assignments: [{ key: "C", title: "Jpg", source: "custom", icon: { kind: "file", value: jpgPath } }] }],
      ]),
      sourceFiles: [],
      warnings: [],
      loadedAt: new Date("2026-08-31T00:00:00Z"),
    };

    const svg = await renderKeyboardSvg(map, iconDirectory);
    expect(svg).toContain("data:image/jpeg;base64,");
    expect(svg).not.toContain("data:image/png;base64,");
    expect(svg.match(/⌨️/g)?.length).toBe(2);
  });

  it("extracts app icons even when Info.plist omits CFBundleIconFile", async () => {
    if (!existsSync("/usr/bin/sips") || !existsSync("/usr/bin/plutil")) return;
    const root = await makeTempDir("hyper-app-icon-");
    const appPath = path.join(root, "Minimal.app");
    const resourcesDir = path.join(appPath, "Contents", "Resources");
    await mkdir(resourcesDir, { recursive: true });
    await writeFile(
      path.join(appPath, "Contents", "Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleName</key><string>Minimal</string></dict></plist>`,
    );
    // Create a minimal .icns via sips from a tiny PNG so we don't depend on host apps.
    const seedPng = path.join(root, "seed.png");
    await writeFile(seedPng, ONE_PIXEL_PNG);
    const { execFileSync } = await import("node:child_process");
    try {
      execFileSync("/usr/bin/sips", ["-z", "16", "16", "-s", "format", "icns", seedPng, "--out", path.join(resourcesDir, "AppIcon.icns")], {
        stdio: "pipe",
      });
    } catch {
      return;
    }

    const iconDir = path.join(root, "icons");
    const map: ShortcutMap = {
      keys: new Map([
        ["A", { key: "A", assignments: [{ key: "A", title: "Minimal", source: "custom", icon: { kind: "app", value: appPath } }] }],
      ]),
      sourceFiles: [],
      warnings: [],
      loadedAt: new Date("2026-08-31T00:00:00Z"),
    };

    const svg = await renderKeyboardSvg(map, iconDir);
    expect(svg).toContain("data:image/png;base64,");
    expect(svg).not.toContain("⌨️");

    // Removing the app invalidates cache instead of serving stale icon forever.
    await rm(appPath, { recursive: true, force: true });
    const afterUninstallSvg = await renderKeyboardSvg(map, iconDir);
    expect(afterUninstallSvg).toContain("⌨️");
  });
});
