// Evolution review workbench: problems, content diffs and per-sample replays share the existing proposal and evidence APIs.
// Icons come from Harness UI (MIT); see harness-ui-LICENSE.txt.
function evoReviewIcon(name){return `<svg class="agent-icon evo-review-icon harness-icon" data-icon="${name}" aria-hidden="true"></svg>`}
function evoReviewVersionHTML(asset,p,finding){
  if(!asset)return '';
  const version=p?.baseVersion?`v${p.baseVersion}`:lfT('修改前','Before'),after=p?.releasedVersion?`v${p.releasedVersion}`:lfT('修改稿','Draft');
  const workflows=evoFindingWorkflows(finding).map(w=>w.name);
  const object=`${evoKindLabel(asset.assetKind)} · ${asset.assetName||asset.assetId}`;
  const workflow=workflows.length===1?`<span>LOOP · ${escapeHTML(workflows[0])}</span>`:workflows.length>1?`<span data-tooltip="${escapeHTML(workflows.join('、'))}">${lfT(`${workflows.length} 个 LOOP`,`${workflows.length} LOOP${workflows.length===1?'':'s'}`)}</span>`:'';
  return `${workflow}<span>${escapeHTML(object)}</span>${p?`<span>${version}</span>${evoReviewIcon('arrow-right')}<span>${after}</span>`:''}`;
}
function evoReviewDiffPreview(lines){
  let oldLine=0,newLine=0;
  const shown=new Map();
  for(const [kind,text] of lines){
    if(kind!=='add')oldLine++;
    if(kind!=='del')newLine++;
    if(kind!=='ctx'&&text.trim()&&!shown.has(kind)){
      shown.set(kind,[text,kind==='add'?newLine:oldLine]);
    }
  }
  return ['del','add'].filter(kind=>shown.has(kind)).map(kind=>{
    const [text,line]=shown.get(kind);
    return `<div class="evo-diff-preview-line ${kind}"><span>${line}</span><b aria-label="${kind==='add'?lfT('新增','Added'):lfT('删除','Removed')}">${kind==='add'?'+':'−'}</b><code>${escapeHTML(text)}</code></div>`;
  }).join('');
}
function evoReviewChangeHTML(m,p){
  const hasChange=!!p?.candidateContent;
  const stats=hasChange?evoDiffStats(p.baseContent,p.candidateContent):{add:0,del:0};
  const lines=hasChange?evoLineDiff(p.baseContent,p.candidateContent):[];
  const titles=[p?.baseVersion?`v${p.baseVersion}`:lfT('原版','Original'),p?.releasedVersion?`v${p.releasedVersion}`:lfT('修改稿','Draft')];
  const collapse=evoReviewDiffPreview(lines);
  const open=m.diffExpanded||m.diffContext||m.diffSplit;
  const body=!hasChange?`<div class="evo-review-empty">${p?.status==='drafting'?lfT('正在生成修改…','Generating draft…'):lfT('暂无正文修改','No content changes')}</div>`:
    !open&&collapse?collapse:m.diffSplit?evoBeforeAfterHTML(p,!!m.diffContext,!m.diffContext,false):
    evoDiffHTML(p.baseContent||'',p.candidateContent,!!m.diffContext,false,!m.diffContext,titles);
  const reason=p?.review?.reason||p?.review?.changes?.[0]?.reason||p?.rationale||'';
  const contextLabel=m.diffContext?lfT('收起未修改内容','Hide unchanged content'):lfT('显示未修改内容','Show unchanged content');
  return `<header class="evo-review-filebar"><h2>${evoReviewIcon('edit')}${lfT('指令修改','Instruction changes')}</h2>${hasChange?`<div>
      <span class="evo-good" aria-label="${lfT(`新增 ${stats.add} 行`,`${stats.add} line${stats.add===1?'':'s'} added`)}">+${stats.add}</span><span class="evo-bad" aria-label="${lfT(`删除 ${stats.del} 行`,`${stats.del} line${stats.del===1?'':'s'} removed`)}">−${stats.del}</span>
      <button type="button" class="kb-btn quiet small" data-evo-diff-expand aria-expanded="${!!open}" aria-controls="evoReviewDiff">${open?lfT('收起 Diff','Collapse diff'):lfT('完整 Diff','Full diff')}</button>
    </div>`:''}</header>
    ${reason?`<p class="evo-story-change-reason" data-tooltip="${escapeHTML(reason)}">${escapeHTML(evoStoryBrief(reason,100))}</p>`:''}
    ${hasChange&&open?`<div class="evo-diff-preview-tools">
      <button type="button" class="kb-btn quiet small" data-evo-diff-context aria-pressed="${!!m.diffContext}">${contextLabel}</button>
      <button type="button" class="kb-btn quiet small" data-evo-diff-split aria-pressed="${!!m.diffSplit}">${m.diffSplit?lfT('合并对比','Unified view'):lfT('并排对比','Side by side')}</button>
    </div>`:''}
    <div class="evo-review-diff${open?' is-expanded':''}${m.diffSplit?' is-split':''}" id="evoReviewDiff">${body}</div>`;
}
function evoReviewProblemsHTML(m,p){
  const r=m.row,issues=evoStoryCurrentIssues(m,p);
  const list=issues.map(issue=>`<button type="button" class="evo-review-problem" data-tooltip="${escapeHTML(issue.title)}" data-evo-related-finding="${escapeHTML(issue.f.id)}" data-cluster="${escapeHTML(issue.key)}" aria-pressed="${issue.f.id===r?.f.id&&issue.key===r?.key}">${evoReviewIcon('alert')}<span><b>${escapeHTML(issue.title)}</b><small>${lfT(`${issue.c.runs||0} 次运行`,`${issue.c.runs||0} run${(issue.c.runs||0)===1?'':'s'}`)}</small></span>${evoReviewIcon('arrow-right')}</button>`).join('');
  const records=r?`<details class="evo-detail-more" id="evoRunDetails"><summary>${lfT('运行记录','Run records')}</summary><div id="evoRunPreview" class="evo-run-preview"></div><select class="kb-input" aria-label="${lfT('运行结果','Run result')}" data-evo-record-status><option value="">${lfT('全部结果','All results')}</option><option value="failed">${lfT('失败','Failed')}</option><option value="succeeded">${lfT('成功','Succeeded')}</option><option value="reworked">${lfT('返工后成功','Succeeded after rework')}</option><option value="unavailable">${lfT('记录不可用','Record unavailable')}</option></select><div id="evoFindingRecords" aria-live="polite"></div></details><details class="evo-detail-more" id="evoDiagnosisDetails"><summary>${lfT('诊断与处理','Diagnosis and handling')}</summary>${evoFindingStats(r)}<div class="evo-finding-actions">${evoIssueState(r.f)==='done'?`<span>${escapeHTML(r.f.closeNote||lfT('已归档','Archived'))}</span>`:`<button type="button" class="kb-btn small" data-evo-snooze="${escapeHTML(r.f.id)}" data-days="${evoSnoozed(r.f)?0:EVO_SNOOZE_DAYS}"${r.f.status!=='open'?' disabled':''}>${evoSnoozed(r.f)?lfT('取消暂缓','Cancel snooze'):lfT('暂缓 7 天','Snooze for 7 days')}</button>${evoDismissButtonHTML(r.f)}`}</div></details>`:'';
  return `<header class="evo-review-filebar"><span>${evoReviewIcon('alert')}${lfT('问题','Problems')}</span><span class="evo-muted">${issues.length}</span></header>${list||`<div class="evo-review-empty">${lfT('未关联问题','No linked problems')}</div>`}<div class="evo-review-records">${records}</div>`;
}
// Keep the whole-run score captured at validation time; pending / blocked results must not be drawn as failures through the default score=0.
function evoReviewScoreHTML(score,ready=true){
  const valid=ready&&Number.isInteger(score)&&score>=0&&score<=2;
  const [icon,tone,label]=!valid?['clock','',lfT('未完成或未记录','Incomplete or not recorded')]:score===2?['check','evo-good',lfT('一次成功','First-pass success')]:score===1?['refresh','evo-review-warn',lfT('返工后成功','Success after rework')]:['close','evo-bad',lfT('失败','Failed')];
  return `<span class="evo-review-result ${tone}" role="img" aria-label="${label}" data-tooltip="${label}">${evoReviewIcon(icon)}</span>`;
}
function evoReviewReplayTable(m,wide=false){
  const records=m.proposal?.replays||[],visible=records.filter(r=>m.compareFilter==='all'||r.outcome===m.compareFilter);
  if(!records.length)return `<div class="evo-review-empty">${lfT('暂无验证样本','No validation samples')}</div>`;
  return `<table class="evo-review-results"><caption class="evo-review-sr">${lfT('验证时的原运行评分与回放评分','Original run scores and replay scores at validation time')}</caption><thead><tr><th>${lfT('样例','Sample')}</th><th data-tooltip="${lfT('创建验证时保存的原运行评分','Original run score saved when the validation was created')}">${lfT('原运行','Original run')}</th><th>${lfT('回放','Replay')}</th>${wide?`<th>${lfT('结果','Result')}</th>`:''}</tr></thead><tbody>${visible.map((replay,index)=>{
    const record=m.data?.items?.find(r=>r.runId===replay.sourceRunId),label=record?.issueTitle||replay.sourceRunId?.slice(-10)||lfT(`样例 ${index+1}`,`Sample ${index+1}`);
    const ready=!!evoTime(replay.finishedAt)&&!!replay.outcome&&replay.outcome!=='blocked';
    return `<tr class="${m.evidence?.type==='replay'&&m.evidence.id===replay.id?'is-selected':''}"><td><button type="button" data-evo-evidence-replay="${escapeHTML(replay.id)}" aria-pressed="${m.evidence?.type==='replay'&&m.evidence.id===replay.id}" data-tooltip="${escapeHTML(label)} · ${escapeHTML(replay.sourceRunId||label)}">${evoReviewIcon('doc')}<span>${escapeHTML(label)}</span></button></td><td>${evoReviewScoreHTML(replay.sourceScore)}</td><td>${evoReviewScoreHTML(replay.score,ready)}</td>${wide?`<td>${replay.outcome?evoStatusBadge(EVO_OUTCOMES,replay.outcome):`<span class="evo-muted">${lfT('待判定','Pending verdict')}</span>`}</td>`:''}</tr>`;
  }).join('')||`<tr><td colspan="${wide?4:3}" class="evo-muted">${lfT('无此类结果','No results of this type')}</td></tr>`}</tbody></table>`;
}
function evoReviewValidationHTML(p){
  const s=p?.summary||{},records=p?.replays||[];
  const counts=[['all',lfT('全部','All'),records.length],['fixed',lfT('修复','Fixed'),s.fixed],['regressed',lfT('退化','Regressed'),s.regressed],['unchanged',lfT('保持','Unchanged'),s.unchanged],['changed',lfT('结论改变','Verdict changed'),s.changed],['blocked',lfT('阻塞','Blocked'),s.blocked]].filter(([key,,n])=>key==='all'||n);
  return `<header class="evo-review-filebar"><span>${evoReviewIcon('flask')}${lfT('历史验证','Validation history')}</span><span class="${s.passed?'evo-good':'evo-muted'}">${s.passed?evoReviewIcon('check'):evoReviewIcon('clock')}${s.finished||0} / ${s.total||records.length}</span></header><div class="evo-sample-filters" role="group" aria-label="${lfT('验证样本筛选','Filter validation samples')}">${counts.map(([key,label,n])=>`<button type="button" data-evo-sample-filter="${key}" aria-pressed="${(evo.modal?.compareFilter||'all')===key}">${label}<span>${n||0}</span></button>`).join('')}</div><div id="evoValidationList"></div><details class="evo-review-reason"><summary>${lfT('验证口径','How validation is scored')}</summary><p>${lfT('评分为创建验证时的整次运行结果。评分改善表示本样本改善；“保持”不表示输出完全相同。','Scores are whole-run results captured when the validation was created. A better score means this sample improved; "Unchanged" does not mean the output is identical.')}</p><p>${lfT('下方节点输出为当前可读取的记录，原运行重试后可能变化。','Step outputs below are the records currently available and may change if the original run is retried.')}</p>${s.verdict?`<p>${escapeHTML(evoResultText(s.verdict))}</p>`:''}${p?.error?`<p class="evo-bad">${escapeHTML(p.error)}</p>`:''}</details>`;
}
function evoReviewTrafficHTML(p){
  const c=p.canary,activeTrial=p.status==='canary'&&!!c,percent=activeTrial?Number(c.percent)||0:100;
  const options=EVO_CANARY_PERCENTS.map(value=>`<option value="${value}"${value===percent?' selected':''}>${value}%</option>`).join('');
  const setting=activeTrial&&c.status==='running'?`<div class="evo-traffic-setting">
    <select id="evoTrafficPercent" class="kb-input" aria-label="${lfT('灰度流量','Canary traffic')}">${options}</select>
    <button type="button" class="kb-btn quiet small" data-evo-traffic-apply="${escapeHTML(p.id)}" disabled>${lfT('调整比例','Adjust percentage')}</button>
  </div>`:'';
  return `<div id="evoTrafficBlock" hidden>
    <div class="evo-traffic-track" role="img" aria-label="${lfT(`${percent}% 新运行使用${activeTrial?'修改稿':'新版本'}`,`${percent}% of new runs use the ${activeTrial?'draft':'new version'}`)}">
      <span style="width:${Math.max(0,Math.min(100,percent))}%"></span>
    </div>
    <div class="evo-traffic-legend"><span>${activeTrial?lfT('试用版','Trial version'):lfT('新版','New version')} ${percent}%</span><span>${lfT('原版','Original')} ${100-percent}%</span></div>
    ${setting}
  </div>`;
}
function evoReviewTrialHTML(p){
  const c=p?.canary,w=p?.watch,trial=!!c&&!w;
  if(!trial&&!w)return '';
  const arms=trial?[[c.control,lfT('原版','Original')],[c.canary,lfT('试用版','Trial version')]]:[[w.baseline,lfT('发布前','Before release')],[w.current,lfT('发布后','After release')]];
  return `<section class="evo-review-trial"><header>${evoReviewIcon('flask')}<b>${trial?lfT('试用','Trial'):lfT('发布后观察','Post-release watch')}</b>${evoStatusBadge(trial?EVO_CANARY_STATUS:EVO_WATCH_STATUS,trial?c.status:w.status)}</header>${evoReviewTrafficHTML(p)}<table><thead><tr><th></th><th>${lfT('运行','Runs')}</th><th>${lfT('一次成功','First-pass success')}</th></tr></thead><tbody>${arms.map(([a,label])=>`<tr><td>${label}</td><td>${a?.runs||0}${trial?` / ${c.minRuns}`:''}</td><td>${a?.runs>0&&Number.isFinite(a.clean)?`${a.clean}/${a.runs}`:'—'}</td></tr>`).join('')}</tbody></table>${!trial&&!w.baselineReady?`<small class="evo-muted">${lfT('发布前基线未就绪','Pre-release baseline not ready')}</small>`:''}${(trial?c.verdict:w.verdict)?`<details><summary>${lfT('判定','Verdict')}</summary><p>${escapeHTML(trial?c.verdict:w.verdict)}</p></details>`:''}</section>`;
}
function evoReviewDetailHTML(m,p){return evoStoryDetailHTML(m,p)}

