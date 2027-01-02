import type { ReactElement, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

const pushedElements: ReactNode[] = [];

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState: <T,>(initial: T) => [initial, vi.fn()] as const,
    useEffect: vi.fn(),
    useCallback: <T,>(fn: T) => fn,
    useMemo: <T,>(factory: () => T) => factory(),
  };
});

const mockUseShortcutMap = vi.fn();
vi.mock("../src/lib/use-shortcut-map", () => ({
  useShortcutMap: (...args: unknown[]) => mockUseShortcutMap(...args),
}));

vi.mock("@raycast/api", () => {
  const tag = (name: string) => {
    const fn = (props: Record<string, unknown>) => ({ type: name, props });
    fn.displayName = name;
    return fn;
  };
  const Action = Object.assign(tag("Action"), {
    CopyToClipboard: tag("Action.CopyToClipboard"),
    Open: tag("Action.Open"),
    ShowInFinder: tag("Action.ShowInFinder"),
  });
  const ActionPanel = Object.assign(tag("ActionPanel"), {
    Section: tag("ActionPanel.Section"),
  });
  const Detail = Object.assign(tag("Detail"), {
    Metadata: Object.assign(tag("Detail.Metadata"), {
      Label: tag("Detail.Metadata.Label"),
      Separator: tag("Detail.Metadata.Separator"),
    }),
  });
  const ListItemDetail = Object.assign(tag("List.Item.Detail"), {
    Metadata: Object.assign(tag("List.Item.Detail.Metadata"), {
      Label: tag("List.Item.Detail.Metadata.Label"),
    }),
  });
  const List = Object.assign(tag("List"), {
    EmptyView: tag("List.EmptyView"),
    Section: tag("List.Section"),
    Item: Object.assign(tag("List.Item"), { Detail: ListItemDetail }),
  });

  return {
    Action,
    ActionPanel,
    Color: { Blue: "blue", Purple: "purple", Green: "green", Orange: "orange", Red: "red" },
    Detail,
    Icon: {
      ArrowClockwise: "refresh",
      ArrowsExpand: "expand",
      CopyClipboard: "copy",
      ExclamationMark: "warn",
      Gear: "gear",
      Keyboard: "kb",
      MagnifyingGlass: "search",
      Minus: "minus",
      Plus: "plus",
    },
    Keyboard: { Shortcut: { Common: { Open: { modifiers: ["cmd"], key: "o" }, Refresh: { modifiers: ["cmd"], key: "r" } } } },
    List,
    environment: { supportPath: "/tmp/support", appearance: "dark" },
    getPreferenceValues: () => ({ readRaycastSnapshots: false, readCanvas: false, showUnassignedKeys: true }),
    openExtensionPreferences: vi.fn(),
    useNavigation: () => ({ push: (el: ReactNode) => pushedElements.push(el) }),
  };
});

import BrowseHyperShortcuts from "../src/browse-hyper-shortcuts";
import { ShortcutBrowser, shortcutMarkdown } from "../src/components/shortcut-browser";
import ShowHyperKeyboard from "../src/show-hyper-keyboard";
import type { ShortcutMap } from "../src/types";

function collectElements(node: unknown, predicate: (el: ReactElement<Record<string, unknown>>) => boolean): Array<ReactElement<Record<string, unknown>>> {
  const results: Array<ReactElement<Record<string, unknown>>> = [];
  const visit = (current: unknown): void => {
    if (!current) return;
    if (Array.isArray(current)) {
      current.forEach(visit);
      return;
    }
    if (typeof current === "object" && "type" in current && "props" in current) {
      const element = current as ReactElement<Record<string, unknown>>;
      if (predicate(element)) results.push(element);
      const props = element.props;
      if (props) {
        visit(props.children);
        visit(props.actions);
        visit(props.detail);
      }
    }
  };
  visit(node);
  return results;
}

function elementName(element: ReactElement): string {
  if (typeof element.type === "string") return element.type;
  return (element.type as { displayName?: string; name?: string }).displayName ?? (element.type as { name?: string }).name ?? "";
}

