"""Run Claude Code headless on the Mac mini and return schema-checked JSON.

Calls `claude -p --output-format json` with the prompt on stdin, under whatever account
the CLI is signed in with (the jouleWise subscription). Extra flags can be passed with
REGSTUDIO_CLAUDE_ARGS, e.g. "--model opus".
"""

from __future__ import annotations

import json
import os
import re
import shlex
import subprocess

import jsonschema

from . import config


class ClaudeError(RuntimeError):
    pass


class UsageLimitReached(ClaudeError):
    """The subscription limit was hit; stop the run and let the next one resume."""


FENCE = re.compile(r"```(?:json)?\s*(\{.*\})\s*```", re.S)
LIMIT_HINTS = ("usage limit", "rate limit", "limit reached", "quota", "hit your", "limit · resets", "limit resets")
# When the default model's limit is reached ("You've hit your ... limit · resets ..."), the rest of the run uses this one.
FALLBACK_MODEL = os.environ.get("REGSTUDIO_CLAUDE_FALLBACK_MODEL", "opus")
_use_fallback = False


def _extract_json(text: str):
    text = text.strip()
    m = FENCE.search(text)
    if m:
        text = m.group(1)
    else:
        start, end = text.find("{"), text.rfind("}")
        if start == -1 or end == -1:
            raise ClaudeError("no JSON object in the model's reply")
        text = text[start:end + 1]
    return json.loads(text)


def _call(prompt: str) -> str:
    global _use_fallback
    try:
        return _call_once(prompt, FALLBACK_MODEL if _use_fallback else config.CLAUDE_MODEL)
    except UsageLimitReached:
        if _use_fallback or not FALLBACK_MODEL or FALLBACK_MODEL == config.CLAUDE_MODEL:
            raise
        _use_fallback = True                    # one model's limit: carry on with the other for the rest of this run
        return _call_once(prompt, FALLBACK_MODEL)


def _call_once(prompt: str, model: str) -> str:
    cmd = [config.CLAUDE_BIN, "-p", "--output-format", "json"]
    if model:
        cmd += ["--model", model]
    cmd += shlex.split(os.environ.get("REGSTUDIO_CLAUDE_ARGS", ""))
    try:
        proc = subprocess.run(cmd, input=prompt, capture_output=True, text=True,
                              timeout=config.CLAUDE_TIMEOUT_S)
    except FileNotFoundError as e:
        raise ClaudeError(f"claude CLI not found at '{config.CLAUDE_BIN}'") from e
    except subprocess.TimeoutExpired as e:
        raise ClaudeError("claude CLI timed out") from e
    out = proc.stdout.strip()
    err = proc.stderr.strip()
    if "not enabled in this environment" in out or "only `claude -p" in out:
        raise ClaudeError("this shell cannot run Claude Code; run the stage from the Mac's own Terminal")
    blob = (out + " " + err).lower()
    if proc.returncode != 0:
        reason = err or out
        try:   # the JSON envelope carries the actual reason in "result"; the rest is token counts
            env = json.loads(out)
            reason = str(env.get("result") or env.get("error") or env.get("subtype") or reason)
        except (json.JSONDecodeError, AttributeError):
            pass
        if any(h in blob for h in LIMIT_HINTS):
            raise UsageLimitReached(reason)
        if any(h in reason.lower() for h in ("log in", "login", "/login", "not logged", "authenticat", "api key", "credit balance")):
            reason += " (open Terminal on the Mac, run `claude` once and sign in)"
        raise ClaudeError(f"claude exited {proc.returncode}: {reason[:500]}")
    try:
        envelope = json.loads(out)
    except json.JSONDecodeError:
        return out  # older CLI printing plain text
    if envelope.get("is_error"):
        msg = str(envelope.get("result", ""))
        if any(h in msg.lower() for h in LIMIT_HINTS):
            raise UsageLimitReached(msg)
        raise ClaudeError(msg[:500])
    return str(envelope.get("result", ""))


def _explain(e) -> str:
    # jsonschema says only "'<the whole text>' is too long"; give the limit so the retry can meet it.
    if e.validator == "maxLength" and isinstance(e.instance, str):
        return f"{len(e.instance)} characters, the limit is {e.validator_value}; shorten it"
    return e.message


def ask_json(prompt: str, schema: dict, retries: int = 1) -> dict:
    """Send the prompt; parse and validate the JSON reply; retry once with the errors."""
    validator = jsonschema.validators.validator_for(schema)(schema)
    from .learning import with_notes   # the legal team's approved house notes go with every request
    prompt = with_notes(prompt)
    attempt_prompt = prompt
    last_error = ""
    for _ in range(retries + 1):
        reply = _call(attempt_prompt)
        try:
            data = _extract_json(reply)
            errors = sorted(validator.iter_errors(data), key=lambda e: list(e.path))
            if not errors:
                return data
            last_error = "; ".join(f"{list(e.path)}: {_explain(e)}" for e in errors[:5])
        except (ClaudeError, json.JSONDecodeError) as e:
            last_error = str(e)
        attempt_prompt = (prompt + "\n\nYour previous reply was not valid: " + last_error
                          + "\nReturn ONLY the corrected JSON object.")
    raise ClaudeError(f"invalid JSON after retry: {last_error}")
