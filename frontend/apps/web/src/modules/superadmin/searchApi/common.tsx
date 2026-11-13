import { useDraftGuard } from '@orvya/ui';
import { Input } from '@orvya/ui/shadcn/input';
import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, Controller, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  DescriptionList,
  Field,
  FormRow,
  MaskedInput,
  Select,
  Skeleton,
  TextInput,
  useConfirm,
  useToast,
} from '@orvya/ui';
import { ExternalLink } from '@orvya/ui/icons';
import { api, errorMessage } from '@/lib/api';
import { applyApiErrors, onInvalid } from '@/lib/forms';
import { dateTime } from '@/lib/format';
import { ErrorCard, useSaPerms, useTestAction } from '../ui';

/** Endereço das telas (Integrações › Consultas judiciais). */
export const BASE = '/superadmin/integrations/courts';
/** Prefixo da API das consultas judiciais (inalterado). */
export const API_BASE = '/superadmin/api-buscas';
export const KEY = ['sa', 'search-api'];
export type Period = '24h' | '7d' | '30d' | 'all';
type TestResult = {
  ok: boolean;
  message: string;
  steps?: { label: string; ok: boolean; message: string }[];
};
export type Test = { at: string; ok: boolean; message: string } | null;
export type Page<T> = { items: T[]; total: number };
export const when = (value?: string | null) => (value ? dateTime(value) : '—');
export const usd = (value: number | null | undefined, digits = 2) => (value == null ? '—' : value.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
export function useData<T>(path: string, params: Record<string, string | number> = {}, enabled = true, pollUntil?: (data: T | undefined) => boolean) {
  return useQuery({
    queryKey: [...KEY, path, params],
    queryFn: ({ signal }: { signal: AbortSignal }) => api.get<T>(API_BASE + path, params, { signal }),
    // Acompanhamento de job para no erro (404 de job expirado ou de outro usuário); listas seguem no ciclo de 30 s.
    refetchInterval: query => pollUntil ? (query.state.status !== 'error' && pollUntil(query.state.data) ? 3000 : false) : 30000,
    enabled,
  });
}
export function QueryState({
  query,
  children,
}: {
  query: { isError: boolean; error: unknown; isPending: boolean; refetch: () => unknown };
  children: ReactNode;
}) {
  return query.isError ? (
    <ErrorCard error={query.error} onRetry={() => query.refetch()} />
  ) : query.isPending ? (
    <Skeleton count={5} />
  ) : (
    <>{children}</>
  );
}
const LABELS: Record<string, string> = {
  WORKING: 'Funcionando',
  UNSTABLE: 'Instável',
  ERROR: 'Com problema',
  DISABLED: 'Desativado',
  UNVERIFIED: 'Não verificado',
  OFF: 'Desligada',
  PROBLEM: 'Com problema',
  REFUSED: 'Recusada',
  NOT_CONFIGURED: 'Não configurada',
  SOLVED: 'Resolvido',
  FAILED: 'Falhou',
  REJECTED: 'Recusado',
  PENDING: 'Pendente',
  UNKNOWN: 'A conferir',
  SUCCESS: 'Sucesso',
  NOT_FOUND: 'Não encontrado',
  DONE: 'Concluída',
  RUNNING: 'Em execução',
};
const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger'> = {
  WORKING: 'success', SUCCESS: 'success', SOLVED: 'success', DONE: 'success',
  UNSTABLE: 'warning', PENDING: 'warning', NOT_CONFIGURED: 'warning',
  ERROR: 'danger', PROBLEM: 'danger', FAILED: 'danger', REFUSED: 'danger', REJECTED: 'danger',
};
export const Status = ({ value }: { value: string }) => <Badge tone={STATUS_TONE[value] ?? 'neutral'}>{LABELS[value] ?? value}</Badge>;
export function PeriodSelect({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return (
    <Select
      style={{ width: 'auto' }}
      aria-label="Período"
      value={value}
      onChange={(e) => onChange(e.target.value as Period)}
      options={[
        { value: '24h', label: 'Últimas 24 horas' },
        { value: '7d', label: 'Últimos 7 dias' },
        { value: '30d', label: 'Últimos 30 dias' },
        { value: 'all', label: 'Todo o período' },
      ]}
    />
  );
}
/** Linha "Último teste" dos cartões de situação: data e mensagem gravadas (vermelho quando falhou). */
export function testRow(value?: Test): [ReactNode, ReactNode] {
  return ['Último teste', value ? <span className={value.ok ? undefined : 'text-destructive'}>{when(value.at)} · {value.message}</span> : 'Nunca testado'];
}

/**
 * Cartão de situação de uma fonte, conector ou serviço: título, descrição curta, link oficial, os dados em linhas com
 * divisória (de borda a borda) e, no rodapé, as ações (testar, reiniciar, remover). Mesmo padrão em todas as abas.
 */
export function StatusCard({ title, description, link, action, rows, actions, children }: {
  title: string;
  description?: ReactNode;
  link?: { href: string; label: string };
  action?: ReactNode;
  rows: [ReactNode, ReactNode][];
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const hasActions = Array.isArray(actions) ? actions.some(Boolean) : !!actions;
  return (
    <Card
      title={title}
      meta={description}
      flush
      action={(action || link) && (
        <>
          {action}
          {link && (
            <Button variant="link" size="sm" asChild>
              <a href={link.href} target="_blank" rel="noreferrer">{link.label}<ExternalLink aria-hidden /></a>
            </Button>
          )}
        </>
      )}
      footer={hasActions ? <Actions>{actions}</Actions> : undefined}
    >
      <DescriptionList inline divided items={rows} />
      {children && <div className="space-y-3 px-5 pt-4">{children}</div>}
    </Card>
  );
}

/** Linha de ações dos cartões (rodapé): botões lado a lado; o detalhe de um teste recém-feito desce para a linha de baixo. */
export function Actions({ children }: { children: ReactNode }) {
  return <div className="flex w-full flex-wrap items-center gap-2">{children}</div>;
}

/** Etapas do teste recém-executado: diagnóstico neutro; o desfecho do teste vem no toast. */
function TestSteps({ steps }: { steps?: TestResult['steps'] }) {
  if (!steps?.length) return null;
  return (
    <ul className="m-0 basis-full list-none space-y-0.5 p-0 pt-1 text-sm text-muted-foreground" aria-label="Etapas do teste">
      {steps.map((s) => (
        <li key={s.label}>
          {s.ok ? '✓' : '×'} {s.label}: {s.message}
        </li>
      ))}
    </ul>
  );
}
export function TestButton({
  path,
  label = 'Testar conexão',
  body = {},
}: {
  path: string;
  label?: string;
  body?: unknown;
}) {
  const qc = useQueryClient();
  const p = useSaPerms();
  const test = useTestAction<TestResult, unknown>(API_BASE + path, {
    outcome: (r) => ({ tone: r.ok ? 'success' : 'error', message: r.message }),
    onDone: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
  return (
    <>
      {p.canWrite && (
        <Button variant="outline" loading={test.pending} onClick={() => test.run(body)}>
          {label}
        </Button>
      )}
      <TestSteps steps={test.result?.steps} />
    </>
  );
}
export function RemoveButton({ path, label = 'Remover credenciais' }: { path: string; label?: string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const p = useSaPerms();
  const m = useMutation({
    mutationFn: () => api.del(API_BASE + path),
    onMutate: () => toast.loading('Removendo credenciais…'),
    onSuccess: (_r, _v, id) => {
      toast.success('Credenciais removidas e integração desativada.', { id });
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e, _v, id) => toast.error(errorMessage(e), { id }),
  });
  return p.canWrite ? (
    <Button
      variant="destructive"
      loading={m.isPending}
      onClick={async () => {
        if (
          await confirm({
            title: label,
            message:
              'As consultas que dependem destas credenciais ficarão indisponíveis até uma nova configuração.',
            confirmLabel: 'Remover',
            danger: true,
          })
        )
          m.mutate();
      }}
    >
      {label}
    </Button>
  ) : null;
}
export type FormField = {
  name: string;
  label: string;
  type?: 'percent' | 'number' | 'password' | 'checkbox' | 'select' | 'file' | 'hosts' | 'cpf';
  hint?: string;
  options?: { value: string; label: string }[];
  show?: (values: Record<string, unknown>) => boolean;
  step?: string;
};
export function SettingsForm({
  schema,
  values,
  fields,
  path,
  saveLabel = 'Salvar configurações',
}: {
  schema: z.ZodType;
  values: Record<string, unknown>;
  fields: FormField[];
  path: string;
  saveLabel?: string;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const perms = useSaPerms();
  const form = useForm<Record<string, unknown>>({
    defaultValues: values,
    resolver: zodResolver(schema as z.ZodType<Record<string, unknown>, Record<string, unknown>>) as Resolver<
      Record<string, unknown>
    >,
  });
  const current = form.watch();
  const signature = JSON.stringify(values);
  useEffect(() => {
    if (!form.formState.isDirty) form.reset(values);
  }, [signature]);
  const mutation = useMutation({
    mutationFn: (v: Record<string, unknown>) => api.put(API_BASE + path, v),
    onMutate: () => toast.loading('Salvando configurações…'),
    onSuccess: (_r, _v, id) => {
      draft.commit();
      toast.success('Configurações salvas.', { id });
      const next = { ...form.getValues() };
      for (const f of fields) if (f.type === 'password' || f.type === 'file') next[f.name] = '';
      form.reset(next);
      qc.invalidateQueries({ queryKey: KEY });
    },
    onError: (e, _v, id) => applyApiErrors(e, form.setError, toast, id),
  });
  const draft = useDraftGuard(form.formState.isDirty, mutation.isPending);
  return (
    <form onSubmit={form.handleSubmit((v) => mutation.mutate(v), onInvalid(toast))}>
      <fieldset disabled={!perms.canWrite || mutation.isPending} className="m-0 min-w-0 border-0 p-0">
        <FormRow cols={2}>
          {fields
            .filter((f) => !f.show || f.show(current))
            .map((f) => (
              <Field
                key={f.name}
                // Marcações ocupam a linha toda: não ficam desalinhadas ao lado de um campo com rótulo.
                className={f.type === 'checkbox' ? 'md:col-span-2' : undefined}
                label={f.type === 'checkbox' ? undefined : f.label}
                hint={f.hint}
                error={form.formState.errors[f.name]?.message}
              >
                {f.type === 'checkbox' ? (
                  // O Checkbox é um botão do Radix: `register` não recebe a marcação nem mostra o valor gravado.
                  <Controller
                    control={form.control}
                    name={f.name}
                    render={({ field }) => (
                      <Checkbox
                        label={f.label}
                        name={field.name}
                        ref={field.ref}
                        checked={field.value === true}
                        onCheckedChange={(checked) => field.onChange(checked === true)}
                        onBlur={field.onBlur}
                      />
                    )}
                  />
                ) : f.type === 'select' ? (
                  <Select {...form.register(f.name)} options={f.options ?? []} />
                ) : f.type === 'file' ? (
                  <Input
                    type="file"
                    accept=".pfx,.p12,application/x-pkcs12"
                    aria-label={f.label}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 1024 * 1024) {
                        toast.error('O certificado deve ter até 1 MB.');
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () =>
                        form.setValue(f.name, String(reader.result).split(',')[1], {
                          shouldDirty: true,
                          shouldValidate: true,
                        });
                      reader.onerror = () => toast.error('Não foi possível ler o certificado.');
                      reader.readAsDataURL(file);
                    }}
                  />
                ) : f.type === 'hosts' ? (
                  <Controller
                    name={f.name}
                    control={form.control}
                    render={({ field }) => (
                      <HostsInput values={Array.isArray(field.value) ? field.value : []} onChange={field.onChange} />
                    )}
                  />
                ) : f.type === 'percent' ? (
                  <Controller control={form.control} name={f.name} render={({ field }) => <TextInput aria-label={f.label} type="number" min={0} max={100} step={1} value={field.value == null ? '' : String(Number(field.value) * 100)} onChange={event => field.onChange(event.target.value === '' ? '' : Number(event.target.value) / 100)} />} />
                ) : f.type === 'cpf' ? (
                  <Controller control={form.control} name={f.name} render={({ field }) => <MaskedInput aria-label={f.label} mask="cpf" autoComplete="off" value={field.value == null ? '' : String(field.value)} onChange={field.onChange} />} />
                ) : (
                  <TextInput
                    {...form.register(f.name)}
                    type={f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text'}
                    step={f.step ?? 'any'}
                    autoComplete={f.type === 'password' ? 'new-password' : 'off'}
                  />
                )}
              </Field>
            ))}
        </FormRow>
      </fieldset>
      {perms.canWrite && (
        <div className="form-actions">
          {form.formState.isDirty && <Button variant="outline" disabled={mutation.isPending} onClick={() => form.reset(values)}>Descartar</Button>}
          <Button type="submit" loading={mutation.isPending}>
            {saveLabel}
          </Button>
        </div>
      )}
    </form>
  );
}

function HostsInput({ values, onChange }: { values: string[]; onChange: (values: string[]) => void }) {
  const [text, setText] = useState(values.join(', '));
  useEffect(() => setText(values.join(', ')), [JSON.stringify(values)]);
  return <TextInput value={text} onChange={(event) => setText(event.target.value)} onBlur={() => onChange(text.split(',').map((host) => host.trim()).filter(Boolean))} />;
}
