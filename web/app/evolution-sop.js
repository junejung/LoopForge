// Per-LOOP RSI workbench: the home page lists each LOOP's status, priorities, core metrics and switch; the detail page shows core metrics, version and canary trends, this round's changes and problems.
// Visual tokens and icons follow Harness UI (MIT); see harness-ui-LICENSE.txt.

const EVO_SOP_PREFS = [
  { key: 'tokens', label: lfT('减少 Token', 'Reduce tokens'), short: lfT('省 Token', 'Fewer tokens'), desc: lfT('压缩冗余上下文、重复调研与无效输出', 'Trim redundant context, repeated research and unproductive output') },
  { key: 'tools', label: lfT('减少工具调用', 'Reduce tool calls'), short: lfT('省工具', 'Fewer tool calls'), desc: lfT('减少同一工具高频重复调用与报错重试', 'Cut frequent repeat calls to the same tool and retries after errors') },
  { key: 'duration', label: lfT('缩短执行耗时', 'Shorten run time'), short: lfT('提速度', 'Faster'), desc: lfT('减少节点串行返工与等待耗时', 'Cut serial rework and waiting time between steps') },
  { key: 'clean', label: lfT('提高一次成功率', 'Improve first-pass success'), short: lfT('一次成功', 'First-pass success'), desc: lfT('降低失败与打回返工，提升一次通过率', 'Reduce failures and send-backs to raise the first-pass rate') },
];
const EVO_SOP_PREF_MAP = Object.fromEntries(EVO_SOP_PREFS.map(p => [p.key, p]));
// A preference's label, short name or description in the page language. Composite
// strings (priority chains, aria-labels) are built from these, so they never
// reach the fragment translator half Chinese.
function evoSOPPrefText(key, field = 'label') {
  const p = EVO_SOP_PREF_MAP[key];
  return p ? p[field] : key;
}
const EVO_SOP_PREF_PRESETS = [
  { id: 'cost', label: lfT('省成本', 'Save cost'), prefs: ['tokens', 'tools'] },
  { id: 'speed', label: lfT('提速度', 'Speed up'), prefs: ['duration', 'tools'] },
  { id: 'quality', label: lfT('求稳定', 'Stability'), prefs: ['clean', 'tokens'] },
];
const EVO_SOP_BATCH_PRESETS = [5, 10, 15, 20, 30];
const EVO_SOP_STAGES = {
  monitor: [lfT('监测中', 'Monitoring'), ''],
  optimize: [lfT('优化中', 'Optimizing'), 'warn'],
  gray: [lfT('灰度中', 'Canary'), 'ok'],
  sleeping: [lfT('休眠中', 'Sleeping'), 'warn'],
};
const EVO_SOP_METRICS = [
  { key: 'score', label: lfT('LOOP 评分', 'LOOP score'), higherBetter: true, format: v => v == null ? '—' : `${Math.round(v)}`, unit: lfT('分', 'pts') },
  { key: 'tokens', label: lfT('平均 Token', 'Avg tokens'), higherBetter: false, format: v => evoSOPFormatTokens(v), unit: '' },
  { key: 'tools', label: lfT('平均工具调用', 'Avg tool calls'), higherBetter: false, format: v => v == null ? '—' : `${evoSOPNum(v, 1)}`, unit: lfT('次', 'calls') },
  { key: 'duration', label: lfT('平均执行耗时', 'Avg run time'), higherBetter: false, format: v => evoSOPFormatSec(v), unit: '' },
  { key: 'clean', label: lfT('一次成功率', 'First-pass success rate'), higherBetter: true, format: v => v == null ? '—' : `${Math.round(Number(v) * 100)}%`, unit: '' },
];

const evoSOPState = {
  filter: 'all',
  q: '',
  mode: 'sop', // 'sop' | 'assets'
  view: null,  // { workflowId, tab, scope, metric, fileIndex, diffMode, detail, loading, error, expandedGray, traceOpen, seq }
  prefTarget: null,
  assertTarget: null, // { workflowId, assertions: [], candidates: [], prompt: '', busy: false, saving: false, error: '' }
  busyIds: new Set(),
};

function evoSOPNum(v, d = 1) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return Number.isInteger(n) ? String(n) : n.toFixed(d);
}

function evoSOPFormatTokens(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1000000) return `${(n / 1000000).toFixed(2)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

// Budget usage is a count, so nothing used yet reads 0 rather than "no data".
function evoSOPFormatUsedTokens(v) {
  const text = evoSOPFormatTokens(v);
  return text === '—' ? '0' : text;
}

function evoSOPFormatSec(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 60) {
    const m = Math.floor(n / 60);
    const s = Math.round(n % 60);
    return s ? `${m}m ${s}s` : `${m}m`;
  }
  return `${evoSOPNum(n, 1)}s`;
}

function evoSOPMetricValue(metrics, key) {
  if (!metrics || !(metrics.runs > 0)) return null;
  switch (key) {
    case 'score': return metrics.score != null ? Number(metrics.score) : null;
    case 'tokens': return metrics.avgTokens > 0 ? Number(metrics.avgTokens) : null;
    case 'tools': return Number.isFinite(metrics.avgTools) ? Number(metrics.avgTools) : null;
    case 'duration': return metrics.avgDuration > 0 ? Number(metrics.avgDuration) : null;
    case 'clean': return Number.isFinite(metrics.cleanRate) ? Number(metrics.cleanRate) : null;
    default: return null;
  }
}

function evoSOPDeltaHTML(cur, prev, higherBetter, formatFn) {
  if (cur == null || prev == null || prev === 0) return '';
  const diff = cur - prev;
  if (Math.abs(diff) < 1e-6) return `<span class="evo-sop-delta flat">${lfT('持平', 'Flat')}</span>`;
  const improved = higherBetter ? diff > 0 : diff < 0;
  const pct = Math.round(Math.abs(diff / prev) * 100);
  const arrow = diff > 0 ? '↑' : '↓';
  const text = formatFn ? formatFn(diff, pct) : `${arrow}${pct}%`;
  return `<span class="evo-sop-delta ${improved ? 'good' : 'bad'}">${escapeHTML(text)}</span>`;
}

function evoSOPNormalizePrefs(prefs) {
  const seen = new Set();
  const out = [];
  for (const raw of (Array.isArray(prefs) ? prefs : [])) {
    const k = String(raw || '').trim().toLowerCase();
    if (!EVO_SOP_PREF_MAP[k] || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
  }
  return out.length ? out : ['tokens'];
}

function evoSOPPrefsText(prefs) {
  const list = evoSOPNormalizePrefs(prefs).map(k => evoSOPPrefText(k, 'short'));
  if (list.length <= 2) return list.join(' › ');
  return `${list[0]} › ${list[1]} +${list.length - 2}`;
}

function evoSOPPrefsTitle(prefs) {
  return evoSOPNormalizePrefs(prefs).map((k, idx) => `P${idx + 1} ${evoSOPPrefText(k)}`).join(' > ');
}

function evoSOPStageBadge(stage) {
  const [label, tone] = EVO_SOP_STAGES[stage] || [lfT('监测中', 'Monitoring'), ''];
  return kbBadge(escapeHTML(label), tone);
}

function evoSOPIsEnabledView() {
  return Array.isArray(evo.overview?.sops) && evoSOPState.mode !== 'assets';
}

// ---------- Home (per LOOP) ----------

function evoSOPBudgetButtonHTML() {
  const b = evo.overview?.budget || {};
  const hasLimit = (Number(b.dailyTokenLimit) || 0) > 0 || (Number(b.monthlyTokenLimit) || 0) > 0;
  let label = lfT('Token 预算', 'Token budget');
  if (b.exceeded) {
    label = lfT('预算已达上限', 'Budget limit reached');
  } else if (b.dailyTokenLimit > 0) {
    const used = `${evoSOPFormatUsedTokens(b.dailyUsedTokens)}/${evoSOPFormatTokens(b.dailyTokenLimit)}`;
    label = lfT(`日预算 ${used}`, `Daily budget ${used}`);
  } else if (b.monthlyTokenLimit > 0) {
    const used = `${evoSOPFormatUsedTokens(b.monthlyUsedTokens)}/${evoSOPFormatTokens(b.monthlyTokenLimit)}`;
    label = lfT(`月预算 ${used}`, `Monthly budget ${used}`);
  }
  const unlimited = lfT('不限', 'unlimited');
  const day = `${evoSOPFormatUsedTokens(b.dailyUsedTokens)} / ${b.dailyTokenLimit > 0 ? evoSOPFormatTokens(b.dailyTokenLimit) : unlimited}`;
  const month = `${evoSOPFormatUsedTokens(b.monthlyUsedTokens)} / ${b.monthlyTokenLimit > 0 ? evoSOPFormatTokens(b.monthlyTokenLimit) : unlimited}`;
  const title = hasLimit
    ? lfT(`今日 ${day}；本月 ${month}`, `Today ${day}; this month ${month}`)
    : lfT('设置项目每日和每月 RSI Token 预算（自动触发前预检）', `Set the project's daily and monthly RSI token budget (checked before each automatic trigger)`);
  return `<button type="button" class="kb-btn ${b.exceeded ? 'warn' : 'quiet'} small" data-evo-budget-open title="${escapeHTML(title)}">${escapeHTML(label)}</button>`;
}

