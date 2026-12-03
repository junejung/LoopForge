import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, settle } from '../lib/load-app.mjs';

test('approval helpers explain gates, failures, pauses, and contextual payloads', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const result = app.evaluate(`
    (() => {
      const run={id:'approval-run',status:'waiting',workflowId:'flow-1',pauseRequested:false,
        workflowSnapshot:{id:'flow-1',name:'Delivery LOOP',version:1,revision:1,nodes:[
          {id:'build',name:'Build',type:'script'},
          {id:'review',name:'Manual review',type:'approval',rejectTo:'build',taskPrompt:'Check the test results'},
          {id:'ship',name:'Ship',type:'agent'}],
          edges:[{source:'build',target:'review'},{source:'review',target:'ship'}]},
        nodes:{build:{status:'succeeded'},review:{status:'waiting_approval',gateResult:{decision:'human',actionRequired:'Check the screenshot',
          reason:'Visual difference',summary:'Needs confirmation',findings:[{title:'Button colour',evidence:'Screenshot 1'}]}}}};
      state.data.runs=[run];state.activeRun=run;
      return {
        waiting:waitingNodeId(run),
        reason:approvalWaitReason(run,'review'),
        sections:humanGateSectionsHTML(run.nodes.review,run,run.workflowSnapshot.nodes[1]),
        buttons:waitingActionButtons(run.id,'review',run.nodes.review,run.workflowSnapshot.nodes[1],run.workflowSnapshot.nodes),
        context:withHumanContext({nodeId:'review',reason:'Manual approval',context:'Keep the logs'}),
        paused:pausedRunPanelHTML({...run,pauseRequested:true,nodes:{review:{status:'waiting_approval',activity:'Step paused by user; waiting for more information'}}}),
        recovery:failedNodeRecoveryCalloutHTML(run.id,{id:'build',name:'Build',type:'script'},{error:'exit 1'}),
        agentRecovery:failedNodeRecoveryCalloutHTML(run.id,{id:'ship',name:'Ship',type:'agent'},
          {error:'CodeBuddy API Key invalid',gateResult:{decision:'pass',summary:'Implemented',findings:[{title:'Validation',evidence:'Failed'}]}}),
        callout:approvalCalloutHTML(run.workflowSnapshot.nodes[1],run.nodes.review,run.workflowSnapshot.nodes),
        retryPanel:failedResumePanelHTML({...run,status:'failed',nodes:{build:{status:'failed'}},
          workflowSnapshot:{...run.workflowSnapshot,nodes:[{id:'build',name:'Build',type:'script'}]}}),
        pausedNodes:pausedWorkflowNodes({...run,pauseRequested:true,nodes:{review:{status:'waiting_approval',activity:'Step paused by user; waiting for more information'}}}).map(n=>n.id),
        // i18n:zh-fixture legacy activity text written by older servers
        legacyPausedNodes:pausedWorkflowNodes({...run,pauseRequested:true,nodes:{review:{status:'waiting_approval',activity:'用户暂停'}}}).map(n=>n.id),
        refresh:refreshRunSOPButtonHTML({...run,status:'waiting'})
      };
    })()
  `);
  assert.equal(result.waiting, 'review');
  assert.match(result.reason, /“Build” is done/);
  assert.match(result.reason, /Approving continues to “Ship”/);
  assert.match(result.sections, /Check the screenshot|Visual difference|Button colour|Screenshot 1/);
  assert.match(result.buttons, /Send back to “Build”/);
  assert.match(result.context.reason, /Human-provided context/);
  assert.match(result.paused, /Run paused/);
  assert.doesNotMatch(result.recovery, /data-pass-node|data-approve/);
  assert.match(result.recovery, /Retry this step/);
  assert.match(result.agentRecovery, /Retry this step/);
  assert.match(result.agentRecovery, /Configure CodeBuddy API Key/);
  assert.match(result.callout, /Awaiting human approval/);
  assert.match(result.retryPanel, /Retry failed step/);
  assert.equal(JSON.stringify(result.pausedNodes), JSON.stringify(['review']));
  assert.equal(JSON.stringify(result.legacyPausedNodes), JSON.stringify(['review']));
});

