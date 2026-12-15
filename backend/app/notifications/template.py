"""Alert email templates: responsive, table-based HTML that renders in Gmail, Outlook and Apple Mail.

Content follows common SOC practice:

* **TLP:AMBER** marking in the subject and body (FIRST TLP 2.0: limited disclosure, need to know).
* **Bottom line up front**: one sentence saying what happened, where, and whether it looks blocked.
* The fields an incident notification needs (CISA Federal Incident Notification Guidelines):
  attack vector, functional impact, indicators of compromise, related log entries, and the
  mitigation proposed (simulated, needs an analyst's approval).
* IOCs are **defanged** (``198.51.100[.]7``, ``hxxp://``) so nobody clicks attacker infrastructure.
* A footer that says why this email was sent (the rule that fired) and how to change it.

Each severity has its own colour theme. Everything is escaped; nothing from the logs is trusted.
"""
from __future__ import annotations

import html
import re
from collections import Counter
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

LOGO_URL = "https://ik.imagekit.io/hvkumkcym/logo.png"

# accent (band, buttons), deep (text on light), soft (tinted panels), line (borders)
THEMES: Dict[str, Dict[str, str]] = {
    "CRITICAL": {"accent": "#D92D20", "deep": "#912018", "soft": "#FEF3F2", "line": "#FECDCA", "label": "Critical"},
    "HIGH": {"accent": "#E04F16", "deep": "#93370D", "soft": "#FEF6EE", "line": "#F9DBAF", "label": "High"},
    "MEDIUM": {"accent": "#DC6803", "deep": "#93370D", "soft": "#FFFAEB", "line": "#FEDF89", "label": "Medium"},
    "LOW": {"accent": "#1570EF", "deep": "#194185", "soft": "#EFF8FF", "line": "#B2DDFF", "label": "Low"},
    "INFO": {"accent": "#475467", "deep": "#344054", "soft": "#F2F4F7", "line": "#D0D5DD", "label": "Info"},
    "TEST": {"accent": "#4F46E5", "deep": "#3730A3", "soft": "#EEF2FF", "line": "#C7D2FE", "label": "Test"},
}
FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
MONO = "SFMono-Regular,Consolas,'Liberation Mono',Menlo,monospace"
TLP = "TLP:AMBER"
TLP_NOTE = ("TLP:AMBER: limited disclosure. Share only within your organization, on a need-to-know basis. "
            "Indicators are defanged; do not visit them.")
LAB_NOTE = ("SENTRIX AI runs in a simulated SOC lab. Response actions are recommendations and change nothing "
            "until an analyst approves them.")

_IP_RE = re.compile(r"\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b")
_UA_RE = re.compile(r'"([^"]{3,200})"\s*$')


def e(v: Any) -> str:
    return html.escape("" if v is None else str(v), quote=True)


def theme(severity: Optional[str]) -> Dict[str, str]:
    return THEMES.get(str(severity or "").upper(), THEMES["HIGH"])


def defang(value: Any) -> str:
    """198.51.100.7 -> 198.51.100[.]7, http:// -> hxxp://, example.com -> example[.]com"""
    s = str(value or "")
    s = re.sub(r"(?i)\bhttp(s?)://", lambda m: f"hxxp{m.group(1)}://", s)
    s = _IP_RE.sub(lambda m: f"{m.group(1)}.{m.group(2)}.{m.group(3)}[.]{m.group(4)}", s)
    return s


def pretty(name: Any) -> str:
    """INITIAL_ACCESS -> Initial Access; names that are already readable stay as they are."""
    s = str(name or "").strip()
    return s.replace("_", " ").title() if s and re.fullmatch(r"[A-Z0-9_]+", s) else s


def defang_ips(text: str, ips: Iterable[Any]) -> str:
    """Defang only the attacker addresses inside prose (internal targets stay readable)."""
    for ip in {str(i) for i in ips if i}:
        text = text.replace(ip, defang(ip))
    return text


def _plural(n: Any, word: str) -> str:
    return f"{n} {word}{'' if str(n) == '1' else 's'}"