function evoSOPBudgetBannerHTML() {
  const b = evo.overview?.budget;
  if (!b?.exceeded) return '';
  return `<div class="evo-sop-callout is-warn" role="status">
    <div><strong>${lfT('已暂停后台自动进化', 'Background auto-evolve paused')}</strong><p>${escapeHTML(b.reason || lfT('项目 RSI Token 预算已用尽', `The project's RSI token budget is used up`))}${lfT('，可调高预算或等待下个周期自动恢复。', '. Raise the budget or wait for the next period to resume automatically.')}</p></div>
    <div class="evo-sop-callout-actions"><button type="button" class="kb-btn small" data-evo-budget-open>${lfT('调整预算', 'Adjust budget')}</button></div>
  </div>`;
}

function evoSOPAutoGuardNoticeHTML() {
  if (!evo.overview?.autoEnabled) return '';
  const missing = (evo.overview?.sops || []).filter(s => s.enabled && !s.autoReleaseAllowed && !(Number(s.assertionCount) > 0));
  if (!missing.length) return '';
  return `<div class="evo-sop-callout is-muted" role="status">
    <div><strong>${lfT(`${missing.length} 条已开启进化的 LOOP 未配置结果验收`, `${missing.length} auto-evolving LOOP${missing.length === 1 ? ' has' : 's have'} no result checks`)}</strong><p>${lfT('按安全策略已降为仅人工确认发布；进入对应 LOOP 详情点「结果验收」用一句话配置即可解锁自动发布。', 'The safety policy limits them to manual publishing. Open the LOOP details and click "Result checks" to set one up in a sentence and unlock auto-publish.')}</p></div>
  </div>`;
}

function evoSOPBudgetDialogHTML() {
  return `<dialog id="evoBudgetDialog" class="evo-sop-dialog" aria-labelledby="evoBudgetTitle">
    <form method="dialog" id="evoBudgetForm" class="evo-sop-dialog-card">
      <header class="evo-sop-dialog-head">
        <div class="evo-sop-dialog-title-wrap">
          <h2 id="evoBudgetTitle">${lfT('项目 RSI Token 预算', 'Project RSI token budget')}</h2>
          <p>${lfT('自动批次优化、自动轨迹检测与自动反思修正触发前均会预检预算；填 0 表示不限制。', 'The budget is checked before automatic batch optimization, trace detection and reflection rounds start. 0 means no limit.')}</p>
        </div>
        <button type="button" class="evo-sop-dialog-close" data-evo-budget-close aria-label="${lfT('关闭弹窗', 'Close dialog')}">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
        </button>
      </header>
      <div class="evo-sop-batch-editor">
        <label for="evoBudgetDaily">${lfT('每日 Token 上限', 'Daily token limit')}</label>
        <div class="evo-sop-batch-custom-row">
          <input id="evoBudgetDaily" type="number" class="kb-input" min="0" step="1" value="0" aria-label="${lfT('每日 Token 上限', 'Daily token limit')}">
          <span id="evoBudgetDailyUsed">${lfT('今日已用 0', 'Used today: 0')}</span>
        </div>
      </div>
      <div class="evo-sop-batch-editor">
        <label for="evoBudgetMonthly">${lfT('每月 Token 上限', 'Monthly token limit')}</label>
        <div class="evo-sop-batch-custom-row">
          <input id="evoBudgetMonthly" type="number" class="kb-input" min="0" step="1" value="0" aria-label="${lfT('每月 Token 上限', 'Monthly token limit')}">
          <span id="evoBudgetMonthlyUsed">${lfT('本月已用 0', 'Used this month: 0')}</span>
        </div>
      </div>
      <footer class="evo-sop-dialog-foot">
        <button type="button" class="kb-btn quiet" data-evo-budget-close>${lfT('取消', 'Cancel')}</button>
        <button type="submit" class="kb-btn primary" id="evoBudgetSave">${lfT('保存预算', 'Save budget')}</button>
      </footer>
    </form>
  </dialog>`;
}

function evoSOPOpenBudgetDialog() {
  const dlg = $('#evoBudgetDialog');
  if (!dlg) return;
  const b = evo.overview?.budget || {};
  $('#evoBudgetDaily').value = String(Number(b.dailyTokenLimit) || 0);
  $('#evoBudgetMonthly').value = String(Number(b.monthlyTokenLimit) || 0);
  const dailyUsed = evoSOPFormatUsedTokens(b.dailyUsedTokens);
  const monthlyUsed = evoSOPFormatUsedTokens(b.monthlyUsedTokens);
  $('#evoBudgetDailyUsed').textContent = lfT(`今日已用 ${dailyUsed}`, `Used today: ${dailyUsed}`);
  $('#evoBudgetMonthlyUsed').textContent = lfT(`本月已用 ${monthlyUsed}`, `Used this month: ${monthlyUsed}`);
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
}

async function evoSOPSaveBudget(daily, monthly, btn) {
  const pid = evoProjectId();
  if (!pid) return null;
  if (btn) btn.disabled = true;
  try {
    const saved = await api(`/api/evolution/budget?projectId=${encodeURIComponent(pid)}`, {
      method: 'PUT',
      body: JSON.stringify({ projectId: pid, dailyTokenLimit: daily, monthlyTokenLimit: monthly }),
    });
    if (evo.overview && pid === evoProjectId()) {
      evo.overview.budget = saved;
      evoRender();
    }
    toast(lfT('项目 RSI 预算已更新', 'Project RSI budget updated'), 'ok');
    return saved;
  } catch (err) {
    toast(err.message, 'err');
    return null;
  } finally {
    if (btn?.isConnected) btn.disabled = false;
  }
}

async function evoSOPWake(workflowId, btn) {
  const pid = evoProjectId();
  if (!pid || !workflowId || evoSOPState.busyIds.has(workflowId)) return null;
  evoSOPState.busyIds.add(workflowId);
  if (btn) btn.disabled = true;
  try {
    const saved = await api(`/api/evolution/sops/${encodeURIComponent(workflowId)}/wake`, {
      method: 'POST',
      body: JSON.stringify({ projectId: pid }),
    });
    evoSOPState.busyIds.delete(workflowId);
    if (pid === evoProjectId()) {
      if (evoSOPState.view?.workflowId === workflowId) {
        await evoSOPLoadDetail(evoSOPState.view);
      } else if (typeof evoLoad === 'function') {
        await evoLoad(pid);
      }
    }
    toast(lfT('已重新开启自动进化并重置休眠计数', 'Auto-evolve is back on and the sleep counter is reset'), 'ok');
    return saved;
  } catch (err) {
    evoSOPState.busyIds.delete(workflowId);
    toast(err.message, 'err');
    return null;
  } finally {
    evoSOPState.busyIds.delete(workflowId);
    if (btn?.isConnected) btn.disabled = false;
  }
}

function evoSOPHomeHTML() {
  const sops = evo.overview?.sops || [];
  const counts = {
    all: sops.length,
    monitor: sops.filter(s => s.stage === 'monitor').length,
    optimize: sops.filter(s => s.stage === 'optimize').length,
    gray: sops.filter(s => s.stage === 'gray').length,
    sleeping: sops.filter(s => s.stage === 'sleeping').length,
  };

  const filters = [
    ['all', lfT('全部', 'All'), counts.all],
    ['monitor', lfT('监测中', 'Monitoring'), counts.monitor],
    ['optimize', lfT('优化中', 'Optimizing'), counts.optimize],
    ['gray', lfT('灰度中', 'Canary'), counts.gray],
    ['sleeping', lfT('休眠中', 'Sleeping'), counts.sleeping],
  ];

  return `<div class="evo-sop-home">
    ${evoHomeStatusHTML()}
    ${evoSOPBudgetBannerHTML()}
    ${evoSOPAutoGuardNoticeHTML()}
    <section class="evo-sop-panel" aria-label="${lfT('LOOP 进化列表', 'LOOP evolution list')}">
      <div class="evo-sop-toolbar">
        <div class="evo-sop-filters" role="group" aria-label="${lfT('按 LOOP 状态筛选', 'Filter LOOPs by status')}">
          ${filters.map(([k, label, n]) => `<button type="button" class="evo-sop-filter-btn" data-evo-sop-filter="${k}" aria-pressed="${evoSOPState.filter === k}">${label}<span>${n}</span></button>`).join('')}
        </div>
        <div class="evo-sop-toolbar-right">
          ${evoSOPBudgetButtonHTML()}
          <label class="evo-home-search">
            ${evoReviewIcon('search')}
            <input class="kb-input" type="search" data-evo-sop-search data-evo-key="sop-search" aria-label="${lfT('搜索 LOOP', 'Search LOOPs')}" placeholder="${lfT('搜索 LOOP 名称或说明', 'Search LOOP names or descriptions')}" value="${escapeHTML(evoSOPState.q)}">
          </label>
        </div>
      </div>
      <div id="evoSopListHost">${evoSOPListHTML(sops)}</div>
    </section>
    ${evoSOPPrefDialogHTML()}
    ${evoSOPBudgetDialogHTML()}
  </div>`;
}

function evoSOPListHTML(sops) {
  const q = evoSOPState.q.trim().toLowerCase();
  const filtered = sops.filter(s =>
    (evoSOPState.filter === 'all' || s.stage === evoSOPState.filter) &&
    (!q || [s.workflowName, s.workflowId, s.description, s.lastRunNote].some(v => String(v || '').toLowerCase().includes(q)))
  );
  if (!sops.length) {
    return `<section class="evo-home-empty" aria-labelledby="evoSopEmptyTitle">
      <div class="evo-home-empty-mark">${evoReviewIcon('workflow')}</div>
      <h2 id="evoSopEmptyTitle">${lfT('当前项目暂无 LOOP', 'No LOOPs in this project yet')}</h2>
      <p>${lfT('创建并运行 LOOP 后，这里会按 LOOP 持续统计核心消耗与评分，并按偏好自动沉淀优化建议。', 'Once you create and run a LOOP, this page tracks its core consumption and score and builds optimization suggestions around your priorities.')}</p>
      <div class="evo-home-empty-actions">${evoHomeButton(`${evoReviewIcon('play')}${lfT('查看运行', 'View runs')}`, 'data-evo-home-runs')}</div>
    </section>`;
  }
  if (!filtered.length) {
    return `<div class="evo-home-filter-empty">${lfT('暂无匹配的 LOOP', 'No matching LOOPs')} ${evoHomeButton(lfT('清除筛选', 'Clear filters'), 'data-evo-sop-reset')}</div>`;
  }
  const head = `<div class="evo-sop-columns" aria-hidden="true">
    <span>${lfT('LOOP 与最近分析', 'LOOP and latest analysis')}</span>
    <span>${lfT('优化偏好 · 周期', 'Priorities · cycle')}</span>
    <span>${lfT('近批指标（Token / 工具 / 评分）', 'Recent batch metrics (tokens / tools / score)')}</span>
    <span>${lfT('状态', 'Status')}</span>
    <span>${lfT('自动进化', 'Auto-evolve')}</span>
    <span></span>
  </div>`;
  const rows = filtered.map(evoSOPRowHTML).join('');
  return `${head}<div class="evo-sop-rows">${rows}</div>`;
}

function evoSOPRowHTML(s) {
  const m = s.latestMetrics || {};
  const busy = evoSOPState.busyIds.has(s.workflowId) ? ' disabled' : '';
  const score = m.score != null ? lfT(`${m.score} 分`, `${m.score} pts`) : '—';
  const metricsHTML = m.runs > 0
    ? `<span class="evo-sop-cell-metrics"><b>${escapeHTML(evoSOPFormatTokens(m.avgTokens))}</b><small>Token</small><i>·</i><b>${escapeHTML(evoSOPNum(m.avgTools, 1))}</b><small>${lfT('工具', 'tools')}</small><i>·</i><b class="is-score">${escapeHTML(score)}</b></span>`
    : `<span class="evo-muted">${lfT('暂无运行数据', 'No run data yet')}</span>`;
  return `<div class="evo-sop-row${s.enabled ? '' : ' is-paused'}" data-evo-sop-row="${escapeHTML(s.workflowId)}">
    <button type="button" class="evo-sop-row-main" data-evo-sop-open="${escapeHTML(s.workflowId)}" data-evo-key="sop:${escapeHTML(s.workflowId)}">
      <span class="evo-sop-row-title">
        <b data-i18n-data>${escapeHTML(s.workflowName || s.workflowId)}</b>
        <span class="evo-sop-ver mono">${escapeHTML(s.currentVersion || 'v1')}</span>
        ${!s.enabled ? `<span class="evo-sop-paused-tag">${lfT('已暂停', 'Paused')}</span>` : ''}
      </span>
      <span class="evo-sop-row-note">${escapeHTML(s.lastRunNote || lfT('暂无运行记录', 'No runs yet'))}</span>
    </button>
    <div class="evo-sop-row-pref">
      <button type="button" class="evo-sop-pref-trigger" data-evo-sop-pref-open="${escapeHTML(s.workflowId)}" title="${escapeHTML(lfT(`点击调整优化优先级、汇总周期与分析模型（当前：${evoSOPPrefsTitle(s.preferences)}）`, `Adjust optimization priorities, batch size and analysis model (current: ${evoSOPPrefsTitle(s.preferences)})`))}"${busy}>
        <span class="evo-sop-pref-pills">${escapeHTML(evoSOPPrefsText(s.preferences))}</span>
        <small>${lfT(`每 ${Number(s.batchSize) || 10} 次`, `every ${Number(s.batchSize) || 10} runs`)}</small>
      </button>
    </div>
    <div class="evo-sop-row-metrics">${metricsHTML}</div>
    <div class="evo-sop-row-stage">${evoSOPStageBadge(s.stage)}</div>
    <div class="evo-sop-row-switch">
      <input type="checkbox" role="switch" class="hui-switch" data-evo-sop-toggle="${escapeHTML(s.workflowId)}" aria-label="${escapeHTML(lfT(`开启或关闭 ${s.workflowName || s.workflowId} 自动进化`, `Turn auto-evolve on or off for ${s.workflowName || s.workflowId}`))}"${s.enabled ? ' checked' : ''}${busy}>
    </div>
    <button type="button" class="evo-sop-row-go" data-evo-sop-open="${escapeHTML(s.workflowId)}" aria-label="${escapeHTML(lfT(`查看 ${s.workflowName || s.workflowId} 详情`, `View ${s.workflowName || s.workflowId} details`))}">${evoIcon('chevron')}</button>
  </div>`;
}

function evoSOPUpdateList() {
  const host = $('#evoSopListHost');
  if (!host) return;
  const sops = evo.overview?.sops || [];
  const counts = {
    all: sops.length,
    monitor: sops.filter(s => s.stage === 'monitor').length,
    optimize: sops.filter(s => s.stage === 'optimize').length,
    gray: sops.filter(s => s.stage === 'gray').length,
    sleeping: sops.filter(s => s.stage === 'sleeping').length,
  };
  host.innerHTML = evoSOPListHTML(sops);
  $$('[data-evo-sop-filter]').forEach(btn => {
    const key = btn.dataset.evoSopFilter;
    btn.setAttribute('aria-pressed', String(key === evoSOPState.filter));
    const badge = btn.querySelector('span');
    if (badge && Object.prototype.hasOwnProperty.call(counts, key)) badge.textContent = String(counts[key]);
  });
  window.AgentFlowHarnessIcons?.hydrate(host);
}

// ---------- Priorities, cycle and dedicated model dialog ----------

function evoSOPPrefDialogHTML() {
  return `<dialog id="evoSopPrefDialog" class="evo-sop-dialog" aria-labelledby="evoSopPrefTitle">
    <form method="dialog" id="evoSopPrefForm" class="evo-sop-dialog-card">
      <header class="evo-sop-dialog-head">
        <div class="evo-sop-dialog-title-wrap">
          <h2 id="evoSopPrefTitle">${lfT('进化偏好与优先级', 'Evolution priorities')}</h2>
          <p id="evoSopPrefSub">${lfT('按优先级从高到低生效：冲突时优先保障 P1 主目标，支持拖拽或点 ↑↓ 调序。', 'Applied from highest to lowest priority: on conflict, P1 wins. Drag or use ↑↓ to reorder.')}</p>
        </div>
        <button type="button" class="evo-sop-dialog-close" data-evo-sop-pref-close aria-label="${lfT('关闭弹窗', 'Close dialog')}">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
        </button>
      </header>
      <div class="evo-sop-pref-presets-row">
        <span class="evo-sop-pref-presets-label">${lfT('快捷预设', 'Presets')}</span>
        <div class="evo-sop-pref-presets" id="evoSopPrefPresets" role="group" aria-label="${lfT('优化优先级预设', 'Optimization priority presets')}"></div>
      </div>
      <div class="evo-sop-pref-list" id="evoSopPrefOptions"></div>
      <div class="evo-sop-batch-editor">
        <label for="evoSopBatchCustom">${lfT('每轮汇总运行次数', 'Runs per round')}</label>
        <div class="evo-sop-batch-presets" id="evoSopBatchPresets"></div>
        <div class="evo-sop-batch-custom-row">
          <input id="evoSopBatchCustom" type="number" class="kb-input" min="1" max="100" step="1" value="10" aria-label="${lfT('自定义每轮运行次数', 'Custom runs per round')}">
          <span>${lfT('次运行后汇总数据并触发优化判断（1–100）', 'runs, then summarize and decide whether to optimize (1–100)')}</span>
        </div>
      </div>
      <div class="evo-sop-batch-editor">
        <div class="evo-sop-model-head">
          <label>${lfT('分析与优化模型', 'Analysis and optimization model')}</label>
          <div class="evo-sop-seg" role="group" aria-label="${lfT('模型选择方式', 'Model selection')}">
            <button type="button" data-evo-sop-model-mode="default" aria-pressed="true">${lfT('跟随默认', 'Use default')}</button>
            <button type="button" data-evo-sop-model-mode="custom" aria-pressed="false">${lfT('单独指定', 'Custom')}</button>
          </div>
        </div>
        <p class="evo-sop-model-hint" id="evoSopModelDefaultHint">${lfT('使用项目/个人默认模型进行分析与优化。', 'Uses the project or personal default model for analysis and optimization.')}</p>
        <div id="evoSopModelPickerHost" class="evo-sop-model-picker" hidden></div>
      </div>
      <footer class="evo-sop-dialog-foot">
        <button type="button" class="kb-btn quiet" data-evo-sop-pref-close>${lfT('取消', 'Cancel')}</button>
        <button type="submit" class="kb-btn primary" id="evoSopPrefSave">${lfT('保存设置', 'Save settings')}</button>
      </footer>
    </form>
  </dialog>`;
}

function evoSOPPrefPresetMatches(presetPrefs, currentPrefs) {
  if (!Array.isArray(currentPrefs) || presetPrefs.length !== currentPrefs.length) return false;
  return presetPrefs.every((k, idx) => currentPrefs[idx] === k);
}

function evoSOPRenderPrefOptions() {
  const target = evoSOPState.prefTarget;
  const opts = $('#evoSopPrefOptions');
  if (!target || !opts) return;
  const selected = (target.preferences || []).filter(k => !!EVO_SOP_PREF_MAP[k]);
  const selectedSet = new Set(selected);
  const unselected = EVO_SOP_PREFS.filter(p => !selectedSet.has(p.key));

  const presetsHost = $('#evoSopPrefPresets');
  if (presetsHost) {
    presetsHost.innerHTML = EVO_SOP_PREF_PRESETS.map(pr => {
      const active = evoSOPPrefPresetMatches(pr.prefs, selected);
      const chain = pr.prefs.map(k => evoSOPPrefText(k, 'short')).join(' › ');
      return `<button type="button" class="evo-sop-pref-preset" data-evo-sop-pref-preset="${pr.id}" aria-pressed="${active}" title="${escapeHTML(chain)}">${escapeHTML(pr.label)} <small>${escapeHTML(chain)}</small></button>`;
    }).join('');
  }

  const selectedHTML = selected.length
    ? selected.map((key, idx) => {
        const p = EVO_SOP_PREF_MAP[key];
        const isP1 = idx === 0;
        return `<div class="evo-sop-pref-option is-checked${isP1 ? ' is-p1' : ''}" data-pref-key="${p.key}" draggable="true">
          <span class="evo-sop-pref-grip" title="${lfT('拖拽调整优先级', 'Drag to reorder')}" aria-hidden="true">⋮⋮</span>
          <label class="evo-sop-pref-check">
            <input type="checkbox" value="${p.key}" checked>
            <span class="evo-sop-rank${isP1 ? ' is-p1' : ''}">${isP1 ? lfT('P1 主目标', 'P1 main goal') : `P${idx + 1}`}</span>
            <span class="evo-sop-pref-copy"><b>${escapeHTML(evoSOPPrefText(p.key))}</b><small>${escapeHTML(evoSOPPrefText(p.key, 'desc'))}</small></span>
          </label>
          <span class="evo-sop-pref-order">
            <button type="button" class="evo-sop-order-btn" data-evo-sop-pref-move="up" data-pref-key="${p.key}" title="${lfT('上移优先级', 'Move up')}" aria-label="${escapeHTML(lfT(`提高 ${p.label} 优先级`, `Raise the priority of ${p.label}`))}"${idx === 0 ? ' disabled' : ''}>↑</button>
            <button type="button" class="evo-sop-order-btn" data-evo-sop-pref-move="down" data-pref-key="${p.key}" title="${lfT('下移优先级', 'Move down')}" aria-label="${escapeHTML(lfT(`降低 ${p.label} 优先级`, `Lower the priority of ${p.label}`))}"${idx === selected.length - 1 ? ' disabled' : ''}>↓</button>
          </span>
        </div>`;
      }).join('')
    : `<div class="evo-sop-pref-empty">${lfT('请至少勾选一项作为 P1 主目标', 'Select at least one as the P1 main goal')}</div>`;

  const unselectedHTML = unselected.length
    ? `<div class="evo-sop-pref-divider">${lfT('未启用（勾选后追加为下一优先级）', 'Not enabled (check to add as the next priority)')}</div>${unselected.map(p => `<div class="evo-sop-pref-option is-unselected" data-pref-key="${p.key}">
        <label class="evo-sop-pref-check">
          <input type="checkbox" value="${p.key}">
          <span class="evo-sop-pref-copy"><b>${escapeHTML(evoSOPPrefText(p.key))}</b><small>${escapeHTML(evoSOPPrefText(p.key, 'desc'))}</small></span>
        </label>
      </div>`).join('')}`
    : '';

  opts.innerHTML = selectedHTML + unselectedHTML;
}

function evoSOPPrefToggle(key, checked) {
  const target = evoSOPState.prefTarget;
  if (!target || !EVO_SOP_PREF_MAP[key]) return;
  const list = (target.preferences || []).filter(k => k !== key && !!EVO_SOP_PREF_MAP[k]);
  if (checked) list.push(key);
  target.preferences = list;
  evoSOPRenderPrefOptions();
}

function evoSOPPrefMove(key, delta) {
  const target = evoSOPState.prefTarget;
  if (!target) return;
  const list = [...(target.preferences || [])];
  const idx = list.indexOf(key);
  const next = idx + delta;
  if (idx < 0 || next < 0 || next >= list.length) return;
  [list[idx], list[next]] = [list[next], list[idx]];
  target.preferences = list;
  evoSOPRenderPrefOptions();
}

function evoSOPPrefReorder(fromKey, toKey) {
  const target = evoSOPState.prefTarget;
  if (!target || !fromKey || !toKey || fromKey === toKey) return;
  const list = [...(target.preferences || [])];
  const fromIdx = list.indexOf(fromKey);
  const toIdx = list.indexOf(toKey);
  if (fromIdx < 0 || toIdx < 0) return;
  list.splice(fromIdx, 1);
  list.splice(toIdx, 0, fromKey);
  target.preferences = list;
  evoSOPRenderPrefOptions();
}

function evoSOPPrefApplyPreset(presetId) {
  const target = evoSOPState.prefTarget;
  const preset = EVO_SOP_PREF_PRESETS.find(p => p.id === presetId);
  if (!target || !preset) return;
  target.preferences = [...preset.prefs];
  evoSOPRenderPrefOptions();
}

function evoSOPSyncPrefModelUI(mode, savedModel = '') {
  const custom = mode === 'custom';
  if (evoSOPState.prefTarget) evoSOPState.prefTarget.modelMode = custom ? 'custom' : 'default';
  $$('[data-evo-sop-model-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.evoSopModelMode === (custom ? 'custom' : 'default'))));
  const hint = $('#evoSopModelDefaultHint');
  const host = $('#evoSopModelPickerHost');
  if (hint) hint.hidden = custom;
  if (!host) return;
  host.hidden = !custom;
  if (!custom) return;

  if (!host.dataset.bound) {
    host.dataset.bound = '1';
    if (window.AgentFlowAssistantModels?.featurePickerHTML && window.AgentFlowAssistantModels?.bindFeaturePicker) {
      host.innerHTML = window.AgentFlowAssistantModels.featurePickerHTML('sopModel');
      host.modelPickerReady = null;
      window.AgentFlowAssistantModels.bindFeaturePicker(host, {
        model: savedModel || '',
        keepSaved: true,
        onChange: id => {
          if (evoSOPState.prefTarget) evoSOPState.prefTarget.model = id || '';
        },
      });
    } else {
      host.innerHTML = `<input type="text" class="kb-input" data-feature-model name="sopModel" placeholder="${lfT('输入模型 ID，如 claude-sonnet-4', 'Enter a model ID, e.g. claude-sonnet-4')}" value="${escapeHTML(savedModel || '')}">`;
    }
  }
}

function evoSOPOpenPrefDialog(workflowId) {
  const s = evoSOPFindSummary(workflowId);
  const dlg = $('#evoSopPrefDialog');
  if (!s || !dlg) return;
  const projectModel = evo.overview?.sopDetection?.model || '';
  const hasCustomModel = !!s.model && s.model !== projectModel;
  evoSOPState.prefTarget = {
    workflowId: s.workflowId,
    enabled: !!s.enabled,
    preferences: evoSOPNormalizePrefs(s.preferences),
    batchSize: Number(s.batchSize) || 10,
    model: hasCustomModel ? s.model : '',
    modelMode: hasCustomModel ? 'custom' : 'default',
  };
  const name = s.workflowName || s.workflowId;
  $('#evoSopPrefTitle').textContent = lfT(`${name} · 优化优先级`, `${name} · Optimization priorities`);
  $('#evoSopPrefTitle').setAttribute('data-i18n-data', '');
  evoSOPRenderPrefOptions();
  const presets = $('#evoSopBatchPresets');
  presets.innerHTML = EVO_SOP_BATCH_PRESETS.map(n => `<button type="button" class="evo-sop-preset-btn" data-evo-sop-preset="${n}" aria-pressed="${evoSOPState.prefTarget.batchSize === n}">${lfT(`每 ${n} 次`, `every ${n} runs`)}</button>`).join('');
  $('#evoSopBatchCustom').value = String(evoSOPState.prefTarget.batchSize);
  const host = $('#evoSopModelPickerHost');
  if (host) { delete host.dataset.bound; host.modelPickerReady = null; host.innerHTML = ''; }
  const hint = $('#evoSopModelDefaultHint');
  if (hint) hint.textContent = projectModel ? lfT(`跟随默认模型（当前：${projectModel}）。`, `Follows the default model (current: ${projectModel}).`) : lfT('跟随项目/个人默认模型进行分析与优化。', 'Follows the project or personal default model for analysis and optimization.');
  evoSOPSyncPrefModelUI(evoSOPState.prefTarget.modelMode, evoSOPState.prefTarget.model);
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
}

function evoSOPFindSummary(workflowId) {
  if (evoSOPState.view?.detail?.workflowId === workflowId) return evoSOPState.view.detail;
  return (evo.overview?.sops || []).find(x => x.workflowId === workflowId) || null;
}

async function evoSOPSavePolicy(workflowId, patch, control) {
  const pid = evoProjectId();
  if (!pid || evoSOPState.busyIds.has(workflowId)) return null;
  const cur = evoSOPFindSummary(workflowId) || { enabled: true, preferences: ['tokens'], batchSize: 10, model: '' };
  const body = {
    projectId: pid,
    enabled: patch.enabled !== undefined ? !!patch.enabled : !!cur.enabled,
    preferences: patch.preferences !== undefined ? patch.preferences : (cur.preferences || ['tokens']),
    batchSize: patch.batchSize !== undefined ? Number(patch.batchSize) : (Number(cur.batchSize) || 10),
    model: patch.model !== undefined ? patch.model : (cur.model || ''),
  };
  evoSOPState.busyIds.add(workflowId);
  if (control) control.disabled = true;
  try {
    const saved = await api(`/api/evolution/sops/${encodeURIComponent(workflowId)}/policy`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
    evoSOPState.busyIds.delete(workflowId);
    if (pid === evoProjectId()) {
      if (Array.isArray(evo.overview?.sops)) {
        const idx = evo.overview.sops.findIndex(x => x.workflowId === workflowId);
        if (idx >= 0) {
          evo.overview.sops[idx] = {
            ...evo.overview.sops[idx],
            enabled: saved.enabled,
            preferences: saved.preferences,
            batchSize: saved.batchSize,
            model: saved.model,
          };
        }
      }
      if (evoSOPState.view?.workflowId === workflowId) {
        await evoSOPLoadDetail(evoSOPState.view);
      } else {
        evoSOPUpdateList();
      }
    }
    toast(lfT('LOOP 进化配置已更新', 'LOOP evolution settings updated'), 'ok');
    return saved;
  } catch (err) {
    evoSOPState.busyIds.delete(workflowId);
    toast(err.message, 'err');
    if (pid === evoProjectId()) {
      if (evoSOPState.view?.workflowId === workflowId) evoSOPRenderDetail();
      else evoSOPUpdateList();
    }
    return null;
  } finally {
    evoSOPState.busyIds.delete(workflowId);
    if (control?.isConnected) control.disabled = false;
  }
}

// ---------- LOOP detail page ----------

function evoCloseSOP(restore = false) {
  evoSOPState.view = null;
  if (restore && evoActive()) {
    if (history.state?.evolutionFrom === '#/evolution') history.back();
    else history.replaceState(null, '', '#/evolution');
    evoRender();
  }
}

function evoOpenSOP(workflowId, tab = 'trend', scope = 'versions', fromRoute = false) {
  if (!fromRoute) {
    const hash = `#/evolution/sops/${encodeURIComponent(workflowId)}${tab && tab !== 'trend' ? `/${encodeURIComponent(tab)}` : ''}`;
    return evoNavigate(hash);
  }
  evoCloseFinding(false);
  if (evoDrawerOwned()) evoDrawerClose();
  const prev = evoSOPState.view?.workflowId === workflowId ? evoSOPState.view : null;
  const view = {
    workflowId,
    tab: tab === 'change' ? 'change' : 'trend',
    scope: scope === 'gray' ? 'gray' : (prev?.scope || 'versions'),
    metric: prev?.metric || 'score',
    fileIndex: prev?.fileIndex || 0,
    diffMode: prev?.diffMode || 'split',
    expandedGray: prev?.expandedGray || null,
    detail: prev?.detail || null,
    loading: true,
    error: '',
    seq: (prev?.seq || 0) + 1,
  };
  evoSOPState.view = view;
  evoRenderOverviewHeader();
  evoSOPRenderDetail();
  evoSOPLoadDetail(view);
}

