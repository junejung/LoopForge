function workflowPreviewContract(wf){
  return wf?.preview && typeof wf.preview==='object' ? wf.preview : null;
}
const PREVIEW_BUILD_NODE_ID='af-preview-build';
const PREVIEW_BUILD_AGENT_ID='af-preview-builder';
// Whitespace is not a valid catalog ID, so the automatic option is unambiguous.
const SOP_AUTO_SANDBOX=' ';
function sopSandboxValue(wf){return wf?.autoSelectSandbox?SOP_AUTO_SANDBOX:wf?.sandboxProfileId||''}
function sopAutoSandboxLabel(){return lfT('由 Agent 选择','Let the agent choose')}
function sopSandboxPendingText(workflowID){
  return (state.data?.workflows||[]).some(wf=>wf.id===workflowID&&wf.autoSelectSandbox)
    ?lfT('正在选择沙箱…','Selecting sandbox…'):'';
}
function setSOPSandboxChoice(wf,value){
  wf.sandboxProfileId=value===SOP_AUTO_SANDBOX?'':value;
  if(value===SOP_AUTO_SANDBOX)wf.autoSelectSandbox=true;
  else delete wf.autoSelectSandbox;
}
function isPreviewBuildNode(id){return id===PREVIEW_BUILD_NODE_ID}
function workflowPreviewExecutor(wf){
  const preview=workflowPreviewContract(wf);
  const model=preview?.model?.trim();
  return preview?.executorId?.trim()||(model&&!['default','default-model'].includes(model)?'codebuddy':'');
}
function workflowPreviewModel(wf){
  const model=String(workflowPreviewContract(wf)?.model||'').trim();
  return model==='default'||(model==='default-model'&&workflowPreviewExecutor(wf)==='codebuddy')?'':model;
}
function previewModelOptions(executorId){
  return (executorModelCatalogs()[executorId]?.models||[]).filter(m=>m.id!=='default'&&(executorId!=='codebuddy'||m.id!=='default-model'));
}
function defaultPreviewModel(executorId, items=previewModelOptions(executorId)){
  const prefs=state.data.assistantDefaults;
  const preferenceExecutor=prefs?.executor==='claude-code'?'claude':prefs?.executor;
  if(preferenceExecutor===executorId&&items.some(item=>item.id===prefs.model))return prefs.model;
  const preferred=executorModelCatalogs()[executorId]?.default;
  return items.find(item=>item.id===preferred)?.id||items[0]?.id||'';
}
function fillPreviewModelSelect(sel, selected, executorId){
  if(!executorId){
    sel.innerHTML=`<option value="">${lfT('跟随责任人默认模型','Follow the assignee\'s default model')}</option>`;
    sel.disabled=true;
    return '';
  }
  if(!executorConfigured(executorId)){
    sel.replaceChildren(new Option(selected||lfT('暂无可选模型','No models available'),selected));
    sel.disabled=true;
    return selected;
  }
  const items=previewModelOptions(executorId);
  const model=selected||defaultPreviewModel(executorId,items);
  if(model&&!items.some(m=>m.id===model))items.push({id:model,name:model});
  sel.innerHTML=items.length?items.map(m=>`<option value="${escapeHTML(m.id)}" ${m.id===model?'selected':''}>${escapeHTML(m.name||m.id)}</option>`).join(''):`<option value="">${lfT('暂无可选模型','No models available')}</option>`;
  sel.disabled=flowReadOnly()||!items.length;
  return model;
}
function ensurePreviewContract(){
  const wf=state.workflow;if(!wf)return null;
  const prev=workflowPreviewContract(wf)||{};
  wf.preview={
    ...prev,
    enabled:true,
    kind:'static',
    executorId:workflowPreviewExecutor(wf),
    model:prev.model??'',
    sourcePath:prev.sourcePath||'dist',
    indexFile:prev.indexFile||'index.html',
    spaFallback:prev.spaFallback!==false,
    retentionSec:30*24*3600
  };
  return wf.preview;
}
function updatePreviewContract(patch){
  const wf=state.workflow;if(!wf)return;
  if(!wf.preview)ensurePreviewContract();
  Object.assign(wf.preview,patch);
}
function stripPreviewBuildNode(wf){
  if(!wf)return;
  wf.nodes=(wf.nodes||[]).filter(n=>!isPreviewBuildNode(n.id));
  wf.edges=(wf.edges||[]).filter(e=>!isPreviewBuildNode(e.source)&&!isPreviewBuildNode(e.target));
}
function previewBuildPosition(nodes){
  if(!nodes||!nodes.length)return {x:110,y:120};
  let maxX=nodes[0].position?.x||0,maxY=nodes[0].position?.y||0;
  nodes.forEach(n=>{if((n.position?.x||0)>maxX)maxX=n.position.x;if((n.position?.y||0)>maxY)maxY=n.position.y});
  return {x:maxX+280,y:maxY};
}
// Compatibility with older data: when the contract is enabled but the step is missing, append it at the end of the success path as the old rule did.
function syncPreviewBuildGraph(){
  const wf=state.workflow;if(!wf)return;
  if(!(wf.preview?.enabled))return;
  if((wf.nodes||[]).some(n=>isPreviewBuildNode(n.id)))return;
  const sinks=(wf.nodes||[]).filter(n=>!(wf.edges||[]).some(e=>e.source===n.id));
  wf.nodes=wf.nodes||[];
  wf.edges=wf.edges||[];
  wf.nodes.push({
    id:PREVIEW_BUILD_NODE_ID,
    name:lfT('构建静态站点','Build static site'),
    type:'agent',
    agentId:PREVIEW_BUILD_AGENT_ID,
    executorId:workflowPreviewExecutor(wf),
    executionScope:'run',
    joinRule:'none_failed_min_one_success',
    onFailure:'fail',
    retryStrategy:'targeted_fix',
    maxAttempts:2,
    maxReworks:1,
    position:previewBuildPosition(wf.nodes),
    artifactOutputs:[{name:'frontend-preview',path:'dist/index.html',required:true}]
  });
  sinks.forEach((n,i)=>wf.edges.push({id:'af-preview-build-edge-'+(i+1),source:n.id,target:PREVIEW_BUILD_NODE_ID,when:'success'}));
}
function flowReadOnly(wf=state.workflow){return !wf||wf.status==='archived'||catalogForeign(wf.projectId)||(catalogGeneric(wf)&&!isPlatformAdmin())}
function flowReadOnlyReason(wf=state.workflow){
  if(!wf)return lfT('先选择或新建一条 LOOP','Select or create a LOOP first');
  if(wf.status==='archived')return lfT('请从已归档列表恢复此 LOOP','Restore this LOOP from the Archived list');
  return catalogGeneric(wf)?lfT('通用模板为只读，请先「复制到本项目」再修改','Starter templates are read-only. Use "Copy to this project" before editing.'):lfT('这是其他项目的共享 LOOP，请先复制到本项目再改','This LOOP is shared from another project. Copy it to this project before editing.');
}
function flowStatusPill(wf){
  if(wf.status==='archived')return {cls:'ro',label:lfT('已归档','Archived')};
  if(catalogGeneric(wf))return isPlatformAdmin()?{cls:'draft',label:lfT('通用模板 · 可编辑','Starter template · editable')}:{cls:'ro',label:lfT('只读','Read-only')};
  if(catalogForeign(wf.projectId))return {cls:'ro',label:lfT('只读','Read-only')};
  if(state.workflowDirty||!wf.revision)return {cls:'draft',label:lfT('未保存的工作稿','Unsaved draft')};
  if(!workflowNeedsPublish(wf))return {cls:'ok',label:lfT('已发布内容','Published content')};
  return {cls:'draft',label:lfT('已保存草稿','Saved draft')};
}
let workflowPublishing=false;
const copiedWorkflowRoleChecks=new Map();
function prepareWorkflowCopy(workflow,forceRefresh=false){
  replaceCatalogItem('workflow',workflow);
  const bindings=(workflow.nodes||[]).filter(node=>node.type==='agent'&&node.agentId&&!isPreviewBuildNode(node.id));
  const hasMissing=bindings.some(node=>!(state.data.agents||[]).some(role=>role.id===node.agentId&&projectWorkflowAgent(role,workflow.projectId)));
  if(bindings.length&&(forceRefresh||hasMissing))copiedWorkflowRoleChecks.set(workflow.id,{status:'loading'});
}
async function reloadCopiedWorkflowRoles(workflow){
  if(!copiedWorkflowRoleChecks.has(workflow.id))return true;
  copiedWorkflowRoleChecks.set(workflow.id,{status:'loading'});
  if(state.workflow?.id===workflow.id){renderFlowHeader();renderCanvas()}
  const stored=(state.data.workflows||[]).find(item=>item.id===workflow.id)||workflow;
  const loaded=await reloadCatalogAfterAdoption(stored);
  const current=state.workflow?.id===workflow.id?state.workflow:workflow;
  const missing=(current.nodes||[]).filter(n=>n.type==='agent'&&n.agentId&&!isPreviewBuildNode(n.id)
    &&!(state.data.agents||[]).some(role=>role.id===n.agentId&&projectWorkflowAgent(role,current.projectId)));
  if(loaded&&!missing.length)copiedWorkflowRoleChecks.delete(workflow.id);
  else copiedWorkflowRoleChecks.set(workflow.id,{status:'failed',missing:missing.map(workflowStepLabel)});
  if(state.workflow?.id===workflow.id){renderWorkflowMeta();renderCanvas();renderProperties()}
  return loaded&&!missing.length;
}
function notifyWorkflowCopy(loaded,workflow){
  const project=workflow&&(state.data.projects||[]).find(item=>item.id===workflow.projectId);
  const destination=project&&(project.name||project.id);
  const saved=destination?lfT(`副本已保存到「${destination}」。`,`Copy saved to “${destination}”.`)
    :loaded?lfT('副本已创建。','Copy created.'):lfT('副本已保留。','The copy is saved.');
  const next=loaded?lfT('可在配置检查中查看运行依赖。','Check run requirements in Configuration check.')
    :lfT('请在设计器中重新加载角色。','Reload its roles in the designer.');
  toast(`${saved} ${next}`,loaded?'ok':'info',4200,{data:!!destination});
}
function workflowNeedsPublish(wf=state.workflow){
  return !!wf&&(state.workflowDirty||wf.status!=='published'||(wf.publishedRevision||wf.revision)!==wf.revision);
}
function renderFlowHeader(){
  const wf=state.workflow;
  const title=$('#flowCommandTitle');
  if(title){title.textContent=wf?(wf.name||lfT('未命名流程','Untitled LOOP')):lfT('选择或新建 LOOP','Select or create a LOOP');title.title=wf?.name||''}
  const copyName=$('#copyWorkflowName');if(copyName)copyName.hidden=!wf
  const meta=$('#workflowMeta');
  if(meta){
    if(!wf)meta.innerHTML=`<span>${lfT('还没有打开流程','No LOOP is open')}</span>`;
    else{
      const p=flowStatusPill(wf),version=workflowVersionLabel(wf);
      const published=version?lfT(`已发布版本 ${version}`,`Published release ${version}`):'';
      meta.innerHTML=`<span class="fd-pill ${p.cls}"><span class="dot"></span>${escapeHTML(p.label)}</span>${published?`<span>${escapeHTML(published)}</span><span class="fd-dotsep"></span>`:''}<span class="v-step">${lfT(`${(wf.nodes||[]).length} 步`,`${(wf.nodes||[]).length} ${(wf.nodes||[]).length===1?'step':'steps'}`)}</span><span class="fd-dotsep v-step-sep"></span>`;
    }
  }
  const roleNotice=$('#copyRoleNotice'),roles=copiedWorkflowRoleChecks.get(wf?.id);
  if(roleNotice){
    roleNotice.hidden=!roles;
    if(roles){
      const loading=roles.status==='loading',missing=roles.missing?.join(lfT('、',', '));
      const summary=loading?lfT('正在读取副本角色…','Loading copied roles…')
        :missing?lfT(`副本已保留，需检查或重新绑定角色的步骤：${missing}`,`Copy saved. Steps with roles to check or rebind: ${missing}`)
          :lfT('副本已保留，角色目录加载失败','Copy saved. Could not load the role catalog.');
      roleNotice.innerHTML=`<span data-copy-role-status role="status">${escapeHTML(summary)}</span>${loading?'':`<button type="button" class="fd-btn sm ghost" data-reload-copy-roles>${lfT('重新加载角色','Reload roles')}</button>`}`;
      const retry=roleNotice.querySelector('[data-reload-copy-roles]');
      if(retry)retry.onclick=async()=>notifyWorkflowCopy(await reloadCopiedWorkflowRoles(wf));
    }
  }
  const chip=$('#sandboxChip');
  if(chip){
    chip.hidden=!wf;
    const sb=(state.data?.sandboxes||[]).find(s=>s.id===wf?.sandboxProfileId),label=$('#sandboxChipLabel');
    if(label)label.textContent=wf?.autoSelectSandbox?sopAutoSandboxLabel():sb?.name||wf?.sandboxProfileId||lfT('未设置沙箱','No sandbox set');
  }
  const ro=flowReadOnly(wf),pending=!!(wf&&state.workflowDirty&&!ro);
  const canCopy=Boolean(wf&&ro&&state.projectFilter&&wf.status!=='archived'&&(catalogGeneric(wf)||wf.shared));
  const copyToProject=$('#flowCopyToProject');
  if(copyToProject){
    const label=lfT('复制到本项目并编辑','Copy to this project and edit');
    copyToProject.hidden=!canCopy;
    copyToProject.onclick=()=>cloneWorkflow(wf.id);
    copyToProject.setAttribute('aria-label',label);
    copyToProject.querySelector('.lbl').textContent=label;
  }
  const arrangeButton=$('#canvasArrange');if(arrangeButton)arrangeButton.disabled=ro||!wf?.nodes?.length;
  const save=$('#saveWorkflow');
  if(save){
    save.disabled=!pending;save.classList.toggle('dirty',pending);
    save.dataset.tip=!wf?lfT('先选择一条 LOOP','Select a LOOP first'):ro?flowReadOnlyReason(wf):pending?lfT('有未保存的修改','Unsaved changes'):lfT('所有修改已保存','All changes saved');
  }
  const label=$('#saveStateLabel');if(label)label.textContent=pending?lfT('保存','Save'):lfT('已保存','Saved');
  const top=$('#saveState');if(top){top.textContent=state.workflowDirty?lfT('有未保存更改','Unsaved changes'):lfT('已同步','Synced');top.style.color=state.workflowDirty?'#e59a24':''}
  const publish=$('#publishWorkflow');
  if(publish){publish.hidden=canCopy;publish.disabled=ro||workflowPublishing||!workflowNeedsPublish(wf);publish.dataset.tip=workflowPublishing?lfT('正在发布','Publishing'):!workflowNeedsPublish(wf)?lfT('当前内容已发布，修改后可发布新版本','The current content is published; make a change to publish a new version'):lfT('发布为新版本','Publish as a new version');publish.setAttribute('aria-busy',String(workflowPublishing))}
  const quickSave=$('#flowSettingsQuickSave');if(quickSave)quickSave.disabled=ro;
  const discard=$('#discardWorkflow');if(discard)discard.hidden=!(wf&&state.workflowDirty);
  $('#flowView')?.classList.toggle('fd-readonly',!!wf&&ro);
  if(typeof flowPalette!=='undefined'&&flowPalette.isSwitcherOpen())flowPalette.renderSwitcher();
}
function renderWorkflowMeta(){
  const workflows=catalogWorkflows();
  const wf=state.workflow;
  const browserVerification=$('#workflowBrowserVerification');
  browserVerification.checked=!!wf?.browserVerification;
  browserVerification.disabled=flowReadOnly(wf);
  if(typeof renderWorkflowProjectCredentials==='function')renderWorkflowProjectCredentials(wf);
  // Generic templates and an unsaved AI draft are not in the project LOOP list.
  // Keep the open workflow selected while it is being previewed.
  const options=wf&&!workflows.some(w=>w.id===wf.id)?[wf,...workflows]:workflows;
  $('#workflowSelect').innerHTML=options.map(w=>`<option value="${escapeHTML(w.id)}" ${wf&&w.id===wf.id?'selected':''}>${escapeHTML(w.name)}</option>`).join('');
  if(!wf){
    $('#workflowName').value='';$('#workflowDescription').value='';$('#workflowOwner').value='';$('#workflowSandbox').innerHTML='';
    $('#workflowStatus').value='draft';$('#workflowTags').value='';$('#workflowMetricCategory').value='';$('#workflowSOPLane').value='';
    const pill=$('#flowSettingsPill');if(pill)pill.textContent=lfT('未选择流程','No LOOP selected');
    renderFlowHeader();
    if(typeof flowPalette!=='undefined')flowPalette.render();
    return;
  }
  normalizeWorkflowNotifications(wf);
 const notificationHost=$('#workflowNotificationEditor');if(notificationHost)mountNotificationEditor(notificationHost,wf.notifications,{sourceType:'run',kind:'sop',projectId:wf.projectId||state.projectFilter},()=>dirty());
 $('#workflowName').value=wf.name;$('#workflowDescription').value=wf.description||'';
  $('#workflowOwner').value=wf.owner||'';$('#workflowStatus').value=wf.status||'draft';$('#workflowTags').value=(wf.tags||[]).join(', ');$('#workflowMetricCategory').value=wf.metricCategory||'';$('#workflowSOPLane').value=wf.sopLane||'';
  const previewOn=!!wf.preview?.enabled, hasPreviewNode=(wf.nodes||[]).some(n=>isPreviewBuildNode(n.id));
  if(previewOn!==hasPreviewNode)syncPreviewBuildGraph();
  const sandboxSelect=$('#workflowSandbox');
  sandboxSelect.innerHTML=sopSandboxOptionsHTML(sopSandboxOptions());
  sandboxSelect.value=sopSandboxValue(wf);
  const pill=$('#flowSettingsPill');if(pill)pill.textContent=flowStatusPill(wf).label;
  renderFlowHeader();
  if(typeof flowPalette!=='undefined')flowPalette.render();
}
async function syncWorkflowFromServer(id,{applyIfClean=true}={}){
  if(!id)return null;
  try{
    const fresh=await api(`/api/workflows/${encodeURIComponent(id)}`,{silent:true});
    if(!fresh||fresh.id!==id)return null;
    if(Array.isArray(state.data?.workflows)){
      const i=state.data.workflows.findIndex(w=>w.id===id);
      if(i>=0)state.data.workflows[i]=clone(fresh);
      else state.data.workflows.unshift(clone(fresh));
    }
    if(applyIfClean&&state.workflow?.id===id&&!state.workflowDirty&&((fresh.revision||0)!==(state.workflow.revision||0)||fresh.updatedAt!==state.workflow.updatedAt)){
      state.workflow=clone(fresh);
      markWorkflowClean();
      renderWorkflowMeta();renderCanvas();renderProperties();
    }
    return fresh;
  }catch{return null}
}
async function switchFlowWorkflow(id){
  if(!id||id===state.workflow?.id)return false;
  const next=(state.data?.workflows||[]).find(w=>w.id===id);
  if(!next){toast(lfT('LOOP 不存在或已删除','The LOOP does not exist or was deleted'));return false}
  if(state.workflowDirty&&!(await afConfirm({title:lfT('放弃修改并切换流程？','Discard changes and switch LOOPs?'),message:lfT('当前流程有未保存修改。切换后将丢弃这些修改。','This LOOP has unsaved changes. Switching discards them.'),danger:true,confirmText:lfT('放弃修改并切换','Discard and switch'),cancelText:lfT('继续编辑','Keep editing')}))){renderWorkflowMeta();return false}
  state.workflow=clone(next);state.selectedNode=null;state.connectFrom=null;state.connectCursor=null;state.renamingNode=null;
  markWorkflowClean();flowHistory.clear();rememberOpenWorkflow();renderAll();refreshGenericWorkflowRoles();
  void syncWorkflowFromServer(id);
  return true;
}
function sopWorkflowChoices(exceptId){
  return catalogWorkflows().filter(w=>w.id&&w.id!==exceptId&&w.status!=='archived');
}
function sopDeclaredArtifacts(wf){
  const seen=new Set(),out=[];
  (wf?.nodes||[]).forEach(n=>(n.artifactOutputs||[]).forEach(a=>{
    const name=String(a.name||'').trim();
    if(!name||seen.has(name))return;
    seen.add(name);
    out.push({name,path:a.path||(name+'.md'),mediaType:a.mediaType||'text/markdown',required:!!a.required});
  }));
  return out;
}
function addNode(type,opts={}){
  if(!state.workflow)return toast(lfT('流程尚未加载','The LOOP has not loaded yet'));
  if(flowReadOnly())return toast(flowReadOnlyReason());
  const at=opts.at?{x:Math.round(opts.at.x/10)*10,y:Math.round(opts.at.y/10)*10}:flowViewport.freeSpot();
  if(type==='preview'){
    const existing=state.workflow.nodes.find(n=>isPreviewBuildNode(n.id));
    if(existing){openNodeDrawer(existing.id);return toast(lfT('预览节点已存在，可拖拽连线调整它的位置','The preview step already exists; drag its connections to reposition it'))}
    flowHistory.record();
    ensurePreviewContract();
    state.workflow.nodes.push({id:PREVIEW_BUILD_NODE_ID,name:lfT('构建静态站点','Build static site'),type:'agent',agentId:PREVIEW_BUILD_AGENT_ID,executorId:workflowPreviewExecutor(state.workflow),executionScope:'run',joinRule:'none_failed_min_one_success',onFailure:'fail',retryStrategy:'targeted_fix',maxAttempts:2,maxReworks:1,position:at,artifactOutputs:[{name:'frontend-preview',path:'dist/index.html',required:true}]});
    state.selectedNode=PREVIEW_BUILD_NODE_ID;
    dirty();openNodeDrawer(PREVIEW_BUILD_NODE_ID);
    return;
  }
  flowHistory.record();
  const labels={agent:lfT('新 Agent 节点','New Agent step'),script:lfT('脚本节点','Script step'),approval:lfT('人工门禁','Human gate'),sop:lfT('LOOP 节点','LOOP step')};
  const firstSOP=type==='sop'?sopWorkflowChoices(state.workflow.id)[0]:null;
  const agentId=type==='agent'?(opts.agentId||workflowAgents()[0]?.id||''):'';
  const agent=agentId?workflowAgent(agentId):null;
  const node={id:uid(type),name:firstSOP?.name||(opts.agentId&&agent?.name)||labels[type]||lfT('新节点','New step'),type,agentId,sopWorkflowId:firstSOP?.id||'',scriptLanguage:type==='script'?'shell':'',script:type==='script'?"printf 'passed\\n'":'',executionScope:'run',artifactOutputs:firstSOP?sopDeclaredArtifacts(firstSOP):[],rejectTo:'',onFailure:'fail',retryStrategy:'targeted_fix',carryOver:['failed_checks','last_error','upstream_artifacts'],maxAttempts:1,maxReworks:3,position:at};
  state.workflow.nodes.push(node);
  dirty();openNodeDrawer(node.id);
}
// A default branch needs both an unconditional target edge and a conditional sibling.
function clearInvalidDefaultTargets(wf){
  for(const node of wf.nodes){
    if(!node.defaultTarget)continue;
    const outgoing=wf.edges.filter(edge=>edge.source===node.id);
    const fallback=outgoing.find(edge=>edge.target===node.defaultTarget);
    if(!fallback||fallback.condition||!outgoing.some(edge=>edge.condition))node.defaultTarget='';
  }
}
// Removes a node with its edges and any reject routes pointing at it.
function removeNode(id){
  const wf=state.workflow,n=wf?.nodes.find(x=>x.id===id);
  if(!n)return false;
  if(flowReadOnly()){toast(flowReadOnlyReason());return false}
  flowHistory.record();
  wf.nodes=wf.nodes.filter(x=>x.id!==id);
  wf.edges=wf.edges.filter(e=>e.source!==id&&e.target!==id);
  wf.nodes.forEach(x=>{
    if(x.rejectTo===id){x.rejectTo='';x.onFailure='fail'}
  });
  clearInvalidDefaultTargets(wf);
  if(isPreviewBuildNode(id)&&wf.preview)delete wf.preview;
  if(state.selectedNode===id)state.selectedNode=null;
  if(state.renamingNode===id)state.renamingNode=null;
  dirty();renderCanvas();renderProperties();
  flowToast(lfT(`已删除「${n.name}」`,`Deleted "${n.name}"`),{undo:true});
  return true;
}
function deleteSelected(){if(state.selectedNode)removeNode(state.selectedNode)}
function duplicateNode(id){
  const wf=state.workflow,n=wf?.nodes.find(x=>x.id===id);
  if(!n||isPreviewBuildNode(id))return null;
  if(flowReadOnly()){toast(flowReadOnlyReason());return null}
  flowHistory.record();
  const copy=clone(n);
  Object.assign(copy,{id:uid(n.type||'node'),name:lfT(`${n.name} 副本`,`${n.name} copy`),position:{x:(n.position?.x||0)+40,y:(n.position?.y||0)+40},rejectTo:''});
  if(copy.onFailure==='reject')copy.onFailure='fail';
  wf.nodes.push(copy);
  dirty();openNodeDrawer(copy.id);
  flowToast(lfT('已复制（不含连线）','Copied (without connections)'),{undo:true});
  return copy;
}
function arrange(){
  if(!state.workflow)return;
  if(flowReadOnly())return toast(flowReadOnlyReason());
  flowHistory.record();
  const stage=$('#canvasStage');stage?.classList.add('anim','arranging');
  workflowStages(state.workflow).forEach((column,x)=>column.forEach((node,y)=>{
    node.position={x:80+x*320,y:80+y*190};
    const el=flowNodeEl(node.id);if(el){el.style.left=node.position.x+'px';el.style.top=node.position.y+'px'}
  }));
  dirty();
  setTimeout(()=>{stage?.classList.remove('arranging');renderCanvas();flowViewport.fit()},380);
  flowToast(lfT('已按依赖层级整理画布','Canvas arranged by dependency level'),{undo:true});
}
// Layouts saved for the narrower legacy node, or templates on a 240px column
// pitch, overlap the 244px node: the overlap hides the ports, so no reject
// route can be drawn. Rows/columns that are that crowded are widened
// proportionally in memory; a later save keeps it. Diagonal or far-off
// overlaps are left to the user (and "Arrange").
const FLOW_SPREAD={w:244,h:132,pitchW:280,pitchH:160,maxFactor:1.6};
function spreadCrowdedNodes(wf){
  const nodes=(wf?.nodes||[]).filter(n=>n.position&&Number.isFinite(n.position.x)&&Number.isFinite(n.position.y));
  let minDx=Infinity,minDy=Infinity;
  for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){
    const dx=Math.abs(nodes[i].position.x-nodes[j].position.x),dy=Math.abs(nodes[i].position.y-nodes[j].position.y);
    if(dy<40&&dx>=1&&dx<FLOW_SPREAD.w+16)minDx=Math.min(minDx,dx);
    else if(dx<40&&dy>=1&&dy<FLOW_SPREAD.h+8)minDy=Math.min(minDy,dy);
  }
  const fx=minDx<Infinity?FLOW_SPREAD.pitchW/minDx:1,fy=minDy<Infinity?FLOW_SPREAD.pitchH/minDy:1;
  const sx=fx>1&&fx<=FLOW_SPREAD.maxFactor,sy=fy>1&&fy<=FLOW_SPREAD.maxFactor;
  if(!sx&&!sy)return false;
  const x0=Math.min(...nodes.map(n=>n.position.x)),y0=Math.min(...nodes.map(n=>n.position.y));
  nodes.forEach(n=>{n.position={x:sx?x0+Math.ceil((n.position.x-x0)*fx/10)*10:n.position.x,y:sy?y0+Math.ceil((n.position.y-y0)*fy/10)*10:n.position.y}});
  return true;
}

