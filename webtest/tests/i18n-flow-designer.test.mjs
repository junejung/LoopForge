import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { WEB_ROOT, loadApp, settle } from '../lib/load-app.mjs';

const HAN = /[\u3400-\u9fff「」，。：（）、；！？]/; // i18n:zh-fixture

// A page in English mode: i18n.js still rewrites legacy Chinese copy with i18n-en.js.
async function englishPage() {
  const dom = new JSDOM('<html data-lang="en"><body></body></html>', { runScripts: 'outside-only', url: 'http://127.0.0.1/' });
  for (const file of ['i18n-en.js', 'i18n.js']) {
    new vm.Script(await readFile(path.join(WEB_ROOT, file), 'utf8'), { filename: file }).runInContext(dom.getInternalVMContext());
  }
  return dom.window;
}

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

// Chinese copy the LOOP designer, Runs list and Requirements list used to render (older builds,
// cached pages). Each one used to stay Chinese, or come out half-translated, in English mode.
const COPY = {
  palette: [
    '节点库', '搜索角色或节点', '收起节点库', '控制', '协作', 'Shell / Python 命令', '跑完另一条流程再继续', // i18n:zh-fixture
    '构建静态站点并归档', '停下等待人工确认', '拖到画布放置，或点击添加', // i18n:zh-fixture
  ],
  canvas: [
    '从左侧节点库拖入第一个步骤', '用 AI 对话辅助编排', 'AI 编排', '从模板创建', '运行沙箱 · 点击修改', // i18n:zh-fixture
    '放弃修改，恢复到上次保存', '所有修改已保存', '当前内容已发布，修改后可发布新版本', '发布为新版本', '正在发布', // i18n:zh-fixture
    '拖到下一步', '拖到失败时要打回的步骤', '缩小', '放大', '重置为 100%', '步骤属性', '重命名步骤', '编辑属性', // i18n:zh-fixture
  ],
  settings: [
    '本次运行的所有节点共用所选沙箱。选「由 Agent 选择」后，每次运行按项目和任务决定。', // i18n:zh-fixture
    '浏览器验证', '开启后为 LOOP 中的 Agent 准备 Chromium 和 Playwright MCP。', // i18n:zh-fixture
    '沙箱提供运行工具与依赖。模型和 Git 根据任务责任人的执行凭据认证。', // i18n:zh-fixture
    'LOOP 通知', '选一个 Bot，自动接收提醒与完成汇报', '通知 Bot', '不启用通知', // i18n:zh-fixture
    '选中后自动提醒失败、待人工处理，并在 LOOP 完成后发送汇报。', // i18n:zh-fixture
    '仅在需要介入时发送标准提醒', '整个 LOOP 完成后，汇总所有节点的状态与结果', '刷新 Bot', 'Bot 管理', '正在获取本项目机器人…', // i18n:zh-fixture
  ],
  properties: [
    '主配置', '角色配置', '校验顺序', '高级', '平台内建', '执行器', '还没写职责，可在角色定义里补', // i18n:zh-fixture
    '关联知识库 · 0', '1 项', '2 项', '2 轮', // i18n:zh-fixture
    '重试用尽后标记失败；运行页可以人工通过该节点继续下游。', // i18n:zh-fixture
    '运行到该节点时用所选模型构建静态站点，不必再手写脚本节点；Run 成功后平台归档预览。它只有成功出口。', // i18n:zh-fixture
    '跟随责任人默认执行器', '运行时跟随责任人默认执行器', '跟随责任人默认模型', // i18n:zh-fixture
    '从左侧「成功」出口连到下一步；预览节点没有失败出口', // i18n:zh-fixture
    '需要确认什么（可选）', '例如：检查 MR 的改动范围和测试结果，确认可以上线', // i18n:zh-fixture
    '确认步骤会停在「待我确认」，批准后才继续；这段说明会和上下游一起展示给确认人。', // i18n:zh-fixture
    '重置目标步骤及其下游后重跑。也可以从节点的「失败打回」出口直接拖线。', // i18n:zh-fixture
    '工作区重建时先执行（脚本需可重复执行）', // i18n:zh-fixture
    'Agent 完成任务后必须先调用 submit_gate_result 提交终态；缺失时自动恢复同一会话重试。', // i18n:zh-fixture
  ],
  runs: ['实时更新中', '运行指标', '运行列表', '按状态筛选', '按 LOOP 筛选', '查看详情'], // i18n:zh-fixture
  issues: [
    '平台新建', '工蜂', '需求来源：平台新建', '已提 MR 但还没合入的 MR 数（按 MR 计，点击只看涉及的需求）', // i18n:zh-fixture
    '这条需求不使用 LOOP', '这条需求不使用 LOOP，在对话里澄清和改代码', // i18n:zh-fixture
  ],
};

