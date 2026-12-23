import { useId, useRef, useState, type ComponentProps } from 'react';
import {
  Autocomplete,
  Badge,
  Button,
  Checkbox,
  Chip,
  Disclosure,
  Field,
  Icon,
  IconButton,
  MaskedInput,
  Modal,
  ModalActions,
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
import { AuthMethods } from './AuthMethods';
import {
  ATTACHMENT_SUGGESTIONS,
  CHANNEL_ICON,
  CHANNELS,
  MAX_ATTACHMENT_REQUESTS,
  MAX_SIGN_AS,
  ROLE_CC,
  ROLE_VIEWER,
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

/**
 * Número que nunca fica sem valor (ordem, página, posição): o texto digitado prevalece enquanto a pessoa está no campo,
 * para dar para apagar e digitar outro; ao sair, volta o valor em vigor.
 */
export function NumberInput({
  value,
  onChange,
  ...props
}: Omit<ComponentProps<typeof TextInput>, 'value' | 'onChange' | 'onBlur' | 'type'> & {
  value: number;
  onChange: (value: number | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <TextInput
      {...props}
      type="number"
      value={text ?? value}
      onChange={(ev) => {
        setText(ev.target.value);
        onChange(ev.target.value === '' ? null : Number(ev.target.value));
      }}
      onBlur={() => setText(null)}
    />
  );
}

/** Tipos de telefone do contato que recebem o convite por WhatsApp ou SMS, escolhidos antes do fixo. */
export const MOBILE = ['MOBILE_BUSINESS', 'MOBILE_PERSONAL', 'WHATSAPP'];

/** Assinatura presencial: mantida no campo Papel só para não perder a escolha de um envelope copiado. */
const ROLE_IN_PERSON = 'type:in_person_signer';

let attachmentSeq = 0;

/** Pendências dos documentos pedidos (nome em falta ou repetido), nos mesmos caminhos do servidor dentro do destinatário. */
export function attachmentErrors(requests: RecipientDraft['attachmentRequests']) {
  const out: Record<string, string> = {};
  const names = requests.map((a) => a.name.trim().toLowerCase());
  names.forEach((name, i) => {
    if (!name) out[`attachmentRequests.${i}.name`] = 'Informe o nome do documento.';
  });
  const filled = names.filter(Boolean);
  if (new Set(filled).size !== filled.length)
    out.attachmentRequests = 'Cada documento pedido precisa de um nome diferente.';
  return out;
}

/**
 * "Solicitar documentos em arquivo", como na tela Preparar do ODSign: os documentos (RG, comprovante…) que a pessoa
 * envia antes de assinar, pedidos numa janela para não alongar o cartão do destinatário.
 */
function AttachmentsModal({
  open,
  onClose,
  value,
  onChange,
  errors,
}: {
  open: boolean;
  onClose: () => void;
  value: RecipientDraft;
  onChange: (patch: Partial<RecipientDraft>) => void;
  /** Só os erros dos documentos pedidos, com o caminho a partir do destinatário. */
  errors: Record<string, string>;
}) {
  const requests = value.attachmentRequests;
  // Concluir com pendência mantém a janela aberta e passa a apontar o que falta.
  const [checked, setChecked] = useState(false);
  const shown = checked ? { ...errors, ...attachmentErrors(requests) } : errors;
  const general = Object.entries(shown).filter(([k]) => !k.endsWith('.name'));
  const close = () => {
    setChecked(false);
    onClose();
  };
  const finish = () => (Object.keys(attachmentErrors(requests)).length ? setChecked(true) : close());
  const addRequest = (name = '') =>
    onChange({
      attachmentRequests: [...requests, { key: `a${++attachmentSeq}`, name, help: '', required: true }],
    });
  const setRequest = (at: number, patch: Partial<RecipientDraft['attachmentRequests'][number]>) =>
    onChange({ attachmentRequests: requests.map((a, i) => (i === at ? { ...a, ...patch } : a)) });
  const unused = ATTACHMENT_SUGGESTIONS.filter(
    (sg) => !requests.some((a) => a.name.trim().toLowerCase() === sg.toLowerCase()),
  );
  return (
    <Modal
      open={open}
      onClose={close}
      size="wide"
      title="Solicitar documentos em arquivo"
      description={`A pessoa envia os documentos (PDF, JPG ou PNG) antes de assinar. Até ${MAX_ATTACHMENT_REQUESTS} por destinatário.`}
      footer={<ModalActions onCancel={close} confirmLabel="Concluir" onConfirm={finish} />}
    >
      <div className="flex flex-col gap-3">
        {general.map(([k, message]) => (
          <p key={k} role="alert" className="m-0 text-sm text-destructive">
            {message}
          </p>
        ))}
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
                error={shown[`attachmentRequests.${at}.name`]}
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
          <Button variant="outline" size="sm" className="self-start" icon={<Icon name="paperclip" />} onClick={() => addRequest()}>
            {requests.length ? 'Outro documento' : 'Pedir um documento'}
          </Button>
        )}
      </div>
    </Modal>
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
  const authLabelId = useId();
  const [docsOpen, setDocsOpen] = useState(false);
  const signer = signs(value.type);
  const tokenByPhone = value.authMethods.includes('sms') || value.authMethods.includes('whatsapp');
  const needsPhoneField =
    signer && value.channel === 'email' && (tokenByPhone || value.whatsappAuth || value.smsAuth);
  const phoneLabel = value.authMethods.includes('sms')
    ? 'Celular que recebe o código por SMS'
    : value.authMethods.includes('whatsapp')
      ? 'Celular que recebe o código pelo WhatsApp'
      : 'Celular que recebe o código para abrir';
  /** Código para abrir fora do plano: não dá para marcar; o que já veio marcado de uma cópia ainda sai. */
  const openBlocked = (method: 'sms' | 'whatsapp', chosen: boolean) =>
    !chosen && planAvailability(plan, 'auth_methods', method)?.available === false;
  // A janela dos documentos pedidos fica fechada: o que há de errado neles também aparece no cartão.
  const prefix = `recipients.${index}.`;
  const attachmentIssues = Object.fromEntries(
    Object.entries(errors)
      .filter(([k]) => k.startsWith(`${prefix}attachmentRequests`))
      .map(([k, message]) => [k.slice(prefix.length), message]),
  );
  const attachmentMessages = [...new Set(Object.values(attachmentIssues))];
  const attachmentsAllowed = plan?.features?.signer_attachments !== false;
  // A pontuação nacional é só visual; o + explícito continua junto dos dígitos no rascunho do envelope.
  const setPhone = (phone: string) => onChange({ phone: phone.replace(/[()\s-]/g, '') });
  const setChannel = (next: Channel) =>
    onChange({
      channel: next,
      // O código por e-mail exige o convite por e-mail: sai da lista ao trocar a forma de envio.
      ...(next !== 'email' && value.authMethods.includes('email')
        ? { authMethods: value.authMethods.filter((m) => m !== 'email') }
        : {}),
    });
  // E-mail e celular que o cartão trouxe prontos (cópia, contato anterior): são de outra pessoa quando o contato muda.
  const ready = useRef({ email: value.email, phone: value.phone });
  const fill = (c: ContactDetail) => {
    // Sem o dado no cadastro do contato, só fica o que foi digitado à mão antes de escolhê-lo.
    const typed = (field: 'email' | 'phone') =>
      !value.contactId && value[field] !== ready.current[field] ? value[field] : '';
    const email = c.emails?.[0]?.address || typed('email');
    const phone =
      ((c.phones ?? []).find((p) => MOBILE.includes(p.type ?? ''))?.number ?? c.phones?.[0]?.number) ||
      typed('phone');
    ready.current = { email, phone };
    onChange({ name: c.name, email, phone, contactId: c.id }, c.name);
  };
  const unlink =
    onUnlinkContact &&
    (() => {
      // Também é da pessoa que sai o que foi digitado enquanto o contato dela estava ligado.
      ready.current = { email: value.email, phone: value.phone };
      onUnlinkContact();
    });

  /**
   * Campo Papel da tela Preparar do ODSign: um só campo com "Assinar" (sem papel), as qualificações, as ações e, no
   * fim, quem não assina — que antes era o campo "Função no envelope" à parte.
   */
  const roles = signer && value.signAs.length ? value.signAs : [''];
  const action = value.signAs.some((code) => SIGN_AS_ACTIONS.includes(code));
  const firstRole =
    value.type === 'cc'
      ? ROLE_CC
      : value.type === 'viewer'
        ? ROLE_VIEWER
        : value.type === 'in_person_signer'
          ? ROLE_IN_PERSON
          : value.signAs[0] || '';
  const asSigner = (type: RecipientType): Partial<RecipientDraft> => ({
    type,
    // Quem passa a assinar começa com o documento pessoal, o padrão do escritório.
    ...(value.authMethods.length ? {} : { authMethods: ['document' as AuthMethod] }),
  });
  const setRole = (at: number, code: string) => {
    if (at === 0) {
      if (code === ROLE_CC) return onChange({ type: 'cc', signAs: [], authMethods: [] });
      if (code === ROLE_VIEWER) return onChange({ type: 'viewer', signAs: [], authMethods: [] });
      if (code === ROLE_IN_PERSON) return onChange({ ...asSigner('in_person_signer'), signAs: [] });
    }
    // "Assinar", no primeiro campo, é ficar sem papel nenhum; nos outros, a opção vazia tira só aquele.
    const next = at === 0 && !code ? [] : [...value.signAs];
    if (!code) next.splice(at, 1);
    else next[at] = code;
    // Uma ação (aprovar, homologar, acusar recebimento) fica sozinha.
    const clean = SIGN_AS_ACTIONS.includes(code) ? [code] : next.filter((c, i) => c && next.indexOf(c) === i);
    onChange({
      ...asSigner('signer'),
      signAs: clean,
      ...(clean.includes('witness') ? { requireTaxId: true } : {}),
    });
  };

  return (
    <section
      aria-label={`Destinatário ${index + 1}${value.name ? `: ${value.name}` : ''}`}
      className="relative flex flex-col gap-4 rounded-lg border border-border bg-card p-5"
    >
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

      {/* Dados de quem recebe à esquerda; as formas de autenticação à direita, como na tela Preparar do ODSign. */}
      <div className="grid grid-cols-1 gap-x-8 gap-y-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex min-w-0 gap-3">
            {signingOrder && (
              <Field label="Ordem" className="w-20 shrink-0" error={e('routingOrder')}>
                <NumberInput
                  min={1}
                  max={50}
                  inputMode="numeric"
                  value={value.routingOrder ?? index + 1}
                  onChange={(routingOrder) => onChange({ routingOrder })}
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
            <p className="m-0 -mt-2 text-xs text-muted-foreground">
              Usa a cota de mensagens do plano. Para outro país, comece com + e o código do país.
            </p>
          )}
          <PlanReason plan={plan} kind="channels" value={value.channel} />

          <Field
            label="Papel"
            error={e('signAs')}
            hint={
              value.signAs.includes('witness')
                ? 'Testemunha sempre informa o CPF antes de assinar.'
                : 'Como a pessoa participa. Aparece para quem assina e na trilha de assinaturas.'
            }
          >
            <div className="flex flex-col gap-2">
              {roles.map((code, at) => (
                <Select
                  key={at}
                  aria-label={at === 0 ? 'Papel' : `Papel ${at + 1}`}
                  value={at === 0 ? firstRole : code}
                  disabled={locked && at === 0}
                  onChange={(ev) => setRole(at, ev.target.value)}
                  options={
                    at === 0
                      ? [
                          { value: '', label: 'Assinar' },
                          ...SIGN_AS.map((r) => ({ value: r.value, label: r.label })),
                          ...(value.type === 'in_person_signer'
                            ? [{ value: ROLE_IN_PERSON, label: 'Assinar presencialmente' }]
                            : []),
                          { value: ROLE_CC, label: 'Só recebe uma cópia' },
                          { value: ROLE_VIEWER, label: 'Só visualiza' },
                        ]
                      : [
                          { value: '', label: code ? 'Tirar este papel' : 'Escolha o papel' },
                          ...SIGN_AS.filter(
                            (r) => !r.action && (r.value === code || !value.signAs.includes(r.value)),
                          ).map((r) => ({ value: r.value, label: r.label })),
                        ]
                  }
                />
              ))}
              {signer && value.signAs.includes('other') && (
                <TextInput
                  aria-label="Qual papel?"
                  value={value.signAsLabel}
                  maxLength={60}
                  placeholder="Qual papel? Ex.: Inventariante"
                  invalid={!!e('signAsLabel')}
                  onChange={(ev) => onChange({ signAsLabel: ev.target.value })}
                />
              )}
              {signer && !action && value.signAs.length > 0 && value.signAs.length < MAX_SIGN_AS && (
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto self-start"
                  icon={<Icon name="plus" />}
                  onClick={() => onChange({ signAs: [...value.signAs, ''] })}
                >
                  Adicionar papel
                </Button>
              )}
              {e('signAsLabel') && (
                <p role="alert" className="m-0 text-sm text-destructive">
                  {e('signAsLabel')}
                </p>
              )}
            </div>
          </Field>
        </div>

        {signer && (
          <div className="flex min-w-0 flex-col gap-2">
            <span id={authLabelId} className="text-sm font-medium leading-snug text-foreground">
              Forma de autenticação
              <span className="ml-0.5 text-destructive" aria-hidden>
                *
              </span>
            </span>
            <AuthMethods
              value={value.authMethods}
              onChange={(authMethods) => onChange({ authMethods })}
              channel={value.channel}
              plan={plan}
              labelledBy={authLabelId}
            />
            {e('authMethods') && (
              <p role="alert" className="m-0 text-sm text-destructive">
                {e('authMethods')}
              </p>
            )}
            {needsPhoneField && (
              <Field
                label={phoneLabel}
                required
                error={e('phone')}
                className="mt-1 max-w-sm"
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
          </div>
        )}
      </div>

      {/* Opções de cada destinatário, sempre à vista (antes ficavam em "Mais opções"). */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {value.contactId ? (
          // A etiqueta removível do design system, com o "x" nomeado pela ação.
          <Chip icon={<Icon name="user" aria-hidden />} onRemove={unlink} removeLabel="Desvincular o contato">
            {`Contato do Orvya: ${contactName ?? 'vinculado'}`}
          </Chip>
        ) : (
          !locked && (
            <Checkbox
              checked={value.saveContact}
              onCheckedChange={(c) => onChange({ saveContact: c === true })}
              label="Adicionar aos contatos do ODSign"
            />
          )
        )}
        {signer && (
          <>
            <Checkbox
              checked={value.requireTaxId || value.signAs.includes('witness')}
              disabled={value.signAs.includes('witness')}
              onCheckedChange={(c) => onChange({ requireTaxId: c === true })}
              label="Pedir CPF/CNPJ"
            />
            <Checkbox
              checked={value.initials}
              onCheckedChange={(c) => onChange({ initials: c === true })}
              label="Rubricar todas as páginas"
            />
            {attachmentsAllowed || value.attachmentRequests.length ? (
              <Button
                variant="outline"
                size="sm"
                icon={<Icon name="file-alt" />}
                aria-label="Solicitar documentos em arquivo"
                aria-invalid={attachmentMessages.length ? true : undefined}
                onClick={() => setDocsOpen(true)}
              >
                Solicitar documentos em arquivo
              </Button>
            ) : (
              <p className="m-0 text-xs text-warning-soft-foreground">
                Pedir documentos a quem assina faz parte do plano{' '}
                {plan?.plan.name ? `acima do ${plan.plan.name}` : 'superior'} do ODSign.{' '}
                {plan?.links.plan && <OdsignAppLink url={plan.links.plan}>Ver o plano</OdsignAppLink>}
              </p>
            )}
          </>
        )}
      </div>
      {signer && value.attachmentRequests.length > 0 && (
        <ul aria-label="Documentos pedidos" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {value.attachmentRequests.map((a) => (
            <li key={a.key} className="min-w-0">
              <Badge>{`${a.name.trim() || 'Documento sem nome'}${a.required ? '' : ' (opcional)'}`}</Badge>
            </li>
          ))}
        </ul>
      )}
      {signer &&
        attachmentMessages.map((message) => (
          <p key={message} role="alert" className="m-0 text-sm text-destructive">
            {message}
          </p>
        ))}

      {signer && (
        <Disclosure title="Código para abrir o documento (opção antiga)" className="text-sm">
          <div className="flex flex-col gap-2 pt-2">
            <p className="m-0 text-xs text-muted-foreground">
              Prefira o código por SMS ou pelo WhatsApp em Forma de autenticação.
            </p>
            <Checkbox
              checked={value.smsAuth}
              disabled={openBlocked('sms', value.smsAuth)}
              onCheckedChange={(c) => onChange({ smsAuth: c === true })}
              label="Exigir código por SMS para abrir o documento"
            />
            <PlanReason plan={plan} kind="auth_methods" value="sms" />
            <Checkbox
              checked={value.whatsappAuth}
              disabled={openBlocked('whatsapp', value.whatsappAuth)}
              onCheckedChange={(c) => onChange({ whatsappAuth: c === true })}
              label="Exigir código pelo WhatsApp para abrir o documento"
            />
            <PlanReason plan={plan} kind="auth_methods" value="whatsapp" />
          </div>
        </Disclosure>
      )}

      <AttachmentsModal
        open={docsOpen}
        onClose={() => setDocsOpen(false)}
        value={value}
        onChange={onChange}
        errors={attachmentIssues}
      />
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
      {a.reason ?? `Indisponível no plano${plan?.plan.name ? ` ${plan.plan.name}` : ''} do ODSign.`}{' '}
      {plan?.links.plan && <OdsignAppLink url={plan.links.plan}>Ver o plano no ODSign</OdsignAppLink>}
    </p>
  );
}
