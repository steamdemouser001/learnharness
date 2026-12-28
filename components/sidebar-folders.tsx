"use client";

import { useCallback, useEffect, useState, type DragEvent, type HTMLAttributes, type MouseEvent as ReactMouseEvent } from "react";
import { ChevronRightIcon, FolderIcon, FolderOpenIcon } from "lucide-react";
import { canMoveFolder, placementOf, type OrganizationAction, type SidebarSession, type SourceFolder, type SourceOrganization } from "@/src/core";
import { EditableSourceName, SOURCE_DRAG_TYPE, SourceDragRow } from "@/components/source-folder-tree";
import { FOLDER_SORT_EDGE_FRACTION, reorderedIds, siblingIds, sortPositionAt, type SidebarSortPosition } from "@/components/sidebar-reorder";
import { cn } from "@/lib/utils";

/**
 * Session-sidebar folders (approved plan): the shared source organization
 * shown as a compact Chains-style tree. Clicking a folder row only opens or
 * closes it; right-click opens the folder menu (owned by the sidebar);
 * dragging reuses the Chains source/folder drag payload.
 */

/** Indent per tree level: the chevron (14px) + its gap (4px), so a child
 * starts under its parent's folder icon — Chains' alignment rule without its
 * checkbox column. */
export const SIDEBAR_TREE_INDENT = 18;
export const sidebarRowPadding = (depth: number) => 12 + depth * SIDEBAR_TREE_INDENT;
/** The chevron glyph sits ~4.7px inside its 14px box; folder rows start that
 * much earlier so the visible arrow lines up with session titles. */
const CHEVRON_INSET = 4;
/** The rail's x: the centre of a folder row's chevron at `depth`. */
export const sidebarRail = (depth: number) => sidebarRowPadding(depth) - CHEVRON_INSET + 7;
/** Where a folder's rules start: full width at the top level, from the
 * parent folder's rail for nested folders. */
export const sidebarRuleInset = (depth: number) => depth === 0 ? 0 : sidebarRail(depth - 1);
/** Rows inside folders START at the parent's rail (Chains' source rows), so
 * their rules, hover and active highlights never cover a rail. */
export const sidebarRowBox = (depth: number) => ({ marginLeft: sidebarRuleInset(depth), paddingLeft: sidebarRowPadding(depth) - sidebarRuleInset(depth) });
/** Folder rows (and the new-folder row): the same box, the chevron pulled in. */
export const sidebarFolderBox = (depth: number) => ({ marginLeft: sidebarRuleInset(depth), paddingLeft: sidebarRowPadding(depth) - CHEVRON_INSET - sidebarRuleInset(depth) });

export const SIDEBAR_COMPACT_ROW = "h-8";
export const sidebarNameFont = (compact: boolean) => compact ? "font-ui font-normal text-sm leading-5" : "font-prose font-normal text-(length:--lh-prose-size)";

export function SidebarFolderRule({ depth, edge }: { depth: number; edge: "top" | "bottom" }) {
	return <div aria-hidden="true" data-sidebar-folder-rule={edge} className={cn("pointer-events-none absolute right-0 z-10 border-b border-border/60", edge === "top" ? "top-0" : "bottom-0")} style={{ left: sidebarRuleInset(depth) }} />;
}

const OPEN_FOLDERS_KEY = "lh:sidebar-open-folders";

/** The sidebar's own open/closed folders, remembered on this device. */
export function useOpenFolders() {
	const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(() => new Set());
	useEffect(() => {
		try {
			const raw: unknown = JSON.parse(window.localStorage.getItem(OPEN_FOLDERS_KEY) ?? "[]");
			if (Array.isArray(raw)) setOpenFolders(new Set(raw.filter((id): id is string => typeof id === "string")));
		} catch { /* a corrupt value means nothing remembered */ }
	}, []);
	const setOpen = useCallback((id: string, open: boolean) => {
		setOpenFolders((previous) => {
			if (previous.has(id) === open) return previous;
			const next = new Set(previous);
			if (open) next.add(id); else next.delete(id);
			try { window.localStorage.setItem(OPEN_FOLDERS_KEY, JSON.stringify([...next])); } catch { /* storage full/denied */ }
			return next;
		});
	}, []);
	return { openFolders, setOpen };
}

export interface SidebarSortTarget {
	kind: "session" | "folder";
	parentId: string | null;
	id: string;
	position: SidebarSortPosition;
}

type DraggedItem = { kind: "source" | "folder"; id: string };

function dragItem(transfer: DataTransfer): DraggedItem | null {
	const raw = transfer.getData(SOURCE_DRAG_TYPE);
	if (!raw) return null;
	try {
		const item = JSON.parse(raw) as { kind?: unknown; id?: unknown };
		return item && (item.kind === "source" || item.kind === "folder") && typeof item.id === "string"
			? { kind: item.kind, id: item.id } : null;
	} catch { return null; }
}

