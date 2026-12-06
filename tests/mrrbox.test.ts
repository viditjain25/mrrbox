import { afterEach, describe, expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeBillingCsvs, parseBillingCsv, parseCsvRecords, renderHtmlReport } from '../src/index.js';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('parseCsvRecords & multi-provider detection', () => {
  it('handles quoted commas and escaped double quotes', () => {
    const csv = `Customer ID,Plan,Amount Paid,Created (UTC),Currency,Interval,Status\n"cus_1","Pro, ""Annual""",120.00,2026-01-15 10:00:00,usd,year,paid\n`;
    const rows = parseCsvRecords(csv);
    expect(rows).toHaveLength(2);
    expect(rows[1]![1]).toBe('Pro, "Annual"');
  });

  it('auto-detects Stripe, Razorpay, Lemon Squeezy, and Gumroad formats cleanly', () => {
    const stripe = `Customer ID,Amount Paid,Created (UTC),Currency,Interval,Status\nc1,49.00,2026-01-01,usd,month,paid\n`;
    const razorpay = `subscription_id,customer_id,plan_amount,billing_cycle,created_at,currency,status\nsub_1,cust_r1,999,monthly,2026-01-05,INR,active\n`;
    const lemon = `order_id,user_email,total,billing_reason,created_at,currency,status\no1,a@b.co,29.00,subscription_payment,2026-01-10,USD,paid\n`;
    const gumroad = `Email,Price,Recurrence,Sale timestamp,Refunded\nx@y.co,$15.00,monthly,2026-01-12,false\n`;

    expect(parseBillingCsv(stripe, { baseCurrency: 'USD', fxRates: {}, cents: 'auto', includeOneTime: false }).provider).toBe('stripe');
    expect(parseBillingCsv(razorpay, { baseCurrency: 'USD', fxRates: {}, cents: 'auto', includeOneTime: false }).provider).toBe('razorpay');
    expect(parseBillingCsv(lemon, { baseCurrency: 'USD', fxRates: {}, cents: 'auto', includeOneTime: false }).provider).toBe('lemonsqueezy');
    expect(parseBillingCsv(gumroad, { baseCurrency: 'USD', fxRates: {}, cents: 'auto', includeOneTime: false }).provider).toBe('gumroad');
  });
});

describe('analyzeBillingCsvs MRR bridge, NRR/GRR, cohorts & leakage', () => {
  it('computes new, expansion, contraction, churn, reactivation, NRR/GRR, cohorts, and leakage', () => {
    const csv = [
      'Customer ID,Amount Paid,Created (UTC),Currency,Interval,Status',
      // Month 2026-01: c1 ($100), c2 ($50) -> Starting 0, New $150, Ending $150
      'c1,100,2026-01-05,usd,month,paid',
      'c2,50,2026-01-10,usd,month,paid',
      // Month 2026-02: c1 upgrades ($150 -> +50 exp), c2 churns (-50 churn), c3 joins ($80 new), c4 failed ($40) -> Ending 230
      'c1,150,2026-02-05,usd,month,paid',
      'c3,80,2026-02-08,usd,month,paid',
      'c4,40,2026-02-12,usd,month,failed',
      // Month 2026-03: c1 contracts ($120 -> -30 contr), c2 reactivates ($50 -> +50 reactiv), c3 refunded -> +c3 churn (-80), Ending 170
      'c1,120,2026-03-05,usd,month,paid',
      'c2,50,2026-03-10,usd,month,paid',
      'c3,80,2026-03-11,usd,month,refunded',
    ].join('\n');

    const report = analyzeBillingCsvs([csv]);
    expect(report.months).toHaveLength(3);

    const feb = report.months[1]!;
    expect(feb.startingMrr).toBe(150);
    expect(feb.expansionMrr).toBe(50);
    expect(feb.churnedMrr).toBe(50);
    expect(feb.newMrr).toBe(80);
    expect(feb.endingMrr).toBe(230);
    expect(feb.nrrPct).toBe(100);
    expect(feb.grrPct).toBe(66.67);
    expect(feb.failedChargesCount).toBe(1);
    expect(feb.failedChargesAmount).toBe(40);

    const mar = report.months[2]!;
    expect(mar.contractionMrr).toBe(30);
    expect(mar.reactivationMrr).toBe(50);
    expect(mar.churnedMrr).toBe(80);
    expect(mar.endingMrr).toBe(170);
    expect(report.summary.totalFailedLeakage).toBe(40);
    expect(report.summary.totalRefundedLeakage).toBe(80);

    expect(report.cohorts[0]!.cohortMonth).toBe('2026-01');
    expect(report.cohorts[0]!.initialCustomers).toBe(2);
    expect(report.cohorts[0]!.retentionByOffset[2]!.retainedMrr).toBe(170);
  });

  it('normalizes annual plans across 12 months and honors multi-currency FX + cents flag', () => {
    const csv = [
      'Customer ID,Amount Paid,Created (UTC),Currency,Interval,Status',
      'annual_eur,120000,2026-01-01,EUR,year,paid',
    ].join('\n');
    const report = analyzeBillingCsvs([csv], {
      cents: true,
      baseCurrency: 'USD',
      fxRates: { USD: 1, EUR: 1.1 },
    });
    // 120000 cents = 1200 EUR -> * 1.1 = 1320 USD / 12 = 110 USD MRR
    expect(report.summary.currentMrr).toBe(110);
    expect(report.summary.arr).toBe(1320);
  });

  it('renders a standalone HTML report and supports CLI --json + --html execution', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mrrbox-test-'));
    tempDirs.push(dir);
    const csvPath = path.join(dir, 'stripe.csv');
    const htmlPath = path.join(dir, 'out', 'report.html');
    fs.writeFileSync(
      csvPath,
      'Customer ID,Amount Paid,Created (UTC),Currency,Interval,Status\nc1,49.00,2026-01-01,usd,month,paid\n',
    );

    const runner = path.resolve(import.meta.dir, '..', 'src', 'cli.ts');
    const stdout = execFileSync(process.execPath, [runner, 'report', csvPath, '--json', '--html', htmlPath], {
      encoding: 'utf-8',
    });
    const parsed = JSON.parse(stdout) as { summary: { currentMrr: number } };
    expect(parsed.summary.currentMrr).toBe(49);
    const html = fs.readFileSync(htmlPath, 'utf-8');
    expect(html).toContain('<svg viewBox=');
    expect(html).toContain('49.00 USD');
    expect(renderHtmlReport(JSON.parse(stdout))).toContain('Cohort Retention');
  });
});
