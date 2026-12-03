import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { loadApp, settle, WEB_ROOT } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff「」，。：（）、；！？]/; // i18n:zh-fixture

const ATTRS = ['placeholder', 'title', 'aria-label', 'data-tip', 'data-tooltip'];

// Chinese left in product copy; user data (data-i18n-data, data-i18n-skip) may stay Chinese.
function leftoverChinese(root) {
  const left = [];
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.closest('[data-i18n-data],[data-i18n-skip],code,script,style')) continue;
    for (const node of el.childNodes) if (node.nodeType === 3 && HAN.test(node.nodeValue)) left.push(node.nodeValue.trim());
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      if (value && HAN.test(value)) left.push(`${name}="${value}"`);
    }
  }
  return left;
}

// A page in English mode: i18n.js still rewrites legacy Chinese copy with i18n-en.js.
async function englishPage() {
  const dom = new JSDOM('<html data-lang="en"><body></body></html>', { runScripts: 'outside-only', url: 'http://127.0.0.1/' });
  for (const file of ['i18n-en.js', 'i18n.js']) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file }).runInContext(dom.getInternalVMContext());
  }
  return dom.window;
}

// These pages are native English now: nothing on them goes through the dictionary.
test('English mode renders knowledge, bots, schedules, observability, projects and settings without Chinese copy', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  await settle(6);
  for (const view of ['knowledge', 'bots', 'aiSchedules', 'observability', 'projects', 'settings']) {
    app.evaluate(`switchView(${JSON.stringify(view)})`);
    await settle(8);
    const root = app.document.querySelector(`#${view}View`);
    assert.ok(root && root.textContent.trim().length > 40, `${view} page rendered`);
    assert.deepEqual(leftoverChinese(root), [], view);
  }
});

// Chinese copy that older builds, servers and cached text still send: every line must come out in English.
const COPY = {
  knowledge: [
    '接入并管理仅你本人可见的外部只读知识库连接器，供 AI 对话与 SOP 运行按需引用。', // i18n:zh-fixture
    '个人隔离', '：连接器与凭据仅归属当前账号，其他成员无法查看或调用。', // i18n:zh-fixture
    '只读安全代理', '：密钥 AES-GCM 加密托管，沙箱通过无状态代理检索并标注出处，支持按工具白名单精准放行只读工具。', // i18n:zh-fixture
    '常用知识库 · 快速接入', '快速配置', '还没有接入个人知识库连接器', '接入此类型', // i18n:zh-fixture
    '可从上方常用知识库模板快速配置，或选择一个连接器类型接入你的自有知识库；配置仅对你本人可见，可在 AI 对话、SOP 节点与手动运行中引用。', // i18n:zh-fixture
  ],
  roles: ['未填写职责'], // i18n:zh-fixture
  bots: [
    '机器人', '记录', '开始添加', '① 填写凭据', '名称、Bot ID 与 Secret', '② 选择接收会话', // i18n:zh-fixture
    '绑定单聊或群聊', '③ 发送测试', '确认消息能送达', // i18n:zh-fixture
    '还没有机器人。三步完成配置，随后在 LOOP 设置或 AI 定时任务中选择这个 Bot。', // i18n:zh-fixture
  ],
  aiSchedules: [
    '共享任务市场', '执行记录', // i18n:zh-fixture
    '任务以最后保存人的身份和完全权限执行。关闭页面后，任务会继续运行。', // i18n:zh-fixture
    '当前项目还没有 AI 定时任务，点击右上角「新建 AI 定时任务」。', // i18n:zh-fixture
  ],
  observability: ['总览', '运行追溯', '明细分组', '筛选当前表…', '没有匹配的行', '用量拆解', '节点质量与慢节点'], // i18n:zh-fixture
  evolution: ['当前项目暂无 LOOP', '创建并运行 LOOP 后，这里会按 LOOP 持续统计核心消耗与评分，并按偏好自动沉淀优化建议。', '监测中', '优化中', '灰度中', 'LOOP 与最近分析', '优化偏好 · 周期', '近批指标（Token / 工具 / 评分）', '自动进化', '省 Token', '省工具', // i18n:zh-fixture
    '最近 1 次 · 一次成功，未发现异常', '最近 1 次 · 节点打回返工、评测得分偏低'], // i18n:zh-fixture
  projects: [
    '项目是需求、仓库、团队和默认 LOOP 的统一边界。点击项目进入详情配置。', // i18n:zh-fixture
    '我参与的', '待完善', '暂无项目说明', '未绑定代码仓库', '高级设置', '项目配置分区', '项目身份', '当前工作台项目', // i18n:zh-fixture
  ],
  settings: [
    'GitHub 授权 / 个人访问令牌', '权限', '校验后显示', '最近校验', '连接 GitHub', '删除凭证', '手动更换令牌', // i18n:zh-fixture
    '在 GitHub 确认授权后，即可选择你的仓库。无需复制令牌。', '授权仅用于当前账号，可随时撤销。', // i18n:zh-fixture
    '新的个人访问令牌', '保存前会校验有效性与权限', '保存后替换当前的令牌，对下一次任务生效', // i18n:zh-fixture
    '已配置 · 留空则不改', '输入新值以替换', '官方地址使用', '可选 · 留空使用网络环境的官方地址', '留空使用官方地址', // i18n:zh-fixture
    '模型目录', '未自定义', '获取可用模型', '添加模型', '手动输入', '接口协议', 'Base URL 提供的 API', '可选强度', // i18n:zh-fixture
    '跟随服务发布的模型', '清空目录，改回跟随服务发布的模型', '清空自定义列表', // i18n:zh-fixture
    'CodeBuddy 会使用可用的共享配置。其他 CLI 继续使用各自的凭据。', // i18n:zh-fixture
    '依赖私有仓库的 LOOP 将无法克隆或推送仓库。', // i18n:zh-fixture
    '使用 CodeBuddy 自带的模型', // i18n:zh-fixture
    '目录为空时，AI 对话列出 Cursor CLI 支持的模型。获取可用模型可以改成自己的目录，也可以手动添加。', // i18n:zh-fixture
    'AI 对话将不能再切换到 Pi，以 Pi 运行的 LOOP 节点将无法执行，Base URL、协议与模型目录一并清空。', // i18n:zh-fixture
  ],
};

