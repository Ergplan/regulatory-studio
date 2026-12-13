"""One adapter per commission. Each `parse_*` function is pure (page text in, items out) so it can
be tested on saved pages; each adapter function fetches the listing and returns Items.

Listing pages, as found in November 2026:
  CERC   https://cercind.gov.in/recent_orders.html                        HTML table
  UPERC  https://www.uperc.org/Order_Users.aspx                           links "Order dated DD/MM/YY for ..."
  RERC   https://rerc.rajasthan.gov.in/rerc-user-files/office-orders      ASP.NET table; PDF via postback
  MERC   https://merc.gov.in/wp-admin/admin-ajax.php?action=getpostsfororderdatatables   JSON
         (merc.gov.in's robots.txt disallows all bots as of Nov 2026, so the client refuses it)
  GERC   https://gercin.org/orders/orders_petition/judgement_orders?page=N              HTML table, paged
  KERC   https://kerc.karnataka.gov.in/42/miscellaneous-orders/en (and tariff pages)    HTML table
APTEL's judgment list is rendered in the browser with no data endpoint; use ops/fetch_one.py.
"""

from __future__ import annotations

import html as htmllib
import json
import re
import urllib.parse

from .inbox import Item

TAG = re.compile(r"<[^>]+>")
WS = re.compile(r"\s+")


def _text(fragment: str) -> str:
    return WS.sub(" ", htmllib.unescape(TAG.sub(" ", fragment))).strip()


def _cells(row: str) -> list[str]:
    return re.findall(r"<td[^>]*>(.*?)</td>", row, re.S | re.I)


def _date(s: str, order: str = "dmy") -> str | None:
    """'04.11.2026', '04/11/26', '07-11-2026' -> '2026-11-04'."""
    m = re.search(r"(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})", s or "")
    if not m:
        return None
    d, mth, y = (int(x) for x in m.groups())
    y = y + 2000 if y < 100 else y
    if not (1 <= mth <= 12 and 1 <= d <= 31):
        return None
    return f"{y:04d}-{mth:02d}-{d:02d}"


# --- CERC -------------------------------------------------------------------------------------
CERC_URL = "https://cercind.gov.in/recent_orders.html"


def parse_cerc(page: str, base: str = CERC_URL) -> list[Item]:
    items = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S | re.I):
        cells = _cells(row)
        if len(cells) < 5:
            continue
        link = re.search(r'href="([^"]+\.pdf)"[^>]*>(.*?)</a>', cells[2], re.S | re.I)
        if not link:
            continue
        party = re.search(r"<strong>(.*?)</strong>", link.group(2), re.S | re.I)
        subject = _text(re.sub(r"<strong>.*?</strong>", "", link.group(2), flags=re.S | re.I))
        petition = _text(cells[1])
        title = f"{_text(party.group(1)) + ': ' if party else ''}{subject}"
        items.append(Item("cerc", title, urllib.parse.urljoin(base, link.group(1).strip()), _date(_text(cells[3])),
                          f"Petition No. {petition}" if petition else None))
    return items


def cerc(client) -> list[Item]:
    return parse_cerc(client.get(CERC_URL).decode("utf-8", "ignore"))


# --- UPERC ------------------------------------------------------------------------------------
UPERC_URL = "https://www.uperc.org/Order_Users.aspx"
UPERC_LINK = re.compile(r"<a\s+href=['\"]?(App_File/[^'\"\s>]+\.pdf)['\"]?[^>]*>(.*?)</a>", re.S | re.I)


def parse_uperc(page: str, base: str = UPERC_URL) -> list[Item]:
    items, seen = [], set()
    for href, label in UPERC_LINK.findall(page):
        text = _text(label)
        m = re.search(r"Order dated\s+([\d/.\-]+)", text, re.I)
        if not m:
            continue
        url = urllib.parse.urljoin(base, href)
        if url in seen:
            continue
        seen.add(url)
        pet = re.search(r"(\d{3,5}\s+of\s+\d{4})", text)
        subject = re.sub(r"^Order dated\s+[\d/.\-]+\s+for\s+(Petition\s+(Number|No\.?)\s*)?-?\s*", "", text, flags=re.I)
        items.append(Item("uperc", subject, url, _date(m.group(1)), f"Petition No. {pet.group(1)}" if pet else None))
    return items


def uperc(client) -> list[Item]:
    return parse_uperc(client.get(UPERC_URL).decode("utf-8", "ignore"))


# --- RERC -------------------------------------------------------------------------------------
RERC_URL = "https://rerc.rajasthan.gov.in/rerc-user-files/office-orders"


