import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { SourceDragRow } from "../components/source-folder-tree.tsx";
import { SidebarDropIndicator, useSidebarDrop } from "../components/sidebar-folders.tsx";
import { FOLDER_SORT_EDGE_FRACTION, reorderedIds, siblingIds, sortPositionAt } from "../components/sidebar-reorder.ts";
import type { OrganizationAction, SidebarSession, SourceOrganization } from "../src/core/index.ts";

const dom = parseHTML("<html><body></body></html>");
Object.assign(globalThis, {
	window: dom.window, document: dom.document, Element: dom.window.Element, IS_REACT_ACT_ENVIRONMENT: true,
	getComputedStyle: () => ({ fontFamily: "monospace" }),
	requestAnimationFrame: (cb: FrameRequestCallback) => { queueMicrotask(() => cb(0)); return 1; },
});
const proto = dom.window.Element.prototype as unknown as { getBoundingClientRect?: () => DOMRect };
proto.getBoundingClientRect = () => ({ top: 0, left: 0, right: 200, bottom: 100, width: 200, height: 100, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

const org: SourceOrganization = {
	version: 1,
	folders: [
		{ id: "f1", name: "Alpha", parentId: null, createdAt: "2026-01-01T00:00:00.000Z" },
		{ id: "f2", name: "Beta", parentId: null, createdAt: "2026-01-01T00:00:00.000Z" },
		{ id: "f3", name: "Nested", parentId: "f1", createdAt: "2026-01-01T00:00:00.000Z" },
	],
	placements: {
		s1: { folderId: null }, s2: { folderId: null }, archived1: { folderId: null },
		in1: { folderId: "f1" }, in2: { folderId: "f1" },
	},
};
const chats: SidebarSession[] = [
	{ id: "s1", title: "One", updatedAt: "2026-01-05T00:00:00.000Z" },
	{ id: "s2", title: "Two", updatedAt: "2026-01-03T00:00:00.000Z" },
	{ id: "archived1", title: "Old hidden", updatedAt: "2026-01-01T00:00:00.000Z" },
	{ id: "in1", title: "Inside one", updatedAt: "2026-01-04T00:00:00.000Z" },
	{ id: "in2", title: "Inside two", updatedAt: "2026-01-02T00:00:00.000Z" },
];
const sources = [{ id: "s1" }, { id: "s2" }, { id: "archived1" }, { id: "in1" }, { id: "in2" }, { id: "notes1" }];

let root: Root | undefined, host: HTMLDivElement | undefined;
let actions: OrganizationAction[];

function Harness({ query = "", hiddenIds = [] as string[] }: { query?: string; hiddenIds?: string[] }) {
	const drop = useSidebarDrop(org, async (action) => { actions.push(action); }, { query, chats, sources });
	const hidden = new Set(hiddenIds);
	const sessions = chats.filter((c) => !hidden.has(c.id)).filter((c) => query === "" || c.title.toLowerCase().includes(query));
	return <div data-testid="container" {...drop.containerProps}>
		{sessions.map((c) => {
			const parent = org.placements[c.id]?.folderId ?? null;
			const sortPosition = drop.sortTarget?.kind === "session" && drop.sortTarget.id === c.id ? drop.sortTarget.position : null;
			return <SourceDragRow key={c.id} kind="source" id={c.id} name={c.title} enabled
				data-testid={`row-session-${c.id}`} data-drop-position={sortPosition ?? undefined} {...drop.rowDropProps("session", c.id, parent, parent)}>
				{sortPosition && <SidebarDropIndicator position={sortPosition} />}
			</SourceDragRow>;
		})}
		{org.folders.map((f) => {
			const sortPosition = drop.sortTarget?.kind === "folder" && drop.sortTarget.id === f.id ? drop.sortTarget.position : null;
			return <div key={f.id} data-testid={`branch-folder-${f.id}`} {...drop.dropProps(f.id)}>
				<SourceDragRow kind="folder" id={f.id} name={f.name} enabled
					data-testid={`row-folder-${f.id}`} data-drop-position={sortPosition ?? undefined}
					data-drop-active={drop.dropTarget === f.id}
					{...drop.rowDropProps("folder", f.id, f.parentId, f.id)}>
					{sortPosition && <SidebarDropIndicator position={sortPosition} />}
				</SourceDragRow>
			</div>;
		})}
		<div data-testid="root-drop" {...drop.dropProps(null)} />
	</div>;
}

async function mount(props: { query?: string; hiddenIds?: string[] } = {}) {
	if (root) await act(async () => { root!.unmount(); });
	host?.remove();
	actions = []; host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
	await act(async () => { root!.render(<Harness {...props} />); });
}
afterEach(async () => { await act(async () => { root?.unmount(); }); root = undefined; host?.remove(); });

function transfer() {
	const data = new Map<string, string>();
	return { types: [] as string[], effectAllowed: "", dropEffect: "", preview: undefined as HTMLElement | undefined,
		setData(type: string, value: string) { data.set(type, value); this.types.push(type); }, getData(type: string) { return data.get(type) ?? ""; },
		setDragImage(element: HTMLElement) { this.preview = element; } };
}
async function fire(selector: string, type: string, data: ReturnType<typeof transfer>, clientY = 50) {
	const target = document.querySelector(selector); assert.ok(target, selector);
	const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
	Object.defineProperty(event, "dataTransfer", { value: data });
	Object.defineProperty(event, "clientX", { value: 100 });
	Object.defineProperty(event, "clientY", { value: clientY });
	await act(async () => { target.dispatchEvent(event); });
	return event;
}

it("sortPositionAt: top/bottom strips; the middle zone is null", () => {
	assert.equal(sortPositionAt(0, 100, 0.5), "before");
	assert.equal(sortPositionAt(49, 100, 0.5), "before");
	assert.equal(sortPositionAt(51, 100, 0.5), "after");
	assert.equal(sortPositionAt(100, 100, 0.5), "after");
	// Folder rows: edge strips sort, middle stays nesting.
	assert.equal(sortPositionAt(10, 100, FOLDER_SORT_EDGE_FRACTION), "before");
	assert.equal(sortPositionAt(50, 100, FOLDER_SORT_EDGE_FRACTION), null);
	assert.equal(sortPositionAt(90, 100, FOLDER_SORT_EDGE_FRACTION), "after");
});

it("siblingIds lists the complete level in tree order, hidden sessions and unplaced sources included", () => {
	assert.deepEqual(siblingIds(org, chats, sources, null, "session"), ["s1", "s2", "archived1", "notes1"]);
	assert.deepEqual(siblingIds(org, chats, sources, "f1", "session"), ["in1", "in2"]);
	assert.deepEqual(siblingIds(org, chats, sources, null, "folder"), ["f1", "f2"]);
	assert.deepEqual(siblingIds(org, chats, sources, "f1", "folder"), ["f3"]);
	// Manual order wins like buildSessionTree.
	const ordered: SourceOrganization = { ...org, placements: { ...org.placements, s1: { folderId: null, order: 1 }, s2: { folderId: null, order: 0 } } };
	assert.deepEqual(siblingIds(ordered, chats, sources, null, "session"), ["archived1", "s2", "s1", "notes1"]);
});

it("reorderedIds moves before/after and rejects stale ids", () => {
	assert.deepEqual(reorderedIds(["a", "b", "c"], "c", "a", "after"), ["a", "c", "b"]);
	assert.deepEqual(reorderedIds(["a", "b", "c"], "a", "c", "before"), ["b", "a", "c"]);
	assert.equal(reorderedIds(["a", "b"], "a", "a", "after"), null);
	assert.equal(reorderedIds(["a", "b"], "x", "a", "after"), null);
});

it("session dragged onto another session's top/bottom edge emits reorder with the full hidden sibling set", async () => {
	await mount({ hiddenIds: ["archived1"] }); // visible: s1, s2 only; archived1 hidden by filter
	let data = transfer();
	await fire('[data-testid="row-session-s2"]', "dragstart", data, 50);
	const over = await fire('[data-testid="row-session-s1"]', "dragover", data, 10); // top strip -> before
	assert.equal(over.defaultPrevented, true);
	assert.equal(document.querySelector('[data-testid="row-session-s1"]')?.getAttribute("data-drop-position"), "before");
	assert.equal(document.querySelector('[data-testid="row-session-s1"] [data-testid="sidebar-drop-indicator"]')?.getAttribute("data-drop-position"), "before");
	const drop = await fire('[data-testid="row-session-s1"]', "drop", data, 10);
	assert.equal(drop.defaultPrevented, true);
	assert.deepEqual(actions, [{ action: "reorder", parentId: null, kind: "session", ids: ["s2", "s1", "archived1", "notes1"] }]);
	assert.equal(document.querySelector('[data-testid="sidebar-drop-indicator"]'), null);

	await mount({ hiddenIds: ["archived1"] });
	data = transfer();
	await fire('[data-testid="row-session-s1"]', "dragstart", data, 50);
	await fire('[data-testid="row-session-s2"]', "drop", data, 90); // bottom -> after
	assert.deepEqual(actions, [{ action: "reorder", parentId: null, kind: "session", ids: ["s2", "s1", "archived1", "notes1"] }]);
});

it("a session row being dragged does not highlight itself", async () => {
	await mount(); const data = transfer();
	await fire('[data-testid="row-session-s1"]', "dragstart", data, 50);
	await fire('[data-testid="row-session-s1"]', "dragover", data, 10);
	assert.equal(document.querySelector('[data-testid="row-session-s1"]')?.getAttribute("data-drop-position"), null);
	assert.equal(document.querySelector('[data-testid="row-session-s1"] [data-testid="sidebar-drop-indicator"]'), null);
	await fire('[data-testid="row-session-s1"]', "drop", data, 10);
	assert.deepEqual(actions, []);
});

it("same-parent folders reorder on edges and nest in the middle; cross-parent folders nest", async () => {
	// f2 dragged onto f1 bottom edge => folder reorder at root, full set ["f1","f2"].
	await mount(); let data = transfer();
	await fire('[data-testid="row-folder-f2"]', "dragstart", data, 50);
	await fire('[data-testid="row-folder-f1"]', "dragover", data, 90);
	assert.equal(document.querySelector('[data-testid="row-folder-f1"]')?.getAttribute("data-drop-position"), "after");
	await fire('[data-testid="row-folder-f1"]', "drop", data, 90);
	assert.deepEqual(actions, [{ action: "reorder", parentId: null, kind: "folder", ids: ["f1", "f2"] }]);

	// f2 onto f1 middle => move into f1 (nesting).
	await mount(); data = transfer();
	await fire('[data-testid="row-folder-f2"]', "dragstart", data, 50);
	await fire('[data-testid="row-folder-f1"]', "dragover", data, 50);
	assert.equal(document.querySelector('[data-testid="row-folder-f1"]')?.getAttribute("data-drop-position"), null);
	assert.equal(document.querySelector('[data-testid="row-folder-f1"]')?.getAttribute("data-drop-active"), "true");
	await fire('[data-testid="row-folder-f1"]', "drop", data, 50);
	assert.deepEqual(actions, [{ action: "move", kind: "folder", id: "f2", parentId: "f1" }]);

	// f3 (in f1) onto f2 (root) => different parent, stays a move into f2.
	await mount(); data = transfer();
	await fire('[data-testid="row-folder-f3"]', "dragstart", data, 50);
	await fire('[data-testid="row-folder-f2"]', "dragover", data, 10);
	assert.equal(document.querySelector('[data-testid="row-folder-f2"]')?.getAttribute("data-drop-position"), null);
	await fire('[data-testid="row-folder-f2"]', "drop", data, 10);
	assert.deepEqual(actions, [{ action: "move", kind: "folder", id: "f3", parentId: "f2" }]);
});

it("session dropped onto a folder row or its branch still moves into that folder (regression)", async () => {
	await mount(); const data = transfer();
	await fire('[data-testid="row-session-s1"]', "dragstart", data, 50);
	await fire('[data-testid="row-folder-f1"]', "dragover", data, 10);
	assert.equal(document.querySelector('[data-testid="row-folder-f1"]')?.getAttribute("data-drop-active"), "true");
	await fire('[data-testid="row-folder-f1"]', "drop", data, 10);
	assert.deepEqual(actions, [{ action: "move", kind: "source", id: "s1", parentId: "f1" }]);

	await mount(); const data2 = transfer();
	await fire('[data-testid="row-session-s1"]', "dragstart", data2, 50);
	await fire('[data-testid="branch-folder-f1"]', "drop", data2, 10);
	assert.deepEqual(actions, [{ action: "move", kind: "source", id: "s1", parentId: "f1" }]);
});

it("cross-parent session drag (inside folder -> root session) keeps move to the target row's folder", async () => {
	await mount(); const data = transfer();
	await fire('[data-testid="row-session-in1"]', "dragstart", data, 50);
	await fire('[data-testid="row-session-s1"]', "dragover", data, 10);
	assert.equal(document.querySelector('[data-testid="row-session-s1"]')?.getAttribute("data-drop-position"), null);
	await fire('[data-testid="row-session-s1"]', "drop", data, 10);
	assert.deepEqual(actions, [{ action: "move", kind: "source", id: "in1", parentId: null }]);
});

it("search disables sorting and keeps move behavior", async () => {
	await mount({ query: "o" }); // both s1 and s2 visible ("One"/"Two" contain o)
	const data = transfer();
	await fire('[data-testid="row-session-s2"]', "dragstart", data, 50);
	await fire('[data-testid="row-session-s1"]', "dragover", data, 10);
	assert.equal(document.querySelector('[data-testid="row-session-s1"]')?.getAttribute("data-drop-position"), null);
	await fire('[data-testid="row-session-s1"]', "drop", data, 10);
	assert.equal(document.querySelector('[data-testid="sidebar-drop-indicator"]'), null);
	// Same parent: falls back to existing move-into-parent behavior.
	assert.deepEqual(actions, [{ action: "move", kind: "source", id: "s2", parentId: null }]);
});
