# mrrbox

**Zero-cloud Billing CSV-to-MRR, Cohort Retention & Churn Analyzer.**  
Turn exported **Stripe**, **Razorpay**, **Lemon Squeezy**, or **Gumroad** CSVs into accurate **MRR / ARR / NRR / GRR / ARPU / Cohort Retention / Failed-Payment Leakage** — via CLI, JSON, or a single-file offline HTML dashboard.

## Why `mrrbox`?

- **Zero SaaS fees & zero API tokens:** Runs 100% locally on CSV exports (never upload revenue/customer data to third-party analytics).
- **Multi-provider auto-detection:** Parses Stripe, Razorpay, Lemon Squeezy, Gumroad, and generic billing CSVs out of the box (including merging multiple exports together!).
- **Real MRR movement bridge:** Tracks `New`, `Expansion`, `Contraction`, `Churn`, `Reactivation`, `NRR %`, `GRR %`, `Logo Churn %`, and spreads annual/quarterly invoices properly across active months.
- **Revenue leakage spotlight:** Quantifies failed payments and refunds separately so founders know how much recoverable revenue is slipping through dunning.
- **Self-contained HTML report:** `--html report.html` generates a dark-mode interactive report with SVG charts and cohort heatmap and zero external CDNs.

## Usage

```bash
npx mrrbox report invoices.csv
npx mrrbox report stripe.csv razorpay.csv --html mrr.html
npx mrrbox report stripe.csv --json --currency EUR --fx EUR:1,USD:0.92
npx mrrbox report stripe_cents.csv --cents
```

## License

MIT