def parse_rerc(page: str) -> tuple[dict, list[Item]]:
    fields = {k: htmllib.unescape(v) for k, v in
              re.findall(r'<input type="hidden" name="(__[A-Z]+)" id="__[A-Z]+" value="([^"]*)"', page)}
    items = []
    for row in re.findall(r'<tr class="tabrow(?:alt)?">(.*?)</tr>', page, re.S):  # rows alternate classes
        cells = _cells(row)
        target = re.search(r"__doPostBack\(&#39;([^&]+LinkButton[12])&#39;", row)
        if len(cells) < 5 or not target:
            continue
        petition, party, subject, date = (_text(c) for c in cells[1:5])
        key = f"rerc:{petition}:{date}:{subject[:60]}"
        items.append(Item("rerc", f"{party}: {subject}" if party else subject, RERC_URL, _date(date),
                          f"Petition No. {petition}" if petition else None, key=key,
                          fetch=_rerc_fetch(target.group(1))))
    return fields, items


def _rerc_fetch(target: str):
    def fetch(client):
        # Each download replays the postback against a fresh copy of the page (view state changes).
        fields, _ = parse_rerc(client.get(RERC_URL).decode("utf-8", "ignore"))
        return client.post(RERC_URL, {**fields, "__EVENTTARGET": target, "__EVENTARGUMENT": ""})
    return fetch


def rerc(client) -> list[Item]:
    _, items = parse_rerc(client.get(RERC_URL).decode("utf-8", "ignore"))
    return items


RERC_REGS_URL = "https://rerc.rajasthan.gov.in/rerc-user-files/regulations"


def parse_rerc_regulations(page: str) -> tuple[dict, list[Item]]:
    """RERC's regulations list: S.No, notification no., date, title; PDF via the same postback."""
    fields = {k: htmllib.unescape(v) for k, v in
              re.findall(r'<input type="hidden" name="(__[A-Z]+)" id="__[A-Z]+" value="([^"]*)"', page)}
    items = []
    for row in re.findall(r'<tr class="tabrow(?:alt)?">(.*?)</tr>', page, re.S):
        cells = _cells(row)
        target = re.search(r"__doPostBack\(&#39;([^&]+LinkButton[12])&#39;", row)
        if len(cells) < 5 or not target:
            continue
        notification, date, title = (_text(c) for c in cells[1:4])
        kind = "amendment" if re.search(r"\bamendment\b", title, re.I) else "regulation"
        items.append(Item("rerc", title, RERC_REGS_URL, _date(date), None, doc_type=kind,
                          key=f"rerc-reg:{notification}:{date}", fetch=_rerc_regs_fetch(target.group(1))))
    return fields, items


def _rerc_regs_fetch(target: str):
    def fetch(client):
        fields, _ = parse_rerc_regulations(client.get(RERC_REGS_URL).decode("utf-8", "ignore"))
        return client.post(RERC_REGS_URL, {**fields, "__EVENTTARGET": target, "__EVENTARGUMENT": ""})
    return fetch


def rerc_regulations(client) -> list[Item]:
    _, items = parse_rerc_regulations(client.get(RERC_REGS_URL).decode("utf-8", "ignore"))
    return items


# --- MERC -------------------------------------------------------------------------------------
MERC_URL = "https://merc.gov.in/wp-admin/admin-ajax.php?action=getpostsfororderdatatables"


def parse_merc(raw: str) -> list[Item]:
    data = json.loads(raw)
    rows = data.get("data", data) if isinstance(data, dict) else data
    items = []
    for r in rows:
        raw_att = r.get("attachment") or []
        raw_att = raw_att if isinstance(raw_att, list) else [raw_att]
        atts = [a if isinstance(a, dict) else {"name": "", "url": str(a)} for a in raw_att]
        pdfs = [a for a in atts if str(a.get("url", "")).lower().endswith(".pdf")]
        if not pdfs:
            continue
        pdf = next((a for a in pdfs if "order" in a.get("name", "").lower()), pdfs[0])
        ts = str(r.get("timestamp", ""))
        date = f"{ts[:4]}-{ts[4:6]}-{ts[6:8]}" if re.fullmatch(r"\d{8}", ts) else _date(r.get("order_date", ""))
        case = (r.get("case_no") or "").strip()
        items.append(Item("merc", _text(r.get("order_desc", ""))[:300], pdf["url"], date,
                          f"Case No. {case}" if case else None))
    return items


