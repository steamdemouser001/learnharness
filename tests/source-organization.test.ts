import assert from "node:assert/strict";
import { it } from "node:test";
import { applyOrganizationAction, canMoveFolder, chainSourceDirectory, emptySourceOrganization, folderIsEmpty, parseOrganizationAction, parseSourceOrganization, placeImportedSource } from "../src/core/source-organization.ts";
import { sourceFileLabel } from "../src/core/source-label.ts";

let sequence = 0;
const fresh = () => ({ id: `folder_${++sequence}`, createdAt: "2026-10-30T00:00:00Z" });
const apply = (state: ReturnType<typeof emptySourceOrganization>, raw: unknown, ids = ["s1", "s2"]) => {
	const action = parseOrganizationAction(raw);
	assert.notEqual(action.action, "rename-source");
	return applyOrganizationAction(state, action as Exclude<typeof action, { action: "rename-source" }>, new Set(ids), fresh());
};

it("labels remove only the final extension, retaining spelling, punctuation and ordering prefixes", () => {
	for (const [path, label] of [["notes/09_chapter3normal.md", "09_chapter3normal"], ["My_Notes.v2.pdf", "My_Notes.v2"], ["x/a-b.txt", "a-b"], [".hidden", ".hidden"], ["README", "README"]]) assert.equal(sourceFileLabel(path!), label);
});

it("chains projection hides only explicitly marked practice sources without mutating source or organization data", () => {
	const state = placeImportedSource(emptySourceOrganization(), "practice", "A/practice.md", fresh);
	const sources = [
		{ id: "practice", kind: "chat" as const, chatKind: "practice" as const, label: "Practice", createdAt: "now" },
		{ id: "teach", kind: "chat" as const, chatKind: "teach" as const, label: "Teach", createdAt: "now" },
		{ id: "legacy", kind: "chat" as const, label: "Legacy teach", createdAt: "now" },
		{ id: "notes", kind: "notes" as const, label: "Notes", createdAt: "now" },
	];
	const directory = { organization: state, sources }, before = structuredClone(directory);
	const view = chainSourceDirectory(directory);
	assert.deepEqual(view.sources.map((s) => s.id), ["teach", "legacy", "notes"]);
	assert.equal(view.organization, state); assert.deepEqual(directory, before);
	assert.equal(folderIsEmpty(view.organization, state.folders[0]!.id, new Set(sources.map((s) => s.id))), false);
});

it("folder import builds only needed ancestors, distinguishing same basenames by source ID", () => {
	let state = placeImportedSource(emptySourceOrganization(), "s1", "Course/Week 1/notes.md", fresh);
	state = placeImportedSource(state, "s2", "Course/Week 2/notes.md", fresh);
	assert.deepEqual(state.folders.map((f) => f.importPath), ["Course", "Course/Week 1", "Course/Week 2"]);
	assert.notEqual(state.placements.s1?.folderId, state.placements.s2?.folderId);
	assert.equal(state.folders[1]?.parentId, state.folders[0]?.id);
	assert.deepEqual(parseSourceOrganization(state), state);
});

it("renames/moves preserve associations and re-import preserves individual names and placements", () => {
	let state = placeImportedSource(emptySourceOrganization(), "s1", "Course/Sub/a.md", fresh);
	const root = state.folders[0]!.id, sub = state.folders[1]!.id;
	state = apply(state, { action: "rename-folder", id: sub, name: "Renamed" });
	state = apply(state, { action: "move", kind: "folder", id: sub, parentId: null });
	state = apply(state, { action: "move", kind: "source", id: "s1", parentId: root });
	state.placements.s1!.name = "My title";
	assert.equal(placeImportedSource(state, "s1", "Course/Sub/a.md", fresh), state);
	state = placeImportedSource(state, "s2", "Course/Sub/b.md", fresh);
	assert.equal(state.placements.s2?.folderId, sub);
	assert.deepEqual(state.placements.s1, { folderId: root, name: "My title" });
	assert.equal(state.folders.find((f) => f.id === sub)?.name, "Renamed");
	assert.equal(state.folders.find((f) => f.id === sub)?.parentId, null);
});