function evoReviewOutputHTML(node,error){
  if(error)return `<p class="evo-muted">${lfT('记录不可用：','Record unavailable: ')}${escapeHTML(error)}</p>`;
  if(!node)return `<p class="evo-muted">${lfT('未跑到此节点或无记录','This step did not run or has no record')}</p>`;
  const text=node.output||node.error||node.gateResult?.summary||node.feedback||'',long=text.length>400||text.split('\n').length>8;
  return `${evoNodeSideHTML({status:node.status,rework:node.reworkCount,decision:node.gateResult?.decision})}${text?`<div class="evo-review-output"><pre class="evo-output-excerpt" tabindex="0">${escapeHTML(text)}</pre>${long?`<button type="button" class="evo-review-expand" data-evo-output-expand aria-expanded="false">${lfT('展开记录','Expand record')}</button>`:''}</div>`:`<p class="evo-muted">${lfT('未记录输出','No output recorded')}</p>`}`;
}
// Structured output is compared by real field values only; when the fields cannot be fully enumerated, fall back to the raw record without inferring business meaning.
function evoReviewJSONChanges(before,after){
  function fields(text){
    if(typeof text!=='string'||text.length>20000)return null;
    let value;try{value=JSON.parse(text)}catch{return null}
    if(!value||typeof value!=='object'||Array.isArray(value))return null;
    const out=new Map();let overflow=false;
    function visit(item,path){
      if(item&&typeof item==='object'&&!Array.isArray(item)&&Object.keys(item).length&&path.length<5){for(const [key,v] of Object.entries(item))visit(v,[...path,key]);return}
      if(out.size>=24){overflow=true;return}
      out.set(JSON.stringify(path),{path:path.join('.'),value:JSON.stringify(item),text:typeof item==='string'?item:JSON.stringify(item)});
    }
    visit(value,[]);return overflow?null:out;
  }
  const a=fields(before),b=fields(after);if(!a||!b)return null;
  const rows=[];
  for(const key of new Set([...a.keys(),...b.keys()])){const old=a.get(key),next=b.get(key);if(old?.value!==next?.value){const sameText=old?.text===next?.text;rows.push({path:(next||old).path,before:sameText?old?.value:old?.text,after:sameText?next?.value:next?.text})}}
  return rows.length<=12?rows:null;
}
function evoReviewEvidenceHTML(m,data){
  if(data.record){
    const {record,run}=data,nodes=run.nodes&&!Array.isArray(run.nodes)?run.nodes:{},ids=Object.keys(nodes);
    const chosen=ids.includes(m.evidenceNode)?m.evidenceNode:ids.includes(record.nodeId)?record.nodeId:ids.find(id=>nodes[id].status==='failed')||ids[0]||'';m.evidenceNode=chosen;
    return `<div class="evo-review-evidence-meta">${evoEvidenceRunLink(record.runId,lfT('完整运行 ↗','Full run ↗'))}</div><div class="evo-evidence-signal"><p>${escapeHTML(record.detail||lfT('无信号摘要','No signal summary'))}</p></div><h4>${lfT('运行输入','Run input')}</h4><pre class="evo-output-excerpt" tabindex="0">${escapeHTML(run.input||lfT('未记录输入','No input recorded'))}</pre>${evoStoryNodePickerHTML(ids,chosen,run)}<section>${evoReviewOutputHTML(nodes[chosen])}</section>`;
  }
  const {replay,comparison,source,candidate}=data,chosen=evoStoryChosenNode(m,data);
  m.evidenceNode=chosen?.id||'';
  const ids=comparison.nodes.map(node=>node.id);
  const side=(title,data,id)=>`<section>
    <h4>${title} ${evoEvidenceRunLink(id,lfT('完整运行 ↗','Full run ↗'))}</h4>
    <h5>${lfT('运行输入','Run input')}</h5><pre class="evo-output-excerpt" tabindex="0">${escapeHTML(data.run?.input||lfT('未记录输入','No input recorded'))}</pre>
    <h5>${lfT('节点输出','Step output')}</h5>${evoReviewOutputHTML(data.run?.nodes?.[chosen?.id],data.error)}
  </section>`;
  return `${evoReplaySourceChanged(replay,source)?`<p class="evo-review-warn">${lfT('原运行状态已变化。此处展示最新记录，历史评分仍按验证时记录。','The original run has changed. The latest record is shown here; historical scores still reflect what was recorded at validation time.')}</p>`:''}
    ${replay.error?`<p class="evo-bad">${escapeHTML(replay.error)}</p>`:''}
    ${ids.length>1?evoStoryNodePickerHTML(ids,m.evidenceNode,{workflowSnapshot:{nodes:comparison.nodes}}):''}
    ${chosen?.reused?`<p class="evo-muted">${lfT('此节点沿用原结果，回放时未重跑。','This step reused the original result and was not re-run in the replay.')}</p>`:''}
    <div class="evo-output-pair">${side(lfT('原运行','Original run'),source,replay.sourceRunId)}${side(lfT('修改稿回放','Draft replay'),candidate,replay.runId)}</div>
    <div id="evoStoryArtifactEvidence"></div>
    <details class="evo-review-reason"><summary>${lfT('判定依据','Basis for verdict')}</summary>${evoReplayJudgmentHTML(replay,source)}${chosen?.source?.reason?`<p>${escapeHTML(chosen.source.reason)}</p>`:''}${chosen?.replay?.reason?`<p>${escapeHTML(chosen.replay.reason)}</p>`:''}</details>`;
}
document.addEventListener('click',event=>{
  const button=event.target.closest?.('[data-evo-diff-split],[data-evo-diff-context],[data-evo-diff-expand],[data-evo-output-expand],[data-evo-trial-close]');if(!button||button.disabled||!evo.modal)return;
  const m=evo.modal;
  if(button.hasAttribute('data-evo-trial-close')){$('#evoDetailCanary')?.close();return}
  if(button.hasAttribute('data-evo-output-expand')){const expanded=button.getAttribute('aria-expanded')!=='true';button.closest('.evo-review-output').classList.toggle('is-expanded',expanded);button.setAttribute('aria-expanded',String(expanded));button.textContent=expanded?lfT('收起记录','Collapse record'):lfT('展开记录','Expand record');return}
  const key=button.hasAttribute('data-evo-diff-split')?'diffSplit':button.hasAttribute('data-evo-diff-context')?'diffContext':'diffExpanded';
  if(key==='diffExpanded'){
    m.diffExpanded=!(m.diffExpanded||m.diffSplit||m.diffContext);
    if(!m.diffExpanded)m.diffSplit=m.diffContext=false;
  }else m[key]=!m[key];
  const selector=button.hasAttribute('data-evo-diff-split')?'[data-evo-diff-split]':button.hasAttribute('data-evo-diff-context')?'[data-evo-diff-context]':'[data-evo-diff-expand]';
  $('#evoLinkedChange').innerHTML=evoReviewChangeHTML(m,m.proposal);window.AgentFlowHarnessIcons?.hydrate($('#evoLinkedChange'));$(selector)?.focus({preventScroll:true});
});