async function evoSOPLoadDetail(view) {
  const pid = evoProjectId();
  if (!pid || evoSOPState.view !== view) return;
  const seq = ++view.seq;
  view.loading = true;
  view.error = '';
  try {
    const detail = await api(`/api/evolution/sops/${encodeURIComponent(view.workflowId)}?projectId=${encodeURIComponent(pid)}`, { silent: true });
    if (evoSOPState.view !== view || view.seq !== seq || pid !== evoProjectId()) return;
    view.detail = detail;
    view.loading = false;
    if (detail.stage === 'optimize' || detail.stage === 'gray') view.actionNotice = null;
    if (view.fileIndex >= (detail.changeFiles?.length || 0)) view.fileIndex = 0;
    evoSOPRenderDetail();
  } catch (err) {
    if (evoSOPState.view !== view || view.seq !== seq || pid !== evoProjectId()) return;
    view.loading = false;
    view.error = err.message || lfT('读取 LOOP 详情失败', 'Couldn’t load the LOOP details');
    evoSOPRenderDetail();
  }
}

function evoSOPRenderDetail() {
  const root = $('#evolutionBody');
  const view = evoSOPState.view;
  if (!root || !view) return;
  root.innerHTML = evoSOPDetailHTML(view) + evoSOPPrefDialogHTML() + evoSOPAssertDialogHTML();
  window.AgentFlowHarnessIcons?.hydrate(root);
  if (view.detail && view.tab === 'trend') {
    evoSOPDrawTrendChart(view);
  }
}

// ---------- Result checks (hidden by default; a one-sentence setup dialog opened on demand) ----------

const EVO_SOP_ASSERT_EXAMPLES = [
  { label: lfT('JSON 必填字段', 'Required JSON fields'), text: lfT('必须生成 triage.json 且包含 ticketId、route、reason', 'Must produce triage.json with ticketId, route and reason') },
  { label: lfT('枚举范围', 'Allowed values'), text: lfT('route 只能是 logistics / refund / human', 'route can only be logistics / refund / human') },
  { label: lfT('命令退出码', 'Command exit code'), text: lfT('命令验收退出码必须为 0', 'The check command must exit with 0') },
];

const EVO_SOP_ASSERT_KIND_LABELS = {
  artifact_exists: lfT('文件', 'File'),
  json_valid: 'JSON',
  json_field: lfT('字段', 'Field'),
  output_regex: lfT('内容', 'Content'),
  gate_verdict: lfT('门禁', 'Gate'),
  command_exit: lfT('命令', 'Command'),
};

function evoSOPAssertDialogHTML() {
  return `<dialog id="evoSopAssertDialog" class="evo-sop-dialog evo-sop-assert-dialog" aria-labelledby="evoSopAssertTitle">
    <form method="dialog" id="evoSopAssertForm" class="evo-sop-dialog-card">
      <header class="evo-sop-dialog-head">
        <div class="evo-sop-dialog-title-wrap">
          <h2 id="evoSopAssertTitle">${lfT('结果验收（一句话配置）', 'Result checks (set up in a sentence)')}</h2>
          <p>${lfT('默认可不配；配置后用于硬门槛拦截错误产物，并解锁自动发布。', 'Optional. Once set, they block wrong outputs as a hard gate and unlock auto-publish.')}</p>
        </div>
        <button type="button" class="evo-sop-dialog-close" data-evo-sop-assert-close aria-label="${lfT('关闭弹窗', 'Close dialog')}">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>
        </button>
      </header>
      <div class="evo-sop-assert-gen">
        <div class="evo-sop-assert-gen-row">
          <input id="evoSopAssertPrompt" type="text" class="kb-input" placeholder="${lfT('一句话说明什么算做对，例如：必须生成 triage.json，route 只能是 logistics 或 refund', 'Say in one sentence what counts as correct, e.g. must produce triage.json and route can only be logistics or refund')}" aria-label="${lfT('一句话结果验收描述', 'Result check in one sentence')}">
          <button type="button" class="kb-btn primary small" id="evoSopAssertGenBtn" data-evo-sop-assert-gen>${lfT('生成', 'Generate')}</button>
        </div>
        <div class="evo-sop-assert-chips">
          ${EVO_SOP_ASSERT_EXAMPLES.map(ex => `<button type="button" class="evo-sop-assert-chip" data-evo-sop-assert-example="${escapeHTML(ex.text)}">+ ${escapeHTML(ex.label)}</button>`).join('')}
        </div>
        <div id="evoSopAssertError" class="evo-sop-assert-error" hidden role="alert"></div>
      </div>
      <div id="evoSopAssertCandidates" class="evo-sop-assert-candidates" hidden></div>
      <div class="evo-sop-assert-list-wrap">
        <div class="evo-sop-assert-list-head">
          <span>${lfT('已添加规则', 'Added rules')} <b id="evoSopAssertCount">0</b></span>
          <button type="button" class="evo-sop-link-btn" id="evoSopAssertSuggestBtn" data-evo-sop-assert-suggest>${lfT('从历史产物猜几条', 'Suggest some from past outputs')}</button>
        </div>
        <div id="evoSopAssertList" class="evo-sop-assert-list"></div>
      </div>
      <footer class="evo-sop-dialog-foot evo-sop-assert-foot">
        <span id="evoSopAssertFootStatus" class="evo-sop-assert-status"></span>
        <div class="evo-sop-assert-foot-actions">
          <button type="button" class="kb-btn quiet" data-evo-sop-assert-close>${lfT('取消', 'Cancel')}</button>
          <button type="submit" class="kb-btn primary" id="evoSopAssertSave">${lfT('保存生效', 'Save and apply')}</button>
        </div>
      </footer>
    </form>
  </dialog>`;
}

function evoSOPRenderAssertDialogBody() {
  const t = evoSOPState.assertTarget;
  if (!t) return;
  const errEl = $('#evoSopAssertError');
  if (errEl) {
    errEl.hidden = !t.error;
    errEl.textContent = t.error || '';
  }
  const genBtn = $('#evoSopAssertGenBtn');
  if (genBtn) {
    genBtn.disabled = !!t.busy;
    genBtn.textContent = t.busy ? lfT('生成中…', 'Generating…') : lfT('生成', 'Generate');
  }
  const candEl = $('#evoSopAssertCandidates');
  if (candEl) {
    const cands = t.candidates || [];
    candEl.hidden = !cands.length;
    candEl.innerHTML = cands.map((c, idx) => {
      const a = c.assertion || {};
      const kindLbl = EVO_SOP_ASSERT_KIND_LABELS[a.kind] || a.kind || lfT('规则', 'Rule');
      const tested = Number(c.testedRuns) || 0;
      const passed = Number(c.passedRuns) || 0;
      const btTone = tested === 0 ? '' : (c.allPassed ? 'ok' : 'warn');
      const btText = tested === 0 ? lfT('暂无历史样本', 'No past samples') : lfT(`历史回测 ${passed}/${tested} ${c.allPassed ? '✓' : '⚠'}`, `Backtest ${passed}/${tested} ${c.allPassed ? '✓' : '⚠'}`);
      return `<div class="evo-sop-assert-cand${tested > 0 && !c.allPassed ? ' is-warn' : ''}">
        <div class="evo-sop-assert-cand-top">
          <div class="evo-sop-assert-cand-title">${kbBadge(escapeHTML(kindLbl), 'info')}<b>${escapeHTML(a.name || '')}</b></div>
          ${kbBadge(escapeHTML(btText), btTone)}
        </div>
        <code class="evo-sop-assert-expr">${escapeHTML(c.expression || a.expression || '')}</code>
        ${tested > 0 && !c.allPassed ? `<p class="evo-sop-assert-warn-note">${lfT('历史成功运行未全部通过此规则，请核对后再添加', 'Not all past successful runs pass this rule. Check it before adding it.')}</p>` : ''}
        <div class="evo-sop-assert-cand-actions">
          <button type="button" class="kb-btn quiet small" data-evo-sop-assert-drop-cand="${idx}">${lfT('忽略', 'Ignore')}</button>
          <button type="button" class="kb-btn primary small" data-evo-sop-assert-add-cand="${idx}">${lfT('+ 添加到验收', '+ Add to checks')}</button>
        </div>
      </div>`;
    }).join('');
  }
  const list = t.assertions || [];
  const countEl = $('#evoSopAssertCount');
  if (countEl) countEl.textContent = String(list.length);
  const listEl = $('#evoSopAssertList');
  if (listEl) {
    listEl.innerHTML = list.length
      ? list.map((a, idx) => {
          const kindLbl = EVO_SOP_ASSERT_KIND_LABELS[a.kind] || a.kind || lfT('规则', 'Rule');
          return `<div class="evo-sop-assert-item">
            <div class="evo-sop-assert-item-main">
              <div class="evo-sop-assert-item-title">${kbBadge(escapeHTML(kindLbl), '')}<b>${escapeHTML(a.name || '')}</b></div>
              ${a.expression ? `<code class="evo-sop-assert-expr">${escapeHTML(a.expression)}</code>` : ''}
            </div>
            <button type="button" class="evo-sop-assert-del" data-evo-sop-assert-remove="${idx}" aria-label="${lfT('删除规则', 'Delete rule')}">✕</button>
          </div>`;
        }).join('')
      : `<div class="evo-sop-pref-empty">${lfT('暂无验收规则；在上方输入一句话生成后添加', 'No result checks yet. Describe one in a sentence above, generate it, then add it.')}</div>`;
  }
  const foot = $('#evoSopAssertFootStatus');
  if (foot) {
    foot.textContent = list.length > 0
      ? lfT(`已配 ${list.length} 条 · 保存后支持自动发布`, `${list.length} rule${list.length === 1 ? '' : 's'} · auto-publish is allowed after saving`)
      : lfT('未配置规则 · 仅限人工发布', 'No rules · manual publish only');
    foot.classList.toggle('is-ready', list.length > 0);
  }
}

