import type { GraphSnapshot } from '@/src/core';

type Input = Pick<GraphSnapshot, 'logicalEdges' | 'impLinks'> & { propositions: readonly {id: string; name: string}[] };
export type Topic = { id: string; label: string; members: string[] };

// One local-moving modularity pass per round. Chain links dominate; rare
// shared name fragments connect related concepts across different sources.
export function discoverTopics(graph: Input): Topic[] {
	const names = new Map(graph.propositions.map(n => [n.id, n.name]));
	const ids = [...names.keys()].sort();
	const edges = new Map(ids.map(id => [id, new Map<string, number>()]));
	function link(a: string, b: string, weight: number) {
		if (a === b || !edges.has(a) || !edges.has(b)) return;
		for (const [x, y] of [[a,b], [b,a]] as const) {
			const row = edges.get(x)!;
			row.set(y, Math.min(6, (row.get(y) ?? 0) + weight));
		}
	}
	for (const e of graph.logicalEdges) link(e.from, e.to, 4);
	const terms = new Map<string, string[]>();
	for (const id of ids) {
		const tokens = new Set<string>();
		for (const word of names.get(id)!.normalize('NFKC').toLowerCase().match(/[a-z][a-z0-9]{2,}|[\p{Script=Han}]{2,}/gu) ?? []) {
			if (/^[a-z]/.test(word)) {
				if (!/^(the|and|for|from|with|how|what|why|into|this|that)$/.test(word)) tokens.add(word);
			} else for (let i = 1; i < word.length; i++) {
				const pair = word.slice(i-1, i+1);
				if (!/[的与和是了在]|^(原理|概念|定义|方法|基本|如何|什么|作用|区别)$/.test(pair)) tokens.add(pair);
			}
		}
		for (const token of tokens) {
			const hits = terms.get(token) ?? [];
			hits.push(id);
			terms.set(token,hits);
		}
	}
	for (const hits of terms.values()) {
		if (hits.length > Math.min(24, Math.max(4, ids.length / 6))) continue;
		for (let i = 0; i < hits.length; i++) for (let j = 0; j < i; j++) link(hits[i]!, hits[j]!, 1.5 / (hits.length-1));
	}
	const degree = new Map(ids.map(id => [id, [...edges.get(id)!.values()].reduce((a,b) => a+b,0)]));
	const total = [...degree.values()].reduce((a,b) => a+b,0) || 1;
	const mass = new Map(degree);
	const owner = new Map(ids.map(id => [id,id]));
	for (let round = 0; round < 12; round++) {
		let moved = false;
		for (const id of ids) {
			const old = owner.get(id)!;
			const d = degree.get(id)!;
			mass.set(old, mass.get(old)! - d);
			const votes = new Map<string,number>();
			for (const [neighbor,w] of edges.get(id)!) {
				const group = owner.get(neighbor)!;
				votes.set(group, (votes.get(group) ?? 0) + w);
			}
			const score = (group: string) => (votes.get(group) ?? 0) - d * mass.get(group)! / total;
			let best = old;
			for (const group of [...votes.keys()].sort()) if (score(group) > score(best) + 1e-8) best = group;
			if (best !== old) moved = true;
			owner.set(id,best);
			mass.set(best, mass.get(best)! + d);
		}
		if (!moved) break;
	}
	const groups = new Map<string,string[]>();
	for (const id of ids) {
		const key = owner.get(id)!;
		const members = groups.get(key) ?? [];
		members.push(id);
		groups.set(key,members);
	}
	return [...groups.values()].filter(m => m.length > 1).map(members => {
		const id = `topic:${members[0]}`;
		members.sort((a,b) => degree.get(b)! - degree.get(a)!);
		return {id, members, label: names.get(members[0]!)!};
	}).sort((a,b) => b.members.length - a.members.length);
}

// Preserve entire multi-premise arguments, including sibling premises.
export function neighborhood(graph: Input, id: string) {
	const ids = new Set([id]);
	for (const e of graph.logicalEdges) if (e.from === id || e.to === id) {
		ids.add(e.from);
		ids.add(e.to);
	}
	for (const chain of graph.impLinks) if (chain.conclusion === id || chain.premises.includes(id)) {
		for (const p of chain.premises) ids.add(p);
		ids.add(chain.conclusion);
	}
	return [...ids];
}

// Spread the largest groups around the hue wheel first. The directory and
// canvas share the same order, independent of filtering and camera motion.
export function groupHues(groups: readonly {id: string}[]) {
	return new Map(groups.map(({id}, i) => [id, Math.round((211 + i * 137.508) % 360)]));
}
