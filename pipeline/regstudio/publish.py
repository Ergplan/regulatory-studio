"""Write approved data to data/snapshot/ for the site. Nothing proposed or rejected leaves.

A link is published only if the link is approved AND its target is publishable
(an approved clause or regulation, an Act section, or another published order).
"""

from __future__ import annotations

import datetime as dt
import json
import re
import shutil

from . import config, db, registry
from .checks import public as checks_public
from .figures import load as figures_load
from .impact import load as impact_load

SAMPLE_MARK = "example.invalid"


def slug(text: str, n: int = 70) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")[:n].rstrip("-") or "untitled"


def clause_slug(number: str) -> str:
    return number.replace("(", "-").replace(")", "").lower()


def order_path(d) -> str:
    year = (d["doc_date"] or d["downloaded_at"])[:4]
    label = re.sub(r"^\s*(petition|appeal|case|o\.?p\.?)s?\s+nos?\.?\s*", "", d["case_number"] or "", flags=re.I)
    name = slug(label or d["title"] or d["id"][:12], 60)
    return f"/orders/{d['commission']}/{year}/{name}-{d['id'][:6]}"


def _preview_title(title: str | None) -> str | None:
    """Listing text from commission sites can run to 300 characters; a preview shows the parties."""
    if not title or len(title) <= 110:
        return title
    head = title.split(":", 1)[0]
    return head if 4 <= len(head) <= 110 else title[:107].rstrip() + "..."


def is_document_url(url: str | None) -> bool:
    """True when the address opens the document itself; False for a commission's listing page (some sites
    serve files only through a form, so the listing is the best public address)."""
    u = (url or "").split("?")[0].split("#")[0].lower()
    return u.endswith(".pdf") or "/viewdocument/" in u


def commercial_public(row, preview: bool) -> dict | None:
    """The beta commercial illustration: on the public site only once the commercial team approved it."""
    status = row["commercial_status"]
    if not row["commercial"] or status not in (("approved", "proposed") if preview else ("approved",)):
        return None
    return {**json.loads(row["commercial"]), "approved_by": row["commercial_by"] if status == "approved" else None,
            "draft": status != "approved"}


