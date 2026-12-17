import { StateField } from "@codemirror/state";

/** Minimal stand-ins for the parts of the Obsidian API that load in unit tests. */
export interface MockFileInfo {
  file: { path: string; extension: string } | null;
  /** Stands in for the Obsidian `Editor`; only its identity matters in tests. */
  editor?: object;
}

export const editorInfoField = StateField.define<MockFileInfo>({
  create: () => ({ file: null }),
  update: (value) => value,
});

export const Platform = { isDesktop: false, isDesktopApp: false, isMobile: false };

export class Notice {
  constructor(readonly message: string) {}
}

export class PluginSettingTab {
  constructor(
    readonly app: unknown,
    readonly plugin: unknown
  ) {}

  refreshDomState(): void {}
}

export function prepareFuzzySearch(query: string): (text: string) => { score: number; matches: [number, number][] } | null {
  const needle = query.toLowerCase();
  return (text: string) => {
    const hay = text.toLowerCase();
    const idx = hay.indexOf(needle);
    if (idx !== -1) {
      // Exact prefix / substring matches score higher than scattered subsequence matches.
      return { score: idx === 0 ? 0 : -idx * 0.01, matches: [[idx, idx + needle.length]] };
    }
    let qi = 0;
    let first = -1;
    for (let i = 0; i < hay.length && qi < needle.length; i++) {
      if (hay[i] === needle[qi]) {
        if (first === -1) first = i;
        qi++;
      }
    }
    if (qi < needle.length) return null;
    return { score: -1 - first * 0.01, matches: [] };
  };
}
