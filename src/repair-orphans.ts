import { parseSidecarContentLenient } from "@mrsf/cli/browser";
import { notePathFor, sidecarPathFor } from "./sidecar-path";
import type { RenameOutcome } from "./store";

export interface OrphanNoteCandidate {
  path: string;
  name: string;
}

export interface OrphanRepairHost {
  list(dir: string): Promise<{ files: string[]; folders: string[] }>;
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  getMarkdownFiles(): OrphanNoteCandidate[];
  readNote(candidate: OrphanNoteCandidate): Promise<string>;
  moveSidecar(oldNotePath: string, newNotePath: string): Promise<RenameOutcome>;
}

export interface OrphanRepairResult {
  repaired: { from: string; to: string; note: string }[];
  ambiguous: string[];
  unmatched: string[];
}

const SKIP_DIRS = new Set(["node_modules"]);

function shouldSkipDir(path: string): boolean {
  const seg = path.split("/").pop();
  return !seg || seg.startsWith(".") || SKIP_DIRS.has(seg);
}

/**
 * Finds `*.md.review.yaml` sidecars whose paired note no longer exists at the
 * expected path (for example after an out-of-Obsidian file move) and reattaches
 * each one only when a unique candidate Markdown note matches.
 */
export async function repairOrphanedSidecars(host: OrphanRepairHost): Promise<OrphanRepairResult> {
  const sidecars: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let listing: { files: string[]; folders: string[] };
    try {
      listing = await host.list(dir);
    } catch {
      return;
    }
    for (const f of listing.files ?? []) {
      if (f.endsWith(".md.review.yaml")) sidecars.push(f);
    }
    for (const sub of listing.folders ?? []) {
      if (shouldSkipDir(sub)) continue;
      await walk(sub);
    }
  };
  await walk("");

  const orphans: { sidecarPath: string; expectedNotePath: string }[] = [];
  for (const sc of sidecars) {
    const expected = notePathFor(sc);
    if (!expected) continue;
    if (!(await host.exists(expected))) orphans.push({ sidecarPath: sc, expectedNotePath: expected });
  }
  if (orphans.length === 0) return { repaired: [], ambiguous: [], unmatched: [] };

  const mdFiles = host.getMarkdownFiles();
  const repaired: { from: string; to: string; note: string }[] = [];
  const ambiguous: string[] = [];
  const unmatched: string[] = [];

  for (const orph of orphans) {
    const raw = await host.read(orph.sidecarPath);
    const parsed = parseSidecarContentLenient(raw, orph.sidecarPath);
    const comments = parsed?.doc?.comments ?? [];
    const quotes = [
      ...new Set(
        comments
          .filter((c) => !c.reply_to && typeof c.selected_text === "string" && c.selected_text.trim().length > 0)
          .map((c) => c.selected_text as string)
      ),
    ];
    const oldBase = (orph.expectedNotePath.split("/").pop() ?? "").toLowerCase();

    const freeCandidates: OrphanNoteCandidate[] = [];
    for (const f of mdFiles) {
      if (!(await host.exists(sidecarPathFor(f.path)))) freeCandidates.push(f);
    }

    const matchesAllQuotes = async (f: OrphanNoteCandidate): Promise<boolean> => {
      if (quotes.length === 0) return true;
      const body = await host.readNote(f);
      return quotes.every((q) => body.includes(q));
    };

    // Pass 1: same basename + all root anchor quotes present.
    let hits: OrphanNoteCandidate[] = [];
    for (const f of freeCandidates) {
      if (f.name.toLowerCase() === oldBase && (await matchesAllQuotes(f))) hits.push(f);
    }
    // Pass 2: renamed file whose prose contains every root anchor quote.
    if (hits.length === 0 && quotes.length > 0) {
      for (const f of freeCandidates) {
        if (await matchesAllQuotes(f)) hits.push(f);
      }
    }

    if (hits.length === 1) {
      const target = hits[0];
      const outcome = await host.moveSidecar(orph.expectedNotePath, target.path);
      if (outcome === "moved" || outcome === "updated") {
        repaired.push({ from: orph.sidecarPath, to: sidecarPathFor(target.path), note: target.path });
      } else {
        ambiguous.push(orph.sidecarPath);
      }
    } else if (hits.length > 1) {
      ambiguous.push(orph.sidecarPath);
    } else {
      unmatched.push(orph.sidecarPath);
    }
  }

  return { repaired, ambiguous, unmatched };
}
