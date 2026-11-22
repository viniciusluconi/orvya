import { useRef, useState } from 'react';
import { Banner, Button, Field, FormModal, FormRow, Icon, IconButton, Select, Switch, TextInput, Textarea, useToast } from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { Badge } from '@orvya/ui/shadcn/badge';
import { ApiError, api, errorMessage } from '@/lib/api';
import { WaPreview } from '../../support/wa';
import type { TemplatePreview } from '../../support/types';
import type { TemplateCatalog, TemplateForm, TemplateFormButton, WhatsAppTemplateRow } from './types';

export type TemplateDrawerMode = 'create' | 'edit' | 'duplicate';

const FOOTER = 'Suporte Orvya · suporte@orvya.net';
const CATEGORIES = [
  { value: 'UTILITY', label: 'Utilidade', icon: 'chat_bubble', description: 'Avisos da conta, da assinatura ou do atendimento: começar uma conversa, retomar depois de 24 h, faturas.' },
  { value: 'MARKETING', label: 'Marketing', icon: 'campaign', description: 'Novidades, dicas e ofertas, com o botão para parar: nunca saem para quem parou, e as jornadas só enviam a quem aceitou novidades.' },
  { value: 'AUTHENTICATION', label: 'Autenticação', icon: 'key', description: 'Código de verificação com o texto padrão da Meta (o Orvya envia códigos por SMS).' },
] as const;

/** Nome do modelo como a Meta exige: minúsculas, números e _. */
const slug = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '').slice(0, 512);

/** Texto do botão Copiar código: a Meta não deixa mudar. */
const COPY_CODE_TEXT = 'Copiar código';
const BUTTON_TYPES = [{ value: 'reply', label: 'Resposta rápida' }, { value: 'url', label: 'Link (https)' }];
const COPY_CODE_TYPE = { value: 'copy_code', label: 'Copiar código (cupom)' };

/**
 * Criar, duplicar ou editar um modelo. No texto as variáveis aparecem com nome ({{nome}}); ao enviar para a Meta viram
 * {{1}}, {{2}}… e o Orvya lembra qual informação vai em cada uma. Utilidade e Marketing aceitam cabeçalho de texto e
 * até 3 botões (resposta rápida, link fixo https e, só no Marketing, um Copiar código com o cupom que a equipe digita
 * no envio), e Marketing pede o botão para parar ("Parar promoções"); Autenticação usa o texto padrão da Meta.
 */
