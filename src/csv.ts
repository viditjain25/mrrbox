import type { BillingInterval, NormalizedTransaction, ProviderType, TransactionStatus } from './types.js';

export const DEFAULT_FX_TO_USD: Record<string, number> = {
  USD: 1,
  EUR: 1.08,
  GBP: 1.27,
  CAD: 0.72,
  AUD: 0.65,
  INR: 0.0118,
  SGD: 0.74,
  JPY: 0.0065,
};

/**
 * Pure RFC-4180 CSV parser supporting quoted fields, embedded commas/newlines,
 * UTF-8 BOM stripping, and escaped double quotes (`""`).
 */
export function parseCsvRecords(raw: string): string[][] {
  const input = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function normHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

export function detectProvider(headers: string[]): ProviderType {
  const set = new Set(headers.map(normHeader));
  if (set.has('subscription_id') && (set.has('billing_cycle') || set.has('entity') || set.has('razorpay_payment_id'))) {
    return 'razorpay';
  }
  if (set.has('order_id') && (set.has('user_email') || set.has('store_id') || set.has('billing_reason'))) {
    return 'lemonsqueezy';
  }
  if (set.has('sale_timestamp') || (set.has('recurrence') && set.has('chargedback'))) {
    return 'gumroad';
  }
  if (
    set.has('customer_id') ||
    set.has('customer_email') ||
    set.has('created_utc') ||
    set.has('amount_paid') ||
    set.has('stripe_customer_id')
  ) {
    return 'stripe';
  }
  return 'generic';
}

function parseNumericAmount(raw: string): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[$€£¥₹,\s]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseDateIso(raw: string): { date: string; month: string } | null {
  const s = raw.trim();
  if (!s) return null;

  // Unix epoch seconds or ms
  if (/^\d{10}$/.test(s)) {
    const d = new Date(Number(s) * 1000);
    if (!Number.isNaN(d.getTime())) {
      const iso = d.toISOString().slice(0, 10);
      return { date: iso, month: iso.slice(0, 7) };
    }
  }
  if (/^\d{13}$/.test(s)) {
    const d = new Date(Number(s));
    if (!Number.isNaN(d.getTime())) {
      const iso = d.toISOString().slice(0, 10);
      return { date: iso, month: iso.slice(0, 7) };
    }
  }

  // YYYY-MM-DD...
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (isoMatch) {
    const y = isoMatch[1]!;
    const m = isoMatch[2]!.padStart(2, '0');
    const d = isoMatch[3]!.padStart(2, '0');
    return { date: `${y}-${m}-${d}`, month: `${y}-${m}` };
  }

  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const iso = parsed.toISOString().slice(0, 10);
    return { date: iso, month: iso.slice(0, 7) };
  }
  return null;
}

function normalizeInterval(raw: string): BillingInterval {
  const s = raw.trim().toLowerCase();
  if (!s) return 'month';
  if (s.includes('year') || s === 'yr' || s === 'annual' || s === 'annually') return 'year';
  if (s.includes('quarter') || s === 'qtr') return 'quarter';
  if (s.includes('week') || s === 'wk') return 'week';
  if (s.includes('one') || s === 'once' || s === 'single' || s === 'lifetime') return 'one_time';
  if (s.includes('month') || s === 'mo' || s === 'recurring') return 'month';
  return 'month';
}

function normalizeStatus(raw: string, refundedFlag = ''): TransactionStatus {
  if (/^(true|yes|1)$/i.test(refundedFlag.trim())) return 'refunded';
  const s = raw.trim().toLowerCase();
  if (!s || s === 'paid' || s === 'succeeded' || s === 'captured' || s === 'active' || s === 'complete' || s === 'completed') {
    return 'paid';
  }
  if (s.includes('refund') || s.includes('chargeback') || s.includes('disput')) return 'refunded';
  if (s.includes('cancel') || s.includes('churn') || s.includes('expired') || s.includes('halted')) return 'canceled';
  if (s.includes('fail') || s.includes('unpaid') || s.includes('past_due') || s.includes('declined')) return 'failed';
  return 'paid';
}

export function intervalToMonthly(amount: number, interval: BillingInterval, includeOneTime: boolean): number {
  switch (interval) {
    case 'month':
      return amount;
    case 'year':
      return amount / 12;
    case 'quarter':
      return amount / 3;
    case 'week':
      return (amount * 52) / 12;
    case 'one_time':
      return includeOneTime ? amount : 0;
  }
}

