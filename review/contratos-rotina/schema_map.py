#!/usr/bin/env python3
"""Cruza bodySchema/querySchema do inventário original com o que o método PHP passa a body()/query()."""
import json, re, sys, os
ROOT='/root/orvya-php'
MODS=sys.argv[1].split(',') if len(sys.argv)>1 else ['auth','me','office','tenants','workspace','contacts','matters','consultations','activities','kanban','workflows','alerts','dashboards','reports','search','ical','portal']
inv=json.load(open(f'{ROOT}/docs/inventario/rotas.json'))
raw=open(f'{ROOT}/review/routes.raw').read(); raw=raw[raw.index('{"routes"'):]
php=json.loads(raw)['routes']
def norm(p): return re.sub(r'\{[^}]+\}|:[A-Za-z_]+','{}',p.strip('/'))
pmap={(r['method'],norm(r['uri'][len('api/v1/'):])):r['action'] for r in php}
src_cache={}
def method_src(action):
    cls,meth=action.split('@'); path=ROOT+'/backend/app/'+cls[4:].replace('\\','/')+'.php'
    if path not in src_cache: src_cache[path]=open(path).read() if os.path.exists(path) else ''
    s=src_cache[path]
    m=re.search(r'function\s+'+re.escape(meth)+r'\s*\(',s)
    if not m: return None
    i=s.index('{',m.end()); depth=0
    for j in range(i,len(s)):
        if s[j]=='{': depth+=1
        elif s[j]=='}':
            depth-=1
            if depth==0: return s[m.start():j+1]
def calls(src,fn):
    out=[]
    for m in re.finditer(r'\$this->'+fn+r'\(',src or ''):
        depth=1;j=m.end()
        while depth and j<len(src):
            if src[j]=='(': depth+=1
            elif src[j]==')': depth-=1
            j+=1
        out.append(re.sub(r'\s+',' ',src[m.end():j-1]))
    return out
for r in inv:
    f=r['file']
    if not f.startswith('apps/api/src/modules/'): continue
    mod=f.split('/')[4]
    if mod not in MODS: continue
    key=(r['method'],norm(r['path']))
    act=pmap.get(key)
    src=method_src(act) if act else None
    b=calls(src,'body'); q=calls(src,'query')
    print(f"{mod}\t{r['method']} {r['path']}\tTS body={r['bodySchema']} query={r['querySchema']}\tPHP {act.split(chr(92))[-1] if act else 'MISSING'} body={b} query={q}")
