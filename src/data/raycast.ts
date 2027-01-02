import os from "node:os";
import path from "node:path";
import { realpath, stat } from "node:fs/promises";
import { macKeyCodeToLabel } from "../keycodes";
import type { PhysicalKey } from "../layout";
import type { ShortcutAssignment } from "../types";
import {
  isAbsoluteAppBundle,
  isRecord,
  jsonFilesByRecency,
  pathExists,
  readJsonFile,
  readJsonFileWithMeta,
} from "../lib/files";

interface RaycastCommand {
  id: string;
  extensionId: string;
  enabled?: boolean;
  macosHotkey: {
    locality: "Global";
    kind: {
      shortcut: {
        modifiers: Array<{ modifier: string }>;
        key: { code: number };
      };
    };
  };
}

const HYPER_MODIFIERS = ["Alt", "Ctrl", "Meta", "Shift"] as const;

const BUILTIN_COMMANDS: ReadonlyArray<{ needle: string; title: string; icon: string }> = [
  { needle: "c:r:clipboard-history", title: "Clipboard History", icon: "📋" },
  { needle: "c:r:emoji-picker", title: "Emoji Search", icon: "😀" },
  { needle: "c:r:file-search", title: "File Search", icon: "🔎" },
  { needle: "c:r:notes", title: "Raycast Notes", icon: "📝" },
  { needle: "c:r:snippets", title: "Raycast Snippets", icon: "✂️" },
  { needle: "c:r:browser", title: "Ask Browser", icon: "🌐" },
  { needle: "c:r:quicklinks", title: "Quicklink", icon: "↗️" },
  { needle: "c:r:ai", title: "AI Command", icon: "✨" },
];