const FLOW_NODE_TYPES={agent:{icon:'bot',label:lfT('Agent 步骤','Agent step')},script:{icon:'terminal',label:lfT('脚本步骤','Script step')},sop:{icon:'layers',label:lfT('子 LOOP','Sub-LOOP')},preview:{icon:'eye',label:lfT('预览构建','Preview build')},approval:{icon:'shield',label:lfT('人工门禁','Human gate')}};
function flowNodeKind(n){return isPreviewBuildNode(n.id)?'preview':(FLOW_NODE_TYPES[n.type]?n.type:'approval')}
function flowNodeTint(n){
  const kind=flowNodeKind(n);
  if(kind==='agent'&&n.agentId)return flowPalette.roleTint(n.agentId);
  return {agent:'79 107 255',script:'139 92 246',sop:'14 165 233',preview:'217 119 6',approval:'16 163 127'}[kind];
}
function flowNodeEl(id){return document.querySelector(`#nodes .flow-node[data-id="${CSS.escape(id)}"]`)}
function nodeMeta(n){
  if(isPreviewBuildNode(n.id)){
    const model=workflowPreviewModel(state.workflow);
    return {kind:'preview',subtitle:lfT('静态站点构建','Static site build'),tags:model?[{text:model}]:[]};
  }
  if(n.type==='agent'){
    const a=workflowAgent(n.agentId),generic=catalogGeneric(state.workflow);
    const e=(state.data.executors||[]).find(x=>x.id===(a?.executorId||n.executorId));
    const roleCheck=copiedWorkflowRoleChecks.get(state.workflow?.id);
    const loading=roleCheck?.status==='loading';
    const roleMissing=roleCheck?.status==='failed'?lfT('检查角色绑定','Check role binding'):lfT('角色不可用','Role unavailable');
    const subtitle=a?.name||(n.agentId?(loading?lfT('正在读取角色…','Loading role…'):generic?n.agentId:roleMissing):lfT('未绑定角色','No role bound'));
    const tags=[];
    if(!n.agentId)tags.push({text:lfT('未绑定角色','No role bound'),warn:true});
    else if(!a){
      if(!loading)tags.push({text:generic?lfT('通用模板角色','Starter template role'):roleMissing,warn:!generic});
    }
    else{
      const model=a.model||e?.model||e?.name||'';
      tags.push(model?{text:model}:{text:lfT('未选模型','No model selected'),warn:!generic});
      tags.push({text:lfT(`${effectiveNodeArtifacts(n,a).length} 产物`,`${effectiveNodeArtifacts(n,a).length} ${effectiveNodeArtifacts(n,a).length===1?'artifact':'artifacts'}`)});
      tags.push({text:a.loop?.enabled?lfT(`${a.loop.maxIterations||1} 轮 Loop`,`${a.loop.maxIterations||1} ${(a.loop.maxIterations||1)===1?'round':'rounds'} Loop`):lfT('单轮','Single round')});
    }
    return {kind:'agent',subtitle,tags};
  }
  if(n.type==='script'){
    const line=(n.script||'').trim().split('\n')[0];
    return {kind:'script',subtitle:n.scriptLanguage==='python'?lfT('Python 脚本','Python script'):lfT('Shell 脚本','Shell script'),tags:[line?{text:line,mono:true}:{text:lfT('未配置脚本','No script configured'),warn:true}]};
  }
  if(n.type==='sop'){
    const wf=sopWorkflowChoices().find(w=>w.id===n.sopWorkflowId)||(state.data.workflows||[]).find(w=>w.id===n.sopWorkflowId);
    const arts=(n.artifactOutputs||[]).map(a=>a.name).filter(Boolean);
    const tags=!n.sopWorkflowId?[{text:lfT('未选择流程','No LOOP selected'),warn:true}]:!wf?[{text:lfT('流程不可用','LOOP unavailable'),warn:true}]:[{text:arts.length?lfT(`交给下一步：${arts.join('、')}`,`Passed to the next step: ${arts.join(', ')}`):lfT('产物交给下一步','Artifacts passed to the next step')}];
    return {kind:'sop',subtitle:wf?.name||(n.sopWorkflowId?lfT('流程不可用','LOOP unavailable'):lfT('未选择流程','No LOOP selected')),tags};
  }
  return {kind:'approval',subtitle:lfT('人工门禁','Human gate'),tags:[{text:lfT('等待人工确认','Awaiting human approval')}]};
}
function flowNodeHTML(n,run,ro){
  const m=nodeMeta(n),kind=m.kind,status=run?.nodes?.[n.id]?.status||'';
  const agent=kind==='agent'?workflowAgent(n.agentId):null;
  const tile=agent?escapeHTML(flowPalette.initial(agent.name)):flowPalette.icon(FLOW_NODE_TYPES[kind].icon,16);
  const title=state.renamingNode===n.id?`<input class="fd-rename" value="${escapeHTML(n.name)}" maxlength="120" aria-label="${lfT('重命名步骤','Rename step')}">`:escapeHTML(n.name);
  const cls=['flow-node','fd-node','t-'+kind,state.selectedNode===n.id?'sel':'',state.connectFrom===n.id?'connecting':'',status?'s-'+status:'',kind==='preview'?'preview-build':''].filter(Boolean).join(' ');
  const tags=m.tags.map(t=>`<span class="fd-tag${t.warn?' warn':''}${t.mono?' mono':''}" title="${escapeHTML(t.text)}">${escapeHTML(t.text)}</span>`).join('');
  const outs=`<div class="fd-out ok">${lfT('成功','Success')}<span class="fd-port out" data-outlet="success" title="${lfT('拖到下一步','Drag to the next step')}"></span></div>`+(kind==='preview'?'':`<div class="fd-out rj">${lfT('失败打回','Send back on failure')}<span class="fd-port out" data-outlet="reject" title="${lfT('拖到失败时要打回的步骤','Drag to the step to send back to on failure')}"></span></div>`);
  return `<div class="${cls}" data-id="${escapeHTML(n.id)}" style="left:${n.position.x}px;top:${n.position.y}px;--tint:${flowNodeTint(n)}"><span class="fd-port in" title="${lfT('连到这里','Connect here')}"></span><div class="fd-nh"><span class="fd-tile">${tile}</span><div class="fd-nt"><div class="node-title">${title}</div><div class="node-subtitle">${escapeHTML(m.subtitle)}</div></div>${status?`<span class="fd-status s-${escapeHTML(status)}">${statusText(status)||escapeHTML(status)}</span>`:''}${ro?'':`<button type="button" class="fd-more" data-node-menu aria-label="${lfT('更多操作','More actions')}">${flowPalette.icon('more')}</button>`}</div><div class="fd-nbody">${tags}</div><div class="fd-outs">${outs}</div></div>`;
}
function renderCanvas(){
  const nodes=$('#nodes');if(!nodes)return;
  const wf=state.workflow,empty=$('#canvasEmpty');
  flowNodeMetrics.cache?.clear();
  if(!wf){nodes.innerHTML='';if(empty)empty.hidden=false;renderEdges();flowViewport.afterRender();return}
  const steps=wf.nodes||[];
  if(empty)empty.hidden=steps.length>0;
  steps.forEach((node,index)=>{node.position??={x:80+index*320,y:80}});
  spreadCrowdedNodes(wf);
  const ro=flowReadOnly();
  nodes.innerHTML=steps.map(n=>flowNodeHTML(n,state.activeRun,ro)).join('');
  nodes.querySelectorAll('.flow-node').forEach(bindFlowNode);
  bindNodeRename(nodes.querySelector('.fd-rename'));
  renderEdges();
  flowViewport.afterRender();
}
function bindFlowNode(el){
  const n=state.workflow.nodes.find(x=>x.id===el.dataset.id);if(!n)return;
  el.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('.fd-port,.fd-more,input'))return;
    e.stopPropagation();closeNodeMenu();
    if(state.connectFrom&&state.connectFrom!==n.id){completeFlowConnect(n);return}
    const sx=e.clientX,sy=e.clientY,start={x:n.position.x,y:n.position.y},ro=flowReadOnly();
    let moved=false;
    el.setPointerCapture(e.pointerId);
    const move=ev=>{
      if(ro||(!moved&&Math.hypot(ev.clientX-sx,ev.clientY-sy)<4))return;
      if(!moved){flowHistory.record();moved=true;el.classList.add('dragging')}
      const z=flowViewport.zoom;
      n.position={x:Math.round((start.x+(ev.clientX-sx)/z)/10)*10,y:Math.round((start.y+(ev.clientY-sy)/z)/10)*10};
      el.style.left=n.position.x+'px';el.style.top=n.position.y+'px';
      scheduleFlowEdges();
    };
    const up=()=>{
      el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',up);el.removeEventListener('pointercancel',up);
      el.classList.remove('dragging');
      if(moved){renderEdges();dirty()}else openNodeDrawer(n.id);
    };
    el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up);
  });
  el.addEventListener('dblclick',e=>{if(!e.target.closest('input'))openNodeDrawer(n.id)});
  el.querySelector('[data-node-menu]')?.addEventListener('click',e=>{e.stopPropagation();openNodeMenu(n.id,e.currentTarget)});
  el.querySelectorAll('.fd-port.out').forEach(port=>port.addEventListener('pointerdown',e=>startFlowConnect(e,n,port.dataset.outlet)));
  el.querySelector('.fd-port.in')?.addEventListener('pointerdown',e=>{if(state.connectFrom&&state.connectFrom!==n.id){e.stopPropagation();completeFlowConnect(n)}});
}
function startNodeRename(id){
  if(flowReadOnly()||!state.workflow?.nodes.some(n=>n.id===id))return;
  state.renamingNode=id;renderCanvas();
}
function bindNodeRename(input){
  if(!input)return;
  const id=state.renamingNode;
  input.focus();input.select();
  const done=commit=>{
    if(state.renamingNode!==id)return;
    state.renamingNode=null;
    const n=state.workflow?.nodes.find(x=>x.id===id),name=input.value.trim();
    if(commit&&n&&name&&name!==n.name){flowHistory.record();n.name=name;dirty()}
    renderCanvas();if(state.selectedNode===id)renderProperties();
  };
  input.addEventListener('keydown',e=>{e.stopPropagation();if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter'){e.preventDefault();done(true)}else if(e.key==='Escape'){e.preventDefault();done(false)}});
  input.addEventListener('blur',()=>done(true));
  input.addEventListener('pointerdown',e=>e.stopPropagation());
}

function flowGateConnections(gate,nodes=state.workflow?.nodes||[],edges=state.workflow?.edges||[]){
  const nodeLabel=id=>nodes.find(node=>node.id===id)?.name||id;
  const connectionNames=(connections,key)=>connections.map(edge=>nodeLabel(edge[key])+(edge.condition?lfT('（有条件）',' (conditional)'):'')).join(lfT('、',', '));
  const upstream=connectionNames(edges.filter(edge=>edge.target===gate.id),'source');
  const downstream=connectionNames(edges.filter(edge=>edge.source===gate.id),'target');
  const connections=[
    [lfT('上游连接','Incoming connections'),upstream||lfT('无 · 门禁作为入口启动','None · this gate starts as an entry')],
    [lfT('确认后继续','Continues on approval'),downstream||lfT('无后续连线','No outgoing connections')]
  ];
  if(gate.rejectTo)connections.push([lfT('打回步骤','Sends back to'),nodeLabel(gate.rejectTo)]);
  return connections;
}
function flowGateConnectionList(connections){
  return `<dl class="flow-gate-connections">${connections.map(([label,value])=>`<div><dt>${escapeHTML(label)}</dt><dd>${escapeHTML(value)}</dd></div>`).join('')}</dl>`;
}
function flowDiagnostics(){
  if(!state.workflow)return [];
  const nodes=state.workflow.nodes||[],edges=state.workflow.edges||[],incoming=new Map(nodes.map(n=>[n.id,0])),items=[];edges.forEach(e=>incoming.has(e.target)&&incoming.set(e.target,incoming.get(e.target)+1));
  const starts=nodes.filter(n=>incoming.get(n.id)===0);
  const entryNames=starts.map(workflowStepLabel).join(lfT('、',', '));
  const entryDetail=!nodes.length?lfT('至少添加一个节点','Add at least one step')
    :!starts.length?lfT('没有可启动的入口，请检查循环连接','No entry found. Check for circular dependencies.')
    :starts.length===1?lfT(`从「${entryNames}」开始`,`Starts with ${entryNames}`)
    :lfT(`流程从 ${entryNames} 并行启动，共 ${starts.length} 个入口。`,`Starts in parallel from ${entryNames} (${starts.length} entries).`);
  items.push({level:!starts.length?'error':starts.length===1?'ok':'warn',title:lfT('流程入口','Workflow entry'),detail:entryDetail});
  const autoSandbox=state.workflow.autoSelectSandbox,sandboxID=state.workflow.sandboxProfileId;
  items.push({level:autoSandbox||state.data.sandboxes?.some(s=>s.id===sandboxID)?'ok':'error',title:lfT('运行沙箱','Run sandbox'),detail:autoSandbox?lfT('运行时按项目和任务选择沙箱','Chosen at run time by project and task'):sandboxID?lfT(`整条流程使用 ${sandboxID}`,`The whole LOOP uses ${sandboxID}`):lfT('尚未选择运行沙箱','No run sandbox selected')});
  for(const gate of nodes.filter(node=>node.type==='approval')){
    const connected=edges.some(edge=>edge.target===gate.id||edge.source===gate.id);
    items.push({level:connected?'ok':'warn',title:workflowStepLabel(gate),nodeId:gate.id,connections:flowGateConnections(gate,nodes,edges),
      detail:connected?'':lfT('此门禁独立启动。若要把关某一步，请把它接入对应前后步骤。','This gate starts independently. Connect it to the steps it should control.')});
  }
  nodes.forEach(n=>{if(isPreviewBuildNode(n.id)){const inDeg=edges.filter(e=>e.target===n.id).length;items.push({level:inDeg?'ok':'warn',title:n.name,detail:inDeg?lfT(`插在流程中间：${workflowPreviewModel(state.workflow)} 构建静态站点，运行成功后归档预览`,`Runs mid-flow: ${workflowPreviewModel(state.workflow)} builds the static site, and the preview is archived once the run succeeds`):lfT('还没有前序依赖，会作为流程入口直接运行；请从上游节点连线到此','No upstream dependency yet, so this step runs as an entry. Connect an upstream step to it.')});return}if(n.type==='agent'){const missing=[];const agent=workflowAgent(n.agentId);const generic=catalogGeneric(state.workflow);if(!n.agentId)missing.push(lfT('角色','Role'));else if(!agent)missing.push(generic?lfT('通用模板角色未加载','Starter template role not loaded'):lfT('角色不属于当前项目或未共享','Role is not in this project or not shared'));else if(!generic&&!(agent.executorId||n.executorId))missing.push(lfT('角色未选模型','Role has no model selected'));if(!(n.artifactOutputs||[]).length&&!(agent?.artifactOutputs||[]).length)missing.push(lfT('角色产物契约','Role artifact contract'));items.push({level:missing.length?'warn':'ok',title:n.name,detail:missing.length?lfT(`尚未配置：${missing.join('、')}`,`Not configured: ${missing.join(', ')}`):generic?lfT('已绑定通用模板角色；任务书与门禁在角色定义中','Starter template role bound; the brief and gates are defined on the role'):lfT('已绑定角色；任务书与门禁在角色定义中','Role bound; the brief and gates are defined on the role')})}if(n.type==='sop'){const missing=[];const wf=sopWorkflowChoices(state.workflow.id).find(w=>w.id===n.sopWorkflowId)||(state.data.workflows||[]).find(w=>w.id===n.sopWorkflowId);if(!n.sopWorkflowId)missing.push(lfT('要跑的 LOOP','LOOP to run'));else if(!wf)missing.push(lfT('引用的 LOOP 不存在','Referenced LOOP does not exist'));if(n.sopWorkflowId===state.workflow.id)missing.push(lfT('不能引用自己','Cannot reference itself'));items.push({level:missing.length?'error':'ok',title:n.name,detail:missing.length?lfT(`尚未配置：${missing.join('、')}`,`Not configured: ${missing.join(', ')}`):lfT(`引用「${wf.name}」，产物交给下一步`,`References "${wf.name}"; artifacts pass to the next step`)})}if(n.rejectTo&&!nodes.some(x=>x.id===n.rejectTo))items.push({level:'error',title:n.name,detail:lfT('失败打回目标不存在','The failure send-back target does not exist')});else if(n.rejectTo&&!flowRejectTargetOK(n.id,n.rejectTo))items.push({level:'error',title:n.name,detail:n.rejectTo===n.id?lfT('不能打回到自己','A step cannot send back to itself'):lfT(`失败只能打回到上游节点，「${nodes.find(x=>x.id===n.rejectTo)?.name||n.rejectTo}」不在它的上游`,`Failures can only be sent back to an upstream step; "${nodes.find(x=>x.id===n.rejectTo)?.name||n.rejectTo}" is not upstream of it`)})});
  nodes.forEach(n=>{if((incoming.get(n.id)||0)>1&&(!n.joinRule||n.joinRule==='all_success')&&flowHasConditionalAncestor(n.id,edges))items.push({level:'warn',title:n.name,detail:lfT('此节点汇合条件分支；全部上游成功规则会在上游跳过时跳过本节点。','This step joins conditional branches. With the all-upstream-succeeded rule, it is skipped whenever an upstream step is skipped.')})});
  return items;
}
function setFlowView(mode){
  $$('.canvas-view-toggle button').forEach(b=>b.classList.toggle('active',b.dataset.flowView===mode));
  const checking=mode==='check',panel=$('#flowCheckPanel');
  $('#canvas').hidden=checking;
  panel.hidden=!checking;
  $('#flowStageWrap')?.classList.toggle('check-mode',checking);
  if(!checking){
    flowViewport.afterRender();
    if($('#flowStageWrap')?.classList.contains('ai-open'))flowViewport.fitAfterDrawerChange();
    return;
  }
  panel.innerHTML=`<div class="page-heading flow-check-heading"><div><h1>${lfT('配置检查','Configuration check')}</h1><p>${lfT('分别核对当前责任人的运行条件和画布节点的连接。','Review execution requirements for the current user and how the canvas steps connect.')}</p></div></div><section class="flow-check-run" aria-live="polite" data-workflow-readiness></section><h2 class="flow-check-label">${lfT('画布结构','Canvas structure')}</h2><div class="flow-check-grid">${flowDiagnostics().map(x=>`<div class="flow-check-item ${x.level}"><b>${escapeHTML(x.title)}</b>${x.detail?`<p>${escapeHTML(x.detail)}</p>`:''}${x.connections?flowGateConnectionList(x.connections):''}${x.nodeId?`<button type="button" class="button ghost small" data-check-node="${escapeHTML(x.nodeId)}">${lfT('在画布中定位','Locate on canvas')}</button>`:''}</div>`).join('')}</div>`;
  panel.querySelectorAll('[data-check-node]').forEach(button=>button.onclick=()=>{
    const id=button.dataset.checkNode;
    openNodeDrawer(id);
    setFlowView('canvas');
    requestAnimationFrame(()=>flowViewport.focusNode(id,{smooth:true}));
  });
  const wf=state.workflow;
  if(wf){
    renderWorkflowStartPreflight(panel.querySelector('[data-workflow-readiness]'),wf,{
      draft:!flowReadOnly(wf)&&(state.workflowDirty||!wf.revision)
    });
  }
}
function setThemePreference(preference){if(!['light','dark','system'].includes(preference))return;try{localStorage.setItem(THEME_KEY,preference)}catch{}applyTheme(preference)}
// The profile card is visibility:hidden while closed, so callers re-run this with snap when it opens.
function renderThemeSegment({snap=false}={}){const preference=typeof activeThemePreference==='string'?activeThemePreference:readThemePreference();document.querySelectorAll('.upp-theme-seg').forEach(seg=>{seg.querySelectorAll('[data-theme-pref]').forEach(button=>{const on=button.dataset.themePref===preference;button.classList.toggle('active',on);if(button.getAttribute('aria-checked')!==String(on))button.setAttribute('aria-checked',String(on));button.tabIndex=on?0:-1});const tabs=window.AgentFlowSlidingTabs;if(!tabs)return;const indicator=seg.querySelector(':scope > [data-sliding-indicator]');if(snap&&indicator)indicator.style.transition='none';tabs.mount(seg,{activeSelector:'.active',auto:true,compact:true,cacheKey:'upp-theme-seg'}).refresh();if(snap&&indicator){indicator.getBoundingClientRect();requestAnimationFrame(()=>{indicator.style.transition=''})}})}
function renderThemeToggle(){renderThemeSegment();const light=document.documentElement.dataset.theme==='light',button=$('#themeToggle');if(!button)return;window.AgentFlowHarnessIcons?.render(button.querySelector('span'),light?'moon':'sun');button.querySelector('b').textContent=light?lfT('深色','Dark'):lfT('亮色','Light');button.title=light?lfT('切换到深色主题','Switch to dark theme'):lfT('切换到亮色主题','Switch to light theme')}
function toggleTheme(){const theme=document.documentElement.dataset.theme==='light'?'dark':'light';try{localStorage.setItem(THEME_KEY,theme)}catch{}applyTheme(theme)}
function statusText(s){return ({pending:lfT('待执行','Pending'),running:lfT('运行中','Running'),succeeded:lfT('已完成','Completed'),skipped:lfT('已跳过','Skipped'),failed:lfT('失败','Failed'),waiting_approval:lfT('待确认','Needs review'),cancelled:lfT('已取消','Cancelled')}[s]||'')}
function canvasPoint(e){return flowViewport.toWorld(e.clientX,e.clientY)}
function flowReaches(from,to){
  const seen=new Set([from]),queue=[from];
  while(queue.length){const cur=queue.shift();if(cur===to)return true;for(const e of state.workflow.edges)if(e.source===cur&&!seen.has(e.target)){seen.add(e.target);queue.push(e.target)}}
  return false;
}
// Rework goes back along the success path: a node may only reject to a strict
// ancestor. The server enforces the same rule when the LOOP is saved.
function flowRejectTargetOK(nodeId,targetId){return !!targetId&&targetId!==nodeId&&flowReaches(targetId,nodeId)}
function flowRejectTargets(n){return (state.workflow?.nodes||[]).filter(x=>flowRejectTargetOK(n.id,x.id))}
function flowConnectCheck(src,tgt,outlet){
  if(!tgt||tgt.id===src.id)return {ok:false,why:outlet==='reject'?lfT('不能打回到自己','A step cannot send back to itself'):lfT('不能连到自己','A step cannot connect to itself')};
  if(outlet==='reject')return isPreviewBuildNode(src.id)?{ok:false,why:lfT('预览构建节点没有失败出口','The preview build step has no failure outlet')}:flowRejectTargetOK(src.id,tgt.id)?{ok:true}:{ok:false,why:lfT('失败只能打回到上游节点','Failures can only be sent back to an upstream step')};
  if(state.workflow.edges.some(e=>e.source===src.id&&e.target===tgt.id))return {ok:false,why:lfT('依赖已经存在','This dependency already exists')};
  if(flowReaches(tgt.id,src.id))return {ok:false,why:lfT('会形成循环依赖；返工请用「失败打回」','This would create a circular dependency. Use "Send back on failure" for rework.')};
  return {ok:true};
}
function startFlowConnect(e,src,outlet){
  e.stopPropagation();e.preventDefault();closeNodeMenu();
  if(flowReadOnly()){toast(flowReadOnlyReason());return}
  const port=e.currentTarget,sx=e.clientX,sy=e.clientY;
  port.setPointerCapture(e.pointerId);
  state.connectFrom=src.id;state.connectOutlet=outlet;state.connectCursor=canvasPoint(e);
  port.closest('.flow-node')?.classList.add('connecting');
  let moved=false,hover=null;
  const clearMarks=()=>$$('#nodes .drop-ok,#nodes .drop-bad').forEach(x=>x.classList.remove('drop-ok','drop-bad'));
  const move=ev=>{
    if(Math.hypot(ev.clientX-sx,ev.clientY-sy)>4)moved=true;
    state.connectCursor=canvasPoint(ev);
    const hit=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('#nodes .flow-node');
    clearMarks();hover=null;
    if(hit&&hit.dataset.id!==src.id){
      hover=state.workflow.nodes.find(x=>x.id===hit.dataset.id)||null;
      if(hover){hit.classList.add(flowConnectCheck(src,hover,outlet).ok?'drop-ok':'drop-bad');state.connectCursor=flowPortPoint(hover,'in')}
    }
    scheduleFlowEdges();
  };
  const up=()=>{
    port.removeEventListener('pointermove',move);port.removeEventListener('pointerup',up);port.removeEventListener('pointercancel',up);
    clearMarks();
    if(!moved){state.connectCursor=null;renderEdges();flowToast(outlet==='reject'?lfT('点一下失败时要打回的步骤，Esc 取消','Click the step to send back to on failure. Esc to cancel'):lfT('点一下下一步，Esc 取消','Click the next step. Esc to cancel'));return}
    if(hover)completeFlowConnect(hover);else cancelFlowConnect();
  };
  port.addEventListener('pointermove',move);port.addEventListener('pointerup',up);port.addEventListener('pointercancel',up);
}
function completeFlowConnect(target){
  const src=state.workflow?.nodes.find(x=>x.id===state.connectFrom),outlet=state.connectOutlet||'success';
  state.connectFrom=null;state.connectCursor=null;state.connectOutlet=null;
  if(!src){renderCanvas();return false}
  const check=flowConnectCheck(src,target,outlet);
  if(!check.ok){toast(check.why);renderCanvas();return false}
  if(outlet!=='reject')return connect(src.id,target.id);
  const prev=state.workflow.nodes.find(x=>x.id===src.rejectTo);
  if(!setRejectTo(src.id,target.id)){renderCanvas();return false}
  flowToast(prev&&prev.id!==target.id?lfT(`「${src.name}」的打回目标已从「${prev.name}」改为「${target.name}」`,`"${src.name}" now sends back to "${target.name}" instead of "${prev.name}"`):lfT(`「${src.name}」失败时打回到「${target.name}」`,`"${src.name}" sends back to "${target.name}" on failure`),{undo:true});
  return true;
}
function cancelFlowConnect(){
  if(!state.connectFrom&&!state.connectCursor)return false;
  state.connectFrom=null;state.connectCursor=null;state.connectOutlet=null;
  renderCanvas();return true;
}
function connect(source,target){
  if(source===target)return false;
  if(state.workflow.edges.some(e=>e.source===source&&e.target===target)){toast(lfT('依赖已经存在','This dependency already exists'));renderCanvas();return false}
  if(flowReaches(target,source)){toast(lfT('不能形成循环依赖；返工请使用「失败打回」','This would create a circular dependency. Use "Send back on failure" for rework.'));renderCanvas();return false}
  flowHistory.record();
  state.workflow.edges.push({id:uid('edge'),source,target,when:'success'});
  dirty();renderCanvas();renderProperties();
  const a=state.workflow.nodes.find(n=>n.id===source),b=state.workflow.nodes.find(n=>n.id===target);
  flowToast(lfT(`已连接「${a?.name||source}」→「${b?.name||target}」`,`Connected "${a?.name||source}" → "${b?.name||target}"`),{undo:true});
  return true;
}
// Sets the single reject route of a node; an empty target clears it.
function setRejectTo(nodeId,targetId){
  const wf=state.workflow,n=wf?.nodes.find(x=>x.id===nodeId);
  if(!n)return false;
  targetId=targetId||'';
  if(targetId&&isPreviewBuildNode(nodeId)){toast(lfT('预览构建节点没有失败出口','The preview build step has no failure outlet'));return false}
  if(targetId===nodeId){toast(lfT('不能打回到自己','A step cannot send back to itself'));return false}
  if(targetId&&!wf.nodes.some(x=>x.id===targetId))return false;
  if(targetId&&!flowRejectTargetOK(nodeId,targetId)){toast(lfT('失败只能打回到上游节点','Failures can only be sent back to an upstream step'));return false}
  const onFailure=targetId?'reject':'fail';
  if((n.rejectTo||'')===targetId&&n.onFailure===onFailure)return true;
  flowHistory.record();
  n.rejectTo=targetId;n.onFailure=onFailure;
  dirty();renderCanvas();renderProperties();
  return true;
}
// Node size and outlet offsets, measured once per renderCanvas so dragging
// and panning never force a layout per pointermove.
function flowNodeMetrics(id){
  const cache=flowNodeMetrics.cache||(flowNodeMetrics.cache=new Map());
  let m=cache.get(id);if(m)return m;
  const el=flowNodeEl(id);if(!el||!el.offsetWidth)return null;
  const row=sel=>{const r=el.querySelector(sel);return r?r.offsetTop+r.offsetHeight/2:el.offsetHeight/2};
  m={w:el.offsetWidth,h:el.offsetHeight,ok:row('.fd-out.ok'),rj:row('.fd-out.rj')};
  cache.set(id,m);return m;
}
function nodeBox(n){
  const m=flowNodeMetrics(n.id),w=m?.w||244,h=m?.h||132;
  return {x:n.position.x,y:n.position.y,w,h,cx:n.position.x+w/2,cy:n.position.y+h/2,right:n.position.x+w,left:n.position.x,top:n.position.y,bottom:n.position.y+h};
}
function flowPortPoint(n,kind){
  const m=flowNodeMetrics(n.id),p=n.position;
  if(!m||kind==='in')return {x:p.x,y:p.y+27};
  return {x:p.x+m.w,y:p.y+(kind==='reject'?m.rj:m.ok)};
}
function scheduleFlowEdges(){
  if(scheduleFlowEdges.raf)return;
  scheduleFlowEdges.raf=requestAnimationFrame(()=>{scheduleFlowEdges.raf=0;renderEdges()});
}
function flowCurve(a,b){const dx=Math.max(50,Math.abs(b.x-a.x)*.45);return `M ${a.x} ${a.y} C ${a.x+dx} ${a.y}, ${b.x-dx} ${b.y}, ${b.x} ${b.y}`}
// Reject routes usually point back upstream; loop them under both nodes.
function flowRejectPath(src,tgt){
  const a=flowPortPoint(src,'reject'),b=flowPortPoint(tgt,'in');
  if(b.x>a.x+60)return {d:flowCurve(a,b),mx:(a.x+b.x)/2,my:(a.y+b.y)/2};
  const y=Math.max(nodeBox(src).bottom,nodeBox(tgt).bottom)+46;
  return {d:`M ${a.x} ${a.y} C ${a.x+44} ${a.y}, ${a.x+44} ${y}, ${a.x} ${y} L ${b.x} ${y} C ${b.x-44} ${y}, ${b.x-44} ${b.y}, ${b.x} ${b.y}`,mx:(a.x+b.x)/2,my:y};
}
async function deleteEdgeById(id,source,index){
  const outgoing=state.workflow?.edges.filter(x=>x.source===source)||[];
  const edge=outgoing[Number(index)]||outgoing.find(x=>x.id===id);
  if(!edge)return;
  if(flowReadOnly())return toast(flowReadOnlyReason());
  flowHistory.record();
  state.workflow.edges=state.workflow.edges.filter(x=>x!==edge);
  clearInvalidDefaultTargets(state.workflow);
  dirty();renderCanvas();renderProperties();flowToast(lfT('已删除连线','Connection deleted'),{undo:true});
}
async function deleteRejectEdgeByNodeId(nodeId){
  const node=state.workflow?.nodes.find(n=>n.id===nodeId);
  if(!node||!node.rejectTo)return;
  if(flowReadOnly())return toast(flowReadOnlyReason());
  if(setRejectTo(nodeId,''))flowToast(lfT('已取消失败打回','Failure send-back removed'),{undo:true});
}
function renderEdges(){
  const svg=$('#edges');if(!svg)return;
  const wf=state.workflow,del=(x,y)=>`<g class="fd-e-del" transform="translate(${x} ${y})"><circle r="9"/><path d="M -3 -3 L 3 3 M 3 -3 L -3 3"/></g>`;
  let html='<defs><marker id="fdArrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="fd-arrow" d="M1 1.5 8.5 5 1 8.5"/></marker><marker id="fdArrowHover" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="fd-arrow hover" d="M1 1.5 8.5 5 1 8.5"/></marker><marker id="fdArrowReject" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path class="fd-arrow rj" d="M1 1.5 8.5 5 1 8.5"/></marker></defs>';
  if(wf){
    const byId=new Map(wf.nodes.map(n=>[n.id,n]));
    wf.edges.forEach((e,edgeIndex)=>{
      const a=byId.get(e.source),b=byId.get(e.target);if(!a||!b)return;
      const p=flowPortPoint(a,'success'),q=flowPortPoint(b,'in'),d=flowCurve(p,q);
      const label=a.defaultTarget===e.target?lfT('默认','Default'):e.condition?.type==='route'?`route: ${(e.condition.values||[]).join(', ')}`:e.condition?.type==='artifact'?`${e.condition.artifact}${e.condition.pointer||''} = ${JSON.stringify(e.condition.equals)}`:'';
      const mx=(p.x+q.x)/2,my=(p.y+q.y)/2;
      html+=`<g class="fd-e" data-edge="${escapeHTML(e.id)}" data-edge-index="${wf.edges.slice(0,edgeIndex).filter(x=>x.source===e.source).length}" data-edge-source="${escapeHTML(e.source)}"><path class="fd-e-hit" d="${d}"/><path class="edge fd-e-path" d="${d}"/>${label?`<g class="fd-e-label" transform="translate(${mx} ${my})"><rect x="-65" y="-10" width="130" height="20" rx="10"/><text text-anchor="middle" y="3.5">${escapeHTML(label.length>24?label.slice(0,24)+'…':label)}</text></g>`:''}${del(mx+75,my)}<title>${escapeHTML(a.name)} → ${escapeHTML(b.name)} · ${lfT('点击配置条件','Click to set a condition')}</title></g>`;
    });
    wf.nodes.forEach(n=>{
      const t=n.rejectTo&&byId.get(n.rejectTo);if(!t)return;
      const {d,mx,my}=flowRejectPath(n,t);
      html+=`<g class="fd-e rj" data-reject-from="${escapeHTML(n.id)}"><path class="fd-e-hit" d="${d}"/><path class="edge fd-e-path reject-edge" d="${d}"/><g class="fd-e-label" transform="translate(${mx} ${my})"><rect x="-30" y="-10" width="60" height="20" rx="10"/><text text-anchor="middle" y="3.5">${lfT('失败打回','Send back')}</text></g>${del(mx+42,my)}<title>${escapeHTML(lfT(`${n.name} 失败打回到 ${t.name} · 点击取消`,`${n.name} sends back to ${t.name} on failure · click to remove`))}</title></g>`;
    });
    const src=state.connectFrom&&byId.get(state.connectFrom);
    if(src&&state.connectCursor){
      const reject=state.connectOutlet==='reject';
      html+=`<path class="fd-e-temp${reject?' rj':''}" d="${flowCurve(flowPortPoint(src,reject?'reject':'success'),state.connectCursor)}"/>`;
    }
  }
  svg.innerHTML=html;
  if(svg.dataset.bound)return;
  svg.dataset.bound='1';
  const edgeAt=e=>state.workflow&&!flowReadOnly()?e.target.closest?.('.fd-e'):null;
  svg.addEventListener('pointerdown',e=>{if(edgeAt(e))e.stopPropagation()});
  svg.addEventListener('click',e=>{
    const g=edgeAt(e);if(!g)return;
    e.stopPropagation();
    if(state.connectFrom)return;
    if(g.dataset.edgeSource){if(e.target.closest('.fd-e-del'))deleteEdgeById(g.dataset.edge,g.dataset.edgeSource,g.dataset.edgeIndex);else openNodeDrawer(g.dataset.edgeSource)}else deleteRejectEdgeByNodeId(g.dataset.rejectFrom);
  });
}

function openNodeMenu(id,anchor){
  closeNodeMenu();
  const wrap=$('#flowStageWrap');if(!wrap||flowReadOnly())return;
  const menu=document.createElement('div'),ic=name=>flowPalette.icon(name,15);
  menu.className='fd-menu';menu.id='flowNodeMenu';menu.setAttribute('role','menu');menu.dataset.node=id;
  menu.innerHTML=`<button type="button" role="menuitem" data-a="edit">${ic('pencil')}${lfT('编辑属性','Edit properties')}</button><button type="button" role="menuitem" data-a="rename">${ic('type')}${lfT('重命名','Rename')}<kbd>F2</kbd></button><button type="button" role="menuitem" data-a="dup" ${isPreviewBuildNode(id)?'disabled':''}>${ic('copy')}${lfT('复制','Copy')}<kbd>⌘D</kbd></button><hr><button type="button" role="menuitem" data-a="del" class="danger">${ic('trash')}${lfT('删除','Delete')}<kbd>Del</kbd></button>`;
  const r=anchor.getBoundingClientRect(),wr=wrap.getBoundingClientRect();
  menu.style.left=Math.max(8,r.right-wr.left-180)+'px';menu.style.top=(r.bottom-wr.top+6)+'px';
  wrap.appendChild(menu);
  menu.addEventListener('pointerdown',e=>e.stopPropagation());
  menu.addEventListener('click',e=>{
    const b=e.target.closest('button[data-a]');if(!b||b.disabled)return;
    closeNodeMenu();
    ({edit:()=>openNodeDrawer(id),rename:()=>startNodeRename(id),dup:()=>duplicateNode(id),del:()=>removeNode(id)})[b.dataset.a]();
  });
}
function closeNodeMenu(){const menu=$('#flowNodeMenu');if(!menu)return false;menu.remove();return true}
function flowToast(message,opts={}){
  const box=$('#flowToast');
  if(!box||!$('#flowView')?.classList.contains('active')){toast(message);return}
  $('#flowToastMsg').textContent=message;
  const withUndo=!!opts.undo&&flowHistory.canUndo(),at=flowHistory.current();
  box.classList.toggle('noact',!withUndo);
  $('#flowToastAction').onclick=()=>{box.classList.remove('on');if(flowHistory.current()!==at)return flowToast(lfT('之后又有修改，请用工具条或 ⌘Z 撤销','There are newer changes. Use the toolbar or ⌘Z to undo'));if(flowHistory.undo())flowToast(lfT('已撤销','Undone'))};
  box.classList.add('on');
  clearTimeout(flowToast.timer);flowToast.timer=setTimeout(()=>box.classList.remove('on'),withUndo?4200:2400);
}
function openNodeDrawer(id){
  if(!state.workflow?.nodes.some(n=>n.id===id))return;
  if($('#aiOrchestrator')?.hidden===false)setAIOrchestratorOpen(false);
  if(state.selectedNode!==id)state.flowWantReject=null;
  state.selectedNode=id;renderCanvas();renderProperties();
}
function closeNodeDrawer(){
  if(!state.selectedNode)return false;
  state.selectedNode=null;state.flowWantReject=null;renderCanvas();renderProperties();
  return true;
}
// Keeps the stage wrapper's drawer flag in sync with the inspector and the AI panel.
function syncFlowDrawerLayout(){
  const wrap=$('#flowStageWrap');if(!wrap)return;
  const ai=!$('#aiOrchestrator')?.hidden,props=$('#properties')?.classList.contains('open');
  const had=wrap.classList.contains('has-drawer'),has=!!(ai||props);
  wrap.classList.toggle('has-drawer',has);wrap.classList.toggle('ai-open',ai);
  if(had!==has){flowViewport.layoutTight();flowViewport.renderMinimap()}
}
function setFlowDrawer(open,nodeId){
  const host=$('#properties');if(!host)return;
  const was=host.classList.contains('open');
  host.classList.toggle('open',open);
  syncFlowDrawerLayout();
  if(open&&(!was||host.dataset.node!==nodeId))setTimeout(()=>flowViewport.reveal(nodeId),260);
  host.dataset.node=open?nodeId:'';
}
function bindFlowDesigner(){
  if(bindFlowDesigner.done)return;bindFlowDesigner.done=true;
  flowViewport.bind({onBlankClick:()=>{closeNodeMenu();if(!cancelFlowConnect())closeNodeDrawer()}});
  flowPalette.bind();
  $('#canvasUndo')?.addEventListener('click',()=>{if(flowHistory.undo())flowToast(lfT('已撤销','Undone'))});
  $('#canvasRedo')?.addEventListener('click',()=>{if(flowHistory.redo())flowToast(lfT('已重做','Redone'))});
  $('#canvasArrange')?.addEventListener('click',arrange);
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('#flowNodeMenu,[data-node-menu]'))closeNodeMenu()});
  document.addEventListener('keydown',e=>{
    if(!$('#flowView')?.classList.contains('active')||e.defaultPrevented)return;
    const mod=e.metaKey||e.ctrlKey,key=(e.key||'').toLowerCase(),blocked=!!$('.modal.open, dialog:modal')||$('#commandPalette')?.hidden===false;
    if(mod&&key==='s'){e.preventDefault();if(!blocked&&!$('#saveWorkflow')?.disabled)saveWorkflow().catch(()=>{});return}
    if(blocked||e.target.closest?.('input,textarea,select,[contenteditable="true"],[contenteditable=""]'))return;
    if(mod&&key==='z'){e.preventDefault();if(e.shiftKey?flowHistory.redo():flowHistory.undo())flowToast(e.shiftKey?lfT('已重做','Redone'):lfT('已撤销','Undone'));return}
    if(mod&&key==='y'){e.preventDefault();if(flowHistory.redo())flowToast(lfT('已重做','Redone'));return}
    if(mod&&(key==='='||key==='+')){e.preventDefault();flowViewport.zoomBy(1.2);return}
    if(mod&&key==='-'){e.preventDefault();flowViewport.zoomBy(1/1.2);return}
    const id=state.selectedNode;
    if(!id||flowReadOnly())return;
    if(mod&&key==='d'){e.preventDefault();duplicateNode(id)}
    else if(!mod&&(e.key==='Delete'||(e.key==='Backspace'&&!e.target.closest?.('#properties,#aiOrchestrator,#flowSwitchPop,#flowSettingsPanel')))){e.preventDefault();removeNode(id)}
    else if(e.key==='F2'){e.preventDefault();startNodeRename(id)}
  });
}
// Escape order inside the designer: switcher > connecting > node menu > drawer.
function flowDesignerEscape(e){
  if(flowPalette.closeSwitcher())return true;
  if(cancelFlowConnect())return true;
  if(closeNodeMenu())return true;
  if(!$('#flowView')?.classList.contains('active'))return false;
  if(e?.target?.closest?.('#properties input,#properties textarea,#properties select')){e.target.blur();return true}
  return false;
}
function ensureNodeDefaults(n){
  n.onFailure=n.onFailure||(n.rejectTo?'reject':'fail');
  n.retryStrategy=n.retryStrategy||'targeted_fix';
  n.carryOver=n.carryOver||['failed_checks','last_error','upstream_artifacts'];
}
function artifactRowsHTML(n){
  return (n.artifactOutputs||[]).map((a,i)=>`<article class="artifact-card" data-artifact-row="${i}">
      <header><input data-ak="name" value="${escapeHTML(a.name||'')}" placeholder="${lfT('产物名称，如 checkers-report','Artifact name, e.g. checkers-report')}"><button type="button" data-remove-artifact="${i}" title="${lfT('删除产物','Delete artifact')}" aria-label="${lfT('删除产物','Delete artifact')}">${flowPalette.icon('x',12)}</button></header>
      <label>${lfT('写入路径','Write path')}</label>
      <input data-ak="path" value="${escapeHTML(a.path||'')}" placeholder="${lfT('相对路径，如 checkers-report.md','Relative path, e.g. checkers-report.md')}">
      <footer><select data-ak="mediaType"><option value="application/json" ${a.mediaType==='application/json'?'selected':''}>JSON</option><option value="text/markdown" ${a.mediaType!=='application/json'?'selected':''}>Markdown</option></select>
        <label class="toggle-mini"><input type="checkbox" data-ak="required" ${a.required?'checked':''}> ${lfT('必需','Required')}</label></footer>
    </article>`).join('')||`<p class="empty-inline">${lfT('还没有产物。点下面添加一项即可。','No artifacts yet. Click below to add one.')}</p>`;
}
function bindArtifactRows(host,n){
  const box=host.querySelector('#artifactContractRows');if(!box)return;
  box.querySelectorAll('[data-artifact-row]').forEach(row=>row.querySelectorAll('[data-ak]').forEach(el=>el.oninput=()=>{const value=el.dataset.ak==='required'?el.checked:el.value;n.artifactOutputs[Number(row.dataset.artifactRow)][el.dataset.ak]=value;dirty()}));
  box.querySelectorAll('[data-remove-artifact]').forEach(el=>el.onclick=()=>{
    n.artifactOutputs.splice(Number(el.dataset.removeArtifact),1);
    box.innerHTML=artifactRowsHTML(n);bindArtifactRows(host,n);dirty();
  });
}
function listEditorHTML(items, placeholder){
  const rows=(items&&items.length?items:['']).map((v,i)=>`<div class="list-edit-row" data-i="${i}"><textarea rows="2" placeholder="${escapeHTML(placeholder)}">${escapeHTML(v||'')}</textarea><button type="button" data-list-del="${i}" title="${lfT('删除','Delete')}">×</button></div>`).join('');
  return `<div class="list-edit">${rows}</div>`;
}
function bindListEditor(host, selector, getItems, setItems, placeholder){
  const root=host.querySelector(selector);if(!root)return;
  const box=root.querySelector('.list-edit');if(!box)return;
  const read=()=>[...box.querySelectorAll('textarea')].map(el=>el.value);
  const persist=()=>{setItems(read().map(v=>v.trim()).filter(Boolean));dirty()};
  const remount=items=>{root.querySelector('.list-edit').outerHTML=listEditorHTML(items,placeholder);bindListEditor(host,selector,getItems,setItems,placeholder)};
  box.querySelectorAll('textarea').forEach(el=>el.oninput=persist);
  box.querySelectorAll('[data-list-del]').forEach(btn=>btn.onclick=()=>{const next=read();next.splice(Number(btn.dataset.listDel),1);setItems(next.map(v=>v.trim()).filter(Boolean));dirty();remount(next.length?next:[''])});
  const add=root.querySelector('[data-list-add]');
  if(add)add.onclick=()=>remount(read().concat(['']));
}
function ensureAgentDraft(a){
  if(!state.agentDraft||state.agentDraft.id!==a.id)state.agentDraft=JSON.parse(JSON.stringify(a||{}));
  state.agentDraft.prompt=state.agentDraft.prompt||'';
  state.agentDraft.artifactOutputs=state.agentDraft.artifactOutputs||[];
  state.agentDraft.verification=(state.agentDraft.verification||[]).filter(x=>x.mode!=='manual'&&x.mode!=='submit');
  state.agentDraft.loop=state.agentDraft.loop||{enabled:false,maxIterations:3,onExhausted:'fail'};
  state.agentDraft.interventions=state.agentDraft.interventions||[];
  state.agentDraft.hooks=state.agentDraft.hooks||[];
  return state.agentDraft;
}
function agentListEditorHTML(items,placeholder){
  const rows=(items&&items.length?items:['']).map((v,i)=>`<div class="as-list-row" data-i="${i}"><span class="as-list-idx">${i+1}</span><textarea rows="2" placeholder="${escapeHTML(placeholder)}">${escapeHTML(v||'')}</textarea><button type="button" data-list-del="${i}" title="${lfT('删除','Delete')}">×</button></div>`).join('');
  return `<div class="as-list">${rows}</div>`;
}
function bindAgentListEditor(host, selector, getItems, setItems, placeholder, onChange){
  const root=host.querySelector(selector);if(!root)return;
  const box=root.querySelector('.as-list');if(!box)return;
  const read=()=>[...box.querySelectorAll('textarea')].map(el=>el.value);
  const persist=()=>{setItems(read().map(v=>v.trim()).filter(Boolean));onChange?.();dirty()};
  const remount=items=>{root.querySelector('.as-list').outerHTML=agentListEditorHTML(items,placeholder);bindAgentListEditor(host,selector,getItems,setItems,placeholder,onChange)};
  box.querySelectorAll('textarea').forEach(el=>el.oninput=persist);
  box.querySelectorAll('[data-list-del]').forEach(btn=>btn.onclick=()=>{const next=read();next.splice(Number(btn.dataset.listDel),1);setItems(next.map(v=>v.trim()).filter(Boolean));dirty();remount(next.length?next:['']);onChange?.()});
  const add=root.querySelector('[data-list-add]');
  if(add)add.onclick=()=>remount(read().concat(['']));
}
function renderAgentPresets(){
  const host=$('#agentPresetHost');if(!host)return;
  const isNew=state.agentModalMode==='create';
  if(!isNew){host.innerHTML='';host.dataset.ready='1';return}
  if(host.dataset.ready)return;
  host.dataset.ready='1';
  const current=state.agentCreatePreset||'blank';
  const card=(id,icon,name,desc)=>`<button type="button" class="as-preset ${id===current?'active':''}" data-agent-preset="${id}" aria-pressed="${id===current?'true':'false'}"><span class="as-preset-icon">${icon}</span><b>${name}</b><small>${desc}</small></button>`;
  const presetIcon=p=>({'developer':lfT('码','Dev'),'reviewer':lfT('审','Rev'),'tester':lfT('测','QA'),'coordinator':lfT('交','Ops')})[p.id]||lfT('角','Role');
  host.innerHTML=`<div class="as-presets agent-start-grid">${card('blank',lfT('空','New'),lfT('空白','Blank'),lfT('只填名称和模型，其余创建后再补','Fill in only a name and model; add the rest after creating'))}${agentPresets.map(p=>card(p.id,presetIcon(p),p.name,p.desc)).join('')}</div>`;
  host.querySelectorAll('[data-agent-preset]').forEach(button=>button.onclick=()=>applyAgentPreset(button.dataset.agentPreset));
}
function insertAgentPlaceholder(host, token){
  const el=host.querySelector('[data-tp="prompt"]');
  if(!el)return;
  // Assigning el.value moves the caret to the end and scrolls the textarea to
  // the bottom; setRangeText edits in place, and the scroll offset is kept.
  const top=el.scrollTop;
  const start=el.selectionStart??el.value.length, end=el.selectionEnd??start;
  el.focus({preventScroll:true});
  el.setRangeText(token,start,end,'end');
  el.scrollTop=top;
  el.dispatchEvent(new Event('input',{bubbles:true}));
}
// Placeholders the engine replaces when it renders a node's task brief
// (internal/engine/prompt.go applyPromptPlaceholders, node_execute.go).
const AGENT_PROMPT_PLACEHOLDERS=[
  {t:'{{input}}',l:lfT('任务输入','Task input'),d:lfT('本次运行的输入；不写时自动附在末尾','Input for this run; appended automatically if omitted')},
  {t:'{{artifacts}}',l:lfT('上游产物','Upstream artifacts'),d:lfT('上游节点交付的产物清单；不写时自动附在末尾','List of artifacts delivered by upstream steps; appended automatically if omitted')},
  {t:'{{upstream}}',l:lfT('上游结论','Upstream conclusion'),d:lfT('直接上游节点的输出；不写时自动附在末尾','Output of the direct upstream steps; appended automatically if omitted')},
  {t:'{{feedback}}',l:lfT('打回反馈','Send-back feedback'),d:lfT('本节点上一轮被打回或门禁失败的原因，首轮为空','Why this step was sent back or failed its gate last round; empty in the first round')},
  {t:'{{rejectTo}}',l:lfT('打回节点','Send-back step'),d:lfT('失败时打回的节点，未配置时为「上游实现节点」','The step to send back to on failure; defaults to the upstream implementation step')},
  {t:'{{repository}}',l:lfT('仓库','Repository'),d:lfT('仓库名、工蜂项目、基线与本次工作分支','Repository name, Gongfeng project, baseline, and working branch for this run')},
  {t:'{{existingMR}}',l:lfT('已有 MR','Existing MR'),d:lfT('本轮是否沿用已有分支与 MR 的说明','Whether this round reuses an existing branch and MR')},
  {t:'{{pipelineUrl}}',l:lfT('流水线','Pipeline'),d:lfT('仓库绑定的流水线地址','URL of the pipeline bound to the repository')},
];
function renderAgentTaskBook(a){
  const host=$('#agentTaskBookPanel');if(!host)return;
  const d=ensureAgentDraft(a);
  host.innerHTML=`<div class="as-prompt-box">
      <div class="as-ph-bar" role="toolbar" aria-label="${lfT('插入运行时变量','Insert runtime variables')}"><span>${lfT('插入','Insert')}</span>${AGENT_PROMPT_PLACEHOLDERS.map(x=>`<button type="button" data-insert-ph="${x.t}" data-tip="${escapeHTML(`${x.t} · ${x.d}`)}">${x.l}</button>`).join('')}</div>
      <textarea data-tp="prompt" aria-label="${lfT('角色 prompt','Role prompt')}" placeholder="${lfT('写清它是谁、做什么、按什么顺序、哪些事不能做。&#10;&#10;例如：你是 Issue 根因分析师，只分析不修改。读 Issue 和相关源码，把根因定位到具体文件和函数，写进 fix-plan.md。先复现，再缩小范围，最后给出修复步骤。不要改业务代码，也不要跑测试。','Say who it is, what it does, in what order, and what it must not do.&#10;&#10;Example: You are an issue root-cause analyst. Analyze only; do not modify anything. Read the issue and the related source, pin the root cause to a specific file and function, and write it to fix-plan.md. Reproduce first, then narrow the scope, then give the fix steps. Do not change business code or run tests.')}">${escapeHTML(d.prompt||'')}</textarea>
    </div>
    <p class="as-prompt-note" id="agentPromptNote"></p>`;
  const el=host.querySelector('[data-tp="prompt"]');
  el.oninput=()=>{d.prompt=el.value;renderAgentSummary();dirty()};
  host.querySelectorAll('[data-insert-ph]').forEach(btn=>{
    // Keep focus (and the caret) in the textarea while clicking a chip.
    btn.onmousedown=e=>e.preventDefault();
    btn.onclick=()=>insertAgentPlaceholder(host,btn.dataset.insertPh);
  });
  renderAgentSummary();
}
function renderAgentGovernance(a){
  const host=$('#agentGovPanel');if(!host)return;
  const d=ensureAgentDraft(a);
  const loop=d.loop||{};
  const after=(d.interventions||[]).some(x=>x.stage==='after_execution');
  const publish=(d.interventions||[]).some(x=>x.stage==='before_publish');
  host.innerHTML=`<div class="as-section-stack">
    <section class="as-section-block as-loop-card"><div class="as-section-head"><b>${lfT('做不对应再试一次','Retry if it fails')}</b><small>${lfT('同一沙箱里重跑，适合测试失败后只修失败项','Reruns in the same sandbox; good for fixing only the failing items after a test failure')}</small></div><label class="as-switch-row"><span><b>${lfT('启用自动重试','Enable auto-retry')}</b><small>${lfT('门禁失败后进入下一轮，直到通过或达到次数上限','After a gate failure, start another round until it passes or hits the limit')}</small></span><input name="loopEnabled" type="checkbox" ${loop.enabled?'checked':''} role="switch"></label><div class="as-grid as-grid-tight"><label class="as-field"><span>${lfT('最多试几轮','Max rounds')}</span><input name="loopMaxIterations" type="number" min="1" max="12" value="${loop.maxIterations||3}"></label><label class="as-field"><span>${lfT('试完仍失败','If still failing')}</span><select name="loopOnExhausted" class="select"><option value="fail" ${loop.onExhausted!=='human'?'selected':''}>${lfT('标记失败并停下','Mark failed and stop')}</option><option value="human" ${loop.onExhausted==='human'?'selected':''}>${lfT('交给人工处理','Hand off to a human')}</option></select></label><label class="as-field wide"><span>${lfT('下一轮怎么提醒它','How to remind it next round')}</span><textarea name="loopFeedbackPrompt" rows="2" placeholder="${lfT('读 {{feedback}}，只修失败项，不要重做已经通过的部分','Read {{feedback}}, fix only the failing items, and do not redo what already passed')}">${escapeHTML(loop.feedbackPrompt||'')}</textarea></label></div></section>
    <section class="as-section-block"><div class="as-section-head"><b>${lfT('要交的文件','Files to deliver')}</b><small>${lfT('写相对工作区的路径，例如 <code>fix-plan.md</code>','Paths relative to the workspace, e.g. <code>fix-plan.md</code>')}</small></div><div id="agentArtifactPanel"></div></section>
    <section class="as-section-block"><div class="as-section-head"><b>${lfT('产物通过后的门禁命令','Gate commands after artifacts pass')}</b><small>${lfT('必需产物先校验；通过后才按顺序执行这些命令','Required artifacts are checked first; then these commands run in order')}</small></div><div id="agentGatePanel"></div></section>
    <section class="as-section-block"><div class="as-section-head"><b>${lfT('要不要人看一眼','Require human review?')}</b><small>${lfT('打开后，运行会停在「待我确认」','When on, the run pauses at "Needs my review"')}</small></div><div class="as-toggle-grid"><label class="as-switch-row"><span><b>${lfT('做完后先复核','Review when done')}</b><small>${lfT('Agent 写完结论，人批准再往下走','The agent writes its conclusion; a person approves before the run continues')}</small></span><input name="interventionAfter" type="checkbox" ${after?'checked':''} role="switch"></label><label class="as-switch-row"><span><b>${lfT('交文件前先确认','Confirm before delivering files')}</b><small>${lfT('磁盘产物落盘前停一下','Pause before artifacts are written to disk')}</small></span><input name="interventionPublish" type="checkbox" ${publish?'checked':''} role="switch"></label></div></section>
  </div>`;
  // Adding or removing an artifact or gate re-renders this panel from the
  // draft, so keep the loop and review switches in the draft as they change.
  const keep=()=>syncAgentGovernanceDraft(host,d);
  host.querySelectorAll('[name="loopEnabled"],[name="loopMaxIterations"],[name="loopOnExhausted"],[name="loopFeedbackPrompt"],[name="interventionAfter"],[name="interventionPublish"]').forEach(el=>{el.addEventListener('input',keep);el.addEventListener('change',keep)});
  renderAgentArtifactEditors(d);
  renderAgentGateEditors(d);
  host.querySelectorAll('input,select,textarea').forEach(el=>{
    const prevInput=el.oninput, prevChange=el.onchange;
    el.oninput=e=>{if(typeof prevInput==='function')prevInput.call(el,e);renderAgentSummary()};
    el.onchange=e=>{if(typeof prevChange==='function')prevChange.call(el,e);renderAgentSummary()};
  });
}
function syncAgentGovernanceDraft(host,d){
  const field=name=>host.querySelector(`[name="${name}"]`);
  const max=Number(field('loopMaxIterations')?.value);
  d.loop={...(d.loop||{}),enabled:!!field('loopEnabled')?.checked,maxIterations:max>0?max:(d.loop?.maxIterations||3),onExhausted:field('loopOnExhausted')?.value==='human'?'human':'fail',feedbackPrompt:field('loopFeedbackPrompt')?.value||''};
  const others=(d.interventions||[]).filter(x=>x.stage!=='after_execution'&&x.stage!=='before_publish');
  if(field('interventionAfter')?.checked)others.push({id:'human-review',name:lfT('人工结果复核','Human result review'),stage:'after_execution',required:true});
  if(field('interventionPublish')?.checked)others.push({id:'publish-approval',name:lfT('产物发布确认','Artifact release approval'),stage:'before_publish',required:true});
  d.interventions=others;
}
function renderAgentArtifactEditors(d){
  const host=$('#agentArtifactPanel');if(!host)return;
  const arts=d.artifactOutputs||[];
  host.innerHTML=arts.length?arts.map((a,i)=>`<article class="as-artifact" data-artifact-row="${i}"><div class="as-artifact-head"><span class="as-file-icon">📄</span><input data-ak="name" value="${escapeHTML(a.name||'')}" placeholder="${lfT('给文件起个名字，例如 根因报告','Name the file, e.g. Root cause report')}"><button type="button" data-remove-artifact="${i}" title="${lfT('删除','Delete')}">×</button></div><label>${lfT('写到哪个文件','Write to file')}</label><input data-ak="path" type="text" value="${escapeHTML(a.path||'')}" placeholder="fix-plan.md"><div class="as-artifact-foot"><select data-ak="mediaType"><option value="application/json" ${a.mediaType==='application/json'?'selected':''}>JSON</option><option value="text/markdown" ${a.mediaType!=='application/json'?'selected':''}>Markdown</option></select><label><input type="checkbox" data-ak="required" ${a.required?'checked':''}> ${lfT('必须交','Required')}</label></div></article>`).join(''):`<div class="as-empty">${lfT('还没有要交的文件。一般至少加一份结论，比如 <code>fix-plan.md</code>。','No files to deliver yet. Usually add at least one conclusion, e.g. <code>fix-plan.md</code>.')}</div>`;
  host.insertAdjacentHTML('beforeend',`<button type="button" class="as-add" id="agentAddArtifact">+ ${lfT('添加要交的文件','Add file to deliver')}</button>`);
  const touch=()=>renderAgentSummary();
  host.querySelectorAll('[data-artifact-row]').forEach(row=>row.querySelectorAll('[data-ak]').forEach(el=>el.oninput=el.onchange=()=>{const art=d.artifactOutputs[Number(row.dataset.artifactRow)];art[el.dataset.ak]=el.dataset.ak==='required'?el.checked:el.value;touch();dirty()}));
  host.querySelectorAll('[data-remove-artifact]').forEach(el=>el.onclick=()=>{d.artifactOutputs.splice(Number(el.dataset.removeArtifact),1);renderAgentGovernance(d);touch();dirty()});
  host.querySelector('#agentAddArtifact')?.addEventListener('click',()=>{d.artifactOutputs.push({name:'',path:'',mediaType:'text/markdown',required:true});renderAgentGovernance(d);touch();dirty()});
}
function gateFailureSelect(g,noScope){
  const v=['loop','reject','fail','human'].includes(g.onFailure)?g.onFailure:'loop',scope=g.executionScope==='repositories'?'repositories':'run';
  const failure=`<label>${lfT('失败后怎么走','On failure')}</label><select data-gk="onFailure"><option value="loop" ${v==='loop'?'selected':''}>${lfT('本节点自修正','Self-correct in this step')}</option><option value="reject" ${v==='reject'?'selected':''}>${lfT('打回上游','Send back upstream')}</option><option value="fail" ${v==='fail'?'selected':''}>${lfT('本节点失败','Fail this step')}</option><option value="human" ${v==='human'?'selected':''}>${lfT('转人工确认','Escalate to human approval')}</option></select>`;
  if(noScope)return failure;
  return `<label>${lfT('检查范围','Check scope')}</label><select data-gk="executionScope"><option value="run" ${scope==='run'?'selected':''}>${lfT('Run工作区（校验产物等场景）','Run workspace (artifact checks and similar)')}</option><option value="repositories" ${scope==='repositories'?'selected':''}>${lfT('每个代码仓库','Each repository')}</option></select><label>${lfT('失败后怎么走','On failure')}</label><select data-gk="onFailure"><option value="loop" ${v==='loop'?'selected':''}>${lfT('本节点自修正','Self-correct in this step')}</option><option value="reject" ${v==='reject'?'selected':''}>${lfT('打回上游','Send back upstream')}</option><option value="fail" ${v==='fail'?'selected':''}>${lfT('本节点失败','Fail this step')}</option><option value="human" ${v==='human'?'selected':''}>${lfT('转人工确认','Escalate to human approval')}</option></select><p class="prop-hint">${lfT('范围必须显式选择。Run 工作区适合报告和产物；每个代码仓库适合测试和 Git 检查。保存后按所选范围执行，不会再根据命令是否以 git 开头自动切换目录。','Choose the scope explicitly. The run workspace suits reports and artifacts; each repository suits tests and Git checks. Commands run in the selected scope and no longer switch directories based on whether they start with git.')}</p>`;
}
function applyGateField(gate,el){
  if(el.dataset.gk==='name')gate.name=el.value;
  else if(el.dataset.gk==='onFailure')gate.onFailure=el.value;
  else if(el.dataset.gk==='executionScope')gate.executionScope=el.value;
  else gate.commands=el.value.split('\n').map(s=>s.trim()).filter(Boolean);
}
function renderAgentGateEditors(d){
  const host=$('#agentGatePanel');if(!host)return;
  const gates=d.verification||[];
  host.innerHTML=gates.length?gates.map((g,i)=>{
    if(g.mode==='mr')return `<article class="as-gate" data-gate-row="${i}"><div class="as-gate-head"><span class="as-file-icon">⌘</span><input data-gk="name" value="${escapeHTML(g.name||'')}" placeholder="${lfT('例如：MR 已创建','e.g. MR created')}"><button type="button" data-remove-gate="${i}" title="${lfT('删除','Delete')}">×</button></div><p class="prop-hint">${lfT('由平台到代码托管平台核验，无需编写命令：本轮推送了新提交的每个仓库，都必须有从本轮工作分支到目标分支、且未关闭的 MR/PR。无法自动查询的平台会转人工确认。','The platform verifies this against the code host, so no command is needed: every repository that received new commits in this round must have an open MR/PR from the working branch to the target branch. Platforms that cannot be queried automatically fall back to human approval.')}</p>${gateFailureSelect(g,true)}</article>`;
    const cmds=(g.commands||[]).filter(Boolean);
    const countText=cmds.length?lfT(`已配置 ${cmds.length} 条验收命令`,`${cmds.length} acceptance ${cmds.length===1?'command':'commands'} configured`):lfT('未配置 (点击编写)','Not configured (click to edit)');
    const preview=cmds.length?`<div class="script-snippet-preview" data-editor-agent-gate="${i}" title="${lfT('点击在代码编辑器中修改','Click to edit in code editor')}"><code>${escapeHTML(cmds.join(' && '))}</code></div>`:'';
    return `<article class="as-gate" data-gate-row="${i}"><div class="as-gate-head"><span class="as-file-icon">⌘</span><input data-gk="name" value="${escapeHTML(g.name||'')}" placeholder="${lfT('例如：文件必须存在','e.g. File must exist')}"><button type="button" data-remove-gate="${i}" title="${lfT('删除','Delete')}">×</button></div><div class="gate-script-trigger-wrap"><label style="font-size:11px;color:var(--muted);font-weight:600">${lfT('验收命令','Acceptance command')}</label><button type="button" class="script-editor-launch-btn btn-open-code-editor" data-editor-agent-gate="${i}"><span>⛶ ${lfT('打开代码编辑器编写命令','Open code editor to write command')}</span><span class="script-btn-badge">${countText}</span></button>${preview}</div>${gateFailureSelect(g)}</article>`;
  }).join(''):`<div class="as-empty">${lfT('还没有验收命令。可以先加一条检查文件在不在，例如 <code>test -f fix-plan.md</code>。','No acceptance commands yet. Start with one that checks a file exists, e.g. <code>test -f fix-plan.md</code>.')}</div>`;
  host.insertAdjacentHTML('beforeend',`<button type="button" class="as-add" id="agentAddGate">+ ${lfT('添加验收命令','Add acceptance command')}</button>`);
  const touch=()=>renderAgentSummary();
  host.querySelectorAll('[data-gate-row]').forEach(row=>row.querySelectorAll('[data-gk]').forEach(el=>el.oninput=el.onchange=()=>{applyGateField(d.verification[Number(row.dataset.gateRow)],el);touch();dirty()}));
  host.querySelectorAll('[data-remove-gate]').forEach(el=>el.onclick=()=>{d.verification.splice(Number(el.dataset.removeGate),1);renderAgentGovernance(d);touch();dirty()});
  host.querySelector('#agentAddGate')?.addEventListener('click',()=>{d.verification.push({id:`gate-${d.verification.length+1}`,name:'',mode:'command',stage:'after_execution',commands:[''],required:true,onFailure:'loop',executionScope:'run'});renderAgentGovernance(d);touch();dirty()});
  host.querySelectorAll('[data-editor-agent-gate]').forEach(btn=>{
    btn.onclick=()=>{
      const idx=Number(btn.dataset.editorAgentGate);
      const gate=d.verification[idx];
      if(!gate)return;
      openCodeEditorModal({
        title:lfT(`验收命令 · ${gate.name||'门禁 '+(idx+1)}`,`Acceptance command · ${gate.name||'Gate '+(idx+1)}`),
        subtitle:lfT('Shell 验证脚本，支持多行控制流（if/for/函数等），整体作为一个脚本执行','Shell verification script. Multi-line control flow (if/for/functions, etc.) is supported, and the whole thing runs as one script'),
        language:'shell',
        value:(gate.commands||[]).join('\n'),
        onSave:(newVal)=>{
          gate.commands=newVal.split('\n').map(s=>s.trim()).filter(Boolean);
          renderAgentGateEditors(d);
          renderAgentSummary();
          dirty();
        }
      });
    };
  });
}
function effectiveNodeArtifacts(node,agent){
  const merged=[],index=new Map();
  [...(agent?.artifactOutputs||[]),...(node?.artifactOutputs||[])].forEach(item=>{
    const key=String(item.name||item.path||'').trim();
    if(index.has(key))merged[index.get(key)]=item;
    else{index.set(key,merged.length);merged.push(item)}
  });
  return merged;
}
function roleGates(agent){
  return [...(agent?.verification||[])].filter(g=>g.mode!=='submit');
}
function boundRoleLink(agent,validation=false){
  if(!agent)return '';
  const id=validation?'openBoundAgentValidation':'openBoundAgent';
  const label=validation?lfT('去角色定义编辑校验清单','Edit checklist in Role definition'):lfT('角色配置','Role settings');
  if(catalogGeneric(state.workflow))return `<button type="button" class="fd-btn ghost sm" id="${id}">${label}</button>`;
  const href='#/agents/'+encodeURIComponent(agent.id)+(validation?'/gov':'');
  return `<a class="fd-btn ghost sm" id="${id}" href="${escapeHTML(href)}">${label}</a>`;
}
function nodeGatePane(n){
  const agent=workflowAgent(n.agentId);
  const artifacts=effectiveNodeArtifacts(n,agent);
  const gates=roleGates(agent);
  const step=(i,title,sub,body)=>`<li class="fd-tl-step"><span class="fd-tl-n">${i}</span><div class="fd-tl-c"><div class="fd-tl-h"><b>${title}</b><small>${sub}</small></div>${body}</div></li>`;
  const artifactRows=artifacts.length?artifacts.map(a=>`<div class="fd-tl-row"><span class="fd-tl-ic">${flowPalette.icon('file',13)}</span><span class="fd-tl-main"><b>${escapeHTML(a.name||a.path||lfT('未命名产物','Untitled artifact'))}</b><code>${escapeHTML(a.path||lfT('未设置路径','No path set'))}</code></span><span class="fd-tag${a.required?'':' soft'}">${a.required?lfT('必须交','Required'):lfT('可选','Optional')}</span></div>`).join(''):`<div class="fd-tl-none">${lfT('这个节点没有声明需要校验的产物。','This step declares no artifacts to check.')}</div>`;
  const gateRows=gates.length?gates.map(g=>{const cmds=(g.commands||[]).filter(Boolean);return `<div class="fd-tl-row"><span class="fd-tl-ic">${flowPalette.icon('terminal',13)}</span><span class="fd-tl-main"><b>${escapeHTML(g.name||g.id||lfT('未命名门禁','Untitled gate'))}</b><code>${escapeHTML(cmds.join(' && ')||lfT('人工确认','Human approval'))}</code><small>${g.executionScope==='repositories'?lfT('每个代码仓库','Each repository'):lfT('Run 工作区','Run workspace')} · ${lfT('失败后','On failure:')} ${escapeHTML({loop:lfT('本节点自修正','Self-correct in this step'),reject:lfT('打回上游','Send back upstream'),human:lfT('转人工确认','Escalate to human approval'),fail:lfT('本节点失败','Fail this step')}[g.onFailure]||lfT('按节点策略','Per step policy'))}</small></span></div>`}).join(''):`<div class="fd-tl-none">${lfT('这个节点没有额外门禁命令。','This step has no extra gate commands.')}</div>`;
  const terminal=n.type==='agent'?step(1,lfT('先提交结构化终态','Submit structured final state first'),lfT('平台内建','Built-in'),`<div class="fd-tl-row"><span class="fd-tl-ic">${flowPalette.icon('check',13)}</span><span class="fd-tl-main"><code>pass | rework | fail | human</code><small>${lfT('Agent 完成任务后必须先调用 submit_gate_result 提交终态；缺失时自动恢复同一会话重试。','After finishing, the agent must call submit_gate_result to submit its final state; if it is missing, the same session is resumed to retry.')}</small></span></div>`):'';
  const base=n.type==='agent'?1:0;
  return `<p class="prop-hint">${lfT('执行时 Agent 节点先提交结构化终态，随后校验产物，最后执行可选门禁命令。','At runtime, an Agent step first submits a structured final state, then its artifacts are checked, and finally the optional gate commands run.')}</p><ol class="fd-tl">${terminal}${step(base+1,lfT('再校验产物','Then check artifacts'),lfT(`${artifacts.length} 项`,`${artifacts.length} ${artifacts.length===1?'item':'items'}`),artifactRows)}${step(base+2,lfT('最后触发额外门禁','Finally run extra gates'),lfT(`${gates.length} 项`,`${gates.length} ${gates.length===1?'item':'items'}`),gateRows)}</ol>${boundRoleLink(agent,true)}`;
}

