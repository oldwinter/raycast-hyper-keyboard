export function descriptionLines(title: string, description: string | undefined): string[] {
  if (!description) return [];
  const normalizedTitle = title.toLowerCase().replace(/\s+/g, "");
  return description
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => line.toLowerCase().replace(/\s+/g, "") !== normalizedTitle);
}
