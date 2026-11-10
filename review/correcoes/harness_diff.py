#!/usr/bin/env python3
"""Compara Zod original × Schema PHP depois das correções, ignorando só a tradução das mensagens padrão (REV-024).

Uso: harness_diff.py <dir-do-harness> <casos.json>
Uma divergência de mensagem é ignorada quando a mensagem do zod é a padrão em inglês ("Too small…", "Invalid…")
e o caminho é o mesmo dos dois lados. Aceitação, dados transformados, caminhos e mensagens próprias continuam comparados.
"""
import json, os, re, subprocess, sys

H, path = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
cases = json.load(open(path))
ts = json.loads(subprocess.check_output(['node', f'{H}/run_ts.cjs', path], cwd=H))
code = open(f'{H}/run_php.php').read().replace('<?php', '', 1)
# Entrada decodificada como a API decodifica o corpo depois do REV-016 (`{}` × `[]` distintos).
assert 'json_decode(stream_get_contents(STDIN), true)' in code
code = code.replace('json_decode(stream_get_contents(STDIN), true)', 'App\\Core\\Validation\\JsonShape::decode(stream_get_contents(STDIN))')
php = []
for i in range(0, len(cases), 4000):
    chunk = json.dumps(cases[i:i + 4000]).encode()
    r = subprocess.run(['docker', 'compose', '--project-directory', '/root/orvya-php', 'exec', '-T', 'app', 'php', '-d', 'memory_limit=1G', '-r', code], input=chunk, capture_output=True, cwd='/root/orvya-php')
    php += json.loads(r.stdout)

DEFAULT_EN = re.compile(r'^(Too (small|big)|Invalid (input|option|string|discriminator|key|value|email|URL|UUID|ISO|number)|Unrecognized key)')


def norm(v):
    if isinstance(v, dict):
        return {k: norm(x) for k, x in v.items()} if v else 'EMPTY'
    if isinstance(v, list):
        return [norm(x) for x in v] if v else 'EMPTY'
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return v


def key(r):
    if 'error' in r:
        return ('error', r['error'])
    if r['success']:
        return ('ok', norm(r['data']))
    return ('fail', sorted((i['path'], '*' if DEFAULT_EN.match(i['message']) else i['message']) for i in r['issues']))


def key_php(r, ts_issues):
    if 'error' in r or r['success']:
        return key(r)
    # Mensagem padrão traduzida: vale como igual quando o zod usou a padrão no mesmo caminho.
    default_paths = {i['path'] for i in ts_issues if DEFAULT_EN.match(i['message'])}
    return ('fail', sorted((i['path'], '*' if i['path'] in default_paths and not any(i['message'] == t['message'] for t in ts_issues if t['path'] == i['path']) else i['message']) for i in r['issues']))


n = 0
by_name = {}
for c, a, b in zip(cases, ts, php):
    ka = key(a)
    kb = key_php(b, a.get('issues', []) if not a.get('success', True) and 'error' not in a else [])
    if ka != kb:
        n += 1
        name = c.get('name', '') or c.get('ts', '')
        by_name.setdefault(name, 0)
        by_name[name] += 1
        print('DIVERGE', name, c['ts'], json.dumps(c.get('input'), ensure_ascii=False)[:300])
        print('   TS :', json.dumps(a, ensure_ascii=False)[:500])
        print('   PHP:', json.dumps(b, ensure_ascii=False)[:500])
print(f'{len(cases)} casos, {n} divergências')
