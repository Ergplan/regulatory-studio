"""Downloader parsers, tested on extracts of each commission's listing page (saved Nov 2026)."""

import json
from pathlib import Path

from regstudio.download import sites
from regstudio.download.inbox import Item, Seen, write_item

L = Path(__file__).parent / "fixtures" / "listings"


def read(name):
    return (L / name).read_text(encoding="utf-8")


def test_cerc():
    items = sites.parse_cerc(read("cerc.html"))
    assert items and all(i.source_url.startswith("https://cercind.gov.in/") and i.source_url.endswith(".pdf") for i in items)
    assert all(i.doc_date and i.case_number.startswith("Petition No.") for i in items)


def test_uperc():
    items = sites.parse_uperc(read("uperc.html"))
    assert items and all(i.source_url.startswith("https://www.uperc.org/App_File/") for i in items)
    assert all(i.doc_date and len(i.doc_date) == 10 for i in items)


def test_rerc_uses_postback_with_unique_keys():
    fields, items = sites.parse_rerc(read("rerc.html"))
    assert "__VIEWSTATE" in fields and len(items) == 3
    assert items[0].case_number == "Petition No. 2416/2026" and items[0].doc_date == "2026-11-04"
    assert len({i.key for i in items}) == 3 and all(i.key.startswith("rerc:") for i in items)


def test_merc():
    items = sites.parse_merc(read("merc.json"))
    assert len(items) == 3 and all(i.source_url.endswith(".pdf") and i.case_number.startswith("Case No.") for i in items)
    assert items[0].doc_date == "2026-11-06"


def test_gerc():
    items = sites.parse_gerc(read("gerc.html"))
    assert items and all("/viewdocument/" in i.source_url and i.doc_date for i in items)


def test_kerc():
    items = sites.parse_kerc(read("kerc.html"))
    assert items and all(i.source_url.endswith(".pdf") for i in items)


def test_dates_and_inbox_contract(env):
    from regstudio import intake
    assert sites._date("04.11.2026") == sites._date("04/11/26") == sites._date("04-11-2026") == "2026-11-04"
    assert sites._date("not a date") is None
    item = Item("cerc", "Sample title", "https://example.invalid/x.pdf", "2026-11-04", "Petition No. 1/MP/2026")
    data = b"%PDF-1.4 sample"
    path, sha = write_item(item, data)
    meta = json.loads(Path(path).with_suffix(".json").read_text())
    assert meta["sha256"] == sha and meta["commission"] == "cerc" and meta["doc_date"] == "2026-11-04"
    report = intake.check()
    assert {"file": str(Path(path).relative_to(intake.config.INBOX)), "problem": "file is not a PDF (check for an HTML error page saved as .pdf)"} not in report["problems"]
    seen = Seen(); seen.add(item.key, sha); seen.save()
    assert Seen().has(item.key)


def test_robots_longest_match():
    from regstudio.download.http import robots_allows, robots_rules
    wp = robots_rules("User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n")
    assert robots_allows(wp, "/wp-admin/admin-ajax.php?action=x")
    assert not robots_allows(wp, "/wp-admin/options.php")
    assert robots_allows(wp, "/orders/")
    assert not robots_allows(robots_rules("User-agent: *\nDisallow: /\n"), "/anything")
    assert robots_allows(robots_rules(""), "/x")
    own = robots_rules("User-agent: *\nDisallow: /\n\nUser-agent: RegulatoryStudio\nAllow: /\n")
    assert robots_allows(own, "/orders")


def test_run_reports_layout_changes(env, monkeypatch):
    import regstudio.download as dl
    ok = [Item("cerc", "A", "https://example.invalid/a.pdf", "2026-11-04", "P1", fetch=lambda c: b"%PDF-1.4 a"),
          Item("cerc", "B", "https://example.invalid/b.pdf", None, "P2")]
    monkeypatch.setattr(dl, "ADAPTERS", {"cerc": lambda c: ok, "kerc": lambda c: []})
    monkeypatch.setattr(dl, "Client", lambda: None)
    out = dl.run(since=__import__("datetime").date(2026, 11, 1))
    assert out["cerc"]["downloaded"] == 1 and out["cerc"]["newest"] == "2026-11-04"
    assert "no date" in out["cerc"]["warnings"][0]
    assert "layout may have changed" in out["kerc"]["warnings"][0]
    assert dl.run(since=__import__("datetime").date(2026, 11, 1))["cerc"]["new"] == 0  # remembered


