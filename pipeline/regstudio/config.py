"""Paths and settings. Relative to the repo root unless overridden by env vars."""

from __future__ import annotations

import os
from pathlib import Path

REPO_ROOT = Path(os.environ.get("REGSTUDIO_ROOT", Path(__file__).resolve().parents[2]))
DATA = REPO_ROOT / "data"
INBOX = Path(os.environ.get("REGSTUDIO_INBOX", DATA / "inbox"))
STORE = Path(os.environ.get("REGSTUDIO_STORE", DATA / "store"))
SNAPSHOT = Path(os.environ.get("REGSTUDIO_SNAPSHOT", DATA / "snapshot"))
PREVIEW = Path(os.environ.get("REGSTUDIO_PREVIEW", DATA / "preview_snapshot"))
DB_PATH = STORE / "working.db"
GIT_ROOT = Path(os.environ.get("REGSTUDIO_GIT_ROOT", REPO_ROOT))      # the clone whose remote Vercel builds from
GIT_REMOTE = os.environ.get("REGSTUDIO_GIT_REMOTE", "origin")
BRANCH_PRODUCTION = os.environ.get("REGSTUDIO_BRANCH_PRODUCTION", "main")   # approved items only: the public site
BRANCH_PREVIEW = os.environ.get("REGSTUDIO_BRANCH_PREVIEW", "preview")      # everything, marked unreviewed: the preview site
FILES = STORE / "files"   # PDFs copied out of the inbox, named by hash
TEXT = STORE / "text"     # extracted paragraphs, one JSON per document

PIPELINE = REPO_ROOT / "pipeline"
PROMPTS = PIPELINE / "prompts"
SCHEMAS = PIPELINE / "schemas"

# "claude" runs the Claude Code CLI headless; "mock" uses rule-based stand-ins;
# "file" loads outputs prepared in an interactive Claude session from READER_OUTPUTS.
READER = os.environ.get("REGSTUDIO_READER", "claude")
READER_OUTPUTS = Path(os.environ.get("REGSTUDIO_READER_OUTPUTS", DATA / "reader_outputs"))
PUBLIC_SITE = os.environ.get("REGSTUDIO_PUBLIC_SITE", "https://rgstudio.joulewise.tech")   # where approved items are read
REVIEW_SITE = os.environ.get("REGSTUDIO_REVIEW_SITE", "https://review.joulewise.tech")   # reviewers sign in here (Vercel)
MEMORY = Path(os.environ.get("REGSTUDIO_MEMORY", DATA / "memory"))   # approved house notes as Markdown

# Senior reviewers (hierarchy.py). On the review site the role is assigned by an administrator on the Admin page and
# travels with each decision; nobody is senior by default. This list is only for reviewers who sign in on this Mac
# (local password or Cloudflare Access): their verified emails, comma-separated. Empty by default.
SENIOR_REVIEWERS = {e.strip().lower() for e in os.environ.get("REGSTUDIO_SENIOR_REVIEWERS", "").split(",") if "@" in e}
COMMENTS = Path(os.environ.get("REGSTUDIO_COMMENTS", DATA / "comments"))  # Studio comment drafts as Markdown files
def _find_claude() -> str:
    """Background jobs start with a bare PATH, so look where Claude Code is usually installed."""
    import glob
    import shutil
    if os.environ.get("REGSTUDIO_CLAUDE_BIN"):
        return os.environ["REGSTUDIO_CLAUDE_BIN"]
    found = shutil.which("claude")
    if found:
        return found
    home = os.path.expanduser("~")
    for d in [f"{home}/.local/bin", f"{home}/.claude/local", "/opt/homebrew/bin", "/usr/local/bin",
              *sorted(glob.glob(f"{home}/.nvm/versions/node/*/bin"), reverse=True), f"{home}/.npm-global/bin"]:
        if os.access(f"{d}/claude", os.X_OK):
            return f"{d}/claude"
    return "claude"


