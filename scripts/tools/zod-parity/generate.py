#!/usr/bin/env python3
"""Gera as fixtures do teste de paridade Zod × Schema PHP (tests/Feature/ParidadeContratosTest.php).

O teste roda só em PHP (CI sem Node). Este gerador executa, com Node, os schemas zod ORIGINAIS sobre uma amostra
estratificada dos corpora da revisão funcional e grava a resposta esperada de cada caso. Também grava o resultado de
`new URL()` (parser WHATWG do Node) para um corpus de URLs.

Uso (na raiz do orvya-php, com Node 22 no host):
    python3 scripts/tools/zod-parity/generate.py

Requisitos: o harness da revisão (`review/contratos-rotina/harness`), que contém a cópia dos schemas originais
(`shared/`, empacotados em `shared.cjs`), o zod 4.6.7 do lockfile original e o `run_ts.cjs`. Para atualizar os
schemas de referência, recopie `packages/shared/src` do original para `shared/` e reempacote com o `esbuild` da
mesma pasta (veja `review/contratos-rotina/harness`). Depois de regenerar, rode o teste: divergências novas devem
ser corrigidas ou registradas, com motivo, em `accepted.json`.
"""
import hashlib, itertools, json, os, subprocess, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..'))
HARNESS = os.path.join(ROOT, 'review/contratos-rotina/harness')
CORPORA = [
    'review/contratos-rotina/harness/cases_all.json',
    'review/contratos-plataforma/harness/cases1.json',
    'review/contratos-plataforma/harness/cases2.json',
    'review/contratos-plataforma/harness/cases_num.json',
    'review/contratos-plataforma/harness/cases_url.json',
]
OUT = os.path.join(ROOT, 'backend/tests/Fixtures/zod-parity')
PER_KEY = 4          # casos por (schema, campo), escolhendo resultados distintos do zod
# Schemas de recursos removidos por decisão do responsável (11/2026: módulo Ops e administração de banco de dados no
# Super Admin). Os corpora ainda os trazem; a fixture não, porque o PHP não tem mais o schema equivalente.
REMOVED_PHP = ('App\\Modules\\Ops\\Schemas::', 'App\\Modules\\Superadmin\\Schemas::database')
MAX_INPUT = 2048     # bytes do JSON de entrada


def run_ts(cases):
    tmp = os.path.join(OUT, '.tmp-cases.json')
    json.dump(cases, open(tmp, 'w'))
    try:
        return json.loads(subprocess.check_output(['node', os.path.join(HARNESS, 'run_ts.cjs'), tmp], cwd=HARNESS))
    finally:
        os.remove(tmp)


def signature(r):
    if 'error' in r:
        return 'error'
    if r['success']:
        return 'ok'
    return 'fail:' + ','.join(sorted({i['path'] for i in r['issues']}))


def case_id(c):
    raw = json.dumps([c['ts'], c['php'], c.get('name', ''), c.get('input')], sort_keys=True, ensure_ascii=False)
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


# Casos que divergiam antes das correções da revisão (saída de diff.py, com a entrada completa): entram todos,
# para que a fixture detecte a volta de qualquer defeito já corrigido.
REGRESSION = [
    'review/correcoes/antes_rotina.txt', 'review/correcoes/antes_plat_cases1.txt', 'review/correcoes/antes_plat_cases2.txt',
    'review/correcoes/antes_plat_cases_num.txt', 'review/correcoes/antes_plat_cases_url.txt',
]


def regression_keys():
    keys = set()
    for path in REGRESSION:
        full = os.path.join(ROOT, path)
        if not os.path.exists(full):
            continue
        for line in open(full, encoding='utf8'):
            if not line.startswith('DIVERGE '):
                continue
            # "DIVERGE <campo> <schema TS> <entrada JSON>"; o campo pode estar vazio.
            rest = line[len('DIVERGE '):].rstrip('\n')
            brace = min([i for i in (rest.find(' {'), rest.find(' [')) if i >= 0] or [len(rest)])
            head, raw = rest[:brace], rest[brace + 1:]
            parts = head.split(' ')
            try:
                keys.add((parts[-1], json.dumps(json.loads(raw), sort_keys=True, ensure_ascii=False)))
            except ValueError:
                continue
    return keys


