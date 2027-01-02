export const KEYBOARD_ROWS = [
  {
    id: "function",
    title: "Function",
    keys: ["F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12"],
    offset: 52,
  },
  {
    id: "numbers",
    title: "Number",
    keys: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
    offset: 52,
  },
  {
    id: "top",
    title: "QWERTY",
    keys: ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
    offset: 80,
  },
  {
    id: "home",
    title: "Home",
    keys: ["A", "S", "D", "F", "G", "H", "J", "K", "L", ";", "Enter"],
    offset: 104,
  },
  {
    id: "bottom",
    title: "Bottom",
    keys: ["Z", "X", "C", "V", "B", "N", "M", ",", ".", "/"],
    offset: 140,
  },
  {
    id: "space",
    title: "Space",
    keys: ["Space"],
    offset: 530,
  },
] as const;

export type KeyboardRow = (typeof KEYBOARD_ROWS)[number];
export type KeyboardRowId = KeyboardRow["id"];
export type PhysicalKey = KeyboardRow["keys"][number];

const ORDERED_KEYS: readonly PhysicalKey[] = KEYBOARD_ROWS.flatMap((row) => row.keys);
const KEY_ORDER = new Map<string, number>(ORDERED_KEYS.map((key, index) => [key, index]));

export const PHYSICAL_KEYS: ReadonlySet<PhysicalKey> = new Set(ORDERED_KEYS);

const KEY_ALIASES = new Map<string, PhysicalKey>([
  ["。", "."],
  ["；", ";"],
  ["，", ","],
  ["／", "/"],
  ["return", "Enter"],
  ["enter", "Enter"],
  ["spacebar", "Space"],
  ["space", "Space"],
]);

function isPhysicalKey(value: string): value is PhysicalKey {
  return PHYSICAL_KEYS.has(value as PhysicalKey);
}

export function normalizeKey(input: string): PhysicalKey | undefined {
  const trimmed = input.trim();
  if (!trimmed) return undefined;
  const alias = KEY_ALIASES.get(trimmed.toLowerCase());
  if (alias) return alias;
  const upper = trimmed.toUpperCase();
  return isPhysicalKey(upper) ? upper : undefined;
}

export function keyOrder(key: string): number {
  return KEY_ORDER.get(key) ?? Number.MAX_SAFE_INTEGER;
}
