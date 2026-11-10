import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { SIGNUP_SOURCE_LABELS, type SignupSource } from '@orvya/shared';
import { Button } from '@orvya/ui/shadcn/button';
import { api, errorMessage } from '@/lib/api';
import { useMe, usePerms } from '@/lib/auth';
import { rememberedPlanIntent } from '@/lib/planIntent';
import { acquisitionIntent, trackConversions } from '../../../../../packages/ui/acquisition/browser.mjs';
export default function AcquisitionWelcome() {
  const me = useMe();
  const perms = usePerms();
  const location = useLocation();
  const [gender, setGender] = useState('');
  const [source, setSource] = useState('');
  const [other, setOther] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const info = useQuery({ queryKey: ['acquisition', me.tenant?.id], queryFn: () => api.get<{ acquisitionIntent: { plan: string; cycle: string } | null; activatedAt: string | null; registered: boolean }>('/acquisition/intent'), enabled: !!me.tenant && !me.impersonation, staleTime: 60000 });
  useEffect(() => {
    if (!me.tenant || me.impersonation) return;
    void api.get<{ event_name: string; event_id: string; value?: number; currency?: string }[]>('/acquisition/receipts').then(trackConversions).catch(() => {});
  }, [location.pathname, me.tenant?.id, me.impersonation]);
  if (location.pathname !== '/app/workspace' || me.impersonation || !info.data?.registered || info.data.activatedAt) return null;
  const intent = info.data.acquisitionIntent ?? acquisitionIntent() ?? rememberedPlanIntent();
  return <section aria-label="Primeiros passos" className="mb-4 space-y-3 rounded-lg border bg-background p-4">
    <h2 className="font-normal">Comece com uma ação útil</h2>
    <p className="text-sm text-muted-foreground">Crie sua primeira tarefa na área de trabalho, um contato ou um processo.</p>
    <div className="flex flex-wrap gap-4">
      {perms.can('records.create') && <><Link className="underline" to="/app/contacts/new">Criar contato</Link><Link className="underline" to="/app/matters/new">Criar processo</Link></>}
      {intent && <Link className="underline" to={`/app/plan/checkout?plan=${encodeURIComponent(intent.plan)}&cycle=${intent.cycle}`}>Rever plano escolhido ({intent.cycle === 'YEARLY' ? 'anual' : 'mensal'})</Link>}
    </div>
    <details><summary className="cursor-pointer text-sm">Completar perfil e contar como conheceu o Orvya (opcional)</summary>
      <form className="mt-3 grid gap-3" onSubmit={async event => {
        event.preventDefault(); if (busy) return; setBusy(true);
        try { await api.post('/acquisition/complements', { ...(gender ? { gender } : {}), ...(source ? { attribution: { sources: [source], other } } : {}) }); setNotice('Complementos salvos.'); }
        catch (error) { setNotice(errorMessage(error)); } finally { setBusy(false); }
      }}>
        <label>Gênero<select className="ml-2 rounded border p-2" value={gender} onChange={e => setGender(e.target.value)}><option value="">Prefiro não informar</option><option value="FEMALE">Feminino</option><option value="MALE">Masculino</option></select></label>
        <label>Como conheceu o Orvya?<select className="ml-2 rounded border p-2" value={source} onChange={e => setSource(e.target.value)}><option value="">Prefiro não informar</option>{(Object.entries(SIGNUP_SOURCE_LABELS) as [SignupSource, string][]).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {source === 'OTHER' && <label>Conte como conheceu<input className="ml-2 rounded border p-2" maxLength={300} value={other} onChange={e => setOther(e.target.value)} /></label>}
        <Button type="submit" disabled={busy}>Salvar complementos</Button><p role="status">{notice}</p>
      </form>
    </details>
  </section>;
}
