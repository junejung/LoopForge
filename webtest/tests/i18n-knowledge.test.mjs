import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { loadApp, settle, WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;
const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip', 'data-tooltip'];

async function englishPage() {
  const dom = new JSDOM('<html data-lang="en"><body></body></html>', { runScripts: 'outside-only', url: 'http://127.0.0.1/' });
  for (const file of ['i18n-en.js', 'i18n.js']) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file }).runInContext(dom.getInternalVMContext());
  }
  return dom.window;
}

// Chinese left in product copy; user data (data-i18n-data) may stay Chinese.
function leftoverChinese(root) {
  const left = [];
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.closest('[data-i18n-data],[data-i18n-skip],code')) continue;
    for (const node of el.childNodes) if (node.nodeType === 3 && HAN.test(node.nodeValue)) left.push(node.nodeValue.trim());
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      if (value && HAN.test(value)) left.push(`${name}="${value}"`);
    }
  }
  return left;
}

// Chinese titles and names below are user data typed by the team: English mode must show them as written.
const CHAT_TITLE = '先查一下库存估值相关的规则（INV-RULE-9），然后实现'; // i18n:zh-fixture
// Callers without a title: the server falls back to the kind name (English now, Chinese in rows stored by older servers).
const NATIVE_FALLBACKS = { chat: 'Personal conversation', scheduled: 'Scheduled task' };
const LEGACY_FALLBACKS = { chat: '个人对话', scheduled: '定时任务' }; // i18n:zh-fixture
const knowledgeRoutes = (fallback) => [
  { method: 'GET', path: '/api/knowledge/connectors', body: [{
    id: 'kb_obs', name: '团队 Obsidian 笔记', type: 'obsidian', endpoint: 'http://127.0.0.1:27123', // i18n:zh-fixture
    enabled: true, secretConfigured: true, config: { timeoutSec: 30 },
  }] },
  { method: 'GET', path: '/api/knowledge/usage', body: {
    totalCalls: 6, totalDocumentCalls: 4, totalCitedCount: 1,
    connectors: [{ connectorId: 'kb_obs', connectorName: '团队 Obsidian 笔记', callCount: 6 }], // i18n:zh-fixture
    documents: [{
      connectorId: 'kb_obs', connectorName: '团队 Obsidian 笔记', sourceName: '库存系统', documentId: 'doc-1', // i18n:zh-fixture
      title: '库存估值说明', searchHitCount: 2, readCount: 2, citedCount: 1, callCount: 4, // i18n:zh-fixture
      topCallers: [
        { kind: 'sop', label: '库存缺陷修复 LOOP', subLabel: '开发实现 · 开发实现', callCount: 2, runId: 'run-1', nodeId: 'implement' }, // i18n:zh-fixture
        { kind: 'chat', label: CHAT_TITLE, subLabel: '个人对话', callCount: 1, sessionId: 'ses-1' }, // i18n:zh-fixture
      ],
    }, {
      connectorId: 'kb_obs', connectorName: '团队 Obsidian 笔记', sourceName: '库存系统', documentId: 'doc-2', // i18n:zh-fixture
      title: '发布与回滚', searchHitCount: 1, readCount: 0, citedCount: 0, callCount: 2, // i18n:zh-fixture
      topCallers: [
        // A LOOP run the team named like a kind: as typed, never replaced by the localized kind name.
        { kind: 'sop', label: '个人对话', callCount: 1, runId: 'run-named' }, // i18n:zh-fixture
        { kind: 'scheduled', label: fallback.scheduled, subLabel: fallback.scheduled, callCount: 1 },
        { kind: 'chat', label: fallback.chat, subLabel: fallback.chat, callCount: 1 },
      ],
    }],
  } },
  { method: 'GET', path: /^\/api\/knowledge\/usage\/events/, body: {
    total: 2, hasMore: false,
    items: [
      { id: 1, connectorId: 'kb_obs', connectorName: '团队 Obsidian 笔记', sourceName: '库存系统', documentId: 'doc-1', // i18n:zh-fixture
        title: '库存估值说明', action: 'read', query: '库存估值', cited: true, calledAt: '2026-11-27T10:30:00Z', // i18n:zh-fixture
        caller: { kind: 'sop', workflowName: '库存缺陷修复 LOOP', agentName: '开发实现', nodeName: '开发实现', runId: 'run-1', nodeId: 'implement' } }, // i18n:zh-fixture
      { id: 2, connectorId: 'kb_obs', connectorName: '团队 Obsidian 笔记', documentId: 'doc-1', title: '库存估值说明', // i18n:zh-fixture
        action: 'search', calledAt: '2026-11-27T10:31:00Z', caller: { kind: 'chat', sessionTitle: CHAT_TITLE, sessionId: 'ses-1' } },
    ],
  } },
];
const ROUTES = knowledgeRoutes(NATIVE_FALLBACKS);
const LEGACY_ROUTES = knowledgeRoutes(LEGACY_FALLBACKS);