function evoSOPOpenAssertDialog(workflowId) {
  const detail = evoSOPState.view?.workflowId === workflowId ? evoSOPState.view.detail : null;
  if (!detail) return;
  const dlg = $('#evoSopAssertDialog');
  if (!dlg) return;
  evoSOPState.assertTarget = {
    workflowId,
    assertions: (detail.assertions || []).map(a => ({ ...a })),
    candidates: [],
    prompt: '',
    busy: false,
    saving: false,
    error: '',
  };
  const input = $('#evoSopAssertPrompt');
  if (input) input.value = '';
  evoSOPRenderAssertDialogBody();
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
  input?.focus();
}

async function evoSOPGenerateAssertions(promptText) {
  const t = evoSOPState.assertTarget;
  const pid = evoProjectId();
  if (!t || !pid || t.busy) return;
  const text = String(promptText ?? $('#evoSopAssertPrompt')?.value ?? '').trim();
  if (!text) {
    t.error = lfT('请先输入一句话结果验收描述', 'Describe the result check in a sentence first');
    evoSOPRenderAssertDialogBody();
    return;
  }
  t.busy = true;
  t.error = '';
  evoSOPRenderAssertDialogBody();
  try {
    const res = await api(`/api/evolution/sops/${encodeURIComponent(t.workflowId)}/assertions/generate`, {
      method: 'POST',
      body: JSON.stringify({ projectId: pid, prompt: text }),
    });
    t.candidates = Array.isArray(res?.candidates) ? res.candidates : [];
    if (!t.candidates.length) t.error = lfT('未生成可用规则，请补充文件名或字段要求', 'No usable rule was generated. Add a file name or field requirement.');
  } catch (err) {
    t.error = err?.message || lfT('生成规则失败', `Couldn't generate rules`);
  } finally {
    t.busy = false;
    evoSOPRenderAssertDialogBody();
  }
}

async function evoSOPSuggestAssertions() {
  const t = evoSOPState.assertTarget;
  const pid = evoProjectId();
  if (!t || !pid || t.busy) return;
  t.busy = true;
  t.error = '';
  evoSOPRenderAssertDialogBody();
  try {
    const res = await api(`/api/evolution/sops/${encodeURIComponent(t.workflowId)}/assertions/suggest`, {
      method: 'POST',
      body: JSON.stringify({ projectId: pid }),
    });
    t.candidates = Array.isArray(res?.candidates) ? res.candidates : [];
    if (!t.candidates.length) t.error = lfT('最近成功运行暂无共同产物可提取，建议直接输入一句话生成', 'Recent successful runs share no outputs to learn from. Describe a check in a sentence instead.');
  } catch (err) {
    t.error = err?.message || lfT('提取历史规则失败', `Couldn't suggest rules from past outputs`);
  } finally {
    t.busy = false;
    evoSOPRenderAssertDialogBody();
  }
}

async function evoSOPSaveAssertions(btn) {
  const t = evoSOPState.assertTarget;
  const pid = evoProjectId();
  if (!t || !pid || t.saving) return null;
  t.saving = true;
  if (btn) btn.disabled = true;
  try {
    const saved = await api(`/api/evolution/sops/${encodeURIComponent(t.workflowId)}/assertions`, {
      method: 'PUT',
      body: JSON.stringify({ projectId: pid, assertions: t.assertions || [] }),
    });
    const dlg = $('#evoSopAssertDialog');
    if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); }
    if (evoSOPState.view?.workflowId === t.workflowId) {
      await evoSOPLoadDetail(evoSOPState.view);
    }
    if (Array.isArray(saved?.warnings) && saved.warnings.length) {
      toast(saved.warnings[0], 'warn');
    } else {
      toast(saved?.autoReleaseAllowed ? lfT('结果验收已生效，已解锁自动发布', 'Result checks are active and auto-publish is unlocked') : lfT('结果验收已更新（当前仅限人工发布）', 'Result checks updated (manual publish only for now)'), 'ok');
    }
    return saved;
  } catch (err) {
    t.error = err?.message || lfT('保存验收规则失败', `Couldn't save the result checks`);
    evoSOPRenderAssertDialogBody();
    toast(t.error, 'err');
    return null;
  } finally {
    t.saving = false;
    if (btn?.isConnected) btn.disabled = false;
  }
}

function evoSOPDetailHTML(view) {
  const d = view.detail;
  const back = `<button type="button" class="evo-back" data-evo-sop-back>${lfT('‹ 返回 LOOP 列表', '‹ Back to LOOPs')}</button>`;
  if (view.error) {
    return `<section id="evoSopDetailPage" class="evo-sop-detail">${back}<div class="evo-home-check-error" role="alert">${lfT('读取 LOOP 详情失败：', 'Couldn’t load the LOOP details: ')}${escapeHTML(view.error)} <button type="button" class="kb-btn small" data-evo-sop-reload>${lfT('重试', 'Retry')}</button></div></section>`;
  }
  if (!d) {
    return `<section id="evoSopDetailPage" class="evo-sop-detail">${back}<div class="kb-empty">${lfT('正在读取 LOOP 详情…', 'Loading LOOP details…')}</div></section>`;
  }

  const busy = evoSOPState.busyIds.has(d.workflowId) ? ' disabled' : '';
  const active = d.activeProposal;
  const versions = d.versions || [];
  const curPoint = versions.find(v => v.current) || versions[versions.length - 1];
  const prevPoint = versions.length >= 2 ? versions[versions.length - 2] : null;
  const curM = (curPoint?.metrics?.runs > 0 ? curPoint.metrics : d.latestMetrics) || {};
  const prevM = prevPoint && prevPoint !== curPoint ? prevPoint.metrics : null;

  const normPrefs = evoSOPNormalizePrefs(d.preferences);
  const primaryPref = normPrefs[0];
  const primaryAsset = (d.assets || [])[0] || null;
  const assertCount = Number(d.assertionCount) || (d.assertions || []).filter(a => a.enabled).length;
  const assertBtnLabel = assertCount > 0
    ? lfT(`结果验收 · ${assertCount} 条 ✓`, `Result checks · ${assertCount} ✓`)
    : lfT('结果验收 · 未配置', 'Result checks · Not set');
  const assertBtnTitle = assertCount > 0
    ? lfT(`已配置 ${assertCount} 条结果验收规则（支持自动发布），点击修改`, `${assertCount} result check${assertCount === 1 ? '' : 's'} set (auto-publish allowed). Click to edit`)
    : lfT('默认未配置结果验收（仅限人工发布），点击用一句话添加验收规则', 'No result checks by default (manual publish only). Click to add one in a sentence.');
  const headActions = [
    `<button type="button" class="kb-btn quiet small" data-evo-sop-pref-open="${escapeHTML(d.workflowId)}" title="${escapeHTML(evoSOPPrefsTitle(normPrefs))}"${busy}>${escapeHTML(lfT('偏好', 'Priority'))} · P1 ${escapeHTML(evoSOPPrefText(primaryPref, 'short'))}</button>`,
    `<button type="button" class="kb-btn quiet small${assertCount > 0 ? ' is-assert-ready' : ''}" data-evo-sop-assert-open="${escapeHTML(d.workflowId)}" title="${escapeHTML(assertBtnTitle)}"${busy}>${escapeHTML(assertBtnLabel)}</button>`,
  ];
  if (primaryAsset) {
    const verSuffix = primaryAsset.currentVersion ? ` · v${primaryAsset.currentVersion}` : '';
    headActions.push(`<button type="button" class="kb-btn quiet small" data-evo-asset="${escapeHTML(primaryAsset.kind)}" data-id="${escapeHTML(primaryAsset.id)}" title="${lfT('查看历史版本对比并一键回滚到指定版本', 'Compare past versions and roll back to one in a click')}">${lfT('版本与回滚', 'Versions & rollback')}${escapeHTML(verSuffix)}</button>`);
  }
  if (d.stage === 'sleeping' && d.enabled) {
    headActions.push(`<button type="button" class="kb-btn primary small" data-evo-sop-wake="${escapeHTML(d.workflowId)}"${busy}>${lfT('重新开启自动进化', 'Turn auto-evolve back on')}</button>`);
  }
  if ((d.stage === 'monitor' || d.stage === 'sleeping') && d.enabled) {
    const optLabel = evoSOPState.busyIds.has(d.workflowId) ? lfT('正在发起…', 'Starting…') : lfT('立即发起优化', 'Optimize now');
    headActions.push(`<button type="button" class="kb-btn small" data-evo-sop-optimize="${escapeHTML(d.workflowId)}"${busy}>${optLabel}</button>`);
  }
  if (active?.id) {
    headActions.push(`<button type="button" class="kb-btn quiet small" data-evo-proposal="${escapeHTML(active.id)}">${lfT('查看完整提案', 'View full proposal')}</button>`);
  }

  return `<section id="evoSopDetailPage" class="evo-sop-detail" aria-labelledby="evoSopDetailTitle">
    ${back}
    <header class="evo-sop-detail-head">
      <div class="evo-sop-detail-id">
        <div class="evo-sop-detail-title-row">
          <h1 id="evoSopDetailTitle" data-i18n-data>${escapeHTML(d.workflowName || d.workflowId)}</h1>
          <span class="evo-sop-ver mono">${escapeHTML(d.currentVersion || 'v1')} ${lfT('生效中', 'live')}</span>
          ${evoSOPStageBadge(d.stage)}
        </div>
        ${d.description ? `<p class="evo-sop-detail-desc">${escapeHTML(d.description)}</p>` : ''}
      </div>
      <div class="evo-sop-detail-actions">${headActions.join('')}</div>
    </header>

    ${evoSOPCalloutHTML(d)}
    ${evoSOPMetricsGridHTML(curM, prevM, primaryPref, d.latestScoreTrace || curM.deductions || [], !!view.traceOpen)}
    ${view.traceOpen ? evoSOPScoreTraceHTML(d.latestScoreTrace || curM.deductions || [], curM) : ''}

    <div class="evo-sop-tabs" role="tablist" aria-label="${lfT('LOOP 详情视图', 'LOOP detail views')}">
      <button type="button" role="tab" data-evo-sop-tab="trend" aria-selected="${view.tab === 'trend'}">${lfT('历史版本趋势', 'Version history trend')}</button>
      <button type="button" role="tab" data-evo-sop-tab="change" aria-selected="${view.tab === 'change'}">${lfT('本次修改与问题', 'Changes & problems')}${d.problems?.length ? `<span class="kb-count">${d.problems.length}</span>` : ''}</button>
    </div>

    <div class="evo-sop-tab-panel" role="tabpanel">
      ${view.tab === 'trend' ? evoSOPTrendTabHTML(view, d) : evoSOPChangeTabHTML(view, d)}
    </div>
  </section>`;
}