def when(iso: Any, with_date: bool = True) -> str:
    if not iso:
        return "n/a"
    try:
        d = iso if isinstance(iso, datetime) else datetime.fromisoformat(str(iso).replace("Z", "+00:00"))
    except ValueError:
        return str(iso)
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    d = d.astimezone(timezone.utc)
    return d.strftime("%d %b %Y, %H:%M UTC") if with_date else d.strftime("%H:%M:%S UTC")


def duration(seconds: Any) -> str:
    s = int(seconds or 0)
    if s < 90:
        return f"{s}s"
    if s < 5400:
        return f"{round(s / 60)} min"
    if s < 172800:
        return f"{s / 3600:.1f} h"
    return f"{round(s / 86400)} days"


# ------------------------------------------------------------------------------ analysis helpers
def impact(status_codes: Dict[str, int]) -> Tuple[str, str]:
    """Functional impact from how the target answered the attack requests (a first read, not a verdict)."""
    total = sum(int(v) for v in (status_codes or {}).values())
    if not total:
        return ("Unknown", "No HTTP responses were recorded for these events. Check the host and network telemetry.")
    ok = sum(int(v) for k, v in status_codes.items() if str(k).startswith(("2", "3")))
    err5 = sum(int(v) for k, v in status_codes.items() if str(k).startswith("5"))
    if ok:
        return ("Possible impact", f"{ok} of {total} attack requests were answered with 2xx/3xx. Verify whether the "
                                   f"attack succeeded before closing this incident.")
    if err5:
        return ("Errors, likely no access", f"{err5} of {total} requests caused server errors (5xx). The application "
                                            f"may be failing on the payload: check it is not exploitable.")
    return ("Blocked", f"All {total} attack requests were rejected (4xx). No successful response was observed.")


def iocs(data: Dict[str, Any], limit: int = 8) -> List[Tuple[str, str, str]]:
    """(type, defanged value, context) for source IPs, requested paths and user agents."""
    out: List[Tuple[str, str, str]] = []
    for s in (data.get("sources") or [])[:4]:
        out.append(("IPv4", defang(s.get("ip")), f"{s.get('events', 0)} events · {when(s.get('first_seen'), False)} to {when(s.get('last_seen'), False)}"))
    paths, agents = Counter(), Counter()
    for l in data.get("logs") or []:
        if l.get("path"):
            paths[str(l["path"])[:140]] += 1
        m = _UA_RE.search(str(l.get("line") or ""))
        if m:
            agents[m.group(1)] += 1
    for p, n in paths.most_common(2):
        out.append(("URL path", defang(p), f"{n} request{'s' if n != 1 else ''}"))
    for a, n in agents.most_common(2):
        out.append(("User agent", defang(a), f"{n} request{'s' if n != 1 else ''}"))
    return out[:limit]


def _highlighted(line: str, spans: Sequence[Sequence[int]], t: Dict[str, str]) -> str:
    out, pos = [], 0
    for s, end in sorted((int(a), int(b)) for a, b in (spans or []) if 0 <= int(a) < int(b) <= len(line)):
        if s < pos:
            continue
        out.append(e(line[pos:s]))
        out.append(f"<span style=\"background:{t['accent']};color:#ffffff;border-radius:3px;padding:0 2px\">{e(line[s:end])}</span>")
        pos = end
    out.append(e(line[pos:]))
    return "".join(out)


# ------------------------------------------------------------------------------ building blocks
def _button(label: str, href: str, t: Dict[str, str], primary: bool = True) -> str:
    bg, fg, border = (t["accent"], "#ffffff", t["accent"]) if primary else ("#ffffff", t["deep"], t["line"])
    return (f"<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" class=\"btn\" style=\"display:inline-table;margin:0 8px 8px 0\">"
            f"<tr><td style=\"border-radius:8px;background:{bg};border:1px solid {border}\">"
            f"<a href=\"{e(href)}\" style=\"display:inline-block;padding:11px 18px;font:600 14px {FONT};color:{fg};"
            f"text-decoration:none;border-radius:8px\">{e(label)}</a></td></tr></table>")


