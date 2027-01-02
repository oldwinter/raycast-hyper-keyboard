import path from "node:path";
import { Action, ActionPanel, Color, Icon, Image, Keyboard, List, openExtensionPreferences } from "@raycast/api";
import { useState } from "react";
import { KEYBOARD_ROWS } from "../layout";
import { descriptionLines } from "../lib/description";
import { browseEmptyState } from "../lib/empty-state";
import { isAbsoluteAppBundle } from "../lib/files";
import type { Preferences, ShortcutAssignment, ShortcutMap } from "../types";

interface ShortcutBrowserProps {
  shortcutMap: ShortcutMap;
  preferences: Preferences;
  isLoading?: boolean;
  onRefresh?: () => void;
}

function escapeMarkdownText(value: string): string {
  return value.replace(/[\\`*_{}[\]()#+\-!<>]/g, "\\$&");
}

function sourceLabel(source: ShortcutAssignment["source"]): string {
  switch (source) {
    case "raycast":
      return "Raycast";
    case "canvas":
      return "Canvas";
    case "custom":
      return "Custom";
    default: {
      const _exhaustive: never = source;
      return _exhaustive;
    }
  }
}

function sourceColor(source: ShortcutAssignment["source"]): Color {
  switch (source) {
    case "raycast":
      return Color.Blue;
    case "canvas":
      return Color.Purple;
    case "custom":
      return Color.Green;
    default: {
      const _exhaustive: never = source;
      return _exhaustive;
    }
  }
}

function imageLike(assignment: ShortcutAssignment | undefined): Image.ImageLike {
  const icon = assignment?.icon;
  if (!icon) return Icon.Keyboard;
  switch (icon.kind) {
    case "app":
      return isAbsoluteAppBundle(icon.value) ? { fileIcon: icon.value } : Icon.Keyboard;
    case "emoji":
      return icon.value;
    case "file":
    case "url":
      return { source: icon.value, fallback: Icon.Keyboard };
    default: {
      const _exhaustive: never = icon;
      return _exhaustive;
    }
  }
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function shortcutMarkdown(key: string, assignments: ShortcutAssignment[]): string {
  if (assignments.length === 0) return `# Hyper + ${escapeMarkdownText(key)}\n\nNo shortcut is assigned to this key.`;
  return assignments
    .map((assignment, index) => {
      const notes = descriptionLines(assignment.title, assignment.description)
        .map((line) => escapeMarkdownText(line))
        .join("\n\n");
      const sourceMeta =
        assignments.length > 1
          ? `\n\n_Source: ${sourceLabel(assignment.source)}${assignment.commandId ? ` · \`${assignment.commandId.replace(/`/g, "\\`")}\`` : ""}_`
          : "";
      return `${index === 0 ? `# Hyper + ${escapeMarkdownText(key)}` : "---"}\n\n## ${escapeMarkdownText(assignment.title)}${sourceMeta}\n\n${notes || "No additional notes."}`;
    })
    .join("\n\n");
}

function ShortcutActions({
  keyLabel,
  assignments,
  onRefresh,
}: {
  keyLabel: string;
  assignments: ShortcutAssignment[];
  onRefresh?: () => void;
}) {
  const appAssignments = assignments.filter(
    (assignment): assignment is ShortcutAssignment & { icon: { kind: "app"; value: string } } =>
      assignment.icon?.kind === "app" && isAbsoluteAppBundle(assignment.icon.value),
  );
  const sourcePaths = [...new Set(assignments.map((assignment) => assignment.sourcePath).filter(Boolean))] as string[];

  return (
    <ActionPanel>
      <ActionPanel.Section>
        <Action.CopyToClipboard title="Copy Shortcut" content={`⌃⌥⇧⌘ ${keyLabel}`} icon={Icon.CopyClipboard} />
        {appAssignments.map((assignment, index) => (
          <Action.Open
            key={`${assignment.icon.value}-${index}`}
            title={`Open ${assignment.title}`}
            target={assignment.icon.value}
            icon={imageLike(assignment)}
          />
        ))}
        {sourcePaths.map((sourcePath) => (
          <Action.ShowInFinder
            key={sourcePath}
            title={`Show ${path.basename(sourcePath)} in Finder`}
            path={sourcePath}
          />
        ))}
      </ActionPanel.Section>
      <ActionPanel.Section>
        {onRefresh ? (
          <Action
            title="Refresh Keymap"
            icon={Icon.ArrowClockwise}
            onAction={onRefresh}
            shortcut={Keyboard.Shortcut.Common.Refresh}
          />
        ) : null}
        <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
      </ActionPanel.Section>
    </ActionPanel>
  );
}

