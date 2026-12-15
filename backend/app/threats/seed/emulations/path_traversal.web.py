"""Directory-traversal sequences in a file download parameter."""


def generate(ctx):
    prober = ctx.attacker_ip(0)
    queries = ["file=../../../../etc/passwd", "file=..%2F..%2F..%2Fwindows%2Fwin.ini", "file=....//....//app/.env"]
    for _ in range(ctx.count):
        yield ctx.web("GET", "/api/invoices/download", ctx.choice([400, 403]), query=ctx.choice(queries),
                      client_ip=prober, user_agent=ctx.user_agent("curl"), latency_ms=ctx.uniform(2, 10), bytes=120,
                      level="CRITICAL", message="Traversal sequence rejected", signature="Directory traversal sequence")