test('paused scripts can only be skipped from advanced recovery and still require a usable route', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const run = {
    id: 'paused-script', status: 'waiting', pauseRequested: true,
    workflowSnapshot: {
      nodes: [{id:'route', name:'Route', type:'script'}, {id:'next', name:'Next', type:'script'}],
      edges: [{source:'route', target:'next', condition:{type:'route', values:['next']}}],
    },
    nodes: {route:{status:'waiting_approval', activity:'Step paused by user; the script restarts from the beginning when resumed'}},
  };
  for (const [edges, canPass] of [[run.workflowSnapshot.edges, false], [[], true]]) {
    const paused = {...run, workflowSnapshot:{...run.workflowSnapshot, edges}};
    const panel = app.document.createElement('div');
    panel.innerHTML = app.evaluate(`pausedRunPanelHTML(${JSON.stringify(paused)})`);
    assert.ok(panel.querySelector('[data-resume-paused]'));
    assert.equal(panel.querySelector('[data-pass-node]'), null);
    panel.innerHTML = app.evaluate(`pausedRunPanelHTML(${JSON.stringify(paused)},{advanced:true})`);
    const advanced = panel.querySelector('.run-advanced-recovery');
    assert.equal(Boolean(advanced?.querySelector('[data-pass-node]')), canPass);
    if (advanced) assert.equal(advanced.open, false);
  }
});

test('technical waits are not approvable and show diagnostics with the correct recovery path', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const run = {
    id: 'run-technical', status:'waiting', workflowId:'flow-1',
    workflowSnapshot:{ id:'flow-1', nodes:[{id:'review',type:'agent',name:'Review step'}] },
    nodes:{review:{nodeId:'review',status:'waiting_approval',error:'submit_gate_result was not received and is still missing after resuming the CLI session'}},
  };
  app.evaluate(`state.data.runs=[${JSON.stringify(run)}];state.activeRun=state.data.runs[0]`);
  const output = app.document.createElement('div');
  output.innerHTML = app.evaluate(`humanDecisionPanelHTML('run-technical','review',state.activeRun.nodes.review,
    state.activeRun.workflowSnapshot.nodes[0],state.activeRun.workflowSnapshot.nodes,state.activeRun)`);
  assert.match(output.querySelector('.callout-content').textContent, /exited before submitting a result that this step could verify/);
  assert.doesNotMatch(output.querySelector('.callout-content').textContent, /submit_gate_result/);
  assert.match(output.querySelector('details pre').textContent, /submit_gate_result/);
  // i18n:zh-fixture legacy servers stored this Chinese message; it still maps to the same diagnosis
  app.evaluate(`state.activeRun.nodes.review.error='未收到 submit_gate_result，恢复 CLI session 后仍未提交'`);
  output.innerHTML = app.evaluate(`humanDecisionPanelHTML('run-technical','review',state.activeRun.nodes.review,
    state.activeRun.workflowSnapshot.nodes[0],state.activeRun.workflowSnapshot.nodes,state.activeRun)`);
  assert.match(output.querySelector('.callout-content').textContent, /exited before submitting a result that this step could verify/);
  assert.equal(output.querySelector('[data-approve]'), null);
  assert.ok(output.querySelector('[data-retry-node="run-technical"]'));
  assert.equal(app.evaluate('approvalSelectable(state.activeRun)'), false);
  await app.evaluate(`approveRun('run-technical','review')`);
  assert.equal(app.router.calls.some(c=>c.path==='/api/runs/run-technical/approve'), false);

  app.evaluate(`Object.assign(state.activeRun.nodes.review,{recoveryState:'retry_decision_required',error:'Worker stopped'});`);
  output.innerHTML = app.evaluate(`humanDecisionPanelHTML('run-technical','review',state.activeRun.nodes.review,
    state.activeRun.workflowSnapshot.nodes[0],state.activeRun.workflowSnapshot.nodes,state.activeRun)`);
  assert.ok(output.querySelector('[data-decline-retry]'));
  assert.equal(output.querySelector('[data-approve]'), null);
  await app.evaluate(`approveRun('run-technical','review')`);
  assert.equal(app.router.calls.some(c=>c.path==='/api/runs/run-technical/approve'), false);

  app.evaluate(`Object.assign(state.activeRun.nodes.review,{recoveryState:'none',error:'Please confirm even if the notes mention max turns'});`);
  assert.equal(app.evaluate('approvalSelectable(state.activeRun)'), true);

  app.evaluate(`state.activeRun.status='failed';state.activeRun.nodes.review={
    nodeId:'review',status:'failed',error:'repository example: origin differs from the frozen clone URL'}`);
  output.innerHTML = app.evaluate('failedResumePanelHTML(state.activeRun)');
  assert.match(output.querySelector('.callout-content').textContent,/Retrying or updating the LOOP definition keeps the repositor/);
  assert.ok(output.querySelector('[data-run-recovery-new].primary'));
  assert.ok(output.querySelector('[data-retry-node].ghost'));
  assert.match(output.querySelector('details pre').textContent,/origin differs from the frozen clone URL/);
});

