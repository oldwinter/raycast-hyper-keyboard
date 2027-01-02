import path from "node:path";
import { normalizeKey } from "../layout";
import type { CustomShortcutConfig, IconReference, ShortcutAssignment } from "../types";
import { expandHomePath, isAbsoluteAppBundle, isRecord, readJsonFile } from "../lib/files";

type CustomShortcut = CustomShortcutConfig["shortcuts"][number];

const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]+:/i;
const EMOJI_ICON_PATTERN =
  /^(?:\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?(?:\u200d\p{Extended_Pictographic}(?:\ufe0f|\p{Emoji_Modifier})?)*|\p{Regional_Indicator}{2}|[0-9#*]\ufe0f?\u20e3|\u{1f3f4}[\u{e0030}-\u{e0039}\u{e0061}-\u{e007a}]+\u{e007f})+$/u;

function optionalString(value: unknown, field: string, index: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`shortcuts[${index}].${field} must be a string`);
  return value;
}

function validateShortcut(value: unknown, index: number): CustomShortcut {
  if (!isRecord(value)) throw new Error(`shortcuts[${index}] must be an object`);
  if (typeof value.key !== "string") throw new Error(`shortcuts[${index}].key must be a string`);
  if (typeof value.title !== "string") throw new Error(`shortcuts[${index}].title must be a string`);
  if (value.replace !== undefined && typeof value.replace !== "boolean") {
    throw new Error(`shortcuts[${index}].replace must be a boolean`);
  }
  return {
    key: value.key,
    title: value.title,
    description: optionalString(value.description, "description", index),
    icon: optionalString(value.icon, "icon", index),
    appPath: optionalString(value.appPath, "appPath", index),
    replace: value.replace,
  };
}

function iconReference(
  value: string | undefined,
  appPath: string | undefined,
  configPath: string,
  index: number,
): IconReference | undefined {
  const trimmedAppPath = appPath?.trim();
  if (trimmedAppPath) {
    const resolvedAppPath = path.normalize(expandHomePath(trimmedAppPath));
    if (!isAbsoluteAppBundle(resolvedAppPath)) {
      throw new Error(`shortcuts[${index}].appPath must be an absolute path to a .app bundle`);
    }
    return { kind: "app", value: resolvedAppPath };
  }

  const trimmedIcon = value?.trim();
  if (!trimmedIcon) return undefined;

  if (URL_SCHEME_PATTERN.test(trimmedIcon)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmedIcon);
    } catch {
      throw new Error(`shortcuts[${index}].icon must be a valid https:// URL`);
    }
    if (parsed.protocol !== "https:") {
      throw new Error(`shortcuts[${index}].icon must use an https:// URL`);
    }
    return { kind: "url", value: trimmedIcon };
  }

  if (EMOJI_ICON_PATTERN.test(trimmedIcon)) {
    return { kind: "emoji", value: trimmedIcon };
  }

  const expandedIcon = expandHomePath(trimmedIcon);
  return {
    kind: "file",
    value: path.isAbsolute(expandedIcon)
      ? path.normalize(expandedIcon)
      : path.resolve(path.dirname(configPath), expandedIcon),
  };
}

export async function parseCustomShortcuts(
  configPath: string,
): Promise<Array<ShortcutAssignment & { replace: boolean }>> {
  const config = await readJsonFile(configPath);
  if (!isRecord(config) || config.version !== 1 || !Array.isArray(config.shortcuts)) {
    throw new Error("Custom config must use version 1 and contain a shortcuts array");
  }

  return config.shortcuts.map((value, index) => {
    const shortcut = validateShortcut(value, index);
    const key = normalizeKey(shortcut.key);
    if (!key) throw new Error(`Unsupported key at shortcuts[${index}]: ${shortcut.key}`);
    const title = shortcut.title.trim();
    if (!title) throw new Error(`Missing title at shortcuts[${index}]`);
    const description = shortcut.description?.trim() || undefined;
    return {
      key,
      title,
      description,
      source: "custom" as const,
      sourcePath: configPath,
      icon: iconReference(shortcut.icon, shortcut.appPath, configPath, index),
      replace: shortcut.replace !== false,
    };
  });
}
