import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { loadApp, WEB_ROOT, settle } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;

async function languageWindow(html = '', extra = [], lang = 'en') {
  const dom = new JSDOM(`<!doctype html><html data-lang="${lang}"><body>${html}</body></html>`, {
    runScripts: 'outside-only',
    url: 'http://127.0.0.1/',
  });
  for (const file of ['i18n-en.js', 'i18n.js', ...extra]) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file })
      .runInContext(dom.getInternalVMContext());
  }
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  return dom;
}

// The new-issue composer hint is static markup and runs.js rewrites the live
// state text on every refresh. Both are native English by default.
test('The new-issue markdown hint and the runs live state are native English', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const doc = app.document;

  assert.equal(doc.querySelector('#reqMarkdownHint').textContent.trim(), 'Supports Markdown and pasting images');

  // "No LOOPs in progress" would mislabel runs as LOOPs.
  const live = doc.querySelector('#runsLiveState [data-live-text]');
  app.evaluate(`state.data.runs=[];renderRunOverview()`);
  assert.equal(live.textContent.trim(), 'No runs in progress');
  app.evaluate(`state.data.runs=[{id:'run-live',executionContext:{projectId:'project-1'},status:'running',workflowId:'flow-1',createdAt:new Date().toISOString()}];renderRunOverview()`);
  assert.equal(live.textContent.trim(), 'Updating live');

  for (const el of doc.querySelectorAll('#reqMarkdownHint, #runsLiveState')) {
    assert.ok(!HAN.test(el.textContent), `left Chinese in ${el.outerHTML}`);
  }
});

test('Chinese mode swaps the static hint and renders the live state in Chinese', async (t) => {
  const app = await loadApp({ lang: 'zh' });
  t.after(app.close);
  const doc = app.document;
  // i18n:zh-fixture
  assert.equal(doc.querySelector('#reqMarkdownHint').textContent.trim(), '支持 Markdown 和粘贴图片');
  const live = doc.querySelector('#runsLiveState [data-live-text]');
  app.evaluate(`state.data.runs=[];renderRunOverview()`);
  assert.equal(live.textContent.trim(), '暂无进行中的运行'); // i18n:zh-fixture
  app.evaluate(`state.data.runs=[{id:'run-live',executionContext:{projectId:'project-1'},status:'running',workflowId:'flow-1',createdAt:new Date().toISOString()}];renderRunOverview()`);
  assert.equal(live.textContent.trim(), '实时更新中'); // i18n:zh-fixture
  await settle();
});

// Legacy and server text can still arrive in Chinese; the dictionary rewrites it.
test('English mode still rewrites legacy Chinese live-state text through the dictionary', async () => {
  // i18n:zh-fixture
  const dom = await languageWindow(`
    <span id="runsLiveState" class="run-live"><span data-live-text>暂无进行中的运行</span></span>`);
  const live = dom.window.document.querySelector('[data-live-text]');
  assert.equal(live.textContent.trim(), 'No runs in progress');
  assert.ok(!HAN.test(live.textContent), `left Chinese in ${live.outerHTML}`);

  // The runs list and the run detail share one phrase for the active state.
  live.textContent = '实时更新中'; // i18n:zh-fixture
  await new Promise((resolve) => dom.window.setTimeout(resolve, 0));
  assert.equal(live.textContent.trim(), 'Live updates');
  dom.window.close();
});

async function approvalsWindow(lang = 'en') {
  const dom = await languageWindow('', [], lang);
  const w = dom.window;
  w.escapeHTML = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  w.isScriptWorkflowNode = () => false;
  w.failedNodeDef = (run) => (typeof run === 'object' ? { id: 'review', name: 'review' } : null);
  w.humanContextFieldHTML = () => '<textarea data-human-context rows="3"></textarea>';
  new vm.Script(await readFile(path.join(WEB_ROOT, 'app/approvals.js'), 'utf8'), { filename: 'app/approvals.js' })
    .runInContext(dom.getInternalVMContext());
  return dom;
}

// The retry label is one whole lfT pair: stitching "add context and retry" to
// "failed step" breaks English word order ("Add context and retryFailed step").
test('Failed-step retry button is one whole sentence', async () => {
  const dom = await approvalsWindow();
  const w = dom.window;
  const host = w.document.createElement('div');
  host.innerHTML = w.failedResumePanelHTML({ id: 'run-1' });
  w.document.body.append(host);

  const label = host.querySelector('button').textContent.trim();
  assert.equal(label, 'Add context and retry failed step');
  assert.ok(!HAN.test(label), `left Chinese in ${label}`);

  // A script node has no context field, so the label is the shorter form.
  w.isScriptWorkflowNode = () => true;
  const scriptHost = w.document.createElement('div');
  scriptHost.innerHTML = w.failedResumePanelHTML({ id: 'run-2' });
  w.document.body.append(scriptHost);
  assert.equal(scriptHost.querySelector('button').textContent.trim(), 'Retry failed step');
  dom.window.close();
});

test('Failed-step retry button keeps its Chinese pair in Chinese mode', async () => {
  const dom = await approvalsWindow('zh');
  const w = dom.window;
  assert.match(w.failedResumePanelHTML({ id: 'run-1' }), /补充信息并重试失败节点/); // i18n:zh-fixture
  w.isScriptWorkflowNode = () => true;
  assert.match(w.failedResumePanelHTML({ id: 'run-2' }), />重试失败节点</); // i18n:zh-fixture
  dom.window.close();
});

// Legacy Chinese button text (an older cached page or a server-rendered card)
// still comes out as one English sentence, not as stitched fragments.
test('English mode rewrites legacy Chinese retry labels as whole sentences', async () => {
  // i18n:zh-fixture
  const dom = await languageWindow('<button id="full">补充信息并重试失败节点</button><button id="short">重试失败节点</button>');
  const doc = dom.window.document;
  assert.equal(doc.querySelector('#full').textContent.trim(), 'Add context and retry failed step');
  assert.equal(doc.querySelector('#short').textContent.trim(), 'Retry failed step');
  dom.window.close();
});
