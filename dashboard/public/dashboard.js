// Sales Intelligence Dashboard — frontend logic
//
// What this file does:
//   1. Fetches JSON from each of the four backend API endpoints
//   2. Renders KPI numbers, charts (Chart.js), and tables
//   3. Re-fetches when the user clicks the Refresh button
//
// The backend already does all the SOQL work. This file only
// renders what the backend returns.

// ============================================================
// Advantive brand colors (must match styles.css)
// ============================================================
const BRAND = {
  navy: '#3B2845',
  orange: '#F58220',
  sky: '#C8E6ED',
  lightBlue: '#C8E6ED',
  text: '#353A45',
  muted: '#999999',
  rule: '#E7E6E6',
  panel: '#FFFFFF',
  white: '#FFFFFF',
  // Health-band palette for charts:
  healthy: '#999999',   // neutral gray
  watch:   '#C8E6ED',   // frost
  atRisk:  '#F58220',   // orange
  critical:'#C0392B',   // red
};

// ============================================================
// Helpers
// ============================================================

// Format a number as USD with M/K suffixes (e.g. 354800000 → "$354.8M").
function fmtUsd(n) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

function fmtInt(n) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  return n.toLocaleString('en-US');
}

function fmtPct(n) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  return `${n}%`;
}

// Set the text content of an element by id, or do nothing if missing.
function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

// Fetch JSON from a backend endpoint, with basic error logging.
async function fetchJSON(url) {
  const r = await fetch(url);
  if (!r.ok) {
    const text = await r.text();
    throw new Error(`${url} → ${r.status} ${r.statusText}: ${text}`);
  }
  return r.json();
}

// ============================================================
// Scope filter (All / by GM / by Sales Manager)
// ============================================================
// The selected scope is persisted in localStorage so it survives
// refreshes. withScope() appends ?scope=<userId> to data endpoints.

function getScope() {
  return localStorage.getItem('dashboardScope') || 'all';
}

function withScope(url) {
  const s = getScope();
  if (!s || s === 'all') return url;
  return url + (url.includes('?') ? '&' : '?') + 'scope=' + encodeURIComponent(s);
}

// ============================================================
// Quarter filter (calendar quarters)
// ============================================================
// A "" selection means "Current (rolling)" — today's behavior, no
// qstart/qend appended. Any other selection is a "YYYY-MM-DD|YYYY-MM-DD"
// range string that withScopeQ() appends as &qstart=&qend= to the
// HISTORY endpoints only.

// Build the list of quarter options from today's date. Always the four
// calendar quarters of the current year; plus next-year Q1 when we're in
// Q4, and previous-year Q4 when we're in Q1. Returned chronologically.
function buildQuarterOptions(date) {
  const d = date || new Date();
  const year = d.getFullYear();
  const q = Math.floor(d.getMonth() / 3); // 0..3 (Q1..Q4)

  // Quarter n (0..3) of a given year: label + date range.
  const QLABELS = ['Jan–Mar', 'Apr–Jun', 'Jul–Sep', 'Oct–Dec'];
  const QSTART = ['01-01', '04-01', '07-01', '10-01'];
  const QEND   = ['03-31', '06-30', '09-30', '12-31'];
  const makeQ = (y, n) => ({
    label: `${QLABELS[n]} ${y}`,
    start: `${y}-${QSTART[n]}`,
    end: `${y}-${QEND[n]}`,
    value: `${y}-${QSTART[n]}|${y}-${QEND[n]}`,
  });

  const out = [];
  // Previous-year Q4 if we're in Q1.
  if (q === 0) out.push(makeQ(year - 1, 3));
  // All four quarters of the current year.
  for (let n = 0; n < 4; n++) out.push(makeQ(year, n));
  // Next-year Q1 if we're in Q4.
  if (q === 3) out.push(makeQ(year + 1, 0));

  return out;
}

function getQuarter() {
  return localStorage.getItem('dashQuarter') || '';
}

// Parse the stored "YYYY-MM-DD|YYYY-MM-DD" selection into {start,end},
// or null for the "Current (rolling)" default.
function getQuarterRange() {
  const v = getQuarter();
  if (!v || v.indexOf('|') === -1) return null;
  const [start, end] = v.split('|');
  if (!start || !end) return null;
  return { start, end };
}

// withScope + (quarter selected ? &qstart=&qend= : ''). Use ONLY for the
// history endpoints, never for renewals/pipeline-by-month/activity/scope
// options/top-KPI fetches.
function withScopeQ(url) {
  let out = withScope(url);
  const r = getQuarterRange();
  if (r) {
    out += (out.includes('?') ? '&' : '?') +
      'qstart=' + encodeURIComponent(r.start) +
      '&qend=' + encodeURIComponent(r.end);
  }
  return out;
}

// Tracks whether the most recent batch of panel loads hit a truncated
// (capped) subtree, so the summary can warn about possible undercounts.
let scopeWasTruncated = false;

// Label for the currently-selected scope option (for the summary text).
function currentScopeLabel() {
  const sel = document.getElementById('scopeFilter');
  if (!sel) return 'Org-wide';
  const opt = sel.options[sel.selectedIndex];
  return opt ? opt.textContent : 'Org-wide';
}

// Update the #scopeSummary text based on the current selection and
// whether any panel reported a truncated subtree.
function updateScopeSummary() {
  const summary = document.getElementById('scopeSummary');
  if (!summary) return;
  const s = getScope();
  let text = (!s || s === 'all') ? 'Org-wide' : `Scoped to: ${currentScopeLabel()}`;
  if (scopeWasTruncated) {
    text += ' (large org — results capped, may undercount)';
  }
  summary.textContent = text;
}

// ============================================================
// Chart instances (kept so we can destroy/redraw on refresh)
// ============================================================
let charts = {
  stage: null,
  hygiene: null,
  winLoss: null,
  renewalBucket: null,
  forecastCategory: null,
  productBrand: null,
  byRep: null,
};

// Salesforce Lightning record link base
const SF_BASE = 'https://advantive.lightning.force.com/lightning/r';
function sfOppLink(id) { return `${SF_BASE}/Opportunity/${id}/view`; }
function sfAcctLink(id) { return `${SF_BASE}/Account/${id}/view`; }
function sfUserLink(id) { return `${SF_BASE}/User/${id}/view`; }

// Format a Salesforce CloseDate string ("2026-08-15") as mm/dd/yyyy.
function fmtDate(s) {
  if (!s) return '—';
  const [y, m, d] = s.split('-');
  return `${m}/${d}/${y}`;
}

// Current calendar-aligned fiscal-quarter label from today's date,
// e.g. "Apr–Jun 2026" (Q1 Jan–Mar, Q2 Apr–Jun, Q3 Jul–Sep, Q4 Oct–Dec).
// THIS_FISCAL_QUARTER is calendar-aligned for this org.
function currentQuarterLabel(date) {
  const d = date || new Date();
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const q = Math.floor(d.getMonth() / 3); // 0..3
  const startMon = MONTHS[q * 3];
  const endMon = MONTHS[q * 3 + 2];
  return `${startMon}–${endMon} ${d.getFullYear()}`;
}

// Label for the ACTUAL window a quarter-affected panel is showing.
// When a quarter is selected in #quarterFilter, returns that option's
// visible text (e.g. "Jul–Sep 2026"). Otherwise returns rollingDefault
// (e.g. "Last 90 Days", "This Quarter", "Next 9 Months").
function windowLabel(rollingDefault) {
  const r = getQuarterRange();
  if (!r) return rollingDefault;
  const sel = document.getElementById('quarterFilter');
  if (sel && sel.selectedIndex >= 0) {
    const opt = sel.options[sel.selectedIndex];
    if (opt && opt.value) return opt.textContent;
  }
  return rollingDefault;
}

function destroyChart(key) {
  if (charts[key]) {
    charts[key].destroy();
    charts[key] = null;
  }
}

// ============================================================
// Render: Deal Risk — Top Open Deals at Risk
// ============================================================
// ============================================================
// Reusable sortable table
// ------------------------------------------------------------
// Renders a <table> whose column headers can be clicked to sort. Text columns
// sort A→Z; number/date columns sort high→low first; clicking the active
// header reverses. Each table keeps its own state (keyed by a stable id), and
// a single delegated click handler re-sorts in place. Column def:
//   { key, label, kind:'text'|'num'|'date', get(r), cell(r)->'<td>…</td>',
//     align?:'center', title? }
const _sortableTables = {};

