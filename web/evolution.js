// RSI workbench: the detailed error list and record dialogs; proposals, assets and samples reuse the kb-* panels and drawer.
// Depends on the shared state, API and components from app.js and knowledge.js.
const evo={tab:'issues',projectId:null,overview:null,findings:null,samples:null,error:'',seq:0,poll:0,busy:new Set(),drawerProposal:null,stage:'',filter:{kind:'',q:'',status:'open',sort:'value',days:''},changes:{q:'',status:'all',page:0},list:evoInitialTaskList(),groups:{},modal:null,page:0,selected:new Set(),diagnosing:false,composing:false,lastCheck:null,checkError:''};

function evoInitialTaskList(){return {section:'tasks',status:'all',sop:'',q:'',sort:'impact',page:0}}

const EVO_LEVELS=[[0,lfT('L0 关闭','L0 Off'),lfT('不诊断、不生成提案','No diagnosis, no proposals')],[1,lfT('L1 只报告','L1 Report only'),lfT('只诊断出问题，不生成修改稿','Diagnoses problems only; no revised drafts')],[2,lfT('L2 提案回放','L2 Proposals with replay'),lfT('生成修改稿并回放验证；试用、发布、回滚都由人确认','Drafts a revision and verifies it by replay; a person confirms the trial, release and rollback')],[3,lfT('L3 自动','L3 Automatic'),lfT('回放通过后自动试用，试用通过自动发布，发布后变差自动回滚','After a passing replay it starts a trial, releases after a passing trial, and rolls back automatically if results get worse after release')]];
const EVO_PROPOSAL_STATUS={drafting:[lfT('生成中','Drafting'),'warn'],validating:[lfT('回放中','Replaying'),'warn'],pending:[lfT('待确认','Needs confirmation'),'ok'],canary:[lfT('试用中','In trial'),'warn'],released:[lfT('已发布','Released'),'ok'],rejected:[lfT('已驳回','Rejected'),''],failed:[lfT('未通过','Not passed'),'err'],rolled_back:[lfT('已回滚','Rolled back'),'']};
const EVO_CANARY_STATUS={running:[lfT('试用中','In trial'),'warn'],passed:[lfT('试用通过','Trial passed'),'ok'],failed:[lfT('试用未通过','Trial failed'),'err'],aborted:[lfT('已终止','Stopped'),''],promoted:[lfT('已全量','Fully rolled out'),'ok']};
const EVO_WATCH_STATUS={watching:[lfT('观察中','Watching'),'warn'],healthy:[lfT('表现正常','Healthy'),'ok'],degraded:[lfT('退化','Degraded'),'err'],rolled_back:[lfT('已回滚','Rolled back'),''],ended:[lfT('观察结束','Watch ended'),'']};
const EVO_CANARY_PERCENTS=[10,25,50];
const EVO_CANARY_MIN_RUNS=[5,10,20];
const EVO_GROUPS={diagnosis:[lfT('诊断样本','Diagnosis samples'),lfT('改进器看过的失败运行','Failed runs the improver has seen')],holdout:[lfT('留出样本','Holdout samples'),lfT('改进器没看过的失败运行','Failed runs the improver has not seen')],regression:[lfT('回归样本','Regression samples'),lfT('近期一次成功的运行','A recent successful run')],pinned:[lfT('钉选样本','Pinned samples'),lfT('人工钉住的运行','Runs pinned by hand')]};
const EVO_OUTCOMES={fixed:[lfT('已修复','Fixed'),'ok'],regressed:[lfT('退化','Regressed'),'err'],unchanged:[lfT('无变化','Unchanged'),''],changed:[lfT('结论改变','Verdict changed'),'info'],blocked:[lfT('阻塞','Blocked'),'warn']};
const EVO_SIGNALS={node_failed:lfT('节点失败','Step failed'),rework:lfT('打回返工','Sent back for rework'),eval_low:lfT('评测低分','Low eval score'),sop_detection:lfT('LOOP 自动检测','LOOP auto-detection'),user_feedback:lfT('用户反馈','User feedback')};
const EVO_VERDICTS={fix:[lfT('需修复','Needs a fix'),'err'],watch:[lfT('观察中','Watching'),'warn'],noise:[lfT('可能偶发','Possibly a one-off'),'']};
const EVO_SNOOZE_DAYS=7;
const EVO_SOURCES={baseline:lfT('基线','Baseline'),manual:lfT('手动修改','Manual edit'),chatbot:lfT('Chatbot 修改','Chatbot edit'),evolution:lfT('进化发布','Evolution release'),rollback:lfT('回滚','Rollback')};
const EVO_KINDS={agent:lfT('角色','Role'),rule:lfT('规则','Rule')};
const EVO_SCORES=[lfT('失败','Failed'),lfT('返工后成功','Success after rework'),lfT('一次成功','First-pass success')];
const EVO_POLL_MS=15000;

function evoProjectId(){return state.projectFilter||''}
function evoActive(){return !!$('#evolutionView')?.classList.contains('active')}
function evoKindLabel(kind){return EVO_KINDS[kind]||kind||'-'}
function evoStatusBadge(map,key){const [label,tone]=map[key]||[key||'-',''];return kbBadge(escapeHTML(label),tone)}
function evoLevelOf(kind,id){
  const h=(evo.overview?.health||[]).find(x=>x.assetKind===kind&&x.assetId===id);
  if(h)return Math.min(h.level,h.readOnlyReason?1:evo.overview?.autoEnabled?3:2);
  const p=(evo.overview?.policies||[]).find(x=>x.assetKind===kind&&x.assetId===id);
  return Math.min(p?p.level:2,evo.overview?.autoEnabled?3:2);
}
function evoScoreLabel(score){return score>=0&&score<EVO_SCORES.length?EVO_SCORES[score]:lfT('进行中','In progress')}
// i18n:zh-compat Older replay results say "修好"; show them with the same wording as "已修复"/"Fixed".
function evoResultText(text){return String(text||'').replaceAll('修好',lfT('已修复','Fixed'))}
function evoRunLink(id,label){return id?`<a href="#" class="evo-run-link mono" data-kb-run="${escapeHTML(id)}" title="${escapeHTML(id)}">${escapeHTML(label||id.slice(-12))}</a>`:'—'}
function evoAssetKey(kind,id){return `${kind}:${id}`}
function evoTime(t){return t&&!String(t).startsWith('0001')?t:''}
function evoVerdict(f){return f.triage?.verdict||'watch'}
function evoSnoozed(f){const t=evoTime(f.snoozedUntil);return !!t&&new Date(t).getTime()>Date.now()}
function evoNum(n,d=1){const v=Number(n)||0;return Number.isInteger(v)?String(v):v.toFixed(d)}
// Waiting on you: passed replays to confirm, passed trials to roll out, and degraded releases to roll back.
function evoProposalBuckets(){
  const o=evo.overview||{},trial=o.trial||[];
  const decide=[...(o.pending||[]),...trial.filter(p=>(p.status==='canary'&&p.canary?.status==='passed')||p.watch?.status==='degraded')];
  const ids=new Set(decide.map(p=>p.id));
  return {decide,running:[...(o.validating||[]),...trial.filter(p=>!ids.has(p.id))],recent:o.recent||[]};
}
function evoGroupOpen(key,fallback){return Object.prototype.hasOwnProperty.call(evo.groups,key)?evo.groups[key]:fallback}

// Interval bar: the 90% posterior interval, the estimate and the project average share one scale.
function evoRateBar(t,big=false){
  const scale=Math.min(1,Math.max(0.2,(t.rateHigh||0)*1.25,(t.baselineRate||0)*2));
  const at=v=>Math.max(0,Math.min(100,(Number(v)||0)/scale*100));
  const lo=at(t.rateLow),hi=at(t.rateHigh);
  const label=lfT(`估计问题率 ${evoPct(t.rate)}，90% 区间 ${evoPct(t.rateLow)}–${evoPct(t.rateHigh)}，项目平均 ${evoPct(t.baselineRate)}`,`Estimated problem rate ${evoPct(t.rate)}, 90% interval ${evoPct(t.rateLow)}–${evoPct(t.rateHigh)}, project average ${evoPct(t.baselineRate)}`);
  return `<div class="evo-ci v-${escapeHTML(t.verdict||'watch')}${big?' big':''}" role="img" aria-label="${escapeHTML(label)}" title="${escapeHTML(label)}"><span class="evo-ci-range" style="left:${lo.toFixed(1)}%;width:${Math.max(1,hi-lo).toFixed(1)}%"></span><span class="evo-ci-base" style="left:${at(t.baselineRate).toFixed(1)}%"></span><span class="evo-ci-dot" style="left:${at(t.rate).toFixed(1)}%"></span>${big?`<span class="evo-ci-tick start" style="left:0">0</span><span class="evo-ci-tick end" style="left:100%">${evoPct(scale)}</span>`:''}</div>`;
}
// Trend: problem runs per day; the rightmost bar is today.
function evoSpark(trend,big=false){
  const t=(trend||[]).map(Number);if(!t.length)return '';
  const max=Math.max(1,...t),w=big?10:4,g=big?3:2,h=big?40:20,W=t.length*(w+g)-g;
  const bars=t.map((v,i)=>{const bh=v>0?Math.max(2,v/max*h):1;return `<rect x="${i*(w+g)}" y="${(h-bh).toFixed(1)}" width="${w}" height="${bh.toFixed(1)}" rx="1"${v>0?' class="on"':''}/>`}).join('');
  return `<svg class="evo-spark${big?' big':''}" viewBox="0 0 ${W} ${h}" width="${W}" height="${h}" role="img" aria-label="${escapeHTML(lfT(`近 ${t.length} 天每天的问题运行数：${t.map(v=>evoNum(v)).join('、')}`,`Problem runs per day over the last ${t.length} days: ${t.map(v=>evoNum(v)).join(', ')}`))}">${bars}</svg>`;
}