def test_status_shows_last_download(env, monkeypatch):
    import regstudio.download as dl
    from regstudio import cli, db
    db.init()
    monkeypatch.setattr(dl, "ADAPTERS", {"kerc": lambda c: []})
    monkeypatch.setattr(dl, "Client", lambda: None)
    cli.main(["download"])
    last = cli.status()["last_download"]
    assert last["at"] and "layout may have changed" in last["kerc"]["problems"][0]


def test_fetch_one_writes_inbox_contract(env):
    import json as _j
    from regstudio import intake
    from regstudio.download import fetch_one

    class Fake:
        def get(self, url):
            return b"%PDF-1.4 regulation"
    out = fetch_one("https://example.invalid/geoa-2025.pdf", "rerc", "regulation", "2025-03-10",
                    "RERC (Terms and Conditions for Green Energy Open Access) Regulations, 2025", client=Fake())
    meta = _j.loads(Path(out["saved"]).with_suffix(".json").read_text())
    assert meta["doc_type"] == "regulation" and meta["doc_date"] == "2025-03-10"
    assert not [p for p in intake.check()["problems"] if "geoa" in p["file"].lower()]

    class Html:
        def get(self, url):
            return b"<html>error</html>"
    import pytest as _p
    with _p.raises(SystemExit):
        fetch_one("https://example.invalid/x.pdf", "aptel", "judgment", client=Html())


def test_rerc_alternate_rows_and_regulations():
    _, orders = sites.parse_rerc(read("rerc.html"))
    assert len(orders) == 3  # rows alternate between "tabrow" and "tabrowalt"
    fields, regs = sites.parse_rerc_regulations(read("rerc_regulations.html"))
    assert "__VIEWSTATE" in fields
    geoa = next(i for i in regs if "Green Energy Open Access" in i.title)
    assert geoa.doc_date == "2025-07-17" and geoa.doc_type == "regulation" and geoa.key == "rerc-reg:158:17/07/2025"
    amend = next(i for i in regs if "Amendment" in i.title)
    assert amend.doc_type == "amendment"


def test_fetch_saved_pdf_needs_its_source(env, tmp_path):
    import pytest as _p
    from regstudio.download import fetch_one
    pdf = tmp_path / "merc-order.pdf"
    pdf.write_bytes(b"%PDF-1.4 merc")
    with _p.raises(SystemExit):
        fetch_one(str(pdf), "merc", "order", "2026-11-06")
    out = fetch_one(str(pdf), "merc", "order", "2026-11-06", case="Case No. 101 of 2026",
                    source="https://merc.gov.in/wp-content/uploads/2026/11/Order-101.pdf")
    assert json.loads(Path(out["saved"]).with_suffix(".json").read_text())["source_url"].startswith("https://merc.gov.in/")


def test_draft_listings():
    cerc = sites.parse_cerc_drafts(read("cerc_drafts_fixture.html"))
    iegc = next(i for i in cerc if "Grid Code" in i.title)
    assert iegc.doc_type == "draft" and iegc.source_url.endswith("DR_IEGC-2ndAmnd.pdf")
    assert iegc.extra["comment_deadline"] == "2026-11-02" and iegc.extra["hearing_date"] == "2026-11-04"
    sharing = next(i for i in cerc if "Sharing" in i.title)
    assert sharing.source_url.endswith("Supplementary-Draft-Notification2026.pdf")
    assert sharing.extra["comment_deadline"] == "2026-11-27"  # "27th November, 2026", the latest date given
    assert sharing.extra["hearing_date"] is None  # the 28.09.2026 hearing was for the first round
    assert any(r["label"].startswith("Public Notice") for r in sharing.extra["related"])
    gerc = sites.parse_gerc_drafts(read("gerc_drafts_fixture.html"))
    assert gerc[0].doc_date == "2026-10-17" and gerc[0].extra["related"][0]["label"].startswith("Explanatory")
    assert all(i.title.lower().startswith("draft") for i in gerc)
    kerc = sites.parse_kerc_drafts(read("kerc_drafts_fixture.html"))
    assert kerc[0].title.startswith("Draft KERC Procurement") and kerc[0].extra["comment_deadline"] == "2026-11-11"
    assert sites._any_date("27th November, 2026") == "2026-11-27"