export interface ParsedCsvResult {
  provider: ProviderType;
  transactions: NormalizedTransaction[];
  rowsParsed: number;
  rowsSkipped: number;
}

export function parseBillingCsv(
  rawCsv: string,
  options: {
    baseCurrency: string;
    fxRates: Record<string, number>;
    cents: boolean | 'auto';
    includeOneTime: boolean;
  },
): ParsedCsvResult {
  const records = parseCsvRecords(rawCsv);
  if (records.length < 2) {
    return { provider: 'generic', transactions: [], rowsParsed: 0, rowsSkipped: 0 };
  }

  const rawHeaders = records[0]!;
  const headers = rawHeaders.map(normHeader);
  const provider = detectProvider(rawHeaders);

  const findCol = (candidates: string[]): number => {
    for (const c of candidates) {
      const idx = headers.indexOf(c);
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const colDate = findCol([
    'created_utc',
    'created_at',
    'created',
    'sale_timestamp',
    'date',
    'timestamp',
    'paid_at',
    'period_start',
  ]);
  const colCustomer = findCol([
    'customer_id',
    'customer_email',
    'user_email',
    'email',
    'customer',
    'customer_name',
    'subscription_id',
    'account',
  ]);
  const colAmount = findCol([
    'amount_paid',
    'plan_amount',
    'total',
    'price',
    'amount',
    'amount_in_cents',
    'amount_paise',
    'mrr',
    'net',
  ]);
  const colCurrency = findCol(['currency', 'currency_code']);
  const colInterval = findCol(['interval', 'billing_cycle', 'period', 'recurrence', 'cadence', 'plan_interval']);
  const colStatus = findCol(['status', 'payment_status', 'state']);
  const colRefunded = findCol(['refunded', 'amount_refunded']);
  const colPlan = findCol(['plan', 'plan_name', 'variant_name', 'product_name', 'description']);

  const amountHeaderName = colAmount !== -1 ? headers[colAmount]! : '';
  const explicitMinorUnitHeader =
    amountHeaderName.includes('cent') || amountHeaderName.includes('paise') || amountHeaderName.includes('minor');

  const transactions: NormalizedTransaction[] = [];
  let rowsSkipped = 0;

  for (let r = 1; r < records.length; r++) {
    const row = records[r]!;
    const dateVal = colDate !== -1 ? row[colDate] ?? '' : '';
    const parsedDate = parseDateIso(dateVal);
    const amountRaw = colAmount !== -1 ? row[colAmount] ?? '' : '';
    let amount = parseNumericAmount(amountRaw);
    const customer = (colCustomer !== -1 ? row[colCustomer] ?? '' : '').trim();

    if (!parsedDate || amount === null || !customer) {
      rowsSkipped++;
      continue;
    }

    const currency = ((colCurrency !== -1 ? row[colCurrency] : '') || options.baseCurrency).trim().toUpperCase();
    const useCents = options.cents === true || (options.cents === 'auto' && explicitMinorUnitHeader);
    if (useCents) {
      amount = amount / 100;
    }

    const intervalRaw = colInterval !== -1 ? row[colInterval] ?? '' : '';
    const interval = normalizeInterval(intervalRaw);
    const statusRaw = colStatus !== -1 ? row[colStatus] ?? '' : '';
    const refundedFlag = colRefunded !== -1 ? row[colRefunded] ?? '' : '';
    const refundedNum = parseNumericAmount(refundedFlag);
    const status =
      refundedNum !== null && refundedNum > 0 ? 'refunded' : normalizeStatus(statusRaw, refundedFlag);

    const rateToUsd = options.fxRates[currency] ?? DEFAULT_FX_TO_USD[currency] ?? 1;
    const baseRate = options.fxRates[options.baseCurrency] ?? DEFAULT_FX_TO_USD[options.baseCurrency] ?? 1;
    const fxMultiplier = baseRate > 0 ? rateToUsd / baseRate : 1;
    const normalizedAmount = amount * fxMultiplier;

    const mrrContribution =
      status === 'paid' ? intervalToMonthly(normalizedAmount, interval, options.includeOneTime) : 0;

    transactions.push({
      date: parsedDate.date,
      month: parsedDate.month,
      customer,
      amount,
      currency,
      normalizedAmount,
      mrrContribution,
      interval,
      status,
      ...(colPlan !== -1 && row[colPlan] ? { plan: row[colPlan]! } : {}),
    });
  }

  return {
    provider,
    transactions,
    rowsParsed: records.length - 1,
    rowsSkipped,
  };
}
