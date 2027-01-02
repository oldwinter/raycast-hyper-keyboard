import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { KEYBOARD_ROWS, type KeyboardRowId } from "../layout";
import type { IconReference, ShortcutAssignment, ShortcutMap } from "../types";
import { descriptionLines } from "./description";
import { isAbsoluteAppBundle, readBoundedFile } from "./files";

const execFileAsync = promisify(execFile);

export type KeyboardAppearance = "dark" | "light";

interface RenderedIcon {
  dataUri?: string;
  emoji?: string;
}

interface RowGeometry {
  y: number;
  height: number;
  keyWidth: number;
  gap: number;
}

export interface PreviewViewport {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RenderKeyboardOptions {
  viewport?: PreviewViewport;
  appearance?: KeyboardAppearance;
  showUnassignedKeys?: boolean;
}

export interface KeyboardPreviewOptions {
  appearance?: KeyboardAppearance;
  showUnassignedKeys?: boolean;
}

export interface KeyboardPreviewPaths {
  overviewPath: string;
  zoomedPaths: [string, string];
}

interface ThemePalette {
  canvas: string;
  frame: string;
  frameBorder: string;
  heading: string;
  summary: string;
  warning: string;
  chord: string;
  keyLabel: string;
  unassignedKey: string;
  title: string;
  description: string;
  keyFill: string;
  keyFillEmpty: string;
  keyBorder: string;
  keyBorderEmpty: string;
  keyShadow: string;
  iconChip: string;
  conflictBorder: string;
  badgeText: string;
}

const DARK_PALETTE: ThemePalette = {
  canvas: "#090b0e",
  frame: "#0f1216",
  frameBorder: "#272c34",
  heading: "#f7f8fa",
  summary: "#a9b1bc",
  warning: "#ffbd70",
  chord: "#cad1da",
  keyLabel: "#dce2ea",
  unassignedKey: "#626b76",
  title: "#f5f7fa",
  description: "#9da6b2",
  keyFill: "#191d23",
  keyFillEmpty: "#12151a",
  keyBorder: "#424a55",
  keyBorderEmpty: "#272c33",
  keyShadow: "#050607",
  iconChip: "#252b34",
  conflictBorder: "#ff6b6b",
  badgeText: "#111214",
};

const LIGHT_PALETTE: ThemePalette = {
  canvas: "#f5f2ea",
  frame: "#ffffff",
  frameBorder: "#d8d4c9",
  heading: "#1d2129",
  summary: "#5d6672",
  warning: "#a8550a",
  chord: "#4b5563",
  keyLabel: "#2e3540",
  unassignedKey: "#9aa3ad",
  title: "#1d2129",
  description: "#6a7480",
  keyFill: "#ffffff",
  keyFillEmpty: "#e9e6dd",
  keyBorder: "#c9cdd4",
  keyBorderEmpty: "#d8d4c9",
  keyShadow: "#d6d2c7",
  iconChip: "#eef0f3",
  conflictBorder: "#e5484d",
  badgeText: "#ffffff",
};

const WIDTH = 1740;
const HEIGHT = 900;
const MAX_ICON_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 3;

const ROW_GEOMETRY: Record<KeyboardRowId, RowGeometry> = {
  function: { y: 112, height: 96, keyWidth: 127, gap: 10 },
  numbers: { y: 224, height: 114, keyWidth: 132, gap: 10 },
  top: { y: 354, height: 114, keyWidth: 132, gap: 10 },
  home: { y: 484, height: 114, keyWidth: 132, gap: 10 },
  bottom: { y: 614, height: 114, keyWidth: 132, gap: 10 },
  space: { y: 744, height: 114, keyWidth: 680, gap: 10 },
};

const OVERVIEW_VIEWPORT: PreviewViewport = { x: 0, y: 0, width: WIDTH, height: HEIGHT };
const LEFT_ZOOM_VIEWPORT: PreviewViewport = { x: 0, y: 0, width: 1000, height: HEIGHT };
const RIGHT_ZOOM_VIEWPORT: PreviewViewport = { x: WIDTH - 1000, y: 0, width: 1000, height: HEIGHT };

const XML_ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

const IMAGE_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

const EXTENSION_BY_IMAGE_MIME: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/svg+xml": ".svg",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

const REMOTE_CACHE_EXTENSIONS = [".png", ".jpg", ".webp", ".gif", ".svg"] as const;
const GRAPHEME_SEGMENTER = new Intl.Segmenter("en", { granularity: "grapheme" });
const PREVIEW_WRITE_QUEUES = new Map<string, Promise<unknown>>();

function stripInvalidXmlChars(value: string): string {
  // Remove XML 1.0 illegal control characters, non-characters, and unpaired UTF-16 surrogates.
  let cleaned = "";
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = index + 1 < value.length ? value.charCodeAt(index + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        cleaned += value.slice(index, index + 2);
        index++;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      cleaned += " ";
      continue;
    }
    if (code < 0x20 || code === 0xfffe || code === 0xffff) continue;
    cleaned += value.charAt(index);
  }
  return cleaned;
}

