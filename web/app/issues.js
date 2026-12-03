function setIssueView(view, rerender=true){
  state.issueView=view==='kanban'?'kanban':'table';
  localStorage.setItem('agentflow.issueView',state.issueView);
  $$('[data-issue-view]').forEach(b=>b.classList.toggle('active',b.dataset.issueView===state.issueView));
  if(rerender&&state.data)renderIssues();
}

function enhanceIssueFilters(){
  ['#issueStatusFilter','#issueAssigneeFilter','#issueRunFilter','#sourceFilter'].forEach(sel=>window.enhanceSelect?.($(sel)));
}

const issueFilterKeys=['issueStatusFilter','issueAssigneeFilter','issueRunFilter','sourceFilter'];
function captureIssueListSettings(){
  return {
    projectId:state.projectFilter,
    filters:Object.fromEntries(issueFilterKeys.map(key=>[key,state[key]||''])),
    query:state.issueQuery,
    search:$('#issueSearch')?.value||'',
    page:state.listPages?.issues||1,
    view:state.issueView
  };
}
function restoreIssueListSettings(snapshot){
  Object.assign(state,snapshot.filters,{issueQuery:snapshot.query});
  const search=$('#issueSearch');
  if(search)search.value=snapshot.search;
  state.listPages.issues=snapshot.page;
  setIssueView(snapshot.view,false);
  for(const key of issueFilterKeys){
    const select=$('#'+key);
    if(!select)continue;
    select.value=snapshot.filters[key];
    window.enhanceSelect?.(select)?.refresh?.();
  }
  renderIssues();
}
function clearIssueListFilters(){
  restoreIssueListSettings({
    filters:Object.fromEntries(issueFilterKeys.map(key=>[key,''])),
    query:'',search:'',page:1,view:state.issueView
  });
}

// Items keep the click handlers app.js assigns; the menu only adds open/close
// and keyboard behaviour around them.
function bindIssueHeadingMenu(){
  const trigger=$('#issueHeadingMore'),menu=$('#issueHeadingMenu');
  if(!trigger||!menu||trigger.dataset.menuBound)return;
  trigger.dataset.menuBound='1';
  const items=()=>[...menu.querySelectorAll('[role="menuitem"]')].filter(el=>!el.hidden&&!el.disabled);
  let open=false;
  const close=focusTrigger=>{
    if(!open)return;
    open=false;
    window.HuiSelect?.release(close);
    menu.classList.remove('is-open');
    menu.inert=true;
    trigger.setAttribute('aria-expanded','false');
    if(focusTrigger)trigger.focus();
  };
  const show=(focusLast=false)=>{
    if(open)return;
    window.HuiSelect?.claim(close);
    open=true;
    menu.inert=false;
    menu.classList.add('is-open');
    trigger.setAttribute('aria-expanded','true');
    const list=items();
    (focusLast?list[list.length-1]:list[0])?.focus();
  };
  trigger.addEventListener('click',e=>{e.stopPropagation();open?close(true):show()});
  trigger.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();show(e.key==='ArrowUp')}
  });
  menu.addEventListener('keydown',e=>{
    const list=items(),at=list.indexOf(document.activeElement);
    if(e.key==='Escape'){e.preventDefault();close(true)}
    else if(e.key==='Tab')close(false);
    else if(e.key==='ArrowDown'){e.preventDefault();list[(at+1)%list.length]?.focus()}
    else if(e.key==='ArrowUp'){e.preventDefault();list[(at-1+list.length)%list.length]?.focus()}
    else if(e.key==='Home'){e.preventDefault();list[0]?.focus()}
    else if(e.key==='End'){e.preventDefault();list[list.length-1]?.focus()}
  });
  menu.addEventListener('click',e=>{if(e.target.closest('[role="menuitem"]'))close(false)});
  document.addEventListener('pointerdown',e=>{if(open&&!trigger.contains(e.target)&&!menu.contains(e.target))close(false)});
  window.addEventListener('resize',()=>close(false),{passive:true});
}

function renderIssueAssigneeFilter(projectIssues=[]){
  const sel=$('#issueAssigneeFilter');if(!sel)return;
  const current=state.issueAssigneeFilter||'';
  const members=projectMembers(state.projectFilter);
  const userMap=new Map();
  members.forEach(m=>{
    const u=userById(m.userId);
    if(u)userMap.set(String(u.id), userDisplay(u));
  });
  projectIssues.forEach(i=>{
    if(i.assigneeUserId){
      const uid=String(i.assigneeUserId);
      if(!userMap.has(uid)){
        const u=userById(i.assigneeUserId);
        userMap.set(uid, u?userDisplay(u):lfT(`用户 ${uid}`,`User ${uid}`));
      }
    }else if(i.assigneeId&&i.assigneeType==='agent'){
      const aid=String(i.assigneeId);
      if(!userMap.has(aid)){
        const a=(state.data.agents||[]).find(x=>x.id===aid);
        userMap.set(aid, a?.name?`Agent: ${a.name}`:`Agent: ${aid}`);
      }
    }
    (i.sopBindings||[]).forEach(b=>{
      const uid=Number(b.assigneeUserId)||0;
      if(!uid)return;
      const key=String(uid);
      if(userMap.has(key))return;
      const u=userById(uid);
      userMap.set(key, u?userDisplay(u):lfT(`用户 ${key}`,`User ${key}`));
    });
  });
  const owns=(i,id)=>String(i.assigneeUserId)===id||String(i.assigneeId)===id||(i.sopBindings||[]).some(b=>String(b.assigneeUserId)===id);
  const meta=n=>n?` data-meta="${lfT(`${n} 条`,`${n} ${n===1?'item':'items'}`)}"`:'';
  const unassigned=projectIssues.filter(i=>!i.assigneeUserId&&!i.assigneeId&&!(i.sopBindings||[]).some(b=>b.assigneeUserId)).length;
  let html=`<option value="">${lfT('全部责任人','All assignees')}</option><option value="unassigned"${meta(unassigned)}${current==='unassigned'?' selected':''}>${lfT('未指定责任人','Unassigned')}</option>`;
  for(const [id, label] of userMap.entries()){
    html+=`<option value="${escapeHTML(id)}"${meta(projectIssues.filter(i=>owns(i,id)).length)}${current===id?' selected':''}>${escapeHTML(label)}</option>`;
  }
  sel.innerHTML=html;
  sel.value=current;
}

function normalizeIssueTitleSearch(value){
  return String(value||'').normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu,'');
}

// issueKeyFor is the requirement key shown everywhere (list, drawer, runs,
// approvals, search): Gongfeng and GitHub issues keep their tracker #iid, TAPD
// stories their TAPD ID, platform requirements <project key>-<number>.
// Tracker-synced issues store the tracker number in issue.number, so the
// project-key form would collide with platform requirements of the same number.
function issueKeyFor(issue,project){
  const ref=issue?.externalRef;
  if((issue?.source==='gongfeng'||issue?.source==='github')&&ref?.externalIid)return `#${ref.externalIid}`;
  if(issue?.source==='tapd'&&ref?.externalId)return String(ref.externalId);
  return `${project?.key||'ISS'}-${issue?.number||''}`;
}

function issueMatchesQuery(issue,project,query){
  const raw=String(query||'').trim().toLocaleLowerCase();
  if(!raw)return true;
  const title=String(issue?.title||''),normalizedTitle=normalizeIssueTitleSearch(title),normalizedQuery=normalizeIssueTitleSearch(raw);
  const titleTokens=raw.split(/[\s\p{P}\p{S}]+/u).map(normalizeIssueTitleSearch).filter(Boolean);
  if(normalizedQuery&&normalizedTitle.includes(normalizedQuery))return true;
  if(titleTokens.length&&titleTokens.every(token=>normalizedTitle.includes(token)))return true;
  const key=issueKeyFor(issue,project),external=issue?.externalRef?.externalId||issue?.externalRef?.externalIid||'';
  return `${key} ${title} ${issue?.description||''} ${external}`.toLocaleLowerCase().includes(raw);
}

function filteredIssues(){
  const projects=state.data.projects||[];
  const accessibleProjectIds=new Set(projects.map(p=>p.id));
  let issues=state.projectFilter
    ?(state.data.issues||[]).filter(i=>i.projectId===state.projectFilter)
    :(state.data.issues||[]).filter(i=>!i.projectId||accessibleProjectIds.has(i.projectId));
  if(state.sourceFilter)issues=issues.filter(i=>(i.source||'local')===state.sourceFilter);
  if(state.issueStatusFilter)issues=issues.filter(i=>issueMatchesStatusFilter(i,state.issueStatusFilter));
  if(state.issueAssigneeFilter){
    if(state.issueAssigneeFilter==='unassigned'){
      issues=issues.filter(i=>!i.assigneeUserId&&!i.assigneeId&&!(i.sopBindings||[]).some(b=>b.assigneeUserId));
    }else{
      issues=issues.filter(i=>String(i.assigneeUserId)===state.issueAssigneeFilter||String(i.assigneeId)===state.issueAssigneeFilter||(i.sopBindings||[]).some(b=>String(b.assigneeUserId)===state.issueAssigneeFilter));
    }
  }
  if(state.issueRunFilter==='mr')issues=issues.filter(i=>pendingDeliveryMRCount(i)>0);
  else if(state.issueRunFilter)issues=issues.filter(i=>issueMatchesRunFilter(i,state.issueRunFilter));
  if(state.issueQuery){
    issues=issues.filter(i=>issueMatchesQuery(i,projects.find(x=>x.id===i.projectId),state.issueQuery));
  }
  const priority={urgent:0,high:1,medium:2,low:3};
  return [...issues].sort((a,b)=>issueHealthRank(a)-issueHealthRank(b)||(priority[a.priority]??4)-(priority[b.priority]??4)||(b.number||0)-(a.number||0));
}
function issueListEmptyState({noProjects,filtered}){
  if(noProjects)return [lfT('暂无已加入的项目','You have not joined any projects yet'),lfT('请先在「项目配置」中新建项目，或切换到「全部」申请加入已有项目。','Create a project in "Project configuration" first, or switch to "All" to request to join an existing one.')];
  if(state.issueQuery)return [lfT('没有找到匹配的需求','No requirements match your search'),lfT('检查编号或关键词，或清除筛选后再试。','Check the requirement ID or keyword, or clear filters and try again.')];
  if(state.issueRunFilter==='attention')return [lfT('没有需要介入的工作项','No work items need attention'),lfT('待你审批的门禁、待确认的澄清结论，以及运行失败或已中断的工作项会显示在这里。','Gates awaiting your approval, clarification summaries awaiting confirmation, and work items whose runs failed or were interrupted appear here.')];
  if(state.issueRunFilter==='mr')return [lfT('没有待处理 MR 的需求','No requirements with pending MRs'),lfT('已提 MR 但还没合入的需求会显示在这里。','Requirements with an MR that has not been merged yet appear here.')];
  if(filtered)return [lfT('没有符合筛选条件的需求','No requirements match these filters'),lfT('调整筛选条件后再试。','Change or clear the filters and try again.')];
  return [lfT('当前项目还没有需求','This project has no requirements yet'),lfT('新建需求，或同步已连接的 GitHub 仓库。','Create a requirement or sync a connected GitHub repository.')];
}