it("reusing a moved subtree does not recreate unused deleted ancestors", () => {
	let state = placeImportedSource(emptySourceOrganization(), "s1", "Course/Sub/a.md", fresh);
	const root = state.folders[0]!.id, sub = state.folders[1]!.id;
	state = apply(state, { action: "move", kind: "folder", id: sub, parentId: null });
	state = apply(state, { action: "delete-folder", id: root });
	state = placeImportedSource(state, "s2", "Course/Sub/b.md", fresh);
	assert.equal(state.folders.length, 1);
	assert.equal(state.placements.s2?.folderId, sub);
});

it("cycles and missing parents are refused; moving never changes a source key", () => {
	let state = placeImportedSource(emptySourceOrganization(), "s1", "A/B/C/a.md", fresh);
	const [a, b, c] = state.folders.map((f) => f.id);
	assert.equal(canMoveFolder(state, a!, c!), false);
	assert.equal(canMoveFolder(state, a!, a!), false);
	assert.throws(() => apply(state, { action: "move", kind: "folder", id: a, parentId: c }), /descendants/);
	assert.throws(() => apply(state, { action: "move", kind: "source", id: "s1", parentId: "missing" }), /no longer exists/);
	state = apply(state, { action: "move", kind: "source", id: "s1", parentId: b });
	assert.deepEqual(Object.keys(state.placements), ["s1"]);
});

it("only structurally empty folders can be removed; an empty source record still makes a folder nonempty", () => {
	let state = placeImportedSource(emptySourceOrganization(), "s1", "A/B/a.md", fresh);
	const a = state.folders[0]!.id, b = state.folders[1]!.id;
	assert.equal(folderIsEmpty(state, b, new Set(["s1"])), false);
	assert.throws(() => apply(state, { action: "delete-folder", id: b }), /Only empty/);
	assert.throws(() => apply(state, { action: "delete-folder", id: a }), /Only empty/);
	state = apply(state, { action: "move", kind: "source", id: "s1", parentId: null });
	state = apply(state, { action: "delete-folder", id: b });
	assert.equal(state.folders.length, 1);
	assert.equal(state.placements.s1?.folderId, null);
});

it("moves drop stale order so moved items sort at the top of their new level", () => {
	let state = placeImportedSource(emptySourceOrganization(), "s1", "A/a.md", fresh);
	const a = state.folders[0]!.id;
	state = placeImportedSource(state, "s2", "B/b.md", fresh);
	const b = state.folders[1]!.id;
	state = apply(state, { action: "reorder", parentId: null, kind: "folder", ids: [b, a] });
	assert.equal(state.folders.find((f) => f.id === b)?.order, 0);
	assert.equal(state.folders.find((f) => f.id === a)?.order, 1);
	state = apply(state, { action: "reorder", parentId: a, kind: "session", ids: ["s1"] });
	state.placements.s1 = { ...state.placements.s1!, name: "Custom", order: 3 };
	state.placements.s2 = { folderId: null, name: "Root title", order: 5 };

	state = apply(state, { action: "move", kind: "source", id: "s1", parentId: b });
	assert.deepEqual(state.placements.s1, { folderId: b, name: "Custom" });
	state = apply(state, { action: "move", kind: "source", id: "s1", parentId: null });
	assert.deepEqual(state.placements.s1, { folderId: null, name: "Custom" });
	state = apply(state, { action: "move", kind: "source", id: "s2", parentId: null });
	assert.deepEqual(state.placements.s2, { folderId: null, name: "Root title" });

	state = apply(state, { action: "move", kind: "folder", id: b, parentId: a });
	const moved = state.folders.find((f) => f.id === b)!;
	assert.equal(moved.parentId, a);
	assert.equal(Object.hasOwn(moved, "order"), false);
	assert.equal(state.folders.find((f) => f.id === a)?.order, 1, "unmoved parent keeps its order");
	assert.deepEqual(parseSourceOrganization(state), state);
});