test('approval list sends context and removes the approved run after refreshing', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const run = {
    id: 'approval-run', projectId: 'project-1', status: 'waiting', workflowId: 'flow-approval', createdAt: '2026-10-20T10:00:00Z',
    executionContext: { responsibleUserId: 7, projectId: 'project-1' },
    workflowSnapshot: {
      id: 'flow-approval', name: 'Delivery LOOP', version: 1, revision: 1,
      nodes: [{ id: 'review', name: 'Review', type: 'approval', taskPrompt: 'Confirm the result' }], edges: [],
    },
    nodes: { review: { status: 'waiting_approval' } },
  };
  app.router.get('/api/runs/approval-run', run);
  app.router.post('/api/runs/approval-run/approve', { ok: true });
  app.router.get('/api/runs', [{ ...run, status: 'running' }]);
  app.router.get('/api/tasks', []);
  app.router.get('/api/issues', []);
  app.router.post('/api/runs/approval-run/retry', { ...run, status: 'running' });
  app.router.post('/api/runs/approval-run/resume', { ...run, status: 'running' });
  app.router.post('/api/runs/approval-run/pause', { ok: true });
  app.evaluate(`
    state.currentUser={id:7,loginName:'reviewer'};
    state.data.runs=${JSON.stringify([run])};
    state.data.tasks=[];state.data.issues=[];
  `);
  await app.evaluate(`renderApprovals(true)`);
  const card = app.document.querySelector('#approvalList .ap-card');
  assert.match(card.textContent, /Delivery LOOP/);
  assert.match(card.textContent, /Why approval is needed/);
  card.querySelector('[data-human-context]').value = 'Approved, keep the screenshot';
  card.querySelector('[data-approve]').click();
  await settle(6);
  const call = app.router.calls.find(c => c.path === '/api/runs/approval-run/approve');
  assert.equal(call.method, 'POST');
  assert.equal(call.body.context, 'Approved, keep the screenshot');
  assert.equal(app.document.querySelector('#approvalList .ap-card'), null);
  assert.match(app.document.querySelector('#approvalList').textContent, /Nothing needs your decision/);

  app.evaluate(`
    state.data.runs=[${JSON.stringify(run)}];
    state.activeRun=state.data.runs[0];
    const root=document.createElement('div');root.className='human-decision';
    root.innerHTML='<textarea data-human-context>Extra test logs</textarea><button id="retry-source"></button>';
    document.body.append(root);
  `);
  await app.evaluate(`retryWaitingNode('approval-run','review',document.querySelector('#retry-source'))`);
  assert.equal(app.router.calls.find(c => c.path === '/api/runs/approval-run/retry').body.context, 'Extra test logs');
  await app.evaluate(`resumePausedRun('approval-run',document.querySelector('#retry-source'))`);
  assert.equal(app.router.calls.find(c => c.path === '/api/runs/approval-run/resume').body.context, 'Extra test logs');
  const patched = app.evaluate(`patchCachedRun('approval-run',{pauseRequested:true});state.activeRun.pauseRequested`);
  assert.equal(patched, true);
  app.evaluate(`window.__pauseRun=pauseRun('approval-run')`);
  await settle(2);
  app.document.querySelector('#confirmOkBtn').click();
  await app.evaluate(`window.__pauseRun`);
  assert.ok(app.router.calls.some(c => c.method === 'POST' && c.path === '/api/runs/approval-run/pause'));
});

