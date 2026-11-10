#!/usr/bin/env python3
"""Roda os casos nos dois lados (Zod original x Schema PHP) e lista divergências. Uso: diff.py casos.json"""
import json, subprocess, sys, base64, os
H = os.path.dirname(os.path.abspath(__file__))
path = sys.argv[1]
cases = json.load(open(path))
ts = json.loads(subprocess.check_output(['node', f'{H}/run_ts.cjs', path], cwd=H))
code = open(f'{H}/run_php.php').read().replace('<?php', '', 1)
php = []
for i in range(0, len(cases), 4000):
    chunk = json.dumps(cases[i:i+4000]).encode()
    r = subprocess.run(['docker', 'compose', '--project-directory', '/root/orvya-php', 'exec', '-T', 'app', 'php', '-d', 'memory_limit=1G', '-r', code], input=chunk, capture_output=True, cwd='/root/orvya-php')
    try:
        php += json.loads(r.stdout)
    except Exception:
        sys.stderr.write(f'chunk {i}: rc={r.returncode} out={r.stdout[:500]!r} err={r.stderr[:1500]!r}\n'); raise
def norm(v):
    if isinstance(v, dict):
        return {k: norm(x) for k, x in v.items()} if v else 'EMPTY'
    if isinstance(v, list):
        return [norm(x) for x in v] if v else 'EMPTY'
    if isinstance(v, float) and v.is_integer(): return int(v)
    return v
def key(r):
    if 'error' in r: return ('error', r['error'])
    if r['success']: return ('ok', norm(r['data']))
    return ('fail', sorted((i['path'], i['message']) for i in r['issues']))
n = 0
for c, a, b in zip(cases, ts, php):
    if key(a) != key(b):
        n += 1
        print('DIVERGE', c.get('name', ''), c['ts'], json.dumps(c.get('input'), ensure_ascii=False))
        print('   TS :', json.dumps(a, ensure_ascii=False)[:600])
        print('   PHP:', json.dumps(b, ensure_ascii=False)[:600])
print(f'{len(cases)} casos, {n} divergências')
