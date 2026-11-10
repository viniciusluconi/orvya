#!/usr/bin/env python3
"""Para cada linha alvo, mostra a transação (Db::tx/Db::adminTx/->transaction) que a envolve, por casamento de chaves/parênteses.
Uso: lock_ctx.py arquivo.php linha [linha...]"""
import re, sys
src = open(sys.argv[1]).read()
lines = src.splitlines(True)
offs = [0]
for l in lines: offs.append(offs[-1] + len(l))
def span(start):
    # do '(' de abertura até o ')' correspondente
    i = src.index('(', start); d = 0
    for j in range(i, len(src)):
        if src[j] == '(': d += 1
        elif src[j] == ')':
            d -= 1
            if d == 0: return i, j
    return i, len(src)
txs = []
for m in re.finditer(r'(Db::tx|Db::adminTx|->transaction|function\s+\w+)\s*\(', src):
    kind = m.group(1)
    if kind.startswith('function'):
        # corpo da função
        b = src.find('{', m.end()); d = 0
        for j in range(b, len(src)):
            if src[j] == '{': d += 1
            elif src[j] == '}':
                d -= 1
                if d == 0: break
        txs.append((kind, m.start(), j))
    else:
        a, b = span(m.start()); txs.append((kind, m.start(), b))
for ln in map(int, sys.argv[2:]):
    pos = offs[ln-1]
    enc = [t for t in txs if t[1] <= pos <= t[2]]
    fn = [t for t in enc if t[0].startswith('function')]
    tx = [t for t in enc if not t[0].startswith('function')]
    f = fn[-1][0] if fn else '?'
    t = ', '.join(f"{k}@{src.count(chr(10),0,s)+1}" for k, s, e in tx) or 'NENHUMA'
    print(f"{ln}: {lines[ln-1].strip()[:90]} | {f} | tx: {t}")