function itemParent(organization: SourceOrganization, item: DraggedItem): string | null | undefined {
	if (item.kind === "source") return placementOf(organization, item.id)?.folderId ?? null;
	return organization.folders.find((folder) => folder.id === item.id)?.parentId;
}

/** Drop targets for sessions and folders: move into a folder / out to the
 * root, plus same-level manual sorting (session vs session, folder vs folder).
 * Folder rows sort only in their top/bottom edge strips; the middle nests. */
export function useSidebarDrop(organization: SourceOrganization | undefined, change: (action: OrganizationAction) => Promise<unknown>, options: {
	query?: string;
	chats?: readonly SidebarSession[] | null;
	sources?: readonly { id: string }[] | null;
} = {}) {
	const [dropTarget, setDropTarget] = useState<string | null | undefined>(undefined);
	const [sortTarget, setSortTarget] = useState<SidebarSortTarget | null>(null);
	const [dragged, setDragged] = useState<DraggedItem>();
	const searching = (options.query ?? "").trim() !== "";
	const setSort = (next: SidebarSortTarget | null) => setSortTarget((previous) =>
		previous === next || (previous && next && previous.kind === next.kind && previous.id === next.id
			&& previous.parentId === next.parentId && previous.position === next.position) ? previous : next);
	const pointerPosition = (event: DragEvent, edge: number): SidebarSortPosition | null => {
		const target = event.currentTarget as HTMLElement;
		const rect = typeof target.getBoundingClientRect === "function" ? target.getBoundingClientRect() : null;
		return sortPositionAt(event.clientY - (rect?.top ?? 0), rect?.height ?? 0, edge);
	};
	const canSort = (item: DraggedItem, kind: "session" | "folder", id: string, parentId: string | null): boolean => {
		if (searching || !organization || item.id === id) return false;
		if ((item.kind === "source" ? "session" : "folder") !== kind) return false;
		return itemParent(organization, item) === parentId;
	};
	// Row-level targets: sort same-level siblings, otherwise keep the move
	// behavior (session -> its folder, folder -> into the target folder).
	const rowDropProps = (kind: "session" | "folder", id: string, sortParentId: string | null, moveParentId: string | null) => organization ? {
		onDragOver(event: DragEvent) {
			if (!Array.from(event.dataTransfer.types).includes(SOURCE_DRAG_TYPE)) return;
			event.preventDefault(); event.stopPropagation();
			const item = dragged;
			if (item?.id === id) {
				event.dataTransfer.dropEffect = "none";
				setDropTarget(undefined); setSort(null);
				return;
			}
			if (item && canSort(item, kind, id, sortParentId)) {
				const position = pointerPosition(event, kind === "folder" ? FOLDER_SORT_EDGE_FRACTION : 0.5);
				if (position !== null) {
					event.dataTransfer.dropEffect = "move";
					setDropTarget(undefined);
					setSort({ kind, parentId: sortParentId, id, position });
					return;
				}
				// Same-parent folder row, middle zone: fall through and nest.
			}
			const valid = item?.kind !== "folder" || canMoveFolder(organization, item.id, moveParentId);
			event.dataTransfer.dropEffect = valid ? "move" : "none";
			setSort(null);
			setDropTarget(valid ? moveParentId : undefined);
		},
		onDragLeave(event: DragEvent) {
			if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
			event.stopPropagation();
			setSortTarget((previous) => previous && previous.kind === kind && previous.id === id && previous.parentId === sortParentId ? null : previous);
			setDropTarget((previous) => previous === moveParentId ? undefined : previous);
		},
		onDrop(event: DragEvent) {
			const item = dragItem(event.dataTransfer);
			if (!item) return;
			event.preventDefault(); event.stopPropagation();
			setDropTarget(undefined); setSortTarget(null); setDragged(undefined);
			if (item.id === id) return;
			if (canSort(item, kind, id, sortParentId)) {
				const position = pointerPosition(event, kind === "folder" ? FOLDER_SORT_EDGE_FRACTION : 0.5);
				if (position !== null) {
					const ids = siblingIds(organization, options.chats, options.sources, sortParentId, kind);
					const next = reorderedIds(ids, item.id, id, position);
					if (next) { void change({ action: "reorder", parentId: sortParentId, kind, ids: next }).catch(() => {}); return; }
				}
			}
			if (item.kind === "folder" && !canMoveFolder(organization, item.id, moveParentId)) return;
			void change({ action: "move", kind: item.kind, id: item.id, parentId: moveParentId }).catch(() => {});
		},
	} : {};
	const dropProps = (parentId: string | null) => organization ? {
		onDragOver(event: DragEvent) {
			if (!Array.from(event.dataTransfer.types).includes(SOURCE_DRAG_TYPE)) return;
			event.preventDefault(); event.stopPropagation();
			const valid = dragged?.kind !== "folder" || canMoveFolder(organization, dragged.id, parentId);
			event.dataTransfer.dropEffect = valid ? "move" : "none";
			setSort(null);
			setDropTarget(valid ? parentId : undefined);
		},
		onDragLeave(event: DragEvent) {
			if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
			event.stopPropagation();
			setDropTarget((previous) => previous === parentId ? undefined : previous);
		},
		onDrop(event: DragEvent) {
			const item = dragItem(event.dataTransfer);
			if (!item) return;
			event.preventDefault(); event.stopPropagation();
			setDropTarget(undefined); setSortTarget(null); setDragged(undefined);
			if (item.kind === "folder" && !canMoveFolder(organization, item.id, parentId)) return;
			void change({ action: "move", kind: item.kind, id: item.id, parentId }).catch(() => {});
		},
	} : {};
	const containerProps = {
		onDragStart(event: DragEvent) {
			const item = dragItem(event.dataTransfer);
			if (item) setDragged(item);
		},
		onDragEnd() { setDropTarget(undefined); setSortTarget(null); setDragged(undefined); },
	};
	return { dropTarget, sortTarget, dropProps, rowDropProps, containerProps };
}

