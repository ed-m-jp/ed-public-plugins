"""Local Claude Code transcript usage analysis. No network or writes."""
import argparse
import collections
import datetime as dt
import json
import os
from pathlib import Path
import re
import sys

W = {'in': 1, 'cw5': 1.25, 'cw1h': 2, 'cr': .1, 'out': 5}
PRI = ['review', 'qa', 'coding', 'checks']
RE_QA = re.compile(r'playwright-cli|qa-agent|qa-planner|\.qa-evidence|chrome-devtools|devsync|mcp__claude_browser|claude-in-chrome')
RE_REVIEW = re.compile(r'pull-request-review|code-review|pr-review-panel|pr-reviewer|security-review|reportfindings|gh pr diff|reviewthreads|gh api [^"]*pulls/\d+/(comments|reviews)')
RE_CHECK = re.compile(r'\bpest\b|phpunit|phpstan|phpcs|\bpint\b|vitest|artisan test|eslint|vue-tsc|npm run (lint|test|type)|\btsc\b')
RE_EDIT_REPL = re.compile(r'(?<![\w.])(edit|write)\(\s*[\x27"\x60]([^\x27"\x60]+)')
NONCODE_PATH = re.compile(r'/memory/|scratchpad|/tmp/|\.claude/|memory\.md|claude_job_dir|/reviews/')
RE_REQ = re.compile(r'mcp__(claude_ai_)?linear|mcp__plugin_slack|mcp__sentry|notion|mcp__claude_ai_figma|get_issue|list_comments')
RE_PR = re.compile(r'gh pr (create|edit|ready)|create-pr|git (commit|push)|--body-file')
RE_TOOL = re.compile(r'\.claude/|/memory/|skill\.md|settings\.json|"artifact|mcp__claude-artifacts|workflow|schedulewakeup')


def obj(x):
    return x if isinstance(x, dict) else {}


def blocks(x):
    return [b for b in x if isinstance(b, dict)] if isinstance(x, list) else []


def blob(x):
    return json.dumps(x, ensure_ascii=False).lower()


def req_signal(items):
    sig = set()
    for b in items:
        if b.get('type') != 'tool_use':
            continue
        n, inp = str(b.get('name', '')), obj(b.get('input'))
        if n in ('Edit', 'Write', 'NotebookEdit', 'MultiEdit'):
            p = str(inp.get('file_path', ''))
            if p and not NONCODE_PATH.search(p.lower()):
                sig.add('coding')
        if n == 'REPL':
            for m in RE_EDIT_REPL.finditer(str(inp.get('code', ''))):
                if not NONCODE_PATH.search(m.group(2).lower()):
                    sig.add('coding')
        if n in ('Skill', 'Agent'):
            target = str(inp.get('skill' if n == 'Skill' else 'subagent_type', '')).lower()
            if 'review' in target:
                sig.add('review')
            if 'qa' in target or (n == 'Skill' and 'playwright' in target):
                sig.add('qa')
        hay = n.lower() + ' ' + blob(inp)
        for pattern, category in ((RE_QA, 'qa'), (RE_REVIEW, 'review'), (RE_CHECK, 'checks')):
            if pattern.search(hay):
                sig.add(category)
    return sig


def pick(sig):
    return next((p for p in PRI if p in sig), None)


def prompt_class(text):
    t = re.sub(r'<system-reminder>.*?</system-reminder>', '', text, flags=re.S).lower().strip()
    if len(t) > 600 or 'session is being continued' in t or t.startswith('<artifact'):
        return None
    if re.search(r'pull-request-review|/code-review|pr-review-panel|/security-review|review (the |this |my |that )?(pr|pull request)|review #?\d{5}|pr #?\d{5}.*review', t):
        return 'review'
    if re.search(r'\b(go for|launch|run|do|start|proceed to|process to|continue|redo)( the| a| another)? (qa|playwright)\b|\bqa (it|this|that|pass|the|again|on)\b|did (we|you) qa|^qa\b|/qa|qa-planner', t):
        return 'qa'
    return None