def merc(client) -> list[Item]:
    return parse_merc(client.get(MERC_URL).decode("utf-8", "ignore"))


# --- GERC -------------------------------------------------------------------------------------
GERC_PAGES = ["https://gercin.org/orders/orders_petition/judgement_orders",
              "https://gercin.org/orders/orders_renewable_energy"]


def parse_gerc(page: str) -> list[Item]:
    items = []
    for row in re.findall(r"<tr>(.*?)</tr>", page, re.S):
        cell = dict((label, _text(v)) for label, v in re.findall(r'data-label="([^"]+)"[^>]*>(.*?)</td>', row, re.S))
        link = re.search(r'href="(https://gercin\.org/viewdocument/[^"]+)"', row)
        if not link or "Order Date" not in cell:
            continue
        petition = cell.get("Petition No", "")
        party = " v. ".join(x for x in (cell.get("Petitioner"), cell.get("Respondent")) if x)
        subject = cell.get("Download Matter", "")
        items.append(Item("gerc", f"{party}: {subject}" if party else subject, link.group(1), _date(cell["Order Date"]),
                          _case(petition)))
    return items


def _case(petition: str) -> str | None:
    """'2695/2026' -> 'Petition No. 2695/2026'; 'IA No. 85/2026 in Petition No. 2749/2026' stays as is."""
    if not petition:
        return None
    return petition if re.match(r"[A-Za-z]", petition) else f"Petition No. {petition}"


def gerc(client, max_pages: int = 5) -> list[Item]:
    items = []
    for base in GERC_PAGES:
        for page in range(1, max_pages + 1):
            got = parse_gerc(client.get(f"{base}?page={page}").decode("utf-8", "ignore"))
            items += got
            if not got:
                break
    return items


# --- KERC -------------------------------------------------------------------------------------
KERC_PAGES = ["https://kerc.karnataka.gov.in/42/miscellaneous-orders/en",
              "https://kerc.karnataka.gov.in/73/generic-tariff-orders/en",
              "https://kerc.karnataka.gov.in/96/tariff-order/en"]


def parse_kerc(page: str) -> list[Item]:
    items = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S | re.I):
        cells = _cells(row)
        link = re.search(r'href="([^"]+\.pdf)\s*"', row, re.I)
        if len(cells) < 3 or not link:
            continue
        title = _text(cells[-1])
        date = _date(" ".join(_text(c) for c in cells[:-1])) or _date(title)
        case = re.search(r"\b((?:OP|RP|IA|Petition)\s*(?:No\.?)?\s*\d+\s*(?:of|/)\s*\d{4})", title, re.I)
        items.append(Item("kerc", title, link.group(1).strip(), date, case.group(1) if case else None))
    return items


def kerc(client) -> list[Item]:
    items = []
    for url in KERC_PAGES:
        items += parse_kerc(client.get(url).decode("utf-8", "ignore"))
    return items


# --- Draft regulations and consultations --------------------------------------------------------
MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august",
                                      "september", "october", "november", "december"], 1)}


def _any_date(s: str) -> str | None:
    """'02.11.2026', '27th November, 2026' or '27 Nov 2026' -> ISO date."""
    d = _date(s)
    if d:
        return d
    m = re.search(r"(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3,9})\.?,?[\s-]+(\d{4}|\d{2}\b)", s or "")
    if m:
        month = next((n for name, n in MONTHS.items() if name.startswith(m.group(2).lower()[:3])), None)
        year = int(m.group(3)) + (2000 if len(m.group(3)) == 2 else 0)
        if month:
            return f"{year:04d}-{month:02d}-{int(m.group(1)):02d}"
    return None


CERC_DRAFTS_URL = "https://cercind.gov.in/Draft_reg.html"