/** Insertion line for same-level sorting: top edge = before, bottom = after. */
export function SidebarDropIndicator({ position }: { position: SidebarSortPosition }) {
	return <div aria-hidden="true" data-testid="sidebar-drop-indicator" data-drop-position={position}
		className={cn("pointer-events-none absolute inset-x-0 z-20 h-0.5 bg-primary", position === "before" ? "top-0" : "bottom-0")} />;
}

export function SidebarFolderRow({ folder, depth, open, dropActive, renaming, onToggle, onContextMenu, onRename, onRenameDone, draggable, compact = false, sortPosition = null, dropHandlers }: {
	folder: SourceFolder; depth: number; open: boolean; dropActive: boolean; renaming: boolean; draggable: boolean; compact?: boolean;
	onToggle: () => void;
	onContextMenu: (event: ReactMouseEvent<HTMLButtonElement>) => void;
	onRename: (name: string) => Promise<unknown>;
	onRenameDone: () => void;
	sortPosition?: SidebarSortPosition | null;
	dropHandlers?: Pick<HTMLAttributes<HTMLDivElement>, "onDragOver" | "onDragLeave" | "onDrop">;
}) {
	const Icon = open ? FolderOpenIcon : FolderIcon;
	return (
		<SourceDragRow kind="folder" id={folder.id} name={folder.name} enabled={draggable && !renaming}
			data-testid={`sidebar-folder-row-${folder.id}`} data-drop-active={dropActive} data-drop-position={sortPosition ?? undefined}
			{...dropHandlers}
			style={{ marginLeft: sidebarRowBox(depth).marginLeft }} className={cn("relative transition-colors", dropActive && "bg-accent/50")}>
			{sortPosition && <SidebarDropIndicator position={sortPosition} />}
			{renaming ? (
				<div className={cn("flex w-full items-center gap-1 pr-3", compact ? SIDEBAR_COMPACT_ROW : "py-1.5")} style={{ paddingLeft: sidebarFolderBox(depth).paddingLeft }}>
					<ChevronRightIcon aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground/70", open && "rotate-90")} />
					<Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
					<EditableSourceName name={folder.name} initiallyEditing inputClassName={sidebarNameFont(compact)} onCancel={onRenameDone}
						onSave={async (name) => { if (name !== folder.name) await onRename(name); onRenameDone(); }} />
				</div>
			) : (
				<button type="button" data-testid={`sidebar-folder-${folder.id}`} aria-expanded={open}
					aria-label={`${open ? "Collapse" : "Expand"} folder ${folder.name}`}
					onClick={onToggle} onContextMenu={onContextMenu}
					className={cn("flex w-full items-center gap-1 pr-3 text-left hover:bg-accent", compact ? SIDEBAR_COMPACT_ROW : "py-1.5")}
					style={{ paddingLeft: sidebarFolderBox(depth).paddingLeft }}>
					<ChevronRightIcon aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground/70", open && "rotate-90")} />
					<Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
					<span className={cn("min-w-0 flex-1 truncate", sidebarNameFont(compact))}>{folder.name}</span>
				</button>
			)}
		</SourceDragRow>
	);
}

/** The inline new-folder row (Add folder / New subfolder). */
export function NewFolderRow({ depth, onCreate, onDone, compact = false }: { depth: number; onCreate: (name: string) => Promise<unknown>; onDone: () => void; compact?: boolean }) {
	return (
		<div data-testid="sidebar-new-folder-row" className={cn("relative flex w-full items-center gap-1 pr-3", compact ? SIDEBAR_COMPACT_ROW : "py-1.5")} style={sidebarFolderBox(depth)}>
			<span aria-hidden="true" className="size-3.5 shrink-0" />
			<FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
			<EditableSourceName name="" initiallyEditing inputClassName={sidebarNameFont(compact)} onCancel={onDone} onSave={async (name) => { await onCreate(name); onDone(); }} />
		</div>
	);
}
