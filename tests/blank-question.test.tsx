/**
 * Fill-in-the-blank quizzes: authoring contract, client-side grading, and
 * the inline dock/answered-card rendering. Pure core + static render only.
 */
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { describe, it, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseHTML } from "linkedom";
import { Value } from "typebox/value";
import { QuestionDock } from "../components/question-dock.tsx";
import { AnsweredCard } from "../components/answered-card.tsx";
import { newAnswerResult } from "../src/core/native-messages.ts";
import { sessionMarkdown } from "../src/core/session-markdown.ts";
import { validatePluginBuiltinSubmissionAnswer } from "../src/core/plugin-submissions.ts";
import {
	blankPlaceholdersToGaps,
	buildAnswer,
	compactAnswerForModel,
	emptyDockSelection,
	gradeBlanks,
	isBlankCorrect,
	normalizeBlankAnswer,
	parseQuizInput,
	quizInputProblems,
	quizInputSchema,
	type QuestionData,
} from "../src/core/index.ts";

const blankInput = {
	type: "check",
	nodeId: "chain-rule",
	question: "The derivative of $\\sin(2x)$ is {{1}}, and its value at $x=0$ is {{2}}.",
	explanation: "Chain rule: $2\\cos(2x)$; at $x=0$ this is $2$.",
	blanks: [{ accept: ["2cos(2x)", "2 cos(2x)"] }, { accept: ["2"] }],
};

describe("fill-in-the-blank authoring contract", () => {
	it("accepts a valid blank quiz and rejects choice-only leftovers", () => {
		assert.deepEqual(quizInputProblems(blankInput), []);
		assert.equal(Value.Check(quizInputSchema, blankInput), true);
		const withOptions = { ...blankInput, options: [{ label: "A" }, { label: "B" }] };
		assert.match(quizInputProblems(withOptions).join(" "), /mutually exclusive/);
		const withCorrect = { ...blankInput, correctAnswer: "a" };
		assert.match(quizInputProblems(withCorrect).join(" "), /correctAnswer/);
	});

	it("requires one {{n}} placeholder per blank, in order", () => {
		const missing = { ...blankInput, question: "No gaps here." };
		assert.match(quizInputProblems(missing).join(" "), /must mark each blank/);
		const outOfOrder = { ...blankInput, question: "First {{2}}, then {{1}}." };
		assert.match(quizInputProblems(outOfOrder).join(" "), /must mark each blank/);
		const extra = { ...blankInput, question: "A {{1}} B {{2}} C {{3}}." };
		assert.match(quizInputProblems(extra).join(" "), /must mark each blank/);
	});

	it("requires every blank to carry a non-empty accepted answer", () => {
		const empty = { ...blankInput, blanks: [{ accept: ["x"] }, { accept: [] }] };
		assert.match(quizInputProblems(empty).join(" "), /accept is empty/);
		const blankValue = { ...blankInput, blanks: [{ accept: ["x"] }, { accept: ["  "] }] };
		assert.match(quizInputProblems(blankValue).join(" "), /accept\[0\] is empty/);
	});

	it("still requires options + correctAnswer in choice mode", () => {
		const noOptions = { type: "check", nodeId: "n", question: "?", explanation: "e", correctAnswer: "a" };
		assert.equal(Value.Check(quizInputSchema, noOptions), true);
		assert.match(quizInputProblems(noOptions).join(" "), /at least 2 answer options/);
	});
});

