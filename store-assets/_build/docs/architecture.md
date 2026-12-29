# Request Lifecycle

```mermaid
graph LR
    A[Browser] --> B{Edge cache}
    B -- hit --> C[Return cached]
    B -- miss --> D[Payments API]
    D --> E[(Ledger)]
```

## Latency budget

The p95 wall-clock budget is 400 ms. Across $n$ shards the expected fan-out cost is:

$$
T_{p95} \;=\; T_{fixed} \;+\; \max_{i \le n}\bigl(T_i\bigr) \;+\; \frac{\sigma}{\sqrt{n}}
$$

## Sequence

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Gateway
    participant S as Service
    C->>G: POST /v2/intents
    G->>S: create(intent)
    S-->>G: 201 Created
    G-->>C: intent.id
```

## Notes

Mermaid and KaTeX both ship inside the extension, so diagrams and formulas
render offline — nothing is fetched from a CDN.
