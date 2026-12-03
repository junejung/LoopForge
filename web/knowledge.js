// Knowledge center: four tabs (Connection / Roles / Review / Search); details and editing share one right-hand drawer.
// Depends on these app.js globals: state, api, $, $$, escapeHTML, toast, relativeTime, switchView, showRunDetail.
const kb={tab:'setup',projectId:null,settings:null,sources:null,sourcesError:'',usage:null,candidates:[],submissions:[],subStatus:'todo',draft:null,togglingAgents:new Set(),search:{query:'',sources:[],result:null,loading:false,error:'',seq:0},drawer:{opener:null,openerKey:'',seq:0}};

const KB_TOOLS=[
  ['kb_search',lfT('按问题或关键词混合检索，结果带 source / commit / 行号','Hybrid search by question or keyword; results include source / commit / line numbers')],
  ['kb_fetch',lfT('按 source + path + 行号读取 Markdown 原文','Read the original Markdown by source + path + line numbers')],
  ['kb_list_sources',lfT('列出当前项目可用的知识库来源','List the knowledge base sources available to the current project')],
  ['kb_get_source',lfT('查看来源状态与文档清单','View source status and document list')],
];
const KB_SUB_STATUS={pending:[lfT('待审核','Pending review'),'warn'],published:[lfT('已写回','Written back'),'ok'],rejected:[lfT('已驳回','Rejected'),'']};
const KB_SOURCE_STATUS={indexing:[lfT('索引中','Indexing'),'warn'],pending:[lfT('等待索引','Waiting to index'),'warn'],error:[lfT('异常','Error'),'err'],failed:[lfT('异常','Error'),'err']};
const KB_SEARCH_ICON='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';

function kbProjectId(){return state.projectFilter||''}
function kbProjectName(){const p=(state.data?.projects||[]).find(x=>x.id===kbProjectId());return p?.name||lfT('全部项目','All projects')}
function kbConsoleURL(){const u=kb.settings?.url||'';return u.replace(/\/mcp\/?$/,'/')}
function kbAllowed(){const s=kb.settings||{};const own=s.projectSources?.[kbProjectId()];return own!==undefined?own:(s.defaultSources||[])}
function kbHasOwnScope(){return kb.settings?.projectSources?.[kbProjectId()]!==undefined}
function kbAgentName(id){return (state.data?.agents||[]).find(a=>a.id===id)?.name||id||'-'}
function kbAgentWorkflows(id){const names=[];for(const w of state.data?.workflows||[])if((w.nodes||[]).some(n=>n.agentId===id)&&!names.includes(w.name))names.push(w.name);return names}
function kbSourceCount(){return (kb.sources||[]).filter(x=>x.allowed).length}
function kbTodoItems(){
  const fresh=kb.candidates.filter(c=>!c.submissionId).map(c=>({kind:'cand',c}));
  const pending=kb.submissions.filter(x=>x.status==='pending').map(x=>({kind:'sub',x}));
  return [...fresh,...pending];
}

// ---------- Row helpers: return HTML strings; callers escape the content they pass in ----------
function kbRow(main,side='',opt={}){
  const go=!!opt.go;
  return `<div class="kb-row${opt.cls?` ${opt.cls}`:''}${go?' kb-go':''}"${go?' role="button" tabindex="0"':''}${opt.attrs?` ${opt.attrs}`:''}>${opt.icon?`<span class="kb-row-icon" aria-hidden="true">${huiIcon(opt.icon)}</span>`:''}<div class="kb-row-main">${main}</div>${side}${go?'<span class="kb-chev" aria-hidden="true">›</span>':''}</div>`;
}
// head is the inner HTML of the panel header; label is used as the aria-label.
function kbPanel(head,body,opt={}){return `<section class="kb-panel"${opt.label?` aria-label="${escapeHTML(opt.label)}"`:''}${opt.attrs?` ${opt.attrs}`:''}><div class="kb-panel-head${opt.headCls?` ${opt.headCls}`:''}">${head}</div>${body}</section>`}
function kbPanelTitle(title,meta=''){return `<h3>${title}</h3>${meta?`<span class="kb-panel-meta">${meta}</span>`:''}`}
// tone is ok|warn|err; an empty value means neutral gray.
const KB_BADGE_TONES={ok:'success',warn:'warn',err:'error',info:'info'};
function kbBadge(label,tone='',title=''){return `<span class="hui-badge" data-size="sm" data-tone="${KB_BADGE_TONES[tone]||'neutral'}"${title?` title="${escapeHTML(title)}"`:''}><span class="hui-badge-label">${label}</span></span>`}
function kbText(title,desc=''){return `<div class="kb-row-title">${title}</div>${desc?`<div class="kb-row-desc">${desc}</div>`:''}`}
function kbValue(html,cls='',title=''){return `<span class="kb-row-value${cls?` ${cls}`:''}"${title?` title="${escapeHTML(title)}"`:''}>${html}</span>`}
function kbSwitch(on,label,opt={}){return `<button type="button" class="kb-switch" role="switch" aria-checked="${on?'true':'false'}" aria-label="${escapeHTML(label)}"${opt.disabled?' disabled':''}${opt.attrs?` ${opt.attrs}`:''}></button>`}
function kbSeg(items,value,attr,opt={}){
  return `<div class="kb-seg" aria-label="${escapeHTML(opt.label||'')}">${items.map(([k,t,title])=>`<button type="button" data-${attr}="${k}" class="${k===value?'active':''}"${title?` title="${escapeHTML(title)}"`:''}${opt.disabled?' disabled':''}>${t}</button>`).join('')}</div>`;
}
function kbCaption(text,cls=''){return `<div class="kb-cap${cls?` ${cls}`:''}">${text}</div>`}

// ---------- Shared right-hand drawer ----------
function kbDrawerIsOpen(){return !!$('#kbDrawer')?.classList.contains('open')}

// sub, body and foot are HTML. Returns the sequence number of this open so that async fills can tell whether the drawer was replaced or closed in the meantime.
function kbDrawerOpen(title,sub,body,foot='',opt={}){
  const drawer=$('#kbDrawer');
  if(!drawer)return 0;
  const wasOpen=kbDrawerIsOpen();
  if(!wasOpen){
    kb.drawer.opener=opt.opener||document.activeElement;
    kb.drawer.openerKey=opt.openerKey||kb.drawer.opener?.dataset?.kbKey||'';
  }else if(opt.openerKey)kb.drawer.openerKey=opt.openerKey;
  $('#kbDrawerTitle').textContent=title||'';
  $('#kbDrawerSub').innerHTML=sub||'';
  const host=$('#kbDrawerBody');host.innerHTML=body||'';host.scrollTop=0;
  const footer=$('#kbDrawerFoot');footer.hidden=!foot;footer.innerHTML=foot||'';
  drawer.inert=false;drawer.removeAttribute('inert');
  drawer.classList.add('open');drawer.setAttribute('aria-hidden','false');
  $('#kbScrim')?.classList.add('open');
  if(!drawer.contains(document.activeElement))$('#kbDrawerClose').focus({preventScroll:true});
  return ++kb.drawer.seq;
}

