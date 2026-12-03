import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const root = new URL('../../web/', import.meta.url);
const html = readFileSync(new URL('bot-approve.html', root), 'utf8').replace(/<script[^>]*><\/script>/, '');
const boot = readFileSync(new URL('boot.js', root), 'utf8');
const script = readFileSync(new URL('bot-approve.js', root), 'utf8');
const id = 'ab'.repeat(16);

function page(routes, hash = `#draft=${id})`, lang = '') {
  const dom = new JSDOM(html, { url: `http://127.0.0.1/bot-approve.html${hash}`, runScripts: 'outside-only' });
  // boot.js defines lfT from the saved language before the page script runs.
  if (lang) dom.window.localStorage.setItem('loopforge.lang', lang);
  dom.window.eval(boot);
  const calls = [];
  dom.window.fetch = async (path, options = {}) => {
    const method = options.method || 'GET';
    calls.push({ path, method, body: options.body ? JSON.parse(options.body) : undefined });
    const key = `${method} ${String(path).split('?')[0]}`;
    const [status, body] = routes[key] || [404, { error: 'not found' }];
    return { ok: status < 300, status, json: async () => structuredClone(typeof body === 'function' ? body() : body) };
  };
  dom.window.eval(script);
  return { dom, calls, text: () => dom.window.document.getElementById('content').textContent, $: (s) => dom.window.document.querySelector(s) };
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
const pending = { id, status: 'pending', botName: 'Dev Bot', projectName: 'Project One', operations: ['1. Save requirement: Improve login'], expiresAt: '2026-11-19T12:00:00Z' };

test('approval page confirms once and shows the result', async () => {
  let state = pending;
  const p = page({
    'GET /api/auth/current': [200, { user: { id: 43 } }],
    [`GET /api/bot-drafts/${id}`]: [200, () => state],
    [`POST /api/bot-drafts/${id}/confirm`]: [200, () => (state = { ...pending, status: 'executed', results: ['Completed: Save requirement: Improve login'] })],
  });
  await settle();
  assert.match(p.text(), /Save requirement: Improve login/);
  assert.match(p.text(), /Dev Bot/);
  assert.equal(p.dom.window.location.hash, '', 'draft id removed from the address bar');
  p.$('#confirm').click();
  await settle();
  assert.match(p.text(), /Executed/);
  assert.match(p.text(), /Completed: Save requirement/);
  assert.equal(p.calls.filter((c) => c.method === 'POST').length, 1);
  assert.equal(p.$('#confirm'), null);
});

test('approval page shows invalidation and login requirements', async () => {
  const invalid = page({
    'GET /api/auth/current': [200, { user: { id: 43 } }],
    [`GET /api/bot-drafts/${id}`]: [200, pending],
    [`POST /api/bot-drafts/${id}/confirm`]: [409, { error: 'The action is no longer valid: the chat account link was removed or changed', code: 'draft_invalidated', draft: { ...pending, status: 'cancelled', reason: 'The chat account link was removed or changed' } }],
  });
  await settle();
  invalid.$('#confirm').click();
  await settle();
  assert.match(invalid.text(), /Cancelled/);
  assert.match(invalid.text(), /no longer valid/);
  const guest = page({ 'GET /api/auth/current': [200, { user: null, loginUrl: '/login' }] });
  await settle();
  assert.match(guest.text(), /Sign in with the platform account/);
  const bad = page({}, '#draft=xyz');
  await settle();
  assert.match(bad.text(), /This confirmation link is invalid/);
});

test('approval page lets the user pick the LOOP of a new requirement and start it', async () => {
  const draft = { ...pending, newIssues: [{ index: 0, title: 'Save requirement: Improve login', workflowId: '', defaultWorkflowId: 'wf-dev', defaultWorkflowName: 'Dev delivery' }], workflows: [{ id: 'wf-dev', name: 'Dev delivery' }, { id: 'wf-fix', name: 'Bug fix' }, { id: 'tpl', name: 'Generic · Backend delivery' }] };
  const p = page({
    'GET /api/auth/current': [200, { user: { id: 43 } }],
    [`GET /api/bot-drafts/${id}`]: [200, draft],
    [`POST /api/bot-drafts/${id}/confirm`]: [200, { ...pending, status: 'executed', results: ['Completed: Save requirement: Improve login (LOOP: Bug fix)', 'Started: Bug fix (run run-1)'] }],
  });
  await settle();
  const select = p.$('.sop select.wf');
  assert.equal(p.$('.sop select.repo'), null, 'no repository field without repositories');
  assert.equal(select.value, '', 'project default selected');
  assert.equal(select.options[0].textContent, 'Project default LOOP (Dev delivery)');
  assert.equal(select.options.length, 4);
  select.value = 'wf-fix';
  p.$('.sop input[type=checkbox]').checked = true;
  p.$('#confirm').click();
  await settle();
  const post = p.calls.find((c) => c.method === 'POST');
  assert.deepEqual(post.body, { choices: [{ index: 0, workflowId: 'wf-fix', start: true }] });
  assert.match(p.text(), /Started: Bug fix/);
  assert.equal(p.dom.window.document.querySelectorAll('li.ok').length, 2);
});

test('approval page lets the user pick the repository of a new requirement', async () => {
  const draft = { ...pending, newIssues: [{ index: 0, title: 'Save requirement: Improve login', workflowId: '', defaultWorkflowName: 'Dev delivery', repositoryId: '', defaultRepositoryName: 'lf-loop-sandbox' }], workflows: [{ id: 'wf-dev', name: 'Dev delivery' }], repositories: [{ id: 'repo-main', name: 'lf-loop-sandbox' }, { id: 'repo-web', name: 'web-console' }] };
  const p = page({
    'GET /api/auth/current': [200, { user: { id: 43 } }],
    [`GET /api/bot-drafts/${id}`]: [200, draft],
    [`POST /api/bot-drafts/${id}/confirm`]: [200, { ...pending, status: 'executed', results: ['Completed: Save requirement: Improve login (repository: web-console) (LOOP: Dev delivery)'] }],
  });
  await settle();
  assert.match(p.text(), /Repository and LOOP for new requirements/);
  const repo = p.$('.sop select.repo');
  assert.equal(repo.value, '', 'project default repository selected');
  assert.equal(repo.options[0].textContent, 'Project default repository (lf-loop-sandbox)');
  assert.equal(repo.options.length, 3);
  repo.value = 'repo-web';
  p.$('#confirm').click();
  await settle();
  const post = p.calls.find((c) => c.method === 'POST');
  assert.deepEqual(post.body, { choices: [{ index: 0, workflowId: '', start: false, repositoryId: 'repo-web' }] });
  assert.match(p.text(), /repository: web-console/);
});

test('approval page offers no default repository when the project has none', async () => {
  const draft = { ...pending, newIssues: [{ index: 0, title: 'Save requirement: Improve login', workflowId: '', defaultWorkflowName: 'Dev delivery', repositoryId: 'repo-web' }], repositories: [{ id: 'repo-web', name: 'web-console' }] };
  const p = page({ 'GET /api/auth/current': [200, { user: { id: 43 } }], [`GET /api/bot-drafts/${id}`]: [200, draft] });
  await settle();
  const repo = p.$('.sop select.repo');
  assert.equal(repo.options[0].textContent, 'No repository (project has no default)');
  assert.equal(repo.value, 'repo-web', 'repository named in chat preselected');
});

test('approval page marks only successful result lines and keeps legacy Chinese results', async () => {
  const draft = {
    ...pending, status: 'failed',
    results: [
      'Completed: Save requirement: Improve login',
      'Started: Bug fix (run run-1)',
      'Not completed: Save requirement: Improve search (write failed)',
      'Not started: Bug fix (no runner available)',
      '已完成：保存需求：登录优化', // i18n:zh-fixture legacy servers and stored drafts
      '已启动：缺陷修复（运行 run-1）', // i18n:zh-fixture
    ],
  };
  const p = page({
    'GET /api/auth/current': [200, { user: { id: 43 } }],
    [`GET /api/bot-drafts/${id}`]: [200, draft],
  });
  await settle();
  const classes = [...p.dom.window.document.querySelectorAll('#content ol:last-of-type li')].map((li) => li.className);
  assert.deepEqual(classes, ['ok', 'ok', 'error', 'error', 'ok', 'ok']);
});

// Chinese mode keeps the original wording. i18n:zh-fixture
test('approval page renders in Chinese when the saved language is Chinese', async () => {
  let state = pending;
  const p = page({
    'GET /api/auth/current': [200, { user: { id: 43 } }],
    [`GET /api/bot-drafts/${id}`]: [200, () => state],
    [`POST /api/bot-drafts/${id}/confirm`]: [200, () => (state = { ...pending, status: 'executed', results: ['Completed: Save requirement: Improve login'] })],
  }, `#draft=${id}`, 'zh');
  await settle();
  assert.match(p.text(), /确认执行/); // i18n:zh-fixture
  p.$('#confirm').click();
  await settle();
  assert.match(p.text(), /已执行/); // i18n:zh-fixture
  const bad = page({}, '#draft=xyz', 'zh');
  await settle();
  assert.match(bad.text(), /确认链接无效/); // i18n:zh-fixture
});