it("deleting an empty folder drops order from sources returned to root", () => {
	let state = placeImportedSource(emptySourceOrganization(), "s1", "A/a.md", fresh);
	const a = state.folders[0]!.id;
	// A placement for an ID outside sourceIds is tolerated by folderIsEmpty,
	// so delete-folder relocates it to root; its order must be dropped.
	state.placements.s1 = { folderId: a, name: "Kept title", order: 4 };
	state = applyOrganizationAction(state, { action: "delete-folder", id: a }, new Set(), fresh());
	assert.deepEqual(state.placements.s1, { folderId: null, name: "Kept title" });
	assert.equal(state.folders.length, 0);
	assert.deepEqual(parseSourceOrganization(state), state);
});

it("action validation rejects invalid shapes, but trims nonempty names like session renaming", () => {
	for (const raw of [null, [], {}, { action: "create-folder", name: "", parentId: null }, { action: "create-folder", name: "x" }, { action: "move", kind: "node", id: "x", parentId: null }, { action: "rename-source", id: "x", name: 4 }]) assert.throws(() => parseOrganizationAction(raw));
	assert.deepEqual(parseOrganizationAction({ action: "rename-source", id: "s1", name: "  New name  " }), { action: "rename-source", id: "s1", name: "New name" });
});

it("corrupt/newer organization refuses instead of silently resetting or allowing cycles", () => {
	for (const raw of [{ version: 2, folders: [], placements: {} }, { version: 1, folders: [{ id: "a", name: "A", parentId: "a", createdAt: "x" }], placements: {} }, { version: 1, folders: [], placements: { s: { folderId: "gone" } } }]) assert.throws(() => parseSourceOrganization(raw), /invalid or newer/);
});

it("reorder action parses valid shapes and rejects invalid kinds/ids/parents", () => {
	assert.deepEqual(parseOrganizationAction({ action: "reorder", parentId: null, kind: "session", ids: [] }),
		{ action: "reorder", parentId: null, kind: "session", ids: [] });
	assert.deepEqual(parseOrganizationAction({ action: "reorder", parentId: "f1", kind: "folder", ids: ["a", "b"] }),
		{ action: "reorder", parentId: "f1", kind: "folder", ids: ["a", "b"] });
	for (const raw of [
		{ action: "reorder", kind: "session", ids: [] },
		{ action: "reorder", parentId: 1, kind: "session", ids: [] },
		{ action: "reorder", parentId: null, kind: "source", ids: [] },
		{ action: "reorder", parentId: null, kind: "session", ids: "a" },
		{ action: "reorder", parentId: null, kind: "session", ids: ["a", ""] },
		{ action: "reorder", parentId: null, kind: "session", ids: ["a", 2] },
		{ action: "reorder", parentId: null, kind: "session", ids: ["a", "a"] },
	]) assert.throws(() => parseOrganizationAction(raw));
});

it("organization parsing validates optional numeric order fields", () => {
	const ok = { version: 1, folders: [{ id: "a", name: "A", parentId: null, createdAt: "x", order: 0 }], placements: { s: { folderId: "a", order: 1.5 } } };
	assert.deepEqual(parseSourceOrganization(ok), ok);
	const legacy = { version: 1, folders: [{ id: "a", name: "A", parentId: null, createdAt: "x" }], placements: { s: { folderId: "a" } } };
	assert.deepEqual(parseSourceOrganization(legacy), legacy);
	for (const raw of [
		{ version: 1, folders: [{ id: "a", name: "A", parentId: null, createdAt: "x", order: "1" }], placements: {} },
		{ version: 1, folders: [{ id: "a", name: "A", parentId: null, createdAt: "x", order: Number.NaN }], placements: {} },
		{ version: 1, folders: [{ id: "a", name: "A", parentId: null, createdAt: "x", order: Infinity }], placements: {} },
		{ version: 1, folders: [], placements: { s: { folderId: null, order: "1" } } },
		{ version: 1, folders: [], placements: { s: { folderId: null, order: -Infinity } } },
	]) assert.throws(() => parseSourceOrganization(raw), /invalid or newer/);
});

