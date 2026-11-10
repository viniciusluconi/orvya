// Monthly→yearly (original: round2(newPrice - curPrice*remaining/daysPeriod)) e mesma-ciclo com preços reais do seed.
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const m=[439,351.2,769,615.2,249,199.2,1379,1103.2,1989,1591.2,2509,2007.2,3439,2751.2];
const y=[4548,2274,8268,4134,2508,1254,14988,7494,21468,10734,27108,13554,37141,18570.5];
const out=[];
for(const np of y)for(const cp of m)for(const per of [28,29,30,31])for(let rem=1;rem<=per;rem++) out.push([np,cp,rem,per,'0.00',round2(np-(cp*rem)/per).toFixed(2)].join(','));
console.log(out.join('\n'));
