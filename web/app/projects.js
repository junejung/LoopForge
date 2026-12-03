function renderProjectSwitcher(){
  const projects=state.data.projects||[];
  const switcher=$('#projectSwitcher');if(!switcher)return;
  if(!projects.some(p=>p.id===state.projectFilter))state.projectFilter=defaultProjectId(projects,state.currentUser?.id);
  const current=projects.find(p=>p.id===state.projectFilter);
  const ordered=current?[current,...projects.filter(p=>p!==current)]:projects;
  switcher.innerHTML=ordered.map(p=>`<option value="${escapeHTML(p.id)}" ${p.id===state.projectFilter?'selected':''}>${escapeHTML(p.key||'PROJECT')} · ${escapeHTML(p.name)}</option>`).join('')||`<option value="">${lfT('暂无项目', 'No projects')}</option>`;
  window.enhanceSelect?.(switcher);
}
function renderProjectContext(projectIssues,ready=true){
  const projects=state.data.projects||[],project=projects.find(p=>p.id===state.projectFilter);renderProjectSwitcher();
  $('#projectContextMark').textContent=(project?.key||project?.name||'P').slice(0,2).toUpperCase();$('#projectContextMark').style.background=safeColor(project?.color);
  $('#projectContextName').textContent=project?.name||lfT('暂无项目', 'No projects');$('#projectContextDescription').textContent=project?.description||lfT('工作台数据会按项目整体切换', 'Workspace data switches with the project');
  const active=projectIssues.filter(i=>issueMatchesRunFilter(i,'active')).length,attention=projectIssues.filter(issueNeedsMe).length,pendingMRs=projectIssues.reduce((n,i)=>n+pendingDeliveryMRCount(i),0),repo=(state.data.repositories||[]).find(r=>r.id===project?.defaultRepositoryId);
  const repoCount=(state.data.repositories||[]).filter(r=>r.projectId===project?.id).length;
  const count=value=>ready?value:'—';
  $('#projectContextMetrics').innerHTML=`<button type="button" data-issue-filter="" class="${!state.issueRunFilter?'on':''}"><span>${lfT('工作项', 'Work items')}</span><b>${count(projectIssues.length)}</b></button><button type="button" data-issue-filter="active" class="${state.issueRunFilter==='active'?'on':''}"><span>${lfT('正在推进', 'In progress')}</span><b>${count(active)}</b></button><button type="button" data-issue-filter="attention" class="${attention?'danger':''} ${state.issueRunFilter==='attention'?'on':''}" title="${lfT('点此只看待你审批、待确认澄清结论、运行失败或已中断的工作项', 'Show only items awaiting your approval or clarification sign-off, or with a failed or interrupted run')}"><span>${lfT('需要介入', 'Needs attention')}</span><b>${count(attention)}</b></button><button type="button" data-issue-filter="mr" class="${state.issueRunFilter==='mr'?'on':''}" title="${lfT('已提 MR 但还没合入的 MR 数（按 MR 计，点击只看涉及的需求）', 'Open MRs not merged yet (counted per MR; click to show the requirements involved)')}"><span>${lfT('待处理 MR', 'Open MRs')}</span><b>${count(pendingMRs)}</b></button><div class="project-default-sop"><span>${lfT(`代码仓库（${repoCount}）`, `Repositories (${repoCount})`)}</span><b title="${escapeHTML(repo?.gongfengProjectId||lfT('未绑定', 'Not bound'))}">${lfT('默认：', 'Default: ')}${escapeHTML(repo?.name||lfT('未绑定', 'Not bound'))}</b></div>`;
  $('#projectContextMetrics').querySelectorAll('[data-issue-filter]').forEach(btn=>btn.onclick=()=>setIssueRunFilter(btn.dataset.issueFilter));
}
function clarificationNeedsConfirm(i){
  const c=i?.clarification||{};
  if(c.status!=='ready')return false;
  if(c.writeBackStatus!=='pending')return false;
  return (i.source==='tapd'||i.source==='gongfeng')&&!!i.externalRef;
}
function userCombobox(name,selected,emptyLabel=lfT('请选择用户', 'Select a user'),attributes=''){
  const current=userById(selected),label=current?userDisplay(current):emptyLabel;
  const options=(state.data.users||[]).map(u=>`<button type="button" class="user-combobox-option${Number(u.id)===Number(selected)?' selected':''}" data-user-option="${u.id}" data-search="${escapeHTML(`${u.loginName||''} ${u.chineseName||''}`.toLowerCase())}"><span>${escapeHTML(userDisplay(u))}</span>${Number(u.id)===Number(selected)?'<i>✓</i>':''}</button>`).join('');
  return `<div class="user-combobox" data-user-combobox><input type="hidden" name="${escapeHTML(name)}" value="${selected?escapeHTML(String(selected)):''}" ${attributes}><button type="button" class="user-combobox-trigger" data-user-combobox-trigger aria-haspopup="listbox" aria-expanded="false"><span>${escapeHTML(label)}</span><i>⌄</i></button><div class="user-combobox-panel" data-user-combobox-panel hidden><input type="search" data-user-combobox-search placeholder="${lfT('搜索中文名 / 英文名', 'Search by Chinese or English name')}" autocomplete="off"><div class="user-combobox-options" role="listbox">${options}</div><p class="user-combobox-empty" hidden>${lfT('没有匹配的用户', 'No matching users')}</p></div></div>`;
}
function bindUserSearches(root=document){
  if(!document.body.dataset.userComboboxBound){document.body.dataset.userComboboxBound='true';document.addEventListener('click',()=>document.querySelectorAll('[data-user-combobox].is-open').forEach(box=>{box.classList.remove('is-open');const panel=box.querySelector('[data-user-combobox-panel]'),trigger=box.querySelector('[data-user-combobox-trigger]');if(panel)panel.hidden=true;if(trigger)trigger.setAttribute('aria-expanded','false')}))}
  root.querySelectorAll('[data-user-combobox]').forEach(box=>{
    const value=box.querySelector('input[type="hidden"]'),trigger=box.querySelector('[data-user-combobox-trigger]'),panel=box.querySelector('[data-user-combobox-panel]'),search=box.querySelector('[data-user-combobox-search]'),empty=box.querySelector('.user-combobox-empty');
    const close=()=>{panel.hidden=true;box.classList.remove('is-open');trigger.setAttribute('aria-expanded','false')};
    trigger.onclick=e=>{e.stopPropagation();document.querySelectorAll('[data-user-combobox].is-open').forEach(other=>{if(other!==box){other.classList.remove('is-open');const p=other.querySelector('[data-user-combobox-panel]');if(p)p.hidden=true;other.querySelector('[data-user-combobox-trigger]')?.setAttribute('aria-expanded','false')}});const opening=panel.hidden;panel.hidden=!opening;box.classList.toggle('is-open',opening);trigger.setAttribute('aria-expanded',String(opening));if(opening){search.value='';box.querySelectorAll('[data-user-option]').forEach(o=>o.hidden=false);empty.hidden=true;setTimeout(()=>search.focus(),0)}};
    trigger.addEventListener('click',()=>{if(panel.hidden)return;const rect=trigger.getBoundingClientRect(),below=window.innerHeight-rect.bottom-14,above=rect.top-14,up=below<240&&above>below,height=Math.min(250,Math.max(100,up?above:below));Object.assign(panel.style,{position:'fixed',left:rect.left+'px',right:'auto',width:rect.width+'px',top:up?'auto':(rect.bottom+5)+'px',bottom:up?(window.innerHeight-rect.top+5)+'px':'auto'});box.querySelector('.user-combobox-options').style.maxHeight=Math.max(50,height-55)+'px'});
    panel.onclick=e=>e.stopPropagation();search.onclick=e=>e.stopPropagation();
    search.oninput=()=>{const query=search.value.trim().toLowerCase();let visible=0;box.querySelectorAll('[data-user-option]').forEach(option=>{option.hidden=Boolean(query&&!String(option.dataset.search||'').includes(query));if(!option.hidden)visible++});empty.hidden=visible>0};
    box.querySelectorAll('[data-user-option]').forEach(option=>option.onclick=e=>{e.stopPropagation();value.value=option.dataset.userOption;trigger.querySelector('span').textContent=option.querySelector('span').textContent;box.querySelectorAll('[data-user-option]').forEach(o=>{const selected=o===option;o.classList.toggle('selected',selected);o.setAttribute('aria-selected',String(selected));o.querySelector('i')?.remove();if(selected){const mark=document.createElement('i');mark.textContent='✓';o.append(mark)}});const avatar=box.closest('.member-row')?.querySelector('.member-avatar'),user=userById(value.value);if(avatar)avatar.innerHTML=userAvatarHTML(user,48);value.dispatchEvent(new Event('change',{bubbles:true}));close()});
    box.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
  });
}
// Project admin has two levels: #/projects lists cards, #/projects/<id>[/<tab>] edits one project.
const PROJECT_ADMIN_TABS=[{id:'basic',label:lfT('基本信息', 'Basic info')},{id:'repos',label:lfT('代码仓库', 'Repositories')},{id:'members',label:lfT('项目成员', 'Project members')},{id:'tapd',label:lfT('高级设置', 'Advanced settings')}];
// TAPD is a legacy tracker: its settings appear only once the platform has a TAPD integration or the project already uses one.
function tapdIntegrationAvailable(project){
  if(project&&(String(project.tapdWorkspaceId||'').trim()||String(project.tapdIterationId||'').trim()))return true;
  if(String(state.data?.syncConfig?.tapdMcpUrl||'').trim())return true;
  return (state.data?.mcpServers||[]).some(s=>['70','tapd'].includes(String(s.marketId||'')));
}
const PROJECT_SWATCHES=['#536dfe','#5b8cff','#7c3aed','#0ea5e9','#10b981','#f59e0b','#ef4444','#ec4899'];
const PA_ICON_PATHS={
  plus:'<path d="M12 5v14M5 12h14"/>',
  arrow:'<path d="m9 6 6 6-6 6"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  repo:'<circle cx="6" cy="6" r="2.3"/><circle cx="6" cy="18" r="2.3"/><circle cx="18" cy="8" r="2.3"/><path d="M6 8.3v7.4M18 10.3c0 3.4-4.5 3.6-9.8 6"/>',
  flow:'<rect x="3" y="4" width="6" height="6" rx="1.5"/><rect x="15" y="14" width="6" height="6" rx="1.5"/><path d="M9 7h4a2 2 0 0 1 2 2v5"/>',
  alert:'<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  tapd:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 4v5"/>',
  edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash:'<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  branch:'<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 4-6 4-11 8"/>',
  merge:'<circle cx="6" cy="5" r="2"/><circle cx="18" cy="19" r="2"/><path d="M6 7v12M6 11c0 4 4 8 10 8"/>',
  ext:'<path d="M14 4h6v6M20 4l-9 9M19 14v6H4V5h6"/>',
  x:'<path d="M18 6 6 18M6 6l12 12"/>'
};
function paIcon(name,size=14){return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PA_ICON_PATHS[name]||''}</svg>`}

function projectIdentityWords(name){return String(name||'').replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2').match(/[A-Za-z0-9]+/g)||[]}
// Without a pinyin library a name with no latin letters falls back to proj-<seed> / PRJ.
function generateProjectIdentity(name,projects=[],seed=''){
  const words=projectIdentityWords(name),alpha=words.map(w=>w.replace(/[^A-Za-z]/g,'')).filter(Boolean);
  const taken=new Set(['new',...(projects||[]).map(p=>String(p?.id||'').toLowerCase())]);
  const keys=new Set((projects||[]).map(p=>String(p?.key||'').toUpperCase()));
  let id,key;
  if(alpha.length){
    // Leave room under the 64-character id column for a -N suffix.
    id=words.join('-').toLowerCase().slice(0,56).replace(/-+$/,'');
    key=(alpha.length>1?alpha.map(w=>w[0]).join(''):alpha[0].length<=6?alpha[0]:alpha[0].slice(0,3)).toUpperCase().slice(0,6);
  }else{
    const s=String(seed||'').toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,4)||Math.random().toString(36).slice(2,6);
    id='proj-'+s;key='PRJ';
  }
  const baseId=id;for(let n=2;taken.has(id);n++)id=`${baseId}-${n}`;
  const letter=i=>String.fromCharCode(65+i),baseKey=key.slice(0,5),longKey=key.slice(0,4);
  for(let i=0;keys.has(key)&&i<26;i++)key=baseKey+letter(i);
  for(let i=0;keys.has(key)&&i<676;i++)key=longKey+letter(Math.floor(i/26))+letter(i%26);
  return {id,key};
}
function filterAdminProjects(projects,repos,query,filter,userId){
  const q=String(query||'').trim().toLowerCase(),uid=Number(userId)||0;
  return (projects||[]).filter(p=>{
    const own=(repos||[]).filter(r=>r.projectId===p.id);
    if(filter==='setup'&&(p.restricted||own.length))return false;
    if(filter==='mine'&&(p.restricted||!(uid&&(Number(p.ownerId)===uid||(p.members||[]).some(m=>Number(m.userId)===uid)))))return false;
    if(!q)return true;
    return [p.name,p.id,p.key,...(p.restricted?[]:own.flatMap(r=>[r.name,r.gongfengProjectId,r.webUrl]))].some(v=>String(v||'').toLowerCase().includes(q));
  });
}
function parseProjectAdminRoute(hash){
  const parts=String(hash||'').replace(/^#\/?/,'').split('?')[0].split('/').filter(Boolean);
  if(parts[0]!=='projects')return null;
  let id=parts[1]||'';try{id=decodeURIComponent(id)}catch{}
  const requested=parts[2]==='advanced'?'tapd':parts[2];
  const tab=id!=='new'&&PROJECT_ADMIN_TABS.some(t=>t.id===requested)?requested:'basic';
  return {id,tab};
}
function projectAdminHash(id,tab){return id?`#/projects/${encodeURIComponent(id)}${id!=='new'&&tab&&tab!=='basic'?'/'+(tab==='tapd'?'advanced':tab):''}`:'#/projects'}
function projectPeopleIds(p){return [...new Set([p?.ownerId,...(p?.members||[]).map(m=>m.userId)].map(Number).filter(Boolean))]}
function blankProjectDraft(){return {id:'',key:'',name:'',description:'',color:PROJECT_SWATCHES[0],ownerId:Number(state.currentUser?.id)||'',workflowId:'generic-backend-delivery',defaultRepositoryId:'',businessDomainId:'',members:[],runEval:defaultRunEval(),tapdWorkspaceId:'',tapdIterationId:'',tapdClear:false}}
const PROJECT_MEMBER_ROLES=[{id:'maintainer',label:lfT('维护者', 'Maintainer')},{id:'member',label:lfT('成员', 'Member')},{id:'viewer',label:lfT('只读', 'Read-only')}];
function projectMemberRole(role){const r=String(role||'').trim().toLowerCase();return PROJECT_MEMBER_ROLES.some(x=>x.id===r)?r:'member'}
function projectDraftFrom(project){const d=clone(project)||{};d.members=(d.members||[]).filter(m=>Number(m.userId)!==Number(d.ownerId)).map(m=>({userId:Number(m.userId)||0,role:projectMemberRole(m.role)}));d.tapdClear=false;return d}
function projectDraftSignature(d){
  d=d||{};
  return JSON.stringify({id:String(d.id||''),key:String(d.key||'').trim().toUpperCase(),name:String(d.name||'').trim(),description:String(d.description||''),color:String(d.color||'').toLowerCase(),ownerId:Number(d.ownerId)||0,workflowId:String(d.workflowId||''),defaultRepositoryId:String(d.defaultRepositoryId||''),businessDomainId:String(d.businessDomainId||''),tapdWorkspaceId:String(d.tapdWorkspaceId||'').trim(),tapdIterationId:String(d.tapdIterationId||'').trim(),tapdClear:!!d.tapdClear,members:(d.members||[]).map(m=>[Number(m.userId)||0,projectMemberRole(m.role)])});
}
function projectDraftDirty(draft,base){return !!draft&&!!base&&projectDraftSignature(draft)!==projectDraftSignature(base)}
function projectAdminDirty(){return !!state.projectAdminDetailId&&state.projectDraftFor===state.projectAdminDetailId&&projectDraftDirty(state.projectDraft,state.projectDraftBase)}
function projectWorkflowName(id){const w=(state.data?.workflows||[]).find(x=>x.id===id);return w?`${w.generic?lfT('通用 · ', 'Starter · '):''}${w.name}`:''}
function projectCounts(projectId,issues,runs){
  const items=issues?.filter(issue=>issue.projectId===projectId);
  return {
    requirements:items?.length??'—',
    active:items?.filter(issue=>issueRunHealth(issue)==='active').length??'—',
    runs:runs?.filter(run=>isSOPRun(run)&&runProjectId(run)===projectId).length??'—'
  };
}
function projectCountsHTML(counts,projectId=''){
  const requirementsHint=lfT('本项目可见的工作项，包括平台需求和已同步的 Issue','Visible work items in this project, including local requirements and synced issues');
  const runsHint=lfT('包含从流程设计或 API 直接启动的运行','Includes runs started directly from the designer or API');
  const metric=(view,value,label,hint)=>{
    const content=`<b>${value}</b> ${label}`;
    return projectId
      ?`<a href="?projectId=${encodeURIComponent(projectId)}#/${view}" data-project-metric="${view}" title="${escapeHTML(hint)}" data-i18n-skip>${content}</a>`
      :`<span title="${escapeHTML(hint)}" data-i18n-skip>${content}</span>`;
  };
  return metric('issues',counts.requirements,lfT('个需求',counts.requirements===1?'requirement':'requirements'),requirementsHint)
    +metric('runs',counts.runs,lfT('次 LOOP 运行',counts.runs===1?'LOOP run':'LOOP runs'),runsHint)
    +(counts.active>0?`<span class="pa-live" data-i18n-skip><i></i><b>${counts.active}</b> ${lfT('个需求推进中',counts.active===1?'requirement in progress':'requirements in progress')}</span>`:'');
}

