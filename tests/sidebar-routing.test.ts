import { describe, expect, it } from "vitest";
import {
  duplicateUnboundLeaves,
  isBoundLeaf,
  pickSidebarLeaf,
  readLeafGroup,
  readLeafPinned,
  sidebarDisplayText,
  type SidebarLeafDescriptor,
} from "../src/sidebar-routing";

describe("isBoundLeaf", () => {
  it("treats grouped or pinned leaves as bound", () => {
    expect(isBoundLeaf("g1", false)).toBe(true);
    expect(isBoundLeaf(null, true)).toBe(true);
    expect(isBoundLeaf("g1", true)).toBe(true);
    expect(isBoundLeaf(null, false)).toBe(false);
    expect(isBoundLeaf("", false)).toBe(false);
  });
});

describe("sidebarDisplayText", () => {
  it("shows Comments when unbound, missing file, or on mobile", () => {
    expect(sidebarDisplayText("Note A", false, false)).toBe("Comments");
    expect(sidebarDisplayText(null, true, false)).toBe("Comments");
    expect(sidebarDisplayText("Note A", true, true)).toBe("Comments");
  });

  it("includes the note basename when bound on desktop", () => {
    expect(sidebarDisplayText("Note A", true, false)).toBe("Comments for Note A");
  });
});

describe("readLeafGroup and readLeafPinned", () => {
  it("reads runtime group and pinned state safely", () => {
    expect(readLeafGroup(null)).toBeNull();
    expect(readLeafGroup({})).toBeNull();
    expect(readLeafGroup({ group: "" })).toBeNull();
    expect(readLeafGroup({ group: "grp-1" })).toBe("grp-1");

    expect(readLeafPinned(null)).toBe(false);
    expect(readLeafPinned({ pinned: true })).toBe(true);
    expect(readLeafPinned({ pinned: false, getViewState: () => ({ pinned: true }) })).toBe(false);
    expect(readLeafPinned({ getViewState: () => ({ pinned: true }) })).toBe(true);
  });
});

describe("pickSidebarLeaf", () => {
  const leaf = (id: string, opts: Partial<Omit<SidebarLeafDescriptor<string>, "leaf">> = {}): SidebarLeafDescriptor<string> => ({
    leaf: id,
    group: opts.group ?? null,
    pinned: opts.pinned ?? false,
    filePath: opts.filePath ?? null,
  });

  it("prefers a leaf in the same group as the source editor", () => {
    const leaves = [leaf("unbound"), leaf("linked-a", { group: "g1", filePath: "a.md" })];
    expect(pickSidebarLeaf(leaves, { filePath: "a.md", sourceGroup: "g1" })).toBe("linked-a");
  });

  it("falls back to a bound leaf on the target file before an unbound leaf", () => {
    const leaves = [leaf("unbound"), leaf("pinned-a", { pinned: true, filePath: "a.md" })];
    expect(pickSidebarLeaf(leaves, { filePath: "a.md", sourceGroup: null })).toBe("pinned-a");
  });

  it("routes unrelated notes to an unbound leaf instead of hijacking a bound leaf", () => {
    const leaves = [leaf("linked-a", { group: "g1", filePath: "a.md" }), leaf("unbound", { filePath: "a.md" })];
    expect(pickSidebarLeaf(leaves, { filePath: "b.md", sourceGroup: null })).toBe("unbound");
  });

  it("returns null when only bound leaves for other notes exist", () => {
    const leaves = [
      leaf("linked-a", { group: "g1", filePath: "a.md" }),
      leaf("pinned-c", { pinned: true, filePath: "c.md" }),
    ];
    expect(pickSidebarLeaf(leaves, { filePath: "b.md", sourceGroup: null })).toBeNull();
  });

  it("preserves the active sidebar leaf when no target file is specified", () => {
    const leaves = [leaf("unbound"), leaf("linked-a", { group: "g1", filePath: "a.md" })];
    expect(pickSidebarLeaf(leaves, { activeLeaf: "linked-a" })).toBe("linked-a");
  });
});

describe("duplicateUnboundLeaves", () => {
  it("preserves all bound leaves and the first unbound leaf while detaching extra unbound leaves", () => {
    const leaves: SidebarLeafDescriptor<string>[] = [
      { leaf: "linked-1", group: "g1", pinned: false, filePath: "a.md" },
      { leaf: "unbound-1", group: null, pinned: false, filePath: "b.md" },
      { leaf: "pinned-1", group: null, pinned: true, filePath: "c.md" },
      { leaf: "unbound-2", group: null, pinned: false, filePath: "b.md" },
      { leaf: "unbound-3", group: null, pinned: false, filePath: "b.md" },
    ];
    expect(duplicateUnboundLeaves(leaves)).toEqual(["unbound-2", "unbound-3"]);
  });

  it("returns empty when only bound leaves and at most one unbound leaf exist", () => {
    const leaves: SidebarLeafDescriptor<string>[] = [
      { leaf: "linked-1", group: "g1", pinned: false, filePath: "a.md" },
      { leaf: "pinned-1", group: null, pinned: true, filePath: "c.md" },
    ];
    expect(duplicateUnboundLeaves(leaves)).toEqual([]);
  });
});
