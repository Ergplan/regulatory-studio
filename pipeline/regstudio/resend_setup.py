"""One-time Resend setup for the subscriber digest, run on the Mac: `regstudio resend-setup`.

It asks for a Resend API key (typed, never shown or printed), then through the Resend API:
- adds the sending domain (default rgstudio.joulewise.tech) and lists the DNS records it needs,
- creates the subscriber list ("segment"),
- writes RESEND_API_KEY, RESEND_SEGMENT_ID, RESEND_FROM and REGSTUDIO_SITE_URL to ops/studio.env (0600, never committed).
The DNS records and the segment id (nothing secret) go to data/store/resend_setup.json so they can be added to the
domain's DNS. `regstudio resend-setup --verify` asks Resend to check the records and prints each one's status.
"""
from __future__ import annotations

import getpass
import json
import os
import re
import secrets

import requests

from . import config

API = "https://api.resend.com"
DOMAIN = os.environ.get("REGSTUDIO_RESEND_DOMAIN", "rgstudio.joulewise.tech")
SEGMENT = "Regulatory Studio weekly digest"
ENV_FILE = config.REPO_ROOT / "ops" / "studio.env"
STATE = config.STORE / "resend_setup.json"


class SetupError(RuntimeError):
    pass


def load_env() -> None:
    """Commands run by hand in Terminal do not source ops/studio.env; read the Resend lines from it."""
    if not ENV_FILE.exists():
        return
    for line in ENV_FILE.read_text().splitlines():
        m = re.match(r"\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$", line)
        if m and m.group(1).startswith(("RESEND_", "REGSTUDIO_SITE_URL", "SUBSCRIBE_")) and not os.environ.get(m.group(1)):
            os.environ[m.group(1)] = m.group(2).strip().strip('"').strip("'")


def _write_env(values: dict[str, str]) -> None:
    lines = ENV_FILE.read_text().splitlines() if ENV_FILE.exists() else []
    lines = [l for l in lines if not re.match(rf"\s*(?:export\s+)?({'|'.join(values)})=", l)]
    lines += [f'{k}="{v}"' for k, v in values.items()]
    ENV_FILE.write_text("\n".join(lines) + "\n")
    os.chmod(ENV_FILE, 0o600)


def _call(key: str, method: str, path: str, body: dict | None = None) -> dict:
    r = requests.request(method, API + path, json=body, timeout=30,
                         headers={"authorization": f"Bearer {key}", "content-type": "application/json"})
    if r.status_code == 401 or r.status_code == 403:
        raise SetupError("Resend refused the key. Make a key with 'Full access' (Resend > API Keys) and run this again.")
    if r.status_code >= 400:
        raise SetupError(f"Resend said {r.status_code} on {path}: {r.text[:300]}")
    return r.json() if r.content else {}


def _records(domain: dict) -> list[dict]:
    """The records with the full host name, and the name relative to joulewise.tech for the DNS panel."""
    zone = DOMAIN.split(".", 1)[1] if DOMAIN.count(".") >= 2 else DOMAIN
    sub = DOMAIN[: -len(zone) - 1] if DOMAIN != zone else ""
    out = []
    for r in domain.get("records", []):
        name = r["name"] if r["name"] != "@" else ""
        # Resend gives names relative to the root domain ("send.rgstudio"); older replies were relative to DOMAIN ("send")
        rel = name if (not sub or name == sub or name.endswith("." + sub)) else ".".join(p for p in (name, sub) if p)
        host = f"{rel}.{zone}" if rel else zone
        out.append({"purpose": r.get("record"), "type": r["type"], "host": host, "zone": zone, "name_in_zone": rel,
                    "value": r["value"], "priority": r.get("priority"), "status": r.get("status")})
    return out


def setup(key: str | None = None, sender: str = "digest", from_name: str = "Regulatory Studio by jouleWise") -> dict:
    key = key or os.environ.get("RESEND_API_KEY") or getpass.getpass("Paste the Resend API key (it will not be shown): ").strip()
    if not key.startswith("re_"):
        raise SetupError("that does not look like a Resend API key (they start with re_)")
    domains = _call(key, "GET", "/domains").get("data", [])
    dom = next((d for d in domains if d["name"] == DOMAIN), None)
    dom = _call(key, "GET", f"/domains/{dom['id']}") if dom else _call(key, "POST", "/domains", {"name": DOMAIN})
    segs = _call(key, "GET", "/segments").get("data", [])
    seg = next((s for s in segs if s["name"] == SEGMENT), None) or _call(key, "POST", "/segments", {"name": SEGMENT})
    sender_addr = f"{from_name} <{sender}@{DOMAIN}>"
    _write_env({"RESEND_API_KEY": key, "RESEND_SEGMENT_ID": seg["id"], "RESEND_FROM": sender_addr,
                "REGSTUDIO_SITE_URL": config.PUBLIC_SITE})
    state = {"domain": DOMAIN, "domain_id": dom["id"], "status": dom.get("status"), "segment_id": seg["id"],
             "from": sender_addr, "records": _records(dom)}
    STATE.write_text(json.dumps(state, indent=2))
    return state


def verify() -> dict:
    load_env()
    key = os.environ.get("RESEND_API_KEY")
    if not key or not STATE.exists():
        raise SetupError("run `regstudio resend-setup` first")
    state = json.loads(STATE.read_text())
    _call(key, "POST", f"/domains/{state['domain_id']}/verify")
    dom = _call(key, "GET", f"/domains/{state['domain_id']}")
    state |= {"status": dom.get("status"), "records": _records(dom)}
    STATE.write_text(json.dumps(state, indent=2))
    return state


def new_subscribe_secret() -> str:
    """For the website's SUBSCRIBE_SECRET (signs confirmation links). Kept here too so it can be shown again."""
    load_env()
    s = os.environ.get("SUBSCRIBE_SECRET") or secrets.token_urlsafe(32)
    _write_env({"SUBSCRIBE_SECRET": s})
    return s


def test_mail(to: str, html: str, subject: str) -> str:
    load_env()
    key, sender = os.environ.get("RESEND_API_KEY"), os.environ.get("RESEND_FROM")
    if not key or not sender:
        raise SetupError("run `regstudio resend-setup` first")
    out = _call(key, "POST", "/emails", {"from": sender, "to": [to], "subject": "[TEST] " + subject, "html": html})
    return out.get("id", "")