function escapeXml(value: string): string {
  return stripInvalidXmlChars(value).replace(/[&<>"']/g, (character) => XML_ENTITIES[character] ?? character);
}

function graphemeWidth(segment: string, fontSize: number): number {
  const firstCodePoint = segment.codePointAt(0) ?? 0;
  if (firstCodePoint <= 0xff) {
    if (
      segment === "I" ||
      segment === "i" ||
      segment === "l" ||
      segment === "1" ||
      segment === "." ||
      segment === " "
    ) {
      return fontSize * 0.34;
    }
    if (segment === "W" || segment === "M" || segment === "m" || segment === "w") {
      return fontSize * 0.85;
    }
    if (segment >= "A" && segment <= "Z") return fontSize * 0.68;
    return fontSize * 0.56;
  }
  return fontSize;
}

function truncateToPixels(value: string, maxPixels: number, fontSize: number): string {
  const entries = [...GRAPHEME_SEGMENTER.segment(stripInvalidXmlChars(value))].map(
    ({ segment }) => [segment, graphemeWidth(segment, fontSize)] as const,
  );
  const totalWidth = entries.reduce((sum, [, width]) => sum + width, 0);
  if (totalWidth <= maxPixels) return entries.map(([segment]) => segment).join("");

  const ellipsisWidth = fontSize * 0.7;
  let pixels = 0;
  let result = "";
  for (const [segment, width] of entries) {
    if (pixels + width > maxPixels - ellipsisWidth) return `${result}…`;
    pixels += width;
    result += segment;
  }
  return result;
}

function displayDescription(assignment: ShortcutAssignment | undefined): string {
  if (!assignment) return "";
  return descriptionLines(assignment.title, assignment.description).join(" · ");
}

function mimeTypeForFile(filePath: string): string | undefined {
  const extension = path.extname(filePath).toLowerCase();
  return Object.hasOwn(IMAGE_MIME_BY_EXTENSION, extension) ? IMAGE_MIME_BY_EXTENSION[extension] : undefined;
}

async function fileDataUri(filePath: string): Promise<string | undefined> {
  const mime = mimeTypeForFile(filePath);
  if (!mime) return undefined;
  try {
    const { buffer } = await readBoundedFile(filePath, MAX_ICON_BYTES, "Icon file");
    if (buffer.length === 0) return undefined;
    return `data:${mime};base64,${buffer.toString("base64")}`;
  } catch {
    return undefined;
  }
}

async function isValidCachedIcon(filePath: string): Promise<boolean> {
  try {
    const fileStats = await stat(filePath);
    return fileStats.isFile() && fileStats.size > 0 && fileStats.size <= MAX_ICON_BYTES;
  } catch {
    return false;
  }
}

async function writeFileAtomically(targetPath: string, data: Buffer | string): Promise<void> {
  const tempPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, data);
    await rename(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

function isPrivateIpv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv4(host: string): [number, number, number, number] | undefined {
  const parts = host.split(".");
  if (parts.length !== 4) return undefined;
  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return undefined;
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) return undefined;
    numbers.push(value);
  }
  const [a, b, c, d] = numbers;
  if (a === undefined || b === undefined || c === undefined || d === undefined) return undefined;
  return [a, b, c, d];
}

function isPrivateIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "::" || host === "::1") return true;
  if (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("ff")) return true;
  if (/^fe[89ab]/.test(host)) return true;

  const mappedDotted = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted?.[1]) {
    const ipv4 = parseIpv4(mappedDotted[1]);
    return ipv4 ? isPrivateIpv4(ipv4) : true;
  }

  const mappedHex = host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex?.[1] && mappedHex[2]) {
    const high = Number.parseInt(mappedHex[1], 16);
    const low = Number.parseInt(mappedHex[2], 16);
    return isPrivateIpv4([(high >> 8) & 0xff, high & 0xff, (low >> 8) & 0xff, low & 0xff]);
  }
  return false;
}

