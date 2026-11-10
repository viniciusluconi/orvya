// Reproduz billing.util.ts (original) para comparar com o PHP.
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
function roundHalfEven(n){const x=n*100;const f=Math.floor(x);const d=x-f;let r;if(Math.abs(d-0.5)<1e-9) r=f%2===0?f:f+1; else r=Math.round(x);return r/100;}
const proration=(np,cp,rem,per)=> (per<=0||rem<=0)?0:roundHalfEven(((np-cp)*rem)/per);
const prices=[49.9,99.9,139.9,199.9,249,349,439,769,1290,4390,7690,0.25,0.75,13.37];
const out=[];
for(const np of prices)for(const cp of prices)for(const per of [28,29,30,31,365,366])for(let rem=1;rem<=per;rem+= (per>100?7:1)){
 out.push([np,cp,rem,per,proration(np,cp,rem,per).toFixed(2), round2(np-(cp*rem)/per).toFixed(2)].join(','));
}
console.log(out.join('\n'));