function evoSOPCalloutHTML(d) {
  if (!d.enabled) {
    return `<div class="evo-sop-callout is-muted" role="status">
      <div><strong>${lfT('已关闭此 LOOP 的自动进化', 'Auto-evolve is off for this LOOP')}</strong><p>${lfT('仍会记录每次运行的消耗与评分，但不会自动生成新的优化提案。', `Each run's usage and score are still recorded, but no new optimization proposals are generated.`)}</p></div>
    </div>`;
  }
  const p = d.activeProposal;
  if (d.stage === 'optimize' && p) {
    const refineRound = Number(p.refineRound) || 0;
    const lastAttempt = Array.isArray(p.refineHistory) && p.refineHistory.length ? p.refineHistory[p.refineHistory.length - 1] : null;
    if (p.status === 'drafting' || p.status === 'validating') {
      const s = p.summary || {};
      const roundLabel = refineRound > 0 ? lfT(`第 ${refineRound + 1} 轮反思修正`, `Reflection round ${refineRound + 1}`) : lfT('正在优化中', 'Optimizing');
      let detail = '';
      if (p.status === 'drafting') {
        detail = refineRound > 0
          ? lfT(`上轮回放未通过（${lastAttempt?.verdict || '未达标'}），正在结合工具轨迹与失败原因自动生成修正稿并重新回放。`,
            `The last replay didn't pass (${lastAttempt?.verdict || 'below target'}). Generating a revised draft from the tool traces and failure causes, then replaying it again.`)
          : lfT('正在结合本轮问题、工具热点轨迹与优化偏好生成修改稿，完成后将自动回放历史样本验证。', `Drafting changes from this round's problems, tool hotspot traces and priorities; past samples are replayed to verify them when it's done.`);
      } else {
        detail = refineRound > 0
          ? lfT(`正在对第 ${refineRound + 1} 轮反思修正稿回放验证（已完成 ${s.finished || 0}/${s.total || 0} 条）。`,
            `Replaying the round ${refineRound + 1} revised draft (${s.finished || 0}/${s.total || 0} done).`)
          : lfT(`正在回放历史运行验证修改稿（已完成 ${s.finished || 0}/${s.total || 0} 条）。`,
            `Replaying past runs to verify the draft (${s.finished || 0}/${s.total || 0} done).`);
      }
      return `<div class="evo-sop-callout is-info" role="status">
        <div><strong>${roundLabel} · ${escapeHTML(p.title || lfT('生成修改稿', 'Generating draft'))}</strong><p>${escapeHTML(detail)}</p></div>
        <div class="evo-sop-callout-actions">
          <button type="button" class="kb-btn small" data-evo-proposal="${escapeHTML(p.id)}">${lfT('查看验证进展', 'View verification progress')}</button>
        </div>
      </div>`;
    }
    if (p.status === 'pending') {
      const passed = !!p.summary?.passed && !!p.candidateContent;
      const autoBlock = p.autoReleaseBlocked ? ` · ${p.autoReleaseBlocked}` : '';
      const fixed = p.summary?.fixed || 0;
      const msg = passed
        ? lfT(`已完成回放验证${refineRound > 0 ? `（经 ${refineRound + 1} 轮反思迭代达标）` : ''}（${p.summary.verdict || `修复 ${fixed} 条，无退化`}）${autoBlock}。开启灰度后将以 50% 流量对比新旧版本，发布后再进入下一轮统计。`,
          `Replay verification done${refineRound > 0 ? ` (passed after ${refineRound + 1} reflection rounds)` : ''} (${p.summary.verdict || `${fixed} fixed, no regressions`})${autoBlock}. A canary compares the old and new versions on 50% of traffic; the next round of statistics starts after publishing.`)
        : lfT(`回放结果尚需人工核对（${p.summary?.verdict || '未达自动通过条件'}），建议先查看修改与样本细节。`,
          `The replay results need a manual check (${p.summary?.verdict || 'auto-pass conditions not met'}). Review the changes and samples first.`);
      const semHTML = p.semanticJudge?.summary
        ? `<div class="evo-sop-semantic-ref"><span>${lfT('AI 语义参考', 'AI semantic reference')}</span>${escapeHTML(p.semanticJudge.summary)}</div>`
        : '';
      return `<div class="evo-sop-callout ${passed ? 'is-ready' : 'is-warn'}" role="status">
        <div><strong>${passed ? lfT('优化完成，是否开始灰度？', 'Optimization done. Start a canary?') : lfT('优化稿待核对', 'Draft needs review')}</strong><p>${escapeHTML(msg)}</p>${semHTML}</div>
        <div class="evo-sop-callout-actions">
          ${p.autoReleaseBlocked ? `<button type="button" class="kb-btn quiet small" data-evo-sop-assert-open="${escapeHTML(d.workflowId)}">${lfT('去配 1 句验收', 'Add a one-sentence check')}</button>` : ''}
          <button type="button" class="kb-btn quiet small" data-evo-sop-tab="change">${lfT('看本次修改', 'See the changes')}</button>
          ${passed ? `<button type="button" class="kb-btn primary small" data-evo-sop-start-gray="${escapeHTML(p.id)}">${lfT('开始灰度', 'Start canary')}</button>` : `<button type="button" class="kb-btn small" data-evo-proposal="${escapeHTML(p.id)}">${lfT('核对样本', 'Review samples')}</button>`}
        </div>
      </div>`;
    }
  }
  if (d.stage === 'gray' && p) {
    const c = p.canary || {};
    const latestGray = (d.grayRounds || [])[d.grayRounds.length - 1];
    const ctrlRuns = latestGray?.control?.runs ?? c.control?.runs ?? 0;
    const candRuns = latestGray?.candidate?.runs ?? c.canary?.runs ?? 0;
    const nextVer = latestGray?.target || `v${(parseInt(String(d.currentVersion || 'v1').replace(/^v/, ''), 10) || 1) + 1}`;
    const ready = c.status === 'passed';
    return `<div class="evo-sop-callout is-gray" role="status">
      <div>
        <strong>${lfT(`正在灰度验证（${c.percent || 50}% 流量 · 候选 ${escapeHTML(nextVer)}）`, `Canary in progress (${c.percent || 50}% traffic · candidate ${escapeHTML(nextVer)})`)}</strong>
        <p>${lfT(`对照组 ${ctrlRuns} 次 · 候选组 ${candRuns} 次（目标每组 ≥${c.minRuns || 5} 次）`, `Control ${ctrlRuns} runs · candidate ${candRuns} runs (target ≥${c.minRuns || 5} per group)`)}${c.verdict ? ` · ${escapeHTML(c.verdict)}` : ''}${lfT('。', '. ')}${ready ? lfT('点击发布后生效并开启下一轮统计。', 'Publish to apply it and start the next round of statistics.') : lfT('达到通过条件后可全量发布并开启下一轮统计。', 'Once it passes, publish it to everyone and start the next round of statistics.')}</p>
      </div>
      <div class="evo-sop-callout-actions">
        <button type="button" class="kb-btn quiet small" data-evo-sop-stop-gray="${escapeHTML(p.id)}">${lfT('停止灰度', 'Stop canary')}</button>
        <button type="button" class="kb-btn primary small" data-evo-sop-publish="${escapeHTML(p.id)}" data-next-ver="${escapeHTML(nextVer)}" data-ready="${ready ? '1' : '0'}"${ready ? '' : ` disabled title="${lfT('灰度尚未达到通过条件（每组需满足最低运行数且判定通过）', `The canary hasn't passed yet (each group needs the minimum runs and a passing verdict)`)}"`}>${lfT('发布', 'Publish')} ${escapeHTML(nextVer)}</button>
      </div>
    </div>`;
  }
  if (d.stage === 'sleeping') {
    const until = d.sleepingUntil ? new Date(d.sleepingUntil).toLocaleString() : '';
    const noGain = Number(d.consecutiveNoGain) || 3;
    const detail = d.sleepReason || lfT(`连续 ${noGain} 次优化未产生有效收益，已自动休眠。`, `${noGain} optimizations in a row brought no real gain, so auto-evolve went to sleep.`);
    return `<div class="evo-sop-callout is-warn" role="status">
      <div><strong>${until ? lfT(`自动进化休眠中（预计 ${escapeHTML(until)} 自动恢复）`, `Auto-evolve is asleep (resumes around ${escapeHTML(until)})`) : lfT('自动进化休眠中', 'Auto-evolve is asleep')}</strong><p>${escapeHTML(detail)}</p></div>
      <div class="evo-sop-callout-actions">
        <button type="button" class="kb-btn primary small" data-evo-sop-wake="${escapeHTML(d.workflowId)}">${lfT('重新开启自动进化', 'Turn auto-evolve back on')}</button>
      </div>
    </div>`;
  }
  if (d.stage === 'monitor') {
    const last = d.lastProposal;
    if (last?.status === 'failed') {
      const rounds = Number(last.refineRound) || 0;
      const refineSuffix = rounds > 0 ? lfT(`（已自动反思修正 ${rounds} 轮仍未达标）`, ` (still below target after ${rounds} reflection round${rounds === 1 ? '' : 's'})`) : '';
      const reason = (last.error || last.summary?.verdict || lfT('优化生成或回放未通过', `Generating or replaying the optimization didn't pass`)) + refineSuffix;
      return `<div class="evo-sop-callout is-warn" role="status">
        <div><strong>${lfT('上次优化未通过', `The last optimization didn't pass`)}</strong><p>${escapeHTML(reason)}</p></div>
        <div class="evo-sop-callout-actions">
          ${last.id ? `<button type="button" class="kb-btn quiet small" data-evo-proposal="${escapeHTML(last.id)}">${lfT('查看失败详情', 'View failure details')}</button>` : ''}
          <button type="button" class="kb-btn primary small" data-evo-sop-optimize="${escapeHTML(d.workflowId)}">${lfT('重试优化', 'Retry optimization')}</button>
        </div>
      </div>`;
    }
    const batchSize = Number(d.batchSize) || 10;
    const pending = Number(d.pendingRuns) || 0;
    const totalRuns = Number(d.latestMetrics?.runs) || 0;
    const notice = evoSOPState.view?.workflowId === d.workflowId ? evoSOPState.view.actionNotice : null;
    const optBusy = evoSOPState.busyIds.has(d.workflowId);
    const optBtn = `<button type="button" class="kb-btn primary small" data-evo-sop-optimize="${escapeHTML(d.workflowId)}"${optBusy ? ' disabled' : ''}>${optBusy ? lfT('正在发起…', 'Starting…') : lfT('立即发起优化', 'Optimize now')}</button>`;
    if (notice?.text) {
      return `<div class="evo-sop-callout ${notice.tone === 'info' ? 'is-info' : 'is-warn'}" role="status">
        <div><strong>${escapeHTML(notice.title || lfT('无法立即启动优化', `Can't start the optimization now`))}</strong><p>${escapeHTML(notice.text)}</p></div>
        <div class="evo-sop-callout-actions">${optBtn}</div>
      </div>`;
    }
    if (pending >= batchSize) {
      if (d.autoBlockReason) {
        return `<div class="evo-sop-callout is-warn" role="status">
          <div><strong>${lfT(`本轮已达触发阈值（${pending}/${batchSize} 次），但后台未自动启动`, `This round reached its trigger (${pending}/${batchSize} runs), but it didn't start automatically`)}</strong><p>${escapeHTML(d.autoBlockReason)}</p></div>
          <div class="evo-sop-callout-actions">${optBtn}</div>
        </div>`;
      }
      return `<div class="evo-sop-callout is-ready" role="status">
        <div><strong>${lfT(`本轮已达触发阈值（${pending}/${batchSize} 次）`, `This round reached its trigger (${pending}/${batchSize} runs)`)}</strong><p>${lfT('系统将在后台自动发起优化（约 30 秒内扫描触发）；也可点击右侧按钮立即启动。', 'Optimization will start in the background (picked up within about 30 seconds), or start it now with the button on the right.')}</p></div>
        <div class="evo-sop-callout-actions">${optBtn}</div>
      </div>`;
    }
    if (totalRuns >= batchSize && pending < batchSize) {
      return `<div class="evo-sop-callout is-muted" role="status">
        <div><strong>${lfT(`本轮待积累新运行（${pending}/${batchSize} 次）`, `Collecting new runs for this round (${pending}/${batchSize})`)}</strong><p>${lfT(`此前已有结束的提案，新运行累计达到 ${batchSize} 次后将自动进入优化，也可直接手动发起。`, `An earlier proposal has finished. Optimization starts automatically after ${batchSize} new runs, or you can start it now.`)}</p></div>
      </div>`;
    }
  }
  return '';
}

function evoSOPScoreTraceHTML(deductions, cur) {
  const list = Array.isArray(deductions) ? deductions : [];
  const headMeta = cur?.baselineReady && cur?.baselineScore
    ? lfT(`规则 ${cur.scorerVersion || 'v1.0'} · 相对冻结基线 ${cur.baselineScore} 分`, `Rules ${cur.scorerVersion || 'v1.0'} · against frozen baseline ${cur.baselineScore} pts`)
    : lfT(`规则 ${cur?.scorerVersion || 'v1.0'} · 基线积累中`, `Rules ${cur?.scorerVersion || 'v1.0'} · building baseline`);
  return `<section class="evo-sop-trace-strip" aria-label="${lfT('过程分事件溯源', 'Process score breakdown')}">
    <div class="evo-sop-trace-head">
      <b>${lfT('过程分事件溯源', 'Process score breakdown')}</b>
      <span class="mono">${escapeHTML(headMeta)}</span>
    </div>
    ${list.length
      ? `<div class="evo-sop-trace-chips">${list.map(d => {
          const sign = d.delta > 0 ? '+' : '';
          const tone = d.delta > 0 ? 'is-pos' : d.delta < 0 ? 'is-neg' : '';
          return `<span class="evo-sop-trace-chip ${tone}" title="${escapeHTML(d.eventRef || '')}"><b>${lfT(`${sign}${d.delta} 分`, `${sign}${d.delta} pts`)}</b><span>${escapeHTML(d.reason || d.label)}</span></span>`;
        }).join('')}</div>`
      : `<p class="evo-sop-trace-empty">${lfT('最近一次运行与冻结基线持平，无明显加减分事件。', 'The latest run matches the frozen baseline with no notable additions or deductions.')}</p>`}
  </section>`;
}

function evoSOPMetricsGridHTML(cur, prev, primaryPref = '', deductions = [], traceOpen = false) {
  const runs = cur.runs || 0;
  const hasTrace = Array.isArray(deductions) && deductions.length > 0;
  let scoreNote = lfT('完成至少 1 次运行后自动计算', 'Calculated automatically after at least one run');
  if (runs > 0) {
    if (cur.scoreSource === 'process_v1') {
      const baseTxt = cur.baselineReady && cur.baselineScore ? lfT(`基线 ${cur.baselineScore}`, `baseline ${cur.baselineScore}`) : lfT('基线积累中', 'building baseline');
      scoreNote = lfT(`纯规则 ${cur.scorerVersion || 'v1.0'} · ${baseTxt}`, `Rules only ${cur.scorerVersion || 'v1.0'} · ${baseTxt}`);
    } else if (cur.scoreSource === 'eval') {
      const scored = cur.scoredRuns || runs;
      scoreNote = lfT(`近 ${scored} 次运行评测均分`, `Average evaluation score of the last ${scored} run${scored === 1 ? '' : 's'}`);
    } else {
      scoreNote = lfT('结果稳定性 65 分 + Token/工具/耗时连续效率 35 分', 'Result stability 65 pts + token/tool/time efficiency 35 pts');
    }
  }
  const traceBtn = runs > 0 && cur.scoreSource === 'process_v1' && hasTrace
    ? ` <button type="button" class="evo-sop-link-btn" data-evo-sop-trace-toggle aria-expanded="${traceOpen}">${traceOpen ? lfT('收起溯源', 'Hide breakdown') : lfT('看扣分', 'See deductions')}</button>`
    : '';
  const cards = [
    {
      key: 'score',
      primary: true,
      label: lfT('LOOP 评分', 'LOOP score'),
      value: cur.score != null ? `${cur.score}` : '—',
      unit: cur.score != null ? '/ 100' : '',
      delta: evoSOPDeltaHTML(evoSOPMetricValue(cur, 'score'), evoSOPMetricValue(prev, 'score'), true, d => { const sign = d > 0 ? '+' : ''; return lfT(`${sign}${Math.round(d)} 分`, `${sign}${Math.round(d)} pts`); }),
      note: scoreNote,
      extraHTML: traceBtn,
    },
    {
      key: 'tokens',
      label: lfT('平均 Token', 'Avg tokens'),
      value: evoSOPFormatTokens(cur.avgTokens),
      delta: evoSOPDeltaHTML(evoSOPMetricValue(cur, 'tokens'), evoSOPMetricValue(prev, 'tokens'), false),
      note: runs > 0 ? lfT(`近 ${runs} 次总计 ${evoSOPFormatTokens(cur.totalTokens)} ÷ ${runs}`, `Last ${runs} total ${evoSOPFormatTokens(cur.totalTokens)} ÷ ${runs}`) : lfT('暂无 Token 记录', 'No token records yet'),
    },
    {
      key: 'tools',
      label: lfT('平均工具调用', 'Avg tool calls'),
      value: runs > 0 ? `${evoSOPNum(cur.avgTools, 1)}` : '—',
      unit: runs > 0 ? lfT('次', 'calls') : '',
      delta: evoSOPDeltaHTML(evoSOPMetricValue(cur, 'tools'), evoSOPMetricValue(prev, 'tools'), false),
      note: runs > 0 ? lfT(`近 ${runs} 次累计 ${cur.totalTools || 0} 次 ÷ ${runs}`, `Last ${runs} total ${cur.totalTools || 0} calls ÷ ${runs}`) : lfT('暂无工具调用记录', 'No tool call records yet'),
    },
    {
      key: 'duration',
      label: lfT('平均执行耗时', 'Avg run time'),
      value: evoSOPFormatSec(cur.avgDuration),
      delta: evoSOPDeltaHTML(evoSOPMetricValue(cur, 'duration'), evoSOPMetricValue(prev, 'duration'), false),
      note: runs > 0 ? lfT(`近 ${runs} 次有效执行耗时均值`, `Average active run time of the last ${runs}`) : lfT('暂无耗时记录', 'No duration records yet'),
    },
    {
      key: 'clean',
      label: lfT('一次成功率', 'First-pass success rate'),
      value: runs > 0 ? `${Math.round((cur.cleanRate || 0) * 100)}%` : '—',
      delta: evoSOPDeltaHTML(evoSOPMetricValue(cur, 'clean'), evoSOPMetricValue(prev, 'clean'), true, d => `${d > 0 ? '+' : ''}${Math.round(d * 100)}pp`),
      note: runs > 0 ? lfT(`无返工一次成功 ${cur.cleanCount || 0}/${runs} 次`, `First-pass success without rework ${cur.cleanCount || 0}/${runs}`) : lfT('暂无终态运行记录', 'No finished runs yet'),
    },
  ];
  return `<div class="evo-sop-kpi-grid" aria-label="${lfT('核心指标', 'Core metrics')}">${cards.map(c => {
    const isP1Target = !!primaryPref && c.key === primaryPref;
    return `
    <article class="evo-sop-kpi${c.primary ? ' is-primary' : ''}${isP1Target ? ' is-p1-target' : ''}">
      <div class="evo-sop-kpi-top"><span class="evo-sop-kpi-label">${c.label}${isP1Target ? `<em class="evo-sop-kpi-p1">${lfT('P1 主目标', 'P1 main goal')}</em>` : ''}</span>${c.delta || ''}</div>
      <div class="evo-sop-kpi-val"><b>${escapeHTML(c.value)}</b>${c.unit ? `<small>${escapeHTML(c.unit)}</small>` : ''}</div>
      <p class="evo-sop-kpi-note">${escapeHTML(c.note)}${c.extraHTML || ''}</p>
    </article>`;
  }).join('')}</div>`;
}

// ---------- Tab 1: version history trend + recent canary data ----------

function evoSOPTrendTabHTML(view, d) {
  const grayCount = (d.grayRounds || []).length;
  const scope = view.scope === 'gray' ? 'gray' : 'versions';
  return `<div class="evo-sop-trend-wrap">
    <div class="evo-sop-trend-controls">
      <div class="evo-sop-seg" role="group" aria-label="${lfT('趋势数据范围', 'Trend data range')}">
        <button type="button" data-evo-sop-scope="versions" aria-pressed="${scope === 'versions'}">${lfT('历史正式版本', 'Released versions')}</button>
        <button type="button" data-evo-sop-scope="gray" aria-pressed="${scope === 'gray'}">${lfT('近几次灰度数据', 'Recent canaries')}${grayCount ? `<span>${grayCount}</span>` : ''}</button>
      </div>
      <div class="evo-sop-seg" role="group" aria-label="${lfT('选择趋势指标', 'Choose trend metric')}">
        ${EVO_SOP_METRICS.map(m => `<button type="button" data-evo-sop-metric="${m.key}" aria-pressed="${view.metric === m.key}">${m.label}</button>`).join('')}
      </div>
    </div>

    <div class="evo-sop-chart-box">
      <canvas id="evoSopTrendCanvas" height="220" aria-label="${lfT('LOOP 核心指标趋势图', 'LOOP core metric trend chart')}"></canvas>
      <div id="evoSopChartEmpty" class="evo-sop-chart-empty" hidden></div>
    </div>

    ${scope === 'versions' ? evoSOPVersionsTableHTML(d.versions || [], d.assets || []) : evoSOPGrayTableHTML(d.grayRounds || [], view.expandedGray)}

    <details class="evo-sop-method">
      <summary>${lfT('指标与三层衡量器是怎么算出来的？', 'How are the metrics and the three-layer scoring calculated?')}</summary>
      <ul>
        <li>${lfT('<b>L1 过程分（纯规则 0–100 · v1.0）</b>：直接由运行数据计算 6 维（返工重试、耗时、重复/失败工具调用、Token、重复错误、产物完整），相对本 LOOP 自己的冻结基线加减分，同一次运行永远得同一分，且每笔加减分均可溯源到具体事件；AI 评测结果永不覆盖主评分曲线。',
          '<b>L1 process score (rules only, 0–100 · v1.0)</b>: computed from run data across 6 dimensions (rework and retries, duration, repeated or failed tool calls, tokens, repeated errors, complete outputs) as points added or deducted against this LOOP’s own frozen baseline. The same run always gets the same score, and every adjustment traces back to a specific event. AI evaluations never overwrite the main score curve.')}</li>
        <li>${lfT('<b>L2 结果验收（硬门槛 · 可选）</b>：点击右上角「结果验收」可用一句话生成确定性规则并用历史样本回测。断言未通过的候选版本直接淘汰；未配置任何验收规则的 LOOP 仅支持人工确认发布，不允许自动发布。',
          '<b>L2 result checks (hard gate · optional)</b>: click "Result checks" at the top right to turn one sentence into deterministic rules and backtest them on past samples. A candidate that fails a check is dropped. A LOOP with no result checks can only be published by a person, never automatically.')}</li>
        <li>${lfT('<b>L3 语义质量（AI 换序双评 · 仅参考）</b>：仅在过程分接近时以固定低温 + 是/否清单进行 A/B 换序双评，两次一致才展示为旁栏参考，不单独决定发布。',
          '<b>L3 semantic quality (AI swapped-order double review · reference only)</b>: only when process scores are close, an A/B review runs twice in swapped order at a fixed low temperature with a yes/no checklist. It is shown on the side only when both reviews agree, and never decides a release on its own.')}</li>
      </ul>
    </details>
  </div>`;
}

function evoSOPSourceBadge(source) {
  if (source === 'chatbot') return kbBadge(lfT('Chatbot 修改', 'Chatbot edit'), 'info');
  if (source === 'manual') return kbBadge(lfT('手动修改', 'Manual edit'), '');
  if (source === 'evolution') return kbBadge(lfT('自动进化', 'Auto-evolve'), 'ok');
  if (source === 'rollback') return kbBadge(lfT('已回滚', 'Rolled back'), 'warn');
  return '';
}

function evoSOPVersionsTableHTML(versions, assets = []) {
  if (!versions.length) return `<div class="kb-empty">${lfT('暂无历史版本数据', 'No version history yet')}</div>`;
  const primaryAsset = assets[0] || null;
  const assetByKey = Object.fromEntries((assets || []).map(a => [`${a.kind}:${a.id}`, a]));
  const hasActions = !!primaryAsset || versions.some(v => v.rollbackVersion > 0 && v.assetKind && v.assetId);
  const rows = [...versions].reverse().map(v => {
    const m = v.metrics || {};
    const srcBadge = evoSOPSourceBadge(v.source);
    let actionCell = '';
    if (hasActions) {
      let actionHTML = '<span class="evo-muted">—</span>';
      const targetAsset = v.assetKind && v.assetId ? assetByKey[`${v.assetKind}:${v.assetId}`] : null;
      const canDirectRollback = !v.current && v.rollbackVersion > 0 && v.assetKind && v.assetId && !targetAsset?.readOnly;
      if (canDirectRollback) {
        const assetLabel = v.assetName || targetAsset?.name || v.assetId;
        const name = escapeHTML(assetLabel);
        const title = lfT(`将「${name}」回滚到 v${v.rollbackVersion}`, `Roll “${name}” back to v${v.rollbackVersion}`);
        const label = lfT(`回滚「${name}」到 v${v.rollbackVersion}`, `Roll back “${name}” to v${v.rollbackVersion}`);
        actionHTML = `<button type="button" class="kb-btn quiet small" data-evo-rollback="${v.rollbackVersion}" data-kind="${escapeHTML(v.assetKind)}" data-id="${escapeHTML(v.assetId)}" title="${title}" data-i18n-data-attrs="title">${label}</button>`;
      } else if (primaryAsset) {
        actionHTML = `<button type="button" class="kb-btn quiet small" data-evo-asset="${escapeHTML(primaryAsset.kind)}" data-id="${escapeHTML(primaryAsset.id)}">${v.current || primaryAsset.readOnly ? lfT('版本历史', 'Version history') : lfT('选择版本回滚', 'Choose a version to roll back to')}</button>`;
      }
      actionCell = `<td class="num">${actionHTML}</td>`;
    }
    return `<tr>
      <td><span class="mono">${escapeHTML(v.version)}</span>${v.current ? ` ${kbBadge(lfT('生效中', 'Active'), 'ok')}` : ''}${srcBadge ? ` ${srcBadge}` : ''}${v.changeNote ? `<small class="evo-sop-cell-sub">${escapeHTML(v.changeNote)}</small>` : ''}</td>
      <td class="num">${m.runs || 0}</td>
      <td class="num"><b>${m.score != null ? lfT(`${m.score} 分`, `${m.score} pts`) : '—'}</b></td>
      <td class="num">${escapeHTML(evoSOPFormatTokens(m.avgTokens))}</td>
      <td class="num">${m.runs > 0 ? `${escapeHTML(evoSOPNum(m.avgTools, 1))} ${lfT('次', 'calls')}` : '—'}</td>
      <td class="num">${escapeHTML(evoSOPFormatSec(m.avgDuration))}</td>
      <td class="num">${m.runs > 0 ? `${Math.round((m.cleanRate || 0) * 100)}%` : '—'}</td>
      ${actionCell}
    </tr>`;
  }).join('');
  return `<div class="evo-sop-table-wrap"><table class="evo-sop-data-table">
    <thead><tr><th>${lfT('版本', 'Version')}</th><th class="num">${lfT('统计运行数', 'Runs counted')}</th><th class="num">${lfT('LOOP 评分', 'LOOP score')}</th><th class="num">${lfT('平均 Token', 'Avg tokens')}</th><th class="num">${lfT('平均工具调用', 'Avg tool calls')}</th><th class="num">${lfT('平均耗时', 'Avg time')}</th><th class="num">${lfT('一次成功率', 'First-pass success rate')}</th>${hasActions ? `<th class="num">${lfT('版本回滚', 'Rollback')}</th>` : ''}</tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function evoSOPGrayTableHTML(rounds, expandedId) {
  if (!rounds.length) {
    return `<div class="kb-empty">${lfT('暂无灰度轮次数据。优化完成后点击「开始灰度」，系统将在此持续记录旧版与候选版的对比数据。', 'No canary rounds yet. After an optimization finishes, click "Start canary" and this page keeps comparing the old and candidate versions.')}</div>`;
  }
  const statusLabel = { running: [lfT('灰度中', 'Canary'), 'warn'], passed: [lfT('通过待发布', 'Passed, awaiting publish'), 'ok'], published: [lfT('已发布', 'Published'), 'ok'], failed: [lfT('未通过', 'Not passed'), 'err'], aborted: [lfT('已终止', 'Stopped'), ''], rolled_back: [lfT('已回滚', 'Rolled back'), ''] };
  const pair = (a, b, fmt) => `${escapeHTML(fmt(a))} → <b>${escapeHTML(fmt(b))}</b>`;
  const rows = [...rounds].reverse().map(r => {
    const [stLabel, stTone] = statusLabel[r.status] || [r.status || lfT('灰度', 'Canary'), ''];
    const open = expandedId === r.proposalId;
    const detailRow = open ? `<tr class="evo-sop-gray-detail-row"><td colspan="7">${evoSOPGrayRunsHTML(r.recentRuns || [])}</td></tr>` : '';
    return `<tr>
      <td><span class="mono">${escapeHTML(r.baseVersion)} → ${escapeHTML(r.target)}</span><small class="evo-sop-cell-sub">${lfT(`对照 ${r.control?.runs || 0} / 候选 ${r.candidate?.runs || 0} 次`, `Control ${r.control?.runs || 0} / candidate ${r.candidate?.runs || 0} runs`)}</small></td>
      <td>${kbBadge(escapeHTML(stLabel), stTone)}</td>
      <td class="num">${pair(r.control?.score, r.candidate?.score, v => v != null ? `${v}` : '—')}</td>
      <td class="num">${pair(r.control?.avgTokens, r.candidate?.avgTokens, evoSOPFormatTokens)}</td>
      <td class="num">${pair(r.control?.avgTools, r.candidate?.avgTools, v => v != null && v > 0 ? evoSOPNum(v, 1) : '—')}</td>
      <td class="num">${pair(r.control?.cleanRate, r.candidate?.cleanRate, v => Number.isFinite(v) ? `${Math.round(v * 100)}%` : '—')}</td>
      <td class="num"><button type="button" class="kb-btn quiet small" data-evo-sop-gray-expand="${escapeHTML(r.proposalId)}" aria-expanded="${open}">${open ? lfT('收起明细', 'Hide details') : lfT(`明细 (${(r.recentRuns || []).length})`, `Details (${(r.recentRuns || []).length})`)}</button></td>
    </tr>${detailRow}`;
  }).join('');
  return `<div class="evo-sop-table-wrap"><table class="evo-sop-data-table">
    <thead><tr><th>${lfT('灰度轮次（旧版 → 候选）', 'Canary round (old → candidate)')}</th><th>${lfT('状态', 'Status')}</th><th class="num">${lfT('评分', 'Score')}</th><th class="num">${lfT('平均 Token', 'Avg tokens')}</th><th class="num">${lfT('工具调用', 'Tool calls')}</th><th class="num">${lfT('一次成功率', 'First-pass success rate')}</th><th class="num">${lfT('运行明细', 'Run details')}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function evoSOPGrayRunsHTML(runs) {
  if (!runs.length) return `<p class="evo-muted">${lfT('暂无逐条灰度运行记录。', 'No per-run canary records yet.')}</p>`;
  return `<table class="evo-sop-sub-table">
    <thead><tr><th>${lfT('运行 ID', 'Run ID')}</th><th>${lfT('分组', 'Group')}</th><th class="num">Token</th><th class="num">${lfT('工具调用', 'Tool calls')}</th><th class="num">${lfT('耗时', 'Duration')}</th><th>${lfT('一次成功', 'First-pass success')}</th><th class="num">${lfT('评分', 'Score')}</th></tr></thead>
    <tbody>${runs.map(r => `<tr>
      <td>${evoRunLink(r.runId, r.runId.slice(-12))}</td>
      <td>${kbBadge(r.group === 'candidate' ? lfT('候选版', 'Candidate') : lfT('旧版对照', 'Old version (control)'), r.group === 'candidate' ? 'ok' : '')}</td>
      <td class="num">${escapeHTML(evoSOPFormatTokens(r.tokens))}</td>
      <td class="num">${r.tools || 0}</td>
      <td class="num">${escapeHTML(evoSOPFormatSec(r.duration))}</td>
      <td>${r.clean ? lfT('是', 'Yes') : lfT('否', 'No')}</td>
      <td class="num">${r.score != null ? r.score : '—'}</td>
    </tr>`).join('')}</tbody>
  </table>`;
}

// ---------- Canvas trend chart (adapts to light and dark themes via --hui-*) ----------

function evoSOPDrawTrendChart(view) {
  const canvas = $('#evoSopTrendCanvas');
  const empty = $('#evoSopChartEmpty');
  const d = view.detail;
  if (!canvas || !d || typeof canvas.getContext !== 'function') return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const metricDef = EVO_SOP_METRICS.find(m => m.key === view.metric) || EVO_SOP_METRICS[0];
  const scope = view.scope === 'gray' ? 'gray' : 'versions';

  let labels = [];
  let series = [];
  if (scope === 'versions') {
    const pts = (d.versions || []).filter(v => evoSOPMetricValue(v.metrics, view.metric) != null);
    labels = pts.map(v => v.version);
    series = [{ name: metricDef.label, colorToken: '--hui-accent', values: pts.map(v => evoSOPMetricValue(v.metrics, view.metric)) }];
  } else {
    const rounds = (d.grayRounds || []).filter(r =>
      evoSOPMetricValue(r.control, view.metric) != null || evoSOPMetricValue(r.candidate, view.metric) != null
    );
    labels = rounds.map(r => `${r.baseVersion}→${r.target}`);
    series = [
      { name: lfT('旧版对照', 'Old version (control)'), colorToken: '--hui-muted', dashed: true, values: rounds.map(r => evoSOPMetricValue(r.control, view.metric)) },
      { name: lfT('候选版本', 'Candidate'), colorToken: '--hui-success', values: rounds.map(r => evoSOPMetricValue(r.candidate, view.metric)) },
    ];
  }

  const allVals = series.flatMap(s => s.values).filter(v => v != null && Number.isFinite(v));
  if (!labels.length || !allVals.length) {
    canvas.hidden = true;
    if (empty) {
      empty.hidden = false;
      empty.textContent = scope === 'gray' ? lfT('暂无可绘制的灰度对比数据', 'No canary comparison data to plot yet') : lfT('暂无足够的历史运行数据以绘制趋势图', 'Not enough run history to plot a trend yet');
    }
    return;
  }
  canvas.hidden = false;
  if (empty) empty.hidden = true;

  const style = getComputedStyle(document.documentElement);
  const tok = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  const cText = tok('--hui-muted', '#6f6f79');
  const cGrid = tok('--hui-border-soft', '#ecebef');
  const cSurface = tok('--hui-surface', '#ffffff');

  const cssW = Math.max(320, canvas.parentElement?.clientWidth || 640);
  const cssH = 220;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const pad = { top: 28, right: 24, bottom: 32, left: 56 };
  const plotW = Math.max(80, cssW - pad.left - pad.right);
  const plotH = Math.max(80, cssH - pad.top - pad.bottom);

  let minV = Math.min(...allVals);
  let maxV = Math.max(...allVals);
  if (view.metric === 'score') { minV = Math.max(0, Math.floor((minV - 10) / 10) * 10); maxV = 100; }
  else if (view.metric === 'clean') { minV = 0; maxV = 1; }
  else {
    const span = Math.max(maxV - minV, maxV * 0.25, 1);
    minV = Math.max(0, minV - span * 0.2);
    maxV = maxV + span * 0.2;
  }
  if (maxV <= minV) maxV = minV + 1;

  const xAt = i => labels.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (labels.length - 1)) * plotW;
  const yAt = v => pad.top + (1 - (v - minV) / (maxV - minV)) * plotH;

  ctx.font = '11px Inter, system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const val = minV + ((4 - i) / 4) * (maxV - minV);
    const y = pad.top + (i / 4) * plotH;
    ctx.strokeStyle = cGrid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(cssW - pad.right, y);
    ctx.stroke();
    ctx.fillStyle = cText;
    ctx.fillText(metricDef.format(val), pad.left - 8, y);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = cText;
  labels.forEach((lbl, i) => ctx.fillText(lbl, xAt(i), cssH - pad.bottom + 10));

  if (series.length > 1) {
    let lx = pad.left;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const s of series) {
      const col = tok(s.colorToken, '#7b61ff');
      ctx.fillStyle = col;
      ctx.fillRect(lx, 10, 12, 3);
      ctx.fillStyle = cText;
      ctx.fillText(s.name, lx + 16, 12);
      lx += ctx.measureText(s.name).width + 32;
    }
  }

  for (const s of series) {
    const col = tok(s.colorToken, '#7b61ff');
    const coords = s.values.map((v, i) => v != null ? [xAt(i), yAt(v), v] : null).filter(Boolean);
    if (!coords.length) continue;

    if (series.length === 1 && coords.length > 1) {
      ctx.save();
      ctx.beginPath();
      coords.forEach(([x, y], idx) => idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.lineTo(coords[coords.length - 1][0], pad.top + plotH);
      ctx.lineTo(coords[0][0], pad.top + plotH);
      ctx.closePath();
      ctx.globalAlpha = 0.10;
      ctx.fillStyle = col;
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    if (s.dashed) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    coords.forEach(([x, y], idx) => idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.stroke();
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (const [x, y, v] of coords) {
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = cSurface;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = col;
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.fillText(metricDef.format(v), x, y - 7);
    }
  }
}

// ---------- Tab 2: changes and problems (side-by-side diff by default) ----------

function evoSOPBuildSplitRows(lines) {
  const rows = [];
  let oldNo = 0;
  let newNo = 0;
  let i = 0;
  while (i < lines.length) {
    const [kind, text] = lines[i];
    if (kind === 'ctx') {
      oldNo++;
      newNo++;
      rows.push({
        left: { kind: 'ctx', no: oldNo, text },
        right: { kind: 'ctx', no: newNo, text },
      });
      i++;
      continue;
    }
    const dels = [];
    const adds = [];
    while (i < lines.length && lines[i][0] === 'del') {
      oldNo++;
      dels.push({ kind: 'del', no: oldNo, text: lines[i][1] });
      i++;
    }
    while (i < lines.length && lines[i][0] === 'add') {
      newNo++;
      adds.push({ kind: 'add', no: newNo, text: lines[i][1] });
      i++;
    }
    const count = Math.max(dels.length, adds.length);
    for (let k = 0; k < count; k++) {
      rows.push({
        left: dels[k] || { kind: 'empty', no: '', text: '' },
        right: adds[k] || { kind: 'empty', no: '', text: '' },
      });
    }
  }
  return rows;
}

function evoSOPSplitDiffHTML(lines) {
  const rows = evoSOPBuildSplitRows(lines || []);
  const cell = (c, side) => {
    const sign = c.kind === 'del' ? '−' : c.kind === 'add' ? '+' : ' ';
    return `<div class="evo-sop-split-cell is-${c.kind} is-${side}"><span class="evo-sop-split-no">${c.no}</span><span class="evo-sop-split-sign" aria-hidden="true">${sign}</span><code>${escapeHTML(c.text || ' ')}</code></div>`;
  };
  return `<div class="evo-sop-split-diff" role="group" aria-label="${lfT('左右对比差异', 'Side-by-side diff')}">
    <div class="evo-sop-split-head"><span>${lfT('修改前（原版）', 'Before (original)')}</span><span>${lfT('修改后（候选版）', 'After (candidate)')}</span></div>
    <div class="evo-sop-split-body">${rows.map(r => `<div class="evo-sop-split-row">${cell(r.left, 'left')}${cell(r.right, 'right')}</div>`).join('')}</div>
  </div>`;
}

function evoSOPInlineDiffHTML(lines) {
  return `<div class="evo-diff evo-sop-compact-diff" role="group" aria-label="${lfT('文件改动差异', 'File change diff')}">
    ${(lines || []).map(([kind, line]) => {
      const sign = kind === 'add' ? '+' : kind === 'del' ? '−' : ' ';
      return `<div class="evo-diff-line ${escapeHTML(kind)}"><span class="evo-diff-sign" aria-hidden="true">${sign}</span><code>${escapeHTML(line || ' ')}</code></div>`;
    }).join('')}
  </div>`;
}

function evoSOPExternalEditsCardHTML(edits, editIndex, diffMode) {
  const idx = Math.min(Math.max(0, Number(editIndex) || 0), edits.length - 1);
  const active = edits[idx] || edits[0];
  if (!active) return '';
  const when = evoTime(active.createdAt) ? relativeTime(active.createdAt) : '';
  return `<div class="evo-sop-diff-card">
    <div class="evo-sop-file-bar" role="tablist" aria-label="${lfT('外部修改记录', 'External edit history')}">
      <div class="evo-sop-file-tabs">
        ${edits.map((ed, i) => `<button type="button" role="tab" class="evo-sop-file-tab" data-evo-sop-edit="${i}" aria-selected="${i === idx}">${evoSOPSourceBadge(ed.source)}<span class="mono">${escapeHTML(ed.diff?.path || ed.assetId)}</span><small>v${ed.version}</small></button>`).join('')}
      </div>
      <div class="evo-sop-file-actions">
        ${when ? `<span class="evo-sop-edit-time">${escapeHTML(when)}</span>` : ''}
        <div class="evo-sop-seg" role="group" aria-label="${lfT('差异展示方式', 'Diff view')}">
          <button type="button" data-evo-sop-diff-mode="split" aria-pressed="${diffMode === 'split'}">${lfT('左右对比', 'Side by side')}</button>
          <button type="button" data-evo-sop-diff-mode="inline" aria-pressed="${diffMode === 'inline'}">${lfT('行内视图', 'Inline')}</button>
        </div>
      </div>
    </div>
    ${diffMode === 'split' ? evoSOPSplitDiffHTML(active.diff?.lines) : evoSOPInlineDiffHTML(active.diff?.lines)}
  </div>`;
}

function evoSOPChangeTabHTML(view, d) {
  const bm = d.batchMetrics || d.latestMetrics || {};
  const problems = d.problems || [];
  const files = d.changeFiles || [];
  const edits = d.recentEdits || [];
  const activeFile = files[view.fileIndex] || files[0] || null;
  const prop = d.activeProposal || d.lastProposal;
  const diffMode = view.diffMode === 'inline' ? 'inline' : 'split';

  const batchStrip = `<section class="evo-sop-batch-summary" aria-label="${lfT('本批统计证据', 'Batch statistics evidence')}">
    <div><small>${lfT('本批样本', 'Batch samples')}</small><b>${lfT(`${bm.runs || 0} 次`, `${bm.runs || 0} runs`)}</b></div>
    <div><small>${lfT('总 Token 消耗', 'Total tokens')}</small><b>${escapeHTML(evoSOPFormatTokens(bm.totalTokens))}</b></div>
    <div><small>${lfT('总工具调用', 'Total tool calls')}</small><b>${lfT(`${bm.totalTools || 0} 次`, `${bm.totalTools || 0} calls`)}</b></div>
    <div><small>${lfT('平均耗时', 'Avg time')}</small><b>${escapeHTML(evoSOPFormatSec(bm.avgDuration))}</b></div>
    <div><small>${lfT('一次成功率', 'First-pass success rate')}</small><b>${bm.runs > 0 ? `${Math.round((bm.cleanRate || 0) * 100)}%` : '—'}</b></div>
  </section>`;

  const normPrefs = evoSOPNormalizePrefs(d.preferences);
  const problemHTML = problems.length
    ? `<div class="evo-sop-problem-list">${problems.map(item => {
        const pref = EVO_SOP_PREF_MAP[item.key];
        const rankIdx = normPrefs.indexOf(item.key);
        const short = evoSOPPrefText(item.key, 'short');
        const badgeText = pref ? (rankIdx >= 0 ? `P${rankIdx + 1} · ${short}` : short) : '';
        const badgeTone = rankIdx === 0 ? 'info' : '';
        return `<article class="evo-sop-problem-card">
          <div class="evo-sop-problem-head">
            ${badgeText ? kbBadge(escapeHTML(badgeText), badgeTone) : ''}
            <b>${escapeHTML(item.title)}</b>
            <span class="evo-sop-problem-hits">${lfT(`出现 ${item.hits || 1} 次${item.runs ? ` · ${item.runs} 次运行` : ''}`, `Seen ${item.hits || 1} time${(item.hits || 1) === 1 ? '' : 's'}${item.runs ? ` · ${item.runs} run${item.runs === 1 ? '' : 's'}` : ''}`)}</span>
          </div>
          ${item.detail ? `<p>${escapeHTML(item.detail)}</p>` : ''}
          ${item.fix ? `<p class="evo-sop-problem-fix">${lfT('对应优化：', 'Fix: ')}${escapeHTML(item.fix)}</p>` : ''}
        </article>`;
      }).join('')}</div>`
    : `<div class="evo-sop-empty-card">${lfT('本轮暂未扫描出重复步骤、工具反复调用或失败问题。', 'No repeated steps, repeated tool calls or failures were found this round.')}</div>`;

  const diffHTML = activeFile
    ? `<div class="evo-sop-diff-card"><div class="evo-sop-file-bar" role="tablist" aria-label="${lfT('修改的文件', 'Changed files')}">
        <div class="evo-sop-file-tabs">
          ${files.map((f, idx) => `<button type="button" role="tab" class="evo-sop-file-tab" data-evo-sop-file="${idx}" aria-selected="${idx === (view.fileIndex || 0)}"><span class="mono">${escapeHTML(f.path)}</span>${f.assetName ? `<small>${escapeHTML(f.assetName)}</small>` : ''}</button>`).join('')}
        </div>
        <div class="evo-sop-file-actions">
          <div class="evo-sop-seg" role="group" aria-label="${lfT('差异展示方式', 'Diff view')}">
            <button type="button" data-evo-sop-diff-mode="split" aria-pressed="${diffMode === 'split'}">${lfT('左右对比', 'Side by side')}</button>
            <button type="button" data-evo-sop-diff-mode="inline" aria-pressed="${diffMode === 'inline'}">${lfT('行内视图', 'Inline')}</button>
          </div>
          ${prop?.id ? `<button type="button" class="kb-btn quiet small" data-evo-proposal="${escapeHTML(prop.id)}">${lfT('查看完整提案', 'View full proposal')} ↗</button>` : ''}
        </div>
      </div>
      ${diffMode === 'split' ? evoSOPSplitDiffHTML(activeFile.lines) : evoSOPInlineDiffHTML(activeFile.lines)}</div>`
    : edits.length
      ? evoSOPExternalEditsCardHTML(edits, view.editIndex, diffMode)
      : `<div class="evo-sop-empty-card">${lfT(`本轮尚未生成修改文件；当运行达到 ${Number(d.batchSize) || 10} 次、点击「立即发起优化」，或通过 Chatbot / 手动修改关联角色与规则后，这里会展示左右对比 Diff。`,
        `No files have been changed this round yet. A side-by-side diff appears here once ${Number(d.batchSize) || 10} runs finish, you click "Optimize now", or the linked roles and rules are edited in Chatbot or by hand.`)}</div>`;

  const extraExternalSection = activeFile && edits.length
    ? `<section class="evo-sop-section">
        <h3>${lfT('外部修改记录（Chatbot / 手动）', 'External edit history (Chatbot / manual)')}</h3>
        ${evoSOPExternalEditsCardHTML(edits, view.editIndex, diffMode)}
      </section>`
    : '';

  return `<div class="evo-sop-change-wrap">
    ${batchStrip}
    <section class="evo-sop-section">
      <h3>${lfT('本轮发现的问题', 'Problems found this round')}</h3>
      ${problemHTML}
    </section>
    <section class="evo-sop-section">
      <h3>${activeFile ? lfT('本次修改的文件', 'Files changed this round') : edits.length ? lfT('最近修改的文件（Chatbot / 手动）', 'Recently changed files (Chatbot / manual)') : lfT('本次修改的文件', 'Files changed this round')}</h3>
      ${diffHTML}
    </section>
    ${extraExternalSection}
  </div>`;
}

// ---------- LOOP detail actions ----------

async function evoSOPStartGray(proposalId, btn) {
  const view = evoSOPState.view;
  if (!view || !proposalId) return;
  if (!await afConfirm({
    title: lfT('开始灰度验证', 'Start canary'),
    message: lfT('将以 50% 流量让新运行试用候选修改稿，其余 50% 保持当前生效版本作为对照。确认开始灰度？', 'The candidate draft will be tried on 50% of new runs, while the other 50% stay on the current live version as a control. Start the canary?'),
    confirmText: lfT('开始灰度', 'Start canary'),
  })) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/evolution/proposals/${encodeURIComponent(proposalId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'canary', percent: 50, minRuns: 5 }),
    });
    toast(lfT('已进入灰度验证', 'Canary started'), 'ok');
    await evoRefresh();
    if (evoSOPState.view === view) await evoSOPLoadDetail(view);
  } catch (err) {
    toast(err.message, 'err');
    if (btn?.isConnected) btn.disabled = false;
  }
}

async function evoSOPStopGray(proposalId, btn) {
  const view = evoSOPState.view;
  if (!view || !proposalId) return;
  const note = await afPrompt({
    title: lfT('停止灰度', 'Stop canary'),
    message: lfT('停止后新运行将全部恢复使用当前正式版本。原因（可选）：', 'After stopping, all new runs go back to the current released version. Reason (optional):'),
    defaultValue: '',
  });
  if (note === null || note === undefined) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/evolution/proposals/${encodeURIComponent(proposalId)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ note: String(note).trim() }),
    });
    toast(lfT('已停止灰度', 'Canary stopped'), 'ok');
    await evoRefresh();
    if (evoSOPState.view === view) await evoSOPLoadDetail(view);
  } catch (err) {
    toast(err.message, 'err');
    if (btn?.isConnected) btn.disabled = false;
  }
}

async function evoSOPPublishGray(proposalId, nextVer, ready, btn) {
  const view = evoSOPState.view;
  if (!view || !proposalId || !ready) return;
  const msg = lfT(`确认将候选方案全量发布为 ${nextVer}？发布后所有新运行将使用新版，并开启下一轮统计周期。`,
    `Publish the candidate to everyone as ${nextVer}? All new runs will use it, and the next statistics period starts.`);
  if (!await afConfirm({ title: lfT(`发布 ${nextVer}`, `Publish ${nextVer}`), message: msg, confirmText: lfT(`确认发布 ${nextVer}`, `Publish ${nextVer}`) })) return;
  if (btn) btn.disabled = true;
  try {
    await api(`/api/evolution/proposals/${encodeURIComponent(proposalId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ note: lfT(`灰度确认发布 ${nextVer}`, `Canary approved: published ${nextVer}`) }),
    });
    toast(lfT(`已发布 ${nextVer}，开启下一轮监测`, `Published ${nextVer}. Monitoring the next round.`), 'ok');
    await evoRefresh();
    if (evoSOPState.view === view) await evoSOPLoadDetail(view);
  } catch (err) {
    toast(err.message, 'err');
    if (btn?.isConnected) btn.disabled = false;
  }
}