export function isSafeRemoteImageUrl(rawUrl: string): URL | undefined {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:") return undefined;
  if (parsed.username || parsed.password) return undefined;
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname) return undefined;
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return undefined;
  }
  if (hostname.includes(":")) {
    return isPrivateIpv6(hostname) ? undefined : parsed;
  }
  const ipv4 = parseIpv4(hostname);
  if (ipv4) {
    return isPrivateIpv4(ipv4) ? undefined : parsed;
  }
  return parsed;
}

async function readResponseBytesBounded(response: Response, maxBytes: number): Promise<Buffer | undefined> {
  const lengthHeader = response.headers.get("content-length");
  if (lengthHeader) {
    const declared = Number(lengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => {});
      return undefined;
    }
  }

  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return undefined;
        }
        chunks.push(value);
      }
      return total > 0 ? Buffer.concat(chunks, total) : undefined;
    } finally {
      reader.releaseLock();
    }
  }

  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > maxBytes) return undefined;
  return bytes;
}

async function appIconPath(appPath: string, iconDirectory: string): Promise<string | undefined> {
  if (!isAbsoluteAppBundle(appPath)) return undefined;
  const normalizedAppPath = path.normalize(appPath);
  const infoPlistPath = path.join(normalizedAppPath, "Contents", "Info.plist");
  const resourcesDirectory = path.join(normalizedAppPath, "Contents", "Resources");

  let versionStamp: number;
  try {
    versionStamp = (await stat(infoPlistPath)).mtimeMs;
  } catch {
    try {
      versionStamp = (await stat(resourcesDirectory)).mtimeMs;
    } catch {
      return undefined;
    }
  }

  const digest = createHash("sha1")
    .update(`${normalizedAppPath}:${Math.floor(versionStamp)}`)
    .digest("hex")
    .slice(0, 12);
  const cachedPath = path.join(iconDirectory, `app-${digest}.png`);
  if (await isValidCachedIcon(cachedPath)) return cachedPath;

  const candidates: string[] = [];
  try {
    const { stdout } = await execFileAsync(
      "/usr/bin/plutil",
      ["-extract", "CFBundleIconFile", "raw", "-o", "-", "--", infoPlistPath],
      { timeout: 2_000 },
    );
    const configuredName = stdout.trim();
    if (configuredName && !path.isAbsolute(configuredName)) {
      const configuredFile = configuredName.endsWith(".icns") ? configuredName : `${configuredName}.icns`;
      const configuredPath = path.resolve(resourcesDirectory, configuredFile);
      const relative = path.relative(resourcesDirectory, configuredPath);
      if (relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
        candidates.push(configuredPath);
      }
    }
  } catch {
    // Info.plist may omit CFBundleIconFile; fall back to scanning Resources/*.icns.
  }

  try {
    const resourceEntries = await readdir(resourcesDirectory);
    for (const name of resourceEntries) {
      if (name.toLowerCase().endsWith(".icns")) {
        candidates.push(path.join(resourcesDirectory, name));
      }
    }
  } catch {
    return undefined;
  }

  const iconPath = candidates.find(existsSync);
  if (!iconPath) return undefined;

  const tempPath = path.join(iconDirectory, `app-${digest}.${process.pid}.${randomUUID()}.png`);
  try {
    await execFileAsync("/usr/bin/sips", ["-Z", "128", "-s", "format", "png", iconPath, "--out", tempPath], {
      timeout: 4_000,
    });
    if (!(await isValidCachedIcon(tempPath))) {
      await rm(tempPath, { force: true }).catch(() => {});
      return undefined;
    }
    await rename(tempPath, cachedPath);
    return cachedPath;
  } catch {
    await rm(tempPath, { force: true }).catch(() => {});
    return undefined;
  }
}

