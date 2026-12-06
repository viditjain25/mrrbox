import { DEFAULT_FX_TO_USD, parseBillingCsv } from './csv.js';
import type {
  AnalyzeOptions,
  CohortRow,
  CustomerSummary,
  MonthMetrics,
  NormalizedTransaction,
  ProviderType,
  RevenueReport,
} from './types.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function enumerateMonthRange(startMonth: string, endMonth: string): string[] {
  const [sy, sm] = startMonth.split('-').map(Number);
  const [ey, em] = endMonth.split('-').map(Number);
  if (!sy || !sm || !ey || !em) return [startMonth];
  const out: string[] = [];
  let y = sy;
  let m = sm;
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

export function analyzeBillingCsvs(csvContents: string[], options: AnalyzeOptions = {}): RevenueReport {
  const baseCurrency = (options.baseCurrency ?? 'USD').toUpperCase();
  const fxRates: Record<string, number> = {
    ...DEFAULT_FX_TO_USD,
    ...(options.fxRates ?? {}),
  };
  const cents = options.cents ?? 'auto';
  const includeOneTime = options.includeOneTime ?? false;
  const version = options.version ?? '0.1.0';

  const providersSet = new Set<ProviderType>();
  const allTx: NormalizedTransaction[] = [];
  let rowsParsed = 0;
  let rowsSkipped = 0;

  for (const content of csvContents) {
    const parsed = parseBillingCsv(content, { baseCurrency, fxRates, cents, includeOneTime });
    if (parsed.rowsParsed > 0) providersSet.add(parsed.provider);
    rowsParsed += parsed.rowsParsed;
    rowsSkipped += parsed.rowsSkipped;
    allTx.push(...parsed.transactions);
  }

  const byCurrency: Record<string, { paidTotal: number; mrrLatest: number }> = {};

  if (allTx.length === 0) {
    return {
      schemaVersion: '1.0',
      tool: 'mrrbox',
      version,
      providers: [...providersSet],
      baseCurrency,
      fxRatesUsed: fxRates,
      summary: {
        rowsParsed,
        rowsSkipped,
        latestMonth: null,
        currentMrr: 0,
        arr: 0,
        activeCustomers: 0,
        arpu: 0,
        latestNrrPct: null,
        latestGrrPct: null,
        totalFailedLeakage: 0,
        totalRefundedLeakage: 0,
      },
      byCurrency,
      months: [],
      cohorts: [],
      topCustomers: [],
    };
  }

  allTx.sort((a, b) => a.date.localeCompare(b.date));
  const minMonth = allTx[0]!.month;
  const maxMonth = allTx[allTx.length - 1]!.month;
  const monthTimeline = enumerateMonthRange(minMonth, maxMonth);

  // Per-month per-customer active MRR & annual/quarterly carry-forward tracking
  // Carry forward multi-month plans (annual=12 months, quarter=3 months) unless explicitly canceled/refunded in a later month.
  const customerMonthlyMrr = new Map<string, Map<string, number>>();
  const customerNativeMrrLatest = new Map<string, { currency: string; mrr: number }>();
  const customerTotals = new Map<
    string,
    { firstMonth: string; latestMonth: string; totalCollected: number }
  >();
  const leakageByMonth = new Map<
    string,
    { failedCount: number; failedAmount: number; refundedCount: number; refundedAmount: number }
  >();

  let totalFailedLeakage = 0;
  let totalRefundedLeakage = 0;

  const addCustomerMonthMrr = (customer: string, monthIdx: number, delta: number) => {
    const m = monthTimeline[monthIdx];
    if (!m) return;
    let map = customerMonthlyMrr.get(customer);
    if (!map) {
      map = new Map<string, number>();
      customerMonthlyMrr.set(customer, map);
    }
    map.set(m, Math.max(0, (map.get(m) ?? 0) + delta));
  };

  for (const tx of allTx) {
    const leak = leakageByMonth.get(tx.month) ?? {
      failedCount: 0,
      failedAmount: 0,
      refundedCount: 0,
      refundedAmount: 0,
    };

    if (tx.status === 'failed') {
      leak.failedCount++;
      leak.failedAmount += tx.normalizedAmount;
      totalFailedLeakage += tx.normalizedAmount;
      leakageByMonth.set(tx.month, leak);
      continue;
    }

    if (tx.status === 'refunded') {
      leak.refundedCount++;
      leak.refundedAmount += tx.normalizedAmount;
      totalRefundedLeakage += tx.normalizedAmount;
      leakageByMonth.set(tx.month, leak);
      continue;
    }

    if (tx.status === 'canceled') {
      continue;
    }

    // status === 'paid'
    const curBucket = byCurrency[tx.currency] ?? { paidTotal: 0, mrrLatest: 0 };
    curBucket.paidTotal += tx.amount;
    byCurrency[tx.currency] = curBucket;

    const cust = customerTotals.get(tx.customer) ?? {
      firstMonth: tx.month,
      latestMonth: tx.month,
      totalCollected: 0,
    };
    if (tx.month < cust.firstMonth) cust.firstMonth = tx.month;
    if (tx.month > cust.latestMonth) cust.latestMonth = tx.month;
    cust.totalCollected += tx.normalizedAmount;
    customerTotals.set(tx.customer, cust);

    const startIdx = monthTimeline.indexOf(tx.month);
    const span = tx.interval === 'year' ? 12 : tx.interval === 'quarter' ? 3 : 1;
    if (tx.mrrContribution > 0 && startIdx !== -1) {
      for (let offset = 0; offset < span && startIdx + offset < monthTimeline.length; offset++) {
        addCustomerMonthMrr(tx.customer, startIdx + offset, tx.mrrContribution);
      }
      if (startIdx + span - 1 >= monthTimeline.length - 1) {
        customerNativeMrrLatest.set(tx.customer, { currency: tx.currency, mrr: tx.mrrContribution });
      }
    }
  }

  for (const { currency, mrr } of customerNativeMrrLatest.values()) {
    const bucket = byCurrency[currency];
    if (bucket) bucket.mrrLatest += mrr;
  }
  for (const b of Object.values(byCurrency)) {
    b.paidTotal = round2(b.paidTotal);
    b.mrrLatest = round2(b.mrrLatest);
  }

  // Build month-by-month MRR bridge
  const months: MonthMetrics[] = [];
  const everActiveCustomers = new Set<string>();
  let prevMap = new Map<string, number>();

  for (const month of monthTimeline) {
    const currMap = new Map<string, number>();
    for (const [cust, mMap] of customerMonthlyMrr.entries()) {
      const val = mMap.get(month) ?? 0;
      if (val > 0.0001) {
        currMap.set(cust, val);
      }
    }

    let startingMrr = 0;
    for (const v of prevMap.values()) startingMrr += v;

    let newMrr = 0;
    let expansionMrr = 0;
    let contractionMrr = 0;
    let churnedMrr = 0;
    let reactivationMrr = 0;
    let churnedCustomers = 0;

    const allCustomersThisStep = new Set<string>([...prevMap.keys(), ...currMap.keys()]);
    for (const cust of allCustomersThisStep) {
      const prev = prevMap.get(cust) ?? 0;
      const curr = currMap.get(cust) ?? 0;
      if (prev === 0 && curr > 0) {
        if (everActiveCustomers.has(cust)) {
          reactivationMrr += curr;
        } else {
          newMrr += curr;
        }
        everActiveCustomers.add(cust);
      } else if (prev > 0 && curr === 0) {
        churnedMrr += prev;
        churnedCustomers++;
      } else if (curr > prev) {
        expansionMrr += curr - prev;
      } else if (curr < prev) {
        contractionMrr += prev - curr;
      }
    }

    let endingMrr = 0;
    for (const v of currMap.values()) endingMrr += v;

    const activeCustomers = currMap.size;
    const prevActiveCustomers = prevMap.size;
    const arpu = activeCustomers > 0 ? endingMrr / activeCustomers : 0;
    const nrrPct =
      startingMrr > 0
        ? ((startingMrr + expansionMrr - contractionMrr - churnedMrr) / startingMrr) * 100
        : null;
    const grrPct =
      startingMrr > 0
        ? (Math.max(0, startingMrr - contractionMrr - churnedMrr) / startingMrr) * 100
        : null;
    const logoChurnPct = prevActiveCustomers > 0 ? (churnedCustomers / prevActiveCustomers) * 100 : null;

    const leak = leakageByMonth.get(month) ?? {
      failedCount: 0,
      failedAmount: 0,
      refundedCount: 0,
      refundedAmount: 0,
    };

    months.push({
      month,
      startingMrr: round2(startingMrr),
      newMrr: round2(newMrr),
      expansionMrr: round2(expansionMrr),
      contractionMrr: round2(contractionMrr),
      churnedMrr: round2(churnedMrr),
      reactivationMrr: round2(reactivationMrr),
      endingMrr: round2(endingMrr),
      arr: round2(endingMrr * 12),
      activeCustomers,
      churnedCustomers,
      arpu: round2(arpu),
      nrrPct: nrrPct === null ? null : round2(nrrPct),
      grrPct: grrPct === null ? null : round2(grrPct),
      logoChurnPct: logoChurnPct === null ? null : round2(logoChurnPct),
      failedChargesCount: leak.failedCount,
      failedChargesAmount: round2(leak.failedAmount),
      refundedCount: leak.refundedCount,
      refundedAmount: round2(leak.refundedAmount),
    });

    prevMap = currMap;
  }

  // Build cohort retention matrix grouped by first active MRR month
  const cohortMembers = new Map<string, string[]>();
  for (const [cust, mMap] of customerMonthlyMrr.entries()) {
    const activeMonths = [...mMap.entries()]
      .filter(([, v]) => v > 0.0001)
      .map(([m]) => m)
      .sort();
    const first = activeMonths[0];
    if (!first) continue;
    const arr = cohortMembers.get(first) ?? [];
    arr.push(cust);
    cohortMembers.set(first, arr);
  }

  const cohorts: CohortRow[] = [];
  for (const cohortMonth of monthTimeline) {
    const members = cohortMembers.get(cohortMonth);
    if (!members || members.length === 0) continue;
    const startIdx = monthTimeline.indexOf(cohortMonth);
    let initialMrr = 0;
    for (const c of members) {
      initialMrr += customerMonthlyMrr.get(c)?.get(cohortMonth) ?? 0;
    }

    const retentionByOffset: CohortRow['retentionByOffset'] = [];
    for (let offset = 0; startIdx + offset < monthTimeline.length; offset++) {
      const m = monthTimeline[startIdx + offset]!;
      let retainedMrr = 0;
      let activeCount = 0;
      for (const c of members) {
        const v = customerMonthlyMrr.get(c)?.get(m) ?? 0;
        if (v > 0.0001) {
          retainedMrr += v;
          activeCount++;
        }
      }
      retentionByOffset.push({
        offset,
        month: m,
        activeCustomers: activeCount,
        retainedMrr: round2(retainedMrr),
        mrrRetentionPct: initialMrr > 0 ? round2((retainedMrr / initialMrr) * 100) : 0,
        logoRetentionPct: round2((activeCount / members.length) * 100),
      });
    }

    cohorts.push({
      cohortMonth,
      initialCustomers: members.length,
      initialMrr: round2(initialMrr),
      retentionByOffset,
    });
  }

  const latest = months[months.length - 1] ?? null;
  const topCustomers: CustomerSummary[] = [...customerTotals.entries()]
    .map(([customer, meta]): CustomerSummary => {
      const currentMrr = latest ? customerMonthlyMrr.get(customer)?.get(latest.month) ?? 0 : 0;
      return {
        customer,
        firstMonth: meta.firstMonth,
        latestMonth: meta.latestMonth,
        currentMrr: round2(currentMrr),
        totalCollected: round2(meta.totalCollected),
        status: currentMrr > 0.0001 ? 'active' : 'churned',
      };
    })
    .sort((a, b) => b.currentMrr - a.currentMrr || b.totalCollected - a.totalCollected)
    .slice(0, 15);

  return {
    schemaVersion: '1.0',
    tool: 'mrrbox',
    version,
    providers: [...providersSet],
    baseCurrency,
    fxRatesUsed: fxRates,
    summary: {
      rowsParsed,
      rowsSkipped,
      latestMonth: latest?.month ?? null,
      currentMrr: latest?.endingMrr ?? 0,
      arr: latest?.arr ?? 0,
      activeCustomers: latest?.activeCustomers ?? 0,
      arpu: latest?.arpu ?? 0,
      latestNrrPct: latest?.nrrPct ?? null,
      latestGrrPct: latest?.grrPct ?? null,
      totalFailedLeakage: round2(totalFailedLeakage),
      totalRefundedLeakage: round2(totalRefundedLeakage),
    },
    byCurrency,
    months,
    cohorts,
    topCustomers,
  };
}

