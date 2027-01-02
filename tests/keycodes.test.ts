import { describe, expect, it } from "vitest";
import { macKeyCodeToLabel } from "../src/keycodes";
import { KEYBOARD_ROWS, PHYSICAL_KEYS, keyOrder, normalizeKey, type PhysicalKey } from "../src/layout";

const EXPECTED_KEY_CODES: ReadonlyArray<[number, PhysicalKey]> = [
  [0, "A"],
  [1, "S"],
  [2, "D"],
  [3, "F"],
  [4, "H"],
  [5, "G"],
  [6, "Z"],
  [7, "X"],
  [8, "C"],
  [9, "V"],
  [11, "B"],
  [12, "Q"],
  [13, "W"],
  [14, "E"],
  [15, "R"],
  [16, "Y"],
  [17, "T"],
  [18, "1"],
  [19, "2"],
  [20, "3"],
  [21, "4"],
  [22, "6"],
  [23, "5"],
  [25, "9"],
  [26, "7"],
  [28, "8"],
  [29, "0"],
  [31, "O"],
  [32, "U"],
  [34, "I"],
  [35, "P"],
  [36, "Enter"],
  [37, "L"],
  [38, "J"],
  [40, "K"],
  [41, ";"],
  [43, ","],
  [44, "/"],
  [45, "N"],
  [46, "M"],
  [47, "."],
  [49, "Space"],
  [76, "Enter"],
  [122, "F1"],
  [120, "F2"],
  [99, "F3"],
  [118, "F4"],
  [96, "F5"],
  [97, "F6"],
  [98, "F7"],
  [100, "F8"],
  [101, "F9"],
  [109, "F10"],
  [103, "F11"],
  [111, "F12"],
];

describe("mac key codes and keyboard layout", () => {
  it("maps every key code in the Hyper layout including KeypadEnter", () => {
    for (const [code, expected] of EXPECTED_KEY_CODES) {
      expect(macKeyCodeToLabel(code)).toBe(expected);
    }
    expect(macKeyCodeToLabel(999)).toBeUndefined();
    expect(macKeyCodeToLabel(-1)).toBeUndefined();
  });

  it("keeps KEYBOARD_ROWS duplicate-free and fully covered by MAC_KEY_CODES", () => {
    const flattened = KEYBOARD_ROWS.flatMap((row) => row.keys);
    expect(flattened.length).toBe(PHYSICAL_KEYS.size);

    const mappedKeys = new Set(EXPECTED_KEY_CODES.map(([, key]) => key));
    expect(mappedKeys).toEqual(PHYSICAL_KEYS);
  });

  it("normalizes aliases, case, and whitespace without accepting invalid or prototype keys", () => {
    expect(normalizeKey("。")).toBe(".");
    expect(normalizeKey("；")).toBe(";");
    expect(normalizeKey("，")).toBe(",");
    expect(normalizeKey("／")).toBe("/");
    expect(normalizeKey("enter")).toBe("Enter");
    expect(normalizeKey(" RETURN ")).toBe("Enter");
    expect(normalizeKey("spacebar")).toBe("Space");
    expect(normalizeKey("  space  ")).toBe("Space");
    expect(normalizeKey("a")).toBe("A");
    expect(normalizeKey("f12")).toBe("F12");

    expect(normalizeKey("")).toBeUndefined();
    expect(normalizeKey("   ")).toBeUndefined();
    expect(normalizeKey("F0")).toBeUndefined();
    expect(normalizeKey("F13")).toBeUndefined();
    expect(normalizeKey("Escape")).toBeUndefined();
    expect(normalizeKey("constructor")).toBeUndefined();
    expect(normalizeKey("toString")).toBeUndefined();
    expect(normalizeKey("__proto__")).toBeUndefined();
  });

  it("orders keys monotonically across rows and places unknown keys last", () => {
    const orderedSample = ["F1", "F12", "1", "0", "Q", "P", "A", ";", "Enter", "Z", "/", "Space"];
    for (let index = 1; index < orderedSample.length; index++) {
      expect(keyOrder(orderedSample[index - 1]!)).toBeLessThan(keyOrder(orderedSample[index]!));
    }
    expect(keyOrder("Unknown")).toBe(Number.MAX_SAFE_INTEGER);
    expect(keyOrder("Space")).toBeLessThan(keyOrder("Unknown"));
  });
});
