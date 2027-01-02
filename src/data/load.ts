import { parseCanvasShortcuts } from "./canvas";
import { parseCustomShortcuts } from "./custom";
import { defaultRaycastSnapshotsDirectory, findUsableRaycastSnapshot, parseRaycastCommands } from "./raycast";
import type { Preferences, ShortcutAssignment, ShortcutMap } from "../types";
import { keyOrder, type PhysicalKey } from "../layout";
import { expandHomePath, pathExists } from "../lib/files";

const GENERIC_RAYCAST_TITLES = new Set(["Quicklink", "AI Command", "Raycast Command"]);

function titleKey(value: string): string {
  const alnum = value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return alnum.length > 0 ? alnum : value.trim().toLowerCase();
}

function titleTokens(value: string): string[] {
  return (
    value.toLowerCase().match(/[a-z0-9]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu) ??
    []
  );
}

function semanticTitle(value: string): string {
  const normalized = titleKey(value);
  if (/^(?:ticktick|滴答清单)$/.test(normalized)) return "ticktick";
  if (/^(?:clipboardhistory|raycastclipboard|剪贴板(?:历史)?)$/.test(normalized)) return "clipboard";
  if (/^(?:emojisearch|emoji搜索)$/.test(normalized)) return "emoji";
  if (/^(?:searcharc|arc搜索)$/.test(normalized)) return "arcsearch";
  if (/^(?:aicommand|ai指令)$/.test(normalized)) return "aicommand";
  return normalized;
}

function tokensSubset(shorter: string[], longer: string[]): boolean {
  if (shorter.length === 0 || shorter.length > longer.length) return false;
  const longerSet = new Set(longer);
  return shorter.every((token) => longerSet.has(token));
}

function titlesMatch(left: string, right: string): boolean {
  const a = titleKey(left);
  const b = titleKey(right);
  if (!a || !b) return false;
  if (a === b || semanticTitle(left) === semanticTitle(right)) return true;

  const leftTokens = titleTokens(left);
  const rightTokens = titleTokens(right);
  return (
    (a.length >= 3 && tokensSubset(leftTokens, rightTokens)) || (b.length >= 3 && tokensSubset(rightTokens, leftTokens))
  );
}

function isGenericRaycastTitle(value: string): boolean {
  return GENERIC_RAYCAST_TITLES.has(value);
}

function assignmentIdentity(assignment: ShortcutAssignment): string {
  if (assignment.commandId) return `cmd:${assignment.commandId}`;
  return `${assignment.source}:${titleKey(assignment.title)}:${assignment.icon?.kind ?? ""}:${assignment.icon?.value ?? ""}`;
}

function addAssignment(map: Map<PhysicalKey, ShortcutAssignment[]>, assignment: ShortcutAssignment): void {
  const current = map.get(assignment.key) ?? [];
  const identity = assignmentIdentity(assignment);
  if (!current.some((candidate) => assignmentIdentity(candidate) === identity)) {
    map.set(assignment.key, [...current, assignment]);
  }
}

function mergeRaycastAssignment(map: Map<PhysicalKey, ShortcutAssignment[]>, raycast: ShortcutAssignment): void {
  const current = map.get(raycast.key) ?? [];
  if (raycast.commandId && current.some((candidate) => candidate.commandId === raycast.commandId)) {
    return;
  }

  const canvasIndex = current.findIndex(
    (candidate) =>
      candidate.source === "canvas" &&
      (titlesMatch(candidate.title, raycast.title) || isGenericRaycastTitle(raycast.title)),
  );
  const canvas = canvasIndex >= 0 ? current[canvasIndex] : undefined;
  if (!canvas) {
    addAssignment(map, raycast);
    return;
  }

  const merged: ShortcutAssignment = {
    ...raycast,
    title: isGenericRaycastTitle(raycast.title) ? canvas.title : raycast.title,
    description: canvas.description || raycast.description,
    icon: raycast.icon?.kind === "emoji" && canvas.icon ? canvas.icon : (raycast.icon ?? canvas.icon),
  };
  const next = [...current];
  next.splice(canvasIndex, 1, merged);
  map.set(raycast.key, next);
}

