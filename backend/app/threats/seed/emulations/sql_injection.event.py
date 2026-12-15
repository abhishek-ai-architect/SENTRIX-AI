"""SQL-injection fragments reaching a web API, as reported by the application sensor."""


def generate(ctx):
    probes = [
        {"path": "/api/v1/customers", "param": "id", "vector": "1' OR '1'='1", "http_method": "GET", "status_code": 500},
        {"path": "/api/v1/search", "param": "query", "vector": "admin' UNION SELECT null, username, password_hash FROM auth_users--",
         "http_method": "POST", "status_code": 200},
        {"path": "/api/v1/orders", "param": "order_id", "vector": "1; DROP TABLE audit_temp;--", "http_method": "POST", "status_code": 403},
    ]
    sources = [ctx.attacker_ip(0), ctx.attacker_ip(1)]
    for _ in range(ctx.count):
        yield ctx.event("SQL_INJECTION", ctx.choice(sources), "10.0.3.50", protocol="HTTP", port=443,
                        severity="CRITICAL", signature="SQL Injection Fragment in Query Parameter",
                        payload=dict(ctx.choice(probes)))
