// Task brief, historical validation and per-sample details.
// Icons and components follow Harness UI (MIT); see harness-ui-LICENSE.txt.
function evoStoryBrief(value,limit=72){
  const text=String(value||'').trim().replace(/\s+/g,' ');
  const sentence=text.match(/^.*?(?:[。！？]|[.!?](?=\s|$))/u)?.[0]?.trim()||text;
  return [...sentence].length>limit?[...sentence].slice(0,limit).join('')+'…':sentence;
}
function evoStoryProblemText(m,p){
  const row=m.row;
  const raw=[p?.review?.problem,row?.title,row?.f?.summary,p?.title].find(value=>value?.trim()&&!/^\s*[·•]/.test(value));
  if(!/^agent submitted terminal failure:/i.test(raw?.trim()||''))return evoProblemText(raw);
  const check=evoStoryCurrentIssues(m,p).find(issue=>/^verification\s+.+?\s+command(?:\s|$)/i.test(issue.c.label||''));
  return check?.title||EVO_SIGNALS[row?.c?.kind]||lfT('节点执行失败','Step failed to run');
}
function evoStoryPoints(p){
  return (p?.review?.changes||[]).filter(x=>x&&x.before!==x.after&&
    (!x.before||p.baseContent?.includes(x.before))&&(!x.after||p.candidateContent?.includes(x.after))).slice(0,3);
}
function evoStoryCurrentIssues(m,p){
  const rows=evoGroupForAsset(p||m.row?.f)?.issues||[];
  return p?rows.filter(r=>r.f.id===p.findingId||r.f.proposalId===p.id):rows.filter(r=>r.f.id===m.row?.f.id);
}
function evoStoryProblemReplays(p){
  const seen=new Set();
  return (p?.replays||[]).filter(r=>r.sourceRunId&&['diagnosis','holdout'].includes(r.group)&&!seen.has(r.sourceRunId)&&seen.add(r.sourceRunId));
}
function evoStoryNodePickerHTML(ids,chosen,run){
  const nodes=run.workflowSnapshot?.nodes||[];
  const label=id=>{const node=nodes.find(n=>n.id===id);return node?.name&&node.name!==id?node.name:lfT(`执行节点 ${ids.indexOf(id)+1}`,`Step ${ids.indexOf(id)+1}`)};
  if(ids.length<=1)return ids.length?`<p class="evo-story-note" data-tooltip="${escapeHTML(chosen)}">${escapeHTML(label(chosen))}</p>`:'';
  return `<label class="evo-evidence-node-label">${lfT('执行节点','Step')}<select class="kb-input" data-evo-evidence-node>${ids.map(id=>`<option value="${escapeHTML(id)}"${id===chosen?' selected':''}>${escapeHTML(label(id))}</option>`).join('')}</select></label>`;
}
function evoStorySampleName(m,replay,index){
  const point=evoStoryPoints(m.proposal).find(x=>x.sourceRunIds?.includes(replay.sourceRunId));
  const record=m.data?.items?.find(r=>r.runId===replay.sourceRunId);
  const label=record?.issueTitle||point?.title;
  return label&&!/^\d+$/.test(label)?evoStoryBrief(label,32):`${EVO_GROUPS[replay.group]?.[0]||lfT('历史样例','Historical sample')} ${index+1}`;
}
function evoStoryProblemsHTML(m,p){
  const replays=evoStoryProblemReplays(p);
  if(replays.length)return replays.map((r,i)=>`<button type="button" class="evo-story-problem" data-evo-story-replay="${escapeHTML(r.id)}" aria-pressed="${m.evidence?.type==='replay'&&m.evidence.id===r.id}">${evoReviewIcon('alert')}<span><b>${escapeHTML(evoStorySampleName(m,r,i))}</b><small>${escapeHTML(evoHistoricalScore(r.sourceScore))} · ${escapeHTML(EVO_GROUPS[r.group]?.[0]||lfT('问题样例','Problem sample'))}</small></span></button>`).join('')+`<small class="evo-story-problem-scope">${lfT(`${replays.length} 条问题样例 · 不含后续建议`,`${replays.length} problem ${replays.length===1?'sample':'samples'} · follow-up suggestions excluded`)}</small>`;
  const issues=evoStoryCurrentIssues(m,p);
  return issues.map(issue=>`<button type="button" class="evo-story-problem" data-evo-related-finding="${escapeHTML(issue.f.id)}" data-cluster="${escapeHTML(issue.key)}" aria-pressed="${issue.f.id===m.row?.f.id&&issue.key===m.row?.key}">${evoReviewIcon('alert')}<span><b data-tooltip="${escapeHTML(issue.title)}">${escapeHTML(evoStoryBrief(issue.title,44))}</b><small>${lfT(`${issue.c.runs||0} 次运行`,`${issue.c.runs||0} ${(issue.c.runs||0)===1?'run':'runs'}`)}</small></span></button>`).join('')||`<p class="evo-story-empty">${lfT('暂无可用的问题样例','No problem samples available')}</p>`;
}
const EVO_STORY_OUTCOMES=[
  ['fixed',lfT('改善','Improved'),'ok','arrow-up'],['unchanged',lfT('保持','Unchanged'),'','arrow-right'],
  ['regressed',lfT('退化','Regressed'),'err','arrow-up'],['changed',lfT('结论变化','Verdict changed'),'info','refresh'],
  ['blocked',lfT('阻塞','Blocked'),'warn','alert']
];
function evoStoryHasScore(score){return Number.isInteger(score)&&score>=0&&score<EVO_SCORES.length}
function evoStoryEffectHTML(p){
  const rows=p?.replays||[];
  if(!rows.length)return '';
  const pairs=rows.filter(r=>evoTime(r.finishedAt)&&r.outcome&&r.outcome!=='blocked'&&
    evoStoryHasScore(r.sourceScore)&&evoStoryHasScore(r.score));
  const number=value=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(value);
  const token=value=>value>=1000?`${number(value/1000)}k`:number(value);
  const duration=ms=>{
    const seconds=ms/1000;
    return seconds<60?`${number(seconds)}s`:`${Math.floor(seconds/60)}m ${Math.floor(seconds%60)}s`;
  };
  const metrics=[
    [lfT('一次成功率','First-pass success rate'),r=>Number(r.sourceScore===2),r=>Number(r.score===2),n=>`${number(n*100)}%`,true],
    [lfT('平均 Token','Avg tokens'),r=>r.sourceMeasurements?.tokens,r=>r.replayMeasurements?.tokens,token],
    [lfT('平均工具调用','Avg tool calls'),r=>r.sourceMeasurements?.toolCalls,r=>r.replayMeasurements?.toolCalls,n=>lfT(`${number(n)} 次`,`${number(n)} calls`)],
    [lfT('平均执行耗时','Avg execution time'),r=>r.sourceMeasurements?.executionMs,r=>r.replayMeasurements?.executionMs,duration]
  ];
  const average=values=>values.reduce((sum,n)=>sum+n,0)/values.length;
  const width=(value,scale)=>Math.max(0,Math.min(100,value/scale*100));
  const cards=metrics.map(([label,before,after,format,rate])=>{
    const measured=pairs.map(r=>[before(r),after(r)]).filter(([a,b])=>Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&b>=0);
    if(!measured.length)return `<article class="evo-effect-card"><h3>${label}</h3><div class="evo-effect-empty">${lfT('暂无','None')}</div></article>`;
    const a=average(measured.map(row=>row[0])),b=average(measured.map(row=>row[1]));
    const change=rate?(b-a)*100:a?(b/a-1)*100:null;
    const sign=change===null?null:Math.round(change*10)/10;
    const tone=sign&&((rate?sign:-sign)>0)?'ok':sign?'err':'';
    const scale=rate?1:Math.max(1,a,b);
    return `<article class="evo-effect-card">
      <header><h3>${label}</h3>${sign!==null?kbBadge(`${sign>0?'+':''}${number(sign)}${rate?' pp':'%'}`,tone):''}</header>
      <div class="evo-effect-value" aria-label="${lfT(`原运行 ${format(a)}，回放 ${format(b)}`,`Original run ${format(a)}, replay ${format(b)}`)}"><span>${format(a)}</span><span aria-hidden="true">→</span><b>${format(b)}</b></div>
      <div class="evo-effect-bars" data-tone="${tone}" aria-hidden="true"><i style="width:${width(a,scale)}%"></i><i style="width:${width(b,scale)}%"></i></div>
      ${measured.length<pairs.length?`<small>${lfT(`${measured.length} 条有记录`,`${measured.length} with data`)}</small>`:''}
    </article>`;
  }).join('');
  return `<section id="evoStoryEffects" class="evo-story-section" aria-labelledby="evoEffectTitle">
    <header class="evo-story-section-head"><h2 id="evoEffectTitle">${evoReviewIcon('chart')}${lfT('修改效果','Effect of the change')}</h2><span class="evo-muted" data-tooltip="${lfT('消耗和耗时按回放执行范围对比，复用节点在两侧均排除。','Token and time figures compare the replayed scope only; reused steps are excluded on both sides.')}">${lfT(`${pairs.length}/${rows.length} 条可对比 · 回放`,`${pairs.length}/${rows.length} comparable · replay`)}</span></header>
    <div class="evo-effect-grid">${cards}</div>
  </section>`;
}
function evoStoryReplayTable(m){
  const all=m.proposal?.replays||[],list=all.filter(r=>m.compareFilter==='all'||r.outcome===m.compareFilter);
  if(!list.length)return `<p class="evo-story-empty">${lfT('暂无','None')}</p>`;
  return `<table class="evo-story-results">
    <caption class="evo-review-sr">${lfT('验证时保存的原运行与回放结果','Original run and replay results saved at validation time')}</caption>
    <thead><tr><th scope="col">${lfT('案例','Case')}</th><th scope="col">${lfT('结果','Result')}</th></tr></thead>
    <tbody>${list.map(r=>{
      const [key,label,tone,icon]=EVO_STORY_OUTCOMES.find(([key])=>key===r.outcome)||['pending',lfT('待判定','Pending'),'','clock'];
      const selected=m.evidence?.type==='replay'&&m.evidence.id===r.id;
      return `<tr data-evo-story-row="${escapeHTML(r.id)}" class="${selected?'is-selected':''}">
        <td><button type="button" aria-haspopup="dialog" aria-controls="evoEvidenceDialog" data-evo-story-replay="${escapeHTML(r.id)}" aria-pressed="${selected}">
          <span class="evo-story-case-mark">${evoReviewIcon(r.group==='pinned'?'pin':'doc')}</span>
          <span><b>${escapeHTML(evoStorySampleName(m,r,all.indexOf(r)))}</b></span>
        </button></td>
        <td class="evo-story-outcome" data-outcome="${key}">${kbBadge(`${evoReviewIcon(icon)}${label}`,tone)}</td>
      </tr>`;
    }).join('')}</tbody>
  </table>`;
}
function evoStoryValidationHTML(p,filter='all'){
  const title=`<h2 id="evoReplayTitle" tabindex="-1"><span class="evo-story-case-mark">${evoReviewIcon('flask')}</span>${lfT('回放案例','Replay cases')}</h2>`;
  const s=p?.summary,rows=p?.replays||[];
  if(!rows.length)return `${title}<p class="evo-story-empty">${lfT('暂无','None')}</p>`;
  const status=s?.passed?kbBadge(lfT('验证通过','Validation passed'),'ok'):p.status==='validating'?kbBadge(lfT('回放中','Replaying'),'info'):
    s&&s.finished>0&&s.finished>=s.total?kbBadge(lfT('验证未通过','Validation failed'),'err'):'';
  const counts=EVO_STORY_OUTCOMES.map(([key,label,tone,icon])=>[key,label,tone,icon,s?.[key]??rows.filter(r=>r.outcome===key).length]);
  return `${title}
    <div class="evo-story-validation-toolbar">
      <div class="evo-story-validation-summary">
        ${!status||p.status==='validating'?`<span>${lfT('已完成','Completed')} <b>${s?.finished??rows.filter(r=>evoTime(r.finishedAt)).length}/${s?.total||rows.length}</b></span>`:''}
        ${status}
      </div>
      <div class="evo-story-counts" role="group" aria-label="${lfT('按回放结果筛选','Filter by replay result')}">
        ${[['all',lfT('全部','All'),'','',rows.length],...counts.filter(([key,,,,count])=>['fixed','unchanged','regressed'].includes(key)||count||filter===key)].map(([key,label,,icon,count])=>
          `<button type="button" data-evo-sample-filter="${key}" data-outcome="${key}"${count?'':' data-empty'} aria-pressed="${filter===key}">
            ${icon?evoReviewIcon(icon):''}${label} ${count}
          </button>`
        ).join('')}
      </div>
    </div>
    <div id="evoComparisonList"></div>
    <footer class="evo-story-validation-foot">
      <details><summary>${lfT('案例从哪来','Where cases come from')}</summary><ul><li>${lfT('诊断：从问题运行中选，供改进器参考。','Diagnosis: picked from problem runs as a reference for the improver.')}</li><li>${lfT('留出：也来自问题运行，仅用于回放验证。','Holdout: also from problem runs, used only to validate by replay.')}</li><li>${lfT('回归：从近期成功的运行中选。','Regression: picked from recent successful runs.')}</li><li>${lfT('钉选：在运行详情手动固定的成功运行。','Pinned: successful runs you pinned manually in the run details.')}</li></ul></details>
      <details><summary>${lfT('判定口径','How results are judged')}</summary><p>${lfT('比较创建验证时的运行评分：失败、返工后成功、一次成功。保持不表示产物相同；历史结果不代表线上效果。','Compares the run scores recorded when validation was created: failed, succeeded after rework, succeeded first time. Unchanged does not mean identical output; historical results do not predict live performance.')}</p>${s?.verdict?`<p>${escapeHTML(evoResultText(s.verdict))}</p>`:''}</details>
    </footer>`;
}
const EVO_STORY_SOURCES=[
  ['node_failed','alert',lfT('失败案例','Failure cases')],['rework','refresh',lfT('返工案例','Rework cases')],
  ['user_feedback','user',lfT('用户反馈','User feedback')],['eval_low','chart',lfT('评测低分','Low evaluation scores')],['sop_detection','alert',lfT('LOOP 自动检测','LOOP auto-detection')]
];
function evoFindingPriorityHTML(finding){
  const label={high:lfT('高','High'),medium:lfT('中','Medium'),low:lfT('低','Low')}[finding?.severity];
  return label?`<span class="evo-priority" data-severity="${finding.severity}" aria-label="${lfT(`${label}优先级`,`${label} priority`)}">${label}</span>`:'';
}
function evoStorySourceExampleHTML(issues,kind){
  const issue=issues.find(r=>r.c.kind===kind);
  if(!issue)return '';
  const occurrence=issue.c.occurrences?.[0],runId=occurrence?.runId||issue.c.runId;
  return `<p>${escapeHTML(evoProblemText(occurrence?.detail||issue.title))}</p>${runId?evoEvidenceRunLink(runId,lfT('打开完整运行 ↗','Open full run ↗')):''}`;
}
function evoStoryProblemEvidenceHTML(m,p){
  const issues=evoStoryCurrentIssues(m,p),kinds=m.row?.f.triage?.kinds||{};
  const cards=EVO_STORY_SOURCES.map(([kind,icon,label])=>{
    const matches=issues.filter(r=>r.c.kind===kind);
    const count=kinds[kind]??(matches.length===1?matches[0].c.runs:0);
    const example=matches[0]?.title||'';
    return count>0||example?`<article class="evo-story-signal" data-signal="${kind}">
      <h3>${evoReviewIcon(icon)}${label}${count>0?`<b>${lfT(`${Number(count)} 次运行`,`${Number(count)} ${Number(count)===1?'run':'runs'}`)}</b>`:''}</h3>
      ${example?`<p data-tooltip="${escapeHTML(example)}">${escapeHTML(evoStoryBrief(example,50))}</p>`:''}
      ${example?`<button type="button" class="kb-btn quiet small" data-evo-source-example="${kind}" aria-expanded="${m.sourceKind===kind}" aria-controls="evoStorySourceExample">${kind==='user_feedback'?lfT('查看反馈','View feedback'):lfT('查看示例','View example')} ${evoReviewIcon('arrow-right')}</button>`:
        `<button type="button" class="kb-btn quiet small" data-evo-open-sources aria-controls="evoSourceDetails">${lfT('查看记录','View records')} ${evoReviewIcon('arrow-right')}</button>`}
    </article>`:'';
  }).filter(Boolean);
  if(!issues.length&&!cards.length)return '';
  const expanded=evoStorySourceExampleHTML(issues,m.sourceKind);
  return `<section class="evo-story-section evo-story-signal-section">
    <div class="evo-story-signals">${cards.join('')||`<article class="evo-story-signal">
      <h3>${evoReviewIcon('alert')}${lfT('关联问题','Related problems')} <b>${lfT(`${issues.length} 类`,`${issues.length} ${issues.length===1?'type':'types'}`)}</b></h3>
      <button type="button" class="kb-btn quiet small" data-evo-open-sources aria-controls="evoSourceDetails">${lfT('查看记录','View records')} ${evoReviewIcon('arrow-right')}</button>
    </article>`}</div>
    <div id="evoStorySourceExample" class="evo-story-source-example"${expanded?'':' hidden'}>${expanded}</div>
  </section>`;
}
function evoStoryReleaseAdvice(m,p){
  const scores=p.releaseEvaluation?.scores,canary=p.canary,version=m.liveVersion;
  const review=scores&&(scores.after<scores.threshold?lfT('修改稿低于评测通过线。','The draft is below the evaluation pass mark.'):scores.after<scores.before?lfT('修改稿评分低于原版。','The draft scores lower than the original.'):'');
  if(p.status==='released')return p.watch?.status==='degraded'?['err',lfT('建议回滚','Roll back recommended'),lfT('发布后检测到退化。','A regression was detected after release.')]:['ok',lfT('已发布','Published'),''];
  if(p.status==='rolled_back')return ['',lfT('已回滚','Rolled back'),''];
  if(p.status==='rejected')return ['',lfT('未采用','Not adopted'),''];
  if(p.status==='failed')return ['err',lfT('暂不发布','Hold release'),canary?.status==='failed'?lfT('试用检测到退化。','The trial detected a regression.'):lfT('查看上方失败原因。','See the failure reason above.')];
  if(p.status==='drafting'||p.status==='validating')return ['info',lfT('等待回放验证','Waiting for replay validation'),''];
  if(!p.summary?.passed)return ['warn',lfT('暂不发布','Hold release'),lfT('回放尚未通过。','Replay has not passed yet.')];
  if(!p.candidateContent)return ['warn',lfT('暂不发布','Hold release'),lfT('暂无修改稿。','No draft yet.')];
  if(evoGroupForAsset(p)?.conflict)return ['warn',lfT('暂不发布','Hold release'),lfT('此对象有并行修改。','Another change to this item is in progress.')];
  if(version?.liveHash&&version.liveHash!==p.baseHash)return ['err',lfT('暂不发布','Hold release'),lfT('线上正文已变化，请重新生成修改。','The live content has changed. Regenerate the change.')];
  if(p.status==='canary'&&canary?.status!=='passed'){
    return ['warn',lfT('继续试用','Continue trial'),canary?.minRuns>0?lfT(`每组达到 ${canary.minRuns} 次有效运行后判定。`,`Judged once each group reaches ${canary.minRuns} valid runs.`):lfT('等待试用结果。','Waiting for trial results.')];
  }
  if(p.summary.regressed>0)return ['warn',lfT('建议复核回放','Review the replay'),lfT('回放中有退化案例。','The replay has regressed samples.')];
  if(review)return ['warn',lfT('建议复核评分','Review the scores'),review];
  if(p.status==='pending')return ['info',lfT('建议先试用','Start a trial first'),lfT('回放已通过，可用新运行验证。','Replay passed. Verify it with new runs.')];
  if(!version?.liveHash)return ['warn',m.liveVersionError?lfT('请刷新版本','Refresh the version'):lfT('正在核对版本','Checking the version'),''];
  return scores?['ok',lfT('建议发布','Release recommended'),lfT('试用通过，评测达标。','Trial passed and the evaluation meets the bar.')]:['ok',lfT('试用通过','Trial passed'),''];
}
function evoStoryReleaseAdviceHTML(m,p){
  const [tone,title,note]=evoStoryReleaseAdvice(m,p);
  const icon=tone==='ok'?'check':tone==='err'?'alert':'clock';
  return `<div class="evo-release-advice" data-tone="${tone}"><strong>${evoReviewIcon(icon)}${title}</strong>${note?`<p>${note}</p>`:''}</div>`;
}
function evoStoryReleaseHTML(m,p){
  const evaluation=p.releaseEvaluation,scores=evaluation?.scores;
  const replay=p.replays?.find(r=>r.id===evaluation?.replayId);
  const sample=replay?evoStorySampleName(m,replay,p.replays.indexOf(replay)):'';
  const links=evaluation?`<div class="evo-release-eval-links">${[[lfT('原运行智能评测','Original run AI evaluation'),evaluation.sourceRunId],[lfT('回放智能评测','Replay AI evaluation'),evaluation.replayRunId]].map(([label,id])=>
    `<a href="#/runs/${encodeURIComponent(id)}" data-evo-record-run="${escapeHTML(id)}" data-evo-run-eval>${label} ↗</a>`).join('')}</div>`:'';
  const delta=scores?scores.after-scores.before:0;
  return `<section id="evoStoryRelease" class="evo-story-section evo-story-card" aria-labelledby="evoReleaseTitle">
    <header class="evo-story-section-head"><h2 id="evoReleaseTitle">${evoReviewIcon('sparkles')}${lfT('发布建议','Release recommendation')}</h2></header>
    <div id="evoReleaseAdvice" role="status">${evoStoryReleaseAdviceHTML(m,p)}</div>
    <div class="evo-release-eval">
      <div class="evo-release-eval-head"><b>${lfT('智能评测','AI evaluation')}</b>${scores?`<span>${lfT(`通过线 ${scores.threshold} 分`, `pass mark ${scores.threshold} pts`)}</span>`:''}</div>
      ${scores?`<div class="evo-release-score">
        <span>${lfT('原版','Original')} <b>${scores.before}</b></span><span aria-hidden="true">→</span><span>${lfT('修改稿','Draft')} <strong>${scores.after}</strong> ${lfT('分', 'pts')}</span>
        ${kbBadge(lfT(`${delta>0?'+':''}${delta} 分`,`${delta>0?'+':''}${delta} pts`),delta>0?'ok':delta<0?'err':'')}
      </div>
      <details id="evoReleaseEvalDetails">
        <summary>${lfT('查看评分明细','View score breakdown')}</summary>
        <p>${[sample,scores.model].filter(Boolean).map(escapeHTML).join(' · ')}</p>
        <table><thead><tr><th scope="col">${lfT('维度','Dimension')}</th><th scope="col">${lfT('权重','Weight')}</th><th scope="col">${lfT('原版','Original')}</th><th scope="col">${lfT('修改稿','Draft')}</th></tr></thead>
          <tbody>${scores.dimensions.map(d=>`<tr><th scope="row">${escapeHTML(d.name)}</th><td>${d.weight}%</td><td>${d.before}</td><td>${d.after}</td></tr>`).join('')}</tbody>
        </table>
        ${links}
      </details>`:`<p>${lfT('暂无可对比评分','No scores to compare yet')}${links?lfT('，请用同一模型评测两侧运行。','. Evaluate both runs with the same model.'):''}</p>${links}`}
    </div>
  </section>`;
}
function evoStoryDetailHTML(m,p){
  const asset=p||m.row?.f,group=evoGroupForAsset(asset);
  const problems=evoStoryProblemEvidenceHTML(m,p)||(!p?`
    <section class="evo-story-section">
      <header class="evo-story-section-head"><h2>${evoReviewIcon('alert')}${lfT('关联问题','Related problems')}</h2></header>
      <div id="evoStoryProblems" class="evo-story-problems">${evoStoryProblemsHTML(m,p)}</div>
    </section>`:'');
  return `
    <div id="evoReviewWorkbench" class="evo-review-workbench evo-story-workbench">
      <div id="evoProblemBox" class="evo-review-status" role="status">${p?.error?escapeHTML(p.error):''}</div>
      <div class="evo-story-layout">
        <div class="evo-story-main">
          <section id="evoFullChange" class="evo-story-section evo-story-card"><div id="evoLinkedChange">${evoReviewChangeHTML(m,p)}</div></section>
          <section id="evoValidationResults" class="evo-story-validation" aria-labelledby="evoReplayTitle">
            ${evoStoryValidationHTML(p,m.compareFilter)}
          </section>
          ${problems||m.row?`<details id="evoProblemEvidenceDetails" class="evo-story-expand">
            <summary>${lfT('查看问题证据','View problem evidence')}</summary>
            ${problems}
            ${m.row?`<details id="evoSourceDetails" class="evo-detail-more">
              <summary>${lfT('查看关联运行','View related runs')}</summary>
              <div id="evoProblemRecords">${evoReviewProblemsHTML(m,p)}</div>
            </details>`:''}
          </details>`:''}
        </div>
        ${p?`<aside class="evo-story-rail" aria-label="${lfT('修改效果与发布建议','Effect and release recommendation')}">${evoStoryEffectHTML(p)}${evoStoryReleaseHTML(m,p)}</aside>`:''}
      </div>
      <footer class="evo-review-footer">
        <span>${evoReviewIcon('history')}<span id="evoLiveVersion">${p?lfT('正在核对线上版本','Checking the live version'):lfT('尚无正文修改','No content changes yet')}</span></span>
        <div>${asset?`
          <button type="button" class="kb-btn quiet small" data-evo-queue="${escapeHTML(asset.assetKind)}" data-id="${escapeHTML(asset.assetId)}">${evoReviewIcon('queue')}${lfT('后续建议','Follow-ups')} ${evoFollowupCount(group)}</button>
          <button type="button" class="kb-btn quiet small" data-evo-asset="${escapeHTML(asset.assetKind)}" data-id="${escapeHTML(asset.assetId)}">${evoReviewIcon('history')}${lfT('版本','Versions')}</button>`:''}${p?`
          <button type="button" class="kb-btn quiet small" data-evo-process="${escapeHTML(p.id)}">${evoReviewIcon('queue')}${lfT('处理过程','Process')}</button>
          <button type="button" class="kb-btn quiet small" data-evo-detail-refresh aria-label="${lfT('刷新状态','Refresh status')}">${evoReviewIcon('refresh')}</button>`:''}
        </div>
      </footer>
      ${group?.conflict?`<p class="evo-bad evo-conflict-note">${lfT('同一对象存在并行修改，试用和发布已禁用。','Another change to this item is in progress, so trial and release are disabled.')}</p>`:''}
      <div id="evoTrialHost"></div>
    </div>`;
}
function evoStoryEvidenceDialogHTML(){
  return `<dialog id="evoEvidenceDialog" aria-labelledby="evoEvidenceTitle">
    <div class="evo-story-dialog-inner">
      <header class="evo-story-dialog-head">
        <div><span id="evoEvidenceCount"></span><h2 id="evoEvidenceTitle"></h2></div>
        <button type="button" class="kb-btn quiet small" data-evo-evidence-close aria-label="${lfT('关闭样例','Close sample')}">${evoReviewIcon('close')}</button>
      </header>
      <div id="evoStoryBehavior" aria-live="polite"></div>
      <details id="evoEvidenceDetails" class="evo-story-evidence-details">
        <summary>${lfT('运行输入与原始记录','Run input and raw record')}</summary>
        <div id="evoEvidenceBody" aria-live="polite"></div>
      </details>
    </div>
  </dialog>`;
}
function evoStoryUpdateSelection(m){
  const host=$('#evoEvidenceTitle');if(!host)return;
  const selected=m.evidence,replays=m.proposal?.replays||[];
  const index=selected?.type==='replay'?replays.findIndex(r=>r.id===selected.id):-1;
  const record=selected?.type==='run'?m.data?.items?.find(r=>r.runId===selected.id):null;
  host.textContent=index>=0?evoStorySampleName(m,replays[index],index):record?.issueTitle||lfT('问题运行','Problem run');
}
function evoOpenStoryEvidence(selection,button){
  const m=evo.modal,dialog=$('#evoEvidenceDialog');if(!m||!dialog||dialog.open)return;
  m.evidenceOpener=button||document.activeElement;
  $('#evoEvidenceDetails').open=false;
  m.evidenceNode='';
  dialog.showModal();
  $('[data-evo-evidence-close]')?.focus();
  evoSelectEvidence(selection);
}
function evoCloseStoryEvidence(m){
  if(evo.modal!==m||$('#evoEvidenceDialog')?.open)return;
  const selected=m.evidence,opener=m.evidenceOpener;
  m.evidence=null;m.evidenceRequest=null;m.evidenceData=null;m.evidenceOpener=null;
  evoRenderComparisonList(m);
  const row=selected?.type==='replay'&&$('#evoComparisonList')?.querySelector(`[data-evo-story-replay="${CSS.escape(selected.id)}"]`);
  (opener?.isConnected?opener:row||(selected?.type==='replay'?$('#evoReplayTitle'):$('#evoProblemEvidenceDetails > summary')))?.focus({preventScroll:true});
}
function evoStoryParseJSON(text){
  if(typeof text!=='string'||text.length>32768)return null;
  try{const v=JSON.parse(text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i,'$1'));return v&&typeof v==='object'&&!Array.isArray(v)?v:null}catch{return null}
}
// A line diagram is only valid when both outputs point verbatim into the same
// input. No log wording or test names are used to infer correctness.
function evoStoryLogEvidence(input,before,after){
  const value=evoStoryParseJSON(input),a=evoStoryParseJSON(before),b=evoStoryParseJSON(after),lines=value?.lines;
  if(!Array.isArray(lines)||!lines.length||lines.length>2000||!lines.every(l=>typeof l==='string'))return null;
  const valid=v=>Number.isInteger(v?.evidence?.line)&&v.evidence.line>0&&v.evidence.line<=lines.length&&typeof v.evidence.text==='string'&&v.evidence.text===lines[v.evidence.line-1];
  return valid(a)&&valid(b)?{lines,before:a.evidence.line,after:b.evidence.line}:null;
}
function evoStoryChosenNode(m,data){
  const nodes=data.comparison?.nodes||[];
  return nodes.find(n=>n.id===m.evidenceNode)||nodes.find(n=>n.shaped&&!n.reused)||nodes.find(n=>n.changed)||nodes[0];
}
function evoStoryOutputs(m,data){
  const chosen=evoStoryChosenNode(m,data),id=chosen?.id;
  const artifact=data.artifactEvidence?.[id]?.pairs?.find(x=>x.before!==undefined&&x.after!==undefined);
  return {chosen,before:artifact?.before??data.source?.run?.nodes?.[id]?.output,after:artifact?.after??data.candidate?.run?.nodes?.[id]?.output,name:artifact?.name||lfT('节点输出','Step output'),artifact};
}
function evoStorySampleSummary(m,data){
  const {replay,record,source,candidate}=data;
  if(record)return evoStoryBrief(evoProblemText(record.detail?.replace(/^agent submitted terminal failure:\s*/i,'')||record.issueTitle),80)||lfT('暂无问题摘要','No problem summary');
  if(replay.outcome==='blocked')return lfT('这条样例未能完成回放。','This sample could not complete the replay.');
  if(!evoTime(replay.finishedAt)||!replay.outcome)return lfT('回放结果待判定。','The replay result is pending judgment.');
  const {chosen,before,after}=evoStoryOutputs(m,data);
  const input=source.run?.input;
  const sameInput=typeof input==='string'&&input===candidate.run?.input;
  const current=!evoReplaySourceChanged(replay,source);
  if(chosen&&!chosen.reused&&sameInput&&current&&!source.error&&!candidate.error){
    const log=evoStoryLogEvidence(input,before,after);
    if(log&&log.before!==log.after)return lfT(`日志定位从第 ${log.before} 行移到第 ${log.after} 行：${evoStoryBrief(log.lines[log.after-1],52)}`,`Log position moved from line ${log.before} to line ${log.after}: ${evoStoryBrief(log.lines[log.after-1],52)}`);
    const changes=evoReviewJSONChanges(before,after);
    const field=changes?.find(change=>change.path==='reason'&&change.after)||changes?.find(change=>!change.path.startsWith('evidence.'));
    if(field){
      const label={reason:lfT('判定理由','verdict reason'),decision:lfT('判定结论','verdict'),category:lfT('分类','category'),queue:lfT('分流队列','routing queue')}[field.path]||lfT(`「${field.path}」`,`"${field.path}"`);
      const brief=value=>evoStoryBrief(value,30);
      if(field.before===undefined)return lfT(`补充了${label}：${brief(field.after)}`,`Added ${label}: ${brief(field.after)}`);
      if(field.after===undefined)return lfT(`移除了${label}。`,`Removed ${label}.`);
      return lfT(`${label}从「${brief(field.before)}」改为「${brief(field.after)}」。`,`Changed ${label} from "${brief(field.before)}" to "${brief(field.after)}".`);
    }
    if(changes?.length===0)return lfT('这条样例的结构化输出保持一致。','The structured output for this sample is unchanged.');
  }
  const point=evoStoryPoints(m.proposal).find(change=>change.title&&change.sourceRunIds?.includes(replay.sourceRunId));
  if(point&&replay.outcome==='fixed')return lfT(`修改要点：${evoStoryBrief(point.title,48)}`,`Key change: ${evoStoryBrief(point.title,48)}`);
  return {
    fixed:lfT('这条样例的运行结果改善。','The result for this sample improved.'),
    unchanged:lfT('这条样例的运行结果保持一致。','The result for this sample is unchanged.'),
    changed:lfT('回放改变了判定结论。','The replay changed the verdict.'),
    regressed:lfT('这条样例的运行结果退化。','The result for this sample regressed.')
  }[replay.outcome]||lfT('暂无可确认的修复摘要。','No confirmed fix summary yet.');
}
function evoStorySampleResultHTML(replay){
  if(!replay)return '';
  const before=evoHistoricalScore(replay.sourceScore);
  const after=replay?.outcome&&evoTime(replay.finishedAt)&&replay.outcome!=='blocked'?evoHistoricalScore(replay.score):lfT('未完成','Not finished');
  return `<div class="evo-story-dialog-result">
    <span>${lfT('原运行','Original run')} <b>${escapeHTML(before)}</b></span>${evoReviewIcon('arrow-right')}<span>${lfT('回放','Replay')} <b>${escapeHTML(after)}</b></span>
  </div>`;
}
function evoStoryRenderBehavior(m,data){
  const host=$('#evoStoryBehavior');if(!host||evo.modal!==m)return;
  host.innerHTML=`${evoStorySampleResultHTML(data.replay)}<h3>${data.replay?lfT('变化摘要','Change summary'):lfT('问题摘要','Problem summary')}</h3><p>${escapeHTML(evoStorySampleSummary(m,data))}</p>`;
  evoStoryUpdateSelection(m);
  const artifacts=$('#evoStoryArtifactEvidence');
  if(artifacts)artifacts.innerHTML=evoStoryArtifactEvidenceHTML(m,data);
  window.AgentFlowHarnessIcons?.hydrate(host);
}
function evoStoryArtifactEvidenceHTML(m,data){
  const slot=data.artifactEvidence?.[evoStoryChosenNode(m,data)?.id];
  if(!slot)return '';
  if(slot.loading)return `<p class="evo-muted" role="status">${lfT('正在读取结构化产物…','Loading structured output…')}</p>`;
  return slot.pairs.map(pair=>`<details class="evo-review-input"><summary>${lfT('结构化产物','Structured output')} · ${escapeHTML(pair.name)}</summary><div class="evo-output-pair"><section><h3>${lfT('原运行产物','Original run output')}</h3>${pair.before===undefined?`<p class="evo-muted">${lfT('产物不可用，请打开完整运行查看。','Output unavailable. Open the full run to view it.')}</p>`:`<pre class="evo-output-excerpt" tabindex="0">${escapeHTML(pair.before)}</pre>`}</section><section><h3>${lfT('回放产物','Replay output')}</h3>${pair.after===undefined?`<p class="evo-muted">${lfT('产物不可用，请打开完整运行查看。','Output unavailable. Open the full run to view it.')}</p>`:`<pre class="evo-output-excerpt" tabindex="0">${escapeHTML(pair.after)}</pre>`}</section></div></details>`).join('');
}
function evoStoryArtifactPairs(source,candidate,nodeID){
  const artifacts=run=>(run?.artifacts||[]).filter(a=>a.id&&a.nodeId===nodeID&&((a.mediaType||'').split(';')[0]==='application/json'||/\.json$/i.test(a.path||''))&&Number.isFinite(a.size)&&a.size>=0&&a.size<=32768&&(!run.nodes?.[nodeID]?.attempt||a.attempt===run.nodes[nodeID].attempt));
  const pairs=[];
  for(const a of artifacts(source)){
    const matches=artifacts(candidate).filter(b=>a.name===b.name&&a.path===b.path);
    // Ambiguous artifact registrations are kept in the raw run view.
    if(matches.length!==1||artifacts(source).filter(x=>x.name===a.name&&x.path===a.path).length!==1)continue;
    pairs.push({name:a.path||a.name,source:a,candidate:matches[0]});if(pairs.length===3)break;
  }
  return pairs;
}
async function evoStoryReadArtifact(runID,artifact){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
    const res=await fetch(`/api/runs/${encodeURIComponent(runID)}/artifacts/${encodeURIComponent(artifact.id)}`,{signal:controller.signal});
    if(!res.ok)throw new Error(`HTTP ${res.status}`);
    if(Number(res.headers.get('content-length'))>32768)throw new Error(lfT('产物过大','Output too large'));
    const reader=res.body?.getReader();if(!reader)throw new Error(lfT('当前浏览器无法读取产物','This browser cannot read the output'));
    const chunks=[];let size=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>32768)throw new Error(lfT('产物过大','Output too large'));chunks.push(value)}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    const text=new TextDecoder().decode(bytes);if(!evoStoryParseJSON(text))throw new Error(lfT('不是结构化 JSON 产物','Not a structured JSON output'));return text;
  }finally{clearTimeout(timer)}
}
async function evoStoryLoadArtifacts(m,data){
  if(!data.replay||data.source?.error||data.candidate?.error)return;
  const chosen=evoStoryChosenNode(m,data);if(!chosen||chosen.reused)return;
  data.artifactEvidence||={};if(data.artifactEvidence[chosen.id])return;
  const pairs=evoStoryArtifactPairs(data.source.run,data.candidate.run,chosen.id);if(!pairs.length)return;
  const slot=data.artifactEvidence[chosen.id]={loading:true,pairs:[]};
  const current=()=>evo.modal===m&&m.projectId===evoProjectId()&&m.evidenceData===data&&m.evidenceNode===chosen.id&&evoActive()&&$('#evoEvidenceDialog')?.open!==false;
  if(current())evoStoryRenderBehavior(m,data);
  slot.pairs=await Promise.all(pairs.map(async pair=>{
    const sides=await Promise.allSettled([evoStoryReadArtifact(data.source.run.id,pair.source),evoStoryReadArtifact(data.candidate.run.id,pair.candidate)]);
    return {name:pair.name,before:sides[0].status==='fulfilled'?sides[0].value:undefined,after:sides[1].status==='fulfilled'?sides[1].value:undefined};
  }));
  slot.loading=false;if(current())evoStoryRenderBehavior(m,data);
}
document.addEventListener('click',event=>{
  const dialog=$('#evoEvidenceDialog');
  if(dialog?.open&&(event.target===dialog||event.target.closest?.('[data-evo-evidence-close]'))){
    dialog.close();return;
  }
  const trigger=event.target.closest?.('[data-evo-story-replay],[data-evo-story-row]');
  if(!trigger||!evo.modal)return;
  const row=trigger.closest('[data-evo-story-row]');
  const button=row?.querySelector('[data-evo-story-replay]')||trigger;
  if(!button.disabled)evoOpenStoryEvidence({type:'replay',id:button.dataset.evoStoryReplay},button);
});