def run(clean: bool = False, preview: bool = False, out=None) -> dict:
    """preview=True is for a private look at the site before review: it also includes *proposed*
    summaries, links, regulations and clauses, marks every order and the whole site as an unreviewed
    draft, links PDFs to the commission site instead of copying them, and must be written somewhere
    other than data/snapshot (the production snapshot only ever holds approved items)."""
    out = out or (config.PREVIEW if preview else config.SNAPSHOT)
    if preview and out.resolve() == config.SNAPSHOT.resolve():
        raise ValueError("a preview must not be written to data/snapshot")
    ok = ("approved", "proposed") if preview else ("approved",)
    marks = ",".join("?" * len(ok))
    out.mkdir(parents=True, exist_ok=True)
    (out / "pdf").mkdir(exist_ok=True)
    with db.session() as conn:
        docs = conn.execute(
            """SELECT d.*, o.topics, o.significance, o.parties, o.issue, o.outcome, o.summary,
                      o.reviewer, o.approved_at, o.revised_at, o.summary_status, o.impact, o.rating, o.figures, o.checks, o.headline,
                      o.commercial, o.commercial_status, o.commercial_by
               FROM documents d JOIN orders o ON o.doc_id = d.id
               WHERE o.summary_status IN (%s) OR (o.summary_status = 'proposed' AND o.pending_public = 1)""" % marks, ok).fetchall()
        # The second branch: orders a named person chose to show before legal review. They are published as drafts
        # ("pending legal review") and never carry a reviewer's name or an approval date.
        docs = [d for d in docs if not (clean and SAMPLE_MARK in d["source_url"])]
        published_docs = {d["id"]: d for d in docs}

        regs = [dict(r) for r in conn.execute(
            f"SELECT * FROM regulations WHERE status IN ({marks}) OR (status = 'proposed' AND pending_public = 1)", ok)]
        pending_regs = {r["id"] for r in regs if r["status"] != "approved"}
        if clean:
            sample_reg_docs = {r[0] for r in conn.execute(
                "SELECT id FROM documents WHERE source_url LIKE ?", (f"%{SAMPLE_MARK}%",))}
            regs = [r for r in regs if r["doc_id"] not in sample_reg_docs]
        reg_ids = {r["id"] for r in regs}
        clauses = [dict(c) for c in conn.execute(
            "SELECT * FROM clauses WHERE status IN ('approved', 'proposed') ORDER BY regulation_id, CAST(number AS INTEGER), number")
            if c["regulation_id"] in reg_ids and (c["status"] in ok or c["regulation_id"] in pending_regs)]
        # A regulation shown before review brings its proposed clauses with it; the page marks both as awaiting review.
        clause_ids = {c["id"] for c in clauses}
        acts = [dict(a) for a in conn.execute("SELECT * FROM act_sections")]
        act_ids = {a["id"] for a in acts}

        def publishable(kind: str, tid: str | None) -> bool:
            return bool(tid) and ((kind == "clause" and tid in clause_ids) or
                                  (kind == "regulation" and tid in reg_ids) or
                                  (kind == "act_section" and tid in act_ids) or
                                  (kind == "document" and tid in published_docs))

        orders, held_back = [], 0
        for d in docs:
            links = []
            for l in conn.execute(f"SELECT * FROM links WHERE from_doc = ? AND status IN ({marks}) ORDER BY pid",
                                  (d["id"], *ok)):
                kind, target = l["target_kind"], l["target_id"]
                if preview and not target:  # a preview may show the registry's suggestion, still as a draft
                    hint = registry.suggest_target(conn, l["citation_text"], d["commission"])
                    if hint:
                        kind, target = hint.split("::", 1)
                if publishable(kind, target):
                    links.append({"type": l["link_type"], "kind": kind, "target": target,
                                  "cited_as": l["citation_text"], "pid": l["pid"], "excerpt": l["excerpt"]})
                else:
                    held_back += 1
            page = {r["pid"]: r["page"] for r in conn.execute(
                "SELECT pid, page FROM paragraphs WHERE doc_id = ?", (d["id"],))}
            for l in links:
                l["page"] = page.get(l["pid"])
            pdf_name = f"{d['id'][:16]}.pdf"
            src = config.STORE / d["file_path"]
            listing = not is_document_url(d["source_url"])
            # The website serves its own copy, so page references open the right page. A preview links to the
            # commission's file instead, except where the commission gives only a listing page: then it needs the copy.
            local = (not preview or listing) and src.exists()
            if local and not (out / "pdf" / pdf_name).exists():
                shutil.copyfile(src, out / "pdf" / pdf_name)
            orders.append({
                "id": d["id"], "path": order_path(d), "commission": d["commission"], "doc_type": d["doc_type"],
                "title": _preview_title(d["title"]) if (preview or d["summary_status"] != "approved") else d["title"], "case_number": d["case_number"], "date": d["doc_date"],
                "source_url": d["source_url"], "source_listing": listing,
                "pdf": f"/pdf/{pdf_name}" if local else (None if listing else d["source_url"]),
                "draft": d["summary_status"] != "approved",
                "topics": json.loads(d["topics"] or "[]"), "significance": d["significance"],
                "parties": json.loads(d["parties"] or "[]"), "issue": d["issue"], "outcome": d["outcome"],
                "impact": impact_load(d["impact"]), "rating": d["rating"], "figures": figures_load(d["figures"]), "checked": checks_public(d["checks"]),
                "commercial": commercial_public(d, preview),
                "summary": d["summary"], "headline": d["headline"],
                "reviewed_by": d["reviewer"] if d["summary_status"] == "approved" else None,
                "approved_at": d["approved_at"] if d["summary_status"] == "approved" else None,
                "revised_at": d["revised_at"], "language": d["language"],
                "sample": SAMPLE_MARK in d["source_url"], "links": links,
            })

        for r in regs:
            r["path"] = f"/regulations/{r['id']}"
            r["draft"] = r.pop("status") != "approved"
            r.pop("pending_public", None)
            r["made_under"] = json.loads(r["made_under"] or "[]")
            r["sample"] = False
            r["impact"] = impact_load(r.pop("impact", None))
            r["figures"] = figures_load(r.pop("figures", None))
            if r["doc_id"]:
                src_doc = conn.execute("SELECT source_url, file_path FROM documents WHERE id = ?", (r["doc_id"],)).fetchone()
                r["source_url"] = src_doc["source_url"] if src_doc else None
                r["sample"] = bool(src_doc and SAMPLE_MARK in src_doc["source_url"])
                r["pdf"] = None
                if src_doc:
                    r["source_listing"] = not is_document_url(src_doc["source_url"])
                    name, src = f"{r['doc_id'][:16]}.pdf", config.STORE / src_doc["file_path"]
                    if r["source_listing"] and src.exists():
                        if not (out / "pdf" / name).exists():
                            shutil.copyfile(src, out / "pdf" / name)
                        r["pdf"] = f"/pdf/{name}"
                    elif not r["source_listing"]:
                        r["pdf"] = r["source_url"]
        for c in clauses:
            c["path"] = f"/regulations/{c['regulation_id']}/{clause_slug(c['number'])}"
            c["versions"] = [dict(v) for v in conn.execute(
                """SELECT text, in_force_from, in_force_to FROM clause_versions WHERE clause_id = ?
                   ORDER BY coalesce(in_force_from, '') DESC""", (c["id"],))]

        consultations = []
        for c in conn.execute(
                f"""SELECT d.id, d.commission, d.title, d.source_url, d.doc_type, c.*
                    FROM consultations c JOIN documents d ON d.id = c.doc_id
                    WHERE c.summary_status IN ({marks}) OR (c.summary_status = 'proposed' AND c.pending_public = 1)
                    ORDER BY coalesce(c.comment_deadline, c.hearing_date, c.issued_date, '') DESC""", ok):
            if clean and SAMPLE_MARK in c["source_url"]:
                continue
            consultations.append({
                "id": c["id"], "path": f"/consultations/{c['commission']}/{slug(re.sub(r'^(draft\s+)?(central electricity regulatory commission|[a-z]*erc|(karnataka|tamil nadu) electricity regulatory commission)\s*', '', c['title'] or c['id'][:12], flags=re.I), 90)}-{c['id'][:6]}",
                "commission": c["commission"], "title": c["title"], "kind": c["kind"],
                "issued": c["issued_date"], "comment_deadline": c["comment_deadline"], "hearing_date": c["hearing_date"],
                "summary": c["summary"], "proposes": json.loads(c["proposes"] or "[]"), "amends": c["amends"],
                "impact": impact_load(c["impact"]), "rating": c["rating"], "figures": figures_load(c["figures"]), "checked": checks_public(c["checks"]),
                "commercial": commercial_public(c, preview),
                "comments": {k["persona"]: {**json.loads(k["body"]), "draft": k["status"] != "approved"} for k in conn.execute(
                    f"SELECT persona, body, status FROM comment_drafts WHERE doc_id = ? AND body IS NOT NULL AND status IN ({marks})",
                    (c["id"], *ok))},
                "source_url": c["source_url"], "related": json.loads(c["related"] or "[]"),
                "reviewed_by": c["reviewer"] if c["summary_status"] == "approved" else None,
                "approved_at": c["approved_at"] if c["summary_status"] == "approved" else None,
                "draft": c["summary_status"] != "approved",
                "sample": SAMPLE_MARK in c["source_url"]})

        # Digest editions, built after orders and drafts so an edition can carry both.
        shown = {o["id"]: o for o in orders} | {c["id"]: c for c in consultations}
        def where(doc):
            d = shown[doc]
            return {"href": d["path"], "src": d.get("pdf") or d.get("source_url"), "code": d["commission"]}
        digests = []
        for g in conn.execute(f"SELECT * FROM digests WHERE status IN ({marks}) OR (status = 'proposed' AND pending_public = 1) ORDER BY id DESC", ok):
            items = [i for i in json.loads(g["items"] or "[]") if i in shown]
            if not items:
                continue
            keep = lambda refs: all(r in shown for r in refs)
            points = [{**p, "basis": [{**b, **where(b["doc"])} for b in p["basis"]]}
                      for p in json.loads(g["key_points"] or "[]") if keep([b["doc"] for b in p["basis"]])]
            numbers = [{**n, **where(n["doc"])} for n in json.loads(g["numbers"] or "[]") if n["doc"] in shown]
            charts = []
            for ch in json.loads(g["charts"] or "[]"):
                its = [{**i, **where(i["doc"])} for i in ch["items"] if i["doc"] in shown]
                if len(its) >= 2:
                    charts.append({**ch, "items": its})
            watch = [{**w, **(where(w["doc"]) if w.get("doc") else {})} for w in json.loads(g["watch"] or "[]")
                     if not w.get("doc") or w["doc"] in shown]
            digests.append({"id": g["id"], "from": g["from_date"], "to": g["to_date"], "edition": g["edition_date"] or g["to_date"],
                            "intro": g["intro"], "items": items, "key_points": points, "numbers": numbers, "charts": charts,
                            "watch": watch, "approved_at": g["approved_at"] if g["status"] == "approved" else None,
                            "reviewed_by": g["reviewer"] if g["status"] == "approved" else None,
                            "draft": g["status"] != "approved",
                            "path": f"/digest/{g['id'].lower()}"})
            if g["published_at"] is None and not preview and g["status"] == "approved":
                conn.execute("UPDATE digests SET published_at = datetime('now') WHERE id = ?", (g["id"],))

    files = {
        "site.json": {"generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                      "commissions": config.COMMISSIONS, "topics": config.TOPICS,
                      "link_types": config.LINK_TYPES,
                      "preview": preview,
                      "contains_sample_data": any(o["sample"] for o in orders) or any(r["sample"] for r in regs)},
        "orders.json": orders,
        "regulations.json": regs,
        "clauses.json": clauses,
        "act_sections.json": acts,
        "digests.json": digests,
        "consultations.json": consultations,
    }
    for name, data in files.items():
        (out / name).write_text(json.dumps(data, indent=1, ensure_ascii=False))
    return {"orders": len(orders), "regulations": len(regs), "clauses": len(clauses),
            "digests": len(digests), "consultations": len(consultations), "links_held_back": held_back,
            "snapshot": str(out)}