async function remoteIconPath(url: string, iconDirectory: string): Promise<string | undefined> {
  const initialUrl = isSafeRemoteImageUrl(url);
  if (!initialUrl) return undefined;

  const digest = createHash("sha1").update(url).digest("hex").slice(0, 12);
  for (const extension of REMOTE_CACHE_EXTENSIONS) {
    const existingPath = path.join(iconDirectory, `url-${digest}${extension}`);
    if (await isValidCachedIcon(existingPath)) return existingPath;
  }

  try {
    let currentUrl = initialUrl;
    let response: Response | undefined;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      response = await fetch(currentUrl.toString(), {
        redirect: "manual",
        signal: AbortSignal.timeout(3_000),
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location || hop === MAX_REDIRECTS) return undefined;
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          return undefined;
        }
        const safeNext = isSafeRemoteImageUrl(nextUrl.toString());
        if (!safeNext) return undefined;
        currentUrl = safeNext;
        continue;
      }
      break;
    }

    if (!response || !response.ok) return undefined;
    const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const extension = Object.hasOwn(EXTENSION_BY_IMAGE_MIME, contentType)
      ? EXTENSION_BY_IMAGE_MIME[contentType]
      : undefined;
    if (!extension) {
      await response.body?.cancel().catch(() => {});
      return undefined;
    }

    const bytes = await readResponseBytesBounded(response, MAX_ICON_BYTES);
    if (!bytes) return undefined;

    const cachedPath = path.join(iconDirectory, `url-${digest}${extension}`);
    await writeFileAtomically(cachedPath, bytes);
    return cachedPath;
  } catch {
    return undefined;
  }
}

async function renderIcon(icon: IconReference | undefined, iconDirectory: string): Promise<RenderedIcon> {
  if (!icon) return {};
  switch (icon.kind) {
    case "emoji":
      return { emoji: icon.value };
    case "app": {
      const filePath = await appIconPath(icon.value, iconDirectory);
      const dataUri = filePath ? await fileDataUri(filePath) : undefined;
      return dataUri ? { dataUri } : { emoji: "⌨️" };
    }
    case "url": {
      const filePath = await remoteIconPath(icon.value, iconDirectory);
      const dataUri = filePath ? await fileDataUri(filePath) : undefined;
      return dataUri ? { dataUri } : { emoji: "⌨️" };
    }
    case "file": {
      const dataUri = await fileDataUri(icon.value);
      return dataUri ? { dataUri } : { emoji: "⌨️" };
    }
    default: {
      const _exhaustive: never = icon;
      return _exhaustive;
    }
  }
}

function sourceColor(source: ShortcutAssignment["source"] | undefined): string {
  if (!source) return "#59616d";
  switch (source) {
    case "raycast":
      return "#53b7f5";
    case "custom":
      return "#66d18f";
    case "canvas":
      return "#b998ff";
    default: {
      const _exhaustive: never = source;
      return _exhaustive;
    }
  }
}

function keyWidth(key: string, geometry: RowGeometry): number {
  if (key === "Enter") return 164;
  if (key === "Space") return 680;
  return geometry.keyWidth;
}