function kbDrawerClose(){
  const drawer=$('#kbDrawer');
  if(!drawer||!kbDrawerIsOpen())return;
  kb.drawer.seq++;
  drawer.classList.remove('open');drawer.setAttribute('aria-hidden','true');drawer.inert=true;drawer.setAttribute('inert','');
  $('#kbScrim')?.classList.remove('open');
  kb.draft=null;
  const {opener,openerKey}=kb.drawer;
  kb.drawer.opener=null;kb.drawer.openerKey='';
  if(!$('#knowledgeView')?.classList.contains('active')){if(opener?.isConnected&&opener!==document.body)opener.focus?.({preventScroll:true});return}
  const target=opener?.isConnected&&opener!==document.body?opener:(openerKey&&$(`#knowledgeBody [data-kb-key="${CSS.escape(openerKey)}"]`))||$('#kbTabs [aria-selected="true"]');
  target?.focus?.();
}

// ---------- Entry point and data ----------
async function renderKnowledgeView(){
  const root=$('#knowledgeBody');
  if(!root)return;
  if(kb.projectId!==null&&kb.projectId!==kbProjectId()){kbDrawerClose();Object.assign(kb.search,{result:null,error:'',sources:[]})}
  kb.projectId=kbProjectId();
  if(!kb.settings){root.innerHTML=`<div class="kb-empty">${lfT('正在加载知识库配置…','Loading knowledge base settings…')}</div>`;kbRenderStatus()}
  await kbRefresh();
  kbRender();
}

async function kbRefresh(){
  const pid=encodeURIComponent(kbProjectId());
  const [settings,usage,subs,cands]=await Promise.all([
    api('/api/knowledge/settings',{silent:true}).catch(err=>({error:err.message})),
    api(`/api/knowledge/usage?projectId=${pid}`,{silent:true}).catch(()=>null),
    api(`/api/knowledge/submissions?projectId=${pid}`,{silent:true}).catch(()=>[]),
    api(`/api/knowledge/candidates?projectId=${pid}`,{silent:true}).catch(()=>[]),
  ]);
  kb.settings=settings;kb.usage=usage;kb.submissions=subs||[];kb.candidates=cands||[];
  if(settings?.ready){
    try{kb.sources=await api(`/api/knowledge/sources?projectId=${pid}`,{silent:true});kb.sourcesError=''}
    catch(err){kb.sources=null;kb.sourcesError=err.message}
  }else{kb.sources=null;kb.sourcesError=''}
}

// Returns [tone, short metric-card label, full description].
function kbConnState(){
  const s=kb.settings;
  if(!s)return ['',lfT('读取中','Loading'),lfT('正在读取知识库状态…','Loading knowledge base status…')];
  if(s.error)return ['err',lfT('读取失败','Load failed'),lfT(`无法读取知识库配置：${s.error}`,`Could not load the knowledge base settings: ${s.error}`)];
  if(s.ready)return kb.sourcesError?['err',lfT('连接异常','Connection error'),lfT(`连接异常 · ${kb.sourcesError}`,`Connection error · ${kb.sourcesError}`)]:['ok',lfT('已接入','Connected'),lfT(`已接入团队知识库 · ${kbProjectName()} 可用 ${kbSourceCount()} 个来源`,`Connected to the team knowledge base · ${kbSourceCount()} source${kbSourceCount()===1?'':'s'} available to ${kbProjectName()}`)];
  if(s.tokenConfigured||s.url)return ['warn',lfT('未启用','Disabled'),lfT('未启用团队知识库','The team knowledge base is disabled')];
  return ['warn',lfT('未接入','Not connected'),lfT('未接入团队知识库','The team knowledge base is not connected')];
}

function kbSourcesLive(){return !!(kb.settings?.ready&&!kb.sourcesError&&kb.sources)}
function kbMetric(label,value,foot,opt={}){
  return `<div class="kb-metric"><span class="kb-metric-label">${label}</span><div class="kb-metric-value${opt.empty?' is-empty':''}"${opt.attrs?` ${opt.attrs}`:''}>${value}</div><span class="kb-metric-foot"${foot?` title="${escapeHTML(foot)}"`:''}>${escapeHTML(foot)}</span></div>`;
}

function kbMetricsHTML(){
  const s=kb.settings;
  const [tone,label,detail]=kbConnState();
  const updated=s?.updatedAt&&s?.updatedBy?lfT(`${s.updatedBy} · ${relativeTime(s.updatedAt)}更新`,`${s.updatedBy} · updated ${relativeTime(s.updatedAt)}`):'';
  const connFoot=!s?'':tone==='err'?(s.error||kb.sourcesError):updated||(s.ready?kbProjectName():lfT('在「连接」中完成配置','Finish setup under Connection'));
  const conn=kbMetric(lfT('连接状态','Connection status'),`<span class="kb-dot${tone?` ${tone}`:''}" aria-hidden="true"></span><span class="kb-status-text">${escapeHTML(label)}</span>`,connFoot,{attrs:`id="kbStatus" title="${escapeHTML(detail)}"`});
  const live=kbSourcesLive();
  const offFoot=!s?'':s.error?lfT('配置读取失败','Settings failed to load'):s.ready?lfT('来源暂不可达','Sources unreachable'):lfT('知识库未启用','Knowledge base disabled');
  const sources=live
    ?kbMetric(lfT('可用来源','Available sources'),String(kbSourceCount()),kbHasOwnScope()?lfT('本项目自定义','Custom for this project'):lfT('跟随平台默认','Follows platform default'))
    :kbMetric(lfT('可用来源','Available sources'),'—',offFoot,{empty:true});
  let docs;
  if(live){
    const ready=(kb.sources||[]).filter(x=>x.allowed&&x.status==='ready');
    const total=ready.reduce((n,x)=>n+(Number(x.doc_count)||0),0);
    const top=ready.reduce((a,x)=>(Number(x.doc_count)||0)>(Number(a?.doc_count)||0)?x:a,null);
    docs=kbMetric(lfT('文档总数','Total documents'),total.toLocaleString('en-US'),total&&top?lfT(`${top.id} 占 ${Math.round((Number(top.doc_count)||0)/total*100)}%`,`${Math.round((Number(top.doc_count)||0)/total*100)}% in ${top.id}`):lfT('暂无已索引文档','No indexed documents yet'));
  }else docs=kbMetric(lfT('文档总数','Total documents'),'—',offFoot,{empty:true});
  const roles=kb.usage?kb.usage.agents?.length||0:null;
  const todo=kbTodoItems().length;
  const recent=kb.usage?.activity?.length||0;
  const pair=`<button type="button" class="kb-metric-link" data-kb-go="usage" aria-label="${lfT(`已开启角色 ${roles??'—'}，查看角色`,`${roles??'—'} roles enabled, view roles`)}">${roles??'—'}</button><span class="kb-metric-sep" aria-hidden="true">/</span><button type="button" class="kb-metric-link" data-kb-go="distill" aria-label="${lfT(`待审核 ${todo}，查看审核`,`${todo} pending review, view reviews`)}">${todo}</button>`;
  const agents=kbMetric(lfT('已开启角色 / 待审核','Enabled roles / pending review'),pair,!s?'':recent?lfT(`Agent 最近检索 ${recent} 次`,`${recent} recent agent search${recent===1?'':'es'}`):lfT('暂无 Agent 检索','No agent searches yet'));
  return conn+sources+docs+agents;
}

