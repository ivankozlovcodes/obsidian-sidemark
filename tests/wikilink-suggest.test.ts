import type { App, TFile } from "obsidian";
import { describe, expect, it } from "vitest";
import {
  collectWikilinkSuggestions,
  formatWikilink,
  isIgnoredPath,
  parseWikilinkTrigger,
} from "../src/wikilink-suggest";

function mockFile(path: string, mtime = 100): TFile {
  const parts = path.split("/");
  const name = parts[parts.length - 1];
  const basename = name.replace(/\.md$/, "");
  const parentPath = parts.slice(0, -1).join("/");
  return {
    path,
    name,
    basename,
    extension: "md",
    stat: { mtime, ctime: mtime, size: 10 },
    parent: { path: parentPath },
  } as unknown as TFile;
}

function mockApp(options: {
  files: TFile[];
  ignoreFilters?: string[];
  aliases?: Record<string, string[]>;
  headings?: Record<string, { heading: string; level: number }[]>;
  linkFormat?: "absolute" | "shortest";
}): App {
  const byPath = new Map(options.files.map((f) => [f.path, f]));
  return {
    vault: {
      getMarkdownFiles: () => options.files,
      getAbstractFileByPath: (p: string) => byPath.get(p) ?? null,
      getConfig: (key: string) => (key === "userIgnoreFilters" ? (options.ignoreFilters ?? []) : undefined),
    },
    metadataCache: {
      getFirstLinkpathDest: (linkpath: string) =>
        options.files.find((f) => f.basename === linkpath || f.path.replace(/\.md$/, "") === linkpath) ?? null,
      getFileCache: (file: TFile) => ({
        frontmatter: options.aliases?.[file.path] ? { aliases: options.aliases[file.path] } : undefined,
        headings: options.headings?.[file.path] ?? [],
      }),
    },
    fileManager: {
      generateMarkdownLink: (file: TFile, _source: string, subpath?: string, alias?: string) => {
        const target = options.linkFormat === "shortest" ? file.basename : file.path.replace(/\.md$/, "");
        return `[[${target}${subpath ?? ""}${alias ? "|" + alias : ""}]]`;
      },
    },
  } as unknown as App;
}

describe("parseWikilinkTrigger", () => {
  it("detects unclosed file triggers at the caret", () => {
    expect(parseWikilinkTrigger("See [[proj", 10)).toEqual({ kind: "file", start: 4, caret: 10, query: "proj" });
    expect(parseWikilinkTrigger("[[", 2)).toEqual({ kind: "file", start: 0, caret: 2, query: "" });
  });

  it("detects heading triggers with and without a note prefix", () => {
    expect(parseWikilinkTrigger("Check [[Guide#Com", 17)).toEqual({
      kind: "heading",
      start: 6,
      caret: 17,
      noteQuery: "Guide",
      headingQuery: "Com",
    });
    expect(parseWikilinkTrigger("Jump [[#Sec", 11)).toEqual({
      kind: "heading",
      start: 5,
      caret: 11,
      noteQuery: "",
      headingQuery: "Sec",
    });
  });

  it("returns null for closed links, aliases, nested brackets, or prior lines", () => {
    expect(parseWikilinkTrigger("See [[Done]] next", 17)).toBeNull();
    expect(parseWikilinkTrigger("See [[Done|alias", 16)).toBeNull();
    expect(parseWikilinkTrigger("Line 1 [[\nLine 2", 16)).toBeNull();
  });
});

describe("isIgnoredPath", () => {
  it("matches folder prefixes and regex filters", () => {
    const filters = ["archive/", "/\\.review\\.yaml$/"];
    expect(isIgnoredPath("archive/old.md", filters)).toBe(true);
    expect(isIgnoredPath("sub/archive/old.md", filters)).toBe(true);
    expect(isIgnoredPath("notes/foo.md.review.yaml", filters)).toBe(true);
    expect(isIgnoredPath("notes/active.md", filters)).toBe(false);
  });

  it("ignores malformed regex entries without throwing", () => {
    expect(isIgnoredPath("notes/active.md", ["/[unclosed/"])).toBe(false);
  });
});

describe("collectWikilinkSuggestions and formatWikilink", () => {
  const files = [
    mockFile("notes/Alpha.md", 200),
    mockFile("notes/Beta.md", 300),
    mockFile("ignored/Alpha Archive.md", 500),
  ];
  const app = mockApp({
    files,
    ignoreFilters: ["ignored/"],
    aliases: { "notes/Beta.md": ["Roadmap"] },
    headings: {
      "notes/Alpha.md": [
        { heading: "Overview", level: 1 },
        { heading: "Comments", level: 2 },
      ],
    },
    linkFormat: "absolute",
  });

  it("lists non-ignored recent files when query is empty", () => {
    const items = collectWikilinkSuggestions(app, "notes/Alpha.md", { kind: "file", start: 0, caret: 2, query: "" });
    expect(items.map((i) => i.file.path)).toEqual(["notes/Beta.md", "notes/Alpha.md"]);
  });

  it("demotes ignored files below normal matches and matches aliases", () => {
    const alphaItems = collectWikilinkSuggestions(app, "notes/Beta.md", { kind: "file", start: 0, caret: 7, query: "Alpha" });
    expect(alphaItems[0].file.path).toBe("notes/Alpha.md");
    expect(alphaItems[1].file.path).toBe("ignored/Alpha Archive.md");

    const aliasItems = collectWikilinkSuggestions(app, "notes/Alpha.md", { kind: "file", start: 0, caret: 9, query: "Roadmap" });
    expect(aliasItems).toHaveLength(1);
    expect(aliasItems[0].alias).toBe("Roadmap");
    expect(formatWikilink(app, "notes/Alpha.md", aliasItems[0])).toBe("[[notes/Beta|Roadmap]]");
  });

  it("suggests and formats note headings", () => {
    const items = collectWikilinkSuggestions(app, "notes/Beta.md", {
      kind: "heading",
      start: 0,
      caret: 11,
      noteQuery: "Alpha",
      headingQuery: "Com",
    });
    expect(items).toHaveLength(1);
    expect(items[0].heading).toBe("Comments");
    expect(formatWikilink(app, "notes/Beta.md", items[0])).toBe("[[notes/Alpha#Comments]]");
  });
});
