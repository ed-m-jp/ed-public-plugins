import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest

from tokens import analyze, instant, usage_values


class TokenTests(unittest.TestCase):
    def test_usage(self):
        self.assertEqual(usage_values({'input_tokens': 10, 'cache_creation_input_tokens': 30,
            'cache_creation': {'ephemeral_1h_input_tokens': 20}, 'cache_read_input_tokens': 100,
            'output_tokens': 4}), {'in': 10, 'cw5': 10, 'cw1h': 20, 'cr': 100, 'out': 4})

    def test_local_aggregate(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            project = root / 'project-secret'
            project.mkdir()
            sub = project / 'session-secret' / 'subagents'
            sub.mkdir(parents=True)
            def write(p, items):
                p.write_text('\n'.join(json.dumps(x) for x in items) + '\n', encoding='utf-8')
            def record(rid, timestamp, tool=None):
                return {'type': 'assistant', 'timestamp': timestamp, 'requestId': rid,
                    'message': {'model': 'claude-sonnet-5-6', 'usage': {'input_tokens': 10, 'output_tokens': 2},
                                'content': [tool] if tool else []}}
            a = record('r1', '2026-12-04T00:00:00Z',
                       {'type': 'tool_use', 'name': 'Edit', 'input': {'file_path': 'app.php'}})
            b = record('r2', '2026-12-04T01:00:00Z')
            write(project / 'session-secret.jsonl', [
                {'type': 'user', 'message': {'content': 'private prompt secret'}}, a, a,
                record('before', '2026-12-03T23:59:59Z'), record('after', '2026-12-05T00:00:00Z')])
            write(sub / 'agent.jsonl', [a, b])
            (sub / 'agent.meta.json').write_text(json.dumps({'agentType': 'qa-agent'}))
            result = analyze(root, instant('2026-12-04'), instant('2026-12-05'))
            t = result['totals']
            self.assertEqual(t['coding']['reqs'], 1)
            self.assertEqual(t['qa']['reqs'], 1)
            self.assertEqual(t['coding']['wt'], 20)
            self.assertEqual(t['_main']['coding'], 20)
            self.assertEqual(t['_sub']['qa'], 20)
            self.assertEqual(result['nsess'], 1)
            self.assertEqual(result['diagnostics']['duplicate_requests'], 1)
            self.assertNotIn('secret', json.dumps(result))
            self.assertNotIn('r1', json.dumps(result))

    def test_empty(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(analyze(Path(d), instant('2026-12-04'), instant('2026-12-05'))['nsess'], 0)


if __name__ == '__main__':
    unittest.main()