function sortableTableHtml(records, columns, opts) {
  opts = opts || {};
  const id = opts.id || ('st-' + Math.random().toString(36).slice(2));
  _sortableTables[id] = {
    records: (records || []).slice(),
    columns,
    sortKey: null,           // null → keep the order records arrived in
    sortDir: 1,
    spaced: !!opts.spaced,
  };
  return `<table id="${id}" class="drill-table${opts.spaced ? ' drill-table--spaced' : ''}">${_sortableInner(id)}</table>`;
}

function _sortableInner(id) {
  const st = _sortableTables[id];
  let rows = st.records.slice();
  if (st.sortKey) {
    const col = st.columns.find(c => c.key === st.sortKey);
    rows.sort((a, b) => {
      let av = col.get(a), bv = col.get(b);
      if (col.kind === 'text') {
        av = String(av == null ? '' : av).toLowerCase();
        bv = String(bv == null ? '' : bv).toLowerCase();
        if (av < bv) return -1 * st.sortDir;
        if (av > bv) return 1 * st.sortDir;
        return 0;
      }
      return ((av || 0) - (bv || 0)) * st.sortDir;
    });
  }
  const head = st.columns.map(c => {
    const arrow = (c.key === st.sortKey)
      ? `<span class="sort-ind">${st.sortDir === 1 ? '▲' : '▼'}</span>`
      : ' <span class="sort-ind sort-none">⇅</span>';
    const align = c.align === 'center' ? ' style="text-align:center"' : '';
    const title = c.title ? ` title="${c.title}"` : '';
    return `<th class="sortable" data-st="${id}" data-key="${c.key}"${align}${title}>${c.label}${arrow}</th>`;
  }).join('');
  const body = st.records.length
    ? rows.map(r => '<tr>' + st.columns.map(c => c.cell(r)).join('') + '</tr>').join('')
    : '';
  return `<thead><tr>${head}</tr></thead><tbody>${body}</tbody>`;
}

// Delegated: click a sortable header → re-sort that table in place.
document.body.addEventListener('click', (e) => {
  const th = e.target.closest && e.target.closest('th.sortable[data-st]');
  if (!th) return;
  const id = th.dataset.st;
  const st = _sortableTables[id];
  if (!st) return;
  const key = th.dataset.key;
  const col = st.columns.find(c => c.key === key);
  if (st.sortKey === key) st.sortDir = -st.sortDir;          // same header → reverse
  else { st.sortKey = key; st.sortDir = (col.kind === 'text') ? 1 : -1; }  // text A→Z; num/date high→low
  const table = document.getElementById(id);
  if (table) table.innerHTML = _sortableInner(id);
});

async function renderDealRisk() {
  const body = document.getElementById('deal-risk-body');
  if (!body) return;

  const data = await fetchJSON(withScopeQ('/api/deal-risk'));
  if (data.scopeTruncated) scopeWasTruncated = true;

  const deals = data.deals || [];
  const summary = data.summary || { flagged: 0, scanned: 0 };

  let summaryText = `${fmtInt(summary.flagged)} open ${summary.flagged === 1 ? 'deal' : 'deals'} flagged`;
  if (data.capped) summaryText += ' (top 2000 scanned)';
  if (data.scopeTruncated) summaryText += ' · large org, results may be partial';

  if (deals.length === 0) {
    body.innerHTML = `
      <div class="deal-risk-summary">${escapeHtml(summaryText)}</div>
      <div class="drill-empty">No at-risk open deals in this scope.</div>
    `;
    return;
  }

  const columns = [
    { key: 'deal', label: 'Deal', kind: 'text', get: d => d.name || d.id || '',
      cell: d => `<td><a class="dr-deal" href="${d.url}" target="_blank">${escapeHtml(d.name || d.id)}</a></td>` },
    { key: 'account', label: 'Account', kind: 'text', get: d => d.account || '',
      cell: d => `<td>${d.accountId ? `<a class="dr-account" href="${sfAcctLink(d.accountId)}" target="_blank">${escapeHtml(d.account || '—')}</a>` : escapeHtml(d.account || '—')}</td>` },
    { key: 'owner', label: 'Owner', kind: 'text', get: d => d.owner || '',
      cell: d => `<td>${d.ownerId ? `<a class="dr-owner" href="${sfUserLink(d.ownerId)}" target="_blank">${escapeHtml(d.owner || '—')}</a>` : escapeHtml(d.owner || '—')}</td>` },
    { key: 'amount', label: 'Amount', kind: 'num', get: d => d.amount || 0,
      cell: d => `<td>${fmtUsd(d.amount)}</td>` },
    { key: 'close', label: 'Close Date', kind: 'date', get: d => d.closeDate ? Date.parse(d.closeDate) : 0,
      cell: d => `<td>${fmtDate(d.closeDate)}</td>` },
    { key: 'flags', label: 'Risk flags', kind: 'num', get: d => (d.flags || []).length,
      title: 'Sort by number of risk flags',
      cell: d => `<td><div class="risk-badges">${(d.flags || []).map(f => `<span class="risk-badge">${escapeHtml(f)}</span>`).join('')}</div></td>` },
  ];

  body.innerHTML = `
    <div class="deal-risk-summary">${escapeHtml(summaryText)}</div>
    ${sortableTableHtml(deals, columns, { id: 'st-dealrisk' })}
  `;
}

// ============================================================
// Render: Pipeline by Close Month (replaces old Pipeline Health chart)
// ============================================================
async function renderPipelineByMonth() {
  // Hit /api/pipeline-health for the headline KPI numbers
  const healthData = await fetchJSON(withScope('/api/pipeline-health'));
  if (healthData.scopeTruncated) scopeWasTruncated = true;
  const nb = healthData.newbiz || { usd: 0, deals: 0 };
  const rn = healthData.renewal || { usd: 0, deals: 0 };
  setText('kpi-newbiz-usd', fmtUsd(nb.usd));
  setText('kpi-newbiz-deals', `${fmtInt(nb.deals)} deals`);
  setText('kpi-renewal-usd', fmtUsd(rn.usd));
  setText('kpi-renewal-deals', `${fmtInt(rn.deals)} deals · next 12 mo`);

  setText('title-pipeline-month', `Pipeline by Close Month — ${windowLabel('This Quarter')}`);

  // Hit /api/pipeline-by-close-month for the bar chart
  const data = await fetchJSON(withScopeQ('/api/pipeline-by-close-month'));
  if (data.scopeTruncated) scopeWasTruncated = true;
  const months = data.months || [];

  destroyChart('stage');
  const ctxEl = document.getElementById('chart-pipeline-by-month');
  if (!ctxEl || months.length === 0) return;

  charts.stage = new Chart(ctxEl, {
    type: 'bar',
    data: {
      labels: months.map(m => m.label),
      datasets: [{
        label: 'Opportunities closing',
        data: months.map(m => m.count),
        backgroundColor: BRAND.sky,
        borderColor: BRAND.navy,
        borderWidth: 1,
        borderRadius: 4,
        // Stash the month key for click handling
        monthKeys: months.map(m => m.month),
        usdValues: months.map(m => m.usd),
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (item) => {
              const usd = months[item.dataIndex].usd;
              return [
                `${fmtInt(item.parsed.y)} opportunities`,
                `${fmtUsd(usd)} USD pipeline`,
              ];
            }
          }
        }
      },
      scales: {
        x: { ticks: { color: BRAND.text } },
        y: { beginAtZero: true, ticks: { color: BRAND.text, precision: 0 } }
      },
      onClick: (evt, items) => {
        if (!items || items.length === 0) return;
        const idx = items[0].index;
        const m = months[idx];
        if (!m) return;
        const ym = m.month.replace('-', '_'); // "2026_07"
        const type = `close_month_${ym}`;
        const panel = document.getElementById('drill-close-month');
        if (!panel) return;
        // Toggle: if same month already open, close
        if (panel.dataset.openType === type && !panel.classList.contains('hidden')) {
          panel.classList.add('hidden');
          panel.innerHTML = '';
          delete panel.dataset.openType;
          return;
        }
        panel.innerHTML = `<div class="drill-empty">Loading ${m.label}…</div>`;
        panel.classList.remove('hidden');
        panel.dataset.openType = type;
        fetchJSON(withScopeQ(`/api/drill-through?type=${encodeURIComponent(type)}`))
          .then(d => renderDrillTable(panel, type, `Closing ${m.label}`, d.records || []))
          .catch(err => { panel.innerHTML = `<div class="drill-empty">Could not load — ${err.message}</div>`; });
      },
      onHover: (evt, items) => {
        evt.native.target.style.cursor = items && items.length ? 'pointer' : 'default';
      },
    }
  });
}

