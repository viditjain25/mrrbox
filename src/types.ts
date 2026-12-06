export type ProviderType = 'stripe' | 'razorpay' | 'lemonsqueezy' | 'gumroad' | 'generic';

export type BillingInterval = 'month' | 'year' | 'quarter' | 'week' | 'one_time';

export type TransactionStatus = 'paid' | 'failed' | 'refunded' | 'canceled';

export interface NormalizedTransaction {
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  customer: string;
  amount: number; // Major unit in native currency (after any --cents division)
  currency: string;
  normalizedAmount: number; // Converted to report currency
  mrrContribution: number; // Monthly normalized recurring revenue
  interval: BillingInterval;
  status: TransactionStatus;
  plan?: string;
}

export interface MonthMetrics {
  month: string;
  startingMrr: number;
  newMrr: number;
  expansionMrr: number;
  contractionMrr: number;
  churnedMrr: number;
  reactivationMrr: number;
  endingMrr: number;
  arr: number;
  activeCustomers: number;
  churnedCustomers: number;
  arpu: number;
  nrrPct: number | null;
  grrPct: number | null;
  logoChurnPct: number | null;
  failedChargesCount: number;
  failedChargesAmount: number;
  refundedCount: number;
  refundedAmount: number;
}

export interface CohortRow {
  cohortMonth: string;
  initialCustomers: number;
  initialMrr: number;
  retentionByOffset: Array<{
    offset: number;
    month: string;
    activeCustomers: number;
    retainedMrr: number;
    mrrRetentionPct: number;
    logoRetentionPct: number;
  }>;
}

export interface CustomerSummary {
  customer: string;
  firstMonth: string;
  latestMonth: string;
  currentMrr: number;
  totalCollected: number;
  status: 'active' | 'churned';
}

export interface RevenueReport {
  schemaVersion: '1.0';
  tool: 'mrrbox';
  version: string;
  providers: ProviderType[];
  baseCurrency: string;
  fxRatesUsed: Record<string, number>;
  summary: {
    rowsParsed: number;
    rowsSkipped: number;
    latestMonth: string | null;
    currentMrr: number;
    arr: number;
    activeCustomers: number;
    arpu: number;
    latestNrrPct: number | null;
    latestGrrPct: number | null;
    totalFailedLeakage: number;
    totalRefundedLeakage: number;
  };
  byCurrency: Record<string, { paidTotal: number; mrrLatest: number }>;
  months: MonthMetrics[];
  cohorts: CohortRow[];
  topCustomers: CustomerSummary[];
}

export interface AnalyzeOptions {
  baseCurrency?: string;
  fxRates?: Record<string, number>;
  cents?: boolean | 'auto';
  includeOneTime?: boolean;
  version?: string;
}