export interface RaycastSnapshotSelection {
  snapshotPath?: string;
  commands?: unknown[];
  modifiedAtMs?: number;
  skipped: string[];
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function snapshotCommands(value: unknown): unknown[] | undefined {
  if (!isRecord(value) || !isRecord(value.tables) || !Array.isArray(value.tables.commands)) return undefined;
  return value.tables.commands;
}

function isStrictlyInside(parentDirectory: string, targetPath: string): boolean {
  const relative = path.relative(parentDirectory, targetPath);
  return Boolean(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

export function defaultRaycastSnapshotsDirectory(): string {
  return path.join(
    os.homedir(),
    "Library",
    "Application Support",
    "com.raycast.macos",
    "cloud-sync",
    "settings-snapshots",
  );
}

function isHyperCommand(value: unknown): value is RaycastCommand {
  if (!isRecord(value) || typeof value.id !== "string" || value.id.trim().length === 0) return false;
  if (typeof value.extensionId !== "string") return false;
  if (value.enabled !== undefined && typeof value.enabled !== "boolean") return false;
  if (value.enabled === false) return false;
  if (!isRecord(value.macosHotkey) || value.macosHotkey.locality !== "Global") return false;
  if (!isRecord(value.macosHotkey.kind) || !isRecord(value.macosHotkey.kind.shortcut)) return false;
  const shortcut = value.macosHotkey.kind.shortcut;
  if (!Array.isArray(shortcut.modifiers) || !isRecord(shortcut.key) || typeof shortcut.key.code !== "number") {
    return false;
  }
  if (!Number.isFinite(shortcut.key.code) || shortcut.modifiers.length !== HYPER_MODIFIERS.length) return false;

  const modifiers: string[] = [];
  for (const entry of shortcut.modifiers) {
    if (!isRecord(entry) || typeof entry.modifier !== "string") return false;
    modifiers.push(entry.modifier);
  }
  modifiers.sort();
  return HYPER_MODIFIERS.every((expected, index) => modifiers[index] === expected);
}

function applicationAssignment(
  command: RaycastCommand,
  key: PhysicalKey,
  snapshotPath: string,
): ShortcutAssignment | undefined {
  const marker = "::application::=::";
  const markerIndex = command.id.indexOf(marker);
  if (markerIndex === -1) return undefined;
  const rawAppPath = command.id.slice(markerIndex + marker.length).trim();
  if (!isAbsoluteAppBundle(rawAppPath)) return undefined;
  const appPath = path.normalize(rawAppPath);
  const extension = path.extname(appPath);
  const title = path.basename(appPath, extension).trim();
  return {
    key,
    title,
    description: `Launch or toggle ${title}`,
    source: "raycast",
    sourcePath: snapshotPath,
    commandId: command.id,
    icon: { kind: "app", value: appPath },
  };
}

async function extensionIconPath(
  extensionDirectory: string,
  iconName: string | undefined,
): Promise<string | undefined> {
  const trimmedIcon = nonEmptyString(iconName);
  if (!trimmedIcon || path.isAbsolute(trimmedIcon)) return undefined;
  try {
    const extensionRoot = await realpath(extensionDirectory);
    const assetsDirectory = await realpath(path.resolve(extensionRoot, "assets"));
    if (!isStrictlyInside(extensionRoot, assetsDirectory)) return undefined;
    const candidate = await realpath(path.resolve(assetsDirectory, trimmedIcon));
    if (!isStrictlyInside(assetsDirectory, candidate)) return undefined;
    if (!(await stat(candidate)).isFile()) return undefined;
    return candidate;
  } catch {
    return undefined;
  }
}

async function nodeExtensionAssignment(
  command: RaycastCommand,
  key: PhysicalKey,
  snapshotPath: string,
  extensionsDirectory: string,
): Promise<ShortcutAssignment | undefined> {
  const extensionUuid = command.extensionId.match(/^e:n:([0-9a-f-]+)$/i)?.[1];
  if (!extensionUuid) return undefined;
  const extensionDirectory = path.join(extensionsDirectory, extensionUuid);
  const manifestPath = path.join(extensionDirectory, "package.json");
  if (!(await pathExists(manifestPath))) return undefined;

  try {
    const manifest = await readJsonFile(manifestPath);
    if (!isRecord(manifest)) return undefined;
    const commandName = nonEmptyString(command.id.split("::-::").at(-1));
    const manifestCommand =
      commandName && Array.isArray(manifest.commands)
        ? manifest.commands.find((candidate) => isRecord(candidate) && candidate.name === commandName)
        : undefined;
    const manifestTitle = nonEmptyString(manifest.title);
    const commandTitle = isRecord(manifestCommand) ? nonEmptyString(manifestCommand.title) : undefined;
    const commandIcon = isRecord(manifestCommand) ? nonEmptyString(manifestCommand.icon) : undefined;
    const manifestIcon = nonEmptyString(manifest.icon);
    const iconPath =
      (await extensionIconPath(extensionDirectory, commandIcon)) ??
      (await extensionIconPath(extensionDirectory, manifestIcon));

    return {
      key,
      title: commandTitle ?? manifestTitle ?? commandName ?? "Raycast Extension",
      description: manifestTitle ? `${manifestTitle} extension command` : "Raycast extension command",
      source: "raycast",
      sourcePath: snapshotPath,
      commandId: command.id,
      icon: iconPath ? { kind: "file", value: iconPath } : { kind: "emoji", value: "🧩" },
    };
  } catch {
    return undefined;
  }
}

function builtinAssignment(command: RaycastCommand, key: PhysicalKey, snapshotPath: string): ShortcutAssignment {
  const definition = BUILTIN_COMMANDS.find(
    ({ needle }) => command.id === needle || command.id.startsWith(`${needle}:`),
  );
  return {
    key,
    title: definition?.title ?? "Raycast Command",
    description: "Raycast built-in command",
    source: "raycast",
    sourcePath: snapshotPath,
    commandId: command.id,
    icon: { kind: "emoji", value: definition?.icon ?? "🚀" },
  };
}

export async function parseRaycastCommands(
  commands: unknown[],
  snapshotPath: string,
  extensionsDirectory = path.join(os.homedir(), ".config", "raycast", "extensions"),
): Promise<ShortcutAssignment[]> {
  const assignments = await Promise.all(
    commands.filter(isHyperCommand).map(async (command) => {
      const key = macKeyCodeToLabel(command.macosHotkey.kind.shortcut.key.code);
      if (!key) return undefined;
      return (
        applicationAssignment(command, key, snapshotPath) ??
        (await nodeExtensionAssignment(command, key, snapshotPath, extensionsDirectory)) ??
        builtinAssignment(command, key, snapshotPath)
      );
    }),
  );

  return assignments.filter((assignment): assignment is ShortcutAssignment => Boolean(assignment));
}

export async function parseRaycastSnapshot(
  snapshotPath: string,
  extensionsDirectory = path.join(os.homedir(), ".config", "raycast", "extensions"),
): Promise<ShortcutAssignment[]> {
  const snapshot = await readJsonFile(snapshotPath);
  const commands = snapshotCommands(snapshot);
  if (!commands) throw new Error("Raycast snapshot does not contain tables.commands");
  return parseRaycastCommands(commands, snapshotPath, extensionsDirectory);
}

export async function findUsableRaycastSnapshot(directory: string): Promise<RaycastSnapshotSelection> {
  if (!(await pathExists(directory))) return { skipped: [] };
  const skipped: string[] = [];
  for (const candidate of await jsonFilesByRecency(directory)) {
    try {
      const { data: snapshot, modifiedAtMs } = await readJsonFileWithMeta(candidate);
      const commands = snapshotCommands(snapshot);
      if (!commands) throw new Error("missing tables.commands");
      return { snapshotPath: candidate, commands, modifiedAtMs, skipped };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      skipped.push(`${path.basename(candidate)}: ${message}`);
    }
  }
  return { skipped };
}