function projectCardHTML(p,ctx={}){
  const key=String(p.key||p.name||'P');
  const join=projectJoinCardHTML(p);
  if(p.restricted){
    const owner=p.ownerId?userById(p.ownerId):null;
    const ownerAvatar=p.ownerId?`<span class="pa-av" title="${escapeHTML(owner?userDisplay(owner):String(p.ownerId))}">${userAvatarHTML(owner||p.ownerId,48)}</span>`:'';
    return `<article class="pa-card is-restricted" data-project-restricted="${escapeHTML(p.id)}" data-i18n-data-attrs="aria-label" aria-label="${escapeHTML(lfT('未加入的项目 ','Project you have not joined: ')+(p.name||p.id))}">
    <div class="pa-card-top"><span class="pa-mark" style="background:${safeColor(p.color)}">${escapeHTML(key.slice(0,2).toUpperCase())}</span><div class="pa-card-m"><h3><span title="${escapeHTML(p.name||'')}">${escapeHTML(p.name||p.id)}</span></h3><div class="pa-card-sub" title="${escapeHTML(p.id)} · ${escapeHTML(p.key||'')}">${escapeHTML(p.id)} · ${escapeHTML(p.key||'—')}</div></div></div>
    <p class="pa-card-desc none">${lfT('仅项目成员可见项目详情', 'Only project members can see the details')}</p>
    <div class="pa-facts"><span class="pa-fact"><span>${lfT('未加入 · 申请通过后可见详情', 'Not joined · Details appear once your request is approved')}</span></span>${join.fact}</div>
    <div class="pa-card-foot"><div class="pa-avs">${ownerAvatar}</div>${join.action}</div>
  </article>`;
  }
  const repos=(ctx.repos||[]).filter(r=>r.projectId===p.id),counts=projectCounts(p.id,ctx.issues,ctx.runs);
  const people=projectPeopleIds(p),def=repos.find(r=>r.id===p.defaultRepositoryId);
  const repoFact=repos.length
    ?`<span class="pa-fact" title="${def?lfT('默认仓库', 'Default repository'):lfT('已绑定仓库，未设默认', 'Repositories bound, no default set')}">${paIcon('repo',12)}<span>${escapeHTML((def||repos[0]).name||lfT('仓库', 'Repository'))}${repos.length>1?` +${repos.length-1}`:''}</span></span>`
    :`<span class="pa-fact warn">${paIcon('alert',12)}<span>${lfT('未绑定代码仓库', 'No repository bound')}</span></span>`;
  const sop=ctx.workflowName?ctx.workflowName(p.workflowId):'';
  const avatars=people.slice(0,3).map(id=>{const u=userById(id);return `<span class="pa-av" title="${escapeHTML(u?userDisplay(u):String(id))}">${userAvatarHTML(u||id,48)}</span>`}).join('')+(people.length>3?`<span class="pa-av more">+${people.length-3}</span>`:'');
  return `<article class="pa-card" tabindex="0" role="link" data-project-open="${escapeHTML(p.id)}" data-i18n-data-attrs="aria-label" aria-label="${escapeHTML(lfT('打开项目 ','Open project ')+(p.name||p.id))}">
    <div class="pa-card-top"><span class="pa-mark" style="background:${safeColor(p.color)}">${escapeHTML(key.slice(0,2).toUpperCase())}</span><div class="pa-card-m"><h3><span title="${escapeHTML(p.name||'')}">${escapeHTML(p.name||p.id)}</span>${p.id===ctx.currentId?`<span class="pa-chip cur">${lfT('当前', 'Current')}</span>`:''}</h3><div class="pa-card-sub" title="${escapeHTML(p.id)} · ${escapeHTML(p.key||'')}">${escapeHTML(p.id)} · ${escapeHTML(p.key||'—')}</div></div><span class="pa-go">${paIcon('arrow',16)}</span></div>
    <p class="pa-card-desc${p.description?'':' none'}">${escapeHTML(p.description||lfT('暂无项目说明', 'No project description'))}</p>
    <div class="pa-facts">${repoFact}${sop?`<span class="pa-fact" title="${lfT('默认 LOOP', 'Default LOOP')}">${paIcon('flow',12)}<span>${escapeHTML(sop)}</span></span>`:''}${p.tapdWorkspaceId?`<span class="pa-fact" title="TAPD Workspace ${escapeHTML(p.tapdWorkspaceId)}">${paIcon('tapd',12)}<span>TAPD</span></span>`:''}${join.fact}</div>
    <div class="pa-card-foot"><div class="pa-avs">${avatars}</div><div class="pa-stats">${projectCountsHTML(counts)}</div>${join.action}</div>
  </article>`;
}
function projectAdminEmptyHTML(icon,title,text,action){return `<div class="pa-empty"><div class="pa-empty-ic">${paIcon(icon,22)}</div><b>${title}</b><p>${text}</p>${action||''}</div>`}
function defaultProjectAdminFilter(){
  if(isPlatformAdmin())return 'all';
  return state.currentUser?.id&&!state.currentUser?.isGuest?'mine':'all';
}
let projectDirectoryRefresh=null;
async function loadProjectDirectory(force){
  if(!state.authRequired||isPlatformAdmin()||!state.currentUser||state.currentUser.isGuest)return;
  if(!force&&state.projectDirectoryLoadedAt&&Date.now()-state.projectDirectoryLoadedAt<30000)return;
  state.projectDirectoryLoadedAt=Date.now();
  const refresh={};projectDirectoryRefresh=refresh;
  try{
    const list=await api('/api/projects?scope=all',{silent:true})||[];
    if(projectDirectoryRefresh!==refresh)return;
    state.projectDirectory=Array.isArray(list)?list:[];
  }catch{return}finally{if(projectDirectoryRefresh===refresh)projectDirectoryRefresh=null}
  if(activeViewName()==='projects'&&!state.projectAdminDetailId)renderProjectList();
}
function renderProjectList(){
  const host=$('#projectAdminList');if(!host)return;
  const filter=state.projectAdminFilter||defaultProjectAdminFilter(),query=state.projectAdminQuery||'';
  if(filter==='all')loadProjectDirectory();
  const projects=filter==='all'&&Array.isArray(state.projectDirectory)?state.projectDirectory:(state.data.projects||[]);
  const repos=state.data.repositories||[];
  const current=(state.data.projects||[]).find(project=>project.id===state.projectFilter&&!project.restricted);
  const shortcut=$('#currentProjectSettings');
  if(shortcut){
    shortcut.hidden=!current;
    shortcut.textContent=current?lfT(`配置当前项目 · ${current.name||current.id}`,`Configure current project · ${current.name||current.id}`):'';
    shortcut.onclick=()=>{if(current)openProjectAdminDetail(current.id)};
  }
  const list=filterAdminProjects(projects,repos,query,filter,state.currentUser?.id);
  list.sort((a,b)=>Number(b.id===current?.id)-Number(a.id===current?.id));
  $('#projectAdminCount').textContent=list.length;
  $$('#projectAdminFilters [data-project-filter]').forEach(b=>{const on=b.dataset.projectFilter===filter;b.classList.toggle('on',on);b.setAttribute('aria-selected',String(on))});
  const search=$('#projectAdminSearch');if(search&&document.activeElement!==search&&search.value!==query)search.value=query;
  if(!projects.length&&filter!=='mine')host.innerHTML=projectAdminEmptyHTML('repo',lfT('还没有项目', 'No projects yet'),lfT('项目是需求、仓库与团队的统一边界，先创建第一个项目。', 'A project is the shared boundary for requirements, repositories and the team. Create the first one.'),`<button type="button" class="button primary" data-project-new>${lfT('＋ 新建项目', '+ New project')}</button>`);
  else if(!list.length&&filter==='mine'&&!query)host.innerHTML=projectAdminEmptyHTML('repo',lfT('还没有加入任何项目', 'You haven\'t joined any projects yet'),lfT('你可以新建一个项目，或切换到「全部」申请加入已有项目。', 'Create a project, or switch to “All” to request to join an existing one.'),`<div style="display:flex;gap:8px;justify-content:center"><button type="button" class="button primary" data-project-new>${lfT('＋ 新建项目', '+ New project')}</button><button type="button" class="button ghost" data-project-browse-all>${lfT('浏览全部项目', 'Browse all projects')}</button></div>`);
  else if(!list.length)host.innerHTML=projectAdminEmptyHTML('search',lfT('没有匹配的项目', 'No matching projects'),lfT('换个关键词试试，或者新建一个项目。', 'Try a different keyword, or create a project.'),`<button type="button" class="button ghost" data-project-clear>${lfT('清除筛选', 'Clear filters')}</button>`);
  else host.innerHTML=`<div class="pa-grid">${list.map(p=>projectCardHTML(p,{repos,issues:state.issueSnapshotReady?state.data.issues:undefined,runs:state.issueSnapshotReady?state.data.runs:undefined,currentId:state.projectFilter,workflowName:projectWorkflowName})).join('')}</div>`;
  host.querySelectorAll('[data-project-open]').forEach(card=>{card.onclick=()=>openProjectAdminDetail(card.dataset.projectOpen);card.onkeydown=e=>{if(e.target===card&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openProjectAdminDetail(card.dataset.projectOpen)}}});
  host.querySelectorAll('[data-project-join]').forEach(b=>b.onclick=e=>{e.stopPropagation();applyProjectJoin(b.dataset.projectJoin)});
  host.querySelectorAll('[data-project-join-withdraw]').forEach(b=>b.onclick=e=>{e.stopPropagation();withdrawProjectJoin(Number(b.dataset.projectJoinWithdraw))});
  loadProjectJoinRequests();
  host.querySelectorAll('[data-project-new]').forEach(b=>b.onclick=()=>openProjectWizard());
  host.querySelectorAll('[data-project-browse-all]').forEach(b=>b.onclick=()=>{state.projectAdminFilter='all';renderProjectList()});
  host.querySelectorAll('[data-project-clear]').forEach(b=>b.onclick=()=>{state.projectAdminQuery='';state.projectAdminFilter=defaultProjectAdminFilter();if(search)search.value='';renderProjectList()});
}

