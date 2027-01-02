import path from "node:path";
import { Action, ActionPanel, Detail, Icon, Keyboard, openExtensionPreferences, useNavigation } from "@raycast/api";
import { useEffect, useState } from "react";
import BrowseHyperShortcuts from "./browse-hyper-shortcuts";
import { useShortcutMap } from "./lib/use-shortcut-map";

function encodePathForMarkdown(filePath: string): string {
  return filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function formatWarningLine(warning: string): string {
  return warning.replace(/\r?\n+/g, " ").replace(/[\\`*_{}[\]()#<>]/g, "\\$&");
}

export default function ShowHyperKeyboard() {
  const { data, previews, error, isLoading, refresh } = useShortcutMap({ previews: true });
  const { push } = useNavigation();
  const [isZoomed, setIsZoomed] = useState(false);

  useEffect(() => {
    if (!previews || error) setIsZoomed(false);
  }, [previews, error]);

  const version = data?.loadedAt.getTime() ?? 0;
  const activeZoom = Boolean(previews && !error && isZoomed);
  const image =
    previews && !error
      ? activeZoom
        ? previews.zoomedPaths
            .map(
              (previewPath, index) =>
                `![Hyper Keyboard ${index === 0 ? "Left" : "Right"}](${encodePathForMarkdown(previewPath)}?raycast-width=1080&v=${version})`,
            )
            .join("\n\n")
        : `![Hyper Keyboard](${encodePathForMarkdown(previews.overviewPath)}?raycast-width=1080&v=${version})`
      : undefined;
  const warnings = error ? [] : (data?.warnings ?? []);
  const warningMarkdown =
    warnings.length > 0
      ? `\n\n---\n\n### ⚠ Needs attention\n\n${warnings.map((warning) => `- ${formatWarningLine(warning)}`).join("\n")}`
      : "";
  const emptyHintMarkdown =
    !error && data && data.keys.size === 0 && warnings.length === 0
      ? "\n\n---\n\nNo Hyper shortcuts are configured yet. Enable a data source or add a Canvas / Custom JSON file in **Extension Preferences**."
      : "";
  const markdown = error
    ? `# Unable to load Hyper Keyboard\n\n${formatWarningLine(error)}\n\nCheck your source paths in **Extension Preferences**, then run **Refresh Keymap** below.`
    : image
      ? `${image}${warningMarkdown}${emptyHintMarkdown}`
      : isLoading
        ? "# Hyper Keyboard\n\nReading your configured shortcuts…"
        : `# Hyper Keyboard${warningMarkdown}${emptyHintMarkdown}`;

  return (
    <Detail
      navigationTitle={activeZoom ? "Hyper Keyboard · Zoomed" : "Hyper Keyboard"}
      isLoading={isLoading}
      markdown={markdown}
      actions={
        <ActionPanel>
          {error ? (
            <>
              <Action
                title="Refresh Keymap"
                icon={Icon.ArrowClockwise}
                onAction={refresh}
                shortcut={Keyboard.Shortcut.Common.Refresh}
              />
              <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
            </>
          ) : (
            <>
              <ActionPanel.Section>
                {previews ? (
                  <Action
                    title={activeZoom ? "Zoom out" : "Zoom in"}
                    icon={activeZoom ? Icon.Minus : Icon.Plus}
                    onAction={() => setIsZoomed((current) => !current)}
                    shortcut={{ modifiers: ["cmd"], key: activeZoom ? "-" : "=" }}
                  />
                ) : null}
                {data ? (
                  <Action
                    title="Browse Hyper Shortcuts"
                    icon={Icon.MagnifyingGlass}
                    onAction={() => push(<BrowseHyperShortcuts />)}
                  />
                ) : null}
                {previews ? (
                  <Action.Open
                    title="Open Full-Size Keyboard"
                    target={previews.overviewPath}
                    icon={Icon.ArrowsExpand}
                    shortcut={Keyboard.Shortcut.Common.Open}
                  />
                ) : null}
              </ActionPanel.Section>
              <ActionPanel.Section>
                <Action
                  title="Refresh Keymap"
                  icon={Icon.ArrowClockwise}
                  onAction={refresh}
                  shortcut={Keyboard.Shortcut.Common.Refresh}
                />
                {data?.sourceFiles.map((sourceFile) => (
                  <Action.ShowInFinder
                    key={sourceFile}
                    title={`Show ${path.basename(sourceFile)} in Finder`}
                    path={sourceFile}
                  />
                ))}
                <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
              </ActionPanel.Section>
            </>
          )}
        </ActionPanel>
      }
    />
  );
}