export function formatRevenueText(report: RevenueReport): string {
  const s = report.summary;
  const lines: string[] = [];
  lines.push(
    `mrrbox v${report.version} — providers: ${report.providers.join(', ') || 'none'} | base: ${report.baseCurrency}`,
  );
  if (report.months.length === 0) {
    lines.push('No valid billing transactions parsed.');
    return lines.join('\n');
  }

  lines.push(
    `Latest (${s.latestMonth}): MRR ${s.currentMrr.toFixed(2)} ${report.baseCurrency} | ARR ${s.arr.toFixed(2)} | Active ${s.activeCustomers} | ARPU ${s.arpu.toFixed(2)} | NRR ${s.latestNrrPct !== null ? `${s.latestNrrPct}%` : 'n/a'} | GRR ${s.latestGrrPct !== null ? `${s.latestGrrPct}%` : 'n/a'}`,
  );
  lines.push(
    `Leakage: Failed ${s.totalFailedLeakage.toFixed(2)} ${report.baseCurrency} | Refunded ${s.totalRefundedLeakage.toFixed(2)} ${report.baseCurrency}`,
  );
  lines.push('');
  lines.push('Month      | Ending MRR | New      | Expan    | Contr    | Churn    | Reactiv  | Active | NRR');
  lines.push('-----------+------------+----------+----------+----------+----------+----------+--------+-------');
  for (const m of report.months) {
    lines.push(
      `${m.month.padEnd(10)} | ${m.endingMrr.toFixed(2).padStart(10)} | ${m.newMrr.toFixed(2).padStart(8)} | ${m.expansionMrr.toFixed(2).padStart(8)} | ${m.contractionMrr.toFixed(2).padStart(8)} | ${m.churnedMrr.toFixed(2).padStart(8)} | ${m.reactivationMrr.toFixed(2).padStart(8)} | ${String(m.activeCustomers).padStart(6)} | ${m.nrrPct !== null ? `${m.nrrPct}%`.padStart(6) : '   n/a'}`,
    );
  }

  return lines.join('\n');
}