// ============================================================
// Render: Sales Cycle Length
// ============================================================
async function renderSalesCycle() {
  const data = await fetchJSON(withScopeQ('/api/sales-cycle'));
  if (data.scopeTruncated) scopeWasTruncated = true;

  setText('title-sales-cycle', `Sales Cycle Length — ${windowLabel('Last 90 Days')}`);

  function fmtDays(n) {
    if (n === null || n === undefined) return '—';
    return `${n} days`;
  }

  // New Business
  const nb = data.new_business;
  setText('cycle-nb-avg', `${fmtDays(nb.avg_days)} (${nb.count} deals)`);
  setText('cycle-nb-median', fmtDays(nb.median_days));
  setText('cycle-nb-won', `${fmtDays(nb.won_avg_days)} (${nb.won_count} deals)`);
  setText('cycle-nb-lost', `${fmtDays(nb.lost_avg_days)} (${nb.lost_count} deals)`);

  // At-risk open deals: currently-open New Business deals already
  // older than the typical lost-deal cycle. Forward-looking — these
  // are the deals most likely to slip away if not triaged.
  if (nb.at_risk_count !== null && nb.at_risk_count !== undefined) {
    const noun = nb.at_risk_count === 1 ? 'deal' : 'deals';
    setText(
      'cycle-nb-gap',
      `${fmtInt(nb.at_risk_count)} open ${noun} past ${nb.at_risk_threshold_days}-day mark`
    );
  } else {
    setText('cycle-nb-gap', 'Not enough loss data');
  }

  // Existing Business
  const eb = data.existing_business;
  setText('cycle-eb-avg', `${fmtDays(eb.avg_days)} (${eb.count} deals)`);
  setText('cycle-eb-median', fmtDays(eb.median_days));
  setText('cycle-eb-won', `${fmtDays(eb.won_avg_days)} (${eb.won_count} deals)`);
  setText('cycle-eb-lost', `${fmtDays(eb.lost_avg_days)} (${eb.lost_count} deals)`);
}

// ============================================================
// Chart.js plugin: center text for the Win/Loss doughnut
// ============================================================
// Draws the substantive win-rate percentage large (plum) plus a small
// caption in the doughnut hole. Reads its text from the chart's
// options.plugins.winLossCenterText { value, caption }.
const winLossCenterText = {
  id: 'winLossCenterText',
  afterDraw(chart) {
    const cfg = chart.options.plugins && chart.options.plugins.winLossCenterText;
    if (!cfg || !cfg.value) return;
    const meta = chart.getDatasetMeta(0);
    if (!meta || !meta.data || !meta.data.length) return;
    // Center of the doughnut = center of the first arc element.
    const arc = meta.data[0];
    const cx = arc.x;
    const cy = arc.y;
    const ctx = chart.ctx;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Big percentage (plum) — rendered bold for emphasis.
    const bigSize = Math.max(20, Math.min(40, (arc.innerRadius || 40) * 0.6));
    ctx.font = `800 ${bigSize}px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`;
    ctx.fillStyle = BRAND.navy; // plum
    ctx.fillText(cfg.value, cx, cy - bigSize * 0.18);
    // Small caption (muted).
    const capSize = Math.max(9, Math.min(12, bigSize * 0.32));
    ctx.font = `400 ${capSize}px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`;
    ctx.fillStyle = BRAND.muted;
    ctx.fillText(cfg.caption || '', cx, cy + bigSize * 0.55);
    ctx.restore();
  }
};

// ============================================================
// Render: Win/Loss
// ============================================================
async function renderWinLoss() {
  const data = await fetchJSON(withScopeQ('/api/win-loss'));
  if (data.scopeTruncated) scopeWasTruncated = true;

  setText('title-winloss', `Win / Loss — ${windowLabel('Last 90 Days')}`);

  setText('kpi-win-rate', fmtPct(data.win_rate_substantive_pct));
  setText('kpi-win-rate-allin', `All-in: ${fmtPct(data.win_rate_all_in_pct)}`);

  setText('wl-won', fmtInt(data.won.count));
  setText('wl-lost-subst', fmtInt(data.lost_substantive.count));
  setText('wl-lost-admin', fmtInt(data.lost_administrative.count));
  setText('wl-lost-all', fmtInt(
    (data.lost_substantive.count || 0) + (data.lost_administrative.count || 0)
  ));
  setText('wl-rate-subst', fmtPct(data.win_rate_substantive_pct));
  setText('wl-rate-allin', fmtPct(data.win_rate_all_in_pct));

  // Doughnut: Won vs Substantive Lost vs Administrative Lost.
  // Segment colors (reuse the previous chart's palette):
  //   Closed Won          → Sky/light-blue (positive)
  //   Substantive Lost    → Orange         (high-emphasis — the real losses)
  //   Administrative Lost → Rule/light-gray (muted — CRM noise)
  // The doughnut hole shows the substantive win rate big, drawn by an
  // inline plugin (winLossCenterText) below.
  const ctx = document.getElementById('chart-win-loss').getContext('2d');
  destroyChart('winLoss');
  const wonCount = data.won.count || 0;
  const substCount = data.lost_substantive.count || 0;
  const adminCount = data.lost_administrative.count || 0;
  charts.winLoss = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Closed Won', 'Substantive Lost', 'Administrative Lost'],
      datasets: [{
        data: [wonCount, substCount, adminCount],
        backgroundColor: [BRAND.sky, BRAND.orange, BRAND.rule],
        borderColor: BRAND.white,
        borderWidth: 2,
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: { position: 'bottom' },
        tooltip: {
          callbacks: {
            label: (item) => `${item.label}: ${fmtInt(item.parsed)}`
          }
        },
        // Custom option consumed by the winLossCenterText plugin.
        winLossCenterText: {
          value: fmtPct(data.win_rate_substantive_pct),
          caption: 'Substantive win rate',
        },
      }
    },
    plugins: [winLossCenterText],
  });
}

// ============================================================
// Render: Deal Desk Guardrails (expanded)
// ============================================================
async function renderGuardrails() {
  const data = await fetchJSON(withScopeQ('/api/guardrails'));
  if (data.scopeTruncated) scopeWasTruncated = true;

  const totalBreaks =
    (data.om_rejected.count || 0) +
    (data.delayed_billing.count || 0) +
    (data.high_discount.count || 0) +
    (data.low_uplift_nb.count || 0) +
    (data.low_uplift_renewal.count || 0) +
    (data.short_term.count || 0) +
    (data.auto_renew_removed.count || 0) +
    (data.non_annual_billing.count || 0);

  setText('kpi-guardrails', fmtInt(totalBreaks));

  // Material tier
  setText('gr-om-count', fmtInt(data.om_rejected.count));
  setText('gr-om-usd', fmtUsd(data.om_rejected.usd));
  setText('gr-delayed-count', fmtInt(data.delayed_billing.count));
  setText('gr-delayed-usd', fmtUsd(data.delayed_billing.usd));
  setText('gr-discount-count', fmtInt(data.high_discount.count));
  setText('gr-discount-usd', fmtUsd(data.high_discount.usd));
  setText('gr-uplift-nb-count', fmtInt(data.low_uplift_nb.count));
  setText('gr-uplift-nb-usd', fmtUsd(data.low_uplift_nb.usd));
  setText('gr-uplift-renewal-count', fmtInt(data.low_uplift_renewal.count));
  setText('gr-uplift-renewal-usd', fmtUsd(data.low_uplift_renewal.usd));

  // GM tier
  setText('gr-shortterm-count', fmtInt(data.short_term.count));
  setText('gr-shortterm-usd', fmtUsd(data.short_term.usd));
  setText('gr-autorenew-count', fmtInt(data.auto_renew_removed.count));
  setText('gr-autorenew-usd', fmtUsd(data.auto_renew_removed.usd));
  setText('gr-nonannual-count', fmtInt(data.non_annual_billing.count));
  setText('gr-nonannual-usd', fmtUsd(data.non_annual_billing.usd));
}