def rest_sub(items):
    tools = [b for b in items if b.get('type') == 'tool_use']
    if not tools:
        return 'unclassified'
    s = ' '.join(str(b.get('name', '')).lower() + ' ' + blob(b.get('input', {})) for b in tools)
    if RE_REQ.search(s):
        return 'linear_slack_sentry'
    if RE_PR.search(s):
        return 'pr_git_admin'
    if RE_TOOL.search(s) or any(b.get('name') in ('Edit', 'Write') for b in tools):
        return 'tooling_memory_artifacts'
    return 'investigation'


def human_text(d):
    c = obj(d.get('message')).get('content')
    if isinstance(c, str):
        return c
    if isinstance(c, list):
        if any(b.get('type') == 'tool_result' for b in blocks(c)):
            return None
        return ' '.join(str(b.get('text', '')) for b in blocks(c) if b.get('type') == 'text')
    return None


def instant(s):
    if not isinstance(s, str):
        raise ValueError('timestamp must be a string')
    value = dt.datetime.fromisoformat(s.replace('Z', '+00:00'))
    return value.replace(tzinfo=dt.timezone.utc) if value.tzinfo is None else value.astimezone(dt.timezone.utc)


def agent_class(meta):
    at = str(meta.get('agentType', '')).lower()
    ds = str(meta.get('description', '')).lower()
    if 'qa' in at or re.search(r'\bqa\b|verify in (the )?browser|playwright', ds):
        return 'qa'
    if 'review' in at or re.search(r'\breview|audit|adversar', ds):
        return 'review'
    if re.search(r'implement|\bfix|apply|refactor|migrat|build|write|port\b|convert|split', ds):
        return 'coding'
    return None


def token_count(x):
    if x is None:
        return 0
    if type(x) is not int or x < 0:
        raise ValueError('invalid usage count')
    return x


def usage_values(u):
    cc = obj(u.get('cache_creation'))
    cw1h = token_count(cc.get('ephemeral_1h_input_tokens'))
    cw5 = token_count(cc.get('ephemeral_5m_input_tokens'))
    if u.get('cache_creation_input_tokens') is not None:
        cw = token_count(u['cache_creation_input_tokens'])
        if cw < cw1h:
            raise ValueError('invalid cache split')
        cw5 = cw - cw1h
    return {'in': token_count(u.get('input_tokens')), 'cw5': cw5, 'cw1h': cw1h,
            'cr': token_count(u.get('cache_read_input_tokens')), 'out': token_count(u.get('output_tokens'))}


def model_name(value):
    # Never emit arbitrary transcript strings.
    return value if isinstance(value, str) and re.fullmatch(r'claude-(?:opus|sonnet|haiku)-[a-z0-9.-]{1,48}', value) else 'unknown'