def _section(title: str, body: str) -> str:
    return (f"<tr><td class=\"px\" style=\"padding:20px 32px 0\">"
            f"<div style=\"font:700 11px {FONT};letter-spacing:.08em;text-transform:uppercase;color:#667085;margin:0 0 8px\">{e(title)}</div>"
            f"{body}</td></tr>")


def _kv_table(rows: Iterable[Tuple[str, str]]) -> str:
    """Key/value rows; values are already-escaped HTML."""
    cells = "".join(
        f"<tr><td class=\"k\" style=\"padding:7px 12px 7px 0;font:13px {FONT};color:#667085;vertical-align:top;width:34%;border-bottom:1px solid #F2F4F7\">{e(k)}</td>"
        f"<td class=\"v\" style=\"padding:7px 0;font:600 13px {FONT};color:#101828;vertical-align:top;border-bottom:1px solid #F2F4F7;word-break:break-word\">{v}</td></tr>"
        for k, v in rows)
    return f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\">{cells}</table>"


def _kpis(items: Sequence[Tuple[str, str]], t: Dict[str, str]) -> str:
    width = int(100 / max(1, len(items)))
    cells = "".join(
        f"<td class=\"kpi\" width=\"{width}%\" style=\"padding:4px\"><div style=\"background:{t['soft']};border:1px solid {t['line']};border-radius:10px;padding:12px 10px;text-align:center\">"
        f"<div style=\"font:800 20px {FONT};color:{t['deep']}\">{e(v)}</div>"
        f"<div style=\"font:12px {FONT};color:#475467;margin-top:2px\">{e(k)}</div></div></td>"
        for k, v in items)
    return f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>{cells}</tr></table>"


def _logs_block(logs: List[Dict[str, Any]], t: Dict[str, str]) -> str:
    rows = []
    for l in logs:
        status = l.get("status")
        sc = "#F97066" if str(status).startswith("5") else "#FDB022" if str(status).startswith("4") else "#47CD89"
        status_html = f" · <span style=\"color:{sc};font-weight:700\">{e(status)}</span>" if status else ""
        rows.append(
            f"<tr><td style=\"padding:8px 12px;border-bottom:1px solid #1D2939\">"
            f"<div style=\"font:11px {MONO};color:#98A2B3\">{e(when(l.get('time'), False))} · {e(defang(l.get('source_ip')))}"
            f"{status_html}</div>"
            f"<div style=\"font:12px/1.55 {MONO};color:#F2F4F7;word-break:break-all;margin-top:2px\">{_highlighted(str(l.get('line') or ''), l.get('highlights') or [], t)}</div>"
            + (f"<div style=\"font:11px {FONT};color:{t['line']};margin-top:3px\">Matched: {e(', '.join(l.get('matched') or []))}</div>" if l.get("matched") else "")
            + "</td></tr>")
    return (f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" "
            f"style=\"background:#0C111D;border-radius:10px;overflow:hidden\">{''.join(rows)}</table>")


