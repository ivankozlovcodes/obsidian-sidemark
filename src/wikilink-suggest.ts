import { type App, prepareFuzzySearch, type TFile } from "obsidian";

export type WikilinkTrigger =
  | { kind: "file"; start: number; caret: number; query: string }
  | { kind: "heading"; start: number; caret: number; noteQuery: string; headingQuery: string };

export interface WikilinkSuggestion {
  kind: "file" | "heading";
  file: TFile;
  heading?: string;
  alias?: string | null;
  title: string;
  note: string;
}

const MAX_SUGGESTIONS = 15;

let activeSuggestCleanup: (() => void) | null = null;

export function closeActiveSuggest(): void {
  if (activeSuggestCleanup) {
    activeSuggestCleanup();
    activeSuggestCleanup = null;
  }
}

/** Detects an active unclosed `[[...` or `[[note#...` wikilink token ending at `caret`. */
export function parseWikilinkTrigger(value: string, caret: number): WikilinkTrigger | null {
  const lineStart = value.lastIndexOf("\n", caret - 1) + 1;
  const linePrefix = value.slice(lineStart, caret);
  const openIdx = linePrefix.lastIndexOf("[[");
  if (openIdx === -1) return null;
  const raw = linePrefix.slice(openIdx + 2);
  if (raw.includes("]]") || raw.includes("|") || raw.includes("[")) return null;
  const start = lineStart + openIdx;
  const hashIdx = raw.indexOf("#");
  if (hashIdx !== -1) {
    return {
      kind: "heading",
      start,
      caret,
      noteQuery: raw.slice(0, hashIdx),
      headingQuery: raw.slice(hashIdx + 1),
    };
  }
  return { kind: "file", start, caret, query: raw };
}

/** Checks whether `path` matches Obsidian's `userIgnoreFilters` entries (prefix or `/regex/`). */
export function isIgnoredPath(path: string, filters: unknown): boolean {
  if (!Array.isArray(filters) || filters.length === 0) return false;
  for (const f of filters) {
    if (typeof f !== "string" || !f) continue;
    if (f.startsWith("/") && f.endsWith("/") && f.length > 2) {
      try {
        if (new RegExp(f.slice(1, -1)).test(path)) return true;
      } catch {
        // Ignore malformed user regex filters.
      }
    } else if (path.startsWith(f) || path.includes("/" + f)) {
      return true;
    }
  }
  return false;
}

type VaultWithConfig = App["vault"] & { getConfig?: (key: string) => unknown };