function renderKey(
  key: string,
  x: number,
  geometry: RowGeometry,
  assignment: ShortcutAssignment | undefined,
  assignmentCount: number,
  icon: RenderedIcon,
  palette: ThemePalette,
): string {
  const width = keyWidth(key, geometry);
  const assigned = Boolean(assignment);
  const hasConflict = assignmentCount > 1;
  const hasIcon = Boolean(icon.dataUri || icon.emoji);
  const isCompact = geometry.height < 100;
  const accent = hasConflict ? palette.conflictBorder : sourceColor(assignment?.source);
  const border = hasConflict ? palette.conflictBorder : assigned ? palette.keyBorder : palette.keyBorderEmpty;
  const fill = assigned ? palette.keyFill : palette.keyFillEmpty;
  const faceClass = hasConflict ? "key-face key-face-conflict" : assigned ? "key-face" : "key-face key-face-empty";
  const titleFontSize = hasIcon ? 14 : 16;
  const title = assignment ? truncateToPixels(assignment.title, width - 18, titleFontSize) : "";
  const description = truncateToPixels(displayDescription(assignment), width - 18, 10);
  const iconSize = isCompact ? 36 : 54;
  const iconX = x + (width - iconSize) / 2;
  const iconY = geometry.y + (isCompact ? 10 : 14);
  const emojiClass = isCompact ? "emoji emoji-compact" : "emoji";
  const emojiBaseline = iconY + iconSize - (isCompact ? 6 : 8);
  const iconMarkup = icon.dataUri
    ? `<rect class="icon-chip" x="${iconX - 3}" y="${iconY - 3}" width="${iconSize + 6}" height="${iconSize + 6}" rx="${isCompact ? 11 : 14}" fill="${palette.iconChip}"/>
       <image href="${icon.dataUri}" x="${iconX}" y="${iconY}" width="${iconSize}" height="${iconSize}" preserveAspectRatio="xMidYMid meet"/>`
    : icon.emoji
      ? `<rect class="icon-chip" x="${iconX - 3}" y="${iconY - 3}" width="${iconSize + 6}" height="${iconSize + 6}" rx="${isCompact ? 11 : 14}" fill="${palette.iconChip}"/>
         <text x="${x + width / 2}" y="${emojiBaseline}" text-anchor="middle" class="${emojiClass}">${escapeXml(icon.emoji)}</text>`
      : "";
  const conflict = hasConflict
    ? `<rect x="${x + width - 32}" y="${geometry.y + 8}" width="24" height="20" rx="7" fill="${palette.conflictBorder}"/><text x="${x + width - 20}" y="${geometry.y + 23}" text-anchor="middle" class="badge" fill="${palette.badgeText}">${assignmentCount}</text>`
    : "";

  if (!assigned) {
    return `
    <g>
      <rect class="key-shadow" x="${x}" y="${geometry.y + 3}" width="${width}" height="${geometry.height}" rx="13" fill="${palette.keyShadow}" opacity="0.75"/>
      <rect class="${faceClass}" x="${x}" y="${geometry.y}" width="${width}" height="${geometry.height}" rx="13" fill="${fill}" stroke="${border}" stroke-width="1.5"/>
      <text x="${x + width / 2}" y="${geometry.y + geometry.height / 2 + 7}" text-anchor="middle" class="unassigned-key" fill="${palette.unassignedKey}">${escapeXml(key)}</text>
    </g>`;
  }

  const contentMarkup = hasIcon
    ? `${iconMarkup}
      <text x="${x + width / 2}" y="${geometry.y + geometry.height - 23}" text-anchor="middle" class="title" fill="${palette.title}">${escapeXml(title)}</text>
      ${description ? `<text x="${x + width / 2}" y="${geometry.y + geometry.height - 9}" text-anchor="middle" class="description" fill="${palette.description}">${escapeXml(description)}</text>` : ""}`
    : `<text x="${x + width / 2}" y="${geometry.y + geometry.height / 2 + 4}" text-anchor="middle" class="title title-large" fill="${palette.title}">${escapeXml(title)}</text>
      ${description ? `<text x="${x + width / 2}" y="${geometry.y + geometry.height / 2 + 24}" text-anchor="middle" class="description" fill="${palette.description}">${escapeXml(description)}</text>` : ""}`;

  return `
    <g>
      <rect class="key-shadow" x="${x}" y="${geometry.y + 4}" width="${width}" height="${geometry.height}" rx="13" fill="${palette.keyShadow}" opacity="0.9"/>
      <rect class="${faceClass}" x="${x}" y="${geometry.y}" width="${width}" height="${geometry.height}" rx="13" fill="${fill}" stroke="${border}" stroke-width="1.5"/>
      <rect class="key-accent" x="${x + 10}" y="${geometry.y + geometry.height - 4}" width="${width - 20}" height="3" rx="1.5" fill="${accent}" opacity="0.9"/>
      <text x="${x + 11}" y="${geometry.y + 22}" class="key-label" fill="${palette.keyLabel}">${escapeXml(key)}</text>
      ${contentMarkup}
      ${conflict}
    </g>`;
}