async function evoSOPTriggerOptimize(workflowId, btn) {
  const view = evoSOPState.view;
  const pid = evoProjectId();
  if (!pid || !workflowId || evoSOPState.busyIds.has(workflowId)) return;
  evoSOPState.busyIds.add(workflowId);
  if (view && view.workflowId === workflowId) {
    view.actionNotice = null;
    evoSOPRenderDetail();
  } else if (btn) {
    btn.disabled = true;
    btn.textContent = lfT('正在发起…', 'Starting…');
  }
  try {
    const res = await api(`/api/evolution/sops/${encodeURIComponent(workflowId)}/optimize`, {
      method: 'POST',
      body: JSON.stringify({ projectId: pid }),
    });
    evoSOPState.busyIds.delete(workflowId);
    if (res?.status === 'queued' || res?.status === 'busy') {
      const msg = res.message || lfT('该 LOOP 关联角色当前已有进行中的优化或处于发布后观察期，请等待其结束后再试。', 'A role linked to this LOOP already has an optimization in progress or is in its post-release observation period. Wait for it to finish and try again.');
      if (view && evoSOPState.view === view) {
        view.actionNotice = { title: res?.status === 'busy' ? lfT('关联角色正被其他优化占用', 'A linked role is in use by another optimization') : lfT('已加入优化排队', 'Added to the optimization queue'), text: msg, tone: 'warn' };
      }
      toast(msg, 'warn');
    } else if (res?.status === 'failed') {
      const msg = res.error || lfT('优化发起失败，请检查模型配置与回放条件', 'Optimization failed to start. Check the model settings and replay conditions');
      if (view && evoSOPState.view === view) {
        view.actionNotice = { title: lfT('优化发起失败', 'Optimization failed to start'), text: msg, tone: 'warn' };
      }
      toast(msg, 'err');
    } else if (res?.workflowId && res.workflowId !== workflowId) {
      const msg = lfT(`关联角色正被另一条 LOOP（${res.workflowId}）的进行中提案占用，当前 LOOP 未启动新优化。`,
        `A linked role is in use by an active proposal of another LOOP (${res.workflowId}), so this LOOP didn't start a new optimization.`);
      if (view && evoSOPState.view === view) {
        view.actionNotice = { title: lfT('关联角色正被其他优化占用', 'A linked role is in use by another optimization'), text: msg, tone: 'warn' };
      }
      toast(msg, 'warn');
    } else {
      if (view && evoSOPState.view === view) view.actionNotice = null;
      toast(lfT('已发起 LOOP 优化，正在生成修改稿并回放验证', 'LOOP optimization started. Generating a draft and replaying it to verify'), 'ok');
    }
    await evoRefresh();
    if (evoSOPState.view === view) await evoSOPLoadDetail(view);
  } catch (err) {
    evoSOPState.busyIds.delete(workflowId);
    const msg = err?.message || lfT('发起优化失败', 'Failed to start the optimization');
    if (view && evoSOPState.view === view) {
      view.actionNotice = { title: lfT('无法发起优化', `Can't start optimization`), text: msg, tone: 'warn' };
      evoSOPRenderDetail();
    }
    toast(msg, 'err');
    if (btn?.isConnected) btn.disabled = false;
  } finally {
    evoSOPState.busyIds.delete(workflowId);
  }
}