// ============================================================
// Render: Renewals by Time Bucket
// ============================================================
async function renderRenewalBuckets() {
  const data = await fetchJSON(withScope('/api/renewals-by-bucket'));
  if (data.scopeTruncated) scopeWasTruncated = true;
  const b = data.buckets;

  setText('rb-pastdue-count', fmtInt(b.past_due.count));
  setText('rb-pastdue-usd', fmtUsd(b.past_due.usd));
  setText('rb-t30-count', fmtInt(b.t30.count));
  setText('rb-t30-usd', fmtUsd(b.t30.usd));
  setText('rb-t45-count', fmtInt(b.t45.count));
  setText('rb-t45-usd', fmtUsd(b.t45.usd));
  setText('rb-t60-count', fmtInt(b.t60.count));
  setText('rb-t60-usd', fmtUsd(b.t60.usd));
  setText('rb-t90-count', fmtInt(b.t90.count));
  setText('rb-t90-usd', fmtUsd(b.t90.usd));
  setText('rb-t120-count', fmtInt(b.t120.count));
  setText('rb-t120-usd', fmtUsd(b.t120.usd));

  // Bar chart of counts (not percentages — per Dennis)
  destroyChart('renewalBucket');
  const ctx = document.getElementById('renewal-bucket-chart');
  if (ctx) {
    charts.renewalBucket = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: ['Past Due', 'T-30', 'T-45', 'T-60', 'T-90', 'T-120'],
        datasets: [{
          label: 'Renewal opportunities',
          data: [
            b.past_due.count, b.t30.count, b.t45.count,
            b.t60.count, b.t90.count, b.t120.count,
          ],
          backgroundColor: [
            '#C0392B', '#C0392B', '#C0392B',
            BRAND.watch, BRAND.sky, BRAND.lightBlue,
          ],
          borderRadius: 4,
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (item) => `${fmtInt(item.parsed.y)} renewals`
            }
          }
        },
        scales: {
          x: { ticks: { color: BRAND.text } },
          y: { beginAtZero: true, ticks: { color: BRAND.text, precision: 0 } }
        }
      }
    });
  }
}

// Shared chart-bar drill helper: mirrors the close-month chart's
// onClick behavior (toggle open/close, load drill-through, render the
// same drill table) for the per-chart drill panels.
function openChartDrill(panelId, type, label) {
  const panel = document.getElementById(panelId);
  if (!panel) return;
  // Toggle: if same type already open, close it.
  if (panel.dataset.openType === type && !panel.classList.contains('hidden')) {
    panel.classList.add('hidden');
    panel.innerHTML = '';
    delete panel.dataset.openType;
    return;
  }
  panel.innerHTML = `<div class="drill-empty">Loading ${label}…</div>`;
  panel.classList.remove('hidden');
  panel.dataset.openType = type;
  fetchJSON(withScopeQ(`/api/drill-through?type=${encodeURIComponent(type)}`))
    .then(d => renderDrillTable(panel, type, label, d.records || []))
    .catch(err => { panel.innerHTML = `<div class="drill-empty">Could not load — ${err.message}</div>`; });
}

// ============================================================
// Render: Forecast by Category (this quarter)
// ============================================================
async function renderForecastByCategory() {
  const data = await fetchJSON(withScopeQ('/api/forecast-by-category'));
  if (data.scopeTruncated) scopeWasTruncated = true;
  const categories = data.categories || [];

  setText('title-forecast-category', `Forecast by Category — ${windowLabel('This Quarter')}`);

  destroyChart('forecastCategory');
  const ctxEl = document.getElementById('chart-forecast-category');
  if (!ctxEl || categories.length === 0) return;

  // Color by category for quick scanning.
  const colorFor = (c) => {
    switch (c) {
      case 'Closed':    return BRAND.navy;
      case 'Commit':    return BRAND.orange;
      case 'Best Case': return BRAND.sky;
      case 'Pipeline':  return BRAND.lightBlue;
      case 'Omitted':   return BRAND.muted;
      default:          return BRAND.rule;
    }
  };

  charts.forecastCategory = new Chart(ctxEl, {
    type: 'bar',
    data: {
      labels: categories.map(c => c.category),
      datasets: [{
        label: 'Forecast (USD)',
        data: categories.map(c => c.usd),
        backgroundColor: categories.map(c => colorFor(c.category)),
        borderRadius: 4,
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (item) => {
              const c = categories[item.dataIndex];
              return [`${fmtUsd(c.usd)} USD`, `${fmtInt(c.count)} deals`];
            }
          }
        }
      },
      scales: {
        x: { beginAtZero: true, ticks: { color: BRAND.text, callback: (v) => fmtUsd(v) } },
        y: { ticks: { color: BRAND.text } }
      },
      onClick: (evt, items) => {
        if (!items || items.length === 0) return;
        const c = categories[items[0].index];
        if (!c) return;
        openChartDrill('drill-forecast-category', `forecast_cat_${c.category}`, `Forecast: ${c.category}`);
      },
      onHover: (evt, items) => {
        evt.native.target.style.cursor = items && items.length ? 'pointer' : 'default';
      },
    }
  });
}

// ============================================================
// Render: By Product Brand (this quarter)
// ============================================================
async function renderByProductBrand() {
  const data = await fetchJSON(withScopeQ('/api/by-product-brand'));
  if (data.scopeTruncated) scopeWasTruncated = true;
  const brands = data.brands || [];

  // Search across ALL brands (not just the top 15 on the chart).
  const allBrands = data.allBrands || brands.map(b => b.brand);
  const brandList = document.getElementById('brand-list');
  const brandSearch = document.getElementById('brand-search');
  if (brandList) brandList.innerHTML = allBrands.map(b => `<option value="${escapeHtml(b)}"></option>`).join('');
  if (brandSearch) {
    const go = () => {
      const v = brandSearch.value.trim().toLowerCase();
      if (!v) return;
      const brand = allBrands.find(b => b.toLowerCase() === v) || allBrands.find(b => b.toLowerCase().includes(v));
      if (brand) openChartDrill('drill-product-brand', `product_brand_${brand}`, `Product Brand: ${brand}`);
    };
    brandSearch.onchange = go;
    brandSearch.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
  }

  setText('title-product-brand', `Forecast vs Closed by Product Brand — ${windowLabel('This Quarter')}`);

  // Capped note
  const noteEl = document.getElementById('brand-capped-note');
  if (noteEl) noteEl.textContent = data.capped ? '(top 5000 deals)' : '';

  destroyChart('productBrand');
  const ctxEl = document.getElementById('chart-product-brand');
  if (!ctxEl || brands.length === 0) return;

  charts.productBrand = new Chart(ctxEl, {
    type: 'bar',
    data: {
      labels: brands.map(b => b.brand),
      datasets: [
        {
          label: 'Forecast (open)',
          data: brands.map(b => b.forecast_usd),
          backgroundColor: BRAND.sky,
          borderRadius: 4,
        },
        {
          label: 'Closed (won)',
          data: brands.map(b => b.closed_usd),
          backgroundColor: BRAND.navy,
          borderRadius: 4,
        }
      ]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom' },
        tooltip: {
          callbacks: {
            label: (item) => `${item.dataset.label}: ${fmtUsd(item.parsed.x)}`
          }
        }
      },
      scales: {
        x: { stacked: true, beginAtZero: true, ticks: { color: BRAND.text, callback: (v) => fmtUsd(v) } },
        y: { stacked: true, ticks: { color: BRAND.text } }
      },
      onClick: (evt, items) => {
        if (!items || items.length === 0) return;
        const b = brands[items[0].index];
        if (!b) return;
        openChartDrill('drill-product-brand', `product_brand_${b.brand}`, `Product Brand: ${b.brand}`);
      },
      onHover: (evt, items) => {
        evt.native.target.style.cursor = items && items.length ? 'pointer' : 'default';
      },
    }
  });
}