function themeCssVariables(palette: ThemePalette): string {
  return `
        --canvas: ${palette.canvas};
        --frame: ${palette.frame};
        --frame-border: ${palette.frameBorder};
        --text: ${palette.heading};
        --muted: ${palette.summary};
        --warning-text: ${palette.warning};
        --chord-text: ${palette.chord};
        --key-label-text: ${palette.keyLabel};
        --key-empty-text: ${palette.unassignedKey};
        --description-text: ${palette.description};
        --key-fill: ${palette.keyFill};
        --key-fill-empty: ${palette.keyFillEmpty};
        --key-border: ${palette.keyBorder};
        --key-border-empty: ${palette.keyBorderEmpty};
        --key-shadow: ${palette.keyShadow};
        --icon-chip: ${palette.iconChip};
        --conflict-border: ${palette.conflictBorder};`;
}

async function resolveIconsOnce(shortcutMap: ShortcutMap, iconDirectory: string): Promise<Map<string, RenderedIcon>> {
  const iconPromises = new Map<string, Promise<RenderedIcon>>();
  const keyIcons = new Map<string, RenderedIcon>();

  await Promise.all(
    [...shortcutMap.keys.entries()].map(async ([key, shortcut]) => {
      const icon = shortcut.assignments[0]?.icon;
      if (!icon) {
        keyIcons.set(key, {});
        return;
      }
      const cacheKey = `${icon.kind}:${icon.value}`;
      let pending = iconPromises.get(cacheKey);
      if (!pending) {
        pending = renderIcon(icon, iconDirectory);
        iconPromises.set(cacheKey, pending);
      }
      keyIcons.set(key, await pending);
    }),
  );

  return keyIcons;
}

function normalizeRenderOptions(
  viewportOrOptions?: PreviewViewport | RenderKeyboardOptions,
): Required<RenderKeyboardOptions> {
  if (!viewportOrOptions) {
    return { viewport: OVERVIEW_VIEWPORT, appearance: "dark", showUnassignedKeys: true };
  }
  if ("width" in viewportOrOptions) {
    return { viewport: viewportOrOptions, appearance: "dark", showUnassignedKeys: true };
  }
  return {
    viewport: viewportOrOptions.viewport ?? OVERVIEW_VIEWPORT,
    appearance: viewportOrOptions.appearance ?? "dark",
    showUnassignedKeys: viewportOrOptions.showUnassignedKeys ?? true,
  };
}

