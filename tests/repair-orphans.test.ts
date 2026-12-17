import { describe, expect, it } from "vitest";
import { type OrphanRepairHost, repairOrphanedSidecars } from "../src/repair-orphans";

function sidecarYaml(document: string, quotes: string[]): string {
  const items = quotes
    .map(
      (q, i) => `  - id: c${i + 1}
    author: alice
    timestamp: "2026-01-01T00:00:00Z"
    text: Review note ${i + 1}
    resolved: false
    selected_text: "${q}"`
    )
    .join("\n");
  return `mrsf_version: "1.0"\ndocument: ${document}\ncomments:\n${items}\n`;
}

function memoryHost(initialFiles: Record<string, string>): {
  host: OrphanRepairHost;
  files: Map<string, string>;
  moves: [string, string][];
} {
  const files = new Map(Object.entries(initialFiles));
  const moves: [string, string][] = [];

  const list = async (dir: string) => {
    const prefix = dir ? `${dir}/` : "";
    const directFiles: string[] = [];
    const directFolders = new Set<string>();
    for (const path of files.keys()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash === -1) directFiles.push(path);
      else directFolders.add(prefix + rest.slice(0, slash));
    }
    return { files: directFiles, folders: [...directFolders] };
  };

  const host: OrphanRepairHost = {
    list,
    exists: async (path) => files.has(path),
    read: async (path) => {
      const content = files.get(path);
      if (content === undefined) throw new Error(`Missing ${path}`);
      return content;
    },
    getMarkdownFiles: () =>
      [...files.keys()]
        .filter((p) => p.endsWith(".md") && !p.startsWith("."))
        .map((path) => ({ path, name: path.split("/").pop() ?? path })),
    readNote: async (candidate) => files.get(candidate.path) ?? "",
    moveSidecar: async (oldNotePath, newNotePath) => {
      const from = `${oldNotePath}.review.yaml`;
      const to = `${newNotePath}.review.yaml`;
      if (!files.has(from)) return "none";
      if (files.has(to)) return "conflict";
      const content = files.get(from)!;
      files.delete(from);
      files.set(to, content.replace(`document: ${oldNotePath}`, `document: ${newNotePath}`));
      moves.push([oldNotePath, newNotePath]);
      return "moved";
    },
  };

  return { host, files, moves };
}

describe("repairOrphanedSidecars", () => {
  it("reattaches a sidecar whose note was moved to another folder", async () => {
    const { host, files, moves } = memoryHost({
      "old/Draft.md.review.yaml": sidecarYaml("old/Draft.md", ["unique target passage"]),
      "new/Draft.md": "Body containing unique target passage here.",
    });

    const result = await repairOrphanedSidecars(host);
    expect(result.repaired).toEqual([
      { from: "old/Draft.md.review.yaml", to: "new/Draft.md.review.yaml", note: "new/Draft.md" },
    ]);
    expect(result.ambiguous).toEqual([]);
    expect(result.unmatched).toEqual([]);
    expect(moves).toEqual([["old/Draft.md", "new/Draft.md"]]);
    expect(files.has("new/Draft.md.review.yaml")).toBe(true);
  });

  it("reattaches by root quotes when the note was both moved and renamed", async () => {
    const { host } = memoryHost({
      "old/OldName.md.review.yaml": sidecarYaml("old/OldName.md", ["first exact quote", "second exact quote"]),
      "archive/Renamed.md": "Intro with first exact quote and later second exact quote.",
      "archive/Other.md": "Only has first exact quote.",
    });

    const result = await repairOrphanedSidecars(host);
    expect(result.repaired).toHaveLength(1);
    expect(result.repaired[0].note).toBe("archive/Renamed.md");
  });

  it("skips ambiguous candidates without moving the sidecar", async () => {
    const { host, moves } = memoryHost({
      "old/Copy.md.review.yaml": sidecarYaml("old/Copy.md", ["shared phrase"]),
      "a/Copy.md": "Text with shared phrase.",
      "b/Copy.md": "Another copy with shared phrase.",
    });

    const result = await repairOrphanedSidecars(host);
    expect(result.repaired).toEqual([]);
    expect(result.ambiguous).toEqual(["old/Copy.md.review.yaml"]);
    expect(moves).toEqual([]);
  });

  it("reports unmatched orphans and ignores dot-directories and paired sidecars", async () => {
    const { host } = memoryHost({
      "notes/Paired.md": "Paired body",
      "notes/Paired.md.review.yaml": sidecarYaml("notes/Paired.md", ["Paired body"]),
      "gone/Missing.md.review.yaml": sidecarYaml("gone/Missing.md", ["deleted quote"]),
      ".trash/Old.md.review.yaml": sidecarYaml(".trash/Old.md", ["trashed quote"]),
    });

    const result = await repairOrphanedSidecars(host);
    expect(result.repaired).toEqual([]);
    expect(result.ambiguous).toEqual([]);
    expect(result.unmatched).toEqual(["gone/Missing.md.review.yaml"]);
  });
});