function paRow(label,desc,control,opt={}){return `<div class="pa-row${opt.stack?' stack':''}"${opt.attrs||''}><div class="pa-row-copy"><div class="pa-row-lbl">${label}${opt.required?'<em>*</em>':''}</div>${desc?`<div class="pa-row-desc"${opt.descAttr||''}>${desc}</div>`:''}</div><div class="pa-row-ctl">${control}</div></div>`}
function paSection(title,desc,body,action=''){return `<div class="pa-sec"><div class="pa-sec-h"><div><h3>${title}</h3>${desc?`<p>${desc}</p>`:''}</div>${action}</div>${body}</div>`}
function projectIdentDesc(creating,custom){return creating?(custom?lfT('标识用于接口与链接，创建后不可修改；Key 是需求编号前缀与头像文字，最多 6 位。', 'The ID is used in APIs and links and cannot be changed after creation. The key is the requirement number prefix and avatar text, up to 6 characters.'):lfT('根据项目名称自动生成，一般无需修改。', 'Generated from the project name; usually no change is needed.')):lfT('标识用于接口与链接，创建后不可修改。', 'The project ID is used in APIs and links and is fixed after creation.')}
function projectIdentHTML(d,creating,custom){
  return `<div class="pa-ident" data-pa-ident-view${custom?' hidden':''}><code data-pa-ident-id class="${d.id?'':'ph'}" title="${escapeHTML(d.id||'')}">${escapeHTML(d.id||lfT('输入名称后生成', 'Generated once you enter a name'))}</code><span class="pa-ident-sep">·</span><code data-pa-ident-key class="${d.key?'':'ph'}">${escapeHTML(String(d.key||'—').toUpperCase())}</code><button type="button" class="pa-link" data-pa-ident-edit>${creating?lfT('自定义', 'Customize'):lfT('修改 Key', 'Edit key')}</button></div>
    <div class="pa-ident-edit" data-pa-ident-form${custom?'':' hidden'}><label><span>${lfT('标识', 'ID')}</span><input class="pa-input mono" name="id" value="${escapeHTML(d.id||'')}" required ${creating?'':'readonly'} spellcheck="false" placeholder="web-console"></label><label><span>Key</span><input class="pa-input mono" name="key" value="${escapeHTML(d.key||'')}" required maxlength="6" spellcheck="false" placeholder="DC"></label><button type="button" class="pa-link" ${creating?'data-pa-ident-auto>'+lfT('恢复自动','Reset to automatic'):'data-pa-ident-collapse>'+lfT('收起','Collapse')}</button></div>`;
}
function projectColorHTML(color){
  const cur=safeColor(color),preset=PROJECT_SWATCHES.includes(String(cur).toLowerCase());
  return `<div class="pa-swatches">${PROJECT_SWATCHES.map(c=>`<button type="button" class="pa-sw${c===String(cur).toLowerCase()?' on':''}" data-pa-color="${c}" style="background:${c};color:${c}" aria-label="${lfT(`品牌色 ${c}`, `Brand color ${c}`)}" aria-pressed="${c===String(cur).toLowerCase()}"></button>`).join('')}<label class="pa-sw pa-sw-custom${preset?'':' on'}" title="${lfT('自定义颜色', 'Custom color')}" style="color:${cur}${preset?'':`;background:${cur}`}"><input type="color" data-pa-color-custom value="${cur.length===7?cur:'#536dfe'}" aria-label="${lfT('自定义品牌色', 'Custom brand color')}"></label><code class="pa-sw-hex" data-pa-color-hex>${escapeHTML(String(cur).toUpperCase())}</code><input type="hidden" name="color" value="${escapeHTML(cur)}"></div>`;
}
function repoCardHTML(r,isDefault){
  const info=parseGongfengRepoURL(globalThis.LoopForgeGitRepositoryReference(r)),path=info?.project||r.gongfengProjectId||'',web=r.provider==='ssh'?r.webUrl||'':info?.webUrl||'',name=r.name||info?.name||path||r.id;
  const updated=typeof knownTime==='function'?knownTime(r.updatedAt):null;
  return `<article class="pa-rc" data-repo-card="${escapeHTML(r.id)}">
    <div class="pa-rc-top"><span class="pa-rc-ic">${paIcon('repo',15)}</span><div class="pa-rc-m"><h4 title="${escapeHTML(name)}">${escapeHTML(name)}</h4><code title="${escapeHTML(repoDisplayPath(info,path))}">${escapeHTML(repoDisplayPath(info,path))}</code></div><div class="pa-rc-acts"><button type="button" class="pa-icon-btn" data-repo-edit="${escapeHTML(r.id)}" title="${lfT('编辑', 'Edit')}" aria-label="${lfT(`编辑仓库 ${escapeHTML(name)}`, `Edit repository ${escapeHTML(name)}`)}">${paIcon('edit')}</button><button type="button" class="pa-icon-btn danger" data-repo-delete="${escapeHTML(r.id)}" title="${lfT('删除', 'Delete')}" aria-label="${lfT(`删除仓库 ${escapeHTML(name)}`, `Delete repository ${escapeHTML(name)}`)}">${paIcon('trash')}</button></div></div>
    <div class="pa-tags"><span class="pa-tag" title="${lfT('主分支', 'Default branch')}">${paIcon('branch',11)}${escapeHTML(r.defaultBranch||'main')}</span>${r.integrateBranch?`<span class="pa-tag" title="${lfT('集成分支', 'Integration branch')}">${paIcon('merge',11)}${escapeHTML(r.integrateBranch)}</span>`:`<span class="pa-tag muted">${lfT('未配置集成分支', 'No integration branch configured')}</span>`}${isDefault?`<span class="pa-tag def">${lfT('默认', 'Default')}</span>`:''}</div>
    <div class="pa-rc-foot"><small>${updated?lfT(`更新于 ${relativeTime(updated)}`, `Updated ${relativeTime(updated)}`):'&nbsp;'}</small>${web?`<a class="pa-link outline" href="${escapeHTML(web)}" target="_blank" rel="noopener noreferrer">${repoProviderLabel(info)} ${paIcon('ext',11)}</a>`:''}</div>
  </article>`;
}
function projectRepoListHTML(repos,defaultId){
  if(!repos.length)return projectAdminEmptyHTML('repo',lfT('还没有绑定代码仓库', 'No code repo linked yet'),lfT('绑定后，Agent 执行 LOOP 时会自动克隆仓库并在工作分支上提交。第一个仓库会自动设为默认。', 'Once connected, agents clone the repository when running a LOOP and commit on a working branch. The first repository is set as the default automatically.'),`<ol class="pa-steps"><li><span>1</span>${lfT('粘贴 Git HTTP(S) 链接或 Git SSH 地址', 'Paste a Git HTTP(S) URL or Git SSH address')}</li><li><span>2</span>${lfT('确认分支', 'Confirm the branches')}</li><li><span>3</span>${lfT('保存即生效', 'Takes effect once saved')}</li></ol><button type="button" class="button primary" data-repo-add>${lfT('＋ 添加第一个仓库', '+ Add the first repository')}</button>`);
  return `<div class="pa-rgrid">${repos.map(r=>repoCardHTML(r,r.id===defaultId)).join('')}<button type="button" class="pa-rc-add" data-repo-add><i>${paIcon('plus',14)}</i><b>${lfT('添加仓库', 'Add repository')}</b></button></div>`;
}
function projectMembersPanelHTML(d,saved){
  const owner=userById(d.ownerId);
  const members=(d.members||[]).map((m,i)=>{const u=userById(m.userId);return `<div class="member-row pa-member-row" data-member-row="${i}"><span class="member-avatar">${userAvatarHTML(u,48)}</span><select class="select member-role" data-m="role" aria-label="${lfT('成员角色', 'Member role')}">${PROJECT_MEMBER_ROLES.map(r=>`<option value="${r.id}"${projectMemberRole(m.role)===r.id?' selected':''}>${r.label}</option>`).join('')}</select>${userCombobox(`member-${i}`,m.userId,lfT('请选择项目成员', 'Select project members'),'data-m="userId"')}<button type="button" data-remove-member="${i}" title="${lfT('移除成员', 'Remove member')}" aria-label="${lfT('移除成员', 'Remove member')}">×</button></div>`}).join('');
  return paSection(lfT('负责人', 'Owner'),lfT('Owner 是项目的默认责任人，接收需要介入的通知。', 'The owner is responsible for the project by default and receives alerts when intervention is needed.'),`<div class="pa-rows"><div class="member-row owner-row pa-member-row"><span class="member-avatar owner">${userAvatarHTML(owner,48)}</span><span class="member-kind owner">Owner</span>${userCombobox('ownerId',d.ownerId,lfT('请选择项目 Owner', 'Select a project owner'))}<span></span></div></div>`)
    +paSection(lfT('成员', 'Member'),lfT('维护者和成员可推进需求、修改项目内角色与 LOOP；维护者还能管理通知机器人和上报数据源；只读成员只能查看。', 'Maintainers and members can move requirements forward and edit the project\'s roles and LOOPs; maintainers also manage notification bots and report sources; read-only members can only view.'),`<div class="pa-rows" id="memberRows">${members||`<div class="pa-rows-empty">${lfT('还没有其他成员', 'No other members yet')}</div>`}</div>`,`<button id="addMember" type="button" class="button ghost small">${lfT('＋ 添加成员', '+ Add member')}</button>`)
    +(saved&&canReviewProjectJoin(saved)?paSection(lfT('加入申请', 'Join requests'),lfT('通过后申请人立即成为项目成员；通过前可调整授予的角色。', 'Approving adds the applicant to the project right away; adjust the granted role before approving.'),`<div class="pa-rows" data-pa-join-box>${projectJoinRowsHTML(saved)}</div>`):'');
}
function projectAdminFormHTML(d,ctx){
  const {creating,custom,repos,saved}=ctx;
  const defaultRepo=repos.some(r=>r.id===d.defaultRepositoryId)?d.defaultRepositoryId:'';
  const repoOptions=repos.map(r=>`<option value="${escapeHTML(r.id)}" ${r.id===defaultRepo?'selected':''}>${escapeHTML(r.name||r.gongfengProjectId||r.id)}</option>`).join('');
  const repoDesc=creating?lfT('保存项目后，在「代码仓库」中添加。', 'After saving the project, add one under Repositories.'):repos.length?lfT('只能从「代码仓库」中已绑定的仓库里选。', 'Choose from the repositories already linked under Repositories.'):lfT('还没有仓库，可在「代码仓库」中添加。', 'No repositories yet. Add one under Repositories.');
  const basic=paSection(lfT('项目身份', 'Project identity'),lfT('项目在工作台、需求和通知里的显示方式。', 'How the project appears in the workbench, requirements and notifications.'),`<div class="pa-rows">
      ${paRow(lfT('项目名称', 'Project name'),lfT('显示在项目列表与工作台顶部。', 'Shown in the project list and the workbench header.'),`<input class="pa-input" name="name" value="${escapeHTML(d.name||'')}" required maxlength="80" placeholder="${lfT('例如 Web Console', 'e.g. Web Console')}">`,{required:true})}
      ${paRow(lfT('标识与 Key', 'Project ID and key'),projectIdentDesc(creating,custom),projectIdentHTML(d,creating,custom),{descAttr:' data-pa-ident-desc'})}
      ${paRow(lfT('品牌色', 'Brand color'),lfT('用于项目头像和标签。', 'Used for the project avatar and labels.'),projectColorHTML(d.color))}
      ${paRow(lfT('项目说明', 'Description'),lfT('可选，简要说明项目范围，Agent 会把它作为上下文。', 'Optional background that agents use to understand the project.'),`<textarea class="pa-input" name="description" rows="3" placeholder="${lfT('这个项目负责什么？', 'What does this project cover?')}">${escapeHTML(d.description||'')}</textarea>`,{stack:true})}
    </div>`)+paSection(lfT('默认设置', 'Defaults'),lfT('新建需求时自动带上的流程与仓库。', 'Starting workflow and repository choices for new requirements.'),`<div class="pa-rows">
      ${creating&&!Number(state.currentUser?.id)?paRow(lfT('项目 Owner', 'Project owner'),lfT('项目的默认责任人，创建后可在「项目成员」中调整。', 'The default owner of the project. You can change it under Project members after creation.'),userCombobox('ownerId',d.ownerId,lfT('请选择项目 Owner', 'Select a project owner')),{required:true}):''}
      ${paRow(lfT('默认 LOOP', 'Default LOOP'),lfT('用于新需求的默认流程；已关联 LOOP 的需求保留原绑定。', 'New requirements use this LOOP by default. Existing linked LOOPs stay in place.'),projectDefaultSOPField(d),{required:true})}
      ${paRow(lfT('默认代码仓库', 'Default repository'),repoDesc,`<select name="defaultRepositoryId" class="select" ${repos.length?'':'disabled'}><option value="">${lfT('暂未绑定', 'Not linked')}</option>${repoOptions}</select>`)}
    </div>`);
  const configured=!!(saved?.tapdWorkspaceId||saved?.tapdIterationId);
  const tapdPanel=(tapdIntegrationAvailable(saved)?paSection(lfT('TAPD 需求池', 'TAPD requirement pool'),lfT('配置后可在需求页从 TAPD 导入需求，澄清结论会回写到 TAPD 单。', 'Once configured, you can import requirements from TAPD on the requirements page, and clarification results are written back to the TAPD item.'),`<div class="pa-rows">
      ${paRow('Workspace ID',lfT('TAPD 项目 URL 中 /tapd_fe/ 后的数字。', 'The number after /tapd_fe/ in the TAPD project URL.'),`<input class="pa-input mono" name="tapdWorkspaceId" value="${escapeHTML(d.tapdWorkspaceId||'')}" placeholder="${lfT('例如 20375341', 'For example 20375341')}" spellcheck="false">`)}
      ${paRow('Iteration ID',lfT('可选，只导入该迭代内的需求。', 'Optional. Imports only requirements in this iteration.'),`<input class="pa-input mono" name="tapdIterationId" value="${escapeHTML(d.tapdIterationId||'')}" placeholder="${lfT('留空导入全部', 'Leave blank to import everything')}" spellcheck="false">`)}
    </div>`):'')+paSection(lfT('危险操作', 'Danger zone'),'',`<div class="pa-rows">${projectDeleteRow(saved)}${configured?paRow(`${lfT('清除已保存的 TAPD 配置', 'Clear the saved TAPD configuration')}${configured?` <span class="pa-chip">${lfT('当前已配置', 'Configured')}</span>`:''}`,lfT('保存项目设置时同时清空 Workspace 与 Iteration，已导入的需求不受影响。', 'The workspace and iteration are cleared when you save project settings. Requirements already imported are not affected.'),`<label class="pa-switch-wrap"><input type="checkbox" name="tapdClear" role="switch" ${d.tapdClear?'checked':''} aria-label="${lfT('清除已保存的 TAPD 配置', 'Clear the saved TAPD configuration')}"><span class="pa-switch danger"></span></label>`,{attrs:' data-pa-row-inline'}):''}</div>`);
  const panels={basic,repos:paSection(lfT('代码仓库', 'Repositories'),lfT('Agent 执行 LOOP 时会克隆这些仓库。仓库保存后立即生效，无需点「保存项目设置」。', 'Agents clone these repositories when running LOOPs. Repository changes take effect as soon as you save them.'),`<div data-pa-repo-box>${projectRepoListHTML(repos,saved?.defaultRepositoryId||'')}</div>`,repos.length?`<button type="button" class="button ghost small" data-repo-add>${lfT('＋ 添加仓库', '+ Add repository')}</button>`:''),members:projectMembersPanelHTML(d,saved),tapd:tapdPanel};
  const tab=state.projectAdminTab||'basic';
  return PROJECT_ADMIN_TABS.map(t=>`<section class="pa-panel" data-pa-panel="${t.id}" id="paPanel-${t.id}" role="tabpanel" aria-labelledby="paTab-${t.id}"${t.id===tab?'':' hidden'}>${creating&&t.id!=='basic'?'':panels[t.id]}</section>`).join('')
    +`<div class="pa-savebar-dock"><div class="pa-savebar" data-pa-savebar inert><span class="pa-savebar-tx"><i></i><span data-pa-savebar-text>${lfT('有未保存的修改', 'Unsaved changes')}</span></span><button type="button" class="button ghost" data-pa-discard>${lfT('放弃修改', 'Discard changes')}</button><button type="submit" class="button primary" data-pa-submit>${lfT('保存项目设置', 'Save project settings')}</button></div></div>`;
}
function renderProjectAdminHead(){
  const d=state.projectDraft||{},creating=state.projectAdminDetailId==='new',saved=(state.data.projects||[]).find(p=>p.id===state.projectAdminDetailId);
  const name=String(d.name||'').trim()||(creating?lfT('新项目', 'New project'):saved?.name||''),key=String(d.key||'').trim().toUpperCase();
  const crumb=$('#projectAdminCrumb');if(crumb){crumb.textContent=creating?lfT('新建项目', 'New project'):name;crumb.title=crumb.textContent}
  const head=$('#projectAdminHead');if(!head)return;
  const counts=projectCounts(state.projectAdminDetailId,state.issueSnapshotReady?state.data.issues:undefined,state.issueSnapshotReady?state.data.runs:undefined),sop=projectWorkflowName(d.workflowId),members=projectPeopleIds(d).length;
  const permission=canManageProjectSettings(saved)?lfT('可修改项目配置','Can edit project settings'):lfT('项目配置只读','Read-only project settings');
  head.innerHTML=`<span class="pa-mark lg" style="background:${safeColor(d.color)}">${escapeHTML((key||(creating?'NEW':name)||'P').slice(0,2).toUpperCase())}</span><div class="pa-dhd-m"><h1><span title="${escapeHTML(name)}">${escapeHTML(name)}</span>${key?`<span class="pa-chip">${escapeHTML(key)}</span>`:''}${!creating&&saved?.id===state.projectFilter?`<span class="pa-chip cur">${lfT('当前工作台项目', 'Current workbench project')}</span>`:''}${creating?'':`<span class="pa-chip" data-i18n-skip>${permission}</span>`}</h1><p>${escapeHTML(creating?lfT('填写项目名称并创建，之后即可绑定代码仓库、邀请成员。', 'Enter a project name and create it, then connect repositories and invite members.'):(d.description||''))}</p>${creating?'':`<div class="pa-dmeta"><span data-i18n-skip>${paIcon('user',12)}<b>${members}</b> ${lfT('位成员',members===1?'member':'members')}</span>${projectCountsHTML(counts,saved?.id)}${sop?`<span>${paIcon('flow',12)}${escapeHTML(sop)}</span>`:''}</div><p class="pa-count-scope" data-i18n-skip>${lfT('需求包含可见的平台需求和已同步的 Issue。LOOP 运行也包含从流程设计或 API 直接启动的记录。','Requirements include visible local work items and synced issues. LOOP runs include those started directly from the designer or API.')}</p>`}</div>`;
  head.querySelectorAll('[data-project-metric]').forEach(link=>link.onclick=event=>{
    if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    event.preventDefault();
    void openProjectMetric(saved.id,link.dataset.projectMetric);
  });
}
async function openProjectMetric(id,view){
  if(!await confirmDiscardProjectDraft())return;
  if(projectAdminDirty())resetProjectAdminDetail();
  if(id!==state.projectFilter&&!await selectProject(id))return;
  if(view==='runs')return openScopedRunList();
  clearIssueListFilters();
  switchView('issues');
}
function syncProjectAdminTabs(){
  const bar=$('#projectAdminTabs');if(!bar)return;
  const creating=state.projectAdminDetailId==='new',d=state.projectDraft||{},tab=state.projectAdminTab||'basic',errors=state.projectAdminErrors||{};
  const repoCount=creating?0:(state.data.repositories||[]).filter(r=>r.projectId===state.projectAdminDetailId).length;
  if(!bar.querySelector('.pa-tab-ind')){
    bar.innerHTML=PROJECT_ADMIN_TABS.map(t=>`<button type="button" role="tab" class="pa-tab" id="paTab-${t.id}" data-pa-tab="${t.id}" aria-controls="paPanel-${t.id}">${t.label}<span class="pa-tab-n" hidden></span><span class="pa-tab-dot" hidden></span></button>`).join('')+'<span class="pa-tab-ind" aria-hidden="true"></span>';
    bar.querySelectorAll('[data-pa-tab]').forEach(b=>b.onclick=()=>setProjectAdminTab(b.dataset.paTab));
    bar.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;const ids=PROJECT_ADMIN_TABS.map(t=>t.id),i=ids.indexOf(state.projectAdminTab||'basic'),next=ids[(i+(e.key==='ArrowRight'?1:ids.length-1))%ids.length];if(setProjectAdminTab(next)!==false)bar.querySelector(`[data-pa-tab="${next}"]`)?.focus()};
  }
  bar.querySelectorAll('[data-pa-tab]').forEach(b=>{
    const id=b.dataset.paTab,on=id===tab,locked=creating&&id!=='basic',n=b.querySelector('.pa-tab-n'),dot=b.querySelector('.pa-tab-dot');
    b.classList.toggle('on',on);b.classList.toggle('locked',locked);b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;
    if(locked){b.setAttribute('aria-disabled','true');b.title=lfT('保存项目后可用', 'Available after the project is saved')}else{b.removeAttribute('aria-disabled');b.removeAttribute('title')}
    const count=id==='repos'?repoCount:id==='members'?projectPeopleIds(d).length:null;
    n.hidden=creating||count==null;n.textContent=count==null?'':String(count);dot.hidden=!errors[id];
  });
  moveProjectAdminTabIndicator();
}
function moveProjectAdminTabIndicator(){
  const bar=$('#projectAdminTabs'),a=bar?.querySelector('.pa-tab.on'),ind=bar?.querySelector('.pa-tab-ind');
  if(!a||!ind||!a.offsetWidth)return;
  ind.style.width=Math.max(0,a.offsetWidth-16)+'px';ind.style.transform=`translateX(${a.offsetLeft+8}px)`;
}
function setProjectAdminTab(tab,opt={}){
  if(!PROJECT_ADMIN_TABS.some(t=>t.id===tab))tab='basic';
  if(state.projectAdminDetailId==='new'&&tab!=='basic'){if(!opt.silent)toast(lfT('保存项目后可用', 'Available after the project is saved'),'warn');return false}
  state.projectAdminTab=tab;
  $$('#projectAdminForm [data-pa-panel]').forEach(p=>p.hidden=p.dataset.paPanel!==tab);
  syncProjectAdminTabs();
  if(!opt.silent&&activeViewName()==='projects'){const next=projectAdminHash(state.projectAdminDetailId,tab);if(location.hash!==next)history.replaceState(history.state,'',next)}
  return true;
}
function syncProjectAdminSaveBar(){
  const bar=$('#projectAdminForm [data-pa-savebar]');if(!bar)return;
  const creating=state.projectAdminDetailId==='new',show=creating||(!bar.closest('.is-read-only')&&projectAdminDirty());
  bar.classList.toggle('show',show);bar.inert=!show;
  bar.querySelector('[data-pa-savebar-text]').textContent=creating?lfT('新项目尚未保存', 'The new project has not been saved yet'):lfT('有未保存的修改', 'Unsaved changes');
  bar.querySelector('[data-pa-discard]').textContent=creating?lfT('取消', 'Cancel'):lfT('放弃修改', 'Discard changes');
  bar.querySelector('[data-pa-submit]').textContent=creating?lfT('创建项目', 'Create project'):lfT('保存项目设置', 'Save project settings');
}
function syncProjectIdentity(){
  const form=$('#projectAdminForm'),d=state.projectDraft;if(!form||!d)return;
  const creating=state.projectAdminDetailId==='new',custom=!!state.projectIdentCustom;
  if(creating&&!custom){
    const g=String(d.name||'').trim()?generateProjectIdentity(d.name,state.data.projects||[],state.projectIdentSeed):{id:'',key:''};
    d.id=g.id;d.key=g.key;
    if(form.elements.id)form.elements.id.value=g.id;
    if(form.elements.key)form.elements.key.value=g.key;
  }
  const idChip=form.querySelector('[data-pa-ident-id]'),keyChip=form.querySelector('[data-pa-ident-key]');
  if(idChip){idChip.textContent=d.id||lfT('输入名称后生成', 'Generated once you enter a name');idChip.title=d.id||'';idChip.classList.toggle('ph',!d.id)}
  if(keyChip){keyChip.textContent=String(d.key||'—').toUpperCase();keyChip.classList.toggle('ph',!d.key)}
  const view=form.querySelector('[data-pa-ident-view]'),edit=form.querySelector('[data-pa-ident-form]'),desc=form.querySelector('[data-pa-ident-desc]');
  if(view)view.hidden=custom;if(edit)edit.hidden=!custom;if(desc)desc.textContent=projectIdentDesc(creating,custom);
}
function captureProjectAdminForm(){
  const form=$('#projectAdminForm'),d=state.projectDraft;if(!form||!d||form.dataset.projectFor!==state.projectDraftFor)return;
  if(form.classList.contains('is-read-only'))return;
  const el=form.elements;
  ['name','description','color','workflowId','defaultRepositoryId','tapdWorkspaceId','tapdIterationId','key'].forEach(n=>{if(el[n])d[n]=el[n].value});
  if(state.projectAdminDetailId==='new'&&el.id)d.id=el.id.value.trim();
  if(el.tapdClear)d.tapdClear=!!el.tapdClear.checked;
  if(el.ownerId){
    d.ownerId=Number(el.ownerId.value)||0;
    d.members=[...form.querySelectorAll('[data-member-row]')].map(row=>({userId:Number(row.querySelector('input[type="hidden"]')?.value)||0,role:projectMemberRole(row.querySelector('[data-m="role"]')?.value)}));
  }
}
let projectAdminInvalidPending=false;
function projectAdminRevealField(el){
  const panel=el?.closest?.('[data-pa-panel]');if(!panel)return;
  const tab=panel.dataset.paPanel;
  state.projectAdminErrors={...(state.projectAdminErrors||{}),[tab]:true};
  const target=el.type==='hidden'?el.closest('[data-user-combobox]')?.querySelector('[data-user-combobox-trigger]')||el:el;
  target.classList?.add('bad');
  if(projectAdminInvalidPending){syncProjectAdminTabs();return}
  projectAdminInvalidPending=true;setTimeout(()=>{projectAdminInvalidPending=false},0);
  if(el.closest('[data-pa-ident-form]')&&!state.projectIdentCustom){state.projectIdentCustom=true;syncProjectIdentity()}
  if(state.projectAdminTab!==tab)setProjectAdminTab(tab);else syncProjectAdminTabs();
  if(target!==el)setTimeout(()=>target.focus?.(),0);
}
// Called by saveProjectAdmin for checks the browser cannot express with required.
function projectAdminFail(form,name,message){
  const el=form?.elements?.[name]||(name==='members'?form?.querySelector?.('#memberRows [data-user-combobox-trigger]'):null);
  if(el){projectAdminRevealField(el);setTimeout(()=>(el.type==='hidden'?null:el)?.focus?.(),0)}
  toast(message,'err');return false;
}
function onProjectAdminInput(e){
  const t=e.target,form=$('#projectAdminForm');if(!form||!t?.name&&!t?.dataset)return;
  if(t.matches?.('[data-join-role]')){
    const id=t.closest('[data-join-row]')?.dataset.joinRow;
    if(id)(state.projectJoinRoles||(state.projectJoinRoles={}))[id]=projectMemberRole(t.value);
    return;
  }
  if(t.matches?.('[data-pa-color-custom]')){setProjectAdminColor(t.value);return}
  t.classList?.remove('bad');t.closest?.('[data-user-combobox]')?.querySelector('[data-user-combobox-trigger]')?.classList.remove('bad');
  captureProjectAdminForm();
  if(t.name==='name')syncProjectIdentity();
  if(t.name==='key'||t.name==='id')syncProjectIdentity();
  const panel=t.closest?.('[data-pa-panel]');
  if(panel&&state.projectAdminErrors?.[panel.dataset.paPanel]&&!panel.querySelector('.bad')){const next={...state.projectAdminErrors};delete next[panel.dataset.paPanel];state.projectAdminErrors=next}
  renderProjectAdminHead();syncProjectAdminTabs();syncProjectAdminSaveBar();
}
function setProjectAdminColor(color){
  const form=$('#projectAdminForm');if(!form||!/^#[0-9a-f]{6}$/i.test(color))return;
  form.elements.color.value=color;
  const lower=color.toLowerCase(),preset=PROJECT_SWATCHES.includes(lower);
  form.querySelectorAll('[data-pa-color]').forEach(b=>{const on=b.dataset.paColor===lower;b.classList.toggle('on',on);b.setAttribute('aria-pressed',String(on))});
  const custom=form.querySelector('.pa-sw-custom');if(custom){custom.classList.toggle('on',!preset);custom.style.background=preset?'':color;custom.style.color=color}
  const hex=form.querySelector('[data-pa-color-hex]');if(hex)hex.textContent=color.toUpperCase();
  captureProjectAdminForm();renderProjectAdminHead();syncProjectAdminSaveBar();
}
function bindProjectAdminForm(form){
  if(form.dataset.paBound)return;form.dataset.paBound='true';
  form.addEventListener('input',onProjectAdminInput);
  form.addEventListener('change',onProjectAdminInput);
  form.addEventListener('invalid',e=>projectAdminRevealField(e.target),true);
  form.addEventListener('click',e=>{
    const t=e.target instanceof Element?e.target:null;if(!t)return;
    const sw=t.closest('[data-pa-color]');if(sw){setProjectAdminColor(sw.dataset.paColor);return}
    if(t.closest('[data-pa-ident-edit]')){state.projectIdentCustom=true;syncProjectIdentity();(state.projectAdminDetailId==='new'?form.elements.id:form.elements.key)?.focus();return}
    if(t.closest('[data-pa-ident-auto]')){state.projectIdentCustom=false;form.elements.id?.classList.remove('bad');form.elements.key?.classList.remove('bad');syncProjectIdentity();renderProjectAdminHead();syncProjectAdminSaveBar();return}
    if(t.closest('[data-pa-ident-collapse]')){state.projectIdentCustom=false;syncProjectIdentity();return}
    if(t.closest('[data-pa-discard]')){discardProjectAdminDraft();return}
    if(t.closest('[data-repo-add]')){if(typeof openRepoDrawer==='function')openRepoDrawer('');return}
    const edit=t.closest('[data-repo-edit]');if(edit){if(typeof openRepoDrawer==='function')openRepoDrawer(edit.dataset.repoEdit);return}
    const del=t.closest('[data-repo-delete]');if(del){deleteProjectRepository(del.dataset.repoDelete);return}
    const pdel=t.closest('[data-project-delete]');if(pdel){deleteProjectAdmin(pdel.dataset.projectDelete);return}
    const jok=t.closest('[data-join-approve]');if(jok){reviewProjectJoin(Number(jok.dataset.joinApprove),true,jok.closest('[data-join-row]')?.querySelector('[data-join-role]')?.value);return}
    const jno=t.closest('[data-join-reject]');if(jno){reviewProjectJoin(Number(jno.dataset.joinReject),false);return}
    const rm=t.closest('[data-remove-member]');if(rm){captureProjectAdminForm();state.projectDraft.members.splice(+rm.dataset.removeMember,1);renderProjectDetail({force:true});return}
    if(t.closest('#addMember')){captureProjectAdminForm();state.projectDraft.members.push({userId:0,role:'member'});renderProjectDetail({force:true});setTimeout(()=>form.querySelector('#memberRows [data-member-row]:last-child [data-user-combobox-trigger]')?.click(),0)}
  });
}
function protectProjectSettings(form,writable){
  form.classList.toggle('is-read-only',!writable);
  if(writable)return;
  form.querySelectorAll('input, select, textarea, button').forEach(control=>{
    if(!control.matches('[data-join-role],[data-join-approve],[data-join-reject]'))control.disabled=true;
  });
  form.querySelectorAll('[data-pa-ident-edit],[data-repo-add],[data-repo-edit],[data-repo-delete],[data-remove-member],#addMember').forEach(control=>control.hidden=true);
}
function renderProjectDetail(opt={}){
  const form=$('#projectAdminForm');if(!form)return;
  const id=state.projectAdminDetailId,creating=id==='new',projects=state.data.projects||[],saved=creating?null:projects.find(p=>p.id===id);
  if(!creating&&!saved){
    toast(lfT('项目不存在或无权访问，已返回项目列表', 'The project does not exist or you do not have access to it. Returned to the project list.'),'warn');
    resetProjectAdminDetail();
    if(activeViewName()==='projects'&&parseProjectAdminRoute(location.hash)?.id)history.replaceState(null,'',projectAdminHash(''));
    return renderProjectAdmin();
  }
  if(!state.projectDraft||state.projectDraftFor!==id){
    state.projectDraft=creating?blankProjectDraft():projectDraftFrom(saved);
    state.projectDraftFor=id;state.projectDraftBase=clone(state.projectDraft);
    state.projectIdentCustom=false;state.projectIdentSeed=Math.random().toString(36).slice(2,6);state.projectAdminErrors={};
    opt.force=true;
  }
  const writable=creating||canManageProjectSettings(saved);
  const mode=creating?'new':writable?'edit':'read';
  const typing=form.dataset.projectFor===id&&form.dataset.mode===mode&&form.contains(document.activeElement)&&document.activeElement!==form;
  if(opt.force||!typing){
    const repos=creating?[]:(state.data.repositories||[]).filter(r=>r.projectId===id);
    form.innerHTML=projectAdminFormHTML(state.projectDraft,{creating,custom:!!state.projectIdentCustom,repos,saved});
    form.dataset.projectFor=id;form.dataset.mode=mode;
    protectProjectSettings(form,writable);
    bindProjectAdminForm(form);bindUserSearches(form);
  }
  syncProjectIdentity();renderProjectAdminHead();
  if(!creating)loadProjectJoinRequests();
  if(!PROJECT_ADMIN_TABS.some(t=>t.id===state.projectAdminTab)||creating&&state.projectAdminTab!=='basic')state.projectAdminTab='basic';
  form.querySelectorAll('[data-pa-panel]').forEach(p=>p.hidden=p.dataset.paPanel!==state.projectAdminTab);
  syncProjectAdminTabs();syncProjectAdminSaveBar();
  requestAnimationFrame?.(moveProjectAdminTabIndicator);
}
function renderProjectAdmin(opt={}){
  const listView=$('#projectListView'),detailView=$('#projectDetailView');if(!listView||!detailView||!state.data)return;
  const detail=!!state.projectAdminDetailId;
  listView.hidden=detail;detailView.hidden=!detail;
  if(detail)renderProjectDetail(opt);else renderProjectList();
}
function resetProjectAdminDetail(){
  state.projectAdminDetailId=null;state.projectAdminTab='basic';state.projectDraft=null;state.projectDraftFor='';state.projectDraftBase=null;state.projectIdentCustom=false;state.projectAdminErrors={};
  if(typeof closeRepoDrawer==='function')closeRepoDrawer();
}
function syncProjectAdminRouteState(){
  const route=parseProjectAdminRoute(location.hash);
  if(!route||!route.id){if(state.projectAdminDetailId)resetProjectAdminDetail();return}
  if(route.id==='new'){if(state.projectAdminDetailId)resetProjectAdminDetail();openProjectWizard();return}
  if(route.id!==state.projectAdminDetailId){resetProjectAdminDetail();state.projectAdminDetailId=route.id}
  state.projectAdminTab=route.tab;
}
async function confirmDiscardProjectDraft(){
  if(!projectAdminDirty())return true;
  const name=String(state.projectDraft?.name||'').trim()||lfT('新项目', 'New project');
  return afConfirm({title:lfT('放弃未保存的修改？', 'Discard unsaved changes?'),message:lfT(`「${name}」有未保存的修改，离开后这些修改会丢失。`, `“${name}” has unsaved changes. Leaving now discards them.`),danger:true,confirmText:lfT('放弃修改', 'Discard changes'),cancelText:lfT('继续编辑', 'Keep editing')});
}
let projectAdminListScroll=0;
function openProjectAdminDetail(id,tab='basic'){
  if(id==='new')return openProjectWizard();
  if(!state.projectAdminDetailId)projectAdminListScroll=$('#projectsView')?.scrollTop||0;
  resetProjectAdminDetail();
  state.projectAdminDetailId=id;state.projectAdminTab=id==='new'?'basic':tab;
  const next=projectAdminHash(id,state.projectAdminTab);
  if(location.hash!==next)history.pushState({paDetail:true},'',next);
  renderProjectAdmin({force:true});
  $('#projectsView')?.scrollTo?.(0,0);
  if(id==='new')setTimeout(()=>$('#projectAdminForm')?.elements.name?.focus(),60);
}
async function leaveProjectAdminDetail(){
  if(!state.projectAdminDetailId)return true;
  if(!(await confirmDiscardProjectDraft()))return false;
  resetProjectAdminDetail();
  if(history.state?.paDetail)history.back();
  else if(location.hash!==projectAdminHash(''))history.pushState(null,'',projectAdminHash(''));
  renderProjectAdmin();
  $('#projectsView').scrollTop=projectAdminListScroll;
  return true;
}
// hashchange inside the projects view: back/forward between list and details.
async function applyProjectAdminRoute(){
  const route=parseProjectAdminRoute(location.hash)||{id:'',tab:'basic'},cur=state.projectAdminDetailId||'';
  if(route.id===cur){if(cur&&route.tab!==state.projectAdminTab)setProjectAdminTab(route.tab,{silent:true});return}
  if(cur&&projectAdminDirty()&&!(await confirmDiscardProjectDraft())){history.pushState({paDetail:true},'',projectAdminHash(cur,state.projectAdminTab));return}
  if(route.id==='new'){if(cur){resetProjectAdminDetail();renderProjectAdmin({force:true})}openProjectWizard();return}
  resetProjectAdminDetail();
  state.projectAdminDetailId=route.id||null;state.projectAdminTab=route.tab;
  renderProjectAdmin({force:true});
  if(!route.id)$('#projectsView').scrollTop=projectAdminListScroll;
}
function discardProjectAdminDraft(){
  if(state.projectAdminDetailId==='new'){resetProjectAdminDetail();if(history.state?.paDetail)history.back();else history.pushState(null,'',projectAdminHash(''));renderProjectAdmin();return}
  state.projectDraft=clone(state.projectDraftBase);state.projectIdentCustom=false;state.projectAdminErrors={};
  renderProjectDetail({force:true});toast(lfT('已放弃未保存的修改', 'Unsaved changes discarded'));
}
// Repository writes are immediate; keep the open draft and its baseline in step so a later project save cannot restore a stale default.
function syncProjectDraftDefaultRepo(projectId,repoId,onlyIf){
  if(state.projectDraftFor!==projectId)return;
  for(const d of [state.projectDraft,state.projectDraftBase]){if(d&&(onlyIf===undefined||d.defaultRepositoryId===onlyIf))d.defaultRepositoryId=repoId}
}
// Focus usually sits on a card button inside the form after a repo write, which the typing guard in renderProjectDetail would treat as editing.
function refreshProjectAdminRepos(focusRepoId){
  const id=state.projectAdminDetailId;if(!id||id==='new'||state.projectDraftFor!==id)return;
  renderProjectDetail({force:true});
  const form=$('#projectAdminForm');if(!form)return;
  const btn=(focusRepoId&&[...form.querySelectorAll('[data-repo-edit]')].find(b=>b.dataset.repoEdit===focusRepoId))||form.querySelector('[data-repo-add]');
  btn?.focus?.();
}
// Join requests: non-members apply from the project card; the owner, maintainers and platform admins review them
// under Project members.
function projectJoinOpen(p){return !p?.restricted&&!Number(p?.ownerId)&&!(p?.members||[]).length}
function projectHasUser(p,uid){uid=Number(uid)||0;return !!uid&&!p?.restricted&&(Number(p?.ownerId)===uid||(p?.members||[]).some(m=>Number(m.userId)===uid))}
function canReviewProjectJoin(p){
  if(!p||!state.authRequired)return false;
  if(isPlatformAdmin())return true;
  const uid=Number(state.currentUser?.id)||0;
  return !!uid&&(Number(p.ownerId)===uid||(p.members||[]).some(m=>Number(m.userId)===uid&&projectMemberRole(m.role)==='maintainer'));
}
function canGrantProjectMaintainer(p){return isPlatformAdmin()||Number(p?.ownerId)===Number(state.currentUser?.id)}
function projectJoinRequestsFor(projectId,status){return (state.projectJoinRequests||[]).filter(r=>r.projectId===projectId&&(!status||r.status===status))}
function projectJoinCardHTML(p){
  const uid=Number(state.currentUser?.id)||0;
  if(!state.authRequired||!uid||state.currentUser?.isGuest)return {fact:'',action:''};
  if(projectHasUser(p,uid)||isPlatformAdmin()){
    const n=canReviewProjectJoin(p)?projectJoinRequestsFor(p.id,'pending').length:0;
    return {fact:n?`<span class="pa-fact warn" title="${lfT('待审批的加入申请', 'Pending join requests')}">${paIcon('user',12)}<span>${lfT(`${n} 个加入申请`, `${n} join request${n===1?'':'s'}`)}</span></span>`:'',action:''};
  }
  if(projectJoinOpen(p))return {fact:'',action:''};
  const mine=projectJoinRequestsFor(p.id,'pending').find(r=>Number(r.userId)===uid);
  if(mine)return {fact:'',action:`<span class="pa-join-state"><span class="pa-chip">${lfT('申请中', 'Requested')}</span><button type="button" class="pa-link" data-project-join-withdraw="${mine.id}">${lfT('撤回', 'Withdraw')}</button></span>`};
  return {fact:'',action:`<button type="button" class="button ghost small pa-join-btn" data-project-join="${escapeHTML(p.id)}">${lfT('申请加入', 'Request to join')}</button>`};
}
function projectJoinRowsHTML(p){
  const rows=projectJoinRequestsFor(p.id,'pending');
  if(!rows.length)return `<div class="pa-rows-empty">${lfT('暂无待审批的申请', 'No pending requests')}</div>`;
  const roles=PROJECT_MEMBER_ROLES.filter(r=>r.id!=='maintainer'||canGrantProjectMaintainer(p));
  return rows.map(r=>{const u=userById(r.userId),selected=projectMemberRole(state.projectJoinRoles?.[r.id]??r.role),role=roles.some(o=>o.id===selected)?selected:'member';return `<div class="pa-join-row" data-join-row="${r.id}"><span class="member-avatar">${userAvatarHTML(u||r.userId,48)}</span><select class="select member-role" data-join-role aria-label="${lfT('授予角色', 'Role to grant')}">${roles.map(o=>`<option value="${o.id}"${o.id===role?' selected':''}>${o.label}</option>`).join('')}</select><div class="pa-join-m"><b>${escapeHTML(u?userDisplay(u):lfT(`用户 ${r.userId}`, `User ${r.userId}`))}</b><small>${escapeHTML(r.reason||lfT('未填写申请理由', 'No reason given'))} · ${escapeHTML(relativeTime(r.createdAt))}</small></div><span class="pa-join-acts"><button type="button" class="button primary small" data-join-approve="${r.id}">${lfT('通过', 'Approve')}</button><button type="button" class="button ghost small" data-join-reject="${r.id}">${lfT('拒绝', 'Reject')}</button></span></div>`}).join('');
}
function syncProjectJoinBox(){
  const box=$('#projectAdminForm [data-pa-join-box]'),p=(state.data.projects||[]).find(x=>x.id===state.projectAdminDetailId);
  if(!box||!p)return;
  box.innerHTML=projectJoinRowsHTML(p);
}
let projectJoinRequestsRefresh=null;
function storeProjectJoinRequest(updated){
  if(projectJoinRequestsRefresh)projectJoinRequestsRefresh.stale=true;
  const requests=state.projectJoinRequests||[];
  state.projectJoinRequests=requests.some(r=>r.id===updated.id)?requests.map(r=>r.id===updated.id?updated:r):[updated,...requests];
  if(updated.status!=='pending')delete state.projectJoinRoles?.[updated.id];
}
async function loadProjectJoinRequests(force){
  if(!state.authRequired||!state.currentUser||state.currentUser.isGuest)return;
  if(!force&&state.projectJoinLoadedAt&&Date.now()-state.projectJoinLoadedAt<30000)return;
  state.projectJoinLoadedAt=Date.now();
  const refresh={};projectJoinRequestsRefresh=refresh;
  try{
    const previous=state.projectJoinRequests||[],requests=await api('/api/project-join-requests')||[];
    if(projectJoinRequestsRefresh!==refresh)return;
    if(refresh.stale)return loadProjectJoinRequests(true);
    const uid=Number(state.currentUser.id),projects=new Map((state.data.projects||[]).map(p=>[p.id,p]));
    const previousApproved=new Set(previous.filter(r=>r.status==='approved').map(r=>r.id)),approved=new Set();
    for(const r of requests){
      const p=projects.get(r.projectId);
      if(r.status==='approved'&&Number(r.userId)===uid&&(!p||!previousApproved.has(r.id)||!projectHasUser(p,uid)))approved.add(r.projectId);
    }
    // Fetch the authoritative roster: an old approval must not re-add a user who was later removed.
    await Promise.all([...approved].map(id=>refreshProjectJoinMembers(id,{allowAdd:true})));
    // A project the roster read just added was unreadable until this approval:
    // its repositories, LOOPs and requirements were never loaded either. An old
    // approval for a project the user was later removed from stays out of the
    // list (the read is refused), so it must not reload the shell on every visit.
    const listed=new Set((state.data.projects||[]).map(p=>p.id));
    if([...approved].some(id=>!projects.has(id)&&listed.has(id)))await reloadMembershipScopedData();
    if(approved.size){state.projectDirectoryLoadedAt=0;renderProjectSwitcher()}
    if(projectJoinRequestsRefresh!==refresh)return;
    if(refresh.stale)return loadProjectJoinRequests(true);
    state.projectJoinRequests=requests;
    for(const id of Object.keys(state.projectJoinRoles||{}))if(!requests.some(r=>String(r.id)===id&&r.status==='pending'))delete state.projectJoinRoles[id];
  }catch{return}finally{if(projectJoinRequestsRefresh===refresh)projectJoinRequestsRefresh=null}
  if(activeViewName()!=='projects')return;
  if(state.projectAdminDetailId)syncProjectJoinBox();else renderProjectList();
}
async function applyProjectJoin(projectId){
  const p=(state.projectDirectory||[]).find(x=>x.id===projectId)||(state.data.projects||[]).find(x=>x.id===projectId);if(!p)return;
  const reason=await afPrompt({title:lfT(`申请加入「${p.name||p.id}」`, `Request to join “${p.name||p.id}”`),message:lfT('项目 Owner 或维护者通过后，你会以成员身份加入，可以查看和推进项目内的需求。', 'Once the project owner or a maintainer approves, you join as a member and can view and move the project\'s requirements forward.'),label:lfT('申请理由（可选）', 'Reason (optional)'),multiline:true,placeholder:lfT('例如：负责登录模块的前端开发', 'e.g. I work on the login frontend'),confirmText:lfT('提交申请', 'Submit request')});
  if(reason==null)return;
  try{
    const created=await api('/api/projects/'+encodeURIComponent(p.id)+'/join-requests',{method:'POST',body:JSON.stringify({reason:String(reason).trim()})});
    storeProjectJoinRequest(created);
    renderProjectList();toast(lfT('已提交加入申请，等待项目 Owner 或维护者审批', 'Join request sent; waiting for the project owner or a maintainer'),'ok');
  }catch(err){toast(err.message,'err');loadProjectJoinRequests(true)}
}
async function withdrawProjectJoin(id){
  try{
    const updated=await api(`/api/project-join-requests/${id}/withdraw`,{method:'POST'});
    storeProjectJoinRequest(updated);
    renderProjectList();toast(lfT('已撤回加入申请', 'Join request withdrawn'),'ok');
  }catch(err){toast(err.message,'err');loadProjectJoinRequests(true)}
}
function projectMembershipSignature(p){
  return JSON.stringify([Number(p?.ownerId)||0,(p?.members||[]).map(m=>[Number(m.userId),projectMemberRole(m.role)]).sort((a,b)=>a[0]-b[0])]);
}
const projectJoinMemberRefreshes=new Map();
const projectCacheRevisions=new Map();
function invalidateProjectJoinMembers(projectId){
  projectJoinMemberRefreshes.delete(projectId);
  projectCacheRevisions.set(projectId,(projectCacheRevisions.get(projectId)||0)+1);
}
// Resolves to false while no refreshed project has reached the page, so callers
// that depend on it can tell a stale page from a settled one. A refresh that was
// superseded reports the outcome of the request that replaced it instead of its
// own: only that one can still install a current snapshot.
async function refreshProjectJoinMembers(projectId,opt={}){
  invalidateProjectJoinMembers(projectId);
  const refresh={};refresh.done=new Promise(settle=>{refresh.settle=settle});
  projectJoinMemberRefreshes.set(projectId,refresh);
  let fresh=null,failed=false;
  try{fresh=await api('/api/projects/'+encodeURIComponent(projectId))}catch{failed=true}
  // A later refresh supersedes this snapshot, even if its response arrived first.
  // A missing entry means a project write or delete already settled the page.
  const latest=projectJoinMemberRefreshes.get(projectId);
  if(latest!==refresh){const ok=latest?await latest.done:true;refresh.settle(ok);return ok}
  // Keep this refresh in the map once it is done: a slower predecessor still has
  // to learn whether the page ended up current.
  if(!failed&&fresh?.id&&!fresh.archivedAt&&(opt.allowAdd||(state.data.projects||[]).some(p=>p.id===projectId)))adoptProjectRoster(fresh);
  refresh.settle(!failed);
  return !failed;
}
// Installs a freshly read project and, when its settings page is open, the roster
// that goes with it.
function adoptProjectRoster(fresh){
  storeSavedProject(fresh);
  if(state.projectDraftFor!==fresh.id)return;
  captureProjectAdminForm();
  // Adopt the entire roster and token together. Local member edits keep their
  // old token so the server can reject a conflicting replacement.
  if(projectMembershipSignature(state.projectDraft)!==projectMembershipSignature(state.projectDraftBase))return;
  const members=projectDraftFrom(fresh).members;
  for(const d of [state.projectDraft,state.projectDraftBase])if(d){
    d.members=clone(members);d.ownerId=fresh.ownerId;d.membersVersion=fresh.membersVersion;
  }
  // The hidden members panel is read on every settings input. Replace its
  // controls together with the token, while leaving other settings in place.
  const form=$('#projectAdminForm'),panel=form?.querySelector('[data-pa-panel="members"]');
  if(form?.dataset.projectFor===fresh.id&&panel){
    panel.innerHTML=projectMembersPanelHTML(state.projectDraft,fresh);
    protectProjectSettings(form,canManageProjectSettings(fresh));
    bindUserSearches(panel);
    renderProjectAdminHead();syncProjectAdminTabs();syncProjectAdminSaveBar();
  }
}
// Approval refreshes the roster without discarding unsaved project settings.
async function reviewProjectJoin(id,approve,role){
  try{
    const updated=await api(`/api/project-join-requests/${id}/${approve?'approve':'reject'}`,{method:'POST',body:JSON.stringify(approve?{role:projectMemberRole(role)}:{})});
    storeProjectJoinRequest(updated);
    if(approve)await refreshProjectJoinMembers(updated.projectId);
    syncProjectJoinBox();
    const u=userById(updated.userId);
    toast(approve?lfT(`已通过，${u?userDisplay(u):'申请人'}已加入项目`,`Approved. ${u?userDisplay(u):'The applicant'} joined the project`):lfT('已拒绝该申请','Request rejected'),'ok');
  }catch(err){toast(err.message,'err');loadProjectJoinRequests(true)}
}
function canManageProjectSettings(project){
  if(!project?.id)return false;
  if(!state.authRequired||isPlatformAdmin())return true;
  return Number(project.ownerId)>0&&Number(project.ownerId)===Number(state.currentUser?.id);
}
function canDeleteProject(project){return canManageProjectSettings(project)}
function projectDeleteRow(project){
  if(!canDeleteProject(project))return '';
  return paRow(lfT('删除项目', 'Delete project'),lfT('项目从列表中移除，需求、运行记录和设置保留，平台管理员可以恢复。有未结束的运行或启用中的定时任务时不能删除。', 'Removes the project from the list and retains its requirements, runs and settings for admin recovery. Finish active runs and turn off scheduled tasks before deleting.'),`<button type="button" class="button danger-outline small" data-project-delete="${escapeHTML(project.id)}">${lfT('删除项目', 'Delete project')}</button>`,{attrs:' data-pa-row-inline'});
}
async function deleteProjectAdmin(projectId){
  const project=(state.data.projects||[]).find(p=>p.id===projectId);if(!project)return;
  const ok=await afConfirm({title:lfT('删除项目', 'Delete project'),message:lfT(`确定删除项目「${project.name||project.id}」吗？\n\n项目会从列表中移除，需求、运行记录和设置保留，可以恢复；标识 ${project.id} 仍被占用。`, `Delete project “${project.name||project.id}”?\n\nThe project is removed from the list. Its requirements, runs and settings are kept and can be restored; the ID ${project.id} stays reserved.`),danger:true,confirmText:lfT('确定删除', 'Delete')});
  if(!ok)return;
  try{
    await api('/api/projects/'+encodeURIComponent(project.id),{method:'DELETE'});
    invalidateProjectJoinMembers(project.id);
    state.data.projects=(state.data.projects||[]).filter(p=>p.id!==project.id);
    if(state.projectFilter===project.id){
      state.projectFilter=defaultProjectId(state.data.projects,state.currentUser?.id)||'';state.selectedIssue=null;
      rememberActiveProject(state.projectFilter);
      $('#chatNextFrame')?.contentWindow?.postMessage({type:'agentflow-project-context',projectId:state.projectFilter},location.origin);
    }
    resetProjectAdminDetail();
    history.replaceState(null,'',projectAdminHash(''));
    renderAll();renderProjectAdmin();toast(lfT(`已删除项目「${project.name||project.id}」`, `Deleted project “${project.name||project.id}”`),'ok');
  }catch(err){toast(err.message,'err')}
}
async function deleteProjectRepository(repoId){
  const repo=(state.data.repositories||[]).find(r=>r.id===repoId);if(!repo)return;
  const project=(state.data.projects||[]).find(p=>p.id===repo.projectId),isDefault=project?.defaultRepositoryId===repo.id;
  const ok=await afConfirm({title:lfT('删除关联仓库', 'Remove linked repository'),message:`${lfT(`确定删除仓库「${repo.name||repo.gongfengProjectId||repo.id}」吗？已在执行中的 LOOP 不受影响，该操作不可恢复。`, `Delete repository “${repo.name||repo.gongfengProjectId||repo.id}”? LOOPs that are already running are not affected. This cannot be undone.`)}${isDefault?lfT('\n\n这是当前的默认仓库，删除后默认仓库将变为「暂未绑定」。', '\n\nThis is the current default repository. After deletion the default repository becomes “Not linked”.'):''}`,danger:true,confirmText:lfT('确定删除', 'Delete')});
  if(!ok)return;
  try{
    captureProjectAdminForm();
    await api('/api/repositories?id='+encodeURIComponent(repo.id),{method:'DELETE'});
    state.data.repositories=(state.data.repositories||[]).filter(r=>r.id!==repo.id);
    if(isDefault)project.defaultRepositoryId='';
    syncProjectDraftDefaultRepo(repo.projectId,'',repo.id);
    renderAll();refreshProjectAdminRepos();toast(lfT(`已删除仓库「${repo.name||repo.id}」`, `Deleted repository “${repo.name||repo.id}”`),'ok');
  }catch(err){toast(err.message,'err')}
}
function bindProjectAdmin(){
  $('#newProject').onclick=()=>openProjectWizard();
  $('#projectAdminBack').onclick=()=>leaveProjectAdminDetail();
  const search=$('#projectAdminSearch');if(search)search.oninput=()=>{state.projectAdminQuery=search.value;renderProjectList()};
  $$('#projectAdminFilters [data-project-filter]').forEach(b=>b.onclick=()=>{state.projectAdminFilter=b.dataset.projectFilter;renderProjectList()});
  $('#projectAdminForm').onsubmit=saveProjectAdmin;
  window.addEventListener('resize',moveProjectAdminTabIndicator);
}
function projectAdminAfterSave(projectId,creating){
  state.projectDraft=null;state.projectDraftFor='';state.projectDraftBase=null;state.projectAdminErrors={};
  if(!creating)return;
  state.projectAdminDetailId=projectId;state.projectAdminTab='repos';
  if(activeViewName()==='projects')history.replaceState(history.state,'',projectAdminHash(projectId,'repos'));
}
function projectDefaultSOPField(project){
  const current=String(project.workflowId||(!project.id?'generic-backend-delivery':'')).trim();
  const choices=(state.data.workflows||[]).filter(w=>w.generic||!w.projectId||w.projectId===project.id||w.shared);
  const missing=current&&!choices.some(w=>w.id===current);
  const options=choices.map(w=>`<option value="${escapeHTML(w.id)}" ${w.id===current?'selected':''}>${w.generic?lfT('通用 · ', 'Starter · '):''}${escapeHTML(w.name)}</option>`).join('');
  return `<select name="workflowId" class="select" required><option value="">${lfT('请选择默认 LOOP', 'Select a default LOOP')}</option>${missing?`<option value="${escapeHTML(current)}" selected disabled>${lfT(`已失效：${escapeHTML(current)}（请重新选择）`, `No longer valid: ${escapeHTML(current)} (choose again)`)}</option>`:''}${options}</select>`;
}
function applyProjectDefaultSOP(project,workflowId){
  project.workflowId=workflowId;
  if(Array.isArray(project.sopPlaybooks)&&project.sopPlaybooks.length){
    const book=project.sopPlaybooks.find(b=>b.default)||project.sopPlaybooks[0];
    const binding=(book.bindings||[]).slice().sort((a,b)=>(Number(a.order)||0)-(Number(b.order)||0))[0];
    if(binding)binding.workflowId=workflowId;
  }else if(Array.isArray(project.sopBindings)&&project.sopBindings.length){
    const binding=project.sopBindings.slice().sort((a,b)=>(Number(a.order)||0)-(Number(b.order)||0))[0];
    binding.workflowId=workflowId;
  }
}
// Shared by the edit page and the new-project wizard. Fields left undefined fall back to base.
// members and membersVersion describe one roster snapshot: a caller that brings its own roster
// must bring the token it read with it, so the server can reject a replacement built on an
// outdated list instead of silently dropping members approved meanwhile.
function buildProjectPayload(base,fields={}){
  base=base||{};
  const ownerId=Number(fields.ownerId??base.ownerId)||0,id=String(fields.id??base.id??'').trim(),rawDefault=String(fields.defaultRepositoryId??base.defaultRepositoryId??'');
  const value={...base,id,key:String(fields.key??base.key??'').trim().toUpperCase(),name:String(fields.name??base.name??'').trim(),description:fields.description??base.description??'',color:fields.color||base.color||PROJECT_SWATCHES[0],ownerId,workflowId:fields.workflowId??base.workflowId??'',defaultRepositoryId:rawDefault&&(state.data.repositories||[]).some(r=>r.id===rawDefault&&r.projectId===id)?rawDefault:'',members:(fields.members??base.members??[]).map(m=>({userId:Number(m.userId)||0,role:projectMemberRole(m.role)})).filter(m=>m.userId!==ownerId),membersVersion:fields.members===undefined?base.membersVersion:fields.membersVersion,runEval:base.runEval,tapdWorkspaceId:String(fields.tapdWorkspaceId??base.tapdWorkspaceId??'').trim(),tapdIterationId:String(fields.tapdIterationId??base.tapdIterationId??'').trim()};
  applyProjectDefaultSOP(value,value.workflowId);
  for(const k of ['businessDomainId','tapdClear','repoRows','repoDrafts','gitToken','codeBuddyApiKey','codeBuddyInternetEnvironment'])delete value[k];
  if(fields.tapdClear)value.tapdClear=true;
  return value;
}
// Returns {field,message} for the first problem, or null. field is '' when no input is to blame.
function validateProjectPayload(value,{creating,projects=[],workflows=[],saved}={}){
  if(!value.name)return {field:'name',message:lfT('项目名称不能为空', 'Project name is required')};
  if(!value.id)return {field:'id',message:lfT('项目标识不能为空', 'Project ID is required')};
  if(!value.key)return {field:'key',message:lfT('项目 Key 不能为空', 'Project key is required')};
  if(creating){const problem=resourceIdProblem(value.id);if(problem)return {field:'id',message:lfT('项目', 'Project ')+problem};}
  if(creating&&(value.id.toLowerCase()==='new'||projects.some(p=>String(p.id).toLowerCase()===value.id.toLowerCase())))return {field:'id',message:lfT(`项目标识「${value.id}」已被占用，请换一个`, `Project ID “${value.id}” is already taken. Choose another one.`)};
  if(!creating&&!saved)return {field:'',message:lfT('项目不存在或无权访问', 'The project does not exist or you do not have access to it')};
  if(!value.workflowId||!workflows.some(w=>w.id===value.workflowId))return {field:'workflowId',message:lfT('请选择有效的默认 LOOP', 'Choose a valid default LOOP')};
  if(!value.ownerId)return {field:'ownerId',message:lfT('请选择项目 Owner', 'Select a project owner')};
  if(value.members.some(m=>!m.userId))return {field:'members',message:lfT('请选择有效的项目成员', 'Select valid project members')};
  if(new Set(value.members.map(m=>m.userId)).size!==value.members.length)return {field:'members',message:lfT('项目成员不能重复', 'Project members can\'t be duplicated')};
  return null;
}
function storeSavedProject(result,value){
  const projects=state.data.projects||(state.data.projects=[]),stored=result&&result.id?result:value;
  invalidateProjectJoinMembers(stored.id);
  const i=projects.findIndex(p=>p.id===stored.id);if(i>=0)projects[i]=stored;else projects.push(stored);
  return stored;
}
async function persistProject(value,method='PUT'){
  const before=(state.data.projects||[]).find(p=>p.id===value.id),snapshot=JSON.stringify(before);
  const revision=projectCacheRevisions.get(value.id)||0;
  const result=await api('/api/projects',{method,body:JSON.stringify(value)});
  const current=(state.data.projects||[]).find(p=>p.id===value.id);
  // A save response describes the write's snapshot. A roster refresh or
  // another write may already have installed a newer project while it waited.
  if(current!==before||JSON.stringify(current)!==snapshot||(projectCacheRevisions.get(value.id)||0)!==revision){
    // Without the authoritative re-read the page keeps pre-save content while
    // the server already holds the new one; say so instead of reporting success.
    if(current&&!await refreshProjectJoinMembers(value.id))throw new Error(lfT('保存已提交，但页面没能同步到最新内容，请刷新页面后确认。', 'Your changes were saved, but the page could not sync the latest content. Refresh the page to confirm.'));
    return (state.data.projects||[]).find(p=>p.id===value.id)||null;
  }
  return storeSavedProject(result,value);
}
async function saveProjectAdmin(e){
  e.preventDefault();
  const f=e.currentTarget,el=f.elements,projects=state.data.projects||[],creating=state.projectAdminDetailId==='new';
  const projectId=String(el.id?.value||'').trim(),saved=projects.find(p=>p.id===projectId);
  if(!creating&&!canManageProjectSettings(saved))return toast(lfT('项目配置只读','Project settings are read-only'),'warn');
  const base=clone(state.projectDraft||saved||{});
  const value=buildProjectPayload(base,{id:projectId,key:el.key?.value||'',name:el.name?.value||'',description:el.description?.value,color:el.color?.value,ownerId:el.ownerId?el.ownerId.value:undefined,workflowId:el.workflowId?.value,defaultRepositoryId:el.defaultRepositoryId?.value||'',tapdWorkspaceId:el.tapdWorkspaceId?.value,tapdIterationId:el.tapdIterationId?.value,tapdClear:!!el.tapdClear?.checked});
  const invalid=validateProjectPayload(value,{creating,projects,workflows:state.data.workflows||[],saved});
  if(invalid)return invalid.field?projectAdminFail(f,invalid.field,invalid.message):toast(invalid.message,'err');
  const submit=f.querySelector?.('[data-pa-submit]');if(submit)submit.disabled=true;
  try{
    const stored=await persistProject(value,creating?'POST':'PUT');if(!stored)return;
    const savedProjectId=stored.id||value.id;
    if(!state.projectFilter){state.projectFilter=savedProjectId;rememberActiveProject(savedProjectId)}
    projectAdminAfterSave(savedProjectId,creating);
    renderAll();
    toast(creating?lfT('项目已创建，下一步绑定代码仓库', 'Project created. Next, connect a repository.'):lfT('项目设置已保存', 'Project settings saved'),'ok');
  }catch(err){toast(err.message,'err')}
  finally{if(submit)submit.disabled=false}
}