function renderAgentAssetsPanel(a){
  const host=$('#agentAssetsPanel');if(!host)return;
  const d=ensureAgentDraft(a);
  const generic=catalogGeneric(state.workflow);
  const col=(title,sub,name,items,selected)=>{const vis=name==='mcpServers'?(generic?(items||[]):visibleMCPAssets(items)):(name==='rules'||name==='skills'?(items||[]).filter(item=>catalogVisible(item.projectId,item.shared)):visibleAssets(items));const picked=vis.filter(item=>name==='mcpServers'&&generic?genericMCPChecked(item.id,selected):(selected||[]).includes(item.id)).length;const empty=name==='mcpServers'?(generic?lfT('通用模板绑定市场别名（如 github），运行时落到当前项目已安装的 MCP','Starter templates bind marketplace aliases (such as github); at run time they resolve to the MCP servers installed in the current project'):lfT('这个项目或你的个人范围还没有 MCP，先到「MCP 管理」里添加','No MCP servers in this project or your personal scope yet. Add one under "MCP" first')):name==='rules'?lfT('这个项目还没有可用规则，先到「规则管理」里添加或共享','No rules available in this project yet. Add or share one under "Rules" first'):name==='skills'?lfT('这个项目还没有可用技能，先到「技能管理」里添加或共享','No skills available in this project yet. Add or share one under "Skills" first'):lfT('这个项目还没有此类配置，先到「沙箱管理」里添加','Nothing of this kind in this project yet. Add one under "Sandboxes" first');return `<div class="as-asset-col"><div class="as-asset-col-head"><b>${title}</b><span>${sub}${picked?lfT(` · 已选 ${picked}`,` · ${picked} selected`):''}</span></div><div class="as-asset-search"><span>⌕</span><input type="search" data-asset-filter="${name}" placeholder="${lfT('搜索名称…','Search by name…')}"></div><div class="as-asset-list" data-asset-list="${name}">${vis.map(x=>`<label class="as-asset-item"><input type="checkbox" name="${name}" value="${escapeHTML(x.id)}" ${(name==='mcpServers'&&generic?genericMCPChecked(x.id,selected):(selected||[]).includes(x.id))?'checked':''}><div><b>${escapeHTML(x.name)}</b><small>${escapeHTML(x.description||x.id)}${x.shared&&x.projectId!==state.projectFilter?lfT(' · 共享',' · Shared'):''}</small></div></label>`).join('')||`<div class="as-empty">${empty}</div>`}</div></div>`};
  host.innerHTML=`<section class="as-section-block as-platform-mcp-section"><div class="as-section-head"><b>${lfT('平台能力','Platform capabilities')}</b><small>${lfT('独立开关，不占用 MCP 列表','Standalone toggle; not part of the MCP list')}</small></div><label class="as-switch-row"><span><b>${lfT('接入平台 MCP（LoopForge）','Connect platform MCP (LoopForge)')}</b><small>${lfT('开启后，这个角色运行时通过平台 MCP（agentflow-platform）直接调用平台侧功能：需求、任务、运行、项目等平台操作。','When on, this role calls platform features directly through the platform MCP (agentflow-platform) at run time: requirements, tasks, runs, projects, and other platform operations.')}</small></span><input type="checkbox" name="platformMcp" ${d.platformMcp?'checked':''} role="switch"></label><label class="as-switch-row"><span><b>${lfT('接入我的知识库','Connect my knowledge base')}</b><small>${lfT('开启后，在 SOP 节点运行或对话 @角色 时自动挂载当前执行人已启用的个人知识库连接器作为默认保底（只读检索并标注引用来源），若节点同时关联了知识库则自动取并集。','When on, running an SOP step or chatting with @role automatically mounts the personal knowledge base connectors enabled for the current user as a default fallback (read-only search with cited sources). If the step also links knowledge bases, the two sets are merged.')}</small></span><input type="checkbox" name="knowledgeBase" ${d.knowledgeBase?'checked':''} role="switch"></label></section><div class="as-assets">${col(lfT('必须遵守','Must follow'),lfT('规则','Rules'),'rules',state.data.rules,d.rules)}${col(lfT('怎么干活','How to work'),lfT('技能','Skills'),'skills',state.data.skills,d.skills)}${col(lfT('外部工具','External tools'),'MCP','mcpServers',generic?genericTemplateMCPOptions(d.mcpServers):state.data.mcpServers,d.mcpServers)}</div><section class="as-section-block as-hook-section"><div class="as-section-head"><b>${lfT('运行时 Hook','Runtime hooks')}</b><small>${lfT('在工具调用前后插一段脚本，比如拦危险命令。一般可以先不配。','Run a script before or after tool calls, for example to block dangerous commands. You can usually skip this.')}</small></div><div id="agentHookPanel"></div></section>`;
  host.querySelectorAll('[data-asset-filter]').forEach(input=>input.oninput=()=>{const q=input.value.trim().toLowerCase();input.closest('.as-asset-col').querySelectorAll('.as-asset-item').forEach(row=>row.hidden=!!q&&!row.textContent.toLowerCase().includes(q))});
  const mcpHead=host.querySelector('[data-asset-list="mcpServers"]')?.closest('.as-asset-col')?.querySelector('.as-asset-col-head');
  const projectQuery=state.projectFilter?`?projectId=${encodeURIComponent(state.projectFilter)}`:'';
  mcpHead?.insertAdjacentHTML('afterend',`<p class="as-empty"><a href="/${projectQuery}#/mcp" target="_blank" rel="noopener noreferrer">${lfT('在能力资产中配置 MCP 令牌','Configure MCP credentials in Agent assets')}</a></p>`);
  host.querySelectorAll('input[type=checkbox]').forEach(el=>el.onchange=()=>{renderAgentSummary();dirty()});
  const platformToggle=host.querySelector('input[name="platformMcp"]');
  if(platformToggle)platformToggle.onchange=()=>{d.platformMcp=platformToggle.checked;renderAgentSummary();dirty()};
  const knowledgeToggle=host.querySelector('input[name="knowledgeBase"]');
  if(knowledgeToggle)knowledgeToggle.onchange=()=>{d.knowledgeBase=knowledgeToggle.checked;renderAgentSummary();dirty()};
  renderAgentHookEditors(d);
}
function renderAgentHookEditors(d){
  const host=$('#agentHookPanel');if(!host)return;
  const hooks=d.hooks||[];
  const events=['SessionStart','UserPromptSubmit','PreToolUse','PostToolUse','Stop'];
  host.innerHTML=hooks.length?hooks.map((h,i)=>{
    const sc=(h.script||'').trim();
    const lineCount=sc?sc.split('\n').length:0;
    const countText=lineCount?lfT(`已编写 ${lineCount} 行 (${h.language==='python'?'Python':'Shell'})`,`${lineCount} ${lineCount===1?'line':'lines'} written (${h.language==='python'?'Python':'Shell'})`):lfT('未配置 (点击编写)','Not configured (click to edit)');
    const preview=lineCount?`<div class="script-snippet-preview" data-editor-hook="${i}" title="${lfT('点击在代码编辑器中修改','Click to edit in code editor')}"><code>${escapeHTML(sc.slice(0, 120))}${sc.length>120?'…':''}</code></div>`:'';
    return `<article class="as-hook" data-hook-row="${i}"><div class="as-hook-head"><input data-hk="name" value="${escapeHTML(h.name||'')}" placeholder="${lfT('Hook 名称','Hook name')}"><input data-hk="id" value="${escapeHTML(h.id||'')}" placeholder="hook-id"><button type="button" data-remove-hook="${i}" title="${lfT('删除','Delete')}">×</button></div><div class="as-hook-grid"><label>${lfT('触发事件','Trigger event')}<select data-hk="event">${events.map(v=>`<option value="${v}" ${h.event===v?'selected':''}>${v}</option>`).join('')}</select></label><label>${lfT('执行范围','Scope')}<select data-hk="executionScope"><option value="run" ${h.executionScope!=='repositories'?'selected':''}>${lfT('Run工作区（校验产物等场景）','Run workspace (artifact checks and similar)')}</option><option value="repositories" ${h.executionScope==='repositories'?'selected':''}>${lfT('每个代码仓库','Each repository')}</option></select></label><label>${lfT('语言','Language')}<select data-hk="language"><option value="shell" ${h.language!=='python'?'selected':''}>Shell</option><option value="python" ${h.language==='python'?'selected':''}>Python</option></select></label><label>${lfT('超时（秒）','Timeout (s)')}<input type="number" min="1" max="600" data-hk="timeoutSec" value="${Number(h.timeoutSec)||10}"></label><label>${lfT('Matcher（可选）','Matcher (optional)')}<input data-hk="matcher" value="${escapeHTML(h.matcher||'')}" placeholder="Bash|Edit"></label></div><div class="gate-script-trigger-wrap"><label style="font-size:11px;color:var(--muted);font-weight:600">${lfT('Hook 脚本','Hook script')}</label><button type="button" class="script-editor-launch-btn btn-open-code-editor" data-editor-hook="${i}"><span>⛶ ${lfT('打开代码编辑器编写脚本','Open code editor to write script')}</span><span class="script-btn-badge">${countText}</span></button>${preview}</div></article>`;
  }).join(''):`<div class="as-empty">${lfT('没有自定义 Hook。系统观测 Hook 不受这里影响。','No custom hooks. System observability hooks are not affected.')}</div>`;
  host.insertAdjacentHTML('beforeend',`<button type="button" class="as-add" id="agentAddHook">+ ${lfT('添加 Hook','Add hook')}</button>`);
  host.querySelectorAll('[data-hook-row]').forEach(row=>row.querySelectorAll('[data-hk]').forEach(el=>el.oninput=el.onchange=()=>{const hook=d.hooks[Number(row.dataset.hookRow)];hook[el.dataset.hk]=el.type==='number'?Number(el.value):el.value;renderAgentSummary()}));
  host.querySelectorAll('[data-remove-hook]').forEach(el=>el.onclick=()=>{d.hooks.splice(Number(el.dataset.removeHook),1);renderAgentAssetsPanel(d);renderAgentSummary()});
  host.querySelector('#agentAddHook')?.addEventListener('click',()=>{const index=d.hooks.length+1;d.hooks.push({id:`hook-${index}`,name:`Hook ${index}`,event:'PreToolUse',matcher:'',language:'shell',script:'',timeoutSec:10,executionScope:'run'});renderAgentAssetsPanel(d);renderAgentSummary()});
  host.querySelectorAll('[data-editor-hook]').forEach(btn=>{
    btn.onclick=()=>{
      const idx=Number(btn.dataset.editorHook);
      const hook=d.hooks[idx];
      if(!hook)return;
      const lang=hook.language==='python'?'python':'shell';
      openCodeEditorModal({
        title:lfT(`Hook 脚本 · ${hook.name||'Hook '+(idx+1)}`,`Hook script · ${hook.name||'Hook '+(idx+1)}`),
        subtitle:lfT(`触发事件: ${hook.event} · 语言: ${lang}`,`Trigger event: ${hook.event} · Language: ${lang}`),
        language:lang,
        value:hook.script||'',
        onSave:(newVal, newLang)=>{
          hook.script=newVal;
          if(newLang==='python'||newLang==='shell'){
            hook.language=newLang;
          }
          renderAgentHookEditors(d);
          renderAgentSummary();
          dirty();
        }
      });
    };
  });
}
function renderAgentSummary(){
  const f=$('#agentForm'),d=state.agentDraft||{};
  const exec=(state.data.executors||[]).find(x=>x.id===(f?.elements?.executorId?.value||d.executorId));
  const chosen=agentEffectiveModel(f),model=chosen||(exec?.model?lfT(`${exec.model}（默认）`,`${exec.model} (default)`):lfT('默认模型','Default model'));
  const effort=(f?.elements?.effort?.value||'').trim();
  const meta=$('#agentRuntimeMeta');
  if(meta)meta.textContent=[exec?.name,effort?`${model} · ${effort}`:model].filter(Boolean).join(' · ');
  const arts=(d.artifactOutputs||[]).filter(x=>x.name||x.path).length;
  const gates=(d.verification||[]).filter(x=>x.name||(x.commands||[]).length).length;
  const loopOn=f?.elements?.loopEnabled?.checked??d.loop?.enabled;
  const note=$('#agentPromptNote');
  if(note){
    const parts=[lfT('角色名','role name')];
    if(arts)parts.push(lfT(`${arts} 个产物`,`${arts} ${arts===1?'artifact':'artifacts'}`));
    if(gates)parts.push(lfT(`${gates} 条门禁`,`${gates} ${gates===1?'gate':'gates'}`));
    parts.push(loopOn?lfT(`最多 ${f?.elements?.loopMaxIterations?.value||d.loop?.maxIterations||3} 轮重试`,`up to ${f?.elements?.loopMaxIterations?.value||d.loop?.maxIterations||3} retry rounds`):lfT('重试策略','retry policy'));
    note.textContent=lfT(`运行时自动附上：${parts.join('、')}`,`Appended automatically at run time: ${parts.join(', ')}`);
  }
  const desc=f?.elements?.description,count=$('#agentDescCount');
  if(desc&&count)count.textContent=`${desc.value.length}/${desc.maxLength>0?desc.maxLength:160}`;
  const picked=name=>f?f.querySelectorAll(`input[name="${name}"]:checked`).length:0;
  const setCount=(sel,n)=>{const el=$(sel);if(el&&el.textContent!==String(n)){el.textContent=String(n);el.hidden=!n;syncTabIndicator(el.closest('.agent-tabs'))}else if(el)el.hidden=!n};
  setCount('#agentGovCount',arts+gates);
  setCount('#agentAssetsCount',picked('rules')+picked('skills')+picked('mcpServers')+(d.hooks||[]).length);
}
function renderAgentPreview(a){
  renderAgentSummary();
}
function readAgentDraft(f){
  const d=state.agentDraft||{};
  return {prompt:String(d.prompt||'').trim()?d.prompt:'',artifactOutputs:d.artifactOutputs||[],verification:d.verification||[],hooks:d.hooks||[]};
}
function sectionHead(title,hint,count,unit){
  const label=count==null?'':`${count} ${unit||lfT('条','items')}`;
  return `<div class="prop-section-head"><div><b>${title}</b>${hint?`<small>${hint}</small>`:''}</div>${count!=null?`<em>${label}</em>`:''}</div>`;
}
function agentBindCard(n){
  const agent=workflowAgent(n.agentId);
  const exec=(state.data.executors||[]).find(x=>x.id===(agent?.executorId||n.executorId));
  const generic=catalogGeneric(state.workflow);
  const projectId=state.workflow?.projectId||state.projectFilter||'',projects=state.data.projects||[];
  const invalid=n.agentId&&!agent?`<option value="" selected disabled>${lfT('当前绑定角色不可用，请重新选择','The bound role is unavailable. Select another')}</option>`:'';
  const available=workflowAgents(),owned=available.filter(x=>!generic&&x.projectId===projectId),shared=available.filter(x=>!generic&&x.projectId!==projectId);
  const options=items=>items.map(x=>{const owner=projects.find(p=>p.id===x.projectId)?.name||x.projectId;return `<option value="${escapeHTML(x.id)}" ${x.id===n.agentId?'selected':''}>${escapeHTML(x.name)}${!generic&&x.projectId!==projectId?` · ${lfT('来自','from')} ${escapeHTML(owner)}`:''}</option>`}).join('');
  const grouped=generic
    ?(available.length?`<optgroup label="${escapeHTML(lfT(`通用模板角色 · ${available.length} 个`,`Starter template roles · ${available.length}`))}">${options(available)}</optgroup>`:'')
    :(owned.length?`<optgroup label="${escapeHTML(lfT(`本项目角色 · ${owned.length} 个`,`Project roles · ${owned.length}`))}">${options(owned)}</optgroup>`:'')+(shared.length?`<optgroup label="${escapeHTML(lfT(`共享角色 · ${shared.length} 个`,`Shared roles · ${shared.length}`))}">${options(shared)}</optgroup>`:'');
  const opts=(invalid+grouped)||(generic?`<option value="">${lfT('该模板还没有打包角色','This template has no bundled roles yet')}</option>`:`<option value="">${lfT('当前项目暂无可用角色','No roles available in this project')}</option>`);
  const hint=generic?lfT('这些角色打包在通用模板里，和当前项目目录无关。改任务书只影响平台模板，所有项目下次运行生效。','These roles are bundled in the starter template and are independent of the current project. Editing a task brief only changes the platform template and takes effect in every project on its next run.'):lfT(`本项目 ${owned.length} 个 · 共享 ${shared.length} 个；其他项目私有角色已隐藏。`,`${owned.length} in this project · ${shared.length} shared; private roles from other projects are hidden.`);
  if(!agent)return `<div class="fd-field"><label>${lfT('这个步骤用哪个角色','Role for this step')}</label><select class="select" data-p="agentId">${opts}</select><p class="prop-hint">${hint}</p><p class="prop-hint">${lfT('先选一个已定义的角色。画布只编排顺序和打回，不改编排角色内部的任务。','Pick a defined role first. The canvas only orchestrates order and send-backs; it does not change what the role does internally.')}</p></div>`;
  const arts=effectiveNodeArtifacts(n,agent),gates=roleGates(agent);
  const duty=String(agent.description||'').trim(),taskHint=duty?(duty.length>48?`${duty.slice(0,48)}…`:duty):lfT('还没写职责，可在角色定义里补','No responsibilities written yet. Add them in the role definition');
  const source=(state.workflow?.tags||[]).find(tag=>tag.startsWith('generic-source:'))?.slice('generic-source:'.length);
  const template=(state.data.workflows||[]).find(w=>w.id===source&&catalogGeneric(w));
  const fromTemplate=generic||template?.nodes?.some(node=>node.agentId&&(node.agentId===agent.id||`${node.agentId}-${projectId}`===agent.id));
  const legacyTemplate=fromTemplate&&(agent.projectId||'')===(state.workflow?.projectId||'')&&agent.executorId==='codebuddy';
  const inheritsExecutor=!n.executorId&&(!agent.executorId||legacyTemplate)&&
    !String(agent.model||'').trim()&&!String(agent.effort||'').trim();
  const model=inheritsExecutor?lfT('跟随责任人','Follows the assignee'):agent.model||exec?.model||exec?.name||lfT('未选模型','No model selected');
  return `<div class="fd-field"><label>${lfT('这个步骤用哪个角色','Role for this step')}</label><select class="select" data-p="agentId">${opts}</select><p class="prop-hint">${hint}</p></div>
    <div class="fd-role"><div class="fd-role-h"><span class="fd-tile" style="--tint:${flowPalette.roleTint(agent.id)}">${escapeHTML(flowPalette.initial(agent.name))}</span><span class="fd-role-t"><b>${escapeHTML(agent.name)}</b><small>${escapeHTML(taskHint)}</small></span>${boundRoleLink(agent)}</div><div class="fd-stats"><div title="${escapeHTML(model)}"><b class="txt">${escapeHTML(model)}</b><small>${lfT('模型','Model')}</small></div><div><b>${arts.length}</b><small>${lfT('产物','Artifacts')}</small></div><div><b>${gates.length}</b><small>${lfT('门禁','Gates')}</small></div><div><b>${agent.loop?.enabled?lfT(`${agent.loop.maxIterations||1} 轮`,`${agent.loop.maxIterations||1} ${(agent.loop.maxIterations||1)===1?'round':'rounds'}`):lfT('单轮','Single round')}</b><small>Loop</small></div></div></div>`;
}
function flowDrawerHead(n,kind,label){
  const agent=kind==='agent'?workflowAgent(n.agentId):null;
  const tile=agent?escapeHTML(flowPalette.initial(agent.name)):flowPalette.icon(FLOW_NODE_TYPES[kind].icon,16);
  const title=kind==='preview'?`<h3>${escapeHTML(n.name)}</h3>`:`<input class="fd-dh-name" data-p="name" value="${escapeHTML(n.name)}" maxlength="120" aria-label="${lfT('步骤名称','Step name')}" spellcheck="false">`;
  return `<div class="fd-dh"><span class="fd-tile" style="--tint:${flowNodeTint(n)}">${tile}</span><div class="fd-dh-t">${title}<small title="${escapeHTML(n.id)}">${label} · ${escapeHTML(n.id)}</small></div><button type="button" class="fd-icon-btn danger" id="deletePropertyNode" aria-label="${lfT('删除步骤','Delete step')}" data-tip="${kind==='preview'?lfT('移除预览节点','Remove preview step'):lfT('删除 Del','Delete (Del)')}">${flowPalette.icon('trash')}</button><button type="button" class="fd-icon-btn" id="closeNodeDrawer" aria-label="${lfT('关闭','Close')}" data-tip="${lfT('关闭 Esc','Close (Esc)')}">${flowPalette.icon('x')}</button></div>`;
}
function flowFold(id,title,sub,body,defaultOpen){
  const folds=state.flowFolds||(state.flowFolds={});
  const open=folds[id]===undefined?defaultOpen:folds[id];
  return `<details class="fd-sec fd-fold" data-fold="${id}" ${open?'open':''}><summary><span class="fd-sec-t">${title}</span>${sub?`<small>${sub}</small>`:''}<span class="fd-chev">${flowPalette.icon('chev',14)}</span></summary><div class="fd-sec-b">${body}</div></details>`;
}
function renderPreviewBuildProperties(host,n){
  const spa=state.workflow.preview?.spaFallback!==false;
  const refreshModels=loadExecutorModelCatalogs();
  const modelUser=state.currentUser?.id;
  host.innerHTML=`${flowDrawerHead(n,'preview',lfT('系统步骤 · 前端预览','System step · Frontend preview'))}
    <div class="fd-db">
      <section class="fd-sec"><div class="fd-sec-h"><span class="fd-sec-t">${lfT('主配置','Main settings')}</span></div><div class="fd-sec-b">
        <p class="prop-hint">${lfT('运行到该节点时用所选模型构建静态站点，不必再手写脚本节点；Run 成功后平台归档预览。它只有成功出口。','When a run reaches this step, it builds a static site with the selected model, so you do not need a script step. After the run succeeds, the platform archives the preview. It only has a success outlet.')}</p>
        <div class="fd-field">
          <label for="previewNodeExecutor">${lfT('执行器','Executor')}</label>
          <select class="select" id="previewNodeExecutor" aria-describedby="previewNodeExecutorStatus"></select>
          <p class="prop-hint" id="previewNodeExecutorStatus" hidden></p>
        </div>
        <div class="fd-field"><label for="previewNodeModel">${lfT('模型','Model')}</label><select class="select" id="previewNodeModel"></select></div>
        <label class="fd-check"><input type="checkbox" id="previewNodeSpa" ${spa?'checked':''}><span>${lfT('单页应用回退（找不到路径时返回入口 HTML）','SPA fallback (serve the entry HTML for unknown paths)')}</span></label>
      </div></section>
    </div>
    <div class="fd-df"><span class="fd-df-hint">${lfT('从左侧「成功」出口连到下一步；预览节点没有失败出口','Connect the Success outlet on the left to the next step. The preview step has no failure outlet')}</span></div>`;
  const executor=$('#previewNodeExecutor'),sel=$('#previewNodeModel');
  paintExecutorSelect(executor,workflowPreviewExecutor(state.workflow),flowReadOnly());
  const fill=()=>{
    const model=fillPreviewModelSelect(sel,workflowPreviewModel(state.workflow),executor.value);
    if(!sel.disabled&&model&&state.workflow.preview?.model===''){
      updatePreviewContract({model});
      renderCanvas();
    }
  };
  fill();
  refreshModels.then(()=>{
    if(!executor.isConnected||modelUser!==state.currentUser?.id)return;
    paintExecutorSelect(executor,workflowPreviewExecutor(state.workflow),flowReadOnly());
    fill();
  });
  executor.onchange=()=>{
    flowHistory.record();
    updatePreviewContract({executorId:executor.value,model:''});
    n.executorId=executor.value;
    fill();
    dirty();
    renderCanvas();
  };
  sel.onchange=()=>{flowHistory.record();updatePreviewContract({model:sel.value});dirty();renderCanvas();};
  const spaBox=$('#previewNodeSpa');
  if(spaBox)spaBox.onchange=()=>{flowHistory.record();updatePreviewContract({spaFallback:spaBox.checked});dirty();};
}
function flowHasConditionalAncestor(id,edges,seen=new Set()){
  if(seen.has(id))return false;
  seen.add(id);
  const byId=new Map((state.workflow?.nodes||[]).map(n=>[n.id,n]));
  return edges.some(e=>{
    if(e.target!==id)return false;
    const source=byId.get(e.source);
    return !!e.condition||source?.defaultTarget===e.target||flowHasConditionalAncestor(e.source,edges,seen);
  });
}
function flowRouteOptionAllowed(n,type){
  if(type==='route')return n.type==='agent'||((n.type==='script'||n.type==='command')&&n.executionScope!=='repositories');
  if(type==='artifact')return (n.type==='agent'||n.type==='script'||n.type==='command')&&n.executionScope!=='repositories';
  return true;
}
function clearedRoutingSummary(n,conditioned){
  const parts=[];
  if(conditioned.length)parts.push(lfT(`${conditioned.length} 条分支条件`,`${conditioned.length} branch ${conditioned.length===1?'condition':'conditions'}`));
  if(n.defaultTarget)parts.push(lfT('默认分支','default branch'));
  return parts.join(lfT('和',' and '));
}
function confirmRepositoryScopeSwitch(n,conditioned){
  return afConfirm({title:lfT('切换到每个代码仓库？','Switch to each repository?'),message:lfT(`仓库级脚本不能按路由标签或 JSON 产物选路，切换后会清除该节点的${clearedRoutingSummary(n,conditioned)}。`,`Repository-level scripts cannot route by route labels or JSON artifacts. Switching will clear this step's ${clearedRoutingSummary(n,conditioned)}.`),danger:true,confirmText:lfT('清除并切换','Clear and switch'),cancelText:lfT('保持当前范围','Keep current scope')});
}
function clearRoutingForRepositoryScope(n,conditioned){
  conditioned.forEach(edge=>{delete edge.condition});
  n.defaultTarget='';
  clearInvalidDefaultTargets(state.workflow);
}
function flowRoutingPane(n){
  const approval=n.type==='approval';
  const outgoing=approval?[]:(state.workflow.edges||[]).filter(e=>e.source===n.id);
  const incoming=(state.workflow.edges||[]).filter(e=>e.target===n.id);
  const hasRouting=outgoing.length>1||incoming.length>1||outgoing.some(e=>e.condition)||!!n.defaultTarget||
    (!!n.joinRule&&n.joinRule!=='all_success');
  if(!hasRouting)return '';
  const warning=incoming.length>1&&(!n.joinRule||n.joinRule==='all_success')&&flowHasConditionalAncestor(n.id,state.workflow.edges||[])?`<p class="prop-hint">${lfT('此节点汇合条件分支；默认规则会在任一上游跳过时跳过本节点。','This step joins conditional branches. With the default rule, it is skipped whenever any upstream step is skipped.')}</p>`:'';
  const byId=new Map(state.workflow.nodes.map(x=>[x.id,x]));
  const options=outgoing.map(e=>`<option value="${escapeHTML(e.target)}" ${n.defaultTarget===e.target?'selected':''}>${escapeHTML(byId.get(e.target)?.name||e.target)}</option>`).join('');
  const rows=outgoing.map((e,edgeIndex)=>{
    const c=e.condition||{},isDefault=n.defaultTarget===e.target;
    const routeAllowed=flowRouteOptionAllowed(n,'route'),artifactAllowed=flowRouteOptionAllowed(n,'artifact');
    return `<div class="fd-field" data-route-edge="${escapeHTML(e.id)}" data-route-edge-index="${edgeIndex}"><label>→ ${escapeHTML(byId.get(e.target)?.name||e.target)}</label><select class="select" data-route-field="type" ${isDefault?'disabled':''}><option value="" ${!c.type?'selected':''}>${lfT('无条件','Unconditional')}</option><option value="route" ${c.type==='route'?'selected':''} ${routeAllowed?'':'disabled'}>${lfT('路由标签','Route label')}${routeAllowed?'':lfT('（仅支持 Run 级 Agent/脚本节点）',' (run-level Agent/script steps only)')}</option><option value="artifact" ${c.type==='artifact'?'selected':''} ${artifactAllowed?'':'disabled'}>${lfT('JSON 产物字段','JSON artifact field')}${artifactAllowed?'':lfT('（仅支持 Run 级 Agent/脚本节点）',' (run-level Agent/script steps only)')}</option></select>${c.type==='route'?`<input class="input" data-route-field="values" value="${escapeHTML((c.values||[]).join(', '))}" placeholder="${lfT('标签，多个用逗号分隔','Labels, separated by commas')}">`:''}${c.type==='artifact'?`<input class="input" data-route-field="artifact" value="${escapeHTML(c.artifact||'')}" placeholder="${lfT('已声明的产物名称','Declared artifact name')}"><input class="input" data-route-field="pointer" value="${escapeHTML(c.pointer||'')}" placeholder="${lfT('JSON Pointer，例如 /size','JSON Pointer, e.g. /size')}"><input class="input" data-route-field="equals" value="${escapeHTML(JSON.stringify(c.equals===undefined?'':c.equals))}" placeholder='${lfT('JSON 值，例如 "small"','JSON value, e.g. "small"')}'>`:''}${isDefault?`<p class="prop-hint">${lfT('所有条件均未命中时走此分支。','Taken when none of the conditions match.')}</p>`:''}</div>`;
  }).join('');
  return `<section class="fd-sec"><div class="fd-sec-h"><span class="fd-sec-t">${lfT('分支与汇合','Branches and joins')}</span></div><div class="fd-sec-b"><div class="fd-field"><label>${lfT('汇合规则','Join rule')}</label><select class="select" data-p="joinRule"><option value="" ${!n.joinRule||n.joinRule==='all_success'?'selected':''}>${lfT('全部上游成功','All upstream steps succeed')}</option><option value="none_failed_min_one_success" ${n.joinRule==='none_failed_min_one_success'?'selected':''}>${lfT('至少一个成功，允许其他分支跳过','At least one succeeds; other branches may be skipped')}</option></select>${warning}</div>${rows}${outgoing.length?`<div class="fd-field"><label>${lfT('默认分支','Default branch')}</label><select class="select" data-p="defaultTarget"><option value="">${lfT('不设置','Not set')}</option>${options}</select><p class="prop-hint">${lfT('默认分支应选择无条件连线；没有命中且未设置默认分支时节点失败。','Choose an unconditional connection as the default branch. If no condition matches and no default branch is set, the step fails.')}</p></div>`:''}${n.type==='script'?`<p class="prop-hint">${lfT('脚本通过环境变量 LOOPFORGE_ROUTE_FILE 指定的文件提交 JSON，例如 {"route":"small"}。','The script submits JSON through the file named by the LOOPFORGE_ROUTE_FILE environment variable, e.g. {"route":"small"}.')}</p>`:''}</div></section>`;
}
function renderProperties(){
  const host=$('#properties');if(!host)return;
  const n=state.workflow?.nodes.find(node=>node.id===state.selectedNode);
  if(!n){setFlowDrawer(false);return}
  const kind=flowNodeKind(n),ro=flowReadOnly();
  const same=host.dataset.node===n.id,scroll=same?host.querySelector('.fd-db')?.scrollTop||0:0;
  const active=same&&host.contains(document.activeElement)?document.activeElement:null;
  const focusKey=active?.dataset?.p||'',caret=focusKey&&typeof active.selectionStart==='number'?[active.selectionStart,active.selectionEnd]:null;
  if(kind==='preview')renderPreviewBuildProperties(host,n);
  else{
    ensureNodeDefaults(n);
    const sopChoices=sopWorkflowChoices(state.workflow.id);
    const sopSelect=n.type==='sop'?`<div class="fd-field"><label>${lfT('要跑的 LOOP','LOOP to run')}</label><select class="select" data-p="sopWorkflowId"><option value="">${lfT('选择一条已有流程','Select an existing LOOP')}</option>${sopChoices.map(w=>`<option value="${escapeHTML(w.id)}" ${w.id===n.sopWorkflowId?'selected':''}>${escapeHTML(w.name)}</option>`).join('')}</select><p class="prop-hint">${escapeHTML((sopChoices.find(w=>w.id===n.sopWorkflowId)||{}).description||lfT('这条 LOOP 会作为子流程跑完，声明的产物交给下一步。','This LOOP runs to completion as a sub-flow, and its declared artifacts pass to the next step.'))}</p></div><div class="fd-field"><label>${lfT('交给下一步的产物','Artifacts passed to the next step')}</label><p class="prop-hint">${lfT('子 LOOP 成功后，下列文件会出现在本节点，供下一步读取。留空则收下子流程交出的全部产物。','After the sub-LOOP succeeds, the files below appear on this step for the next step to read. Leave empty to accept every artifact the sub-flow delivers.')}</p><div id="artifactContractRows">${artifactRowsHTML(n)}</div><button type="button" class="fd-btn ghost sm" id="addSOPHandoff">${flowPalette.icon('plus',13)}<span>${lfT('增加下游产物','Add downstream artifact')}</span></button></div>`:'';
    const scriptLines=(n.script||'').trim()?n.script.trim().split('\n').length:0;
    const scriptCountText=scriptLines?lfT(`已编写 ${scriptLines} 行 (${n.scriptLanguage==='python'?'Python':'Shell'})`,`${scriptLines} ${scriptLines===1?'line':'lines'} written (${n.scriptLanguage==='python'?'Python':'Shell'})`):lfT('未配置 (点击编写)','Not configured (click to edit)');
    const scriptPreview=scriptLines?`<div class="script-snippet-preview" id="previewScriptNodeEditor" title="${lfT('点击在代码编辑器中修改','Click to edit in code editor')}"><code>${escapeHTML(n.script.slice(0, 120))}${n.script.length>120?'…':''}</code></div>`:'';
    const scriptPane=n.type==='script'?`<div class="fd-row2"><div class="fd-field"><label>${lfT('脚本语言','Script language')}</label><select class="select" data-p="scriptLanguage"><option value="shell" ${n.scriptLanguage!=='python'?'selected':''}>Shell</option><option value="python" ${n.scriptLanguage==='python'?'selected':''}>Python</option></select></div><div class="fd-field"><label>${lfT('执行范围','Scope')}</label><select class="select" data-p="executionScope"><option value="run" ${n.executionScope!=='repositories'?'selected':''}>${lfT('Run 工作区','Run workspace')}</option><option value="repositories" ${n.executionScope==='repositories'?'selected':''}>${lfT('每个代码仓库','Each repository')}</option></select></div></div><div class="fd-field"><label>${lfT('脚本内容','Script content')}</label><button type="button" class="script-editor-launch-btn btn-open-code-editor" id="openScriptNodeEditor"><span>${flowPalette.icon('code',14)} ${lfT('打开代码编辑器编写脚本','Open code editor to write script')}</span><span class="script-btn-badge">${scriptCountText}</span></button>${scriptPreview}<p class="prop-hint">${lfT('逐仓库执行时会自动进入每个仓库根目录，无需手写 cd。','When running per repository, the script starts in each repository root, so you do not need to write cd.')}</p></div>`:'';
    const approvalPane=n.type==='approval'?`<div class="fd-field"><label>${lfT('需要确认什么（可选）','What to confirm (optional)')}</label><textarea class="input" rows="4" data-p="taskPrompt" placeholder="${lfT('例如：检查 MR 的改动范围和测试结果，确认可以上线','e.g. Check the MR scope and test results, and confirm it is ready to ship')}">${escapeHTML(n.taskPrompt||'')}</textarea><p class="prop-hint">${lfT('确认步骤会停在「待我确认」，批准后才继续；这段说明会和上下游一起展示给确认人。','The approval step pauses at "Needs my review" and continues only after approval. This note is shown to the approver together with the upstream and downstream steps.')}</p></div><div class="fd-field"><label>${lfT('当前连接','Current connections')}</label>${flowGateConnectionList(flowGateConnections(n))}<p class="prop-hint">${lfT('若希望门禁控制某一步，请在画布上把门禁连到对应的前后步骤。','Connect the gate to the appropriate steps to control when they run.')}</p></div>`:'';
    const nodePromptPane=n.type==='agent'?flowFold('nodePrompt',lfT('节点提示词','Step prompt'),lfT('本节点额外要求','Extra requirements for this step'),`<div class="fd-field"><label>${lfT('本节点补充提示词（可选）','Additional prompt for this step (optional)')}</label><textarea class="input" rows="4" data-p="nodePrompt" placeholder="${lfT('例如：只检查登录限流相关代码，并补充边界测试','e.g. Only check the login rate-limiting code and add boundary tests')}">${escapeHTML(n.nodePrompt||'')}</textarea><p class="prop-hint">${lfT('执行时会追加到角色 Prompt 后面；同一个角色可以在不同节点使用不同要求。','Appended to the role prompt at run time, so the same role can have different requirements in different steps.')}</p></div>`,false):'';
    const scriptArtifacts=n.type==='script'?`<div class="fd-field"><label>${lfT('本节点产物契约','Artifact contract for this step')}</label><div id="artifactContractRows">${artifactRowsHTML(n)}</div><button type="button" class="fd-btn ghost sm" id="addSOPHandoff">${flowPalette.icon('plus',13)}<span>${lfT('增加产物','Add artifact')}</span></button></div>`:'';
    const knowledgeBtn=n.type==='agent'?`<div class="fd-field"><button type="button" id="nodeKnowledgeRefs" class="fd-btn ghost sm">${flowPalette.icon('layers',13)}<span>${lfT(`关联知识库 · ${(n.knowledgeRefs||[]).length}`,`Linked knowledge bases · ${(n.knowledgeRefs||[]).length}`)}</span></button><p class="prop-hint">${lfT('为当前节点指定要检索的个人知识库连接器（若角色开启了「接入我的知识库」则自动取并集，同一连接器以节点指定的子知识库范围为准），引用会标记在产物里。','Pick the personal knowledge base connectors this step should search. If the role has "Connect my knowledge base" on, the two sets are merged, and for the same connector the sub-knowledge-base scope set on the step wins. Citations are marked in the artifacts.')}</p></div>`:'';
    const main=`<section class="fd-sec"><div class="fd-sec-h"><span class="fd-sec-t">${lfT('主配置','Main settings')}</span></div><div class="fd-sec-b">${n.type==='agent'?agentBindCard(n)+knowledgeBtn:''}${sopSelect}${scriptPane}${approvalPane}${nodePromptPane}${scriptArtifacts}</div></section>`;
    const gates=n.type==='agent'?flowFold('gates',lfT('校验顺序','Check order'),lfT(`${effectiveNodeArtifacts(n,workflowAgent(n.agentId)).length} 产物 · ${roleGates(workflowAgent(n.agentId)).length} 门禁`,`${effectiveNodeArtifacts(n,workflowAgent(n.agentId)).length} artifacts · ${roleGates(workflowAgent(n.agentId)).length} gates`),nodeGatePane(n),false):'';
    const wantReject=state.flowWantReject??(n.onFailure==='reject');
    const stale=n.rejectTo&&!flowRejectTargetOK(n.id,n.rejectTo)?state.workflow.nodes.find(x=>x.id===n.rejectTo):null;
    const targets=flowRejectTargets(n).map(x=>`<option value="${escapeHTML(x.id)}" ${x.id===n.rejectTo?'selected':''}>${escapeHTML(x.name)}</option>`).join('')+(stale?`<option value="${escapeHTML(stale.id)}" selected disabled>${escapeHTML(stale.name)}${lfT('（不在上游，请改选）',' (not upstream; pick another)')}</option>`:'');
    const fail=`<section class="fd-sec"><div class="fd-sec-h"><span class="fd-sec-t">${lfT('失败后','On failure')}</span></div><div class="fd-sec-b"><div class="fd-seg fd-seg-full" role="radiogroup" aria-label="${lfT('失败后','On failure')}"><button type="button" role="radio" data-fail="fail" class="${wantReject?'':'active'}" aria-checked="${!wantReject}">${flowPalette.icon('stop',13)}<span>${lfT('停下来','Stop')}</span></button><button type="button" role="radio" data-fail="reject" class="${wantReject?'active':''}" aria-checked="${wantReject}">${flowPalette.icon('rotate',13)}<span>${lfT('打回重做','Send back for rework')}</span></button></div>${wantReject?`<div class="fd-field"><label>${lfT('打回到','Send back to')}</label><select id="rejectTarget" class="select"><option value="">${flowRejectTargets(n).length?lfT('请选择上游步骤','Select an upstream step'):lfT('没有可打回的上游步骤','No upstream steps to send back to')}</option>${targets}</select><p class="prop-hint">${lfT('只能打回到上游步骤：重置目标步骤及其下游后重跑。也可以从节点的「失败打回」出口直接拖线。','You can only send back to an upstream step: the target and everything downstream of it are reset and rerun. You can also drag a line from the step\'s "Send back on failure" outlet.')}</p></div>`:`<p class="prop-hint">${lfT('重试用尽后标记失败；运行页可以人工通过该节点继续下游。','Marked as failed once retries run out; on the run page, a person can pass the step to continue downstream.')}</p>`}</div></section>`;
    const metric=n.type==='sop'?`<p class="prop-hint">${lfT('子 LOOP 容器不重复计入阶段耗时；请在子流程的实际执行节点上标注统计阶段。','The sub-LOOP container is not counted again toward stage time. Tag the metrics stage on the steps that actually run inside the sub-flow.')}</p>`:`<div class="fd-field"><label>${lfT('效能统计阶段','Metrics stage')}</label><select class="select" data-p="metricStage"><option value="" ${!n.metricStage?'selected':''}>${lfT('未标注（旧流程兼容推断）','Untagged (inferred for legacy LOOPs)')}</option><option value="clarification" ${n.metricStage==='clarification'?'selected':''}>${lfT('需求澄清','Requirement clarification')}</option><option value="development" ${n.metricStage==='development'?'selected':''}>${lfT('研发','Development')}</option><option value="testing" ${n.metricStage==='testing'?'selected':''}>${lfT('测试','Testing')}</option><option value="none" ${n.metricStage==='none'?'selected':''}>${lfT('不计入阶段耗时','Not counted toward stage time')}</option></select><p class="prop-hint">${lfT('保存后的新 Run 会冻结此标记；历史 Run 不会被新配置改写。','New runs after saving freeze this tag; past runs are not rewritten by the new setting.')}</p></div>`;
    const adv=flowFold('adv',lfT('高级','Advanced'),lfT('重试 · 返工 · 统计','Retries · rework · metrics'),`<div class="fd-row2"><div class="fd-field"><label>${lfT('单轮最多试几次','Max attempts per round')}</label><input class="input" type="number" min="1" max="9" data-p="maxAttempts" value="${n.maxAttempts||1}"></div><div class="fd-field"><label>${lfT('最多返工几轮','Max rework rounds')}</label><input class="input" type="number" min="1" max="20" data-p="maxReworks" value="${n.maxReworks||3}"></div></div><div class="fd-field"><label>${lfT('返工策略','Rework strategy')}</label><select class="select" data-p="retryStrategy"><option value="targeted_fix" ${n.retryStrategy!=='full_redo'?'selected':''}>${lfT('只修失败项','Fix failed items only')}</option><option value="full_redo" ${n.retryStrategy==='full_redo'?'selected':''}>${lfT('整步重做','Redo entire step')}</option></select></div>${n.type==='script'?`<label class="fd-check"><input type="checkbox" data-p="runOnWorkspaceRebuild" ${n.runOnWorkspaceRebuild?'checked':''}><span>${lfT('工作区重建时先执行（脚本需可重复执行）','Run first when the workspace is rebuilt (the script must be safe to rerun)')}</span></label>`:''}${metric}`,false);
    host.innerHTML=`${flowDrawerHead(n,kind,FLOW_NODE_TYPES[kind].label)}<div class="fd-db">${main}${gates}${fail}${flowRoutingPane(n)}${adv}</div><div class="fd-df"><span class="fd-df-hint"><kbd>F2</kbd> ${lfT('重命名','Rename')} · <kbd>⌘D</kbd> ${lfT('复制','Copy')} · <kbd>Del</kbd> ${lfT('删除','Delete')} · <kbd>⌘Z</kbd> ${lfT('撤销','Undo')}</span></div>`;
    bindNodeProperties(host,n);
    host.querySelector('#nodeKnowledgeRefs')?.addEventListener('click',()=>window.editKnowledgeRefs(state.workflow.projectId||state.projectFilter,n.knowledgeRefs||[],refs=>{
      if(flowReadOnly() || !state.workflow?.nodes.includes(n))throw new Error(lfT('流程版本已切换，请重新选择知识库','The LOOP version has changed. Select the knowledge bases again'));
      flowHistory.record();n.knowledgeRefs=refs;dirty();renderProperties();
    }));
  }
  host.querySelector('#closeNodeDrawer')?.addEventListener('click',closeNodeDrawer);
  const del=host.querySelector('#deletePropertyNode');if(del)del.onclick=()=>removeNode(n.id);
  host.querySelectorAll('[data-fold]').forEach(d=>d.addEventListener('toggle',()=>{(state.flowFolds||(state.flowFolds={}))[d.dataset.fold]=d.open}));
  if(ro)host.querySelectorAll('.fd-db input,.fd-db select,.fd-db textarea,.fd-db button:not(#openBoundAgent):not(#openBoundAgentValidation),.fd-dh-name,#deletePropertyNode').forEach(el=>el.disabled=true);
  flowPalette.paint(host);
  const body=host.querySelector('.fd-db');if(body&&scroll)body.scrollTop=scroll;
  const refocus=focusKey&&host.querySelector(`[data-p="${focusKey}"]`);
  if(refocus){refocus.focus({preventScroll:true});if(caret)try{refocus.setSelectionRange(caret[0],caret[1])}catch{}}
  setFlowDrawer(true,n.id);
}
function bindNodeProperties(host,n){
  host.querySelectorAll('[data-route-edge]').forEach(row=>{
    const edge=state.workflow.edges.filter(e=>e.source===n.id)[Number(row.dataset.routeEdgeIndex)];if(!edge)return;
    row.querySelectorAll('[data-route-field]').forEach(el=>el.onchange=()=>{
      const key=el.dataset.routeField;flowHistory.record();
      if(key==='type'){
        if(el.value==='route'&&!flowRouteOptionAllowed(n,'route')){toast(lfT('子 SOP 或仓库级脚本不能配置路由标签','Sub-SOPs and repository-level scripts cannot use route labels'));renderProperties();return}
        if(el.value==='artifact'&&!flowRouteOptionAllowed(n,'artifact')){toast(lfT('子 SOP 或仓库级脚本不能配置 JSON 产物选路','Sub-SOPs and repository-level scripts cannot route by JSON artifact'));renderProperties();return}
        edge.condition=el.value?{type:el.value,...(el.value==='route'?{values:[]}:{artifact:'',pointer:'',equals:''})}:undefined;clearInvalidDefaultTargets(state.workflow);renderProperties()
      }
      else if(key==='values')edge.condition.values=el.value.split(',').map(x=>x.trim()).filter(Boolean);
      else if(key==='equals'){try{edge.condition.equals=JSON.parse(el.value)}catch{toast(lfT('比较值需要是有效 JSON，例如 "small"','The comparison value must be valid JSON, e.g. "small"'));return}}
      else edge.condition[key]=el.value;
      dirty();renderCanvas();
    });
  });
  host.querySelectorAll('[data-p]').forEach(el=>el.oninput=async()=>{
    const key=el.dataset.p;
    // A repository-scoped script cannot select a branch, so keeping the old
    // conditions would only fail at save time. Offer to clear them instead of
    // leaving a greyed-out option next to a condition nothing can evaluate.
    if(key==='executionScope'&&el.value==='repositories'){
      const conditioned=(state.workflow.edges||[]).filter(edge=>edge.source===n.id&&edge.condition);
      if(conditioned.length||n.defaultTarget){
        if(!await confirmRepositoryScopeSwitch(n,conditioned)){renderProperties();return}
        flowHistory.record({merge:`p:${n.id}:${key}`});
        clearRoutingForRepositoryScope(n,conditioned);
        n[key]=el.value;
        toast(lfT('已清除该节点的分支条件：仓库级脚本不能选路','Branch conditions on this step were cleared: repository-level scripts cannot route'));
        dirty();renderProperties();renderCanvas();return;
      }
    }
    if(key!=='sopWorkflowId')flowHistory.record({merge:`p:${n.id}:${key}`});
    n[key]=el.type==='checkbox'?el.checked:el.type==='number'?Number(el.value):el.value;
    if(key==='defaultTarget'){
      if(n.defaultTarget){const edge=state.workflow.edges.find(e=>e.source===n.id&&e.target===n.defaultTarget);if(edge)delete edge.condition}
      clearInvalidDefaultTargets(state.workflow);
    }
    dirty();
    if(['agentId','executionScope','defaultTarget','joinRule'].includes(key))renderProperties();
    renderCanvas();
  });
  const sopSel=host.querySelector('[data-p="sopWorkflowId"]');
  const renderedSOPId=n.sopWorkflowId;
  if(sopSel)sopSel.onchange=()=>{
    flowHistory.record();
    const choices=sopWorkflowChoices(state.workflow.id);
    const prev=choices.find(w=>w.id===renderedSOPId);
    const artifactKey=list=>JSON.stringify((list||[]).map(a=>[a.name||'',a.path||'']));
    n.sopWorkflowId=sopSel.value;
    const wf=choices.find(w=>w.id===n.sopWorkflowId);
    if(wf&&(!(n.artifactOutputs||[]).length||(prev&&artifactKey(n.artifactOutputs)===artifactKey(sopDeclaredArtifacts(prev)))))n.artifactOutputs=sopDeclaredArtifacts(wf);
    // i18n:zh-compat default step names created in Chinese mode or by older versions
    if(wf&&(!n.name||n.name==='LOOP 节点'||n.name==='SOP 节点'||n.name==='LOOP step'||n.name==='SOP step'||n.name===prev?.name))n.name=wf.name;
    dirty();renderProperties();renderCanvas();
  };
  host.querySelector('#addSOPHandoff')?.addEventListener('click',()=>{flowHistory.record();n.artifactOutputs=n.artifactOutputs||[];n.artifactOutputs.push({name:'',path:'',mediaType:'text/markdown',required:true});renderProperties();dirty()});
  if(['sop','script'].includes(n.type))bindArtifactRows(host,n);
  const openBound=$('#openBoundAgent');if(openBound)openBound.onclick=()=>{const agent=workflowAgent(n.agentId);if(!agent)return;if(!catalogGeneric(state.workflow))switchView('agents');openAgentWizard(agent,2)};
  const openBoundValidation=$('#openBoundAgentValidation');if(openBoundValidation)openBoundValidation.onclick=()=>{const agent=workflowAgent(n.agentId);if(!agent)return;if(!catalogGeneric(state.workflow))switchView('agents');openAgentWizard(agent,3)};

  host.querySelectorAll('[data-fail]').forEach(b=>b.onclick=()=>{
    if(b.dataset.fail==='fail'){state.flowWantReject=false;if(!setRejectTo(n.id,'')&&n.onFailure==='reject'){n.onFailure='fail';dirty()}renderProperties();return}
    state.flowWantReject=true;renderProperties();host.querySelector('#rejectTarget')?.focus();
  });
  const reject=$('#rejectTarget');if(reject)reject.onchange=e=>{state.flowWantReject=null;setRejectTo(n.id,e.target.value)};
  const openScriptBtn=$('#openScriptNodeEditor');
  const previewScriptBtn=$('#previewScriptNodeEditor');
  const triggerScriptEditor=()=>{
    const lang=n.scriptLanguage==='python'?'python':'shell';
    openCodeEditorModal({
      title:lfT(`步骤脚本 · ${n.name||'脚本节点'}`,`Step script · ${n.name||'Script step'}`),
      subtitle:lfT(`节点执行脚本 (${lang==='python'?'Python 3':'Shell'})`,`Script this step runs (${lang==='python'?'Python 3':'Shell'})`),
      language:lang,
      value:n.script||'',
      onSave:(newVal, newLang)=>{
        flowHistory.record();
        n.script=newVal;
        if(newLang==='python'||newLang==='shell')n.scriptLanguage=newLang;
        renderProperties();renderCanvas();
        dirty();
      }
    });
  };
  if(openScriptBtn) openScriptBtn.onclick=triggerScriptEditor;
  if(previewScriptBtn) previewScriptBtn.onclick=triggerScriptEditor;
}
function dirty(){
  state.workflowDirty=true;renderFlowHeader();flowViewport.renderMinimap();
  if($('#flowCheckPanel')?.hidden===false)setFlowView('check');
}
function markWorkflowClean(){state.workflowDirty=false;state.workflowSaved=clone(state.workflow);renderFlowHeader();rememberOpenWorkflow()}
async function discardWorkflow(){
  if(!state.workflowDirty||!state.workflowSaved)return;
  if(!(await afConfirm({title:lfT('放弃修改','Discard changes'),message:lfT('放弃未保存的修改，恢复到上次保存？','Discard unsaved changes and restore the last saved version?'),danger:true,confirmText:lfT('放弃修改','Discard changes')})))return;
  state.workflow=clone(state.workflowSaved);state.selectedNode=null;state.connectFrom=null;state.connectCursor=null;state.renamingNode=null;markWorkflowClean();flowHistory.clear();renderAll();toast(lfT('已取消修改','Changes discarded'));
}
async function saveWorkflow(){
  if(catalogGeneric(state.workflow)&&!isPlatformAdmin()){toast(lfT('通用模板为只读，请先「复制到本项目」再修改','Starter templates are read-only. Use "Copy to this project" before editing.'));throw new Error('generic LOOP is read-only')}
  if(catalogForeign(state.workflow?.projectId)){toast(lfT('这是其他项目的共享 LOOP，请先复制到本项目再改','This LOOP is shared from another project. Copy it to this project before editing.'));throw new Error('shared LOOP is read-only')}
  if(state.workflow?.preview?.enabled&&workflowPreviewExecutor(state.workflow)&&state.workflow.preview.model===''){
    const workflow=state.workflow;
    await loadExecutorModelCatalogs();
    if(state.workflow!==workflow)throw new Error(lfT('LOOP 已切换，请重新保存','The LOOP has changed. Save again'));
    const executorId=workflowPreviewExecutor(workflow);
    if(executorConfigured(executorId)&&!workflow.preview.model){
      const model=defaultPreviewModel(executorId);
      if(!model){
        const message=lfT('请选择构建静态站点的模型','Select a model to build the static site');
        toast(message);
        throw new Error(message);
      }
      workflow.preview.model=model;
    }
  }
  try{const saved=await api('/api/workflows',{method:'PUT',body:JSON.stringify(state.workflow)});state.workflow=clone(saved);const i=state.data.workflows.findIndex(w=>w.id===saved.id);if(i>=0)state.data.workflows[i]=clone(saved);else state.data.workflows.unshift(clone(saved));markWorkflowClean();renderWorkflowMeta();renderSOPCatalog();renderCanvas();renderProperties();toast(lfT('LOOP 草稿已保存','LOOP draft saved'));return saved}catch(e){if(e.message.includes('revision conflict')){if(state.workflow?.id)void syncWorkflowFromServer(state.workflow.id,{applyIfClean:false});toast(lfT('保存冲突：其他人已更新该 LOOP，请重新选择后合并','Save conflict: someone else updated this LOOP. Reselect it and merge your changes'))}else if(e.message!=='shared LOOP is read-only'&&e.message!=='generic LOOP is read-only')toast(e.message);throw e}}