function buildKeyboardSvgBody(
  shortcutMap: ShortcutMap,
  icons: Map<string, RenderedIcon>,
  appearance: KeyboardAppearance,
  showUnassignedKeys: boolean,
): string {
  const basePalette = appearance === "light" ? LIGHT_PALETTE : DARK_PALETTE;
  const alternateScheme = appearance === "light" ? "dark" : "light";
  const alternatePalette = appearance === "light" ? DARK_PALETTE : LIGHT_PALETTE;

  const assignedCount = [...shortcutMap.keys.values()].filter((item) => item.assignments.length > 0).length;
  const conflictCount = [...shortcutMap.keys.values()].filter((item) => item.assignments.length > 1).length;
  const staleDays = shortcutMap.warnings
    .find((warning) => warning.includes("Raycast settings snapshot"))
    ?.match(/(\d+) days/)?.[1];
  const sourceSummary = staleDays ? `Raycast snapshot ${staleDays}d old · Canvas · JSON` : "Raycast · Canvas · JSON";

  const rows = KEYBOARD_ROWS.map((row) => {
    const geometry = ROW_GEOMETRY[row.id];
    let x = row.offset;
    const keys: string[] = [];
    for (const key of row.keys) {
      const shortcut = shortcutMap.keys.get(key);
      const primary = shortcut?.assignments[0];
      if (showUnassignedKeys || primary) {
        keys.push(
          renderKey(key, x, geometry, primary, shortcut?.assignments.length ?? 0, icons.get(key) ?? {}, basePalette),
        );
      }
      x += keyWidth(key, geometry) + geometry.gap;
    }
    return keys.join("\n");
  }).join("\n");

  return `
  <defs>
    <style>
      :root {
        color-scheme: light dark;${themeCssVariables(alternatePalette)}
      }
      text { font-family: "SF Pro Display", "PingFang SC", "Helvetica Neue", Arial, sans-serif; letter-spacing: 0; }
      .heading { font-size: 38px; font-weight: 750; fill: ${basePalette.heading}; }
      .summary { font-size: 17px; font-weight: 600; fill: ${basePalette.summary}; }
      .warning { font-size: 16px; font-weight: 650; fill: ${basePalette.warning}; }
      .chord { font-size: 24px; font-weight: 650; fill: ${basePalette.chord}; }
      .key-label { font-size: 16px; font-weight: 750; fill: ${basePalette.keyLabel}; }
      .unassigned-key { font-size: 18px; font-weight: 700; fill: ${basePalette.unassignedKey}; }
      .title { font-size: 14px; font-weight: 700; fill: ${basePalette.title}; }
      .title-large { font-size: 16px; }
      .description { font-size: 10px; font-weight: 550; fill: ${basePalette.description}; }
      .emoji { font-family: "Apple Color Emoji", sans-serif; font-size: 40px; }
      .emoji-compact { font-size: 28px; }
      .badge { font-size: 12px; font-weight: 800; fill: ${basePalette.badgeText}; }
      @media (prefers-color-scheme: ${alternateScheme}) {
        .canvas-bg { fill: var(--canvas); }
        .frame { fill: var(--frame); stroke: var(--frame-border); }
        .key-face { fill: var(--key-fill); stroke: var(--key-border); }
        .key-face-empty { fill: var(--key-fill-empty); stroke: var(--key-border-empty); }
        .key-face-conflict { stroke: var(--conflict-border); }
        .key-shadow { fill: var(--key-shadow); }
        .icon-chip { fill: var(--icon-chip); }
        .heading { fill: var(--text); }
        .title { fill: var(--text); }
        .summary { fill: var(--muted); }
        .description { fill: var(--description-text); }
        .warning { fill: var(--warning-text); }
        .chord { fill: var(--chord-text); }
        .key-label { fill: var(--key-label-text); }
        .unassigned-key { fill: var(--key-empty-text); }
      }
    </style>
  </defs>
  <rect class="canvas-bg" width="${WIDTH}" height="${HEIGHT}" fill="${basePalette.canvas}"/>
  <rect class="frame" x="18" y="18" width="${WIDTH - 36}" height="${HEIGHT - 36}" rx="24" fill="${basePalette.frame}" stroke="${basePalette.frameBorder}" stroke-width="1.5"/>
  <text x="52" y="72" class="heading" fill="${basePalette.heading}">Hyper Keyboard</text>
  <text x="354" y="69" class="chord" fill="${basePalette.chord}">⌃  ⌥  ⇧  ⌘</text>
  <text x="${WIDTH - 52}" y="53" text-anchor="end" class="summary" fill="${basePalette.summary}">${assignedCount} mapped · ${conflictCount} conflicts</text>
  <text x="${WIDTH - 52}" y="80" text-anchor="end" class="${staleDays ? "warning" : "summary"}" fill="${staleDays ? basePalette.warning : basePalette.summary}">${escapeXml(sourceSummary)}</text>
  ${rows}`;
}

