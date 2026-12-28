import { buildSessionTree, placementOf, type SidebarSession, type SessionTreeNode, type SourceOrganization } from "@/src/core";

/** Pure reorder helpers for the sidebar's same-level drag sorting. */

export type SidebarSortPosition = "before" | "after";

/** On folder rows the top/bottom edge strips sort; the middle nests instead. */
export const FOLDER_SORT_EDGE_FRACTION = 0.3;
/** Used only where layout is unavailable (tests/SSR): an approximate row height. */
const FALLBACK_ROW_HEIGHT = 32;

/** Where a pointer at `offset` px inside a `height` px row lands:
 *  top strip -> "before", bottom strip -> "after", otherwise null
 *  (the middle zone, used by folder rows to keep the move/nest action). */
export function sortPositionAt(offset: number, height: number, edge: number): SidebarSortPosition | null {
	const span = height > 0 ? height : FALLBACK_ROW_HEIGHT;
	if (offset <= span * edge) return "before";
	if (offset >= span * (1 - edge)) return "after";
	return null;
}

/** The children rendered at one tree level (null when the folder is unknown). */
function levelChildren<T extends SidebarSession>(nodes: readonly SessionTreeNode<T>[], parentId: string | null): SessionTreeNode<T>[] | null {
	if (parentId === null) return [...nodes];
	for (const node of nodes) {
		if (node.type !== "folder") continue;
		if (node.folder.id === parentId) return node.children;
		const inside = levelChildren(node.children, parentId);
		if (inside) return inside;
	}
	return null;
}

/**
 * The complete sibling membership for a reorder at `parentId`, in the order
 * the sidebar presents it. Sessions come from the full tree (archived and
 * type-filtered sessions included, since buildSessionTree is run without a
 * filter); sources the sidebar never renders (notes, missing) follow in a
 * stable order so the server's complete-set check still passes. Folders use
 * the same tree (activity/order), with any unreachable folder appended.
 */
export function siblingIds(
	organization: SourceOrganization,
	chats: readonly SidebarSession[] | null | undefined,
	sources: readonly { id: string }[] | null | undefined,
	parentId: string | null,
	kind: "session" | "folder",
): string[] {
	const tree = buildSessionTree(chats ?? [], organization, { query: "" });
	const level = levelChildren(tree, parentId) ?? [];
	const ordered = level.flatMap((node) => node.type === "folder"
		? (kind === "folder" ? [node.folder.id] : [])
		: (kind === "session" ? [node.session.id] : []));
	const seen = new Set(ordered);
	if (kind === "folder") {
		for (const folder of organization.folders) {
			if (folder.parentId === parentId && !seen.has(folder.id)) { seen.add(folder.id); ordered.push(folder.id); }
		}
		return ordered;
	}
	const extra: { id: string; order: number | undefined }[] = [];
	for (const source of sources ?? []) {
		if (seen.has(source.id)) continue;
		const placement = placementOf(organization, source.id);
		if ((placement?.folderId ?? null) !== parentId) continue;
		seen.add(source.id);
		extra.push({ id: source.id, order: placement?.order });
	}
	extra.sort((a, b) => (a.order ?? Number.POSITIVE_INFINITY) - (b.order ?? Number.POSITIVE_INFINITY) || a.id.localeCompare(b.id));
	ordered.push(...extra.map((item) => item.id));
	return ordered;
}

/** Move `movedId` next to `targetId` in the sibling list; null when either
 *  id is not a member (stale drag). */
export function reorderedIds(ids: readonly string[], movedId: string, targetId: string, position: SidebarSortPosition): string[] | null {
	if (movedId === targetId || !ids.includes(movedId) || !ids.includes(targetId)) return null;
	const next = ids.filter((id) => id !== movedId);
	const at = next.indexOf(targetId);
	next.splice(position === "before" ? at : at + 1, 0, movedId);
	return next;
}
