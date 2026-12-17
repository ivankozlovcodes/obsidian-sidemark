import type { EditorView } from "@codemirror/view";
import { countOccurrences, locateVisibleText, splitLines, visibleText, withoutWhitespace } from "./markdown-text";
import type { TrackedAnchor } from "./tracking";

/**
 * Live Preview renders callouts (`> [!type] Title` and subsequent `>` lines)
 * as widgets that swallow CodeMirror mark decorations. This module locates the
 * callout and rendered DOM span for an anchor so highlights appear in Live
 * Preview even when the cursor is outside the callout.
 * (Adapted from Tandem Comments PR #45.)
 */

export interface HighlightTarget {
  root: HTMLElement;
  start: number;
  end: number;
}

export interface ParsedCallout {
  from: number;
  bodyFrom: number;
  to: number;
}

const CALLOUT_START = /^ {0,3}>\s*\[![^\]\s]+\][+-]?/;
const QUOTE_LINE = /^ {0,3}>/;
const LINE_MARKERS = /^ {0,3}(?:>\s?)*\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?|#{1,6}\s+)?/;
const CALLOUT_TYPE = /^\[![^\]\s]+\][+-]?\s*/;

export function findCallouts(text: string, limit: number = text.length): ParsedCallout[] {
  const lines = splitLines(text, limit);
  const callouts: ParsedCallout[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!CALLOUT_START.test(lines[i].text) || (i > 0 && QUOTE_LINE.test(lines[i - 1].text))) continue;
    const header = lines[i];
    while (i + 1 < lines.length && QUOTE_LINE.test(lines[i + 1].text)) i++;
    const to = lines[i].from + lines[i].text.length;
    callouts.push({ from: header.from, bodyFrom: lines[i] === header ? to : header.from + header.text.length + 1, to });
  }
  return callouts;
}

function calloutVisibleText(md: string, atLineStart: boolean, atCalloutStart = false): string {
  const unmarked = md
    .split("\n")
    .map((line, i) => (i === 0 && !atLineStart ? line : line.replace(LINE_MARKERS, "")))
    .join("\n");
  const untyped = atCalloutStart ? unmarked.replace(CALLOUT_TYPE, "") : unmarked;
  return withoutWhitespace(visibleText(untyped)).text;
}

export type CalloutScope = ".callout-content" | ".callout";

function calloutTarget(
  text: string,
  callout: ParsedCallout,
  from: number,
  to: number
): { visible: string; occurrence: number } | null {
  const markerEnd = callout.from + (CALLOUT_START.exec(text.slice(callout.from, callout.to))?.[0].length ?? 0);
  if (from < markerEnd) return null;
  const lineStart = text.lastIndexOf("\n", from - 1) + 1;
  const atLineStart = text.slice(lineStart, from).replace(LINE_MARKERS, "") === "";
  const visible = calloutVisibleText(text.slice(from, to), atLineStart);
  if (!visible) return null;
  const inBody = from >= callout.bodyFrom;
  const before = inBody
    ? calloutVisibleText(text.slice(callout.bodyFrom, from), true)
    : calloutVisibleText(text.slice(callout.from, from), true, true);
  return { visible, occurrence: countOccurrences(before, visible) };
}

export function locateInCallout<T extends { textContent: string | null }>(
  text: string,
  callouts: ParsedCallout[],
  from: number,
  to: number,
  rootOf: (callout: ParsedCallout, scope: CalloutScope) => T | null
): { root: T; start: number; end: number } | null {
  const callout = callouts.find((c) => from >= c.from && to <= c.to);
  if (!callout) return null;
  const root = rootOf(callout, from >= callout.bodyFrom ? ".callout-content" : ".callout");
  if (!root) return null;
  const target = calloutTarget(text, callout, from, to);
  if (!target) return null;
  const span = locateVisibleText(root.textContent ?? "", target.visible, target.occurrence);
  return span && { root, ...span };
}

function findDomCallout(view: EditorView, callout: ParsedCallout, widgets: HTMLElement[]): HTMLElement | null {
  for (const el of widgets) {
    let pos: number;
    try {
      pos = view.posAtDOM(el);
    } catch {
      continue;
    }
    if (pos >= callout.from && pos <= callout.to) return el;
  }
  return null;
}

export function locateCalloutHighlight(
  view: EditorView,
  anchor: TrackedAnchor,
  text: string,
  callouts: ParsedCallout[],
  domCallouts: HTMLElement[]
): HighlightTarget | null {
  return locateInCallout(text, callouts, anchor.from, anchor.to, (callout, scope) =>
    findDomCallout(view, callout, domCallouts)?.querySelector<HTMLElement>(scope) ?? null
  );
}
