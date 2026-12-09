import { useRef, useState } from 'react';
import {
  Autocomplete,
  Button,
  Checkbox,
  Chip,
  Disclosure,
  Field,
  Icon,
  IconButton,
  MaskedInput,
  Popover,
  Select,
  TextInput,
  useToast,
  type AcOption,
} from '@orvya/ui';
import { api, errorMessage } from '@/lib/api';
import { suggest } from '@/lib/lookups';
import {
  planAvailability,
  type AuthMethod,
  type Channel,
  type OdsignPlan,
  type RecipientDraft,
  type RecipientType,
} from './api';
import {
  ATTACHMENT_SUGGESTIONS,
  AUTH_METHOD_ICON,
  AUTH_METHODS,
  authMethod,
  CHANNEL_ICON,
  CHANNELS,
  MAX_ATTACHMENT_REQUESTS,
  MAX_SIGN_AS,
  RECIPIENT_COLORS,
  RECIPIENT_TYPES,
  SIGN_AS,
  SIGN_AS_ACTIONS,
  signs,
} from './labels';
import { OdsignAppLink } from './parts';

interface ContactDetail {
  id: string;
  name: string;
  emails?: { address: string }[];
  phones?: { number: string; type?: string }[];
}

/** Busca nos contatos do Orvya para preencher nome, e-mail e celular (o ODSign sugere os contatos dele do mesmo jeito). */
function ContactFill({ onPick }: { onPick: (c: ContactDetail) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const pick = async (option: AcOption | null) => {
    if (!option) return;
    setOpen(false);
    try {
      onPick(await api.get<ContactDetail>(`/contacts/${option.id}`));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <>
      <IconButton
        ref={anchor}
        label="Preencher com um contato do Orvya"
        variant="ghost"
        size="icon-xs"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="address-book" />
      </IconButton>
      <Popover
        anchor={anchor}
        open={open}
        onClose={() => setOpen(false)}
        align="end"
        className="w-80 max-w-[calc(100vw-2rem)] p-3"
      >
        <Field label="Contato do Orvya">
          <Autocomplete
            aria-label="Contato do Orvya"
            value={null}
            onChange={(o) => void pick(o)}
            load={suggest('contact')}
            placeholder="Buscar contato"
          />
        </Field>
      </Popover>
    </>
  );
}

const MOBILE = ['MOBILE_BUSINESS', 'MOBILE_PERSONAL', 'WHATSAPP'];

let attachmentSeq = 0;

/**
 * "Mais opções" de quem assina, como na tela Preparar do ODSign: papel (até 3 qualificações, ou uma ação), rubrica em
 * todas as páginas e documentos pedidos (com a funcionalidade no plano do ODSign).
 */
function MoreOptions({
  index,
  value,
  onChange,
  errors,
  plan,
}: {
  index: number;
  value: RecipientDraft;
  onChange: (patch: Partial<RecipientDraft>) => void;
  errors: Record<string, string>;
  plan: OdsignPlan | null;
}) {
  const e = (field: string) => errors[`recipients.${index}.${field}`];
  const action = value.signAs.some((code) => SIGN_AS_ACTIONS.includes(code));
  const roles = value.signAs.length ? value.signAs : [''];
  const setRole = (at: number, code: string) => {
    const next = [...value.signAs];
    if (!code) next.splice(at, 1);
    else next[at] = code;
    // Uma ação (aprovar, homologar, acusar recebimento) fica sozinha.
    const clean = SIGN_AS_ACTIONS.includes(code) ? [code] : next.filter((c, i) => c && next.indexOf(c) === i);
    onChange({ signAs: clean, ...(clean.includes('witness') ? { requireTaxId: true } : {}) });
  };
  const attachmentsAllowed = plan?.features?.signer_attachments !== false;
  const requests = value.attachmentRequests;
  const addRequest = (name = '') =>
    onChange({
      attachmentRequests: [...requests, { key: `a${++attachmentSeq}`, name, help: '', required: true }],
    });
  const setRequest = (at: number, patch: Partial<RecipientDraft['attachmentRequests'][number]>) =>
    onChange({ attachmentRequests: requests.map((a, i) => (i === at ? { ...a, ...patch } : a)) });
  const unused = ATTACHMENT_SUGGESTIONS.filter(
    (sg) => !requests.some((a) => a.name.trim().toLowerCase() === sg.toLowerCase()),
  );
  const summary = [
    value.signAs.length ? `${value.signAs.length} ${value.signAs.length === 1 ? 'papel' : 'papéis'}` : null,
    value.initials ? 'rubrica' : null,
    requests.length
      ? `${requests.length} ${requests.length === 1 ? 'documento pedido' : 'documentos pedidos'}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Disclosure title={summary ? `Mais opções (${summary})` : 'Mais opções'} className="text-sm">
      <div className="flex flex-col gap-4 pt-2">
        <Field
          label="Papel"
          error={e('signAs')}
          hint={
            value.signAs.includes('witness')
              ? 'Testemunha sempre informa o CPF antes de assinar.'
              : 'Até 3 papéis. Aprovar, Homologar e Acusar recebimento ficam sozinhos.'
          }
        >
          <div className="flex flex-col gap-2">
            {roles.map((code, at) => (
              <Select
                key={at}
                aria-label={at === 0 ? 'Papel' : `Papel ${at + 1}`}
                value={code}
                onChange={(ev) => setRole(at, ev.target.value)}
                options={[
                  { value: '', label: at === 0 ? 'Assinar' : 'Tirar este papel' },
                  ...SIGN_AS.filter(
                    (r) => (at === 0 || !r.action) && (r.value === code || !value.signAs.includes(r.value)),
                  ).map((r) => ({ value: r.value, label: r.label })),
                ]}
              />
            ))}
            {!action && value.signAs.length > 0 && value.signAs.length < MAX_SIGN_AS && (
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                icon={<Icon name="plus" />}
                onClick={() => onChange({ signAs: [...value.signAs, ''] })}
              >
                Outro papel
              </Button>
            )}
          </div>
        </Field>
        {value.signAs.includes('other') && (
          <Field label="Nome do papel" required error={e('signAsLabel')}>
            <TextInput
              value={value.signAsLabel}
              maxLength={60}
              placeholder="Ex.: Inventariante"
              onChange={(ev) => onChange({ signAsLabel: ev.target.value })}
            />
          </Field>
        )}
        <Checkbox
          checked={value.initials}
          onCheckedChange={(c) => onChange({ initials: c === true })}
          label="Rubricar todas as páginas"
        />
        <div className="flex flex-col gap-2">
          <p className="m-0 font-semibold">Documentos pedidos</p>
          {!attachmentsAllowed ? (
            <p className="m-0 text-muted-foreground">
              Indisponível no plano {plan?.plan.name ?? ''} do ODSign.
              {requests.length ? ' Os pedidos que vieram da cópia saem no envio.' : ''}{' '}
              {plan?.links.plan && <OdsignAppLink url={plan.links.plan}>Ver o plano</OdsignAppLink>}
            </p>
          ) : (
            <>
              <p className="m-0 text-muted-foreground">
                A pessoa envia os documentos (PDF, JPG ou PNG) antes de assinar.
              </p>
              {e('attachmentRequests') && <p className="m-0 text-destructive">{e('attachmentRequests')}</p>}
              {requests.length < MAX_ATTACHMENT_REQUESTS && unused.length > 0 && (
                <div className="flex flex-wrap gap-1.5" aria-label="Sugestões de documentos">
                  {unused.map((sg) => (
                    <Button
                      key={sg}
                      variant="outline"
                      size="sm"
                      icon={<Icon name="plus" />}
                      onClick={() => addRequest(sg)}
                    >
                      {sg}
                    </Button>
                  ))}
                </div>
              )}
              {requests.map((a, at) => (
                <div key={a.key} className="flex flex-col gap-2 rounded-md border border-border p-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <Field
                      label="Nome do documento"
                      required
                      error={e(`attachmentRequests.${at}.name`)}
                      className="min-w-[12rem] flex-1"
                    >
                      <TextInput
                        value={a.name}
                        maxLength={80}
                        placeholder="Ex.: Comprovante de residência"
                        onChange={(ev) => setRequest(at, { name: ev.target.value })}
                      />
                    </Field>
                    <Checkbox
                      checked={a.required}
                      onCheckedChange={(c) => setRequest(at, { required: c === true })}
                      label="Obrigatório"
                    />
                    <IconButton
                      label={`Tirar ${a.name || 'este documento'}`}
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => onChange({ attachmentRequests: requests.filter((_, i) => i !== at) })}
                    >
                      <Icon name="trash-alt" />
                    </IconButton>
                  </div>
                  <TextInput
                    aria-label="Instrução para a pessoa"
                    value={a.help}
                    maxLength={200}
                    placeholder="Instrução (opcional). Ex.: dos últimos 3 meses"
                    onChange={(ev) => setRequest(at, { help: ev.target.value })}
                  />
                </div>
              ))}
              {requests.length < MAX_ATTACHMENT_REQUESTS && (
                <Button
                  variant="outline"
                  size="sm"
                  className="max-w-full self-start max-sm:h-auto max-sm:min-h-(--control-h-md) max-sm:py-1.5 max-sm:whitespace-normal"
                  icon={<Icon name="paperclip" />}
                  onClick={() => addRequest()}
                >
                  {requests.length ? 'Outro documento' : 'Pedir documentos (RG, comprovante…)'}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </Disclosure>
  );
}

/** Texto da opção fora do plano do ODSign (o motivo vem da leitura do plano; quem decide é o ODSign no envio). */
function planLabel(label: string, available: boolean | undefined, planName: string | null | undefined) {
  return available === false
    ? `${label} (indisponível no plano${planName ? ` ${planName}` : ''} do ODSign)`
    : label;
}

export function RecipientCard({
  index,
  value,
  onChange,
  onRemove,
  errors,
  signingOrder,
  locked,
  contactName,
  onUnlinkContact,
  plan = null,
}: {
  index: number;
  value: RecipientDraft;
  onChange: (patch: Partial<RecipientDraft>, contactName?: string | null) => void;
  onRemove?: () => void;
  errors: Record<string, string>;
  signingOrder: boolean;
  /** "Sou o único signatário": nome e e-mail do próprio usuário. */
  locked?: boolean;
  contactName?: string | null;
  onUnlinkContact?: () => void;
  /** Plano da conta ODSign conectada: formas fora dele ficam desabilitadas, com o motivo. */
  plan?: OdsignPlan | null;
}) {
  const e = (field: string) => errors[`recipients.${index}.${field}`];
  const signer = signs(value.type);
  const method = authMethod(value.authMethod || null);
  const tokenByPhone = value.authMethod === 'sms' || value.authMethod === 'whatsapp';
  const needsPhoneField = value.channel === 'email' && (tokenByPhone || value.whatsappAuth || value.smsAuth);
  const phoneLabel = tokenByPhone ? 'Celular que recebe o token' : 'Celular que recebe o código';
  const color = RECIPIENT_COLORS[index % RECIPIENT_COLORS.length];
  // A pontuação nacional é só visual; o + explícito continua junto dos dígitos no rascunho do envelope.
  const setPhone = (phone: string) => onChange({ phone: phone.replace(/[()\s-]/g, '') });
  const setChannel = (next: Channel) =>
    onChange({
      channel: next,
      ...(next !== 'email' && value.authMethod === 'email' ? { authMethod: 'signature' } : {}),
    });
  const fill = (c: ContactDetail) => {
    const email = c.emails?.[0]?.address ?? '';
    const phone =
      (c.phones ?? []).find((p) => MOBILE.includes(p.type ?? ''))?.number ?? c.phones?.[0]?.number ?? '';
    onChange(
      { name: c.name, email: email || value.email, phone: phone || value.phone, contactId: c.id },
      c.name,
    );
  };

  return (
    <section
      aria-label={`Destinatário ${index + 1}${value.name ? `: ${value.name}` : ''}`}
      className="relative flex flex-col gap-4 rounded-lg border border-border bg-card py-5 pr-5 pl-6"
    >
      {/* A faixa acompanha o raio da superfície (10 px, rounded-lg), sem sobrar no canto. */}
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-1.5 rounded-l-lg"
        style={{ background: color }}
      />
      {onRemove && (
        <IconButton
          label={`Remover destinatário ${index + 1}`}
          variant="ghost"
          size="icon-xs"
          className="absolute top-2 right-2"
          onClick={onRemove}
        >
          <Icon name="times" />
        </IconButton>
      )}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_220px] md:items-start">
        <div className="flex min-w-0 gap-3">
          {signingOrder && (
            <Field label="Ordem" className="w-20 shrink-0" error={e('routingOrder')}>
              <TextInput
                type="number"
                min={1}
                max={50}
                inputMode="numeric"
                value={value.routingOrder ?? index + 1}
                onChange={(ev) =>
                  onChange({ routingOrder: ev.target.value ? Number(ev.target.value) : null })
                }
              />
            </Field>
          )}
          <Field label="Nome" required error={e('name')} className="min-w-0 flex-1">
            <TextInput
              value={value.name}
              maxLength={150}
              autoComplete="off"
              disabled={locked}
              onChange={(ev) => onChange({ name: ev.target.value })}
              trailingActions={locked ? undefined : <ContactFill onPick={fill} />}
            />
          </Field>
        </div>
        <Field label="Função no envelope" className="md:pt-0">
          <Select
            value={value.type}
            disabled={locked}
            onChange={(ev) => {
              const type = ev.target.value as RecipientType;
              // Quem passa a assinar começa com a assinatura manuscrita, o padrão do ODSign.
              onChange({
                type,
                ...(signs(type) && !value.authMethod ? { authMethod: 'signature' as const } : {}),
              });
            }}
            options={RECIPIENT_TYPES.map((t) => ({ value: t.value, label: t.label }))}
          />
        </Field>
      </div>
      {/* A explicação só para as funções diferentes da padrão (quem assina pelo link). */}
      {value.type !== 'signer' && (
        <p className="-mt-2 mb-0 text-xs text-muted-foreground">
          {RECIPIENT_TYPES.find((t) => t.value === value.type)?.hint}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <Field label="Forma de envio" required error={value.channel === 'email' ? e('email') : e('phone')}>
            <div className="grid min-w-0 gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <Select
                leadingIcon={<Icon name={CHANNEL_ICON[value.channel]} />}
                value={value.channel}
                disabled={locked}
                onChange={(ev) => setChannel(ev.target.value as Channel)}
                options={CHANNELS.map((c) => {
                  const a = planAvailability(plan, 'channels', c.value);
                  // A opção escolhida fica com o nome simples (o select fechado mostra o rótulo inteiro); o motivo aparece embaixo.
                  const current = c.value === value.channel;
                  return {
                    value: c.value,
                    label: current ? c.label : planLabel(c.label, a?.available, plan?.plan.name),
                    disabled: a?.available === false && !current,
                  };
                })}
              />
              {value.channel === 'email' ? (
                <TextInput
                  aria-label="E-mail"
                  type="email"
                  inputMode="email"
                  placeholder="nome@empresa.com.br"
                  value={value.email}
                  disabled={locked}
                  onChange={(ev) => onChange({ email: ev.target.value })}
                  invalid={!!e('email')}
                />
              ) : (
                <MaskedInput
                  mask="phoneWithDdi"
                  aria-label="Celular com DDD"
                  type="tel"
                  placeholder="(11) 98765-4321"
                  value={value.phone}
                  onChange={setPhone}
                  invalid={!!e('phone')}
                />
              )}
            </div>
          </Field>
          {value.channel !== 'email' && (
            <Field label="E-mail" error={e('email')} hint="Opcional com envio por WhatsApp ou SMS.">
              <TextInput
                type="email"
                inputMode="email"
                placeholder="nome@empresa.com.br"
                value={value.email}
                onChange={(ev) => onChange({ email: ev.target.value })}
              />
            </Field>
          )}
          {value.channel !== 'email' && (
            <p className="m-0 text-xs text-muted-foreground">
              Usa a cota de mensagens do plano. Para outro país, comece com + e o código do país.
            </p>
          )}
          <PlanReason plan={plan} kind="channels" value={value.channel} />
        </div>

        {signer ? (
          <div className="flex min-w-0 flex-col gap-3">
            <Field label="Forma de autenticação" required error={e('authMethod')} hint={method?.hint}>
              <Select
                leadingIcon={value.authMethod && <Icon name={AUTH_METHOD_ICON[value.authMethod]} />}
                value={value.authMethod || 'signature'}
                onChange={(ev) => onChange({ authMethod: ev.target.value as AuthMethod | '' })}
                options={AUTH_METHODS.map((m) => {
                  const a = planAvailability(plan, 'auth_methods', m.value);
                  const emailOnly = m.value === 'email' && value.channel !== 'email';
                  return {
                    value: m.value,
                    label: emailOnly
                      ? `${m.label} (só com envio por e-mail)`
                      : m.value === value.authMethod
                        ? m.label
                        : planLabel(m.label, a?.available, plan?.plan.name),
                    disabled: emailOnly || (a?.available === false && m.value !== value.authMethod),
                  };
                })}
              />
            </Field>
            <PlanReason plan={plan} kind="auth_methods" value={value.authMethod} />
            {needsPhoneField && (
              <Field
                label={phoneLabel}
                required
                error={e('phone')}
                hint="Com DDD; para outro país, comece com + e o código do país."
              >
                <MaskedInput
                  mask="phoneWithDdi"
                  type="tel"
                  placeholder="(11) 98765-4321"
                  value={value.phone}
                  onChange={setPhone}
                />
              </Field>
            )}
            <Checkbox
              checked={value.requireTaxId || value.signAs.includes('witness')}
              disabled={value.signAs.includes('witness')}
              onCheckedChange={(checked) => onChange({ requireTaxId: checked === true })}
              label="Pedir o CPF ou o CNPJ antes de assinar"
            />
          </div>
        ) : null}
      </div>

      {value.contactId && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {/* A etiqueta removível do design system, com o "x" nomeado pela ação. */}
          <Chip
            icon={<Icon name="user" aria-hidden />}
            onRemove={onUnlinkContact}
            removeLabel="Desvincular o contato"
          >
            {`Contato do Orvya: ${contactName ?? 'vinculado'}`}
          </Chip>
        </div>
      )}
      {signer && <MoreOptions index={index} value={value} onChange={onChange} errors={errors} plan={plan} />}
      {signer && (
        <Disclosure title="Código para abrir o documento (opção antiga)" className="text-sm">
          <div className="flex flex-col gap-2 pt-2">
            <p className="m-0 text-xs text-muted-foreground">
              Prefira o token por SMS ou pelo WhatsApp em Forma de autenticação.
            </p>
            <Checkbox
              checked={value.smsAuth}
              onCheckedChange={(c) => onChange({ smsAuth: c === true })}
              label="Exigir código por SMS para abrir o documento"
            />
            <Checkbox
              checked={value.whatsappAuth}
              onCheckedChange={(c) => onChange({ whatsappAuth: c === true })}
              label="Exigir código pelo WhatsApp para abrir o documento"
            />
          </div>
        </Disclosure>
      )}
    </section>
  );
}

/** A forma escolhida está fora do plano do ODSign: o motivo e o link para o plano (o envio recusaria). */
function PlanReason({
  plan,
  kind,
  value,
}: {
  plan: OdsignPlan | null;
  kind: 'channels' | 'auth_methods';
  value: string;
}) {
  const a = value ? planAvailability(plan, kind, value) : undefined;
  if (!a || a.available) return null;
  return (
    <p className="m-0 text-xs text-warning-soft-foreground">
      {a.reason ?? `Indisponível no plano ${plan?.plan.name ?? ''} do ODSign.`}{' '}
      {plan?.links.plan && <OdsignAppLink url={plan.links.plan}>Ver o plano no ODSign</OdsignAppLink>}
    </p>
  );
}