def _shell(*, t: Dict[str, str], kicker: str, title: str, meta: str, preheader: str, body_rows: str,
           app_url: str, reason: Optional[str], logo_url: str) -> str:
    """The frame every SENTRIX email shares: brand bar, severity band, header, content rows, footer."""
    why = (f"<p style=\"margin:0 0 6px;font:12px {FONT};color:#475467\"><b>Why you got this:</b> {e(reason)}. "
           f"<a href=\"{e(app_url)}/settings/email\" style=\"color:{t['deep']}\">Change notification rules</a></p>") if reason else ""
    return f"""<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">
<title>{e(title)}</title>
<style>
  body {{ margin:0; padding:0; -webkit-text-size-adjust:100%; }}
  a {{ text-decoration:none; }}
  @media only screen and (max-width:620px) {{
    .container {{ width:100% !important; border-radius:0 !important; }}
    .px {{ padding-left:18px !important; padding-right:18px !important; }}
    .kpi {{ display:inline-block !important; width:50% !important; box-sizing:border-box; }}
    .k, .v {{ display:block !important; width:100% !important; }}
    .k {{ padding-bottom:0 !important; border-bottom:0 !important; }}
    .h1 {{ font-size:21px !important; }}
    .btn {{ display:block !important; width:100% !important; }}
    .btn td, .btn a {{ display:block !important; width:100% !important; box-sizing:border-box; text-align:center !important; }}
    .hide-sm {{ display:none !important; }}
  }}
</style>
</head>
<body style="margin:0;padding:0;background:#F2F4F7">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">{e(preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F2F4F7">
<tr><td align="center" style="padding:24px 10px">
<table role="presentation" class="container" width="640" cellpadding="0" cellspacing="0" border="0" style="width:640px;max-width:640px;background:#ffffff;border:1px solid #E4E7EC;border-radius:14px;overflow:hidden">
  <tr><td style="background:#0B1020;padding:14px 32px" class="px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="vertical-align:middle"><a href="{e(app_url)}" style="text-decoration:none">
        <img src="{e(logo_url)}" width="30" height="30" alt="SENTRIX AI" style="display:inline-block;vertical-align:middle;border:0;width:30px;height:30px">
        <span style="display:inline-block;vertical-align:middle;margin-left:10px;font:800 15px {FONT};color:#ffffff;letter-spacing:.04em">SENTRIX AI</span>
        <span class="hide-sm" style="display:inline-block;vertical-align:middle;margin-left:8px;font:11px {FONT};color:#98A2B3">Autonomous SOC</span></a></td>
      <td align="right" style="vertical-align:middle"><span style="display:inline-block;background:#000000;color:#FFC000;font:700 11px {MONO};padding:4px 8px;border-radius:4px;letter-spacing:.04em">{TLP}</span></td>
    </tr></table>
  </td></tr>
  <tr><td style="background:{t['accent']};height:5px;line-height:5px;font-size:0">&nbsp;</td></tr>
  <tr><td class="px" style="background:{t['soft']};padding:24px 32px 22px;border-bottom:1px solid {t['line']}">
    <span style="display:inline-block;background:{t['accent']};color:#ffffff;font:700 11px {FONT};letter-spacing:.08em;text-transform:uppercase;padding:5px 10px;border-radius:999px">{e(kicker)}</span>
    <h1 class="h1" style="margin:12px 0 6px;font:800 24px/1.25 {FONT};color:#101828">{e(title)}</h1>
    <div style="font:13px/1.5 {FONT};color:#475467">{meta}</div>
  </td></tr>
  {body_rows}
  <tr><td class="px" style="padding:26px 32px 8px">{why}
    <p style="margin:0 0 6px;font:12px/1.5 {FONT};color:#667085">{e(TLP_NOTE)}</p>
    <p style="margin:0;font:12px/1.5 {FONT};color:#667085">{e(LAB_NOTE)}</p>
  </td></tr>
  <tr><td class="px" style="padding:16px 32px 24px;font:11px {FONT};color:#98A2B3;border-top:1px solid #F2F4F7">
    Sent by SENTRIX AI · <a href="{e(app_url)}" style="color:#667085">{e(app_url)}</a>
  </td></tr>
</table>
</td></tr></table>
</body></html>"""


