"""A vulnerability scanner probing well-known sensitive paths, answered with 404 / 403."""


def generate(ctx):
    scanner = ctx.attacker_ip(0)
    probes = [("/.env", 404), ("/.git/config", 404), ("/wp-login.php", 404), ("/phpmyadmin/", 404),
              ("/server-status", 403), ("/backup.zip", 404), ("/admin", 403), ("/actuator/env", 404),
              ("/config.json", 404), ("/.DS_Store", 404)]
    for _ in range(ctx.count):
        path, status = ctx.choice(probes)
        yield ctx.web(ctx.choice(["GET", "GET", "HEAD"]), path, status, client_ip=scanner,
                      user_agent=ctx.user_agent("scanner"), latency_ms=ctx.uniform(1, 9), bytes=150,
                      level="WARN", message="Probe for sensitive path", signature="Sensitive path probe")