describe("fill-in-the-blank parsing and grading", () => {
	it("parseQuizInput accepts the blank shape", () => {
		const parsed = parseQuizInput(blankInput);
		assert.ok(parsed);
		assert.deepEqual(parsed!.blanks, blankInput.blanks);
		assert.equal(parsed!.options, undefined);
	});

	it("normalizes case, whitespace, and full-width forms", () => {
		assert.equal(normalizeBlankAnswer("  2  Cos(2x) "), "2 cos(2x)");
		assert.equal(normalizeBlankAnswer("２"), "2");
		assert.equal(isBlankCorrect("2COS(2X)", { accept: ["2cos(2x)"] }), true);
		assert.equal(isBlankCorrect("", { accept: ["2"] }), false);
		assert.equal(isBlankCorrect("2", { accept: [""] }), false);
	});

	it("grades every blank and builds the answer record", () => {
		assert.deepEqual(gradeBlanks(["2 cos(2x)", "3"], blankInput.blanks), [
			{given: "2 cos(2x)", correct: true},
			{given: "3", correct: false},
		]);
		const qd: QuestionData = {
			id: "b1",
			kind: "quiz",
			questionType: "check",
			question: blankInput.question,
			mode: "blanks",
			options: [],
			blanks: blankInput.blanks,
			explanation: blankInput.explanation,
			createdAt: new Date().toISOString(),
		};
		const answer = buildAnswer(qd, { blanks: ["2COS(2x)", "2"], thinking: "chain rule", confidence: 90 });
		assert.equal(answer.correct, true);
		assert.deepEqual(answer.blanks, [
			{given: "2COS(2x)", correct: true},
			{given: "2", correct: true},
		]);
		const wrong = buildAnswer(qd, { blanks: ["2cos(2x)", "3"] });
		assert.equal(wrong.correct, false);
		const compact = compactAnswerForModel(wrong);
		assert.equal(compact.correct, false);
		assert.deepEqual(compact.blanks, [
			{given: "2cos(2x)", correct: true},
			{given: "3", correct: false},
		]);
		const dontKnow = buildAnswer(qd, { dontKnow: true });
		assert.equal(dontKnow.correct, false);
		assert.equal(dontKnow.blanks, undefined);
	});

	it("renders placeholders as gaps for text-only surfaces", () => {
		assert.equal(blankPlaceholdersToGaps("A {{1}} B {{2}}."), "A ____ B ____.");
		assert.equal(blankPlaceholdersToGaps("no gaps"), "no gaps");
	});

	it("plugin builtin submissions carry blanks and validate the count", () => {
		const qd: QuestionData = {
			id: "b1", kind: "quiz", question: blankInput.question, mode: "blanks", options: [], blanks: blankInput.blanks, createdAt: "now",
		};
		const request = validatePluginBuiltinSubmissionAnswer(qd, { blanks: ["2cos(2x)", "2"], images: [] });
		assert.deepEqual(request.blanks, ["2cos(2x)", "2"]);
		assert.throws(() => validatePluginBuiltinSubmissionAnswer(qd, { blanks: ["2"], images: [] }), /Every blank/);
		assert.throws(() => validatePluginBuiltinSubmissionAnswer(qd, { text: "x", images: [] }), /not applicable/);
		assert.deepEqual(validatePluginBuiltinSubmissionAnswer(qd, { dontKnow: true, images: [] }).dontKnow, true);
	});

	it("the session export lists each blank with its given text and verdict", () => {
		const qd: QuestionData = {
			id: "b1", kind: "quiz", question: blankInput.question, mode: "blanks", options: [], blanks: blankInput.blanks,
			explanation: blankInput.explanation, createdAt: new Date().toISOString(),
		};
		const call = {
			id: "a1", role: "assistant",
			content: [{ type: "toolCall", id: "b1", name: "quiz", arguments: blankInput }],
			api: "openai-completions", provider: "openrouter", model: "test",
			usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, stopReason: "stop", timestamp: Date.now(),
		} as never;
		const answer = newAnswerResult("b1", "quiz", buildAnswer(qd, { blanks: ["2cos(2x)", "3"] }, "quiz"));
		const md = sessionMarkdown([call, answer], { anchors: false, learnerRecord: true });
		assert.match(md, /\*\*Q:\*\* The derivative of \$\\sin\(2x\)\$ is ____, and its value at \$x=0\$ is ____\./);
		assert.match(md, /\*\*Blanks:\*\*/);
		assert.match(md, /1\. "2cos\(2x\)" \*\(correct\)\*/);
		assert.match(md, /2\. "3" \*\(incorrect — accepted: 2\)\*/);
	});
});