def parse_cerc_drafts(page: str, base: str = CERC_DRAFTS_URL) -> list[Item]:
    """One row per draft: title, then numbered links (public notices, draft, memorandum, hearing).

    The main document is the newest draft text ('Supplementary Draft Notification' before 'Draft
    Amendment'); the comment deadline is the latest 'Last date' given; the hearing date is read
    from 'Public Hearing will be held on ...'."""
    items = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S | re.I):
        cells = _cells(row)
        if len(cells) < 2 or not re.match(r"\s*\d+\.\s*$", _text(cells[0])):
            continue
        body = cells[1]
        title = _text(re.split(r"<br\s*/?>|<a\s", body, maxsplit=1, flags=re.I)[0]).rstrip(" .-")
        title = re.sub(r"\s*\(Last date[^)]*\)\s*$", "", title, flags=re.I).strip(" .-")
        links = [(urllib.parse.urljoin(base, h.strip()), re.sub(r"^\d+\.\s*", "", _text(t)))
                 for h, t in re.findall(r'<a\s+href="([^"]+)"[^>]*>(.*?)</a>', body, re.S | re.I)]
        pdfs = [(u, t) for u, t in links if u.lower().endswith(".pdf")]
        if not pdfs:
            continue
        main = next((p for p in pdfs if re.search(r"draft (amendment|notification|regulation)", p[1], re.I)), None) \
            or next((p for p in pdfs if re.search(r"\b(order|draft)\b", p[1], re.I)), pdfs[0])
        text = _text(body)
        deadlines = [d for d in (_any_date(m) for m in re.findall(
            r"Last date[^:)]*?[:\-–]+\s*([^)]{6,30})", text, re.I)) if d]
        hearing = re.search(r"Public Hearing will be held on\s+([\d./-]{8,10})", text, re.I)
        kind_title = title if title.lower().startswith("draft") else f"Proposal: {title}"
        deadline = max(deadlines) if deadlines else None
        heard = _date(hearing.group(1)) if hearing else None
        if heard and deadline and heard < deadline:
            heard = None  # a hearing before the latest deadline belongs to an earlier round of comments
        items.append(Item(
            "cerc", kind_title[:300], main[0], None, None, doc_type="draft",
            key=f"cerc-draft:{main[0]}",
            extra={"comment_deadline": deadline, "hearing_date": heard,
                   "related": [{"label": t, "url": u} for u, t in pdfs if u != main[0]][:8]}))
    return items


def cerc_drafts(client) -> list[Item]:
    return parse_cerc_drafts(client.get(CERC_DRAFTS_URL).decode("utf-8", "ignore"))


GERC_DRAFTS_URL = "https://gercin.org/regulations/draft_regulations"


def parse_gerc_drafts(page: str) -> list[Item]:
    """Rows of draft regulations; an 'Explanatory Memorandum' or 'Consultation Paper' row belongs
    to the draft above it. GERC's listing gives no comment deadline."""
    items: list[Item] = []
    for row in re.findall(r"<tr>(.*?)</tr>", page, re.S):
        cell = dict((label, _text(v)) for label, v in re.findall(r'data-label="([^"]+)"[^>]*>(.*?)</td>', row, re.S))
        link = re.search(r'href="(https://gercin\.org/viewdocument/[^"]+)"', row)
        title = cell.get("Regulations", "")
        if not link or not title:
            continue
        if re.match(r"(explanatory memorandum|consultation paper)", title, re.I) and items:
            items[-1].extra["related"].append({"label": title, "url": link.group(1)})
            continue
        if not re.search(r"\bdraft\b", title, re.I):
            continue  # final regulations also appear here briefly; the regulations adapter covers them
        items.append(Item("gerc", title[:300], link.group(1), _date(cell.get("Date", "")), None, doc_type="draft",
                          key=f"gerc-draft:{link.group(1)}", extra={"related": []}))
    return items


def gerc_drafts(client) -> list[Item]:
    return parse_gerc_drafts(client.get(GERC_DRAFTS_URL).decode("utf-8", "ignore"))


KERC_DRAFTS_URL = "https://kerc.karnataka.gov.in/28/draft-regulations/en"


def parse_kerc_drafts(page: str) -> list[Item]:
    """Columns: Sl No., Date of issue, Description (linked), Last date for suggestions."""
    items = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S | re.I):
        cells = _cells(row)
        link = re.search(r'href="([^"]+\.pdf)\s*"', row, re.I)
        if len(cells) < 3 or not link or not _date(_text(cells[1])):
            continue
        title = re.sub(r"^Drat\b", "Draft", _text(cells[2]))
        deadline = _date(_text(cells[3])) if len(cells) > 3 else None
        items.append(Item("kerc", title[:300], link.group(1).strip(), _date(_text(cells[1])), None,
                          doc_type="draft", key=f"kerc-draft:{link.group(1).strip()}",
                          extra={"comment_deadline": deadline}))
    return items


def kerc_drafts(client) -> list[Item]:
    return parse_kerc_drafts(client.get(KERC_DRAFTS_URL).decode("utf-8", "ignore"))


# --- TNERC ------------------------------------------------------------------------------------
TNERC_ORDERS_URL = "https://tnerc.tn.gov.in/CaseOrders.aspx"
TNERC_DRAFTS_URL = "https://tnerc.tn.gov.in/ViewDR.aspx"


