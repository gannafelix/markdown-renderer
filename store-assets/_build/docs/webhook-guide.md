# Webhook Guide

Webhook delivery is at-least-once. Your endpoint must be idempotent, because a
webhook can arrive twice if our first delivery attempt times out.

## Registering a webhook

Register one webhook per environment. Each webhook gets its own signing secret,
and rotating a secret never drops in-flight deliveries.

```bash
curl -X POST https://api.acme.dev/v2/webhooks \
  -d url="https://example.com/hooks/acme" \
  -d events="intent.succeeded,refund.created"
```

## Verifying a webhook

Every webhook request carries an `Acme-Signature` header. Compute the HMAC of
the raw body and compare in constant time.

| Header | Meaning |
| :--- | :--- |
| `Acme-Signature` | HMAC-SHA256 of the raw webhook body |
| `Acme-Timestamp` | Unix seconds — reject anything older than 5 minutes |
| `Acme-Delivery` | Unique id for this webhook delivery attempt |

## Retries

A webhook that does not return `2xx` within 10 seconds is retried with
exponential backoff for up to 24 hours.

- [x] Respond `200` before doing slow work
- [ ] Alert when the webhook queue depth exceeds 1000
