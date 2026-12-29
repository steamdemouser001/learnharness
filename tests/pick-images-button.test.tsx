/**
 * Image upload buttons: the chat composer, question dock (ask/thinking) and
 * practice dock all expose the picker; picked files join the same in-memory
 * draft as pasted images.
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { ChatSessionComposer } from "../components/composer.tsx";
import { LearnerImageStrip, PickImagesButton, useLearnerImageClipboard } from "../components/learner-image-clipboard.tsx";

test("the chat composer renders the image upload control", () => {
	const html = renderToStaticMarkup(
		<ChatSessionComposer
			busy={false}
			value=""
			revision={0}
			onChange={() => {}}
			onSend={() => {}}
			onStop={() => {}}
			sendAllowed
			dictationActive={false}
		/>,
	);
	assert.match(html, /data-testid="pick-images-button"/);
	assert.match(html, /accept="image\/png,image\/jpeg,image\/webp,image\/gif"/);
});

function Harness() {
	const clipboard = useLearnerImageClipboard(true);
	return (
		<div>
			<LearnerImageStrip clipboard={clipboard} />
			<PickImagesButton clipboard={clipboard} />
		</div>
	);
}

test("the picker opens the file input and a chosen image joins the draft strip", async () => {
	const dom = parseHTML("<html><body></body></html>");
	Object.assign(globalThis, {
		window: dom.window, document: dom.document, Node: dom.window.Node, HTMLElement: dom.window.HTMLElement,
		Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true,
	});
	const { createRoot } = await import("react-dom/client");
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	try {
		await act(async () => { root.render(<Harness />); });
		const button = host.querySelector<HTMLButtonElement>('[data-testid="pick-images-button"]')!;
		const fileInput = host.querySelector<HTMLInputElement>('[data-testid="pick-images-input"]')!;
		assert.equal(button.disabled, false);
		let opened = false;
		fileInput.addEventListener("click", () => { opened = true; });
		await act(async () => { button.click(); });
		assert.equal(opened, true, "clicking the button opens the picker");
		const file = new dom.window.File([new Uint8Array([1, 2, 3])], "chosen.png", { type: "image/png" });
		Object.defineProperty(fileInput, "files", { configurable: true, value: [file] });
		await act(async () => { fileInput.dispatchEvent(new dom.window.Event("change", { bubbles: true })); });
		const strip = host.querySelector('[data-testid="pending-images"]');
		assert.ok(strip, "the picked image shows in the pending strip");
		assert.match(strip!.innerHTML, /chosen\.png/);
	} finally {
		await act(async () => root.unmount());
		host.remove();
	}
});
