"""One client crawling the product catalogue far above normal rates until it is throttled (429)."""


def generate(ctx):
    bot = ctx.attacker_ip(0)
    for hit in range(1, ctx.count + 1):
        throttled = hit > 40 and ctx.random() < 0.6
        yield ctx.web("GET", f"/products/{ctx.randint(1000, 1240)}", 429 if throttled else 200, client_ip=bot,
                      user_agent=ctx.user_agent("bot"),
                      latency_ms=ctx.uniform(1, 5) if throttled else ctx.uniform(25, 90),
                      bytes=64 if throttled else ctx.randint(18000, 64000), level="WARN",
                      message="Client throttled" if throttled else "High-rate crawler",
                      signature="Request rate far above baseline")
