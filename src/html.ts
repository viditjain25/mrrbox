import type { RevenueReport } from './types.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates a completely self-contained, zero-CDN interactive static HTML report
 * containing KPI summary cards, inline SVG MRR trend bar chart, MRR movement bridge table,
 * and monthly cohort retention heatmap.
 */
export function renderHtmlReport(report: RevenueReport): string {
  const s = report.summary;
  const maxMrr = Math.max(1, ...report.months.map((m) => m.endingMrr));
  const chartW = 720;
  const chartH = 220;
  const padLeft = 48;
  const padBottom = 34;
  const innerW = chartW - padLeft - 20;
  const innerH = chartH - padBottom - 20;
  const barGap = report.months.length > 0 ? Math.min(18, innerW / report.months.length / 4) : 8;
  const barW =
    report.months.length > 0
      ? Math.max(10, (innerW - barGap * (report.months.length - 1)) / report.months.length)
      : 40;

  const barsSvg = report.months
    .map((m, idx) => {
      const h = (m.endingMrr / maxMrr) * innerH;
      const x = padLeft + idx * (barW + barGap);
      const y = 20 + (innerH - h);
      return `<g>
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="4" fill="#38bdf8">
          <title>${escapeHtml(m.month)}: ${m.endingMrr.toFixed(2)} ${escapeHtml(report.baseCurrency)} (${m.activeCustomers} active)</title>
        </rect>
        <text x="${(x + barW / 2).toFixed(1)}" y="${(chartH - 12).toFixed(1)}" font-size="10" fill="#94a3b8" text-anchor="middle">${escapeHtml(m.month.slice(2))}</text>
      </g>`;
    })
    .join('\n');

  const maxOffset = report.cohorts.reduce((mx, c) => Math.max(mx, c.retentionByOffset.length), 0);
  const cohortHeaders = Array.from({ length: maxOffset }, (_, i) => `<th>M${i}</th>`).join('');
  const cohortRowsHtml = report.cohorts
    .map((c) => {
      const cells = Array.from({ length: maxOffset }, (_, i) => {
        const entry = c.retentionByOffset[i];
        if (!entry) return '<td></td>';
        const pct = entry.mrrRetentionPct;
        const alpha = Math.min(0.85, Math.max(0.12, pct / 120));
        return `<td style="background: rgba(56, 189, 248, ${alpha.toFixed(2)});">${pct.toFixed(0)}%</td>`;
      }).join('');
      return `<tr><td><strong>${escapeHtml(c.cohortMonth)}</strong></td><td>${c.initialCustomers}</td><td>${c.initialMrr.toFixed(2)}</td>${cells}</tr>`;
    })
    .join('\n');

  const bridgeRowsHtml = report.months
    .map(
      (m) => `<tr>
      <td>${escapeHtml(m.month)}</td>
      <td>${m.endingMrr.toFixed(2)}</td>
      <td class="pos">+${m.newMrr.toFixed(2)}</td>
      <td class="pos">+${m.expansionMrr.toFixed(2)}</td>
      <td class="neg">-${m.contractionMrr.toFixed(2)}</td>
      <td class="neg">-${m.churnedMrr.toFixed(2)}</td>
      <td class="pos">+${m.reactivationMrr.toFixed(2)}</td>
      <td>${m.activeCustomers}</td>
      <td>${m.nrrPct !== null ? `${m.nrrPct.toFixed(1)}%` : '—'}</td>
    </tr>`,
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>mrrbox Revenue Report — ${escapeHtml(s.latestMonth ?? 'Empty')}</title>
  <style>
    :root { color-scheme: dark; }
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; margin: 0; padding: 32px 20px; }
    .wrap { max-width: 1080px; margin: 0 auto; }
    h1 { margin: 0 0 6px; font-size: 24px; }
    .sub { color: #94a3b8; font-size: 14px; margin-bottom: 24px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 14px; margin-bottom: 28px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 14px 16px; }
    .card .label { font-size: 12px; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.04em; }
    .card .val { font-size: 22px; font-weight: 700; margin-top: 6px; color: #f8fafc; }
    .panel { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 18px; margin-bottom: 22px; overflow-x: auto; }
    h2 { margin: 0 0 14px; font-size: 16px; color: #cbd5e1; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { padding: 8px 10px; border-bottom: 1px solid #334155; text-align: right; }
    th:first-child, td:first-child { text-align: left; }
    .pos { color: #4ade80; }
    .neg { color: #f87171; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>mrrbox Revenue &amp; Retention Report</h1>
    <div class="sub">Providers: ${escapeHtml(report.providers.join(', ') || 'none')} · Base Currency: ${escapeHtml(report.baseCurrency)} · Rows parsed: ${s.rowsParsed} (skipped: ${s.rowsSkipped})</div>
    <div class="cards">
      <div class="card"><div class="label">Current MRR</div><div class="val">${s.currentMrr.toFixed(2)} ${escapeHtml(report.baseCurrency)}</div></div>
      <div class="card"><div class="label">ARR Run-Rate</div><div class="val">${s.arr.toFixed(2)}</div></div>
      <div class="card"><div class="label">Active Customers</div><div class="val">${s.activeCustomers}</div></div>
      <div class="card"><div class="label">ARPU</div><div class="val">${s.arpu.toFixed(2)}</div></div>
      <div class="card"><div class="label">Latest NRR / GRR</div><div class="val">${s.latestNrrPct !== null ? `${s.latestNrrPct}%` : '—'} / ${s.latestGrrPct !== null ? `${s.latestGrrPct}%` : '—'}</div></div>
      <div class="card"><div class="label">Failed + Refunded</div><div class="val">${(s.totalFailedLeakage + s.totalRefundedLeakage).toFixed(2)}</div></div>
    </div>
    <div class="panel">
      <h2>Monthly Ending MRR Trajectory (${escapeHtml(report.baseCurrency)})</h2>
      <svg viewBox="0 0 ${chartW} ${chartH}" width="100%" style="max-height:240px;">
        <line x1="${padLeft}" y1="20" x2="${padLeft}" y2="${chartH - padBottom}" stroke="#475569" />
        <line x1="${padLeft}" y1="${chartH - padBottom}" x2="${chartW - 20}" y2="${chartH - padBottom}" stroke="#475569" />
        <text x="${padLeft - 6}" y="26" font-size="10" fill="#94a3b8" text-anchor="end">${maxMrr.toFixed(0)}</text>
        <text x="${padLeft - 6}" y="${chartH - padBottom}" font-size="10" fill="#94a3b8" text-anchor="end">0</text>
        ${barsSvg}
      </svg>
    </div>
    <div class="panel">
      <h2>MRR Movement Bridge</h2>
      <table>
        <thead><tr><th>Month</th><th>Ending MRR</th><th>New</th><th>Expansion</th><th>Contraction</th><th>Churned</th><th>Reactiv</th><th>Active</th><th>NRR</th></tr></thead>
        <tbody>${bridgeRowsHtml}</tbody>
      </table>
    </div>
    <div class="panel">
      <h2>Monthly MRR Cohort Retention</h2>
      <table>
        <thead><tr><th>Cohort</th><th>Init Cust</th><th>Init MRR</th>${cohortHeaders}</tr></thead>
        <tbody>${cohortRowsHtml}</tbody>
      </table>
    </div>
  </div>
</body>
</html>`;
}
