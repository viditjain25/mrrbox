---
name: mrrbox
description: Zero-cloud billing CSV-to-MRR, ARR, NRR/GRR, cohort retention, and failed-payment analyzer + interactive static HTML report. Use when founders/teams analyze Stripe, Razorpay, Lemon Squeezy, or Gumroad CSV exports locally without connecting paid cloud analytics.
---

# mrrbox

Compute SaaS revenue metrics locally from CSV exports — zero API keys, zero cloud uploads.

```bash
# Terminal summary + interactive HTML dashboard
npx mrrbox report stripe_invoices.csv --html mrr-report.html

# Combine multiple providers with custom FX rates & minor-unit cents conversion
npx mrrbox report stripe.csv razorpay.csv --currency USD --fx INR:0.0118,EUR:1.09 --json
```
