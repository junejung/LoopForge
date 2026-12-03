async function startRun(){
  const button=$('#confirmRun');
  const workflowId=$('#runWorkflowChoice').value,projectId=state.runModalProjectId,repositoryId=$('#runRepositoryChoice').value;
  if(!workflowId)return toast(lfT('暂无可运行 LOOP','No runnable LOOPs'));
  if(button.disabled||button.getAttribute('aria-busy')==='true')return;
  button.disabled=true;
  button.setAttribute('aria-busy','true');
  button.textContent=lfT('正在启动…','Starting…');
  try{
    button.textContent=sopSandboxPendingText(workflowId)||lfT('正在启动…','Starting…');
    const payload={workflowId,input:$('#runInput').value.trim(),projectId,repositoryId};
    if(Array.isArray(state.runModalKnowledgeRefs))payload.knowledgeRefs=state.runModalKnowledgeRefs;
    const run=await api('/api/runs',{method:'POST',body:JSON.stringify(payload)});
    state.runModalKnowledgeRefs=null;
    state.activeRun=run;state.selectedRun=run.id;state.selectedRunNode=null;
    if(run?.id){
      if(!state.data.runs)state.data.runs=[];
      const existing=state.data.runs.findIndex(x=>x.id===run.id);
      if(existing>=0)state.data.runs[existing]={...state.data.runs[existing],...run};
      else state.data.runs=sortRunsDescending([run,...state.data.runs]);
    }
    $('#runModal').classList.remove('open');
    $('#runInput').value='';
    switchView('runs');
    showRunDetail(run.id);
    toast(run.status==='queued'?lfT('已进入项目排队，获得名额后自动启动','Queued for the project; it starts automatically once a slot is free'):lfT('流水线已开始，实时事件流已连接','Run started; the live event stream is connected'));
  }catch(e){
    toast(e.message);
  }finally{
    button.removeAttribute('aria-busy');
    button.textContent=lfT('开始运行','Start run');
    if($('#runModal').classList.contains('open'))syncRunModalPreflight();
  }
}
function stopLiveRun(){if(state.runStream){state.runStream.close();state.runStream=null}clearInterval(state.poll);state.poll=null}
function mergeSeqItems(prev, incoming, seqOf){
  const bySeq=new Map();
  for(const item of prev||[]){const seq=Number(seqOf(item)||0);if(seq)bySeq.set(seq,item)}
  for(const item of incoming||[]){const seq=Number(seqOf(item)||0);if(seq)bySeq.set(seq,item);else bySeq.set(Symbol(),item)}
  return [...bySeq.values()].sort((a,b)=>Number(seqOf(a)||0)-Number(seqOf(b)||0));
}
function mergeLiveRun(id,incoming,payload){
  const old=state.activeRun?.id===id?state.activeRun:null,byId=new Map((old?.telemetry||[]).map(e=>[e.id,e]));
  for(const e of payload?.telemetryDelta||[])byId.set(e.id,e);
  if(state.runLogs?.runId===id){
    const nodeId=state.runLogs.nodeId;
    const extra=(payload?.logDelta||[]).filter(l=>l&&(!nodeId||l.context?.nodeId===nodeId));
    if(extra.length){
      state.runLogs.items=mergeSeqItems(state.runLogs.items, extra, l=>l.sequence);
      state.runLogs.maxSeq=Math.max(state.runLogs.maxSeq||0,...extra.map(l=>Number(l.sequence||0)));
      state.runLogs.loaded=true;
    }
  }
  if(state.runTelemetry?.runId===id){
    const nodeId=state.runTelemetry.nodeId;
    const extra=(payload?.telemetryDelta||[]).filter(e=>e&&(!nodeId||e.nodeId===nodeId)&&matchTelemetryAdapter(e,state.runTelemetryAdapter||'live'));
    if(extra.length){
      state.runTelemetry.items=mergeSeqItems(state.runTelemetry.items, extra, e=>e.sequence);
      state.runTelemetry.maxSeq=Math.max(state.runTelemetry.maxSeq||0,...extra.map(e=>Number(e.sequence||0)));
      state.runTelemetry.loaded=true;
    }
  }
  const telemetry=[...byId.values()].sort((a,b)=>a.sequence-b.sequence);
  const nodes={...(old?.nodes||{})};
  for(const [k,n] of Object.entries(incoming.nodes||{})){
    const prev=nodes[k]||{};
    const newAttempt=(n.attempt!=null&&prev.attempt!=null&&n.attempt!==prev.attempt)||
      (n.reworkCount!=null&&prev.reworkCount!=null&&n.reworkCount!==prev.reworkCount);
    const priorResult=newAttempt?{}:prev;
    nodes[k]={...prev,...n,output:n.output||priorResult.output,outputTail:n.outputTail||(n.output?undefined:priorResult.outputTail),error:n.error||priorResult.error,
      recoveryState:n.recoveryState||(n.status===prev.status?priorResult.recoveryState:undefined),
      failureKind:n.recoveryState?n.failureKind:n.failureKind||(!n.error||n.error===prev.error?priorResult.failureKind:undefined),feedback:n.feedback||prev.feedback};
  }
  return {...(old||{}),...incoming,pauseRequested:Boolean(incoming.pauseRequested),cancelRequested:Boolean(incoming.cancelRequested),workflowSnapshot:(old?.workflowSnapshot?.id?old.workflowSnapshot:incoming.workflowSnapshot),telemetry,nodes};
}
function applyRunPayload(run,{list=true}={}){
  if(state.selectedRun&&run?.id!==state.selectedRun)return;
  const previousRunner=state.activeRun?.executionContext?.executionRunnerId;
  state.activeRun=run;state.selectedRun=run.id;
  const i=(state.data.runs||[]).findIndex(x=>x.id===run.id);
  if(i>=0)state.data.runs[i]={...state.data.runs[i],...run,telemetry:undefined,logs:undefined};
  else if(run?.id){
    if(!state.data.runs)state.data.runs=[];
    state.data.runs=sortRunsDescending([{...run,telemetry:undefined,logs:undefined},...state.data.runs]);
  }
  if(list)renderRuns();
  if(shouldPatchRunLive(run))patchRunLive(run);else renderRunDetail(run);
  const ec=run.executionContext;
  if(ec?.executionPool==='project-auto'&&run.concurrencyExempt&&ec.executionRunnerId&&ec.executionRunnerId!==previousRunner&&
     !state.runMachineMetadata?.runners.some(machine=>machine.id===ec.executionRunnerId)){
    void loadRunMachineMetadata(run).then(()=>{
      const current=state.activeRun;
      if(current?.id!==run.id||current.executionContext?.executionRunnerId!==ec.executionRunnerId)return;
      const chip=$('#runDetail [data-run-execution-chip]');
      if(chip)chip.outerHTML=runExecutionChipHTML(current);
    });
  }
}
function startLiveRun(id){
  stopLiveRun();
  const previous=state.activeRun?.id===id?state.activeRun:null;
  const after=previous?.telemetrySequence||state.runTelemetry?.maxSeq||0;
  const logsAfter=state.runLogs?.runId===id?(state.runLogs.maxSeq||0):0;
  const stream=new EventSource(`/api/runs/${encodeURIComponent(id)}/stream?after=${after}&logsAfter=${logsAfter}`);
  state.runStream=stream;
  stream.addEventListener('run',event=>{
    if(state.runStream!==stream)return;
    const payload=JSON.parse(event.data),run=mergeLiveRun(id,payload.run,payload);
    patchCachedRun(id,run);
    if(state.selectedRun===id){
      applyRunPayload(run,{list:false});
      const list=$('#runList')?.querySelector(`[data-id="${CSS.escape(id)}"]`);
      if(list){
        const st=list.querySelector('.hui-badge');
        if(st){st.outerHTML=runStatusBadgeHTML(run);hydrateRunIcons(list)}
        const p=runProgress(run),bar=list.querySelector('.run-progress i');
        if(bar){bar.style.width=p.pct+'%';bar.parentElement.className=`run-progress tone-${runStatusTone(run)}`}
        const text=list.querySelector('.run-progress-text');
        if(text)text.textContent=`${p.done}/${p.total}`;
      }
    }
    if(state.drawerOpen&&state.issueDetailData?.run?.id===id){
      state.issueDetailData.run=run;
      if(state.issueDetailTab!=='clarify'||!issueClarifying(state.issueDetailData.issue?.id))renderIssueDetailTab();
    }
    if(['succeeded','failed','cancelled'].includes(run.status)){stopLiveRun();refreshWorkflowMetrics();renderRuns()}
  });
  stream.onerror=()=>{stream.close();if(state.runStream!==stream)return;state.runStream=null;startPollingFallback(id)}
}
async function refreshRunPagesDelta(id){
  const pg=state.activeRun?.id===id?runPageTarget(state.activeRun,state.selectedRunNode):{runId:id,nodeId:state.selectedRunNode||''};
  id=pg.runId;
  const nodeId=pg.nodeId,jobs=[];
  if(state.runLogs?.runId===id&&state.runLogs.nodeId===nodeId&&state.runLogs.loaded){
    const params=new URLSearchParams({limit:'100',after:String(state.runLogs.maxSeq||0)});if(nodeId)params.set('nodeId',nodeId);
    jobs.push(api(`/api/runs/${encodeURIComponent(id)}/logs?${params}`,{silent:true}).then(data=>{const incoming=data.logs||[];if(!incoming.length)return;state.runLogs.items=mergeSeqItems(state.runLogs.items,incoming,l=>l.sequence);state.runLogs.maxSeq=Math.max(state.runLogs.maxSeq||0,...incoming.map(l=>Number(l.sequence||0)))}));
  }
  const adapter=state.runTelemetryAdapter||'live';
  if(state.runTelemetry?.runId===id&&state.runTelemetry.nodeId===nodeId&&state.runTelemetry.adapter===adapter&&state.runTelemetry.loaded){
    const params=new URLSearchParams({limit:'100',adapter,after:String(state.runTelemetry.maxSeq||0)});if(nodeId)params.set('nodeId',nodeId);
    jobs.push(api(`/api/runs/${encodeURIComponent(id)}/telemetry?${params}`,{silent:true}).then(data=>{const incoming=data.events||[];if(!incoming.length)return;state.runTelemetry.items=mergeSeqItems(state.runTelemetry.items,incoming,e=>e.sequence);state.runTelemetry.maxSeq=Math.max(state.runTelemetry.maxSeq||0,...incoming.map(e=>Number(e.sequence||0)))}));
  }
  if(jobs.length){await Promise.all(jobs);if(state.activeRun&&runPageTarget(state.activeRun,state.selectedRunNode).runId===id)patchRunLive(state.activeRun)}
}
function startPollingFallback(id){
  clearInterval(state.poll);
  let busy=false;
  const relevant=()=>state.selectedRun===id||(state.drawerOpen&&state.issueDetailData?.run?.id===id);
  const stop=()=>{clearInterval(timer);if(state.poll===timer)state.poll=null};
  const tick=async()=>{
    if(state.poll!==timer||busy)return;
    if(!relevant()){stop();return}
    busy=true;
    try{
      const run=await api(`/api/runs/${encodeURIComponent(id)}`,{silent:true});
      if(state.poll!==timer||!relevant())return;
      patchCachedRun(id,run);
      if(state.selectedRun===id){applyRunPayload(run,{list:false});await refreshRunPagesDelta(id)}
      if(state.drawerOpen&&state.issueDetailData?.run?.id===id)renderIssueDetailTab();
      if(['succeeded','failed','cancelled'].includes(run.status)){stop();renderRuns()}
    }catch{}finally{busy=false}
  };
  const timer=setInterval(tick,4000);state.poll=timer;tick();
}
function sortRunsDescending(runs){
  if(!Array.isArray(runs))return [];
  return [...runs].sort((a,b)=>{
    const tb=new Date(b?.createdAt||0).getTime();
    const ta=new Date(a?.createdAt||0).getTime();
    if(tb!==ta)return tb-ta;
    return String(b?.id||'').localeCompare(String(a?.id||''));
  });
}
let queuedRunRefreshTimer=null;
function queuedRunListVisible(){return !document.hidden&&activeViewName()==='runs'&&$('#runsListSection')?.hidden===false}
function queuedRunRefreshNeeded(){return queuedRunListVisible()&&scopedRuns(sopRuns(state.data.runs)).some(r=>r.status==='queued')}
function stopQueuedRunRefresh(){clearInterval(queuedRunRefreshTimer);queuedRunRefreshTimer=null}
function syncQueuedRunRefresh(){
  if(!queuedRunRefreshNeeded()){stopQueuedRunRefresh();return}
  if(queuedRunRefreshTimer!==null)return;
  queuedRunRefreshTimer=setInterval(()=>{if(!queuedRunRefreshNeeded()){stopQueuedRunRefresh();return}refreshRuns(true,true)},4000);
}
document.addEventListener('visibilitychange',()=>{syncQueuedRunRefresh();if(queuedRunRefreshNeeded())refreshRuns(true,true)});
let refreshRunsPending=null;
async function refreshRuns(background=false,runsView=false){
  if(refreshRunsPending)return refreshRunsPending;
  refreshRunsPending=(async()=>{
    try{
      const opt=background?{silent:true}:{};
      const list=sortRunsDescending(await api('/api/runs',opt));
      state.data.runs=list;
      updateApprovalBadge();
      renderRuns();
      if(runsView||!background){
        const contextOpt=runsView?{silent:true}:opt;
        const [tasks,issues]=await Promise.all([api('/api/tasks',contextOpt),api('/api/issues',contextOpt)]);
        state.data.tasks=tasks;
        state.data.issues=issues;
        const showingRuns=activeViewName()==='runs';
        if(!runsView||showingRuns)renderRuns();
        // A direct run link can finish loading before its requirement metadata.
        const current=state.activeRun,detail=$('#runDetail');
        if(showingRuns&&current?.id&&current.id===state.selectedRun&&detail?.dataset.runId===current.id&&
          detail.dataset.issueTitle!==(runContext(current).issue?.title||'')){
          renderRunDetail(current);
        }
      }
      if(!state.selectedRun)return;
      const summary=list.find(x=>x.id===state.selectedRun);
      if(!summary){
        if($('#runsDetailSection')?.hidden===false)return;
        state.selectedRun=null;state.activeRun=null;renderRunDetail(null);
        return;
      }
      if(background||$('#runsDetailSection')?.hidden===false)return;
      selectRun(state.selectedRun,true);
    }catch(e){if(!background)toast(e.message)}
    finally{refreshRunsPending=null}
  })();
  return refreshRunsPending;
}
function runProgress(r){const nodes=Object.values(r.nodes||{}).filter(Boolean),done=nodes.filter(n=>['succeeded','skipped','failed','cancelled'].includes(n.status)).length,total=Math.max(nodes.length,done);return {done:Math.min(done,total),total,pct:total?Math.round(Math.min(done,total)*100/total):0}}
function workflowStages(workflow){const nodes=workflow?.nodes||[],edges=workflow?.edges||[],byId=new Map(nodes.map(n=>[n.id,n])),indegree=new Map(nodes.map(n=>[n.id,0]));for(const edge of edges)if(indegree.has(edge.target)&&byId.has(edge.source))indegree.set(edge.target,indegree.get(edge.target)+1);let ready=nodes.filter(n=>indegree.get(n.id)===0).map(n=>n.id),seen=new Set(),stages=[];while(ready.length){const ids=ready,stage=ids.map(id=>byId.get(id)).filter(Boolean);stages.push(stage);ready=[];for(const id of ids){seen.add(id);for(const edge of edges.filter(e=>e.source===id)){if(!indegree.has(edge.target))continue;indegree.set(edge.target,indegree.get(edge.target)-1);if(indegree.get(edge.target)===0)ready.push(edge.target)}}}const remaining=nodes.filter(n=>!seen.has(n.id));if(remaining.length)stages.push(remaining);return stages}
function stageHasConditionalEdges(stage,wf){const ids=new Set((stage||[]).map(n=>n.id));return (wf?.edges||[]).some(e=>ids.has(e.target)&&e.condition)||(wf?.edges||[]).some(e=>e.condition&&ids.has(e.target));}
function routeEdgeKeyUI(edge,index,decision){return decision?.edgeKeyVersion?(edge.id?`id:${edge.id}`:`index:${index}`):String(index)}
function edgeConditionLabel(edge){const c=edge?.condition;if(!c)return '';if(c.type==='route')return (c.values||[]).join(' / ')||lfT('条件','Condition');if(c.type==='artifact')return `${c.artifact||lfT('产物','Artifact')}${c.pointer||''} = ${typeof c.equals==='string'?c.equals:JSON.stringify(c.equals)}`;return lfT('条件','Condition')}
function edgeRunLabel(edge,index,r,wf){const source=r?.nodes?.[edge.source],decision=source?.routeDecision;if(source?.status==='skipped')return lfT('已跳过','Skipped');if(!decision)return lfT('待选路','Pending route');const selected=!!decision.selectedEdges?.[routeEdgeKeyUI(edge,index,decision)];return selected?(source?.defaultTarget===edge.target?lfT('已选中（默认）','Selected (default)'):lfT('已选中','Selected')):(r?.nodes?.[edge.target]?.status==='skipped'?lfT('已跳过','Skipped'):lfT('未选中','Not selected'))}
function runFinishedAt(r){
  let end=0;
  for(const n of Object.values(r.nodes||{})){
    const t=new Date(n?.finishedAt||0).getTime();
    if(t>end)end=t;
  }
  if(['succeeded','failed','cancelled'].includes(r.status)) return end||new Date(r.updatedAt||0).getTime();
  return Date.now();
}
function runTiming(r){
  const t=r?.timing;
  if(!t){const wall=Math.max(0,runFinishedAt(r)-new Date(r.createdAt));return {execution:wall,wall,waiting:0}}
  const drift=Math.max(0,Date.now()-new Date(t.asOf||Date.now()).getTime());
  const open=!['succeeded','failed','cancelled'].includes(r.status);
  const execution=Number(t.executionMs||0)+(t.executing?drift:0);
  const wall=Math.max(execution,Number(t.wallMs||0)+(open?drift:0));
  return {execution,wall,waiting:wall-execution};
}
function runElapsed(r){return duration(runTiming(r).execution)}
function runTimingTitle(r){const t=runTiming(r);const ended=['succeeded','failed','cancelled'].includes(r.status);return lfT(`执行 ${duration(t.execution)}：节点实际运行时间，含每次重试\n端到端 ${duration(t.wall)}：从创建到${ended?'结束':'现在'}\n等待 ${duration(t.waiting)}：失败待处理、暂停、人工确认、排队等`,`Execution ${duration(t.execution)}: time steps actually ran, including every retry\nEnd to end ${duration(t.wall)}: from creation to ${ended?'finish':'now'}\nWaiting ${duration(t.waiting)}: failed and awaiting action, paused, awaiting approval, queued, and so on`)}
function runWallNote(r){const t=runTiming(r);return t.waiting>=60000?lfT(` · 端到端 ${duration(t.wall)}（等待 ${duration(t.waiting)}）`,` · End to end ${duration(t.wall)} (waiting ${duration(t.waiting)})`):''}
function relativeTime(value){const seconds=Math.max(0,Math.floor((Date.now()-new Date(value))/1000));if(seconds<60)return lfT('刚刚','just now');if(seconds<3600)return lfT(`${Math.floor(seconds/60)} 分钟前`,`${Math.floor(seconds/60)}m ago`);if(seconds<86400)return lfT(`${Math.floor(seconds/3600)} 小时前`,`${Math.floor(seconds/3600)}h ago`);return lfT(`${Math.floor(seconds/86400)} 天前`,`${Math.floor(seconds/86400)}d ago`)}
function runContext(r){
  const issueId=r?.executionContext?.issueId||(state.data.tasks||[]).find(t=>t.runId===r?.id)?.issueId;
  const task=(state.data.tasks||[]).find(t=>t.runId===r?.id)||(issueId?(state.data.tasks||[]).find(t=>t.issueId===issueId):null)||null;
  const issue=issueId&&(state.data.issues||[]).find(i=>i.id===issueId);
  const project=issue&&(state.data.projects||[]).find(p=>p.id===issue.projectId);
  return {task,issue,project}
}
function taskTriggerInfo(task){
  if(!task)return{label:lfT('直接运行','Direct run'),kind:'manual',title:lfT('从流程设计器或 API 直接启动，未关联需求','Started directly from the LOOP designer or the API; not linked to a requirement')};
  if(task.dispatchMode==='scheduled'||task.scheduleJobId){
    const job=(state.data.scheduleJobs||[]).find(j=>j.id===task.scheduleJobId),name=job?.name||task.scheduleJobId||lfT('定时任务','Scheduled task');
    const action=task.triggerOrigin==='manual_run'?lfT('立即运行','Run now'):task.triggerOrigin==='timer'?lfT('定时触发','Scheduled trigger'):lfT('定时任务','Scheduled task');
    return{label:`${action} · ${name}`,kind:'scheduled'};
  }
  if(task.dispatchMode==='rerun')return{label:lfT('手动重跑','Manual rerun'),kind:'manual'};
  return{label:lfT('手动触发','Manual trigger'),kind:'manual'};
}
function taskTriggerBadge(task){const info=taskTriggerInfo(task);return `<span class="run-trigger ${info.kind}" title="${escapeHTML(info.title||lfT('触发来源','Trigger source'))}">${escapeHTML(info.label)}</span>`}
function renderRunOverview(){
  const live=liveRuns(),runs=scopedRuns(sopRuns(state.data.runs)),active=live.filter(r=>r.status==='running'&&!r.pauseRequested).length,waiting=live.filter(runAwaitsConfirmation).length,queued=runs.filter(r=>r.status==='queued').length,failed=runs.filter(r=>r.status==='failed').length,finished=runs.filter(r=>r.status==='succeeded'),successBase=finished.length+failed,rate=successBase?Math.round(finished.length*100/successBase):0,totalTokens=runs.reduce((n,r)=>n+Number(r.usage?.totalTokens||0),0);
  const scope=state.projectFilter?lfT('本项目累计','Project totals'):lfT('可见范围累计','Totals in visible scope');
  $('#runOverview').setAttribute('aria-label',scope);
  $('#runOverview').innerHTML=`<span class="run-scope-label" data-i18n-data>${scope}</span><span class="run-kpi" title="${lfT('成功率 = 已完成 ÷（已完成 + 失败）','Success rate = completed ÷ (completed + failed)')}"><span>${lfT('成功率','Success rate')}</span><b>${rate}%</b><small>${lfT(`${successBase} 次已结束`,`${successBase} finished`)}</small></span><span class="run-kpi"><span>Token</span><b>${formatTokens(totalTokens)}</b><small>${lfT(`${runs.length} 次`,`${runs.length} run${runs.length===1?'':'s'}`)}</small></span>`;
  const liveState=$('#runsLiveState'),on=active+waiting+queued>0;
  liveState.classList.toggle('active',on);
  const text=liveState.querySelector('[data-live-text]');if(text)text.textContent=on?lfT('实时更新中','Updating live'):lfT('暂无进行中的运行','No runs in progress');
}
const RUN_FILTER_KEYS=['all','active','queued','paused','waiting','succeeded','failed','cancelled'];
function runMatchesFilter(r,key){
  if(key==='all')return true;
  if(key==='active')return r.status==='running'&&!r.pauseRequested;
  if(key==='paused')return Boolean(r.pauseRequested||r.status==='paused');
  if(key==='waiting')return runAwaitsConfirmation(r);
  return r.status===key;
}
function hydrateRunIcons(root){
  const icons=window.AgentFlowHarnessIcons;if(!root||!icons)return;
  root.querySelectorAll('[data-run-icon]').forEach(host=>{if(!host.querySelector('svg.agent-icon'))icons.render(host,host.dataset.runIcon)});
}
function runIconSlot(name,size,cls=''){return `<span class="${cls}" data-run-icon="${name}" aria-hidden="true"><svg width="${size}" height="${size}"></svg></span>`}
function runIdleCollaboration(r){return (r?.kind==='workspace'||runIsGroupMode(r))&&r?.status==='waiting'&&!r?.pauseRequested&&!runAwaitsConfirmation(r)}
function runStatusTone(r){
  if(r?.pauseRequested||r?.status==='paused')return 'warn';
  if(runIdleCollaboration(r))return 'neutral';
  if(runFailurePhase(r)==='settling')return 'warn';
  return ({running:'info',waiting:'warn',succeeded:'ok',failed:'err'}[r?.status])||'neutral';
}
const RUN_BADGE_TONES={info:'info',ok:'success',err:'error',warn:'warn',neutral:'neutral'};
function runStatusBadgeHTML(r){
  const paused=Boolean(r?.pauseRequested||r?.status==='paused');
  const failure=runFailurePhase(r);
  const [label,icon]=paused?[lfT('已暂停','Paused'),'pause']:runIdleCollaboration(r)?(r.kind==='workspace'?(runWorkspaceReclaimed(r)?[lfT('已回收','Reclaimed'),'folder']:[lfT('工作区在线','Workspace online'),'chat']):[lfT('待指令','Awaiting instructions'),'chat']):failure?[runDisplayStatus(r),'alert']:({queued:[lfT('排队中','Queued'),'clock'],running:[lfT('运行中','Running'),''],waiting:[lfT('待确认','Needs review'),'user-hold'],succeeded:[lfT('已完成','Completed'),'check'],failed:[lfT('失败','Failed'),'alert'],cancelled:[lfT('已取消','Cancelled'),'close']}[r?.status])||[runStatus(r?.status),'circle'];
  const mark=icon?runIconSlot(icon,12,'hui-badge-glyph'):'<span class="hui-lamp" aria-hidden="true"><i></i></span>';
  return `<span class="hui-badge" data-size="sm" data-tone="${RUN_BADGE_TONES[runStatusTone(r)]}" data-status="${escapeHTML(runDisplayStatusClass(r))}" title="${escapeHTML(runDisplayStatus(r))}">${mark}${escapeHTML(label)}</span>`;
}
function runTriggerChip(task){const info=taskTriggerInfo(task);return `<span class="run-chip" title="${escapeHTML(info.title||lfT('触发来源','Trigger source'))}">${escapeHTML(info.label)}</span>`}
function runWorkspaceReclaimed(r){const at=String(r?.workspaceCleanedAt||'');return Boolean(at)&&!at.startsWith('0001-')}
function runRecordDeletable(r){return r.status!=='queued'&&(!['running','waiting'].includes(r.status)||r.pauseRequested)}
function runRowHTML(r,workflows){
  const p=runProgress(r),ctx=runContext(r),group=runIsGroupMode(r),sop=r.workflowSnapshot?.name||workflows.find(w=>w.id===r.workflowId)?.name||r.workflowId,title=ctx.issue?.title||sop||lfT('自由协作','Free collaboration');
  const sep='<span class="run-sep">·</span>';
  const meta=group?`<span>${relativeTime(r.createdAt)}</span>${runTriggerChip(ctx.task)}`:`${ctx.issue?`<span class="run-ref">${escapeHTML(issueKeyFor(ctx.issue,ctx.project))}</span>${sep}`:''}<span class="run-meta-sop">${escapeHTML(sop)}</span>${sep}<span>${relativeTime(r.createdAt)}</span>${runTriggerChip(ctx.task)}`;
  const progress=group?'<div class="run-row-progress is-empty">—</div>':`<div class="run-row-progress"><span class="run-progress-text">${p.done}/${p.total}</span><div class="run-progress tone-${runStatusTone(r)}"><i style="width:${p.pct}%"></i></div></div>`;
  const time=group?'<span class="run-row-time"></span>':`<span class="run-row-time" title="${escapeHTML(runTimingTitle(r))}">${runElapsed(r)}</span>`;
  const actions=`<button type="button" class="run-row-action run-view-btn" data-view-run="${escapeHTML(r.id)}" aria-label="${lfT('查看详情','View details')}" title="${lfT('查看详情','View details')}">${runIconSlot('eye',15)}</button>`;
  return `<div class="run-card run-row ${state.selectedRun===r.id?'active':''}" data-id="${escapeHTML(r.id)}" role="listitem" tabindex="0">${runIconSlot(group?'chat':'workflow',15,'run-glyph')}<div class="run-row-main"><b class="run-row-title" title="${escapeHTML(title)}" data-i18n-data>${escapeHTML(title)}</b><div class="run-row-meta">${r.workflowSnapshot?.generic?`<span class="run-chip">${lfT('通用','Built-in')}</span>`:''}${meta}</div></div><span class="run-row-status">${runStatusBadgeHTML(r)}</span>${progress}${time}<div class="run-row-actions">${actions}</div></div>`;
}
function renderRunFilterCounts(base){
  const counts=Object.fromEntries(RUN_FILTER_KEYS.map(k=>[k,0]));
  for(const r of base)for(const k of RUN_FILTER_KEYS)if(runMatchesFilter(r,k))counts[k]++;
  $$('#runFilters [data-run-filter]').forEach(btn=>{
    const key=btn.dataset.runFilter,n=counts[key]||0,count=btn.querySelector('.sliding-tab-count');
    const active=key===(state.runFilter||'all');
    btn.classList.toggle('active',active);
    btn.setAttribute('aria-selected',String(active));
    if(count&&count.textContent!==String(n))count.textContent=String(n);
    btn.classList.toggle('is-zero',!n);
    btn.classList.toggle('is-warn',n>0&&(key==='paused'||key==='waiting'));
    btn.classList.toggle('is-danger',n>0&&key==='failed');
  });
}
function openScopedRunList(filter='all',workflowId=''){
  state.runFilter=filter;
  state.runWorkflowFilter=workflowId;
  state.runQuery='';
  $('#runSearch').value='';
  resetListPage('runs');
  if(activeViewName()==='runs')showRunList();else switchView('runs');
}
function renderRuns(){
  const projectRuns=sortRunsDescending(scopedRuns(sopRuns(state.data.runs)));
  const workflows=new Map(catalogWorkflows().map(w=>[w.id,w]));
  for(const run of projectRuns){
    if(!run.workflowId||workflows.has(run.workflowId))continue;
    const workflow=(state.data.workflows||[]).find(w=>w.id===run.workflowId);
    workflows.set(run.workflowId,{id:run.workflowId,name:workflow?.name||run.workflowSnapshot?.name||run.workflowId});
  }
  const selected=(state.data.workflows||[]).find(w=>w.id===state.runWorkflowFilter);
  if(selected&&!workflows.has(selected.id))workflows.set(selected.id,selected);
  renderRunOverview();
  $('#runWorkflowFilter').innerHTML=`<option value="">${lfT('全部 LOOP','All LOOPs')}</option>`+[...workflows.values()].map(w=>`<option value="${escapeHTML(w.id)}" ${state.runWorkflowFilter===w.id?'selected':''}>${escapeHTML(w.name)}</option>`).join('');
  let base=projectRuns;
  if(state.runWorkflowFilter)base=base.filter(r=>r.workflowId===state.runWorkflowFilter);
  if(state.runQuery)base=base.filter(r=>{const ctx=runContext(r);return `${r.id} ${r.input} ${r.workflowSnapshot?.name||''} ${ctx.issue?.title||''}`.toLowerCase().includes(state.runQuery)});
  const scope=$('#runFilterScope');
  if(scope){
    scope.hidden=!(state.runQuery||state.runWorkflowFilter);
    scope.textContent=state.runQuery
      ? state.runWorkflowFilter?lfT('当前搜索结果 · 已按 LOOP 筛选','Search results · Filtered by LOOP'):lfT('当前搜索结果','Search results')
      : lfT('当前 LOOP 的运行','Runs for the selected LOOP');
  }
  const clear=$('#clearRunSearch');
  if(clear){
    clear.hidden=!state.runQuery;
    clear.textContent=lfT('清除关键词','Clear search');
    clear.onclick=()=>{
      const input=$('#runSearch');
      input.value='';
      state.runQuery='';
      resetListPage('runs');
      renderRuns();
      input.focus();
    };
  }
  renderRunFilterCounts(base);
  const runs=base.filter(r=>runMatchesFilter(r,state.runFilter||'all'));
  $('#runListCount')&&($('#runListCount').textContent=lfT(`${runs.length} 条`,`${runs.length} run${runs.length===1?'':'s'}`));const list=$('#runList');
  const focusedRow=document.activeElement?.closest?.('#runList .run-card'),focusedPart=focusedRow&&document.activeElement.matches('.run-view-btn')?'.run-view-btn':'';
  const pagedRuns=paginateList('runs', runs);
  const hasFilters=Boolean(state.runWorkflowFilter||state.runQuery||(state.runFilter&&state.runFilter!=='all'));
  const empty=projectRuns.length&&hasFilters
    ? ['search',lfT('没有匹配的运行','No matching runs'),lfT('清除筛选条件，或换一个关键词。','Clear the filters or try another search term.'),[['clear',lfT('清除筛选','Clear filters')]]]
    : ['workflow',lfT('当前范围还没有运行记录','No runs in this scope yet'),lfT('从需求派发 LOOP 后，可在这里查看进度和交付结果。','Start a LOOP from a requirement to see its progress and deliverables here.'),[['issues',lfT('前往需求列表','Go to requirements')],['sops',lfT('选择流程','Choose a workflow')]]];
  const definitions=[...workflows.values()];
  list.innerHTML=pagedRuns.items.map(r=>runRowHTML(r,definitions)).join('')||`<div class="run-list-empty" data-i18n-data>${runIconSlot(empty[0],17,'run-glyph')}<b>${escapeHTML(empty[1])}</b><p>${escapeHTML(empty[2])}</p><div class="run-empty-actions">${empty[3].map(([action,label])=>`<button class="button ghost small" type="button" data-run-empty-action="${action}">${escapeHTML(label)}</button>`).join('')}</div></div>`;
  list.querySelectorAll('[data-run-empty-action]').forEach(button=>button.onclick=()=>{
    if(button.dataset.runEmptyAction==='clear')openScopedRunList();else switchView(button.dataset.runEmptyAction);
  });
  const pager=$('#runPager');
  pager.innerHTML=`<span class="run-total">${lfT(`共 ${runs.length} 条`,`${runs.length} in total`)}</span>${pagerHTML('runs', pagedRuns)}`;
  hydrateRunIcons($('#runsView'));
  list.querySelectorAll('.run-card').forEach(el=>{
    el.onclick=(e)=>{if(e.target.closest('.run-view-btn'))return;showRunDetail(el.dataset.id)};
    el.onkeydown=(e)=>{if(e.key==='Enter'&&e.target===el){e.preventDefault();showRunDetail(el.dataset.id)}};
  });
  list.querySelectorAll('.run-view-btn').forEach(btn=>btn.onclick=(e)=>{e.stopPropagation();showRunDetail(btn.dataset.viewRun)});
  bindPager(pager);
  if(focusedRow){const row=list.querySelector(`[data-id="${CSS.escape(focusedRow.dataset.id)}"]`);(focusedPart?row?.querySelector(focusedPart):row)?.focus({preventScroll:true})}
  syncQueuedRunRefresh();
}
function showRunDetail(id){
  if(!id)return;
  stopQueuedRunRefresh();
  if(state.selectedRun!==id){
    stopLiveRun();stopPreviewPoll();stopRunEvalStream();
    state.runWorkspace=null;state.runLogs=null;state.runTelemetry=null;state.selectedRunNode=null;
  }
  state.selectedRun=id;
  syncRunHash(id);
  $('#runsView')?.classList.add('detail-open');
  document.querySelector('#runsView .run-panel')?.setAttribute('hidden','');
  $('#runsListSection').hidden=true;
  $('#runsDetailSection').hidden=false;
  void loadSelectedRunDetail(id);
}
function showRunList(){
  stopRunEvalStream();
  stopLiveRun();
  stopPreviewPoll();
  state.selectedRun=null;
  syncRunHash('');
  $('#runsView')?.classList.remove('detail-open');
  document.querySelector('#runsView .run-panel')?.removeAttribute('hidden');
  $('#runsListSection').hidden=false;
  $('#runsDetailSection').hidden=true;
  renderRuns();
}
function selectRun(id,keepPages=false){
  if(!id)return;
  if(state.selectedRun!==id){stopLiveRun();stopPreviewPoll();stopRunEvalStream()}
  if(!keepPages&&state.selectedRun!==id){state.runLogs=null;state.runTelemetry=null;state.runWorkspace=null;state.selectedRunNode=null}
  state.selectedRun=id;
  renderRuns();
  void loadSelectedRunDetail(id);
}
function renderRunLoadState(id,error=''){
  const host=$('#runDetail');if(!host)return;
  delete host.dataset.runId;
  host.innerHTML=`<div class="empty-properties run-detail-loading" role="${error?'alert':'status'}"><b data-i18n-data>${error?lfT('运行详情加载失败','Could not load run details'):lfT('正在读取运行详情…','Loading run details…')}</b>${error?`<p data-i18n-data>${escapeHTML(error)}</p><button type="button" class="button ghost small" data-retry-run-detail>${lfT('重新加载','Reload')}</button>`:''}<button type="button" class="button ghost small" data-run-list-back>${lfT('返回运行列表','Back to runs')}</button></div>`;
  const retry=host.querySelector('[data-retry-run-detail]');if(retry)retry.onclick=()=>loadSelectedRunDetail(id);
  const back=host.querySelector('[data-run-list-back]');if(back)back.onclick=showRunList;
}
async function loadSelectedRunDetail(id){
  const request=(state.runDetailRequest||0)+1;
  state.runDetailRequest=request;
  const isCurrent=()=>state.selectedRun===id&&state.runDetailRequest===request;
  const alreadyLoaded=state.activeRun?.id===id&&$('#runDetail')?.dataset.runId===id;
  if(!alreadyLoaded){
    state.activeRun=null;
    renderRunLoadState(id);
  }
  try{
    const run=await api(`/api/runs/${encodeURIComponent(id)}`,{silent:true});
    if(!isCurrent())return;
    await loadRunMachineMetadata(run);
    if(!isCurrent())return;
    const current=state.activeRun;
    const detail=current?.id===id&&Number(current.revision||0)>Number(run.revision||0)?current:run;
    state.activeRun=detail;
    if(shouldPatchRunLive(detail))patchRunLive(detail);else renderRunDetail(detail);
    if(['queued','running','waiting'].includes(detail.status))startLiveRun(detail.id);else stopLiveRun();
  }catch(error){
    if(!isCurrent())return;
    if(alreadyLoaded)toast(error.message,'err');
    else renderRunLoadState(id,error.message||lfT('请重新加载。','Reload to try again.'));
  }
}
function runHeaderDescription(input, title, expanded) {
  // Issue dispatch prefixes the description with the same title as the header.
  const heading = String(title || '').trim().normalize();
  const lines = String(input || '').trim().split(/\r?\n/);
  const matchesHeading = line => {
    const text = line.trim();
    const label = /^#{1,6}[ \t]/.test(text) ? text.replace(/^#{1,6}[ \t]+/, '').replace(/[ \t]+#+$/, '') : text;
    return heading&&label.replace(/^\*\*(.+)\*\*$/, '$1').trim().normalize()===heading;
  };
  while (lines.length && (!lines[0].trim() || matchesHeading(lines[0]))) lines.shift();
  const text = lines.join('\n').trim();
  if (!text) return '';
  if (text.length <= 100 && !text.includes('\n')) return `<p class="run-header-copy" data-i18n-data>${escapeHTML(text)}</p>`;
  return `<details class="run-header-description"${expanded?' open':''}>
    <summary><span class="run-header-copy" data-i18n-data>${escapeHTML(text)}</span><span class="run-description-more">${lfT('展开全文','Show more')}</span><span class="run-description-less">${lfT('收起全文','Show less')}</span></summary>
  </details>`;
}
function runStatus(s){return ({queued:lfT('排队中','Queued'),running:lfT('运行中','Running'),waiting:lfT('待确认','Needs review'),paused:lfT('已暂停','Paused'),succeeded:lfT('已完成','Completed'),failed:lfT('失败','Failed'),cancelled:lfT('已取消','Cancelled')}[s]||s)}
function runFailurePhase(r){
  if(r?.status!=='running'||r.pauseRequested||r.cancelRequested)return '';
  const steps=Object.values(r.nodes||{});
  if(!steps.some(node=>node?.status==='failed'))return '';
  return steps.some(node=>['running','pending_input'].includes(node?.status))?'parallel':'settling';
}
function runControlSignature(r){return `${r?.status||''}:${Boolean(r?.pauseRequested)}:${Boolean(r?.cancelRequested)}:${r?.admissionState||''}:${runFailurePhase(r)}`}
// Cancelling a running run is asynchronous: right after the request the run is
// still running with cancelRequested set until its active steps have stopped.
function runCancelToast(run){if(run?.status==='cancelled')return run.admissionState==='unstarted'?lfT('已取消排队','Removed from the queue'):lfT('运行已取消','Run cancelled');return run?.cancelRequested?lfT('正在取消运行，正在终止执行中的节点','Cancelling the run; stopping the steps in progress'):lfT(`当前状态：${runDisplayStatus(run)}`,`Current status: ${runDisplayStatus(run)}`)}
function runControlToast(run,message){return run?.status==='queued'?lfT('已进入项目排队，获得名额后自动启动','Queued for the project; it starts automatically once a slot is free'):run?.status==='running'?message:lfT(`当前状态：${runDisplayStatus(run)}`,`Current status: ${runDisplayStatus(run)}`)}
async function syncRunControlState(runId){
  const run=await api(`/api/runs/${encodeURIComponent(runId)}`,{silent:true});
  patchCachedRun(runId,run);
  if(!(state.data.runs||[]).some(r=>r.id===runId))state.data.runs=sortRunsDescending([run,...(state.data.runs||[])]);
  const relevant=state.selectedRun===runId||(state.drawerOpen&&state.issueDetailData?.run?.id===runId);
  if(relevant){if(['queued','running','waiting'].includes(run.status))startLiveRun(runId);else stopLiveRun()}
  paintRunControl(runId);
  return run;
}
function runDisplayStatus(r){
  if(r?.pauseRequested||r?.status==='paused')return lfT('已暂停','Paused');
  if(r?.kind==='workspace')return lfT('对话工作区','Conversation workspace');
  const failure=runFailurePhase(r);
  if(failure==='settling')return lfT('节点失败，正在收尾','A step failed. Finishing the run.');
  if(failure==='parallel')return lfT('运行中 · 有节点失败','Running · a step has failed');
  return runStatus(r?.status);
}
// Only LOOP waiting states require confirmation; workspaces and retired groups do not.
function runAwaitsConfirmation(r){return r?.kind!=='workspace'&&!runIsGroupMode(r)&&r?.status==='waiting'&&!r?.pauseRequested}
function runDisplayStatusClass(r){return (r?.pauseRequested||r?.status==='paused')?'paused':runFailurePhase(r)==='settling'?'waiting':(r?.status||'')}
function formatTokens(n){n=Number(n||0);if(n>=1000000)return `${(n/1000000).toFixed(n<10000000?1:0)}M`;return n>999?`${(n/1000).toFixed(n>9999?0:1)}k`:String(n)}
function compactTelemetry(events){const out=[];for(const e of events||[]){const last=out[out.length-1];if(last&&last.nodeId===e.nodeId&&last.category===e.category&&last.name===e.name&&['reasoning','output'].includes(e.category)){last.message=(last.message||'')+(e.message||'');last.sequence=e.sequence;last.timestamp=e.timestamp}else out.push({...e})}return out}
function toolInputHint(input){
  if(input==null)return '';
  if(typeof input==='string')return input.replace(/\s+/g,' ').slice(0,160);
  if(typeof input!=='object')return '';
  const v=input.command||input.cmd||input.path||input.file_path||input.filePath||input.pattern||input.glob||input.query||input.url||input.target||'';
  return String(v).replace(/\s+/g,' ').slice(0,160);
}
function formatLogBody(l){
  let body=String(l.body||'').replace(/\r\n/g,'\n').trim();
  if(!body)return '';
  if(l.level==='error'||l.level==='warn')return (body.split('\n').find(s=>s.trim())||'').slice(0,180);
  if((l.level||'')!=='error'&&isToolCompletionNoise(body)){
    const hint=toolInputHint(l.attributes?.input);
    const name=(body.split(/\s+/)[0]||'').trim();
    return hint&&/^[A-Za-z][\w./-]{0,48}$/.test(name)?`${name} ${hint}`.slice(0,180):'';
  }
  const hint=toolInputHint(l.attributes?.input);
  const first=(body.split('\n').find(s=>s.trim())||'').trim();
  const looksCode=body.split('\n').length>2||/t\.Fatalf|func |package | := |import \(/.test(body);
  if(/^[A-Za-z][\w./-]{0,48}$/.test(first)&&hint)return `${first} ${hint}`.slice(0,180);
  if(looksCode){
    if(hint)return `${(first.split(/\s+/)[0]||'tool')} ${hint}`.slice(0,180);
    if(/^(Bash|Grep|Read|Write|Edit|Glob|Shell)\b/i.test(first))return first.replace(/\s*(?:结果|result).*$/,'').slice(0,180); // i18n:zh-compat
    return '';
  }
  return first.replace(/\s+/g,' ').slice(0,180);
}
function isToolCompletionNoise(body){
  const s=String(body||'').replace(/\s+/g,' ').trim();
  if(!s)return false;
  // Mirrors toolCompletionMessage in internal/engine/run_events.go. i18n:zh-compat
  if(/^(工具完成|tool result|工具返回结果|工具结果|tool completed|tool finished)(\s|$)/i.test(s))return true;
  return /^[A-Za-z][\w./-]{0,48} (完成([:：].*)?|结果.*|completed(:.*)?|result(:.*)?)$/.test(s);
}
function visibleWorkerLogs(items){
  return (items||[]).filter(l=>state.runLogDetails?String(l.body||'').trim():formatLogBody(l));
}
function logLineHTML(l){
  const details=Boolean(state.runLogDetails);
  const body=details?String(l.body||'').trim():formatLogBody(l);
  if(!body)return '';
  const repository=l.attributes?.repositoryName||l.attributes?.repositoryDir||l.attributes?.repositoryId||'';
  const levelLabel=({error:lfT('错误','Error'),warn:lfT('警告','Warning')}[l.level])||lfT('日志','Log');
  const source=details?(l.stream||'worker'):levelLabel;
  const node=details?l.context?.nodeId:runTraceNodeName(l.context?.nodeId,l.context?.runId);
  return `<div class="worker-log-line ${escapeHTML(l.level||'info')}${details?' is-detailed':''}"><time>${new Date(l.timestamp).toLocaleTimeString()}</time><span>${escapeHTML(source)}</span><b>${escapeHTML(node||lfT('运行','Run'))}${repository?` · ${escapeHTML(repository)}`:''}</b><pre data-i18n-data>${escapeHTML(body)}</pre></div>`;
}
function isOTLPAdapter(adapter){return adapter==='otlp-v1'||adapter==='codebuddy-otel-v1'}
function isHookAdapter(adapter){return adapter==='agent-hooks-v1'||adapter==='codebuddy-hooks-v1'}
function hookTraceDetails(e){const a=e.attributes||{},facts=[["ID",a.hookId],[lfT('事件','Event'),a.hook],[lfT('仓库','Repository'),a.repositoryName||a.repositoryDir||a.repositoryId],[lfT('阶段','Phase'),a.executionPhase],[lfT('语言','Language'),a.language],["Matcher",a.matcher],[lfT('耗时','Duration'),a.durationMs!=null?`${a.durationMs} ms`:""],[lfT('退出码','Exit code'),a.exitCode!=null?String(a.exitCode):""]].filter(x=>x[1]!==''&&x[1]!=null);return `${facts.length?`<dl class="hook-trace-facts">${facts.map(([k,v])=>`<div><dt>${k}</dt><dd>${escapeHTML(v)}</dd></div>`).join('')}</dl>`:''}${a.stdout?`<details class="hook-trace-output"><summary>stdout</summary><pre>${escapeHTML(a.stdout)}</pre></details>`:''}${a.stderr?`<details class="hook-trace-output error"><summary>stderr</summary><pre>${escapeHTML(a.stderr)}</pre></details>`:''}`}
const RUN_KB_CATALOG_TOOLS=new Set(['list_knowledge_bases','kb_list_sources','list_documents','kb_get_source']);
const RUN_KB_READ_TOOLS=new Set(['read_document','kb_fetch']);
function isKnowledgeCatalogTool(tool){return RUN_KB_CATALOG_TOOLS.has(String(tool||'').trim())}
function isKnowledgeReadTool(tool){return RUN_KB_READ_TOOLS.has(String(tool||'').trim())}
function nodeKnowledgeReadsForAttempt(nr){
  const all=Array.isArray(nr?.knowledgeReads)?nr.knowledgeReads:[];
  const attempt=Number(nr?.attempt||0);
  if(attempt>0&&all.some(r=>Number(r?.attempt||0)>0)){
    return all.filter(r=>Number(r?.attempt||0)===attempt);
  }
  return all;
}
function artifactKnowledgeReads(run,artifact){
  const all=Array.isArray(run?.nodes?.[artifact?.nodeId]?.knowledgeReads)?run.nodes[artifact.nodeId].knowledgeReads:[];
  const attempt=Number(artifact?.attempt||0);
  if(attempt>0&&all.some(r=>Number(r?.attempt||0)>0)){
    return all.filter(r=>Number(r?.attempt||0)===attempt);
  }
  return all;
}
function nodeKnowledgeSignature(nr){
  const reads=nodeKnowledgeReadsForAttempt(nr);
  const body=reads.map(r=>`${r.id||''}:${r.status||''}:${r.cited?1:0}:${(r.evidences||[]).length}:${(r.evidences||[]).filter(e=>e?.cited).length}:${(r.citedIn||[]).length}`).join('|');
  return `${Number(nr?.attempt||0)}::${body}`;
}
function stripRunInlineCodeSpans(line){
  if(!line.includes('`'))return line;
  let out='';
  for(let i=0;i<line.length;){
    if(line[i]!=='`'){out+=line[i++];continue}
    let tickLen=0;
    while(i+tickLen<line.length&&line[i+tickLen]==='`')tickLen++;
    let closeIdx=-1;
    for(let j=i+tickLen;j<line.length;){
      if(line[j]!=='`'){j++;continue}
      let closeLen=0;
      while(j+closeLen<line.length&&line[j+closeLen]==='`')closeLen++;
      if(closeLen===tickLen){closeIdx=j+closeLen;break}
      j+=closeLen;
    }
    if(closeIdx>=0){out+=' ';i=closeIdx}else{out+=line.slice(i,i+tickLen);i+=tickLen}
  }
  return out;
}
function stripRunMarkdownCode(text=''){
  const raw=String(text||'');
  if(!raw.includes('`')&&!raw.includes('~'))return raw;
  const lines=raw.split('\n'),out=[];
  let fenceChar='',fenceLen=0;
  for(const line of lines){
    const trimmed=line.replace(/^ +/,'');
    const leadingSpaces=line.length-trimmed.length;
    if(!fenceChar){
      if(leadingSpaces<=3&&trimmed.length>=3&&(trimmed[0]==='`'||trimmed[0]==='~')){
        const ch=trimmed[0];
        let cnt=0;
        while(cnt<trimmed.length&&trimmed[cnt]===ch)cnt++;
        if(cnt>=3&&(ch==='~'||!trimmed.slice(cnt).includes('`'))){fenceChar=ch;fenceLen=cnt;continue}
      }
      out.push(stripRunInlineCodeSpans(line));
    }else if(leadingSpaces<=3&&trimmed.length>=fenceLen&&trimmed[0]===fenceChar){
      let cnt=0;
      while(cnt<trimmed.length&&trimmed[cnt]===fenceChar)cnt++;
      if(cnt>=fenceLen&&trimmed.slice(cnt).trim()===''){fenceChar='';fenceLen=0}
    }
  }
  return out.join('\n');
}
function extractKnowledgeCiteIdsInOrder(texts=[]){
  const seen=new Set(),ordered=[];
  const re=/\[\[knowledge:([A-Za-z0-9_.-]+)\]\]/g;
  for(const raw of texts){
    const rawStr=String(raw||'');
    if(!rawStr.includes('[[knowledge:'))continue;
    const s=stripRunMarkdownCode(rawStr);
    if(!s.includes('[[knowledge:'))continue;
    re.lastIndex=0;
    let m;
    while((m=re.exec(s))!==null){
      if(m[1]&&!seen.has(m[1])){seen.add(m[1]);ordered.push(m[1])}
    }
  }
  return ordered;
}
// The engine persists the citation location of a step's output as the Chinese label (see
// internal/engine/node_execute.go); show it in the UI language and let it dedupe with the local one.
function runCitedInLabel(label){return label==='节点输出'?lfT('节点输出','Step output'):label} // i18n:zh-compat
function summarizeRunKnowledgeReads(reads=[],texts=[],artifacts=[],opts={}){
  const list=Array.isArray(reads)?reads:[];
  if(!list.length)return{usedDocs:[],referencedDocs:[],byCiteId:new Map(),callCount:0,hasContentCalls:false,hasCatalogOnly:false,hasUnavailableCalls:false,allContentFailed:false,hasUnstructuredOnly:false};
  const live=!!opts?.live,scopeToTexts=!!opts?.scopeToTexts;
  const textList=Array.isArray(texts)?texts:[texts];
  const allTexts=[...textList,...(artifacts||[]).map(a=>a?.content||'')];
  const appearanceIds=extractKnowledgeCiteIdsInOrder(allTexts);
  const appearanceSet=new Set(appearanceIds);
  let hasContentCalls=false,hasCatalogCalls=false,orderCounter=0;
  const contentReads=[];
  const docMap=new Map(),citeEntries=new Map();
  const docKey=d=>{
    const primary=d.documentId||d.title||d.sourceId||d.label||d.id;
    const p=String(primary||'').trim().toLowerCase();
    if(!p)return '';
    const srv=String(d.serverId||'').trim().toLowerCase();
    const src=String(d.sourceId||'').trim().toLowerCase();
    const srcPart=src&&src!==p?src:'';
    return `${srv}::${srcPart}::${p}`;
  };
  const mergeCitedIn=(dst,arr)=>{
    for(const item of arr||[]){const s=runCitedInLabel(String(item||'').trim());if(s&&!dst.includes(s))dst.push(s)}
  };
  const docLabel=item=>{
    const title=String(item?.title||'').trim(),fileName=String(item?.fileName||'').trim(),docId=String(item?.documentId||'').trim();
    const base=fileName.replace(/\.[^./\\]+$/,'');
    if(fileName&&title){
      if(title.toLowerCase()===fileName.toLowerCase()||title.toLowerCase()===base.toLowerCase())return fileName;
      return `${title} (${fileName})`;
    }
    if(fileName)return fileName;
    if(title)return title;
    if(docId)return docId.split('/').filter(Boolean).at(-1)||docId;
    return String(item?.sourceId||item?.id||'').trim();
  };
  const upsertDoc=cand=>{
    const key=docKey(cand);
    if(!key)return null;
    const prev=docMap.get(key);
    if(!prev){
      const next={key,order:orderCounter++,id:cand.id||'',label:cand.label||cand.id||lfT('知识库文档','Knowledge base document'),title:cand.title||'',fileName:cand.fileName||'',documentId:cand.documentId||'',sourceId:cand.sourceId||'',sourceName:cand.sourceName||'',serverId:cand.serverId||'',locators:cand.locator?[cand.locator]:[],citedLocators:cand.used&&cand.locator?[cand.locator]:[],used:!!cand.used,readFull:!!cand.readFull,citeIndex:0,citedIn:[]};
      mergeCitedIn(next.citedIn,cand.citedIn);
      docMap.set(key,next);
      return next;
    }
    if(!prev.title&&cand.title)prev.title=cand.title;
    if(!prev.fileName&&cand.fileName)prev.fileName=cand.fileName;
    const upgraded=docLabel(prev);
    if(upgraded)prev.label=upgraded;
    prev.documentId=prev.documentId||cand.documentId||'';
    prev.sourceId=prev.sourceId||cand.sourceId||'';
    prev.sourceName=prev.sourceName||cand.sourceName||'';
    prev.serverId=prev.serverId||cand.serverId||'';
    if(!prev.label&&cand.label)prev.label=cand.label;
    if(cand.locator&&!prev.locators.includes(cand.locator))prev.locators.push(cand.locator);
    if(cand.used&&cand.locator&&!prev.citedLocators.includes(cand.locator))prev.citedLocators.push(cand.locator);
    mergeCitedIn(prev.citedIn,cand.citedIn);
    prev.used=prev.used||!!cand.used;
    prev.readFull=prev.readFull||!!cand.readFull;
    return prev;
  };
  const recordCite=(citeId,key,locator,exact)=>{
    const id=String(citeId||'').trim();
    if(!id||!key)return;
    const prev=citeEntries.get(id);
    if(!prev||(exact&&!prev.exact))citeEntries.set(id,{docKey:key,locator:locator||'',exact:!!exact});
  };
  const callLabel=(read)=>{
    const tool=String(read?.tool||'').trim()||lfT('知识库检索','Knowledge base search');
    const q=String(read?.query||'').trim();
    return q?`${tool} ("${q}")`:(tool||read?.serverId||lfT('知识库检索结果','Knowledge base search results'));
  };
  const isEvUsed=ev=>{
    if(!ev)return false;
    const id=String(ev.id||'').trim();
    if(scopeToTexts)return !!(id&&appearanceSet.has(id));
    if(live)return !!(ev.cited||(id&&appearanceSet.has(id)));
    return !!ev.cited;
  };
  const isCallCited=read=>{
    const id=String(read?.id||'').trim();
    if(scopeToTexts)return !!(id&&appearanceSet.has(id));
    if(live)return !!(read?.cited||(id&&appearanceSet.has(id)));
    return !!read?.cited;
  };
  for(const read of list){
    if(!read)continue;
    if(isKnowledgeCatalogTool(read.tool)){hasCatalogCalls=true;continue}
    hasContentCalls=true;
    contentReads.push(read);
    const readFull=isKnowledgeReadTool(read.tool);
    const callCited=isCallCited(read);
    const evidences=Array.isArray(read.evidences)?read.evidences:[];
    if(evidences.length){
      const evUsedFlags=evidences.map(ev=>isEvUsed(ev));
      const hasEvCited=evUsedFlags.some(Boolean);
      const singleUnambiguous=!hasEvCited&&callCited&&evidences.length===1;
      evidences.forEach((ev,idx)=>{
        if(!ev)return;
        const used=evUsedFlags[idx]||singleUnambiguous;
        const label=docLabel(ev)||String(ev.id||read.tool||lfT('知识库文档','Knowledge base document')).trim();
        const doc=upsertDoc({id:ev.id||read.id||'',label,title:ev.title||'',fileName:ev.fileName||'',documentId:ev.documentId||'',sourceId:ev.sourceId||'',sourceName:ev.sourceName||'',serverId:read.serverId||'',locator:ev.locator||'',used,readFull,citedIn:used?(Array.isArray(ev.citedIn)&&ev.citedIn.length?ev.citedIn:(singleUnambiguous?read.citedIn:[])):[]});
        if(doc&&used){
          if(ev.id&&evUsedFlags[idx])recordCite(ev.id,doc.key,ev.locator||'',true);
          if(singleUnambiguous&&read.id)recordCite(read.id,doc.key,ev.locator||'',true);
        }
      });
      if(!hasEvCited&&callCited&&evidences.length>1&&read.id){
        const callDoc=upsertDoc({id:read.id,documentId:`call:${read.id}`,label:callLabel(read),title:'',sourceId:'',sourceName:'',serverId:read.serverId||'',used:true,readFull,citedIn:read.citedIn});
        if(callDoc)recordCite(read.id,callDoc.key,'',true);
      }
      continue;
    }
    const targets=(Array.isArray(read.targets)?read.targets:[]).map(t=>String(t||'').trim()).filter(Boolean);
    if(targets.length){
      const singleTarget=callCited&&targets.length===1;
      let first=null;
      for(const label of targets){
        const doc=upsertDoc({id:read.id||label,label,title:label,sourceId:'',sourceName:'',serverId:read.serverId||'',used:singleTarget,readFull,citedIn:singleTarget?read.citedIn:[]});
        if(!first)first=doc;
      }
      if(callCited&&read.id){
        if(singleTarget&&first)recordCite(read.id,first.key,'',true);
        else{
          const callDoc=upsertDoc({id:read.id,documentId:`call:${read.id}`,label:callLabel(read),title:'',sourceId:'',sourceName:'',serverId:read.serverId||'',used:true,readFull,citedIn:read.citedIn});
          if(callDoc)recordCite(read.id,callDoc.key,'',true);
        }
      }
      continue;
    }
    if(callCited){
      const doc=upsertDoc({id:read.id||'',documentId:read.id?`call:${read.id}`:'',label:callLabel(read),title:read.query||'',sourceId:'',sourceName:'',serverId:read.serverId||'',used:true,readFull,citedIn:read.citedIn});
      if(doc&&read.id)recordCite(read.id,doc.key,'',true);
    }
  }
  const usedDocs=[];
  let nextIdx=1;
  for(const cid of appearanceIds){
    const entry=citeEntries.get(cid);
    if(!entry)continue;
    const doc=docMap.get(entry.docKey);
    if(doc&&doc.used&&!doc.citeIndex){doc.citeIndex=nextIdx++;usedDocs.push(doc)}
  }
  for(const doc of docMap.values()){
    if(doc.used&&!doc.citeIndex){doc.citeIndex=nextIdx++;usedDocs.push(doc)}
  }
  const byCiteId=new Map();
  for(const [cid,entry] of citeEntries.entries()){
    const doc=docMap.get(entry.docKey);
    if(doc&&doc.citeIndex){
      const activeLocs=doc.citedLocators?.length?doc.citedLocators:doc.locators;
      byCiteId.set(cid,{citeIndex:doc.citeIndex,doc,locator:entry.locator||activeLocs?.[0]||''});
      const marker=`[[knowledge:${cid}]]`;
      if(textList.some(t=>String(t||'').includes(marker))&&!doc.citedIn.includes(lfT('节点输出','Step output')))doc.citedIn.push(lfT('节点输出','Step output'));
      for(const art of artifacts||[]){
        const name=art?.path||art?.name;
        if(name&&String(art?.content||'').includes(marker)&&!doc.citedIn.includes(name))doc.citedIn.push(name);
      }
    }
  }
  const referencedDocs=[...docMap.values()].sort((a,b)=>{
    if(a.used!==b.used)return a.used?-1:1;
    if(a.used&&b.used)return a.citeIndex-b.citeIndex;
    if(a.readFull!==b.readFull)return a.readFull?-1:1;
    return a.order-b.order;
  });
  const hasUnavailableCalls=contentReads.some(r=>r.status==='unavailable');
  const allContentFailed=hasContentCalls&&contentReads.every(r=>r.status==='unavailable');
  const hasUnstructuredOnly=hasContentCalls&&referencedDocs.length===0&&contentReads.some(r=>r.status==='unstructured');
  return{usedDocs,referencedDocs,byCiteId,callCount:list.length,hasContentCalls,hasCatalogOnly:hasCatalogCalls&&!hasContentCalls,hasUnavailableCalls,allContentFailed,hasUnstructuredOnly};
}
function runKBCiteButtonHTML(citeId,summary,hasReads){
  if(!hasReads)return escapeHTML(`[[knowledge:${citeId}]]`);
  const L=(zh,en)=>(window.lfT?window.lfT(zh,en):zh);
  const entry=summary?.byCiteId?.get(citeId);
  if(!entry)return `<span class="run-kb-cite is-unresolved" title="${escapeHTML(L('未匹配到有效知识库证据','No matching knowledge evidence'))}">?</span>`;
  const tip=[entry.doc.sourceName||entry.doc.sourceId,entry.doc.label,entry.locator].filter(Boolean).join(' · ');
  return `<button type="button" class="run-kb-cite" data-kb-cite="${entry.citeIndex}" title="${escapeHTML(tip||entry.doc.label)}" aria-label="${escapeHTML(L(`引用 [${entry.citeIndex}] ${entry.doc.label}`,`Citation [${entry.citeIndex}] ${entry.doc.label}`))}">${entry.citeIndex}</button>`;
}
function collapseRunAdjacentDuplicateCitations(text,summary){
  const raw=String(text||'');
  if(!raw.includes('[[knowledge:')||!summary?.byCiteId?.size)return raw;
  const runRe=/\[\[knowledge:[A-Za-z0-9_.-]+\]\](?:[ \t]*\[\[knowledge:[A-Za-z0-9_.-]+\]\])+/g;
  return replaceRunCiteMarkersOutsideCode(raw,seg=>seg.replace(runRe,run=>{
    const seen=new Set(),kept=[];
    for(const m of run.matchAll(/\[\[knowledge:([A-Za-z0-9_.-]+)\]\]/g)){
      const entry=summary.byCiteId.get(m[1]);
      if(entry){if(seen.has(entry.citeIndex))continue;seen.add(entry.citeIndex)}
      kept.push(m[0]);
    }
    return kept.join('');
  }));
}
function formatPlainTextWithKnowledgeCitations(text,summary,hasReads){
  const raw=hasReads?collapseRunAdjacentDuplicateCitations(text,summary):String(text||'');
  if(!hasReads||!raw.includes('[[knowledge:'))return escapeHTML(raw);
  const re=/\[\[knowledge:([A-Za-z0-9_.-]+)\]\]/g;
  let out='',last=0,m;
  while((m=re.exec(raw))!==null){
    if(m.index>last)out+=escapeHTML(raw.slice(last,m.index));
    out+=runKBCiteButtonHTML(m[1],summary,true);
    last=m.index+m[0].length;
  }
  if(last<raw.length)out+=escapeHTML(raw.slice(last));
  return out;
}
function replaceRunCiteMarkersOutsideCode(raw,replacer){
  if(!raw.includes('[[knowledge:'))return raw;
  const replaceSegment=seg=>{
    if(!seg.includes('[[knowledge:'))return seg;
    if(!seg.includes('`'))return replacer(seg);
    let out='',plainStart=0;
    for(let i=0;i<seg.length;){
      if(seg[i]!=='`'){i++;continue}
      let tickLen=0;
      while(i+tickLen<seg.length&&seg[i+tickLen]==='`')tickLen++;
      let closeIdx=-1;
      for(let j=i+tickLen;j<seg.length;){
        if(seg[j]!=='`'){j++;continue}
        let closeLen=0;
        while(j+closeLen<seg.length&&seg[j+closeLen]==='`')closeLen++;
        if(closeLen===tickLen){closeIdx=j+closeLen;break}
        j+=closeLen;
      }
      if(closeIdx>=0){out+=replacer(seg.slice(plainStart,i));out+=seg.slice(i,closeIdx);i=closeIdx;plainStart=i}
      else i+=tickLen;
    }
    out+=replacer(seg.slice(plainStart));
    return out;
  };
  const lines=raw.split('\n'),out=[];
  let fenceChar='',fenceLen=0;
  for(const line of lines){
    const trimmed=line.replace(/^ +/,''),leadingSpaces=line.length-trimmed.length;
    if(!fenceChar){
      if(leadingSpaces<=3&&trimmed.length>=3&&(trimmed[0]==='`'||trimmed[0]==='~')){
        const ch=trimmed[0];let cnt=0;
        while(cnt<trimmed.length&&trimmed[cnt]===ch)cnt++;
        if(cnt>=3&&(ch==='~'||!trimmed.slice(cnt).includes('`'))){fenceChar=ch;fenceLen=cnt;out.push(line);continue}
      }
      out.push(replaceSegment(line));
    }else{
      out.push(line);
      if(leadingSpaces<=3&&trimmed.length>=fenceLen&&trimmed[0]===fenceChar){
        let cnt=0;while(cnt<trimmed.length&&trimmed[cnt]===fenceChar)cnt++;
        if(cnt>=fenceLen&&trimmed.slice(cnt).trim()===''){fenceChar='';fenceLen=0}
      }
    }
  }
  return out.join('\n');
}
function formatRunTextForCopy(text,summary,hasReads){
  const raw=hasReads?collapseRunAdjacentDuplicateCitations(text,summary):String(text||'');
  if(!hasReads||!raw.includes('[[knowledge:'))return raw;
  const refsSeen=new Set();
  const formatted=replaceRunCiteMarkersOutsideCode(raw,seg=>seg.replace(/([ \t]*)\[\[knowledge:([A-Za-z0-9_.-]+)\]\]/g,(_,lead,id)=>{
    const entry=summary?.byCiteId?.get(id);
    if(!entry)return '';
    refsSeen.add(entry.citeIndex);
    return `${lead}[${entry.citeIndex}]`;
  }));
  const used=(summary?.usedDocs||[]).filter(d=>refsSeen.has(d.citeIndex));
  if(!used.length)return formatted;
  const L=(zh,en)=>(window.lfT?window.lfT(zh,en):zh);
  const lines=used.map(d=>{
    const meta=runKBDocMetaText(d,true);
    return meta?`[${d.citeIndex}] ${d.label} (${meta})`:`[${d.citeIndex}] ${d.label}`;
  });
  return `${formatted}\n\n${L('参考来源','References')}:\n${lines.join('\n')}`;
}
function renderMarkdownWithKnowledgeCitations(content,summary,hasReads){
  const raw=hasReads?collapseRunAdjacentDuplicateCitations(content,summary):String(content||'');
  if(!hasReads||!raw.includes('[[knowledge:'))return renderMarkdown(raw);
  let prefix='LFKBCITETOKEN';
  while(raw.includes(prefix))prefix+='X';
  const tokens=[];
  const masked=raw.replace(/\[\[knowledge:([A-Za-z0-9_.-]+)\]\]/g,(full,id)=>{
    const idx=tokens.length;
    tokens.push({full,id});
    return `${prefix}${idx}END`;
  });
  const html=renderMarkdown(masked);
  const skipRe=/(<pre\b[^>]*>[\s\S]*?<\/pre>|<code\b[^>]*>[\s\S]*?<\/code>|<a\b[^>]*>[\s\S]*?<\/a>|<[^>]+>)/gi;
  const tokRe=new RegExp(`${prefix}(\\d+)END`,'g');
  let out='',last=0,seg;
  while((seg=skipRe.exec(html))!==null){
    if(seg.index>last){
      out+=html.slice(last,seg.index).replace(tokRe,(m,i)=>{
        const entry=tokens[Number(i)];
        return entry?runKBCiteButtonHTML(entry.id,summary,true):m;
      });
    }
    out+=seg[0].replace(tokRe,(m,i)=>{
      const entry=tokens[Number(i)];
      return entry?escapeHTML(entry.full):m;
    });
    last=seg.index+seg[0].length;
  }
  if(last<html.length){
    out+=html.slice(last).replace(tokRe,(m,i)=>{
      const entry=tokens[Number(i)];
      return entry?runKBCiteButtonHTML(entry.id,summary,true):m;
    });
  }
  return out;
}
function runKBDocMetaText(doc,useCitedLocators=false){
  const src=doc.sourceName||doc.sourceId;
  const locs=useCitedLocators?(doc.citedLocators?.length?doc.citedLocators:doc.locators):doc.locators;
  const parts=[];
  if(src&&src!==doc.label)parts.push(lfT(`知识库：${src}`,`Knowledge base: ${src}`));
  if(locs?.length)parts.push(lfT(`片段：${locs.join('、')}`,`Passages: ${locs.join(', ')}`));
  return parts.join(' · ');
}
function nodeKnowledgeCardHTML(nr,nodeArtifacts=[],precomputedSummary=null){
  const reads=nodeKnowledgeReadsForAttempt(nr);
  if(!reads.length)return '';
  const summary=precomputedSummary||summarizeRunKnowledgeReads(reads,[displayNodeOutput(nr?.output||'')],nodeArtifacts,{live:nr?.status==='running'});
  const {usedDocs,referencedDocs,hasCatalogOnly,allContentFailed,hasUnstructuredOnly}=summary;
  const usedHTML=usedDocs.length?`<ol class="run-kb-list">${usedDocs.map(doc=>{
    const meta=runKBDocMetaText(doc,true);
    return `<li class="run-kb-item is-used-row" data-kb-doc-index="${doc.citeIndex}"><span class="run-kb-index">[${doc.citeIndex}]</span><div class="run-kb-doc"><strong data-i18n-data title="${escapeHTML(doc.label)}">${escapeHTML(doc.label)}</strong>${meta?`<small data-i18n-data title="${escapeHTML(meta)}">${escapeHTML(meta)}</small>`:''}${doc.citedIn?.length?`<small class="run-kb-cited-in"><span>${lfT('引用位置：','Cited in: ')}</span><span data-i18n-data>${escapeHTML(doc.citedIn.join(lfT('、',', ')))}</span></small>`:''}</div>${doc.readFull?`<span class="hui-badge" data-size="sm" data-tone="info">${lfT('已读正文','Full text read')}</span>`:''}</li>`;
  }).join('')}</ol>`:`<p class="run-kb-empty">${allContentFailed?lfT('知识库检索调用失败，未能获取可用文档','The knowledge base search failed, so no usable documents were retrieved'):referencedDocs.length?lfT('未显式标注具体引用文档（以下为本轮检索/读取的候选文档）','No specific cited documents are marked (below are the candidate documents searched or read this round)'):hasUnstructuredOnly?lfT('已检索到非结构化内容，未显式标注引用文档','Unstructured content was retrieved, but no cited documents are marked'):hasCatalogOnly?lfT('仅执行了知识库目录查询，未读取具体文档','Only a knowledge base catalog lookup ran; no specific documents were read'):lfT('本次检索未命中可用文档','This search found no usable documents')}</p>`;
  const limit=6;
  const hiddenCount=Math.max(0,referencedDocs.length-limit);
  const refsHTML=referencedDocs.length?`<div class="run-kb-section"><div class="run-kb-label"><span>${lfT('本轮检索/读取文档','Documents searched or read this round')}</span> (${referencedDocs.length})</div><ul class="run-kb-list">${referencedDocs.map((doc,idx)=>{
    const meta=runKBDocMetaText(doc,false);
    const tone=doc.used?'success':doc.readFull?'info':'neutral';
    const badge=doc.used?lfT(`[${doc.citeIndex}] 已用于回答`,`[${doc.citeIndex}] used in the answer`):doc.readFull?lfT('已读正文 · 未引用','Full text read · not cited'):lfT('仅检索未采用','Retrieved only, not used');
    return `<li class="run-kb-item${idx>=limit?' is-extra':''}"${idx>=limit?' hidden':''}><div class="run-kb-doc"><strong data-i18n-data title="${escapeHTML(doc.label)}">${escapeHTML(doc.label)}</strong>${meta?`<small data-i18n-data title="${escapeHTML(meta)}">${escapeHTML(meta)}</small>`:''}</div><span class="hui-badge" data-size="sm" data-tone="${tone}">${escapeHTML(badge)}</span></li>`;
  }).join('')}</ul>${hiddenCount?`<button type="button" class="run-kb-more" data-kb-toggle-refs="0" data-kb-hidden-count="${hiddenCount}"><span>${lfT('展开其余','Show the rest')}</span> ${lfT(`${hiddenCount} 篇`,`(${hiddenCount})`)}</button>`:''}</div>`:'';
  const traceHTML=`<details class="run-kb-trace"><summary>${lfT('检索调用明细','Search call details')} · ${reads.length}</summary>${reads.map(read=>{
    const citedEvs=(read.evidences||[]).filter(ev=>ev?.cited);
    const evPart=citedEvs.length?`<span>${lfT('引用','Cited')}</span> ${lfT(`${citedEvs.length} 条`,String(citedEvs.length))}`:read.evidences?.length?`<span>${lfT('命中','Hits')}</span> ${lfT(`${read.evidences.length} 条`,String(read.evidences.length))}`:read.targets?.length?`<span>${lfT('命中：','Hits: ')}</span><span data-i18n-data>${escapeHTML(read.targets.join(lfT('、',', ')))}</span>`:'';
    const head=[read.serverId,read.query?`${read.tool} ("${read.query}")`:read.tool].filter(Boolean).join(' · ');
    const segs=[`<span data-i18n-data>${escapeHTML(head)}</span>`];
    if(evPart)segs.push(evPart);
    if(read.status)segs.push(`<span data-i18n-data>${escapeHTML(read.status)}</span>`);
    if(read.cited)segs.push(`<span>${lfT('回答已引用','Cited in the answer')}</span>`);
    if(read.warning)segs.push(`<span data-i18n-data>${escapeHTML(read.warning)}</span>`);
    return `<p>${segs.join(' · ')}</p>`;
  }).join('')}</details>`;
  return `<section class="run-kb-card" aria-label="${lfT('知识库来源','Knowledge base sources')}"><header class="run-kb-head"><b>${lfT('知识库来源','Knowledge base sources')}</b><span>${lfT(`实际使用 ${usedDocs.length} 篇 · 检索读取 ${referencedDocs.length} 篇`,`${usedDocs.length} used · ${referencedDocs.length} searched or read`)}</span></header><div class="run-kb-section"><div class="run-kb-label">${lfT('实际用于回答/产出','Actually used in the answer or output')}</div>${usedHTML}</div>${refsHTML}${traceHTML}</section>`;
}
function artifactKnowledgeFooterHTML(reads,summary){
  if(!reads?.length)return '';
  const {usedDocs,referencedDocs,allContentFailed,hasUnstructuredOnly}=summary;
  const body=usedDocs.length?`<ol class="run-kb-list">${usedDocs.map(doc=>{
    const meta=runKBDocMetaText(doc,true);
    return `<li class="run-kb-item is-used-row" data-kb-doc-index="${doc.citeIndex}"><span class="run-kb-index">[${doc.citeIndex}]</span><div class="run-kb-doc"><strong data-i18n-data>${escapeHTML(doc.label)}</strong>${meta?`<small data-i18n-data>${escapeHTML(meta)}</small>`:''}</div></li>`;
  }).join('')}</ol>`:`<p class="run-kb-empty">${allContentFailed?lfT('知识库检索调用失败，未能获取可用文档','The knowledge base search failed, so no usable documents were retrieved'):referencedDocs.length?lfT(`本产物未显式标注引用标记 · 本轮共检索 ${referencedDocs.length} 篇`,`This artifact has no explicit citation markers · ${referencedDocs.length} searched this round`):hasUnstructuredOnly?lfT('已检索到非结构化内容，未显式标注引用文档','Unstructured content was retrieved, but no cited documents are marked'):lfT('本轮检索未命中可用文档','This round’s search found no usable documents')}</p>`;
  return `<section class="run-kb-artifact-cites" aria-label="${lfT('产物引用来源','Artifact citation sources')}"><header class="run-kb-head"><b>${lfT('知识库引用来源','Knowledge base citation sources')}</b><span>${lfT(`实际使用 ${usedDocs.length} 篇 · 检索读取 ${referencedDocs.length} 篇`,`${usedDocs.length} used · ${referencedDocs.length} searched or read`)}</span></header>${body}</section>`;
}
function bindKnowledgeCiteInteractions(host){
  if(!host)return;
  const L=(zh,en)=>(window.lfT?window.lfT(zh,en):zh);
  host.querySelectorAll('[data-kb-cite]').forEach(btn=>{
    btn.onclick=()=>{
      const idx=btn.dataset.kbCite;
      const target=host.querySelector(`[data-kb-doc-index="${CSS.escape(String(idx))}"]`);
      if(!target)return;
      host.querySelectorAll('.run-kb-item.is-highlighted').forEach(el=>el.classList.remove('is-highlighted'));
      target.classList.add('is-highlighted');
      target.scrollIntoView?.({behavior:'smooth',block:'nearest'});
      window.clearTimeout(host._kbHighlightTimer);
      host._kbHighlightTimer=window.setTimeout(()=>target.classList.remove('is-highlighted'),2000);
    };
  });
  host.querySelectorAll('[data-kb-toggle-refs]').forEach(btn=>{
    btn.onclick=()=>{
      const expanded=btn.dataset.kbToggleRefs==='1';
      const next=!expanded;
      btn.dataset.kbToggleRefs=next?'1':'0';
      const sec=btn.closest('.run-kb-section');
      sec?.querySelectorAll('.run-kb-item.is-extra').forEach(el=>{el.hidden=!next});
      const cnt=btn.dataset.kbHiddenCount||'0';
      btn.textContent=next?L('收起','Collapse'):L(`展开其余 ${cnt} 篇`,`Show ${cnt} more docs`);
    };
  });
}
function knowledgeArtifactCitations(event){
  if(event.name!=='knowledge.call')return '';
  const readId=event.attributes?.knowledgeReadId;
  const nodeReads=state.activeRun?.nodes?.[event.nodeId]?.knowledgeReads||[];
  const read=readId?nodeReads.find(r=>r.id===readId):null;
  const query=event.attributes?.query||read?.query||'';
  const targets=Array.isArray(event.attributes?.targets)&&event.attributes.targets.length?event.attributes.targets:(Array.isArray(read?.targets)?read.targets:[]);
  const evidences=Array.isArray(read?.evidences)?read.evidences:[];
  const hits=event.attributes?.hits;
  const parts=[];
  if(read?.status)parts.push(`<span>${lfT('状态：','Status: ')}</span><span data-i18n-data>${escapeHTML(read.status)}</span>`);
  if(query)parts.push(`<span>${lfT('检索词：','Query: ')}</span><span data-i18n-data>${escapeHTML(query)}</span>`);
  const formatEv=ev=>{
    const name=ev.title||ev.documentId||ev.sourceId||ev.id;
    const label=ev.sourceName&&ev.sourceName!==name?`${ev.sourceName} / ${name}`:name;
    return `<span data-i18n-data>${escapeHTML(label)}</span>`;
  };
  if(evidences.length){
    const citedEvs=evidences.filter(ev=>ev.cited);
    if(citedEvs.length){
      parts.push(`<span>${lfT('实际使用：','Actually used: ')}</span>${citedEvs.slice(0,5).map(ev=>{
        const where=ev.citedIn?.length?` (<span data-i18n-data>${escapeHTML([...new Set(ev.citedIn.map(runCitedInLabel))].join(lfT('、',', ')))}</span>)`:'';
        return formatEv(ev)+where;
      }).join(lfT('、',', '))}`);
    }
    const retrievedList=evidences.slice(0,5).map(ev=>ev.cited?`${formatEv(ev)}<span>${lfT('（已引用）',' (cited)')}</span>`:formatEv(ev));
    parts.push(`<span>${lfT('检索命中：','Retrieved: ')}</span>${retrievedList.join(lfT('、',', '))}`);
  }else if(targets.length){
    parts.push(`<span>${lfT('检索命中：','Retrieved: ')}</span><span data-i18n-data>${escapeHTML(targets.join(lfT('、',', ')))}</span>`);
  }else if(typeof hits==='number'&&hits>0){
    parts.push(lfT(`命中 ${hits} 条`,`${hits} hit${hits===1?'':'s'}`));
  }
  if(read?.warning)parts.push(`<span>${lfT('提示：','Note: ')}</span><span data-i18n-data>${escapeHTML(read.warning)}</span>`);
  const markers=[...(readId?[`[[knowledge:${readId}]]`]:[]),...evidences.map(ev=>`[[knowledge:${ev.id}]]`)];
  const artifacts=markers.length?(state.activeRun?.artifacts||[]).filter(a=>a.nodeId===event.nodeId && a.attempt===event.attributes.attempt && markers.some(m=>a.content?.includes(m))):[];
  if(artifacts.length)parts.push(lfT('产物已引用 · ','Cited in artifacts · ')+artifacts.map(a=>escapeHTML(a.name)).join(lfT('、',', ')));
  return parts.length?parts.map(p=>`<p>${p}</p>`).join(''):'';
}
// Entries are functions so each title resolves per call, like every other string here.
const RUN_TRACE_TITLES={
  'agent.completed':()=>lfT('Agent 执行结束','Agent execution ended'),
  'agent.initialized':()=>lfT('Agent 会话已就绪','Agent session ready'),
  'agent.output':()=>lfT('Agent 输出','Agent output'),
  'agent.reasoning':()=>lfT('模型公布的推理摘要','Model-reported reasoning summary'),
  'artifact.published':()=>lfT('已保存节点产物','Node artifact saved'),
  'artifact.contract.validated':()=>lfT('产物校验通过','Artifact validation passed'),
  'gate.mr.failed':()=>lfT('合并请求验收失败','PR validation failed'),
  'gate.mr.passed':()=>lfT('合并请求验收通过','PR validation passed'),
  'gate.submit.received':()=>lfT('已提交节点结论','Node result submitted'),
  'model.error':()=>lfT('模型服务返回错误','Model service error'),
  'node.commit.failed':()=>lfT('保存代码提交失败','Could not save the commit'),
  'process.finished':()=>lfT('执行进程已结束','Process ended'),
  'process.start_failed':()=>lfT('执行进程启动失败','Process could not start'),
  'process.started':()=>lfT('已启动执行进程','Process started'),
  'repository.checked_out':()=>lfT('仓库已就绪','Repository ready'),
  'route.decided':()=>lfT('已选择后续步骤','Next steps selected'),
  'run.parked':()=>lfT('工作区已暂停占用','Workspace parked'),
  'run.resumed':()=>lfT('运行已恢复','Run resumed'),
  'runner.claimed':()=>lfT('执行机器已接单','Runner claimed the run'),
  'runner.completed':()=>lfT('执行机器已结束执行','Runner finished'),
  'runner.dispatch':()=>lfT('已派发到执行机器','Dispatched to a runner'),
  'runner.started':()=>lfT('执行机器开始运行','Runner started'),
  'sandbox.closed':()=>lfT('隔离环境已关闭','Sandbox closed'),
  'sandbox.created':()=>lfT('隔离环境已就绪','Sandbox ready'),
  'script.completed':()=>lfT('脚本执行结束','Script finished'),
  'sop.child.started':()=>lfT('子 LOOP 已启动','Child LOOP started'),
  'usage.final':()=>lfT('模型用量已统计','Model usage recorded'),
};
function runTraceNodeName(nodeId,runId){
  const active=state.activeRun;
  const run=runId&&active?.id!==runId?childRunState(runId):active;
  return run?.workflowSnapshot?.nodes?.find(node=>node.id===nodeId)?.name||'';
}
function telemetryTitle(e){
  let label=Object.hasOwn(RUN_TRACE_TITLES,e.name)?RUN_TRACE_TITLES[e.name]():null;
  if(e.name==='model.request')label=e.phase==='finish'?lfT('模型调用结束','Model call ended'):lfT('开始调用模型','Calling model');
  if(e.category==='tool')label=e.phase==='finish'?(e.level==='error'?lfT('工具调用失败','Tool failed'):lfT('工具调用结束','Tool call ended')):lfT('调用工具','Calling tool');
  if(e.level==='error'){
    if(e.name==='agent.completed')label=lfT('Agent 执行失败','Agent execution failed');
    if(e.name==='process.finished')label=lfT('执行进程失败','Process failed');
    if(e.name==='script.completed')label=lfT('脚本失败','Script failed');
  }
  if(!label)label=Object.hasOwn(RUN_TRACE_CATEGORIES,e.category)?RUN_TRACE_CATEGORIES[e.category]():lfT('运行事件','Run event');
  return label;
}
function telemetryItemHTML(e){
  const details=Boolean(state.runTelemetryDetails);
  const hook=isHookAdapter(e.source?.adapter),tag=hook?'Hook':isOTLPAdapter(e.source?.adapter)?'OTEL':'';
  const title=telemetryTitle(e);
  const repository=e.attributes?.repositoryName||e.attributes?.repositoryDir||e.attributes?.repositoryId||'';
  const node=details?e.nodeId:runTraceNodeName(e.nodeId,e.runId);
  const code=details?[e.name,e.phase,e.toolCallId].filter(Boolean).join(' · '):'';
  const note=String(e.message||'').trim();
  const message=details||['output','reasoning'].includes(e.category)?note:note.split('\n')[0].slice(0,320);
  return `<article class="telemetry-event ${escapeHTML(e.category||'')}"><time>${new Date(e.timestamp).toLocaleTimeString()}</time><span class="telemetry-category">${escapeHTML(telemetryLabel(e))}${tag?`<em class="adapter-tag">${tag}</em>`:''}</span><div><b data-i18n-data>${escapeHTML(title)}</b>${message?`<p class="msg" data-i18n-data>${escapeHTML(message)}</p>`:''}${traceArtifactPreviewHTML(e)}${knowledgeArtifactCitations(e)}${details&&hook?hookTraceDetails(e):''}<small data-i18n-data>${[node,repository,hook&&e.source?.provider,e.model].filter(Boolean).map(escapeHTML).join(' · ')}</small>${code?`<small class="telemetry-event-code"><code>${escapeHTML(code)}</code></small>`:''}</div></article>`;
}
function traceArtifactPreviewHTML(event){
  if(event.category!=='artifact'||event.name!=='artifact.published')return '';
  const runId=event.runId||state.runTelemetry?.runId||state.activeRun?.id;
  if(!runId)return '';
  let artifactId=event.attributes?.artifactId;
  if(!artifactId&&event.attributes?.path&&event.nodeId){
    const run=state.activeRun?.id===runId?state.activeRun:childRunState(runId);
    const matches=(run?.artifacts||[]).filter(a=>a.nodeId===event.nodeId&&a.path===event.attributes.path);
    if(matches.length===1)artifactId=matches[0].id;
  }
  return typeof artifactId==='string'&&artifactId
    ?`<button type="button" class="button ghost small trace-artifact-preview" data-review-run="${escapeHTML(runId)}" data-review-artifact="${escapeHTML(artifactId)}" data-i18n-data>${lfT('预览产物','Preview artifact')}</button>`:'';
}
function runDetailLevelButton(detail,attr){
  return `<button type="button" class="button ghost small" ${attr} aria-pressed="${Boolean(detail)}" data-i18n-data>${detail?lfT('切换到简洁视图','Show summary'):lfT('显示技术细节','Show technical details')}</button>`;
}
function telemetryFeedHTML(events,adapter){
  return [...events].reverse().map(telemetryItemHTML).join('')||`<div class="empty-inline"><p>${telemetryEmptyHint(adapter)}</p></div>`;
}
async function loadRunLogs(runId,nodeId,more=false){
  if(!more&&state.runLogs?.runId===runId&&state.runLogs?.nodeId===nodeId&&state.runLogs.loading)return;
  const params=new URLSearchParams({limit:'100'});
  if(nodeId)params.set('nodeId',nodeId);
  if(more&&state.runLogs?.runId===runId&&state.runLogs.nodeId===nodeId&&state.runLogs.nextBefore)params.set('before',String(state.runLogs.nextBefore));
  const prev=(!more||state.runLogs?.runId!==runId||state.runLogs?.nodeId!==nodeId)?(state.runLogs?.runId===runId&&state.runLogs?.nodeId===nodeId?state.runLogs.items:[]):state.runLogs.items;
  if(!more){state.runLogs={runId,nodeId,items:prev||[],loaded:!!(prev&&prev.length),loading:true,hasMore:!!state.runLogs?.hasMore,nextBefore:state.runLogs?.nextBefore||0,maxSeq:state.runLogs?.maxSeq||0}}
  try{
    const data=await api(`/api/runs/${encodeURIComponent(runId)}/logs?${params}`,{silent:true});
    const incoming=data.logs||[];
    const items=more?mergeSeqItems(incoming, prev||[], l=>l.sequence):mergeSeqItems(prev||[], incoming, l=>l.sequence);
    const seqs=items.map(l=>Number(l.sequence||0));
    state.runLogs={runId,nodeId,items,loaded:true,loading:false,hasMore:!!data.hasMore||(!more&&incoming.length>=100),nextBefore:data.nextBefore||(seqs.length?Math.min(...seqs.filter(Boolean)):0),maxSeq:seqs.length?Math.max(...seqs):0};
    if(state.activeRun&&runPageTarget(state.activeRun,state.selectedRunNode).runId===runId){const host=$('#runDetail');if(host?.dataset.runId===state.activeRun.id)patchRunLive(state.activeRun);else renderRunDetail(state.activeRun)}
  }catch(e){if(state.runLogs?.runId===runId)state.runLogs.loading=false;toast(e.message,'err')}
}
async function loadRunTelemetry(runId,nodeId,more=false){
  const adapter=state.runTelemetryAdapter||'live';
  if(!more&&state.runTelemetry?.runId===runId&&state.runTelemetry?.nodeId===nodeId&&state.runTelemetry?.adapter===adapter&&state.runTelemetry.loading)return;
  const params=new URLSearchParams({limit:'100',adapter});
  if(nodeId)params.set('nodeId',nodeId);
  if(more&&state.runTelemetry?.runId===runId&&state.runTelemetry.nodeId===nodeId&&state.runTelemetry.adapter===adapter&&state.runTelemetry.nextBefore)params.set('before',String(state.runTelemetry.nextBefore));
  const same=state.runTelemetry?.runId===runId&&state.runTelemetry?.nodeId===nodeId&&state.runTelemetry?.adapter===adapter;
  const prev=(!more||!same)?(same?state.runTelemetry.items:[]):state.runTelemetry.items;
  if(!more){state.runTelemetry={runId,nodeId,adapter,items:prev||[],loaded:!!(prev&&prev.length),loading:true,hasMore:!!state.runTelemetry?.hasMore,nextBefore:state.runTelemetry?.nextBefore||0,maxSeq:state.runTelemetry?.maxSeq||0}}
  try{
    const data=await api(`/api/runs/${encodeURIComponent(runId)}/telemetry?${params}`,{silent:true});
    const incoming=data.events||[];
    const items=more?mergeSeqItems(incoming, prev||[], e=>e.sequence):mergeSeqItems(prev||[], incoming, e=>e.sequence);
    const seqs=items.map(e=>Number(e.sequence||0));
    state.runTelemetry={runId,nodeId,adapter,items,loaded:true,loading:false,hasMore:!!data.hasMore||(!more&&incoming.length>=100),nextBefore:data.nextBefore||(seqs.length?Math.min(...seqs.filter(Boolean)):0),maxSeq:seqs.length?Math.max(...seqs):0};
    if(state.activeRun&&runPageTarget(state.activeRun,state.selectedRunNode).runId===runId){const host=$('#runDetail');if(host?.dataset.runId===state.activeRun.id)patchRunLive(state.activeRun);else renderRunDetail(state.activeRun)}
  }catch(e){if(state.runTelemetry?.runId===runId)state.runTelemetry.loading=false;toast(e.message,'err')}
}
function ensureRunPages(runId,nodeId){
  if(!runId)return;
  if(!(state.runLogs?.runId===runId&&state.runLogs.nodeId===nodeId&&(state.runLogs.loaded||state.runLogs.loading)))loadRunLogs(runId,nodeId,false);
  const adapter=state.runTelemetryAdapter||'live';
  if(!(state.runTelemetry?.runId===runId&&state.runTelemetry.nodeId===nodeId&&state.runTelemetry.adapter===adapter&&(state.runTelemetry.loaded||state.runTelemetry.loading)))loadRunTelemetry(runId,nodeId,false);
}
const RUN_TRACE_CATEGORIES={
  lifecycle:()=>lfT('执行进度','Execution progress'),hook:()=>lfT('Hook 执行','Hook execution'),
  script:()=>lfT('脚本','Script'),model:()=>lfT('模型调用','Model call'),reasoning:()=>lfT('推理摘要','Reasoning summary'),
  output:()=>lfT('输出','Output'),tool:()=>lfT('工具','Tool'),usage:()=>lfT('Token 用量','Token usage'),
  process:()=>lfT('进程','Process'),verification:()=>lfT('验收','Validation'),sandbox:()=>lfT('隔离环境','Sandbox'),
  artifact:()=>lfT('交付物','Artifact'),workspace:()=>lfT('工作区','Workspace'),orchestration:()=>lfT('流程','Workflow'),
  preview:()=>lfT('预览','Preview'),mcp:()=>lfT('MCP 服务','MCP service'),error:()=>lfT('执行错误','Execution error'),
};
function telemetryLabel(e){
  return Object.hasOwn(RUN_TRACE_CATEGORIES,e.category)?RUN_TRACE_CATEGORIES[e.category]():lfT('事件','Event');
}
function matchTelemetryAdapter(e,view){
  const a=e?.source?.adapter||'';
  if(!view||view==='all')return true;
  if(view==='hooks')return isHookAdapter(a);
  if(view==='otel')return isOTLPAdapter(a);
  if(view==='live')return !isHookAdapter(a)&&!isOTLPAdapter(a);
  return a===view;
}
function telemetrySectionTitle(adapter){return ({live:lfT('节点实时轨迹','Step live trace'),hooks:lfT('Hook 轨迹','Hook trace'),otel:lfT('OTEL 轨迹','OTEL trace')})[adapter]||lfT('节点轨迹','Step trace')}
function telemetryEmptyHint(adapter){
  if(adapter==='hooks')return lfT('此步骤尚未收到 Hook 事件。支持 Hook 的 CLI 触发角色级 Hook 后会在这里显示。','No Hook events have arrived for this step. Role-level Hook events from supported CLIs appear here.');
  if(adapter==='otel')return lfT('此步骤尚未收到 OTEL span。可检查所用 CLI 的 OTLP 导出配置。','No OTEL spans have arrived for this step. Check the CLI’s OTLP export configuration.');
  return lfT('此步骤尚未上报实时事件。可切到 Worker 日志查看已采集的输出。','No live events have been reported for this step. Check Worker logs for captured output.');
}
function runWorkerLogsHTML(items){
  return visibleWorkerLogs(items).map(logLineHTML).join('')||`<div class="empty-inline"><p>${lfT('此步骤尚未收到 Worker 日志。','No Worker logs have arrived for this step.')}</p></div>`;
}
function telemetrySourceTabs(adapter,attr){
  return `<div class="trace-source-tabs">${[['live',lfT('实时','Live')],['hooks','Hook'],['otel','OTEL']].map(([id,label])=>`<button type="button" class="${adapter===id?'active':''}" ${attr}="${id}">${label}</button>`).join('')}</div>`;
}
function captureScrollBox(el){if(!el)return null;return {top:el.scrollTop,left:el.scrollLeft,stick:(el.scrollHeight-el.clientHeight-el.scrollTop)<72}}
function restoreScrollBox(el,saved,fallbackBottom){if(!el)return;if(saved){el.scrollTop=saved.stick?el.scrollHeight:saved.top;if(saved.left!=null)el.scrollLeft=saved.left;return}if(fallbackBottom)el.scrollTop=el.scrollHeight}
function resetRunScroll(runId){state.uiScroll={runId,nodeId:'',graphLeft:0,feedTop:0,telTop:0,mainTop:0,feedStick:true,telStick:true}}
function bindRunScrollLocks(host,runId,nodeId){
  if(!state.uiScroll||state.uiScroll.runId!==runId)resetRunScroll(runId);
  if(state.uiScroll.nodeId!==nodeId){state.uiScroll.nodeId=nodeId;state.uiScroll.feedTop=0;state.uiScroll.telTop=0;state.uiScroll.feedStick=true;state.uiScroll.telStick=true}
  const graph=host.querySelector('.run-graph'),feed=host.querySelector('.worker-log-feed'),tel=host.querySelector('.telemetry-feed'),main=host.querySelector('.run-detail-main');
  if(graph){graph.scrollLeft=state.uiScroll.graphLeft||0;graph.onscroll=()=>{state.uiScroll.graphLeft=graph.scrollLeft}}
  if(main){main.scrollTop=state.uiScroll.mainTop||0;main.onscroll=()=>{state.uiScroll.mainTop=main.scrollTop}}
  const bindBottom=(el,key,stickKey)=>{if(!el)return;el.scrollTop=state.uiScroll[stickKey]?el.scrollHeight:state.uiScroll[key];el.onscroll=()=>{state.uiScroll[key]=el.scrollTop;state.uiScroll[stickKey]=(el.scrollHeight-el.clientHeight-el.scrollTop)<72}};
  bindBottom(feed,'feedTop','feedStick');
  // Telemetry is rendered newest-first, so its live edge is the top rather
  // than the bottom used by chronological Worker logs.
  if(tel){tel.scrollTop=state.uiScroll.telStick?0:state.uiScroll.telTop;tel.onscroll=()=>{state.uiScroll.telTop=tel.scrollTop;state.uiScroll.telStick=tel.scrollTop<72}}
}
function liveUsageHTML(r){
  const usage=r.usage||{};
  return `<span>${lfT('资源消耗','Resource usage')}</span><b>${formatTokens(usage.totalTokens)} tokens · ${r.toolCalls||0} tools</b><small>${lfT(`${formatTokens(usage.inputTokens)} 输入 / ${formatTokens(usage.outputTokens)} 输出 · cache ${formatTokens(usage.cacheReadTokens)} 命中 / ${formatTokens(usage.cacheWriteTokens)} 写入 · $${Number(usage.costUsd||0).toFixed(4)}`,`${formatTokens(usage.inputTokens)} in / ${formatTokens(usage.outputTokens)} out · cache ${formatTokens(usage.cacheReadTokens)} hits / ${formatTokens(usage.cacheWriteTokens)} writes · $${Number(usage.costUsd||0).toFixed(4)}`)}</small><small class="usage-source">${lfT('实时 stream-json · Hook / OTEL 只进轨迹','Live stream-json · Hook / OTEL data goes to the trace only')}</small>`;
}
// English rendering of the Chinese skip reasons produced by the engine (internal/engine/workflow_routing.go). i18n:zh-compat
function skipReasonTextEN(t){
  return String(t)
    .replace(/ 已跳过（/g,' was skipped (') // i18n:zh-compat
    .replace(/ 已跳过/g,' was skipped') // i18n:zh-compat
    .replace(/ 已命中其他条件，未选择默认分支/g,' matched another condition, so the default branch was not selected') // i18n:zh-compat
    .replace(/ 路由 (\[[^\]]*\]) 未选择此分支/g,' route $1 did not select this branch') // i18n:zh-compat
    .replace(/ 的产物 (.*?) 字段 (.*?) 未匹配条件 /g,' artifact $1 field $2 did not match condition ') // i18n:zh-compat
    .replace(/；/g,'; ').replace(/）/g,')');
}
function skipReasonText(nr,wf,node){
  const raw=String(nr?.skipReason||lfT('上游分支未被选中','The upstream branch was not selected'));
  const upstream=(wf?.nodes||[]).filter(n=>n.id);
  // Match the upstream id before looking for delimiters. Payloads may also
  // contain a plausible reason ending, so try each ending before rewriting.
  function* details(rest){
    const fixed=rest.match(/^(?: 已跳过（| 已跳过(?=；|）|$)| 已命中其他条件，未选择默认分支(?=；|）|$))/)?.[0]; // i18n:zh-compat engine reasons (workflow_routing.go)
    if(fixed){yield fixed;return}
    if(rest.startsWith(' 路由 [')){ // i18n:zh-compat
      for(const match of rest.matchAll(/\] 未选择此分支(?=；|）|$)/g))yield rest.slice(0,match.index+match[0].length); // i18n:zh-compat
    }else if(rest.startsWith(' 的产物 ')){ // i18n:zh-compat
      // Scan marker positions independently: one quoted value can contain a
      // marker that would terminate a different, equally valid interpretation.
      const marker=' 未匹配条件 '; // i18n:zh-compat
      const value=/(?:"(?:\\.|[^"\\])*"|true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=；|）|$)/y;
      for(let i=rest.indexOf(marker);i!==-1;i=rest.indexOf(marker,i+1)){
        value.lastIndex=i+marker.length;
        if(value.test(rest))yield rest.slice(0,value.lastIndex);
      }
    }
  }
  const parents=Array.isArray(wf?.edges)?new Map():null;
  for(const {source,target} of wf?.edges||[]){
    if(!parents.has(target))parents.set(target,new Set());
    parents.get(target).add(source);
  }
  // Check complete, graph-consistent interpretations. A longer ID can look
  // like two joined reasons; rewriting only a unique parse avoids guessing.
  // Bound the search and preserve the original text if it cannot finish.
  let remaining=512, matches=0, text='';
  function parse(offset,targets,formatted,afterReason){
    if(matches>1||remaining<0)return;
    if(--remaining<0)return;
    if(offset===raw.length){
      if(afterReason&&targets.length===1){matches++;text=formatted}
      return;
    }
    const rest=raw.slice(offset);
    if(afterReason){
      if(rest[0]==='；')parse(offset+1,targets,formatted+'；',false);
      if(rest[0]==='）'&&targets.length>1)parse(offset+1,targets.slice(0,-1),formatted+'）',true);
      return;
    }
    const target=targets[targets.length-1];
    for(const {id,name} of upstream){
      if(matches>1||remaining<0)return;
      if((parents&&target&&!parents.get(target)?.has(id))||!rest.startsWith(id))continue;
      for(const detail of details(rest.slice(id.length))){
        const nested=detail===' 已跳过（'; // i18n:zh-compat
        parse(offset+id.length+detail.length,nested?[...targets,id]:targets,formatted+(name||id)+detail,!nested);
        if(matches>1||remaining<0)return;
      }
    }
  }
  parse(0,[node?.id],'',false);
  if(matches!==1||remaining<0)return lfT(raw,skipReasonTextEN(raw));
  const current=node?.name||'';
  return current&&text!==raw?lfT(`上游${text}，因此跳过 ${current}`,`Upstream ${skipReasonTextEN(text)}, so ${current} was skipped`):lfT(text,skipReasonTextEN(text));
}
function gateResultCardHTML(nr,nodeType,wf,node){
  if(runRecoveryKind(nr))return '';
  if(nr?.status==='skipped')return `<div class="node-skip-reason"><strong>${lfT('跳过原因','Skip reason')}</strong><p>${escapeHTML(skipReasonText(nr,wf,node))}</p></div>`;
  const gate=nr?.gateResult;
  if(gate&&nr.status==='waiting_approval'){
    const findings=(gate.findings||[]).map(f=>`<li><b>${escapeHTML(f.title||lfT('待确认项','Item to review'))}</b>${f.evidence?`<p>${escapeHTML(f.evidence)}</p>`:''}</li>`).join('');
    return `<div class="node-decision human"><b>${lfT('等待人工确认','Waiting for human confirmation')}</b><div><strong>${lfT('需要确认','Needs your confirmation')}</strong><p>${escapeHTML(gate.actionRequired||lfT('请结合节点产物和执行证据作出判断。','Decide based on the step’s artifacts and the execution evidence.'))}</p></div><div><strong>${lfT('Agent 判断依据','Agent’s reasoning')}</strong><p>${escapeHTML(gate.reason||lfT('未提供','Not provided'))}</p></div>${gate.summary?`<div><strong>${lfT('摘要','Summary')}</strong><p>${escapeHTML(gate.summary)}</p></div>`:''}${findings?`<ul>${findings}</ul>`:''}</div>`;
  }
  if(gate&&nr.status==='failed'){
    const findings=(gate.findings||[]).map(f=>`<li><b>${escapeHTML(f.title||lfT('失败项','Failed item'))}</b>${f.evidence?`<p>${escapeHTML(f.evidence)}</p>`:''}</li>`).join('');
    // Only fail/rework decisions explain the failure in the agent's own words.
    // When the node failed with a pass/human decision (artifact contract or
    // command gate failed afterwards), nr.error is the real failure reason and
    // gate.reason ("task completed") must not mask it.
    const agentOwnsFailure=gate.decision==='fail'||gate.decision==='rework';
    const reason=agentOwnsFailure?(gate.reason||nr.error||lfT('未提供','Not provided')):(nr.error||lfT('未提供','Not provided'));
    const terminalNote=agentOwnsFailure?'':`<strong>${lfT('Agent 终态','Agent’s final state')}</strong><p>${gate.decision==='pass'?lfT('pass：Agent 认为任务已完成，但节点客观校验未通过','pass: the agent considers the task done, but the step’s objective validation failed'):lfT(`Agent 提交了 ${escapeHTML(gate.decision||'未知终态')}，节点随后失败`,`The agent submitted ${escapeHTML(gate.decision||'an unknown final state')}, and the step then failed`)}</p>`;
    return `<div class="node-error"><b>${lfT('执行失败','Execution failed')}</b><div class="node-error-detail"><strong>${lfT('失败原因','Failure reason')}</strong><p>${escapeHTML(reason)}</p>${credentialActionHTML(reason)}${terminalNote}${gate.summary?`<strong>${lfT('摘要','Summary')}</strong><p>${escapeHTML(gate.summary)}</p>`:''}${findings?`<ul>${findings}</ul>`:''}</div></div>`;
  }
  if(nr?.status!=='failed')return '';
  const error=nr.error||'';
  const script=nodeType==='script'||nodeType==='command';
  let outputHTML='';
  if(script&&(!error||/(?:^|:\s*)exit status \d+\s*$/.test(error))){
    const output=(nr.outputTail||nr.output||'').trim();
    // Runs recorded before failed scripts stopped storing the "no stdout"
    // summary would otherwise show that summary as the script's output.
    if(output&&!/^# (?:脚本执行结果|Script execution result)\n[\s\S]*- (?:标准输出：无|Standard output: none)$/.test(output)){ // i18n:zh-compat
      const tail=output.slice(-600).replace(/^[\uDC00-\uDFFF]/,'').split(/\r?\n/).slice(-5).join('\n');
      outputHTML=`<div class="node-error-detail"><strong>${lfT('脚本末尾输出','Last script output')}</strong><pre>${nr.outputTail||tail!==output?'…':''}${escapeHTML(tail)}</pre></div>`;
    }
  }
  const reason=error||(!outputHTML?lfT('未记录失败原因，请查看此节点的 Worker 日志。','No failure reason was recorded. Check the Worker logs for this node.'):'');
  return `<div class="node-error"><b>${lfT('执行失败','Execution failed')}</b>${reason?`<pre>${escapeHTML(reason)}</pre>`:''}${outputHTML}${credentialActionHTML(error)}</div>`;
}
function unescapeJSONString(body){
  const attempt=value=>{try{return JSON.parse('"'+value+'"')}catch{return null}};
  let text=attempt(body);
  if(text==null){
    const cut=body.replace(/\\+$/,slash=>slash.length%2?slash.slice(0,-1):slash);
    text=attempt(cut);
  }
  return text==null?body.replace(/\\n/g,'\n').replace(/\\t/g,'\t').replace(/\\"/g,'"').replace(/\\\\/g,'\\'):text;
}
function prettyIfJSON(value){
  const text=String(value??'');
  const trimmed=text.trim();
  if(!trimmed.startsWith('{')&&!trimmed.startsWith('['))return text;
  try{return JSON.stringify(JSON.parse(trimmed),null,2)}catch{return text}
}
function assistantMessageText(message){
  if(!message||typeof message!=='object')return '';
  const content=message.content;
  if(typeof content==='string')return content;
  if(!Array.isArray(content))return '';
  return content.map(block=>{
    if(!block)return '';
    if(typeof block==='string')return block;
    if(block.type==='text'||block.type==='output_text')return block.text||'';
    return '';
  }).filter(Boolean).join('\n');
}
function looseProtocolText(raw){
  const trimmed=String(raw||'').trim();
  if(!trimmed.startsWith('{'))return '';
  if(!/"role"\s*:\s*"assistant"|"type"\s*:\s*"(?:assistant|result|agent_message)"/.test(trimmed))return '';
  const result=raw.match(/"result"\s*:\s*"((?:\\.|[^"\\])*)/);
  const text=raw.match(/"text"\s*:\s*"((?:\\.|[^"\\])*)/);
  const body=(result&&result[1])||(text&&text[1])||'';
  return body?unescapeJSONString(body):'';
}
function displayNodeOutput(raw){
  const text=String(raw??'');
  const trimmed=text.trim();
  if(!trimmed)return '';
  let resultText='',lastAssistant='',sawProtocol=false;
  for(const line of trimmed.split(/\r?\n/)){
    const item=line.trim();
    if(!item.startsWith('{'))continue;
    let obj;
    try{obj=JSON.parse(item)}catch{continue}
    if(!obj||typeof obj!=='object')continue;
    if(obj.type==='result'&&typeof obj.result==='string'){
      sawProtocol=true;
      if(obj.result.trim())resultText=obj.result;
      continue;
    }
    const message=obj.message&&typeof obj.message==='object'?obj.message:obj;
    if(obj.type==='assistant'||message.role==='assistant'){
      const extracted=assistantMessageText(message);
      if(extracted){sawProtocol=true;lastAssistant=extracted}
      continue;
    }
    const itemBody=obj.item&&typeof obj.item==='object'?obj.item:obj;
    if((obj.type==='agent_message'||itemBody.type==='agent_message')&&typeof itemBody.text==='string'&&itemBody.text.trim()){
      sawProtocol=true;
      lastAssistant=itemBody.text;
    }
  }
  const chosen=resultText||(sawProtocol?lastAssistant:'')||looseProtocolText(trimmed);
  return prettyIfJSON(chosen||text);
}
function inspectorNeedsRefresh(host,r){
  const selected=state.selectedRunNode,nr=r.nodes?.[selected]||{};
  if((nr.status==='skipped')!==Boolean(host.querySelector('.node-skip-reason')))return true;
  if(Boolean(r.pauseRequested)!==Boolean(host.querySelector('.paused-run-callout')))return true;
  if(r.pauseRequested){
    const hasContextField=Boolean(host.querySelector('.paused-run-callout [data-human-context]'));
    if(hasContextField!==isRunPausedForAgent(r))return true;
  }
  const output=host.querySelector('.node-output');
  if(nr.output&&(!output||output.classList.contains('empty')))return true;
  if(nr.output){const pre=output.querySelector('pre');if(pre&&(pre.dataset.outputRaw??pre.textContent)!==displayNodeOutput(nr.output))return true}
  if(!nr.output&&output&&!output.classList.contains('empty'))return true;
  const inspector=host.querySelector('.node-inspector');
  if(inspector&&(inspector.dataset.kbSig||'')!==nodeKnowledgeSignature(nr))return true;
  const arts=(r.artifacts||[]).filter(a=>a.nodeId===selected);
  if(arts.length!==host.querySelectorAll('.node-artifact-card').length)return true;
  const hasCallout=Boolean(host.querySelector('.approval-callout,.node-decision,.node-error'));
  const needsCallout=nr.status==='waiting_approval'||nr.status==='failed';
  return needsCallout&&!hasCallout;
}
function selectRunNode(nodeId){
  if(!nodeId)return;
  const same=state.selectedRunNode===nodeId;
  state.selectedRunNode=nodeId;
  if(!same){state.runLogs=null;state.runTelemetry=null}
  const run=state.activeRun;if(!run)return;
  state._scrollToDrill=true;
  renderRunDetail(run);
  if(!same){const pg=runPageTarget(run,nodeId);ensureRunPages(pg.runId,pg.nodeId)}
}
/** Show the motion effect only for steps that are actually executing, excluding paused, cancelled, and child-flow awaiting confirmation. */
function nodeInspectorIsRunning(run,nodeId){
  if(run.status!=='running'||run.pauseRequested||run.cancelRequested||run.nodes?.[nodeId]?.status!=='running')return false;
  /** A loaded child flow corrects the transitional state where the parent step still reads as running. */
  const child=childRunState(run.nodes[nodeId].childRunId);
  return (!child||(child.status==='running'&&!child.pauseRequested&&!child.cancelRequested))&&graphNodeView(run,nodeId).cls==='running';
}
function patchRunLive(r){
  const host=$('#runDetail');if(!host||host.dataset.runId!==r.id||host.dataset.controlSignature!==runControlSignature(r)){renderRunDetail(r);return}
  const usageHost=host.querySelector('[data-run-usage]');
  if(usageHost){const html=liveUsageHTML(r);if(usageHost.innerHTML!==html)usageHost.innerHTML=html}
  if(inspectorNeedsRefresh(host,r)){renderRunDetail(r);return}
  const sandboxChip=host.querySelector('[data-run-sandbox]');
  if(sandboxChip){
    const sandbox=runSandboxDetails(r), label=sandboxChip.querySelector('code');
    if(sandboxChip.title!==sandbox.title)sandboxChip.title=sandbox.title;
    if(label.textContent!==sandbox.id)label.textContent=sandbox.id;
  }
  const headerStatus=host.querySelector('.run-header-main .status');if(headerStatus){headerStatus.className=`status ${runDisplayStatusClass(r)}`;headerStatus.textContent=runDisplayStatus(r)}
  const progress=runProgress(r),bar=host.querySelector('.run-progress.large i'),pct=host.querySelector('.run-progress-pct'),count=host.querySelector('.run-progress-cell>b');
  if(bar)bar.style.width=progress.pct+'%';if(pct)pct.textContent=lfT(progress.pct+'% 已完成',progress.pct+'% complete');if(count)count.textContent=lfT(`${progress.done} / ${progress.total} 节点已结束`,`${progress.done} / ${progress.total} steps finished`);
  host.querySelectorAll('[data-run-node]').forEach(btn=>{
    const n=r.nodes?.[btn.dataset.runNode]||{},small=btn.querySelector('small');
    const gv=graphNodeView(r,btn.dataset.runNode);
    btn.className=`graph-node ${gv.cls} ${state.selectedRunNode===btn.dataset.runNode?'selected':''}`;
    if(small){const upstreamSep=lfT(' · 上游',' · Upstream'),extra=(small.textContent.split(upstreamSep)[1]);small.textContent=`${gv.text}${extra?`${upstreamSep} ${extra}`:''}`}
    const count=(r.artifacts||[]).filter(a=>a.nodeId===btn.dataset.runNode).length;
    let em=btn.querySelector('em');
    if(count){if(!em){em=document.createElement('em');btn.appendChild(em)}em.textContent=lfT(`${count} 产物`,`${count} artifact${count===1?'':'s'}`)}else if(em)em.remove();
  });
  const selected=state.selectedRunNode,nr=r.nodes?.[selected]||{};
  /** Keep the existing elements so continuous log updates do not restart the motion effect. */
  const inspectorRunning=nodeInspectorIsRunning(r,selected);
  const inspectorStatus=host.querySelector('.node-inspector .status');if(inspectorStatus){inspectorStatus.className=`status node-inspector-status ${nr.status||'pending'}${inspectorRunning?' is-running':''}`;inspectorStatus.textContent=runStepStatusText(nr)}
  const facts=host.querySelectorAll('.node-facts b');
  if(facts[0])facts[0].textContent=String(nr.attempt||0);
  if(facts[1])facts[1].textContent=String(nr.reworkCount||0);
  if(facts[2])facts[2].textContent=formatTokens(nr.usage?.totalTokens);
  if(facts[3])facts[3].textContent=String(nr.toolCalls||0);
  const artifactTotal=host.querySelector('.run-context-grid > div:last-child b');
  if(artifactTotal)artifactTotal.textContent=lfT(`${(r.artifacts||[]).length} 个不可变快照`,`${(r.artifacts||[]).length} immutable snapshot${(r.artifacts||[]).length===1?'':'s'}`);
  const artifactList=host.querySelector('[data-run-artifact-list]');
  if(artifactList)renderNodeArtifactList(artifactList,r,selected);
  const activity=host.querySelector('.node-activity-inline');if(activity){activity.classList.toggle('is-running',inspectorRunning);if(nr.activity){activity.hidden=false;const b=activity.querySelector('b');if(b&&b.textContent!==nr.activity)b.textContent=nr.activity}else{activity.hidden=true}}
  const feed=host.querySelector('.worker-log-feed'),tel=host.querySelector('.telemetry-feed');
  const pg=runPageTarget(r,selected);
  const logPage=state.runLogs?.runId===pg.runId&&state.runLogs.nodeId===pg.nodeId&&state.runLogs.loaded?state.runLogs:null;
  const telAdapter=state.runTelemetryAdapter||'live';
  const telPage=state.runTelemetry?.runId===pg.runId&&state.runTelemetry.nodeId===pg.nodeId&&state.runTelemetry.adapter===telAdapter&&state.runTelemetry.loaded?state.runTelemetry:null;
  if(feed&&logPage){const html=runWorkerLogsHTML(logPage.items);if(feed.innerHTML!==html){feed.innerHTML=html;if(state.uiScroll.feedStick)feed.scrollTop=feed.scrollHeight;else feed.scrollTop=state.uiScroll.feedTop}}
  if(tel&&telPage){
    const html=telemetryFeedHTML(compactTelemetry(telPage.items),telAdapter);
    if(tel.innerHTML!==html){
      tel.innerHTML=html;
      bindReviewArtifactActions(tel,r);
      tel.scrollTop=state.uiScroll.telStick?0:state.uiScroll.telTop;
    }
  }
  const heading=host.querySelector('.trace-section h3');if(heading)heading.textContent=telemetrySectionTitle(telAdapter);
  host.querySelectorAll('[data-tel-adapter]').forEach(b=>b.classList.toggle('active',b.dataset.telAdapter===telAdapter));
  syncHistoryButton(host.querySelector('.worker-log-section'),'data-logs-more',lfT('加载更早的 100 条','Load earlier 100'),!!logPage?.hasMore,()=>loadRunLogs(pg.runId,pg.nodeId,true),logPage?lfT(`${visibleWorkerLogs(logPage.items).length} 条`,`${visibleWorkerLogs(logPage.items).length} loaded`):'');
  syncHistoryButton(host.querySelector('.trace-section'),'data-tel-more',lfT('加载更早的 100 条','Load earlier 100'),!!telPage?.hasMore,()=>loadRunTelemetry(pg.runId,pg.nodeId,true),telPage?lfT(`${compactTelemetry(telPage.items).length} 条已加载`,`${compactTelemetry(telPage.items).length} loaded`):'');
  syncRunWorkspaceRestoreButton(r,host);
  if(state.runDetailTab==='workspace'||runWorkspaceWasCleaned(r))loadRunWorkspace(r.id);
}
function syncHistoryButton(section,attr,label,hasMore,onClick,countText){
  if(!section)return;
  const heading=section.querySelector('.section-heading');
  if(!heading)return;
  const count=heading.querySelector('div span');
  if(count&&countText)count.textContent=countText;
  let actions=heading.querySelector(':scope > div:last-child');
  if(!actions){actions=document.createElement('div');heading.appendChild(actions)}
  let btn=section.querySelector(`[${attr}]`);
  if(hasMore){
    if(!btn){btn=document.createElement('button');btn.className='button ghost small';btn.setAttribute(attr,'1');btn.textContent=label;actions.appendChild(btn)}
    btn.onclick=onClick;
  }else if(btn)btn.remove();
}

