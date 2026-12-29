# Payments API — Design Notes

> Rendered **instantly** from a plain `.md` file on your own disk. No account, no upload, no telemetry.

## Overview

The payments service exposes a small, versioned HTTP surface. Every request is
idempotent, every response is JSON, and every mutation is written to the ledger
*before* it is acknowledged to the caller.

## Quick start

```bash
npm install @acme/payments
export ACME_API_KEY="sk_live_9f2c...804a"
```

```typescript
import { Payments } from '@acme/payments';

const client = new Payments({ apiKey: process.env.ACME_API_KEY });

export async function charge(customer: string, amount: number) {
  const intent = await client.intents.create({
    customer,
    amount,                 // minor units — 4999 = $49.99
    currency: 'usd',
    capture: true,
  });

  if (intent.status !== 'succeeded') {
    throw new Error(`Charge failed: ${intent.lastError}`);
  }
  return intent.id;
}
```

## Endpoints

| Method | Path | Description | Auth |
| :--- | :--- | :--- | :---: |
| `POST` | `/v2/intents` | Create a payment intent | Yes |
| `GET` | `/v2/intents/:id` | Fetch a single intent | Yes |
| `POST` | `/v2/refunds` | Refund a captured charge | Yes |
| `GET` | `/v2/balance` | Current available balance | Yes |

## Rollout checklist

- [x] Double-entry ledger migration
- [x] Idempotency keys on every mutation
- [ ] Regional failover for `eu-west-1`
- [ ] Public changelog and SDK release notes

## Error handling

Errors carry a stable machine-readable `code`. Retry only on `rate_limited`
and `upstream_timeout`; everything else is terminal.

### Retry policy

Exponential backoff starting at 250 ms, capped at 8 s, with full jitter.