export function collectWikilinkSuggestions(app: App, sourcePath: string, trigger: WikilinkTrigger): WikilinkSuggestion[] {
  const vault = app.vault as VaultWithConfig;
  const ignoreFilters = typeof vault.getConfig === "function" ? vault.getConfig("userIgnoreFilters") : [];

  if (trigger.kind === "heading") {
    const noteQ = trigger.noteQuery.trim();
    const target =
      noteQ === ""
        ? (app.vault.getAbstractFileByPath(sourcePath) as TFile | null)
        : app.metadataCache.getFirstLinkpathDest(noteQ, sourcePath) ??
          app.vault
            .getMarkdownFiles()
            .find(
              (f) =>
                f.basename.toLowerCase() === noteQ.toLowerCase() ||
                f.path.replace(/\.md$/, "").toLowerCase() === noteQ.toLowerCase()
            ) ??
          null;
    if (!target || !("extension" in target)) return [];
    const headings = app.metadataCache.getFileCache(target)?.headings ?? [];
    const q = trigger.headingQuery.trim();
    const fuzzy = q ? prepareFuzzySearch(q) : null;
    const scored: { score: number; heading: string; level: number; file: TFile }[] = [];
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i];
      if (!fuzzy) {
        scored.push({ score: -i, heading: h.heading, level: h.level, file: target });
      } else {
        const m = fuzzy(h.heading);
        if (m) scored.push({ score: m.score, heading: h.heading, level: h.level, file: target });
      }
    }
    if (fuzzy) scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, MAX_SUGGESTIONS).map((s) => ({
      kind: "heading",
      file: s.file,
      heading: s.heading,
      title: s.heading,
      note: `H${s.level} · ${s.file.path.replace(/\.md$/, "")}`,
    }));
  }

  const files = app.vault.getMarkdownFiles();
  const q = trigger.query.trim();
  if (!q) {
    return files
      .filter((f) => !isIgnoredPath(f.path, ignoreFilters))
      .sort((a, b) => (b.stat?.mtime ?? 0) - (a.stat?.mtime ?? 0))
      .slice(0, MAX_SUGGESTIONS)
      .map((f) => ({
        kind: "file",
        file: f,
        alias: null,
        title: f.basename,
        note: f.parent?.path ?? "",
      }));
  }

  const fuzzy = prepareFuzzySearch(q);
  const scored: { score: number; file: TFile; alias: string | null }[] = [];
  for (const f of files) {
    const noExt = f.path.replace(/\.md$/, "");
    let best: number | null = null;
    let matchedAlias: string | null = null;
    const mBase = fuzzy(f.basename);
    if (mBase) best = mBase.score + 0.5;
    const mPath = fuzzy(noExt);
    if (mPath && (best === null || mPath.score > best)) best = mPath.score;
    const fm = app.metadataCache.getFileCache(f)?.frontmatter as Record<string, unknown> | undefined;
    const rawAliases = fm?.aliases ?? fm?.alias;
    const aliases = Array.isArray(rawAliases) ? rawAliases : typeof rawAliases === "string" ? [rawAliases] : [];
    for (const a of aliases) {
      if (typeof a !== "string" || !a) continue;
      const ma = fuzzy(a);
      if (ma && (best === null || ma.score + 0.25 > best)) {
        best = ma.score + 0.25;
        matchedAlias = a;
      }
    }
    if (best === null) continue;
    if (isIgnoredPath(f.path, ignoreFilters)) best -= 10;
    scored.push({ score: best, file: f, alias: matchedAlias });
  }
  scored.sort((a, b) => b.score - a.score || (b.file.stat?.mtime ?? 0) - (a.file.stat?.mtime ?? 0));
  return scored.slice(0, MAX_SUGGESTIONS).map((s) => ({
    kind: "file",
    file: s.file,
    alias: s.alias,
    title: s.alias ? `${s.alias} ↪ ${s.file.basename}` : s.file.basename,
    note: s.file.parent?.path ?? "",
  }));
}

export function formatWikilink(app: App, sourcePath: string, item: WikilinkSuggestion): string {
  const subpath = item.kind === "heading" && item.heading ? `#${item.heading}` : "";
  const alias = item.alias || undefined;
  let generated = "";
  try {
    generated = app.fileManager.generateMarkdownLink(item.file, sourcePath, subpath, alias);
  } catch {
    // Fallback below.
  }
  if (generated && generated.startsWith("[[") && generated.endsWith("]]")) {
    return generated;
  }
  const target = item.file.path.replace(/\.md$/, "");
  return `[[${target}${subpath}${alias ? "|" + alias : ""}]]`;
}

/**
 * Attaches public-API `[[` and `#heading` wikilink autocomplete to a sidebar
 * textarea without interfering with Enter-to-submit or Escape-to-cancel.
 */
