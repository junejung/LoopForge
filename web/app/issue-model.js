// Shared stage label: producers and the matchers that compare against it read the same value.
const STAGE_DELIVERED=lfT('交付闭环','Delivered');
function issueCanClose(issue){
  return issue?.closureAllowed===true&&!issueClarifying(issue.id);
}
function issueCanDelete(issue){
  return issue?.deletionAllowed===true&&!issueClarifying(issue.id);
}
function issueDeletionBlock(issue){
  if(issueClarifying(issue?.id))return{code:'clarifying',reason:lfT('正在澄清，请先停止澄清后再删除','Clarification is in progress. Stop it before deleting.')};
  if(issueCanDelete(issue))return null;
  return issue?.deletionBlock?.reason?issue.deletionBlock:{code:'unknown',reason:lfT('暂时无法确认删除条件，请刷新后重试','Unable to confirm whether this can be deleted. Refresh and try again.')};
}
function issueDeletePath(id,force){
  return `/api/issues/${encodeURIComponent(id)}${force?'?force=true':''}`;
}
function issueDeletionWarning(force,external){
  return lfT(`需求、评论和澄清记录将被删除。${force?'关联的任务、运行记录、日志、产物和执行工作区将一并清理。':''}删除后无法恢复。${external?'外部原单会保留，后续同步可能重新导入。':''}`,`The requirement, its comments and clarification records will be deleted.${force?' Related tasks, run records, logs, artifacts and execution workspaces will be cleaned up too.':''} This cannot be undone.${external?' The original external item is kept, and a later sync may import it again.':''}`);
}
function issueDeletionContextHTML(issue,{menu=false}={}){
  const block=issueDeletionBlock(issue);
  if(!block)return '';
  const label=block.code==='clarifying'?lfT('查看澄清','View clarification'):block.runId?lfT('查看相关运行','View related run'):block.code==='active'||block.code==='succeeded'?lfT('查看任务与记录','View tasks and records'):lfT('查看需求详情','View requirement details');
  return `<button type="button" class="${menu?'issue-popover-item':'button ghost small'}" data-issue-deletion-context="${escapeHTML(issue.id)}" aria-label="${escapeHTML(`${label}：${issue.title||issue.id}，${block.reason}`)}">${menu?huiIcon('arrow-right','popover-icon'):''}${label}</button>`;
}
function issueDeleteControlHTML(issue,{menu=false}={}){
  const block=issueDeletionBlock(issue),cls=menu?'issue-popover-item':'button ghost small';
  const reasonId=`issue-delete-reason-${menu?'menu':'detail'}-${issue.id}`;
  const label=!block&&issue.deletionRequiresForce?lfT('强制删除','Force delete'):lfT('删除需求','Delete requirement');
  const button=`<button type="button" class="${cls}${block?'':' danger'}" ${menu?'data-action="delete"':`data-delete-issue="${escapeHTML(issue.id)}"`}${block?` disabled aria-describedby="${escapeHTML(reasonId)}"`:''}>${menu?huiIcon('trash','popover-icon'):''}${label}</button>`;
  if(!block)return button;
  return `<div class="issue-delete-control">${button}<p class="issue-delete-reason" id="${escapeHTML(reasonId)}">${escapeHTML(block.reason)}</p>${issueDeletionContextHTML(issue,{menu})}</div>`;
}
function bindIssueDeletionContext(root){
  root.querySelectorAll('[data-issue-deletion-context]').forEach(button=>button.onclick=e=>{
    e.stopPropagation();
    const id=button.dataset.issueDeletionContext;
    const detailIssue=state.issueDetailData?.issue?.id===id?state.issueDetailData.issue:null;
    const issue=(root.id==='issueDetailBody'?detailIssue:null)||(state.data.issues||[]).find(i=>i.id===id)||detailIssue;
    if(!issue)return;
    const block=issueDeletionBlock(issue);
    if(!block)return;
    hideIssueActionMenu();
    if(block.runId){closeIssueDrawer();openRunFromId(block.runId,{forceRuns:true})}
    else openIssueDetail(id,block.code==='clarifying'?'clarify':block.code==='active'||block.code==='succeeded'?'activity':'overview');
  });
}
const issueStatuses=[['backlog','Backlog'],['todo','Todo'],['in_progress','In progress'],['in_review','In review'],['done','Done'],['closed','Closed'],['blocked','Blocked'],['cancelled','Cancelled']];
function latestIssueTask(i){
  const tasks=(state.data.tasks||[]).filter(t=>t.issueId===i.id);
  if(tasks.length){
    tasks.sort((a,b)=>new Date(b.createdAt||0)-new Date(a.createdAt||0)||String(b.id).localeCompare(String(a.id)));
    return tasks[0];
  }
  return (state.data.tasks||[]).find(x=>x.id===i.latestTaskId)||null;
}
function latestIssueRun(i, task){
  const runs=state.data.runs||[];
  if(task){
    const hit=runs.find(x=>x.id===task.runId);
    if(hit)return hit;
  }
  // issueNumber is not unique: Gongfeng uses IID, TAPD uses per-project local numbers.
  // Matching on number steals another issue's succeeded run (e.g. gf #23 vs TAPD #23).
  const linked=runs.filter(r=>r.executionContext?.issueId===i.id&&!r.executionContext?.parentRunId);
  if(!linked.length)return null;
  linked.sort((a,b)=>new Date(b.createdAt||0)-new Date(a.createdAt||0));
  return linked[0];
}
function issueExecution(i){
  const p=(state.data.projects||[]).find(x=>x.id===i.projectId),task=latestIssueTask(i),run=latestIssueRun(i,task)||(state.issueDetailData?.run?.id&&state.issueDetailData.issue?.id===i.id?state.issueDetailData.run:null),workflowId=i.workflowId||defaultSOPForIssue(i),w=(state.data.workflows||[]).find(x=>x.id===workflowId);
  return {project:p,task,run,workflow:w}
}
const SOP_LANES=[{id:'product',label:lfT('产品','Product')},{id:'frontend',label:lfT('前端','Frontend')},{id:'backend',label:lfT('后端','Backend')},{id:'design',label:lfT('设计','Design')},{id:'repair',label:lfT('修复','Fix')}];
// i18n:zh-compat: lane names may arrive from the server or from older workflows in Chinese.
function normalizeSOPLane(raw){
  const v=String(raw||'').trim().toLowerCase();
  if(['product','产品','prd'].includes(v))return 'product';
  if(['frontend','front','前端'].includes(v))return 'frontend'; // i18n:zh-compat
  if(['backend','back','后端'].includes(v))return 'backend'; // i18n:zh-compat
  if(['design','设计','uiux'].includes(v))return 'design'; // i18n:zh-compat
  if(['repair','fix','issue','bugfix','修复','缺陷'].includes(v))return 'repair'; // i18n:zh-compat
  return 'other';
}
function inferSOPLane(wf){
  if(!wf)return 'other';
  if(wf.sopLane)return normalizeSOPLane(wf.sopLane);
  const hay=`${wf.id||''} ${wf.name||''} ${(wf.tags||[]).join(' ')}`.toLowerCase();
  // i18n:zh-compat: workflow names created before the English default are Chinese.
  if(/generic-product|产品交付|(product.+(delivery|prd))/.test(hay))return 'product';
  if(/generic-frontend|前端交付|(frontend.+delivery)/.test(hay))return 'frontend';
  if(/generic-design|设计交付|(design.+delivery)/.test(hay))return 'design';
  if(/generic-backend|后端交付|requirement-development|loopforge|需求开发|(backend.+delivery)/.test(hay))return 'backend'; // i18n:zh-compat
  if(/issue-fix|缺陷修复|(bug.?fix)/.test(hay))return 'repair'; // i18n:zh-compat
  return 'other';
}
function sopLaneLabel(lane){return ({product:lfT('产品','Product'),frontend:lfT('前端','Frontend'),backend:lfT('后端','Backend'),design:lfT('设计','Design'),repair:lfT('修复','Fix'),other:lfT('其他','Other')})[lane]||lfT('其他','Other')}
function laneStatusLabel(status){return ({not_started:lfT('未开始','Not started'),active:lfT('进行中','In progress'),waiting:lfT('待确认','Needs review'),attention:lfT('需要介入','Needs attention'),succeeded:lfT('已完成','Completed'),closed:lfT('已闭环','Closed')})[status]||status||lfT('未开始','Not started')}
function isRequirementWorkItem(issue){
  const kind=String(issue?.kind||'').toLowerCase();
  const source=String(issue?.source||'').toLowerCase();
  if(source==='gongfeng'||kind==='issue')return false;
  return kind==='requirement'||source==='tapd'||source==='local'||source==='';
}
function projectSOPBindings(project){
  const listed=(project?.sopBindings||[]).filter(b=>String(b.workflowId||'').trim());
  if(listed.length)return listed.slice().sort((a,b)=>(Number(a.order)||0)-(Number(b.order)||0));
  const wf=String(project?.workflowId||'').trim();
  return wf?[{id:'sop-default',workflowId:wf,order:1}]:[];
}
function normalizePlaybookList(books){
  const seen=new Set();
  const out=[];
  (books||[]).forEach((b,i)=>{
    const id=String(b.id||'').trim()||('pb-'+(i+1));
    if(seen.has(id))return;
    seen.add(id);
    const bindings=(b.bindings||[]).filter(x=>String(x.workflowId||'').trim()).map((x,j)=>({workflowId:x.workflowId,order:j+1,assigneeUserId:Number(x.assigneeUserId)||0,handoff:x.handoff||[],dependsOn:x.dependsOn||[]}));
    out.push({id,name:String(b.name||'').trim()||lfT('未命名套餐','Untitled bundle'),default:!!b.default,bindings});
  });
  if(out.length&&!out.some(b=>b.default))out[0].default=true;
  let found=false;
  return out.map(b=>{
    if(b.default&&!found){found=true;return b}
    return {...b,default:false};
  });
}
function projectPlaybooks(project){
  const named=normalizePlaybookList(project?.sopPlaybooks);
  if(named.length)return named;
  const legacy=projectSOPBindings(project);
  if(!legacy.length)return [];
  return [{id:'default',name:lfT('默认流程','Default LOOP'),default:true,bindings:legacy}];
}
function projectPlaybook(project,id){
  const books=projectPlaybooks(project);
  const want=String(id||'').trim();
  return books.find(b=>b.id===want)||books.find(b=>b.default)||books[0]||null;
}
function playbookNames(project,id){
  const book=arguments.length>1?projectPlaybook(project,id):projectPlaybook(project,projectPlaybooks(project).find(b=>b.default)?.id);
  return (book?.bindings||[]).map(b=>{
    const wf=(state.data.workflows||[]).find(w=>w.id===b.workflowId);
    return wf?.name||b.workflowId;
  }).filter(Boolean);
}
function materializePlaybook(draft){
  const bindings=projectSOPBindings(draft).map((b,i)=>({workflowId:b.workflowId,order:i+1,assigneeUserId:Number(b.assigneeUserId)||0}));
  draft.sopBindings=bindings;
  if(bindings.length)draft.workflowId=bindings[0].workflowId;
  return bindings;
}
// A requirement that uses no LOOP is clarified and coded in chat; once a LOOP is triggered the server clears this flag.
function issueWithoutSOP(issue){
  return String(issue?.sopMode||'').trim().toLowerCase()==='none';
}
function openIssueInChatById(issueId){
  const issue=(state.data.issues||[]).find(i=>i.id===issueId)||(state.issueDetailData?.issue?.id===issueId?state.issueDetailData.issue:null);
  if(!issue)return toast(lfT('未找到工作项','Work item not found'));
  openIssueInChat(issue);
}
function effectiveIssueSOPBindings(issue){
  const listed=(issue?.sopBindings||[]).filter(b=>String(b.workflowId||'').trim());
  if(listed.length)return listed.slice().sort((a,b)=>(Number(a.order)||0)-(Number(b.order)||0));
  const wf=String(issue?.workflowId||'').trim();
  return wf?[{id:'sop-default',workflowId:wf,order:1,assigneeUserId:issue.assigneeUserId||0}]:[];
}
function clientIssueLanes(issue){
  if(state.issueDetailData?.requirement?.issue?.id===issue.id&&Array.isArray(state.issueDetailData.requirement.lanes)){
    return state.issueDetailData.requirement.lanes;
  }
  const bindings=effectiveIssueSOPBindings(issue);
  const tasks=(state.data.tasks||[]).filter(t=>t.issueId===issue.id);
  const runs=(state.data.runs||[]).filter(r=>r.executionContext?.issueId===issue.id&&!r.executionContext?.parentRunId);
  const by={};
  const ensure=(wfId,meta)=>{
    if(!by[wfId])by[wfId]={lane:meta.lane||'other',label:meta.label||wfId,workflowId:wfId,workflowName:meta.label||wfId,status:'not_started',started:false,runCount:0,tokens:0,assigneeUserId:meta.assigneeUserId||0,bindingId:meta.bindingId||'',handoff:meta.handoff||[],order:meta.order||0,dependsOn:meta.dependsOn||[]};
    return by[wfId];
  };
  bindings.forEach((b,i)=>{
    const wf=(state.data.workflows||[]).find(w=>w.id===b.workflowId)||{id:b.workflowId,name:b.workflowId};
    const lane=ensure(b.workflowId,{lane:inferSOPLane(wf),label:wf.name||b.workflowId,assigneeUserId:b.assigneeUserId,bindingId:b.id,handoff:b.handoff,order:b.order||i+1,dependsOn:b.dependsOn});
    if(!lane.stages?.length)lane.stages=plannedSOPNodes(null,wf);
  });
  runs.forEach(run=>{
    const wf=run.workflowSnapshot?.id?run.workflowSnapshot:(state.data.workflows||[]).find(w=>w.id===run.workflowId)||{id:run.workflowId,name:run.workflowId};
    const lane=ensure(run.workflowId,{lane:inferSOPLane(wf),label:wf.name||run.workflowId});
    lane.started=true;
    lane.runCount+=1;
    lane.tokens+=(run.usage?.totalTokens||0);
    lane.workflowId=run.workflowId;
    lane.workflowName=wf.name||run.workflowId;
    lane.latestRunId=run.id;
    const nodeFailed=Object.values(run.nodes||{}).some(n=>n?.status==='failed');
    const nodeWait=Object.values(run.nodes||{}).some(n=>n?.status==='waiting_approval');
    lane.status=run.status==='queued'?'active':nodeFailed||run.status==='failed'||run.status==='cancelled'?'attention':nodeWait||run.status==='waiting'?'waiting':run.status==='succeeded'?'succeeded':['running','queued'].includes(run.status)?'active':'active';
  });
  tasks.forEach(task=>{
    if(!task.workflowId)return;
    const wf=(state.data.workflows||[]).find(w=>w.id===task.workflowId)||{id:task.workflowId};
    const lane=ensure(task.workflowId,{lane:inferSOPLane(wf),label:wf.name||task.workflowId});
    if(!lane.workflowName)lane.workflowName=wf.name||task.workflowId;
    if(!lane.started&&['queued','dispatched','running'].includes(task.status)){lane.started=true;lane.status='active'}
  });
  const out=bindings.map(b=>by[b.workflowId]).filter(Boolean);
  Object.values(by).forEach(lane=>{
    if(out.some(x=>x.workflowId===lane.workflowId))return;
    if(lane.started){lane.orphan=true;out.push(lane)}
  });
  return collapseSingleSOPLane(bindings, by, runs, out);
}
function collapseSingleSOPLane(bindings, by, runs, out){
  if(bindings.length!==1)return out;
  const startedLanes=Object.values(by).filter(l=>l.started);
  if(startedLanes.length>1)return out;
  const started=runs.filter(r=>by[r.workflowId]?.started).slice().sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))||String(b.id||'').localeCompare(String(a.id||'')));
  const latest=started.length?by[started[0].workflowId]:Object.values(by).find(l=>l.started);
  if(!latest)return out;
  const run=started[0];
  if(run?.workflowSnapshot?.name){
    latest.workflowName=run.workflowSnapshot.name;
    latest.label=run.workflowSnapshot.name;
  }
  latest.orphan=false;
  latest.bindingId=latest.bindingId||bindings[0].id||'';
  latest.assigneeUserId=latest.assigneeUserId||bindings[0].assigneeUserId||0;
  latest.order=bindings[0].order||latest.order||1;
  if(run)latest.latestRunId=run.id;
  return [latest];
}
function issueSOPLabel(issue){
  // Conversation requirements have no LOOP; once the workspace record is cleaned up they do not fall back to the default LOOP recorded at creation.
  if(conversationWorkspaceIssue(issue))return lfT('对话工作区','Conversation workspace');
  if(issueWithoutSOP(issue))return lfT('不使用 LOOP','No LOOP');
  const lanes=clientIssueLanes(issue).filter(l=>!l.orphan);
  if(lanes.length===1){
    const name=String(lanes[0].workflowName||lanes[0].label||'').trim();
    if(name&&name!==lanes[0].workflowId)return name;
  }
  const w=(state.data.workflows||[]).find(x=>x.id===issue?.workflowId);
  return w?.name||lfT('未关联','Not linked');
}
function suggestedWorkflowForLane(lane,issue){
  const projectId=issue?.projectId||state.projectFilter;
  const workflows=state.data.workflows||[];
  const match=workflows.find(w=>!w.generic&&inferSOPLane(w)===lane&&(!w.projectId||w.projectId===projectId))||workflows.find(w=>w.generic&&inferSOPLane(w)===lane);
  return match?.id||'';
}
function issueSOPQuickAdds(issue,boundIds){
  return SOP_LANES.map(lane=>{
    const workflowId=suggestedWorkflowForLane(lane.id,issue);
    if(!workflowId||boundIds.has(workflowId))return null;
    const wf=(state.data.workflows||[]).find(w=>w.id===workflowId);
    return {lane:lane.id,label:lane.label,workflowId,name:wf?.name||lane.label};
  }).filter(Boolean);
}
function playbookStepNames(book){
  return (book?.bindings||[]).map(b=>{
    const wf=(state.data.workflows||[]).find(w=>w.id===b.workflowId);
    return wf?.name||b.workflowId;
  }).filter(Boolean);
}
function issueLaneDots(issue){
  const lanes=clientIssueLanes(issue).filter(l=>!l.orphan);
  if(lanes.length<2)return '';
  return `<span class="issue-lane-dots">${lanes.map(l=>`<i class="lane-dot ${escapeHTML(l.status||'not_started')}" title="${escapeHTML(l.label||l.workflowName||l.lane)} · ${escapeHTML(laneStatusLabel(l.status))}"></i>`).join('')}</span>`;
}
function issueOwnerSummary(i){
  const primary=issueAssigneeName(i)||lfT('未指定','Unassigned');
  const extra=[...new Set((i.sopBindings||[]).map(b=>Number(b.assigneeUserId)||0).filter(id=>id&&id!==Number(i.assigneeUserId)))];
  return extra.length?`${primary} · +${extra.length}`:primary;
}
function issueHasFailedNode(run){
  return Object.values(run?.nodes||{}).some(n=>n?.status==='failed');
}
function issueRunHealth(i){
  const {task,run}=issueExecution(i);
  if(issueExecutionBlocked(i))return'closed';
  if(issueTrackerClosed(i))return'closed';
  if(conversationWorkspaceIssue(i,run))return deliveryLocked(i)||conversationIssueStage(i).key==='closed'?'closed':'active';
  if(run&&['queued','running','waiting'].includes(run.status))return'active';
  if(isGhostRun(run))return'active';
  if(run?.status==='succeeded')return'closed';
  // A run the user cancelled ended on purpose: it can be triggered again but is not a to-do.
  if(run?.status==='cancelled')return'not_started';
  if(run?.status==='failed'||issueHasFailedNode(run))return'attention';
  if(issueClarifying(i.id))return'active';
  if(clarificationNeedsConfirm(i))return'attention';
  if(task&&['queued','dispatched','running'].includes(task.status))return'active';
  if(!task||!run)return'not_started';
  return'not_started';
}
// "Needs attention" has one meaning everywhere (dashboard card, its list, project metric and
// the issue filter): a person has to act — approve a gate, confirm a
// clarification, or recover a failed or interrupted run.
function issueNeedsMe(i){
  const key=issueCurrentStage(i).key;
  return key==='waiting'||key==='confirm'||issueRunHealth(i)==='attention'||key!=='closed'&&issueAwaitsApproval(i);
}
// Same rule as "Needs review" (approvalItems): a waiting run holds a gate even when
// a parallel node failed and the stage shows the failure instead.
function issueAwaitsApproval(i){
  const {run}=issueExecution(i);
  return run?.status==='waiting'&&run.kind!=='workspace'&&run.workflowSnapshot?.collaborationMode!=='group';
}
function issueMatchesRunFilter(i,filter){
  if(filter==='attention')return issueNeedsMe(i);
  if(filter==='active')return issueRunHealth(i)==='active'&&!issueNeedsMe(i);
  return issueRunHealth(i)===filter;
}
function issueHealthRank(i){if(issueNeedsMe(i))return 0;return ({attention:0,active:1,not_started:2,closed:3}[issueRunHealth(i)]??4)}
function currentRunNode(i){
  const {run,workflow}=issueExecution(i);if(!run||run.status==='queued')return null;
  const defs=run.workflowSnapshot?.nodes||workflow?.nodes||[];
  const entries=Object.entries(run.nodes||{});
  const hit=entries.find(([,n])=>n.status==='failed')||entries.find(([,n])=>n.status==='waiting_approval')||entries.find(([,n])=>n.status==='running');
  if(!hit)return null;
  const node=defs.find(n=>n.id===hit[0]);
  const agent=(state.data.agents||[]).find(x=>x.id===node?.agentId);
  return {id:hit[0], nodeRun:hit[1], def:node, agent};
}
function issueActor(i){
  if(issueExecution(i).run?.status==='queued')return{kind:'active',title:lfT('排队中','Queued'),sub:lfT('获得项目名额后自动启动','Starts automatically once the project has a free slot')};
  const live=currentRunNode(i);
  const bound=(state.data.agents||[]).find(x=>x.id===i.assigneeId);
  if(live?.nodeRun?.status==='waiting_approval')return{kind:'waiting',title:lfT('待你审批','Awaiting your approval'),sub:live.def?.name||lfT('人工门禁','Human gate')};
  if(live?.nodeRun?.status==='failed')return{kind:'attention',title:lfT('需要介入','Needs attention'),sub:lfT(`${live.def?.name||'当前节点'} · 门禁失败`,`${live.def?.name||'Current step'} · gate failed`)};
  if(live?.nodeRun?.status==='running')return{kind:'active',title:live.agent?.name||lfT('Agent 执行中','Agent running'),sub:live.def?.name||lfT('运行中','Running')};
  if(issueClarifying(i.id))return{kind:'active',title:lfT('澄清分析中','Analyzing clarification'),sub:lfT('关闭网页也不会中断','Keeps running if you close the page')};
  const task=latestIssueTask(i);
  if(task&&['queued','dispatched','running'].includes(task.status))return{kind:'active',title:lfT('正在启动','Starting'),sub:task.status==='queued'?lfT('排队中','Queued'):lfT('调度中','Dispatching')};
  if(issueRunHealth(i)==='attention')return{kind:'attention',title:lfT('需要介入','Needs attention'),sub:issueCurrentStage(i).hint||lfT('运行失败或已中断','Run failed or was interrupted')};
  if(bound)return{kind:'bound',title:bound.name,sub:lfT('已绑定 Agent','Agent bound')};
  if(issueWithoutSOP(i))return{kind:'idle',title:lfT('尚未开始','Not started'),sub:lfT('在对话里澄清和改代码','Clarify and change code in chat')};
  return{kind:'idle',title:lfT('尚未执行','Not run yet'),sub:lfT('触发后由 LOOP 节点 Agent 接手','A LOOP step agent takes over once triggered')};
}
function issueOutcome(i){
  const health=issueRunHealth(i),stage=issueCurrentStage(i);
  if(issueManuallyClosed(i))return{key:'closed',short:lfT('已关闭','Closed'),title:lfT('需求已关闭','Requirement closed'),body:lfT('该需求已在 LoopForge 中手动关闭。如需继续修改或执行，请先重新打开。','This requirement was closed manually in LoopForge. Reopen it to keep editing or running it.')};
  if(issueTrackerClosed(i)&&!issueMergedDelivery(i))return{key:'closed',short:lfT('已关闭','Closed'),title:gongfengIssueClosed(i)?lfT('工蜂已关闭','Closed in Gongfeng'):lfT('外部工作项已关闭','External work item closed'),body:lfT('请先在外部系统重新打开工作项，等待状态同步后再执行。','Reopen the work item in the external system and wait for the status to sync before running.')};
  if(deliveryLocked(i)){const code=deliveryLockedCode(i),label=deliveryLockedLabel(i);const short=code==='merged'?lfT('已合入','Merged'):code==='integrated'?lfT('已合入基线','Merged into baseline'):code==='closed'?lfT('关闭','Closed'):lfT('已交付','Delivered');return{key:'closed',short,title:label,body:code==='merged'?lfT('关联 MR 已合入默认分支。如需继续修改，请用重新触发再开一条 LOOP。','The linked MR was merged into the default branch. To keep changing it, use Retrigger to start another LOOP.'):code==='integrated'?lfT('关联 MR 已合入集成分支，尚未进默认分支。如需继续修改，请用重新触发再开一条 LOOP。','The linked MR was merged into the integration branch but not the default branch yet. To keep changing it, use Retrigger to start another LOOP.'):code==='closed'?lfT('需求已关闭。如需继续修改或执行，请用重新触发再开一条 LOOP。','The requirement is closed. To keep changing or running it, use Retrigger to start another LOOP.'):lfT('LOOP 已全部通过。如需继续修改，请用重新触发再开一条 LOOP。','The LOOP has fully passed. To keep changing it, use Retrigger to start another LOOP.')};}
  if((i.status||'')==='done')return{key:'closed',short:stage.label===STAGE_DELIVERED?lfT('已交付','Delivered'):lfT('已完成','Completed'),title:stage.label===STAGE_DELIVERED?STAGE_DELIVERED:lfT('需求已完成','Requirement completed'),body:stage.label===STAGE_DELIVERED?lfT('LOOP 已全部通过。如需继续修改，请先重新打开后再触发新的 LOOP。','The LOOP has fully passed. To keep changing it, reopen the requirement first and then trigger a new LOOP.'):lfT('需求已完成。','Requirement completed.')};
  if(clarificationNeedsConfirm(i)){
    return{key:'confirm',short:lfT('待确认','Needs review'),title:lfT('请确认澄清结论并写回原单','Confirm the clarification summary and write it back to the original item'),body:lfT('结论已追加到平台说明。确认写回原单（追加评论）后，即可开始触发需求执行 LOOP。','The summary was added to the platform description. Once you confirm writing it back to the original item (as a comment), you can trigger the requirement LOOP.')};
  }
  if(conversationWorkspaceIssue(i)){const c=conversationIssueStage(i);return{key:c.ended?'idle':c.key==='closed'?'closed':'active',short:c.short,title:lfT(`对话交付 · ${c.label}`,`Conversation delivery · ${c.label}`),body:c.hint};}
  if(latestIssueRun(i)?.status==='cancelled')return{key:'idle',short:lfT('已取消','Cancelled'),title:lfT('运行已取消','Run canceled'),body:lfT('这次运行已结束且工作区已清理，不能接着原记录重试。可以重新触发整条 LOOP。','This run has ended and its workspace was cleaned up, so it cannot be retried from the old record. You can retrigger the whole LOOP.')};
  if(health==='attention')return{key:'attention',short:lfT('失败','Failed'),title:lfT('运行失败','Run failed'),body:lfT(`停在「${stage.label}」。可从失败节点重试，或整条重新触发。`,`Stopped at "${stage.label}". Retry from the failed step, or retrigger the whole LOOP.`)};
  if(stage.key==='waiting')return{key:'waiting',short:lfT('待确认','Needs review'),title:lfT('等待确认','Awaiting approval'),body:lfT(`「${stage.label}」需要批准后才会继续。`,`"${stage.label}" needs approval before the run continues.`)};
  if(health==='active')return{key:'active',short:lfT('进行中','In progress'),title:lfT('进行中','In progress'),body:lfT(`当前在「${stage.label}」。`,`Currently at "${stage.label}".`)};
  if(health==='closed')return{key:'closed',short:lfT('已完成','Completed'),title:lfT('已完成','Completed'),body:lfT('全部节点已通过。结果不对可以重新触发整条，或点某个节点从那里重跑。','All steps passed. If the result is wrong, retrigger the whole LOOP or click a step to rerun from there.')};
  if(issueWithoutSOP(i))return{key:'idle',short:lfT('未开始','Not started'),title:lfT('尚未开始','Not started'),body:lfT('这条需求不使用 LOOP，在对话里澄清需求、直接改代码；定时任务不会自动认领它。','This requirement does not use a LOOP. Clarify it and change code in chat; scheduled tasks will not pick it up.')};
  return{key:'idle',short:lfT('未开始','Not started'),title:lfT('尚未执行','Not run yet'),body:lfT('触发后会按 LOOP 执行。未绑定仓库时会先确认绑定。','Once triggered, it runs through the LOOP. If no repository is bound, you are asked to bind one first.')};
}
function issueIdForRun(runId){
  const run=(state.data.runs||[]).find(r=>r.id===runId)||(state.activeRun?.id===runId?state.activeRun:null);
  return run?.executionContext?.issueId||(state.data.tasks||[]).find(t=>t.runId===runId)?.issueId||null
}
function gongfengIssueClosed(i){
  return String(i?.source||'').toLowerCase()==='gongfeng' && String(i?.externalRef?.externalState||'').toLowerCase()==='closed';
}
function deliveryLocked(i){return String(i?.deliveryState||'').toLowerCase()==='merged'}
function issueManuallyClosed(i){return String(i?.status||'').toLowerCase()==='closed'&&String(i?.closeSource||'').toLowerCase()!=='external'}
function issueExternalState(i){return String(i?.externalRef?.externalState||'').trim().toLowerCase()}
function issueTrackerClosed(i){
  if(String(i?.status||'').toLowerCase()==='closed'&&String(i?.closeSource||'').toLowerCase()==='external')return true;
  if(gongfengIssueClosed(i))return true;
  const s=issueExternalState(i);
  return s==='closed'||s==='已关闭'; // i18n:zh-compat (external tracker state)
}
function issueInPlanning(i){
  const s=issueExternalState(i);
  return s==='planned'||s==='规划中'||s==='planning'; // i18n:zh-compat (external tracker state)
}
function issueExternallyDone(i){
  return ['done','已完成','完成','合入','已合入'].includes(issueExternalState(i)); // i18n:zh-compat (external tracker state)
}
function deliveryMRLinked(i){return deliveryMRList(i).length>0}
// Pending MRs: created but not yet merged (opened/reopened). Historical MRs with an unknown state are not counted, so the number is not inflated.
function pendingDeliveryMRCount(i){return deliveryMRList(i).filter(m=>['opened','reopened'].includes(String(m.state||'').toLowerCase())).length}
// Multi-repository delivery has one MR per repository; older data only has deliveryMrUrl.
function deliveryMRList(i){
  const withRef=m=>{const hit=String(m.url).match(/^https?:\/\/[^/]+\/(.+?)(?:\/-)?\/merge_requests\/(\d+)/);return{...m,project:m.project||hit?.[1]||'',iid:m.iid||Number(hit?.[2])||0}};
  const list=(i?.deliveryMrs||[]).filter(m=>String(m?.url||'').trim());
  if(list.length)return list.map(withRef);
  const url=String(i?.deliveryMrUrl||'').trim();
  return url?[withRef({url,state:i?.deliveryMrState||''})]:[];
}
const deliveryMRStateText={merged:lfT('已合入','Merged'),integrated:lfT('已合入基线','Merged into baseline'),opened:lfT('待合入','Pending merge'),reopened:lfT('待合入','Pending merge'),closed:lfT('已关闭','Closed')};
function deliveryMRButtons(issue,{cls='button ghost small'}={}){
  const list=deliveryMRList(issue);
  return list.map(mr=>{
    const iid=mr.iid||String(mr.url).match(/merge_requests\/(\d+)/)?.[1]||'';
    const repo=mr.repository||String(mr.project||'').split('/').pop();
    const label=list.length>1?lfT(`打开 MR · ${repo||'仓库'}${iid?` !${iid}`:''}`,`Open MR · ${repo||'repository'}${iid?` !${iid}`:''}`):lfT('打开 MR','Open MR');
    const st=deliveryMRStateText[String(mr.state||'').toLowerCase()];
    return `<a class="${cls}" href="${escapeHTML(safeURL(mr.url))}" target="_blank" rel="noopener noreferrer" title="${escapeHTML([mr.project,st].filter(Boolean).join(' · ')||mr.url)}">${escapeHTML(label)} ↗</a>`;
  }).join('');
}
// Stable code for why delivery is locked; callers compare codes, never the localized labels.
function deliveryLockedCode(i){
  if(issueManuallyClosed(i))return 'closed';
  const state=String(i?.deliveryMrState||'').toLowerCase();
  // Older manual closes wrote deliveryState=merged and deliveryMrState=closed, but no MR link.
  if(!deliveryMRLinked(i))return state==='closed'?'legacy_closed':'delivered';
  switch(state){
    case 'merged':return 'merged';
    case 'integrated':return 'integrated';
    case 'closed':return 'mr_closed';
    default:return 'delivered';
  }
}
function deliveryLockedLabel(i){
  switch(deliveryLockedCode(i)){
    case 'closed':return lfT('关闭','Closed');
    case 'legacy_closed':return lfT('已关闭','Closed');
    case 'merged':return lfT('MR 已合入','MR merged');
    case 'integrated':return lfT('已合入基线','Merged into baseline');
    case 'mr_closed':return lfT('MR 已关闭','MR closed');
    default:return STAGE_DELIVERED;
  }
}
// Gongfeng closes the work item once its MR is merged. When a real merge result exists, the MR wins in the display.
function issueMergedDelivery(i){
  if(!deliveryLocked(i))return false;
  const code=deliveryLockedCode(i);
  return code==='merged'||code==='integrated';
}
// Requirements whose code is changed directly in chat: the work happens only in the conversation workspace and no LOOP was dispatched. The conversation workspace has no steps,
// so status advances with MR delivery; the workspace record may be gone once the conversation is deleted, so the source conversation recorded on the requirement counts too.
function conversationWorkspaceIssue(i,run=issueExecution(i).run){
  if(!i||latestIssueTask(i))return false;
  if(run&&run.kind!=='workspace')return false;
  const runs=(state.data.runs||[]).filter(r=>r.executionContext?.issueId===i.id&&!r.executionContext?.parentRunId);
  if(runs.some(r=>r.kind!=='workspace'))return false;
  return run?.kind==='workspace'||runs.length>0||!!String(i.conversationSessionId||'').trim();
}
function conversationIssueStage(i){
  const states=deliveryMRList(i).map(m=>String(m.state||'').toLowerCase());
  if(states.length){
    if(states.every(s=>s==='merged'))return{key:'closed',label:lfT('MR 已合入','MR merged'),short:lfT('已合入','Merged'),width:100,hint:lfT('对话提交的 MR 已合入默认分支','The MR submitted from chat was merged into the default branch')};
    if(states.every(s=>s==='merged'||s==='integrated'))return{key:'closed',label:lfT('已合入基线','Merged into baseline'),short:lfT('已合入基线','Merged into baseline'),width:100,hint:lfT('对话提交的 MR 已合入集成分支，尚未进默认分支','The MR submitted from chat was merged into the integration branch, not the default branch yet')};
    if(states.every(s=>s==='closed'))return{key:'closed',ended:true,label:lfT('MR 已关闭','MR closed'),short:lfT('MR 已关闭','MR closed'),width:100,hint:lfT('MR 没有合入就关闭了，需要继续时在对话里重新提交','The MR was closed without being merged; to continue, submit it again in chat')};
    return{key:'active',label:lfT('MR 待合入','MR pending merge'),short:lfT('待合入','Pending merge'),width:60,hint:lfT('对话已提交 MR，合入默认分支后需求自动完成','An MR was submitted from chat; the requirement completes automatically once it is merged into the default branch')};
  }
  const status=String(i?.status||'').toLowerCase();
  if(status==='done')return{key:'closed',label:lfT('已完成','Completed'),short:lfT('已完成','Completed'),width:100,hint:lfT('需求已完成','Requirement completed')};
  if(status==='in_review')return{key:'active',label:lfT('已直推 · 待验收','Pushed directly · awaiting acceptance'),short:lfT('待验收','Awaiting acceptance'),width:60,hint:lfT('改动已直接推送到共享分支，没有 MR，验收后可关闭需求','Changes were pushed straight to the shared branch with no MR; close the requirement after acceptance')};
  return{key:'active',label:lfT('对话开发中','Developing in chat'),short:lfT('开发中','In development'),width:15,hint:lfT('在对话工作区里直接改代码，提交 MR 后进入待合入','Code is changed directly in the conversation workspace; once an MR is submitted it moves to pending merge')};
}
// Conversation requirements have no LOOP steps, so the progress column shows the delivery stage as text; after merge or close it falls back to the usual display.
// An MR closed without merging (ended) does not count as delivered, so the progress bar is gray instead of green.
function conversationIssueProgress(i,run){
  if(issueManuallyClosed(i)||issueTrackerClosed(i)||deliveryLocked(i)||!conversationWorkspaceIssue(i,run))return null;
  const stage=conversationIssueStage(i);
  return{text:stage.short,width:stage.width,title:stage.hint,done:stage.key==='closed'&&!stage.ended,ended:!!stage.ended};
}
// Opens the conversation linked to the requirement; project members see a read-only conversation, and private conversations stay visible only to their owner.
function issueConversationURL(issue,session){
  const url=new URL('/',location.origin);
  url.searchParams.set('projectId',issue.projectId);
  if(session)url.searchParams.set('chatSession',session);else url.searchParams.set('chatIssue',issue.id);
  url.hash='/collaboration';
  return url.href;
}
function deliveryBlockReason(i){
  if(issueManuallyClosed(i))return lfT('工作项已关闭，请先重新打开工作项再触发 LOOP','The work item is closed. Reopen it before triggering a LOOP.');
  if(!deliveryLocked(i))return'';
  const code=deliveryLockedCode(i),label=deliveryLockedLabel(i);
  if(code==='legacy_closed'||code==='closed')return lfT('工作项已关闭，请先重新打开工作项再触发 LOOP','The work item is closed. Reopen it before triggering a LOOP.');
  return code==='delivered'?lfT('工作项已交付闭环，请先重新打开后再触发 LOOP','The work item is already delivered. Reopen it before triggering a LOOP.'):lfT(`${label}，请先重新打开工作项再触发 LOOP`,`${label}. Reopen the work item before triggering a LOOP.`);
}
function issueExecutionBlocked(i){
  if(issueTrackerClosed(i)&&!issueManuallyClosed(i))return lfT('外部工作项已关闭，请先在外部系统重新打开','The external work item is closed. Reopen it in the external system first.');
  const blocked=deliveryBlockReason(i);
  if(blocked)return blocked;
  return'';
}
function closedTrackerHint(issue){const label=issue?.source==='gongfeng'?lfT('工蜂','Gongfeng'):lfT('外部工作项','The external work item');return `<span class="muted" title="${lfT(`${label}已关闭，不能触发 LOOP`,`${label} is closed; a LOOP cannot be triggered`)}">${lfT(`${label}已关闭，不能触发`,`${label} is closed; cannot trigger`)}</span>`}
function deliveredHint(issue){const label=deliveryLockedLabel(issue);return `<span class="muted" title="${escapeHTML(label)}${lfT('，请在详情中重新打开后才可触发','. Reopen it in the details to trigger again.')}">${escapeHTML(label)}</span>`}
function reopenDeliveredButton(issue,{cls='button primary small'}={}){if(issueTrackerClosed(issue)||(!issueManuallyClosed(issue)&&!deliveryLocked(issue)))return'';return `<button type="button" class="${cls}" data-reopen-issue="${escapeHTML(issue.id)}">${lfT('重新打开','Reopen')}</button>`}
function canRetriggerIssue(issue,run){
  if(!issue||issueManuallyClosed(issue)||issueTrackerClosed(issue))return false;
  if(clarificationNeedsConfirm(issue))return false;
  const current=run||latestIssueRun(issue);
  if(current&&['queued','running','waiting'].includes(current.status))return false;
  if(deliveryLocked(issue))return true;
  return ['succeeded','failed','cancelled'].includes(current?.status);
}
function retriggerButton(issue,run,{ghost=false,cls}={}){
  if(!canRetriggerIssue(issue,run))return'';
  const klass=cls||(ghost?'button ghost small':'button primary small');
  return `<button type="button" class="${klass}" data-retrigger-issue="${escapeHTML(issue.id)}" title="${lfT('整条 LOOP 从头再开一条新运行，旧记录保留','Starts a new run of the whole LOOP from the beginning; old records are kept')}">${lfT('重新触发','Retrigger')}</button>`;
}
function triggerSOPButton(issue,{ghost=false,cls='button primary small',text=lfT('触发','Trigger')}={}){
  if(issueWithoutSOP(issue))return `<button class="${ghost?'button ghost small':cls}" data-chat-issue="${escapeHTML(issue.id)}" title="${lfT('这条需求不使用 LOOP','This requirement does not use a LOOP')}">${lfT('去对话处理','Handle in chat')}</button>`;
  if(issueExecutionBlocked(issue))return issueTrackerClosed(issue)&&!issueManuallyClosed(issue)?closedTrackerHint(issue):deliveredHint(issue);
  if(clarificationNeedsConfirm(issue))return `<button class="${ghost?'button ghost small':cls}" data-start-clarify title="${lfT('请先确认澄清结论并写回原单','Confirm the clarification summary and write it back to the original item first')}">${lfT('去确认结论','Confirm summary')}</button>`;
  return `<button class="${ghost?'button ghost small':cls}" data-dispatch-issue="${escapeHTML(issue.id)}">${text}</button>`;
}
function issueActionButtons(i){
  const {task,run}=issueExecution(i),stage=issueCurrentStage(i),health=issueRunHealth(i);
  const more=`<button type="button" class="issue-act-more" data-issue-menu="${escapeHTML(i.id)}" title="${lfT('更多操作','More actions')}" aria-label="${lfT('更多操作','More actions')}"><svg class="agent-icon harness-icon" data-icon="more-horizontal" width="16" height="16" aria-hidden="true" focusable="false"></svg></button>`;
  // The conversation workspace has no steps; View opens the conversation delivery in the requirement details instead of an empty run page.
  if(conversationWorkspaceIssue(i,run))return `<button type="button" class="issue-act" data-open-issue="${escapeHTML(i.id)}" data-dtab="sop">${lfT('查看','View')}</button>${more}`;
  if(issueManuallyClosed(i)||deliveryLocked(i)||issueTrackerClosed(i))return `${run?`<button type="button" class="issue-act" data-view-run="${escapeHTML(run.id)}">${lfT('查看','View')}</button>`:''}${more}`;
  if(issueClarifying(i.id))return `<button type="button" class="issue-act" data-open-issue="${escapeHTML(i.id)}" data-dtab="clarify">${lfT('查看分析','View analysis')}</button>${more}`;
  if(clarificationNeedsConfirm(i))return `<button type="button" class="issue-act primary" data-open-issue="${escapeHTML(i.id)}" data-dtab="clarify">${lfT('确认结论','Confirm summary')}</button>${more}`;
  if(stage.key==='waiting')return `<button type="button" class="issue-act primary" data-open-issue="${escapeHTML(i.id)}" data-dtab="sop">${run?.pauseRequested?lfT('继续流程','Continue'):lfT('去确认','Review')}</button>${more}`;
  if(run?.status==='cancelled')return `${run?`<button type="button" class="issue-act" data-view-run="${escapeHTML(run.id)}">${lfT('查看','View')}</button>`:''}${more}`;
  if(run?.status==='failed'){
    return `<button type="button" class="issue-act danger" data-open-issue="${escapeHTML(i.id)}" data-dtab="sop" title="${lfT('查看失败原因并选择恢复方式','See why it failed and choose how to recover')}">${lfT('处理失败','Handle failure')}</button>${more}`;
  }
  if(health==='active'||health==='attention')return `<button type="button" class="issue-act" data-view-run="${escapeHTML(run?.id||'')}">${lfT('查看','View')}</button>${more}`;
  if(health==='closed')return `${run?`<button type="button" class="issue-act" data-view-run="${escapeHTML(run.id)}">${lfT('查看','View')}</button>`:''}${more}`;
  if(issueWithoutSOP(i))return `<button type="button" class="issue-act primary" data-chat-issue="${escapeHTML(i.id)}" title="${lfT('这条需求不使用 LOOP，在对话里澄清和改代码','This requirement does not use a LOOP; clarify it and change code in chat')}">${lfT('去对话','Chat')}</button>${more}`;
  return `<button type="button" class="issue-act primary" data-trigger-issue="${escapeHTML(i.id)}" title="${i.workflowId?lfT('整条 LOOP 从头执行','Runs the whole LOOP from the beginning'):lfT('尚未绑定 LOOP，触发时会先确认绑定','No LOOP is bound yet; you will be asked to bind one when triggering')}">${lfT('触发','Trigger')}</button>${more}`;
}
function setIssueRunFilter(value,toggle=true){
  const next=toggle&&state.issueRunFilter===value?'':(value||'');
  state.issueRunFilter=next;
  resetListPage('issues');
  const sel=$('#issueRunFilter');if(sel)sel.value=next;
  if(next==='attention'&&state.issueView==='kanban')setIssueView('table',false);
  if(!$('#issuesView')?.classList.contains('active'))switchView('issues');
  else renderIssues();
}
let issueMenuPopover=null,issueMenuTrigger=null;
function ensureIssueMenuPopover(){
  if(issueMenuPopover)return issueMenuPopover;
  issueMenuPopover=document.createElement('div');
  issueMenuPopover.id='issueActionPopover';
  issueMenuPopover.className='issue-action-popover';
  issueMenuPopover.hidden=true;
  document.body.appendChild(issueMenuPopover);
  document.addEventListener('click',e=>{
    if(issueMenuPopover.hidden)return;
    if(issueMenuPopover.contains(e.target)||e.target.closest('[data-issue-menu]'))return;
    hideIssueActionMenu();
  });
  window.addEventListener('resize',hideIssueActionMenu,{passive:true});
  window.addEventListener('scroll',hideIssueActionMenu,{passive:true});
  document.addEventListener('keydown',e=>{
    if(issueMenuPopover.hidden)return;
    if(e.key==='Escape'){
      e.preventDefault();
      hideIssueActionMenu();
      issueMenuTrigger?.focus({preventScroll:true});
    }else if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
      e.preventDefault();
      const items=[...issueMenuPopover.querySelectorAll('button:not(:disabled)')];
      const current=items.indexOf(document.activeElement);
      const next=e.key==='Home'?0:e.key==='End'?items.length-1:(current+(e.key==='ArrowUp'?-1:1)+items.length)%items.length;
      items[next]?.focus();
    }else if(e.key==='Tab'){
      hideIssueActionMenu();
      issueMenuTrigger?.focus({preventScroll:true});
    }
  });
  return issueMenuPopover;
}
function hideIssueActionMenu(){
  issueMenuTrigger?.setAttribute('aria-expanded','false');
  if(issueMenuPopover&&!issueMenuPopover.hidden){
    issueMenuPopover.hidden=true;
    issueMenuPopover.innerHTML='';
  }
}
function showIssueActionMenu(e,issueId){
  e.preventDefault();
  e.stopPropagation();
  const issue=(state.data?.issues||[]).find(i=>i.id===issueId);
  if(!issue)return;
  issueMenuTrigger?.setAttribute('aria-expanded','false');
  issueMenuTrigger=e.currentTarget;
  issueMenuTrigger.setAttribute('aria-expanded','true');
  issueMenuTrigger.setAttribute('aria-controls','issueActionPopover');
  const menu=ensureIssueMenuPopover();
  const isClosed=issue.status==='done'||issueManuallyClosed(issue)||deliveryLocked(issue);
  menu.innerHTML=`
    ${issueManuallyClosed(issue)?'':`<button type="button" class="issue-popover-item" data-action="edit">${huiIcon('edit','popover-icon')}${lfT('编辑需求','Edit requirement')}</button>`}
    ${issueTrackerClosed(issue)||(!isClosed&&!issueCanClose(issue))?'':!isClosed?`<button type="button" class="issue-popover-item danger" data-action="close">${huiIcon('close','popover-icon')}${lfT('关闭需求','Close requirement')}</button>`:`<button type="button" class="issue-popover-item" data-action="reopen">${huiIcon('undo','popover-icon')}${lfT('重新打开','Reopen')}</button>`}
    ${issueDeleteControlHTML(issue,{menu:true})}
  `;
  window.AgentFlowHarnessIcons?.hydrate?.(menu);
  const edit=menu.querySelector('[data-action="edit"]');
  if(edit)edit.onclick=ev=>{
    ev.stopPropagation();
    hideIssueActionMenu();
    openIssue(issue);
  };
  const deleteBtn=menu.querySelector('[data-action="delete"]');
  if(deleteBtn&&!deleteBtn.disabled)deleteBtn.onclick=ev=>{
    ev.stopPropagation();
    hideIssueActionMenu();
    deleteIssueById(issue.id);
  };
  bindIssueDeletionContext(menu);
  const closeBtn=menu.querySelector('[data-action="close"]');
  if(closeBtn){
    closeBtn.onclick=ev=>{
      ev.stopPropagation();
      hideIssueActionMenu();
      closeIssueById(issue.id);
    };
  }
  const reopenBtn=menu.querySelector('[data-action="reopen"]');
  if(reopenBtn){
    reopenBtn.onclick=ev=>{
      ev.stopPropagation();
      hideIssueActionMenu();
      reopenDeliveredIssue(issue.id);
    };
  }
  menu.hidden=false;
  menu.querySelector('button:not(:disabled)')?.focus();
  const btn=e.currentTarget;
  const rect=btn.getBoundingClientRect();
  const menuWidth=menu.offsetWidth||136;
  const menuHeight=menu.offsetHeight||72;
  let left=rect.right-menuWidth;
  left=Math.max(8,Math.min(left,window.innerWidth-menuWidth-8));
  let top=rect.bottom+4;
  if(top+menuHeight>window.innerHeight-8){
    top=rect.top-menuHeight-4;
  }
  menu.style.position='fixed';
  menu.style.left=`${Math.round(left)}px`;
  menu.style.top=`${Math.round(Math.max(8,top))}px`;
}
function bindIssueRowActions(root=document){
  bindIssueTriggers(root);
  root.querySelectorAll('[data-issue-menu]').forEach(button=>button.onclick=e=>showIssueActionMenu(e,button.dataset.issueMenu));
  root.querySelectorAll('[data-edit-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();const id=button.dataset.editIssue;openIssue((state.data.issues||[]).find(i=>i.id===id)||(id?{id}:null))});
  root.querySelectorAll('[data-open-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();openIssueDetail(button.dataset.openIssue,button.dataset.dtab||'sop')});
  root.querySelectorAll('[data-open-logs]').forEach(button=>button.onclick=e=>{e.stopPropagation();openRunFromId(button.dataset.openLogs,{forceRuns:true})});
  root.querySelectorAll('[data-open-run]').forEach(button=>button.onclick=e=>{e.stopPropagation();openRunFromId(button.dataset.openRun)});
  root.querySelectorAll('[data-view-run]').forEach(button=>button.onclick=e=>{e.stopPropagation();if(button.dataset.viewRun){switchView('runs');showRunDetail(button.dataset.viewRun)}});
  root.querySelectorAll('[data-resume-run]').forEach(button=>button.onclick=e=>{e.stopPropagation();resumeRun(button.dataset.resumeRun,button)});
  root.querySelectorAll('[data-pass-node]').forEach(button=>button.onclick=e=>{e.stopPropagation();passFailedNode(button.dataset.passNode,button.dataset.node,button)});
  root.querySelectorAll('[data-reopen-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();reopenDeliveredIssue(button.dataset.reopenIssue)});
  root.querySelectorAll('[data-retrigger-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();retriggerIssue(button.dataset.retriggerIssue)});
  root.querySelectorAll('[data-chat-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();openIssueInChatById(button.dataset.chatIssue)});
  root.querySelectorAll('[data-rerun-from-here]').forEach(button=>button.onclick=e=>{e.stopPropagation();openRerunFromNode(state.issueDetailData?.run,button.dataset.rerunFromHere)});
  root.querySelectorAll('[data-close-issue]').forEach(button=>button.onclick=e=>{e.stopPropagation();closeIssueById(button.dataset.closeIssue)});
}
// Lanes that decide a requirement's current stage. A LOOP the requirement no
// longer binds (orphan) is history once it has finished: the drawer lists it
// under "Also ran", and it must not override the bound LOOP that ran after it.
// Orphans still running or waiting are live work and keep counting. Mirrors
// requirementStatusLanes on the server: a bound lane only counts once it has a
// run, so a dispatch that never produced one cannot hide the orphan lane.
function issueStatusLanes(i){
  const lanes=clientIssueLanes(i).filter(l=>l.started);
  if(!lanes.some(l=>!l.orphan&&l.latestRunId))return lanes;
  return lanes.filter(l=>!l.orphan||l.status==='active'||l.status==='waiting');
}
function issueLaneStage(i){
  const lanes=issueStatusLanes(i);
  if(lanes.length<2)return null;
  const attn=lanes.find(l=>l.status==='attention');
  if(attn)return{key:'attention',label:lfT(`失败 · ${attn.label}`,`Failed · ${attn.label}`),hint:lfT(`${attn.label}需要介入`,`${attn.label} needs attention`)};
  const wait=lanes.find(l=>l.status==='waiting');
  if(wait)return{key:'waiting',label:lfT(`${wait.label}待确认`,`${wait.label} needs review`),hint:lfT(`${wait.label}等待人工判断`,`${wait.label} is waiting for a human decision`)};
  const active=lanes.find(l=>l.status==='active');
  if(active)return{key:'active',label:lfT(`${active.label}进行中`,`${active.label} in progress`),hint:lfT(`${active.label}正在执行`,`${active.label} is running`)};
  if(lanes.every(l=>l.status==='succeeded'||l.status==='closed'))return{key:'closed',label:STAGE_DELIVERED,hint:lfT('已跑过的泳道均已通过','All lanes that ran have passed')};
  return{key:'active',label:lanes.map(l=>l.label).join(' / '),hint:lfT('多条 LOOP 并行','Multiple LOOPs running in parallel')};
}
// Nested LOOP approval must surface on the requirement banner too: the top run
// only shows its LOOP node as "running", the waiting_approval lives in the
// child run, which the server snapshot already reports (overall.status).
function issueNestedWaitingStage(i){
  const snap=state.issueDetailData?.requirement;
  if(snap?.issue?.id!==i.id||snap.overall?.status!=='waiting')return null;
  const findWait=stages=>{
    for(const st of stages||[]){
      if(st.status==='waiting_approval')return st;
      const deep=findWait(st.children);
      if(deep)return deep;
    }
    return null;
  };
  for(const lane of snap.lanes||[]){
    if(!lane.started||lane.status!=='waiting')continue;
    const hit=findWait(lane.stages);
    if(hit)return{key:'waiting',label:hit.name&&hit.name!==hit.nodeId?hit.name:lfT('待确认','Needs review'),hint:lfT('等待人工判断','Waiting for a human decision')};
  }
  return null;
}
function issueCurrentStage(i){
  const {task,run,workflow}=issueExecution(i);
  if(issueManuallyClosed(i))return{key:'closed',label:lfT('已关闭','Closed'),hint:lfT('需求已手动关闭，重新打开后才可再次触发 LOOP','The requirement was closed manually; reopen it to trigger a LOOP again')};
  if(issueTrackerClosed(i)&&!issueMergedDelivery(i))return{key:'closed',label:gongfengIssueClosed(i)?lfT('工蜂已关闭','Closed in Gongfeng'):lfT('已关闭','Closed'),hint:lfT('外部工作项已关闭','The external work item is closed')};
  if(deliveryLocked(i))return{key:'closed',label:deliveryLockedLabel(i),hint:lfT('重新打开后才可再次触发 LOOP','Reopen it to trigger a LOOP again')};
  if(conversationWorkspaceIssue(i,run))return conversationIssueStage(i);
  if(!run){
    if(issueClarifying(i.id))return{key:'active',label:lfT('澄清分析中','Analyzing clarification'),hint:lfT('关闭网页也不会中断，完成后可回来查看','Keeps running if you close the page; come back when it finishes')};
    if(clarificationNeedsConfirm(i)){
      return{key:'confirm',label:lfT('待确认结论','Summary needs review'),hint:lfT('确认写回原单（追加评论）后即可开始触发需求','Once you confirm writing it back to the original item (as a comment), you can trigger the requirement')};
    }
    if(task&&['queued','dispatched','running'].includes(task.status)){
      return{key:'active',label:task.status==='queued'?lfT('排队中','Queued'):lfT('运行中','Running'),hint:lfT('任务已调度，正在准备执行工作区与 Agent 环境','The task is scheduled; the execution workspace and agent environment are being prepared')};
    }
    if((i.status||'')==='done')return{key:'closed',label:lfT('已完成','Completed'),hint:lfT('需求已完成','Requirement completed')};
    // Questions are waiting for answers. Informational only: it neither
    // counts as "Needs attention" nor blocks triggering the LOOP.
    if(i.clarification?.status==='in_progress'&&(i.clarification.questions||[]).length){
      return{key:'clarifying',label:lfT('待澄清','Needs clarification'),hint:lfT('澄清问题等待回答，不影响直接触发 LOOP','Clarification questions are waiting for answers; you can still trigger the LOOP directly')};
    }
    if(i.kind==='requirement'){
      const ready=i.clarification?.status==='ready';
      const multi=issueLaneStage(i);
      if(multi)return multi;
      return{key:'not_started',label:ready?lfT('澄清已完成','Clarification done'):lfT('等待执行','Waiting to run'),hint:ready?lfT('可以进入研发 LOOP','Ready for the development LOOP'):lfT('尚未创建运行','No run created yet')};
    }
    return{key:'not_started',label:lfT('等待执行','Waiting to run'),hint:lfT('尚未创建运行','No run created yet')};
  }
  if(run.status==='queued')return{key:'active',label:lfT('排队中','Queued'),hint:lfT('获得项目名额后自动启动','Starts automatically once the project has a free slot')};
  const multi=issueLaneStage(i);
  if(multi)return multi;
  if(run.status==='succeeded'){
    if(String(i.deliveryState||'').toLowerCase()==='reopened')return{key:'active',label:issueStatusLabel(i.status),hint:lfT('已重新打开，当前状态以需求状态为准','Reopened; the current status follows the requirement status')};
    return{key:'closed',label:STAGE_DELIVERED,hint:lfT('全部节点已通过','All steps passed')};
  }
  const nestedWait=issueNestedWaitingStage(i);
  if(nestedWait)return nestedWait;
  const definitions=run.workflowSnapshot?.nodes||workflow?.nodes||[],byID=new Map(definitions.map(n=>[n.id,n])),entries=Object.entries(run.nodes||{});
  const ghost=isGhostRun(run);
  const current=entries.find(([,n])=>n.status==='failed')||entries.find(([,n])=>n.status==='waiting_approval')||entries.find(([,n])=>n.status==='running')||entries.find(([,n])=>n.status==='pending_input')||entries.find(([,n])=>n.status==='cancelled');
  if(current){
    const [id,node]=current,name=byID.get(id)?.name||id;
    if(node.status==='failed')return{key:'attention',label:lfT(`失败 · ${name}`,`Failed · ${name}`),hint:String(node.error||lfT('门禁失败','Gate failed')).slice(0,120)};
    if(node.status==='waiting_approval')return{key:'waiting',label:name===id?lfT('待确认','Needs review'):name,hint:lfT('等待人工判断','Waiting for a human decision')};
    if(node.status==='cancelled')return{key:'attention',label:lfT(`已取消 · ${name}`,`Cancelled · ${name}`),hint:lfT('可重新触发整条 LOOP，不能接着这次运行重试','You can retrigger the whole LOOP, but this run cannot be retried')};
    if(node.status==='running'||node.status==='pending_input'){
      const hint=ghost?lfT('运行状态已失效，但节点仍在执行，建议取消','The run state is stale but a step is still running; cancelling is recommended'):String(node.activity||lfT('Agent 正在执行','Agent is working'));
      return{key:'active',label:name,hint};
    }
    return{key:'active',label:name,hint:lfT('Agent 正在执行','Agent is working')};
  }
  if(run.status==='failed')return{key:'attention',label:lfT('运行失败','Run failed'),hint:lfT('打开查看失败原因','Open to see why it failed')};
  if(run.status==='cancelled')return{key:'attention',label:lfT('运行已取消','Run canceled'),hint:lfT('可重新触发整条 LOOP，不能接着这次运行重试','You can retrigger the whole LOOP, but this run cannot be retried')};
  const last=[...entries].reverse().find(([,n])=>n.status==='succeeded');return{key:'not_started',label:last?(byID.get(last[0])?.name||last[0]):lfT('等待调度','Waiting to be scheduled'),hint:last?lfT('等待下一节点','Waiting for the next step'):lfT('尚未开始','Not started')}
}
