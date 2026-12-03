// The home page organizes current improvements by problem; reuses the real data and existing actions.
// Visual tokens and icons reuse Harness UI (MIT); see harness-ui-LICENSE.txt.
function evoHomeCheck(){return evo.lastCheck?.projectId===evoProjectId()?evo.lastCheck:null}
function evoHomeButton(label,attr,primary=false){
  return `<button type="button" class="kb-btn${primary?' primary':''}" ${attr}>${label}</button>`;
}
function evoHomeSyncChecking(){
  $$('#evoDiagnose,[data-evo-rediagnose],[data-evo-home-check]').forEach(b=>b.disabled=evo.diagnosing);
  $$('#evoDiagnose [data-evo-check-label],[data-evo-home-check] [data-evo-check-label]').forEach(el=>el.textContent=evo.diagnosing?lfT('诊断中…','Diagnosing…'):lfT('发起诊断','Run diagnosis'));
}
function evoHomeEmptyHTML(){
  const check=evoHomeCheck(),hasRuns=check?check.runs>0:!!evo.overview?.health?.some(h=>h.runs>0);
  const title=check?check.findings?lfT('检查已完成','Check complete'):hasRuns?lfT('暂无待处理问题','No open problems'):lfT('当前项目没有可分析的运行','This project has no runs to analyze'):lfT('暂无改进记录','No improvement records yet');
  const note=check?check.findings?lfT('刷新列表查看处理进度。','Refresh the list to see progress.'):hasRuns?lfT('产物不符合预期时，在运行详情反馈具体问题。','When an output is not what you expected, report the specific problem in the run details.'):lfT('先完成一条使用角色或规则的任务，再回来检查。','Complete a task that uses a role or rule, then come back and check.'):hasRuns?lfT('点击右上角发起诊断，或在运行详情反馈问题。','Click Run diagnosis at the top right, or report a problem in the run details.'):lfT('先完成一条任务，再从运行结果开始改进。','Complete a task first, then start improving from its run results.');
  const action=check?.findings?evoHomeButton(lfT('刷新列表','Refresh list'),'data-evo-reload'):evoHomeButton(`${evoReviewIcon('play')}${lfT('查看运行','View runs')}`,'data-evo-home-runs');
  return `<section class="evo-home-empty" aria-labelledby="evoHomeEmptyTitle"><div class="evo-home-empty-mark">${evoReviewIcon(check&&hasRuns?'check':'workflow')}</div><h2 id="evoHomeEmptyTitle">${title}</h2><p>${escapeHTML(note)}</p><div class="evo-home-empty-actions">${action}</div></section>`;
}
function evoHomeBrief(raw,limit=28){
  const first=String(raw||'').trim().split(/[。！？\r\n]/u,1)[0].trim();
  return evoStoryBrief(first,limit);
}
function evoHomeProblem(row){
  const {p,r}=row;
  if(p?.review?.problem)return evoHomeBrief(p.review.problem);
  const raw=r?.title||p?.title||row.title||lfT('改进问题','Improvement problem');
  // Execution wrappers repeat internal instructions. The signal type is a clearer list title.
  if(/^agent submitted terminal failure:/i.test(raw))return EVO_SIGNALS[r?.c?.kind]||lfT('节点失败','Step failed');
  return evoHomeBrief(raw)||lfT('改进问题','Improvement problem');
}
function evoHomeUpdated(row){
  return (row.history&&evoTime(row.p.decidedAt))||evoTime(row.p?.updatedAt)||
    evoTime(row.r?.f.updatedAt)||evoTime(row.r?.f.lastSeenAt)||evoTime(row.queue?.[0]?.updatedAt);
}
function evoHomeRowHTML(row){
  const {p,r,asset,key}=row,state=evoListProgress(row);
  const problem=evoHomeProblem(row),rawProblem=p?.review?.problem||r?.title||p?.title||problem;
  const change=p?.review?.changes?.[0]?.title||(p?.status!=='drafting'&&p?.title!==rawProblem?p?.title:'')||'';
  const workflows=evoFindingWorkflows(r?.f);
  const related=workflows.length===1?`LOOP · ${workflows[0].name}`:workflows.length>1?lfT(`${workflows.length} 个 LOOP`,`${workflows.length} LOOPs`):asset.assetName||asset.assetId||lfT('未知对象','Unknown object');
  const glyph=r?.c?.kind==='user_feedback'?'user':'alert';
  const updated=evoHomeUpdated(row),date=updated?new Date(updated):null;
  const time=date&&!Number.isNaN(+date)?`<time datetime="${escapeHTML(updated)}" data-tooltip="${escapeHTML(date.toLocaleString())}">${escapeHTML(evoIssueDate(updated))}</time>`:'—';
  const destination=row.history?`data-evo-proposal="${escapeHTML(p.id)}"`:`data-evo-asset-group="${escapeHTML(key)}"`;
  return `
    <button type="button" class="evo-home-row" ${destination} data-evo-key="${escapeHTML(key)}">
      <span class="evo-home-mark">${evoFindingPriorityHTML(r?.f)||evoReviewIcon(glyph)}</span>
      <span class="evo-home-problem">
        <b data-tooltip="${escapeHTML(rawProblem)}">${escapeHTML(problem)}</b>
        <span class="evo-home-asset" data-tooltip="${escapeHTML(workflows.map(w=>w.name).join('、')||related)}">${escapeHTML(related)}</span>
      </span>
      <span class="evo-home-summary"${change?` data-tooltip="${escapeHTML(change)}"`:''}>${escapeHTML(evoHomeBrief(change,30))}</span>
      <span class="evo-home-next">${kbBadge(escapeHTML(row.conflict?lfT('存在并行冲突','Parallel conflict'):state.label),row.conflict?'err':state.tone)}</span>
      <span class="evo-home-updated">${time}</span>
      <span class="evo-home-chevron">${evoIcon('chevron')}</span>
    </button>`;
}
function evoHomeStatusHTML(){
  const check=evoHomeCheck();
  const checkNote=check?`<p class="evo-home-check-note" role="status">${evoReviewIcon('check')}${lfT(`上次检查 ${check.runs} 次运行 · ${check.findings} 个问题`,`Last check: ${check.runs} run${check.runs===1?'':'s'} · ${check.findings} problem${check.findings===1?'':'s'}`)}<span>${escapeHTML(relativeTime(check.at))}</span></p>`:'';
  const error=evo.checkError?`<div class="evo-home-check-error" role="alert">${lfT('检查失败：','Check failed: ')}${escapeHTML(evo.checkError)}${evoHomeButton(lfT('重试','Retry'),'data-evo-home-check')}</div>`:'';
  return error+checkNote;
}
function evoReadErrorHTML(){
  return evo.error?`<div class="evo-home-check-error" role="alert">${lfT('读取失败：','Failed to load: ')}${escapeHTML(evo.error)}${evoHomeButton(lfT('重试','Retry'),'data-evo-reload')}</div>`:'';
}
function evoHomeBuckets(all){
  return {
    all,
    active:all.filter(r=>evoListCategory(r)==='todo'),
    doing:all.filter(r=>evoListCategory(r)==='doing'),
    released:all.filter(r=>r.p?.status==='released'),
    rolled_back:all.filter(r=>r.p?.status==='rolled_back')
  };
}
function evoHomeSummaryHTML(){
  const groups=evoHomeBuckets(evoUnifiedRows());
  const stats=[
    ['alert',lfT('待处理问题','Open problems'),groups.active.length,'warn'],
    ['refresh',lfT('迭代中','In progress'),groups.doing.length,'accent'],
    ['arrow-up',lfT('已发布','Published'),evoAllProposals().filter(p=>p.status==='released').length,'success']
  ];
  return `<div class="evo-workspace-metrics">${stats.map(([icon,label,value,tone])=>`
    <section class="evo-workspace-stat" data-tone="${tone}">
      <h2><span>${evoReviewIcon(icon)}</span>${label}</h2><b>${value}</b>
    </section>`).join('')}</div>`;
}
const EVO_TASK_SECTIONS=[['tasks',lfT('改进任务','Improvement tasks')],['released',lfT('近期发布','Recent releases')],['rolled_back',lfT('回滚记录','Rollbacks')]];
const EVO_TASK_STATUSES=[['all',lfT('全部状态','All statuses')],['active',lfT('待处理','Open')],['doing',lfT('迭代中','In progress')],['released',lfT('已发布','Published')],['rolled_back',lfT('已回滚','Rolled back')]];
function evoHomeSectionRows(all){
  return evo.list.section==='released'||evo.list.section==='rolled_back'?all.flatMap(group=>group.proposals
    .filter(p=>p.status===evo.list.section).map(p=>({
      key:`proposal:${p.id}`,history:true,p,asset:p,
      r:group.issues.find(r=>r.f.id===p.findingId||r.f.proposalId===p.id)
    }))):evoHomeBuckets(all)[evo.list.status]||all;
}
function evoHomeListHTML(all){
  const q=(evo.list.q||'').trim().toLocaleLowerCase();
  const list=evoHomeSectionRows(all).filter(row=>{
    const workflows=evoFindingWorkflows(row.r?.f);
    return (!evo.list.sop||workflows.some(w=>w.id===evo.list.sop))&&
      (!q||[evoHomeProblem(row),row.r?.title,row.asset.assetName,row.p?.title,row.p?.review?.changes?.[0]?.title,...workflows.map(w=>w.name)]
        .some(v=>String(v||'').toLocaleLowerCase().includes(q)));
  });
  const needsAttention=r=>r.p?.watch?.status==='degraded'||r.p?.summary?.regressed>0;
  const priority={todo:0,doing:1,done:2};
  const impact=r=>r.r?.f.triage?.score||0;
  const newest=(a,b)=>(Date.parse(evoHomeUpdated(b))||0)-(Date.parse(evoHomeUpdated(a))||0);
  list.sort(evo.list.sort==='recent'||evo.list.section&&evo.list.section!=='tasks'?
    newest:(a,b)=>Number(needsAttention(b))-Number(needsAttention(a))||
    impact(b)-impact(a)||priority[evoListCategory(a)]-priority[evoListCategory(b)]||newest(a,b));
  const pages=Math.max(1,Math.ceil(list.length/10));evo.list.page=Math.max(0,Math.min(evo.list.page,pages-1));
  const rows=list.slice(evo.list.page*10,(evo.list.page+1)*10).map(evoHomeRowHTML).join('');
  const filtered=q||evo.list.sop||(!evo.list.section||evo.list.section==='tasks')&&evo.list.status!=='all';
  const empty=`<div class="evo-home-filter-empty">${filtered?lfT('暂无匹配任务','No matching tasks'):evo.list.section==='released'?lfT('暂无发布记录','No release records'):evo.list.section==='rolled_back'?lfT('暂无回滚记录','No rollback records'):lfT('暂无改进任务','No improvement tasks')}
    ${filtered?evoHomeButton(lfT('清除筛选','Clear filters'),'data-evo-list-reset'):''}</div>`;
  const pager=pages>1?`<footer class="evo-list-footer"><nav aria-label="${lfT('改进分页','Improvement pages')}"><button type="button" data-evo-unified-page="${evo.list.page-1}"${evo.list.page?'':' disabled'}>${lfT('上一页','Previous')}</button><span>${evo.list.page+1}/${pages}</span><button type="button" data-evo-unified-page="${evo.list.page+1}"${evo.list.page+1<pages?'':' disabled'}>${lfT('下一页','Next')}</button></nav></footer>`:'';
  const columns=rows?`<div class="evo-home-columns" aria-hidden="true"><span>${lfT('问题 / 关联 LOOP','Problem / linked LOOP')}</span><span>${lfT('改动摘要','Change summary')}</span><span>${lfT('当前阶段','Current stage')}</span><span>${lfT('更新','Updated')}</span></div>`:'';
  return `<section id="evoUnifiedList" class="evo-home-list" aria-label="${lfT('任务记录','Task records')}">${columns}${rows||empty}</section>${pager}`;
}
function evoHomeTasksHTML(all){
  if(!all.length)return evoHomeEmptyHTML();
  const section=evo.list.section||'tasks';
  const workflows=[...new Map(all.flatMap(group=>group.issues.flatMap(r=>evoFindingWorkflows(r.f))).map(w=>[w.id,w])).values()];
  return `<div class="evo-home-tabs" role="group" aria-label="${lfT('改进记录','Improvement records')}">${EVO_TASK_SECTIONS.map(([key,label])=>
      `<button type="button" data-evo-list-section="${key}" data-evo-key="section:${key}" aria-pressed="${section===key}">${label}</button>`).join('')}</div>
    <div class="evo-home-toolbar">
      ${section==='tasks'?`<select class="kb-input" data-evo-task-filter="status" data-evo-key="task-status" aria-label="${lfT('任务状态','Task status')}">${EVO_TASK_STATUSES.map(([key,label])=>
        `<option value="${key}"${evo.list.status===key?' selected':''}>${label}</option>`).join('')}</select>`:''}
      ${workflows.length?`<select class="kb-input" data-evo-task-filter="sop" data-evo-key="task-sop" aria-label="${lfT('关联 LOOP','Linked LOOP')}"><option value="">${lfT('全部 LOOP','All LOOPs')}</option>${workflows.map(w=>
        `<option value="${escapeHTML(w.id)}"${evo.list.sop===w.id?' selected':''}>${escapeHTML(w.name)}</option>`).join('')}</select>`:''}
      <label class="evo-home-search">${evoReviewIcon('search')}<input class="kb-input" type="search" data-evo-task-search data-evo-key="task-search" aria-label="${lfT('搜索问题、LOOP 或任务','Search problems, LOOPs or tasks')}" placeholder="${lfT('搜索问题、LOOP 或任务','Search problems, LOOPs or tasks')}" value="${escapeHTML(evo.list.q||'')}"></label>
      ${section==='tasks'?`<select class="kb-input" data-evo-task-filter="sort" data-evo-key="task-sort" aria-label="${lfT('改进任务排序','Sort improvement tasks')}">
        <option value="impact">${lfT('按影响度','By impact')}</option><option value="recent"${evo.list.sort==='recent'?' selected':''}>${lfT('最近更新','Recently updated')}</option></select>`:''}
    </div>
    <div id="evoHomeResults">${evoHomeListHTML(all)}</div>`;
}
function evoHomeHTML(){
  if(typeof evoSOPIsEnabledView==='function'&&evoSOPIsEnabledView())return evoSOPHomeHTML();
  const all=evoUnifiedRows();
  const backToSOP=Array.isArray(evo.overview?.sops)?`<div class="evo-sop-mode-banner"><button type="button" class="kb-btn quiet small" data-evo-sop-mode="sop">${lfT('‹ 返回 LOOP 进化列表','‹ Back to LOOP evolution list')}</button></div>`:'';
  return `<div class="evo-home">
    ${backToSOP}
    ${evoHomeStatusHTML()}
    <section id="evoWorkspaceTasks" class="evo-workspace-tasks" aria-label="${lfT('改进任务','Improvement tasks')}">${evoHomeTasksHTML(all)}</section>
  </div>`;
}
function evoUpdateHomeResults(){
  const results=$('#evoHomeResults');
  if(!results)return;
  results.innerHTML=evoHomeListHTML(evoUnifiedRows());
  window.AgentFlowHarnessIcons?.hydrate(results);
}
function evoUpdateWorkspaceTasks(){
  const tasks=$('#evoWorkspaceTasks');
  if(!tasks)return;
  const key=tasks.contains(document.activeElement)?document.activeElement.dataset.evoKey:'';
  tasks.innerHTML=evoHomeTasksHTML(evoUnifiedRows());
  window.AgentFlowHarnessIcons?.hydrate(tasks);
  if(key)tasks.querySelector(`[data-evo-key="${CSS.escape(key)}"]`)?.focus({preventScroll:true});
}
document.addEventListener('click',event=>{
  const button=event.target.closest?.('[data-evo-home-check],[data-evo-home-runs]');
  if(!button||button.disabled||!evoActive())return;
  if(button.hasAttribute('data-evo-home-check'))return evoDiagnose(button);
  switchView('runs');
});