async function renderEnglishKnowledge(t, prepare, routes = ROUTES) {
  const app = await loadApp({ lang: 'en', routes });
  t.after(app.close);
  app.evaluate("toast = () => {};");
  app.evaluate("switchView('knowledge')");
  await settle(12);
  if (prepare) await prepare(app);
  const en = await englishPage();
  t.after(() => en.close());
  const root = en.document.createElement('div');
  root.innerHTML = app.document.querySelector('#kbHeadDesc').outerHTML + app.document.querySelector('#knowledgeRoot').innerHTML;
  en.document.body.append(root);
  await new Promise(resolve => en.setTimeout(resolve, 0));
  return { app, root };
}

test('English mode leaves no Chinese copy in My knowledge bases (gallery, connector card, usage by document)', async (t) => {
  const { root } = await renderEnglishKnowledge(t);
  assert.deepEqual(leftoverChinese(root), []);
  const text = root.textContent.replace(/\s+/g, ' ');
  assert.match(text, /6 calls in total · 4 document hits\/reads · cited 1 time\b/);
  // Connector card: the label keeps its space before the user-named connector.
  assert.match(text, /Connector: 团队 Obsidian 笔记/); // i18n:zh-fixture
  assert.match(text, /Timeout: 30s/);
  assert.match(text, /Popular knowledge bases · Quick setup/);
  // User data is shown as written, not run through fragment translation.
  assert.ok(root.querySelector('.kb-card h3, h3[data-i18n-data]').textContent.includes('团队 Obsidian 笔记')); // i18n:zh-fixture
  const pills = [...root.querySelectorAll('.kb-usage-caller-name')].map(el => el.textContent);
  assert.deepEqual(pills, ['库存缺陷修复 LOOP · 开发实现', CHAT_TITLE, '个人对话', 'Scheduled task', 'Personal chat']); // i18n:zh-fixture
});

test('English mode leaves no Chinese copy in the knowledge call history and keeps user titles intact', async (t) => {
  const { root } = await renderEnglishKnowledge(t, async (app) => {
    app.document.querySelector('[data-kb-usage-tab="events"]').click();
    await settle(12);
  });
  assert.ok(root.querySelector('[data-kb-usage-events-table]'));
  assert.deepEqual(leftoverChinese(root), []);
  const text = root.textContent.replace(/\s+/g, ' ');
  assert.match(text, /Showing 2 of 2 \(up to 2,000 records from the last 30 days are kept per user\)/);
  const callers = [...root.querySelectorAll('.kb-usage-caller-main')].map(el => el.textContent);
  assert.deepEqual(callers, ['库存缺陷修复 LOOP', CHAT_TITLE]); // i18n:zh-fixture
  const subs = [...root.querySelectorAll('.kb-usage-caller-jump .kb-usage-doc-sub')].map(el => el.textContent);
  assert.deepEqual(subs, ['Implementation']);
});

// Chinese mode shows the kind name in Chinese whether the server sent the English or the legacy Chinese fallback.
for (const [label, routes] of [['English', ROUTES], ['legacy Chinese', LEGACY_ROUTES]]) {
  test(`Chinese-mode caller sub-labels drop repeated role/node names and the kind already shown on the badge (${label} server fallbacks)`, async (t) => {
    const app = await loadApp({ lang: 'zh', routes });
    t.after(app.close);
    app.evaluate("switchView('knowledge')");
    await settle(12);
    const names = [...app.document.querySelectorAll('.kb-usage-caller-name')].map(el => el.textContent);
    assert.deepEqual(names, ['库存缺陷修复 LOOP · 开发实现', CHAT_TITLE, '个人对话', '定时任务', '个人对话']); // i18n:zh-fixture
  });
}