def test_drafts_count_while_their_deadline_is_ahead(env, monkeypatch):
    import datetime as _dt
    import regstudio.download as dl
    old = Item("cerc", "Draft X", "https://example.invalid/x.pdf", None, doc_type="draft",
               extra={"comment_deadline": "2026-11-27"}, fetch=lambda c: b"%PDF-1.4 x")
    stale = Item("cerc", "Draft Y", "https://example.invalid/y.pdf", None, doc_type="draft",
                 extra={"comment_deadline": "2026-06-26"})
    monkeypatch.setattr(dl, "ADAPTERS", {"cerc-drafts": lambda c: [old, stale]})
    monkeypatch.setattr(dl, "Client", lambda: None)
    out = dl.run(since=_dt.date(2026, 10, 29))["cerc-drafts"]
    assert out["downloaded"] == 1 and out["listed"] == 1
    meta = json.loads(next((config_inbox() / "cerc").rglob("*.json")).read_text())
    assert meta["doc_type"] == "draft" and meta["comment_deadline"] == "2026-11-27"


def config_inbox():
    from regstudio import config
    return config.INBOX


def test_tnerc_orders_and_drafts():
    orders = sites.parse_tnerc(read("tnerc_orders_fixture.html"))
    assert orders[1].case_number == "M.P.No.21 of 2026" and orders[1].doc_date == "2026-10-22"
    assert orders[1].title.startswith("CE/PPP, TNPDCL: To procure 600 MW") and "%20" in orders[1].source_url
    drafts = sites.parse_tnerc_drafts(read("tnerc_drafts_fixture.html"))
    assert len(drafts) == 4 and all(d.doc_type == "draft" for d in drafts)
    assert drafts[0].extra["comment_deadline"] == "2026-11-16" and drafts[0].doc_date == "2026-06-03"
    assert drafts[0].title == "Draft TNERC(Recovery of Expenses and Charges by Licensees and System Operator) Regulations, 2026"
    assert drafts[-1].title.startswith("Draft Tamil Nadu Electricity Regulatory Commission State Load Dispatch")


# --- the shared table reader and CSERC (pages saved Dec 2026) ------------------------------------------------
import pytest

TABLES = [  # file, commission, base, the first row as it appears on the page
    ("derc_final.html", "derc", "https://www.derc.gov.in/x", ("2026-11-27", "Petition No. 31/2026")),
    ("tgerc.html", "tgerc", "https://tgerc.telangana.gov.in/commissionorders2026.php", ("2026-11-18", "O. P. No. 16 of 2026")),
    ("hperc.html", "hperc", "https://hperc.org/x", ("2026-12-04", "Petition No. 217/2026")),
    ("mserc.html", "mserc", "https://mserc.gov.in/otherorders.html", ("2026-11-06", "Case No. 10 of 2026")),
    ("wberc.html", "wberc", "https://www.wberc.gov.in/x", ("2026-12-08", "OA–552/25–26")),
    ("wberc_t.html", "wberc", "https://www.wberc.gov.in/x", ("2026-12-08", "APR(R) – 54 /26 – 27")),
    ("pserc26.html", "pserc", "https://pserc.punjab.gov.in/pages/Petitions2026.html", ("2026-04-22", "Review Petition No. 01 of 2026")),
    ("jserc_o.html", "jserc", "https://jserc.org/commissionorders.aspx", ("2026-11-17", "Miscellaneous Petition No. 03 of 2026")),
]


@pytest.mark.parametrize("name,code,base,first", TABLES)
def test_table_sites(name, code, base, first):
    items = sites.parse_table(read(name), base, code)
    assert len(items) >= 3 and all(i.commission == code and i.source_url.startswith("http") and i.source_url.endswith(".pdf")
                                   for i in items)
    assert (items[0].doc_date, items[0].case_number) == first
    assert all(i.title and len(i.title) > 15 for i in items)


def test_table_reader_never_takes_a_date_from_inside_a_sentence():
    page = ('<table><tr><td>Petition No. 5/2026</td><td>Review of the order dated 07.04.2026 in Case 3</td>'
            '<td><a href="/a.pdf">Download</a></td></tr></table>')
    (item,) = sites.parse_table(page, "https://x.gov.in/", "derc")
    assert item.doc_date is None and item.case_number == "Petition No. 5/2026"


def test_cserc_uses_the_order_date_not_the_filing_date():
    items = sites.parse_cserc(read("cserc.html"))
    assert items and all(i.source_url.startswith("https://cserc.gov.in/upload/order/") for i in items)
    assert all(i.case_number and i.case_number.startswith("Petition No.") for i in items)
    first = items[0]
    assert first.doc_date == "2026-03-25" and first.case_number == "Petition No. 01/2026"   # filed 02-01-2026