# ------------------------------------------------------------------------------ incident alert
def incident_alert(incident: Dict[str, Any], report: Optional[Dict[str, Any]], app_url: str, *,
                   reason: Optional[str] = None, logo_url: str = LOGO_URL) -> Dict[str, str]:
    """One incident, as soon as it is detected (or escalates). `report` is the auto report row with `data`."""
    data: Dict[str, Any] = dict((report or {}).get("data") or {})
    sev = str(incident.get("severity") or "HIGH").upper()
    t = theme(sev)
    win = data.get("window") or {}
    counts = data.get("counts") or {}
    thr = data.get("threat") or {}
    raw_name = thr.get("name") or (report or {}).get("threat_name") or incident.get("attack_category") or "Attack"
    threat_name = pretty(raw_name)
    first, last = win.get("first_seen") or incident.get("created_at"), win.get("last_seen") or incident.get("updated_at")
    mitre = incident.get("mitre_technique")
    codes = data.get("status_codes") or {}
    imp_label, imp_text = impact(codes)
    logs = (data.get("logs") or [])[-6:][::-1]
    report_id = (report or {}).get("id")
    link_inc = f"{app_url}/incidents/{incident.get('id')}"
    link_rep = f"{app_url}/reports/{report_id}" if report_id else None
    source = incident.get("source_ip") or ((data.get("sources") or [{}])[0].get("ip"))
    target = incident.get("destination_ip") or ((data.get("targets") or [{}])[0].get("target"))
    summary = (data.get("summary") or f"{sev} {threat_name} activity from {source or 'an unknown source'}.").replace(str(raw_name), threat_name)
    attacker_ips = [source] + [x.get("ip") for x in (data.get("sources") or [])]

    subject = f"[{TLP}] [{sev}] {threat_name} from {defang(source) if source else 'unknown source'} · {incident.get('id')}"
    preheader = f"{sev}: {threat_name}. {counts.get('events') or incident.get('event_count') or 0} events, {imp_label.lower()}. First seen {when(first)}."
    meta = (f"<b style=\"color:#101828\">{e(incident.get('id'))}</b> · Detected {e(when(first))} · Status "
            f"<b style=\"color:#101828\">{e(incident.get('status'))}</b>")

    mitre_html = (f"<a href=\"https://attack.mitre.org/techniques/{e(str(mitre).replace('.', '/'))}/\" style=\"color:{t['deep']}\">{e(mitre)}</a>"
                  if mitre and re.match(r"^T\d{4}(\.\d{3})?$", str(mitre)) else e(mitre or "n/a"))
    details = _kv_table([
        ("Threat", e(threat_name)),
        ("MITRE ATT&CK", mitre_html),
        ("Attack vector", e(str(incident.get("attack_category") or "n/a").replace("_", " ").title())),
        ("Source", f"<span style=\"font-family:{MONO}\">{e(defang(source) or 'n/a')}</span>"),
        ("Target", f"<span style=\"font-family:{MONO}\">{e(target or 'n/a')}</span>"),
        ("First seen", e(when(first))),
        ("Last seen", e(when(last))),
        ("HTTP responses", e(", ".join(f"{k} × {v}" for k, v in codes.items()) or "none recorded")),
    ])
    kpis = _kpis([("Events", str(counts.get("events") or incident.get("event_count") or 0)),
                  ("Sources", str(counts.get("sources") or 1)),
                  ("Duration", duration(win.get("duration_seconds"))),
                  ("Detections", str(counts.get("detections") or len(data.get("detections") or [])))], t)
    imp_color = "#B42318" if imp_label == "Possible impact" else "#027A48" if imp_label == "Blocked" else "#B54708"

    rows = [
        f"<tr><td class=\"px\" style=\"padding:22px 32px 0\"><div style=\"border-left:4px solid {t['accent']};background:#F9FAFB;border-radius:0 10px 10px 0;padding:14px 16px\">"
        f"<div style=\"font:700 11px {FONT};letter-spacing:.08em;text-transform:uppercase;color:{t['deep']};margin-bottom:4px\">Bottom line</div>"
        f"<div style=\"font:15px/1.55 {FONT};color:#101828\">{e(defang_ips(summary, attacker_ips))}</div></div></td></tr>",
        f"<tr><td class=\"px\" style=\"padding:14px 28px 0\">{kpis}</td></tr>",
        _section("Incident details", details),
        _section("Impact assessment",
                 f"<div style=\"font:14px/1.55 {FONT};color:#344054\"><b style=\"color:{imp_color}\">{e(imp_label)}.</b> {e(imp_text)}</div>"),
    ]
    found = iocs(data)
    if found:
        ioc_rows = "".join(
            f"<tr><td style=\"padding:7px 10px;font:12px {FONT};color:#667085;border-bottom:1px solid #F2F4F7;white-space:nowrap;vertical-align:top\">{e(k)}</td>"
            f"<td style=\"padding:7px 10px;font:12px {MONO};color:#101828;border-bottom:1px solid #F2F4F7;word-break:break-all\">{e(v)}"
            f"<div style=\"font:11px {FONT};color:#98A2B3;margin-top:2px\">{e(c)}</div></td></tr>" for k, v, c in found)
        rows.append(_section("Indicators of compromise (defanged)",
                             f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"border:1px solid #EAECF0;border-radius:10px\">{ioc_rows}</table>"))
    dets = data.get("detections") or []
    if dets:
        det_html = "".join(
            f"<tr><td style=\"padding:6px 0;font:13px {FONT};color:#101828\">{e(d.get('name'))}"
            f"<div style=\"background:#F2F4F7;border-radius:4px;height:6px;margin-top:5px\"><div style=\"background:{t['accent']};height:6px;border-radius:4px;width:{max(6, min(100, int(float(d.get('confidence') or 0) * 100)))}%\"></div></div></td>"
            f"<td align=\"right\" style=\"padding:6px 0 6px 12px;font:600 12px {FONT};color:#475467;white-space:nowrap;vertical-align:top\">{e(_plural(d.get('hits') or 0, 'hit'))} · {int(float(d.get('confidence') or 0) * 100)}%</td></tr>"
            for d in dets[:5])
        rows.append(_section("Learned detections that fired", f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\">{det_html}</table>"))
    if logs:
        rows.append(_section(f"Evidence · latest {len(logs)} log line{'s' if len(logs) != 1 else ''}", _logs_block(logs, t)))
    recs = data.get("recommendations") or []
    if recs:
        rec_html = "".join(
            f"<tr><td style=\"padding:6px 10px 6px 0;vertical-align:top\"><span style=\"display:inline-block;width:22px;height:22px;line-height:22px;text-align:center;border-radius:999px;background:{t['soft']};color:{t['deep']};font:700 12px {FONT}\">{i}</span></td>"
            f"<td style=\"padding:6px 0;font:14px/1.5 {FONT};color:#344054\"><b style=\"text-transform:capitalize;color:#101828\">{e(r.get('phase'))}:</b> {e(defang(r.get('description')))}</td></tr>"
            for i, r in enumerate(recs[:5], 1))
        rows.append(_section("Recommended response (needs analyst approval)", f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\">{rec_html}</table>"))
    rows.append(f"<tr><td class=\"px\" style=\"padding:22px 32px 0\">{_button('Open the incident', link_inc, t)}"
                + (_button('View the attack report', link_rep, t, primary=False) if link_rep else "") + "</td></tr>")

    html_body = _shell(t=t, kicker=f"{t['label']} · Incident alert", title=f"{threat_name} detected", meta=meta,
                       preheader=preheader, body_rows="".join(rows), app_url=app_url, reason=reason, logo_url=logo_url)

    text = [f"{TLP} · SENTRIX AI {sev} INCIDENT ALERT", "", f"{threat_name} detected · {incident.get('id')}", "",
            f"BOTTOM LINE: {defang_ips(summary, attacker_ips)}", "",
            f"Threat: {threat_name}", f"MITRE ATT&CK: {mitre or 'n/a'}", f"Source: {defang(source) or 'n/a'}",
            f"Target: {target or 'n/a'}", f"First seen: {when(first)}", f"Last seen: {when(last)}",
            f"Events: {counts.get('events') or incident.get('event_count') or 0}",
            f"Impact: {imp_label}. {imp_text}"]
    if found:
        text += ["", "INDICATORS (defanged):"] + [f"- {k}: {v} ({c})" for k, v, c in found]
    if logs:
        text += ["", "EVIDENCE:"] + [f"- {when(l.get('time'), False)} {defang(l.get('source_ip'))} {l.get('line')}" for l in logs]
    if recs:
        text += ["", "RECOMMENDED RESPONSE (needs analyst approval):"] + [f"{i}. {r.get('phase')}: {r.get('description')}" for i, r in enumerate(recs[:5], 1)]
    text += ["", f"Incident: {link_inc}"] + ([f"Report: {link_rep}"] if link_rep else [])
    if reason:
        text += ["", f"Why you got this: {reason}. Change rules: {app_url}/settings/email"]
    text += ["", TLP_NOTE, LAB_NOTE]
    return {"subject": subject[:200], "text": "\n".join(text), "html": html_body}


