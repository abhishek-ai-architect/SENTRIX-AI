"""Operational condition, not an attack: checkout and payment dependencies degrade."""


def generate(ctx):
    messages = {502: "Bad gateway from payment service", 503: "Service unavailable",
                504: "Upstream timeout", 500: "Unhandled exception"}
    for _ in range(ctx.count):
        path = ctx.choice(["/api/checkout", "/api/payments/authorize", "/api/cart/items", "/api/products"])
        status = ctx.choice([502, 503, 504, 500])
        yield ctx.web("POST" if ("checkout" in path or "payments" in path) else "GET", path, status,
                      client_ip=ctx.customer_ip(), user_agent=ctx.user_agent("browser"),
                      latency_ms=ctx.uniform(3000, 30000) if status == 504 else ctx.uniform(400, 2500),
                      bytes=ctx.randint(100, 600), message=messages[status], signature="5xx error rate spike")
