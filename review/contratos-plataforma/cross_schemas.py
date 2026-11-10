#!/usr/bin/env python3
"""Cruza bodySchema/querySchema/upload do inventário original com o método PHP correspondente."""
import json, re, sys, os
ROOT='/root/orvya-php'
mods=set('documents signatures publications monitors search-api calculations financial billing charges asaas efi plans coupons subscription acquisition superadmin ops install health'.split())
orig=json.load(open(f'{ROOT}/docs/inventario/rotas.json'))
t=open(f'{ROOT}/review/routes.raw').read(); php=json.loads(t[t.index('{"routes"'):])['routes']
def norm(p): return re.sub(r'\{[^}]+\}|:[A-Za-z_]+',':p',p.replace('/api/v1','').rstrip('/') or '/')
pmap={(x['method'],norm('/'+x['uri'].lstrip('/'))):x['action'] for x in php}
def method_src(action):
    cls,meth=action.split('@'); f=ROOT+'/backend/app/'+cls.replace('App\\','').replace('\\','/')+'.php'
    s=open(f).read(); m=re.search(r'function\s+'+meth+r'\s*\(',s)
    if not m: return '??'
    i=s.index('{',m.end()); d=0
    for j in range(i,len(s)):
        if s[j]=='{': d+=1
        elif s[j]=='}':
            d-=1
            if d==0: return re.sub(r'\s+',' ',s[i+1:j]).strip()
for x in orig:
    m=x['file'].split('/modules/')[1].split('/')[0] if '/modules/' in x['file'] else ''
    if m not in mods: continue
    if not (x['bodySchema'] or x['querySchema'] or x['upload']): continue
    a=pmap.get((x['method'],norm(x['path'])))
    src=method_src(a) if a else 'SEM ROTA'
    print(f"{m} {x['method']} {x['path']} | B={x['bodySchema']} Q={x['querySchema']} U={x['upload']}\n   -> {a.split(chr(92))[-1] if a else ''}: {src[:400]}")
