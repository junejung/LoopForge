import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { loadApp, settle, WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff]/;
const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip', 'data-tooltip'];

// A page in English mode: i18n.js still rewrites legacy Chinese copy with i18n-en.js.
async function englishPage(html) {
  const dom = new JSDOM(html.replace('<html', '<html data-lang="en"'), { runScripts: 'outside-only', url: 'http://127.0.0.1/' });
  for (const file of ['i18n-en.js', 'i18n.js']) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file }).runInContext(dom.getInternalVMContext());
  }
  return dom.window;
}

function leftoverChinese(roots) {
  const left = [];
  for (const root of roots) {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (el.closest('[data-i18n-skip]')) continue;
      for (const node of el.childNodes) if (node.nodeType === 3 && HAN.test(node.nodeValue)) left.push(node.nodeValue.trim());
      for (const name of ATTRS) {
        const value = el.getAttribute(name);
        if (value && HAN.test(value)) left.push(`${name}="${value}"`);
      }
    }
  }
  return left;
}

test('English mode leaves no Chinese in the navigation, the top bar or the Personal settings heading', async () => {
  const window = await englishPage(await readFile(path.join(WEB_ROOT, 'index.html'), 'utf8'));
  const { document } = window;
  const roots = [...document.querySelectorAll('#platformRail, #settingsSidebar, .topbar, #settingsView .page-heading')];
  assert.equal(roots.length, 4);
  assert.deepEqual(leftoverChinese(roots), []);
  assert.equal(document.querySelector('#settingsSidebar [data-view="settings"] .nav-label').textContent, 'Personal settings');
  assert.equal(document.querySelector('#platformRail [data-view="observability"]').dataset.tooltip, 'Usage');
  window.close();
});

test('English mode shows every page title natively and Chinese mode keeps the Chinese titles', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const titles = app.evaluate('viewTitles()');
  assert.ok(Object.keys(titles).length > 10);
  assert.deepEqual(Object.entries(titles).filter(([, title]) => HAN.test(title)), []);
  assert.equal(titles.settings, 'Personal settings');
  const zhApp = await loadApp({ lang: 'zh', dispatchReady: false });
  t.after(zhApp.close);
  const zhTitles = zhApp.evaluate('viewTitles()');
  assert.deepEqual(Object.keys(zhTitles), Object.keys(titles));
  assert.deepEqual(Object.entries(zhTitles).filter(([, title]) => !HAN.test(title) && !/^[A-Za-z ]+$/.test(title)), []);
  assert.equal(zhTitles.settings, '个人配置'); // i18n:zh-fixture
});

// Titles and hints saved or cached in Chinese by an older build still go through the dictionary.
test('English mode still translates legacy Chinese navigation titles and hints', async (t) => {
  const zhApp = await loadApp({ lang: 'zh', dispatchReady: false });
  t.after(zhApp.close);
  const window = await englishPage('<html><body></body></html>');
  t.after(() => window.close());
  const untranslated = Object.entries(zhApp.evaluate('viewTitles()')).filter(([, zh]) => HAN.test(window.lfTranslate(zh)));
  assert.deepEqual(untranslated, []);
  for (const text of ['收起设置导航', '展开设置导航', '收起导航', '展开导航', '返回首页', '拖动调整侧栏宽度，双击恢复默认', '调整侧栏宽度', // i18n:zh-fixture
    'alice (alice) · 点击查看个人信息', '当前为访客身份 · 点击查看个人信息', '认证换票未通过 · 点击查看个人信息', // i18n:zh-fixture
    '重试策略', '合并请求', '这次运行已有评测在进行']) { // i18n:zh-fixture
    assert.doesNotMatch(window.lfTranslate(text), HAN, text);
  }
});

