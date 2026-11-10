import type {Tx} from '../db';
export async function applyChangeSignals(day:string,now:Date,tx:Tx) {
 const signals=await tx.processChangeSignal.findMany({where:{day:new Date(day+'T00:00:00Z')}});
 if(signals.length)await tx.processMonitoring.updateMany({where:{requested:true,cnjNumber:{in:signals.map(s=>s.numberDigits)}},data:{signalAt:now,nextAttemptAt:now}});
}
export function invalidateListHealth() {}
