import type { EditorView } from "@codemirror/view";
import { findCallouts, locateCalloutHighlight, type ParsedCallout } from "./callout-highlight";
import { type AnchorStyle, findTables, locateTableHighlight, type ParsedTable } from "./table-highlight";
import type { TrackedAnchor } from "./tracking";

/**
 * Draws Sidemark highlights and inline suggestion inserts directly inside
 * Live Preview table and callout widgets, where CodeMirror mark decorations
 * are replaced by rendered DOM.
 */

function wrapRange(
  root: HTMLElement,
  start: number,
  len: number,
  id: string,
  style: AnchorStyle,
  onClick: (id: string) => void
): boolean {
  const doc = root.ownerDocument;
  const end = start + len;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const targets: { node: Text; s: number; e: number }[] = [];
  let pos = 0;
  let n: Node | null;
  while ((n = walker.nextNode())) {
    const node = n as Text;
    const nodeLen = node.nodeValue?.length ?? 0;
    const nodeStart = pos;
    const nodeEnd = pos + nodeLen;
    const blockGap = /^\s*\n\s*$/.test(node.nodeValue ?? "");
    if (nodeEnd > start && nodeStart < end && !blockGap) {
      targets.push({ node, s: Math.max(0, start - nodeStart), e: Math.min(nodeLen, end - nodeStart) });
    }
    pos = nodeEnd;
    if (pos >= end) break;
  }
  if (targets.length === 0) return false;
  const makeSpan = (className: string): HTMLSpanElement => {
    const span = doc.createElement("span");
    span.className = className;
    span.dataset.smId = id;
    span.dataset.smWidget = "1";
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    span.addEventListener("pointerdown", (e) => {
      swallow(e);
      onClick(id);
    });
    span.addEventListener("mousedown", swallow);
    span.addEventListener("click", swallow);
    return span;
  };
  let last: HTMLSpanElement | null = null;
  for (const t of targets) {
    const range = doc.createRange();
    range.setStart(t.node, t.s);
    range.setEnd(t.node, t.e);
    const span = makeSpan(style.className);
    try {
      range.surroundContents(span);
    } catch {
      return false;
    }
    last = span;
  }
  if (last && style.insert) {
    const insert = makeSpan("sm-suggestion-insert");
    insert.textContent = style.insert;
    last.after(insert);
  }
  return true;
}

interface HighlightSnapshot {
  signature: string;
  widgets: HTMLElement[];
  contents: string[];
  spans: Element[];
}

const highlightedViews = new WeakMap<EditorView, HighlightSnapshot>();

const INJECTED_HIGHLIGHTS = "span.sm-highlight[data-sm-widget]";
const INJECTED_INSERTS = "span.sm-suggestion-insert[data-sm-widget]";

export function clearWidgetHighlights(view: EditorView): void {
  highlightedViews.delete(view);
  view.contentDOM.querySelectorAll<HTMLElement>(INJECTED_INSERTS).forEach((span) => span.remove());
  view.contentDOM.querySelectorAll<HTMLElement>(INJECTED_HIGHLIGHTS).forEach((span) => {
    const parent = span.parentNode;
    if (!parent) return;
    while (span.firstChild) parent.insertBefore(span.firstChild, span);
    parent.removeChild(span);
    parent.normalize();
  });
}

export function highlightSignature(
  anchors: TrackedAnchor[],
  text: string,
  tables: ParsedTable[],
  callouts: ParsedCallout[],
  styleOf: (anchor: TrackedAnchor) => AnchorStyle
): string {
  const blocks: { from: number; to: number }[] = [...tables, ...callouts];
  return JSON.stringify(
    anchors.flatMap((a) => {
      const i = blocks.findIndex((b) => a.from >= b.from && a.to <= b.to);
      if (i < 0) return [];
      const st = styleOf(a);
      return [[a.id, i, a.from - blocks[i].from, text.slice(a.from, a.to), st.className, st.insert]];
    })
  );
}

export function applyWidgetHighlights(
  view: EditorView,
  anchors: TrackedAnchor[],
  text: string,
  proseLen: number,
  onClick: (id: string) => void,
  styleOf: (anchor: TrackedAnchor) => AnchorStyle = () => ({ className: "sm-highlight", insert: null }),
  tables: ParsedTable[] = findTables(text, proseLen),
  callouts: ParsedCallout[] = findCallouts(text, proseLen)
): void {
  const domTables = Array.from(view.contentDOM.querySelectorAll<HTMLTableElement>("table"));
  const domCallouts = Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".cm-callout"));
  const widgets: HTMLElement[] = [...domTables, ...domCallouts];
  const signature = highlightSignature(anchors, text, tables, callouts, styleOf);
  const previous = highlightedViews.get(view);
  const spans = Array.from(view.contentDOM.querySelectorAll(`${INJECTED_HIGHLIGHTS}, ${INJECTED_INSERTS}`));
  if (
    previous &&
    previous.signature === signature &&
    previous.widgets.length === widgets.length &&
    widgets.every((widget, i) => widget === previous.widgets[i] && widget.innerHTML === previous.contents[i]) &&
    spans.length === previous.spans.length &&
    spans.every((span, i) => span === previous.spans[i])
  ) {
    return;
  }
  clearWidgetHighlights(view);
  if (tables.length === 0 && callouts.length === 0) return;
  for (const a of anchors) {
    try {
      const target =
        locateCalloutHighlight(view, a, text, callouts, domCallouts) ??
        locateTableHighlight(view, a, text, tables, domTables);
      if (target) wrapRange(target.root, target.start, target.end - target.start, a.id, styleOf(a), onClick);
    } catch {
      // Skip individual malformed targets without blocking remaining highlights.
    }
  }
  highlightedViews.set(view, {
    signature,
    widgets,
    contents: widgets.map((widget) => widget.innerHTML),
    spans: Array.from(view.contentDOM.querySelectorAll(`${INJECTED_HIGHLIGHTS}, ${INJECTED_INSERTS}`)),
  });
}