function renderIssues(){
  const tapdImport=document.querySelector("#importTAPDIssue");if(tapdImport)tapdImport.hidden=!currentProject()?.tapdWorkspaceId;
  watchClarifyingIssues();
  const accessibleProjectIds=new Set((state.data.projects||[]).map(p=>p.id));
  const projectIssues=state.projectFilter
    ?(state.data.issues||[]).filter(i=>i.projectId===state.projectFilter)
    :(state.data.issues||[]).filter(i=>!i.projectId||accessibleProjectIds.has(i.projectId));
  renderProjectContext(projectIssues, state.issueSnapshotReady);
  renderIssueAssigneeFilter(projectIssues);
  const loadStatus=$('#issueLoadStatus');
  const board=$('#issueBoard');
  if(loadStatus){
    const error=Boolean(state.issueSnapshotError);
    loadStatus.hidden=state.issueSnapshotReady&&!error&&!refreshIssuesPending;
    loadStatus.querySelector('[data-issue-load-message]').textContent=error
      ? state.issueSnapshotReady?lfT('刷新失败，显示上次加载的需求。','Refresh failed. Showing the last loaded requirements.'):lfT('无法加载需求。','Could not load requirements.')
      : state.issueSnapshotReady?lfT('正在刷新需求…','Refreshing requirements…'):lfT('正在加载需求…','Loading requirements…');
    const retry=loadStatus.querySelector('[data-issue-retry]');
    retry.hidden=!error;
    retry.onclick=()=>refreshIssues();
  }
  board.setAttribute('aria-busy',String(!state.issueSnapshotReady&&!state.issueSnapshotError));
  if(!state.issueSnapshotReady){
    board.classList.remove('kanban-mode');
    board.replaceChildren();
    renderIssueBulkActions([]);
    return;
  }
  const statusSel=$('#issueStatusFilter');if(statusSel&&statusSel.value!==state.issueStatusFilter)statusSel.value=state.issueStatusFilter||'';
  const issues=filteredIssues();
  syncIssueSelection(issues);
  const paged=state.issueView==='kanban'?null:paginateList('issues',issues);
  const visibleIssues=paged?paged.items:issues;
  renderIssueBulkActions(visibleIssues);
  $$('[data-issue-view]').forEach(b=>b.classList.toggle('active',b.dataset.issueView===state.issueView));
  board.classList.toggle('kanban-mode',state.issueView==='kanban');
  const noProjects=!(state.data.projects||[]).length;
  const filtered=!!(state.sourceFilter||state.issueAssigneeFilter||state.issueStatusFilter||state.issueRunFilter);
  const [emptyTitle,emptyHint]=issueListEmptyState({noProjects,filtered});
  const empty=`<div class="issue-table-empty">${huiIcon('search')}<b>${emptyTitle}</b><p>${emptyHint}</p></div>`;
  if(state.issueView==='kanban'){
    if(!issues.length&&(filtered||state.issueQuery||noProjects)){
      board.classList.remove('kanban-mode');
      board.innerHTML=`<div class="issue-table-card">${empty}</div>`;
    }else{
      board.innerHTML=renderIssueKanban(issues);
      bindIssueKanban();
    }
    bindIssueSelection(visibleIssues);
    return;
  }
  const keyWidth=issueKeyColumnWidth(paged.items);
  const pager=pagerHTML('issues',paged)||(paged.total?`<nav class="pager pager-summary" aria-label="${lfT('分页','Pagination')}"><span class="pager-meta">${lfT(`共 ${paged.total} 条`,`${paged.total} ${paged.total===1?'item':'items'} in total`)}</span></nav>`:'');
  board.innerHTML=`<div class="issue-table-card"><div class="issue-table-scroll"><div class="issue-table${state.issueSelectionMode?' issue-table-selectable':''}" data-page-anchor="issues" style="--issue-col-key:${keyWidth}"><div class="issue-table-row issue-table-head" role="row">${state.issueSelectionMode?`<div class="issue-select-cell">${issueSelectAllCheckbox(lfT('全选本页可删除的需求','Select all deletable requirements on this page'))}</div>`:''}<span>${lfT('编号','ID')}</span><span>${lfT('标题','Title')}</span><span>${lfT('来源','Source')}</span><span>${lfT('责任人','Assignee')}</span><span>${lfT('仓库','Repository')}</span><span>${lfT('优先级','Priority')}</span><span>${lfT('关联 LOOP','Linked LOOP')}</span><span>${lfT('需求状态','Requirement status')}</span><span>${lfT('当前环节','Current stage')}</span><span>${lfT('进度','Progress')}</span><span>${lfT('操作','Actions')}</span></div><div class="issue-table-body">${paged.items.map(issueRow).join('')||empty}</div></div></div>${pager}</div>`;
  $$('.issue-table-row[data-id]').forEach(el=>el.onclick=()=>openIssueDetail(el.dataset.id));
  bindIssueRowActions(board);
  bindPager(board);
  bindIssueSelection(visibleIssues);
}

let clarifyPoll=null;
function watchClarifyingIssues(){
  const busy=(state.data.issues||[]).some(i=>i.clarification?.status==='analyzing')||issueClarifyJobs.size>0;
  if(busy&&!clarifyPoll)clarifyPoll=setInterval(()=>{if(!document.hidden)refreshIssues()},4000);
  if(!busy&&clarifyPoll){clearInterval(clarifyPoll);clarifyPoll=null}
}

function issueKanbanCard(i){
  const {project:p,run,workflow:w}=issueExecution(i);
  const stage=issueCurrentStage(i);
  const progress=issueListProgress(i,run,w);
  const key=issueKeyLabel(i);
  const convo=conversationIssueProgress(i,run);
  // A conversation workspace is cancelled when its conversation is deleted; that is not a failure.
  const isFailed=!conversationWorkspaceIssue(i,run)&&Boolean(run&&(['failed','cancelled'].includes(run.status)||issueHasFailedNode(run)));
  const needsConfirm=clarificationNeedsConfirm(i);
  const cardTone=needsConfirm?' needs-confirm':(isFailed?' needs-attention':'');
  return `<article class="kanban-card${cardTone}" draggable="true" data-id="${escapeHTML(i.id)}">
    <div class="kanban-card-top"><b>${escapeHTML(key)}</b>${issueSelectionCheckbox(i)}</div>
    <h4 title="${escapeHTML(i.title)}" data-i18n-data>${issueTitleMarkup(i.title)}</h4>
    <div class="kanban-card-meta">
      ${issuePriorityMarkup(i.priority)}
      <span class="kanban-stage ${stage.key}" title="${escapeHTML(stage.hint||'')}">${issueStageBadge(stage)}</span>
    </div>
    ${convo?`<div class="kanban-card-progress${convo.done?' done':convo.ended?' ended':''}" title="${escapeHTML(convo.title)}"><span>${escapeHTML(convo.text)}</span><div class="issue-progress-track"><i style="width:${convo.width}%"></i></div></div>`:`<div class="kanban-card-progress${progress.pct>=100&&!isFailed?' done':''}"><span>${progress.done}/${progress.total||'—'} · ${progress.pct}%</span><div class="issue-progress-track"><i style="width:${progress.pct}%"></i></div></div>`}
    <div class="kanban-card-actions">${issueActionButtons(i)}</div>
  </article>`;
}

function renderIssueKanban(issues){
  return `<div class="kanban-board">${issueStatuses.map(([status])=>{
    const col=issues.filter(i=>(i.status||'backlog')===status);
    return `<section class="kanban-column" data-status="${status}">
      <header>${huiIcon(issueStatusIcon(status))}<b>${issueStatusLabel(status)}</b><span>${col.length}</span></header>
      <div class="kanban-column-body">${col.map(issueKanbanCard).join('')||`<div class="kanban-empty">${huiIcon('check')}${lfT('暂无卡片','No cards')}</div>`}</div>
    </section>`;
  }).join('')}</div>`;
}