def parse_tnerc(page: str, base: str = TNERC_ORDERS_URL) -> list[Item]:
    """Case orders: Sl No., Order No., Petitioner, Respondent, Description (linked), Order Date."""
    items = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S | re.I):
        cells = _cells(row)
        link = re.search(r"href='([^']+\.pdf)'|href=\"([^\"]+\.pdf)\"", row, re.I)
        if len(cells) < 6 or not link:
            continue
        case, petitioner, respondent, desc, date = (_text(c) for c in cells[1:6])
        party = " v. ".join(x for x in (petitioner, respondent) if x)
        url = urllib.parse.urljoin(base, (link.group(1) or link.group(2)).strip()).replace(" ", "%20")
        items.append(Item("tnerc", f"{party}: {desc}" if party else desc, url, _date(date), case or None))
    return items


def tnerc(client) -> list[Item]:
    return parse_tnerc(client.get(TNERC_ORDERS_URL).decode("utf-8", "ignore"))


def parse_tnerc_drafts(page: str, base: str = TNERC_DRAFTS_URL) -> list[Item]:
    """Draft regulations: Sl No., No., Date, Description, English (linked), Tamil, Last Date.
    The English link is TNERC's public notice with the draft attached."""
    items = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S | re.I):
        cells = _cells(row)
        link = re.search(r"href='([^']+\.pdf)'|href=\"([^\"]+\.pdf)\"", row, re.I)
        if len(cells) < 5 or not link or not _date(_text(cells[2])):
            continue
        desc = _text(cells[3])
        title = re.sub(r"\s*\((?:Comments|Last Date|Time extended)[^)]*\)\s*\)?\s*$", "", desc, flags=re.I).strip(" .")
        title = re.sub(r"^(Draft Notification of|Draft\s*-)\s*", "Draft ", title, flags=re.I)
        if not title.lower().startswith("draft"):
            title = "Draft " + title
        deadline = _any_date(_text(cells[-1])) or _any_date(desc.rsplit("before", 1)[-1])
        url = urllib.parse.urljoin(base, (link.group(1) or link.group(2)).strip())
        items.append(Item("tnerc", title[:300], url, _date(_text(cells[2])), None, doc_type="draft",
                          key=f"tnerc-draft:{url}", extra={"comment_deadline": deadline}))
    return items


def tnerc_drafts(client) -> list[Item]:
    return parse_tnerc_drafts(client.get(TNERC_DRAFTS_URL).decode("utf-8", "ignore"))


# --- Commissions whose order list is a plain table: one row per order, with a date and a PDF link ----------
# Listing pages, as found in December 2026 (the page fetched for each is in TABLE_SITES below).

MDY = re.compile(r"([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(\d{4})")      # 'December 8, 2026'
CASE = re.compile(r"\b((?:Review\s+)?(?:Petition|Pt\.?|O\.?\s?P\.?|Case(?:\s*\([A-Z]\))?|Misc(?:ellaneous)?\.?\s+Petition|"
                  r"I\.?A\.?|OA|APR\(R\)|Appeal)\s*(?:No\.?)?\s*[-–]?\s*\d+\s*(?:of|/|[-–])\s*\d{2,4}(?:\s*[-–]\s*\d{2})?)", re.I)


def _date_any(s: str) -> str | None:
    d = _any_date(s)
    if d:
        return d
    m = MDY.search(s or "")
    if m:
        month = next((n for name, n in MONTHS.items() if name.startswith(m.group(1).lower()[:3])), None)
        if month and 1 <= int(m.group(2)) <= 31:
            return f"{int(m.group(3)):04d}-{month:02d}-{int(m.group(2)):02d}"
    return None


def _only_date(text: str) -> str | None:
    """The date when a cell holds nothing but a date ('27/11/2026', 'Tuesday, December 8, 2026')."""
    t = re.sub(r"^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s*", "", text.strip(), flags=re.I)
    t = re.sub(r"^(?:Dated?:?\s*|Order\s+dated\s*)", "", t, flags=re.I).strip(" .")
    if not t or len(t) > 30:
        return None
    return _date_any(t)