function kbGoTab(tab){
  if(kb.tab!==tab){kb.tab=tab;kbRender()}
  $(`#kbTab-${tab}`)?.focus({preventScroll:true});
}

function kbRenderStatus(){
  const host=$('#kbMetrics');
  if(host){
    const go=document.activeElement?.closest?.('#kbMetrics [data-kb-go]')?.dataset.kbGo;
    host.innerHTML=kbMetricsHTML();
    host.querySelectorAll('[data-kb-go]').forEach(b=>b.onclick=()=>kbGoTab(b.dataset.kbGo));
    if(go)host.querySelector(`[data-kb-go="${go}"]`)?.focus({preventScroll:true});
  }
  const link=$('#kbConsoleLink');
  if(link){link.hidden=!kb.settings?.url;link.href=kbConsoleURL()||'#'}
}

function kbRender(){
  const root=$('#knowledgeBody');
  if(!root)return;
  kbRenderStatus();
  const tabFocused=!!document.activeElement?.closest?.('#kbTabs');
  const roles=kb.usage?.agents?.length||0;
  const todo=kbTodoItems().length;
  const tabs=[['setup',lfT('连接','Connection'),0],['usage',lfT('角色','Roles'),roles],['distill',lfT('审核','Review'),todo],['search',lfT('检索','Search'),0]];
  if(!tabs.some(([k])=>k===kb.tab))kb.tab='setup';
  root.innerHTML=`
    <div class="kb-tabs" id="kbTabs" role="tablist" aria-label="${lfT('知识中心','Knowledge')}">${tabs.map(([k,t,n])=>`<button type="button" role="tab" id="kbTab-${k}" data-kb-tab="${k}" aria-controls="kbTabBody" aria-selected="${kb.tab===k}" class="${kb.tab===k?'active':''}">${t}${n?`<span class="kb-count">${n}</span>`:''}</button>`).join('')}</div>
    <div id="kbTabBody" role="tabpanel" aria-labelledby="kbTab-${kb.tab}"></div>`;
  root.querySelectorAll('[data-kb-tab]').forEach(b=>b.onclick=()=>{
    if(kb.tab===b.dataset.kbTab)return;
    kb.tab=b.dataset.kbTab;kbRender();
    $(`#kbTab-${kb.tab}`)?.focus({preventScroll:true});
  });
  ({setup:kbRenderSetup,usage:kbRenderUsage,distill:kbRenderDistill,search:kbRenderSearch}[kb.tab])($('#kbTabBody'));
  if(tabFocused)$(`#kbTab-${kb.tab}`)?.focus({preventScroll:true});
}

// ---------- Connection ----------
function kbRenderSetup(body){
  const s=kb.settings||{};
  const ro=!s.canManage;
  const dis=ro?' disabled':'';
  const updated=s.updatedAt&&s.updatedBy?`${escapeHTML(s.updatedBy)} · ${relativeTime(s.updatedAt)}`:'';
  const formHTML=`
    <form id="kbSettingsForm">
      ${kbRow(kbText(lfT('MCP 地址','MCP URL')),`<input class="kb-input mono" type="url" name="url" aria-label="${lfT('MCP 地址','MCP URL')}" placeholder="http://kb.example.com:8080/mcp" value="${escapeHTML(s.url||'')}"${dis}>`,{cls:'kb-stack'})}
      ${kbRow(kbText('Token',s.tokenConfigured?lfT('已配置，留空不变','Configured; leave blank to keep it'):lfT('未配置','Not configured')),`<input class="kb-input" type="password" name="token" autocomplete="new-password" aria-label="Token" placeholder="${s.tokenConfigured?'••••••••':lfT('mcp_xxx（由知识库管理员申请）','mcp_xxx (issued by the knowledge base admin)')}"${dis}>`,{cls:'kb-stack'})}
      ${kbRow(kbText(lfT('启用知识库','Enable knowledge base')),kbSwitch(s.enabled,lfT('启用知识库','Enable knowledge base'),{disabled:ro,attrs:'data-kb-field="enabled"'}))}
      ${kbRow(kbText(lfT('审核后写回','Write back after review'),lfT('审核通过的条目写入知识库仓库','Approved entries are written to the knowledge base repository')),kbSwitch(s.writeEnabled,lfT('审核后写回','Write back after review'),{disabled:ro,attrs:'data-kb-field="writeEnabled"'}))}
      <div class="kb-foot"><span class="kb-hint" id="kbCheckResult"${updated?` title="${lfT('上次更新','Last updated')}"`:''}>${updated}</span>${ro?'':`<button type="button" class="kb-btn" id="kbCheckBtn">${lfT('检查连接','Test connection')}</button><button type="submit" class="kb-btn primary">${lfT('保存','Save')}</button>`}</div>
    </form>`;
  body.innerHTML=`
    ${s.error?`<div class="kb-note kb-err">${lfT(`读取配置失败：${escapeHTML(s.error)}`,`Could not load settings: ${escapeHTML(s.error)}`)}</div>`:''}
    <div class="kb-grid">
      ${kbPanel(kbPanelTitle(lfT('连接配置','Connection settings'),ro?lfT('仅平台管理员可修改','Only platform admins can change these'):''),formHTML,{label:lfT('连接配置','Connection settings')})}
      ${kbPanel(`${kbPanelTitle(lfT('本项目可用来源','Sources available to this project'))}<span id="kbScopeSeg"></span>`,'<div id="kbScopeBody"></div>',{label:lfT('本项目可用来源','Sources available to this project')})}
    </div>`;
  kbRenderScope($('#kbScopeSeg'),$('#kbScopeBody'));
  const form=$('#kbSettingsForm');
  const field=name=>form.querySelector(`[data-kb-field="${name}"]`).getAttribute('aria-checked')==='true';
  if(!ro)form.querySelectorAll('[data-kb-field]').forEach(sw=>sw.onclick=()=>sw.setAttribute('aria-checked',String(sw.getAttribute('aria-checked')!=='true')));
  form.onsubmit=async e=>{
    e.preventDefault();
    if(ro)return;
    const f=form.elements;
    const submit=form.querySelector('[type="submit"]');submit.disabled=true;
    try{
      const saved=await api('/api/knowledge/settings',{method:'PUT',body:JSON.stringify({...kbSettingsPayload(),enabled:field('enabled'),url:f.url.value.trim(),token:f.token.value.trim(),writeEnabled:field('writeEnabled')})});
      kb.settings=saved;toast(lfT('知识库配置已保存','Knowledge base settings saved'),'ok');await renderKnowledgeView();
    }catch(err){submit.disabled=false;toast(err.message,'err')}
  };
  const check=$('#kbCheckBtn');
  if(check)check.onclick=async()=>{
    const out=$('#kbCheckResult');out.className='kb-hint';out.removeAttribute('title');out.textContent=lfT('检查中…','Checking…');check.disabled=true;
    try{
      const r=await api('/api/knowledge/check',{method:'POST',body:JSON.stringify({url:form.elements.url.value.trim(),token:form.elements.token.value.trim()})});
      if(r.ok){out.className='kb-hint kb-ok';out.textContent=lfT(`连接正常 · ${r.latencyMs}ms · ${(r.sources||[]).length} 个来源`,`Connection OK · ${r.latencyMs}ms · ${(r.sources||[]).length} source${(r.sources||[]).length===1?'':'s'}`);if(r.tools?.length)out.title=lfT(`工具：${r.tools.join(', ')}`,`Tools: ${r.tools.join(', ')}`)}
      else{out.className='kb-hint kb-err';out.textContent=r.error||lfT('连接失败','Connection failed');out.title=out.textContent}
    }catch(err){out.className='kb-hint kb-err';out.textContent=err.message;out.title=err.message}
    check.disabled=false;
  };
}