// ============================================================
// Render: Pipeline vs Won by Rep (this quarter)
// ============================================================
async function renderByRep() {
  const data = await fetchJSON(withScopeQ('/api/by-rep'));
  if (data.scopeTruncated) scopeWasTruncated = true;
  const reps = data.reps || [];

  // Search across ALL reps (not just the top 20 on the chart).
  const allReps = data.allReps || reps.map(r => ({ ownerId: r.ownerId, name: r.name }));
  const repList = document.getElementById('rep-list');
  const repSearch = document.getElementById('rep-search');
  if (repList) repList.innerHTML = allReps.map(r => `<option value="${escapeHtml(r.name)}"></option>`).join('');
  if (repSearch) {
    const go = () => {
      const v = repSearch.value.trim().toLowerCase();
      if (!v) return;
      const hit = allReps.find(r => r.name.toLowerCase() === v) || allReps.find(r => r.name.toLowerCase().includes(v));
      if (hit && hit.ownerId) openChartDrill('drill-by-rep', `rep_${hit.ownerId}`, `Rep: ${hit.name}`);
    };
    repSearch.onchange = go;
    repSearch.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
  }

  setText('title-by-rep', `Pipeline vs Won by Rep — ${windowLabel('This Quarter')}`);

  destroyChart('byRep');
  const ctxEl = document.getElementById('chart-by-rep');
  if (!ctxEl || reps.length === 0) return;

  charts.byRep = new Chart(ctxEl, {
    type: 'bar',
    data: {
      labels: reps.map(r => r.name),
      datasets: [
        {
          label: 'Pipeline (open)',
          data: reps.map(r => r.pipeline_usd),
          backgroundColor: BRAND.sky,
          borderRadius: 4,
        },
        {
          label: 'Won',
          data: reps.map(r => r.won_usd),
          backgroundColor: BRAND.orange,
          borderRadius: 4,
        }
      ]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom' },
        tooltip: {
          callbacks: {
            label: (item) => `${item.dataset.label}: ${fmtUsd(item.parsed.x)}`
          }
        }
      },
      scales: {
        x: { beginAtZero: true, ticks: { color: BRAND.text, callback: (v) => fmtUsd(v) } },
        y: { ticks: { color: BRAND.text } }
      },
      onClick: (evt, items) => {
        if (!items || items.length === 0) return;
        const it = items[0];
        const r = reps[it.index];
        if (!r || !r.ownerId) return;
        // dataset 0 = Pipeline (open), dataset 1 = Won — drill to just that segment.
        const isWon = it.datasetIndex === 1;
        const key = isWon ? `rep_won_${r.ownerId}` : `rep_pipeline_${r.ownerId}`;
        const label = `Rep: ${r.name} — ${isWon ? 'Won' : 'Open Pipeline'}`;
        openChartDrill('drill-by-rep', key, label);
      },
      onHover: (evt, items) => {
        evt.native.target.style.cursor = items && items.length ? 'pointer' : 'default';
      },
    }
  });
}

// ============================================================
// Drill-through: click any guardrail or bucket tile to expand
// the underlying opportunity list with clickable Salesforce links
// ============================================================
function renderDrillTable(panelEl, type, label, initialRecords) {
  let records = (initialRecords || []).slice();
  if (records.length === 0) {
    panelEl.innerHTML = `
      <div class="drill-panel-header">
        <span class="drill-panel-title">${label}</span>
        <button class="drill-panel-close" data-close="1">Close</button>
      </div>
      <div class="drill-empty">No opportunities match this filter.</div>
    `;
    panelEl.classList.remove('hidden');
    return;
  }

  // Column config. Click a header to sort: text columns go A→Z, number/date
  // columns go high→low first; click the same header again to reverse.
  const columns = [
    { key: 'opp',    label: 'Opportunity', kind: 'text', get: r => r.Name || r.Id || '' },
    { key: 'acct',   label: 'Account',     kind: 'text', get: r => (r.Account && r.Account.Name) || '' },
    { key: 'owner',  label: 'Owner',       kind: 'text', get: r => (r.Owner && r.Owner.Name) || '' },
    { key: 'stage',  label: 'Stage',       kind: 'text', get: r => r.StageName || '' },
    { key: 'amount', label: 'Amount',      kind: 'num',  get: r => r.Amount || 0 },
    { key: 'close',  label: 'Close Date',  kind: 'date', get: r => r.CloseDate ? Date.parse(r.CloseDate) : 0 },
    { key: 'pushes', label: 'Pushes',      kind: 'num',  get: r => (r.pushCount != null ? r.pushCount : 0), align: 'center' },
  ];

  let sortKey = null, sortDir = 1;
  let query = '';           // active server search text
  let searching = false;
  let searchTimer = null;

  function rowHtml(r) {
    const accountName = (r.Account && r.Account.Name) || '(no account)';
    const ownerName = (r.Owner && r.Owner.Name) || '(no owner)';
    const opp = r.Account
      ? `<a class="dr-deal" href="${sfOppLink(r.Id)}" target="_blank">${r.Name || r.Id}</a>`
      : r.Name || r.Id;
    const acct = r.AccountId
      ? `<a class="dr-account" href="${sfAcctLink(r.AccountId)}" target="_blank">${accountName}</a>`
      : accountName;
    const owner = r.OwnerId
      ? `<a class="dr-owner" href="${sfUserLink(r.OwnerId)}" target="_blank">${ownerName}</a>`
      : ownerName;
    const amt = r.CurrencyIsoCode === 'USD' ? fmtUsd(r.Amount) :
      `${r.CurrencyIsoCode || ''} ${fmtInt(Math.round(r.Amount || 0))}`;
    const pc = (r.pushCount != null) ? r.pushCount : 0;
    const pushCell = pc >= 3
      ? `<span style="color:#e67e22;font-weight:700" title="Close date has changed ${pc} times">${pc}</span>`
      : (pc || '—');
    return `
      <tr>
        <td>${opp}</td>
        <td>${acct}</td>
        <td>${owner}</td>
        <td class="dr-stage">${r.StageName || '—'}</td>
        <td class="dr-amount">${amt}</td>
        <td class="dr-closedate">${fmtDate(r.CloseDate)}</td>
        <td class="dr-pushes" style="text-align:center">${pushCell}</td>
      </tr>`;
  }

  function orderedRecords() {
    const arr = records.slice();
    if (sortKey) {
      const col = columns.find(c => c.key === sortKey);
      arr.sort((a, b) => {
        let av = col.get(a), bv = col.get(b);
        if (col.kind === 'text') {
          av = String(av).toLowerCase(); bv = String(bv).toLowerCase();
          if (av < bv) return -1 * sortDir;
          if (av > bv) return 1 * sortDir;
          return 0;
        }
        return ((av || 0) - (bv || 0)) * sortDir;
      });
    }
    return arr;
  }

  function headHtml() {
    return columns.map(c => {
      const arrow = (c.key === sortKey)
        ? `<span class="sort-ind">${sortDir === 1 ? '▲' : '▼'}</span>`
        : ' <span class="sort-ind sort-none">⇅</span>';
      const align = c.align === 'center' ? ' style="text-align:center"' : '';
      const title = c.key === 'pushes' ? ' title="Number of times the close date has changed (from Salesforce field history)"' : '';
      return `<th class="sortable" data-key="${c.key}"${align}${title}>${c.label}${arrow}</th>`;
    }).join('');
  }

  function countHtml() {
    if (searching) return 'searching…';
    if (query) return `${records.length} match${records.length === 1 ? '' : 'es'} for “${query}” (all deals)`;
    return `${records.length} ${records.length === 1 ? 'deal' : 'deals'}${records.length >= 100 ? ' (top 100 by amount)' : ''}`;
  }

  // Repaint header + rows + count WITHOUT rebuilding the search input, so it keeps focus.
  function paint() {
    const head = panelEl.querySelector('#dt-head');
    const body = panelEl.querySelector('#dt-body');
    const cnt = panelEl.querySelector('.dt-count');
    if (cnt) cnt.innerHTML = countHtml();
    if (head) head.innerHTML = headHtml();
    if (body) {
      const rows = orderedRecords().map(rowHtml).join('');
      body.innerHTML = rows || '<tr><td colspan="7" class="drill-empty">No deals match that search.</td></tr>';
    }
    panelEl.querySelectorAll('th.sortable').forEach(th => {
      th.addEventListener('click', () => {
        const key = th.dataset.key;
        const col = columns.find(c => c.key === key);
        if (sortKey === key) sortDir = -sortDir;
        else { sortKey = key; sortDir = (col.kind === 'text') ? 1 : -1; }
        paint();
      });
    });
  }

  // Query Salesforce for matches across ALL deals of this type (not just the loaded 100).
  async function runSearch(q) {
    query = q.trim();
    searching = true;
    const cnt = panelEl.querySelector('.dt-count');
    if (cnt) cnt.innerHTML = countHtml();
    try {
      const url = `/api/drill-through?type=${encodeURIComponent(type)}` + (query ? `&q=${encodeURIComponent(query)}` : '');
      const data = await fetchJSON(withScopeQ(url));
      records = data.records || [];
    } catch (e) {
      records = [];
    }
    searching = false;
    paint();
  }

  panelEl.innerHTML = `
    <div class="drill-panel-header">
      <span class="drill-panel-title">${label} — <span class="dt-count"></span></span>
      <input type="text" class="drill-search" placeholder="Search opportunity / account…" aria-label="Search deals" />
      <button class="drill-panel-close" data-close="1">Close</button>
    </div>
    <table class="drill-table drill-table--spaced">
      <thead><tr id="dt-head"></tr></thead>
      <tbody id="dt-body"></tbody>
    </table>
    <div class="drill-panel-footer"><button class="drill-panel-close" data-close="1">Close</button></div>
  `;
  const searchEl = panelEl.querySelector('.drill-search');
  if (searchEl) {
    searchEl.addEventListener('input', () => {
      const v = searchEl.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runSearch(v), 350);   // debounce server calls
    });
  }
  paint();
  panelEl.classList.remove('hidden');
}

