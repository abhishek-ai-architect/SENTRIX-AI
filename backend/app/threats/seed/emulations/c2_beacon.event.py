"""A compromised endpoint emits encrypted, fixed-interval C2 heartbeats (ransomware staging)."""


def generate(ctx):
    host = "10.0.4.88"
    servers = [ctx.attacker_ip(0), ctx.attacker_ip(1)]
    for _ in range(ctx.count):
        payload = {"beacon_interval_sec": 45, "jitter_pct": ctx.randint(8, 15), "entropy": round(ctx.uniform(7.9, 7.99), 2),
                   "ja3_hash": "6734f37431670b3ab4292b8f60f29984", "message": "C2 heartbeat to known beacon endpoint"}
        if ctx.random() < 0.3:
            payload["canary_touched"] = "C:\\Shares\\Accounting\\FINANCIAL_2026.locked"
        yield ctx.event("MALWARE_BEACON", host, ctx.choice(servers), protocol="HTTPS", port=443, severity="CRITICAL",
                        signature="BlackCat/ALPHV C2 Encrypted Heartbeat", payload=payload)
