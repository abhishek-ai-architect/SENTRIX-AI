"""IP context for the SOC views: where an address is, who runs it, and how it is reputed.

SENTRIX is a lab. Its simulators use the RFC 5737 documentation networks (192.0.2.0/24,
198.51.100.0/24, 203.0.113.0/24), which have no real owner or location, so those addresses get a
**simulated** profile: stable per address (derived from a hash), drawn from a small table of
real-world hosting locations, and always marked ``simulated: true`` so the UI can say so.
Private and loopback addresses are reported as internal. Real public addresses are not looked up:
no GeoIP database ships with SENTRIX and addresses are never sent to an outside service.
"""
from __future__ import annotations

import hashlib
import ipaddress
from typing import Any, Dict, List, Optional

DOC_NETS = [ipaddress.ip_network(n) for n in ("192.0.2.0/24", "198.51.100.0/24", "203.0.113.0/24", "2001:db8::/32")]

# (country, code, region, city, lat, lon, timezone, asn, org)
_LOCATIONS: List[tuple] = [
    ("Netherlands", "NL", "North Holland", "Amsterdam", 52.37, 4.90, "Europe/Amsterdam", 64496, "Lab Cloud Hosting B.V."),
    ("Germany", "DE", "Hesse", "Frankfurt am Main", 50.11, 8.68, "Europe/Berlin", 64497, "Example Datacenter GmbH"),
    ("Russia", "RU", "Moscow", "Moscow", 55.76, 37.62, "Europe/Moscow", 64498, "Sample Telecom JSC"),
    ("China", "CN", "Guangdong", "Shenzhen", 22.54, 114.06, "Asia/Shanghai", 64499, "Demo Network Co."),
    ("United States", "US", "Virginia", "Ashburn", 39.04, -77.49, "America/New_York", 64500, "Test VPS LLC"),
    ("United States", "US", "California", "San Jose", 37.34, -121.89, "America/Los_Angeles", 64501, "Placeholder Cloud Inc."),
    ("Brazil", "BR", "Sao Paulo", "Sao Paulo", -23.55, -46.63, "America/Sao_Paulo", 64502, "Exemplo Hospedagem Ltda"),
    ("Vietnam", "VN", "Hanoi", "Hanoi", 21.03, 105.85, "Asia/Ho_Chi_Minh", 64503, "Sample ISP JSC"),
    ("Romania", "RO", "Bucharest", "Bucharest", 44.43, 26.10, "Europe/Bucharest", 64504, "Demo Servers SRL"),
    ("Singapore", "SG", "Central Singapore", "Singapore", 1.35, 103.82, "Asia/Singapore", 64505, "Lab Edge Pte Ltd"),
    ("India", "IN", "Maharashtra", "Mumbai", 19.08, 72.88, "Asia/Kolkata", 64506, "Example Broadband Pvt Ltd"),
    ("Ukraine", "UA", "Kyiv City", "Kyiv", 50.45, 30.52, "Europe/Kyiv", 64507, "Sample Hosting LLC"),
    ("Iran", "IR", "Tehran", "Tehran", 35.69, 51.39, "Asia/Tehran", 64508, "Demo Data Center"),
    ("North Korea", "KP", "Pyongyang", "Pyongyang", 39.04, 125.76, "Asia/Pyongyang", 64509, "Test Network"),
    ("United Kingdom", "GB", "England", "London", 51.51, -0.13, "Europe/London", 64510, "Placeholder Hosting Ltd"),
    ("Seychelles", "SC", "Mahe", "Victoria", -4.62, 55.45, "Indian/Mahe", 64511, "Offshore Lab Services"),
]
_TAGS = ["hosting provider", "VPN exit", "Tor exit node", "known scanner", "botnet member", "residential proxy"]


def _h(ip: str) -> int:
    return int.from_bytes(hashlib.sha256(ip.encode()).digest()[:8], "big")


def lookup(ip: str) -> Dict[str, Any]:
    """Location, network and reputation for one address (see the module docstring)."""
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return {"ip": ip, "valid": False, "scope": "invalid", "simulated": False, "note": "Not an IP address"}
    base: Dict[str, Any] = {"ip": ip, "valid": True, "version": addr.version}
    if any(addr in n for n in DOC_NETS):
        h = _h(ip)
        country, code, region, city, lat, lon, tz, asn, org = _LOCATIONS[h % len(_LOCATIONS)]
        jitter = ((h >> 8) % 1000) / 1000 - 0.5
        score = 55 + (h >> 20) % 45  # 55..99: every lab attacker is suspicious
        tags = [_TAGS[(h >> (24 + i * 3)) % len(_TAGS)] for i in range(1 + (h >> 40) % 2)]
        net = ipaddress.ip_network(f"{ip}/24", strict=False) if addr.version == 4 else ipaddress.ip_network(f"{ip}/48", strict=False)
        return {
            **base, "scope": "lab", "simulated": True,
            "note": "Simulated GeoIP: lab address from a documentation network (RFC 5737), which has no real location.",
            "country": country, "country_code": code, "region": region, "city": city,
            "latitude": round(lat + jitter * 0.2, 4), "longitude": round(lon - jitter * 0.2, 4), "timezone": tz,
            "asn": f"AS{asn}", "org": org, "network": str(net),
            "reputation": {"score": score, "verdict": "malicious" if score >= 80 else "suspicious", "tags": sorted(set(tags))},
        }
    if addr.is_private or addr.is_loopback or addr.is_link_local:
        return {**base, "scope": "internal", "simulated": False, "note": "Internal (private) address on the lab network.",
                "country": None, "country_code": None, "region": None, "city": None, "org": "SENTRIX lab network",
                "reputation": {"score": 0, "verdict": "internal", "tags": []}}
    return {**base, "scope": "public", "simulated": False,
            "note": "Public address: location unknown (no GeoIP database is configured, and SENTRIX does not send addresses to outside services).",
            "country": None, "country_code": None, "region": None, "city": None, "org": None,
            "reputation": None}


def summary(ip: Optional[str]) -> Optional[Dict[str, Any]]:
    """The short form shown next to an address in lists: country, city and verdict."""
    if not ip:
        return None
    g = lookup(ip)
    rep = g.get("reputation") or {}
    return {"country": g.get("country"), "country_code": g.get("country_code"), "city": g.get("city"),
            "org": g.get("org"), "verdict": rep.get("verdict"), "simulated": g.get("simulated", False), "scope": g.get("scope")}