async function openDrillThrough(tile, panelSelector, label) {
  const type = tile.dataset.drill;
  if (!type) return;
  const panel = document.querySelector(panelSelector);
  if (!panel) return;

  // Toggle: if this tile is already the active open one, close instead.
  if (tile.classList.contains('active') && !panel.classList.contains('hidden')) {
    panel.classList.add('hidden');
    panel.innerHTML = '';
    tile.classList.remove('active');
    delete panel.dataset.openType;
    return;
  }

  // Clear any previously active sibling and mark this tile active
  document.querySelectorAll('[data-drill].active').forEach(t => t.classList.remove('active'));
  tile.classList.add('active');

  panel.innerHTML = `<div class="drill-empty">Loading ${label}…</div>`;
  panel.classList.remove('hidden');
  panel.dataset.openType = type;

  try {
    const data = await fetchJSON(withScopeQ(`/api/drill-through?type=${encodeURIComponent(type)}`));
    renderDrillTable(panel, type, label, data.records || []);
  } catch (err) {
    panel.innerHTML = `<div class="drill-empty">Could not load — ${err.message}</div>`;
  }
}

function wireDrillThroughClicks() {
  // Guardrail tiles → guardrails drill panel
  document.querySelectorAll('.guardrail-tile[data-drill]').forEach(tile => {
    tile.addEventListener('click', () => {
      const label = tile.querySelector('.guardrail-label').textContent;
      openDrillThrough(tile, '#drill-guardrails', label);
    });
  });
  // Bucket tiles → renewals drill panel
  document.querySelectorAll('.bucket-tile[data-drill]').forEach(tile => {
    tile.addEventListener('click', () => {
      const label = `Renewals — ${tile.querySelector('.bucket-label').textContent}`;
      openDrillThrough(tile, '#drill-renewals', label);
    });
  });
  // KPI tiles → KPI drill panel
  document.querySelectorAll('.kpi-tile[data-drill]').forEach(tile => {
    tile.addEventListener('click', () => {
      const label = tile.querySelector('.kpi-label').textContent;
      openDrillThrough(tile, '#drill-kpi', label);
    });
  });
  // Win/Loss stat rows → win/loss drill panel
  document.querySelectorAll('.stat-row[data-drill]').forEach(row => {
    row.addEventListener('click', () => {
      const label = `${row.querySelector('span').textContent} (last 90 days)`;
      openDrillThrough(row, '#drill-winloss', label);
    });
  });
  // Close buttons (delegated since panels rerender)
  document.body.addEventListener('click', (e) => {
    if (e.target.matches('.drill-panel-close')) {
      const panel = e.target.closest('.drill-panel');
      if (panel) {
        // The activity-day panel keeps its outer chrome (header +
        // body container) intact across day clicks -- only its inner
        // body is replaced. Wiping innerHTML there would remove the
        // close button itself. So branch on the panel id.
        if (panel.id === 'drill-activity-day') {
          panel.classList.add('hidden');
          delete panel.dataset.openDate;
          document.querySelectorAll('.calendar-day.active').forEach(c => c.classList.remove('active'));
        } else {
          panel.classList.add('hidden');
          panel.innerHTML = '';
          delete panel.dataset.openType;
          document.querySelectorAll('[data-drill].active').forEach(t => t.classList.remove('active'));
        }
      }
    }
  });
}

// ============================================================
// Render: Activity Calendar (Advantive ONE focus)
// ============================================================
//
// Two endpoints:
//   /api/activity-calendar?year=YYYY&month=MM&filter=AONE|all
//   /api/activity-day?date=YYYY-MM-DD&filter=AONE|all
//
// State is kept on the calendar DOM nodes via dataset attributes so
// prev/next/filter handlers don't need a separate JS state object.

const CALENDAR_DAY_HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CALENDAR_MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

