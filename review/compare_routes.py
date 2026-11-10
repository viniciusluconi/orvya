#!/usr/bin/env python3
"""Compara rotas do Laravel (orvya:routes) com o inventário original (docs/inventario/rotas.json).

Diferente de scripts/tools/coverage.mjs, este script:
- infere o status padrão (POST 201, demais 200) dos dois lados antes de comparar;
- detecta rotas sombreadas (rota com parâmetro registrada antes de rota fixa no mesmo método);
- detecta chaves duplicadas.
Uso: python3 review/compare_routes.py review/routes.raw
"""
import json, re, sys, collections

raw = open(sys.argv[1]).read()
cur = json.loads(raw[raw.index('{"routes"'):])
orig = json.load(open('docs/inventario/rotas.json'))
manual = {}
try:
    manual = json.load(open('docs/inventario/estados.json'))
except Exception:
    pass

def norm(p):
    p = re.sub(r'^/?api/v1', '', p)
    p = '/' + p.lstrip('/')
    p = p.rstrip('/') or '/'
    p = re.sub(r':[A-Za-z0-9_]+', '{}', p)
    p = re.sub(r'\{[^}]+\}', '{}', p)
    return p

def mod(f):
    m = re.search(r'modules/([^/]+)/', f or '')
    return m.group(1) if m else 'core'

FLAGS = ['public', 'noTenant', 'duringInstall', 'skipCsrf', 'allowReadOnly', 'allowImpersonationWrite', 'portal', 'anySession', 'office', 'platform']
lar = {}
dups = []
for r in cur['routes']:
    k = (r['method'], norm(r['uri']))
    if k in lar:
        dups.append(k)
    lar[k] = r

out = collections.defaultdict(list)
seen = set()
for r in orig:
    method = 'GET' if r['method'] == 'SSE' else r['method']
    k = (method, norm(r['path']))
    seen.add(k)
    name = mod(r['file'])
    if manual.get(name, '').startswith(('fora do escopo', 'removido')):
        continue
    f = lar.get(k)
    if not f:
        out['missing'].append(f'{method} {r["path"]} ({name})')
        continue
    diffs = []
    for fl in FLAGS:
        a = r.get(fl) or None
        b = f.get(fl) or None
        if a != b:
            diffs.append(f'{fl}: {a!r} -> {b!r}')
    if (r.get('platformAreas') or None) != (f.get('platformAreas') or None):
        diffs.append(f'platformAreas: {r.get("platformAreas")} -> {f.get("platformAreas")}')
    default = 201 if method == 'POST' else 200
    so = int(r['status']) if r.get('status') not in (None, '') else default
    sl = f['status'] if f.get('status') is not None else default
    if r['method'] == 'SSE':
        so = sl
    if so != sl:
        diffs.append(f'status: {so} -> {sl}')
    if diffs:
        out['mismatch'].append(f'{method} {r["path"]} [{f["action"].replace("App\\\\Modules\\\\", "")}]: ' + '; '.join(diffs))

for k, r in lar.items():
    if k not in seen:
        out['extra'].append(f'{k[0]} {k[1]} -> {r["action"]}')

# Sombreamento: Laravel casa na ordem de registro; {x} casa [^/]+
by_method = collections.defaultdict(list)
for r in cur['routes']:
    by_method[r['method']].append(r)
for method, rs in by_method.items():
    for i, r in enumerate(rs):
        segs = norm(r['uri']).split('/')
        if '{}' in segs:
            continue
        for prev in rs[:i]:
            ps = norm(prev['uri']).split('/')
            if len(ps) == len(segs) and all(a == '{}' or a == b for a, b in zip(ps, segs)):
                out['shadowed'].append(f'{method} {r["uri"]} sombreada por {prev["uri"]} ({prev["action"]})')
                break

for k in dups:
    out['duplicate'].append(f'{k}')

handlers = set(cur['handlers'])
crons = {c['name']: c for c in cur['crons']}
ojobs = json.load(open('docs/inventario/jobs.json'))
for j in ojobs:
    if j['kind'] == 'enqueue':
        if j['name'] not in handlers:
            out['enqueue_without_handler'].append(f'{j["name"]} ({j["file"]})')
        continue
    if manual.get(mod(j['file']), '').startswith(('fora do escopo', 'removido')):
        continue
    if j['name'] not in handlers:
        out['job_missing'].append(f'{j["kind"]} {j["name"]}')
    if j['kind'] == 'cron':
        c = crons.get(j['name'])
        if not c:
            out['cron_missing'].append(j['name'])
        elif c.get('pattern') != j['pattern']:
            out['cron_pattern'].append(f'{j["name"]}: {j["pattern"]} -> {c.get("pattern")}')
ocrons = {j['name'] for j in ojobs if j['kind'] == 'cron'}
for n in crons:
    if n not in ocrons:
        out['cron_extra'].append(n)

print(json.dumps({k: len(v) for k, v in out.items()}, indent=1))
for k, v in out.items():
    print(f'\n## {k} ({len(v)})')
    for x in v:
        print('-', x)
print('\ncrons registrados:', len(crons), '| handlers:', len(handlers), '| rotas laravel:', len(cur['routes']), '| originais:', len(orig))
print('exemplo cron:', json.dumps(next(iter(crons.values())), ensure_ascii=False))