function kbSettingsPayload(){
  const s=kb.settings||{};
  return {enabled:!!s.enabled,url:s.url||'',writeEnabled:!!s.writeEnabled,defaultSources:s.defaultSources||[],projectSources:s.projectSources||{}};
}

function kbRenderScope(seg,host){
  const s=kb.settings||{};
  const note=text=>{seg.innerHTML='';host.innerHTML=`<div class="kb-line-note">${escapeHTML(text)}</div>`};
  if(!s.ready)return note(lfT('启用并保存连接后，这里会列出知识库来源','Sources are listed here once you enable and save the connection'));
  if(kb.sourcesError)return note(lfT(`知识库暂时不可达：${kb.sourcesError}`,`The knowledge base is unreachable for now: ${kb.sourcesError}`));
  const list=kb.sources||[];
  if(!list.length)return note(lfT('知识库没有返回任何来源','The knowledge base returned no sources'));
  const own=kbHasOwnScope();
  const pid=kbProjectId();
  const ro=!s.canManage||!pid;
  const allowed=new Set(kbAllowed());
  const defaults=(s.defaultSources||[]).length;
  seg.innerHTML=kbSeg([['all',lfT('跟随平台','Follow platform'),defaults?lfT(`平台默认 ${defaults} 个来源`,`Platform default: ${defaults} source${defaults===1?'':'s'}`):lfT('平台默认：全部来源','Platform default: all sources')],['custom',lfT('自定义','Custom'),lfT('为本项目指定来源','Choose sources for this project')]],own?'custom':'all','kb-scope',{disabled:ro,label:lfT('来源范围','Source scope')});
  const max=Math.max(0,...list.filter(x=>x.status==='ready').map(x=>Number(x.doc_count)||0));
  host.innerHTML=`${pid?'':`<div class="kb-line-note">${lfT('切换到具体项目后，可以为本项目指定来源','Switch to a specific project to choose its sources')}</div>`}${list.map(src=>{
    const on=allowed.size===0||allowed.has(src.id);
    const ready=src.status==='ready';
    const n=Number(src.doc_count)||0;
    const [label,tone]=KB_SOURCE_STATUS[src.status]||[src.status||'-','warn'];
    const share=ready?`<span class="kb-share" aria-hidden="true"><i style="width:${max?(n/max*100).toFixed(1):0}%"></i></span>`:kbBadge(escapeHTML(label),tone);
    return kbRow(kbText(`<span class="mono" title="${escapeHTML(src.name||src.id)}">${escapeHTML(src.id)}</span>`),share+kbValue(ready?lfT(`${n} 篇`,`${n} doc${n===1?'':'s'}`):'—','kb-source-num')+kbSwitch(on,src.id,{disabled:!own||ro,attrs:`data-kb-source="${escapeHTML(src.id)}"`}));
  }).join('')}`;
  const persist=async next=>{
    host.querySelectorAll('.kb-switch').forEach(x=>x.disabled=true);
    seg.querySelectorAll('button').forEach(x=>x.disabled=true);
    const payload=kbSettingsPayload();
    payload.projectSources={...payload.projectSources};
    if(next===null)delete payload.projectSources[pid];else payload.projectSources[pid]=next;
    try{kb.settings=await api('/api/knowledge/settings',{method:'PUT',body:JSON.stringify(payload)});await kbRefresh();kbRender();toast(lfT('项目授权范围已更新','Project source scope updated'),'ok')}
    catch(err){toast(err.message,'err');kbRender()}
  };
  if(ro)return;
  seg.querySelectorAll('[data-kb-scope]').forEach(b=>b.onclick=()=>{
    if(b.dataset.kbScope==='all'&&own)persist(null);
    if(b.dataset.kbScope==='custom'&&!own)persist(list.filter(x=>x.status==='ready').map(x=>x.id));
  });
  if(own)host.querySelectorAll('[data-kb-source]').forEach(sw=>sw.onclick=()=>{
    const id=sw.dataset.kbSource;const cur=new Set(kbAllowed());
    if(cur.has(id))cur.delete(id);else cur.add(id);
    if(!cur.size)return toast(lfT('至少保留一个来源；不限制请选「跟随平台」','Keep at least one source. To lift the restriction, choose "Follow platform"'));
    sw.setAttribute('aria-checked',String(cur.has(id)));
    persist([...cur]);
  });
}

