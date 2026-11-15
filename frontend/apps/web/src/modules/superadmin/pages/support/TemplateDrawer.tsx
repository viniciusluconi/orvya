import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Banner, EmptyState, Field, FormModal, Select, Spinner, TextInput } from '@orvya/ui';
import { ApiError, api, errorMessage } from '@/lib/api';
import { ErrorCard } from '@/components/ErrorCard';
import type { SendableTemplate, SupportDetail, SupportThread, TemplatePreview } from './types';
import { WaPreview } from './wa';

/**
 * Modelo aprovado pela Meta enviado pela equipe: começa a conversa com um número ou contato e retoma o atendimento
 * depois da janela de 24 h (fora dela só sai modelo). Os campos já vêm com o que se sabe da pessoa (nome, escritório,
 * plano) e a prévia mostra a mensagem como ela vai chegar. Só modelos de utilidade: nada de marketing por aqui.
 */
export function TemplateDrawer({ conversation, onClose, onSent }: { conversation: SupportDetail; onClose: () => void; onSent: (thread: SupportThread) => void }) {
  const templates = useQuery({
    queryKey: ['sa', 'support', 'templates', conversation.id],
    queryFn: ({ signal }) => api.get<{ templates: SendableTemplate[] }>(`/superadmin/support/conversations/${conversation.id}/templates`, undefined, { signal }),
    staleTime: 30_000,
  });
  const list = useMemo(() => templates.data?.templates ?? [], [templates.data]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const template = list.find((t) => t.id === chosen) ?? null;

  // Primeiro modelo que pode sair; ao trocar de modelo, os campos voltam ao que se sabe da pessoa.
  useEffect(() => {
    if (!chosen && list.length) setChosen((list.find((t) => !t.blocked) ?? list[0]).id);
  }, [list, chosen]);
  useEffect(() => {
    setValues(Object.fromEntries((template?.fields ?? []).map((f) => [f.key, f.value])));
    setError(null);
  }, [template]);

  /** Prévia com o que a equipe digitou no lugar de cada {{…}}; o campo vazio mostra o nome dele. */
  const preview = useMemo<TemplatePreview | null>(() => {
    if (!template) return null;
    const fill = (text: string | null, component: 'header' | 'body') =>
      text === null ? null : text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (whole, name: string) => {
        const field = template.fields.find((f) => f.key === `${component}.${name}`);
        return field ? values[field.key]?.trim() || `[${field.label}]` : whole;
      });
    return { ...template.preview, header: fill(template.preview.header, 'header'), body: fill(template.preview.body, 'body') ?? '' };
  }, [template, values]);
  const missing = (template?.fields ?? []).filter((f) => !values[f.key]?.trim()).length;

  const send = async () => {
    if (!template || template.blocked || missing || sending) return;
    setSending(true);
    setError(null);
    try {
      onSent(await api.post<SupportThread>(`/superadmin/support/conversations/${conversation.id}/templates`, { templateId: template.id, values: template.fields.map((f) => ({ key: f.key, value: values[f.key] ?? '' })) }));
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const who = conversation.contact?.phone ? `${conversation.title} (${conversation.contact.phone})` : conversation.title;
  return (
    <FormModal open placement="drawer" size="medium" onClose={onClose} title="Enviar modelo" confirmLabel="Enviar modelo" loading={sending} disabled={!template || !!template.blocked || missing > 0} onConfirm={() => void send()}>
      <div className="flex flex-col gap-5">
        <p className="m-0 text-sm text-muted-foreground">
          Para {who}. Mensagem aprovada pela Meta: é o que começa uma conversa e o que sai depois da janela de 24 h. Cada envio é cobrado pela Meta.
        </p>
        {templates.isLoading && <Spinner label="Carregando os modelos…" />}
        {templates.isError && <ErrorCard title="Não foi possível carregar os modelos." error={templates.error} onRetry={() => void templates.refetch()} />}
        {templates.isSuccess && !list.length && (
          <EmptyState compact illustration="documents" title="Nenhum modelo aprovado" description="Crie um modelo de utilidade em Integrações › WhatsApp › Modelos e aguarde a aprovação da Meta." />
        )}
        {template && preview && (
          <>
            <Field label="Modelo" htmlFor="support-template">
              <Select id="support-template" value={template.id} onChange={(e) => setChosen(e.target.value)} options={list.map((t) => ({ value: t.id, label: `${t.name} · ${t.language}` }))} />
            </Field>
            <p className="-mt-3 mb-0 flex flex-wrap items-center gap-2"><Badge tone="info">{template.categoryLabel}</Badge><span className="text-xs text-muted-foreground">{template.language}</span></p>
            {template.blocked && <Banner tone="warning">{template.blocked}</Banner>}
            {template.fields.map((f) => (
              <Field key={f.key} label={f.label} htmlFor={`support-template-${f.key}`} hint={f.component === 'button' ? f.hint : undefined} required>
                <TextInput id={`support-template-${f.key}`} value={values[f.key] ?? ''} maxLength={1000} autoComplete="off" onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))} />
              </Field>
            ))}
            <WaPreview preview={preview} sender={`Para ${conversation.title}`} compact />
          </>
        )}
        {error && <Banner tone="danger">{error}</Banner>}
      </div>
    </FormModal>
  );
}
