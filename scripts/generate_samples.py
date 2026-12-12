import json
import os
import random
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

SAMPLES_DIR = Path(__file__).resolve().parent.parent / "samples"


def fmt_iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%d %H:%M:%S,%f")[:-3]


def fmt_pg(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%d %H:%M:%S.%f")[:-3] + " UTC"


def fmt_nginx_access(dt: datetime) -> str:
    return dt.strftime("%d/%b/%Y:%H:%M:%S +0000")


def fmt_nginx_err(dt: datetime) -> str:
    return dt.strftime("%Y/%m/%d %H:%M:%S")


def rand_ip(rng: random.Random) -> str:
    return f"10.{rng.randint(10, 99)}.{rng.randint(0, 254)}.{rng.randint(1, 254)}"


def rand_uuid(rng: random.Random) -> str:
    return (
        f"{rng.getrandbits(32):08x}-{rng.getrandbits(16):04x}-4{rng.getrandbits(12):03x}-"
        f"{rng.choice('89ab')}{rng.getrandbits(12):03x}-{rng.getrandbits(48):012x}"
    )


def healthy_noise(rng: random.Random, dt: datetime, service: str) -> str:
    kind = rng.random()
    ip = rand_ip(rng)
    uid = rng.randint(10000, 999999)
    req_id = rand_uuid(rng)
    rt = round(rng.uniform(0.008, 0.145), 3)
    if kind < 0.62:
        path = rng.choice([
            f"/api/v1/orders/{uid}",
            f"/api/v1/payments/{uid}",
            f"/api/v1/users/{uid}/profile",
            f"/api/v1/items/{uid}",
            "/healthz",
            "/metrics",
        ])
        method = rng.choice(["GET", "GET", "POST"])
        size = rng.randint(120, 4800)
        return (
            f'{ip} - - [{fmt_nginx_access(dt)}] "{method} {path} HTTP/1.1" '
            f'200 {size} "-" "svc-client/2.4" rt={rt} req_id={req_id} service={service}'
        )
    if kind < 0.88:
        ms = rng.randint(5, 95)
        msg = rng.choice([
            f"Processed request req_id={req_id} user_id={uid} in {ms}ms",
            f"Healthcheck passed for worker-{rng.randint(1, 8)} latency={ms}ms",
            f"Session validated token_hash={rng.getrandbits(48):012x} in {ms}ms",
            f"Emitted telemetry batch size={rng.randint(20, 120)} elapsed={ms}ms",
        ])
        return f"{fmt_iso(dt)} INFO [{service}] app.worker: {msg}"
    if kind < 0.96:
        msg = rng.choice([
            f"Deprecated header X-Legacy-Client sent by {ip} req_id={req_id}",
            f"Cache soft-miss for key=pref:{uid}, refreshing asynchronously",
            f"Retryable metric export lag={rng.randint(210, 480)}ms for host={ip}",
        ])
        return f"{fmt_iso(dt)} WARN [{service}] app.middleware: {msg}"
    return (
        f"{fmt_pg(dt)} [{rng.randint(10000, 49999)}] LOG: checkpoint complete: "
        f"wrote {rng.randint(12, 95)} buffers ({rng.uniform(0.1, 1.4):.1f}%); "
        f"write={rng.uniform(0.02, 0.35):.3f} s"
    )


def gen_incident(spec: dict[str, Any], seed: int) -> list[str]:
    rng = random.Random(seed)
    service = spec["service"]
    base_time = datetime.fromisoformat(spec["start_time"])
    total_target = spec["target_lines"]
    incident_start_sec = 900
    cascade_start_sec = 918
    duration_sec = 2100

    events: list[tuple[datetime, str]] = []

    noise_count = int(total_target * 0.80)
    for _ in range(noise_count):
        offset = rng.uniform(0, duration_sec)
        dt = base_time + timedelta(seconds=offset)
        events.append((dt, healthy_noise(rng, dt, service)))

    inc_id = spec["id"]

    if inc_id == "inc-01-db-pool":
        for i in range(180):
            dt = base_time + timedelta(seconds=incident_start_sec + rng.uniform(0, 420))
            uid = rng.randint(10000, 99999)
            req_id = rand_uuid(rng)
            if i < 45:
                events.append((
                    dt,
                    f"{fmt_pg(dt)} [{rng.randint(20000, 29999)}] FATAL: remaining connection slots "
                    f"are reserved for non-replication superuser connections (max_connections=100)",
                ))
            else:
                events.append((
                    dt,
                    f"{fmt_iso(dt)} ERROR [{service}] payments.db: Failed to acquire DB connection "
                    f"for order_id={uid} req_id={req_id} wait={rng.randint(2000, 2500)}ms\n"
                    f"Traceback (most recent call last):\n"
                    f'  File "/app/payments/service.py", line 142, in charge_card\n'
                    f"    with db.get_connection(timeout=2.0) as conn:\n"
                    f'  File "/app/payments/db.py", line 84, in get_connection\n'
                    f"    return self._pool.getconn(timeout=timeout)\n"
                    f"psycopg2.pool.PoolError: connection pool exhausted (active=50/50, waiting={rng.randint(12, 85)})",
                ))
        for _ in range(220):
            dt = base_time + timedelta(seconds=cascade_start_sec + rng.uniform(0, 440))
            ip = rand_ip(rng)
            oid = rng.randint(10000, 99999)
            events.append((
                dt,
                f"{fmt_nginx_err(dt)} [error] 412#412: *{rng.randint(10000, 99999)} upstream timed out "
                f"(110: Connection timed out) while reading response header from upstream, "
                f'client: {ip}, server: {service}, request: "POST /api/v1/payments/{oid} HTTP/1.1"',
            ))
            events.append((
                dt,
                f'{ip} - - [{fmt_nginx_access(dt)}] "POST /api/v1/payments/{oid} HTTP/1.1" '
                f'504 167 "-" "checkout-web/3.1" rt={round(rng.uniform(30.001, 30.120), 3)} service={service}',
            ))

    elif inc_id == "inc-02-slow-query":
        deploy_dt = base_time + timedelta(seconds=incident_start_sec - 20)
        events.append((
            deploy_dt,
            f"{fmt_iso(deploy_dt)} INFO [{service}] deploy.hook: Rolling deployment completed release=v2.14.0 commit=9f4a21c8",
        ))
        for i in range(210):
            dt = base_time + timedelta(seconds=incident_start_sec + rng.uniform(0, 500))
            dur = round(rng.uniform(11200.0, 24800.0), 1)
            cid = rng.randint(1000, 999999)
            if i % 2 == 0:
                events.append((
                    dt,
                    f"{fmt_pg(dt)} [{rng.randint(31000, 39999)}] WARN: duration: {dur} ms  "
                    f"execute stmt_order_history: SELECT * FROM order_events WHERE customer_id = {cid} "
                    f"ORDER BY created_at DESC -- Seq Scan on order_events (rows=4821900, missing composite index)",
                ))
            else:
                events.append((
                    dt,
                    f"{fmt_iso(dt)} ERROR [{service}] orders.repository: Slow query timeout after {int(dur)}ms "
                    f"for customer_id={cid} release=v2.14.0\n"
                    f"Traceback (most recent call last):\n"
                    f'  File "/app/orders/api.py", line 97, in list_history\n'
                    f"    rows = repo.fetch_order_events(customer_id)\n"
                    f'  File "/app/orders/repository.py", line 211, in fetch_order_events\n'
                    f"    cursor.execute(ORDER_HISTORY_SQL, (customer_id,))\n"
                    f"psycopg2.errors.QueryCanceled: canceling statement due to statement timeout",
                ))
        for _ in range(240):
            dt = base_time + timedelta(seconds=cascade_start_sec + rng.uniform(0, 510))
            ip = rand_ip(rng)
            cid = rng.randint(1000, 999999)
            events.append((
                dt,
                f'{ip} - - [{fmt_nginx_access(dt)}] "GET /api/v1/orders/{cid}/history HTTP/1.1" '
                f'504 167 "-" "mobile-ios/5.2" rt={round(rng.uniform(15.002, 15.200), 3)} service={service}',
            ))

    elif inc_id == "inc-03-db-network":
        for i in range(160):
            dt = base_time + timedelta(seconds=incident_start_sec + rng.uniform(0, 95))
            req_id = rand_uuid(rng)
            if i < 50:
                events.append((
                    dt,
                    f"{fmt_iso(dt)} ERROR [{service}] net.pgpool: TCP connection reset by peer to "
                    f"db-primary.internal (10.42.8.14:5432): No route to host (errno 113) req_id={req_id}",
                ))
            else:
                events.append((
                    dt,
                    f"{fmt_iso(dt)} ERROR [{service}] payments.db: Database network failure req_id={req_id}\n"
                    f"Traceback (most recent call last):\n"
                    f'  File "/app/payments/ledger.py", line 63, in record_entry\n'
                    f"    conn.execute(INSERT_TX_SQL, payload)\n"
                    f'  File "/usr/local/lib/python3.11/site-packages/sqlalchemy/engine/base.py", line 1412, in execute\n'
                    f"    return meth(self, distilled_parameters)\n"
                    f"sqlalchemy.exc.OperationalError: (psycopg2.OperationalError) server closed the connection unexpectedly: "
                    f"network unreachable to 10.42.8.14:5432",
                ))
        for _ in range(180):
            dt = base_time + timedelta(seconds=cascade_start_sec + rng.uniform(0, 110))
            ip = rand_ip(rng)
            pid = rng.randint(10000, 99999)
            events.append((
                dt,
                f"{fmt_nginx_err(dt)} [error] 219#219: *{rng.randint(10000, 99999)} upstream prematurely closed connection "
                f'while reading response header from upstream, client: {ip}, server: {service}, '
                f'request: "POST /api/v1/payments/{pid} HTTP/1.1"',
            ))
            events.append((
                dt,
                f'{ip} - - [{fmt_nginx_access(dt)}] "POST /api/v1/payments/{pid} HTTP/1.1" '
                f'502 157 "-" "checkout-web/3.1" rt={round(rng.uniform(0.410, 2.950), 3)} service={service}',
            ))

    elif inc_id == "inc-04-memory-oom":
        for i in range(90):
            dt = base_time + timedelta(seconds=incident_start_sec + i * 5.2)
            mb = 1150 + i * 10
            events.append((
                dt,
                f"{fmt_iso(dt)} WARN [{service}] billing.pdf_cache: Unbounded InvoicePDFCache growth detected "
                f"rss_mb={mb} limit_mb=2048 cached_objects={12000 + i * 450}",
            ))
        for _ in range(65):
            dt = base_time + timedelta(seconds=incident_start_sec + 420 + rng.uniform(0, 80))
            inv_id = rng.randint(100000, 999999)
            events.append((
                dt,
                f"{fmt_iso(dt)} ERROR [{service}] billing.renderer: Failed to render invoice_id={inv_id}\n"
                f"Traceback (most recent call last):\n"
                f'  File "/app/billing/worker.py", line 118, in render_batch\n'
                f"    pdf_bytes = renderer.build_pdf(invoice_id)\n"
                f'  File "/app/billing/pdf_cache.py", line 52, in build_pdf\n'
                f"    self._cache[invoice_id] = bytearray(16 * 1024 * 1024)\n"
                f"MemoryError: unable to allocate 16.0 MiB for invoice buffer",
            ))
        for _ in range(28):
            dt = base_time + timedelta(seconds=incident_start_sec + 480 + rng.uniform(0, 60))
            pid = rng.randint(4000, 9999)
            events.append((
                dt,
                f"{fmt_iso(dt)} ERROR [{service}] kernel.cgroup: Out of memory: Killed process {pid} (python3) "
                f"total-vm:4198204kB, anon-rss:2097152kB — container OOMKilled (exit code 137)",
            ))
        for _ in range(210):
            dt = base_time + timedelta(seconds=incident_start_sec + 495 + rng.uniform(0, 220))
            ip = rand_ip(rng)
            inv = rng.randint(10000, 99999)
            events.append((
                dt,
                f"{fmt_nginx_err(dt)} [error] 510#510: *{rng.randint(10000, 99999)} connect() failed "
                f"(111: Connection refused) while connecting to upstream, client: {ip}, server: {service}, "
                f'request: "POST /api/v1/invoices/{inv} HTTP/1.1"',
            ))
            events.append((
                dt,
                f'{ip} - - [{fmt_nginx_access(dt)}] "POST /api/v1/invoices/{inv} HTTP/1.1" '
                f'502 157 "-" "billing-ui/1.9" rt={round(rng.uniform(0.002, 0.015), 3)} service={service}',
            ))

    elif inc_id == "inc-05-tls-expired":
        for i in range(170):
            dt = base_time + timedelta(seconds=incident_start_sec + rng.uniform(0, 480))
            req_id = rand_uuid(rng)
            if i % 3 == 0:
                events.append((
                    dt,
                    f"{fmt_nginx_err(dt)} [error] 301#301: *{rng.randint(10000, 99999)} SSL_do_handshake() failed "
                    f"(SSL: error:0A000086:SSL routines::certificate verify failed: certificate has expired) "
                    f'while SSL handshaking to upstream "https://fraud-engine.internal:443/score", server: {service}',
                ))
            else:
                events.append((
                    dt,
                    f"{fmt_iso(dt)} ERROR [{service}] checkout.fraud_client: TLS handshake failed to fraud-engine.internal:443 req_id={req_id}\n"
                    f"Traceback (most recent call last):\n"
                    f'  File "/app/checkout/fraud.py", line 74, in score_transaction\n'
                    f"    resp = httpx.post('https://fraud-engine.internal/score', json=tx, timeout=3.0)\n"
                    f'  File "/usr/local/lib/python3.11/ssl.py", line 1375, in do_handshake\n'
                    f"    self._sslobj.do_handshake()\n"
                    f"ssl.SSLCertVerificationError: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: certificate has expired (notAfter=2026-12-02T14:00:00Z)",
                ))
        for _ in range(190):
            dt = base_time + timedelta(seconds=cascade_start_sec + rng.uniform(0, 490))
            ip = rand_ip(rng)
            cid = rng.randint(10000, 99999)
            events.append((
                dt,
                f'{ip} - - [{fmt_nginx_access(dt)}] "POST /api/v1/checkout/{cid}/authorize HTTP/1.1" '
                f'502 157 "-" "storefront/4.0" rt={round(rng.uniform(0.030, 0.120), 3)} service={service}',
            ))

    elif inc_id == "inc-06-redis-stampede":
        for _ in range(160):
            dt = base_time + timedelta(seconds=incident_start_sec + rng.uniform(0, 400))
            sku = rng.randint(1000, 99999)
            events.append((
                dt,
                f"{fmt_iso(dt)} ERROR [{service}] catalog.cache: Redis primary unreachable, falling back to DB for sku={sku}\n"
                f"Traceback (most recent call last):\n"
                f'  File "/app/catalog/cache.py", line 41, in get_product\n'
                f"    raw = self.redis.get(f'product:{{sku}}')\n"
                f'  File "/usr/local/lib/python3.11/site-packages/redis/connection.py", line 640, in connect\n'
                f"    raise ConnectionError(self._error_message(e))\n"
                f"redis.exceptions.ConnectionError: Error 111 connecting to redis-primary.internal:6379. Connection refused.",
            ))
        for _ in range(210):
            dt = base_time + timedelta(seconds=incident_start_sec + 12 + rng.uniform(0, 420))
            sku = rng.randint(1000, 99999)
            events.append((
                dt,
                f"{fmt_pg(dt)} [{rng.randint(12000, 28999)}] ERROR: canceling statement due to statement timeout "
                f"(active_queries={rng.randint(240, 390)}, cache_stampede on products sku={sku})",
            ))
        for _ in range(260):
            dt = base_time + timedelta(seconds=cascade_start_sec + rng.uniform(0, 440))
            ip = rand_ip(rng)
            sku = rng.randint(1000, 99999)
            events.append((
                dt,
                f'{ip} - - [{fmt_nginx_access(dt)}] "GET /api/v1/items/{sku} HTTP/1.1" '
                f'504 167 "-" "web-catalog/6.1" rt={round(rng.uniform(10.005, 10.450), 3)} service={service}',
            ))

    elif inc_id == "inc-07-bad-config":
        deploy_dt = base_time + timedelta(seconds=incident_start_sec - 5)
        events.append((
            deploy_dt,
            f"{fmt_iso(deploy_dt)} INFO [{service}] deploy.hook: Starting release=v3.8.1 config_sha=7c11e9a4",
        ))
        for _ in range(150):
            dt = base_time + timedelta(seconds=incident_start_sec + rng.uniform(0, 320))
            worker = rng.randint(1, 6)
            events.append((
                dt,
                f"{fmt_iso(dt)} ERROR [{service}] auth.startup: Worker-{worker} failed to boot release=v3.8.1\n"
                f"Traceback (most recent call last):\n"
                f'  File "/app/auth/main.py", line 28, in create_app\n'
                f"    settings = load_security_config()\n"
                f'  File "/app/auth/config.py", line 19, in load_security_config\n'
                f'    secret = os.environ["JWT_SIGNING_SECRET"]\n'
                f"KeyError: 'JWT_SIGNING_SECRET' (missing required environment variable after v3.8.1 deploy)",
            ))
        for _ in range(180):
            dt = base_time + timedelta(seconds=cascade_start_sec + rng.uniform(0, 340))
            ip = rand_ip(rng)
            events.append((
                dt,
                f"{fmt_nginx_err(dt)} [error] 104#104: *{rng.randint(10000, 99999)} connect() failed "
                f"(111: Connection refused) while connecting to upstream, client: {ip}, server: {service}, "
                f'request: "POST /api/v1/auth/token HTTP/1.1"',
            ))
            events.append((
                dt,
                f'{ip} - - [{fmt_nginx_access(dt)}] "POST /api/v1/auth/token HTTP/1.1" '
                f'502 157 "-" "mobile-android/4.8" rt={round(rng.uniform(0.001, 0.012), 3)} service={service}',
            ))

    elif inc_id == "inc-08-disk-full":
        for i in range(175):
            dt = base_time + timedelta(seconds=incident_start_sec + rng.uniform(0, 420))
            if i % 2 == 0:
                wal = f"000000010000001A{rng.randint(10, 99):02X}"
                events.append((
                    dt,
                    f"{fmt_pg(dt)} [{rng.randint(40000, 49999)}] PANIC: could not write to file "
                    f'"pg_wal/{wal}": No space left on device (volume=/var/lib/postgresql/data usage=100%)',
                ))
            else:
                events.append((
                    dt,
                    f"{fmt_iso(dt)} ERROR [{service}] ledger.audit: Failed to flush audit log entry\n"
                    f"Traceback (most recent call last):\n"
                    f'  File "/app/ledger/audit.py", line 66, in write_event\n'
                    f"    self._fh.write(record_json + '\\n')\n"
                    f'  File "/app/ledger/audit.py", line 71, in flush\n'
                    f"    self._fh.flush()\n"
                    f"OSError: [Errno 28] No space left on device: '/var/log/ledger/audit.log'",
                ))
        for _ in range(210):
            dt = base_time + timedelta(seconds=cascade_start_sec + rng.uniform(0, 450))
            ip = rand_ip(rng)
            lid = rng.randint(10000, 99999)
            events.append((
                dt,
                f'{ip} - - [{fmt_nginx_access(dt)}] "POST /api/v1/ledger/{lid}/commit HTTP/1.1" '
                f'503 190 "-" "settlement-job/2.1" rt={round(rng.uniform(0.025, 0.280), 3)} service={service}',
            ))

    events.sort(key=lambda pair: pair[0])
    return [line for _, line in events]


def main() -> None:
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    specs = [
        {
            "id": "inc-01-db-pool",
            "title": "DB Connection Pool Exhausted",
            "service": "payments-api",
            "start_time": "2026-12-02T10:00:00",
            "target_lines": 4200,
            "root_cause_label": "DB connection pool exhausted",
            "description": "Database connection pool reached active=50/50 and PostgreSQL ran out of connection slots, causing checkout timeouts and nginx 504 gateway timeouts.",
            "keywords": ["connection pool", "pool exhausted", "poolerror", "max_connections", "connection slots"],
        },
        {
            "id": "inc-02-slow-query",
            "title": "Slow Query After Deploy",
            "service": "orders-api",
            "start_time": "2026-12-02T11:00:00",
            "target_lines": 5100,
            "root_cause_label": "Slow query after a deploy",
            "description": "Deploy v2.14.0 introduced an unindexed sequential scan on order_events, causing statement timeouts and nginx 504 responses.",
            "keywords": ["slow query", "seq scan", "missing", "index", "v2.14.0", "statement timeout", "order_events"],
        },
        {
            "id": "inc-03-db-network",
            "title": "Short Network Interruption to DB",
            "service": "payments-api",
            "start_time": "2026-12-02T12:00:00",
            "target_lines": 3800,
            "root_cause_label": "Short network interruption to the DB",
            "description": "Transient TCP connection resets and No route to host errors to db-primary (10.42.8.14:5432) dropped DB connections and triggered 502 Bad Gateway errors.",
            "keywords": ["network", "no route to host", "connection reset", "unreachable", "server closed the connection"],
        },
        {
            "id": "inc-04-memory-oom",
            "title": "Memory Leak Leading to OOM Kill",
            "service": "billing-worker",
            "start_time": "2026-12-02T13:00:00",
            "target_lines": 4600,
            "root_cause_label": "Memory leak leading to OOM kill",
            "description": "Unbounded InvoicePDFCache heap growth led to Python MemoryError and container OOMKilled (exit code 137), causing nginx 502 connection refused errors.",
            "keywords": ["memory leak", "oom", "out of memory", "oomkilled", "memoryerror", "pdf_cache", "unbounded"],
        },
        {
            "id": "inc-05-tls-expired",
            "title": "Expired TLS Certificate on Upstream",
            "service": "checkout-api",
            "start_time": "2026-12-02T14:00:00",
            "target_lines": 3600,
            "root_cause_label": "Expired TLS certificate on an upstream",
            "description": "Upstream fraud-engine.internal TLS certificate expired, failing SSL handshakes with CERTIFICATE_VERIFY_FAILED and breaking checkout authorizations with 502s.",
            "keywords": ["expired", "certificate", "tls", "ssl", "certificate_verify_failed"],
        },
        {
            "id": "inc-06-redis-stampede",
            "title": "Redis Outage Causing DB Stampede",
            "service": "catalog-api",
            "start_time": "2026-12-02T15:00:00",
            "target_lines": 6200,
            "root_cause_label": "Redis cache outage causing a DB stampede",
            "description": "Redis primary refused connections on port 6379, forcing all catalog traffic onto PostgreSQL and triggering a database stampede with statement timeouts and 504s.",
            "keywords": ["redis", "cache outage", "stampede", "6379", "connection refused"],
        },
        {
            "id": "inc-07-bad-config",
            "title": "Bad Config in Deploy (Missing Env Var)",
            "service": "auth-api",
            "start_time": "2026-12-02T16:00:00",
            "target_lines": 3400,
            "root_cause_label": "Bad config in a deploy (missing env var)",
            "description": "Release v3.8.1 failed on boot due to missing JWT_SIGNING_SECRET environment variable (KeyError), leaving upstream workers down with nginx 502s.",
            "keywords": ["jwt_signing_secret", "missing", "env", "environment variable", "config", "keyerror"],
        },
        {
            "id": "inc-08-disk-full",
            "title": "Disk Full on Log / DB Volume",
            "service": "ledger-api",
            "start_time": "2026-12-02T17:00:00",
            "target_lines": 4400,
            "root_cause_label": "Disk full on a log or DB volume",
            "description": "PostgreSQL WAL volume and /var/log/ledger reached 100% disk utilization (Errno 28: No space left on device), halting commits and returning 503 errors.",
            "keywords": ["disk full", "no space left", "errno 28", "pg_wal", "storage", "space"],
        },
    ]

    ground_truth: list[dict[str, Any]] = []
    for idx, spec in enumerate(specs, start=1):
        lines = gen_incident(spec, seed=1000 + idx * 37)
        filename = f"{spec['id']}.log"
        file_path = SAMPLES_DIR / filename
        content = "\n".join(lines) + "\n"
        file_path.write_text(content, encoding="utf-8")
        line_count = content.count("\n")
        ground_truth.append({
            "id": spec["id"],
            "title": spec["title"],
            "filename": filename,
            "service": spec["service"],
            "is_synthetic_sample": True,
            "line_count": line_count,
            "size_bytes": len(content.encode("utf-8")),
            "root_cause_label": spec["root_cause_label"],
            "description": spec["description"],
            "keywords": spec["keywords"],
        })
        print(f"Generated {filename}: {line_count} lines ({len(content.encode('utf-8'))} bytes)")

    (SAMPLES_DIR / "ground_truth.json").write_text(
        json.dumps({"generated": True, "seed_base": 1000, "incidents": ground_truth}, indent=2) + "\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