// ---------- Roles ----------
function kbRenderUsage(body){
  const s=kb.settings||{};
  const enabledAgents=kb.usage?.agents||[];
  const enabled=new Set(enabledAgents.map(a=>a.id));
  const pid=kbProjectId();
  const candidates=(state.data?.agents||[]).filter(a=>!enabled.has(a.id)&&(!pid||a.projectId===pid)).slice(0,12);
  const rows=[
    ...enabledAgents.map(a=>({id:a.id,name:a.name,shared:a.shared,workflows:a.workflows||[],on:true})),
    ...candidates.map(a=>({id:a.id,name:a.name,shared:a.shared,workflows:kbAgentWorkflows(a.id),on:false})),
  ];
  const list=`
    ${rows.length?rows.map(r=>{
      const busy=kb.togglingAgents.has(r.id);
      const desc=[r.workflows.length?r.workflows.join(lfT('、',', ')):lfT('未用于任何流程','Not used in any flow'),r.shared?lfT('共享','Shared'):''].filter(Boolean).join(' · ');
      return kbRow(kbText(escapeHTML(r.name||r.id),escapeHTML(desc)),kbSwitch(r.on,r.name||r.id,{disabled:busy,attrs:`data-kb-agent="${escapeHTML(r.id)}"${busy?' aria-busy="true"':''}`}),{icon:'robot'});
    }).join(''):`<div class="kb-line-note">${lfT('当前项目还没有可开启的角色','This project has no roles to enable yet')}</div>`}
    ${kbRow(kbText(lfT('运行时注入的工具与规则','Tools and rules injected at runtime')),kbValue(lfT(`${KB_TOOLS.length} 个只读工具`,`${KB_TOOLS.length} read-only tools`)),{go:true,icon:'settings',attrs:'data-kb-key="inject" data-kb-inject'})}`;
  body.innerHTML=kbPanel(kbPanelTitle(lfT('角色','Roles'),s.ready?lfT('开启后，该角色运行时可只读检索知识库','When on, the role can search the knowledge base (read-only) while it runs'):lfT('知识库未启用，开关可先打开，启用后生效','The knowledge base is disabled. You can turn this on now; it takes effect once the knowledge base is enabled')),list,{label:lfT('角色','Roles')});
  window.AgentFlowHarnessIcons?.hydrate(body);
  body.querySelectorAll('[data-kb-agent]').forEach(sw=>sw.onclick=()=>kbToggleAgent(sw.dataset.kbAgent,sw.getAttribute('aria-checked')!=='true',sw));
  body.querySelector('[data-kb-inject]').onclick=kbOpenInject;
}

async function kbToggleAgent(id,on,sw){
  if(kb.togglingAgents.has(id))return;
  kb.togglingAgents.add(id);
  const hadFocus=document.activeElement===sw;
  sw.setAttribute('aria-checked',String(on));sw.disabled=true;sw.setAttribute('aria-busy','true');
  const refocus=()=>{if(hadFocus)$(`#knowledgeBody [data-kb-agent="${CSS.escape(id)}"]`)?.focus()};
  try{
    const full=await api(`/api/agents/${encodeURIComponent(id)}`);
    const next={...full,knowledgeBase:on,version:(full.version||0)+1};
    await api('/api/agents',{method:'PUT',body:JSON.stringify(next)});
    const local=(state.data?.agents||[]).find(a=>a.id===id);
    if(local)local.knowledgeBase=on;
    kb.togglingAgents.delete(id);
    toast(on?lfT(`已为「${full.name}」开启知识库`,`Knowledge base enabled for "${full.name}"`):lfT(`已关闭「${full.name}」的知识库`,`Knowledge base disabled for "${full.name}"`),'ok');
    await kbRefresh();kbRender();refocus();
  }catch(err){
    kb.togglingAgents.delete(id);
    toast(err.message,'err');
    kbRender();refocus();
  }
}

function kbOpenInject(){
  const rule=kb.settings?.usageRule||'';
  const body=`
    ${kbCaption('MCP')}
    ${kbRow(kbText(lfT('团队知识库','Team knowledge base'),lfT('<span class="mono">agentflow-knowledge</span> · 经平台代理访问，限定本项目授权来源','<span class="mono">agentflow-knowledge</span> · accessed through the platform proxy, limited to the sources this project is allowed to use')))}
    ${kbCaption(lfT('工具','Tools'))}
    ${KB_TOOLS.map(([n,d])=>kbRow(kbText(`<span class="mono">${n}</span>`,escapeHTML(d)))).join('')}
    ${kbRow(kbText('<span class="mono kb-off">kb_write_document</span>',lfT('不对 Agent 开放，写回只能经「审核」','Not available to agents; write-back only goes through Review')))}
    ${kbCaption(lfT('自动附带的规则「知识库使用规范」','Rule attached automatically: "Knowledge base usage guidelines"'))}
    <pre class="kb-pre">${escapeHTML(rule||lfT('未返回规则内容','No rule content was returned'))}</pre>`;
  kbDrawerOpen(lfT('运行时注入的工具与规则','Tools and rules injected at runtime'),lfT('节点启动时平台签发 48 小时有效、限定本项目的只读令牌','When a step starts, the platform issues a read-only token scoped to this project and valid for 48 hours'),body);
}

