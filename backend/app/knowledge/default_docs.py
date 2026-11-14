"""Curated cybersecurity knowledge base documents (MITRE ATT&CK & NIST Playbooks)."""

DEFAULT_KNOWLEDGE_DOCUMENTS = [
    {
        "id": "doc_mitre_t1110",
        "title": "MITRE ATT&CK T1110: Brute Force & Credential Stuffing",
        "category": "MITRE_TECHNIQUE",
        "version": "1.2.0",
        "source_reference": "https://attack.mitre.org/techniques/T1110/",
        "content": """MITRE ATT&CK Technique T1110 - Brute Force
Adversaries may use brute force techniques to attempt credential access when passwords are unknown.
Sub-techniques:
- T1110.001: Password Guessing (iterating through common password dictionaries)
- T1110.002: Password Cracking (offline recovery of password hashes)
- T1110.003: Password Spraying (testing a single common password across many accounts)
- T1110.004: Credential Stuffing (testing stolen database credentials across multiple services)

Detection Indicators:
1. High volume of failed authentication attempts in a short timeframe (e.g. PAM auth failures, Event ID 4625).
2. Geographically anomalous source IP addresses or known proxy/VPN exit nodes.
3. Rapid succession of different usernames from a single host IP.

Containment & Mitigation:
1. Implement progressive authentication lockouts or CAPTCHA after 5 failed attempts.
2. Require multi-factor authentication (MFA) on all internet-facing jump hosts and SSH bastions.
3. Implement fail2ban / IP rate limiting at edge ingress security groups."""
    },
    {
        "id": "doc_mitre_t1046",
        "title": "MITRE ATT&CK T1046: Network Service Discovery (Port Scan)",
        "category": "MITRE_TECHNIQUE",
        "version": "1.1.0",
        "source_reference": "https://attack.mitre.org/techniques/T1046/",
        "content": """MITRE ATT&CK Technique T1046 - Network Service Discovery
Adversaries attempt to enumerate remote services by scanning IP addresses and open network ports to discover exploitable services.

Common Signatures:
- Rapid TCP SYN packets with RST responses across sequential or randomized ports (e.g., Nmap SYN stealth scans).
- Probing high-value service ports (21/FTP, 22/SSH, 80/HTTP, 443/HTTPS, 445/SMB, 3389/RDP).

Containment & Mitigation:
1. Restrict internal network segmentation via zero-trust VPC policies.
2. Filter unnecessary inbound ingress ports on public subnet firewalls.
3. Rate-limit TCP handshake resets to suppress reconnaissance automation."""
    },
    {
        "id": "doc_mitre_t1190",
        "title": "MITRE ATT&CK T1190: Exploit Public-Facing Application (SQL Injection)",
        "category": "MITRE_TECHNIQUE",
        "version": "1.3.0",
        "source_reference": "https://attack.mitre.org/techniques/T1190/",
        "content": """MITRE ATT&CK Technique T1190 - Exploit Public-Facing Application
Adversaries exploit vulnerabilities in internet-facing web applications or API endpoints, including SQL injection, SSRF, and command injection.

Detection Indicators:
1. Web server access logs containing SQL syntax keywords (UNION, SELECT, SLEEP, benchmark, DROP, OR 1=1).
2. Database error codes returned in HTTP response bodies (500 Internal Server Error, ORA-, syntax error).
3. Abnormal payload length in query parameters or form submissions.

Containment & Mitigation:
1. Enforce Web Application Firewall (WAF) virtual patching rules blocking SQL syntax vectors.
2. Isolate backend database connection pools with least-privilege service accounts.
3. Use parameterized queries and prepared statements exclusively."""
    },
    {
        "id": "doc_mitre_t1071",
        "title": "MITRE ATT&CK T1071.001: Web Protocols C2 Beaconing & Ransomware",
        "category": "MITRE_TECHNIQUE",
        "version": "1.2.0",
        "source_reference": "https://attack.mitre.org/techniques/T1071/001/",
        "content": """MITRE ATT&CK Technique T1071.001 - Application Layer Protocol: Web Protocols
Adversaries communicate with command and control (C2) servers over HTTP/HTTPS to blend in with normal network traffic. Commonly observed in ransomware stages prior to file encryption.

Detection Indicators:
1. Fixed or jittered periodic outbound HTTP POST requests to untrusted IP addresses without referrer.
2. Unusually high Shannon entropy in outbound POST bodies or query strings (encrypted payloads).
3. Suspicious JA3/JA3S TLS fingerprint hashes not matching standard operating system browsers.

Containment & Mitigation:
1. Immediately isolate affected host from LAN/VPC via automated security group network quarantine.
2. Revoke endpoint Kerberos tickets and domain account tokens.
3. Block adversary C2 domain/IP on corporate DNS resolvers and perimeter egress proxy."""
    },
    {
        "id": "doc_playbook_nist_containment",
        "title": "NIST SP 800-61r2: Incident Containment & Isolation Playbook",
        "category": "DEFENSIVE_PLAYBOOK",
        "version": "2.0.0",
        "source_reference": "NIST Special Publication 800-61 Revision 2",
        "content": """NIST SP 800-61r2 Computer Security Incident Handling Guide - Containment Phase
Containment strategies must balance stopping threat propagation against preserving forensic evidence.

Step 1: Rapid Host Containment
- Modify cloud security group or host firewall to block all traffic except approved SOC forensics jump-box IP.
- Do NOT immediately power down or reboot physical or virtual instances, as volatile memory (RAM) and encryption keys in memory will be permanently destroyed.

Step 2: Network Egress Disruption
- Null-route (blackhole) attacker C2 IP addresses at the perimeter border router.
- Temporarily sever inter-VPC peering links if lateral movement is suspected.

Step 3: Identity & Credential Invalidation
- Force global session revocation on all accounts associated with compromised source IP.
- Invalidate API keys, AWS STS credentials, and deploy SSH public keys."""
    },
    {
        "id": "doc_playbook_ransomware_response",
        "title": "Defensive Playbook: Enterprise Ransomware Outbreak Protocol",
        "category": "DEFENSIVE_PLAYBOOK",
        "version": "2.1.0",
        "source_reference": "CISA Ransomware Guide & MITRE ATT&CK Defenses",
        "content": """Enterprise Defensive Playbook - Ransomware Outbreak Response Protocol
In the event of active ransomware beaconing or early encryption canary detection:

Immediate Containment Actions (Phase 1):
1. Segment the affected subnet immediately: revoke transit gateway routes to corporate backups and shared volumes.
2. Disable SMB (port 445) and RDP (port 3389) across adjacent endpoints to prevent PsExec / lateral propagation.
3. Verify immutable off-site backup integrity and detach backup storage volumes.

Eradication Actions (Phase 2):
1. Identify root compromise vector (compromised VPN credentials, exposed RDP, or phishing delivery).
2. Scan endpoint memory using YARA signatures for known ransomware families (BlackCat, LockBit, Akira).
3. Re-image affected systems from known-good baseline images; do not attempt in-place repair.

Human Authorization Rule:
All containment actions affecting production storage or domain controllers require explicit SOC Lead authorization."""
    }
]

