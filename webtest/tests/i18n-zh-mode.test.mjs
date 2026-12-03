import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { loadApp, WEB_ROOT, settle } from '../lib/load-app.mjs';

// The static HTML shell (web/index.html) is written in English. In Chinese mode
// (localStorage loopforge.lang = 'zh') i18n.js swaps each exact string back to
// Chinese once, using the English -> Chinese map window.LF_I18N_ZH from
// i18n-zh.js. In the default English mode that map must never be consulted.

const HAN = /[\u3400-\u9fff]/;
const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip', 'data-tooltip', 'data-meta'];

// [selector, attribute (null = text), English, Chinese]; the Chinese column is the Chinese-mode contract.
const PROBES = [
  ['.rail-btn[data-view="collaboration"] .rail-label', null, 'AI workspace', 'AI 工作台'], // i18n:zh-fixture
  ['.rail-btn[data-view="observability"] .rail-label', null, 'Usage', '统计'], // i18n:zh-fixture
  ['.rail-btn[data-view="issues"] .rail-label', null, 'Requirements list', '需求列表'], // i18n:zh-fixture
  ['.rail-btn[data-view="approvals"] .rail-label', null, 'Needs my confirmation', '待我确认'], // i18n:zh-fixture
  ['.rail-btn[data-view="runs"] .rail-label', null, 'Runs', '运行记录'], // i18n:zh-fixture
  ['.rail-btn[data-view="settings"] .rail-label', null, 'Settings', '设置'], // i18n:zh-fixture
  ['.rail-btn[data-view="collaboration"]', 'data-tooltip', 'Open AI Workbench', '打开 AI 工作台'], // i18n:zh-fixture
  ['.rail-btn[data-view="collaboration"]', 'aria-label', 'AI workspace', 'AI 工作台'], // i18n:zh-fixture
  ['#collabSearchToggle', 'title', 'Search and filter tasks', '搜索与筛选任务'], // i18n:zh-fixture
  ['.nav[data-view="assistant"]', 'title', 'AI assistant', 'AI 助手'], // i18n:zh-fixture
  ['.nav[data-view="bots"]', 'aria-label', 'Channels', '通道管理'], // i18n:zh-fixture
  ['.personal-settings-heading h1', null, 'Personal settings', '个人配置'], // i18n:zh-fixture
  ['#platformView h1', null, 'Platform admin', '平台管理'], // i18n:zh-fixture
  ['#dashboardView h1', null, 'Work overview', '工作总览'], // i18n:zh-fixture
  ['#dashboardView .eyebrow', null, 'Daily entry points', '日常入口'], // i18n:zh-fixture
  ['#dashNewRequirement', null, '+ New requirement', '＋ 新建需求'], // i18n:zh-fixture
  ['#refreshDashboard', null, '↻ Refresh', '↻ 刷新'], // i18n:zh-fixture
  ['#dashImportTAPD', null, 'Import from TAPD', '导入 TAPD'], // i18n:zh-fixture
  ['#dashNewRun', null, 'Open requirements list', '打开需求列表'], // i18n:zh-fixture
  ['#returnToQuickAccess', null, 'Back to quick start', '返回快速接入'], // i18n:zh-fixture
  ['#runButton', null, '▶ Run flow', '▶ 运行流程'], // i18n:zh-fixture
  ['.collaboration-tasks h3', null, 'Task runs', '任务运行'], // i18n:zh-fixture
  ['label[for="runInput"]', null, 'Task input', '任务输入'], // i18n:zh-fixture
  ['#reqMarkdownHint', null, 'Supports Markdown and pasting images', '支持 Markdown 和粘贴图片'], // i18n:zh-fixture
  ['.boot-loader-text', null, 'Opening the workbench…', '正在进入工作台…'], // i18n:zh-fixture
];

const read = (document, [selector, attr]) => {
  const el = document.querySelector(selector);
  assert.ok(el, `static element ${selector} exists`);
  return (attr ? el.getAttribute(attr) : el.textContent).trim();
};