// ---------- Review ----------
function kbRenderDistill(body){
  const items=kb.subStatus==='todo'?kbTodoItems():kb.submissions.filter(x=>x.status===kb.subStatus).map(x=>({kind:'sub',x}));
  const showState=kb.subStatus==='todo';
  const list=items.length?items.map(it=>{
    if(it.kind==='cand'){
      const a=it.c.artifact||{};
      return kbRow(kbText(escapeHTML(a.path||a.name||'knowledge.md'),escapeHTML(lfT(`运行 ${a.runId||'-'} 产出 · ${relativeTime(a.createdAt)}`,`Produced by run ${a.runId||'-'} · ${relativeTime(a.createdAt)}`))),kbBadge(lfT('候选','Candidate')),{go:true,attrs:`data-kb-key="cand:${escapeHTML(a.id)}" data-kb-cand="${escapeHTML(a.id)}"`});
    }
    const x=it.x;const [label,tone]=KB_SUB_STATUS[x.status]||[x.status||'-',''];
    return kbRow(kbText(escapeHTML(x.title||lfT('未命名','Untitled')),escapeHTML(lfT(`${x.source||'未选来源'} / ${x.path||'未填路径'} · ${relativeTime(x.updatedAt)}`,`${x.source||'No source'} / ${x.path||'No path'} · ${relativeTime(x.updatedAt)}`))),showState?kbBadge(escapeHTML(label),tone):'',{go:true,attrs:`data-kb-key="sub:${escapeHTML(x.id)}" data-kb-sub="${escapeHTML(x.id)}"`});
  }).join(''):`<div class="kb-empty">${showState?lfT('暂无待处理。开启知识库的角色写出 knowledge.md 后会出现在这里','Nothing to review yet. Entries appear here after a role with the knowledge base enabled writes knowledge.md'):lfT('没有条目','No entries')}</div>`;
  body.innerHTML=kbPanel(`${kbSeg([['todo',lfT('待处理','To do')],['published',lfT('已写回','Written back')],['rejected',lfT('已驳回','Rejected')]],kb.subStatus,'kb-status',{label:lfT('审核筛选','Review filter')})}<button type="button" class="kb-btn small" id="kbNewSub" data-kb-key="new">${lfT('新建','New')}</button>`,list,{label:lfT('审核','Review')});
  body.querySelectorAll('[data-kb-status]').forEach(b=>b.onclick=()=>{if(kb.subStatus!==b.dataset.kbStatus){kb.subStatus=b.dataset.kbStatus;kbRender()}});
  body.querySelectorAll('[data-kb-cand]').forEach(el=>el.onclick=()=>{const c=kb.candidates.find(x=>x.artifact?.id===el.dataset.kbCand);if(c)kbOpenCandidate(c)});
  body.querySelectorAll('[data-kb-sub]').forEach(el=>el.onclick=()=>kbOpenSubmission(el.dataset.kbSub));
  $('#kbNewSub').onclick=()=>{kb.draft={id:'',title:'',source:(kbAllowed()[0]||''),path:'',content:'',status:'new'};kbRenderEditor()};
}

function kbRunLink(runId){return `<a href="#/runs/${encodeURIComponent(runId)}" data-kb-run="${escapeHTML(runId)}">${lfT(`运行 ${escapeHTML(runId)}`,`Run ${escapeHTML(runId)}`)}</a>`}

function kbOpenCandidate(c){
  const a=c.artifact||{};
  const sub=[a.runId?lfT(`来自${kbRunLink(a.runId)}`,`From ${kbRunLink(a.runId)}`):'',a.nodeId?lfT(`节点 ${escapeHTML(a.nodeId)}`,`Step ${escapeHTML(a.nodeId)}`):'',relativeTime(a.createdAt)].filter(Boolean).join(' · ');
  kbDrawerOpen(a.path||a.name||'knowledge.md',sub,`<p class="kb-lead">${lfT('这是运行产出的候选。加入审核后可以编辑标题、来源和路径。','This candidate was produced by a run. Once added to review, you can edit its title, source and path.')}</p>`,`<button type="button" class="kb-btn primary" id="kbQueueBtn">${lfT('加入审核','Add to review')}</button>`);
  $('#kbQueueBtn').onclick=async e=>{
    const btn=e.currentTarget;btn.disabled=true;
    try{
      const item=await api('/api/knowledge/submissions',{method:'POST',body:JSON.stringify({runId:a.runId,artifactId:a.id})});
      toast(lfT('已加入审核队列','Added to the review queue'),'ok');kb.subStatus='todo';
      await kbRefresh();kbRender();
      await kbOpenSubmission(item.id);
    }catch(err){btn.disabled=false;toast(err.message,'err')}
  };
}

async function kbOpenSubmission(id){
  const opener=document.activeElement;
  try{kb.draft=await api(`/api/knowledge/submissions/${encodeURIComponent(id)}`)}
  catch(err){toast(err.message,'err');return}
  kbRenderEditor({opener,openerKey:`sub:${id}`});
}

function kbSourceOptions(selected){
  const all=(kb.sources||[]).filter(x=>x.allowed).map(x=>x.id);
  if(selected&&!all.includes(selected))all.unshift(selected);
  return `<option value="">${lfT('选择来源','Select a source')}</option>${all.map(id=>`<option value="${escapeHTML(id)}" ${id===selected?'selected':''}>${escapeHTML(id)}</option>`).join('')}`;
}

function kbRenderEditor(opt={}){
  const d=kb.draft;
  if(!d)return;
  const s=kb.settings||{};
  const locked=d.status==='published';
  const isNew=d.status==='new';
  const dis=locked?' disabled':'';
  const sub=isNew?lfT('手动添加一条待审核知识','Add a knowledge entry for review'):[d.runId?lfT(`来自${kbRunLink(d.runId)}`,`From ${kbRunLink(d.runId)}`):lfT('手动创建','Created manually'),d.createdBy?lfT(`创建人 ${escapeHTML(d.createdBy)}`,`Created by ${escapeHTML(d.createdBy)}`):'',d.reviewedBy?lfT(`审核人 ${escapeHTML(d.reviewedBy)}`,`Reviewed by ${escapeHTML(d.reviewedBy)}`):'',escapeHTML(KB_SUB_STATUS[d.status]?.[0]||'')].filter(Boolean).join(' · ');
  const body=`
    ${d.error?`<div class="kb-alert">${lfT(`上次写回失败：${escapeHTML(d.error)}`,`Last write-back failed: ${escapeHTML(d.error)}`)}</div>`:''}
    <form id="kbEditorForm" autocomplete="off">
      <div class="kb-field"><label for="kbEdTitle">${lfT('标题','Title')}</label><input id="kbEdTitle" class="kb-input" type="text" name="title" value="${escapeHTML(d.title||'')}" placeholder="${lfT('一句话说明这条知识','Summarize this entry in one sentence')}"${dis}></div>
      <div class="kb-field"><label for="kbEdSource">${lfT('写入位置','Write to')}</label><div class="kb-field-pair"><select id="kbEdSource" class="kb-input" name="source"${dis}>${kbSourceOptions(d.source)}</select><input class="kb-input mono" type="text" name="path" aria-label="${lfT('文档路径（.md）','Document path (.md)')}" value="${escapeHTML(d.path||'')}" placeholder="guides/xxx.md"${dis}></div></div>
      <div class="kb-field"><label for="kbEdContent">${lfT('正文','Content')}</label><textarea id="kbEdContent" class="kb-input" name="content"${dis}>${escapeHTML(d.content||'')}</textarea></div>
      ${locked&&!d.reviewNote?'':`<div class="kb-field"><label for="kbEdNote">${lfT('备注','Notes')}</label><input id="kbEdNote" class="kb-input" type="text" name="reviewNote" value="${escapeHTML(d.reviewNote||'')}" placeholder="${lfT('可选：驳回原因或修改说明','Optional: reason for rejecting or notes on the edit')}"${dis}></div>`}
    </form>`;
  const foot=locked
    ?`<span class="kb-foot-note kb-ok">${lfT('已写回','Written back')}${d.commit?` · commit <code>${escapeHTML(d.commit.slice(0,10))}</code>`:''}</span>`
    :isNew?`<button type="button" class="kb-btn primary" data-kb-act="create">${lfT('创建','Create')}</button>`
    :`<button type="button" class="kb-btn quiet" data-kb-act="delete">${lfT('删除','Delete')}</button><button type="button" class="kb-btn" data-kb-act="reject">${lfT('驳回','Reject')}</button><button type="button" class="kb-btn" data-kb-act="save">${lfT('保存','Save')}</button><button type="button" class="kb-btn primary" data-kb-act="publish"${s.writeEnabled?'':` disabled title="${lfT('先在「连接」中开启审核后写回','Turn on write-back after review under Connection first')}"`}>${lfT('写回知识库','Write back to knowledge base')}</button>`;
  kbDrawerOpen(isNew?lfT('新建条目','New entry'):(d.title||lfT('未命名','Untitled')),sub,body,foot,opt);
  const form=$('#kbEditorForm');
  form.onsubmit=e=>e.preventDefault();
  const values=()=>({title:form.elements.title.value.trim(),source:form.elements.source.value,path:form.elements.path.value.trim(),content:form.elements.content.value,reviewNote:(form.elements.reviewNote?.value||'').trim()});
  $$('#kbDrawerFoot [data-kb-act]').forEach(b=>b.onclick=()=>kbEditorAction(b.dataset.kbAct,d,values));
}