def test_every_commission_is_accepted_by_the_inbox():
    import jsonschema
    from regstudio import config
    schema = json.loads((Path(__file__).parents[1] / "schemas" / "inbox_metadata.schema.json").read_text())
    assert set(schema["properties"]["commission"]["enum"]) == set(config.COMMISSIONS)
    from regstudio.download import ADAPTERS
    assert {a.split("-")[0] for a in ADAPTERS} <= set(config.COMMISSIONS)


def test_mperc_takes_the_petition_number_and_final_order_date():
    items = sites.parse_table(read("mperc.html"), "https://mperc.in/petition?status=Disposed", "mperc")
    assert [i.case_number for i in items] == ["SMP 20/2026", "Petition No. 1/2026", "Petition No. 2/2026"]
    assert all(i.doc_date for i in items) and items[1].doc_date == "2026-06-03"
    assert all("petition_order_document" in i.source_url for i in items)


def test_oerc_reads_unquoted_backslash_links_and_two_digit_years():
    items = sites.parse_oerc(read("oerc.html"))
    assert items and all(i.source_url.startswith("https://www.orierc.org/ORDERS/") and "\\" not in i.source_url for i in items)
    assert items[0].case_number == "Case No. 09/2024" and items[0].doc_date == "2026-08-04"


def test_aperc_keeps_order_date_empty_when_the_feed_has_none():
    items = sites.parse_aperc(read("aperc.json"))
    assert items and all(i.source_url.startswith("https://aperc.gov.in/upload/") or i.source_url.startswith("http") for i in items)
    assert any(i.doc_date is None and i.extra["_published"] for i in items)    # never filled from the publishing date


def test_aperc_listing_date_is_not_written_to_the_inbox(env):
    from regstudio import config
    it = sites.parse_aperc(read("aperc.json"))[0]
    path, _ = write_item(it, b"%PDF-1.4 test")
    meta = json.loads(next(config.INBOX.rglob("*.json")).read_text())
    assert "_published" not in meta


def test_kserc_feed():
    items = sites.parse_kserc(read("kserc.json"))
    assert items and all(i.doc_date and i.source_url.endswith(".pdf") for i in items)
    assert items[0].doc_date == "2026-12-04" and items[0].case_number == "OP No. 27/2024"


def test_undated_lists_are_watched_from_the_first_look(env, monkeypatch):
    """TERC, NERC and the JERCs list orders without dates: the first run records what is there and fetches nothing;
    a later run fetches only what was added, with no date filled in."""
    from regstudio import download
    page = ['<a href="/a.pdf">Final Order No. 20 of 2026 (TSECL vrs. Sai)</a><a href="/d.pdf">Daily Order No. 8 of 2026</a>']
    monkeypatch.setattr(download.sites, "UNDATED_SITES", {"terc": ["https://terc.example/"]})
    monkeypatch.setitem(download.ADAPTERS, "terc", download.sites.undated_site("terc"))
    monkeypatch.setattr(download, "UNDATED", {"terc"})

    fetched = []

    class FakeClient:
        def get(self, url):
            if url.endswith(".pdf"):
                fetched.append(url)
                return b"%PDF-1.4 x"
            return page[0].encode()
    monkeypatch.setattr(download, "Client", FakeClient)
    first = download.run(["terc"])["terc"]
    assert first["on_page"] == 1 and first["new"] == 0 and fetched == []          # daily orders are not orders
    assert "first look" in first["warnings"][0]
    page[0] += '<a href="/b.pdf">Final Order No. 21 of 2026 (Sai vrs. TSECL)</a>'
    second = download.run(["terc"])["terc"]
    assert second["downloaded"] == 1 and fetched == ["https://terc.example/b.pdf"]
    assert download.run(["terc"])["terc"]["new"] == 0


def test_uerc_order_headings():
    items = sites.parse_uerc(read("uerc.html"))
    assert len(items) == 3 and [i.doc_date for i in items][:2] == ["2026-12-08", "2026-12-07"]
    assert items[0].title.startswith("Uttarakhand Power Corporation Ltd.: Filing of Review Petition")
    assert all(i.source_url.startswith("https://cdnbbsr.s3waas.gov.in/") for i in items)


def test_order_links_skip_daily_orders_and_notices():
    items = sites.parse_links(read("terc.html"), "https://terc.tripura.gov.in/", "terc")
    titles = [i.title for i in items]
    assert any(t.startswith("Final Order No. 21 of 2026") for t in titles)
    assert not any("Daily Order" in t or "Advertisement" in t for t in titles)
    assert all(i.doc_date is None for i in items)          # these lists carry no dates; none is guessed