// HTML-escape a string for safe innerHTML insertion (subjects, names,
// raw field values from Salesforce can contain <, >, &, quotes).
function escapeHtml(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Format an ISO date string as YYYY-MM-DD without timezone surprises.
function ymd(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Format a SF ISO datetime ("2026-06-15T14:23:00.000+0000") as HH:MM.
function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

// Build a "MM/DD HH:MM" stamp for activity rows so the panel reads
// well even if a record's local time is needed.
function fmtDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleString('en-US', {
    month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit'
  });
}

async function renderActivityCalendar(year, month, filter) {
  const grid = document.getElementById('calendar-grid');
  const label = document.getElementById('calendar-month-label');
  if (!grid || !label) return;

  label.textContent = `${CALENDAR_MONTH_NAMES[month - 1]} ${year}`;
  grid.dataset.year = String(year);
  grid.dataset.month = String(month);
  grid.dataset.filter = filter;

  // Show a loading skeleton while we fetch
  grid.innerHTML = `<div class="calendar-loading">Loading ${CALENDAR_MONTH_NAMES[month - 1]} ${year}...</div>`;

  let data;
  try {
    data = await fetchJSON(withScope(
      `/api/activity-calendar?year=${year}&month=${month}&filter=${encodeURIComponent(filter)}`
    ));
    if (data && data.scopeTruncated) { scopeWasTruncated = true; updateScopeSummary(); }
  } catch (err) {
    grid.innerHTML = `<div class="calendar-loading">Could not load activity -- ${escapeHtml(err.message)}</div>`;
    return;
  }

  const days = data.days || {};

  // Compute first day of month and length
  const firstOfMonth = new Date(year, month - 1, 1);
  const startDayOfWeek = firstOfMonth.getDay(); // 0 = Sunday
  const daysInMonth = new Date(year, month, 0).getDate();
  const today = new Date();
  const todayYmd = ymd(today.getFullYear(), today.getMonth() + 1, today.getDate());

  // Build grid: header row + 6 weeks of cells
  let html = '';
  for (const h of CALENDAR_DAY_HEADERS) {
    html += `<div class="calendar-day-header">${h}</div>`;
  }
  // Leading empties
  for (let i = 0; i < startDayOfWeek; i++) {
    html += `<div class="calendar-day empty"></div>`;
  }
  // Real days
  for (let d = 1; d <= daysInMonth; d++) {
    const key = ymd(year, month, d);
    const counts = days[key];
    const total = counts ? counts.total : 0;
    const classes = ['calendar-day'];
    if (key === todayYmd) classes.push('today');
    if (total === 0) classes.push('no-activity');

    let badges = '';
    if (counts && total > 0) {
      // Order: stage, tasks, events, field changes
      if (counts.stage_changes > 0) {
        badges += `<span class="calendar-badge badge-stage">${counts.stage_changes} stage</span>`;
      }
      if (counts.tasks > 0) {
        badges += `<span class="calendar-badge badge-tasks">${counts.tasks} task${counts.tasks === 1 ? '' : 's'}</span>`;
      }
      if (counts.events > 0) {
        badges += `<span class="calendar-badge badge-events">${counts.events} event${counts.events === 1 ? '' : 's'}</span>`;
      }
      if (counts.field_changes > 0) {
        badges += `<span class="calendar-badge badge-field">${counts.field_changes} field</span>`;
      }
    } else {
      badges = `<span class="calendar-empty-hint">No activity</span>`;
    }

    html += `
      <div class="${classes.join(' ')}" data-date="${key}">
        <div class="calendar-day-number">${d}</div>
        <div class="calendar-day-badges">${badges}</div>
      </div>`;
  }
  // Trailing empties to fill the last row to a multiple of 7
  const totalCells = startDayOfWeek + daysInMonth;
  const trailing = (7 - (totalCells % 7)) % 7;
  for (let i = 0; i < trailing; i++) {
    html += `<div class="calendar-day empty"></div>`;
  }

  grid.innerHTML = html;

  // Wire click handlers for each non-empty day cell
  grid.querySelectorAll('.calendar-day:not(.empty)').forEach(cell => {
    cell.addEventListener('click', () => {
      const date = cell.dataset.date;
      const currentFilter = grid.dataset.filter || 'all';
      const panel = document.getElementById('drill-activity-day');
      if (!panel) return;
      // Toggle: clicking the active day closes the panel
      if (cell.classList.contains('active') && !panel.classList.contains('hidden')) {
        panel.classList.add('hidden');
        cell.classList.remove('active');
        delete panel.dataset.openDate;
        return;
      }
      // Mark this cell as active, clear any other active cell
      grid.querySelectorAll('.calendar-day.active').forEach(c => c.classList.remove('active'));
      cell.classList.add('active');
      renderActivityDay(date, currentFilter);
    });
  });
}

async function renderActivityDay(date, filter) {
  const panel = document.getElementById('drill-activity-day');
  const titleEl = document.getElementById('drill-activity-day-title');
  const bodyEl = document.getElementById('drill-activity-day-body');
  if (!panel || !bodyEl) return;

  titleEl.textContent = `Activity on ${date}`;
  bodyEl.innerHTML = `<div class="drill-empty">Loading ${date}...</div>`;
  panel.classList.remove('hidden');
  panel.dataset.openDate = date;

  let data;
  try {
    data = await fetchJSON(withScope(
      `/api/activity-day?date=${encodeURIComponent(date)}&filter=${encodeURIComponent(filter)}`
    ));
  } catch (err) {
    bodyEl.innerHTML = `<div class="drill-empty">Could not load -- ${escapeHtml(err.message)}</div>`;
    return;
  }

  function linkOpp(id, name) {
    if (!id) return escapeHtml(name || '(no opportunity)');
    return `<a href="${sfOppLink(id)}" target="_blank">${escapeHtml(name || id)}</a>`;
  }
  function linkAcct(id, name) {
    if (!id) return escapeHtml(name || '-');
    return `<a class="dr-account" href="${sfAcctLink(id)}" target="_blank">${escapeHtml(name || id)}</a>`;
  }
  function linkOwner(id, name) {
    if (!id) return escapeHtml(name || '-');
    return `<a class="dr-owner" href="${sfUserLink(id)}" target="_blank">${escapeHtml(name || id)}</a>`;
  }

  function section(headerText, count, tableHtml) {
    return `
      <h4 class="activity-section-header">${escapeHtml(headerText)} <span class="activity-section-count">(${count})</span></h4>
      ${tableHtml}
    `;
  }

  // Stage changes
  let stageHtml;
  if (!data.stage_changes || data.stage_changes.length === 0) {
    stageHtml = `<div class="activity-empty">No stage changes on this day.</div>`;
  } else {
    const stageCols = [
      { key: 'opp', label: 'Opportunity', kind: 'text', get: r => r.opp_name || '', cell: r => `<td>${linkOpp(r.opp_id, r.opp_name)}</td>` },
      { key: 'account', label: 'Account', kind: 'text', get: r => r.account_name || '', cell: r => `<td class="dr-account-text">${linkAcct(r.account_id, r.account_name)}</td>` },
      { key: 'owner', label: 'Owner', kind: 'text', get: r => r.owner_name || '', cell: r => `<td class="dr-owner-text">${linkOwner(r.owner_id, r.owner_name)}</td>` },
      { key: 'from', label: 'From', kind: 'text', get: r => r.old_stage || '', cell: r => `<td class="dr-from">${escapeHtml(r.old_stage || '-')}</td>` },
      { key: 'to', label: 'To', kind: 'text', get: r => r.new_stage || '', cell: r => `<td class="dr-to">${escapeHtml(r.new_stage || '-')}</td>` },
      { key: 'when', label: 'When', kind: 'date', get: r => r.changed_at ? Date.parse(r.changed_at) : 0, cell: r => `<td class="dr-when">${escapeHtml(fmtDateTime(r.changed_at))}</td>` },
    ];
    stageHtml = sortableTableHtml(data.stage_changes, stageCols, { id: 'st-cal-stage', spaced: true });
  }

  // Tasks
  let taskHtml;
  if (!data.tasks || data.tasks.length === 0) {
    taskHtml = `<div class="activity-empty">No tasks on this day.</div>`;
  } else {
    const taskCols = [
      { key: 'subject', label: 'Subject', kind: 'text', get: r => r.subject || '', cell: r => `<td class="dr-subject">${escapeHtml(r.subject || '(no subject)')}</td>` },
      { key: 'type', label: 'Type', kind: 'text', get: r => r.type || '', cell: r => `<td class="dr-type">${escapeHtml(r.type || '-')}</td>` },
      { key: 'opp', label: 'Opportunity', kind: 'text', get: r => r.opp_name || '', cell: r => `<td>${linkOpp(r.opp_id, r.opp_name)}</td>` },
      { key: 'owner', label: 'Owner', kind: 'text', get: r => r.owner_name || '', cell: r => `<td class="dr-owner-text">${linkOwner(r.owner_id, r.owner_name)}</td>` },
    ];
    taskHtml = sortableTableHtml(data.tasks, taskCols, { id: 'st-cal-tasks', spaced: true });
  }

  // Events
  let eventHtml;
  if (!data.events || data.events.length === 0) {
    eventHtml = `<div class="activity-empty">No events on this day.</div>`;
  } else {
    const eventCols = [
      { key: 'subject', label: 'Subject', kind: 'text', get: r => r.subject || '', cell: r => `<td class="dr-subject">${escapeHtml(r.subject || '(no subject)')}</td>` },
      { key: 'start', label: 'Start', kind: 'date', get: r => r.start_time ? Date.parse(r.start_time) : 0, cell: r => `<td class="dr-start">${escapeHtml(fmtTime(r.start_time))}</td>` },
      { key: 'opp', label: 'Opportunity', kind: 'text', get: r => r.opp_name || '', cell: r => `<td>${linkOpp(r.opp_id, r.opp_name)}</td>` },
      { key: 'owner', label: 'Owner', kind: 'text', get: r => r.owner_name || '', cell: r => `<td class="dr-owner-text">${linkOwner(r.owner_id, r.owner_name)}</td>` },
    ];
    eventHtml = sortableTableHtml(data.events, eventCols, { id: 'st-cal-events', spaced: true });
  }

  // Field changes
  let fieldHtml;
  if (!data.field_changes || data.field_changes.length === 0) {
    fieldHtml = `<div class="activity-empty">No material field changes on this day.</div>`;
  } else {
    const rows = data.field_changes.map(r => `
      <tr>
        <td>${linkOpp(r.opp_id, r.opp_name)}</td>
        <td class="dr-account-text">${linkAcct(r.account_id, r.account_name)}</td>
        <td class="dr-owner-text">${linkOwner(r.owner_id, r.owner_name)}</td>
        <td class="dr-field">${escapeHtml(r.field || '-')}</td>
        <td class="dr-from">${escapeHtml(r.old_value === null ? '-' : r.old_value)}</td>
        <td class="dr-to">${escapeHtml(r.new_value === null ? '-' : r.new_value)}</td>
        <td class="dr-when">${escapeHtml(fmtDateTime(r.changed_at))}</td>
      </tr>
    `).join('');
    fieldHtml = `
      <table class="drill-table">
        <thead><tr><th>Opportunity</th><th>Account</th><th>Owner</th><th>Field</th><th>From</th><th>To</th><th>When</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;
  }

  bodyEl.innerHTML =
    '<input type="text" class="cal-search" placeholder="Search activities — opportunity / account / owner…" aria-label="Search activities" />' +
    section('Stage Changes', (data.stage_changes || []).length, stageHtml) +
    section('Tasks', (data.tasks || []).length, taskHtml) +
    section('Events', (data.events || []).length, eventHtml) +
    section('Field Changes', (data.field_changes || []).length, fieldHtml);

  // One search box filters rows across all four sections by their text.
  // A MutationObserver re-applies the filter after a column sort re-renders a table.
  const calSearch = bodyEl.querySelector('.cal-search');
  if (calSearch) {
    const applyCalFilter = () => {
      const q = calSearch.value.trim().toLowerCase();
      bodyEl.querySelectorAll('tbody tr').forEach(tr => {
        tr.style.display = (!q || tr.textContent.toLowerCase().includes(q)) ? '' : 'none';
      });
    };
    calSearch.addEventListener('input', applyCalFilter);
    const obs = new MutationObserver(() => applyCalFilter());
    bodyEl.querySelectorAll('table').forEach(t => obs.observe(t, { childList: true, subtree: true }));
  }
}

// Wire the calendar controls (prev/next/filter). Called once after
// the first refresh completes.
function wireCalendarControls() {
  const grid = document.getElementById('calendar-grid');
  const prevBtn = document.getElementById('calendar-prev-month');
  const nextBtn = document.getElementById('calendar-next-month');
  if (!grid || !prevBtn || !nextBtn) return;

  function closeDayPanel() {
    const panel = document.getElementById('drill-activity-day');
    if (panel) {
      panel.classList.add('hidden');
      delete panel.dataset.openDate;
    }
    grid.querySelectorAll('.calendar-day.active').forEach(c => c.classList.remove('active'));
  }

  function step(delta) {
    const y = parseInt(grid.dataset.year, 10);
    const m = parseInt(grid.dataset.month, 10);
    const filter = grid.dataset.filter || 'all';
    if (!y || !m) return;
    const d = new Date(y, m - 1 + delta, 1);
    closeDayPanel();
    renderActivityCalendar(d.getFullYear(), d.getMonth() + 1, filter);
  }

  prevBtn.addEventListener('click', () => step(-1));
  nextBtn.addEventListener('click', () => step(1));
}

// ============================================================
// Refresh — fetch everything in parallel
// ============================================================
async function refreshAll() {
  const body = document.body;
  body.classList.add('loading');
  // Reset the truncation flag for this batch of panel loads; each panel
  // sets it true if its response reported a capped subtree.
  scopeWasTruncated = false;
  try {
    // Determine which calendar month to (re)render. On first load,
    // use the current month + "all activity" filter. On subsequent refreshes,
    // preserve whatever month/filter the user is currently looking at.
    const grid = document.getElementById('calendar-grid');
    const now = new Date();
    const calYear = (grid && grid.dataset.year)
      ? parseInt(grid.dataset.year, 10)
      : now.getFullYear();
    const calMonth = (grid && grid.dataset.month)
      ? parseInt(grid.dataset.month, 10)
      : (now.getMonth() + 1);
    const filterSel = document.getElementById('calendar-filter');
    const calFilter = (grid && grid.dataset.filter)
      ? grid.dataset.filter
      : (filterSel ? filterSel.value : 'all');

    await Promise.all([
      renderDealRisk(),
      renderPipelineByMonth(),
      renderForecastByCategory(),
      renderByProductBrand(),
      renderByRep(),
      renderSalesCycle(),
      renderWinLoss(),
      renderRenewalBuckets(),
      renderGuardrails(),
      renderActivityCalendar(calYear, calMonth, calFilter),
    ]);
    wireDrillThroughClicks();
    // Refresh the scope summary now that all panels have reported back
    // (so the truncation warning reflects this batch's responses).
    updateScopeSummary();
    const ts = now.toLocaleString('en-US', {
      month: '2-digit', day: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
    setText('last-refreshed', `Last refreshed: ${ts}`);
  } catch (err) {
    console.error('Refresh failed:', err);
    setText('last-refreshed', `Refresh failed — see console`);
  } finally {
    body.classList.remove('loading');
  }
}

// ============================================================
// Scope filter dropdown init
// ============================================================
// Populates #scopeFilter from /api/scope-options (NOT scoped itself),
// restores the saved selection, and re-runs all panels on change.
async function initScopeFilter() {
  const sel = document.getElementById('scopeFilter');
  if (!sel) return;

  try {
    const data = await fetchJSON('/api/scope-options');
    const gms = data.gms || [];
    const leaders = data.leaders || [];
    const managers = data.managers || [];

    const optsFor = (arr) => arr.map(u =>
      `<option value="${escapeHtml(u.id)}">${escapeHtml(`${u.name} — ${u.role}`)}</option>`
    ).join('');

    let html = '<option value="all">All (org-wide)</option>';
    if (gms.length) {
      html += '<optgroup label="General Managers">' + optsFor(gms) + '</optgroup>';
    }
    if (leaders.length) {
      html += '<optgroup label="Regional VPs &amp; Sales Leaders">' + optsFor(leaders) + '</optgroup>';
    }
    if (managers.length) {
      html += '<optgroup label="Sales Managers">' + optsFor(managers) + '</optgroup>';
    }
    sel.innerHTML = html;
  } catch (err) {
    console.error('scope-options load failed:', err);
    sel.innerHTML = '<option value="all">All (org-wide)</option>';
  }

  // Restore saved selection (fall back to 'all' if it's no longer valid).
  const saved = getScope();
  sel.value = saved;
  if (sel.value !== saved) {
    sel.value = 'all';
    localStorage.setItem('dashboardScope', 'all');
  }
  updateScopeSummary();

  // On change: persist, update the summary, and re-run every panel.
  sel.addEventListener('change', () => {
    localStorage.setItem('dashboardScope', sel.value);
    updateScopeSummary();
    refreshAll();
  });
}

// ============================================================
// Quarter filter dropdown init
// ============================================================
// Populates #quarterFilter with a "Current (rolling)" default plus the
// calendar-quarter options from buildQuarterOptions(), restores the saved
// selection, and re-runs all panels on change (same path as scope change).
function initQuarterFilter() {
  const sel = document.getElementById('quarterFilter');
  if (!sel) return;

  const opts = buildQuarterOptions(new Date());
  let html = '<option value="">Current (rolling)</option>';
  html += opts.map(o =>
    `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`
  ).join('');
  sel.innerHTML = html;

  // Restore saved selection (fall back to "" / rolling if no longer valid).
  const saved = getQuarter();
  sel.value = saved;
  if (sel.value !== saved) {
    sel.value = '';
    localStorage.setItem('dashQuarter', '');
  }

  // On change: persist and re-run every panel (mirrors the scope handler).
  sel.addEventListener('change', () => {
    localStorage.setItem('dashQuarter', sel.value);
    refreshAll();
  });
}

// ============================================================
// Boot
// ============================================================
document.getElementById('refresh-btn').addEventListener('click', refreshAll);
// Wire calendar controls once (handlers attach to static elements
// -- prev/next buttons and the filter select -- so this is safe to do
// before the first fetch resolves).
wireCalendarControls();
// Populate the scope dropdown (independent of the data panels) and load
// all panels for the current scope.
initScopeFilter();
// Populate the quarter dropdown (calendar quarters) and restore selection.
initQuarterFilter();
refreshAll();