function sopSandboxChoices(){
  return (state.data.sandboxes||[]).filter(s=>s.id&&catalogVisible(s.projectId,s.shared));
}
function sopSandboxOptions(choices=sopSandboxChoices()){
  return [{id:SOP_AUTO_SANDBOX,name:sopAutoSandboxLabel()},...choices];
}
function sopSandboxOptionsHTML(options){
  return options.map(s=>`<option value="${escapeHTML(s.id)}">${escapeHTML(s.name||s.id)}${catalogForeign(s.projectId)?lfT(' · 共享',' · Shared'):''}</option>`).join('');
}
function defaultSOPSandbox(choices=sopSandboxChoices(),preferredId){
  return choices.find(s=>s.id===preferredId)||choices.find(s=>catalogOwned(s.projectId))||choices[0];
}
function syncSOPSandboxSelection(){
  const select=$('#sopCreateSandbox'),template=(state.data.workflows||[]).find(w=>w.id===state.sopTemplate);
  const choices=sopSandboxChoices(),sameSource=select.dataset.source===state.sopTemplate&&select.dataset.project===state.projectFilter;
  const options=choices.length?sopSandboxOptions(choices):[];
  const missingTemplateSandbox=!template?.autoSelectSandbox&&template?.sandboxProfileId&&!catalogGeneric(template)&&!choices.some(s=>s.id===template.sandboxProfileId);
  let selected;
  if(sameSource||template?.autoSelectSandbox)selected=options.find(s=>s.id===(sameSource?select.value:SOP_AUTO_SANDBOX));
  else if(!missingTemplateSandbox)selected=defaultSOPSandbox(choices,template?.sandboxProfileId);
  select.innerHTML=`<option value="">${escapeHTML(lfT('请选择运行沙箱','Select a sandbox'))}</option>`+sopSandboxOptionsHTML(options);
  select.value=selected?.id||'';
  select.dataset.source=state.sopTemplate;select.dataset.project=state.projectFilter;
  select.disabled=!choices.length;
  select.onchange=()=>syncSOPSandboxSelection();
  $('#sopFinish').disabled=!selected;
  $('#sopSandboxHint').textContent=!choices.length
    ?lfT('当前项目没有可用的运行沙箱，请先配置或请管理员共享一个沙箱，再点击「刷新沙箱」。','No sandbox is available for this project. Configure one or ask an administrator to share one, then refresh sandboxes.')
    :!selected&&missingTemplateSandbox?lfT('模板原有沙箱不可用，请重新选择运行沙箱。','The template sandbox is unavailable. Select a replacement sandbox.')
    :!selected?lfT('请选择运行沙箱。','Select a sandbox.')
    :selected.id===SOP_AUTO_SANDBOX?lfT('每次运行时按项目和任务选择沙箱。','Choose a sandbox for the project and task at run time.')
    :lfT('选择此 LOOP 使用的运行环境，创建后仍可在流程设置中修改。','Choose the execution environment for this LOOP. You can change it in LOOP settings later.');
}
async function refreshSOPSandboxes(){
  const button=$('#sopRefreshSandboxes');button.disabled=true;
  try{
    state.data.sandboxes=await api('/api/sandboxes');
    // Empty installations can acquire a first sandbox without losing form input.
    const select=$('#sopCreateSandbox');
    if(!select.value)delete select.dataset.source;
    syncSOPSandboxSelection();
  }catch(err){toast(err.message)}finally{button.disabled=false}
}
function newWorkflow(){
  const sandbox=defaultSOPSandbox();
  if(!sandbox)return openSOPWizard();
  state.workflow={id:uid('sop'),name:lfT('未命名 LOOP','Untitled LOOP'),version:1,revision:0,status:'draft',projectId:state.projectFilter||'',shared:false,owner:'',tags:[],description:'',sandboxProfileId:sandbox.id,nodes:[],edges:[]};state.selectedNode=null;rememberOpenWorkflow();renderAll();dirty();
}
function openSOPWizard(){
  const f=$('#sopCreateForm');f.reset();delete $('#sopCreateSandbox').dataset.source;
  const importFromChat=$('#sopImportFromChat');
  importFromChat.textContent=lfT('从对话导入 SOP','Import a SOP from a conversation');
  $('#sopImportFromChatHint').textContent=lfT('打开项目对话，在 SOP 附件旁选择「存为流程草稿」。','Open a project conversation and select “Save as workflow draft” next to the SOP attachment.');
  importFromChat.onclick=async()=>{
    if(['name','owner','description','tags'].some(field=>f.elements[field]?.value.trim())&&!await afConfirm({
      message:lfT('搜索会话会退出新建向导，并放弃当前填写的内容。','Searching conversations will discard the information entered in this wizard.'),
      confirmText:lfT('搜索会话','Search conversations'),
    }))return;
    $('#sopCreateModal').classList.remove('open');
    openNativeChatSearch();
  };
  $('#sopRefreshSandboxes').onclick=refreshSOPSandboxes;
  const generic=(state.data.workflows||[]).filter(w=>catalogGeneric(w));
  const recommended=(state.data.workflows||[]).filter(w=>!catalogGeneric(w)&&w.status!=='archived'&&['issue-fix-production','requirement-development-production'].includes(w.id));
  const fallback=(state.data.workflows||[]).find(w=>!catalogGeneric(w)&&w.status==='published');
  const choices=[...generic,...recommended,...(fallback&&!recommended.some(w=>w.id===fallback.id)?[fallback]:[])];
  state.sopTemplate=choices[0]?.id||'blank';
  $('#sopTemplateChoices').innerHTML=choices.map((w,index)=>`<label class="template-choice ${index===0?'active':''}"><input type="radio" name="template" value="${escapeHTML(w.id)}" ${index===0?'checked':''}><span class="template-icon">${catalogGeneric(w)?lfT('通','G'):w.id.includes('issue')?lfT('修','F'):w.id.includes('requirement')?lfT('需','R'):'▤'}</span><div><b>${escapeHTML(w.name)}</b><p>${escapeHTML(w.description||lfT('复制生产模板','Copy of a production template'))}</p><small>${catalogGeneric(w)?lfT('通用 · 所有项目可用 · ','Starter · available to all projects · '):''}${lfT(`推荐 · ${w.nodes?.length||0} 个节点`,`Recommended · ${w.nodes?.length||0} ${(w.nodes?.length||0)===1?'step':'steps'}`)}</small></div></label>`).join('')+`<label class="template-choice ${choices.length?'':'active'}"><input type="radio" name="template" value="blank" ${choices.length?'':'checked'}><span class="template-icon blank">＋</span><div><b>${lfT('从空白开始','Start from blank')}</b><p>${lfT('仅适合需要完全自定义的流程','Only for fully custom LOOPs')}</p><small>${lfT('高级方式 · 0 个节点','Advanced · 0 steps')}</small></div></label>`;
  $('#sopTemplateChoices').querySelectorAll('input').forEach(input=>input.onchange=()=>{$$('#sopTemplateChoices .template-choice').forEach(x=>x.classList.toggle('active',x.contains(input)));state.sopTemplate=input.value;syncSOPSandboxSelection()});
  setSOPWizardStep(1);$('#sopCreateModal').classList.add('open');setTimeout(()=>f.elements.name.focus(),0)}