# ------------------------------------------------------------------------------ repeated activity
def repeat_alert(threat_name: str, severity: str, incidents: List[Dict[str, Any]], detections: int, window_minutes: int,
                 latest_report: Optional[Dict[str, Any]], app_url: str, *, reason: Optional[str] = None,
                 window_text: Optional[str] = None, logo_url: str = LOGO_URL) -> Dict[str, str]:
    """A lower-severity threat that keeps firing: one summary of every incident in the window."""
    sev = str(severity or "MEDIUM").upper()
    t = theme(sev)
    threat_name = pretty(threat_name)
    data: Dict[str, Any] = dict((latest_report or {}).get("data") or {})
    span = window_text or f"{window_minutes} min"
    sources = Counter()
    codes: Counter = Counter()
    for i in incidents:
        if i.get("source_ip"):
            sources[i["source_ip"]] += int(i.get("event_count") or 1)
        for k, v in (i.get("status_codes") or {}).items():
            codes[str(k)] += int(v)
    imp_label, imp_text = impact(dict(codes))
    first = min((i.get("first_seen") or i.get("created_at") for i in incidents), default=None, key=lambda x: str(x))
    last = max((i.get("last_seen") or i.get("updated_at") for i in incidents), default=None, key=lambda x: str(x))
    subject = f"[{TLP}] [{sev}] Repeated {threat_name}: {detections} detections in {span}"
    preheader = f"{threat_name} was detected {detections} times in {span} across {len(incidents)} incident{'s' if len(incidents) != 1 else ''}."
    meta = f"{e(len(incidents))} incident{'s' if len(incidents) != 1 else ''} · {e(when(first))} to {e(when(last, False))}"
    inc_rows = "".join(
        f"<tr><td style=\"padding:8px 10px;border-bottom:1px solid #F2F4F7;font:12px {FONT};color:#475467;white-space:nowrap;vertical-align:top\">{e(when(i.get('last_seen') or i.get('updated_at'), False))}</td>"
        f"<td style=\"padding:8px 10px;border-bottom:1px solid #F2F4F7;font:13px {FONT};color:#101828;vertical-align:top\">"
        f"<a href=\"{e(app_url)}/incidents/{e(i.get('id'))}\" style=\"color:{t['deep']};font-weight:700\">{e(i.get('id'))}</a>"
        f"<div style=\"font:12px {MONO};color:#475467\">{e(defang(i.get('source_ip')) or 'n/a')}</div></td>"
        f"<td align=\"right\" style=\"padding:8px 10px;border-bottom:1px solid #F2F4F7;font:600 13px {FONT};color:#101828;vertical-align:top\">{e(i.get('event_count') or 0)}</td></tr>"
        for i in incidents[:12])
    inc_table = (f"<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"border:1px solid #EAECF0;border-radius:10px\">"
                 f"<tr><td style=\"padding:8px 10px;font:700 11px {FONT};color:#667085;background:#F9FAFB\">Last seen</td>"
                 f"<td style=\"padding:8px 10px;font:700 11px {FONT};color:#667085;background:#F9FAFB\">Incident · source</td>"
                 f"<td align=\"right\" style=\"padding:8px 10px;font:700 11px {FONT};color:#667085;background:#F9FAFB\">Events</td></tr>{inc_rows}</table>")
    rows = [
        f"<tr><td class=\"px\" style=\"padding:22px 32px 0\"><div style=\"border-left:4px solid {t['accent']};background:#F9FAFB;border-radius:0 10px 10px 0;padding:14px 16px\">"
        f"<div style=\"font:700 11px {FONT};letter-spacing:.08em;text-transform:uppercase;color:{t['deep']};margin-bottom:4px\">Bottom line</div>"
        f"<div style=\"font:15px/1.55 {FONT};color:#101828\">{e(threat_name)} keeps firing: {e(detections)} detections in {e(span)} from "
        f"{e(len(sources) or 1)} source{'s' if len(sources) != 1 else ''}. Each was below the threshold for an immediate email; together they need a look.</div></div></td></tr>",
        f"<tr><td class=\"px\" style=\"padding:14px 28px 0\">{_kpis([('Detections', str(detections)), ('Incidents', str(len(incidents))), ('Sources', str(len(sources) or 1)), ('Window', span)], t)}</td></tr>",
        _section("Impact assessment", f"<div style=\"font:14px/1.55 {FONT};color:#344054\"><b>{e(imp_label)}.</b> {e(imp_text)}</div>"),
        _section("Incidents in the window", inc_table),
    ]
    if sources:
        rows.append(_section("Top sources (defanged)", _kv_table(
            [(defang(ip), e(f"{n} events")) for ip, n in sources.most_common(5)])))
    logs = (data.get("logs") or [])[-4:][::-1]
    if logs:
        rows.append(_section("Latest evidence", _logs_block(logs, t)))
    rows.append(f"<tr><td class=\"px\" style=\"padding:22px 32px 0\">"
                f"{_button('Review these incidents', f'{app_url}/incidents', t)}"
                + (_button('Latest attack report', f"{app_url}/reports/{latest_report['id']}", t, primary=False) if latest_report and latest_report.get('id') else "")
                + "</td></tr>")
    html_body = _shell(t=t, kicker=f"{t['label']} · Repeated activity", title=f"{threat_name}: {detections} detections in {span}",
                       meta=meta, preheader=preheader, body_rows="".join(rows), app_url=app_url, reason=reason, logo_url=logo_url)
    text = [f"{TLP} · SENTRIX AI {sev} REPEATED ACTIVITY", "", f"{threat_name}: {detections} detections in {span}", "",
            f"Impact: {imp_label}. {imp_text}", "", "INCIDENTS:"]
    text += [f"- {i.get('id')} · {defang(i.get('source_ip'))} · {i.get('event_count') or 0} events · last seen {when(i.get('last_seen') or i.get('updated_at'))}" for i in incidents[:12]]
    text += ["", f"Review: {app_url}/incidents"]
    if reason:
        text += ["", f"Why you got this: {reason}. Change rules: {app_url}/settings/email"]
    text += ["", TLP_NOTE, LAB_NOTE]
    return {"subject": subject[:200], "text": "\n".join(text), "html": html_body}