// ---------- Event bindings ----------

document.addEventListener('click', e => {
  if (!e.target.closest?.('#evolutionView')) return;

  const filterBtn = e.target.closest('[data-evo-sop-filter]');
  if (filterBtn) {
    evoSOPState.filter = filterBtn.dataset.evoSopFilter;
    evoSOPUpdateList();
    return;
  }
  if (e.target.closest('[data-evo-sop-reset]')) {
    evoSOPState.filter = 'all';
    evoSOPState.q = '';
    const input = $('[data-evo-sop-search]');
    if (input) input.value = '';
    evoSOPUpdateList();
    return;
  }
  const modeBtn = e.target.closest('[data-evo-sop-mode]');
  if (modeBtn) {
    evoSOPState.mode = modeBtn.dataset.evoSopMode === 'assets' ? 'assets' : 'sop';
    evoRender();
    return;
  }
  const prefOpen = e.target.closest('[data-evo-sop-pref-open]');
  if (prefOpen) {
    evoSOPOpenPrefDialog(prefOpen.dataset.evoSopPrefOpen);
    return;
  }
  if (e.target.closest('[data-evo-sop-pref-close]')) {
    const dlg = $('#evoSopPrefDialog');
    if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); }
    return;
  }
  const prefPresetBtn = e.target.closest('[data-evo-sop-pref-preset]');
  if (prefPresetBtn) {
    evoSOPPrefApplyPreset(prefPresetBtn.dataset.evoSopPrefPreset);
    return;
  }
  const prefMoveBtn = e.target.closest('[data-evo-sop-pref-move]');
  if (prefMoveBtn) {
    evoSOPPrefMove(prefMoveBtn.dataset.prefKey, prefMoveBtn.dataset.evoSopPrefMove === 'up' ? -1 : 1);
    return;
  }
  const modelModeBtn = e.target.closest('[data-evo-sop-model-mode]');
  if (modelModeBtn) {
    evoSOPSyncPrefModelUI(modelModeBtn.dataset.evoSopModelMode, evoSOPState.prefTarget?.model || '');
    return;
  }
  const presetBtn = e.target.closest('[data-evo-sop-preset]');
  if (presetBtn) {
    const val = Number(presetBtn.dataset.evoSopPreset) || 10;
    const input = $('#evoSopBatchCustom');
    if (input) input.value = String(val);
    $$('[data-evo-sop-preset]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.evoSopPreset) === val)));
    return;
  }
  const openBtn = e.target.closest('[data-evo-sop-open]');
  if (openBtn) {
    evoOpenSOP(openBtn.dataset.evoSopOpen);
    return;
  }
  if (e.target.closest('[data-evo-sop-back]')) {
    evoCloseSOP(true);
    return;
  }
  if (e.target.closest('[data-evo-sop-reload]') && evoSOPState.view) {
    evoSOPLoadDetail(evoSOPState.view);
    return;
  }
  const tabBtn = e.target.closest('[data-evo-sop-tab]');
  if (tabBtn && evoSOPState.view) {
    evoSOPState.view.tab = tabBtn.dataset.evoSopTab === 'change' ? 'change' : 'trend';
    evoSOPRenderDetail();
    return;
  }
  const scopeBtn = e.target.closest('[data-evo-sop-scope]');
  if (scopeBtn && evoSOPState.view) {
    evoSOPState.view.scope = scopeBtn.dataset.evoSopScope === 'gray' ? 'gray' : 'versions';
    evoSOPRenderDetail();
    return;
  }
  const metricBtn = e.target.closest('[data-evo-sop-metric]');
  if (metricBtn && evoSOPState.view) {
    evoSOPState.view.metric = metricBtn.dataset.evoSopMetric;
    evoSOPRenderDetail();
    return;
  }
  const fileBtn = e.target.closest('[data-evo-sop-file]');
  if (fileBtn && evoSOPState.view) {
    evoSOPState.view.fileIndex = Number(fileBtn.dataset.evoSopFile) || 0;
    evoSOPRenderDetail();
    return;
  }
  const editBtn = e.target.closest('[data-evo-sop-edit]');
  if (editBtn && evoSOPState.view) {
    evoSOPState.view.editIndex = Number(editBtn.dataset.evoSopEdit) || 0;
    evoSOPRenderDetail();
    return;
  }
  const diffModeBtn = e.target.closest('[data-evo-sop-diff-mode]');
  if (diffModeBtn && evoSOPState.view) {
    evoSOPState.view.diffMode = diffModeBtn.dataset.evoSopDiffMode === 'inline' ? 'inline' : 'split';
    evoSOPRenderDetail();
    return;
  }
  const grayExp = e.target.closest('[data-evo-sop-gray-expand]');
  if (grayExp && evoSOPState.view) {
    const id = grayExp.dataset.evoSopGrayExpand;
    evoSOPState.view.expandedGray = evoSOPState.view.expandedGray === id ? null : id;
    evoSOPRenderDetail();
    return;
  }
  const startGray = e.target.closest('[data-evo-sop-start-gray]');
  if (startGray) {
    evoSOPStartGray(startGray.dataset.evoSopStartGray, startGray);
    return;
  }
  const stopGray = e.target.closest('[data-evo-sop-stop-gray]');
  if (stopGray) {
    evoSOPStopGray(stopGray.dataset.evoSopStopGray, stopGray);
    return;
  }
  const pubGray = e.target.closest('[data-evo-sop-publish]');
  if (pubGray) {
    evoSOPPublishGray(pubGray.dataset.evoSopPublish, pubGray.dataset.nextVer || '', pubGray.dataset.ready === '1', pubGray);
    return;
  }
  const optBtn = e.target.closest('[data-evo-sop-optimize]');
  if (optBtn) {
    evoSOPTriggerOptimize(optBtn.dataset.evoSopOptimize, optBtn);
    return;
  }
  const wakeBtn = e.target.closest('[data-evo-sop-wake]');
  if (wakeBtn) {
    evoSOPWake(wakeBtn.dataset.evoSopWake, wakeBtn);
    return;
  }
  if (e.target.closest('[data-evo-budget-open]')) {
    evoSOPOpenBudgetDialog();
    return;
  }
  if (e.target.closest('[data-evo-budget-close]')) {
    const dlg = $('#evoBudgetDialog');
    if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); }
    return;
  }
  const assertOpen = e.target.closest('[data-evo-sop-assert-open]');
  if (assertOpen) {
    evoSOPOpenAssertDialog(assertOpen.dataset.evoSopAssertOpen);
    return;
  }
  if (e.target.closest('[data-evo-sop-assert-close]')) {
    const dlg = $('#evoSopAssertDialog');
    if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); }
    return;
  }
  if (e.target.closest('[data-evo-sop-assert-gen]')) {
    evoSOPGenerateAssertions();
    return;
  }
  const exBtn = e.target.closest('[data-evo-sop-assert-example]');
  if (exBtn) {
    const txt = exBtn.dataset.evoSopAssertExample || '';
    const input = $('#evoSopAssertPrompt');
    if (input) input.value = txt;
    evoSOPGenerateAssertions(txt);
    return;
  }
  if (e.target.closest('[data-evo-sop-assert-suggest]')) {
    evoSOPSuggestAssertions();
    return;
  }
  const addCand = e.target.closest('[data-evo-sop-assert-add-cand]');
  if (addCand && evoSOPState.assertTarget) {
    const idx = Number(addCand.dataset.evoSopAssertAddCand);
    const cand = evoSOPState.assertTarget.candidates?.[idx];
    if (cand?.assertion) {
      const exists = evoSOPState.assertTarget.assertions.some(x => x.expression && x.expression === cand.assertion.expression);
      if (!exists) evoSOPState.assertTarget.assertions.push({ ...cand.assertion, enabled: true });
      evoSOPState.assertTarget.candidates.splice(idx, 1);
      evoSOPRenderAssertDialogBody();
    }
    return;
  }
  const dropCand = e.target.closest('[data-evo-sop-assert-drop-cand]');
  if (dropCand && evoSOPState.assertTarget) {
    const idx = Number(dropCand.dataset.evoSopAssertDropCand);
    evoSOPState.assertTarget.candidates.splice(idx, 1);
    evoSOPRenderAssertDialogBody();
    return;
  }
  const remRule = e.target.closest('[data-evo-sop-assert-remove]');
  if (remRule && evoSOPState.assertTarget) {
    const idx = Number(remRule.dataset.evoSopAssertRemove);
    evoSOPState.assertTarget.assertions.splice(idx, 1);
    evoSOPRenderAssertDialogBody();
    return;
  }
  if (e.target.closest('[data-evo-sop-trace-toggle]') && evoSOPState.view) {
    evoSOPState.view.traceOpen = !evoSOPState.view.traceOpen;
    evoSOPRenderDetail();
    return;
  }
});

