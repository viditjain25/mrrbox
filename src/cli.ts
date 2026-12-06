#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeBillingCsvs, formatRevenueText } from './analyzer.js';
import { renderHtmlReport } from './html.js';

function readPackageVersion(): string {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(fs.readFileSync(path.resolve(here, '..', 'package.json'), 'utf-8')) as {
      version?: string;
    };
    return pkg.version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
}

function parseFxPairs(raw: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of raw.split(',')) {
    const [cur, val] = part.split(':').map((s) => s.trim());
    if (!cur || !val) continue;
    const num = Number(val);
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error(`Invalid FX rate pair: ${part}`);
    }
    out[cur.toUpperCase()] = num;
  }
  return out;
}

function printHelp(): void {
  console.log(`mrrbox — Zero-cloud Stripe, Razorpay, Lemon Squeezy & Gumroad CSV-to-MRR analyzer

Usage:
  mrrbox report <file.csv...> [options]

Options:
  --currency <code>        Base reporting currency (default: USD)
  --fx <PAIRS>             Custom USD FX rates, e.g. USD:1,EUR:1.09,INR:0.012
  --cents                  Treat all raw CSV amounts as minor units (divide by 100)
  --include-one-time       Include one-time payments in MRR instead of filtering them
  --json                   Emit machine-readable JSON metrics
  --html <out.html>        Write self-contained interactive HTML report to disk
  -h, --help               Show this help text
  -v, --version            Show version
`);
}

function main(): number {
  const args = process.argv.slice(2);
  if (args.includes('-h') || args.includes('--help')) {
    printHelp();
    return 0;
  }
  if (args.includes('-v') || args.includes('--version')) {
    console.log(readPackageVersion());
    return 0;
  }

  let idx = 0;
  if (args[0] === 'report' || args[0] === 'analyze') {
    idx = 1;
  }

  let baseCurrency = 'USD';
  let fxRates: Record<string, number> = {};
  let cents: boolean | 'auto' = 'auto';
  let includeOneTime = false;
  let asJson = false;
  let htmlOut: string | null = null;
  const files: string[] = [];

  for (; idx < args.length; idx++) {
    const arg = args[idx]!;
    if (arg === '--json') {
      asJson = true;
    } else if (arg === '--cents') {
      cents = true;
    } else if (arg === '--include-one-time') {
      includeOneTime = true;
    } else if (arg === '--currency') {
      const next = args[++idx];
      if (!next) {
        console.error('error: --currency requires a currency code');
        return 2;
      }
      baseCurrency = next.toUpperCase();
    } else if (arg === '--fx') {
      const next = args[++idx];
      if (!next) {
        console.error('error: --fx requires rate pairs like EUR:1.09,INR:0.012');
        return 2;
      }
      try {
        fxRates = { ...fxRates, ...parseFxPairs(next) };
      } catch (err) {
        console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
        return 2;
      }
    } else if (arg === '--html') {
      const next = args[++idx];
      if (!next) {
        console.error('error: --html requires an output file path');
        return 2;
      }
      htmlOut = next;
    } else if (arg.startsWith('-')) {
      console.error(`error: unknown flag ${arg}`);
      return 2;
    } else {
      files.push(arg);
    }
  }

  if (files.length === 0) {
    console.error('error: provide at least one billing CSV file');
    return 2;
  }

  try {
    const contents = files.map((f) => {
      if (!fs.existsSync(f)) throw new Error(`File not found: ${f}`);
      return fs.readFileSync(f, 'utf-8');
    });

    const report = analyzeBillingCsvs(contents, {
      baseCurrency,
      fxRates,
      cents,
      includeOneTime,
      version: readPackageVersion(),
    });

    if (htmlOut) {
      fs.mkdirSync(path.dirname(path.resolve(htmlOut)), { recursive: true });
      fs.writeFileSync(htmlOut, renderHtmlReport(report), 'utf-8');
    }

    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatRevenueText(report));
      if (htmlOut) console.log(`\nHTML dashboard written to ${htmlOut}`);
    }

    return 0;
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
    return 2;
  }
}

process.exitCode = main();