// The engine still emits Chinese skip reasons (internal/engine/workflow_routing.go); the console parses and renders them.
// i18n:zh-fixture
function skipReasonTexts(app) {
  return app.evaluate(`
    (() => {
      const wf={nodes:[{id:'classify',name:'Classify'},{id:'small',name:'Small branch'},{id:'large',name:'Large branch'},
        {id:'classification',name:'Another node'},{id:'size',name:'Size node'}]};
      const numeric={nodes:[{id:'0',name:'Zero node'},{id:'small',name:'Small branch'}]};
      const punctuation={nodes:[...numeric.nodes,{id:'build；check',name:'Build Check'}]}; // i18n:zh-fixture
      const nestedGraph={nodes:[{id:'a',name:'First'},{id:'b',name:'Second'},{id:'a 已跳过（b',name:'Unrelated'}], // i18n:zh-fixture
        edges:[{source:'a',target:'join'},{source:'b',target:'a'}]};
      const joinedReason='a 已跳过；b 已跳过'; // i18n:zh-fixture
      const ambiguousRoute='a 路由 [small] 未选择此分支；b 路由 [large] 未选择此分支'; // i18n:zh-fixture
      const joinedGraph={nodes:[...nestedGraph.nodes,{id:'a 已跳过；b',name:'Combined'}], // i18n:zh-fixture
        edges:[{source:'a',target:'join'},{source:'b',target:'join'},{source:'a 已跳过；b',target:'join'}]}; // i18n:zh-fixture
      const quotedArtifact='a 的产物 p 字段 /x 未匹配条件 "x 未匹配条件 true；b 路由 [y"；c 路由 [z] 未选择此分支'; // i18n:zh-fixture
      const quotedGraph={nodes:[...joinedGraph.nodes,{id:'c',name:'Third'}],
        edges:['a','b','c'].map(source=>({source,target:'join'}))};
      const join={id:'join',name:'Join'};
      return {
        route: skipReasonText({skipReason:'classify 路由 [small] 未选择此分支'},wf,{name:'Large branch'}), // i18n:zh-fixture
        artifact: skipReasonText({skipReason:'classify 的产物 classification 字段 /size 未匹配条件 "small"'},wf,{name:'Large branch'}), // i18n:zh-fixture
        plain: skipReasonText({skipReason:'classify 已跳过'},wf,{name:'Large branch'}), // i18n:zh-fixture
        nested: skipReasonText({skipReason:'small 已跳过（classify 的产物 classification 字段 /size 未匹配条件 "small；large"）；large 已命中其他条件，未选择默认分支'},wf,{name:'Join'}), // i18n:zh-fixture
        numeric: skipReasonText({skipReason:'0 路由 [small] 未选择此分支'},numeric,{name:'Small branch'}), // i18n:zh-fixture
        graphNested: skipReasonText({skipReason:'a 已跳过（b 路由 [small] 未选择此分支）'},nestedGraph,join), // i18n:zh-fixture
        ambiguousJoin: skipReasonText({skipReason:joinedReason},joinedGraph,join),
        ambiguousRoute: skipReasonText({skipReason:ambiguousRoute},joinedGraph,join),
        ambiguousQuotedArtifact: skipReasonText({skipReason:quotedArtifact},quotedGraph,join),
        overlappingMarkers: skipReasonText({skipReason:quotedArtifact.replace('x 未匹配条件 true','x 未匹配条件 未匹配条件 true')},quotedGraph,join), // i18n:zh-fixture
        uniqueJoin: skipReasonText({skipReason:joinedReason},{...joinedGraph,edges:joinedGraph.edges.slice(0,2)},join),
        uniqueNested: skipReasonText({skipReason:'a 已跳过（b 路由 [small] 未选择此分支）'}, // i18n:zh-fixture
          {...nestedGraph,edges:[...nestedGraph.edges,{source:'a 已跳过（b',target:'join'}]},join), // i18n:zh-fixture
        punctuationId: skipReasonText({skipReason:'build；check 已跳过'},punctuation,{name:'Join'}), // i18n:zh-fixture
        punctuationPointer: skipReasonText({skipReason:'build；check 的产物 classification 字段 /field；0 已跳过 未匹配条件 true；0 已跳过'},punctuation,{name:'Join'}), // i18n:zh-fixture
      };
    })()
  `);
}