// Every non-empty text node and attribute value of the static shell, skipping
// what i18n.js never touches (scripts, styles, code, user-authored regions).
function staticStrings(document) {
  const out = new Set();
  const skipTag = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE', 'NOSCRIPT']);
  const skipSel = '[data-i18n-skip],.monaco-editor,.xterm,.log-line,.run-log,.markdown-body,[contenteditable="true"]';
  const walk = (node) => {
    if (node.nodeType === 3) {
      const value = node.nodeValue.trim();
      if (value) out.add(value);
      return;
    }
    if (node.nodeType !== 1 || skipTag.has(node.tagName) || node.closest(skipSel)) return;
    for (const name of ATTRS) if (node.getAttribute(name)) out.add(node.getAttribute(name).trim());
    node.childNodes.forEach(walk);
  };
  walk(document.body);
  out.add(document.title);
  return out;
}

test('Chinese mode: the document language, static labels and attributes are Chinese', async (t) => {
  const app = await loadApp({ lang: 'zh' });
  t.after(app.close);
  const { document, window } = app;

  // (a) language flags
  assert.equal(document.documentElement.lang, 'zh-CN');
  assert.equal(document.documentElement.dataset.lang, 'zh');
  assert.equal(window.lfLang(), 'zh');
  assert.equal(window.lfT('中文', 'English'), '中文'); // i18n:zh-fixture

  // (b) nav items, titles, aria-labels, tooltips and headings are swapped
  for (const probe of PROBES) {
    assert.equal(read(document, probe), probe[3], `${probe[0]} ${probe[1] || 'text'}`);
  }
  assert.equal(document.title, 'LoopForge · AI 协作交付平台'); // i18n:zh-fixture
  assert.ok(window.LF_I18N_ZH['Settings'], 'the English -> Chinese map is loaded');
});

test('Chinese mode: none of the spot-checked English static labels survive', async (t) => {
  const english = await loadApp();
  t.after(english.close);
  const before = staticStrings(english.document);
  const labels = [...new Set(PROBES.map(([, , en]) => en))];
  assert.ok(labels.length >= 20, `${labels.length} labels spot-checked`);
  // The check is only meaningful while the English shell really holds these strings.
  for (const label of labels) assert.ok(before.has(label), `English shell holds "${label}"`);

  const chinese = await loadApp({ lang: 'zh' });
  t.after(chinese.close);
  const after = staticStrings(chinese.document);
  const survivors = labels.filter((label) => after.has(label));
  assert.deepEqual(survivors, [], 'English labels left in Chinese mode');
  // A swapped label shows its Chinese form instead.
  for (const [, , , zh] of PROBES) assert.ok(after.has(zh), `Chinese shell holds "${zh}"`);
});

// i18n.js skips TEXTAREA while walking, but English mode still translates the
// attributes of a textarea (its placeholder or aria-label). Chinese mode must
// do the same: the requirement composer would otherwise show its English
// placeholder next to Chinese labels.
test('Chinese mode swaps the placeholder and aria-label of a textarea', async (t) => {
  const app = await loadApp({ lang: 'zh' });
  t.after(app.close);
  const input = app.document.querySelector('#chatInput');
  assert.equal(input.getAttribute('aria-label'), '需求描述'); // i18n:zh-fixture
  assert.match(input.getAttribute('placeholder'), /^要做什么/); // i18n:zh-fixture
  assert.match(app.document.querySelector('#runInput').getAttribute('placeholder'), HAN);
});

// A page of its own, so the swap can be observed with a real MutationObserver.
async function shellPage(lang, body, map) {
  const dom = new JSDOM(`<!doctype html><html data-lang="${lang}"><head><title>Settings</title></head><body>${body}</body></html>`, {
    runScripts: 'outside-only',
    url: 'http://127.0.0.1/',
  });
  const context = dom.getInternalVMContext();
  const accessed = [];
  dom.window.LF_I18N_ZH = new Proxy(map, {
    get(target, key) { accessed.push(String(key)); return target[key]; },
    has(target, key) { accessed.push(String(key)); return key in target; },
    getOwnPropertyDescriptor(target, key) { accessed.push(String(key)); return Reflect.getOwnPropertyDescriptor(target, key); },
  });
  for (const file of ['i18n-en.js', 'i18n.js']) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file }).runInContext(context);
  }
  await settle(2);
  return { dom, document: dom.window.document, accessed };
}