function setSOPWizardStep(step){
  const f=$('#sopCreateForm');
  syncSOPSandboxSelection();
  if(step>1&&state.sopWizardStep===1&&!f.elements.name.value.trim())return toast(lfT('先填写一个便于团队识别的流程名称','Enter a LOOP name your team can recognize first'));
  state.sopWizardStep=Math.max(1,Math.min(3,step));
  f.querySelectorAll('.wizard-pane').forEach(p=>p.classList.toggle('active',Number(p.dataset.step)===state.sopWizardStep));
  f.querySelectorAll('[data-step-target]').forEach(b=>b.classList.toggle('active',Number(b.dataset.stepTarget)<=state.sopWizardStep));
  $('#sopPrev').disabled=state.sopWizardStep===1;
  $('#sopNext').hidden=state.sopWizardStep===3;
  $('#sopNext').textContent=state.sopWizardStep===1?lfT('选择流程模板','Choose LOOP template'):lfT('查看创建摘要','Review summary');
  $('#sopFinish').hidden=state.sopWizardStep===1;
  $('#sopFinish').textContent=state.sopWizardStep===2?lfT('使用此模板创建','Use this template'):lfT('创建并进入设计器','Create and open designer');
  $('#sopStepHint').textContent=state.sopWizardStep===1?lfT('填写基本信息即可开始','Fill in the basics to get started'):state.sopWizardStep===2?lfT('选择最接近的模板，后续仍可修改','Pick the closest template; you can change it later'):lfT('确认后进入可视化设计器','Confirm to open the visual designer');
  if(state.sopWizardStep!==3)return;
  const template=state.data.workflows.find(w=>w.id===state.sopTemplate);
  const sandbox=sopSandboxOptions().find(s=>s.id===f.elements.sandboxProfileId.value);
  $('#sopCreateSummary').innerHTML=`<div><span>${lfT('流程名称','LOOP name')}</span><b>${escapeHTML(f.elements.name.value)}</b></div><div><span>${lfT('负责人','Owner')}</span><b>${escapeHTML(f.elements.owner.value||lfT('暂未指定','Not specified'))}</b></div><div><span>${lfT('创建方式','Create as')}</span><b>${template?lfT(`基于「${escapeHTML(template.name)}」`,`Based on "${escapeHTML(template.name)}"`):lfT('空白流程','Blank LOOP')}</b></div><div><span>${escapeHTML(lfT('运行沙箱','Run sandbox'))}</span><b>${escapeHTML(sandbox?.name||lfT('未选择','Not selected'))}</b></div><div><span>${lfT('初始结构','Initial structure')}</span><b>${lfT(`${template?.nodes?.length||0} 个节点 · ${template?.edges?.length||0} 条依赖`,`${template?.nodes?.length||0} ${(template?.nodes?.length||0)===1?'step':'steps'} · ${template?.edges?.length||0} ${(template?.edges?.length||0)===1?'dependency':'dependencies'}`)}</b></div>`;
}
async function createSOPFromWizard(e){
  e.preventDefault();
  const f=e.currentTarget,template=(state.data.workflows||[]).find(w=>w.id===state.sopTemplate);
  const name=f.elements.name.value.trim(),description=f.elements.description.value.trim(),owner=f.elements.owner.value.trim(),tags=f.elements.tags.value.split(',').map(x=>x.trim()).filter(Boolean);
  const sandboxId=f.elements.sandboxProfileId.value;
  if(!sopSandboxOptions().some(s=>s.id===sandboxId)){
    syncSOPSandboxSelection();
    return toast($('#sopSandboxHint').textContent);
  }
  try{
    let saved;
    if(catalogGeneric(template)){
      // A generic template brings its own roles, so it must be adopted through
      // the clone endpoint instead of being written as a bare workflow.
      if(!state.projectFilter)return toast(lfT('请先在顶部选择一个项目','Select a project at the top of the page first'));
      const request={id:uid('sop'),name,owner,projectId:state.projectFilter};
      setSOPSandboxChoice(request,sandboxId);
      saved=await api(`/api/workflows/${encodeURIComponent(template.id)}/clone`,{method:'POST',body:JSON.stringify(request)});
      if(description||owner||tags.length){
        const inherited=(saved.tags||[]).filter(tag=>tag.startsWith('generic-source:'));
        saved=await api('/api/workflows',{method:'PUT',body:JSON.stringify({...saved,name,description:description||saved.description,owner:owner||saved.owner,tags:tags.length?[...tags,...inherited]:saved.tags})});
      }
    }else{
      const workflow=template?clone(template):{nodes:[],edges:[]};
      Object.assign(workflow,{id:uid('sop'),name,description,owner,tags,status:'draft',version:1,revision:0,projectId:state.projectFilter||'',shared:false});
      setSOPSandboxChoice(workflow,sandboxId);
      delete workflow.createdAt;delete workflow.updatedAt;
      saved=await api('/api/workflows',{method:'PUT',body:JSON.stringify(workflow)});
    }
    const generic=catalogGeneric(template);
    if(generic)prepareWorkflowCopy(saved,true);
    else state.data.workflows.unshift(saved);
    state.workflow=clone(saved);state.selectedNode=null;markWorkflowClean();
    $('#sopCreateModal').classList.remove('open');renderAll();switchView('flow');
    if(generic)notifyWorkflowCopy(await reloadCopiedWorkflowRoles(saved),saved);
    else toast(lfT('LOOP 草稿已创建，请继续设计节点','LOOP draft created. Continue designing its steps'),'ok');
  }catch(err){
    toast(/sandbox profile.*not found/i.test(err.message)
      ?lfT('所选运行沙箱已不可用，请点击「刷新沙箱」后重新选择。','The selected sandbox is no longer available. Refresh sandboxes and select another one.')
      :err.message);
  }}
