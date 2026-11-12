import { useRef, useState, type ComponentProps } from 'react';
import {
  Autocomplete, Checkbox, Disclosure, Field, Icon, IconButton, Popover, Select, TextInput, Tooltip, useToast, type AcOption, type IconName,
} from '@orvya/ui';
import { cn } from '@orvya/ui/lib/utils';
import { api, errorMessage } from '@/lib/api';
import { suggest } from '@/lib/lookups';
import type { AuthMethod, Channel, RecipientDraft, RecipientType } from './api';
import { AUTH_METHOD_ICON, AUTH_METHOD_INFO, AUTH_METHODS, authMethod, CHANNEL_ICON, CHANNELS, RECIPIENT_COLORS, RECIPIENT_TYPES, signs } from './labels';

/** Select nativo do Orvya com o ícone da opção escolhida à esquerda (como os campos de envio e autenticação do ODSign). */
export function IconSelect({ icon, className, ...props }: { icon?: IconName } & ComponentProps<typeof Select>) {
  return (
    <div className={cn('relative min-w-0', className)}>
      {icon && <span aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 z-10 flex -translate-y-1/2 text-foreground"><Icon name={icon} /></span>}
      <Select {...props} className={icon ? '[&_select]:pl-9' : undefined} />
    </div>
  );
}

interface ContactDetail { id: string; name: string; emails?: { address: string }[]; phones?: { number: string; type?: string }[] }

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
      <IconButton ref={anchor} label="Preencher com um contato do Orvya" variant="ghost" size="icon-xs" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="contacts" />
      </IconButton>
      <Popover anchor={anchor} open={open} onClose={() => setOpen(false)} align="end" className="w-80 p-3">
        <Field label="Contato do Orvya" hint="Preenche o nome, o e-mail e o celular cadastrados.">
          <Autocomplete aria-label="Contato do Orvya" value={null} onChange={(o) => void pick(o)} load={suggest('contact')} placeholder="Buscar contato" />
        </Field>
      </Popover>
    </>
  );
}

const MOBILE = ['MOBILE_BUSINESS', 'MOBILE_PERSONAL', 'WHATSAPP'];

