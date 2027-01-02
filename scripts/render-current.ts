import path from "node:path";
import { loadShortcutMap } from "../src/data/load";
import { generateKeyboardPreview, type KeyboardAppearance } from "../src/lib/preview";

function printHelp(): void {
  console.log(`Usage: npm run preview -- [outputDir] [options]

Options:
  --out <dir>                 Output directory (default: evidence/current-preview)
  --canvas <path>             Optional Obsidian Canvas file
  --custom <path>             Optional Custom JSON file
  --snapshots <dir>           Optional Raycast snapshots directory override
  --appearance <dark|light>   Render theme for exported PNG previews (default: dark)
  --hide-unassigned           Hide unassigned keys in the rendered keyboard
  -h, --help                  Show this help text`);
}

let outputDirectory: string | undefined;
let canvasPath: string | undefined;
let customConfigPath: string | undefined;
let raycastSnapshotsDirectory: string | undefined;
let appearance: KeyboardAppearance = "dark";
let showUnassignedKeys = true;

const args = process.argv.slice(2);
for (let index = 0; index < args.length; index++) {
  const arg = args[index];
  if (arg === undefined) continue;
  if (arg === "-h" || arg === "--help") {
    printHelp();
    process.exit(0);
  }
  if (arg === "--hide-unassigned") {
    showUnassignedKeys = false;
    continue;
  }
  if (arg === "--out" || arg === "--canvas" || arg === "--custom" || arg === "--snapshots" || arg === "--appearance") {
    const value = args[++index];
    if (!value) {
      console.error(`error: missing value for ${arg}`);
      process.exit(2);
    }
    if (arg === "--out") outputDirectory = value;
    else if (arg === "--canvas") canvasPath = value;
    else if (arg === "--custom") customConfigPath = value;
    else if (arg === "--snapshots") raycastSnapshotsDirectory = value;
    else if (arg === "--appearance") {
      if (value !== "dark" && value !== "light") {
        console.error(`error: --appearance must be "dark" or "light" (got ${value})`);
        process.exit(2);
      }
      appearance = value;
    }
    continue;
  }
  if (arg.startsWith("-")) {
    console.error(`error: unknown option ${arg}`);
    process.exit(2);
  }
  if (!outputDirectory) {
    outputDirectory = arg;
  } else {
    console.error(`error: unexpected argument ${arg}`);
    process.exit(2);
  }
}

const resolvedOutputDirectory = path.resolve(outputDirectory ?? "evidence/current-preview");
const shortcutMap = await loadShortcutMap({
  readRaycastSnapshots: true,
  raycastSnapshotsDirectory,
  readCanvas: Boolean(canvasPath),
  canvasPath,
  customConfigPath,
  showUnassignedKeys,
});
const previews = await generateKeyboardPreview(shortcutMap, resolvedOutputDirectory, {
  appearance,
  showUnassignedKeys,
});
const conflicts = [...shortcutMap.keys.values()]
  .filter((item) => item.assignments.length > 1)
  .map((item) => ({ key: item.key, titles: item.assignments.map((assignment) => assignment.title) }));

console.log(
  JSON.stringify(
    {
      previews,
      assignedKeys: shortcutMap.keys.size,
      conflicts,
      sources: shortcutMap.sourceFiles,
      warnings: shortcutMap.warnings,
    },
    null,
    2,
  ),
);