it("reorder writes order across the listed level only, preserving placement names and folders", () => {
	let state = placeImportedSource(emptySourceOrganization(), "s1", "A/a.md", fresh);
	const root = state.folders[0]!.id;
	state = placeImportedSource(state, "s2", "B/b.md", fresh);
	const other = state.folders[1]!.id;
	state = placeImportedSource(state, "s3", "A/Sub/c.md", fresh);
	const sub = state.folders[2]!.id;
	state = apply(state, { action: "move", kind: "source", id: "s2", parentId: null });
	state.placements.s1 = { ...state.placements.s1!, name: "Custom" };
	// Root sessions: only s2 (s1 lives in root folder A, s3 in A/Sub).
	state = apply(state, { action: "reorder", parentId: null, kind: "session", ids: ["s2"] });
	assert.deepEqual(state.placements.s2, { folderId: null, order: 0 });
	assert.equal(state.placements.s3?.order, undefined, "nested sessions untouched");
	// Folder A holds s1; reorder inside A keeps the name and touches only A's sessions.
	state = apply(state, { action: "reorder", parentId: root, kind: "session", ids: ["s1"] });
	assert.deepEqual(state.placements.s1, { folderId: root, name: "Custom", order: 0 });
	assert.deepEqual(state.placements.s2, { folderId: null, order: 0 }, "other levels untouched");
	// Folder reorder within root: root folders are A (root) and B (other).
	state = apply(state, { action: "reorder", parentId: null, kind: "folder", ids: [other, root] });
	assert.equal(state.folders.find((f) => f.id === other)?.order, 0);
	assert.equal(state.folders.find((f) => f.id === root)?.order, 1);
	assert.equal(state.folders.find((f) => f.id === sub)?.order, undefined);
	// Subfolder level reorder.
	const nested = placeImportedSource(emptySourceOrganization(), "x", "P/Q/r.md", fresh);
	const p = nested.folders[0]!.id;
	const reordered = apply(nested, { action: "reorder", parentId: p, kind: "folder", ids: [nested.folders[1]!.id] });
	assert.equal(reordered.folders[1]?.order, 0);
	assert.deepEqual(parseSourceOrganization(reordered), reordered);
});

it("reorder rejects missing parents and incomplete, extra, duplicate or unknown IDs", () => {
	let state = placeImportedSource(emptySourceOrganization(), "s1", "A/a.md", fresh);
	const root = state.folders[0]!.id;
	state = placeImportedSource(state, "s2", "B/b.md", fresh);
	state = apply(state, { action: "move", kind: "source", id: "s2", parentId: null });
	const reorderAction = (parentId: string | null, kind: "session" | "folder", ids: string[]) =>
		applyOrganizationAction(state, { action: "reorder", parentId, kind, ids }, new Set(["s1", "s2", "s3"]), fresh());
	assert.throws(() => reorderAction("missing", "session", ["s2"]), /no longer exists/);
	assert.throws(() => reorderAction(null, "session", ["s2"]), /every item/);
	assert.throws(() => reorderAction(null, "session", ["s2", "s3", "s1"]), /every item/);
	assert.throws(() => reorderAction(null, "session", ["s2", "s2"]), /every item/);
	assert.throws(() => reorderAction(null, "session", ["s2", "unknown"]), /every item/);
	assert.throws(() => reorderAction(root, "session", []), /every item/);
	assert.throws(() => reorderAction(null, "folder", [root]), /every item/);
	assert.throws(() => reorderAction(null, "folder", [root, root]), /every item/);
});
