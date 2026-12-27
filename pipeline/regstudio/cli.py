"""Command line: regstudio init | status | run <stages...> | review | publish."""

from __future__ import annotations

import argparse
import json
import re
import os
import sys

from . import config, db

STAGES = ["intake", "extract", "registry", "amend", "consult", "triage", "read", "headlines", "check", "impact", "figures", "commercial", "comments", "learn", "revise", "draft"]


def _run_stage(name: str, limit: int | None, docs: list[str] | None = None, personas: list[str] | None = None) -> dict:
    if name == "intake":
        from . import intake
        r = intake.run(limit)
        out = {"added": len(r.added), "duplicates": r.duplicates, "rejected": len(r.rejected)}
        for path, why in r.rejected:
            print(f"  rejected {path}: {why}", file=sys.stderr)
        return out
    if name == "extract":
        from . import extract
        return extract.run(limit)
    if name == "registry":
        from . import registry
        return registry.run(limit)
    if name == "amend":
        from . import amend
        return amend.run(limit)
    if name == "triage":
        from . import triage
        return triage.run(limit)
    if name == "read":
        from . import reader
        return reader.run(limit)
    if name == "commercial":
        from . import commercial
        return commercial.run(limit)
    if name == "learn":
        from . import learning
        return learning.learn(limit)
    if name == "revise":
        from . import learning
        return learning.revise(limit)
    if name == "headlines":
        from . import headlines
        return headlines.run(limit)
    if name == "check":
        from . import checks
        return checks.run(limit)
    if name == "figures":
        from . import figures
        return figures.run(limit)
    if name == "comments":
        from . import comments
        return comments.run(limit, docs, personas)
    if name == "impact":
        from . import impact
        return impact.run(limit, docs)
    if name == "consult":
        from . import consult
        return consult.run(limit)
    if name == "draft":
        import datetime as dt
        from . import drafting
        day = os.environ.get("REGSTUDIO_EDITION_DAY")   # e.g. 2026-11-20 to prepare that Friday's edition early
        return drafting.run(limit, dt.date.fromisoformat(day) if day else None)
    raise SystemExit(f"unknown stage {name}")