// ---------- Line diff: LCS, falling back to a set difference for very large bodies ----------
function evoLineDiff(oldText,newText){
  const a=oldText?String(oldText).split('\n'):[],b=newText?String(newText).split('\n'):[];
  if(a.length*b.length>2500000){
    const as=new Set(a),bs=new Set(b);
    return [...a.filter(l=>!bs.has(l)).map(l=>['del',l]),...b.filter(l=>!as.has(l)).map(l=>['add',l])];
  }
  const n=a.length,m=b.length,dp=Array.from({length:n+1},()=>new Uint32Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i][j]=a[i]===b[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  const out=[];let i=0,j=0;
  while(i<n&&j<m){if(a[i]===b[j]){out.push(['ctx',a[i]]);i++;j++}else if(dp[i+1][j]>=dp[i][j+1])out.push(['del',a[i++]]);else out.push(['add',b[j++]])}
  while(i<n)out.push(['del',a[i++]]);while(j<m)out.push(['add',b[j++]]);
  return out;
}
// Inline highlight: when a block of deleted lines is followed by a block of added lines, run another LCS by word (by character for Chinese)
// to mark only the fragments that really changed; skipped when similarity is too low (essentially a rewrite) so whole lines stay colored.
function evoTokens(s){return String(s).match(/[\u3400-\u9fff\uf900-\ufaff]|[A-Za-z0-9_.\-/]+|\s+|[^\sA-Za-z0-9_\u3400-\u9fff\uf900-\ufaff]/gu)||[]}
function evoWordDiff(delLines,addLines){
  const NL='\u0000';
  const join=lines=>lines.flatMap((l,i)=>i?[NL,...evoTokens(l)]:evoTokens(l));
  const a=join(delLines),b=join(addLines),n=a.length,m=b.length;
  if(!n||!m||n*m>1500000)return null;
  const dp=Array.from({length:n+1},()=>new Uint32Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)dp[i][j]=a[i]===b[j]?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  const ops=[];let i=0,j=0;
  while(i<n&&j<m){if(a[i]===b[j]){ops.push(['eq',a[i]]);i++;j++}else if(dp[i+1][j]>=dp[i][j+1])ops.push(['del',a[i++]]);else ops.push(['add',b[j++]])}
  while(i<n)ops.push(['del',a[i++]]);while(j<m)ops.push(['add',b[j++]]);
  const len=k=>ops.filter(([o,t])=>o===k&&t!==NL&&t.trim()).reduce((s,[,t])=>s+t.length,0);
  const same=len('eq');
  if(same<0.3*Math.max(same+len('del'),same+len('add')))return null;
  const del=[''],add=[''];
  for(const [o,t] of ops){
    if(t===NL){if(o!=='add')del.push('');if(o!=='del')add.push('');continue}
    const h=escapeHTML(t);
    if(o==='eq'){del[del.length-1]+=h;add[add.length-1]+=h}
    else if(o==='del')del[del.length-1]+=`<del class="evo-w">${h}</del>`;
    else add[add.length-1]+=`<ins class="evo-w">${h}</ins>`;
  }
  return del.length===delLines.length&&add.length===addLines.length?{del,add}:null;
}
function evoDiffStats(oldText,newText){
  const lines=evoLineDiff(oldText,newText);
  return {add:lines.filter(([k,l])=>k==='add'&&l.trim()).length,del:lines.filter(([k,l])=>k==='del'&&l.trim()).length};
}
function evoDiffHTML(oldText,newText,fullContext=false,compact=false,changesOnly=false,lineLabels=null){
  const lines=evoLineDiff(oldText,newText);
  if(!lines.some(([k])=>k!=='ctx')){
    const message=String(oldText||'')===String(newText||'')?lfT('与当前正文没有差异','No difference from the current body'):lfT('仅行顺序或重复次数有变化，可切换并排对比查看完整正文','Only line order or repeat counts changed. Switch to side-by-side to see the full body');
    return `<div class="kb-line-note">${message}</div>`;
  }
  const approximate=lineLabels&&String(oldText||'').split('\n').length*String(newText||'').split('\n').length>2500000;
  const numbered=lineLabels&&!approximate;
  const html=lines.map(([,l])=>escapeHTML(l)),inline=new Set();
  for(let i=0;i<lines.length;){
    if(lines[i][0]!=='del'){i++;continue}
    let d=i;while(d<lines.length&&lines[d][0]==='del')d++;
    let e=d;while(e<lines.length&&lines[e][0]==='add')e++;
    if(e>d){
      const w=evoWordDiff(lines.slice(i,d).map(x=>x[1]),lines.slice(d,e).map(x=>x[1]));
      if(w){w.del.forEach((h,k)=>{html[i+k]=h;inline.add(i+k)});w.add.forEach((h,k)=>{html[d+k]=h;inline.add(d+k)})}
    }
    i=e;
  }
  const keep=new Set();
  lines.forEach(([k],i)=>{if(k!=='ctx')for(let d=-2;d<=2;d++)keep.add(i+d)});
  const out=[];let skipped=0,hiddenChanges=0,blockKind='',blockCount=0,oldLine=0,newLine=0;
  const flush=()=>{if(skipped){if(!changesOnly)out.push(`<div class="evo-diff-skip">… ${lfT(`${skipped} 行未改动`,`${skipped} unchanged line${skipped===1?'':'s'}`)}</div>`);skipped=0}};
  const flushChanges=()=>{if(hiddenChanges){out.push(`<div class="evo-diff-skip">… ${lfT(`${hiddenChanges} 行改动`,`${hiddenChanges} changed line${hiddenChanges===1?'':'s'}`)}</div>`);hiddenChanges=0}};
  lines.forEach(([k],i)=>{
    const before=k==='add'?'':++oldLine,after=k==='del'?'':++newLine;
    if(k!==blockKind){flushChanges();blockKind=k;blockCount=0}
    if(compact&&k!=='ctx'&&++blockCount>3){hiddenChanges++;return}
    if(!fullContext&&k==='ctx'&&(changesOnly||!keep.has(i))){skipped++;return}
    flush();
    const numbers=numbered?`<span class="evo-diff-number">${before}</span><span class="evo-diff-number">${after}</span>`:'';
    const sign=k==='add'?'+':k==='del'?'−':' ';
    out.push(`<div class="evo-diff-line ${k}${inline.has(i)?' w':''}">${numbers}<span class="evo-diff-sign" aria-hidden="true">${sign}</span><code>${html[i]||' '}</code></div>`);
  });
  flushChanges();flush();
  const header=numbered?`<div class="evo-diff-line evo-diff-heading"><span class="evo-diff-number">${escapeHTML(lineLabels[0])}</span><span class="evo-diff-number">${escapeHTML(lineLabels[1])}</span><span class="evo-diff-heading-label">${lfT('正文','Body')}</span></div>`:'';
  const note=lineLabels&&approximate?`<p class="kb-line-note">${lfT('正文较长，仅显示两版独有的行，可切换并排对比查看全文。','The body is long, so only lines unique to either version are shown. Switch to side-by-side to see all of it.')}</p>`:'';
  return `${note}<div class="evo-diff${numbered?' evo-diff-numbered':''}" role="group" aria-label="${lfT('正文差异','Body differences')}">${header}${out.join('')}</div>`;
}

// ---------- Entry point and data ----------
async function renderEvolutionView(){
  const root=$('#evolutionBody');
  if(!root)return;
  if(evo.projectId!==null&&evo.projectId!==evoProjectId()){evoDispose();evo.overview=null;evo.findings=null;evo.samples=null;evo.list=evoInitialTaskList();evo.lastCheck=null;evo.checkError='';evo.tab='issues';if(evoActive())history.replaceState(null,'','#/evolution')}
  evo.projectId=evoProjectId();
  if(!evo.projectId){evo.overview=null;evoRenderOverviewHeader();root.innerHTML=`<div class="kb-empty">${lfT('请先在顶部选择项目','Select a project at the top first')}</div>`;return}
  if(!evo.overview&&!evo.modal)root.innerHTML=`<div class="kb-empty">${lfT('正在读取进化概览…','Loading the evolution overview…')}</div>`;
  await evoRefresh();
  if(evoActive()){evoRender();evoApplyRoute()}
}

async function evoRefresh(){
  const pid=evo.projectId,seq=++evo.seq,q=encodeURIComponent(pid);
  try{
    const [overview,samples,findings]=await Promise.all([
      api(`/api/evolution/overview?projectId=${q}`,{silent:true}),
      api(`/api/evolution/samples?projectId=${q}`,{silent:true}).catch(()=>[]),
      api(`/api/evolution/findings?projectId=${q}`,{silent:true}),
    ]);
    if(seq!==evo.seq||pid!==evoProjectId())return;
    evo.overview=overview;evo.findings=findings||[];evo.samples=samples||[];evo.error='';
  }catch(err){if(seq===evo.seq){evo.error=err.message;evo.overview=null;evo.findings=null}}
}

function evoPollInteractionPaused(){
  if(evo.composing||$('#evoSopPrefDialog')?.open||$('#evoBudgetDialog')?.open||$('#evoSopAssertDialog')?.open)return true;
  const active=document.activeElement;
  return !!active?.matches?.('#evolutionView input[type="search"], #evolutionView [data-evo-sop-search], #evolutionView [data-evo-search], #evolutionView [data-evo-task-search], #evolutionView [data-evo-change-search]');
}
function evoSchedulePoll(){
  clearTimeout(evo.poll);
  const detect=(evo.overview?.sopDetection?.enabled||(evo.overview?.sops||[]).some(s=>s.enabled))&&!evo.modal&&!['assets','samples'].includes(evo.tab);
  if(!evoActive()||!((evo.overview?.validating||[]).length||(evo.overview?.trial||[]).length||detect))return;
  evo.poll=setTimeout(async()=>{
    if(!evoActive()||document.hidden||evoPollInteractionPaused())return evoSchedulePoll();
    await evoRefresh();
    if(!evoActive()||evoPollInteractionPaused())return evoSchedulePoll();
    if(typeof evoSOPState!=='undefined'&&evoSOPState.view){
      await evoSOPLoadDetail(evoSOPState.view);
      evoSchedulePoll();
      return;
    }
    if(typeof evoSOPIsEnabledView==='function'&&evoSOPIsEnabledView()&&$('#evoSopListHost')&&!evo.modal&&!['assets','samples'].includes(evo.tab)){
      evoSOPUpdateList();
      evoSchedulePoll();
      return;
    }
    evoRender();
  },EVO_POLL_MS);
}

function evoIcon(name){
  const paths={issue:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>',proposal:'<path d="m12 3 10 18H2zM12 9v5M12 17v1"/>',check:'<circle cx="12" cy="12" r="9"/><path d="m7 12 3 3 7-7"/>',spark:'<path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z"/>',layers:'<path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',chart:'<path d="M4 20v-6h3v6zM10 20V9h3v11zM16 20V4h3v16z"/>',user:'<circle cx="12" cy="7" r="4"/><path d="M4 21a8 8 0 0 1 16 0z"/>',play:'<path d="m7 4 14 8-14 8z"/>',calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 11h18"/>',chevron:'<path d="m9 5 7 7-7 7"/>'};
  return `<svg class="evo-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]||paths.issue}</svg>`;
}
function evoOverviewTrend(rows,now=new Date()){
  const today=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())),runs=Array.from({length:7},()=>new Set());
  let recorded=false;
  for(const {c} of rows)for(const o of c.occurrences||[]){
    const t=Date.parse(evoTime(o.createdAt));if(!Number.isFinite(t)||!o.runId)continue;
    recorded=true;
    const at=new Date(t),day=Date.UTC(at.getUTCFullYear(),at.getUTCMonth(),at.getUTCDate()),ago=Math.round((today-day)/86400000);
    if(ago>=0&&ago<7)runs[6-ago].add(o.runId);
  }
  const points=runs.map((r,i)=>({label:new Date(+today-(6-i)*86400000).toISOString().slice(5,10),value:r.size}));
  return {recorded,points};
}
function evoTrendHTML(rows){
  const {recorded,points}=evoOverviewTrend(rows),max=Math.max(1,...points.map(p=>p.value));
  const coords=points.map((p,i)=>[12+i*42,54-p.value/max*40]);
  const line=coords.map(([x,y],i)=>`${i?'L':'M'}${x},${y}`).join(' ');
  return `<section class="evo-overview-trend" aria-label="${lfT('近 7 天问题趋势','Problem trend, last 7 days')}"><h3>${lfT('近 7 天问题趋势','Problem trend, last 7 days')} <span title="${lfT('按 UTC 日期，对已载入诊断的运行去重；不是诊断执行次数','Runs with loaded diagnoses, deduplicated by UTC date; not the number of diagnoses run')}">ⓘ</span></h3>${recorded?`<svg viewBox="0 0 276 66" role="img" aria-label="${escapeHTML(points.map(p=>lfT(`${p.label}：${p.value} 次运行`,`${p.label}: ${p.value} run${p.value===1?'':'s'}`)).join(lfT('，',', ')))}"><defs><linearGradient id="evoTrendFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="currentColor" stop-opacity=".18"/><stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><path d="${line} L264,62 L12,62 Z" fill="url(#evoTrendFill)"/><path d="${line}" fill="none" stroke="currentColor" stroke-width="2"/>${coords.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="2.4"><title>${lfT(`${points[i].label}：${points[i].value} 次运行`,`${points[i].label}: ${points[i].value} run${points[i].value===1?'':'s'}`)}</title></circle>`).join('')}</svg>`:`<div class="evo-trend-empty">${lfT('暂无趋势数据 · 重新诊断后生成','No trend data yet · diagnose again to generate it')}</div>`}<div class="evo-trend-dates">${points.map(p=>`<span>${p.label}</span>`).join('')}</div></section>`;
}
function evoAllProposals(){
  const {decide,running,recent}=evoProposalBuckets();
  return [...new Map([...recent,...running,...decide].filter(p=>p.id).map(p=>[p.id,p])).values()].sort((a,b)=>(Date.parse(b.updatedAt||b.createdAt)||0)-(Date.parse(a.updatedAt||a.createdAt)||0));
}
function evoFindingProposal(f){return evoAllProposals().find(p=>f.proposalId?p.id===f.proposalId:p.findingId===f.id)}
function evoChangeState(p){
  if(!p)return {label:lfT('修改状态待读取','Change status not loaded'),tone:'',note:lfT('打开详情查看关联修改','Open the details to see the related change')};
  if(p.status==='rolled_back'||p.watch?.status==='rolled_back')return {label:lfT('已回滚','Rolled back'),tone:'',note:lfT('此修改已撤回，不代表当前正文','This change was withdrawn and does not reflect the current body')};
  if(p.status==='released')return {label:p.releasedVersion?lfT(`已发布 v${p.releasedVersion}`,`Released v${p.releasedVersion}`):lfT('已发布','Released'),tone:p.watch?.status==='degraded'?'err':'ok',note:p.watch?.status==='degraded'?lfT('发布后表现变差，建议检查','Results got worse after release; worth checking'):p.watch?.status==='watching'?lfT('正在观察后续运行','Watching the runs that follow'):lfT('当前是否仍生效请看版本','Check the version to see whether it is still in effect')};
  if(p.status==='canary')return {label:p.canary?.status==='passed'?lfT('试用通过 · 待全量','Trial passed · awaiting full rollout'):lfT('小范围试用中','Small-scale trial running'),tone:'warn',note:lfT(`${p.canary?.percent||'?'}% 新运行使用修改稿，尚未全量`,`${p.canary?.percent||'?'}% of new runs use the revised draft; not fully rolled out yet`)};
  if(p.status==='pending')return {label:lfT('待你确认','Awaiting your confirmation'),tone:'warn',note:lfT('修改稿未发布；先看修改与验证结果','The revised draft is not released; review the changes and validation results first')};
  if(p.status==='validating')return {label:lfT('验证中','Validating'),tone:'info',note:lfT(`历史运行 ${p.summary?.finished||0}/${p.summary?.total||0} · 尚未发布`,`Historical runs ${p.summary?.finished||0}/${p.summary?.total||0} · not released yet`)};
  if(p.status==='drafting')return {label:lfT('正在生成修改','Drafting a change'),tone:'info',note:lfT('正在改写正文，尚未发布','Rewriting the body; not released yet')};
  if(p.status==='failed')return {label:lfT('未通过','Not passed'),tone:'err',note:p.error||p.summary?.verdict||lfT('修改未发布，请检查原因','The change was not released; check why')};
  if(p.status==='rejected')return {label:lfT('未采用','Not adopted'),tone:'',note:p.canary?lfT('试用已终止，未全量发布','The trial was stopped; not fully released'):lfT('修改已取消或驳回，未发布','The change was cancelled or rejected; not released')};
  return {label:lfT('状态待确认','Status unconfirmed'),tone:'',note:lfT('打开详情查看处理记录','Open the details to see the history')};
}
function evoChangeBadge(p){const s=evoChangeState(p);return kbBadge(s.label,s.tone)}
function evoRenderOverviewHeader(){
  const inSopDetail=typeof evoSOPState!=='undefined'&&!!evoSOPState.view;
  const show=!evo.modal&&!inSopDetail;
  const head=$('#evoPageHead');
  if(head){
    head.hidden=!show;
    const isSopWorkbench=Array.isArray(evo.overview?.sops);
    const settingsBtn=head.querySelector('[data-evo-tab="assets"]');
    const diagnoseBtn=head.querySelector('#evoDiagnose');
    if(settingsBtn)settingsBtn.hidden=evo.overview==null;
    if(diagnoseBtn)diagnoseBtn.hidden=isSopWorkbench||evo.overview==null;
  }
  const host=$('#evoMetrics');if(!host)return;
  const sopHome=typeof evoSOPIsEnabledView==='function'&&evoSOPIsEnabledView();
  host.hidden=!show||sopHome;
  host.innerHTML=show&&!sopHome&&evo.overview&&!['assets','samples'].includes(evo.tab)?evoHomeSummaryHTML():'';
  window.AgentFlowHarnessIcons?.hydrate(host);
}
function evoRecentChangeHTML(){
  const p=evoAllProposals().filter(p=>p.status==='released').sort((a,b)=>(Date.parse(b.decidedAt)||0)-(Date.parse(a.decidedAt)||0))[0];
  if(!p)return '';
  return `<section class="evo-recent-change">${evoIcon('check')}<div><strong>${lfT('最近发布','Last release')}</strong> · ${escapeHTML(p.assetName||p.assetId)} ${p.releasedVersion?`<span class="mono">v${p.releasedVersion}</span>`:''}<p>${escapeHTML(p.title||lfT('正文修改','Body change'))} · ${escapeHTML(evoChangeState(p).note)}</p></div><button type="button" class="kb-btn quiet" data-evo-proposal="${escapeHTML(p.id)}">${lfT('看改了什么','See what changed')} ${evoIcon('chevron')}</button></section>`;
}

function evoRender(){
  const root=$('#evolutionBody');if(!root)return;
  evoRenderOverviewHeader();
  evoSchedulePoll();
  if(typeof evoSOPState!=='undefined'&&evoSOPState.view){
    evoSOPRenderDetail();
    return;
  }
  if(evo.modal){
    const m=evo.modal;
    $('#evoDetailStatus').innerHTML=evoReadErrorHTML();
    if(m.row)m.row=evoIssueRows().find(r=>evoIssueKey(r)===evoIssueKey(m.row))||m.row;
    if(!m.proposalId&&m.row)m.proposalId=m.row.f.proposalId||evoFindingProposal(m.row.f)?.id||'';
    if(m.proposalId)return evoLoadDetailProposal(m);
    if(m.row){evoDetailLayout(m);if(m.data)evoRenderFindingRuns()}
    return;
  }
  if(evo.error){root.innerHTML=evoReadErrorHTML();return}
  if(!evo.overview)return;
  const focused=document.activeElement?.closest?.('#evolutionBody')?document.activeElement.dataset.evoKey:'';
  if(['assets','samples'].includes(evo.tab)){
    const tabs=[['assets',lfT('角色与规则','Roles & rules')],['samples',lfT('固定验证样本','Fixed validation samples')]];
    const showLegacyDetect=!Array.isArray(evo.overview?.sops)||!!evo.overview?.sopDetection?.enabled;
    root.innerHTML=`<button type="button" class="evo-back" data-evo-list-back>‹ ${lfT('RSI工作台','RSI Workbench')}</button><h2 class="evo-settings-title">${lfT('进化设置','Evolution settings')}</h2>${showLegacyDetect?evoSOPDetectionHTML():''}<div class="evo-tabs" role="tablist" aria-label="${lfT('进化设置','Evolution settings')}">${tabs.map(([k,t])=>`<button type="button" role="tab" id="evoTab-${k}" data-evo-tab="${k}" data-evo-key="tab:${k}" aria-selected="${evo.tab===k}" tabindex="${evo.tab===k?0:-1}" aria-controls="evoPane" class="${evo.tab===k?'active':''}">${t}</button>`).join('')}</div><div id="evoPane" role="tabpanel" aria-labelledby="evoTab-${evo.tab}">${evo.tab==='assets'?evoAssetsHTML():evoSamplesHTML()}</div>`;
    if(showLegacyDetect)evoBindSOPDetection(root.querySelector('#evoSOPDetection'));
  }else{
    root.innerHTML=evoUnifiedListHTML();
  }
  evoHomeSyncChecking();
  window.AgentFlowHarnessIcons?.hydrate(root);
  if(focused)root.querySelector(`[data-evo-key="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
}
function evoUnifiedRows(){return evoAssetGroups()}
function evoListCategory({r,p,history,issues,queue,conflict}){
  if(conflict)return 'todo';
  if(queue?.length&&!evoOccupiesAsset(p))return 'todo';
  if(issues?.some(issue=>issue.f.status==='open'&&!issue.f.proposalId)&&!evoOccupiesAsset(p))return 'todo';
  if(history)return 'done';
  if(r&&evoIssueState(r.f)==='done'&&!p)return 'done';
  if(p?.status==='released')return p.watch?.status==='degraded'?'todo':p.watch?.status==='watching'?'doing':'done';
  if(p&&['drafting','validating'].includes(p.status))return 'doing';
  if(p?.status==='canary')return p.canary?.status==='passed'?'todo':'doing';
  if(p&&['rejected','rolled_back'].includes(p.status)&&!(r?.f.status==='open'&&!r.f.proposalId))return 'done';
  return 'todo';
}
function evoListState({r,p,queue}){
  if(p){
    const s=evoChangeState(p);
    if(p.status==='canary'&&p.canary?.status!=='passed'){
      const c=p.canary,have=Math.min(c?.canary?.runs||0,c?.control?.runs||0);
      return {...s,label:c?.minRuns?lfT(`试用中 ${have}/${c.minRuns}`,`In trial ${have}/${c.minRuns}`):lfT('试用中','In trial')};
    }
    return s;
  }
  if(queue?.length&&!evoOccupiesAsset(p))return {label:lfT('等待开始下一项','Waiting to start'),tone:'warn'};
  const f=r?.f;if(!f)return {label:lfT('等待处理','Awaiting action'),tone:''};
  if(evoIssueState(f)!=='done'&&!evoSnoozed(f)&&evoHasUserFeedback(f))return {label:lfT('待处理反馈','Feedback to handle'),tone:'warn'};
  return {label:evoIssueState(f)==='done'?lfT('已归档','Archived'):evoSnoozed(f)?lfT('已暂缓','Snoozed'):!f.triage?lfT('待重新检查','Needs a re-check'):evoVerdict(f)==='fix'?lfT('待开始修改','Ready to start a change'):lfT('观察中','Watching'),tone:evoVerdict(f)==='fix'?'warn':''};
}
function evoHasUserFeedback(f){return [...(f?.signals||[]),...(f?.clusters||[])].some(s=>s.kind==='user_feedback')}
function evoListEffect(p){
  const w=p?.watch,c=p?.canary;
  const comparison=w?[w.baseline,w.current,lfT('发布前后一次成功率','First-pass success rate before and after release')]:c?[c.control,c.canary,lfT('试用一次成功率','First-pass success rate in trial')]:null;
  if(comparison&&comparison[0]?.runs>0&&comparison[1]?.runs>0){
    const [before,after,label]=comparison,a=before.clean/before.runs,b=after.clean/after.runs;
    if(Number.isFinite(a)&&Number.isFinite(b))return `<span title="${label}">${evoPct(a)} → <b class="${b>a?'evo-good':b<a?'evo-bad':''}">${evoPct(b)}</b><small>${w?lfT('发布前 → 发布后','Before → after release'):lfT('当前 → 修改稿','Current → revised draft')} · ${lfT('一次成功','first-pass success')}</small></span>`;
  }
  const s=p?.summary;if(!s?.finished)return '<span class="evo-muted">—</span>';
  return `<span title="${lfT('该修改的历史验证结果，不代表本类问题已全部修复','Historical validation results for this change; they do not mean every problem of this type is fixed')}">${s.fixed?`<b class="evo-good">${s.fixed}</b> ${lfT('已修复','fixed')}`:''}${s.regressed?`${s.fixed?' · ':''}<b class="evo-bad">${s.regressed}</b> ${lfT('退化','regressed')}`:''}${!s.fixed&&!s.regressed?(s.changed?lfT(`${s.changed} 结论改变`,`${s.changed} verdict changed`):lfT(`${s.unchanged||0} 无变化`,`${s.unchanged||0} unchanged`)):''}</span>`;
}
function evoListProgress(row){
  const {r,p}=row,s=evoListState(row),w=p?.watch,c=p?.canary;
  let label=s.label,note=s.note||'';
  if(row.queue?.length&&!evoOccupiesAsset(p))return {label:lfT('等待开始下一项','Waiting to start'),note:lfT(`${row.queue.length} 项排队 · 开始时按最新版本生成`,`${row.queue.length} queued · drafted from the latest version when it starts`),tone:'warn'};
  if(p?.status==='released'&&w){
    label=lfT(`已发布${p.releasedVersion?` v${p.releasedVersion}`:''} · ${EVO_WATCH_STATUS[w.status]?.[0]||'状态待确认'}`,`Released${p.releasedVersion?` v${p.releasedVersion}`:''} · ${EVO_WATCH_STATUS[w.status]?.[0]||'Status unconfirmed'}`);
    note=lfT(`新版本 ${w.current?.runs||0}/${w.minRuns||5} 次${w.status==='watching'&&!(w.current?.runs>0)?' · 等待新建运行':''}`,`New version ${w.current?.runs||0}/${w.minRuns||5} runs${w.status==='watching'&&!(w.current?.runs>0)?' · waiting for new runs':''}`);
  }else if(p?.status==='canary'&&c){
    label=c.status==='passed'?lfT('试用通过 · 待全量','Trial passed · awaiting full rollout'):EVO_CANARY_STATUS[c.status]?.[0]||lfT('试用状态待确认','Trial status unconfirmed');
    note=lfT(`试用版 ${c.canary?.runs||0}/${c.minRuns||5} · 当前版 ${c.control?.runs||0}/${c.minRuns||5} 次`,`Trial ${c.canary?.runs||0}/${c.minRuns||5} · current ${c.control?.runs||0}/${c.minRuns||5} runs`);
  }else if(p?.status==='pending'){
    const v=p.summary;
    note=v?.regressed>0?lfT(`历史验证有 ${v.regressed} 条退化 · 先检查样本`,`${v.regressed} historical run${v.regressed===1?'':'s'} regressed · check the samples first`):v?.passed&&v.finished>0?lfT(`历史验证 ${v.finished} 条 · ${v.changed>0?`${v.changed} 条结论改变，待核对`:v.fixed>0?`已修复 ${v.fixed} 条`:'未见退化，不代表已修复'}`,`${v.finished} historical run${v.finished===1?'':'s'} validated · ${v.changed>0?`${v.changed} verdict${v.changed===1?'':'s'} changed, to review`:v.fixed>0?`${v.fixed} fixed`:'no regressions seen, which does not prove a fix'}`):lfT('等待有效验证结果','Waiting for valid validation results');
  }else if(!p&&r){
    const f=r.f;
    note=evoIssueState(f)==='done'?lfT('历史问题记录，不代表已验证修复','Historical record; not a verified fix'):evoSnoozed(f)?lfT('已暂缓处理','Snoozed'):evoHasUserFeedback(f)?lfT('人工反馈，核对预期与实际产物','Manual feedback; compare the expected and actual output'):!f.triage?lfT('需重新检查运行','Re-check the runs'):evoVerdict(f)==='fix'?lfT('查看证据后生成修改','Review the evidence, then draft a change'):evoVerdict(f)==='noise'?lfT('可能偶发，暂不建议修改','Possibly a one-off; no change recommended for now'):lfT('证据不足，需更多新运行','Not enough evidence; more new runs needed');
  }
  return {label,note,tone:s.tone};
}
function evoListProblem(row){
  const {r,p,title}=row;
  if(!r)return {title:p.title||lfT('历史修改','Past change'),kind:lfT('修改记录','Change record')};
  const raw=r.c.label||title,verification=String(raw).match(/^verification\s+(.+?)\s+command(?:\s|$)/i);
  const kind=r.c.kind||r.f.signals?.[0]?.kind;
  return {title:evoProblemText(raw),kind:verification?lfT('验收检查未通过','Acceptance check failed'):EVO_SIGNALS[kind]||(r.f.clusters?.length?lfT('问题线索','Problem lead'):lfT('反馈 / 问题线索','Feedback / problem lead'))};
}
function evoUnifiedListHTML(){return evoHomeHTML()}

// ---------- Problem queue: grouped by verdict, sorted by fix value within a group ----------
function evoGroupHTML(key,title,hint,count,open,body,opt={}){
  return `<section class="kb-panel evo-group g-${key}" aria-label="${escapeHTML(title)}"><button type="button" class="evo-group-head" data-evo-group="${key}" data-evo-key="group:${key}" aria-expanded="${open}"><span class="evo-group-caret" aria-hidden="true"></span><h3>${escapeHTML(title)}</h3><span class="kb-count">${count}</span><span class="evo-group-hint">${escapeHTML(hint)}</span>${opt.side||''}</button>${open?`<div class="evo-group-body">${body}</div>`:''}</section>`;
}
function evoProblemText(text){
  return String(text||'').split('\n').map(line=>{
    const match=line.match(/^(\s*(?:[·•-]\s*)?)verification\s+(.+?)\s+command(?:\s|$)/i);
    return match?lfT(`${match[1]}${match[2]}未通过`,`${match[1]}${match[2]} failed`):line;
  }).join('\n');
}
function evoIssueRows(){
  return (evo.findings||evo.overview?.findings||[]).flatMap(f=>{
    const clusters=f.clusters?.length?f.clusters:[{label:f.signals?.[0]?.detail||f.summary||f.title,count:f.signals?.length||0,runs:f.sampleRunIds?.length||0}];
    return clusters.map((c,i)=>({f,c,key:c.id||(f.clusters?.length?`legacy-${i}`:''),title:evoProblemText(c.label||f.title)}));
  });
}
function evoIssueState(f){
  if(f.status==='resolved'||f.status==='dismissed')return 'done';
  if(evoSnoozed(f))return 'snoozed';
  return evoVerdict(f)==='noise'?'noise':'open';
}
function evoFindingWorkflows(finding){
  const ids=new Set(finding?.workflowIds||[]);
  return (state.data?.workflows||[]).filter(w=>w.name&&ids.has(w.id));
}
function evoIssueKey(r){return `finding:${r.f.id}:${r.key}`}
function evoIssueDate(t){return evoTime(t)?relativeTime(t):'—'}
function evoIssueChange(f){
  const p=evoFindingProposal(f);
  if(p||f.proposalId)return {title:p?.title||lfT('已有相关修改，查看正文对比','A related change exists; see the body comparison'),...evoChangeState(p)};
  if(evoIssueState(f)==='done')return {title:f.status==='dismissed'?lfT('已忽略这组问题','This problem group was ignored'):lfT('问题已归档，不代表经过验证修复','The problem is archived; this does not mean a verified fix'),label:lfT('无关联修改记录','No related change record'),tone:'',note:f.closeNote||lfT('可查看历史运行','See the historical runs')};
  if(!f.triage)return {title:lfT('先重新检查运行，补全诊断依据','Re-check the runs first to complete the diagnosis'),label:lfT('尚未生成修改','No change drafted yet'),tone:'',note:lfT('旧诊断数据，不推断修改内容','Old diagnosis data; no change is inferred')};
  if(evoSnoozed(f))return {title:lfT('已暂缓处理，尚未生成修改建议','Snoozed; no change suggestion drafted yet'),label:lfT('已暂缓','Snoozed'),tone:'',note:lfT(`暂缓至 ${new Date(f.snoozedUntil).toLocaleDateString()}`,`Snoozed until ${new Date(f.snoozedUntil).toLocaleDateString()}`)};
  return {title:evoVerdict(f)==='fix'?lfT('建议生成修改，再对比正文与验证结果','Draft a change, then compare the body and validation results'):lfT('先观察更多运行，再判断是否需要改指令','Watch more runs first, then decide whether the instructions need changing'),label:lfT('还没有修改','No change yet'),tone:'',note:evoVerdict(f)==='noise'?lfT('可能偶发，不必立即修改','Possibly a one-off; no need to change it right away'):lfT('问题线索不等于确定根因','A problem lead is not a confirmed root cause')};
}
function evoAssetLabel(p){return `<span class="evo-object-name">${evoIcon(p.assetKind==='rule'?'issue':'user')}${escapeHTML(p.assetName||p.assetId||lfT('未知对象','Unknown object'))}</span><small>${escapeHTML(evoKindLabel(p.assetKind))} · ${p.assetKind==='rule'?lfT('规则正文','Rule body'):lfT('角色指令','Role instructions')}</small>`}
function evoIssueRow(r){
  const {f,c}=r,verdict=evoVerdict(f),key=evoIssueKey(r),change=evoIssueChange(f),p=evoFindingProposal(f);
  const priority=f.triage?({fix:lfT('建议优先处理','Fix first'),watch:lfT('继续观察','Keep watching'),noise:lfT('可能偶发','Possibly a one-off')}[verdict]||lfT('待判断','To be judged')):lfT('需要重新检查','Needs a re-check');
  const open=`data-evo-open="${escapeHTML(f.id)}" data-cluster="${escapeHTML(r.key)}"`;
  return `<div class="evo-issue-row${evo.selected.has(key)?' selected':''}"><input type="checkbox" class="evo-row-check" data-evo-select="${escapeHTML(key)}" aria-label="${lfT('选择问题：','Select problem: ')}${escapeHTML(r.title)}"${evo.selected.has(key)?' checked':''}><button type="button" class="evo-issue v-${escapeHTML(verdict)}" data-evo-finding="${escapeHTML(f.id)}" data-evo-cluster="${escapeHTML(r.key)}" data-evo-key="${escapeHTML(key)}" aria-haspopup="dialog"><b>${escapeHTML(r.title)}</b><span class="evo-issue-desc"><span>${priority}</span><span>${lfT(`出现 ${c.count||0} 次 · 涉及 ${c.runs||0} 次运行`,`${c.count||0} occurrence${(c.count||0)===1?'':'s'} · across ${c.runs||0} run${(c.runs||0)===1?'':'s'}`)}</span><span>${lfT('最近 ','Latest ')}${escapeHTML(evoIssueDate(c.lastSeenAt||f.lastSeenAt))}</span></span></button><div class="evo-object">${evoAssetLabel(f)}</div><div class="evo-change-copy"><p>${escapeHTML(change.title)}</p><div>${kbBadge(change.label,change.tone)}<small>${escapeHTML(change.note)}</small></div></div><div class="evo-row-actions"><button type="button" class="evo-row-primary" ${open}>${p||f.proposalId?lfT('看问题与修改','View problem and change'):lfT('查看问题','View problem')}</button><details class="evo-row-menu"><summary aria-label="${lfT('更多操作：','More actions: ')}${escapeHTML(r.title)}">···</summary><div class="evo-row-menu-items"><button type="button" ${open}>${lfT('问题详情与处理','Problem details and handling')}</button><button type="button" data-evo-asset="${escapeHTML(f.assetKind)}" data-id="${escapeHTML(f.assetId)}">${lfT('查看对象版本','View object versions')}</button>${!f.triage?`<button type="button" data-evo-rediagnose${evo.diagnosing?' disabled':''}>${lfT('重新检查运行','Re-check runs')}</button>`:''}</div></details></div></div>`;
}
function evoIssueTime(r){return Date.parse(evoTime(r.c.lastSeenAt)||evoTime(r.f.lastSeenAt))||0}
function evoFilteredIssues(){
  const {kind,q,status,sort,days}=evo.filter,s=q.trim().toLowerCase(),since=days?Date.now()-Number(days)*86400000:0;
  const list=evoIssueRows().filter(r=>evoIssueState(r.f)===status&&(!kind||r.f.assetKind===kind)&&(!days||evoIssueTime(r)>=since)&&(!s||[r.title,r.f.assetName,r.f.assetId,r.c.nodeId].some(v=>String(v||'').toLowerCase().includes(s))));
  list.sort((a,b)=>{
    const delta=sort==='recent'?evoIssueTime(b)-evoIssueTime(a):sort==='count'?(b.c.count||0)-(a.c.count||0):(b.f.triage?.score||0)-(a.f.triage?.score||0);
    return delta||(b.c.runs||0)-(a.c.runs||0)||evoIssueKey(a).localeCompare(evoIssueKey(b));
  });
  return list;
}
function evoIssueListHTML(){
  const list=evoFilteredIssues(),pages=Math.max(1,Math.ceil(list.length/10));
  evo.page=Math.max(0,Math.min(evo.page,pages-1));
  const valid=new Set(list.map(evoIssueKey));evo.selected=new Set([...evo.selected].filter(k=>valid.has(k)));
  const page=list.slice(evo.page*10,(evo.page+1)*10),checked=page.filter(r=>evo.selected.has(evoIssueKey(r))).length;
  const batch=evo.selected.size?`<div class="evo-batch"><span>${lfT(`已选择 ${evo.selected.size} 类问题`,`${evo.selected.size} problem type${evo.selected.size===1?'':'s'} selected`)}</span><button type="button" class="kb-btn" data-evo-batch-snooze>${lfT('暂缓所属资产 7 天','Snooze their assets for 7 days')}</button><button type="button" class="kb-btn quiet" data-evo-clear-selection>${lfT('清除选择','Clear selection')}</button></div>`:'';
  const nearby=[...new Set([0,evo.page-1,evo.page,evo.page+1,pages-1].filter(p=>p>=0&&p<pages))].sort((a,b)=>a-b);
  const pager=nearby.map((p,i)=>`${i&&p-nearby[i-1]>1?'<span>…</span>':''}<button type="button" data-evo-list-page="${p}" aria-label="${lfT(`第 ${p+1} 页`,`Page ${p+1}`)}"${p===evo.page?' aria-current="page"':''}>${p+1}</button>`).join('');
  return `${batch}<div class="evo-issue-columns"><input type="checkbox" aria-label="${lfT('选择本页问题','Select all problems on this page')}" data-evo-select-page${checked===page.length&&page.length?' checked':''}${page.length?'':' disabled'} data-partial="${checked>0&&checked<page.length}"><span>${lfT('发生了什么问题','What went wrong')}</span><span>${lfT('涉及哪个对象','Affected object')}</span><span>${lfT('准备怎么改 / 当前进展','Planned change / progress')}</span><span>${lfT('操作','Actions')}</span></div>${page.map(evoIssueRow).join('')||`<div class="kb-empty">${lfT('没有匹配的问题。可调整筛选，或点「检查最近运行」更新问题。','No matching problems. Adjust the filters, or click Check recent runs to refresh them.')}</div>`}<footer class="evo-list-footer"><span>${lfT(`共 ${list.length} 类问题`,`${list.length} problem type${list.length===1?'':'s'}`)}</span><nav aria-label="${lfT('问题分页','Problem pagination')}"><button type="button" data-evo-list-page="${evo.page-1}" aria-label="${lfT('上一页','Previous page')}"${evo.page===0?' disabled':''}>‹</button>${pager}<button type="button" data-evo-list-page="${evo.page+1}" aria-label="${lfT('下一页','Next page')}"${evo.page===pages-1?' disabled':''}>›</button></nav></footer>`;
}
function evoUpdateIssueList(reset=false){
  if(reset){evo.page=0;evo.selected.clear()}
  const host=$('#evoIssueList');if(!host)return;
  host.innerHTML=evoIssueListHTML();
  const checkbox=host.querySelector('[data-evo-select-page]');if(checkbox)checkbox.indeterminate=checkbox.dataset.partial==='true';
}
function evoIssuesHTML(){
  const rows=evoIssueRows(),tabs=[['open',lfT('待处理','To do')],['noise',lfT('可能是偶发','Possible one-offs')],['snoozed',lfT('已暂缓','Snoozed')],['done',lfT('已归档 / 忽略','Archived / ignored')]];
  const statuses=`<div class="evo-status-tabs" role="group" aria-label="${lfT('问题状态','Problem status')}">${tabs.map(([key,label])=>`<button type="button" data-evo-status="${key}" aria-pressed="${evo.filter.status===key}" class="${evo.filter.status===key?'active':''}">${label}<span class="kb-count">${rows.filter(r=>evoIssueState(r.f)===key).length}</span></button>`).join('')}</div>`;
  const options=(items,current)=>items.map(([v,label])=>`<option value="${v}"${current===v?' selected':''}>${label}</option>`).join('');
  const toolbar=`<div class="evo-toolbar"><label class="kb-search evo-search">${typeof KB_SEARCH_ICON==='string'?KB_SEARCH_ICON:''}<input type="search" data-evo-search data-evo-key="search" aria-label="${lfT('搜索问题','Search problems')}" placeholder="${lfT('搜索报错、角色、规则或关键词…','Search errors, roles, rules or keywords…')}" autocomplete="off" value="${escapeHTML(evo.filter.q)}"></label><label class="evo-select">${evoIcon('layers')}<select class="kb-input" data-evo-kind-select aria-label="${lfT('资产类型','Asset type')}">${options([['',lfT('全部资产','All assets')],['agent',lfT('角色','Roles')],['rule',lfT('规则','Rules')]],evo.filter.kind)}</select></label><label class="evo-select">${evoIcon('issue')}<select class="kb-input" data-evo-sort aria-label="${lfT('问题排序','Sort problems')}">${options([['value',lfT('按资产修复价值','By asset fix value')],['recent',lfT('按最近出现','By most recent')],['count',lfT('按出现次数','By occurrences')]],evo.filter.sort)}</select></label><label class="evo-select">${evoIcon('calendar')}<select class="kb-input" data-evo-days aria-label="${lfT('最近出现时间','Last seen')}">${options([['',lfT('全部时间','All time')],['7',lfT('近 7 天','Last 7 days')],['14',lfT('近 14 天','Last 14 days')],['30',lfT('近 30 天','Last 30 days')]],evo.filter.days)}</select></label></div>`;
  return `<section class="kb-panel evo-issues" aria-label="${lfT('问题列表','Problem list')}">${statuses}${toolbar}<div id="evoIssueList">${evoIssueListHTML()}</div><div class="evo-list-note">${lfT('一行是一类报错，点击查看对应运行。判定与修复价值按所属资产计算；最多展示最近 200 条资产诊断。','Each row is one type of error; click it to see the runs. Verdicts and fix value are calculated per asset, and at most the latest 200 asset diagnoses are shown.')}</div></section>`;
}
function evoPct(n){return `${Math.round((n||0)*100)}%`}
function evoProgressBar(pct,label){return `<div class="evo-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="${escapeHTML(label)}"><i style="width:${pct}%"></i></div>`}
// Progress of trial / watch cards: a trial uses the smaller of the two groups; a watch uses the run count after release.
function evoTrialProgress(p){
  const c=p.canary,w=p.watch;
  if(p.status==='canary'&&c){
    const need=c.minRuns||1,have=Math.min(c.canary?.runs||0,c.control?.runs||0);
    return {pct:Math.min(100,Math.round(have/need*100)),note:lfT(`试用 ${c.percent}% · 修改稿 ${c.canary?.runs||0}/${need} · 线上 ${c.control?.runs||0}/${need}`,`Trial ${c.percent}% · revised draft ${c.canary?.runs||0}/${need} · live ${c.control?.runs||0}/${need}`),badge:evoStatusBadge(EVO_CANARY_STATUS,c.status)};
  }
  if(w){
    const need=w.minRuns||1,have=w.current?.runs||0;
    return {pct:Math.min(100,Math.round(have/need*100)),note:lfT(`观察 v${w.prevVersion||'?'} → v${w.version} · ${have}/${need} 次运行`,`Watching v${w.prevVersion||'?'} → v${w.version} · ${have}/${need} runs`),badge:evoStatusBadge(EVO_WATCH_STATUS,w.status)};
  }
  return null;
}
function evoProposalCard(p){
  const s=p.summary||{};
  const key=`proposal:${p.id}`;
  let progress='',badge=evoStatusBadge(EVO_PROPOSAL_STATUS,p.status);
  const trial=(p.status==='canary'||p.watch?.status==='watching'||p.watch?.status==='degraded')?evoTrialProgress(p):null;
  if(p.status==='validating'||p.status==='drafting'){
    const pct=s.total?Math.round((s.finished||0)/s.total*100):0;
    progress=`${evoProgressBar(pct,lfT('回放进度','Replay progress'))}<div class="evo-card-note">${p.status==='drafting'?lfT('改进器正在生成修改稿…','The improver is drafting a revision…'):lfT(`回放 ${s.finished||0}/${s.total||0}`,`Replay ${s.finished||0}/${s.total||0}`)}</div>`;
  }else if(trial){
    const verdict=(p.status==='canary'?p.canary?.verdict:p.watch?.verdict)||'';
    const bad=p.watch?.status==='degraded';
    progress=`${evoProgressBar(trial.pct,p.status==='canary'?lfT('试用进度','Trial progress'):lfT('观察进度','Watch progress'))}<div class="evo-card-note">${escapeHTML(trial.note)}</div>${verdict?`<div class="evo-card-note${bad?' kb-err':''}">${escapeHTML(verdict)}</div>`:''}`;
    badge=trial.badge;
  }else if(s.verdict||p.error){
    progress=`<div class="evo-card-note${p.status==='failed'?' kb-err':''}">${escapeHTML(p.error||s.verdict)}</div>`;
  }
  const desc=`${evoKindLabel(p.assetKind)} · ${escapeHTML(p.assetName||p.assetId)}`;
  const auto=p.canary?.auto?kbBadge(lfT('L3 自动','L3 Auto'),'info',lfT('由 L3 自治级别自动发起','Started automatically by the L3 autonomy level')):'';
  return `<div class="kb-row kb-go evo-card" role="button" tabindex="0" data-evo-proposal="${escapeHTML(p.id)}" data-evo-key="${escapeHTML(key)}"><div class="kb-row-main">${kbText(escapeHTML(p.title||lfT('改进提案','Improvement proposal')),desc)}${evoMiniSteps(p)}${progress}<div class="evo-card-foot">${badge}${auto}${p.releasedVersion?`<span class="mono">v${p.releasedVersion}</span>`:''}<span>${relativeTime(p.decidedAt||p.updatedAt||p.createdAt)}</span></div></div></div>`;
}
// ---------- Proposals: items waiting on you come first, running ones show progress, recently finished ones are collapsed by default ----------
function evoChangeListHTML(){
  const q=evo.changes.q.trim().toLowerCase(),decisions=new Set(evoProposalBuckets().decide.map(p=>p.id));
  const list=evoAllProposals().filter(p=>(evo.changes.status==='all'||(evo.changes.status==='decide'?decisions.has(p.id):p.status===evo.changes.status))&&(!q||[p.title,p.assetName,p.assetId,p.rationale].some(s=>String(s||'').toLowerCase().includes(q))));
  const pages=Math.max(1,Math.ceil(list.length/10));evo.changes.page=Math.min(Math.max(0,evo.changes.page),pages-1);
  const rows=list.slice(evo.changes.page*10,(evo.changes.page+1)*10).map(p=>{
    const f=(evo.findings||[]).find(f=>f.id===p.findingId),s=evoChangeState(p);
    const reason=f?.summary||f?.title||p.rationale||(p.findingId?lfT('关联问题未载入，打开详情查看','The related problem is not loaded; open the details to see it'):lfT('从角色或规则直接发起','Started directly from a role or rule'));
    return `<div class="evo-change-row"><div><b>${escapeHTML(reason)}</b><small>${escapeHTML(evoIssueDate(p.decidedAt||p.updatedAt||p.createdAt))}</small></div><div class="evo-object">${evoAssetLabel(p)}${p.releasedVersion?`<small>${lfT(`曾发布版本 v${p.releasedVersion}`,`Previously released v${p.releasedVersion}`)}</small>`:''}</div><div class="evo-change-copy"><p>${escapeHTML(p.title||lfT('查看正文修改','View body change'))}</p><div>${evoChangeBadge(p)}${p.canary?.auto?kbBadge(lfT('自动执行','Auto-run'),'info'):''}<small>${escapeHTML(s.note)}</small></div></div><button type="button" class="evo-row-primary" data-evo-proposal="${escapeHTML(p.id)}" data-evo-key="proposal:${escapeHTML(p.id)}" aria-haspopup="dialog">${lfT('查看修改对比','View change comparison')}</button></div>`;
  }).join('');
  return `<div class="evo-change-columns"><span>${lfT('为什么修改','Why it changed')}</span><span>${lfT('修改了哪个对象','Object changed')}</span><span>${lfT('具体改动 / 是否发布','Change / released?')}</span><span>${lfT('操作','Actions')}</span></div>${rows||`<div class="kb-empty">${lfT('没有匹配的修改记录。可从问题详情生成修改建议。','No matching change records. You can draft a change from a problem\'s details.')}</div>`}<footer class="evo-list-footer"><span>${lfT(`当前载入 ${list.length} 项修改 · 不含全部历史`,`${list.length} change${list.length===1?'':'s'} loaded · not the full history`)}</span><nav aria-label="${lfT('修改记录分页','Change record pagination')}"><button type="button" data-evo-change-page="${evo.changes.page-1}"${evo.changes.page===0?' disabled':''}>${lfT('上一页','Previous')}</button><span>${evo.changes.page+1} / ${pages}</span><button type="button" data-evo-change-page="${evo.changes.page+1}"${evo.changes.page+1===pages?' disabled':''}>${lfT('下一页','Next')}</button></nav></footer>`;
}
function evoUpdateChanges(reset=false){if(reset)evo.changes.page=0;const host=$('#evoChangeList');if(host)host.innerHTML=evoChangeListHTML()}
function evoProposalsHTML(){
  const filters=[['all',lfT('全部修改','All changes')],['decide',lfT('需要我处理','Needs my action')],['released',lfT('已发布','Released')],['rolled_back',lfT('已回滚','Rolled back')],['rejected',lfT('未采用','Not adopted')],['failed',lfT('未通过','Not passed')]];
  return `<section class="evo-changes" aria-label="${lfT('修改记录','Change records')}"><div class="evo-toolbar"><label class="kb-search evo-search">${typeof KB_SEARCH_ICON==='string'?KB_SEARCH_ICON:''}<input type="search" data-evo-change-search data-evo-key="change-search" aria-label="${lfT('搜索修改记录','Search change records')}" placeholder="${lfT('搜索问题、角色、规则或改动…','Search problems, roles, rules or changes…')}" value="${escapeHTML(evo.changes.q)}"></label><select class="kb-input" data-evo-change-status aria-label="${lfT('修改状态','Change status')}">${filters.map(([v,t])=>`<option value="${v}"${evo.changes.status===v?' selected':''}>${t}</option>`).join('')}</select><span class="evo-toolbar-hint">${lfT('待确认 ≠ 已发布；试用仅影响部分新运行。','Awaiting confirmation ≠ released; a trial affects only some new runs.')}</span></div><div id="evoChangeList" class="evo-change-table">${evoChangeListHTML()}</div></section>`;
}

// ---------- Assets and policies ----------
function evoAssetsHTML(){
  const items=evo.overview.health||[];
  const levelSeg=h=>`<div class="kb-seg evo-level" aria-label="${escapeHTML(lfT((h.assetName||h.assetId)+' 自治级别',(h.assetName||h.assetId)+' autonomy level'))}">${EVO_LEVELS.map(([v,t,title])=>`<button type="button" data-evo-level="${v}" data-kind="${escapeHTML(h.assetKind)}" data-id="${escapeHTML(h.assetId)}" class="${evoLevelOf(h.assetKind,h.assetId)===v?'active':''}" title="${escapeHTML(h.readOnlyReason&&v>=2?h.readOnlyReason:v===3&&!evo.overview.autoEnabled?lfT('自动进化尚未启用','Auto-evolve is not enabled yet'):title)}"${evo.busy.has(evoAssetKey(h.assetKind,h.assetId))||(v>=2&&h.readOnlyReason)||(v===3&&!evo.overview.autoEnabled)?' disabled':''}>${t.split(' ')[0]}</button>`).join('')}</div>`;
  const rows=items.map(h=>{
    const rate=h.runs?`${Math.round((h.successRate||0)*100)}%`:'—';
    const desc=`${evoKindLabel(h.assetKind)} · ${lfT(`${h.runs||0} 次运行 · 失败 ${h.failed||0} · 返工 ${h.reworked||0}`,`${h.runs||0} run${(h.runs||0)===1?'':'s'} · ${h.failed||0} failed · ${h.reworked||0} reworked`)}${h.latestVersion?` · v${h.latestVersion}`:''}`;
    const key=`asset:${evoAssetKey(h.assetKind,h.assetId)}`;
    return `<div class="kb-row evo-asset-row"><div class="kb-row-main evo-asset-main kb-go" role="button" tabindex="0" data-evo-asset="${escapeHTML(h.assetKind)}" data-id="${escapeHTML(h.assetId)}" data-evo-key="${escapeHTML(key)}">${kbText(escapeHTML(h.assetName||h.assetId),desc+(h.readOnlyReason?` · ${h.readOnlyReason}`:''))}</div>${h.openFindings?kbBadge(lfT(`${h.openFindings} 个问题`,`${h.openFindings} problem${h.openFindings===1?'':'s'}`),'warn'):''}${kbValue(rate,'evo-rate',lfT('近期成功率','Recent success rate'))}${levelSeg(h)}</div>`;
  });
  const note=kbCaption(lfT('L0 关闭不诊断；L1 只报告问题；L2（默认）生成修改稿并回放验证，试用、发布、回滚都由人确认；L3 回放通过后自动小范围试用，试用不差于线上则自动全量，发布后变差自动回滚。自动进化需要管理员启用；共享与平台资产仅供诊断。点资产名查看版本时间线与回滚。','L0 turns diagnosis off. L1 only reports problems. L2 (default) drafts a revision and verifies it by replay; a person confirms the trial, release and rollback. L3 starts a small trial automatically after a passing replay, rolls out fully if the trial is no worse than live, and rolls back automatically if results get worse after release. Auto-evolve must be enabled by an admin; shared and platform assets are diagnosed only. Click an asset name to see its version timeline and roll back.'));
  return kbPanel(kbPanelTitle(lfT('角色与规则的进化方式','How roles and rules evolve'),lfT(`近 ${evo.overview.windowDays||14} 天`,`Last ${evo.overview.windowDays||14} days`)),note+(rows.join('')||`<div class="kb-empty">${lfT('近期没有运行用到可进化的角色或规则','No recent run used a role or rule that can evolve')}</div>`),{label:lfT('角色与规则的进化方式','How roles and rules evolve')})+`<details class="evo-detail-more"><summary>${lfT('查看诊断趋势与统计口径','Diagnosis trend and how it is counted')}</summary>${evoTrendHTML(evoIssueRows())}<p>${lfT('趋势按 UTC 日期与运行 ID 去重，仅统计已载入诊断中的运行；不是执行检查的次数。','The trend is deduplicated by UTC date and run ID and only counts runs in loaded diagnoses; it is not the number of checks run.')}</p></details>`;
}

// ---------- Regression samples ----------
function evoSamplesHTML(){
  const rows=(evo.samples||[]).map(s=>kbRow(kbText(evoRunLink(s.runId,s.runId),escapeHTML(s.note||lfT('无备注','No note'))+(s.workflowId?` · ${escapeHTML(s.workflowId)}`:'')),`${kbValue(relativeTime(s.createdAt))}<button type="button" class="kb-btn small" data-evo-unpin="${escapeHTML(s.runId)}">${lfT('移除','Remove')}</button>`));
  const note=kbCaption(lfT('钉选样本每次提案都会回放，用来守住已知的好结果。在运行详情页点「钉为回归样本」添加。','Pinned samples are replayed for every proposal to protect known good results. Add one with "Pin as regression sample" on a run\'s details page.'));
  return kbPanel(kbPanelTitle(lfT('回归样本','Regression samples'),lfT(`${rows.length} 个`,`${rows.length}`)),note+(rows.join('')||`<div class="kb-empty">${lfT('还没有钉选样本','No pinned samples yet')}</div>`),{label:lfT('回归样本','Regression samples')});
}

// ---------- Drawer ----------
function evoDrawerOpen(title,sub,body,foot,opt={}){
  const seq=kbDrawerOpen(title,sub,body,foot,opt);
  const drawer=$('#kbDrawer');
  drawer?.classList.add('evo-owned');
  drawer?.classList.toggle('evo-wide',!!opt.wide);
  return seq;
}
function evoDrawerOwned(){return !!$('#kbDrawer')?.classList.contains('evo-owned')}
function evoDrawerClose(){if(kbDrawerIsOpen())kbDrawerClose();$('#kbDrawer')?.classList.remove('evo-owned','evo-wide')}
function evoDrawerLive(seq){return seq===kb.drawer.seq&&kbDrawerIsOpen()}

function evoCloseFinding(restore=true){
  const m=evo.modal;evo.modal=null;
  $('#evoDetailPage')?.remove();
  if(restore&&evoActive()){
    evo.tab='issues';history.replaceState(null,'','#/evolution');evoRender();
    evoFocusTask(m);
  }
}
function evoDispose(){clearTimeout(evo.poll);++evo.seq;evoCloseFinding(false);if(typeof evoCloseSOP==='function')evoCloseSOP(false);if(evoDrawerOwned())evoDrawerClose()}
function evoRoute(){
  try{
    const parts=location.hash.replace(/^#\/?/,'').split('/').map(decodeURIComponent);
    if(parts[0]!=='evolution')return null;
    if(parts[1]==='sops'&&parts[2])return {type:'sop',id:parts[2],tab:parts[3]||'trend',scope:parts[4]||'versions'};
    if(parts[1]==='proposals'&&parts[2])return {type:'proposal',id:parts[2]};
    if(parts[1]==='findings'&&parts[2])return {type:'finding',id:parts[2],key:parts[3]||''};
    if(parts[1]==='settings')return {type:'settings',tab:parts[2]==='samples'?'samples':'assets'};
    return {type:'list'};
  }catch{return {type:'list'}}
}
function evoNavigate(hash){
  if(location.hash!==hash)history.pushState({evolutionFrom:location.hash},'',hash);
  evoApplyRoute();
}
function evoBack(){
  const opener=evo.modal;
  evoCloseFinding(false);evo.tab='issues';
  if(history.state?.evolutionFrom==='#/evolution'){history.back()}else history.replaceState(null,'','#/evolution');
  evoRender();
  evoFocusTask(opener);
}
function evoFocusTask(opener){
  const tasks=$('#evoWorkspaceTasks');
  const find=key=>key&&tasks?.querySelector(`[data-evo-key="${CSS.escape(key)}"]`);
  (find(opener?.routeKey)||find(opener?.openerKey)||tasks?.querySelector('button[aria-pressed="true"]')||$('#evoDiagnose'))?.focus();
}
function evoApplyRoute(){
  if(!evoActive())return;
  const r=evoRoute();if(!r||!evo.overview&&r.type!=='list')return;
  if(r.type==='sop'&&typeof evoOpenSOP==='function'){
    if(evoSOPState.view?.workflowId===r.id&&evoSOPState.view?.tab===(r.tab==='change'?'change':'trend'))return;
    return evoOpenSOP(r.id,r.tab,r.scope,true);
  }
  if(typeof evoCloseSOP==='function')evoCloseSOP(false);
  const identity=r.type==='finding'?`finding:${r.id}:${r.key}`:r.type==='proposal'?`proposal:${r.id}`:'';
  if(identity&&evo.modal?.routeKey===identity)return;
  if(r.type==='finding')return evoOpenFinding(r.id,r.key,true);
  if(r.type==='proposal')return evoOpenProposal(r.id,true);
  const opener=evo.modal;
  evoCloseFinding(false);if(evoDrawerOwned())evoDrawerClose();
  evo.tab=r.type==='settings'?r.tab:'issues';
  evoRender();
  if(r.type==='list'&&opener)evoFocusTask(opener);
}
function evoFindingStats(r){
  const {f,c}=r,t=f.triage;
  const stats=`<div><b>${c.count||0}</b><small>${lfT('本类出现次数','Occurrences of this type')}</small></div><div><b>${c.runs||0}</b><small>${lfT('本类受影响运行','Runs affected by this type')}</small></div>`;
  if(!t)return `<div class="evo-finding-stats">${stats}<p>${lfT('旧版诊断，请重新诊断以补全记录与统计。','This is an old diagnosis; diagnose again to complete the record and statistics.')}</p></div>`;
  return `<div class="evo-finding-stats">${stats}<div><b>${evoPct(t.probWorse)}</b><small>${lfT('所属资产比平均差的概率','Chance the asset is worse than average')}</small></div><details class="evo-how"><summary>${lfT(`资产问题率 ${evoPct(t.rate)} · 项目平均 ${evoPct(t.baselineRate)} · 怎么算的`,`Asset problem rate ${evoPct(t.rate)} · project average ${evoPct(t.baselineRate)} · how it is calculated`)}</summary><p>${lfT(`这是该资产所有问题的综合判定，不是当前报错的独立概率。${escapeHTML(t.reason||'')}。Beta-Binomial 先验强度为 10 次运行，旧运行每 7 天权重减半，返工按半次计。`,`This is the combined verdict for all of the asset's problems, not an independent probability for this error. ${escapeHTML(t.reason||'')}. The Beta-Binomial prior is worth 10 runs, older runs lose half their weight every 7 days, and a rework counts as half a run.`)}</p><p>${lfT(`当前版本 ${t.runs} 次运行；90% 区间 ${evoPct(t.rateLow)}–${evoPct(t.rateHigh)}。${t.staleRuns?`另有 ${t.staleRuns} 次运行用的是旧版本，没有计入。`:''}`,`Current version: ${t.runs} runs; 90% interval ${evoPct(t.rateLow)}–${evoPct(t.rateHigh)}. ${t.staleRuns?`${t.staleRuns} more runs used an older version and are not counted.`:''}`)}</p></details></div>`;
}
function evoMountDetail(title,openerKey,row=null){
  evoCloseFinding(false);if(evoDrawerOwned())evoDrawerClose();
  const asset=row?.f||evoAllProposals().find(p=>openerKey===`proposal:${p.id}`);
  const m={row,openerKey:asset?`asset:${evoAssetKey(asset.assetKind,asset.assetId)}`:openerKey,routeKey:openerKey,projectId:evo.projectId,status:'',page:0,data:null,evidence:null,evidenceCache:new Map(),compareFilter:'all',viewOpen:[]};
  evo.modal=m;evo.tab='issues';
  $('#evolutionBody').innerHTML=`
    <section id="evoDetailPage" aria-labelledby="evoFindingTitle">
      <button type="button" class="evo-back" data-evo-list-back>‹ ${lfT('返回改进任务','Back to improvement tasks')}</button>
      <div id="evoDetailStatus">${evoReadErrorHTML()}</div>
      <header class="evo-detail-head">
        <div class="evo-workspace-heading">
          <div class="evo-review-identity"><span id="evoDetailGlyph" class="evo-review-glyph"></span><div>
            <h1 id="evoFindingTitle" tabindex="-1">${escapeHTML(title)}</h1>
            <div id="evoDetailObject" class="evo-detail-object"></div>
          </div></div>
        </div>
        <div id="evoDetailActions" class="evo-detail-actions"></div>
      </header>
      <div id="evoDetailProgress"></div>
      <div id="evoDetailBody" class="evo-detail-grid"><div class="kb-empty">${lfT('正在读取…','Loading…')}</div></div>
      ${evoStoryEvidenceDialogHTML()}
    </section>`;
  $('#evoEvidenceDialog').addEventListener('close',()=>evoCloseStoryEvidence(m));
  evoRenderOverviewHeader();
  $('#evoFindingTitle').focus({preventScroll:true});
  $('#evoDetailPage').scrollIntoView?.({block:'start'});
  return m;
}
function evoDetailTrackHTML(p,finding){
  const steps=p?evoStages(p).steps:EVO_STAGES.map(([k,t],i)=>({k,t,state:i?'todo':'active',note:''}));
  const [problem,draft,replay,trial,release,watch]=steps;
  problem.t=lfT('诊断','Diagnosis');
  draft.t=lfT('生成修改','Draft change');
  watch.t=lfT('观察','Watch');
  if(!p){
    problem.note=lfT('待开始修改','Ready to start');
    if(finding&&evoSnoozed(finding)){problem.state='stop';problem.note=lfT('已暂缓','Snoozed')}
    else if(finding&&evoIssueState(finding)==='done'){problem.state='stop';problem.note=lfT('已归档','Archived')}
  }else if(p.status==='pending'&&!p.summary?.passed){
    replay.state='wait';replay.note=lfT('待确认结果','Awaiting result');
    trial.state='todo';trial.note='';
  }else if(p.status==='pending'){
    trial.note=lfT('待确认试用','Trial to confirm');
  }else if(p.status==='canary'&&p.canary?.status==='passed'){
    trial.state='done';trial.note=lfT('通过','Passed');
    release.state='wait';release.note=lfT('待确认发布','Release to confirm');
  }else if(p.status==='rolled_back'){
    watch.state='stop';watch.note=lfT('已回滚','Rolled back');
  }
  const current=steps.findIndex(step=>['active','wait','fail','stop'].includes(step.state));
  const targets=['evoProblemEvidenceDetails','evoFullChange','evoValidationResults'];
  return `<ol class="evo-detail-track" aria-label="${lfT('进化进度','Evolution progress')}">${steps.map((step,i)=>{
    const active=i===current;
    const note=step.note||EVO_STEP_STATE[step.state];
    return `<li class="is-${step.state}"${active?' aria-current="step"':''}>
      <button type="button" ${targets[i]?`data-evo-progress-target="${targets[i]}"`:p?`data-evo-progress-stage="${step.k}"`: 'disabled'}>
        <span aria-hidden="true">${EVO_STEP_ICON[step.state]||i+1}</span>
        <b>${escapeHTML(step.t)}</b>
        ${active||step.state==='skip'?`<small>${escapeHTML(note)}</small>`:`<small class="evo-review-sr">${escapeHTML(EVO_STEP_STATE[step.state])}</small>`}
      </button>
    </li>`;
  }).join('')}</ol>`;
}
function evoDetailLayout(m,p=null){
  const r=m.row,asset=p||r?.f;
  m.viewOpen=[...document.querySelectorAll('#evoDetailPage details[open][id]')].map(d=>d.id);
  const problem=evoStoryProblemText(m,p);
  if(asset)$('#evoFindingTitle').textContent=evoStoryBrief(problem,72)||asset.assetName||asset.assetId;
  $('#evoDetailGlyph').innerHTML=evoFindingPriorityHTML(r?.f)||evoReviewIcon(asset?.assetKind==='rule'?'doc':'robot');
  $('#evoDetailObject').innerHTML=evoReviewVersionHTML(asset,p,r?.f);
  $('#evoDetailProgress').innerHTML=p||!m.proposalId?evoDetailTrackHTML(p,r?.f):'';
  $('#evoDetailBody').innerHTML=evoReviewDetailHTML(m,p);
  if(!p)$('#evoProblemBox').textContent=m.proposalId?lfT('正在读取修改…','Loading the change…'):'';
  if(!p&&r)$('#evoDetailActions').innerHTML=evoFindingActions(r.f);
  m.viewOpen.forEach(id=>{const d=document.getElementById(id);if(d)d.open=true});
  evoSetDetailTab(m.detailTab||(p||m.proposalId?'change':'records'),false);
  if(p)evoRenderComparisonList(m);
  if($('#evoEvidenceDialog').open&&m.evidence)evoSelectEvidence(m.evidence,false);
  window.AgentFlowHarnessIcons?.hydrate($('#evoDetailPage'));
}
function evoSetDetailTab(key,remember=true){
  const m=evo.modal;if(!m||!['validation','change','records'].includes(key))return;
  m.detailTab=key;
  if($('#evoReviewWorkbench')?.classList.contains('evo-story-workbench')){
    return;
  }
  $$('[data-evo-detail-tab]').forEach(tab=>{const active=tab.dataset.evoDetailTab===key;tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1});
  ['validation','change','records'].forEach(id=>{$(`#evoDetailPanel-${id}`).hidden=id!==key});
  const workbench=$('#evoReviewWorkbench');if(workbench)workbench.dataset.view=key;
  if(remember){
    m.evidenceTouched=true;
    if(key==='records'){
      const record=(m.data?.items||[]).find(r=>r.runId===m.lastRun&&!r.unavailable)||(m.data?.items||[]).find(r=>!r.unavailable);
      if(record)evoSelectEvidence({type:'run',id:record.runId});
      else evoEmptyDetailEvidence(m,'records');
    }else if(key==='validation'){
      const records=m.proposal?.replays||[],replay=records.find(r=>r.id===m.lastReplay)||records.find(r=>r.outcome==='regressed')||records.find(r=>r.outcome==='fixed')||records[0];
      if(replay)evoSelectEvidence({type:'replay',id:replay.id});
      else evoEmptyDetailEvidence(m,'validation');
    }
    $(`#evoDetailTab-${key}`)?.focus({preventScroll:true});
  }
}
function evoEmptyDetailEvidence(m,key){
  m.evidence=null;m.evidenceRequest=null;
  $('#evoEvidenceTitle').textContent=key==='records'?lfT('原问题 · 运行证据','Original problem · run evidence'):lfT('验证证据 · 新旧对比','Validation evidence · old vs new');
  $('#evoEvidenceCount').textContent='';
  $('#evoEvidenceBody').innerHTML=key==='records'&&m.dataError?`<div class="evo-evidence-empty">${lfT('读取问题样本失败：','Could not load the problem samples: ')}${escapeHTML(m.dataError)} <button type="button" class="kb-btn small" data-evo-record-retry>${lfT('重试','Retry')}</button></div>`:`<div class="evo-evidence-empty">${key==='records'?(m.data?lfT('暂无可访问的问题样本','No accessible problem samples'):lfT('正在读取问题样本…','Loading problem samples…')):lfT('尚无验证样本','No validation samples yet')}</div>`;
}
function evoFindingActions(f){
  const level=evoLevelOf(f.assetKind,f.assetId),blocked=level<2||evoIssueState(f)==='done'||evoSnoozed(f);
  return `<button type="button" class="kb-btn primary" data-evo-propose="${escapeHTML(f.id)}"${blocked?' disabled':''} data-tooltip="${lfT('修改角色指令或规则正文','Edit the role instructions or rule body')}">${evoReviewIcon('edit')}${lfT('开始修改','Start change')}</button>`;
}
function evoRecommendation(r,p){
  const f=r?.f,level=f?evoLevelOf(f.assetKind,f.assetId):2;
  let title=lfT('先观察更多运行','Watch more runs first'),note=lfT('现有证据不足以确定改正文能解决问题。','The evidence so far cannot show that changing the body would fix the problem.');
  if(f&&!f.triage){title=lfT('重新检查最近运行','Re-check recent runs');note=lfT('旧诊断缺少当前版本的依据。','The old diagnosis has no evidence for the current version.')}
  else if(f&&evoSnoozed(f)){title=lfT('已暂缓处理','Snoozed');note=lfT('取消暂缓后再开始修改。','Cancel the snooze before starting a change.')}
  else if(f&&evoIssueState(f)==='done'){title=lfT('已归档','Archived');note=f.closeNote||lfT('归档不等于已经验证修复。','Archiving does not mean the fix was verified.')}
  else if(f&&level<2){title=lfT('当前只报告问题','Report-only for now');note=lfT('如需生成修改，在进化设置中调整该对象的策略。','To draft changes, adjust this object\'s policy in Evolution settings.')}
  else if(f&&evoVerdict(f)==='fix'){title=lfT('生成修改并验证','Draft a change and validate it');note=lfT('先改角色指令或规则，不直接改业务代码。','Change the role instructions or rule first; do not edit business code directly.')}
  if(p){
    const map={drafting:[lfT('正在生成修改','Drafting a change'),lfT('生成完成后自动进行历史验证。','Historical validation runs automatically once drafting finishes.')],validating:[lfT('正在验证修改稿','Validating the revised draft'),lfT('等待回放结果，当前正文还没有改变。','Waiting for the replay result; the current body has not changed.')],pending:p.summary?.passed?[lfT('先小范围试用','Start with a small-scale trial'),lfT('历史验证已通过；建议用真实新运行继续检查。','Historical validation passed; keep checking with real new runs.')]:[lfT('暂不发布','Do not release yet'),lfT('验证尚未通过或证据不足，请先检查结果。','Validation has not passed or the evidence is thin; check the results first.')],canary:p.canary?.status==='passed'?[lfT('可确认全量发布','Ready to confirm full release'),lfT('试用未达到退化阈值，不代表已经证明质量提升。','The trial did not hit the degradation threshold, which does not prove quality improved.')]:[lfT('继续等待试用结果','Keep waiting for trial results'),lfT('当前只分流部分运行，未全量发布。','Only some runs are routed to it; it is not fully released.')],released:p.watch?.status==='degraded'?[lfT('建议回滚','Roll back recommended'),lfT('发布后出现退化，请先检查受影响运行。','Results degraded after release; check the affected runs first.')]:[lfT('继续观察新版本','Keep watching the new version'),lfT('曾发布不等于当前仍在生效，以版本核对为准。','Having been released does not mean it is still in effect; check the version to be sure.')],failed:[lfT('检查失败原因后重新生成','Check why it failed, then draft it again'),lfT('不要把失败修改稿直接当作有效修复。','Do not treat a failed draft as a valid fix.')],rejected:[lfT('此修改未采用','This change was not adopted'),lfT('可查看历史依据。','You can review the history.')],rolled_back:[lfT('此修改已回滚','This change was rolled back'),lfT('后续修改需要重新发起。','Any further change has to be started again.')]};
    [title,note]=map[p.status]||[title,note];
    if(p.status==='pending'&&p.summary?.regressed>0){title=lfT(`先检查 ${p.summary.regressed} 条退化`,`Check ${p.summary.regressed} regression${p.summary.regressed===1?'':'s'} first`);note=lfT('即使达到验证通过条件，也应先确认改坏的样本能否接受。','Even if the pass criteria are met, first confirm whether the regressed samples are acceptable.')}
    if(f?.status==='open'&&!f.proposalId&&['failed','rejected','rolled_back'].includes(p.status)){title=lfT('重新生成修改','Draft the change again');note=lfT('原问题已重开，保留这次修改作为历史证据。','The original problem was reopened; this change is kept as historical evidence.')}
  }
  return {title,note};
}
function evoDecisionHTML(r,p,proposalId=''){
  let {title:label,note}=evoRecommendation(r,p),tone='';
  if(p){
    const s=p.summary||{},state=evoChangeState(p);label=state.label;tone=state.tone;
    if(p.status==='pending'){
      if(s.regressed>0){label=lfT(`历史验证含 ${s.regressed} 条退化`,`Historical validation has ${s.regressed} regression${s.regressed===1?'':'s'}`);note=lfT('先检查退化样本，再决定是否试用。','Check the regressed samples first, then decide whether to run a trial.');tone='err'}
      else if(s.passed&&s.finished>0){label=lfT('历史验证通过','Historical validation passed');note=lfT(`${s.finished} 条样本 · 已修复 ${evoNum(s.fixed)} 条 · 尚未发布`,`${s.finished} sample${s.finished===1?'':'s'} · ${evoNum(s.fixed)} fixed · not released yet`);tone='ok'}
      else{label=lfT('等待有效验证结果','Waiting for valid validation results');note=lfT('当前证据不足，暂不发布。','The evidence is thin for now; do not release yet.');tone='warn'}
    }else if(p.status==='validating'){label=lfT('历史验证中','Validating against history');note=lfT(`已完成 ${s.finished||0}/${s.total||0} 条 · 当前正文未改变`,`${s.finished||0}/${s.total||0} done · current body unchanged`)}
    else if(p.status==='drafting'){note=lfT('完成后自动进行历史验证 · 当前正文未改变','Historical validation runs automatically once drafting finishes · current body unchanged')}
  }else if(proposalId){label=lfT('正在读取修改','Loading the change');note=lfT('等待修改稿和验证结果。','Waiting for the revised draft and validation results.')}
  else if(r?.f?.triage&&evoLevelOf(r.f.assetKind,r.f.assetId)>=2&&!evoSnoozed(r.f)&&evoIssueState(r.f)!=='done'){
    label={fix:lfT('建议处理','Recommended to fix'),watch:lfT('继续观察','Keep watching'),noise:lfT('可能偶发','Possibly a one-off')}[r.f.triage.verdict]||lfT('依据不足','Not enough evidence');
  }
  return `<strong class="${tone?`evo-decision-${tone}`:''}">${escapeHTML(label)}</strong><span>${escapeHTML(note)}</span>`;
}
function evoEffectSummaryHTML(p){
  const s=p.summary||{},count=(label,n,tone='')=>`<div><small>${label}</small><b class="${tone}">${evoNum(n)}</b></div>`;
  const counts=s.finished?`<div class="evo-effect-numbers">${count(lfT('历史验证 · 已修复','Historical validation · fixed'),s.fixed,'evo-good')}${count(lfT('退化','Regressed'),s.regressed,s.regressed?'evo-bad':'')}${count(lfT('无变化','Unchanged'),s.unchanged)}${s.changed?count(lfT('结论改变','Verdict changed'),s.changed):''}${s.blocked?count(lfT('阻塞','Blocked'),s.blocked):''}</div>`:`<p class="evo-muted">${lfT('暂无验证结果','No validation results yet')}</p>`;
  const w=p.watch,c=p.canary,arms=w?[[w.baseline,lfT('发布前','Before release')],[w.current,lfT('发布后','After release')]]:c?[[c.control,lfT('试用 · 当前','Trial · current')],[c.canary,lfT('试用 · 修改稿','Trial · revised draft')]]:[];
  const comparison=arms.length?`<div class="evo-effect-numbers evo-effect-arms">${arms.map(([a,t])=>`<div><small>${t} · ${lfT('一次成功','first-pass success')}</small><b>${a?.runs>0&&Number.isFinite(a.clean)?`${a.clean}/${a.runs}`:'—'}</b></div>`).join('')}</div>`:'';
  const progress=p.status==='canary'&&c?`<p class="evo-muted">${lfT(`${c.percent}% 试用 · 两组各需 ${c.minRuns} 次`,`${c.percent}% trial · each group needs ${c.minRuns} runs`)}</p>`:'';
  return `${counts}${comparison}${progress}${p.error?`<p class="evo-bad">${escapeHTML(p.error)}</p>`:''}<details class="evo-detail-more"><summary>${lfT('验证明细','Validation details')}</summary>${evoValidationSummary(p)}<button type="button" class="kb-btn small" data-evo-process="${escapeHTML(p.id)}">${lfT('查看运行与判定','View runs and verdicts')}</button></details>`;
}
function evoDetailSection(n,title,body){return `<section class="evo-detail-section"><h3><span>${n}</span>${title}</h3>${body}</section>`}
function evoDismissButtonHTML(f){
  const queued=(evo.overview?.queue||[]).some(item=>item.findingId===f.id&&item.status==='queued');
  const reason=queued?lfT('该问题已排入后续改进，请先在改进任务里取消排队','Cancel the queued improvement before dismissing this finding.')
    :f.status!=='open'?lfT('已进入改进流程或已关闭的问题不能忽略','Findings under improvement or already closed cannot be dismissed.'):'';
  return `<button type="button" class="kb-btn quiet small" data-evo-dismiss="${escapeHTML(f.id)}"${reason?` disabled title="${escapeHTML(reason)}"`:''}>${lfT('忽略','Ignore')}</button>`;
}
function evoProblemHTML(r,p=null){
  const f=r?.f,c=r?.c;
  const records=r?`<div id="evoRunPreview" class="evo-run-preview"></div><details class="evo-detail-more" id="evoRunDetails"><summary>${lfT('全部运行记录','All run records')}</summary><select class="kb-input" aria-label="${lfT('运行结果','Run result')}" data-evo-record-status><option value="">${lfT('全部结果','All results')}</option><option value="failed">${lfT('失败','Failed')}</option><option value="succeeded">${lfT('成功','Succeeded')}</option><option value="reworked">${lfT('返工后成功','Success after rework')}</option><option value="unavailable">${lfT('记录不可用','Record unavailable')}</option></select><div id="evoFindingRecords" aria-live="polite"></div></details><details class="evo-detail-more" id="evoDiagnosisDetails"><summary>${lfT('诊断与处理','Diagnosis and handling')}</summary>${evoFindingStats(r)}<p>${lfT(`处理范围：${escapeHTML(f.assetName||f.assetId)} 的全部问题。`,`Scope: all problems of ${escapeHTML(f.assetName||f.assetId)}.`)}</p><div class="evo-finding-actions">${evoIssueState(f)==='done'?`<span>${escapeHTML(f.closeNote||lfT('已归档','Archived'))}</span>`:`<button type="button" class="kb-btn small" data-evo-snooze="${escapeHTML(f.id)}" data-days="${evoSnoozed(f)?0:EVO_SNOOZE_DAYS}"${f.status!=='open'?' disabled':''}>${evoSnoozed(f)?lfT('取消暂缓','Cancel snooze'):lfT('暂缓 7 天','Snooze for 7 days')}</button>${evoDismissButtonHTML(f)}${!f.triage?`<button type="button" class="kb-btn small" data-evo-rediagnose>${lfT('重新检查','Re-check')}</button>`:''}`}</div></details>`:'';
  const t=f?.triage,judgment=t?({fix:lfT('建议处理','Recommended to fix'),watch:lfT('继续观察','Keep watching'),noise:lfT('可能偶发','Possibly a one-off')}[t.verdict]||lfT('待判断','To be judged')):lfT('依据不足','Not enough evidence');
  const estimate=t&&Number.isFinite(t.score)?lfT(`预计每周额外 ${evoNum(t.score)} 次问题运行`,`About ${evoNum(t.score)} extra problem runs expected per week`):lfT('暂无影响估计','No impact estimate yet');
  return `<h2>${lfT('问题判断','Problem assessment')}${r?`<span class="evo-muted">${lfT(`${c.runs||0} 次运行受影响`,`${c.runs||0} run${(c.runs||0)===1?'':'s'} affected`)}</span>`:''}</h2><div class="evo-judgment-summary"><strong class="v-${escapeHTML(t?.verdict||'unknown')}">${escapeHTML(judgment)}</strong><span>${estimate}</span></div><p class="evo-judgment-scope">${lfT(`原问题判定针对整个${escapeHTML(evoKindLabel(f?.assetKind))}，不是本类问题的独立评分。`,`The original verdict applies to the whole ${escapeHTML(evoKindLabel(f?.assetKind))}, not an independent score for this problem type.`)}</p>${p?.rationale?`<p class="evo-problem-lead">${escapeHTML(evoProblemText(c?.label||f?.title||p.title))}</p><details class="evo-detail-more evo-cause" id="evoRationaleDetails"><summary>${lfT('修改理由 · 模型建议，待验证','Rationale for the change · model suggestion, unverified')}</summary><p id="evoFindingEvidence" class="evo-problem-lead">${escapeHTML(p.rationale)}</p></details>`:`<p id="evoFindingEvidence" class="evo-problem-lead">${escapeHTML(evoProblemText(f?.summary||c?.label||p?.title||lfT('关联问题未载入','The related problem is not loaded')))}</p>`}${records}`;
}
function evoOpenFinding(id,key,fromRoute=false){
  if(!fromRoute)return evoNavigate(`#/evolution/findings/${encodeURIComponent(id)}/${encodeURIComponent(key||'')}`);
  const r=evoIssueRows().find(x=>x.f.id===id&&(key===undefined||x.key===key));
  if(!r){evoMountDetail(lfT('问题不可用','Problem unavailable'),`finding:${id}:${key||''}`);$('#evoDetailBody').innerHTML=`<div class="kb-empty">${lfT('问题已删除或不在当前项目中','The problem was deleted or is not in this project')}</div>`;return}
  const m=evoMountDetail(r.title,evoIssueKey(r),r),f=r.f,p=evoFindingProposal(f);
  m.proposalId=f.proposalId||p?.id||'';evoDetailLayout(m);
  if(m.proposalId)evoLoadDetailProposal(m);
  else $('#evoDetailActions').innerHTML=evoFindingActions(f);
  evoLoadFindingRuns(m);
}
function evoBeforeAfterHTML(p,fullContext=false,changesOnly=false,compact=false){
  if(!p.candidateContent)return `<div class="kb-line-note">${p.status==='drafting'?lfT('正在生成修改…','Drafting the change…'):lfT('暂无指令修改','No instruction changes')}</div>`;
  const old=p.baseContent||'',next=p.candidateContent,diff=evoLineDiff(old,next),keep=new Set();
  const numbered=old.split('\n').length*next.split('\n').length<=2500000;
  diff.forEach(([k],i)=>{if(k!=='ctx')for(let j=Math.max(0,i-2);j<=Math.min(diff.length-1,i+2);j++)keep.add(j)});
  const column=side=>{
    const out=[];let skipped=0,lineNo=0,changes=0;
    const flush=()=>{if(skipped){if(!changesOnly)out.push(`<div class="evo-diff-skip">… ${lfT(`${skipped} 行未改动`,`${skipped} unchanged line${skipped===1?'':'s'}`)}</div>`);skipped=0}};
    diff.forEach(([k,line],i)=>{
      if(k!=='ctx'&&k!==side)return;
      lineNo++;
      if(!fullContext&&k==='ctx'&&(changesOnly||!keep.has(i))){skipped++;return}
      if(compact&&k===side&&++changes>3)return;
      flush();
      out.push(`<div class="evo-diff-line ${k}">${numbered?`<span class="evo-split-number">${lineNo}</span>`:''}<span>${k==='add'?'+':k==='del'?'−':' '}</span><code>${escapeHTML(line)}</code></div>`);
    });
    flush();
    if(compact&&changes>3)out.push(`<div class="evo-diff-skip">${lfT(`… ${changes-3} 行改动`,`… ${changes-3} changed line${changes-3===1?'':'s'}`)}</div>`);
    return out.join('')||`<div class="kb-line-note">${lfT('该侧没有改动行','No changed lines on this side')}</div>`;
  };
  const label=(version,title)=>`${version?`<b>v${version}</b>`:''}${title}`;
  return `<div class="evo-before-after">
    <section><h4>${label(p.baseVersion,lfT('原指令','Original instructions'))}</h4><div>${column('del')}</div></section>
    <span class="evo-split-direction">${evoReviewIcon('arrow-right')}</span>
    <section><h4>${label(p.releasedVersion,p.releasedVersion?lfT('已发布指令','Released instructions'):lfT('AI 修改稿','AI revised draft'))}</h4><div>${column('add')}</div></section>
  </div>`;
}
function evoValidationSummary(p){
  const s=p.summary||{},hasResult=(s.total||0)>0;
  const counts=[[lfT('已修复','Fixed'),s.fixed,'ok'],[lfT('退化','Regressed'),s.regressed,'err'],[lfT('无变化','Unchanged'),s.unchanged,''],[lfT('结论改变','Verdict changed'),s.changed,'info'],[lfT('阻塞','Blocked'),s.blocked,'warn']].filter(([,n])=>Number(n)>0);
  return `<div class="evo-validation-summary"><h4>${lfT('用历史运行验证','Validate against historical runs')}</h4><p>${hasResult?lfT(`换成修改稿正文重跑 ${s.total} 条历史运行，完成 ${s.finished||0} 条。`,`Replayed ${s.total} historical run${s.total===1?'':'s'} with the revised body; ${s.finished||0} finished.`):lfT('尚无历史运行验证结果。','No historical-run validation results yet.')}</p>${hasResult?`<div class="evo-count-row">${counts.map(([label,n,tone])=>kbBadge(`${label} ${n}`,tone)).join('')}</div>`:''}${s.verdict?`<p>${escapeHTML(evoResultText(s.verdict))}</p>`:''}${p.error?`<p class="kb-err">${escapeHTML(p.error)}</p>`:''}<small>${lfT('“无变化”只说明结果相同；历史验证通过不保证未来没有问题。','“Unchanged” only means the result is the same; passing historical validation does not guarantee future problems will not occur.')}</small></div>${p.canary?`<details class="evo-detail-more"${p.status==='canary'?' open':''}><summary>${lfT('真实运行的小范围试用结果','Small-scale trial results on real runs')}</summary>${evoCanaryHTML(p.canary)}</details>`:''}${p.watch?`<details class="evo-detail-more" open><summary>${lfT('发布后的运行表现','Run performance after release')}</summary>${evoWatchHTML(p.watch)}<p>${lfT('这是运行成功、返工与失败的对比，不等于原问题未复发或已彻底解决。','This compares successful, reworked and failed runs; it does not mean the original problem has not recurred or is fully resolved.')}</p></details>`:''}`;
}
function evoProposalActions(p){
  const reopened=(evo.findings||[]).find(f=>f.id===p.findingId&&f.status==='open'&&!f.proposalId);
  const retry=reopened&&['failed','rejected','rolled_back'].includes(p.status)?`<button type="button" class="kb-btn primary" data-evo-propose="${escapeHTML(reopened.id)}"${evoLevelOf(reopened.assetKind,reopened.assetId)<2?' disabled':''}>${lfT('重新生成修改建议','Draft the change suggestion again')}</button>`:'';
  const pid=escapeHTML(p.id),asset=retry;
  const ready=p.summary?.passed&&!!p.candidateContent;
  if(p.status==='pending'){
    const review=(p.replays||[]).some(r=>r.outcome==='regressed');
    return `${review?`<button type="button" class="kb-btn primary" data-evo-review-regressions>${evoReviewIcon('alert')}${lfT('查看退化','Review regressions')}</button>`:''}<button type="button" class="kb-btn${review?'':' primary'}" data-evo-canary="${pid}"${ready?'':' disabled'}>${evoReviewIcon('play')}${lfT('小范围试用','Small-scale trial')}</button><details class="evo-secondary-actions"><summary aria-label="${lfT('更多操作','More actions')}" data-tooltip="${lfT('更多操作','More actions')}">···</summary><div><button type="button" class="kb-btn" data-evo-approve="${pid}"${ready?'':' disabled'}>${evoReviewIcon('arrow-up')}${lfT('直接发布','Release directly')}</button><button type="button" class="kb-btn quiet" data-evo-reject="${pid}">${evoReviewIcon('close')}${lfT('不采用','Do not adopt')}</button>${asset}</div></details>`;
  }
  if(p.status==='canary')return `<button type="button" class="kb-btn quiet" data-evo-reject="${pid}" data-trial="1">${evoReviewIcon('stop')}${lfT('停止试用','Stop trial')}</button>${asset}<button type="button" class="kb-btn primary" data-evo-approve="${pid}" data-trial="${p.canary?.status==='passed'?'passed':'running'}"${p.canary?.status==='passed'?'':' disabled'}>${evoReviewIcon('arrow-up')}${lfT('发布','Release')}</button>`;
  if(['drafting','validating'].includes(p.status))return `<button type="button" class="kb-btn quiet" data-evo-reject="${pid}">${lfT('取消修改','Cancel change')}</button>${asset}`;
  if(p.status==='released'&&['watching','degraded'].includes(p.watch?.status)&&p.watch.prevVersion)return `${asset}<button type="button" class="kb-btn${p.watch.status==='degraded'?' primary':''}" data-evo-rollback="${p.watch.prevVersion}" data-kind="${escapeHTML(p.assetKind)}" data-id="${escapeHTML(p.assetId)}">${evoReviewIcon('undo')}${lfT(`回滚 v${p.watch.prevVersion}`,`Roll back to v${p.watch.prevVersion}`)}</button>`;
  if(p.status==='failed'&&p.candidateContent&&typeof isPlatformAdmin==='function'&&isPlatformAdmin())return `${asset}<button type="button" class="kb-btn" data-evo-approve="${pid}" data-force="1">${lfT('强制发布','Force release')}</button>`;
  return asset;
}
function evoOpenProposal(id,fromRoute=false){
  if(!fromRoute)return evoNavigate(`#/evolution/proposals/${encodeURIComponent(id)}`);
  const m=evoMountDetail(lfT('正文修改','Body change'),`proposal:${id}`);m.proposalId=id;
  evoDetailLayout(m);evoLoadDetailProposal(m);
}
async function evoLoadDetailProposal(m){
  if(evo.modal!==m)return;
  const request={};m.proposalRequest=request;m.liveVersion=null;m.liveVersionError=false;
  if(!m.proposal){$('#evoDetailActions').innerHTML='';}
  else $$('[data-evo-approve],[data-evo-canary],[data-evo-traffic-apply]').forEach(b=>b.disabled=true);
  try{
    const p=await api(`/api/evolution/proposals/${encodeURIComponent(m.proposalId)}`,{silent:true});
    if(evo.modal!==m||m.proposalRequest!==request||m.projectId!==evoProjectId())return;
    const currentForm=$('#evoDetailCanary'),formState=currentForm?.open?{percent:$('#evoCanaryPercent')?.value,min:$('#evoCanaryMinRuns')?.value,focus:currentForm.contains(document.activeElement)?document.activeElement.id:''}:null;
    for(const [key,data] of m.evidenceCache)if(data.replay){const current=(p.replays||[]).find(r=>r.id===data.replay.id);if(!current||!evoTime(current.finishedAt)||JSON.stringify(current)!==JSON.stringify(data.replay))m.evidenceCache.delete(key)}
    if(m.evidence?.type==='replay'&&!(p.replays||[]).some(r=>r.id===m.evidence.id))$('#evoEvidenceDialog').close();
    m.proposal=p;
    evoRefreshProcessTrial(p);
    if(m.openerKey.startsWith('proposal:'))m.openerKey=`asset:${evoAssetKey(p.assetKind,p.assetId)}`;
    if(!m.row)m.row=evoIssueRows().find(r=>r.f.id===p.findingId||r.f.proposalId===p.id)||null;
    evoDetailLayout(m,p);
    $('#evoTrialHost').innerHTML=p.status==='pending'&&p.summary?.passed&&p.candidateContent?`<dialog id="evoDetailCanary" class="evo-review-trial-dialog" aria-labelledby="evoTrialTitle"><header><h2 id="evoTrialTitle">${evoReviewIcon('flask')}${lfT('试用','Trial')}</h2><button type="button" class="kb-btn quiet small" data-evo-trial-close aria-label="${lfT('关闭试用设置','Close trial settings')}">${evoReviewIcon('close')}</button></header>${evoCanaryFormHTML(p.id)}</dialog>`:'';
    if(formState&&$('#evoDetailCanary')){$('#evoCanaryPercent').value=formState.percent;$('#evoCanaryMinRuns').value=formState.min;$('#evoDetailCanary').showModal();if(formState.focus)document.getElementById(formState.focus)?.focus({preventScroll:true})}
    m.viewOpen.forEach(id=>{const d=document.getElementById(id);if(d)d.open=true});
    $('#evoDetailActions').innerHTML=evoProposalActions(p);
    $$('#evoDetailActions [data-evo-approve], #evoDetailActions [data-evo-canary], #evoDetailCanary [data-evo-canary]').forEach(b=>b.disabled=true);
    window.AgentFlowHarnessIcons?.hydrate($('#evoDetailPage'));
    if(m.row){if(m.data)evoRenderFindingRuns();else evoLoadFindingRuns(m)}
    evoLoadLiveVersion(m,p,request);
  }catch(err){
    if(evo.modal!==m||m.proposalRequest!==request||m.projectId!==evoProjectId())return;
    $('#evoDetailActions').innerHTML='';
    evoSyncTraffic();
    $('#evoProblemBox').innerHTML=`<strong>${lfT('修改暂不可用','Change unavailable')}</strong><span>${lfT('读取失败，请重试。','Failed to load. Please try again.')}</span>`;
    const host=$('#evoLinkedChange')||$('#evoDetailBody');
    host.innerHTML=`<div class="kb-empty">${lfT('读取修改失败：','Could not load the change: ')}${escapeHTML(err.message)} <button type="button" class="kb-btn" data-evo-detail-refresh>${lfT('重试','Retry')}</button></div>`;
    evoSetDetailTab('change',false);
  }
}
async function evoLoadLiveVersion(m,p,request){
  try{
    const v=await api(`/api/evolution/assets/${encodeURIComponent(p.assetKind)}/${encodeURIComponent(p.assetId)}/versions`,{silent:true});
    if(evo.modal!==m||m.proposalRequest!==request||m.projectId!==evoProjectId())return;
    let note=lfT('当前正文未匹配已登记版本，可在历史版本中核对。','The current body does not match any registered version; check it in the version history.');
    const changed=!!(v.liveHash&&p.baseHash&&v.liveHash!==p.baseHash),draft=['pending','validating','drafting','canary','failed'].includes(p.status);
    if(v.currentVersion)note=lfT(`当前登记版本为 v${v.currentVersion}。`,`The registered version is v${v.currentVersion}.`);
    if(p.status==='rolled_back')note+=lfT(' 此修改已回滚。',' This change was rolled back.');
    else if(p.releasedVersion&&v.currentVersion)note+=v.currentVersion===p.releasedVersion&&!v.drifted?lfT(' 此次发布的正文当前仍生效。',' The body from this release is still in effect.'):lfT(' 此次发布的正文已被替换或在版本外修改。',' The body from this release has been replaced or edited outside versioning.');
    else if(draft&&changed)note+=lfT(' 当前正文已变化，不能直接发布这份旧修改稿，请重新生成建议。',' The current body has changed, so this old draft cannot be released directly; draft the suggestion again.');
    else if(draft&&v.liveHash&&p.baseHash)note+=lfT(' 当前正文与修改前快照一致，修改稿尚未全量发布。',' The current body matches the pre-change snapshot; the revised draft has not been fully released.');
    m.liveVersion=v;
    $('#evoLiveVersion').textContent=v.drifted?lfT('正文存在版本外修改','Body edited outside versioning'):draft&&changed?lfT('正文已变化 · 需重新生成','Body changed · draft again'):v.currentVersion?lfT(`当前生效 v${v.currentVersion}`,`Current: v${v.currentVersion}`):lfT('当前版本未登记','Current version not registered');
    $('#evoLiveVersion').setAttribute('data-tooltip',note);
    evoSyncTraffic();
    evoRefreshReleaseAdvice(m,p);
    if(document.activeElement===document.body&&m.trafficFocus?.isConnected&&!m.trafficFocus.closest('[hidden]'))m.trafficFocus.focus({preventScroll:true});
    m.trafficFocus=null;
    $$('#evoDetailActions [data-evo-approve], #evoDetailActions [data-evo-canary], #evoDetailCanary [data-evo-canary]').forEach(b=>{
      const ready=(p.status==='canary'&&p.canary?.status==='passed')||(p.status==='pending'&&p.summary?.passed&&!!p.candidateContent)||(b.dataset.force==='1'&&!!p.candidateContent);
      b.disabled=!ready||evoGroupForAsset(p)?.conflict||(draft&&(changed||!v.liveHash||!p.baseHash));
    });
  }catch(err){
    if(evo.modal!==m||m.proposalRequest!==request||m.projectId!==evoProjectId())return;
    m.liveVersionError=true;
    $('#evoLiveVersion').textContent=lfT('版本核对失败 · 请刷新','Version check failed · refresh');
    $('#evoLiveVersion').setAttribute('data-tooltip',err.message);
    evoRefreshReleaseAdvice(m,p);
    evoSyncTraffic();
  }
}
function evoRefreshReleaseAdvice(m,p){
  const host=$('#evoReleaseAdvice');
  if(!host)return;
  const html=evoStoryReleaseAdviceHTML(m,p);
  if(host.innerHTML===html)return;
  host.innerHTML=html;
  window.AgentFlowHarnessIcons?.hydrate(host);
}
async function evoLoadFindingRuns(m){
  const host=$('#evoFindingRecords');if(!host||evo.modal!==m)return;
  host.innerHTML=`<div class="kb-empty" role="status">${lfT('正在读取对应运行…','Loading the matching run…')}</div>`;
  const request={};m.request=request;
  try{
    const data=await api(`/api/evolution/findings/${encodeURIComponent(m.row.f.id)}/runs?cluster=${encodeURIComponent(m.row.key)}`,{silent:true});
    if(evo.modal!==m||m.request!==request||m.projectId!==evoProjectId())return;
    m.data=data;m.dataError=null;
    evoRenderFindingRuns();
  }catch(err){
    if(evo.modal!==m||m.request!==request||m.projectId!==evoProjectId())return;
    m.dataError=err.message;
    const error=`<div class="evo-evidence-empty">${lfT('读取问题样本失败：','Could not load the problem samples: ')}${escapeHTML(err.message)} <button type="button" class="kb-btn small" data-evo-record-retry>${lfT('重试','Retry')}</button></div>`;
    const current=$('#evoFindingRecords');if(current)current.innerHTML=error;
  }
}
function evoRenderFindingRuns(){
  const m=evo.modal,host=$('#evoFindingRecords');if(!m?.data||!host)return;
  const list=(m.data.items||[]).filter(r=>!m.status||r.status===m.status),size=10,pages=Math.max(1,Math.ceil(list.length/size));
  m.page=Math.min(m.page,pages-1);
  const labels={failed:[lfT('失败','Failed'),'err'],succeeded:[lfT('成功','Succeeded'),'ok'],reworked:[lfT('返工后成功','Success after rework'),'warn'],cancelled:[lfT('已取消','Cancelled'),''],unavailable:[lfT('记录不可用','Record unavailable'),'']};
  const preview=$('#evoRunPreview');
  if(preview)preview.innerHTML=`<h3>${lfT('问题样本','Problem samples')}</h3>${!m.data.complete?`<small class="evo-muted">${lfT('仅保留部分样例','Only some samples are kept')}</small>`:''}${(m.data.items||[]).slice(0,3).map(r=>`<button type="button" data-evo-evidence-run="${escapeHTML(r.runId)}"${r.unavailable?' disabled':''} aria-pressed="${m.evidence?.type==='run'&&m.evidence.id===r.runId}"><span><b>${escapeHTML(r.issueTitle||r.runId)}</b><small>${escapeHTML(evoProblemText(r.detail||lfT('无报错摘要','No error summary')))}</small></span>${evoStatusBadge(labels,r.status)}</button>`).join('')||`<small class="evo-muted">${lfT('暂无运行记录','No run records yet')}</small>`}`;
  const select=$('[data-evo-record-status]');if(select)select.value=m.status;
  const rows=list.slice(m.page*size,(m.page+1)*size).map(r=>`<tr><td>${escapeHTML(evoIssueDate(r.createdAt))}</td><td>${r.unavailable?escapeHTML(r.runId):`<a href="#" class="evo-run-link" data-evo-record-run="${escapeHTML(r.runId)}">${escapeHTML(r.runId)}</a>`}${r.nodeId?`<small>${lfT('节点','Node')} ${escapeHTML(r.nodeId)}</small>`:''}</td><td>${escapeHTML(r.issueTitle||'—')}<small>${escapeHTML(r.workflowName||'')}</small></td><td>${evoStatusBadge(labels,r.status)}</td><td>${escapeHTML(r.unavailable?lfT('运行已删除或当前项目不可访问','The run was deleted or is not accessible in this project'):r.detail||lfT('无报错详情','No error details'))}</td></tr>`).join('');
  host.innerHTML=`${m.data.complete?'':`<div class="evo-record-note">${lfT('旧版诊断只保留了部分样例，请重新诊断以获得当前窗口完整记录。','The old diagnosis kept only some samples; diagnose again to get the full records for the current window.')}</div>`}<div class="evo-record-table"><table><caption class="evo-record-caption">${lfT(`本类报错涉及 ${m.data.total||0} 次运行，当前筛选 ${list.length} 条；点击运行 ID 查看详情。`,`This error type affects ${m.data.total||0} run${(m.data.total||0)===1?'':'s'}; ${list.length} match the current filter. Click a run ID for details.`)}</caption><thead><tr><th>${lfT('出现时间','Occurred at')}</th><th>${lfT('运行 / 节点','Run / node')}</th><th>${lfT('需求 / 工作流','Requirement / workflow')}</th><th>${lfT('运行结果','Run result')}</th><th>${lfT('报错摘要','Error summary')}</th></tr></thead><tbody>${rows||`<tr><td colspan="5" class="kb-empty">${lfT('没有符合条件的运行记录','No run records match')}</td></tr>`}</tbody></table></div><div class="evo-record-pages"><button type="button" class="kb-btn" data-evo-record-page="-1"${m.page===0?' disabled':''}>${lfT('上一页','Previous')}</button><span>${m.page+1} / ${pages}</span><button type="button" class="kb-btn" data-evo-record-page="1"${m.page+1===pages?' disabled':''}>${lfT('下一页','Next')}</button></div>`;
  if(m.proposal)evoRenderComparisonList(m);
}

function evoRenderComparisonList(m){
  const host=$('#evoComparisonList');if(!host||!m.proposal)return;
  if($('#evoReviewWorkbench')?.classList.contains('evo-story-workbench')){
    const focused=document.activeElement;
    const replay=host.contains(focused)?focused.dataset.evoStoryReplay:'';
    host.innerHTML=evoStoryReplayTable(m);evoStoryUpdateSelection(m);
    $$('#evoValidationResults [data-evo-sample-filter]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.evoSampleFilter===m.compareFilter)));
    window.AgentFlowHarnessIcons?.hydrate($('#evoReviewWorkbench'));
    if(replay)host.querySelector(`[data-evo-story-replay="${CSS.escape(replay)}"]`)?.focus({preventScroll:true});
    return;
  }
  if($('#evoReviewWorkbench')){
    host.innerHTML=evoReviewReplayTable(m);
    const full=$('#evoValidationList');if(full)full.innerHTML=evoReviewReplayTable(m,true);
    window.AgentFlowHarnessIcons?.hydrate($('#evoReviewWorkbench'));
    return;
  }
  const records=m.proposal.replays||[],tabs=[['all',lfT('全部','All')],['regressed',lfT('退化','Regressed')],['fixed',lfT('已修复','Fixed')],['changed',lfT('结论改变','Verdict changed')],['blocked',lfT('阻塞','Blocked')],['unchanged',lfT('无变化','Unchanged')]];
  if(!records.length){host.innerHTML=`<p class="evo-muted">${lfT('暂无逐条回放记录','No per-sample replay records yet')}</p>`;return}
  const visible=records.filter(r=>m.compareFilter==='all'||r.outcome===m.compareFilter);
  host.innerHTML=`<div class="evo-sample-filters" role="group" aria-label="${lfT('验证样本筛选','Filter validation samples')}">${tabs.filter(([k])=>k==='all'||records.some(r=>r.outcome===k)).map(([k,t])=>`<button type="button" data-evo-sample-filter="${k}" aria-pressed="${m.compareFilter===k}">${t}<span>${k==='all'?records.length:records.filter(r=>r.outcome===k).length}</span></button>`).join('')}</div><div class="evo-compare-columns" aria-hidden="true"><span>${lfT('历史样本','Historical sample')}</span><span>${lfT('验证时评分 → 回放','Score at validation → replay')}</span><span>${lfT('判定','Verdict')}</span></div>${visible.map(r=>`<button type="button" class="evo-compare-row" data-evo-evidence-replay="${escapeHTML(r.id)}" aria-pressed="${m.evidence?.type==='replay'&&m.evidence.id===r.id}"><span><b>${escapeHTML(r.sourceRunId||lfT('原运行不可用','Original run unavailable'))}</b><small>${escapeHTML(EVO_GROUPS[r.group]?.[0]||r.group||lfT('验证样本','Validation sample'))}</small></span><span class="evo-result-pair">${escapeHTML(evoHistoricalScore(r.sourceScore))} <i>→</i> ${escapeHTML(r.finishedAt&&Number.isFinite(r.score)?evoScoreLabel(r.score):EVO_NODE_STATUS[r.status]?.[0]||r.status||lfT('等待结果','Waiting for result'))}</span><span>${r.outcome?evoStatusBadge(EVO_OUTCOMES,r.outcome):`<span class="evo-muted">${lfT('待判定','Pending verdict')}</span>`}</span></button>`).join('')||`<p class="evo-muted">${lfT('暂无此类结果','No results of this kind')}</p>`}<p class="evo-compare-scope">${lfT('同一运行输入重放；可能沿用上游产出，环境不保证完全一致。“已修复”仅指本样本的历史运行评分改善，不是语义质量评分，也不代表彻底解决或已发布。','Replayed with the same run input; it may reuse upstream output, and the environment is not guaranteed to be identical. “Fixed” only means the historical run score improved for this sample; it is not a semantic quality score and does not mean the problem is fully resolved or released.')}</p>`;
}
function evoEvidenceValid(m,request){return evo.modal===m&&m.evidenceRequest===request&&m.projectId===evoProjectId()&&evoActive()&&$('#evoEvidenceDialog')?.open!==false}
async function evoSelectEvidence(selection,refresh=true,reveal=false){
  const m=evo.modal,host=$('#evoEvidenceBody');if(!m||!host)return;
  const replay=selection.type==='replay'?(m.proposal?.replays||[]).find(r=>r.id===selection.id):null;
  const record=selection.type==='run'?(m.data?.items||[]).find(r=>r.runId===selection.id&&!r.unavailable):null;
  if(!replay&&!record)return;
  if(reveal){m.evidenceTouched=true;if(!replay||m.detailTab!=='change'){m.detailTab=replay?'validation':'records';evoSetDetailTab(m.detailTab,false)}}
  if(replay)m.lastReplay=selection.id;else m.lastRun=selection.id;
  $('#evoEvidenceCount').textContent=replay?(EVO_GROUPS[replay.group]?.[0]||lfT('历史样例','Historical sample')):lfT('问题运行','Problem runs');
  if(m.evidence?.type!==selection.type||m.evidence?.id!==selection.id){m.evidenceData=null;m.evidenceNode=''}
  m.evidence={type:selection.type,id:selection.id};const key=`${selection.type}:${selection.id}`,request={};m.evidenceRequest=request;
  evoStoryUpdateSelection(m);
  if(reveal&&!$('#evoEvidenceDialog')&&innerWidth<=850)host.closest('.evo-evidence-panel')?.scrollIntoView?.({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  if(refresh){evoRenderComparisonList(m);$$('[data-evo-evidence-run]').forEach(b=>b.setAttribute('aria-pressed',selection.type==='run'&&b.dataset.evoEvidenceRun===selection.id));if(replay)$(`${m.detailTab==='validation'?'#evoValidationList':'#evoComparisonList'} [data-evo-evidence-replay="${CSS.escape(replay.id)}"]`)?.focus({preventScroll:true})}
  if(m.evidenceCache.has(key)){evoRenderEvidence(m,m.evidenceCache.get(key));return}
  host.innerHTML=`<div class="evo-evidence-empty" role="status">${lfT('正在读取运行证据…','Loading run evidence…')}</div>`;
  if($('#evoStoryBehavior'))$('#evoStoryBehavior').innerHTML=`${evoStorySampleResultHTML(replay)}<p class="evo-story-empty" role="status">${lfT('正在读取样例…','Loading the sample…')}</p>`;
  try{
    let data;
    if(record){
      const run=await api(`/api/runs/${encodeURIComponent(record.runId)}`,{silent:true});
      if(!run||run.id!==record.runId||(m.projectId&&runProjectId(run)!==m.projectId))throw new Error(lfT('运行不可用或不属于当前项目','The run is unavailable or does not belong to this project'));
      data={record,run};
    }else{
      const comparison=await api(`/api/evolution/proposals/${encodeURIComponent(m.proposal.id)}/replays/${encodeURIComponent(replay.id)}/compare`,{silent:true});
      if(!evoEvidenceValid(m,request))return;
      if(comparison.sourceRunId!==replay.sourceRunId||comparison.runId!==replay.runId||!Array.isArray(comparison.nodes))throw new Error(lfT('回放证据与当前样本不匹配','The replay evidence does not match the current sample'));
      const ids=[replay.sourceRunId,replay.runId];
      const runs=await Promise.allSettled(ids.map(id=>id?api(`/api/runs/${encodeURIComponent(id)}`,{silent:true}):Promise.reject(new Error(lfT('没有产生运行','No run was produced')))));
      const side=(result,id)=>result.status==='fulfilled'&&result.value?.id===id&&(!m.projectId||runProjectId(result.value)===m.projectId)?{run:result.value}:{error:result.status==='rejected'?result.reason.message:lfT('运行不可用或不属于当前项目','The run is unavailable or does not belong to this project')};
      data={replay,comparison,source:side(runs[0],ids[0]),candidate:side(runs[1],ids[1])};
    }
    if(!evoEvidenceValid(m,request))return;
    m.evidenceCache.set(key,data);evoRenderEvidence(m,data);
  }catch(err){
    if(evoEvidenceValid(m,request)){
      host.innerHTML=`<div class="evo-evidence-empty">${lfT('读取证据失败：','Could not load the evidence: ')}${escapeHTML(err.message)}<button type="button" class="kb-btn small" data-evo-evidence-retry>${lfT('重试','Retry')}</button></div>`;
      if($('#evoStoryBehavior'))$('#evoStoryBehavior').innerHTML=`${evoStorySampleResultHTML(replay)}<p>${lfT('读取样例失败','Could not load the sample')} <button type="button" class="kb-btn small" data-evo-evidence-retry>${lfT('重试','Retry')}</button></p>`;
    }
  }
}
function evoEvidenceRunLink(id,label){return id?`<a href="#" data-evo-record-run="${escapeHTML(id)}">${escapeHTML(label)}</a>`:''}
function evoNodeExcerpt(node){
  if(!node)return `<p class="evo-muted">${lfT('未跑到此节点或记录不可用','This node was not reached or its record is unavailable')}</p>`;
  const text=node.output||node.error||node.gateResult?.summary||node.feedback;
  const error=node.error&&node.error!==text?`<details class="evo-detail-more"><summary>${lfT('节点错误','Node error')}</summary><pre class="evo-output-excerpt">${escapeHTML(node.error)}</pre></details>`:'';
  return `${evoNodeSideHTML({status:node.status,rework:node.reworkCount,decision:node.gateResult?.decision})}${text?`<pre class="evo-output-excerpt">${escapeHTML(text)}</pre><small class="evo-muted">${lfT('API 返回的记录摘要，可能已截断','Record summary returned by the API; it may be truncated')}</small>`:`<p class="evo-muted">${lfT('未记录输出摘要','No output summary recorded')}</p>`}${error}`;
}
function evoHistoricalScore(score){return Number.isInteger(score)&&score>=0&&score<EVO_SCORES.length?EVO_SCORES[score]:lfT('未记录','Not recorded')}
function evoReplaySourceChanged(replay,source){
  return !!(source.run&&(replay.sourceStatus&&source.run.status!==replay.sourceStatus||replay.sourceScore===0&&source.run.status==='succeeded'));
}
function evoReplayJudgmentHTML(replay,source){
  const before=evoHistoricalScore(replay.sourceScore),after=replay.outcome&&replay.outcome!=='blocked'?evoHistoricalScore(replay.score):lfT('尚无有效结果','No valid result yet');
  const changed=evoReplaySourceChanged(replay,source);
  const hint={fixed:lfT('仅表示这条历史样本的运行评分改善，不代表业务问题已彻底解决，也不代表已发布。','This only means the run score of this historical sample improved; it does not mean the business problem is fully resolved or released.'),regressed:lfT('这条历史样本的运行评分下降，应先检查退化原因。','The run score of this historical sample dropped; check why it regressed first.'),unchanged:lfT('这条样本的运行评分未改变，不代表产出内容完全相同。','The run score of this sample did not change, which does not mean the output is identical.'),changed:lfT('修改稿改变了节点结论，需要人工确认是否符合反馈；不等于已修复。','The revised draft changed a node verdict; a person needs to confirm it matches the feedback. This is not the same as fixed.'),blocked:lfT('未得到有效验证结果，不能认定已修复。','No valid validation result was obtained, so it cannot be considered fixed.')}[replay.outcome]||lfT('历史验证尚未完成。','Historical validation is not finished.');
  return `<div class="evo-replay-judgment"><strong>${lfT('验证时整次运行：','Whole run at validation: ')}${escapeHTML(before)} → ${escapeHTML(after)}</strong><p>${escapeHTML(hint)}</p>${changed?`<p class="evo-bad">${lfT('原运行当前状态已不同于验证时的基线，可能已重试；下方两边成功不改变历史判定。','The original run is no longer in the state it had at validation and may have been retried; success on both sides below does not change the historical verdict.')}</p>`:''}<details class="evo-detail-more"><summary>${lfT('判定与下方记录有什么区别？','How does the verdict differ from the records below?')}</summary><p>${lfT('判定使用创建验证时保存的整次运行评分：失败为 0，返工后成功为 1，无返工成功为 2；评分提高标为“已修复”。下方展示当前可读取的节点状态与输出，不是验证时的原节点快照，原运行或回放运行重试后可能变化。','The verdict uses the whole-run score saved when validation was created: 0 for failed, 1 for success after rework, 2 for success without rework; a higher score is marked “Fixed”. The records below show the node status and output readable now, not a snapshot of the original node at validation time, and they may change if the original or replay run is retried.')}</p></details></div>`;
}
function evoRenderEvidence(m,data){
  const host=$('#evoEvidenceBody');if(!host||evo.modal!==m)return;
  m.evidenceData=data;
  if($('#evoReviewWorkbench')){
    host.innerHTML=evoReviewEvidenceHTML(m,data);
    if($('#evoStoryBehavior')){evoStoryRenderBehavior(m,data);evoStoryLoadArtifacts(m,data)}
    window.AgentFlowHarnessIcons?.hydrate(host);return;
  }
  if(data.record){
    const {record,run}=data,nodes=run.nodes&&!Array.isArray(run.nodes)?run.nodes:{},ids=Object.keys(nodes);
    const chosen=ids.includes(m.evidenceNode)?m.evidenceNode:record.nodeId&&ids.includes(record.nodeId)?record.nodeId:ids.find(id=>nodes[id].status==='failed')||ids[0]||'';
    m.evidenceNode=chosen;
    host.innerHTML=`<div class="evo-evidence-context"><h3>${escapeHTML(record.issueTitle||record.runId)}</h3><small>${escapeHTML(record.workflowName||run.workflowId||'')} · ${escapeHTML(evoIssueDate(record.createdAt))}</small>${evoEvidenceRunLink(record.runId,lfT('打开完整运行 ↗','Open the full run ↗'))}</div><div class="evo-evidence-signal"><small>${lfT('问题信号','Problem signal')}</small><p>${escapeHTML(evoProblemText(record.detail||lfT('无信号摘要','No signal summary')))}</p>${record.detail&&evoProblemText(record.detail)!==record.detail?`<details class="evo-detail-more"><summary>${lfT('原始报错摘要','Original error summary')}</summary><pre class="evo-output-excerpt">${escapeHTML(record.detail)}</pre><small class="evo-muted">${lfT('诊断保存的摘要，可能已截断；完整日志请打开运行查看。','Summary saved by the diagnosis; it may be truncated. Open the run for the full log.')}</small></details>`:''}</div><details class="evo-detail-more"><summary>${lfT('运行输入','Run input')}</summary><pre class="evo-output-excerpt">${escapeHTML(run.input||lfT('未记录输入','No input recorded'))}</pre></details><label class="evo-evidence-node-label">${lfT('节点','Node')}<select class="kb-input" data-evo-evidence-node>${ids.map(id=>`<option value="${escapeHTML(id)}"${id===chosen?' selected':''}>${escapeHTML(id)}</option>`).join('')}</select></label><section class="evo-evidence-single">${evoNodeExcerpt(nodes[chosen])}</section>`;
  }else{
    const {replay,comparison,source,candidate}=data,nodes=comparison.nodes;
    const chosen=nodes.find(n=>n.id===m.evidenceNode)||nodes.find(n=>n.changed)||nodes.find(n=>n.shaped)||nodes[0];
    m.evidenceNode=chosen?.id||'';
    const reused=chosen?.reused;
    const before=source.run?.nodes?.[chosen?.id],after=candidate.run?.nodes?.[chosen?.id];
    host.innerHTML=`<div class="evo-evidence-context"><h3>${lfT('历史验证判定与运行记录','Historical validation verdict and run records')}</h3><div>${evoStatusBadge(EVO_OUTCOMES,replay.outcome)}<span>${escapeHTML(EVO_GROUPS[replay.group]?.[0]||lfT('历史样本','Historical sample'))} · ${lfT('仅限本样本','this sample only')}</span></div></div>${evoReplayJudgmentHTML(replay,source)}<div class="evo-evidence-links">${evoEvidenceRunLink(replay.sourceRunId,lfT('原运行最新记录 ↗','Latest record of the original run ↗'))}${evoEvidenceRunLink(replay.runId,lfT('修改稿回放记录 ↗','Revised-draft replay record ↗'))}</div>${comparison.input?`<details class="evo-detail-more"><summary>${lfT('验证使用的输入 · 摘要','Input used for validation · summary')}</summary><pre class="evo-output-excerpt">${escapeHTML(comparison.input)}</pre></details>`:''}${replay.error?`<p class="evo-bad">${escapeHTML(replay.error)}</p>`:''}<label class="evo-evidence-node-label">${lfT('查看节点记录','View node record')}<select class="kb-input" data-evo-evidence-node>${nodes.map(n=>`<option value="${escapeHTML(n.id)}"${n.id===chosen?.id?' selected':''}>${escapeHTML(n.name||n.id)}${n.reused?lfT(' · 沿用',' · reused'):n.shaped?lfT(' · 受修改稿影响',' · affected by the revised draft'):''}</option>`).join('')}</select></label><div class="evo-output-pair"><section><h4>${lfT('原运行最新记录','Latest record of the original run')}</h4><small class="evo-muted">${lfT('不是验证时的历史快照','Not a snapshot from validation time')}</small>${source.error?`<p class="evo-muted">${lfT('原输出不可用：','Original output unavailable: ')}${escapeHTML(source.error)}</p>`:evoNodeExcerpt(before)}</section><section><h4>${reused?lfT('回放保存的沿用产出','Reused output saved by the replay'):lfT('修改稿回放记录','Revised-draft replay record')}</h4>${reused?`<small class="evo-muted">${lfT('此节点未重跑，产出从原运行复制','This node was not re-run; its output was copied from the original run')}</small>`:''}${candidate.error?`<p class="evo-muted">${lfT('回放输出不可用：','Replay output unavailable: ')}${escapeHTML(candidate.error)}</p>`:reused&&!after?`<p class="evo-muted">${lfT('回放未保存该节点的沿用产出，不以原运行最新输出补齐。','The replay did not save the reused output of this node, and the latest output of the original run is not used to fill the gap.')}</p>`:evoNodeExcerpt(after)}</section></div>${chosen?.source?.reason||chosen?.replay?.reason?`<details class="evo-detail-more"><summary>${lfT('当前记录中的节点判定理由','Node verdict reasons in the current records')}</summary>${chosen.source?.reason?`<p>${lfT('原运行当前记录：','Original run, current record: ')}${escapeHTML(chosen.source.reason)}</p>`:''}${chosen.replay?.reason?`<p>${lfT('回放当前记录：','Replay, current record: ')}${escapeHTML(chosen.replay.reason)}</p>`:''}</details>`:''}`;
  }
}

// ---------- Process steps: which step a proposal has reached in "find problem → … → post-release watch" ----------
const EVO_STAGES=[['diagnose',lfT('发现问题','Find problem')],['draft',lfT('改写正文','Rewrite body')],['replay',lfT('回放验证','Replay validation')],['canary',lfT('小范围试用','Small-scale trial')],['release',lfT('发布','Release')],['watch',lfT('发布后观察','Post-release watch')]];
const EVO_STEP_ICON={done:'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',fail:'!',stop:'×',skip:'–'};
const EVO_STEP_STATE={done:lfT('已完成','Done'),active:lfT('进行中','In progress'),wait:lfT('等你决定','Awaiting your decision'),fail:lfT('未通过','Failed'),stop:lfT('已停止','Stopped'),skip:lfT('跳过','Skipped'),todo:lfT('未开始','Not started')};
function evoStages(p){
  const s=p.summary||{},c=p.canary,w=p.watch;
  const st={diagnose:'done',draft:'todo',replay:'todo',canary:'todo',release:'todo',watch:'todo'};
  const note={diagnose:p.findingId?lfT('来自问题队列','From the problem queue'):lfT('手动发起','Started manually'),draft:'',replay:s.total?lfT(`${s.finished||0}/${s.total} 条`,`${s.finished||0}/${s.total}`):'',canary:'',release:'',watch:''};
  let panel='draft';
  const until=(k,state)=>{for(const [key] of EVO_STAGES){if(key===k){st[key]=state;break}st[key]='done'}};
  const canaryNote=()=>c?`${c.percent}% · ${Math.min(c.canary?.runs||0,c.control?.runs||0)}/${c.minRuns}`:'';
  const watchStep=()=>{
    if(!w)return;
    note.watch=lfT(`${w.current?.runs||0}/${w.minRuns} 次`,`${w.current?.runs||0}/${w.minRuns} runs`);
    st.watch={watching:'active',degraded:'fail',healthy:'done',ended:'done',rolled_back:'fail'}[w.status]||'active';
    if(w.status==='degraded')note.watch=lfT('变差','Worse');
    if(w.status==='rolled_back'||p.status==='rolled_back')note.watch=lfT('已回滚','Rolled back');
    panel='watch';
  };
  switch(p.status){
    case 'drafting':until('draft','active');note.draft=lfT('改进器生成中','Improver drafting');panel='draft';break;
    case 'validating':until('replay','active');panel='replay';break;
    case 'pending':until('canary','wait');note.replay=lfT('通过','Passed');note.canary=lfT('试用或直接发布','Trial or release directly');panel='replay';break;
    case 'canary':until('canary','active');note.replay=lfT('通过','Passed');note.canary=c?.status==='passed'?lfT('通过 · 待全量','Passed · awaiting full release'):canaryNote();panel='canary';break;
    case 'released':case 'rolled_back':
      until('release','done');note.replay=lfT('通过','Passed');
      if(!c)st.canary='skip',note.canary=lfT('直接发布','Released directly');else note.canary=lfT('通过','Passed');
      note.release=p.releasedVersion?`v${p.releasedVersion}`:'';panel='release';
      watchStep();
      if(p.status==='rolled_back'&&!w)st.watch='fail',note.watch=lfT('已回滚','Rolled back'),panel='release';
      break;
    case 'failed':
      if(c){until('canary','fail');note.canary=lfT('试用变差','Trial got worse');panel='canary'}
      else if(s.total){until('replay','fail');note.replay=lfT('未通过','Failed');panel='replay'}
      else{until('draft','fail');note.draft=lfT('生成失败','Drafting failed');panel='draft'}
      break;
    case 'rejected':
      if(c){until('canary','stop');note.canary=lfT('已终止','Terminated');panel='canary'}
      else if(s.total&&s.finished>=s.total){until('canary','stop');note.canary=lfT('已驳回','Rejected');panel='replay'}
      else if(s.total){until('replay','stop');note.replay=lfT('已取消','Cancelled');panel='replay'}
      else{until('draft','stop');note.draft=lfT('已取消','Cancelled');panel='draft'}
      break;
  }
  return {steps:EVO_STAGES.map(([k,t])=>({k,t,state:st[k],note:note[k]})),panel};
}
function evoMiniSteps(p){
  const {steps}=evoStages(p);
  const cur=[...steps].reverse().find(x=>x.state!=='todo')||steps[0];
  return `<div class="evo-mini" title="${escapeHTML(steps.map(x=>lfT(`${x.t}：${EVO_STEP_STATE[x.state]}`,`${x.t}: ${EVO_STEP_STATE[x.state]}`)).join(' → '))}">${steps.map(x=>`<i class="is-${x.state}"></i>`).join('')}<span>${escapeHTML(cur.t)} · ${escapeHTML(EVO_STEP_STATE[cur.state])}</span></div>`;
}
function evoStepperHTML(steps,selected){
  return `<ol class="evo-steps" role="tablist" aria-label="${lfT('进化流程','Evolution process')}">${steps.map((x,i)=>{
    const icon=x.state==='active'||x.state==='wait'?'<i class="evo-step-pulse"></i>':EVO_STEP_ICON[x.state]||String(i+1);
    return `<li class="evo-step is-${x.state}${x.state!=='todo'?' is-reached':''}" style="--i:${i}"><button type="button" role="tab" data-evo-stage="${x.k}" aria-selected="${selected===x.k}"${x.state==='todo'?' disabled':''} title="${escapeHTML(lfT(`${x.t}：${EVO_STEP_STATE[x.state]}`,`${x.t}: ${EVO_STEP_STATE[x.state]}`))}"><span class="evo-step-dot">${icon}</span><span class="evo-step-name">${escapeHTML(x.t)}</span><span class="evo-step-note">${escapeHTML(x.note||EVO_STEP_STATE[x.state])}</span></button></li>`;
  }).join('')}</ol>`;
}
// One-line current status: how far it got, what the conclusion is, and what to do next.
function evoNowHTML(p){
  const s=p.summary||{},c=p.canary,w=p.watch;
  let tone='info',text='';
  switch(p.status){
    case 'drafting':text=lfT('改进器正在根据问题改写正文，完成后会自动开始回放。','The improver is rewriting the body based on the problem; replay starts automatically when it finishes.');break;
    case 'validating':text=lfT(`正在用新正文重跑 ${s.total||0} 条历史运行（已完成 ${s.finished||0}），全部跑完后给出结论。`,`Re-running ${s.total||0} historical run${(s.total||0)===1?'':'s'} with the new body (${s.finished||0} done); a conclusion follows once all finish.`);break;
    case 'pending':{tone='ok';const verdict=s.verdict||lfT('回放通过','Replay passed');text=lfT(`${verdict}。下一步：先小范围试用，或直接发布。`,`${verdict}. Next: start with a small-scale trial, or release directly.`);break}
    case 'canary':tone=c?.status==='passed'?'ok':'warn';text=c?.verdict||lfT('试用中','Trial running');break;
    case 'released':tone=w?.status==='degraded'?'err':'ok';text=w?.verdict||lfT(`已发布为 v${p.releasedVersion||''}`,`Released as v${p.releasedVersion||''}`);break;
    case 'rolled_back':tone='';text=lfT(`已回滚。${p.decisionNote||''}`,`Rolled back. ${p.decisionNote||''}`);break;
    case 'failed':tone='err';text=p.error||s.verdict||lfT('未通过','Failed');break;
    case 'rejected':tone='';text=lfT(`已驳回${p.decisionNote?`：${p.decisionNote}`:''}`,`Rejected${p.decisionNote?`: ${p.decisionNote}`:''}`);break;
  }
  return text?`<div class="evo-now ${tone}">${escapeHTML(text)}</div>`:'';
}

// ---------- Replay: one card each, explaining what ran, how it turned out and how to read it ----------
const EVO_OUTCOME_HINTS={
  fixed:lfT('原来失败或返工，用新正文后变好了。','It used to fail or need rework, and got better with the new body.'),
  regressed:lfT('用新正文后变差了，这条会让提案不通过。','It got worse with the new body, which makes the proposal fail.'),
  unchanged:lfT('结果和原运行一样，说明新正文在这条样本上没有副作用。','The result matches the original run, so the new body has no side effects on this sample.'),
  changed:lfT('新正文让受影响的节点改变了判断（比如开始打回、给出阻断结论）。反馈类问题里这正是想要的行为变化，请打开回放运行确认产出符合预期。','The new body changed the verdict of the affected node (for example it now sends work back or gives a blocking verdict). For feedback-type problems this is the intended change; open the replay run to confirm the output is as expected.'),
  blocked:lfT('回放没能跑完（超时、停在人工节点或没启动），不计入判定。','The replay did not finish (timed out, stopped at a manual node or never started), so it is not counted in the verdict.'),
};
function evoScoreTone(score){return score===2?'ok':score===1?'warn':score===0?'err':''}
function evoReplayCard(r,i,pid){
  const [group,groupHint]=EVO_GROUPS[r.group]||[r.group,''];
  const running=!r.outcome;
  const after=running?(r.status==='waiting'?lfT('停在人工节点','Stopped at a manual node'):lfT('回放中','Replaying')):r.outcome==='changed'&&!(r.score>0)?lfT('给出阻断结论','Gave a blocking verdict'):evoScoreLabel(r.score);
  const pill=(label,id,value,tone)=>`<${id?'a href="#"':'span'} class="evo-pill ${tone}"${id?` data-kb-run="${escapeHTML(id)}" title="${lfT(`打开运行 ${escapeHTML(id)}`,`Open run ${escapeHTML(id)}`)}"`:''}><small>${label}</small><b>${escapeHTML(value)}</b></${id?'a':'span'}>`;
  const reused=(r.reusedNodes||[]).length;
  const facts=[
    r.error?`<p><b>${lfT('发生了什么','What happened')}</b>${escapeHTML(r.error)}</p>`:'',
    reused?`<p><b>${lfT('怎么跑的','How it ran')}</b>${lfT(`沿用原运行的 ${reused} 个上游节点（${escapeHTML(r.reusedNodes.join('、'))}），只用新正文重跑之后的节点。`,`Reused ${reused} upstream node${reused===1?'':'s'} from the original run (${escapeHTML(r.reusedNodes.join(', '))}); only the nodes after them were re-run with the new body.`)}</p>`:`<p><b>${lfT('怎么跑的','How it ran')}</b>${lfT('用新正文把整条流程重新跑一遍。','The whole flow was re-run with the new body.')}</p>`,
    r.outcome&&EVO_OUTCOME_HINTS[r.outcome]?`<p><b>${lfT('怎么看','How to read it')}</b>${escapeHTML(EVO_OUTCOME_HINTS[r.outcome])}</p>`:'',
  ].join('');
  return `<article class="evo-replay" style="--i:${i}">
    <header><span class="evo-replay-no">${i+1}</span><b>${escapeHTML(group)}</b><span class="evo-replay-hint">${escapeHTML(groupHint)}</span>${r.outcome?evoStatusBadge(EVO_OUTCOMES,r.outcome):kbBadge(lfT('进行中','In progress'),'warn')}</header>
    <div class="evo-flow-row">${pill(lfT('原运行','Original run'),r.sourceRunId,evoScoreLabel(r.sourceScore),evoScoreTone(r.sourceScore))}<span class="evo-flow${running?' is-running':''}" aria-hidden="true"><em>${lfT('换成新正文重跑','Re-run with the new body')}</em><i></i></span>${pill(lfT('回放','Replay'),r.runId,r.runId?after:lfT('未启动','Not started'),running?'run':evoScoreTone(r.outcome==='changed'&&!(r.score>0)?0:r.score))}</div>
    <div class="evo-replay-facts">${facts}</div>
    ${r.runId?`<button type="button" class="kb-btn small evo-nodes-toggle" data-evo-replay-nodes="${escapeHTML(r.id)}" data-pid="${escapeHTML(pid)}" aria-expanded="false" aria-controls="evoNodes-${escapeHTML(r.id)}">${lfT('逐节点对比','Compare node by node')}</button><div class="evo-nodes" id="evoNodes-${escapeHTML(r.id)}" hidden></div>`:''}
  </article>`;
}
const EVO_NODE_STATUS={succeeded:[lfT('成功','Succeeded'),'ok'],failed:[lfT('失败','Failed'),'err'],waiting_approval:[lfT('等待确认','Awaiting approval'),'warn'],waiting:[lfT('等待中','Waiting'),'warn'],running:[lfT('运行中','Running'),'run'],skipped:[lfT('跳过','Skipped'),''],cancelled:[lfT('已取消','Cancelled'),'']};
const EVO_DECISIONS={pass:lfT('通过','Pass'),rework:lfT('打回','Sent back'),fail:lfT('不通过','Fail'),human:lfT('转人工','Escalated to a person')};
function evoNodeSideHTML(x){
  if(!x)return `<span class="evo-st">${lfT('没跑到','Not reached')}</span>`;
  const [label,tone]=EVO_NODE_STATUS[x.status]||[x.status,''];
  const extra=[x.rework?lfT(`返工 ${x.rework} 次`,`${x.rework} rework${x.rework===1?'':'s'}`):'',x.decision?lfT(`判定${EVO_DECISIONS[x.decision]||x.decision}`,`Verdict: ${EVO_DECISIONS[x.decision]||x.decision}`):''].filter(Boolean).join(' · ');
  return `<span class="evo-st ${tone}">${escapeHTML(label)}</span>${extra?`<small>${escapeHTML(extra)}</small>`:''}`;
}
function evoNodesHTML(d){
  const rows=(d.nodes||[]).map((n,i)=>{
    const tags=`${n.shaped?`<span class="evo-tag accent">${lfT('受新正文影响','Affected by the new body')}</span>`:''}${n.reused?`<span class="evo-tag">${lfT('沿用原结果','Reused original result')}</span>`:''}${n.changed?`<span class="evo-tag warn">${lfT('有变化','Changed')}</span>`:''}`;
    const reasons=[];
    if(n.changed&&n.source?.reason)reasons.push(lfT(`原：${n.source.reason}`,`Original: ${n.source.reason}`));
    if((n.changed||n.shaped)&&n.replay?.reason)reasons.push(lfT(`新：${n.replay.reason}`,`New: ${n.replay.reason}`));
    return `<div class="evo-node${n.shaped?' is-shaped':''}${n.changed?' is-changed':''}${n.reused?' is-reused':''}" style="--i:${i}"><div class="evo-node-name"><b>${escapeHTML(n.name)}</b>${tags}</div><div class="evo-node-side">${evoNodeSideHTML(n.source)}</div><span class="evo-node-arrow" aria-hidden="true">→</span><div class="evo-node-side">${n.reused?`<span class="evo-st">${lfT('沿用','Reused')}</span>`:evoNodeSideHTML(n.replay)}</div>${reasons.length?`<div class="evo-node-reason">${reasons.map(t=>`<p>${escapeHTML(t)}</p>`).join('')}</div>`:''}</div>`;
  }).join('');
  const changed=(d.nodes||[]).filter(n=>n.changed).length;
  return `${d.input?`<p class="evo-nodes-input"><b>${lfT('这条样本的需求','Requirement of this sample')}</b>${escapeHTML(d.input)}</p>`:''}<div class="evo-nodes-head"><span>${lfT('节点','Node')}</span><span>${lfT('原运行','Original run')}</span><span></span><span>${lfT('回放','Replay')}</span></div>${rows||`<div class="kb-line-note">${lfT('没有节点记录','No node records')}</div>`}<p class="evo-nodes-sum">${changed?lfT(`${changed} 个节点结果有变化`,`${changed} node${changed===1?'':'s'} changed`):lfT('各节点结果和原运行一致','All node results match the original run')}</p>`;
}
async function evoToggleReplayNodes(btn){
  const host=document.getElementById(`evoNodes-${btn.dataset.evoReplayNodes}`);if(!host)return;
  const open=btn.getAttribute('aria-expanded')!=='true';
  btn.setAttribute('aria-expanded',String(open));
  btn.textContent=open?lfT('收起节点对比','Hide node comparison'):lfT('逐节点对比','Compare node by node');
  host.hidden=!open;
  if(!open||host.dataset.loaded)return;
  host.innerHTML=`<div class="kb-line-note">${lfT('正在读取两次运行的节点…','Loading the nodes of both runs…')}</div>`;
  try{
    const d=await api(`/api/evolution/proposals/${encodeURIComponent(btn.dataset.pid)}/replays/${encodeURIComponent(btn.dataset.evoReplayNodes)}/compare`,{silent:true});
    host.innerHTML=evoNodesHTML(d);host.dataset.loaded='1';
  }catch(err){host.innerHTML=`<div class="kb-line-note kb-err">${lfT('读取失败：','Failed to load: ')}${escapeHTML(err.message)}</div>`}
}

// Two-group comparison table: runs per group, first-pass success, success after rework, failed, first-pass success rate.
function evoArmsHTML(rows,minRuns,label){
  const head=[lfT('分组','Group'),lfT('运行','Runs'),lfT('一次成功','First-pass success'),lfT('返工后成功','Success after rework'),lfT('失败','Failed'),lfT('一次成功率','First-pass success rate')];
  const line=([name,a])=>`<div class="evo-arm" role="row"><span role="cell">${name}</span><b role="cell">${a?.runs||0}${minRuns?`<small>/${minRuns}</small>`:''}</b><b role="cell" class="kb-ok">${a?.clean||0}</b><b role="cell" class="kb-warn">${a?.reworked||0}</b><b role="cell" class="kb-err">${a?.failed||0}</b><b role="cell">${a?.runs?evoPct(a.rate):'—'}</b></div>`;
  return `<div class="evo-arms" role="table" aria-label="${escapeHTML(label)}"><div class="evo-arm evo-arm-head" role="row">${head.map(h=>`<span role="columnheader">${h}</span>`).join('')}</div>${rows.map(line).join('')}</div>`;
}
function evoCanaryHTML(c){
  const ended=c.endedAt&&!String(c.endedAt).startsWith('0001');
  const meta=lfT(`${c.percent}% 新运行使用修改稿 · 每组至少 ${c.minRuns} 次${c.auto?' · L3 自动发起':''} · ${relativeTime(c.startedAt)}开始${ended?` · ${relativeTime(c.endedAt)}结束`:''}`,`${c.percent}% of new runs use the revised draft · at least ${c.minRuns} runs per group${c.auto?' · L3 auto-started':''} · started ${relativeTime(c.startedAt)}${ended?` · ended ${relativeTime(c.endedAt)}`:''}`);
  return `${kbCaption(lfT(`小范围试用 · ${meta}`,`Small-scale trial · ${meta}`))}<div class="evo-trial-head">${evoStatusBadge(EVO_CANARY_STATUS,c.status)}<span>${lfT('修改稿比线上差的概率','Chance the revised draft is worse than live')} <b class="${c.probWorse>=0.8?'kb-err':''}">${evoPct(c.probWorse)}</b></span></div>${evoArmsHTML([[lfT('修改稿正文','Revised draft body'),c.canary],[lfT('线上正文','Live body'),c.control]],c.minRuns,lfT('试用对比','Trial comparison'))}`;
}
function evoWatchHTML(w){
  const prev=w.prevVersion||'?';
  const meta=lfT(`v${prev} → v${w.version} · 至少 ${w.minRuns} 次运行 · ${relativeTime(w.startedAt)}开始`,`v${prev} → v${w.version} · at least ${w.minRuns} runs · started ${relativeTime(w.startedAt)}`);
  return `${kbCaption(lfT(`发布后观察 · ${meta}`,`Post-release watch · ${meta}`))}<div class="evo-trial-head">${evoStatusBadge(EVO_WATCH_STATUS,w.status)}<span>${lfT('新版本比旧版本差的概率','Chance the new version is worse than the old one')} <b class="${w.probWorse>=0.9?'kb-err':''}">${evoPct(w.probWorse)}</b></span></div>${evoArmsHTML([[lfT(`发布前 v${w.prevVersion||'?'}`,`Before release v${w.prevVersion||'?'}`),w.baseline],[lfT(`发布后 v${w.version}`,`After release v${w.version}`),w.current]],0,lfT('发布前后对比','Before vs after release'))}`;
}
function evoCanaryFormHTML(pid){
  const opts=(list,def,unit)=>list.map(v=>`<option value="${v}"${v===def?' selected':''}>${v}${unit}</option>`).join('');
  return `<p class="evo-review-trial-hint">${lfT('仅影响之后启动的新运行。','Only affects runs started afterwards.')}</p><div class="kb-field evo-canary-form"><label for="evoCanaryPercent">${lfT('试用流量 / 每组样本','Trial traffic / samples per group')}</label><div class="kb-field-pair"><select id="evoCanaryPercent" class="kb-input" aria-label="${lfT('试用比例','Trial share')}">${opts(EVO_CANARY_PERCENTS,50,lfT('% 新运行','% of new runs'))}</select><select id="evoCanaryMinRuns" class="kb-input" aria-label="${lfT('每组最少运行数','Minimum runs per group')}">${opts(EVO_CANARY_MIN_RUNS,5,lfT(' 次',' runs'))}</select></div></div><button type="button" class="kb-btn primary evo-canary-go" data-evo-canary="${escapeHTML(pid)}">${evoReviewIcon('play')}${lfT('开始试用','Start trial')}</button>`;
}

// Detail panel for each step; the drawer shows only one at a time.
function evoStagePanelHTML(p,k){
  const s=p.summary||{};
  switch(k){
    case 'diagnose':
      return `<p class="evo-panel-lead">${lfT(`改进器从近期运行里发现了下面的问题，并据此改写「${escapeHTML(p.assetName||p.assetId)}」的正文。`,`The improver found the problems below in recent runs and rewrote the body of “${escapeHTML(p.assetName||p.assetId)}” accordingly.`)}</p>${p.rationale?`${kbCaption(lfT('为什么改','Why change it'))}<p class="evo-rationale">${escapeHTML(p.rationale)}</p>`:`<div class="kb-line-note">${lfT('没有记录改进理由','No rationale recorded')}</div>`}<p class="evo-panel-meta">${p.model?lfT(`模型 ${escapeHTML(p.model)} · `,`Model ${escapeHTML(p.model)} · `):''}${lfT(`${relativeTime(p.createdAt)}发起`,`Started ${relativeTime(p.createdAt)}`)}</p>`;
    case 'draft':{
      if(!p.candidateContent)return `<div class="kb-line-note">${p.status==='drafting'?lfT('改进器正在改写正文…','The improver is rewriting the body…'):lfT('改进器没有给出修改稿正文','The improver did not provide a revised body')}</div>`;
      const d=evoDiffStats(p.baseContent,p.candidateContent);
      return `<div class="evo-change-sum"><span class="kb-ok">${lfT(`+${d.add} 行`,`+${d.add} line${d.add===1?'':'s'}`)}</span><span class="kb-err">${lfT(`−${d.del} 行`,`−${d.del} line${d.del===1?'':'s'}`)}</span><span>${lfT('绿色是新加的、红色删除线是去掉的；同一句里改动的字词单独加深标出','Green is added, red strikethrough is removed; changed words within the same sentence are highlighted darker')}</span></div>${evoDiffHTML(p.baseContent,p.candidateContent)}`;
    }
    case 'replay':{
      const replays=p.replays||[];
      if(!replays.length)return `<div class="kb-line-note">${lfT('还没有开始回放','Replay has not started yet')}</div>`;
      const counts=[[lfT('已修复','Fixed'),s.fixed,'ok'],[lfT('退化','Regressed'),s.regressed,'err'],[lfT('无变化','Unchanged'),s.unchanged,''],[lfT('结论改变','Verdict changed'),s.changed,'info'],[lfT('阻塞','Blocked'),s.blocked,'warn']].filter(([,v])=>v);
      return `<p class="evo-panel-lead">${lfT(`挑了 ${s.total||replays.length} 条历史运行，把「${escapeHTML(p.assetName||p.assetId)}」换成新正文后重跑，和原来的结果逐条对比。`,`Picked ${s.total||replays.length} historical run${(s.total||replays.length)===1?'':'s'} and re-ran them with the new body of “${escapeHTML(p.assetName||p.assetId)}”, comparing each against the original result.`)}</p><div class="evo-count-row">${counts.map(([l,v,t])=>kbBadge(`${l} ${v}`,t)).join('')}<span>${lfT(`完成 ${s.finished||0}/${s.total||0}`,`${s.finished||0}/${s.total||0} done`)}</span></div>${replays.map((r,i)=>evoReplayCard(r,i,p.id)).join('')}`;
    }
    case 'canary':
      if(p.canary)return p.status==='canary'&&evo.modal?.proposalId===p.id?evoReviewTrialHTML(p):evoCanaryHTML(p.canary);
      if(p.status==='pending'&&s.passed&&p.candidateContent)return evo.modal?.proposalId===p.id?`<p class="evo-panel-lead">${lfT('回放已通过，可以开始小范围试用。','Replay passed; you can start a small-scale trial.')}</p>`:evoCanaryFormHTML(p.id);
      if(p.status==='released'||p.status==='rolled_back')return `<div class="kb-line-note">${lfT('这次没有试用，回放通过后直接发布了。','No trial this time; it was released directly after the replay passed.')}</div>`;
      return `<div class="kb-line-note">${lfT('没有进行试用。','No trial was run.')}</div>`;
    case 'release':
      return `<p class="evo-panel-lead">${p.releasedVersion?lfT(`新正文已写入资产，记为不可变版本 <b class="mono">v${p.releasedVersion}</b>，之后的运行都会使用它。`,`The new body was written to the asset as immutable version <b class="mono">v${p.releasedVersion}</b>; later runs will use it.`):lfT('还没有发布。','Not released yet.')}</p>${p.decidedAt?`<p class="evo-panel-meta">${lfT(`${relativeTime(p.decidedAt)}${p.decidedBy?'由人工':'由系统'}处理`,`Handled ${p.decidedBy?'by a person':'by the system'} ${relativeTime(p.decidedAt)}`)}</p>`:''}${p.decisionNote?`${kbCaption(lfT('处理备注','Decision note'))}<p class="evo-rationale">${escapeHTML(p.decisionNote)}</p>`:''}`;
    case 'watch':
      return p.watch?evoWatchHTML(p.watch)+(p.status==='released'&&evo.modal?.proposalId===p.id?evoReviewTrafficHTML(p):''):`<div class="kb-line-note">${lfT('没有发布后观察记录。','No post-release watch records.')}</div>`;
  }
  return '';
}
function evoSyncTraffic(){
  const m=evo.modal,p=m?.proposal,block=$('#evoStagePanel #evoTrafficBlock');
  if(!block)return;
  const v=m?.liveVersion,verified=!!v?.liveHash&&p?.id===evo.drawerProposal?.id;
  const trial=verified&&p.status==='canary'&&p.baseHash===v.liveHash;
  const release=verified&&p.status==='released'&&!!p.releasedVersion&&p.releasedVersion===v.currentVersion&&!v.drifted;
  block.hidden=!(trial||release);
  const button=block.querySelector('[data-evo-traffic-apply]');
  if(button)button.disabled=!trial||p.canary?.status!=='running'||!!evoGroupForAsset(p)?.conflict;
}
function evoRefreshProcessTrial(p){
  const prev=evo.drawerProposal,stage=evo.stage;
  if(!kbDrawerIsOpen()||!$('#evoStagePanel')||prev?.id!==p.id)return;
  evo.drawerProposal=p;
  if(!['canary','watch'].includes(stage)||
    (prev.status===p.status&&JSON.stringify(prev[stage])===JSON.stringify(p[stage])))return;
  const select=$('#evoTrafficPercent'),value=select?.value,focused=document.activeElement===select;
  evoSelectStage(stage);
  const next=$('#evoTrafficPercent');
  if(next&&value&&prev.canary?.percent===p.canary?.percent)next.value=value;
  if(next&&focused)evo.modal.trafficFocus=next;
}
function evoSelectStage(k){
  const p=evo.drawerProposal;if(!p)return;
  evo.stage=k;
  $$('#kbDrawer .evo-steps [data-evo-stage]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.evoStage===k)));
  const host=$('#evoStagePanel');
  if(host){host.innerHTML=evoStagePanelHTML(p,k);evoSyncTraffic();window.AgentFlowHarnessIcons?.hydrate(host);host.classList.remove('is-in');void host.offsetWidth;host.classList.add('is-in')}
}

async function evoOpenProposalProcess(id,stage){
  const seq=evoDrawerOpen(lfT('完整处理过程','Full processing history'),'',`<div class="kb-empty">${lfT('正在读取提案…','Loading the proposal…')}</div>`,'',{openerKey:`proposal:${id}`,wide:true});
  try{
    const p=await api(`/api/evolution/proposals/${encodeURIComponent(id)}`,{silent:true});
    if(!evoDrawerLive(seq))return;
    const s=p.summary||{};
    const {steps,panel:current}=evoStages(p),panel=stage||current;
    evo.drawerProposal=p;evo.stage=panel;
    const body=`${evoStepperHTML(steps,panel)}${evoNowHTML(p)}<section id="evoStagePanel" class="evo-stage-panel is-in" role="tabpanel">${evoStagePanelHTML(p,panel)}</section>`;
    const canCanary=p.status==='pending'&&s.passed&&!!p.candidateContent;
    const asset=`<button type="button" class="kb-btn" data-evo-asset="${escapeHTML(p.assetKind)}" data-id="${escapeHTML(p.assetId)}">${lfT('版本','Versions')}</button>`;
    const pid=escapeHTML(p.id);
    let foot=asset;
    if(p.status==='pending')foot=`<button type="button" class="kb-btn quiet" data-evo-reject="${pid}">${lfT('驳回','Reject')}</button>${asset}<button type="button" class="kb-btn" data-evo-canary="${pid}"${canCanary?'':' disabled'}>${lfT('开始试用','Start trial')}</button><button type="button" class="kb-btn primary" data-evo-approve="${pid}"${s.passed?'':' disabled'}>${lfT('直接发布','Release directly')}</button>`;
    else if(p.status==='canary')foot=`<button type="button" class="kb-btn quiet" data-evo-reject="${pid}" data-trial="1">${lfT('终止试用','End trial')}</button>${asset}<button type="button" class="kb-btn primary" data-evo-approve="${pid}" data-trial="${p.canary?.status==='passed'?'passed':'running'}"${p.canary?.status==='passed'?'':' disabled'}>${lfT('全量发布','Release to all')}</button>`;
    else if(p.status==='validating'||p.status==='drafting')foot=`<button type="button" class="kb-btn quiet" data-evo-reject="${pid}">${lfT('取消提案','Cancel proposal')}</button>${asset}`;
    else if(p.status==='released'&&(p.watch?.status==='watching'||p.watch?.status==='degraded')&&p.watch.prevVersion)foot=`${asset}<button type="button" class="kb-btn${p.watch.status==='degraded'?' primary':''}" data-evo-rollback="${p.watch.prevVersion}" data-kind="${escapeHTML(p.assetKind)}" data-id="${escapeHTML(p.assetId)}">${lfT(`回滚到 v${p.watch.prevVersion}`,`Roll back to v${p.watch.prevVersion}`)}</button>`;
    else if(p.status==='failed'&&p.candidateContent&&typeof isPlatformAdmin==='function'&&isPlatformAdmin())foot=`${asset}<button type="button" class="kb-btn" data-evo-approve="${pid}" data-force="1" title="${lfT('仅平台管理员：跳过回放判定直接发布','Platform admins only: skip the replay verdict and release directly')}">${lfT('强制发布','Force release')}</button>`;
    const sub=`${evoKindLabel(p.assetKind)} · ${escapeHTML(p.assetName||p.assetId)} · ${evoStatusBadge(EVO_PROPOSAL_STATUS,p.status)}${p.model?` · ${escapeHTML(p.model)}`:''}`;
    evoDrawerOpen(p.title||lfT('改进提案','Improvement proposal'),sub,body,foot,{wide:true});
    evoSyncTraffic();
  }catch(err){if(evoDrawerLive(seq))$('#kbDrawerBody').innerHTML=`<div class="kb-empty">${lfT('读取失败：','Failed to load: ')}${escapeHTML(err.message)}</div>`}
}

async function evoOpenAsset(kind,id,selected=0){
  const seq=evoDrawerOpen(lfT('版本时间线','Version timeline'),'',`<div class="kb-empty">${lfT('正在读取版本…','Loading the versions…')}</div>`,'',{openerKey:`asset:${evoAssetKey(kind,id)}`,wide:true});
  try{
    const v=await api(`/api/evolution/assets/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/versions`,{silent:true});
    if(!evoDrawerLive(seq))return;
    const versions=v.versions||[];
    const pick=versions.find(x=>x.version===selected)||null;
    const rows=versions.map(x=>{
      const desc=`${escapeHTML(EVO_SOURCES[x.source]||x.source)}${x.note?` · ${escapeHTML(x.note)}`:''} · ${relativeTime(x.createdAt)}`;
      const side=`${x.current?kbBadge(lfT('当前','Current'),'ok'):''}${x.source==='evolution'&&x.proposalId?`<button type="button" class="kb-btn small" data-evo-proposal="${escapeHTML(x.proposalId)}">${lfT('提案','Proposal')}</button>`:''}<button type="button" class="kb-btn small" data-evo-version="${x.version}" data-kind="${escapeHTML(kind)}" data-id="${escapeHTML(id)}" aria-pressed="${pick?.version===x.version}">${lfT('对比','Compare')}</button>${x.current?'':`<button type="button" class="kb-btn small" data-evo-rollback="${x.version}" data-kind="${escapeHTML(kind)}" data-id="${escapeHTML(id)}">${lfT('回滚到此版','Roll back to this version')}</button>`}`;
      return kbRow(kbText(`<span class="mono">v${x.version}</span> <span class="mono evo-hash">${escapeHTML((x.hash||'').slice(0,8))}</span>`,desc),side,{cls:`evo-version${pick?.version===x.version?' is-selected':''}`});
    }).join('');
    const drift=v.drifted?`<div class="kb-note">${lfT('当前正文不在版本记录里（在进化流程外被修改过）；下次发布或回滚前会先补记为「手动修改」版本。','The current body is not in the version history (it was edited outside the evolution flow); before the next release or rollback it is first recorded as a “Manual edit” version.')}</div>`:'';
    const sopAssets=typeof evoSOPState!=='undefined'&&evoSOPState.view?.detail?.assets?.length>1?evoSOPState.view.detail.assets:null;
    const switcher=sopAssets?`<div class="evo-sop-seg" role="tablist" aria-label="${lfT('切换 LOOP 关联角色或规则','Switch the role or rule linked to the LOOP')}" style="margin-bottom:10px">${sopAssets.map(a=>`<button type="button" role="tab" data-evo-asset="${escapeHTML(a.kind)}" data-id="${escapeHTML(a.id)}" aria-pressed="${a.kind===kind&&a.id===id}">${escapeHTML(a.name||a.id)}${a.currentVersion?` v${a.currentVersion}`:''}</button>`).join('')}</div>`:'';
    const compare=pick?`${kbCaption(lfT(`v${pick.version} → 当前正文`,`v${pick.version} → current body`))}${evoDiffHTML(pick.content,v.liveContent)}`:`${kbCaption(lfT('当前正文','Current body'))}<pre class="kb-pre evo-content">${escapeHTML(v.liveContent||'')}</pre>`;
    const level=(EVO_LEVELS.find(([l])=>l===v.level)||[])[1]||'';
    const body=`${switcher}${drift}${kbCaption(lfT(`版本 · ${versions.length}${level?` · 自治级别 ${escapeHTML(level)}`:''}`,`Versions · ${versions.length}${level?` · autonomy level ${escapeHTML(level)}`:''}`))}${rows||`<div class="kb-line-note">${lfT('还没有版本记录；首次发布或回滚时会把当前正文记为基线 v1。','No version records yet; the first release or rollback records the current body as baseline v1.')}</div>`}${compare}`;
    const canPropose=v.level>=2;
    const inSop=typeof evoSOPState!=='undefined'&&!!evoSOPState.view;
    const foot=inSop?'':`<button type="button" class="kb-btn primary" data-evo-propose-asset="${escapeHTML(kind)}" data-id="${escapeHTML(id)}"${canPropose?'':` disabled title="${lfT('自治级别低于 L2','Autonomy level is below L2')}"`}>${lfT('生成提案','Draft proposal')}</button>`;
    evoDrawerOpen(v.assetName||id,lfT(`${evoKindLabel(kind)} · 当前 ${v.currentVersion?`v${v.currentVersion}`:'未登记'}`,`${evoKindLabel(kind)} · current ${v.currentVersion?`v${v.currentVersion}`:'not registered'}`),body,foot,{wide:true});
  }catch(err){if(evoDrawerLive(seq))$('#kbDrawerBody').innerHTML=`<div class="kb-empty">${lfT('读取失败：','Failed to load: ')}${escapeHTML(err.message)}</div>`}
}

// ---------- Actions ----------
async function evoAfterChange(openProposal='',context={pid:evo.projectId,detail:evo.modal}){
  await evoRefresh();
  if(context.pid!==evoProjectId()||!evoActive())return;
  if(openProposal&&context.detail&&evo.modal===context.detail&&context.detail.proposalId!==openProposal){
    evoSchedulePoll();
    evoOpenProposal(openProposal);
  }else await evoRender();
}

async function evoDiagnose(btn){
  if(!evo.projectId)return toast(lfT('请先选择项目','Select a project first'),'warn');
  if(evo.diagnosing)return;
  const pid=evo.projectId;evo.diagnosing=true;
  evo.checkError='';evoHomeSyncChecking();
  if(btn)btn.disabled=true;
  try{
    const res=await api('/api/evolution/diagnose',{method:'POST',body:JSON.stringify({projectId:pid})});
    const fix=(res.findings||[]).filter(f=>f.triage?.verdict==='fix').length;
    toast(lfT(`诊断完成：${res.runs||0} 次运行，${(res.findings||[]).length} 个问题，其中 ${fix} 个值得修复${res.archived?`，自动归档 ${res.archived} 个`:''}`,`Diagnosis finished: ${res.runs||0} run${(res.runs||0)===1?'':'s'}, ${(res.findings||[]).length} problem${(res.findings||[]).length===1?'':'s'}, ${fix} worth fixing${res.archived?`, ${res.archived} auto-archived`:''}`),'ok');
    if(pid===evoProjectId()){evo.lastCheck={projectId:pid,runs:res.runs||0,findings:(res.findings||[]).length,at:new Date().toISOString()};evo.selected.clear();await evoAfterChange()}
  }catch(err){if(pid===evoProjectId()){evo.checkError=err.message;if(!evo.modal)evoRender()}toast(err.message,'err')}
  finally{evo.diagnosing=false;evoHomeSyncChecking();if(btn?.isConnected)btn.disabled=false}
}
async function evoReload(btn){
  if(!evo.projectId)return toast(lfT('请先选择项目','Select a project first'),'warn');
  btn.disabled=true;
  try{await evoRefresh();evoRender()}finally{btn.disabled=false}
}
async function evoSnoozeSelected(btn){
  if(evo.busy.has('batch'))return;
  const pid=evo.projectId,selected=evoFilteredIssues().filter(r=>evo.selected.has(evoIssueKey(r))),findings=[...new Map(selected.map(r=>[r.f.id,r.f])).values()];
  if(!findings.length)return;
  if(findings.some(f=>f.status!=='open'))return toast(lfT('仅待处理资产可以暂缓，请取消选择已提案或已关闭的问题','Only assets awaiting action can be snoozed; deselect problems that already have a proposal or are closed'),'warn');
  if(!await afConfirm({title:lfT('暂缓所选资产','Snooze selected assets'),message:lfT(`将暂缓 ${findings.length} 个资产 7 天，包含这些资产的所有报错，不限于选中的类别。`,`${findings.length} asset${findings.length===1?'':'s'} will be snoozed for 7 days, including all their errors, not only the selected categories.`),confirmText:lfT('暂缓 7 天','Snooze for 7 days')}))return;
  if(pid!==evoProjectId())return;
  evo.busy.add('batch');btn.disabled=true;
  try{
    let failed=0;
    for(const f of findings){try{await api(`/api/evolution/findings/${encodeURIComponent(f.id)}/snooze`,{method:'POST',body:JSON.stringify({days:7})})}catch{failed++}}
    toast(failed?lfT(`${findings.length-failed} 个资产已暂缓，${failed} 个失败；刷新后可重试`,`${findings.length-failed} asset${findings.length-failed===1?'':'s'} snoozed, ${failed} failed; refresh to retry`):lfT(`已暂缓 ${findings.length} 个资产`,`${findings.length} asset${findings.length===1?'':'s'} snoozed`),failed?'warn':'ok');
    if(pid===evoProjectId()){evo.selected.clear();await evoAfterChange()}
  }finally{evo.busy.delete('batch');btn.disabled=false}
}

async function evoPropose(payload,btn){
  if(btn)btn.disabled=true;
  const pid=evo.projectId,modal=evo.modal,drawerSeq=kb.drawer.seq;
  const live=()=>pid===evoProjectId()&&evoActive()&&evo.modal===modal&&kb.drawer.seq===drawerSeq;
  try{
    const p=await api('/api/evolution/proposals',{method:'POST',body:JSON.stringify({projectId:pid,...payload})});
    const queued=p.queued||p.status==='queued',item=p.queue||p;
    toast(queued?lfT('已加入后续改进，当前修改不受影响','Added to follow-up improvements; the current change is not affected'):p.status&&p.status!=='drafting'?lfT('已关联当前改进，不另开并行修改稿','Linked to the current improvement; no parallel draft is started'):lfT('已开始生成修改稿正文，完成后自动回放','Started drafting the revised body; replay runs automatically when done'),'ok');
    if(pid!==evoProjectId())return;
    await evoRefresh();
    if(live()){if(queued){evoRender();evoOpenQueue(item.assetKind||payload.assetKind||modal?.row?.f.assetKind,item.assetId||payload.assetId||modal?.row?.f.assetId)}else evoOpenProposal(p.id)}
    else if(!evo.modal)evoRender();
  }catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoDismiss(id){
  const modal=evo.modal,pid=evo.projectId,drawerSeq=kb.drawer.seq;
  const reason=await afPrompt({title:lfT('忽略资产问题','Ignore asset problems'),message:lfT('这会忽略该资产本次诊断的所有报错，而不只是当前一类。再次诊断仍可能重新出现。\n\n原因（可选）：','This ignores all errors from this diagnosis of the asset, not just the current category. They may reappear after another diagnosis.\n\nReason (optional):'),defaultValue:''});
  if(reason===null||reason===undefined)return;
  try{
    await api(`/api/evolution/findings/${encodeURIComponent(id)}/dismiss`,{method:'POST',body:JSON.stringify({reason:String(reason).trim()})});
    if(evo.modal===modal)evoCloseFinding();
    if(kb.drawer.seq===drawerSeq)evoDrawerClose();
    toast(lfT('已忽略','Ignored'),'ok');
    if(pid===evoProjectId())await evoAfterChange();
  }catch(err){toast(err.message,'err')}
}

async function evoSnooze(id,days,btn){
  if(btn)btn.disabled=true;
  const modal=evo.modal;
  try{
    await api(`/api/evolution/findings/${encodeURIComponent(id)}/snooze`,{method:'POST',body:JSON.stringify({days})});
    toast(days?lfT(`已暂缓 ${days} 天`,`Snoozed for ${days} day${days===1?'':'s'}`):lfT('已取消暂缓','Snooze cancelled'),'ok');
    await evoAfterChange();
    if(modal&&evo.modal===modal)evoOpenFinding(id,modal.row.key);
  }catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoApprove(id,force,btn,trial=''){
  const context={pid:evo.projectId,detail:evo.modal};
  let title=force?lfT('强制发布','Force release'):lfT('确认发布','Confirm release');
  let message=force?lfT('回放没有通过判定。强制发布会直接把修改稿正文写入资产并记一个新版本，确定继续？','The replay did not pass the verdict. A forced release writes the revised body to the asset right away and records a new version. Continue?'):lfT('发布后修改稿正文会写入资产，并记为新的不可变版本，之后的运行都会使用它；发布后会持续对比新旧版本，可以随时回滚。','On release the revised body is written to the asset and recorded as a new immutable version that later runs will use; the new and old versions keep being compared afterwards, and you can roll back at any time.');
  if(trial){
    title=lfT('全量发布','Release to all');
    message=trial==='passed'?lfT('试用通过：修改稿在真实运行上不差于线上正文。全量发布会把修改稿写入资产并记为新版本，之后的运行都会使用它，并进入发布后观察。','Trial passed: the revised draft does no worse than the live body on real runs. A full release writes it to the asset as a new version that later runs will use, and starts the post-release watch.'):lfT('试用还没有得出结论（运行数不足）。仍然全量发布会把修改稿写入资产并结束试用，确定继续？','The trial has no conclusion yet (not enough runs). Releasing to all anyway writes the revised draft to the asset and ends the trial. Continue?');
  }
  const note=await afPrompt({title,message:`${message}\n\n${lfT('备注（可选）：','Note (optional):')}`,defaultValue:''});
  if(note===null||note===undefined)return;
  if(context.pid!==evoProjectId()||context.detail!==evo.modal||!evoActive())return;
  if(btn)btn.disabled=true;
  try{
    const p=await api(`/api/evolution/proposals/${encodeURIComponent(id)}/approve`,{method:'POST',body:JSON.stringify({note,force:!!force})});
    toast(lfT(`已发布 v${p.releasedVersion||''}，进入发布后观察`,`Released v${p.releasedVersion||''}; the post-release watch has started`),'ok');
    await evoAfterChange(p.id,context);
  }catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoStartCanary(id,btn){
  const context={pid:evo.projectId,detail:evo.modal};
  const form=$('#evoDetailCanary');
  if(form&&!form.open){if(!form.querySelector('[data-evo-canary]')?.disabled){form.showModal();$('#evoCanaryPercent')?.focus()}return}
  if(!$('#evoCanaryPercent')){evoSelectStage('canary');$('#evoCanaryPercent')?.focus();return}
  const percent=Number($('#evoCanaryPercent')?.value)||50,minRuns=Number($('#evoCanaryMinRuns')?.value)||5;
  form?.close();
  const note=await afPrompt({title:lfT('开始试用','Start trial'),message:lfT(`${percent}% 的新业务运行会使用修改稿正文，其余保持线上正文；两组各满 ${minRuns} 次后对比。资产正文在全量发布前不会改动。\n\n备注（可选）：`,`${percent}% of new business runs will use the revised body and the rest keep the live body; the two groups are compared once each reaches ${minRuns} runs. The asset body does not change until a full release.\n\nNote (optional):`),defaultValue:''});
  if(note===null||note===undefined)return;
  if(context.pid!==evoProjectId()||context.detail!==evo.modal||!evoActive())return;
  if(btn)btn.disabled=true;
  try{
    const p=await api(`/api/evolution/proposals/${encodeURIComponent(id)}/approve`,{method:'POST',body:JSON.stringify({mode:'canary',percent,minRuns,note})});
    toast(lfT('已开始试用','Trial started'),'ok');
    await evoAfterChange(p.id,context);
  }catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoReject(id,btn,trial=false){
  const context={pid:evo.projectId,detail:evo.modal};
  const note=await afPrompt(trial?{title:lfT('终止试用','End trial'),message:lfT('终止后新运行不再使用修改稿正文（已开始的运行不受影响），提案记为驳回，问题重新回到队列。原因（可选）：','After ending, new runs no longer use the revised body (runs already started are unaffected), the proposal is marked rejected and the problem returns to the queue. Reason (optional):'),defaultValue:''}:{title:lfT('驳回提案','Reject proposal'),message:lfT('驳回后正在进行的回放会被取消，问题重新回到队列。原因（可选）：','After rejecting, replays in progress are cancelled and the problem returns to the queue. Reason (optional):'),defaultValue:''});
  if(note===null||note===undefined)return;
  if(btn)btn.disabled=true;
  try{await api(`/api/evolution/proposals/${encodeURIComponent(id)}/reject`,{method:'POST',body:JSON.stringify({note})});toast(trial?lfT('已终止试用','Trial ended'):lfT('已驳回','Rejected'),'ok');await evoAfterChange(id,context)}
  catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoRollback(kind,id,version,btn){
  const note=await afPrompt({title:lfT(`回滚到 v${version}`,`Roll back to v${version}`),message:lfT('回滚会把该版本的正文写回资产，并追加一个「回滚」版本；已经跑完的运行不受影响。备注（可选）：','Rolling back writes that version\'s body back to the asset and appends a “Rollback” version; runs that already finished are unaffected. Note (optional):'),defaultValue:''});
  if(note===null||note===undefined)return;
  if(btn)btn.disabled=true;
  try{
    const v=await api(`/api/evolution/assets/${encodeURIComponent(kind)}/${encodeURIComponent(id)}/rollback`,{method:'POST',body:JSON.stringify({version,note})});
    toast(lfT(`已回滚，当前为 v${v.version}`,`Rolled back; current version is v${v.version}`),'ok');
    await evoRefresh();
    if(typeof evoSOPState!=='undefined'&&evoSOPState.view&&typeof evoSOPLoadDetail==='function'){
      await evoSOPLoadDetail(evoSOPState.view);
    }else{
      evoRender();
    }
    evoOpenAsset(kind,id);
  }catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

async function evoSetLevel(kind,id,level){
  const key=evoAssetKey(kind,id);if(evo.busy.has(key))return;
  evo.busy.add(key);evoRender();
  try{await api(`/api/evolution/policies/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,{method:'PUT',body:JSON.stringify({level})});toast(lfT('自治级别已更新','Autonomy level updated'),'ok')}
  catch(err){toast(err.message,'err')}
  finally{evo.busy.delete(key);await evoRefresh();evoRender()}
}

async function evoUnpin(runId,btn){
  if(btn)btn.disabled=true;
  try{await api(`/api/runs/${encodeURIComponent(runId)}/pin-sample`,{method:'DELETE'});toast(lfT('已移除样本','Sample removed'),'ok');await evoAfterChange()}
  catch(err){toast(err.message,'err');if(btn)btn.disabled=false}
}

// ---------- Run details: feedback, pin as sample, replay marker ----------
function evoDecorateRunDetail(host,r){
  if(!host||!r)return;
  if(r.executionContext?.purpose==='evolution_replay'){
    host.querySelector('.run-header-meta')?.insertAdjacentHTML('afterbegin','<span class="run-meta-chip evo-replay-chip" title="'+lfT('修改稿正文的回放运行：不交付需求、不发通知、不计入统计','Replay run of a revised body: does not deliver requirements, send notifications or count in statistics')+'">'+lfT('进化回放','Evolution replay')+'</span>');
    return;
  }
  if((r.executionContext?.evolutionCanaryIds||[]).length)host.querySelector('.run-header-meta')?.insertAdjacentHTML('afterbegin','<span class="run-meta-chip evo-replay-chip" title="'+lfT('本次运行参与进化试用：受试资产使用修改稿正文，结果计入试用对比','This run takes part in an evolution trial: the asset under trial uses the revised body and the result counts toward the trial comparison')+'">'+lfT('进化试用','Evolution trial')+'</span>');
  if(!['succeeded','failed','cancelled'].includes(r.status)||!r.executionContext?.projectId)return;
  const actions=host.querySelector('.run-header-actions');if(!actions)return;
  actions.insertAdjacentHTML('afterbegin',`<button class="button ghost small" data-evo-feedback="${escapeHTML(r.id)}" title="${lfT('把问题反馈给RSI工作台，参与角色与规则的诊断','Send the problem to the RSI Workbench to feed the diagnosis of roles and rules')}">${lfT('反馈问题','Report a problem')}</button><button class="button ghost small" data-evo-pin="${escapeHTML(r.id)}" title="${lfT('每次进化提案都会回放这次运行','Every evolution proposal replays this run')}">${lfT('钉为回归样本','Pin as regression sample')}</button>`);
  actions.querySelector('[data-evo-feedback]')?.addEventListener('click',async ev=>{
    const btn=ev.currentTarget,nodeId=state.selectedRunNode||'';
    const detail=await afPrompt({title:lfT('反馈问题','Report a problem'),message:lfT('请写清预期结果、实际结果和需要改进的地方。提交后会整理为关联角色的问题。','Describe the expected result, the actual result and what needs improving. After submitting, it is turned into a problem for the related role.'),defaultValue:'',multiline:true});
    if(!detail||!String(detail).trim())return;
    btn.disabled=true;
    try{
      const result=await api(`/api/runs/${encodeURIComponent(r.id)}/feedback`,{method:'POST',body:JSON.stringify({detail:String(detail).trim(),nodeId})});
      if(result.findingId&&evo.projectId===result.projectId)evo.lastCheck=null;
      if(btn.isConnected){
        host.querySelector('.evo-feedback-result')?.remove();
        const notice=document.createElement('div');notice.className='evo-feedback-result';notice.setAttribute('role','status');
        notice.innerHTML=`<span>${escapeHTML(result.message||lfT('反馈已保存，请在RSI工作台检查最近运行后查看。','Feedback saved. Check recent runs in the RSI Workbench, then come back to view it.'))}</span>${result.findingId?`<button type="button">${lfT('查看问题 ↗','View problem ↗')}</button>`:''}`;
        notice.querySelector('button')?.addEventListener('click',()=>evoOpenFeedbackFinding(result));host.prepend(notice);
      }
      toast(result.findingId?lfT('反馈已加入RSI工作台','Feedback added to the RSI Workbench'):lfT('反馈已保存，详见提示','Feedback saved; see the notice for details'),'ok');
    }catch(err){toast(err.message,'err')}
    finally{btn.disabled=false}
  });
  actions.querySelector('[data-evo-pin]')?.addEventListener('click',async ev=>{
    const btn=ev.currentTarget;
    const note=await afPrompt({title:lfT('钉为回归样本','Pin as regression sample'),message:lfT('备注（可选），说明这次运行为什么值得守住：','Note (optional) on why this run is worth guarding:'),defaultValue:''});
    if(note===null||note===undefined)return;
    btn.disabled=true;
    try{await api(`/api/runs/${encodeURIComponent(r.id)}/pin-sample`,{method:'POST',body:JSON.stringify({note})});toast(lfT('已钉为回归样本','Pinned as a regression sample'),'ok')}
    catch(err){toast(err.message,'err')}
    finally{btn.disabled=false}
  });
}

async function evoOpenFeedbackFinding(result){
  const pid=result.projectId;
  if(state.projectFilter!==pid){
    const picker=$('#projectSwitcher');
    if(!picker?.onchange||![...picker.options].some(o=>o.value===pid))return toast(lfT('请先选择该运行所属项目，再打开RSI工作台','Select the project this run belongs to, then open the RSI Workbench'),'warn');
    await picker.onchange({target:{value:pid}});
    if(state.projectFilter!==pid)return;
  }
  switchView('evolution');await renderEvolutionView();
  if(evoActive()&&evoProjectId()===pid&&!evo.error)evoOpenFinding(result.findingId,result.clusterId||'');
}

// ---------- Global interactions ----------
document.addEventListener('click',e=>{
  if(e.target.closest('#evoDiagnose'))return evoDiagnose(e.target.closest('#evoDiagnose'));
  if(e.target.closest('#evoRefresh'))return evoReload(e.target.closest('#evoRefresh'));
  const menu=e.target.closest('.evo-row-menu');
  document.querySelectorAll('.evo-row-menu[open]').forEach(m=>{if(m!==menu||!e.target.closest('summary'))m.open=false});
  const scope=e.target.closest('#evolutionView, #kbDrawer');if(!scope)return;
  const progress=e.target.closest('[data-evo-progress-target]');
  if(progress){
    const target=document.getElementById(progress.dataset.evoProgressTarget)||$('#evoProblemEvidenceDetails');
    if(target?.tagName==='DETAILS')target.open=true;
    target?.scrollIntoView?.({block:'nearest'});
    return;
  }
  const stage=e.target.closest('[data-evo-progress-stage]');
  if(stage&&evo.modal?.proposalId)return evoOpenProposalProcess(evo.modal.proposalId,stage.dataset.evoProgressStage);
  const example=e.target.closest('[data-evo-source-example]');
  if(example&&evo.modal){
    const m=evo.modal,kind=example.dataset.evoSourceExample,host=$('#evoStorySourceExample');
    m.sourceKind=m.sourceKind===kind?'':kind;
    host.innerHTML=evoStorySourceExampleHTML(evoStoryCurrentIssues(m,m.proposal),m.sourceKind);
    host.hidden=!m.sourceKind;
    $$('[data-evo-source-example]').forEach(button=>button.setAttribute('aria-expanded',String(button.dataset.evoSourceExample===m.sourceKind)));
    return;
  }
  const openSources=e.target.closest('[data-evo-open-sources]');
  if(openSources){
    const sources=$('#evoSourceDetails');
    if(sources){sources.open=true;sources.querySelector('summary').focus()}
    return;
  }
  const detailTab=e.target.closest('[data-evo-detail-tab]');if(detailTab)return evoSetDetailTab(detailTab.dataset.evoDetailTab);
  if(e.target.closest('[data-evo-list-back]'))return evoBack();
  if(e.target.closest('[data-evo-reload]'))return renderEvolutionView();
  if(e.target.closest('[data-evo-review-regressions]')&&evo.modal){const m=evo.modal,r=m.proposal?.replays?.find(r=>r.outcome==='regressed');if(r){m.compareFilter='regressed';evoRenderComparisonList(m);return evoOpenStoryEvidence({type:'replay',id:r.id},e.target.closest('[data-evo-review-regressions]'))}}
  const evidenceRun=e.target.closest('[data-evo-evidence-run]');if(evidenceRun&&!evidenceRun.disabled)return evoOpenStoryEvidence({type:'run',id:evidenceRun.dataset.evoEvidenceRun},evidenceRun);
  const evidenceReplay=e.target.closest('[data-evo-evidence-replay]');if(evidenceReplay)return evoSelectEvidence({type:'replay',id:evidenceReplay.dataset.evoEvidenceReplay},true,true);
  if(e.target.closest('[data-evo-evidence-retry]')&&evo.modal?.evidence){const m=evo.modal;m.evidenceCache.delete(`${m.evidence.type}:${m.evidence.id}`);return evoSelectEvidence(m.evidence)}
  const sampleFilter=e.target.closest('[data-evo-sample-filter]');if(sampleFilter&&evo.modal){evo.modal.compareFilter=sampleFilter.dataset.evoSampleFilter;evoRenderComparisonList(evo.modal);$(`[data-evo-sample-filter="${evo.modal.compareFilter}"]`)?.focus({preventScroll:true});return}
  const section=e.target.closest('[data-evo-list-section]');
  if(section){
    evo.list.section=section.dataset.evoListSection;evo.list.page=0;evoUpdateWorkspaceTasks();
    $('[data-evo-list-section][aria-pressed="true"]')?.focus({preventScroll:true});return;
  }
  if(e.target.closest('[data-evo-list-reset]')){
    Object.assign(evo.list,{status:'all',sop:'',q:'',page:0});evoUpdateWorkspaceTasks();
    $('[data-evo-task-search]')?.focus();return;
  }
  const unifiedPage=e.target.closest('[data-evo-unified-page]');
  if(unifiedPage&&!unifiedPage.disabled){evo.list.page=Number(unifiedPage.dataset.evoUnifiedPage);evoUpdateHomeResults();$('#evoUnifiedList button')?.focus();return}
  const rediagnose=e.target.closest('[data-evo-rediagnose]');if(rediagnose&&!rediagnose.disabled)return evoDiagnose(rediagnose);
  const open=e.target.closest('[data-evo-open]');if(open)return evoOpenFinding(open.dataset.evoOpen,open.dataset.cluster);
  if(e.target.closest('[data-evo-change-decisions]')){evo.tab='proposals';evo.changes={q:'',status:'decide',page:0};evoRender();$('#evoTab-proposals')?.focus({preventScroll:true});return}
  const changePage=e.target.closest('[data-evo-change-page]');
  if(changePage&&!changePage.disabled){evo.changes.page=Number(changePage.dataset.evoChangePage);evoUpdateChanges();$('#evoChangeList [data-evo-change-page]:not(:disabled)')?.focus({preventScroll:true});return}
  const assetGroup=e.target.closest('[data-evo-asset-group]');if(assetGroup)return evoOpenAssetGroup(assetGroup.dataset.evoAssetGroup);
  const process=e.target.closest('[data-evo-process]');if(process){return evoOpenProposalProcess(process.dataset.evoProcess)}
  if(e.target.closest('[data-evo-detail-refresh]')){const m=evo.modal;if(m?.proposalId){m.evidenceCache.clear();return evoLoadDetailProposal(m)}return;}
  const listPage=e.target.closest('[data-evo-list-page]');
  if(listPage&&!listPage.disabled){evo.page=Number(listPage.dataset.evoListPage);evoUpdateIssueList();$('#evoIssueList [aria-current="page"]')?.focus({preventScroll:true});return}
  if(e.target.closest('[data-evo-clear-selection]')){evo.selected.clear();evoUpdateIssueList();$('#evoIssueList [data-evo-select-page]')?.focus({preventScroll:true});return}
  const batch=e.target.closest('[data-evo-batch-snooze]');if(batch&&!batch.disabled)return evoSnoozeSelected(batch);
  if(scope.id==='kbDrawer'&&!evoDrawerOwned())return;
  if(e.target.id==='evoFindingModal'||e.target.closest('[data-evo-close]'))return evoCloseFinding();
  const record=e.target.closest('[data-evo-record-run]');
  if(record){
    e.preventDefault();
    evoCloseFinding(false);switchView('runs');
    if(record.hasAttribute('data-evo-run-eval'))state.runDetailTab='eval';
    showRunDetail(record.dataset.evoRecordRun);
    return;
  }
  if(e.target.closest('[data-evo-record-retry]'))return evo.modal&&evoLoadFindingRuns(evo.modal);
  const page=e.target.closest('[data-evo-record-page]');
  if(page&&!page.disabled&&evo.modal){
    const direction=page.dataset.evoRecordPage;
    evo.modal.page+=Number(direction);evoRenderFindingRuns();
    ($(`#evoFindingRecords [data-evo-record-page="${direction}"]:not(:disabled)`)||$('#evoFindingRecords [data-evo-record-page]:not(:disabled)'))?.focus({preventScroll:true});
    return;
  }
  const t=e.target.closest('[data-evo-tab],[data-evo-group],[data-evo-status],[data-evo-finding],[data-evo-proposal],[data-evo-asset],[data-evo-level],[data-evo-dismiss],[data-evo-snooze],[data-evo-propose],[data-evo-propose-asset],[data-evo-approve],[data-evo-canary],[data-evo-reject],[data-evo-rollback],[data-evo-version],[data-evo-unpin],[data-evo-stage],[data-evo-replay-nodes]');
  if(!t||t.disabled)return;
  const d=t.dataset;
  if(d.evoTab){evoNavigate(['assets','samples'].includes(d.evoTab)?`#/evolution/settings/${d.evoTab}`:'#/evolution');$(`#evoTab-${d.evoTab}`)?.focus({preventScroll:true});return}
  if(d.evoGroup){evo.groups[d.evoGroup]=t.getAttribute('aria-expanded')!=='true';evoRender();return}
  if(d.evoStatus){evo.filter.status=d.evoStatus;evo.page=0;evo.selected.clear();evoRender();$(`[data-evo-status="${CSS.escape(d.evoStatus)}"]`)?.focus({preventScroll:true});return}
  if(d.evoFinding)return evoOpenFinding(d.evoFinding,d.evoCluster);
  if(d.evoProposal)return evoOpenProposal(d.evoProposal);
  if(d.evoAsset)return evoOpenAsset(d.evoAsset,d.id);
  if(d.evoLevel!==undefined){if(!t.classList.contains('active'))evoSetLevel(d.kind,d.id,Number(d.evoLevel));return}
  if(d.evoDismiss)return evoDismiss(d.evoDismiss);
  if(d.evoSnooze)return evoSnooze(d.evoSnooze,Number(d.days)||0,t);
  if(d.evoPropose)return evoPropose({findingId:d.evoPropose},t);
  if(d.evoProposeAsset)return evoPropose({assetKind:d.evoProposeAsset,assetId:d.id},t);
  if(d.evoApprove)return evoApprove(d.evoApprove,d.force==='1',t,d.trial||'');
  if(d.evoCanary)return evoStartCanary(d.evoCanary,t);
  if(d.evoReject)return evoReject(d.evoReject,t,d.trial==='1');
  if(d.evoRollback)return evoRollback(d.kind,d.id,Number(d.evoRollback),t);
  if(d.evoVersion)return evoOpenAsset(d.kind,d.id,Number(d.evoVersion));
  if(d.evoUnpin)return evoUnpin(d.evoUnpin,t);
  if(d.evoStage){if(d.evoStage!==evo.stage)evoSelectStage(d.evoStage);return}
  if(d.evoReplayNodes)return evoToggleReplayNodes(t);
});
document.addEventListener('click',e=>{
  const run=e.target.closest('#evolutionView [data-kb-run]');
  if(run){e.preventDefault();switchView('runs');showRunDetail(run.dataset.kbRun)}
});
// Search only redraws the problem list and keeps the input focus and caret.
document.addEventListener('compositionstart',e=>{if(e.target.closest?.('#evolutionView'))evo.composing=true});
document.addEventListener('compositionend',e=>{if(e.target.closest?.('#evolutionView'))evo.composing=false});
document.addEventListener('input',e=>{
  if(e.target.matches('#evoWorkspaceTasks [data-evo-task-search]')){
    evo.list.q=e.target.value;evo.list.page=0;evoUpdateHomeResults();return;
  }
  const changes=e.target.closest?.('#evolutionView [data-evo-change-search]');
  if(changes){evo.changes.q=changes.value;evoUpdateChanges(true);return}
  const input=e.target.closest?.('#evolutionView [data-evo-search]');if(!input)return;
  evo.filter.q=input.value;evoUpdateIssueList(true);
});
document.addEventListener('change',e=>{
  if(e.target.matches('#evoWorkspaceTasks [data-evo-task-filter]')){
    evo.list[e.target.dataset.evoTaskFilter]=e.target.value;evo.list.page=0;evoUpdateHomeResults();return;
  }
  if(e.target.matches('#evoDetailPage [data-evo-evidence-node]')&&evo.modal?.evidenceData){evo.modal.evidenceNode=e.target.value;evoRenderEvidence(evo.modal,evo.modal.evidenceData);$('[data-evo-evidence-node]')?.focus({preventScroll:true});return}
  if(e.target.matches('#evolutionView [data-evo-change-status]')){evo.changes.status=e.target.value;evoUpdateChanges(true);return}
  if(e.target.matches('#evolutionView [data-evo-kind-select], #evolutionView [data-evo-sort], #evolutionView [data-evo-days]')){
    evo.filter[e.target.hasAttribute('data-evo-sort')?'sort':e.target.hasAttribute('data-evo-days')?'days':'kind']=e.target.value;
    evoUpdateIssueList(true);
  }
  if(e.target.matches('#evolutionView [data-evo-select]')){
    const key=e.target.dataset.evoSelect;
    if(e.target.checked)evo.selected.add(key);else evo.selected.delete(key);
    evoUpdateIssueList();$(`[data-evo-select="${CSS.escape(key)}"]`)?.focus({preventScroll:true});
  }
  if(e.target.matches('#evolutionView [data-evo-select-page]')){
    const checked=e.target.checked;
    evoFilteredIssues().slice(evo.page*10,(evo.page+1)*10).forEach(r=>{if(checked)evo.selected.add(evoIssueKey(r));else evo.selected.delete(evoIssueKey(r))});
    evoUpdateIssueList();$('#evoIssueList [data-evo-select-page]')?.focus({preventScroll:true});
  }
  if(e.target.matches('#evoDetailPage [data-evo-record-status]')&&evo.modal){evo.modal.status=e.target.value;evo.modal.page=0;evoRenderFindingRuns()}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&e.target.closest?.('.evo-row-menu[open]')){const menu=e.target.closest('.evo-row-menu');menu.open=false;menu.querySelector('summary').focus();e.preventDefault();return}
  const tab=e.target.closest?.('.evo-tabs [role="tab"]');
  if(tab&&['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){
    const tabs=[...tab.parentElement.querySelectorAll('[role="tab"]')],i=tabs.indexOf(tab);
    const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
    e.preventDefault();tabs[next].click();return;
  }
},true);
(()=>{
  const view=document.getElementById('evolutionView');
  if(view)new MutationObserver(()=>{if(!view.classList.contains('active')){clearTimeout(evo.poll);evoCloseFinding(false);if(evoDrawerOwned())evoDrawerClose()}}).observe(view,{attributes:true,attributeFilter:['class']});
  const drawer=document.getElementById('kbDrawer');
  if(drawer)new MutationObserver(()=>{if(!drawer.classList.contains('open')&&drawer.classList.contains('evo-owned'))drawer.classList.remove('evo-owned','evo-wide')}).observe(drawer,{attributes:true,attributeFilter:['class']});
})();