async function kbEditorAction(act,d,values){
  const id=encodeURIComponent(d.id);
  const save=()=>api(`/api/knowledge/submissions/${id}`,{method:'PUT',body:JSON.stringify(values())});
  const buttons=$$('#kbDrawerFoot button');
  const states=buttons.map(b=>b.disabled);
  const busy=on=>buttons.forEach((b,i)=>b.disabled=on||states[i]);
  const done=async()=>{await kbRefresh();kbRender();kbDrawerClose()};
  if(act==='delete'&&!(await afConfirm({title:lfT('删除沉淀条目','Delete entry'),message:lfT('删除这条沉淀条目？','Delete this knowledge entry?'),confirmText:lfT('删除','Delete'),danger:true})))return;
  if(act==='publish'){
    const v=values();
    if(!v.source)return toast(lfT('请选择写入的知识库来源','Select a knowledge base source to write to'));
    if(!/\.md$/i.test(v.path))return toast(lfT('路径必须以 .md 结尾','The path must end with .md'));
    if(!(await afConfirm({title:lfT('确认写回知识库？','Write back to the knowledge base?'),message:lfT(`来源：${v.source}\n路径：${v.path}\n\n将提交到知识库 Git 仓库并触发重建索引。`,`Source: ${v.source}\nPath: ${v.path}\n\nThis commits to the knowledge base Git repository and triggers a reindex.`),confirmText:lfT('写回','Write back'),info:true})))return;
  }
  busy(true);
  try{
    if(act==='create'){
      const item=await api('/api/knowledge/submissions',{method:'POST',body:JSON.stringify({...values(),projectId:kbProjectId()})});
      toast(lfT('已创建沉淀条目','Entry created'),'ok');
      await kbRefresh();kbRender();
      kb.draft=await api(`/api/knowledge/submissions/${encodeURIComponent(item.id)}`);
      kbRenderEditor({openerKey:`sub:${item.id}`});
      return;
    }
    if(act==='save'){kb.draft=await save();toast(lfT('已保存','Saved'),'ok');await kbRefresh();kbRender();kbRenderEditor();return}
    if(act==='reject'){await save();await api(`/api/knowledge/submissions/${id}/reject`,{method:'POST',body:JSON.stringify({reviewNote:values().reviewNote})});toast(lfT('已驳回','Rejected'));await done();return}
    if(act==='delete'){await api(`/api/knowledge/submissions/${id}`,{method:'DELETE'});toast(lfT('已删除','Deleted'));await done();return}
    if(act==='publish'){
      await save();
      const item=await api(`/api/knowledge/submissions/${id}/publish`,{method:'POST'});
      toast(lfT(`已写回知识库 · commit ${String(item.commit||'').slice(0,8)}`,`Written back to the knowledge base · commit ${String(item.commit||'').slice(0,8)}`),'ok');
      await done();
    }
  }catch(err){
    toast(err.message,'err');
    await kbRefresh();kbRender();
    if(act==='publish'&&d.id&&kbDrawerIsOpen()){
      try{kb.draft=await api(`/api/knowledge/submissions/${id}`);kbRenderEditor();return}catch{}
    }
    busy(false);
  }
}

// ---------- Search ----------
function kbRenderSearch(body){
  const s=kb.settings||{};
  const q=kb.search;
  const allowed=(kb.sources||[]).filter(x=>x.allowed);
  if(q.sources.length&&!(q.sources.length===1&&allowed.some(x=>x.id===q.sources[0])))q.sources=[];
  const selected=q.sources[0]||'';
  const dis=s.ready?'':' disabled';
  body.innerHTML=kbPanel(`<form class="kb-search" id="kbSearchForm" role="search">${KB_SEARCH_ICON}<input type="search" name="q" aria-label="${lfT('检索知识库','Search the knowledge base')}" placeholder="${lfT('问一个问题，结果与 Agent 看到的一致','Ask a question; results match what agents see')}" autocomplete="off" value="${escapeHTML(q.query)}"${dis}><select name="source" aria-label="${lfT('限定来源','Limit to source')}"${dis}><option value="">${lfT('全部来源','All sources')}</option>${allowed.map(x=>`<option value="${escapeHTML(x.id)}"${x.id===selected?' selected':''}>${escapeHTML(x.id)}</option>`).join('')}</select></form>`,`<div id="kbHits">${kbHitsHTML()}</div>`,{label:lfT('检索','Search'),headCls:'kb-panel-search'});
  const form=$('#kbSearchForm');
  form.onsubmit=async e=>{
    e.preventDefault();
    q.query=form.elements.q.value.trim();
    if(q.query)return kbDoSearch();
    q.seq++;q.result=null;q.error='';q.loading=false;kbUpdateHits();
  };
  form.elements.source.onchange=()=>{
    const v=form.elements.source.value;q.sources=v?[v]:[];
    if(q.query&&(q.result||q.error))kbDoSearch();
  };
  kbBindHits();
}

