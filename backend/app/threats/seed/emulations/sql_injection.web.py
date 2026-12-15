"""SQL-injection probes in query parameters, mostly blocked by the WAF, sometimes causing a
database error."""


def generate(ctx):
    prober = ctx.attacker_ip(0)
    vectors = ["id=1'+OR+'1'='1", "q=shoes'+UNION+SELECT+NULL--", "sort=price;--", "id=1+AND+SLEEP(5)"]
    for _ in range(ctx.count):
        blocked = ctx.random() < 0.75
        yield ctx.web("GET", "/api/products", 403 if blocked else 500, query=ctx.choice(vectors), client_ip=prober,
                      user_agent="sqlmap/1.8", latency_ms=ctx.uniform(2, 8) if blocked else ctx.uniform(900, 5200),
                      bytes=180, level="CRITICAL",
                      message="WAF blocked SQL injection signature" if blocked else "Database error on injected query",
                      signature="SQL injection signature in query")