test('English caller sub-labels drop repeated role/node names and the kind already shown on the badge', async (t) => {
  const { root } = await renderEnglishKnowledge(t);
  const names = [...root.querySelectorAll('.kb-usage-caller-name')].map(el => el.textContent);
  assert.deepEqual(names, ['库存缺陷修复 LOOP · 开发实现', CHAT_TITLE, '个人对话', 'Scheduled task', 'Personal chat']); // i18n:zh-fixture
});

for (const [label, routes] of [['current', ROUTES], ['legacy Chinese', LEGACY_ROUTES]]) {
  test(`English caller pills show the localized kind for ${label} server fallback names and use the shared wording`, async (t) => {
  const { root } = await renderEnglishKnowledge(t, undefined, routes);
  const pills = [...root.querySelectorAll('.kb-usage-caller-pill')];
  const scheduled = pills.find(el => el.querySelector('.kb-usage-caller-tag').textContent === 'Scheduled task');
  const chat = pills.filter(el => el.querySelector('.kb-usage-caller-tag').textContent === 'Personal chat').pop();
  assert.ok(scheduled && chat);
  assert.equal(scheduled.querySelector('.kb-usage-caller-name').textContent, 'Scheduled task');
  assert.equal(scheduled.getAttribute('title'), 'Scheduled task · Scheduled task');
  assert.equal(chat.querySelector('.kb-usage-caller-name').textContent, 'Personal chat');
  assert.equal(chat.getAttribute('title'), 'Personal chat · Personal chat');
  assert.deepEqual(leftoverChinese(root), []);
  });
}

test('English counts use singular forms for one item', async (t) => {
  const app = await loadApp({ lang: 'en', routes: ROUTES.map(r => r.path === '/api/knowledge/usage'
    ? { ...r, body: { ...r.body, totalCalls: 1, totalDocumentCalls: 1, totalCitedCount: 1, connectors: [{ connectorId: 'kb_obs', connectorName: '团队 Obsidian 笔记', callCount: 1 }] } } // i18n:zh-fixture
    : r) });
  t.after(app.close);
  app.evaluate("toast = () => {};");
  app.evaluate("switchView('knowledge')");
  await settle(12);
  const text = app.document.querySelector('#knowledgeRoot').textContent.replace(/\s+/g, ' ');
  assert.match(text, /1 call in total · 1 document hit\/read · cited 1 time\b/);
  assert.match(text, /\b1 call\b/);
  assert.doesNotMatch(text, /\b1 (calls|times|docs)\b/);
});

test('English linked-knowledge dialog keeps the unavailable-connector suffix in English', async (t) => {
  const app = await loadApp({ lang: 'en', routes: [{ method: 'GET', path: '/api/knowledge/reference-options', body: [] }] });
  t.after(app.close);
  app.evaluate("toast = () => {};");
  app.evaluate("window.editKnowledgeRefs('', [{ connectorId: 'kb_gone' }], async () => {})");
  await settle(12);
  const en = await englishPage();
  t.after(() => en.close());
  const root = en.document.createElement('div');
  const modal = app.document.querySelector('.kr-service')?.closest('.modal, [role="dialog"], .kr-modal') || app.document.querySelector('.kr-service').parentElement;
  root.innerHTML = modal.outerHTML;
  en.document.body.append(root);
  await new Promise(resolve => en.setTimeout(resolve, 0));
  const titles = [...root.querySelectorAll('.kr-service-title')].map(el => el.textContent);
  assert.deepEqual(titles, ['kb_gone (expired or unauthorized)']);
  const aria = root.querySelector('.kr-control[aria-label]').getAttribute('aria-label');
  assert.equal(aria, 'Allowed source IDs for kb_gone (expired or unauthorized)');
});