def schemas():
    picked = []
    regression = regression_keys()
    for path in CORPORA:
        cases = [c for c in json.load(open(os.path.join(ROOT, path))) if len(json.dumps(c.get('input'), ensure_ascii=False)) <= MAX_INPUT and not c['php'].startswith(REMOVED_PHP)]
        results = run_ts(cases)
        for c, r in zip(cases, results):
            if 'error' not in r and (c['ts'], json.dumps(c.get('input'), sort_keys=True, ensure_ascii=False)) in regression:
                picked.append({'id': case_id(c), 'ts': c['ts'], 'php': c['php'], 'name': c.get('name', ''), 'input': c.get('input'), 'expected': r})
        groups = {}
        for c, r in zip(cases, results):
            if 'error' in r:
                continue
            groups.setdefault((c['ts'], c.get('name', '')), []).append((c, r))
        for key in sorted(groups):
            seen = set()
            rows = sorted(groups[key], key=lambda cr: case_id(cr[0]))
            # Primeiro um caso de cada resultado distinto do zod, depois completa até PER_KEY.
            first = []
            for c, r in rows:
                if signature(r) not in seen:
                    seen.add(signature(r))
                    first.append((c, r))
            rest = [cr for cr in rows if cr not in first]
            for c, r in (first + rest)[:PER_KEY]:
                picked.append({'id': case_id(c), 'ts': c['ts'], 'php': c['php'], 'name': c.get('name', ''), 'input': c.get('input'), 'expected': r})
    unique = {c['id']: c for c in picked}
    return sorted(unique.values(), key=lambda c: c['id'])


def urls():
    schemes = ['http', 'https', 'HTTPS', 'ftp', 'ws', 'file', 'mailto', 'javascript', 'foo', 'git+ssh', '1http', '']
    seps = ['://', ':', ':/', ':///', ':\\\\', '']
    hosts = ['a.com', 'localhost', 'A.COM', 'a.', 'a..com', '.com', '-a.com', 'a_b.com', 'xn--.com', 'xn--nxasmq6b.com', 'é.com', 'ex%41mple.com',
             'ex%zzmple.com', 'exa mple.com', 'a\x00b.com', 'a<b.com', 'a^b.com', '999.1.1.1', '1.2.3.4', '1.2.3', '52998224725', '4294967295',
             '4294967296', '0x7f.1', '0X10', '0x', '017.0.0.1', '08.1.1.1', '1e3', '1.2.3.4.5', '1.2.3.4.', '256.0.0.1', '1.2.65536', '[::1]', '[::1',
             '[::ffff:1.2.3.4]', '[fe80::1%25eth0]', '[gggg::]', '', 'user@a.com', 'user:pa ss@a.com', '@a.com', 'user@', 'a.com:', 'a.com:065535',
             'a.com:65536', 'a.com:x', ':80', 'C:', '😀.com', '😀' * 64, '😀' * 300, 'a' * 64 + '.com', 'a' * 300, 'x。y.com', 'a‍b.com']
    tails = ['', '/a b', '?x=<>', '\\b', '/\t']
    corpus = sorted({s + sep + h + t for s, sep, h, t in itertools.product(schemes, seps, hosts, tails)} | {
        'exemplo', 'www.exemplo.com.br', ' https://a.com ', 'https://ex\nample.com', 'mailto:a@b.com', 'data:text/plain,oi'})
    script = 'let s="";process.stdin.setEncoding("utf8");process.stdin.on("data",d=>s+=d).on("end",()=>{process.stdout.write(JSON.stringify(JSON.parse(s).map(u=>{try{new URL(u);return true}catch{return false}})))})'
    # `new URL()`, e não `URL.canParse`: no Node 22.23.4 o canParse passa a recusar hosts com acento após milhares de chamadas.
    valid = json.loads(subprocess.run(['node', '-e', script], input=json.dumps(corpus).encode(), capture_output=True, check=True).stdout)
    return [{'url': u, 'valid': v} for u, v in zip(corpus, valid)]


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    s = schemas()
    json.dump(s, open(os.path.join(OUT, 'schemas.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    u = urls()
    json.dump(u, open(os.path.join(OUT, 'urls.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    print(f'{len(s)} casos de schema, {len(u)} URLs em {os.path.relpath(OUT, ROOT)}')