// The designer, Runs and Requirements pages are native English now: nothing goes through the dictionary.
test('English mode renders the LOOP designer, Runs and Requirements natively', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  await settle(6);
  app.evaluate(`
    switchView('flow');
    state.workflow={...clone(state.data.workflows[0]),id:'fd-flow',projectId:state.projectFilter,
      nodes:[{id:'plan',name:'Plan',type:'agent',agentId:state.data.agents[0]?.id||'',position:{x:80,y:80},artifactOutputs:[],onFailure:'fail'},
        {id:'gate',name:'Approve',type:'approval',position:{x:380,y:80}},
        {id:'site',name:'Site',type:'preview',position:{x:380,y:220}}],
      edges:[{id:'e1',source:'plan',target:'gate',when:'success'},{id:'e2',source:'plan',target:'site',when:'success'}],
      sandboxProfileId:state.data.sandboxes[0]?.id||'local'};
    state.workflowDirty=false;renderCanvas();renderProperties();flowPalette.bind();flowPalette.render();
  `);
  await settle(3);
  const flow = app.document.querySelector('#flowView');
  for (const copy of ['Shell / Python commands', 'Run another LOOP, then continue', 'Build a static site and archive it', 'Pause for human approval', 'Drag onto the canvas, or click to add']) {
    assert.ok(flow.textContent.replace(/\s+/g, ' ').includes(copy), `${copy} is shown in the palette`);
  }
  assert.equal(app.document.querySelector('#edges [data-edge="e1"] title').textContent, 'Plan → Approve · Click to set a condition');
  for (const id of ['plan', 'gate', 'site', null]) {
    app.evaluate(`state.selectedNode=${JSON.stringify(id)};renderProperties()`);
    await settle(2);
    assert.deepEqual(leftoverChinese(flow), [], `properties of ${id}`);
  }
  for (const view of ['runs', 'issues']) {
    app.evaluate(`switchView(${JSON.stringify(view)})`);
    await settle(6);
    assert.deepEqual(leftoverChinese(app.document.querySelector(`#${view}View`)), [], view);
  }
});

test('English mode translates legacy Chinese LOOP designer, Runs and Requirements copy', async (t) => {
  const window = await englishPage();
  t.after(() => window.close());
  for (const [area, strings] of Object.entries(COPY)) {
    for (const text of strings) {
      assert.doesNotMatch(window.lfTranslate(text), HAN, `${area}: ${text} -> ${window.lfTranslate(text)}`);
    }
  }
  // Whole sentences win over the fragments they contain, so nothing comes out half-translated.
  assert.equal(window.lfTranslate('停下等待人工确认'), 'Pause for human approval'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('实时更新中'), 'Live updates'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('平台新建'), 'Platform'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('关联知识库 · 3'), 'Linked knowledge · 3'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('1 项'), '1 item'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('3 轮'), '3 rounds'); // i18n:zh-fixture
  // Edge tooltips keep the step names and translate the action.
  assert.equal(window.lfTranslate('Implementation → Independent review · 点击删除'), 'Implementation → Independent review · click to delete'); // i18n:zh-fixture
  assert.equal(window.lfTranslate('Human approval 失败打回到 Implementation · 点击取消'), 'Human approval Send back on failure to Implementation · click to remove'); // i18n:zh-fixture
});

test('the palette search empty state keeps the query as typed', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  app.evaluate(`
    switchView('flow');
    state.workflow={...clone(state.data.workflows[0]),id:'palette-flow',projectId:state.projectFilter,
      nodes:[{id:'plan',name:'Plan',type:'agent',agentId:state.data.agents[0]?.id||'',position:{x:80,y:80},artifactOutputs:[],onFailure:'fail'}],
      edges:[],sandboxProfileId:state.data.sandboxes[0]?.id||'local'};
    state.workflowDirty=false;renderCanvas();renderProperties();flowPalette.bind();flowPalette.render();
  `);
  const doc = app.document;
  const empty = doc.getElementById('flowPaletteEmpty');
  assert.ok(empty.hasAttribute('data-i18n-data'), 'the query in the empty state is user text');
  const search = doc.getElementById('flowPaletteQ');
  search.value = '代码审查'; // i18n:zh-fixture
  search.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  assert.equal(empty.hidden, false);
  assert.equal(empty.textContent, 'No nodes match “代码审查”'); // i18n:zh-fixture
});

test('a role gate without commands reads "Human approval" in the check order', async (t) => {
  const app = await loadApp({ lang: 'en' });
  t.after(app.close);
  const html = app.evaluate(`(() => {
    const agent = {...clone(state.data.agents[0]), id: 'gate-role', verification: [{id: 'g1', name: 'Sign-off', commands: []}]};
    state.data.agents.push(agent);
    return nodeGatePane({id: 'n1', name: 'Plan', type: 'agent', agentId: 'gate-role', artifactOutputs: []});
  })()`);
  assert.match(html, /<code>Human approval<\/code>/);
  assert.doesNotMatch(html, /<code>人工确认<\/code>/); // i18n:zh-fixture
});