let kanbanDragMoved=false;
function bindIssueKanban(){
  $$('.kanban-card').forEach(card=>{
    card.ondragstart=e=>{
      kanbanDragMoved=false;
      e.dataTransfer.setData('text/plain',card.dataset.id);
      e.dataTransfer.effectAllowed='move';
      card.classList.add('dragging');
    };
    card.ondrag=()=>{kanbanDragMoved=true};
    card.ondragend=()=>card.classList.remove('dragging');
    card.onclick=()=>{if(kanbanDragMoved){kanbanDragMoved=false;return}openIssueDetail(card.dataset.id)};
  });
  bindIssueRowActions($('#issueBoard'));
  $$('.kanban-column').forEach(col=>{
    col.ondragover=e=>{e.preventDefault();e.dataTransfer.dropEffect='move';col.classList.add('drop-target')};
    col.ondragleave=e=>{if(!col.contains(e.relatedTarget))col.classList.remove('drop-target')};
    col.ondrop=async e=>{
      e.preventDefault();
      col.classList.remove('drop-target');
      const id=e.dataTransfer.getData('text/plain');
      const issue=(state.data.issues||[]).find(i=>i.id===id);
      const next=col.dataset.status;
      if(!issue||(issue.status||'backlog')===next)return;
      const prev=issue.status;
      issue.status=next;
      renderIssues();
      try{
        await persistIssue(issue);
        toast(lfT('状态已更新','Status updated'),'ok');
      }catch(err){
        issue.status=prev;
        renderIssues();
        toast(err.message,'err');
      }
    };
  });
}
function issueStatusLabel(value){return ({backlog:lfT('待规划','Backlog'),todo:lfT('待处理','Todo'),in_progress:lfT('进行中','In progress'),in_review:lfT('评审中','In review'),done:lfT('已完成','Done'),blocked:lfT('已阻塞','Blocked'),cancelled:lfT('已取消','Cancelled'),closed:lfT('已关闭','Closed')}[value]||value||'—')}
function issueStatusIcon(value){return ({backlog:'circle',todo:'clock',in_progress:'user-hold',in_review:'pending-review',done:'check',closed:'close',blocked:'alert',cancelled:'close'}[value]||'circle')}
function huiIcon(name,cls=''){return `<svg class="agent-icon harness-icon${cls?` ${cls}`:''}" data-icon="${escapeHTML(name)}" width="14" height="14" aria-hidden="true" focusable="false"></svg>`}
// stage.key alone is not enough: the "Closed" label shares the closed key with merged deliveries.
// Stage labels are matched in both languages because producers (issue-model.js) localize them.
function issueStageTone(stage){
  const key=stage?.key||'',label=String(stage?.label||'');
  if(key==='active')return /排队|queued/i.test(label)? // i18n:zh-compat
    {tone:'info',icon:'clock'}:{tone:'info',icon:'lamp'};
  if(key==='waiting')return {tone:'warn',icon:'user-hold'};
  if(key==='confirm')return {tone:'warn',icon:'pending-review'};
  if(key==='clarifying')return {tone:'warn',icon:'user-hold'};
  if(key==='attention')return {tone:'error',icon:'alert'};
  if(key==='closed')return ['已完成','交付闭环','MR 已合入','已合入基线','Completed','Delivered','MR merged','Merged into baseline'].includes(label)? // i18n:zh-compat
    {tone:'success',icon:'check'}:{tone:'neutral',icon:'close'};
  return {tone:'neutral',icon:'circle'};
}
function issueStageBadge(stage){
  const {tone,icon}=issueStageTone(stage);
  const mark=icon==='lamp'?'<span class="hui-lamp" aria-hidden="true"><i></i></span>':huiIcon(icon);
  return `<span class="hui-badge" data-tone="${tone}" data-stage-icon="${icon}">${mark}<span class="hui-badge-label">${escapeHTML(stage?.label||'')}</span></span>`;
}
function issuePriorityMarkup(value){
  const pri=value||'medium';
  const icon={urgent:'priority-bolt',high:'priority-high',medium:'priority-medium',low:'priority-low'}[pri]||'priority-medium';
  return `<span class="issue-priority ${escapeHTML(pri)}">${huiIcon(icon)}<span>${issuePriorityLabel(pri)}</span></span>`;
}
// Source: GitHub, Gongfeng and TAPD are synced from outside; everything else counts as created on the platform. Values stay in step with the source filter.
function issueSourceLabel(i){
  const s=metricsIssueSource(i);
  if(s==='github')return 'GitHub';
  if(s==='gongfeng')return lfT('工蜂','Gongfeng');
  if(s==='tapd')return 'TAPD';
  return lfT('平台新建','Platform');
}
function issueSourceMarkup(i){
  const s=metricsIssueSource(i)||'local';
  const tone=s==='github'?'github':s==='gongfeng'?'gongfeng':s==='tapd'?'tapd':'local';
  const label=issueSourceLabel(i);
  return `<span class="issue-source-chip tone-${tone}" title="${lfT('需求来源：','Requirement source: ')}${escapeHTML(label)}">${escapeHTML(label)}</span>`;
}
// Matches the top bar and project members: reuse the shared avatar component (real photo with an initial fallback) instead of drawing the surname.
function issueOwnerAvatar(i){
  if(!i.assigneeUserId&&i.assigneeId&&i.assigneeType==='agent')return `<span class="hui-avatar is-agent" aria-hidden="true">${huiIcon('robot')}</span>`;
  // With no assignee only the "Unassigned" text is shown; no placeholder avatar box is drawn.
  if(!i.assigneeUserId&&!i.assigneeId)return '';
  const user=i.assigneeUserId?userById(i.assigneeUserId):null;
  if(!user)return `<span class="hui-avatar is-empty" aria-hidden="true">${huiIcon('user')}</span>`;
  return `<span class="issue-assignee-avatar">${userAvatarHTML(user,48)}</span>`;
}
function issueStatusText(issue){
  return issueStatusLabel(issueStatusBucket(issue));
}
function issueWaitingToExecute(i){
  if(!i||issueManuallyClosed(i)||issueTrackerClosed(i)||deliveryLocked(i)||issueInPlanning(i)||issueFinished(i))return false;
  const status=i.status||'backlog';
  if(status==='done'||status==='cancelled')return false;
  if(status==='todo')return true;
  // "To do" only adds backlog items that have not entered the business flow; in-progress, in-review and
  // blocked items must stay in their own status filters, even when they have no run yet.
  if(status!=='backlog')return false;
  const stage=issueCurrentStage(i);
  return stage.key==='not_started'||stage.key==='clarifying'||stage.label==='等待执行'||stage.label==='Waiting to run'; // i18n:zh-compat
}
function issueFinished(i){
  if(!i)return false;
  if(issueMergedDelivery(i))return true;
  if(issueManuallyClosed(i)||issueTrackerClosed(i))return false;
  if(deliveryLocked(i))return deliveryLockedCode(i)!=='closed';
  if(issueExternallyDone(i))return true;
  const {run}=issueExecution(i);
  if(run?.status==='succeeded')return true;
  return !run&&(i.status||'')==='done';
}
function issueStatusBucket(issue){
  if(!issue)return 'backlog';
  if((issue.status==='closed'||issueTrackerClosed(issue))&&!issueMergedDelivery(issue))return 'closed';
  const stage=issueCurrentStage(issue);
  if(stage.key==='closed'){
    const label=stage.label||'';
    // i18n:zh-compat: the Chinese labels are kept so old callers and fixtures keep working.
    if(['已关闭','关闭','MR 已关闭','工蜂已关闭','Closed','MR closed','Closed in Gongfeng'].includes(label))return 'closed';
    if(['已完成','交付闭环','MR 已合入','已合入基线','Completed','Delivered','MR merged','Merged into baseline'].includes(label))return 'done';
  }
  return issue.status||'backlog';
}
function issueMatchesStatusFilter(issue,filter){
  return !filter||issueStatusBucket(issue)===filter;
}
function issuePriorityLabel(value){return ({urgent:lfT('紧急','Urgent'),high:lfT('高','High'),medium:lfT('中','Medium'),low:lfT('低','Low')}[value]||value||'—')}
function taskStatusLabel(value){return ({queued:lfT('排队中','Queued'),dispatched:lfT('已调度','Scheduled'),running:lfT('运行中','Running'),completed:lfT('已完成','Completed'),failed:lfT('失败','Failed'),cancelled:lfT('已取消','Cancelled')}[value]||value||'—')}
function issueKeyLabel(i){
  return issueKeyFor(i,(state.data.projects||[]).find(x=>x.id===i?.projectId));
}
function issueKeyMarkup(i){
  const raw=String(issueKeyLabel(i)||'');
  const m=raw.match(/^(.*?)(\d+)$/);
  if(!m) return `<span class="issue-key-num">${escapeHTML(raw)}</span>`;
  return `<span class="issue-key-prefix">${escapeHTML(m[1])}</span><span class="issue-key-num">${escapeHTML(m[2])}</span>`;
}
function issueKeyColumnWidth(issues){
  let maxLen=0;
  for(const i of (issues||[])){
    const len=String(issueKeyLabel(i)||'').length;
    if(len>maxLen)maxLen=len;
  }
  if(maxLen>=10)return '120px';
  if(maxLen>=7)return '96px';
  return '76px';
}
function issueTagTone(tag){
  const t=String(tag||'').toLowerCase();
  // i18n:zh-compat: tags written in Chinese keep their tone; English equivalents are matched too.
  if(/bug|缺陷|故障|defect|incident/.test(t)) return 'danger';
  if(/巡检|监控|告警|inspection|monitor|alert/.test(t)) return 'warn';
  if(/mr|审查|review/.test(t)) return 'accent';
  if(/前端|ui|交互|frontend|front-end/.test(t)) return 'cyan'; // i18n:zh-compat
  return 'neutral';
}
function issueTitleMarkup(title){
  const tags=[];
  let rest=String(title||'');
  const re=/^\s*(?:\[([^[\]【】]{1,24})\]|【([^[\]【】]{1,24})】)\s*/;
  let m;
  while((m=rest.match(re))){tags.push(m[1]||m[2]);rest=rest.slice(m[0].length)}
  rest=rest.trim()||title||'';
  const pills=tags.map(t=>`<span class="issue-title-tag tone-${issueTagTone(t)}" title="${escapeHTML(t)}">${escapeHTML(t)}</span>`).join('');
  return `${pills}<b title="${escapeHTML(title||'')}">${escapeHTML(rest)}</b>`;
}
function issueListProgress(i,run,w){
  const raw=run?runProgress(run):{done:0,total:w?.nodes?.length||0,pct:0};
  const forgedClose=deliveryLocked(i)&&String(i?.deliveryMrState||'').toLowerCase()==='closed'&&!deliveryMRLinked(i);
  if((deliveryLocked(i)&&!forgedClose)||gongfengIssueClosed(i)||run?.status==='succeeded'){
    const total=raw.total||w?.nodes?.length||Object.keys(run?.nodes||{}).length||raw.done||0;
    return {done:total||raw.done,total:total||raw.done,pct:100};
  }
  return raw;
}
function issueRow(i){
  const {project:p,run,workflow:w}=issueExecution(i),boundRepos=(state.data.repositories||[]).filter(x=>(i.repositoryIds||[]).includes(x.id)||x.id===i.repositoryId||(!((i.repositoryIds||[]).length||i.repositoryId)&&x.id===p?.defaultRepositoryId)),issueRepos=[boundRepos.find(x=>x.id===i.repositoryId),...boundRepos.filter(x=>x.id!==i.repositoryId)].filter(Boolean),repo=issueRepos[0],repoLabel=issueRepos.length>1?lfT(`${repo?.name||'未绑定'} 等${issueRepos.length}个`,`${repo?.name||'Not bound'} +${issueRepos.length-1} more`):repo?.name||lfT('未绑定','Not bound'),health=issueRunHealth(i),stage=issueCurrentStage(i),progress=issueListProgress(i,run,w);
  const sop=issueSOPLabel(i);
  const laneDots=issueLaneDots(i);
  const convo=conversationIssueProgress(i,run);
  const isFailed=!conversationWorkspaceIssue(i,run)&&Boolean(run&&(['failed','cancelled'].includes(run.status)||issueHasFailedNode(run)));
  const needsConfirm=clarificationNeedsConfirm(i);
  let progressText=`${progress.pct}%`;
  let progressCls='';
  let progressTitle=lfT(`${progress.done}/${progress.total||0} 节点`,`${progress.done}/${progress.total||0} ${(progress.total||0)===1?'step':'steps'}`);
  let trackWidth=progress.pct;
  if(convo){
    progressText=convo.text;
    progressCls=convo.done?' done':convo.ended?' ended':'';
    trackWidth=convo.width;
    progressTitle=convo.title;
  }else if(isFailed){
    progressText=lfT('失败','Failed');
    progressCls=' fail';
    trackWidth=0;
    progressTitle=lfT(`门禁或脚本执行失败（${progress.done}/${progress.total||0} 节点）`,`Gate or script failed (${progress.done}/${progress.total||0} ${(progress.total||0)===1?'step':'steps'})`);
  }else if(needsConfirm){
    progressText=lfT('需要确认结论','Summary needs confirmation');
    progressCls=' confirm';
    trackWidth=100;
    progressTitle=lfT('澄清已完成，需要确认结论后再触发 LOOP','Clarification is done; confirm the summary before triggering a LOOP');
  }else if(progress.pct>=100){
    progressCls=' done';
  }
  const rowTone=needsConfirm?' needs-confirm':(isFailed?' needs-attention':'');
  const owner=issueOwnerSummary(i);
  const pri=i.priority||'medium',status=issueStatusText(i);
  return `<div class="issue-table-row${rowTone}" role="row" data-id="${escapeHTML(i.id)}">${state.issueSelectionMode?`<div class="issue-select-cell">${issueSelectionCheckbox(i)}</div>`:''}<div class="issue-key-cell" title="${escapeHTML(String(issueKeyLabel(i)||''))}">${issueKeyMarkup(i)}</div><div class="issue-title-cell">${issueTitleMarkup(i.title)}</div><div class="issue-source-cell">${issueSourceMarkup(i)}</div><div class="issue-assignee-cell" title="${escapeHTML(owner)}">${issueOwnerAvatar(i)}<span class="issue-assignee-name">${escapeHTML(owner)}</span></div><div class="issue-repository-cell" title="${escapeHTML(issueRepos.map(r=>r.name).join(lfT('、',', '))||lfT('未绑定','Not bound'))} · ${escapeHTML(i.baseBranch||repo?.defaultBranch||'')}">${escapeHTML(repoLabel)}</div><div class="issue-priority-cell">${issuePriorityMarkup(pri)}</div><div class="issue-workflow-cell" title="${escapeHTML(sop)}">${escapeHTML(sop)}${laneDots}</div><div class="issue-status-cell" title="${escapeHTML(status)}">${escapeHTML(status)}</div><div class="issue-stage-cell ${stage.key}" title="${escapeHTML(stage.hint)}">${issueStageBadge(stage)}</div><div class="issue-progress-cell${progressCls}" title="${escapeHTML(progressTitle)}"><b>${escapeHTML(progressText)}</b><span class="issue-progress-track"><i style="width:${trackWidth}%"></i></span></div><div class="issue-actions-cell">${issueActionButtons(i)}</div></div>`;
}

