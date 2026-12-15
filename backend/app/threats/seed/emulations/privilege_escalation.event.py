"""Local sudo heap overflow (CVE-2021-3156, Baron Samedit) giving an unprivileged user euid 0."""


def generate(ctx):
    host = "10.0.1.15"
    for _ in range(ctx.count):
        yield ctx.event("PRIVILEGE_ESCALATION", host, host, protocol="LOCAL", port=None, severity="CRITICAL",
                        signature="Baron Samedit CVE-2021-3156 Sudo Exploit",
                        payload={"binary": "/usr/bin/sudo", "args": "-s '\\' 1", "parent_proc": "bash",
                                 "euid": 0, "orig_uid": ctx.choice([1001, 1002, 1005])})
