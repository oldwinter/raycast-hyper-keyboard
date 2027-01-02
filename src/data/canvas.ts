import path from "node:path";
import { normalizeKey, type PhysicalKey } from "../layout";
import type { IconReference, ShortcutAssignment } from "../types";
import { isRecord, readJsonFile, resolveRelativeToAncestor } from "../lib/files";

interface CanvasNodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CanvasTextNode extends CanvasNodeBase {
  type: "text";
  text?: string;
}

interface CanvasFileNode extends CanvasNodeBase {
  type: "file";
  file?: string;
}

interface CanvasLinkNode extends CanvasNodeBase {
  type: "link";
  url?: string;
}

interface CanvasGroupNode extends CanvasNodeBase {
  type: "group";
}

type CanvasNode = CanvasTextNode | CanvasFileNode | CanvasLinkNode | CanvasGroupNode;

interface KeyNode {
  node: CanvasTextNode;
  key: PhysicalKey;
  body: string;
}

const CANVAS_NODE_TYPES: ReadonlySet<string> = new Set(["text", "file", "link", "group"]);
const IMAGE_EXTENSION_PATTERN = /\.(?:png|jpe?g|webp|gif|svg)$/i;

function isCanvasNode(value: unknown): value is CanvasNode {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.type !== "string") return false;
  if (!CANVAS_NODE_TYPES.has(value.type)) return false;
  if (
    ![value.x, value.y, value.width, value.height].every(
      (number) => typeof number === "number" && Number.isFinite(number),
    )
  ) {
    return false;
  }
  return [value.text, value.file, value.url].every((field) => field === undefined || typeof field === "string");
}

function parseKeyNode(node: CanvasNode): KeyNode | undefined {
  if (node.type !== "text" || !node.text) return undefined;
  const match = node.text.match(/^\s*#{1,2}[ \t]+([^\r\n]+)(?:\r?\n([\s\S]*))?$/);
  const heading = match?.[1];
  if (!heading) return undefined;
  const key = normalizeKey(heading);
  if (!key) return undefined;
  const body = cleanWikiLinks(match[2] ?? "");
  return { node, key, body };
}

function cleanWikiLinks(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/\[\[([^\]|]+)\|([^\]]*)\]\]/g, (_, target: string, alias: string) => alias.trim() || target.trim())
    .replace(/\[\[([^\]]*)\]\]/g, (_, target: string) => target.trim())
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n")
    .trim();
}

function titleFromBody(cleanedBody: string): string {
  return cleanedBody.split("\n").find(Boolean)?.trim() ?? "Unlabeled shortcut";
}

function isHttpsImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === "https:" && IMAGE_EXTENSION_PATTERN.test(parsed.pathname);
  } catch {
    return false;
  }
}

function isImageNode(node: CanvasNode): node is CanvasFileNode | CanvasLinkNode {
  if (node.type === "link" && typeof node.url === "string") {
    return isHttpsImageUrl(node.url);
  }
  if (node.type === "file" && typeof node.file === "string") {
    const cleanFile = node.file.split(/[?#]/, 1)[0] ?? "";
    return IMAGE_EXTENSION_PATTERN.test(cleanFile);
  }
  return false;
}

function center(node: CanvasNode): [number, number] {
  return [node.x + node.width / 2, node.y + node.height / 2];
}

function nearestIcon(
  keyNode: CanvasNode,
  candidates: Array<CanvasFileNode | CanvasLinkNode>,
): CanvasFileNode | CanvasLinkNode | undefined {
  const [keyX, keyY] = center(keyNode);
  return candidates
    .map((candidate) => {
      const [candidateX, candidateY] = center(candidate);
      return { candidate, distance: Math.hypot(candidateX - keyX, candidateY - keyY) };
    })
    .filter(({ distance }) => distance <= Math.max(keyNode.width, keyNode.height) * 0.85)
    .sort((left, right) => left.distance - right.distance)[0]?.candidate;
}

function iconFromNode(
  node: CanvasFileNode | CanvasLinkNode | undefined,
  canvasPath: string,
): IconReference | undefined {
  if (!node) return undefined;
  if (node.type === "link") {
    const trimmedUrl = node.url?.trim();
    return trimmedUrl && isHttpsImageUrl(trimmedUrl) ? { kind: "url", value: trimmedUrl } : undefined;
  }
  const fileRef = node.file?.trim();
  if (!fileRef) return undefined;
  const absolutePath = path.isAbsolute(fileRef)
    ? path.normalize(fileRef)
    : (resolveRelativeToAncestor(canvasPath, fileRef) ?? path.resolve(path.dirname(canvasPath), fileRef));
  return { kind: "file", value: absolutePath };
}

export async function parseCanvasShortcuts(canvasPath: string): Promise<ShortcutAssignment[]> {
  const document = await readJsonFile(canvasPath);
  if (!isRecord(document) || !Array.isArray(document.nodes)) throw new Error("Canvas does not contain a nodes array");
  const nodes = document.nodes.filter(isCanvasNode);

  const keyNodes = nodes.map(parseKeyNode).filter((entry): entry is KeyNode => Boolean(entry));
  const imageNodes = nodes.filter(isImageNode);

  return keyNodes
    .filter(({ body }) => body.length > 0)
    .map(({ key, body, node }) => ({
      key,
      title: titleFromBody(body),
      description: body,
      source: "canvas" as const,
      sourcePath: canvasPath,
      icon: iconFromNode(nearestIcon(node, imageNodes), canvasPath),
    }));
}