def parse_table(page: str, base: str, commission: str, min_year: int = 2000) -> list[Item]:
    """A row with a PDF link and a cell that is just a date is an order. The title is the longest cell; the case
    number is the first 'Petition No. 31/2026', 'O.P. No. 16 of 2026', 'Case No. 10 of 2026'... in the row.
    A row whose date is only inside a sentence ('order dated 07.04.2026') is left undated, never guessed."""
    items, seen = [], set()
    page = re.sub(r"<!--.*?-->", "", page, flags=re.S)
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S | re.I):
        link = re.search(r'href="([^"#]+\.pdf)"', row, re.I)
        if not link:
            continue
        cells = [_text(c) for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, re.S | re.I)]
        anchor_texts = [_text(a) for a in re.findall(r"<a[^>]*>(.*?)</a>", row, re.S | re.I)]
        dates = [d for d in (_only_date(c) for c in cells + anchor_texts) if d]
        date = dates[0] if dates else None
        if date and int(date[:4]) < min_year:
            date = None
        texts = [c for c in cells if c and not _only_date(c) and not re.fullmatch(r"[\d.\s]+|View|Download.*|\(\d+ ?KB\)", c, re.I)]
        title = max(texts, key=len) if texts else ""
        case = CASE.search(" ".join(cells))
        bare = next((c for c in cells if re.fullmatch(r"(?:[A-Z]{1,4}\s*)?\d{1,4}\s*/\s*\d{4}", c)), None)   # '217/2026', 'SMP 20/2026' 
        url = urllib.parse.urljoin(base, htmllib.unescape(link.group(1)).replace(" ", "%20"))
        if url in seen or not title:
            continue
        seen.add(url)
        items.append(Item(commission, title[:400], url, date,
                          (bare if bare[0].isalpha() else f"Petition No. {bare}") if bare
                          else (case.group(1).strip() if case else None)))
    return items


# commission: (listing pages, min date column year). Each page is listed on its own; drafts are not here.
TABLE_SITES = {
    "derc": ["https://www.derc.gov.in/commissions-proceedings-orders/other-than-142/final-order",
             "https://www.derc.gov.in/commissions-proceedings-orders/other-than-142/interim-order",
             "https://www.derc.gov.in/commissions-proceedings-orders/general-order"],
    "tgerc": ["https://tgerc.telangana.gov.in/commissionorders{year}.php"],
    "hperc": ["https://hperc.org/current-year-daily/"],
    "mserc": ["https://mserc.gov.in/otherorders.html", "https://mserc.gov.in/tarifforders.html"],
    "wberc": ["https://www.wberc.gov.in/other-order", "https://www.wberc.gov.in/tariff-related-order"],
    "pserc": ["https://pserc.punjab.gov.in/pages/Petitions{year}.html"],
    "jserc": ["https://jserc.org/commissionorders.aspx"],
    "mperc": ["https://mperc.in/petition?status=Disposed"],        # disposed petitions, with the final order
}


def table_site(code: str):
    def adapter(client) -> list[Item]:
        import datetime as dt
        out, errors = [], []
        for url in TABLE_SITES[code]:
            for u in ([url.format(year=dt.date.today().year), url.format(year=dt.date.today().year - 1)]
                      if "{year}" in url else [url]):
                try:
                    out += parse_table(client.get(u).decode("utf-8", "replace"), u, code)
                except Exception as e:      # last year's page may not exist yet in January, and so on
                    errors.append(f"{u}: {e}")
                if "{year}" in url and out:
                    break
        if not out and errors:
            raise RuntimeError("; ".join(errors))
        return out
    adapter.__name__ = code
    return adapter


# --- CSERC: each petition row carries its filing date; the order date sits beside the order link ---------------
CSERC_URL = "https://cserc.gov.in/Welcome/show_order_passed_in_petition_new"


def parse_cserc(page: str, base: str = CSERC_URL) -> list[Item]:
    """Each petition block has div.petition-number, div.party-name, td.subject-column and then its order links
    (a.order-link with div.order-date). The petition number and filing date are not the order's date."""
    page = re.sub(r"<script.*?</script>|<style.*?</style>", "", page, flags=re.S | re.I)
    items = []
    blocks = re.split(r'(?=<div class="petition-number")', page)[1:]
    for block in blocks:
        number = _text((re.search(r'class="petition-number"[^>]*>(.*?)</div>', block, re.S) or [None, ""])[1])
        party = _text((re.search(r'class="party-name"[^>]*>(.*?)</div>', block, re.S) or [None, ""])[1])
        subject = re.search(r'<td class="subject-column"[^>]*>(.*?)</td>', block, re.S | re.I)
        subject = re.sub(r"\s*Read More\s*$", "", _text(subject.group(1))) if subject else ""
        title = f"{party}: {subject}" if party and subject else (subject or party)
        for href, when in re.findall(r'href="([^"]+\.pdf)"[^>]*class="order-link".*?class="order-date"[^>]*>(.*?)</div>',
                                     block, re.S | re.I):
            items.append(Item("cserc", title[:400], urllib.parse.urljoin(base, href), _date(_text(when)),
                              f"Petition No. {number}" if number else None))
    return items