# ------------------------------------------------------------------------------ test email
def test_email(app_url: str, user: str, rules_summary: Optional[List[str]] = None, *, logo_url: str = LOGO_URL) -> Dict[str, str]:
    t = THEMES["TEST"]
    lines = rules_summary or ["CRITICAL and HIGH incidents: email immediately"]
    items = "".join(f"<li style=\"margin:0 0 4px\">{e(l)}</li>" for l in lines)
    rows = (f"<tr><td class=\"px\" style=\"padding:22px 32px 0;font:15px/1.6 {FONT};color:#101828\">"
            f"<p style=\"margin:0 0 12px\">Your email settings work. This test was sent by <b>{e(user)}</b>.</p>"
            f"<p style=\"margin:0 0 6px;color:#475467\">SENTRIX will email these recipients when:</p>"
            f"<ul style=\"margin:0 0 4px;padding-left:20px;color:#344054;font-size:14px\">{items}</ul></td></tr>"
            f"<tr><td class=\"px\" style=\"padding:18px 32px 0\">{_button('Open email settings', f'{app_url}/settings/email', t)}</td></tr>")
    html_body = _shell(t=t, kicker="Email test", title="SENTRIX AI can reach you", meta=e(when(datetime.now(timezone.utc))),
                       preheader="Your SENTRIX AI email settings work.", body_rows=rows, app_url=app_url, reason=None, logo_url=logo_url)
    text = "\n".join([f"This is a test email from SENTRIX AI, sent by {user}.", "", "Your email settings work. SENTRIX will email these recipients when:"]
                     + [f"- {l}" for l in lines] + ["", f"{app_url}/settings/email"])
    return {"subject": "SENTRIX AI: email test", "text": text, "html": html_body}