describe("ShortcutBrowser and ShowHyperKeyboard UX invariants", () => {
  it("renders conflict provenance and escapes Markdown/HTML in shortcutMarkdown", () => {
    expect(shortcutMarkdown("Q", [])).toBe("# Hyper + Q\n\nNo shortcut is assigned to this key.");

    const md = shortcutMarkdown("Q", [
      {
        key: "Q",
        title: "Quicklink",
        description: "Open <url> with _notes_",
        source: "raycast",
        commandId: "c:r:quicklinks::-::one",
      },
      {
        key: "Q",
        title: "Quicklink",
        description: "Second link",
        source: "raycast",
        commandId: "c:r:quicklinks::-::two",
      },
    ]);

    expect(md).toContain("c:r:quicklinks::-::one");
    expect(md).toContain("c:r:quicklinks::-::two");
    expect(md).toContain("\\<url\\>");
    expect(md).toContain("\\_notes\\_");
    expect(md).toContain("---");
  });

  it("enables Raycast native filtering, provides EmptyView actions, and attaches detail panes to warnings", () => {
    const map: ShortcutMap = {
      keys: new Map([
        [
          "A",
          {
            key: "A",
            assignments: [
              {
                key: "A",
                title: "Arc",
                source: "raycast",
                sourcePath: "/tmp/snap.json",
                icon: { kind: "app", value: "/Applications/Arc.app" },
              },
              {
                key: "A",
                title: "Cubox",
                source: "custom",
                sourcePath: "/tmp/custom.json",
                icon: { kind: "app", value: "/Applications/Cubox.app" },
              },
            ],
          },
        ],
      ]),
      sourceFiles: ["/tmp/snap.json", "/tmp/custom.json"],
      warnings: ["Canvas file not found: /tmp/a_b.canvas. Check the Canvas path in Extension Preferences."],
      loadedAt: new Date("2026-08-31T00:00:00Z"),
    };

    const refresh = vi.fn();
    const tree = ShortcutBrowser({
      shortcutMap: map,
      preferences: { readRaycastSnapshots: true, readCanvas: false, showUnassignedKeys: false },
      onRefresh: refresh,
    }) as ReactElement<Record<string, unknown>>;

    // P1: native filtering must stay enabled even with onSearchTextChange.
    expect(tree.props.filtering).toEqual({ keepSectionOrder: true });

    // P1: EmptyView must expose recovery actions.
    const emptyViews = collectElements(tree, (el) => elementName(el) === "List.EmptyView");
    expect(emptyViews).toHaveLength(1);
    const emptyActions = collectElements(emptyViews[0]?.props.actions, (el) => elementName(el) === "Action");
    expect(emptyActions.map((el) => el.props.title)).toEqual(["Open Extension Preferences", "Refresh Keymap"]);

    // P2: Warning item must have a Detail pane so full text + next step are visible.
    const warningItems = collectElements(
      tree,
      (el) => elementName(el) === "List.Item" && String(el.props.title).includes("Canvas file not found"),
    );
    expect(warningItems).toHaveLength(1);
    expect(warningItems[0]?.props.detail).toBeDefined();

    // P2: Conflict item uses "2 assignments" (not "2 conflicts") and renders Open actions for both apps.
    const keyItem = collectElements(tree, (el) => elementName(el) === "List.Item" && el.props.id === "A")[0];
    expect(keyItem).toBeDefined();
    expect(JSON.stringify(keyItem?.props.accessories)).toContain("2 assignments");
    expect(JSON.stringify(keyItem?.props.accessories)).not.toContain("2 conflicts");
  });

  it("pushes live BrowseHyperShortcuts from ShowHyperKeyboard, encodes #/? preview paths, and cleans actions on error", () => {
    pushedElements.length = 0;
    const refresh = vi.fn();
    mockUseShortcutMap.mockReturnValue({
      data: { keys: new Map(), sourceFiles: ["/tmp/snap.json"], warnings: [], loadedAt: new Date(1234) },
      previews: {
        overviewPath: "/tmp/dir#1/my?map.png",
        zoomedPaths: ["/tmp/dir#1/left.png", "/tmp/dir#1/right.png"],
      },
      error: undefined,
      isLoading: false,
      refresh,
    });

    const normalTree = ShowHyperKeyboard() as ReactElement<Record<string, unknown>>;
    expect(String(normalTree.props.markdown)).toContain("/tmp/dir%231/my%3Fmap.png?raycast-width=1080&v=1234");
    expect(normalTree.props.metadata).toBeUndefined();

    const browseAction = collectElements(
      normalTree,
      (el) => elementName(el) === "Action" && el.props.title === "Browse Hyper Shortcuts",
    )[0];
    expect(browseAction).toBeDefined();
    (browseAction?.props.onAction as () => void)();
    expect((pushedElements[0] as ReactElement).type).toBe(BrowseHyperShortcuts);

    // Error state must hide stale Zoom/Open/Browse actions and put Refresh + Preferences first.
    mockUseShortcutMap.mockReturnValue({
      data: undefined,
      previews: undefined,
      error: "Disk full",
      isLoading: false,
      refresh,
    });
    const errorTree = ShowHyperKeyboard() as ReactElement<Record<string, unknown>>;
    const errorActions = collectElements(
      errorTree.props.actions,
      (el) => elementName(el) === "Action" || elementName(el).startsWith("Action."),
    );
    expect(errorActions.map((el) => el.props.title)).toEqual(["Refresh Keymap", "Open Extension Preferences"]);
  });
});
