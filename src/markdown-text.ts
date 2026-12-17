/** Shared Markdown text helpers for table and callout Live Preview highlights. */

export interface Line {
  text: string;
  from: number;
}

export function splitLines(text: string, limit: number): Line[] {
  const lines: Line[] = [];
  let from = 0;
  for (const part of text.slice(0, limit).split("\n")) {
    lines.push({ text: part, from });
    from += part.length + 1;
  }
  return lines;
}

/**
 * Visible text of an inline Markdown span with syntax stripped so it matches
 * rendered DOM textContent (e.g. `**Price**` -> `Price`).
 */
export function visibleText(md: string): string {
  return md
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(\*|_)(.+?)\1/g, "$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/==(.+?)==/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

/** Strips all whitespace; `offsets[i]` is the index of the i-th kept character in `s`. */
export function withoutWhitespace(s: string): { text: string; offsets: number[] } {
  let text = "";
  const offsets: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (/\s/.test(s[i])) continue;
    text += s[i];
    offsets.push(i);
  }
  return { text, offsets };
}

export function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  for (let k = haystack.indexOf(needle); k >= 0; k = haystack.indexOf(needle, k + 1)) count++;
  return count;
}

function nthIndexOf(haystack: string, needle: string, n: number): number {
  let k = haystack.indexOf(needle);
  for (let i = 0; i < n && k >= 0; i++) k = haystack.indexOf(needle, k + 1);
  return k;
}

/**
 * Finds the 0-based `occurrence`-th match of `visible` (whitespace-stripped)
 * inside `rendered`, returning character offsets in `rendered`.
 */
export function locateVisibleText(
  rendered: string,
  visible: string,
  occurrence: number
): { start: number; end: number } | null {
  const { text, offsets } = withoutWhitespace(rendered);
  let k = nthIndexOf(text, visible, occurrence);
  if (k < 0) k = text.lastIndexOf(visible);
  if (k < 0) return null;
  return { start: offsets[k], end: offsets[k + visible.length - 1] + 1 };
}