test('English mode translates legacy Chinese copy from knowledge, bots, schedules, evolution, projects and settings', async (t) => {
  const window = await englishPage();
  t.after(() => window.close());
  for (const [page, strings] of Object.entries(COPY)) {
    for (const text of strings) {
      assert.doesNotMatch(window.lfTranslate(text), HAN, `${page}: ${text}`);
    }
  }
  assert.equal(window.lfTranslate('总览'), 'Overview'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('还没有接入个人知识库连接器'), 'No personal knowledge connectors yet'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('已配置 · 留空则不改'), 'Configured · leave blank to keep'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('最近 1 次 · 一次成功，未发现异常'), 'Last run · all succeeded, no anomalies'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('最近 1 次 · 节点打回返工、评测得分偏低'), 'Last run · Node rework, Low evaluation score'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('可选强度'), 'Effort (optional)'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('一次成功'), 'First-pass success'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('使用 该 CLI 自带的模型'), "Use this CLI's built-in models"); // i18n:zh-fixture
});

test('English mode pluralises counts in legacy Chinese copy', async (t) => {
  const window = await englishPage();
  t.after(() => window.close());
  assert.equal(window.lfTranslate('0 个任务'), '0 tasks'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('1 个任务'), '1 task'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('1 个模型'), '1 model'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('3 个自定义模型'), '3 custom models'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('每 10 次'), 'Every 10 runs'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('每 1 次'), 'Every 1 run'); // i18n:zh-fixture
  // The "共 N 个" rule must not eat the counter: the noun keeps its own plural. // i18n:zh-fixture
  assert.equal(window.lfTranslate('共 3 个任务'), '3 tasks'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('共 1 个任务'), '1 task'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('共 2 个模型'), '2 models'); // i18n:zh-fixture
});

// Names people type (projects, LOOPs, bots) can hold the same counted phrases.
// Only a count that stands on its own is UI copy; inside a name it stays as typed.
test('English mode keeps counted phrases inside user-typed names', async (t) => {
  const window = await englishPage();
  t.after(() => window.close());
  for (const name of [
    '每 3 次发版 2 个模型', '每 2 次重试的修复 LOOP（3 个模型）', '值班 3 个任务提醒', // i18n:zh-fixture
    '拆分 5 个任务并重试', '回归 3 个模型', '我的 2 个自定义模型', // i18n:zh-fixture
  ]) {
    assert.equal(window.lfTranslate(name), name, name);
  }
  // The DOM pass covers text nodes and labels such as a bot row's "编辑 <name>" button. // i18n:zh-fixture
  const host = window.document.createElement('div');
  host.innerHTML = '<h3><span title="每 2 次重试的修复 LOOP（3 个模型）">每 2 次重试的修复 LOOP（3 个模型）</span></h3><b class="bot-row-name">值班 3 个任务提醒</b>'; // i18n:zh-fixture
  window.document.body.append(host);
  await new Promise((resolve) => window.setTimeout(resolve, 0));
  assert.equal(host.querySelector('span').textContent, '每 2 次重试的修复 LOOP（3 个模型）'); // i18n:zh-fixture
  assert.equal(host.querySelector('span').getAttribute('title'), '每 2 次重试的修复 LOOP（3 个模型）'); // i18n:zh-fixture
  assert.equal(host.querySelector('b').textContent, '值班 3 个任务提醒'); // i18n:zh-fixture
  // Counts set apart by non-Chinese separators are still UI copy.
  assert.equal(window.lfTranslate('https://open.bigmodel.cn/api/paas/v4 · Chat Completions · 2 个自定义模型'), 'https://open.bigmodel.cn/api/paas/v4 · Chat Completions · 2 custom models'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('LOOP 评测 · 每 5 次').endsWith('Every 5 runs'), true); // i18n:zh-fixture
});

