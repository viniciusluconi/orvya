#!/usr/bin/env python3
"""Procura no JSON das respostas: datas sem ms/Z, decimais com zeros à direita, chaves snake_case, números grandes, etc."""
import json,re,sys,glob,collections
iso=re.compile(r'^\d{4}-\d{2}-\d{2}T'); good=re.compile(r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$')
dec0=re.compile(r'^-?\d+\.\d*0$')
for f in sorted(sys.argv[1:]):
    t=open(f).read().rsplit('\nHTTP',1)[0]
    try: d=json.loads(t)
    except Exception: continue
    hits=collections.Counter()
    def walk(o,p):
        if isinstance(o,dict):
            for k,v in o.items():
                if '_' in k and not k.startswith('_') and not k.isupper(): hits[f'snake {p}.{k}']+=1
                walk(v,p+'.'+k)
        elif isinstance(o,list):
            for x in o[:50]: walk(x,p+'[]')
        elif isinstance(o,str):
            if iso.match(o) and not good.match(o): hits[f'data {p}={o}']+=1
            if dec0.match(o): hits[f'dec0 {p}={o}']+=1
        elif isinstance(o,float): hits[f'float {p}={o}']+=1
    walk(d,'')
    if hits: print(f.split('/')[-1], dict(list(hits.items())[:12]))
