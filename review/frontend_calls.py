#!/usr/bin/env python3
"""Cruza as chamadas HTTP do frontend (api.get/post/... e fetch para /api/v1) com as rotas do Laravel.
Uso: python3 review/frontend_calls.py review/routes.raw
"""
import json, os, re, sys, collections

raw = open(sys.argv[1]).read()
cur = json.loads(raw[raw.index('{"routes"'):])
SRC = 'frontend/apps/web/src'

def norm(p):
    p = re.sub(r'^/?api/v1', '', p)
    p = p.split('?')[0]
    p = '/' + p.lstrip('/')
    p = p.rstrip('/') or '/'
    p = re.sub(r'\$\{[^}]*\}', '{}', p)
    p = re.sub(r'\{[^}]+\}', '{}', p)
    return p

routes = collections.defaultdict(set)
for r in cur['routes']:
    routes[norm(r['uri'])].add(r['method'])

def match(method, path):
    segs = path.split('/')
    for rp, ms in routes.items():
        rs = rp.split('/')
        if len(rs) != len(segs):
            continue
        if all(a == b or a == '{}' or b == '{}' for a, b in zip(rs, segs)):
            if method in ms or method == '*':
                return True
    return False

CALL = re.compile(r"\bapi\.(get|post|put|patch|delete|del|download|downloadPost|pdf|openPdf|response|upload|stream)\s*(?:<[^>()]*(?:<[^>]*>[^>()]*)*>)?\s*\(\s*(?:'([A-Z]+)'\s*,\s*)?([`'\"])(.*?)\3", re.S)
FETCH = re.compile(r"([`'\"])(/api/v1/[^`'\"]*)\1")
METHOD_OF = {'get': 'GET', 'post': 'POST', 'put': 'PUT', 'patch': 'PATCH', 'delete': 'DELETE', 'del': 'DELETE', 'download': 'GET', 'pdf': 'GET', 'openPdf': 'GET', 'downloadPost': 'POST', 'upload': 'POST', 'stream': 'GET'}

calls = []
for root, _, files in os.walk(SRC):
    for f in files:
        if not f.endswith(('.ts', '.tsx')) or '.test.' in f:
            continue
        path = os.path.join(root, f)
        txt = open(path, encoding='utf8').read()
        for m in CALL.finditer(txt):
            fn, explicit, _, p = m.groups()
            if '/' not in p:
                continue
            method = explicit or METHOD_OF.get(fn, '*')
            line = txt[:m.start()].count('\n') + 1
            calls.append((method, p, f'{path}:{line}', fn))
        for m in FETCH.finditer(txt):
            line = txt[:m.start()].count('\n') + 1
            calls.append(('*', m.group(2), f'{path}:{line}', 'literal'))

bad = []
dyn = []
for method, p, where, fn in calls:
    n = norm(p)
    if n.startswith('/{}') or n == '/{}':
        dyn.append((method, p, where))
        continue
    if not match(method, n):
        bad.append((method, p, where, fn))

print(f'chamadas: {len(calls)} | sem rota: {len(bad)} | caminho totalmente dinâmico: {len(dyn)}')
print('\n## Sem rota correspondente')
for b in sorted(set(bad)):
    print('-', *b)
print('\n## Caminhos dinâmicos (revisar à mão)')
for d in sorted(set(dyn)):
    print('-', *d)