test('English mode translates the legacy Chinese label of a run cancelled before it starts', async (t) => {
  const window = await englishPage();
  t.after(() => window.close());
  assert.equal(window.lfTranslate('已取消排队'), 'Removed from queue'); // i18n:zh-fixture
});

// Native English: the queued-run callout and the cancel confirmation come from the page itself.
for (const [lang, title, confirm] of [
  ['en', 'Confirm cancellation', 'Remove this run from the queue? It will not start, and you can delete its record afterwards.'],
  ['zh', '取消运行确认', '确定取消排队？此运行将不会启动，之后可删除记录。'], // i18n:zh-fixture
]) {
  test(`${lang === 'en' ? 'English' : 'Chinese'} mode shows the queued run detail and its cancel confirmation in its own language`, async (t) => {
    const app = await loadApp({ lang });
    t.after(app.close);
    await settle(6);
    const cases = [
      { executionContext: {}, note: lang === 'en' ? /All projects on the platform share the slots/ : /平台所有项目共用名额/ }, // i18n:zh-fixture
      { executionContext: { executionPool: 'project-auto' }, note: lang === 'en' ? /The system picks a compatible runner with a free slot\./ : /系统会选择兼容且有空余名额的执行机器/ }, // i18n:zh-fixture
      { executionContext: {}, concurrencyExempt: true, note: lang === 'en' ? /All projects sharing this machine share its slots\./ : /此机器的所有共享项目共用本机名额/ }, // i18n:zh-fixture
    ];
    for (const { note, ...overrides } of cases) {
      const run = { ...app.evaluate('structuredClone(state.data.runs[0])'), status: 'queued', nodes: {}, events: [], ...overrides };
      app.router.get('/api/runs/run-1', run);
      app.evaluate(`state.data.runs=[${JSON.stringify(run)}];state.selectedRun='run-1';state.activeRun=state.data.runs[0];switchView('runs');showRunDetail('run-1')`);
      await settle(6);
      app.evaluate('renderRunDetail(state.activeRun)');
      const callout = app.document.querySelector('.queued-run-callout');
      assert.ok(callout, 'queued run callout is shown');
      assert.match(callout.textContent, note);
      if (lang === 'en') {
        assert.match(callout.querySelector('b').textContent, /^Queued; it starts automatically once it gets a run slot$/);
        assert.deepEqual(leftoverChinese(callout), []);
      } else {
        assert.match(callout.querySelector('b').textContent, /排队中，获得运行名额后自动启动/); // i18n:zh-fixture
      }
      const cancel = app.document.querySelector('[data-cancel-run]');
      assert.ok(cancel, 'queued run can be cancelled');
      cancel.click();
      await settle(3);
      assert.equal(app.document.querySelector('#confirmTitle').textContent, title);
      assert.equal(app.document.querySelector('#confirmMessage').textContent, confirm);
      assert.equal(app.document.querySelector('#confirmOkBtn').textContent, lang === 'en' ? 'Remove from queue' : '取消排队'); // i18n:zh-fixture
      app.document.querySelector('#confirmCancelBtn').click();
      await settle(3);
    }
  });
}

// The legacy Chinese queued-run copy (older builds, cached pages) still goes through the dictionary.
test('English mode translates the legacy Chinese queued run detail and its cancel confirmation', async (t) => {
  const window = await englishPage();
  t.after(() => window.close());
  const legacy = [
    '取消排队', '确定取消排队？此运行将不会启动，之后可删除记录。', '排队中，获得运行名额后自动启动', // i18n:zh-fixture
    '平台所有项目共用名额，默认 10 条，平台管理员可调整。失败、暂停、待确认的 LOOP 默认空闲 1 小时后归档并释放名额。排队期间可以取消运行。', // i18n:zh-fixture
    '系统会选择兼容且有空余名额的执行机器。失败、暂停、待确认的 LOOP 默认空闲 1 小时后归档并释放名额。排队期间可以取消运行。', // i18n:zh-fixture
    '此机器的所有共享项目共用本机名额。失败、暂停、待确认的 LOOP 默认空闲 1 小时后归档并释放名额。排队期间可以取消运行。', // i18n:zh-fixture
  ];
  for (const text of legacy) {
    const english = window.lfTranslate(text);
    assert.doesNotMatch(english, HAN, `${text} -> ${english}`);
  }
});
