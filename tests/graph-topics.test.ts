import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discoverTopics, neighborhood } from '../components/graph-topics.ts';

const graph = {
	propositions: ['矩阵乘法','矩阵转置','向量','供应','需求','价格','孤立'].map((name,i) => ({id:String(i),name})),
	logicalEdges: [['0','2'],['1','2'],['3','5'],['4','5']].map(([from,to]) => ({from:from!,to:to!})),
	impLinks: [{id:'joint',premises:['0','1'],conclusion:'2'}],
};
test('related topics stay separate, stable and free of synthetic nodes', () => {
	const topics = discoverTopics(graph);
	assert.deepEqual(topics.map(t => t.members.slice().sort()), [['0','1','2'],['3','4','5']]);
	assert.deepEqual(discoverTopics({...graph,propositions:graph.propositions.slice().reverse()}),topics);
});
test('rare Chinese terms bridge disconnected notes without grouping all singletons', () => {
	assert.deepEqual(discoverTopics({...graph,logicalEdges:[],impLinks:[]}).map(t => t.members),[['0','1']]);
});
test('focus includes sibling premises, not unrelated chains', () => {
	assert.deepEqual(neighborhood(graph,'0').sort(),['0','1','2']);
});
