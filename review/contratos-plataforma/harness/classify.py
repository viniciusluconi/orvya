#!/usr/bin/env python3
"""Classifica divergências de diff.py: ACEITE (sucesso difere), DADOS (ambos ok, dados diferem), CAMPOS (falham em campos diferentes), MSG (só mensagem)."""
import sys,json,re,collections
IGN={'assistantEnabled','assistantGuidance'}
L=open(sys.argv[1]).read().split('\n'); out=collections.defaultdict(list)
def strip(d):
    if isinstance(d,dict): return {k:strip(v) for k,v in d.items() if k not in IGN}
    if isinstance(d,list): return [strip(x) for x in d]
    return d
for i in range(len(L)):
    if not L[i].startswith('DIVERGE'): continue
    ts=json.loads(L[i+1].split(':',1)[1]); ph=json.loads(L[i+2].split(':',1)[1])
    if '\U0001F600' in L[i] or 'error' in ts or 'error' in ph: continue
    if ts['success']!=ph['success']: c='ACEITE'
    elif ts['success']:
        if strip(ts['data'])==strip(ph['data']): continue
        c='DADOS'
    else:
        p1=sorted(set(x['path'] for x in ts['issues'])); p2=sorted(set(x['path'] for x in ph['issues']))
        c='CAMPOS' if p1!=p2 else 'MSG'
    out[c].append(L[i:i+3])
for c,v in out.items():
    print(f'#### {c}: {len(v)}')
    seen=collections.Counter()
    for b in v:
        k=b[0].split()[1:3]; seen[tuple(k)]+=1
        if seen[tuple(k)]<=int(sys.argv[2] if len(sys.argv)>2 else 2): print('\n'.join(x[:700] for x in b))
    print('  por campo:', dict(seen))
