"""Cross-site scripting probes in search and review fields, blocked by the WAF."""


def generate(ctx):
    prober = ctx.attacker_ip(0)
    payloads = [("/api/search", "q=%3Cscript%3Ealert(1)%3C/script%3E"),
                ("/api/reviews", "body=%3Cimg+src=x+onerror=alert(1)%3E"),
                ("/api/search", "q=javascript:alert(document.domain)")]
    for _ in range(ctx.count):
        path, query = ctx.choice(payloads)
        yield ctx.web("GET" if "search" in path else "POST", path, 403, query=query, client_ip=prober,
                      user_agent=ctx.user_agent("browser"), latency_ms=ctx.uniform(2, 8), bytes=180, level="CRITICAL",
                      message="WAF blocked script injection signature", signature="Script injection signature")