export function WhatsAppTemplateDrawer({ mode, source, catalog, onClose, onSaved }: { mode: TemplateDrawerMode; source: WhatsAppTemplateRow | null; catalog: TemplateCatalog; onClose: () => void; onSaved: (row: WhatsAppTemplateRow) => void }) {
  const toast = useToast();
  const f = source?.form ?? null;
  const editing = mode === 'edit';
  const [form, setForm] = useState<TemplateForm>(() => ({
    name: mode === 'duplicate' ? `${f?.name ?? 'modelo'}_copia` : (f?.name ?? ''),
    language: f?.language ?? 'pt_BR',
    category: f?.category ?? 'UTILITY',
    header: f?.header ?? '',
    body: f?.body ?? '',
    footer: f ? f.footer : FOOTER,
    buttons: (f?.buttons ?? []).map((b) => ({ ...b })),
    securityRecommendation: f?.securityRecommendation ?? true,
    codeExpirationMinutes: f?.codeExpirationMinutes ?? 10,
    buttonText: f?.buttonText ?? 'Copiar código',
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [metaError, setMetaError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const body = useRef<HTMLTextAreaElement>(null);
  const set = (patch: Partial<TemplateForm>) => setForm((x) => ({ ...x, ...patch }));
  const setButton = (i: number, patch: Partial<TemplateFormButton>) => set({ buttons: form.buttons.map((b, n) => (n === i ? { ...b, ...patch } : b)) });
  const auth = form.category === 'AUTHENTICATION';
  const variables = catalog.variables.filter((v) => v.key !== 'codigo');
  const examples = Object.fromEntries(catalog.variables.map((v) => [v.key, v.example]));
  const fill = (text: string) => text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (m, k: string) => examples[k] ?? m);

  /** {{variável}} onde está o cursor no texto. */
  const insert = (key: string) => {
    const el = body.current;
    const token = `{{${key}}}`;
    const start = el?.selectionStart ?? form.body.length;
    const end = el?.selectionEnd ?? form.body.length;
    set({ body: form.body.slice(0, start) + token + form.body.slice(end) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  // Na ordem da Meta: links e Copiar código primeiro, respostas rápidas depois.
  const ordered = [...form.buttons.filter((b) => b.type !== 'reply'), ...form.buttons.filter((b) => b.type === 'reply')];
  const marketing = form.category === 'MARKETING';
  const codes = form.buttons.filter((b) => b.type === 'copy_code').length;
  const preview: TemplatePreview = auth
    ? {
      header: null,
      body: `Seu código de verificação é *${examples.codigo ?? '123456'}*.${form.securityRecommendation ? ' Para sua segurança, não o compartilhe.' : ''}`,
      footer: `Expira em ${form.codeExpirationMinutes || 10} minutos.`,
      buttons: [{ type: 'OTP', text: form.buttonText || 'Copiar código' }],
    }
    : {
      header: form.header ? fill(form.header) : null,
      body: fill(form.body),
      footer: form.footer || null,
      buttons: ordered.map((b) => (b.type === 'copy_code' ? { type: 'COPY_CODE', text: COPY_CODE_TEXT } : { type: b.type === 'reply' ? 'QUICK_REPLY' : 'URL', text: b.text || 'Botão', url: b.url })),
    };

  /** As regras da Meta que o servidor confere, mostradas enquanto digita. */
  const bodyHint = (() => {
    const t = form.body.trim();
    if (!t || auth) return null;
    if (/^\{\{/.test(t) || /\}\}[\s.!?…]*$/.test(t)) return 'Comece e termine com texto: a Meta recusa variável no começo ou no fim.';
    if (/\}\}\s*\{\{/.test(t)) return 'Separe as variáveis com texto: a Meta recusa duas variáveis seguidas.';
    const unknown = [...t.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi)].map((m) => m[1]).filter((k) => !variables.some((v) => v.key === k));
    if (unknown.length) return `Variável desconhecida: {{${unknown[0]}}}. Use os botões acima do texto.`;
    return null;
  })();
  const buttonError = errors.buttons ?? Object.entries(errors).find(([k]) => k.startsWith('buttons.'))?.[1]
    ?? (form.buttons.filter((b) => b.type === 'url').length > 2 ? 'A Meta aceita no máximo 2 botões de link.'
      : codes && !marketing ? 'O botão Copiar código só existe em modelos de Marketing.'
        : codes > 1 ? 'A Meta aceita só 1 botão Copiar código por modelo.' : null);

  const submit = async () => {
    setSaving(true);
    setErrors({});
    setMetaError(null);
    const payload = {
      ...(editing ? {} : { name: form.name, language: form.language, category: form.category }),
      header: auth ? '' : form.header,
      body: auth ? '' : form.body,
      footer: auth ? '' : form.footer,
      buttons: auth ? [] : form.buttons.filter((b) => b.type === 'copy_code' || b.text.trim()).map((b) => ({ type: b.type, text: b.type === 'copy_code' ? COPY_CODE_TEXT : b.text.trim(), url: b.type === 'url' ? (b.url ?? '').trim() : null })),
      ...(auth ? { securityRecommendation: !!form.securityRecommendation, codeExpirationMinutes: form.codeExpirationMinutes || 10, buttonText: form.buttonText || 'Copiar código' } : {}),
    };
    try {
      const row = editing && source
        ? await api.put<WhatsAppTemplateRow>(`/superadmin/integrations/whatsapp/templates/${source.id}`, payload)
        : await api.post<WhatsAppTemplateRow>('/superadmin/integrations/whatsapp/templates', payload);
      onSaved(row);
      toast.success(editing ? 'Alterações enviadas para a análise da Meta.' : 'Modelo enviado para a análise da Meta.');
      onClose();
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fieldErrors).length) setErrors(e.fieldErrors);
      else if (e instanceof ApiError && e.code === 'WHATSAPP_META_ERROR') setMetaError(e.message);
      else toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      open
      placement="drawer"
      size="medium"
      onClose={onClose}
      title={editing ? `Editar modelo · ${source?.name ?? ''}` : mode === 'duplicate' ? 'Duplicar modelo' : 'Novo modelo'}
      confirmLabel={editing ? 'Enviar alterações' : 'Enviar para análise'}
      loading={saving}
      disabled={!form.name || (!auth && !form.body.trim())}
      onConfirm={() => void submit()}
    >
      <div className="flex flex-col gap-5">
        {metaError && <Banner tone="danger" title="A Meta recusou o modelo">{metaError}</Banner>}
        {editing && <Banner tone="info">A edição volta para a análise da Meta. Modelos aprovados podem ser editados 1 vez por dia (10 vezes em 30 dias); o nome, o idioma e a categoria não mudam.</Banner>}

        <fieldset className="m-0 border-0 p-0">
          <legend className="mb-2 text-sm font-normal">Categoria</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Categoria">
            {CATEGORIES.map((c) => (
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={form.category === c.value}
                disabled={editing}
                onClick={() => set({ category: c.value })}
                className={cn('flex items-start gap-3 rounded-md border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60', form.category === c.value ? 'border-primary bg-primary-soft' : 'border-border hover:border-input')}
              >
                <Icon name={c.icon} size="md" className="shrink-0 text-primary-text" aria-hidden />
                <span><span className="block text-sm font-medium">{c.label}</span><span className="block text-xs text-muted-foreground">{c.description}</span></span>
              </button>
            ))}
          </div>
          {errors.category && <p className="m-0 mt-1 text-xs text-destructive">{errors.category}</p>}
        </fieldset>

        <FormRow style={{ gridTemplateColumns: 'minmax(0,2fr) minmax(0,1fr)' }}>
          <Field label="Nome do modelo" htmlFor="wa-template-name" required error={errors.name} hint="Minúsculas, números e _. Não aparece para quem recebe.">
            <TextInput id="wa-template-name" value={form.name} disabled={editing} placeholder="retomar_atendimento" autoComplete="off" onChange={(e) => set({ name: slug(e.target.value) })} />
          </Field>
          <Field label="Idioma" htmlFor="wa-template-language" error={errors.language}>
            <Select id="wa-template-language" value={form.language} disabled={editing} options={catalog.languages} onChange={(e) => set({ language: e.target.value })} />
          </Field>
        </FormRow>

        <div>
          <p className="m-0 mb-2 text-sm font-normal">Prévia</p>
          <WaPreview preview={preview} auth={auth} sender="Orvya" />
        </div>

        {auth ? (
          <>
            <Switch checked={!!form.securityRecommendation} onChange={(v) => set({ securityRecommendation: v })} label='Aviso de segurança ("Para sua segurança, não o compartilhe.")' />
            <FormRow>
              <Field label="Validade do código (minutos)" htmlFor="wa-template-ttl" error={errors.codeExpirationMinutes}>
                <TextInput id="wa-template-ttl" type="number" min={1} max={90} value={String(form.codeExpirationMinutes ?? 10)} onChange={(e) => set({ codeExpirationMinutes: Number(e.target.value) || 0 })} />
              </Field>
              <Field label="Texto do botão" htmlFor="wa-template-otp" error={errors.buttonText}>
                <TextInput id="wa-template-otp" value={form.buttonText ?? ''} maxLength={25} onChange={(e) => set({ buttonText: e.target.value })} />
              </Field>
            </FormRow>
            <p className="m-0 text-xs text-muted-foreground">O texto dos códigos é padrão da Meta (sem links, arquivos nem emojis) e o botão copia o código. Hoje o Orvya envia os códigos por SMS: este modelo fica pronto, sem uso automático.</p>
          </>
        ) : (
          <>
            <Field label="Cabeçalho (opcional)" htmlFor="wa-template-header" error={errors.header} hint="Até 60 caracteres e no máximo 1 variável.">
              <TextInput id="wa-template-header" value={form.header} maxLength={60} onChange={(e) => set({ header: e.target.value })} />
            </Field>
            <div>
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Inserir:</span>
                {variables.map((v) => (
                  <Badge key={v.key} asChild variant="secondary" className="min-h-5 cursor-pointer hover:text-primary-text">
                    <button type="button" title={`Exemplo: ${v.example}`} onClick={() => insert(v.key)}>{v.label}</button>
                  </Badge>
                ))}
              </div>
              <Field label="Texto" htmlFor="wa-template-body" required error={errors.body ?? bodyHint ?? undefined} hint="*negrito*, _itálico_ e ~riscado~ como no WhatsApp.">
                <Textarea id="wa-template-body" ref={body} value={form.body} rows={6} maxLength={1024} onChange={(e) => set({ body: e.target.value })} />
              </Field>
            </div>
            <Field label="Rodapé (opcional)" htmlFor="wa-template-footer" error={errors.footer}>
              <TextInput id="wa-template-footer" value={form.footer} maxLength={60} onChange={(e) => set({ footer: e.target.value })} />
            </Field>

            <div className="flex flex-col gap-3 rounded-md border border-border p-3">
              <p className="m-0 flex items-center justify-between text-sm font-normal">Botões <span className="text-xs font-normal tabular-nums text-muted-foreground">{form.buttons.length}/3</span></p>
              {form.buttons.map((b, i) => (
                // Lista editada no lugar e enviada inteira: a posição identifica o botão enquanto a gaveta está aberta.
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <Field label="Tipo" htmlFor={`wa-button-type-${i}`} className="w-full sm:w-44">
                    <Select
                      id={`wa-button-type-${i}`}
                      value={b.type}
                      options={marketing || b.type === 'copy_code' ? [...BUTTON_TYPES, COPY_CODE_TYPE] : BUTTON_TYPES}
                      onChange={(e) => {
                        const type = e.target.value as TemplateFormButton['type'];
                        // O Copiar código tem o texto da Meta; ao sair dele, o texto volta para a equipe escrever.
                        setButton(i, type === 'copy_code' ? { type, text: COPY_CODE_TEXT, url: undefined } : { type, text: b.type === 'copy_code' ? '' : b.text });
                      }}
                    />
                  </Field>
                  {b.type === 'copy_code' ? (
                    <p className="m-0 min-w-40 flex-1 pb-2 text-xs text-muted-foreground">O botão aparece como "{COPY_CODE_TEXT}" e copia o cupom que a equipe digita em Enviar modelo (até 20 caracteres).</p>
                  ) : (
                    <Field label="Texto do botão" htmlFor={`wa-button-text-${i}`} className="min-w-40 flex-1">
                      <TextInput id={`wa-button-text-${i}`} value={b.text} maxLength={25} onChange={(e) => setButton(i, { text: e.target.value })} />
                    </Field>
                  )}
                  {b.type === 'url' && (
                    <Field label="Endereço" htmlFor={`wa-button-url-${i}`} className="w-full">
                      <TextInput id={`wa-button-url-${i}`} value={b.url ?? ''} placeholder="https://orvya.net/ajuda" inputMode="url" onChange={(e) => setButton(i, { url: e.target.value })} />
                    </Field>
                  )}
                  <IconButton label={`Remover o botão ${i + 1}`} onClick={() => set({ buttons: form.buttons.filter((_, n) => n !== i) })}><Icon name="close" aria-hidden /></IconButton>
                </div>
              ))}
              {buttonError && <p className="m-0 text-xs text-destructive">{buttonError}</p>}
              <Button size="sm" variant="outline" className="self-start" disabled={form.buttons.length >= 3} onClick={() => set({ buttons: [...form.buttons, { type: 'reply', text: '' }] })}><Icon name="add" aria-hidden />Adicionar botão</Button>
            </div>
            <p className="m-0 text-xs text-muted-foreground">
              {marketing
                ? 'Marketing aparece em Enviar modelo, menos para quem pediu para parar, e as jornadas só o enviam a quem aceitou novidades. Precisa de um botão de resposta para parar (ex.: Parar promoções) e pode ter um Copiar código com o cupom. A Meta cobra cada mensagem.'
                : 'Utilidade é para avisos sobre o atendimento, a conta ou a assinatura. Oferta, desconto ou cupom no texto fazem a Meta classificar como Marketing.'}
            </p>
          </>
        )}
      </div>
    </FormModal>
  );
}