export function attachWikilinkSuggest(app: App, box: HTMLTextAreaElement, sourcePath: string): void {
  let popup: HTMLDivElement | null = null;
  let items: WikilinkSuggestion[] = [];
  let selected = 0;
  let activeTrigger: WikilinkTrigger | null = null;

  const close = (): void => {
    if (popup) {
      popup.remove();
      popup = null;
    }
    items = [];
    selected = 0;
    activeTrigger = null;
    if (activeSuggestCleanup === close) activeSuggestCleanup = null;
  };

  const positionPopup = (): void => {
    if (!popup || !box.isConnected) return;
    const rect = box.getBoundingClientRect();
    const doc = box.ownerDocument;
    const winW = doc.defaultView ? doc.defaultView.innerWidth : window.innerWidth;
    const winH = doc.defaultView ? doc.defaultView.innerHeight : window.innerHeight;
    const width = Math.min(Math.max(rect.width, 280), Math.max(280, winW - 16));
    let left = rect.left;
    if (left + width > winW - 8) left = Math.max(8, winW - width - 8);
    popup.style.width = `${width}px`;
    popup.style.left = `${left}px`;
    const spaceBelow = winH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    if (spaceBelow >= 200 || spaceBelow >= spaceAbove) {
      popup.style.top = `${rect.bottom + 4}px`;
      popup.style.bottom = "";
      popup.style.maxHeight = `${Math.max(140, Math.min(280, spaceBelow))}px`;
    } else {
      popup.style.top = "";
      popup.style.bottom = `${winH - rect.top + 4}px`;
      popup.style.maxHeight = `${Math.max(140, Math.min(280, spaceAbove))}px`;
    }
  };

  const applySelection = (item: WikilinkSuggestion): void => {
    if (!activeTrigger) return;
    const link = formatWikilink(app, sourcePath, item);
    const val = box.value;
    const afterStart = val.slice(activeTrigger.caret).startsWith("]]")
      ? activeTrigger.caret + 2
      : activeTrigger.caret;
    const nextVal = val.slice(0, activeTrigger.start) + link + val.slice(afterStart);
    const nextCaret = activeTrigger.start + link.length;
    box.value = nextVal;
    box.setSelectionRange(nextCaret, nextCaret);
    close();
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
  };

  const renderPopup = (): void => {
    if (!items.length || !box.isConnected) {
      close();
      return;
    }
    if (activeSuggestCleanup && activeSuggestCleanup !== close) activeSuggestCleanup();
    activeSuggestCleanup = close;
    if (!popup) {
      popup = box.ownerDocument.body.createDiv({ cls: "suggestion-container sm-wikilink-suggest" });
    }
    popup.empty();
    const list = popup.createDiv({ cls: "suggestion" });
    items.forEach((item, idx) => {
      const row = list.createDiv({
        cls: idx === selected ? "suggestion-item mod-complex is-selected" : "suggestion-item mod-complex",
      });
      const content = row.createDiv({ cls: "suggestion-content" });
      content.createDiv({ cls: "suggestion-title", text: item.title });
      if (item.note) content.createDiv({ cls: "suggestion-note", text: item.note });
      row.addEventListener("mouseenter", () => {
        selected = idx;
        Array.from(list.children).forEach((el, i) => el.classList.toggle("is-selected", i === selected));
      });
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        applySelection(item);
      });
    });
    positionPopup();
    const selEl = list.children[selected];
    if (selEl && typeof selEl.scrollIntoView === "function") selEl.scrollIntoView({ block: "nearest" });
  };

  const refresh = (): void => {
    if (!box.isConnected) {
      close();
      return;
    }
    const caret = box.selectionStart ?? box.value.length;
    const trigger = parseWikilinkTrigger(box.value, caret);
    if (!trigger) {
      close();
      return;
    }
    activeTrigger = trigger;
    items = collectWikilinkSuggestions(app, sourcePath, trigger);
    selected = 0;
    renderPopup();
  };

  box.addEventListener("input", refresh);
  box.addEventListener("click", refresh);
  box.addEventListener("keyup", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") refresh();
  });
  box.addEventListener("blur", () => {
    window.setTimeout(() => {
      if (box.ownerDocument.activeElement !== box) close();
    }, 120);
  });
  box.addEventListener(
    "keydown",
    (e) => {
      if (!popup || !items.length) return;
      if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        selected = (selected + 1) % items.length;
        renderPopup();
      } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        selected = (selected - 1 + items.length) % items.length;
        renderPopup();
      } else if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        e.stopImmediatePropagation();
        applySelection(items[selected]);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
      }
    },
    true
  );
}
