"""The subscriber email carries only what a reviewer approved."""
import json

import pytest


def _snapshot(config, digest_reviewed):
    config.SNAPSHOT.mkdir(parents=True, exist_ok=True)
    order = lambda i, by: {"id": i, "commission": "cerc", "date": "2026-11-27", "path": f"/orders/{i}",  # noqa: E731
                           "summary": f"Summary {i}.", "headline": f"Headline {i}", "reviewed_by": by}
    (config.SNAPSHOT / "orders.json").write_text(json.dumps([order("a", "Kartik"), order("b", None)]))
    (config.SNAPSHOT / "digests.json").write_text(json.dumps([{
        "id": "2026-W49", "from": "2026-11-28", "to": "2026-12-04", "intro": "Lead.", "items": ["a", "b"],
        "path": "/digest/2026-w49", "reviewed_by": "Shikha" if digest_reviewed else None, "draft": not digest_reviewed}]))


def test_an_unreviewed_edition_is_never_mailed(env, monkeypatch):
    from regstudio import config, send_digest
    _snapshot(config, digest_reviewed=False)
    for k in ("RESEND_API_KEY", "RESEND_SEGMENT_ID", "RESEND_FROM", "REGSTUDIO_SITE_URL"):
        monkeypatch.setenv(k, "x")
    with pytest.raises(send_digest.DigestError, match="no approved digest"):
        send_digest.run()


def test_the_email_leaves_out_unreviewed_orders_and_is_a_draft_by_default(env, monkeypatch):
    from regstudio import config, send_digest
    _snapshot(config, digest_reviewed=True)
    for k, v in {"RESEND_API_KEY": "k", "RESEND_SEGMENT_ID": "seg", "RESEND_FROM": "Studio <d@example.com>",
                 "REGSTUDIO_SITE_URL": "https://rgstudio.joulewise.tech"}.items():
        monkeypatch.setenv(k, v)
    sent = {}

    class R:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return b'{"id": "bc_1"}'

    def fake(req, timeout):
        sent.update(json.loads(req.data))
        return R()
    monkeypatch.setattr(send_digest.urllib.request, "urlopen", fake)
    out = send_digest.run()
    assert out["broadcast_id"] == "bc_1" and out["sent"] is False and sent["send"] is False
    assert "Headline a" in sent["html"] and "Headline b" not in sent["html"]
    assert "RESEND_UNSUBSCRIBE_URL" in sent["html"]


def test_resend_setup_adds_the_domain_and_list_and_keeps_the_key_out_of_shared_files(env, monkeypatch, tmp_path):
    from regstudio import resend_setup
    monkeypatch.setattr(resend_setup, "ENV_FILE", tmp_path / "studio.env")
    monkeypatch.setattr(resend_setup, "STATE", tmp_path / "resend_setup.json")
    calls = []

    class R:
        def __init__(self, data, code=200): self._d, self.status_code, self.content, self.text = data, code, b"x", ""
        def json(self): return self._d

    def fake(method, url, json=None, timeout=None, headers=None):
        calls.append((method, url.rsplit(".com", 1)[1], json))
        if url.endswith("/domains") and method == "GET":
            return R({"data": []})
        if url.endswith("/domains"):
            return R({"id": "dom1", "name": json["name"], "status": "not_started", "records": [
                {"record": "DKIM", "name": "resend._domainkey", "type": "TXT", "value": "p=ABC", "status": "not_started"},
                {"record": "SPF", "name": "send.rgstudio", "type": "MX", "value": "feedback-smtp.us-east-1.amazonses.com", "priority": 10}]})
        if url.endswith("/segments") and method == "GET":
            return R({"data": []})
        return R({"id": "seg1", "name": json["name"]})
    monkeypatch.setattr(resend_setup.requests, "request", fake)
    st = resend_setup.setup(key="re_test_123")
    assert ("POST", "/domains", {"name": "rgstudio.joulewise.tech"}) in calls
    assert st["segment_id"] == "seg1" and st["from"].endswith("<digest@rgstudio.joulewise.tech>")
    assert [r["name_in_zone"] for r in st["records"]] == ["resend._domainkey.rgstudio", "send.rgstudio"]
    assert st["records"][1]["host"] == "send.rgstudio.joulewise.tech"
    assert "re_test_123" not in (tmp_path / "resend_setup.json").read_text()
    envtext = (tmp_path / "studio.env").read_text()
    assert 'RESEND_API_KEY="re_test_123"' in envtext and oct((tmp_path / "studio.env").stat().st_mode)[-3:] == "600"