test('English mode shows the LOOP evaluation and writeback action natively', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const window = await englishPage('<html><body></body></html>');
  t.after(() => window.close());
  const panel = window.document.createElement('div');
  panel.innerHTML = app.evaluate("runEvalPaneHTML({id:'run-english',status:'succeeded'})");
  window.document.body.append(panel);
  await new Promise(resolve => window.setTimeout(resolve, 0));

  assert.equal(panel.querySelector('h3').textContent, 'LOOP run evaluation');
  assert.deepEqual(leftoverChinese([panel]), []);
  // Legacy Chinese copy from older servers and cached pages still goes through the dictionary.
  assert.equal(window.lfTranslate('打开 LOOP'), 'Open LOOP'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('暂时无法打开回写后的 LOOP，请刷新后再试。'), // i18n:zh-fixture
    'Could not open the updated LOOP. Refresh and try again.');
});

test('English mode shows the personal settings credential panel and the hints that point to it natively', async (t) => {
  const app = await loadApp({ lang: 'en', dispatchReady: false });
  t.after(app.close);
  const window = await englishPage('<html><body></body></html>');
  const panel = window.document.createElement('div');
  panel.innerHTML = app.evaluate('credentialPanelHTML({})');
  window.document.body.append(panel);
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  assert.deepEqual(leftoverChinese([panel]), []);
  assert.match(panel.textContent, /personal/i);
  // Legacy Chinese hints (older servers, cached messages) still go through the dictionary.
  for (const text of ['需由责任人本人在个人配置中配置', '个人配置 · 一次配齐', '打开个人配置 →', 'CodeBuddy 使用个人配置中保存的 API Key', // i18n:zh-fixture
    '到个人配置补充 Codex API Key', '将使用个人配置中的 API 凭证', '已切换；请先到个人配置补充该 CLI 的 API Key', '去个人配置配置', // i18n:zh-fixture
    '请先在个人配置中配置自己的 CodeBuddy API Key', '请先配置个人 CodeBuddy API Key', // i18n:zh-fixture
    '使用仓库进行需求分析、访问私有代码或提交 PR 前，请先配置 Git 访问令牌。LOOP 使用需求责任人的 Token，未指定时使用项目 Owner 的 Token。', // i18n:zh-fixture
    // The shared-key refusal lists the allowed models, so only its two sentences are in the dictionary.
    '平台共享 CodeBuddy 支持以下模型（glm-5.1、kimi-k2.6）。使用其他模型时，请选择已配置个人凭据的执行器']) { // i18n:zh-fixture
    assert.doesNotMatch(window.lfTranslate(text), HAN, text);
  }
  assert.equal(window.lfTranslate('平台共享 CodeBuddy 支持以下模型（glm-5.1、kimi-k2.6）。使用其他模型时，请选择已配置个人凭据的执行器'), // i18n:zh-fixture
    'Platform-shared CodeBuddy supports these models (glm-5.1, kimi-k2.6). For other models, select an executor with your own credentials');
  window.close();
});

// How a requirement that never ran will be handled: native English in English mode, Chinese in Chinese mode.
for (const lang of ['en', 'zh']) {
test(`${lang === 'en' ? 'English' : 'Chinese'} mode shows how a requirement that never ran will be handled in its own language`, async (t) => {
  const app = await loadApp({ lang, dispatchReady: false });
  t.after(app.close);
  await settle(6);
  const copy = JSON.parse(app.evaluate(`
    const pid=state.projectFilter||state.data.projects[0].id;
    const none={id:'iss-none',projectId:pid,number:61,kind:'requirement',source:'local',status:'backlog',title:'x',sopMode:'none'};
    const bound={...none,id:'iss-sop',sopMode:'',workflowId:state.data.workflows[0].id};
    state.data.tasks=[];state.data.runs=[];
    const outcome=issueOutcome(none),actor=issueActor(none);
    JSON.stringify([outcome.title,outcome.short,outcome.body,actor.title,actor.sub,
      issueTriggerLabel(none,{issue:none},false),issueTriggerLabel(bound,{issue:bound},false)]);
  `));
  assert.ok(copy.length > 0);
  for (const text of copy.filter(Boolean)) {
    if (lang === 'en') assert.doesNotMatch(text, HAN, text);
  }
  if (lang === 'zh') assert.ok(copy.some((text) => HAN.test(text)), JSON.stringify(copy));
});
}