document.addEventListener('input', e => {
  if (e.target.matches?.('#evolutionView [data-evo-sop-search]')) {
    evoSOPState.q = e.target.value;
    evoSOPUpdateList();
    return;
  }
  if (e.target.matches?.('#evoSopBatchCustom')) {
    const val = Number(e.target.value);
    $$('[data-evo-sop-preset]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.evoSopPreset) === val)));
  }
});

document.addEventListener('change', e => {
  if (!e.target.closest?.('#evolutionView')) return;
  if (e.target.matches('[data-evo-sop-toggle]')) {
    evoSOPSavePolicy(e.target.dataset.evoSopToggle, { enabled: !!e.target.checked }, e.target);
    return;
  }
  if (e.target.matches('#evoSopPrefOptions input[type="checkbox"]')) {
    evoSOPPrefToggle(e.target.value, !!e.target.checked);
  }
});

let evoSOPDragPrefKey = '';
document.addEventListener('dragstart', e => {
  const row = e.target.closest?.('#evoSopPrefOptions .evo-sop-pref-option[draggable="true"]');
  if (!row) return;
  evoSOPDragPrefKey = row.dataset.prefKey || '';
  row.classList.add('is-dragging');
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', evoSOPDragPrefKey);
  }
});
document.addEventListener('dragover', e => {
  const row = e.target.closest?.('#evoSopPrefOptions .evo-sop-pref-option[draggable="true"]');
  if (!row || !evoSOPDragPrefKey) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  $$('#evoSopPrefOptions .evo-sop-pref-option.is-drag-over').forEach(el => {
    if (el !== row) el.classList.remove('is-drag-over');
  });
  if (row.dataset.prefKey !== evoSOPDragPrefKey) row.classList.add('is-drag-over');
});
document.addEventListener('dragleave', e => {
  const row = e.target.closest?.('#evoSopPrefOptions .evo-sop-pref-option.is-drag-over');
  if (row && !row.contains(e.relatedTarget)) row.classList.remove('is-drag-over');
});
document.addEventListener('drop', e => {
  const row = e.target.closest?.('#evoSopPrefOptions .evo-sop-pref-option[draggable="true"]');
  if (!row || !evoSOPDragPrefKey) return;
  e.preventDefault();
  const toKey = row.dataset.prefKey || '';
  const fromKey = evoSOPDragPrefKey;
  evoSOPDragPrefKey = '';
  if (fromKey && toKey && fromKey !== toKey) evoSOPPrefReorder(fromKey, toKey);
});
document.addEventListener('dragend', () => {
  evoSOPDragPrefKey = '';
  $$('#evoSopPrefOptions .evo-sop-pref-option').forEach(el => el.classList.remove('is-dragging', 'is-drag-over'));
});

document.addEventListener('keydown', e => {
  // Enter that commits an IME candidate (e.g. pinyin) is not a submit.
  if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && e.target?.id === 'evoSopAssertPrompt') {
    e.preventDefault();
    evoSOPGenerateAssertions();
  }
});

document.addEventListener('submit', async e => {
  if (e.target?.id === 'evoSopAssertForm') {
    e.preventDefault();
    await evoSOPSaveAssertions($('#evoSopAssertSave'));
    return;
  }
  if (e.target?.id === 'evoBudgetForm') {
    e.preventDefault();
    const daily = Math.max(0, Math.round(Number($('#evoBudgetDaily')?.value) || 0));
    const monthly = Math.max(0, Math.round(Number($('#evoBudgetMonthly')?.value) || 0));
    const saved = await evoSOPSaveBudget(daily, monthly, $('#evoBudgetSave'));
    if (saved) {
      const dlg = $('#evoBudgetDialog');
      if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); }
    }
    return;
  }
  if (e.target?.id !== 'evoSopPrefForm') return;
  e.preventDefault();
  const target = evoSOPState.prefTarget;
  if (!target) return;
  const prefs = (target.preferences || []).filter(k => !!EVO_SOP_PREF_MAP[k]);
  if (!prefs.length) {
    toast(lfT('请至少选择一项作为 P1 主目标', 'Select at least one priority as the P1 goal'), 'warn');
    return;
  }
  const batchSize = Math.max(1, Math.min(100, Math.round(Number($('#evoSopBatchCustom')?.value) || 10)));
  let model = '';
  if (target.modelMode === 'custom') {
    model = String($('#evoSopModelPickerHost [data-feature-model]')?.value || target.model || '').trim();
  }
  const saveBtn = $('#evoSopPrefSave');
  const saved = await evoSOPSavePolicy(target.workflowId, { preferences: prefs, batchSize, model }, saveBtn);
  if (saved) {
    const dlg = $('#evoSopPrefDialog');
    if (dlg) { if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open'); }
  }
});

if (typeof window !== 'undefined' && typeof MutationObserver !== 'undefined') {
  window.addEventListener('resize', () => {
    if (evoSOPState.view?.detail && evoSOPState.view.tab === 'trend') evoSOPDrawTrendChart(evoSOPState.view);
  });
  new MutationObserver(() => {
    if (evoSOPState.view?.detail && evoSOPState.view.tab === 'trend') evoSOPDrawTrendChart(evoSOPState.view);
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