export function ShortcutBrowser({ shortcutMap, preferences, isLoading, onRefresh }: ShortcutBrowserProps) {
  const [searchText, setSearchText] = useState("");
  const empty = browseEmptyState(searchText);

  return (
    <List
      isLoading={isLoading}
      isShowingDetail
      filtering={{ keepSectionOrder: true }}
      searchBarPlaceholder="Search a key, app, action, or source…"
      onSearchTextChange={setSearchText}
    >
      <List.EmptyView
        icon={searchText.trim() ? Icon.MagnifyingGlass : Icon.Keyboard}
        title={empty.title}
        description={empty.description}
        actions={
          <ActionPanel>
            <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
            {onRefresh ? (
              <Action
                title="Refresh Keymap"
                icon={Icon.ArrowClockwise}
                onAction={onRefresh}
                shortcut={Keyboard.Shortcut.Common.Refresh}
              />
            ) : null}
          </ActionPanel>
        }
      />
      {shortcutMap.warnings.length > 0 ? (
        <List.Section title="Needs attention" subtitle={pluralize(shortcutMap.warnings.length, "warning")}>
          {shortcutMap.warnings.map((warning, index) => (
            <List.Item
              key={`warning-${index}`}
              icon={{ source: Icon.ExclamationMark, tintColor: Color.Orange }}
              title={warning}
              detail={
                <List.Item.Detail
                  markdown={`## Needs Attention\n\n${escapeMarkdownText(warning)}`}
                  metadata={
                    <List.Item.Detail.Metadata>
                      <List.Item.Detail.Metadata.Label
                        title="Status"
                        text={{ value: "Warning", color: Color.Orange }}
                        icon={Icon.ExclamationMark}
                      />
                    </List.Item.Detail.Metadata>
                  }
                />
              }
              actions={
                <ActionPanel>
                  <Action title="Open Extension Preferences" icon={Icon.Gear} onAction={openExtensionPreferences} />
                  {onRefresh ? (
                    <Action
                      title="Refresh Keymap"
                      icon={Icon.ArrowClockwise}
                      onAction={onRefresh}
                      shortcut={Keyboard.Shortcut.Common.Refresh}
                    />
                  ) : null}
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      ) : null}
      {KEYBOARD_ROWS.map((row) => {
        const visibleKeys = row.keys.filter((key) => preferences.showUnassignedKeys || shortcutMap.keys.has(key));
        if (visibleKeys.length === 0) return null;
        return (
          <List.Section key={row.id} title={row.title} subtitle={pluralize(visibleKeys.length, "key")}>
            {visibleKeys.map((key) => {
              const assignments = shortcutMap.keys.get(key)?.assignments ?? [];
              const primary = assignments[0];
              const sources = [...new Set(assignments.map((assignment) => sourceLabel(assignment.source)))];
              const sourcePaths = [
                ...new Set(assignments.map((assignment) => assignment.sourcePath).filter(Boolean)),
              ] as string[];
              return (
                <List.Item
                  key={key}
                  id={key}
                  icon={imageLike(primary)}
                  title={primary?.title ?? "Unassigned"}
                  subtitle={`Hyper + ${key}`}
                  keywords={[
                    key,
                    ...assignments.flatMap((assignment) => [
                      assignment.title,
                      assignment.description ?? "",
                      assignment.source,
                    ]),
                    ...(assignments.length > 1 ? ["conflict", "冲突"] : []),
                  ]}
                  accessories={[
                    ...(primary
                      ? [{ tag: { value: sourceLabel(primary.source), color: sourceColor(primary.source) } }]
                      : []),
                    ...(assignments.length > 1
                      ? [{ tag: { value: `${assignments.length} assignments`, color: Color.Red } }]
                      : []),
                  ]}
                  detail={
                    <List.Item.Detail
                      markdown={shortcutMarkdown(key, assignments)}
                      metadata={
                        <List.Item.Detail.Metadata>
                          <List.Item.Detail.Metadata.Label title="Shortcut" text={`⌃⌥⇧⌘ ${key}`} icon={Icon.Keyboard} />
                          {sources.length > 0 ? (
                            <List.Item.Detail.Metadata.Label
                              title={sources.length > 1 ? "Sources" : "Source"}
                              text={sources.join(" · ")}
                            />
                          ) : null}
                          {assignments.length > 1 ? (
                            <List.Item.Detail.Metadata.Label
                              title="Conflict"
                              text={{ value: `${assignments.length} assignments`, color: Color.Red }}
                            />
                          ) : null}
                          {sourcePaths.map((sourcePath, index) => (
                            <List.Item.Detail.Metadata.Label
                              key={sourcePath}
                              title={index === 0 ? "Read from" : ""}
                              text={sourcePath}
                            />
                          ))}
                        </List.Item.Detail.Metadata>
                      }
                    />
                  }
                  actions={<ShortcutActions keyLabel={key} assignments={assignments} onRefresh={onRefresh} />}
                />
              );
            })}
          </List.Section>
        );
      })}
    </List>
  );
}
