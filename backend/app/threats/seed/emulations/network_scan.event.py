"""Horizontal TCP SYN stealth sweep across a subnet's high-value service ports."""


def generate(ctx):
    sources = [ctx.attacker_ip(0), ctx.attacker_ip(1)]
    ports = [21, 22, 23, 25, 80, 110, 443, 445, 1433, 3306, 3389, 8080, 8443]
    for _ in range(ctx.count):
        yield ctx.event("PORT_SCAN", ctx.choice(sources), ctx.internal_ip("10.0.2"), protocol="TCP",
                        port=ctx.choice(ports), severity="MEDIUM", signature="TCP SYN Stealth Port Probe",
                        payload={"scan_type": "SYN_STEALTH", "flags": "S", "window_size": 1024, "ttl": 48})