let refreshIssuesPending=null;
function refreshIssues(){
  if(refreshIssuesPending)return refreshIssuesPending;
  const opt={silent:true};
  state.issueSnapshotError='';
  refreshIssuesPending=Promise.all([api('/api/issues',opt),api('/api/tasks',opt),api('/api/runs',opt)])
    .then(results=>{
      const [issues,tasks,runs]=results.map(result=>result===null?[]:result);
      if(![issues,tasks,runs].every(Array.isArray))throw new Error(lfT('需求数据格式无效','Invalid requirement data'));
      Object.assign(state.data,{issues,tasks,runs});
      state.issueSnapshotReady=true;
      updateApprovalBadge();
      refreshOpenIssue(issues,runs,opt);
    })
    .catch(error=>{
      state.issueSnapshotError=error.message||lfT('无法加载需求','Could not load requirements');
      if(activeViewName()!=='issues')toast(state.issueSnapshotError,'err');
    })
    .finally(()=>{refreshIssuesPending=null;renderIssues()});
  if(activeViewName()==='issues')renderIssues();
  return refreshIssuesPending;
}
async function refreshOpenIssue(issues,runs,opt){
  const detail=state.issueDetailData;
  if(!state.drawerOpen||!detail?.issue?.id)return;
  const id=detail.issue.id,item=issues.find(entry=>entry.id===id);
  if(!item)return;
  const previousChanges=new Map((detail.issue.operations||[]).filter(op=>op.changes?.length).map(op=>[issueOperationKey(op),op.changes]));
  const operations=item.operations?.map(op=>({...op,changes:op.changes||previousChanges.get(issueOperationKey(op))}))??detail.issue.operations;
  const issue={...item,operations};
  const task=latestIssueTask(issue);
  const runId=task?.runId||latestIssueRun(issue,task)?.id;
  const run=runId?runs.find(item=>item.id===runId):null;
  const keepClarifyStream=state.issueDetailTab==='clarify'&&detail.issue.clarification?.status==='analyzing'&&issue.clarification?.status==='analyzing';
  detail.issue=issue;
  detail.task=task;
  if(run){
    const previous=detail.run;
    detail.run=previous?.id===run.id&&previous.workflowSnapshot?.nodes?.length?{...previous,...run,workflowSnapshot:previous.workflowSnapshot}:run;
  }
  try{
    const snapshot=await api(`/api/issues/${encodeURIComponent(id)}/requirement`,opt);
    if(snapshot&&detail.issue===issue)detail.requirement=snapshot;
  }catch{}
  if(!keepClarifyStream&&state.drawerOpen&&state.issueDetailData===detail&&detail.issue===issue)renderIssueDetailTab();
}
function fillIssueRepositories(projectId,selected){
  const f=$('#issueForm'),project=(state.data.projects||[]).find(p=>p.id===projectId),repos=(state.data.repositories||[]).filter(r=>r.projectId===projectId),box=$('#issueRepoChecks');
  if(!box)return;
  const def=project?.defaultRepositoryId;
  const sel=Array.isArray(selected)?selected:(selected?[selected]:repos.map(r=>r.id));
  box.innerHTML=repos.map(r=>{
    const checked=sel.includes(r.id)?' checked':'';
    return `<label class="repo-check"><input type="checkbox" value="${escapeHTML(r.id)}"${checked}><span>${escapeHTML(r.name)} · ${escapeHTML(r.defaultBranch)}${r.id===def?lfT('（默认）',' (default)'):''}</span></label>`;
  }).join('');
}
function selectedIssueRepositoryIds(){
  return [...document.querySelectorAll('#issueRepoChecks input[type="checkbox"]:checked')].map(i=>i.value).filter(Boolean);
}
// Older records stored the configured main branch in baseBranch automatically.
// Apply compatibility only when reading saved issues, never to new form input.
function storedIssueWorkBranch(issue){
  const project=(state.data.projects||[]).find(p=>p.id===issue.projectId);
  const ids=[...new Set([...(issue.repositoryIds||[]),issue.repositoryId].filter(Boolean))];
  if(!ids.length&&project?.defaultRepositoryId)ids.push(project.defaultRepositoryId);
  if(ids.length!==1)return '';
  const repo=(state.data.repositories||[]).find(r=>r.id===ids[0]);
  if(issue.repositoryBranches)return String(issue.repositoryBranches[ids[0]]||'').trim();
  const branch=String(issue.baseBranch||'').trim();
  return branch===String(repo?.defaultBranch||'').trim()?'':branch;
}
function updateIssueBaseBranchInput(input,hint,repositoryIds){
  if(!input)return;
  const repos=(state.data.repositories||[]).filter(r=>(repositoryIds||[]).includes(r.id));
  const ids=JSON.stringify(repos.map(r=>r.id).sort());
  if(repos.length!==1||(input.dataset.repositoryIds&&input.dataset.repositoryIds!==ids))input.value='';
  input.dataset.repositoryIds=ids;
  input.disabled=repos.length!==1;
  const mainBranch=repos.length===1?repos[0].defaultBranch:'';
  input.placeholder=mainBranch?lfT(`留空从主分支 ${mainBranch} 新建`,`Leave blank to create from the main branch ${mainBranch}`):lfT('留空从各仓库配置的主分支新建','Leave blank to create from each repository\'s configured main branch');
  if(hint)hint.textContent=repos.length!==1?lfT('指定继续开发分支时请选择一个仓库；留空从各仓库配置的主分支分别新建工作分支。','To continue on a specific branch, select a single repository. Leave blank to create a work branch from each repository\'s configured main branch.'):lfT('留空从配置主分支新建工作分支；填写时直接继续该已有分支，不新建。','Leave blank to create a work branch from the configured main branch. If you enter a branch, work continues on that existing branch instead of creating a new one.');
}
function refreshIssueBaseBranchInput(){
  renderIssueRepositoryBranchInputs($('#issueForm')?.elements.baseBranch,$('#issueBaseBranchHint'),$('#issueRepositoryBranches'),selectedIssueRepositoryIds());
}
function selectedIssueRepositoryBranches(input,host){
  const branches={};
  let ids=[];try{ids=JSON.parse(input?.dataset.repositoryIds||'[]')}catch{}
  if(ids.length===1)branches[ids[0]]=input.value.trim();
  host?.querySelectorAll('[data-repository-branch]').forEach(el=>{branches[el.dataset.repositoryBranch]=el.value.trim()});
  return branches;
}
function renderIssueRepositoryBranchInputs(input,hint,host,repositoryIds,branches){
  if(!input||!host)return;
  branches=branches||selectedIssueRepositoryBranches(input,host);
  const repos=repositoryIds.map(id=>(state.data.repositories||[]).find(r=>r.id===id)).filter(Boolean);
  updateIssueBaseBranchInput(input,hint,repositoryIds);
  input.hidden=repos.length>1;
  if(repos.length===1)input.value=branches[repos[0].id]||'';
  host.hidden=repos.length<2;
  host.innerHTML=repos.length<2?'':repos.map(repo=>`<label class="repository-branch-row"><span>${escapeHTML(repo.name)}</span><input class="input" data-repository-branch="${escapeHTML(repo.id)}" aria-label="${escapeHTML(lfT(`${repo.name} 的继续开发分支`,`Branch to continue on for ${repo.name}`))}" value="${escapeHTML(branches[repo.id]||'')}" placeholder="${escapeHTML(repo.defaultBranch?lfT(`留空从主分支 ${repo.defaultBranch} 新建`,`Leave blank to create from the main branch ${repo.defaultBranch}`):lfT('留空从配置主分支新建','Leave blank to create from the configured main branch'))}" autocomplete="off"></label>`).join('');
  if(repos.length>1&&hint)hint.textContent=lfT('分别填写各仓库的已有功能分支，直接继续开发；留空的仓库从各自配置的主分支新建工作分支。','Enter an existing feature branch for each repository to continue on it. Repositories left blank get a new work branch from their configured main branch.');
}
function fillIssueAssignees(projectId,value=''){
  const f=$('#issueForm'),picker=$('#issueAssigneePicker');if(!f||!picker)return;
  const project=(state.data.projects||[]).find(p=>p.id===projectId),selected=Number(value)||Number(state.currentUser?.id)||Number(project?.ownerId)||0;
  picker.innerHTML=userCombobox('assigneeUserId',selected,lfT('使用项目 Owner','Use project Owner'));
  bindUserSearches(f);
}
// Editing from the detail drawer goes back to it, on the tab it came from,
// after save or cancel; editing from the list stays on the list.
function rememberIssueEditReturn(issueId,scrollTop){state.issueEditReturn={id:String(issueId),tab:state.issueDetailTab||'',scrollTop}}
function takeIssueEditReturn(id){const back=state.issueEditReturn;state.issueEditReturn=null;return back&&(!id||back.id===String(id))?back:null}
function returnFromIssueEdit(id,saved=false){
  const back=takeIssueEditReturn(id);
  if(back)openIssueDetail(back.id,back.tab||undefined,{scrollTop:back.scrollTop,saved});
  return !!back;
}
// The close button, Escape and the backdrop all cancel the editor the same way.
function cancelIssueEdit(){$('#issueModal').classList.remove('open');returnFromIssueEdit()}
function openIssue(issue=null){
  if(issue&&issueManuallyClosed(issue))return toast(lfT('请先重新打开需求再编辑','Reopen the requirement before editing'),'warn');
  state.issueEditReturn=null;
  state.selectedIssue=issue?.id||null;
  const f=$('#issueForm'),projects=state.data.projects||[];
  f.elements.projectId.innerHTML=projects.map(p=>`<option value="${p.id}">${escapeHTML(p.name)}</option>`).join('');
  f.elements.workflowId.innerHTML=`<option value="">${lfT('使用来源默认流程',"Use source's default LOOP")}</option>`+runnableWorkflowOptions().map(w=>`<option value="${w.id}">${escapeHTML(w.name)}</option>`).join('');
  const v=issue||{id:'',projectId:state.projectFilter||projects[0]?.id||'',title:'',description:'',priority:'medium',status:'backlog',workflowId:'',repositoryId:'',repositoryIds:[],baseBranch:''};
  ['id','projectId','title','description','priority','status','workflowId','baseBranch','tapdId'].forEach(k=>f.elements[k].value=v[k]||'');
  f.elements.baseBranch.value=storedIssueWorkBranch(v);
  f.elements.automationIgnored.checked=v.automationState==='ignored';
  fillIssueRepositories(v.projectId,(v.repositoryIds&&v.repositoryIds.length)?v.repositoryIds:(v.repositoryId?[v.repositoryId]:null));
  fillIssueAssignees(v.projectId,v.assigneeUserId||'');
  f.elements.workflowId.disabled=false;
  if(!f.elements.workflowId.value)f.elements.workflowId.value=defaultSOPForIssue(v);
  let workflowTouched=Boolean(v.workflowId);
  f.elements.workflowId.onchange=()=>{workflowTouched=true};
  delete f.elements.baseBranch.dataset.repositoryIds;
  renderIssueRepositoryBranchInputs(f.elements.baseBranch,$('#issueBaseBranchHint'),$('#issueRepositoryBranches'),selectedIssueRepositoryIds(),v.repositoryBranches||{[v.repositoryId]:storedIssueWorkBranch(v)});
  f.elements.projectId.onchange=()=>{fillIssueRepositories(f.elements.projectId.value);fillIssueAssignees(f.elements.projectId.value,'');renderIssueRepositoryBranchInputs(f.elements.baseBranch,$('#issueBaseBranchHint'),$('#issueRepositoryBranches'),selectedIssueRepositoryIds(),{})};
  $('#issueRepoChecks').onchange=refreshIssueBaseBranchInput;
  $('#issueModalTitle').textContent=issue?`${issueKeyFor(v,projects.find(p=>p.id===v.projectId))} ${v.title}`:lfT('新建工作项','New work item');
  const task=(state.data.tasks||[]).find(t=>t.id===v.latestTaskId);
  let stateHtml=task?lfT(`最近任务 ${escapeHTML(task.id)} · ${taskStatusLabel(task.status)} · Run ${escapeHTML(task.runId)}`,`Latest task ${escapeHTML(task.id)} · ${taskStatusLabel(task.status)} · Run ${escapeHTML(task.runId)}`):'';
  if(v.automationState==='ignored')stateHtml+=`${stateHtml?'<br>':''}${lfT('定时 LOOP：','Scheduled LOOP: ')}<b>${lfT('已忽略','Ignored')}</b>`;
  if(v.deliveryState==='merged')stateHtml+=`${stateHtml?'<br>':''}${lfT('交付状态：','Delivery status: ')}<b>${escapeHTML(deliveryLockedLabel(v))}${lfT('，需要重新打开后才能触发','. Reopen it to trigger again.')}</b>`;
  if(v.externalRef){stateHtml+=`<br>${lfT('外部来源: ','External source: ')}<b>${escapeHTML(v.externalRef.source)}</b> · <a href="${escapeHTML(safeURL(v.externalRef.externalUrl))}" target="_blank" rel="noopener noreferrer">${escapeHTML(v.externalRef.externalId)}</a> · ${lfT('状态: ','Status: ')}${escapeHTML(v.externalRef.externalState||'—')}`}
  $('#issueTaskState').innerHTML=stateHtml;
  const reopenBtn=$('#reopenDeliveredIssue'),dispatchBtn=$('#dispatchIssue');
  if(reopenBtn){
    const locked=issue&&deliveryLocked(v);
    reopenBtn.hidden=!locked;
    reopenBtn.onclick=locked?()=>reopenDeliveredIssue(issue.id):null;
  }
  if(dispatchBtn)dispatchBtn.style.display=issue&&!issueExecutionBlocked(v)?'':'none';
  const isNew=!issue?.id,box=$('#issueSyncTargetBox'),note=$('#issueBoundNote');
  const manualBinding=$('#issueManualTapdBinding');
  const showManualBinding=()=>{if(manualBinding)manualBinding.hidden=true};
  if(box){
    box.hidden=true;
    box.querySelectorAll('input[name="syncTarget"]').forEach(el=>{
      el.checked=isNew&&el.value==='local';
      el.required=isNew;
      el.onchange=()=>{showManualBinding();if(!workflowTouched)f.elements.workflowId.value=defaultSOPForIssue({source:el.value,kind:el.value==='gongfeng'?'issue':'requirement'})};
    });
  }
  showManualBinding();
  if(note){note.hidden=isNew||!v.externalRef;const text=$('#issueBoundNoteText');if(text&&v.externalRef){const src=v.externalRef.source==='github'?'GitHub Issue':v.externalRef.source==='tapd'?'TAPD':v.externalRef.source==='gongfeng'?'Gongfeng Issue':lfT('外部','External');const id=v.externalRef.externalIid||v.externalRef.externalId||'';text.innerHTML=lfT(`已关联 ${src} <b>${escapeHTML(String(id))}</b>。保存只改本平台记录，不会回写外部单据。`,`Linked to ${src} <b>${escapeHTML(String(id))}</b>. Saving only changes this platform's record; nothing is written back to the external item.`)}}
  const submit=document.querySelector('#issueForm button[type="submit"]');
  if(submit)submit.textContent=isNew?lfT('创建需求','Create requirement'):lfT('保存','Save');
  $('#issueModal').classList.add('open');
}
function issueFromForm(){
  const f=$('#issueForm'),id=f.elements.id.value,old=canonicalIssue(id);
  const assigneeUserId=Number(f.elements.assigneeUserId?.value)||0;
  const syncTarget=document.querySelector('#issueForm [name="syncTarget"]:checked')?.value||'';
  const source=old.source||(id?'local':syncTarget);
  const workflowId=f.elements.workflowId.value||defaultSOPForIssue({...old,source});
  const repositoryIds=selectedIssueRepositoryIds(),status=f.elements.status.value;
  const closeSource=status==='closed'?(old.status==='closed'?old.closeSource||'manual':'manual'):'';
  return {...old,id,projectId:f.elements.projectId.value,title:f.elements.title.value.trim(),description:f.elements.description.value,priority:f.elements.priority.value,status,closeSource,automationState:f.elements.automationIgnored.checked?'ignored':'eligible',source,workflowId,repositoryId:repositoryIds[0]||'',repositoryIds,baseBranch:f.elements.baseBranch.value.trim(),repositoryBranches:selectedIssueRepositoryBranches(f.elements.baseBranch,$('#issueRepositoryBranches')),assigneeUserId,tapdId:source==='local'?f.elements.tapdId.value.trim():'',externalRef:trackerRefOf(old)||old.externalRef||undefined};
}

