import json,sys,copy
exec(open('/root/orvya-php/review/contratos-plataforma/harness/'+sys.argv[2]).read())
EMO='\U0001F600'
PALETTE=['__ABSENT__',None,'','   ',' x ','abc','0','1','2','-1','1.5','1e3',' 7 ','0x10',0,1,2,-1,1.5,True,False,'true','false','1',[],{},['a'],['a','a'],'a,b',
 D,'2026-02-30','2026-3-1','10/03/2026',DT,'2026-03-10T10:00:00Z','2026-03-10T10:00:00','2026-03-10T10:00:00.123456Z','2026-03-10T10:00:00Z\n','2026-03-10\n',
 'A@B.COM','a@b.com\n',' a@b.com ','a..b@c.com','MALE','male','x'*2,'99:99','23:59','24:00','https://x','http://a b','javascript:x','SP','sp','ACTIVE','00000000000','529.982.247-25','52998224725','11222333000181',
 'UTC','america/sao_paulo','Etc/GMT+3','+03:00',' x ','x​',EMO]
LENS=[1,2,3,5,6,10,25,26,30,31,32,43,44,59,60,61,80,81,100,101,116,117,120,121,128,129,200,201,256,257,300,301,500,501,512,513,2000,2001,5000,5001,10000,10001,16384,16385]
def strings_for_len():
    out=[]
    for n in LENS:
        out.append('a'*n)
        if n%2==0: out.append(EMO*(n//2))
        out.append(EMO*(n//2)+'a'*(n%2) if n>1 else 'é')
    return out
cases=[]
for ts,php,base in PAIRS:
    if php is None: continue
    cases.append({'ts':ts,'php':php,'input':base,'name':'base'})
    cases.append({'ts':ts,'php':php,'input':{},'name':'empty'})
    cases.append({'ts':ts,'php':php,'input':dict(base,__extra__='x'),'name':'extra'})
    keys=list(base.keys())
    def mutate(path, val):
        c=copy.deepcopy(base); t=c
        for k in path[:-1]: t=t[k]
        if val=='__ABSENT__':
            t.pop(path[-1],None)
        else: t[path[-1]]=val
        return c
    def walk(obj,path):
        for k,v in list(obj.items()):
            yield path+[k]
            if isinstance(v,dict): yield from walk(v,path+[k])
            if isinstance(v,list) and v and isinstance(v[0],dict):
                yield from walk(v[0],path+[k,0])
    for path in walk(base,[]):
        vals=PALETTE+strings_for_len()
        for v in vals:
            cases.append({'ts':ts,'php':php,'input':mutate(path,v),'name':'.'.join(map(str,path))})
json.dump(cases,open(sys.argv[1],'w'),ensure_ascii=False)
print(len(cases))
