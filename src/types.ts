import type { PhysicalKey } from "./layout";

export type ShortcutSource = "raycast" | "canvas" | "custom";

export type IconReference =
  | { kind: "app"; value: string }
  | { kind: "file"; value: string }
  | { kind: "url"; value: string }
  | { kind: "emoji"; value: string };

export interface ShortcutAssignment {
  key: PhysicalKey;
  title: string;
  description?: string;
  source: ShortcutSource;
  sourcePath?: string;
  commandId?: string;
  icon?: IconReference;
}

export interface ShortcutKey {
  key: PhysicalKey;
  assignments: ShortcutAssignment[];
}

export interface ShortcutMap {
  keys: Map<PhysicalKey, ShortcutKey>;
  sourceFiles: string[];
  warnings: string[];
  loadedAt: Date;
}

export interface CustomShortcutConfig {
  version: 1;
  shortcuts: Array<{
    key: string;
    title: string;
    description?: string;
    icon?: string;
    appPath?: string;
    replace?: boolean;
  }>;
}

export interface Preferences {
  readRaycastSnapshots: boolean;
  raycastSnapshotsDirectory?: string;
  readCanvas: boolean;
  canvasPath?: string;
  customConfigPath?: string;
  showUnassignedKeys: boolean;
}