function dedupeAssignments(assignments: ShortcutAssignment[]): ShortcutAssignment[] {
  const seen = new Set<string>();
  return assignments.filter((assignment) => {
    const identity = assignmentIdentity(assignment);
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

export async function loadShortcutMap(preferences: Preferences): Promise<ShortcutMap> {
  const assignments = new Map<PhysicalKey, ShortcutAssignment[]>();
  const warnings: string[] = [];
  const sourceFiles: string[] = [];

  const configuredCanvasPath = preferences.canvasPath?.trim();
  if (preferences.readCanvas && configuredCanvasPath) {
    const canvasPath = expandHomePath(configuredCanvasPath);
    if (await pathExists(canvasPath)) {
      try {
        (await parseCanvasShortcuts(canvasPath)).forEach((assignment) => addAssignment(assignments, assignment));
        sourceFiles.push(canvasPath);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warnings.push(`Canvas: ${message}. Fix the file or update Canvas File in Extension Preferences.`);
      }
    } else {
      warnings.push(`Canvas file not found: ${canvasPath}. Check the Canvas path in Extension Preferences.`);
    }
  }

  if (preferences.readRaycastSnapshots) {
    const configuredDir = preferences.raycastSnapshotsDirectory?.trim();
    const directory = configuredDir ? expandHomePath(configuredDir) : defaultRaycastSnapshotsDirectory();
    try {
      const selection = await findUsableRaycastSnapshot(directory);
      if (selection.skipped.length > 0) {
        warnings.push(
          `Skipped invalid Raycast snapshots: ${selection.skipped.join("; ")}. Check Raycast Snapshot Directory in Extension Preferences.`,
        );
      }
      if (selection.snapshotPath && selection.commands) {
        (await parseRaycastCommands(selection.commands, selection.snapshotPath)).forEach((assignment) =>
          mergeRaycastAssignment(assignments, assignment),
        );
        sourceFiles.push(selection.snapshotPath);
        if (selection.modifiedAtMs !== undefined) {
          const ageInDays = Math.floor((Date.now() - selection.modifiedAtMs) / 86_400_000);
          if (ageInDays > 14) {
            warnings.push(
              `The newest Raycast settings snapshot is ${ageInDays} days old. Export fresh settings or check the snapshots directory in Extension Preferences.`,
            );
          }
        }
      } else {
        warnings.push(
          "No Raycast settings snapshot was found. Export Raycast settings or disable snapshot import in Extension Preferences.",
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      warnings.push(`Raycast: ${message}. Check Raycast Snapshot Directory in Extension Preferences.`);
    }
  }

  const configuredCustomPath = preferences.customConfigPath?.trim();
  if (configuredCustomPath) {
    const customConfigPath = expandHomePath(configuredCustomPath);
    if (await pathExists(customConfigPath)) {
      try {
        const custom = await parseCustomShortcuts(customConfigPath);
        custom.forEach(({ replace, ...assignment }) => {
          if (replace) {
            const existingCustom = (assignments.get(assignment.key) ?? []).filter((item) => item.source === "custom");
            assignments.set(assignment.key, existingCustom);
          }
          addAssignment(assignments, assignment);
        });
        sourceFiles.push(customConfigPath);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warnings.push(`Custom JSON: ${message}. Fix the file or update Custom JSON in Extension Preferences.`);
      }
    } else {
      warnings.push(`Custom JSON file not found: ${customConfigPath}. Check Custom JSON in Extension Preferences.`);
    }
  }

  const keys = new Map<PhysicalKey, { key: PhysicalKey; assignments: ShortcutAssignment[] }>(
    [...assignments.entries()]
      .sort(([left], [right]) => keyOrder(left) - keyOrder(right))
      .map(([key, values]) => [key, { key, assignments: dedupeAssignments(values) }]),
  );

  return { keys, sourceFiles: [...new Set(sourceFiles)], warnings, loadedAt: new Date() };
}
