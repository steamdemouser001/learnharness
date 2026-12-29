"use client";

import { createContext, useContext, useMemo } from "react";
import { ToolContentResponse } from "@/components/ai-elements/message";
import { mdComponents } from "@/components/md-blocks";
import { cn } from "@/lib/utils";

/** Per-question state the inline blank slots read. In edit mode values are
 *  the learner's current inputs; in read-only mode (answered cards) results
 *  marks each slot right/wrong. */
export interface BlankAnswerState {
	values: readonly string[];
	results?: readonly boolean[];
	editable: boolean;
	onChange?: (index: number, value: string) => void;
	onSubmit?: () => void;
}

const BlankContext = createContext<BlankAnswerState | null>(null);

/** Convert validated `{{n}}` placeholders into a private inline tag the
 *  Streamdown component map renders inside the question's markdown flow
 *  (splitting the markdown would break paragraphs and inline math). */
export function blankMarkup(question: string): string {
	return question.replace(/\{\{(\d+)\}\}/g, (_match, index: string) => `<lh-blank data-index="${index}"></lh-blank>`);
}

function BlankSlot({ index }: { index: number }) {
	const state = useContext(BlankContext);
	const value = state?.values[index - 1] ?? "";
	if (!state) return <span className="mx-0.5 inline-block border-b-2 border-border px-2 align-baseline">____</span>;
	if (!state.editable) {
		const result = state.results?.[index - 1];
		return (
			<span
				data-testid="blank-answer"
				data-blank-index={index}
				data-correct={result === undefined ? undefined : String(result)}
				className={cn(
					"mx-0.5 inline-block min-w-10 max-w-full break-words rounded-sm border-b-2 bg-transparent px-1.5 align-baseline font-medium",
					result === undefined ? "border-border text-foreground" : result ? "border-success text-success" : "border-error text-error",
				)}
			>
				{value || "____"}
			</span>
		);
	}
	return (
		<input
			type="text"
			data-testid="blank-input"
			data-blank-index={index}
			aria-label={`Blank ${index}`}
			value={value}
			onChange={(event) => state.onChange?.(index, event.currentTarget.value)}
			onKeyDown={(event) => {
				if (event.key === "Enter") {
					event.preventDefault();
					state.onSubmit?.();
				}
			}}
			autoComplete="off"
			spellCheck={false}
			style={{ width: `${Math.max(5, Math.min(28, value.length + 2))}ch` }}
			className="lh-blank-input mx-0.5 inline-block h-7 max-w-full rounded-sm border-b-2 border-primary/50 bg-primary/5 px-1.5 align-baseline text-[0.95em] text-foreground outline-none placeholder:text-muted-foreground/50 focus:border-primary focus:bg-primary/10"
		/>
	);
}

function BlankTag(props: Record<string, unknown>) {
	const index = Number(props["data-index"]);
	if (!Number.isInteger(index) || index < 1) return null;
	return <BlankSlot index={index} />;
}

/** Stable identity: MessageResponse memoizes its plugin chain on this object.
 *  hast-util-sanitize names HTML attributes as hast properties (`dataIndex`),
 *  and the component receives them back as the `data-index` prop. */
const BLANK_ALLOWED_TAGS = { "lh-blank": ["dataIndex"] };

export function BlankQuestion({ question, state }: { question: string; state: BlankAnswerState }) {
	const markup = useMemo(() => blankMarkup(question), [question]);
	// Merge at render time: md-blocks participates in a module cycle through
	// the artifact cards and question-dock, so reading it at module init
	// hits the temporal dead zone.
	const components = useMemo(() => ({ ...mdComponents, "lh-blank": BlankTag }), []);
	return (
		<BlankContext.Provider value={state}>
			<ToolContentResponse components={components} allowedTags={BLANK_ALLOWED_TAGS}>
				{markup}
			</ToolContentResponse>
		</BlankContext.Provider>
	);
}