async function cloneWorkflow(id){
  const src=id?(state.data.workflows||[]).find(w=>w.id===id):state.workflow;
  if(!src?.id)return toast(lfT('先选择一条 LOOP','Select a LOOP first'));
  const projectId=state.projectFilter;
  if(!projectId)return toast(lfT('请先在顶部选择目标项目','Select the destination project at the top of the page first'));
  const project=(state.data.projects||[]).find(item=>item.id===projectId);
  const destination=project?.name||projectId;
  const name=await afPrompt({
    title:lfT('复制 LOOP','Copy LOOP'),
    message:lfT(`副本将保存到「${destination}」，仅该项目可见，可以独立编辑。请输入副本名称。`,`This creates an independently editable copy visible to the “${destination}” project. Enter a name for the copy.`),
    messageData:true,
    defaultValue:`${src.name} - ${lfT('副本','copy')}`
  });
  if(!name)return;
  const owner=await afPrompt({title:lfT('LOOP 负责人','LOOP maintainer'),message:lfT('请输入负责人（可留空）','Enter a maintainer (optional)'),defaultValue:src.owner||''});
  if(owner===null)return;
  try{
    const copied=await api(`/api/workflows/${encodeURIComponent(src.id)}/clone`,{method:'POST',body:JSON.stringify({id:uid('sop'),name,owner:owner||'',projectId})});
    prepareWorkflowCopy(copied,catalogGeneric(src));
    state.workflow=clone(copied);state.selectedNode=null;state.sopScope='project';markWorkflowClean();renderAll();
    switchView('flow');
    notifyWorkflowCopy(await reloadCopiedWorkflowRoles(copied),copied);
  }catch(e){toast(e.message)}
}