def analyze(root, since, until):
    totals = collections.defaultdict(collections.Counter)
    diagnostics = collections.Counter()
    seen = set()
    sessions = set()
    projects = sorted(root.rglob('*.jsonl'))
    files = [p for p in projects if not p.is_symlink() and p.resolve().is_relative_to(root)]
    files.sort(key=lambda p: ('subagents' in p.relative_to(root).parts, str(p)))
    for path in files:
        sub = 'subagents' in path.relative_to(root).parts
        rel = path.relative_to(root)
        session = tuple(rel.parts[:rel.parts.index('subagents')]) if sub else tuple(rel.with_suffix('').parts)
        meta = {}
        if sub:
            mp = path.with_suffix('.meta.json')
            if mp.is_file() and not mp.is_symlink() and mp.resolve().is_relative_to(root):
                try:
                    meta = obj(json.loads(mp.read_text(encoding='utf-8')))
                except (OSError, ValueError):
                    diagnostics['invalid_agent_metadata'] += 1
        turns = []
        current = None
        try:
            with path.open(encoding='utf-8', errors='replace') as stream:
                for line in stream:
                    try:
                        d = obj(json.loads(line))
                    except ValueError:
                        diagnostics['invalid_json_lines'] += 1
                        continue
                    t = d.get('type')
                    if t == 'user' and not d.get('isMeta'):
                        h = human_text(d)
                        if h and h.strip() and not h.startswith('<local-command'):
                            current = (h, {})
                            turns.append(current)
                            continue
                    if t != 'assistant':
                        continue
                    try:
                        stamp = instant(d.get('timestamp'))
                    except (ValueError, OverflowError):
                        diagnostics['invalid_timestamp'] += 1
                        continue
                    if not since <= stamp < until:
                        continue
                    rid = d.get('requestId') or d.get('uuid')
                    if not isinstance(rid, str) or not rid:
                        diagnostics['missing_request_id'] += 1
                        continue
                    if current is None:
                        current = (str(meta.get('description', '')), {})
                        turns.append(current)
                    m = obj(d.get('message'))
                    r = current[1].setdefault(rid, {'blocks': [], 'usage': {}, 'model': None})
                    r['blocks'].extend(blocks(m.get('content')))
                    if m.get('model'):
                        r['model'] = m['model']
                    if obj(m.get('usage')):
                        r['usage'] = m['usage']
        except OSError:
            diagnostics['unreadable_files'] += 1
            continue
        diagnostics['files_read'] += 1
        for i, (prompt, reqs) in enumerate(turns):
            pc = agent_class(meta) if sub and i == 0 else prompt_class(prompt)
            sigs = {rid: pick(req_signal(r['blocks'])) for rid, r in reqs.items()}
            cnt = collections.Counter(s for s in sigs.values() if s)
            if pc:
                tc, why = pc, 'prompt'
            elif cnt.get('coding'):
                tc, why = 'coding', 'turnsig'
            elif cnt:
                tc, why = cnt.most_common(1)[0][0], 'turnsig'
            else:
                tc, why = 'rest', 'none'
            for rid, r in reqs.items():
                if rid in seen:
                    diagnostics['duplicate_requests'] += 1
                    continue
                if not r['usage']:
                    diagnostics['missing_usage'] += 1
                    continue
                try:
                    vals = usage_values(r['usage'])
                except ValueError:
                    diagnostics['invalid_usage'] += 1
                    continue
                seen.add(rid)
                sessions.add(session)
                s = sigs[rid]
                cls = s if s and s != 'checks' else tc
                if s == 'checks' and tc in ('coding', 'rest'):
                    cls = 'checks'
                wt = sum(vals[k] * W[k] for k in W)
                if cls == 'rest':
                    totals['_restsub'][rest_sub(r['blocks'])] += wt
                totals['_why'][cls + ':' + ('own' if s and cls == s else why)] += wt
                totals[cls].update(vals)
                totals[cls]['raw'] += sum(vals.values())
                totals[cls]['wt'] += wt
                totals[cls]['reqs'] += 1
                totals[cls]['m:' + model_name(r['model'])] += wt
                totals['_sub' if sub else '_main'][cls] += wt
    return {'since': since.isoformat(), 'until_exclusive': until.isoformat(), 'weights': W,
            'totals': {k: dict(v) for k, v in totals.items()}, 'nsess': len(sessions),
            'diagnostics': dict(diagnostics)}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--root', type=Path, default=Path(os.environ.get('CLAUDE_CONFIG_DIR') or '~/.claude').expanduser() / 'projects')
    p.add_argument('--since', help='Inclusive ISO date/time (UTC if no timezone); defaults to seven days ago')
    p.add_argument('--until', help='Exclusive ISO date/time; defaults to now')
    a = p.parse_args()
    try:
        until = instant(a.until) if a.until else dt.datetime.now(dt.timezone.utc)
        since = instant(a.since) if a.since else until - dt.timedelta(days=7)
    except (ValueError, OverflowError):
        p.error('invalid ISO date/time')
    root = a.root.expanduser().resolve()
    if not root.is_dir() or since >= until:
        p.error('missing transcript directory or invalid date range')
    print(json.dumps(analyze(root, since, until), indent=2, sort_keys=True))


if __name__ == '__main__':
    main()