test('skip reasons keep route labels verbatim while naming upstream nodes', async (t) => {
  const app = await loadApp();
  t.after(app.close);
  const texts = skipReasonTexts(app);
  // The upstream node keeps its display name; the reported route label does not.
  assert.equal(texts.route, 'Upstream Classify route [small] did not select this branch, so Large branch was skipped');
  assert.equal(texts.artifact, 'Upstream Classify artifact classification field /size did not match condition "small", so Large branch was skipped');
  assert.equal(texts.plain, 'Upstream Classify was skipped, so Large branch was skipped');
  assert.equal(texts.nested, 'Upstream Small branch was skipped (Classify artifact classification field /size did not match condition "small; large"); Large branch matched another condition, so the default branch was not selected, so Join was skipped');
  // A numeric node id must not corrupt the protected route label.
  assert.equal(texts.numeric, 'Upstream Zero node route [small] did not select this branch, so Small branch was skipped');
  assert.equal(texts.graphNested, 'Upstream First was skipped (Second route [small] did not select this branch), so Join was skipped');
  // Ambiguous parses are never rewritten with node names.
  assert.equal(texts.ambiguousJoin, 'a was skipped; b was skipped');
  assert.equal(texts.ambiguousRoute, 'a route [small] did not select this branch; b route [large] did not select this branch');
  for (const key of ['ambiguousQuotedArtifact', 'overlappingMarkers']) {
    assert.match(texts[key], /^a artifact p field \/x did not match condition "x /, key);
    assert.doesNotMatch(texts[key], /First|Second|Third|Combined|Unrelated|Join/, key);
  }
  assert.equal(texts.uniqueJoin, 'Upstream First was skipped; Second was skipped, so Join was skipped');
  assert.equal(texts.uniqueNested, texts.graphNested);
  assert.equal(texts.punctuationId, 'Upstream Build Check was skipped, so Join was skipped');
  assert.equal(texts.punctuationPointer, 'Upstream Build Check artifact classification field /field; 0 was skipped did not match condition true; Zero node was skipped, so Join was skipped');
});

// Chinese mode keeps the original wording byte for byte. i18n:zh-fixture
test('skip reasons stay verbatim in Chinese mode', async (t) => {
  const app = await loadApp({ lang: 'zh' });
  t.after(app.close);
  const texts = skipReasonTexts(app);
  assert.equal(texts.route, '上游Classify 路由 [small] 未选择此分支，因此跳过 Large branch'); // i18n:zh-fixture
  assert.equal(texts.artifact, '上游Classify 的产物 classification 字段 /size 未匹配条件 "small"，因此跳过 Large branch'); // i18n:zh-fixture
  assert.equal(texts.plain, '上游Classify 已跳过，因此跳过 Large branch'); // i18n:zh-fixture
  assert.equal(texts.nested, '上游Small branch 已跳过（Classify 的产物 classification 字段 /size 未匹配条件 "small；large"）；Large branch 已命中其他条件，未选择默认分支，因此跳过 Join'); // i18n:zh-fixture
  assert.equal(texts.numeric, '上游Zero node 路由 [small] 未选择此分支，因此跳过 Small branch'); // i18n:zh-fixture
  assert.equal(texts.graphNested, '上游First 已跳过（Second 路由 [small] 未选择此分支），因此跳过 Join'); // i18n:zh-fixture
  assert.equal(texts.ambiguousJoin, 'a 已跳过；b 已跳过'); // i18n:zh-fixture
  assert.equal(texts.ambiguousRoute, 'a 路由 [small] 未选择此分支；b 路由 [large] 未选择此分支'); // i18n:zh-fixture
  assert.equal(texts.ambiguousQuotedArtifact, 'a 的产物 p 字段 /x 未匹配条件 "x 未匹配条件 true；b 路由 [y"；c 路由 [z] 未选择此分支'); // i18n:zh-fixture
  assert.equal(texts.overlappingMarkers, 'a 的产物 p 字段 /x 未匹配条件 "x 未匹配条件 未匹配条件 true；b 路由 [y"；c 路由 [z] 未选择此分支'); // i18n:zh-fixture
  assert.equal(texts.uniqueJoin, '上游First 已跳过；Second 已跳过，因此跳过 Join'); // i18n:zh-fixture
  assert.equal(texts.uniqueNested, texts.graphNested);
  assert.equal(texts.punctuationId, '上游Build Check 已跳过，因此跳过 Join'); // i18n:zh-fixture
  assert.equal(texts.punctuationPointer, '上游Build Check 的产物 classification 字段 /field；0 已跳过 未匹配条件 true；Zero node 已跳过，因此跳过 Join'); // i18n:zh-fixture
});