function vscodeWorkbenchURL(runId,options={}){
  const params=new URLSearchParams();
  if(runId)params.set('run',runId);
  if(options.embed)params.set('embed','1');
  return `/vscode.html?${params.toString()}`;
}
function vscodeWindowName(runId){return 'agentflow-vscode-'+String(runId||'').replace(/[^A-Za-z0-9_-]/g,'')}
function openVSCodeWindow(runId){
  const win=window.open(vscodeWorkbenchURL(runId),vscodeWindowName(runId),'popup=yes,width=1440,height=900');
  if(!win)return false;
  try{win.focus()}catch(e){}
  return true;
}
function workspaceUnavailableHTML(reason, restoreError, canRetry){
  const error=restoreError?`<p role="alert">${escapeHTML(restoreError)}</p>`:'';
  const retry=restoreError&&canRetry?`<button type="button" class="button ghost small" data-workspace-refresh>${lfT('重试','Retry')}</button>`:'';
  return `<div class="workspace-unavailable"><span>◇</span><b>${lfT('当前无法浏览工作区','The workspace cannot be browsed right now')}</b><p>${escapeHTML(reason||lfT('工作区不可用','Workspace unavailable'))}</p><small>${lfT('运行日志和不可变交付物仍可继续查看。','Run logs and immutable deliverables can still be viewed.')}</small>${error}${retry}</div>`;
}
function runWorkspaceWasCleaned(run){
  const raw=run?.workspaceCleanedAt;
  if(!raw)return false;
  const ts=Date.parse(raw);
  if(!Number.isFinite(ts))return false;
  return new Date(ts).getUTCFullYear()>=1971;
}
function workspaceIsAvailable(run,ws){
  return !!(ws&&ws.runId===run?.id&&ws.cleaned===runWorkspaceWasCleaned(run)&&
    !ws.restoring&&!ws.error&&!ws.restoreError&&ws.info?.available);
}
function workspaceCanRestore(run,ws){
  return !!(ws?.runId===run.id&&ws.cleaned===runWorkspaceWasCleaned(run)&&ws.info?.available===false&&ws.info.restorable);
}
function workspaceRestoreButtonHTML(){
  const hint=lfT('工作区是本次运行存放代码和生成文件的目录。恢复会从保存的快照还原文件，并在 IDE 中打开。','The workspace contains the code and files generated during this run. Restoring brings back the files from the saved snapshot and opens them in the IDE.');
  return `<button type="button" class="button ghost small" data-workspace-restore title="${escapeHTML(hint)}" hidden>${lfT('恢复工作区','Restore workspace')}</button>`;
}
function syncRunWorkspaceRestoreButton(run,host){
  const button=host.querySelector('[data-workspace-restore]');
  if(!button)return;
  const ws=state.runWorkspace;
  button.hidden=!workspaceCanRestore(run,ws);
  button.disabled=ws?.runId===run.id&&!!ws.restoring;
}
function workspacePaneHTML(run){
  const ws=state.runWorkspace?.runId===run.id?state.runWorkspace:null;
  if(ws?.restoring)return `<div class="workspace-loading" role="status"><span class="workspace-spinner" aria-hidden="true"></span><b>${lfT('正在恢复工作区…','Restoring workspace…')}</b></div>`;
  if(!ws||(ws.loading&&!ws.info)||ws.cleaned!==runWorkspaceWasCleaned(run))return `<div class="workspace-loading"><span class="workspace-spinner"></span><b>${lfT('正在读取工作区','Loading the workspace')}</b><p>${lfT('确认工作区是否仍可浏览…','Checking whether the workspace can still be browsed…')}</p></div>`;
  if(ws.error)return `<div class="workspace-unavailable"><span>!</span><b>${lfT('工作区加载失败','Failed to load the workspace')}</b><p>${escapeHTML(ws.error)}</p><button class="button ghost small" data-workspace-refresh>${lfT('重试','Retry')}</button></div>`;
  if(!ws.info?.available||ws.restoreError)return workspaceUnavailableHTML(ws.info?.reason,ws.restoreError||ws.info?.restore?.error,workspaceCanRestore(run,ws));
  const maximized=!!ws.maximized;
  return `<section class="run-workspace vscode-embed${maximized?' maximized':''}"><iframe data-vscode-frame data-run-id="${escapeHTML(run.id)}" aria-label="VS Code" src="${escapeHTML(vscodeWorkbenchURL(run.id,{embed:true}))}" allow="clipboard-read; clipboard-write"></iframe></section>`;
}
function runPreviewDeclared(run){
  return !!(run?.workflowSnapshot?.preview&&run.workflowSnapshot.preview.enabled);
}
function shouldPatchRunLive(run){
  const host=$('#runDetail');
  if(!host||host.dataset.runId!==run?.id)return false;
  if(host.dataset.controlSignature!==runControlSignature(run))return false;
  // The list summary has no steps. After an empty topology is drawn, the full run must trigger a complete redraw when it arrives, not just a status patch.
  const want=(run?.workflowSnapshot?.nodes||[]).length;
  if(want>0&&host.querySelectorAll('[data-run-node]').length!==want)return false;
  if(runPreviewDeclared(run)&&!host.querySelector('[data-run-tab="preview"]'))return false;
  return true;
}
function previewCandidateHttpsURL(rawUrl){
  if(!rawUrl)return '';
  try{
    const u=new URL(rawUrl,window.location.href);
    if(u.protocol==='http:'){
      u.protocol='https:';
      if(u.port==='80')u.port='';
    }
    return u.href;
  }catch(e){
    return rawUrl;
  }
}
async function resolvePreviewSessionURL(rawUrl){
  if(!rawUrl)return '';
  try{
    const parsed=new URL(rawUrl,window.location.href);
    if(parsed.protocol==='https:')return parsed.href;
    const httpsCandidate=previewCandidateHttpsURL(rawUrl);
    if(httpsCandidate===rawUrl)return rawUrl;

    const controller=typeof AbortController!=='undefined'?new AbortController():null;
    const timer=controller?setTimeout(()=>controller.abort(),2500):null;
    try{
      const resp=await fetch(httpsCandidate,{
        method:'HEAD',
        signal:controller?.signal,
        credentials:'omit'
      });
      if(timer)clearTimeout(timer);
      if(resp.ok||resp.status<500){
        return httpsCandidate;
      }
    }catch(err){
      if(timer)clearTimeout(timer);
      if(window.location.protocol!=='https:'){
        return rawUrl;
      }
    }
    return httpsCandidate;
  }catch(e){
    return rawUrl;
  }
}
function previewPaneHTML(run){
  const pv=state.runPreview;
  if(!runPreviewDeclared(run)&&!(pv&&pv.runId===run.id&&pv.info)){
    return `<div class="workspace-unavailable"><span>◇</span><b>${lfT('该 LOOP 未开启前端预览','Frontend preview is not enabled for this LOOP')}</b><p>${lfT('在流程编辑页左侧「流程步骤」面板添加「预览」节点并连线到需要构建的位置，运行时自动构建静态站点并归档。','In the LOOP editor, add a Preview step from the left-hand step panel and connect it where the build should happen. The run then builds the static site and archives it automatically.')}</p></div>`;
  }
  if(!pv||pv.runId!==run.id||pv.loading)return `<div class="workspace-loading"><span class="workspace-spinner"></span><b>${lfT('正在读取前端预览','Loading the frontend preview')}</b><p>${lfT('确认交付物是否已经归档…','Checking whether the deliverable has been archived…')}</p></div>`;
  if(pv.error)return `<div class="workspace-unavailable"><span>!</span><b>${lfT('预览加载失败','Failed to load the preview')}</b><p>${escapeHTML(pv.error)}</p><button class="button ghost small" data-preview-refresh>${lfT('重试','Retry')}</button></div>`;
  const info=pv.info||{};
  if(info.status==='pending'||info.status==='archiving'){
    return `<div class="workspace-loading"><span class="workspace-spinner"></span><b>${lfT('正在生成前端预览','Building the frontend preview')}</b><p>${lfT(`来源 ${escapeHTML(info.sourcePath||run.workflowSnapshot?.preview?.sourcePath||'')}，打包完成后即可打开。`,`Source ${escapeHTML(info.sourcePath||run.workflowSnapshot?.preview?.sourcePath||'')}. You can open it once packaging finishes.`)}</p><button class="button ghost small" data-preview-refresh>${lfT('刷新','Refresh')}</button></div>`;
  }
  if(info.status==='failed'){
    return `<div class="workspace-unavailable"><span>!</span><b>${lfT('预览生成失败','Preview build failed')}</b><p>${escapeHTML(info.error||lfT('归档未能完成','Archiving did not complete'))}</p><small>${lfT('业务交付结果不受影响，工作区仍会按成功 Run 策略清理。','The delivery result is not affected; the workspace is still cleaned up under the successful-run policy.')}</small></div>`;
  }
  if(info.status==='skipped'){
    return `<div class="workspace-unavailable"><span>◇</span><b>${lfT('已跳过前端预览','Frontend preview skipped')}</b><p>${escapeHTML(info.error||lfT('该仓库没有可构建的前端工程。','This repository has no frontend project to build.'))}</p><small>${lfT('业务交付结果不受影响，主流程已成功结束。','The delivery result is not affected; the main flow finished successfully.')}</small></div>`;
  }
  if(info.status==='expired'||info.status==='deleted'){
    return `<div class="workspace-unavailable"><span>◇</span><b>${lfT('预览已过期','Preview expired')}</b><p>${lfT('该交付物已超过 TTL，静态包已被回收。','This deliverable is past its TTL and the static bundle has been reclaimed.')}</p></div>`;
  }
  if(info.status!=='ready'){
    return `<div class="workspace-unavailable"><span>◇</span><b>${lfT('预览尚未就绪','Preview not ready yet')}</b><p>${lfT(`当前状态：${escapeHTML(info.status||'未知')}`,`Current status: ${escapeHTML(info.status||'unknown')}`)}</p></div>`;
  }
  const session=pv.session;
  if(!session?.url)return `<div class="workspace-loading"><span class="workspace-spinner"></span><b>${lfT('正在签发预览会话','Issuing the preview session')}</b></div>`;
  const backend=String(session.backendUrl||pv.backendUrl||pv.info?.backendUrl||'').trim();
  const backendLabel=backend?`<code title="${escapeHTML(backend)}">${escapeHTML(backend)}</code>`:`<em>${lfT('未设置','Not set')}</em>`;
  const backendAction=backend?lfT('更改','Change'):lfT('设置','Set');
  const frameUrl=window.location.protocol==='https:'?previewCandidateHttpsURL(session.url):session.url;
  return `<section class="run-preview-pane"><div class="run-preview-toolbar"><span>${lfT('预览','Preview')} · ${escapeHTML(info.entryFile||'index.html')} · ${lfT(`${info.fileCount||0} 个文件`,`${info.fileCount||0} file${(info.fileCount||0)===1?'':'s'}`)}</span><div class="run-preview-backend"><small>${lfT('当前后端','Current backend')}</small>${backendLabel}<button type="button" class="button ghost small" data-preview-backend-edit>${backendAction}</button></div><div><button type="button" class="button ghost small" data-preview-download title="${lfT('下载完整静态站点 ZIP 包','Download the complete static site as a ZIP')}">${lfT('下载静态文件','Download static files')}</button><button class="button ghost small" data-preview-refresh>${lfT('刷新','Refresh')}</button><button class="button ghost small" data-preview-copy>${lfT('复制地址','Copy URL')}</button><button class="button ghost small" data-preview-open>${lfT('独立窗口','Open in new window')}</button></div></div><iframe data-preview-frame data-run-id="${escapeHTML(run.id)}" title="${lfT('前端预览','Frontend preview')}" src="${escapeHTML(frameUrl)}" sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-same-origin" referrerpolicy="no-referrer"></iframe></section>`;
}
function stopPreviewPoll(){
  if(state.previewPoll){clearTimeout(state.previewPoll);state.previewPoll=null}
  state.previewPollRunId=null;
  state.previewPollAttempt=0;
}
function schedulePreviewPoll(runId,status){
  if(status!=='pending'&&status!=='archiving'){stopPreviewPoll();return}
  if(state.selectedRun!==runId||(state.runDetailTab||'overview')!=='preview'){stopPreviewPoll();return}
  if(state.previewPollRunId!==runId){state.previewPollAttempt=0;state.previewPollRunId=runId}
  if(state.previewPoll){clearTimeout(state.previewPoll);state.previewPoll=null}
  const attempt=state.previewPollAttempt||0;
  if(attempt>=40){stopPreviewPoll();return}
  const delay=Math.min(8000,Math.round(1500*Math.pow(1.5,attempt)));
  state.previewPollAttempt=attempt+1;
  state.previewPoll=setTimeout(()=>{state.previewPoll=null;loadRunPreview(runId,{silent:true})},delay);
}
function previewBackendStorageKey(runId){return 'agentflow.preview.backend.'+runId}
function readPreviewBackend(runId){
  try{return (localStorage.getItem(previewBackendStorageKey(runId))||'').trim()}catch(e){return ''}
}
function persistPreviewBackend(runId, value){
  try{
    const key=previewBackendStorageKey(runId);
    value=String(value||'').trim();
    if(value)localStorage.setItem(key,value);else localStorage.removeItem(key);
  }catch(e){}
}
async function loadRunPreview(runId,opts){
  const run=state.activeRun;if(!run||run.id!==runId)return;
  const silent=!!opts?.silent;
  if(state.runPreview?.runId===runId&&state.runPreview.loading)return;
  const prior=state.runPreview?.runId===runId?state.runPreview:null;
  let backend=opts?.backend!=null?String(opts.backend).trim():(prior?.backendUrl||readPreviewBackend(runId));
  if(!silent){
    state.runPreview={runId,loading:true,error:'',info:prior?.info||null,session:prior?.session||null,backendUrl:backend};
    renderPreviewPane(run);
  }
  try{
    const info=await api(`/api/runs/${encodeURIComponent(runId)}/preview`,silent?{silent:true}:undefined);
    if(opts?.backend==null && info?.backendUrl!=null){
      backend=String(info.backendUrl).trim();
    }
    let session=prior?.session||null;
    const needRenew=!!(opts?.renewSession||!session||session.previewId!==info.id||String(session.backendUrl||'').trim()!==backend);
    if(info.status==='ready'&&needRenew){
      session=await api(`/api/runs/${encodeURIComponent(runId)}/preview/session`,{method:'POST',body:JSON.stringify({backendUrl:backend}),silent:!!silent});
    }
    if(session?.url){
      session.url=await resolvePreviewSessionURL(session.url);
    }
    if(state.activeRun?.id!==runId)return;
    persistPreviewBackend(runId, session?.backendUrl||backend);
    state.runPreview={runId,loading:false,error:'',info,session,backendUrl:session?.backendUrl||backend};
    schedulePreviewPoll(runId,info.status);
    renderPreviewPane(run);
  }catch(err){
    if(state.activeRun?.id!==runId)return;
    const msg=String(err?.message||err||'');
    const missing=msg.includes('preview not found')||msg.includes('HTTP 404')||msg.includes('not enabled');
    if(missing&&runPreviewDeclared(run)){
      state.runPreview={runId,loading:false,error:'',info:{status:'pending',sourcePath:run.workflowSnapshot?.preview?.sourcePath||''},session:null,backendUrl:backend};
      schedulePreviewPoll(runId,'pending');
    }else if(missing){
      stopPreviewPoll();
      state.runPreview={runId,loading:false,error:'',info:null,session:null,backendUrl:backend};
    }else{
      stopPreviewPoll();
      state.runPreview={runId,loading:false,error:msg,info:null,session:null,backendUrl:backend};
    }
  }
  renderPreviewPane(state.activeRun||run);
}
function renderPreviewPane(run){
  const pane=$('#runDetail')?.querySelector('[data-run-pane="preview"]');
  if(!pane||!run||pane.closest('#runDetail')?.dataset.runId!==run.id)return;
  const existing=pane.querySelector('iframe[data-preview-frame]');
  const keep=!!(existing&&existing.getAttribute('data-run-id')===run.id&&state.runPreview?.session?.url&&existing.getAttribute('src')===state.runPreview.session.url);
  pane.innerHTML=previewPaneHTML(run);
  if(keep){const fresh=pane.querySelector('iframe[data-preview-frame]');if(fresh)fresh.replaceWith(existing)}
  bindPreviewPane(run,pane);
}
function bindPreviewPane(run,pane){
  if(!pane)return;
  bindDesignReference(pane.querySelector('iframe[data-preview-frame]'),pane.querySelector('.run-preview-toolbar > div:last-child'));
  pane.querySelector('[data-preview-download]')?.addEventListener('click',event=>downloadRunPreview(run.id,event.currentTarget));
  pane.querySelector('[data-preview-refresh]')?.addEventListener('click',()=>{stopPreviewPoll();state.runPreview=null;loadRunPreview(run.id)});
  pane.querySelector('[data-preview-copy]')?.addEventListener('click',()=>{const url=state.runPreview?.session?.url;if(url)copyText(url,lfT('预览地址已复制','Preview URL copied'))});
  pane.querySelector('[data-preview-open]')?.addEventListener('click',()=>{const url=state.runPreview?.session?.url;if(url)window.open(url,'_blank','noopener')});
  pane.querySelector('[data-preview-backend-edit]')?.addEventListener('click',()=>editPreviewBackend(run));
}
const designReferences=new WeakMap();
function bindDesignReference(frame,toolbar){
  if(!frame||!toolbar||toolbar.querySelector('[data-design-reference]'))return;
  const input=document.createElement('input');
  input.type='file';
  input.accept='image/png,image/jpeg,image/webp';
  input.hidden=true;
  const choose=document.createElement('button');
  choose.type='button';
  choose.className='button ghost small';
  choose.dataset.designReference='';
  const remove=document.createElement('button');
  remove.type='button';
  remove.className=choose.className;
  remove.textContent=lfT('移除设计稿','Remove reference');
  const compare=document.createElement('div');
  compare.className='design-comparison';
  const design=document.createElement('figure');
  const label=document.createElement('figcaption');
  const image=document.createElement('img');
  image.alt=lfT('用于页面验收的设计稿','Design reference for reviewing this page');
  design.append(label,image);
  frame.before(compare);
  compare.append(frame,design);
  toolbar.append(input,choose,remove);
  function render(){
    const reference=designReferences.get(frame);
    remove.hidden=design.hidden=!reference;
    choose.textContent=reference?lfT('替换设计稿','Replace reference'):lfT('对照设计稿','Compare with design');
    if(reference){
      label.textContent=reference.name;
      image.src=reference.url;
    }else image.removeAttribute('src');
  }
  choose.onclick=()=>input.click();
  let sequence=0;
  remove.onclick=()=>{sequence++;designReferences.delete(frame);render();choose.focus()};
  input.onchange=()=>{
    const file=input.files?.[0];
    input.value='';
    if(!file)return;
    if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>8*1024*1024){
      toast(lfT('请选择一张 8 MiB 以内的 PNG、JPEG 或 WebP 设计稿','Choose a PNG, JPEG or WebP design image up to 8 MiB'),'err');
      return;
    }
    const request=++sequence;
    const reader=new FileReader();
    reader.onload=()=>{
      if(!compare.isConnected||request!==sequence)return;
      designReferences.set(frame,{name:file.name,url:reader.result});
      render();
    };
    reader.onerror=()=>toast(lfT('读取设计稿失败','Could not read the design image'),'err');
    reader.readAsDataURL(file);
  };
  render();
}
async function downloadRunPreview(runId,button){
  if(button?.disabled)return;
  const label=button?.textContent;
  if(button){button.disabled=true;button.textContent=lfT('正在打包…','Packaging…')}
  try{
    const res=await fetch(`/api/runs/${encodeURIComponent(runId)}/preview/download`);
    if(!res.ok){
      const body=await res.json().catch(()=>({}));
      throw new Error(body.error||`HTTP ${res.status}`);
    }
    if(!res.headers.get('Content-Type')?.startsWith('application/zip'))throw new Error(lfT('下载失败，请刷新页面后重试','Download failed. Refresh the page and try again.'));
    const blob=await res.blob();
    const url=URL.createObjectURL(blob);
    try{
      const a=document.createElement('a');
      a.href=url;
      a.download=`preview-${runId}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast(lfT('已开始下载静态文件','Static files download started'),'ok');
    }finally{setTimeout(()=>URL.revokeObjectURL(url),60000)}
  }catch(err){toast(err.message,'err')}
  finally{if(button){button.disabled=false;button.textContent=label}}
}
async function editPreviewBackend(run){
  const current=String(state.runPreview?.session?.backendUrl||state.runPreview?.backendUrl||state.runPreview?.info?.backendUrl||readPreviewBackend(run.id)||'').trim();
  const value=await afPrompt({
    title:lfT('自定义预览后端','Custom preview backend'),
    message:lfT('预览页会拦截接口请求（fetch / XHR / axios / sendBeacon / WebSocket）：其它站点或站点根路径如 /api 会原样转到这个地址，静态资源仍走预览。留空则不允许访问任何后端。','The preview page intercepts API requests (fetch / XHR / axios / sendBeacon / WebSocket). Requests to other origins, or to site-root paths such as /api, are forwarded unchanged to this address, while static assets still load from the preview. Leave it empty to block access to any backend.'),
    label:lfT('后端地址','Backend URL'),
    placeholder:'https://api.example.com',
    defaultValue:current,
    confirmText:lfT('应用','Apply')
  });
  if(value===null||value===undefined)return;
  const next=String(value).trim();
  if(state.runPreview?.session?.url && current===next){
    toast(next?lfT('已是当前后端','Already the current backend'):lfT('当前未设置后端','No backend is set'),'ok');
    return;
  }
  try{
    const res=await api(`/api/runs/${encodeURIComponent(run.id)}/preview/backend`,{
      method:'PUT',
      body:JSON.stringify({backendUrl:next})
    });
    persistPreviewBackend(run.id, next);
    let session=res?.session||null;
    if(session?.url){
      session.url=await resolvePreviewSessionURL(session.url);
    }
    const info=res?.preview||state.runPreview?.info||null;
    state.runPreview={
      runId:run.id,
      loading:false,
      error:'',
      info,
      session,
      backendUrl:session?.backendUrl||next
    };
    renderPreviewPane(state.activeRun||run);
    toast(next?lfT('已应用到预览页','Applied to the preview page'):lfT('已清除预览后端','Preview backend cleared'),'ok');
  }catch(err){
    toast(err?.message||lfT('设置后端地址失败','Failed to set the backend URL'),'err');
  }
}
function renderWorkspacePane(run){
  const host=$('#runDetail');
  if(!run||host?.dataset.runId!==run.id)return;
  syncRunWorkspaceRestoreButton(run,host);
  paintRunActivationProgress(run.id);
  const pane=host.querySelector('[data-run-pane="workspace"]');
  if(!pane)return;
  const frame=pane.querySelector('iframe[data-vscode-frame]');
  const keepFrame=frame?.dataset.runId===run.id&&workspaceIsAvailable(run,state.runWorkspace);
  if(!keepFrame)pane.innerHTML=workspacePaneHTML(run);
  bindWorkspacePane(run,pane);
}
function bindWorkspacePane(run,pane){
  if(!pane)return;
  if(!window.__agentflowVscodeBound){
    window.addEventListener('message',onWorkspaceVscodeMessage);
    window.__agentflowVscodeBound=true;
  }
  pane.querySelectorAll('[data-workspace-refresh]').forEach(button=>button.onclick=()=>loadRunWorkspace(run.id,{refresh:true,restore:true}));
  applyWorkspaceEmbedState(run,pane);
}
async function loadRunWorkspace(runId,{refresh=false,restore=false}={}){
  const run=state.activeRun;
  if(run?.id!==runId||state.selectedRun!==runId)return;
  const cleaned=runWorkspaceWasCleaned(run);
  const cached=state.runWorkspace?.runId===runId?state.runWorkspace:null;
  if(cached?.restoring)return;
  if(cached?.loading){
    cached.restoreRequested ||= restore;
    return;
  }
  if(!refresh&&cached?.cleaned===cleaned)return;
  // Keep the IDE connected while rechecking a previously available checkout.
  const info=workspaceIsAvailable(run,cached)?cached.info:null;
  const ws={runId,cleaned,restoreRequested:restore,loading:true,error:'',info,maximized:!!cached?.maximized};
  state.runWorkspace=ws;
  renderWorkspacePane(run);
  try{
    ws.info=await api(`/api/runs/${encodeURIComponent(runId)}/workspace`);
  }catch(e){
    ws.error=e.message;
  }
  ws.loading=false;
  if(state.selectedRun!==runId||state.runWorkspace!==ws)return;
  if(ws.cleaned!==runWorkspaceWasCleaned(state.activeRun))return loadRunWorkspace(runId,{restore:ws.restoreRequested});
  if(ws.info?.restore?.status==='restoring')return restoreRunWorkspace(runId,true);
  if(ws.restoreRequested&&workspaceCanRestore(state.activeRun,ws))return restoreRunWorkspace(runId);
  renderWorkspacePane(state.activeRun);
}
async function restoreRunWorkspace(runId,inProgress=false){
  const ws=state.runWorkspace;
  if(ws?.runId!==runId||ws.restoring||state.selectedRun!==runId)return;
  const isCurrent=()=>state.selectedRun===runId&&state.runWorkspace===ws;
  ws.restoring=true;
  ws.restoreError='';
  renderWorkspacePane(state.activeRun);
  try{
    if(!inProgress){
      const path='/api/runs/'+encodeURIComponent(runId)+'/workspace/restore';
      for(let retries=0;isCurrent();retries++){
        try{
          const result=await api(path,{method:'POST',headers:{'Prefer':'respond-async'}});
          inProgress=result.workspaceRestore?.status==='restoring';
          break;
        }catch(err){
          if(err.code!=='workspace_busy'||retries>=4)throw err;
          await new Promise(resolve=>setTimeout(resolve,1000));
        }
      }
    }
    if(inProgress)await waitForRunWorkspaceRestore(runId,isCurrent);
    if(isCurrent())await syncRunControlState(runId);
  }catch(e){
    ws.restoreError=e.message;
  }finally{
    ws.restoring=false;
  }
  if(!isCurrent())return;
  if(!ws.restoreError)return loadRunWorkspace(runId,{refresh:true});
  renderWorkspacePane(state.activeRun);
}
function applyWorkspaceEmbedState(run,pane){
  const section=pane?.querySelector('.run-workspace')||pane;
  section?.classList.toggle('maximized',!!state.runWorkspace?.maximized&&state.runWorkspace?.runId===run.id);
}
function onWorkspaceVscodeMessage(ev){
  if(ev.origin!==location.origin||ev.data?.type!=='agentflow-vscode')return;
  const run=state.activeRun;
  if(!run||ev.data.runId!==run.id)return;
  if(ev.data.action==='maximize'){
    const maximized=ev.data.maximized!=null?!!ev.data.maximized:!(state.runWorkspace?.maximized);
    state.runWorkspace={...(state.runWorkspace||{}),runId:run.id,maximized};
    applyWorkspaceEmbedState(run,$('#runDetail')?.querySelector('[data-run-pane="workspace"]'));
    const frame=$('#runDetail')?.querySelector('iframe[data-vscode-frame]');
    try{frame?.contentWindow?.postMessage({type:'agentflow-vscode',action:'maximized',maximized,runId:run.id},location.origin)}catch(e){}
  }
  if(ev.data.action==='popout')openVSCodeWindow(run.id);
}
function runPageTarget(r,nodeId){
  const child=r?.nodes?.[nodeId]?.childRunId||'';
  return child?{runId:child,nodeId:'',child:true}:{runId:r?.id||'',nodeId:nodeId||'',child:false};
}
function childRunState(id){return state.childRuns?.[id]?.run||null}
/** A control-flag change in a child flow must also refresh the parent step so its motion effect stops or resumes promptly. */
function childRunSignature(run){return `${run?.status}:${Boolean(run?.pauseRequested)}:${Boolean(run?.cancelRequested)}|${Object.entries(run?.nodes||{}).map(([k,v])=>`${k}:${v?.status}`).sort().join(',')}`}
// Where the child LOOP needs attention: a pending human decision first, then a failure, then the running node.
function childRunFocus(child){
  if(!child)return null;
  const nodes=child.workflowSnapshot?.nodes||[];
  const pick=status=>nodes.find(n=>child.nodes?.[n.id]?.status===status);
  for(const status of ['waiting_approval','failed','running']){const node=pick(status);if(node)return{status,node}}
  return{status:child.status,node:null};
}
function runStepStatusText(result){
  if(result?.status==='succeeded')return /^(?:人工(?:通过|跳过)|Script skipped manually|Approved manually)/.test(result.activity||'')?lfT('人工跳过','Skipped by operator'):lfT('执行完成','Execution finished'); // i18n:zh-compat
  if(result?.status==='waiting_approval'&&(String(result.activity||'').includes('用户暂停')||String(result.activity||'').includes('paused by user')))return lfT('已暂停','Paused'); // i18n:zh-compat
  return statusText(result?.status)||'待执行';
}
function graphNodeView(r,nodeId){
  const x=r.nodes?.[nodeId]||{};
  const view={cls:x.status||'pending',text:`${runStepStatusText(x)} · attempt ${x.attempt||0}`};
  const focus=x.childRunId&&x.status==='running'?childRunFocus(childRunState(x.childRunId)):null;
  if(focus?.node){
    if(focus.status!=='running')view.cls=focus.status;
    view.text=lfT(`子 LOOP ${statusText(focus.status)} · ${focus.node.name||focus.node.id}`,`Child LOOP ${statusText(focus.status)} · ${focus.node.name||focus.node.id}`);
  }
  return view;
}
// Stage window: when this stage's nodes started and finished, shown next to the stage label.
// Go zero time (0001-01-01T00:00:00Z) means "not set"; older payloads still carry it.
function runTimeMs(value){
  if(!value)return null;
  const ms=new Date(value).getTime();
  return Number.isFinite(ms)&&new Date(ms).getUTCFullYear()>1?ms:null;
}
function stageTimeRange(r,stage){
  const entries=(stage||[]).map(node=>r?.nodes?.[node.id]).filter(item=>item&&runTimeMs(item.startedAt)!==null);
  const starts=entries.map(item=>runTimeMs(item.startedAt));
  if(!starts.length)return null;
  const running=entries.some(item=>runTimeMs(item.finishedAt)===null);
  const ends=running?[]:entries.map(item=>runTimeMs(item.finishedAt));
  return {start:Math.min(...starts),end:ends.length?Math.max(...ends):null,running:running||!ends.length};
}
function stageTimeLabel(r,stage){
  const range=stageTimeRange(r,stage);
  if(!range)return '';
  const start=new Date(range.start).toLocaleTimeString();
  const end=range.running||range.end===null?lfT('现在','now'):new Date(range.end).toLocaleTimeString();
  return `${start} → ${end}`;
}
function runNodeIcon(kind){
  const types=typeof FLOW_NODE_TYPES==='object'&&FLOW_NODE_TYPES?FLOW_NODE_TYPES:{};
  const name=types[kind]?.icon||'bot';
  return typeof flowPalette!=='undefined'?flowPalette.icon(name,16):'';
}
function refreshChildRuns(r){
  state.childRuns=state.childRuns||{};
  const ids=[...new Set(Object.values(r?.nodes||{}).map(n=>n?.childRunId).filter(Boolean))];
  for(const id of ids){
    const cached=state.childRuns[id];
    const live=!cached?.run||['running','waiting','queued'].includes(cached.run.status);
    if(cached?.loading||(cached&&(!live||Date.now()-cached.at<4000)))continue;
    const before=cached?.run?childRunSignature(cached.run):'';
    state.childRuns[id]={...(cached||{}),loading:true,at:Date.now()};
    api(`/api/runs/${encodeURIComponent(id)}`,{silent:true}).then(run=>{
      state.childRuns[id]={run,at:Date.now(),loading:false};
      if(childRunSignature(run)!==before&&state.activeRun?.id===r.id&&state.selectedRun===r.id)renderRunDetail(state.activeRun);
    }).catch(()=>{state.childRuns[id]={...(cached||{}),loading:false,at:Date.now()}});
  }
  return ids;
}
// A parent run's own stream stays quiet while its child waits or runs, so poll the child here.
function watchChildRuns(r){
  const ids=refreshChildRuns(r);
  if(state.childRunTimer&&state.childRunWatch===r.id)return;
  clearInterval(state.childRunTimer);state.childRunTimer=null;
  if(!ids.length||!['queued','running','waiting'].includes(r.status))return;
  state.childRunWatch=r.id;
  state.childRunTimer=setInterval(()=>{
    const run=state.activeRun;
    if(activeViewName()!=='runs'||$('#runsDetailSection')?.hidden)return;
    if(!run||run.id!==r.id||state.selectedRun!==r.id||!['running','waiting'].includes(run.status)){clearInterval(state.childRunTimer);state.childRunTimer=null;return}
    refreshChildRuns(run);
    if(runPageTarget(run,state.selectedRunNode).child)refreshRunPagesDelta(run.id);
  },4000);
}
function childSOPPanelHTML(r,nodeId){
  const x=r?.nodes?.[nodeId];
  if(!x?.childRunId)return '';
  const child=childRunState(x.childRunId);
  const open=`<button type="button" class="button ghost small" data-open-child-run="${escapeHTML(x.childRunId)}">${lfT('打开子 LOOP 运行','Open child LOOP run')}</button>`;
  if(!child)return `<div class="child-sop-panel"><div class="child-sop-head"><b>${lfT('子 LOOP 运行','Child LOOP run')}</b>${open}</div><p class="muted">${lfT('正在加载子 LOOP 状态…','Loading child LOOP status…')}</p></div>`;
  const rows=(child.workflowSnapshot?.nodes||[]).map(n=>{
    const result=child.nodes?.[n.id]||{};
    const reason=runRecoveryGuidance(result)?.reason||(result.status==='failed'?String(result.error||'').slice(0,200):'');
    return `<div class="child-sop-row"><span>${escapeHTML(n.name||n.id)}</span><span class="status ${escapeHTML(result.status||'pending')}">${runStepStatusText(result)}</span>${reason?`<small data-i18n-data>${escapeHTML(reason)}</small>`:''}</div>`;
  }).join('');
  return `<div class="child-sop-panel"><div class="child-sop-head"><b>${lfT('子 LOOP：','Child LOOP: ')}${escapeHTML(child.workflowSnapshot?.name||child.workflowId||'')}</b><span class="status ${runDisplayStatusClass(child)}">${runDisplayStatus(child)}</span>${open}</div>${rows}</div>`;
}
function childSOPCalloutHTML(r){
  const out=[];
  for(const [nodeId,x] of Object.entries(r?.nodes||{})){
    if(!x?.childRunId)continue;
    if(x.status!=='running'&&!(x.status==='failed'&&r.status==='failed'))continue;
    const child=childRunState(x.childRunId);
    if(!child){
      if(x.status==='failed'){const parentName=(r.workflowSnapshot?.nodes||[]).find(n=>n.id===nodeId)?.name||nodeId;out.push(`<div class="child-sop-callout failed"><div><b>${lfT(`「${escapeHTML(parentName)}」里的子 LOOP 失败了`,`The child LOOP in “${escapeHTML(parentName)}” failed`)}</b><p>${lfT('请打开子 LOOP 查看失败原因和恢复入口。恢复成功后父流程会继续。','Open the child LOOP to see why it failed and how to recover. Once it recovers, the parent flow continues.')}</p></div><button type="button" class="button primary small" data-open-child-run="${escapeHTML(x.childRunId)}">${lfT('查看子 LOOP 运行','View child LOOP run')}</button></div>`);}
      continue;
    }
    const focus=childRunFocus(child);
    if(!focus?.node||!['waiting_approval','failed'].includes(focus.status))continue;
    const parentName=(r.workflowSnapshot?.nodes||[]).find(n=>n.id===nodeId)?.name||nodeId,childName=child.workflowSnapshot?.name||child.workflowId||'';
    const nodeName=focus.node.name||focus.node.id,result=child.nodes?.[focus.node.id];
    const recovery=runRecoveryGuidance(result),review=focus.status==='waiting_approval'&&!recovery;
    const title=review?lfT(`「${parentName}」里的子 LOOP 待人工确认`,`The child LOOP in “${parentName}” needs human confirmation`):lfT(`「${parentName}」里的子 LOOP 需要恢复执行`,`The child LOOP in “${parentName}” needs to be resumed`);
    const reason=recovery?.reason||(result?.error?lfT(`失败原因 ${String(result.error).slice(0,200)}`,`Failure reason: ${String(result.error).slice(0,200)}`):'');
    const detail=review?lfT(`子 LOOP「${childName}」的节点「${nodeName}」需要人工判断，请在子 LOOP 运行里处理，处理完父流程会自动继续。`,`Step “${nodeName}” in child LOOP “${childName}” needs a human decision. Handle it in the child LOOP run, and the parent flow continues automatically afterwards.`):
      lfT(`子 LOOP「${childName}」的节点「${nodeName}」停止执行。${reason} 请打开子 LOOP 查看恢复入口。`,`Step “${nodeName}” in child LOOP “${childName}” stopped. ${reason} Open the child LOOP to find the recovery options.`);
    out.push(`<div class="child-sop-callout ${focus.status}"><div><b>${escapeHTML(title)}</b><p>${escapeHTML(detail)}</p></div><button type="button" class="button primary small" data-open-child-run="${escapeHTML(x.childRunId)}">${review?lfT('去确认','Review'):lfT('查看子 LOOP 运行','View child LOOP run')}</button></div>`);
  }
  return out.join('');
}
function openRunDetailFresh(id){
  if(!id)return;
  state.selectedRunNode=null;state.runLogs=null;state.runTelemetry=null;
  showRunDetail(id);
}
function bindChildSOPActions(host,r,pg){
  host.querySelectorAll('[data-open-child-run]').forEach(b=>b.onclick=e=>{e.stopPropagation();openRunDetailFresh(b.dataset.openChildRun)});
  host.querySelector('[data-open-parent-run]')?.addEventListener('click',e=>{e.stopPropagation();openRunDetailFresh(e.currentTarget.dataset.openParentRun)});
  watchChildRuns(r);
}

function runIsGroupMode(r){return r?.kind!=='workspace'&&r?.workflowSnapshot?.collaborationMode==='group'}
function runFrozenSopNodes(r,wf){
  const frozen=wf?.sopCheckpoint?.workflow||wf;
  return (frozen.nodes||[]).filter(n=>!n.requestId);
}
function runProgressCellHTML(r,wf,progress,graphNodes){
  if(wf.groupCompletion){
    return `<div class="run-progress-cell"><span>${lfT('交付状态','Delivery status')}</span><b>${lfT('用户已验收 · 交付闭环','Accepted by the user · delivery closed')}</b><small class="run-progress-pct">${lfT(`${progress.done} / ${progress.total} 节点已结束 · 执行进度不代表测试通过`,`${progress.done} / ${progress.total} steps finished · execution progress does not mean tests passed`)}</small></div>`;
  }
  if(!runIsGroupMode(r)){
    return `<div class="run-progress-cell"><span>${lfT('执行进度','Execution progress')}</span><b>${lfT(`${progress.done} / ${progress.total} 节点已结束`,`${progress.done} / ${progress.total} steps finished`)}</b><div class="run-progress large"><i style="width:${progress.pct}%"></i></div><small class="run-progress-pct">${lfT(`${progress.pct}% 已完成`,`${progress.pct}% complete`)}</small></div>`;
  }
  const live=(wf.nodes||[]).filter(n=>n.requestId).length;
  return `<div class="run-progress-cell"><span>${lfT('协作模式','Collaboration mode')}</span><b>${lfT('历史协作记录','Collaboration history')}</b><small class="run-progress-pct">${lfT(`LOOP 主干已冷冻 · ${graphNodes.length} 步可展开 · 群内任务 ${live} 个`,`LOOP backbone frozen · ${graphNodes.length} step${graphNodes.length===1?'':'s'} expandable · ${live} group task${live===1?'':'s'}`)}</small></div>`;
}
function runModeChipHTML(r,wf){if(r?.kind==='workspace')return `<span class="run-meta-chip">${lfT('对话工作区','Conversation workspace')}</span>`;
  if(runIsGroupMode(r))return `<span class="run-meta-chip">${lfT('历史协作记录','Collaboration history')}</span><span class="run-meta-chip">${lfT('冷冻 LOOP','Frozen LOOP')} v${wf.sopCheckpoint?.workflow?.version||wf.version||1}</span>`;
  return `<span class="run-meta-chip">LOOP v${wf.version||1}</span>`;
}

function bindRunDetailTabs(run,host){
  function selectTab(tab){
    if(state.selectedRun!==run.id)return;
    if((state.runDetailTab||'overview')===tab&&tab!=='workspace')return;
    state.runDetailTab=tab;
    host.querySelectorAll('[data-run-tab]').forEach(button=>button.classList.toggle('active',button.dataset.runTab===tab));
    host.querySelectorAll('[data-run-pane]').forEach(pane=>pane.hidden=pane.dataset.runPane!==tab);
    paintRunActivationProgress(run.id);
    if(tab==='preview')return loadRunPreview(run.id);
    stopPreviewPoll();
    if(tab==='workspace')return loadRunWorkspace(run.id,{refresh:true,restore:true});
    if(tab==='eval')return loadRunEval(run.id);
  }
  host.querySelectorAll('[data-run-tab]').forEach(button=>button.onclick=()=>selectTab(button.dataset.runTab));
  const restoreButton=host.querySelector('[data-workspace-restore]');
  if(restoreButton)restoreButton.onclick=()=>selectTab('workspace');
  syncRunWorkspaceRestoreButton(run,host);
}
function runSandboxDetails(run){
  const id=run.workflowSnapshot?.sandboxProfileId||run.sandboxId||'—';
  const decision=run.events?.find(event=>event.type==='sandbox.selected');
  return {id,title:decision?.message||run.sandboxId||id};
}
function artifactDeliveryName(artifact){
  const name=String(artifact.name||'').trim(),path=String(artifact.path||'').trim();
  if(name&&!/[\\/]/.test(name)&&!/^[a-f0-9]{12,}(?:\.[a-z]+)?$/i.test(name))return name;
  return (path||name).split(/[\\/]/).filter(Boolean).at(-1)||lfT('交付文件','Deliverable');
}
function isRunRetrospectiveArtifact(artifact){
  return artifact.name==='loop-retro'||/^\.agentflow\/loop-retro-[^/]+\.md$/.test(String(artifact.path||'').replaceAll('\\','/'));
}
function nodeArtifactGroups(artifacts,node){
  const current=new Map();
  const history=[],retrospectives=[];
  for(const artifact of artifacts){
    if(isRunRetrospectiveArtifact(artifact)){
      retrospectives.push(artifact);
      continue;
    }
    if(artifact.stale||Number(artifact.attempt)!==Number(node.attempt)||!Number(node.attempt)){
      history.push(artifact);
      continue;
    }
    const key=JSON.stringify([artifact.repositoryDir||'',artifact.path||artifact.name]);
    const earlier=current.get(key);
    if(earlier&&Date.parse(earlier.createdAt)>Date.parse(artifact.createdAt)){
      history.push(artifact);
    }else{
      if(earlier)history.push(earlier);
      current.set(key,artifact);
    }
  }
  const newestFirst=(a,b)=>(Date.parse(b.createdAt)||0)-(Date.parse(a.createdAt)||0)||Number(b.attempt||0)-Number(a.attempt||0);
  return {current:[...current.values()],history:history.sort(newestFirst),retrospectives:retrospectives.sort(newestFirst)};
}
function nodeArtifactCardHTML(artifact,final=false){
  const name=artifactDeliveryName(artifact);
  const extension=(String(artifact.path||artifact.name||'').match(/\.([a-z0-9]{1,6})$/i)?.[1]||'').toUpperCase();
  return `<button type="button" class="node-artifact-card" data-artifact="${escapeHTML(artifact.id)}" title="${escapeHTML(artifact.path||name)}">
    <span class="artifact-file-icon" aria-hidden="true">${escapeHTML(extension||'FILE')}</span>
    <span class="node-artifact-info"><b data-i18n-data>${escapeHTML(name)}</b>
      <small data-i18n-data>${final?lfT('最终版','Final')+' · ':''}${artifact.attempt?lfT('第 '+artifact.attempt+' 次执行','Attempt '+artifact.attempt)+' · ':''}${Math.max(1,Math.ceil((artifact.size||0)/1024))} KB</small>
    </span>
    <span class="node-artifact-open" data-i18n-data>${lfT('预览','Preview')} ›</span>
  </button>`;
}
function nodeArtifactsHTML(artifacts,node){
  if(!artifacts.length)return `<div class="empty-inline"><p>${lfT('此节点还没有登记交付物','This step has no deliverables yet')}</p></div>`;
  const {current,history,retrospectives}=nodeArtifactGroups(artifacts,node);
  const disclosure=(group,label,items)=>items.length?`<details class="node-artifact-history" data-artifact-group="${group}"><summary data-i18n-data>${label} · ${items.length}</summary><div class="node-artifact-list">${items.map(artifact=>nodeArtifactCardHTML(artifact)).join('')}</div></details>`:'';
  const deliverables=current.length?`<div class="node-artifact-list" data-artifact-group="current">${current.map(artifact=>nodeArtifactCardHTML(artifact,node.status==='succeeded')).join('')}</div>`:'';
  return deliverables+disclosure('history',lfT('历史快照','Historical snapshots'),history)+disclosure('retrospectives',lfT('执行复盘','Execution retrospectives'),retrospectives);
}
function renderNodeArtifactList(list,run,nodeId){
  const node=run.nodes?.[nodeId]||{};
  const artifacts=(run.artifacts||[]).filter(artifact=>artifact.nodeId===nodeId);
  const signature=JSON.stringify([node.status,node.attempt,artifacts.map(artifact=>[artifact.id,artifact.stale])]);
  if(list.dataset.signature===signature)return;
  const openGroups=new Set([...list.querySelectorAll('details[data-artifact-group][open]')].map(group=>group.dataset.artifactGroup));
  list.innerHTML=nodeArtifactsHTML(artifacts,node);
  list.querySelectorAll('details[data-artifact-group]').forEach(group=>group.open=openGroups.has(group.dataset.artifactGroup));
  list.dataset.signature=signature;
  const count=list.parentElement.querySelector('[data-node-artifact-count]');
  if(count)count.textContent=lfT(`${artifacts.length} 个版本`,`${artifacts.length} versions`);
  list.querySelectorAll('[data-artifact]').forEach(button=>{
    button.onclick=()=>previewArtifact(state.activeRun||run,button.dataset.artifact,button);
  });
}
function runNodeFailureHTML(node){
  const recovery=runRecoveryGuidance(node);
  if(recovery)return `<div class="run-node-failure" role="alert"><b data-i18n-data>${lfT('节点失败原因','Step failure reason')}</b><p data-i18n-data>${recovery.reason}</p><p data-i18n-data>${recovery.next}</p>${failureDiagnosticsHTML(node.error)}</div>`;
  if(node.status!=='failed')return '';
  const reason=String(node.error||'').trim();
  return `<div class="run-node-failure" role="alert"><b data-i18n-data>${lfT('节点失败原因','Step failure reason')}</b><p data-i18n-data>${escapeHTML(reason||lfT('未记录失败原因，请查看实时轨迹和执行日志。','No failure reason was recorded. Check the execution trace and logs.'))}</p>${credentialActionHTML(reason)}</div>`;
}
function renderRunDetail(r){
  const host=$('#runDetail');if(!r){host.innerHTML=`<div class="empty-properties"><div>◷</div><b>${lfT('选择一次运行','Select a run')}</b><p>${lfT('节点状态、产物和执行轨迹会显示在这里','Step status, artifacts and the execution trace appear here')}</p></div>`;delete host.dataset.runId;delete host.dataset.nodeId;return}
  if(host.dataset.runId&&host.dataset.runId!==r.id){
    resetRunScroll(r.id);
    state.runPreview=null;
  }
  const existingPreviewFrame=host.querySelector('iframe[data-preview-frame]');
  const keepPreview=!!(existingPreviewFrame&&host.dataset.runId===r.id&&existingPreviewFrame.getAttribute('data-run-id')===r.id&&state.runPreview?.session?.url&&existingPreviewFrame.getAttribute('src')===state.runPreview.session.url);
  const wf=r.workflowSnapshot?.id?r.workflowSnapshot:((state.data.workflows||[]).find(w=>w.id===r.workflowId)||state.workflow||{id:r.workflowId||'',name:r.workflowId||lfT('流程','LOOP'),nodes:[],edges:[],version:1}),nodes=wf.nodes||[],graphNodes=runIsGroupMode(r)?runFrozenSopNodes(r,wf):nodes,progress=runProgress(r),ctx=runContext(r),usage=r.usage||{};
  const issueId=ctx.issue?.id||r.executionContext?.issueId||'';
  const pickNodes=runIsGroupMode(r)?(graphNodes.length?graphNodes:nodes):nodes;if(!state.selectedRunNode||!pickNodes.some(n=>n.id===state.selectedRunNode)){state.selectedRunNode=pickNodes.find(n=>['running','waiting_approval','failed','cancelled'].includes(r.nodes?.[n.id]?.status))?.id||pickNodes.find(n=>r.nodes?.[n.id]?.status==='succeeded')?.id||pickNodes[0]?.id}const pg=runPageTarget(r,state.selectedRunNode);const selected=pickNodes.find(n=>n.id===state.selectedRunNode)||nodes.find(n=>n.id===state.selectedRunNode),nr=r.nodes?.[selected?.id]||{},nodeArtifacts=(r.artifacts||[]).filter(a=>a.nodeId===selected?.id),logPage=state.runLogs?.runId===pg.runId&&state.runLogs.nodeId===pg.nodeId&&state.runLogs.loaded?state.runLogs:null,telAdapter=state.runTelemetryAdapter||'live',telPage=state.runTelemetry?.runId===pg.runId&&state.runTelemetry.nodeId===pg.nodeId&&state.runTelemetry.adapter===telAdapter&&state.runTelemetry.loaded?state.runTelemetry:null,telemetry=compactTelemetry(telPage?.items||[]);
  /** The first render and live updates share the same step-activity check. */
  const inspectorRunning=nodeInspectorIsRunning(r,selected?.id);
  const issueRef=ctx.issue?escapeHTML(issueKeyFor(ctx.issue,ctx.project)):lfT('独立运行','Standalone run');
  const alignPanelHTML=r.workflowId==='scheduled-baseline-align'?alignConflictPanelHTML(r):'';
  const logBusy=state.runLogs?.runId===pg.runId&&state.runLogs.nodeId===pg.nodeId&&state.runLogs.loading&&!logPage;
  const previewEnabled=runPreviewDeclared(r);
  const allowedTabs=['overview','trace','logs','workspace','eval'];
  if(previewEnabled)allowedTabs.splice(4,0,'preview');
  const runDetailTab=allowedTabs.includes(state.runDetailTab)?state.runDetailTab:'overview';
  const runTabs=['overview:'+lfT('概览','Overview'),'trace:'+lfT('实时轨迹','Live trace'),'logs:'+lfT('Worker日志','Worker logs'),'workspace:'+lfT('工作区','Workspace')];
  if(previewEnabled)runTabs.push('preview:'+lfT('前端预览','Frontend preview'));
  runTabs.push('eval:'+lfT('智能评测','AI evaluation'));
  const nodeOutputText=nr.output?displayNodeOutput(nr.output):'';
  const nodeKBReads=nodeKnowledgeReadsForAttempt(nr);
  const nodeKBSummary=nodeKBReads.length?summarizeRunKnowledgeReads(nodeKBReads,[nodeOutputText],nodeArtifacts,{live:nr.status==='running'}):null;
  const nodeOutputHTML=nodeKBReads.length?formatPlainTextWithKnowledgeCitations(nodeOutputText,nodeKBSummary,true):escapeHTML(nodeOutputText);
  const nodeKBHTML=nodeKnowledgeCardHTML(nr,nodeArtifacts,nodeKBSummary);
  const nodeKBSig=nodeKnowledgeSignature(nr);
  const runTitle = ctx.issue?.title || wf.name || '';
  const runDescription = ctx.issue?.description || r.input;
  const descriptionExpanded = host.dataset.runId === r.id &&
    host.querySelector('.run-header-description')?.open;
  let workspacePane=host.querySelector('.run-detail-main > [data-run-pane="workspace"]');
  if(!workspacePane){
    host.innerHTML='<div class="run-detail-main"><div class="run-pane" data-run-pane="workspace" hidden></div></div>';
    workspacePane=host.querySelector('[data-run-pane="workspace"]');
  }
  // Keep the pane and its parent connected to preserve the IDE's browsing context.
  for(const child of [...workspacePane.parentElement.children]){
    if(child!==workspacePane)child.remove();
  }
  workspacePane.hidden=runDetailTab!=='workspace';
  workspacePane.insertAdjacentHTML('beforebegin',`<header class="run-detail-header"><div class="run-detail-topbar"><button class="button ghost small run-back-inline" data-run-back>${lfT('← 返回运行列表','← Back to runs')}</button><div class="run-breadcrumb"><span>${issueRef}</span><i>›</i><span>${escapeHTML(wf.name)}</span></div>${r.executionContext?.parentRunId?`<button class="button ghost small" data-open-parent-run="${escapeHTML(r.executionContext.parentRunId)}">${lfT('↑ 返回父 LOOP 运行','↑ Back to parent LOOP run')}</button>`:''}<div class="run-header-actions">${issueId?`<button class="button primary small" data-open-issue="${escapeHTML(issueId)}">${lfT('打开需求','Open requirement')}</button>`:''}${!r.pauseRequested?refreshRunSOPButtonHTML(r):''}<button class="button ghost small" data-open-flow>${lfT('查看流程定义','View LOOP definition')}</button>${['queued','running','waiting'].includes(r.status)&&runFailurePhase(r)!=='settling'?`<button class="button danger-outline small" data-cancel-run>${lfT('取消运行','Cancel run')}</button>`:''}${runRecordDeletable(r)?`<details class="run-detail-more"><summary class="button ghost small">${lfT('更多操作','More actions')}</summary><button type="button" class="button danger-outline small" data-delete-run>${lfT('删除记录','Delete record')}</button></details>`:''}</div></div><div class="run-header-main"><div><h2 data-i18n-data>${escapeHTML(runTitle)}</h2>${runHeaderDescription(runDescription,ctx.issue?.title,descriptionExpanded)}</div><div class="run-status-wrap">${workspaceRestoreButtonHTML()}<span class="status ${runDisplayStatusClass(r)}">${runDisplayStatus(r)}</span>${r.status==='failed'&&!runRecoveryKind(r.nodes?.[failedNodeId(r)])&&!gongfengIssueClosed(ctx.issue)?'<button class="button primary small" data-resume-run>↻ '+(failedNodeId(r)?lfT('重试失败步骤','Retry failed step'):lfT('重新启动运行','Restart run'))+'</button>':''}</div></div><div class="run-header-meta"><span class="run-meta-chip run-id-chip" title="${escapeHTML(r.id)}">Run <code>${escapeHTML(r.id.slice(-12))}</code><button type="button" class="run-id-copy" data-copy-run title="${lfT('复制完整 Run ID','Copy full run ID')}" aria-label="${lfT('复制 Run ID','Copy run ID')}"><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.5A1.5 1.5 0 0 0 9 2H3.5A1.5 1.5 0 0 0 2 3.5V9A1.5 1.5 0 0 0 3.5 10.5H5.5"/></svg></button></span>${runModeChipHTML(r,wf)}${runExecutionChipHTML(r)}${clarificationEvidenceHTML(r,'run')}<span class="run-meta-chip"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:-1px;margin-right:4px;"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>${lfT(`启动于 ${new Date(r.createdAt).toLocaleString()}`,`Started ${new Date(r.createdAt).toLocaleString()}`)}</span><span class="run-meta-chip" title="${escapeHTML(runTimingTitle(r))}"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" style="vertical-align:-1px;margin-right:4px;"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>${lfT(`执行 ${runElapsed(r)}${runWallNote(r)}`,`Execution ${runElapsed(r)}${runWallNote(r)}`)}</span></div></header><div class="run-section-label"><b>${lfT('执行详情','Execution details')}</b><div class="run-section-label-actions"><button class="button ghost small" data-export-logs title="${lfT('下载本次运行全部节点的 Worker 日志','Download the worker logs of every step in this run')}">${lfT('导出全部日志','Export all logs')}</button><div class="run-tabs" role="tablist">${runTabs.map(t=>{const[k,label]=t.split(':');return `<button class="run-tab ${runDetailTab===k?'active':''}" data-run-tab="${k}">${label}</button>`}).join('')}</div></div></div><div class="run-pane" data-run-pane="overview" ${runDetailTab==='overview'?'':'hidden'}><section class="run-context-grid">${runProgressCellHTML(r,wf,progress,graphNodes)}<div data-run-usage>${liveUsageHTML(r)}</div><div><span>${lfT('交付物','Deliverables')}</span><b>${lfT(`${(r.artifacts||[]).length} 个不可变快照`,`${(r.artifacts||[]).length} immutable snapshot${(r.artifacts||[]).length===1?'':'s'}`)}</b><small>${lfT('按节点和尝试次数保留版本','Versions are kept per step and attempt')}</small></div></section></section>${alignPanelHTML}${runIsGroupMode(r)?`<details class="run-sop-snapshot"><summary><div><b>${lfT('已冷冻 LOOP 快照','Frozen LOOP snapshot')}</b><span>${lfT(`历史协作 · ${graphNodes.length} 个节点可展开审计`,`Collaboration history · ${graphNodes.length} step${graphNodes.length===1?'':'s'} available for audit`)}</span></div></summary>`:''}<section class="run-graph-section"><div class="section-heading"><div><h3>${lfT('节点执行拓扑','Step execution topology')}</h3><span>${lfT('点击节点查看该节点的输出、产物和执行事件','Click a step to see its output, artifacts and execution events')}</span></div><div class="graph-legend"><span><i class="succeeded"></i>${lfT('完成','Done')}</span><span><i class="running"></i>${lfT('运行中','Running')}</span><span><i class="waiting_approval"></i>${lfT('待确认','Needs review')}</span><span><i></i>${lfT('未开始','Not started')}</span></div></div><div class="run-graph">${graphNodes.map((n,index)=>{const gv=graphNodeView(r,n.id),meta=nodeMeta(n),arts=(r.artifacts||[]).filter(a=>a.nodeId===n.id).length;return `${index?'<span class="graph-arrow">→</span>':''}<button class="graph-node ${gv.cls} ${state.selectedRunNode===n.id?'selected':''}" data-run-node="${escapeHTML(n.id)}"><span class="node-icon ${meta.kind}">${runNodeIcon(meta.kind)}</span><div><b>${escapeHTML(n.name)}</b><small>${escapeHTML(gv.text)}</small></div>${gv.cls==='succeeded'&&runStepStatusText(r.nodes?.[n.id])===lfT('执行完成','Execution finished')?`<span class="run-step-done" aria-hidden="true">${huiIcon('check')}</span>`:''}${arts?`<em>${lfT(`${arts} 产物`,`${arts} artifact${arts===1?'':'s'}`)}</em>`:''}</button>`}).join('')}</div></section><div class="node-drilldown"><section class="node-inspector" data-kb-sig="${escapeHTML(nodeKBSig)}"><div class="section-heading"><div class="node-inspector-title"><h3>${escapeHTML(selected?.name||lfT('节点详情','Step details'))}</h3><span class="node-activity-inline${inspectorRunning?' is-running':''}" ${nr.activity?'':'hidden'}>${lfT('当前活动：','Current activity: ')}<b>${escapeHTML(nr.activity||'')}</b></span><span class="node-inspector-model">${escapeHTML(nr.provider||lfT('未分配','Unassigned'))}${nr.model?` · ${escapeHTML(nr.model)}`:''}</span></div><span class="status node-inspector-status ${nr.status||'pending'}${inspectorRunning?' is-running':''}">${runStepStatusText(nr)}</span></div><div class="node-facts"><div><span>${lfT('执行次数','Attempts')}</span><b>${nr.attempt||0}</b></div><div><span>${lfT('返工','Reworks')}</span><b>${nr.reworkCount||0}</b></div><div><span>Token</span><b>${formatTokens(nr.usage?.totalTokens)}</b></div><div><span>${lfT('工具调用','Tool calls')}</span><b>${nr.toolCalls||0}</b></div></div>${childSOPPanelHTML(r,selected?.id)}${gateResultCardHTML(nr,selected?.type,wf,selected)}${runNodeFailureHTML(nr)}${nodeKBHTML}${canRerunFromHere(r,selected?.id)?`<div class="node-rerun-row"><button type="button" class="button ghost small" data-rerun-from-here="${escapeHTML(selected.id)}">${lfT('从这里重跑','Rerun from here')}</button><small>${lfT('保留上游结果，从本节点及下游重跑','Keep upstream results and rerun from this step onward')}</small></div>`:''}${nr.output?`<div class="node-output"><div><b>${lfT('节点输出','Step output')}</b><button data-copy-output>${lfT('复制','Copy')}</button></div><pre data-output-raw="${escapeHTML(nodeOutputText)}">${nodeOutputHTML}</pre></div>`:`<div class="node-output empty"><b>${lfT('节点输出','Step output')}</b><p>${lfT('节点完成后，结构化输出会显示在这里。','Structured output appears here once the step finishes.')}</p></div>`}<div class="runtime-details"><span>Sandbox <code>${escapeHTML(nr.sandboxId||'—')}</code></span><span>Session <code>${escapeHTML(nr.sessionId||'—')}</code></span></div></section><section class="node-artifacts"><div class="section-heading"><div><h3>${lfT('节点交付物','Step deliverables')}</h3><span data-node-artifact-count>${lfT(`${nodeArtifacts.length} 个版本`,`${nodeArtifacts.length} version${nodeArtifacts.length===1?'':'s'}`)}</span></div></div><div data-run-artifact-list>${nodeArtifactsHTML(nodeArtifacts,nr)}</div></section></div>${runIsGroupMode(r)?'</details>':''}</div><div class="run-pane" data-run-pane="trace" ${runDetailTab==='trace'?'':'hidden'}><section class="trace-section"><div class="section-heading"><div><h3>${telemetrySectionTitle(telAdapter)}</h3><span>${telPage?lfT(`${telemetry.length} 条已加载`,`${telemetry.length} loaded`):lfT('加载最近 100 条','Loading the latest 100')}</span></div><div class="trace-heading-actions">${telemetrySourceTabs(telAdapter,'data-tel-adapter')}${runDetailLevelButton(state.runTelemetryDetails,'data-tel-detail')}${telPage?.hasMore?`<button class="button ghost small" data-tel-more>${lfT('加载更早的 100 条','Load earlier 100')}</button>`:''}</div></div><p class="trace-source-note" data-i18n-data>${lfT('这里显示执行环境与 CLI 已上报的事件。工具、消息与 Hook 的上报范围因 CLI 而异。','This trace shows events reported by the execution environment and CLI. Tool, message, and Hook coverage varies by CLI.')}</p><div class="telemetry-feed">${telPage?telemetryFeedHTML(telemetry,telAdapter):`<div class="empty-inline"><p>${lfT('正在加载轨迹…','Loading the trace…')}</p></div>`}</div></section></div><div class="run-pane" data-run-pane="logs" ${runDetailTab==='logs'?'':'hidden'}><section class="worker-log-section"><div class="section-heading"><div><h3>${lfT('执行日志','Execution logs')}</h3><span>${logPage?lfT(`${visibleWorkerLogs(logPage.items).length} 条调用`,`${visibleWorkerLogs(logPage.items).length} call${visibleWorkerLogs(logPage.items).length===1?'':'s'}`):(logBusy?lfT('正在接收…','Receiving…'):lfT('实时加载最近调用','Loading recent calls live'))}</span></div><div class="worker-log-heading-actions">${runDetailLevelButton(state.runLogDetails,'data-log-detail')}${logPage?.hasMore?`<button class="button ghost small" data-logs-more>${lfT('加载更早的 100 条','Load earlier 100')}</button>`:''}</div></div><div class="worker-log-feed">${logPage?runWorkerLogsHTML(logPage.items):`<div class="empty-inline"><p>${lfT('正在加载执行日志…','Loading execution logs…')}</p></div>`}</div></section></div>`);
  workspacePane.insertAdjacentHTML('afterend',`${previewEnabled?`<div class="run-pane" data-run-pane="preview" ${runDetailTab==='preview'?'':'hidden'}>${previewPaneHTML(r)}</div>`:''}<div class="run-pane" data-run-pane="eval" ${runDetailTab==='eval'?'':'hidden'}>${runEvalPaneHTML(r)}</div>`);
  if(keepPreview){const fresh=host.querySelector('iframe[data-preview-frame]');if(fresh)fresh.replaceWith(existingPreviewFrame);}
  const headerActions=host.querySelector('.run-header-actions');if(r.status==='running'&&runFailurePhase(r)!=='settling'&&headerActions)headerActions.querySelector('[data-cancel-run]')?.insertAdjacentHTML('beforebegin',`<button class="button ghost small" data-pause-run>${lfT('暂停运行','Pause run')}</button>`);
  const nonSOP=r.kind==='workspace'||runIsGroupMode(r);
  if(nonSOP){
    host.querySelectorAll('[data-open-flow],[data-pause-run],[data-resume-run],[data-refresh-run-sop],[data-rerun-from-here],[data-pass-node],[data-approve],[data-reject],[data-retry-node],[data-decline-retry]').forEach(el=>el.remove());
    if(runIsGroupMode(r))host.querySelector('[data-cancel-run]')?.remove();
  }
  const waitId=waitingNodeId(r);
  const failId=failedNodeId(r);
  const attentionId=r.status==='failed'?(r.nodes?.[selected?.id]?.status==='failed'?selected.id:failId):waitId;
  const focusNode=nodes.find(n=>n.id===attentionId)||selected;
  const focusNr=focusNode?(r.nodes?.[focusNode.id]||{}):nr;
  if(r.status==='queued'){
    host.querySelector('[data-cancel-run]')?.replaceChildren(document.createTextNode(lfT('取消排队','Remove from queue')));
    host.querySelector('.run-detail-header')?.insertAdjacentHTML('afterend',queuedRunCalloutHTML(r));
  }else if(r.status==='failed'&&r.executionContext?.executionPool==='project-auto'&&!r.executionContext.executionMode){
    const reason=(r.events||[]).findLast(event=>event.type==='run.failed')?.message;
    if(reason)host.querySelector('.run-detail-header')?.insertAdjacentHTML('afterend',`<div class="approval-callout"><b>${lfT('自动分配失败','Automatic assignment failed')}</b><p>${escapeHTML(reason)}</p></div>`);
  }else if(!nonSOP&&r.pauseRequested){
    const header=host.querySelector('.run-detail-header');header?.insertAdjacentHTML('afterend',canDecideRun(r)?pausedRunPanelHTML(r,{advanced:!issueExecutionBlocked(ctx.issue)}):runReadOnlyHTML(r));
    host.querySelector('.node-inspector .approval-callout')?.remove();
    const status=host.querySelector('.run-header-main .status');if(status){status.textContent=lfT('已暂停','Paused');status.className='status paused'}
  }else if(!nonSOP&&focusNode&&focusNr&&((runAcceptsApproval(r)&&focusNr.status==='waiting_approval')||(r.status==='failed'&&focusNr.status==='failed'&&focusNode.type!=='sop'))){
    const header=host.querySelector('.run-detail-header');
    const callout=focusNr.status==='waiting_approval'?approvalCalloutHTML(focusNode,focusNr,nodes,r):failedNodeRecoveryCalloutHTML(r.id,focusNode,focusNr,{run:r,advanced:true});
    header?.insertAdjacentHTML('afterend',callout);
    host.querySelector('.node-inspector .approval-callout')?.remove();
    if(focusNode.id===selected?.id&&runRecoveryKind(focusNr))host.querySelector('.node-inspector .run-node-failure')?.remove();
  }
  const childCallout=r.status==='queued'?'':childSOPCalloutHTML(r);if(childCallout)host.querySelector('.run-detail-header')?.insertAdjacentHTML('afterend',childCallout);
  if(pg.child){const note=`<p class="child-sop-trace-note">${lfT('这是 LOOP 节点，下面显示的是子 LOOP 运行 ','This is a LOOP step. Below is the content of every step in child LOOP run ')}<code>${escapeHTML(pg.runId.slice(-12))}</code>${lfT(' 全部节点的内容。','.')}</p>`;host.querySelectorAll('.trace-section>.section-heading,.worker-log-section>.section-heading').forEach(h=>h.insertAdjacentHTML('afterend',note))}
  const runMeta=host.querySelector('.run-header-meta');
  const sandbox=runSandboxDetails(r);
  if(runMeta)runMeta.insertAdjacentHTML('beforeend',`${taskTriggerBadge(ctx.task)}<span class="run-meta-chip" data-run-sandbox title="${escapeHTML(sandbox.title)}">Sandbox <code>${escapeHTML(sandbox.id)}</code></span>`);
  const nodeSandbox=host.querySelector('.runtime-details span:first-child');if(nodeSandbox)nodeSandbox.remove();
  const graph=host.querySelector('.run-graph');if(graph){graph.querySelectorAll('.graph-arrow').forEach(arrow=>arrow.remove());const displayWf=runIsGroupMode(r)?{...wf,nodes:graphNodes}:wf,stages=workflowStages(displayWf);graph.classList.add('is-staged');stages.forEach((stage,index)=>{const conditional=stageHasConditionalEdges(stage,displayWf),column=document.createElement('div');column.className='graph-stage'+(stage.length>1&&!conditional?' is-parallel':'')+(conditional?' is-conditional':'');const caption=document.createElement('span');caption.className='graph-stage-label';const captionName=document.createElement('span');captionName.className='graph-stage-name';captionName.textContent=lfT(`阶段 ${index+1}${conditional?' · 条件分支':(stage.length>1?` · 并行 ${stage.length}`:'')}`,`Stage ${index+1}${conditional?' · conditional':(stage.length>1?` · ${stage.length} parallel`:'')}`);caption.append(captionName);const stageTime=stageTimeLabel(r,stage);if(stageTime){const stageTimeEl=document.createElement('em');stageTimeEl.className='graph-stage-time';stageTimeEl.textContent=stageTime;caption.append(stageTimeEl)}column.append(caption);for(const node of stage){const button=graph.querySelector(`[data-run-node="${CSS.escape(node.id)}"]`),parents=(displayWf.edges||[]).filter(edge=>edge.target===node.id).map(edge=>nodes.find(item=>item.id===edge.source)?.name).filter(Boolean);if(!button)continue;if(parents.length)button.querySelector('small').append(lfT(` · 上游 ${parents.join('、')}`,` · Upstream ${parents.join(', ')}`));const incoming=(displayWf.edges||[]).map((edge,edgeIndex)=>({...edge,edgeIndex})).filter(edge=>edge.target===node.id&&(edge.condition||displayWf.nodes?.find(source=>source.id===edge.source)?.defaultTarget===edge.target));if(incoming.length){const details=incoming.map(edge=>{const source=displayWf.nodes?.find(item=>item.id===edge.source);const label=edgeConditionLabel(edge)||(source?.defaultTarget===edge.target?lfT('默认分支','Default branch'):lfT('条件','Condition'));return `${label} · ${edgeRunLabel(edge,edge.edgeIndex,r,displayWf)}`}).join(lfT('；','; '));button.title=details;button.querySelector('small').append(` · ${details}`)}column.append(button)}if(column.children.length>1)graph.append(column)})}
  host.querySelector('[data-run-back]')?.addEventListener('click',()=>showRunList());
  bindRunDetailTabs(r,host);
  bindReviewArtifactActions(host,r);
  const artifactList=host.querySelector('[data-run-artifact-list]');
  if(artifactList)renderNodeArtifactList(artifactList,r,selected?.id);
  for(const [attr,key] of [['data-tel-detail','runTelemetryDetails'],['data-log-detail','runLogDetails']]){
    const button=host.querySelector(`[${attr}]`);
    if(!button)continue;
    button.onclick=()=>{
      state[key]=!state[key];
      button.setAttribute('aria-pressed',String(state[key]));
      button.textContent=state[key]?lfT('切换到简洁视图','Show summary'):lfT('显示技术细节','Show technical details');
      patchRunLive(state.activeRun||r);
    };
  }
  host.querySelectorAll('[data-run-node]').forEach(b=>b.onclick=()=>selectRunNode(b.dataset.runNode));host.querySelectorAll('[data-tel-adapter]').forEach(b=>b.onclick=()=>{if((state.runTelemetryAdapter||'live')===b.dataset.telAdapter)return;state.runTelemetryAdapter=b.dataset.telAdapter;state.runTelemetry=null;renderRunDetail(state.activeRun||r)});host.querySelector('[data-logs-load]')?.addEventListener('click',()=>loadRunLogs(pg.runId,pg.nodeId,false));host.querySelector('[data-logs-more]')?.addEventListener('click',()=>loadRunLogs(pg.runId,pg.nodeId,true));host.querySelector('[data-tel-load]')?.addEventListener('click',()=>loadRunTelemetry(pg.runId,pg.nodeId,false));host.querySelector('[data-tel-more]')?.addEventListener('click',()=>loadRunTelemetry(pg.runId,pg.nodeId,true));host.querySelector('[data-open-issue]')?.addEventListener('click',ev=>{ev.preventDefault();ev.stopPropagation();openIssueDetail(ev.currentTarget.dataset.openIssue||issueId,'sop')});host.querySelectorAll('[data-rerun-from-here]').forEach(b=>b.onclick=()=>openRerunFromNode(state.activeRun||r,b.dataset.rerunFromHere));host.querySelector('[data-copy-run]')?.addEventListener('click',()=>copyText(r.id,lfT('Run ID 已复制','Run ID copied')));host.querySelector('[data-export-logs]')?.addEventListener('click',()=>downloadRunLogs(r.id));host.querySelector('[data-copy-output]')?.addEventListener('click',()=>copyText(nodeKBSummary?formatRunTextForCopy(displayNodeOutput(nr.output),nodeKBSummary,true):displayNodeOutput(nr.output),lfT('节点输出已复制','Step output copied')));host.querySelector('[data-open-flow]')?.addEventListener('click',()=>{state.workflow=clone(state.data.workflows.find(w=>w.id===r.workflowId)||wf);state.selectedNode=selected?.id||null;switchView('flow');renderAll()});host.querySelector('[data-cancel-run]')?.addEventListener('click',async ()=>{if(await afConfirm({title:lfT('取消运行确认','Confirm cancellation'),message:r.status==='queued'?lfT('确定取消排队？此运行将不会启动，之后可删除记录。','Remove this run from the queue? It will not start, and you can delete its record afterwards.'):lfT('确定取消这次运行？正在执行的节点会被终止。','Cancel this run? Steps that are currently executing will be terminated.'),confirmText:r.status==='queued'?lfT('取消排队','Remove from queue'):lfT('确认取消','Confirm cancel'),isDanger:true}))runAction(r.id,'cancel',{})});host.querySelector('[data-delete-run]')?.addEventListener('click',()=>deleteRun(r.id));host.querySelectorAll('[data-resume-run]').forEach(b=>b.addEventListener('click',ev=>resumeRun(b.dataset.resumeRun||r.id,ev.currentTarget)));host.querySelectorAll('[data-pass-node]').forEach(b=>b.onclick=()=>passFailedNode(b.dataset.passNode,b.dataset.node,b));host.querySelectorAll('[data-run-recovery-new]').forEach(b=>b.onclick=()=>restartWithCurrentConfig(b.dataset.runRecoveryNew));host.querySelectorAll('[data-approve]').forEach(b=>b.onclick=()=>runAction(r.id,'approve',withHumanContext({nodeId:b.dataset.node,context:readHumanContext(b)})));host.querySelectorAll('[data-reject]').forEach(b=>b.onclick=async ()=>{const reason=await afPrompt({title:lfT('打回返工','Send back for rework'),message:lfT('请输入打回原因：','Enter the reason for sending it back:'),defaultValue:lfT('验证未通过，请修复后重新提交','Verification failed. Fix the issues and resubmit.')});if(reason!==null&&reason!==undefined)runAction(r.id,'reject',withHumanContext({nodeId:b.dataset.node,targetId:b.dataset.target,reason,context:readHumanContext(b)}))});host.querySelectorAll('[data-retry-node]').forEach(b=>b.onclick=()=>retryWaitingNode(r.id,b.dataset.node,b));host.querySelectorAll('[data-decline-retry]').forEach(b=>b.onclick=()=>declineRetry(r.id,b.dataset.node));host.querySelectorAll('[data-realign-run]').forEach(b=>b.onclick=()=>realignBaseline(b.dataset.realignRun));
  host.querySelector('[data-pause-run]')?.addEventListener('click',()=>pauseRun(r.id));bindPausedResumeActions(host);host.querySelectorAll('[data-refresh-run-sop]').forEach(b=>b.onclick=()=>refreshRunSOP(b.dataset.refreshRunSop));
  if(typeof evoDecorateRunDetail==='function')evoDecorateRunDetail(host,r);
  host.dataset.runId=r.id;host.dataset.nodeId=state.selectedRunNode||'';host.dataset.controlSignature=runControlSignature(r);
  host.dataset.issueTitle=ctx.issue?.title||'';
  renderWorkspacePane(r);
  if(runDetailTab==='workspace'||runWorkspaceWasCleaned(r))loadRunWorkspace(r.id);
  if(previewEnabled){
    bindPreviewPane(r,host.querySelector('[data-run-pane="preview"]'));
    if(runDetailTab==='preview')loadRunPreview(r.id);
  }
  bindRunScrollLocks(host,r.id,state.selectedRunNode||'');
  if(state._scrollToDrill){state._scrollToDrill=false;requestAnimationFrame(()=>{const main=host.querySelector('.run-detail-main'),drill=host.querySelector('.node-drilldown');if(main&&drill){const top=drill.getBoundingClientRect().top-main.getBoundingClientRect().top+main.scrollTop-12;main.scrollTo({top:Math.max(0,top),behavior:'smooth'});state.uiScroll&&(state.uiScroll.mainTop=Math.max(0,top))}})}
  ensureRunPages(pg.runId,pg.nodeId);
  bindChildSOPActions(host,r,pg);
  bindRunEvalPane(r,host);
  bindKnowledgeCiteInteractions(host);
  if(runDetailTab==='eval')loadRunEval(r.id);
}
function fallbackCopyText(value){
  const input=document.createElement('textarea');
  input.value=value;
  input.readOnly=true;
  input.style.cssText='position:fixed;top:-9999px;left:-9999px';
  const modal=$('#artifactModal[open]');
  const previousFocus=document.activeElement;
  const container=modal||document.body;
  container.appendChild(input);
  try{
    input.select();
    return document.execCommand('copy');
  }catch{
    return false;
  }finally{
    input.remove();
    if(modal?.contains(previousFocus))previousFocus.focus({preventScroll:true});
  }
}
async function copyText(value,message){if(navigator.clipboard&&window.isSecureContext){try{await navigator.clipboard.writeText(value);toast(message);return}catch(e){}}toast(fallbackCopyText(value)?message:lfT('复制失败，请手动复制','Copy failed. Please copy it manually.'))}
async function downloadRunLogs(runId){
  try{
    const res=await fetch(`/api/runs/${encodeURIComponent(runId)}/logs.txt`);
    if(!res.ok)throw new Error(`HTTP ${res.status}`);
    const blob=await res.blob();
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;
    a.download=`${runId}-worker-logs.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast(lfT('已导出全部 Worker 日志，可发给 AI 复盘','Exported all worker logs. You can send them to an AI for review.'));
  }catch(e){toast(e.message,'err')}
}
function defaultRunEval(){
  return {version:1,threshold:70,dimensions:[
    {id:'control',name:lfT('控制流健康','Control-flow health'),question:lfT('节点是否多次循环、返工或打回？','Do steps loop, rework or bounce back repeatedly?'),weight:25},
    {id:'latency',name:lfT('耗时与等待','Time and waiting'),question:lfT('单节点是否占了大部分执行时间？','Does a single step take most of the execution time?'),weight:20},
    {id:'tools',name:lfT('工具浪费','Tool waste'),question:lfT('是否有同工具连续失败或空转调用？','Does the same tool fail repeatedly, or are there idle calls?'),weight:20},
    {id:'tokens',name:lfT('Token 效率','Token efficiency'),question:lfT('Token 是否集中在单一节点？','Are tokens concentrated in a single step?'),weight:15},
    {id:'recovery',name:lfT('错误恢复','Error recovery'),question:lfT('相同错误是否反复出现？','Do the same errors keep recurring?'),weight:10},
    {id:'delivery',name:lfT('交付完整','Delivery completeness'),question:lfT('终态、产物和验证信号是否齐全？','Are the final state, artifacts and verification signals all present?'),weight:10}
  ]};
}

// The label tables below are functions so their copy resolves per call, like every other string here.
const RUN_EVAL_STAGES=()=>[
  {id:'queued',label:lfT('等待执行','Waiting to run'),description:lfT('评测已提交，正在等待可用的执行名额。','The evaluation was submitted and is waiting for a free execution slot.')},
  {id:'collecting',label:lfT('整理运行轨迹','Collecting the run trace'),description:lfT('正在汇总本次运行的节点、工具调用和交付记录。','Gathering the run’s steps, tool calls and delivery records.')},
  {id:'evaluating',label:lfT('分析并评分','Analyzing and scoring'),description:lfT('正在检查流程、耗时、资源用量与交付质量。','Checking the flow, timing, resource usage and delivery quality.')},
  {id:'validating',label:lfT('校验并保存','Validating and saving'),description:lfT('正在校验评分和建议，随后保存评测报告。','Validating the scores and suggestions, then saving the evaluation report.')}
];
const RUN_EVAL_ACTION_LABELS=()=>({
  'workflow.update_node':lfT('调整节点策略','Adjust step policy'),
  'agent.upsert_gate':lfT('新增或更新角色门禁','Add or update role gate'),
  'agent.remove_gate':lfT('移除角色门禁','Remove role gate'),
  'agent.append_instructions':lfT('追加角色任务说明','Append role task instructions'),
  'agent.append_task_prompt':lfT('追加角色任务说明','Append role task instructions')
});
const RUN_EVAL_FAILURE_LABELS=()=>({fail:lfT('标记失败','Mark failed'),reject:lfT('驳回','Reject'),loop:lfT('返工重跑','Rework and rerun'),human:lfT('转人工确认','Hand off to human confirmation')});
const runEvalSubmitting=new Set();
const runEvalApplying=new Map();
let runEvalModelChoice;
let runEvalStream;

function runEvalAction(item){
  const target=(item.target||'').trim().toLowerCase();
  const action=(item.action||'').trim().toLowerCase();
  return target&&action&&!action.includes('.')?target+'.'+action:action;
}

function runEvalBadge(tone,label,icon){
  return `<span class="hui-badge" data-size="sm" data-tone="${tone}">${icon?runIconSlot(icon,12,'hui-badge-glyph'):''}<span class="hui-badge-label">${label}</span></span>`;
}

function runEvalModelLabel(model){
  if(!model)return '';
  const catalog=window.AgentFlowAssistantModels?.catalog();
  const item=catalog?.models.find(item=>item.id===model||`${item.engine}:${item.id}`===model);
  return item?.name||model;
}

function runEvalPaneHTML(run){
  const rec=state.runEval?.runId===run.id?state.runEval:null;
  const policy=rec?.policy||defaultRunEval();
  const dims=policy.dimensions?.length?policy.dimensions:defaultRunEval().dimensions;
  const terminal=['succeeded','failed','cancelled'].includes(run.status);
  const submitting=runEvalSubmitting.has(run.id);
  const running=submitting||rec?.status==='running';
  const label=rec?.status==='succeeded'?lfT('重新评测','Re-run evaluation'):rec?.status==='failed'?lfT('重试评测','Retry evaluation'):lfT('启动智能评测','Start AI evaluation');
  const toolbar=`<header class="run-eval-toolbar">
    <h3>${lfT('LOOP 运行评测','LOOP run evaluation')}</h3>
    <div class="run-eval-controls">
      ${running?'':`<div class="feature-model-picker run-eval-picker" id="runEvalModelPicker">${window.AgentFlowAssistantModels?.featurePickerHTML()||''}</div>`}
      <button type="button" class="button primary" data-start-run-eval ${!terminal||running||runEvalApplying.has(run.id)?'disabled':''}>${running?lfT('评测中…','Evaluating…'):label}</button>
    </div>
  </header>`;
  let content;
  if(!terminal){
    content=`<div class="run-eval-panel run-eval-notice">${runIconSlot('clock',17)}<div><h4>${lfT('运行结束后可评测','Evaluation is available once the run ends')}</h4><p>${lfT('评测会使用本次运行的完整轨迹和交付记录。','The evaluation uses the run’s full trace and delivery records.')}</p></div></div>`;
  }else if(running){
    const model=submitting?runEvalModelChoice?.model:rec?.model;
    const stream=runEvalStream?.runId===run.id?runEvalStream:null;
    content=`<section class="run-eval-panel" aria-labelledby="runEvalProgressTitle">
      <div class="run-eval-panel-head"><h4 id="runEvalProgressTitle">${lfT('评测进度','Evaluation progress')}</h4>
        ${model?`<span class="run-eval-meta"><span>${lfT('评测模型','Evaluation model')}</span> <b data-i18n-data>${escapeHTML(runEvalModelLabel(model))}</b></span>`:''}
      </div>
      <div data-run-eval-progress>${runEvalProgressHTML(stream,submitting)}</div>
    </section>`;
  }else if(rec?.sopDetection){
    const findings=(rec.result?.findings||[]).map(f=>`<li><b>${escapeHTML(f.message||'')}</b>${f.evidence?`<p>${escapeHTML(f.evidence)}</p>`:''}</li>`).join('');
    const text=rec.status==='failed'?escapeHTML(rec.error||lfT('检测执行失败','The check failed to run')):escapeHTML(rec.result?.summary||'');
    content=`<section class="run-eval-panel"><div class="run-eval-panel-head"><h4>${lfT('LOOP 自动检测','LOOP automatic check')}</h4></div><p>${text}</p>${findings?`<ul>${findings}</ul>`:''}</section>`;
  }else if(rec?.status==='failed'){
    content=`<section class="run-eval-panel run-eval-failed" role="alert">
      <div class="run-eval-panel-head"><h4>${runIconSlot('alert',16)} ${lfT('评测失败','Evaluation failed')}</h4></div>
      <pre>${escapeHTML(rec.error||lfT('评测未返回结果。','The evaluation returned no result.'))}</pre>
    </section>`;
  }else if(rec?.status==='succeeded'){
    content=runEvalReportHTML(run,rec,dims);
  }else{
    content=`<section class="run-eval-panel">
      <div class="run-eval-panel-head"><h4>${lfT('评分维度','Scoring dimensions')}</h4><span class="run-eval-meta"><span>${lfT('准入线','Pass threshold')}</span> <b>${escapeHTML(policy.threshold||70)}/100</b></span></div>
      <ul class="run-eval-criteria">${dims.map(d=>`<li><div><b>${escapeHTML(d.name)}</b><span>${escapeHTML(d.weight)}%</span></div><p>${escapeHTML(d.question)}</p></li>`).join('')}</ul>
    </section>`;
  }
  return `<section class="run-eval-section" data-eval-record="${escapeHTML(rec?.id||'')}">${toolbar}${content}</section>`;
}

function runEvalStepsHTML(current){
  return RUN_EVAL_STAGES().map(({label},index)=>`<li class="${index<current?'is-complete':''}" ${index===current?'aria-current="step"':''}>
    <span class="run-eval-step-mark" aria-hidden="true">${index<current?runIconSlot('check',12):''}</span>
    <span>${label}</span>
  </li>`).join('');
}

function runEvalProgressMessage(stream,submitting){
  if(submitting)return lfT('正在提交评测…','Submitting the evaluation…');
  if(stream?.source.readyState===2)return lfT('评测连接已断开。','The evaluation connection was lost.');
  if(stream?.reconnecting)return lfT('正在重新连接评测…','Reconnecting to the evaluation…');
  return RUN_EVAL_STAGES()[stream?.stage||0].description;
}

function runEvalProgressHTML(stream,submitting){
  return `<ol class="run-eval-steps">${runEvalStepsHTML(stream?.stage||0)}</ol>
  <div class="run-eval-live"><p role="status">${runEvalProgressMessage(stream,submitting)}</p>
    <button type="button" class="button ghost small" data-reconnect-run-eval ${stream?.source.readyState===2?'':'hidden'}>${lfT('重新连接','Reconnect')}</button>
  </div>`;
}

function runEvalReportHTML(run,rec,dims){
  const result=rec.result||{};
  const model=runEvalModelLabel(rec.model);
  const elapsed=Date.parse(rec.finishedAt)-Date.parse(rec.createdAt);
  const findings=[...(result.findings||[])];
  const severityOrder={error:0,warn:1,info:2};
  findings.sort((a,b)=>(severityOrder[a.severity]??2)-(severityOrder[b.severity]??2));
  const recs=result.recommendations||[];
  return `<div class="run-eval-report-grid">
    <section class="run-eval-panel run-eval-verdict">
      <div class="run-eval-panel-head"><h4>${lfT('评测结论','Evaluation result')}</h4>${rec.passed?runEvalBadge('success',lfT('已达标','Passed'),'check'):runEvalBadge('warn',lfT('未达标','Below threshold'),'alert')}</div>
      <div class="run-eval-score">
        <strong>${escapeHTML(rec.score??result.score??'—')}</strong><span>/ 100</span>
        <span class="run-eval-score-threshold"><span>${lfT('准入线','Pass threshold')}</span> <b>${escapeHTML(rec.policy?.threshold||70)}</b></span>
      </div>
      ${result.summary?`<p class="run-eval-summary" data-i18n-skip>${escapeHTML(result.summary)}</p>`:''}
      <div class="run-eval-report-meta">
        ${model?`<span><span>${lfT('评测模型','Evaluation model')}</span> <b data-i18n-data>${escapeHTML(model)}</b></span>`:''}
        ${elapsed>=0?`<span><span>${lfT('评测耗时','Evaluation time')}</span> <b>${escapeHTML(duration(elapsed))}</b></span>`:''}
        <span><span>${lfT('规则版本','Policy version')}</span> <b>v${escapeHTML(rec.policy?.version||1)}</b></span>
      </div>
    </section>
    <section class="run-eval-panel">
      <div class="run-eval-panel-head"><h4>${lfT('维度得分','Dimension scores')}</h4></div>
      <ul class="run-eval-scores">${dims.map(d=>{
        const score=result.dimensions?.[d.id];
        const width=Number.isFinite(score)?Math.max(0,Math.min(100,score)):0;
        return `<li><span>${escapeHTML(d.name)}</span><span class="run-eval-bar" aria-hidden="true"><i style="width:${width}%"></i></span><b>${escapeHTML(score??'—')}</b></li>`;
      }).join('')}</ul>
    </section>
  </div>
  <section class="run-eval-panel run-eval-list-panel">
    <header class="run-eval-panel-head"><h4>${lfT('诊断发现','Findings')} <span>${findings.length}</span></h4></header>
    ${findings.length?`<ul class="run-eval-list">${findings.map((finding,index)=>runEvalFindingHTML(run,rec,dims,finding,index)).join('')}</ul>`:`<p class="run-eval-empty">${lfT('本次评测没有记录诊断发现。','This evaluation recorded no findings.')}</p>`}
  </section>
  <section class="run-eval-panel run-eval-list-panel">
    <header class="run-eval-panel-head"><h4>${lfT('改进建议','Recommendations')} <span>${recs.length}</span></h4></header>
    ${recs.length?`<ul class="run-eval-list">${recs.map((item,index)=>runEvalRecHTML(run,rec,item,index)).join('')}</ul>`:`<p class="run-eval-empty">${lfT('本次评测没有提出改进建议。','This evaluation made no recommendations.')}</p>`}
  </section>`;
}

function runEvalNodeName(run,rec,nodeId){
  return run.workflowSnapshot?.nodes?.find(node=>node.id===nodeId)?.name||
    rec.facts?.nodes?.find(node=>node.nodeId===nodeId)?.name||nodeId;
}

function runEvalFindingHTML(run,rec,dims,finding,index){
  const severity=finding.severity==='error'?runEvalBadge('error',lfT('严重问题','Critical issue')):
    finding.severity==='warn'?runEvalBadge('warn',lfT('待改进','Needs improvement')):runEvalBadge('neutral',lfT('观察项','Observation'));
  const dimension=dims.find(d=>d.id===finding.dimension)?.name||finding.dimension||lfT('运行诊断','Run diagnostics');
  const nodeName=runEvalNodeName(run,rec,finding.nodeId);
  return `<li class="run-eval-row">
    <div class="run-eval-row-head"><div><b>${escapeHTML(dimension)}</b>
      ${nodeName?`<span class="run-eval-node" title="${escapeHTML(finding.nodeId)}" data-i18n-data>${escapeHTML(nodeName)}</span>`:''}
    </div>${severity}</div>
    <p data-i18n-skip>${escapeHTML(finding.message||'')}</p>
    ${finding.evidence?`<details class="run-eval-disclosure" data-eval-detail="finding-${index}">
      <summary>${runIconSlot('chevron-right',13)}<span>${lfT('查看证据','View evidence')}</span></summary>
      <pre>${escapeHTML(finding.evidence)}</pre>
    </details>`:''}
  </li>`;
}

function runEvalChange(item,action){
  const set=item.set||{};
  const gate=item.gate;
  const gateId=(gate?.id||'').trim()||(typeof set.gateId==='string'?set.gateId.trim():'');
  if(action==='agent.append_task_prompt'||action==='agent.append_instructions'){
    const text=[item.text,set.text,set.instructionsDelta].find(value=>typeof value==='string'&&value.trim());
    return {text:text?.trim()};
  }
  const label=(options,value)=>Object.hasOwn(options,value)?options[value]:value;
  let fields=[];
  if(action==='workflow.update_node'){
    fields=[
      [lfT('最大尝试次数','Max attempts'),set.maxAttempts],[lfT('最大返工次数','Max reworks'),set.maxReworks],
      [lfT('失败处理','On failure'),label(RUN_EVAL_FAILURE_LABELS(),set.onFailure)],
      [lfT('重试策略','Retry strategy'),label({targeted_fix:lfT('定向修复','Targeted fix'),full_redo:lfT('完整重跑','Full redo')},set.retryStrategy)]
    ];
  }else if(action==='agent.remove_gate'&&gateId){
    fields=[[lfT('门禁标识','Gate ID'),gateId],[lfT('门禁名称','Gate name'),gate?.name]];
  }else if(action==='agent.upsert_gate'&&gateId){
    fields=[
      [lfT('门禁标识','Gate ID'),gateId],[lfT('门禁名称','Gate name'),gate?.name],
      [lfT('门禁类型','Gate type'),label({command:lfT('命令','Command'),manual:lfT('人工','Manual'),mr:lfT('合并请求','Merge request')},gate?.mode||'command')],
      [lfT('执行时机','When it runs'),label({after_execution:lfT('节点执行后','After step execution'),before_publish:lfT('发布前','Before publish')},gate?.stage)],
      [lfT('执行范围','Scope'),label({run:lfT('运行工作区','Run workspace'),repositories:lfT('代码仓库','Repositories')},gate?.executionScope)],
      [lfT('是否必需','Required'),(gate?.required??!gate)?lfT('是','Yes'):lfT('否','No')],
      [lfT('失败处理','On failure'),label(RUN_EVAL_FAILURE_LABELS(),gate?.onFailure)]
    ];
    return {fields:fields.filter(([,value])=>value!=null&&value!==''),commands:gate?.commands?.join('\n')};
  }
  return {fields:fields.filter(([,value])=>value!=null&&value!=='')};
}

function runEvalRecommendation(run,rec,item){
  const action=runEvalAction(item);
  const type=action.startsWith('agent.')?'agent':action.startsWith('workflow.')?'workflow':'';
  const catalog=rec.facts?.editableCatalog;
  const node=run.workflowSnapshot?.nodes?.find(node=>node.id===item.nodeId);
  const sourceId=type==='agent'?node?.agentId:type==='workflow'?run.workflowId||run.workflowSnapshot?.id:'';
  // Match the server: a targetId that names no LOOP or role falls back to the run's own.
  const known=id=>type==='agent'?Boolean(state.data.agents?.some(agent=>agent.id===id)||catalog?.agents?.some(agent=>agent.id===id)):
    Boolean(state.data.workflows?.some(workflow=>workflow.id===id)||run.workflowSnapshot?.id===id);
  const requestedId=item.targetId?.trim()||'';
  const targetId=item.appliedTargetId||(requestedId&&(known(requestedId)||!sourceId)?requestedId:sourceId)||'';
  const workflow=run.workflowSnapshot?.id===targetId?run.workflowSnapshot:null;
  const target=type==='agent'?state.data.agents?.find(agent=>agent.id===targetId)||catalog?.agents?.find(agent=>agent.id===targetId):
    state.data.workflows?.find(workflow=>workflow.id===targetId)||workflow;
  const name=target?.name||(type==='workflow'&&rec.facts?.workflowId===targetId?rec.facts.workflowName:'')||targetId;
  const scope=type==='agent'?lfT('角色','Role'):'LOOP';
  const projectId=run.executionContext?.projectId||rec.facts?.projectId||'';
  const usesCopy=Boolean((type==='agent'?target?.shared:target?.generic)||(target?.projectId&&target.projectId!==projectId));
  const change=runEvalChange(item,action);
  const hasChange=Boolean(change.text||change.fields?.length);
  const applied=item.status==='applied';
  const canApply=!applied&&Boolean(item.id&&targetId&&hasChange&&Object.hasOwn(RUN_EVAL_ACTION_LABELS(),action)&&
    (type!=='workflow'||item.nodeId?.trim()));
  const title=item.title?.trim();
  const actionLabel=Object.hasOwn(RUN_EVAL_ACTION_LABELS(),action)?RUN_EVAL_ACTION_LABELS()[action]:lfT('优化建议','Suggested improvement');
  const displayTitle=title&&![action,item.action?.trim().toLowerCase(),action.split('.').at(-1)].includes(title.toLowerCase())?title:actionLabel;
  return {type,targetId,name,scope,usesCopy,change,hasChange,applied,canApply,title:displayTitle};
}

function runEvalRecHTML(run,rec,item,index){
  const info=runEvalRecommendation(run,rec,item);
  const applying=runEvalApplying.get(run.id);
  const nodeName=runEvalNodeName(run,rec,item.nodeId);
  const badge=info.applied?runEvalBadge('success',lfT('已回写','Applied'),'check'):
    item.applyError?runEvalBadge('error',lfT('回写失败','Apply failed')):
    info.canApply?runEvalBadge('accent',lfT('可回写','Can apply')):runEvalBadge('neutral',lfT('仅供参考','For reference only'));
  const {fields,text,commands}=info.change;
  return `<li class="run-eval-row" data-eval-recommendation="${escapeHTML(item.id||'')}">
    <div class="run-eval-row-head"><b data-i18n-data>${escapeHTML(info.title)}</b>${badge}</div>
    ${info.name||nodeName?`<div class="run-eval-target">
      ${info.type&&info.name?`<span>${info.scope}</span> <b data-i18n-data>${escapeHTML(info.name)}</b>`:''}
      ${nodeName?`<span class="run-eval-node" title="${escapeHTML(item.nodeId)}" data-i18n-data>${escapeHTML(nodeName)}</span>`:''}
    </div>`:''}
    ${item.rationale?`<p data-i18n-skip>${escapeHTML(item.rationale)}</p>`:''}
    ${item.applyError?`<p class="run-eval-apply-error" role="alert" data-i18n-data>${escapeHTML(item.applyError)}</p>`:''}
    <div class="run-eval-row-actions">
      ${info.hasChange?`<details class="run-eval-disclosure" data-eval-detail="recommendation-${index}">
        <summary>${runIconSlot('chevron-right',13)}<span>${info.canApply?lfT('查看并应用','View and apply'):lfT('查看改动','View changes')}</span></summary>
        <div class="run-eval-patch">
          ${fields?.length?`<dl>${fields.map(([label,value])=>`<div><dt>${label}</dt><dd>${escapeHTML(value)}</dd></div>`).join('')}</dl>`:''}
          ${text?`<pre>${escapeHTML(text)}</pre>`:''}
          ${commands?`<div class="run-eval-patch-label">${lfT('执行命令','Commands to run')}</div><pre>${escapeHTML(commands)}</pre>`:''}
          ${info.canApply?`<div class="run-eval-patch-actions">
            ${info.usesCopy?`<span>${lfT('将写入当前项目的评测副本','Will be written to this project’s evaluation copy')}</span>`:''}
            <button type="button" class="button primary small" data-apply-eval="${escapeHTML(item.id)}" ${applying?'disabled':''}>${applying===item.id?lfT('正在回写…','Applying…'):lfT('应用建议','Apply suggestion')}</button>
          </div>`:''}
        </div>
      </details>`:''}
      ${info.applied&&info.type&&info.targetId?`<button type="button" class="button ghost small" data-open-eval-target="${info.type}" data-open-eval-id="${escapeHTML(info.targetId)}">${info.type==='agent'?lfT('打开角色','Open role'):lfT('打开 LOOP','Open LOOP')}${runIconSlot('arrow-right',13)}</button>`:''}
    </div>
  </li>`;
}
function bindRunEvalPane(run,host){
  const pane=host.querySelector('[data-run-pane="eval"]');
  hydrateRunIcons(pane);
  bindRunEvalModelPicker(pane?.querySelector('#runEvalModelPicker'),run.id);
  host.querySelectorAll('[data-run-eval]').forEach(button=>button.onclick=()=>{
    if(state.selectedRun!==run.id)return;
    state.runDetailTab='eval';
    host.querySelectorAll('[data-run-tab]').forEach(tab=>tab.classList.toggle('active',tab.dataset.runTab==='eval'));
    host.querySelectorAll('[data-run-pane]').forEach(tabPane=>tabPane.hidden=tabPane.dataset.runPane!=='eval');
    startRunEval(run);
  });
  pane?.querySelectorAll('[data-start-run-eval]').forEach(button=>button.onclick=()=>startRunEval(run));
  pane?.querySelectorAll('[data-apply-eval]').forEach(button=>button.onclick=()=>applyRunEvalRec(run,button.dataset.applyEval));
  pane?.querySelectorAll('[data-open-eval-target]').forEach(button=>button.onclick=()=>openRunEvalTarget(button.dataset.openEvalTarget,button.dataset.openEvalId));
  const reconnect=pane?.querySelector('[data-reconnect-run-eval]');
  if(reconnect)reconnect.onclick=()=>loadRunEval(run.id);
}

function bindRunEvalModelPicker(host,runId){
  window.AgentFlowAssistantModels?.bindFeaturePicker(host,{
    model:runEvalModelChoice?.runId===runId?runEvalModelChoice.model:'',
    legacyModel:localStorage.getItem('agentflow.runEvalModel'),
    onChange:model=>{runEvalModelChoice={runId,model}}
  });
}

function runEvalIsCurrent(runId){
  return state.selectedRun===runId&&state.activeRun?.id===runId;
}

function paintRunEvalPane(runId){
  if(!runEvalIsCurrent(runId))return;
  const host=$('#runDetail');
  const pane=host?.querySelector('[data-run-pane="eval"]');
  if(!pane)return;
  const previous=pane.querySelector('[data-eval-record]');
  const sameRecord=previous&&previous.dataset.evalRecord===state.runEval?.id;
  const openDetails=new Set(sameRecord?[...previous.querySelectorAll('details[open]')].map(detail=>detail.dataset.evalDetail):[]);
  const focusDetail=sameRecord&&pane.contains(document.activeElement)?document.activeElement.closest('[data-eval-detail]')?.dataset.evalDetail:null;
  pane.innerHTML=runEvalPaneHTML(state.activeRun);
  for(const detail of pane.querySelectorAll('[data-eval-detail]')){
    if(openDetails.has(detail.dataset.evalDetail))detail.open=true;
    if(detail.dataset.evalDetail===focusDetail)detail.querySelector('summary')?.focus({preventScroll:true});
  }
  bindRunEvalPane(state.activeRun,host);
}

async function loadRunEval(runId,background=false){
  if(!runEvalIsCurrent(runId)||runEvalSubmitting.has(runId))return;
  const previous=state.runEval;
  try{
    const rec=await api(`/api/runs/${encodeURIComponent(runId)}/eval`,{silent:true});
    if(!runEvalIsCurrent(runId)||runEvalSubmitting.has(runId)||
      (state.runEval?.runId===runId&&state.runEval!==previous))return;
    state.runEval={...rec,runId};
    if(rec?.status==='running')attachRunEvalStream(runId,rec.id);
    else if(runEvalStream?.runId===runId)stopRunEvalStream();
    if(!background)paintRunEvalPane(runId);
  }catch(e){
    if(!background&&runEvalIsCurrent(runId))toast(e.message,'err');
  }
}

async function startRunEval(run){
  if(!['succeeded','failed','cancelled'].includes(run.status))return toast(lfT('请等 LOOP 跑完后再评测','Wait for the LOOP to finish before evaluating'));
  let picker=$('#runEvalModelPicker');
  await picker?.modelPickerReady;
  if(picker&&!picker.isConnected&&runEvalIsCurrent(run.id)){
    // Loading the last evaluation can replace the picker while its catalog is loading.
    picker=$('#runEvalModelPicker');
    await picker?.modelPickerReady;
  }
  if(!picker?.isConnected||!runEvalIsCurrent(run.id)||runEvalSubmitting.has(run.id)||
    runEvalApplying.has(run.id)||(state.runEval?.runId===run.id&&state.runEval.status==='running'))return;
  const model=picker.querySelector('[data-feature-model]')?.value;
  if(!model)return toast(lfT('暂无可选模型，请检查个人配置中的执行器','No models are available. Check the executors in your personal settings.'));
  runEvalModelChoice={runId:run.id,model};
  runEvalSubmitting.add(run.id);
  paintRunEvalPane(run.id);
  let failed=false;
  try{
    const rec=await api(`/api/runs/${encodeURIComponent(run.id)}/eval`,{method:'POST',body:JSON.stringify({model})});
    if(!runEvalIsCurrent(run.id))return;
    state.runEval={...rec,runId:run.id};
    attachRunEvalStream(run.id,rec.id);
  }catch(e){
    failed=true;
    if(runEvalIsCurrent(run.id))toast(e.message,'err');
  }finally{
    runEvalSubmitting.delete(run.id);
    paintRunEvalPane(run.id);
  }
  // Another tab or API replica may already be evaluating this run.
  if(failed)await loadRunEval(run.id);
}

function stopRunEvalStream(){
  runEvalStream?.source.close();
  runEvalStream=null;
}

function paintRunEvalProgress(stream){
  if(!runEvalIsCurrent(stream.runId))return;
  const progress=$('#runDetail')?.querySelector('[data-run-eval-progress]');
  if(!progress)return;
  progress.querySelector('.run-eval-steps').innerHTML=runEvalStepsHTML(stream.stage);
  const status=progress.querySelector('[role="status"]');
  const message=runEvalProgressMessage(stream,false);
  if(status.textContent!==message)status.textContent=message;
  progress.querySelector('[data-reconnect-run-eval]').hidden=stream.source.readyState!==2;
  hydrateRunIcons(progress);
}

function attachRunEvalStream(runId,evalId){
  if(runEvalStream?.runId===runId&&runEvalStream.evalId===evalId&&runEvalStream.source.readyState!==2)return;
  stopRunEvalStream();
  const source=new EventSource(`/api/runs/${encodeURIComponent(runId)}/eval/stream`);
  const stream={runId,evalId,source,stage:0,reconnecting:false};
  runEvalStream=stream;
  const current=()=>runEvalStream===stream&&runEvalIsCurrent(runId)&&state.runEval?.id===evalId;
  const finish=rec=>{
    if(!current())return;
    stopRunEvalStream();
    state.runEval={...rec,runId};
    paintRunEvalPane(runId);
  };
  source.addEventListener('thought',event=>{
    if(!current())return;
    let payload;
    try{payload=JSON.parse(event.data)}catch{return}
    const stage=RUN_EVAL_STAGES().findIndex(step=>step.id===payload?.stage);
    if(stage<=stream.stage)return;
    stream.stage=stage;
    paintRunEvalProgress(stream);
  });
  source.addEventListener('open',()=>{
    if(!current()||!stream.reconnecting)return;
    stream.reconnecting=false;
    paintRunEvalProgress(stream);
  });
  source.addEventListener('done',event=>{
    if(!current())return;
    let rec;
    try{rec=JSON.parse(event.data)}catch{}
    if(rec?.id!==evalId){
      stopRunEvalStream();
      loadRunEval(runId);
      return;
    }
    if(rec.status==='running'){
      // Another API instance can return the persisted record without owning
      // the evaluation job. EventSource will reconnect for progress.
      stream.reconnecting=true;
      paintRunEvalProgress(stream);
      return;
    }
    finish(rec);
  });
  source.addEventListener('error',event=>{
    if(!current())return;
    if(event.data){
      let error;
      try{error=JSON.parse(event.data)?.error}catch{}
      finish({...state.runEval,status:'failed',error});
      return;
    }
    stream.reconnecting=true;
    paintRunEvalProgress(stream);
  });
}

async function applyRunEvalRec(run,recId){
  const rec=state.runEval;
  if(!runEvalIsCurrent(run.id)||rec?.runId!==run.id||rec.status!=='succeeded'||
    runEvalApplying.has(run.id)||runEvalSubmitting.has(run.id))return;
  const recommendation=rec.result?.recommendations?.find(item=>item.id===recId);
  if(!recommendation)return;
  const info=runEvalRecommendation(run,rec,recommendation);
  if(!info.canApply)return;
  runEvalApplying.set(run.id,recId);
  let writing=false,applied=false;
  try{
    const destination=`${info.scope} · ${info.name}`;
    const copyNote=info.usesCopy?lfT('\n将写入当前项目的评测副本','\nWill be written to this project’s evaluation copy'):'';
    if(!await afConfirm({title:lfT('应用评测建议','Apply evaluation suggestion'),message:lfT(`将建议写入以下目标？\n${destination}${copyNote}`,`Write the suggestion to the following target?\n${destination}${copyNote}`),confirmText:lfT('确认回写','Confirm apply')}))return;
    if(!runEvalIsCurrent(run.id)||state.runEval?.id!==rec.id)return;
    writing=true;
    paintRunEvalPane(run.id);
    const updated=await api(`/api/runs/${encodeURIComponent(run.id)}/eval/apply`,{
      method:'POST',body:JSON.stringify({evalId:rec.id,recommendationIds:[recId]})
    });
    if(runEvalIsCurrent(run.id)&&state.runEval?.id===rec.id)state.runEval={...updated,runId:run.id};
    const outcome=updated.result?.recommendations?.find(item=>item.id===recId);
    applied=outcome?.status==='applied';
    if(applied)toast(lfT('建议已回写','Suggestion applied'),'ok');
    else if(!outcome?.applyError)toast(lfT('回写未完成，请刷新评测结果后重试。','The apply did not complete. Refresh the evaluation result and try again.'),'err');
  }catch(e){
    toast(e.message,'err');
  }finally{
    runEvalApplying.delete(run.id);
    if(writing)paintRunEvalPane(run.id);
  }
  if(!applied)return;
  const [workflows,agents]=await Promise.allSettled([api('/api/workflows',{silent:true}),api('/api/agents',{silent:true})]);
  if(workflows.status==='fulfilled')state.data.workflows=workflows.value;
  if(agents.status==='fulfilled')state.data.agents=agents.value;
  paintRunEvalPane(run.id);
}

function openRunEvalTarget(target,id){
  if(target==='agent'){
    const agent=(state.data.agents||[]).find(agent=>agent.id===id);
    if(!agent)return toast(lfT('暂时无法打开回写后的角色，请刷新后再试。','Cannot open the updated role right now. Refresh and try again.'),'err');
    state.selectedAgent=id;
    switchView('agents');
    if(typeof openAgentWizard==='function')openAgentWizard(agent);
    return;
  }
  const workflow=(state.data.workflows||[]).find(workflow=>workflow.id===id);
  if(!workflow)return toast(lfT('暂时无法打开回写后的 LOOP，请刷新后再试。','Cannot open the updated LOOP right now. Refresh and try again.'),'err');
  state.workflow=clone(workflow);
  state.selectedNode=null;
  switchView('flow');
  renderAll();
}

let artifactPreviewRequest;
function bindArtifactPreview(){
  const modal=$('#artifactModal');
  modal.querySelector('.artifact-close').onclick=()=>modal.close();
  modal.addEventListener('close',()=>{
    if(modal.open)return;
    artifactPreviewRequest?.abort();
    $('#artifactToastContainer').replaceChildren();
  });
  modal.addEventListener('pointerdown',e=>{
    if(e.target!==modal)return;
    const box=modal.getBoundingClientRect();
    if(e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)modal.close();
  });
  modal.addEventListener('keydown',e=>{
    if(e.key!=='Tab')return;
    const items=afDialogFocusables(modal);
    const first=items[0],last=items.at(-1);
    if(!first||document.activeElement!==(e.shiftKey?first:last))return;
    e.preventDefault();
    (e.shiftKey?last:first).focus();
  });
}
function openArtifactPreview({title,icon,details,url,action,download=false,loading,opener}){
  const modal=$('#artifactModal');
  artifactPreviewRequest?.abort();
  artifactPreviewRequest=new AbortController();
  $('#artifactPreviewHeading').innerHTML=`
    <div class="artifact-preview-head-left">
      <span class="artifact-preview-icon" aria-hidden="true">${escapeHTML(icon)}</span>
      <div class="artifact-preview-titles">
        <h2 id="artifactPreviewTitle">${escapeHTML(title)}</h2>
        <div class="artifact-preview-sub">${details.map(part=>`<span>${escapeHTML(part)}</span>`).join('<span>·</span>')}</div>
      </div>
    </div>
    <div class="artifact-preview-head-actions">
      ${url?`<a class="button ghost small" href="${escapeHTML(url)}" ${download?'download':'target="_blank" rel="noopener noreferrer"'}>${escapeHTML(action)}</a>`:''}
    </div>`;
  $('#artifactPreview').innerHTML=`<div class="artifact-loading" role="status">${escapeHTML(loading)}</div>`;
  if(!modal.open){
    if(opener?.isConnected)opener.focus({preventScroll:true});
    modal.showModal();
  }else modal.querySelector('.artifact-close').focus();
  return artifactPreviewRequest.signal;
}
async function previewReviewDiff(runId,opener){
  const host=$('#artifactPreview');
  const signal=openArtifactPreview({
    title:lfT('已提交的代码变更','Committed code changes'),icon:'±',
    details:[lfT('与本次运行记录的仓库基准对比','Compared with the recorded baseline for each repository')],
    loading:lfT('正在读取代码变更…','Loading code changes…'),opener,
  });
  try{
    const sections=await api(`/api/runs/${encodeURIComponent(runId)}/workspace/diff?base=recorded`,{silent:true,signal});
    if(signal.aborted)return;
    if(!Array.isArray(sections))throw new Error(lfT('执行机器未返回基准对比，请确认 Runner 版本。','No baseline comparison was returned. Check the Runner version.'));
    const problemText={
      checkout_unavailable:lfT('当前工作区没有可读取的仓库。','The checkout is unavailable in this workspace.'),
      baseline_unavailable:lfT('本次运行没有可读取的仓库基准。','No recorded Git baseline is available.'),
      diff_unavailable:lfT('无法读取 Git 差异。','Git could not read the diff.'),
    };
    host.innerHTML=`<div class="artifact-body">${sections.map(section=>`<section class="artifact-review-diff">
      <h3 data-i18n-data>${escapeHTML(section.repository||lfT('仓库','Repository'))}</h3>
      ${section.diff?`<pre class="artifact-content" data-i18n-data>${escapeHTML(section.diff)}</pre>`:''}
      ${section.problem||section.truncated||!section.diff?`<p data-i18n-data>${escapeHTML(section.truncated?lfT('变更超过预览大小上限。','Changes exceed the preview size limit.'):Object.hasOwn(problemText,section.problem)?problemText[section.problem]:lfT('没有已提交的代码变更。','There are no committed code changes.'))}</p>`:''}
    </section>`).join('')||`<p class="artifact-loading" data-i18n-data>${lfT('这次运行未绑定仓库。','This run has no linked repository.')}</p>`}</div>`;
  }catch(error){
    if(!signal.aborted)host.innerHTML=`<p class="artifact-loading" role="alert" data-i18n-data>${escapeHTML(error.message)}</p>`;
  }
}
/** The in-page preview reads and renders the whole body, so artifacts over 5 MiB are download-only. */
const ARTIFACT_PREVIEW_MAX_BYTES=5*1024*1024;
function artifactHasBinaryType(artifact){
  const type=String(artifact?.mediaType||'').split(';')[0].trim().toLowerCase();
  return (type.startsWith('image/')&&type!=='image/svg+xml')||type.startsWith('audio/')||type.startsWith('video/')||
    ['application/octet-stream','application/pdf','application/zip','application/x-zip-compressed',
      'application/gzip','application/x-gzip','application/x-tar','application/x-7z-compressed'].includes(type);
}
/** Artifacts without a declared type are registered as Markdown, so binary is judged from the body: it contains NUL, or starts with many undecodable characters. */
function artifactLooksBinary(content){
  if(content.includes('\u0000'))return true;
  const head=content.slice(0,65536);
  return (head.match(/\uFFFD/g)||[]).length>head.length*0.1;
}
function artifactDownloadName(artifact){
  return String(artifact?.path||'').split('/').pop()||artifact?.name||'artifact.txt';
}
/** Download the raw bytes through the artifact URL so binary files never go through text decoding. */
function downloadArtifactFile(url,artifact){
  const a=document.createElement('a');
  a.href=url;
  a.download=artifactDownloadName(artifact);
  document.body.appendChild(a);
  a.click();
  a.remove();
}
async function previewArtifact(run,artifactId,opener){
  const artifact=(run.artifacts||[]).find(a=>a.id===artifactId);
  if(!artifact)return;
  const host=$('#artifactPreview');
  const url=`/api/runs/${encodeURIComponent(run.id)}/artifacts/${encodeURIComponent(artifactId)}`;
  const isHTML=String(artifact.mediaType||'').split(';')[0].trim().toLowerCase()==='text/html'||/\.html?$/i.test(artifact.path||artifact.name||'');
  const signal=openArtifactPreview({
    title:artifactDeliveryName(artifact),icon:isHTML?'HTML':isMarkdownArtifact(artifact)?'MD':'{}',
    details:[artifact.path,artifact.attempt?lfT(`第 ${artifact.attempt} 次执行`,`Attempt ${artifact.attempt}`):''].filter(Boolean),
    url,action:isHTML?lfT('下载 HTML','Download HTML'):lfT('在新窗口打开 ↗','Open in new window ↗'),download:isHTML,loading:lfT('正在加载交付物…','Loading the deliverable…'),opener,
  });
  try{
    const renderDownloadOnly=reason=>{
      const sizeKB=Math.max(1,Math.ceil((artifact.size||0)/1024));
      const size=sizeKB>=1024?`${(sizeKB/1024).toFixed(1)} MB`:`${sizeKB} KB`;
      host.innerHTML=`
        <div class="artifact-preview-toolbar">
          <div class="artifact-toolbar-left">
            <div class="artifact-evidence-badges">
              <span>SHA-256: <code>${escapeHTML((artifact.sha256||'—').slice(0, 16))}…</code></span>
              <span>${size}</span>
            </div>
          </div>
          <div class="artifact-toolbar-right">
            <button type="button" class="button ghost small" data-download-artifact>${lfT('⬇ 下载文件','⬇ Download file')}</button>
          </div>
        </div>
        <div class="empty-properties"><b>${lfT('此文件不在页面内预览','This file cannot be previewed in the page')}</b><p>${escapeHTML(reason)}</p></div>`;
      host.querySelector('[data-download-artifact]').onclick=()=>downloadArtifactFile(url,artifact);
    };
    if((artifact.size||0)>ARTIFACT_PREVIEW_MAX_BYTES){renderDownloadOnly(lfT('文件超过 5 MiB，请下载后查看。','The file is over 5 MiB. Download it to view it.'));return}
    if(artifactHasBinaryType(artifact)){renderDownloadOnly(lfT('此类型请下载后查看。','Download this file type to view it.'));return}
    const res=await fetch(url,{signal});
    if(!res.ok){
      const details=res.headers?.get('content-type')?.includes('application/json')?await res.json().catch(()=>null):null;
      const reason=({
        401:lfT('登录已失效，请重新登录后重试。','Sign in again, then retry.'),
        403:lfT('当前账号没有查看这个交付物的权限。','Your account does not have permission to view the deliverable.'),
        404:lfT('找不到这个交付物，请刷新运行记录。','The deliverable could not be found. Refresh the run record.')
      })[res.status];
      throw new Error(String(details?.error||reason||`HTTP ${res.status}`));
    }
    const content=await res.text();
    if(signal.aborted)return;
    if(artifactLooksBinary(content)){renderDownloadOnly(lfT('无法按文本显示，请下载后查看。','It cannot be shown as text. Download it to view it.'));return}
    const isMd=!isHTML&&isMarkdownArtifact(artifact, content);
    const artReads=artifactKnowledgeReads(run, artifact);
    const artSummary=artReads.length?summarizeRunKnowledgeReads(artReads,[],[{name:artifact.name,path:artifact.path,content}],{scopeToTexts:true}):null;
    $('#artifactPreviewHeading .artifact-preview-icon').textContent=isHTML?'HTML':isMd?'MD':'{}';
    let viewMode=isMd||isHTML?'preview':'source';

    function renderModal(){
      const previewHTML=isHTML
        ? `<iframe class="artifact-html-preview" data-artifact-html title="${lfT('HTML 交付物预览','HTML deliverable preview')}" sandbox="allow-scripts" src="/chatbot/preview.html"></iframe>`
        : `<div class="markdown-body">${artReads.length?renderMarkdownWithKnowledgeCitations(content,artSummary,true):renderMarkdown(content)}</div>${artReads.length?artifactKnowledgeFooterHTML(artReads,artSummary):''}`;
      host.innerHTML=`
        <div class="artifact-preview-toolbar">
          <div class="artifact-toolbar-left">
            ${isMd||isHTML ? `
              <div class="artifact-view-mode">
                <button type="button" class="artifact-mode-btn ${viewMode==='preview'?'active':''}" data-mode="preview">${lfT('📖 渲染预览','📖 Rendered preview')}</button>
                <button type="button" class="artifact-mode-btn ${viewMode==='source'?'active':''}" data-mode="source">${lfT('📄 源码','📄 Source')}</button>
              </div>
            ` : ''}
            <div class="artifact-evidence-badges">
              <span>SHA-256: <code>${escapeHTML((artifact.sha256||'—').slice(0, 16))}…</code></span>
              <span>${Math.max(1, Math.ceil((artifact.size||0)/1024))} KB</span>
            </div>
          </div>
          <div class="artifact-toolbar-right">
            <button type="button" class="button ghost small" data-copy-artifact>${lfT('📋 复制内容','📋 Copy content')}</button>
            <button type="button" class="button ghost small" data-download-artifact>${lfT('⬇ 下载文件','⬇ Download file')}</button>
          </div>
        </div>
        <div class="artifact-body">
          ${viewMode==='preview' ? previewHTML : `<pre class="artifact-content" data-i18n-data>${escapeHTML(content)}</pre>`}
        </div>
      `;

      bindKnowledgeCiteInteractions(host);
      const frame=host.querySelector('[data-artifact-html]');
      if(frame){
        frame.addEventListener('load',()=>frame.contentWindow?.postMessage({type:'agentflow-html-preview',source:content},'*'),{once:true});
        bindDesignReference(frame,host.querySelector('.artifact-toolbar-right'));
      }

      host.querySelectorAll('.artifact-mode-btn').forEach(btn=>{
        btn.onclick=()=>{
          viewMode=btn.dataset.mode;
          renderModal();
          host.querySelector('.artifact-mode-btn.active').focus();
        };
      });

      host.querySelector('[data-copy-artifact]').onclick=()=>copyText(viewMode==='preview'&&isMd&&artReads.length?formatRunTextForCopy(content,artSummary,true):content, lfT('产物内容已复制到剪贴板','Artifact content copied to the clipboard'));
      host.querySelector('[data-download-artifact]').onclick=()=>downloadArtifactFile(url,artifact);

      host.querySelectorAll('.md-code-copy').forEach(b=>{
        b.onclick=()=>{
          const codeText=b.closest('.md-code-block')?.querySelector('pre code')?.textContent||'';
          copyText(codeText, lfT('代码片段已复制','Code snippet copied'));
        };
      });
    }

    renderModal();
  }catch(e){
    if(signal.aborted)return;
    host.innerHTML=`<div class="empty-properties"><b>${lfT('交付物加载失败','Could not load deliverable')}</b><p>${escapeHTML(e.message)}</p><button type="button" class="button ghost small" data-retry-artifact>${lfT('重试','Retry')}</button></div>`;
    host.querySelector('[data-retry-artifact]').onclick=()=>previewArtifact(run,artifactId,opener);
  }
}
async function runAction(id,action,body){
  if(action!=='cancel'&&queuedRunActionBlocked(id))return;
  try{
    if(action==='retry'||action==='resume')await requestRunActivation(id,action,body);
    else await api(`/api/runs/${encodeURIComponent(id)}/${action}`,{method:'POST',body:JSON.stringify(body)});
    const run=await syncRunControlState(id);
    await refreshRuns(true);
    toast(action==='cancel'?runCancelToast(run):runControlToast(run,action==='approve'?lfT('已批准，流程继续','Approved. The flow continues.'):action==='reject'?lfT('已打回，开始返工','Sent back. Rework started.'):lfT('已从中断处继续','Resumed from where it stopped')));
  }catch(e){toast(e.message)}
}
async function loadRunMachineMetadata(r){
  const ec=r.executionContext||{};
  if(ec.executionMode!=='runner'&&ec.executionPool!=='project-auto')return;
  // Unlike refreshRunners, this read-only lookup does not create a binding code.
  try{
    const query=ec.projectId?`projectId=${encodeURIComponent(ec.projectId)}`:'mine=1';
    const runners=await api('/api/runners?'+query,{silent:true});
    if(state.selectedRun===r.id)state.runMachineMetadata={runId:r.id,runners:runners||[]};
  }catch{} // Machine metadata must not prevent displaying the run.
}
function runExecutionChipHTML(r){
  const ec=r.executionContext||{};
  const auto=ec.executionPool==='project-auto',cloudPool=ec.executionPool==='cloud';
  const id=ec.executionRunnerId||'';
  const metadata=state.runMachineMetadata;
  const list=metadata&&metadata.runId===r.id?metadata.runners:state.runners||[];
  const machine=list.find(m=>m.id===id);
  const personal=r.concurrencyExempt===true||Number(machine?.ownerUserId)>0;
  const machineName=machine?.name||id||lfT('机器未记录','Machine unrecorded');
  const machineLimit=Number(machine?.runLimit)||0;
  const limitLabel=personal&&machineLimit>0?lfT(`本机最多 ${machineLimit} 条`,`Machine limit ${machineLimit}`):'';
  let label;
  if(auto&&!ec.executionMode&&!id){
    label=r.status==='queued'?lfT('自动分配 · 等待可用机器','Automatic · Waiting for a machine'):lfT('自动分配 · 尚未分配','Automatic · Unassigned');
  }else if(cloudPool&&!id){
    label=lfT('平台执行池 · 等待机器','Platform machine pool · Waiting for a machine');
  }else if(id||ec.executionMode==='runner'){
    const location=cloudPool?lfT('平台执行池','Platform machine pool'):personal?lfT('自托管 Runner','Self-hosted Runner'):lfT('执行机器（Runner）','Runner machine');
    label=[auto?lfT('自动分配','Automatic'):'',location,machineName,limitLabel].filter(Boolean).join(' · ');
  }else if(ec.executionMode==='cloud'){
    label=[auto?lfT('自动分配','Automatic'):'',lfT('平台服务端执行','Runs on the platform server')].filter(Boolean).join(' · ');
  }else{
    if(r.status==='queued')return '';
    label=lfT('执行位置未记录','Execution location unrecorded');
  }
  const sandbox=runSandboxDetails(r);
  const sandboxLabel=sandbox.id==='—'?lfT('沙箱未记录','Sandbox unrecorded'):lfT(`沙箱 ${sandbox.id}`,`Sandbox ${sandbox.id}`);
  return `<span class="run-meta-chip" data-run-execution-chip title="${escapeHTML([id,sandbox.title].filter(Boolean).join(' · '))}" data-i18n-data>${escapeHTML(`${label} · ${sandboxLabel}`)}</span>`;
}
function queuedRunCalloutHTML(r){
  const ec=r.executionContext||{};
  let queue=lfT('平台所有项目共用名额，默认 10 条，平台管理员可调整。','All projects on the platform share the slots (10 by default); a platform admin can change this.');
  if(ec.executionPool==='project-auto'&&!ec.executionMode)queue=lfT('系统会选择兼容且有空余名额的执行机器。','The system picks a compatible runner with a free slot.');
  else if(r.concurrencyExempt)queue=lfT('此机器的所有共享项目共用本机名额。','All projects sharing this machine share its slots.');
  return `<div class="approval-callout queued-run-callout"><b>${lfT('排队中，获得运行名额后自动启动','Queued; it starts automatically once it gets a run slot')}</b><p>${queue}${lfT('',' ')}${lfT('失败、暂停、待确认的 LOOP 默认空闲 1 小时后归档并释放名额。排队期间可以取消运行。','Failed, paused, or awaiting-review LOOPs are archived after 1 hour idle by default, which releases their slot. You can cancel the run while it is queued.')}</p></div>`;
}
async function deleteRun(id){
  if(!id)return;
  if(queuedRunActionBlocked(id))return;
  if(!(await afConfirm({title:lfT('删除运行记录','Delete run record'),message:lfT('确定删除这条运行记录？其节点状态、日志、产物以及对应执行工作区和沙箱会一并清理，且不可恢复。','Delete this run record? Its step status, logs, artifacts, and the matching execution workspace and sandbox are cleaned up too, and this cannot be undone.'),danger:true,confirmText:lfT('确定删除','Delete')})))return;
  try{
    await api(`/api/runs/${encodeURIComponent(id)}`,{method:'DELETE'});
    toast(lfT('运行记录已删除','Run record deleted'));
    if(state.selectedRun===id){state.selectedRun=null;state.activeRun=null;showRunList()}
    // Deleting a Run also changes the execution state of its Task/Issue.  Pull
    // all three collections so the issue list and an open LOOP pane cannot keep
    // rendering the deleted run as “Starting”.
    await Promise.all([refreshRuns(),refreshIssues()]);
  }catch(e){toast(e.message,'err')}
}
