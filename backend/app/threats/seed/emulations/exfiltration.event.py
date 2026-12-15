"""Data encoded into high-volume DNS TXT queries towards an attacker-controlled domain."""
import base64


def generate(ctx):
    host = "10.0.1.20"
    for i in range(ctx.count):
        chunk = base64.b32encode(f"exfil-chunk-{i:05d}".encode()).decode().rstrip("=").lower()
        yield ctx.event("DATA_EXFILTRATION", host, "8.8.8.8", protocol="DNS", port=53, severity="HIGH",
                        signature="DNS TXT Query Volume Anomaly",
                        payload={"query": f"{chunk}.exfil-c2.attacker.net", "record_type": "TXT",
                                 "bytes_out": ctx.randint(2000000, 6000000)})