const SHELL = `
  <button id="save" title="Cancel" aria-label="Save">Save</button>
  <span id="padded"> Save </span>
  <span id="unknown">Not in the map</span>
  <span id="skipped" data-i18n-skip>Save</span>
  <code id="code">Save</code>
  <div class="markdown-body"><p id="markdown">Save</p></div>`;
const MAP = { Save: '保存', Cancel: '取消', Settings: '设置' }; // i18n:zh-fixture

test('Chinese mode swaps exact strings once and leaves user-authored regions alone', async () => {
  const { dom, document } = await shellPage('zh', SHELL, MAP);
  assert.equal(document.querySelector('#save').textContent, '保存'); // i18n:zh-fixture
  assert.equal(document.querySelector('#save').getAttribute('title'), '取消'); // i18n:zh-fixture
  assert.equal(document.querySelector('#save').getAttribute('aria-label'), '保存'); // i18n:zh-fixture
  assert.equal(document.title, '设置'); // i18n:zh-fixture
  // Surrounding whitespace is kept, only the trimmed string is replaced.
  assert.equal(document.querySelector('#padded').textContent, ' 保存 '); // i18n:zh-fixture
  // A string that is not an exact key is left as it is.
  assert.equal(document.querySelector('#unknown').textContent, 'Not in the map');
  // Marked data, code and rendered markdown are never rewritten.
  assert.equal(document.querySelector('#skipped').textContent, 'Save');
  assert.equal(document.querySelector('#code').textContent, 'Save');
  assert.equal(document.querySelector('#markdown').textContent, 'Save');
  // Nothing observes later changes, so text added afterwards stays as written.
  const later = document.createElement('span');
  later.textContent = 'Save';
  document.body.append(later);
  await settle(2);
  assert.equal(later.textContent, 'Save');
  dom.window.close();
});

test('English mode never reads the English -> Chinese map', async () => {
  const { dom, document, accessed } = await shellPage('en', SHELL, MAP);
  assert.deepEqual(accessed, [], 'LF_I18N_ZH is not consulted in English mode');
  assert.equal(document.documentElement.dataset.lang, 'en');
  assert.equal(document.querySelector('#save').textContent, 'Save');
  assert.equal(document.querySelector('#save').getAttribute('title'), 'Cancel');
  assert.equal(document.querySelector('#padded').textContent, ' Save ');
  assert.equal(document.title, 'Settings');
  const later = document.createElement('span');
  later.textContent = 'Save';
  document.body.append(later);
  await settle(2);
  assert.equal(later.textContent, 'Save');
  dom.window.close();

  const control = await shellPage('zh', SHELL, MAP);
  assert.ok(control.accessed.length > 0, 'the same probe does see the map in Chinese mode');
  control.dom.window.close();
});

test('English mode renders the full shell in English with no Chinese in the labels it spot-checks', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const { document } = app;
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(document.documentElement.dataset.lang, 'en');
  assert.equal(app.window.lfLang(), 'en');
  for (const probe of PROBES) {
    const value = read(document, probe);
    assert.equal(value, probe[2], `${probe[0]} ${probe[1] || 'text'}`);
    assert.ok(!HAN.test(value), `Chinese left in ${probe[0]}`);
  }
  // Language-switch controls keep their own Chinese labels in both languages.
  assert.equal(document.querySelector('[data-lang-value="zh"]').textContent, '中'); // i18n:zh-fixture
  assert.equal(document.querySelector('#langToggle').getAttribute('aria-label'), '中文 / English'); // i18n:zh-fixture
});
