from dataclasses import dataclass
from typing import List, Optional


@dataclass
class DetectionRule:
    rule_id: str
    name: str
    description: str
    mitre_technique_id: str
    attack_category: str
    severity: str
    threshold_count: int
    time_window_seconds: int


DETECTION_RULES: List[DetectionRule] = [
    DetectionRule(
        rule_id="RULE-001",
        name="SSH Credential Stuffing & Brute Force",
        description="Repeated failed SSH authentication attempts from external source IP targeting system credentials.",
        mitre_technique_id="T1110.001",
        attack_category="CREDENTIAL_ACCESS",
        severity="HIGH",
        threshold_count=3,
        time_window_seconds=120
    ),
    DetectionRule(
        rule_id="RULE-002",
        name="Subnet Port Reconnaissance & Discovery",
        description="Rapid horizontal or vertical TCP/UDP port probing against network perimeter or internal assets.",
        mitre_technique_id="T1046",
        attack_category="DISCOVERY",
        severity="MEDIUM",
        threshold_count=4,
        time_window_seconds=60
    ),
    DetectionRule(
        rule_id="RULE-003",
        name="Web Application SQL Injection Attempt",
        description="Suspicious SQL query syntax fragments detected in HTTP GET/POST parameters targeting public API.",
        mitre_technique_id="T1190",
        attack_category="INITIAL_ACCESS",
        severity="CRITICAL",
        threshold_count=1,
        time_window_seconds=30
    ),
    DetectionRule(
        rule_id="RULE-004",
        name="Ransomware C2 Beaconing Activity",
        description="Periodic high-entropy outbound beacons with suspicious user-agent or encrypted payload signatures.",
        mitre_technique_id="T1071.001",
        attack_category="COMMAND_AND_CONTROL",
        severity="CRITICAL",
        threshold_count=2,
        time_window_seconds=180
    ),
    DetectionRule(
        rule_id="RULE-005",
        name="Local Privilege Escalation Anomaly",
        description="Execution of privileged binary or sudo vulnerability exploit attempting root elevation.",
        mitre_technique_id="T1068",
        attack_category="PRIVILEGE_ESCALATION",
        severity="CRITICAL",
        threshold_count=1,
        time_window_seconds=60
    ),
    DetectionRule(
        rule_id="RULE-006",
        name="Anomalous Large Volume Data Exfiltration",
        description="Unusual spike in outbound bytes over encrypted tunnels to untrusted external destination.",
        mitre_technique_id="T1048",
        attack_category="EXFILTRATION",
        severity="HIGH",
        threshold_count=1,
        time_window_seconds=60
    ),
    DetectionRule(
        rule_id="RULE-007",
        name="Web Login Credential Stuffing",
        description="Repeated failed logins against a web application from the same client, typical of automated credential stuffing.",
        mitre_technique_id="T1110.004",
        attack_category="CREDENTIAL_ACCESS",
        severity="HIGH",
        threshold_count=3,
        time_window_seconds=120
    ),
    DetectionRule(
        rule_id="RULE-008",
        name="Web Application Vulnerability Scanning",
        description="Automated probing of well-known sensitive paths and admin endpoints on a web application.",
        mitre_technique_id="T1595.003",
        attack_category="RECONNAISSANCE",
        severity="MEDIUM",
        threshold_count=3,
        time_window_seconds=120
    ),
]

RULES_BY_ID = {r.rule_id: r for r in DETECTION_RULES}
WEB_PROTOCOLS = {"HTTP", "HTTPS"}

