"""Credential stuffing against the shop login: rotating attacker addresses, failure streaks,
rate limiting, and an occasional login that succeeds after many failures."""


def generate(ctx):
    attackers = [ctx.attacker_ip(slot) for slot in range(6)]
    streaks = {ip: 0 for ip in attackers}
    users = ["j.doe", "admin", "support", "m.chen", "test"]
    for _ in range(ctx.count):
        ip = ctx.choice(attackers)
        ua = ctx.choice([ctx.user_agent("python"), ctx.user_agent("go"), ctx.user_agent("browser")])
        streak = streaks[ip]
        if streak >= 12 and ctx.random() < 0.06:
            streaks[ip] = 0
            yield ctx.web("POST", "/api/auth/login", 200, client_ip=ip, user_agent=ua, latency_ms=ctx.uniform(90, 200),
                          bytes=420, level="CRITICAL", message=f"Login succeeded after {streak} consecutive failures",
                          signature="Successful login after failure streak")
            continue
        streaks[ip] = streak + 1
        if streak >= 8 and ctx.random() < 0.4:
            yield ctx.web("POST", "/api/auth/login", 429, client_ip=ip, user_agent=ua, latency_ms=ctx.uniform(1, 6),
                          bytes=64, message="Login rate limit exceeded", signature="Login rate limit triggered")
        else:
            yield ctx.web("POST", "/api/auth/login", 401, client_ip=ip, user_agent=ua, latency_ms=ctx.uniform(70, 180),
                          bytes=96, message=f"Invalid credentials for {ctx.choice(users)}@example.com",
                          signature="Repeated failed logins")