export function RecipientCard({
  index, value, onChange, onRemove, errors, signingOrder, locked, contactName, onUnlinkContact,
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
}) {
  const e = (field: string) => errors[`recipients.${index}.${field}`];
  const signer = signs(value.type);
  const method = authMethod(value.authMethod || null);
  const tokenByPhone = value.authMethod === 'sms' || value.authMethod === 'whatsapp';
  const needsPhoneField = value.channel === 'email' && (tokenByPhone || value.whatsappAuth || value.smsAuth);
  const phoneLabel = tokenByPhone ? 'Celular que recebe o token' : 'Celular que recebe o código';
  const color = RECIPIENT_COLORS[index % RECIPIENT_COLORS.length];
  const setChannel = (next: Channel) => onChange({ channel: next, ...(next !== 'email' && value.authMethod === 'email' ? { authMethod: 'signature' } : {}) });
  const fill = (c: ContactDetail) => {
    const email = c.emails?.[0]?.address ?? '';
    const phone = (c.phones ?? []).find((p) => MOBILE.includes(p.type ?? ''))?.number ?? c.phones?.[0]?.number ?? '';
    onChange({ name: c.name, email: email || value.email, phone: phone || value.phone, contactId: c.id }, c.name);
  };

  return (
    <section
      aria-label={`Destinatário ${index + 1}${value.name ? `: ${value.name}` : ''}`}
      className="relative flex flex-col gap-4 rounded-xl border border-border bg-card py-5 pr-5 pl-6"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 rounded-l-xl" style={{ background: color }} />
      {onRemove && (
        <IconButton label={`Remover destinatário ${index + 1}`} variant="ghost" size="icon-xs" className="absolute top-2 right-2" onClick={onRemove}>
          <Icon name="close" />
        </IconButton>
      )}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_220px] md:items-start">
        <div className="flex min-w-0 gap-3">
          {signingOrder && (
            <Field label="Ordem" className="w-20 shrink-0" error={e('routingOrder')}>
              <TextInput type="number" min={1} max={50} inputMode="numeric" value={value.routingOrder ?? index + 1} onChange={(ev) => onChange({ routingOrder: ev.target.value ? Number(ev.target.value) : null })} />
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
            aria-label="O que a pessoa faz no envelope"
            value={value.type}
            disabled={locked}
            onChange={(ev) => {
              const type = ev.target.value as RecipientType;
              // Quem passa a assinar começa com a assinatura manuscrita, o padrão do ODSign.
              onChange({ type, ...(signs(type) && !value.authMethod ? { authMethod: 'signature' as const } : {}) });
            }}
            options={RECIPIENT_TYPES.map((t) => ({ value: t.value, label: t.label }))}
          />
        </Field>
      </div>
      <p className="-mt-2 mb-0 text-xs text-muted-foreground">{RECIPIENT_TYPES.find((t) => t.value === value.type)?.hint}</p>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-3">
          <Field label="Forma de envio" required error={value.channel === 'email' ? e('email') : e('phone')}>
            <div className="flex min-w-0 gap-2">
              <IconSelect
                aria-label="Forma de envio"
                icon={CHANNEL_ICON[value.channel]}
                className="w-40 shrink-0"
                value={value.channel}
                disabled={locked}
                onChange={(ev) => setChannel(ev.target.value as Channel)}
                options={CHANNELS.map((c) => ({ value: c.value, label: c.label }))}
              />
              {value.channel === 'email' ? (
                <TextInput aria-label="E-mail" type="email" inputMode="email" placeholder="nome@empresa.com.br" value={value.email} disabled={locked} onChange={(ev) => onChange({ email: ev.target.value })} invalid={!!e('email')} />
              ) : (
                <TextInput aria-label="Celular com DDD" type="tel" inputMode="tel" placeholder="(11) 98765-4321" value={value.phone} onChange={(ev) => onChange({ phone: ev.target.value })} invalid={!!e('phone')} />
              )}
            </div>
          </Field>
          {value.channel !== 'email' && (
            <Field label="E-mail" required error={e('email')} hint="O ODSign pede o e-mail de todos os destinatários, também de quem recebe pelo celular.">
              <TextInput type="email" inputMode="email" placeholder="nome@empresa.com.br" value={value.email} onChange={(ev) => onChange({ email: ev.target.value })} />
            </Field>
          )}
          {value.channel !== 'email' && <p className="m-0 text-xs text-muted-foreground">Convite e lembretes pelo número da plataforma ODSign; contam na cota de mensagens do plano. Para outro país, comece com + e o código do país.</p>}
        </div>

        {signer ? (
          <div className="flex min-w-0 flex-col gap-3">
            <Field
              label="Forma de autenticação"
              required
              error={e('authMethod')}
              hint={method?.hint}
              labelExtra={
                <Tooltip content={AUTH_METHOD_INFO}>
                  <span className="inline-flex text-primary-text" tabIndex={0} aria-label="Sobre as formas de autenticação"><Icon name="info" size="xs" /></span>
                </Tooltip>
              }
            >
              <IconSelect
                aria-label="Forma de autenticação"
                icon={value.authMethod ? AUTH_METHOD_ICON[value.authMethod] : undefined}
                value={value.authMethod || 'signature'}
                onChange={(ev) => onChange({ authMethod: ev.target.value as AuthMethod | '' })}
                options={AUTH_METHODS.map((m) => ({
                  value: m.value,
                  label: m.value === 'email' && value.channel !== 'email' ? `${m.label} (só com envio por e-mail)` : m.label,
                  disabled: m.value === 'email' && value.channel !== 'email',
                }))}
              />
            </Field>
            {needsPhoneField && (
              <Field label={phoneLabel} required error={e('phone')} hint="Com DDD; para outro país, comece com + e o código do país.">
                <TextInput type="tel" inputMode="tel" placeholder="(11) 98765-4321" value={value.phone} onChange={(ev) => onChange({ phone: ev.target.value })} />
              </Field>
            )}
            <Checkbox
              checked={value.requireTaxId}
              onCheckedChange={(checked) => onChange({ requireTaxId: checked === true })}
              label="Pedir o CPF ou o CNPJ antes de assinar"
            />
          </div>
        ) : (
          <p className="m-0 self-center text-sm text-muted-foreground">
            {value.type === 'cc' ? 'Recebe uma cópia do documento concluído; não assina e não tem forma de autenticação.' : 'Só abre o documento e conclui; não assina e não tem forma de autenticação.'}
          </p>
        )}
      </div>

      {value.contactId && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-1 text-xs text-primary-soft-foreground">
            <Icon name="person" size="xs" aria-hidden />
            Contato do Orvya: {contactName ?? 'vinculado'}
            {onUnlinkContact && (
              <button type="button" className="ml-0.5 inline-flex cursor-pointer rounded-full text-primary-soft-foreground hover:text-foreground" aria-label="Desvincular o contato" onClick={onUnlinkContact}>
                <Icon name="close" size="xs" />
              </button>
            )}
          </span>
        </div>
      )}
      {signer && (
        <Disclosure title="Código para abrir o documento (opção antiga)" className="text-sm">
          <div className="flex flex-col gap-2 pt-2">
            <p className="m-0 text-xs text-muted-foreground">Pede um código pelo celular antes de a pessoa abrir o documento. Para confirmar a assinatura pelo celular, prefira o token por SMS ou pelo WhatsApp em Forma de autenticação.</p>
            <Checkbox checked={value.smsAuth} onCheckedChange={(c) => onChange({ smsAuth: c === true })} label="Exigir código por SMS para abrir o documento" />
            <Checkbox checked={value.whatsappAuth} onCheckedChange={(c) => onChange({ whatsappAuth: c === true })} label="Exigir código pelo WhatsApp para abrir o documento" />
          </div>
        </Disclosure>
      )}
    </section>
  );
}