def cserc(client) -> list[Item]:
    return parse_cserc(client.get(CSERC_URL).decode("utf-8", "replace"))


# --- OERC: the list of final orders appears only after the date-range form is submitted (ASP.NET postback) -------
OERC_URL = "https://www.orierc.org/Final_Cases.aspx"


def parse_oerc(page: str, base: str = OERC_URL) -> list[Item]:
    """Rows: serial, case number (no/year), date of final order ('04-Aug-26'), proceedings, order link. Links are
    unquoted and use backslashes (href=http://www.orierc.org/ORDERS\\2024\\C-09-2024.PDF)."""
    items = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S | re.I):
        link = re.search(r"""href=["']?([^"'\s>]+\.pdf)""", row, re.I)
        cells = [_text(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S | re.I)]
        case = next((c for c in cells if re.fullmatch(r"\d{1,4}/\d{4}", c)), None)
        if not link or not case:
            continue
        date = next((d for d in (_only_date(c) for c in cells) if d), None)
        url = urllib.parse.urljoin(base, link.group(1).replace("\\", "/")).replace("http://", "https://", 1)
        items.append(Item("oerc", f"OERC order in Case No. {case}", url, date, f"Case No. {case}"))
    return items


def oerc(client) -> list[Item]:
    import datetime as dt
    page = client.get(OERC_URL).decode("utf-8", "replace")
    form = dict(re.findall(r'name="(__[A-Z]+)"[^>]*value="([^"]*)"', page))
    today = dt.date.today()
    # the boxes say mm/dd/yyyy but the site reads dd/mm/yyyy (checked Dec 2026: 08/14/2026 returns nothing)
    form.update({"ctl00$main_content$txt_FROM_DT": (today - dt.timedelta(days=120)).strftime("%d/%m/%Y"),
                 "ctl00$main_content$txt_TO_DT": today.strftime("%d/%m/%Y"), "ctl00$main_content$BtnSubmit": "Submit"})
    return parse_oerc(client.post(OERC_URL, form).decode("utf-8", "replace"))


# --- APERC: the site is a script app over a JSON feed (api/documents); Commission orders and tariff orders -------
APERC_API = "https://aperc.gov.in/api/documents"
APERC_SECTIONS = {"68": "order", "75": "order"}      # Orders > Commission Orders; Tariff Orders > Current year


def parse_aperc(raw: str) -> list[Item]:
    """The order date is od_date when the commission filled it in; otherwise it is left empty (the publishing date
    only decides whether the order is new, in extra['_published'], which is not written to the inbox)."""
    items = []
    for d in json.loads(raw).get("data", []):
        files = [f for f in d.get("files") or [] if (f.get("file_name") or "").lower().endswith(".pdf")]
        if not files:
            continue
        title = WS.sub(" ", d.get("title") or "").strip()
        case = CASE.search(title)
        url = files[0].get("external_url") or f"https://aperc.gov.in/upload/{files[0]['file_name']}"
        it = Item("aperc", title[:400], url, d.get("od_date") or None, case.group(1) if case else None,
                  key=f"aperc:{d['id']}")
        it.extra["_published"] = d.get("published_date")
        items.append(it)
    return items


def aperc(client) -> list[Item]:
    out = []
    for sub in APERC_SECTIONS:
        out += parse_aperc(client.get(f"{APERC_API}?submenu_id={sub}&page=1").decode("utf-8", "replace"))
    return out


# --- KSERC: erckerala.org is a script app; its orders come from the feed it calls itself (dev.erckerala.org/api) --
KSERC_API = "https://dev.erckerala.org/api/orders"


def parse_kserc(raw: str) -> list[Item]:
    items = []
    data = json.loads(raw)
    for d in data.get("data", []) if isinstance(data, dict) else data:
        url = d.get("file") or ""
        if not url.lower().endswith(".pdf"):
            continue
        title = WS.sub(" ", d.get("order") or "").strip()
        number = (d.get("order_no") or "").strip()
        items.append(Item("kserc", title[:400] or f"KSERC order {number}", url, _date(d.get("order_date") or ""),
                          f"OP No. {number}" if re.fullmatch(r"\d{1,4}/\d{4}", number) else (number or None),
                          key=f"kserc:{d.get('id')}"))
    return items


