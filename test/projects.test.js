// 執行：node --test test/*.test.js（不需要安裝任何東西）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ctx = { URL, structuredClone, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../lib/shared.js'), 'utf8'), ctx);
const { DN } = ctx;
const plain = (x) => JSON.parse(JSON.stringify(x));
const entry = (over) => ({ id: 'e', createdAt: new Date(2026, 11, 31, 15, 32).getTime(), content: 'hi', project: 'A', type: '心得', ...over });

test('讀專案：舊心得、多個專案、沒填、兩個欄位不一致', () => {
  assert.deepEqual(plain(DN.projectsOf(entry())), ['A']);
  assert.deepEqual(plain(DN.projectsOf(entry({ projects: ['A', 'B'] }))), ['A', 'B']);
  assert.deepEqual(plain(DN.projectsOf(entry({ project: '' }))), [DN.OVERALL_PROJECT]);
  assert.deepEqual(plain(DN.projectsOf(entry({ project: 'C', projects: ['A', 'B'] }))), ['C']);
});

test('寫專案：project 是第一個，只有一個時不留 projects', () => {
  assert.deepEqual(plain(DN.withProjects(entry(), [' B ', 'A', 'B', ''])), { ...entry(), project: 'B', projects: ['B', 'A'] });
  assert.deepEqual(plain(DN.withProjects(entry({ projects: ['A', 'B'] }), ['B'])), { ...entry(), project: 'B' });
  assert.equal(DN.withProjects(entry(), []).project, DN.OVERALL_PROJECT);
});

test('Markdown：一個專案時跟以前一樣，多個時多一行 projects', () => {
  assert.ok(!DN.entryToMarkdown(entry()).includes('projects:'));
  assert.match(DN.entryToMarkdown(entry({ projects: ['A', 'B'] })), /project: "?A"?\nprojects: \["?A"?, "?B"?\]\n/);
});

test('給 Claude 的 prompt：有共同心得才提醒不要重複計算', () => {
  assert.ok(!DN.journalToClaudePrompt([entry()], 'resume').includes('共同心得'));
  assert.match(DN.journalToClaudePrompt([entry({ projects: ['A', 'B'] })], 'resume'), /共同心得/);
});

test('排序：依專案、類型，同組照原本順序，不改到原陣列', () => {
  const list = [
    entry({ id: '1', project: 'B', type: '不存在的類型' }),
    entry({ id: '2', project: 'A', projects: ['A', 'B'], type: DN.JOURNAL_TYPES[1] }),
    entry({ id: '3', project: 'A', type: DN.JOURNAL_TYPES[0] }),
    entry({ id: '4', project: 'B', type: DN.JOURNAL_TYPES[0] }),
  ];
  const ids = (sort) => DN.sortEntries(list, sort).map((e) => e.id).join('');
  assert.equal(ids(null), '1234');
  assert.equal(ids({ col: 'projects', dir: 1 }), '3214');
  assert.equal(ids({ col: 'projects', dir: -1 }), '1423');
  assert.equal(ids({ col: 'type', dir: 1 }), '3421');
  assert.equal(ids({ col: 'type', dir: -1 }), '1234');
  assert.equal(list.map((e) => e.id).join(''), '1234');
});
