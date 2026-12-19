export interface SidebarLeafDescriptor<L = unknown> {
  leaf: L;
  group: string | null;
  pinned: boolean;
  filePath: string | null;
}

export function isBoundLeaf(group: string | null | undefined, pinned: boolean | undefined): boolean {
  return Boolean(group || pinned);
}

export function sidebarDisplayText(fileBasename: string | null, bound: boolean, isMobile: boolean): string {
  if (!fileBasename || !bound || isMobile) return "Comments";
  return `Comments for ${fileBasename}`;
}

export function readLeafGroup(leaf: unknown): string | null {
  if (typeof leaf !== "object" || leaf === null) return null;
  const group = (leaf as { group?: unknown }).group;
  return typeof group === "string" && group.length > 0 ? group : null;
}

export function readLeafPinned(leaf: unknown): boolean {
  if (typeof leaf !== "object" || leaf === null) return false;
  const candidate = leaf as {
    pinned?: unknown;
    getViewState?: () => { pinned?: unknown };
  };
  if (typeof candidate.pinned === "boolean") return candidate.pinned;
  return Boolean(candidate.getViewState?.()?.pinned);
}

export function pickSidebarLeaf<L>(
  leaves: readonly SidebarLeafDescriptor<L>[],
  target: {
    filePath?: string | null;
    sourceGroup?: string | null;
    activeLeaf?: L | null;
  }
): L | null {
  if (!target.filePath && target.activeLeaf != null) {
    const active = leaves.find((entry) => entry.leaf === target.activeLeaf);
    if (active) return active.leaf;
  }
  if (target.sourceGroup) {
    const grouped = leaves.find((entry) => entry.group === target.sourceGroup);
    if (grouped) return grouped.leaf;
  }
  if (target.filePath) {
    const boundForFile = leaves.find((entry) => isBoundLeaf(entry.group, entry.pinned) && entry.filePath === target.filePath);
    if (boundForFile) return boundForFile.leaf;
  }
  const unbound = leaves.find((entry) => !isBoundLeaf(entry.group, entry.pinned));
  return unbound ? unbound.leaf : null;
}

export function duplicateUnboundLeaves<L>(leaves: readonly SidebarLeafDescriptor<L>[]): L[] {
  return leaves
    .filter((entry) => !isBoundLeaf(entry.group, entry.pinned))
    .slice(1)
    .map((entry) => entry.leaf);
}