def status() -> dict:
    with db.session() as conn:
        stages = {r["stage"]: r["n"] for r in conn.execute(
            "SELECT stage, count(*) AS n FROM documents GROUP BY stage")}
        review = {
            "summaries_proposed": conn.execute(
                "SELECT count(*) FROM orders WHERE summary_status = 'proposed'").fetchone()[0],
            "links_proposed": conn.execute(
                "SELECT count(*) FROM links WHERE status = 'proposed'").fetchone()[0],
            "clauses_proposed": conn.execute(
                "SELECT count(*) FROM clauses WHERE status = 'proposed'").fetchone()[0],
            "consultations_proposed": conn.execute(
                "SELECT count(*) FROM consultations WHERE summary_status = 'proposed'").fetchone()[0],
            "approved_orders": conn.execute(
                "SELECT count(*) FROM orders WHERE summary_status = 'approved'").fetchone()[0],
        }
        errors = [dict(r) for r in conn.execute(
            "SELECT id, commission, title, error FROM documents WHERE stage = 'error' LIMIT 20")]
    out = {"stages": stages, "review": review, "errors": errors}
    last = config.STORE / "download_last.json"
    if last.exists():
        d = json.loads(last.read_text())
        out["last_download"] = {"at": d.get("at"), **{
            k: {"newest": v.get("newest"), "downloaded": v.get("downloaded", 0),
                **({"problems": v.get("errors", []) + v.get("warnings", [])} if v.get("errors") or v.get("warnings") else {})}
            for k, v in d.get("sites", {}).items()}}
    return out


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(prog="regstudio", description="Regulatory Studio pipeline")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init", help="create or migrate the working database")
    sub.add_parser("status", help="documents per stage and the review queue")
    sub.add_parser("check-inbox", help="dry run: list problems in data/inbox without registering anything")
    dl = sub.add_parser("download", help="fetch new orders from commission websites into data/inbox")
    dl.add_argument("--commission", action="append", choices=sorted(__import__("regstudio.download", fromlist=["ADAPTERS"]).ADAPTERS),
                    help="repeat to pick several; default all")
    dl.add_argument("--since", default=None, help="YYYY-MM-DD; default 14 days ago")
    dl.add_argument("--limit", type=int, default=None, help="max new documents per commission")
    dl.add_argument("--dry-run", action="store_true", help="list what would be downloaded")
    dl.add_argument("--match", help="only items whose title contains this text, e.g. 'Green Energy Open Access'")
    fe = sub.add_parser("fetch", help="add one document to data/inbox: by its address, or a PDF saved in the browser")
    fe.add_argument("url", help="the PDF's address, or the path of a PDF saved from the site")
    fe.add_argument("--source-url", help="for a saved PDF: the address it came from")
    fe.add_argument("commission", choices=sorted(config.COMMISSIONS))
    fe.add_argument("doc_type", choices=["order", "judgment", "regulation", "amendment", "draft"])
    fe.add_argument("--date", help="YYYY-MM-DD as printed on the document")
    fe.add_argument("--title")
    fe.add_argument("--case", help="case or petition number as written")
    r = sub.add_parser("run", help="run one or more stages in order")
    r.add_argument("stages", nargs="+", choices=STAGES)
    r.add_argument("--limit", type=int, default=None, help="max documents per stage this run")
    r.add_argument("--doc", action="append", default=None,
                   help="impact and comments stages: queue this document (id or id prefix); repeatable")
    r.add_argument("--as", dest="personas", action="append", default=None,
                   choices=["discoms", "ci_consumers", "captive", "re_developers", "storage", "conventional", "transmission", "traders"],
                   help="comments stage: whose comments to draft; repeatable")
    rv = sub.add_parser("review", help="start the legal review screen")
    rv.add_argument("--host", default="127.0.0.1")
    rv.add_argument("--port", type=int, default=8765)
    pp = sub.add_parser("publish-pending", help="show orders on the public site before legal review, marked 'pending legal review'")
    pp.add_argument("ids", nargs="*", help="document ids (or their first characters), or edition ids such as 2026-W47")
    pp.add_argument("--all", action="store_true", help="every order, draft regulation and edition that has a summary and is not rejected")
    pp.add_argument("--file", help="a file with one id per line")
    pp.add_argument("--as", dest="who", required=True, help="the person making this decision, for the record")
    pp.add_argument("--off", action="store_true", help="take them off the public site again (until approved)")
    sy = sub.add_parser("sync", help="apply what reviewers submitted on the review site and push the review pages to it")
    sy.add_argument("--loop", action="store_true", help="keep running (the background job)")
    sy.add_argument("--every", type=int, default=20, help="seconds between checks with --loop")
    sy.add_argument("--force", action="store_true", help="push every page again")
    sub.add_parser("sync-key", help="show this Mac's public key for the review site (creates the key pair on first use)")
    iv = sub.add_parser("invite", help="invite a reviewer to the review site; prints a one-time link where they set their own password")
    iv.add_argument("name")
    iv.add_argument("email")
    iv.add_argument("--team", choices=["urja", "joulewise", "admin"], default="urja")
    iv.add_argument("--open", action="store_true", help="open the link in this Mac's browser")
    iv.add_argument("--role", choices=["reviewer", "senior"], default="reviewer",
                    help="senior: their decisions take precedence and other reviewers cannot change them")
    iv.add_argument("--no-email", action="store_true", help="do not email the link (it is emailed when mail is set up)")
    ms = sub.add_parser("mail-setup", help="connect Gmail: sign in as the work account once, so the studio can send mail")
    ms.add_argument("--client", help="the Desktop OAuth client JSON downloaded from Google Cloud (e.g. ~/Downloads/credentials.json)")
    mt = sub.add_parser("mail-test", help="send a test email (default: to the sending account itself)")
    mt.add_argument("--to")
    sub.add_parser("mail-relay", help="mail new project requests and chat contacts to sales now (the sync job does this every minute)")
    mr = sub.add_parser("mail-review", help="email reviewers what is waiting, highest priority first (REGSTUDIO_MAIL_REVIEW)")
    mr.add_argument("--to", help="comma-separated addresses; default REGSTUDIO_MAIL_REVIEW")
    sub.add_parser("mail-log", help="show the last 20 emails the studio sent")
    ar = sub.add_parser("add-reviewer", help="add or reset a reviewer's password (turns on sign-in)")
    ar.add_argument("name")
    ar.add_argument("--email", help="the email this reviewer proves to Cloudflare Access; with it no password is needed")
    ar.add_argument("--password", action="store_true", help="with --email: also set a password, for signing in on the office network")
    me = sub.add_parser("memory", help="write the approved house notes to data/memory/house_notes.md and show counts")
    cm = sub.add_parser("commercial", help="ask for a commercial illustration (beta) of these documents")
    cm.add_argument("doc", nargs="+")
    rt = sub.add_parser("retry", help="send documents whose AI step failed (triage, read, consult, amend) back to try again")
    rt.add_argument("doc", nargs="*", help="document ids or their first 8+ characters")
    rt.add_argument("--all", action="store_true", help="every document whose AI step failed")
    pr = sub.add_parser("promote", help="send documents that triage left out ('listed') to be read after all")
    pr.add_argument("doc", nargs="+", help="document ids or their first 8+ characters")
    dp = sub.add_parser("deploy", help="push approved items to the public site, and the unreviewed preview to the preview site")
    dp.add_argument("--only", choices=["production", "preview"], help="default: both")
    dp.add_argument("--refresh", action="store_true", help="push even if nothing changed, so dates on the site are counted from today")
    pb = sub.add_parser("publish", help="write approved items to data/snapshot")
    pb.add_argument("--clean", action="store_true", help="drop sample documents from the snapshot")
    pb.add_argument("--preview", action="store_true",
                    help="private look before review: include proposed drafts, marked as such, in data/preview_snapshot")
    sd = sub.add_parser("send-digest", help="email an approved, published digest via Resend")
    sd.add_argument("--week", default=None, help="digest id such as 2026-W46; default the latest published")
    sd.add_argument("--send", action="store_true", help="send now; without it a draft broadcast is created")
    sd.add_argument("--test-to", help="send one copy to this address only, to check it first")
    rs = sub.add_parser("resend-setup", help="connect Resend for the subscriber digest (asks for the API key)")
    rs.add_argument("--verify", action="store_true", help="ask Resend to check the DNS records and show their status")
    rs.add_argument("--website-secret", action="store_true", help="make (or show again) the SUBSCRIBE_SECRET for the website")
    args = p.parse_args(argv)

    config.ensure_dirs()
    if args.cmd == "init":
        db.init()
        print(f"working database ready at {config.DB_PATH}")
    elif args.cmd == "fetch":
        from .download import fetch_one
        print(json.dumps(fetch_one(args.url, args.commission, args.doc_type, args.date, args.title, args.case,
                                   source=args.source_url),
                         indent=2, ensure_ascii=False))
    elif args.cmd == "download":
        import datetime as dt
        from . import download
        since = dt.date.fromisoformat(args.since) if args.since else None
        report = download.run(args.commission, since, args.limit, args.dry_run, args.match)
        if not args.dry_run:
            last = config.STORE / "download_last.json"
            prev = json.loads(last.read_text()).get("sites", {}) if last.exists() else {}
            last.write_text(json.dumps({"at": dt.datetime.now().isoformat(timespec="minutes"),
                                        "sites": {**prev, **report}}, indent=1, ensure_ascii=False))
        print(json.dumps(report, indent=2, ensure_ascii=False))
    elif args.cmd == "check-inbox":
        from . import intake
        report = intake.check()
        print(json.dumps(report, indent=2))
        if report["problems"] or report["metadata_without_pdf"] or report["misplaced_files"]:
            raise SystemExit(1)
    elif args.cmd == "status":
        print(json.dumps(status(), indent=2))
    elif args.cmd == "run":
        db.init()
        for s in args.stages:
            print(s, json.dumps(_run_stage(s, args.limit, args.doc, args.personas)))
    elif args.cmd == "publish-pending":
        ids = list(args.ids) + ([l.strip() for l in open(args.file) if l.strip() and not l.startswith("#")] if args.file else [])
        if "all" in ids:          # a file may say "all": every unreviewed draft that has a summary
            args.all = True
            ids = [i for i in ids if i != "all"]
        db.init()  # apply any pending migrations first
        flag = 0 if args.off else 1
        done, skipped = [], []
        with db.session() as conn:
            if args.all:
                ids += [r[0] for r in conn.execute("SELECT doc_id FROM orders WHERE summary IS NOT NULL AND summary_status = 'proposed'")]
                ids += [r[0] for r in conn.execute("SELECT doc_id FROM consultations WHERE summary IS NOT NULL AND summary_status = 'proposed'")]
                ids += [r[0] for r in conn.execute("SELECT id FROM digests WHERE status = 'proposed'")]
                ids += [r[0] for r in conn.execute(
                    "SELECT doc_id FROM regulations WHERE status = 'proposed' AND doc_id IS NOT NULL AND impact IS NOT NULL AND impact != 'requested'")]
            for ref in dict.fromkeys(ids):
                if re.fullmatch(r"\d{4}-[Ww]\d{2}", ref):
                    n = conn.execute("UPDATE digests SET pending_public = ? WHERE id = ? AND status IN ('proposed', 'approved')", (flag, ref.upper())).rowcount
                    (done if n else skipped).append(ref.upper())
                    if n:
                        db.audit(conn, args.who, "publish.pending.off" if args.off else "publish.pending", ref.upper())
                    continue
                hit = None
                reg = conn.execute("""SELECT doc_id FROM regulations WHERE (id = ? OR doc_id LIKE ?) AND status IN ('proposed', 'approved')
                                      AND impact IS NOT NULL AND impact != 'requested'""", (ref, ref + "%")).fetchall()
                if len(reg) == 1:          # a notified regulation, shown once its assessment is written
                    hit = ("regulations", reg[0][0])
                for table in ("orders", "consultations") if not hit else ():
                    rows = conn.execute(f"""SELECT t.doc_id, t.summary_status, t.summary FROM {table} t WHERE t.doc_id LIKE ?""", (ref + "%",)).fetchall()
                    if len(rows) == 1 and rows[0]["summary"] and rows[0]["summary_status"] in ("proposed", "approved"):
                        hit = (table, rows[0]["doc_id"])
                        break
                if not hit:
                    skipped.append(ref[:12])
                    continue
                conn.execute(f"UPDATE {hit[0]} SET pending_public = ? WHERE doc_id = ?", (flag, hit[1]))
                db.audit(conn, args.who, "publish.pending.off" if args.off else "publish.pending", hit[1])
                done.append(hit[1][:12])
        print(json.dumps({"off" if args.off else "pending_public": done, "skipped (no summary yet, rejected, or not one match)": skipped}))
    elif args.cmd == "sync":
        from . import mirror
        try:
            mirror.loop(args.every) if args.loop else print(json.dumps(mirror.once(args.force)))
        except mirror.SyncError as e:
            raise SystemExit(f"sync: {e}")
    elif args.cmd == "sync-key":
        from . import mirror
        print(mirror.public_key())
    elif args.cmd == "invite":
        from . import mirror
        try:
            link = mirror.invite(args.name, args.email, args.team, role=args.role)
        except mirror.SyncError as e:
            raise SystemExit(f"invite: {e}")
        from . import mailer
        sent = None
        if not args.no_email and mailer.ready():
            try:
                sent = mailer.invitation(args.name, args.email, args.team, link, role=args.role)
            except mailer.MailError as e:
                print(f"Could not email the invitation ({e}).")
        if sent in ("sent", "written"):
            print(f"Invitation emailed to {args.email} from {mailer.FROM} (valid 7 days). They choose their own password.")
            if args.open:
                print(link)
        else:
            print(f"One-time link for {args.name} (valid 7 days). Send it to them; they choose their own password:\n{link}")
        if args.open:
            import subprocess
            subprocess.run(["open", link], check=False)
    elif args.cmd in ("mail-setup", "mail-test", "mail-relay", "mail-review", "mail-log"):
        from . import mailer
        try:
            if args.cmd == "mail-setup":
                mailer.setup(args.client)
                print(f"Gmail connected: the studio sends as {mailer.FROM}. Try:  regstudio mail-test")
            elif args.cmd == "mail-test":
                print(f"{mailer.test(args.to)}: test email to {args.to or mailer.FROM}")
            elif args.cmd == "mail-relay":
                print(json.dumps(mailer.relay()))
            elif args.cmd == "mail-review":
                print(mailer.review_notice([a.strip() for a in args.to.split(",")] if args.to else None))
            else:
                db.init()
                with db.session() as conn:
                    for r in conn.execute("SELECT at, kind, status, to_addr, subject, error FROM mail_log ORDER BY at DESC LIMIT 20"):
                        print(f"{r['at']}  {r['kind']:<7} {r['status']:<7} {r['to_addr'][:40]:<40} {r['subject'][:60]}"
                              + (f"  ({r['error'][:80]})" if r["error"] else ""))
        except mailer.MailError as e:
            raise SystemExit(f"{args.cmd}: {e}")
        except Exception as e:
            from . import mirror
            if isinstance(e, mirror.SyncError):
                raise SystemExit(f"{args.cmd}: {e}")
            raise
    elif args.cmd == "add-reviewer":
        import getpass
        from . import auth
        pw = None
        if args.password or not args.email:
            pw = getpass.getpass(f"Password for {args.name} (10+ characters): ")
            if pw != getpass.getpass("Again: "):
                raise SystemExit("passwords differ")
        try:
            auth.add_reviewer(args.name, pw, args.email)
        except ValueError as e:
            raise SystemExit(str(e))
        print(f"{args.name} added; the review screen now requires sign-in")
    elif args.cmd == "memory":
        db.init()
        from . import learning
        with db.session() as conn:
            path = learning.export(conn)
            counts = {f"{k}_{s}": n for k, s, n in conn.execute("SELECT kind, status, count(*) FROM lessons GROUP BY kind, status")}
        print(json.dumps({"written": path, **counts}, indent=2))
    elif args.cmd == "commercial":
        db.init()
        from . import commercial
        with db.session() as conn:
            print(json.dumps({"requested": commercial.request(conn, args.doc)}))
    elif args.cmd == "retry":
        # Only the AI steps are retried; a PDF that cannot be read or a regulation without clauses stays in error.
        back = {"triage": "extracted", "consult": "extracted", "amend": "extracted", "read": "triaged"}
        db.init()
        done, skipped = [], []
        with db.session() as conn:
            rows = conn.execute("SELECT id, error FROM documents WHERE stage = 'error'").fetchall()
            want = [r for r in rows if args.all or any(r["id"].startswith(ref) for ref in args.doc)]
            for r in want:
                step = (r["error"] or "").split(":", 1)[0]
                if step not in back:
                    skipped.append(f"{r['id'][:12]} ({step or 'unknown'})")
                    continue
                db.set_stage(conn, r["id"], back[step])
                db.audit(conn, "pipeline", "retry", r["id"], {"step": step})
                done.append(r["id"][:12])
        print(json.dumps({"retried": done, "left_in_error": skipped}))
    elif args.cmd == "promote":
        db.init()
        done = []
        with db.session() as conn:
            for ref in args.doc:
                rows = conn.execute("SELECT id, stage FROM documents WHERE id LIKE ?", (ref + "%",)).fetchall()
                if len(rows) != 1 or rows[0]["stage"] != "listed":
                    print(f"{ref}: skipped ({'not found or ambiguous' if len(rows) != 1 else 'stage is ' + rows[0]['stage']})")
                    continue
                db.set_stage(conn, rows[0]["id"], "triaged")
                db.audit(conn, "pipeline", "promote", rows[0]["id"])
                done.append(rows[0]["id"][:12])
        print(json.dumps({"promoted": done}))
    elif args.cmd == "deploy":
        from . import deploy
        db.init()
        out = deploy.run([args.only] if args.only else None, refresh=args.refresh)
        print(json.dumps(out, indent=2))
        if any(r.get("error") for r in out.values()):
            raise SystemExit(1)
    elif args.cmd == "review":
        from . import auth
        db.init()  # apply any pending migrations before serving
        if args.host not in ("127.0.0.1", "localhost") and not auth.enabled():
            raise SystemExit("add at least one reviewer (regstudio add-reviewer NAME) before opening the review screen to the network")
        import uvicorn
        from .review_app import app
        uvicorn.run(app, host=args.host, port=args.port)
    elif args.cmd == "publish":
        from . import publish
        db.init()  # apply any pending migrations before reading
        print(json.dumps(publish.run(clean=args.clean, preview=args.preview), indent=2))
    elif args.cmd == "send-digest":
        from . import send_digest
        try:
            print(json.dumps(send_digest.run(args.week, args.send, args.test_to), indent=2))
        except send_digest.DigestError as e:
            raise SystemExit(f"send-digest: {e}")
    elif args.cmd == "resend-setup":
        from . import resend_setup as rs_
        try:
            if args.website_secret:
                print("Add this on Vercel as SUBSCRIBE_SECRET (project regulatory-studio, Production):")
                print(rs_.new_subscribe_secret())
            else:
                st = rs_.verify() if args.verify else rs_.setup()
                print(f"Domain {st['domain']}: {st['status']}   Subscriber list: {st['segment_id']}   Sending as: {st['from']}")
                for r in st["records"]:
                    print(f"  {r['status'] or '':12} {r['type']:5} {r['host']}  ->  {r['value'][:60]}{'...' if len(r['value']) > 60 else ''}")
                if st["status"] != "verified":
                    print("When the DNS records are in, run:  regstudio resend-setup --verify")
        except rs_.SetupError as e:
            raise SystemExit(f"resend-setup: {e}")


if __name__ == "__main__":
    main()