// ParseGongfengRepoURL stays in step with the backend domain.ParseGongfengRepoURL:
// it parses a pasted repository link or clone address into a uniform repository record.
// repoDisplayPath shows host/path for a parsed repository, e.g. github.com/owner/name.
function repoDisplayPath(info,fallback=''){return info?.provider==='ssh'?(info.project||info.cloneUrl||fallback):info?.webUrl?String(info.webUrl).replace(/^https?:\/\//,''):String(fallback||'')}
function repoProviderLabel(info){
  const labels={ssh:'Git SSH',http:'Git HTTP',https:'Git HTTPS',github:'GitHub',gongfeng:lfT('工蜂','Gongfeng')};
  return labels[info?.provider]||'Git';
}
function parseGongfengRepoURL(raw){
  const sshInfo=globalThis.LoopForgeGitSSH?.(raw);if(sshInfo)return sshInfo;
  if(globalThis.LoopForgeExplicitHTTPClone(raw))return globalThis.LoopForgeGitHTTPRepository(raw);
  const managed=globalThis.LoopForgeGongfengRepository?.(raw,state.data?.gongfengHost);if(managed)return managed;
  let publicURL=String(raw||'').trim().replace(/^git clone /,'').replace(/^github:/,'https://github.com/').replace(/^(?:git@github\.com:|ssh:\/\/git@github\.com(?::22)?\/)/,'https://github.com/');
  if(publicURL.startsWith('github.com/'))publicURL='https://'+publicURL;
  try{const u=new URL(publicURL);if(u.hostname==='github.com'&&!u.username&&!u.password&&['http:','https:'].includes(u.protocol)){const parts=u.pathname.split('/').filter(Boolean),owner=parts[0],name=(parts[1]||'').replace(/\.git$/,'');if(parts.length>=2&&/^[A-Za-z0-9_.-]+$/.test(owner)&&/^[A-Za-z0-9_.-]+$/.test(name)&&!['.','..'].includes(owner)&&!['.','..'].includes(name))return {project:'github:'+owner+'/'+name,name,webUrl:'https://github.com/'+owner+'/'+name,cloneUrl:'https://github.com/'+owner+'/'+name+'.git',provider:'github'}}}catch(_){}

  return globalThis.LoopForgeGitHTTPRepository(raw);
}
// fillRepositoryFromLink fills the parsed result into empty fields; fields the user already filled are not overwritten.
function fillRepositoryFromLink(url,fill){
  const info=parseGongfengRepoURL(url);
  if(!info)return false;
  fill.gongfengProjectId=['ssh','http','https'].includes(info.provider)?'':info.project;
  if(!String(fill.name||'').trim())fill.name=info.name;
  fill.webUrl=info.provider==='ssh'&&fill.cloneUrl===info.cloneUrl?fill.webUrl:info.webUrl;
  fill.cloneUrl=info.cloneUrl;
  return true;
}
function renderRepositoryCredentialHint(){
  const host=$('#repositoryCredentialHint');if(!host)return;
  const remote=parseGongfengRepoURL($('#repositoryForm')?.elements.repoUrl?.value),ssh=remote?.provider==='ssh',user=userById(state.currentUser?.id)||{};
  host.classList.toggle('git-ssh-missing',ssh);
  host.classList.toggle('repository-credential-hint',!ssh);
  if(ssh){host.setAttribute('role','alert');return renderGitSSHMissingHint(host,remote)}
  host.sshHintVersion=(host.sshHintVersion||0)+1;
  host.hidden=false;
  host.removeAttribute('role');
  const configured=!!user.gitHttpCredentialsConfigured;
  const title=configured?lfT('已配置 Git 访问令牌','Git access token configured'):lfT('仓库可以先保存，代码任务还需要 Token','You can save the repository now; code tasks also need a token');
  const message=configured?lfT('请确认 Token 已获得目标仓库的访问和写入权限。LOOP 使用需求责任人的 Token，未指定时使用项目 Owner 的 Token。','Make sure the token has access to and write permission on the target repository. A LOOP uses the requirement assignee\'s token, or the project Owner\'s token when there is no assignee.'):lfT('使用仓库进行需求分析、访问私有代码或提交 PR 前，请先配置 Git 访问令牌。LOOP 使用需求责任人的 Token，未指定时使用项目 Owner 的 Token。','Configure a Git access token before using the repository for requirement analysis, private code access or opening PRs. A LOOP uses the requirement assignee\'s token, or the project Owner\'s token when there is no assignee.');
  host.dataset.configured=String(configured);
  host.innerHTML=`<div><b>${escapeHTML(title)}</b><p>${escapeHTML(message)}</p></div><button type="button" class="button ghost small" data-repository-configure-token>${configured?lfT('个人设置','Profile'):lfT('配置 Git 访问令牌','Configure Git access tokens')}</button>`;
  host.querySelector('[data-repository-configure-token]').onclick=()=>{
    $('#repositoryModal').classList.remove('open');gotoCredential('gitHttpCredentials');
  };
}
function renderRepositoryList(){renderRepositoryCredentialHint();const project=(state.data.projects||[]).find(p=>p.id===state.projectFilter),repos=(state.data.repositories||[]).filter(r=>r.projectId===state.projectFilter);$('#repositoryProjectHint').textContent=lfT(`当前项目：${project?.name||'—'}。粘贴 GitHub 链接或 Git SSH 地址；集成分支用于检查多个 LOOP 执行后是否存在合并冲突，可留空。`,`Current project: ${project?.name||'—'}. Paste a GitHub link or a Git SSH address. The integration branch is used to check for merge conflicts after several LOOPs run; it can be left blank.`);$('#repositoryList').innerHTML=repos.map(r=>`<button type="button" data-edit-repo="${escapeHTML(r.id)}"><b>${escapeHTML(r.name)}</b><span>${escapeHTML(r.gongfengProjectId||r.cloneUrl)} · ${lfT('主分支','Main branch')} ${escapeHTML(r.defaultBranch||'master')} · ${lfT('集成分支','Integration branch')} ${escapeHTML(r.integrateBranch||lfT('未配置','Not set'))}</span><em>${project?.defaultRepositoryId===r.id?lfT('默认仓库','Default repository'):lfT('编辑','Edit')}</em></button>`).join('')||`<p>${lfT('当前项目还没有绑定代码仓库。','This project has no code repositories bound yet.')}</p>`;$('#repositoryList').querySelectorAll('[data-edit-repo]').forEach(b=>b.onclick=()=>fillRepositoryForm((state.data.repositories||[]).find(r=>r.id===b.dataset.editRepo)))}
function fillRepositoryForm(repo={}){const f=$('#repositoryForm');['id','name','gongfengProjectId','webUrl','cloneUrl','localPath'].forEach(k=>{if(f.elements[k])f.elements[k].value=repo[k]||''});if(f.elements.repoUrl)f.elements.repoUrl.value=globalThis.LoopForgeGitRepositoryReference(repo);
  const nameField=$('#repositoryNameField');if(nameField)nameField.hidden=!repo.id;f.elements.defaultBranch.value=repo.defaultBranch||'master';f.elements.integrateBranch.value=repo.integrateBranch||'';const project=(state.data.projects||[]).find(p=>p.id===state.projectFilter);f.elements.makeDefault.checked=!project?.defaultRepositoryId||project.defaultRepositoryId===repo.id;if(f.elements.repoUrl){f.elements.repoUrl.oninput=renderRepositoryCredentialHint;f.elements.repoUrl.onchange=()=>{renderRepositoryCredentialHint();const form=f.elements,fill={name:form.name.value,gongfengProjectId:form.gongfengProjectId.value,webUrl:form.webUrl.value,cloneUrl:form.cloneUrl.value};if(fillRepositoryFromLink(form.repoUrl.value,fill)){form.name.value=fill.name;form.gongfengProjectId.value=fill.gongfengProjectId;form.webUrl.value=fill.webUrl;form.cloneUrl.value=fill.cloneUrl}}};renderRepositoryCredentialHint()}
function openRepositoryModal(){if(!state.projectFilter)return toast(lfT('请先选择项目','Select a project first'));gitSSHKeyCache=null;fillRepositoryForm();renderRepositoryList();$('#repositoryModal').classList.add('open')}
async function saveRepository(e){e.preventDefault();const f=e.currentTarget,project=(state.data.projects||[]).find(p=>p.id===state.projectFilter);if(f.elements.repoUrl){const fill={name:f.elements.name.value,gongfengProjectId:f.elements.gongfengProjectId.value,webUrl:f.elements.webUrl.value,cloneUrl:f.elements.cloneUrl.value};if(fillRepositoryFromLink(f.elements.repoUrl.value,fill)){f.elements.name.value=fill.name;f.elements.gongfengProjectId.value=fill.gongfengProjectId;f.elements.webUrl.value=fill.webUrl;f.elements.cloneUrl.value=fill.cloneUrl}}const payload={id:f.elements.id.value,projectId:state.projectFilter,provider:(parseGongfengRepoURL(f.elements.repoUrl?.value)?.provider||'gongfeng'),name:f.elements.name.value.trim(),gongfengProjectId:f.elements.gongfengProjectId.value.trim(),webUrl:f.elements.webUrl.value.trim(),cloneUrl:f.elements.cloneUrl.value.trim(),defaultBranch:f.elements.defaultBranch.value.trim(),integrateBranch:f.elements.integrateBranch.value.trim(),localPath:f.elements.localPath.value.trim(),repoUrl:f.elements.repoUrl?f.elements.repoUrl.value.trim():''};try{const repo=await api('/api/repositories',{method:payload.id?'PUT':'POST',body:JSON.stringify(payload)}),idx=(state.data.repositories||[]).findIndex(r=>r.id===repo.id);if(idx>=0)state.data.repositories[idx]=repo;else(state.data.repositories||(state.data.repositories=[])).push(repo);if(f.elements.makeDefault.checked&&project){const saved=await api('/api/projects',{method:'PUT',body:JSON.stringify({...project,defaultRepositoryId:repo.id})});if(saved&&saved.id){const pi=(state.data.projects||[]).findIndex(p=>p.id===saved.id);if(pi>=0)state.data.projects[pi]=saved;project.defaultRepositoryId=repo.id}else project.defaultRepositoryId=repo.id}fillRepositoryForm(repo);renderRepositoryList();renderIssues();toast(repo.provider==='ssh'?lfT('仓库已保存；检出和推送使用 Git SSH 密钥。','Repository saved. Checkout and push use your Git SSH key.'):(userById(state.currentUser?.id)||{}).gitHubCredentialConfigured?lfT('Git 仓库绑定已保存','Git repository binding saved'):lfT('仓库已保存；配置 Git 访问令牌 后才能进行代码交付。','Repository saved. Configure a Git access token before delivering code.'))}catch(err){toast(err.message)}}
function fillImportTAPDWorkflow(){
  const select=$('#importTAPDWorkflow');
  if(!select)return;
  const opts=runnableWorkflowOptions();
  const selected=defaultSOPForIssue({projectId:state.projectFilter,source:'tapd',kind:'requirement'});
  const chosen=opts.some(w=>w.id===selected)?selected:(opts[0]?.id||'');
  select.innerHTML=opts.map(w=>`<option value="${escapeHTML(w.id)}" ${w.id===chosen?'selected':''}>${escapeHTML(w.name)}</option>`).join('')||`<option value="">${lfT('暂无可选 LOOP','No LOOPs available')}</option>`;
}
function fillImportTAPDRepository(){
  const host=$('#importTAPDRepository');
  if(!host)return;
  host.dataset.ids='[]';
  const branches=$('#importTAPDRepositoryBranches');if(branches)branches.innerHTML='';
  renderImportTAPDRepositoryPicker();
}
function selectedImportTAPDRepositoryIds(){
  try{return JSON.parse($('#importTAPDRepository')?.dataset.ids||'[]')}catch{return []}
}
function setImportTAPDRepositoryIds(ids){
  const host=$('#importTAPDRepository');
  if(!host)return;
  const repos=(state.data.repositories||[]).filter(r=>r.projectId===state.projectFilter);
  const known=new Set(repos.map(r=>r.id));
  host.dataset.ids=JSON.stringify([...new Set((ids||[]).filter(id=>known.has(id)))]);
  renderImportTAPDRepositoryPicker();
}
function renderImportTAPDRepositoryPicker(){
  const host=$('#importTAPDRepository');
  if(!host)return;
  const repos=(state.data.repositories||[]).filter(r=>r.projectId===state.projectFilter);
  const selected=selectedImportTAPDRepositoryIds();
  const chosen=new Set(selected);
  const leftover=repos.filter(r=>!chosen.has(r.id));
  const tags=selected.map(id=>{
    const name=repos.find(r=>r.id===id)?.name||id;
    return `<button type="button" class="repo-picker-tag" data-remove-repo="${escapeHTML(id)}">${escapeHTML(name)}<span aria-hidden="true">×</span></button>`;
  }).join('');
  const options=leftover.map(r=>`<option value="${escapeHTML(r.id)}">${escapeHTML(r.name)}</option>`).join('');
  const placeholder=!repos.length?lfT('暂无可选仓库','No repositories available'):(!leftover.length?lfT('已全部选择','All selected'):lfT('选择仓库','Select repository'));
  host.innerHTML=`<div class="repo-picker-field">${tags}<select class="repo-picker-select"${leftover.length?'':' disabled'}><option value="">${placeholder}</option>${options}</select></div>`;
  host.querySelectorAll('[data-remove-repo]').forEach(b=>b.onclick=()=>setImportTAPDRepositoryIds(selected.filter(id=>id!==b.dataset.removeRepo)));
  const sel=host.querySelector('select');
  if(sel)sel.onchange=()=>{if(!sel.value)return;setImportTAPDRepositoryIds([...selected,sel.value])};
  renderIssueRepositoryBranchInputs($('#importTAPDBaseBranch'),$('#importTAPDBaseBranchHint'),$('#importTAPDRepositoryBranches'),selected);
}
function openImportTAPDModal(){
  if(!state.projectFilter)return toast(lfT('请先在顶部选择一个项目','Select a project at the top first'));
  const input=$('#importTAPDURL');if(input)input.value='';
  const baseBranch=$('#importTAPDBaseBranch');if(baseBranch)baseBranch.value='';
  fillImportTAPDWorkflow();
  fillImportTAPDRepository();
  $('#importTAPDModal').classList.add('open');
  setTimeout(()=>input?.focus(),0);
}
async function importTAPDStory(e){
  e.preventDefault();
  const url=$('#importTAPDURL')?.value.trim();
  if(!url)return toast(lfT('请粘贴 TAPD 工作项链接或分享文本','Paste a TAPD work item link or share text'));
  if(!state.projectFilter)return toast(lfT('请先选择项目','Select a project first'));
  const repositoryIds=selectedImportTAPDRepositoryIds();
  if(!repositoryIds.length)return toast(lfT('请至少选择一个代码仓库','Select at least one code repository'));
  const button=$('#confirmImportTAPD');
  try{
    if(button){button.disabled=true;button.textContent=lfT('正在导入…','Importing…')}
    const workflowId=$('#importTAPDWorkflow')?.value.trim();
    const baseBranch=$('#importTAPDBaseBranch')?.value.trim()||'';
    const repositoryBranches=selectedIssueRepositoryBranches($('#importTAPDBaseBranch'),$('#importTAPDRepositoryBranches'));
    const issue=await api('/api/issues/import-tapd',{method:'POST',body:JSON.stringify({projectId:state.projectFilter,url,workflowId:workflowId||undefined,repositoryIds,repositoryId:repositoryIds[0],baseBranch,repositoryBranches})});
    const idx=(state.data.issues||[]).findIndex(i=>i.id===issue.id);
    if(idx>=0)state.data.issues[idx]=issue;else (state.data.issues||(state.data.issues=[])).unshift(issue);
    $('#importTAPDModal').classList.remove('open');
    renderIssues();
    toast(lfT(`已导入 TAPD 工作项：${issue.title||issue.id}`,`Imported TAPD work item: ${issue.title||issue.id}`),'ok');
    if(issue.id)openIssueDetail(issue.id);
  }catch(err){toast(err.message)}
  finally{if(button){button.disabled=false;button.textContent=lfT('导入','Import')}}
}
function canonicalIssue(id){
  id=String(id||'').trim();
  if(!id)return {};
  return (state.data.issues||[]).find(i=>i.id===id)||(state.issueDetailData?.issue?.id===id?state.issueDetailData.issue:{})||{};
}
function trackerRefOf(issue){
  const ref=issue?.externalRef;
  if(ref&&(ref.externalId||ref.externalIid))return ref;
  return undefined;
}
async function persistIssue(issue){
  const id=String(issue.id||'').trim();
  const prior=canonicalIssue(id);
  const payload={...prior,...issue,id};
  if(prior.source)payload.source=prior.source;
  const bound=trackerRefOf(prior)||trackerRefOf(payload);
  if(bound)payload.externalRef=bound;
  else if(payload.externalRef&&!(payload.externalRef.externalId||payload.externalRef.externalIid))delete payload.externalRef;
  delete payload.syncTarget;
  delete payload.operations;
  const isNew=!id;
  if(isNew){
    const target=issue.syncTarget||document.querySelector('#issueForm [name="syncTarget"]:checked')?.value;
    if(!target)throw new Error(lfT('新建必须选择创建方式','Choose how to create it'));
    payload.syncTarget=target;
  }
  const saved=await api('/api/issues',{method:isNew?'POST':'PUT',body:JSON.stringify(payload)});
  rememberIssue(saved, id);
  return saved;
}
async function saveIssue(e){
  e.preventDefault();
  const button=e.currentTarget.querySelector('button[type="submit"]');
  try{
    button.disabled=true;
    button.textContent=lfT('正在保存…','Saving…');
    const saved=await persistIssue(issueFromForm());
    state.selectedIssue=saved.id;
    $('#issueModal').classList.remove('open');
    renderIssues();
    if(!returnFromIssueEdit(saved.id,true))toast(lfT('需求已保存','Requirement saved'));
  }catch(err){toast(err.message)}
  finally{button.disabled=false;button.textContent=lfT('保存','Save')}
}
async function dispatchIssue(){
  const button=$('#dispatchIssue'),form=$('#issueForm');
  if(button.disabled)return;
  button.disabled=true;
  try{
    const draft=issueFromForm(),blocked=issueExecutionBlocked(draft);
    if(blocked)return toast(blocked);
    button.textContent=lfT('正在保存…','Saving…');
    const issue=await persistIssue(draft);
    form.elements.id.value=issue.id;
    const workflowId=issue.workflowId||defaultSOPForIssue(issue);
    const rerun=(state.data.tasks||[]).some(task=>task.issueId===issue.id&&task.workflowId===workflowId);
    const message=rerun?lfT('需求已保存，确认后将从头开始一条新运行。','The requirement is saved. Confirm to start a new run from the first step.'):
      lfT('需求已保存，确认后启动运行。','The requirement is saved. Confirm to start the run.');
    if(!await confirmIssueDispatch(issue,{workflowId,rerun,message}))return;
    if(await dispatchIssueById(issue.id,rerun,workflowId))$('#issueModal').classList.remove('open');
  }catch(error){toast(error.message)}
  finally{
    button.disabled=false;
    button.textContent=lfT('启动 LOOP','Start LOOP');
  }
}
const issueDispatchInFlight=new Set();
async function dispatchIssueById(issueId,rerun=false,workflowId=''){
  if(issueDispatchInFlight.has(issueId))return null;
  const issue=(state.data.issues||[]).find(i=>i.id===issueId);
  const blocked=issueExecutionBlocked(issue);
  if(blocked){toast(blocked);return null}
  if(clarificationNeedsConfirm(issue)){
    openIssueDetail(issueId,'clarify');
    toast(lfT('请先确认澄清结论后再触发 LOOP','Confirm the clarification summary before triggering a LOOP'));
    return null;
  }
  issueDispatchInFlight.add(issueId);
  const sandboxStatus=sopSandboxPendingText(workflowId||issue?.workflowId||defaultSOPForIssue(issue));
  const dismiss=sandboxStatus?toast(sandboxStatus,'info',0):null;
  try{
    const task=await api(`/api/issues/${encodeURIComponent(issueId)}/dispatch`,{method:'POST',body:JSON.stringify({rerun,workflowId})});
    if(issue){
      issue.latestTaskId=task.id;
      issue.status='in_progress';
      if(issueWithoutSOP(issue)&&workflowId){issue.sopMode='';issue.workflowId=workflowId}
    }
    if(!state.data.tasks)state.data.tasks=[];
    const existingTaskIdx=state.data.tasks.findIndex(t=>t.id===task.id);
    if(existingTaskIdx>=0)state.data.tasks[existingTaskIdx]=task;
    else state.data.tasks.unshift(task);
    if(task.runId){
      startLiveRun(task.runId);
      try{
        const run=await api(`/api/runs/${encodeURIComponent(task.runId)}`,{silent:true});
        if(run?.id){
          if(!state.data.runs)state.data.runs=[];
          const index=state.data.runs.findIndex(r=>r.id===run.id);
          if(index>=0)state.data.runs[index]={...state.data.runs[index],...run};
          else state.data.runs=sortRunsDescending([run,...state.data.runs]);
        }
      }catch{}
    }
    renderIssues();
    await openIssueDetail(issueId,'sop');
    toast(rerun?lfT('已创建重新运行','Rerun created'):lfT('已启动 LOOP','LOOP started'),'ok');
    Promise.all([refreshIssues(),refreshRuns(true)]).catch(()=>{});
    setTimeout(()=>refreshIssues(),2000);
    setTimeout(()=>refreshIssues(),10000);
    return task;
  }catch(err){
    if(/澄清|clarif/i.test(err.message||'')){ // i18n:zh-compat
      state.issueDetailTab='clarify';openIssueDetail(issueId,'clarify')}
    toast(err.message,'err');
    return null;
  }finally{
    dismiss?.();
    issueDispatchInFlight.delete(issueId);
  }
}
function defaultSOPForIssue(issue){
  if(issueWithoutSOP(issue))return '';
  const projectId=issue?.projectId||state.projectFilter;
  const project=(state.data.projects||[]).find(p=>p.id===projectId);
  const projectSOP=(project?.workflowId||'').trim();
  const runnable=runnableWorkflowOptions();
  const inRunnable=id=>id&&runnable.some(w=>w.id===id);
  const knownSOP=id=>id&&(state.data.workflows||[]).some(w=>w.id===id);
  const projectFix=projectId?`${projectId}-issue-fix`:'';
  // When the project default LOOP is a platform starter template (such as the generic backend delivery LOOP a new project ships with),
  // Gongfeng defects use it by default too; older projects bound to a production LOOP keep their original default.
  const projectSOPDef=(state.data.workflows||[]).find(w=>w.id===projectSOP);
  const genericSOP=!!projectSOPDef&&!!projectSOPDef.generic;
  if(issue?.source==='gongfeng'||issue?.kind==='issue'){
    if(projectFix&&knownSOP(projectFix))return projectFix;
    if(genericSOP)return projectSOP;
    return inRunnable('issue-fix-production')?'issue-fix-production':(runnable[0]?.id||'issue-fix-production');
  }
  const playbook=projectPlaybook(project);
  if(playbook?.bindings?.[0]&&(inRunnable(playbook.bindings[0].workflowId)||knownSOP(playbook.bindings[0].workflowId)))return playbook.bindings[0].workflowId;
  if(inRunnable(projectSOP))return projectSOP;
  if(projectSOP&&knownSOP(projectSOP))return projectSOP;
  return inRunnable('requirement-development-production')?'requirement-development-production':(runnable[0]?.id||'requirement-development-production');
}
function bindIssueTriggers(root=document){root.querySelectorAll('[data-trigger-issue]').forEach(button=>{button.onclick=e=>{e.stopPropagation();e.preventDefault();triggerIssue(button.dataset.triggerIssue)}})}
async function resumeRun(runId,fromEl){
  if(!runId)return toast(lfT('没有可继续的运行','There is no run to continue'));
  const issue=(state.data.issues||[]).find(i=>i.id===issueIdForRun(runId));
  const blocked=issueExecutionBlocked(issue);if(blocked)return toast(blocked);
  const run=cachedRun(runId);
  if(queuedRunActionBlocked(runId))return;
  if(run?.status==='cancelled')return toast(lfT('已取消的运行不能重试','A canceled run cannot be retried'));
  let context=readHumanContext(fromEl);
  if(!context && !fromEl?.closest?.('[data-human-context-root]') && runRetryNeedsContext(run)){
    const typed=await afPrompt({title:lfT('补充执行上下文','Add run context'),message:lfT('可补充上下文后再从失败节点继续（例如单测失败用例名）。留空则直接重试，取消则中止。','You can add context before continuing from the failed step (for example, the name of a failing test). Leave it blank to retry directly; cancel to abort.'),placeholder:lfT('例如：修复某用例或调整依赖','e.g. fix a specific test or adjust a dependency'),defaultValue:''});
    if(typed===null)return;
    context=typed.trim();
  }
  try{
    await requestRunActivation(runId,'retry',withHumanContext({reason:lfT('从中断处继续','Resume from interruption'),context}));
    const current=await syncRunControlState(runId);
    toast(runControlToast(current,lfT('已从失败节点继续，已完成的步骤不会重跑','Continued from the failed step; completed steps are not rerun')));
    Promise.all([refreshIssues(),refreshRuns(true)]).catch(()=>{});
    const issueId=issueIdForRun(runId);
    if(state.drawerOpen&&issueId)openIssueDetail(issueId,'sop');
  }catch(err){toast(err.message)}
}
async function triggerIssue(issueId,workflowId){
  const issue=(state.data.issues||[]).find(i=>i.id===issueId);
  if(!issue)return toast(lfT('未找到工作项','Work item not found'));
  const blocked=issueExecutionBlocked(issue);if(blocked)return toast(blocked);
  if(clarificationNeedsConfirm(issue)){openIssueDetail(issueId,'clarify');return toast(lfT('请先确认澄清结论后再触发 LOOP','Confirm the clarification summary before triggering a LOOP'))}
  if(issueWithoutSOP(issue)&&!String(workflowId||'').trim()){openIssueDetail(issueId,'sop');return toast(lfT('这条需求不使用 LOOP，请先选择要运行的 LOOP','This requirement does not use a LOOP. Choose the LOOP to run first'))}
  const targetWorkflow=String(workflowId||'').trim()||issue.workflowId||defaultSOPForIssue(issue);
  const laneTask=(state.data.tasks||[]).find(t=>t.issueId===issue.id&&t.workflowId===targetWorkflow);
  const active=laneTask&&['queued','dispatched','running'].includes(laneTask.status);
  const message=active?lfT('这条 LOOP 已有进行中的任务。确认后会另外启动一条运行。','This LOOP already has an active task. Confirm to start another run.'):
    laneTask?lfT('从头开始一条新运行。要从失败节点继续，请使用「重试」。','Start a new run from the first step. To continue from a failed step, use Retry.'):'';
  if(!await confirmIssueDispatch(issue,{workflowId:targetWorkflow,rerun:!!laneTask,message}))return;
  try{
    await dispatchIssueById(issue.id,!!laneTask,targetWorkflow);
  }catch(err){toast(err.message)}
}
const issueDispatchPreflights=new Set();
async function confirmIssueDispatch(issue,{workflowId,rerun=false,reopen=false,message=''}){
  if(issueDispatchPreflights.has(issue.id)||issueDispatchInFlight.has(issue.id))return false;
  issueDispatchPreflights.add(issue.id);
  try{
    return await afOpenDialog(modal=>{
      const workflow=(state.data?.workflows||[]).find(w=>w.id===workflowId);
      const start=$('#confirmOkBtn'),cancel=$('#confirmCancelBtn');
      $('#confirmTitle').textContent=rerun?lfT('重新运行 LOOP','Run LOOP again'):lfT('启动 LOOP','Start LOOP');
      $('#confirmMessage').setAttribute('data-i18n-data','');
      $('#confirmMessage').textContent=[workflow?.name,message].filter(Boolean).join(' · ')||issue.title;
      setConfirmIcon('info','workflow');
      start.className='button primary';
      start.textContent=lfT('确认启动','Start run');
      start.disabled=true;
      cancel.textContent=lfT('取消','Cancel');
      const host=document.createElement('section');
      host.setAttribute('data-workflow-readiness','');
      host.setAttribute('aria-live','polite');
      modal.querySelector('.confirm-modal-footer').before(host);
      renderWorkflowStartPreflight(host,workflow,{
        showSteps:true,
        projectId:issue.projectId,
        loadCheck:async()=>{
          const result=await api(`/api/issues/${encodeURIComponent(issue.id)}/dispatch-preflight`,{method:'POST',silent:true,body:JSON.stringify({workflowId,rerun,reopen})});
          return {...result,issueDispatch:true};
        },
        onResult:ready=>{start.disabled=!ready}
      });
      return {focus:cancel,value:confirmed=>{
        const ready=!start.disabled;
        host.remove();
        start.disabled=false;
        return confirmed&&ready;
      }};
    });
  }finally{issueDispatchPreflights.delete(issue.id)}
}
async function saveIssueSOPS(issueId,bindings){
  const issue=await api(`/api/issues/${encodeURIComponent(issueId)}/sops`,{method:'PUT',body:JSON.stringify({bindings})});
  const idx=(state.data.issues||[]).findIndex(i=>i.id===issue.id);
  if(idx>=0)state.data.issues[idx]=issue;
  if(state.issueDetailData?.issue?.id===issue.id){
    state.issueDetailData.issue=issue;
    try{const snap=await api(`/api/issues/${encodeURIComponent(issue.id)}/requirement`,{silent:true});if(snap)state.issueDetailData.requirement=snap}catch(e){}
    renderIssueDetailTab();
  }
  renderIssues();
  return issue;
}
function currentIssueSOPBindings(issueId){
  const issue=(state.data.issues||[]).find(i=>i.id===issueId)||state.issueDetailData?.issue;
  return effectiveIssueSOPBindings(issue).map((b,i)=>({id:b.id||('sop-'+b.workflowId),workflowId:b.workflowId,order:i+1,assigneeUserId:Number(b.assigneeUserId)||0,handoff:b.handoff||[],dependsOn:b.dependsOn||[]}));
}
async function addIssueSOP(issueId,workflowId){
  workflowId=String(workflowId||'').trim();
  if(!workflowId)return toast(lfT('请选择要绑定的 LOOP','Choose a LOOP to bind'));
  const bindings=currentIssueSOPBindings(issueId);
  if(bindings.some(b=>b.workflowId===workflowId))return toast(lfT('这条 LOOP 已经绑定','This LOOP is already bound'));
  bindings.push({workflowId,order:bindings.length+1,assigneeUserId:0,handoff:[]});
  try{await saveIssueSOPS(issueId,bindings);toast(lfT('已加上','Added'),'ok')}catch(err){toast(err.message)}
}
async function removeIssueSOP(issueId,workflowId){
  const bindings=currentIssueSOPBindings(issueId).filter(b=>b.workflowId!==workflowId);
  try{await saveIssueSOPS(issueId,bindings)}catch(err){toast(err.message)}
}
async function moveIssueSOP(issueId,workflowId,dir){
  const bindings=currentIssueSOPBindings(issueId);
  const idx=bindings.findIndex(b=>b.workflowId===workflowId);
  const next=idx+dir;
  if(idx<0||next<0||next>=bindings.length)return;
  const swap=bindings[idx];bindings[idx]=bindings[next];bindings[next]=swap;
  try{await saveIssueSOPS(issueId,bindings)}catch(err){toast(err.message)}
}
async function setIssueSOPOwner(issueId,workflowId,userId){
  const bindings=currentIssueSOPBindings(issueId).map(b=>b.workflowId===workflowId?{...b,assigneeUserId:Number(userId)||0}:b);
  try{await saveIssueSOPS(issueId,bindings)}catch(err){toast(err.message)}
}
async function setIssueSOPHandoff(issueId,workflowId,raw){
  const handoff=String(raw||'').split(/[,，]/).map(s=>s.trim()).filter(Boolean);
  const bindings=currentIssueSOPBindings(issueId).map(b=>b.workflowId===workflowId?{...b,handoff}:b);
  try{await saveIssueSOPS(issueId,bindings)}catch(err){toast(err.message)}
}
async function retriggerIssue(issueId,workflowId){
  const issue=(state.data.issues||[]).find(i=>i.id===issueId)||state.issueDetailData?.issue;
  if(!issue)return toast(lfT('未找到工作项','Work item not found'));
  if(issueTrackerClosed(issue))return toast(lfT('外部工作项已关闭，请先在外部系统重新打开','The external work item is closed. Reopen it in the external system first.'));
  if(issueManuallyClosed(issue))return toast(lfT('请先重新打开该需求，再触发 LOOP','Reopen the requirement before triggering a LOOP'));
  if(clarificationNeedsConfirm(issue)){
    openIssueDetail(issue.id,'clarify');
    return toast(lfT('请先确认澄清结论再重新触发','Confirm the clarification summary before retriggering'));
  }
  const wf=String(workflowId||'').trim()||issue.workflowId||defaultSOPForIssue(issue);
  const ran=!!(state.data.tasks||[]).some(t=>t.issueId===issue.id&&t.workflowId===wf);
  const reopen=deliveryLocked(issue);
  const message=reopen?lfT('将重新打开需求，并从头启动一条新的 LOOP 运行。','Reopen the requirement and start a new LOOP run from the first step.'):
    lfT('已完成的步骤会重新执行，原运行记录会保留。','Completed steps run again. Existing run history is retained.');
  if(!await confirmIssueDispatch(issue,{workflowId:wf,rerun:ran,reopen,message}))return;
  try{
    let target=issue;
    if(reopen)target=await reopenDeliveredIssueSilent(target.id);
    if(!String(target.workflowId||'').trim())target=await persistIssue({...target,workflowId:wf});
    await dispatchIssueById(target.id,ran,wf);
  }catch(err){toast(err.message)}
}
async function reopenDeliveredIssueSilent(issueId){
  const issue=await api(`/api/issues/${encodeURIComponent(issueId)}/reopen`,{method:'POST',body:'{}'});
  const idx=(state.data.issues||[]).findIndex(i=>i.id===issue.id);
  if(idx>=0)state.data.issues[idx]=issue;
  return issue;
}
async function reopenDeliveredIssue(issueId){
  if(!await afConfirm({title:lfT('重新打开确认','Confirm reopen'),message:lfT('重新打开后，该工作项可以再次触发 LOOP。确定继续？','After reopening, this work item can trigger a LOOP again. Continue?'),confirmText:lfT('确认重新打开','Reopen')}))return;
  try{
    const issue=await reopenDeliveredIssueSilent(issueId);
    renderIssues();
    $('#issueModal')?.classList.remove('open');
    if(state.drawerOpen&&state.selectedIssue===issue.id)openIssueDetail(issue.id);
    toast(lfT('工作项已重新打开，可以再次触发 LOOP','Work item reopened. You can trigger a LOOP again.'));
  }catch(err){toast(err.message)}
}
function canRerunFromNode(r){
  if(!r||gongfengIssueClosed(runContext(r).issue))return false;
  return ['waiting','failed','cancelled','succeeded'].includes(r.status)&&
    !Object.values(r.nodes||{}).some(n=>['running','pending_input'].includes(n?.status))&&
    runNodeChoices(r).some(n=>r.nodes?.[n.id]);
}
function canRerunFromHere(r,nodeId){
  return !!nodeId&&canRerunFromNode(r)&&runNodeChoices(r).some(node=>node.id===nodeId);
}
function runNodeChoices(r){
  const wf=r.workflowSnapshot?.id?r.workflowSnapshot:((state.data.workflows||[]).find(w=>w.id===r.workflowId)||{});
  const defs=wf.nodes||[];
  const seen=new Set();
  const out=[];
  const upstreamReady=id=>{
    const node=defs.find(n=>n.id===id),incoming=(wf.edges||[]).map((edge,index)=>({...edge,index})).filter(e=>e.target===id);
    let selected=0,skipped=0;
    for(const edge of incoming){
      const upstream=r.nodes?.[edge.source];
      if(upstream?.status==='skipped'){skipped++;continue}
      if(upstream?.status!=='succeeded')return false;
      const source=defs.find(n=>n.id===edge.source);
      if(edge.condition||source?.defaultTarget===id){
        const decision=upstream.routeDecision;
        if(!decision)return false;
        const key=decision.edgeKeyVersion? (edge.id?'id:'+edge.id:'index:'+edge.index):String(edge.index);
        if(!decision?.selectedEdges?.[key]){skipped++;continue}
      }
      selected++;
    }
    if(incoming.length&&(node?.joinRule==='none_failed_min_one_success'?selected===0:skipped>0))return false;
    const visited=new Set([id]);
    const queue=[id];
    while(queue.length){
      const target=queue.shift();
      for(const edge of wf.edges||[]){
        if(edge.target!==target||visited.has(edge.source))continue;
        if(!['succeeded','skipped'].includes(r.nodes?.[edge.source]?.status))return false;
        visited.add(edge.source);
        queue.push(edge.source);
      }
    }
    return true;
  };
  for(const n of defs){
    if(!r.nodes?.[n.id]||!upstreamReady(n.id))continue;
    seen.add(n.id);
    out.push({id:n.id,name:n.name||n.id,type:n.type||'',status:r.nodes?.[n.id]?.status||'pending'});
  }
  if(!defs.length){
    for(const [id,nr] of Object.entries(r.nodes||{})){
      if(seen.has(id))continue;
      out.push({id,name:id,type:'',status:nr?.status||'pending'});
    }
  }
  return out;
}
function runNodeAllowsContext(node){return !!node?.type&&!isScriptWorkflowNode(node)}
function afRerunFromNode(run,nodeId){
  const fields=$('#rerunFromNodeFields');
  const context=$('#rerunFromNodeContext');
  const contextFields=$('#rerunFromNodeContextFields');
  const hint=$('#rerunFromNodeHint');
  if(!$('#confirmModal')||!fields||!context||!contextFields||!hint)return Promise.resolve(null);
  const node=runNodeChoices(run).find(n=>n.id===nodeId);
  if(!node){toast(lfT('这个节点现在不能从这里重跑','This step cannot be rerun from here right now'));return Promise.resolve(null)}
  return afOpenDialog(()=>{
    $('#confirmTitle').textContent=lfT('从这里重跑','Rerun from here');
    $('#confirmMessage').textContent=lfT(`从「${node.name}」及其下游重跑，上游已完成的步骤会保留。${run.workspaceCleanedAt&&!String(run.workspaceCleanedAt).startsWith('0001-')?'工作区已回收：优先恢复已有快照；没有快照时重新准备仓库和已归档的上游产物，未保存的历史文件无法恢复。':''}`,`Rerun from "${node.name}" and everything downstream; completed upstream steps are kept.${run.workspaceCleanedAt&&!String(run.workspaceCleanedAt).startsWith('0001-')?' The workspace was reclaimed: an existing snapshot is restored first; without one, the repository and archived upstream artifacts are prepared again, and unsaved files from earlier steps cannot be recovered.':''}`);
    fields.hidden=false;
    context.value='';
    const allowsContext=runNodeAllowsContext(node);
    contextFields.hidden=!allowsContext;
    hint.textContent=allowsContext?lfT('补充说明会写进这次执行的上下文。','Your note is added to the context of this run.'):lfT('脚本节点不接收补充上下文。','Script steps do not accept extra context.');
    const okBtn=$('#confirmOkBtn');
    okBtn.textContent=lfT('开始重跑','Start rerun');
    okBtn.className='button primary';
    $('#confirmCancelBtn').textContent=lfT('取消','Cancel');
    setConfirmIcon('info','refresh');
    return {
      focus:allowsContext?context:okBtn,
      value:isOk=>{
        fields.hidden=true;
        return isOk?{nodeId,context:allowsContext?context.value.trim():''}:null;
      },
    };
  });
}
async function openRerunFromNode(run,nodeId){
  if(!run?.id)return;
  if(!canRerunFromHere(run,nodeId))return toast(lfT('这个节点现在不能从这里重跑','This step cannot be rerun from here right now'));
  const choice=await afRerunFromNode(run,nodeId);
  if(!choice?.nodeId)return;
  const issueId=run.executionContext?.issueId||issueIdForRun(run.id);
  const issue=(state.data.issues||[]).find(i=>i.id===issueId);
  if(issueTrackerClosed(issue))return toast(lfT('外部工作项已关闭，请先在外部系统重新打开','The external work item is closed. Reopen it in the external system first.'));
  if(issueManuallyClosed(issue))return toast(lfT('请先重新打开该需求，再从这里重跑','Reopen the requirement before rerunning from here'));
  try{
    if(deliveryLocked(issue))await reopenDeliveredIssueSilent(issue.id);
    await requestRunActivation(run.id,'retry',{nodeId:choice.nodeId,reason:lfT('从指定节点重跑','Rerun from selected step'),context:choice.context||''});
    const next=await syncRunControlState(run.id);
    toast(runControlToast(next,lfT('已从该节点重跑，上游完成步骤会保留','Rerun from this step; completed upstream steps are kept')));
    Promise.all([refreshIssues(),refreshRuns(true)]).catch(()=>{});

  }catch(err){toast(err.message,'err')}
}
