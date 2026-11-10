import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Banner, Button, Card, Disclosure, EmptyState, Field, MaskedInput, PageHeader, RadioGroup, Select, TextInput, Textarea, useDraftGuard, useToast } from '@orvya/ui';
import { tenantCreateSchema } from '@orvya/shared';
import { api, errorMessage } from '@/lib/api';
import { applyApiErrors, fieldError, onInvalid } from '@/lib/forms';
import { ErrorCard, useSaPerms } from '../ui';
import { cycleLabel } from '../format';

type FormIn = z.input<typeof tenantCreateSchema>;
interface PlanOpt { id: string; code: string; name: string; isActive: boolean; prices: { cycle: 'MONTHLY' | 'YEARLY'; value: string }[] }

export default function TenantNewPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const perms = useSaPerms();
  const plans = useQuery({ queryKey: ['sa', 'options', 'plans', 'active'], queryFn: ({ signal }) => api.get<PlanOpt[]>('/superadmin/options/plans', { active: 'true' }, { signal }) });
  const policy = useQuery({ queryKey: ['sa', 'evaluation-policy'], queryFn: () => api.get<{ trialPlanCode: string; trialDays: number }>('/superadmin/options/evaluation-policy') });
  const billing = useQuery({ queryKey: ['sa', 'options', 'billing-mode'], queryFn: () => api.get<{ mode: string }>('/superadmin/options/billing-mode') });
  const { register, handleSubmit, control, watch, setValue, setError, formState } = useForm<FormIn>({ resolver: zodResolver(tenantCreateSchema), defaultValues: { name: '', slug: '', document: '', email: '', phone: '', planCode: '', cycle: 'MONTHLY', initialState: { mode: 'TRIAL' }, owner: { mode: 'INVITE', email: '', name: '' }, internalNotes: '' } });
  const [owner, setOwner] = useState<string | null>(null);
  const ownerEmail = watch('owner.email');
  const mode = watch('initialState.mode');
  const planCode = watch('planCode');
  const plan = plans.data?.find(p => p.code === planCode);
  const emailRef = useRef(ownerEmail);
  emailRef.current = ownerEmail;
  useEffect(() => {
    setOwner(null); setValue('owner.userId', null); setValue('owner.mode', 'INVITE');
    if (!ownerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) return;
    const timer = setTimeout(() => {
      void api.get<{ user: { id: string; name: string } | null }>('/superadmin/admins/lookup', { email: ownerEmail }).then(r => {
        if (emailRef.current !== ownerEmail) return;
        setOwner(r.user?.name ?? null);
        setValue('owner.mode', r.user ? 'EXISTING' : 'INVITE');
        setValue('owner.userId', r.user?.id ?? null);
      }).catch(e => toast.error(errorMessage(e)));
    }, 400);
    return () => clearTimeout(timer);
  }, [ownerEmail, setValue]);
  useEffect(() => { if (policy.data && !watch('planCode')) setValue('planCode', policy.data.trialPlanCode); }, [policy.data, setValue]);
  useEffect(() => { if (plan && !plan.prices.some(p => p.cycle === watch('cycle'))) setValue('cycle', plan.prices[0]?.cycle ?? 'MONTHLY'); }, [plan?.id, setValue]);
  const m = useMutation({
    mutationFn: (body: unknown) => api.post<{ id: string; warning?: string }>('/superadmin/tenants', body),
    onMutate: () => toast.loading('Criando escritório…'),
    onSuccess: (r, _v, id) => { draft.commit(); r.warning ? toast.warning(r.warning, { id }) : toast.success(mode === 'PAID' ? 'Escritório criado. Acompanhe o pagamento na assinatura.' : 'Escritório criado. O convite foi colocado na fila de e-mail.', { id }); navigate(`/superadmin/tenants/${r.id}/${mode === 'PAID' ? 'billing' : 'overview'}`); },
    onError: (e, _v, id) => applyApiErrors(e, setError, toast, id),
  });
  const draft = useDraftGuard(formState.isDirty, m.isPending);
  const errors = formState.errors as Record<string, any>;
  if (!perms.canWrite) return <EmptyState title="Seu perfil não permite adicionar escritórios." description="Peça a um administrador com permissão de alteração." action={<Link to="/superadmin/tenants">Voltar para Escritórios</Link>} />;
  return <div className="page-form max-w-3xl"><PageHeader title="Adicionar escritório" back={<Link to="/superadmin/tenants">Escritórios</Link>} />
    <form className="stack" onSubmit={handleSubmit(v => m.mutate(v), onInvalid(toast))}>
      <Card title="Escritório e responsável"><div className="stack-sm">
        <Field label="Nome do escritório" required htmlFor="t-name" error={fieldError(errors, 'name')}><TextInput id="t-name" {...register('name')} maxLength={120} /></Field>
        <Field label="E-mail do responsável" required htmlFor="t-owner-email" error={fieldError(errors, 'owner.email')}><TextInput id="t-owner-email" type="email" {...register('owner.email')} /></Field>
        {owner ? <p>Responsável identificado: <strong>{owner}</strong>. O acesso existente será vinculado ao escritório.</p> : <Field label="Nome do responsável" required htmlFor="t-owner-name" error={fieldError(errors, 'owner.name')}><TextInput id="t-owner-name" {...register('owner.name')} /><p className="muted">Se esta pessoa ainda não tiver conta, enviaremos um convite.</p></Field>}
      </div></Card>
      <Card title="Condição comercial"><div className="stack-sm">
        {plans.isError && <ErrorCard error={plans.error} onRetry={plans.refetch} />}
        {(policy.isError || billing.isError) && <Banner tone="warning">Não foi possível confirmar as condições de avaliação ou de cobrança. Atualize a página antes de enviar uma cobrança.</Banner>}
        <Field label="Plano" required error={fieldError(errors, 'planCode')}><Select aria-label="Plano" {...register('planCode')} placeholder={plans.isLoading ? 'Carregando…' : 'Selecione'} options={(plans.data ?? []).filter(p => p.isActive).map(p => ({ value: p.code, label: p.name }))} /></Field>
        <Controller control={control} name="cycle" render={({ field }) => <RadioGroup value={field.value} onChange={field.onChange} options={['MONTHLY', 'YEARLY'].map(value => ({ value, label: cycleLabel(value), disabled: !!plan && !plan.prices.some(p => p.cycle === value) }))} />} />
        <Controller control={control} name="initialState.mode" render={({ field }) => <RadioGroup vertical value={field.value} onChange={field.onChange} options={[
          { value: 'TRIAL', label: `Avaliação gratuita (${policy.data?.trialDays ?? 10} dias)` },
          { value: 'COMPLIMENTARY', label: 'Cortesia, sem cobrança', disabled: !perms.canBilling },
          { value: 'PAID', label: `Criar e enviar cobrança${billing.data?.mode === 'SIMULATED' ? ' (ambiente de testes)' : ''}`, disabled: !perms.canBilling || billing.data?.mode === 'DISCONNECTED' || !billing.data },
        ]} />} />
        {billing.data?.mode === 'DISCONNECTED' && <p>Cobrança não configurada. Conecte o Asaas da plataforma em Integrações para emitir.</p>}
        {mode === 'PAID' && <Field label="CPF/CNPJ para cobrança" required error={fieldError(errors, 'document')}><Controller control={control} name="document" render={({ field }) => <MaskedInput mask="cpfCnpj" aria-label="CPF/CNPJ" value={field.value ?? ''} onChange={field.onChange} />} /></Field>}
        <Disclosure keepMounted title="Dados adicionais e exceção de avaliação"><div className="stack-sm mt-3">
          <Field label="E-mail do escritório"><TextInput type="email" {...register('email')} /></Field>
          <Field label="Telefone"><Controller control={control} name="phone" render={({ field }) => <MaskedInput mask="phone" value={field.value ?? ''} onChange={field.onChange} />} /></Field>
          {mode !== 'PAID' && <Field label="CPF/CNPJ" error={fieldError(errors, 'document')}><Controller control={control} name="document" render={({ field }) => <MaskedInput mask="cpfCnpj" value={field.value ?? ''} onChange={field.onChange} />} /></Field>}
          {mode === 'TRIAL' && perms.canBilling && <Field label="Duração específica da avaliação (opcional)" error={fieldError(errors, 'initialState.trialDays')}><TextInput type="number" min={1} max={365} {...register('initialState.trialDays', { setValueAs: (value) => value === '' ? null : value })} /></Field>}
          <Field label="Identificador dos links (opcional)" hint="Gerado automaticamente quando vazio." error={fieldError(errors, 'slug')}><TextInput {...register('slug')} /></Field>
          <Field label="Observações internas"><Textarea {...register('internalNotes')} maxLength={2000} /></Field>
        </div></Disclosure>
      </div></Card>
      <div className="form-actions"><Button variant="outline" onClick={() => draft.close(() => navigate('/superadmin/tenants'))}>Cancelar</Button><Button type="submit" loading={m.isPending}>{mode === 'PAID' ? 'Criar e enviar cobrança' : 'Criar escritório'}</Button></div>
    </form></div>;
}