function evoSOPDetectionHTML(){
  const setting=evo.overview?.sopDetection;
  return `<form id="evoSOPDetection" class="evo-sop-detection kb-panel" aria-label="${lfT('LOOP 自动检测设置','LOOP auto-detection settings')}">
    <label class="evo-sop-setting">
      <span><b>${lfT('LOOP 自动检测','LOOP auto-detection')}</b><small>${lfT('新运行结束后检查重复步骤、工具反复使用和调用失败。','After each run finishes, check for repeated steps, repeated tool use and failed calls.')}</small></span>
      <input type="checkbox" name="enabled" role="switch" aria-label="${lfT('LOOP 自动检测','LOOP auto-detection')}"${setting?.enabled?' checked':''}>
    </label>
    <div class="evo-sop-setting">
      <span><b>${lfT('检测模型','Detection model')}</b><small>${lfT('使用保存设置的账号配置。','Uses the model configured for the account that saved this setting.')}</small></span>
      <fieldset class="evo-sop-model"${setting?.enabled?'':' disabled'}>${window.AgentFlowAssistantModels?.featurePickerHTML('model')||''}</fieldset>
    </div>
    <footer><span data-evo-detection-status role="status"></span><button type="submit" class="kb-btn small" disabled>${lfT('保存','Save')}</button></footer>
  </form>`;
}
function evoBindSOPDetection(form){
  if(!form)return;
  const pid=evo.projectId,setting=evo.overview?.sopDetection||{},enabled=form.elements?.enabled||form.querySelector('[name="enabled"]');
  if(!enabled)return;
  const model=form.querySelector('[data-feature-model]'),submit=form.querySelector('[type=submit]');
  const status=form.querySelector('[data-evo-detection-status]');
  const picker=form.querySelector('.evo-sop-model');
  let changed=false,pending=false;
  const refresh=()=>{
    picker.disabled=pending||!enabled.checked;
    submit.disabled=pending||!changed||(enabled.checked&&!model?.value);
  };
  enabled.onchange=()=>{changed=true;status.textContent='';refresh()};
  window.AgentFlowAssistantModels?.bindFeaturePicker(picker,{
    model:setting.model||'',keepSaved:true,onChange:()=>{changed=true;status.textContent='';refresh()}
  })?.then(refresh);
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled||pid!==evoProjectId())return;
    pending=true;refresh();enabled.disabled=true;
    try{
      const next=await api(`/api/evolution/sop-detection?projectId=${encodeURIComponent(pid)}`,{
        method:'PUT',body:JSON.stringify({enabled:enabled.checked,model:model?.value||''})
      });
      if(!form.isConnected||pid!==evoProjectId())return;
      evo.overview.sopDetection=next;
      changed=false;status.textContent=lfT('已保存','Saved');enabled.checked=next.enabled;
    }catch(err){
      if(form.isConnected)status.textContent=err.message;
    }finally{
      pending=false;enabled.disabled=false;refresh();
    }
  };
}
