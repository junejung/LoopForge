import test from 'node:test';
import assert from 'node:assert/strict';
import {loadApp,settle} from '../lib/load-app.mjs';

function attachRun(app){
  const host=app.document.createElement('div');
  host.innerHTML='<div class="run-header-actions"></div><div class="run-header-meta"></div>';
  app.document.body.appendChild(host);app.window.__feedbackHost=host;
  app.evaluate(`state.projectFilter='project-1';state.selectedRunNode='code';evoDecorateRunDetail(window.__feedbackHost,{id:'feedback-run',status:'succeeded',executionContext:{projectId:'project-1'}})`);
  return host;
}
function submit(app,text){
  app.document.querySelector('#confirmPromptMultiline').value=text;
  app.document.querySelector('#confirmOkBtn').click();
}

test('feedback keeps its selected node and links to its actual problem without a separate check',async t=>{
  const detail='Expected a reason field, but the artifact is missing reason.';
  const finding={id:'feedback-finding',projectId:'project-1',assetKind:'agent',assetId:'role',assetName:'Log analysis',status:'open',sampleRunIds:['feedback-run'],triage:{verdict:'watch'},clusters:[{id:'feedback-cluster',kind:'user_feedback',label:detail,runs:1}]};
  const app=await loadApp({routes:[
    {method:'POST',path:'/api/runs/feedback-run/feedback',body:{projectId:'project-1',findingId:finding.id,clusterId:'feedback-cluster',message:'Feedback added to the RSI Workbench.'}},
    {method:'GET',path:'/api/evolution/overview?projectId=project-1',body:{health:[],queue:[]}},
    {method:'GET',path:'/api/evolution/findings?projectId=project-1',body:[finding]},
    {method:'GET',path:'/api/evolution/findings/feedback-finding/runs?cluster=feedback-cluster',body:{items:[],complete:true,total:0}},
  ]});t.after(app.close);
  const host=attachRun(app);
  host.querySelector('[data-evo-feedback]').click();await settle(2);
  app.evaluate(`state.selectedRunNode='different-node'`);
  submit(app,detail);await settle(5);
  const request=app.router.calls.find(c=>c.path==='/api/runs/feedback-run/feedback');
  assert.deepEqual(request.body,{nodeId:'code',detail});
  assert.match(host.querySelector('.evo-feedback-result').textContent,/added to the RSI Workbench/);
  host.querySelector('.evo-feedback-result button').click();await settle(8);
  assert.equal(app.window.location.hash,'#/evolution/findings/feedback-finding/feedback-cluster');
  assert.match(app.document.querySelector('#evoFindingTitle').textContent,/missing reason/);
  app.document.querySelector('[data-evo-source-example="user_feedback"]').click();
  assert.match(app.document.querySelector('#evoStorySourceExample').textContent,/missing reason/);
  assert.equal(app.router.calls.filter(c=>c.path==='/api/evolution/diagnose').length,0,'opening the saved feedback is a read-only action');
});

test('recorded-only feedback explains why instead of promising a generated problem',async t=>{
  const app=await loadApp({routes:[{method:'POST',path:'/api/runs/feedback-run/feedback',body:{projectId:'project-1',message:'Feedback saved. This step is not bound to a saved role that can evolve.<img src=x>'}}]});t.after(app.close);
  const host=attachRun(app);
  host.querySelector('[data-evo-feedback]').click();await settle(2);submit(app,'The actual output does not match expectations');await settle(5);
  const result=host.querySelector('.evo-feedback-result');
  assert.match(result.textContent,/not bound to a saved role/);
  assert.equal(result.querySelector('img'),null);
  assert.equal(result.querySelector('button'),null);
});

test('queued findings explain why dismiss is disabled until the queue entry is removed', async (t) => {
  const app = await loadApp(); t.after(app.close);
  const result = app.evaluate(`(() => {
    const f={id:'queued-finding',status:'open',assetKind:'agent',assetId:'writer',sampleRunIds:[]};
    const row={f,title:'Finding',key:'queued-finding',c:{count:1,runs:1},runs:[]};
    evo.overview={queue:[{findingId:f.id,status:'queued'}],findings:[f],proposals:[]};
    const button=()=>{const host=document.createElement('div');host.innerHTML=evoProblemHTML(row);return host.querySelector('[data-evo-dismiss]')};
    const queued=button();
    evo.overview.queue=[];
    return [queued.disabled,queued.title,button().disabled];
  })()`);
  assert.equal(result[0],true);
  assert.match(result[1],/Cancel the queued improvement/);
  assert.equal(result[2],false);
});