async function deleteWorkflow(id){
  const w=(state.data.workflows||[]).find(x=>x.id===id);
  if(!w)return toast(lfT('LOOP 不存在或已删除','The LOOP does not exist or was deleted'));
  if(!await afConfirm({title:lfT('删除 LOOP 确认','Delete LOOP?'),message:lfT(`确认删除 LOOP「${w.name}」？此操作不可恢复，关联的运行记录会保留但流程定义将移除。`,`Delete the LOOP "${w.name}"? This cannot be undone. Related run records are kept, but the LOOP definition is removed.`),confirmText:lfT('确认删除','Delete'),isDanger:true}))return;
  try{
    await api(`/api/workflows/${encodeURIComponent(id)}`,{method:'DELETE'});
    state.data.workflows=state.data.workflows.filter(x=>x.id!==id);
    if(state.workflow?.id===id){state.workflow=null;state.selectedNode=null;markWorkflowClean()}
    renderSOPCatalog();renderWorkflowMeta();
    toast(lfT('LOOP 已删除','LOOP deleted'))
  }catch(e){toast(e.message||lfT('删除失败','Delete failed'))}}
async function publishWorkflow(){
  if(workflowPublishing||!workflowNeedsPublish())return;
  if(catalogGeneric(state.workflow)&&!isPlatformAdmin())return toast(lfT('通用模板为只读，请先「复制到本项目」再发布','Starter templates are read-only. Use "Copy to this project" before publishing.'));
  workflowPublishing=true;renderFlowHeader();
  try{
    const id=state.workflow.id;
    if(state.workflowDirty||!state.workflow.revision)await saveWorkflow();
    const published=await api(`/api/workflows/${encodeURIComponent(id)}/publish`,{method:'POST',body:'{}'});
    const i=state.data.workflows.findIndex(w=>w.id===published.id);if(i>=0)state.data.workflows[i]=clone(published);
    if(state.workflow?.id===id){state.workflow=clone(published);markWorkflowClean();renderWorkflowMeta()}
    renderSOPCatalog();toast(lfT(`已发布 v${published.version}`,`Published v${published.version}`));
  }catch(e){if(!e.message.includes('revision conflict'))toast(e.message)}
  finally{workflowPublishing=false;renderFlowHeader()}
}
