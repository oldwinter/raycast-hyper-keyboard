import {
  Action,
  ActionPanel,
  Detail,
  Icon,
  Keyboard,
  List,
  getPreferenceValues,
  openExtensionPreferences,
} from "@raycast/api";
import { ShortcutBrowser } from "./components/shortcut-browser";
import type { Preferences } from "./types";
import { useShortcutMap } from "./lib/use-shortcut-map";

function escapeErrorLine(error: string): string {
  return error.replace(/\r?\n+/g, " ").replace(/[\\`*_{}[\]()#<>]/g, "\\$&");
}

export default function BrowseHyperShortcuts() {
  const preferences = getPreferenceValues<Preferences>();
  const { data, error, isLoading, refresh } = useShortcutMap();
  if (error) {
    return (
      <Detail
        markdown={`# Unable to load shortcuts\n\n${escapeErrorLine(error)}\n\nCheck your source paths in **Extension Preferences**, then run **Refresh Keymap** below.`}
        actions={
          <ActionPanel>
            <Action
              title="Refresh Keymap"
              icon={Icon.ArrowClockwise}
              onAction={refresh}
              shortcut={Keyboard.Shortcut.Common.Refresh}
            />
            <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
          </ActionPanel>
        }
      />
    );
  }
  if (!data) {
    return <List isLoading={isLoading} searchBarPlaceholder="Search a key, app, action, or source…" />;
  }
  return <ShortcutBrowser shortcutMap={data} preferences={preferences} isLoading={isLoading} onRefresh={refresh} />;
}