function wrapViewport(svgBody: string, viewport: PreviewViewport): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${viewport.width}" height="${viewport.height}" viewBox="${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}">${svgBody}
</svg>`;
}

export async function renderKeyboardSvg(
  shortcutMap: ShortcutMap,
  iconDirectory: string,
  viewportOrOptions?: PreviewViewport | RenderKeyboardOptions,
): Promise<string> {
  const { viewport, appearance, showUnassignedKeys } = normalizeRenderOptions(viewportOrOptions);
  await mkdir(iconDirectory, { recursive: true });
  const icons = await resolveIconsOnce(shortcutMap, iconDirectory);
  return wrapViewport(buildKeyboardSvgBody(shortcutMap, icons, appearance, showUnassignedKeys), viewport);
}

async function writeViewportPreview(
  svgBody: string,
  previewDirectory: string,
  name: string,
  viewport: PreviewViewport,
): Promise<string> {
  const svgPath = path.join(previewDirectory, `${name}.svg`);
  const generatedPath = path.join(previewDirectory, `${name}.png`);
  const tempPngPath = path.join(previewDirectory, `${name}.${process.pid}.${randomUUID()}.png`);

  await writeFileAtomically(svgPath, wrapViewport(svgBody, viewport));
  await rm(generatedPath, { force: true }).catch(() => {});

  try {
    await execFileAsync("/usr/bin/sips", ["-s", "format", "png", svgPath, "--out", tempPngPath], {
      timeout: 8_000,
    });
    if (!(await isValidCachedIcon(tempPngPath))) {
      await rm(tempPngPath, { force: true }).catch(() => {});
      return svgPath;
    }
    await rename(tempPngPath, generatedPath);
    return generatedPath;
  } catch {
    await rm(tempPngPath, { force: true }).catch(() => {});
    return svgPath;
  }
}

function enqueuePreviewWrite<T>(supportDirectory: string, task: () => Promise<T>): Promise<T> {
  const key = path.resolve(supportDirectory);
  const previous = PREVIEW_WRITE_QUEUES.get(key) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(task);
  const tracked = next
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      if (PREVIEW_WRITE_QUEUES.get(key) === tracked) {
        PREVIEW_WRITE_QUEUES.delete(key);
      }
    });
  PREVIEW_WRITE_QUEUES.set(key, tracked);
  return next;
}

export async function generateKeyboardPreview(
  shortcutMap: ShortcutMap,
  supportDirectory: string,
  options: KeyboardPreviewOptions = {},
): Promise<KeyboardPreviewPaths> {
  return enqueuePreviewWrite(supportDirectory, async () => {
    const previewDirectory = path.join(supportDirectory, "preview");
    const iconDirectory = path.join(supportDirectory, "icons");
    await mkdir(previewDirectory, { recursive: true });
    await mkdir(iconDirectory, { recursive: true });

    const appearance = options.appearance ?? "dark";
    const showUnassignedKeys = options.showUnassignedKeys ?? true;
    const icons = await resolveIconsOnce(shortcutMap, iconDirectory);
    const svgBody = buildKeyboardSvgBody(shortcutMap, icons, appearance, showUnassignedKeys);

    const overviewPath = await writeViewportPreview(svgBody, previewDirectory, "hyper-keyboard", OVERVIEW_VIEWPORT);
    const leftPath = await writeViewportPreview(svgBody, previewDirectory, "hyper-keyboard-left", LEFT_ZOOM_VIEWPORT);
    const rightPath = await writeViewportPreview(
      svgBody,
      previewDirectory,
      "hyper-keyboard-right",
      RIGHT_ZOOM_VIEWPORT,
    );
    return { overviewPath, zoomedPaths: [leftPath, rightPath] };
  });
}