describe("fill-in-the-blank rendering", () => {
	const inputBase = {
		question: "The derivative of $\\sin(2x)$ is {{1}}, and its value at $x=0$ is {{2}}.",
		explanation: "Chain rule.",
		blanks: [{ accept: ["2cos(2x)"] }, { accept: ["2"] }],
		type: "check",
		nodeId: "chain-rule",
	};

	it("the pending dock renders one inline input per blank", () => {
		const html = renderToStaticMarkup(
			<QuestionDock toolName="quiz" toolCallId="blank1" input={inputBase as never} expanded onExpand={() => {}} onSubmit={() => {}} />,
		);
		assert.match(html, /data-testid="blank-input" data-blank-index="1"/);
		assert.match(html, /data-testid="blank-input" data-blank-index="2"/);
		assert.ok(!html.includes("{{1}}"), "placeholders are replaced by inputs");
		assert.ok(html.includes("fill in the blanks"));
		assert.ok(html.includes('data-testid="pick-images-button"'), "the dock offers image upload");
	});

	it("the answered card shows given text and per-blank correctness", () => {
		const qd: QuestionData = {
			id: "blank1",
			kind: "quiz",
			questionType: "check",
			question: inputBase.question,
			mode: "blanks",
			options: [],
			blanks: inputBase.blanks,
			explanation: inputBase.explanation,
			createdAt: new Date().toISOString(),
		};
		const answer = buildAnswer(qd, { blanks: ["2cos(2x)", "3"] });
		const html = renderToStaticMarkup(
			<AnsweredCard answer={{ ...answer, tool: "quiz" }} input={inputBase} toolCallId="blank1" toolName="quiz" />,
		);
		assert.match(html, /data-testid="answered-blank" data-correct="true"/);
		assert.match(html, /data-testid="answered-blank" data-correct="false"/);
		assert.ok(html.includes("incorrect"));
		assert.ok(html.includes("2cos(2x)"));
	});
});

test("submitting the restored blank draft produces the graded record", async () => {
	const dom = parseHTML("<html><body></body></html>");
	Object.assign(globalThis, {
		window: dom.window, document: dom.document, Node: dom.window.Node, HTMLElement: dom.window.HTMLElement,
		Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true,
	});
	const { createRoot } = await import("react-dom/client");
	const host = document.createElement("div");
	document.body.append(host);
	const root = createRoot(host);
	let submitted: ReturnType<typeof buildAnswer> | undefined;
	const input = {
		type: "check",
		nodeId: "chain-rule",
		question: "The derivative of $\\sin(2x)$ is {{1}}, and its value at $x=0$ is {{2}}.",
		explanation: "Chain rule.",
		blanks: [{ accept: ["2cos(2x)"] }, { accept: ["2"] }],
	};
	try {
		await act(async () => {
			root.render(
				<QuestionDock
					toolName="quiz"
					toolCallId="blank-live"
					input={input as never}
					expanded
					onExpand={() => {}}
					onSubmit={(answer) => { submitted = answer; }}
					initialDraft={{
						selection: emptyDockSelection(),
						thinking: "chain rule",
						other: "",
						text: "",
						blanks: ["2COS(2x)", "2"],
						confidenceIndex: 2,
					}}
				/>,
			);
		});
		const inputs = [...host.querySelectorAll<HTMLInputElement>('[data-testid="blank-input"]')];
		assert.equal(inputs.length, 2);
		assert.deepEqual(inputs.map((element) => element.value), ["2COS(2x)", "2"]);
		const submitButton = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
		assert.equal(submitButton.disabled, false);
		const form = host.querySelector("form")!;
		await act(async () => { form.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); });
		assert.ok(submitted);
		assert.equal(submitted!.kind, "quiz");
		assert.equal(submitted!.correct, true);
		assert.equal(submitted!.thinking, "chain rule");
		assert.deepEqual(submitted!.blanks, [
			{given: "2COS(2x)", correct: true},
			{given: "2", correct: true},
		]);
	} finally {
		await act(async () => root.unmount());
		host.remove();
	}
});
