"""SSH brute force against bastion hosts: rapid failed password attempts for common accounts."""


def generate(ctx):
    sources = [ctx.attacker_ip(slot) for slot in range(3)]
    targets = ["10.0.1.15", "10.0.1.20"]
    users = [("root", "OpenSSH_7.4"), ("admin", "OpenSSH_7.4"), ("deploy", "OpenSSH_7.4"), ("ubuntu", "libssh_0.8")]
    for attempt in range(1, ctx.count + 1):
        user, client = ctx.choice(users)
        src = ctx.choice(sources)
        yield ctx.event("AUTH_FAILURE", src, ctx.choice(targets), protocol="SSH", port=22, severity="HIGH",
                        signature="SSH Failed Password for root/admin",
                        payload={"user": user, "auth_method": "password", "attempt": attempt, "client_version": client,
                                 "message": f"sshd: Failed password for {user} from {src} port 22 ssh2"})
