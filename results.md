# LogLens Evaluation Results

> **The pipeline cut input tokens by 99.27% while correctly identifying the root cause in 8 of 8 test incidents.**

- **Generated at:** 2026-12-12T05:02:27.927Z
- **Provider / Model:** `gemini` / `gemini-3.5-flash-lite`
- **Tokenizer:** `cl100k_base (approx)`
- **Mean token reduction (X):** 99.27%
- **Top-1 accuracy (Y / Z):** 8 / 8 (100.0%)
- **Top-3 accuracy:** 8 / 8 (100%)
- **Grounded responses:** 8 / 8
- **Mean end-to-end latency:** 2699 ms

| Incident | Planted Root Cause | Predicted Top Cause | Top-1 | Top-3 | Raw Tokens | Condensed Tokens | Reduction | Latency | Status |
| --- | --- | --- | :---: | :---: | ---: | ---: | ---: | ---: | :---: |
| `inc-01-db-pool` | DB connection pool exhausted | Database connection pool exhaustion on the payments-api service cascading into upstream gateway timeouts. | PASS | PASS | 295,185 | 2,140 | 99.28% | 3581 ms | GROUNDED |
| `inc-02-slow-query` | Slow query after a deploy | Database query performance degradation due to missing composite index causing sequential scans on large volume of rows following release v2.14.0 | PASS | PASS | 327,231 | 2,059 | 99.37% | 2985 ms | GROUNDED |
| `inc-03-db-network` | Short network interruption to the DB | Database connectivity loss caused by network routing failure to the primary database host | PASS | PASS | 261,920 | 2,156 | 99.18% | 2433 ms | GROUNDED |
| `inc-04-memory-oom` | Memory leak leading to OOM kill | Unbounded memory growth in the InvoicePDFCache leading to Python MemoryError and subsequent container OOM termination, causing upstream connection failures. | PASS | PASS | 307,315 | 2,201 | 99.28% | 3053 ms | GROUNDED |
| `inc-05-tls-expired` | Expired TLS certificate on an upstream | The TLS certificate for the internal fraud engine upstream service has expired, causing TLS handshakes to fail and triggering 502 errors on checkout authorization requests. | PASS | PASS | 245,866 | 2,157 | 99.12% | 2651 ms | GROUNDED |
| `inc-06-redis-stampede` | Redis cache outage causing a DB stampede | Redis primary outage causing cache fallback and subsequent database connection pool saturation/statement timeouts | PASS | PASS | 403,439 | 1,950 | 99.52% | 2327 ms | GROUNDED |
| `inc-07-bad-config` | Bad config in a deploy (missing env var) | Missing required environment variable 'JWT_SIGNING_SECRET' causing application workers to fail boot after release v3.8.1 deployment. | PASS | PASS | 237,583 | 2,072 | 99.13% | 2412 ms | GROUNDED |
| `inc-08-disk-full` | Disk full on a log or DB volume | Disk space exhaustion on both the ledger service log partition and the database storage volume, causing failures in writing audit logs and PostgreSQL WAL files. | PASS | PASS | 281,987 | 1,976 | 99.3% | 2151 ms | GROUNDED |

## Misses and Failure Analysis

All 8 planted root causes were identified at rank 1 in this evaluation run. Note that synthetic incidents still cannot guarantee identical accuracy on noisy, unformatted production logs with novel error idioms.