def kserc(client) -> list[Item]:
    return parse_kserc(client.get(KSERC_API).decode("utf-8", "replace"))


# --- Commissions whose order lists carry no dates (TERC, NERC, both JERCs) -------------------------------------
# These are "watched": the first run records what is already listed and fetches nothing; later runs fetch only orders
# that appear after that, with no order date (never guessed). See download.run (UNDATED).

def parse_links(page: str, base: str, commission: str, keep: str = r"\border\b", drop: str = r"\bdaily order\b") -> list[Item]:
    """Every PDF link whose text names an order ('Final Order No. 21 of 2026 (...)', 'Tariff Order for FY 2026-27')."""
    page = re.sub(r"<script.*?</script>|<style.*?</style>|<!--.*?-->", "", page, flags=re.S | re.I)
    items, seen = [], set()
    for href, inner in re.findall(r'<a[^>]+href="([^"]+\.pdf)"[^>]*>(.*?)</a>', page, re.S | re.I):
        title = _text(inner)
        if not re.search(keep, title, re.I) or re.search(drop, title, re.I) or len(title) < 8:
            continue
        url = urllib.parse.urljoin(base, htmllib.unescape(href).replace(" ", "%20"))
        if url in seen:
            continue
        seen.add(url)
        case = CASE.search(title) or re.search(r"(?:Final\s+)?Order\s+No\.?\s*\d+\s+of\s+\d{4}", title, re.I)
        items.append(Item(commission, title[:400], url, _only_date(title), case.group(0).strip() if case else None))
    return items


UNDATED_SITES = {   # commission: listing pages; ("table", url) uses the table reader, otherwise order links
    "terc": ["https://terc.tripura.gov.in/"],
    "nerc": ["http://www.nerc.org.in/tariff-order/retail-tariff.html", "http://www.nerc.org.in/tariff-order/generation-tariff.html",
             "http://www.nerc.org.in/tariff-order/true-ups.html"],          # the site does not answer on https
    "jercuts": [("table", "https://jercuts.gov.in/interim-order/")],
    "jercmm": ["https://jerc.mizoram.gov.in/page/orders", "https://jerc.mizoram.gov.in/page/tariff-orders"],
}


def undated_site(code: str):
    def adapter(client) -> list[Item]:
        out = []
        for entry in UNDATED_SITES[code]:
            mode, url = entry if isinstance(entry, tuple) else ("links", entry)
            page = client.get(url).decode("utf-8", "replace")
            out += parse_table(page, url, code) if mode == "table" else parse_links(page, url, code)
        return out
    adapter.__name__ = code
    return adapter


# --- UERC: a page per year; each order is a heading with its date, the matter, the parties and a PDF link ---------
UERC_PAGES = ["https://uerc.uk.gov.in/miscellaneous-orders-{year}/"]


def parse_uerc(page: str, base: str = "https://uerc.uk.gov.in/") -> list[Item]:
    page = re.sub(r"<script.*?</script>|<style.*?</style>|<!--.*?-->", "", page, flags=re.S | re.I)
    body = page[page.find('id="wpb-content-root"'):] if 'id="wpb-content-root"' in page else page
    items = []
    for block in re.split(r"<h2[^>]*>", body)[1:]:
        head, _, rest = block.partition("</h2>")
        date = _only_date(_text(head))
        link = re.search(r'href="([^"]+\.pdf)"', rest, re.I)
        if not link:
            continue
        rest = rest.split("<hr")[0]
        paras = [_text(p) for p in re.findall(r"<p[^>]*>(.*?)</p>", rest, re.S | re.I)]
        matter = next((p for p in paras if len(p) > 25 and not p.lower().startswith("in the matter of")), "")
        party = re.search(r"In the Matter of:\s*(.*?)(?:,|\s*…|\s*\.{3})", " ".join(paras[2:]) if len(paras) > 2 else "", re.I)
        title = (f"{party.group(1).strip()}: {matter}" if party and party.group(1).strip() else matter) or "UERC order"
        case = CASE.search(" ".join(paras))
        items.append(Item("uerc", title[:400], urllib.parse.urljoin(base, link.group(1)), date,
                          case.group(1).strip() if case else None))
    return items


def uerc(client) -> list[Item]:
    import datetime as dt
    out = []
    for url in UERC_PAGES:
        for year in (dt.date.today().year, dt.date.today().year - 1):
            try:
                out += parse_uerc(client.get(url.format(year=year)).decode("utf-8", "replace"))
            except Exception:
                if year == dt.date.today().year - 1:
                    raise
    return out
