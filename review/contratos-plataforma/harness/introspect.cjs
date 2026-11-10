const s=require('./shared.cjs');
function desc(t,d=0){ if(!t) return '?'; const def=t._zod?.def||t.def; const ty=def.type;
 if(ty==='object') return d>2?'{..}':'{'+Object.entries(def.shape).map(([k,v])=>k+':'+desc(v,d+1)).join(', ')+'}';
 if(ty==='optional'||ty==='nullable'||ty==='default'||ty==='readonly'||ty==='catch'||ty==='prefault') return desc(def.innerType,d)+(ty==='optional'?'?':ty==='nullable'?'|null':ty==='default'?'=':'' );
 if(ty==='pipe') return desc(def.in,d); if(ty==='array') return '['+desc(def.element,d+1)+']';
 if(ty==='enum') return 'enum('+Object.keys(def.entries).slice(0,6).join('|')+')';
 if(ty==='union') return def.options.map(o=>desc(o,d+1)).join('/'); if(ty==='literal') return JSON.stringify(def.values[0]);
 if(ty==='intersection') return desc(def.left,d)+'&'+desc(def.right,d);
 return ty; }
for(const n of process.argv.slice(2)) console.log(n,'=',desc(s[n]).slice(0,600));
