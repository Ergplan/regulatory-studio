"""The preview site is rebuilt at most once per REGSTUDIO_PREVIEW_EVERY_HOURS, to keep Vercel builds down."""
import datetime as dt
import json

from regstudio import config, deploy


def _run(monkeypatch, tmp_path, pushed_at, refresh=False):
    monkeypatch.setattr(config, "STORE", tmp_path)
    (tmp_path / "deploy_last.json").write_text(json.dumps({"preview": {"pushed_at": pushed_at}}))
    calls = []
    monkeypatch.setattr(deploy, "_git", lambda *a, **k: "")
    monkeypatch.setattr(deploy, "_push", lambda t, r: calls.append(t) or {"pushed": True, "commit": "abc"})
    monkeypatch.setattr(deploy.db, "session", lambda: __import__("contextlib").nullcontext(type("C", (), {})()))
    monkeypatch.setattr(deploy.db, "audit", lambda *a, **k: None)
    out = deploy.run(refresh=refresh)
    return calls, out


def test_preview_skipped_when_pushed_recently(monkeypatch, tmp_path):
    hour_ago = (dt.datetime.now().astimezone() - dt.timedelta(hours=1)).isoformat(timespec="seconds")
    calls, out = _run(monkeypatch, tmp_path, hour_ago)
    assert calls == ["production"]
    assert out["preview"]["pushed"] is False and "at most" in out["preview"]["reason"]
    assert json.loads((tmp_path / "deploy_last.json").read_text())["preview"]["pushed_at"] == hour_ago


def test_preview_pushed_after_a_day_or_on_refresh(monkeypatch, tmp_path):
    old = (dt.datetime.now().astimezone() - dt.timedelta(hours=25)).isoformat(timespec="seconds")
    assert _run(monkeypatch, tmp_path, old)[0] == ["production", "preview"]
    recent = dt.datetime.now().astimezone().isoformat(timespec="seconds")
    assert _run(monkeypatch, tmp_path, recent, refresh=True)[0] == ["production", "preview"]