function kbRecentHTML(){
  const list=(kb.usage?.activity||[]).slice(0,20);
  const head=kbCaption(lfT('Agent 最近的检索','Recent agent searches'));
  if(!list.length)return head+`<div class="kb-line-note">${lfT('还没有 Agent 检索记录。开启角色并运行一次流程后会显示在这里','No agent searches yet. They appear here after you enable a role and run a flow once')}</div>`;
  return head+list.map((x,i)=>{
    const value=x.ok?kbValue(x.tool==='kb_search'?lfT(`${Number(x.hits)||0} 条`,`${Number(x.hits)||0} result${(Number(x.hits)||0)===1?'':'s'}`):lfT('成功','Success')):kbBadge(lfT('失败','Failed'),'err',x.error||'');
    const desc=[kbAgentName(x.agentId),x.tool&&x.tool!=='kb_search'?x.tool:'',relativeTime(x.at)].filter(Boolean).join(' · ');
    return kbRow(kbText(escapeHTML(x.query||x.tool||'-'),escapeHTML(desc)),value,x.query?{go:true,attrs:`data-kb-key="recent:${i}" data-kb-recent="${i}"`}:{});
  }).join('');
}

function kbHitsHTML(){
  const q=kb.search;
  if(!kb.settings?.ready)return `<div class="kb-empty">${lfT('知识库未启用，请先在「连接」中完成配置','The knowledge base is disabled. Finish setup under Connection first')}</div>`;
  if(q.loading)return `<div class="kb-empty">${lfT('检索中…','Searching…')}</div>`;
  if(q.error)return `<div class="kb-empty">${lfT(`检索失败：${escapeHTML(q.error)}`,`Search failed: ${escapeHTML(q.error)}`)}</div>`;
  if(!q.result)return kbRecentHTML();
  const r=q.result.result||{};
  const hits=r.results||[];
  const head=kbCaption(`${lfT(`${hits.length} 条结果`,`${hits.length} result${hits.length===1?'':'s'}`)} · ${Number(q.result.latencyMs)||0}ms${r.degraded?` · <span class="kb-warn" title="${escapeHTML(r.degrade_reason||'')}">${lfT('语义检索已降级为词法检索','Semantic search fell back to keyword search')}</span>`:''}`);
  if(!hits.length)return head+`<div class="kb-empty">${lfT('没有命中，换个关键词试试','No matches. Try different keywords.')}</div>`;
  return head+hits.map((h,i)=>kbRow(`<div class="kb-row-title">${escapeHTML(h.title||h.path)}${h.heading?` <span class="kb-count">· ${escapeHTML(h.heading)}</span>`:''}</div><div class="kb-row-desc">${escapeHTML(h.snippet||'')}</div><cite>${escapeHTML(h.citation||`${h.source}:${h.path}#L${h.start_line}`)}</cite>`,'',{go:true,cls:'kb-hit',attrs:`data-kb-key="hit:${i}" data-kb-hit="${i}"`})).join('');
}

function kbUpdateHits(){const hits=$('#kbHits');if(hits){hits.innerHTML=kbHitsHTML();kbBindHits()}}

function kbBindHits(){
  $$('#kbHits [data-kb-hit]').forEach(el=>el.onclick=()=>kbOpenDocument(kb.search.result?.result?.results?.[Number(el.dataset.kbHit)]));
  const recent=(kb.usage?.activity||[]).slice(0,20);
  $$('#kbHits [data-kb-recent]').forEach(el=>el.onclick=()=>{
    const query=recent[Number(el.dataset.kbRecent)]?.query;
    if(!query)return;
    kb.search.query=query;
    const input=$('#kbSearchForm')?.elements.q;if(input)input.value=query;
    kbDoSearch();
  });
}

async function kbDoSearch(){
  const q=kb.search;
  const seq=++q.seq;
  q.loading=true;q.error='';kbUpdateHits();
  try{
    const result=await api('/api/knowledge/search',{method:'POST',body:JSON.stringify({query:q.query,projectId:kbProjectId(),sources:q.sources})});
    if(seq!==q.seq)return;
    q.result=result;
  }catch(err){
    if(seq!==q.seq)return;
    q.error=err.message;q.result=null;
  }
  q.loading=false;
  kbUpdateHits();
}

async function kbOpenDocument(hit){
  if(!hit)return;
  const seq=kbDrawerOpen(hit.title||hit.path,`<span class="mono">${escapeHTML(hit.citation||`${hit.source}:${hit.path}`)}</span>`,`<div class="kb-empty">${lfT('正在读取原文…','Loading the original text…')}</div>`);
  try{
    const doc=await api(`/api/knowledge/document?source=${encodeURIComponent(hit.source)}&path=${encodeURIComponent(hit.path)}&projectId=${encodeURIComponent(kbProjectId())}`);
    if(seq!==kb.drawer.seq)return;
    const host=$('#kbDrawerBody');
    host.innerHTML=`<div class="kb-doc">${(doc.lines||[]).map(l=>`<div class="${l.number>=hit.start_line&&l.number<=hit.end_line?'hl':''}"${l.number===hit.start_line?' id="kbDocAnchor"':''}><span>${l.number}</span><code>${escapeHTML(l.text)}</code></div>`).join('')}</div>`;
    const anchor=$('#kbDocAnchor');
    if(anchor)host.scrollTop+=anchor.getBoundingClientRect().top-host.getBoundingClientRect().top-(host.clientHeight-anchor.offsetHeight)/2;
  }catch(err){if(seq===kb.drawer.seq)$('#kbDrawerBody').innerHTML=`<div class="kb-empty">${lfT(`读取失败：${escapeHTML(err.message)}`,`Failed to load: ${escapeHTML(err.message)}`)}</div>`}
}

// ---------- Global interactions ----------
document.addEventListener('click',e=>{
  if(e.target.closest('#kbDrawerClose')||e.target.id==='kbScrim')return kbDrawerClose();
  const run=e.target.closest('#kbDrawer [data-kb-run]');
  if(run){e.preventDefault();const id=run.dataset.kbRun;kbDrawerClose();switchView('runs');showRunDetail(id)}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&kbDrawerIsOpen()){e.preventDefault();kbDrawerClose();return}
  if((e.key==='Enter'||e.key===' ')&&e.target.classList?.contains('kb-go')){e.preventDefault();e.target.click()}
});
(()=>{
  const view=document.getElementById('knowledgeView');
  if(view)new MutationObserver(()=>{if(!view.classList.contains('active'))kbDrawerClose()}).observe(view,{attributes:true,attributeFilter:['class']});
})();
