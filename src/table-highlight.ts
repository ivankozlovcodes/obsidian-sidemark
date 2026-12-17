import type { EditorView } from "@codemirror/view";
import type { HighlightTarget } from "./callout-highlight";
import { countOccurrences, locateVisibleText, splitLines, visibleText, withoutWhitespace, type Line } from "./markdown-text";
import type { TrackedAnchor } from "./tracking";

export { visibleText };

/** How one anchor is drawn: its highlight classes, and replacement text to show after it (suggestions). */
export interface AnchorStyle {
  className: string;
  insert: string | null;
}

/**
 * Live Preview renders tables as widgets that replace the source with a
 * <table>, and CodeMirror doesn't draw mark decorations inside replaced
 * ranges, so highlights would vanish in tables. This module finds the cell an
 * anchor is in and locates the rendered DOM range to highlight.
 * (Adapted from Tandem Comments.)
 */

/** A raw cell: source offsets of the content between two pipes (untrimmed). */
export interface Cell {
  /** 0-based row within the table block (the delimiter row is 1 and has no cells). */
  row: number;
  /** 0-based column. */
  col: number;
  from: number;
  to: number;
}

export interface ParsedTable {
  from: number;
  to: number;
  cells: Cell[];
}

/** A GFM table delimiter row, e.g. `| --- | :--: |`. */
const DELIMITER = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

/**
 * Splits a table row into cell content spans (document offsets). Empty edge
 * segments from enclosing pipes are dropped, so columns count from the first
 * real cell.
 */
function splitRow(line: Line): { from: number; to: number }[] {
  const segments: { start: number; end: number }[] = [];
  let start = 0;
  for (let i = 0; i < line.text.length; i++) {
    if (line.text[i] === "\\") {
      i++; // skip an escaped pipe (\|)
      continue;
    }
    if (line.text[i] === "|") {
      segments.push({ start, end: i });
      start = i + 1;
    }
  }
  segments.push({ start, end: line.text.length });
  // Enclosing pipes produce empty edge segments; drop them.
  if (segments.length > 1 && line.text.slice(segments[0].start, segments[0].end).trim() === "") {
    segments.shift();
  }
  if (segments.length > 1) {
    const last = segments[segments.length - 1];
    if (line.text.slice(last.start, last.end).trim() === "") segments.pop();
  }
  return segments.map((s) => ({ from: line.from + s.start, to: line.from + s.end }));
}

/** Finds every GFM table block in [0, limit). */
export function findTables(text: string, limit: number = text.length): ParsedTable[] {
  const lines = splitLines(text, limit);
  const tables: ParsedTable[] = [];
  for (let i = 0; i < lines.length; i++) {
    const header = lines[i];
    const delim = lines[i + 1];
    if (!delim || !header.text.includes("|") || !DELIMITER.test(delim.text)) continue;
    // GFM requires the header and delimiter to have the same column count,
    // which rules out e.g. a setext heading (`some | text` followed by `---`).
    if (splitRow(header).length !== splitRow(delim).length) continue;

    let end = i; // last line belonging to the block
    for (let j = i + 2; j < lines.length; j++) {
      if (lines[j].text.trim() === "" || !lines[j].text.includes("|")) break;
      end = j;
    }
    if (end < i + 2) end = i; // header + delimiter without a body is still a table

    const cells: Cell[] = [];
    for (let r = i; r <= end; r++) {
      if (r === i + 1) continue; // the delimiter row has no cells
      const rowIndex = r - i;
      splitRow(lines[r]).forEach((span, col) => cells.push({ row: rowIndex, col, ...span }));
    }
    const last = lines[end];
    tables.push({ from: header.from, to: last.from + last.text.length, cells });
    i = end;
  }
  return tables;
}

/**
 * Whether any changed range touches a table. Obsidian reformats edited tables
 * (column alignment, new rows), which makes position mapping unreliable, so
 * anchors lost in such an edit are recovered by their text instead.
 */
export function rangesTouchTable(
  text: string,
  proseLen: number,
  ranges: { from: number; to: number }[],
  tables: ParsedTable[] = findTables(text, proseLen)
): boolean {
  return tables.some((t) => ranges.some((r) => r.from <= t.to && r.to >= t.from));
}

/** The cell whose content span contains `pos`, or null (e.g. on the delimiter row). */
export function locateCell(table: ParsedTable, pos: number): Cell | null {
  for (const c of table.cells) {
    if (pos >= c.from && pos < c.to) return c;
  }
  return null;
}

/** The rendered <table> whose source position falls inside the table block. */
function findDomTable(view: EditorView, table: ParsedTable, tables: HTMLTableElement[]): HTMLTableElement | null {
  for (const el of tables) {
    let pos: number;
    try {
      pos = view.posAtDOM(el);
    } catch {
      continue;
    }
    if (pos >= table.from && pos <= table.to) return el;
  }
  return null;
}

/** The rendered cell for a source (row, col): row 0 is the header, row >= 2 is body row row-2. */
function domCell(domTable: HTMLTableElement, cell: Cell): HTMLTableCellElement | null {
  if (cell.row === 0) {
    const headerRow = domTable.tHead?.rows[0] ?? domTable.rows[0];
    return headerRow?.cells[cell.col] ?? null;
  }
  const body = domTable.tBodies[0];
  return body?.rows[cell.row - 2]?.cells[cell.col] ?? null;
}

/**
 * Locates anchor [from, to) inside a rendered table cell, returning the element
 * from `cellOf` and the character range within its `textContent`.
 */
export function locateInTable<T extends { textContent: string | null }>(
  text: string,
  tables: ParsedTable[],
  from: number,
  to: number,
  cellOf: (table: ParsedTable, cell: Cell) => T | null
): { root: T; start: number; end: number } | null {
  const table = tables.find((t) => from >= t.from && to <= t.to);
  if (!table) return null;
  const cell = locateCell(table, from);
  if (!cell) return null;
  const visible = withoutWhitespace(visibleText(text.slice(from, to))).text;
  if (!visible) return null;
  const root = cellOf(table, cell);
  if (!root) return null;
  const before = withoutWhitespace(visibleText(text.slice(cell.from, from))).text;
  const span = locateVisibleText(root.textContent ?? "", visible, countOccurrences(before, visible));
  return span && { root, ...span };
}

/** Locates where inside a rendered <table> DOM an anchor should be highlighted. */
export function locateTableHighlight(
  view: EditorView,
  anchor: TrackedAnchor,
  text: string,
  tables: ParsedTable[],
  domTables: HTMLTableElement[]
): HighlightTarget | null {
  return locateInTable(text, tables, anchor.from, anchor.to, (table, cell) => {
    const domTable = findDomTable(view, table, domTables);
    return domTable && domCell(domTable, cell);
  });
}