CLAUDE_BIN = _find_claude()
CLAUDE_MODEL = os.environ.get("REGSTUDIO_CLAUDE_MODEL", "")
CLAUDE_TIMEOUT_S = int(os.environ.get("REGSTUDIO_CLAUDE_TIMEOUT", "900"))

COMMISSIONS = {
    "cerc": "Central Electricity Regulatory Commission",
    "aptel": "Appellate Tribunal for Electricity",
    "aperc": "Andhra Pradesh Electricity Regulatory Commission",
    "apserc": "Arunachal Pradesh State Electricity Regulatory Commission",
    "aerc": "Assam Electricity Regulatory Commission",
    "berc": "Bihar Electricity Regulatory Commission",
    "cserc": "Chhattisgarh State Electricity Regulatory Commission",
    "derc": "Delhi Electricity Regulatory Commission",
    "jercuts": "Joint Electricity Regulatory Commission for the State of Goa and Union Territories",
    "gerc": "Gujarat Electricity Regulatory Commission",
    "herc": "Haryana Electricity Regulatory Commission",
    "hperc": "Himachal Pradesh Electricity Regulatory Commission",
    "jkerc": "Joint Electricity Regulatory Commission for the Union Territories of Jammu & Kashmir and Ladakh",
    "jserc": "Jharkhand State Electricity Regulatory Commission",
    "kerc": "Karnataka Electricity Regulatory Commission",
    "kserc": "Kerala State Electricity Regulatory Commission",
    "mperc": "Madhya Pradesh Electricity Regulatory Commission",
    "merc": "Maharashtra Electricity Regulatory Commission",
    "jercmm": "Joint Electricity Regulatory Commission for Manipur and Mizoram",
    "mserc": "Meghalaya State Electricity Regulatory Commission",
    "nerc": "Nagaland Electricity Regulatory Commission",
    "oerc": "Odisha Electricity Regulatory Commission",
    "pserc": "Punjab State Electricity Regulatory Commission",
    "rerc": "Rajasthan Electricity Regulatory Commission",
    "sserc": "Sikkim State Electricity Regulatory Commission",
    "tnerc": "Tamil Nadu Electricity Regulatory Commission",
    "tgerc": "Telangana Electricity Regulatory Commission",
    "terc": "Tripura Electricity Regulatory Commission",
    "uperc": "Uttar Pradesh Electricity Regulatory Commission",
    "uerc": "Uttarakhand Electricity Regulatory Commission",
    "wberc": "West Bengal Electricity Regulatory Commission",
}

TOPICS = {
    "open-access": "Open access",
    "banking": "Banking",
    "wheeling": "Wheeling charges",
    "css": "Cross-subsidy surcharge",
    "additional-surcharge": "Additional surcharge",
    "green-energy-oa": "Green energy open access",
    "retail-tariff": "Retail tariff",
    "generation-tariff": "Generation tariff",
    "transmission-tariff": "Transmission tariff",
    "arr-true-up": "ARR and true-up",
    "ppa-adoption": "Tariff adoption and PPA approval",
    "dsm": "Deviation settlement and scheduling",
    "power-market": "Power market",
    "connectivity-gna": "Connectivity and GNA",
    "ists-charges": "ISTS charges and waivers",
}

LINK_TYPES = {
    "applies": "Applies",
    "interprets": "Interprets",
    "relaxes": "Relaxes or deviates from",
    "follows": "Follows",
    "distinguishes": "Distinguishes",
    "appealed_in": "Appealed in",
    "upholds": "Upholds",
    "sets_aside": "Sets aside",
    "remands": "Remands",
    "amends": "Amends",
    "made_under": "Made under",
}

# Orders scoring below this are stored and listed, not summarised.
SIGNIFICANCE_THRESHOLD = int(os.environ.get("REGSTUDIO_SIGNIFICANCE", "3"))


def ensure_dirs() -> None:
    for p in (INBOX, STORE, SNAPSHOT, FILES, TEXT):
        p.mkdir(parents=True, exist_ok=True)
